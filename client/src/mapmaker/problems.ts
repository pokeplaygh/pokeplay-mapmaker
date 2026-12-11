// Map Maker: checks a map for mistakes before you play it. Pure (no DOM), so it is unit-tested.
import { gget, isWalkableLand, tileInfo, type EncTable, type Grid, type MapMeta } from "./model";

export type Level = "error" | "warn" | "info";
export interface Problem { level: Level; text: string; x?: number; y?: number; fix?: string }
export interface TargetInfo { width: number; height: number; at?: (x: number, y: number) => number }
export interface CheckInput {
  meta: MapMeta; c1: Grid; c2: Grid | null; enc: EncTable | null;
  /** name -> number of every OTHER map (from the catalog) */
  names: Map<string, number>;
  /** what we know about other maps, by name (size always; collision when it has been loaded) */
  targets: Map<string, TargetInfo>;
  /** names of maps whose exits lead to this map */
  linkedFrom: string[];
  npcSprites: Set<string>;
  holes?: number; // ground tiles with no picture
  overheadEmpty?: boolean;
  isCustom: boolean;
}

export function checkMap(i: CheckInput): Problem[] {
  const out: Problem[] = [];
  const { meta: m, c1 } = i;
  const W = m.width, H = m.height;
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
  const at = (o: { x: number; y: number }) => ({ x: o.x, y: o.y });

  if (!m.name.trim()) out.push({ level: "error", text: "The map has no name." });
  else if (i.names.has(m.name) && i.names.get(m.name) !== m.number) out.push({ level: "error", text: `Another map (#${i.names.get(m.name)}) is already called "${m.name}". Exits find maps by name, so names must be unique.` });

  // ---- exits ---------------------------------------------------------------------------------------
  const exitTiles = new Map<string, number>();
  for (const e of m.exits) {
    const p = at(e);
    if (!inside(e.x, e.y)) { out.push({ level: "error", text: `An exit at ${e.x},${e.y} is outside the map.`, ...p }); continue; }
    const k = `${e.x},${e.y}`;
    exitTiles.set(k, (exitTiles.get(k) ?? 0) + 1);
    if (!e.targetMap) { out.push({ level: "error", text: `The exit at ${k} has no target map.`, ...p }); continue; }
    const self = e.targetMap === m.name;
    const t = self ? { width: W, height: H, at: (x: number, y: number) => gget(c1, x, y) } : i.targets.get(e.targetMap);
    if (!self && !i.names.has(e.targetMap)) { out.push({ level: "error", text: `The exit at ${k} leads to "${e.targetMap}", and no map has that name.`, ...p }); continue; }
    if (t) {
      if (e.tarX < 0 || e.tarY < 0 || e.tarX >= t.width || e.tarY >= t.height)
        out.push({ level: "error", text: `The exit at ${k} lands at ${e.tarX},${e.tarY}, outside "${e.targetMap}" (${t.width}×${t.height}).`, ...p });
      else if (t.at) {
        const v = t.at(e.tarX, e.tarY);
        if (tileInfo(v).walk === "solid") out.push({ level: "warn", text: `The exit at ${k} lands on a ${tileInfo(v).name.toLowerCase()} tile in "${e.targetMap}" (${e.tarX},${e.tarY}). The player would be stuck in it.`, ...p });
      }
    }
    const v = gget(c1, e.x, e.y);
    if (tileInfo(v).walk === "solid") out.push({ level: "warn", text: `The exit at ${k} is on a ${tileInfo(v).name.toLowerCase()} tile, so nobody can step onto it.`, ...p });
    for (const c of e.conditions) if (c.type === 2 && !String(c.param1 ?? "").trim()) out.push({ level: "warn", text: `The exit at ${k} asks for a badge but names none.`, ...p });
  }
  for (const [k, n] of exitTiles) if (n > 1) {
    const [x, y] = k.split(",").map(Number);
    const sameConds = new Set(m.exits.filter((e) => e.x === x && e.y === y).map((e) => JSON.stringify(e.conditions)));
    if (sameConds.size < n) out.push({ level: "warn", text: `${n} exits share tile ${k} with the same conditions; only the first is used.`, x, y });
  }
  if (!m.exits.length) out.push({ level: i.isCustom ? "warn" : "info", text: "This map has no exits, so there is no way out of it (except fly or teleport)." });
  if (i.isCustom && !i.linkedFrom.length) out.push({ level: "info", text: "No other map has an exit leading here yet. Players can only reach it once you add one (open a map and place an exit to this one).", fix: "link" });

  if (m.diveMap) {
    const t = i.targets.get(m.diveMap.mapName);
    if (!i.names.has(m.diveMap.mapName) && m.diveMap.mapName !== m.name) out.push({ level: "error", text: `The Dive target "${m.diveMap.mapName}" is not a map.` });
    else if (t && (m.diveMap.x < 0 || m.diveMap.y < 0 || m.diveMap.x >= t.width || m.diveMap.y >= t.height)) out.push({ level: "error", text: `The Dive target ${m.diveMap.x},${m.diveMap.y} is outside "${m.diveMap.mapName}".` });
    if (!c1.d.some((v) => v === 12 || v === 15)) out.push({ level: "info", text: "A Dive target is set, but no tile is a Dive spot or Surface spot." });
  } else if (c1.d.some((v) => v === 12)) out.push({ level: "warn", text: "There are Dive-spot tiles, but no Dive target (Map tab → Dive target)." });

  // ---- NPCs ----------------------------------------------------------------------------------------
  const npcAt = new Map<string, number>();
  for (const n of m.npcs) {
    const p = at(n); const k = `${n.x},${n.y}`;
    if (!inside(n.x, n.y)) { out.push({ level: "error", text: `NPC "${n.name || n.npcType}" at ${k} is outside the map.`, ...p }); continue; }
    if (!i.npcSprites.has(n.npcType) && !i.npcSprites.has(n.npcType.charAt(0).toUpperCase() + n.npcType.slice(1)))
      out.push({ level: "error", text: `NPC "${n.name || "(no name)"}" at ${k} uses sprite "${n.npcType}", which does not exist. It would not appear in the game.`, ...p });
    if (n.isTrainer && !n.name.trim()) out.push({ level: "warn", text: `The trainer at ${k} has no name.`, ...p });
    if (!n.isTrainer && !n.customFunction && !n.dialogue.some((d) => d.trim())) out.push({ level: "info", text: `NPC "${n.name || n.npcType}" at ${k} has nothing to say.`, ...p });
    if (n.isGymLeader && !n.isTrainer) out.push({ level: "warn", text: `"${n.name}" at ${k} is marked gym leader but not trainer, so it cannot battle.`, ...p });
    if (!n.conditions.length) npcAt.set(k, (npcAt.get(k) ?? 0) + 1);
    if (exitTiles.has(k)) out.push({ level: "warn", text: `NPC "${n.name || n.npcType}" stands on the exit at ${k} and blocks it.`, ...p });
  }
  for (const [k, n] of npcAt) if (n > 1) { const [x, y] = k.split(",").map(Number); out.push({ level: "warn", text: `${n} NPCs without conditions stand on ${k}; only one is shown.`, x, y }); }

  // ---- other objects ------------------------------------------------------------------------------
  for (const s of m.signs) {
    if (!inside(s.x, s.y)) out.push({ level: "error", text: `A sign at ${s.x},${s.y} is outside the map.`, ...at(s) });
    else if (!s.customFunction && !s.messages.some((t) => t.trim())) out.push({ level: "warn", text: `The sign at ${s.x},${s.y} has no text.`, ...at(s) });
  }
  for (const msg of m.messages) {
    if (!inside(msg.x, msg.y)) out.push({ level: "error", text: `A message at ${msg.x},${msg.y} is outside the map.`, ...at(msg) });
    else if (!exitTiles.has(`${msg.x},${msg.y}`)) out.push({ level: "info", text: `The message at ${msg.x},${msg.y} is not on an exit. The game only shows these when a locked exit stops the player.`, ...at(msg) });
    else if (!msg.message.trim()) out.push({ level: "warn", text: `The message at ${msg.x},${msg.y} is empty.`, ...at(msg) });
  }
  for (const [list, what] of [[m.shops, "Mart counter"], [m.pcs, "PC"], [m.casinos, "slot machine"]] as const)
    for (const o of list) if (!inside(o.x, o.y)) out.push({ level: "error", text: `A ${what} at ${o.x},${o.y} is outside the map.`, ...at(o) });
  for (const o of m.collisionOverrides) {
    if (!inside(o.x, o.y)) out.push({ level: "error", text: `A collision switch at ${o.x},${o.y} is outside the map.`, ...at(o) });
    if (!o.conditions.length) out.push({ level: "info", text: `The collision switch at ${o.x},${o.y} has no conditions, so it always applies. Painting the collision directly is simpler.`, ...at(o) });
  }
  for (const [x, y] of m.rockSpots ?? []) {
    if (!inside(x, y)) out.push({ level: "error", text: `A mining rock spot at ${x},${y} is outside the map.`, x, y });
    else if (!isWalkableLand(gget(c1, x, y))) out.push({ level: "warn", text: `The mining rock spot at ${x},${y} is not on walkable ground.`, x, y });
  }

  // ---- wild Pokémon --------------------------------------------------------------------------------
  const has = (pred: (v: number) => boolean) => c1.d.some(pred) || (i.c2?.d.some(pred) ?? false);
  const grass = has((v) => v === 3 || v === 17), water = has((v) => [2, 9, 12, 14, 15, 22, 23, 24, 25].includes(v));
  if (grass && !i.enc?.grass?.length) out.push({ level: "warn", text: "The map has tall grass but no grass Pokémon (Wild tab), so nothing appears in it.", fix: "wild" });
  if (water && !i.enc?.surf?.length && !i.enc?.fish?.length) out.push({ level: "info", text: "The map has water but no surf or fishing Pokémon.", fix: "wild" });
  if (i.enc?.grass?.length && !grass) out.push({ level: "info", text: "Grass Pokémon are set, but the map has no tall-grass tiles." });
  for (const kind of ["grass", "surf", "fish"] as const) for (const r of i.enc?.[kind] ?? []) {
    if (r.min > r.max) out.push({ level: "error", text: `Wild ${kind}: ${r.species} has min level ${r.min} above max ${r.max}.` });
    if (r.min < 1 || r.max > 100) out.push({ level: "error", text: `Wild ${kind}: ${r.species} levels must be 1-100.` });
  }

  // ---- pictures ------------------------------------------------------------------------------------
  if (i.holes) out.push({ level: i.isCustom ? "warn" : "info", text: `${i.holes} tile${i.holes === 1 ? " has" : "s have"} no ground picture; they show as black in the game.`, fix: "holes" });
  if (!c1.d.some((v) => isWalkableLand(v))) out.push({ level: "error", text: "No tile is walkable." });

  const order: Record<Level, number> = { error: 0, warn: 1, info: 2 };
  return out.sort((a, b) => order[a.level] - order[b.level]);
}
