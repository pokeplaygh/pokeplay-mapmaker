// Map Maker: a zoomable, pannable picture of a map with its collision, objects and editing overlays.
// Used twice: the big editing view, and the small "pick tiles from another map" view.
import { OBJ_KINDS, TILE, gget, tileInfo, type MapMeta, type ObjKind } from "./model";
import type { Doc } from "./doc";

export interface ObjRef { kind: ObjKind; i: number }
export function objList(m: MapMeta): (ObjRef & { x: number; y: number })[] {
  const out: (ObjRef & { x: number; y: number })[] = [];
  const add = (kind: ObjKind, list: { x: number; y: number }[]) => list.forEach((o, i) => out.push({ kind, i, x: o.x, y: o.y }));
  add("exit", m.exits); add("message", m.messages); add("shop", m.shops); add("pc", m.pcs); add("casino", m.casinos);
  add("override", m.collisionOverrides); add("sign", m.signs);
  (m.rockSpots ?? []).forEach(([x, y], i) => out.push({ kind: "rock", i, x, y }));
  add("npc", m.npcs);
  return out;
}
export function objAt(m: MapMeta, x: number, y: number): (ObjRef & { x: number; y: number })[] {
  return objList(m).filter((o) => o.x === x && o.y === y).reverse(); // top-most (drawn last) first
}

/** A rectangle of tiles copied from a map: the brush. */
export interface Stamp {
  w: number; h: number;
  ground: (ImageData | null)[]; over: (ImageData | null)[]; coll: number[];
  label: string;
  /** cells to leave as they are when painting (1): the ground around a library piece */
  skip?: Uint8Array;
  preview?: HTMLCanvasElement;
  bare?: HTMLCanvasElement; // the preview without a piece's faded surroundings (the brush shadow)
}
export function stampPreview(s: Stamp, surround = true): HTMLCanvasElement {
  if (!s.skip) surround = true; // nothing to leave out
  if (surround ? s.preview : s.bare) return (surround ? s.preview : s.bare)!;
  const c = document.createElement("canvas");
  c.width = s.w * TILE; c.height = s.h * TILE;
  const g = c.getContext("2d")!;
  const tmp = document.createElement("canvas"); tmp.width = TILE; tmp.height = TILE;
  const tg = tmp.getContext("2d")!;
  for (const list of [s.ground, s.over]) list.forEach((t, k) => {
    if (!t || (!surround && s.skip?.[k])) return;
    tg.putImageData(t, 0, 0);
    g.globalAlpha = s.skip?.[k] ? 0.22 : 1; // around a library piece: its old surroundings, faded (not painted)
    g.drawImage(tmp, (k % s.w) * TILE, Math.floor(k / s.w) * TILE);
  });
  g.globalAlpha = 1;
  return surround ? (s.preview = c) : (s.bare = c);
}

const SHEET_ALIAS: Record<string, string> = { shopKeeper: "Shopkeeper", ShopKeeper: "Shopkeeper", hiker: "Hiker" };
const DIR_ROW: Record<string, number> = { down: 0, up: 1, left: 2, right: 3 };
const imgCache = new Map<string, HTMLImageElement>();
function img(url: string, onload: () => void): HTMLImageElement {
  let i = imgCache.get(url);
  if (!i) { i = new Image(); i.src = url; imgCache.set(url, i); }
  if (!i.complete) i.addEventListener("load", onload, { once: true });
  return i;
}
export const npcSheetUrl = (t: string) => `/npcs/${encodeURIComponent(SHEET_ALIAS[t] ?? t)}.png`;
export { img as loadImg };

export interface ViewFlags {
  grid: boolean; collision: boolean; objects: boolean; overhead: boolean; ground: boolean;
  level: "c1" | "c2";
  collisionAlpha: number;
  /** Game view: the map exactly as the game draws it (no grid, collision or markers; people only) */
  game?: boolean;
}

