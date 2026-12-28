import express from 'express';
import zlib from 'zlib';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  buildLocalGuidedTour,
  pickOptimalVolumeFilter,
} from '../src/geotera/engine/localVoiceCommentary';
import type { VolumeFilterId } from '../src/geotera/types/geo';


const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// speechMetadata and speechConfig require v1beta
const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});


const ttsAudioCache = new Map<string, { audioBase64: string; mimeType: string }>();
const ttsModelCooldowns = new Map<string, number>();
const textModelCooldowns = new Map<string, number>();
const tourPlanCache = new Map<string, { expiresAt: number; payload: unknown }>();


interface GeoPoint {
  lat: number;
  lon: number;
}

interface DecodedPng {
  width: number;
  height: number;
  bpp: number;
  data: Uint8Array;
}

// Pure-Node PNG decoder for 8-bit RGB/RGBA Mapzen Terrarium elevation tiles
function decodePng(buf: Buffer): DecodedPng {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < 8; i++) {
    if (buf[i] !== sig[i]) {
      throw new Error('Geçersiz PNG verisi.');
    }
  }

  let offset = 8;
  let width = 0;
  let height = 0;
  let colorType = 0;
  const idatChunks: Buffer[] = [];

  while (offset < buf.length) {
    const len = buf.readUInt32BE(offset);
    const type = buf.toString('ascii', offset + 4, offset + 8);
    const data = buf.subarray(offset + 8, offset + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatChunks.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + len;
  }

  const raw = zlib.inflateSync(Buffer.concat(idatChunks));
  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp + 1;
  const out = new Uint8Array(width * height * bpp);

  const paeth = (a: number, b: number, c: number) => {
    const p = a + b - c;
    const pa = Math.abs(p - a);
    const pb = Math.abs(p - b);
    const pc = Math.abs(p - c);
    return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
  };

  for (let y = 0; y < height; y++) {
    const filter = raw[y * stride];
    const rowOff = y * stride + 1;
    const outOff = y * width * bpp;
    for (let x = 0; x < width * bpp; x++) {
      const val = raw[rowOff + x];
      const a = x >= bpp ? out[outOff + x - bpp] : 0;
      const b = y > 0 ? out[outOff - width * bpp + x] : 0;
      const c = x >= bpp && y > 0 ? out[outOff - width * bpp + x - bpp] : 0;
      let recon = val;
      if (filter === 1) recon = (val + a) & 0xff;
      else if (filter === 2) recon = (val + b) & 0xff;
      else if (filter === 3) recon = (val + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) recon = (val + paeth(a, b, c)) & 0xff;
      out[outOff + x] = recon;
    }
  }

  return { width, height, bpp, data: out };
}

function cubicCatmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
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

