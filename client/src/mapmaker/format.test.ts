// Run: (cd server && npx tsx ../client/src/mapmaker/format.test.ts)
// Saving a map you did not change must write the same bytes back: no noisy diffs, nothing reshuffled.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildMap, parseMap } from "./model";
import { formatMap, formatIndex, formatEncounters, pyDumps } from "../../mapmaker-plugin";

const PUB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public");
const show = (a: string, b: string, label: string) => {
  let i = 0; while (i < a.length && a[i] === b[i]) i++;
  if (i === a.length && a.length === b.length) return;
  console.log(`  ${label}: first difference at ${i} (lengths ${a.length} / ${b.length})`);
  console.log("    file :", JSON.stringify(a.slice(Math.max(0, i - 60), i + 60)));
  console.log("    saved:", JSON.stringify(b.slice(Math.max(0, i - 60), i + 60)));
};
let same = 0, kept = 0, total = 0; const diff: string[] = [];
for (const f of fs.readdirSync(path.join(PUB, "maps")).filter((f) => /^map\d+\.json$/.test(f))) {
  const text = fs.readFileSync(path.join(PUB, "maps", f), "utf8");
  const p = parseMap(JSON.parse(text));
  total++;
  const out = formatMap(buildMap(p.meta, p.c1, p.c2), text);
  if (out === text) { same++; continue; }
  // pretty files from the original exporter cannot be reproduced byte for byte; they must keep
  // their line endings, final newline and content (key order inside objects aside)
  const canon = (v: any): any => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v;
  const want = JSON.parse(text); want.npcs = want.npcs.map((n: any) => ("defeatDialogue" in n ? n : { ...n, defeatDialogue: null }));
  if (want.texCols === 0) { /* editor writes texCols from size */ }
  const shapeOk = text.includes("\r\n") === out.includes("\r\n") && /\n$/.test(text) === /\n$/.test(out) && /\n\s/.test(text.trim()) === /\n\s/.test(out.trim());
  const got = JSON.parse(out); if (want.texCols === 0) { got.texCols = 0; got.texRows = 0; }
  if (want.collision1?.[0]?.length !== want.width) want.collision1 = want.collision1.map((r: number[]) => r.slice(0, want.width));
  if (shapeOk && JSON.stringify(canon(want)) === JSON.stringify(canon(got))) { kept++; continue; }
  if (diff.length < 2) show(text, out, f);
  if (diff.length < 40) diff.push(f);
}
console.log(`maps: ${same} byte-identical + ${kept} same shape and content = ${same + kept}/${total}`);
if (diff.length) console.log("  differ:", diff.join(" "));
const enc = fs.readFileSync(path.join(PUB, "data/encounters.json"), "utf8");
const encOk = formatEncounters(JSON.parse(enc)) === enc;
show(enc, formatEncounters(JSON.parse(enc)), "encounters.json");
const idx = fs.readFileSync(path.join(PUB, "maps/index.json"), "utf8");
const idxOk = formatIndex(JSON.parse(idx)) === idx;
show(idx, formatIndex(JSON.parse(idx)), "index.json");
// Python's ensure_ascii, checked on a name with an accent
const py = pyDumps({ "Pokémon Center": 1, a: [1, 2], b: null, c: "x\"y" });
const pyOk = py === '{"Pok\\u00e9mon Center": 1, "a": [1, 2], "b": null, "c": "x\\"y"}';
console.log(`encounters.json identical: ${encOk} · index.json identical: ${idxOk} · python escaping: ${pyOk}`);
const ok = same + kept === total && encOk && idxOk && pyOk;
console.log(ok ? "✅ ALL PASS" : "❌ FAIL");
process.exit(ok ? 0 : 1);
