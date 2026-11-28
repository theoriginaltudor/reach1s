#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="$ROOT_DIR/data"
PBF_PATH="$DATA_DIR/denmark-latest.osm.pbf"
BIN_PATH="$DATA_DIR/denmark-car.bin"
COMPILER_SRC="$ROOT_DIR/tools/osm2rch.cpp"
COMPILER_BIN="$ROOT_DIR/tools/osm2rch"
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