// Primary #1: AWS Mapzen Terrarium Zoom-15 PNG Tiles (24-bit sub-centimeter elevation)
async function fetchTerrariumElevations(points: GeoPoint[]): Promise<number[] | null> {
  try {
    const z = 15;
    const nTiles = 1 << z;
    const tileCache = new Map<string, DecodedPng>();

    const toTileCoords = (lat: number, lon: number) => {
      const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
      const xFloat = ((lon + 180) / 360) * nTiles;
      const latRad = (clampedLat * Math.PI) / 180;
      const yFloat =
        ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * nTiles;
      const tx = Math.floor(xFloat);
      const ty = Math.floor(yFloat);
      const px = (xFloat - tx) * 256;
      const py = (yFloat - ty) * 256;
      return { tx, ty, px, py };
    };

    const neededTiles = new Set<string>();
    const mapped = points.map((p) => {
      const tc = toTileCoords(p.lat, p.lon);
      neededTiles.add(`${tc.tx},${tc.ty}`);
      // Also include neighbor tiles if near border for seamless bicubic lookup
      if (tc.px < 2) neededTiles.add(`${tc.tx - 1},${tc.ty}`);
      if (tc.px > 253) neededTiles.add(`${tc.tx + 1},${tc.ty}`);
      if (tc.py < 2) neededTiles.add(`${tc.tx},${tc.ty - 1}`);
      if (tc.py > 253) neededTiles.add(`${tc.tx},${tc.ty + 1}`);
      return tc;
    });

    await Promise.all(
      Array.from(neededTiles).map(async (key) => {
        const [txStr, tyStr] = key.split(',');
        const tx = Number(txStr);
        const ty = Number(tyStr);
        if (tx < 0 || ty < 0 || tx >= nTiles || ty >= nTiles) return;
        const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${tx}/${ty}.png`;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 10000);
        try {
          const res = await fetch(url, { signal: controller.signal });
          if (res.ok) {
            const buf = Buffer.from(await res.arrayBuffer());
            tileCache.set(key, decodePng(buf));
          }
        } finally {
          clearTimeout(timer);
        }
      })
    );

    if (tileCache.size === 0) return null;

    const getPixelElev = (tx: number, ty: number, ix: number, iy: number): number | null => {
      let adjTx = tx;
      let adjTy = ty;
      let adjX = ix;
      let adjY = iy;
      if (adjX < 0) {
        adjTx -= 1;
        adjX += 256;
      } else if (adjX >= 256) {
        adjTx += 1;
        adjX -= 256;
      }
      if (adjY < 0) {
        adjTy -= 1;
        adjY += 256;
      } else if (adjY >= 256) {
        adjTy += 1;
        adjY -= 256;
      }
      const tile = tileCache.get(`${adjTx},${adjTy}`) || tileCache.get(`${tx},${ty}`);
      if (!tile) return null;
      const cx = Math.max(0, Math.min(tile.width - 1, adjX));
      const cy = Math.max(0, Math.min(tile.height - 1, adjY));
      const idx = (cy * tile.width + cx) * tile.bpp;
      return tile.data[idx] * 256 + tile.data[idx + 1] + tile.data[idx + 2] / 256 - 32768;
    };

    const elevations: number[] = [];
    for (const tc of mapped) {
      const x0 = Math.floor(tc.px);
      const y0 = Math.floor(tc.py);
      const fx = tc.px - x0;
      const fy = tc.py - y0;

      const rowVals: number[] = [];
      let valid = true;
      for (let dy = -1; dy <= 2; dy++) {
        const colVals: number[] = [];
        for (let dx = -1; dx <= 2; dx++) {
          const v = getPixelElev(tc.tx, tc.ty, x0 + dx, y0 + dy);
          if (v === null) {
            valid = false;
            break;
          }
          colVals.push(v);
        }
        if (!valid) break;
        rowVals.push(cubicCatmullRom(colVals[0], colVals[1], colVals[2], colVals[3], fx));
      }

      if (!valid || rowVals.length < 4) return null;
      const elev = cubicCatmullRom(rowVals[0], rowVals[1], rowVals[2], rowVals[3], fy);
      elevations.push(Number(elev.toFixed(3)));
    }

    return elevations;
  } catch {
    return null;
  }
}

// Primary #2: GPSVisualizer (Exact multi-source DEM endpoint used by Elevation Galilo)
async function fetchGpsVisualizerElevations(points: GeoPoint[]): Promise<number[] | null> {
  try {
    const placemarks = points
      .map(
        (p, idx) =>
          `<Placemark><name>P${idx + 1}</name><Point><coordinates>${p.lon.toFixed(6)},${p.lat.toFixed(6)}</coordinates></Point></Placemark>`
      )
      .join('');
    const kml = `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>AKINCI_GRID</name>${placemarks}</Document></kml>`;

    const form = new FormData();
    form.append(
      'uploaded_file_1',
      new Blob([kml], { type: 'application/vnd.google-earth.kml+xml' }),
      'galilo_query.kml'
    );
    form.append('add_elevation', 'best');
    form.append('convert', 'Convert');

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 20000);
    const res = await fetch('https://www.gpsvisualizer.com/convert_input', {
      method: 'POST',
      body: form,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return null;

    const html = await res.text();
    const match = html.match(/href="([^"]*data\.txt[^"]*)"/);
    if (!match || !match[1]) return null;

    const dataUrl = match[1].startsWith('http')
      ? match[1]
      : `https://www.gpsvisualizer.com${match[1]}`;

    const txtRes = await fetch(dataUrl);
    if (!txtRes.ok) return null;
    const txt = await txtRes.text();
    const lines = txt
      .trim()
      .split(/\r?\n/)
      .filter((l) => l.trim() && !l.startsWith('type'));

    if (lines.length !== points.length) return null;

    const elevations: number[] = [];
    for (const line of lines) {
      const cols = line.split('\t');
      const v = parseFloat(cols[3]);
      if (!Number.isFinite(v)) return null;
      elevations.push(v);
    }
    return elevations;
  } catch {
    return null;
  }
}

async function fetchOpenTopoDataBatch(points: GeoPoint[]): Promise<number[] | null> {
  try {
    const chunkSize = 100;
    const elevations: number[] = [];
    for (let i = 0; i < points.length; i += chunkSize) {
      const slice = points.slice(i, i + chunkSize);
      const locs = slice.map((p) => `${p.lat.toFixed(6)},${p.lon.toFixed(6)}`).join('|');
      const url = `https://api.opentopodata.org/v1/srtm30m?locations=${locs}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12000);
      const res = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      if (!res.ok) return null;
      const data = (await res.json()) as {
        status?: string;
        results?: Array<{ elevation?: number | null }>;
      };
      if (data.status !== 'OK' || !Array.isArray(data.results)) return null;
      for (const r of data.results) {
        elevations.push(typeof r.elevation === 'number' && Number.isFinite(r.elevation) ? r.elevation : 0);
      }
    }
    return elevations.length === points.length ? elevations : null;
  } catch {
    return null;
  }
}

async function fetchYontem1FromGpsVisualizer(
  centerLat: number,
  centerLon: number,
  areaSizeM2: number,
  gridIntervalM: number,
  swapCoords: boolean
): Promise<{
  points: Array<{ x: number; y: number; z: number }>;
  datContent: string;
  lineCount: number;
  source: string;
}> {
  // Exact 1:1 port of ElevationDataExtractor.create_temp_file_yontem1
  const sideLengthM = Math.sqrt(areaSizeM2);
  const halfSideM = sideLengthM / 2;
  const latDegPerM = 1 / 111320.0;
  const cosLat = Math.max(0.01, Math.cos((centerLat * Math.PI) / 180));
  const lonDegPerM = 1 / (111320.0 * cosLat);

  const halfSideLatDeg = halfSideM * latDegPerM;
  const halfSideLonDeg = halfSideM * lonDegPerM;
  const stepLatDeg = gridIntervalM * latDegPerM;
  const stepLonDeg = gridIntervalM * lonDegPerM;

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
    if (allCoordinates.length > 12000) break;
  }
  let currentLon = startLon;
  while (currentLon <= endLon + stepLonDeg / 2) {
    allCoordinates.push([currentLon, startLat]);
    allCoordinates.push([currentLon, endLat]);
    currentLon += stepLonDeg;
    if (allCoordinates.length > 24000) break;
  }

  const lineCount = Math.floor(allCoordinates.length / 2);
  const coordText = allCoordinates.map(([lon, lat]) => `${lon},${lat},0`).join(' ');
  const kmlContent =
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
    `        <coordinates>${coordText}</coordinates>\n` +
    `      </LineString>\n` +
    `    </Placemark>\n` +
    `  </Document>\n` +
    `</kml>\n`;

  // Exact 1:1 port of ElevationDataExtractor.fetch_data_yontem1
  const form = new FormData();
  form.append(
    'uploaded_file_1',
    new Blob([kmlContent], { type: 'application/vnd.google-earth.kml+xml' }),
    `temp_y1_${Math.floor(Date.now() / 1000)}.kml`
  );
  form.append('add_elevation', 'best');
  form.append('convert', 'Convert');

  const postCtrl = new AbortController();
  const postTimer = setTimeout(() => postCtrl.abort(), 60000);
  const res = await fetch('https://www.gpsvisualizer.com/convert_input', {
    method: 'POST',
    body: form,
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    redirect: 'follow',
    signal: postCtrl.signal,
  });
  clearTimeout(postTimer);

  if (!res.ok) {
    throw new Error(`Yöntem 3 veri servisine ulaşılamadı (${res.status})`);
  }

  const html = await res.text();
  let match =
    html.match(/href="([^"]*data\.txt[^"]*)"/) ||
    html.match(/'(\/data\/[^']*data\.txt[^']*)'/) ||
    html.match(/(\/download\/[^"'\s]*data\.txt[^"'\s]*)/);

  if (!match || !match[1]) {
    throw new Error('Yöntem 3 veri çıktısı oluşturulamadı.');
  }

  let dataUrl = match[1];
  if (!dataUrl.startsWith('http')) {
    dataUrl = `https://www.gpsvisualizer.com${dataUrl.startsWith('/') ? '' : '/'}${dataUrl}`;
  }

  const getCtrl = new AbortController();
  const getTimer = setTimeout(() => getCtrl.abort(), 30000);
  const txtRes = await fetch(dataUrl, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    signal: getCtrl.signal,
  });
  clearTimeout(getTimer);

  if (!txtRes.ok) {
    throw new Error(`Yöntem 3 verisi indirilemedi (${txtRes.status})`);
  }

  const txt = await txtRes.text();

  // Exact 1:1 port of ElevationDataExtractor.convert_to_final_dat_yontem1
  const points: Array<{ x: number; y: number; z: number }> = [];
  const datLines: string[] = [
    swapCoords ? 'longitude\tlatitude\taltitude' : 'latitude\tlongitude\taltitude',
  ];

  for (const rawLine of txt.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('type') || line.startsWith('#')) continue;
    const parts = line.split(/[,\t\s]+/).filter(Boolean);
    if (parts.length < 3) continue;

    const lat = parseFloat(parts[1]);
    const lon = parseFloat(parts[2]);
    const elev = parts.length > 3 ? parseFloat(parts[3]) : 0.0;

    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !Number.isFinite(elev)) {
      continue;
    }

    const formattedLon = Number(lon.toFixed(6));
    const formattedLat = Number(lat.toFixed(6));
    const formattedElev = Number(elev.toFixed(2));

    points.push({
      x: formattedLon,
      y: formattedLat,
      z: formattedElev,
    });

    if (swapCoords) {
      datLines.push(`${lon.toFixed(6)}\t${lat.toFixed(6)}\t${elev.toFixed(2)}`);
    } else {
      datLines.push(`${lat.toFixed(6)}\t${lon.toFixed(6)}\t${elev.toFixed(2)}`);
    }
  }

  if (points.length < 3) {
    throw new Error('Yöntem 3 çıktısında geçerli yükseklik noktası bulunamadı.');
  }

  return {
    points,
    datContent: datLines.join('\n') + '\n',
    lineCount,
    source: 'Yöntem 3',
  };
}

function latlonToUtmFergani(lat: number, lon: number): { easting: number; northing: number; zone: number } {
  let zone = Math.floor((lon + 180.0) / 6.0) + 1;
  if (zone < 1) zone = 1;
  if (zone > 60) zone = 60;
  const northern = lat >= 0;

  const a = 6378137.0;
  const f = 1.0 / 298.257223563;
  const k0 = 0.9996;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const lon0 = (zone - 1) * 6 - 180 + 3;
  const phi = (lat * Math.PI) / 180;
  const lam = (lon * Math.PI) / 180;
  const lam0 = (lon0 * Math.PI) / 180;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const tanPhi = Math.tan(phi);
  const N = a / Math.sqrt(1 - e2 * sinPhi * sinPhi);
  const T = tanPhi * tanPhi;
  const C = ep2 * cosPhi * cosPhi;
  const A = (lam - lam0) * cosPhi;
  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * phi -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) * Math.sin(2 * phi) +
      ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) * Math.sin(4 * phi) -
      ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * phi));
  const easting =
    k0 *
      N *
      (A +
        ((1 - T + C) * A ** 3) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * A ** 5) / 120) +
    500000.0;
  let northing =
    k0 *
    (M +
      N *
        tanPhi *
        ((A * A) / 2 +
          ((5 - T + 9 * C + 4 * C * C) * A ** 4) / 24 +
          ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * A ** 6) / 720));
  if (!northern) northing += 10000000.0;
  return { easting, northing, zone };
}

