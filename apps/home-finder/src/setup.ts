import type { TrafficProfileId } from "@reach1s/core";
import type {
  HomeSortBy,
  HomeTypeFilter,
  LivabilityPriorities,
  SearchProfileId,
} from "./engine/livability.ts";
import type { CommuteMode } from "./engine/transit.ts";

export const DANISH_WORK_HUBS: readonly [string, number, number][] = [
  ["Copenhagen Center", 55.6761, 12.5683],
  ["Islands Brygge (Deloitte / SimCorp / HK / Pension)", 55.6677, 12.5838],
  ["Ørestad / Field's", 55.6295, 12.579],
  ["Nordhavn / Østerbro", 55.7082, 12.596],
  ["Kalvebod / Vesterbro", 55.6645, 12.563],
  ["Copenhagen Airport (Kastrup)", 55.629, 12.649],
  ["Frederiksberg", 55.6794, 12.5346],
  ["Lyngby / DTU", 55.7856, 12.5214],
  ["Gentofte / Hellerup", 55.736, 12.567],
  ["Bagsværd / Gladsaxe (Novo)", 55.758, 12.455],
  ["Ballerup / Lautrupparken", 55.7314, 12.3633],
  ["Herlev", 55.724, 12.435],
  ["Glostrup", 55.667, 12.398],
  ["Høje-Taastrup", 55.65, 12.275],
  ["Birkerød / Rudersdal", 55.845, 12.429],
  ["Hørsholm", 55.881, 12.501],
  ["Allerød", 55.871, 12.357],
  ["Hillerød", 55.9279, 12.3008],
  ["Helsingør", 56.0361, 12.6136],
  ["Frederikssund", 55.8396, 12.069],
  ["Roskilde", 55.6415, 12.0803],
  ["Greve", 55.585, 12.295],
  ["Køge", 55.458, 12.1821],
  ["Ringsted", 55.4426, 11.7901],
  ["Holbæk", 55.7175, 11.7128],
  ["Kalundborg (Novo)", 55.6795, 11.0886],
  ["Slagelse", 55.4028, 11.3546],
  ["Næstved", 55.2299, 11.7609],
  ["Nykøbing Falster", 54.7691, 11.8743],
  ["Rønne (Bornholm)", 55.1009, 14.7066],
  ["Odense Center", 55.4038, 10.4024],
  ["Svendborg", 55.0598, 10.6068],
  ["Nyborg", 55.3127, 10.7896],
  ["Middelfart", 55.5059, 9.7305],
  ["Aarhus Center", 56.1572, 10.2107],
  ["Aarhus N / Skejby", 56.1925, 10.187],
  ["Skanderborg", 56.0365, 9.9277],
  ["Silkeborg", 56.1697, 9.5451],
  ["Horsens", 55.8607, 9.8503],
  ["Vejle", 55.7093, 9.5357],
  ["Kolding", 55.4904, 9.4722],
  ["Fredericia", 55.5657, 9.7526],
  ["Billund (LEGO)", 55.7335, 9.118],
  ["Esbjerg", 55.4765, 8.4594],
  ["Herning", 56.1393, 8.9738],
  ["Holstebro", 56.3601, 8.6161],
  ["Viborg", 56.4532, 9.402],
  ["Randers", 56.4607, 10.0364],
  ["Aalborg Center", 57.0488, 9.9217],
  ["Aalborg Øst / AAU", 57.0145, 9.988],
  ["Hjørring", 57.4642, 9.9823],
  ["Frederikshavn", 57.4407, 10.5366],
  ["Sønderborg", 54.909, 9.7922],
  ["Aabenraa", 55.0443, 9.4174],
  ["Haderslev", 55.2533, 9.4898],
];

export const QUICK_WORK_HUBS: readonly [string, string, number, number][] = [
  ["Copenhagen C", "Copenhagen Center", 55.6761, 12.5683],
  ["Lyngby / DTU", "Lyngby / DTU", 55.7856, 12.5214],
  ["Aarhus C", "Aarhus Center", 56.1572, 10.2107],
  ["Odense C", "Odense Center", 55.4038, 10.4024],
  ["Aalborg C", "Aalborg Center", 57.0488, 9.9217],
];

export interface SearchProfileDefaults {
  commuteMode: CommuteMode;
  maxCommuteMin: number;
  trafficProfile: TrafficProfileId;
  maxBudgetDkk: number;
  homeType: HomeTypeFilter;
  minRooms: number;
  sortBy: HomeSortBy;
  priorities: LivabilityPriorities;
  minAvoidKm: number;
  includePrevention: boolean;
  steinerOnly: boolean;
}

