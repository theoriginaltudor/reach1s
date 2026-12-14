import type {
  LivabilityPriorities,
  NeighborhoodSnapshot,
  ScoredHouse,
} from "../engine/livability.ts";
import type { ReachableSchool, SchoolTierFilter, SchoolTravelMode } from "../engine/schools.ts";
import {
  commuteModeWord,
  escapeHtml,
  fitTier,
  fmtKr,
  fmtKrShort,
  fmtThousands,
  homeTypeLabel,
  pricePerM2K,
  tabularHtml,
  reliabilityInfo,
} from "../format.ts";
import { HEART_SVG } from "./home-list.ts";

/** Visible parts that sit side by side, separated by space rather than punctuation. */
function parts(...items: (string | false | null | undefined)[]): string {
  return `<span class="sp-parts">${items
    .filter(Boolean)
    .map((p) => `<span>${p}</span>`)
    .join("")}</span>`;
}

/** The slice of app state the popup builders need. */
export interface PopupContext {
  prios: LivabilityPriorities;
  senior: boolean;
  isEffectiveFamily: boolean;
  schoolMode: SchoolTravelMode;
  schoolMaxMin: number;
  schoolTier: SchoolTierFilter;
  steinerOnly: boolean;
  minAvoidKm: number;
  maxCommuteMin: number;
  /** Listings are loaded; false hides rows built from them. */
  listings: boolean;
}

interface DetailRow {
  label: string;
  /** Already-escaped HTML. */
  html: string;
  warn?: boolean;
}

interface Stat {
  label: string;
  value: string;
  cls?: string;
}

interface DetailInfo {
  hospitalName: string | null;
  hospitalMin: number | null;
  playgroundWalkMin: number | null;
  parkWalkMin: number | null;
  nearestAvoidKm: number;
  nearestAvoidName: string;
}

export const POPUP_SAVE_BTN_ID = "popup-save-btn";

function statGrid(stats: Stat[]): string {
  return `<div class="sp-grid">${stats
    .map(
      (s) =>
        `<div class="sp-stat"><span class="sp-stat-lbl">${s.label}</span><span class="sp-stat-val${s.cls ? ` ${s.cls}` : ""}">${s.value}</span></div>`,
    )
    .join("")}</div>`;
}

function detailList(rows: DetailRow[]): string {
  if (rows.length === 0) return "";
  return `<dl class="sp-rows">${rows
    .map(
      (r) =>
        `<div class="sp-row${r.warn ? " warn" : ""}"><dt>${r.label}</dt><dd>${r.html}</dd></div>`,
    )
    .join("")}</dl>`;
}

function relTag(tier: ReturnType<typeof reliabilityInfo>): string {
  return tier ? ` <span class="rel-tag ${tier.cls}">${tier.detail}</span>` : "";
}

const NEARBY_SCHOOLS_ATTR = "data-nearby-schools";
const NEARBY_SCHOOLS_MAX = 5;
const TIER_TAGS: Record<SchoolTierFilter, { tag: string; none: string } | null> = {
  top10: { tag: "Top 10%", none: "None in the top 10%" },
  top25: { tag: "Top 25%", none: "None in the top 25%" },
  gpa85: { tag: "GPA 8.5+", none: "None with GPA 8.5+" },
  all: null,
};

/**
 * Fills a popup's Schools row with every school within reach, best first. Schools in the
 * search's tier get a tag; Steiner schools are exam-free, so they show no GPA. `null` means
 * the schools data never loaded.
 */
export function fillNearbySchools(
  container: HTMLElement,
  schools: ReachableSchool[] | null,
  ctx: PopupContext,
): void {
  const slot = container.querySelector<HTMLElement>(`[${NEARBY_SCHOOLS_ATTR}]`);
  if (!slot) return;
  if (!schools) {
    slot.textContent = "School list unavailable";
    return;
  }
  const reach = `${ctx.schoolMaxMin} min ${ctx.schoolMode === "walk" ? "walk" : "bike"}`;
  if (schools.length === 0) {
    slot.textContent = ctx.steinerOnly ? `No Rudolf Steiner school within ${reach}` : `No school within ${reach}`;
    return;
  }
  const tier = ctx.steinerOnly ? null : TIER_TAGS[ctx.schoolTier];
  const lines = schools.slice(0, NEARBY_SCHOOLS_MAX).map((r) => {
    const s = r.school;
    const top = Boolean(tier && r.qualifying);
    const name = `${escapeHtml(s.n)}${top ? ` <span class="sp-school-tag">${tier!.tag}</span>` : ""}`;
    const detail = s.st === 1 && s.g === 0 ? "Steiner, exam-free" : `GPA <span class="num">${s.g.toFixed(1)}</span>`;
    const mins = `<span class="num">${Math.round(r.travelMin)}</span> min`;
    return `<div class="sp-school${top ? " top" : ""}">${parts(name, detail, mins)}</div>`;
  });
  const head = `<div class="sp-school-note">Within ${reach}${
    tier && !schools.some((r) => r.qualifying) ? `. ${tier.none}` : ""
  }</div>`;
  const more =
    schools.length > NEARBY_SCHOOLS_MAX
      ? `<div class="sp-school-note">+${schools.length - NEARBY_SCHOOLS_MAX} more</div>`
      : "";
  slot.innerHTML = head + lines.join("") + more;
}

