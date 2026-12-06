import type { HomeTypeFilter } from "../engine/livability.ts";
import type { CommuteMode } from "../engine/transit.ts";
import { commuteModeTitle, escapeHtml, fmtDkk } from "../format.ts";

/** Which part of the search controls a chip opens. */
export type QueryChipTarget = "work" | "mode" | "budget" | "type" | "edit";

export interface QueryChipState {
  placeLabel: string;
  pinLetter: "W" | "A";
  commuteMode: CommuteMode;
  maxCommuteMin: number;
  maxBudgetDkk: number;
  homeType: HomeTypeFilter;
  minRooms: number;
  steinerOnly: boolean;
}

const HOME_TYPE_LABELS: Record<HomeTypeFilter, string> = {
  all: "All homes",
  house: "Houses",
  apartment: "Apartments",
};

/** Compact, scrollable summary of the current search. Each chip opens its control. */
export function renderQueryChips(el: HTMLElement, s: QueryChipState, editing: boolean): void {
  const rooms = s.minRooms > 0 ? ` · ${s.minRooms}+ rooms` : "";
  const chips: [QueryChipTarget, string, string][] = [
    [
      "work",
      `<i class="chip-pin" aria-hidden="true">${s.pinLetter}</i><span class="chip-trunc">${escapeHtml(s.placeLabel)}</span>`,
      `${s.pinLetter === "A" ? "Area" : "Work"}: ${s.placeLabel}`,
    ],
    [
      "mode",
      `<span>${commuteModeTitle(s.commuteMode)} ≤ <span class="num">${s.maxCommuteMin}m</span></span>`,
      `${commuteModeTitle(s.commuteMode)}, up to ${s.maxCommuteMin} minutes`,
    ],
    [
      "budget",
      `<span>≤ <span class="num">${fmtDkk(s.maxBudgetDkk)}</span></span>`,
      `Budget up to ${fmtDkk(s.maxBudgetDkk)} DKK`,
    ],
    [
      "type",
      `<span>${HOME_TYPE_LABELS[s.homeType]}${rooms}${s.steinerOnly ? " · Steiner" : ""}</span>`,
      `${HOME_TYPE_LABELS[s.homeType]}${rooms}${s.steinerOnly ? ", Steiner schools only" : ""}`,
    ],
  ];

  el.innerHTML =
    chips
      .map(
        ([target, html, label]) =>
          `<button type="button" class="query-chip" data-target="${target}" aria-label="Edit ${escapeHtml(label)}">${html}</button>`,
      )
      .join("") +
    `<button type="button" class="query-chip query-chip-action" data-target="edit" aria-expanded="${editing}">${
      editing ? "Done" : "Edit search"
    }</button>`;
}
