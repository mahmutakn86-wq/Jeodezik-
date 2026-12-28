import { computeZBounds, metersPerDegree, type SurveyGrid } from './geodesy';
import type { CoordOrder } from './exporters';

interface SamplePoint {
  eastM: number;
  northM: number;
  z: number;
}

export interface LocalDemResult {
  grid: SurveyGrid;
  sampleCount: number;
  methodLabel: string;
}

function parseDsaaGrd(text: string): {
  nx: number;
  ny: number;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  zGrid: number[][];
} | null {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length < 6 || lines[0].toUpperCase() !== 'DSAA') return null;

  const [nxStr, nyStr] = lines[1].split(/\s+/);
  const [xMinStr, xMaxStr] = lines[2].split(/\s+/);
  const [yMinStr, yMaxStr] = lines[3].split(/\s+/);

  const nx = parseInt(nxStr, 10);
  const ny = parseInt(nyStr, 10);
  const xMin = Number(xMinStr);
  const xMax = Number(xMaxStr);
  const yMin = Number(yMinStr);
  const yMax = Number(yMaxStr);

  if (!Number.isFinite(nx) || !Number.isFinite(ny) || nx < 2 || ny < 2) return null;
  if (![xMin, xMax, yMin, yMax].every(Number.isFinite)) return null;

  const values: number[] = [];
  for (let i = 5; i < lines.length; i++) {
    const tokens = lines[i].split(/\s+/);
    for (const tok of tokens) {
      const v = Number(tok);
      if (Number.isFinite(v)) values.push(v);
    }
  }

  if (values.length < nx * ny) return null;

  const zGrid: number[][] = [];
  for (let r = 0; r < ny; r++) {
    zGrid.push(values.slice(r * nx, (r + 1) * nx));
  }
  return { nx, ny, xMin, xMax, yMin, yMax, zGrid };
}

function detectDelimiter(line: string): RegExp {
  if (line.includes(';')) return /;+/;
  if (line.includes('\t')) return /\t+/;
  if (line.includes(',')) return /,+/;
  return /\s+/;
}

function parseNumericToken(token: string): number {
  return Number(token.trim().replace(',', '.'));
}

