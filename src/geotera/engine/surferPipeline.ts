import {
  ColorRampId,
  ContourLine,
  GridBounds,
  ProcessedGrid,
  SamplePoint,
  SurferBackgroundSuite,
  VolumetricDeviceData,
} from '../types/geo';
import type { WorldGridConfig } from './parsers';
import { AK1_CLR_OPACITY_STOPS, AK_COLOR_RAMPS } from './akColorScales';

// ============================================================================
// COLOR RAMPS (Calibrated Surfer-Grade + 12-Layer Surfer Dual Palettes)
// ============================================================================

type RGB = [number, number, number];
type RampStop = { stop: number; color: RGB };

const SURFER_CLR_RGB_STOPS: RampStop[] = [
  { stop: 0.0, color: [255, 255, 255] },
  { stop: 0.04, color: [153, 102, 51] },
  { stop: 0.08, color: [0, 0, 0] },
  { stop: 0.12, color: [0, 0, 0] },
  { stop: 0.16, color: [255, 255, 255] },
  { stop: 0.2, color: [0, 0, 255] },
  { stop: 0.24, color: [0, 0, 255] },
  { stop: 0.28000000000000003, color: [0, 0, 0] },
  { stop: 0.32, color: [0, 0, 0] },
  { stop: 0.36, color: [0, 0, 0] },
  { stop: 0.4, color: [0, 255, 255] },
  { stop: 0.44, color: [0, 255, 255] },
  { stop: 0.48, color: [0, 255, 255] },
  { stop: 0.52, color: [0, 0, 0] },
  { stop: 0.5600000000000001, color: [102, 255, 204] },
  { stop: 0.6, color: [102, 255, 204] },
  { stop: 0.64, color: [255, 255, 0] },
  { stop: 0.68, color: [255, 255, 0] },
  { stop: 0.72, color: [255, 153, 51] },
  { stop: 0.76, color: [255, 102, 51] },
  { stop: 0.8, color: [255, 0, 0] },
  { stop: 0.84, color: [153, 0, 0] },
  { stop: 0.88, color: [153, 0, 0] },
  { stop: 0.92, color: [0, 0, 0] },
  { stop: 0.96, color: [25, 25, 25] },
  { stop: 1.0, color: [0, 255, 0] },
];

type OpacityStop = { stop: number; alpha: number };

const SURFER_CLR_OPACITY_STOPS: OpacityStop[] = [
  { stop: 0.0, alpha: 1.0 },
  { stop: 0.08934708, alpha: 1.0 },
  { stop: 0.13058419000000002, alpha: 1.0 },
  { stop: 0.26804124, alpha: 1.0 },
  { stop: 0.35395189, alpha: 0.7490196078431373 },
  { stop: 0.42611684, alpha: 0.8509803921568627 },
  { stop: 0.47766323, alpha: 1.0 },
  { stop: 0.58762887, alpha: 1.0 },
  { stop: 0.6236356200000001, alpha: 1.0 },
  { stop: 0.71134021, alpha: 1.0 },
  { stop: 0.78694158, alpha: 1.0 },
  { stop: 0.80756014, alpha: 1.0 },
  { stop: 0.82983284, alpha: 1.0 },
  { stop: 0.86597938, alpha: 1.0 },
  { stop: 0.87972509, alpha: 1.0 },
  { stop: 0.89003436, alpha: 1.0 },
  { stop: 0.91065292, alpha: 1.0 },
  { stop: 0.93098026, alpha: 1.0 },
  { stop: 0.95189003, alpha: 1.0 },
  { stop: 0.95748151, alpha: 1.0 },
  { stop: 0.98409925, alpha: 1.0 },
  { stop: 0.98613781, alpha: 1.0 },
  { stop: 0.98792009, alpha: 1.0 },
  { stop: 0.99086726, alpha: 1.0 },
  { stop: 1.0, alpha: 0.3411764705882353 },
  { stop: 1.0, alpha: 1.0 },
];

const COLOR_RAMPS: Record<ColorRampId, RampStop[]> = {
  surfer: SURFER_CLR_RGB_STOPS,
  surfer2: [
    { stop: 0.0, color: [20, 175, 230] },   // Deep Cyan-Blue Core
    { stop: 0.14, color: [16, 20, 24] },    // Obsidian Anomaly Core
    { stop: 0.34, color: [215, 24, 24] },   // High-Contrast Crimson
    { stop: 0.56, color: [248, 224, 34] },  // Gold Yellow
    { stop: 0.78, color: [22, 198, 38] },   // Mineral Green
    { stop: 0.91, color: [224, 230, 234] }, // Crisp Neutral Transition
    { stop: 1.0, color: [232, 234, 236] },  // Neutral Zero-Background
  ],
  ...AK_COLOR_RAMPS,
  topo: [
    { stop: 0.0, color: [22, 68, 92] },
    { stop: 0.25, color: [48, 128, 102] },
    { stop: 0.5, color: [134, 184, 96] },
    { stop: 0.72, color: [222, 198, 118] },
    { stop: 0.88, color: [168, 112, 74] },
    { stop: 1.0, color: [242, 240, 236] },
  ],
  thermal: [
    { stop: 0.0, color: [13, 8, 52] },
    { stop: 0.25, color: [98, 18, 124] },
    { stop: 0.5, color: [192, 54, 92] },
    { stop: 0.75, color: [245, 138, 36] },
    { stop: 1.0, color: [252, 248, 168] },
  ],
  relief: [
    { stop: 0.0, color: [15, 23, 42] },
    { stop: 0.28, color: [6, 182, 212] },
    { stop: 0.55, color: [16, 185, 129] },
    { stop: 0.8, color: [245, 158, 11] },
    { stop: 1.0, color: [248, 250, 252] },
  ],
};

export function getColorRampStops(rampId: ColorRampId): RampStop[] {
  return (COLOR_RAMPS[rampId] || COLOR_RAMPS.surfer).map((s) => ({
    stop: s.stop,
    color: [...s.color] as RGB,
  }));
}

// Exact 12-Layer Surfer Dual Matrix Palettes (4 rows x 3 columns matching Surfer output)
export const SURFER_12_PALETTES: Array<{ id: string; title: string; stops: RampStop[]; shade: boolean; contour: boolean }> = [
  {
    id: 'img_f1',
    title: 'Katman 1 · A',
    shade: false,
    contour: false,
    stops: SURFER_CLR_RGB_STOPS,
  },
  {
    id: 'img_f2',
    title: 'Katman 1 · B',
    shade: false,
    contour: false,
    stops: [
      { stop: 0.0, color: [18, 192, 240] },
      { stop: 0.15, color: [16, 20, 24] },
      { stop: 0.35, color: [218, 26, 26] },
      { stop: 0.58, color: [250, 224, 36] },
      { stop: 0.78, color: [20, 196, 36] },
      { stop: 0.92, color: [230, 232, 235] },
      { stop: 1.0, color: [232, 234, 236] },
    ],
  },
  {
    id: 'img_f3',
    title: 'Katman 1 · C',
    shade: false,
    contour: false,
    stops: [
      { stop: 0.0, color: [18, 205, 245] },
      { stop: 0.16, color: [20, 22, 26] },
      { stop: 0.36, color: [224, 22, 22] },
      { stop: 0.58, color: [250, 220, 32] },
      { stop: 0.78, color: [24, 196, 36] },
      { stop: 0.92, color: [230, 232, 235] },
      { stop: 1.0, color: [232, 234, 236] },
    ],
  },
  {
    id: 'vec_f1',
    title: 'Katman 2 · A',
    shade: false,
    contour: true,
    stops: [
      { stop: 0.0, color: [28, 225, 245] },
      { stop: 0.20, color: [250, 235, 115] },
      { stop: 0.45, color: [248, 128, 24] },
      { stop: 0.72, color: [215, 20, 12] },
      { stop: 0.92, color: [110, 8, 4] },
      { stop: 1.0, color: [98, 4, 2] },
    ],
  },
  {
    id: 'vec_f2',
    title: 'Katman 2 · B',
    shade: false,
    contour: true,
    stops: [
      { stop: 0.0, color: [16, 22, 85] },
      { stop: 0.22, color: [245, 210, 48] },
      { stop: 0.45, color: [48, 222, 168] },
      { stop: 0.72, color: [12, 212, 224] },
      { stop: 0.92, color: [8, 208, 216] },
      { stop: 1.0, color: [6, 206, 214] },
    ],
  },
  {
    id: 'vec_f3',
    title: 'Katman 2 · C',
    shade: false,
    contour: true,
    stops: [
      { stop: 0.0, color: [28, 185, 68] },
      { stop: 0.18, color: [18, 86, 178] },
      { stop: 0.42, color: [38, 218, 240] },
      { stop: 0.68, color: [248, 248, 220] },
      { stop: 0.88, color: [250, 246, 68] },
      { stop: 1.0, color: [250, 246, 62] },
    ],
  },
  {
    id: 'heat_f1',
    title: 'Katman 3 · A',
    shade: false,
    contour: false,
    stops: [
      { stop: 0.0, color: [24, 88, 240] },
      { stop: 0.22, color: [228, 232, 240] },
      { stop: 0.45, color: [36, 40, 44] },
      { stop: 0.72, color: [52, 176, 188] },
      { stop: 0.92, color: [62, 208, 212] },
      { stop: 1.0, color: [66, 214, 218] },
    ],
  },
  {
    id: 'heat_f2',
    title: 'Katman 3 · B',
    shade: false,
    contour: false,
    stops: [
      { stop: 0.0, color: [24, 96, 220] },
      { stop: 0.22, color: [40, 24, 14] },
      { stop: 0.48, color: [168, 108, 48] },
      { stop: 0.72, color: [245, 198, 128] },
      { stop: 0.92, color: [252, 250, 245] },
      { stop: 1.0, color: [254, 254, 254] },
    ],
  },
  {
    id: 'heat_f3',
    title: 'Katman 3 · C',
    shade: false,
    contour: false,
    stops: [
      { stop: 0.0, color: [220, 32, 32] },
      { stop: 0.16, color: [48, 220, 72] },
      { stop: 0.34, color: [18, 44, 215] },
      { stop: 0.56, color: [232, 238, 245] },
      { stop: 0.76, color: [16, 16, 18] },
      { stop: 0.92, color: [110, 68, 34] },
      { stop: 1.0, color: [104, 62, 30] },
    ],
  },
  {
    id: 'rel_f1',
    title: 'Katman 4 · A',
    shade: true,
    contour: true,
    stops: [
      { stop: 0.0, color: [215, 22, 22] },
      { stop: 0.20, color: [24, 138, 178] },
      { stop: 0.45, color: [245, 230, 32] },
      { stop: 0.75, color: [204, 246, 248] },
      { stop: 1.0, color: [212, 250, 252] },
    ],
  },
  {
    id: 'rel_f2',
    title: 'Katman 4 · B',
    shade: true,
    contour: true,
    stops: [
      { stop: 0.0, color: [225, 28, 28] },
      { stop: 0.16, color: [36, 218, 228] },
      { stop: 0.36, color: [24, 42, 235] },
      { stop: 0.60, color: [52, 58, 72] },
      { stop: 0.85, color: [122, 126, 134] },
      { stop: 1.0, color: [132, 134, 140] },
    ],
  },
  {
    id: 'rel_f3',
    title: 'Katman 4 · C',
    shade: true,
    contour: true,
    stops: [
      { stop: 0.0, color: [224, 24, 20] },
      { stop: 0.16, color: [26, 208, 238] },
      { stop: 0.34, color: [20, 42, 210] },
      { stop: 0.56, color: [16, 16, 18] },
      { stop: 0.78, color: [158, 96, 42] },
      { stop: 0.91, color: [252, 252, 252] },
      { stop: 1.0, color: [255, 255, 255] },
    ],
  },
];

