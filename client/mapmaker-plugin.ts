// Map Maker: the dev-server side. Runs ONLY under `vite` (apply: "serve"), never in a build, so none
// of this reaches players. It gives the editor page (/mapmaker.html) a small file API:
//
//   GET  /__mm/catalog            every map's header + exits, NPC sprite names, special functions in use
//   POST /__mm/save               write one map (+ its images, wild table, index entry); backs up first
//   POST /__mm/delete             remove a CUSTOM map (number >= 10000); backed up, never destroyed
//   GET  /__mm/backups?number=N   the saved versions of a map
//   POST /__mm/restore            put a backed-up version back (backing up the current one first)
//   GET  /__mm/pending            what differs from the live game (new / changed / removed maps,
//                                 pictures waiting in maptex/, wild Pokémon)
//   POST /__mm/publish            run tools/publish.sh ({check:true}: check only); GET it for the log
//
// and serves map images for both the editor and the game running on this dev server:
//   /cdn/Maps//MapTextures/<n>/<layer>_<slot>.png[.webp]
//     1. repo maptex/<n>/<layer>_<slot>.png   (images painted in the Map Maker)
//        then local/published/<time>/<n>/      (painted images already published, newest first)
//     2. the local copy of live's mirror      (~/backup/vps/root/pokeplay/maptextures, or MM_MIRROR)
//     3. otherwise falls through to the /cdn proxy (the original game's image server)
//
// Files are written the way the repo already keeps them: maps with 2-space indents and one
// collision row per line, data/encounters.json with 1-space indents, never a byte-order mark
// (the game server's JSON.parse would read a BOM'd file as missing).
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin, ViteDevServer } from "vite";
import type { IncomingMessage, ServerResponse } from "node:http";

const CLIENT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC = path.join(CLIENT, "public");
const MAPS = path.join(PUBLIC, "maps");
const REPO = path.resolve(CLIENT, "..");
export const MAPTEX = path.join(REPO, "maptex");
const BACKUPS = path.join(REPO, "local", "backups", "mapmaker");
const ENCOUNTERS = path.join(PUBLIC, "data", "encounters.json");
const PUBLISHED = path.join(REPO, "local", "published");
const LIVE = "https://play.pokeplay.fun";
const MIRROR = process.env.MM_MIRROR || path.join(os.homedir(), "backup/vps/root/pokeplay/maptextures/Maps/MapTextures");
export const CUSTOM_FROM = 10000;

type Json = any;
const readJson = (file: string): Json => JSON.parse(fs.readFileSync(file, "utf8").replace(/^﻿/, ""));

// ---- file formats ----------------------------------------------------------------------------------
// The data files were written by Python (json.dumps: ASCII-only, ", " / ": " spacing) or by the
// original game's exporter (pretty, CRLF). A save keeps each file's own shape, so an edit shows up
// as an edit and not as a reformatted file.
/** Python's ensure_ascii: anything past ASCII becomes \uXXXX (only ever inside strings). */
const ascii = (s: string) => s.replace(/[\u007f-￿]/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));
/** Python json.dumps(v) with default settings. */
export function pyDumps(v: Json): string {
  const go = (x: Json): string => {
    if (x === null || typeof x !== "object") return JSON.stringify(x) ?? "null";
    if (Array.isArray(x)) return "[" + x.map(go).join(", ") + "]";
    return "{" + Object.entries(x).filter(([, y]) => y !== undefined).map(([k, y]) => `${JSON.stringify(k)}: ${go(y)}`).join(", ") + "}";
  };
  return ascii(go(v));
}
/** A map file. `prev` is the file's current text: its shape (one line vs pretty), line endings and
 *  final newline are kept. New files are pretty: 2-space indents, every number row on one line. */
