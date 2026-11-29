#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="$ROOT_DIR/data"
PBF_PATH="$DATA_DIR/denmark-latest.osm.pbf"
BIN_PATH="$DATA_DIR/denmark-car.bin"
FAC_PATH="$DATA_DIR/denmark-facilities.json"
POP_PATH="$DATA_DIR/denmark-pop.bin"
COMPILER_SRC="$ROOT_DIR/tools/osm2rch.cpp"
COMPILER_BIN="$ROOT_DIR/tools/osm2rch"
M2_SRC="$ROOT_DIR/tools/osm2m2.cpp"
M2_BIN="$ROOT_DIR/tools/osm2m2"
GEOFABRIK_URL="https://download.geofabrik.de/europe/denmark-latest.osm.pbf"

mkdir -p "$DATA_DIR"

if [[ ! -f "$PBF_PATH" ]]; then
  echo "[build-denmark] Downloading Denmark OSM extract from Geofabrik..."
  curl -L -f --progress-bar -o "$PBF_PATH" "$GEOFABRIK_URL"
else
  echo "[build-denmark] Using existing $PBF_PATH"
fi

if [[ ! -x "$COMPILER_BIN" || "$COMPILER_SRC" -nt "$COMPILER_BIN" ]]; then
  echo "[build-denmark] Compiling osm2rch..."
  clang++ -O3 -std=c++20 -pthread "$COMPILER_SRC" -lz -o "$COMPILER_BIN"
fi

echo "[build-denmark] Building RCH1 binary road graph..."
# Clip to Denmark proper (excluding Faroe Islands & long North Atlantic ferries) for tight spatial grid
"$COMPILER_BIN" "$PBF_PATH" "$BIN_PATH" --bbox 7.8,54.3,15.6,58.0

if [[ ! -x "$M2_BIN" || "$M2_SRC" -nt "$M2_BIN" ]]; then
  echo "[build-denmark] Compiling osm2m2..."
  clang++ -O3 -std=c++20 -pthread "$M2_SRC" -lz -o "$M2_BIN"
fi

echo "[build-denmark] Extracting Milestone 2 facilities & population grid..."
"$M2_BIN" "$PBF_PATH" "$BIN_PATH" "$FAC_PATH" "$POP_PATH"

if [[ -f "$ROOT_DIR/tools/osm2green.cpp" ]]; then
  GREEN_BIN="$ROOT_DIR/tools/osm2green"
  if [[ ! -x "$GREEN_BIN" || "$ROOT_DIR/tools/osm2green.cpp" -nt "$GREEN_BIN" ]]; then
    echo "[build-denmark] Compiling osm2green..."
    clang++ -O3 -std=c++20 -pthread "$ROOT_DIR/tools/osm2green.cpp" -lz -o "$GREEN_BIN"
  fi
  echo "[build-denmark] Extracting playgrounds & green areas proximity grid..."
  "$GREEN_BIN" "$PBF_PATH" "$BIN_PATH" "$DATA_DIR/denmark-green.bin"
fi

if [[ -f "$ROOT_DIR/tools/build-schools.py" ]]; then
  echo "[build-denmark] Building official 2026 ranked Denmark schools dataset..."
  python3 "$ROOT_DIR/tools/build-schools.py"
fi

if [[ -f "$ROOT_DIR/tools/build-livability.py" ]]; then
  echo "[build-denmark] Building income, official list & live house offers datasets..."
  python3 "$ROOT_DIR/tools/build-livability.py"
fi

if [[ -f "$ROOT_DIR/tools/gtfs2transit.py" ]]; then
  echo "[build-denmark] Building Rejseplanen GTFS nationwide transit RAPTOR timetable..."
  python3 "$ROOT_DIR/tools/gtfs2transit.py"
fi