export function sampleRampStops(t: number, stops: RampStop[]): RGB {
  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (clamped >= a.stop && clamped <= b.stop) {
      const f = (clamped - a.stop) / Math.max(1e-6, b.stop - a.stop);
      return [
        Math.round(a.color[0] + (b.color[0] - a.color[0]) * f),
        Math.round(a.color[1] + (b.color[1] - a.color[1]) * f),
        Math.round(a.color[2] + (b.color[2] - a.color[2]) * f),
      ];
    }
  }
  return stops[stops.length - 1].color;
}

export function sampleColorRamp(t: number, rampId: ColorRampId): RGB {
  const stops = COLOR_RAMPS[rampId] || COLOR_RAMPS.surfer;
  return sampleRampStops(t, stops);
}

function sampleOpacityStops(t: number, opacityStops: OpacityStop[]): number {
  const clamped = Math.max(0, Math.min(1, t));
  if (clamped >= 1.0) {
    return opacityStops[opacityStops.length - 1].alpha;
  }
  for (let i = 0; i < opacityStops.length - 1; i++) {
    const a = opacityStops[i];
    const b = opacityStops[i + 1];
    if (b.stop <= a.stop) continue;
    if (clamped >= a.stop && clamped <= b.stop) {
      const f = (clamped - a.stop) / Math.max(1e-9, b.stop - a.stop);
      return a.alpha + (b.alpha - a.alpha) * f;
    }
  }
  return opacityStops[opacityStops.length - 1].alpha;
}

export function sampleColorRampAlpha(t: number, rampId: ColorRampId): number {
  if (rampId === 'surfer') {
    return sampleOpacityStops(t, SURFER_CLR_OPACITY_STOPS);
  }
  if (rampId === 'ak1') {
    return sampleOpacityStops(t, AK1_CLR_OPACITY_STOPS);
  }
  return 1.0;
}

// ============================================================================
// SURFER GridData: DupMethod=13 (Average) + Algorithm=2 (Ordinary Kriging)
// SearchEnable=True, SearchNumSectors=1, SearchMaxData=64, Linear Variogram
// ============================================================================

function deduplicateAverage(points: SamplePoint[]): SamplePoint[] {
  const map = new Map<string, { x: number; y: number; sumZ: number; count: number }>();
  for (const p of points) {
    const key = `${p.x.toFixed(6)}_${p.y.toFixed(6)}`;
    const existing = map.get(key);
    if (existing) {
      existing.sumZ += p.z;
      existing.count += 1;
    } else {
      map.set(key, { x: p.x, y: p.y, sumZ: p.z, count: 1 });
    }
  }
  return Array.from(map.values()).map((d) => ({
    x: d.x,
    y: d.y,
    z: d.sumZ / d.count,
  }));
}

function factorLU(A: Float64Array, n: number): Int32Array | null {
  const piv = new Int32Array(n);
  for (let i = 0; i < n; i++) piv[i] = i;

  for (let col = 0; col < n; col++) {
    let pivotRow = col;
    let maxVal = Math.abs(A[col * n + col]);
    for (let r = col + 1; r < n; r++) {
      const v = Math.abs(A[r * n + col]);
      if (v > maxVal) {
        maxVal = v;
        pivotRow = r;
      }
    }
    if (maxVal < 1e-12) return null;

    if (pivotRow !== col) {
      const cOff = col * n;
      const pOff = pivotRow * n;
      for (let c = 0; c < n; c++) {
        const tmp = A[cOff + c];
        A[cOff + c] = A[pOff + c];
        A[pOff + c] = tmp;
      }
      const tp = piv[col];
      piv[col] = piv[pivotRow];
      piv[pivotRow] = tp;
    }

    const cOff = col * n;
    const diag = A[cOff + col];
    for (let r = col + 1; r < n; r++) {
      const rOff = r * n;
      const factor = A[rOff + col] / diag;
      A[rOff + col] = factor;
      if (Math.abs(factor) < 1e-15) continue;
      for (let c = col + 1; c < n; c++) {
        A[rOff + c] -= factor * A[cOff + c];
      }
    }
  }

  return piv;
}

function solveWithLU(
  LU: Float64Array,
  piv: Int32Array,
  b: Float64Array,
  x: Float64Array,
  n: number
): void {
  for (let i = 0; i < n; i++) x[i] = b[piv[i]];
  for (let i = 0; i < n; i++) {
    let sum = x[i];
    const iOff = i * n;
    for (let j = 0; j < i; j++) {
      sum -= LU[iOff + j] * x[j];
    }
    x[i] = sum;
  }
  for (let i = n - 1; i >= 0; i--) {
    let sum = x[i];
    const iOff = i * n;
    for (let j = i + 1; j < n; j++) {
      sum -= LU[iOff + j] * x[j];
    }
    x[i] = sum / LU[iOff + i];
  }
}

interface KrigingGridSpec {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  cols: number;
  rows: number;
  cosZone?: number;
}

function computeSurferKrigingInternal(
  rawPoints: SamplePoint[],
  cols = 100,
  rows = 100,
  searchMaxData = 64,
  gridSpec?: KrigingGridSpec,
  useFloat64 = false
): { valuesF32?: Float32Array; valuesF64?: Float64Array; minX: number; maxX: number; minY: number; maxY: number } {
  const pts = deduplicateAverage(rawPoints);
  let minX = gridSpec ? gridSpec.minX : Infinity,
    maxX = gridSpec ? gridSpec.maxX : -Infinity,
    minY = gridSpec ? gridSpec.minY : Infinity,
    maxY = gridSpec ? gridSpec.maxY : -Infinity;
  if (!gridSpec) {
    for (const p of pts) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }

  const outCols = gridSpec ? gridSpec.cols : cols;
  const outRows = gridSpec ? gridSpec.rows : rows;
  const cosScale = gridSpec?.cosZone ?? 1.0;

  const spanX = Math.max(1e-8, maxX - minX);
  const spanY = Math.max(1e-8, maxY - minY);
  const span = Math.max(spanX * cosScale, spanY);
  const nTotal = pts.length;

  const pxArr = new Float64Array(nTotal);
  const pyArr = new Float64Array(nTotal);
  const pzArr = new Float64Array(nTotal);
  for (let i = 0; i < nTotal; i++) {
    pxArr[i] = ((pts[i].x - minX) * cosScale) / span;
    pyArr[i] = (pts[i].y - minY) / span;
    pzArr[i] = pts[i].z;
  }

  const k = Math.min(searchMaxData, nTotal);
  const dim = k + 1;
  const rhs = new Float64Array(dim);
  const weights = new Float64Array(dim);
  const sortedK = new Int32Array(k);
  const luCache = new Map<string, { LU: Float64Array; piv: Int32Array | null }>();

  const values = useFloat64
    ? new Float64Array(outRows * outCols)
    : new Float32Array(outRows * outCols);
  const normW = Math.max(1e-9, (spanX * cosScale) / span);
  const normH = Math.max(1e-9, spanY / span);

  // Use spatial grid buckets when N > 400 so 12k+ dense points (e.g. Fergani Pro VERI 2 0.5m) run in ~100ms with <5MB RAM
  const useBuckets = nTotal > 400;
  const bCols = useBuckets ? Math.max(8, Math.min(48, Math.round(Math.sqrt(nTotal / 10)))) : 1;
  const bRows = useBuckets ? Math.max(8, Math.min(48, Math.round(Math.sqrt(nTotal / 10)))) : 1;
  const cellW = normW / bCols;
  const cellH = normH / bRows;
  const buckets: number[][] | null = useBuckets ? Array.from({ length: bCols * bRows }, () => []) : null;

  if (buckets) {
    for (let i = 0; i < nTotal; i++) {
      const bc = Math.max(0, Math.min(bCols - 1, Math.floor(pxArr[i] / cellW)));
      const br = Math.max(0, Math.min(bRows - 1, Math.floor(pyArr[i] / cellH)));
      buckets[br * bCols + bc].push(i);
    }
  }

  const candIdx = new Int32Array(nTotal);
  const candD2 = new Float64Array(nTotal);

  for (let r = 0; r < outRows; r++) {
    const gy = ((r / Math.max(1, outRows - 1)) * spanY) / span;
    const gBr = useBuckets ? Math.max(0, Math.min(bRows - 1, Math.floor(gy / cellH))) : 0;
    for (let c = 0; c < outCols; c++) {
      const gx = ((c / Math.max(1, outCols - 1)) * spanX * cosScale) / span;
      const gBc = useBuckets ? Math.max(0, Math.min(bCols - 1, Math.floor(gx / cellW))) : 0;

      let exactIdx = -1;
      let candCount = 0;

      if (!buckets) {
        for (let i = 0; i < nTotal; i++) {
          const dx = pxArr[i] - gx;
          const dy = pyArr[i] - gy;
          const d2 = dx * dx + dy * dy;
          if (d2 < 1e-16) {
            exactIdx = i;
            break;
          }
          candIdx[candCount] = i;
          candD2[candCount] = d2;
          candCount++;
        }
      } else {
        const maxRing = Math.max(bCols, bRows);
        let kthD2Bound = Infinity;

        for (let ring = 0; ring <= maxRing; ring++) {
          const rLo = Math.max(0, gBr - ring);
          const rHi = Math.min(bRows - 1, gBr + ring);
          const cLo = Math.max(0, gBc - ring);
          const cHi = Math.min(bCols - 1, gBc + ring);

          for (let br = rLo; br <= rHi; br++) {
            for (let bc = cLo; bc <= cHi; bc++) {
              if (ring > 0 && br > gBr - ring && br < gBr + ring && bc > gBc - ring && bc < gBc + ring) {
                continue;
              }
              const list = buckets[br * bCols + bc];
              for (let m = 0; m < list.length; m++) {
                const idx = list[m];
                const dx = pxArr[idx] - gx;
                const dy = pyArr[idx] - gy;
                const d2 = dx * dx + dy * dy;
                if (d2 < 1e-16) {
                  exactIdx = idx;
                  break;
                }
                candIdx[candCount] = idx;
                candD2[candCount] = d2;
                candCount++;
              }
              if (exactIdx !== -1) break;
            }
            if (exactIdx !== -1) break;
          }
          if (exactIdx !== -1) break;

          if (candCount >= k) {
            // Minimum possible distance squared to any cell in ring + 1
            const nextRing = ring + 1;
            let minOutsideDist = Infinity;
            if (gBc - nextRing >= 0) {
              const distLeft = gx - (gBc - nextRing + 1) * cellW;
              if (distLeft < minOutsideDist) minOutsideDist = distLeft;
            }
            if (gBc + nextRing < bCols) {
              const distRight = (gBc + nextRing) * cellW - gx;
              if (distRight < minOutsideDist) minOutsideDist = distRight;
            }
            if (gBr - nextRing >= 0) {
              const distBottom = gy - (gBr - nextRing + 1) * cellH;
              if (distBottom < minOutsideDist) minOutsideDist = distBottom;
            }
            if (gBr + nextRing < bRows) {
              const distTop = (gBr + nextRing) * cellH - gy;
              if (distTop < minOutsideDist) minOutsideDist = distTop;
            }
            const nextRingMinD2 = minOutsideDist === Infinity ? Infinity : Math.max(0, minOutsideDist) ** 2;

            // Find current k-th smallest d2 among candidates when we might stop
            if (ring >= maxRing || nextRingMinD2 > 0) {
              for (let i = 0; i < k; i++) {
                let minPos = i;
                let minD = candD2[i];
                for (let j = i + 1; j < candCount; j++) {
                  if (candD2[j] < minD) {
                    minD = candD2[j];
                    minPos = j;
                  }
                }
                if (minPos !== i) {
                  const tmpI = candIdx[i];
                  candIdx[i] = candIdx[minPos];
                  candIdx[minPos] = tmpI;
                  const tmpD = candD2[i];
                  candD2[i] = candD2[minPos];
                  candD2[minPos] = tmpD;
                }
              }
              kthD2Bound = candD2[k - 1];
              if (kthD2Bound <= nextRingMinD2) {
                break;
              }
            }
          }
        }
      }

      if (exactIdx !== -1) {
        values[r * outCols + c] = pzArr[exactIdx];
        continue;
      }

      if (k < candCount && !buckets) {
        for (let i = 0; i < k; i++) {
          let minPos = i;
          let minD = candD2[i];
          for (let j = i + 1; j < candCount; j++) {
            if (candD2[j] < minD) {
              minD = candD2[j];
              minPos = j;
            }
          }
          if (minPos !== i) {
            const tmpI = candIdx[i];
            candIdx[i] = candIdx[minPos];
            candIdx[minPos] = tmpI;
            const tmpD = candD2[i];
            candD2[i] = candD2[minPos];
            candD2[minPos] = tmpD;
          }
        }
      }

      const activeK = Math.min(k, candCount);
      for (let i = 0; i < activeK; i++) sortedK[i] = candIdx[i];
      if (activeK < k) {
        for (let i = activeK; i < k; i++) sortedK[i] = candIdx[0];
      }
      sortedK.subarray(0, activeK).sort();

      const cacheKey = activeK === nTotal ? 'ALL' : sortedK.subarray(0, activeK).join(',');
      let entry = luCache.get(cacheKey);
      if (!entry) {
        const effDim = activeK + 1;
        const LU = new Float64Array(effDim * effDim);
        for (let i = 0; i < activeK; i++) {
          const idxI = sortedK[i];
          const xi = pxArr[idxI];
          const yi = pyArr[idxI];
          const rowOff = i * effDim;
          for (let j = i; j < activeK; j++) {
            const idxJ = sortedK[j];
            const v = i === j ? 0 : -Math.hypot(xi - pxArr[idxJ], yi - pyArr[idxJ]);
            LU[rowOff + j] = v;
            LU[j * effDim + i] = v;
          }
          LU[rowOff + activeK] = 1.0;
          LU[activeK * effDim + i] = 1.0;
        }
        LU[activeK * effDim + activeK] = 0.0;
        const piv = factorLU(LU, effDim);
        entry = { LU, piv };
        if (luCache.size > 900) luCache.clear();
        luCache.set(cacheKey, entry);
      }

      if (entry.piv) {
        const effDim = activeK + 1;
        for (let i = 0; i < activeK; i++) {
          const idxI = sortedK[i];
          rhs[i] = -Math.hypot(pxArr[idxI] - gx, pyArr[idxI] - gy);
        }
        rhs[activeK] = 1.0;
        solveWithLU(entry.LU, entry.piv, rhs, weights, effDim);
        let zVal = 0;
        for (let i = 0; i < activeK; i++) {
          zVal += weights[i] * pzArr[sortedK[i]];
        }
        values[r * outCols + c] = zVal;
      } else {
        values[r * outCols + c] = pzArr[candIdx[0]];
      }
    }
  }

  return useFloat64
    ? { valuesF64: values as Float64Array, minX, maxX, minY, maxY }
    : { valuesF32: values as Float32Array, minX, maxX, minY, maxY };
}

