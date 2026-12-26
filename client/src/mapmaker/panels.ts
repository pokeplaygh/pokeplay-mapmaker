// Map Maker: the right-hand panels.
import type { App } from "./main";
import { LS, landingNear } from "./main";
import { h, clear, put, field, textIn, numIn, check, select, linesIn, tidyLines, modal, toast, confirmBox, pickList } from "./ui";
import { Doc } from "./doc";
import { MapView, loadImg, npcSheetUrl, objList } from "./view";
import {
  BADGES, BATTLE_BGS, buildMap, parseMap, COND_INFO, CUSTOM_FROM, DIRS, ENC_KINDS, FUNCTION_HELP, OBJ_KINDS, RARITIES, REGIONS, TILE, TILE_INFO, condInfo, describeCond, tileInfo,
  type Cond, type EncKind, type EncRow, type ObjKind,
} from "./model";
import { openLibrary, sourceDoc, pickBrush, stampCanvas, GAME_ZOOM, refFor, saveBrush, forgetSaved, useRef, recentBrushes, savedBrushes, type BrushRef } from "./library";
import { api } from "./api";

export type Tab = "tiles" | "collision" | "objects" | "map" | "wild" | "check";
export const TABS: { id: Tab; label: string; help: string }[] = [
  { id: "tiles", label: "Tiles", help: "Choose what the brush paints" },
  { id: "collision", label: "Collision", help: "Walls, water, grass, ledges" },
  { id: "objects", label: "Objects", help: "People, exits, signs, PCs…" },
  { id: "map", label: "Map", help: "Name, size, region and other settings" },
  { id: "wild", label: "Wild", help: "Wild Pokémon in grass, water and fishing" },
  { id: "check", label: "Check", help: "Mistakes to fix" },
];

export function renderPanel(app: App, el: HTMLElement) {
  el.classList.remove("flexcol");
  if (!app.doc) {
    clear(el);
    el.append(h("div", { class: "nomap" }, h("b", {}, "No map open"), h("p", { class: "note" }, "Pick one of your maps on the Home screen, open any map from the game, or start a new one."),
      h("button", { class: "btn primary", on: { click: () => app.newDialog() } }, "＋ New map"),
      h("button", { class: "btn", on: { click: () => app.openDialog() } }, "📂 Open any map")));
    return;
  }
  if (app.tab === "tiles") return tilesPanel(app, el);
  clear(el);
  switch (app.tab) {
    case "collision": return collisionPanel(app, el);
    case "objects": return objectsPanel(app, el);
    case "map": return mapPanel(app, el);
    case "wild": return wildPanel(app, el);
    case "check": return checkPanel(app, el);
  }
}

