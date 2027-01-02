// Map Maker: the Tile Library. A big window of whole pieces (trees, houses, fences, ponds…) found in
// any map, shown as the game draws them (2x, crisp, roofs on top), sorted into kinds. Also the map's
// plain ground tiles, a big "grab from the map" view at game size, and saved/recent brushes.
import type { App } from "./main";
import { LS } from "./main";
import { h, clear, modal, toast } from "./ui";
import { Doc } from "./doc";
import { MapView, stampPreview, type Stamp } from "./view";
import { TILE, tileInfo } from "./model";
import { PIECE_CATS, piecesOf, pieceStamp, type Piece, type PieceCat } from "./pieces";
import { REGIONS } from "./model";
import { buildRegionLib, loadRegionLib, regionMaps, type RegionLib, type RegionPiece } from "./regionlib";

/** The game draws its world at 2x (client WorldScene CAM_ZOOM). */
export const GAME_ZOOM = 2;

// ---- source maps (a few kept loaded) --------------------------------------------------------------
const docs = new Map<number, Doc>();
export async function sourceDoc(app: App, n: number): Promise<Doc> {
  if (app.doc && !app.doc.isNew && app.doc.meta.number === n) return app.doc;
  let d = docs.get(n);
  if (!d) {
    d = await Doc.load(n);
    docs.set(n, d);
    if (docs.size > 6) docs.delete(docs.keys().next().value!);
  }
  return d;
}

// ---- saved and recent brushes --------------------------------------------------------------------
/** A brush remembered by where it came from: a box of a map, and (for a piece) which cells. */
export interface BrushRef { map: number; x: number; y: number; w: number; h: number; label: string; thumb: string; mask?: string }
const maskStr = (m?: Uint8Array) => (m ? Array.from(m).join("") : undefined);
const maskOf = (s?: string) => (s ? Uint8Array.from(s, (c) => (c === "1" ? 1 : 0)) : undefined);
function thumbOf(s: Stamp, max = 96): string {
  const c = stampPreview(s);
  const sc = Math.min(1, max / c.width, max / c.height);
  const t = h("canvas", { width: Math.max(1, Math.round(c.width * sc)), height: Math.max(1, Math.round(c.height * sc)) });
  t.getContext("2d")!.drawImage(c, 0, 0, t.width, t.height);
  return t.toDataURL();
}
export function refFor(s: Stamp, d: Doc, box: { x: number; y: number; w: number; h: number; mask?: Uint8Array }): BrushRef {
  return { map: d.meta.number, ...box, mask: maskStr(box.mask), label: s.label, thumb: thumbOf(s) };
}
const sameRef = (a: BrushRef, b: BrushRef) => a.map === b.map && a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h && a.mask === b.mask;
export const savedBrushes = () => LS.get<BrushRef[]>("favs", []);
export const recentBrushes = () => LS.get<BrushRef[]>("recentBrushes", []);
export function rememberRecent(r: BrushRef) {
  LS.set("recentBrushes", [r, ...recentBrushes().filter((x) => !sameRef(x, r))].slice(0, 12));
}
export function saveBrush(r: BrushRef) {
  LS.set("favs", [r, ...savedBrushes().filter((x) => !sameRef(x, r))].slice(0, 60));
  toast("Brush saved.", "ok", 1500);
}
export function forgetSaved(r: BrushRef) { LS.set("favs", savedBrushes().filter((x) => !sameRef(x, r))); }
export async function useRef(app: App, r: BrushRef) {
  try {
    const d = await sourceDoc(app, r.map);
    const s = pieceStamp(d, { x: r.x, y: r.y, w: r.w, h: r.h, mask: maskOf(r.mask) }, r.label);
    app.setStamp(s); app.brushRef = r; rememberRecent(r); paintPictures(app);
  } catch { toast("Its source map could not be loaded.", "err"); }
}

/** A brush from the library paints its pictures: Ground and Roofs are switched on (one of them left
 *  off from earlier painted half a tree). Collision stays as the user set it. */
