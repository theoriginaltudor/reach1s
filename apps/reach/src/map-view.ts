import maplibregl from "maplibre-gl";

const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

export interface ReachMapCallbacks {
  onMapClick(lat: number, lon: number): void;
  onMapMouseMove(lat: number, lon: number): void;
  onMapMouseOut(): void;
  onOriginDrag(lat: number, lon: number, ended: boolean): void;
}

export function isMobileViewport(): boolean {
  return window.matchMedia("(max-width: 720px)").matches;
}

export class ReachMapView {
  private readonly map: maplibregl.Map;
  private readonly marker: maplibregl.Marker;
  private pendingIsochrones: GeoJSON.FeatureCollection | null = null;
  private loaded = false;

  constructor(container: string, initialPos: { lat: number; lon: number }, callbacks: ReachMapCallbacks) {
    this.map = new maplibregl.Map({
      container,
      center: [initialPos.lon, initialPos.lat],
      zoom: isMobileViewport() ? 8.2 : 8.8,
      style: "https://tiles.openfreemap.org/styles/positron",
    });
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");

    const el = document.createElement("div");
    el.className = "origin-marker";
    this.marker = new maplibregl.Marker({ element: el, draggable: true })
      .setLngLat([initialPos.lon, initialPos.lat])
      .addTo(this.map);

    this.marker.on("drag", () => {
      const ll = this.marker.getLngLat();
      callbacks.onOriginDrag(ll.lat, ll.lng, false);
    });
    this.marker.on("dragend", () => {
      const ll = this.marker.getLngLat();
      callbacks.onOriginDrag(ll.lat, ll.lng, true);
    });

    this.map.on("load", () => {
      this.loaded = true;
      const firstSymbolId = this.map.getStyle().layers?.find((l) => l.type === "symbol")?.id;
      this.map.addSource("isochrones", { type: "geojson", data: EMPTY_FC });
      this.map.addLayer(
        {
          id: "isochrone-fill",
          type: "fill",
          source: "isochrones",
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

      if (this.pendingIsochrones) {
        this.setIsochrones(this.pendingIsochrones);
        this.pendingIsochrones = null;
      }
    });

    this.map.on("click", (e) => callbacks.onMapClick(e.lngLat.lat, e.lngLat.lng));
    this.map.on("mousemove", (e) => callbacks.onMapMouseMove(e.lngLat.lat, e.lngLat.lng));
    this.map.on("mouseout", () => callbacks.onMapMouseOut());
  }

  setIsochrones(data: GeoJSON.FeatureCollection | null): void {
    const fc = data ?? EMPTY_FC;
    if (!this.loaded) {
      this.pendingIsochrones = fc;
      return;
    }
    const src = this.map.getSource("isochrones") as maplibregl.GeoJSONSource | undefined;
    src?.setData(fc);
  }

  setOrigin(lat: number, lon: number): void {
    this.marker.setLngLat([lon, lat]);
  }

  easeTo(lon: number, lat: number, zoom: number, duration = 500): void {
    const padding = isMobileViewport()
      ? { top: 56, bottom: 90, left: 16, right: 16 }
      : { top: 24, bottom: 24, left: 372, right: 24 };
    this.map.easeTo({ center: [lon, lat], zoom, padding, duration });
  }
}
