import { DetectedAnomaly, ProcessedGrid, VolumetricDeviceData, VoxlerPaletteId } from '../types/geo';
import { sampleVoxlerColor, sampleVoxlerColorAlpha } from './volumeFilters';

export interface SubsurfaceVolume {
  nx: number;
  ny: number;
  nz: number;
  /** Row-major [z * ny * nx + y * nx + x] where z=0 is surface (0 m), z=nz-1 is maxDepthM. Values in [-1, 1]. */
  values: Float32Array;
  gradX: Float32Array;
  gradY: Float32Array;
  gradZ: Float32Array;
  minVal: number;
  maxVal: number;
  maxDepthM: number;
  widthM: number;
  lengthM: number;
}

export interface IsosurfaceMeshData {
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  triangleCount: number;
}

export interface StreamlineData {
  positions: Float32Array;
  colors: Float32Array;
}

function sampleGridBilinear(grid: ProcessedGrid, u: number, v: number): number {
  const { cols, rows, values } = grid;
  const cu = Math.max(0, Math.min(1, u)) * (cols - 1);
  const cv = Math.max(0, Math.min(1, v)) * (rows - 1);
  const c0 = Math.floor(cu);
  const r0 = Math.floor(cv);
  const c1 = Math.min(cols - 1, c0 + 1);
  const r1 = Math.min(rows - 1, r0 + 1);
  const tx = cu - c0;
  const ty = cv - r0;

  const v00 = values[r0 * cols + c0];
  const v10 = values[r0 * cols + c1];
  const v01 = values[r1 * cols + c0];
  const v11 = values[r1 * cols + c1];

  const a = v00 * (1 - tx) + v10 * tx;
  const b = v01 * (1 - tx) + v11 * tx;
  return a * (1 - ty) + b * ty;
}

function estimateGridMedian(grid: ProcessedGrid): number {
  const vals = grid.values;
  const n = vals.length;
  if (n === 0) return 0;
  const step = Math.max(1, Math.floor(n / 4096));
  const sample: number[] = [];
  for (let i = 0; i < n; i += step) {
    sample.push(vals[i]);
  }
  sample.sort((a, b) => a - b);
  return sample[Math.floor(sample.length * 0.5)] ?? 0;
}

/**
 * Builds a deterministic 3D subsurface voxel volume (X × Y × Depth)
 * directly from the processed geophysical grids (primary MOD1, regional MOD2,
 * terrain DEM, and detected anomalies with real depth bands).
 */
export function buildSubsurfaceVolume(
  primaryGrid: ProcessedGrid,
  broadGrid: ProcessedGrid | null,
  terrainGrid: ProcessedGrid | null,
  anomalies: DetectedAnomaly[],
  volumetricData?: VolumetricDeviceData | null
): SubsurfaceVolume {
  const { bounds } = primaryGrid;

  // Estimate physical lateral extent (meters)
  let widthM = 55;
  let lengthM = 55;
  if (bounds.isGeographic) {
    const midLatRad = (((bounds.minY + bounds.maxY) * 0.5) * Math.PI) / 180;
    lengthM = Math.max(4, (bounds.maxY - bounds.minY) * 111320);
    widthM = Math.max(4, (bounds.maxX - bounds.minX) * 111320 * Math.max(0.1, Math.cos(midLatRad)));
  } else {
    widthM = Math.max(4, bounds.maxX - bounds.minX);
    lengthM = Math.max(4, bounds.maxY - bounds.minY);
  }

  // If measured 3D device volumetric data is supplied (e.g. 3D GPR C-scan, 3D magnetometer, Voxler CSV),
  // build the 4D volume directly from measured subsurface depth slices.
  if (
    volumetricData &&
    volumetricData.nx >= 4 &&
    volumetricData.ny >= 4 &&
    volumetricData.nz >= 3 &&
    volumetricData.values.length === volumetricData.nx * volumetricData.ny * volumetricData.nz
  ) {
    const { nx, ny, nz, maxDepthM } = volumetricData;
    const total = nx * ny * nz;
    const values = Float32Array.from(volumetricData.values);
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (let i = 0; i < total; i++) {
      const v = Math.max(-1, Math.min(1, values[i]));
      values[i] = v;
      if (v < minVal) minVal = v;
      if (v > maxVal) maxVal = v;
    }

    const gradX = new Float32Array(total);
    const gradY = new Float32Array(total);
    const gradZ = new Float32Array(total);
    for (let iz = 0; iz < nz; iz++) {
      const zm = Math.max(0, iz - 1);
      const zp = Math.min(nz - 1, iz + 1);
      for (let iy = 0; iy < ny; iy++) {
        const ym = Math.max(0, iy - 1);
        const yp = Math.min(ny - 1, iy + 1);
        for (let ix = 0; ix < nx; ix++) {
          const xm = Math.max(0, ix - 1);
          const xp = Math.min(nx - 1, ix + 1);
          const idx = iz * ny * nx + iy * nx + ix;
          gradX[idx] = (values[iz * ny * nx + iy * nx + xp] - values[iz * ny * nx + iy * nx + xm]) * 0.5;
          gradY[idx] = (values[iz * ny * nx + yp * nx + ix] - values[iz * ny * nx + ym * nx + ix]) * 0.5;
          gradZ[idx] = (values[zp * ny * nx + iy * nx + ix] - values[zm * ny * nx + iy * nx + ix]) * 0.5;
        }
      }
    }

    return {
      nx,
      ny,
      nz,
      values,
      gradX,
      gradY,
      gradZ,
      minVal: Number.isFinite(minVal) ? minVal : -1,
      maxVal: Number.isFinite(maxVal) ? maxVal : 1,
      maxDepthM,
      widthM,
      lengthM,
    };
  }

  const nx = 44;
  const ny = 44;
  const nz = 26;

  const maxAnomalyDepth = anomalies.reduce((mx, a) => Math.max(mx, a.depthMaxM || a.depthM), 12);
  const maxDepthM = Math.max(20, Math.ceil(maxAnomalyDepth * 1.28));

  const isAnomaly = bounds.unit === 'Δm';
  const refPrimary = isAnomaly ? 0 : bounds.meanZ;
  const halfSpanPrimary = Math.max(
    1e-6,
    Math.max(Math.abs(bounds.displayMaxZ - refPrimary), Math.abs(refPrimary - bounds.displayMinZ))
  );

  const bBounds = broadGrid?.bounds;
  const refBroad = bBounds ? (bBounds.unit === 'Δm' ? 0 : bBounds.meanZ) : 0;
  const halfSpanBroad = bBounds
    ? Math.max(
        1e-6,
        Math.max(Math.abs(bBounds.displayMaxZ - refBroad), Math.abs(refBroad - bBounds.displayMinZ))
      )
    : 1;

  // Precompute anomaly ellipsoids in normalized (u, v, w) space
  const kernels = anomalies.map((a) => {
    const wCenter = Math.max(0.04, Math.min(0.95, a.depthM / maxDepthM));
    const bandHalf = Math.max(1.2, (a.depthMaxM - a.depthMinM) * 0.55);
    const rw = Math.max(0.075, bandHalf / maxDepthM);
    const isMetal = Boolean(a.isMetalMagnetic);
    const ru = Math.max(isMetal ? 0.055 : 0.045, Math.min(0.22, a.radiusU * (isMetal ? 1.2 : 1.05)));
    const rv = Math.max(isMetal ? 0.055 : 0.045, Math.min(0.22, a.radiusV * (isMetal ? 1.2 : 1.05)));
    const sign = a.polarity === 'void' ? -1 : 1;
    const strength = isMetal
      ? Math.min(1.0, 0.62 + Math.min(4, a.contrastSigma) * 0.11)
      : sign * Math.min(1.0, 0.45 + Math.min(4, a.contrastSigma) * 0.14);
    const rad = (a.azimuthDeg * Math.PI) / 180;
    return {
      u: a.u,
      v: a.v,
      w: wCenter,
      invRu2: 1 / (ru * ru),
      invRv2: 1 / (rv * rv),
      invRw2: 1 / (rw * rw),
      cosA: Math.cos(rad),
      sinA: Math.sin(rad),
      strength,
      isMetal,
    };
  });

  const total = nx * ny * nz;
  const values = new Float32Array(total);
  let minVal = Infinity;
  let maxVal = -Infinity;

  // Pre-sample 2D grids on (nx × ny)
  const surfNorm = new Float32Array(nx * ny);
  const broadNorm = new Float32Array(nx * ny);
  const reliefMod = new Float32Array(nx * ny);

  const tMin = terrainGrid ? terrainGrid.bounds.displayMinZ : 0;
  const tSpan = terrainGrid ? Math.max(1e-5, terrainGrid.bounds.displayMaxZ - tMin) : 1;

  for (let iy = 0; iy < ny; iy++) {
    const v = iy / (ny - 1);
    for (let ix = 0; ix < nx; ix++) {
      const u = ix / (nx - 1);
      const pVal = sampleGridBilinear(primaryGrid, u, v);
      surfNorm[iy * nx + ix] = Math.max(-1, Math.min(1, (pVal - refPrimary) / halfSpanPrimary));

      if (broadGrid) {
        const bVal = sampleGridBilinear(broadGrid, u, v);
        broadNorm[iy * nx + ix] = Math.max(-1, Math.min(1, (bVal - refBroad) / halfSpanBroad));
      }

      if (terrainGrid) {
        const tVal = sampleGridBilinear(terrainGrid, u, v);
        reliefMod[iy * nx + ix] = (tVal - tMin) / tSpan - 0.5;
      }
    }
  }

  for (let iz = 0; iz < nz; iz++) {
    const w = iz / (nz - 1); // 0 = surface (0 m), 1 = maxDepthM
    const shallowWeight = Math.exp(-w * 5.2);
    const regionalWeight = Math.exp(-Math.pow((w - 0.32) / 0.42, 2)) * 0.55;

    for (let iy = 0; iy < ny; iy++) {
      const v = iy / (ny - 1);
      for (let ix = 0; ix < nx; ix++) {
        const u = ix / (nx - 1);
        const idx2 = iy * nx + ix;

        let val = surfNorm[idx2] * shallowWeight + broadNorm[idx2] * regionalWeight + reliefMod[idx2] * 0.08 * shallowWeight;
        let metalFloor = 0;

        for (let k = 0; k < kernels.length; k++) {
          const ker = kernels[k];
          const dw = w - ker.w;
          const ew = dw * dw * ker.invRw2;
          if (ew > 5.5) continue;
          const du = u - ker.u;
          const dv = v - ker.v;
          const duRot = du * ker.cosA + dv * ker.sinA;
          const dvRot = -du * ker.sinA + dv * ker.cosA;
          const d2 = duRot * duRot * ker.invRu2 + dvRot * dvRot * ker.invRv2 + ew;
          if (d2 < 6.0) {
            const contrib = ker.strength * Math.exp(-0.5 * d2);
            val += contrib;
            if (ker.isMetal && contrib > metalFloor) {
              metalFloor = contrib;
            }
          }
        }

        if (metalFloor > 0.14 && val < metalFloor) {
          val = metalFloor;
        }
        val = Math.max(-1, Math.min(1, val));
        const idx3 = iz * ny * nx + iy * nx + ix;
        values[idx3] = val;
        if (val < minVal) minVal = val;
        if (val > maxVal) maxVal = val;
      }
    }
  }

  // Compute 3D central difference gradients
  const gradX = new Float32Array(total);
  const gradY = new Float32Array(total);
  const gradZ = new Float32Array(total);

  for (let iz = 0; iz < nz; iz++) {
    const zm = Math.max(0, iz - 1);
    const zp = Math.min(nz - 1, iz + 1);
    for (let iy = 0; iy < ny; iy++) {
      const ym = Math.max(0, iy - 1);
      const yp = Math.min(ny - 1, iy + 1);
      for (let ix = 0; ix < nx; ix++) {
        const xm = Math.max(0, ix - 1);
        const xp = Math.min(nx - 1, ix + 1);
        const idx = iz * ny * nx + iy * nx + ix;
        gradX[idx] = (values[iz * ny * nx + iy * nx + xp] - values[iz * ny * nx + iy * nx + xm]) * 0.5;
        gradY[idx] = (values[iz * ny * nx + yp * nx + ix] - values[iz * ny * nx + ym * nx + ix]) * 0.5;
        gradZ[idx] = (values[zp * ny * nx + iy * nx + ix] - values[zm * ny * nx + iy * nx + ix]) * 0.5;
      }
    }
  }

  return {
    nx,
    ny,
    nz,
    values,
    gradX,
    gradY,
    gradZ,
    minVal: Number.isFinite(minVal) ? minVal : -1,
    maxVal: Number.isFinite(maxVal) ? maxVal : 1,
    maxDepthM,
    widthM,
    lengthM,
  };
}

