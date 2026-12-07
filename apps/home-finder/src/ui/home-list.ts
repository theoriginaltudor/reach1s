import type { LivabilityPriorities, ScoredHouse } from "../engine/livability.ts";
import type { SchoolTravelMode } from "../engine/schools.ts";
import {
  commuteModeWord,
  escapeHtml,
  fitTier,
  fmtCount,
  fmtKr,
  fmtKrShort,
  homeTypeLabel,
  tabularHtml,
  plural,
  pricePerM2K,
  reliabilityInfo,
} from "../format.ts";

export interface ResultsCopyInput {
  showSavedOnly: boolean;
  /** Homes in the visible pool (saved-only pool when `showSavedOnly`). */
  poolCount: number;
  matchingTotal: number;
  dreamCount: number;
  relaxed: boolean;
  maxBudgetDkk: number;
  prios: LivabilityPriorities;
  steinerOnly: boolean;
}

export interface ResultsCopy {
  /** Heading above the list. */
  title: string;
  /** Optional qualifier shown under the heading. */
  titleNote?: string;
  /** One-line summary in the mobile sheet handle. */
  sheetSummary: string;
  /** Very short count for the mobile top bar. */
  barCount: string;
}

/**
 * The engine's "dream" count means different things per profile. With schools on,
 * it counts homes that reach a qualifying school (and clear the watch-list buffer),
 * regardless of fit score. Otherwise it counts homes scoring "Great fit".
 */
export function describeResults(input: ResultsCopyInput): ResultsCopy {
  const { poolCount, matchingTotal, dreamCount } = input;

  if (input.showSavedOnly) {
    const homes = plural(poolCount, "home", "homes");
    return {
      title: `${fmtCount(poolCount)} saved ${homes}`,
      sheetSummary: `${fmtCount(poolCount)} saved ${homes}`,
      barCount: `${fmtCount(poolCount)} saved`,
    };
  }

  if (input.relaxed) {
    return {
      title: `${fmtCount(matchingTotal)} next-best ${plural(matchingTotal, "home", "homes")}`,
      sheetSummary: `${fmtCount(matchingTotal)} next-best ${plural(matchingTotal, "home", "homes")}`,
      barCount: `${fmtCount(matchingTotal)} ${plural(matchingTotal, "home", "homes")}`,
    };
  }

  if (dreamCount > 0 && input.prios.schools) {
    const school = input.steinerOnly ? "a Steiner school" : "a top school";
    const homes = plural(dreamCount, "home", "homes");
    return {
      title: `${fmtCount(dreamCount)} ${homes} near ${school}`,
      // The count excludes watch-list areas; the list below it does not (those homes
      // are scored down, not removed), so say what the number means.
      titleNote: input.prios.safetyBuffer ? "Counted outside watch-list areas" : undefined,
      sheetSummary: `${fmtCount(dreamCount)} ${homes} near ${school}`,
      barCount: `${fmtCount(dreamCount)} near ${input.steinerOnly ? "Steiner" : "top"} ${plural(dreamCount, "school", "schools")}`,
    };
  }

  if (dreamCount > 0) {
    const matches = plural(dreamCount, "match", "matches");
    return {
      title: `${fmtCount(dreamCount)} great ${matches}`,
      sheetSummary: `${fmtCount(dreamCount)} great ${matches}`,
      barCount: `${fmtCount(dreamCount)} great`,
    };
  }

  const homes = plural(matchingTotal, "home", "homes");
  return {
    title: `${fmtCount(matchingTotal)} ${homes} under ${fmtKrShort(input.maxBudgetDkk)}`,
    sheetSummary: `${fmtCount(matchingTotal)} matching ${homes}`,
    barCount: `${fmtCount(matchingTotal)} ${homes}`,
  };
}

export interface HomeCardContext {
  prios: LivabilityPriorities;
  senior: boolean;
  schoolMode: SchoolTravelMode;
  savedIds: ReadonlySet<string>;
}

export interface HomeListOptions {
  ctx: HomeCardContext;
  /** Homes to render (already sliced to the visible limit). */
  items: ScoredHouse[];
  /** Size of the pool `items` was sliced from. */
  poolCount: number;
  /** Count shown in the "show more" button. */
  totalLabel: string;
  relaxedNote: string | null;
  emptyText: string;
  onOpen(item: ScoredHouse): void;
  onToggleSave(item: ScoredHouse): void;
  onShowMore(): void;
}

/**
 * Up to three minute items, always in the same order: commute, school, then one
 * nearby amenity (ER, playground or park). Non-school profiles get price per m²
 * instead of the school item.
 */
