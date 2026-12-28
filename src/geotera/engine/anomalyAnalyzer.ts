import {
  AnomalyCategory,
  DepthProfilePoint,
  DetectedAnomaly,
  MarkerSubsurfaceAssessment,
  ProcessedGrid,
  SurferBackgroundSuite,
  VolumetricDeviceData,
} from '../types/geo';

function computeGridCellMeters(grid: ProcessedGrid): {
  cellW: number;
  cellH: number;
  totalW: number;
  totalH: number;
} {
  const { minX, maxX, minY, maxY, isGeographic } = grid.bounds;
  const spanX = Math.max(1e-9, maxX - minX);
  const spanY = Math.max(1e-9, maxY - minY);

  let totalW = spanX;
  let totalH = spanY;
  if (isGeographic) {
    const midLatRad = (((minY + maxY) / 2) * Math.PI) / 180;
    const cosLat = Math.max(0.05, Math.cos(midLatRad));
    totalW = spanX * 111320 * cosLat;
    totalH = spanY * 111320;
  }

  const cellW = totalW / Math.max(1, grid.cols - 1);
  const cellH = totalH / Math.max(1, grid.rows - 1);
  return { cellW, cellH, totalW, totalH };
}

function buildResidualField(grid: ProcessedGrid): {
  res: Float32Array;
  med: number;
  std: number;
  robustSigma: number;
  minRes: number;
  maxRes: number;
} {
  const { cols, rows, values, bounds } = grid;
  const n = values.length;
  const res = new Float32Array(n);
  const edgeMargin = Math.max(
    0,
    Math.min(Math.floor(Math.min(cols, rows) / 6), Math.round(bounds.analysisEdgeMargin ?? 0))
  );

  const computeStatsFromRes = (arr: Float32Array, margin: number) => {
    let sq = 0;
    let minRes = Infinity;
    let maxRes = -Infinity;
    const iRows = Math.max(1, rows - 2 * margin);
    const iCols = Math.max(1, cols - 2 * margin);
    const count = margin > 0 ? iRows * iCols : n;
    const absDevs = new Float32Array(count);
    let k = 0;
    for (let r = margin; r < rows - margin; r++) {
      for (let c = margin; c < cols - margin; c++) {
        const v = arr[r * cols + c];
        sq += v * v;
        if (v < minRes) minRes = v;
        if (v > maxRes) maxRes = v;
        absDevs[k++] = Math.abs(v);
      }
    }
    if (k === 0) {
      return { std: 0, robustSigma: 0, minRes: 0, maxRes: 0 };
    }
    const usedDevs = k === count ? absDevs : absDevs.subarray(0, k);
    usedDevs.sort();
    const mad = usedDevs[Math.floor(k * 0.5)] ?? 0;
    const std = Math.sqrt(sq / k);
    const robustSigma = Math.max(std * 0.34, 1.4826 * mad);
    return { std, robustSigma, minRes, maxRes };
  };

  if (bounds.unit === 'Δm') {
    if (edgeMargin > 0) {
      const iVals: number[] = [];
      for (let r = edgeMargin; r < rows - edgeMargin; r++) {
        for (let c = edgeMargin; c < cols - edgeMargin; c++) {
          iVals.push(values[r * cols + c]);
        }
      }
      iVals.sort((a, b) => a - b);
      const med = iVals[Math.floor(iVals.length * 0.5)] ?? 0;
      for (let r = edgeMargin; r < rows - edgeMargin; r++) {
        for (let c = edgeMargin; c < cols - edgeMargin; c++) {
          res[r * cols + c] = values[r * cols + c] - med;
        }
      }
      const { std, robustSigma, minRes, maxRes } = computeStatsFromRes(res, edgeMargin);
      return { res, med, std, robustSigma, minRes, maxRes };
    }

    const sorted = Float32Array.from(values).sort();
    const med = sorted[Math.floor(n * 0.5)] ?? 0;
    for (let i = 0; i < n; i++) {
      res[i] = values[i] - med;
    }
    const { std, robustSigma, minRes, maxRes } = computeStatsFromRes(res, 0);
    return { res, med, std, robustSigma, minRes, maxRes };
  }

  // For elevation (DEM) layers, extract local relief residual relative to a broad window
  const rad = Math.min(5, Math.floor(Math.min(cols, rows) / 6));
  let sum = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let winSum = 0;
      let cnt = 0;
      const r0 = Math.max(0, r - rad);
      const r1 = Math.min(rows - 1, r + rad);
      const c0 = Math.max(0, c - rad);
      const c1 = Math.min(cols - 1, c + rad);
      for (let rr = r0; rr <= r1; rr++) {
        for (let cc = c0; cc <= c1; cc++) {
          winSum += values[rr * cols + cc];
          cnt++;
        }
      }
      const d = values[r * cols + c] - winSum / Math.max(1, cnt);
      res[r * cols + c] = d;
      sum += d;
    }
  }
  const mean = sum / Math.max(1, n);
  for (let i = 0; i < n; i++) {
    res[i] -= mean;
  }
  const { std, robustSigma, minRes, maxRes } = computeStatsFromRes(res, 0);
  return { res, med: 0, std, robustSigma, minRes, maxRes };
}

function buildSmoothedResidualField(
  res: Float32Array,
  cols: number,
  rows: number,
  radius: number
): Float32Array {
  const rad = Math.max(1, radius);
  const horiz = new Float32Array(res.length);
  for (let r = 0; r < rows; r++) {
    const rowOff = r * cols;
    for (let c = 0; c < cols; c++) {
      const c0 = Math.max(0, c - rad);
      const c1 = Math.min(cols - 1, c + rad);
      let s = 0;
      let wSum = 0;
      for (let cc = c0; cc <= c1; cc++) {
        const w = rad + 1 - Math.abs(cc - c);
        s += res[rowOff + cc] * w;
        wSum += w;
      }
      horiz[rowOff + c] = s / Math.max(1, wSum);
    }
  }
  const out = new Float32Array(res.length);
  for (let r = 0; r < rows; r++) {
    const r0 = Math.max(0, r - rad);
    const r1 = Math.min(rows - 1, r + rad);
    for (let c = 0; c < cols; c++) {
      let s = 0;
      let wSum = 0;
      for (let rr = r0; rr <= r1; rr++) {
        const w = rad + 1 - Math.abs(rr - r);
        s += horiz[rr * cols + c] * w;
        wSum += w;
      }
      out[r * cols + c] = s / Math.max(1, wSum);
    }
  }
  return out;
}

interface RawCluster {
  polarity: 'void' | 'dense';
  cells: number[];
  peakIdx: number;
  peakAbs: number;
  touchesEdge: boolean;
}