/**
 * Builds a strict metal-only SubsurfaceVolume keeping ONLY regions around
 * verified metallic/magnetic anomalies (anomalies with isMetalMagnetic === true).
 * Returns an all-zero volume when no real metal/magnetic anomaly is detected.
 */
export function buildMetalOnlyVolume(
  vol: SubsurfaceVolume,
  anomalies: DetectedAnomaly[]
): SubsurfaceVolume {
  const { nx, ny, nz, values, maxDepthM } = vol;
  const total = nx * ny * nz;
  const out = new Float32Array(total);
  const gradX = new Float32Array(total);
  const gradY = new Float32Array(total);
  const gradZ = new Float32Array(total);

  const metalAnomalies = anomalies.filter((a) => a.isMetalMagnetic === true);
  if (metalAnomalies.length === 0) {
    return {
      ...vol,
      values: out,
      gradX,
      gradY,
      gradZ,
      minVal: 0,
      maxVal: 0,
    };
  }

  const kernels = metalAnomalies.map((a) => {
    const wCenter = Math.max(0.04, Math.min(0.95, a.depthM / Math.max(1, maxDepthM)));
    const bandHalf = Math.max(1.2, (a.depthMaxM - a.depthMinM) * 0.72);
    const rw = Math.max(0.095, bandHalf / Math.max(1, maxDepthM));
    const ru = Math.max(0.068, Math.min(0.26, a.radiusU * 1.55));
    const rv = Math.max(0.068, Math.min(0.26, a.radiusV * 1.55));
    const rad = (a.azimuthDeg * Math.PI) / 180;
    const amp = Math.min(1.0, 0.72 + Math.min(4, a.contrastSigma) * 0.09);
    return {
      u: a.u,
      v: a.v,
      w: wCenter,
      invRu2: 1 / (ru * ru),
      invRv2: 1 / (rv * rv),
      invRw2: 1 / (rw * rw),
      cosA: Math.cos(rad),
      sinA: Math.sin(rad),
      amp,
    };
  });

  let minVal = Infinity;
  let maxVal = -Infinity;

  for (let iz = 0; iz < nz; iz++) {
    const w = iz / (nz - 1);
    for (let iy = 0; iy < ny; iy++) {
      const v = iy / (ny - 1);
      for (let ix = 0; ix < nx; ix++) {
        const u = ix / (nx - 1);
        let maxMask = 0;
        let maxCore = 0;
        for (let k = 0; k < kernels.length; k++) {
          const ker = kernels[k];
          const dw = w - ker.w;
          const ew = dw * dw * ker.invRw2;
          if (ew > 6.5) continue;
          const du = u - ker.u;
          const dv = v - ker.v;
          const duRot = du * ker.cosA + dv * ker.sinA;
          const dvRot = -du * ker.sinA + dv * ker.cosA;
          const d2 = duRot * duRot * ker.invRu2 + dvRot * dvRot * ker.invRv2 + ew;
          if (d2 < 6.5) {
            const mask = Math.exp(-0.5 * Math.max(0, d2 - 0.65));
            const core = ker.amp * Math.exp(-0.5 * d2);
            if (mask > maxMask) maxMask = mask;
            if (core > maxCore) maxCore = core;
          }
        }
        const idx = iz * ny * nx + iy * nx + ix;
        if (maxMask > 0.015) {
          const posRaw = Math.max(0, values[idx]);
          out[idx] = Math.min(1, Math.max(posRaw * maxMask, maxCore));
        }
        if (out[idx] < minVal) minVal = out[idx];
        if (out[idx] > maxVal) maxVal = out[idx];
      }
    }
  }

  for (let iz = 0; iz < nz; iz++) {
    const zm = Math.max(0, iz - 1);
    const zp = Math.min(nz - 1, iz + 1);
    for (let iy = 0; iy < ny; iy++) {
      const ym = Math.max(0, iy - 1);
      const yp = Math.min(ny - 1, iy + 1);
      for (let ix = 0; ix < nx; ix++) {
        const xm = Math.max(0, ix - 1);
        const xp = Math.min(nx - 1, ix + 1);
        const idx = iz * ny * nx + iy * nx + ix;
        gradX[idx] = (out[iz * ny * nx + iy * nx + xp] - out[iz * ny * nx + iy * nx + xm]) * 0.5;
        gradY[idx] = (out[iz * ny * nx + yp * nx + ix] - out[iz * ny * nx + ym * nx + ix]) * 0.5;
        gradZ[idx] = (out[zp * ny * nx + iy * nx + ix] - out[zm * ny * nx + iy * nx + ix]) * 0.5;
      }
    }
  }

  return {
    ...vol,
    values: out,
    gradX,
    gradY,
    gradZ,
    minVal: Number.isFinite(minVal) ? minVal : 0,
    maxVal: Number.isFinite(maxVal) ? maxVal : 0,
  };
}

/**
 * Serializes a 3D SubsurfaceVolume into a uniform metric X,Y,Z,C CSV lattice
 * compatible with 3D volumetric importers, gridders, and 3D lattice filters.
 */
export function serializeVolumeToVoxlerCsv(
  vol: SubsurfaceVolume,
  grid?: ProcessedGrid | null,
  nxOut = 30,
  nyOut = 30,
  nzOut = 18
): string {
  const safeNx = Math.max(4, nxOut);
  const safeNy = Math.max(4, nyOut);
  const safeNz = Math.max(3, nzOut);

  const useMetricBounds = Boolean(grid && !grid.bounds.isGeographic);
  const xMin = useMetricBounds ? grid!.bounds.minX : 0;
  const xSpan = useMetricBounds
    ? Math.max(1e-3, grid!.bounds.maxX - grid!.bounds.minX)
    : Math.max(1e-3, vol.widthM);
  const yMin = useMetricBounds ? grid!.bounds.minY : 0;
  const ySpan = useMetricBounds
    ? Math.max(1e-3, grid!.bounds.maxY - grid!.bounds.minY)
    : Math.max(1e-3, vol.lengthM);
  const maxDepth = Math.max(1, vol.maxDepthM);

  const lines: string[] = ['X,Y,Z,C'];

  for (let iz = safeNz - 1; iz >= 0; iz--) {
    const w = iz / (safeNz - 1);
    const zRaw = -w * maxDepth;
    const zCoord = Math.abs(zRaw) < 1e-6 ? 0 : zRaw;
    const zStr = zCoord.toFixed(3);

    for (let iy = 0; iy < safeNy; iy++) {
      const v = iy / (safeNy - 1);
      const yStr = (yMin + v * ySpan).toFixed(3);

      for (let ix = 0; ix < safeNx; ix++) {
        const u = ix / (safeNx - 1);
        const xStr = (xMin + u * xSpan).toFixed(3);
        const rawVal = sampleVolume(vol, u, v, w);
        const cleanVal = !Number.isFinite(rawVal) || Math.abs(rawVal) < 1e-6 ? 0 : rawVal;
        lines.push(`${xStr},${yStr},${zStr},${cleanVal.toFixed(5)}`);
      }
    }
  }

  return lines.join('\n') + '\n';
}

export function sampleVolume(vol: SubsurfaceVolume, u: number, v: number, w: number): number {
  const { nx, ny, nz, values } = vol;
  const fx = Math.max(0, Math.min(1, u)) * (nx - 1);
  const fy = Math.max(0, Math.min(1, v)) * (ny - 1);
  const fz = Math.max(0, Math.min(1, w)) * (nz - 1);

  const x0 = Math.floor(fx);
  const y0 = Math.floor(fy);
  const z0 = Math.floor(fz);
  const x1 = Math.min(nx - 1, x0 + 1);
  const y1 = Math.min(ny - 1, y0 + 1);
  const z1 = Math.min(nz - 1, z0 + 1);

  const tx = fx - x0;
  const ty = fy - y0;
  const tz = fz - z0;

  const at = (x: number, y: number, z: number) => values[z * ny * nx + y * nx + x];

  const c00 = at(x0, y0, z0) * (1 - tx) + at(x1, y0, z0) * tx;
  const c10 = at(x0, y1, z0) * (1 - tx) + at(x1, y1, z0) * tx;
  const c01 = at(x0, y0, z1) * (1 - tx) + at(x1, y0, z1) * tx;
  const c11 = at(x0, y1, z1) * (1 - tx) + at(x1, y1, z1) * tx;

  const c0 = c00 * (1 - ty) + c10 * ty;
  const c1 = c01 * (1 - ty) + c11 * ty;
  return c0 * (1 - tz) + c1 * tz;
}

