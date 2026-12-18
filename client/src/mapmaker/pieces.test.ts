// Run: (cd server && npx tsx ../client/src/mapmaker/pieces.test.ts)
import { backgroundOf, findPieces, groundTiles, type PieceInput } from "./pieces";

let pass = 0, fail = 0;
const ok = (c: boolean, m: string, d?: unknown) => { if (c) pass++; else { fail++; console.error("  ✗ " + m, d === undefined ? "" : JSON.stringify(d).slice(0, 400)); } };

/** A map drawn in letters: "." grass, "T" a tree (blocked, green, top drawn over), "t" its leaves
 *  (walkable, green, over), "H" a house wall, "D" its door (an exit), "F" a fence, "~" water,
 *  "w" pond edge, "g" tall grass, "-" a path edge (walkable, rare). Same letter = same picture. */
function mapOf(rows: string[]): PieceInput {
  const h = rows.length, w = rows[0].length;
  const p: PieceInput = { w, h, key: [], over: [], coll: [], green: [], exits: [] };
  const KEY: Record<string, number> = { ".": 1, T: 2, t: 3, H: 4, D: 5, F: 6, "~": 7, w: 8, g: 9, "-": 10, R: 11, I: 12, J: 13, K: 14, L: 15, P: 16, p: 17 };
  rows.forEach((r, y) => [...r].forEach((ch, x) => {
    p.key.push(KEY[ch]);
    p.over.push(ch === "t" || ch === "p");
    p.coll.push({ ".": 0, T: 1, t: 0, H: 1, D: 0, F: 1, "~": 2, w: 10, g: 3, "-": 0, R: 1, I: 1, J: 1, K: 1, L: 1, P: 1, p: 0 }[ch]!);
    p.green.push("Ttg.".includes(ch));
    if (ch === "D") p.exits.push({ x, y });
  }));
  return p;
}

{
  const m = mapOf([
    "....................",
    "..t.......HHH.......",
    "..T.......HDH.......",
    "....................",
    "....t...............",
    "....T....FFFF.......",
    "......................".slice(0, 20),
    "...~~~..........R...",
    "...~~~..............",
    "......ggg...........",
  ]);
  const bg = backgroundOf(m);
  ok(bg[0] === 1 && bg[2 + 2 * 20] === 0, "plain grass is the background; a tree trunk is not");
  ok(bg[3 + 7 * 20] === 1, "lots of the same water is background (a lake's middle)");
  const ps = findPieces(m, bg);
  const at = (x: number, y: number) => ps.find((p) => p.x === x && p.y === y);
  const tree = at(2, 1);
  ok(!!tree && tree.cat === "trees" && tree.w === 1 && tree.h === 2 && tree.count === 2, "two identical trees: one piece, counted twice", tree);
  const house = at(10, 1);
  ok(!!house && house.cat === "buildings" && house.w === 3 && house.h === 2, "a house with a door: a building", house);
  const fence = at(9, 5);
  ok(!!fence && fence.cat === "fences" && fence.w === 4 && fence.h === 1, "a row of fence: fences", fence);
  ok(!!at(16, 7) && at(16, 7)!.cat === "objects", "a lone rock: an object");
  ok(!!at(6, 9) && at(6, 9)!.cat === "grass", "a patch of tall grass");
  ok(ps.every((p) => p.mask.length === p.w * p.h && p.mask.some(Boolean)), "every piece has a mask of its own cells");
  ok(new Set(ps.map((p) => p.sig)).size === ps.length, "and a signature of its own");
  const gt = groundTiles(m);
  ok(gt[0].coll === 0 && gt[0].count > 100, "the most used ground tile is the grass", gt[0]);
}
{
  // leaves with no trunk (the tops of a dense forest) are not offered as a tree
  const m = mapOf(["..........", "..tt......", "..tt......", "..........", "..........", "..........", "..........", "..........", "..........", ".........."]);
  ok(!findPieces(m).some((p) => p.cat === "trees"), "trunkless leaves are not a tree");
}
{
  // a town whose fence runs into the forest: the house still comes out
  const rows = Array.from({ length: 30 }, () => ".".repeat(30).split(""));
  for (let x = 0; x < 30; x++) { rows[0][x] = "T"; rows[1][x] = "T"; }        // forest along the top
  for (let y = 2; y < 12; y++) rows[y][5] = "F";                              // a fence from it
  for (let x = 6; x < 12; x++) rows[11][x] = "F";
  rows[10][12] = "H"; rows[10][13] = "I"; rows[10][14] = "J"; rows[11][12] = "K"; rows[11][13] = "D"; rows[11][14] = "L"; // the house touches the fence (each wall its own picture, as in the game)
  const m = mapOf(rows.map((r) => r.join("")));
  const house = findPieces(m).find((p) => p.cat === "buildings");
  ok(!!house && house.x === 12 && house.w === 3 && house.h === 2, "a house joined to the forest by a fence still comes out whole", house);
}
{
  // a lamp post (grey top "p" over its post "P") standing on grass beside a path edge: an object,
  // without the strip of path edge it touches
  const m = mapOf(["..........", "....p.....", "....P---..", "..........", "..........", "..........", "..........", "..........", "..........", ".........."]);
  const lamp = findPieces(m).find((x) => x.x === 4 && x.y === 1);
  ok(!!lamp && lamp.cat === "objects" && lamp.w === 1 && lamp.h === 2, "a lamp post on grass is an object, and comes without the path edge it touches", lamp);
  const edge = mapOf(["..........", "..---.....", "..........", "..........", "..........", "..........", "..........", "..........", "..........", ".........."]);
  const strip = findPieces(edge).find((x) => x.y === 1);
  ok(!!strip && strip.w === 3 && strip.cat === "details", "a piece of path edge on its own is kept whole", strip);
}
console.log(fail ? `❌ ${fail} failed, ${pass} passed` : `✅ ALL PASS — ${pass} passed, 0 failed`);
process.exit(fail ? 1 : 0);
