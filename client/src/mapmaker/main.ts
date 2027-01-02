// PokePlay Map Maker — the editor app. Open with `npm run mapmaker` (dev server only).
import "./mapmaker.css";
import { openLibrary, GAME_ZOOM, type BrushRef } from "./library";
import { h, clear, put, modal, toast, confirmBox, isModalOpen, pickList, field, textIn, numIn, select } from "./ui";
import { api, type Catalog, type MapHead } from "./api";
import { Doc, type LayerId } from "./doc";
import { MapView, objAt, stampPreview, type ObjRef, type Stamp } from "./view";
import { browseMaps } from "./browser";
import { publishDialog } from "./publish";
import { CUSTOM_FROM, OBJ_KINDS, REGIONS, TILE, isWalkableLand, newNpc, tileInfo, type MapMeta, type ObjKind } from "./model";
import { tileHash } from "./layer";
import { checkMap, type Problem, type TargetInfo } from "./problems";
import { renderPanel, type Tab, TABS } from "./panels";

export type Tool = "select" | "brush" | "rect" | "fill" | "erase" | "pick" | "marquee" | "coll" | "object" | "hand";
export const TOOLS: { id: Tool; icon: string; name: string; key: string; help: string }[] = [
  { id: "select", icon: "🖱️", name: "Select & move", key: "V", help: "Click an object to edit it, drag to move it. Click a tile to see what is there." },
  { id: "brush", icon: "🖌️", name: "Brush", key: "B", help: "Paint the current brush (pick tiles in the Tiles tab). Alt+click copies a tile from this map." },
  { id: "rect", icon: "⬛", name: "Rectangle", key: "R", help: "Drag a box and fill it with the brush pattern." },
  { id: "fill", icon: "🪣", name: "Fill", key: "G", help: "Fill the connected area of identical tiles with the brush." },
  { id: "erase", icon: "🧽", name: "Eraser", key: "E", help: "Clear tiles on the layers switched on below (collision becomes walkable)." },
  { id: "pick", icon: "💧", name: "Copy from map", key: "I", help: "Click a tile, or drag a box, to make it the brush." },
  { id: "marquee", icon: "⬚", name: "Select area", key: "M", help: "Drag a box, then Ctrl+C copy, Ctrl+X cut, Delete clear, Ctrl+V paste." },
  { id: "coll", icon: "🧱", name: "Collision", key: "C", help: "Paint walls, water, grass, ledges… (choose the kind in the Collision tab)." },
  { id: "object", icon: "📍", name: "Place object", key: "O", help: "Place NPCs, exits, signs, PCs… (choose the kind in the Objects tab)." },
  { id: "hand", icon: "✋", name: "Pan", key: "H", help: "Drag to move around. Also: right/middle-drag or hold Space, any tool." },
];