function computeSurferKrigingGrid(
  rawPoints: SamplePoint[],
  cols = 100,
  rows = 100,
  searchMaxData = 64,
  gridSpec?: KrigingGridSpec
): { values: Float32Array; minX: number; maxX: number; minY: number; maxY: number } {
  const res = computeSurferKrigingInternal(rawPoints, cols, rows, searchMaxData, gridSpec, false);
  return {
    values: res.valuesF32!,
    minX: res.minX,
    maxX: res.maxX,
    minY: res.minY,
    maxY: res.maxY,
  };
}

// ============================================================================
// EXACT SURFER GridFilter IMPLEMENTATIONS (EdgeOp=6 -> EdgeFill=0, BlankOp=4)
// Filter 60: srfFilterThresholdAvg
// Filter 59: srfFilterMedianDiff (NumPasses=12)
// Filter 51: srfFilterLowerQuartile (25th percentile)
// Filter 49: srfFilterEmbNortheast (Northeast Embossing)
// Filter 52: srfFilterMedian (50th percentile)
// Filter 54: srfFilterMax (100th percentile)
// ============================================================================

function getEdgeReplicate(arr: Float32Array, cols: number, rows: number, r: number, c: number): number {
  const rr = r < 0 ? 0 : r >= rows ? rows - 1 : r;
  const cc = c < 0 ? 0 : c >= cols ? cols - 1 : c;
  return arr[rr * cols + cc];
}

function applyFilter60ThresholdAvg(
  src: Float32Array,
  cols: number,
  rows: number,
  threshold: number,
  size = 5
): Float32Array {
  const rad = Math.floor(size / 2);
  const denom = size * size - 1;
  const out = new Float32Array(src);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          if (dr === 0 && dc === 0) continue;
          sum += getEdgeReplicate(src, cols, rows, r + dr, c + dc);
        }
      }
      const avg = sum / denom;
      const center = src[r * cols + c];
      if (Math.abs(center - avg) > threshold) {
        out[r * cols + c] = avg;
      }
    }
  }
  return out;
}

function applyFilter59MedianDiff(
  src: Float32Array,
  cols: number,
  rows: number,
  passes = 12,
  size = 5
): Float32Array {
  const rad = Math.floor(size / 2);
  const winLen = size * size;
  const mid = Math.floor(winLen / 2);
  const buf = new Float64Array(winLen);
  let curr = new Float32Array(src);
  let next = new Float32Array(src.length);

  for (let p = 0; p < passes; p++) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let idx = 0;
        for (let dr = -rad; dr <= rad; dr++) {
          for (let dc = -rad; dc <= rad; dc++) {
            buf[idx++] = getEdgeReplicate(curr, cols, rows, r + dr, c + dc);
          }
        }
        buf.sort();
        next[r * cols + c] = curr[r * cols + c] - buf[mid];
      }
    }
    const tmp = curr;
    curr = next;
    next = tmp;
  }

  return curr;
}

function applyOrderStatFilter(
  src: Float32Array,
  cols: number,
  rows: number,
  size: number,
  quantile: number // 0.25 = Filter 51 (Lower Quartile), 0.5 = Filter 52 (Median), 1.0 = Filter 54 (Max)
): Float32Array {
  const rad = Math.floor(size / 2);
  const winLen = size * size;
  const pos = Math.min(winLen - 1, Math.max(0, Math.round(quantile * (winLen - 1))));
  const buf = new Float64Array(winLen);
  const out = new Float32Array(src.length);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let idx = 0;
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          buf[idx++] = getEdgeReplicate(src, cols, rows, r + dr, c + dc);
        }
      }
      buf.sort();
      out[r * cols + c] = buf[pos];
    }
  }
  return out;
}

function applyFilter49EmbNortheast(
  src: Float32Array,
  cols: number,
  rows: number,
  size: number
): Float32Array {
  // Surfer Embossing Northeast directional kernel preserving mean bias
  const rad = Math.floor(size / 2);
  const out = new Float32Array(src.length);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          // row 0 is South (-y), row+ is North (+y); col+ is East (+x)
          const dir = dr + dc;
          const weight = dr === 0 && dc === 0 ? 1 : dir > 0 ? 1 : dir < 0 ? -1 : 0;
          sum += weight * getEdgeReplicate(src, cols, rows, r + dr, c + dc);
        }
      }
      out[r * cols + c] = sum;
    }
  }
  return out;
}

// High-precision Float64 Surfer GridFilter pipeline (for dense Terrarium / Fergani V3 grids)
function getEdgeReplicateF64(arr: Float64Array, cols: number, rows: number, r: number, c: number): number {
  const rr = r < 0 ? 0 : r >= rows ? rows - 1 : r;
  const cc = c < 0 ? 0 : c >= cols ? cols - 1 : c;
  return arr[rr * cols + cc];
}

function getEdgeLinearExtrapF64(arr: Float64Array, cols: number, rows: number, r: number, c: number): number {
  if (r >= 0 && r < rows && c >= 0 && c < cols) return arr[r * cols + c];
  const rr = r < 0 ? 0 : r >= rows ? rows - 1 : r;
  const cc = c < 0 ? 0 : c >= cols ? cols - 1 : c;
  const mr = r < 0 ? -r : r >= rows ? 2 * rows - 2 - r : r;
  const mc = c < 0 ? -c : c >= cols ? 2 * cols - 2 - c : c;
  const cMr = mr < 0 ? 0 : mr >= rows ? rows - 1 : mr;
  const cMc = mc < 0 ? 0 : mc >= cols ? cols - 1 : mc;
  return 2 * arr[rr * cols + cc] - arr[cMr * cols + cMc];
}

function applyFilter60ThresholdAvgF64(
  src: Float64Array,
  cols: number,
  rows: number,
  threshold: number,
  size = 5
): Float64Array {
  const rad = Math.floor(size / 2);
  const denom = size * size - 1;
  const out = new Float64Array(src);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          if (dr === 0 && dc === 0) continue;
          sum += getEdgeReplicateF64(src, cols, rows, r + dr, c + dc);
        }
      }
      const avg = sum / denom;
      if (Math.abs(src[r * cols + c] - avg) > threshold) {
        out[r * cols + c] = avg;
      }
    }
  }
  return out;
}

function applyFilter59MedianDiffF64(
  src: Float64Array,
  cols: number,
  rows: number,
  passes = 12,
  size = 5
): Float64Array {
  const rad = Math.floor(size / 2);
  const winLen = size * size;
  const mid = Math.floor(winLen / 2);
  const buf = new Float64Array(winLen);
  let curr = new Float64Array(src);
  let next = new Float64Array(src.length);

  for (let p = 0; p < passes; p++) {
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        let idx = 0;
        for (let dr = -rad; dr <= rad; dr++) {
          for (let dc = -rad; dc <= rad; dc++) {
            buf[idx++] = getEdgeLinearExtrapF64(curr, cols, rows, r + dr, c + dc);
          }
        }
        buf.sort();
        next[r * cols + c] = curr[r * cols + c] - buf[mid];
      }
    }
    const tmp = curr;
    curr = next;
    next = tmp;
  }

  return curr;
}

function applyOrderStatFilterF64(
  src: Float64Array,
  cols: number,
  rows: number,
  size: number,
  quantile: number
): Float64Array {
  const rad = Math.floor(size / 2);
  const winLen = size * size;
  const pos = Math.min(winLen - 1, Math.max(0, Math.round(quantile * (winLen - 1))));
  const buf = new Float64Array(winLen);
  const out = new Float64Array(src.length);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let idx = 0;
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          buf[idx++] = getEdgeReplicateF64(src, cols, rows, r + dr, c + dc);
        }
      }
      buf.sort();
      out[r * cols + c] = buf[pos];
    }
  }
  return out;
}