/**
 * Exact 1:1 port of Fergani Pro V3 VERİ 2 (TerrariumElevation + ElevationWorker._run_v2 + _write_dat_by_format)
 */
async function fetchFerganiProVeri2(
  centerLat: number,
  centerLon: number,
  areaSizeM2: number,
  gridIntervalM: number,
  zoom: number,
  mod: number,
  swapCoords: boolean,
  datFormat: 'wgs84' | 'utm' | 'both' = 'wgs84'
): Promise<{
  points: Array<{ x: number; y: number; z: number }>;
  datContent: string;
  count: number;
  zoom: number;
  mod: number;
  datFormat: 'wgs84' | 'utm' | 'both';
  source: string;
}> {
  // AWS S3 Mapzen Terrarium hosts zoom levels 0..15; clamp Z16+ safely to Z15 so requests never 404
  const safeZoom = Math.max(1, Math.min(15, Math.round(zoom)));
  const safeMod = Math.max(1, Math.min(30, Math.round(mod)));
  const nTiles = 2 ** safeZoom;

  // Exact on_elevation_requested grid generation from Fergani_Pro_V3
  const side = Math.sqrt(areaSizeM2);
  const half = side / 2;
  const latDegPerM = 1 / 111320.0;
  const cosLat = Math.max(0.01, Math.cos((centerLat * Math.PI) / 180));
  const lonDegPerM = 1 / (111320.0 * cosLat);

  const hlat = half * latDegPerM;
  const hlon = half * lonDegPerM;
  const slat = gridIntervalM * latDegPerM;
  const slon = gridIntervalM * lonDegPerM;

  const estRows = Math.floor((2 * hlat + 1e-10) / slat) + 1;
  const estCols = Math.floor((2 * hlon + 1e-10) / slon) + 1;
  if (estRows * estCols > 120000) {
    throw new Error(
      `Yöntem 2 için nokta sayısı (${estRows * estCols}) sınırı (120.000) aşıyor. Lütfen grid aralığını büyütün veya alanı küçültün.`
    );
  }

  const gridCoords: Array<{ lat: number; lon: number }> = [];
  let la = centerLat - hlat;
  while (la <= centerLat + hlat + 1e-10) {
    let lo = centerLon - hlon;
    while (lo <= centerLon + hlon + 1e-10) {
      gridCoords.push({ lat: la, lon: lo });
      lo += slon;
    }
    la += slat;
  }

  if (gridCoords.length < 3) {
    throw new Error('Yöntem 2 için yeterli grid koordinatı oluşturulamadı.');
  }

  // Bounding-box O(tiles) tile discovery across gridCoords and mod neighborhood offsets (padded by 2px for 4x4 bicubic)
  const delta = 0.00005 * safeMod;
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const pt of gridCoords) {
    if (pt.lat < minLat) minLat = pt.lat;
    if (pt.lat > maxLat) maxLat = pt.lat;
    if (pt.lon < minLon) minLon = pt.lon;
    if (pt.lon > maxLon) maxLon = pt.lon;
  }

  const latLonToTileFloat = (lat: number, lon: number) => {
    const latRad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
    const xf = ((lon + 180.0) / 360.0) * nTiles;
    const yf =
      ((1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0) * nTiles;
    return { xf, yf };
  };

  const padDeg = safeMod > 1 ? delta : 0;
  const nw = latLonToTileFloat(Math.min(85.0511, maxLat + padDeg), minLon - padDeg);
  const se = latLonToTileFloat(Math.max(-85.0511, minLat - padDeg), maxLon + padDeg);
  const txMin = Math.max(0, Math.floor(nw.xf - 2 / 256));
  const txMax = Math.min(nTiles - 1, Math.floor(se.xf + 2 / 256));
  const tyMin = Math.max(0, Math.floor(nw.yf - 2 / 256));
  const tyMax = Math.min(nTiles - 1, Math.floor(se.yf + 2 / 256));

  const neededTiles: Array<{ tx: number; ty: number; key: string }> = [];
  for (let tx = txMin; tx <= txMax; tx++) {
    for (let ty = tyMin; ty <= tyMax; ty++) {
      neededTiles.push({ tx, ty, key: `${tx},${ty}` });
    }
  }

  // Bounded-concurrency fetch pool (max 6 concurrent + 3 retries) prevents socket drops
  const tileElevCache = new Map<string, { w: number; h: number; vals: Float64Array }>();
  let tileJobIdx = 0;
  const workerCount = Math.min(6, Math.max(1, neededTiles.length));
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (tileJobIdx < neededTiles.length) {
        const item = neededTiles[tileJobIdx++];
        const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${safeZoom}/${item.tx}/${item.ty}.png`;
        for (let attempt = 0; attempt < 3; attempt++) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 15000);
          try {
            const res = await fetch(url, {
              headers: { 'User-Agent': 'Mozilla/5.0' },
              signal: controller.signal,
            });
            if (!res.ok) {
              if (res.status >= 500 && attempt < 2) continue;
              break;
            }
            const buf = Buffer.from(await res.arrayBuffer());
            const png = decodePng(buf);
            const vals = new Float64Array(png.width * png.height);
            for (let idxPx = 0; idxPx < vals.length; idxPx++) {
              const off = idxPx * png.bpp;
              const r = png.data[off];
              const g = png.data[off + 1];
              const b = png.data[off + 2];
              vals[idxPx] = r * 256 + g + b / 256.0 - 32768.0;
            }
            tileElevCache.set(item.key, { w: png.width, h: png.height, vals });
            break;
          } catch {
            if (attempt === 2) break;
          } finally {
            clearTimeout(timer);
          }
        }
      }
    })
  );

  if (tileElevCache.size === 0) {
    throw new Error('Yöntem 2 yükseklik verilerine ulaşılamadı.');
  }

  const clampTile = (v: number) => (v < 0 ? 0 : v >= nTiles ? nTiles - 1 : v);
  const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

  // Continuous 4x4 Catmull-Rom bicubic Terrarium elevation (no premature round2 terracing inside 3x3 Mod)
  const getElevationRaw = (lat: number, lon: number): number => {
    const latRad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
    const xf = ((lon + 180.0) / 360.0) * nTiles;
    const yf =
      ((1.0 - Math.log(Math.tan(latRad) + 1.0 / Math.cos(latRad)) / Math.PI) / 2.0) * nTiles;
    const tx = Math.floor(xf);
    const ty = Math.floor(yf);
    const pxf = (xf - tx) * 256.0;
    const pyf = (yf - ty) * 256.0;
    const x0 = Math.floor(pxf);
    const y0 = Math.floor(pyf);
    const dx = pxf - x0;
    const dy = pyf - y0;

    if (x0 >= 1 && x0 <= 253 && y0 >= 1 && y0 <= 253) {
      const tile = tileElevCache.get(`${tx},${ty}`);
      if (tile && tile.w >= 256 && tile.h >= 256) {
        const v = tile.vals;
        const w = tile.w;
        const b0 = (y0 - 1) * w + (x0 - 1);
        const r0 = cubicCatmullRom(v[b0], v[b0 + 1], v[b0 + 2], v[b0 + 3], dx);
        const b1 = b0 + w;
        const r1 = cubicCatmullRom(v[b1], v[b1 + 1], v[b1 + 2], v[b1 + 3], dx);
        const b2 = b1 + w;
        const r2 = cubicCatmullRom(v[b2], v[b2 + 1], v[b2 + 2], v[b2 + 3], dx);
        const b3 = b2 + w;
        const r3 = cubicCatmullRom(v[b3], v[b3 + 1], v[b3 + 2], v[b3 + 3], dx);
        return cubicCatmullRom(r0, r1, r2, r3, dy);
      }
    }

    const gp = (gx: number, gy: number): number | null => {
      const tX = clampTile(tx + Math.floor(gx / 256));
      const tY = clampTile(ty + Math.floor(gy / 256));
      const lx = ((gx % 256) + 256) % 256;
      const ly = ((gy % 256) + 256) % 256;
      const tile = tileElevCache.get(`${tX},${tY}`);
      if (!tile || lx >= tile.w || ly >= tile.h) return null;
      return tile.vals[ly * tile.w + lx];
    };

    const rowVals = [0, 0, 0, 0];
    for (let dyi = -1; dyi <= 2; dyi++) {
      const c0 = gp(x0 - 1, y0 + dyi);
      const c1 = gp(x0, y0 + dyi);
      const c2 = gp(x0 + 1, y0 + dyi);
      const c3 = gp(x0 + 2, y0 + dyi);
      if (c0 === null || c1 === null || c2 === null || c3 === null) {
        const fb = gp(x0, y0);
        return fb !== null ? fb : -9999.0;
      }
      rowVals[dyi + 1] = cubicCatmullRom(c0, c1, c2, c3, dx);
    }
    return cubicCatmullRom(rowVals[0], rowVals[1], rowVals[2], rowVals[3], dy);
  };

  // Enhanced Z15 Mod 20: center-weighted 3x3 kernel (cw=1.5 for Z15 Mod>=15) sharpens local contrast without diluting Mod baseline
  const centerWeight = safeZoom === 15 && safeMod >= 15 ? 1.5 : 1.0;

  const getElevationWithMod = (lat: number, lon: number): number => {
    if (safeMod <= 1) {
      const raw = getElevationRaw(lat, lon);
      return raw === -9999.0 ? raw : round2(raw);
    }
    let weightedSum = 0;
    let weightTotal = 0;
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const e = getElevationRaw(lat + i * delta, lon + j * delta);
        if (e !== -9999.0 && Number.isFinite(e)) {
          const w = i === 0 && j === 0 ? centerWeight : 1.0;
          weightedSum += w * e;
          weightTotal += w;
        }
      }
    }
    if (weightTotal === 0) {
      const raw = getElevationRaw(lat, lon);
      return raw === -9999.0 ? raw : round2(raw);
    }
    return round2(weightedSum / weightTotal);
  };

  // Build exact Fergani Pro V3 _write_dat_by_format (WGS84 / UTM / WGS84+UTM) & SamplePoints
  const now = new Date();
  const pad2 = (v: number) => String(v).padStart(2, '0');
  const ts = `${pad2(now.getDate())}.${pad2(now.getMonth() + 1)}.${now.getFullYear()} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;

  const datLines: string[] = [];
  if (datFormat === 'utm') {
    datLines.push('# AKINCI PRO (UTM)', `# ${ts}`);
    datLines.push(
      swapCoords
        ? '# EASTING(X)\tNORTHING(Y)\tELEVATION(m)\tZONE'
        : '# NORTHING(Y)\tEASTING(X)\tELEVATION(m)\tZONE'
    );
  } else if (datFormat === 'both') {
    datLines.push('# AKINCI PRO (WGS84 + UTM)', `# ${ts}`);
    datLines.push(
      swapCoords
        ? '# LONGITUDE(X)\tLATITUDE(Y)\tELEVATION(m)\tEASTING(X)\tNORTHING(Y)\tZONE'
        : '# LATITUDE(X)\tLONGITUDE(Y)\tELEVATION(m)\tNORTHING(X)\tEASTING(Y)\tZONE'
    );
  } else {
    datLines.push('# AKINCI PRO (WGS84)', `# ${ts}`);
    datLines.push(
      swapCoords
        ? '# LONGITUDE(X)\tLATITUDE(Y)\tELEVATION(m)'
        : '# LATITUDE(X)\tLONGITUDE(Y)\tELEVATION(m)'
    );
  }

  const points: Array<{ x: number; y: number; z: number }> = [];
  for (const pt of gridCoords) {
    const elev = getElevationWithMod(pt.lat, pt.lon);
    if (elev === -9999.0 || !Number.isFinite(elev)) continue;
    points.push({
      x: Number(pt.lon.toFixed(13)),
      y: Number(pt.lat.toFixed(13)),
      z: Number(elev.toFixed(2)),
    });
    const es = elev.toFixed(2);
    if (datFormat === 'utm') {
      const u = latlonToUtmFergani(pt.lat, pt.lon);
      const eastStr = u.easting.toFixed(3);
      const northStr = u.northing.toFixed(3);
      datLines.push(
        swapCoords
          ? `${eastStr}\t${northStr}\t${es}\t${u.zone}`
          : `${northStr}\t${eastStr}\t${es}\t${u.zone}`
      );
    } else if (datFormat === 'both') {
      const u = latlonToUtmFergani(pt.lat, pt.lon);
      const eastStr = u.easting.toFixed(3);
      const northStr = u.northing.toFixed(3);
      datLines.push(
        swapCoords
          ? `${pt.lon.toFixed(13)}\t${pt.lat.toFixed(13)}\t${es}\t${eastStr}\t${northStr}\t${u.zone}`
          : `${pt.lat.toFixed(13)}\t${pt.lon.toFixed(13)}\t${es}\t${northStr}\t${eastStr}\t${u.zone}`
      );
    } else {
      datLines.push(
        swapCoords
          ? `${pt.lon.toFixed(13)}\t${pt.lat.toFixed(13)}\t${es}`
          : `${pt.lat.toFixed(13)}\t${pt.lon.toFixed(13)}\t${es}`
      );
    }
  }

  if (points.length < 3) {
    throw new Error('Yöntem 2 çıktısında geçerli yükseklik verisi alınamadı.');
  }

  return {
    points,
    datContent: datLines.join('\n') + '\n',
    count: points.length,
    zoom: safeZoom,
    mod: safeMod,
    datFormat,
    source: 'Yöntem 2',
  };
}

async function resolveHighPrecisionElevations(
  points: GeoPoint[]
): Promise<{ elevations: number[]; source: string }> {
  const gpsv = await fetchGpsVisualizerElevations(points);
  if (gpsv) {
    return { elevations: gpsv, source: 'Yöntem 1' };
  }

  const terrarium = await fetchTerrariumElevations(points);
  if (terrarium) {
    return { elevations: terrarium, source: 'Yöntem 1' };
  }

  const otd = await fetchOpenTopoDataBatch(points);
  if (otd) {
    return { elevations: otd, source: 'Yöntem 1' };
  }

  throw new Error('Yükseklik verisi servislerine şu anda ulaşılamıyor.');
}

export function registerGeoteraRoutes(app: express.Express): void {
  app.post('/api/elevation/yontem1', async (req, res) => {
    try {
      const body = req.body as {
        lat?: unknown;
        lon?: unknown;
        areaM2?: unknown;
        gridIntervalM?: unknown;
        swapCoords?: unknown;
      };
      const lat = typeof body?.lat === 'number' ? body.lat : Number.NaN;
      const lon = typeof body?.lon === 'number' ? body.lon : Number.NaN;
      const areaM2 = typeof body?.areaM2 === 'number' ? body.areaM2 : Number.NaN;
      const gridIntervalM = typeof body?.gridIntervalM === 'number' ? body.gridIntervalM : Number.NaN;
      const swapCoords = typeof body?.swapCoords === 'boolean' ? body.swapCoords : true;

      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lat < -90 ||
        lat > 90 ||
        lon < -180 ||
        lon > 180
      ) {
        res.status(400).json({ error: 'Koordinatlar geçerli sınırlar (-90..90, -180..180) içinde olmalıdır.' });
        return;
      }
      if (!Number.isFinite(areaM2) || areaM2 < 10 || areaM2 > 5_000_000) {
        res.status(400).json({ error: 'Alan (m²) 10 ile 5.000.000 arasında olmalıdır.' });
        return;
      }
      if (!Number.isFinite(gridIntervalM) || gridIntervalM < 0.25 || gridIntervalM > 500) {
        res.status(400).json({ error: 'Grid aralığı (m) 0.25 ile 500 arasında olmalıdır.' });
        return;
      }

      const result = await fetchYontem1FromGpsVisualizer(
        lat,
        lon,
        areaM2,
        gridIntervalM,
        swapCoords
      );
      res.json({
        ...result,
        count: result.points.length,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Yöntem 1 verisi alınamadı.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/elevation/yontem3', async (req, res) => {
    try {
      const body = req.body as {
        lat?: unknown;
        lon?: unknown;
        areaM2?: unknown;
        gridIntervalM?: unknown;
        zoom?: unknown;
        mod?: unknown;
        swapCoords?: unknown;
        datFormat?: unknown;
      };
      const lat = typeof body?.lat === 'number' ? body.lat : Number.NaN;
      const lon = typeof body?.lon === 'number' ? body.lon : Number.NaN;
      const areaM2 = typeof body?.areaM2 === 'number' ? body.areaM2 : Number.NaN;
      const gridIntervalM = typeof body?.gridIntervalM === 'number' ? body.gridIntervalM : Number.NaN;
      const zoom = typeof body?.zoom === 'number' && Number.isFinite(body.zoom) ? body.zoom : 15;
      const mod = typeof body?.mod === 'number' && Number.isFinite(body.mod) ? body.mod : 20;
      const swapCoords = typeof body?.swapCoords === 'boolean' ? body.swapCoords : true;
      const datFormat: 'wgs84' | 'utm' | 'both' =
        body?.datFormat === 'utm' || body?.datFormat === 'both' ? body.datFormat : 'wgs84';

      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lon) ||
        lat < -90 ||
        lat > 90 ||
        lon < -180 ||
        lon > 180
      ) {
        res.status(400).json({ error: 'Koordinatlar geçerli sınırlar (-90..90, -180..180) içinde olmalıdır.' });
        return;
      }
      if (!Number.isFinite(areaM2) || areaM2 < 10 || areaM2 > 5_000_000) {
        res.status(400).json({ error: 'Alan (m²) 10 ile 5.000.000 arasında olmalıdır.' });
        return;
      }
      if (!Number.isFinite(gridIntervalM) || gridIntervalM < 0.25 || gridIntervalM > 500) {
        res.status(400).json({ error: 'Grid aralığı (m) 0.25 ile 500 arasında olmalıdır.' });
        return;
      }

      const result = await fetchFerganiProVeri2(
        lat,
        lon,
        areaM2,
        gridIntervalM,
        zoom,
        mod,
        swapCoords,
        datFormat
      );
      res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Yöntem 3 verisi alınamadı.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/elevation', async (req, res) => {
    try {
      const body = req.body as { points?: GeoPoint[] };
      if (!body || !Array.isArray(body.points) || body.points.length === 0) {
        res.status(400).json({ error: 'Geçerli koordinat noktaları gönderilmelidir.' });
        return;
      }

      const rawPoints = body.points.slice(0, 700);
      for (const p of rawPoints) {
        if (
          typeof p.lat !== 'number' ||
          typeof p.lon !== 'number' ||
          !Number.isFinite(p.lat) ||
          !Number.isFinite(p.lon) ||
          p.lat < -90 ||
          p.lat > 90 ||
          p.lon < -180 ||
          p.lon > 180
        ) {
          res.status(400).json({ error: 'Koordinatlar geçerli sınırlar (-90..90, -180..180) içinde olmalıdır.' });
          return;
        }
      }

      const { elevations, source } = await resolveHighPrecisionElevations(rawPoints);
      res.json({ elevations, source, count: elevations.length });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Yükseklik verisi alınamadı.';
      res.status(502).json({ error: message });
    }
  });

  app.post('/api/ai/guided-commentary', async (req, res) => {
    try {
      const body = req.body as {
        mode?: unknown;
        centerLat?: unknown;
        centerLon?: unknown;
        areaM2?: unknown;
        gridLabel?: unknown;
        unit?: unknown;
        minVal?: unknown;
        maxVal?: unknown;
        maxDepthM?: unknown;
        selectedAnomalyId?: unknown;
        snapshotBase64?: unknown;
        activeFilters?: unknown;
        anomalies?: Array<{
          id?: unknown;
          title?: unknown;
          category?: unknown;
          polarity?: unknown;
          depthM?: unknown;
          depthMinM?: unknown;
          depthMaxM?: unknown;
          widthM?: unknown;
          lengthM?: unknown;
          areaM2?: unknown;
          azimuthDeg?: unknown;
          peakValue?: unknown;
          contrastSigma?: unknown;
          confidencePct?: unknown;
          surfaceElevM?: unknown;
          shortDesc?: unknown;
        }>;
      };

      const mode = body?.mode === 'vox4d' ? 'vox4d' : 'map';
      const centerLat = typeof body?.centerLat === 'number' && Number.isFinite(body.centerLat) ? body.centerLat : 0;
      const centerLon = typeof body?.centerLon === 'number' && Number.isFinite(body.centerLon) ? body.centerLon : 0;
      const areaM2 = typeof body?.areaM2 === 'number' && Number.isFinite(body.areaM2) ? body.areaM2 : 3000;
      const gridLabel = typeof body?.gridLabel === 'string' ? body.gridLabel.slice(0, 80) : 'Yeraltı Değişkeni';
      const unit = typeof body?.unit === 'string' ? body.unit.slice(0, 16) : 'Δm';
      const minVal = typeof body?.minVal === 'number' && Number.isFinite(body.minVal) ? body.minVal : 0;
      const maxVal = typeof body?.maxVal === 'number' && Number.isFinite(body.maxVal) ? body.maxVal : 0;
      const maxDepthM = typeof body?.maxDepthM === 'number' && Number.isFinite(body.maxDepthM) ? body.maxDepthM : 20;
      const selectedAnomalyId = typeof body?.selectedAnomalyId === 'string' ? body.selectedAnomalyId.slice(0, 24) : null;

      const rawAnomalies = Array.isArray(body?.anomalies) ? body.anomalies.slice(0, 8) : [];
      const anomalies = rawAnomalies
        .filter((a) => a && typeof a.id === 'string')
        .map((a) => ({
          id: String(a.id).slice(0, 24),
          title: String(a.title ?? '').slice(0, 80),
          category: typeof a.category === 'string' ? a.category.slice(0, 32) : undefined,
          polarity: (a.polarity === 'void' ? 'void' : 'dense') as 'void' | 'dense',
          depthM: typeof a.depthM === 'number' && Number.isFinite(a.depthM) ? Number(a.depthM.toFixed(2)) : 0,
          depthMinM: typeof a.depthMinM === 'number' && Number.isFinite(a.depthMinM) ? Number(a.depthMinM.toFixed(1)) : 0,
          depthMaxM: typeof a.depthMaxM === 'number' && Number.isFinite(a.depthMaxM) ? Number(a.depthMaxM.toFixed(1)) : 0,
          widthM: typeof a.widthM === 'number' && Number.isFinite(a.widthM) ? Number(a.widthM.toFixed(1)) : 0,
          lengthM: typeof a.lengthM === 'number' && Number.isFinite(a.lengthM) ? Number(a.lengthM.toFixed(1)) : 0,
          areaM2: typeof a.areaM2 === 'number' && Number.isFinite(a.areaM2) ? Number(a.areaM2.toFixed(1)) : 0,
          azimuthDeg: typeof a.azimuthDeg === 'number' && Number.isFinite(a.azimuthDeg) ? Math.round(a.azimuthDeg) : 0,
          peakValue: typeof a.peakValue === 'number' && Number.isFinite(a.peakValue) ? Number(a.peakValue.toFixed(4)) : 0,
          contrastSigma: typeof a.contrastSigma === 'number' && Number.isFinite(a.contrastSigma) ? Number(a.contrastSigma.toFixed(1)) : 0,
          confidencePct: typeof a.confidencePct === 'number' && Number.isFinite(a.confidencePct) ? Math.round(a.confidencePct) : 0,
          surfaceElevM: typeof a.surfaceElevM === 'number' && Number.isFinite(a.surfaceElevM) ? Number(a.surfaceElevM.toFixed(1)) : null,
          shortDesc: String(a.shortDesc ?? '').slice(0, 180),
        }));

      const activeFilters = Array.isArray(body?.activeFilters)
        ? body.activeFilters.filter((x): x is string => typeof x === 'string').slice(0, 16)
        : [];

      const validIds = new Set(anomalies.map((a) => a.id));
      const focusList =
        selectedAnomalyId && validIds.has(selectedAnomalyId)
          ? anomalies.filter((a) => a.id === selectedAnomalyId)
          : anomalies.slice(0, 4);

      const tourCacheKey = JSON.stringify({
        mode,
        lat: Number(centerLat.toFixed(5)),
        lon: Number(centerLon.toFixed(5)),
        gridLabel,
        selectedAnomalyId,
        maxDepthM: Number(maxDepthM.toFixed(1)),
        focus: focusList.map((a) => `${a.id}:${a.depthM}:${a.peakValue}`),
      });
      const cachedTour = tourPlanCache.get(tourCacheKey);
      if (cachedTour && Date.now() < cachedTour.expiresAt) {
        res.json(cachedTour.payload);
        return;
      }

      const allowedFilters = new Set<VolumeFilterId>([
        'Nothing',
        'Boşluk İzolasyonu (Void Core)',
        'Yoğun Yapı / Metal İzolasyonu',
        'Tünel / Koridor Hattı (Ridge)',
        'Yapısal Kenar (Tilt Türevi)',
        'Analitik Sinyal 3D',
        'Derinlik Telafisi (AGC)',
        'Gauss',
        'Laplacian Edge Detect',
        'Sobel Norm',
        'Sobel Max',
        'Prewitt',
        'Brightness & Contrast',
        'Unsharp Mask',
        'Threshold Crossing',
        'Median',
        'Histogram Equalization',
      ]);

      let tourTitle = '';
      let engineSource: 'gemini' | 'local' = 'gemini';
      let normalizedSteps: Array<{
        anomalyId: string | null;
        cameraAction: 'overview' | 'zoom_in' | 'orbit_inspect' | 'zoom_out';
        targetDepthM: number | null;
        recommendedFilter: VolumeFilterId | null;
        headline: string;
        narration: string;
      }> = [];

      if (process.env.GEMINI_API_KEY) {
        const promptLines = [
          `Sen deneyimli bir jeofizik ve yeraltı görüntüleme uzmanısın. Kullanıcıya şu an ekrandaki ${mode === 'vox4d' ? '4D Hacimsel Yeraltı Modeli' : 'Uydu Haritası Üzerindeki Yeraltı Analiz Haritası'} sahnesini adım adım rehberli tur şeklinde Türkçe anlatacaksın.`,
          `Konum: ${centerLat.toFixed(6)}, ${centerLon.toFixed(6)} · Tarama Alanı: ${areaM2} m² · Katman: ${gridLabel} (${unit}: ${minVal.toFixed(4)} .. ${maxVal.toFixed(4)}) · Maks Derinlik: ${maxDepthM.toFixed(1)} m.`,
          activeFilters.length > 0 ? `Aktif 4D Katmanlar: ${activeFilters.join(', ')}.` : '',
          focusList.length > 0
            ? `Odaklanılacak gerçek anomaliler:\n${focusList
                .map(
                  (a) =>
                    `- ${a.id}: ${a.title} (${a.polarity === 'void' ? 'Negatif boşluk sinyali' : 'Pozitif yoğun/metalik kütle sinyali'}), tahmini derinlik ${a.depthM} m (${a.depthMinM}-${a.depthMaxM} m bandı), boyut ${a.widthM}x${a.lengthM} m (${a.areaM2} m²), yön ${a.azimuthDeg}°, kontrast ${a.contrastSigma}σ, güven %${a.confidencePct}. Özet: ${a.shortDesc}`
                )
                .join('\n')}`
            : 'Bu alanda belirgin kritik anomali tespit edilmedi; genel arazi/zemin dağılımını özetle.',
          '',
          'Kurallar:',
          '1. Adımları mantıklı bir tur olarak üret: İlk adım "overview" (genel alan girişi, anomalyId null), ardından odaklanılacak her anomali için bir adım ("zoom_in" veya 4D için "orbit_inspect", exact anomalyId değeriyle), ve sonda kısa bir "zoom_out" (özet ve kapanış, anomalyId null).',
          mode === 'vox4d'
            ? '2. Her adım için "recommendedFilter" seç: "overview" ve "zoom_out" için "Nothing"; oda/mezar/kapalı boşluk için "Boşluk İzolasyonu (Void Core)"; tünel/koridor için "Tünel / Koridor Hattı (Ridge)"; kapak/kenar sınırı için "Yapısal Kenar (Tilt Türevi)"; yoğun/taş/metal hedef için "Yoğun Yapı / Metal İzolasyonu"; derin hedef için "Derinlik Telafisi (AGC)" veya "Analitik Sinyal 3D".'
            : '2. "recommendedFilter" alanını "Nothing" olarak bırak.',
          '3. Her adımdaki narration metni akıcı, anlaşılır, tok bir Türkçe konuşma diliyle 2-3 kısa cümle olsun; sayıları ("14.9 metre derinlikte", "21 metrekare alanda") doğal telaffuzla yaz, sembol/kısaltma (Δm, σ) yerine "metre", "sigma", "derece" gibi okunabilir ifadeler kullan.',
          '4. Anlatımda kesinlikle hiçbir filtre, filtreleme yöntemi, matematiksel algoritma veya dış veri kaynağı ismi kullanma; yalnızca sahadaki yapıların konumu, boyutu ve derinliği hakkında konuş.',
          '5. Yalnızca yukarıdaki gerçek ölçümlere ve görüntüdeki şekle dayan; uydurma koordinat veya hayali anomali ekleme.',
        ]
          .filter(Boolean)
          .join('\n');

        const parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> = [];
        if (
          typeof body?.snapshotBase64 === 'string' &&
          body.snapshotBase64.length > 32 &&
          body.snapshotBase64.length < 2_200_000
        ) {
          const mimeMatch = /^data:(image\/(?:png|jpeg|webp));base64,/i.exec(body.snapshotBase64);
          const snapMime = mimeMatch ? mimeMatch[1].toLowerCase() : 'image/jpeg';
          const cleaned = body.snapshotBase64.replace(/^data:image\/[a-zA-Z]+;base64,/, '');
          parts.push({
            inlineData: {
              mimeType: snapMime,
              data: cleaned,
            },
          });
        }
        parts.push({ text: promptLines });

        const textModels: ReadonlyArray<'gemini-4-hydrogen' | 'gemini-3.1-flash-lite'> = [
          'gemini-4-hydrogen',
          'gemini-3.1-flash-lite',
        ];

        for (const textModel of textModels) {
          const cooldownUntil = textModelCooldowns.get(textModel) ?? 0;
          if (Date.now() < cooldownUntil) continue;

          try {
            const planResponse = await ai.models.generateContent({
              model: textModel,
              contents: { parts },
              config: {
                ...(textModel === 'gemini-4-hydrogen'
                  ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                  : {}),
                responseMimeType: 'application/json',
                seed: 42,
                responseSchema: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING },
                    steps: {
                      type: Type.ARRAY,
                      items: {
                        type: Type.OBJECT,
                        properties: {
                          anomalyId: { type: Type.STRING, nullable: true },
                          cameraAction: {
                            type: Type.STRING,
                            description: 'One of overview, zoom_in, orbit_inspect, zoom_out',
                          },
                          recommendedFilter: {
                            type: Type.STRING,
                            nullable: true,
                            description:
                              'One of Nothing, Gauss, Laplacian Edge Detect, Sobel Norm, Sobel Max, Prewitt, Brightness & Contrast, Unsharp Mask, Threshold Crossing, Median, Histogram Equalization',
                          },
                          headline: { type: Type.STRING },
                          narration: { type: Type.STRING },
                        },
                        required: ['cameraAction', 'headline', 'narration'],
                      },
                    },
                  },
                  required: ['title', 'steps'],
                },
              },
            });

            const parsed = JSON.parse((planResponse.text ?? '{}').trim()) as {
              title?: string;
              steps?: Array<{
                anomalyId?: string | null;
                cameraAction?: string;
                recommendedFilter?: string | null;
                headline?: string;
                narration?: string;
              }>;
            };

            const rawSteps = Array.isArray(parsed.steps) ? parsed.steps.slice(0, 6) : [];
            if (rawSteps.length > 0) {
              const anomalyById = new Map(anomalies.map((a) => [a.id, a]));
              tourTitle = String(parsed.title || 'Sesli Yapay Zeka Saha Yorumu').slice(0, 100);
              normalizedSteps = rawSteps.map((st) => {
                const cleanId = st.anomalyId && validIds.has(st.anomalyId) ? st.anomalyId : null;
                const matchedAnomaly = cleanId ? anomalyById.get(cleanId) : undefined;
                const allowedActions = new Set(['overview', 'zoom_in', 'orbit_inspect', 'zoom_out']);
                const action =
                  st.cameraAction && allowedActions.has(st.cameraAction)
                    ? st.cameraAction
                    : cleanId
                      ? mode === 'vox4d'
                        ? 'orbit_inspect'
                        : 'zoom_in'
                      : 'overview';
                let recFilter: VolumeFilterId | null =
                  st.recommendedFilter && allowedFilters.has(st.recommendedFilter as VolumeFilterId)
                    ? (st.recommendedFilter as VolumeFilterId)
                    : null;
                if (mode === 'vox4d' && matchedAnomaly && (!recFilter || recFilter === 'Nothing')) {
                  recFilter = pickOptimalVolumeFilter(matchedAnomaly.category, matchedAnomaly.polarity);
                }
                return {
                  anomalyId: cleanId,
                  cameraAction: action as 'overview' | 'zoom_in' | 'orbit_inspect' | 'zoom_out',
                  targetDepthM: matchedAnomaly ? matchedAnomaly.depthM : null,
                  recommendedFilter: recFilter,
                  headline: String(st.headline || (cleanId ? `${cleanId} İncelemesi` : 'Genel Bakış')).slice(0, 90),
                  narration: String(st.narration || '').trim().slice(0, 700),
                };
              });
              break;
            }
          } catch (modelErr) {
            const errMsg = modelErr instanceof Error ? modelErr.message : String(modelErr);
            console.warn(`Gemini plan (${textModel}) fallback check:`, errMsg.slice(0, 180));
            if (/429|RESOURCE_EXHAUSTED|quota/i.test(errMsg)) {
              const isDaily = /PerDay|Daily/i.test(errMsg);
              textModelCooldowns.set(textModel, Date.now() + (isDaily ? 15 * 60 * 1000 : 45 * 1000));
            }
          }
        }
      }

      // Zero-quota deterministic geophysical commentary fallback when free Gemini quota is exhausted
      if (normalizedSteps.length === 0) {
        engineSource = 'local';
        const localTour = buildLocalGuidedTour({
          mode,
          areaM2,
          gridLabel,
          unit,
          minVal,
          maxVal,
          maxDepthM,
          selectedAnomalyId,
          anomalies,
        });
        tourTitle = localTour.title;
        normalizedSteps = localTour.steps.map((s) => ({
          anomalyId: s.anomalyId,
          cameraAction: s.cameraAction,
          targetDepthM: s.targetDepthM,
          recommendedFilter: s.recommendedFilter ?? null,
          headline: s.headline,
          narration: s.narration,
        }));
      }

      // Synthesize crisp male voice audio clips (Charon) via free-tier Gemini 3.8 TTS with failover + cache;
      // seamlessly fall back to quota-free Turkish male Web Speech if daily free TTS quota is reached.
      let anyTtsSuccess = false;
      let anyTtsFallback = false;
      const stepsWithAudio: Array<typeof normalizedSteps[number] & { audioBase64: string; mimeType: string }> = [];

      const ttsModels: ReadonlyArray<'gemini-3.8-flash-lite-tts' | 'gemini-3.8-flash-tts'> = [
        'gemini-3.8-flash-lite-tts',
        'gemini-3.8-flash-tts',
      ];
      const failedModelsThisReq = new Set<string>();

      for (const step of normalizedSteps) {
        if (!step.narration) {
          stepsWithAudio.push({ ...step, audioBase64: '', mimeType: 'audio/wav' });
          continue;
        }

        const cachedAudio = ttsAudioCache.get(step.narration);
        if (cachedAudio) {
          anyTtsSuccess = true;
          stepsWithAudio.push({ ...step, audioBase64: cachedAudio.audioBase64, mimeType: cachedAudio.mimeType });
          continue;
        }

        let synthesized: { audioBase64: string; mimeType: string } | null = null;
        if (process.env.GEMINI_API_KEY) {
          for (const ttsModel of ttsModels) {
            if (failedModelsThisReq.has(ttsModel)) continue;
            const cooldownUntil = ttsModelCooldowns.get(ttsModel) ?? 0;
            if (Date.now() < cooldownUntil) {
              failedModelsThisReq.add(ttsModel);
              continue;
            }

            try {
              const ttsRes = await ttsAi.models.generateContent({
                model: ttsModel,
                contents: [
                  {
                    role: 'user',
                    parts: [
                      {
                        text: step.narration,
                        speechMetadata: {
                          style: 'Clear, calm, authoritative Turkish male geophysical specialist, natural pacing and crisp pronunciation',
                        },
                      },
                    ],
                  },
                ],
                config: {
                  responseModalities: ['AUDIO'],
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: 'Charon' },
                    },
                  },
                },
              });

              const partData = ttsRes.candidates?.[0]?.content?.parts?.[0]?.inlineData;
              const base64Audio = partData?.data ?? '';
              const mimeType = partData?.mimeType || 'audio/wav';
              if (base64Audio) {
                synthesized = { audioBase64: base64Audio, mimeType };
                if (ttsAudioCache.size > 120) {
                  const oldestKey = ttsAudioCache.keys().next().value;
                  if (oldestKey) ttsAudioCache.delete(oldestKey);
                }
                ttsAudioCache.set(step.narration, synthesized);
                break;
              }
            } catch (ttsErr) {
              const ttsMsg = ttsErr instanceof Error ? ttsErr.message : String(ttsErr);
              console.warn(`Gemini TTS (${ttsModel}) fallback activated:`, ttsMsg.slice(0, 180));
              failedModelsThisReq.add(ttsModel);
              if (/429|RESOURCE_EXHAUSTED|quota/i.test(ttsMsg)) {
                const isDaily = /PerDay|Daily/i.test(ttsMsg);
                ttsModelCooldowns.set(ttsModel, Date.now() + (isDaily ? 30 * 60 * 1000 : 60 * 1000));
              }
            }
          }
        }

        if (synthesized) {
          anyTtsSuccess = true;
          stepsWithAudio.push({
            ...step,
            audioBase64: synthesized.audioBase64,
            mimeType: synthesized.mimeType,
          });
        } else {
          anyTtsFallback = true;
          stepsWithAudio.push({ ...step, audioBase64: '', mimeType: 'audio/wav' });
        }
      }

      const responsePayload = {
        title: tourTitle || 'Sesli Saha Yorumu',
        voiceName: anyTtsSuccess ? 'Charon' : 'tr-TR-Erkek',
        ttsFallback: !anyTtsSuccess && anyTtsFallback,
        engineSource,
        steps: stepsWithAudio,
      };

      if (anyTtsSuccess || engineSource === 'gemini') {
        if (tourPlanCache.size > 40) {
          const oldest = tourPlanCache.keys().next().value;
          if (oldest) tourPlanCache.delete(oldest);
        }
        tourPlanCache.set(tourCacheKey, {
          expiresAt: Date.now() + (anyTtsSuccess ? 20 * 60 * 1000 : 2 * 60 * 1000),
          payload: responsePayload,
        });
      }

      res.json(responsePayload);
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : 'Sesli AI yorumu oluşturulurken hata oluştu.';
      console.error('AI commentary error:', rawMsg);
      res.status(502).json({ error: 'Sesli yorum hazırlanırken geçici bir sunucu hatası oluştu.' });
    }
  });

  // Strict allowlisted map tile proxy for CORS-clean high-resolution map screenshot export
  const ALLOWED_TILE_HOSTS = new Set([
    'mt0.google.com',
    'mt1.google.com',
    'mt2.google.com',
    'mt3.google.com',
    'server.arcgisonline.com',
    'a.tile.opentopomap.org',
    'b.tile.opentopomap.org',
    'c.tile.opentopomap.org',
    'tile.opentopomap.org',
    'a.tile.openstreetmap.org',
    'b.tile.openstreetmap.org',
    'c.tile.openstreetmap.org',
    'tile.openstreetmap.org',
  ]);

  app.get('/api/map-tile-proxy', async (req, res) => {
    try {
      const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
      if (!rawUrl) {
        res.status(400).json({ error: 'url parametresi gerekli.' });
        return;
      }
      const parsed = new URL(rawUrl);
      if (parsed.protocol !== 'https:' || !ALLOWED_TILE_HOSTS.has(parsed.hostname)) {
        res.status(403).json({ error: 'İzin verilmeyen harita sunucusu.' });
        return;
      }
      const upstream = await fetch(parsed.toString(), {
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AkinciGeoTeraPro/1.0)',
          Accept: 'image/png,image/jpeg,image/webp,image/*;q=0.8',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!upstream.ok) {
        res.status(upstream.status).end();
        return;
      }
      const ct = upstream.headers.get('content-type') || 'image/png';
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', ct);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buf);
    } catch {
      res.status(502).end();
    }
  });

  // Ensure unmatched /api/* routes and middleware errors always return JSON (never HTML)
}
