// Map Maker — the map format, in one place. Everything here mirrors what the GAME reads (see the
// file references); the editor writes nothing the game does not understand, and keeps every field it
// does not edit exactly as it found it (unknown keys ride along in `extra`).
import { MapTile, isWalkable } from "@pn/shared";

export const TILE = 32;          // shared TILE_SIZE
export const CHUNK_TILES = 64;   // image chunks are at most 2048px = 64 tiles (texCols = ceil(w/64))
export const CHUNK_PX = TILE * CHUNK_TILES;
export const CUSTOM_FROM = 10000; // new maps get numbers from here up (originals stop at 6001)

export interface Cond { type: number; isNot: boolean; param1: string | number | null }
export interface Exit { x: number; y: number; targetMap: string; tarX: number; tarY: number; conditions: Cond[] }
export interface Npc {
  x: number; y: number; direction: Dir; npcType: string; isTrainer: boolean; name: string;
  dialogue: string[]; number: number; isGymLeader: boolean; defeatDialogue: string[] | null;
  questId: number; customFunction: string | null; conditions: Cond[];
}
export interface Spot { x: number; y: number; conditions: Cond[] }                       // shops, pcs
export interface Message { x: number; y: number; message: string; conditions: Cond[] }
export interface Sign { x: number; y: number; messages: string[]; title: string; customFunction: string | null; conditions: Cond[] }
export interface Override { x: number; y: number; value: number; conditions: Cond[] }
export interface Casino { x: number; y: number }
export interface DiveMap { x: number; y: number; mapName: string }
export type Dir = "down" | "up" | "left" | "right";
export const DIRS: Dir[] = ["down", "up", "left", "right"];

/** Everything in a map file except the two collision grids (which the editor keeps as typed arrays). */
export interface MapMeta {
  number: number; name: string; width: number; height: number;
  texCols: number; texRows: number; texUpper: boolean;
  region: string; battleBg: string | null; isIndoors: boolean; isCave: boolean; isUnderwater: boolean;
  darkLevel: number; blueLevel: number; lightMap: number; music: string | null; diveMap: DiveMap | null;
  exits: Exit[]; npcs: Npc[]; shops: Spot[]; pcs: Spot[]; messages: Message[]; signs: Sign[];
  collisionOverrides: Override[]; casinos: Casino[];
  rockSpots?: [number, number][];
  texVersion?: number;
  /** keys this editor does not know (isEvent, isInstanced, accessConditions, miningData, …), kept as-is */
  extra: Record<string, unknown>;
}

export const KNOWN_KEYS = new Set([
  "number", "name", "width", "height", "texCols", "texRows", "texUpper", "collision1", "collision2", "region", "battleBg",
  "isIndoors", "isCave", "isUnderwater", "darkLevel", "blueLevel", "lightMap", "music", "diveMap", "exits", "npcs",
  "shops", "pcs", "messages", "signs", "collisionOverrides", "casinos", "rockSpots", "texVersion",
]);
/** The order keys are written in (the original files' order), unknown keys after. */
const KEY_ORDER = ["number", "name", "width", "height", "texCols", "texRows", "texUpper", "collision1", "collision2", "region",
  "battleBg", "isIndoors", "isCave", "isUnderwater", "darkLevel", "blueLevel", "lightMap", "music", "diveMap", "exits", "npcs",
  "shops", "pcs", "messages", "signs", "collisionOverrides", "casinos", "rockSpots", "texVersion"];

export const REGIONS = ["Kanto", "Johto", "Hoenn", "Sinnoh", "Unova", "Kalos", "Event"];
export const BATTLE_BGS = ["", "grass", "rock", "rock2", "grey", "tan", "green", "purple", "cave", "water", "water1", "lava", "snowyforest", "halloween", "halloween2", "tournament1"];
export const RARITIES = ["Common", "Uncommon", "Rare", "VeryRare", "ExtremelyRare"];
export const ENC_KINDS = ["grass", "surf", "fish"] as const;
export type EncKind = typeof ENC_KINDS[number];
export interface EncRow { species: string; min: number; max: number; rarity: string }
export type EncTable = Partial<Record<EncKind, EncRow[]>>;

