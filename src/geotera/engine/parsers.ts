import { IzgaraMethod, SamplePoint, ProcessedGrid } from '../types/geo';

export function parseCoordinateString(coordStr: string): { lat: number; lon: number } {
  const cleaned = String(coordStr || '').trim();
  if (!cleaned) {
    throw new Error('Koordinat alanı boş bırakılamaz.');
  }

  // Handle DMS like 37°37'35.8"N, 37°59'00.0"E
  const dmsRegex = /(\d+)[°\s]+(\d+)?['\s]*(\d+(?:[.,]\d+)?)?["\s]*([NSns])?[\s,;]+(\d+)[°\s]+(\d+)?['\s]*(\d+(?:[.,]\d+)?)?["\s]*([EWew])?/;
  if (cleaned.includes('°') || cleaned.includes("'") || cleaned.includes('"')) {
    const m = cleaned.match(dmsRegex);
    if (m && m[1] && m[5]) {
      const latDeg = parseFloat(m[1]) + (parseFloat(m[2] || '0') / 60) + (parseFloat((m[3] || '0').replace(',', '.')) / 3600);
      const lonDeg = parseFloat(m[5]) + (parseFloat(m[6] || '0') / 60) + (parseFloat((m[7] || '0').replace(',', '.')) / 3600);
      const lat = m[4]?.toUpperCase() === 'S' ? -Math.abs(latDeg) : Math.abs(latDeg);
      const lon = m[8]?.toUpperCase() === 'W' ? -Math.abs(lonDeg) : Math.abs(lonDeg);
      if (lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
        return { lat, lon };
      }
    }
  }

  // Standard decimal degrees: support comma-separated pairs like "37.626627,37.983345"
  const withoutLetters = cleaned.replace(/[NSEW°'"]/gi, ' ');
  const tokens = withoutLetters.match(/[-+]?\d+(?:[.,]\d+)?/g);
  if (!tokens || tokens.length < 2) {
    throw new Error('Geçerli Enlem, Boylam çifti girin (ör. 37.626627, 37.983345).');
  }

  let lat = parseFloat(tokens[0].replace(',', '.'));
  let lon = parseFloat(tokens[1].replace(',', '.'));

  if (/S/i.test(cleaned)) lat = -Math.abs(lat);
  if (/W/i.test(cleaned)) lon = -Math.abs(lon);

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    throw new Error('Koordinat değerleri sayısal olmalıdır.');
  }
  if (lat < -90 || lat > 90) {
    throw new Error('Enlem -90 ile +90 arasında olmalıdır.');
  }
  if (lon < -180 || lon > 180) {
    throw new Error('Boylam -180 ile +180 arasında olmalıdır.');
  }

  return { lat, lon };
}

export function metersToDegrees(meters: number, lat: number): { latDeg: number; lonDeg: number } {
  const latDeg = meters / 111320.0;
  const cosLat = Math.max(0.01, Math.cos((lat * Math.PI) / 180));
  const lonDeg = meters / (111320.0 * cosLat);
  return { latDeg, lonDeg };
}

export interface WorldGridConfig {
  targetBounds: { minX: number; maxX: number; minY: number; maxY: number };
  cellLatDeg: number;
  cellLonDeg: number;
  padCells: number;
  cosZone: number;
}

export interface GaliloWorldTierPlan {
  sampleCoords: Array<{ lat: number; lon: number }>;
  worldConfig: WorldGridConfig;
}

function getWorldZoneMetrics(refLat: number) {
  // Snap reference latitude to 0.1° (~11.1 km) zones so shifting scan center
  // keeps identical world degree steps across overlapping areas.
  const zoneLat = Math.round(refLat * 10) / 10;
  const cosZone = Math.max(0.05, Math.cos((zoneLat * Math.PI) / 180));
  return { zoneLat, cosZone };
}

function getTierResolution(areaM2: number, gridIntervalM: number): {
  sampleMeters: number;
  cellMeters: number;
  padCells: number;
} {
  const safeInterval = Math.max(0.5, gridIntervalM);
  const sideM = Math.sqrt(Math.max(100, areaM2));

  if (areaM2 <= 4500) {
    const cellMeters = 0.75;
    const padCells = 24;
    const minSampleForBudget = (sideM + 2 * (padCells * cellMeters + 8)) / 21;
    return {
      sampleMeters: Math.max(4.6, Math.min(5.5, Math.max(safeInterval * 2.4, minSampleForBudget))),
      cellMeters,
      padCells,
    };
  }
  if (areaM2 <= 12000) {
    return {
      sampleMeters: 7.2,
      cellMeters: 1.1,
      padCells: 24,
    };
  }
  return {
    sampleMeters: Math.max(13.5, Math.ceil(sideM / 18)),
    cellMeters: Math.max(2.2, sideM / 100),
    padCells: 20,
  };
}

export function buildGaliloTierPlan(
  centerLat: number,
  centerLon: number,
  areaM2: number,
  gridIntervalM: number,
  _method: IzgaraMethod
): GaliloWorldTierPlan {
  const safeArea = Math.max(100, Math.min(2_500_000, areaM2));
  const halfSideM = Math.sqrt(safeArea) / 2;
  const { cosZone } = getWorldZoneMetrics(centerLat);

  const halfLat = halfSideM / 111320.0;
  const halfLon = halfSideM / (111320.0 * cosZone);

  const targetBounds = {
    minX: centerLon - halfLon,
    maxX: centerLon + halfLon,
    minY: centerLat - halfLat,
    maxY: centerLat + halfLat,
  };

  const { sampleMeters, cellMeters, padCells } = getTierResolution(safeArea, gridIntervalM);
  const sampleLatDeg = sampleMeters / 111320.0;
  const sampleLonDeg = sampleMeters / (111320.0 * cosZone);
  const cellLatDeg = cellMeters / 111320.0;
  const cellLonDeg = cellMeters / (111320.0 * cosZone);

  const filterPadLat = padCells * cellLatDeg;
  const filterPadLon = padCells * cellLonDeg;
  const extraSampleLat = sampleLatDeg * 2.0;
  const extraSampleLon = sampleLonDeg * 2.0;

  const rStart = Math.floor((targetBounds.minY - filterPadLat - extraSampleLat) / sampleLatDeg);
  const rEnd = Math.ceil((targetBounds.maxY + filterPadLat + extraSampleLat) / sampleLatDeg);
  const cStart = Math.floor((targetBounds.minX - filterPadLon - extraSampleLon) / sampleLonDeg);
  const cEnd = Math.ceil((targetBounds.maxX + filterPadLon + extraSampleLon) / sampleLonDeg);

  const sampleCoords: Array<{ lat: number; lon: number }> = [];
  for (let r = rStart; r <= rEnd; r++) {
    const lat = Number((r * sampleLatDeg).toFixed(6));
    for (let c = cStart; c <= cEnd; c++) {
      const lon = Number((c * sampleLonDeg).toFixed(6));
      sampleCoords.push({ lat, lon });
    }
  }

  return {
    sampleCoords,
    worldConfig: {
      targetBounds,
      cellLatDeg,
      cellLonDeg,
      padCells,
      cosZone,
    },
  };
}

export function buildGaliloGridCoordinates(
  centerLat: number,
  centerLon: number,
  areaM2: number,
  gridIntervalM: number,
  method: IzgaraMethod
): Array<{ lat: number; lon: number }> {
  return buildGaliloTierPlan(centerLat, centerLon, areaM2, gridIntervalM, method).sampleCoords;
}

export interface GaliloMultiScalePlan {
  corePlan: GaliloWorldTierPlan;
  outerPlan: GaliloWorldTierPlan | null;
  coreAreaM2: number;
  isMultiScale: boolean;
}

export function buildGaliloMultiScaleCoordinates(
  centerLat: number,
  centerLon: number,
  areaM2: number,
  gridIntervalM: number,
  method: IzgaraMethod,
  refAreaM2 = 3000
): GaliloMultiScalePlan {
  const safeArea = Math.max(100, Math.min(2_500_000, areaM2));
  const safeRef = Math.max(100, refAreaM2);

  if (safeArea <= safeRef * 1.05) {
    return {
      corePlan: buildGaliloTierPlan(centerLat, centerLon, safeArea, gridIntervalM, method),
      outerPlan: null,
      coreAreaM2: safeArea,
      isMultiScale: false,
    };
  }

  return {
    corePlan: buildGaliloTierPlan(centerLat, centerLon, safeRef, gridIntervalM, method),
    outerPlan: buildGaliloTierPlan(centerLat, centerLon, safeArea, gridIntervalM, method),
    coreAreaM2: safeRef,
    isMultiScale: true,
  };
}

export type ParsedDeviceKind = 'matrix' | 'gpr_2d' | 'gpr_3d' | 'sensor_3d' | 'surface';

export interface VolumetricSample {
  x: number;
  y: number;
  depthM: number;
  value: number;
}

export interface ParsedDeviceResult {
  points: SamplePoint[];
  isGeographic: boolean;
  isFerganiV3: boolean;
  deviceKind: ParsedDeviceKind;
  sensorMode: 'terrain' | 'geophysical';
  unitLabel?: string;
  pregridded?: {
    cols: number;
    rows: number;
    values: Float32Array;
  };
  volumetricSamples?: VolumetricSample[];
}

function splitDelimitedTokens(line: string): string[] {
  if (line.includes(';')) {
    return line.split(';').map((s) => s.trim()).filter(Boolean);
  }
  if (line.includes('\t')) {
    return line.split('\t').map((s) => s.trim()).filter(Boolean);
  }
  if (line.includes(',')) {
    return line.split(',').map((s) => s.trim()).filter(Boolean);
  }
  return line.split(/\s+/).filter(Boolean);
}

function parseLocaleFloat(raw: string): number {
  const cleaned = raw.trim().replace(/^["']|["']$/g, '');
  if (!cleaned) return NaN;
  // Handle European decimal comma when no dot is present
  const normalized = !cleaned.includes('.') && /^-?\d+,\d+$/.test(cleaned)
    ? cleaned.replace(',', '.')
    : cleaned;
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(normalized)) {
    return NaN;
  }
  const n = Number(normalized);
  return Number.isFinite(n) ? n : NaN;
}

function medianOf(arr: number[]): number {
  if (arr.length === 0) return 0;
  const sorted = [...arr].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length * 0.5)] ?? 0;
}

function classifyCoordinateSpace(
  xs: number[],
  ys: number[],
  hasExplicitGeoHeader: boolean,
  hasExplicitMetricHeader: boolean
): { isGeoWgs84: boolean; isUtm: boolean } {
  if (xs.length === 0 || ys.length === 0) {
    return { isGeoWgs84: false, isUtm: false };
  }
  let minX = Infinity,
    maxX = -Infinity,
    minY = Infinity,
    maxY = -Infinity;
  let minAbsX = Infinity,
    minAbsY = Infinity,
    maxAbsX = 0,
    maxAbsY = 0;
  let fineDecimalCount = 0;

  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    const y = ys[i];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    if (ax < minAbsX) minAbsX = ax;
    if (ay < minAbsY) minAbsY = ay;
    if (ax > maxAbsX) maxAbsX = ax;
    if (ay > maxAbsY) maxAbsY = ay;
    if (
      Math.abs(x * 100 - Math.round(x * 100)) > 1e-4 ||
      Math.abs(y * 100 - Math.round(y * 100)) > 1e-4
    ) {
      fineDecimalCount++;
    }
  }

  const spanX = maxX - minX;
  const spanY = maxY - minY;

  if (hasExplicitGeoHeader && maxAbsX <= 180 && maxAbsY <= 180) {
    return { isGeoWgs84: true, isUtm: false };
  }
  if (hasExplicitMetricHeader) {
    return { isGeoWgs84: false, isUtm: maxAbsX > 10000 || maxAbsY > 10000 };
  }

  if (maxAbsX > 180 || maxAbsY > 180) {
    return { isGeoWgs84: false, isUtm: maxAbsX > 10000 || maxAbsY > 10000 };
  }

  // Ground surveys in WGS84 never span > 0.5 deg (~55 km) and typically have >2 deg lat/lon with sub-0.01 precision
  const hasGeoPrecision = fineDecimalCount >= Math.max(1, Math.floor(xs.length * 0.4));
  const looksWgs84 =
    spanX <= 0.5 &&
    spanY <= 0.5 &&
    (minAbsX > 2 || minAbsY > 2) &&
    (maxAbsX > 1 || maxAbsY > 1) &&
    hasGeoPrecision;

  return { isGeoWgs84: looksWgs84, isUtm: false };
}

