import maplibregl from "maplibre-gl";
import type { SchoolRecord } from "./engine/schools.ts";
import { FIT_GOOD_MIN, FIT_GREAT_MIN } from "./format.ts";

export type HomeFinderMode = "spot" | "schools";

export interface MapCamera {
  lon: number;
  lat: number;
  zoom: number;
}

export interface SpotRasterData {
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
  bounds: [number, number, number, number];
}

export interface HomeFinderVisibility {
  showHouses: boolean;
  showIncome: boolean;
  showAvoid: boolean;
}

export interface HomeFinderMapCallbacks {
  onMapClick(lat: number, lon: number, hitInteractiveDot: boolean): void;
  onMapMoveEnd(): void;
  onMarkerDrag(mode: HomeFinderMode, lat: number, lon: number, ended: boolean): void;
  onSchoolDotClick(school: SchoolRecord): void;
  onHouseDotClick(houseId: string): void;
  onAvoidDotClick(area: { n: string; k: string; cat: string; lat: number; lon: number }): void;
  onIncomeHover(props: { name: string; medDisp: number; avgWage: number } | null): void;
}

const TRANSPARENT_1PX =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const EMPTY_FC: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const INTERACTIVE_DOT_LAYERS = ["schools-dots", "spot-houses-dots", "spot-avoid-dots"] as const;
const BASEMAP = {
  light: "https://tiles.openfreemap.org/styles/positron",
  dark: "https://tiles.openfreemap.org/styles/dark",
} as const;
const DARK_QUERY = "(prefers-color-scheme: dark)";
/** Home dot radius by zoom; the ink outline layer draws just outside it. */
const HOUSE_DOT_RADIUS: [number, number][] = [
  [7, 3.6],
  [10, 5.8],
  [13, 7.8],
];
const HOUSE_DOT_STROKE = 1.6;

type RasterImageUpdate = {
  url: string;
  coordinates: [[number, number], [number, number], [number, number], [number, number]];
};

export function isMobileViewport(): boolean {
  return window.matchMedia("(max-width: 720px)").matches;
}