function applyFilter49EmbNortheastF64(
  src: Float64Array,
  cols: number,
  rows: number,
  size: number
): Float64Array {
  const rad = Math.floor(size / 2);
  const out = new Float64Array(src.length);

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      for (let dr = -rad; dr <= rad; dr++) {
        for (let dc = -rad; dc <= rad; dc++) {
          const dir = dr + dc;
          const weight = dr === 0 && dc === 0 ? 1 : dir > 0 ? 1 : dir < 0 ? -1 : 0;
          sum += weight * getEdgeReplicateF64(src, cols, rows, r + dr, c + dc);
        }
      }
      out[r * cols + c] = sum;
    }
  }
  return out;
}

function computeStats(
  values: Float32Array,
  cols: number,
  rows: number,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  isGeographic: boolean,
  unit: string,
  ignoreEdgeForDisplay: boolean
): GridBounds {
  let minZ = Infinity;
  let maxZ = -Infinity;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v < minZ) minZ = v;
    if (v > maxZ) maxZ = v;
    sum += v;
  }
  const meanZ = sum / values.length;
  let sqSum = 0;
  for (let i = 0; i < values.length; i++) {
    const d = values[i] - meanZ;
    sqSum += d * d;
  }
  const stdZ = Math.sqrt(sqSum / values.length);

  let displayMinZ = minZ;
  let displayMaxZ = maxZ;

  if (ignoreEdgeForDisplay && cols > 16 && rows > 16) {
    // Compute interior range excluding outer EdgeFill ring so 1-2 corner spikes don't wash out anomaly contrast
    const margin = 4;
    let iMin = Infinity;
    let iMax = -Infinity;
    for (let r = margin; r < rows - margin; r++) {
      for (let c = margin; c < cols - margin; c++) {
        const v = values[r * cols + c];
        if (v < iMin) iMin = v;
        if (v > iMax) iMax = v;
      }
    }
    if (iMax > iMin) {
      displayMinZ = iMin;
      displayMaxZ = iMax;
    }
  }

  return {
    minX,
    maxX,
    minY,
    maxY,
    minZ,
    maxZ,
    displayMinZ,
    displayMaxZ,
    meanZ,
    stdZ,
    isGeographic,
    unit,
  };
}

// ============================================================================
// MARCHING SQUARES CONTOUR EXTRACTION
// ============================================================================

export function extractContours(
  values: Float32Array,
  cols: number,
  rows: number,
  minZ: number,
  maxZ: number,
  numLevels = 12,
  forceFullRes = false
): ContourLine[] {
  const span = maxZ - minZ;
  if (span <= 1e-8) return [];

  const step = !forceFullRes && cols > 180 ? Math.max(1, Math.floor(cols / 140)) : 1;
  const contours: ContourLine[] = [];
  for (let l = 1; l <= numLevels; l++) {
    const level = minZ + (l / (numLevels + 1)) * span;
    const segments: Array<[number, number, number, number]> = [];

    for (let r = 0; r < rows - step; r += step) {
      const rNext = Math.min(rows - 1, r + step);
      for (let c = 0; c < cols - step; c += step) {
        const cNext = Math.min(cols - 1, c + step);
        const z0 = values[r * cols + c];
        const z1 = values[r * cols + cNext];
        const z2 = values[rNext * cols + cNext];
        const z3 = values[rNext * cols + c];

        const b0 = z0 >= level ? 1 : 0;
        const b1 = z1 >= level ? 2 : 0;
        const b2 = z2 >= level ? 4 : 0;
        const b3 = z3 >= level ? 8 : 0;
        const state = b0 | b1 | b2 | b3;
        if (state === 0 || state === 15) continue;

        const interp = (va: number, vb: number) => {
          const d = vb - va;
          if (Math.abs(d) < 1e-10) return 0.5;
          return Math.max(0, Math.min(1, (level - va) / d));
        };

        const nx = (x: number) => x / (cols - 1);
        const ny = (y: number) => y / (rows - 1);

        const eBottom: [number, number] = [nx(c + interp(z0, z1) * (cNext - c)), ny(r)];
        const eRight: [number, number] = [nx(cNext), ny(r + interp(z1, z2) * (rNext - r))];
        const eTop: [number, number] = [nx(c + interp(z3, z2) * (cNext - c)), ny(rNext)];
        const eLeft: [number, number] = [nx(c), ny(r + interp(z0, z3) * (rNext - r))];

        const addSeg = (p1: [number, number], p2: [number, number]) => {
          segments.push([p1[0], p1[1], p2[0], p2[1]]);
        };

        switch (state) {
          case 1:
          case 14:
            addSeg(eLeft, eBottom);
            break;
          case 2:
          case 13:
            addSeg(eBottom, eRight);
            break;
          case 3:
          case 12:
            addSeg(eLeft, eRight);
            break;
          case 4:
          case 11:
            addSeg(eRight, eTop);
            break;
          case 5:
            addSeg(eLeft, eTop);
            addSeg(eBottom, eRight);
            break;
          case 6:
          case 9:
            addSeg(eBottom, eTop);
            break;
          case 7:
          case 8:
            addSeg(eLeft, eTop);
            break;
          case 10:
            addSeg(eLeft, eBottom);
            addSeg(eRight, eTop);
            break;
        }
      }
    }

    if (segments.length > 0) {
      contours.push({ level, segments });
    }
  }
  return contours;
}

// ============================================================================
// FULL SILENT SURFER DUAL PIPELINE EXECUTOR (Exact surfer_galilo.py port)
// ============================================================================

function cropFloat32Grid(
  src: Float32Array,
  fullCols: number,
  colOffset: number,
  rowOffset: number,
  outCols: number,
  outRows: number
): Float32Array {
  if (colOffset === 0 && rowOffset === 0 && outCols === fullCols && src.length === outCols * outRows) {
    return src;
  }
  const out = new Float32Array(outCols * outRows);
  for (let r = 0; r < outRows; r++) {
    const srcStart = (r + rowOffset) * fullCols + colOffset;
    out.set(src.subarray(srcStart, srcStart + outCols), r * outCols);
  }
  return out;
}

export interface SurferPipelineOptions {
  exactSurferGrid?: boolean;
  pregridded?: {
    cols: number;
    rows: number;
    values: Float32Array;
  };
  sensorMode?: 'terrain' | 'geophysical';
  deviceKind?: 'matrix' | 'gpr_2d' | 'gpr_3d' | 'sensor_3d' | 'surface';
  unitLabel?: string;
  volumetricSamples?: Array<{ x: number; y: number; depthM: number; value: number }>;
}

function resamplePregriddedBilinear(
  src: Float32Array,
  srcCols: number,
  srcRows: number,
  dstCols: number,
  dstRows: number
): Float32Array {
  if (srcCols === dstCols && srcRows === dstRows && src.length === dstCols * dstRows) {
    return Float32Array.from(src);
  }
  const out = new Float32Array(dstCols * dstRows);
  for (let r = 0; r < dstRows; r++) {
    const fy = dstRows > 1 ? (r / (dstRows - 1)) * (srcRows - 1) : 0;
    const r0 = Math.floor(fy);
    const r1 = Math.min(srcRows - 1, r0 + 1);
    const ty = fy - r0;
    for (let c = 0; c < dstCols; c++) {
      const fx = dstCols > 1 ? (c / (dstCols - 1)) * (srcCols - 1) : 0;
      const c0 = Math.floor(fx);
      const c1 = Math.min(srcCols - 1, c0 + 1);
      const tx = fx - c0;

      const v00 = src[r0 * srcCols + c0];
      const v10 = src[r0 * srcCols + c1];
      const v01 = src[r1 * srcCols + c0];
      const v11 = src[r1 * srcCols + c1];
      const a = v00 * (1 - tx) + v10 * tx;
      const b = v01 * (1 - tx) + v11 * tx;
      out[r * dstCols + c] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}

function applyBoxSmooth(src: Float32Array, cols: number, rows: number, rad: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let r = 0; r < rows; r++) {
    const r0 = Math.max(0, r - rad);
    const r1 = Math.min(rows - 1, r + rad);
    for (let c = 0; c < cols; c++) {
      const c0 = Math.max(0, c - rad);
      const c1 = Math.min(cols - 1, c + rad);
      let sum = 0;
      let cnt = 0;
      for (let rr = r0; rr <= r1; rr++) {
        for (let cc = c0; cc <= c1; cc++) {
          sum += src[rr * cols + cc];
          cnt++;
        }
      }
      out[r * cols + c] = sum / Math.max(1, cnt);
    }
  }
  return out;
}

function applyGaussian3x3(src: Float32Array, cols: number, rows: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      let wSum = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const w = dr === 0 && dc === 0 ? 4 : dr === 0 || dc === 0 ? 2 : 1;
          sum += w * getEdgeReplicate(src, cols, rows, r + dr, c + dc);
          wSum += w;
        }
      }
      out[r * cols + c] = sum / wSum;
    }
  }
  return out;
}

function applyHorizontalGradMagnitude(src: Float32Array, cols: number, rows: number): Float32Array {
  const out = new Float32Array(src.length);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const dx =
        getEdgeReplicate(src, cols, rows, r, c + 1) -
        getEdgeReplicate(src, cols, rows, r, c - 1);
      const dy =
        getEdgeReplicate(src, cols, rows, r + 1, c) -
        getEdgeReplicate(src, cols, rows, r - 1, c);
      out[r * cols + c] = Math.hypot(dx, dy) * 0.5;
    }
  }
  return out;
}

