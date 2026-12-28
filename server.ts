import 'dotenv/config';
import express from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { registerGeoteraRoutes } from './server/geoteraRoutes.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const ALLOWED_DATASETS = new Set(['eudem25m', 'srtm30m', 'aster30m', 'mapzen']);
const ALLOWED_INTERPOLATIONS = new Set(['nearest', 'bilinear', 'cubic']);

// Simple in-process rate limiter queue so OpenTopoData free tier (1 req/sec) never returns 429
let lastUpstreamCallMs = 0;
let queueChain: Promise<void> = Promise.resolve();

function scheduleUpstreamSlot(): Promise<void> {
  const next = queueChain.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, 1120 - (now - lastUpstreamCallMs));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastUpstreamCallMs = Date.now();
  });
  queueChain = next.catch(() => {});
  return next;
}

function isValidLocationsParam(raw: string): boolean {
  if (!raw || raw.length > 6000) return false;
  const parts = raw.split('|');
  if (parts.length === 0 || parts.length > 100) return false;
  for (const part of parts) {
    const coords = part.split(',');
    if (coords.length !== 2) return false;
    const lat = Number(coords[0]);
    const lng = Number(coords[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  }
  return true;
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT || 3000);
  app.use(express.json({ limit: '4mb' }));
  registerGeoteraRoutes(app);

  // Server-side DEM elevation proxy (bypasses browser CORS for EU-DEM 25m / SRTM 30m / ASTER 30m)
  app.get('/api/dem', async (req, res) => {
    const dataset = String(req.query.dataset || 'eudem25m').trim();
    const locations = String(req.query.locations || '').trim();
    const interpolation = String(req.query.interpolation || 'cubic').trim();

    if (!ALLOWED_DATASETS.has(dataset)) {
      res.status(400).json({ error: 'Desteklenmeyen DEM veri seti.' });
      return;
    }
    if (!ALLOWED_INTERPOLATIONS.has(interpolation)) {
      res.status(400).json({ error: 'Desteklenmeyen enterpolasyon yöntemi.' });
      return;
    }
    if (!isValidLocationsParam(locations)) {
      res.status(400).json({ error: 'Geçersiz koordinat listesi.' });
      return;
    }

    try {
      await scheduleUpstreamSlot();
      const upstreamUrl = `https://api.opentopodata.org/v1/${dataset}?locations=${locations}&interpolation=${interpolation}`;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 15000);

      try {
        const upstreamRes = await fetch(upstreamUrl, {
          signal: controller.signal,
          headers: { 'User-Agent': 'AkinciJeodezi/1.0' },
        });
        const text = await upstreamRes.text();

        if (!upstreamRes.ok) {
          res.status(upstreamRes.status).json({
            error: `DEM sunucusu hata döndürdü (HTTP ${upstreamRes.status}).`,
          });
          return;
        }

        const payload = JSON.parse(text) as {
          status?: string;
          results?: Array<{ elevation: number | null; dataset?: string }>;
          error?: string;
        };

        if (payload.status !== 'OK' || !Array.isArray(payload.results)) {
          res.status(502).json({
            error: payload.error || 'Beklenmeyen DEM yanıtı.',
          });
          return;
        }

        const elevations = payload.results.map((r) =>
          typeof r.elevation === 'number' && Number.isFinite(r.elevation) ? r.elevation : null
        );

        res.json({
          dataset,
          interpolation,
          elevation: elevations,
        });
      } finally {
        clearTimeout(timeoutId);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bilinmeyen sunucu hatası';
      res.status(502).json({ error: `DEM verisi alınamadı: ${msg}` });
    }
  });

  // Server-side Copernicus DEM GLO-30 (30 m, float32 Cloud-Optimized GeoTIFF) reader
  // Reads only the exact byte-range window needed and applies bicubic Catmull-Rom interpolation.
  const glo30ImageCache = new Map<
    string,
    Promise<{
      img: Awaited<ReturnType<Awaited<ReturnType<typeof import('geotiff').fromUrl>>['getImage']>>;
      bbox: number[];
      rx: number;
      ry: number;
      width: number;
      height: number;
      pixelCenterOffset: number;
    }>
  >();

  function formatGlo30TileName(latFloor: number, lngFloor: number): string {
    const ns = latFloor >= 0 ? 'N' : 'S';
    const ew = lngFloor >= 0 ? 'E' : 'W';
    const latStr = String(Math.abs(latFloor)).padStart(2, '0');
    const lngStr = String(Math.abs(lngFloor)).padStart(3, '0');
    return `Copernicus_DSM_COG_10_${ns}${latStr}_00_${ew}${lngStr}_00_DEM`;
  }

  function catmullRom(p0: number, p1: number, p2: number, p3: number, t: number): number {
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

  app.post('/api/dem-glo30', async (req, res) => {
    const body = req.body as { points?: Array<{ lat?: unknown; lng?: unknown }> };
    if (!Array.isArray(body?.points) || body.points.length === 0 || body.points.length > 25000) {
      res.status(400).json({ error: 'Geçersiz nokta listesi (1..25000 nokta).' });
      return;
    }

    const pts: Array<{ lat: number; lng: number }> = [];
    for (const p of body.points) {
      const lat = typeof p?.lat === 'number' ? p.lat : Number.NaN;
      const lng = typeof p?.lng === 'number' ? p.lng : Number.NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -85 || lat > 85 || lng < -180 || lng > 180) {
        res.status(400).json({ error: 'Koordinat sınır dışı.' });
        return;
      }
      pts.push({ lat, lng });
    }

    try {
      const { fromUrl } = await import('geotiff');
      const groups = new Map<string, { latFloor: number; lngFloor: number; indices: number[] }>();
      for (let i = 0; i < pts.length; i++) {
        const latFloor = Math.floor(pts[i].lat);
        const lngFloor = Math.floor(pts[i].lng);
        const key = `${latFloor}_${lngFloor}`;
        let g = groups.get(key);
        if (!g) {
          g = { latFloor, lngFloor, indices: [] };
          groups.set(key, g);
        }
        g.indices.push(i);
      }

      if (groups.size > 4) {
        res.status(400).json({ error: 'Izgara çok fazla 1° karo kapsıyor (maks. 4).' });
        return;
      }

      const elevations = new Array<number | null>(pts.length).fill(null);

      for (const [key, group] of groups.entries()) {
        let entryPromise = glo30ImageCache.get(key);
        if (!entryPromise) {
          const tileName = formatGlo30TileName(group.latFloor, group.lngFloor);
          const url = `https://copernicus-dem-30m.s3.eu-central-1.amazonaws.com/${tileName}/${tileName}.tif`;
          entryPromise = (async () => {
            const tiff = await fromUrl(url);
            const img = await tiff.getImage();
            const bbox = img.getBoundingBox();
            const [rx, ry] = img.getResolution();
            const geoKeys = img.getGeoKeys() as { GTRasterTypeGeoKey?: number } | null;
            // GeoTIFF spec: GTRasterTypeGeoKey === 2 means RasterPixelIsPoint (tiepoint IS pixel center -> offset 0).
            // GTRasterTypeGeoKey === 1 means RasterPixelIsArea (tiepoint IS pixel corner -> offset -0.5).
            const pixelCenterOffset = geoKeys?.GTRasterTypeGeoKey === 2 ? 0 : -0.5;
            return {
              img,
              bbox,
              rx,
              ry,
              width: img.getWidth(),
              height: img.getHeight(),
              pixelCenterOffset,
            };
          })();
          if (glo30ImageCache.size > 16) {
            const oldest = glo30ImageCache.keys().next().value;
            if (oldest) glo30ImageCache.delete(oldest);
          }
          glo30ImageCache.set(key, entryPromise);
        }

        let meta;
        try {
          meta = await entryPromise;
        } catch (err) {
          glo30ImageCache.delete(key);
          throw err;
        }

        let minPx = Infinity;
        let maxPx = -Infinity;
        let minPy = Infinity;
        let maxPy = -Infinity;

        for (const idx of group.indices) {
          const p = pts[idx];
          const px = (p.lng - meta.bbox[0]) / meta.rx + meta.pixelCenterOffset;
          const py = (p.lat - meta.bbox[3]) / meta.ry + meta.pixelCenterOffset;
          if (px < minPx) minPx = px;
          if (px > maxPx) maxPx = px;
          if (py < minPy) minPy = py;
          if (py > maxPy) maxPy = py;
        }

        const winX0 = Math.max(0, Math.floor(minPx) - 2);
        const winY0 = Math.max(0, Math.floor(minPy) - 2);
        const winX1 = Math.min(meta.width, Math.ceil(maxPx) + 3);
        const winY1 = Math.min(meta.height, Math.ceil(maxPy) + 3);
        const winW = winX1 - winX0;
        const winH = winY1 - winY0;
        if (winW <= 0 || winH <= 0 || winW * winH > 400_000) {
          continue;
        }

        const rasters = await meta.img.readRasters({ window: [winX0, winY0, winX1, winY1] });
        const band = rasters[0] as Float32Array | Float64Array | Int16Array | Uint16Array;

        const readClamped = (gx: number, gy: number): number => {
          const cx = Math.max(0, Math.min(winW - 1, gx - winX0));
          const cy = Math.max(0, Math.min(winH - 1, gy - winY0));
          const val = band[cy * winW + cx];
          return typeof val === 'number' && Number.isFinite(val) ? val : 0;
        };

        for (const idx of group.indices) {
          const p = pts[idx];
          const px = (p.lng - meta.bbox[0]) / meta.rx + meta.pixelCenterOffset;
          const py = (p.lat - meta.bbox[3]) / meta.ry + meta.pixelCenterOffset;
          const ix = Math.floor(px);
          const iy = Math.floor(py);
          const fx = px - ix;
          const fy = py - iy;

          const rowVals = [0, 0, 0, 0];
          let localMin = Infinity;
          let localMax = -Infinity;
          for (let j = -1; j <= 2; j++) {
            const p0 = readClamped(ix - 1, iy + j);
            const p1 = readClamped(ix, iy + j);
            const p2 = readClamped(ix + 1, iy + j);
            const p3 = readClamped(ix + 2, iy + j);
            if (j === 0 || j === 1) {
              localMin = Math.min(localMin, p1, p2);
              localMax = Math.max(localMax, p1, p2);
            }
            rowVals[j + 1] = catmullRom(p0, p1, p2, p3, fx);
          }
          const rawH = catmullRom(rowVals[0], rowVals[1], rowVals[2], rowVals[3], fy);
          // Clamp Catmull-Rom to the surrounding 2x2 cell range to avoid ringing overshoot on cliffs
          const h = Math.max(localMin, Math.min(localMax, rawH));
          if (Number.isFinite(h) && h > -500 && h < 9000) {
            elevations[idx] = Math.round(h * 1000) / 1000;
          }
        }
      }

      const valid = elevations.filter((v): v is number => v !== null).length;
      if (valid === 0) {
        res.status(404).json({ error: 'Bu koordinat için GLO-30 COG verisi bulunamadı.' });
        return;
      }

      res.json({
        dataset: 'copernicus-glo30-cog',
        interpolation: 'bicubic-catmull-rom',
        elevation: elevations,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Bilinmeyen sunucu hatası';
      res.status(502).json({ error: `Copernicus GLO-30 verisi alınamadı: ${msg}` });
    }
  });

  // Server-side site intelligence proxy: real Open-Meteo soil moisture/temp,
  // ISRIC SoilGrids v2.0 (250 m), and BGS WMM-2025 geomagnetic field.
  app.get('/api/site-intel', async (req, res) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    const rawAlt = req.query.alt !== undefined ? Number(req.query.alt) : 0;
    const altitudeM = Number.isFinite(rawAlt) ? Math.max(-500, Math.min(10000, rawAlt)) : 0;

    if (!Number.isFinite(lat) || lat < -85 || lat > 85) {
      res.status(400).json({ error: 'Geçersiz enlem değeri.' });
      return;
    }
    if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Geçersiz boylam değeri.' });
      return;
    }

    const latFixed = lat.toFixed(6);
    const lngFixed = lng.toFixed(6);
    const altKm = (altitudeM / 1000).toFixed(4);
    const todayIso = new Date().toISOString().slice(0, 10);

    const omParams = new URLSearchParams({
      latitude: latFixed,
      longitude: lngFixed,
      current: [
        'temperature_2m',
        'relative_humidity_2m',
        'precipitation',
        'surface_pressure',
        'soil_temperature_0cm',
        'soil_temperature_6cm',
        'soil_temperature_18cm',
        'soil_temperature_54cm',
        'soil_moisture_0_to_1cm',
        'soil_moisture_1_to_3cm',
        'soil_moisture_3_to_9cm',
        'soil_moisture_9_to_27cm',
        'soil_moisture_27_to_81cm',
      ].join(','),
      daily: 'precipitation_sum,et0_fao_evapotranspiration',
      past_days: '3',
      forecast_days: '1',
      timezone: 'UTC',
    });

    const sgParams = new URLSearchParams({
      lon: lngFixed,
      lat: latFixed,
      value: 'mean',
    });
    for (const prop of ['clay', 'sand', 'silt', 'bdod', 'phh2o', 'soc', 'wv0033', 'wv1500']) {
      sgParams.append('property', prop);
    }
    for (const depth of ['0-5cm', '5-15cm', '15-30cm', '30-60cm', '60-100cm']) {
      sgParams.append('depth', depth);
    }

    const bgsParams = new URLSearchParams({
      latitude: latFixed,
      longitude: lngFixed,
      altitude: altKm,
      date: todayIso,
      format: 'json',
    });

    const fetchJsonWithTimeout = async (url: string, timeoutMs: number) => {
      const r = await fetch(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { 'User-Agent': 'AkinciJeodezi/1.0' },
      });
      if (!r.ok) {
        throw new Error(`HTTP ${r.status}`);
      }
      return r.json();
    };

    const [omResult, sgResult, bgsResult] = await Promise.allSettled([
      fetchJsonWithTimeout(`https://api.open-meteo.com/v1/forecast?${omParams.toString()}`, 8000),
      fetchJsonWithTimeout(`https://rest.isric.org/soilgrids/v2.0/properties/query?${sgParams.toString()}`, 12000),
      fetchJsonWithTimeout(`https://geomag.bgs.ac.uk/web_service/GMModels/wmm/2025?${bgsParams.toString()}`, 8000),
    ]);

    const errors: Record<string, string> = {};

    let openMeteo: unknown = null;
    if (omResult.status === 'fulfilled') {
      const d = omResult.value as {
        latitude?: number;
        longitude?: number;
        elevation?: number;
        current?: Record<string, number | string | null>;
        daily?: {
          time?: string[];
          precipitation_sum?: Array<number | null>;
          et0_fao_evapotranspiration?: Array<number | null>;
        };
      };
      openMeteo = {
        gridLat: d.latitude ?? null,
        gridLng: d.longitude ?? null,
        modelElevationM: d.elevation ?? null,
        current: d.current ?? null,
        daily: d.daily ?? null,
      };
    } else {
      errors.openMeteo = omResult.reason instanceof Error ? omResult.reason.message : 'Hata';
    }

    let soilGrids: unknown = null;
    if (sgResult.status === 'fulfilled') {
      const d = sgResult.value as {
        properties?: {
          layers?: Array<{
            name: string;
            unit_measure?: { d_factor?: number; target_units?: string };
            depths?: Array<{ label: string; values?: { mean?: number | null } }>;
          }>;
        };
      };
      const layers = d.properties?.layers ?? [];
      const depthLabels = ['0-5cm', '5-15cm', '15-30cm', '30-60cm', '60-100cm'];
      const mapLayer = (name: string) => {
        const found = layers.find((l) => l.name === name);
        if (!found) return null;
        const factor = found.unit_measure?.d_factor ?? 1;
        const byDepth: Record<string, number | null> = {};
        for (const label of depthLabels) {
          const dItem = found.depths?.find((x) => x.label === label);
          const rawVal = dItem?.values?.mean;
          byDepth[label] =
            typeof rawVal === 'number' && Number.isFinite(rawVal)
              ? Number((rawVal / factor).toFixed(3))
              : null;
        }
        return byDepth;
      };

      const clay = mapLayer('clay');
      const sand = mapLayer('sand');
      const silt = mapLayer('silt');
      const bdod = mapLayer('bdod');
      const phh2o = mapLayer('phh2o');
      const soc = mapLayer('soc');
      const wv0033 = mapLayer('wv0033');
      const wv1500 = mapLayer('wv1500');

      const depths = depthLabels.map((label) => ({
        label,
        clayPct: clay?.[label] ?? null,
        sandPct: sand?.[label] ?? null,
        siltPct: silt?.[label] ?? null,
        bulkDensityGcm3: bdod?.[label] ?? null,
        ph: phh2o?.[label] ?? null,
        organicCarbonGkg: soc?.[label] ?? null,
        fieldCapacityPct: wv0033?.[label] ?? null,
        wiltingPointPct: wv1500?.[label] ?? null,
      }));

      const hasAnyValue = depths.some(
        (row) =>
          row.clayPct !== null ||
          row.sandPct !== null ||
          row.siltPct !== null ||
          row.bulkDensityGcm3 !== null ||
          row.ph !== null
      );

      soilGrids = { hasAnyValue, depths };
    } else {
      errors.soilGrids = sgResult.reason instanceof Error ? sgResult.reason.message : 'Hata';
    }

    let geomagnetic: unknown = null;
    if (bgsResult.status === 'fulfilled') {
      const d = bgsResult.value as {
        'geomagnetic-field-model-result'?: {
          model?: string;
          'model-revision'?: string;
          date?: { value?: string };
          'field-value'?: Record<string, { value?: number; units?: string }>;
        };
      };
      const fv = d['geomagnetic-field-model-result']?.['field-value'];
      if (fv) {
        geomagnetic = {
          model: 'WMM-2025',
          date: d['geomagnetic-field-model-result']?.date?.value ?? todayIso,
          totalIntensityNt: fv['total-intensity']?.value ?? null,
          horizontalIntensityNt: fv['horizontal-intensity']?.value ?? null,
          northIntensityNt: fv['north-intensity']?.value ?? null,
          eastIntensityNt: fv['east-intensity']?.value ?? null,
          verticalIntensityNt: fv['vertical-intensity']?.value ?? null,
          declinationDeg: fv['declination']?.value ?? null,
          inclinationDeg: fv['inclination']?.value ?? null,
        };
      }
    } else {
      errors.geomagnetic = bgsResult.reason instanceof Error ? bgsResult.reason.message : 'Hata';
    }

    res.json({
      fetchedAt: new Date().toISOString(),
      lat,
      lng,
      altitudeM,
      openMeteo,
      soilGrids,
      geomagnetic,
      errors,
    });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
  });
}

startServer().catch((err) => {
  console.error('Server failed to start:', err);
  process.exit(1);
});