function projectToGeographicIfLocal(
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  fallbackCenter: { lat: number; lon: number },
  unitScale = 1.0
) {
  const midX = (minX + maxX) * 0.5;
  const midY = (minY + maxY) * 0.5;
  const { latDeg: degPerMLat, lonDeg: degPerMLon } = metersToDegrees(1, fallbackCenter.lat);
  return {
    mapX: (x: number) => fallbackCenter.lon + (x - midX) * unitScale * degPerMLon,
    mapY: (y: number) => fallbackCenter.lat + (y - midY) * unitScale * degPerMLat,
  };
}

function buildSurfaceSamplePointsFromPregridded(
  cols: number,
  rows: number,
  values: Float32Array,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number
): SamplePoint[] {
  const maxDim = 48;
  const stepC = cols > maxDim ? Math.max(1, Math.floor(cols / maxDim)) : 1;
  const stepR = rows > maxDim ? Math.max(1, Math.floor(rows / maxDim)) : 1;
  const spanX = Math.max(1e-9, maxX - minX);
  const spanY = Math.max(1e-9, maxY - minY);
  const points: SamplePoint[] = [];

  for (let r = 0; r < rows; r += stepR) {
    const v = rows > 1 ? r / (rows - 1) : 0.5;
    const y = minY + v * spanY;
    for (let c = 0; c < cols; c += stepC) {
      const u = cols > 1 ? c / (cols - 1) : 0.5;
      const x = minX + u * spanX;
      points.push({ x, y, z: values[r * cols + c] });
    }
  }
  return points;
}