function extractConnectedClusters(
  res: Float32Array,
  cols: number,
  rows: number,
  std: number,
  _robustSigma: number,
  minRes: number,
  maxRes: number,
  edgeMargin = 0
): RawCluster[] {
  const clusters: RawCluster[] = [];
  if (std <= 1e-9 && Math.max(Math.abs(minRes), Math.abs(maxRes)) <= 1e-8) {
    return clusters;
  }

  const dirs = [
    [-1, -1], [-1, 0], [-1, 1],
    [0, -1],           [0, 1],
    [1, -1],  [1, 0],  [1, 1],
  ];
  const rMinBound = Math.max(0, edgeMargin);
  const rMaxBound = Math.min(rows - 1, rows - 1 - edgeMargin);
  const cMinBound = Math.max(0, edgeMargin);
  const cMaxBound = Math.min(cols - 1, cols - 1 - edgeMargin);
  const scanRStart = rMinBound;
  const scanREnd = rMaxBound + 1;
  const scanCStart = cMinBound;
  const scanCEnd = cMaxBound + 1;

  // Literal outer boundary contact band (1 cell inside on unpadded EdgeReplicate grids, exact edge on padded grids)
  const outerContactBand = edgeMargin > 0 ? 1 : 0;

  const evaluateClusterVisibility = (
    cellList: number[],
    peakAbs: number
  ): { keep: boolean; touchesEdge: boolean } => {
    if (cellList.length === 0) return { keep: false, touchesEdge: false };

    let minR = rows;
    let maxR = -1;
    let minC = cols;
    let maxC = -1;
    let interiorCells = 0;

    for (let i = 0; i < cellList.length; i++) {
      const idx = cellList[i];
      const rr = Math.floor(idx / cols);
      const cc = idx % cols;
      if (rr < minR) minR = rr;
      if (rr > maxR) maxR = rr;
      if (cc < minC) minC = cc;
      if (cc > maxC) maxC = cc;
      if (
        rr > rMinBound &&
        rr < rMaxBound &&
        cc > cMinBound &&
        cc < cMaxBound
      ) {
        interiorCells++;
      }
    }

    const touchesBottom = minR <= rMinBound + outerContactBand;
    const touchesTop = maxR >= rMaxBound - outerContactBand;
    const touchesLeft = minC <= cMinBound + outerContactBand;
    const touchesRight = maxC >= cMaxBound - outerContactBand;
    const touchesEdge = touchesBottom || touchesTop || touchesLeft || touchesRight;

    if (!touchesEdge) {
      return {
        keep: cellList.length >= 2 || peakAbs >= std * 2.2,
        touchesEdge: false,
      };
    }

    // Even when an anomaly touches a layer border, retain and interpret it if a substantial
    // recognizable body extends inward into the layer (not a 1-cell border-hugging sliver).
    const inwardSpans: number[] = [];
    if (touchesLeft && !touchesRight) inwardSpans.push(maxC - cMinBound);
    if (touchesRight && !touchesLeft) inwardSpans.push(cMaxBound - minC);
    if (touchesBottom && !touchesTop) inwardSpans.push(maxR - rMinBound);
    if (touchesTop && !touchesBottom) inwardSpans.push(rMaxBound - minR);
    if (inwardSpans.length === 0) {
      inwardSpans.push(Math.min(maxC - minC, maxR - minR));
    }
    const minInward = Math.min(...inwardSpans);
    const contrast = peakAbs / Math.max(1e-7, std);

    if (minInward < 2 && !(contrast >= 2.5 && interiorCells >= 1 && cellList.length >= 3)) {
      return { keep: false, touchesEdge: true };
    }

    if (edgeMargin > 0) {
      const keep =
        minInward >= 2 &&
        cellList.length >= 4 &&
        interiorCells >= 2 &&
        contrast >= 1.75;
      return { keep, touchesEdge: true };
    }

    const keep =
      (cellList.length >= 3 && interiorCells >= 2 && contrast >= 1.45) ||
      (cellList.length >= 2 && interiorCells >= 1 && contrast >= 2.2);
    return { keep, touchesEdge: true };
  };

  const collectPolarity = (polarity: 'void' | 'dense', baseThresh: number) => {
    if (baseThresh <= 1e-8) return;
    const visited = new Uint8Array(cols * rows);
    const matches = (idx: number, thr: number) =>
      polarity === 'void' ? res[idx] <= -thr : res[idx] >= thr;

    for (let r = scanRStart; r < scanREnd; r++) {
      for (let c = scanCStart; c < scanCEnd; c++) {
        const startIdx = r * cols + c;
        if (visited[startIdx] || !matches(startIdx, baseThresh)) continue;

        const queue: number[] = [startIdx];
        visited[startIdx] = 1;
        const cells: number[] = [];
        let peakIdx = startIdx;
        let peakAbs = Math.abs(res[startIdx]);

        for (let q = 0; q < queue.length; q++) {
          const cur = queue[q];
          cells.push(cur);
          const absV = Math.abs(res[cur]);
          if (absV > peakAbs) {
            peakAbs = absV;
            peakIdx = cur;
          }
          const cr = Math.floor(cur / cols);
          const cc = cur % cols;
          for (const [dr, dc] of dirs) {
            const nr = cr + dr;
            const nc = cc + dc;
            if (nr < rMinBound || nr > rMaxBound || nc < cMinBound || nc > cMaxBound) continue;
            const nIdx = nr * cols + nc;
            if (!visited[nIdx] && matches(nIdx, baseThresh)) {
              visited[nIdx] = 1;
              queue.push(nIdx);
            }
          }
        }

        // If a sprawling region exceeds 18% of grid cells, refine into core peaks
        const maxFraction = 0.18 * cols * rows;
        if (cells.length > maxFraction && peakAbs > baseThresh * 1.4) {
          const coreThresh = baseThresh + (peakAbs - baseThresh) * 0.38;
          const subVisited = new Set<number>();
          for (const cell of cells) {
            if (subVisited.has(cell) || !matches(cell, coreThresh)) continue;
            const sq: number[] = [cell];
            subVisited.add(cell);
            const subCells: number[] = [];
            let sPeakIdx = cell;
            let sPeakAbs = Math.abs(res[cell]);
            for (let k = 0; k < sq.length; k++) {
              const cur = sq[k];
              subCells.push(cur);
              const av = Math.abs(res[cur]);
              if (av > sPeakAbs) {
                sPeakAbs = av;
                sPeakIdx = cur;
              }
              const cr = Math.floor(cur / cols);
              const cc = cur % cols;
              for (const [dr, dc] of dirs) {
                const nr = cr + dr;
                const nc = cc + dc;
                if (nr < rMinBound || nr > rMaxBound || nc < cMinBound || nc > cMaxBound) continue;
                const nIdx = nr * cols + nc;
                if (!subVisited.has(nIdx) && matches(nIdx, coreThresh)) {
                  subVisited.add(nIdx);
                  sq.push(nIdx);
                }
              }
            }
            const subVis = evaluateClusterVisibility(subCells, sPeakAbs);
            if (subVis.keep) {
              clusters.push({
                polarity,
                cells: subCells,
                peakIdx: sPeakIdx,
                peakAbs: sPeakAbs,
                touchesEdge: subVis.touchesEdge,
              });
            }
          }
        } else {
          const vis = evaluateClusterVisibility(cells, peakAbs);
          if (vis.keep) {
            clusters.push({
              polarity,
              cells,
              peakIdx,
              peakAbs,
              touchesEdge: vis.touchesEdge,
            });
          }
        }
      }
    }
  };

  const negPeak = Math.abs(minRes);
  if (negPeak > std * 1.1) {
    collectPolarity('void', Math.max(std * 0.88, Math.min(std * 1.5, negPeak * 0.14)));
  }

  const posPeak = Math.max(0, maxRes);
  if (posPeak > std * 1.2) {
    collectPolarity('dense', Math.max(std * 1.0, Math.min(std * 1.75, posPeak * 0.2)));
  }

  return clusters;
}

function sampleFieldBilinear(arr: Float32Array, cols: number, rows: number, rF: number, cF: number): number {
  const rc = Math.max(0, Math.min(rows - 1, rF));
  const cc = Math.max(0, Math.min(cols - 1, cF));
  const r0 = Math.floor(rc);
  const c0 = Math.floor(cc);
  const r1 = Math.min(rows - 1, r0 + 1);
  const c1 = Math.min(cols - 1, c0 + 1);
  const fr = rc - r0;
  const fc = cc - c0;
  const a = arr[r0 * cols + c0] * (1 - fc) + arr[r0 * cols + c1] * fc;
  const b = arr[r1 * cols + c0] * (1 - fc) + arr[r1 * cols + c1] * fc;
  return a * (1 - fr) + b * fr;
}

function castLevelRayMeters(
  res: Float32Array,
  cols: number,
  rows: number,
  peakR: number,
  peakC: number,
  peakAbs: number,
  levelFraction: number,
  dirX: number,
  dirY: number,
  cellW: number,
  cellH: number
): { distM: number; clipped: boolean } {
  const targetLevel = peakAbs * levelFraction;
  const stepM = Math.min(cellW, cellH) * 0.65;
  const maxSteps = Math.max(cols, rows) * 2;
  const dC = (dirX * stepM) / Math.max(0.05, cellW);
  const dR = (dirY * stepM) / Math.max(0.05, cellH);

  let prevAbs = peakAbs;
  for (let s = 1; s < maxSteps; s++) {
    const rr = peakR + dR * s;
    const cc = peakC + dC * s;
    if (rr < 0 || rr >= rows - 1 || cc < 0 || cc >= cols - 1) {
      return { distM: Math.max(0.3, (s - 0.5) * stepM), clipped: true };
    }
    const curAbs = Math.abs(sampleFieldBilinear(res, cols, rows, rr, cc));
    if (curAbs <= targetLevel) {
      const frac = Math.max(0, Math.min(1, (prevAbs - targetLevel) / Math.max(1e-9, prevAbs - curAbs)));
      return { distM: Math.max(0.3, (s - 1 + frac) * stepM), clipped: false };
    }
    prevAbs = curAbs;
  }
  return { distM: Math.max(0.3, stepM * Math.min(cols, rows) * 0.45), clipped: false };
}