export class MapView {
  readonly g: CanvasRenderingContext2D;
  doc: Doc | null = null;
  s = 1; ox = 0; oy = 0;
  flags: ViewFlags = { grid: true, collision: true, objects: true, overhead: true, ground: true, level: "c1", collisionAlpha: 1 };
  hover: { x: number; y: number } | null = null;
  /** tile rectangle to outline (selection / marquee) */
  rect: { x: number; y: number; w: number; h: number; color: string; dash?: boolean } | null = null;
  /** brush preview */
  ghost: { stamp: Stamp; x: number; y: number; showCollision: boolean } | null = null;
  ghostCells: { x: number; y: number; color: string }[] = []; // single-cell previews (collision brush, eraser)
  selected: ObjRef | null = null;
  highlight: { x: number; y: number } | null = null; // a tile to flash (problems list → click)
  private highlightUntil = 0;
  private queued = false;
  private panning: { x: number; y: number; ox: number; oy: number } | null = null;
  spaceDown = false;
  onDraw: () => void = () => {};

  constructor(readonly canvas: HTMLCanvasElement, private opts: { minimal?: boolean } = {}) {
    this.g = canvas.getContext("2d")!;
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    canvas.addEventListener("wheel", (e) => {
      e.preventDefault();
      // wheel zooms at the cursor; Shift+wheel, or a sideways trackpad swipe, pans
      const r = canvas.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey || (!e.shiftKey && Math.abs(e.deltaX) < 1)) {
        this.zoomAt(Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0015)), e.clientX - r.left, e.clientY - r.top);
      } else { this.ox -= e.shiftKey ? e.deltaY : e.deltaX; this.oy -= e.shiftKey ? 0 : e.deltaY; this.request(); }
    }, { passive: false });
    // middle-drag, right-drag or space+drag pans (left-drag belongs to the active tool)
    canvas.addEventListener("pointerdown", (e) => {
      if (e.button === 1 || e.button === 2 || (e.button === 0 && this.spaceDown)) {
        e.preventDefault(); e.stopImmediatePropagation();
        canvas.setPointerCapture(e.pointerId);
        this.panning = { x: e.clientX, y: e.clientY, ox: this.ox, oy: this.oy };
        canvas.style.cursor = "grabbing";
      }
    }, { capture: true });
    canvas.addEventListener("pointermove", (e) => {
      if (this.panning) { this.ox = this.panning.ox + e.clientX - this.panning.x; this.oy = this.panning.oy + e.clientY - this.panning.y; this.request(); e.stopImmediatePropagation(); }
    }, { capture: true });
    const endPan = (e: PointerEvent) => { if (this.panning) { this.panning = null; canvas.style.cursor = ""; e.stopImmediatePropagation(); } };
    canvas.addEventListener("pointerup", endPan, { capture: true });
    canvas.addEventListener("pointercancel", endPan, { capture: true });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
  }

  get isPanning() { return !!this.panning; }
  private resize() {
    const p = this.canvas.parentElement!;
    const dpr = window.devicePixelRatio || 1;
    this.canvas.width = Math.round(p.clientWidth * dpr); this.canvas.height = Math.round(p.clientHeight * dpr);
    this.canvas.style.width = p.clientWidth + "px"; this.canvas.style.height = p.clientHeight + "px";
    this.request();
  }
  // the container's size (the canvas itself is still 300×150 until the first resize runs)
  get cssW() { return this.canvas.parentElement?.clientWidth || this.canvas.clientWidth; }
  get cssH() { return this.canvas.parentElement?.clientHeight || this.canvas.clientHeight; }

  setDoc(doc: Doc | null, fit = true) { this.doc = doc; this.selected = null; this.rect = null; this.ghost = null; if (fit) this.fit(); this.request(); }
  fit() {
    if (!this.doc) return;
    const W = this.doc.meta.width * TILE, H = this.doc.meta.height * TILE;
    const s = Math.min((this.cssW - 40) / W, (this.cssH - 40) / H);
    this.s = clampZoom(s > 1 ? Math.min(2, Math.floor(s)) : s);
    this.ox = Math.round((this.cssW - W * this.s) / 2); this.oy = Math.round((this.cssH - H * this.s) / 2);
    this.request();
  }
  zoomAt(f: number, cx = this.cssW / 2, cy = this.cssH / 2) {
    const ns = clampZoom(this.s * f);
    this.ox = cx - (cx - this.ox) * (ns / this.s); this.oy = cy - (cy - this.oy) * (ns / this.s);
    this.s = ns; this.request();
  }
  setZoom(s: number) { this.zoomAt(s / this.s); }
  centerOn(x: number, y: number) {
    this.ox = this.cssW / 2 - (x + 0.5) * TILE * this.s; this.oy = this.cssH / 2 - (y + 0.5) * TILE * this.s; this.request();
  }
  flash(x: number, y: number) { this.highlight = { x, y }; this.highlightUntil = performance.now() + 1600; this.request(); setTimeout(() => this.request(), 1650); }
  tileAt(clientX: number, clientY: number) {
    const r = this.canvas.getBoundingClientRect();
    const wx = (clientX - r.left - this.ox) / this.s, wy = (clientY - r.top - this.oy) / this.s;
    return { x: Math.floor(wx / TILE), y: Math.floor(wy / TILE), fx: wx / TILE, fy: wy / TILE };
  }

  request() {
    if (this.queued) return;
    this.queued = true;
    requestAnimationFrame(() => { this.queued = false; this.draw(); });
  }

  private draw() {
    const g = this.g, dpr = window.devicePixelRatio || 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.imageSmoothingEnabled = this.s < 1;
    g.fillStyle = "#14161c"; g.fillRect(0, 0, this.cssW, this.cssH);
    const d = this.doc;
    if (!d) { this.onDraw(); return; }
    const m = d.meta, s = this.s, T = TILE * s;
    const W = m.width * TILE, H = m.height * TILE;
    // world rect visible
    const vx = -this.ox / s, vy = -this.oy / s, vw = this.cssW / s, vh = this.cssH / s;
    const x0 = Math.max(0, Math.floor(vx / TILE)), y0 = Math.max(0, Math.floor(vy / TILE));
    const x1 = Math.min(m.width - 1, Math.floor((vx + vw) / TILE)), y1 = Math.min(m.height - 1, Math.floor((vy + vh) / TILE));

    // map area: black like the game (empty ground shows black there), with a faint checker so holes are visible
    g.fillStyle = "#000"; g.fillRect(this.ox, this.oy, W * s, H * s);
    if (this.flags.ground) d.ground.draw(g, vx, vy, vw, vh, s, this.ox, this.oy);
    else { g.fillStyle = "#2a2d36"; g.fillRect(this.ox, this.oy, W * s, H * s); }

    const coll = this.flags.level === "c2" && d.c2 ? d.c2 : d.c1;
    // the sprites the game itself draws for some collision values (cuttable trees, Snorlax)
    const redraw = () => this.request();
    const tree = img("/tiles/tree.png", redraw), snor = img("/pokemon/front/snorlax.png", redraw);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const v = coll.d[y * m.width + x];
      if (v === 6 && tree.complete && tree.naturalWidth) g.drawImage(tree, this.ox + ((x * TILE + 16) - tree.naturalWidth / 2) * s, this.oy + ((y + 1) * TILE - tree.naturalHeight) * s, tree.naturalWidth * s, tree.naturalHeight * s);
      if (v === 8 && snor.complete && snor.naturalWidth) g.drawImage(snor, this.ox + ((x * TILE + 16) - snor.naturalWidth / 2) * s, this.oy + ((y + 1) * TILE + 6 - snor.naturalHeight) * s, snor.naturalWidth * s, snor.naturalHeight * s);
    }

    if (this.flags.overhead) d.over.draw(g, vx, vy, vw, vh, s, this.ox, this.oy);

    if (this.flags.collision && !this.flags.game) {
      g.globalAlpha = this.flags.collisionAlpha;
      const text = T >= 22;
      g.font = `bold ${Math.round(Math.min(14, T * 0.42))}px system-ui, sans-serif`;
      g.textAlign = "center"; g.textBaseline = "middle";
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const v = coll.d[y * m.width + x];
        if (v === 0) continue;
        const info = tileInfo(v);
        g.fillStyle = info.color;
        g.fillRect(this.ox + x * T, this.oy + y * T, T, T);
        if (text && info.short) {
          g.fillStyle = "rgba(0,0,0,.6)"; g.fillText(info.short, this.ox + x * T + T / 2 + 1, this.oy + y * T + T / 2 + 1);
          g.fillStyle = "#fff"; g.fillText(info.short, this.ox + x * T + T / 2, this.oy + y * T + T / 2);
        }
      }
      g.globalAlpha = 1;
    }

    if (this.flags.grid && !this.flags.game && T >= 8) {
      g.strokeStyle = T >= 20 ? "rgba(255,255,255,.13)" : "rgba(255,255,255,.07)";
      g.lineWidth = 1;
      g.beginPath();
      for (let x = x0; x <= x1 + 1; x++) { const px = Math.round(this.ox + x * T) + 0.5; g.moveTo(px, this.oy + y0 * T); g.lineTo(px, this.oy + (y1 + 1) * T); }
      for (let y = y0; y <= y1 + 1; y++) { const py = Math.round(this.oy + y * T) + 0.5; g.moveTo(this.ox + x0 * T, py); g.lineTo(this.ox + (x1 + 1) * T, py); }
      g.stroke();
      // chunk borders (where the 2048px picture files meet)
      g.strokeStyle = "rgba(255,200,0,.25)";
      g.beginPath();
      for (let x = 64; x < m.width; x += 64) { const px = this.ox + x * T; g.moveTo(px, this.oy); g.lineTo(px, this.oy + H * s); }
      for (let y = 64; y < m.height; y += 64) { const py = this.oy + y * T; g.moveTo(this.ox, py); g.lineTo(this.ox + W * s, py); }
      g.stroke();
    }

    if (this.flags.objects) this.drawObjects(m, x0, y0, x1, y1);

    // map border
    if (!this.flags.game) g.strokeStyle = "rgba(120,170,255,.6)"; g.lineWidth = 1;
    if (!this.flags.game) g.strokeRect(this.ox - 0.5, this.oy - 0.5, W * s + 1, H * s + 1);

    // brush preview
    if (this.ghost) {
      const { stamp, x, y } = this.ghost;
      g.globalAlpha = 0.9; // close to how it will look, still telling it apart
      g.drawImage(stampPreview(stamp, false), this.ox + x * T, this.oy + y * T, stamp.w * T, stamp.h * T);
      g.globalAlpha = 1;
      if (this.ghost.showCollision) for (let k = 0; k < stamp.coll.length; k++) {
        const v = stamp.coll[k]; if (v <= 0) continue;
        g.fillStyle = tileInfo(v).color; g.fillRect(this.ox + (x + k % stamp.w) * T, this.oy + (y + Math.floor(k / stamp.w)) * T, T, T);
      }
      g.strokeStyle = "#fff"; g.setLineDash([4, 3]); g.strokeRect(this.ox + x * T + 0.5, this.oy + y * T + 0.5, stamp.w * T, stamp.h * T); g.setLineDash([]);
    }
    for (const c of this.ghostCells) {
      g.fillStyle = c.color; g.fillRect(this.ox + c.x * T, this.oy + c.y * T, T, T);
      g.strokeStyle = "rgba(255,255,255,.9)"; g.strokeRect(this.ox + c.x * T + 0.5, this.oy + c.y * T + 0.5, T - 1, T - 1);
    }
    if (this.rect) {
      const r = this.rect;
      g.strokeStyle = r.color; g.lineWidth = 2; if (r.dash) g.setLineDash([6, 4]);
      g.strokeRect(this.ox + r.x * T + 1, this.oy + r.y * T + 1, r.w * T - 2, r.h * T - 2);
      g.setLineDash([]); g.lineWidth = 1;
      g.fillStyle = r.color.replace(/[\d.]+\)$/, "0.12)"); g.fillRect(this.ox + r.x * T, this.oy + r.y * T, r.w * T, r.h * T);
    }
    if (this.hover && !this.ghost && !this.ghostCells.length) {
      g.strokeStyle = "rgba(255,255,255,.85)"; g.lineWidth = 1.5;
      g.strokeRect(this.ox + this.hover.x * T + 0.75, this.oy + this.hover.y * T + 0.75, T - 1.5, T - 1.5); g.lineWidth = 1;
    }
    if (this.highlight && performance.now() < this.highlightUntil) {
      const h = this.highlight;
      g.strokeStyle = "#ff3"; g.lineWidth = 3;
      g.strokeRect(this.ox + h.x * T - 3, this.oy + h.y * T - 3, T + 6, T + 6); g.lineWidth = 1;
    }
    this.onDraw();
  }

  private drawObjects(m: MapMeta, x0: number, y0: number, x1: number, y1: number) {
    const g = this.g, s = this.s, T = TILE * s;
    const vis = (x: number, y: number) => x >= x0 - 2 && x <= x1 + 2 && y >= y0 - 2 && y <= y1 + 2;
    const kinds = new Map(OBJ_KINDS.map((k) => [k.kind, k]));
    const redraw = () => this.request();
    g.textAlign = "center"; g.textBaseline = "middle";
    for (const o of objList(m)) {
      if (!vis(o.x, o.y)) continue;
      const px = this.ox + o.x * T, py = this.oy + o.y * T;
      const sel = this.selected && this.selected.kind === o.kind && this.selected.i === o.i;
      if (this.flags.game && o.kind !== "npc") continue; // the game shows people, not exits or signs
      if (o.kind === "npc") {
        const n = m.npcs[o.i];
        const sheet = img(npcSheetUrl(n.npcType), redraw);
        if (sheet.complete && sheet.naturalWidth) {
          const row = DIR_ROW[n.direction] ?? 0;
          g.drawImage(sheet, 0, row * 64, 64, 64, px + (16 - 32) * s, py + (28 - 64 * 0.78) * s, 64 * s, 64 * s);
        } else { g.fillStyle = "rgba(255,0,255,.7)"; g.fillRect(px, py, T, T); }
        if (this.flags.game) { /* as the game shows them: no markers */ }
        else if (n.isTrainer || n.isGymLeader) {
          g.fillStyle = n.isGymLeader ? "#ffcc00" : "#ff5050";
          g.beginPath(); g.arc(px + T - 4 * Math.max(1, s), py + 4 * Math.max(1, s), 3.5 * Math.max(0.8, s), 0, Math.PI * 2); g.fill();
        }
        if (n.conditions.length && !this.flags.game) { g.fillStyle = "#9cf"; g.fillRect(px + 1, py + 1, 4 * Math.max(1, s), 4 * Math.max(1, s)); }
      } else {
        const k = kinds.get(o.kind)!;
        g.fillStyle = k.color + "40"; g.fillRect(px + 1, py + 1, T - 2, T - 2);
        g.strokeStyle = k.color; g.lineWidth = Math.max(1, Math.min(2, s * 1.5)); g.strokeRect(px + 1.5, py + 1.5, T - 3, T - 3); g.lineWidth = 1;
        if (T >= 12) { g.font = `${Math.round(T * 0.55)}px system-ui, "Segoe UI Emoji", sans-serif`; g.fillStyle = "#fff"; g.fillText(k.icon, px + T / 2, py + T / 2 + 1); }
        if (o.kind === "exit" && T >= 24) {
          const e = m.exits[o.i];
          g.font = `600 ${Math.max(9, Math.round(T * 0.3))}px system-ui, sans-serif`;
          const label = e.targetMap.length > 22 ? e.targetMap.slice(0, 21) + "…" : e.targetMap;
          const tw = g.measureText(label).width + 6;
          g.fillStyle = "rgba(0,0,0,.72)"; g.fillRect(px + T / 2 - tw / 2, py - T * 0.42, tw, T * 0.38);
          g.fillStyle = "#8ee8ff"; g.fillText(label, px + T / 2, py - T * 0.23);
        }
      }
      if (sel) {
        g.strokeStyle = "#fff"; g.lineWidth = 2; g.setLineDash([4, 3]);
        g.strokeRect(px - 2, py - 2, T + 4, T + 4); g.setLineDash([]); g.lineWidth = 1;
      }
    }
  }

  /** collision value under the cursor (the level being shown) */
  collAt(x: number, y: number) {
    const d = this.doc; if (!d) return 1;
    return gget(this.flags.level === "c2" && d.c2 ? d.c2 : d.c1, x, y);
  }
}

export const ZOOMS = [0.0625, 0.125, 0.25, 0.375, 0.5, 0.75, 1, 1.5, 2, 3, 4, 6];
export const clampZoom = (s: number) => Math.min(6, Math.max(0.05, s));