const LS = {
  get: <T>(k: string, d: T): T => { try { const v = localStorage.getItem("mm:" + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set: (k: string, v: unknown) => { try { localStorage.setItem("mm:" + k, JSON.stringify(v)); } catch { /* full */ } },
};
export { LS };

type Rect = { x: number; y: number; w: number; h: number };
const norm = (a: { x: number; y: number }, b: { x: number; y: number }): Rect =>
  ({ x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1 });

export class App {
  catalog!: Catalog;
  doc: Doc | null = null;
  view!: MapView;
  tool: Tool = LS.get("tool", "brush");
  stamp: Stamp | null = null;
  /** where the current brush came from (to save it, and for Recently used); null if unknown */
  brushRef: BrushRef | null = null;
  collValue: number = LS.get("collValue", 1);
  collMode: "pen" | "rect" | "fill" = LS.get("collMode", "pen");
  size: number = LS.get("size", 1);
  objKind: ObjKind = LS.get("objKind", "npc");
  paint: { g: boolean; o: boolean; c: boolean } = LS.get("paint", { g: true, o: true, c: true });
  tab: Tab = LS.get("tab", "tiles");
  selection: Rect | null = null;
  selected: ObjRef | null = null;
  problems: Problem[] = [];
  lastTile: { x: number; y: number } | null = null;
  defaultSprite = "Lass";
  /** set while a panel edits data, so the panel is not rebuilt under the user's cursor */
  quiet = false;
  private targetCache = new Map<string, TargetInfo>();

  // dom
  el = {
    top: h("header", { id: "top" }), tools: h("nav", { id: "tools" }), center: h("main", { id: "center" }),
    side: h("aside", { id: "side" }), tabs: h("div", { id: "tabs" }), panel: h("div", { id: "panel" }),
    status: h("footer", { id: "status" }), opts: h("div", { id: "opts" }), hud: h("div", { id: "hud" }),
    empty: h("div", { id: "empty" }), loading: h("div", { id: "loading" }, "Loading…"), warn: h("div", { class: "warnbar", style: "display:none" }),
  };

  async start() {
    const root = document.getElementById("app")!;
    const canvas = h("canvas", {});
    this.el.center.append(canvas, this.el.opts, this.el.hud, this.el.empty, this.el.loading, this.el.warn);
    this.el.side.append(this.el.tabs, this.el.panel);
    root.append(this.el.top, this.el.tools, this.el.center, this.el.side, this.el.status);
    this.view = new MapView(canvas);
    Object.assign(this.view.flags, LS.get("flags", {}));
    this.view.onDraw = () => this.updateZoomLabel();
    this.bindCanvas(canvas);
    this.bindKeys();
    window.addEventListener("beforeunload", (e) => { if (this.doc?.dirty) { e.preventDefault(); e.returnValue = ""; } });
    try { this.catalog = await api.catalog(); }
    catch (e) {
      this.el.empty.append(h("h1", {}, "The Map Maker could not reach its dev server API"), h("p", {}, String(e)), h("p", {}, "Start it with: npm run mapmaker"));
      return;
    }
    const counts = new Map<string, number>();
    for (const m of this.catalog.maps) for (const t of m.npcTypes ?? []) counts.set(t, (counts.get(t) ?? 0) + 1);
    this.defaultSprite = [...counts.entries()].filter(([t]) => this.catalog.npcSprites.includes(t)).sort((a, b) => b[1] - a[1])[0]?.[0] ?? this.catalog.npcSprites[0];
    const q = new URLSearchParams(location.search); // read before renderEmpty() tidies the address
    const want = Number(q.get("map") ?? NaN); // no map in the address: start on the Home screen
    this.renderTop(); this.renderTools(); this.renderTabs(); this.renderOpts(); this.renderEmpty(); this.renderStatus();
    this.renderPanel();
    if (Number.isInteger(want) && this.catalog.maps.some((m) => m.number === want)) await this.openMap(want, false);
  }

  // ---- maps --------------------------------------------------------------------------------------
  head(n: number): MapHead | undefined { return this.catalog.maps.find((m) => m.number === n); }
  headByName(name: string): MapHead | undefined { return this.catalog.maps.find((m) => m.name === name); }
  async refreshCatalog() { this.catalog = await api.catalog(); this.targetCache.clear(); }

  async guardUnsaved(): Promise<boolean> {
    if (!this.doc?.dirty) return true;
    const v = await modal("Unsaved changes", `"${this.doc.meta.name}" has changes that are not saved.`, [
      { label: "Cancel", value: "cancel" }, { label: "Don't save", value: "drop", kind: "danger" }, { label: "Save", value: "save", kind: "primary" },
    ]);
    if (v === "save") return await this.save();
    return v === "drop";
  }

  async openMap(n: number, guard = true, at?: { x: number; y: number }) {
    if (guard && !(await this.guardUnsaved())) return;
    this.el.loading.classList.add("show");
    this.el.loading.textContent = "Loading map…";
    try {
      const doc = await Doc.load(n, (d, t) => { this.el.loading.textContent = `Loading pictures ${d}/${t}…`; });
      this.setDoc(doc);
      LS.set("lastMap", n); this.addRecent(n);
      if (at) { this.view.setZoom(1); this.view.centerOn(at.x, at.y); this.view.flash(at.x, at.y); }
    } catch (e) { toast(`Could not open map ${n}: ${(e as Error).message}`, "err", 6000); }
    finally { this.el.loading.classList.remove("show"); }
  }

  /** close the map and show the Home screen (asks first if there are unsaved changes) */
  async goHome() {
    if (!this.doc) return;
    if (!(await this.guardUnsaved())) return;
    this.doc = null; this.selected = null; this.selection = null;
    this.view.setDoc(null);
    history.replaceState(null, "", location.pathname);
    await this.refreshCatalog().catch(() => {});
    this.changed("all"); this.renderPanel();
  }

  setDoc(doc: Doc) {
    this.doc = doc;
    this.selected = null; this.selection = null;
    doc.onChange = (what) => this.changed(what);
    this.view.setDoc(doc);
    if (!doc.c2 && this.view.flags.level === "c2") this.view.flags.level = "c1";
    history.replaceState(null, "", doc.isNew ? location.pathname : `?map=${doc.meta.number}`);
    this.changed("all");
  }

  /** after any change to the open map */
  changed(what: "tiles" | "meta" | "all") {
    // a new edit retires the last message ("Saved…", "Undid…"); undo/redo set theirs after this runs
    if (this.doc?.dirty) this.statusMsg = "";
    this.view.selected = this.selected;
    this.view.request();
    this.renderTop(); this.renderStatus(); this.renderOpts(); this.renderEmpty(); this.renderWarn(); this.renderHud();
    if (!this.quiet && (what !== "tiles" || this.tab === "collision")) this.renderPanel();
    this.scheduleCheck();
  }

  // ---- edits from panels ---------------------------------------------------------------------------
  edit(label: string, fn: (m: MapMeta, d: Doc) => void, mergeKey?: string, rerender = false) {
    if (!this.doc) return;
    this.quiet = !rerender;
    try { this.doc.edit(label, fn, mergeKey); } finally { this.quiet = false; }
  }

  // ---- objects -------------------------------------------------------------------------------------
  objArray(m: MapMeta, kind: ObjKind): any[] {
    switch (kind) {
      case "npc": return m.npcs; case "exit": return m.exits; case "sign": return m.signs; case "message": return m.messages;
      case "shop": return m.shops; case "pc": return m.pcs; case "casino": return m.casinos; case "override": return m.collisionOverrides;
      case "rock": return (m.rockSpots ??= []);
    }
  }
  objPos(m: MapMeta, r: ObjRef) { const o = this.objArray(m, r.kind)[r.i]; return r.kind === "rock" ? { x: o[0], y: o[1] } : { x: o.x, y: o.y }; }
  select(r: ObjRef | null, center = false) {
    this.selected = r; this.view.selected = r; this.view.request();
    if (r && this.tab !== "objects") this.setTab("objects"); else this.renderPanel();
    if (r && center && this.doc) { const p = this.objPos(this.doc.meta, r); this.view.centerOn(p.x, p.y); this.view.flash(p.x, p.y); }
  }
  deleteSelected() {
    const r = this.selected; if (!r || !this.doc) return;
    const name = OBJ_KINDS.find((k) => k.kind === r.kind)!.label;
    this.selected = null;
    this.edit(`Delete ${name}`, (m) => { this.objArray(m, r.kind).splice(r.i, 1); if (r.kind === "rock" && !m.rockSpots!.length) delete m.rockSpots; }, undefined, true);
  }
  duplicateSelected() {
    const r = this.selected, d = this.doc; if (!r || !d) return;
    const src = this.objArray(d.meta, r.kind)[r.i];
    const p = this.objPos(d.meta, r);
    // next free tile to the right (or below)
    let nx = p.x + 1, ny = p.y;
    if (nx >= d.meta.width) { nx = p.x; ny = Math.min(d.meta.height - 1, p.y + 1); }
    const copy = JSON.parse(JSON.stringify(src));
    if (r.kind === "rock") { copy[0] = nx; copy[1] = ny; } else { copy.x = nx; copy.y = ny; }
    let idx = 0;
    this.edit("Duplicate", (m) => { const a = this.objArray(m, r.kind); a.push(copy); idx = a.length - 1; }, undefined, true);
    this.select({ kind: r.kind, i: idx });
  }

  async placeObject(x: number, y: number) {
    const d = this.doc; if (!d) return;
    const kind = this.objKind;
    const here = objAt(d.meta, x, y).find((o) => o.kind === kind);
    if (here) { this.select(here); return; }
    let obj: any;
    switch (kind) {
      case "npc": obj = { ...newNpc(x, y, 0), npcType: LS.get("lastSprite", this.defaultSprite) }; break;
      case "exit": {
        const t = await this.chooseExitTarget(LS.get("lastExitTarget", ""), 0, 0, `New exit at ${x},${y}`);
        if (!t) return;
        LS.set("lastExitTarget", t.map);
        obj = { x, y, targetMap: t.map, tarX: t.x, tarY: t.y, conditions: [] }; break;
      }
      case "sign": obj = { x, y, messages: ["Write the sign's text here."], title: "", customFunction: null, conditions: [] }; break;
      case "message": obj = { x, y, message: "You can't go this way yet.", conditions: [] }; break;
      case "shop": case "pc": obj = { x, y, conditions: [] }; break;
      case "casino": obj = { x, y }; break;
      case "override": obj = { x, y, value: 0, conditions: [] }; break;
      case "rock": obj = [x, y]; break;
    }
    let idx = 0;
    this.edit(`Add ${OBJ_KINDS.find((k) => k.kind === kind)!.label}`, (m) => { const a = this.objArray(m, kind); a.push(obj); idx = a.length - 1; }, undefined, true);
    this.select({ kind, i: idx });
  }

  // ---- stamps --------------------------------------------------------------------------------------
  stampFrom(d: Doc, r: Rect, label: string): Stamp {
    const s: Stamp = { w: r.w, h: r.h, ground: [], over: [], coll: [], label };
    const lv = this.view.flags.level === "c2" && d.c2 && d === this.doc ? "c2" : "c1";
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) {
      s.ground.push(d.ground.getTile(x, y)); s.over.push(d.over.getTile(x, y)); s.coll.push(d.get(lv, x, y) as number);
    }
    return s;
  }
  setStamp(s: Stamp, switchTool = true) {
    this.stamp = s; this.brushRef = null;
    if (switchTool && !["brush", "rect", "fill"].includes(this.tool)) this.setTool("brush");
    this.renderOpts(); if (this.tab === "tiles") this.renderPanel();
  }
  get level(): LayerId { return this.view.flags.level === "c2" && this.doc?.c2 ? "c2" : "c1"; }
  private writeCell(x: number, y: number, k: number) {
    const d = this.doc!, s = this.stamp!;
    if (s.skip?.[k]) return; // the ground around a library piece stays as it is
    if (this.paint.g) d.set("g", x, y, s.ground[k]);
    if (this.paint.o) d.set("o", x, y, s.over[k]);
    if (this.paint.c && s.coll[k] >= 0) d.set(this.level, x, y, s.coll[k]);
  }
  private stampAt(x0: number, y0: number) {
    const s = this.stamp!;
    for (let j = 0; j < s.h; j++) for (let i = 0; i < s.w; i++) this.writeCell(x0 + i, y0 + j, j * s.w + i);
  }
  private patternFill(cells: Iterable<{ x: number; y: number }>, ox: number, oy: number) {
    const s = this.stamp!;
    for (const { x, y } of cells) {
      const i = (((x - ox) % s.w) + s.w) % s.w, j = (((y - oy) % s.h) + s.h) % s.h;
      this.writeCell(x, y, j * s.w + i);
    }
  }
  private cellsOf(r: Rect) { const out = []; for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) out.push({ x, y }); return out; }
  /** The connected area around (x,y) whose tiles look the same on the given layers. */
  private region(x: number, y: number, by: { g: boolean; o: boolean; c: LayerId | null }): { x: number; y: number }[] {
    const d = this.doc!, W = d.meta.width, H = d.meta.height;
    const cache = new Map<number, string>();
    const key = (x: number, y: number) => {
      const i = y * W + x; let k = cache.get(i);
      if (k === undefined) {
        k = `${by.g ? tileHash(d.ground.getTile(x, y)) : ""}|${by.o ? tileHash(d.over.getTile(x, y)) : ""}|${by.c ? d.get(by.c, x, y) : ""}`;
        cache.set(i, k);
      }
      return k;
    };
    const want = key(x, y), seen = new Uint8Array(W * H), out: { x: number; y: number }[] = [];
    const stack = [[x, y]];
    while (stack.length && out.length < 40000) {
      const [cx, cy] = stack.pop()!;
      if (cx < 0 || cy < 0 || cx >= W || cy >= H || seen[cy * W + cx]) continue;
      seen[cy * W + cx] = 1;
      if (key(cx, cy) !== want) continue;
      out.push({ x: cx, y: cy });
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
    return out;
  }
  private square(x: number, y: number) { const n = this.size, o = Math.floor((n - 1) / 2); return this.cellsOf({ x: x - o, y: y - o, w: n, h: n }); }

  // ---- canvas input --------------------------------------------------------------------------------
  private drag: null | { tool: Tool; start: { x: number; y: number }; last: { x: number; y: number }; painted: Set<string>; obj?: ObjRef; objStart?: { x: number; y: number }; moved?: boolean } = null;

  private bindCanvas(c: HTMLCanvasElement) {
    c.addEventListener("pointerdown", (e) => {
      if (!this.doc || e.button !== 0) return;
      c.setPointerCapture(e.pointerId);
      const t = this.view.tileAt(e.clientX, e.clientY);
      this.lastTile = { x: t.x, y: t.y };
      this.down(t.x, t.y, e);
    });
    c.addEventListener("pointermove", (e) => {
      if (!this.doc) return;
      const t = this.view.tileAt(e.clientX, e.clientY);
      const inside = t.x >= 0 && t.y >= 0 && t.x < this.doc.meta.width && t.y < this.doc.meta.height;
      const hv = inside ? { x: t.x, y: t.y } : null;
      if (hv?.x !== this.view.hover?.x || hv?.y !== this.view.hover?.y) { this.view.hover = hv; this.updateGhost(); this.renderHud(); this.view.request(); }
      if (this.drag && (t.x !== this.drag.last.x || t.y !== this.drag.last.y)) this.move(t.x, t.y, e);
    });
    c.addEventListener("pointerup", (e) => { if (this.drag) { const t = this.view.tileAt(e.clientX, e.clientY); this.up(t.x, t.y); } });
    c.addEventListener("pointercancel", () => { if (this.drag) this.up(this.drag.last.x, this.drag.last.y); });
    c.addEventListener("pointerleave", () => { this.view.hover = null; this.view.ghost = null; this.view.ghostCells = []; this.renderHud(); this.view.request(); });
    c.addEventListener("dblclick", (e) => {
      if (!this.doc || this.tool !== "select") return;
      const t = this.view.tileAt(e.clientX, e.clientY);
      const ex = objAt(this.doc.meta, t.x, t.y).find((o) => o.kind === "exit");
      if (ex) { const x = this.doc.meta.exits[ex.i]; const hd = this.headByName(x.targetMap); if (hd) this.openMap(hd.number, true, { x: x.tarX, y: x.tarY }); }
    });
  }

  private down(x: number, y: number, e: PointerEvent) {
    const d = this.doc!;
    const tool = e.altKey && ["brush", "rect", "fill"].includes(this.tool) ? "pick" : e.altKey && this.tool === "coll" ? "collpick" as Tool : this.tool;
    this.drag = { tool, start: { x, y }, last: { x, y }, painted: new Set() };
    switch (tool as string) {
      case "collpick": this.collValue = d.get(this.level, x, y) as number; LS.set("collValue", this.collValue); this.renderOpts(); if (this.tab === "collision") this.renderPanel(); this.drag = null; toast(`Collision: ${tileInfo(this.collValue).name}`); return;
      case "brush":
        if (!this.stamp) { toast("Pick some tiles first: Tiles tab (or Alt+click a tile on the map).", "info", 4000); this.drag = null; return; }
        if (!this.guardImages()) return;
        d.begin("Paint"); this.brushAt(x, y); break;
      case "erase": if ((this.paint.g || this.paint.o) && !this.guardImages()) return; d.begin("Erase"); this.eraseAt(x, y); break;
      case "coll":
        if (this.collMode === "pen") { d.begin(`Paint ${tileInfo(this.collValue).name}`); for (const c of this.square(x, y)) d.set(this.level, c.x, c.y, this.collValue); }
        else if (this.collMode === "fill") {
          d.begin(`Fill ${tileInfo(this.collValue).name}`);
          for (const c of this.region(x, y, { g: false, o: false, c: this.level })) d.set(this.level, c.x, c.y, this.collValue);
          d.commit(); this.drag = null;
        } else this.showRect(x, y);
        break;
      case "rect": if (!this.stamp) { toast("Pick some tiles first (Tiles tab).", "info"); this.drag = null; return; } this.showRect(x, y); break;
      case "pick": case "marquee": this.showRect(x, y); break;
      case "fill": {
        if (!this.stamp) { toast("Pick some tiles first (Tiles tab).", "info"); this.drag = null; return; }
        if (!this.guardImages()) return;
        const cells = this.region(x, y, { g: this.paint.g || !this.paint.c, o: this.paint.o, c: this.paint.c && !this.paint.g && !this.paint.o ? this.level : null });
        d.begin("Fill"); this.patternFill(cells, x, y); d.commit(); this.drag = null;
        if (cells.length >= 40000) toast("The area was very large; filled the first 40,000 tiles.", "info");
        break;
      }
      case "object": this.drag = null; void this.placeObject(x, y); break;
      case "select": {
        const here = objAt(d.meta, x, y);
        if (!here.length) { this.select(null); this.drag = null; this.renderHud(); return; }
        // clicking the same stack again cycles to the next object underneath
        const cur = here.findIndex((o) => this.selected && o.kind === this.selected.kind && o.i === this.selected.i);
        const pick = here[cur >= 0 ? (cur + 1) % here.length : 0];
        this.select({ kind: pick.kind, i: pick.i });
        this.drag.obj = { kind: pick.kind, i: pick.i }; this.drag.objStart = { x, y };
        break;
      }
      case "hand": this.drag = null; break;
    }
  }
  private move(x: number, y: number, _e: PointerEvent) {
    const dr = this.drag!, d = this.doc!;
    const prev = dr.last; dr.last = { x, y };
    switch (dr.tool) {
      case "brush": for (const p of line(prev, { x, y })) this.brushAt(p.x, p.y); break;
      case "erase": for (const p of line(prev, { x, y })) this.eraseAt(p.x, p.y); break;
      case "coll": if (this.collMode === "pen") { for (const p of line(prev, { x, y })) for (const c of this.square(p.x, p.y)) d.set(this.level, c.x, c.y, this.collValue); } else this.showRect(x, y); break;
      case "rect": case "pick": case "marquee": this.showRect(x, y); break;
      case "select":
        if (dr.obj) {
          // move live (no history yet); one undo step is recorded on release
          const W = d.meta.width, H = d.meta.height;
          const nx = Math.max(0, Math.min(W - 1, x)), ny = Math.max(0, Math.min(H - 1, y));
          const o = this.objArray(d.meta, dr.obj.kind)[dr.obj.i];
          if (dr.obj.kind === "rock") { o[0] = nx; o[1] = ny; } else { o.x = nx; o.y = ny; }
          dr.moved = true; this.view.request(); this.renderHud();
        }
        break;
    }
    this.view.request();
  }
  private up(x: number, y: number) {
    const dr = this.drag!, d = this.doc!;
    this.drag = null;
    const r = norm(dr.start, { x: Math.max(0, Math.min(d.meta.width - 1, x)), y: Math.max(0, Math.min(d.meta.height - 1, y)) });
    switch (dr.tool) {
      case "brush": case "erase": d.commit(); break;
      case "coll":
        if (this.collMode === "rect") { d.begin(`Box of ${tileInfo(this.collValue).name}`); for (const c of this.cellsOf(r)) d.set(this.level, c.x, c.y, this.collValue); }
        d.commit(); this.view.rect = null; break;
      case "rect": if (this.guardImages()) { d.begin("Rectangle"); this.patternFill(this.cellsOf(r), r.x, r.y); d.commit(); } this.view.rect = null; break;
      case "pick": this.view.rect = null; this.setStamp(this.stampFrom(d, r, `${d.meta.name} ${r.x},${r.y} (${r.w}×${r.h})`), false); if (this.tool === "pick") this.setTool("brush"); break;
      case "marquee": this.selection = r; this.view.rect = { ...r, color: "rgba(79,140,255,1)", dash: true }; this.renderHud(); break;
      case "select":
        if (dr.obj && dr.moved) {
          const o = this.objArray(d.meta, dr.obj.kind)[dr.obj.i];
          const to = dr.obj.kind === "rock" ? { x: o[0], y: o[1] } : { x: o.x, y: o.y };
          const from = dr.objStart!;
          // put it back, then move it inside an undoable edit
          if (dr.obj.kind === "rock") { o[0] = from.x; o[1] = from.y; } else { o.x = from.x; o.y = from.y; }
          if (to.x !== from.x || to.y !== from.y) this.edit("Move object", () => { if (dr.obj!.kind === "rock") { o[0] = to.x; o[1] = to.y; } else { o.x = to.x; o.y = to.y; } }, undefined, true);
        }
        break;
    }
    this.view.request();
  }
  private brushAt(x: number, y: number) {
    const s = this.stamp!, st = this.drag!.start;
    // multi-tile brushes step in whole brush-sized blocks from where the stroke began, so a pattern repeats seamlessly
    const bx = st.x + Math.floor((x - st.x) / s.w) * s.w, by = st.y + Math.floor((y - st.y) / s.h) * s.h;
    const k = `${bx},${by}`;
    if (this.drag!.painted.has(k)) return;
    this.drag!.painted.add(k);
    this.stampAt(bx, by);
    this.view.request();
  }
  private eraseAt(x: number, y: number) {
    const d = this.doc!;
    for (const c of this.square(x, y)) {
      if (this.paint.g) d.set("g", c.x, c.y, null);
      if (this.paint.o) d.set("o", c.x, c.y, null);
      if (this.paint.c) d.set(this.level, c.x, c.y, 0);
    }
  }
  private showRect(x: number, y: number) {
    const d = this.doc!, st = this.drag!.start;
    const r = norm(st, { x: Math.max(0, Math.min(d.meta.width - 1, x)), y: Math.max(0, Math.min(d.meta.height - 1, y)) });
    const color = this.drag!.tool === "pick" ? "rgba(62,207,142,1)" : this.drag!.tool === "coll" ? "rgba(255,181,71,1)" : "rgba(79,140,255,1)";
    this.view.rect = { ...r, color, dash: this.drag!.tool === "marquee" };
    this.renderHud();
  }
  guardImages(): boolean {
    if (this.doc?.canPaintImages !== false) return true;
    this.drag = null;
    toast("Some pictures of this map did not load, so painting is off (see the bar at the bottom).", "err", 5000);
    return false;
  }
  updateGhost() {
    const v = this.view, hv = v.hover;
    v.ghost = null; v.ghostCells = [];
    if (!hv || this.drag?.tool === "rect" || this.drag?.tool === "marquee" || this.drag?.tool === "pick") return;
    if ((this.tool === "brush" || this.tool === "rect" || this.tool === "fill") && this.stamp && this.tool === "brush") {
      v.ghost = { stamp: this.stamp, x: hv.x, y: hv.y, showCollision: false };
    } else if (this.tool === "coll" && this.collMode === "pen") {
      v.ghostCells = this.square(hv.x, hv.y).map((c) => ({ ...c, color: tileInfo(this.collValue).color.replace(/[\d.]+\)$/, "0.75)") }));
    } else if (this.tool === "erase") {
      v.ghostCells = this.square(hv.x, hv.y).map((c) => ({ ...c, color: "rgba(255,80,80,.25)" }));
    }
  }

  // ---- marquee clipboard ---------------------------------------------------------------------------
  copySelection(cut = false) {
    const d = this.doc, r = this.selection; if (!d || !r) return;
    this.setStamp(this.stampFrom(d, r, `${d.meta.name} ${r.x},${r.y} (${r.w}×${r.h})`), false);
    toast(cut ? "Cut. Use the Brush (B) or Ctrl+V to paste." : "Copied to the brush. Use the Brush (B) or Ctrl+V to paste.", "ok");
    if (cut) this.clearSelection("Cut");
  }
  clearSelection(label = "Clear area") {
    const d = this.doc, r = this.selection; if (!d || !r) return;
    if ((this.paint.g || this.paint.o) && !this.guardImages()) return;
    d.begin(label);
    for (const c of this.cellsOf(r)) { if (this.paint.g) d.set("g", c.x, c.y, null); if (this.paint.o) d.set("o", c.x, c.y, null); if (this.paint.c) d.set(this.level, c.x, c.y, 0); }
    d.commit();
  }

  // ---- keys ----------------------------------------------------------------------------------------
  private bindKeys() {
    const typing = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement || (t as HTMLElement)?.isContentEditable;
    document.addEventListener("keydown", (e) => {
      if (isModalOpen()) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && e.key.toLowerCase() === "s") { e.preventDefault(); void this.save(); return; }
      if (typing(e.target)) return;
      const k = e.key.toLowerCase();
      if (ctrl) {
        if (k === "z" && !e.shiftKey) { e.preventDefault(); this.undo(); }
        else if (k === "y" || (k === "z" && e.shiftKey)) { e.preventDefault(); this.redo(); }
        else if (k === "o") { e.preventDefault(); void this.openDialog(); }
        else if (k === "c") { if (this.selection) { e.preventDefault(); this.copySelection(); } }
        else if (k === "x") { if (this.selection) { e.preventDefault(); this.copySelection(true); } }
        else if (k === "v") { if (this.stamp) { e.preventDefault(); this.setTool("brush"); } }
        else if (k === "d") { if (this.selected) { e.preventDefault(); this.duplicateSelected(); } }
        return;
      }
      if (e.key === " ") { this.view.spaceDown = true; e.preventDefault(); return; }
      if (e.key === "Delete" || e.key === "Backspace") { if (this.selected) this.deleteSelected(); else if (this.selection) this.clearSelection(); e.preventDefault(); return; }
      if (e.key === "Escape") { this.selection = null; this.view.rect = null; this.select(null); return; }
      if (e.key === "[" || e.key === "]") { this.size = Math.max(1, Math.min(9, this.size + (e.key === "]" ? 1 : -1))); LS.set("size", this.size); this.renderOpts(); this.updateGhost(); this.view.request(); return; }
      if (e.key === "+" || e.key === "=") { this.view.zoomAt(1.25); return; }
      if (e.key === "-") { this.view.zoomAt(0.8); return; }
      if (e.key === "0") { this.view.fit(); return; }
      if (e.key === "1") { this.view.setZoom(1); return; }
      if (e.key === "2") { this.view.setZoom(GAME_ZOOM); return; } // the game's own size
      if (k === "l" && !e.shiftKey) { if (this.doc) void openLibrary(this); return; }
      if (k === "w" && !e.shiftKey) { this.toggleGameView(); return; }
      if (e.key === "?" || e.key === "F1") { e.preventDefault(); this.help(); return; }
      if (e.shiftKey) {
        const f = this.view.flags;
        if (k === "g") this.toggleFlag("grid"); else if (k === "c") this.toggleFlag("collision"); else if (k === "o") this.toggleFlag("objects"); else if (k === "v") this.toggleFlag("overhead");
        else if (k === "l" && this.doc?.c2) { f.level = f.level === "c1" ? "c2" : "c1"; this.renderOpts(); this.view.request(); }
        return;
      }
      if (k === "p") { void this.playTest(); return; }
      const t = TOOLS.find((t) => t.key.toLowerCase() === k);
      if (t) this.setTool(t.id);
    });
    document.addEventListener("keyup", (e) => { if (e.key === " ") this.view.spaceDown = false; });
  }
  undo() { if (this.doc?.canUndo) { const l = this.doc.undoLabel; this.doc.undo(); this.fixSelected(); this.status(`Undid: ${l}`); } }
  redo() { if (this.doc?.canRedo) { const l = this.doc.redoLabel; this.doc.redo(); this.fixSelected(); this.status(`Redid: ${l}`); } }
  private fixSelected() { if (this.selected && this.doc && !this.objArray(this.doc.meta, this.selected.kind)[this.selected.i]) this.select(null); this.renderPanel(); }

  setTool(t: Tool) {
    this.tool = t; LS.set("tool", t);
    if (t !== "marquee") { this.selection = null; this.view.rect = null; }
    this.view.canvas.style.cursor = t === "hand" ? "grab" : t === "select" ? "default" : "crosshair";
    this.renderTools(); this.renderOpts(); this.updateGhost(); this.view.request(); this.renderStatus();
    if (t === "coll" && this.tab !== "collision") this.setTab("collision");
    if (t === "object" && this.tab !== "objects") this.setTab("objects");
    if (t === "coll" && !this.view.flags.collision) this.toggleFlag("collision");
  }
  setTab(t: Tab) { this.tab = t; LS.set("tab", t); this.renderTabs(); this.renderPanel(); }
  /** Game view: the map exactly as the game draws it, at the game's size. Again: back to editing. */
  toggleGameView() {
    const f = this.view.flags;
    f.game = !f.game;
    if (f.game) this.view.setZoom(GAME_ZOOM);
    LS.set("flags", f); this.view.request(); this.renderTop();
    this.status(f.game ? "Game view: the map as the game shows it (W again to go back)." : "Editing view.");
  }
  toggleFlag(f: "grid" | "collision" | "objects" | "overhead" | "ground") {
    if (this.view.flags.game) this.view.flags.game = false; // any overlay switch ends Game view
    (this.view.flags as any)[f] = !(this.view.flags as any)[f];
    LS.set("flags", this.view.flags); this.view.request(); this.renderTop();
  }

  // ---- rendering of the chrome --------------------------------------------------------------------
  renderTop() {
    const d = this.doc, f = this.view.flags;
    const tog = (key: "grid" | "collision" | "objects" | "overhead", icon: string, label: string, kb: string) =>
      h("button", { class: "tb" + (f[key] ? " on" : ""), title: `${label} (Shift+${kb})`, on: { click: () => this.toggleFlag(key) } }, icon, h("span", {}, label));
    put(clear(this.el.top), 
      h("div", { class: "logo", title: "Home: all your maps", on: { click: () => void this.goHome() } }, "🗺️", h("span", {}, h("b", {}, "PokePlay"), " Map Maker")),
      h("div", { class: "sep" }),
      h("button", { class: "tb", title: "New map", on: { click: () => this.newDialog() } }, "＋ New"),
      h("button", { class: "tb", title: "Open a map (Ctrl+O)", on: { click: () => this.openDialog() } }, "📂 Open"),
      h("button", { class: "tb primary", disabled: !d || !d.dirty, title: "Save (Ctrl+S)", on: { click: () => this.save() } }, "💾 Save"),
      h("button", { class: "tb", title: "Put your maps in the live game (test site first, live only if every check passes)", on: { click: () => void publishDialog(this) } }, "🚀 Publish"),
      d ? h("div", { class: "title", title: "Map properties", on: { click: () => this.setTab("map") } },
        d.dirty ? h("span", { class: "dot", title: "Unsaved changes" }) : null,
        h("span", { class: "nm" }, d.meta.name || "(no name)"),
        h("span", { class: "num" }, d.isNew ? "new" : `#${d.meta.number}`)) : null,
      h("div", { class: "sep" }),
      h("button", { class: "tb", disabled: !d?.canUndo, title: `Undo ${d?.undoLabel ?? ""} (Ctrl+Z)`, on: { click: () => this.undo() } }, "↶"),
      h("button", { class: "tb", disabled: !d?.canRedo, title: `Redo ${d?.redoLabel ?? ""} (Ctrl+Y)`, on: { click: () => this.redo() } }, "↷"),
      h("div", { class: "sep" }),
      h("button", { class: "tb", title: "Zoom out (-)", on: { click: () => this.view.zoomAt(0.8) } }, "−"),
      h("span", { class: "zoom", id: "zoomlbl", title: "Click: fit the map (0)", on: { click: () => this.view.fit() } }, "100%"),
      h("button", { class: "tb", title: "The game's own size (2)", on: { click: () => this.view.setZoom(GAME_ZOOM) } }, "Game size"),
      h("button", { class: "tb", title: "Zoom in (+)", on: { click: () => this.view.zoomAt(1.25) } }, "+"),
      h("div", { class: "sep" }),
      h("button", { class: "tb game" + (f.game ? " on" : ""), disabled: !d, title: "Game view: see the map exactly as the game shows it, at game size (W)", on: { click: () => this.toggleGameView() } }, "👁️", h("span", {}, "Game view")),
      h("div", { class: "sep" }),
      tog("grid", "#", "Grid", "G"), tog("collision", "🧱", "Collision", "C"), tog("objects", "📍", "Objects", "O"), tog("overhead", "🏠", "Roofs", "V"),
      h("div", { class: "grow" }),
      h("button", { class: "tb play", disabled: !d, title: "Save and walk around this map in the game (P)", on: { click: () => this.playTest() } }, "▶ Play test"),
      h("button", { class: "tb", title: "Help and shortcuts (?)", on: { click: () => this.help() } }, "❓"),
    );
    this.updateZoomLabel();
  }
  updateZoomLabel() { const z = document.getElementById("zoomlbl"); if (z) z.textContent = `${Math.round(this.view.s * 100)}%`; }

  renderTools() {
    const lay = (k: "g" | "o" | "c", icon: string, label: string, hint: string) =>
      h("button", { class: "lay" + (this.paint[k] ? " on" : ""), title: hint, on: { click: () => { this.paint[k] = !this.paint[k]; LS.set("paint", this.paint); this.renderTools(); this.renderOpts(); } } },
        h("span", { class: "ic" }, icon), label);
    clear(this.el.tools).append(
      ...TOOLS.map((t) => h("button", { class: "tool" + (this.tool === t.id ? " on" : ""), title: `${t.name} (${t.key})\n${t.help}`, on: { click: () => this.setTool(t.id) } }, t.icon, h("span", { class: "k" }, t.key))),
      h("div", { class: "gap" }),
      h("div", { class: "tools-label" }, "Paint"),
      lay("g", "🟩", "Ground", "Brush, rectangle, fill and eraser change the GROUND picture"),
      lay("o", "🏠", "Roofs", "…and the OVERHEAD picture (roofs, treetops: drawn above the player)"),
      lay("c", "🧱", "Collision", "…and the COLLISION (walls, water, grass…) carried by the brush"),
    );
  }

  renderOpts() {
    const o = this.el.opts; clear(o);
    const d = this.doc;
    o.style.display = d ? "" : "none";
    if (!d) return;
    const seg = (vals: [string, string][], cur: string, set: (v: string) => void) =>
      h("span", { class: "seg" }, vals.map(([v, l]) => h("button", { class: v === cur ? "on" : "", on: { click: () => set(v) } }, l)));
    const sizeSeg = () => seg([["1", "1"], ["2", "2"], ["3", "3"], ["5", "5"]], String(this.size), (v) => { this.size = Number(v); LS.set("size", this.size); this.renderOpts(); });
    const t = TOOLS.find((x) => x.id === this.tool)!;
    o.append(h("span", { class: "lbl" }, `${t.icon} ${t.name}`));
    if (["brush", "rect", "fill"].includes(this.tool)) {
      if (this.stamp) o.append(h("span", { class: "lbl" }, "·"), (() => { const c = stampPreview(this.stamp!); const im = h("img", { class: "stampmini", src: c.toDataURL(), title: this.stamp!.label }); return im; })(), h("span", { class: "lbl" }, `${this.stamp.w}×${this.stamp.h}`));
      else o.append(h("span", { class: "lbl" }, "· no brush yet:"), h("button", { class: "btn small primary", on: { click: () => void openLibrary(this) } }, "📚 Open the Tile library (L)"));
      const what = [this.paint.g && "ground", this.paint.o && "roofs", this.paint.c && "collision"].filter(Boolean).join(" + ") || "nothing (switch layers on, left)";
      o.append(h("span", { class: "lbl" }, `· paints ${what}`));
    }
    if (this.tool === "coll") {
      const i = tileInfo(this.collValue);
      o.append(h("span", { class: "swatch", style: `background:${i.color === "rgba(0,0,0,0)" ? "#2a2d36" : i.color}` }), h("span", { class: "lbl" }, i.name),
        seg([["pen", "✏️ Pen"], ["rect", "⬛ Box"], ["fill", "🪣 Fill"]], this.collMode, (v) => { this.collMode = v as any; LS.set("collMode", v); this.renderOpts(); this.updateGhost(); }));
      if (this.collMode === "pen") o.append(h("span", { class: "lbl" }, "size"), sizeSeg());
      o.append(h("span", { class: "lbl" }, "Alt+click: pick"));
    }
    if (this.tool === "erase") o.append(h("span", { class: "lbl" }, "size"), sizeSeg());
    if (this.tool === "object") { const k = OBJ_KINDS.find((x) => x.kind === this.objKind)!; o.append(h("span", { class: "lbl" }, `· click to place: ${k.icon} ${k.label}`)); }
    if (this.tool === "marquee" && this.selection) o.append(h("span", { class: "lbl" }, `· ${this.selection.w}×${this.selection.h}`),
      h("button", { class: "btn small", on: { click: () => this.copySelection() } }, "Copy"), h("button", { class: "btn small", on: { click: () => this.copySelection(true) } }, "Cut"), h("button", { class: "btn small", on: { click: () => this.clearSelection() } }, "Clear"));
    if (d.c2) o.append(h("span", { class: "lbl" }, "· level"), seg([["c1", "1"], ["c2", "2"]], this.view.flags.level, (v) => { this.view.flags.level = v as any; this.renderOpts(); this.view.request(); if (this.tab === "collision") this.renderPanel(); }));
  }

  renderTabs() {
    const errs = this.problems.filter((p) => p.level === "error").length, warns = this.problems.filter((p) => p.level === "warn").length;
    clear(this.el.tabs).append(...TABS.map((t) => h("button", { class: this.tab === t.id ? "on" : "", title: t.help, on: { click: () => this.setTab(t.id) } }, t.label,
      t.id === "check" && (errs || warns) ? h("span", { class: `badge ${errs ? "err" : "warn"}` }, String(errs || warns)) : null)));
  }
  private panelKey = "";
  renderPanel() {
    // a redraw of the same view (an edit in the inspector) keeps the scroll position;
    // another tab or another selected object starts at the top
    const p = this.el.panel, key = `${this.tab}|${this.doc?.meta.number}|${JSON.stringify(this.selected ?? null)}`;
    const keep = key === this.panelKey ? p.scrollTop : 0;
    this.panelKey = key;
    renderPanel(this, p);
    p.scrollTop = keep;
  }

  renderEmpty() {
    const e = this.el.empty;
    e.style.display = this.doc ? "none" : "flex";
    if (this.doc) return;
    clear(e);
    if (location.search) history.replaceState(null, "", location.pathname);
    // only maps that still exist (a deleted map drops out of the list)
    const recent = LS.get<number[]>("recent", []).map((n) => this.head(n)).filter(Boolean) as MapHead[];
    LS.set("recent", recent.map((m) => m.number));
    const last = this.head(LS.get<number>("lastMap", NaN));
    const mine = this.catalog.maps.filter((m) => m.number >= CUSTOM_FROM).sort((a, b) => a.number - b.number);
    const card = (m: MapHead) => h("button", { class: "mapcard", title: `Open "${m.name}"`, on: { click: () => this.openMap(m.number) } },
      h("b", {}, m.name), h("span", {}, `#${m.number} · ${m.width}×${m.height} · ${m.region ?? ""}`));
    put(e, h("div", { class: "home" },
      h("h1", {}, "🗺️ PokePlay Map Maker"),
      h("p", { class: "lead" }, "Make your own maps for the game, or change the existing ones."),
      last ? h("button", { class: "btn primary big", on: { click: () => this.openMap(last.number) } }, `▶ Continue: ${last.name}`) : null,
      h("div", { class: "row" },
        h("button", { class: last ? "btn" : "btn primary", on: { click: () => this.newDialog() } }, "＋ New map"),
        h("button", { class: "btn", on: { click: () => this.openDialog() } }, "📂 Open any map"),
        h("button", { class: "btn", on: { click: () => this.help() } }, "❓ How it works")),
      h("section", {}, h("h2", {}, `My maps (${mine.length})`),
        mine.length ? h("div", { class: "cards" }, mine.map(card))
          : h("p", { class: "note" }, "You have not made a map yet. Press “＋ New map” to start one: empty, or as a copy of a map from the game.")),
      recent.filter((m) => m.number < CUSTOM_FROM).length ? h("section", {}, h("h2", {}, "Game maps you opened lately"),
        h("div", { class: "cards" }, recent.filter((m) => m.number < CUSTOM_FROM).slice(0, 6).map(card))) : null,
      h("p", { class: "note foot" }, "Saving writes into this PC's copy of the game, and every earlier version is kept (Map tab → History). Nothing reaches the live game until it is published.")));
  }
  renderWarn() {
    const w = this.el.warn, d = this.doc;
    if (!d || d.canPaintImages) { w.style.display = "none"; return; }
    w.style.display = "flex";
    clear(w).append(h("span", {}, `⚠ ${d.missingImages.length} picture piece${d.missingImages.length > 1 ? "s" : ""} of this map could not be loaded (${d.missingImages.slice(0, 4).join(", ")}). Painting is off so a save cannot blank them.`),
      h("button", { class: "btn small", on: { click: async () => { if (await confirmBox("Start them empty?", "Those pieces will be treated as empty (transparent) and saved that way if you change the pictures. Only do this if they really are missing in the game too.", "Treat as empty")) d.acceptMissing(); } } }, "Treat as empty"));
  }
  renderHud() {
    const d = this.doc, hv = this.view.hover, hud = this.el.hud;
    if (!d) { hud.style.display = "none"; return; }
    hud.style.display = "";
    const r = this.view.rect;
    const parts: (string | HTMLElement)[] = [];
    if (hv) {
      parts.push(h("b", {}, `${hv.x}, ${hv.y}`), "  ·  ", tileInfo(this.view.collAt(hv.x, hv.y)).name);
      const os = objAt(d.meta, hv.x, hv.y);
      if (os.length) parts.push("  ·  ", os.map((o) => this.objLabel(o)).join(", "));
    } else parts.push(`${d.meta.width} × ${d.meta.height} tiles`);
    if (r) parts.push("  ·  ", h("b", {}, `${r.w}×${r.h}`));
    clear(hud).append(...parts);
  }
  objLabel(o: ObjRef): string {
    const m = this.doc!.meta;
    switch (o.kind) {
      case "npc": { const n = m.npcs[o.i]; return `${n.isGymLeader ? "Gym leader" : n.isTrainer ? "Trainer" : "NPC"} ${n.name || n.npcType}`; }
      case "exit": return `Exit → ${m.exits[o.i].targetMap}`;
      case "sign": return `Sign${m.signs[o.i].title ? ` "${m.signs[o.i].title}"` : ""}`;
      default: return OBJ_KINDS.find((k) => k.kind === o.kind)!.label;
    }
  }
  private statusMsg = "";
  status(s: string) { this.statusMsg = s; this.renderStatus(); }
  renderStatus() {
    const d = this.doc;
    const t = TOOLS.find((x) => x.id === this.tool)!;
    put(clear(this.el.status), 
      d ? h("span", {}, `${d.meta.name} · ${d.meta.width}×${d.meta.height} · ${d.meta.region}`) : h("span", {}, "No map open"),
      d ? h("span", { class: d.dirty ? "" : "ok" }, d.dirty ? "● unsaved changes" : d.isNew ? "" : "✓ saved") : null,
      h("span", {}, this.statusMsg),
      h("span", { class: "grow" }),
      h("span", {}, t.help),
    );
  }

  // ---- problems ------------------------------------------------------------------------------------
  private checkTimer = 0;
  scheduleCheck() { clearTimeout(this.checkTimer); this.checkTimer = window.setTimeout(() => void this.runCheck(), 700); }
  async runCheck() {
    const d = this.doc; if (!d) { this.problems = []; this.renderTabs(); return; }
    const names = new Map(this.catalog.maps.map((m) => [m.name, m.number] as [string, number]));
    if (!d.isNew && d.savedName !== d.meta.name) names.delete(d.savedName);
    const wanted = new Set([...d.meta.exits.map((e) => e.targetMap), d.meta.diveMap?.mapName].filter(Boolean) as string[]);
    await Promise.all([...wanted].map((n) => this.target(n)));
    const targets = new Map<string, TargetInfo>();
    for (const n of wanted) { const t = this.targetCache.get(n); if (t) targets.set(n, t); }
    const linkedFrom = this.catalog.maps.filter((m) => m.number !== d.meta.number && (m.exits ?? []).includes(d.meta.name)).map((m) => m.name);
    const holes = d.canPaintImages && (d.isNew || d.texDirty || d.meta.number >= CUSTOM_FROM) ? d.ground.holes().length : 0;
    this.problems = checkMap({
      meta: d.meta, c1: d.c1, c2: d.c2, enc: d.enc, names, targets, linkedFrom,
      npcSprites: new Set(this.catalog.npcSprites), holes, isCustom: d.meta.number >= CUSTOM_FROM,
    });
    this.renderTabs();
    if (this.tab === "check" && !this.quiet) this.renderPanel();
  }
  /** size + collision of another map (loaded once) */
  async target(name: string): Promise<TargetInfo | null> {
    if (this.targetCache.has(name)) return this.targetCache.get(name)!;
    const hd = this.headByName(name); if (!hd) return null;
    try {
      const raw = await api.mapJson(hd.number);
      const c = raw.collision1 as number[][];
      const t: TargetInfo = { width: raw.width, height: raw.height, at: (x, y) => c[y]?.[x] ?? 1 };
      this.targetCache.set(name, t); return t;
    } catch { return null; }
  }

  // ---- dialogs -------------------------------------------------------------------------------------
  mapRow = (m: MapHead) => h("div", {}, h("span", {}, m.name), m.custom ? h("span", { class: "tag custom" }, "custom") : null,
    h("span", { class: "tag reg" }, m.region ?? "?"), h("span", { class: "meta" }, `#${m.number} · ${m.width}×${m.height}`));
  mapText = (m: MapHead) => `${m.name} #${m.number} ${m.number} ${m.region} ${m.custom ? "custom" : ""} ${m.isIndoors ? "indoors inside house" : ""} ${m.isCave ? "cave" : ""}`;

  async openDialog() {
    if (!(await this.guardUnsaved())) return;
    await this.refreshCatalog();
    const pick = await browseMaps(this.catalog.maps, { title: "Open a map", ok: "Open map", hint: "Double-click or Enter opens" });
    if (pick) await this.openMap(pick.number, false);
  }
  addRecent(n: number) { LS.set("recent", [n, ...LS.get<number[]>("recent", []).filter((x) => x !== n)].slice(0, 8)); }

  nextNumber() { let n = CUSTOM_FROM; const used = new Set(this.catalog.maps.map((m) => m.number)); while (used.has(n)) n++; return n; }

  async newDialog() {
    if (!(await this.guardUnsaved())) return;
    await this.refreshCatalog();
    const st = { name: "", number: this.nextNumber(), w: 40, h: 30, region: "Kanto", from: "blank" as "blank" | "copy", copyOf: this.doc && !this.doc.isNew ? this.doc.meta.number : 1, fillBrush: !!this.stamp, indoors: false };
    const copyLabel = h("span", {}, this.head(st.copyOf)?.name ?? "");
    const body = h("div", {},
      field("Name", textIn("", (v) => (st.name = v), { placeholder: "e.g. Route 30, Mystery Cave B1F" }), "Must be unique: exits find maps by their name."),
      h("div", { class: "row2" }, field("Map number", numIn(st.number, (v) => (st.number = v), { min: CUSTOM_FROM }), `Custom maps use ${CUSTOM_FROM} and up.`), field("Region", select(REGIONS, st.region, (v) => (st.region = v)))),
      h("div", { class: "choice" },
        h("label", {}, h("input", { type: "radio", name: "from", checked: true, on: { change: () => (st.from = "blank") } }),
          h("div", {}, h("b", {}, "Empty map"), h("small", {}, "Start from nothing and paint it with tiles from any map."),
            h("div", { class: "row2", style: "margin-top:6px" }, field("Width (tiles)", numIn(st.w, (v) => (st.w = v), { min: 5, max: 512 })), field("Height (tiles)", numIn(st.h, (v) => (st.h = v), { min: 5, max: 512 }))),
            this.stamp ? h("label", { class: "check" }, h("input", { type: "checkbox", checked: st.fillBrush, on: { change: (e: Event) => (st.fillBrush = (e.target as HTMLInputElement).checked) } }), h("span", {}, "Cover the ground with the current brush")) : null,
            h("label", { class: "check" }, h("input", { type: "checkbox", on: { change: (e: Event) => (st.indoors = (e.target as HTMLInputElement).checked) } }), h("span", {}, "Indoors (houses, Pokémon Centers…)")))),
        h("label", {}, h("input", { type: "radio", name: "from", on: { change: () => (st.from = "copy") } }),
          h("div", {}, h("b", {}, "Copy of an existing map"), h("small", {}, "Everything is copied: pictures, collision, NPCs, exits, wild Pokémon. Change what you like."),
            h("div", { style: "margin-top:6px;display:flex;gap:8px;align-items:center" }, copyLabel,
              h("button", { class: "btn small", on: { click: async (e: Event) => { e.preventDefault(); const m = await this.chooseMap("Copy which map?"); if (m) { st.copyOf = m.number; copyLabel.textContent = m.name; } } } }, "Choose…"))))));
    for (;;) {
      const v = await modal("New map", body, [{ label: "Cancel", value: "no" }, { label: "Create", value: "ok", kind: "primary" }]);
      if (v !== "ok") return;
      const name = st.name.trim();
      const err = !name ? "Give the map a name." : this.headByName(name) ? `A map called "${name}" already exists.` : this.head(st.number) ? `Map number ${st.number} is taken.` : st.number < 0 ? "Bad number." : st.from === "blank" && (st.w < 1 || st.h < 1 || st.w > 512 || st.h > 512) ? "Size must be 1-512 tiles." : "";
      if (err) { toast(err, "err"); continue; }
      let doc: Doc;
      if (st.from === "copy") {
        this.el.loading.classList.add("show");
        try { doc = (await Doc.load(st.copyOf)).duplicateAs(st.number, name); }
        catch (e) { toast(String(e), "err"); return; } finally { this.el.loading.classList.remove("show"); }
        if (!doc.canPaintImages) { toast("Some pictures of that map are missing; the copy has empty pieces there.", "info", 5000); doc.acceptMissing(); }
      } else {
        doc = Doc.blank(st.number, name, st.w, st.h, 0);
        doc.meta.region = st.region; doc.meta.isIndoors = st.indoors;
        if (st.fillBrush && this.stamp) { this.doc = doc; this.patternFillAll(doc); }
        doc.meta.region = st.region;
      }
      doc.meta.region = st.region;
      this.setDoc(doc);
      toast(`"${name}" created. It is saved to disk the first time you press Save.`, "ok", 4500);
      return;
    }
  }
  private patternFillAll(doc: Doc) {
    const s = this.stamp!;
    doc.begin("Fill");
    for (let y = 0; y < doc.meta.height; y++) for (let x = 0; x < doc.meta.width; x++) {
      const k = (y % s.h) * s.w + (x % s.w);
      doc.set("g", x, y, s.ground[k]); doc.set("o", x, y, s.over[k]);
      if (s.coll[k] >= 0) doc.set("c1", x, y, s.coll[k]);
    }
    doc.commit();
  }

  async chooseMap(title: string, initial = ""): Promise<MapHead | null> {
    void initial;
    return browseMaps(this.catalog.maps, { title, ok: "Choose" });
  }

  /** Choose a map and a tile on it (exit targets, the Dive target). */
  async chooseExitTarget(initialMap: string, x: number, y: number, title = "Where does this exit lead?"): Promise<{ map: string; x: number; y: number } | null> {
    await this.refreshCatalog().catch(() => {});
    const self = this.doc;
    const st = { map: initialMap, x, y };
    const canvas = h("canvas", {});
    const box = h("div", { class: "minimap" }, canvas);
    const where = h("div", { class: "note" }, "");
    let view: MapView | null = null;
    const showTile = () => {
      where.textContent = st.map ? `${st.map} — the player arrives at tile ${st.x}, ${st.y}. Click the map to change it.` : "Choose a map on the left.";
      if (view) { view.rect = { x: st.x, y: st.y, w: 1, h: 1, color: "rgba(62,207,142,1)" }; view.request(); }
    };
    const load = async (name: string) => {
      st.map = name; showTile();
      const hd = this.headByName(name);
      let d: Doc | null = null;
      if (self && name === self.meta.name) d = self;
      else if (hd) { where.textContent = "Loading…"; try { d = await Doc.load(hd.number); } catch { d = null; } }
      if (!view) {
        view = new MapView(canvas);
        view.flags = { ...view.flags, grid: true, collision: true, objects: true };
        canvas.addEventListener("pointerdown", (e) => { if (e.button !== 0 || !view?.doc) return; const t = view.tileAt(e.clientX, e.clientY); if (t.x < 0 || t.y < 0 || t.x >= view.doc.meta.width || t.y >= view.doc.meta.height) return; st.x = t.x; st.y = t.y; showTile(); });
        canvas.addEventListener("pointermove", (e) => { if (!view?.doc) return; const t = view.tileAt(e.clientX, e.clientY); view.hover = t.x >= 0 && t.y >= 0 && t.x < view.doc.meta.width && t.y < view.doc.meta.height ? t : null; view.request(); });
      }
      view.setDoc(d);
      if (d) {
        if (st.x >= d.meta.width || st.y >= d.meta.height || (st.x === 0 && st.y === 0)) { const s = spawnNear(d, Math.floor(d.meta.width / 2), Math.floor(d.meta.height / 2)); st.x = s.x; st.y = s.y; }
        view.setZoom(1); view.centerOn(st.x, st.y);
      }
      showTile();
    };
    const list = pickList(this.catalog.maps, this.mapRow, this.mapText, (m) => void load(m.name), { initial: initialMap, height: 380 });
    const body = h("div", { style: "display:grid;grid-template-columns:300px 1fr;gap:12px" }, list.el, h("div", {}, box, where));
    const v = await modal(title, body, [{ label: "Cancel", value: "no" }, { label: "Use this tile", value: "ok", kind: "primary" }], {
      wide: true, onOpen: (root) => { (root as HTMLElement).style.width = "min(1100px, calc(100vw - 40px))"; if (initialMap) void load(initialMap); },
    });
    if (v !== "ok" || !st.map) return null;
    return st;
  }

  // ---- save / play ---------------------------------------------------------------------------------
  private saving = false;
  async save(): Promise<boolean> {
    const d = this.doc; if (!d || this.saving) return false;
    if (!d.dirty && !d.isNew) { toast("Nothing to save.", "info", 1500); return true; }
    await this.runCheck();
    const errs = this.problems.filter((p) => p.level === "error");
    if (errs.some((p) => /already called|no name/.test(p.text))) { toast(errs[0].text, "err", 6000); this.setTab("check"); return false; }
    let updateLinks = false;
    if (!d.isNew && d.savedName !== d.meta.name) {
      const links = this.catalog.maps.filter((m) => (m.exits ?? []).includes(d.savedName) || m.dive === d.savedName);
      const box = h("label", { class: "check" }, h("input", { type: "checkbox", checked: true }), h("span", {}, `Also update the ${links.length} map${links.length === 1 ? "" : "s"} whose exits lead here`));
      const body = h("div", {}, h("p", {}, `You renamed "${d.savedName}" to "${d.meta.name}".`), links.length ? box : null,
        d.meta.number < CUSTOM_FROM ? h("p", { class: "note warn" }, "This is one of the game's original maps. Some game code looks maps up by name (music, wild-Pokémon rules, region locks, ferries), so renaming an original can break those. Renaming custom maps is safe.") : null);
      const v = await modal("Rename map", body, [{ label: "Cancel", value: "no" }, { label: "Rename and save", value: "ok", kind: "primary" }]);
      if (v !== "ok") return false;
      updateLinks = !!links.length && (box.querySelector("input") as HTMLInputElement).checked;
    }
    this.saving = true;
    this.status("Saving…");
    try {
      const wasNew = d.isNew;
      const res = await d.save({ updateLinks });
      await this.refreshCatalog();
      this.addRecent(d.meta.number); LS.set("lastMap", d.meta.number);
      history.replaceState(null, "", `?map=${d.meta.number}`);
      this.status(`Saved ${new Date().toLocaleTimeString()}${res.backup ? " · previous version backed up" : ""}`);
      toast(wasNew ? `Saved "${d.meta.name}" as map #${d.meta.number}.` : `Saved "${d.meta.name}".${res.linksUpdated.length ? ` Updated exits in ${res.linksUpdated.length} other map(s).` : ""}`, "ok");
      this.changed("all");
      return true;
    } catch (e) {
      const err = e as Error & { conflict?: boolean };
      toast(`Not saved: ${err.message}`, "err", 8000);
      this.status("Save failed");
      return false;
    } finally { this.saving = false; }
  }

  async playTest() {
    const d = this.doc; if (!d) return;
    if (d.dirty || d.isNew) {
      const v = await modal("Play test", "The game reads the saved map, so it has to be saved first.", [{ label: "Cancel", value: "no" }, { label: "Save and play", value: "ok", kind: "primary" }]);
      if (v !== "ok" || !(await this.save())) return;
    }
    const want = this.selected ? this.objPos(d.meta, this.selected) : this.lastTile ?? { x: Math.floor(d.meta.width / 2), y: Math.floor(d.meta.height / 2) };
    const p = spawnNear(d, want.x, want.y);
    const url = `/?testwallet=mapmaker&map=${d.meta.number}&x=${p.x}&y=${p.y}`;
    window.open(url, "pokeplay-playtest");
    toast(`Opening the game at ${p.x},${p.y}. It needs the game server running (npm run dev:server).`, "info", 6000);
  }

  help() {
    const k = (s: string) => h("kbd", {}, s);
    const body = h("div", { class: "help" },
      h("p", {}, "Maps are made of three things: a ", h("b", {}, "picture"), " (ground, plus roofs and treetops drawn above the player), the ", h("b", {}, "collision"), " (which tiles are walls, water, tall grass, ledges…), and ", h("b", {}, "objects"), " (people, exits, signs, PCs…)."),
      h("h3", {}, "Making a map"),
      h("ul", {},
        h("li", {}, h("b", {}, "Tile library (L):"), " whole trees, houses, fences, water, tall grass… from a whole region or one map, shown as the game draws them. Click one, then click your map. The brush carries the picture AND the collision, so a tree is already solid and grass already has wild Pokémon; the ground around a piece is left as it is. Grab from the map takes any box of a map at game size."),
        h("li", {}, h("b", {}, "Game view (W):"), " see your map exactly as the game shows it, at the game's size, with no grid or markers."),
        h("li", {}, h("b", {}, "Paint"), " with the Brush (B), fill boxes with Rectangle (R), or flood-fill with Fill (G). The Paint switches on the left choose which parts are written: ground, roofs, collision."),
        h("li", {}, h("b", {}, "Collision tab:"), " fix walls and walkways by hand with the Collision tool (C). Toggle the overlay with Shift+C."),
        h("li", {}, h("b", {}, "Objects tab:"), " place people, exits (doors, map edges), signs, Mart counters, PCs… Click one to edit it. Exits and NPCs can have conditions (badges, items…)."),
        h("li", {}, h("b", {}, "Wild tab:"), " which Pokémon appear in this map's grass, water and fishing spots."),
        h("li", {}, h("b", {}, "Check tab:"), " lists mistakes (an exit to nowhere, grass without Pokémon, a map nobody can reach…). Click one to jump there."),
        h("li", {}, h("b", {}, "Connect it:"), " open a map next to yours and place an exit that leads to your map, and one back."),
        h("li", {}, h("b", {}, "Play test (P)"), " saves and opens the game on this map (the game server must be running: ", h("code", {}, "npm run dev:server"), ").")),
      h("h3", {}, "Shortcuts"),
      h("table", {},
        // keys in [brackets] are drawn as keys, the rest is plain text
        ...[["[V] [B] [R] [G] [E] [I] [M] [C] [O] [H]", "tools (see the left bar)"], ["[Alt]+click", "copy the tile under the cursor (brush) / its collision (collision tool)"], ["[[] []]", "smaller / bigger pen"],
          ["Wheel, [+] [-] [0] [1] [2]", "zoom, fit, 100%, game size"], ["[L]", "tile library"], ["[W]", "game view on/off"], ["Right or middle drag, [Space]+drag", "pan"], ["[Ctrl+Z] / [Ctrl+Y]", "undo / redo"], ["[Ctrl+S]", "save"], ["[Ctrl+O]", "open"],
          ["[Ctrl+C] [Ctrl+X] [Ctrl+V] [Delete]", "copy / cut / paste / clear the selected area"], ["[Delete] [Ctrl+D]", "delete / duplicate the selected object"], ["Double-click an exit", "go to the map it leads to"],
          ["[Shift] + [G] [C] [O] [V]", "grid, collision, objects, roofs on/off"], ["[Shift+L]", "switch collision level (multi-level maps)"], ["[P]", "play test"], ["[Esc]", "deselect"]]
          .map(([a, b]) => h("tr", {}, h("td", {}, ...a.split(/(\[[^\]]*\]+)/).filter(Boolean).map((x) => (/^\[.*\]$/.test(x) ? k(x.slice(1, -1)) : x))), h("td", {}, b)))),
      h("h3", {}, "Saving and safety"),
      h("ul", {},
        h("li", {}, "Saving writes the map file, its pictures (in ", h("code", {}, "maptex/"), ") and its wild table. The previous version is backed up every time (Map tab → History restores it)."),
        h("li", {}, "New maps get numbers from ", String(CUSTOM_FROM), ". Original maps can be edited too; their pictures then come from your local copy."),
        h("li", {}, "Everything here is local. Nothing reaches the live game until it is published and deployed.")));
    void modal("How the Map Maker works", body, [{ label: "Got it", value: "ok", kind: "primary" }], { wide: true });
  }
}