// ---- collision codes (shared/src/tiles.ts MapTile; behaviour as the client implements it) -----------
export interface TileInfo { v: number; name: string; short: string; color: string; group: string; walk: string; desc: string }
export const TILE_INFO: TileInfo[] = [
  { v: MapTile.Walkable, name: "Walkable", short: "", color: "rgba(0,0,0,0)", group: "Ground", walk: "walk", desc: "Normal ground. Anyone can walk here." },
  { v: MapTile.NonWalkable, name: "Wall / blocked", short: "", color: "rgba(230,40,40,0.45)", group: "Ground", walk: "solid", desc: "Solid: walls, trees, buildings, fences, counters." },
  { v: MapTile.TallGrass, name: "Tall grass", short: "G", color: "rgba(40,200,70,0.5)", group: "Ground", walk: "walk", desc: "Walkable. Wild Pokémon from the map's GRASS table. Caves use this for their floor too." },
  { v: MapTile.TallGrassSnow, name: "Snowy tall grass", short: "S", color: "rgba(150,230,255,0.55)", group: "Ground", walk: "walk", desc: "Like tall grass (GRASS table), snow look." },
  { v: MapTile.Flowers, name: "Flowers", short: "F", color: "rgba(255,150,220,0.45)", group: "Ground", walk: "walk", desc: "Walkable decoration." },
  { v: MapTile.FlowersHoenn, name: "Flowers (Hoenn)", short: "F", color: "rgba(255,120,190,0.45)", group: "Ground", walk: "walk", desc: "Walkable decoration (Hoenn style)." },
  { v: MapTile.SnowFootprints, name: "Snow (footprints)", short: "s", color: "rgba(230,240,255,0.45)", group: "Ground", walk: "walk", desc: "Walkable snow." },
  { v: MapTile.Ice, name: "Ice (slide)", short: "I", color: "rgba(120,200,255,0.55)", group: "Ground", walk: "walk", desc: "Walkable, but you slide until something stops you." },
  { v: MapTile.LedgeDown, name: "Ledge ↓", short: "↓", color: "rgba(255,200,40,0.6)", group: "Ledges", walk: "hop", desc: "One-way: hop DOWN over it (you land 2 tiles further)." },
  { v: MapTile.LedgeUp, name: "Ledge ↑", short: "↑", color: "rgba(255,200,40,0.6)", group: "Ledges", walk: "hop", desc: "One-way: hop UP over it." },
  { v: MapTile.LedgeLeft, name: "Ledge ←", short: "←", color: "rgba(255,200,40,0.6)", group: "Ledges", walk: "hop", desc: "One-way: hop LEFT over it." },
  { v: MapTile.LedgeRight, name: "Ledge →", short: "→", color: "rgba(255,200,40,0.6)", group: "Ledges", walk: "hop", desc: "One-way: hop RIGHT over it." },
  { v: MapTile.Water, name: "Water (surf)", short: "~", color: "rgba(40,110,255,0.5)", group: "Water", walk: "surf", desc: "Surf only. Wild Pokémon from the SURF table; fishing works facing it." },
  { v: MapTile.WaterWalkable, name: "Water, walkable", short: "w", color: "rgba(70,150,255,0.45)", group: "Water", walk: "surf", desc: "Counts as water (surfing)." },
  { v: MapTile.WaterNonWalkable, name: "Water, solid", short: "x", color: "rgba(20,60,170,0.55)", group: "Water", walk: "solid", desc: "Looks like water but nobody can enter it, not even surfing." },
  { v: MapTile.Diveable, name: "Dive spot", short: "D", color: "rgba(10,40,140,0.65)", group: "Water", walk: "surf", desc: "Deep water: Dive takes you to the map's Dive target." },
  { v: MapTile.Surfacable, name: "Surface spot", short: "U", color: "rgba(60,190,200,0.55)", group: "Water", walk: "surf", desc: "Underwater: where you can resurface." },
  { v: MapTile.Waterfall, name: "Waterfall", short: "W", color: "rgba(120,160,255,0.65)", group: "Water", walk: "surf", desc: "Water that needs the Waterfall ability to climb." },
  { v: MapTile.IceFishing, name: "Ice-fishing hole", short: "H", color: "rgba(180,220,255,0.6)", group: "Water", walk: "solid", desc: "Solid; a fishing spot on ice." },
  { v: MapTile.Tree, name: "Cuttable tree", short: "T", color: "rgba(20,120,40,0.65)", group: "Obstacles", walk: "solid", desc: "The game DRAWS a small tree here. Blocks until the player uses Cut." },
  { v: MapTile.Boulder, name: "Boulder", short: "B", color: "rgba(140,110,80,0.6)", group: "Obstacles", walk: "solid", desc: "Solid rock." },
  { v: MapTile.Snorlax, name: "Snorlax", short: "Z", color: "rgba(60,90,120,0.65)", group: "Obstacles", walk: "solid", desc: "The game DRAWS a sleeping Snorlax. Blocks until the player owns the Poké Flute." },
  { v: MapTile.Sudowoodo, name: "Sudowoodo", short: "Y", color: "rgba(150,110,40,0.65)", group: "Obstacles", walk: "solid", desc: "Solid (the Sudowoodo block)." },
  { v: MapTile.LayerChange0, name: "Switch to level 1", short: "1", color: "rgba(200,120,255,0.55)", group: "Levels", walk: "walk", desc: "Multi-level maps: stepping here switches you to collision level 1 (bridges, stairs)." },
  { v: MapTile.LayerChange1, name: "Switch to level 2", short: "2", color: "rgba(160,80,255,0.55)", group: "Levels", walk: "walk", desc: "Multi-level maps: stepping here switches you to collision level 2." },
  { v: MapTile.LayerChange0Waterfall, name: "Waterfall → level 1", short: "1W", color: "rgba(170,140,255,0.6)", group: "Levels", walk: "surf", desc: "Waterfall that switches to level 1." },
  { v: MapTile.LayerChange1Waterfall, name: "Waterfall → level 2", short: "2W", color: "rgba(140,110,255,0.6)", group: "Levels", walk: "surf", desc: "Waterfall that switches to level 2." },
  { v: MapTile.LayerChange0Water, name: "Water → level 1", short: "1~", color: "rgba(120,140,255,0.6)", group: "Levels", walk: "surf", desc: "Water that switches to level 1." },
  { v: MapTile.LayerChange1Water, name: "Water → level 2", short: "2~", color: "rgba(100,110,255,0.6)", group: "Levels", walk: "surf", desc: "Water that switches to level 2." },
];
const INFO_BY_V = new Map(TILE_INFO.map((t) => [t.v, t]));
/** Walkable on foot, by the game's own rule (shared/src/tiles.ts). */
export const isWalkableLand = (v: number) => isWalkable(v, { surfing: false });
export function tileInfo(v: number): TileInfo {
  return INFO_BY_V.get(v) ?? { v, name: `Unknown (${v})`, short: String(v), color: "rgba(255,0,255,0.6)", group: "Other", walk: "solid", desc: "A value the game does not know; it behaves as solid." };
}

