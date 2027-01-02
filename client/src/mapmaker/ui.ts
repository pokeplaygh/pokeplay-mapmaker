// Map Maker: tiny DOM helpers, dialogs and toasts (no browser alert/confirm: they block everything).
type Attrs = Record<string, any> & { class?: string; style?: string; on?: Record<string, (e: any) => void> };
type Child = Node | string | number | null | undefined | false | Child[];

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "on") for (const [ev, fn] of Object.entries(v as Record<string, any>)) el.addEventListener(ev, fn);
    else if (k === "class") el.className = v;
    else if (k === "style") el.setAttribute("style", v);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k in el && typeof v !== "string") (el as any)[k] = v;
    else if (k === "value" || k === "checked" || k === "disabled" || k === "selected") (el as any)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  add(el, kids);
  return el;
}
function add(el: Node, kids: Child[]) {
  for (const k of kids) {
    if (k === null || k === undefined || k === false) continue;
    if (Array.isArray(k)) add(el, k);
    else el.appendChild(typeof k === "object" ? k : document.createTextNode(String(k)));
  }
}
/** append children, skipping null/false (DOM append() would print "null") */
export const put = (el: Node, ...kids: Child[]) => { add(el, kids); return el; };
export const clear = (el: HTMLElement) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };

// ---- form fields --------------------------------------------------------------------------------
export function field(label: string, input: HTMLElement, hint?: string): HTMLElement {
  return h("label", { class: "field" }, h("span", { class: "flabel" }, label), input, hint ? h("span", { class: "hint" }, hint) : null);
}
export function textIn(value: string, onInput: (v: string) => void, attrs: Attrs = {}) {
  return h("input", { type: "text", value, spellcheck: false, ...attrs, on: { input: (e: Event) => onInput((e.target as HTMLInputElement).value) } });
}
export function numIn(value: number, onChange: (v: number) => void, attrs: Attrs = {}) {
  return h("input", {
    type: "number", value: String(value), step: 1, ...attrs,
    on: { change: (e: Event) => { const v = Number((e.target as HTMLInputElement).value); if (Number.isFinite(v)) onChange(Math.round(v)); } },
  });
}
export function check(label: string, value: boolean, onChange: (v: boolean) => void, hint?: string) {
  return h("label", { class: "check", title: hint ?? "" }, h("input", { type: "checkbox", checked: value, on: { change: (e: Event) => onChange((e.target as HTMLInputElement).checked) } }), h("span", {}, label));
}
export function select(options: (string | [string, string])[], value: string, onChange: (v: string) => void, attrs: Attrs = {}) {
  const s = h("select", { ...attrs, on: { change: (e: Event) => onChange((e.target as HTMLSelectElement).value) } });
  for (const o of options) {
    const [v, l] = Array.isArray(o) ? o : [o, o];
    s.appendChild(h("option", { value: v, selected: v === value }, l));
  }
  if (![...s.options].some((o) => o.value === value)) s.appendChild(h("option", { value, selected: true }, value || "(none)"));
  return s;
}
/** A textarea where each line is one list entry (dialogue boxes, sign pages). */
export function linesIn(lines: string[], onChange: (v: string[]) => void, rows = 4, placeholder = "") {
  return h("textarea", {
    rows, spellcheck: true, placeholder, value: lines.join("\n"),
    on: { input: (e: Event) => onChange((e.target as HTMLTextAreaElement).value.split("\n")) },
  });
}
/** Strip trailing empty lines from a lines list before storing. */
export const tidyLines = (v: string[]) => { const out = [...v]; while (out.length && !out[out.length - 1].trim()) out.pop(); return out; };