/** The nearest tile to (x,y) a player can stand on. */
export function spawnNear(d: Doc, x: number, y: number) {
  const W = d.meta.width, H = d.meta.height;
  const blocked = new Set(d.meta.npcs.map((n) => `${n.x},${n.y}`));
  const ok = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx < W && cy < H && isWalkableLand(d.c1.d[cy * W + cx]) && !blocked.has(`${cx},${cy}`) && !d.meta.exits.some((e) => e.x === cx && e.y === cy);
  for (let r = 0; r < Math.max(W, H); r++)
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
      if (ok(x + dx, y + dy)) return { x: x + dx, y: y + dy };
    }
  return { x: Math.max(0, Math.min(W - 1, x)), y: Math.max(0, Math.min(H - 1, y)) };
}

/** Where a player should arrive when coming back through the exit at (x,y): the free tile next to it,
 *  stepping INTO the map (away from the nearest edge), as the original maps do it. */
export function landingNear(d: Doc, x: number, y: number) {
  const W = d.meta.width, H = d.meta.height;
  const steps: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  // inward first: from a left-edge door step right, from a bottom door step up, …
  const inward = (dx: number, dy: number) => Math.abs(x + dx - W / 2) + Math.abs(y + dy - H / 2);
  steps.sort((a, b) => inward(a[0], a[1]) - inward(b[0], b[1]));
  const blocked = new Set([...d.meta.npcs.map((n) => `${n.x},${n.y}`), ...d.meta.exits.map((e) => `${e.x},${e.y}`)]);
  for (const [dx, dy] of steps) {
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < W && ny < H && isWalkableLand(d.c1.d[ny * W + nx]) && !blocked.has(`${nx},${ny}`)) return { x: nx, y: ny };
  }
  return spawnNear(d, x, y);
}

/** Tiles on the straight line between two tiles (so fast strokes leave no gaps). */
function line(a: { x: number; y: number }, b: { x: number; y: number }) {
  const out = []; const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y));
  for (let i = 1; i <= n; i++) out.push({ x: Math.round(a.x + ((b.x - a.x) * i) / n), y: Math.round(a.y + ((b.y - a.y) * i) / n) });
  if (!n) out.push(b);
  return out;
}

export const TILE_PX = TILE;
// The editor holds the open map in memory; a hot-swapped module would leave two versions of the code
// talking to one map. Reload instead (the unsaved-changes guard still asks first).
if (import.meta.hot) import.meta.hot.on("vite:beforeUpdate", () => location.reload());

const app = new App();
(window as any).mm = app; // for the browser tests
void app.start();