export function sampleVolumeGradient(
  vol: SubsurfaceVolume,
  u: number,
  v: number,
  w: number
): [number, number, number] {
  const { nx, ny, nz, gradX, gradY, gradZ } = vol;
  const ix = Math.max(0, Math.min(nx - 1, Math.round(u * (nx - 1))));
  const iy = Math.max(0, Math.min(ny - 1, Math.round(v * (ny - 1))));
  const iz = Math.max(0, Math.min(nz - 1, Math.round(w * (nz - 1))));
  const idx = iz * ny * nx + iy * nx + ix;
  return [gradX[idx], gradY[idx], gradZ[idx]];
}

/**
 * Generates an RGBA texture canvas for OrthoImage / ObliqueImage / FaceRender / VolRender slices.
 */
export function renderVolumeSliceCanvas(
  vol: SubsurfaceVolume,
  mode: 'z' | 'x' | 'y' | 'oblique',
  sliceFrac: number,
  rampId: VoxlerPaletteId,
  obliqueAngleDeg = 45,
  transparentNeutral = false,
  alphaThreshold = 0.14
): HTMLCanvasElement {
  const width = 256;
  const height = mode === 'z' ? 256 : 168;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const rad = (obliqueAngleDeg * Math.PI) / 180;
  const cosA = Math.cos(rad);
  const sinA = Math.sin(rad);
  const offset = (sliceFrac - 0.5) * 0.85;

  for (let py = 0; py < height; py++) {
    const sy = py / (height - 1);
    for (let px = 0; px < width; px++) {
      const sx = px / (width - 1);
      let u = 0.5;
      let v = 0.5;
      let w = 0.5;
      let inBounds = true;

      if (mode === 'z') {
        u = sx;
        v = 1 - sy;
        w = sliceFrac;
      } else if (mode === 'x') {
        u = sliceFrac;
        v = sx;
        w = sy;
      } else if (mode === 'y') {
        u = sx;
        v = sliceFrac;
        w = sy;
      } else {
        // Oblique vertical cutting plane tilted around Y axis
        const s = sx - 0.5;
        u = 0.5 + s * cosA - offset * sinA;
        v = 0.5 + s * sinA + offset * cosA;
        w = sy;
        if (u < 0 || u > 1 || v < 0 || v > 1) inBounds = false;
      }

      const idx = (py * width + px) * 4;
      if (!inBounds) {
        data[idx] = 0;
        data[idx + 1] = 0;
        data[idx + 2] = 0;
        data[idx + 3] = 0;
        continue;
      }

      const val = sampleVolume(vol, u, v, w);
      const t = Math.max(0, Math.min(1, 0.5 + val * 0.55));
      const [r, g, b] = sampleVoxlerColor(t, rampId);
      const clrAlpha = sampleVoxlerColorAlpha(t, rampId);

      let alpha = Math.round(242 * clrAlpha);
      if (transparentNeutral) {
        const mag = Math.abs(val);
        if (mag < alphaThreshold) {
          alpha = 0;
        } else {
          const norm = Math.min(1, (mag - alphaThreshold) / Math.max(0.05, 0.65 - alphaThreshold));
          alpha = Math.round(norm * norm * 215 * clrAlpha);
        }
      }

      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = alpha;
    }
  }

  ctx.putImageData(img, 0, 0);
  return canvas;
}

// Six tetrahedra decomposition of a unit cube (corners 0..7)
const CUBE_CORNERS: ReadonlyArray<[number, number, number]> = [
  [0, 0, 0],
  [1, 0, 0],
  [1, 1, 0],
  [0, 1, 0],
  [0, 0, 1],
  [1, 0, 1],
  [1, 1, 1],
  [0, 1, 1],
];

const TETRAHEDRA: ReadonlyArray<[number, number, number, number]> = [
  [0, 5, 1, 6],
  [0, 1, 2, 6],
  [0, 2, 3, 6],
  [0, 3, 7, 6],
  [0, 7, 4, 6],
  [0, 4, 5, 6],
];

export interface MetalMagneticOverlay {
  hasMetalMagnetic: boolean;
  anchors: Array<{ id: string; depthM: number; wx: number; wy: number; wz: number; strength: number }>;
  dipoleLines: StreamlineData;
  floorRings: StreamlineData;
}

export interface CutawayIsoComposite {
  outerMesh: IsosurfaceMeshData;
  pitWallMesh: IsosurfaceMeshData;
  coreMesh: IsosurfaceMeshData;
  metalCoreMesh: IsosurfaceMeshData;
  metalOverlay: MetalMagneticOverlay;
  strataLines: StreamlineData;
  rimLines: StreamlineData;
  shellIsoRings: StreamlineData;
  floorContours: StreamlineData;
  floorGridLines: StreamlineData;
  coreAnchors: Array<{ wx: number; coreY: number; wz: number; strength: number }>;
}

function computeSmoothVertexNormals(positions: Float32Array): Float32Array {
  const normals = new Float32Array(positions.length);
  const vertCount = Math.floor(positions.length / 3);
  if (vertCount === 0) return normals;

  const accumMap = new Map<string, [number, number, number]>();
  const vertKeys = new Array<string>(vertCount);

  for (let i = 0; i < vertCount; i++) {
    const x = positions[i * 3];
    const y = positions[i * 3 + 1];
    const z = positions[i * 3 + 2];
    const key = `${Math.round(x * 1e4)},${Math.round(y * 1e4)},${Math.round(z * 1e4)}`;
    vertKeys[i] = key;
    if (!accumMap.has(key)) {
      accumMap.set(key, [0, 0, 0]);
    }
  }

  for (let i = 0; i + 8 < positions.length; i += 9) {
    const ax = positions[i];
    const ay = positions[i + 1];
    const az = positions[i + 2];
    const ux = positions[i + 3] - ax;
    const uy = positions[i + 4] - ay;
    const uz = positions[i + 5] - az;
    const vx = positions[i + 6] - ax;
    const vy = positions[i + 7] - ay;
    const vz = positions[i + 8] - az;

    // Area-weighted face normal
    const fx = uy * vz - uz * vy;
    const fy = uz * vx - ux * vz;
    const fz = ux * vy - uy * vx;

    const vIdx0 = i / 3;
    for (let k = 0; k < 3; k++) {
      const acc = accumMap.get(vertKeys[vIdx0 + k]);
      if (acc) {
        acc[0] += fx;
        acc[1] += fy;
        acc[2] += fz;
      }
    }
  }

  for (const acc of accumMap.values()) {
    const len = Math.hypot(acc[0], acc[1], acc[2]);
    if (len > 1e-8) {
      acc[0] /= len;
      acc[1] /= len;
      acc[2] /= len;
    } else {
      acc[0] = 0;
      acc[1] = 1;
      acc[2] = 0;
    }
  }

  for (let i = 0; i < vertCount; i++) {
    const acc = accumMap.get(vertKeys[i])!;
    normals[i * 3] = acc[0];
    normals[i * 3 + 1] = acc[1];
    normals[i * 3 + 2] = acc[2];
  }

  return normals;
}

