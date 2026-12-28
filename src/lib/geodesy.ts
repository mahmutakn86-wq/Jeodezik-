export type GridMode = 'square' | 'rect';

export interface GridConfig {
  name: string;
  prefix: string;
  centerLat: number;
  centerLng: number;
  centerZ: number;
  mode: GridMode;
  areaM2: number;
  widthM: number;
  heightM: number;
  stepX: number;
  stepY: number;
  azimuthDeg: number;
}

export interface GridPoint {
  pid: string;
  row: number;
  col: number;
  localX: number;
  localY: number;
  eastM: number;
  northM: number;
  lat: number;
  lng: number;
  utmZone: string;
  easting: number;
  northing: number;
  z: number;
}

export type CornerCoord = [eastM: number, northM: number, lat: number, lng: number];
export type LineSegment = [CornerCoord, CornerCoord];

export interface SurveyGrid {
  config: GridConfig;
  widthM: number;
  heightM: number;
  actualAreaM2: number;
  cols: number;
  rows: number;
  points: GridPoint[];
  corners: CornerCoord[];
  parallelLines: LineSegment[];
  crosshair: LineSegment[];
  zSource: string;
  zMin: number;
  zMax: number;
  createdAt: string;
}

export const DEFAULT_CONFIG: GridConfig = {
  name: 'AKINCI-SURVEY-3000M2',
  prefix: 'P',
  centerLat: 39.92077,
  centerLng: 32.85411,
  centerZ: 0.0,
  mode: 'square',
  areaM2: 3000,
  widthM: 60,
  heightM: 50,
  stepX: 1.0,
  stepY: 1.0,
  azimuthDeg: -0.094,
};

export const MAX_GRID_POINTS = 25000;

const WGS84_A = 6378137.0;
const WGS84_F = 1.0 / 298.257223563;
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
const WGS84_EP2 = WGS84_E2 / (1.0 - WGS84_E2);
const UTM_K0 = 0.9996;
const DEG_TO_RAD = Math.PI / 180.0;

function formatTimestamp(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function metersPerDegree(latDeg: number): [number, number] {
  const phi = latDeg * DEG_TO_RAD;
  const sinP = Math.sin(phi);
  const denom = Math.sqrt(1.0 - WGS84_E2 * sinP * sinP);
  const mRadius = (WGS84_A * (1.0 - WGS84_E2)) / Math.pow(denom, 3);
  const nRadius = WGS84_A / denom;
  const mPerLat = DEG_TO_RAD * mRadius;
  const mPerLng = DEG_TO_RAD * nRadius * Math.cos(phi);
  return [mPerLat, Math.max(mPerLng, 1e-6)];
}

export function localOffsetToLatLng(
  centerLat: number,
  centerLng: number,
  eastM: number,
  northM: number
): [number, number] {
  const [mPerLat, mPerLng] = metersPerDegree(centerLat);
  return [centerLat + northM / mPerLat, centerLng + eastM / mPerLng];
}

export function latLngToUtm(latDeg: number, lngDeg: number): [string, number, number] {
  const rawZone = Math.floor((lngDeg + 180.0) / 6.0) + 1;
  const zoneNum = Math.max(1, Math.min(60, rawZone));
  const hemisphere = latDeg >= 0 ? 'N' : 'S';

  const latRad = latDeg * DEG_TO_RAD;
  const lngRad = lngDeg * DEG_TO_RAD;
  const lon0Rad = ((zoneNum - 1) * 6 - 180 + 3) * DEG_TO_RAD;

  const sinLat = Math.sin(latRad);
  const cosLat = Math.cos(latRad);
  const tanLat = Math.tan(latRad);

  const n = WGS84_A / Math.sqrt(1.0 - WGS84_E2 * sinLat * sinLat);
  const t = tanLat * tanLat;
  const c = WGS84_EP2 * cosLat * cosLat;
  const a = cosLat * (lngRad - lon0Rad);

  const e4 = WGS84_E2 * WGS84_E2;
  const e6 = e4 * WGS84_E2;
  const m =
    WGS84_A *
    ((1.0 - WGS84_E2 / 4.0 - (3.0 * e4) / 64.0 - (5.0 * e6) / 256.0) * latRad -
      ((3.0 * WGS84_E2) / 8.0 + (3.0 * e4) / 32.0 + (45.0 * e6) / 1024.0) * Math.sin(2.0 * latRad) +
      ((15.0 * e4) / 256.0 + (45.0 * e6) / 1024.0) * Math.sin(4.0 * latRad) -
      ((35.0 * e6) / 3072.0) * Math.sin(6.0 * latRad));

  const easting =
    UTM_K0 *
      n *
      (a +
        ((1.0 - t + c) * Math.pow(a, 3)) / 6.0 +
        ((5.0 - 18.0 * t + t * t + 72.0 * c - 58.0 * WGS84_EP2) * Math.pow(a, 5)) / 120.0) +
    500000.0;

  let northing =
    UTM_K0 *
    (m +
      n *
        tanLat *
        ((a * a) / 2.0 +
          ((5.0 - t + 9.0 * c + 4.0 * c * c) * Math.pow(a, 4)) / 24.0 +
          ((61.0 - 58.0 * t + t * t + 600.0 * c - 330.0 * WGS84_EP2) * Math.pow(a, 6)) / 720.0));

  if (latDeg < 0) {
    northing += 10000000.0;
  }

  return [`${zoneNum}${hemisphere}`, easting, northing];
}

export function computeUtmConvergenceDeg(latDeg: number, lngDeg: number): number {
  const rawZone = Math.floor((lngDeg + 180.0) / 6.0) + 1;
  const zoneNum = Math.max(1, Math.min(60, rawZone));
  const centralMeridian = (zoneNum - 1) * 6 - 180 + 3;
  const deltaLonRad = (lngDeg - centralMeridian) * DEG_TO_RAD;
  const latRad = latDeg * DEG_TO_RAD;
  const gammaRad = Math.atan(Math.tan(deltaLonRad) * Math.sin(latRad));
  return roundTo(gammaRad / DEG_TO_RAD, 3);
}

export function rotateXY(x: number, y: number, azimuthDeg: number): [number, number] {
  const theta = azimuthDeg * DEG_TO_RAD;
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);
  return [x * cosT + y * sinT, -x * sinT + y * cosT];
}