function parseSurferDsaaGrd(
  content: string,
  fallbackCenter?: { lat: number; lon: number }
): ParsedDeviceResult {
  const tokens = content.trim().split(/\s+/);
  if (tokens.length < 11) {
    throw new Error('DSAA GRD dosyası eksik veya bozuk.');
  }
  const cols = parseInt(tokens[1], 10);
  const rows = parseInt(tokens[2], 10);
  const rawMinX = parseLocaleFloat(tokens[3]);
  const rawMaxX = parseLocaleFloat(tokens[4]);
  const rawMinY = parseLocaleFloat(tokens[5]);
  const rawMaxY = parseLocaleFloat(tokens[6]);
  if (
    !Number.isFinite(cols) ||
    !Number.isFinite(rows) ||
    cols < 2 ||
    rows < 2 ||
    !Number.isFinite(rawMinX) ||
    !Number.isFinite(rawMaxX) ||
    !Number.isFinite(rawMinY) ||
    !Number.isFinite(rawMaxY)
  ) {
    throw new Error('GRD başlık boyutları geçersiz.');
  }

  const expected = cols * rows;
  const rawVals: number[] = [];
  const validVals: number[] = [];
  for (let i = 9; i < tokens.length && rawVals.length < expected; i++) {
    const val = parseLocaleFloat(tokens[i]);
    if (Number.isFinite(val) && Math.abs(val) < 1e30) {
      rawVals.push(val);
      validVals.push(val);
    } else {
      rawVals.push(NaN);
    }
  }
  if (validVals.length < 3 || rawVals.length < expected) {
    throw new Error('GRD veri hücreleri eksik veya okunamadı.');
  }

  const med = medianOf(validVals);
  const values = new Float32Array(expected);
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < expected; i++) {
    const v = Number.isFinite(rawVals[i]) ? rawVals[i] : med;
    values[i] = v;
    if (v < minZ) minZ = v;
    if (v > maxZ) maxZ = v;
  }

  const { isGeoWgs84 } = classifyCoordinateSpace([rawMinX, rawMaxX], [rawMinY, rawMaxY], false, false);
  let minX = rawMinX;
  let maxX = rawMaxX;
  let minY = rawMinY;
  let maxY = rawMaxY;
  let isGeographic = isGeoWgs84;

  if (!isGeoWgs84 && fallbackCenter) {
    const proj = projectToGeographicIfLocal(rawMinX, rawMaxX, rawMinY, rawMaxY, fallbackCenter, 1);
    minX = proj.mapX(rawMinX);
    maxX = proj.mapX(rawMaxX);
    minY = proj.mapY(rawMinY);
    maxY = proj.mapY(rawMaxY);
    isGeographic = true;
  }

  const isCenteredField = minZ < 0 && maxZ > 0 && Math.abs(med) < Math.max(5, (maxZ - minZ) * 0.25);
  const sensorMode: 'terrain' | 'geophysical' =
    !isGeoWgs84 || isCenteredField ? 'geophysical' : 'terrain';

  const points = buildSurfaceSamplePointsFromPregridded(cols, rows, values, minX, maxX, minY, maxY);

  return {
    points,
    isGeographic,
    isFerganiV3: false,
    deviceKind: isGeoWgs84 ? 'surface' : 'matrix',
    sensorMode,
    unitLabel: isCenteredField ? 'Sensör' : isGeoWgs84 ? 'm' : 'Sensör',
    pregridded: { cols, rows, values },
  };
}

