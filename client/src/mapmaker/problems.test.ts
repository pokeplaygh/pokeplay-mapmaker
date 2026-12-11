// Run: (cd server && npx tsx ../client/src/mapmaker/problems.test.ts)
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkMap, type CheckInput } from "./problems";
import { emptyMeta, grid, gridFrom, newNpc, parseMap } from "./model";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string, d?: unknown) => { if (c) pass++; else { fail++; console.error("  ✗ " + m, d === undefined ? "" : JSON.stringify(d).slice(0, 400)); } };

const base = (): CheckInput => {
  const meta = emptyMeta(10000, "Test Town", 10, 10);
  meta.exits.push({ x: 0, y: 5, targetMap: "Pallet Town", tarX: 5, tarY: 5, conditions: [] });
  return {
    meta, c1: grid(10, 10, 0), c2: null, enc: null,
    names: new Map([["Pallet Town", 1], ["Test Town", 10000]]),
    targets: new Map([["Pallet Town", { width: 52, height: 54, at: (x: number) => (x === 0 ? 1 : 0) }]]),
    linkedFrom: ["Pallet Town"], npcSprites: new Set(["Lass", "Shopkeeper"]), isCustom: true,
  };
};
const has = (ps: { text: string }[], re: RegExp) => ps.some((p) => re.test(p.text));

ok(checkMap(base()).filter((p) => p.level !== "info").length === 0, "a simple good map has no errors or warnings", checkMap(base()));

let i = base(); i.meta.exits[0].targetMap = "Nowhere";
ok(has(checkMap(i), /no map has that name/), "unknown exit target");
i = base(); i.meta.exits[0].tarX = 60;
ok(has(checkMap(i), /outside "Pallet Town"/), "exit lands outside the target");
i = base(); i.meta.exits[0].tarX = 0;
ok(has(checkMap(i), /stuck/), "exit lands on a solid tile");
i = base(); i.c1.d[5 * 10 + 0] = 1;
ok(has(checkMap(i), /nobody can step onto it/), "exit on a wall");
i = base(); i.meta.exits = [];
ok(checkMap(i).some((p) => p.level === "warn" && /no exits/.test(p.text)), "custom map without exits warns");
i = base(); i.linkedFrom = [];
ok(has(checkMap(i), /No other map has an exit leading here/), "unreachable custom map");
i = base(); i.names.set("Test Town", 3);
ok(checkMap(i)[0].level === "error" && has(checkMap(i), /already called/), "duplicate name is an error, listed first");
i = base(); i.meta.npcs.push({ ...newNpc(3, 3, 0), npcType: "Nope" });
ok(has(checkMap(i), /does not exist/), "missing NPC sprite");
i = base(); i.meta.npcs.push({ ...newNpc(3, 3, 0), npcType: "Lass", isTrainer: true, name: "" });
ok(has(checkMap(i), /trainer at 3,3 has no name/), "unnamed trainer");
i = base(); i.meta.npcs.push({ ...newNpc(0, 5, 0), npcType: "Lass" });
ok(has(checkMap(i), /blocks it/), "NPC standing on an exit");
i = base(); i.c1.d[0] = 3;
ok(has(checkMap(i), /tall grass but no grass/), "grass without a wild table");
i.enc = { grass: [{ species: "pidgey", min: 5, max: 3, rarity: "Common" }] };
ok(!has(checkMap(i), /tall grass but no grass/) && has(checkMap(i), /min level 5 above max 3/), "wild table present; bad level range caught");
i = base(); i.c1.d[0] = 12;
ok(has(checkMap(i), /no Dive target/), "dive spots without a dive target");
i = base(); i.meta.messages.push({ x: 4, y: 4, message: "Locked", conditions: [] });
ok(has(checkMap(i), /not on an exit/), "message away from an exit");
i = base(); i.holes = 3;
ok(has(checkMap(i), /3 tiles have no ground picture/), "holes in the ground picture");
i = base(); i.c1 = grid(10, 10, 1);
ok(has(checkMap(i), /No tile is walkable/), "nothing walkable");

// every original map: the checker must not crash, and must find no "no map has that name" errors
// beyond the targets that really are missing from the data (83 exits, known)
const MAPS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../public/maps");
const index: Record<string, number> = JSON.parse(fs.readFileSync(path.join(MAPS, "index.json"), "utf8"));
const names = new Map(Object.entries(index));
const sizes = new Map<string, { width: number; height: number }>();
const all = Object.values(index).map((n) => parseMap(JSON.parse(fs.readFileSync(path.join(MAPS, `map${n}.json`), "utf8"))));
for (const m of all) sizes.set(m.meta.name, { width: m.meta.width, height: m.meta.height });
let crashes = 0, unknownTargets = 0, errorsTotal = 0;
const npcSprites = new Set(fs.readdirSync(path.resolve(MAPS, "../npcs")).map((f) => f.replace(/\.png$/, "")));
for (const m of all) {
  try {
    const ps = checkMap({ meta: m.meta, c1: m.c1, c2: m.c2, enc: null, names, targets: sizes, linkedFrom: [], npcSprites, isCustom: false });
    unknownTargets += ps.filter((p) => /no map has that name/.test(p.text)).length;
    errorsTotal += ps.filter((p) => p.level === "error").length;
  } catch (e) { crashes++; if (crashes < 3) console.error(m.meta.name, e); }
}
ok(crashes === 0, "checker runs on every original map");
ok(unknownTargets === 83, `unknown exit targets in the original data = 83 (got ${unknownTargets})`);
console.log(`  original maps: ${errorsTotal} errors in all (the original data's own gaps)`);
ok(gridFrom([[0]], 1, 1).d[0] === 0, "sanity");

console.log(`\n${fail === 0 ? "✅ ALL PASS" : "❌ FAIL"} — ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