function summarizeRaySet(rays: Array<{ distM: number; clipped: boolean }>, isNarrow: boolean): number {
  const unclipped = rays.filter((r) => !r.clipped).map((r) => r.distM);
  const pool =
    unclipped.length >= 3
      ? unclipped
      : rays
          .map((r) => r.distM)
          .sort((a, b) => a - b)
          .slice(Math.max(0, Math.floor(rays.length / 2) - 1));
  pool.sort((a, b) => a - b);
  if (pool.length === 0) return 0.5;
  if (isNarrow) {
    if (pool.length >= 5) {
      return (pool[1] + pool[2] + pool[3] + pool[4]) / 4;
    }
    return pool.reduce((s, v) => s + v, 0) / pool.length;
  }
  if (pool.length >= 7) {
    return (pool[1] + pool[2] + pool[3] + pool[4] + pool[5]) / 5;
  }
  if (pool.length >= 4) {
    const trimmed = pool.slice(1, pool.length - 1);
    return trimmed.reduce((s, v) => s + v, 0) / trimmed.length;
  }
  return pool.reduce((s, v) => s + v, 0) / pool.length;
}

function estimateHalfWidthMeters(
  res: Float32Array,
  cols: number,
  rows: number,
  peakR: number,
  peakC: number,
  peakAbs: number,
  cellW: number,
  cellH: number,
  isNarrowLinear: boolean,
  thetaMajorRad: number
): { halfWidthM: number; radialGradPerM: number } {
  // For genuine narrow linear tunnels/walls, cast rays strictly perpendicular to the corridor axis
  // so tunnel length never inflates apparent depth; 3D chambers cast 8 full radial rays at 50% and 25% flanks.
  const angles: number[] = [];
  if (isNarrowLinear) {
    const thetaMinor = thetaMajorRad + Math.PI * 0.5;
    for (const spread of [-0.31, 0, 0.31]) {
      angles.push(thetaMinor + spread, thetaMinor + Math.PI + spread);
    }
  } else {
    for (let k = 0; k < 8; k++) {
      angles.push((k * Math.PI) / 4);
    }
  }

  const r50Rays = angles.map((ang) =>
    castLevelRayMeters(
      res,
      cols,
      rows,
      peakR,
      peakC,
      peakAbs,
      0.5,
      Math.cos(ang),
      Math.sin(ang),
      cellW,
      cellH
    )
  );

  let rawHalfWidth = summarizeRaySet(r50Rays, isNarrowLinear);
  if (!isNarrowLinear) {
    const r50Trimmed = rawHalfWidth;
    const r25Rays = angles.map((ang) =>
      castLevelRayMeters(
        res,
        cols,
        rows,
        peakR,
        peakC,
        peakAbs,
        0.25,
        Math.cos(ang),
        Math.sin(ang),
        cellW,
        cellH
      )
    );
    const r25Trimmed = summarizeRaySet(r25Rays, false);
    // Recover true flank width when MedianDiff sharpens single-pixel central spikes
    rawHalfWidth = Math.max(r50Trimmed, 0.64 * r25Trimmed);
  }

  const psfRadiusM = Math.max(0.22, Math.min(0.45, Math.min(cellW, cellH) * 0.45));
  const deconvHw = Math.sqrt(Math.max(0.32 * 0.32, rawHalfWidth * rawHalfWidth - psfRadiusM * psfRadiusM));
  const radialGradPerM = (peakAbs * 0.5) / Math.max(0.45, rawHalfWidth);

  return { halfWidthM: deconvHw, radialGradPerM };
}

interface TerrainMoundModel {
  evalAt: (u: number, v: number, totalW: number, totalH: number) => {
    surfaceElevM: number | null;
    pointAbovePlane: number;
    effectiveMoundM: number;
  };
}

function buildTerrainMoundModel(terrainGrid?: ProcessedGrid | null): TerrainMoundModel {
  if (!terrainGrid || terrainGrid.cols < 6 || terrainGrid.rows < 6) {
    return {
      evalAt: () => ({ surfaceElevM: null, pointAbovePlane: 0, effectiveMoundM: 0 }),
    };
  }
  const { cols, rows, values } = terrainGrid;
  const patch = Math.max(2, Math.min(4, Math.floor(Math.min(cols, rows) / 10)));
  const avgPatch = (r0: number, r1: number, c0: number, c1: number) => {
    let sum = 0;
    let cnt = 0;
    for (let r = r0; r < r1; r++) {
      for (let c = c0; c < c1; c++) {
        const val = values[r * cols + c];
        if (Number.isFinite(val)) {
          sum += val;
          cnt++;
        }
      }
    }
    return cnt > 0 ? sum / cnt : 0;
  };

  // 4 corners lie on the surrounding background plane on tilted hillsides (0 m dome error)
  // and reach the outer skirt/plain around centered tumulus mounds.
  const zSW = avgPatch(0, patch, 0, patch);
  const zSE = avgPatch(0, patch, cols - patch, cols);
  const zNW = avgPatch(rows - patch, rows, 0, patch);
  const zNE = avgPatch(rows - patch, rows, cols - patch, cols);

  const planeAt = (u: number, v: number) =>
    zSW * (1 - u) * (1 - v) +
    zSE * u * (1 - v) +
    zNW * (1 - u) * v +
    zNE * u * v;

  // Detect genuine interior tumulus/mound crest bulging ABOVE the 4-corner background plane
  let domeAbovePlane = 0;
  let domeU = 0.5;
  let domeV = 0.5;
  const rStart = Math.max(2, Math.floor(rows * 0.12));
  const rEnd = Math.min(rows - 2, Math.ceil(rows * 0.88));
  const cStart = Math.max(2, Math.floor(cols * 0.12));
  const cEnd = Math.min(cols - 2, Math.ceil(cols * 0.88));
  for (let r = rStart; r < rEnd; r++) {
    const vv = r / (rows - 1);
    for (let c = cStart; c < cEnd; c++) {
      const uu = c / (cols - 1);
      const val = values[r * cols + c];
      if (!Number.isFinite(val)) continue;
      const resid = val - planeAt(uu, vv);
      if (resid > domeAbovePlane) {
        domeAbovePlane = resid;
        domeU = uu;
        domeV = vv;
      }
    }
  }

  return {
    evalAt: (u: number, v: number, totalW: number, totalH: number) => {
      const tr = Math.min(rows - 1, Math.max(0, Math.round(v * (rows - 1))));
      const tc = Math.min(cols - 1, Math.max(0, Math.round(u * (cols - 1))));
      const tz = values[tr * cols + tc];
      if (!Number.isFinite(tz)) {
        return { surfaceElevM: null, pointAbovePlane: 0, effectiveMoundM: 0 };
      }
      const pointAbovePlane = Math.max(0, tz - planeAt(u, v) - 0.5);
      const distToDomeM = Math.hypot((u - domeU) * totalW, (v - domeV) * totalH);
      // If a real tumulus dome exists (>= 1.8 m above surrounding ground plane),
      // anomalies inside/on its flank carry the tumulus overburden above the ancient ground level
      const hasDome = domeAbovePlane >= 1.8 && distToDomeM <= 34;
      const effectiveMoundM = hasDome
        ? Math.max(pointAbovePlane, 0.78 * (domeAbovePlane - 0.5))
        : pointAbovePlane;
      return {
        surfaceElevM: Number(tz.toFixed(1)),
        pointAbovePlane,
        effectiveMoundM,
      };
    },
  };
}