function paintPictures(app: App) {
  if (app.paint.g && app.paint.o) return;
  app.paint.g = true; app.paint.o = true; LS.set("paint", app.paint); app.renderTools();
  toast("Ground and Roofs painting switched on for this brush.", "info", 2500);
}
/** Pick a brush: from a map box (a stamp already made), remembering where it came from. */
export function pickBrush(app: App, d: Doc, s: Stamp, box: { x: number; y: number; w: number; h: number; mask?: Uint8Array }) {
  app.setStamp(s); paintPictures(app);
  if (!d.isNew) { const r = refFor(s, d, box); app.brushRef = r; rememberRecent(r); } else app.brushRef = null;
}

// ---- drawing pieces at game size -----------------------------------------------------------------
const SCALES = [2, 1.5, 1, 0.75, 0.5, 0.375, 0.25];
/** A canvas of a stamp at the biggest of the game's scale steps that fits max×max px. */
export function stampCanvas(s: Stamp, max: number, top = GAME_ZOOM): HTMLCanvasElement {
  const src = stampPreview(s);
  const sc = SCALES.find((k) => k <= top && src.width * k <= max && src.height * k <= max) ?? SCALES[SCALES.length - 1];
  const c = h("canvas", { width: Math.round(src.width * sc), height: Math.round(src.height * sc), class: "px" });
  const g = c.getContext("2d")!; g.imageSmoothingEnabled = false;
  g.drawImage(src, 0, 0, c.width, c.height);
  (c as any).dataset.scale = String(sc);
  return c;
}

// ---- the window -----------------------------------------------------------------------------------
type Section = "region" | "pieces" | "ground" | "grab" | "saved" | "recent";
interface LibState { section: Section; cat: PieceCat | "all"; rcat: PieceCat | "all"; big: boolean; coll: boolean; region: string; indoors: boolean }