// =====================================================================================================
// Tiles: the brush, the Tile Library (the main way to choose), recent and saved brushes, quick grab
// =====================================================================================================
const tiles = {
  root: null as HTMLElement | null, view: null as MapView | null, src: null as Doc | null, srcName: h("b", {}, "—"),
  brush: h("div", { class: "brushbox" }), recent: h("div", { class: "favs" }), favs: h("div", { class: "favs" }), loading: false,
  drag: null as null | { x: number; y: number },
};
async function setSource(app: App, n: number | "current") {
  if (tiles.loading) return;
  tiles.loading = true;
  tiles.srcName.textContent = "Loading…";
  try {
    const d = n === "current" ? app.doc! : await sourceDoc(app, n);
    tiles.src = d;
    tiles.view!.setDoc(d);
    tiles.view!.setZoom(d.meta.width * TILE > 1200 ? 0.5 : 1);
    tiles.view!.ox = 0; tiles.view!.oy = 0; tiles.view!.request();
    tiles.srcName.textContent = d === app.doc ? `${d.meta.name} (this map)` : d.meta.name;
    if (d !== app.doc) LS.set("srcMap", d.meta.number);
  } catch (e) { toast(`Could not load that map: ${(e as Error).message}`, "err"); tiles.srcName.textContent = "—"; }
  finally { tiles.loading = false; }
}
function tilesPanel(app: App, el: HTMLElement) {
  if (!tiles.root) buildTiles(app);
  if (el.firstChild !== tiles.root) { clear(el); el.append(tiles.root!); }
  el.classList.add("flexcol");
  renderBrush(app); renderRefs(app);
  if (!tiles.src) {
    const want = LS.get<number>("srcMap", NaN);
    if (Number.isInteger(want) && app.head(want)) void setSource(app, want);
    else if (app.doc && !app.doc.isNew) void setSource(app, "current");
    else void setSource(app, 1);
  }
}
function buildTiles(app: App) {
  const canvas = h("canvas", {});
  const box = h("div", { class: "srcview" }, canvas);
  tiles.view = new MapView(canvas);
  tiles.view.flags = { ...tiles.view.flags, objects: false, grid: true, collision: LS.get("srcColl", false) };
  const v = tiles.view;
  const clampX = (x: number) => Math.max(0, Math.min((v.doc?.meta.width ?? 1) - 1, x));
  const clampY = (y: number) => Math.max(0, Math.min((v.doc?.meta.height ?? 1) - 1, y));
  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || !v.doc) return;
    canvas.setPointerCapture(e.pointerId);
    const t = v.tileAt(e.clientX, e.clientY);
    tiles.drag = { x: clampX(t.x), y: clampY(t.y) };
    v.rect = { x: tiles.drag.x, y: tiles.drag.y, w: 1, h: 1, color: "rgba(62,207,142,1)" }; v.request();
  });
  canvas.addEventListener("pointermove", (e) => {
    if (!v.doc) return;
    const t = v.tileAt(e.clientX, e.clientY);
    v.hover = t.x >= 0 && t.y >= 0 && t.x < v.doc.meta.width && t.y < v.doc.meta.height ? { x: t.x, y: t.y } : null;
    if (tiles.drag) {
      const a = tiles.drag, b = { x: clampX(t.x), y: clampY(t.y) };
      v.rect = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x) + 1, h: Math.abs(a.y - b.y) + 1, color: "rgba(62,207,142,1)" };
    }
    v.request();
  });
  canvas.addEventListener("pointerup", () => {
    if (!tiles.drag || !v.doc || !v.rect) return;
    tiles.drag = null;
    const r = v.rect;
    pickBrush(app, v.doc, app.stampFrom(v.doc, r, `${v.doc.meta.name} ${r.x},${r.y} (${r.w}×${r.h})`), { x: r.x, y: r.y, w: r.w, h: r.h });
  });
  canvas.addEventListener("pointerleave", () => { v.hover = null; v.request(); });

  const collBtn = h("button", { class: "btn small" + (v.flags.collision ? " primary" : ""), title: "Show the source map's collision", on: { click: () => { v.flags.collision = !v.flags.collision; LS.set("srcColl", v.flags.collision); collBtn.classList.toggle("primary", v.flags.collision); v.request(); } } }, "🧱");
  tiles.root = h("div", { class: "tilespanel" },
    h("div", { class: "sec", style: "margin:0" }, h("h3", {}, "Brush"), tiles.brush),
    h("button", { class: "btn primary libbtn", title: "Trees, buildings, fences, water… from any map, as the game shows them (L)", on: { click: () => void openLibrary(app) } },
      h("span", { class: "big" }, "📚"), h("span", {}, h("b", {}, "Tile library"), h("small", {}, "Whole trees, houses, fences, water… from any map, shown as in the game")), h("kbd", {}, "L")),
    h("div", { class: "sec", style: "margin:0" }, h("h3", {}, "Recently used"), tiles.recent),
    h("div", { class: "sec", style: "margin:0" }, h("h3", {}, "Saved brushes"), tiles.favs),
    h("details", { class: "sec quickgrab", open: LS.get("quickGrab", false), on: { toggle: (e: Event) => LS.set("quickGrab", (e.target as HTMLDetailsElement).open) } },
      h("summary", {}, h("h3", { style: "display:inline" }, "Quick grab from a map")),
      h("div", { class: "srcbar" }, tiles.srcName, h("span", { class: "grow" }),
        h("button", { class: "btn small", title: "Grab from the map you are editing", on: { click: () => app.doc && setSource(app, "current") } }, "This map"),
        h("button", { class: "btn small", on: { click: async () => { const m = await app.chooseMap("Grab tiles from which map?"); if (m) void setSource(app, m.number); } } }, "Other map…"), collBtn),
      box,
      h("p", { class: "note" }, "Drag over the map to grab a box of it. For a bigger view at game size, use the library's Grab from the map.")));
}
function renderBrush(app: App) {
  const s = app.stamp, b = clear(tiles.brush);
  if (!s) {
    b.append(h("p", { class: "note", style: "margin:0" }, "No brush yet. Open the Tile library and click a tree, a house, some grass…"));
    return;
  }
  const solid = s.coll.filter((v) => v > 0).length;
  const pic = stampCanvas(s, 248);
  const sc = Number((pic as any).dataset.scale);
  b.append(h("div", { class: "brushpic" }, pic),
    h("div", { class: "info" }, h("b", { title: s.label }, s.label),
      `${s.w}×${s.h} tiles · ${solid ? `${solid} with collision` : "all walkable"}${sc === GAME_ZOOM ? " · shown at game size" : ""}`,
      h("div", { class: "btns" },
        h("button", { class: "btn small", title: "Keep this brush in Saved brushes", on: { click: () => saveCurrent(app) } }, "☆ Save"),
        h("button", { class: "btn small", title: "Paint with it", on: { click: () => app.setTool("brush") } }, "🖌️ Paint"))));
}
function saveCurrent(app: App) {
  const s = app.stamp; if (!s) return;
  if (app.brushRef) { saveBrush({ ...app.brushRef, label: s.label }); return renderRefs(app); }
  // a brush copied from the map being edited is remembered by that map and its box
  const m = /^(.*) (\d+),(\d+) \((\d+)×(\d+)\)$/.exec(s.label); const hd = m && app.headByName(m[1]);
  if (!m || !hd) { toast("This brush cannot be saved: save its map first.", "err"); return; }
  saveBrush(refFor(s, { meta: { number: hd.number } } as Doc, { x: +m[2], y: +m[3], w: +m[4], h: +m[5] }));
  renderRefs(app);
}
function renderRefs(app: App) {
  const row = (list: BrushRef[], empty: string, del: boolean) => list.length ? list.map((r) => h("div", { class: "fav", title: `${r.label}\nClick to paint with it`, on: { click: () => void useRef(app, r) } },
    h("img", { src: r.thumb, class: "px", style: "display:block;max-width:64px;max-height:48px" }),
    del ? h("button", { class: "del", title: "Forget", on: { click: (e: Event) => { e.stopPropagation(); forgetSaved(r); renderRefs(app); } } }, "✕") : null))
    : [h("p", { class: "note", style: "margin:0" }, empty)];
  clear(tiles.recent).append(...row(recentBrushes(), "The brushes you use show up here.", false));
  clear(tiles.favs).append(...row(savedBrushes(), "Press ☆ Save on a brush to keep it here.", true));
}