export interface SearchProfilePreset {
  id: SearchProfileId;
  title: string;
  tagline: string;
  shortBadge: string;
  hudSubtitle: string;
  anchorMode: "work" | "area";
  defaults: SearchProfileDefaults;
}

export const SEARCH_PROFILES: readonly SearchProfilePreset[] = [
  {
    id: "single",
    title: "Single",
    tagline: "Close to work & budget first · Apartments & studios, skips schools",
    shortBadge: "Single · Close to work",
    hudSubtitle: "Commute Home Finder · Denmark",
    anchorMode: "work",
    defaults: {
      commuteMode: "bike_transit",
      maxCommuteMin: 30,
      trafficProfile: "morning-peak",
      maxBudgetDkk: 3_500_000,
      homeType: "apartment",
      minRooms: 0,
      sortBy: "commute",
      priorities: { schools: false, parks: false, hospital: false, safetyBuffer: false },
      minAvoidKm: 2.5,
      includePrevention: false,
      steinerOnly: false,
    },
  },
  {
    id: "partner",
    title: "With partner",
    tagline: "Short commute, parks & 2+ rooms · Skips schools",
    shortBadge: "With partner",
    hudSubtitle: "Partner Home Finder · Denmark",
    anchorMode: "work",
    defaults: {
      commuteMode: "bike_transit",
      maxCommuteMin: 30,
      trafficProfile: "morning-peak",
      maxBudgetDkk: 4_000_000,
      homeType: "all",
      minRooms: 2,
      sortBy: "fit",
      priorities: { schools: false, parks: true, hospital: false, safetyBuffer: true },
      minAvoidKm: 1.5,
      includePrevention: false,
      steinerOnly: false,
    },
  },
  {
    id: "family",
    title: "With kids",
    tagline: "Top schools ≤10m, playgrounds, ER & safe area · 3+ rooms",
    shortBadge: "With kids",
    hudSubtitle: "Family Home Finder · Denmark",
    anchorMode: "work",
    defaults: {
      commuteMode: "car",
      maxCommuteMin: 30,
      trafficProfile: "morning-peak",
      maxBudgetDkk: 4_500_000,
      homeType: "all",
      minRooms: 3,
      sortBy: "fit",
      priorities: { schools: true, parks: true, hospital: true, safetyBuffer: true },
      minAvoidKm: 2.5,
      includePrevention: true,
      steinerOnly: false,
    },
  },
  {
    id: "senior_couple",
    title: "Older couple",
    tagline: "Fast ER access, parks & safe area · Calm daytime travel",
    shortBadge: "Older couple",
    hudSubtitle: "Senior Home Finder · Denmark",
    anchorMode: "area",
    defaults: {
      commuteMode: "car",
      maxCommuteMin: 30,
      trafficProfile: "midday",
      maxBudgetDkk: 4_000_000,
      homeType: "all",
      minRooms: 3,
      sortBy: "fit",
      priorities: { schools: false, parks: true, hospital: true, safetyBuffer: true },
      minAvoidKm: 2.5,
      includePrevention: true,
      steinerOnly: false,
    },
  },
  {
    id: "senior_solo",
    title: "Older living alone",
    tagline: "Easy-care apartment, transit, fast ER & safe area",
    shortBadge: "Older living alone",
    hudSubtitle: "Senior Home Finder · Denmark",
    anchorMode: "area",
    defaults: {
      commuteMode: "transit",
      maxCommuteMin: 30,
      trafficProfile: "midday",
      maxBudgetDkk: 3_000_000,
      homeType: "apartment",
      minRooms: 0,
      sortBy: "fit",
      priorities: { schools: false, parks: true, hospital: true, safetyBuffer: true },
      minAvoidKm: 2.5,
      includePrevention: true,
      steinerOnly: false,
    },
  },
];

export interface SetupPreferences {
  profile: SearchProfileId;
  workName: string;
  workLat: number;
  workLon: number;
  commuteMode: CommuteMode;
  maxCommuteMin: number;
  trafficProfile: TrafficProfileId;
  maxBudgetDkk: number;
  homeType: HomeTypeFilter;
  minRooms: number;
  sortBy: HomeSortBy;
  priorities: LivabilityPriorities;
  minAvoidKm: number;
  includePrevention: boolean;
  steinerOnly: boolean;
}

