import { KM_PER_DEG_LAT, approxDistKm } from "@reach1s/core";
import type { CommuteMode, TransitReliabilityTier } from "./engine/transit.ts";
import { DANISH_WORK_HUBS } from "./setup.ts";

/** Score thresholds shared by the fit label, list pills and map dot colors. */
export const FIT_GREAT_MIN = 75;
export const FIT_GOOD_MIN = 58;

export type FitTier = "great" | "good" | "mixed";

export function fitTier(score: number): FitTier {
  return score >= FIT_GREAT_MIN ? "great" : score >= FIT_GOOD_MIN ? "good" : "mixed";
}

export function fmtDkk(dkk: number): string {
  if (dkk >= 1_000_000) return `${(dkk / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
  return `${Math.round(dkk / 1000)}k`;
}

/** Danish digit grouping with dots, e.g. `16.258`. */
export function fmtThousands(n: number): string {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
}

/** Full Danish cash price: dot thousands separators and "kr.", e.g. `3.445.000 kr.` */
export function fmtKr(dkk: number): string {
  return `${fmtThousands(dkk)} kr.`;
}

/**
 * HTML for a number set in tabular figures: the font's tabular period and comma are
 * figure-wide, so separators get a proportional span to keep `3.445.000` tight.
 */
export function tabularHtml(s: string): string {
  return s.replace(/[.,]/g, (c) => `<span class="sep">${c}</span>`);
}

/** Short price for compact places, e.g. `4.5M kr.` */
export function fmtKrShort(dkk: number): string {
  return `${fmtDkk(dkk)} kr.`;
}

export function fmtCount(n: number): string {
  return n.toLocaleString();
}

export function plural(n: number, one: string, many: string): string {
  return n === 1 ? one : many;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) =>
    c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : c === '"' ? "&quot;" : "&#39;",
  );
}

export function homeTypeLabel(t: 0 | 1 | 2): string {
  return t === 2 ? "Apartment" : t === 1 ? "Townhouse" : "House";
}

export interface ReliabilityInfo {
  short: string;
  detail: string;
  cls: "rel-high" | "rel-mid" | "rel-low";
}

export function reliabilityInfo(tier: TransitReliabilityTier): ReliabilityInfo | null {
  if (tier === 3) return { short: "Reliable", detail: "Reliable (Metro / S-tog)", cls: "rel-high" };
  if (tier === 2) return { short: "Usually on time", detail: "Usually on time (Bus / Letbane)", cls: "rel-mid" };
  if (tier === 1) return { short: "Delays common", detail: "Delays common (DSB Regional / IC)", cls: "rel-low" };
  return null;
}

export function commuteModeWord(mode: CommuteMode): string {
  return mode === "transit" ? "transit" : mode === "bike_transit" ? "bike+train" : "drive";
}

export function commuteModeTitle(mode: CommuteMode): string {
  return mode === "transit" ? "Transit" : mode === "bike_transit" ? "Bike + train" : "Car";
}

export function pricePerM2K(p: number, pm: number | undefined, m2: number): number {
  return Math.round((pm || p / Math.max(1, m2)) / 1000);
}

export function makeCircleRing(lat: number, lon: number, radiusKm: number, steps = 36): number[][] {
  const cosLat = Math.cos((lat * Math.PI) / 180);
  const dLat = radiusKm / KM_PER_DEG_LAT;
  const dLon = radiusKm / (KM_PER_DEG_LAT * cosLat);
  const pts: number[][] = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push([lon + Math.cos(a) * dLon, lat + Math.sin(a) * dLat]);
  }
  return pts;
}

export function nearestDanishPlace(lat: number, lon: number): string {
  let best = "Denmark";
  let bestDist = Infinity;
  for (const [name, la, lo] of DANISH_WORK_HUBS) {
    const d = approxDistKm(lat, lon, la, lo);
    if (d < bestDist) {
      bestDist = d;
      best = name;
    }
  }
  return bestDist < 10 ? best : `Near ${best}`;
}
