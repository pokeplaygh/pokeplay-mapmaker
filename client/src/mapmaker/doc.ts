// The open map: its data, its two picture layers, its wild-Pokémon table, and undo/redo.
import {
  buildMap, chunkRects, clone, emptyMeta, gget, grid, parseMap, resizeGrid, resizeOffset, shiftObjects,
  type EncTable, type Grid, type MapMeta,
} from "./model";
import { Layer, loadChunk, type TilePx } from "./layer";
import { api } from "./api";

export type LayerId = "g" | "o" | "c1" | "c2";
type Val = TilePx | number;

interface TileChange { layer: LayerId; x: number; y: number; before: Val; after: Val }
interface Snapshot { meta: MapMeta; enc: EncTable | null; c1: Grid; c2: Grid | null; ground: Layer; over: Layer }
type Cmd = { id?: number } & (
  | { kind: "tiles"; label: string; changes: Map<string, TileChange> }
  | { kind: "meta"; label: string; before: { meta: MapMeta; enc: EncTable | null }; after: { meta: MapMeta; enc: EncTable | null }; mergeKey?: string; at: number }
  | { kind: "snap"; label: string; before: Snapshot; after: Snapshot });

export const texUrl = (num: number, layer: number, slot: number) => `/cdn/Maps//MapTextures/${num}/${layer}_${slot}.png`;

export class Doc {
  meta: MapMeta; c1: Grid; c2: Grid | null; ground: Layer; over: Layer;
  enc: EncTable | null = null;
  /** false when the wild table could not be read: saving then leaves encounters.json alone */
  encKnown = true;
  isNew = false;
  baseMtime: number | null = null;
  /** the name the map had when opened (to notice a rename on save) */
  savedName: string;
  /** chunk pictures the server could not give us; painting is refused while any is missing */
  missingImages: string[] = [];
  texDirty = false;
  /** bumped on any change (views and panels watch it) */
  rev = 0;
  /** the undo step the file on disk matches (0 = the state it was opened in) */
  private savedId = 0;
  private seq = 0;
  private undoStack: Cmd[] = [];
  private redoStack: Cmd[] = [];
  private open: Extract<Cmd, { kind: "tiles" }> | null = null;
  onChange: (what: "tiles" | "meta" | "all") => void = () => {};

  constructor(meta: MapMeta, c1: Grid, c2: Grid | null, ground: Layer, over: Layer) {
    this.meta = meta; this.c1 = c1; this.c2 = c2; this.ground = ground; this.over = over;
    this.savedName = meta.name;
  }

  /** unsaved changes: the map is new, or the undo history is not where it was at the last save */
  get dirty() { return this.isNew || (this.undoStack[this.undoStack.length - 1]?.id ?? 0) !== this.savedId; }
  /** treat the current state as what is on disk (after a save, or when the file was replaced) */
  markSaved() { this.commit(); this.savedId = this.undoStack[this.undoStack.length - 1]?.id ?? 0; }
  get canUndo() { return this.undoStack.length > 0; }
  get canRedo() { return this.redoStack.length > 0; }
  get undoLabel() { return this.undoStack[this.undoStack.length - 1]?.label ?? ""; }
  get redoLabel() { return this.redoStack[this.redoStack.length - 1]?.label ?? ""; }

  // ---- loading ------------------------------------------------------------------------------------
  static async load(number: number, onProgress?: (done: number, total: number) => void, opts: { pictures?: boolean; wild?: boolean } = {}): Promise<Doc> {
    const raw = await api.mapJson(number);
    const { meta, c1, c2 } = parseMap(raw);
    const ground = new Layer(meta.width, meta.height), over = new Layer(meta.width, meta.height);
    const doc = new Doc(meta, c1, c2, ground, over);
    if (opts.wild !== false) doc.baseMtime = await api.mtime(number);
    // maps saved without pictures (texCols 0: a few old event maps) simply start blank
    if (raw.texCols > 0 && opts.pictures !== false) {
      const rects = chunkRects(meta.width, meta.height);
      const jobs: Promise<void>[] = [];
      let done = 0; const total = rects.length * (meta.texUpper ? 2 : 1);
      const v = meta.texVersion ? `?v=${meta.texVersion}` : "";
      for (const layerNo of meta.texUpper ? [1, 2] : [1]) for (const r of rects) {
        jobs.push(loadChunk(texUrl(number, layerNo, r.slot) + v).then((img) => {
          if (img) (layerNo === 1 ? ground : over).setChunk(r.slot, img);
          else doc.missingImages.push(`${layerNo}_${r.slot}`);
          onProgress?.(++done, total);
        }));
      }
      await Promise.all(jobs);
    }
    if (opts.wild === false) { doc.enc = null; doc.encKnown = false; return doc; } // (only its pictures are wanted: the tile library)
    try { doc.enc = (await api.encounters())[meta.name] ?? null; } catch { doc.enc = null; doc.encKnown = false; }
    return doc;
  }