// ---- conditions (client/src/state.ts evalCondition; the original's MapConditionTypes) ----------------
export type ParamKind = "none" | "badge" | "number" | "item" | "text";
export interface CondInfo { type: number; label: string; param: ParamKind; desc: string; paramLabel?: string }
export const COND_INFO: CondInfo[] = [
  { type: 1, label: "Has a starter Pokémon", param: "none", desc: "The player got their first Pokémon from Oak." },
  { type: 2, label: "Has badge", param: "badge", paramLabel: "Badge", desc: "Owns this gym badge (e.g. \"Boulder Badge\")." },
  { type: 3, label: "Badge count at least", param: "number", paramLabel: "Badges", desc: "Owns at least this many badges (40 in all)." },
  { type: 4, label: "Has item", param: "item", paramLabel: "Item", desc: "Has this item in the bag (e.g. \"Poke Flute\", \"Lift Key\")." },
  { type: 5, label: "Has HM", param: "item", paramLabel: "HM", desc: "Has this HM in the bag (e.g. \"HM03 - Surf\")." },
  { type: 6, label: "Has fossil shards", param: "none", desc: "Holds any fossil shard." },
  { type: 7, label: "Is in a clan", param: "none", desc: "The player belongs to a clan." },
  { type: 8, label: "Beat Giovanni", param: "none", desc: "Beat Giovanni." },
  { type: 9, label: "Beat the Kanto Elite Four", param: "none", desc: "Kanto champion." },
  { type: 10, label: "Beat the Johto Elite Four", param: "none", desc: "Johto champion." },
  { type: 11, label: "Beat the Hoenn Elite Four", param: "none", desc: "Hoenn champion." },
  { type: 12, label: "Beat the Sinnoh Elite Four", param: "none", desc: "Sinnoh champion." },
  { type: 13, label: "Kanto Safari pass", param: "none", desc: "Holds a live 24-hour Kanto Safari pass." },
  { type: 14, label: "Johto Safari pass", param: "none", desc: "Holds a live Johto Safari pass." },
  { type: 15, label: "Hoenn Safari pass", param: "none", desc: "Holds a live Hoenn Safari pass." },
  { type: 16, label: "Sinnoh Safari pass", param: "none", desc: "Holds a live Sinnoh Safari pass." },
  { type: 17, label: "Altering Cave pass", param: "none", desc: "Holds a live Altering Cave pass." },
  { type: 18, label: "Beat Frosty", param: "none", desc: "Beat Frosty (the Christmas boss). 19-21 mean the same." },
  { type: 22, label: "Team knows move", param: "text", paramLabel: "Move", desc: "Someone in the party knows this move." },
  { type: 23, label: "Event active (never)", param: "none", desc: "Always false in this game." },
  { type: 24, label: "Pokédex caught at least", param: "number", paramLabel: "Caught", desc: "Has caught at least this many species. Admins pass." },
  { type: 25, label: "Beat event quest", param: "text", paramLabel: "Quest", desc: "Has the flag quest:<name>." },
  { type: 26, label: "Mining level at least", param: "number", paramLabel: "Level", desc: "Mining level of at least this." },
  { type: 27, label: "Fishing level at least", param: "number", paramLabel: "Level", desc: "Fishing level of at least this." },
  { type: 29, label: "Has beaten quest", param: "text", paramLabel: "Quest", desc: "Has the flag quest:<name>." },
  { type: 30, label: "Collected virtual item", param: "text", paramLabel: "Item", desc: "Has the flag vitem:<name>." },
];
const COND_BY_TYPE = new Map(COND_INFO.map((c) => [c.type, c]));
export function condInfo(type: number): CondInfo {
  if (type >= 19 && type <= 21) return { ...COND_BY_TYPE.get(18)!, type, label: `Beat Frosty (${2016 + type - 18})` };
  if (type === 28) return { type, label: "Anniversary event (never)", param: "none", desc: "Always false." };
  return COND_BY_TYPE.get(type) ?? { type, label: `Unknown condition ${type}`, param: "text", desc: "The game treats unknown types as always met." };
}
export const BADGES = [
  "Boulder", "Cascade", "Thunder", "Rainbow", "Soul", "Marsh", "Volcano", "Earth",
  "Zephyr", "Hive", "Plain", "Fog", "Storm", "Mineral", "Glacier", "Rising",
  "Stone", "Knuckle", "Dynamo", "Heat", "Balance", "Feather", "Mind", "Rain",
  "Coal", "Forest", "Cobble", "Fen", "Relic", "Mine", "Icicle", "Beacon",
  "Trio", "Basic", "Insect", "Bolt", "Quake", "Jet", "Legend", "Wave",
].map((b) => `${b} Badge`);