function parseEsriAsciiAsc(
  content: string,
  fallbackCenter?: { lat: number; lon: number }
): ParsedDeviceResult {
  const lines = content.split(/\r?\n/);
  let cols = 0;
  let rows = 0;
  let xll = 0;
  let yll = 0;
  let isCenter = false;
  let cellX = 1;
  let cellY = 1;
  let nodata = -9999;
  const dataTokens: string[] = [];

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const m = trimmed.match(/^(NCOLS|NROWS|XLLCORNER|XLLCENTER|YLLCORNER|YLLCENTER|CELLSIZE|DX|DY|NODATA_VALUE)\s+([-+]?\S+)/i);
    if (m && dataTokens.length === 0) {
      const key = m[1].toUpperCase();
      const val = parseLocaleFloat(m[2]);
      if (!Number.isFinite(val)) continue;
      if (key === 'NCOLS') cols = Math.round(val);
      else if (key === 'NROWS') rows = Math.round(val);
      else if (key === 'XLLCORNER') xll = val;
      else if (key === 'XLLCENTER') { xll = val; isCenter = true; }
      else if (key === 'YLLCORNER') yll = val;
      else if (key === 'YLLCENTER') { yll = val; isCenter = true; }
      else if (key === 'CELLSIZE') { cellX = val; cellY = val; }
      else if (key === 'DX') cellX = val;
      else if (key === 'DY') cellY = val;
      else if (key === 'NODATA_VALUE') nodata = val;
      continue;
    }
    dataTokens.push(...trimmed.split(/\s+/));
  }

  const expected = cols * rows;
  if (cols < 2 || rows < 2 || dataTokens.length < expected) {
    throw new Error('ASC grid dosyası eksik veya okunamadı.');
  }

  const rawVals: number[] = [];
  const validVals: number[] = [];
  for (let i = 0; i < expected; i++) {
    const v = parseLocaleFloat(dataTokens[i]);
    if (Number.isFinite(v) && Math.abs(v - nodata) > 1e-6) {
      rawVals.push(v);
      validVals.push(v);
    } else {
      rawVals.push(NaN);
    }
  }
  if (validVals.length < 3) {
    throw new Error('ASC grid dosyasında geçerli veri bulunamadı.');
  }
  const med = medianOf(validVals);
  // ESRI ASC is ordered North-to-South; flip rows to match South-to-North (row 0 = minY)
  const values = new Float32Array(expected);
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let r = 0; r < rows; r++) {
    const flippedR = rows - 1 - r;
    for (let c = 0; c < cols; c++) {
      const raw = rawVals[r * cols + c];
      const v = Number.isFinite(raw) ? raw : med;
      values[flippedR * cols + c] = v;
      if (v < minZ) minZ = v;
      if (v > maxZ) maxZ = v;
    }
  }

  const rawMinX = isCenter ? xll : xll + cellX * 0.5;
  const rawMinY = isCenter ? yll : yll + cellY * 0.5;
  const rawMaxX = rawMinX + (cols - 1) * cellX;
  const rawMaxY = rawMinY + (rows - 1) * cellY;

  const { isGeoWgs84 } = classifyCoordinateSpace([rawMinX, rawMaxX], [rawMinY, rawMaxY], false, false);
  let minX = rawMinX;
  let maxX = rawMaxX;
  let minY = rawMinY;
  let maxY = rawMaxY;
  let isGeographic = isGeoWgs84;

  if (!isGeoWgs84 && fallbackCenter) {
    const proj = projectToGeographicIfLocal(rawMinX, rawMaxX, rawMinY, rawMaxY, fallbackCenter, 1);
    minX = proj.mapX(rawMinX);
    maxX = proj.mapX(rawMaxX);
    minY = proj.mapY(rawMinY);
    maxY = proj.mapY(rawMaxY);
    isGeographic = true;
  }

  const isCenteredField = minZ < 0 && maxZ > 0 && Math.abs(med) < Math.max(5, (maxZ - minZ) * 0.25);
  const sensorMode: 'terrain' | 'geophysical' =
    !isGeoWgs84 || isCenteredField ? 'geophysical' : 'terrain';
  const points = buildSurfaceSamplePointsFromPregridded(cols, rows, values, minX, maxX, minY, maxY);

  return {
    points,
    isGeographic,
    isFerganiV3: false,
    deviceKind: isGeoWgs84 ? 'surface' : 'matrix',
    sensorMode,
    unitLabel: isCenteredField ? 'Sensör' : isGeoWgs84 ? 'm' : 'Sensör',
    pregridded: { cols, rows, values },
  };
}

