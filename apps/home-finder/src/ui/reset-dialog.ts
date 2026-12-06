export interface ResetDialogOptions {
  /** Elements that open the dialog after five quick taps. */
  triggers: HTMLElement[];
  getSavedCount(): number;
  onConfirm(includeSaved: boolean): void;
}

/** Hidden "clear saved data" dialog, opened by tapping the brand five times. */
export function initResetDialog(opts: ResetDialogOptions): void {
  const overlayEl = document.getElementById("reset-overlay")!;
  const savedWrapEl = document.getElementById("reset-saved-wrap")!;
  const includeSavedInput = document.getElementById("reset-include-saved") as HTMLInputElement;
  const savedLabelEl = document.getElementById("reset-saved-label")!;
  const cancelBtn = document.getElementById("reset-cancel-btn") as HTMLButtonElement;
  const confirmBtn = document.getElementById("reset-confirm-btn") as HTMLButtonElement;
  let previouslyFocused: HTMLElement | null = null;

  function open(): void {
    if (!overlayEl.hidden) return;
    previouslyFocused = document.activeElement as HTMLElement | null;
    const savedCount = opts.getSavedCount();
    savedWrapEl.hidden = savedCount === 0;
    includeSavedInput.checked = true;
    savedLabelEl.textContent = `Also clear saved homes (${savedCount})`;
    overlayEl.hidden = false;
    cancelBtn.focus();
  }

  function close(): void {
    if (overlayEl.hidden) return;
    overlayEl.hidden = true;
    if (previouslyFocused && previouslyFocused.isConnected) previouslyFocused.focus();
    previouslyFocused = null;
  }

  for (const el of opts.triggers) {
    let tapCount = 0;
    let lastTapMs = 0;
    el.addEventListener("click", () => {
      const now = Date.now();
      if (now - lastTapMs > 1800) tapCount = 0;
      lastTapMs = now;
      tapCount += 1;
      if (tapCount >= 5) {
        tapCount = 0;
        lastTapMs = 0;
        open();
      }
    });
  }

  cancelBtn.addEventListener("click", close);
  overlayEl.addEventListener("click", (ev) => {
    if (ev.target === overlayEl) close();
  });
  document.addEventListener("keydown", (ev) => {
    if (!overlayEl.hidden && ev.key === "Escape") {
      ev.preventDefault();
      close();
    }
  });
  confirmBtn.addEventListener("click", () => {
    opts.onConfirm(opts.getSavedCount() > 0 ? includeSavedInput.checked : true);
  });
}
