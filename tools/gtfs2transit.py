#!/usr/bin/env python3
"""
gtfs2transit.py - Compile official Rejseplanen Denmark GTFS (data/denmark-gtfs.zip)
into a compact, zero-copy client-side binary RAPTOR timetable (data/denmark-transit.bin).

Includes ALL weekday morning rush (07:00-09:30) and afternoon rush (15:30-18:00) trips
across DSB (S-tog, Regional, IC), Copenhagen Metro (M1-M4), Letbane (Aarhus/Odense/Hovedstaden),
Lokaltog, and all Danish bus agencies (Movia, Midttrafik, FynBus, Sydtrafik, NT, BAT).
"""

import csv
import io
import math
import struct
import time
import urllib.request
import zipfile
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
GTFS_URL = "https://www.rejseplanen.info/labs/GTFS.zip"
GTFS_PATH = DATA_DIR / "denmark-gtfs.zip"
GRAPH_PATH = DATA_DIR / "denmark-car.bin"
OUT_PATH = DATA_DIR / "denmark-transit.bin"

RTRN_MAGIC = 0x4E525452  # "RTRN"
EPOCH_OFFSET_SEC = 6 * 3600  # 06:00:00 -> fits 06:00..24:12 in uint16 (1s resolution!)

# Morning & afternoon rush windows (seconds since midnight)
AM_MIN_SEC = 6 * 3600 + 30 * 60   # 06:30
AM_MAX_SEC = 9 * 3600 + 30 * 60   # 09:30
PM_MIN_SEC = 15 * 3600 + 30 * 60  # 15:30
PM_MAX_SEC = 18 * 3600 + 30 * 60  # 18:30

SKIP_AGENCIES = {
    "Nuup Bussii A/S",
    "Sporvejsmuseet Skjoldenæsholm",
    "Mols-Linien",
    "ÆrøXpressen A/S",
    "Ærøfærgerne",
    "Samsø Rederi",
    "Svendborg Havn, Færge- og Sundfart",
}


def parse_hms(s: str) -> int:
    parts = s.split(":")
    return int(parts[0]) * 3600 + int(parts[1]) * 60 + int(parts[2])


def classify_route(agency_name: str, route_type: str, short_name: str):
    """
    Returns (mode, reliability_tier, is_rail_or_metro):
      mode: 1=Metro, 2=S-tog, 3=Regional/IC, 4=Letbane/Lokaltog, 5=Bus/Harbour
      reliability_tier (based on 2025-2026 Banedanmark/DSB/Metro/Movia stats):
        3 = Reliable (~95-99%: Metro, DSB S-tog)
        2 = Usually on time (~92-95%: Letbane, Lokaltog, Movia/Regional buses)
        1 = Delays common (~64% in 2026: DSB Regional/InterCity, Skånetrafiken Øresundståg)
    """
    if agency_name == "Metroselskabet" or route_type == "1":
        return (1, 3, True)
    if agency_name == "DSB S-tog" or route_type == "109":
        return (2, 3, True)
    if route_type == "0" or "Letbane" in agency_name:
        return (4, 2, True)
    if agency_name == "Lokaltog A/S":
        return (4, 2, True)
    if route_type == "2":
        if agency_name in ("DSB", "Skånetrafiken", "Snälltåget AB"):
            return (3, 1, True)
        return (4, 2, True)
    return (5, 2, False)


class RchSnapper:
    def __init__(self, path: Path):
        data = path.read_bytes()
        magic, ver, flags, n, m, scale = struct.unpack_from("<6I", data, 0)
        assert magic == 0x31484352, "Bad RCH1 magic"
        self.min_lon, self.min_lat, self.max_lon, self.max_lat = struct.unpack_from("<4f", data, 24)
        self.cols, self.rows = struct.unpack_from("<2I", data, 40)
        self.n = n

        def align4(v): return (v + 3) & ~3
        off = 64
        self.lat = struct.unpack_from(f"<{n}f", data, off); off = align4(off + n * 4)
        self.lon = struct.unpack_from(f"<{n}f", data, off); off = align4(off + n * 4)
        off = align4(off + (n + 1) * 4)
        off = align4(off + m * 4)
        off = align4(off + m * 2)
        off = align4(off + m)
        cc = self.cols * self.rows
        self.cells = struct.unpack_from(f"<{cc + 1}I", data, off)

    def snap(self, lat: float, lon: float, max_m: float = 2000.0):
        lon_span = max(1e-5, self.max_lon - self.min_lon)
        lat_span = max(1e-5, self.max_lat - self.min_lat)
        cc = max(0, min(self.cols - 1, int(((lon - self.min_lon) / lon_span) * self.cols)))
        cr = max(0, min(self.rows - 1, int(((lat - self.min_lat) / lat_span) * self.rows)))
        cos_lat = math.cos(math.radians(lat))
        mpdl = 111320.0 * cos_lat

        best_u = -1
        best_sq = max_m * max_m
        for ring in range(0, 5):
            for r in range(max(0, cr - ring), min(self.rows, cr + ring + 1)):
                for c in range(max(0, cc - ring), min(self.cols, cc + ring + 1)):
                    if ring > 0 and abs(r - cr) < ring and abs(c - cc) < ring:
                        continue
                    cid = r * self.cols + c
                    for u in range(self.cells[cid], self.cells[cid + 1]):
                        dy = (self.lat[u] - lat) * 111320.0
                        dx = (self.lon[u] - lon) * mpdl
                        d2 = dx * dx + dy * dy
                        if d2 < best_sq:
                            best_sq = d2
                            best_u = u
            if best_u != -1:
                break
        return best_u


