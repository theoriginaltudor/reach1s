// modes.ts - Multimodal travel profiles (Car, Blue-Lights Emergency, Bike, Walk)
// Runs 100% client-side on top of the static RCH1 road graph with zero extra downloads.

import type { RoadGraph } from "./format.ts";
import { HistoricalTrafficModel, type TrafficProfileId } from "./traffic.ts";

export type TravelModeId = "car" | "emergency" | "bike" | "walk";

export interface TravelModeMeta {
  id: TravelModeId;
  shortLabel: string;
  label: string;
  usesCarTraffic: boolean;
  defaultThresholdsSec: readonly number[];
  description: string;
}

export const TRAVEL_MODES: readonly TravelModeMeta[] = [
  {
    id: "car",
    shortLabel: "Car",
    label: "Car",
    usesCarTraffic: true,
    defaultThresholdsSec: [900, 1800, 2700, 3600], // 15, 30, 45, 60 min
    description: "Standard car driving with historical traffic profiles",
  },
  {
    id: "emergency",
    shortLabel: "Siren",
    label: "Emergency (Blue Lights)",
    usesCarTraffic: false,
    defaultThresholdsSec: [900, 1800, 2700, 3600], // 15, 30, 45, 60 min
    description: "Priority response vehicle bypassing urban signal & congestion delays",
  },
  {
    id: "bike",
    shortLabel: "Bike",
    label: "Bicycle (~17 km/h)",
    usesCarTraffic: false,
    defaultThresholdsSec: [900, 1800, 2700, 3600], // 15, 30, 45, 60 min
    description: "Urban & rural cycling (~17 km/h, motorways excluded)",
  },
  {
    id: "walk",
    shortLabel: "Walk",
    label: "Walk (5 km/h)",
    usesCarTraffic: false,
    defaultThresholdsSec: [600, 1200, 1800, 2700], // 10, 20, 30, 45 min
    description: "Pedestrian walking (~5.0 km/h, motorways & expressways excluded)",
  },
];

export interface ModeCostBundle {
  edgeCost: Uint16Array;
  /** Optional mode-level impassable edge mask (e.g. motorways blocked for bike/walk). */
  modeBlocked?: Uint8Array;
}

const FLAG_FERRY = 1 << 4;
const METERS_PER_DEG_LAT = 111_320;
const CURVE_FACTOR = 1.04; // Small sinuosity adjustment for sub-400m compressed edges

export class MultimodalCostModel {
  private readonly graph: RoadGraph;
  readonly traffic: HistoricalTrafficModel;
  private readonly modeCache = new Map<TravelModeId, ModeCostBundle>();

  constructor(graph: RoadGraph) {
    this.graph = graph;
    this.traffic = new HistoricalTrafficModel(graph);
  }

  getModeBundle(modeId: TravelModeId, trafficProfileId: TrafficProfileId): ModeCostBundle {
    if (modeId === "car") {
      return { edgeCost: this.traffic.getEdgeCosts(trafficProfileId) };
    }
    const cached = this.modeCache.get(modeId);
    if (cached) return cached;

    const bundle =
      modeId === "emergency"
        ? this.buildEmergencyProfile()
        : modeId === "bike"
          ? this.buildActiveProfile(17.0, 2) // Exclude motorway (1) & motorway_link (2)
          : this.buildActiveProfile(5.0, 4); // Walk: exclude motorway & trunk/links (1..4)

    this.modeCache.set(modeId, bundle);
    return bundle;
  }

  /**
   * Emergency (Blue Lights): faster than midday car across all road classes,
   * especially on urban arterials & residential roads where priority bypasses signals & queues.
   */
  private buildEmergencyProfile(): ModeCostBundle {
    const { edgeCount, edgeCost, edgeClass } = this.graph;
    const out = new Uint16Array(edgeCount);

    for (let e = 0; e < edgeCount; e++) {
      const clsRaw = edgeClass[e];
      const base = edgeCost[e];
      if ((clsRaw & FLAG_FERRY) !== 0) {
        out[e] = base;
        continue;
      }
      const rc = clsRaw & 0x0f;
      let factor: number;
      if (rc <= 2) factor = 0.88;      // Motorway: ~12% faster cruising
      else if (rc <= 4) factor = 0.84; // Trunk
      else if (rc <= 8) factor = 0.76; // Primary / secondary arterials: siren clears signals
      else factor = 0.74;              // Tertiary / local / residential

      const scaled = Math.round(base * factor);
      out[e] = scaled < 1 ? 1 : scaled > 65535 ? 65535 : scaled;
    }

    return { edgeCost: out };
  }

  /**
   * Active-transport profile (Bike or Walk) derived from edge geometric lengths
   * (accurate because bounded degree-2 contraction keeps road edges <= 400 m).
   */
  private buildActiveProfile(baseSpeedKmh: number, maxBlockedRoadClass: number): ModeCostBundle {
    const { nodeCount, edgeCount, headOffsets, edgeTarget, edgeCost, edgeClass, nodeLat, nodeLon, costUnitScale } =
      this.graph;
    const out = new Uint16Array(edgeCount);
    const blocked = new Uint8Array(edgeCount);

    const baseMps = baseSpeedKmh / 3.6;

    for (let u = 0; u < nodeCount; u++) {
      const uLat = nodeLat[u];
      const uLon = nodeLon[u];
      const metersPerDegLon = METERS_PER_DEG_LAT * Math.cos((uLat * Math.PI) / 180);
      const eStart = headOffsets[u];
      const eEnd = headOffsets[u + 1];

      for (let e = eStart; e < eEnd; e++) {
        const clsRaw = edgeClass[e];
        if ((clsRaw & FLAG_FERRY) !== 0) {
          out[e] = edgeCost[e];
          continue;
        }
        const rc = clsRaw & 0x0f;
        if (rc <= maxBlockedRoadClass) {
          blocked[e] = 1;
          out[e] = 65535;
          continue;
        }

        const v = edgeTarget[e];
        const dy = (nodeLat[v] - uLat) * METERS_PER_DEG_LAT;
        const dx = (nodeLon[v] - uLon) * metersPerDegLon;
        const distM = Math.hypot(dx, dy) * CURVE_FACTOR;

        // Modest speed adjustment for cycling on busy trunk/primary vs quiet streets
        let speedMps = baseMps;
        if (baseSpeedKmh > 10 && rc <= 4) {
          speedMps = baseMps * 0.85; // cautious cycling on trunk roads
        } else if (baseSpeedKmh > 10 && rc >= 13) {
          speedMps = baseMps * 0.78; // living street / service
        }

        const ds = Math.round((distM / speedMps) * costUnitScale);
        out[e] = ds < 1 ? 1 : ds > 65535 ? 65535 : ds;
      }
    }

    return { edgeCost: out, modeBlocked: blocked };
  }
}