function minuteItems(item: ScoredHouse, ctx: HomeCardContext): string[] {
  const { prios, senior } = ctx;
  const h = item.house;
  const out: string[] = [];
  const mins = (n: number) => `<b class="num">${Math.round(n)} min</b>`;

  if (item.commuteMode === "car") {
    out.push(`<span class="min-item">${mins(item.commuteMin)} ${senior ? "to your area" : "to work"}</span>`);
  } else {
    const rel = reliabilityInfo(item.commuteRelTier);
    const dot = rel ? `<i class="rel-dot ${rel.cls}" aria-hidden="true"></i>` : "";
    const srRel = rel ? `<span class="sr-only">, ${rel.short}</span>` : "";
    out.push(
      `<span class="min-item"${rel ? ` title="${rel.short}"` : ""}>${mins(item.commuteMin)} by ${commuteModeWord(item.commuteMode)}${dot}${srRel}</span>`,
    );
  }

  if (prios.schools && item.bestSchoolName) {
    const modeLbl = ctx.schoolMode === "walk" ? "walk" : "bike";
    const steiner = item.bestSchoolIsSteiner ? " (Steiner)" : "";
    out.push(
      `<span class="min-item min-school" title="${escapeHtml(item.bestSchoolName)}">${mins(item.schoolTravelMin ?? 0)} <span class="min-trunc">${modeLbl} to ${escapeHtml(item.bestSchoolName)}${steiner}</span></span>`,
    );
  } else if (!prios.schools) {
    out.push(`<span class="min-item"><b class="num">${tabularHtml(fmtKr(pricePerM2K(h.p, h.pm, h.m2) * 1000))}</b> per m²</span>`);
  }

  if (prios.hospital && item.hospitalMin !== null && item.hospitalMin <= 20) {
    out.push(`<span class="min-item">${mins(item.hospitalMin)} to ER</span>`);
  } else if (prios.schools && item.playgroundWalkMin !== null && item.playgroundWalkMin <= 8) {
    out.push(`<span class="min-item">${mins(item.playgroundWalkMin)} walk to a playground</span>`);
  } else if (prios.parks && item.parkWalkMin !== null && item.parkWalkMin <= 10) {
    out.push(`<span class="min-item">${mins(item.parkWalkMin)} walk to a park</span>`);
  }
  return out.slice(0, 3);
}

function renderRow(item: ScoredHouse, opts: HomeListOptions): HTMLElement {
  const h = item.house;
  const isSaved = opts.ctx.savedIds.has(h.id);
  const tier = fitTier(item.score);

  const row = document.createElement("div");
  row.className = `home-row fit-${tier}`;
  row.tabIndex = 0;
  row.setAttribute("role", "button");

  const specs = [
    homeTypeLabel(h.t),
    `<span class="num">${h.m2}</span> m²`,
    `<span class="num">${h.r}</span> ${h.r === 1 ? "room" : "rooms"}`,
    h.y ? `Built <span class="num">${h.y}</span>` : "",
    h.e ? `Energy ${escapeHtml(h.e)}` : "",
  ]
    .filter(Boolean)
    .map((s) => `<span>${s}</span>`)
    .join("");

  row.innerHTML = `
    <div class="home-row-head">
      <span class="home-price">${tabularHtml(fmtKr(h.p).replace(/ kr\.$/, ""))}<span class="home-cur"> kr.</span></span>
      <span class="fit-tag ${tier}">${item.fitLabel}</span>
      <button type="button" class="heart-btn ${isSaved ? "saved" : ""}" aria-pressed="${isSaved}" aria-label="${isSaved ? "Remove saved home" : "Save home"}">${HEART_SVG}</button>
    </div>
    <div class="home-addr">${escapeHtml(h.a)}</div>
    <div class="home-specs">${specs}</div>
    <div class="home-mins">${minuteItems(item, opts.ctx).join("")}</div>
  `;

  row.querySelector(".heart-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    opts.onToggleSave(item);
  });
  row.addEventListener("click", () => opts.onOpen(item));
  row.addEventListener("keydown", (ev) => {
    if ((ev.target as HTMLElement).closest("button")) return;
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      opts.onOpen(item);
    }
  });
  return row;
}

/** Heart outline; CSS fills it when the button has `.saved`. */
export const HEART_SVG = `<svg class="heart-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3s-7.6-4.6-9.3-9.4C1.6 7.6 3.7 4.5 7 4.5c2.1 0 3.6 1.2 5 3 1.4-1.8 2.9-3 5-3 3.3 0 5.4 3.1 4.3 6.4-1.7 4.8-9.3 9.4-9.3 9.4Z"/></svg>`;

export function renderHomeList(listEl: HTMLElement, opts: HomeListOptions): void {
  listEl.innerHTML = "";
  if (opts.relaxedNote) {
    const banner = document.createElement("div");
    banner.className = "relaxed-banner";
    banner.textContent = opts.relaxedNote;
    listEl.appendChild(banner);
  }
  if (opts.items.length === 0) {
    const empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = opts.emptyText;
    listEl.appendChild(empty);
    return;
  }

  for (const item of opts.items) listEl.appendChild(renderRow(item, opts));

  if (opts.items.length < opts.poolCount) {
    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "load-more-btn";
    moreBtn.textContent = `Show more (${opts.items.length} of ${opts.totalLabel})`;
    moreBtn.addEventListener("click", opts.onShowMore);
    listEl.appendChild(moreBtn);
  }
}
