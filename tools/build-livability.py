#!/usr/bin/env python3
"""
build-livability.py - Build 100% official & live Danish livability datasets for reach1s:
  1) data/denmark-income.geojson   - Official 2025 Danmarks Statistik (IFOR22 median disposable income
                                     + INDKP101 average gross wage & pre-tax income) for all 98 municipalities
  2) data/denmark-avoid-areas.json - Official Dec 1, 2025 Social- og Boligministeriet list of
                                     Parallelsamfund (5), Udsatte boligområder (2), and key Forebyggelsesområder
  3) data/denmark-houses.json      - Live active houses for sale (villas & terraced houses) across Denmark
                                     from Boligsiden API, pre-snapped to RCH1 road-graph node IDs

  --houses-only rebuilds just (3). The Home Finder dev server runs it nightly
  (scripts/vite-houses-refresh.ts); `npm run data:houses` runs it by hand.

  --listings off replaces (3) with an empty file marked "disabled": the app then
  shows the map without listings, and every later refresh leaves the file alone.
  --listings on fetches fresh listings and ends that. This is the switch to pull
  Boligsiden data off a live site quickly (npm run data:listings:off / :on).

  Set REACH1S_CONTACT (a URL or email) to put a contact in the Boligsiden
  User-Agent, so they can reach whoever runs the fetch.
"""

import argparse
import concurrent.futures
import os
import sys
import tempfile
import json
import math
import urllib.parse
import urllib.request
from pathlib import Path

from rch import RchSnapper

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data"
GRAPH_PATH = DATA_DIR / "denmark-car.bin"
INCOME_OUT = DATA_DIR / "denmark-income.geojson"
AVOID_OUT = DATA_DIR / "denmark-avoid-areas.json"
HOUSES_OUT = DATA_DIR / "denmark-houses.json"

MUNI_GEOJSON_URL = "https://raw.githubusercontent.com/magnuslarsen/geoJSON-Danish-municipalities/master/municipalities/municipalities.geojson"
STATBANK_URL = "https://api.statbank.dk/v1/data"
BOLIGSIDEN_URL = "https://api.boligsiden.dk/search/cases"
# A refresh that comes back with fewer homes than this share of the current file is
# treated as a failed fetch (API change, partial outage) and the old file is kept.
MIN_KEEP_RATIO = 0.6
# Denmark always has far more listings than this; fewer means the fetch broke.
MIN_HOUSES = 1000
# Abort instead of writing a partial snapshot when more than this share of pages fail.
MAX_FAILED_PAGE_SHARE = 0.1
HOUSES_SOURCE = "Boligsiden live active listings (houses, townhouses & family apartments ≥75m²)"
BOLIGSIDEN_UA = "reach1s-home-finder/1.0"


def boligsiden_user_agent() -> str:
    contact = os.environ.get("REACH1S_CONTACT", "").strip()
    return f"{BOLIGSIDEN_UA} (+{contact})" if contact else BOLIGSIDEN_UA


def post_statbank(table: str, variables: list):
    body = json.dumps({"table": table, "format": "JSONSTAT", "lang": "en", "variables": variables}).encode()
    req = urllib.request.Request(
        STATBANK_URL,
        data=body,
        headers={"Content-Type": "application/json", "User-Agent": "reach1s/1.0"},
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode("utf-8"))