// =====================================================================================================
// Collision
// =====================================================================================================
function collisionPanel(app: App, el: HTMLElement) {
  const d = app.doc!;
  const g = app.level === "c2" ? d.c2! : d.c1;
  const counts = new Map<number, number>();
  for (const v of g.d) counts.set(v, (counts.get(v) ?? 0) + 1);
  const legend = h("div", { class: "legend" });
  let grp = "";
  const extra = [...counts.keys()].filter((v) => !TILE_INFO.some((t) => t.v === v)).map((v) => tileInfo(v));
  for (const t of [...TILE_INFO, ...extra]) {
    if (t.group !== grp) { grp = t.group; legend.append(h("div", { class: "grp" }, grp)); }
    legend.append(h("div", { class: "lrow" + (app.collValue === t.v && app.tool === "coll" ? " on" : ""), title: t.desc, on: { click: () => {
      app.collValue = t.v; LS.set("collValue", t.v); app.setTool("coll"); app.renderPanel(); } } },
      h("span", { class: "sw" }, h("i", { style: `background:${t.color}` }), h("span", {}, t.short)),
      h("span", { class: "t" }, h("b", {}, t.name), h("small", {}, t.desc)),
      counts.get(t.v) ? h("span", { class: "cnt", title: "tiles of this kind on the map" }, String(counts.get(t.v))) : null,
      h("span", { class: "v" }, String(t.v))));
  }
  const alpha = h("input", { type: "range", min: 0.2, max: 1, step: 0.05, value: String(app.view.flags.collisionAlpha), on: { input: (e: Event) => { app.view.flags.collisionAlpha = Number((e.target as HTMLInputElement).value); LS.set("flags", app.view.flags); app.view.request(); } } });
  el.append(
    h("div", { class: "sec" }, h("h3", {}, "Paint collision"),
      h("p", { class: "note" }, "Pick a kind, then paint with the Collision tool (C): pen, box or fill. Alt+click on the map picks the kind under the cursor."),
      field("Overlay strength", alpha)),
    h("div", { class: "sec" }, h("h3", {}, "Levels"),
      h("p", { class: "note" }, d.c2 ? "This map has two collision levels (bridges you walk over AND under). The 'Switch to level' tiles move the player between them. You are editing level " + (app.level === "c2" ? "2" : "1") + "." : "One collision level. Maps with bridges you can walk both over and under use a second level."),
      h("div", { class: "btns" },
        d.c2 ? h("button", { class: "btn small", on: { click: () => { app.view.flags.level = app.view.flags.level === "c1" ? "c2" : "c1"; app.renderOpts(); app.view.request(); app.renderPanel(); } } }, `Edit level ${app.level === "c2" ? 1 : 2} (Shift+L)`) : null,
        h("button", { class: "btn small", on: { click: async () => {
          if (d.c2) { if (await confirmBox("Remove level 2?", "The second collision level is deleted (Undo brings it back).", "Remove", true)) { app.view.flags.level = "c1"; d.setLevels(false); } }
          else d.setLevels(true);
        } } }, d.c2 ? "Remove level 2" : "Add a second level"))),
    h("div", { class: "sec" }, h("h3", {}, "Kinds"), legend));
}

// =====================================================================================================
// Objects
// =====================================================================================================
let objFilter = "";
function objectsPanel(app: App, el: HTMLElement) {
  const d = app.doc!, m = d.meta;
  const add = h("div", { class: "addgrid" }, OBJ_KINDS.map((k) => h("button", {
    class: app.tool === "object" && app.objKind === k.kind ? "on" : "", title: k.help,
    on: { click: () => { app.objKind = k.kind; LS.set("objKind", k.kind); app.setTool("object"); app.renderPanel(); app.renderOpts(); } },
  }, h("span", {}, k.icon), k.label)));
  // kept while the editor is open (the panel redraws on every edit), forgotten on reload
  const filter = h("input", { type: "search", placeholder: "Filter…", value: objFilter, on: { input: () => { objFilter = filter.value; drawList(); } } });
  const list = h("div", { class: "objlist" });
  const drawList = () => {
    clear(list);
    const q = filter.value.trim().toLowerCase();
    const all = objList(m).filter((o) => !q || app.objLabel(o).toLowerCase().includes(q) || o.kind.includes(q));
    all.sort((a, b) => OBJ_KINDS.findIndex((k) => k.kind === a.kind) - OBJ_KINDS.findIndex((k) => k.kind === b.kind) || a.y - b.y || a.x - b.x);
    for (const o of all) {
      const k = OBJ_KINDS.find((x) => x.kind === o.kind)!;
      const on = app.selected?.kind === o.kind && app.selected.i === o.i;
      list.append(h("div", { class: "orow" + (on ? " on" : ""), on: { click: () => app.select({ kind: o.kind, i: o.i }, true) } },
        h("span", {}, k.icon), h("span", { class: "nm" }, app.objLabel(o)), h("span", { class: "pos" }, `${o.x},${o.y}`)));
    }
    if (!all.length) list.append(h("div", { class: "orow", style: "cursor:default;color:var(--faint)" }, q ? "Nothing matches." : "No objects yet. Pick a kind above and click the map."));
  };
  drawList();
  put(el, 
    h("div", { class: "sec" }, h("h3", {}, "Add"), add, h("p", { class: "note" }, "Pick a kind, then click the map. Select tool (V): click to edit, drag to move.")),
    app.selected ? h("div", { class: "sec" }, inspector(app)) : null,
    h("div", { class: "sec" }, h("h3", {}, `On this map (${objList(m).length})`, h("span", { class: "grow" })), filter, h("div", { style: "height:6px" }), list));
}

