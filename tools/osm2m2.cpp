// osm2m2.cpp - Multi-threaded OSM PBF extractor for Milestone 2 (Denmark emergency facilities + population proxy)
// Build: clang++ -O3 -std=c++20 -pthread tools/osm2m2.cpp -lz -o tools/osm2m2
// Usage: ./tools/osm2m2 data/denmark-latest.osm.pbf data/denmark-car.bin data/denmark-facilities.json data/denmark-pop.bin

#include <zlib.h>
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <fstream>
#include <limits>
#include <string>
#include <string_view>
#include <thread>
#include <utility>
#include <vector>

namespace {

constexpr uint32_t RCH_MAGIC = 0x31484352u;   // "RCH1"
constexpr uint32_t RPOP_MAGIC = 0x504F5052u;  // "RPOP"
constexpr uint32_t RPOP_VERSION = 1;
// Official Statistics Denmark population (~5.96M) used to normalize residential building weights
constexpr double DENMARK_TARGET_POPULATION = 5961249.0;
constexpr double METERS_PER_DEG_LAT = 111320.0;

enum FacilityKind : uint8_t {
  FAC_HOSPITAL = 0,
  FAC_FIRE_STATION = 1,
  FAC_AMBULANCE = 2,
  FAC_AED = 3,
};

// ---------------- Protobuf wire helpers ----------------

inline uint64_t readVarint(const uint8_t*& p, const uint8_t* end) {
  uint64_t result = 0;
  int shift = 0;
  while (p < end) {
    uint8_t b = *p++;
    result |= uint64_t(b & 0x7Fu) << shift;
    if ((b & 0x80u) == 0) return result;
    shift += 7;
    if (shift >= 64) break;
  }
  return result;
}

inline int64_t readSignedVarint(const uint8_t*& p, const uint8_t* end) {
  uint64_t v = readVarint(p, end);
  return static_cast<int64_t>((v >> 1) ^ (~(v & 1) + 1));
}

inline void skipField(const uint8_t*& p, const uint8_t* end, uint32_t wireType) {
  switch (wireType) {
    case 0: (void)readVarint(p, end); break;
    case 1: p = std::min(end, p + 8); break;
    case 2: {
      uint64_t len = readVarint(p, end);
      p = (len > static_cast<uint64_t>(end - p)) ? end : p + len;
      break;
    }
    case 5: p = std::min(end, p + 4); break;
    default: p = end; break;
  }
}

struct BlobSpan {
  size_t offset;
  uint32_t size;
};

bool decompressBlob(const uint8_t* data, size_t size, std::vector<uint8_t>& out) {
  const uint8_t* p = data;
  const uint8_t* end = data + size;
  const uint8_t* rawPtr = nullptr;
  size_t rawLen = 0;
  const uint8_t* zlibPtr = nullptr;
  size_t zlibLen = 0;
  uint32_t uncompressedSize = 0;

  while (p < end) {
    uint64_t tag = readVarint(p, end);
    uint32_t field = static_cast<uint32_t>(tag >> 3);
    uint32_t wt = static_cast<uint32_t>(tag & 7);
    if (field == 1 && wt == 2) {
      uint64_t len = readVarint(p, end);
      rawPtr = p; rawLen = static_cast<size_t>(len); p += len;
    } else if (field == 2 && wt == 0) {
      uncompressedSize = static_cast<uint32_t>(readVarint(p, end));
    } else if (field == 3 && wt == 2) {
      uint64_t len = readVarint(p, end);
      zlibPtr = p; zlibLen = static_cast<size_t>(len); p += len;
    } else {
      skipField(p, end, wt);
    }
  }

  if (rawPtr) {
    out.assign(rawPtr, rawPtr + rawLen);
    return true;
  }
  if (zlibPtr) {
    uLongf destLen = uncompressedSize > 0 ? uncompressedSize : static_cast<uLongf>(zlibLen * 4 + 1024);
    out.resize(destLen);
    while (true) {
      uLongf actual = destLen;
      int res = uncompress(out.data(), &actual, zlibPtr, static_cast<uLong>(zlibLen));
      if (res == Z_OK) { out.resize(actual); return true; }
      if (res == Z_BUF_ERROR) { destLen *= 2; out.resize(destLen); continue; }
      return false;
    }
  }
  return false;
}

void parseStringTable(const uint8_t* data, size_t len, std::vector<std::string_view>& st) {
  st.clear();
  const uint8_t* p = data;
  const uint8_t* end = data + len;
  while (p < end) {
    uint64_t tag = readVarint(p, end);
    uint32_t field = static_cast<uint32_t>(tag >> 3);
    uint32_t wt = static_cast<uint32_t>(tag & 7);
    if (field == 1 && wt == 2) {
      uint64_t slen = readVarint(p, end);
      st.emplace_back(reinterpret_cast<const char*>(p), static_cast<size_t>(slen));
      p += slen;
    } else {
      skipField(p, end, wt);
    }
  }
}

// ---------------- RCH1 Graph Reader + Spatial Snapper ----------------

struct RchGraph {
  uint32_t nodeCount = 0;
  uint32_t edgeCount = 0;
  float bbox[4] = {};
  uint32_t gridCols = 0;
  uint32_t gridRows = 0;
  std::vector<float> nodeLat;
  std::vector<float> nodeLon;
  std::vector<uint32_t> cellOffsets;

