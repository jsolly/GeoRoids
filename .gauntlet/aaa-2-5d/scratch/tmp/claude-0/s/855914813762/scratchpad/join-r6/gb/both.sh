cd "$(dirname "$0")"
for j in "$@"; do node run.mjs "$j"; done
