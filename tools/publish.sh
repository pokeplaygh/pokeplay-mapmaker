#!/usr/bin/env bash
# Publish the Map Maker's work to the live game: what the editor's "Publish to live" button runs.
#   bash tools/publish.sh           publish (a quick release: pictures, live, then live checks)
#   bash tools/publish.sh --check   check only: says what would happen, changes nothing anywhere
#
# 1. must be on main, with no uncommitted CODE changes (only the files the Map Maker writes may differ)
# 2. if the wild Pokémon file (client/public/data/encounters.json, the one Map Maker file git tracks)
#    changed, it is committed and pushed (map files and pictures are not in git)
# 3. bash deploy/release.sh (quick): pictures to the image mirror, then live + its checks. The full
#    route with staging first is `bash deploy/release.sh --full` (Claude recommends when it is due).
set -uo pipefail
cd "$(dirname "$0")/.."
source ~/.nvm/nvm.sh >/dev/null 2>&1
CHECK=0; [ "${1:-}" = --check ] && CHECK=1
ENC=client/public/data/encounters.json
say() { echo "$@"; }
stop() { echo "⛔ $1"; echo "Nothing was published."; exit 1; }

say "== Checking"
[ "$(git rev-parse --abbrev-ref HEAD)" = main ] || stop "the project is not on its main branch"
other=$(git status --porcelain --untracked-files=no | grep -v " $ENC\$" || true)
[ -z "$other" ] || stop "there are code changes that are not committed (only map work may be uncommitted):
$other"
git fetch -q origin main 2>/dev/null || stop "could not reach GitHub to check the code is up to date"
[ "$(git rev-list --count HEAD..origin/main)" = 0 ] || stop "GitHub has newer code than this PC (git pull first)"

if ! git diff --quiet -- "$ENC"; then
  say "• wild Pokémon changed: will be committed and pushed"
  if [ $CHECK = 0 ]; then
    git add -- "$ENC"
    git commit -q -m "maps: wild Pokémon from the Map Maker

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>" || stop "the wild Pokémon could not be committed"
    say "  committed $(git log -1 --format=%h)"
  fi
fi
ahead=$(git rev-list --count origin/main..HEAD)
if [ "$ahead" != 0 ]; then
  say "• $ahead commit(s) not on GitHub yet: will be pushed"
  [ $CHECK = 1 ] || git push -q origin main || stop "pushing to GitHub failed"
fi

if [ $CHECK = 1 ]; then
  say "== Pictures"
  bash deploy/publish-maps.sh --check || stop "the pictures are not ready"
  say ""
  say "✅ Check passed. Publishing would now upload the pictures and put the maps live, then check"
  say "   that every map picture loads there. Nothing was changed."
  exit 0
fi

say "== Releasing to live"
bash deploy/release.sh
