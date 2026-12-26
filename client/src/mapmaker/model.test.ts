// Map Maker model tests. Run: npx tsx client/src/mapmaker/model.test.ts (from the repo root)
// The big one: every real map in the game is read into the editor's model and written back, and the
// result must be the same map (same keys, same values) — so opening and saving a map can never
// quietly change or drop anything the game reads.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  buildMap, chunkRects, condInfo, emptyMeta, gget, grid, gridFrom, parseMap, resizeGrid, resizeOffset, shiftObjects, tileInfo, TILE_INFO,
} from "./model";
import { formatMap, checkMapShape } from "../../mapmaker-plugin";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string, d?: unknown) => { if (c) pass++; else { fail++; console.error("  ✗ " + m, d === undefined ? "" : JSON.stringify(d).slice(0, 300)); } };

const MAPS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public/maps");
const files = fs.readdirSync(MAPS).filter((f) => /^map\d+\.json$/.test(f));
let same = 0, worst: string[] = [];
for (const f of files) {
  const raw = JSON.parse(fs.readFileSync(path.join(MAPS, f), "utf8"));
  const { meta, c1, c2 } = parseMap(raw);
  const back = buildMap(meta, c1, c2);
  // the editor always writes texCols/texRows from the size; originals with 0/0 (no images) differ there only
  const want = { ...raw }; const got: any = { ...back };
  if (raw.texCols === 0 && raw.texRows === 0) { got.texCols = 0; got.texRows = 0; }
  // map5001 has rows one wider than its width: the editor trims them to the declared width
  // 5 Spear Pillar maps leave defeatDialogue out of some NPCs; the editor writes null. The game reads
  // it as `npc.defeatDialogue?.length`, so absent and null are the same thing to it.
  want.npcs = (raw.npcs ?? []).map((n: any) => ("defeatDialogue" in n ? n : { ...n, defeatDialogue: null }));
  if (raw.collision1?.[0]?.length !== raw.width) { want.collision1 = raw.collision1.map((r: number[]) => r.slice(0, raw.width)); }
  // compare by content: key ORDER inside objects is free (the game reads by key; 29 maps write a
  // condition as {type, param1, isNot} where the rest use {type, isNot, param1})
  const canon = (v: any): any => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
  const a = JSON.stringify(canon(want)), b = JSON.stringify(canon(got));
  if (a === b) same++;
  else if (worst.length < 5) {
    const ka = Object.keys(want), kb = Object.keys(got);
    const diffKey = ka.find((k) => JSON.stringify(canon(want[k])) !== JSON.stringify(canon(got[k]))) ?? kb.find((k) => !(k in want));
    worst.push(`${f} (${raw.name}): first difference in "${diffKey}": ${JSON.stringify(want[diffKey!]).slice(0, 120)} vs ${JSON.stringify(got[diffKey!]).slice(0, 120)}`);
  }
  // and the file text the plugin writes must parse back to the same thing
  if (f === "map1.json" || f === "map16.json") ok(JSON.stringify(JSON.parse(formatMap(back))) === JSON.stringify(back), `formatMap round-trips ${f}`);
}
ok(same === files.length, `every map survives open → save unchanged (${same}/${files.length})`, worst);
console.log(`  maps round-tripped: ${same}/${files.length}`);

// collision legend covers every value the game defines
for (let v = 0; v <= 28; v++) ok(!tileInfo(v).name.startsWith("Unknown"), `collision ${v} has a name`);
ok(tileInfo(227).walk === "solid", "unknown collision values read as solid (as in the game)");
ok(new Set(TILE_INFO.map((t) => t.v)).size === TILE_INFO.length, "no collision value listed twice");
for (const t of [1, 2, 3, 4, 7, 8, 9, 10, 13, 14, 15, 16, 17, 18, 19, 20, 24, 25, 26, 27]) ok(!condInfo(t).label.startsWith("Unknown"), `condition ${t} has a label`);

// chunks: 64-tile pieces, remainder last; the same numbers the original maps use
const r1 = chunkRects(52, 84); // Route 1: 1x2
ok(r1.length === 2 && r1[0].w === 1664 && r1[0].h === 2048 && r1[1].h === 640 && r1[1].slot === 1, "Route 1 chunks: 1664x2048 + 1664x640", r1);
const r3 = chunkRects(129, 45); // Route 3: 3x1, last column 32px
ok(r3.length === 3 && r3[2].w === 32 && r3[2].x === 4096, "Route 3 chunks end in a 32px column", r3);
const vf = chunkRects(78, 85); // Viridian Forest 2x2
ok(vf.map((r) => `${r.slot}:${r.w}x${r.h}`).join(" ") === "0:2048x2048 1:448x2048 2:2048x672 3:448x672", "Viridian Forest chunk sizes", vf);
let worstGrid = "";
for (const f of files.slice(0, 1240)) {
  const raw = JSON.parse(fs.readFileSync(path.join(MAPS, f), "utf8"));
  if (!raw.texCols) continue;
  if (raw.texCols !== Math.ceil(raw.width / 64) || raw.texRows !== Math.ceil(raw.height / 64)) { worstGrid ||= `${f} ${raw.width}x${raw.height} -> ${raw.texCols}x${raw.texRows}`; }
}
ok(!worstGrid, "every original map's image grid follows texCols = ceil(width/64)", worstGrid);

// resize keeps content where the anchor says and moves objects with it
const g = grid(4, 3, 0); g.d[0] = 5; g.d[11] = 7;
const o = resizeOffset(4, 3, 6, 5, 1, 1); // anchor bottom-right: grow left/up
const g2 = resizeGrid(g, 6, 5, o.dx, o.dy, 1);
ok(o.dx === 2 && o.dy === 2 && gget(g2, 2, 2) === 5 && gget(g2, 5, 4) === 7 && gget(g2, 0, 0) === 1, "resize anchored bottom-right", { o, d: Array.from(g2.d) });
const meta = emptyMeta(10000, "Test", 4, 3);
meta.npcs.push({ x: 0, y: 0 } as any, { x: 3, y: 2 } as any);
const dropped = shiftObjects(meta, -1, 0, 3, 3);
ok(dropped === 1 && meta.npcs.length === 1 && meta.npcs[0].x === 2, "shrinking drops objects that fall off and moves the rest", meta.npcs);
ok(gget(gridFrom([[1, 2], [3, 4]], 2, 2), 1, 1) === 4 && gget(g, -1, 0) === 1, "grid read; outside reads solid");

// the plugin's shape check accepts a fresh map and refuses broken ones
const fresh = buildMap(emptyMeta(10000, "Fresh", 10, 8), grid(10, 8, 0), null);
ok(checkMapShape(fresh) === null, "a new empty map passes the save check", checkMapShape(fresh));
ok(checkMapShape({ ...fresh, collision1: [[0]] }) !== null, "a grid of the wrong size is refused");
ok(checkMapShape({ ...fresh, name: " x" }) !== null, "a name with a leading space is refused");
ok(checkMapShape({ ...fresh, exits: [{ x: 0, y: 0, targetMap: "" }] }) !== null, "an exit without a target is refused");

console.log(`\n${fail === 0 ? "✅ ALL PASS" : "❌ FAIL"} — ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