function classifyCluster(
  polarity: 'void' | 'dense',
  widthM: number,
  lengthM: number,
  areaM2: number,
  aspectRatio: number,
  circularity: number,
  edgeGradient: number,
  robustSigma: number,
  nearTunnelEndpoint: boolean
): { category: AnomalyCategory; title: string; reason: string } {
  const sharpRim = edgeGradient > robustSigma * 0.85;

  if (nearTunnelEndpoint && areaM2 <= 8.5) {
    return {
      category: 'tunel_kapagi',
      title: 'Tünel Giriş Kapağı / Şaft',
      reason: 'doğrusal tünel hattı ucunda yüksek gradyanlı kapak / giriş geçişi',
    };
  }

  if (polarity === 'void') {
    if (aspectRatio >= 2.25 && lengthM >= 3.4 && (widthM < 4.4 || aspectRatio >= 3.8)) {
      return {
        category: 'tunel',
        title: 'Tünel / Geçit Koridoru',
        reason: 'uzunlamasına düşük yoğunluklu koridor boşluğu',
      };
    }
    if (
      lengthM >= 1.3 &&
      lengthM <= 4.3 &&
      widthM >= 0.5 &&
      widthM <= 2.3 &&
      aspectRatio >= 1.45 &&
      aspectRatio < 2.6
    ) {
      return {
        category: 'lahit',
        title: 'Lahit / Taş Sanduka',
        reason: 'dikdörtgen kesitli keskin kenarlı kompakt boşluk',
      };
    }
    if (areaM2 <= 4.0 && lengthM <= 2.4 && circularity >= 0.42) {
      return {
        category: sharpRim ? 'kup' : 'tunel_kapagi',
        title: sharpRim ? 'Küp / Gömü Objesi' : 'Kuyu Ağzı / Giriş Kapağı',
        reason: sharpRim
          ? 'dairesel simetrili lokalize yüksek kontrast odak'
          : 'kompakt düşey şaft / kapak boşluğu',
      };
    }
    if (areaM2 >= 4.0) {
      return {
        category: 'mezar',
        title: 'Mezar / Oda Boşluğu',
        reason: 'kapalı hacimli belirgin yeraltı oda / mahzen boşluğu',
      };
    }
    return {
      category: 'kup',
      title: 'Kompakt Boşluk / Küp',
      reason: 'küçük çaplı izole düşük yoğunluk anomalisi',
    };
  }

  // Dense / positive polarity anomalies (stone cap, masonry wall, metallic/dense mass)
  if (aspectRatio >= 2.3 && lengthM >= 3.0) {
    return {
      category: 'duvar_yapi',
      title: 'Duvar / Yapı Temeli',
      reason: 'doğrusal yüksek yoğunluklu taş/duvar sürekliliği',
    };
  }
  if (areaM2 <= 4.2 && circularity >= 0.45) {
    return {
      category: 'tunel_kapagi',
      title: 'Taş Kapama / Yoğun Obje',
      reason: 'yüksek yoğunluklu kompakt taş kapak veya metal/küp sinyali',
    };
  }
  return {
    category: 'yogun_kutle',
    title: 'Yoğun Kütle / Yapı Taşı',
    reason: 'çevre zemine göre belirgin yüksek yoğunluk anomalisi',
  };
}

export interface DetectAnomalyOptions {
  allowRawSensorMetal?: boolean;
  volumetricData?: VolumetricDeviceData | null;
}

