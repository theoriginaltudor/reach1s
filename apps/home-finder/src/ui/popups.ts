import type {
  LivabilityPriorities,
  NeighborhoodSnapshot,
  ScoredHouse,
} from "../engine/livability.ts";
import type { SchoolRecord, SchoolTravelMode } from "../engine/schools.ts";
import {
  commuteModeWord,
  escapeHtml,
  fitTier,
  fmtDkk,
  homeTypeLabel,
  pricePerM2K,
  reliabilityInfo,
} from "../format.ts";

/** The slice of app state the popup builders need. */
export interface PopupContext {
  prios: LivabilityPriorities;
  senior: boolean;
  isEffectiveFamily: boolean;
  schoolMode: SchoolTravelMode;
  steinerOnly: boolean;
  minAvoidKm: number;
  maxCommuteMin: number;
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
  schoolName: string | null;
  schoolType: 0 | 1 | null;
  schoolGpa: number | null;
  schoolIsSteiner?: boolean;
  schoolTravelMin: number | null;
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

function detailRows(info: DetailInfo, ctx: PopupContext): DetailRow[] {
  const { prios } = ctx;
  const rows: DetailRow[] = [];
  const modeLbl = ctx.schoolMode === "walk" ? "walk" : "bike";

  if (prios.schools) {
    if (info.schoolName) {
      const name = escapeHtml(info.schoolName);
      const mins = `<span class="num">${Math.round(info.schoolTravelMin ?? 0)}</span> min ${modeLbl}`;
      if (info.schoolIsSteiner) {
        rows.push({ label: "School", html: `${name} (Rudolf Steiner) · ${mins}` });
      } else {
        const kind = info.schoolType === 0 ? " (Public)" : info.schoolType === 1 ? " (Private)" : "";
        rows.push({
          label: "School",
          html: `${name}${kind} · GPA <span class="num">${info.schoolGpa?.toFixed(1)}</span> · ${mins}`,
        });
      }
    } else {
      rows.push({
        label: "School",
        html: ctx.steinerOnly
          ? `No Rudolf Steiner school within 10 min ${modeLbl}`
          : `No top-ranked school within 10 min ${modeLbl}`,
      });
    }
  }

  if (prios.hospital) {
    rows.push({
      label: "Nearest ER",
      html: info.hospitalName
        ? `${escapeHtml(info.hospitalName)} · <span class="num">${Math.round(info.hospitalMin ?? 0)}</span> min drive`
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
    rows.push({ label: prios.schools ? "Parks &amp; play" : "Green space", html: greenParts.join(" · ") });
  }

  if (prios.safetyBuffer) {
    const km = `<span class="num">${info.nearestAvoidKm.toFixed(1)}</span> km`;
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
  btn.textContent = saved ? "♥ Saved" : "♡ Save";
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
        schoolName: item.bestSchoolName,
        schoolType: item.bestSchoolType,
        schoolGpa: item.bestSchoolGpa,
        schoolIsSteiner: item.bestSchoolIsSteiner,
        schoolTravelMin: item.schoolTravelMin,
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
      html: `<span class="num">${Math.round(item.muniMedDisp / 1000)}k</span> DKK/yr typical${
        item.muniAvgWage ? ` · avg salary <span class="num">${Math.round(item.muniAvgWage / 1000)}k</span>` : ""
      }`,
    });
  }

  const specs = [
    `${h.m2} m²`,
    `${h.r} ${h.r === 1 ? "room" : "rooms"}`,
    h.lot ? `${h.lot} m² lot` : "",
    h.y ? `Built ${h.y}` : "",
    h.e ? `Energy ${escapeHtml(h.e)}` : "",
  ].filter(Boolean);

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
      : { label: "Price / m²", value: `${pricePerM2K(h.p, h.pm, h.m2)}k` },
  ];

  const boligUrl = `https://www.boligsiden.dk/adresse/${encodeURIComponent(h.id)}`;
  const container = document.createElement("div");
  container.className = "sp-body";
  container.innerHTML = `
    <div class="sp-head">
      <span class="sp-price">${fmtDkk(h.p)}<span class="sp-unit"> DKK</span></span>
      <span class="sp-kind">${homeTypeLabel(h.t)}</span>
    </div>
    <div class="sp-title">${escapeHtml(h.a)}</div>
    <div class="sp-sub">${specs.join(" · ")}${h.k ? ` · ${escapeHtml(h.k)}` : ""}</div>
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
  rows.push({
    label: "Homes nearby",
    html: snap.localMedianPrice
      ? `<span class="num">${fmtDkk(snap.localMedianPrice)}</span> DKK typical · <span class="num">${snap.nearbyHomesCount}</span> listings`
      : "Few matching listings right here",
  });
  if (prios.safetyBuffer && snap.muniMedDisp) {
    rows.push({
      label: "Area income",
      html: `<span class="num">${Math.round(snap.muniMedDisp / 1000)}k</span> DKK/yr typical`,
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
      : { label: "Typical price", value: snap.localMedianPrice ? fmtDkk(snap.localMedianPrice) : "–" },
  ];

  const container = document.createElement("div");
  container.className = "sp-body";
  container.innerHTML = `
    <div class="sp-kicker">Neighborhood</div>
    <div class="sp-title">${escapeHtml(place)}</div>
    ${statGrid(stats)}
    ${detailList(rows)}
    <div class="sp-actions">
      <button type="button" class="sp-action-btn work" data-action="move-pin">${senior ? "Set my area here" : "Set work here"}</button>
    </div>
  `;
  return container;
}

export function buildSchoolPopupHtml(
  school: SchoolRecord,
  travelMode: SchoolTravelMode,
  travelMin?: number,
): string {
  const kind = school.t === 0 ? "Public school (Folkeskole)" : "Private / Friskole";
  const ueStr = `${school.ue >= 0 ? "+" : ""}${school.ue.toFixed(1)}`;
  const ueCls = school.ue > 0 ? "pos" : school.ue < 0 ? "neg" : undefined;
  const rows: DetailRow[] = [{ label: "National rank", html: `#<span class="num">${school.rg}</span> by exam GPA` }];
  if (travelMin !== undefined) {
    rows.push({
      label: "From Home pin",
      html: `<span class="num">${travelMin.toFixed(1)}</span> min ${travelMode === "walk" ? "walk" : "bike"}`,
    });
  }
  return `<div class="sp-body">
    <div class="sp-title">${escapeHtml(school.n)}</div>
    <div class="sp-sub">${kind} · ${escapeHtml(school.k)}${school.a ? `<br>${escapeHtml(school.a)}` : ""}</div>
    ${statGrid([
      { label: "Exam GPA", value: school.g.toFixed(1), cls: "school" },
      { label: "Expected", value: school.e.toFixed(1) },
      { label: "Value-add", value: ueStr, cls: ueCls },
    ])}
    ${detailList(rows)}
  </div>`;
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
    ? { label: "Your buffer", html: `<span class="num">${ctx.minAvoidKm.toFixed(1)}</span> km` }
    : { label: "Your buffer", html: "Off. Turn it on under Filters." };
  return `<div class="sp-body">
    <div class="sp-kicker warn">Watch-list area</div>
    <div class="sp-title">${escapeHtml(area.n)}</div>
    <div class="sp-sub">${escapeHtml(area.k)} · ${catLbl}</div>
    ${detailList([bufRow])}
  </div>`;
}
