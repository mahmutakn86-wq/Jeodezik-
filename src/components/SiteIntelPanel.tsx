import { useMemo } from 'react';
import {
  Compass,
  Download,
  Droplets,
  Layers,
  Mountain,
  RefreshCw,
} from 'lucide-react';
import { safeFileName, type SurveyGrid } from '../lib/geodesy';
import { computeTerrainDerivatives } from '../lib/terrainDerivatives';
import {
  downloadDerivedGrd,
  triggerBlobDownload,
  type DerivedGridKind,
} from '../lib/exporters';
import {
  classifyUsdaTexture,
  describeBulkDensity,
  generateSiteIntelReportTxt,
  type SiteIntelResponse,
} from '../lib/siteIntel';

interface SiteIntelPanelProps {
  grid: SurveyGrid;
  siteIntel: SiteIntelResponse | null;
  isLoading: boolean;
  errorMsg: string | null;
  onRefresh: () => void;
  onNotify: (msg: string, tone?: 'info' | 'warn') => void;
}

export function SiteIntelPanel({
  grid,
  siteIntel,
  isLoading,
  errorMsg,
  onRefresh,
  onNotify,
}: SiteIntelPanelProps) {
  const derivatives = useMemo(() => computeTerrainDerivatives(grid), [grid]);
  const hasRealDem = !grid.zSource.startsWith('Manuel');

  const handleDownloadDerived = (kind: DerivedGridKind) => {
    const name = downloadDerivedGrd(grid, kind);
    onNotify(`Surfer türev dosyası indirildi: ${name}`);
  };

  const handleDownloadTxt = () => {
    const content = generateSiteIntelReportTxt(grid, derivatives, siteIntel);
    const filename = `${safeFileName(grid.config.name)}_Saha_Referans_Raporu.txt`;
    triggerBlobDownload(new Blob([content], { type: 'text/plain;charset=utf-8' }), filename);
    onNotify(`Saha raporu indirildi: ${filename}`);
  };

  const handleDownloadJson = () => {
    const payload = {
      project: grid.config.name,
      center: { lat: grid.config.centerLat, lng: grid.config.centerLng },
      demSource: grid.zSource,
      terrainDerivativesSummary: {
        zMin: grid.zMin,
        zMax: grid.zMax,
        residualMin: derivatives.residualMin,
        residualMax: derivatives.residualMax,
        residualStd: derivatives.residualStd,
        trendSlopeDeg: derivatives.trendSlopeDeg,
        trendAspectDeg: derivatives.trendAspectDeg,
        slopeMeanDeg: derivatives.slopeMean,
        slopeMaxDeg: derivatives.slopeMax,
        curvatureMin: derivatives.curvatureMin,
        curvatureMax: derivatives.curvatureMax,
      },
      siteIntel,
    };
    const filename = `${safeFileName(grid.config.name)}_Saha_Referans.json`;
    triggerBlobDownload(
      new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json;charset=utf-8' }),
      filename
    );
    onNotify(`JSON veri paketi indirildi: ${filename}`);
  };

  const moistureLayers = siteIntel?.openMeteo?.current
    ? [
        { label: '0 – 1 cm', val: siteIntel.openMeteo.current.soil_moisture_0_to_1cm ?? null },
        { label: '1 – 3 cm', val: siteIntel.openMeteo.current.soil_moisture_1_to_3cm ?? null },
        { label: '3 – 9 cm', val: siteIntel.openMeteo.current.soil_moisture_3_to_9cm ?? null },
        { label: '9 – 27 cm', val: siteIntel.openMeteo.current.soil_moisture_9_to_27cm ?? null },
        { label: '27 – 81 cm', val: siteIntel.openMeteo.current.soil_moisture_27_to_81cm ?? null },
      ]
    : [];

  const tempLayers = siteIntel?.openMeteo?.current
    ? [
        { label: '0 cm (yüzey)', val: siteIntel.openMeteo.current.soil_temperature_0cm ?? null },
        { label: '6 cm', val: siteIntel.openMeteo.current.soil_temperature_6cm ?? null },
        { label: '18 cm', val: siteIntel.openMeteo.current.soil_temperature_18cm ?? null },
        { label: '54 cm', val: siteIntel.openMeteo.current.soil_temperature_54cm ?? null },
      ]
    : [];

  const rainSum3d = useMemo(() => {
    const arr = siteIntel?.openMeteo?.daily?.precipitation_sum;
    if (!arr) return null;
    return arr.reduce<number>((acc, v) => acc + (typeof v === 'number' ? v : 0), 0);
  }, [siteIntel]);

  return (
    <div className="flex flex-col h-full bg-[#07090e] overflow-y-auto">
      {/* Sticky Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 bg-[#0e131d] border-b border-[#1e293b] shrink-0">
        <div className="min-w-0">
          <h1 className="text-sm font-semibold text-slate-100">
            Saha Referans Verileri & Topografik Türevler
          </h1>
          <p className="text-[11px] font-mono tabular-nums text-slate-400 mt-0.5">
            {grid.config.centerLat.toFixed(6)}° K, {grid.config.centerLng.toFixed(6)}° D
            {siteIntel?.fetchedAt && (
              <span> · Güncelleme: {new Date(siteIntel.fetchedAt).toLocaleTimeString('tr-TR')}</span>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={isLoading}
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-100 bg-[#141b29] hover:bg-[#1b2538] disabled:opacity-60 border border-[#334155] rounded transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-cyan-400 ${isLoading ? 'animate-spin' : ''}`} />
            <span>{isLoading ? 'Veriler Alınıyor...' : 'Verileri Yenile'}</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadTxt}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-amber-300 bg-[#141b29] hover:bg-[#1b2538] border border-amber-500/40 rounded transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Rapor (.TXT)</span>
          </button>
          <button
            type="button"
            onClick={handleDownloadJson}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141b29] hover:bg-[#1b2538] border border-[#1e293b] rounded transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-slate-400" />
            <span>.JSON</span>
          </button>
        </div>
      </div>

      <div className="p-5 space-y-6 max-w-6xl w-full">
        {errorMsg && (
          <div className="px-3.5 py-2.5 text-xs text-amber-200 bg-[#1f1712] border border-amber-600/60 rounded">
            {errorMsg}
          </div>
        )}

        {/* Section 1: Real Per-Point DEM Terrain Derivatives */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mountain className="w-4 h-4 text-amber-400" />
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">
                1. Nokta Bazlı Topografik Türevler (Surfer İçin Gerçek Hesap)
              </h2>
            </div>
            <span className="text-[11px] font-mono text-slate-400">
              Kaynak: {grid.zSource}
            </span>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-[#0e131d] border border-[#1e293b] rounded p-3">
              <div className="text-[11px] text-slate-400">Kalıntı Kot (Residual Z)</div>
              <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-amber-400">
                {hasRealDem
                  ? `${derivatives.residualMin.toFixed(2)} / +${derivatives.residualMax.toFixed(2)} m`
                  : 'DEM bekleniyor'}
              </div>
              <div className="mt-1 text-[10.5px] font-mono text-slate-500">
                Std Sapma: {hasRealDem ? `${derivatives.residualStd.toFixed(3)} m` : '—'}
              </div>
            </div>
            <div className="bg-[#0e131d] border border-[#1e293b] rounded p-3">
              <div className="text-[11px] text-slate-400">Genel Yüzey Eğimi (Trend)</div>
              <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-100">
                {hasRealDem ? `${derivatives.trendSlopeDeg.toFixed(2)}°` : '—'}
              </div>
              <div className="mt-1 text-[10.5px] font-mono text-slate-500">
                Bakı Yönü: {hasRealDem ? `${derivatives.trendAspectDeg.toFixed(1)}°` : '—'}
              </div>
            </div>
            <div className="bg-[#0e131d] border border-[#1e293b] rounded p-3">
              <div className="text-[11px] text-slate-400">Noktasal Eğim (Ort / Maks)</div>
              <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-cyan-300">
                {hasRealDem
                  ? `${derivatives.slopeMean.toFixed(2)}° / ${derivatives.slopeMax.toFixed(2)}°`
                  : '—'}
              </div>
              <div className="mt-1 text-[10.5px] text-slate-500">Sonlu farklar gradyanı</div>
            </div>
            <div className="bg-[#0e131d] border border-[#1e293b] rounded p-3">
              <div className="text-[11px] text-slate-400">Yüzey Eğriliği (Laplace)</div>
              <div className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-100">
                {hasRealDem
                  ? `${derivatives.curvatureMin.toFixed(4)} – ${derivatives.curvatureMax.toFixed(4)}`
                  : '—'}
              </div>
              <div className="mt-1 text-[10.5px] text-slate-500">Negatif: tümsek · Pozitif: çukur</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <span className="text-[11px] text-slate-400">Surfer DSAA Grid İndir:</span>
            <button
              type="button"
              onClick={() => handleDownloadDerived('residual')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono font-semibold text-amber-300 bg-[#0e131d] hover:bg-amber-500 hover:text-[#07090e] border border-[#334155] rounded transition-colors cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>Kalıntı_Z.grd</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadDerived('slope')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono font-semibold text-cyan-300 bg-[#0e131d] hover:bg-cyan-500 hover:text-[#07090e] border border-[#334155] rounded transition-colors cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>Eğim_Derece.grd</span>
            </button>
            <button
              type="button"
              onClick={() => handleDownloadDerived('curvature')}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-mono font-semibold text-slate-200 bg-[#0e131d] hover:bg-slate-200 hover:text-[#07090e] border border-[#334155] rounded transition-colors cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>Eğrilik.grd</span>
            </button>
            <span className="text-[10.5px] text-slate-500 ml-1">
              Bu sütunlar .CSV ve .ZIP dışa aktarımına da otomatik eklenir.
            </span>
          </div>
        </section>

        <div className="border-t border-[#1e293b]" />

        {/* Section 2: Geomagnetic Reference (WMM-2025) */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <Compass className="w-4 h-4 text-cyan-400" />
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">
                2. Jeomanyetik Alan Referansı (BGS WMM-2025)
              </h2>
            </div>
            <span className="text-[11px] text-slate-500">
              Küresel jeomanyetik model · Yerel boşluk/metal anomalisi içermez
            </span>
          </div>

          {siteIntel?.geomagnetic ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
              {[
                { label: 'Toplam (F)', val: siteIntel.geomagnetic.totalIntensityNt, unit: 'nT', accent: 'text-amber-400' },
                { label: 'Yatay (H)', val: siteIntel.geomagnetic.horizontalIntensityNt, unit: 'nT', accent: 'text-slate-100' },
                { label: 'Düşey (Z)', val: siteIntel.geomagnetic.verticalIntensityNt, unit: 'nT', accent: 'text-slate-100' },
                { label: 'Kuzey (X)', val: siteIntel.geomagnetic.northIntensityNt, unit: 'nT', accent: 'text-slate-200' },
                { label: 'Doğu (Y)', val: siteIntel.geomagnetic.eastIntensityNt, unit: 'nT', accent: 'text-slate-200' },
                { label: 'Sapma (D)', val: siteIntel.geomagnetic.declinationDeg, unit: '°', accent: 'text-cyan-300', dec: 3 },
                { label: 'Eğim (I)', val: siteIntel.geomagnetic.inclinationDeg, unit: '°', accent: 'text-cyan-300', dec: 3 },
              ].map((item) => (
                <div key={item.label} className="bg-[#0e131d] border border-[#1e293b] rounded p-2.5">
                  <div className="text-[10.5px] text-slate-400">{item.label}</div>
                  <div className={`mt-1 font-mono tabular-nums text-sm font-semibold ${item.accent}`}>
                    {item.val !== null
                      ? `${item.dec ? item.val.toFixed(item.dec) : Math.round(item.val).toLocaleString('tr-TR')} ${item.unit}`
                      : '—'}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="bg-[#0e131d] border border-[#1e293b] rounded px-4 py-3 text-xs text-slate-400">
              {isLoading
                ? 'WMM-2025 jeomanyetik alan değerleri çekiliyor...'
                : siteIntel?.errors?.geomagnetic
                  ? `Jeomanyetik servis hatası: ${siteIntel.errors.geomagnetic}`
                  : 'Veri henüz alınmadı.'}
            </div>
          )}
        </section>

        <div className="border-t border-[#1e293b]" />

        {/* Section 3: Live Soil Moisture & Soil Temperature (Open-Meteo) */}
        <section className="space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <Droplets className="w-4 h-4 text-cyan-400" />
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">
                3. Güncel Toprak Nemi & Sıcaklık Profili (Open-Meteo)
              </h2>
            </div>
            <span className="text-[11px] text-slate-500">
              ~9–11 km bölgesel grid · Tekil saha referansı
            </span>
          </div>

          {siteIntel?.openMeteo?.current ? (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Moisture Depth Bars */}
              <div className="bg-[#0e131d] border border-[#1e293b] rounded p-4 space-y-2.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-medium text-slate-200">Derinlik Bazlı Toprak Nemi</span>
                  <span className="font-mono">m³/m³ (%)</span>
                </div>
                {moistureLayers.map((layer) => {
                  const pct = layer.val !== null ? layer.val * 100 : 0;
                  const barW = Math.min(100, Math.max(0, (pct / 60) * 100));
                  return (
                    <div key={layer.label} className="space-y-1">
                      <div className="flex items-center justify-between text-[11.5px] font-mono tabular-nums">
                        <span className="text-slate-300">{layer.label}</span>
                        <span className="text-cyan-300">
                          {layer.val !== null ? `${pct.toFixed(1)}% (${layer.val.toFixed(3)})` : '—'}
                        </span>
                      </div>
                      <div className="h-2 bg-[#07090e] border border-[#1e293b] rounded-sm overflow-hidden">
                        <div
                          className="h-full bg-cyan-500 transition-all duration-300"
                          style={{ width: `${barW}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Soil Temp & Atmospheric Context */}
              <div className="bg-[#0e131d] border border-[#1e293b] rounded p-4 space-y-3">
                <div className="text-[11px] font-medium text-slate-200">
                  Toprak Sıcaklığı ve Güncel Koşullar
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11.5px]">
                  {tempLayers.map((t) => (
                    <div
                      key={t.label}
                      className="flex items-center justify-between px-2.5 py-1.5 bg-[#07090e] border border-[#1e293b] rounded"
                    >
                      <span className="text-slate-400">{t.label}</span>
                      <span className="font-mono tabular-nums text-amber-300">
                        {t.val !== null ? `${t.val.toFixed(1)} °C` : '—'}
                      </span>
                    </div>
                  ))}
                </div>

                <dl className="divide-y divide-[#1e293b] border-t border-[#1e293b] pt-2 text-[11.5px]">
                  <div className="flex justify-between py-1">
                    <dt className="text-slate-400">Hava Sıcaklığı / Nem</dt>
                    <dd className="font-mono tabular-nums text-slate-100">
                      {siteIntel.openMeteo.current.temperature_2m ?? '—'} °C /{' '}
                      {siteIntel.openMeteo.current.relative_humidity_2m ?? '—'}%
                    </dd>
                  </div>
                  <div className="flex justify-between py-1">
                    <dt className="text-slate-400">Yüzey Basıncı</dt>
                    <dd className="font-mono tabular-nums text-slate-200">
                      {siteIntel.openMeteo.current.surface_pressure ?? '—'} hPa
                    </dd>
                  </div>
                  <div className="flex justify-between py-1">
                    <dt className="text-slate-400">Son 4 Gün Toplam Yağış</dt>
                    <dd className="font-mono tabular-nums text-cyan-300">
                      {rainSum3d !== null ? `${rainSum3d.toFixed(1)} mm` : '—'}
                    </dd>
                  </div>
                  <div className="flex justify-between py-1">
                    <dt className="text-slate-400">Model Referans Rakımı</dt>
                    <dd className="font-mono tabular-nums text-slate-300">
                      {siteIntel.openMeteo.modelElevationM !== null
                        ? `${siteIntel.openMeteo.modelElevationM} m`
                        : '—'}
                    </dd>
                  </div>
                </dl>
              </div>
            </div>
          ) : (
            <div className="bg-[#0e131d] border border-[#1e293b] rounded px-4 py-3 text-xs text-slate-400">
              {isLoading
                ? 'Toprak nemi ve sıcaklık profili çekiliyor...'
                : siteIntel?.errors?.openMeteo
                  ? `Open-Meteo hatası: ${siteIntel.errors.openMeteo}`
                  : 'Veri henüz alınmadı.'}
            </div>
          )}
        </section>

        <div className="border-t border-[#1e293b]" />

        {/* Section 4: SoilGrids v2.0 (250m) Texture & Compaction */}
        <section className="space-y-3 pb-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400" />
              <h2 className="text-xs font-semibold text-slate-100 uppercase tracking-wide">
                4. Toprak Yapısı ve Sıkılık Profili (ISRIC SoilGrids v2.0)
              </h2>
            </div>
            <span className="text-[11px] text-slate-500">
              250 m çözünürlük · Kil/Kum/Silt, Hacim Ağırlığı (sıkılık), pH, Tarla Kapasitesi
            </span>
          </div>

          {siteIntel?.soilGrids ? (
            siteIntel.soilGrids.hasAnyValue ? (
              <div className="bg-[#0e131d] border border-[#1e293b] rounded overflow-x-auto">
                <table className="w-full text-left text-[11.5px] border-collapse">
                  <thead>
                    <tr className="bg-[#141b29] text-slate-300 border-b border-[#1e293b]">
                      <th className="px-3 py-2 font-semibold whitespace-nowrap">Derinlik</th>
                      <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Kil (%)</th>
                      <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Kum (%)</th>
                      <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Silt (%)</th>
                      <th className="px-3 py-2 font-semibold whitespace-nowrap">USDA Sınıfı</th>
                      <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">Hacim Ağ. (g/cm³)</th>
                      <th className="px-3 py-2 font-semibold whitespace-nowrap">Sıkılık Yorumu</th>
                      <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">pH</th>
                      <th className="px-3 py-2 font-semibold text-right whitespace-nowrap">TK / SN (%)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1e293b] font-mono tabular-nums">
                    {siteIntel.soilGrids.depths.map((row) => (
                      <tr key={row.label} className="hover:bg-[#141b29]/60">
                        <td className="px-3 py-2 text-slate-200 whitespace-nowrap">{row.label}</td>
                        <td className="px-3 py-2 text-right text-slate-200">
                          {row.clayPct !== null ? row.clayPct.toFixed(1) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-200">
                          {row.sandPct !== null ? row.sandPct.toFixed(1) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-200">
                          {row.siltPct !== null ? row.siltPct.toFixed(1) : '—'}
                        </td>
                        <td className="px-3 py-2 font-sans text-amber-300 whitespace-nowrap">
                          {classifyUsdaTexture(row.clayPct, row.sandPct, row.siltPct)}
                        </td>
                        <td className="px-3 py-2 text-right text-cyan-300">
                          {row.bulkDensityGcm3 !== null ? row.bulkDensityGcm3.toFixed(2) : '—'}
                        </td>
                        <td className="px-3 py-2 font-sans text-slate-300 whitespace-nowrap">
                          {describeBulkDensity(row.bulkDensityGcm3)}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-200">
                          {row.ph !== null ? row.ph.toFixed(1) : '—'}
                        </td>
                        <td className="px-3 py-2 text-right text-slate-300 whitespace-nowrap">
                          {row.fieldCapacityPct !== null ? row.fieldCapacityPct.toFixed(1) : '—'} /{' '}
                          {row.wiltingPointPct !== null ? row.wiltingPointPct.toFixed(1) : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="bg-[#0e131d] border border-[#1e293b] rounded px-4 py-3 text-xs text-slate-300">
                Bu koordinat kentsel/yapılaşmış maske içinde yer aldığından ISRIC SoilGrids toprak verisi bulunmuyor. Kırsal bir saha koordinatı seçtiğinizde 0–100 cm toprak yapısı, pH ve hacim ağırlığı profili otomatik gelir.
              </div>
            )
          ) : (
            <div className="bg-[#0e131d] border border-[#1e293b] rounded px-4 py-3 text-xs text-slate-400">
              {isLoading
                ? 'SoilGrids v2.0 (250 m) toprak profili çekiliyor...'
                : siteIntel?.errors?.soilGrids
                  ? `SoilGrids hatası: ${siteIntel.errors.soilGrids}`
                  : 'Veri henüz alınmadı.'}
            </div>
          )}
          <p className="text-[11px] text-slate-500 leading-relaxed">
            Bu paneldeki SoilGrids (250 m), Open-Meteo (~9–11 km) ve WMM-2025 değerleri tüm saha için tekil bölgesel referanstır; uydurma noktasal değer üretilmez. Her ızgara noktasına özel olarak hesaplanan gerçek değerler yalnızca <strong className="text-slate-300">DEM kotu, Kalıntı Kot (Residual Z), Eğim, Bakı ve Eğrilik</strong> türevleridir.
          </p>
        </section>
      </div>
    </div>
  );
}