function inspector(app: App): HTMLElement {
  const d = app.doc!, r = app.selected!;
  const k = OBJ_KINDS.find((x) => x.kind === r.kind)!;
  const arr = app.objArray(d.meta, r.kind);
  const o = arr[r.i];
  const box = h("div", { class: "inspector" });
  if (!o) return box;
  /** edit this object; `key` merges typing into one undo step */
  const ed = (label: string, fn: (o: any) => void, key?: string, rerender = false) =>
    app.edit(label, (m) => fn(app.objArray(m, r.kind)[r.i]), key ? `${r.kind}${r.i}:${key}` : undefined, rerender);
  const pos = r.kind === "rock" ? { x: o[0], y: o[1] } : o;
  box.append(h("h4", {}, h("span", {}, k.icon), h("span", {}, k.label), h("span", { class: "grow" }),
    h("button", { class: "btn small", title: "Duplicate (Ctrl+D)", on: { click: () => app.duplicateSelected() } }, "⧉"),
    h("button", { class: "btn small danger", title: "Delete (Del)", on: { click: () => app.deleteSelected() } }, "🗑")));
  box.append(h("div", { class: "row2" },
    field("X", numIn(pos.x, (v) => ed("Move", (q) => { const x = Math.max(0, Math.min(d.meta.width - 1, v)); if (r.kind === "rock") q[0] = x; else q.x = x; }, undefined, true), { min: 0, max: d.meta.width - 1 })),
    field("Y", numIn(pos.y, (v) => ed("Move", (q) => { const y = Math.max(0, Math.min(d.meta.height - 1, v)); if (r.kind === "rock") q[1] = y; else q.y = y; }, undefined, true), { min: 0, max: d.meta.height - 1 }))));
  box.append(h("p", { class: "hint", style: "margin:-4px 0 8px" }, k.help));

  switch (r.kind) {
    case "npc": {
      const sprite = h("canvas", { width: 64, height: 64 });
      const drawSprite = () => {
        const im = loadImg(npcSheetUrl(o.npcType), drawSprite);
        const g = sprite.getContext("2d")!; g.clearRect(0, 0, 64, 64);
        if (im.complete && im.naturalWidth) g.drawImage(im, 0, ({ down: 0, up: 1, left: 2, right: 3 } as any)[o.direction] * 64, 64, 64, 0, 0, 64, 64);
      };
      drawSprite();
      const dir = h("div", { class: "dirpick" }, DIRS.map((dd) => h("button", { class: o.direction === dd ? "on" : "", title: `Faces ${dd}`, on: { click: () => ed("Turn", (q) => (q.direction = dd), undefined, true) } }, { down: "↓", up: "↑", left: "←", right: "→" }[dd])));
      put(box, 
        field("Name", textIn(o.name, (v) => ed("Rename NPC", (q) => (q.name = v), "name"), { placeholder: "Shown above trainers and in the talk box" })),
        field("Looks like", h("div", { class: "spritepick" }, sprite, h("div", { style: "flex:1;display:flex;flex-direction:column;gap:5px" },
          h("b", {}, o.npcType), h("button", { class: "btn small", on: { click: async () => { const t = await chooseSprite(app, o.npcType); if (t) { LS.set("lastSprite", t); ed("Change sprite", (q) => (q.npcType = t), undefined, true); } } } }, "Change…")))),
        field("Faces", dir),
        field("Says", linesIn(o.dialogue, (v) => ed("Edit dialogue", (q) => (q.dialogue = tidyLines(v)), "dlg"), 4, "One line = one text box"), "Each line is one text box. +_root.username+ becomes the player's name."),
        check("Trainer (battles the player)", o.isTrainer, (v) => ed("Trainer", (q) => (q.isTrainer = v), undefined, true)),
        o.isTrainer ? h("div", {},
          check("Gym leader", o.isGymLeader, (v) => ed("Gym leader", (q) => (q.isGymLeader = v), undefined, true)),
          field("After losing, says", linesIn(o.defeatDialogue ?? [], (v) => ed("Defeat text", (q) => { const t = tidyLines(v); q.defeatDialogue = t.length ? t : null; }, "defeat"), 2, "Optional"), "The trainer's team is made from the map, the tile and the sprite: moving the trainer gives it a new team.")) : null,
        field("Special function", fnSelect(app, o.customFunction, "npc", (v) => ed("Special function", (q) => (q.customFunction = v), undefined, true)), o.customFunction ? FUNCTION_HELP[o.customFunction] ?? "A handler in the game code." : "What happens when the player talks to them, besides the text (shops, quests, ferries…)."),
        h("div", { class: "row2" },
          field("Quest id", numIn(o.questId, (v) => ed("Quest id", (q) => (q.questId = v)))),
          field("Number", numIn(o.number, (v) => ed("NPC number", (q) => (q.number = v))))),
      );
      break;
    }
    case "exit": {
      const hd = app.headByName(o.targetMap);
      box.append(
        field("Leads to", h("div", { style: "display:flex;gap:6px;align-items:center" },
          h("b", { style: "flex:1;color:" + (hd || o.targetMap === d.meta.name ? "inherit" : "var(--err)") }, o.targetMap || "(nowhere)", hd ? h("span", { class: "hint" }, ` #${hd.number}`) : null),
          h("button", { class: "btn small primary", on: { click: async () => { const t = await app.chooseExitTarget(o.targetMap, o.tarX, o.tarY); if (t) { LS.set("lastExitTarget", t.map); ed("Change exit", (q) => { q.targetMap = t.map; q.tarX = t.x; q.tarY = t.y; }, undefined, true); } } } }, "Change…"))),
        h("div", { class: "row2" },
          field("Arrive at X", numIn(o.tarX, (v) => ed("Exit landing", (q) => (q.tarX = v), undefined, true), { min: 0 })),
          field("Arrive at Y", numIn(o.tarY, (v) => ed("Exit landing", (q) => (q.tarY = v), undefined, true), { min: 0 }))),
        h("div", { class: "btns" },
          hd ? h("button", { class: "btn small", title: "Open the target map at the landing tile (double-click the exit does the same)", on: { click: () => app.openMap(hd.number, true, { x: o.tarX, y: o.tarY }) } }, "Go there →") : null,
          hd && !d.isNew ? h("button", { class: "btn small", title: "Add an exit in the target map that leads back here", on: { click: () => makeReturnExit(app, o) } }, "Make the way back…") : null),
        h("p", { class: "hint" }, "A locked exit stops the player in front of it; put a Blocked-exit message on the same tile to tell them why."),
      );
      break;
    }
    case "sign":
      box.append(
        field("Title", textIn(o.title, (v) => ed("Sign title", (q) => (q.title = v), "title"), { placeholder: "Optional" })),
        field("Text", linesIn(o.messages, (v) => ed("Sign text", (q) => (q.messages = tidyLines(v)), "msg"), 3), "Each line is one text box."),
        field("Special function", fnSelect(app, o.customFunction, "sign", (v) => ed("Sign function", (q) => (q.customFunction = v), undefined, true)), o.customFunction ? FUNCTION_HELP[o.customFunction] ?? "" : "Signs can also open prize shops, tutors or the clan desk."));
      break;
    case "message":
      box.append(field("Text", h("textarea", { rows: 3, value: o.message, on: { input: (e: Event) => ed("Message text", (q) => (q.message = (e.target as HTMLTextAreaElement).value), "msg") } }), "Shown when the exit on this tile is locked for the player. Give it the same conditions as the exit."));
      break;
    case "override":
      box.append(field("Collision while the conditions hold", select(TILE_INFO.map((t) => [String(t.v), `${t.name} (${t.v})`] as [string, string]), String(o.value), (v) => ed("Switch value", (q) => (q.value = Number(v)), undefined, true))));
      break;
  }
  if ("conditions" in (o ?? {}) && r.kind !== "rock") box.append(condEditor(app, o.conditions, (fn, key) => ed("Conditions", (q) => fn(q.conditions), key, !key), r.kind));
  return box;
}

