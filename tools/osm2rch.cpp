// osm2rch.cpp - Fast zero-dependency C++20 OSM PBF to RCH1 binary CSR graph compiler
// Build: clang++ -O3 -std=c++20 -pthread tools/osm2rch.cpp -lz -o tools/osm2rch
// Usage: ./tools/osm2rch data/denmark-latest.osm.pbf data/denmark-car.bin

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
#include <iostream>
#include <limits>
#include <string>
#include <string_view>
#include <thread>
#include <unordered_map>
#include <utility>
#include <vector>

namespace {

constexpr uint32_t RCH_MAGIC = 0x31484352u; // "RCH1" little-endian
constexpr uint32_t RCH_VERSION = 1;
constexpr uint32_t RCH_FLAGS = 3; // bit0=edgeClass, bit1=cellOffsets
constexpr uint32_t COST_UNIT_SCALE = 10; // deciseconds (0.1s)
constexpr uint32_t GRID_COLS = 256;
constexpr uint32_t GRID_ROWS = 256;

// Bounded degree-2 chain contraction limits: keeps snapping & contours accurate
// while eliminating ~65-75% of dense OSM curve-shaping vertices.
constexpr uint32_t MAX_CHAIN_COST_DS = 300; // 30.0 seconds
constexpr float MAX_CHAIN_DIST_M = 400.0f;  // 400 meters
constexpr uint32_t MIN_SCC_SIZE = 200;      // Keep mainland + populated islands, drop one-way traps

enum RoadClass : uint8_t {
  RC_MOTORWAY = 1,
  RC_MOTORWAY_LINK = 2,
  RC_TRUNK = 3,
  RC_TRUNK_LINK = 4,
  RC_PRIMARY = 5,
  RC_PRIMARY_LINK = 6,
  RC_SECONDARY = 7,
  RC_SECONDARY_LINK = 8,
  RC_TERTIARY = 9,
  RC_TERTIARY_LINK = 10,
  RC_UNCLASSIFIED = 11,
  RC_RESIDENTIAL = 12,
  RC_LIVING_STREET = 13,
  RC_SERVICE = 14,
  RC_FERRY = 15,
};

constexpr uint8_t FLAG_FERRY = 1 << 4;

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
    case 0:
      (void)readVarint(p, end);
      break;
    case 1:
      p = std::min(end, p + 8);
      break;
    case 2: {
      uint64_t len = readVarint(p, end);
      p = (len > static_cast<uint64_t>(end - p)) ? end : p + len;
      break;
    }
    case 5:
      p = std::min(end, p + 4);
      break;
    default:
      p = end;
      break;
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
      rawPtr = p;
      rawLen = static_cast<size_t>(len);
      p += len;
    } else if (field == 2 && wt == 0) {
      uncompressedSize = static_cast<uint32_t>(readVarint(p, end));
    } else if (field == 3 && wt == 2) {
      uint64_t len = readVarint(p, end);
      zlibPtr = p;
      zlibLen = static_cast<size_t>(len);
      p += len;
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
      if (res == Z_OK) {
        out.resize(actual);
        return true;
      }
      if (res == Z_BUF_ERROR) {
        destLen *= 2;
        out.resize(destLen);
        continue;
      }
      return false;
    }
  }
  return false;
}

// ---------------- Road speed & tag parsing ----------------

float parseMaxSpeedKmh(std::string_view v) {
  if (v.empty()) return -1.0f;
  if (v == "DK:urban") return 50.0f;
  if (v == "DK:rural") return 80.0f;
  if (v == "DK:motorway") return 130.0f;
  if (v == "walk" || v == "none" || v == "signals" || v == "variable") return -1.0f;

  // Parse leading integer/float
  size_t i = 0;
  while (i < v.size() && (v[i] == ' ' || v[i] == '\t')) ++i;
  if (i >= v.size() || v[i] < '0' || v[i] > '9') return -1.0f;
  float num = 0.0f;
  while (i < v.size() && v[i] >= '0' && v[i] <= '9') {
    num = num * 10.0f + float(v[i] - '0');
    ++i;
  }
  if (num < 5.0f || num > 150.0f) return -1.0f;
  // Check mph suffix
  if (v.find("mph") != std::string_view::npos) {
    num *= 1.60934f;
  }
  return num;
}

float parseDurationSeconds(std::string_view v) {
  if (v.empty()) return -1.0f;
  // Formats: "45" (minutes), "00:45" (HH:MM), "01:15:00" (HH:MM:SS), "PT45M"
  if (v.rfind("PT", 0) == 0 || v.rfind("pt", 0) == 0) {
    float total = 0.0f;
    float cur = 0.0f;
    bool hasVal = false;
    for (size_t i = 2; i < v.size(); ++i) {
      char c = v[i];
      if (c >= '0' && c <= '9') {
        cur = cur * 10.0f + float(c - '0');
      } else if (c == 'H' || c == 'h') {
        total += cur * 3600.0f;
        cur = 0.0f;
        hasVal = true;
      } else if (c == 'M' || c == 'm') {
        total += cur * 60.0f;
        cur = 0.0f;
        hasVal = true;
      } else if (c == 'S' || c == 's') {
        total += cur;
        cur = 0.0f;
        hasVal = true;
      }
    }
    return hasVal ? total : -1.0f;
  }
  int parts[3] = {0, 0, 0};
  int count = 0;
  int cur = 0;
  bool anyDigit = false;
  for (char c : v) {
    if (c >= '0' && c <= '9') {
      cur = cur * 10 + (c - '0');
      anyDigit = true;
    } else if (c == ':' && count < 2) {
      parts[count++] = cur;
      cur = 0;
    } else if (c == ' ') {
      continue;
    } else {
      return -1.0f;
    }
  }
  if (!anyDigit) return -1.0f;
  parts[count++] = cur;
  if (count == 1) return float(parts[0]) * 60.0f;
  if (count == 2) return float(parts[0]) * 3600.0f + float(parts[1]) * 60.0f;
  if (count == 3) return float(parts[0]) * 3600.0f + float(parts[1]) * 60.0f + float(parts[2]);
  return -1.0f;
}

struct ParsedWay {
  uint8_t roadClass;
  uint8_t flags;
  int8_t oneway; // 0 = both, 1 = forward, -1 = reverse
  float speedKmh;
  float ferryDurationSec; // > 0 if explicit duration tag on ferry
  std::vector<int64_t> refs;
};