export function isSeniorProfile(id: SearchProfileId): boolean {
  return id === "senior_couple" || id === "senior_solo";
}

export function getProfilePreset(id: SearchProfileId): SearchProfilePreset {
  return SEARCH_PROFILES.find((p) => p.id === id) ?? SEARCH_PROFILES[2];
}

export function prioritiesEqual(a: LivabilityPriorities, b: LivabilityPriorities): boolean {
  return (
    a.schools === b.schools &&
    a.parks === b.parks &&
    a.hospital === b.hospital &&
    a.safetyBuffer === b.safetyBuffer
  );
}

export function isCustomizedProfile(
  profile: SearchProfileId,
  priorities: LivabilityPriorities,
): boolean {
  return !prioritiesEqual(priorities, getProfilePreset(profile).defaults.priorities);
}

const CORPORATE_HUB_SUFFIX_RE = /\s*\((?:Deloitte[^)]*|Novo|LEGO)\)\s*/gi;

export function formatHubDisplayName(name: string, senior: boolean): string {
  if (!senior) return name;
  return name.replace(CORPORATE_HUB_SUFFIX_RE, "").trim();
}

export function resolveWorkHubQuery(query: string): readonly [string, number, number] | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  let startsMatch: readonly [string, number, number] | null = null;
  let containsMatch: readonly [string, number, number] | null = null;
  for (const hub of DANISH_WORK_HUBS) {
    const rawLower = hub[0].toLowerCase();
    const cleanLower = formatHubDisplayName(hub[0], true).toLowerCase();
    if (rawLower === q || cleanLower === q) return hub;
    if (!startsMatch && (rawLower.startsWith(q) || cleanLower.startsWith(q))) {
      startsMatch = hub;
    } else if (!containsMatch && (rawLower.includes(q) || cleanLower.includes(q))) {
      containsMatch = hub;
    }
  }
  return startsMatch ?? containsMatch;
}

export function createDefaultsForProfile(
  id: SearchProfileId,
  location = { workName: "Copenhagen Center", workLat: 55.6761, workLon: 12.5683 },
): SetupPreferences {
  const preset = getProfilePreset(id);
  return {
    profile: preset.id,
    workName: location.workName,
    workLat: location.workLat,
    workLon: location.workLon,
    ...preset.defaults,
    priorities: { ...preset.defaults.priorities },
  };
}

function formatPriorityWords(priorities: LivabilityPriorities, senior: boolean): string {
  const baseLabel = senior ? "Area travel" : "Commute";
  const parts: string[] = [];
  if (priorities.schools) parts.push("Schools");
  if (priorities.parks) parts.push("Parks");
  if (priorities.hospital) parts.push("ER");
  if (priorities.safetyBuffer) parts.push("Safe area");
  if (parts.length === 0) return `${baseLabel} & budget only`;
  return `${baseLabel} + Budget + ${parts.join(", ")}`;
}

function describeSetupSummary(
  prefs: Pick<
    SetupPreferences,
    "profile" | "commuteMode" | "maxCommuteMin" | "maxBudgetDkk" | "homeType" | "minRooms" | "priorities"
  >,
  prefix: string,
): string {
  const modeStr =
    prefs.commuteMode === "transit"
      ? "Transit"
      : prefs.commuteMode === "bike_transit"
        ? "Bike + Train"
        : "Car";
  const budgetM = (prefs.maxBudgetDkk / 1_000_000).toFixed(1).replace(/\.0$/, "");
  const typeStr =
    prefs.homeType === "apartment" ? "Apartments" : prefs.homeType === "house" ? "Houses" : "All homes";
  const roomStr = prefs.minRooms > 0 ? ` · ${prefs.minRooms}+ rooms` : "";
  const prioStr = formatPriorityWords(prefs.priorities, isSeniorProfile(prefs.profile));
  return `${prefix}: ${modeStr} ≤${prefs.maxCommuteMin}m · ≤${budgetM}M DKK · ${typeStr}${roomStr} · ${prioStr}`;
}

export function describeProfileDefaults(preset: SearchProfilePreset): string {
  return describeSetupSummary({ profile: preset.id, ...preset.defaults }, "Defaults");
}