function runMarchingTetrahedra(
  nx: number,
  ny: number,
  nz: number,
  values: Float32Array,
  targetLevel: number,
  isVoid: boolean,
  sizeXZ: number,
  sizeY: number,
  rgb: [number, number, number],
  triFilter?: (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    emit: (
      p0x: number, p0y: number, p0z: number,
      p1x: number, p1y: number, p1z: number,
      p2x: number, p2y: number, p2z: number
    ) => void
  ) => void
): IsosurfaceMeshData {
  const posOut: number[] = [];
  const colOut: number[] = [];
  const rF = rgb[0];
  const gF = rgb[1];
  const bF = rgb[2];

  const at = (ix: number, iy: number, iz: number) => values[iz * ny * nx + iy * nx + ix];
  const worldAt = (fx: number, fy: number, fz: number): [number, number, number] => [
    (fx / (nx - 1) - 0.5) * sizeXZ,
    (0.5 - fz / (nz - 1)) * sizeY,
    (0.5 - fy / (ny - 1)) * sizeXZ,
  ];

  const cornerCoords = new Float32Array(24);
  const cornerVals = new Float32Array(8);

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number
  ) => {
    posOut.push(ax, ay, az, bx, by, bz, cx, cy, cz);
    colOut.push(rF, gF, bF, rF, gF, bF, rF, gF, bF);
  };

  const emitOrientedTri = (
    p1: [number, number, number],
    p2: [number, number, number],
    p3: [number, number, number],
    outDx: number,
    outDy: number,
    outDz: number
  ) => {
    const ux = p2[0] - p1[0];
    const uy = p2[1] - p1[1];
    const uz = p2[2] - p1[2];
    const vx = p3[0] - p1[0];
    const vy = p3[1] - p1[1];
    const vz = p3[2] - p1[2];
    const fx = uy * vz - uz * vy;
    const fy = uz * vx - ux * vz;
    const fz = ux * vy - uy * vx;
    const dot = fx * outDx + fy * outDy + fz * outDz;

    const bx = dot >= 0 ? p2[0] : p3[0];
    const by = dot >= 0 ? p2[1] : p3[1];
    const bz = dot >= 0 ? p2[2] : p3[2];
    const cx = dot >= 0 ? p3[0] : p2[0];
    const cy = dot >= 0 ? p3[1] : p2[1];
    const cz = dot >= 0 ? p3[2] : p2[2];

    if (triFilter) {
      triFilter(p1[0], p1[1], p1[2], bx, by, bz, cx, cy, cz, pushTri);
    } else {
      pushTri(p1[0], p1[1], p1[2], bx, by, bz, cx, cy, cz);
    }
  };

  const interpEdge = (
    pA: number,
    pB: number,
    vA: number,
    vB: number
  ): [number, number, number] => {
    const denom = vB - vA;
    const t = Math.abs(denom) < 1e-6 ? 0.5 : (targetLevel - vA) / denom;
    const clampedT = Math.max(0, Math.min(1, t));
    return [
      cornerCoords[pA * 3] + (cornerCoords[pB * 3] - cornerCoords[pA * 3]) * clampedT,
      cornerCoords[pA * 3 + 1] + (cornerCoords[pB * 3 + 1] - cornerCoords[pA * 3 + 1]) * clampedT,
      cornerCoords[pA * 3 + 2] + (cornerCoords[pB * 3 + 2] - cornerCoords[pA * 3 + 2]) * clampedT,
    ];
  };

  for (let iz = 0; iz < nz - 1; iz++) {
    for (let iy = 0; iy < ny - 1; iy++) {
      for (let ix = 0; ix < nx - 1; ix++) {
        let hasInside = false;
        let hasOutside = false;

        for (let c = 0; c < 8; c++) {
          const [dx, dy, dz] = CUBE_CORNERS[c];
          const val = at(ix + dx, iy + dy, iz + dz);
          cornerVals[c] = val;
          const inside = isVoid ? val <= targetLevel : val >= targetLevel;
          if (inside) hasInside = true;
          else hasOutside = true;
        }
        if (!hasInside || !hasOutside) continue;

        for (let c = 0; c < 8; c++) {
          const [dx, dy, dz] = CUBE_CORNERS[c];
          const [wx, wy, wz] = worldAt(ix + dx, iy + dy, iz + dz);
          cornerCoords[c * 3] = wx;
          cornerCoords[c * 3 + 1] = wy;
          cornerCoords[c * 3 + 2] = wz;
        }

        for (let t = 0; t < 6; t++) {
          const tet = TETRAHEDRA[t];
          const inList: number[] = [];
          const outList: number[] = [];
          for (let k = 0; k < 4; k++) {
            const idxC = tet[k];
            const inside = isVoid ? cornerVals[idxC] <= targetLevel : cornerVals[idxC] >= targetLevel;
            if (inside) inList.push(idxC);
            else outList.push(idxC);
          }
          if (inList.length === 0 || outList.length === 0) continue;

          let inX = 0, inY = 0, inZ = 0;
          for (let k = 0; k < inList.length; k++) {
            const idxC = inList[k];
            inX += cornerCoords[idxC * 3];
            inY += cornerCoords[idxC * 3 + 1];
            inZ += cornerCoords[idxC * 3 + 2];
          }
          inX /= inList.length;
          inY /= inList.length;
          inZ /= inList.length;

          let outX = 0, outY = 0, outZ = 0;
          for (let k = 0; k < outList.length; k++) {
            const idxC = outList[k];
            outX += cornerCoords[idxC * 3];
            outY += cornerCoords[idxC * 3 + 1];
            outZ += cornerCoords[idxC * 3 + 2];
          }
          outX /= outList.length;
          outY /= outList.length;
          outZ /= outList.length;

          const outDx = outX - inX;
          const outDy = outY - inY;
          const outDz = outZ - inZ;

          if (inList.length === 1) {
            const a = inList[0];
            const [b, c, d] = outList;
            const p1 = interpEdge(a, b, cornerVals[a], cornerVals[b]);
            const p2 = interpEdge(a, c, cornerVals[a], cornerVals[c]);
            const p3 = interpEdge(a, d, cornerVals[a], cornerVals[d]);
            emitOrientedTri(p1, p2, p3, outDx, outDy, outDz);
          } else if (inList.length === 3) {
            const a = outList[0];
            const [b, c, d] = inList;
            const p1 = interpEdge(a, b, cornerVals[a], cornerVals[b]);
            const p2 = interpEdge(a, c, cornerVals[a], cornerVals[c]);
            const p3 = interpEdge(a, d, cornerVals[a], cornerVals[d]);
            emitOrientedTri(p1, p3, p2, outDx, outDy, outDz);
          } else {
            const [a, b] = inList;
            const [c, d] = outList;
            const pAC = interpEdge(a, c, cornerVals[a], cornerVals[c]);
            const pAD = interpEdge(a, d, cornerVals[a], cornerVals[d]);
            const pBC = interpEdge(b, c, cornerVals[b], cornerVals[c]);
            const pBD = interpEdge(b, d, cornerVals[b], cornerVals[d]);
            emitOrientedTri(pAC, pAD, pBD, outDx, outDy, outDz);
            emitOrientedTri(pAC, pBD, pBC, outDx, outDy, outDz);
          }
        }
      }
    }
  }

  const positions = new Float32Array(posOut);
  const colors = new Float32Array(colOut);
  const normals = computeSmoothVertexNormals(positions);

  return {
    positions,
    normals,
    colors,
    triangleCount: Math.floor(positions.length / 9),
  };
}

/**
 * Extracts closed, manifold 3D subsurface isosurface lobes via Marching Tetrahedra
 * for both negative void cavities (<= -threshold) and positive dense structures (>= +threshold).
 */
export function extractIsosurfaceMesh(
  vol: SubsurfaceVolume,
  threshold: number,
  rampId: VoxlerPaletteId,
  sizeXZ = 10.0,
  sizeY = 6.4
): IsosurfaceMeshData {
  const empty: IsosurfaceMeshData = {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    colors: new Float32Array(0),
    triangleCount: 0,
  };
  if (threshold <= 0.005 || threshold >= 0.995) {
    return empty;
  }

  const { nx, ny, nz, values } = vol;
  let peakPos = 0;
  let peakNeg = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v > peakPos) peakPos = v;
    else if (-v > peakNeg) peakNeg = -v;
  }
  const peakAbs = Math.max(peakPos, peakNeg);
  if (peakAbs < 1e-5) {
    return empty;
  }

  const minMeaningfulPeak = Math.max(0.05, peakAbs * 0.12);
  const isoThrNeg = Math.max(1e-4, threshold * peakNeg * 1.02);
  const isoThrPos = Math.max(1e-4, threshold * peakPos * 1.02);

  const [crV, cgV, cbV] = sampleVoxlerColor(0.14, rampId);
  const voidMesh =
    peakNeg >= Math.max(isoThrNeg, minMeaningfulPeak)
      ? runMarchingTetrahedra(
          nx, ny, nz, values, -isoThrNeg, true, sizeXZ, sizeY,
          [crV / 255, cgV / 255, cbV / 255]
        )
      : empty;

  const [crD, cgD, cbD] = sampleVoxlerColor(0.88, rampId);
  const denseMesh =
    peakPos >= Math.max(isoThrPos, minMeaningfulPeak)
      ? runMarchingTetrahedra(
          nx, ny, nz, values, isoThrPos, false, sizeXZ, sizeY,
          [crD / 255, cgD / 255, cbD / 255]
        )
      : empty;

  const positions = new Float32Array(voidMesh.positions.length + denseMesh.positions.length);
  positions.set(voidMesh.positions, 0);
  positions.set(denseMesh.positions, voidMesh.positions.length);

  const normals = new Float32Array(voidMesh.normals.length + denseMesh.normals.length);
  normals.set(voidMesh.normals, 0);
  normals.set(denseMesh.normals, voidMesh.normals.length);

  const colors = new Float32Array(voidMesh.colors.length + denseMesh.colors.length);
  colors.set(voidMesh.colors, 0);
  colors.set(denseMesh.colors, voidMesh.colors.length);

  return {
    positions,
    normals,
    colors,
    triangleCount: voidMesh.triangleCount + denseMesh.triangleCount,
  };
}

function sampleField2DBilinear(
  field: Float32Array,
  cols: number,
  rows: number,
  u: number,
  v: number
): number {
  const cu = Math.max(0, Math.min(1, u)) * (cols - 1);
  const cv = Math.max(0, Math.min(1, v)) * (rows - 1);
  const c0 = Math.floor(cu);
  const r0 = Math.floor(cv);
  const c1 = Math.min(cols - 1, c0 + 1);
  const r1 = Math.min(rows - 1, r0 + 1);
  const tx = cu - c0;
  const ty = cv - r0;
  const a = field[r0 * cols + c0] * (1 - tx) + field[r0 * cols + c1] * tx;
  const b = field[r1 * cols + c0] * (1 - tx) + field[r1 * cols + c1] * tx;
  return a * (1 - ty) + b * ty;
}

const MS_EDGE_TABLE: ReadonlyArray<ReadonlyArray<[number, number]>> = [
  [],
  [[3, 0]],
  [[0, 1]],
  [[3, 1]],
  [[1, 2]],
  [[3, 0], [1, 2]],
  [[0, 2]],
  [[3, 2]],
  [[2, 3]],
  [[2, 0]],
  [[0, 1], [2, 3]],
  [[2, 1]],
  [[1, 3]],
  [[1, 0]],
  [[0, 3]],
  [],
];

function extractContours2D(
  field: Float32Array,
  cols: number,
  rows: number,
  level: number
): Array<[number, number, number, number]> {
  const segments: Array<[number, number, number, number]> = [];
  const interp = (v1: number, v2: number) => {
    const d = v2 - v1;
    if (Math.abs(d) < 1e-7) return 0.5;
    return Math.max(0, Math.min(1, (level - v1) / d));
  };

  for (let iy = 0; iy < rows - 1; iy++) {
    for (let ix = 0; ix < cols - 1; ix++) {
      const v0 = field[iy * cols + ix];
      const v1 = field[iy * cols + (ix + 1)];
      const v2 = field[(iy + 1) * cols + (ix + 1)];
      const v3 = field[(iy + 1) * cols + ix];

      let mask = 0;
      if (v0 >= level) mask |= 1;
      if (v1 >= level) mask |= 2;
      if (v2 >= level) mask |= 4;
      if (v3 >= level) mask |= 8;
      if (mask === 0 || mask === 15) continue;

      let edges = MS_EDGE_TABLE[mask];
      if (mask === 5 || mask === 10) {
        const center = (v0 + v1 + v2 + v3) * 0.25;
        if (center < level) {
          edges = mask === 5 ? [[3, 2], [0, 1]] : [[0, 3], [1, 2]];
        }
      }

      const edgePt = (e: number): [number, number] => {
        switch (e) {
          case 0:
            return [(ix + interp(v0, v1)) / (cols - 1), iy / (rows - 1)];
          case 1:
            return [(ix + 1) / (cols - 1), (iy + interp(v1, v2)) / (rows - 1)];
          case 2:
            return [(ix + interp(v3, v2)) / (cols - 1), (iy + 1) / (rows - 1)];
          default:
            return [ix / (cols - 1), (iy + interp(v0, v3)) / (rows - 1)];
        }
      };

      for (let i = 0; i < edges.length; i++) {
        const [eA, eB] = edges[i];
        const [u1, vA] = edgePt(eA);
        const [u2, vB] = edgePt(eB);
        segments.push([u1, vA, u2, vB]);
      }
    }
  }
  return segments;
}