  bool load(const char* path) {
    std::ifstream in(path, std::ios::binary);
    if (!in) return false;
    struct Header {
      uint32_t magic, version, flags, nodeCount, edgeCount, costUnitScale;
      float bbox[4];
      uint32_t gridCols, gridRows, reserved[4];
    } hdr{};
    in.read(reinterpret_cast<char*>(&hdr), sizeof(hdr));
    if (!in || hdr.magic != RCH_MAGIC) return false;
    nodeCount = hdr.nodeCount;
    edgeCount = hdr.edgeCount;
    std::memcpy(bbox, hdr.bbox, sizeof(bbox));
    gridCols = hdr.gridCols;
    gridRows = hdr.gridRows;

    auto align4 = [](size_t v) { return (v + 3) & ~size_t(3); };

    nodeLat.resize(nodeCount);
    nodeLon.resize(nodeCount);
    in.read(reinterpret_cast<char*>(nodeLat.data()), nodeCount * sizeof(float));
    in.read(reinterpret_cast<char*>(nodeLon.data()), nodeCount * sizeof(float));

    // Skip headOffsets, edgeTarget, edgeCost, edgeClass to reach cellOffsets
    size_t skipBytes = 0;
    skipBytes += align4((nodeCount + 1) * sizeof(uint32_t));
    skipBytes += align4(edgeCount * sizeof(uint32_t));
    skipBytes += align4(edgeCount * sizeof(uint16_t));
    skipBytes += align4(edgeCount * sizeof(uint8_t));
    in.seekg(static_cast<std::streamoff>(skipBytes), std::ios::cur);

    cellOffsets.resize(gridCols * gridRows + 1);
    in.read(reinterpret_cast<char*>(cellOffsets.data()), cellOffsets.size() * sizeof(uint32_t));
    return bool(in);
  }

