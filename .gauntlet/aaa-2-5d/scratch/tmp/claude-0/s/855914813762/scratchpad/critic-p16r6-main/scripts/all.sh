cd "$(dirname "$0")"
node play.mjs $1 engine-torch full
node play.mjs $1 stock
node play.mjs $1 engine-vane
exit 0