function sampleSpectralRgb(t: number, stops: ReadonlyArray<[number, number, number, number]>): [number, number, number] {
  const c = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (c <= b[0]) {
      const f = (c - a[0]) / Math.max(1e-6, b[0] - a[0]);
      return [
        a[1] + (b[1] - a[1]) * f,
        a[2] + (b[2] - a[2]) * f,
        a[3] + (b[3] - a[3]) * f,
      ];
    }
  }
  const last = stops[stops.length - 1];
  return [last[1], last[2], last[3]];
}

const STRATA_RAINBOW_STOPS: ReadonlyArray<[number, number, number, number]> = [
  [0.0, 0.14, 0.35, 0.94],
  [0.2, 0.03, 0.75, 0.88],
  [0.42, 0.14, 0.82, 0.38],
  [0.64, 0.96, 0.78, 0.08],
  [0.84, 0.98, 0.44, 0.09],
  [1.0, 0.92, 0.18, 0.14],
];

const FLOOR_COBALT_STOPS: ReadonlyArray<[number, number, number, number]> = [
  [0.0, 0.09, 0.22, 0.56],
  [0.55, 0.14, 0.38, 0.86],
  [1.0, 0.24, 0.72, 0.98],
];

/**
 * Detects positive high-density metallic / magnetic anomalies in a 3D volume
 * and builds 3D dipole magnetic flux loops + floor footprint target rings.
 */
export function extractMetalMagneticOverlay(
  vol: SubsurfaceVolume,
  anomalies: DetectedAnomaly[] = [],
  sizeXZ = 10.0,
  sizeY = 6.4
): MetalMagneticOverlay {
  const emptyLines: StreamlineData = {
    positions: new Float32Array(0),
    colors: new Float32Array(0),
  };

  const metalAnomalies = anomalies.filter((a) => a.isMetalMagnetic === true);
  if (metalAnomalies.length === 0) {
    return {
      hasMetalMagnetic: false,
      anchors: [],
      dipoleLines: emptyLines,
      floorRings: emptyLines,
    };
  }

  const { values, maxDepthM } = vol;
  let posPeak = 0;
  for (let i = 0; i < values.length; i++) {
    if (values[i] > posPeak) posPeak = values[i];
  }

  // Respect void-only filtered volumes where positive polarity is explicitly zeroed out
  if (posPeak < 0.05) {
    return {
      hasMetalMagnetic: false,
      anchors: [],
      dipoleLines: emptyLines,
      floorRings: emptyLines,
    };
  }

  const anchors: Array<{ id: string; depthM: number; wx: number; wy: number; wz: number; strength: number }> = [];
  for (const a of metalAnomalies) {
    const wx = (a.u - 0.5) * sizeXZ;
    const wz = (0.5 - a.v) * sizeXZ;
    const wCenter = Math.max(0.04, Math.min(0.94, a.depthM / Math.max(1, maxDepthM)));
    const wy = (0.5 - wCenter) * sizeY;
    const strength = Math.max(0.5, Math.min(1, 0.5 + a.contrastSigma * 0.08));
    const tooClose = anchors.some((p) => Math.hypot(p.wx - wx, p.wz - wz) < 0.38);
    if (!tooClose) {
      anchors.push({ id: a.id, depthM: a.depthM, wx, wy, wz, strength });
    }
  }

  anchors.sort((a, b) => b.strength - a.strength);
  const topAnchors = anchors.slice(0, 12);
  if (topAnchors.length === 0) {
    return {
      hasMetalMagnetic: false,
      anchors: [],
      dipoleLines: emptyLines,
      floorRings: emptyLines,
    };
  }

  const dipolePos: number[] = [];
  const dipoleCol: number[] = [];
  const floorPos: number[] = [];
  const floorCol: number[] = [];
  const floorY = -sizeY * 0.5 + 0.038;
  const minY = -sizeY * 0.5 + 0.04;
  const maxY = sizeY * 0.5 - 0.04;

  const dipoleStops: ReadonlyArray<[number, number, number, number]> = [
    [0.0, 1.0, 0.84, 0.22],
    [0.32, 0.88, 0.34, 0.96],
    [0.5, 0.24, 0.88, 1.0],
    [0.68, 0.88, 0.34, 0.96],
    [1.0, 1.0, 0.84, 0.22],
  ];

  for (const anchor of topAnchors) {
    const rScale = 0.55 + anchor.strength * 0.72;
    const loopCount = 8;
    const segsPerLoop = 14;
    for (let l = 0; l < loopCount; l++) {
      const phi = (l / loopCount) * Math.PI * 2;
      const cosPhi = Math.cos(phi);
      const sinPhi = Math.sin(phi);
      for (let s = 0; s < segsPerLoop; s++) {
        const f0 = s / segsPerLoop;
        const f1 = (s + 1) / segsPerLoop;
        const th0 = (0.14 + f0 * 0.72) * Math.PI;
        const th1 = (0.14 + f1 * 0.72) * Math.PI;

        const rad0 = rScale * 1.35 * Math.pow(Math.sin(th0), 2);
        const dy0 = rScale * 1.25 * Math.sin(th0) * Math.cos(th0);
        const rad1 = rScale * 1.35 * Math.pow(Math.sin(th1), 2);
        const dy1 = rScale * 1.25 * Math.sin(th1) * Math.cos(th1);

        const x0 = anchor.wx + cosPhi * rad0;
        const y0 = Math.max(minY, Math.min(maxY, anchor.wy + dy0));
        const z0 = anchor.wz + sinPhi * rad0;

        const x1 = anchor.wx + cosPhi * rad1;
        const y1 = Math.max(minY, Math.min(maxY, anchor.wy + dy1));
        const z1 = anchor.wz + sinPhi * rad1;

        dipolePos.push(x0, y0, z0, x1, y1, z1);
        const [r0, g0, b0] = sampleSpectralRgb(f0, dipoleStops);
        const [r1, g1, b1] = sampleSpectralRgb(f1, dipoleStops);
        dipoleCol.push(r0, g0, b0, r1, g1, b1);
      }
    }

    // Dual concentric magnetic footprint rings on floor
    const ringRadii = [0.36 * rScale, 0.62 * rScale];
    const ringColors: Array<[number, number, number]> = [
      [1.0, 0.76, 0.16],
      [0.78, 0.42, 0.98],
    ];
    for (let ri = 0; ri < ringRadii.length; ri++) {
      const rad = ringRadii[ri];
      const [rc, gc, bc] = ringColors[ri];
      const steps = 28;
      for (let k = 0; k < steps; k++) {
        const a0 = (k / steps) * Math.PI * 2;
        const a1 = ((k + 1) / steps) * Math.PI * 2;
        floorPos.push(
          anchor.wx + Math.cos(a0) * rad, floorY, anchor.wz + Math.sin(a0) * rad,
          anchor.wx + Math.cos(a1) * rad, floorY, anchor.wz + Math.sin(a1) * rad
        );
        floorCol.push(rc, gc, bc, rc, gc, bc);
      }
    }
  }

  return {
    hasMetalMagnetic: true,
    anchors: topAnchors,
    dipoleLines: {
      positions: new Float32Array(dipolePos),
      colors: new Float32Array(dipoleCol),
    },
    floorRings: {
      positions: new Float32Array(floorPos),
      colors: new Float32Array(floorCol),
    },
  };
}

/**
 * Extracts the enriched isolated 4D cutaway volumetric composite:
 * 1) Sculpted royal-blue/violet outer envelope with gradient-shaded flanks & cutaway rim lip,
 * 2) Solid illuminated rainbow-gradient cutaway pit wall mesh,
 * 3) Solid glossy multi-tone vermilion-orange void core + metallic gold-chrome metal/magnetic core,
 * 4) 38 etched terraced contour lines across the rainbow pit wall + glowing rim loop,
 * 5) Exterior horizontal shell iso-rings + 32 floor contours + floor reference grid + magnetic dipole field lines.
 */
