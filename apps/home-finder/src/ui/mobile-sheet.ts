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
  /** The Setup button, its phone host (top bar) and its desktop host (panel header). */
  toolsMenu: HTMLElement;
  toolsMobileHost: HTMLElement;
  toolsDesktopHost: HTMLElement;
}

const PHONE_MQ = "(max-width: 720px)";
/** Finger travel before a press on the handle counts as a drag rather than a tap. */
const DRAG_SLOP_PX = 6;
/** Release past this share of the travel, or faster than FLING_PX_PER_MS, to switch state. */
const SNAP_SHARE = 0.3;
const FLING_PX_PER_MS = 0.5;
const SETTLE_MS = 220;

/**
 * Phone shell around the panel: the bottom sheet (collapsed / expanded), the
 * "editing" state that reveals search controls above the results, and where the
 * Setup button lives. Desktop ignores the classes it toggles.
 */
export class MobileSheet {
  private editing = false;
  /** Set when a drag ends on the handle, so the click that follows doesn't also toggle. */
  private swallowClick = false;

  constructor(
    private readonly els: MobileSheetElements,
    private readonly onEditingChange: () => void,
  ) {
    els.toggleBtn.addEventListener("click", () => {
      if (this.swallowClick) {
        this.swallowClick = false;
        return;
      }
      this.setExpanded(!this.isExpanded());
    });
    this.bindDrag();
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
    if (!this.els.hud.classList.contains("sheet-dragging")) this.cancelSettle();
    this.els.hud.classList.toggle("expanded", expanded);
    this.els.toggleBtn.setAttribute("aria-expanded", String(expanded));
    this.els.chevron.textContent = expanded ? "Map" : "List";
    if (!expanded && this.editing) this.setEditing(false);
  }

  /**
   * Drag the handle to open or close the sheet. The sheet follows the finger: when
   * opening, it expands at once and is pushed down by the height it gained, so it
   * starts exactly where the collapsed sheet was. On release it settles open or
   * closed by distance and speed. Tapping the handle still toggles.
   */
  private bindDrag(): void {
    const { hud, toggleBtn } = this.els;
    let pointerId: number | null = null;
    let startY = 0;
    let dragging = false;
    let wasExpanded = false;
    /** Height difference between expanded and collapsed: the drag's full travel. */
    let travel = 0;
    let offset = 0;
    let lastY = 0;
    let lastT = 0;
    let velocity = 0;
    let swallowTimer = 0;

    const reduceMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const setOffset = (px: number) => {
      offset = Math.max(0, Math.min(travel, px));
      hud.style.transform = offset > 0 ? `translateY(${offset}px)` : "";
    };

    /**
     * Height the sheet has when collapsed, worked out from what stays visible then
     * (handle, query chips if shown, padding), so it's right in either app mode
     * without collapsing the sheet (which would reset the list's scroll).
     */
    const collapsedHeight = (): number => {
      const cs = getComputedStyle(hud);
      const gap = parseFloat(cs.rowGap) || 0;
      let h = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + parseFloat(cs.borderTopWidth);
      let shown = 0;
      for (const el of Array.from(hud.children) as HTMLElement[]) {
        if (el.classList.contains("hud-collapsible") || el.getClientRects().length === 0) continue;
        h += el.getBoundingClientRect().height;
        shown++;
      }
      return h + gap * Math.max(0, shown - 1);
    };

    const beginDrag = () => {
      this.cancelSettle();
      dragging = true;
      wasExpanded = this.isExpanded();
      hud.classList.add("sheet-dragging");
      if (!wasExpanded) this.setExpanded(true);
      travel = Math.max(0, hud.getBoundingClientRect().height - collapsedHeight());
      setOffset(wasExpanded ? 0 : travel);
    };

    const settle = (open: boolean) => {
      hud.classList.remove("sheet-dragging");
      const target = open ? 0 : travel;
      const finish = () => {
        this.cancelSettle();
        if (!open) this.setExpanded(false);
      };
      if (reduceMotion() || Math.abs(target - offset) < 1) {
        finish();
        return;
      }
      hud.classList.add("sheet-settling");
      // Next frame, so the transition starts from the current drag position.
      this.settleRaf = requestAnimationFrame(() => {
        hud.style.transform = target > 0 ? `translateY(${target}px)` : "translateY(0)";
        this.settleTimer = window.setTimeout(finish, SETTLE_MS);
      });
    };

    toggleBtn.addEventListener("pointerdown", (ev) => {
      if (!window.matchMedia(PHONE_MQ).matches || pointerId !== null) return;
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      pointerId = ev.pointerId;
      startY = lastY = ev.clientY;
      lastT = ev.timeStamp;
      velocity = 0;
      dragging = false;
    });

    toggleBtn.addEventListener("pointermove", (ev) => {
      if (ev.pointerId !== pointerId) return;
      const dy = ev.clientY - startY;
      if (!dragging) {
        // Only start in a direction the sheet can move: up when closed, down when open.
        const open = this.isExpanded();
        if (open ? dy < DRAG_SLOP_PX : dy > -DRAG_SLOP_PX) return;
        try {
          toggleBtn.setPointerCapture(ev.pointerId);
        } catch {
          // Pointer already gone; window listeners below still end the drag.
        }
        beginDrag();
      }
      const dt = ev.timeStamp - lastT;
      if (dt > 0) velocity = 0.6 * ((ev.clientY - lastY) / dt) + 0.4 * velocity;
      lastY = ev.clientY;
      lastT = ev.timeStamp;
      setOffset((wasExpanded ? 0 : travel) + dy);
    });

    // On window, so a release anywhere (even off the handle, without capture) ends it.
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      pointerId = null;
      if (!dragging) return;
      dragging = false;
      if (ev.type === "pointerup") {
        // A click follows pointerup on the handle (on touch, a task or two later); it
        // must not also toggle. The click handler clears the flag; the timer only
        // covers a release off the handle, where no click comes.
        this.swallowClick = true;
        window.clearTimeout(swallowTimer);
        swallowTimer = window.setTimeout(() => (this.swallowClick = false), 350);
      }
      // A finger that stopped before lifting has no fling.
      const v = ev.timeStamp - lastT > 80 ? 0 : velocity;
      const moved = wasExpanded ? offset : travel - offset;
      const fling = wasExpanded ? v > FLING_PX_PER_MS : v < -FLING_PX_PER_MS;
      const flingBack = wasExpanded ? v < -FLING_PX_PER_MS : v > FLING_PX_PER_MS;
      const switchState = !flingBack && (fling || moved > travel * SNAP_SHARE);
      settle(wasExpanded ? !switchState : switchState);
    };
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  private settleRaf = 0;
  private settleTimer = 0;

  /** Stops a settle animation in flight and clears the drag offset. */
  private cancelSettle(): void {
    cancelAnimationFrame(this.settleRaf);
    window.clearTimeout(this.settleTimer);
    this.els.hud.classList.remove("sheet-settling");
    this.els.hud.style.transform = "";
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