function detailRows(info: DetailInfo, ctx: PopupContext): DetailRow[] {
  const { prios } = ctx;
  const rows: DetailRow[] = [];
  const modeLbl = ctx.schoolMode === "walk" ? "walk" : "bike";

  if (prios.schools) {
    // Filled in by fillNearbySchools once the worker replies.
    rows.push({
      label: "Schools",
      html: `<div class="sp-schools" ${NEARBY_SCHOOLS_ATTR}><span class="sp-school-note">Finding schools within ${ctx.schoolMaxMin} min ${modeLbl}…</span></div>`,
    });
  }

  if (prios.hospital) {
    rows.push({
      label: "Nearest ER",
      html: info.hospitalName
        ? parts(escapeHtml(info.hospitalName), `<span class="num">${Math.round(info.hospitalMin ?? 0)}</span> min drive`)
        : "30+ min drive",
    });
  }

  const greenParts: string[] = [];
  if (prios.schools && info.playgroundWalkMin !== null) {
    greenParts.push(`Playground <span class="num">${info.playgroundWalkMin}</span> min walk`);
  }
  if (prios.parks && info.parkWalkMin !== null) {
    greenParts.push(`Park <span class="num">${info.parkWalkMin}</span> min walk`);
  }
  if (greenParts.length > 0) {
    rows.push({ label: prios.schools ? "Parks and play" : "Green space", html: parts(...greenParts) });
  }

  if (prios.safetyBuffer) {
    const km = `${info.nearestAvoidKm.toFixed(1)} km`;
    rows.push(
      info.nearestAvoidKm < ctx.minAvoidKm
        ? {
            label: "Watch-list",
            html: `Inside your buffer, ${km} from ${escapeHtml(info.nearestAvoidName)}`,
            warn: true,
          }
        : { label: "Watch-list", html: `${km} away` },
    );
  }
  return rows;
}

export function syncSaveButton(btn: HTMLButtonElement, saved: boolean): void {
  btn.innerHTML = `${HEART_SVG}<span>${saved ? "Saved" : "Save"}</span>`;
  btn.classList.toggle("saved", saved);
  btn.setAttribute("aria-pressed", String(saved));
  btn.setAttribute("aria-label", saved ? "Remove saved home" : "Save home");
}

/** House popup. The save button carries `id=popup-save-btn` and `data-house-id`. */
export function buildHousePopup(item: ScoredHouse, ctx: PopupContext, isSaved: boolean): HTMLElement {
  const h = item.house;
  const { prios, senior } = ctx;
  const rows: DetailRow[] = [];

  const rel = item.commuteMode !== "car" ? reliabilityInfo(item.commuteRelTier) : null;
  if (rel) {
    rows.push({
      label: senior ? "Area travel" : "Commute",
      html: `Weekday AM + PM average by ${commuteModeWord(item.commuteMode)}${relTag(rel)}`,
    });
  }
  rows.push(
    ...detailRows(
      {
        hospitalName: item.hospitalName,
        hospitalMin: item.hospitalMin,
        playgroundWalkMin: item.playgroundWalkMin,
        parkWalkMin: item.parkWalkMin,
        nearestAvoidKm: item.nearestAvoidKm,
        nearestAvoidName: item.nearestAvoidName,
      },
      ctx,
    ),
  );
  if (prios.safetyBuffer && item.muniMedDisp) {
    rows.push({
      label: "Area income",
      html: parts(
        `<span class="num">${Math.round(item.muniMedDisp / 1000)}k</span> kr. a year typical`,
        item.muniAvgWage ? `average salary <span class="num">${Math.round(item.muniAvgWage / 1000)}k</span>` : "",
      ),
    });
  }

  const specs = parts(
    homeTypeLabel(h.t),
    `<span class="num">${h.m2}</span> m²`,
    `<span class="num">${h.r}</span> ${h.r === 1 ? "room" : "rooms"}`,
    h.lot ? `<span class="num">${tabularHtml(fmtThousands(h.lot))}</span> m² lot` : "",
    h.y ? `Built <span class="num">${h.y}</span>` : "",
    h.e ? `Energy ${escapeHtml(h.e)}` : "",
  );

  const stats: Stat[] = [
    {
      label: ctx.isEffectiveFamily ? "Family fit" : "Match",
      value: item.fitLabel,
      cls: `fit-${fitTier(item.score)}`,
    },
    { label: senior ? "To area" : "To work", value: `${Math.round(item.commuteMin)} min` },
    prios.hospital
      ? {
          label: "To ER",
          value: item.hospitalMin !== null ? `${Math.round(item.hospitalMin)} min` : "30+ min",
        }
      : { label: "Per m²", value: fmtKr(pricePerM2K(h.p, h.pm, h.m2) * 1000) },
  ];

  const boligUrl = `https://www.boligsiden.dk/adresse/${encodeURIComponent(h.id)}`;
  const container = document.createElement("div");
  container.className = "sp-body";
  container.innerHTML = `
    <div class="sp-price">${tabularHtml(fmtKr(h.p).replace(/ kr\.$/, ""))}<span class="sp-unit"> kr.</span></div>
    <div class="sp-title">${escapeHtml(h.a)}</div>
    <div class="sp-sub">${specs}</div>
    ${statGrid(stats)}
    ${detailList(rows)}
    <div class="sp-actions">
      <a class="sp-link" href="${boligUrl}" target="_blank" rel="noopener noreferrer">View on Boligsiden ↗</a>
      <button type="button" class="sp-action-btn save" id="${POPUP_SAVE_BTN_ID}" data-house-id="${escapeHtml(h.id)}"></button>
    </div>
  `;
  const saveBtn = container.querySelector<HTMLButtonElement>(`#${POPUP_SAVE_BTN_ID}`);
  if (saveBtn) syncSaveButton(saveBtn, isSaved);
  return container;
}