def simplify_ring(ring, eps=0.0022):
    # Iterative Douglas-Peucker simplification (2D lon/lat) to keep GeoJSON compact & crisp
    pts = [(round(p[0], 4), round(p[1], 4)) for p in ring]
    if len(pts) <= 6:
        return [[p[0], p[1]] for p in pts]
    eps2 = eps * eps

    def perp_dist2(p, a, b):
        dx = b[0] - a[0]
        dy = b[1] - a[1]
        if dx == 0.0 and dy == 0.0:
            return (p[0] - a[0]) ** 2 + (p[1] - a[1]) ** 2
        t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)
        t = max(0.0, min(1.0, t))
        px = a[0] + t * dx
        py = a[1] + t * dy
        return (p[0] - px) ** 2 + (p[1] - py) ** 2

    keep = [False] * len(pts)
    keep[0] = True
    keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        lo, hi = stack.pop()
        if hi - lo <= 1:
            continue
        max_d2 = -1.0
        idx = -1
        a, b = pts[lo], pts[hi]
        for i in range(lo + 1, hi):
            d2 = perp_dist2(pts[i], a, b)
            if d2 > max_d2:
                max_d2 = d2
                idx = i
        if max_d2 > eps2 and idx != -1:
            keep[idx] = True
            stack.append((lo, idx))
            stack.append((idx, hi))

    out = [[pts[i][0], pts[i][1]] for i in range(len(pts)) if keep[i]]
    if len(out) < 4:
        return None
    if out[0] != out[-1]:
        out.append(out[0])
    return out


def ring_area_abs(ring):
    a = 0.0
    for i in range(len(ring) - 1):
        a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1]
    return abs(a) * 0.5


def build_income_geojson():
    print("[build-livability] Fetching 2025 Danmarks Statistik income data (IFOR22 + INDKP101)...")
    d_med = post_statbank("IFOR22", [
        {"code": "DECILGR", "values": ["5DC"]},
        {"code": "KOMMUNEDK", "values": ["*"]},
        {"code": "Tid", "values": ["2025"]},
    ])["dataset"]
    med_by_code = {}
    k_idx = d_med["dimension"]["KOMMUNEDK"]["category"]["index"]
    k_lbl = d_med["dimension"]["KOMMUNEDK"]["category"]["label"]
    for code, i in k_idx.items():
        if code != "000" and d_med["value"][i] is not None:
            med_by_code[str(int(code)).zfill(3)] = (k_lbl[code], int(round(d_med["value"][i])))

    d_wage = post_statbank("INDKP101", [
        {"code": "OMRÅDE", "values": ["*"]},
        {"code": "ENHED", "values": ["121"]},
        {"code": "KOEN", "values": ["MOK"]},
        {"code": "INDKOMSTTYPE", "values": ["115", "105"]},
        {"code": "Tid", "values": ["2025"]},
    ])["dataset"]
    o_idx = d_wage["dimension"]["OMRÅDE"]["category"]["index"]
    t_idx = d_wage["dimension"]["INDKOMSTTYPE"]["category"]["index"]
    n_t = len(t_idx)
    wage_by_code = {}
    pretax_by_code = {}
    for code, oi in o_idx.items():
        if len(code) == 3 and code != "000":
            c3 = str(int(code)).zfill(3)
            v_w = d_wage["value"][oi * n_t + t_idx["115"]]
            v_p = d_wage["value"][oi * n_t + t_idx["105"]]
            if v_w is not None:
                wage_by_code[c3] = int(round(v_w))
            if v_p is not None:
                pretax_by_code[c3] = int(round(v_p))

    # Rank municipalities by median disposable income
    sorted_codes = sorted(med_by_code.keys(), key=lambda c: -med_by_code[c][1])
    rank_med = {c: i + 1 for i, c in enumerate(sorted_codes)}
    sorted_wage = sorted(wage_by_code.keys(), key=lambda c: -wage_by_code[c])
    rank_wage = {c: i + 1 for i, c in enumerate(sorted_wage)}

    print("[build-livability] Downloading 98 Danish municipality boundaries...")
    req = urllib.request.Request(MUNI_GEOJSON_URL, headers={"User-Agent": "reach1s/1.0"})
    with urllib.request.urlopen(req, timeout=20) as r:
        raw_geo = json.loads(r.read().decode("utf-8"))

    # Group features by 3-digit municipality code (some archipelagos have multiple polygons)
    by_code_polys = {}
    name_by_code = {}
    for feat in raw_geo["features"]:
        props = feat.get("properties", {})
        c3 = str(int(props["lau_1"])).zfill(3)
        name_by_code[c3] = props.get("label_dk") or props.get("label_en") or c3
        geom = feat["geometry"]
        polys = [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]
        by_code_polys.setdefault(c3, []).extend(polys)

    features = []
    for c3, polys in sorted(by_code_polys.items()):
        if c3 not in med_by_code:
            continue
        simplified_polys = []
        best_area = -1.0
        best_centroid = (55.7, 12.5)
        for poly in polys:
            ext = simplify_ring(poly[0], eps=0.0024)
            if not ext:
                continue
            area = ring_area_abs(ext)
            # Drop tiny uninhabited skerries (< 0.00004 deg^2 ~ 0.3 km^2) except if sole polygon
            if area < 0.00004 and len(polys) > 1:
                continue
            if area > best_area:
                best_area = area
                cx = sum(p[0] for p in ext[:-1]) / max(1, len(ext) - 1)
                cy = sum(p[1] for p in ext[:-1]) / max(1, len(ext) - 1)
                best_centroid = (round(cy, 4), round(cx, 4))
            simplified_polys.append([ext])
        if not simplified_polys:
            # Fallback keep largest polygon unpruned
            ext = simplify_ring(polys[0][0], eps=0.0008)
            if ext:
                simplified_polys.append([ext])
        if not simplified_polys:
            continue

        med_val = med_by_code[c3][1]
        wage_val = wage_by_code.get(c3, 0)
        pretax_val = pretax_by_code.get(c3, 0)
        features.append({
            "type": "Feature",
            "properties": {
                "code": c3,
                "name": name_by_code[c3],
                "medDisp": med_val,      # Exact 2025 median equivalised disposable income (DKK/yr)
                "avgWage": wage_val,     # 2025 average gross wage/salary (DKK/yr)
                "avgPreTax": pretax_val, # 2025 average pre-tax income (DKK/yr)
                "rankMed": rank_med.get(c3, 99),
                "rankWage": rank_wage.get(c3, 99),
                "lat": best_centroid[0],
                "lon": best_centroid[1],
            },
            "geometry": {
                "type": "MultiPolygon",
                "coordinates": simplified_polys,
            },
        })

    out = {
        "type": "FeatureCollection",
        "source": "Danmarks Statistik 2025 (IFOR22 Median Disposable Income + INDKP101 Avg Gross Salary)",
        "features": features,
    }
    INCOME_OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"[build-livability] Wrote {INCOME_OUT} ({len(features)} municipalities, {INCOME_OUT.stat().st_size/1024:.1f} KB)")


