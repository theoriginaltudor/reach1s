#!/usr/bin/env python3
"""
build-schools.py - Build data/denmark-schools.json with 100% official Danish government data:
  1) Official Oct 2026 3-year 9th-grade exam GPA + socioeconomic teaching effect (UE)
     (Børne- og Undervisningsministeriet via CEPOS 3-årig supplerende tabel)
  2) Official STIL Institutionsregisteret (institutionsregisteret.stil.dk) exact 6-digit
     institutionNumber -> official latitude, longitude, and street address
  3) Pre-snapped RCH1 road-graph node IDs from data/denmark-car.bin
"""

import json
import math
import re
import struct
import subprocess
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
PDF_URL = "https://admin.cepos.dk/wp-content/uploads/2026/10/UE2026-3-arig-supplerende-info_link-pa-hjemmeside-.pdf"
STIL_URL = "https://institutionsregisteret.stil.dk/frontend-api/Institutions"
PDF_PATH = DATA_DIR / "ue2026-3arig.pdf"
TXT_PATH = DATA_DIR / "ue2026-3arig.txt"
STIL_PATH = DATA_DIR / "stil-institutions.json"
GRAPH_PATH = DATA_DIR / "denmark-car.bin"
OUT_PATH = DATA_DIR / "denmark-schools.json"


def ensure_inputs():
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if not PDF_PATH.exists():
        if Path("/tmp/ue2026.pdf").exists():
            PDF_PATH.write_bytes(Path("/tmp/ue2026.pdf").read_bytes())
        else:
            print(f"[build-schools] Downloading {PDF_URL}...")
            urllib.request.urlretrieve(PDF_URL, PDF_PATH)

    if not TXT_PATH.exists():
        if Path("/tmp/ue2026.txt").exists():
            TXT_PATH.write_text(Path("/tmp/ue2026.txt").read_text(encoding="utf-8"), encoding="utf-8")
        else:
            print("[build-schools] Extracting PDF text via macOS PDFKit...")
            swift_code = f'''
import Foundation
import PDFKit
let doc = PDFDocument(url: URL(fileURLWithPath: "{PDF_PATH}"))!
var all = ""
for i in 0..<doc.pageCount {{ if let s = doc.page(at: i)?.string {{ all += s + "\\n" }} }}
try all.write(toFile: "{TXT_PATH}", atomically: true, encoding: .utf8)
'''
            subprocess.run(["swift", "-e", swift_code], check=True)

    if not STIL_PATH.exists():
        if Path("/tmp/stil-inst.json").exists():
            STIL_PATH.write_bytes(Path("/tmp/stil-inst.json").read_bytes())
        else:
            print(f"[build-schools] Downloading official STIL Institutionsregisteret from {STIL_URL}...")
            req = urllib.request.Request(STIL_URL, headers={"User-Agent": "reach1s/1.0"})
            with urllib.request.urlopen(req, timeout=30) as resp:
                STIL_PATH.write_bytes(resp.read())


def parse_schools_txt():
    text = TXT_PATH.read_text(encoding="utf-8")
    flat = re.sub(r"\s+", " ", text)
    flat = re.sub(r"^.*?Signifikant - 3-årig\s*", "", flat)

    row_re = re.compile(
        r"(?P<name>.+?)\s+"
        r"(?P<id>\d{6})\s+"
        r"(?P<type>Folkeskoler|Friskoler og private grundskoler|Efterskoler)\s+"
        r"(?P<kommune>[A-Za-zÆØÅæøå\-]+(?:\s+[A-Za-zÆØÅæøå\-]+)?)\s+"
        r"(?P<gpa>\d+(?:,\d+)?)\s+"
        r"(?P<exp>\d+(?:,\d+)?)\s+"
        r"(?P<ue>-?\d+(?:,\d+)?)\s+"
        r"(?P<sig>Ja|Nej)(?=\s|$)"
    )

    schools = []
    for m in row_re.finditer(flat):
        stype_raw = m.group("type")
        stype = "public" if stype_raw == "Folkeskoler" else ("private" if "Friskoler" in stype_raw else "efterskole")
        schools.append({
            "id": m.group("id"),
            "name": m.group("name").strip(),
            "type": stype,
            "kommune": m.group("kommune").strip(),
            "gpa": float(m.group("gpa").replace(",", ".")),
            "expected": float(m.group("exp").replace(",", ".")),
            "ue": float(m.group("ue").replace(",", ".")),
            "sig": m.group("sig") == "Ja",
        })
    return schools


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

    def snap(self, lat: float, lon: float, max_m: float = 3000.0):
        lon_span = max(1e-5, self.max_lon - self.min_lon)
        lat_span = max(1e-5, self.max_lat - self.min_lat)
        cc = max(0, min(self.cols - 1, int(((lon - self.min_lon) / lon_span) * self.cols)))
        cr = max(0, min(self.rows - 1, int(((lat - self.min_lat) / lat_span) * self.rows)))
        cos_lat = math.cos(math.radians(lat))
        mpdl = 111320.0 * cos_lat

        best_u = -1
        best_sq = max_m * max_m
        for ring in range(0, 6):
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