function fnSelect(app: App, value: string | null, kind: "npc" | "sign", onChange: (v: string | null) => void) {
  const used = (kind === "npc" ? app.catalog.npcFunctions : app.catalog.signFunctions).map(([f, n]) => [f, `${FUNCTION_HELP[f] ? FUNCTION_HELP[f] + " — " : ""}${f} (${n}×)`] as [string, string]);
  return select([["", "None"], ...used], value ?? "", (v) => onChange(v || null));
}

async function chooseSprite(app: App, cur: string): Promise<string | null> {
  let chosen: string | null = cur;
  const grid = h("div", { class: "spritegrid" });
  const search = h("input", { type: "search", placeholder: "Search sprites…" });
  const draw = () => {
    clear(grid);
    const q = search.value.trim().toLowerCase();
    for (const s of app.catalog.npcSprites.filter((s) => !q || s.toLowerCase().includes(q))) {
      const c = h("canvas", { width: 64, height: 64 });
      const paint = () => { const im = loadImg(npcSheetUrl(s), paint); if (im.complete && im.naturalWidth) { const g = c.getContext("2d")!; g.clearRect(0, 0, 64, 64); g.drawImage(im, 0, 0, 64, 64, 0, 0, 64, 64); } };
      paint();
      const cell = h("div", { class: "sp" + (s === chosen ? " on" : ""), on: { click: () => { chosen = s; [...grid.children].forEach((x) => x.classList.remove("on")); cell.classList.add("on"); }, dblclick: () => { chosen = s; (document.querySelector(".modal .btn.primary") as HTMLElement)?.click(); } } }, c, s);
      grid.append(cell);
    }
  };
  search.addEventListener("input", draw);
  draw();
  const v = await modal("Choose a sprite", h("div", {}, search, h("div", { style: "height:8px" }), grid), [{ label: "Cancel", value: "no" }, { label: "Use it", value: "ok", kind: "primary" }], { wide: true });
  return v === "ok" ? chosen : null;
}

async function makeReturnExit(app: App, ex: { x: number; y: number; targetMap: string; tarX: number; tarY: number }) {
  const d = app.doc!; const hd = app.headByName(ex.targetMap); if (!hd) return;
  if (d.dirty) { toast("Save this map first.", "info"); return; }
  const t = await app.chooseExitTarget(ex.targetMap, ex.tarX, ex.tarY, `In "${ex.targetMap}": which tile leads back to "${d.meta.name}"?`);
  if (!t || t.map !== ex.targetMap) return;
  // land the player next to this exit, on a free walkable tile
  const near = landingNear(d, ex.x, ex.y);
  const raw = await api.mapJson(hd.number);
  const p = parseMap(raw);
  if (p.meta.exits.some((e) => e.x === t.x && e.y === t.y)) { toast(`There is already an exit at ${t.x},${t.y} in "${ex.targetMap}".`, "err"); return; }
  if (!(await confirmBox("Make the way back", `Add an exit at ${t.x},${t.y} in "${ex.targetMap}" that leads to "${d.meta.name}" (arriving at ${near.x},${near.y})? That map is saved (and backed up) right away.`, "Add it"))) return;
  p.meta.exits.push({ x: t.x, y: t.y, targetMap: d.meta.name, tarX: near.x, tarY: near.y, conditions: [] });
  const res = await api.save({ map: buildMap(p.meta, p.c1, p.c2), baseMtime: await api.mtime(hd.number) ?? undefined });
  if (!res.ok) { toast(`Not saved: ${res.error}`, "err"); return; }
  await app.refreshCatalog();
  toast(`Added the way back in "${ex.targetMap}".`, "ok");
  app.scheduleCheck();
}