bool evaluateWay(
    const std::vector<std::string_view>& st,
    const std::vector<uint32_t>& keys,
    const std::vector<uint32_t>& vals,
    ParsedWay& out) {
  std::string_view highway, route, service, access, motorVehicle, motorcar;
  std::string_view oneway, junction, maxspeed, maxspeedFwd, maxspeedBwd, duration, surface, area;

  size_t n = std::min(keys.size(), vals.size());
  for (size_t i = 0; i < n; ++i) {
    uint32_t k = keys[i], v = vals[i];
    if (k >= st.size() || v >= st.size()) continue;
    std::string_view ks = st[k];
    std::string_view vs = st[v];
    if (ks == "highway") highway = vs;
    else if (ks == "route") route = vs;
    else if (ks == "service") service = vs;
    else if (ks == "access") access = vs;
    else if (ks == "motor_vehicle") motorVehicle = vs;
    else if (ks == "motorcar") motorcar = vs;
    else if (ks == "oneway") oneway = vs;
    else if (ks == "junction") junction = vs;
    else if (ks == "maxspeed") maxspeed = vs;
    else if (ks == "maxspeed:forward") maxspeedFwd = vs;
    else if (ks == "maxspeed:backward") maxspeedBwd = vs;
    else if (ks == "duration") duration = vs;
    else if (ks == "surface") surface = vs;
    else if (ks == "area") area = vs;
  }

  if (area == "yes") return false;

  // Check car ferry
  if (highway.empty() && route == "ferry") {
    if (motorcar == "no" || motorVehicle == "no" || access == "no" || access == "private") {
      return false;
    }
    // Require explicit car support or non-foot-only ferry (if motorcar is unset, allow unless foot-only)
    if (motorcar.empty() && motorVehicle.empty()) {
      // Allow ferries by default unless marked motorcar=no (standard OSM Denmark ferries carry cars if not tagged no,
      // though small harbor buses sometimes omit motorcar=no; keep ferries with realistic boarding penalty)
    }
    out.roadClass = RC_FERRY;
    out.flags = FLAG_FERRY;
    out.oneway = 0;
    if (oneway == "yes" || oneway == "1" || oneway == "true") out.oneway = 1;
    else if (oneway == "-1" || oneway == "reverse") out.oneway = -1;
    out.speedKmh = 22.0f;
    out.ferryDurationSec = parseDurationSeconds(duration);
    return true;
  }

  if (highway.empty()) return false;

  // Map highway -> roadClass + default effective speed (km/h) + maxspeed realism factor
  uint8_t rc = 0;
  float defaultEffSpeed = 0.0f;
  float speedFactor = 0.80f;
  float maxCap = 120.0f;

  if (highway == "motorway") {
    rc = RC_MOTORWAY;
    defaultEffSpeed = 104.0f;
    speedFactor = 0.90f;
    maxCap = 117.0f;
  } else if (highway == "motorway_link") {
    rc = RC_MOTORWAY_LINK;
    defaultEffSpeed = 52.0f;
    speedFactor = 0.75f;
    maxCap = 75.0f;
  } else if (highway == "trunk") {
    rc = RC_TRUNK;
    defaultEffSpeed = 78.0f;
    speedFactor = 0.86f;
    maxCap = 100.0f;
  } else if (highway == "trunk_link") {
    rc = RC_TRUNK_LINK;
    defaultEffSpeed = 44.0f;
    speedFactor = 0.75f;
    maxCap = 65.0f;
  } else if (highway == "primary") {
    rc = RC_PRIMARY;
    defaultEffSpeed = 62.0f;
    speedFactor = 0.80f;
    maxCap = 82.0f;
  } else if (highway == "primary_link") {
    rc = RC_PRIMARY_LINK;
    defaultEffSpeed = 38.0f;
    speedFactor = 0.75f;
    maxCap = 60.0f;
  } else if (highway == "secondary") {
    rc = RC_SECONDARY;
    defaultEffSpeed = 54.0f;
    speedFactor = 0.78f;
    maxCap = 78.0f;
  } else if (highway == "secondary_link") {
    rc = RC_SECONDARY_LINK;
    defaultEffSpeed = 35.0f;
    speedFactor = 0.75f;
    maxCap = 55.0f;
  } else if (highway == "tertiary") {
    rc = RC_TERTIARY;
    defaultEffSpeed = 44.0f;
    speedFactor = 0.74f;
    maxCap = 70.0f;
  } else if (highway == "tertiary_link") {
    rc = RC_TERTIARY_LINK;
    defaultEffSpeed = 30.0f;
    speedFactor = 0.72f;
    maxCap = 50.0f;
  } else if (highway == "unclassified") {
    rc = RC_UNCLASSIFIED;
    defaultEffSpeed = 38.0f;
    speedFactor = 0.70f;
    maxCap = 64.0f;
  } else if (highway == "residential") {
    rc = RC_RESIDENTIAL;
    defaultEffSpeed = 26.0f;
    speedFactor = 0.65f;
    maxCap = 45.0f;
  } else if (highway == "living_street") {
    rc = RC_LIVING_STREET;
    defaultEffSpeed = 12.0f;
    speedFactor = 0.60f;
    maxCap = 18.0f;
  } else if (highway == "service") {
    if (service == "parking_aisle" || service == "driveway" || service == "alley" ||
        service == "emergency_access" || service == "drive-through") {
      return false;
    }
    rc = RC_SERVICE;
    defaultEffSpeed = 16.0f;
    speedFactor = 0.65f;
    maxCap = 25.0f;
  } else {
    return false;
  }

  // Access restrictions
  auto isBlocked = [](std::string_view s) {
    return s == "no" || s == "private" || s == "agricultural" || s == "forestry" ||
           s == "customers" || s == "delivery" || s == "military" || s == "bus" ||
           s == "psv" || s == "emergency";
  };
  auto isAllowed = [](std::string_view s) {
    return s == "yes" || s == "designated" || s == "permissive" || s == "destination";
  };

  if (!motorcar.empty()) {
    if (isBlocked(motorcar)) return false;
  } else if (!motorVehicle.empty()) {
    if (isBlocked(motorVehicle)) return false;
  } else if (!access.empty()) {
    if (isBlocked(access) && !isAllowed(motorcar) && !isAllowed(motorVehicle)) return false;
  }

  // Effective speed calculation
  float posted = parseMaxSpeedKmh(maxspeed);
  if (posted < 0.0f) {
    float f = parseMaxSpeedKmh(maxspeedFwd);
    float b = parseMaxSpeedKmh(maxspeedBwd);
    if (f > 0.0f && b > 0.0f) posted = 0.5f * (f + b);
    else if (f > 0.0f) posted = f;
    else if (b > 0.0f) posted = b;
  }

  float effSpeed = defaultEffSpeed;
  if (posted > 0.0f) {
    effSpeed = std::min(maxCap, posted * speedFactor);
    // Extra urban realism for 50 km/h city roads (signals, crosswalks, cyclists)
    if (posted <= 50.0f && rc >= RC_PRIMARY && rc <= RC_RESIDENTIAL) {
      effSpeed = std::min(effSpeed, posted * 0.68f);
    }
  }

  if (junction == "roundabout" || junction == "circular") {
    effSpeed = std::min(effSpeed, 24.0f);
  }
  if (surface == "gravel" || surface == "unpaved" || surface == "dirt" ||
      surface == "sand" || surface == "ground" || surface == "grass" || surface == "compacted") {
    effSpeed = std::min(effSpeed, 25.0f);
  }
  effSpeed = std::max(8.0f, effSpeed);

  // Oneway rules
  int8_t ow = 0;
  if (oneway == "yes" || oneway == "1" || oneway == "true") ow = 1;
  else if (oneway == "-1" || oneway == "reverse") ow = -1;
  else if (oneway == "no" || oneway == "0" || oneway == "false") ow = 0;
  else if (rc == RC_MOTORWAY || junction == "roundabout" || junction == "circular") ow = 1;

  out.roadClass = rc;
  out.flags = 0;
  out.oneway = ow;
  out.speedKmh = effSpeed;
  out.ferryDurationSec = -1.0f;
  return true;
}