function buildVolumetricDeviceData(
  samples: Array<{ x: number; y: number; depthM: number; value: number }>,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number,
  unitLabel?: string
): VolumetricDeviceData | undefined {
  if (samples.length < 6) return undefined;
  const nx = 44;
  const ny = 44;
  const nz = 26;
  const total = nx * ny * nz;

  let maxD = 0;
  for (let i = 0; i < samples.length; i++) {
    if (samples[i].depthM > maxD) maxD = samples[i].depthM;
  }
  const maxDepthM = Math.max(2, Math.ceil(maxD * 10) / 10);

  // Per-depth-slice median removal keeps true anomalies crisp across GPR strata and Voxler CSVs
  const layerBuckets = new Map<number, number[]>();
  for (let i = 0; i < samples.length; i++) {
    const iz = Math.min(nz - 1, Math.max(0, Math.round((samples[i].depthM / maxDepthM) * (nz - 1))));
    const arr = layerBuckets.get(iz);
    if (arr) arr.push(samples[i].value);
    else layerBuckets.set(iz, [samples[i].value]);
  }
  const allSorted = samples.map((s) => s.value).sort((a, b) => a - b);
  const globalMed = allSorted[Math.floor(allSorted.length * 0.5)] ?? 0;

  const layerMeds = new Float64Array(nz);
  for (let iz = 0; iz < nz; iz++) {
    const arr = layerBuckets.get(iz);
    if (arr && arr.length >= 9) {
      arr.sort((a, b) => a - b);
      layerMeds[iz] = arr[Math.floor(arr.length * 0.5)] ?? globalMed;
    } else {
      layerMeds[iz] = globalMed;
    }
  }

  const acc = new Float64Array(total);
  const wAcc = new Float64Array(total);
  const spanX = Math.max(1e-9, maxX - minX);
  const spanY = Math.max(1e-9, maxY - minY);

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const u = Math.max(0, Math.min(1, (s.x - minX) / spanX));
    const v = Math.max(0, Math.min(1, (s.y - minY) / spanY));
    const w = Math.max(0, Math.min(1, s.depthM / maxDepthM));

    const fx = u * (nx - 1);
    const fy = v * (ny - 1);
    const fz = w * (nz - 1);

    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    const z0 = Math.floor(fz);
    const x1 = Math.min(nx - 1, x0 + 1);
    const y1 = Math.min(ny - 1, y0 + 1);
    const z1 = Math.min(nz - 1, z0 + 1);
    const tx = fx - x0;
    const ty = fy - y0;
    const tz = fz - z0;

    const izNearest = Math.min(nz - 1, Math.max(0, Math.round(fz)));
    const val = s.value - layerMeds[izNearest];

    const splat = (ix: number, iy: number, iz: number, weight: number) => {
      if (weight <= 1e-6) return;
      const idx = iz * ny * nx + iy * nx + ix;
      acc[idx] += val * weight;
      wAcc[idx] += weight;
    };

    splat(x0, y0, z0, (1 - tx) * (1 - ty) * (1 - tz));
    splat(x1, y0, z0, tx * (1 - ty) * (1 - tz));
    splat(x0, y1, z0, (1 - tx) * ty * (1 - tz));
    splat(x1, y1, z0, tx * ty * (1 - tz));
    splat(x0, y0, z1, (1 - tx) * (1 - ty) * tz);
    splat(x1, y0, z1, tx * (1 - ty) * tz);
    splat(x0, y1, z1, (1 - tx) * ty * tz);
    splat(x1, y1, z1, tx * ty * tz);
  }

  let gridVals = new Float32Array(total);
  let filled = new Uint8Array(total);
  let missingCount = 0;
  for (let i = 0; i < total; i++) {
    if (wAcc[i] > 1e-7) {
      gridVals[i] = acc[i] / wAcc[i];
      filled[i] = 1;
    } else {
      missingCount++;
    }
  }

  // Smoothly diffuse across missing voxels for sparse transect lines (e.g. 3D GPR B-scan lines)
  let pass = 0;
  while (missingCount > 0 && pass < 10) {
    pass++;
    const nextVals = Float32Array.from(gridVals);
    const nextFilled = Uint8Array.from(filled);
    let remaining = 0;
    for (let iz = 0; iz < nz; iz++) {
      for (let iy = 0; iy < ny; iy++) {
        for (let ix = 0; ix < nx; ix++) {
          const idx = iz * ny * nx + iy * nx + ix;
          if (filled[idx]) continue;
          let sVal = 0;
          let sCnt = 0;
          if (ix > 0 && filled[idx - 1]) { sVal += gridVals[idx - 1]; sCnt++; }
          if (ix < nx - 1 && filled[idx + 1]) { sVal += gridVals[idx + 1]; sCnt++; }
          if (iy > 0 && filled[idx - nx]) { sVal += gridVals[idx - nx]; sCnt++; }
          if (iy < ny - 1 && filled[idx + nx]) { sVal += gridVals[idx + nx]; sCnt++; }
          if (iz > 0 && filled[idx - nx * ny]) { sVal += gridVals[idx - nx * ny]; sCnt++; }
          if (iz < nz - 1 && filled[idx + nx * ny]) { sVal += gridVals[idx + nx * ny]; sCnt++; }
          if (sCnt > 0) {
            nextVals[idx] = sVal / sCnt;
            nextFilled[idx] = 1;
          } else {
            remaining++;
          }
        }
      }
    }
    gridVals = nextVals;
    filled = nextFilled;
    missingCount = remaining;
  }

  let maxAbs = 0;
  for (let i = 0; i < total; i++) {
    const a = Math.abs(gridVals[i]);
    if (a > maxAbs) maxAbs = a;
  }
  const normScale = maxAbs > 1e-7 ? 1 / maxAbs : 1;
  for (let i = 0; i < total; i++) {
    gridVals[i] = Math.max(-1, Math.min(1, gridVals[i] * normScale));
  }

  return {
    nx,
    ny,
    nz,
    maxDepthM,
    values: gridVals,
    unitLabel,
  };
}