/** Neighborhood snapshot popup. The move-pin button has `data-action=move-pin`. */
export function buildNeighborhoodPopup(
  snap: NeighborhoodSnapshot,
  place: string,
  ctx: PopupContext,
): HTMLElement {
  const { prios, senior } = ctx;
  const rows: DetailRow[] = [];
  const rel =
    snap.commuteMode !== "car" && snap.commuteMin !== null ? reliabilityInfo(snap.commuteRelTier) : null;
  if (rel) {
    rows.push({ label: "Transit", html: `Weekday AM + PM average${relTag(rel)}` });
  }
  rows.push(...detailRows(snap, ctx));
  if (ctx.listings) {
    rows.push({
      label: "Homes nearby",
      html: snap.localMedianPrice
        ? parts(
            `${fmtKrShort(snap.localMedianPrice)} typical`,
            `<span class="num">${snap.nearbyHomesCount}</span> listings`,
          )
        : "Few matching listings right here",
    });
  }
  if (prios.safetyBuffer && snap.muniMedDisp) {
    rows.push({
      label: "Area income",
      html: `<span class="num">${Math.round(snap.muniMedDisp / 1000)}k</span> kr. a year typical`,
    });
  }

  const stats: Stat[] = [
    {
      label: ctx.isEffectiveFamily ? "Family fit" : "Match",
      value: snap.fitLabel,
      cls: `fit-${fitTier(snap.score)}`,
    },
    {
      label: senior ? "To area" : "To work",
      value:
        snap.commuteMin !== null
          ? `${Math.round(snap.commuteMin)} min`
          : `${ctx.maxCommuteMin}+ min`,
    },
    prios.hospital
      ? {
          label: "To ER",
          value: snap.hospitalMin !== null ? `${Math.round(snap.hospitalMin)} min` : "30+ min",
        }
      : { label: "Typical price", value: snap.localMedianPrice ? fmtKrShort(snap.localMedianPrice) : "–" },
  ];

  const container = document.createElement("div");
  container.className = "sp-body";
  container.innerHTML = `
    <div class="sp-heading">${escapeHtml(place)}</div>
    <div class="sp-sub">Neighborhood check</div>
    ${statGrid(stats)}
    ${detailList(rows)}
    <div class="sp-actions">
      <button type="button" class="sp-action-btn work" data-action="move-pin">${senior ? "Set my area here" : "Set work here"}</button>
    </div>
  `;
  return container;
}

export function buildAvoidPopupHtml(
  area: { n: string; k: string; cat: string },
  ctx: Pick<PopupContext, "prios" | "minAvoidKm">,
): string {
  const catLbl =
    area.cat === "parallelsamfund"
      ? "Official parallel society area (Dec 2025)"
      : area.cat === "udsat"
        ? "Official vulnerable residential area (Dec 2025)"
        : "Official prevention area (Dec 2025)";
  const bufRow: DetailRow = ctx.prios.safetyBuffer
    ? { label: "Your buffer", html: `${ctx.minAvoidKm.toFixed(1)} km` }
    : { label: "Your buffer", html: "Off. Turn it on under More filters." };
  return `<div class="sp-body">
    <div class="sp-heading">${escapeHtml(area.n)}</div>
    <div class="sp-sub">${parts(escapeHtml(area.k), catLbl)}</div>
    ${detailList([bufRow])}
  </div>`;
}
