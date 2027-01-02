#!/usr/bin/env bash
# Ein Durchgang: bisherige Sicherungen holen, neue dazulegen, alles als einen einzigen Stand ohne Verlauf ablegen. So bleibt von alten Sicherungen nichts übrig.
set -euo pipefail
T=$(mktemp -d); O="$T/stand"; mkdir "$O"; DA=0
if git fetch -q --depth 1 origin stand 2>/dev/null; then git archive FETCH_HEAD | tar -x -C "$O"; DA=1; fi
VOR=$(cd "$O" && find . -type f | sort | xargs -r sha256sum | sha256sum)
node helfer/ablage.mjs "$O"
printf '# Sicherungen\n\nVerschlüsselte Spielstände, je Gerät eine Datei. Lesen kann sie nur die App auf diesem Gerät.\n' > "$O/README.md"
NACH=$(cd "$O" && find . -type f | sort | xargs -r sha256sum | sha256sum)
if [ "$DA" = 1 ] && [ "$VOR" = "$NACH" ]; then echo "nichts Neues"; exit 0; fi
G=$(git rev-parse --absolute-git-dir); cd "$O"
export GIT_INDEX_FILE="$T/index" GIT_AUTHOR_NAME=Zauberwall GIT_AUTHOR_EMAIL=noreply@github.com GIT_COMMITTER_NAME=Zauberwall GIT_COMMITTER_EMAIL=noreply@github.com
git --git-dir="$G" --work-tree=. add -A -f .
S=$(git --git-dir="$G" commit-tree "$(git --git-dir="$G" write-tree)" -m "Sicherungen")
git --git-dir="$G" push -q -f origin "$S:refs/heads/stand"
echo "abgelegt"
