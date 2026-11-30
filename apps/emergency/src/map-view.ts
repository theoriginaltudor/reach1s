import maplibregl from "maplibre-gl";
import { FACILITY_LAYERS, type FacilityLayerId, type RankedSite } from "./engine/optimizer.ts";

const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

export interface EmergencyMapCallbacks {
  onMapClick(lat: number, lon: number): void;
  onCandidateDrag(lat: number, lon: number, ended: boolean): void;
}

export function isMobileViewport(): boolean {
  return window.matchMedia("(max-width: 720px)").matches;
}

export class EmergencyMapView {
  private readonly map: maplibregl.Map;
  private readonly candidateMarker: maplibregl.Marker;
  private readonly pendingSources = new Map<string, GeoJSON.FeatureCollection>();
  private optPinMarkers: maplibregl.Marker[] = [];
  private selectedLayer: FacilityLayerId = "hospitals";
  private loaded = false;

  constructor(container: string, callbacks: EmergencyMapCallbacks) {
    this.map = new maplibregl.Map({
      container,
      center: [10.6, 55.95],
      zoom: isMobileViewport() ? 6.1 : 6.9,
      style: "https://tiles.openfreemap.org/styles/positron",
    });
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const el = document.createElement("div");
    el.className = "candidate-marker";
    this.candidateMarker = new maplibregl.Marker({ element: el, draggable: true }).setLngLat([12.5683, 55.6761]);
    this.candidateMarker.on("drag", () => {
      const ll = this.candidateMarker.getLngLat();
      callbacks.onCandidateDrag(ll.lat, ll.lng, false);
    });
    this.candidateMarker.on("dragend", () => {
      const ll = this.candidateMarker.getLngLat();
      callbacks.onCandidateDrag(ll.lat, ll.lng, true);
    });

    this.map.on("load", () => {
      this.loaded = true;
      const firstSymbolId = this.map.getStyle().layers?.find((l) => l.type === "symbol")?.id;

      this.map.addSource("m2-baseline", { type: "geojson", data: EMPTY_FC });
      this.map.addLayer(
        {
          id: "m2-baseline-fill",
          type: "fill",
          source: "m2-baseline",
          paint: { "fill-color": "#3b82f6", "fill-opacity": 0.11 },
        },
        firstSymbolId,
      );
      this.map.addLayer(
        {
          id: "m2-baseline-outline",
          type: "line",
          source: "m2-baseline",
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
          paint: { "fill-color": "#10b981", "fill-opacity": 0.34 },
        },
        firstSymbolId,
      );
      this.map.addLayer(
        {
          id: "m2-gain-outline",
          type: "line",
          source: "m2-gain",
          paint: { "line-color": "#059669", "line-width": 2.2, "line-opacity": 0.95 },
        },
        firstSymbolId,
      );

      this.map.addSource("m2-facilities", { type: "geojson", data: EMPTY_FC });
      this.map.addLayer({
        id: "m2-facilities-dots",
        type: "circle",
        source: "m2-facilities",
        paint: {
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 6, 3.2, 10, 5.5, 13, 7],
          "circle-color": FACILITY_LAYERS.hospitals.color,
          "circle-stroke-color": "#ffffff",
          "circle-stroke-width": 1.4,
          "circle-opacity": 0.92,
        },
      });

      for (const [id, data] of this.pendingSources) {
        const src = this.map.getSource(id) as maplibregl.GeoJSONSource | undefined;
        src?.setData(data);
      }
      this.pendingSources.clear();
      this.syncLayerStyle(this.selectedLayer);
    });

    this.map.on("click", (e) => callbacks.onMapClick(e.lngLat.lat, e.lngLat.lng));
  }

  setGeoJson(sourceId: "m2-baseline" | "m2-gain" | "m2-facilities", data: GeoJSON.FeatureCollection | null): void {
    const fc = data ?? EMPTY_FC;
    if (!this.loaded) {
      this.pendingSources.set(sourceId, fc);
      return;
    }
    const src = this.map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
    src?.setData(fc);
  }

  syncLayerStyle(layer: FacilityLayerId): void {
    this.selectedLayer = layer;
    if (!this.loaded || !this.map.getLayer("m2-facilities-dots")) return;
    const cfg = FACILITY_LAYERS[layer];
    this.map.setPaintProperty("m2-facilities-dots", "circle-color", cfg.color);
    this.map.setPaintProperty(
      "m2-facilities-dots",
      "circle-radius",
      layer === "aeds"
        ? ["interpolate", ["linear"], ["zoom"], 6, 1.5, 10, 3, 13, 5]
        : ["interpolate", ["linear"], ["zoom"], 6, 3.2, 10, 5.5, 13, 7],
    );
  }

  setCandidate(lat: number, lon: number): void {
    this.candidateMarker.setLngLat([lon, lat]);
    if (!this.candidateMarker.getElement().isConnected) {
      this.candidateMarker.addTo(this.map);
    }
  }

  clearCandidate(): void {
    this.candidateMarker.remove();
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
}