export function extractCutawayIsoComposite(
  vol: SubsurfaceVolume,
  isoThreshold: number,
  sizeXZ = 10.0,
  sizeY = 6.4,
  anomalies: DetectedAnomaly[] = []
): CutawayIsoComposite {
  const emptyMesh: IsosurfaceMeshData = {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    colors: new Float32Array(0),
    triangleCount: 0,
  };
  const emptyLines: StreamlineData = {
    positions: new Float32Array(0),
    colors: new Float32Array(0),
  };
  const emptyMetalOverlay: MetalMagneticOverlay = {
    hasMetalMagnetic: false,
    anchors: [],
    dipoleLines: emptyLines,
    floorRings: emptyLines,
  };

  const { nx, ny, nz, values } = vol;
  const total = nx * ny * nz;
  const absValues = new Float32Array(total);
  const negValues = new Float32Array(total);
  const posValues = new Float32Array(total);
  let peakAbs = 0;
  let peakNeg = 0;
  let peakPos = 0;
  for (let i = 0; i < total; i++) {
    const v = values[i];
    const av = Math.abs(v);
    absValues[i] = av;
    if (v < 0) {
      const nv = -v;
      negValues[i] = nv;
      if (nv > peakNeg) peakNeg = nv;
    } else if (v > 0) {
      posValues[i] = v;
      if (v > peakPos) peakPos = v;
    }
    if (av > peakAbs) peakAbs = av;
  }

  if (peakAbs < 1e-4) {
    return {
      outerMesh: emptyMesh,
      pitWallMesh: emptyMesh,
      coreMesh: emptyMesh,
      metalCoreMesh: emptyMesh,
      metalOverlay: emptyMetalOverlay,
      strataLines: emptyLines,
      rimLines: emptyLines,
      shellIsoRings: emptyLines,
      floorContours: emptyLines,
      floorGridLines: emptyLines,
      coreAnchors: [],
    };
  }

  const metalOverlay = extractMetalMagneticOverlay(vol, anomalies, sizeXZ, sizeY);

  if (isoThreshold <= 0.005 || isoThreshold >= 0.995) {
    return {
      outerMesh: emptyMesh,
      pitWallMesh: emptyMesh,
      coreMesh: emptyMesh,
      metalCoreMesh: emptyMesh,
      metalOverlay,
      strataLines: emptyLines,
      rimLines: emptyLines,
      shellIsoRings: emptyLines,
      floorContours: emptyLines,
      floorGridLines: emptyLines,
      coreAnchors: [],
    };
  }

  const tIso = Math.max(0.01, Math.min(0.99, isoThreshold));
  const coreRatio =
    tIso <= 0.34
      ? (tIso / 0.34) * 0.5
      : 0.5 + ((tIso - 0.34) / 0.66) * 0.52;
  const lowRatio =
    tIso <= 0.34
      ? Math.max(0.006, (tIso / 0.34) * 0.16)
      : tIso <= 0.66
        ? 0.16
        : 0.16 + ((tIso - 0.66) / 0.34) * 0.86;
  const coreThr = Math.max(0.004, peakAbs * coreRatio);
  const lowThr = Math.min(coreThr * 0.88, Math.max(0.002, peakAbs * lowRatio));
  const cutRimThr = lowThr + (coreThr - lowThr) * 0.36;

  // Build 2D footprint peak, local vertical core centroid Y, and upper outer-shell Y
  const coreMax = new Float32Array(nx * ny);
  const coreCenterY = new Float32Array(nx * ny);
  const topShellY = new Float32Array(nx * ny);

  for (let iy = 0; iy < ny; iy++) {
    for (let ix = 0; ix < nx; ix++) {
      let maxCol = 0;
      let wSum = 0;
      let ySum = 0;
      let topY = -sizeY * 0.5;
      let foundTop = false;

      for (let iz = 0; iz < nz; iz++) {
        const av = absValues[iz * ny * nx + iy * nx + ix];
        const yW = (0.5 - iz / (nz - 1)) * sizeY;
        if (av > maxCol) maxCol = av;
        if (!foundTop && av >= lowThr) {
          topY = yW;
          foundTop = true;
        }
        if (av > lowThr) {
          const wt = (av - lowThr) * (av - lowThr);
          wSum += wt;
          ySum += wt * yW;
        }
      }

      const idx2 = iy * nx + ix;
      coreMax[idx2] = maxCol;
      const cy = wSum > 1e-8 ? ySum / wSum : 0;
      coreCenterY[idx2] = cy;
      topShellY[idx2] = foundTop ? Math.max(cy + 0.25, topY) : cy + 0.6;
    }
  }

  // Bilinearly upsample 2D footprint to 128x128 for smooth rim clipping, solid pit wall, and contour loops
  const hiN = 128;
  const hiCoreMax = new Float32Array(hiN * hiN);
  const hiCenterY = new Float32Array(hiN * hiN);
  const hiTopShellY = new Float32Array(hiN * hiN);

  for (let r = 0; r < hiN; r++) {
    const v = r / (hiN - 1);
    for (let c = 0; c < hiN; c++) {
      const u = c / (hiN - 1);
      const idx = r * hiN + c;
      hiCoreMax[idx] = sampleField2DBilinear(coreMax, nx, ny, u, v);
      hiCenterY[idx] = sampleField2DBilinear(coreCenterY, nx, ny, u, v);
      hiTopShellY[idx] = sampleField2DBilinear(topShellY, nx, ny, u, v);
    }
  }

  const worldToUV = (wx: number, wz: number): [number, number] => [
    Math.max(0, Math.min(1, wx / sizeXZ + 0.5)),
    Math.max(0, Math.min(1, 0.5 - wz / sizeXZ)),
  ];

  const sampleHiMax = (wx: number, wz: number) => {
    const [u, v] = worldToUV(wx, wz);
    return sampleField2DBilinear(hiCoreMax, hiN, hiN, u, v);
  };
  const sampleHiCenterY = (wx: number, wz: number) => {
    const [u, v] = worldToUV(wx, wz);
    return sampleField2DBilinear(hiCenterY, hiN, hiN, u, v);
  };
  const sampleHiTopY = (wx: number, wz: number) => {
    const [u, v] = worldToUV(wx, wz);
    return sampleField2DBilinear(hiTopShellY, hiN, hiN, u, v);
  };

  // Clip upper-hemisphere outer shell triangles cleanly against cutRimThr
  const outerMesh = runMarchingTetrahedra(
    nx, ny, nz, absValues, lowThr, false, sizeXZ, sizeY,
    [0.24, 0.16, 0.94],
    (ax, ay, az, bx, by, bz, cx, cy, cz, emit) => {
      const centX = (ax + bx + cx) / 3;
      const centY = (ay + by + cy) / 3;
      const centZ = (az + bz + cz) / 3;
      const localCY = sampleHiCenterY(centX, centZ);
      if (centY <= localCY - 0.14) {
        emit(ax, ay, az, bx, by, bz, cx, cy, cz);
        return;
      }

      const fA = cutRimThr - sampleHiMax(ax, az);
      const fB = cutRimThr - sampleHiMax(bx, bz);
      const fC = cutRimThr - sampleHiMax(cx, cz);

      const keepA = fA >= 0;
      const keepB = fB >= 0;
      const keepC = fC >= 0;
      const keepCount = (keepA ? 1 : 0) + (keepB ? 1 : 0) + (keepC ? 1 : 0);

      if (keepCount === 3) {
        emit(ax, ay, az, bx, by, bz, cx, cy, cz);
        return;
      }
      if (keepCount === 0) return;

      const verts: Array<[number, number, number, number]> = [
        [ax, ay, az, fA],
        [bx, by, bz, fB],
        [cx, cy, cz, fC],
      ];

      const interpCut = (
        p0: [number, number, number, number],
        p1: [number, number, number, number]
      ): [number, number, number] => {
        const denom = p0[3] - p1[3];
        const t = Math.abs(denom) < 1e-7 ? 0.5 : Math.max(0, Math.min(1, p0[3] / denom));
        return [
          p0[0] + (p1[0] - p0[0]) * t,
          p0[1] + (p1[1] - p0[1]) * t,
          p0[2] + (p1[2] - p0[2]) * t,
        ];
      };

      if (keepCount === 1) {
        const idx0 = keepA ? 0 : keepB ? 1 : 2;
        const p0 = verts[idx0];
        const p1 = verts[(idx0 + 1) % 3];
        const p2 = verts[(idx0 + 2) % 3];
        const q1 = interpCut(p0, p1);
        const q2 = interpCut(p0, p2);
        emit(p0[0], p0[1], p0[2], q1[0], q1[1], q1[2], q2[0], q2[1], q2[2]);
      } else {
        const dropIdx = !keepA ? 0 : !keepB ? 1 : 2;
        const p0 = verts[(dropIdx + 1) % 3];
        const p1 = verts[(dropIdx + 2) % 3];
        const pd = verts[dropIdx];
        const q0 = interpCut(p0, pd);
        const q1 = interpCut(p1, pd);
        emit(p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], q1[0], q1[1], q1[2]);
        emit(p0[0], p0[1], p0[2], q1[0], q1[1], q1[2], q0[0], q0[1], q0[2]);
      }
    }
  );

  // Shade outerMesh with depth-indigo base, vivid royal-blue upper dome, and cyan-indigo cutaway rim
  for (let i = 0; i < outerMesh.positions.length; i += 3) {
    const x = outerMesh.positions[i];
    const y = outerMesh.positions[i + 1];
    const z = outerMesh.positions[i + 2];
    const normY = Math.max(0, Math.min(1, (y + sizeY * 0.5) / sizeY));
    const localCY = sampleHiCenterY(x, z);
    const rimDist = Math.max(0, Math.min(1, (cutRimThr - sampleHiMax(x, z)) / Math.max(1e-4, cutRimThr - lowThr)));
    const rimGlow = y > localCY - 0.12 ? Math.pow(1 - rimDist, 2.4) : 0;

    const rBase = 0.14 + 0.14 * normY;
    const gBase = 0.09 + 0.14 * normY;
    const bBase = 0.62 + 0.34 * normY;

    outerMesh.colors[i] = Math.min(1, rBase + rimGlow * 0.08);
    outerMesh.colors[i + 1] = Math.min(1, gBase + rimGlow * 0.42);
    outerMesh.colors[i + 2] = Math.min(1, bBase + rimGlow * 0.06);
  }

  // Build solid spectral rainbow pit-wall funnel mesh clipped cleanly to cutRimThr
  const pitPosOut: number[] = [];
  const pitColOut: number[] = [];
  const evalPitVertex = (wx: number, wz: number, mVal: number): [number, number, number, number, number, number] => {
    const frac = Math.max(0, Math.min(1, (mVal - cutRimThr) / Math.max(1e-5, coreThr - cutRimThr)));
    const depthEase = Math.pow(frac, 0.85);
    const rimY = sampleHiTopY(wx, wz);
    const basinY = sampleHiCenterY(wx, wz) - 0.16;
    const wy = rimY + (basinY - rimY) * depthEase;
    const [sr, sg, sb] = sampleSpectralRgb(frac, STRATA_RAINBOW_STOPS);
    const shade = 0.84 + 0.16 * (1 - frac * 0.45);
    return [wx, wy, wz, sr * shade, sg * shade, sb * shade];
  };

  const emitPitTri = (
    a: [number, number, number, number, number, number],
    b: [number, number, number, number, number, number],
    c: [number, number, number, number, number, number]
  ) => {
    pitPosOut.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    pitColOut.push(a[3], a[4], a[5], b[3], b[4], b[5], c[3], c[4], c[5]);
  };

  const clipPitTri = (
    ax: number, az: number, va: number,
    bx: number, bz: number, vb: number,
    cx: number, cz: number, vc: number
  ) => {
    const fA = va - cutRimThr;
    const fB = vb - cutRimThr;
    const fC = vc - cutRimThr;
    const keepA = fA >= 0;
    const keepB = fB >= 0;
    const keepC = fC >= 0;
    const keepCount = (keepA ? 1 : 0) + (keepB ? 1 : 0) + (keepC ? 1 : 0);
    if (keepCount === 0) return;

    if (keepCount === 3) {
      emitPitTri(evalPitVertex(ax, az, va), evalPitVertex(bx, bz, vb), evalPitVertex(cx, cz, vc));
      return;
    }

    const pts: Array<[number, number, number, number]> = [
      [ax, az, va, fA],
      [bx, bz, vb, fB],
      [cx, cz, vc, fC],
    ];
    const interpPit = (p0: [number, number, number, number], p1: [number, number, number, number]) => {
      const denom = p0[3] - p1[3];
      const t = Math.abs(denom) < 1e-7 ? 0.5 : Math.max(0, Math.min(1, p0[3] / denom));
      const wx = p0[0] + (p1[0] - p0[0]) * t;
      const wz = p0[1] + (p1[1] - p0[1]) * t;
      return evalPitVertex(wx, wz, cutRimThr);
    };

    if (keepCount === 1) {
      const idx0 = keepA ? 0 : keepB ? 1 : 2;
      const p0 = pts[idx0];
      const p1 = pts[(idx0 + 1) % 3];
      const p2 = pts[(idx0 + 2) % 3];
      emitPitTri(evalPitVertex(p0[0], p0[1], p0[2]), interpPit(p0, p1), interpPit(p0, p2));
    } else {
      const dropIdx = !keepA ? 0 : !keepB ? 1 : 2;
      const p0 = pts[(dropIdx + 1) % 3];
      const p1 = pts[(dropIdx + 2) % 3];
      const pd = pts[dropIdx];
      const v0 = evalPitVertex(p0[0], p0[1], p0[2]);
      const v1 = evalPitVertex(p1[0], p1[1], p1[2]);
      const q0 = interpPit(p0, pd);
      const q1 = interpPit(p1, pd);
      emitPitTri(v0, v1, q1);
      emitPitTri(v0, q1, q0);
    }
  };

  for (let r = 0; r < hiN - 1; r++) {
    const v0 = r / (hiN - 1);
    const v1 = (r + 1) / (hiN - 1);
    const wz0 = (0.5 - v0) * sizeXZ;
    const wz1 = (0.5 - v1) * sizeXZ;
    for (let c = 0; c < hiN - 1; c++) {
      const m00 = hiCoreMax[r * hiN + c];
      const m10 = hiCoreMax[r * hiN + c + 1];
      const m01 = hiCoreMax[(r + 1) * hiN + c];
      const m11 = hiCoreMax[(r + 1) * hiN + c + 1];
      if (m00 < cutRimThr && m10 < cutRimThr && m01 < cutRimThr && m11 < cutRimThr) continue;

      const u0 = c / (hiN - 1);
      const u1 = (c + 1) / (hiN - 1);
      const wx0 = (u0 - 0.5) * sizeXZ;
      const wx1 = (u1 - 0.5) * sizeXZ;

      clipPitTri(wx0, wz0, m00, wx1, wz0, m10, wx1, wz1, m11);
      clipPitTri(wx0, wz0, m00, wx1, wz1, m11, wx0, wz1, m01);
    }
  }

  const pitPositions = new Float32Array(pitPosOut);
  const pitWallMesh: IsosurfaceMeshData = {
    positions: pitPositions,
    normals: computeSmoothVertexNormals(pitPositions),
    colors: new Float32Array(pitColOut),
    triangleCount: Math.floor(pitPositions.length / 9),
  };

  // Inner solid sculpted void core (negative polarity: vermilion-crimson; falls back to dense stone core only if no void & no metal)
  const useNonMetalDenseFallback =
    !metalOverlay.hasMetalMagnetic && peakNeg < coreThr && peakPos >= coreThr;
  const coreSourceValues = useNonMetalDenseFallback ? posValues : negValues;
  const coreMesh =
    peakNeg >= coreThr || useNonMetalDenseFallback
      ? runMarchingTetrahedra(
          nx, ny, nz, coreSourceValues, coreThr, false, sizeXZ, sizeY,
          [0.95, 0.2, 0.06]
        )
      : emptyMesh;
  for (let i = 0; i < coreMesh.positions.length; i += 3) {
    const x = coreMesh.positions[i];
    const y = coreMesh.positions[i + 1];
    const z = coreMesh.positions[i + 2];
    const nyN = coreMesh.normals[i + 1];
    const localCY = sampleHiCenterY(x, z);
    const hFrac = Math.max(0, Math.min(1, (y - (localCY - 0.75)) / 1.5));
    const upFrac = Math.max(0, nyN * 0.5 + 0.5);
    const tHot = Math.max(0, Math.min(1, hFrac * 0.65 + upFrac * 0.35));

    if (tHot < 0.5) {
      const f = tHot * 2;
      coreMesh.colors[i] = 0.64 + (0.95 - 0.64) * f;
      coreMesh.colors[i + 1] = 0.06 + (0.21 - 0.06) * f;
      coreMesh.colors[i + 2] = 0.04 + (0.06 - 0.04) * f;
    } else {
      const f = (tHot - 0.5) * 2;
      coreMesh.colors[i] = 0.95 + (1.0 - 0.95) * f;
      coreMesh.colors[i + 1] = 0.21 + (0.48 - 0.21) * f;
      coreMesh.colors[i + 2] = 0.06 + (0.11 - 0.06) * f;
    }
  }

  // Metallic / magnetic solid gold-amber-chrome core confined strictly to verified metal anchor footprints
  let maskedMetalPeak = 0;
  let metalCoreMesh: IsosurfaceMeshData = emptyMesh;
  if (metalOverlay.hasMetalMagnetic) {
    const maskedMetalValues = new Float32Array(total);
    for (let iz = 0; iz < nz; iz++) {
      const wy = (0.5 - iz / (nz - 1)) * sizeY;
      for (let iy = 0; iy < ny; iy++) {
        const wz = (0.5 - iy / (ny - 1)) * sizeXZ;
        for (let ix = 0; ix < nx; ix++) {
          const wx = (ix / (nx - 1) - 0.5) * sizeXZ;
          const idx = iz * ny * nx + iy * nx + ix;
          let v = posValues[idx];
          let matchedAnchor = false;
          for (const a of metalOverlay.anchors) {
            const dx = wx - a.wx;
            const dz = wz - a.wz;
            const dy = wy - a.wy;
            if (Math.hypot(dx, dz) <= 2.35 && Math.abs(dy) <= 2.2) {
              matchedAnchor = true;
              const d2 = (dx * dx + dz * dz) / 0.65 + (dy * dy) / 0.48;
              if (d2 < 4.5) {
                v = Math.max(v, a.strength * 0.65 * Math.exp(-0.5 * d2));
              }
            }
          }
          if (matchedAnchor && v > 0) {
            maskedMetalValues[idx] = v;
            if (v > maskedMetalPeak) maskedMetalPeak = v;
          }
        }
      }
    }
    const metalThr = Math.max(0.004, maskedMetalPeak * coreRatio);
    if (maskedMetalPeak >= metalThr) {
      metalCoreMesh = runMarchingTetrahedra(
        nx, ny, nz, maskedMetalValues, metalThr, false, sizeXZ, sizeY,
        [0.98, 0.72, 0.14]
      );
    }
  }
  for (let i = 0; i < metalCoreMesh.positions.length; i += 3) {
    const x = metalCoreMesh.positions[i];
    const y = metalCoreMesh.positions[i + 1];
    const z = metalCoreMesh.positions[i + 2];
    const nyN = metalCoreMesh.normals[i + 1];
    const localCY = sampleHiCenterY(x, z);
    const hFrac = Math.max(0, Math.min(1, (y - (localCY - 0.75)) / 1.5));
    const upFrac = Math.max(0, nyN * 0.5 + 0.5);
    const tShine = Math.max(0, Math.min(1, hFrac * 0.6 + upFrac * 0.4));

    if (tShine < 0.5) {
      const f = tShine * 2;
      metalCoreMesh.colors[i] = 0.58 + (0.96 - 0.58) * f;
      metalCoreMesh.colors[i + 1] = 0.34 + (0.68 - 0.34) * f;
      metalCoreMesh.colors[i + 2] = 0.05 + (0.12 - 0.05) * f;
    } else {
      const f = (tShine - 0.5) * 2;
      metalCoreMesh.colors[i] = 0.96 + (1.0 - 0.96) * f;
      metalCoreMesh.colors[i + 1] = 0.68 + (0.93 - 0.68) * f;
      metalCoreMesh.colors[i + 2] = 0.12 + (0.48 - 0.12) * f;
    }
  }

  // 38 etched terraced contour lines sitting cleanly on the rainbow pit wall
  const strataPos: number[] = [];
  const strataCol: number[] = [];
  const strataCount = 38;
  for (let k = 0; k < strataCount; k++) {
    const frac = k / (strataCount - 1);
    const level = cutRimThr + (coreThr - cutRimThr) * frac;
    const segs = extractContours2D(hiCoreMax, hiN, hiN, level);
    const depthEase = Math.pow(frac, 0.85);
    const isMajor = k % 5 === 0;
    const [sr, sg, sb] = sampleSpectralRgb(frac, STRATA_RAINBOW_STOPS);
    const lr = isMajor ? Math.min(1, sr * 0.65 + 0.35) : 0.05;
    const lg = isMajor ? Math.min(1, sg * 0.65 + 0.35) : 0.08;
    const lb = isMajor ? Math.min(1, sb * 0.65 + 0.35) : 0.18;

    for (let s = 0; s < segs.length; s++) {
      const [u1, v1, u2, v2] = segs[s];
      const wx1 = (u1 - 0.5) * sizeXZ;
      const wz1 = (0.5 - v1) * sizeXZ;
      const rimY1 = sampleHiTopY(wx1, wz1);
      const basinY1 = sampleHiCenterY(wx1, wz1) - 0.16;
      const wy1 = rimY1 + (basinY1 - rimY1) * depthEase + 0.018;

      const wx2 = (u2 - 0.5) * sizeXZ;
      const wz2 = (0.5 - v2) * sizeXZ;
      const rimY2 = sampleHiTopY(wx2, wz2);
      const basinY2 = sampleHiCenterY(wx2, wz2) - 0.16;
      const wy2 = rimY2 + (basinY2 - rimY2) * depthEase + 0.018;

      strataPos.push(wx1, wy1, wz1, wx2, wy2, wz2);
      strataCol.push(lr, lg, lb, lr, lg, lb);
    }
  }

  // Luminous cutaway rim lip loop along cutRimThr
  const rimPos: number[] = [];
  const rimCol: number[] = [];
  const rimSegs = extractContours2D(hiCoreMax, hiN, hiN, cutRimThr);
  for (let s = 0; s < rimSegs.length; s++) {
    const [u1, v1, u2, v2] = rimSegs[s];
    const wx1 = (u1 - 0.5) * sizeXZ;
    const wz1 = (0.5 - v1) * sizeXZ;
    const wx2 = (u2 - 0.5) * sizeXZ;
    const wz2 = (0.5 - v2) * sizeXZ;
    rimPos.push(
      wx1, sampleHiTopY(wx1, wz1) + 0.022, wz1,
      wx2, sampleHiTopY(wx2, wz2) + 0.022, wz2
    );
    rimCol.push(0.32, 0.78, 1.0, 0.32, 0.78, 1.0);
  }

  // Exterior horizontal depth-contour rings hugging the blue outer dome
  const shellIsoPos: number[] = [];
  const shellIsoCol: number[] = [];
  const ringZCount = 7;
  for (let rk = 1; rk <= ringZCount; rk++) {
    const zFrac = rk / (ringZCount + 1);
    const fz = zFrac * (nz - 1);
    const iz0 = Math.floor(fz);
    const iz1 = Math.min(nz - 1, iz0 + 1);
    const tz = fz - iz0;
    const slice2D = new Float32Array(nx * ny);
    for (let i = 0; i < nx * ny; i++) {
      slice2D[i] = absValues[iz0 * ny * nx + i] * (1 - tz) + absValues[iz1 * ny * nx + i] * tz;
    }
    const segs = extractContours2D(slice2D, nx, ny, lowThr);
    const wy = (0.5 - zFrac) * sizeY;
    for (let s = 0; s < segs.length; s++) {
      const [u1, v1, u2, v2] = segs[s];
      const wx1 = (u1 - 0.5) * sizeXZ;
      const wz1 = (0.5 - v1) * sizeXZ;
      const wx2 = (u2 - 0.5) * sizeXZ;
      const wz2 = (0.5 - v2) * sizeXZ;
      // Skip upper rings inside the cutaway oval
      const midX = (wx1 + wx2) * 0.5;
      const midZ = (wz1 + wz2) * 0.5;
      if (wy > sampleHiCenterY(midX, midZ) - 0.14 && sampleHiMax(midX, midZ) > cutRimThr) {
        continue;
      }
      shellIsoPos.push(wx1, wy, wz1, wx2, wy, wz2);
      shellIsoCol.push(0.38, 0.58, 0.98, 0.38, 0.58, 0.98);
    }
  }

  // 32 concentric cobalt/cyan contour rings on the bounding floor
  const floorPos: number[] = [];
  const floorCol: number[] = [];
  const floorCount = 32;
  const floorY = -sizeY * 0.5 + 0.03;
  const floorMin = lowThr * 0.45;
  const floorMax = Math.min(peakAbs * 0.95, coreThr * 1.18);

  for (let k = 0; k < floorCount; k++) {
    const frac = k / (floorCount - 1);
    const level = floorMin + (floorMax - floorMin) * frac;
    const segs = extractContours2D(hiCoreMax, hiN, hiN, level);
    const [r, g, b] = sampleSpectralRgb(frac, FLOOR_COBALT_STOPS);
    const boost = k % 4 === 0 ? 1.18 : 0.92;

    for (let s = 0; s < segs.length; s++) {
      const [u1, v1, u2, v2] = segs[s];
      floorPos.push(
        (u1 - 0.5) * sizeXZ, floorY, (0.5 - v1) * sizeXZ,
        (u2 - 0.5) * sizeXZ, floorY, (0.5 - v2) * sizeXZ
      );
      floorCol.push(
        Math.min(1, r * boost), Math.min(1, g * boost), Math.min(1, b * boost),
        Math.min(1, r * boost), Math.min(1, g * boost), Math.min(1, b * boost)
      );
    }
  }

  // 10x10 deep-blue coordinate floor grid
  const gridPos: number[] = [];
  const gridCol: number[] = [];
  const gridY = -sizeY * 0.5 + 0.015;
  const halfXZ = sizeXZ * 0.5;
  const gridDivs = 10;
  for (let i = 0; i <= gridDivs; i++) {
    const t = -halfXZ + (i / gridDivs) * sizeXZ;
    const isCenter = i === 5;
    const cr = isCenter ? 0.14 : 0.07;
    const cg = isCenter ? 0.34 : 0.17;
    const cb = isCenter ? 0.66 : 0.38;
    gridPos.push(-halfXZ, gridY, t, halfXZ, gridY, t);
    gridCol.push(cr, cg, cb, cr, cg, cb);
    gridPos.push(t, gridY, -halfXZ, t, gridY, halfXZ);
    gridCol.push(cr, cg, cb, cr, cg, cb);
  }

  // Local core peak anchors for vertical drop-lines and floor target rings
  const coreAnchors: Array<{ wx: number; coreY: number; wz: number; strength: number }> = [];
  for (let iy = 1; iy < ny - 1; iy++) {
    for (let ix = 1; ix < nx - 1; ix++) {
      const v = coreMax[iy * nx + ix];
      if (v < coreThr) continue;
      let isPeak = true;
      for (let dy = -1; dy <= 1 && isPeak; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          if (coreMax[(iy + dy) * nx + (ix + dx)] > v) {
            isPeak = false;
            break;
          }
        }
      }
      if (isPeak) {
        const wx = (ix / (nx - 1) - 0.5) * sizeXZ;
        const wz = (0.5 - iy / (ny - 1)) * sizeXZ;
        // Keep well-separated peaks
        const tooClose = coreAnchors.some((p) => Math.hypot(p.wx - wx, p.wz - wz) < 1.2);
        if (!tooClose) {
          coreAnchors.push({
            wx,
            coreY: coreCenterY[iy * nx + ix],
            wz,
            strength: v / peakAbs,
          });
        }
      }
    }
  }
  coreAnchors.sort((a, b) => b.strength - a.strength);

  return {
    outerMesh,
    pitWallMesh,
    coreMesh,
    metalCoreMesh,
    metalOverlay,
    strataLines: {
      positions: new Float32Array(strataPos),
      colors: new Float32Array(strataCol),
    },
    rimLines: {
      positions: new Float32Array(rimPos),
      colors: new Float32Array(rimCol),
    },
    shellIsoRings: {
      positions: new Float32Array(shellIsoPos),
      colors: new Float32Array(shellIsoCol),
    },
    floorContours: {
      positions: new Float32Array(floorPos),
      colors: new Float32Array(floorCol),
    },
    floorGridLines: {
      positions: new Float32Array(gridPos),
      colors: new Float32Array(gridCol),
    },
    coreAnchors: coreAnchors.slice(0, 5),
  };
}