  uint32_t snap(float lat, float lon, float maxDistM, float* outDistM = nullptr) const {
    const float minLon = bbox[0], minLat = bbox[1], maxLon = bbox[2], maxLat = bbox[3];
    if (lon < minLon - 0.1f || lon > maxLon + 0.1f || lat < minLat - 0.1f || lat > maxLat + 0.1f) {
      return UINT32_MAX;
    }
    const float lonSpan = std::max(1e-5f, maxLon - minLon);
    const float latSpan = std::max(1e-5f, maxLat - minLat);
    const double metersPerDegLon = METERS_PER_DEG_LAT * std::cos(double(lat) * 3.14159265358979323846 / 180.0);
    const double cellW = (lonSpan / float(gridCols)) * metersPerDegLon;
    const double cellH = (latSpan / float(gridRows)) * METERS_PER_DEG_LAT;
    const double minCellStep = std::min(cellW, cellH);

    int cc = std::clamp(int(((lon - minLon) / lonSpan) * float(gridCols)), 0, int(gridCols) - 1);
    int cr = std::clamp(int(((lat - minLat) / latSpan) * float(gridRows)), 0, int(gridRows) - 1);
    int maxRing = std::min(int(std::max(gridCols, gridRows)), int(std::ceil(maxDistM / std::max(1.0, minCellStep))) + 2);

    uint32_t best = UINT32_MAX;
    double bestSq = double(maxDistM) * double(maxDistM);

    auto scanCell = [&](int c, int r) {
      uint32_t cid = uint32_t(r) * gridCols + uint32_t(c);
      uint32_t s = cellOffsets[cid];
      uint32_t e = cellOffsets[cid + 1];
      for (uint32_t u = s; u < e; ++u) {
        double dy = double(nodeLat[u] - lat) * METERS_PER_DEG_LAT;
        double dx = double(nodeLon[u] - lon) * metersPerDegLon;
        double dSq = dx * dx + dy * dy;
        if (dSq < bestSq) {
          bestSq = dSq;
          best = u;
        }
      }
    };

    for (int ring = 0; ring <= maxRing; ++ring) {
      if (ring == 0) {
        scanCell(cc, cr);
      } else {
        int rMin = std::max(0, cr - ring), rMax = std::min(int(gridRows) - 1, cr + ring);
        int cMin = std::max(0, cc - ring), cMax = std::min(int(gridCols) - 1, cc + ring);
        for (int c = cMin; c <= cMax; ++c) {
          if (cr - ring >= 0) scanCell(c, cr - ring);
          if (cr + ring < int(gridRows)) scanCell(c, cr + ring);
        }
        for (int r = rMin + 1; r <= rMax - 1; ++r) {
          if (cc - ring >= 0) scanCell(cc - ring, r);
          if (cc + ring < int(gridCols)) scanCell(cc + ring, r);
        }
      }
      if (best != UINT32_MAX) {
        double lb = double(ring) * minCellStep;
        if (lb * lb > bestSq) break;
      }
    }
    if (best != UINT32_MAX && outDistM) *outDistM = float(std::sqrt(bestSq));
    return best;
  }
};

// ---------------- Extracted Records ----------------

struct RawFacility {
  FacilityKind kind;
  float lat;
  float lon;
  bool hasEmergency;
  bool isWay;
  std::string name;
};

struct WayFacility {
  FacilityKind kind;
  bool hasEmergency;
  std::string name;
  int64_t sampleNodeId; // First node of campus/building (good within ~30m for road snapping)
};

struct WayBuilding {
  int64_t sampleNodeId; // First vertex of building footprint
  float weight;
};

float parseFloatPrefix(std::string_view v, float fallback) {
  if (v.empty()) return fallback;
  size_t i = 0;
  while (i < v.size() && v[i] == ' ') ++i;
  if (i >= v.size() || v[i] < '0' || v[i] > '9') return fallback;
  float num = 0.0f;
  while (i < v.size() && v[i] >= '0' && v[i] <= '9') {
    num = num * 10.0f + float(v[i] - '0');
    ++i;
  }
  return num > 0.0f ? num : fallback;
}

float buildingResidentialWeight(std::string_view building, std::string_view levelsStr, std::string_view flatsStr, std::string_view amenity, std::string_view shop) {
  if (building.empty()) return 0.0f;
  // Explicit residential flats count overrides estimate
  float flats = parseFloatPrefix(flatsStr, -1.0f);
  if (flats > 0.0f && flats <= 500.0f) {
    return flats * 2.1f;
  }

  float levels = std::clamp(parseFloatPrefix(levelsStr, -1.0f), 1.0f, 20.0f);
  bool hasLevels = parseFloatPrefix(levelsStr, -1.0f) > 0.0f;

  if (building == "apartments" || building == "dormitory") {
    return (hasLevels ? levels : 4.2f) * 11.5f;
  }
  if (building == "residential") {
    return hasLevels ? (levels >= 3.0f ? levels * 9.5f : 2.6f * levels) : 4.2f;
  }
  if (building == "terrace" || building == "semidetached_house") {
    return 2.4f;
  }
  if (building == "house" || building == "detached" || building == "bungalow" ||
      building == "farm" || building == "static_caravan" || building == "houseboat") {
    return 2.2f;
  }
  if (building == "yes") {
    // Only assign modest weight to untyped building=yes if not tagged as commercial/shop/amenity
    // (rural Denmark has many untyped outbuildings/barns, so keep weight low unless multi-story)
    if (!amenity.empty() || !shop.empty()) return 0.0f;
    return hasLevels && levels >= 3.0f ? levels * 7.5f : 0.30f;
  }
  return 0.0f;
}

bool classifyFacilityTags(
    std::string_view amenity,
    std::string_view emergency,
    std::string_view healthcare,
    std::string_view access,
    FacilityKind& outKind,
    bool& outHasEmergency) {
  outHasEmergency = false;
  if (amenity == "hospital" || healthcare == "hospital") {
    outKind = FAC_HOSPITAL;
    outHasEmergency = (emergency == "yes");
    return true;
  }
  if (amenity == "fire_station") {
    outKind = FAC_FIRE_STATION;
    return true;
  }
  if (emergency == "ambulance_station") {
    outKind = FAC_AMBULANCE;
    return true;
  }
  if (emergency == "defibrillator") {
    if (access == "no" || access == "private") return false;
    outKind = FAC_AED;
    return true;
  }
  return false;
}

// ---------------- Pass 1: Extract node facilities + way facilities + way buildings ----------------

void pass1Block(
    const uint8_t* data,
    size_t len,
    bool& hasNodes,
    std::vector<RawFacility>& outNodeFacs,
    std::vector<WayFacility>& outWayFacs,
    std::vector<WayBuilding>& outWayBldgs) {
  const uint8_t* p = data;
  const uint8_t* end = data + len;

  int32_t granularity = 100;
  int64_t latOffset = 0, lonOffset = 0;
  std::vector<std::string_view> st;
  std::vector<std::pair<const uint8_t*, size_t>> groups;

  while (p < end) {
    uint64_t tag = readVarint(p, end);
    uint32_t field = static_cast<uint32_t>(tag >> 3);
    uint32_t wt = static_cast<uint32_t>(tag & 7);
    if (field == 1 && wt == 2) {
      uint64_t l = readVarint(p, end);
      parseStringTable(p, static_cast<size_t>(l), st);
      p += l;
    } else if (field == 2 && wt == 2) {
      uint64_t l = readVarint(p, end);
      groups.emplace_back(p, static_cast<size_t>(l));
      p += l;
    } else if (field == 17 && wt == 0) {
      granularity = static_cast<int32_t>(readVarint(p, end));
    } else if (field == 19 && wt == 0) {
      latOffset = static_cast<int64_t>(readVarint(p, end));
    } else if (field == 20 && wt == 0) {
      lonOffset = static_cast<int64_t>(readVarint(p, end));
    } else {
      skipField(p, end, wt);
    }
  }

  std::vector<uint32_t> keys, vals;
  for (auto [gp, glen] : groups) {
    const uint8_t* gEnd = gp + glen;
    while (gp < gEnd) {
      uint64_t tag = readVarint(gp, gEnd);
      uint32_t field = static_cast<uint32_t>(tag >> 3);
      uint32_t wt = static_cast<uint32_t>(tag & 7);

      if (field == 2 && wt == 2) {
        // DenseNodes: scan for node POIs (hospitals, fire stations, ambulances, AEDs)
        hasNodes = true;
        uint64_t dlen = readVarint(gp, gEnd);
        const uint8_t* dp = gp;
        const uint8_t* dEnd = gp + dlen;
        gp += dlen;

        const uint8_t *latP = nullptr, *latEnd = nullptr;
        const uint8_t *lonP = nullptr, *lonEnd = nullptr;
        const uint8_t *kvP = nullptr, *kvEnd = nullptr;

        while (dp < dEnd) {
          uint64_t dtag = readVarint(dp, dEnd);
          uint32_t df = static_cast<uint32_t>(dtag >> 3);
          uint32_t dwt = static_cast<uint32_t>(dtag & 7);
          if (df == 8 && dwt == 2) {
            uint64_t l = readVarint(dp, dEnd); latP = dp; latEnd = dp + l; dp += l;
          } else if (df == 9 && dwt == 2) {
            uint64_t l = readVarint(dp, dEnd); lonP = dp; lonEnd = dp + l; dp += l;
          } else if (df == 10 && dwt == 2) {
            uint64_t l = readVarint(dp, dEnd); kvP = dp; kvEnd = dp + l; dp += l;
          } else {
            skipField(dp, dEnd, dwt);
          }
        }

        if (!latP || !lonP || !kvP) continue;
        int64_t rawLat = 0, rawLon = 0;
        while (latP < latEnd && lonP < lonEnd && kvP < kvEnd) {
          rawLat += readSignedVarint(latP, latEnd);
          rawLon += readSignedVarint(lonP, lonEnd);

          std::string_view amenity, emergency, healthcare, access, name, desc;
          while (kvP < kvEnd) {
            uint32_t k = static_cast<uint32_t>(readVarint(kvP, kvEnd));
            if (k == 0) break;
            if (kvP >= kvEnd) break;
            uint32_t v = static_cast<uint32_t>(readVarint(kvP, kvEnd));
            if (k >= st.size() || v >= st.size()) continue;
            std::string_view ks = st[k], vs = st[v];
            if (ks == "amenity") amenity = vs;
            else if (ks == "emergency") emergency = vs;
            else if (ks == "healthcare") healthcare = vs;
            else if (ks == "access") access = vs;
            else if (ks == "name") name = vs;
            else if (ks == "defibrillator:location" || ks == "description") {
              if (desc.empty()) desc = vs;
            }
          }

          FacilityKind kind;
          bool hasEm = false;
          if (classifyFacilityTags(amenity, emergency, healthcare, access, kind, hasEm)) {
            float lat = static_cast<float>(1e-9 * double(latOffset + int64_t(granularity) * rawLat));
            float lon = static_cast<float>(1e-9 * double(lonOffset + int64_t(granularity) * rawLon));
            std::string label = !name.empty() ? std::string(name) : std::string(desc);
            outNodeFacs.push_back({kind, lat, lon, hasEm, false, std::move(label)});
          }
        }
      } else if (field == 3 && wt == 2) {
        // Way: check for facility campus/building OR residential building
        uint64_t wlen = readVarint(gp, gEnd);
        const uint8_t* wp = gp;
        const uint8_t* wEnd = gp + wlen;
        gp += wlen;

        keys.clear();
        vals.clear();
        int64_t firstRef = -1;
        bool hasRef = false;

        while (wp < wEnd) {
          uint64_t wtag = readVarint(wp, wEnd);
          uint32_t wf = static_cast<uint32_t>(wtag >> 3);
          uint32_t wwt = static_cast<uint32_t>(wtag & 7);
          if (wf == 2 && wwt == 2) {
            uint64_t l = readVarint(wp, wEnd);
            const uint8_t* pe = wp + l;
            while (wp < pe) keys.push_back(static_cast<uint32_t>(readVarint(wp, pe)));
          } else if (wf == 3 && wwt == 2) {
            uint64_t l = readVarint(wp, wEnd);
            const uint8_t* pe = wp + l;
            while (wp < pe) vals.push_back(static_cast<uint32_t>(readVarint(wp, pe)));
          } else if (wf == 8 && wwt == 2) {
            uint64_t l = readVarint(wp, wEnd);
            const uint8_t* pe = wp + l;
            if (wp < pe) {
              firstRef = readSignedVarint(wp, pe);
              hasRef = true;
            }
            wp = pe;
          } else {
            skipField(wp, wEnd, wwt);
          }
        }

        if (!hasRef || keys.empty()) continue;

        std::string_view amenity, emergency, healthcare, access, name, building, levels, flats, shop;
        size_t n = std::min(keys.size(), vals.size());
        for (size_t i = 0; i < n; ++i) {
          if (keys[i] >= st.size() || vals[i] >= st.size()) continue;
          std::string_view ks = st[keys[i]], vs = st[vals[i]];
          if (ks == "amenity") amenity = vs;
          else if (ks == "emergency") emergency = vs;
          else if (ks == "healthcare") healthcare = vs;
          else if (ks == "access") access = vs;
          else if (ks == "name") name = vs;
          else if (ks == "building") building = vs;
          else if (ks == "building:levels") levels = vs;
          else if (ks == "building:flats") flats = vs;
          else if (ks == "shop") shop = vs;
        }

        FacilityKind kind;
        bool hasEm = false;
        if (classifyFacilityTags(amenity, emergency, healthcare, access, kind, hasEm)) {
          outWayFacs.push_back({kind, hasEm, std::string(name), firstRef});
        } else if (!building.empty()) {
          float w = buildingResidentialWeight(building, levels, flats, amenity, shop);
          if (w > 0.0f) {
            outWayBldgs.push_back({firstRef, w});
          }
        }
      } else {
        if (field == 1) hasNodes = true;
        skipField(gp, gEnd, wt);
      }
    }
  }
}

void pass2Coords(
    const uint8_t* data,
    size_t len,
    const std::vector<int64_t>& neededIds,
    std::vector<float>& outLat,
    std::vector<float>& outLon,
    std::vector<uint8_t>& found) {
  const uint8_t* p = data;
  const uint8_t* end = data + len;

  int32_t granularity = 100;
  int64_t latOffset = 0, lonOffset = 0;
  std::vector<std::pair<const uint8_t*, size_t>> groups;

  while (p < end) {
    uint64_t tag = readVarint(p, end);
    uint32_t field = static_cast<uint32_t>(tag >> 3);
    uint32_t wt = static_cast<uint32_t>(tag & 7);
    if (field == 2 && wt == 2) {
      uint64_t l = readVarint(p, end);
      groups.emplace_back(p, static_cast<size_t>(l));
      p += l;
    } else if (field == 17 && wt == 0) {
      granularity = static_cast<int32_t>(readVarint(p, end));
    } else if (field == 19 && wt == 0) {
      latOffset = static_cast<int64_t>(readVarint(p, end));
    } else if (field == 20 && wt == 0) {
      lonOffset = static_cast<int64_t>(readVarint(p, end));
    } else {
      skipField(p, end, wt);
    }
  }

  const size_t nNeeded = neededIds.size();
  for (auto [gp, glen] : groups) {
    const uint8_t* gEnd = gp + glen;
    while (gp < gEnd) {
      uint64_t tag = readVarint(gp, gEnd);
      uint32_t field = static_cast<uint32_t>(tag >> 3);
      uint32_t wt = static_cast<uint32_t>(tag & 7);
      if (field == 2 && wt == 2) {
        uint64_t dlen = readVarint(gp, gEnd);
        const uint8_t* dp = gp;
        const uint8_t* dEnd = gp + dlen;
        gp += dlen;

        const uint8_t *idP = nullptr, *idEnd = nullptr;
        const uint8_t *latP = nullptr, *latEnd = nullptr;
        const uint8_t *lonP = nullptr, *lonEnd = nullptr;
        while (dp < dEnd) {
          uint64_t dtag = readVarint(dp, dEnd);
          uint32_t df = static_cast<uint32_t>(dtag >> 3);
          uint32_t dwt = static_cast<uint32_t>(dtag & 7);
          if (df == 1 && dwt == 2) {
            uint64_t l = readVarint(dp, dEnd); idP = dp; idEnd = dp + l; dp += l;
          } else if (df == 8 && dwt == 2) {
            uint64_t l = readVarint(dp, dEnd); latP = dp; latEnd = dp + l; dp += l;
          } else if (df == 9 && dwt == 2) {
            uint64_t l = readVarint(dp, dEnd); lonP = dp; lonEnd = dp + l; dp += l;
          } else {
            skipField(dp, dEnd, dwt);
          }
        }
        if (!idP || !latP || !lonP) continue;
        int64_t id = 0, rawLat = 0, rawLon = 0;
        size_t hint = 0;
        while (idP < idEnd && latP < latEnd && lonP < lonEnd) {
          id += readSignedVarint(idP, idEnd);
          rawLat += readSignedVarint(latP, latEnd);
          rawLon += readSignedVarint(lonP, lonEnd);

          if (hint < nNeeded && neededIds[hint] < id) {
            size_t step = 1;
            while (hint + step < nNeeded && neededIds[hint + step] < id) {
              hint += step;
              step <<= 1;
            }
            auto it = std::lower_bound(neededIds.begin() + hint, neededIds.begin() + std::min(nNeeded, hint + step + 1), id);
            hint = static_cast<size_t>(it - neededIds.begin());
          } else if (hint >= nNeeded || neededIds[hint] > id) {
            if (hint > 0 && neededIds[hint - 1] >= id) {
              auto it = std::lower_bound(neededIds.begin(), neededIds.end(), id);
              hint = static_cast<size_t>(it - neededIds.begin());
            }
          }
          if (hint < nNeeded && neededIds[hint] == id) {
            outLat[hint] = static_cast<float>(1e-9 * double(latOffset + int64_t(granularity) * rawLat));
            outLon[hint] = static_cast<float>(1e-9 * double(lonOffset + int64_t(granularity) * rawLon));
            found[hint] = 1;
            ++hint;
          }
        }
      } else {
        skipField(gp, gEnd, wt);
      }
    }
  }
}

struct SnappedFacility {
  std::string name;
  float lat;
  float lon;
  uint32_t node;
  bool emergency;
};

double distMeters(float lat1, float lon1, float lat2, float lon2) {
  double cosLat = std::cos(double(lat1) * 3.14159265358979323846 / 180.0);
  double dy = double(lat2 - lat1) * METERS_PER_DEG_LAT;
  double dx = double(lon2 - lon1) * METERS_PER_DEG_LAT * cosLat;
  return std::sqrt(dx * dx + dy * dy);
}

std::vector<SnappedFacility> dedupeFacilities(std::vector<SnappedFacility> items, double minSepM) {
  // Prefer named and emergency-tagged facilities first
  std::sort(items.begin(), items.end(), [](const SnappedFacility& a, const SnappedFacility& b) {
    if (a.emergency != b.emergency) return a.emergency > b.emergency;
    if (a.name.empty() != b.name.empty()) return !a.name.empty();
    return a.node < b.node;
  });

  std::vector<SnappedFacility> kept;
  kept.reserve(items.size());
  for (auto& it : items) {
    bool dup = false;
    for (const auto& k : kept) {
      if (std::fabs(k.lat - it.lat) < 0.015f && distMeters(k.lat, k.lon, it.lat, it.lon) < minSepM) {
        dup = true;
        break;
      }
    }
    if (!dup) kept.push_back(std::move(it));
  }
  return kept;
}

std::string jsonEscape(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 4);
  for (unsigned char c : s) {
    if (c == '"') out += "\\\"";
    else if (c == '\\') out += "\\\\";
    else if (c == '\n') out += "\\n";
    else if (c == '\r') out += "\\r";
    else if (c == '\t') out += "\\t";
    else if (c < 0x20) continue;
    else out.push_back(char(c));
  }
  return out;
}

} // namespace

