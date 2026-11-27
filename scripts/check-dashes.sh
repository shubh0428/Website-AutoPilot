#!/usr/bin/env bash
# Fails if any tracked or staged file contains an em dash or en dash (spec section 28).
set -euo pipefail
pattern=$'[\u2013\u2014]'
# -I skips binary files (screenshots can contain the same bytes by chance).
if git grep -nIP "[\x{2013}\x{2014}]" -- . ':!*.lock' ':!pnpm-lock.yaml'; then
  echo "Found em or en dashes. Replace them with commas, colons, full stops or the word 'to'." >&2
  exit 1
fi
# Also scan untracked, not ignored files so local runs catch problems before commit.
untracked=$(git ls-files --others --exclude-standard)
if [ -n "$untracked" ]; then
  if echo "$untracked" | tr '\n' '\0' | xargs -0 grep -nIH "$pattern" 2>/dev/null; then
    echo "Found em or en dashes in untracked files." >&2
    exit 1
  fi
fi
echo "No dashes found."