// ---------------- Geometry helper ----------------

inline float haversineMeters(double lat1, double lon1, double lat2, double lon2) {
  constexpr double DEG2RAD = 3.14159265358979323846 / 180.0;
  constexpr double R = 6371008.8;
  double dLat = (lat2 - lat1) * DEG2RAD;
  double dLon = (lon2 - lon1) * DEG2RAD;
  double a = std::sin(dLat * 0.5) * std::sin(dLat * 0.5) +
             std::cos(lat1 * DEG2RAD) * std::cos(lat2 * DEG2RAD) *
             std::sin(dLon * 0.5) * std::sin(dLon * 0.5);
  return static_cast<float>(2.0 * R * std::atan2(std::sqrt(a), std::sqrt(1.0 - a)));
}

// ---------------- PrimitiveBlock parsers ----------------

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

void parseWayMessage(
    const uint8_t* data,
    size_t len,
    const std::vector<std::string_view>& st,
    std::vector<uint32_t>& keys,
    std::vector<uint32_t>& vals,
    std::vector<int64_t>& refs,
    std::vector<ParsedWay>& outWays) {
  keys.clear();
  vals.clear();
  refs.clear();

  const uint8_t* p = data;
  const uint8_t* end = data + len;
  while (p < end) {
    uint64_t tag = readVarint(p, end);
    uint32_t field = static_cast<uint32_t>(tag >> 3);
    uint32_t wt = static_cast<uint32_t>(tag & 7);
    if (field == 2 && wt == 2) {
      uint64_t plen = readVarint(p, end);
      const uint8_t* pe = p + plen;
      while (p < pe) keys.push_back(static_cast<uint32_t>(readVarint(p, pe)));
    } else if (field == 3 && wt == 2) {
      uint64_t plen = readVarint(p, end);
      const uint8_t* pe = p + plen;
      while (p < pe) vals.push_back(static_cast<uint32_t>(readVarint(p, pe)));
    } else if (field == 8 && wt == 2) {
      uint64_t plen = readVarint(p, end);
      const uint8_t* pe = p + plen;
      int64_t acc = 0;
      while (p < pe) {
        acc += readSignedVarint(p, pe);
        refs.push_back(acc);
      }
    } else {
      skipField(p, end, wt);
    }
  }

  if (refs.size() < 2) return;
  ParsedWay pw;
  if (evaluateWay(st, keys, vals, pw)) {
    pw.refs = refs;
    outWays.push_back(std::move(pw));
  }
}

void pass1InspectBlock(
    const uint8_t* data,
    size_t len,
    bool& hasNodes,
    std::vector<ParsedWay>& outWays) {
  const uint8_t* p = data;
  const uint8_t* end = data + len;

  std::vector<std::string_view> st;
  std::vector<std::pair<const uint8_t*, size_t>> groups;

  while (p < end) {
    uint64_t tag = readVarint(p, end);
    uint32_t field = static_cast<uint32_t>(tag >> 3);
    uint32_t wt = static_cast<uint32_t>(tag & 7);
    if (field == 1 && wt == 2) {
      uint64_t slen = readVarint(p, end);
      parseStringTable(p, static_cast<size_t>(slen), st);
      p += slen;
    } else if (field == 2 && wt == 2) {
      uint64_t glen = readVarint(p, end);
      groups.emplace_back(p, static_cast<size_t>(glen));
      p += glen;
    } else {
      skipField(p, end, wt);
    }
  }

  std::vector<uint32_t> keys, vals;
  std::vector<int64_t> refs;
  for (auto [gp, glen] : groups) {
    const uint8_t* gEnd = gp + glen;
    while (gp < gEnd) {
      uint64_t tag = readVarint(gp, gEnd);
      uint32_t field = static_cast<uint32_t>(tag >> 3);
      uint32_t wt = static_cast<uint32_t>(tag & 7);
      if ((field == 1 || field == 2) && wt == 2) {
        hasNodes = true;
        skipField(gp, gEnd, wt);
      } else if (field == 3 && wt == 2) {
        uint64_t wlen = readVarint(gp, gEnd);
        parseWayMessage(gp, static_cast<size_t>(wlen), st, keys, vals, refs, outWays);
        gp += wlen;
      } else {
        skipField(gp, gEnd, wt);
      }
    }
  }
}

