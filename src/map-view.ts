import maplibregl from "maplibre-gl";
import { FACILITY_LAYERS, type FacilityLayerId, type RankedSite } from "./engine/optimizer.ts";
import type { SchoolRecord } from "./engine/schools.ts";

export type AppMode = "spot" | "schools" | "drive" | "optimizer";

export interface SpotRasterData {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  bounds: [number, number, number, number];
}

export interface MapModeVisibility {
  showHouses: boolean;
  showIncome: boolean;
  showAvoid: boolean;
  selectedLayer: FacilityLayerId;
  hasCandidate: boolean;
}

export interface MapViewCallbacks {
  onMapClick(lat: number, lon: number, hitInteractiveDot: boolean): void;
  onMapMoveEnd(): void;
  onMapMouseMove(lat: number, lon: number): void;
  onMapMouseOut(): void;
  onMarkerDrag(mode: AppMode, lat: number, lon: number, ended: boolean): void;
  onSchoolDotClick(school: SchoolRecord): void;
  onHouseDotClick(houseId: string): void;
  onAvoidDotClick(area: { n: string; k: string; cat: string; lat: number; lon: number }): void;
  onIncomeHover(props: { name: string; medDisp: number; avgWage: number } | null): void;
}

const TRANSPARENT_1PX =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const INTERACTIVE_DOT_LAYERS = ["schools-dots", "spot-houses-dots", "spot-avoid-dots"] as const;

type RasterImageUpdate = {
  url: string;
  coordinates: [[number, number], [number, number], [number, number], [number, number]];
};

export function isMobileViewport(): boolean {
  return window.matchMedia("(max-width: 720px)").matches;
}

export class MapView {
  private readonly map: maplibregl.Map;
  private readonly callbacks: MapViewCallbacks;
  private readonly spotCanvas = document.createElement("canvas");
  private readonly markers: Record<AppMode, maplibregl.Marker>;
  private readonly pendingSources = new Map<string, GeoJSON.FeatureCollection>();
  private pendingRaster: RasterImageUpdate | null = null;
  private loaded = false;
  private currentMode: AppMode = "spot";
  private lastVisibility: MapModeVisibility = {
    showHouses: true,
    showIncome: false,
    showAvoid: false,
    selectedLayer: "hospitals",
    hasCandidate: false,
  };
  private optPinMarkers: maplibregl.Marker[] = [];
  private activePopup: maplibregl.Popup | null = null;

  constructor(
    container: string,
    initialCoords: Record<AppMode, { lat: number; lon: number }>,
    callbacks: MapViewCallbacks,
  ) {
    this.callbacks = callbacks;
    this.map = new maplibregl.Map({
      container,
      center: isMobileViewport() ? [12.48, 55.7] : [12.38, 55.7],
      zoom: isMobileViewport() ? 9.1 : 9.7,
      style: "https://tiles.openfreemap.org/styles/positron",
    });
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    this.markers = {
      spot: this.createMarker("work-marker", "spot", initialCoords.spot),
      drive: this.createMarker("origin-marker", "drive", initialCoords.drive),
      optimizer: this.createMarker("candidate-marker", "optimizer", initialCoords.optimizer),
      schools: this.createMarker("home-marker", "schools", initialCoords.schools),
    };
    this.markers.spot.addTo(this.map);

    this.map.on("load", () => {
      this.loaded = true;
      this.registerLayers();
      for (const [id, data] of this.pendingSources) {
        const src = this.map.getSource(id) as maplibregl.GeoJSONSource | undefined;
        src?.setData(data);
      }
      this.pendingSources.clear();
      if (this.pendingRaster) {
        const src = this.map.getSource("spot-spread") as maplibregl.ImageSource | undefined;
        src?.updateImage(this.pendingRaster);
        this.pendingRaster = null;
      }
      this.syncMode(this.currentMode, this.lastVisibility);
    });

    this.map.on("click", (e) => {
      const hitLayers = INTERACTIVE_DOT_LAYERS.filter((id) => Boolean(this.map.getLayer(id)));
      const hit = hitLayers.length > 0 && this.map.queryRenderedFeatures(e.point, { layers: hitLayers }).length > 0;
      this.callbacks.onMapClick(e.lngLat.lat, e.lngLat.lng, hit);
    });
    this.map.on("moveend", () => this.callbacks.onMapMoveEnd());
    this.map.on("mousemove", (e) => this.callbacks.onMapMouseMove(e.lngLat.lat, e.lngLat.lng));
    this.map.on("mouseout", () => this.callbacks.onMapMouseOut());
  }

