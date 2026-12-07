#!/usr/bin/env bash
# Fails if any tracked or staged file contains an em dash or en dash (spec section 28).
set -euo pipefail
pattern=$'[\u2013\u2014]'
# -I skips binary files (screenshots can contain the same bytes by chance).
# Vendored third party guidance is excluded: it is somebody else's text, kept at a pinned commit under
# its own licence, so we neither write it nor may rewrite it. The rule covers what we author.
vendored=':!packages/design-brain/skills/vendor'
if git grep -nIP "[\x{2013}\x{2014}]" -- . ':!*.lock' ':!pnpm-lock.yaml' "$vendored"; then
  echo "Found em or en dashes. Replace them with commas, colons, full stops or the word 'to'." >&2
  exit 1
fi
# Also scan untracked, not ignored files so local runs catch problems before commit.
untracked=$(git ls-files --others --exclude-standard | grep -v '^packages/design-brain/skills/vendor/' || true)
if [ -n "$untracked" ]; then
  if echo "$untracked" | tr '\n' '\0' | xargs -0 grep -nIH "$pattern" 2>/dev/null; then
    echo "Found em or en dashes in untracked files." >&2
    exit 1
  fi
fi
echo "No dashes found."
