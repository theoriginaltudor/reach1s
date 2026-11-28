// traffic.ts - Client-side historical time-of-day traffic model for Denmark
// Grounded in TomTom Traffic Index (Copenhagen ~69% rush-hour congestion vs free-flow)
// and Vejdirektoratet commuter patterns (directional inbound AM / outbound PM metro peaks).
// Runs 100% client-side on top of the static RCH1 binary graph with zero server calls.

import type { RoadGraph } from "./format.ts";

export type TrafficProfileId =
  | "free-flow"
  | "morning-peak"
  | "midday"
  | "evening-peak"
  | "evening";

export interface TrafficProfileMeta {
  id: TrafficProfileId;
  shortLabel: string;
  label: string;
  window: string;
  description: string;
}

export const TRAFFIC_PROFILES: readonly TrafficProfileMeta[] = [
  {
    id: "free-flow",
    shortLabel: "Night",
    label: "Night / Free-Flow",
    window: "00:00–06:00",
    description: "Uncongested roads (no traffic delay)",
  },
  {
    id: "morning-peak",
    shortLabel: "08:00",
    label: "Morning Rush",
    window: "07:30–09:00",
    description: "Heavy inbound metro congestion (TomTom ~+69% CPH core)",
  },
  {
    id: "midday",
    shortLabel: "12:00",
    label: "Midday Normal",
    window: "10:00–14:30",
    description: "Typical daytime traffic (calibrated to Google Maps ~1.7% MAPE)",
  },
  {
    id: "evening-peak",
    shortLabel: "16:30",
    label: "Evening Rush",
    window: "15:30–17:30",
    description: "Heavy outbound metro & ring motorway congestion",
  },
  {
    id: "evening",
    shortLabel: "20:00",
    label: "Late Evening",
    window: "19:00–22:00",
    description: "Light post-commute traffic",
  },
];

interface MetroCore {
  name: string;
  lat: number;
  lon: number;
  /** Dense urban congestion core radius (km). */
  coreKm: number;
  /** Commuter motorway belt influence radius (km). */
  beltKm: number;
  /** Relative peak congestion intensity (1.0 = Copenhagen). */
  severity: number;
}

const DENMARK_METROS: readonly MetroCore[] = [
  { name: "Copenhagen", lat: 55.6761, lon: 12.5683, coreKm: 8.5, beltKm: 34, severity: 1.0 },
  { name: "Aarhus", lat: 56.1572, lon: 10.2107, coreKm: 5.0, beltKm: 18, severity: 0.78 },
  { name: "Odense", lat: 55.4038, lon: 10.4024, coreKm: 4.0, beltKm: 14, severity: 0.62 },
  { name: "Aalborg", lat: 57.0488, lon: 9.9217, coreKm: 4.0, beltKm: 14, severity: 0.60 },
];

interface ProfileParams {
  /** Multiplier relative to midday baseline on rural/non-metro roads. */
  ruralMotorway: number;
  ruralArterial: number;
  ruralLocal: number;
  /** Additional multiplier added at full Copenhagen urban core (urbanFactor = 1). */
  metroCoreUrbanExtra: number;
  /** Additional multiplier added on motorways/trunks inside commuter belt (beltFactor = 1). */
  metroBeltMotorwayExtra: number;
  /** Directional tidal bias: +1 = heavier inbound (AM), -1 = heavier outbound (PM), 0 = symmetric. */
  directionalBias: number;
  /** Strength of directional swing (e.g. 0.16 => +16% peak direction, -10% counter-peak). */
  directionalStrength: number;
}

// Calibrated relative to our `midday` RCH1 baseline (which matches live Google Maps midday at 1.74% MAPE).
// Note: midday urban Copenhagen is already ~12% slower than 3 AM free-flow;
// during AM/PM peak, total Copenhagen urban travel time reaches ~1.65-1.70x free-flow (TomTom Index: +69%).
const PROFILE_PARAMS: Record<TrafficProfileId, ProfileParams> = {
  "free-flow": {
    ruralMotorway: 0.96,
    ruralArterial: 0.94,
    ruralLocal: 0.92,
    metroCoreUrbanExtra: -0.07,
    metroBeltMotorwayExtra: -0.03,
    directionalBias: 0,
    directionalStrength: 0,
  },
  midday: {
    ruralMotorway: 1.0,
    ruralArterial: 1.0,
    ruralLocal: 1.0,
    metroCoreUrbanExtra: 0.0,
    metroBeltMotorwayExtra: 0.0,
    directionalBias: 0,
    directionalStrength: 0,
  },
  evening: {
    ruralMotorway: 0.98,
    ruralArterial: 0.96,
    ruralLocal: 0.95,
    metroCoreUrbanExtra: -0.04,
    metroBeltMotorwayExtra: -0.02,
    directionalBias: 0,
    directionalStrength: 0,
  },
  "morning-peak": {
    ruralMotorway: 1.02,
    ruralArterial: 1.04,
    ruralLocal: 1.03,
    metroCoreUrbanExtra: 0.34,
    metroBeltMotorwayExtra: 0.22,
    directionalBias: 1, // Inbound toward metro cores is heaviest
    directionalStrength: 0.11,
  },
  "evening-peak": {
    ruralMotorway: 1.03,
    ruralArterial: 1.05,
    ruralLocal: 1.04,
    metroCoreUrbanExtra: 0.36,
    metroBeltMotorwayExtra: 0.24,
    directionalBias: -1, // Outbound leaving metro cores is heaviest
    directionalStrength: 0.12,
  },
};