export function describeCond(c: Cond): string {
  const i = condInfo(c.type);
  const p = i.param === "none" ? "" : ` ${c.param1 ?? "?"}`;
  return (c.isNot ? "NOT " : "") + i.label + p;
}

// ---- special NPC / sign functions (the talk handlers in WorldScene) ---------------------------------
export const FUNCTION_HELP: Record<string, string> = {
  npcQuest0: "Bug Catcher Milo's quest", npcQuest1: "Explorer James's quest", npcQuest2: "Quest NPC 2", npcQuest3: "Quest NPC 3",
  npcEventSailor: "Sailor to the seasonal event isles", npcVermilionOlivine: "Ferry: Vermilion ⇄ Olivine", npcTwinleafSailor: "Twinleaf sailor (ferry)",
  npcCinnabarFerry: "Cinnabar ferry", npcCaptain: "S.S. Anne captain", npcUndergroundMan: "Sinnoh Underground guide",
  npcMiningVendor: "Mining tool vendor", oldPickaxe: "Gives the Old Pickaxe", goodPickaxe: "Sells the Good Pickaxe", superPickaxe: "Sells the Super Pickaxe",
  oldRod: "Gives the Old Rod", goodRod: "Sells the Good Rod", superRod: "Sells the Super Rod",
  safariZoneTicket: "Kanto Safari pass seller", johtoSafariZoneTicket: "Johto Safari pass seller", hoennSafariZoneTicket: "Hoenn Safari pass seller",
  sinnohSafariZoneTicket: "Sinnoh Safari pass seller", alteringCaveTicket: "Altering Cave pass seller",
  npcBill: "Bill", npcBillCinnabar: "Bill (Cinnabar)", npcBillOneIslandFerryStation: "Bill (One Island ferry)",
  npcMoveTutor: "Move tutor", npcPreEvoMoveTutor: "Pre-evolution move tutor", npcEventMoveTutor: "Event move tutor", npcTransferMoveTutor: "Transfer move tutor",
  npcSurf: "Gives Surf", npcFlyHM: "Gives Fly", npcOaksAidHM05: "Oak's aide (HM05)", npcSquirtbottle: "Gives the Squirtbottle",
  dropLiftKey: "Drops the Lift Key", npcLiftService: "Lift service", npcMrFugi: "Mr. Fuji", bikeShop: "Bike shop",
  npcEliteShop: "Elite token shop", npcShinyMerchant: "Shiny merchant", npcChristmasTrader: "Christmas trader",
  npcSpearPillar: "Spear Pillar (Cynthia)", npcSpearPillarReturn: "Spear Pillar return", npcPokemonLabScientist: "Fossil lab scientist",
  npcClanCreate: "Create a clan (sign)", npcPhilanthropistPointShop: "Philanthropist point shop (sign)", npcClanWarPrizeShop: "Clan war prize shop (sign)",
  npcClanWarMoveTutor: "Clan war move tutor (sign)", npcClanWarEggMoveTutor: "Clan war egg-move tutor (sign)", npcPrizeShop: "Prize shop (sign)",
  npcPvPPrizeShop: "PvP prize shop (sign)", npcBattleTowerPrizeShop: "Battle Tower prize shop (sign)",
};