def build_avoid_areas():
    """
    Official Social- og Boligministeriet residential area lists (Dec 1, 2025):
      - All 5/5 Parallelsamfund / Omdannelsesområder
      - All 2/2 additional Udsatte boligområder (7/7 total Udsatte)
      - Verified major Dec 1, 2025 Forebyggelsesområder across Denmark
    """
    areas = [
        # --- Official Parallelsamfund & Omdannelsesområder (5/5, Dec 1, 2025) ---
        {"n": "Tåstrupgård", "k": "Høje-Taastrup", "cat": "parallelsamfund", "lat": 55.6531, "lon": 12.2886},
        {"n": "Vollsmose", "k": "Odense", "cat": "parallelsamfund", "lat": 55.4119, "lon": 10.4367},
        {"n": "Gellerupparken / Toveshøj", "k": "Aarhus", "cat": "parallelsamfund", "lat": 56.1538, "lon": 10.1342},
        {"n": "Bispehaven", "k": "Aarhus", "cat": "parallelsamfund", "lat": 56.1704, "lon": 10.1558},
        {"n": "Sundparken", "k": "Horsens", "cat": "parallelsamfund", "lat": 55.8689, "lon": 9.8698},

        # --- Additional Official Udsatte Boligområder (2/2, making 7/7 total Udsatte, Dec 1, 2025) ---
        {"n": "Byparken / Skovparken", "k": "Svendborg", "cat": "udsat", "lat": 55.0686, "lon": 10.6085},
        {"n": "Gammel Jennumparken", "k": "Randers", "cat": "udsat", "lat": 56.4730, "lon": 10.0365},

        # --- Verified Official Forebyggelsesområder (Dec 1, 2025) ---
        # København (official kk.dk Dec 1, 2025 list)
        {"n": "Tingbjerg / Utterslevhuse", "k": "København", "cat": "forebyggelse", "lat": 55.7192, "lon": 12.4871},
        {"n": "Bispeparken", "k": "København", "cat": "forebyggelse", "lat": 55.7118, "lon": 12.5322},
        {"n": "Bellahøj", "k": "København", "cat": "forebyggelse", "lat": 55.7024, "lon": 12.5072},
        {"n": "Blågården", "k": "København", "cat": "forebyggelse", "lat": 55.6869, "lon": 12.5572},
        {"n": "Folehaven", "k": "København", "cat": "forebyggelse", "lat": 55.6548, "lon": 12.5015},
        {"n": "Hørgården", "k": "København", "cat": "forebyggelse", "lat": 55.6540, "lon": 12.5960},
        {"n": "Remisevænget", "k": "København", "cat": "forebyggelse", "lat": 55.6458, "lon": 12.5975},
        {"n": "Sjælør Boulevard", "k": "København", "cat": "forebyggelse", "lat": 55.6525, "lon": 12.5268},
        {"n": "Frederiksholm", "k": "København", "cat": "forebyggelse", "lat": 55.6484, "lon": 12.5356},
        {"n": "Bispevænget mv.", "k": "København", "cat": "forebyggelse", "lat": 55.7068, "lon": 12.5284},
        {"n": "Gullandsgården mv.", "k": "København", "cat": "forebyggelse", "lat": 55.6626, "lon": 12.6075},
        {"n": "Abildgården mv.", "k": "København", "cat": "forebyggelse", "lat": 55.7102, "lon": 12.4848},
        # Greater Copenhagen & Zealand
        {"n": "Gadehavegård", "k": "Høje-Taastrup", "cat": "forebyggelse", "lat": 55.6596, "lon": 12.2994},
        {"n": "Brøndby Nord Vej", "k": "Brøndby", "cat": "forebyggelse", "lat": 55.6637, "lon": 12.4352},
        {"n": "Vejleåparken", "k": "Ishøj", "cat": "forebyggelse", "lat": 55.6132, "lon": 12.3575},
        {"n": "Vapnagård", "k": "Helsingør", "cat": "forebyggelse", "lat": 56.0282, "lon": 12.5818},
        {"n": "Nøjsomhed", "k": "Helsingør", "cat": "forebyggelse", "lat": 56.0247, "lon": 12.5955},
        {"n": "Avedøre Stationsby", "k": "Hvidovre", "cat": "forebyggelse", "lat": 55.6238, "lon": 12.4519},
        {"n": "Ringparken", "k": "Slagelse", "cat": "forebyggelse", "lat": 55.4148, "lon": 11.3490},
        {"n": "Askerød (ex-udsat 2025)", "k": "Greve", "cat": "forebyggelse", "lat": 55.5954, "lon": 12.3277},
        # Funen & Jutland
        {"n": "Rosenhøj", "k": "Aarhus", "cat": "forebyggelse", "lat": 56.1180, "lon": 10.1656},
        {"n": "Korskærparken", "k": "Fredericia", "cat": "forebyggelse", "lat": 55.5734, "lon": 9.7235},
        {"n": "Skovvejen / Skovparken", "k": "Kolding", "cat": "forebyggelse", "lat": 55.4988, "lon": 9.4552},
        {"n": "Finlandsparken", "k": "Vejle", "cat": "forebyggelse", "lat": 55.7168, "lon": 9.5553},
        {"n": "Stengårdsvej", "k": "Esbjerg", "cat": "forebyggelse", "lat": 55.4922, "lon": 8.4670},
        {"n": "Korsløkkeparken", "k": "Odense", "cat": "forebyggelse", "lat": 55.3944, "lon": 10.4228},
    ]

    out = {
        "source": "Social- og Boligministeriet officielle lister pr. 1. december 2025",
        "areas": areas,
    }
    AVOID_OUT.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    core_n = sum(1 for a in areas if a["cat"] in ("parallelsamfund", "udsat"))
    prev_n = sum(1 for a in areas if a["cat"] == "forebyggelse")
    print(f"[build-livability] Wrote {AVOID_OUT} ({core_n} core Udsatte/Parallelsamfund + {prev_n} Forebyggelsesområder)")