export function formatMap(map: Json, prev?: string): string {
  if (prev !== undefined && !/\n\s/.test(prev.trim())) return pyDumps(map) + (prev.endsWith("\n") ? "\n" : "");
  const s = JSON.stringify(map, null, 2)
    // collapse arrays that hold only numbers (collision rows, rockSpots pairs) onto one line
    .replace(/\[\s*(-?\d+(?:\s*,\s*-?\d+)*)\s*\]/g, (_m, inner: string) => `[ ${inner.split(/\s*,\s*/).join(", ")} ]`);
  const crlf = prev !== undefined && prev.includes("\r\n");
  const end = prev === undefined || prev.endsWith("\n");
  return (crlf ? s.replace(/\n/g, "\r\n") : s) + (end ? (crlf ? "\r\n" : "\n") : "");
}
/** data/encounters.json as the repo keeps it: Python json.dump(indent=1), no final newline. */
export const formatEncounters = (e: Json) => ascii(JSON.stringify(e, null, 1));
/** maps/index.json as the repo keeps it: one line, Python json.dumps. */
export const formatIndex = (i: Record<string, number>) => pyDumps(i);
const prevText = (file: string) => { try { return fs.readFileSync(file, "utf8"); } catch { return undefined; } };

function atomicWrite(file: string, data: string | Buffer) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.mm-tmp-${process.pid}`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}

// ---- catalog (cached per file mtime: 1240 small headers, re-read only what changed) -----------------
const headerCache = new Map<string, { mtime: number; h: Json }>();
function mapHeader(file: string): Json | null {
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { return null; }
  const hit = headerCache.get(file);
  if (hit && hit.mtime === st.mtimeMs) return hit.h;
  let m: Json;
  try { m = readJson(file); } catch { return null; }
  const h = {
    number: m.number, name: m.name, width: m.width, height: m.height, region: m.region,
    isIndoors: !!m.isIndoors, isCave: !!m.isCave, isUnderwater: !!m.isUnderwater,
    texCols: m.texCols, texRows: m.texRows, texUpper: !!m.texUpper, texVersion: m.texVersion ?? 0,
    exits: [...new Set((m.exits ?? []).map((e: Json) => e.targetMap))],
    dive: m.diveMap?.mapName ?? null,
    npcTypes: [...new Set((m.npcs ?? []).map((n: Json) => n.npcType))],
    npcFns: (m.npcs ?? []).map((n: Json) => n.customFunction).filter(Boolean),
    signFns: (m.signs ?? []).map((s: Json) => s.customFunction).filter(Boolean),
    hasGrass: (m.collision1 ?? []).some((r: number[]) => r.some((v) => v === 3 || v === 17)),
    hasWater: (m.collision1 ?? []).some((r: number[]) => r.some((v) => [2, 9, 12, 14, 15, 22, 23, 24, 25].includes(v))),
  };
  headerCache.set(file, { mtime: st.mtimeMs, h });
  return h;
}

function catalog() {
  const index: Record<string, number> = readJson(path.join(MAPS, "index.json"));
  const maps = Object.entries(index).map(([name, number]) => {
    const h = mapHeader(path.join(MAPS, `map${number}.json`));
    const localTex = fs.existsSync(path.join(MAPTEX, String(number)));
    return h ? { ...h, indexName: name, localTex, custom: number >= CUSTOM_FROM } : { number, name, indexName: name, missing: true, custom: number >= CUSTOM_FROM };
  });
  const npcSprites = fs.readdirSync(path.join(PUBLIC, "npcs")).filter((f) => f.endsWith(".png")).map((f) => f.slice(0, -4)).sort((a, b) => a.localeCompare(b));
  const count = (xs: string[]) => Object.entries(xs.reduce<Record<string, number>>((a, x) => ((a[x] = (a[x] ?? 0) + 1), a), {})).sort((a, b) => b[1] - a[1]);
  return {
    maps, npcSprites,
    npcFunctions: count(maps.flatMap((m: Json) => m.npcFns ?? [])),
    signFunctions: count(maps.flatMap((m: Json) => m.signFns ?? [])),
    mirror: fs.existsSync(MIRROR),
    customFrom: CUSTOM_FROM,
  };
}

// ---- backups ---------------------------------------------------------------------------------------
const stamp = () => new Date().toISOString().replace(/[:.]/g, "-");
function backupMap(number: number, why: string): string | null {
  const file = path.join(MAPS, `map${number}.json`);
  const tex = path.join(MAPTEX, String(number));
  if (!fs.existsSync(file) && !fs.existsSync(tex)) return null;
  const dir = path.join(BACKUPS, String(number), stamp());
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, path.join(dir, "map.json"));
  if (fs.existsSync(tex)) fs.cpSync(tex, path.join(dir, "maptex"), { recursive: true });
  fs.writeFileSync(path.join(dir, "why.txt"), why + "\n");
  return dir;
}
function backupFile(file: string, number: number, label: string) {
  if (!fs.existsSync(file)) return;
  const dir = path.join(BACKUPS, "_shared", stamp() + "-" + number);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(file, path.join(dir, label));
}

// ---- validation of what the editor sends ------------------------------------------------------------
const GRID_OK = (g: Json, w: number, h: number) =>
  Array.isArray(g) && g.length === h && g.every((r: Json) => Array.isArray(r) && r.length === w && r.every((v: Json) => Number.isInteger(v) && v >= 0 && v < 1000));

export function checkMapShape(m: Json): string | null {
  if (!m || typeof m !== "object") return "no map";
  if (!Number.isInteger(m.number) || m.number < 0) return "the map number must be a whole number";
  if (typeof m.name !== "string" || !m.name.trim()) return "the map needs a name";
  if (m.name !== m.name.trim()) return "the name must not start or end with a space";
  if (!Number.isInteger(m.width) || !Number.isInteger(m.height) || m.width < 1 || m.height < 1 || m.width > 512 || m.height > 512) return "width and height must be 1-512 tiles";
  if (!GRID_OK(m.collision1, m.width, m.height)) return "the collision grid does not match the map size";
  if (m.collision2 != null && !GRID_OK(m.collision2, m.width, m.height)) return "the second collision grid does not match the map size";
  if (m.texCols !== Math.ceil(m.width / 64) || m.texRows !== Math.ceil(m.height / 64)) return "texCols/texRows do not match the size";
  for (const k of ["exits", "npcs", "shops", "pcs", "messages", "signs", "collisionOverrides", "casinos"]) if (!Array.isArray(m[k])) return `${k} must be a list`;
  for (const e of m.exits) if (typeof e.targetMap !== "string" || !e.targetMap) return "an exit has no target map";
  return null;
}

// ---- save --------------------------------------------------------------------------------------------
interface SaveBody {
  map: Json;
  /** "1_0" -> base64 PNG (no data: prefix). When present, replaces ALL of this map's local images. */
  textures?: Record<string, string>;
  /** undefined = leave the wild table alone; null = remove it; object = set it */
  encounters?: Json | null;
  /** the map's previous name, if it was renamed */
  renameFrom?: string;
  /** also rewrite exits/dives in other maps that pointed at renameFrom */
  updateLinks?: boolean;
  /** refuse if the map file changed on disk since the editor opened it (mtime it was loaded at) */
  baseMtime?: number;
  isNew?: boolean;
}

function save(body: SaveBody) {
  const m = body.map;
  const bad = checkMapShape(m);
  if (bad) return { ok: false, error: bad };
  const indexFile = path.join(MAPS, "index.json");
  const index: Record<string, number> = readJson(indexFile);
  const file = path.join(MAPS, `map${m.number}.json`);
  const exists = fs.existsSync(file);
  if (body.isNew && exists) return { ok: false, error: `map number ${m.number} is already taken` };
  if (!body.isNew && !exists) return { ok: false, error: `map ${m.number} does not exist on disk any more` };
  if (exists && body.baseMtime && Math.abs(fs.statSync(file).mtimeMs - body.baseMtime) > 1)
    return { ok: false, error: "this map was changed on disk after you opened it (another tab or a deploy?). Reopen it to keep both changes safe.", conflict: true };
  const owner = index[m.name];
  if (owner !== undefined && owner !== m.number) return { ok: false, error: `another map (#${owner}) is already called "${m.name}"` };
  const oldName = exists ? readJson(file).name : undefined;
  const renameFrom = body.renameFrom ?? (oldName && oldName !== m.name ? oldName : undefined);

  const backup = exists ? backupMap(m.number, `before save${renameFrom ? ` (rename from "${renameFrom}")` : ""}`) : null;

  // images: write the new set, then drop old chunks the new size no longer has
  if (body.textures) {
    const dir = path.join(MAPTEX, String(m.number));
    const keep = new Set<string>();
    for (const [key, b64] of Object.entries(body.textures)) {
      if (!/^[12]_\d{1,3}$/.test(key)) return { ok: false, error: `bad image name ${key}` };
      const buf = Buffer.from(b64, "base64");
      if (buf.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a") return { ok: false, error: `image ${key} is not a PNG` };
      atomicWrite(path.join(dir, `${key}.png`), buf);
      keep.add(`${key}.png`);
    }
    if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (!keep.has(f)) fs.rmSync(path.join(dir, f));
  }

  atomicWrite(file, formatMap(m, prevText(file)));

  let linksUpdated: string[] = [];
  const newIndex = nameInIndex(index, m.number, m.name);
  if (JSON.stringify(newIndex) !== JSON.stringify(index)) { backupFile(indexFile, m.number, "index.json"); atomicWrite(indexFile, formatIndex(newIndex)); }

  if (renameFrom && body.updateLinks) {
    for (const [name, n] of Object.entries(index)) {
      if (n === m.number) continue;
      const f = path.join(MAPS, `map${n}.json`);
      let other: Json;
      try { other = readJson(f); } catch { continue; }
      let changed = false;
      for (const e of other.exits ?? []) if (e.targetMap === renameFrom) { e.targetMap = m.name; changed = true; }
      if (other.diveMap?.mapName === renameFrom) { other.diveMap.mapName = m.name; changed = true; }
      if (changed) { backupMap(n, `exits renamed "${renameFrom}" -> "${m.name}"`); atomicWrite(f, formatMap(other, prevText(f))); linksUpdated.push(name); }
    }
  }

  if (body.encounters !== undefined || renameFrom) {
    const enc = readJson(ENCOUNTERS);
    const before = JSON.stringify(enc);
    if (renameFrom && enc[renameFrom] && body.encounters === undefined) enc[m.name] = enc[renameFrom];
    if (renameFrom) delete enc[renameFrom];
    if (body.encounters === null) delete enc[m.name];
    else if (body.encounters !== undefined) enc[m.name] = body.encounters;
    if (JSON.stringify(enc) !== before) { backupFile(ENCOUNTERS, m.number, "encounters.json"); atomicWrite(ENCOUNTERS, formatEncounters(enc)); }
  }
  headerCache.delete(file);
  return { ok: true, number: m.number, mtime: fs.statSync(file).mtimeMs, backup, linksUpdated };
}

/** index.json with map `number` called `name`: a rename swaps the name in place (the entry keeps its
 *  spot, so the file diff stays one line); a new map goes at the end. */
function nameInIndex(index: Record<string, number>, number: number, name: string) {
  const out: Record<string, number> = {};
  let placed = false;
  for (const [k, v] of Object.entries(index)) {
    if (v !== number) out[k] = v;
    else if (!placed) { out[name] = number; placed = true; }
  }
  if (!placed) out[name] = number;
  return out;
}

function remove(number: number) {
  if (!Number.isInteger(number) || number < CUSTOM_FROM) return { ok: false, error: "only custom maps (number 10000 and up) can be deleted here" };
  const file = path.join(MAPS, `map${number}.json`);
  if (!fs.existsSync(file)) return { ok: false, error: "no such map" };
  const m = readJson(file);
  const backup = backupMap(number, "deleted");
  const indexFile = path.join(MAPS, "index.json");
  const index: Record<string, number> = readJson(indexFile);
  for (const [k, v] of Object.entries(index)) if (v === number) delete index[k];
  backupFile(indexFile, number, "index.json");
  atomicWrite(indexFile, formatIndex(index));
  const enc = readJson(ENCOUNTERS);
  if (enc[m.name]) { backupFile(ENCOUNTERS, number, "encounters.json"); delete enc[m.name]; atomicWrite(ENCOUNTERS, formatEncounters(enc)); }
  fs.rmSync(file);
  fs.rmSync(path.join(MAPTEX, String(number)), { recursive: true, force: true });
  return { ok: true, backup };
}

function backups(number: number) {
  const dir = path.join(BACKUPS, String(number));
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).sort().reverse().map((s) => {
    const why = fs.existsSync(path.join(dir, s, "why.txt")) ? fs.readFileSync(path.join(dir, s, "why.txt"), "utf8").trim() : "";
    return { stamp: s, why, hasMap: fs.existsSync(path.join(dir, s, "map.json")), hasTex: fs.existsSync(path.join(dir, s, "maptex")) };
  });
}

