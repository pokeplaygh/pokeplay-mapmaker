// Map Maker: the map browser (Open, and anywhere a map is chosen). Filter by region and kind, search,
// sort, and see a picture of the map before opening it.
import type { MapHead } from "./api";
import { CUSTOM_FROM } from "./model";
import { clear, h, modal } from "./ui";

// ---- what kind of map is it --------------------------------------------------------------------------
export interface Kind { id: string; label: string; test: (m: MapHead) => boolean }
// some caves are not flagged isCave in the data; their names give them away
const caveName = /(Cave|Cavern|Tunnel|Grotto)/;
const isCave = (m: MapHead) => m.isCave || (!m.isIndoors && caveName.test(m.name));
const outdoor = (m: MapHead) => !m.isIndoors && !isCave(m) && !m.isUnderwater;
const has = (re: RegExp) => (m: MapHead) => re.test(m.name);
export const KINDS: Kind[] = [
  { id: "all", label: "Everything", test: () => true },
  { id: "mine", label: "⭐ My maps", test: (m) => m.number >= CUSTOM_FROM },
  { id: "town", label: "🏘️ Towns & cities", test: (m) => outdoor(m) && /\b(Town|City|Village)\b/.test(m.name) },
  { id: "route", label: "🛤️ Routes & roads", test: (m) => outdoor(m) && /\b(Route|Road|Path)\b/.test(m.name) },
  { id: "outdoor", label: "🌳 Other outdoors", test: (m) => outdoor(m) && !/\b(Town|City|Village|Route|Road|Path)\b/.test(m.name) },
  { id: "gym", label: "🏅 Gyms", test: has(/\bGym\b/) },
  { id: "center", label: "🏥 Pokémon Centers & Marts", test: has(/Pokecenter|Pokemart|Poke Mart|Pokemon Center/i) },
  { id: "indoors", label: "🏠 Houses & buildings", test: (m) => m.isIndoors && !/\bGym\b|Pokecenter|Pokemart/i.test(m.name) },
  { id: "cave", label: "⛰️ Caves & dungeons", test: isCave },
  { id: "water", label: "🌊 Underwater", test: (m) => m.isUnderwater },
];
export const kindOf = (m: MapHead) => KINDS.slice(2).find((k) => k.test(m))?.label.replace(/^\S+\s/, "") ?? "Other";

const REGION_ORDER = ["Kanto", "Johto", "Hoenn", "Sinnoh", "Unova", "Kalos", "Event"];
/** regions players cannot reach right now (the maps still open and edit normally) */
const CLOSED = new Set(["Johto", "Hoenn"]);
const SORTS: [string, string, (a: MapHead, b: MapHead) => number][] = [
  ["name", "Name A–Z", (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })],
  ["number", "Map number", (a, b) => a.number - b.number],
  ["big", "Biggest first", (a, b) => b.width * b.height - a.width * a.height],
  ["small", "Smallest first", (a, b) => a.width * a.height - b.width * b.height],
];

// filters are kept while the editor is open, so the next Open starts where you left off
const state = { region: "all", kind: "all", sort: "name", q: "" };

// ---- the picture --------------------------------------------------------------------------------------
const imgCache = new Map<string, HTMLImageElement>();
function img(url: string, onLoad: () => void): HTMLImageElement {
  let im = imgCache.get(url);
  if (!im) { im = new Image(); im.src = url; imgCache.set(url, im); if (imgCache.size > 300) imgCache.delete(imgCache.keys().next().value!); }
  if (!im.complete) im.addEventListener("load", onLoad, { once: true });
  return im;
}
/** draw the map's pictures (ground + roofs) scaled into the canvas */
export function drawPreview(c: HTMLCanvasElement, m: MapHead, maxW: number, maxH: number) {
  const W = m.width * 32, H = m.height * 32, s = Math.min(maxW / W, maxH / H, 1);
  c.width = Math.max(1, Math.round(W * s)); c.height = Math.max(1, Math.round(H * s));
  const g = c.getContext("2d")!;
  let token = (c as any)._tok = ((c as any)._tok ?? 0) + 1;
  const paint = () => {
    if ((c as any)._tok !== token) return; // a newer map was picked meanwhile
    g.fillStyle = "#0b0c10"; g.fillRect(0, 0, c.width, c.height);
    g.imageSmoothingEnabled = s < 0.5;
    const v = m.texVersion ? `?v=${m.texVersion}` : "";
    for (const layer of m.texUpper ? [1, 2] : [1])
      for (let gy = 0; gy < m.texRows; gy++) for (let gx = 0; gx < m.texCols; gx++) {
        const im = img(`/cdn/Maps//MapTextures/${m.number}/${layer}_${gy * m.texCols + gx}.png${v}`, paint);
        if (im.complete && im.naturalWidth) g.drawImage(im, gx * 2048 * s, gy * 2048 * s, im.naturalWidth * s, im.naturalHeight * s);
      }
  };
  paint();
}