  static blank(number: number, name: string, w: number, h: number, fill = 0): Doc {
    const meta = emptyMeta(number, name, w, h);
    const doc = new Doc(meta, grid(w, h, fill), null, new Layer(w, h), new Layer(w, h));
    doc.isNew = true; doc.texDirty = true;
    return doc;
  }

  /** A full copy under a new number and name (a new map based on an existing one). */
  duplicateAs(number: number, name: string): Doc {
    const meta = clone(this.meta); meta.number = number; meta.name = name; delete meta.texVersion;
    const d = new Doc(meta, { ...this.c1, d: this.c1.d.slice() }, this.c2 ? { ...this.c2, d: this.c2.d.slice() } : null, this.ground.clone(), this.over.clone());
    d.enc = this.enc ? clone(this.enc) : null;
    d.isNew = true; d.texDirty = true;
    return d;
  }

  // ---- tile edits ---------------------------------------------------------------------------------
  get canPaintImages() { return this.missingImages.length === 0; }
  /** The user accepts that the missing pieces start out empty (and get saved that way). */
  acceptMissing() { this.missingImages = []; this.texDirty = true; this.rev++; this.onChange("all"); }
  grid(layer: "c1" | "c2"): Grid | null { return layer === "c1" ? this.c1 : this.c2; }

  get(layer: LayerId, x: number, y: number): Val {
    if (layer === "g") return this.ground.getTile(x, y);
    if (layer === "o") return this.over.getTile(x, y);
    const g = this.grid(layer);
    return g ? gget(g, x, y) : 1;
  }
  private put(layer: LayerId, x: number, y: number, v: Val) {
    if (layer === "g" || layer === "o") { (layer === "g" ? this.ground : this.over).putTile(x, y, v as TilePx); this.texDirty = true; return; }
    const g = this.grid(layer);
    if (g && x >= 0 && y >= 0 && x < g.w && y < g.h) g.d[y * g.w + x] = v as number;
  }

  /** Start one undoable step (a brush stroke, a fill…). Every set() until commit() belongs to it. */
  begin(label: string) { this.commit(); this.open = { kind: "tiles", label, changes: new Map() }; }
  set(layer: LayerId, x: number, y: number, v: Val) {
    if (x < 0 || y < 0 || x >= this.meta.width || y >= this.meta.height) return;
    if ((layer === "g" || layer === "o") && !this.canPaintImages) return;
    if (layer === "c2" && !this.c2) return;
    if (!this.open) this.begin("Edit");
    const k = `${layer}:${x},${y}`;
    const ch = this.open!.changes;
    if (!ch.has(k)) ch.set(k, { layer, x, y, before: this.get(layer, x, y), after: null });
    this.put(layer, x, y, v);
    this.rev++;
  }
  /** Copy a tile-aligned piece of an image onto one map tile (no ImageData round trip for the source). */
  blit(layer: "g" | "o", src: CanvasImageSource, sx: number, sy: number, x: number, y: number) {
    if (x < 0 || y < 0 || x >= this.meta.width || y >= this.meta.height || !this.canPaintImages) return;
    if (!this.open) this.begin("Paint");
    const k = `${layer}:${x},${y}`;
    const ch = this.open!.changes;
    if (!ch.has(k)) ch.set(k, { layer, x, y, before: this.get(layer, x, y), after: null });
    (layer === "g" ? this.ground : this.over).blitFrom(src, sx, sy, x, y);
    this.texDirty = true;
    this.rev++;
  }
  commit() {
    const c = this.open;
    this.open = null;
    if (!c || !c.changes.size) return;
    for (const t of c.changes.values()) t.after = this.get(t.layer, t.x, t.y);
    // drop no-op cells (painted the same value back)
    for (const [k, t] of c.changes) if (typeof t.before === "number" && t.before === t.after) c.changes.delete(k);
    if (!c.changes.size) return;
    this.push(c);
    this.onChange("tiles");
  }

  // ---- data edits (objects, properties, wild table) -----------------------------------------------
  /** Change map data inside fn. Edits with the same mergeKey within 1.5s become one undo step (typing). */
  edit(label: string, fn: (m: MapMeta, d: Doc) => void, mergeKey?: string) {
    this.commit();
    const before = { meta: clone(this.meta), enc: this.enc ? clone(this.enc) : null };
    fn(this.meta, this);
    const after = { meta: clone(this.meta), enc: this.enc ? clone(this.enc) : null };
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const top = this.undoStack[this.undoStack.length - 1];
    const now = Date.now();
    // (never merge into the step that was saved: the change after a save must make the map unsaved again)
    if (mergeKey && top?.kind === "meta" && top.mergeKey === mergeKey && now - top.at < 1500 && !this.redoStack.length && top.id !== this.savedId) {
      top.after = after; top.at = now;
    } else this.push({ kind: "meta", label, before, after, mergeKey, at: now });
    this.rev++;
    this.onChange("meta");
  }