function restore(number: number, s: string) {
  if (!/^[\w-]+$/.test(s)) return { ok: false, error: "bad backup name" };
  const src = path.join(BACKUPS, String(number), s);
  if (!fs.existsSync(path.join(src, "map.json"))) return { ok: false, error: "that backup has no map file" };
  const old = readJson(path.join(src, "map.json"));
  const backup = backupMap(number, `before restoring ${s}`);
  const index: Record<string, number> = readJson(path.join(MAPS, "index.json"));
  const owner = index[old.name];
  if (owner !== undefined && owner !== number) return { ok: false, error: `its old name "${old.name}" now belongs to map #${owner}` };
  const fixed = nameInIndex(index, number, old.name);
  if (JSON.stringify(fixed) !== JSON.stringify(index)) atomicWrite(path.join(MAPS, "index.json"), formatIndex(fixed));
  // the wild table is keyed by map name: if the restore changes the name, the table goes with it
  const curName = Object.entries(index).find(([, v]) => v === number)?.[0];
  if (curName && curName !== old.name) {
    const enc = readJson(ENCOUNTERS);
    if (enc[curName] && !enc[old.name]) {
      backupFile(ENCOUNTERS, number, "encounters.json");
      enc[old.name] = enc[curName]; delete enc[curName];
      atomicWrite(ENCOUNTERS, formatEncounters(enc));
    }
  }
  atomicWrite(path.join(MAPS, `map${number}.json`), fs.readFileSync(path.join(src, "map.json"))); // the backup's exact bytes
  const tex = path.join(MAPTEX, String(number));
  fs.rmSync(tex, { recursive: true, force: true });
  if (fs.existsSync(path.join(src, "maptex"))) fs.cpSync(path.join(src, "maptex"), tex, { recursive: true });
  return { ok: true, backup };
}

