export type IzgaraMethod = 'yontem1' | 'yontem2' | 'yontem3';

export type ViewMode = 'map' | 'relief2d' | 'iso3d' | 'vox4d' | 'layers12';

export type VoxlerLayerId =
  | 'Axes'
  | 'BoundingBox'
  | 'Contours'
  | 'FaceRender'
  | 'HeightField'
  | 'Isosurface'
  | 'ObliqueImage'
  | 'OrthoImage'
  | 'ScatterPlot'
  | 'StreamLines'
  | 'VectorPlot'
  | 'VolRender';

export type VolumeFilterId =
  | 'Nothing'
  | 'Çekirdek İzolasyonu (İzole 4D)'
  | 'Boşluk İzolasyonu (Void Core)'
  | 'Yoğun Yapı / Metal İzolasyonu'
  | 'Metal Filtresi (Sadece Metaller)'
  | 'Tünel / Koridor Hattı (Ridge)'
  | 'Yapısal Kenar (Tilt Türevi)'
  | 'Analitik Sinyal 3D'
  | 'Derinlik Telafisi (AGC)'
  | 'Average (rectangular)'
  | 'Average (spherical)'
  | 'Bounding'
  | 'Brightness & Contrast'
  | 'Central Moment'
  | 'Coefficient of Variation'
  | 'Distance'
  | 'Distance (inverse)'
  | "Distance 'Inf Norm'"
  | 'Gamma Correction'
  | 'Gauss'
  | 'Histogram Equalization'
  | 'Interquartile Range'
  | 'Laplacian Edge Detect'
  | 'Maximum (dilation)'
  | 'Mean Removal'
  | 'Median'
  | 'Median Difference'
  | 'Minimum (erosion)'
  | 'Prewitt'
  | 'Quartile (lower)'
  | 'Quartile (upper)'
  | 'Range'
  | 'Rank'
  | 'Sobel Max'
  | 'Sobel Norm'
  | 'Standard Deviation'
  | 'Threshold Averaging'
  | 'Threshold Crossing'
  | 'Unsharp Mask'
  | 'Zero Crossing';

export type VoxlerPaletteId =
  | ColorRampId
  | 'gold'
  | 'crimson'
  | 'emerald'
  | 'ice'
  | 'violet';

export type AnalysisLayer = 'anomaly' | 'terrain';

export type ColorRampId =
  | 'surfer'
  | 'surfer2'
  | 'ak1'
  | 'ak2'
  | 'ak3'
  | 'ak4'
  | 'ak5'
  | 'ak6'
  | 'ak7'
  | 'ak8'
  | 'ak9'
  | 'ak10'
  | 'topo'
  | 'thermal'
  | 'relief';

export type AnomalyCategory =
  | 'tunel'
  | 'tunel_kapagi'
  | 'lahit'
  | 'mezar'
  | 'kup'
  | 'duvar_yapi'
  | 'yogun_kutle';

export interface DetectedAnomaly {
  id: string;
  index: number;
  category: AnomalyCategory;
  title: string;
  polarity: 'void' | 'dense';
  isMetalMagnetic?: boolean;
  x: number;
  y: number;
  u: number; // 0..1 normalized X (West -> East)
  v: number; // 0..1 normalized Y (South -> North)
  radiusU: number;
  radiusV: number;
  widthM: number;
  lengthM: number;
  areaM2: number;
  azimuthDeg: number;
  depthM: number;
  depthMinM: number;
  depthMaxM: number;
  surfaceElevM: number | null;
  peakValue: number;
  contrastSigma: number;
  confidencePct: number;
  shortDesc: string;
  detailedComment: string;
}

export interface DepthProfilePoint {
  distanceM: number;
  u: number;
  v: number;
  surfaceZ: number;
  anomalyZ: number;
  estimatedDepthM: number;
}

export interface SamplePoint {
  x: number; // longitude or local X
  y: number; // latitude or local Y
  z: number; // elevation or sensor value
}

export interface GridBounds {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
  displayMinZ: number;
  displayMaxZ: number;
  meanZ: number;
  stdZ: number;
  isGeographic: boolean;
  unit: string;
  analysisEdgeMargin?: number;
}

export interface ContourLine {
  level: number;
  segments: Array<[number, number, number, number]>; // normalized [x1, y1, x2, y2] in 0..1 grid space
}

export interface ProcessedGrid {
  id: string;
  label: string;
  cols: number;
  rows: number;
  values: Float32Array; // length = rows * cols, row-major (bottom to top: row 0 = minY)
  bounds: GridBounds;
  contours: ContourLine[];
}

export interface MapLayerPiece {
  id: string;
  label: string;
  grid: ProcessedGrid;
  visible: boolean;
  opacity: number;
  colorRamp: ColorRampId;
  analysisLayer: 'anomaly' | 'terrain';
}

export interface VolumetricDeviceData {
  nx: number;
  ny: number;
  nz: number;
  maxDepthM: number;
  values: Float32Array;
  unitLabel?: string;
}

export interface SurferBackgroundSuite {
  rawPoints: SamplePoint[];
  sourceName: string;
  sourceType: 'galilo' | 'file' | 'kml';
  elevationSource?: string;
  deviceKind?: 'matrix' | 'gpr_2d' | 'gpr_3d' | 'sensor_3d' | 'surface';
  volumetricData?: VolumetricDeviceData;
  anomalyGrid: ProcessedGrid; // Primary Surfer Dual anomaly (MOD1 F1)
  terrainGrid: ProcessedGrid; // Absolute Kriged surface / DEM elevation
  formats: ProcessedGrid[]; // All 6 silent Surfer Dual grids (MOD1 F1-F3, MOD2 F1-F3)
  processingTimeMs: number;
}

export interface GaliloParams {
  coordinateInput: string;
  areaM2: number;
  gridIntervalM: number;
  method: IzgaraMethod;
  hideCoordinates: boolean;
  swapCoords: boolean;
  zoom?: number;
  mod?: number;
  datFormat?: 'wgs84' | 'utm' | 'both';
}

export interface SurferDisplayOptions {
  removeAxes: boolean;
  show3D: boolean;
  showContours: boolean;
  colorRamp: ColorRampId;
  overlayOpacity: number;
  exaggeration3D: number;
  analysisLayer: AnalysisLayer;
}

export type AiTourCameraAction = 'overview' | 'zoom_in' | 'orbit_inspect' | 'zoom_out';

export interface AiTourStep {
  anomalyId: string | null;
  cameraAction: AiTourCameraAction;
  targetDepthM: number | null;
  recommendedFilter?: VolumeFilterId | null;
  headline: string;
  narration: string;
  audioBase64: string;
  mimeType: string;
}

export interface AiGuidedCommentaryResponse {
  title: string;
  voiceName: string;
  ttsFallback?: boolean;
  engineSource?: 'gemini' | 'local';
  steps: AiTourStep[];
}

export interface CustomMapMarker {
  id: string;
  lat: number;
  lon: number;
}

export interface MarkerSubsurfaceAssessment {
  markerId: string;
  index: number;
  lat: number;
  lon: number;
  hasCoverage: boolean;
  layerLabel: string | null;
  sourceName: string | null;
  anomalyId: string | null;
  anomalyTitle: string;
  depthM: number | null;
  depthMinM: number | null;
  depthMaxM: number | null;
  confidencePct: number;
  contrastSigma: number | null;
  comment: string;
}

