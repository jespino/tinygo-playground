#!/bin/sh
# Build all examples, both for the simulator and for the real board.
# Pass the names of examples to only build those.
set -e
cd "$(dirname "$0")"
examples=$(pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp ../tinygo-template/go.mod ../tinygo-template/go.sum "$tmp"
[ $# -gt 0 ] || set -- */
for name in "$@"; do
	name=${name%/}
	mkdir "$tmp/$name"
	cp "$name/main.go" "$tmp/$name"
	board=$(sed -n 's|.*"location": "parts/\(.*\)\.json", "x": 0, "y": 0.*|\1|p' "$name/circuit.json" | head -n 1)
	echo "$name $board"
done > "$tmp/list"
cd "$tmp"
export GOFLAGS=-mod=mod
xargs -P "${JOBS:-4}" -L 1 sh -c '
	tags=$(echo "$2" | tr - _)
	tinygo build -o "$1/sim.wasm" -target wasi -tags "$tags" "./$1" > "$1/log" 2>&1 &&
	tinygo build -o "$1/firmware.elf" -target "$2" "./$1" >> "$1/log" 2>&1 &&
	echo "ok    $1" || { echo "FAIL  $1 ($2)"; cat "$1/log"; exit 1; }
' check < list
