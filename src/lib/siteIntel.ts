import type { SurveyGrid } from './geodesy';
import type { TerrainDerivatives } from './terrainDerivatives';

export interface OpenMeteoSiteData {
  gridLat: number | null;
  gridLng: number | null;
  modelElevationM: number | null;
  current: {
    time?: string;
    temperature_2m?: number | null;
    relative_humidity_2m?: number | null;
    precipitation?: number | null;
    surface_pressure?: number | null;
    soil_temperature_0cm?: number | null;
    soil_temperature_6cm?: number | null;
    soil_temperature_18cm?: number | null;
    soil_temperature_54cm?: number | null;
    soil_moisture_0_to_1cm?: number | null;
    soil_moisture_1_to_3cm?: number | null;
    soil_moisture_3_to_9cm?: number | null;
    soil_moisture_9_to_27cm?: number | null;
    soil_moisture_27_to_81cm?: number | null;
  } | null;
  daily: {
    time?: string[];
    precipitation_sum?: Array<number | null>;
    et0_fao_evapotranspiration?: Array<number | null>;
  } | null;
}

export interface SoilGridsDepthRow {
  label: string;
  clayPct: number | null;
  sandPct: number | null;
  siltPct: number | null;
  bulkDensityGcm3: number | null;
  ph: number | null;
  organicCarbonGkg: number | null;
  fieldCapacityPct: number | null;
  wiltingPointPct: number | null;
}

export interface SoilGridsSiteData {
  hasAnyValue: boolean;
  depths: SoilGridsDepthRow[];
}

export interface GeomagneticSiteData {
  model: string;
  date: string;
  totalIntensityNt: number | null;
  horizontalIntensityNt: number | null;
  northIntensityNt: number | null;
  eastIntensityNt: number | null;
  verticalIntensityNt: number | null;
  declinationDeg: number | null;
  inclinationDeg: number | null;
}

export interface SiteIntelResponse {
  fetchedAt: string;
  lat: number;
  lng: number;
  altitudeM: number;
  openMeteo: OpenMeteoSiteData | null;
  soilGrids: SoilGridsSiteData | null;
  geomagnetic: GeomagneticSiteData | null;
  errors: Record<string, string>;
}

export async function fetchSiteIntel(
  lat: number,
  lng: number,
  altitudeM: number,
  signal?: AbortSignal
): Promise<SiteIntelResponse> {
  const params = new URLSearchParams({
    lat: lat.toFixed(6),
    lng: lng.toFixed(6),
    alt: (Number.isFinite(altitudeM) ? altitudeM : 0).toFixed(1),
  });
  const res = await fetch(`/api/site-intel?${params.toString()}`, { signal });
  if (!res.ok) {
    const errBody = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(errBody.error || `Sunucu hatası (HTTP ${res.status})`);
  }
  return (await res.json()) as SiteIntelResponse;
}

/**
 * Classifies soil texture using the standard USDA soil texture triangle.
 */
export function classifyUsdaTexture(
  clay: number | null,
  sand: number | null,
  silt: number | null
): string {
  if (clay === null || sand === null || silt === null) return '—';
  const total = clay + sand + silt;
  if (total <= 0) return '—';
  const c = (clay / total) * 100;
  const s = (sand / total) * 100;
  const si = (silt / total) * 100;

  if (si + 1.5 * c < 15) return 'Kum';
  if (si + 2 * c < 30) return 'Tınlı Kum';
  if (c >= 40 && si >= 40) return 'Siltli Kil';
  if (c >= 40 && s <= 45) return 'Kil';
  if (c >= 35 && s > 45) return 'Kumlu Kil';
  if (c >= 27 && c < 40 && s <= 20) return 'Siltli Killi Tın';
  if (c >= 27 && c < 40 && s > 20 && s <= 45) return 'Killi Tın';
  if (c >= 20 && c < 35 && s > 45 && si < 28) return 'Kumlu Killi Tın';
  if ((si >= 50 && c >= 12 && c < 27) || (si >= 50 && si < 80 && c < 12)) return 'Siltli Tın';
  if (si >= 80 && c < 12) return 'Silt';
  if (c >= 7 && c < 27 && si >= 28 && si < 50 && s <= 52) return 'Tın';
  return 'Kumlu Tın';
}