function condEditor(app: App, conds: Cond[], change: (fn: (c: Cond[]) => void, key?: string) => void, kind: ObjKind) {
  const wrap = h("div", { class: "sec", style: "margin:10px 0 0" });
  const when = kind === "npc" ? "The NPC is only there while ALL of these hold." : kind === "exit" ? "The exit only works while ALL of these hold." : "Only active while ALL of these hold.";
  wrap.append(h("h3", {}, `Conditions (${conds.length})`), h("p", { class: "hint" }, conds.length ? when : `None: always active. ${when}`));
  const list = h("div", { class: "conds" });
  conds.forEach((c, i) => {
    const info = condInfo(c.type);
    let param: HTMLElement | null = null;
    if (info.param === "badge") param = select(BADGES, String(c.param1 ?? ""), (v) => change((cs) => (cs[i].param1 = v)));
    else if (info.param === "number") param = numIn(Number(c.param1) || 0, (v) => change((cs) => (cs[i].param1 = String(v))));
    else if (info.param !== "none") param = textIn(String(c.param1 ?? ""), (v) => change((cs) => (cs[i].param1 = v), `p${i}`), { placeholder: info.paramLabel ?? "" });
    list.append(h("div", { class: "cond" },
      h("button", { class: "not" + (c.isNot ? " on" : ""), title: "NOT: the opposite must be true", on: { click: () => change((cs) => (cs[i].isNot = !cs[i].isNot)) } }, "NOT"),
      h("div", { class: "body" },
        select(COND_INFO.map((x) => [String(x.type), x.label] as [string, string]), String(c.type), (v) => change((cs) => { cs[i].type = Number(v); const p = condInfo(Number(v)).param; cs[i].param1 = p === "none" ? null : p === "badge" ? BADGES[0] : p === "number" ? "1" : ""; })),
        param, h("span", { class: "desc" }, (c.isNot ? "Must NOT be true: " : "") + info.desc)),
      h("button", { class: "rm", title: "Remove", on: { click: () => change((cs) => cs.splice(i, 1)) } }, "✕")));
  });
  wrap.append(list, h("div", { class: "btns" }, h("button", { class: "btn small", on: { click: () => change((cs) => cs.push({ type: 2, isNot: false, param1: BADGES[0] })) } }, "+ Add condition")));
  return wrap;
}

// =====================================================================================================
// Map properties
// =====================================================================================================
function mapPanel(app: App, el: HTMLElement) {
  const d = app.doc!, m = d.meta;
  const ed = (label: string, fn: (m: any) => void, key?: string, re = false) => app.edit(label, fn, key, re);
  const extraKeys = Object.keys(m.extra);
  put(el, 
    h("div", { class: "sec" }, h("h3", {}, "Map"),
      field("Name", textIn(m.name, (v) => ed("Rename map", (q) => (q.name = v), "name"), {}), d.isNew ? "Exits in other maps find this map by its name." : "Renaming is checked when you save; exits in other maps can be updated too."),
      h("div", { class: "row2" },
        field("Number", h("input", { type: "text", value: d.isNew ? `${m.number} (new)` : String(m.number), disabled: true })),
        field("Region", select(REGIONS, m.region, (v) => ed("Region", (q) => (q.region = v), undefined, true)))),
      field("Battle background", select(BATTLE_BGS.map((b) => [b, b || "Default"] as [string, string]), m.battleBg ?? "", (v) => ed("Battle background", (q) => (q.battleBg = v || null), undefined, true)), "Only \"rock\" changes anything today (no grass rustle)."),
      check("Indoors", m.isIndoors, (v) => ed("Indoors", (q) => (q.isIndoors = v), undefined, true), "Houses, Pokémon Centers, gyms"),
      check("Cave", m.isCave, (v) => ed("Cave", (q) => (q.isCave = v), undefined, true)),
      check("Underwater", m.isUnderwater, (v) => ed("Underwater", (q) => (q.isUnderwater = v), undefined, true), "Reached with Dive")),
    h("div", { class: "sec" }, h("h3", {}, "Size"),
      h("p", { class: "note" }, `${m.width} × ${m.height} tiles (${m.width * TILE} × ${m.height * TILE} px, ${Math.ceil(m.width / 64) * Math.ceil(m.height / 64)} picture piece${Math.ceil(m.width / 64) * Math.ceil(m.height / 64) > 1 ? "s" : ""}).`),
      h("button", { class: "btn", on: { click: () => resizeDialog(app) } }, "Resize…")),
    h("div", { class: "sec" }, h("h3", {}, "Dive target"),
      h("p", { class: "note" }, m.diveMap ? `Diving on a Dive spot here takes the player to "${m.diveMap.mapName}" at ${m.diveMap.x},${m.diveMap.y}.` : "None. Maps with Dive-spot water need one (where Dive takes the player)."),
      h("div", { class: "btns" },
        h("button", { class: "btn small", on: { click: async () => { const t = await app.chooseExitTarget(m.diveMap?.mapName ?? "", m.diveMap?.x ?? 0, m.diveMap?.y ?? 0, "Where does Dive lead?"); if (t) ed("Dive target", (q) => (q.diveMap = { x: t.x, y: t.y, mapName: t.map }), undefined, true); } } }, m.diveMap ? "Change…" : "Set…"),
        m.diveMap ? h("button", { class: "btn small", on: { click: () => ed("Remove dive target", (q) => (q.diveMap = null), undefined, true) } }, "Remove") : null)),
    h("div", { class: "sec" }, h("h3", {}, "Pictures"),
      h("p", { class: "note" }, d.isNew ? "Saved into maptex/ on the first save." :
        `${d.texDirty ? "Changed (saved on the next save). " : ""}${app.head(m.number)?.localTex ? "This map's pictures are your edited copy (maptex/" + m.number + ")." : "This map's pictures are the game's originals."}${m.texVersion ? ` Version ${m.texVersion}.` : ""}`),
      d.missingImages.length ? h("p", { class: "note warn" }, `Missing pieces: ${d.missingImages.join(", ")}.`) : null),
    extraKeys.length ? h("div", { class: "sec" }, h("h3", {}, "Other settings"), h("p", { class: "note" }, `Kept unchanged: ${extraKeys.join(", ")}.`)) : null,
    h("div", { class: "sec" }, h("h3", {}, "Copies"),
      h("div", { class: "btns" },
        h("button", { class: "btn small", disabled: d.isNew, title: "A new custom map with everything copied", on: { click: () => duplicateDialog(app) } }, "Duplicate as a new map…"),
        h("button", { class: "btn small", disabled: d.isNew, on: { click: () => historyDialog(app) } }, "History / restore…"),
        m.number >= CUSTOM_FROM && !d.isNew ? h("button", { class: "btn small danger", on: { click: () => deleteMap(app) } }, "Delete map…") : null)),
  );
}