  private snapshot(): Snapshot {
    return {
      meta: clone(this.meta), enc: this.enc ? clone(this.enc) : null,
      c1: { ...this.c1, d: this.c1.d.slice() }, c2: this.c2 ? { ...this.c2, d: this.c2.d.slice() } : null,
      ground: this.ground.clone(), over: this.over.clone(),
    };
  }
  private restore(s: Snapshot) {
    this.meta = clone(s.meta); this.enc = s.enc ? clone(s.enc) : null;
    this.c1 = { ...s.c1, d: s.c1.d.slice() }; this.c2 = s.c2 ? { ...s.c2, d: s.c2.d.slice() } : null;
    this.ground = s.ground.clone(); this.over = s.over.clone();
    this.texDirty = true;
  }

  /** Grow or shrink the map. ax/ay: where the old map stays (0 = left/top, 0.5 = middle, 1 = right/bottom). */
  resize(w: number, h: number, ax: number, ay: number, fill: number): number {
    this.commit();
    const before = this.snapshot();
    const { dx, dy } = resizeOffset(this.meta.width, this.meta.height, w, h, ax, ay);
    this.c1 = resizeGrid(this.c1, w, h, dx, dy, fill);
    if (this.c2) this.c2 = resizeGrid(this.c2, w, h, dx, dy, fill);
    this.ground = this.ground.resized(w, h, dx, dy);
    this.over = this.over.resized(w, h, dx, dy);
    const dropped = shiftObjects(this.meta, dx, dy, w, h);
    if (this.meta.diveMap) { /* the dive target is a tile in ANOTHER map: unchanged */ }
    this.meta.width = w; this.meta.height = h;
    this.texDirty = true;
    this.push({ kind: "snap", label: `Resize to ${w}×${h}`, before, after: this.snapshot() });
    this.rev++;
    this.onChange("all");
    return dropped;
  }

  /** Turn the second collision level on (copy of level 1) or off. */
  setLevels(two: boolean) {
    this.commit();
    if (two === !!this.c2) return;
    const before = this.snapshot();
    this.c2 = two ? { ...this.c1, d: this.c1.d.slice() } : null;
    this.push({ kind: "snap", label: two ? "Add collision level 2" : "Remove collision level 2", before, after: this.snapshot() });
    this.rev++;
    this.onChange("all");
  }

  // ---- history ------------------------------------------------------------------------------------
  private push(c: Cmd) {
    c.id = ++this.seq;
    this.undoStack.push(c);
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
  }
  undo() { this.commit(); const c = this.undoStack.pop(); if (!c) return; this.apply(c, false); this.redoStack.push(c); }
  redo() { this.commit(); const c = this.redoStack.pop(); if (!c) return; this.apply(c, true); this.undoStack.push(c); }
  private apply(c: Cmd, forward: boolean) {
    if (c.kind === "tiles") {
      for (const t of c.changes.values()) this.put(t.layer, t.x, t.y, forward ? t.after : t.before);
      this.rev++; this.onChange("tiles");
    } else if (c.kind === "meta") {
      const s = forward ? c.after : c.before;
      this.meta = clone(s.meta); this.enc = s.enc ? clone(s.enc) : null;
      this.rev++; this.onChange("meta");
    } else {
      this.restore(forward ? c.after : c.before);
      this.rev++; this.onChange("all");
    }
  }

  // ---- saving -------------------------------------------------------------------------------------
  async save(opts: { updateLinks?: boolean; encChanged?: boolean } = {}) {
    this.commit();
    const meta = clone(this.meta);
    let textures: Record<string, string> | undefined;
    const sendImages = this.texDirty || this.isNew;
    if (sendImages) {
      if (!this.canPaintImages) throw new Error("some of this map's pictures did not load, so they cannot be saved safely");
      meta.texUpper = !this.over.isEmpty();
      meta.texVersion = (meta.texVersion ?? 0) + 1;
      textures = await this.ground.toPngs(1);
      if (meta.texUpper) Object.assign(textures, await this.over.toPngs(2));
    }
    const map = buildMap(meta, this.c1, this.c2);
    const renamed = !this.isNew && this.savedName !== meta.name;
    const res = await api.save({
      map, textures, encounters: !this.encKnown ? undefined : this.enc ? this.enc : this.isNew ? undefined : null,
      renameFrom: renamed ? this.savedName : undefined, updateLinks: opts.updateLinks,
      baseMtime: this.isNew ? undefined : this.baseMtime ?? undefined, isNew: this.isNew,
    });
    if (!res.ok) throw Object.assign(new Error(res.error), { conflict: res.conflict });
    // what is on disk now
    this.meta.texUpper = meta.texUpper; this.meta.texVersion = meta.texVersion;
    this.isNew = false; this.texDirty = false; this.baseMtime = res.mtime;
    this.savedName = meta.name;
    this.markSaved();
    return res;
  }
}
