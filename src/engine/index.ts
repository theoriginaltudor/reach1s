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

export {
  SchoolReachEngine,
  filterSchools,
  type SchoolTravelMode,
  type SchoolTypeFilter,
  type SchoolRankMetric,
  type SchoolTierFilter,
  type SchoolRecord,
  type SchoolsDataset,
  type SchoolFilterOptions,
  type ReachableSchool,
  type SchoolZonesResult,
  type HomeSchoolsResult,
} from "./schools.ts";

export {
  RGRN_MAGIC,
  parseGreenBin,
  LivabilityEngine,
  type GreenProximityData,
  type HomeTypeFilter,
  type HomeSortBy,
  type NeighborhoodSnapshot,
  type MunicipalityIncomeProps,
  type IncomeDataset,
  type AvoidCategory,
  type AvoidArea,
  type AvoidAreasDataset,
  type HouseRecord,
  type HousesDataset,
  type LivabilityQuery,
  type ScoredHouse,
  type LivabilityResult,
} from "./livability.ts";

export {
  RTRN_MAGIC,
  parseTransitBin,
  TransitEngine,
  type CommuteMode,
  type TransitReliabilityTier,
  type TransitGraph,
  type TransitSpreadResult,
} from "./transit.ts";
