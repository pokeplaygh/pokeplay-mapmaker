// Map Maker: finding the whole "pieces" of a map (a tree, a house, a fence, a pond…) so the tile
// library can offer them as they look in the game, instead of as loose 32px fragments.
//
// How: every tile gets a key (its ground + roof pictures). Tiles that are the map's plain ground
// (very common, walkable or water, with nothing drawn above) are the background; everything else
// that touches makes one piece. Identical pieces are counted once. The pure part (`findPieces`) works
// on plain arrays, so it is tested without a browser; `piecesOf` reads them from a loaded map.
import type { Doc } from "./doc";
import type { Stamp } from "./view";
import { CHUNK_TILES, TILE } from "./model";

export type PieceCat = "trees" | "buildings" | "fences" | "water" | "grass" | "ledges" | "details" | "objects" | "large";
export const PIECE_CATS: { id: PieceCat; label: string; icon: string; one: string }[] = [
  { id: "trees", label: "Trees & plants", icon: "🌳", one: "Tree" },
  { id: "buildings", label: "Buildings & doors", icon: "🏠", one: "Building" },
  { id: "fences", label: "Fences & walls", icon: "🧱", one: "Fence" },
  { id: "water", label: "Water", icon: "🌊", one: "Water" },
  { id: "grass", label: "Tall grass", icon: "🌾", one: "Grass" },
  { id: "ledges", label: "Ledges & cliffs", icon: "⛰️", one: "Ledge" },
  { id: "details", label: "Ground details", icon: "🌼", one: "Detail" },
  { id: "objects", label: "Rocks & objects", icon: "🪨", one: "Object" },
  { id: "large", label: "Large areas", icon: "🗺️", one: "Area" },
];

/** What a piece finder needs to know about one map. */
export interface PieceInput {
  w: number; h: number;
  key: number[];        // per tile: 0 = nothing drawn at all, else a fingerprint of the pictures
  over: boolean[];      // per tile: something drawn above the player (roof, treetop)
  coll: number[];       // per tile: the collision value
  green: boolean[];     // per tile: mostly green (plants)
  exits: { x: number; y: number }[];
}
export interface Piece {
  x: number; y: number; w: number; h: number;
  /** per cell of the box: 1 = part of the piece, 0 = background (left alone when painting) */
  mask: Uint8Array;
  cat: PieceCat; name: string;
  count: number;        // how often it appears on the map
  cells: number;
  /** its pictures cell by cell: the same piece on any map has the same signature */
  sig: string;
}
export interface GroundTile { x: number; y: number; coll: number; count: number }

const WALKABLE = new Set([0, 3, 7, 9, 13, 16, 17, 19, 20, 21]);
const WATER = new Set([2, 9, 10, 12, 14, 15, 22, 23, 24, 25]);
const LEDGE = new Set([4, 26, 27, 28]);
const GRASS = new Set([3, 17]);
const MAX_PIECE = 24; // a box wider or taller than this is not a piece (a whole forest, a coastline)

/** Which tiles are the map's plain ground: common, walkable or water, nothing drawn above. */
export function backgroundOf(p: PieceInput): Uint8Array {
  const n = p.w * p.h, count = new Map<number, number>();
  for (let i = 0; i < n; i++) count.set(p.key[i], (count.get(p.key[i]) ?? 0) + 1);
  const common = Math.max(6, Math.round(n * 0.004));
  const bg = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const k = p.key[i];
    if (k === 0) { bg[i] = 1; continue; }
    if (p.over[i] || (count.get(k) ?? 0) < common) continue;
    if (WALKABLE.has(p.coll[i]) || WATER.has(p.coll[i])) bg[i] = 1;
  }
  return bg;
}

/** The plain ground tiles of a map (grass, path, water…), most used first. */
export function groundTiles(p: PieceInput): GroundTile[] {
  const seen = new Map<number, GroundTile>();
  for (let i = 0; i < p.w * p.h; i++) {
    if (p.key[i] === 0 || p.over[i] || !(WALKABLE.has(p.coll[i]) || WATER.has(p.coll[i]))) continue;
    const g = seen.get(p.key[i]);
    if (g) g.count++; else seen.set(p.key[i], { x: i % p.w, y: Math.floor(i / p.w), coll: p.coll[i], count: 1 });
  }
  return [...seen.values()].sort((a, b) => b.count - a.count);
}

/** How often each picture key appears on the map. */
function keyCounts(p: PieceInput) {
  const c = new Map<number, number>();
  for (const k of p.key) c.set(k, (c.get(k) ?? 0) + 1);
  return c;
}
const REPEATED = 4; // a tile seen this often is part of a run (fence, forest), not of one building

export function findPieces(p: PieceInput, bg = backgroundOf(p)): Piece[] {
  const out = new Map<string, Piece>();
  const big = collect(p, bg, out);
  // Blocks too big to be one piece (a town whose fences touch the forest): take out the tiles that
  // repeat a lot (fence runs, forest trees) and look again; houses and one-off features come apart.
  if (big.length) {
    const counts = keyCounts(p), bg2 = new Uint8Array(bg);
    for (const cells of big) for (const i of cells) if ((counts.get(p.key[i]) ?? 0) >= REPEATED) bg2[i] = 1;
    const only = new Uint8Array(p.w * p.h).fill(1);
    for (const cells of big) for (const i of cells) if (!bg2[i]) only[i] = 0; // look inside those blocks only
    collect(p, only, out, true);
  }
  // common pieces first (the map's usual tree before a one-off), then the bigger
  return [...out.values()].sort((a, b) => b.count - a.count || a.cells - b.cells);
}