export function detectSubsurfaceAnomalies(
  grid: ProcessedGrid | null,
  terrainGrid?: ProcessedGrid | null,
  broadGrid?: ProcessedGrid | null,
  options?: DetectAnomalyOptions
): DetectedAnomaly[] {
  if (!grid || grid.cols < 8 || grid.rows < 8) return [];

  const { cols, rows, bounds } = grid;
  const { cellW, cellH, totalW, totalH } = computeGridCellMeters(grid);
  const edgeMargin = Math.max(
    0,
    Math.min(Math.floor(Math.min(cols, rows) / 6), Math.round(bounds.analysisEdgeMargin ?? 0))
  );
  const { res, std, robustSigma, minRes, maxRes } = buildResidualField(grid);
  const rawClusters = extractConnectedClusters(res, cols, rows, std, robustSigma, minRes, maxRes, edgeMargin);

  if (rawClusters.length === 0) return [];

  const broadRadius = Math.max(3, Math.round(Math.min(cols, rows) * 0.07));
  const resBroad = buildSmoothedResidualField(res, cols, rows, broadRadius);
  const maxSitePeakAbs = Math.max(1e-7, Math.abs(minRes), Math.abs(maxRes));
  // Only treat terrainGrid as topographic surface overburden when its unit is true elevation meters ('m')
  const elevTerrainGrid = terrainGrid && terrainGrid.bounds.unit === 'm' ? terrainGrid : null;
  const moundModel = buildTerrainMoundModel(elevTerrainGrid);

  // Extract wide-scale detrended terrain residual (unaffected by 5x5 Filter 59 high-pass peak suppression on large deep anomalies)
  let terrainWideRes: Float32Array | null = null;
  let terrainWideCols = 0;
  let terrainWideRows = 0;
  let maxTerrainWideAbs = 0;
  if (elevTerrainGrid && elevTerrainGrid.cols >= 12 && elevTerrainGrid.rows >= 12) {
    terrainWideCols = elevTerrainGrid.cols;
    terrainWideRows = elevTerrainGrid.rows;
    const tVals = elevTerrainGrid.values;
    const tN = tVals.length;
    const wideRad = Math.max(5, Math.round(Math.min(terrainWideCols, terrainWideRows) * 0.2));
    const tBg = buildSmoothedResidualField(tVals, terrainWideCols, terrainWideRows, wideRad);
    terrainWideRes = new Float32Array(tN);
    for (let i = 0; i < tN; i++) {
      const d = tVals[i] - tBg[i];
      terrainWideRes[i] = d;
      const ad = Math.abs(d);
      if (ad > maxTerrainWideAbs) maxTerrainWideAbs = ad;
    }
  }

  // Normalize broadGrid (MOD 2) to z-scores so cross-scale raw unit mismatch never inflates spectralRatio
  let broadMed = 0;
  let broadStd = 1;
  if (broadGrid && broadGrid.values.length > 0) {
    const bVals = broadGrid.values;
    const bSorted = Float32Array.from(bVals).sort();
    broadMed = bSorted[Math.floor(bSorted.length * 0.5)] ?? 0;
    let bSq = 0;
    for (let i = 0; i < bVals.length; i++) {
      const d = bVals[i] - broadMed;
      bSq += d * d;
    }
    broadStd = Math.max(1e-7, Math.sqrt(bSq / bVals.length));
  }

  interface IntermediateCluster {
    cluster: RawCluster;
    u: number;
    v: number;
    x: number;
    y: number;
    radiusU: number;
    radiusV: number;
    widthM: number;
    lengthM: number;
    areaM2: number;
    aspectRatio: number;
    circularity: number;
    azimuthDeg: number;
    depthM: number;
    depthMinM: number;
    depthMaxM: number;
    edgeGradient: number;
    meanClusterAbs: number;
    peakToRobust: number;
    surfaceElevM: number | null;
    peakValue: number;
    contrastSigma: number;
    confidencePct: number;
  }

  const intermediate: IntermediateCluster[] = rawClusters.map((cl) => {
    let wSum = 0;
    let sumC = 0;
    let sumR = 0;
    let minC = cols;
    let maxC = 0;
    let minR = rows;
    let maxR = 0;
    let gradSum = 0;

    for (const idx of cl.cells) {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const w = Math.max(1e-6, Math.abs(res[idx]));
      wSum += w;
      sumC += c * w;
      sumR += r * w;
      if (c < minC) minC = c;
      if (c > maxC) maxC = c;
      if (r < minR) minR = r;
      if (r > maxR) maxR = r;

      const cL = Math.max(0, c - 1);
      const cR = Math.min(cols - 1, c + 1);
      const rD = Math.max(0, r - 1);
      const rU = Math.min(rows - 1, r + 1);
      const gx = (res[r * cols + cR] - res[r * cols + cL]) / 2;
      const gy = (res[rU * cols + c] - res[rD * cols + c]) / 2;
      gradSum += Math.hypot(gx, gy);
    }

    const meanC = sumC / wSum;
    const meanR = sumR / wSum;

    let ixx = 0;
    let iyy = 0;
    let ixy = 0;
    for (const idx of cl.cells) {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const w = Math.max(1e-6, Math.abs(res[idx]));
      const dx = (c - meanC) * cellW;
      const dy = (r - meanR) * cellH;
      ixx += w * dx * dx;
      iyy += w * dy * dy;
      ixy += w * dx * dy;
    }
    ixx /= wSum;
    iyy /= wSum;
    ixy /= wSum;

    const trace = ixx + iyy;
    const disc = Math.sqrt(Math.max(0, ((ixx - iyy) / 2) ** 2 + ixy * ixy));
    const eigMajor = Math.max((cellW * 0.5) ** 2, trace / 2 + disc);
    const eigMinor = Math.max((cellW * 0.4) ** 2, trace / 2 - disc);

    const lengthM = Math.max(cellW, 3.2 * Math.sqrt(eigMajor));
    const widthM = Math.max(cellW * 0.85, 3.2 * Math.sqrt(eigMinor));
    const areaM2 = Math.max(cellW * cellH, cl.cells.length * cellW * cellH);
    const aspectRatio = lengthM / Math.max(0.25, widthM);
    const azimuthRad = 0.5 * Math.atan2(2 * ixy, ixx - iyy);
    const azimuthDeg = ((90 - (azimuthRad * 180) / Math.PI) + 360) % 180;
    const circularity = Math.min(1, (4 * areaM2) / Math.max(1e-4, Math.PI * lengthM * lengthM));

    const isNarrowLinear = aspectRatio >= 2.25 && widthM < 3.8 && lengthM >= 3.4;

    const peakR = Math.floor(cl.peakIdx / cols);
    const peakC = cl.peakIdx % cols;
    const { halfWidthM, radialGradPerM } = estimateHalfWidthMeters(
      res,
      cols,
      rows,
      peakR,
      peakC,
      cl.peakAbs,
      cellW,
      cellH,
      isNarrowLinear,
      azimuthRad
    );

    const u = meanC / Math.max(1, cols - 1);
    const v = meanR / Math.max(1, rows - 1);
    const x = bounds.minX + u * (bounds.maxX - bounds.minX);
    const y = bounds.minY + v * (bounds.maxY - bounds.minY);
    const radiusU = Math.max(0.02, ((maxC - minC + 1) / Math.max(1, cols - 1)) * 0.52);
    const radiusV = Math.max(0.02, ((maxR - minR + 1) / Math.max(1, rows - 1)) * 0.52);

    const { surfaceElevM, pointAbovePlane, effectiveMoundM } = moundModel.evalAt(
      u,
      v,
      totalW,
      totalH
    );

    // Calibrated physics-based depth model (zero peak-ratio inversion):
    // - Narrow linear tunnels/walls (aspectRatio >= 2.25 && widthM < 3.8 && lengthM >= 3.4):
    //   strictly uses cross-sectional width so tunnel length never inflates apparent depth.
    // - 3D chambers / vaults / graves: combines 50%/25% radial half-width with true cluster footprint
    //   radius, wide terrain residual half-width (for genuine large features), and monotonic signal strength.
    const isSurferFiltered =
      (bounds.analysisEdgeMargin ?? 0) > 0 ||
      (elevTerrainGrid !== null && (grid.id.startsWith('mod1_') || grid.id.startsWith('mod2_')));
    const equivRadiusM = Math.sqrt(areaM2 / Math.PI);
    const geomHalfAxisM = Math.min(widthM * 0.82, Math.sqrt(widthM * lengthM) * 0.54);
    const footprintHalfM = (isSurferFiltered ? 0.88 : 0.8) * Math.min(equivRadiusM, geomHalfAxisM);
    const contrastSigmaLocal = cl.peakAbs / Math.max(1e-7, std);

    let terrainHalfWidthM = 0;
    let terrainPeakShare = 0;
    if (terrainWideRes && maxTerrainWideAbs > 0.15) {
      const tPeakR = Math.min(terrainWideRows - 1, Math.max(0, Math.round(v * (terrainWideRows - 1))));
      const tPeakC = Math.min(terrainWideCols - 1, Math.max(0, Math.round(u * (terrainWideCols - 1))));
      const tPeakAbs = Math.abs(terrainWideRes[tPeakR * terrainWideCols + tPeakC]);
      terrainPeakShare = tPeakAbs / Math.max(1e-7, maxTerrainWideAbs);
      if (!isNarrowLinear && tPeakAbs > maxTerrainWideAbs * 0.28) {
        const { cellW: tCellW, cellH: tCellH } = computeGridCellMeters(elevTerrainGrid!);
        const tEst = estimateHalfWidthMeters(
          terrainWideRes,
          terrainWideCols,
          terrainWideRows,
          tPeakR,
          tPeakC,
          tPeakAbs,
          tCellW,
          tCellH,
          false,
          azimuthRad
        );
        // Prevent small/weak features from inheriting an adjacent hill/broad slope half-width
        if (areaM2 >= 10.0 && contrastSigmaLocal >= 2.8 && terrainPeakShare >= 0.35) {
          terrainHalfWidthM = tEst.halfWidthM;
        } else if (areaM2 >= 4.0 && contrastSigmaLocal >= 2.2) {
          terrainHalfWidthM = Math.min(tEst.halfWidthM, footprintHalfM * 1.25);
        }
      }
    }

    const effectiveHalfM = isNarrowLinear
      ? halfWidthM
      : Math.max(halfWidthM, footprintHalfM, terrainHalfWidthM * 0.92);

    const shapeFactor = isNarrowLinear ? 1.38 : 1.32;
    const areaFactor = isNarrowLinear
      ? 1 + 0.08 * Math.min(2.2, Math.log1p(widthM * 2))
      : 1 + 0.16 * Math.min(3.5, Math.log1p(areaM2));
    const hwDepthM = Math.max(0.35, effectiveHalfM * shapeFactor * areaFactor);

    const eulerLengthM = Math.max(0.35, cl.peakAbs / Math.max(1e-7, radialGradPerM));
    const structuralIndex = isNarrowLinear ? 0.65 : 0.78;
    const eulerBoundedM = Math.max(
      hwDepthM * 0.72,
      Math.min(hwDepthM * 1.35, eulerLengthM * structuralIndex)
    );
    const coreDepthM = 0.82 * hwDepthM + 0.18 * eulerBoundedM;

    // Upward-continuation persistence from smoothed residual field (strong/deep bodies persist; shallow noise fades)
    const persistence = Math.max(
      0,
      Math.min(1, Math.abs(resBroad[cl.peakIdx]) / Math.max(1e-7, cl.peakAbs))
    );
    const persistenceMult = isNarrowLinear
      ? 0.94 + 0.28 * persistence
      : 0.84 + 0.56 * persistence;

    // Monotonic positive signal-strength & site-contrast scaling (weak/shallow ripples attenuate downward;
    // strong dominant deep structures reach full volumetric depth; Filter 59 sharp small spikes don't penalize broad chambers)
    const sitePeakShare = cl.peakAbs / Math.max(1e-7, maxSitePeakAbs);
    const effectivePeakShare =
      maxTerrainWideAbs > 0.15 && areaM2 >= 10.0
        ? Math.max(sitePeakShare * 0.45, terrainPeakShare)
        : sitePeakShare;
    const sigmaNorm = Math.max(0, Math.min(1, (contrastSigmaLocal - 1.2) / 4.8));
    const shareNorm = Math.max(0, Math.min(1, (effectivePeakShare - 0.12) / 0.76));
    const strengthScore =
      maxTerrainWideAbs > 0.15 && areaM2 >= 10.0
        ? 0.42 * sigmaNorm + 0.58 * shareNorm
        : isSurferFiltered && areaM2 >= 20.0
          ? 0.72 * sigmaNorm + 0.28 * Math.max(shareNorm, sigmaNorm * 0.85)
          : 0.52 * sigmaNorm + 0.48 * shareNorm;
    const strengthMult = isNarrowLinear
      ? 0.8 + 0.36 * strengthScore
      : 0.44 + 0.88 * strengthScore;

    const baseSubsurfaceDepth = coreDepthM * persistenceMult * strengthMult;
    const moundWeight = 0.45 + 0.55 * strengthScore;
    const moundOverburden = isNarrowLinear
      ? 0.12 * Math.min(2.0, pointAbovePlane)
      : (areaM2 >= 6.0 ? 0.8 * effectiveMoundM : 0.4 * pointAbovePlane) * moundWeight;
    const rawDepthM = Math.max(0.35, baseSubsurfaceDepth + moundOverburden);

    let depthM = Number(rawDepthM.toFixed(2));
    let depthMinM = Number((depthM * 0.85).toFixed(2));
    let depthMaxM = Number((depthM * 1.16).toFixed(2));

    // When true 3D volumetric device slices exist (3D GPR / 3D Magnetometer / ERT), measure exact peak depth
    const volData = options?.volumetricData;
    if (volData && volData.values.length === volData.nx * volData.ny * volData.nz) {
      const ix = Math.min(volData.nx - 1, Math.max(0, Math.round(u * (volData.nx - 1))));
      const iy = Math.min(volData.ny - 1, Math.max(0, Math.round(v * (volData.ny - 1))));
      let bestIz = -1;
      let bestScore = -Infinity;
      const colScores = new Float32Array(volData.nz);
      for (let iz = 0; iz < volData.nz; iz++) {
        const val = volData.values[iz * volData.ny * volData.nx + iy * volData.nx + ix];
        const score = cl.polarity === 'void' ? -val : val;
        colScores[iz] = score;
        if (score > bestScore) {
          bestScore = score;
          bestIz = iz;
        }
      }
      if (bestIz >= 0 && bestScore > 0.08) {
        const dz = volData.maxDepthM / Math.max(1, volData.nz - 1);
        const measuredDepth = Math.max(0.2, bestIz * dz);
        let zLo = bestIz;
        let zHi = bestIz;
        const halfPeak = bestScore * 0.5;
        while (zLo > 0 && colScores[zLo - 1] >= halfPeak) zLo--;
        while (zHi < volData.nz - 1 && colScores[zHi + 1] >= halfPeak) zHi++;
        depthM = Number(measuredDepth.toFixed(2));
        depthMinM = Number(Math.max(0.1, zLo * dz - dz * 0.35).toFixed(2));
        depthMaxM = Number(Math.min(volData.maxDepthM, zHi * dz + dz * 0.35).toFixed(2));
      }
    }

    const contrastSigma = cl.peakAbs / Math.max(1e-7, std);
    const meanClusterAbs = wSum / Math.max(1, cl.cells.length);
    const peakToRobust = cl.peakAbs / Math.max(1e-7, robustSigma);
    const confidencePct = Math.round(Math.max(42, Math.min(98, 40 + contrastSigma * 14)));

    return {
      cluster: cl,
      u,
      v,
      x,
      y,
      radiusU,
      radiusV,
      widthM: Number(widthM.toFixed(2)),
      lengthM: Number(lengthM.toFixed(2)),
      areaM2: Number(areaM2.toFixed(1)),
      aspectRatio,
      circularity,
      azimuthDeg: Math.round(azimuthDeg),
      depthM,
      depthMinM,
      depthMaxM,
      edgeGradient: gradSum / Math.max(1, cl.cells.length),
      meanClusterAbs,
      peakToRobust,
      surfaceElevM,
      peakValue: grid.values[cl.peakIdx],
      contrastSigma: Number(contrastSigma.toFixed(2)),
      confidencePct,
    };
  });

  intermediate.sort((a, b) => b.contrastSigma - a.contrastSigma);
  const top = intermediate.slice(0, 24);

  const tunnelCandidates = top.filter(
    (item) => item.cluster.polarity === 'void' && item.aspectRatio >= 2.25 && item.lengthM >= 3.4
  );

  const canDetectMetal = bounds.unit === 'Δm' || Boolean(options?.allowRawSensorMetal);
  const isRawSensorMode = Boolean(options?.allowRawSensorMetal);
  const isEmbossGrid = grid.id.startsWith('mod2_');

  const voidClusters = top.filter((t) => t.cluster.polarity === 'void');

  const isClusterMetalMagnetic = (item: IntermediateCluster): boolean => {
    if (!canDetectMetal || item.cluster.polarity !== 'dense') return false;
    if (item.aspectRatio >= 2.45 || item.areaM2 > 28.0 || item.circularity < 0.28) return false;

    const edgeGradRatio = item.edgeGradient / Math.max(1e-7, robustSigma);
    const peakSharpness = item.cluster.peakAbs / Math.max(1e-7, item.meanClusterAbs);

    // Compact sharp single-cell spike (common on 1-2m device grids or sharp metallic artifacts)
    if (item.cluster.cells.length < 2) {
      const minSingleSig = isRawSensorMode ? 3.2 : 3.8;
      const minSingleRob = isRawSensorMode ? 3.8 : 4.5;
      return (
        item.contrastSigma >= minSingleSig &&
        item.peakToRobust >= minSingleRob &&
        edgeGradRatio >= 1.25
      );
    }

    // 1. Check genuine bipolar magnetic dipole (compact strong positive pole + adjacent negative trough)
    const minDipoleSig = isRawSensorMode ? 3.0 : isEmbossGrid ? 3.2 : 2.35;
    const minDipoleRob = isRawSensorMode ? 3.6 : isEmbossGrid ? 3.8 : 2.75;
    const minVoidPairSig = isRawSensorMode ? 2.4 : isEmbossGrid ? 2.4 : 1.9;
    if (
      item.contrastSigma >= minDipoleSig &&
      item.peakToRobust >= minDipoleRob &&
      edgeGradRatio >= (isEmbossGrid ? 0.85 : 0.9) &&
      peakSharpness >= 1.06
    ) {
      const maxDipoleDistM = Math.min(14.0, Math.max(6.5, item.lengthM * 2.6));
      for (const other of voidClusters) {
        if (other.contrastSigma < minVoidPairSig || other.areaM2 > 28.0 || other.aspectRatio >= 2.6) {
          continue;
        }
        const distM = Math.hypot((item.u - other.u) * totalW, (item.v - other.v) * totalH);
        if (distM >= 0.5 && distM <= maxDipoleDistM) {
          const ampRatio =
            Math.min(item.cluster.peakAbs, other.cluster.peakAbs) /
            Math.max(1e-7, Math.max(item.cluster.peakAbs, other.cluster.peakAbs));
          if (ampRatio >= 0.2) {
            return true;
          }
        }
      }
    }

    // 2. Check compact high-contrast monopolar metallic / conductive impulse
    // Note: Do not veto against site-wide voids/mounds so metal targets beside deep chambers/hills remain detected.
    const minImpSig = isRawSensorMode ? 3.4 : isEmbossGrid ? 4.2 : 2.9;
    const minImpRob = isRawSensorMode ? 4.0 : isEmbossGrid ? 4.8 : 3.4;
    if (
      item.areaM2 <= 20.0 &&
      item.circularity >= 0.34 &&
      item.aspectRatio < 2.25 &&
      item.contrastSigma >= minImpSig &&
      item.peakToRobust >= minImpRob &&
      edgeGradRatio >= (isEmbossGrid ? 0.95 : 1.08) &&
      peakSharpness >= 1.08
    ) {
      return true;
    }

    return false;
  };

  return top.map((item, idx) => {
    const id = `#${idx + 1}`;
    let nearTunnelEndpoint = false;
    if (item.areaM2 <= 8.5 && !(item.aspectRatio >= 2.25 && item.lengthM >= 3.4)) {
      for (const tun of tunnelCandidates) {
        const dxM =
          (item.u - tun.u) *
          (bounds.maxX - bounds.minX) *
          (bounds.isGeographic ? 111320 * Math.cos((((bounds.minY + bounds.maxY) / 2) * Math.PI) / 180) : 1);
        const dyM = (item.v - tun.v) * (bounds.maxY - bounds.minY) * (bounds.isGeographic ? 111320 : 1);
        const distM = Math.hypot(dxM, dyM);
        if (distM > 0.5 && distM <= tun.lengthM * 0.72 + 3.2) {
          nearTunnelEndpoint = true;
          break;
        }
      }
    }

    const isMetalMagnetic = isClusterMetalMagnetic(item);

    const { category, title, reason } = isMetalMagnetic
      ? {
          category: 'yogun_kutle' as AnomalyCategory,
          title: 'Metal / Manyetik Yoğunluk',
          reason: 'kompakt yüksek genlikli metalik / manyetik sinyal odağı',
        }
      : classifyCluster(
          item.cluster.polarity,
          item.widthM,
          item.lengthM,
          item.areaM2,
          item.aspectRatio,
          item.circularity,
          item.edgeGradient,
          robustSigma,
          nearTunnelEndpoint
        );

    const decimals = bounds.unit === 'Δm' ? 4 : 2;
    const edgeNote = item.cluster.touchesEdge
      ? ' (Katman kenarına dayalı devamlılık göstermektedir; görünen ana gövde üzerinden yorumlandı.)'
      : '';
    const shortDesc = `~${item.depthM.toFixed(1)} m derinlikte ${item.widthM.toFixed(1)}×${item.lengthM.toFixed(1)} m ${title.toLowerCase()} (${reason}).`;
    const detailedComment = `${title}: Merkezden ${item.depthMinM.toFixed(1)}–${item.depthMaxM.toFixed(1)} m (tahmini ${item.depthM.toFixed(2)} m) derinlik bandında, ${item.widthM.toFixed(2)} m × ${item.lengthM.toFixed(2)} m (${item.areaM2.toFixed(1)} m²) boyutlarında, ${item.azimuthDeg}° doğrultusunda ${isMetalMagnetic ? 'yüksek kontrastlı metal/manyetik' : item.cluster.polarity === 'void' ? 'negatif boşluk' : 'pozitif yoğunluk'} sinyali (${item.peakValue.toFixed(decimals)} ${bounds.unit}, ${item.contrastSigma.toFixed(1)}σ kontrast).${edgeNote}`;

    return {
      id,
      index: idx + 1,
      category,
      title,
      polarity: item.cluster.polarity,
      isMetalMagnetic,
      x: item.x,
      y: item.y,
      u: item.u,
      v: item.v,
      radiusU: item.radiusU,
      radiusV: item.radiusV,
      widthM: item.widthM,
      lengthM: item.lengthM,
      areaM2: item.areaM2,
      azimuthDeg: item.azimuthDeg,
      depthM: item.depthM,
      depthMinM: item.depthMinM,
      depthMaxM: item.depthMaxM,
      surfaceElevM: item.surfaceElevM,
      peakValue: item.peakValue,
      contrastSigma: item.contrastSigma,
      confidencePct: item.confidencePct,
      shortDesc,
      detailedComment,
    };
  });
}