  private createMarker(
    className: string,
    mode: AppMode,
    pos: { lat: number; lon: number },
  ): maplibregl.Marker {
    const el = document.createElement("div");
    el.className = className;
    const marker = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([pos.lon, pos.lat]);
    marker.on("drag", () => {
      const ll = marker.getLngLat();
      this.callbacks.onMarkerDrag(mode, ll.lat, ll.lng, false);
    });
    marker.on("dragend", () => {
      const ll = marker.getLngLat();
      this.callbacks.onMarkerDrag(mode, ll.lat, ll.lng, true);
    });
    return marker;
  }

  private registerLayers(): void {
    if (this.map.getSource("isochrones")) return;
    const firstSymbolId = this.map.getStyle().layers?.find((l) => l.type === "symbol")?.id;

    this.map.addSource("isochrones", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer(
      {
        id: "isochrone-fill",
        type: "fill",
        source: "isochrones",
        layout: { visibility: "none" },
        paint: {
          "fill-color": [
            "match",
            ["get", "thresholdMin"],
            15, "#10b981",
            30, "#06b6d4",
            45, "#3b82f6",
            60, "#6366f1",
            "#6366f1",
          ],
          "fill-opacity": [
            "match",
            ["get", "thresholdMin"],
            15, 0.3,
            30, 0.22,
            45, 0.17,
            60, 0.14,
            0.14,
          ],
        },
      },
      firstSymbolId,
    );
    this.map.addLayer(
      {
        id: "isochrone-outline",
        type: "line",
        source: "isochrones",
        layout: { visibility: "none" },
        paint: {
          "line-color": [
            "match",
            ["get", "thresholdMin"],
            15, "#059669",
            30, "#0891b2",
            45, "#2563eb",
            60, "#4f46e5",
            "#4f46e5",
          ],
          "line-width": 1.6,
          "line-opacity": 0.85,
        },
      },
      firstSymbolId,
    );

    this.map.addSource("m2-baseline", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer(
      {
        id: "m2-baseline-fill",
        type: "fill",
        source: "m2-baseline",
        layout: { visibility: "none" },
        paint: { "fill-color": "#3b82f6", "fill-opacity": 0.11 },
      },
      firstSymbolId,
    );
    this.map.addLayer(
      {
        id: "m2-baseline-outline",
        type: "line",
        source: "m2-baseline",
        layout: { visibility: "none" },
        paint: { "line-color": "#60a5fa", "line-width": 1.1, "line-opacity": 0.55 },
      },
      firstSymbolId,
    );

    this.map.addSource("m2-gain", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer(
      {
        id: "m2-gain-fill",
        type: "fill",
        source: "m2-gain",
        layout: { visibility: "none" },
        paint: { "fill-color": "#10b981", "fill-opacity": 0.34 },
      },
      firstSymbolId,
    );
    this.map.addLayer(
      {
        id: "m2-gain-outline",
        type: "line",
        source: "m2-gain",
        layout: { visibility: "none" },
        paint: { "line-color": "#059669", "line-width": 2.2, "line-opacity": 0.95 },
      },
      firstSymbolId,
    );

    this.map.addSource("m2-facilities", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer({
      id: "m2-facilities-dots",
      type: "circle",
      source: "m2-facilities",
      layout: { visibility: "none" },
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 3, 10, 5.5, 13, 7],
        "circle-color": FACILITY_LAYERS.hospitals.color,
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 1.4,
        "circle-opacity": 0.92,
      },
    });

    this.map.addSource("schools-zones", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer(
      {
        id: "schools-zones-fill",
        type: "fill",
        source: "schools-zones",
        layout: { visibility: "none" },
        paint: {
          "fill-color": ["case", ["<=", ["get", "thresholdMin"], 5.5], "#eab308", "#f59e0b"],
          "fill-opacity": ["case", ["<=", ["get", "thresholdMin"], 5.5], 0.24, 0.16],
        },
      },
      firstSymbolId,
    );
    this.map.addLayer(
      {
        id: "schools-zones-outline",
        type: "line",
        source: "schools-zones",
        layout: { visibility: "none" },
        paint: { "line-color": "#d97706", "line-width": 1.4, "line-opacity": 0.72 },
      },
      firstSymbolId,
    );

    this.map.addSource("schools-home", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer(
      {
        id: "schools-home-fill",
        type: "fill",
        source: "schools-home",
        layout: { visibility: "none" },
        paint: { "fill-color": "#06b6d4", "fill-opacity": 0.14 },
      },
      firstSymbolId,
    );
    this.map.addLayer(
      {
        id: "schools-home-outline",
        type: "line",
        source: "schools-home",
        layout: { visibility: "none" },
        paint: { "line-color": "#0891b2", "line-width": 2.4, "line-opacity": 0.95 },
      },
      firstSymbolId,
    );

    this.map.addSource("schools-points", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer({
      id: "schools-dots",
      type: "circle",
      source: "schools-points",
      layout: { visibility: "none" },
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          6, ["case", ["==", ["get", "q"], 1], 3.4, 2.0],
          10, ["case", ["==", ["get", "q"], 1], 6.0, 3.8],
          13, ["case", ["==", ["get", "q"], 1], 8.2, 5.4],
        ],
        "circle-color": [
          "match",
          ["get", "band"],
          3, "#facc15",
          2, "#34d399",
          1, "#60a5fa",
          "#94a3b8",
        ],
        "circle-stroke-color": ["case", ["==", ["get", "q"], 1], "#0f172a", "#ffffff"],
        "circle-stroke-width": ["case", ["==", ["get", "q"], 1], 2.0, 1.0],
        "circle-opacity": ["case", ["==", ["get", "q"], 1], 0.98, 0.58],
      },
    });

    this.map.addSource("spot-income", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer(
      {
        id: "spot-income-fill",
        type: "fill",
        source: "spot-income",
        layout: { visibility: "none" },
        paint: {
          "fill-color": [
            "interpolate",
            ["linear"],
            ["get", "medDisp"],
            255000, "#e2e8f0",
            300000, "#93c5fd",
            350000, "#3b82f6",
            410000, "#6366f1",
            480000, "#7c3aed",
          ],
          "fill-opacity": 0.38,
        },
      },
      firstSymbolId,
    );
    this.map.addLayer(
      {
        id: "spot-income-outline",
        type: "line",
        source: "spot-income",
        layout: { visibility: "none" },
        paint: { "line-color": "#475569", "line-width": 0.9, "line-opacity": 0.5 },
      },
      firstSymbolId,
    );

    this.map.addSource("spot-spread", {
      type: "image",
      url: TRANSPARENT_1PX,
      coordinates: [
        [11.5, 56.2],
        [13.0, 56.2],
        [13.0, 55.2],
        [11.5, 55.2],
      ],
    });
    this.map.addLayer(
      {
        id: "spot-spread-raster",
        type: "raster",
        source: "spot-spread",
        layout: { visibility: "visible" },
        paint: {
          "raster-opacity": 0.58,
          "raster-resampling": "linear",
          "raster-fade-duration": 0,
        },
      },
      firstSymbolId,
    );

    this.map.addSource("spot-rings", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer(
      {
        id: "spot-rings-outline",
        type: "line",
        source: "spot-rings",
        layout: { visibility: "visible" },
        paint: {
          "line-color": "#0f172a",
          "line-width": 1.1,
          "line-opacity": 0.34,
          "line-dasharray": [3, 2],
        },
      },
      firstSymbolId,
    );

    this.map.addSource("spot-avoid-rings", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer(
      {
        id: "spot-avoid-fill",
        type: "fill",
        source: "spot-avoid-rings",
        layout: { visibility: "none" },
        paint: {
          "fill-color": [
            "match",
            ["get", "cat"],
            "parallelsamfund", "#dc2626",
            "udsat", "#ef4444",
            "#f97316",
          ],
          "fill-opacity": 0.13,
        },
      },
      firstSymbolId,
    );
    this.map.addLayer(
      {
        id: "spot-avoid-outline",
        type: "line",
        source: "spot-avoid-rings",
        layout: { visibility: "none" },
        paint: {
          "line-color": [
            "match",
            ["get", "cat"],
            "parallelsamfund", "#dc2626",
            "udsat", "#ef4444",
            "#ea580c",
          ],
          "line-width": 1.5,
          "line-dasharray": [2, 2],
          "line-opacity": 0.78,
        },
      },
      firstSymbolId,
    );

    this.map.addSource("spot-avoid-pts", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer({
      id: "spot-avoid-dots",
      type: "circle",
      source: "spot-avoid-pts",
      layout: { visibility: "none" },
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 3, 10, 5, 13, 6.5],
        "circle-color": [
          "match",
          ["get", "cat"],
          "parallelsamfund", "#b91c1c",
          "udsat", "#dc2626",
          "#ea580c",
        ],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 1.5,
      },
    });

    this.map.addSource("spot-houses", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer({
      id: "spot-houses-dots",
      type: "circle",
      source: "spot-houses",
      layout: { visibility: "visible" },
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], 7, 3.6, 10, 5.8, 13, 7.8],
        "circle-color": [
          "step",
          ["get", "score"],
          "#f59e0b",
          58, "#84cc16",
          75, "#10b981",
        ],
        "circle-stroke-color": "#ffffff",
        "circle-stroke-width": 1.8,
        "circle-opacity": 0.96,
      },
    });

    for (const lyr of INTERACTIVE_DOT_LAYERS) {
      this.map.on("mouseenter", lyr, () => {
        this.map.getCanvas().style.cursor = "pointer";
      });
      this.map.on("mouseleave", lyr, () => {
        this.map.getCanvas().style.cursor = "";
      });
    }

    this.map.on("click", "schools-dots", (e) => {
      const feat = e.features?.[0];
      if (!feat || feat.geometry.type !== "Point") return;
      e.originalEvent.stopPropagation();
      const p = feat.properties as Record<string, unknown>;
      const [lon, lat] = feat.geometry.coordinates;
      this.callbacks.onSchoolDotClick({
        id: String(p.id ?? ""),
        n: String(p.n ?? ""),
        t: Number(p.t) === 1 ? 1 : 0,
        k: String(p.k ?? ""),
        a: String(p.a ?? ""),
        g: Number(p.g ?? 0),
        e: Number(p.e ?? 0),
        ue: Number(p.ue ?? 0),
        sig: Number(p.sig) === 1 ? 1 : 0,
        rg: Number(p.rg ?? 0),
        ru: Number(p.ru ?? 0),
        lat,
        lon,
        u: 0,
      });
    });

    this.map.on("click", "spot-houses-dots", (e) => {
      const feat = e.features?.[0];
      if (!feat || feat.geometry.type !== "Point") return;
      e.originalEvent.stopPropagation();
      const id = String((feat.properties as Record<string, unknown>)?.id ?? "");
      if (id) this.callbacks.onHouseDotClick(id);
    });

    this.map.on("click", "spot-avoid-dots", (e) => {
      const feat = e.features?.[0];
      if (!feat || feat.geometry.type !== "Point") return;
      e.originalEvent.stopPropagation();
      const p = feat.properties as Record<string, unknown>;
      const [lon, lat] = feat.geometry.coordinates;
      this.callbacks.onAvoidDotClick({
        n: String(p.n ?? ""),
        k: String(p.k ?? ""),
        cat: String(p.cat ?? ""),
        lat,
        lon,
      });
    });

    this.map.on("mousemove", "spot-income-fill", (e) => {
      const p = e.features?.[0]?.properties as Record<string, unknown> | undefined;
      if (!p) return;
      this.callbacks.onIncomeHover({
        name: String(p.name ?? ""),
        medDisp: Number(p.medDisp ?? 0),
        avgWage: Number(p.avgWage ?? 0),
      });
    });
    this.map.on("mouseleave", "spot-income-fill", () => {
      this.callbacks.onIncomeHover(null);
    });
  }

  private setLayerVisibility(id: string, visible: boolean): void {
    if (!this.loaded || !this.map.getLayer(id)) return;
    this.map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
  }

  setGeoJson(sourceId: string, data: GeoJSON.FeatureCollection | null): void {
    const fc = data ?? EMPTY_FC;
    if (!this.loaded) {
      this.pendingSources.set(sourceId, fc);
      return;
    }
    const src = this.map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
    src?.setData(fc);
  }

  setSpotRaster(raster: SpotRasterData): void {
    this.spotCanvas.width = raster.width;
    this.spotCanvas.height = raster.height;
    const ctx = this.spotCanvas.getContext("2d");
    if (!ctx) return;
    ctx.putImageData(
      new ImageData(new Uint8ClampedArray(raster.rgba), raster.width, raster.height),
      0,
      0,
    );
    const [minLon, minLat, maxLon, maxLat] = raster.bounds;
    const update: RasterImageUpdate = {
      url: this.spotCanvas.toDataURL("image/png"),
      coordinates: [
        [minLon, maxLat],
        [maxLon, maxLat],
        [maxLon, minLat],
        [minLon, minLat],
      ],
    };
    if (!this.loaded) {
      this.pendingRaster = update;
      return;
    }
    const src = this.map.getSource("spot-spread") as maplibregl.ImageSource | undefined;
    src?.updateImage(update);
  }

  syncMode(mode: AppMode, vis: MapModeVisibility): void {
    this.currentMode = mode;
    this.lastVisibility = vis;

    const isSpot = mode === "spot";
    const isDrive = mode === "drive";
    const isOpt = mode === "optimizer";
    const isSchools = mode === "schools";

    const layerStates: readonly [string, boolean][] = [
      ["isochrone-fill", isDrive],
      ["isochrone-outline", isDrive],
      ["m2-baseline-fill", isOpt],
      ["m2-baseline-outline", isOpt],
      ["m2-gain-fill", isOpt],
      ["m2-gain-outline", isOpt],
      ["m2-facilities-dots", isOpt],
      ["schools-zones-fill", isSchools],
      ["schools-zones-outline", isSchools],
      ["schools-home-fill", isSchools],
      ["schools-home-outline", isSchools],
      ["schools-dots", isSchools],
      ["spot-spread-raster", isSpot],
      ["spot-rings-outline", isSpot],
      ["spot-income-fill", isSpot && vis.showIncome],
      ["spot-income-outline", isSpot && vis.showIncome],
      ["spot-avoid-fill", isSpot && vis.showAvoid],
      ["spot-avoid-outline", isSpot && vis.showAvoid],
      ["spot-avoid-dots", isSpot && vis.showAvoid],
      ["spot-houses-dots", isSpot && vis.showHouses],
    ];
    for (const [id, visible] of layerStates) {
      this.setLayerVisibility(id, visible);
    }

    if (!isSchools && !isSpot) this.closePopup();
    if (!isOpt) this.clearRankedPins();

    for (const m of ["spot", "drive", "optimizer", "schools"] as const) {
      const shouldShow = m === mode && (m !== "optimizer" || vis.hasCandidate);
      const marker = this.markers[m];
      if (shouldShow && !marker.getElement().isConnected) marker.addTo(this.map);
      else if (!shouldShow && marker.getElement().isConnected) marker.remove();
    }

    if (isOpt && this.loaded && this.map.getLayer("m2-facilities-dots")) {
      const cfg = FACILITY_LAYERS[vis.selectedLayer];
      this.map.setPaintProperty("m2-facilities-dots", "circle-color", cfg.color);
      this.map.setPaintProperty(
        "m2-facilities-dots",
        "circle-radius",
        vis.selectedLayer === "aeds"
          ? ["interpolate", ["linear"], ["zoom"], 6, 1.5, 10, 3, 13, 5]
          : ["interpolate", ["linear"], ["zoom"], 6, 3.2, 10, 5.5, 13, 7],
      );
    }
  }

  setMarkerPosition(mode: AppMode, lat: number, lon: number, attach: boolean): void {
    const marker = this.markers[mode];
    marker.setLngLat([lon, lat]);
    if (attach && !marker.getElement().isConnected) marker.addTo(this.map);
  }

  removeMarker(mode: AppMode): void {
    this.markers[mode].remove();
  }

  clearRankedPins(): void {
    for (const m of this.optPinMarkers) m.remove();
    this.optPinMarkers = [];
  }

  setRankedPins(sites: readonly RankedSite[], onSelect: (site: RankedSite) => void): void {
    this.clearRankedPins();
    for (const s of sites) {
      const pin = document.createElement("div");
      pin.className = "opt-pin-marker";
      pin.textContent = String(s.rank);
      pin.addEventListener("click", (ev) => {
        ev.stopPropagation();
        onSelect(s);
      });
      this.optPinMarkers.push(
        new maplibregl.Marker({ element: pin }).setLngLat([s.lon, s.lat]).addTo(this.map),
      );
    }
  }

  showPopup(lon: number, lat: number, content: string | HTMLElement, offset = 12): void {
    this.closePopup();
    const popup = new maplibregl.Popup({ className: "school-popup", offset, closeOnClick: true }).setLngLat([
      lon,
      lat,
    ]);
    if (typeof content === "string") popup.setHTML(content);
    else popup.setDOMContent(content);
    this.activePopup = popup.addTo(this.map);
  }

  closePopup(): void {
    if (this.activePopup) {
      this.activePopup.remove();
      this.activePopup = null;
    }
  }

  easeTo(lon: number, lat: number, zoom: number, duration = 500, keepHigherZoom = false): void {
    const padding = isMobileViewport()
      ? { top: 56, bottom: 90, left: 16, right: 16 }
      : { top: 24, bottom: 24, left: 372, right: 24 };
    this.map.easeTo({
      center: [lon, lat],
      zoom: keepHigherZoom ? Math.max(this.map.getZoom(), zoom) : zoom,
      padding,
      duration,
    });
  }

  getViewportClipBbox(): readonly [number, number, number, number] | undefined {
    if (!this.loaded || this.map.getZoom() < 9.5) return undefined;
    const b = this.map.getBounds();
    const lonPad = (b.getEast() - b.getWest()) * 0.22;
    const latPad = (b.getNorth() - b.getSouth()) * 0.22;
    return [
      Math.max(7.8, b.getWest() - lonPad),
      Math.max(54.3, b.getSouth() - latPad),
      Math.min(15.6, b.getEast() + lonPad),
      Math.min(58.0, b.getNorth() + latPad),
    ];
  }
}
