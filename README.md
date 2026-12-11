# PokePlay Map Maker

A map editor for the PokePlay browser MMO: paint tiles, walls and objects, place NPCs, warps and
wild Pokémon, play-test, and publish. It runs inside the game project's Vite dev server
(`client/mapmaker-plugin.ts` adds the `/__mm/*` file API; `client/src/mapmaker/` is the editor),
so put these files into the game repository (same paths) and run `npm run mapmaker`.

| File | What it is |
|---|---|
| `client/mapmaker.html`, `client/src/mapmaker/` | the editor |
| `client/mapmaker-plugin.ts` | dev-server plugin: catalog, save with backups, history, publish |
| `tools/mapmaker.sh`, `tools/Map Maker.cmd` | start/stop the editor and a play-test server (Windows shortcut) |
| `tools/publish.sh` | what the editor's Publish button runs |
