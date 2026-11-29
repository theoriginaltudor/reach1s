"""Shared RCH1 binary CSR road-graph snapper for offline Denmark data builders."""

import math
import struct
from pathlib import Path


class RchSnapper:
    def __init__(self, path: Path):
        data = path.read_bytes()
        magic, _ver, _flags, n, m, _scale = struct.unpack_from("<6I", data, 0)
        assert magic == 0x31484352, "Bad RCH1 magic"
        self.min_lon, self.min_lat, self.max_lon, self.max_lat = struct.unpack_from("<4f", data, 24)
        self.cols, self.rows = struct.unpack_from("<2I", data, 40)
        self.n = n

        def align4(v: int) -> int:
            return (v + 3) & ~3

        off = 64
        self.lat = struct.unpack_from(f"<{n}f", data, off)
        off = align4(off + n * 4)
        self.lon = struct.unpack_from(f"<{n}f", data, off)
        off = align4(off + n * 4)
        off = align4(off + (n + 1) * 4)
        off = align4(off + m * 4)
        off = align4(off + m * 2)
        off = align4(off + m)
        cc = self.cols * self.rows
        self.cells = struct.unpack_from(f"<{cc + 1}I", data, off)

    def snap(self, lat: float, lon: float, max_m: float = 3000.0, max_rings: int = 6) -> int:
        lon_span = max(1e-5, self.max_lon - self.min_lon)
        lat_span = max(1e-5, self.max_lat - self.min_lat)
        cc = max(0, min(self.cols - 1, int(((lon - self.min_lon) / lon_span) * self.cols)))
        cr = max(0, min(self.rows - 1, int(((lat - self.min_lat) / lat_span) * self.rows)))
        cos_lat = math.cos(math.radians(lat))
        mpdl = 111320.0 * cos_lat

        best_u = -1
        best_sq = max_m * max_m
        for ring in range(0, max_rings):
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