/** Reads a color token from `:root` so map paint matches the CSS (fit pills, legend). */
function cssToken(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

function prefersDark(): boolean {
  return window.matchMedia(DARK_QUERY).matches;
}

/**
 * Map paint for the current colour scheme. Every value comes from a `:root` token in
 * style.css, which redefines them under `prefers-color-scheme: dark`; the fallbacks are
 * the light-theme values.
 */
function mapPalette() {
  return {
    ink: cssToken("--map-ink", "#14303A"),
    ink2: cssToken("--map-ink-2", "#52666C"),
    dotRing: cssToken("--dot-ring", "#FFFFFF"),
    band1: cssToken("--band-1", "#A9C6E8"),
    band2: cssToken("--band-2", "#4C86C6"),
    band3: cssToken("--band-3", "#1D4E89"),
    fitGreat: cssToken("--fit-great", "#1F7A4D"),
    fitGood: cssToken("--fit-good", "#86B07A"),
    fitMixed: cssToken("--fit-mixed", "#C98F2E"),
    watch1: cssToken("--watch-1", "#6B3A16"),
    watch2: cssToken("--watch-2", "#8A5A12"),
    watch3: cssToken("--watch-3", "#B7791F"),
    income: [
      cssToken("--income-0", "#E3EAE8"),
      cssToken("--income-1", "#B6C8C9"),
      cssToken("--income-2", "#7E9DA3"),
      cssToken("--income-3", "#45707A"),
      cssToken("--income-4", "#14303A"),
    ],
  };
}

export class HomeFinderMapView {
  private readonly map: maplibregl.Map;
  private readonly callbacks: HomeFinderMapCallbacks;
  private readonly spotCanvas = document.createElement("canvas");
  private readonly markers: Record<HomeFinderMode, maplibregl.Marker>;
  /** Latest data per source, so a basemap swap (light/dark) can rebuild the overlays. */
  private readonly sourceData = new Map<string, GeoJSON.FeatureCollection>();
  private lastRaster: RasterImageUpdate | null = null;
  private loaded = false;
  private currentMode: HomeFinderMode = "spot";
  private lastVisibility: HomeFinderVisibility = {
    showHouses: true,
    showIncome: false,
    showAvoid: false,
  };
  private activePopup: maplibregl.Popup | null = null;

  constructor(
    container: string,
    initialCoords: Record<HomeFinderMode, { lat: number; lon: number }>,
    callbacks: HomeFinderMapCallbacks,
    initialOptions?: { mode?: HomeFinderMode; camera?: MapCamera | null },
  ) {
    this.callbacks = callbacks;
    this.currentMode = initialOptions?.mode ?? "spot";
    const desktop = !isMobileViewport();
    const camera = initialOptions?.camera;
    const center: [number, number] = camera
      ? [camera.lon, camera.lat]
      : this.currentMode === "schools"
        ? [initialCoords.schools.lon, initialCoords.schools.lat]
        : [
            initialCoords.spot.lon - (desktop ? 0.18 : 0.08),
            initialCoords.spot.lat + 0.02,
          ];
    const overviewZoom =
      this.currentMode === "schools" ? (desktop ? 12.2 : 11.4) : desktop ? 9.7 : 9.1;
    // The saved camera is wherever the last session ended, often zoomed onto one home.
    // Keep its centre but open no closer than the overview, so you can see where you are.
    const zoom = camera ? Math.min(camera.zoom, overviewZoom) : overviewZoom;

    this.map = new maplibregl.Map({
      container,
      center,
      zoom,
      style: prefersDark() ? BASEMAP.dark : BASEMAP.light,
      attributionControl: false,
    });
    // Zoom buttons are hidden on phones via CSS (pinch is available there); the compact
    // attribution is moved clear of the bottom sheet by CSS as well.
    this.map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    this.map.addControl(new maplibregl.AttributionControl({ compact: true }), "bottom-right");
    this.map.once("idle", () => {
      this.map
        .getContainer()
        .querySelector(".maplibregl-ctrl-attrib.maplibregl-compact-show")
        ?.classList.remove("maplibregl-compact-show");
    });

    this.markers = {
      spot: this.createMarker("work-marker", "spot", initialCoords.spot),
      schools: this.createMarker("home-marker", "schools", initialCoords.schools),
    };
    this.markers[this.currentMode].addTo(this.map);

    // One handler for the first style and every theme swap: a swap tears down the
    // overlays, and this re-adds them. Fires again whenever a style finishes loading.
    this.map.on("style.load", () => this.onStyleReady());
    this.bindLayerEvents();

    // Follow the device's light/dark setting live: swap the basemap, then rebuild the
    // overlays with the other theme's tokens and the data they last held.
    window.matchMedia(DARK_QUERY).addEventListener("change", () => {
      this.loaded = false;
      this.map.setStyle(prefersDark() ? BASEMAP.dark : BASEMAP.light, { diff: false });
    });

    this.map.on("click", (e) => {
      const hitLayers = INTERACTIVE_DOT_LAYERS.filter((id) => Boolean(this.map.getLayer(id)));
      const hit = hitLayers.length > 0 && this.map.queryRenderedFeatures(e.point, { layers: hitLayers }).length > 0;
      this.callbacks.onMapClick(e.lngLat.lat, e.lngLat.lng, hit);
    });
    this.map.on("moveend", () => this.callbacks.onMapMoveEnd());
  }

  private createMarker(
    className: string,
    mode: HomeFinderMode,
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

  /** Adds the overlays to a freshly loaded style and refills them. */
  private onStyleReady(): void {
    this.registerLayers();
    this.loaded = true;
    for (const [id, data] of this.sourceData) {
      (this.map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(data);
    }
    if (this.lastRaster) {
      (this.map.getSource("spot-spread") as maplibregl.ImageSource | undefined)?.updateImage(this.lastRaster);
    }
    this.syncMode(this.currentMode, this.lastVisibility);
  }

  private registerLayers(): void {
    if (this.map.getSource("schools-zones")) return;
    const c = mapPalette();
    const firstSymbolId = this.map.getStyle().layers?.find((l) => l.type === "symbol")?.id;

    this.map.addSource("schools-zones", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer(
      {
        id: "schools-zones-fill",
        type: "fill",
        source: "schools-zones",
        layout: { visibility: "none" },
        paint: {
          "fill-color": c.band2,
          "fill-opacity": ["case", ["<=", ["get", "thresholdMin"], 5.5], 0.2, 0.11],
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
        paint: { "line-color": c.band3, "line-width": 1, "line-opacity": 0.5 },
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
        paint: { "fill-color": c.ink, "fill-opacity": 0.07 },
      },
      firstSymbolId,
    );
    this.map.addLayer(
      {
        id: "schools-home-outline",
        type: "line",
        source: "schools-home",
        layout: { visibility: "none" },
        paint: { "line-color": c.ink, "line-width": 2, "line-opacity": 0.9 },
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
          3, c.band3,
          2, c.band2,
          1, c.band1,
          "#9AA8AD",
        ],
        "circle-stroke-color": ["case", ["==", ["get", "q"], 1], c.ink, c.dotRing],
        "circle-stroke-width": ["case", ["==", ["get", "q"], 1], 1.6, 1.0],
        "circle-opacity": ["case", ["==", ["get", "q"], 1], 1, 0.62],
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
            255000, c.income[0],
            300000, c.income[1],
            350000, c.income[2],
            410000, c.income[3],
            480000, c.income[4],
          ],
          "fill-opacity": 0.4,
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
        paint: { "line-color": c.ink2, "line-width": 0.8, "line-opacity": 0.5 },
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
          "raster-opacity": 0.8,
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
          "line-color": c.ink,
          "line-width": 1,
          "line-opacity": 0.4,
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
            "parallelsamfund", c.watch1,
            "udsat", c.watch2,
            c.fitMixed,
          ],
          "fill-opacity": 0.12,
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
            "parallelsamfund", c.watch1,
            "udsat", c.watch2,
            c.watch3,
          ],
          "line-width": 1.2,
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
          "parallelsamfund", c.watch1,
          "udsat", c.watch2,
          c.watch3,
        ],
        "circle-stroke-color": c.dotRing,
        "circle-stroke-width": 1.5,
      },
    });

    // Home dots: tier fill, a white stroke, and a thin ink outline drawn by a slightly
    // larger circle underneath, so light tiers still read on the green score surface.
    this.map.addSource("spot-houses", { type: "geojson", data: EMPTY_FC });
    this.map.addLayer({
      id: "spot-houses-outline",
      type: "circle",
      source: "spot-houses",
      layout: { visibility: "visible" },
      paint: {
        "circle-radius": [
          "interpolate",
          ["linear"],
          ["zoom"],
          ...HOUSE_DOT_RADIUS.flatMap(([z, r]) => [z, r + HOUSE_DOT_STROKE + 0.9]),
        ],
        "circle-color": c.ink,
        "circle-opacity": 0.75,
      },
    });
    this.map.addLayer({
      id: "spot-houses-dots",
      type: "circle",
      source: "spot-houses",
      layout: { visibility: "visible" },
      paint: {
        "circle-radius": ["interpolate", ["linear"], ["zoom"], ...HOUSE_DOT_RADIUS.flat()],
        "circle-color": [
          "step",
          ["get", "score"],
          c.fitMixed,
          FIT_GOOD_MIN, c.fitGood,
          FIT_GREAT_MIN, c.fitGreat,
        ],
        "circle-stroke-color": c.dotRing,
        "circle-stroke-width": HOUSE_DOT_STROKE,
        "circle-opacity": 1,
      },
    });

  }

  /**
   * Layer-scoped listeners live on the map, not the style, so they survive a basemap
   * swap; bind them once. MapLibre skips layers that don't exist yet.
   */
  private bindLayerEvents(): void {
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
        ...(Number(p.st) === 1 ? { st: 1 as const } : {}),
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
    this.sourceData.set(sourceId, fc);
    if (!this.loaded) return;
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
    this.lastRaster = update;
    if (!this.loaded) return;
    const src = this.map.getSource("spot-spread") as maplibregl.ImageSource | undefined;
    src?.updateImage(update);
  }

  syncMode(mode: HomeFinderMode, vis: HomeFinderVisibility): void {
    this.currentMode = mode;
    this.lastVisibility = vis;

    const isSpot = mode === "spot";
    const isSchools = mode === "schools";

    const layerStates: readonly [string, boolean][] = [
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
      ["spot-houses-outline", isSpot && vis.showHouses],
      ["spot-houses-dots", isSpot && vis.showHouses],
    ];
    for (const [id, visible] of layerStates) {
      this.setLayerVisibility(id, visible);
    }

    for (const m of ["spot", "schools"] as const) {
      const shouldShow = m === mode;
      const marker = this.markers[m];
      if (shouldShow && !marker.getElement().isConnected) marker.addTo(this.map);
      else if (!shouldShow && marker.getElement().isConnected) marker.remove();
    }
  }

  setMarkerPosition(mode: HomeFinderMode, lat: number, lon: number, attach: boolean): void {
    const marker = this.markers[mode];
    marker.setLngLat([lon, lat]);
    if (attach && !marker.getElement().isConnected) marker.addTo(this.map);
  }

  setSpotPinMode(mode: "work" | "area"): void {
    this.markers.spot.getElement().classList.toggle("area-pin", mode === "area");
  }

  showPopup(lon: number, lat: number, content: string | HTMLElement, offset = 12): void {
    this.closePopup();
    // On phones the popup always hangs above its point, so fitPopupInView can place it
    // between the top bar and the sheet without the anchor flipping mid-pan.
    const popup = new maplibregl.Popup({
      className: "school-popup",
      offset,
      closeOnClick: true,
      maxWidth: "none",
      ...(isMobileViewport() ? { anchor: "bottom" as const } : {}),
    }).setLngLat([lon, lat]);
    if (typeof content === "string") popup.setHTML(content);
    else popup.setDOMContent(content);
    this.activePopup = popup.addTo(this.map);
    this.fitPopupInView(popup, offset);
  }

  /** Screen area not covered by the phone top bar and sheet, or the desktop panel. */
  private clearArea(): { top: number; bottom: number; left: number; right: number } {
    const gap = 10;
    const area = { top: gap, bottom: window.innerHeight - gap, left: gap, right: window.innerWidth - gap };
    const hud = document.getElementById("hud")?.getBoundingClientRect();
    if (isMobileViewport()) {
      const bar = document.getElementById("mobile-bar")?.getBoundingClientRect();
      if (bar) area.top = bar.bottom + gap;
      // The legend sits under the bar; keep popups clear of it too.
      const legend = document.getElementById("map-legend-pill");
      if (legend && legend.getClientRects().length > 0) area.top = Math.max(area.top, legend.getBoundingClientRect().bottom + gap);
      if (hud) area.bottom = hud.top - gap;
    } else if (hud) {
      area.left = hud.right + gap;
    }
    return area;
  }

  /**
   * Once the camera settles, caps the popup's height to the clear area (phones) and
   * pans just enough that the whole popup sits inside it.
   */
  private fitPopupInView(popup: maplibregl.Popup, offset: number): void {
    const run = () => {
      if (this.activePopup !== popup) return;
      const el = popup.getElement();
      if (!el) return;
      const area = this.clearArea();
      const content = el.querySelector<HTMLElement>(".maplibregl-popup-content");
      if (content && isMobileViewport()) {
        content.style.maxHeight = `${Math.max(180, area.bottom - area.top - offset - 12)}px`;
      }
      const r = el.getBoundingClientRect();
      let dx = 0;
      let dy = 0;
      if (r.top < area.top) dy = r.top - area.top;
      else if (r.bottom > area.bottom) dy = Math.min(r.bottom - area.bottom, r.top - area.top);
      if (r.left < area.left) dx = r.left - area.left;
      else if (r.right > area.right) dx = Math.min(r.right - area.right, r.left - area.left);
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
      const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.map.panBy([dx, dy], { duration: reduce ? 0 : 240 });
    };
    if (this.map.isMoving()) this.map.once("moveend", () => requestAnimationFrame(run));
    else requestAnimationFrame(() => requestAnimationFrame(run));
  }

  closePopup(): void {
    if (this.activePopup) {
      this.activePopup.remove();
      this.activePopup = null;
    }
  }

  /**
   * `roomForPopup` pushes the target lower on phones so a popup anchored above it
   * clears the top bar.
   */
  easeTo(
    lon: number,
    lat: number,
    zoom: number,
    duration = 500,
    keepHigherZoom = false,
    roomForPopup = false,
  ): void {
    const mobile = isMobileViewport();
    const popupTop = roomForPopup ? Math.min(360, Math.round(window.innerHeight * 0.4)) : 0;
    const padding = mobile
      ? { top: 64 + popupTop, bottom: 140, left: 16, right: 16 }
      : { top: 24 + (roomForPopup ? 200 : 0), bottom: 24, left: 416, right: 24 };
    this.map.easeTo({
      center: [lon, lat],
      zoom: keepHigherZoom ? Math.max(this.map.getZoom(), zoom) : zoom,
      padding,
      duration,
    });
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  getCamera(): MapCamera {
    const c = this.map.getCenter();
    return {
      lon: Number(c.lng.toFixed(5)),
      lat: Number(c.lat.toFixed(5)),
      zoom: Number(this.map.getZoom().toFixed(2)),
    };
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
