import type { HomeFinderMode } from "../map-view.ts";

export interface LegendOptions {
  /** Low end of the area shading. */
  lowLabel: string;
  highLabel: string;
  showHomes: boolean;
  /** Schools mode: only Rudolf Steiner schools are drawn, so there are no rank bands. */
  steinerOnly?: boolean;
}

/**
 * The legend mirrors what the map draws:
 * - Home Finder: area shading from a faint slate wash (weaker) to deep meadow (stronger), plus home dots colored
 *   by fit tier (great / good / mixed), matching `spot-houses-dots` and the fit pills.
 * - Schools: school dots by national rank band, and the ink reach zone around Home.
 */
export function renderLegend(el: HTMLElement, mode: HomeFinderMode, opts: LegendOptions): void {
  if (mode === "spot") {
    el.innerHTML = `
      <span class="lg-group">
        <span class="lg-label">${opts.lowLabel}</span>
        <i class="lg-grad" aria-hidden="true"></i>
        <span class="lg-label">${opts.highLabel}</span>
      </span>
      ${
        opts.showHomes
          ? `<span class="lg-group lg-homes">
        <span class="lg-item"><i class="lg-dot fit-great" aria-hidden="true"></i>Great</span>
        <span class="lg-item"><i class="lg-dot fit-good" aria-hidden="true"></i>Good</span>
        <span class="lg-item"><i class="lg-dot fit-mixed" aria-hidden="true"></i>Mixed</span>
      </span>`
          : ""
      }`;
    el.setAttribute("aria-label", `Map legend: area shading from ${opts.lowLabel} to ${opts.highLabel}`);
  } else if (opts.steinerOnly) {
    el.innerHTML = `
      <span class="lg-group">
        <span class="lg-item"><i class="lg-dot band-3" aria-hidden="true"></i>Rudolf Steiner school</span>
      </span>
      <span class="lg-group">
        <span class="lg-item"><i class="lg-zone" aria-hidden="true"></i>Your reach</span>
      </span>`;
    el.setAttribute("aria-label", "Map legend: Rudolf Steiner schools");
  } else {
    el.innerHTML = `
      <span class="lg-group">
        <span class="lg-item"><i class="lg-dot band-3" aria-hidden="true"></i>Top 10%</span>
        <span class="lg-item"><i class="lg-dot band-2" aria-hidden="true"></i>Top 25%</span>
        <span class="lg-item"><i class="lg-dot band-1" aria-hidden="true"></i>Top half</span>
      </span>
      <span class="lg-group">
        <span class="lg-item"><i class="lg-zone" aria-hidden="true"></i>Your reach</span>
      </span>`;
    el.setAttribute("aria-label", "Map legend: schools by national rank");
  }
}