/**
 * Recovers verified compact metallic/magnetic detections from an un-eroded or 3x3-max-preserved
 * grid when quartile erosion / emboss on the active view attenuates positive metal peaks.
 */
export function mergeRawSensorMetalAnomalies(
  existing: DetectedAnomaly[],
  sensorGrid: ProcessedGrid | null,
  broadGrid?: ProcessedGrid | null,
  options?: DetectAnomalyOptions
): DetectedAnomaly[] {
  if (!sensorGrid) return existing;
  const rawMetal = detectSubsurfaceAnomalies(sensorGrid, null, broadGrid, {
    allowRawSensorMetal: options?.allowRawSensorMetal ?? true,
    volumetricData: options?.volumetricData ?? null,
  }).filter((a) => a.isMetalMagnetic);
  if (rawMetal.length === 0) return existing;

  const out = existing.map((a) => ({ ...a }));
  for (const m of rawMetal) {
    const match = out.find((e) => Math.hypot(e.u - m.u, e.v - m.v) < 0.085);
    if (match) {
      if (!match.isMetalMagnetic) {
        match.isMetalMagnetic = true;
        match.polarity = 'dense';
        match.category = 'yogun_kutle';
        match.title = 'Metal / Manyetik Yoğunluk';
        match.shortDesc = m.shortDesc;
        match.detailedComment = m.detailedComment;
      }
    } else {
      const nextIdx = out.length + 1;
      out.push({
        ...m,
        id: `#${nextIdx}`,
        index: nextIdx,
      });
    }
  }
  return out;
}