/**
 * Interprets soil bulk density (kg/dm³ = g/cm³) as relative compaction / softness.
 */
export function describeBulkDensity(bdod: number | null): string {
  if (bdod === null) return '—';
  if (bdod < 1.15) return 'Çok gevşek / yumuşak';
  if (bdod < 1.32) return 'Gevşek – orta';
  if (bdod < 1.48) return 'Orta sıkılıkta';
  if (bdod < 1.62) return 'Sıkı / sert';
  return 'Çok sıkı / yoğun';
}

export function generateSiteIntelReportTxt(
  grid: SurveyGrid,
  derivatives: TerrainDerivatives,
  intel: SiteIntelResponse | null
): string {
  const lines: string[] = [
    '======================================================================',
    '  AKINCI JEODEZİ — SAHA ÇEVRE, TOPRAK, MANYETİK VE TÜREV RAPORU',
    '======================================================================',
    `Proje / Görev     : ${grid.config.name}`,
    `Merkez (WGS-84)   : ${grid.config.centerLat.toFixed(6)}° K, ${grid.config.centerLng.toFixed(6)}° D`,
    `Boyut / Matris    : ${grid.widthM.toFixed(2)} m × ${grid.heightM.toFixed(2)} m (${grid.cols}×${grid.rows}, ${grid.points.length} nokta)`,
    `Kot Kaynağı (DEM) : ${grid.zSource}`,
    `Azimut (UTM)      : ${grid.config.azimuthDeg.toFixed(3)}°`,
    '',
    '1. TOPOGRAFİK TÜREVLER (Nokta bazlı, gerçek DEM üzerinden hesaplandı)',
    '----------------------------------------------------------------------',
    `Z Aralığı         : ${grid.zMin.toFixed(3)} – ${grid.zMax.toFixed(3)} m (ΔZ = ${(grid.zMax - grid.zMin).toFixed(3)} m)`,
    `Kalıntı Kot (Res) : ${derivatives.residualMin.toFixed(3)} – ${derivatives.residualMax.toFixed(3)} m (Std: ${derivatives.residualStd.toFixed(3)} m)`,
    `Genel Eğim (Trend): ${derivatives.trendSlopeDeg.toFixed(2)}° (Bakı: ${derivatives.trendAspectDeg.toFixed(1)}°)`,
    `Noktasal Eğim     : Ort. ${derivatives.slopeMean.toFixed(2)}° | Maks. ${derivatives.slopeMax.toFixed(2)}°`,
    `Eğrilik (Laplace) : ${derivatives.curvatureMin.toFixed(5)} – ${derivatives.curvatureMax.toFixed(5)} 1/m`,
    '',
  ];

  if (intel?.geomagnetic) {
    const g = intel.geomagnetic;
    lines.push(
      `2. JEOMANYETİK REFERANS (${g.model} · Küresel model · ${g.date})`,
      '----------------------------------------------------------------------',
      'Not: Küresel referans alanıdır; yerel metal veya boşluk anomalisi içermez.',
      `Toplam Şiddet (F) : ${g.totalIntensityNt ?? '—'} nT`,
      `Yatay Bileşen (H) : ${g.horizontalIntensityNt ?? '—'} nT`,
      `Kuzey Bileşen (X) : ${g.northIntensityNt ?? '—'} nT`,
      `Doğu Bileşen (Y)  : ${g.eastIntensityNt ?? '—'} nT`,
      `Düşey Bileşen (Z) : ${g.verticalIntensityNt ?? '—'} nT`,
      `Sapma Açısı (D)   : ${g.declinationDeg !== null ? `${g.declinationDeg.toFixed(3)}°` : '—'}`,
      `Eğim Açısı (I)    : ${g.inclinationDeg !== null ? `${g.inclinationDeg.toFixed(3)}°` : '—'}`,
      ''
    );
  }

  if (intel?.openMeteo?.current) {
    const c = intel.openMeteo.current;
    const pct = (v: number | null | undefined) =>
      typeof v === 'number' ? `${(v * 100).toFixed(1)} % (${v.toFixed(3)} m³/m³)` : '—';
    const deg = (v: number | null | undefined) => (typeof v === 'number' ? `${v.toFixed(1)} °C` : '—');
    lines.push(
      '3. GÜNCEL TOPRAK NEMİ VE SICAKLIK (Open-Meteo · ~9-11 km çözünürlük)',
      '----------------------------------------------------------------------',
      `Ölçüm Zamanı (UTC): ${c.time ?? '—'}`,
      `Hava / Nem / Bas. : ${deg(c.temperature_2m)} | ${c.relative_humidity_2m ?? '—'}% | ${c.surface_pressure ?? '—'} hPa`,
      `Nem 0–1 cm        : ${pct(c.soil_moisture_0_to_1cm)}`,
      `Nem 1–3 cm        : ${pct(c.soil_moisture_1_to_3cm)}`,
      `Nem 3–9 cm        : ${pct(c.soil_moisture_3_to_9cm)}`,
      `Nem 9–27 cm       : ${pct(c.soil_moisture_9_to_27cm)}`,
      `Nem 27–81 cm      : ${pct(c.soil_moisture_27_to_81cm)}`,
      `Sıcaklık (0/6/18/54 cm): ${deg(c.soil_temperature_0cm)} / ${deg(c.soil_temperature_6cm)} / ${deg(c.soil_temperature_18cm)} / ${deg(c.soil_temperature_54cm)}`,
      ''
    );
    if (intel.openMeteo.daily?.time) {
      lines.push('Son Yağış ve Buharlaşma (mm):');
      for (let i = 0; i < intel.openMeteo.daily.time.length; i++) {
        const dt = intel.openMeteo.daily.time[i];
        const pr = intel.openMeteo.daily.precipitation_sum?.[i] ?? null;
        const et = intel.openMeteo.daily.et0_fao_evapotranspiration?.[i] ?? null;
        lines.push(`  ${dt}: Yağış ${pr ?? '—'} mm | ET0 ${et ?? '—'} mm`);
      }
      lines.push('');
    }
  }

  if (intel?.soilGrids) {
    lines.push(
      '4. TOPRAK YAPISI VE SIKILIK PROFİLİ (ISRIC SoilGrids v2.0 · 250 m)',
      '----------------------------------------------------------------------'
    );
    if (!intel.soilGrids.hasAnyValue) {
      lines.push('Bu koordinat kentsel/yapılaşmış maskede yer alıyor; SoilGrids toprak verisi bulunamadı.');
    } else {
      lines.push(
        `${'Derinlik'.padEnd(10)} ${'Kil%'.padStart(6)} ${'Kum%'.padStart(6)} ${'Silt%'.padStart(6)} ${'Hac.Ağ.'.padStart(8)} ${'pH'.padStart(5)} ${'SOC'.padStart(6)} ${'TK%'.padStart(6)} ${'SN%'.padStart(6)}  Sınıf / Sıkılık`
      );
      for (const r of intel.soilGrids.depths) {
        const f = (v: number | null, d = 1) => (v !== null ? v.toFixed(d) : '—');
        lines.push(
          `${r.label.padEnd(10)} ${f(r.clayPct).padStart(6)} ${f(r.sandPct).padStart(6)} ${f(r.siltPct).padStart(6)} ${f(r.bulkDensityGcm3, 2).padStart(8)} ${f(r.ph).padStart(5)} ${f(r.organicCarbonGkg).padStart(6)} ${f(r.fieldCapacityPct).padStart(6)} ${f(r.wiltingPointPct).padStart(6)}  ${classifyUsdaTexture(r.clayPct, r.sandPct, r.siltPct)} | ${describeBulkDensity(r.bulkDensityGcm3)}`
        );
      }
    }
    lines.push('');
  }

  lines.push(
    'NOTLAR:',
    '- Topografik türevler (Kalıntı Z, Eğim, Bakı, Eğrilik) her ızgara noktası için',
    '  doğrudan seçili DEM matrisinden matematiksel olarak hesaplanır.',
    '- Toprak nemi (~9-11 km), SoilGrids (250 m) ve WMM-2025 küresel manyetik alan',
    '  değerleri tüm saha için tekil bölgesel referanstır; yerel metre bazlı ölçüm yerine geçmez.',
    '======================================================================'
  );

  return lines.join('\n') + '\n';
}