// ---- the dialog ---------------------------------------------------------------------------------------
export async function browseMaps(maps: MapHead[], opts: { title: string; ok: string; hint?: string }): Promise<MapHead | null> {
  let chosen: MapHead | null = null;
  let shown: MapHead[] = [];
  const regions = REGION_ORDER.filter((r) => maps.some((m) => m.region === r));
  for (const r of new Set(maps.map((m) => m.region))) if (r && !regions.includes(r)) regions.push(r);

  const search = h("input", { type: "search", class: "mb-search", placeholder: "Search by name or number… (e.g. viridian, gym, 1203)", value: state.q, spellcheck: false });
  const regionBar = h("div", { class: "mb-chips" });
  const kindList = h("div", { class: "mb-kinds" });
  const sortSel = h("select", {}, SORTS.map(([id, label]) => h("option", { value: id, selected: id === state.sort }, label)));
  const count = h("span", { class: "mb-count" });
  const list = h("div", { class: "mb-list", tabindex: 0 });
  const pic = h("canvas", { class: "mb-pic" });
  const info = h("div", { class: "mb-info" });
  const side = h("div", { class: "mb-side" }, h("div", { class: "mb-picbox" }, pic), info);

  const inRegion = (m: MapHead) => state.region === "all" || m.region === state.region;
  const matches = (m: MapHead) => {
    const q = state.q.trim().toLowerCase();
    if (!q) return true;
    const s = `${m.name} #${m.number} ${m.number}`.toLowerCase();
    return q.split(/\s+/).every((w) => s.includes(w));
  };
  const kindTest = () => KINDS.find((k) => k.id === state.kind)!.test;

  const drawChips = () => {
    clear(regionBar).append(...["all", ...regions].map((r) => {
      const n = maps.filter((m) => (r === "all" || m.region === r) && kindTest()(m) && matches(m)).length;
      return h("button", { class: "mb-chip" + (state.region === r ? " on" : ""), title: CLOSED.has(r) ? `${r} is closed to players right now (you can still edit it)` : "",
        on: { click: () => { state.region = r; redraw(); } } }, r === "all" ? "All regions" : r, CLOSED.has(r) ? h("i", {}, "closed") : null, h("small", {}, String(n)));
    }));
    clear(kindList).append(...KINDS.map((k) => {
      const n = maps.filter((m) => inRegion(m) && k.test(m) && matches(m)).length;
      return h("button", { class: "mb-kind" + (state.kind === k.id ? " on" : ""), disabled: !n && state.kind !== k.id,
        on: { click: () => { state.kind = k.id; redraw(); } } }, h("span", {}, k.label), h("small", {}, String(n)));
    }));
  };

  const LIMIT = 2000; // every map (1,240 rows is fine), so a chosen map is always in the list
  const drawList = () => {
    const sort = SORTS.find((s) => s[0] === state.sort)![2];
    shown = maps.filter((m) => inRegion(m) && kindTest()(m) && matches(m)).sort(sort);
    count.textContent = shown.length === 1 ? "1 map" : `${shown.length} maps`;
    clear(list);
    if (!shown.length) { list.append(h("div", { class: "mb-empty" }, "No map matches. Try another region or type, or clear the search.")); select(null); return; }
    for (const m of shown.slice(0, LIMIT)) {
      const row = h("div", { class: "mb-row" + (chosen?.number === m.number ? " on" : ""), dataset: { n: String(m.number) },
        on: { click: () => select(m), dblclick: () => { select(m); done(); } } },
        h("span", { class: "nm" }, m.name),
        m.number >= CUSTOM_FROM ? h("span", { class: "tag custom" }, "mine") : null,
        h("span", { class: "sub" }, `${m.region} · ${kindOf(m)}`),
        h("span", { class: "meta" }, `${m.width}×${m.height} · #${m.number}`));
      list.append(row);
    }
    if (shown.length > LIMIT) list.append(h("div", { class: "mb-empty" }, `…and ${shown.length - LIMIT} more. Narrow it down with a region, a type or the search.`));
    if (!chosen || !shown.includes(chosen)) select(shown[0], false);
  };

  const select = (m: MapHead | null, scroll = true) => {
    chosen = m;
    for (const r of list.querySelectorAll<HTMLElement>(".mb-row")) r.classList.toggle("on", Number(r.dataset.n) === m?.number);
    if (scroll && m) list.querySelector<HTMLElement>(`.mb-row[data-n="${m.number}"]`)?.scrollIntoView({ block: "nearest" });
    clear(info);
    if (!m) { pic.width = 1; pic.height = 1; return; }
    drawPreview(pic, m, 360, 260);
    const fact = (k: string, v: string) => h("div", { class: "mb-fact" }, h("span", {}, k), h("b", {}, v));
    const leads = [...new Set(m.exits ?? [])];
    info.append(
      h("h3", {}, m.name),
      fact("Region", m.region + (CLOSED.has(m.region) ? " (closed to players)" : "")),
      fact("Type", kindOf(m)),
      fact("Size", `${m.width} × ${m.height} tiles`),
      fact("Number", `#${m.number}${m.number >= CUSTOM_FROM ? " (your map)" : ""}`),
      fact("People", String((m.npcTypes ?? []).length || "none")),
      fact("Wild Pokémon", [m.hasGrass ? "grass" : "", m.hasWater ? "water" : ""].filter(Boolean).join(", ") || "none"),
      h("div", { class: "mb-leads" }, h("span", {}, "Leads to"), leads.length
        ? h("div", {}, leads.slice(0, 12).map((n) => h("button", { class: "mb-link", title: `Show "${n}"`, on: { click: () => goTo(n) } }, n)), leads.length > 12 ? ` +${leads.length - 12} more` : "")
        : h("i", {}, "nowhere")));
  };
  /** jump to a neighbouring map from the "Leads to" list (clears filters that would hide it) */
  const goTo = (name: string) => {
    const m = maps.find((x) => x.name === name); if (!m) return;
    if (!(inRegion(m) && kindTest()(m) && matches(m))) { state.region = "all"; state.kind = "all"; state.q = ""; search.value = ""; }
    chosen = m; redraw(); select(m);
  };

  const redraw = () => { drawChips(); drawList(); };
  search.addEventListener("input", () => { state.q = search.value; redraw(); });
  sortSel.addEventListener("change", () => { state.sort = sortSel.value; drawList(); });
  const move = (d: number) => {
    if (!shown.length) return;
    const i = Math.max(0, Math.min(Math.min(shown.length, LIMIT) - 1, (chosen ? shown.indexOf(chosen) : -1) + d));
    select(shown[i]);
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); move(e.key === "ArrowDown" ? 1 : -1); }
    else if (e.key === "PageDown" || e.key === "PageUp") { e.preventDefault(); move(e.key === "PageDown" ? 12 : -12); }
  };
  search.addEventListener("keydown", keys); list.addEventListener("keydown", keys);

  let done: () => void = () => {};
  const body = h("div", { class: "mb" },
    h("div", { class: "mb-top" }, search, h("label", { class: "mb-sort" }, "Sort ", sortSel)),
    regionBar,
    h("div", { class: "mb-main" }, kindList, h("div", { class: "mb-mid" }, h("div", { class: "mb-head" }, count, opts.hint ? h("span", { class: "note" }, opts.hint) : null), list), side));
  redraw();
  const v = await modal(opts.title, body, [{ label: "Cancel", value: "no" }, { label: opts.ok, value: "ok", kind: "primary" }], {
    wide: true,
    onOpen: (root) => {
      root.classList.add("mb-modal");
      done = () => (root.querySelector(".btn.primary") as HTMLElement)?.click();
      search.focus();
      if (chosen) select(chosen);
    },
  });
  return v === "ok" ? chosen : null;
}