// ---- map files ---------------------------------------------------------------------------------------
export interface Grid { w: number; h: number; d: Uint16Array }
export const grid = (w: number, h: number, fill = 0): Grid => ({ w, h, d: new Uint16Array(w * h).fill(fill) });
export const gget = (g: Grid, x: number, y: number) => (x < 0 || y < 0 || x >= g.w || y >= g.h ? 1 : g.d[y * g.w + x]);
export function gridFrom(rows: number[][] | null | undefined, w: number, h: number): Grid {
  const g = grid(w, h, 1);
  if (rows) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = rows[y]?.[x]; g.d[y * w + x] = Number.isInteger(v) ? v! : 1; }
  return g;
}
export function gridRows(g: Grid): number[][] {
  const out: number[][] = [];
  for (let y = 0; y < g.h; y++) out.push(Array.from(g.d.subarray(y * g.w, (y + 1) * g.w)));
  return out;
}

/** Split a raw map file into the editor's pieces. Nothing is lost: unknown keys go to meta.extra. */
export function parseMap(raw: any): { meta: MapMeta; c1: Grid; c2: Grid | null } {
  const w = raw.width | 0, h = raw.height | 0;
  const extra: Record<string, unknown> = {};
  for (const k of Object.keys(raw)) if (!KNOWN_KEYS.has(k)) extra[k] = raw[k];
  const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
  const conds = (v: unknown): Cond[] => arr<Cond>(v).map((c) => ({ type: c.type, isNot: !!c.isNot, param1: c.param1 ?? null }));
  const meta: MapMeta = {
    number: raw.number, name: raw.name, width: w, height: h, texCols: raw.texCols, texRows: raw.texRows, texUpper: !!raw.texUpper,
    region: raw.region ?? "Kanto", battleBg: raw.battleBg ?? null, isIndoors: !!raw.isIndoors, isCave: !!raw.isCave, isUnderwater: !!raw.isUnderwater,
    darkLevel: raw.darkLevel ?? -1, blueLevel: raw.blueLevel ?? -1, lightMap: raw.lightMap ?? -1, music: raw.music ?? null,
    diveMap: raw.diveMap ? { x: raw.diveMap.x, y: raw.diveMap.y, mapName: raw.diveMap.mapName } : null,
    exits: arr<any>(raw.exits).map((e) => ({ x: e.x, y: e.y, targetMap: e.targetMap, tarX: e.tarX, tarY: e.tarY, conditions: conds(e.conditions) })),
    npcs: arr<any>(raw.npcs).map((n) => ({
      x: n.x, y: n.y, direction: n.direction ?? "down", npcType: n.npcType ?? "", isTrainer: !!n.isTrainer, name: n.name ?? "",
      dialogue: arr<string>(n.dialogue), number: n.number ?? 0, isGymLeader: !!n.isGymLeader,
      defeatDialogue: Array.isArray(n.defeatDialogue) ? n.defeatDialogue : null, questId: n.questId ?? -1,
      customFunction: n.customFunction ?? null, conditions: conds(n.conditions),
    })),
    shops: arr<any>(raw.shops).map((s) => ({ x: s.x, y: s.y, conditions: conds(s.conditions) })),
    pcs: arr<any>(raw.pcs).map((s) => ({ x: s.x, y: s.y, conditions: conds(s.conditions) })),
    messages: arr<any>(raw.messages).map((m) => ({ x: m.x, y: m.y, message: m.message ?? "", conditions: conds(m.conditions) })),
    signs: arr<any>(raw.signs).map((s) => ({ x: s.x, y: s.y, messages: arr<string>(s.messages), title: s.title ?? "", customFunction: s.customFunction ?? null, conditions: conds(s.conditions) })),
    collisionOverrides: arr<any>(raw.collisionOverrides).map((o) => ({ x: o.x, y: o.y, value: o.value, conditions: conds(o.conditions) })),
    casinos: arr<any>(raw.casinos).map((c) => ({ x: c.x, y: c.y })),
    extra,
  };
  if (Array.isArray(raw.rockSpots)) meta.rockSpots = raw.rockSpots.map((p: number[]) => [p[0], p[1]] as [number, number]);
  if (raw.texVersion) meta.texVersion = raw.texVersion;
  return { meta, c1: gridFrom(raw.collision1, w, h), c2: raw.collision2 ? gridFrom(raw.collision2, w, h) : null };
}

