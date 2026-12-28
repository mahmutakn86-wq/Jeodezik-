import {
  computeZBounds,
  localOffsetToLatLng,
  rotateXY,
  type SurveyGrid,
} from './geodesy';

export type DemSourceId = 'eudem25m' | 'glo30' | 'terrarium' | 'srtm30m' | 'aster30m' | 'openmeteo';

export interface DemSourceSpec {
  id: DemSourceId;
  label: string;
  resolutionNote: string;
}

export const DEM_SOURCES: DemSourceSpec[] = [
  {
    id: 'eudem25m',
    label: 'EU-DEM 25m (Avrupa / Türkiye)',
    resolutionNote: '25 m yatay çözünürlük · kübik enterpolasyon · hassas float kot.',
  },
  {
    id: 'glo30',
    label: 'Copernicus GLO-30 (30m · Float32 COG)',
    resolutionNote: 'GLO-90’ın 3× daha keskin (9× fazla piksel) ana verisi · DSM (EGM2008, ağaç/bina dahil) · EU-DEM ile 1–4 m datum farkı normaldir.',
  },
  {
    id: 'terrarium',
    label: 'AWS Terrarium z15 (Küresel)',
    resolutionNote: 'Birleşik uydu DEM karoları · bilinear enterpolasyon · hızlı.',
  },
  {
    id: 'srtm30m',
    label: 'NASA SRTM 30m',
    resolutionNote: '30 m yatay çözünürlük · kübik enterpolasyon.',
  },
  {
    id: 'aster30m',
    label: 'ASTER GDEM 30m',
    resolutionNote: '30 m yatay çözünürlük · kübik enterpolasyon.',
  },
  {
    id: 'openmeteo',
    label: 'Open-Meteo GLO-90 (Bilinear)',
    resolutionNote: '90 m tam sayı kaynak üzerinde taşma yapmayan bilinear yumuşatma (genel referans).',
  },
];

const TILE_SIZE = 256;
const tileCache = new Map<string, Float32Array>();

function latLngToTileFloat(lat: number, lng: number, z: number): { xf: number; yf: number } {
  const n = Math.pow(2, z);
  const clampedLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const latRad = (clampedLat * Math.PI) / 180.0;
  const xf = ((lng + 180.0) / 360.0) * n;
  const yf =
    ((1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0) * n;
  return { xf, yf };
}

function decodeTerrariumImageToHeights(img: HTMLImageElement): Float32Array {
  const canvas = document.createElement('canvas');
  canvas.width = TILE_SIZE;
  canvas.height = TILE_SIZE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas 2D bağlamı oluşturulamadı.');
  ctx.drawImage(img, 0, 0, TILE_SIZE, TILE_SIZE);
  const data = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE).data;
  const heights = new Float32Array(TILE_SIZE * TILE_SIZE);
  for (let i = 0, p = 0; i < heights.length; i++, p += 4) {
    heights[i] = data[p] * 256.0 + data[p + 1] + data[p + 2] / 256.0 - 32768.0;
  }
  return heights;
}