def main():
    ensure_inputs()
    schools = parse_schools_txt()
    day_schools = [s for s in schools if s["type"] in ("public", "private")]
    print(f"[build-schools] Parsed {len(schools)} total schools ({len(day_schools)} Folkeskoler + Friskoler/Privatskoler)")

    stil_raw = json.loads(STIL_PATH.read_text(encoding="utf-8"))
    by_id = {}
    for row in stil_raw:
        num = row.get("institutionNumber")
        if num is None:
            continue
        by_id[str(num).zfill(6)] = row
        by_id[str(num)] = row

    snapper = RchSnapper(GRAPH_PATH)
    final_records = []
    missing = []

    for s in day_schools:
        row = by_id.get(s["id"]) or by_id.get(s["id"].lstrip("0"))
        if not row or row.get("latitude") is None or row.get("longitude") is None:
            missing.append(s)
            continue
        lat = float(row["latitude"])
        lon = float(row["longitude"])
        # Sanity check inside Denmark bbox
        if not (54.3 <= lat <= 58.0 and 7.8 <= lon <= 15.6):
            missing.append(s)
            continue
        u = snapper.snap(lat, lon)
        if u < 0:
            missing.append(s)
            continue
        addr_parts = [p for p in [row.get("address"), f"{row.get('postalCode') or ''} {row.get('postalDistrict') or ''}".strip()] if p]
        final_records.append({
            "id": s["id"],
            "n": s["name"],
            "t": 0 if s["type"] == "public" else 1,
            "k": s["kommune"],
            "a": ", ".join(addr_parts),
            "g": s["gpa"],
            "e": s["expected"],
            "ue": s["ue"],
            "sig": 1 if s["sig"] else 0,
            "lat": round(lat, 5),
            "lon": round(lon, 5),
            "u": u,
        })

    by_gpa = sorted(final_records, key=lambda x: (-x["g"], -x["ue"]))
    for i, r in enumerate(by_gpa, 1):
        r["rg"] = i
    by_ue = sorted(final_records, key=lambda x: (-x["ue"], -x["g"]))
    for i, r in enumerate(by_ue, 1):
        r["ru"] = i

    final_records.sort(key=lambda x: x["rg"])

    # Also append all active official Rudolf Steiner / Waldorf grundskoler from STIL
    # (Exam-free / prøvefri schools do not appear in the 9th-grade FP9 exam table!)
    existing_ids = {r["id"] for r in final_records}
    steiner_terms = ("steiner", "waldorf", "vidar skolen", "michael skolen", "michaelskolen", "kristofferskolen", "freja skolen")
    steiner_added = 0
    for row in stil_raw:
        if row.get("institutionType") != "Friskoler og private grundskoler":
            continue
        if row.get("activeCode") not in (1, 2, "1", "2") or row.get("monthTerminated") is not None:
            continue
        nm = (row.get("institutionName") or "").strip()
        web = (row.get("website") or "").lower()
        eml = (row.get("email") or "").lower()
        hay = f"{nm.lower()} {web} {eml}"
        if not any(k in hay for k in steiner_terms):
            continue
        sid = str(row.get("institutionNumber") or "").zfill(6)
        if sid in existing_ids:
            # Tag if already present
            for rec in final_records:
                if rec["id"] == sid:
                    rec["st"] = 1
            continue
        if row.get("latitude") is None or row.get("longitude") is None:
            continue
        lat = float(row["latitude"])
        lon = float(row["longitude"])
        if not (54.3 <= lat <= 58.0 and 7.8 <= lon <= 15.6):
            continue
        u = snapper.snap(lat, lon)
        if u < 0:
            continue
        addr_parts = [p for p in [row.get("address"), f"{row.get('postalCode') or ''} {row.get('postalDistrict') or ''}".strip()] if p]
        kommune = (row.get("locationMunicipality") or "").replace(" Kommune", "").replace("s Kommune", "").strip()
        final_records.append({
            "id": sid,
            "n": nm,
            "t": 1,
            "st": 1,
            "k": kommune,
            "a": ", ".join(addr_parts),
            "g": 0.0,
            "e": 0.0,
            "ue": 0.0,
            "sig": 0,
            "lat": round(lat, 5),
            "lon": round(lon, 5),
            "u": u,
            "rg": 9999,
            "ru": 9999,
        })
        existing_ids.add(sid)
        steiner_added += 1

    OUT_PATH.write_text(json.dumps({
        "source": "Børne- og Undervisningsministeriet / STIL & CEPOS 2026 (3-årig 9. kl. afgangsprøve + aktive Steinerskoler)",
        "totalDaySchools": len(day_schools),
        "steinerCount": steiner_added,
        "schools": final_records,
    }, ensure_ascii=False), encoding="utf-8")

    pub_cnt = sum(1 for r in final_records if r["t"] == 0)
    priv_cnt = sum(1 for r in final_records if r["t"] == 1 and not r.get("st"))
    print(f"[build-schools] Exact STIL ID match: {len(final_records) - steiner_added} / {len(day_schools)} -> {pub_cnt} Folkeskoler, {priv_cnt} Friskoler/Privatskoler + {steiner_added} active Rudolf Steiner schools")
    if missing:
        print(f"[build-schools] Missing ({len(missing)}): {[m['name'] for m in missing[:10]]}")
    print(f"[build-schools] Wrote {OUT_PATH} ({OUT_PATH.stat().st_size/1024:.1f} KB)")
    print("[build-schools] Top 15 schools by 3-year Exam GPA:")
    for r in final_records[:15]:
        kind = "Public " if r["t"] == 0 else "Private"
        print(f"  #{r['rg']:>3} {r['n']:<36} ({r['k']:<14}) {kind}  GPA {r['g']:>4.1f}  (exp {r['e']:.1f}, UE {r['ue']:+.1f})  {r['a']}")


if __name__ == "__main__":
    main()
