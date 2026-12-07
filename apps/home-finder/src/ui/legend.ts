export interface LegendOptions {
  /** Low end of the area shading. */
  lowLabel: string;
  highLabel: string;
  showHomes: boolean;
}

/**
 * The legend mirrors what the map draws: area shading from a faint slate wash (weaker) to deep
 * meadow (stronger), plus home dots colored by fit tier (great / good / mixed), matching
 * `spot-houses-dots` and the fit pills.
 */
export function renderLegend(el: HTMLElement, opts: LegendOptions): void {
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
}