/** Adds the pieces made of the non-background tiles to `out`; returns the blocks that were too big. */
function collect(p: PieceInput, bg: Uint8Array, out: Map<string, Piece>, strict = false): number[][] {
  const { w, h } = p, seen = new Uint8Array(w * h), tooBig: number[][] = [];
  const exitAt = new Set(p.exits.map((e) => e.y * w + e.x));
  for (let start = 0; start < w * h; start++) {
    if (bg[start] || seen[start]) continue;
    // one piece: the touching non-background tiles (4 directions)
    const flood: number[] = [], stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const i = stack.pop()!; flood.push(i);
      const x = i % w, y = (i - x) / w;
      for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1])
        if (j >= 0 && !bg[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
    }
    const cells = trimLoose(p, flood, exitAt);
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (const i of cells) { const x = i % w, y = (i - x) / w; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (bw > MAX_PIECE || bh > MAX_PIECE) { tooBig.push(cells); continue; }
    // ragged leftovers (the edge of a forest, half a cliff) are not pieces anyone wants to paint:
    // a piece fills most of its box, or has a door (a building)
    const fill = cells.length / (bw * bh), door = cells.some((i) => exitAt.has(i));
    if (!door && cells.length > 3 && fill < (strict ? 0.7 : 0.55)) continue;
    if (strict && !door) continue; // from inside a big block, only buildings come apart cleanly
    if (cells.length === 1 && p.coll[cells[0]] === 0 && !p.over[cells[0]] && !exitAt.has(cells[0])) continue; // a lone ground tile: that is Ground tiles' job
    const mask = new Uint8Array(bw * bh);
    for (const i of cells) mask[(Math.floor(i / w) - y0) * bw + (i % w) - x0] = 1;
    // the same piece elsewhere on the map counts once: its pictures, cell by cell
    let sig = `${bw}x${bh}`;
    for (let yy = 0; yy < bh; yy++) for (let xx = 0; xx < bw; xx++) sig += mask[yy * bw + xx] ? `,${p.key[(y0 + yy) * w + x0 + xx]}` : ",-";
    const had = out.get(sig);
    if (had) { had.count++; continue; }
    const cat = categorise(p, cells, bw, bh, exitAt);
    if (cat === null) continue;
    out.set(sig, { x: x0, y: y0, w: bw, h: bh, mask, cat, name: `${PIECE_CATS.find((c) => c.id === cat)!.one} ${bw}×${bh}`, count: 1, cells: cells.length, sig });
  }
  return tooBig;
}

/** An object (a lamp, a rock, a tree) often touches loose bits of ground: a path's edge, a few flowers.
 *  Those hang off it one tile wide; they are peeled away, so the lamp comes alone. A piece that is all
 *  ground (a flower bed, a path corner) is kept whole, and so are doors and tall grass. */
function trimLoose(p: PieceInput, cells: number[], exitAt: Set<number>): number[] {
  const soft = (i: number) => WALKABLE.has(p.coll[i]) && !GRASS.has(p.coll[i]) && !p.over[i] && !exitAt.has(i);
  if (cells.every(soft) || !cells.some(soft)) return cells;
  const w = p.w, inSet = new Set(cells);
  for (let changed = true; changed;) {
    changed = false;
    for (const i of [...inSet]) {
      if (!soft(i)) continue;
      const x = i % w;
      const n = (x > 0 && inSet.has(i - 1) ? 1 : 0) + (x < w - 1 && inSet.has(i + 1) ? 1 : 0) + (inSet.has(i - w) ? 1 : 0) + (inSet.has(i + w) ? 1 : 0);
      if (n <= 1) { inSet.delete(i); changed = true; }
    }
  }
  return [...inSet];
}

function categorise(p: PieceInput, cells: number[], bw: number, bh: number, exitAt: Set<number>): PieceCat | null {
  if (bw > 10 || bh > 10) return "large";
  let blocked = 0, water = 0, ledge = 0, grass = 0, green = 0, over = 0, overGreen = 0, door = false;
  for (const i of cells) {
    const v = p.coll[i];
    if (WATER.has(v)) water++; else if (LEDGE.has(v)) ledge++; else if (GRASS.has(v)) grass++; else if (!WALKABLE.has(v)) blocked++;
    if (p.green[i]) green++;
    if (p.over[i]) { over++; if (p.green[i]) overGreen++; }
    if (exitAt.has(i)) door = true;
  }
  const n = cells.length, half = n / 2;
  const leafy = overGreen * 2 >= over; // its top (if any) is leaves: a lamp's or a sign's top is not
  if (door && n >= 4 && blocked >= 2) return "buildings"; // a door has walls beside it (an exit at the map edge does not)
  if (water > half) return "water";
  if (ledge > 0 && ledge >= blocked) return "ledges";
  if (grass > half) return "grass";
  if (blocked > half) {
    if (bw === 1 || bh === 1) return green > half ? null : n >= 2 ? "fences" : "objects"; // a green strip: the edge of a forest
    if (green > half && leafy) return n >= 2 && (over > 0 || n >= 4) ? "trees" : null; // a tree has a top drawn over the player
    if (bw >= 3 && bh >= 3 && n >= 9) return "buildings";
    return "objects";
  }
  if (over > 0 && !leafy && blocked > 0) return "objects"; // a lamp post or sign: a solid base under a grey top
  // leaves with no trunk under them (the overlapping tops of a dense forest) are not a tree to paint
  if (green > half && over > 0 && leafy) return blocked > 0 ? "trees" : null; // a crown over its trunk is a tree
  return "details";
}