async function resizeDialog(app: App) {
  const d = app.doc!, m = d.meta;
  const st = { w: m.width, h: m.height, ax: 0, ay: 0, fill: 1 };
  const anchors = h("div", { class: "anchor" });
  const drawA = () => { clear(anchors); for (const ay of [0, 0.5, 1]) for (const ax of [0, 0.5, 1]) anchors.append(h("button", { class: st.ax === ax && st.ay === ay ? "on" : "", title: "Keep the map here", on: { click: (e: Event) => { e.preventDefault(); st.ax = ax; st.ay = ay; drawA(); } } })); };
  drawA();
  const body = h("div", {},
    h("div", { class: "row2" }, field("Width", numIn(st.w, (v) => (st.w = v), { min: 1, max: 512 })), field("Height", numIn(st.h, (v) => (st.h = v), { min: 1, max: 512 }))),
    h("div", { class: "row2" }, field("Keep the old map at", anchors, "Growing adds space on the other sides; shrinking cuts them."),
      field("New tiles are", select([["1", "Walls (blocked)"], ["0", "Walkable"]], "1", (v) => (st.fill = Number(v))), "Their picture starts empty (black).")),
    h("p", { class: "hint" }, "Objects move with the map; any that end up outside are removed. Undo restores everything."));
  if ((await modal("Resize map", body, [{ label: "Cancel", value: "no" }, { label: "Resize", value: "ok", kind: "primary" }])) !== "ok") return;
  if (st.w < 1 || st.h < 1 || st.w > 512 || st.h > 512) { toast("Size must be 1-512.", "err"); return; }
  if (!d.canPaintImages) { toast("Some pictures did not load, so the map cannot be resized safely.", "err"); return; }
  const dropped = d.resize(st.w, st.h, st.ax, st.ay, st.fill);
  app.view.fit();
  toast(`Resized to ${st.w}×${st.h}.${dropped ? ` ${dropped} object(s) fell outside and were removed.` : ""}`, "ok");
}

async function duplicateDialog(app: App) {
  if (!(await app.guardUnsaved())) return;
  const d = app.doc!;
  const st = { name: `${d.meta.name} copy`, number: app.nextNumber() };
  const body = h("div", {}, field("Name", textIn(st.name, (v) => (st.name = v))), field("Number", numIn(st.number, (v) => (st.number = v), { min: CUSTOM_FROM })),
    h("p", { class: "hint" }, "Exits are copied as they are, so the copy leads to the same places. Nothing leads INTO the copy until you add an exit somewhere."));
  if ((await modal("Duplicate as a new map", body, [{ label: "Cancel", value: "no" }, { label: "Duplicate", value: "ok", kind: "primary" }])) !== "ok") return;
  const name = st.name.trim();
  if (!name || app.headByName(name)) { toast(name ? `"${name}" already exists.` : "Give it a name.", "err"); return; }
  if (app.head(st.number)) { toast(`Number ${st.number} is taken.`, "err"); return; }
  if (!d.canPaintImages) d.acceptMissing();
  app.setDoc(d.duplicateAs(st.number, name));
  toast(`"${name}" made. Press Save to write it.`, "ok");
}

async function historyDialog(app: App) {
  const d = app.doc!;
  const list = await api.backups(d.meta.number);
  if (!list.length) { toast("No backups yet. One is made each time you save.", "info"); return; }
  let chosen: string | null = null;
  const pick = pickList(list, (b) => h("div", {}, h("span", {}, b.stamp.replace(/T(\d\d)-(\d\d)-(\d\d)-\d+Z$/, " $1:$2:$3 UTC")), h("span", { class: "meta" }, b.why)), (b) => `${b.stamp} ${b.why}`, (b) => (chosen = b.stamp), { height: 300 });
  const v = await modal(`History of "${d.meta.name}"`, h("div", {}, h("p", { class: "note" }, "Each save keeps the version before it. Restoring makes a backup of the current version first."), pick.el), [{ label: "Close", value: "no" }, { label: "Restore selected", value: "ok", kind: "danger" }], { wide: true });
  if (v !== "ok" || !chosen) return;
  if (d.dirty && !(await confirmBox("Discard unsaved changes?", "Restoring replaces the map, including changes you have not saved.", "Restore", true))) return;
  const r = await api.restore(d.meta.number, chosen);
  if (!r.ok) { toast(`Not restored: ${r.error}`, "err"); return; }
  d.markSaved(); // the reload below replaces it
  await app.refreshCatalog();
  await app.openMap(d.meta.number, false);
  toast("Restored.", "ok");
}

async function deleteMap(app: App) {
  const d = app.doc!;
  const links = app.catalog.maps.filter((m) => (m.exits ?? []).includes(d.meta.name));
  if (!(await confirmBox("Delete this map?", `"${d.meta.name}" (#${d.meta.number}) will be removed from the game files. A backup is kept in local/backups/mapmaker/.${links.length ? ` ${links.length} map(s) still have exits leading here: ${links.map((l) => l.name).join(", ")}.` : ""}`, "Delete", true))) return;
  const r = await api.remove(d.meta.number);
  if (!r.ok) { toast(`Not deleted: ${r.error}`, "err"); return; }
  d.markSaved();
  app.doc = null; app.view.setDoc(null);
  await app.refreshCatalog();
  app.renderTop(); app.renderStatus(); app.renderEmpty(); app.renderOpts(); app.renderPanel();
  toast("Deleted (backup kept).", "ok");
}

