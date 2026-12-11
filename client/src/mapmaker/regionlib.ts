// Map Maker: the region library. Every piece (tree, house, fence, pond…) of every map of a region,
// found once (it takes a minute) and kept on this PC (IndexedDB), the same piece on many maps shown
// once. A piece is remembered by where it came from: picking one loads that map and takes it.
import type { MapHead } from "./api";
import { Doc } from "./doc";
import { stampPreview } from "./view";
import { piecesOf, pieceStamp, type PieceCat } from "./pieces";

export interface RegionPiece {
  map: number; mapName: string; x: number; y: number; w: number; h: number; mask: string;
  cat: PieceCat; name: string;
  count: number; maps: number;   // how often, and on how many maps
  thumb: string;                 // PNG at the pictures' own size (shown 2x, crisp)
}
export interface RegionLib { region: string; indoors: boolean; built: number; mapCount: number; pieces: RegionPiece[] }

const VERSION = 5; // bump when the piece finder changes, so old collections are rebuilt
const libKey = (region: string, indoors: boolean) => `v${VERSION}:${region}:${indoors ? "in" : "out"}`;
const MAX_SIDE = 12; // bigger finds (whole areas) stay in the per-map view

// ---- IndexedDB (a few MB of thumbnails: too big for localStorage) --------------------------------
function db(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open("pokeplay-mapmaker", 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains("regionlib")) r.result.createObjectStore("regionlib"); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
export async function loadRegionLib(region: string, indoors: boolean): Promise<RegionLib | null> {
  try {
    const d = await db();
    return await new Promise((res) => {
      const q = d.transaction("regionlib").objectStore("regionlib").get(libKey(region, indoors));
      q.onsuccess = () => res((q.result as RegionLib) ?? null); q.onerror = () => res(null);
    });
  } catch { return null; }
}
async function storeRegionLib(lib: RegionLib) {
  const d = await db();
  await new Promise<void>((res, rej) => {
    const t = d.transaction("regionlib", "readwrite");
    t.objectStore("regionlib").put(lib, libKey(lib.region, lib.indoors));
    t.oncomplete = () => res(); t.onerror = () => rej(t.error);
  });
}

/** The maps a region collection reads: the region's maps with pictures, outdoors or indoors. */
export function regionMaps(all: MapHead[], region: string, indoors: boolean): MapHead[] {
  return all.filter((m) => m.region === region && !m.missing && m.texCols > 0 && !!m.isIndoors === indoors && !m.isUnderwater);
}

/** Read every map of the region and gather its pieces. `progress(done, total, name)`; `stop()` ends it early. */
export async function buildRegionLib(all: MapHead[], region: string, indoors: boolean,
  progress: (done: number, total: number, name: string) => void, stop: () => boolean): Promise<RegionLib> {
  const maps = regionMaps(all, region, indoors);
  const found = new Map<string, RegionPiece & { mapSet: Set<number> }>();
  let done = 0;
  for (const head of maps) {
    if (stop()) break;
    progress(done, maps.length, head.name);
    try {
      const d = await Doc.load(head.number, undefined, { wild: false });
      for (const p of piecesOf(d).pieces) {
        if (p.cat === "large" || p.w > MAX_SIDE || p.h > MAX_SIDE) continue;
        const had = found.get(p.sig);
        if (had) { had.count += p.count; had.mapSet.add(head.number); continue; }
        const thumb = stampPreview(pieceStamp(d, p, p.name), false).toDataURL("image/png");
        found.set(p.sig, { map: head.number, mapName: head.name, x: p.x, y: p.y, w: p.w, h: p.h, mask: Array.from(p.mask).join(""),
          cat: p.cat, name: p.name, count: p.count, maps: 1, thumb, mapSet: new Set([head.number]) });
      }
    } catch { /* a map that will not load is skipped */ }
    done++;
    await new Promise((r) => setTimeout(r, 0)); // let the page breathe (progress bar, Cancel)
  }
  progress(done, maps.length, "");
  // pieces found on many maps are the region's usual ones: they come first
  const pieces = [...found.values()].map(({ mapSet, ...p }) => ({ ...p, maps: mapSet.size }))
    .sort((a, b) => b.maps - a.maps || b.count - a.count || a.w * a.h - b.w * b.h);
  const lib: RegionLib = { region, indoors, built: Date.now(), mapCount: done, pieces };
  if (!stop()) await storeRegionLib(lib);
  return lib;
}