/**
 * Traces 3D subsurface flux streamlines along the gradient vector field
 * (StreamLines Voxler module). Returns LineSegments pairs + per-vertex colors.
 */
export function traceVolumeStreamlines(
  vol: SubsurfaceVolume,
  anomalies: DetectedAnomaly[],
  rampId: VoxlerPaletteId,
  sizeXZ = 10.0,
  sizeY = 6.4
): StreamlineData {
  const seeds: Array<[number, number, number]> = [];

  for (const a of anomalies.slice(0, 12)) {
    const w0 = Math.max(0.06, Math.min(0.92, a.depthM / vol.maxDepthM));
    const offsets: Array<[number, number, number]> = [
      [0.03, 0, -0.04],
      [-0.03, 0.02, 0.03],
      [0, -0.03, 0.04],
      [0.02, 0.03, -0.02],
    ];
    for (const [du, dv, dw] of offsets) {
      seeds.push([
        Math.max(0.04, Math.min(0.96, a.u + du)),
        Math.max(0.04, Math.min(0.96, a.v + dv)),
        Math.max(0.04, Math.min(0.94, w0 + dw)),
      ]);
    }
  }

  // Add uniform grid seeds if few anomalies
  if (seeds.length < 18) {
    for (let gy = 0.2; gy <= 0.85; gy += 0.22) {
      for (let gx = 0.2; gx <= 0.85; gx += 0.22) {
        seeds.push([gx, gy, 0.28]);
      }
    }
  }

  const posOut: number[] = [];
  const colOut: number[] = [];
  const stepSize = 0.028;

  const toWorld = (u: number, v: number, w: number): [number, number, number] => [
    (u - 0.5) * sizeXZ,
    (0.5 - w) * sizeY,
    (0.5 - v) * sizeXZ,
  ];

  for (const [su, sv, sw] of seeds) {
    for (const dir of [1, -1]) {
      let u = su;
      let v = sv;
      let w = sw;
      for (let step = 0; step < 16; step++) {
        const [gx, gy, gz] = sampleVolumeGradient(vol, u, v, w);
        const mag = Math.hypot(gx, gy, gz);
        if (mag < 0.008) break;
        const nu = (u + (dir * (gx / mag) * stepSize));
        const nv = (v + (dir * (gy / mag) * stepSize));
        const nw = (w + (dir * (gz / mag) * stepSize));
        if (nu < 0.01 || nu > 0.99 || nv < 0.01 || nv > 0.99 || nw < 0.01 || nw > 0.99) break;

        const [x1, y1, z1] = toWorld(u, v, w);
        const [x2, y2, z2] = toWorld(nu, nv, nw);
        posOut.push(x1, y1, z1, x2, y2, z2);

        const val1 = sampleVolume(vol, u, v, w);
        const val2 = sampleVolume(vol, nu, nv, nw);
        const [r1, g1, b1] = sampleVoxlerColor(Math.max(0, Math.min(1, 0.5 + val1 * 0.55)), rampId);
        const [r2, g2, b2] = sampleVoxlerColor(Math.max(0, Math.min(1, 0.5 + val2 * 0.55)), rampId);
        colOut.push(r1 / 255, g1 / 255, b1 / 255, r2 / 255, g2 / 255, b2 / 255);

        u = nu;
        v = nv;
        w = nw;
      }
    }
  }

  return {
    positions: new Float32Array(posOut),
    colors: new Float32Array(colOut),
  };
}