export function computeZBounds(points: GridPoint[]): { zMin: number; zMax: number } {
  if (points.length === 0) return { zMin: 0, zMax: 0 };
  let zMin = points[0].z;
  let zMax = points[0].z;
  for (let i = 1; i < points.length; i++) {
    const z = points[i].z;
    if (z < zMin) zMin = z;
    if (z > zMax) zMax = z;
  }
  return { zMin, zMax };
}

export function validateConfig(cfg: GridConfig): {
  widthM: number;
  heightM: number;
  stepX: number;
  stepY: number;
  cols: number;
  rows: number;
} {
  if (!Number.isFinite(cfg.centerLat) || cfg.centerLat < -85.0 || cfg.centerLat > 85.0) {
    throw new Error('Enlem -85° ile +85° arasında olmalıdır.');
  }
  if (!Number.isFinite(cfg.centerLng) || cfg.centerLng < -180.0 || cfg.centerLng > 180.0) {
    throw new Error('Boylam -180° ile +180° arasında olmalıdır.');
  }
  if (!Number.isFinite(cfg.centerZ)) {
    throw new Error('Başlangıç kotu (Z) geçerli bir sayı olmalıdır.');
  }
  if (!Number.isFinite(cfg.azimuthDeg)) {
    throw new Error('Azimut açısı geçerli bir sayı olmalıdır.');
  }

  const stepX = Math.max(0.1, Number(cfg.stepX));
  const stepY = Math.max(0.1, Number(cfg.stepY));
  if (!Number.isFinite(stepX) || !Number.isFinite(stepY)) {
    throw new Error('Adım aralıkları geçerli pozitif sayılar olmalıdır.');
  }

  let widthM: number;
  let heightM: number;
  if (cfg.mode === 'square') {
    const area = Math.max(1.0, Number(cfg.areaM2));
    if (!Number.isFinite(area)) {
      throw new Error('Kare alan (m²) geçerli bir sayı olmalıdır.');
    }
    const side = Math.sqrt(area);
    widthM = side;
    heightM = side;
  } else {
    widthM = Math.max(0.5, Number(cfg.widthM));
    heightM = Math.max(0.5, Number(cfg.heightM));
    if (!Number.isFinite(widthM) || !Number.isFinite(heightM)) {
      throw new Error('Genişlik ve uzunluk geçerli pozitif sayılar olmalıdır.');
    }
  }

  const cols = Math.floor(widthM / stepX + 1e-9) + 1;
  const rows = Math.floor(heightM / stepY + 1e-9) + 1;
  if (cols * rows > MAX_GRID_POINTS) {
    throw new Error(
      `Oluşacak nokta sayısı (${(cols * rows).toLocaleString('tr-TR')}) çok yüksek. Lütfen alanı küçültün veya adım aralığını artırın (maks. ${MAX_GRID_POINTS.toLocaleString('tr-TR')} nokta).`
    );
  }

  return { widthM, heightM, stepX, stepY, cols, rows };
}