int main(int argc, char** argv) {
  if (argc < 5) {
    std::fprintf(stderr, "Usage: %s <input.osm.pbf> <graph.bin> <out-facilities.json> <out-pop.bin>\n", argv[0]);
    return 1;
  }

  auto tStart = std::chrono::steady_clock::now();
  const char* pbfPath = argv[1];
  const char* graphPath = argv[2];
  const char* facJsonPath = argv[3];
  const char* popBinPath = argv[4];

  RchGraph graph;
  if (!graph.load(graphPath)) {
    std::fprintf(stderr, "Failed to load RCH1 graph %s\n", graphPath);
    return 1;
  }
  std::printf("[osm2m2] Loaded RCH1 graph: %u nodes (grid %ux%u)\n",
              graph.nodeCount, graph.gridCols, graph.gridRows);

  int fd = ::open(pbfPath, O_RDONLY);
  if (fd < 0) { std::perror("open pbf"); return 1; }
  struct stat stBuf {};
  ::fstat(fd, &stBuf);
  size_t fileSize = static_cast<size_t>(stBuf.st_size);
  const uint8_t* mapped = static_cast<const uint8_t*>(::mmap(nullptr, fileSize, PROT_READ, MAP_PRIVATE, fd, 0));
  if (mapped == MAP_FAILED) { std::perror("mmap"); ::close(fd); return 1; }

  std::vector<BlobSpan> dataBlobs;
  size_t pos = 0;
  while (pos + 4 <= fileSize) {
    uint32_t hlen = (uint32_t(mapped[pos]) << 24) | (uint32_t(mapped[pos + 1]) << 16) |
                    (uint32_t(mapped[pos + 2]) << 8) | uint32_t(mapped[pos + 3]);
    pos += 4;
    if (pos + hlen > fileSize) break;
    const uint8_t* hp = mapped + pos;
    const uint8_t* hEnd = hp + hlen;
    pos += hlen;
    std::string_view btype;
    uint32_t dsize = 0;
    while (hp < hEnd) {
      uint64_t tag = readVarint(hp, hEnd);
      uint32_t f = static_cast<uint32_t>(tag >> 3), wt = static_cast<uint32_t>(tag & 7);
      if (f == 1 && wt == 2) {
        uint64_t l = readVarint(hp, hEnd);
        btype = std::string_view(reinterpret_cast<const char*>(hp), static_cast<size_t>(l));
        hp += l;
      } else if (f == 3 && wt == 0) {
        dsize = static_cast<uint32_t>(readVarint(hp, hEnd));
      } else {
        skipField(hp, hEnd, wt);
      }
    }
    if (pos + dsize > fileSize) break;
    if (btype == "OSMData") dataBlobs.push_back({pos, dsize});
    pos += dsize;
  }

  unsigned numThreads = std::max(1u, std::thread::hardware_concurrency());
  std::vector<uint8_t> blobHasNodes(dataBlobs.size(), 0);
  std::vector<std::vector<RawFacility>> tNodeFacs(numThreads);
  std::vector<std::vector<WayFacility>> tWayFacs(numThreads);
  std::vector<std::vector<WayBuilding>> tWayBldgs(numThreads);
  std::atomic<size_t> nextBlob{0};

  {
    std::vector<std::thread> workers;
    for (unsigned t = 0; t < numThreads; ++t) {
      workers.emplace_back([&, t]() {
        std::vector<uint8_t> buf;
        buf.reserve(256 * 1024);
        while (true) {
          size_t idx = nextBlob.fetch_add(1, std::memory_order_relaxed);
          if (idx >= dataBlobs.size()) break;
          if (!decompressBlob(mapped + dataBlobs[idx].offset, dataBlobs[idx].size, buf)) continue;
          bool hn = false;
          pass1Block(buf.data(), buf.size(), hn, tNodeFacs[t], tWayFacs[t], tWayBldgs[t]);
          if (hn) blobHasNodes[idx] = 1;
        }
      });
    }
    for (auto& w : workers) w.join();
  }

  std::vector<RawFacility> rawFacs;
  std::vector<WayFacility> wayFacs;
  std::vector<WayBuilding> wayBldgs;
  for (unsigned t = 0; t < numThreads; ++t) {
    for (auto& x : tNodeFacs[t]) rawFacs.push_back(std::move(x));
    for (auto& x : tWayFacs[t]) wayFacs.push_back(std::move(x));
    for (auto& x : tWayBldgs[t]) wayBldgs.push_back(x);
    tNodeFacs[t].clear(); tWayFacs[t].clear(); tWayBldgs[t].clear();
  }

  std::printf("[osm2m2] Pass 1: %zu node facilities, %zu way facilities, %zu residential buildings\n",
              rawFacs.size(), wayFacs.size(), wayBldgs.size());

  // Collect unique node IDs needed for way facilities + buildings
  std::vector<int64_t> neededIds;
  neededIds.reserve(wayFacs.size() + wayBldgs.size());
  for (const auto& f : wayFacs) neededIds.push_back(f.sampleNodeId);
  for (const auto& b : wayBldgs) neededIds.push_back(b.sampleNodeId);
  std::sort(neededIds.begin(), neededIds.end());
  neededIds.erase(std::unique(neededIds.begin(), neededIds.end()), neededIds.end());

  std::vector<float> coordLat(neededIds.size(), 0.0f);
  std::vector<float> coordLon(neededIds.size(), 0.0f);
  std::vector<uint8_t> coordFound(neededIds.size(), 0);

  std::vector<size_t> nodeBlobs;
  for (size_t i = 0; i < dataBlobs.size(); ++i) {
    if (blobHasNodes[i]) nodeBlobs.push_back(i);
  }
  nextBlob.store(0);
  {
    std::vector<std::thread> workers;
    for (unsigned t = 0; t < numThreads; ++t) {
      workers.emplace_back([&]() {
        std::vector<uint8_t> buf;
        buf.reserve(256 * 1024);
        while (true) {
          size_t k = nextBlob.fetch_add(1, std::memory_order_relaxed);
          if (k >= nodeBlobs.size()) break;
          const auto& span = dataBlobs[nodeBlobs[k]];
          if (!decompressBlob(mapped + span.offset, span.size, buf)) continue;
          pass2Coords(buf.data(), buf.size(), neededIds, coordLat, coordLon, coordFound);
        }
      });
    }
    for (auto& w : workers) w.join();
  }

  ::munmap(const_cast<uint8_t*>(mapped), fileSize);
  ::close(fd);

  auto lookupCoord = [&](int64_t id, float& la, float& lo) -> bool {
    auto it = std::lower_bound(neededIds.begin(), neededIds.end(), id);
    if (it == neededIds.end() || *it != id) return false;
    size_t idx = static_cast<size_t>(it - neededIds.begin());
    if (!coordFound[idx]) return false;
    la = coordLat[idx]; lo = coordLon[idx];
    return true;
  };

  // Resolve way facilities into rawFacs
  for (const auto& wf : wayFacs) {
    float la = 0, lo = 0;
    if (lookupCoord(wf.sampleNodeId, la, lo)) {
      rawFacs.push_back({wf.kind, la, lo, wf.hasEmergency, true, wf.name});
    }
  }

  // Snap facilities to road graph and deduplicate by kind
  std::vector<SnappedFacility> byKind[4];
  for (const auto& rf : rawFacs) {
    uint32_t node = graph.snap(rf.lat, rf.lon, 2500.0f);
    if (node == UINT32_MAX) continue;
    byKind[rf.kind].push_back({rf.name, rf.lat, rf.lon, node, rf.hasEmergency});
  }

  auto hospitals = dedupeFacilities(std::move(byKind[FAC_HOSPITAL]), 500.0);
  auto fireStations = dedupeFacilities(std::move(byKind[FAC_FIRE_STATION]), 250.0);
  auto rawAmbulances = dedupeFacilities(std::move(byKind[FAC_AMBULANCE]), 250.0);
  auto aeds = dedupeFacilities(std::move(byKind[FAC_AED]), 40.0);

  // Realistic ambulance dispatch network: merge standalone ambulance bases + hospitals (deduped within 400m)
  std::vector<SnappedFacility> ambulances = rawAmbulances;
  ambulances.insert(ambulances.end(), hospitals.begin(), hospitals.end());
  ambulances = dedupeFacilities(std::move(ambulances), 400.0);

  std::printf("[osm2m2] Snapped facilities: %zu hospitals, %zu fire stations, %zu ambulance bases (%zu standalone + hospitals), %zu AEDs\n",
              hospitals.size(), fireStations.size(), ambulances.size(), rawAmbulances.size(), aeds.size());

  // Parallel snap residential buildings onto road nodes to build population weights
  std::vector<double> nodeWeight(graph.nodeCount, 0.0);
  std::vector<std::vector<std::pair<uint32_t, float>>> threadSnaps(numThreads);
  std::atomic<size_t> nextBldg{0};
  {
    std::vector<std::thread> workers;
    for (unsigned t = 0; t < numThreads; ++t) {
      workers.emplace_back([&, t]() {
        auto& local = threadSnaps[t];
        local.reserve(wayBldgs.size() / numThreads + 1024);
        while (true) {
          size_t start = nextBldg.fetch_add(4096, std::memory_order_relaxed);
          if (start >= wayBldgs.size()) break;
          size_t endIdx = std::min(wayBldgs.size(), start + 4096);
          for (size_t i = start; i < endIdx; ++i) {
            float la = 0, lo = 0;
            if (!lookupCoord(wayBldgs[i].sampleNodeId, la, lo)) continue;
            uint32_t u = graph.snap(la, lo, 1500.0f);
            if (u != UINT32_MAX) {
              local.emplace_back(u, wayBldgs[i].weight);
            }
          }
        }
      });
    }
    for (auto& w : workers) w.join();
  }

  double totalRawWeight = 0.0;
  size_t snappedBuildings = 0;
  for (const auto& vec : threadSnaps) {
    for (auto [u, w] : vec) {
      nodeWeight[u] += double(w);
      totalRawWeight += double(w);
      snappedBuildings++;
    }
  }

  std::vector<float> nodePop(graph.nodeCount, 0.0f);
  const double scale = totalRawWeight > 0.0 ? (DENMARK_TARGET_POPULATION / totalRawWeight) : 0.0;
  uint32_t populatedNodes = 0;
  for (uint32_t u = 0; u < graph.nodeCount; ++u) {
    if (nodeWeight[u] > 0.0) {
      nodePop[u] = static_cast<float>(nodeWeight[u] * scale);
      populatedNodes++;
    }
  }

  // Regional population sanity checks
  auto sumInRadius = [&](float cLat, float cLon, double km) {
    double sum = 0.0;
    for (uint32_t u = 0; u < graph.nodeCount; ++u) {
      if (nodePop[u] <= 0.0f) continue;
      if (std::fabs(graph.nodeLat[u] - cLat) > km / 111.0) continue;
      if (distMeters(cLat, cLon, graph.nodeLat[u], graph.nodeLon[u]) <= km * 1000.0) {
        sum += double(nodePop[u]);
      }
    }
    return sum;
  };
  std::printf("[osm2m2] Population proxy (%zu buildings -> %u road nodes, normalized to %.0f):\n",
              snappedBuildings, populatedNodes, DENMARK_TARGET_POPULATION);
  std::printf("         Greater CPH (20km): %.0f | Aarhus (15km): %.0f | Odense (12km): %.0f | Aalborg (12km): %.0f\n",
              sumInRadius(55.6761f, 12.5683f, 20.0),
              sumInRadius(56.1572f, 10.2107f, 15.0),
              sumInRadius(55.4038f, 10.4024f, 12.0),
              sumInRadius(57.0488f, 9.9217f, 12.0));

  // Write RPOP binary file (16-byte header + Float32Array[nodeCount])
  {
    std::ofstream out(popBinPath, std::ios::binary | std::ios::trunc);
    if (!out) { std::perror("open popBin"); return 1; }
    struct PopHeader {
      uint32_t magic;
      uint32_t version;
      uint32_t nodeCount;
      float totalPopulation;
    } ph{RPOP_MAGIC, RPOP_VERSION, graph.nodeCount, static_cast<float>(DENMARK_TARGET_POPULATION)};
    out.write(reinterpret_cast<const char*>(&ph), sizeof(ph));
    out.write(reinterpret_cast<const char*>(nodePop.data()), nodePop.size() * sizeof(float));
  }

  // Write facilities JSON (compact array format)
  {
    std::ofstream out(facJsonPath, std::ios::trunc);
    if (!out) { std::perror("open facJson"); return 1; }
    auto writeList = [&](const char* key, const std::vector<SnappedFacility>& list, bool comma) {
      out << "  \"" << key << "\": [\n";
      for (size_t i = 0; i < list.size(); ++i) {
        const auto& f = list[i];
        out << "    {\"n\":\"" << jsonEscape(f.name) << "\",\"lat\":"
            << f.lat << ",\"lon\":" << f.lon << ",\"u\":" << f.node
            << (f.emergency ? ",\"e\":1" : "") << "}"
            << (i + 1 < list.size() ? ",\n" : "\n");
      }
      out << "  ]" << (comma ? ",\n" : "\n");
    };
    out << "{\n";
    writeList("hospitals", hospitals, true);
    writeList("fire_stations", fireStations, true);
    writeList("ambulances", ambulances, true);
    writeList("aeds", aeds, false);
    out << "}\n";
  }

  auto tEnd = std::chrono::steady_clock::now();
  struct stat stPop {}, stFac {};
  ::stat(popBinPath, &stPop);
  ::stat(facJsonPath, &stFac);
  std::printf("[osm2m2] Wrote %s (%.2f MB) and %s (%.2f MB) in %.2fs\n",
              popBinPath, double(stPop.st_size) / (1024.0 * 1024.0),
              facJsonPath, double(stFac.st_size) / (1024.0 * 1024.0),
              std::chrono::duration<double>(tEnd - tStart).count());
  return 0;
}
