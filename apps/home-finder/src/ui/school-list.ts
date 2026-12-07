import type { ReachableSchool, SchoolRankMetric, SchoolRecord } from "../engine/schools.ts";
import { escapeHtml } from "../format.ts";

export interface SchoolListOptions {
  modeWord: string;
  maxMin: number;
  rankBy: SchoolRankMetric;
  /** Steiner schools are exam-free: no rank, GPA or value-add to show. */
  steinerOnly: boolean;
  onOpen(school: SchoolRecord, travelMin: number): void;
}

/** Schools reachable from the Home pin, best first (max 25 rows). */
export function renderSchoolList(
  listEl: HTMLElement,
  reachable: ReachableSchool[],
  opts: SchoolListOptions,
): void {
  listEl.innerHTML = "";
  if (reachable.length === 0) {
    const empty = document.createElement("div");
    empty.className = "list-empty";
    empty.textContent = `No matching schools within ${opts.maxMin} min by ${opts.modeWord} of the Home pin.`;
    listEl.appendChild(empty);
    return;
  }

  for (const item of reachable.slice(0, 25)) {
    const s = item.school;
    const steiner = opts.steinerOnly && s.st === 1;
    const rankNum = opts.rankBy === "gpa" ? s.rg : s.ru;
    const ueStr = `${s.ue >= 0 ? "+" : ""}${s.ue.toFixed(1)}`;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = item.qualifying ? "school-item qualifying" : "school-item";
    btn.innerHTML = `
      <span class="school-rank-pill">${steiner ? "" : `#${rankNum}`}</span>
      <span class="school-info">
        <span class="school-name-line">
          <span class="school-name">${escapeHtml(s.n)}</span>
          <span class="school-kind ${steiner || s.t === 1 ? "priv" : "pub"}">${steiner ? "Steiner" : s.t === 0 ? "Public" : "Private"}</span>
        </span>
        <span class="school-meta">${steiner ? "" : `<span>Value-add ${ueStr}</span>`}<span>${escapeHtml(s.k)}</span></span>
      </span>
      <span class="school-scores">
        ${steiner ? "" : `<span class="school-gpa">${s.g.toFixed(1)}</span>`}
        <span class="school-time"><b class="num">${item.travelMin.toFixed(0)} min</b> ${opts.modeWord}</span>
      </span>
    `;
    btn.addEventListener("click", () => opts.onOpen(s, item.travelMin));
    listEl.appendChild(btn);
  }
}
