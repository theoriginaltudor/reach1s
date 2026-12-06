import type { QueryChipTarget } from "./query-chips.ts";

export interface MobileSheetElements {
  hud: HTMLElement;
  toggleBtn: HTMLElement;
  chevron: HTMLElement;
  chips: HTMLElement;
  /** The scrolling Home Finder panel inside the sheet. */
  scroller: HTMLElement;
  doneBtn: HTMLElement;
  /** Element each query chip scrolls to when tapped. */
  chipTargets: Record<QueryChipTarget, HTMLElement>;
  /** The View menu, its phone host (top bar) and its desktop host (panel header). */
  toolsMenu: HTMLElement;
  toolsMobileHost: HTMLElement;
  toolsDesktopHost: HTMLElement;
}

const PHONE_MQ = "(max-width: 720px)";

/**
 * Phone shell around the panel: the bottom sheet (collapsed / expanded), the
 * "editing" state that reveals search controls above the results, and where the
 * View menu lives. Desktop ignores the classes it toggles.
 */
export class MobileSheet {
  private editing = false;

  constructor(
    private readonly els: MobileSheetElements,
    private readonly onEditingChange: () => void,
  ) {
    els.toggleBtn.addEventListener("click", () => this.setExpanded(!this.isExpanded()));
    els.chips.addEventListener("click", (ev) => {
      const chip = (ev.target as HTMLElement).closest<HTMLButtonElement>(".query-chip");
      const target = chip?.dataset.target as QueryChipTarget | undefined;
      if (!target) return;
      if (target === "edit" && this.editing) this.setEditing(false);
      else this.setEditing(true, target);
    });
    els.doneBtn.addEventListener("click", () => this.setEditing(false));

    const mq = window.matchMedia(PHONE_MQ);
    const placeTools = () => {
      const host = mq.matches ? els.toolsMobileHost : els.toolsDesktopHost;
      if (els.toolsMenu.parentElement !== host) host.appendChild(els.toolsMenu);
    };
    placeTools();
    mq.addEventListener("change", placeTools);
  }

  isEditing(): boolean {
    return this.editing;
  }

  isExpanded(): boolean {
    return this.els.hud.classList.contains("expanded");
  }

  setExpanded(expanded: boolean): void {
    this.els.hud.classList.toggle("expanded", expanded);
    this.els.toggleBtn.setAttribute("aria-expanded", String(expanded));
    this.els.chevron.textContent = expanded ? "Map" : "List";
    if (!expanded && this.editing) this.setEditing(false);
  }

  /** Shows the search controls above the results and scrolls to `target`. */
  setEditing(on: boolean, target: QueryChipTarget = "edit"): void {
    this.editing = on;
    this.els.hud.classList.toggle("editing", on);
    this.onEditingChange();
    const behavior: ScrollBehavior = window.matchMedia("(prefers-reduced-motion: reduce)").matches
      ? "auto"
      : "smooth";
    if (!on) {
      this.els.scroller.scrollTo({ top: 0, behavior });
      return;
    }
    if (!this.isExpanded()) this.setExpanded(true);
    const el = this.els.chipTargets[target];
    requestAnimationFrame(() => {
      el.scrollIntoView({ block: "start", behavior });
      if (target !== "edit") {
        el.classList.remove("flash");
        void el.offsetWidth;
        el.classList.add("flash");
      }
    });
  }
}
