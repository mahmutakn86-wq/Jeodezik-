import type { SurveyGrid } from './geodesy';

export interface PointDerivative {
  residualZ: number;
  regionalZ: number;
  slopeDeg: number;
  aspectDeg: number;
  curvature: number;
}

export interface TerrainDerivatives {
  points: PointDerivative[];
  planeA: number;
  planeB: number;
  planeC: number;
  residualMin: number;
  residualMax: number;
  residualStd: number;
  slopeMin: number;
  slopeMax: number;
  slopeMean: number;
  curvatureMin: number;
  curvatureMax: number;
  trendSlopeDeg: number;
  trendAspectDeg: number;
}

function solve3x3(m: number[][], rhs: number[]): [number, number, number] {
  const a = m.map((row, idx) => [...row, rhs[idx]]);
  for (let col = 0; col < 3; col++) {
    let pivotRow = col;
    let pivotVal = Math.abs(a[col][col]);
    for (let r = col + 1; r < 3; r++) {
      if (Math.abs(a[r][col]) > pivotVal) {
        pivotVal = Math.abs(a[r][col]);
        pivotRow = r;
      }
    }
    if (pivotVal < 1e-12) return [0, 0, rhs[2] / Math.max(m[2][2], 1)];
    if (pivotRow !== col) {
      const tmp = a[col];
      a[col] = a[pivotRow];
      a[pivotRow] = tmp;
    }
    const diag = a[col][col];
    for (let c = col; c <= 3; c++) a[col][c] /= diag;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const factor = a[r][col];
      for (let c = col; c <= 3; c++) a[r][c] -= factor * a[col][c];
    }
  }
  return [a[0][3], a[1][3], a[2][3]];
}

/**
 * Computes mathematically exact terrain derivatives directly from the grid's Z elevations:
 * - Regional planar trend (OLS plane z = a*x + b*y + c) and detrended Residual_Z = z - regionalZ
 * - Slope (degrees) via finite differences
 * - Aspect (degrees clockwise from grid north, 0-360)
 * - Laplacian curvature (1/m; negative = convex ridge/mound, positive = concave depression)
 */
export function computeTerrainDerivatives(grid: SurveyGrid): TerrainDerivatives {
  const { rows, cols, points, config } = grid;
  const n = points.length;

  if (n === 0 || rows === 0 || cols === 0) {
    return {
      points: [],
      planeA: 0,
      planeB: 0,
      planeC: 0,
      residualMin: 0,
      residualMax: 0,
      residualStd: 0,
      slopeMin: 0,
      slopeMax: 0,
      slopeMean: 0,
      curvatureMin: 0,
      curvatureMax: 0,
      trendSlopeDeg: 0,
      trendAspectDeg: 0,
    };
  }

  // Ordinary least-squares planar trend fit: z ≈ a*eastM + b*northM + c
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  let sx = 0;
  let sy = 0;
  let sxz = 0;
  let syz = 0;
  let sz = 0;

  for (let i = 0; i < n; i++) {
    const p = points[i];
    const x = p.localX;
    const y = p.localY;
    const z = p.z;
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
    sx += x;
    sy += y;
    sxz += x * z;
    syz += y * z;
    sz += z;
  }

  const [planeA, planeB, planeC] = solve3x3(
    [
      [sxx, sxy, sx],
      [sxy, syy, sy],
      [sx, sy, n],
    ],
    [sxz, syz, sz]
  );

  const dx = Math.max(config.stepX, 1e-6);
  const dy = Math.max(config.stepY, 1e-6);
  const dx2 = dx * dx;
  const dy2 = dy * dy;
  const zAt = (r: number, c: number) => {
    const rr = Math.max(0, Math.min(rows - 1, r));
    const cc = Math.max(0, Math.min(cols - 1, c));
    return points[rr * cols + cc].z;
  };

  const derived = new Array<PointDerivative>(n);
  let residualMin = Infinity;
  let residualMax = -Infinity;
  let residualSum = 0;
  let residualSqSum = 0;
  let slopeMin = Infinity;
  let slopeMax = -Infinity;
  let slopeSum = 0;
  let curvatureMin = Infinity;
  let curvatureMax = -Infinity;

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const idx = r * cols + c;
      const p = points[idx];
      const regionalZ = planeA * p.localX + planeB * p.localY + planeC;
      const residualZ = p.z - regionalZ;

      const zW = zAt(r, c - 1);
      const zE = zAt(r, c + 1);
      const zS = zAt(r - 1, c);
      const zN = zAt(r + 1, c);
      const zC = p.z;

      const spanX = c > 0 && c < cols - 1 ? 2 * dx : dx;
      const spanY = r > 0 && r < rows - 1 ? 2 * dy : dy;
      const dzdx = (zE - zW) / spanX;
      const dzdy = (zN - zS) / spanY;

      const slopeRad = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy));
      const slopeDeg = (slopeRad * 180) / Math.PI;

      // Downslope aspect clockwise from local +Y (North)
      let aspectDeg = 0;
      if (Math.abs(dzdx) > 1e-10 || Math.abs(dzdy) > 1e-10) {
        const downX = -dzdx;
        const downY = -dzdy;
        aspectDeg = (Math.atan2(downX, downY) * 180) / Math.PI;
        if (aspectDeg < 0) aspectDeg += 360;
      }

      const d2zdx2 = cols >= 3 ? (zE - 2 * zC + zW) / dx2 : 0;
      const d2zdy2 = rows >= 3 ? (zN - 2 * zC + zS) / dy2 : 0;
      const curvature = d2zdx2 + d2zdy2;

      derived[idx] = {
        residualZ,
        regionalZ,
        slopeDeg,
        aspectDeg,
        curvature,
      };

      if (residualZ < residualMin) residualMin = residualZ;
      if (residualZ > residualMax) residualMax = residualZ;
      residualSum += residualZ;
      residualSqSum += residualZ * residualZ;

      if (slopeDeg < slopeMin) slopeMin = slopeDeg;
      if (slopeDeg > slopeMax) slopeMax = slopeDeg;
      slopeSum += slopeDeg;

      if (curvature < curvatureMin) curvatureMin = curvature;
      if (curvature > curvatureMax) curvatureMax = curvature;
    }
  }

  const meanRes = residualSum / n;
  const residualStd = Math.sqrt(Math.max(0, residualSqSum / n - meanRes * meanRes));
  const trendSlopeDeg = (Math.atan(Math.sqrt(planeA * planeA + planeB * planeB)) * 180) / Math.PI;
  let trendAspectDeg = 0;
  if (Math.abs(planeA) > 1e-10 || Math.abs(planeB) > 1e-10) {
    trendAspectDeg = (Math.atan2(-planeA, -planeB) * 180) / Math.PI;
    if (trendAspectDeg < 0) trendAspectDeg += 360;
  }

  return {
    points: derived,
    planeA,
    planeB,
    planeC,
    residualMin,
    residualMax,
    residualStd,
    slopeMin,
    slopeMax,
    slopeMean: slopeSum / n,
    curvatureMin,
    curvatureMax,
    trendSlopeDeg,
    trendAspectDeg,
  };
}