function preferencesMatchPreset(prefs: SetupPreferences): boolean {
  const d = getProfilePreset(prefs.profile).defaults;
  return (
    prefs.commuteMode === d.commuteMode &&
    prefs.maxCommuteMin === d.maxCommuteMin &&
    prefs.maxBudgetDkk === d.maxBudgetDkk &&
    prefs.homeType === d.homeType &&
    prefs.minRooms === d.minRooms &&
    prioritiesEqual(prefs.priorities, d.priorities)
  );
}

const PROFILE_ICONS: Record<SearchProfileId, string> = {
  single: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="7.5" r="3.5"/><path d="M5.5 20a6.5 6.5 0 0 1 13 0"/></svg>`,
  partner: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3.5 19.5a5.5 5.5 0 0 1 11 0"/><circle cx="16.5" cy="9" r="2.5"/><path d="M15 14.3a4.7 4.7 0 0 1 5.5 5.2"/></svg>`,
  family: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="7.5" r="2.8"/><path d="M2.5 19.5a5.5 5.5 0 0 1 11 0"/><circle cx="16.5" cy="8" r="2.4"/><path d="M14.5 13.8a4.5 4.5 0 0 1 6 5.7"/><circle cx="12.5" cy="13.2" r="1.8"/><path d="M9.5 20a3 3 0 0 1 6 0"/></svg>`,
  senior_couple: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.5-9-9a5 5 0 0 1 9-3 5 5 0 0 1 9 3c-2 4.5-9 9-9 9Z"/></svg>`,
  senior_solo: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9.5" cy="7.5" r="3"/><path d="M3.5 19.5a6 6 0 0 1 11-3.3"/><path d="M18 14v6"/><path d="M15 17h6"/></svg>`,
};

const BACKGROUND_INERT_IDS = ["map", "hud", "mobile-bar", "map-legend-pill", "probe-pill"] as const;

export interface SetupModalCallbacks {
  onComplete(prefs: SetupPreferences): void;
  onSkip(isFirstVisit: boolean): void;
}

export class SetupModalController {
  private readonly overlayEl = document.getElementById("setup-overlay")!;
  private readonly cardEl = document.querySelector<HTMLElement>(".setup-card")!;
  private readonly bodyEl = document.querySelector<HTMLElement>(".setup-body")!;
  private readonly titleEl = document.getElementById("setup-title")!;
  private readonly subtitleEl = document.getElementById("setup-subtitle")!;
  private readonly stepBadgeEl = document.getElementById("setup-step-badge")!;
  private readonly prog1El = document.getElementById("setup-prog-1")!;
  private readonly prog2El = document.getElementById("setup-prog-2")!;
  private readonly closeBtn = document.getElementById("setup-close-btn") as HTMLButtonElement;
  private readonly step1El = document.getElementById("setup-step-1")!;
  private readonly step2El = document.getElementById("setup-step-2")!;
  private readonly profileListEl = document.getElementById("setup-profile-list")!;
  private readonly previewBarEl = document.getElementById("setup-preview-bar")!;
  private readonly locationLabelEl = document.getElementById("setup-location-label")!;
  private readonly workDotEl = document.getElementById("setup-work-dot")!;
  private readonly workInput = document.getElementById("setup-work-input") as HTMLInputElement;
  private readonly workSuggestionsEl = document.getElementById("setup-work-suggestions")!;
  private readonly quickCitiesEl = document.getElementById("setup-quick-cities")!;
  private readonly travelLabelEl = document.getElementById("setup-travel-label")!;
  private readonly commuteModeGroupEl = document.getElementById("setup-commute-mode-group")!;
  private readonly commuteMinGroupEl = document.getElementById("setup-commute-min-group")!;
  private readonly budgetSlider = document.getElementById("setup-budget-slider") as HTMLInputElement;
  private readonly budgetValEl = document.getElementById("setup-budget-val")!;
  private readonly homeTypeGroupEl = document.getElementById("setup-hometype-group")!;
  private readonly roomsGroupEl = document.getElementById("setup-rooms-group")!;
  private readonly prioChipsEl = document.getElementById("setup-prio-chips")!;
  private readonly scoreSummaryEl = document.getElementById("setup-score-summary")!;
  private readonly statusDotEl = document.getElementById("setup-status-dot")!;
  private readonly statusTextEl = document.getElementById("setup-status-text")!;
  private readonly secondaryBtn = document.getElementById("setup-secondary-btn") as HTMLButtonElement;
  private readonly primaryBtn = document.getElementById("setup-primary-btn") as HTMLButtonElement;