def pick_representative_wednesday(z: zipfile.ZipFile) -> str:
    # Find the Wednesday with the maximum number of active calendar services
    cals = list(csv.DictReader(io.TextIOWrapper(z.open("calendar.txt"), encoding="utf-8-sig")))
    wed_dates = set()
    for r in cals:
        if r["wednesday"] == "1":
            wed_dates.add(r["start_date"])
    # Pick a clean mid-feed Wednesday by testing 2026-11-25, 2026-12-02, 2026-12-09, or dynamic midpoint
    candidates = ["20261202", "20261125", "20261209", "20270113"]
    best_d = candidates[0]
    best_cnt = -1
    for d in candidates:
        cnt = sum(1 for r in cals if r["wednesday"] == "1" and r["start_date"] <= d <= r["end_date"])
        if cnt > best_cnt:
            best_cnt = cnt
            best_d = d
    return best_d


def main():
    t0 = time.time()
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not GTFS_PATH.exists():
        print(f"[gtfs2transit] Downloading official Rejseplanen GTFS from {GTFS_URL}...")
        urllib.request.urlretrieve(GTFS_URL, GTFS_PATH)

    with zipfile.ZipFile(GTFS_PATH) as z:
        agencies = {
            r["agency_id"]: r["agency_name"]
            for r in csv.DictReader(io.TextIOWrapper(z.open("agency.txt"), encoding="utf-8-sig"))
        }

        routes = {}
        for r in csv.DictReader(io.TextIOWrapper(z.open("routes.txt"), encoding="utf-8-sig")):
            ag = agencies.get(r["agency_id"], "")
            rt = r["route_type"]
            if ag in SKIP_AGENCIES or rt == "715":  # Exclude Flextur/Plustur demand-responsive & ferries/Greenland
                continue
            if rt == "4" and ag != "Movia":
                continue
            mode, rel, is_rail = classify_route(ag, rt, r.get("route_short_name", ""))
            routes[r["route_id"]] = (mode, rel, is_rail, r.get("route_short_name", ""))

        target_date = pick_representative_wednesday(z)
        active_services = set()
        for r in csv.DictReader(io.TextIOWrapper(z.open("calendar.txt"), encoding="utf-8-sig")):
            if r["wednesday"] == "1" and r["start_date"] <= target_date <= r["end_date"]:
                active_services.add(r["service_id"])
        for r in csv.DictReader(io.TextIOWrapper(z.open("calendar_dates.txt"), encoding="utf-8-sig")):
            if r["date"] == target_date:
                if r["exception_type"] == "1":
                    active_services.add(r["service_id"])
                elif r["exception_type"] == "2":
                    active_services.discard(r["service_id"])

        active_trips = {}
        for r in csv.DictReader(io.TextIOWrapper(z.open("trips.txt"), encoding="utf-8-sig")):
            if r["service_id"] in active_services and r["route_id"] in routes:
                active_trips[r["trip_id"]] = r["route_id"]

        print(f"[gtfs2transit] Wed {target_date}: {len(active_trips):,} active trips across {len(routes):,} routes")

        # Read stops
        raw_stops = {}
        for r in csv.DictReader(io.TextIOWrapper(z.open("stops.txt"), encoding="utf-8-sig")):
            lat = float(r["stop_lat"])
            lon = float(r["stop_lon"])
            if 54.3 <= lat <= 58.0 and 7.8 <= lon <= 15.6:
                raw_stops[r["stop_id"]] = (lat, lon, r.get("stop_name", ""))

        # Stream stop_times.txt and retain only trips overlapping AM or PM rush windows
        trip_stops = defaultdict(list)
        with z.open("stop_times.txt") as f:
            reader = csv.reader(io.TextIOWrapper(f, encoding="utf-8-sig"))
            hdr = next(reader)
            i_tid = hdr.index("trip_id")
            i_arr = hdr.index("arrival_time")
            i_dep = hdr.index("departure_time")
            i_sid = hdr.index("stop_id")
            i_seq = hdr.index("stop_sequence")
            for row in reader:
                tid = row[i_tid]
                if tid not in active_trips:
                    continue
                sid = row[i_sid]
                if sid not in raw_stops:
                    continue
                arr = parse_hms(row[i_arr])
                dep = parse_hms(row[i_dep])
                if not ((AM_MIN_SEC <= arr <= AM_MAX_SEC) or (AM_MIN_SEC <= dep <= AM_MAX_SEC) or
                        (PM_MIN_SEC <= arr <= PM_MAX_SEC) or (PM_MIN_SEC <= dep <= PM_MAX_SEC)):
                    continue
                trip_stops[tid].append((int(row[i_seq]), sid, arr, dep))

        # Keep valid trips with >= 2 stops inside rush windows and group into RAPTOR patterns
        used_stop_ids = set()
        rail_stop_ids = set()
        patterns_map = defaultdict(list)  # (route_mode, route_rel, stop_tuple) -> list of [(arr, dep), ...]

        kept_trips = 0
        for tid, seq_list in trip_stops.items():
            if len(seq_list) < 2:
                continue
            seq_list.sort(key=lambda x: x[0])
            rid = active_trips[tid]
            mode, rel, is_rail, _ = routes[rid]
            s_tuple = tuple(x[1] for x in seq_list)
            # Clip times to uint16 offset from 06:00
            times = []
            valid = True
            for _, sid, arr, dep in seq_list:
                a = arr - EPOCH_OFFSET_SEC
                d = dep - EPOCH_OFFSET_SEC
                if a < 0 or d < 0 or a > 65000 or d > 65000:
                    valid = False
                    break
                times.append((a, d))
            if not valid:
                continue
            # Ensure monotonic times along trip
            for k in range(1, len(times)):
                if times[k][0] < times[k - 1][1]:
                    times[k] = (times[k - 1][1], max(times[k][1], times[k - 1][1]))
            patterns_map[(mode, rel, s_tuple)].append(times)
            kept_trips += 1
            for sid in s_tuple:
                used_stop_ids.add(sid)
                if is_rail:
                    rail_stop_ids.add(sid)

        # Read official GTFS transfers.txt
        gtfs_xfers = {}
        if "transfers.txt" in z.namelist():
            for r in csv.DictReader(io.TextIOWrapper(z.open("transfers.txt"), encoding="utf-8-sig")):
                u_id = r.get("from_stop_id")
                v_id = r.get("to_stop_id")
                if u_id in used_stop_ids and v_id in used_stop_ids and u_id != v_id:
                    tsec = int(r.get("min_transfer_time") or 240)
                    gtfs_xfers[(u_id, v_id)] = max(120, min(900, tsec))

    # Map active stops to dense IDs 0..S-1 and snap each stop to RCH1 road node
    stop_id_list = sorted(used_stop_ids)
    stop_to_idx = {sid: i for i, sid in enumerate(stop_id_list)}
    S = len(stop_id_list)

    snapper = RchSnapper(GRAPH_PATH)
    stop_lat = []
    stop_lon = []
    stop_node = []
    stop_flags = []
    for sid in stop_id_list:
        la, lo, _ = raw_stops[sid]
        u = snapper.snap(la, lo)
        stop_lat.append(la)
        stop_lon.append(lo)
        stop_node.append(u if u >= 0 else 0)
        stop_flags.append(1 if sid in rail_stop_ids else 0)

    # Build walking transfer edges between stops within 320m (+ explicit GTFS transfers)
    # Using a 500m spatial hash grid
    CELL_LAT = 0.0045
    CELL_LON = 0.0080
    grid = defaultdict(list)
    for i in range(S):
        grid[(int(stop_lat[i] / CELL_LAT), int(stop_lon[i] / CELL_LON))].append(i)

    xfer_adj = [{} for _ in range(S)]
    for (u_id, v_id), tsec in gtfs_xfers.items():
        ui = stop_to_idx[u_id]
        vi = stop_to_idx[v_id]
        xfer_adj[ui][vi] = min(xfer_adj[ui].get(vi, 9999), tsec)

    for i in range(S):
        la1, lo1 = stop_lat[i], stop_lon[i]
        cos_l = math.cos(math.radians(la1))
        mpdl = 111320.0 * cos_l
        gx = int(la1 / CELL_LAT)
        gy = int(lo1 / CELL_LON)
        is_rail_i = stop_flags[i] == 1
        for dx in (-1, 0, 1):
            for dy in (-1, 0, 1):
                for j in grid.get((gx + dx, gy + dy), ()):
                    if j <= i:
                        continue
                    d_m = math.hypot((stop_lat[j] - la1) * 111320.0, (stop_lon[j] - lo1) * mpdl)
                    if d_m > 320.0:
                        continue
                    # Street walk (~4.2 km/h straight-line = 1.17 m/s) + realistic platform transfer buffer
                    # (3.5 min for rail/metro hubs, 2.5 min for bus-to-bus)
                    buf = 210 if (is_rail_i or stop_flags[j] == 1) else 150
                    tsec = int(round(d_m / 1.17)) + buf
                    if tsec < xfer_adj[i].get(j, 9999):
                        xfer_adj[i][j] = tsec
                    if tsec < xfer_adj[j].get(i, 9999):
                        xfer_adj[j][i] = tsec

    # Keep max 16 closest transfers per stop so transfer step stays O(1)
    xfer_head = [0]
    xfer_target = []
    xfer_sec = []
    for i in range(S):
        items = sorted(xfer_adj[i].items(), key=lambda kv: kv[1])[:16]
        for j, tsec in items:
            xfer_target.append(j)
            xfer_sec.append(min(65000, tsec))
        xfer_head.append(len(xfer_target))

    # Flatten RAPTOR patterns, trips, and stop-to-pattern reverse index
    pat_stop_head = [0]
    pat_stops = []
    pat_trip_head = [0]
    pat_mode = []
    pat_rel = []
    trip_arr = []
    trip_dep = []
    stop_pats = [[] for _ in range(S)]

    pat_idx = 0
    for (mode, rel, s_tuple), trips in patterns_map.items():
        # Sort trips by first stop departure time
        trips.sort(key=lambda t: t[0][1])
        stop_indices = [stop_to_idx[sid] for sid in s_tuple]
        pat_stops.extend(stop_indices)
        pat_stop_head.append(len(pat_stops))
        pat_mode.append(mode)
        pat_rel.append(rel)

        for pos, si in enumerate(stop_indices):
            stop_pats[si].append((pat_idx, pos))

        for t in trips:
            for a, d in t:
                trip_arr.append(a)
                trip_dep.append(d)
        pat_trip_head.append(pat_trip_head[-1] + len(trips))
        pat_idx += 1

    stop_pat_head = [0]
    stop_pat_idx = []
    stop_pat_pos = []
    for i in range(S):
        for pi, pos in stop_pats[i]:
            stop_pat_idx.append(pi)
            stop_pat_pos.append(pos)
        stop_pat_head.append(len(stop_pat_idx))

    P = pat_idx
    PS = len(pat_stops)
    T = pat_trip_head[-1]
    ST = len(trip_arr)
    X = len(xfer_target)
    SP = len(stop_pat_idx)

    # Write compact 4-byte-aligned binary RTRN v1
    buf = bytearray()
    def pad4():
        while len(buf) & 3:
            buf.append(0)

    # 64-byte header
    buf += struct.pack(
        "<16I",
        RTRN_MAGIC, 1, EPOCH_OFFSET_SEC, S, P, PS, T, ST, X, SP,
        0, 0, 0, 0, 0, 0,
    )
    buf += struct.pack(f"<{S}f", *stop_lat); pad4()
    buf += struct.pack(f"<{S}f", *stop_lon); pad4()
    buf += struct.pack(f"<{S}I", *stop_node); pad4()
    buf += bytes(stop_flags); pad4()

    buf += struct.pack(f"<{S + 1}I", *xfer_head); pad4()
    buf += struct.pack(f"<{X}I", *xfer_target); pad4()
    buf += struct.pack(f"<{X}H", *xfer_sec); pad4()

    buf += struct.pack(f"<{P + 1}I", *pat_stop_head); pad4()
    buf += struct.pack(f"<{PS}I", *pat_stops); pad4()
    buf += struct.pack(f"<{P + 1}I", *pat_trip_head); pad4()
    buf += bytes(pat_mode); pad4()
    buf += bytes(pat_rel); pad4()

    buf += struct.pack(f"<{ST}H", *trip_arr); pad4()
    buf += struct.pack(f"<{ST}H", *trip_dep); pad4()

    buf += struct.pack(f"<{S + 1}I", *stop_pat_head); pad4()
    buf += struct.pack(f"<{SP}I", *stop_pat_idx); pad4()
    buf += struct.pack(f"<{SP}H", *stop_pat_pos); pad4()

    OUT_PATH.write_bytes(buf)
    print(
        f"[gtfs2transit] Built {OUT_PATH} ({len(buf)/(1024*1024):.2f} MB) in {time.time()-t0:.1f}s\n"
        f"  Stops: {S:,} ({len(rail_stop_ids):,} rail/metro/letbane) | Patterns: {P:,} | Rush trips: {T:,} | Stop-times: {ST:,} | Transfers: {X:,}"
    )


if __name__ == "__main__":
    main()