export function runSurferDualBackgroundPipeline(
  rawPoints: SamplePoint[],
  sourceName: string,
  sourceType: 'galilo' | 'file' | 'kml',
  isGeographic: boolean,
  elevationSource?: string,
  worldConfig?: WorldGridConfig,
  options?: SurferPipelineOptions
): SurferBackgroundSuite {
  const t0 = performance.now();

  let fullCols = 100;
  let fullRows = 100;
  let outCols = 100;
  let outRows = 100;
  let cropColOffset = 0;
  let cropRowOffset = 0;
  let gridSpec: KrigingGridSpec | undefined;

  let minX = 0,
    maxX = 0,
    minY = 0,
    maxY = 0;

  const isGeophysicalMode = options?.sensorMode === 'geophysical';
  const hasPregridded = Boolean(options?.pregridded && !worldConfig);
  const useExactSurferF64 = Boolean(options?.exactSurferGrid && !worldConfig && !hasPregridded);

  if (worldConfig) {
    const { targetBounds, cellLatDeg, cellLonDeg, padCells, cosZone } = worldConfig;
    const cMin = Math.floor(targetBounds.minX / cellLonDeg);
    const cMax = Math.ceil(targetBounds.maxX / cellLonDeg);
    const rMin = Math.floor(targetBounds.minY / cellLatDeg);
    const rMax = Math.ceil(targetBounds.maxY / cellLatDeg);

    const padCMin = cMin - padCells;
    const padCMax = cMax + padCells;
    const padRMin = rMin - padCells;
    const padRMax = rMax + padCells;

    outCols = Math.max(4, cMax - cMin + 1);
    outRows = Math.max(4, rMax - rMin + 1);
    fullCols = padCMax - padCMin + 1;
    fullRows = padRMax - padRMin + 1;
    cropColOffset = padCells;
    cropRowOffset = padCells;

    minX = cMin * cellLonDeg;
    maxX = cMax * cellLonDeg;
    minY = rMin * cellLatDeg;
    maxY = rMax * cellLatDeg;

    gridSpec = {
      minX: padCMin * cellLonDeg,
      maxX: padCMax * cellLonDeg,
      minY: padRMin * cellLatDeg,
      maxY: padRMax * cellLatDeg,
      cols: fullCols,
      rows: fullRows,
      cosZone,
    };
  } else if (useExactSurferF64 || hasPregridded || isGeophysicalMode) {
    let bMinX = Infinity,
      bMaxX = -Infinity,
      bMinY = Infinity,
      bMaxY = -Infinity;
    for (const p of rawPoints) {
      if (p.x < bMinX) bMinX = p.x;
      if (p.x > bMaxX) bMaxX = p.x;
      if (p.y < bMinY) bMinY = p.y;
      if (p.y > bMaxY) bMaxY = p.y;
    }
    const spanX = Math.max(1e-8, bMaxX - bMinX);
    const spanY = Math.max(1e-8, bMaxY - bMinY);
    const cosZone = isGeographic
      ? Math.max(0.05, Math.cos((((bMinY + bMaxY) * 0.5) * Math.PI) / 180))
      : 1.0;
    const physW = spanX * cosZone;
    const physH = spanY;

    if (hasPregridded && options?.pregridded) {
      const targetMax = 100;
      const ratio = physW / Math.max(1e-9, physH);
      fullCols = ratio >= 1 ? targetMax : Math.max(44, Math.round(targetMax * ratio));
      fullRows = ratio <= 1 ? targetMax : Math.max(44, Math.round(targetMax / ratio));
    } else {
      fullCols = spanX >= spanY ? 100 : Math.max(24, Math.round(99 * (spanX / spanY)) + 1);
      fullRows = spanY >= spanX ? 100 : Math.max(24, Math.round(99 * (spanY / spanX)) + 1);
    }

    outCols = fullCols;
    outRows = fullRows;
    minX = bMinX;
    maxX = bMaxX;
    minY = bMinY;
    maxY = bMaxY;
    gridSpec = {
      minX: bMinX,
      maxX: bMaxX,
      minY: bMinY,
      maxY: bMaxY,
      cols: fullCols,
      rows: fullRows,
      cosZone,
    };
  }

  const buildProcessed = (
    id: string,
    label: string,
    fullVals: Float32Array,
    unit: string,
    ignoreEdgeForDisplay: boolean,
    analysisEdgeMargin?: number
  ): ProcessedGrid => {
    const vals = cropFloat32Grid(fullVals, fullCols, cropColOffset, cropRowOffset, outCols, outRows);
    const bounds = computeStats(
      vals,
      outCols,
      outRows,
      minX,
      maxX,
      minY,
      maxY,
      isGeographic,
      unit,
      worldConfig ? false : ignoreEdgeForDisplay
    );
    if (analysisEdgeMargin !== undefined && analysisEdgeMargin > 0) {
      bounds.analysisEdgeMargin = analysisEdgeMargin;
    }
    const contours = extractContours(vals, outCols, outRows, bounds.displayMinZ, bounds.displayMaxZ, 12);
    return { id, label, cols: outCols, rows: outRows, values: vals, bounds, contours };
  };

  // Dedicated Sharp-Target Pipeline for Geophysical Devices (Gradiometer, Magnetometer, GPR, Matrix, 3D)
  if (isGeophysicalMode) {
    let baseField: Float32Array;
    if (hasPregridded && options?.pregridded) {
      baseField = resamplePregriddedBilinear(
        options.pregridded.values,
        options.pregridded.cols,
        options.pregridded.rows,
        fullCols,
        fullRows
      );
    } else {
      const kriged = computeSurferKrigingGrid(rawPoints, fullCols, fullRows, 64, gridSpec);
      baseField = kriged.values;
      minX = kriged.minX;
      maxX = kriged.maxX;
      minY = kriged.minY;
      maxY = kriged.maxY;
    }

    const sorted = Float32Array.from(baseField).sort();
    const med = sorted[Math.floor(sorted.length * 0.5)] ?? 0;

    // MOD 1 · F1: Baseline-centered exact sensor signal (zero destructive erosion)
    const m1f1 = new Float32Array(baseField.length);
    for (let i = 0; i < baseField.length; i++) {
      m1f1[i] = baseField[i] - med;
    }

    // MOD 1 · F2: Gentle 3x3 denoised anomaly field
    const m1f2 = applyGaussian3x3(m1f1, fullCols, fullRows);

    // MOD 1 · F3: Local target residual (regional drift removed)
    const broadBg = applyBoxSmooth(m1f1, fullCols, fullRows, Math.max(4, Math.floor(Math.min(fullCols, fullRows) / 9)));
    const m1f3 = new Float32Array(baseField.length);
    for (let i = 0; i < baseField.length; i++) {
      m1f3[i] = m1f1[i] - broadBg[i];
    }

    // MOD 2 · F1: Directional NE relief gradient (structural edges, walls, pipes, tunnels)
    const m2f1 = applyFilter49EmbNortheast(m1f1, fullCols, fullRows, 3);

    // MOD 2 · F2: Horizontal analytic gradient magnitude centered around median
    const gradMag = applyHorizontalGradMagnitude(m1f1, fullCols, fullRows);
    const gmSorted = Float32Array.from(gradMag).sort();
    const gmMed = gmSorted[Math.floor(gmSorted.length * 0.5)] ?? 0;
    const m2f2 = new Float32Array(gradMag.length);
    for (let i = 0; i < gradMag.length; i++) {
      m2f2[i] = gradMag[i] - gmMed;
    }

    // MOD 2 · F3: Broad regional deep residual
    const midBg = applyBoxSmooth(m1f1, fullCols, fullRows, Math.max(3, Math.floor(Math.min(fullCols, fullRows) / 18)));
    const deepBg = applyBoxSmooth(m1f1, fullCols, fullRows, Math.max(7, Math.floor(Math.min(fullCols, fullRows) / 5)));
    const m2f3 = new Float32Array(baseField.length);
    for (let i = 0; i < baseField.length; i++) {
      m2f3[i] = midBg[i] - deepBg[i];
    }

    const gMod1F1 = buildProcessed('mod1_f1', 'MOD 1 · Katman 1', m1f1, 'Δm', false);
    const gMod1F2 = buildProcessed('mod1_f2', 'MOD 1 · Katman 2', m1f2, 'Δm', false);
    const gMod1F3 = buildProcessed('mod1_f3', 'MOD 1 · Katman 3', m1f3, 'Δm', false);
    const gMod2F1 = buildProcessed('mod2_f1', 'MOD 2 · Katman 1', m2f1, 'Δm', false);
    const gMod2F2 = buildProcessed('mod2_f2', 'MOD 2 · Katman 2', m2f2, 'Δm', false);
    const gMod2F3 = buildProcessed('mod2_f3', 'MOD 2 · Katman 3', m2f3, 'Δm', false);

    const rawUnit = options?.unitLabel && options.unitLabel !== 'm' ? options.unitLabel : 'Sensör';
    const terrainGrid = buildProcessed('terrain', 'Ham Sensör Verisi', baseField, rawUnit, false);

    const volumetricData = options?.volumetricSamples
      ? buildVolumetricDeviceData(
          options.volumetricSamples,
          minX,
          maxX,
          minY,
          maxY,
          options.unitLabel
        )
      : undefined;

    const t1 = performance.now();

    return {
      rawPoints,
      sourceName,
      sourceType,
      elevationSource,
      deviceKind: options?.deviceKind ?? 'surface',
      volumetricData,
      anomalyGrid: gMod1F1,
      terrainGrid,
      formats: [gMod1F1, gMod1F2, gMod1F3, gMod2F1, gMod2F2, gMod2F3],
      processingTimeMs: Math.round(t1 - t0),
    };
  }

  if (useExactSurferF64) {
    const krigedF64Res = computeSurferKrigingInternal(rawPoints, fullCols, fullRows, 64, gridSpec, true);
    const krigedTerrainF64 = krigedF64Res.valuesF64!;

    const runMod1FormatF64 = (thresh: number, mdnSize: number, upSize: number | null) => {
      let g = applyFilter60ThresholdAvgF64(krigedTerrainF64, fullCols, fullRows, thresh, 5);
      g = applyFilter59MedianDiffF64(g, fullCols, fullRows, 12, 5);
      g = applyOrderStatFilterF64(g, fullCols, fullRows, mdnSize, 0.25);
      g = applyOrderStatFilterF64(g, fullCols, fullRows, mdnSize, 0.5);
      if (upSize !== null) {
        g = applyOrderStatFilterF64(g, fullCols, fullRows, upSize, 1.0);
      }
      g = applyOrderStatFilterF64(g, fullCols, fullRows, 3, 0.25);
      return Float32Array.from(g);
    };

    const runMod2FormatF64 = (thresh: number, mdnSize: number, upSize: number | null) => {
      let g = applyFilter60ThresholdAvgF64(krigedTerrainF64, fullCols, fullRows, thresh, 5);
      g = applyFilter59MedianDiffF64(g, fullCols, fullRows, 12, 5);
      g = applyOrderStatFilterF64(g, fullCols, fullRows, mdnSize, 0.25);
      g = applyFilter49EmbNortheastF64(g, fullCols, fullRows, mdnSize);
      g = applyOrderStatFilterF64(g, fullCols, fullRows, mdnSize, 0.5);
      g = applyOrderStatFilterF64(g, fullCols, fullRows, mdnSize, 0.5);
      if (upSize !== null) {
        g = applyOrderStatFilterF64(g, fullCols, fullRows, upSize, 1.0);
      }
      g = applyOrderStatFilterF64(g, fullCols, fullRows, 3, 0.25);
      return Float32Array.from(g);
    };

    const m1f1 = runMod1FormatF64(500, 5, null);
    const m1f2 = runMod1FormatF64(99999, 3, 3);
    const m1f3 = runMod1FormatF64(1000, 5, 5);

    const m2f1 = runMod2FormatF64(500, 5, null);
    const m2f2 = runMod2FormatF64(99999, 3, 3);
    const m2f3 = runMod2FormatF64(1000, 5, 5);

    const gMod1F1 = buildProcessed('mod1_f1', 'MOD 1 · Katman 1', m1f1, 'Δm', true, 4);
    const gMod1F2 = buildProcessed('mod1_f2', 'MOD 1 · Katman 2', m1f2, 'Δm', true, 4);
    const gMod1F3 = buildProcessed('mod1_f3', 'MOD 1 · Katman 3', m1f3, 'Δm', true, 4);
    const gMod2F1 = buildProcessed('mod2_f1', 'MOD 2 · Katman 1', m2f1, 'Δm', true, 4);
    const gMod2F2 = buildProcessed('mod2_f2', 'MOD 2 · Katman 2', m2f2, 'Δm', true, 4);
    const gMod2F3 = buildProcessed('mod2_f3', 'MOD 2 · Katman 3', m2f3, 'Δm', true, 4);

    const terrainGrid = buildProcessed(
      'terrain',
      'Topografya Yüzeyi',
      Float32Array.from(krigedTerrainF64),
      'm',
      false
    );

    const t1 = performance.now();

    return {
      rawPoints,
      sourceName,
      sourceType,
      elevationSource,
      deviceKind: options?.deviceKind ?? 'surface',
      anomalyGrid: gMod1F1,
      terrainGrid,
      formats: [gMod1F1, gMod1F2, gMod1F3, gMod2F1, gMod2F2, gMod2F3],
      processingTimeMs: Math.round(t1 - t0),
    };
  }

  // 1. Surfer GridData (DupMethod=13 Average, Algorithm=2 Ordinary Kriging, SearchMaxData=64)
  const kriged = computeSurferKrigingGrid(rawPoints, fullCols, fullRows, 64, gridSpec);
  const krigedTerrain = kriged.values;
  if (!worldConfig) {
    minX = kriged.minX;
    maxX = kriged.maxX;
    minY = kriged.minY;
    maxY = kriged.maxY;
  }

  // Helper matching _process_format_mod1_with_params & _process_format_mod2_with_params
  const runMod1Format = (thresh: number, mdnSize: number, upSize: number | null) => {
    let g = applyFilter60ThresholdAvg(krigedTerrain, fullCols, fullRows, thresh, 5);
    g = applyFilter59MedianDiff(g, fullCols, fullRows, 12, 5);
    g = applyOrderStatFilter(g, fullCols, fullRows, mdnSize, 0.25); // Filter 51 (Lower Quartile)
    g = applyOrderStatFilter(g, fullCols, fullRows, mdnSize, 0.5);  // Filter 52 (Median)
    if (upSize !== null) {
      g = applyOrderStatFilter(g, fullCols, fullRows, upSize, 1.0); // Filter 54 (Max)
    }
    g = applyOrderStatFilter(g, fullCols, fullRows, 3, 0.25);       // Filter 51 (3x3)
    return g;
  };

  const runMod2Format = (thresh: number, mdnSize: number, upSize: number | null) => {
    let g = applyFilter60ThresholdAvg(krigedTerrain, fullCols, fullRows, thresh, 5);
    g = applyFilter59MedianDiff(g, fullCols, fullRows, 12, 5);
    g = applyOrderStatFilter(g, fullCols, fullRows, mdnSize, 0.25); // Filter 51 (Lower Quartile)
    g = applyFilter49EmbNortheast(g, fullCols, fullRows, mdnSize);  // Filter 49 (Emboss Northeast)
    g = applyOrderStatFilter(g, fullCols, fullRows, mdnSize, 0.5);  // Filter 52 (Median)
    g = applyOrderStatFilter(g, fullCols, fullRows, mdnSize, 0.5);  // Filter 52 (Median pass 2)
    if (upSize !== null) {
      g = applyOrderStatFilter(g, fullCols, fullRows, upSize, 1.0); // Filter 54 (Max)
    }
    g = applyOrderStatFilter(g, fullCols, fullRows, 3, 0.25);       // Filter 51 (3x3)
    return g;
  };

  // MOD1 Formats 1, 2, 3
  const m1f1 = runMod1Format(500, 5, null);
  const m1f2 = runMod1Format(99999, 3, 3);
  const m1f3 = runMod1Format(1000, 5, 5);

  // MOD2 Formats 1, 2, 3
  const m2f1 = runMod2Format(500, 5, null);
  const m2f2 = runMod2Format(99999, 3, 3);
  const m2f3 = runMod2Format(1000, 5, 5);

  const stdMargin = worldConfig ? undefined : 4;
  const gMod1F1 = buildProcessed('mod1_f1', 'MOD 1 · Katman 1', m1f1, 'Δm', true, stdMargin);
  const gMod1F2 = buildProcessed('mod1_f2', 'MOD 1 · Katman 2', m1f2, 'Δm', true, stdMargin);
  const gMod1F3 = buildProcessed('mod1_f3', 'MOD 1 · Katman 3', m1f3, 'Δm', true, stdMargin);
  const gMod2F1 = buildProcessed('mod2_f1', 'MOD 2 · Katman 1', m2f1, 'Δm', true, stdMargin);
  const gMod2F2 = buildProcessed('mod2_f2', 'MOD 2 · Katman 2', m2f2, 'Δm', true, stdMargin);
  const gMod2F3 = buildProcessed('mod2_f3', 'MOD 2 · Katman 3', m2f3, 'Δm', true, stdMargin);

  const terrainGrid = buildProcessed('terrain', 'Topografya Yüzeyi', krigedTerrain, 'm', false);

  const t1 = performance.now();

  return {
    rawPoints,
    sourceName,
    sourceType,
    elevationSource,
    deviceKind: options?.deviceKind ?? 'surface',
    anomalyGrid: gMod1F1,
    terrainGrid,
    formats: [gMod1F1, gMod1F2, gMod1F3, gMod2F1, gMod2F2, gMod2F3],
    processingTimeMs: Math.round(t1 - t0),
  };
}

// ============================================================================
// SCALE-INVARIANT COMPOSITE PIPELINE (Preserves 3000m² core anomaly inside
// larger areas such as 55000m² at exact coordinates & physical proportions)
// ============================================================================

