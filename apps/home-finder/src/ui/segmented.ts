/**
 * Segmented controls are a `.seg-group` container of `.seg-btn` buttons, each carrying
 * its value in a `data-<attr>` attribute. One button is `.active` / `aria-pressed="true"`.
 */

function setActive(container: HTMLElement, isActive: (btn: HTMLButtonElement) => boolean): void {
  container.querySelectorAll<HTMLButtonElement>(".seg-btn").forEach((b) => {
    const active = isActive(b);
    b.classList.toggle("active", active);
    b.setAttribute("aria-pressed", String(active));
  });
}

export function bindSegmentedControl(
  container: HTMLElement,
  attr: string,
  onSelect: (val: string) => void,
): void {
  container.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>(".seg-btn");
    if (!btn) return;
    const val = btn.dataset[attr];
    if (val === undefined) return;
    setActive(container, (b) => b === btn);
    onSelect(val);
  });
}

export function syncSegGroup(container: HTMLElement, attr: string, value: string | number): void {
  const target = String(value);
  setActive(container, (b) => b.dataset[attr] === target);
}