// ---- reading a loaded map -----------------------------------------------------------------------

/** FNV-1a over a tile's pixels, read straight from a chunk's pixel data. 0 = fully transparent. */
function hashIn(a: Uint32Array, stride: number, px: number, py: number): { h: number; green: boolean } {
  let h = 2166136261 >>> 0, any = false, r = 0, g = 0, b = 0, seen = 0;
  for (let y = 0; y < TILE; y++) {
    const row = (py + y) * stride + px;
    for (let x = 0; x < TILE; x++) {
      const v = a[row + x];
      if (v >>> 24) any = true;
      h ^= v; h = Math.imul(h, 16777619) >>> 0;
      if (((x | y) & 3) === 0 && v >>> 24) { r += v & 255; g += (v >>> 8) & 255; b += (v >>> 16) & 255; seen++; }
    }
  }
  return { h: any ? h || 1 : 0, green: seen > 0 && g > r * 1.08 && g > b * 1.08 };
}
function layerKeys(layer: Doc["ground"], w: number, h: number) {
  const key = new Array<number>(w * h).fill(0), green = new Array<boolean>(w * h).fill(false);
  for (let gy = 0; gy < layer.rows; gy++) for (let gx = 0; gx < layer.cols; gx++) {
    const c = layer.chunks[gy * layer.cols + gx];
    const data = c.getContext("2d", { willReadFrequently: true })!.getImageData(0, 0, c.width, c.height).data;
    const a = new Uint32Array(data.buffer, data.byteOffset, data.byteLength >> 2);
    for (let ty = 0; ty < c.height / TILE; ty++) for (let tx = 0; tx < c.width / TILE; tx++) {
      const x = gx * CHUNK_TILES + tx, y = gy * CHUNK_TILES + ty;
      if (x >= w || y >= h) continue;
      const r = hashIn(a, c.width, tx * TILE, ty * TILE);
      key[y * w + x] = r.h; green[y * w + x] = r.green;
    }
  }
  return { key, green };
}

export interface MapPieces { pieces: Piece[]; ground: GroundTile[] }
const cache = new WeakMap<Doc, { rev: string; out: MapPieces }>();
/** The pieces and plain ground tiles of a loaded map (kept until the map changes). */
export function piecesOf(d: Doc): MapPieces {
  const rev = `${d.ground.rev}:${d.over.rev}:${d.meta.width}x${d.meta.height}`;
  const had = cache.get(d);
  if (had && had.rev === rev) return had.out;
  const { width: w, height: h } = d.meta;
  const g = layerKeys(d.ground, w, h), o = layerKeys(d.over, w, h);
  const input: PieceInput = {
    w, h,
    key: g.key.map((k, i) => (k === 0 && o.key[i] === 0 ? 0 : (Math.imul(k, 31) ^ o.key[i]) >>> 0 || 1)),
    over: o.key.map((k) => k !== 0),
    coll: Array.from(d.c1.d),
    green: o.key.map((k, i) => (k ? o.green[i] : g.green[i])), // a treetop is green; a lamp or sign top is not, whatever grass it stands on
    exits: d.meta.exits,
  };
  const bg = backgroundOf(input);
  const out = { pieces: findPieces(input, bg), ground: groundTiles(input) };
  cache.set(d, { rev, out });
  return out;
}

/** A piece as a brush: its pictures and collision; its background cells are left alone. */
export function pieceStamp(d: Doc, p: { x: number; y: number; w: number; h: number; mask?: Uint8Array }, label: string): Stamp {
  const s: Stamp = { w: p.w, h: p.h, ground: [], over: [], coll: [], label, skip: p.mask ? new Uint8Array(p.w * p.h) : undefined };
  for (let yy = 0; yy < p.h; yy++) for (let xx = 0; xx < p.w; xx++) {
    const k = yy * p.w + xx, x = p.x + xx, y = p.y + yy;
    // (the cells around a piece keep their pictures, shown faded in previews; painting skips them)
    s.ground.push(d.ground.getTile(x, y)); s.over.push(d.over.getTile(x, y));
    if (p.mask && !p.mask[k]) { s.skip![k] = 1; s.coll.push(-1); } else s.coll.push(d.c1.d[y * d.meta.width + x]);
  }
  return s;
}
