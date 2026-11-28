export {
  RCH_MAGIC,
  RCH_VERSION,
  parseRchGraph,
  snapToNearestNode,
  type RoadGraph,
  type SnapResult,
} from "./format.ts";

export {
  ReachSolver,
  type SourceSeed,
  type ReachQueryOptions,
  type ReachResult,
} from "./solver.ts";

export {
  buildIsochroneContours,
  type IsochroneOptions,
  type IsochroneFeature,
  type IsochroneCollection,
} from "./contour.ts";

export {
  TRAFFIC_PROFILES,
  HistoricalTrafficModel,
  type TrafficProfileId,
  type TrafficProfileMeta,
} from "./traffic.ts";

export {
  TRAVEL_MODES,
  MultimodalCostModel,
  type TravelModeId,
  type TravelModeMeta,
  type ModeCostBundle,
} from "./modes.ts";

export {
  DISRUPTION_PRESETS,
  disruptionZonesToGeojson,
  buildBlockedMask,
  computeDisruptionAccessLoss,
  type DisruptionZone,
  type DisruptionPreset,
  type BlockedMaskResult,
  type DisruptionAccessLoss,
} from "./disruptions.ts";

export {
  RPOP_MAGIC,
  RPOP_VERSION,
  FACILITY_LAYERS,
  parsePopulationBin,
  computeBaselineAccess,
  evaluateCandidateSite,
  findOptimalSites,
  type FacilityLayerId,
  type FacilityPoint,
  type FacilitiesDataset,
  type LayerConfig,
  type UnderservedHotspot,
  type BaselineStats,
  type BaselineResult,
  type CandidateImpact,
  type RankedSite,
  type OptimizationResult,
} from "./optimizer.ts";