// ---- dialogs ------------------------------------------------------------------------------------
export interface Btn { label: string; value: string; kind?: "primary" | "danger" | "plain" }
let modalOpen = 0;
export const isModalOpen = () => modalOpen > 0;
export function modal(title: string, body: HTMLElement | string, buttons: Btn[], opts: { wide?: boolean; onOpen?: (root: HTMLElement) => void } = {}): Promise<string | null> {
  return new Promise((resolve) => {
    modalOpen++;
    const close = (v: string | null) => { modalOpen--; back.remove(); document.removeEventListener("keydown", key, true); resolve(v); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(null); }
      else if (e.key === "Enter" && !(e.target instanceof HTMLTextAreaElement) && !(e.target instanceof HTMLSelectElement)) {
        const p = buttons.find((b) => b.kind === "primary");
        if (p) { e.preventDefault(); e.stopPropagation(); close(p.value); }
      }
      // other keys go on to the dialog's own fields (arrow keys in lists); the editor's shortcuts
      // check isModalOpen() and stay quiet while a dialog is open
    };
    const box = h("div", { class: "modal" + (opts.wide ? " wide" : "") },
      h("div", { class: "mhead" }, h("h2", {}, title), h("button", { class: "x", title: "Close (Esc)", on: { click: () => close(null) } }, "✕")),
      h("div", { class: "mbody" }, typeof body === "string" ? h("p", {}, body) : body),
      h("div", { class: "mfoot" }, buttons.map((b) => h("button", { class: `btn ${b.kind ?? "plain"}`, on: { click: () => close(b.value) } }, b.label))));
    const back = h("div", { class: "modal-back", on: { mousedown: (e: MouseEvent) => { if (e.target === back) close(null); } } }, box);
    document.body.appendChild(back);
    document.addEventListener("keydown", key, true);
    opts.onOpen?.(box);
    const first = box.querySelector<HTMLElement>("input,select,textarea") ?? box.querySelector<HTMLElement>(".btn.primary");
    first?.focus();
    if (first instanceof HTMLInputElement) first.select();
  });
}
export const confirmBox = (title: string, text: string, yes = "OK", danger = false) =>
  modal(title, text, [{ label: "Cancel", value: "no" }, { label: yes, value: "yes", kind: danger ? "danger" : "primary" }]).then((v) => v === "yes");

export function toast(text: string, kind: "ok" | "err" | "info" = "info", ms = 3200) {
  let host = document.getElementById("toasts");
  if (!host) { host = h("div", { id: "toasts" }); document.body.appendChild(host); }
  const t = h("div", { class: `toast ${kind}` }, text);
  host.appendChild(t);
  setTimeout(() => { t.classList.add("out"); setTimeout(() => t.remove(), 300); }, ms);
}

/** A list you can type to filter, for choosing among many (maps, sprites, species). */
export function pickList<T>(items: T[], render: (t: T) => HTMLElement, text: (t: T) => string, onPick: (t: T, dbl: boolean) => void, opts: { placeholder?: string; height?: number; initial?: string } = {}) {
  const input = h("input", { type: "search", placeholder: opts.placeholder ?? "Search…", value: opts.initial ?? "", spellcheck: false });
  const list = h("div", { class: "picklist", style: `max-height:${opts.height ?? 320}px` });
  let shown: T[] = []; let active = 0;
  const draw = () => {
    const q = input.value.trim().toLowerCase();
    const words = q.split(/\s+/).filter(Boolean);
    // best first: the text starts with what was typed, then contains it as a phrase, then just has every word
    const rank = (s: string) => (!q ? 0 : s === q || s.startsWith(q + " ") ? 0 : s.startsWith(q) ? 1 : s.includes(" " + q + " ") ? 2 : s.includes(q) ? 3 : 4);
    shown = items.map((t, i) => ({ t, i, s: text(t).toLowerCase() })).filter(({ s }) => words.every((w) => s.includes(w)))
      .map((x) => ({ ...x, r: rank(x.s) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.t).slice(0, 400);
    active = Math.min(active, Math.max(0, shown.length - 1));
    clear(list);
    shown.forEach((t, i) => {
      const row = render(t);
      row.classList.add("pick"); if (i === active) row.classList.add("active");
      row.addEventListener("click", () => { active = i; mark(); onPick(t, false); });
      row.addEventListener("dblclick", () => onPick(t, true));
      list.appendChild(row);
    });
    if (!shown.length) list.appendChild(h("div", { class: "empty" }, "Nothing matches."));
  };
  const mark = () => [...list.children].forEach((c, i) => c.classList.toggle("active", i === active));
  input.addEventListener("input", () => { active = 0; draw(); });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault(); active = Math.max(0, Math.min(shown.length - 1, active + (e.key === "ArrowDown" ? 1 : -1))); mark();
      (list.children[active] as HTMLElement)?.scrollIntoView({ block: "nearest" });
      if (shown[active]) onPick(shown[active], false);
    } else if (e.key === "Enter" && shown[active]) { e.preventDefault(); e.stopPropagation(); onPick(shown[active], true); }
  });
  draw();
  /** the highlighted entry (the first match until something else is chosen) */
  const current = (): T | undefined => shown[active];
  return { el: h("div", { class: "pickwrap" }, input, list), input, redraw: draw, current };
}
