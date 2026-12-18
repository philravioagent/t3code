#!/usr/bin/env bash
# Rebase this fork's branch onto newer upstream T3 Code, check it, and build the macOS app.
#
#   fork/update.sh                 # rebase onto upstream/main
#   fork/update.sh v0.1.17         # rebase onto a release tag
#   fork/update.sh --no-push ...   # skip pushing the branch to origin
#
# Stops on a rebase conflict; resolve it, run `git rebase --continue`, then run this again.

push=true
if [[ "${1:-}" == "--no-push" ]]; then
  push=false
  shift
fi
target="${1:-upstream/main}"

repo_root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo_root"

# nvm does not tolerate `set -u`, so load it first.
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
# shellcheck disable=SC1091
source "$NVM_DIR/nvm.sh" >/dev/null 2>&1
node_version="$(sed -n 's/^ *"node": "\(.*\)"$/\1/p' package.json | head -1)"
nvm install "$node_version" >/dev/null && nvm use "$node_version" >/dev/null
command -v vp >/dev/null || npm install --global vite-plus >/dev/null

set -euo pipefail

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }
fail() { printf '\n\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

[[ -z "$(git status --porcelain)" ]] || fail "Commit or stash your changes first."
[[ ! -d "$(git rev-parse --git-path rebase-merge)" && ! -d "$(git rev-parse --git-path rebase-apply)" ]] ||
  fail "A rebase is in progress. Finish it with \`git rebase --continue\`, then run this again."

say "Fetching upstream"
git fetch upstream --tags --prune
git rev-parse --verify --quiet "$target^{commit}" >/dev/null || fail "Unknown target: $target"

old_base="$(git merge-base HEAD upstream/main)"
# The app migrates its database forward on launch; an older build may refuse to open it.
git merge-base --is-ancestor "$old_base" "$target" ||
  fail "$target is older than this branch's base ($(git rev-parse --short "$old_base")). Pick a newer target."

say "Rebasing $(git branch --show-current) onto $target"
git rebase "$target" || fail "Rebase stopped on a conflict. Resolve it, run \`git rebase --continue\`, then run this again.
For apps/web/src/i18n/translations/*.json: take upstream's file and re-add this fork's keys (vp run i18n:check confirms)."

say "Installing dependencies"
vp i
export PATH="$repo_root/node_modules/.bin:$PATH"

say "Checking"
vp run check:changed
(cd apps/web && vp test run --project browser src/components/chat/ThreadDetailsPrRow.browser.test.tsx)

monitor="native/resource-monitor/target/aarch64-apple-darwin/release/t3-resource-monitor"
if [[ ! -x "$monitor" ]] || ! git diff --quiet "$old_base" "$target" -- native/resource-monitor; then
  say "Building the resource monitor through the local crates.io proxy"
  proxy_port=47811
  node fork/crates-proxy.mjs "$proxy_port" &
  proxy_pid=$!
  trap 'kill "$proxy_pid" 2>/dev/null || true' EXIT
  sleep 1
  cargo build --locked --release \
    --manifest-path native/resource-monitor/Cargo.toml \
    --target aarch64-apple-darwin \
    --config 'source.crates-io.replace-with="local-mirror"' \
    --config "source.local-mirror.registry=\"sparse+http://127.0.0.1:$proxy_port/index/\""
  kill "$proxy_pid" 2>/dev/null || true
  wait "$proxy_pid" 2>/dev/null || true
  trap - EXIT
fi

say "Building the macOS app"
T3CODE_DESKTOP_REUSE_RESOURCE_MONITOR=1 vp run dist:desktop:dmg:arm64

if $push; then
  say "Pushing to origin"
  git push --force-with-lease origin HEAD
fi

dmg="$(ls -t release/*-arm64.dmg | head -1)"
say "Done: $repo_root/$dmg"
echo "Quit T3 Code, open the .dmg, drag the app over the installed one, and relaunch."