def fetch_boligsiden_page(address_types: str, page: int, per_page: int = 500, extra: dict = None):
    q = {
        "addressTypes": address_types,
        "per_page": str(per_page),
        "page": str(page),
        "sortBy": "timeOnMarket",
        "sortAscending": "true",
    }
    if extra:
        q.update(extra)
    params = urllib.parse.urlencode(q)
    url = f"{BOLIGSIDEN_URL}?{params}"
    req = urllib.request.Request(url, headers={"User-Agent": boligsiden_user_agent(), "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode("utf-8"))


def build_houses_json():
    if not os.environ.get("REACH1S_CONTACT", "").strip():
        print(
            "[build-livability] Note: REACH1S_CONTACT is not set, so the Boligsiden User-Agent carries no contact.",
            file=sys.stderr,
        )
    print("[build-livability] Fetching live active houses & family apartments (≥75m²) from Boligsiden API...")
    first_h = fetch_boligsiden_page("villa,terraced house", 1, 500)
    total_h = int(first_h.get("totalHits", 0))
    pages_h = min(20, math.ceil(total_h / 500))  # Boligsiden caps pagination at 10,000 per query

    first_a = fetch_boligsiden_page("condo", 1, 500, {"minHousingArea": "75"})
    total_a = int(first_a.get("totalHits", 0))
    pages_a = min(12, math.ceil(total_a / 500))  # Up to 6,000 freshest family-sized apartments (≥75m²)
    print(f"[build-livability] Boligsiden reports {total_h:,} houses ({pages_h}p) + {total_a:,} family apts ≥75m² ({pages_a}p)...")

    all_cases = list(first_h.get("cases", [])) + list(first_a.get("cases", []))
    failed_pages = 0
    tasks = [("villa,terraced house", p, None) for p in range(2, pages_h + 1)]
    tasks += [("condo", p, {"minHousingArea": "75"}) for p in range(2, pages_a + 1)]

    if tasks:
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
            futs = {ex.submit(fetch_boligsiden_page, t, p, 500, ex_q): (t, p) for t, p, ex_q in tasks}
            for fut in concurrent.futures.as_completed(futs):
                try:
                    data = fut.result()
                    all_cases.extend(data.get("cases", []))
                except Exception as exc:
                    failed_pages += 1
                    print(f"  [warn] {futs[fut]} failed: {exc}")
        if failed_pages > len(tasks) * MAX_FAILED_PAGE_SHARE:
            print(
                f"[build-livability] {failed_pages} of {len(tasks)} Boligsiden pages failed; "
                f"not writing a partial snapshot. Keeping the old file.",
                file=sys.stderr,
            )
            sys.exit(2)

    snapper = RchSnapper(GRAPH_PATH)
    seen = set()
    records = []

    for c in all_cases:
        slug = c.get("slug") or ""
        if not slug or slug in seen:
            continue
        price = c.get("priceCash")
        coords = c.get("coordinates") or {}
        lat = coords.get("lat")
        lon = coords.get("lon")
        if not price or price <= 0 or lat is None or lon is None:
            continue
        lat = float(lat)
        lon = float(lon)
        if not (54.3 <= lat <= 58.0 and 7.8 <= lon <= 15.6):
            continue
        u = snapper.snap(lat, lon)
        if u < 0:
            continue
        seen.add(slug)

        addr = c.get("address") or {}
        muni = addr.get("municipality") or {}
        road = f"{addr.get('roadName') or ''} {addr.get('houseNumber') or ''}".strip()
        city = f"{addr.get('zipCode') or ''} {addr.get('cityName') or ''}".strip()
        full_addr = ", ".join(p for p in [road, city] if p)
        muni_code = str(int(muni["municipalityCode"])).zfill(3) if muni.get("municipalityCode") else ""
        m2 = int(round(c.get("housingArea") or 0))
        if m2 < 50 or price < 500_000:
            continue
        pm = int(round(c.get("perAreaPrice") or (price / m2 if m2 > 0 else 0)))
        raw_t = addr.get("addressType") or c.get("addressType") or "villa"
        atype = 2 if raw_t == "condo" else (1 if raw_t == "terraced house" else 0)

        records.append({
            "id": slug,
            "p": int(round(price)),
            "pm": pm,
            "m2": m2,
            "lot": int(round(c.get("lotArea") or 0)),
            "r": int(c.get("numberOfRooms") or 0),
            "y": int(c.get("yearBuilt") or 0),
            "e": str(c.get("energyLabel") or "").upper(),
            "t": atype,  # 0=Villa, 1=Townhouse, 2=Apartment
            "a": full_addr,
            "k": str(muni.get("name") or ""),
            "kc": muni_code,
            "lat": round(lat, 5),
            "lon": round(lon, 5),
            "u": u,
        })

    previous = _current_house_count()
    if len(records) < MIN_HOUSES or (previous and len(records) < previous * MIN_KEEP_RATIO):
        print(
            f"[build-livability] Refusing to replace {HOUSES_OUT.name}: got {len(records):,} homes, "
            f"the current file has {previous:,}. Keeping the old file.",
            file=sys.stderr,
        )
        sys.exit(2)

    _write_houses({"source": HOUSES_SOURCE, "totalCount": len(records), "houses": records})
    villas = sum(1 for r in records if r["t"] == 0)
    terraced = sum(1 for r in records if r["t"] == 1)
    apts = sum(1 for r in records if r["t"] == 2)
    print(f"[build-livability] Wrote {HOUSES_OUT} ({len(records):,} homes: {villas:,} houses, {terraced:,} townhouses, {apts:,} apts, {HOUSES_OUT.stat().st_size/(1024*1024):.2f} MB)")


def _write_houses(out: dict) -> None:
    # Write next to the target, then swap, so a server reading the file mid-refresh
    # gets either the old or the new file, never half of one.
    # A unique temp name, so two refreshes running at once can't write the same file.
    fd, tmp = tempfile.mkstemp(dir=DATA_DIR, prefix="denmark-houses.", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
        os.replace(tmp, HOUSES_OUT)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise


def _read_houses_header() -> dict:
    try:
        data = json.loads(HOUSES_OUT.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def _current_house_count() -> int:
    try:
        return int(_read_houses_header().get("totalCount") or 0)
    except (ValueError, TypeError):
        return 0


def listings_switched_off() -> bool:
    return bool(_read_houses_header().get("disabled"))


def switch_listings_off() -> None:
    _write_houses({"source": HOUSES_SOURCE, "disabled": True, "totalCount": 0, "houses": []})
    print(
        f"[build-livability] Listings switched off: {HOUSES_OUT.name} is now empty. "
        "Refreshes skip it until `npm run data:listings:on`."
    )


def main():
    parser = argparse.ArgumentParser(description="Build Danish livability datasets for reach1s.")
    parser.add_argument("--houses-only", action="store_true", help="refresh only data/denmark-houses.json")
    parser.add_argument(
        "--listings",
        choices=["on", "off"],
        help="off: empty the listings file and keep refreshes from refilling it; on: fetch listings again",
    )
    args = parser.parse_args()

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    if args.listings == "off":
        switch_listings_off()
        return
    if args.listings is None and not args.houses_only:
        build_income_geojson()
        build_avoid_areas()
    if args.listings is None and listings_switched_off():
        print(
            f"[build-livability] Listings are switched off; left {HOUSES_OUT.name} empty. "
            "Run `npm run data:listings:on` to fetch them again."
        )
        return
    build_houses_json()


if __name__ == "__main__":
    main()