export function parseDatOrCsvContent(
  content: string,
  swapCoords: boolean,
  fallbackCenter?: { lat: number; lon: number }
): ParsedDeviceResult {
  const trimmedHead = content.trimStart();
  if (/^DSAA\b/i.test(trimmedHead)) {
    return parseSurferDsaaGrd(content, fallbackCenter);
  }
  if (/^NCOLS\s+\d+/i.test(trimmedHead)) {
    return parseEsriAsciiAsc(content, fallbackCenter);
  }

  const lines = content.split(/\r?\n/);
  let isFerganiV3 = false;
  let hasGprKeywords = false;
  let matrixStepM = 1.0;
  let unitLabelFromMeta: string | undefined;
  let headerTokens: string[] | null = null;
  let isCmCoords = false;

  const numericRows: number[][] = [];
  const rawTrackPrefixRows: boolean[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/fergani\s*pro\s*v3|akinci\s*pro/i.test(line)) {
      isFerganiV3 = true;
    }
    if (/\b(gpr|radar|radargram|b-scan|c-scan|time_ns|twt|mhz)\b/i.test(line)) {
      hasGprKeywords = true;
    }
    if (/\b(nT\/m|grad|gradiometer|gradiometre|gladyometre)\b/i.test(line)) {
      unitLabelFromMeta = unitLabelFromMeta || 'nT/m';
    } else if (/\b(nT|nanotesla|magnetometer|manyetometre|mag)\b/i.test(line)) {
      unitLabelFromMeta = unitLabelFromMeta || 'nT';
    } else if (/\b(ohm|rho|resistivity|ozdirenc|ert)\b/i.test(line)) {
      unitLabelFromMeta = unitLabelFromMeta || 'Ω·m';
    } else if (/\b(mV|millivolt)\b/i.test(line)) {
      unitLabelFromMeta = unitLabelFromMeta || 'mV';
    }

    const stepMatch = line.match(/(?:step|spacing|interval|aralik)\s*[:=]\s*([-+]?\d+(?:[.,]\d+)?)/i);
    if (stepMatch) {
      const s = parseLocaleFloat(stepMatch[1]);
      if (Number.isFinite(s) && s >= 0.05 && s <= 50) {
        matrixStepM = s;
      }
    }

    const isComment = line.startsWith('#') || line.startsWith('//');
    const cleanText = isComment ? line.replace(/^#+\s*|^\/\/\s*/, '').trim() : line;

    // Check if line is a header (contains alphabetic column names, not just leading T/W or units)
    const tokens = splitDelimitedTokens(cleanText);
    if (tokens.length >= 2) {
      const numericCount = tokens.filter((t) => Number.isFinite(parseLocaleFloat(t))).length;
      if (numericCount === 0 && /[a-zA-ZçğıöşüÇĞİÖŞÜ]/.test(cleanText)) {
        const hasColNames = tokens.some((t) =>
          /^(lat|lon|long|latitude|longitude|enlem|boylam|x|y|z|c|val|value|amp|amplitude|depth|derinlik|elev|elevation|alt|altitude|yukseklik|easting|northing|east|north|nt|grad|gradient|mag|magnetic|ohm|rho|signal|trace|station|line|track|twt|ns|time|intensity|db|mv|ec|sensor|field)/i.test(
            t.replace(/\(.*\)|\[.*\]/g, '')
          )
        );
        if (hasColNames) {
          headerTokens = tokens;
          if (/\(cm\)|\[cm\]|\bcm\b/i.test(cleanText)) {
            isCmCoords = true;
          }
          continue;
        }
      }
    }

    if (isComment) continue;
    if (tokens.length < 3) continue;

    let idxOffset = 0;
    let hadTrackPrefix = false;
    if (/^[tw]$/i.test(tokens[0]) || /^(track|waypoint)$/i.test(tokens[0])) {
      idxOffset = 1;
      hadTrackPrefix = true;
    }

    // Extract all finite numeric fields (preserving column indices for header mapping, skipping leading non-numeric metadata if unheadered)
    const rowNums: number[] = [];
    if (headerTokens && headerTokens.length === tokens.length) {
      for (let i = 0; i < tokens.length; i++) {
        rowNums.push(parseLocaleFloat(tokens[i]));
      }
    } else {
      for (let i = idxOffset; i < tokens.length; i++) {
        const num = parseLocaleFloat(tokens[i]);
        if (Number.isFinite(num)) {
          rowNums.push(num);
        }
      }
    }

    const finiteCount = rowNums.filter((n) => Number.isFinite(n)).length;
    if (finiteCount >= 3) {
      numericRows.push(rowNums);
      rawTrackPrefixRows.push(hadTrackPrefix);
    }
  }

  if (numericRows.length < 2) {
    throw new Error('Dosyada en az 3 geçerli koordinat/sensör ölçümü veya matris satırı bulunamadı.');
  }

  // Determine column mapping if a header was parsed
  let hX = -1,
    hY = -1,
    hDepth = -1,
    hElev = -1,
    hVal = -1;
  let hasExplicitGeoHeader = false;
  let hasExplicitMetricHeader = false;
  let hasExplicitTerrainElevHeader = false;

  if (headerTokens) {
    headerTokens.forEach((rawName, idx) => {
      const name = rawName.toLowerCase().replace(/\(.*\)|\[.*\]/g, '').trim();
      if (hX === -1 && /^(lon|long|longitude|boylam|x|easting|east|trace|pos_x|dist|distance)$/.test(name)) {
        hX = idx;
        if (/^(lon|long|longitude|boylam)$/.test(name)) hasExplicitGeoHeader = true;
        if (/^(easting|east|x|trace|pos_x|dist|distance)$/.test(name)) hasExplicitMetricHeader = true;
        if (name === 'trace') hasGprKeywords = true;
      } else if (hY === -1 && /^(lat|latitude|enlem|y|northing|north|line|track|profile|pos_y)$/.test(name)) {
        hY = idx;
        if (/^(lat|latitude|enlem)$/.test(name)) hasExplicitGeoHeader = true;
        if (/^(northing|north|y|line|track|profile|pos_y)$/.test(name)) hasExplicitMetricHeader = true;
      } else if (hDepth === -1 && /^(depth|derinlik|twt|time_ns|ns|z_depth)$/.test(name)) {
        hDepth = idx;
      } else if (hElev === -1 && /^(alt|altitude|elev|elevation|yukseklik|dem|height)$/.test(name)) {
        hElev = idx;
        hasExplicitTerrainElevHeader = true;
      } else if (hDepth === -1 && name === 'z') {
        // Assign z provisionally to hDepth; will fall back to hVal if no 4th value column exists
        hDepth = idx;
      } else if (
        hVal === -1 &&
        /^(c|val|value|amp|amplitude|signal|nt|nanotesla|mag|magnetic|grad|gradient|gradiometer|ohm|rho|resistivity|ec|conductivity|mv|db|intensity|anomaly|field|sensor|data)$/.test(
          name
        )
      ) {
        hVal = idx;
      }
    });

    // If header had X, Y, Z without separate value column (e.g. X,Y,Z topographic or sensor table), Z is value
    if (hVal === -1 && hElev !== -1) {
      hVal = hElev;
    } else if (hVal === -1 && hDepth !== -1 && !/depth|derinlik|twt|ns/.test(headerTokens[hDepth].toLowerCase())) {
      hVal = hDepth;
      hDepth = -1;
    }

    // For 2D vertical cross-section files (e.g. Trace, Depth/TWT, Amplitude), map Depth to Y axis
    if (hX !== -1 && hY === -1 && hDepth !== -1 && hVal !== -1) {
      hY = hDepth;
      hDepth = -1;
      hasGprKeywords = true;
    }
  }

  const colCounts = numericRows.map((r) => r.filter((v) => Number.isFinite(v)).length);
  const medianCols = Math.round(medianOf(colCounts));

  // Check if file is a 2D Numeric Matrix (Gradiometer / Magnetometer / GPR B-scan / Underground Imager)
  let isMatrix = false;
  if (hX === -1 && hY === -1 && medianCols >= 4 && numericRows.length >= 3) {
    const consistentCount = colCounts.filter((c) => c === medianCols).length;
    if (consistentCount >= numericRows.length * 0.7) {
      if (medianCols >= 5) {
        isMatrix = true;
      } else {
        // Exactly 4 columns without header: distinguish 4-col (X,Y,Z,C) point table vs 4-channel matrix
        const c0s = numericRows.map((r) => r[0]);
        const c1s = numericRows.map((r) => r[1]);
        const c2s = numericRows.map((r) => r[2]);
        const u0 = new Set(c0s.map((v) => v.toFixed(4))).size;
        const u1 = new Set(c1s.map((v) => v.toFixed(4))).size;
        const pairSet = new Set(numericRows.map((r) => `${r[0].toFixed(4)},${r[1].toFixed(4)}`));
        const hasRepeatedXY = pairSet.size <= numericRows.length * 0.6;
        const looksCoordGrid =
          u0 <= numericRows.length * 0.6 &&
          u1 <= numericRows.length * 0.6 &&
          u0 * u1 >= numericRows.length * 0.6;
        const looksWgsPair =
          classifyCoordinateSpace(c0s, c1s, false, false).isGeoWgs84 &&
          Math.max(...c2s.map((v) => Math.abs(v))) <= 500;
        if (!hasRepeatedXY && !looksCoordGrid && !looksWgsPair) {
          isMatrix = true;
        }
      }
    }
  }

  // CASE 1: 2D Numeric Matrix Grid
  if (isMatrix) {
    const rows = numericRows.length;
    const cols = medianCols;
    const values = new Float32Array(rows * cols);
    const validVals: number[] = [];

    for (let r = 0; r < rows; r++) {
      const row = numericRows[r];
      for (let c = 0; c < cols; c++) {
        const v = row[c];
        if (Number.isFinite(v)) validVals.push(v);
      }
    }
    const med = medianOf(validVals);

    // Flip row order so row 0 of text file is North (maxY) as shown in scanner software
    for (let r = 0; r < rows; r++) {
      const flippedR = rows - 1 - r;
      const row = numericRows[r];
      for (let c = 0; c < cols; c++) {
        const v = row[c];
        values[flippedR * cols + c] = Number.isFinite(v) ? v : med;
      }
    }

    const rawMinX = 0;
    const rawMinY = 0;
    const rawMaxX = (cols - 1) * matrixStepM;
    const rawMaxY = (rows - 1) * matrixStepM;

    let minX = rawMinX;
    let maxX = rawMaxX;
    let minY = rawMinY;
    let maxY = rawMaxY;
    let isGeographic = false;

    if (fallbackCenter) {
      const proj = projectToGeographicIfLocal(rawMinX, rawMaxX, rawMinY, rawMaxY, fallbackCenter, 1);
      minX = proj.mapX(rawMinX);
      maxX = proj.mapX(rawMaxX);
      minY = proj.mapY(rawMinY);
      maxY = proj.mapY(rawMaxY);
      isGeographic = true;
    }

    const points = buildSurfaceSamplePointsFromPregridded(cols, rows, values, minX, maxX, minY, maxY);

    return {
      points,
      isGeographic,
      isFerganiV3: false,
      deviceKind: hasGprKeywords ? 'gpr_2d' : 'matrix',
      sensorMode: 'geophysical',
      unitLabel: unitLabelFromMeta || (hasGprKeywords ? 'GPR' : 'Sensör'),
      pregridded: { cols, rows, values },
    };
  }

  // CASE 2: Tabular Point / Volumetric Data (3-col X/Y/Val, 4-col X/Y/Depth/Val, or Multi-column logs)
  const useHeaderCols = headerTokens !== null && hX !== -1 && hY !== -1 && hVal !== -1;

  // Detect unheadered 4-col volumetric (X, Y, Depth/Z, Val)
  let isFourColVolumetric = false;
  if (useHeaderCols && hDepth !== -1 && hDepth !== hVal) {
    isFourColVolumetric = true;
  } else if (!useHeaderCols && medianCols === 4 && numericRows.length >= 6) {
    const pairSet = new Set(numericRows.map((r) => `${r[0].toFixed(4)},${r[1].toFixed(4)}`));
    const uZ = new Set(numericRows.map((r) => r[2].toFixed(3))).size;
    if (pairSet.size <= numericRows.length * 0.7 && uZ >= 2) {
      isFourColVolumetric = true;
    }
  }

  interface RawRecord {
    c1: number;
    c2: number;
    depth?: number;
    val: number;
  }
  const records: RawRecord[] = [];

  for (const row of numericRows) {
    if (useHeaderCols) {
      const x = row[hX];
      const y = row[hY];
      const val = row[hVal];
      const depth = hDepth !== -1 && hDepth !== hVal ? row[hDepth] : undefined;
      if (
        Number.isFinite(x) &&
        Number.isFinite(y) &&
        Number.isFinite(val) &&
        (!isFourColVolumetric || Number.isFinite(depth))
      ) {
        records.push({ c1: x, c2: y, depth, val });
      }
    } else if (isFourColVolumetric && row.length >= 4) {
      const x = row[0];
      const y = row[1];
      const depth = row[2];
      const val = row[3];
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(depth) && Number.isFinite(val)) {
        records.push({ c1: x, c2: y, depth, val });
      }
    } else if (row.length >= 3) {
      const x = row[0];
      const y = row[1];
      // If 4+ unheadered columns that aren't volumetric, prefer last value column if first 3 look like X,Y,Elev
      const val = row.length >= 4 && !rawTrackPrefixRows[0] ? row[row.length - 1] : row[2];
      if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(val)) {
        records.push({ c1: x, c2: y, val });
      }
    }
  }

  if (records.length < 3) {
    throw new Error('Dosyada en az 3 geçerli X/Y/Z veya sensör verisi bulunamadı.');
  }

  const c1s = records.map((r) => r.c1);
  const c2s = records.map((r) => r.c2);
  const { isGeoWgs84, isUtm } = classifyCoordinateSpace(
    c1s,
    c2s,
    hasExplicitGeoHeader,
    hasExplicitMetricHeader
  );

  let lonIsFirst = true;
  if (useHeaderCols) {
    lonIsFirst = true; // already mapped hX -> c1, hY -> c2
  } else if (isGeoWgs84) {
    const maxAbs1 = Math.max(...c1s.map((v) => Math.abs(v)));
    const maxAbs2 = Math.max(...c2s.map((v) => Math.abs(v)));
    if (maxAbs1 > 90 && maxAbs2 <= 90) {
      lonIsFirst = true;
    } else if (maxAbs2 > 90 && maxAbs1 <= 90) {
      lonIsFirst = false;
    } else {
      lonIsFirst = swapCoords;
    }
  } else if (isUtm) {
    // Standard UTM Easting (~160k..840k) vs Northing (~0..10M)
    const mean1 = c1s.reduce((a, b) => a + Math.abs(b), 0) / c1s.length;
    const mean2 = c2s.reduce((a, b) => a + Math.abs(b), 0) / c2s.length;
    if (mean1 > 1_000_000 && mean2 < 1_000_000) {
      lonIsFirst = false;
    } else {
      lonIsFirst = true;
    }
  }

  const rawXs = records.map((r) => (lonIsFirst ? r.c1 : r.c2));
  const rawYs = records.map((r) => (lonIsFirst ? r.c2 : r.c1));

  let mappedXs = rawXs;
  let mappedYs = rawYs;
  let isGeographic = isGeoWgs84;

  if (!isGeoWgs84 && fallbackCenter) {
    let minX = Infinity,
      maxX = -Infinity,
      minY = Infinity,
      maxY = -Infinity;
    for (let i = 0; i < rawXs.length; i++) {
      if (rawXs[i] < minX) minX = rawXs[i];
      if (rawXs[i] > maxX) maxX = rawXs[i];
      if (rawYs[i] < minY) minY = rawYs[i];
      if (rawYs[i] > maxY) maxY = rawYs[i];
    }
    const unitScale = isCmCoords ? 0.01 : 1.0;
    const proj = projectToGeographicIfLocal(minX, maxX, minY, maxY, fallbackCenter, unitScale);
    mappedXs = rawXs.map(proj.mapX);
    mappedYs = rawYs.map(proj.mapY);
    isGeographic = true;
  }

  // Decide sensorMode: terrain DEM vs geophysical sensor
  const vals = records.map((r) => r.val);
  const valMin = Math.min(...vals);
  const valMax = Math.max(...vals);
  const valMed = medianOf(vals);
  const looksPositiveElevation = valMin > 5 && valMed > 25 && valMax - valMin < 600;
  const isGeophysicalSensor =
    isFourColVolumetric ||
    hasGprKeywords ||
    Boolean(unitLabelFromMeta) ||
    !isGeoWgs84 ||
    (isGeoWgs84 && !hasExplicitTerrainElevHeader && (!looksPositiveElevation || valMin < 0));

  const sensorMode: 'terrain' | 'geophysical' =
    hasExplicitTerrainElevHeader && !isFourColVolumetric && !hasGprKeywords && !unitLabelFromMeta
      ? 'terrain'
      : isGeophysicalSensor
        ? 'geophysical'
        : 'terrain';

  // If 4D / 3D volumetric (X, Y, Depth, Val): extract volumetricSamples + peak signed anomaly 2D points
  if (isFourColVolumetric) {
    const rawDepths = records.map((r) => r.depth ?? 0);
    const dMin = Math.min(...rawDepths);
    const dMax = Math.max(...rawDepths);
    const invertElevDepth = headerTokens !== null && hDepth !== -1 && /elev|alt|yuksek/i.test(headerTokens[hDepth]);
    const negDepthConvention = dMax <= 0.001 && dMin < 0;

    const toDepthM = (d: number): number => {
      if (invertElevDepth) return Math.max(0, dMax - d);
      if (negDepthConvention) return Math.max(0, -d);
      return Math.max(0, dMin > 10 ? d - dMin : d);
    };

    const volumetricSamples: VolumetricSample[] = records.map((r, i) => ({
      x: mappedXs[i],
      y: mappedYs[i],
      depthM: toDepthM(r.depth ?? 0),
      value: r.val,
    }));

    // Group by depth band to subtract per-depth baseline before projecting strongest anomaly per (X,Y)
    const depthBuckets = new Map<string, number[]>();
    for (const s of volumetricSamples) {
      const dk = s.depthM.toFixed(2);
      const arr = depthBuckets.get(dk);
      if (arr) arr.push(s.value);
      else depthBuckets.set(dk, [s.value]);
    }
    const depthMedians = new Map<string, number>();
    depthBuckets.forEach((arr, dk) => {
      depthMedians.set(dk, medianOf(arr));
    });

    const stationMap = new Map<string, { x: number; y: number; bestSignedDev: number; bestAbsDev: number }>();
    for (const s of volumetricSamples) {
      const key = `${s.x.toFixed(6)},${s.y.toFixed(6)}`;
      const base = depthMedians.get(s.depthM.toFixed(2)) ?? valMed;
      const dev = s.value - base;
      const absDev = Math.abs(dev);
      const cur = stationMap.get(key);
      if (!cur || absDev > cur.bestAbsDev) {
        stationMap.set(key, { x: s.x, y: s.y, bestSignedDev: dev, bestAbsDev: absDev });
      }
    }

    const stationPoints: SamplePoint[] = Array.from(stationMap.values()).map((st) => ({
      x: st.x,
      y: st.y,
      z: st.bestSignedDev,
    }));

    // Check if stations form a complete regular rectangular grid for artifact-free pregridded rendering
    const uxs = Array.from(new Set(stationPoints.map((p) => Number(p.x.toFixed(6))))).sort((a, b) => a - b);
    const uys = Array.from(new Set(stationPoints.map((p) => Number(p.y.toFixed(6))))).sort((a, b) => a - b);
    let pregridded: { cols: number; rows: number; values: Float32Array } | undefined;
    if (
      uxs.length >= 4 &&
      uys.length >= 4 &&
      uxs.length * uys.length <= stationPoints.length * 1.15 &&
      stationPoints.length >= uxs.length * uys.length * 0.85
    ) {
      const cols = uxs.length;
      const rows = uys.length;
      const values = new Float32Array(cols * rows);
      const counts = new Uint16Array(cols * rows);
      const minX = uxs[0];
      const maxX = uxs[cols - 1];
      const minY = uys[0];
      const maxY = uys[rows - 1];
      const spanX = Math.max(1e-9, maxX - minX);
      const spanY = Math.max(1e-9, maxY - minY);
      for (const p of stationPoints) {
        const c = Math.min(cols - 1, Math.max(0, Math.round(((p.x - minX) / spanX) * (cols - 1))));
        const r = Math.min(rows - 1, Math.max(0, Math.round(((p.y - minY) / spanY) * (rows - 1))));
        const idx = r * cols + c;
        values[idx] += p.z;
        counts[idx] += 1;
      }
      for (let i = 0; i < values.length; i++) {
        if (counts[i] > 0) values[i] /= counts[i];
      }
      pregridded = { cols, rows, values };
    }

    return {
      points: stationPoints,
      isGeographic,
      isFerganiV3,
      deviceKind: hasGprKeywords ? 'gpr_3d' : 'sensor_3d',
      sensorMode: 'geophysical',
      unitLabel: unitLabelFromMeta || (hasGprKeywords ? 'GPR' : 'Sensör'),
      pregridded,
      volumetricSamples,
    };
  }

  // Standard 2D point cloud (scatter magnetometer/gradiometer/GPR 2D or topographic DEM)
  const points: SamplePoint[] = records.map((r, i) => ({
    x: mappedXs[i],
    y: mappedYs[i],
    z: r.val,
  }));

  return {
    points,
    isGeographic,
    isFerganiV3,
    deviceKind: hasGprKeywords ? 'gpr_2d' : 'surface',
    sensorMode,
    unitLabel: unitLabelFromMeta || (sensorMode === 'geophysical' ? 'Sensör' : 'm'),
  };
}