function parsePointCloud(
  text: string,
  grid: SurveyGrid,
  preferredOrder: CoordOrder
): { samples: SamplePoint[]; detectedMode: string } {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) {
    throw new Error('Dosya boş görünüyor.');
  }

  const [mPerLat, mPerLng] = metersPerDegree(grid.config.centerLat);
  const cLat = grid.config.centerLat;
  const cLng = grid.config.centerLng;

  // Detect delimiter from first few non-comment lines
  const dataCandidates = lines.filter((l) => !l.startsWith('#') && !l.startsWith('//'));
  const firstNumericLine =
    dataCandidates.find((l) => /\d/.test(l) && !/[a-zA-ZçğıöşüÇĞİÖŞÜ]{3,}/.test(l.split(/[;,\t\s]/)[0])) ??
    dataCandidates[0];
  if (!firstNumericLine) {
    throw new Error('Dosyada sayısal koordinat satırı bulunamadı.');
  }
  const delim = detectDelimiter(firstNumericLine);

  const rawTriples: Array<[number, number, number]> = [];
  let hasLatLngHeaderHint: 'latLng' | 'lngLat' | 'utm' | 'local' | null = null;

  for (const line of dataCandidates) {
    const parts = line.split(delim).map((p) => p.trim()).filter(Boolean);
    if (parts.length < 3) continue;

    // Header hint detection
    const joinedLower = line.toLowerCase();
    if (rawTriples.length === 0 && /[a-zçğıöşü]{3,}/.test(joinedLower)) {
      const idxLat = parts.findIndex((p) => /enlem|lat/.test(p.toLowerCase()));
      const idxLng = parts.findIndex((p) => /boylam|lon|lng/.test(p.toLowerCase()));
      const idxE = parts.findIndex((p) => /easting|utm_e/.test(p.toLowerCase()));
      const idxN = parts.findIndex((p) => /northing|utm_n/.test(p.toLowerCase()));
      const idxX = parts.findIndex((p) => /lokal_x|^x/.test(p.toLowerCase()));
      const idxY = parts.findIndex((p) => /lokal_y|^y/.test(p.toLowerCase()));
      const idxZ = parts.findIndex((p) => /yukseklik|yükseklik|kot|elev|^z/.test(p.toLowerCase()));

      if (idxLat >= 0 && idxLng >= 0 && idxZ >= 0) {
        hasLatLngHeaderHint = idxLat < idxLng ? 'latLng' : 'lngLat';
        // Read remaining lines using exact column indices
        for (let i = dataCandidates.indexOf(line) + 1; i < dataCandidates.length; i++) {
          const rowParts = dataCandidates[i].split(delim).map((p) => p.trim());
          const a = parseNumericToken(rowParts[hasLatLngHeaderHint === 'latLng' ? idxLat : idxLng] ?? '');
          const b = parseNumericToken(rowParts[hasLatLngHeaderHint === 'latLng' ? idxLng : idxLat] ?? '');
          const z = parseNumericToken(rowParts[idxZ] ?? '');
          if (Number.isFinite(a) && Number.isFinite(b) && Number.isFinite(z)) {
            rawTriples.push([a, b, z]);
          }
        }
        break;
      }

      if (idxE >= 0 && idxN >= 0 && idxZ >= 0) {
        hasLatLngHeaderHint = 'utm';
        for (let i = dataCandidates.indexOf(line) + 1; i < dataCandidates.length; i++) {
          const rowParts = dataCandidates[i].split(delim).map((p) => p.trim());
          const e = parseNumericToken(rowParts[idxE] ?? '');
          const n = parseNumericToken(rowParts[idxN] ?? '');
          const z = parseNumericToken(rowParts[idxZ] ?? '');
          if (Number.isFinite(e) && Number.isFinite(n) && Number.isFinite(z)) {
            rawTriples.push([e, n, z]);
          }
        }
        break;
      }

      if (idxX >= 0 && idxY >= 0 && idxZ >= 0) {
        hasLatLngHeaderHint = 'local';
        for (let i = dataCandidates.indexOf(line) + 1; i < dataCandidates.length; i++) {
          const rowParts = dataCandidates[i].split(delim).map((p) => p.trim());
          const x = parseNumericToken(rowParts[idxX] ?? '');
          const y = parseNumericToken(rowParts[idxY] ?? '');
          const z = parseNumericToken(rowParts[idxZ] ?? '');
          if (Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z)) {
            rawTriples.push([x, y, z]);
          }
        }
        break;
      }
      continue;
    }

    const v0 = parseNumericToken(parts[0]);
    const v1 = parseNumericToken(parts[1]);
    const v2 = parseNumericToken(parts[2]);
    if (Number.isFinite(v0) && Number.isFinite(v1) && Number.isFinite(v2)) {
      rawTriples.push([v0, v1, v2]);
    }
  }

  if (rawTriples.length === 0) {
    throw new Error('Dosyadan geçerli (X/Y/Z veya Enlem/Boylam/Z) verisi okunamadı.');
  }

  // Decide coordinate system
  const sample0 = rawTriples[0];
  let mode = hasLatLngHeaderHint;
  if (!mode) {
    if (Math.abs(sample0[0]) > 100000 && Math.abs(sample0[1]) > 100000) {
      mode = 'utm';
    } else {
      // Auto-detect WGS-84 closeness to grid center
      const dLatLng = Math.abs(sample0[0] - cLat) + Math.abs(sample0[1] - cLng);
      const dLngLat = Math.abs(sample0[0] - cLng) + Math.abs(sample0[1] - cLat);
      if (dLatLng < 1.0 || dLngLat < 1.0) {
        if (Math.abs(dLatLng - dLngLat) < 0.05) {
          mode = preferredOrder;
        } else {
          mode = dLatLng < dLngLat ? 'latLng' : 'lngLat';
        }
      } else {
        mode = 'local';
      }
    }
  }

  const samples: SamplePoint[] = [];
  if (mode === 'utm') {
    const centerPt = grid.points[Math.floor(grid.points.length / 2)];
    const cE = centerPt ? centerPt.easting : 0;
    const cN = centerPt ? centerPt.northing : 0;
    for (const [e, n, z] of rawTriples) {
      samples.push({ eastM: e - cE, northM: n - cN, z });
    }
    return { samples, detectedMode: 'UTM' };
  }

  if (mode === 'latLng' || mode === 'lngLat') {
    for (const [a, b, z] of rawTriples) {
      const lat = mode === 'latLng' ? a : b;
      const lng = mode === 'latLng' ? b : a;
      samples.push({
        eastM: (lng - cLng) * mPerLng,
        northM: (lat - cLat) * mPerLat,
        z,
      });
    }
    return {
      samples,
      detectedMode: mode === 'latLng' ? 'WGS-84 Enlem/Boylam' : 'WGS-84 Boylam/Enlem',
    };
  }

  for (const [x, y, z] of rawTriples) {
    samples.push({ eastM: x, northM: y, z });
  }
  return { samples, detectedMode: 'Lokal X/Y' };
}