/** Put the pieces back together in the original key order. */
export function buildMap(meta: MapMeta, c1: Grid, c2: Grid | null): Record<string, unknown> {
  const body: Record<string, unknown> = {
    ...meta, collision1: gridRows(c1), collision2: c2 ? gridRows(c2) : null,
    texCols: Math.ceil(meta.width / CHUNK_TILES), texRows: Math.ceil(meta.height / CHUNK_TILES),
  };
  delete body.extra;
  if (!meta.rockSpots) delete body.rockSpots;
  if (!meta.texVersion) delete body.texVersion;
  const out: Record<string, unknown> = {};
  for (const k of KEY_ORDER) if (k in body) out[k] = body[k];
  for (const [k, v] of Object.entries(meta.extra)) out[k] = v;
  return out;
}

export function emptyMeta(number: number, name: string, w: number, h: number): MapMeta {
  return {
    number, name, width: w, height: h, texCols: Math.ceil(w / CHUNK_TILES), texRows: Math.ceil(h / CHUNK_TILES), texUpper: false,
    region: "Kanto", battleBg: null, isIndoors: false, isCave: false, isUnderwater: false, darkLevel: -1, blueLevel: -1, lightMap: -1,
    music: null, diveMap: null, exits: [], npcs: [], shops: [], pcs: [], messages: [], signs: [], collisionOverrides: [], casinos: [], extra: {},
  };
}

export const newNpc = (x: number, y: number, number: number): Npc => ({
  x, y, direction: "down", npcType: "Youngster", isTrainer: false, name: "", dialogue: ["Hello!"], number,
  isGymLeader: false, defeatDialogue: null, questId: -1, customFunction: null, conditions: [],
});