function mergeScaleInvariantGrid(
  coreGrid: ProcessedGrid,
  outerGrid: ProcessedGrid,
  targetCols: number,
  targetRows: number,
  isAnomaly: boolean
): ProcessedGrid {
  const { minX, maxX, minY, maxY } = outerGrid.bounds;
  const cBounds = coreGrid.bounds;
  const spanX = Math.max(1e-9, maxX - minX);
  const spanY = Math.max(1e-9, maxY - minY);
  const cSpanX = Math.max(1e-9, cBounds.maxX - cBounds.minX);
  const cSpanY = Math.max(1e-9, cBounds.maxY - cBounds.minY);

  // Scale outer filter residuals proportionally to physical grid step ratio so
  // wider grids don't amplify smooth terrain curvature & wash out the core anomaly
  const stepRatio = Math.min(1, cSpanX / spanX);
  const scaleFactor = isAnomaly ? stepRatio : 1;

  const merged = new Float32Array(targetRows * targetCols);
  const coreCols = coreGrid.cols;
  const coreRows = coreGrid.rows;

  let outInteriorMin = Infinity;
  let outInteriorMax = -Infinity;

  for (let r = 0; r < targetRows; r++) {
    const vOut = r / (targetRows - 1);
    const lat = minY + vOut * spanY;
    const cv = (lat - cBounds.minY) / cSpanY;

    for (let c = 0; c < targetCols; c++) {
      const uOut = c / (targetCols - 1);
      const lon = minX + uOut * spanX;
      const cu = (lon - cBounds.minX) / cSpanX;

      const outerVal = bilinearSample(outerGrid, uOut, vOut) * scaleFactor;
      let val = outerVal;

      if (cu >= 0 && cu <= 1 && cv >= 0 && cv <= 1) {
        const edgePx = Math.min(cu, 1 - cu, cv, 1 - cv) * (Math.min(coreCols, coreRows) - 1);
        const blendBand = isAnomaly ? 4 : 4;
        const alpha =
          edgePx >= blendBand
            ? 1.0
            : 0.5 - 0.5 * Math.cos((Math.PI * edgePx) / blendBand);
        const coreVal = bilinearSample(coreGrid, cu, cv);
        val = alpha * coreVal + (1 - alpha) * outerVal;
      } else if (
        r >= 6 &&
        r < targetRows - 6 &&
        c >= 6 &&
        c < targetCols - 6
      ) {
        if (outerVal < outInteriorMin) outInteriorMin = outerVal;
        if (outerVal > outInteriorMax) outInteriorMax = outerVal;
      }

      merged[r * targetCols + c] = val;
    }
  }

  const baseBounds = computeStats(
    merged,
    targetCols,
    targetRows,
    minX,
    maxX,
    minY,
    maxY,
    outerGrid.bounds.isGeographic,
    coreGrid.bounds.unit,
    false
  );

  // Anchor color range cleanly to the core's calibrated anomaly contrast while
  // allowing legitimate outer anomalies up to 1.35x core depth to stand out
  let displayMinZ = baseBounds.minZ;
  let displayMaxZ = baseBounds.maxZ;
  if (isAnomaly) {
    const coreMin = cBounds.displayMinZ;
    const coreMax = cBounds.displayMaxZ;
    const coreSpan = Math.max(1e-7, coreMax - coreMin);
    const lowClamp = coreMin - coreSpan * 0.35;
    const highClamp = coreMax + coreSpan * 0.35;
    displayMinZ = Number.isFinite(outInteriorMin)
      ? Math.max(lowClamp, Math.min(coreMin, outInteriorMin))
      : coreMin;
    displayMaxZ = Number.isFinite(outInteriorMax)
      ? Math.min(highClamp, Math.max(coreMax, outInteriorMax))
      : coreMax;
  }

  const finalBounds: GridBounds = {
    ...baseBounds,
    displayMinZ,
    displayMaxZ,
  };

  const contours = extractContours(
    merged,
    targetCols,
    targetRows,
    finalBounds.displayMinZ,
    finalBounds.displayMaxZ,
    12
  );

  return {
    id: coreGrid.id,
    label: coreGrid.label,
    cols: targetCols,
    rows: targetRows,
    values: merged,
    bounds: finalBounds,
    contours,
  };
}

export function runScaleInvariantSurferPipeline(
  coreSuite: SurferBackgroundSuite,
  outerPoints: SamplePoint[],
  sourceName: string,
  elevationSource?: string,
  outerWorldConfig?: WorldGridConfig
): SurferBackgroundSuite {
  const t0 = performance.now();

  // Compute full wider-area Surfer Dual suite on outerPoints
  const outerSuite = runSurferDualBackgroundPipeline(
    outerPoints,
    sourceName,
    coreSuite.sourceType,
    true,
    elevationSource,
    outerWorldConfig
  );

  const cBounds = coreSuite.terrainGrid.bounds;
  const oBounds = outerSuite.terrainGrid.bounds;
  const ratio = Math.max(
    1,
    (oBounds.maxX - oBounds.minX) / Math.max(1e-9, cBounds.maxX - cBounds.minX)
  );
  const targetN = Math.min(512, Math.max(120, Math.round(coreSuite.anomalyGrid.cols * ratio)));

  const mergedFormats = coreSuite.formats.map((coreFmt, idx) =>
    mergeScaleInvariantGrid(
      coreFmt,
      outerSuite.formats[idx] || outerSuite.anomalyGrid,
      targetN,
      targetN,
      true
    )
  );

  const mergedTerrain = mergeScaleInvariantGrid(
    coreSuite.terrainGrid,
    outerSuite.terrainGrid,
    targetN,
    targetN,
    false
  );

  const t1 = performance.now();

  return {
    rawPoints: [...coreSuite.rawPoints, ...outerPoints],
    sourceName,
    sourceType: coreSuite.sourceType,
    elevationSource,
    anomalyGrid: mergedFormats[0],
    terrainGrid: mergedTerrain,
    formats: mergedFormats,
    processingTimeMs: Math.round(coreSuite.processingTimeMs + outerSuite.processingTimeMs + (t1 - t0)),
  };
}

// ============================================================================
// HIGH-RESOLUTION 2D COLOR RELIEF RENDERER (Bicubic Upsampling & PNG Export)
// ============================================================================

function bilinearSample(grid: ProcessedGrid, u: number, v: number): number {
  const { cols, rows, values } = grid;
  const gx = Math.max(0, Math.min(cols - 1.0001, u * (cols - 1)));
  const gy = Math.max(0, Math.min(rows - 1.0001, v * (rows - 1)));
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = Math.min(cols - 1, x0 + 1);
  const y1 = Math.min(rows - 1, y0 + 1);
  const fx = gx - x0;
  const fy = gy - y0;

  const z00 = values[y0 * cols + x0];
  const z10 = values[y0 * cols + x1];
  const z01 = values[y1 * cols + x0];
  const z11 = values[y1 * cols + x1];

  return (
    z00 * (1 - fx) * (1 - fy) +
    z10 * fx * (1 - fy) +
    z01 * (1 - fx) * fy +
    z11 * fx * fy
  );
}

interface GridOverlayStats {
  medZ: number;
  madZ: number;
  p75Z: number;
}

const gridOverlayStatsCache = new WeakMap<Float32Array, GridOverlayStats>();

function getGridOverlayStats(values: Float32Array): GridOverlayStats {
  const cached = gridOverlayStatsCache.get(values);
  if (cached) return cached;

  const n = values.length;
  // Subsample at most ~16384 points for O(1)-bounded median & MAD computation
  const step = Math.max(1, Math.floor(n / 16384));
  const sampleCount = Math.ceil(n / step);
  const sample = new Float32Array(sampleCount);
  let k = 0;
  for (let i = 0; i < n && k < sampleCount; i += step) {
    sample[k++] = values[i];
  }
  sample.sort();
  const medZ = sample[Math.floor(k * 0.5)] ?? 0;
  const p75Z = sample[Math.floor(k * 0.75)] ?? medZ;

  const devs = new Float32Array(k);
  for (let i = 0; i < k; i++) {
    devs[i] = Math.abs(sample[i] - medZ);
  }
  devs.sort();
  const madZ = devs[Math.floor(k * 0.5)] ?? 0;

  const stats: GridOverlayStats = { medZ, madZ, p75Z };
  gridOverlayStatsCache.set(values, stats);
  return stats;
}

interface CachedUpsampledField {
  key: string;
  zField: Float32Array;
  shadeField: Float32Array | null;
}

const upsampledFieldCache = new WeakMap<Float32Array, CachedUpsampledField[]>();
const smoothContoursCache = new WeakMap<Float32Array, ContourLine[]>();

export function getBicubicUpsampledField(
  grid: ProcessedGrid,
  width: number,
  height: number,
  enableHillshade: boolean
): { zField: Float32Array; shadeField: Float32Array | null } {
  const key = `${width}x${height}_${enableHillshade ? 1 : 0}`;
  const bucket = upsampledFieldCache.get(grid.values);
  if (bucket) {
    const hit = bucket.find((e) => e.key === key);
    if (hit) return { zField: hit.zField, shadeField: hit.shadeField };
  }

  const { cols, rows, values } = grid;
  const minZ = grid.bounds.displayMinZ;
  const maxZ = grid.bounds.displayMaxZ;
  const spanZ = Math.max(1e-7, maxZ - minZ);

  // Exact Bilinear interpolation: zero rounding, zero overshoot, 100% exact grid node preservation
  const zField = new Float32Array(height * width);
  const wDenom = Math.max(1, width - 1);
  const hDenom = Math.max(1, height - 1);
  const colSpan = Math.max(0, cols - 1);
  const rowSpan = Math.max(0, rows - 1);

  const c0Arr = new Int32Array(width);
  const c1Arr = new Int32Array(width);
  const fxArr = new Float32Array(width);
  for (let px = 0; px < width; px++) {
    const gx = (px / wDenom) * colSpan;
    const c0 = Math.min(cols - 1, Math.floor(gx));
    c0Arr[px] = c0;
    c1Arr[px] = Math.min(cols - 1, c0 + 1);
    fxArr[px] = gx - c0;
  }

  for (let py = 0; py < height; py++) {
    const v = 1 - py / hDenom;
    const gy = v * rowSpan;
    const r0 = Math.min(rows - 1, Math.floor(gy));
    const r1 = Math.min(rows - 1, r0 + 1);
    const fy = gy - r0;
    const omfy = 1 - fy;

    const rowOff0 = r0 * cols;
    const rowOff1 = r1 * cols;
    const dstOff = py * width;

    for (let px = 0; px < width; px++) {
      const c0 = c0Arr[px];
      const c1 = c1Arr[px];
      const fx = fxArr[px];
      const omfx = 1 - fx;
      const top = values[rowOff0 + c0] * omfx + values[rowOff0 + c1] * fx;
      const bot = values[rowOff1 + c0] * omfx + values[rowOff1 + c1] * fx;
      zField[dstOff + px] = top * omfy + bot * fy;
    }
  }

  let shadeField: Float32Array | null = null;
  if (enableHillshade) {
    shadeField = new Float32Array(height * width);
    const lx = -0.5;
    const ly = 0.5;
    const lz = 0.707;
    // Half-cell gradient span prevents sharp grid-cell seam creases on flat plateaus while keeping zField unrounded
    const stepX = Math.max(1, Math.round(width / Math.max(4, (cols - 1) * 2)));
    const stepY = Math.max(1, Math.round(height / Math.max(4, (rows - 1) * 2)));
    const baseScaleX = (9.0 * width) / Math.max(2, cols - 1);
    const baseScaleY = (9.0 * height) / Math.max(2, rows - 1);

    for (let py = 0; py < height; py++) {
      const pyUp = Math.max(0, py - stepY);
      const pyDn = Math.min(height - 1, py + stepY);
      const scaleY = baseScaleY / Math.max(1, pyDn - pyUp);
      const rowOff = py * width;
      const upOff = pyUp * width;
      const dnOff = pyDn * width;

      for (let px = 0; px < width; px++) {
        const pxL = Math.max(0, px - stepX);
        const pxR = Math.min(width - 1, px + stepX);
        const scaleX = baseScaleX / Math.max(1, pxR - pxL);
        const dzdx = ((zField[rowOff + pxR] - zField[rowOff + pxL]) / spanZ) * scaleX;
        // Note: py increases downward (-v), so +v derivative is (upOff - dnOff)
        const dzdy = ((zField[upOff + px] - zField[dnOff + px]) / spanZ) * scaleY;
        const nx = -dzdx;
        const ny = -dzdy;
        const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + 1.0);
        const dot = (nx * lx + ny * ly + lz) * invLen;
        shadeField[rowOff + px] = 0.82 + 0.28 * (dot < 0 ? 0 : dot > 1 ? 1 : dot);
      }
    }
  }

  const nextList = bucket ? [...bucket.slice(-2), { key, zField, shadeField }] : [{ key, zField, shadeField }];
  upsampledFieldCache.set(grid.values, nextList);

  return { zField, shadeField };
}

