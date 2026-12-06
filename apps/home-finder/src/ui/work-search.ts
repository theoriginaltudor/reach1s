import { DANISH_WORK_HUBS, formatHubDisplayName, resolveWorkHubQuery } from "../setup.ts";

export interface WorkSearchOptions {
  input: HTMLInputElement;
  suggestionsEl: HTMLElement;
  /** Current work / area name (canonical hub name or a "Near X" label). */
  getPlaceName(): string;
  isSenior(): boolean;
  /** Called when the user picks or types a known place. */
  onPick(name: string, lat: number, lon: number): void;
}

/** The panel's "Where do you work?" field with its quick-pick suggestion list. */
export function initWorkSearch(opts: WorkSearchOptions): void {
  const { input, suggestionsEl } = opts;
  let dirty = false;

  const display = () => formatHubDisplayName(opts.getPlaceName(), opts.isSenior());

  function commitTypedText(): void {
    const expected = display();
    const typed = input.value.trim();
    if (!typed || typed === expected || typed === opts.getPlaceName()) {
      input.value = expected;
      return;
    }
    const match = resolveWorkHubQuery(typed);
    if (match) opts.onPick(match[0], match[1], match[2]);
    else input.value = expected;
  }

  function render(query: string): void {
    const q = query.trim().toLowerCase();
    const senior = opts.isSenior();
    const matches = q
      ? DANISH_WORK_HUBS.filter(
          ([name]) =>
            name.toLowerCase().includes(q) ||
            formatHubDisplayName(name, senior).toLowerCase().includes(q),
        ).slice(0, 8)
      : DANISH_WORK_HUBS.slice(0, 8);

    suggestionsEl.innerHTML = "";
    if (matches.length === 0) {
      const note = document.createElement("div");
      note.className = "work-sug-empty";
      note.textContent = senior
        ? "Not in the quick list. Drag the purple A pin, or tap the map, to set your area there."
        : "Not in the quick list. Drag the purple W pin, or tap the map, to set work there.";
      suggestionsEl.appendChild(note);
      suggestionsEl.hidden = false;
      return;
    }
    for (const [name, lat, lon] of matches) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "work-sug-item";
      btn.textContent = formatHubDisplayName(name, senior);
      btn.addEventListener("mousedown", (ev) => ev.preventDefault());
      btn.addEventListener("click", () => {
        suggestionsEl.hidden = true;
        opts.onPick(name, lat, lon);
      });
      suggestionsEl.appendChild(btn);
    }
    suggestionsEl.hidden = false;
  }

  input.addEventListener("focus", () => {
    dirty = false;
    input.select();
    render("");
  });
  input.addEventListener("input", () => {
    dirty = true;
    render(input.value);
  });
  input.addEventListener("blur", () => {
    suggestionsEl.hidden = true;
    if (dirty) {
      commitTypedText();
      dirty = false;
    }
  });
  input.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter") {
      ev.preventDefault();
      const firstSug = suggestionsEl.querySelector<HTMLButtonElement>(".work-sug-item");
      if (dirty && firstSug && !suggestionsEl.hidden) {
        firstSug.click();
      } else {
        if (dirty) {
          commitTypedText();
          dirty = false;
        }
        suggestionsEl.hidden = true;
      }
    } else if (ev.key === "Escape") {
      dirty = false;
      suggestionsEl.hidden = true;
      input.value = display();
    }
  });
}