  private readonly callbacks: SetupModalCallbacks;
  private step: 1 | 2 = 1;
  private firstVisit = true;
  private switchedProfile = false;
  private workInputDirty = false;
  private draft: SetupPreferences = createDefaultsForProfile("family");
  private previouslyFocused: HTMLElement | null = null;

  constructor(callbacks: SetupModalCallbacks) {
    this.callbacks = callbacks;
    this.renderProfileOptions();
    this.renderQuickCities();
    this.bindEvents();
  }

  private renderProfileOptions(): void {
    this.profileListEl.innerHTML = "";
    for (const preset of SEARCH_PROFILES) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "setup-option";
      btn.dataset.profile = preset.id;
      btn.setAttribute("role", "radio");
      btn.setAttribute("aria-checked", "false");
      btn.tabIndex = -1;
      btn.innerHTML = `
        <span class="setup-option-icon">${PROFILE_ICONS[preset.id]}</span>
        <span class="setup-option-copy">
          <span class="setup-option-title">${preset.title}</span>
          <span class="setup-option-tag">${preset.tagline}</span>
        </span>
        <span class="setup-option-radio" aria-hidden="true"></span>
      `;
      this.profileListEl.appendChild(btn);
    }
  }

  private renderQuickCities(): void {
    this.quickCitiesEl.innerHTML = "";
    for (const [shortName, fullName, lat, lon] of QUICK_WORK_HUBS) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "setup-city-chip";
      btn.dataset.fullname = fullName;
      btn.dataset.lat = String(lat);
      btn.dataset.lon = String(lon);
      btn.textContent = shortName;
      this.quickCitiesEl.appendChild(btn);
    }
  }

  private getFocusableElements(): HTMLElement[] {
    const candidates = this.cardEl.querySelectorAll<HTMLElement>(
      "button, input, select, [href], [tabindex]",
    );
    return [...candidates].filter((el) => {
      if ((el as HTMLButtonElement).disabled) return false;
      if (el.tabIndex < 0) return false;
      if (el.closest("[hidden]")) return false;
      return el.offsetParent !== null || el === document.activeElement;
    });
  }

  private commitWorkInputText(): void {
    const senior = isSeniorProfile(this.draft.profile);
    const expected = formatHubDisplayName(this.draft.workName, senior);
    const typed = this.workInput.value.trim();
    if (!typed || typed === expected || typed === this.draft.workName) {
      this.workInput.value = expected;
      return;
    }
    const match = resolveWorkHubQuery(typed);
    if (match) {
      this.setDraftLocation(match[0], match[1], match[2]);
    } else {
      this.workInput.value = expected;
    }
  }

  private bindEvents(): void {
    this.profileListEl.addEventListener("click", (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".setup-option");
      const id = btn?.dataset.profile as SearchProfileId | undefined;
      if (!id) return;
      this.selectProfile(id);
    });

    this.profileListEl.addEventListener("keydown", (ev) => {
      const keys = ["ArrowDown", "ArrowRight", "ArrowUp", "ArrowLeft"];
      if (!keys.includes(ev.key)) return;
      ev.preventDefault();
      const buttons = [...this.profileListEl.querySelectorAll<HTMLButtonElement>(".setup-option")];
      const currentIdx = Math.max(
        0,
        buttons.findIndex((b) => b.dataset.profile === this.draft.profile),
      );
      const delta = ev.key === "ArrowDown" || ev.key === "ArrowRight" ? 1 : -1;
      const nextBtn = buttons[(currentIdx + delta + buttons.length) % buttons.length];
      const id = nextBtn?.dataset.profile as SearchProfileId | undefined;
      if (id) {
        this.selectProfile(id);
        nextBtn.focus();
      }
    });

    this.quickCitiesEl.addEventListener("click", (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".setup-city-chip");
      if (!btn?.dataset.fullname) return;
      this.setDraftLocation(btn.dataset.fullname, Number(btn.dataset.lat), Number(btn.dataset.lon));
    });

    this.workInput.addEventListener("focus", () => {
      this.workInputDirty = false;
      this.workInput.select();
      this.renderWorkSuggestions("");
    });
    this.workInput.addEventListener("input", () => {
      this.workInputDirty = true;
      this.renderWorkSuggestions(this.workInput.value);
    });
    this.workInput.addEventListener("blur", () => {
      this.workSuggestionsEl.hidden = true;
      if (this.workInputDirty) {
        this.commitWorkInputText();
        this.workInputDirty = false;
      }
    });
    this.workInput.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") {
        ev.preventDefault();
        const firstSug = this.workSuggestionsEl.querySelector<HTMLButtonElement>(".work-sug-item");
        if (this.workInputDirty && firstSug && !this.workSuggestionsEl.hidden) {
          firstSug.click();
        } else {
          if (this.workInputDirty) {
            this.commitWorkInputText();
            this.workInputDirty = false;
          }
          this.workSuggestionsEl.hidden = true;
        }
      } else if (ev.key === "Escape") {
        if (!this.workSuggestionsEl.hidden) {
          ev.stopPropagation();
        }
        this.workSuggestionsEl.hidden = true;
        this.workInputDirty = false;
        this.workInput.value = formatHubDisplayName(
          this.draft.workName,
          isSeniorProfile(this.draft.profile),
        );
      }
    });

    this.bindSeg(this.commuteModeGroupEl, "cmode", (val) => {
      this.draft.commuteMode = val as CommuteMode;
    });
    this.bindSeg(this.commuteMinGroupEl, "cmin", (val) => {
      this.draft.maxCommuteMin = Number(val);
    });
    this.bindSeg(this.homeTypeGroupEl, "htype", (val) => {
      this.draft.homeType = val as HomeTypeFilter;
    });
    this.bindSeg(this.roomsGroupEl, "rooms", (val) => {
      this.draft.minRooms = Number(val);
    });

    this.budgetSlider.addEventListener("input", () => {
      const m = Number(this.budgetSlider.value);
      this.draft.maxBudgetDkk = Math.round(m * 1_000_000);
      this.budgetValEl.textContent = `${m.toFixed(1)}M DKK`;
    });

    this.prioChipsEl.addEventListener("click", (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".prio-chip");
      const key = btn?.dataset.prio as keyof LivabilityPriorities | undefined;
      if (!key) return;
      const nextPrios: LivabilityPriorities = {
        ...this.draft.priorities,
        [key]: !this.draft.priorities[key],
      };
      this.draft.priorities = nextPrios;
      if (this.draft.profile === "single" && this.draft.sortBy !== "price") {
        const anyPrio =
          nextPrios.schools || nextPrios.parks || nextPrios.hospital || nextPrios.safetyBuffer;
        this.draft.sortBy = anyPrio ? "fit" : "commute";
      }
      this.syncStep2Ui();
    });

    this.secondaryBtn.addEventListener("click", () => {
      if (this.step === 2) {
        this.setStep(1);
        const selected = this.profileListEl.querySelector<HTMLButtonElement>(
          `.setup-option[data-profile="${this.draft.profile}"]`,
        );
        (selected ?? this.primaryBtn).focus();
      } else {
        this.dismiss();
      }
    });

    this.primaryBtn.addEventListener("click", () => {
      if (this.step === 1) {
        this.setStep(2);
        this.titleEl.focus();
      } else {
        this.commitWorkInputText();
        const result: SetupPreferences = {
          ...this.draft,
          priorities: { ...this.draft.priorities },
        };
        this.close();
        this.callbacks.onComplete(result);
      }
    });

    this.closeBtn.addEventListener("click", () => this.dismiss());

    this.overlayEl.addEventListener("click", (ev) => {
      if (ev.target === this.overlayEl) {
        this.dismiss();
      } else if (!this.workSuggestionsEl.hidden && !(ev.target as HTMLElement).closest(".work-search-wrap")) {
        this.workSuggestionsEl.hidden = true;
      }
    });

    document.addEventListener("keydown", (ev) => {
      if (!this.isOpen()) return;
      if (ev.key === "Escape") {
        ev.preventDefault();
        this.dismiss();
        return;
      }
      if (ev.key === "Tab") {
        const focusable = this.getFocusableElements();
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (ev.shiftKey) {
          if (!active || active === first || !this.cardEl.contains(active)) {
            ev.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !this.cardEl.contains(active)) {
          ev.preventDefault();
          first.focus();
        }
      }
    });
  }

  private bindSeg(container: HTMLElement, attr: string, onSelect: (val: string) => void): void {
    container.addEventListener("click", (ev) => {
      const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".seg-btn");
      if (!btn) return;
      const val = btn.dataset[attr];
      if (val === undefined) return;
      container.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((b) => {
        const active = b === btn;
        b.classList.toggle("active", active);
        b.setAttribute("aria-pressed", String(active));
      });
      onSelect(val);
    });
  }

  private selectProfile(id: SearchProfileId): void {
    if (this.draft.profile !== id || this.switchedProfile) {
      this.switchedProfile = true;
      this.draft = createDefaultsForProfile(id, {
        workName: this.draft.workName,
        workLat: this.draft.workLat,
        workLon: this.draft.workLon,
      });
    }
    this.syncStep1Ui();
    this.syncStep2Ui();
  }

  private setDraftLocation(name: string, lat: number, lon: number): void {
    this.draft.workName = name;
    this.draft.workLat = lat;
    this.draft.workLon = lon;
    this.workInput.value = formatHubDisplayName(name, isSeniorProfile(this.draft.profile));
    this.workSuggestionsEl.hidden = true;
    this.syncQuickCityHighlight();
  }

  private renderWorkSuggestions(query: string): void {
    const q = query.trim().toLowerCase();
    const senior = isSeniorProfile(this.draft.profile);
    const matches = q
      ? DANISH_WORK_HUBS.filter(
          ([name]) =>
            name.toLowerCase().includes(q) ||
            formatHubDisplayName(name, senior).toLowerCase().includes(q),
        ).slice(0, 7)
      : DANISH_WORK_HUBS.slice(0, 7);

    this.workSuggestionsEl.innerHTML = "";
    if (matches.length === 0) {
      const empty = document.createElement("div");
      empty.className = "work-sug-empty";
      empty.textContent = "Not in quick list — pick a city pill below or drag the pin on the map afterwards.";
      this.workSuggestionsEl.appendChild(empty);
      this.workSuggestionsEl.hidden = false;
      return;
    }

    for (const [name, lat, lon] of matches) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "work-sug-item";
      btn.textContent = formatHubDisplayName(name, senior);
      btn.addEventListener("mousedown", (ev) => ev.preventDefault());
      btn.addEventListener("click", () => this.setDraftLocation(name, lat, lon));
      this.workSuggestionsEl.appendChild(btn);
    }
    this.workSuggestionsEl.hidden = false;
  }

  private syncQuickCityHighlight(): void {
    this.quickCitiesEl.querySelectorAll<HTMLButtonElement>(".setup-city-chip").forEach((btn) => {
      const match = btn.dataset.fullname === this.draft.workName;
      btn.classList.toggle("active", match);
    });
  }

  private syncStep1Ui(): void {
    const selectedId = this.draft.profile;
    this.profileListEl.querySelectorAll<HTMLButtonElement>(".setup-option").forEach((btn) => {
      const isSelected = btn.dataset.profile === selectedId;
      btn.classList.toggle("selected", isSelected);
      btn.setAttribute("aria-checked", String(isSelected));
      btn.tabIndex = isSelected ? 0 : -1;
    });
    if (!this.switchedProfile && !this.firstVisit && !preferencesMatchPreset(this.draft)) {
      this.previewBarEl.textContent = describeSetupSummary(this.draft, "Current settings");
    } else {
      this.previewBarEl.textContent = describeProfileDefaults(getProfilePreset(selectedId));
    }
  }

  private syncStep2Ui(): void {
    const senior = isSeniorProfile(this.draft.profile);
    this.locationLabelEl.textContent = senior ? "Preferred area or near family" : "Where do you work?";
    this.workInput.placeholder = senior
      ? "Search Danish town or neighborhood…"
      : "Search Danish city or workplace…";
    this.workDotEl.textContent = senior ? "A" : "W";
    this.workDotEl.classList.toggle("area-pin", senior);
    this.travelLabelEl.textContent = senior ? "Travel mode & max time" : "Commute mode & max time";
    this.workInput.value = formatHubDisplayName(this.draft.workName, senior);
    this.syncQuickCityHighlight();

    this.commuteModeGroupEl.setAttribute("aria-label", senior ? "Travel mode" : "Commute mode");
    this.commuteModeGroupEl.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((b) => {
      const active = b.dataset.cmode === this.draft.commuteMode;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    this.commuteMinGroupEl.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((b) => {
      const active = Number(b.dataset.cmin) === this.draft.maxCommuteMin;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    const budgetM = this.draft.maxBudgetDkk / 1_000_000;
    this.budgetSlider.value = budgetM.toFixed(1);
    this.budgetValEl.textContent = `${budgetM.toFixed(1)}M DKK`;

    this.homeTypeGroupEl.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((b) => {
      const active = b.dataset.htype === this.draft.homeType;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });
    this.roomsGroupEl.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((b) => {
      const active = Number(b.dataset.rooms) === this.draft.minRooms;
      b.classList.toggle("active", active);
      b.setAttribute("aria-pressed", String(active));
    });

    this.prioChipsEl.querySelectorAll<HTMLButtonElement>(".prio-chip").forEach((btn) => {
      const key = btn.dataset.prio as keyof LivabilityPriorities | undefined;
      if (!key) return;
      const active = this.draft.priorities[key];
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-pressed", String(active));
    });

    this.scoreSummaryEl.textContent = `Scoring by: ${formatPriorityWords(this.draft.priorities, senior)}`;
  }

  private setStep(nextStep: 1 | 2): void {
    this.step = nextStep;
    this.step1El.hidden = nextStep !== 1;
    this.step2El.hidden = nextStep !== 2;
    this.workSuggestionsEl.hidden = true;
    this.bodyEl.scrollTop = 0;

    this.stepBadgeEl.textContent = `${nextStep} / 2`;
    this.prog1El.classList.add("active");
    this.prog2El.classList.toggle("active", nextStep === 2);

    if (nextStep === 1) {
      this.titleEl.textContent = "Who is this home for?";
      this.subtitleEl.textContent = "Pick one to load smart defaults — you can adjust everything anytime.";
      this.secondaryBtn.textContent = this.firstVisit ? "Skip" : "Cancel";
      this.primaryBtn.textContent = "Continue →";
      this.syncStep1Ui();
    } else {
      const senior = isSeniorProfile(this.draft.profile);
      this.titleEl.textContent = senior
        ? "Preferred area & budget"
        : "Where do you work & budget?";
      this.subtitleEl.textContent = senior
        ? "Set your preferred Danish area, travel comfort, and scoring priorities."
        : "Confirm your workplace, travel limit, budget, and what matters most.";
      this.secondaryBtn.textContent = "← Back";
      this.primaryBtn.textContent = this.firstVisit ? "Show homes" : "Apply settings";
      this.syncStep2Ui();
    }
  }

  private setBackgroundInert(inertState: boolean): void {
    for (const id of BACKGROUND_INERT_IDS) {
      const el = document.getElementById(id) as (HTMLElement & { inert: boolean }) | null;
      if (el) el.inert = inertState;
    }
  }

  private dismiss(): void {
    const wasFirstVisit = this.firstVisit;
    this.close();
    this.callbacks.onSkip(wasFirstVisit);
  }

  open(
    initialPrefs: SetupPreferences,
    isFirstVisit: boolean,
    returnFocusEl?: HTMLElement | null,
  ): void {
    this.previouslyFocused = returnFocusEl ?? (document.activeElement as HTMLElement | null);
    this.firstVisit = isFirstVisit;
    this.switchedProfile = false;
    this.draft = {
      ...initialPrefs,
      priorities: { ...initialPrefs.priorities },
    };
    this.closeBtn.setAttribute("aria-label", isFirstVisit ? "Skip setup" : "Close setup");
    this.setStep(1);
    this.overlayEl.hidden = false;
    document.body.classList.add("setup-open");
    this.setBackgroundInert(true);

    const selected = this.profileListEl.querySelector<HTMLButtonElement>(
      `.setup-option[data-profile="${this.draft.profile}"]`,
    );
    (selected ?? this.primaryBtn).focus();
  }

  close(): void {
    this.workSuggestionsEl.hidden = true;
    this.overlayEl.hidden = true;
    document.body.classList.remove("setup-open");
    this.setBackgroundInert(false);
    if (this.previouslyFocused && this.previouslyFocused.isConnected) {
      this.previouslyFocused.focus();
    }
    this.previouslyFocused = null;
  }

  isOpen(): boolean {
    return !this.overlayEl.hidden;
  }

  setLoadProgress(pct: number | null, ready: boolean, errorMsg?: string): void {
    if (errorMsg) {
      this.statusDotEl.className = "setup-status-dot error";
      this.statusTextEl.textContent = "Map error";
      return;
    }
    if (ready) {
      this.statusDotEl.className = "setup-status-dot ready";
      this.statusTextEl.textContent = "Map ready";
      return;
    }
    this.statusDotEl.className = "setup-status-dot";
    this.statusTextEl.textContent = pct !== null ? `Loading… ${pct}%` : "Loading…";
  }
}