void pass2ExtractNodes(
    const uint8_t* data,
    size_t len,
    const std::vector<int64_t>& neededIds,
    std::vector<float>& nodeLat,
    std::vector<float>& nodeLon,
    std::vector<uint8_t>& nodeFound) {
  const uint8_t* p = data;
  const uint8_t* end = data + len;

  int32_t granularity = 100;
  int64_t latOffset = 0;
  int64_t lonOffset = 0;
  std::vector<std::pair<const uint8_t*, size_t>> groups;

  while (p < end) {
    uint64_t tag = readVarint(p, end);
    uint32_t field = static_cast<uint32_t>(tag >> 3);
    uint32_t wt = static_cast<uint32_t>(tag & 7);
    if (field == 2 && wt == 2) {
      uint64_t glen = readVarint(p, end);
      groups.emplace_back(p, static_cast<size_t>(glen));
      p += glen;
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

  for (auto [gp, glen] : groups) {
    const uint8_t* gEnd = gp + glen;
    while (gp < gEnd) {
      uint64_t tag = readVarint(gp, gEnd);
      uint32_t field = static_cast<uint32_t>(tag >> 3);
      uint32_t wt = static_cast<uint32_t>(tag & 7);
      if (field == 2 && wt == 2) {
        // DenseNodes
        uint64_t dlen = readVarint(gp, gEnd);
        const uint8_t* dp = gp;
        const uint8_t* dEnd = gp + dlen;
        gp += dlen;

        const uint8_t* idP = nullptr; const uint8_t* idEnd = nullptr;
        const uint8_t* latP = nullptr; const uint8_t* latEnd = nullptr;
        const uint8_t* lonP = nullptr; const uint8_t* lonEnd = nullptr;

        while (dp < dEnd) {
          uint64_t dtag = readVarint(dp, dEnd);
          uint32_t df = static_cast<uint32_t>(dtag >> 3);
          uint32_t dwt = static_cast<uint32_t>(dtag & 7);
          if (df == 1 && dwt == 2) {
            uint64_t l = readVarint(dp, dEnd);
            idP = dp; idEnd = dp + l; dp += l;
          } else if (df == 8 && dwt == 2) {
            uint64_t l = readVarint(dp, dEnd);
            latP = dp; latEnd = dp + l; dp += l;
          } else if (df == 9 && dwt == 2) {
            uint64_t l = readVarint(dp, dEnd);
            lonP = dp; lonEnd = dp + l; dp += l;
          } else {
            skipField(dp, dEnd, dwt);
          }
        }

        if (!idP || !latP || !lonP) continue;
        int64_t id = 0, rawLat = 0, rawLon = 0;
        size_t hint = 0;
        const size_t nNeeded = neededIds.size();

        while (idP < idEnd && latP < latEnd && lonP < lonEnd) {
          id += readSignedVarint(idP, idEnd);
          rawLat += readSignedVarint(latP, latEnd);
          rawLon += readSignedVarint(lonP, lonEnd);

          // Fast check using monotonic hint (OSM PBF DenseNodes are almost always sorted by ID)
          if (hint < nNeeded && neededIds[hint] < id) {
            // Gallop forward
            size_t step = 1;
            while (hint + step < nNeeded && neededIds[hint + step] < id) {
              hint += step;
              step <<= 1;
            }
            size_t lo = hint;
            size_t hi = std::min(nNeeded, hint + step + 1);
            auto it = std::lower_bound(neededIds.begin() + lo, neededIds.begin() + hi, id);
            hint = static_cast<size_t>(it - neededIds.begin());
          } else if (hint >= nNeeded || neededIds[hint] > id) {
            if (hint > 0 && neededIds[hint - 1] >= id) {
              auto it = std::lower_bound(neededIds.begin(), neededIds.end(), id);
              hint = static_cast<size_t>(it - neededIds.begin());
            }
          }

          if (hint < nNeeded && neededIds[hint] == id) {
            double lat = 1e-9 * double(latOffset + int64_t(granularity) * rawLat);
            double lon = 1e-9 * double(lonOffset + int64_t(granularity) * rawLon);
            nodeLat[hint] = static_cast<float>(lat);
            nodeLon[hint] = static_cast<float>(lon);
            nodeFound[hint] = 1;
            ++hint;
          }
        }
      } else if (field == 1 && wt == 2) {
        // Non-dense Node
        uint64_t nlen = readVarint(gp, gEnd);
        const uint8_t* np = gp;
        const uint8_t* nEnd = gp + nlen;
        gp += nlen;
        int64_t id = 0, rawLat = 0, rawLon = 0;
        while (np < nEnd) {
          uint64_t ntag = readVarint(np, nEnd);
          uint32_t nf = static_cast<uint32_t>(ntag >> 3);
          uint32_t nwt = static_cast<uint32_t>(ntag & 7);
          if (nf == 1 && nwt == 0) id = readSignedVarint(np, nEnd);
          else if (nf == 8 && nwt == 0) rawLat = readSignedVarint(np, nEnd);
          else if (nf == 9 && nwt == 0) rawLon = readSignedVarint(np, nEnd);
          else skipField(np, nEnd, nwt);
        }
        auto it = std::lower_bound(neededIds.begin(), neededIds.end(), id);
        if (it != neededIds.end() && *it == id) {
          size_t idx = static_cast<size_t>(it - neededIds.begin());
          nodeLat[idx] = static_cast<float>(1e-9 * double(latOffset + int64_t(granularity) * rawLat));
          nodeLon[idx] = static_cast<float>(1e-9 * double(lonOffset + int64_t(granularity) * rawLon));
          nodeFound[idx] = 1;
        }
      } else {
        skipField(gp, gEnd, wt);
      }
    }
  }
}

// ---------------- Graph structures ----------------

struct DirEdge {
  uint32_t to;
  uint16_t cost;
  uint8_t roadClass; // includes flags in upper bits
  float distM;
};

struct RawEdge {
  uint32_t u;
  uint32_t v;
  uint16_t cost;
  uint8_t roadClass;
  float distM;
};

} // namespace

int main(int argc, char** argv) {
  if (argc < 3) {
    std::fprintf(stderr, "Usage: %s <input.osm.pbf> <output.bin> [--bbox minLon,minLat,maxLon,maxLat]\n", argv[0]);
    return 1;
  }

  auto tStart = std::chrono::steady_clock::now();
  const char* inputPath = argv[1];
  const char* outputPath = argv[2];

  bool useBboxFilter = false;
  float clipMinLon = -180.0f, clipMinLat = -90.0f, clipMaxLon = 180.0f, clipMaxLat = 90.0f;
  for (int i = 3; i < argc; ++i) {
    if (std::strcmp(argv[i], "--bbox") == 0 && i + 1 < argc) {
      if (std::sscanf(argv[++i], "%f,%f,%f,%f", &clipMinLon, &clipMinLat, &clipMaxLon, &clipMaxLat) == 4) {
        useBboxFilter = true;
      } else {
        std::fprintf(stderr, "Invalid --bbox format. Expected minLon,minLat,maxLon,maxLat\n");
        return 1;
      }
    }
  }

  // Memory-map input PBF
  int fd = ::open(inputPath, O_RDONLY);
  if (fd < 0) {
    std::perror("open input");
    return 1;
  }
  struct stat stBuf {};
  if (::fstat(fd, &stBuf) != 0) {
    std::perror("fstat");
    ::close(fd);
    return 1;
  }
  size_t fileSize = static_cast<size_t>(stBuf.st_size);
  const uint8_t* mapped = static_cast<const uint8_t*>(::mmap(nullptr, fileSize, PROT_READ, MAP_PRIVATE, fd, 0));
  if (mapped == MAP_FAILED) {
    std::perror("mmap");
    ::close(fd);
    return 1;
  }

  // Scan blob index
  std::vector<BlobSpan> dataBlobs;
  dataBlobs.reserve(8192);
  size_t pos = 0;
  while (pos + 4 <= fileSize) {
    uint32_t headerLen = (uint32_t(mapped[pos]) << 24) |
                         (uint32_t(mapped[pos + 1]) << 16) |
                         (uint32_t(mapped[pos + 2]) << 8) |
                         uint32_t(mapped[pos + 3]);
    pos += 4;
    if (pos + headerLen > fileSize) break;

    const uint8_t* hp = mapped + pos;
    const uint8_t* hEnd = hp + headerLen;
    pos += headerLen;

    std::string_view blobType;
    uint32_t dataSize = 0;
    while (hp < hEnd) {
      uint64_t tag = readVarint(hp, hEnd);
      uint32_t field = static_cast<uint32_t>(tag >> 3);
      uint32_t wt = static_cast<uint32_t>(tag & 7);
      if (field == 1 && wt == 2) {
        uint64_t l = readVarint(hp, hEnd);
        blobType = std::string_view(reinterpret_cast<const char*>(hp), static_cast<size_t>(l));
        hp += l;
      } else if (field == 3 && wt == 0) {
        dataSize = static_cast<uint32_t>(readVarint(hp, hEnd));
      } else {
        skipField(hp, hEnd, wt);
      }
    }
    if (pos + dataSize > fileSize) break;
    if (blobType == "OSMData") {
      dataBlobs.push_back({pos, dataSize});
    }
    pos += dataSize;
  }

  unsigned numThreads = std::max(1u, std::thread::hardware_concurrency());
  std::printf("[osm2rch] Found %zu OSMData blobs (%.1f MB), using %u threads\n",
              dataBlobs.size(), double(fileSize) / (1024.0 * 1024.0), numThreads);

  // Pass 1: Parallel extract drivable ways + locate node blobs
  std::vector<uint8_t> blobHasNodes(dataBlobs.size(), 0);
  std::vector<std::vector<ParsedWay>> threadWays(numThreads);
  std::atomic<size_t> nextBlob{0};

  {
    std::vector<std::thread> workers;
    for (unsigned t = 0; t < numThreads; ++t) {
      workers.emplace_back([&, t]() {
        std::vector<uint8_t> buf;
        buf.reserve(256 * 1024);
        auto& localWays = threadWays[t];
        while (true) {
          size_t idx = nextBlob.fetch_add(1, std::memory_order_relaxed);
          if (idx >= dataBlobs.size()) break;
          const auto& span = dataBlobs[idx];
          if (!decompressBlob(mapped + span.offset, span.size, buf)) continue;
          bool hasNodes = false;
          pass1InspectBlock(buf.data(), buf.size(), hasNodes, localWays);
          if (hasNodes) blobHasNodes[idx] = 1;
        }
      });
    }
    for (auto& w : workers) w.join();
  }

  std::vector<ParsedWay> ways;
  size_t totalWayCount = 0;
  for (auto& v : threadWays) totalWayCount += v.size();
  ways.reserve(totalWayCount);
  for (auto& v : threadWays) {
    for (auto& w : v) ways.push_back(std::move(w));
    v.clear();
  }

  auto tPass1 = std::chrono::steady_clock::now();
  std::printf("[osm2rch] Pass 1 (ways): %zu drivable ways in %.2fs\n",
              ways.size(), std::chrono::duration<double>(tPass1 - tStart).count());

  // Collect & sort unique referenced node IDs
  std::vector<int64_t> neededIds;
  neededIds.reserve(ways.size() * 6);
  for (const auto& w : ways) {
    for (int64_t nid : w.refs) neededIds.push_back(nid);
  }
  std::sort(neededIds.begin(), neededIds.end());
  neededIds.erase(std::unique(neededIds.begin(), neededIds.end()), neededIds.end());
  std::printf("[osm2rch] Referenced unique road nodes: %zu\n", neededIds.size());

  // Pass 2: Parallel extract lat/lon for referenced nodes
  std::vector<float> rawLat(neededIds.size(), 0.0f);
  std::vector<float> rawLon(neededIds.size(), 0.0f);
  std::vector<uint8_t> nodeFound(neededIds.size(), 0);

  std::vector<size_t> nodeBlobIndices;
  for (size_t i = 0; i < dataBlobs.size(); ++i) {
    if (blobHasNodes[i]) nodeBlobIndices.push_back(i);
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
          if (k >= nodeBlobIndices.size()) break;
          const auto& span = dataBlobs[nodeBlobIndices[k]];
          if (!decompressBlob(mapped + span.offset, span.size, buf)) continue;
          pass2ExtractNodes(buf.data(), buf.size(), neededIds, rawLat, rawLon, nodeFound);
        }
      });
    }
    for (auto& w : workers) w.join();
  }

  ::munmap(const_cast<uint8_t*>(mapped), fileSize);
  ::close(fd);

  auto tPass2 = std::chrono::steady_clock::now();
  std::printf("[osm2rch] Pass 2 (coords): extracted from %zu node blobs in %.2fs\n",
              nodeBlobIndices.size(), std::chrono::duration<double>(tPass2 - tPass1).count());

  // Pass 3: Build raw directed edges + measure node way-membership / intersection degrees
  const uint32_t rawN = static_cast<uint32_t>(neededIds.size());
  std::vector<RawEdge> rawEdges;
  rawEdges.reserve(ways.size() * 10);

  auto lookupNode = [&](int64_t osmId) -> uint32_t {
    auto it = std::lower_bound(neededIds.begin(), neededIds.end(), osmId);
    if (it == neededIds.end() || *it != osmId) return UINT32_MAX;
    uint32_t idx = static_cast<uint32_t>(it - neededIds.begin());
    if (!nodeFound[idx]) return UINT32_MAX;
    if (useBboxFilter) {
      float la = rawLat[idx], lo = rawLon[idx];
      if (lo < clipMinLon || lo > clipMaxLon || la < clipMinLat || la > clipMaxLat) {
        return UINT32_MAX;
      }
    }
    return idx;
  };

  // Count distinct undirected neighbors per node to identify intersections (degree >= 3)
  std::vector<uint16_t> touchCount(rawN, 0);
  for (const auto& w : ways) {
    for (size_t i = 0; i < w.refs.size(); ++i) {
      uint32_t u = lookupNode(w.refs[i]);
      if (u != UINT32_MAX && touchCount[u] < 60000) {
        touchCount[u] += (i == 0 || i + 1 == w.refs.size()) ? 1 : 2;
      }
    }
  }

  for (const auto& w : ways) {
    // Precompute total way length if ferry with explicit duration
    float totalFerryDist = 0.0f;
    if ((w.flags & FLAG_FERRY) && w.ferryDurationSec > 0.0f) {
      for (size_t i = 0; i + 1 < w.refs.size(); ++i) {
        uint32_t u = lookupNode(w.refs[i]);
        uint32_t v = lookupNode(w.refs[i + 1]);
        if (u != UINT32_MAX && v != UINT32_MAX && u != v) {
          totalFerryDist += haversineMeters(rawLat[u], rawLon[u], rawLat[v], rawLon[v]);
        }
      }
    }

    const float speedMps = w.speedKmh / 3.6f;
    const uint8_t packedClass = w.roadClass | w.flags;
    bool ferryBoardingAddedFwd = false;
    bool ferryBoardingAddedBwd = false;

    for (size_t i = 0; i + 1 < w.refs.size(); ++i) {
      uint32_t u = lookupNode(w.refs[i]);
      uint32_t v = lookupNode(w.refs[i + 1]);
      if (u == UINT32_MAX || v == UINT32_MAX || u == v) continue;

      float distM = haversineMeters(rawLat[u], rawLon[u], rawLat[v], rawLon[v]);
      float sec = 0.0f;
      if (w.flags & FLAG_FERRY) {
        if (w.ferryDurationSec > 0.0f && totalFerryDist > 1.0f) {
          sec = w.ferryDurationSec * (distM / totalFerryDist);
        } else {
          sec = distM / speedMps;
        }
      } else {
        sec = distM / speedMps;
      }

      // Modest intersection penalty for entering urban/local junctions (degree >= 3)
      auto junctionPenaltySec = [&](uint32_t targetNode) -> float {
        if (w.flags & FLAG_FERRY) return 0.0f;
        if (touchCount[targetNode] <= 2) return 0.0f;
        if (w.roadClass <= RC_TRUNK_LINK) return 0.0f;
        if (w.roadClass <= RC_SECONDARY_LINK) return 1.2f;
        if (w.roadClass <= RC_TERTIARY_LINK) return 1.8f;
        return 2.5f;
      };

      auto toDecisec = [](float s) -> uint16_t {
        long ds = std::lround(s * float(COST_UNIT_SCALE));
        if (ds < 1) ds = 1;
        if (ds > 65535) ds = 65535;
        return static_cast<uint16_t>(ds);
      };

      if (w.oneway >= 0) {
        float s = sec + junctionPenaltySec(v);
        if ((w.flags & FLAG_FERRY) && !ferryBoardingAddedFwd) {
          s += 900.0f; // 15 min ferry boarding/waiting overhead
          ferryBoardingAddedFwd = true;
        }
        rawEdges.push_back({u, v, toDecisec(s), packedClass, distM});
      }
      if (w.oneway <= 0) {
        float s = sec + junctionPenaltySec(u);
        if ((w.flags & FLAG_FERRY) && !ferryBoardingAddedBwd) {
          s += 900.0f;
          ferryBoardingAddedBwd = true;
        }
        rawEdges.push_back({v, u, toDecisec(s), packedClass, distM});
      }
    }
  }
  ways.clear();
  ways.shrink_to_fit();
  neededIds.clear();
  neededIds.shrink_to_fit();

  // Deduplicate parallel raw edges keeping lowest cost
  std::sort(rawEdges.begin(), rawEdges.end(), [](const RawEdge& a, const RawEdge& b) {
    if (a.u != b.u) return a.u < b.u;
    if (a.v != b.v) return a.v < b.v;
    return a.cost < b.cost;
  });
  {
    size_t write = 0;
    for (size_t i = 0; i < rawEdges.size(); ++i) {
      if (write > 0 && rawEdges[write - 1].u == rawEdges[i].u && rawEdges[write - 1].v == rawEdges[i].v) {
        continue;
      }
      rawEdges[write++] = rawEdges[i];
    }
    rawEdges.resize(write);
  }
  std::printf("[osm2rch] Raw directed graph: %u nodes, %zu edges\n", rawN, rawEdges.size());

  // Build temporary CSR for iterative Tarjan SCC filtering
  std::vector<uint32_t> tmpHead(rawN + 1, 0);
  for (const auto& e : rawEdges) tmpHead[e.u + 1]++;
  for (uint32_t i = 0; i < rawN; ++i) tmpHead[i + 1] += tmpHead[i];

  std::vector<uint32_t> tmpTo(rawEdges.size());
  {
    std::vector<uint32_t> cur = tmpHead;
    for (const auto& e : rawEdges) {
      tmpTo[cur[e.u]++] = e.v;
    }
  }

  // Iterative Tarjan SCC
  std::vector<uint32_t> disc(rawN, 0), low(rawN, 0), sccId(rawN, UINT32_MAX);
  std::vector<uint8_t> onStack(rawN, 0);
  std::vector<uint32_t> tarjanStack;
  tarjanStack.reserve(rawN);
  std::vector<uint32_t> sccSizes;

  struct Frame {
    uint32_t u;
    uint32_t edgeIdx;
  };
  std::vector<Frame> callStack;
  callStack.reserve(65536);

  uint32_t timer = 0;
  for (uint32_t start = 0; start < rawN; ++start) {
    if (disc[start] != 0 || tmpHead[start] == tmpHead[start + 1]) continue;
    disc[start] = low[start] = ++timer;
    tarjanStack.push_back(start);
    onStack[start] = 1;
    callStack.push_back({start, tmpHead[start]});

    while (!callStack.empty()) {
      auto& f = callStack.back();
      uint32_t u = f.u;
      if (f.edgeIdx < tmpHead[u + 1]) {
        uint32_t v = tmpTo[f.edgeIdx++];
        if (disc[v] == 0) {
          disc[v] = low[v] = ++timer;
          tarjanStack.push_back(v);
          onStack[v] = 1;
          callStack.push_back({v, tmpHead[v]});
        } else if (onStack[v]) {
          if (disc[v] < low[u]) low[u] = disc[v];
        }
      } else {
        callStack.pop_back();
        if (!callStack.empty()) {
          uint32_t p = callStack.back().u;
          if (low[u] < low[p]) low[p] = low[u];
        }
        if (low[u] == disc[u]) {
          uint32_t cid = static_cast<uint32_t>(sccSizes.size());
          uint32_t sz = 0;
          while (true) {
            uint32_t w = tarjanStack.back();
            tarjanStack.pop_back();
            onStack[w] = 0;
            sccId[w] = cid;
            sz++;
            if (w == u) break;
          }
          sccSizes.push_back(sz);
        }
      }
    }
  }

  // Keep all SCCs with size >= MIN_SCC_SIZE
  std::vector<uint8_t> keepNode(rawN, 0);
  uint32_t keptComponents = 0;
  uint32_t keptNodeCount = 0;
  uint32_t largestScc = 0;
  for (uint32_t sz : sccSizes) {
    if (sz >= MIN_SCC_SIZE) keptComponents++;
    if (sz > largestScc) largestScc = sz;
  }
  for (uint32_t u = 0; u < rawN; ++u) {
    if (sccId[u] != UINT32_MAX && sccSizes[sccId[u]] >= MIN_SCC_SIZE) {
      keepNode[u] = 1;
      keptNodeCount++;
    }
  }
  std::printf("[osm2rch] SCC filter (>= %u nodes): kept %u components (largest=%u), %u / %u nodes\n",
              MIN_SCC_SIZE, keptComponents, largestScc, keptNodeCount, rawN);

  // Free Tarjan scratch
  tmpHead.clear(); tmpHead.shrink_to_fit();
  tmpTo.clear(); tmpTo.shrink_to_fit();
  disc.clear(); disc.shrink_to_fit();
  low.clear(); low.shrink_to_fit();
  sccId.clear(); sccId.shrink_to_fit();
  onStack.clear(); onStack.shrink_to_fit();

  // Remap kept nodes to compact [0..N1)
  std::vector<uint32_t> remap1(rawN, UINT32_MAX);
  std::vector<float> lat1(keptNodeCount), lon1(keptNodeCount);
  uint32_t n1 = 0;
  for (uint32_t u = 0; u < rawN; ++u) {
    if (keepNode[u]) {
      remap1[u] = n1;
      lat1[n1] = rawLat[u];
      lon1[n1] = rawLon[u];
      n1++;
    }
  }

  // Build mutable adjacency lists for Pass 4 (Bounded Degree-2 Chain Compression)
  std::vector<std::vector<DirEdge>> outAdj(n1);
  std::vector<std::vector<uint32_t>> inAdj(n1);
  for (const auto& e : rawEdges) {
    uint32_t u = remap1[e.u];
    uint32_t v = remap1[e.v];
    if (u == UINT32_MAX || v == UINT32_MAX || u == v) continue;
    outAdj[u].push_back({v, e.cost, e.roadClass, e.distM});
    inAdj[v].push_back(u);
  }
  rawEdges.clear();
  rawEdges.shrink_to_fit();

  auto hasOutEdge = [&](uint32_t u, uint32_t v) -> bool {
    for (const auto& e : outAdj[u]) {
      if (e.to == v) return true;
    }
    return false;
  };
  auto getOutEdge = [&](uint32_t u, uint32_t v) -> DirEdge* {
    for (auto& e : outAdj[u]) {
      if (e.to == v) return &e;
    }
    return nullptr;
  };
  auto removeOutEdge = [&](uint32_t u, uint32_t v) {
    auto& vec = outAdj[u];
    for (size_t i = 0; i < vec.size(); ++i) {
      if (vec[i].to == v) {
        vec[i] = vec.back();
        vec.pop_back();
        return;
      }
    }
  };
  auto removeInEdge = [&](uint32_t v, uint32_t u) {
    auto& vec = inAdj[v];
    for (size_t i = 0; i < vec.size(); ++i) {
      if (vec[i] == u) {
        vec[i] = vec.back();
        vec.pop_back();
        return;
      }
    }
  };

  std::vector<uint8_t> active(n1, 1);
  uint32_t contracted = 0;

  for (int pass = 0; pass < 3; ++pass) {
    uint32_t passContracted = 0;
    for (uint32_t v = 0; v < n1; ++v) {
      if (!active[v]) continue;

      // Case A: One-way degree-2 interior node (u -> v -> w)
      if (inAdj[v].size() == 1 && outAdj[v].size() == 1) {
        uint32_t u = inAdj[v][0];
        const DirEdge e2 = outAdj[v][0];
        uint32_t w = e2.to;
        if (u == w || u == v || w == v || !active[u] || !active[w]) continue;
        const DirEdge* e1Ptr = getOutEdge(u, v);
        if (!e1Ptr) continue;
        const DirEdge e1 = *e1Ptr;
        if ((e1.roadClass & FLAG_FERRY) || (e2.roadClass & FLAG_FERRY)) continue;
        uint32_t newCost = uint32_t(e1.cost) + uint32_t(e2.cost);
        float newDist = e1.distM + e2.distM;
        if (newCost > MAX_CHAIN_COST_DS || newDist > MAX_CHAIN_DIST_M) continue;
        if (hasOutEdge(u, w)) continue; // Avoid collapsing triangles / parallel ambiguity

        removeOutEdge(u, v);
        removeInEdge(w, v);
        outAdj[u].push_back({w, static_cast<uint16_t>(newCost), std::min(e1.roadClass, e2.roadClass), newDist});
        inAdj[w].push_back(u);
        outAdj[v].clear();
        inAdj[v].clear();
        active[v] = 0;
        passContracted++;
        continue;
      }

      // Case B: Bidirectional degree-2 interior node (u <-> v <-> w)
      if (inAdj[v].size() == 2 && outAdj[v].size() == 2) {
        uint32_t a = outAdj[v][0].to;
        uint32_t b = outAdj[v][1].to;
        if (a == b || a == v || b == v || !active[a] || !active[b]) continue;
        // Verify inAdj[v] is also {a, b}
        if (!((inAdj[v][0] == a && inAdj[v][1] == b) || (inAdj[v][0] == b && inAdj[v][1] == a))) {
          continue;
        }
        const DirEdge* e_av = getOutEdge(a, v);
        const DirEdge* e_bv = getOutEdge(b, v);
        const DirEdge e_va = outAdj[v][0];
        const DirEdge e_vb = outAdj[v][1];
        if (!e_av || !e_bv) continue;
        if ((e_av->roadClass & FLAG_FERRY) || (e_bv->roadClass & FLAG_FERRY) ||
            (e_va.roadClass & FLAG_FERRY) || (e_vb.roadClass & FLAG_FERRY)) {
          continue;
        }

        uint32_t cost_ab = uint32_t(e_av->cost) + uint32_t(e_vb.cost);
        float dist_ab = e_av->distM + e_vb.distM;
        uint32_t cost_ba = uint32_t(e_bv->cost) + uint32_t(e_va.cost);
        float dist_ba = e_bv->distM + e_va.distM;

        if (cost_ab > MAX_CHAIN_COST_DS || cost_ba > MAX_CHAIN_COST_DS ||
            dist_ab > MAX_CHAIN_DIST_M || dist_ba > MAX_CHAIN_DIST_M) {
          continue;
        }
        if (hasOutEdge(a, b) || hasOutEdge(b, a)) continue;

        uint8_t cls_ab = std::min(e_av->roadClass, e_vb.roadClass);
        uint8_t cls_ba = std::min(e_bv->roadClass, e_va.roadClass);

        removeOutEdge(a, v);
        removeOutEdge(b, v);
        removeInEdge(a, v);
        removeInEdge(b, v);

        outAdj[a].push_back({b, static_cast<uint16_t>(cost_ab), cls_ab, dist_ab});
        inAdj[b].push_back(a);
        outAdj[b].push_back({a, static_cast<uint16_t>(cost_ba), cls_ba, dist_ba});
        inAdj[a].push_back(b);

        outAdj[v].clear();
        inAdj[v].clear();
        active[v] = 0;
        passContracted++;
      }
    }
    contracted += passContracted;
    if (passContracted == 0) break;
  }

  // Pass 5: Spatial Grid Ordering + CSR Serialization
  std::vector<uint32_t> survivors;
  survivors.reserve(n1 - contracted);
  float minLon = std::numeric_limits<float>::infinity();
  float minLat = std::numeric_limits<float>::infinity();
  float maxLon = -std::numeric_limits<float>::infinity();
  float maxLat = -std::numeric_limits<float>::infinity();

  for (uint32_t u = 0; u < n1; ++u) {
    if (!active[u]) continue;
    survivors.push_back(u);
    if (lon1[u] < minLon) minLon = lon1[u];
    if (lon1[u] > maxLon) maxLon = lon1[u];
    if (lat1[u] < minLat) minLat = lat1[u];
    if (lat1[u] > maxLat) maxLat = lat1[u];
  }

  const uint32_t finalN = static_cast<uint32_t>(survivors.size());
  const float lonSpan = std::max(1e-5f, maxLon - minLon);
  const float latSpan = std::max(1e-5f, maxLat - minLat);

  auto computeCell = [&](uint32_t oldId) -> uint32_t {
    uint32_t col = static_cast<uint32_t>(std::clamp(
        int(((lon1[oldId] - minLon) / lonSpan) * float(GRID_COLS)), 0, int(GRID_COLS - 1)));
    uint32_t row = static_cast<uint32_t>(std::clamp(
        int(((lat1[oldId] - minLat) / latSpan) * float(GRID_ROWS)), 0, int(GRID_ROWS - 1)));
    return row * GRID_COLS + col;
  };

  // Sort surviving nodes by spatial grid cell for cache locality + O(1) cell lookup
  std::sort(survivors.begin(), survivors.end(), [&](uint32_t a, uint32_t b) {
    uint32_t ca = computeCell(a);
    uint32_t cb = computeCell(b);
    if (ca != cb) return ca < cb;
    if (lat1[a] != lat1[b]) return lat1[a] < lat1[b];
    return lon1[a] < lon1[b];
  });

  std::vector<uint32_t> finalRemap(n1, UINT32_MAX);
  std::vector<float> finalLat(finalN), finalLon(finalN);
  std::vector<uint32_t> cellOffsets(GRID_COLS * GRID_ROWS + 1, 0);

  for (uint32_t i = 0; i < finalN; ++i) {
    uint32_t oldId = survivors[i];
    finalRemap[oldId] = i;
    finalLat[i] = lat1[oldId];
    finalLon[i] = lon1[oldId];
    cellOffsets[computeCell(oldId) + 1]++;
  }
  for (size_t c = 0; c < GRID_COLS * GRID_ROWS; ++c) {
    cellOffsets[c + 1] += cellOffsets[c];
  }

  std::vector<uint32_t> headOffsets(finalN + 1, 0);
  uint64_t totalFinalEdges = 0;
  for (uint32_t i = 0; i < finalN; ++i) {
    uint32_t oldId = survivors[i];
    headOffsets[i] = static_cast<uint32_t>(totalFinalEdges);
    totalFinalEdges += outAdj[oldId].size();
  }
  headOffsets[finalN] = static_cast<uint32_t>(totalFinalEdges);

  const uint32_t finalM = static_cast<uint32_t>(totalFinalEdges);
  std::vector<uint32_t> edgeTarget(finalM);
  std::vector<uint16_t> edgeCost(finalM);
  std::vector<uint8_t> edgeClass(finalM);

  for (uint32_t i = 0; i < finalN; ++i) {
    uint32_t oldId = survivors[i];
    auto& edges = outAdj[oldId];
    // Sort outgoing edges by target node for better cache prefetching
    std::sort(edges.begin(), edges.end(), [&](const DirEdge& a, const DirEdge& b) {
      return finalRemap[a.to] < finalRemap[b.to];
    });
    uint32_t base = headOffsets[i];
    for (size_t k = 0; k < edges.size(); ++k) {
      edgeTarget[base + k] = finalRemap[edges[k].to];
      edgeCost[base + k] = edges[k].cost;
      edgeClass[base + k] = edges[k].roadClass;
    }
  }

  // Write RCH1 binary file
  std::ofstream out(outputPath, std::ios::binary | std::ios::trunc);
  if (!out) {
    std::perror("open output");
    return 1;
  }

  struct Header {
    uint32_t magic;
    uint32_t version;
    uint32_t flags;
    uint32_t nodeCount;
    uint32_t edgeCount;
    uint32_t costUnitScale;
    float bbox[4];
    uint32_t gridCols;
    uint32_t gridRows;
    uint32_t reserved[4];
  } hdr{};
  static_assert(sizeof(Header) == 64, "Header must be 64 bytes");

  hdr.magic = RCH_MAGIC;
  hdr.version = RCH_VERSION;
  hdr.flags = RCH_FLAGS;
  hdr.nodeCount = finalN;
  hdr.edgeCount = finalM;
  hdr.costUnitScale = COST_UNIT_SCALE;
  hdr.bbox[0] = minLon;
  hdr.bbox[1] = minLat;
  hdr.bbox[2] = maxLon;
  hdr.bbox[3] = maxLat;
  hdr.gridCols = GRID_COLS;
  hdr.gridRows = GRID_ROWS;

  auto writeAligned = [&](const void* ptr, size_t bytes) {
    out.write(reinterpret_cast<const char*>(ptr), static_cast<std::streamsize>(bytes));
    size_t pad = (4 - (bytes % 4)) % 4;
    if (pad > 0) {
      uint8_t zeros[4] = {0, 0, 0, 0};
      out.write(reinterpret_cast<const char*>(zeros), static_cast<std::streamsize>(pad));
    }
  };

  out.write(reinterpret_cast<const char*>(&hdr), sizeof(hdr));
  writeAligned(finalLat.data(), finalLat.size() * sizeof(float));
  writeAligned(finalLon.data(), finalLon.size() * sizeof(float));
  writeAligned(headOffsets.data(), headOffsets.size() * sizeof(uint32_t));
  writeAligned(edgeTarget.data(), edgeTarget.size() * sizeof(uint32_t));
  writeAligned(edgeCost.data(), edgeCost.size() * sizeof(uint16_t));
  writeAligned(edgeClass.data(), edgeClass.size() * sizeof(uint8_t));
  writeAligned(cellOffsets.data(), cellOffsets.size() * sizeof(uint32_t));
  out.close();

  struct stat outStat {};
  ::stat(outputPath, &outStat);
  auto tEnd = std::chrono::steady_clock::now();

  std::printf("[osm2rch] Degree-2 contracted: %u nodes (%.1f%% reduction)\n",
              contracted, 100.0 * double(contracted) / double(n1));
  std::printf("[osm2rch] Final RCH1 graph: %u nodes, %u directed edges\n", finalN, finalM);
  std::printf("[osm2rch] BBox: lon [%.4f, %.4f], lat [%.4f, %.4f]\n", minLon, maxLon, minLat, maxLat);
  std::printf("[osm2rch] Output: %s (%.2f MB) in %.2fs total\n",
              outputPath, double(outStat.st_size) / (1024.0 * 1024.0),
              std::chrono::duration<double>(tEnd - tStart).count());
  return 0;
}