export function resolveSuiteAnomalies(
  suite: SurferBackgroundSuite | null | undefined,
  activeGrid: ProcessedGrid | null
): DetectedAnomaly[] {
  if (!suite || !activeGrid) return [];
  const broadGrid = suite.formats[3] || null;
  const volData = suite.volumetricData ?? null;
  const isFileSource = suite.sourceType === 'file';

  let resolved = detectSubsurfaceAnomalies(activeGrid, suite.terrainGrid, broadGrid, {
    allowRawSensorMetal: isFileSource && activeGrid.id === 'terrain',
    volumetricData: volData,
  });

  if (isFileSource) {
    if (suite.terrainGrid && activeGrid.id !== 'terrain') {
      resolved = mergeRawSensorMetalAnomalies(resolved, suite.terrainGrid, broadGrid, {
        allowRawSensorMetal: true,
        volumetricData: volData,
      });
    }
    const mod1Primary = suite.formats[0];
    if (mod1Primary && activeGrid.id !== mod1Primary.id) {
      resolved = mergeRawSensorMetalAnomalies(resolved, mod1Primary, broadGrid, {
        allowRawSensorMetal: false,
        volumetricData: volData,
      });
    }
  } else {
    // On Surfer coordinate/KML scans, MOD1 Katman 2 (3x3 max-preserved) retains compact metal spikes
    // that 5x5 lower-quartile erosion (MOD1 Katman 1/3) or NE emboss (MOD2) can attenuate.
    const mod1Preserved = suite.formats[1];
    if (mod1Preserved && activeGrid.id !== mod1Preserved.id) {
      resolved = mergeRawSensorMetalAnomalies(resolved, mod1Preserved, broadGrid, {
        allowRawSensorMetal: false,
        volumetricData: volData,
      });
    }
  }

  return resolved;
}

export function hitTestAnomalyAtNormalized(
  anomalies: DetectedAnomaly[],
  u: number,
  v: number
): DetectedAnomaly | null {
  let best: DetectedAnomaly | null = null;
  let bestDist = Infinity;
  for (const a of anomalies) {
    const rx = Math.max(0.032, a.radiusU);
    const ry = Math.max(0.032, a.radiusV);
    const normD = Math.hypot((u - a.u) / rx, (v - a.v) / ry);
    if (normD <= 1.25 && normD < bestDist) {
      bestDist = normD;
      best = a;
    }
  }
  return best;
}

export function extractCrossSectionProfile(
  anomalyGrid: ProcessedGrid,
  terrainGrid: ProcessedGrid | null,
  anomalies: DetectedAnomaly[],
  focusV = 0.5,
  samples = 80
): DepthProfilePoint[] {
  const { totalW } = computeGridCellMeters(anomalyGrid);
  const resField = buildResidualField(anomalyGrid);
  const points: DepthProfilePoint[] = [];

  const sampleGrid = (g: ProcessedGrid, u: number, v: number) => {
    const c = Math.min(g.cols - 1, Math.max(0, Math.round(u * (g.cols - 1))));
    const r = Math.min(g.rows - 1, Math.max(0, Math.round(v * (g.rows - 1))));
    return g.values[r * g.cols + c];
  };

  for (let i = 0; i < samples; i++) {
    const u = i / Math.max(1, samples - 1);
    const anomalyZ = sampleGrid(anomalyGrid, u, focusV);
    const surfaceZ = terrainGrid ? sampleGrid(terrainGrid, u, focusV) : anomalyZ;

    let estDepth = 0;
    for (const a of anomalies) {
      const dNorm = Math.hypot((u - a.u) / Math.max(0.04, a.radiusU), (focusV - a.v) / Math.max(0.04, a.radiusV));
      if (dNorm < 1.6) {
        const w = Math.exp(-(dNorm * dNorm) * 1.4);
        estDepth = Math.max(estDepth, a.depthM * w);
      }
    }
    if (estDepth === 0) {
      const c = Math.min(anomalyGrid.cols - 1, Math.max(0, Math.round(u * (anomalyGrid.cols - 1))));
      const r = Math.min(anomalyGrid.rows - 1, Math.max(0, Math.round(focusV * (anomalyGrid.rows - 1))));
      const edgeM = Math.round(anomalyGrid.bounds.analysisEdgeMargin ?? 0);
      const margin = edgeM > 0 ? edgeM : 0;
      if (
        r >= margin &&
        r <= anomalyGrid.rows - 1 - margin &&
        c >= margin &&
        c <= anomalyGrid.cols - 1 - margin
      ) {
        const localAbs = Math.abs(resField.res[r * anomalyGrid.cols + c]);
        if (localAbs > resField.std * 0.8) {
          estDepth = Number(((localAbs / Math.max(1e-7, resField.std)) * 1.15).toFixed(2));
        }
      }
    }

    points.push({
      distanceM: Number((u * totalW).toFixed(2)),
      u,
      v: focusV,
      surfaceZ,
      anomalyZ,
      estimatedDepthM: Number(estDepth.toFixed(2)),
    });
  }

  return points;
}

