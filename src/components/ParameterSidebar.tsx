import { useRef } from 'react';
import {
  Archive,
  BookmarkPlus,
  Calculator,
  Download,
  Mountain,
  Upload,
  X,
} from 'lucide-react';
import { EXPORT_FORMATS, type CoordOrder, type ExportFormatId } from '../lib/exporters';
import { DEM_SOURCES, getGridCenterElevation, type DemSourceId } from '../lib/elevation';
import type { GridMode, SurveyGrid } from '../lib/geodesy';

export type { CoordOrder };

export interface ConfigDraft {
  name: string;
  prefix: string;
  centerCoord: string;
  exportOrder: CoordOrder;
  centerZ: string;
  mode: GridMode;
  areaM2: string;
  widthM: string;
  heightM: string;
  stepX: string;
  stepY: string;
  azimuthDeg: string;
}

interface ParameterSidebarProps {
  draft: ConfigDraft;
  onChange: <K extends keyof ConfigDraft>(key: K, value: ConfigDraft[K]) => void;
  onCoordBlur: () => void;
  onApplyPresetArea: (area: number) => void;
  onApplyPresetStep: (step: string) => void;
  onCalculate: () => void;
  demSource: DemSourceId;
  onChangeDemSource: (source: DemSourceId) => void;
  onFetchDem: () => void;
  onCancelDem: () => void;
  isFetchingDem: boolean;
  demProgress: string;
  onImportLocalDem: (file: File) => void;
  onCalibrateCenterZ: (targetZ: number) => void;
  errorMsg: string | null;
  grid: SurveyGrid;
  onDownloadFormat: (format: ExportFormatId) => void;
  onDownloadZip: () => void;
  isZipping: boolean;
  onSaveProject: () => void;
}

const AREA_PRESETS = [1000, 3000, 6000, 9000, 12000, 20000];
const STEP_PRESETS = ['0.5', '1.0', '1.5', '2.0', '5.0', '10.0'];

const inputClass =
  'w-full px-2.5 py-1.5 text-xs font-mono tabular-nums bg-[#07090e] text-slate-100 border border-[#1e293b] focus:border-amber-500 rounded focus:outline-none transition-colors';

const labelClass = 'block text-[11px] font-medium text-slate-400 mb-1';