async function loadTerrariumTile(
  z: number,
  x: number,
  y: number,
  signal?: AbortSignal
): Promise<Float32Array> {
  const maxTile = Math.pow(2, z);
  const wrappedX = ((x % maxTile) + maxTile) % maxTile;
  if (y < 0 || y >= maxTile) throw new Error('Geçersiz DEM karo koordinatı.');

  const key = `${z}/${wrappedX}/${y}`;
  const cached = tileCache.get(key);
  if (cached) return cached;

  const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${wrappedX}/${y}.png`;
  const res = await fetch(url, { signal, mode: 'cors' });
  if (!res.ok) throw new Error(`Terrarium HTTP ${res.status}`);
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('DEM karo görüntüsü çözümlenemedi.'));
      el.src = objectUrl;
    });
    const heights = decodeTerrariumImageToHeights(img);
    if (tileCache.size > 48) {
      const firstKey = tileCache.keys().next().value;
      if (firstKey) tileCache.delete(firstKey);
    }
    tileCache.set(key, heights);
    return heights;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function sampleGlobalPixelHeight(
  tiles: Map<string, Float32Array>,
  z: number,
  gx: number,
  gy: number
): number | null {
  const maxTile = Math.pow(2, z);
  const tx = Math.floor(gx / TILE_SIZE);
  const ty = Math.floor(gy / TILE_SIZE);
  const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
  const px = gx - tx * TILE_SIZE;
  const py = gy - ty * TILE_SIZE;
  const tile = tiles.get(`${z}/${wrappedX}/${ty}`);
  if (!tile) return null;
  const ix = Math.max(0, Math.min(TILE_SIZE - 1, px));
  const iy = Math.max(0, Math.min(TILE_SIZE - 1, py));
  return tile[iy * TILE_SIZE + ix];
}

function bilinearSampleAt(
  tiles: Map<string, Float32Array>,
  z: number,
  lat: number,
  lng: number
): number | null {
  const { xf, yf } = latLngToTileFloat(lat, lng, z);
  const gpx = xf * TILE_SIZE - 0.5;
  const gpy = yf * TILE_SIZE - 0.5;
  const x0 = Math.floor(gpx);
  const y0 = Math.floor(gpy);
  const fx = gpx - x0;
  const fy = gpy - y0;

  const h00 = sampleGlobalPixelHeight(tiles, z, x0, y0);
  const h10 = sampleGlobalPixelHeight(tiles, z, x0 + 1, y0);
  const h01 = sampleGlobalPixelHeight(tiles, z, x0, y0 + 1);
  const h11 = sampleGlobalPixelHeight(tiles, z, x0 + 1, y0 + 1);

  if (h00 === null) return null;
  const v10 = h10 ?? h00;
  const v01 = h01 ?? h00;
  const v11 = h11 ?? h00;

  return (
    h00 * (1 - fx) * (1 - fy) +
    v10 * fx * (1 - fy) +
    v01 * (1 - fx) * fy +
    v11 * fx * fy
  );
}

async function fetchFromTerrarium(
  grid: SurveyGrid,
  z: number,
  onProgress?: (msg: string) => void,
  signal?: AbortSignal
): Promise<boolean> {
  const required = new Map<string, [number, number]>();
  const maxTile = Math.pow(2, z);

  for (let i = 0; i < grid.points.length; i++) {
    const p = grid.points[i];
    const { xf, yf } = latLngToTileFloat(p.lat, p.lng, z);
    const x0 = Math.floor(xf * TILE_SIZE - 0.5);
    const y0 = Math.floor(yf * TILE_SIZE - 0.5);
    for (const dx of [0, 1]) {
      for (const dy of [0, 1]) {
        const tx = Math.floor((x0 + dx) / TILE_SIZE);
        const ty = Math.floor((y0 + dy) / TILE_SIZE);
        const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
        const key = `${z}/${wrappedX}/${ty}`;
        if (!required.has(key)) required.set(key, [wrappedX, ty]);
      }
    }
  }

  if (required.size > 20) return false;

  const tileEntries = Array.from(required.entries());
  const loaded = new Map<string, Float32Array>();

  for (let i = 0; i < tileEntries.length; i++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const [key, [tx, ty]] = tileEntries[i];
    onProgress?.(`Terrarium DEM z${z} (${i + 1}/${tileEntries.length})...`);
    loaded.set(key, await loadTerrariumTile(z, tx, ty, signal));
  }

  let validCount = 0;
  for (let i = 0; i < grid.points.length; i++) {
    const p = grid.points[i];
    const h = bilinearSampleAt(loaded, z, p.lat, p.lng);
    if (h !== null && Number.isFinite(h) && h > -500 && h < 9000) {
      p.z = Math.round(h * 1000) / 1000;
      validCount++;
    }
  }

  if (validCount === 0) return false;
  const { zMin, zMax } = computeZBounds(grid.points);
  grid.zMin = zMin;
  grid.zMax = zMax;
  grid.zSource = `Terrarium DEM z${z}`;
  return true;
}

function bilinearInterpolateGrid(
  grid: SurveyGrid,
  sampleCols: number,
  sampleRows: number,
  sampleZs: number[][]
): void {
  const maxR = Math.max(1, grid.rows - 1);
  const maxC = Math.max(1, grid.cols - 1);
  for (const p of grid.points) {
    const u = ((p.col - 1) / maxC) * (sampleCols - 1);
    const v = ((p.row - 1) / maxR) * (sampleRows - 1);
    const c0 = Math.min(sampleCols - 2, Math.max(0, Math.floor(u)));
    const r0 = Math.min(sampleRows - 2, Math.max(0, Math.floor(v)));
    const fu = u - c0;
    const fv = v - r0;
    const z00 = sampleZs[r0][c0];
    const z10 = sampleZs[r0][c0 + 1];
    const z01 = sampleZs[r0 + 1][c0];
    const z11 = sampleZs[r0 + 1][c0 + 1];
    p.z =
      Math.round(
        (z00 * (1 - fu) * (1 - fv) +
          z10 * fu * (1 - fv) +
          z01 * (1 - fu) * fv +
          z11 * fu * fv) *
          1000
      ) / 1000;
  }
}

async function fetchFromProxyOpenTopo(
  grid: SurveyGrid,
  dataset: 'eudem25m' | 'srtm30m' | 'aster30m',
  onProgress?: (msg: string) => void,
  signal?: AbortSignal
): Promise<boolean> {
  // Fit cleanly into 1 instant cubic-interpolated request (9x9 = 81 nodes) when grid <= 250m,
  // or 15x15 for very large grids.
  const total = grid.points.length;
  const maxDim = Math.max(grid.widthM, grid.heightM);
  const useSampling = total > 81;
  let sc = grid.cols;
  let sr = grid.rows;
  let sampleCoords: Array<[number, number]> = [];

  if (useSampling) {
    const targetSide = maxDim > 450 ? 13 : maxDim > 220 ? 11 : 9;
    sc = Math.min(grid.cols, targetSide);
    sr = Math.min(grid.rows, targetSide);
    const stepSpanX = (grid.cols - 1) * grid.config.stepX;
    const stepSpanY = (grid.rows - 1) * grid.config.stepY;
    const hx = stepSpanX / 2.0;
    const hy = stepSpanY / 2.0;
    for (let r = 0; r < sr; r++) {
      const ly = -hy + (r / Math.max(1, sr - 1)) * stepSpanY;
      for (let c = 0; c < sc; c++) {
        const lx = -hx + (c / Math.max(1, sc - 1)) * stepSpanX;
        const [em, nm] = rotateXY(lx, ly, grid.config.azimuthDeg);
        sampleCoords.push(
          localOffsetToLatLng(grid.config.centerLat, grid.config.centerLng, em, nm)
        );
      }
    }
  } else {
    sampleCoords = grid.points.map((p) => [p.lat, p.lng]);
  }

  const batchSize = 95;
  const batches: Array<Array<[number, number]>> = [];
  for (let i = 0; i < sampleCoords.length; i += batchSize) {
    batches.push(sampleCoords.slice(i, i + batchSize));
  }

  const labelMap: Record<typeof dataset, string> = {
    eudem25m: 'EU-DEM 25m',
    srtm30m: 'SRTM 30m',
    aster30m: 'ASTER 30m',
  };

  const elevations: number[] = [];
  let validFound = 0;

  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    onProgress?.(
      `${labelMap[dataset]} çekiliyor (${bIdx + 1}/${batches.length})...`
    );
    const locations = batches[bIdx]
      .map(([la, lo]) => `${la.toFixed(6)},${lo.toFixed(6)}`)
      .join('|');
    const url = `/api/dem?dataset=${dataset}&interpolation=cubic&locations=${encodeURIComponent(locations)}`;
    const res = await fetch(url, { signal });
    const payload = (await res.json()) as { elevation?: Array<number | null>; error?: string };
    if (!res.ok || !Array.isArray(payload.elevation)) {
      throw new Error(payload.error || `${labelMap[dataset]} HTTP ${res.status}`);
    }
    for (const v of payload.elevation) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        elevations.push(v);
        validFound++;
      } else {
        elevations.push(grid.config.centerZ);
      }
    }
  }

  if (validFound === 0) {
    throw new Error(`${labelMap[dataset]} bu bölge için veri döndürmedi.`);
  }

  if (useSampling) {
    const sampleZs: number[][] = [];
    for (let r = 0; r < sr; r++) {
      sampleZs.push(elevations.slice(r * sc, (r + 1) * sc));
    }
    bilinearInterpolateGrid(grid, sc, sr, sampleZs);
    grid.zSource = `${labelMap[dataset]} (Kübik · ${sc}×${sr})`;
  } else {
    for (let i = 0; i < grid.points.length; i++) {
      grid.points[i].z = Math.round(elevations[i] * 1000) / 1000;
    }
    grid.zSource = `${labelMap[dataset]} (Kübik · Doğrudan)`;
  }

  const { zMin, zMax } = computeZBounds(grid.points);
  grid.zMin = zMin;
  grid.zMax = zMax;
  return true;
}

function catmullRom1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

async function fetchFromGlo30(
  grid: SurveyGrid,
  onProgress?: (msg: string) => void,
  signal?: AbortSignal
): Promise<boolean> {
  onProgress?.('Copernicus GLO-30 (30m Float32 COG) çekiliyor...');
  const res = await fetch('/api/dem-glo30', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      points: grid.points.map((p) => ({ lat: p.lat, lng: p.lng })),
    }),
    signal,
  });
  const payload = (await res.json()) as { elevation?: Array<number | null>; error?: string };
  if (!res.ok || !Array.isArray(payload.elevation) || payload.elevation.length !== grid.points.length) {
    throw new Error(payload.error || `Copernicus GLO-30 HTTP ${res.status}`);
  }
  let validCount = 0;
  for (let i = 0; i < grid.points.length; i++) {
    const v = payload.elevation[i];
    if (typeof v === 'number' && Number.isFinite(v)) {
      grid.points[i].z = Math.round(v * 1000) / 1000;
      validCount++;
    }
  }
  if (validCount === 0) {
    throw new Error('Copernicus GLO-30 bu bölge için veri döndürmedi.');
  }
  const { zMin, zMax } = computeZBounds(grid.points);
  grid.zMin = zMin;
  grid.zMax = zMax;
  grid.zSource = 'Copernicus GLO-30 (30m · Float32 · Kübik)';
  return true;
}

async function fetchFromOpenMeteo(
  grid: SurveyGrid,
  onProgress?: (msg: string) => void,
  signal?: AbortSignal
): Promise<boolean> {
  // Sample a regular geographic lattice aligned to GLO-90 spacing (~0.000833 deg ≈ 90 m)
  // with a 2-node margin so bicubic Catmull-Rom eliminates raw integer staircase cliffs.
  const stepDeg = 1 / 1200; // 3 arc-seconds (GLO-90 native spacing)
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of grid.points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }

  const lat0 = Math.floor(minLat / stepDeg) * stepDeg - 2 * stepDeg;
  const lng0 = Math.floor(minLng / stepDeg) * stepDeg - 2 * stepDeg;
  const lat1 = Math.ceil(maxLat / stepDeg) * stepDeg + 2 * stepDeg;
  const lng1 = Math.ceil(maxLng / stepDeg) * stepDeg + 2 * stepDeg;

  const nLat = Math.max(4, Math.min(18, Math.round((lat1 - lat0) / stepDeg) + 1));
  const nLng = Math.max(4, Math.min(18, Math.round((lng1 - lng0) / stepDeg) + 1));
  const dLat = (lat1 - lat0) / (nLat - 1);
  const dLng = (lng1 - lng0) / (nLng - 1);

  const sampleCoords: Array<[number, number]> = [];
  for (let r = 0; r < nLat; r++) {
    const la = lat0 + r * dLat;
    for (let c = 0; c < nLng; c++) {
      sampleCoords.push([la, lng0 + c * dLng]);
    }
  }

  const batchSize = 80;
  const batches: Array<Array<[number, number]>> = [];
  for (let i = 0; i < sampleCoords.length; i += batchSize) {
    batches.push(sampleCoords.slice(i, i + batchSize));
  }

  const elevations: number[] = [];
  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    onProgress?.(`Open-Meteo GLO-90 Kübik (${bIdx + 1}/${batches.length})...`);
    const batch = batches[bIdx];
    const lats = batch.map(([la]) => la.toFixed(6)).join(',');
    const lngs = batch.map(([, lo]) => lo.toFixed(6)).join(',');
    const res = await fetch(
      `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`,
      { signal }
    );
    if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
    const payload = (await res.json()) as { elevation?: Array<number | null> };
    if (!Array.isArray(payload.elevation) || payload.elevation.length !== batch.length) {
      throw new Error('Beklenmeyen Open-Meteo yanıtı.');
    }
    for (const v of payload.elevation) {
      elevations.push(typeof v === 'number' && Number.isFinite(v) ? v : grid.config.centerZ);
    }
  }

  const sampleAt = (r: number, c: number) => {
    const rr = Math.max(0, Math.min(nLat - 1, r));
    const cc = Math.max(0, Math.min(nLng - 1, c));
    return elevations[rr * nLng + cc];
  };

  for (const p of grid.points) {
    const u = (p.lng - lng0) / dLng;
    const v = (p.lat - lat0) / dLat;
    const ic = Math.max(0, Math.min(nLng - 2, Math.floor(u)));
    const ir = Math.max(0, Math.min(nLat - 2, Math.floor(v)));
    const fu = Math.max(0, Math.min(1, u - ic));
    const fv = Math.max(0, Math.min(1, v - ir));
    const z00 = sampleAt(ir, ic);
    const z10 = sampleAt(ir, ic + 1);
    const z01 = sampleAt(ir + 1, ic);
    const z11 = sampleAt(ir + 1, ic + 1);
    const h =
      z00 * (1 - fu) * (1 - fv) +
      z10 * fu * (1 - fv) +
      z01 * (1 - fu) * fv +
      z11 * fu * fv;
    p.z = Math.round(h * 1000) / 1000;
  }

  grid.zSource = `Open-Meteo GLO-90 (Bilinear · ${nLng}×${nLat} kafes)`;
  const { zMin, zMax } = computeZBounds(grid.points);
  grid.zMin = zMin;
  grid.zMax = zMax;
  return true;
}

export interface DemFetchResult {
  ok: boolean;
  message: string;
  updatedGrid: SurveyGrid;
}

export async function fetchDemElevations(
  sourceGrid: SurveyGrid,
  source: DemSourceId = 'eudem25m',
  options: {
    onProgress?: (msg: string) => void;
    signal?: AbortSignal;
  } = {}
): Promise<DemFetchResult> {
  const { onProgress, signal } = options;
  const grid: SurveyGrid = {
    ...sourceGrid,
    points: sourceGrid.points.map((p) => ({ ...p })),
  };

  if (grid.points.length === 0) {
    return { ok: false, message: 'Izgarada nokta yok.', updatedGrid: grid };
  }

  // Primary selected source first
  try {
    if (source === 'eudem25m' || source === 'srtm30m' || source === 'aster30m') {
      await fetchFromProxyOpenTopo(grid, source, onProgress, signal);
      return {
        ok: true,
        message: `${grid.zSource}: ${grid.zMin.toFixed(2)} m – ${grid.zMax.toFixed(2)} m (Δ ${(grid.zMax - grid.zMin).toFixed(2)} m)`,
        updatedGrid: grid,
      };
    }
    if (source === 'glo30') {
      await fetchFromGlo30(grid, onProgress, signal);
      return {
        ok: true,
        message: `${grid.zSource}: ${grid.zMin.toFixed(2)} m – ${grid.zMax.toFixed(2)} m (Δ ${(grid.zMax - grid.zMin).toFixed(2)} m)`,
        updatedGrid: grid,
      };
    }
    if (source === 'terrarium') {
      for (const zoom of [15, 14, 13]) {
        const ok = await fetchFromTerrarium(grid, zoom, onProgress, signal);
        if (ok) {
          return {
            ok: true,
            message: `${grid.zSource}: ${grid.zMin.toFixed(2)} m – ${grid.zMax.toFixed(2)} m (Δ ${(grid.zMax - grid.zMin).toFixed(2)} m)`,
            updatedGrid: grid,
          };
        }
      }
    }
    if (source === 'openmeteo') {
      await fetchFromOpenMeteo(grid, onProgress, signal);
      return {
        ok: true,
        message: `${grid.zSource}: ${grid.zMin.toFixed(2)} m – ${grid.zMax.toFixed(2)} m (Δ ${(grid.zMax - grid.zMin).toFixed(2)} m)`,
        updatedGrid: grid,
      };
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, message: 'Rakım sorgulaması iptal edildi.', updatedGrid: sourceGrid };
    }
    // Try Copernicus GLO-30 COG fallback before Terrarium
    if (source !== 'glo30') {
      try {
        await fetchFromGlo30(grid, onProgress, signal);
        return {
          ok: true,
          message: `Seçili kaynak yanıt vermedi; Copernicus GLO-30 yedeği kullanıldı: ${grid.zMin.toFixed(2)} m – ${grid.zMax.toFixed(2)} m`,
          updatedGrid: grid,
        };
      } catch {
        // Proceed to Terrarium fallback
      }
    }
    // If still failed, try Terrarium fallback
    if (source !== 'terrarium') {
      try {
        for (const zoom of [15, 14, 13]) {
          const ok = await fetchFromTerrarium(grid, zoom, onProgress, signal);
          if (ok) {
            return {
              ok: true,
              message: `Seçili kaynak yanıt vermedi; Terrarium DEM yedeği kullanıldı: ${grid.zMin.toFixed(2)} m – ${grid.zMax.toFixed(2)} m`,
              updatedGrid: grid,
            };
          }
        }
      } catch {
        // Proceed to error message
      }
    }
    const reason = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      message: `DEM verisi alınamadı (${reason}). Başlangıç kotu korundu.`,
      updatedGrid: { ...sourceGrid, zSource: 'Çevrimdışı (Başlangıç Kotu Korundu)' },
    };
  }

  return {
    ok: false,
    message: 'DEM verisi alınamadı. Başlangıç kotu korundu.',
    updatedGrid: { ...sourceGrid, zSource: 'Çevrimdışı (Başlangıç Kotu Korundu)' },
  };
}

export function getGridCenterElevation(grid: SurveyGrid): number {
  if (grid.points.length === 0) return grid.config.centerZ;
  const rMid = Math.floor(grid.rows / 2);
  const cMid = Math.floor(grid.cols / 2);
  return grid.points[rMid * grid.cols + cMid]?.z ?? grid.config.centerZ;
}

export function applyElevationOffset(sourceGrid: SurveyGrid, deltaZ: number): SurveyGrid {
  const points = sourceGrid.points.map((p) => ({
    ...p,
    z: Math.round((p.z + deltaZ) * 1000) / 1000,
  }));
  const { zMin, zMax } = computeZBounds(points);
  const sign = deltaZ >= 0 ? '+' : '';
  const suffix = ` (ΔZ ${sign}${deltaZ.toFixed(2)} m)`;
  const baseSource = sourceGrid.zSource.replace(/\s*\(ΔZ [^)]+\)$/, '');
  return {
    ...sourceGrid,
    points,
    zMin,
    zMax,
    zSource: `${baseSource}${suffix}`,
  };
}

export function calibrateGridToCenterZ(
  sourceGrid: SurveyGrid,
  targetCenterZ: number
): { grid: SurveyGrid; appliedDelta: number } {
  const currentCenterZ = getGridCenterElevation(sourceGrid);
  const delta = targetCenterZ - currentCenterZ;
  return {
    grid: applyElevationOffset(sourceGrid, delta),
    appliedDelta: delta,
  };
}

export interface PointElevationsResult {
  elevations: number[];
  source: string;
}

async function fetchOpenTopoPointsBySource(
  coords: Array<{ lat: number; lon: number }>,
  dataset: 'eudem25m' | 'srtm30m' | 'aster30m',
  onProgress?: (msg: string) => void,
  signal?: AbortSignal
): Promise<PointElevationsResult> {
  const labelMap: Record<typeof dataset, string> = {
    eudem25m: 'EU-DEM 25m',
    srtm30m: 'SRTM 30m',
    aster30m: 'ASTER 30m',
  };

  if (coords.length <= 95) {
    onProgress?.(`${labelMap[dataset]} çekiliyor (${coords.length} nokta)...`);
    const locations = coords
      .map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`)
      .join('|');
    const res = await fetch(
      `/api/dem?dataset=${dataset}&interpolation=cubic&locations=${encodeURIComponent(locations)}`,
      { signal }
    );
    const payload = (await res.json()) as { elevation?: Array<number | null>; error?: string };
    if (!res.ok || !Array.isArray(payload.elevation) || payload.elevation.length !== coords.length) {
      throw new Error(payload.error || `${labelMap[dataset]} HTTP ${res.status}`);
    }
    const valid = payload.elevation.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (valid.length === 0) {
      throw new Error(`${labelMap[dataset]} bu bölge için veri döndürmedi.`);
    }
    const fallbackZ = valid.reduce((a, b) => a + b, 0) / valid.length;
    return {
      elevations: payload.elevation.map((v) =>
        typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1000) / 1000 : fallbackZ
      ),
      source: `${labelMap[dataset]} (Kübik · Doğrudan)`,
    };
  }

  // Fit cleanly into a single fast cubic-interpolated lattice request (9×9 = 81 nodes)
  // to avoid OpenTopoData 100-location and 1 req/s rate limits on dense grids.
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const p of coords) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
  }
  const latSpan = Math.max(1e-6, maxLat - minLat);
  const lonSpan = Math.max(1e-6, maxLon - minLon);
  const nRows = 9;
  const nCols = 9;
  const sampleCoords: Array<{ lat: number; lon: number }> = [];
  for (let r = 0; r < nRows; r++) {
    const la = minLat + (r / (nRows - 1)) * latSpan;
    for (let c = 0; c < nCols; c++) {
      const lo = minLon + (c / (nCols - 1)) * lonSpan;
      sampleCoords.push({ lat: la, lon: lo });
    }
  }

  onProgress?.(`${labelMap[dataset]} (Kübik · ${nCols}×${nRows} kafes) çekiliyor...`);
  const locations = sampleCoords
    .map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`)
    .join('|');
  const res = await fetch(
    `/api/dem?dataset=${dataset}&interpolation=cubic&locations=${encodeURIComponent(locations)}`,
    { signal }
  );
  const payload = (await res.json()) as { elevation?: Array<number | null>; error?: string };
  if (!res.ok || !Array.isArray(payload.elevation) || payload.elevation.length !== sampleCoords.length) {
    throw new Error(payload.error || `${labelMap[dataset]} HTTP ${res.status}`);
  }
  const valid = payload.elevation.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) {
    throw new Error(`${labelMap[dataset]} bu bölge için veri döndürmedi.`);
  }
  const meanZ = valid.reduce((a, b) => a + b, 0) / valid.length;
  const zs = payload.elevation.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : meanZ));

  const elevations = coords.map((p) => {
    const u = ((p.lon - minLon) / lonSpan) * (nCols - 1);
    const v = ((p.lat - minLat) / latSpan) * (nRows - 1);
    const c0 = Math.max(0, Math.min(nCols - 2, Math.floor(u)));
    const r0 = Math.max(0, Math.min(nRows - 2, Math.floor(v)));
    const fu = Math.max(0, Math.min(1, u - c0));
    const fv = Math.max(0, Math.min(1, v - r0));
    const z00 = zs[r0 * nCols + c0];
    const z10 = zs[r0 * nCols + (c0 + 1)];
    const z01 = zs[(r0 + 1) * nCols + c0];
    const z11 = zs[(r0 + 1) * nCols + (c0 + 1)];
    return (
      Math.round(
        (z00 * (1 - fu) * (1 - fv) +
          z10 * fu * (1 - fv) +
          z01 * (1 - fu) * fv +
          z11 * fu * fv) *
          1000
      ) / 1000
    );
  });

  return {
    elevations,
    source: `${labelMap[dataset]} (Kübik · ${nCols}×${nRows})`,
  };
}

async function fetchGlo30Points(
  coords: Array<{ lat: number; lon: number }>,
  onProgress?: (msg: string) => void,
  signal?: AbortSignal
): Promise<PointElevationsResult> {
  const chunkSize = 18000;
  const elevations: number[] = [];
  let validCount = 0;

  for (let i = 0; i < coords.length; i += chunkSize) {
    const chunk = coords.slice(i, i + chunkSize);
    onProgress?.(
      coords.length > chunkSize
        ? `Copernicus GLO-30 çekiliyor (${Math.floor(i / chunkSize) + 1}/${Math.ceil(coords.length / chunkSize)})...`
        : 'Copernicus GLO-30 (30m Float32 COG) çekiliyor...'
    );
    const res = await fetch('/api/dem-glo30', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        points: chunk.map((p) => ({ lat: p.lat, lng: p.lon })),
      }),
      signal,
    });
    const payload = (await res.json()) as { elevation?: Array<number | null>; error?: string };
    if (!res.ok || !Array.isArray(payload.elevation) || payload.elevation.length !== chunk.length) {
      throw new Error(payload.error || `Copernicus GLO-30 HTTP ${res.status}`);
    }
    for (const v of payload.elevation) {
      if (typeof v === 'number' && Number.isFinite(v)) {
        elevations.push(Math.round(v * 1000) / 1000);
        validCount++;
      } else {
        elevations.push(Number.NaN);
      }
    }
  }

  if (validCount === 0) {
    throw new Error('Copernicus GLO-30 bu bölge için veri döndürmedi.');
  }
  const finite = elevations.filter((v) => Number.isFinite(v));
  const fallbackZ = finite.reduce((a, b) => a + b, 0) / finite.length;
  return {
    elevations: elevations.map((v) => (Number.isFinite(v) ? v : fallbackZ)),
    source: 'Copernicus GLO-30 (30m · Float32 · Kübik)',
  };
}

async function fetchTerrariumPoints(
  coords: Array<{ lat: number; lon: number }>,
  z: number,
  onProgress?: (msg: string) => void,
  signal?: AbortSignal
): Promise<PointElevationsResult | null> {
  const required = new Map<string, [number, number]>();
  const maxTile = Math.pow(2, z);

  for (let i = 0; i < coords.length; i++) {
    const p = coords[i];
    const { xf, yf } = latLngToTileFloat(p.lat, p.lon, z);
    const x0 = Math.floor(xf * TILE_SIZE - 0.5);
    const y0 = Math.floor(yf * TILE_SIZE - 0.5);
    for (const dx of [0, 1]) {
      for (const dy of [0, 1]) {
        const tx = Math.floor((x0 + dx) / TILE_SIZE);
        const ty = Math.floor((y0 + dy) / TILE_SIZE);
        const wrappedX = ((tx % maxTile) + maxTile) % maxTile;
        const key = `${z}/${wrappedX}/${ty}`;
        if (!required.has(key)) required.set(key, [wrappedX, ty]);
      }
    }
  }

  if (required.size > 24) return null;

  const tileEntries = Array.from(required.entries());
  const loaded = new Map<string, Float32Array>();
  for (let i = 0; i < tileEntries.length; i++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    const [key, [tx, ty]] = tileEntries[i];
    onProgress?.(`Terrarium DEM z${z} (${i + 1}/${tileEntries.length})...`);
    loaded.set(key, await loadTerrariumTile(z, tx, ty, signal));
  }

  const elevations: number[] = [];
  let validCount = 0;
  for (let i = 0; i < coords.length; i++) {
    const h = bilinearSampleAt(loaded, z, coords[i].lat, coords[i].lon);
    if (h !== null && Number.isFinite(h) && h > -500 && h < 9000) {
      elevations.push(Math.round(h * 1000) / 1000);
      validCount++;
    } else {
      elevations.push(Number.NaN);
    }
  }
  if (validCount === 0) return null;
  const finite = elevations.filter((v) => Number.isFinite(v));
  const fallbackZ = finite.reduce((a, b) => a + b, 0) / finite.length;
  return {
    elevations: elevations.map((v) => (Number.isFinite(v) ? v : fallbackZ)),
    source: `Terrarium DEM z${z}`,
  };
}

async function fetchOpenMeteoPoints(
  coords: Array<{ lat: number; lon: number }>,
  onProgress?: (msg: string) => void,
  signal?: AbortSignal
): Promise<PointElevationsResult> {
  const stepDeg = 1 / 1200; // 3 arc-seconds (GLO-90 native spacing)
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of coords) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLng) minLng = p.lon;
    if (p.lon > maxLng) maxLng = p.lon;
  }

  const lat0 = Math.floor(minLat / stepDeg) * stepDeg - 2 * stepDeg;
  const lng0 = Math.floor(minLng / stepDeg) * stepDeg - 2 * stepDeg;
  const lat1 = Math.ceil(maxLat / stepDeg) * stepDeg + 2 * stepDeg;
  const lng1 = Math.ceil(maxLng / stepDeg) * stepDeg + 2 * stepDeg;

  const nLat = Math.max(4, Math.min(18, Math.round((lat1 - lat0) / stepDeg) + 1));
  const nLng = Math.max(4, Math.min(18, Math.round((lng1 - lng0) / stepDeg) + 1));
  const dLat = (lat1 - lat0) / (nLat - 1);
  const dLng = (lng1 - lng0) / (nLng - 1);

  const sampleCoords: Array<[number, number]> = [];
  for (let r = 0; r < nLat; r++) {
    const la = lat0 + r * dLat;
    for (let c = 0; c < nLng; c++) {
      sampleCoords.push([la, lng0 + c * dLng]);
    }
  }

  const batchSize = 80;
  const batches: Array<Array<[number, number]>> = [];
  for (let i = 0; i < sampleCoords.length; i += batchSize) {
    batches.push(sampleCoords.slice(i, i + batchSize));
  }

  const sampled: Array<number | null> = [];
  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
    onProgress?.(`Open-Meteo GLO-90 (${bIdx + 1}/${batches.length})...`);
    const batch = batches[bIdx];
    const lats = batch.map(([la]) => la.toFixed(6)).join(',');
    const lngs = batch.map(([, lo]) => lo.toFixed(6)).join(',');
    const res = await fetch(
      `https://api.open-meteo.com/v1/elevation?latitude=${lats}&longitude=${lngs}`,
      { signal }
    );
    if (!res.ok) throw new Error(`Open-Meteo HTTP ${res.status}`);
    const payload = (await res.json()) as { elevation?: Array<number | null> };
    if (!Array.isArray(payload.elevation) || payload.elevation.length !== batch.length) {
      throw new Error('Beklenmeyen Open-Meteo yanıtı.');
    }
    sampled.push(...payload.elevation);
  }

  const valid = sampled.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (valid.length === 0) {
    throw new Error('Open-Meteo bu bölge için veri döndürmedi.');
  }
  const meanZ = valid.reduce((a, b) => a + b, 0) / valid.length;
  const zs = sampled.map((v) => (typeof v === 'number' && Number.isFinite(v) ? v : meanZ));

  const sampleAt = (r: number, c: number) =>
    zs[Math.max(0, Math.min(nLat - 1, r)) * nLng + Math.max(0, Math.min(nLng - 1, c))];

  const elevations = coords.map((p) => {
    const u = (p.lon - lng0) / dLng;
    const v = (p.lat - lat0) / dLat;
    const ic = Math.max(0, Math.min(nLng - 2, Math.floor(u)));
    const ir = Math.max(0, Math.min(nLat - 2, Math.floor(v)));
    const fu = Math.max(0, Math.min(1, u - ic));
    const fv = Math.max(0, Math.min(1, v - ir));
    return (
      Math.round(
        (sampleAt(ir, ic) * (1 - fu) * (1 - fv) +
          sampleAt(ir, ic + 1) * fu * (1 - fv) +
          sampleAt(ir + 1, ic) * (1 - fu) * fv +
          sampleAt(ir + 1, ic + 1) * fu * fv) *
          1000
      ) / 1000
    );
  });

  return {
    elevations,
    source: `Open-Meteo GLO-90 (Bilinear · ${nLng}×${nLat} kafes)`,
  };
}

