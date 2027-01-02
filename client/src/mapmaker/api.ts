// Map Maker: talking to the dev server (client/mapmaker-plugin.ts) and reading game data files.
export interface MapHead {
  number: number; name: string; indexName: string; width: number; height: number; region: string;
  isIndoors: boolean; isCave: boolean; isUnderwater: boolean; texCols: number; texRows: number; texUpper: boolean;
  texVersion: number; exits: string[]; dive: string | null; npcTypes: string[]; hasGrass: boolean; hasWater: boolean;
  localTex: boolean; custom: boolean; missing?: boolean;
}
export interface Catalog {
  maps: MapHead[]; npcSprites: string[]; npcFunctions: [string, number][]; signFunctions: [string, number][];
  mirror: boolean; customFrom: number;
}
export interface SaveResult { ok: boolean; error?: string; conflict?: boolean; number: number; mtime: number; backup: string | null; linksUpdated: string[] }
export interface Species { id: string; name: string; num: number }
export interface PublishJob { running: boolean; check: boolean; code: number | null; started: number; ended: number; log?: string }
export interface Pending {
  changes: { number: number; name: string; what: "new" | "changed" | "removed" }[];
  pictures: number[]; wild: boolean; job: PublishJob;
}

async function getJson<T>(url: string): Promise<T> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return r.json();
}
async function post<T>(url: string, body: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
  return j as T;
}

let species: Promise<Species[]> | null = null;

export const api = {
  catalog: () => getJson<Catalog>("/__mm/catalog"),
  mapJson: (n: number) => getJson<any>(`/maps/map${n}.json`),
  mtime: async (n: number) => (await getJson<{ mtime: number | null }>(`/__mm/mtime?number=${n}`)).mtime,
  encounters: () => getJson<Record<string, any>>("/data/encounters.json"),
  save: (body: unknown) => post<SaveResult>("/__mm/save", body),
  remove: (number: number) => post<{ ok: boolean; error?: string; backup?: string }>("/__mm/delete", { number }),
  backups: (number: number) => getJson<{ stamp: string; why: string; hasMap: boolean; hasTex: boolean }[]>(`/__mm/backups?number=${number}`),
  restore: (number: number, stamp: string) => post<{ ok: boolean; error?: string }>("/__mm/restore", { number, stamp }),
  pending: () => getJson<Pending>("/__mm/pending"),
  publish: (check: boolean) => post<{ ok: boolean; error?: string }>("/__mm/publish", { check }),
  publishStatus: () => getJson<PublishJob>("/__mm/publish"),
  species: () => (species ??= getJson<Record<string, { num: number; name: string }>>("/data/dex.json").then((d) =>
    Object.entries(d).filter(([, v]) => v && v.num > 0).map(([id, v]) => ({ id, name: v.name, num: v.num })).sort((a, b) => a.num - b.num || a.name.localeCompare(b.name)))),
};