export function ParameterSidebar({
  draft,
  onChange,
  onCoordBlur,
  onApplyPresetArea,
  onApplyPresetStep,
  onCalculate,
  demSource,
  onChangeDemSource,
  onFetchDem,
  onCancelDem,
  isFetchingDem,
  demProgress,
  onImportLocalDem,
  onCalibrateCenterZ,
  errorMsg,
  grid,
  onDownloadFormat,
  onDownloadZip,
  isZipping,
  onSaveProject,
}: ParameterSidebarProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const selectedDemSpec = DEM_SOURCES.find((s) => s.id === demSource) ?? DEM_SOURCES[0];
  const currentCenterZ = getGridCenterElevation(grid);
  const hasRealDem = !grid.zSource.startsWith('Manuel');
  const reliefZ = grid.zMax - grid.zMin;
  return (
    <aside className="flex flex-col h-full bg-[#0e131d] border-r border-[#1e293b] overflow-y-auto">
      <div className="p-4 space-y-5">
        {/* 1. Proje ve Nokta Bilgisi */}
        <section>
          <h2 className="text-xs font-semibold text-cyan-400 mb-2.5">
            1. Proje ve Nokta Bilgisi
          </h2>
          <div className="grid grid-cols-3 gap-2">
            <div className="col-span-2">
              <label htmlFor="cfg-name" className={labelClass}>
                Proje / Görev Adı
              </label>
              <input
                id="cfg-name"
                type="text"
                value={draft.name}
                onChange={(e) => onChange('name', e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && onCalculate()}
                className="w-full px-2.5 py-1.5 text-xs font-sans bg-[#07090e] text-slate-100 border border-[#1e293b] focus:border-amber-500 rounded focus:outline-none transition-colors"
              />
            </div>
            <div>
              <label htmlFor="cfg-prefix" className={labelClass}>
                Önek
              </label>
              <input
                id="cfg-prefix"
                type="text"
                value={draft.prefix}
                onChange={(e) => onChange('prefix', e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && onCalculate()}
                className={inputClass}
              />
            </div>
          </div>
        </section>

        <div className="border-t border-[#1e293b]" />

        {/* 2. Merkez Koordinat (WGS-84) */}
        <section>
          <h2 className="text-xs font-semibold text-cyan-400 mb-2.5">
            2. Merkez Koordinat (WGS-84)
          </h2>

          <div className="space-y-2.5">
            <div>
              <label htmlFor="cfg-coord" className={labelClass}>
                Birleşik Ondalık (Enlem, Boylam)
              </label>
              <input
                id="cfg-coord"
                type="text"
                inputMode="decimal"
                placeholder="39.920770, 32.854110"
                value={draft.centerCoord}
                onChange={(e) => onChange('centerCoord', e.target.value)}
                onBlur={onCoordBlur}
                onKeyDown={(e) => e.key === 'Enter' && onCalculate()}
                className={inputClass}
              />
              <p className="mt-1 text-[10.5px] font-mono tabular-nums text-slate-500">
                Enlem: {grid.config.centerLat.toFixed(6)}° · Boylam: {grid.config.centerLng.toFixed(6)}°
              </p>
            </div>

            {/* Export file coordinate column order (never changes center coordinate) */}
            <div>
              <span className={labelClass}>Kayıtlı Dosya Sırası</span>
              <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#07090e] border border-[#1e293b] rounded">
                <button
                  type="button"
                  onClick={() => onChange('exportOrder', 'lngLat')}
                  className={`py-1.5 text-[11px] font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                    draft.exportOrder === 'lngLat'
                      ? 'bg-[#1b2538] text-amber-400 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Boylam, Enlem
                </button>
                <button
                  type="button"
                  onClick={() => onChange('exportOrder', 'latLng')}
                  className={`py-1.5 text-[11px] font-medium rounded-sm transition-colors cursor-pointer whitespace-nowrap ${
                    draft.exportOrder === 'latLng'
                      ? 'bg-[#1b2538] text-amber-400 font-semibold'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Enlem, Boylam
                </button>
              </div>
              <p className="mt-1 text-[10px] text-slate-500 leading-snug">
                Merkez koordinatı değiştirmez; indirilen .DAT, .CSV ve .TXT sütun sırasını belirler.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="cfg-z" className={labelClass}>
                  Başlangıç Kotu Z (m)
                </label>
                <input
                  id="cfg-z"
                  type="text"
                  inputMode="decimal"
                  placeholder={isFetchingDem ? 'DEM alınıyor...' : 'Otomatik'}
                  value={draft.centerZ}
                  onChange={(e) => onChange('centerZ', e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && onCalculate()}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="cfg-az" className={labelClass}>
                  Azimut (° · Otomatik)
                </label>
                <input
                  id="cfg-az"
                  type="text"
                  inputMode="decimal"
                  placeholder="UTM"
                  value={draft.azimuthDeg}
                  onChange={(e) => onChange('azimuthDeg', e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && onCalculate()}
                  className={inputClass}
                />
              </div>
            </div>
            <p className="text-[10px] text-slate-500 leading-snug">
              Koordinat girildiğinde Azimut açısı (UTM meridyen yakınsaması) ve gerçek DEM kotu otomatik hesaplanır.
            </p>
          </div>
        </section>

        <div className="border-t border-[#1e293b]" />

        {/* 3. Alan Şekli ve Boyutu */}
        <section>
          <h2 className="text-xs font-semibold text-cyan-400 mb-2.5">
            3. Alan Şekli ve Boyutu
          </h2>
          <div className="grid grid-cols-2 gap-1 p-0.5 bg-[#07090e] border border-[#1e293b] rounded mb-3">
            <button
              type="button"
              onClick={() => onChange('mode', 'square')}
              className={`py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer ${
                draft.mode === 'square'
                  ? 'bg-[#1b2538] text-amber-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Kare Alan (m²)
            </button>
            <button
              type="button"
              onClick={() => onChange('mode', 'rect')}
              className={`py-1.5 text-xs font-medium rounded-sm transition-colors cursor-pointer ${
                draft.mode === 'rect'
                  ? 'bg-[#1b2538] text-amber-400'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Dikdörtgen (X × Y)
            </button>
          </div>

          {draft.mode === 'square' ? (
            <div>
              <label htmlFor="cfg-area" className={labelClass}>
                Kare Alan (m²)
              </label>
              <input
                id="cfg-area"
                type="text"
                inputMode="decimal"
                value={draft.areaM2}
                onChange={(e) => onChange('areaM2', e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && onCalculate()}
                className={inputClass}
              />
              <div className="grid grid-cols-3 gap-1 mt-2">
                {AREA_PRESETS.map((val) => {
                  const active = Number(draft.areaM2.replace(',', '.')) === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      onClick={() => onApplyPresetArea(val)}
                      className={`py-1 text-[11px] font-mono tabular-nums rounded border transition-colors cursor-pointer ${
                        active
                          ? 'bg-amber-500/15 border-amber-500/70 text-amber-300'
                          : 'bg-[#07090e] border-[#1e293b] text-slate-400 hover:text-slate-200 hover:border-[#334155]'
                      }`}
                    >
                      {val.toLocaleString('tr-TR')}
                    </button>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="cfg-w" className={labelClass}>
                  Genişlik X (m)
                </label>
                <input
                  id="cfg-w"
                  type="text"
                  inputMode="decimal"
                  value={draft.widthM}
                  onChange={(e) => onChange('widthM', e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && onCalculate()}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="cfg-h" className={labelClass}>
                  Uzunluk Y (m)
                </label>
                <input
                  id="cfg-h"
                  type="text"
                  inputMode="decimal"
                  value={draft.heightM}
                  onChange={(e) => onChange('heightM', e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && onCalculate()}
                  className={inputClass}
                />
              </div>
            </div>
          )}
        </section>

        <div className="border-t border-[#1e293b]" />

        {/* 4. Adım Aralığı */}
        <section>
          <h2 className="text-xs font-semibold text-cyan-400 mb-2.5">
            4. Adım Aralığı (Metre)
          </h2>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label htmlFor="cfg-sx" className={labelClass}>
                Yatay Adım X (m)
              </label>
              <input
                id="cfg-sx"
                type="text"
                inputMode="decimal"
                value={draft.stepX}
                onChange={(e) => onChange('stepX', e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && onCalculate()}
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="cfg-sy" className={labelClass}>
                Dikey Adım Y (m)
              </label>
              <input
                id="cfg-sy"
                type="text"
                inputMode="decimal"
                value={draft.stepY}
                onChange={(e) => onChange('stepY', e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && onCalculate()}
                className={inputClass}
              />
            </div>
          </div>
          <div className="grid grid-cols-6 gap-1 mt-2">
            {STEP_PRESETS.map((st) => {
              const active =
                Number(draft.stepX.replace(',', '.')) === Number(st) &&
                Number(draft.stepY.replace(',', '.')) === Number(st);
              return (
                <button
                  key={st}
                  type="button"
                  onClick={() => onApplyPresetStep(st)}
                  className={`py-1 text-[10.5px] font-mono tabular-nums rounded border transition-colors cursor-pointer ${
                    active
                      ? 'bg-cyan-500/15 border-cyan-500/70 text-cyan-300'
                      : 'bg-[#07090e] border-[#1e293b] text-slate-400 hover:text-slate-200 hover:border-[#334155]'
                  }`}
                >
                  {st}m
                </button>
              );
            })}
          </div>
        </section>

        {/* Validation Error */}
        {errorMsg && (
          <div className="px-3 py-2 text-xs text-rose-300 bg-rose-950/50 border border-rose-800/70 rounded">
            {errorMsg}
          </div>
        )}

        {/* Primary Action Buttons */}
        <div className="space-y-2 pt-1">
          <button
            type="button"
            onClick={onCalculate}
            className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#07090e] bg-amber-500 hover:bg-amber-400 rounded-md transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
          >
            <Calculator className="w-4 h-4" />
            <span>Izgarayı Hesapla ve Önizle</span>
          </button>

          <button
            type="button"
            onClick={onSaveProject}
            className="w-full inline-flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141b29] hover:bg-[#1b2538] border border-[#1e293b] rounded-md transition-colors cursor-pointer"
          >
            <BookmarkPlus className="w-3.5 h-3.5 text-amber-400" />
            <span>Proje Ayarlarını Kaydet</span>
          </button>
        </div>

        <div className="border-t border-[#1e293b]" />

        {/* 5. Yükseklik (DEM) ve Kalibrasyon */}
        <section className="space-y-2.5">
          <h2 className="text-xs font-semibold text-cyan-400">
            5. Yükseklik (DEM) ve Kalibrasyon
          </h2>

          <div>
            <label htmlFor="dem-source" className={labelClass}>
              DEM Veri Kaynağı
            </label>
            <select
              id="dem-source"
              value={demSource}
              onChange={(e) => onChangeDemSource(e.target.value as DemSourceId)}
              className="w-full px-2.5 py-1.5 text-xs font-sans bg-[#07090e] text-slate-100 border border-[#1e293b] focus:border-amber-500 rounded focus:outline-none transition-colors cursor-pointer"
            >
              {DEM_SOURCES.map((src) => (
                <option key={src.id} value={src.id}>
                  {src.label}
                </option>
              ))}
            </select>
            <p className="mt-1 text-[10px] text-slate-500 leading-snug">
              {selectedDemSpec.resolutionNote}
            </p>
          </div>

          <div className="space-y-1.5">
            {isFetchingDem ? (
              <button
                type="button"
                onClick={onCancelDem}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-rose-300 bg-rose-950/50 hover:bg-rose-900/50 border border-rose-800/60 rounded-md transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span className="truncate">{demProgress || 'İptal Et'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onFetchDem}
                className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-slate-100 bg-[#141b29] hover:bg-[#1b2538] border border-[#334155] rounded-md transition-colors cursor-pointer"
              >
                <Mountain className="w-3.5 h-3.5 text-cyan-400" />
                <span>Seçili DEM Verisini Çek</span>
              </button>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.dat,.txt,.xyz,.grd"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) {
                  onImportLocalDem(file);
                  e.target.value = '';
                }
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Kendi RTK / GNSS / İHA ölçüm dosyanızı (CSV, DAT, TXT, XYZ, GRD) yükleyerek ızgaraya yüksek hassasiyetli kot enterpolasyonu uygulayın"
              className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-amber-300 bg-[#07090e] hover:bg-[#141b29] border border-amber-500/40 rounded-md transition-colors cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Yerel Ölçüm / DEM Yükle</span>
            </button>
            <p className="text-[10px] text-slate-500 leading-snug">
              Santimetre hassasiyeti için RTK/GNSS/İHA (.csv, .dat, .txt, .xyz, .grd) yükleyin; noktalar IDW/Bilinear ile aktarılır.
            </p>
          </div>

          {/* Benchmark Z Calibration */}
          <div className="pt-1">
            <label htmlFor="cfg-calib-z" className={labelClass}>
              Referans Merkez Kotu Eşitle (Otomatik DEM)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                id="cfg-calib-z"
                type="text"
                inputMode="decimal"
                placeholder={isFetchingDem ? 'DEM alınıyor...' : hasRealDem ? currentCenterZ.toFixed(3) : 'Otomatik'}
                value={draft.centerZ}
                onChange={(e) => onChange('centerZ', e.target.value)}
                className={inputClass}
              />
              <button
                type="button"
                onClick={() => {
                  const target = Number(draft.centerZ.trim().replace(',', '.'));
                  if (Number.isFinite(target)) onCalibrateCenterZ(target);
                }}
                className="px-3 py-1.5 text-[11px] font-semibold text-slate-100 bg-[#141b29] hover:bg-[#1b2538] border border-[#334155] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Eşitle
              </button>
            </div>
            <p className="mt-1 text-[10px] text-slate-500 leading-snug">
              Gerçek DEM kotu ulaştığında bu alan ve Başlangıç Kotu otomatik güncellenir; isterseniz el ile RTK kotu girip eşitleyebilirsiniz.
            </p>
          </div>
        </section>

        <div className="border-t border-[#1e293b]" />

        {/* 6. Özet Metrikler */}
        <section>
          <h2 className="text-xs font-semibold text-cyan-400 mb-2">
            6. Özet Metrikler
          </h2>
          <dl className="divide-y divide-[#1e293b] border border-[#1e293b] rounded bg-[#07090e] text-[11.5px]">
            <div className="flex items-center justify-between px-3 py-1.5">
              <dt className="text-slate-400">Alan</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {grid.actualAreaM2.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} m²
              </dd>
            </div>
            <div className="flex items-center justify-between px-3 py-1.5">
              <dt className="text-slate-400">Boyut</dt>
              <dd className="font-mono tabular-nums text-slate-200">
                {grid.widthM.toFixed(2)} × {grid.heightM.toFixed(2)} m
              </dd>
            </div>
            <div className="flex items-center justify-between px-3 py-1.5">
              <dt className="text-slate-400">Matris</dt>
              <dd className="font-mono tabular-nums text-slate-200">
                {grid.cols} sütun × {grid.rows} satır
              </dd>
            </div>
            <div className="flex items-center justify-between px-3 py-1.5">
              <dt className="text-slate-400">Toplam Nokta</dt>
              <dd className="font-mono tabular-nums text-amber-400 font-semibold">
                {grid.points.length.toLocaleString('tr-TR')}
              </dd>
            </div>
            <div className="flex items-center justify-between px-3 py-1.5">
              <dt className="text-slate-400">Paralel Hat</dt>
              <dd className="font-mono tabular-nums text-cyan-400">
                {grid.parallelLines.length}
              </dd>
            </div>
            <div className="flex items-center justify-between px-3 py-1.5">
              <dt className="text-slate-400">Azimut (UTM)</dt>
              <dd className="font-mono tabular-nums text-slate-200">
                {grid.config.azimuthDeg.toFixed(3)}°
              </dd>
            </div>
            <div className="flex items-center justify-between px-3 py-1.5">
              <dt className="text-slate-400">Merkez Z</dt>
              <dd className="font-mono tabular-nums text-slate-100">
                {isFetchingDem ? '...' : hasRealDem ? `${currentCenterZ.toFixed(3)} m` : 'Bekleniyor'}
              </dd>
            </div>
            <div className="flex items-center justify-between px-3 py-1.5">
              <dt className="text-slate-400">Kot (Z) Aralığı</dt>
              <dd className="font-mono tabular-nums text-slate-200">
                {isFetchingDem ? '...' : hasRealDem ? `${grid.zMin.toFixed(2)} – ${grid.zMax.toFixed(2)} m` : 'Bekleniyor'}
              </dd>
            </div>
            <div className="flex items-center justify-between px-3 py-1.5">
              <dt className="text-slate-400">Rölyef Farkı (ΔZ)</dt>
              <dd className="font-mono tabular-nums text-cyan-300">
                {isFetchingDem ? '...' : hasRealDem ? `${reliefZ.toFixed(2)} m` : '—'}
              </dd>
            </div>
            <div className="flex items-center justify-between gap-2 px-3 py-1.5">
              <dt className="text-slate-400 shrink-0">Kot Kaynağı</dt>
              <dd className="text-[10.5px] text-slate-300 truncate text-right">
                {isFetchingDem ? demProgress || 'Yükleniyor...' : grid.zSource}
              </dd>
            </div>
          </dl>
        </section>

        <div className="border-t border-[#1e293b]" />

        {/* 7. Dışa Aktarım Formatları */}
        <section>
          <h2 className="text-xs font-semibold text-cyan-400 mb-2.5">
            7. Dışa Aktarım ve Kaydet
          </h2>
          <div className="grid grid-cols-2 gap-1.5">
            {EXPORT_FORMATS.map((fmt) => (
              <button
                key={fmt.id}
                type="button"
                onClick={() => onDownloadFormat(fmt.id)}
                title={fmt.description}
                className="flex items-center justify-between gap-1.5 px-2.5 py-2 text-left bg-[#141b29] hover:bg-[#1b2538] border border-[#1e293b] hover:border-amber-500/60 rounded transition-colors cursor-pointer group"
              >
                <span className="min-w-0">
                  <span className="block font-mono text-xs font-semibold text-amber-400 leading-none">
                    {fmt.ext.toUpperCase()}
                  </span>
                  <span className="block text-[10.5px] text-slate-400 group-hover:text-slate-300 truncate mt-1">
                    {fmt.label.replace(/^\.[A-Z]+\s*\(/, '').replace(/\)$/, '')}
                  </span>
                </span>
                <Download className="w-3.5 h-3.5 text-slate-500 group-hover:text-amber-400 shrink-0 transition-colors" />
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={isZipping}
            onClick={onDownloadZip}
            className="mt-2 w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-slate-100 bg-[#07090e] hover:bg-[#141b29] disabled:opacity-60 border border-[#334155] rounded transition-colors cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5 text-cyan-400" />
            <span>{isZipping ? 'ZIP Hazırlanıyor...' : 'Tüm Formatları İndir (.ZIP)'}</span>
          </button>
        </section>
      </div>
    </aside>
  );
}