function smoothstep01(edge0: number, edge1: number, x: number): number {
  const s = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-7, edge1 - edge0)));
  return s * s * (3 - 2 * s);
}

export function getSmoothDisplayContours(
  grid: ProcessedGrid,
  _zField: Float32Array,
  _width: number,
  _height: number
): ContourLine[] {
  const cached = smoothContoursCache.get(grid.values);
  if (cached) return cached;

  const exactContours = extractContours(
    grid.values,
    grid.cols,
    grid.rows,
    grid.bounds.displayMinZ,
    grid.bounds.displayMaxZ,
    12,
    true
  );
  smoothContoursCache.set(grid.values, exactContours);
  return exactContours;
}

export function renderGeoOverlayCanvas(
  grid: ProcessedGrid,
  rampId: ColorRampId,
  showContours: boolean,
  width = 2400,
  height = 2400,
  customStops?: RampStop[],
  enableHillshade = true,
  backgroundOpacity = 1
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const imgData = ctx.createImageData(width, height);
  const data = imgData.data;

  const minZ = grid.bounds.displayMinZ;
  const maxZ = grid.bounds.displayMaxZ;
  const spanZ = Math.max(1e-7, maxZ - minZ);
  const isAnomalyGrid = grid.bounds.unit === 'Δm';
  const clampedBgOpacity = Math.max(0, Math.min(1, backgroundOpacity));
  const fadeBackground = isAnomalyGrid && clampedBgOpacity < 0.999;

  const { zField, shadeField } = getBicubicUpsampledField(grid, width, height, enableHillshade);
  const stats = fadeBackground ? getGridOverlayStats(grid.values) : null;
  const tMed = stats ? Math.max(0, Math.min(1, (stats.medZ - minZ) / spanZ)) : 1;
  const isTopAnchoredBg = tMed >= 0.88;

  // Compute surgical background thresholds per palette so dark/black/red anomalies stay 100% solid
  let topBgStart = 0.968;
  let topBgEnd = 0.984;
  if (rampId === 'surfer') {
    // Spektrum 1: t <= 0.96 contains dark charcoal [25,25,25], black [0,0,0], dark/bright red, yellow, cyan, blue, white.
    // Feather strictly across 0.968..0.984 where charcoal transitions into pure neon green [0,255,0] background.
    topBgStart = 0.968;
    topBgEnd = 0.984;
  } else if (rampId === 'surfer2') {
    // Spektrum 2: 0.78 is mineral green anomaly; 0.91..1.00 is light-gray neutral background.
    topBgStart = Math.max(0.87, Math.min(0.93, tMed - 0.02));
    topBgEnd = Math.min(0.975, topBgStart + 0.055);
  } else {
    topBgStart = Math.max(0.91, Math.min(0.96, tMed - 0.02));
    topBgEnd = Math.min(0.992, topBgStart + 0.055);
  }
  const interiorNoiseBand = stats ? Math.max(stats.madZ * 1.4, spanZ * 0.022) : 0;

  const totalPixels = width * height;
  for (let p = 0; p < totalPixels; p++) {
    const z = zField[p];
    const t = Math.max(0, Math.min(1, (z - minZ) / spanZ));
    const [r, g, b] = customStops ? sampleRampStops(t, customStops) : sampleColorRamp(t, rampId);
    const shade = shadeField ? shadeField[p] : 1.0;

    let effAlpha = customStops ? 1.0 : sampleColorRampAlpha(t, rampId);
    if (fadeBackground && stats) {
      let anomStrength = 1.0;
      if (isTopAnchoredBg) {
        anomStrength = 1.0 - smoothstep01(topBgStart, topBgEnd, t);
      } else {
        const diff = Math.abs(z - stats.medZ);
        anomStrength = smoothstep01(interiorNoiseBand * 0.55, interiorNoiseBand * 1.35, diff);
      }
      effAlpha *= anomStrength + (1 - anomStrength) * clampedBgOpacity;
    }

    const idx = p * 4;
    data[idx] = Math.min(255, Math.max(0, Math.round(r * shade)));
    data[idx + 1] = Math.min(255, Math.max(0, Math.round(g * shade)));
    data[idx + 2] = Math.min(255, Math.max(0, Math.round(b * shade)));
    data[idx + 3] = Math.round(255 * Math.max(0, Math.min(1, effAlpha)));
  }

  ctx.putImageData(imgData, 0, 0);

  if (showContours) {
    const contoursToDraw = getSmoothDisplayContours(grid, zField, width, height);
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.65)';
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1.15, width / 1150);
    for (let i = 0; i < contoursToDraw.length; i++) {
      const c = contoursToDraw[i];
      ctx.beginPath();
      for (const [x1, y1, x2, y2] of c.segments) {
        ctx.moveTo(x1 * width, (1 - y1) * height);
        ctx.lineTo(x2 * width, (1 - y2) * height);
      }
      ctx.stroke();
    }
  }

  return canvas;
}

export interface Render2DReliefOptions {
  grid: ProcessedGrid;
  rampId: ColorRampId;
  showContours: boolean;
  removeAxes: boolean;
  title?: string;
  width?: number;
  height?: number;
}

export function renderHighRes2DReliefCanvas(opts: Render2DReliefOptions): HTMLCanvasElement {
  const {
    grid,
    rampId,
    showContours,
    removeAxes,
    title = '2B ANALİZ GÖRÜNÜMÜ',
    width = 2400,
    height = 1800,
  } = opts;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#07090e';
  ctx.fillRect(0, 0, width, height);

  const marginLeft = removeAxes ? Math.round(width * 0.04) : Math.round(width * 0.11);
  const marginRight = removeAxes ? Math.round(width * 0.04) : Math.round(width * 0.155);
  const marginTop = removeAxes ? Math.round(height * 0.05) : Math.round(height * 0.1);
  const marginBottom = removeAxes ? Math.round(height * 0.05) : Math.round(height * 0.11);

  const plotW = width - marginLeft - marginRight;
  const plotH = height - marginTop - marginBottom;

  const fieldCanvas = renderGeoOverlayCanvas(grid, rampId, showContours, plotW, plotH);
  ctx.drawImage(fieldCanvas, marginLeft, marginTop);

  ctx.strokeStyle = removeAxes ? 'rgba(148, 163, 184, 0.28)' : '#334155';
  ctx.lineWidth = Math.max(2, Math.round(width / 800));
  ctx.strokeRect(marginLeft, marginTop, plotW, plotH);

  if (!removeAxes) {
    const scale = width / 1200;
    const { minX, maxX, minY, maxY, displayMinZ, displayMaxZ, isGeographic, unit } = grid.bounds;
    const decimals = unit === 'Δm' ? 4 : 2;

    ctx.fillStyle = '#f8fafc';
    ctx.font = `700 ${Math.round(24 * scale)}px "Plus Jakarta Sans", sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(title, marginLeft, marginTop - Math.round(32 * scale));

    ctx.fillStyle = '#94a3b8';
    ctx.font = `500 ${Math.round(14 * scale)}px "JetBrains Mono", monospace`;
    ctx.fillText(
      `MIN: ${displayMinZ.toFixed(decimals)} ${unit}   MAX: ${displayMaxZ.toFixed(decimals)} ${unit}   Δ: ${(displayMaxZ - displayMinZ).toFixed(decimals)} ${unit}`,
      marginLeft,
      marginTop - Math.round(12 * scale)
    );

    const numTicks = 8; // 9 coordinate axes (0..8) along X and Y
    ctx.font = `500 ${Math.round(11 * scale)}px "JetBrains Mono", monospace`;
    ctx.fillStyle = '#cbd5e1';
    ctx.lineWidth = Math.max(1, scale);

    for (let i = 0; i <= numTicks; i++) {
      const f = i / numTicks;
      const px = marginLeft + f * plotW;
      const xVal = minX + f * (maxX - minX);

      // Subtle internal gridline (fixed strokeStyle per stroke)
      if (i > 0 && i < numTicks) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.beginPath();
        ctx.moveTo(px, marginTop);
        ctx.lineTo(px, marginTop + plotH);
        ctx.stroke();
      }

      ctx.strokeStyle = '#64748b';
      ctx.beginPath();
      ctx.moveTo(px, marginTop + plotH);
      ctx.lineTo(px, marginTop + plotH + 8 * scale);
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.fillText(isGeographic ? `${xVal.toFixed(5)}°` : xVal.toFixed(1), px, marginTop + plotH + 24 * scale);

      const py = marginTop + (1 - f) * plotH;
      const yVal = minY + f * (maxY - minY);
      if (i > 0 && i < numTicks) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
        ctx.beginPath();
        ctx.moveTo(marginLeft, py);
        ctx.lineTo(marginLeft + plotW, py);
        ctx.stroke();
      }

      ctx.strokeStyle = '#64748b';
      ctx.beginPath();
      ctx.moveTo(marginLeft - 8 * scale, py);
      ctx.lineTo(marginLeft, py);
      ctx.stroke();

      ctx.textAlign = 'right';
      ctx.fillText(isGeographic ? `${yVal.toFixed(5)}°` : yVal.toFixed(1), marginLeft - 12 * scale, py + 4 * scale);
    }

    const barX = marginLeft + plotW + Math.round(24 * scale);
    const barW = Math.round(26 * scale);
    const barH = plotH;
    for (let y = 0; y < barH; y++) {
      const t = 1 - y / Math.max(1, barH - 1);
      const [r, g, b] = sampleColorRamp(t, rampId);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(barX, marginTop + y, barW, 2);
    }
    ctx.strokeStyle = '#475569';
    ctx.strokeRect(barX, marginTop, barW, barH);

    ctx.textAlign = 'left';
    ctx.fillStyle = '#e2e8f0';
    for (let i = 0; i <= 5; i++) {
      const f = i / 5;
      const zVal = displayMinZ + f * (displayMaxZ - displayMinZ);
      const py = marginTop + (1 - f) * barH;
      ctx.fillText(`${zVal.toFixed(decimals)} ${unit}`, barX + barW + 10 * scale, py + 4 * scale);
    }
  }

  return canvas;
}

// Render 12-Layer Surfer Dual Comparison Sheet (4 rows x 3 columns = 12 layers)
export function renderSurfer12LayersCanvas(
  suite: SurferBackgroundSuite,
  modeGroup: 'mod1' | 'mod2',
  showContours: boolean,
  removeAxes: boolean,
  width = 2400,
  height = 2400
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  const offset = modeGroup === 'mod2' ? 3 : 0;
  const grids = [
    suite.formats[offset],
    suite.formats[offset + 1],
    suite.formats[offset + 2],
  ];

  const pad = Math.round(width * 0.025);
  const gap = Math.round(width * 0.015);
  const cellW = Math.floor((width - pad * 2 - gap * 2) / 3);
  const cellH = Math.floor((height - pad * 2 - gap * 3) / 4);

  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 3; col++) {
      const palette = SURFER_12_PALETTES[row * 3 + col];
      const grid = grids[col];
      if (!grid || !palette) continue;

      const cellCanvas = renderGeoOverlayCanvas(
        grid,
        'surfer',
        showContours,
        cellW,
        cellH,
        palette.stops,
        palette.shade
      );
      const dx = pad + col * (cellW + gap);
      const dy = pad + row * (cellH + gap);
      ctx.drawImage(cellCanvas, dx, dy);

      if (!removeAxes) {
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = Math.max(1, Math.round(width / 1200));
        ctx.strokeRect(dx, dy, cellW, cellH);
      }
    }
  }

  return canvas;
}