export function parseKmlCoordinates(kmlText: string): Array<{ lat: number; lon: number; elev?: number }> {
  const parser = new DOMParser();
  const xml = parser.parseFromString(kmlText, 'text/xml');
  const coordNodes = Array.from(xml.getElementsByTagName('coordinates'));
  const results: Array<{ lat: number; lon: number; elev?: number }> = [];
  const seen = new Set<string>();

  for (const node of coordNodes) {
    const raw = (node.textContent || '').trim();
    const tuples = raw.split(/\s+/);
    for (const tuple of tuples) {
      const parts = tuple.split(',');
      if (parts.length >= 2) {
        const lon = parseFloat(parts[0]);
        const lat = parseFloat(parts[1]);
        const elev = parts[2] !== undefined ? parseFloat(parts[2]) : undefined;
        if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
          const key = `${lat.toFixed(6)},${lon.toFixed(6)}`;
          if (!seen.has(key)) {
            seen.add(key);
            results.push({
              lat,
              lon,
              elev: elev !== undefined && Number.isFinite(elev) ? elev : undefined,
            });
          }
        }
      }
    }
  }

  if (results.length < 3) {
    throw new Error('KML dosyasında en az 3 geçerli koordinat noktası bulunamadı.');
  }

  return results;
}

export interface Yontem1KmlResult {
  kml: string;
  lineCount: number;
  vertexCount: number;
}