// =====================================================================================================
// Wild Pokémon
// =====================================================================================================
function wildPanel(app: App, el: HTMLElement) {
  const d = app.doc!;
  const KIND_HELP: Record<EncKind, string> = { grass: "Tall grass (and cave floors marked as grass).", surf: "While surfing on water.", fish: "Fishing while facing water (the rod decides the level range)." };
  const sp = h("datalist", { id: "mm-species" });
  void api.species().then((list) => list.forEach((s) => sp.append(h("option", { value: s.id }, `#${s.num} ${s.name}`))));
  el.append(sp, h("p", { class: "note" }, `Which wild Pokémon appear on "${d.meta.name}". Saved into data/encounters.json with the map.`));
  for (const kind of ENC_KINDS) {
    const rows: EncRow[] = d.enc?.[kind] ?? [];
    const sec = h("div", { class: "sec" }, h("h3", {}, `${{ grass: "🌿 Grass", surf: "🌊 Surfing", fish: "🎣 Fishing" }[kind]} (${rows.length})`), h("p", { class: "hint" }, KIND_HELP[kind]));
    const ed = (label: string, fn: (rows: EncRow[]) => void, key?: string, re = false) => app.edit(label, (_m, doc) => {
      doc.enc ??= {};
      const r = (doc.enc[kind] ??= []);
      fn(r);
      if (!r.length) delete doc.enc[kind];
      if (!Object.keys(doc.enc).length) doc.enc = null;
    }, key, re);
    if (rows.length) sec.append(h("div", { class: "enchead" }, h("span", {}), h("span", {}, "Pokémon"), h("span", {}, "Min"), h("span", {}, "Max"), h("span", {}, "How often"), h("span", {})));
    const box = h("div", { class: "enc" });
    rows.forEach((r, i) => {
      const icon = h("img", { src: `/pokemon/front/${r.species}.png`, alt: "", on: { error: (e: Event) => ((e.target as HTMLImageElement).style.visibility = "hidden") } });
      box.append(h("div", { class: "encrow" }, icon,
        h("input", { type: "text", list: "mm-species", value: r.species, spellcheck: false, on: { change: (e: Event) => ed("Wild species", (rs) => (rs[i].species = (e.target as HTMLInputElement).value.trim().toLowerCase()), undefined, true) } }),
        numIn(r.min, (v) => ed("Wild level", (rs) => (rs[i].min = v), undefined, true), { min: 1, max: 100 }),
        numIn(r.max, (v) => ed("Wild level", (rs) => (rs[i].max = v), undefined, true), { min: 1, max: 100 }),
        select(RARITIES, r.rarity, (v) => ed("Wild rarity", (rs) => (rs[i].rarity = v), undefined, true)),
        h("button", { class: "rm", title: "Remove", on: { click: () => ed("Remove wild Pokémon", (rs) => rs.splice(i, 1), undefined, true) } }, "✕")));
    });
    sec.append(box, h("div", { class: "btns" },
      h("button", { class: "btn small", on: { click: () => ed("Add wild Pokémon", (rs) => rs.push({ species: rs[rs.length - 1]?.species ?? "pidgey", min: rs[rs.length - 1]?.min ?? 3, max: rs[rs.length - 1]?.max ?? 5, rarity: "Common" }), undefined, true) } }, "+ Add")));
    el.append(sec);
  }
  el.append(h("div", { class: "sec" }, h("h3", {}, "Copy"),
    h("button", { class: "btn small", on: { click: async () => {
      const m = await app.chooseMap("Copy the wild Pokémon of which map?"); if (!m) return;
      const all = await api.encounters(); const t = all[m.name];
      if (!t) { toast(`"${m.name}" has no wild Pokémon.`, "info"); return; }
      app.edit("Copy wild Pokémon", (_m, doc) => (doc.enc = JSON.parse(JSON.stringify(t))), undefined, true);
      toast(`Copied from "${m.name}".`, "ok");
    } } }, "Copy from another map…"),
    h("p", { class: "hint" }, "Rarity: Common, Uncommon, Rare, VeryRare, ExtremelyRare — the same weights the original game used.")));
}

// =====================================================================================================
// Check
// =====================================================================================================
function checkPanel(app: App, el: HTMLElement) {
  if (!app.doc) { el.append(h("p", { class: "note" }, "Open a map to check it.")); return; }
  const ps = app.problems;
  el.append(h("div", { class: "sec" }, h("h3", {}, "Problems", h("span", { class: "grow" }), h("button", { class: "btn small", on: { click: () => void app.runCheck() } }, "Check again"))));
  if (!ps.length) { el.append(h("div", { class: "allgood" }, h("div", { style: "font-size:30px" }, "✓"), "No problems found.")); return; }
  const icon = { error: "⛔", warn: "⚠", info: "ℹ" };
  for (const p of ps) el.append(h("div", { class: `prob ${p.level}`, title: p.x !== undefined ? "Show on the map" : "", on: { click: () => {
    if (p.x !== undefined && p.y !== undefined) { app.view.centerOn(p.x, p.y); app.view.flash(p.x, p.y); const o = app.doc && objList(app.doc.meta).find((q) => q.x === p.x && q.y === p.y); if (o) app.select({ kind: o.kind, i: o.i }); }
    else if (p.fix === "wild") app.setTab("wild");
    else if (p.fix === "link") app.help();
  } } }, h("span", { class: "ic" }, icon[p.level]), h("span", {}, p.text)));
  el.append(h("p", { class: "hint", style: "margin-top:10px" }, "⛔ must fix · ⚠ probably wrong · ℹ worth knowing"));
}

export { describeCond };
