import type { LivabilityPriorities, ScoredHouse } from "../engine/livability.ts";
import type { SchoolTravelMode } from "../engine/schools.ts";
import {
  commuteModeWord,
  escapeHtml,
  fitTier,
  fmtCount,
  fmtDkk,
  homeTypeLabel,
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
      titleNote: input.prios.safetyBuffer ? "All outside watch-list areas" : undefined,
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
    title: `${fmtCount(matchingTotal)} ${homes} under ${fmtDkk(input.maxBudgetDkk)} DKK`,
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
 * Up to three chips, always in the same order: commute, school, then one nearby
 * amenity (ER, playground or park). Non-school profiles get price per m² instead
 * of the school chip.
 */
function cardChips(item: ScoredHouse, ctx: HomeCardContext): string[] {
  const { prios, senior } = ctx;
  const h = item.house;
  const chips: string[] = [];

  const mins = `<span class="num">${Math.round(item.commuteMin)}</span>m`;
  if (item.commuteMode === "car") {
    chips.push(`<span class="chip chip-commute"><span>${mins} ${senior ? "to area" : "to work"}</span></span>`);
  } else {
    const rel = reliabilityInfo(item.commuteRelTier);
    const dot = rel ? `<i class="rel-dot ${rel.cls}" aria-hidden="true"></i>` : "";
    const srRel = rel ? `<span class="sr-only">, ${rel.short}</span>` : "";
    chips.push(
      `<span class="chip chip-commute"${rel ? ` title="${rel.short}"` : ""}>${dot}<span>${mins} ${commuteModeWord(item.commuteMode)}${srRel}</span></span>`,
    );
  }

  if (prios.schools && item.bestSchoolName) {
    const modeLbl = ctx.schoolMode === "walk" ? "walk" : "bike";
    const tag = item.bestSchoolIsSteiner
      ? "Steiner"
      : item.bestSchoolGpa !== null
        ? item.bestSchoolGpa.toFixed(1)
        : "";
    chips.push(
      `<span class="chip chip-school" title="${escapeHtml(item.bestSchoolName)}"><span class="chip-lead"><span class="num">${Math.round(item.schoolTravelMin ?? 0)}</span>m ${modeLbl}</span><span class="chip-trunc">${escapeHtml(item.bestSchoolName)}</span>${tag ? `<span class="chip-tag">${tag}</span>` : ""}</span>`,
    );
  } else if (!prios.schools) {
    chips.push(`<span class="chip"><span><span class="num">${pricePerM2K(h.p, h.pm, h.m2)}k</span>/m²</span></span>`);
  }

  if (prios.hospital && item.hospitalMin !== null && item.hospitalMin <= 20) {
    chips.push(`<span class="chip"><span><span class="num">${Math.round(item.hospitalMin)}</span>m to ER</span></span>`);
  } else if (prios.schools && item.playgroundWalkMin !== null && item.playgroundWalkMin <= 8) {
    chips.push(`<span class="chip"><span><span class="num">${item.playgroundWalkMin}</span>m playground</span></span>`);
  } else if (prios.parks && item.parkWalkMin !== null && item.parkWalkMin <= 10) {
    chips.push(`<span class="chip"><span><span class="num">${item.parkWalkMin}</span>m park</span></span>`);
  }
  return chips.slice(0, 3);
}

function renderCard(item: ScoredHouse, opts: HomeListOptions): HTMLElement {
  const h = item.house;
  const isSaved = opts.ctx.savedIds.has(h.id);
  const tier = fitTier(item.score);

  const card = document.createElement("div");
  card.className = `home-card fit-${tier}`;
  card.tabIndex = 0;
  card.setAttribute("role", "button");

  card.innerHTML = `
    <div class="home-card-top">
      <div class="home-price-row">
        <span class="home-price">${fmtDkk(h.p)}<span class="home-cur"> DKK</span></span>
        <span class="home-type-tag">${homeTypeLabel(h.t)}</span>
      </div>
      <span class="fit-pill ${tier}">${item.fitLabel}</span>
    </div>
    <div class="home-addr">${escapeHtml(h.a)}</div>
    <div class="home-specs"><span class="num">${h.m2}</span> m² · <span class="num">${h.r}</span> ${h.r === 1 ? "room" : "rooms"}${h.k ? ` · ${escapeHtml(h.k)}` : ""}</div>
    <div class="home-chips">${cardChips(item, opts.ctx).join("")}</div>
    <button type="button" class="heart-btn ${isSaved ? "saved" : ""}" aria-pressed="${isSaved}" aria-label="${isSaved ? "Remove saved home" : "Save home"}"><span aria-hidden="true">${isSaved ? "♥" : "♡"}</span></button>
  `;

  card.querySelector(".heart-btn")?.addEventListener("click", (ev) => {
    ev.stopPropagation();
    opts.onToggleSave(item);
  });
  card.addEventListener("click", () => opts.onOpen(item));
  card.addEventListener("keydown", (ev) => {
    if ((ev.target as HTMLElement).closest("button")) return;
    if (ev.key === "Enter" || ev.key === " ") {
      ev.preventDefault();
      opts.onOpen(item);
    }
  });
  return card;
}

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

  for (const item of opts.items) listEl.appendChild(renderCard(item, opts));

  if (opts.items.length < opts.poolCount) {
    const moreBtn = document.createElement("button");
    moreBtn.type = "button";
    moreBtn.className = "load-more-btn";
    moreBtn.textContent = `Show more (${opts.items.length} of ${opts.totalLabel})`;
    moreBtn.addEventListener("click", opts.onShowMore);
    listEl.appendChild(moreBtn);
  }
}