/**
 * Builds horizontal + vertical dual-grid KML coordinate lines for Yöntem 1
 */
export function buildYontem1CiftIzgaraKml(
  centerLat: number,
  centerLon: number,
  areaSizeM2: number,
  gridIntervalM: number
): Yontem1KmlResult {
  const sideLengthM = Math.sqrt(areaSizeM2);
  const halfSideM = sideLengthM / 2;
  const { latDeg: halfSideLatDeg, lonDeg: halfSideLonDeg } = metersToDegrees(halfSideM, centerLat);
  const { latDeg: stepLatDeg, lonDeg: stepLonDeg } = metersToDegrees(gridIntervalM, centerLat);

  const startLat = centerLat - halfSideLatDeg;
  const endLat = centerLat + halfSideLatDeg;
  const startLon = centerLon - halfSideLonDeg;
  const endLon = centerLon + halfSideLonDeg;

  const allCoordinates: Array<[number, number]> = [];

  let currentLat = startLat;
  while (currentLat <= endLat + stepLatDeg / 2) {
    allCoordinates.push([startLon, currentLat]);
    allCoordinates.push([endLon, currentLat]);
    currentLat += stepLatDeg;
  }

  let currentLon = startLon;
  while (currentLon <= endLon + stepLonDeg / 2) {
    allCoordinates.push([currentLon, startLat]);
    allCoordinates.push([currentLon, endLat]);
    currentLon += stepLonDeg;
  }

  const coordString = allCoordinates
    .map(([lon, lat]) => `${lon},${lat},0`)
    .join(' ');

  const kml =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<kml xmlns="http://www.opengis.net/kml/2.2">\n` +
    `  <Document>\n` +
    `    <name>CIFT IZGARA</name>\n` +
    `    <Placemark>\n` +
    `      <name>Cift Izgara</name>\n` +
    `      <Style>\n` +
    `        <LineStyle>\n` +
    `          <color>ff00ff00</color>\n` +
    `          <width>2</width>\n` +
    `        </LineStyle>\n` +
    `      </Style>\n` +
    `      <LineString>\n` +
    `        <coordinates>${coordString}</coordinates>\n` +
    `      </LineString>\n` +
    `    </Placemark>\n` +
    `  </Document>\n` +
    `</kml>\n`;

  return {
    kml,
    lineCount: Math.floor(allCoordinates.length / 2),
    vertexCount: allCoordinates.length,
  };
}

export function serializeToDat(points: SamplePoint[], swapCoords = true): string {
  const header = swapCoords ? 'longitude\tlatitude\taltitude' : 'latitude\tlongitude\taltitude';
  const rows = points.map((p) =>
    swapCoords
      ? `${p.x.toFixed(6)}\t${p.y.toFixed(6)}\t${p.z.toFixed(2)}`
      : `${p.y.toFixed(6)}\t${p.x.toFixed(6)}\t${p.z.toFixed(2)}`
  );
  return [header, ...rows].join('\n') + '\n';
}

export function serializeToCsv(
  points: SamplePoint[],
  swapCoords = true,
  isGeographic = true
): string {
  const header = !isGeographic
    ? swapCoords
      ? 'easting,northing,altitude'
      : 'northing,easting,altitude'
    : swapCoords
      ? 'longitude,latitude,altitude'
      : 'latitude,longitude,altitude';
  const rows = points.map((p) => {
    const xStr = isGeographic ? p.x.toFixed(6) : p.x.toFixed(2);
    const yStr = isGeographic ? p.y.toFixed(6) : p.y.toFixed(2);
    const zStr = p.z.toFixed(2);
    return swapCoords ? `${xStr},${yStr},${zStr}` : `${yStr},${xStr},${zStr}`;
  });
  return [header, ...rows].join('\n') + '\n';
}

export function convertDatToCsv(datContent: string): string {
  const lines = datContent.split(/\r?\n/);
  let lastCommentHeader = '';
  const dataLines: string[] = [];

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#')) {
      const candidate = trimmed.replace(/^#+\s*/, '');
      if (candidate.includes('\t')) {
        lastCommentHeader = candidate.split('\t').join(',');
      }
      continue;
    }
    dataLines.push(trimmed.split(/\t+/).join(','));
  }

  const out = lastCommentHeader ? [lastCommentHeader, ...dataLines] : dataLines;
  return out.join('\n') + (out.length > 0 ? '\n' : '');
}

export function serializeToSurferAsciiGrd(grid: ProcessedGrid): string {
  const { cols, rows, bounds, values } = grid;
  const lines: string[] = [
    'DSAA',
    `${cols} ${rows}`,
    `${bounds.minX.toFixed(6)} ${bounds.maxX.toFixed(6)}`,
    `${bounds.minY.toFixed(6)} ${bounds.maxY.toFixed(6)}`,
    `${bounds.minZ.toFixed(3)} ${bounds.maxZ.toFixed(3)}`,
  ];
  for (let r = 0; r < rows; r++) {
    const rowVals: string[] = [];
    for (let c = 0; c < cols; c++) {
      rowVals.push(values[r * cols + c].toFixed(3));
    }
    lines.push(rowVals.join(' '));
  }
  return lines.join('\n');
}