// ---- publishing ----------------------------------------------------------------------------------------
/** the newest published copy of a picture piece (after a publish, maptex/ is empty again) */
function publishedCopy(num: string, key: string): string | null {
  if (!fs.existsSync(PUBLISHED)) return null;
  for (const stamp of fs.readdirSync(PUBLISHED).sort().reverse()) {
    const f = path.join(PUBLISHED, stamp, num, `${key}.png`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

/** a file of the live game, or null when live does not have it (its 404 page is HTML, not JSON) */
async function liveText(p: string): Promise<string | null> {
  const r = await fetch(`${LIVE}${p}?mm=${Date.now()}`, { cache: "no-store" });
  if (r.status === 404 || !(r.headers.get("content-type") ?? "").includes("json")) return null;
  if (!r.ok) throw new Error(`live answered ${r.status} for ${p}`);
  return await r.text();
}

/** Everything the Map Maker changed that the live game does not have yet. Looks at every map the
 *  Map Maker ever saved or deleted (it backs each one up) and every custom map. */
async function pending() {
  const nums = new Set<number>();
  if (fs.existsSync(BACKUPS)) for (const d of fs.readdirSync(BACKUPS)) if (/^\d+$/.test(d)) nums.add(Number(d));
  for (const f of fs.readdirSync(MAPS)) { const m = /^map(\d+)\.json$/.exec(f); if (m && Number(m[1]) >= CUSTOM_FROM) nums.add(Number(m[1])); }
  const pictures = fs.existsSync(MAPTEX) ? fs.readdirSync(MAPTEX).filter((d) => /^\d+$/.test(d)).map(Number) : [];
  for (const n of pictures) nums.add(n);
  const nameOf = (txt: string | null) => { try { return txt ? String(JSON.parse(txt.replace(/^\uFEFF/, "")).name) : ""; } catch { return ""; } };
  const changes: { number: number; name: string; what: "new" | "changed" | "removed" }[] = [];
  await Promise.all([...nums].map(async (n) => {
    const f = path.join(MAPS, `map${n}.json`);
    const here = fs.existsSync(f) ? fs.readFileSync(f, "utf8") : null;
    const live = await liveText(`/maps/map${n}.json`);
    if (here !== null && live === null) changes.push({ number: n, name: nameOf(here), what: "new" });
    else if (here === null && live !== null) changes.push({ number: n, name: nameOf(live), what: "removed" });
    else if (here !== null && live !== null && here !== live) changes.push({ number: n, name: nameOf(here), what: "changed" });
  }));
  changes.sort((a, b) => a.number - b.number);
  const wild = fs.readFileSync(ENCOUNTERS, "utf8") !== (await liveText("/data/encounters.json"));
  return { changes, pictures: pictures.sort((a, b) => a - b), wild, job: jobInfo() };
}

const job = { running: false, check: false, log: "", code: null as number | null, started: 0, ended: 0 };
const jobInfo = () => ({ running: job.running, check: job.check, code: job.code, started: job.started, ended: job.ended });
function startPublish(check: boolean) {
  if (job.running) return { ok: false, error: "a publish is already running" };
  Object.assign(job, { running: true, check, log: "", code: null, started: Date.now(), ended: 0 });
  const p = spawn("bash", [path.join(REPO, "tools", "publish.sh"), ...(check ? ["--check"] : [])], { cwd: REPO, env: process.env });
  const add = (b: Buffer) => { job.log += b.toString("utf8"); if (job.log.length > 400_000) job.log = job.log.slice(-400_000); };
  p.stdout.on("data", add); p.stderr.on("data", add);
  p.on("close", (code) => { Object.assign(job, { running: false, code: code ?? 1, ended: Date.now() }); });
  p.on("error", (e) => { job.log += `\n${e.message}\n`; Object.assign(job, { running: false, code: 1, ended: Date.now() }); });
  return { ok: true };
}

// ---- http plumbing -----------------------------------------------------------------------------------
function readBody(req: IncomingMessage, limit = 200 * 1024 * 1024): Promise<string> {
  return new Promise((res, rej) => {
    let size = 0; const parts: Buffer[] = [];
    req.on("data", (c: Buffer) => { size += c.length; if (size > limit) { rej(new Error("too large")); req.destroy(); } else parts.push(c); });
    req.on("end", () => res(Buffer.concat(parts).toString("utf8")));
    req.on("error", rej);
  });
}
function send(res: ServerResponse, code: number, body: unknown) {
  res.statusCode = code;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

const TEX_RE = /^\/cdn\/Maps\/+MapTextures\/(\d+)\/([12]_\d{1,3})\.png(\.webp)?(?:\?.*)?$/;

export function mapMakerPlugin(): Plugin {
  return {
    name: "pokeplay-mapmaker",
    apply: "serve",
    configureServer(server: ViteDevServer) {
      // Registered directly (not returned), so it runs BEFORE Vite's own proxy for /cdn.
      server.middlewares.use((req, res, next) => {
        const url = req.url ?? "";
        const t = TEX_RE.exec(url);
        if (t && req.method === "GET") {
          const [, num, key, webp] = t;
          const local = path.join(MAPTEX, num, `${key}.png`);
          const candidates: [string, string][] = [[local, "image/png"]];
          const pub = publishedCopy(num, key);
          if (pub) candidates.push([pub, "image/png"]);
          if (webp) candidates.push([path.join(MIRROR, num, `${key}.png.webp`), "image/webp"]);
          candidates.push([path.join(MIRROR, num, `${key}.png`), "image/png"]);
          for (const [f, type] of candidates) {
            if (fs.existsSync(f)) {
              res.setHeader("Content-Type", type);
              // painted images change while you work; the mirror copy never does
              res.setHeader("Cache-Control", f === local ? "no-store" : "public, max-age=3600");
              fs.createReadStream(f).pipe(res);
              return;
            }
          }
          return next(); // not local: the /cdn proxy asks the original game's image server
        }
        if (!url.startsWith("/__mm/")) return next();
        // SECURITY (audit 2026-12-17): this API writes maps and can start a LIVE release, and a web
        // page in the same browser can send a request to localhost without asking. So only the Map
        // Maker's own page, opened on this computer, is answered: the address must be localhost, and
        // a request that names where it came from (Origin / Sec-Fetch-Site) must come from here too.
        const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
        const origin = String(req.headers.origin ?? "");
        const site = String(req.headers["sec-fetch-site"] ?? "");
        const fromHere = LOCAL.test(String(req.headers.host ?? ""))
          && (!origin || (() => { try { return LOCAL.test(new URL(origin).host); } catch { return false; } })())
          && (!site || site === "same-origin" || site === "none");
        if (!fromHere || (req.method !== "GET" && req.method !== "POST")) return send(res, 403, { ok: false, error: "the Map Maker only answers its own page on this computer" });
        (async () => {
          try {
            const u = new URL(url, "http://x");
            if (req.method === "GET" && u.pathname === "/__mm/catalog") return send(res, 200, catalog());
            if (req.method === "GET" && u.pathname === "/__mm/backups") return send(res, 200, backups(Number(u.searchParams.get("number"))));
            if (req.method === "GET" && u.pathname === "/__mm/pending") return send(res, 200, await pending());
            if (req.method === "GET" && u.pathname === "/__mm/publish") return send(res, 200, { ...jobInfo(), log: job.log });
            if (req.method === "GET" && u.pathname === "/__mm/mtime") {
              const f = path.join(MAPS, `map${Number(u.searchParams.get("number"))}.json`);
              return send(res, 200, { mtime: fs.existsSync(f) ? fs.statSync(f).mtimeMs : null });
            }
            if (req.method === "POST") {
              const body = JSON.parse(await readBody(req));
              if (u.pathname === "/__mm/save") return send(res, 200, save(body));
              if (u.pathname === "/__mm/delete") return send(res, 200, remove(Number(body.number)));
              if (u.pathname === "/__mm/restore") return send(res, 200, restore(Number(body.number), String(body.stamp)));
              if (u.pathname === "/__mm/publish") return send(res, 200, startPublish(!!body.check));
            }
            send(res, 404, { ok: false, error: "unknown map maker call" });
          } catch (e) {
            send(res, 500, { ok: false, error: String((e as Error)?.message ?? e) });
          }
        })();
      });
    },
  };
}