export function buildSurveyGrid(cfg: GridConfig): SurveyGrid {
  const { widthM, heightM, stepX, stepY, cols, rows } = validateConfig(cfg);
  const normalizedCfg: GridConfig = {
    ...cfg,
    name: cfg.name.trim() || 'AKINCI-SURVEY',
    prefix: cfg.prefix.trim() || 'P',
    stepX,
    stepY,
  };

  const spanX = (cols - 1) * stepX;
  const spanY = (rows - 1) * stepY;
  const halfX = spanX / 2.0;
  const halfY = spanY / 2.0;
  const padW = widthM / 2.0;
  const padH = heightM / 2.0;

  const padLen = rows * cols >= 1000 ? 4 : 3;
  const points: GridPoint[] = new Array(rows * cols);
  let idx = 0;

  for (let r = 0; r < rows; r++) {
    const ly = -halfY + r * stepY;
    for (let c = 0; c < cols; c++) {
      const lx = -halfX + c * stepX;
      const [eastM, northM] = rotateXY(lx, ly, normalizedCfg.azimuthDeg);
      const [lat, lng] = localOffsetToLatLng(
        normalizedCfg.centerLat,
        normalizedCfg.centerLng,
        eastM,
        northM
      );
      const [utmZone, easting, northing] = latLngToUtm(lat, lng);
      const idNum = String(idx + 1).padStart(padLen, '0');
      points[idx] = {
        pid: `${normalizedCfg.prefix}-${idNum}`,
        row: r + 1,
        col: c + 1,
        localX: roundTo(lx, 4),
        localY: roundTo(ly, 4),
        eastM: roundTo(eastM, 4),
        northM: roundTo(northM, 4),
        lat,
        lng,
        utmZone,
        easting,
        northing,
        z: normalizedCfg.centerZ,
      };
      idx++;
    }
  }

  const toCorner = (lx: number, ly: number): CornerCoord => {
    const [em, nm] = rotateXY(lx, ly, normalizedCfg.azimuthDeg);
    const [la, lo] = localOffsetToLatLng(normalizedCfg.centerLat, normalizedCfg.centerLng, em, nm);
    return [em, nm, la, lo];
  };

  const corners: CornerCoord[] = [
    toCorner(-padW, -padH),
    toCorner(padW, -padH),
    toCorner(padW, padH),
    toCorner(-padW, padH),
  ];

  const parallelLines: LineSegment[] = [];
  for (let c = 0; c < cols; c++) {
    const lx = -halfX + c * stepX;
    parallelLines.push([toCorner(lx, -halfY), toCorner(lx, halfY)]);
  }

  const crosshair: LineSegment[] = [
    [toCorner(-padW, 0.0), toCorner(padW, 0.0)],
    [toCorner(0.0, -padH), toCorner(0.0, padH)],
  ];

  const { zMin, zMax } = computeZBounds(points);

  return {
    config: normalizedCfg,
    widthM,
    heightM,
    actualAreaM2: widthM * heightM,
    cols,
    rows,
    points,
    corners,
    parallelLines,
    crosshair,
    zSource: 'Manuel Başlangıç Kotu',
    zMin,
    zMax,
    createdAt: formatTimestamp(new Date()),
  };
}

export function elevationColor(z: number, zMin: number, zMax: number): string {
  const span = zMax - zMin;
  if (span <= 1e-6) return '#22d3ee';
  const t = Math.max(0.0, Math.min(1.0, (z - zMin) / span));
  const stops: Array<[number, [number, number, number]]> = [
    [0.0, [37, 99, 235]],
    [0.25, [6, 182, 212]],
    [0.5, [16, 185, 129]],
    [0.75, [245, 158, 11]],
    [1.0, [239, 68, 68]],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, c0] = stops[i];
    const [t1, c1] = stops[i + 1];
    if (t >= t0 && t <= t1) {
      const f = (t - t0) / (t1 - t0);
      const r = Math.round(c0[0] + (c1[0] - c0[0]) * f);
      const g = Math.round(c0[1] + (c1[1] - c0[1]) * f);
      const b = Math.round(c0[2] + (c1[2] - c0[2]) * f);
      return `rgb(${r},${g},${b})`;
    }
  }
  return 'rgb(239,68,68)';
}

export function safeFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || 'AKINCI_SURVEY';
}