export async function openLibrary(app: App, startOn?: Section) {
  const st: LibState = { section: startOn ?? LS.get<Section>("libSection", "region"), cat: LS.get<PieceCat | "all">("libCat", "all"), rcat: LS.get<PieceCat | "all">("libRcat", "all"),
    big: LS.get("libBig", true), coll: LS.get("libColl", false),
    region: LS.get("libRegion", app.doc?.meta.region && REGIONS.includes(app.doc.meta.region) && app.doc.meta.region !== "Event" ? app.doc.meta.region : "Kanto"), indoors: LS.get("libIndoors", false) };
  // the region library: kept on this PC once collected
  let rlib: RegionLib | null = null, rlibFor = "", building: { done: number; total: number; name: string; stop: boolean } | null = null;
  const loadR = async () => {
    const want = `${st.region}:${st.indoors}`;
    if (rlibFor === want) return;
    rlibFor = want; rlib = null;
    const got = await loadRegionLib(st.region, st.indoors);
    if (rlibFor === want) { rlib = got; render(); }
  };
  const collect = async () => {
    if (building) return;
    building = { done: 0, total: regionMaps(app.catalog.maps, st.region, st.indoors).length, name: "", stop: false };
    render();
    const b = building;
    try {
      const lib = await buildRegionLib(app.catalog.maps, st.region, st.indoors, (done, total, name) => { b.done = done; b.total = total; b.name = name; if (st.section === "region") render(); }, () => b.stop);
      if (!b.stop) { rlib = lib; rlibFor = `${st.region}:${st.indoors}`; toast(`${lib.pieces.length} pieces collected from ${lib.mapCount} maps.`, "ok"); }
    } catch (e) { toast(`Collecting failed: ${(e as Error).message}`, "err"); }
    building = null; render();
  };
  let src: Doc | null = null;
  let root: HTMLElement | null = null;
  const close = () => root?.querySelector<HTMLButtonElement>(".x")?.click();

  const srcName = h("b", {}, "…");
  const nav = h("div", { class: "lib-nav" });
  const main = h("div", { class: "lib-main" });
  const hint = h("div", { class: "lib-hint" });
  const sizeBtn = h("button", { class: "btn small", title: "Show pieces at the game's own size, or smaller to see more at once", on: { click: () => { st.big = !st.big; LS.set("libBig", st.big); render(); } } });

  const setSource = async (n: number | "current") => {
    srcName.textContent = "Loading…"; clear(main).append(h("p", { class: "note lib-loading" }, "Loading the map's pictures…"));
    try {
      src = n === "current" ? app.doc! : await sourceDoc(app, n);
      if (src !== app.doc) LS.set("srcMap", src.meta.number);
      srcName.textContent = src === app.doc ? `${src.meta.name} (this map)` : src.meta.name;
    } catch (e) { toast(`Could not load that map: ${(e as Error).message}`, "err"); srcName.textContent = "—"; src = null; }
    render();
  };

  const chosen = (d: Doc, s: Stamp, box: { x: number; y: number; w: number; h: number; mask?: Uint8Array }) => {
    pickBrush(app, d, s, box);
    if (!["brush", "rect", "fill"].includes(app.tool)) app.setTool("brush");
    close();
    toast(`Brush: ${s.label}. Click the map to paint it.`, "ok", 2200);
  };

  function card(canvas: HTMLCanvasElement, title: string, sub: string, onPick: () => void, extra?: HTMLElement | null) {
    return h("div", { class: "lib-card", title: `${title}\n${sub}\nClick to paint with it`, on: { click: onPick } },
      h("div", { class: "pic" }, canvas), h("div", { class: "cap" }, h("b", {}, title), h("small", {}, sub)), extra ?? null);
  }

  function render() {
    sizeBtn.textContent = st.big ? "🔍 Game size" : "🔎 Smaller";
    const info = src ? piecesOf(src) : null;
    const byCat = new Map<PieceCat, Piece[]>();
    for (const p of info?.pieces ?? []) byCat.set(p.cat, [...(byCat.get(p.cat) ?? []), p]);
    if (info && st.cat !== "all" && !byCat.get(st.cat)?.length) st.cat = "all"; // this map has none of the kind last looked at
    // the left-hand list
    const item = (sec: Section, cat: PieceCat | "all" | null, icon: string, label: string, n?: number) =>
      h("button", { class: "lib-item" + (st.section === sec && (cat === null || st.cat === cat) ? " on" : ""), on: { click: () => {
        st.section = sec; if (cat) st.cat = cat; LS.set("libSection", sec); if (cat) LS.set("libCat", cat); render(); } } },
        h("span", { class: "ic" }, icon), h("span", { class: "t" }, label), n != null ? h("span", { class: "n" }, String(n)) : null);
    void loadR();
    const rByCat = new Map<PieceCat, RegionPiece[]>();
    for (const p of rlib?.pieces ?? []) rByCat.set(p.cat, [...(rByCat.get(p.cat) ?? []), p]);
    if (rlib && st.rcat !== "all" && !rByCat.get(st.rcat)?.length) st.rcat = "all";
    const ritem = (cat: PieceCat | "all", icon: string, label: string, n: number) =>
      h("button", { class: "lib-item" + (st.section === "region" && st.rcat === cat ? " on" : ""), on: { click: () => {
        st.section = "region"; st.rcat = cat; LS.set("libSection", "region"); LS.set("libRcat", cat); render(); } } },
        h("span", { class: "ic" }, icon), h("span", { class: "t" }, label), h("span", { class: "n" }, String(n)));
    const regionSel = h("select", { class: "lib-sel", title: "Which region's maps", on: { change: (e: Event) => { st.region = (e.target as HTMLSelectElement).value; LS.set("libRegion", st.region); render(); } } },
      ...REGIONS.filter((r) => r !== "Event" && app.catalog.maps.some((m) => m.region === r)).map((r) => h("option", { value: r, selected: r === st.region }, r)));
    const inOut = h("span", { class: "seg lib-seg" },
      h("button", { class: st.indoors ? "" : "on", on: { click: () => { st.indoors = false; LS.set("libIndoors", false); render(); } } }, "Outdoors"),
      h("button", { class: st.indoors ? "on" : "", on: { click: () => { st.indoors = true; LS.set("libIndoors", true); render(); } } }, "Indoors"));
    clear(nav).append(
      h("div", { class: "lib-grp" }, "Whole region"),
      h("div", { class: "lib-regionbar" }, regionSel, inOut),
      ...(rlib ? [ritem("all", "🧩", "Everything", rlib.pieces.length),
        ...PIECE_CATS.filter((c) => rByCat.get(c.id)?.length).map((c) => ritem(c.id, c.icon, c.label, rByCat.get(c.id)!.length))]
        : [h("button", { class: "lib-item" + (st.section === "region" ? " on" : ""), on: { click: () => { st.section = "region"; LS.set("libSection", "region"); render(); } } },
            h("span", { class: "ic" }, "⚙️"), h("span", { class: "t" }, building ? "Collecting…" : "Collect its pieces"))]),
      h("div", { class: "lib-grp" }, "From one map"),
      item("pieces", "all", "🧩", "All pieces", info?.pieces.length ?? 0),
      ...PIECE_CATS.filter((c) => byCat.get(c.id)?.length).map((c) => item("pieces", c.id, c.icon, c.label, byCat.get(c.id)!.length)),
      item("ground", null, "🟩", "Ground tiles", info?.ground.length ?? 0),
      item("grab", null, "✂️", "Grab from the map"),
      h("div", { class: "lib-grp" }, "Yours"),
      item("recent", null, "🕘", "Recently used", recentBrushes().length),
      item("saved", null, "⭐", "Saved brushes", savedBrushes().length));
    clear(main);
    main.classList.toggle("grabbing", st.section === "grab");
    const max = st.big ? 256 : 112, top = st.big ? GAME_ZOOM : 1;
    if (st.section === "region") {
      const nMaps = regionMaps(app.catalog.maps, st.region, st.indoors).length;
      const where = `${st.region} ${st.indoors ? "indoor" : "outdoor"} maps`;
      if (building) {
        hint.textContent = `Collecting the pieces of every ${where}. This happens once; the result is kept on this PC.`;
        const pct = building.total ? Math.round((100 * building.done) / building.total) : 0;
        const b = building;
        main.append(h("div", { class: "lib-build" },
          h("b", {}, `Reading map ${Math.min(b.done + 1, b.total)} of ${b.total}${b.name ? `: ${b.name}` : ""}`),
          h("div", { class: "bar" }, h("i", { style: `width:${pct}%` })),
          h("button", { class: "btn small", on: { click: () => { b.stop = true; } } }, "Stop")));
        return;
      }
      if (!rlib) {
        hint.textContent = "Every tree, house, fence, pond… of a whole region, each shown once, as the game draws it.";
        main.append(h("div", { class: "lib-build" },
          h("b", {}, `${st.region}, ${st.indoors ? "indoors" : "outdoors"}: not collected yet`),
          h("p", { class: "note" }, `The library reads the ${nMaps} ${where} once (about a minute) and keeps what it finds on this PC. Do it again after maps change.`),
          h("button", { class: "btn primary", disabled: !nMaps, on: { click: () => void collect() } }, `⚙️ Collect from ${nMaps} maps`)));
        return;
      }
      const list = st.rcat === "all" ? rlib.pieces : rByCat.get(st.rcat as PieceCat) ?? [];
      hint.textContent = `Pieces of ${rlib.mapCount} ${where}, as the game shows them. Those on many maps come first. Click one, then click your map to paint it.`;
      main.append(h("div", { class: "lib-meta" }, `Collected ${new Date(rlib.built).toLocaleString()} from ${rlib.mapCount} maps · `,
        h("a", { href: "#", on: { click: (e: Event) => { e.preventDefault(); void collect(); } } }, "collect again")));
      const groups = st.rcat === "all" ? PIECE_CATS.filter((c) => rByCat.get(c.id)?.length).map((c) => [c, rByCat.get(c.id)!] as const)
        : [[PIECE_CATS.find((c) => c.id === st.rcat)!, list] as const];
      for (const [c, ps] of groups) {
        const grid = h("div", { class: "lib-grid" });
        for (const p of ps.slice(0, st.rcat === "all" ? 18 : 600)) {
          const im = h("img", { src: p.thumb, class: "px", loading: "lazy" });
          const pxW = p.w * TILE, pxH = p.h * TILE;
          const sc = SCALES.find((k) => k <= top && pxW * k <= max && pxH * k <= max) ?? 0.25;
          im.style.width = `${pxW * sc}px`; im.style.height = `${pxH * sc}px`;
          const ref: BrushRef = { map: p.map, x: p.x, y: p.y, w: p.w, h: p.h, mask: p.mask, label: `${p.name} · ${p.mapName}`, thumb: p.thumb };
          grid.append(h("div", { class: "lib-card", title: `${p.name}\nFrom ${p.mapName}${p.maps > 1 ? ` and ${p.maps - 1} more` : ""}\nClick to paint with it`, on: { click: async () => {
            toast("Loading it…", "info", 1200);
            await useRef(app, ref); if (app.stamp?.label === ref.label) { if (!["brush", "rect", "fill"].includes(app.tool)) app.setTool("brush"); close(); } } } },
            h("div", { class: "pic" }, im), h("div", { class: "cap" }, h("b", {}, p.name), h("small", {}, p.maps > 1 ? `on ${p.maps} maps` : p.mapName))));
        }
        main.append(h("h3", { class: "lib-h" }, `${c.icon} ${c.label}`, h("small", {}, ` ${ps.length}`),
          st.rcat === "all" && ps.length > 18 ? h("button", { class: "btn small", on: { click: () => { st.rcat = c.id; LS.set("libRcat", c.id); render(); } } }, `See all ${ps.length}`) : null), grid);
      }
      return;
    }
    if (st.section === "saved" || st.section === "recent") {
      const list = st.section === "saved" ? savedBrushes() : recentBrushes();
      hint.textContent = st.section === "saved" ? "Brushes you kept with ☆ Save. Click one to paint with it." : "The brushes you used last. Click one to paint with it again.";
      if (!list.length) { main.append(h("p", { class: "note lib-empty" }, st.section === "saved" ? "Nothing saved yet. Pick a brush, then press ☆ Save on it in the Tiles tab." : "Nothing used yet.")); return; }
      const grid = h("div", { class: "lib-grid" });
      for (const r of list) {
        const im = h("img", { src: r.thumb, class: "px", style: `width:${st.big ? 96 : 64}px` });
        const del = st.section === "saved" ? h("button", { class: "del", title: "Forget this brush", on: { click: (e: Event) => { e.stopPropagation(); forgetSaved(r); render(); } } }, "✕") : null;
        grid.append(h("div", { class: "lib-card", title: `${r.label}\nClick to paint with it`, on: { click: async () => { await useRef(app, r); if (!["brush", "rect", "fill"].includes(app.tool)) app.setTool("brush"); close(); } } },
          h("div", { class: "pic" }, im), h("div", { class: "cap" }, h("b", {}, r.label), h("small", {}, `${r.w}×${r.h} tiles`)), del));
      }
      main.append(grid); return;
    }
    if (!src || !info) { main.append(h("p", { class: "note lib-empty" }, "Choose a map to take tiles from (top right).")); return; }
    const d = src;
    if (st.section === "pieces") {
      const list = st.cat === "all" ? info.pieces : byCat.get(st.cat as PieceCat) ?? [];
      hint.textContent = "Whole pieces of this map, as the game shows them. Click one, then click the map to paint it. The ground around a piece is left as it is.";
      if (!list.length) { main.append(h("p", { class: "note lib-empty" }, "No pieces of this kind here. Try another kind, another map, or Grab from the map.")); return; }
      const groups = st.cat === "all" ? PIECE_CATS.filter((c) => byCat.get(c.id)?.length).map((c) => [c, byCat.get(c.id)!] as const) : [[PIECE_CATS.find((c) => c.id === st.cat)!, list] as const];
      for (const [c, ps] of groups) {
        const grid = h("div", { class: "lib-grid" });
        for (const p of ps.slice(0, st.cat === "all" ? 24 : 400)) {
          const s = pieceStamp(d, p, `${p.name} · ${d.meta.name}`);
          const solid = s.coll.filter((v) => v > 0).length;
          grid.append(card(stampCanvas(s, max, top), p.name, `${p.count > 1 ? `${p.count}× on this map · ` : ""}${solid ? `${solid} solid tiles` : "walkable"}`, () => chosen(d, s, p)));
        }
        main.append(h("h3", { class: "lib-h" }, `${c.icon} ${c.label}`, h("small", {}, ` ${ps.length}`),
          st.cat === "all" && ps.length > 24 ? h("button", { class: "btn small", on: { click: () => { st.cat = c.id; LS.set("libCat", c.id); render(); } } }, `See all ${ps.length}`) : null), grid);
      }
      return;
    }
    if (st.section === "ground") {
      hint.textContent = "The plain ground of this map: grass, paths, water… One tile each, with its collision. Good with the Rectangle and Fill tools.";
      const grid = h("div", { class: "lib-grid tiles" });
      for (const t of info.ground.slice(0, 300)) {
        const s = pieceStamp(d, { x: t.x, y: t.y, w: 1, h: 1 }, `${tileInfo(t.coll).name} tile · ${d.meta.name}`);
        grid.append(card(stampCanvas(s, 64, top), tileInfo(t.coll).name, `${t.count}× on this map`, () => chosen(d, s, { x: t.x, y: t.y, w: 1, h: 1 })));
      }
      main.append(grid); return;
    }
    // grab: the whole source map at game size; drag a box to take it
    hint.textContent = "Drag over the map to take any box of it. Wheel zooms, right-drag or Space+drag pans.";
    const canvas = h("canvas", {});
    const wrap = h("div", { class: "lib-grabview" }, canvas);
    const collBtn = h("button", { class: "btn small" + (st.coll ? " primary" : ""), on: { click: () => { st.coll = !st.coll; LS.set("libColl", st.coll); v.flags.collision = st.coll; collBtn.classList.toggle("primary", st.coll); v.request(); } } }, "🧱 Show collision");
    const zoomBtn = h("button", { class: "btn small", on: { click: () => { v.setZoom(GAME_ZOOM); } } }, "Game size");
    const fitBtn = h("button", { class: "btn small", on: { click: () => v.fit() } }, "Whole map");
    main.append(h("div", { class: "lib-grabbar" }, collBtn, zoomBtn, fitBtn), wrap);
    const v = new MapView(canvas);
    v.flags = { ...v.flags, objects: false, grid: true, collision: st.coll, game: false };
    v.setDoc(d);
    requestAnimationFrame(() => { v.setZoom(GAME_ZOOM); v.ox = 8; v.oy = 8; v.request(); });
    let drag: { x: number; y: number } | null = null;
    const cx = (x: number) => Math.max(0, Math.min(d.meta.width - 1, x)), cy = (y: number) => Math.max(0, Math.min(d.meta.height - 1, y));
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || v.isPanning) return;
      canvas.setPointerCapture(e.pointerId);
      const t = v.tileAt(e.clientX, e.clientY); drag = { x: cx(t.x), y: cy(t.y) };
      v.rect = { ...drag, w: 1, h: 1, color: "rgba(62,207,142,1)" }; v.request();
    });
    canvas.addEventListener("pointermove", (e) => {
      const t = v.tileAt(e.clientX, e.clientY);
      v.hover = t.x >= 0 && t.y >= 0 && t.x < d.meta.width && t.y < d.meta.height ? { x: t.x, y: t.y } : null;
      if (drag) { const b = { x: cx(t.x), y: cy(t.y) }; v.rect = { x: Math.min(drag.x, b.x), y: Math.min(drag.y, b.y), w: Math.abs(drag.x - b.x) + 1, h: Math.abs(drag.y - b.y) + 1, color: "rgba(62,207,142,1)" }; }
      v.request();
    });
    canvas.addEventListener("pointerup", () => {
      if (!drag || !v.rect) return;
      drag = null;
      const r = v.rect;
      chosen(d, pieceStamp(d, r, `${d.meta.name} ${r.x},${r.y} (${r.w}×${r.h})`), { x: r.x, y: r.y, w: r.w, h: r.h });
    });
  }

  const body = h("div", { class: "lib" },
    h("div", { class: "lib-top" },
      h("span", { class: "lbl" }, "Tiles from"), srcName,
      h("button", { class: "btn small", title: "Take tiles from the map you are editing", on: { click: () => app.doc && setSource("current") } }, "This map"),
      h("button", { class: "btn small primary", title: "Take tiles from any map of the game, or one of yours", on: { click: async () => { const m = await app.chooseMap("Take tiles from which map?"); if (m) void setSource(m.number); } } }, "Other map…"),
      h("span", { class: "grow" }), sizeBtn),
    h("div", { class: "lib-body" }, nav, h("div", { class: "lib-right" }, hint, main)));
  const shown = modal("📚 Tile library", body, [], { onOpen: (r) => { root = r; r.classList.add("lib-modal"); } });
  const want = LS.get<number>("srcMap", NaN);
  if (Number.isInteger(want) && app.head(want)) void setSource(want);
  else if (app.doc && !app.doc.isNew) void setSource("current");
  else void setSource(1);
  await shown;
  app.renderPanel();
}
