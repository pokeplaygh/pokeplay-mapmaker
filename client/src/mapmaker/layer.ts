// One picture layer of a map (ground = layer 1, overhead = layer 2), held as the same 2048px chunks
// the game loads, so saving is just "encode every chunk". All edits are per 32px tile.
import { CHUNK_PX, CHUNK_TILES, TILE } from "./model";

export type TilePx = ImageData | null; // null = fully transparent

function mkCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement("canvas");
  c.width = Math.max(1, w); c.height = Math.max(1, h);
  return c;
}
const ctx2d = (c: HTMLCanvasElement) => c.getContext("2d", { willReadFrequently: true })!;

export class Layer {
  cols: number; rows: number;
  chunks: HTMLCanvasElement[];
  /** bumped on every change: views use it to know a redraw is needed */
  rev = 0;
  constructor(public w: number, public h: number) {
    this.cols = Math.ceil(w / CHUNK_TILES); this.rows = Math.ceil(h / CHUNK_TILES);
    this.chunks = [];
    for (let gy = 0; gy < this.rows; gy++) for (let gx = 0; gx < this.cols; gx++)
      this.chunks.push(mkCanvas(Math.min(CHUNK_PX, w * TILE - gx * CHUNK_PX), Math.min(CHUNK_PX, h * TILE - gy * CHUNK_PX)));
  }
  private at(x: number, y: number) {
    const gx = Math.floor(x / CHUNK_TILES), gy = Math.floor(y / CHUNK_TILES);
    return { c: this.chunks[gy * this.cols + gx], px: (x - gx * CHUNK_TILES) * TILE, py: (y - gy * CHUNK_TILES) * TILE };
  }
  inside(x: number, y: number) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }

  getTile(x: number, y: number): TilePx {
    if (!this.inside(x, y)) return null;
    const { c, px, py } = this.at(x, y);
    const d = ctx2d(c).getImageData(px, py, TILE, TILE);
    const a = d.data;
    for (let i = 3; i < a.length; i += 4) if (a[i]) return d;
    return null;
  }
  putTile(x: number, y: number, t: TilePx) {
    if (!this.inside(x, y)) return;
    const { c, px, py } = this.at(x, y);
    const g = ctx2d(c);
    if (t) g.putImageData(t, px, py); else g.clearRect(px, py, TILE, TILE);
    this.rev++;
  }
  /** Draw an image's tile-aligned piece (sx,sy in px) into tile x,y, replacing what was there. */
  blitFrom(src: CanvasImageSource, sx: number, sy: number, x: number, y: number) {
    if (!this.inside(x, y)) return;
    const { c, px, py } = this.at(x, y);
    const g = ctx2d(c);
    g.clearRect(px, py, TILE, TILE);
    g.drawImage(src, sx, sy, TILE, TILE, px, py, TILE, TILE);
    this.rev++;
  }

  /** Paint a chunk image (as loaded from the server) into place. */
  setChunk(slot: number, img: CanvasImageSource) {
    const c = this.chunks[slot];
    if (!c) return;
    const g = ctx2d(c);
    g.clearRect(0, 0, c.width, c.height);
    g.drawImage(img, 0, 0);
    this.rev++;
  }

  /** Draw the part of the layer inside the world rect (px) onto ctx at scale s, offset ox,oy. */
  draw(g: CanvasRenderingContext2D, vx: number, vy: number, vw: number, vh: number, s: number, ox: number, oy: number) {
    for (let gy = 0; gy < this.rows; gy++) for (let gx = 0; gx < this.cols; gx++) {
      const c = this.chunks[gy * this.cols + gx];
      const x0 = gx * CHUNK_PX, y0 = gy * CHUNK_PX;
      if (x0 > vx + vw || y0 > vy + vh || x0 + c.width < vx || y0 + c.height < vy) continue;
      g.drawImage(c, ox + x0 * s, oy + y0 * s, c.width * s, c.height * s);
    }
  }

  isEmpty(): boolean {
    for (const c of this.chunks) {
      const a = ctx2d(c).getImageData(0, 0, c.width, c.height).data;
      for (let i = 3; i < a.length; i += 4) if (a[i]) return false;
    }
    return true;
  }
  /** Tiles whose pixels are not fully opaque (they show as black holes in the game's ground). */
  holes(): { x: number; y: number }[] {
    const out: { x: number; y: number }[] = [];
    for (let gy = 0; gy < this.rows; gy++) for (let gx = 0; gx < this.cols; gx++) {
      const c = this.chunks[gy * this.cols + gx];
      const a = ctx2d(c).getImageData(0, 0, c.width, c.height).data;
      const tw = c.width / TILE, th = c.height / TILE;
      for (let ty = 0; ty < th; ty++) for (let tx = 0; tx < tw; tx++) {
        let empty = 0;
        for (let yy = 0; yy < TILE && !empty; yy += 4) for (let xx = 0; xx < TILE; xx += 4) {
          if (a[((ty * TILE + yy) * c.width + tx * TILE + xx) * 4 + 3] < 8) { empty = 1; break; }
        }
        if (empty) out.push({ x: gx * CHUNK_TILES + tx, y: gy * CHUNK_TILES + ty });
      }
    }
    return out;
  }

  /** A copy of this layer at a new size; content moves by (dx,dy) tiles. */
  resized(w: number, h: number, dx: number, dy: number): Layer {
    const out = new Layer(w, h);
    for (let gy = 0; gy < out.rows; gy++) for (let gx = 0; gx < out.cols; gx++) {
      const c = out.chunks[gy * out.cols + gx];
      const g = ctx2d(c);
      // draw every old chunk that overlaps this new chunk
      for (let oy = 0; oy < this.rows; oy++) for (let ox = 0; ox < this.cols; ox++) {
        const src = this.chunks[oy * this.cols + ox];
        g.drawImage(src, (ox * CHUNK_TILES + dx) * TILE - gx * CHUNK_PX, (oy * CHUNK_TILES + dy) * TILE - gy * CHUNK_PX);
      }
    }
    return out;
  }
  clone(): Layer { return this.resized(this.w, this.h, 0, 0); }

  /** Every chunk as base64 PNG, keyed "<layer>_<slot>" for the save API. */
  async toPngs(layerNo: 1 | 2): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (let i = 0; i < this.chunks.length; i++) {
      const blob: Blob = await new Promise((res, rej) => this.chunks[i].toBlob((b) => (b ? res(b) : rej(new Error("PNG encode failed"))), "image/png"));
      const bytes = new Uint8Array(await blob.arrayBuffer());
      let bin = "";
      for (let j = 0; j < bytes.length; j += 0x8000) bin += String.fromCharCode(...bytes.subarray(j, j + 0x8000));
      out[`${layerNo}_${i}`] = btoa(bin);
    }
    return out;
  }
}

/** A fast fingerprint of a tile's pixels (to find identical tiles). 0 = empty. */
export function tileHash(t: TilePx): number {
  if (!t) return 0;
  const u = new Uint32Array(t.data.buffer, t.data.byteOffset, t.data.byteLength >> 2);
  let h = 2166136261 >>> 0;
  for (let i = 0; i < u.length; i++) { h ^= u[i]; h = Math.imul(h, 16777619) >>> 0; }
  return h || 1;
}

/** Load one chunk picture. Resolves null when the server has none (a 404 or a page that is not an image). */
export async function loadChunk(url: string): Promise<ImageBitmap | null> {
  try {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok || !(r.headers.get("content-type") ?? "").startsWith("image/")) return null;
    return await createImageBitmap(await r.blob());
  } catch { return null; }
}