function interpolateIdw(
  samples: SamplePoint[],
  eastM: number,
  northM: number,
  kNeighbors = 8
): number {
  // Maintain top K closest points without sorting the full array
  const nearestDist2: number[] = [];
  const nearestZ: number[] = [];

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const dx = s.eastM - eastM;
    const dy = s.northM - northM;
    const d2 = dx * dx + dy * dy;

    if (d2 < 1e-6) return s.z;

    if (nearestDist2.length < kNeighbors) {
      nearestDist2.push(d2);
      nearestZ.push(s.z);
    } else {
      let maxIdx = 0;
      let maxD2 = nearestDist2[0];
      for (let j = 1; j < nearestDist2.length; j++) {
        if (nearestDist2[j] > maxD2) {
          maxD2 = nearestDist2[j];
          maxIdx = j;
        }
      }
      if (d2 < maxD2) {
        nearestDist2[maxIdx] = d2;
        nearestZ[maxIdx] = s.z;
      }
    }
  }

  let wSum = 0;
  let zSum = 0;
  for (let j = 0; j < nearestDist2.length; j++) {
    const w = 1.0 / nearestDist2[j]; // power = 2
    wSum += w;
    zSum += w * nearestZ[j];
  }
  return wSum > 0 ? zSum / wSum : 0;
}

export function applyLocalDemFile(
  sourceGrid: SurveyGrid,
  filename: string,
  text: string,
  preferredOrder: CoordOrder
): LocalDemResult {
  const grid: SurveyGrid = {
    ...sourceGrid,
    points: sourceGrid.points.map((p) => ({ ...p })),
  };

  // 1. Try Surfer DSAA ASCII .GRD
  const dsaa = parseDsaaGrd(text);
  if (dsaa) {
    const dx = (dsaa.xMax - dsaa.xMin) / Math.max(1, dsaa.nx - 1);
    const dy = (dsaa.yMax - dsaa.yMin) / Math.max(1, dsaa.ny - 1);
    for (const p of grid.points) {
      const u = Math.max(0, Math.min(dsaa.nx - 1, (p.localX - dsaa.xMin) / Math.max(dx, 1e-9)));
      const v = Math.max(0, Math.min(dsaa.ny - 1, (p.localY - dsaa.yMin) / Math.max(dy, 1e-9)));
      const c0 = Math.min(dsaa.nx - 2, Math.floor(u));
      const r0 = Math.min(dsaa.ny - 2, Math.floor(v));
      const fu = u - c0;
      const fv = v - r0;
      const z00 = dsaa.zGrid[r0][c0];
      const z10 = dsaa.zGrid[r0][c0 + 1];
      const z01 = dsaa.zGrid[r0 + 1][c0];
      const z11 = dsaa.zGrid[r0 + 1][c0 + 1];
      p.z =
        Math.round(
          (z00 * (1 - fu) * (1 - fv) +
            z10 * fu * (1 - fv) +
            z01 * (1 - fu) * fv +
            z11 * fu * fv) *
            1000
        ) / 1000;
    }
    const { zMin, zMax } = computeZBounds(grid.points);
    grid.zMin = zMin;
    grid.zMax = zMax;
    grid.zSource = `Yerel GRD (${filename})`;
    return {
      grid,
      sampleCount: dsaa.nx * dsaa.ny,
      methodLabel: 'Surfer DSAA Bilinear',
    };
  }

  // 2. Otherwise parse as XYZ / CSV / DAT / TXT point cloud & interpolate via IDW
  const { samples, detectedMode } = parsePointCloud(text, grid, preferredOrder);
  const k = Math.min(8, samples.length);

  for (let i = 0; i < grid.points.length; i++) {
    const p = grid.points[i];
    const z = interpolateIdw(samples, p.eastM, p.northM, k);
    p.z = Math.round(z * 1000) / 1000;
  }

  const { zMin, zMax } = computeZBounds(grid.points);
  grid.zMin = zMin;
  grid.zMax = zMax;
  grid.zSource = `Yerel Veri · ${detectedMode} (${samples.length.toLocaleString('tr-TR')} nokta)`;

  return {
    grid,
    sampleCount: samples.length,
    methodLabel: `IDW Enterpolasyon (${detectedMode})`,
  };
}