const RESIDUAL_CACHE = new WeakMap<ProcessedGrid, ReturnType<typeof buildResidualField>>();

function getCachedResidualField(grid: ProcessedGrid): ReturnType<typeof buildResidualField> {
  let cached = RESIDUAL_CACHE.get(grid);
  if (!cached) {
    cached = buildResidualField(grid);
    RESIDUAL_CACHE.set(grid, cached);
  }
  return cached;
}

export interface EvaluableLayerForMarker {
  id: string;
  label: string;
  sourceName: string;
  visible: boolean;
  grid: ProcessedGrid;
  anomalies: DetectedAnomaly[];
  volumetricData?: VolumetricDeviceData | null;
}

export function evaluatePointSubsurfaceAssessment(
  lat: number,
  lon: number,
  markerId: string,
  markerIndex: number,
  layers: EvaluableLayerForMarker[],
  activeLayerId?: string | null
): MarkerSubsurfaceAssessment {
  const eps = 1e-8;
  const coveringLayers = layers.filter((layer) => {
    const b = layer.grid.bounds;
    return (
      b.isGeographic &&
      lon >= b.minX - eps &&
      lon <= b.maxX + eps &&
      lat >= b.minY - eps &&
      lat <= b.maxY + eps
    );
  });

  if (coveringLayers.length === 0) {
    return {
      markerId,
      index: markerIndex,
      lat,
      lon,
      hasCoverage: false,
      layerLabel: null,
      sourceName: null,
      anomalyId: null,
      anomalyTitle: 'Analiz Alanı Dışında',
      depthM: null,
      depthMinM: null,
      depthMaxM: null,
      confidencePct: 0,
      contrastSigma: null,
      comment:
        'Bu işaretçi mevcut analiz katmanlarının sınırları dışında yer alıyor; derinlik ve anomali yorumu için bu koordinat üzerinde analiz çalıştırın.',
    };
  }

  const activeMatch = activeLayerId
    ? coveringLayers.find((l) => l.id === activeLayerId)
    : undefined;
  const visibleMatches = coveringLayers.filter((l) => l.visible);
  const chosenLayer =
    activeMatch ??
    (visibleMatches.length > 0
      ? visibleMatches[visibleMatches.length - 1]
      : coveringLayers[coveringLayers.length - 1]);

  const { grid, anomalies, volumetricData } = chosenLayer;
  const { minX, maxX, minY, maxY } = grid.bounds;
  const u = Math.min(1, Math.max(0, (lon - minX) / Math.max(1e-9, maxX - minX)));
  const v = Math.min(1, Math.max(0, (lat - minY) / Math.max(1e-9, maxY - minY)));

  // Check primary detected anomalies first (choose nearest within normalized radius <= 1.25)
  let bestAnom: DetectedAnomaly | null = null;
  let bestDist = Infinity;
  for (const a of anomalies) {
    const rx = Math.max(0.032, a.radiusU);
    const ry = Math.max(0.032, a.radiusV);
    const normD = Math.hypot((u - a.u) / rx, (v - a.v) / ry);
    if (normD <= 1.25 && normD < bestDist) {
      bestDist = normD;
      bestAnom = a;
    }
  }

  if (bestAnom) {
    const flankPenalty = Math.round(Math.max(0, bestDist - 0.45) * 14);
    const confidencePct = Math.round(Math.max(38, Math.min(98, bestAnom.confidencePct - flankPenalty)));
    return {
      markerId,
      index: markerIndex,
      lat,
      lon,
      hasCoverage: true,
      layerLabel: chosenLayer.label,
      sourceName: chosenLayer.sourceName,
      anomalyId: bestAnom.id,
      anomalyTitle: `${bestAnom.id} · ${bestAnom.title}`,
      depthM: bestAnom.depthM,
      depthMinM: bestAnom.depthMinM,
      depthMaxM: bestAnom.depthMaxM,
      confidencePct,
      contrastSigma: bestAnom.contrastSigma,
      comment: bestAnom.detailedComment,
    };
  }

  // Otherwise evaluate local residual signal & optional volumetric data at (u, v)
  const resField = getCachedResidualField(grid);
  const c = Math.min(grid.cols - 1, Math.max(0, Math.round(u * (grid.cols - 1))));
  const r = Math.min(grid.rows - 1, Math.max(0, Math.round(v * (grid.rows - 1))));
  const localRes = resField.res[r * grid.cols + c];
  const sigma = Math.abs(localRes) / Math.max(1e-7, resField.std);
  const isVoidTrend = localRes < 0;

  if (sigma >= 0.85) {
    let estDepthM = Number(Math.max(0.55, Math.min(4.8, 0.7 + sigma * 0.78)).toFixed(2));
    let estMinM = Number((estDepthM * 0.8).toFixed(2));
    let estMaxM = Number((estDepthM * 1.2).toFixed(2));

    if (
      volumetricData &&
      volumetricData.values.length === volumetricData.nx * volumetricData.ny * volumetricData.nz
    ) {
      const ix = Math.min(volumetricData.nx - 1, Math.max(0, Math.round(u * (volumetricData.nx - 1))));
      const iy = Math.min(volumetricData.ny - 1, Math.max(0, Math.round(v * (volumetricData.ny - 1))));
      let bestIz = -1;
      let bestScore = -Infinity;
      for (let iz = 0; iz < volumetricData.nz; iz++) {
        const val = volumetricData.values[iz * volumetricData.ny * volumetricData.nx + iy * volumetricData.nx + ix];
        const score = isVoidTrend ? -val : val;
        if (score > bestScore) {
          bestScore = score;
          bestIz = iz;
        }
      }
      if (bestIz >= 0 && bestScore > 0.1) {
        const dz = volumetricData.maxDepthM / Math.max(1, volumetricData.nz - 1);
        estDepthM = Number(Math.max(0.25, bestIz * dz).toFixed(2));
        estMinM = Number(Math.max(0.15, estDepthM * 0.82).toFixed(2));
        estMaxM = Number(Math.min(volumetricData.maxDepthM, estDepthM * 1.18).toFixed(2));
      }
    }

    const confidencePct = Math.round(Math.max(22, Math.min(54, 16 + sigma * 14)));
    const polarityLabel = isVoidTrend
      ? 'negatif boşluk / gevşek zemin eğilimi'
      : 'pozitif yoğunluk / sert kütle eğilimi';
    const anomalyTitle = 'Zayıf Geçiş / Lokal Kontrast';
    return {
      markerId,
      index: markerIndex,
      lat,
      lon,
      hasCoverage: true,
      layerLabel: chosenLayer.label,
      sourceName: chosenLayer.sourceName,
      anomalyId: null,
      anomalyTitle,
      depthM: estDepthM,
      depthMinM: estMinM,
      depthMaxM: estMaxM,
      confidencePct,
      contrastSigma: Number(sigma.toFixed(2)),
      comment: `${anomalyTitle}: Ana anomali kümesi eşiğinin altında ${sigma.toFixed(1)}σ ${polarityLabel} gözleniyor (tahmini ~${estDepthM.toFixed(2)} m derinlikte sınırlı anomali izi).`,
    };
  }

  const bgConfidence = Math.round(Math.max(8, Math.min(24, 8 + sigma * 18)));
  return {
    markerId,
    index: markerIndex,
    lat,
    lon,
    hasCoverage: true,
    layerLabel: chosenLayer.label,
    sourceName: chosenLayer.sourceName,
    anomalyId: null,
    anomalyTitle: 'Doğal Zemin / Anomali Tespit Edilmedi',
    depthM: 0,
    depthMinM: 0,
    depthMaxM: 0,
    confidencePct: bgConfidence,
    contrastSigma: Number(sigma.toFixed(2)),
    comment: `Doğal zemin seviyesi (${sigma.toFixed(2)}σ arka plan sapması); bu koordinatta belirgin bir yeraltı boşluğu veya yoğun kütle anomalisi tespit edilmedi.`,
  };
}