// ---- object kinds (everything placed on a tile) ------------------------------------------------------
export type ObjKind = "npc" | "exit" | "sign" | "message" | "shop" | "pc" | "casino" | "override" | "rock";
export const OBJ_KINDS: { kind: ObjKind; label: string; icon: string; color: string; help: string }[] = [
  { kind: "npc", label: "NPC / Trainer", icon: "🧍", color: "#ffd84a", help: "A person. Talk text, trainer battles, gym leaders and special functions (shops, quests, ferries…)." },
  { kind: "exit", label: "Exit / Warp", icon: "🚪", color: "#4ad8ff", help: "Stepping on this tile takes the player to another map (doors, map edges, stairs)." },
  { kind: "sign", label: "Sign", icon: "🪧", color: "#ffb04a", help: "Read by facing it and pressing Space. Can also open a prize shop or tutor." },
  { kind: "message", label: "Blocked-exit message", icon: "💬", color: "#ff7ad8", help: "Text shown when the player bumps a LOCKED exit on this tile." },
  { kind: "shop", label: "Poké Mart counter", icon: "🛒", color: "#7aff9c", help: "Facing this tile opens the map's Poké Mart." },
  { kind: "pc", label: "PC", icon: "💻", color: "#b2a4ff", help: "Facing this tile opens Pokémon storage." },
  { kind: "casino", label: "Slot machine", icon: "🎰", color: "#ff5a5a", help: "Facing this tile opens the slot machine." },
  { kind: "override", label: "Collision switch", icon: "🔀", color: "#e0e0e0", help: "Changes this tile's collision while its conditions hold (e.g. a path that opens after a badge)." },
  { kind: "rock", label: "Mining rock spot", icon: "⛏", color: "#c8c8c8", help: "A fixed place for a mining rock. Without any, the game scatters rocks itself on mining maps." },
];

// ---- chunks ------------------------------------------------------------------------------------------
/** The image chunks of a map: key "<layer>_<slot>", and the pixel rect each covers. */
export function chunkRects(w: number, h: number): { slot: number; x: number; y: number; w: number; h: number }[] {
  const cols = Math.ceil(w / CHUNK_TILES), rows = Math.ceil(h / CHUNK_TILES);
  const out = [];
  for (let gy = 0; gy < rows; gy++)
    for (let gx = 0; gx < cols; gx++) {
      const x = gx * CHUNK_PX, y = gy * CHUNK_PX;
      out.push({ slot: gy * cols + gx, x, y, w: Math.min(CHUNK_PX, w * TILE - x), h: Math.min(CHUNK_PX, h * TILE - y) });
    }
  return out;
}

// ---- resize ------------------------------------------------------------------------------------------
/** Offset applied when growing/shrinking with an anchor: ax/ay in {0, 0.5, 1}. */
export function resizeOffset(oldW: number, oldH: number, newW: number, newH: number, ax: number, ay: number) {
  return { dx: Math.round((newW - oldW) * ax), dy: Math.round((newH - oldH) * ay) };
}
export function resizeGrid(g: Grid, newW: number, newH: number, dx: number, dy: number, fill: number): Grid {
  const out = grid(newW, newH, fill);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const nx = x + dx, ny = y + dy;
    if (nx >= 0 && ny >= 0 && nx < newW && ny < newH) out.d[ny * newW + nx] = g.d[y * g.w + x];
  }
  return out;
}
/** Move every placed object by (dx,dy); drop the ones that fall outside. Returns how many were dropped. */
export function shiftObjects(m: MapMeta, dx: number, dy: number, newW: number, newH: number): number {
  const inside = (o: { x: number; y: number }) => o.x >= 0 && o.y >= 0 && o.x < newW && o.y < newH;
  let dropped = 0;
  const move = <T extends { x: number; y: number }>(list: T[]): T[] => {
    const kept = list.map((o) => ({ ...o, x: o.x + dx, y: o.y + dy })).filter(inside);
    dropped += list.length - kept.length;
    return kept;
  };
  m.exits = move(m.exits); m.npcs = move(m.npcs); m.shops = move(m.shops); m.pcs = move(m.pcs); m.messages = move(m.messages);
  m.signs = move(m.signs); m.collisionOverrides = move(m.collisionOverrides); m.casinos = move(m.casinos);
  if (m.rockSpots) {
    const kept = m.rockSpots.map(([x, y]) => [x + dx, y + dy] as [number, number]).filter(([x, y]) => inside({ x, y }));
    dropped += m.rockSpots.length - kept.length;
    m.rockSpots = kept;
  }
  return dropped;
}

export const clone = <T>(v: T): T => (typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
