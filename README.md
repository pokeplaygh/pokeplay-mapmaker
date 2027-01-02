# PokePlay Map Maker

The map editor of [PokePlay](https://github.com/pokeplaygh/pokeplay), a browser Pokémon MMO. Open any
of the game's maps or start a new one, paint it, fill it with NPCs, doors and wild Pokémon, walk
around it in the real game, and publish it.

It is not a program of its own: it runs inside the game's dev server and edits the game's own files.

## What it does

- **Open any map.** A browser with search, region and kind filters, and a picture of each map.
- **Paint the pictures.** Two layers, the ground and what is drawn over the player (roofs, treetops),
  in 32-pixel tiles.
- **Paint what tiles do.** Walls, water, tall grass, ledges, ice and every other tile kind the game
  knows, on both collision layers.
- **A Tile Library of whole pieces.** Trees, houses, fences and ponds found in the game's maps and
  offered as they look in the game, not as loose fragments. A region library collects the pieces of
  every map of a region once and keeps them in the browser.
- **Place things.** NPCs with their sprite, lines, facing, trainer and gym-leader settings, special
  functions (shops, quests, ferries) and the conditions under which they appear; exits and warps
  with their landing spot; signs; messages for locked exits; collision that switches with a
  condition; mining rock spots.
- **Set the wild Pokémon.** A table per method (grass, fishing, surfing) with rarities and levels.
- **Map settings.** Name, region, size, battle background, overlay, Dive target.
- **Resize** a map; what stands on it moves with it.
- **Undo and redo** (Ctrl+Z).
- **Find mistakes before you play.** A problem list: an exit that leads to no map, lands outside
  its target or on a blocked tile; an NPC whose sprite does not exist, who blocks an exit or shares
  a tile with another; tall grass or water with no wild Pokémon set; tiles with no picture; a name
  another map already has.
- **Play test** in the real game with one click.
- **Backups.** Every save keeps the version before it; any of them can be put back.
- **Publish.** Shows what differs from the live game (new, changed, removed maps) and releases it,
  or only checks.

New maps get numbers from 10000 up; the original maps keep theirs.

## Install

Put these files into a checkout of the game, at the same paths, then:

```bash
npm install
npm run mapmaker                 # the editor, in your browser
npm run dev:server               # in a second terminal: needed for Play test
```

On Windows with WSL, `tools/Map Maker.cmd` does both with a double-click and switches them off again
when you close it. It expects the game in `~/projects/pokeplay` inside WSL; change the path in the
file if yours is elsewhere.

## Files

| File | What it is |
|---|---|
| `client/mapmaker.html` | The editor's page. |
| `client/src/mapmaker/main.ts` | The editor: tools, keys, the top bar. |
| `client/src/mapmaker/model.ts` | The map format in one place. It mirrors what the game reads, and keeps every field the editor does not edit exactly as it found it. |
| `client/src/mapmaker/doc.ts` | The open map: its data, picture layers, wild table, undo and redo. |
| `client/src/mapmaker/layer.ts` | A picture layer, held in the same 2048-pixel pieces the game loads. |
| `client/src/mapmaker/view.ts` | The zoomable picture of the map with its overlays. |
| `client/src/mapmaker/panels.ts` | The panels on the right: settings, objects, wild Pokémon, problems. |
| `client/src/mapmaker/library.ts`, `pieces.ts`, `regionlib.ts` | The Tile Library and how whole pieces are found. |
| `client/src/mapmaker/browser.ts` | The map browser. |
| `client/src/mapmaker/problems.ts` | The checks. |
| `client/src/mapmaker/publish.ts` | The Publish dialog. |
| `client/src/mapmaker/api.ts` | Talking to the dev server. |
| `client/mapmaker-plugin.ts` | The dev-server side: a small file API under `/__mm/` (catalog, save with backup, delete, backups, restore, what differs from live, publish). It exists only under `vite`, never in a build, so none of it reaches players. |
| `tools/mapmaker.sh` | Start, stop and status of the editor and a play-test game server. The play-test saves are throwaway and separate from real player data. |
| `tools/Map Maker.cmd` | The Windows shortcut. |
| `tools/publish.sh` | What the Publish button runs. |

## How it stays safe

- **Nothing is lost on open and save.** Every real map of the game is read into the editor's model
  and written back in a test, and must come out the same map. Saving a map you did not change writes
  the same bytes back.
- **A deleted map is backed up, never destroyed,** and only maps the editor made (10000 and up) can
  be deleted.
- **The editor is never shipped.** A build of the game builds the game's page alone.

## Tests

From the game's root:

```bash
npx tsx client/src/mapmaker/model.test.ts
(cd server && npx tsx ../client/src/mapmaker/format.test.ts)
(cd server && npx tsx ../client/src/mapmaker/pieces.test.ts)
(cd server && npx tsx ../client/src/mapmaker/problems.test.ts)
```

## Credits

Pokémon and all related names, art and music belong to Nintendo, Game Freak and The Pokémon Company.
PokePlay is an unofficial fan project and is not affiliated with or endorsed by them.