export async function fetchPointElevationsBySource(
  coords: Array<{ lat: number; lon: number }>,
  source: DemSourceId = 'eudem25m',
  options: {
    onProgress?: (msg: string) => void;
    signal?: AbortSignal;
  } = {}
): Promise<PointElevationsResult> {
  const { onProgress, signal } = options;
  if (coords.length === 0) {
    return { elevations: [], source: '' };
  }

  try {
    if (source === 'eudem25m' || source === 'srtm30m' || source === 'aster30m') {
      return await fetchOpenTopoPointsBySource(coords, source, onProgress, signal);
    }
    if (source === 'glo30') {
      return await fetchGlo30Points(coords, onProgress, signal);
    }
    if (source === 'terrarium') {
      for (const zoom of [15, 14, 13]) {
        const res = await fetchTerrariumPoints(coords, zoom, onProgress, signal);
        if (res) return res;
      }
      throw new Error('Terrarium DEM karoları alınamadı.');
    }
    return await fetchOpenMeteoPoints(coords, onProgress, signal);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (source !== 'glo30') {
      try {
        const res = await fetchGlo30Points(coords, onProgress, signal);
        return {
          elevations: res.elevations,
          source: `${res.source} (Yedek)`,
        };
      } catch {
        // Proceed to Terrarium fallback
      }
    }
    if (source !== 'terrarium') {
      try {
        for (const zoom of [15, 14, 13]) {
          const res = await fetchTerrariumPoints(coords, zoom, onProgress, signal);
          if (res) {
            return {
              elevations: res.elevations,
              source: `${res.source} (Yedek)`,
            };
          }
        }
      } catch {
        // Fall through to original error
      }
    }
    throw err;
  }
}

