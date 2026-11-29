// osm2green.cpp - Extract all OSM playgrounds & green areas (parks, forests, nature, beaches)
// from Denmark PBF and precompute per-RCH1-node walking distance (in meters, capped at 2550m -> uint8 * 10m)
// Output: data/denmark-green.bin (magic "RGRN", version 1, nodeCount, uint8[N] playgroundDist10m, uint8[N] parkDist10m)
// Build: clang++ -O3 -std=c++20 -pthread tools/osm2green.cpp -lz -o tools/osm2green
// Usage: ./tools/osm2green data/denmark-latest.osm.pbf data/denmark-car.bin data/denmark-green.bin

#include <zlib.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace {

inline uint64_t readVarint(const uint8_t*& p, const uint8_t* end) {
  uint64_t r = 0; int s = 0;
  while (p < end) {
    uint8_t b = *p++;
    r |= uint64_t(b & 0x7Fu) << s;
    if ((b & 0x80u) == 0) return r;
    s += 7; if (s >= 64) break;
  }
  return r;
}

inline int64_t readSignedVarint(const uint8_t*& p, const uint8_t* end) {
  uint64_t v = readVarint(p, end);
  return static_cast<int64_t>((v >> 1) ^ (~(v & 1) + 1));
}

inline void skipField(const uint8_t*& p, const uint8_t* end, uint32_t wt) {
  switch (wt) {
    case 0: (void)readVarint(p, end); break;
    case 1: p = std::min(end, p + 8); break;
    case 2: { uint64_t l = readVarint(p, end); p = (l > uint64_t(end - p)) ? end : p + l; break; }
    case 5: p = std::min(end, p + 4); break;
    default: p = end; break;
  }
}

bool decompressBlob(const uint8_t* data, size_t size, std::vector<uint8_t>& out) {
  const uint8_t *p = data, *end = data + size;
  const uint8_t *raw = nullptr, *z = nullptr;
  size_t rawL = 0, zL = 0;
  uint32_t uSz = 0;
  while (p < end) {
    uint64_t tag = readVarint(p, end);
    uint32_t f = uint32_t(tag >> 3), wt = uint32_t(tag & 7);
    if (f == 1 && wt == 2) { uint64_t l = readVarint(p, end); raw = p; rawL = size_t(l); p += l; }
    else if (f == 2 && wt == 0) uSz = uint32_t(readVarint(p, end));
    else if (f == 3 && wt == 2) { uint64_t l = readVarint(p, end); z = p; zL = size_t(l); p += l; }
    else skipField(p, end, wt);
  }
  if (raw) { out.assign(raw, raw + rawL); return true; }
  if (z) {
    uLongf dl = uSz > 0 ? uSz : uLongf(zL * 4 + 1024);
    out.resize(dl);
    while (true) {
      uLongf act = dl;
      int res = uncompress(out.data(), &act, z, uLong(zL));
      if (res == Z_OK) { out.resize(act); return true; }
      if (res == Z_BUF_ERROR) { dl *= 2; out.resize(dl); continue; }
      return false;
    }
  }
  return false;
}

void parseStringTable(const uint8_t* data, size_t len, std::vector<std::string_view>& st) {
  st.clear();
  const uint8_t *p = data, *end = data + len;
  while (p < end) {
    uint64_t tag = readVarint(p, end);
    if ((tag >> 3) == 1 && (tag & 7) == 2) {
      uint64_t l = readVarint(p, end);
      st.emplace_back(reinterpret_cast<const char*>(p), size_t(l));
      p += l;
    } else skipField(p, end, uint32_t(tag & 7));
  }
}

struct Pt { float lat, lon; uint8_t kind; }; // kind: 1 = playground, 2 = park/green/forest/beach
struct WayRef { int64_t refNode; uint8_t kind; };