const FLAG_FERRY = 1 << 4;
const KM_PER_DEG_LAT = 111.32;

export class HistoricalTrafficModel {
  private readonly graph: RoadGraph;
  /** Per-node urban core weight [0..1] (scaled by metro severity). */
  private readonly nodeCoreWeight: Float32Array;
  /** Per-node commuter belt weight [0..1] (scaled by metro severity). */
  private readonly nodeBeltWeight: Float32Array;
  /** Per-node distance to nearest metro center (km) for inbound/outbound tidal detection. */
  private readonly nodeMetroDistKm: Float32Array;
  /** Cached Uint16Array edge costs per profile (midday reuses graph.edgeCost directly). */
  private readonly costCache = new Map<TrafficProfileId, Uint16Array>();

  constructor(graph: RoadGraph) {
    this.graph = graph;
    const n = graph.nodeCount;
    this.nodeCoreWeight = new Float32Array(n);
    this.nodeBeltWeight = new Float32Array(n);
    this.nodeMetroDistKm = new Float32Array(n);

    const { nodeLat, nodeLon } = graph;
    const metroCos = DENMARK_METROS.map((m) => Math.cos((m.lat * Math.PI) / 180) * KM_PER_DEG_LAT);

    for (let u = 0; u < n; u++) {
      const la = nodeLat[u];
      const lo = nodeLon[u];
      let bestCore = 0;
      let bestBelt = 0;
      let minDist = 1e6;

      for (let k = 0; k < DENMARK_METROS.length; k++) {
        const m = DENMARK_METROS[k];
        const dy = (la - m.lat) * KM_PER_DEG_LAT;
        const dx = (lo - m.lon) * metroCos[k];
        const dSq = dx * dx + dy * dy;
        // Fast bounding skip beyond 1.5x belt radius
        const maxR = m.beltKm * 1.6;
        if (dSq > maxR * maxR) continue;

        const d = Math.sqrt(dSq);
        if (d < minDist) minDist = d;

        // Smooth Gaussian falloff for urban core and commuter motorway belt
        const coreRatio = d / m.coreKm;
        const coreW = m.severity * Math.exp(-0.5 * coreRatio * coreRatio);
        if (coreW > bestCore) bestCore = coreW;

        const beltRatio = d / m.beltKm;
        const beltW = m.severity * Math.exp(-0.5 * beltRatio * beltRatio);
        if (beltW > bestBelt) bestBelt = beltW;
      }

      this.nodeCoreWeight[u] = bestCore;
      this.nodeBeltWeight[u] = bestBelt;
      this.nodeMetroDistKm[u] = minDist;
    }

    this.costCache.set("midday", graph.edgeCost);
  }

  /**
   * Returns an effective edgeCost Uint16Array for the chosen historical traffic profile.
   * Midday returns the original zero-copy array; other profiles are computed once (~8ms) and cached.
   */
  getEdgeCosts(profileId: TrafficProfileId): Uint16Array {
    const cached = this.costCache.get(profileId);
    if (cached) return cached;

    const p = PROFILE_PARAMS[profileId];
    const { nodeCount, edgeCount, headOffsets, edgeTarget, edgeCost, edgeClass } = this.graph;
    const coreW = this.nodeCoreWeight;
    const beltW = this.nodeBeltWeight;
    const metroD = this.nodeMetroDistKm;

    const out = new Uint16Array(edgeCount);

    for (let u = 0; u < nodeCount; u++) {
      const eStart = headOffsets[u];
      const eEnd = headOffsets[u + 1];
      const uCore = coreW[u];
      const uBelt = beltW[u];
      const uDist = metroD[u];

      for (let e = eStart; e < eEnd; e++) {
        const clsRaw = edgeClass[e];
        const base = edgeCost[e];
        if ((clsRaw & FLAG_FERRY) !== 0) {
          // Ferries operate on fixed timetables
          out[e] = base;
          continue;
        }

        const rc = clsRaw & 0x0f;
        const v = edgeTarget[e];
        const cW = 0.5 * (uCore + coreW[v]);
        const bW = 0.5 * (uBelt + beltW[v]);

        let mult: number;
        if (rc <= 4) {
          // Motorway / trunk & links: mostly affected by commuter belt congestion
          mult = p.ruralMotorway + bW * p.metroBeltMotorwayExtra;
        } else if (rc <= 10) {
          // Primary / secondary / tertiary arterials: affected by both urban core & belt
          mult = p.ruralArterial + cW * p.metroCoreUrbanExtra + bW * (p.metroBeltMotorwayExtra * 0.45);
        } else {
          // Unclassified / residential / service
          mult = p.ruralLocal + cW * (p.metroCoreUrbanExtra * 0.65);
        }

        // Directional commuter tidal shift (AM inbound vs PM outbound) inside metro commuter belts
        if (p.directionalBias !== 0 && bW > 0.05) {
          const dDelta = metroD[v] - uDist; // < 0 means moving inbound toward metro center
          if (Math.abs(dDelta) > 0.005) {
            const isInbound = dDelta < 0;
            const isPeakDir = p.directionalBias > 0 ? isInbound : !isInbound;
            const tidalFactor = isPeakDir
              ? 1 + p.directionalStrength * bW
              : 1 - p.directionalStrength * 0.55 * bW;
            mult *= tidalFactor;
          }
        }

        const scaled = Math.round(base * mult);
        out[e] = scaled < 1 ? 1 : scaled > 65535 ? 65535 : scaled;
      }
    }

    this.costCache.set(profileId, out);
    return out;
  }
}