uint8_t classifyGreen(std::string_view leisure, std::string_view landuse, std::string_view natural) {
  if (leisure == "playground") return 1;
  if (leisure == "park" || leisure == "nature_reserve" || leisure == "garden" || leisure == "common" ||
      landuse == "forest" || landuse == "recreation_ground" || landuse == "village_green" ||
      natural == "wood" || natural == "beach") {
    return 2;
  }
  return 0;
}

inline size_t align4(size_t v) { return (v + 3) & ~size_t(3); }

} // namespace

int main(int argc, char** argv) {
  if (argc < 4) {
    std::fprintf(stderr, "Usage: %s <input.osm.pbf> <denmark-car.bin> <out-green.bin>\n", argv[0]);
    return 1;
  }

  // 1. Read RCH1 node coordinates & spatial grid
  std::ifstream gf(argv[2], std::ios::binary);
  if (!gf) { std::perror("open rch"); return 1; }
  std::vector<uint8_t> rch((std::istreambuf_iterator<char>(gf)), std::istreambuf_iterator<char>());
  uint32_t hdr[6];
  std::memcpy(hdr, rch.data(), sizeof(hdr));
  if (hdr[0] != 0x31484352u) { std::fprintf(stderr, "Bad RCH1 magic\n"); return 1; }
  uint32_t nodeCount = hdr[3];
  float bbox[4];
  std::memcpy(bbox, rch.data() + 24, sizeof(bbox));
  const float minLon = bbox[0], minLat = bbox[1], maxLon = bbox[2], maxLat = bbox[3];

  size_t off = 64;
  std::vector<float> nodeLat(nodeCount), nodeLon(nodeCount);
  std::memcpy(nodeLat.data(), rch.data() + off, nodeCount * 4); off = align4(off + nodeCount * 4);
  std::memcpy(nodeLon.data(), rch.data() + off, nodeCount * 4);

  // 2. Scan OSM PBF for playgrounds & green spaces (nodes + ways, sampling up to 4 boundary nodes for large parks!)
  int fd = ::open(argv[1], O_RDONLY);
  if (fd < 0) { std::perror("open pbf"); return 1; }
  struct stat stB {}; ::fstat(fd, &stB);
  size_t fSz = size_t(stB.st_size);
  const uint8_t* mapped = static_cast<const uint8_t*>(::mmap(nullptr, fSz, PROT_READ, MAP_PRIVATE, fd, 0));

  struct Span { size_t off; uint32_t sz; };
  std::vector<Span> blobs;
  size_t pos = 0;
  while (pos + 4 <= fSz) {
    uint32_t hl = (uint32_t(mapped[pos]) << 24) | (uint32_t(mapped[pos+1]) << 16) |
                  (uint32_t(mapped[pos+2]) << 8) | uint32_t(mapped[pos+3]);
    pos += 4;
    if (pos + hl > fSz) break;
    const uint8_t *hp = mapped + pos, *he = hp + hl;
    pos += hl;
    std::string_view bt; uint32_t ds = 0;
    while (hp < he) {
      uint64_t t = readVarint(hp, he);
      if ((t >> 3) == 1 && (t & 7) == 2) { uint64_t l = readVarint(hp, he); bt = {reinterpret_cast<const char*>(hp), size_t(l)}; hp += l; }
      else if ((t >> 3) == 3 && (t & 7) == 0) ds = uint32_t(readVarint(hp, he));
      else skipField(hp, he, uint32_t(t & 7));
    }
    if (pos + ds > fSz) break;
    if (bt == "OSMData") blobs.push_back({pos, ds});
    pos += ds;
  }

  unsigned nt = std::max(1u, std::thread::hardware_concurrency());
  std::vector<uint8_t> hasNodes(blobs.size(), 0);
  std::vector<std::vector<Pt>> tPts(nt);
  std::vector<std::vector<WayRef>> tWays(nt);
  std::atomic<size_t> nextB{0};

  {
    std::vector<std::thread> ws;
    for (unsigned t = 0; t < nt; ++t) {
      ws.emplace_back([&, t]() {
        std::vector<uint8_t> buf;
        std::vector<std::string_view> st;
        std::vector<uint32_t> ks, vs;
        std::vector<int64_t> refs;
        while (true) {
          size_t idx = nextB.fetch_add(1, std::memory_order_relaxed);
          if (idx >= blobs.size()) break;
          if (!decompressBlob(mapped + blobs[idx].off, blobs[idx].sz, buf)) continue;

          const uint8_t *p = buf.data(), *end = p + buf.size();
          int32_t gran = 100; int64_t latO = 0, lonO = 0;
          st.clear();
          std::vector<std::pair<const uint8_t*, size_t>> groups;
          while (p < end) {
            uint64_t tag = readVarint(p, end);
            uint32_t f = uint32_t(tag >> 3), wt = uint32_t(tag & 7);
            if (f == 1 && wt == 2) { uint64_t l = readVarint(p, end); parseStringTable(p, size_t(l), st); p += l; }
            else if (f == 2 && wt == 2) { uint64_t l = readVarint(p, end); groups.emplace_back(p, size_t(l)); p += l; }
            else if (f == 17 && wt == 0) gran = int32_t(readVarint(p, end));
            else if (f == 19 && wt == 0) latO = int64_t(readVarint(p, end));
            else if (f == 20 && wt == 0) lonO = int64_t(readVarint(p, end));
            else skipField(p, end, wt);
          }

          for (auto [gp, gl] : groups) {
            const uint8_t* ge = gp + gl;
            while (gp < ge) {
              uint64_t tag = readVarint(gp, ge);
              uint32_t f = uint32_t(tag >> 3), wt = uint32_t(tag & 7);
              if (f == 2 && wt == 2) {
                hasNodes[idx] = 1;
                uint64_t dl = readVarint(gp, ge);
                const uint8_t *dp = gp, *de = gp + dl; gp += dl;
                const uint8_t *laP = nullptr, *laE = nullptr, *loP = nullptr, *loE = nullptr, *kvP = nullptr, *kvE = nullptr;
                while (dp < de) {
                  uint64_t dt = readVarint(dp, de);
                  uint32_t df = uint32_t(dt >> 3), dwt = uint32_t(dt & 7);
                  if (df == 8 && dwt == 2) { uint64_t l = readVarint(dp, de); laP = dp; laE = dp + l; dp += l; }
                  else if (df == 9 && dwt == 2) { uint64_t l = readVarint(dp, de); loP = dp; loE = dp + l; dp += l; }
                  else if (df == 10 && dwt == 2) { uint64_t l = readVarint(dp, de); kvP = dp; kvE = dp + l; dp += l; }
                  else skipField(dp, de, dwt);
                }
                if (!laP || !loP || !kvP) continue;
                int64_t rLa = 0, rLo = 0;
                while (laP < laE && loP < loE && kvP < kvE) {
                  rLa += readSignedVarint(laP, laE);
                  rLo += readSignedVarint(loP, loE);
                  std::string_view leisure, landuse, natural;
                  while (kvP < kvE) {
                    uint32_t k = uint32_t(readVarint(kvP, kvE));
                    if (k == 0 || kvP >= kvE) break;
                    uint32_t v = uint32_t(readVarint(kvP, kvE));
                    if (k >= st.size() || v >= st.size()) continue;
                    auto ksV = st[k], vsV = st[v];
                    if (ksV == "leisure") leisure = vsV;
                    else if (ksV == "landuse") landuse = vsV;
                    else if (ksV == "natural") natural = vsV;
                  }
                  uint8_t kind = classifyGreen(leisure, landuse, natural);
                  if (kind) {
                    float lat = float(1e-9 * double(latO + int64_t(gran) * rLa));
                    float lon = float(1e-9 * double(lonO + int64_t(gran) * rLo));
                    if (lat >= minLat && lat <= maxLat && lon >= minLon && lon <= maxLon) {
                      tPts[t].push_back({lat, lon, kind});
                    }
                  }
                }
              } else if (f == 3 && wt == 2) {
                uint64_t wl = readVarint(gp, ge);
                const uint8_t *wp = gp, *we = gp + wl; gp += wl;
                ks.clear(); vs.clear(); refs.clear();
                while (wp < we) {
                  uint64_t wt2 = readVarint(wp, we);
                  uint32_t wf = uint32_t(wt2 >> 3), wwt = uint32_t(wt2 & 7);
                  if (wf == 2 && wwt == 2) { uint64_t l = readVarint(wp, we); const uint8_t* pe = wp + l; while (wp < pe) ks.push_back(uint32_t(readVarint(wp, pe))); }
                  else if (wf == 3 && wwt == 2) { uint64_t l = readVarint(wp, we); const uint8_t* pe = wp + l; while (wp < pe) vs.push_back(uint32_t(readVarint(wp, pe))); }
                  else if (wf == 8 && wwt == 2) {
                    uint64_t l = readVarint(wp, we); const uint8_t* pe = wp + l;
                    int64_t cur = 0;
                    while (wp < pe) { cur += readSignedVarint(wp, pe); refs.push_back(cur); }
                  } else skipField(wp, we, wwt);
                }
                if (refs.empty() || ks.empty()) continue;
                std::string_view leisure, landuse, natural;
                size_t n = std::min(ks.size(), vs.size());
                for (size_t i = 0; i < n; ++i) {
                  if (ks[i] >= st.size() || vs[i] >= st.size()) continue;
                  auto ksV = st[ks[i]], vsV = st[vs[i]];
                  if (ksV == "leisure") leisure = vsV;
                  else if (ksV == "landuse") landuse = vsV;
                  else if (ksV == "natural") natural = vsV;
                }
                uint8_t kind = classifyGreen(leisure, landuse, natural);
                if (kind) {
                  // Sample up to 4 points around large park/forest perimeters so edges are accurate!
                  size_t step = std::max<size_t>(1, refs.size() / 4);
                  for (size_t i = 0; i < refs.size(); i += step) {
                    tWays[t].push_back({refs[i], kind});
                  }
                }
              } else {
                skipField(gp, ge, wt);
              }
            }
          }
        }
      });
    }
    for (auto& w : ws) w.join();
  }

  std::vector<Pt> pts;
  std::vector<WayRef> wayRefs;
  for (unsigned t = 0; t < nt; ++t) {
    for (auto& x : tPts[t]) pts.push_back(x);
    for (auto& x : tWays[t]) wayRefs.push_back(x);
  }

  std::vector<int64_t> needed;
  needed.reserve(wayRefs.size());
  for (const auto& w : wayRefs) needed.push_back(w.refNode);
  std::sort(needed.begin(), needed.end());
  needed.erase(std::unique(needed.begin(), needed.end()), needed.end());

  std::vector<float> cLat(needed.size(), 0.0f), cLon(needed.size(), 0.0f);
  std::vector<uint8_t> cFound(needed.size(), 0);
  std::vector<size_t> nBlobs;
  for (size_t i = 0; i < blobs.size(); ++i) if (hasNodes[i]) nBlobs.push_back(i);
  nextB.store(0);

  {
    std::vector<std::thread> ws;
    for (unsigned t = 0; t < nt; ++t) {
      ws.emplace_back([&]() {
        std::vector<uint8_t> buf;
        while (true) {
          size_t k = nextB.fetch_add(1, std::memory_order_relaxed);
          if (k >= nBlobs.size()) break;
          const auto& sp = blobs[nBlobs[k]];
          if (!decompressBlob(mapped + sp.off, sp.sz, buf)) continue;
          const uint8_t *p = buf.data(), *end = p + buf.size();
          int32_t gran = 100; int64_t latO = 0, lonO = 0;
          std::vector<std::pair<const uint8_t*, size_t>> groups;
          while (p < end) {
            uint64_t tag = readVarint(p, end);
            uint32_t f = uint32_t(tag >> 3), wt = uint32_t(tag & 7);
            if (f == 2 && wt == 2) { uint64_t l = readVarint(p, end); groups.emplace_back(p, size_t(l)); p += l; }
            else if (f == 17 && wt == 0) gran = int32_t(readVarint(p, end));
            else if (f == 19 && wt == 0) latO = int64_t(readVarint(p, end));
            else if (f == 20 && wt == 0) lonO = int64_t(readVarint(p, end));
            else skipField(p, end, wt);
          }
          for (auto [gp, gl] : groups) {
            const uint8_t* ge = gp + gl;
            while (gp < ge) {
              uint64_t tag = readVarint(gp, ge);
              if ((tag >> 3) == 2 && (tag & 7) == 2) {
                uint64_t dl = readVarint(gp, ge);
                const uint8_t *dp = gp, *de = gp + dl; gp += dl;
                const uint8_t *iP = nullptr, *iE = nullptr, *laP = nullptr, *laE = nullptr, *loP = nullptr, *loE = nullptr;
                while (dp < de) {
                  uint64_t dt = readVarint(dp, de);
                  uint32_t df = uint32_t(dt >> 3), dwt = uint32_t(dt & 7);
                  if (df == 1 && dwt == 2) { uint64_t l = readVarint(dp, de); iP = dp; iE = dp + l; dp += l; }
                  else if (df == 8 && dwt == 2) { uint64_t l = readVarint(dp, de); laP = dp; laE = dp + l; dp += l; }
                  else if (df == 9 && dwt == 2) { uint64_t l = readVarint(dp, de); loP = dp; loE = dp + l; dp += l; }
                  else skipField(dp, de, dwt);
                }
                if (!iP || !laP || !loP) continue;
                int64_t id = 0, rLa = 0, rLo = 0;
                size_t hint = 0, nN = needed.size();
                while (iP < iE && laP < laE && loP < loE) {
                  id += readSignedVarint(iP, iE);
                  rLa += readSignedVarint(laP, laE);
                  rLo += readSignedVarint(loP, loE);
                  if (hint < nN && needed[hint] < id) {
                    size_t step = 1;
                    while (hint + step < nN && needed[hint + step] < id) { hint += step; step <<= 1; }
                    auto it = std::lower_bound(needed.begin() + hint, needed.begin() + std::min(nN, hint + step + 1), id);
                    hint = size_t(it - needed.begin());
                  } else if (hint >= nN || needed[hint] > id) {
                    if (hint > 0 && needed[hint - 1] >= id) {
                      hint = size_t(std::lower_bound(needed.begin(), needed.end(), id) - needed.begin());
                    }
                  }
                  if (hint < nN && needed[hint] == id) {
                    cLat[hint] = float(1e-9 * double(latO + int64_t(gran) * rLa));
                    cLon[hint] = float(1e-9 * double(lonO + int64_t(gran) * rLo));
                    cFound[hint] = 1;
                    ++hint;
                  }
                }
              } else skipField(gp, ge, uint32_t(tag & 7));
            }
          }
        }
      });
    }
    for (auto& w : ws) w.join();
  }

  ::munmap(const_cast<uint8_t*>(mapped), fSz);
  ::close(fd);

  for (const auto& w : wayRefs) {
    auto it = std::lower_bound(needed.begin(), needed.end(), w.refNode);
    if (it != needed.end() && *it == w.refNode) {
      size_t idx = size_t(it - needed.begin());
      if (cFound[idx] && cLat[idx] >= minLat && cLat[idx] <= maxLat && cLon[idx] >= minLon && cLon[idx] <= maxLon) {
        pts.push_back({cLat[idx], cLon[idx], w.kind});
      }
    }
  }

  // 3. Build fine 2D spatial index (512x512 ~ 850m cells) for playgrounds & parks and compute
  //    exact nearest-distance in 10m units (0..255 => 0..2550m) for every RCH1 road node!
  constexpr int G = 512;
  std::vector<std::vector<std::pair<float, float>>> playGrid(G * G), parkGrid(G * G);
  size_t playCnt = 0, parkCnt = 0;
  const float lonSpan = std::max(1e-5f, maxLon - minLon);
  const float latSpan = std::max(1e-5f, maxLat - minLat);

  for (const auto& pt : pts) {
    int cx = std::clamp(int(((pt.lon - minLon) / lonSpan) * G), 0, G - 1);
    int cy = std::clamp(int(((pt.lat - minLat) / latSpan) * G), 0, G - 1);
    if (pt.kind == 1) { playGrid[cy * G + cx].push_back({pt.lat, pt.lon}); playCnt++; }
    else { parkGrid[cy * G + cx].push_back({pt.lat, pt.lon}); parkCnt++; }
  }

  std::vector<uint8_t> playDist(nodeCount, 255), parkDist(nodeCount, 255);

  auto computeNearest = [&](const std::vector<std::vector<std::pair<float, float>>>& grid, std::vector<uint8_t>& out) {
    std::atomic<uint32_t> nextChunk{0};
    constexpr uint32_t CHUNK = 8192;
    std::vector<std::thread> ws;
    for (unsigned t = 0; t < nt; ++t) {
      ws.emplace_back([&]() {
        while (true) {
          uint32_t start = nextChunk.fetch_add(CHUNK, std::memory_order_relaxed);
          if (start >= nodeCount) break;
          uint32_t end = std::min(nodeCount, start + CHUNK);
          for (uint32_t u = start; u < end; ++u) {
            float la = nodeLat[u], lo = nodeLon[u];
            int cx = std::clamp(int(((lo - minLon) / lonSpan) * G), 0, G - 1);
            int cy = std::clamp(int(((la - minLat) / latSpan) * G), 0, G - 1);
            float cosL = std::cos(la * 3.14159265f / 180.0f);
            float mpdl = 111320.0f * cosL;
            float bestSq = 2550.0f * 2550.0f;

            for (int ring = 0; ring <= 3; ++ring) {
              for (int r = std::max(0, cy - ring); r <= std::min(G - 1, cy + ring); ++r) {
                for (int c = std::max(0, cx - ring); c <= std::min(G - 1, cx + ring); ++c) {
                  if (ring > 0 && std::abs(r - cy) < ring && std::abs(c - cx) < ring) continue;
                  const auto& cell = grid[r * G + c];
                  for (const auto& p : cell) {
                    float dy = (p.first - la) * 111320.0f;
                    float dx = (p.second - lo) * mpdl;
                    float d2 = dx * dx + dy * dy;
                    if (d2 < bestSq) bestSq = d2;
                  }
                }
              }
              if (bestSq < 900.0f * 900.0f && ring >= 1) break;
            }
            float m = std::sqrt(bestSq);
            int d10 = int(std::round(m * 0.1f));
            out[u] = uint8_t(std::clamp(d10, 0, 255));
          }
        }
      });
    }
    for (auto& w : ws) w.join();
  };

  computeNearest(playGrid, playDist);
  computeNearest(parkGrid, parkDist);

  // 4. Write compact RGRN binary: 16-byte header + uint8[N] playDist10m + uint8[N] parkDist10m (~1.8 MB)
  std::ofstream out(argv[3], std::ios::binary | std::ios::trunc);
  uint32_t ghdr[4] = {0x4E524752u, 1u, nodeCount, uint32_t(playCnt)}; // "RGRN"
  out.write(reinterpret_cast<const char*>(ghdr), sizeof(ghdr));
  out.write(reinterpret_cast<const char*>(playDist.data()), playDist.size());
  out.write(reinterpret_cast<const char*>(parkDist.data()), parkDist.size());

  std::printf("[osm2green] Extracted %zu playgrounds & %zu green/park points -> %s (%.2f MB)\n",
              playCnt, parkCnt, argv[3], double(16 + playDist.size() + parkDist.size()) / (1024.0 * 1024.0));
  return 0;
}
