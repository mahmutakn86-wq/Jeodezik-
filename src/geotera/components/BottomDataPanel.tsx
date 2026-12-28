import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  Box,
  MapPin,
  PanelLeftClose,
  Table2,
  X,
} from 'lucide-react';
import {
  AnomalyCategory,
  ColorRampId,
  DetectedAnomaly,
  ProcessedGrid,
  SurferBackgroundSuite,
} from '../types/geo';
import { extractCrossSectionProfile } from '../engine/anomalyAnalyzer';
import { Relief2DVisualizer } from './Relief2DVisualizer';

export type DataPanelTab = 'table' | '2d' | '3d';

interface BottomDataPanelProps {
  isOpen: boolean;
  onToggleOpen: () => void;
  activeTab: DataPanelTab;
  onTabChange: (tab: DataPanelTab) => void;
  centerLat: number;
  centerLon: number;
  areaM2: number;
  suite: SurferBackgroundSuite | null;
  activeGrid: ProcessedGrid | null;
  anomalies: DetectedAnomaly[];
  totalDetectedCount: number;
  selectedAnomalyId: string | null;
  onSelectAnomaly: (anomaly: DetectedAnomaly | null) => void;
  minDepthM: number;
  maxDepthM: number | null;
  onMinDepthChange: (val: number) => void;
  onMaxDepthChange: (val: number | null) => void;
  colorRamp: ColorRampId;
  showContours: boolean;
  removeAxes: boolean;
  slot3D?: React.ReactNode;
}

const CATEGORY_LABELS: Record<AnomalyCategory, string> = {
  tunel: 'Tünel / Geçit',
  tunel_kapagi: 'Tünel Giriş Kapağı',
  mezar: 'Mezar / Oda',
  lahit: 'Lahit / Sanduka',
  kup: 'Küp / Gömü',
  duvar_yapi: 'Duvar / Yapı Temeli',
  yogun_kutle: 'Yoğun Kütle',
};

export const BottomDataPanel: React.FC<BottomDataPanelProps> = ({
  isOpen,
  onToggleOpen,
  activeTab,
  onTabChange,
  centerLat,
  centerLon,
  areaM2,
  suite,
  activeGrid,
  anomalies,
  totalDetectedCount,
  selectedAnomalyId,
  onSelectAnomaly,
  minDepthM,
  maxDepthM,
  onMinDepthChange,
  onMaxDepthChange,
  colorRamp,
  showContours,
  removeAxes,
  slot3D,
}) => {
  const [manualFocusV, setManualFocusV] = useState<number | null>(null);
  const [hoveredRow, setHoveredRow] = useState<DetectedAnomaly | null>(null);
  const [profileHover, setProfileHover] = useState<{
    idx: number;
    px: number;
    py: number;
    nearestAnomaly: DetectedAnomaly | null;
  } | null>(null);
  const svgWrapRef = useRef<HTMLDivElement>(null);

  const selectedAnomaly = useMemo(
    () => anomalies.find((a) => a.id === selectedAnomalyId) || null,
    [anomalies, selectedAnomalyId]
  );

  const effectiveFocusV = useMemo(() => {
    if (manualFocusV !== null) return manualFocusV;
    if (selectedAnomaly) return selectedAnomaly.v;
    if (anomalies.length > 0) return anomalies[0].v;
    return 0.5;
  }, [manualFocusV, selectedAnomaly, anomalies]);

  const profilePoints = useMemo(() => {
    if (!activeGrid) return [];
    return extractCrossSectionProfile(
      activeGrid,
      suite?.terrainGrid ?? null,
      anomalies,
      effectiveFocusV,
      90
    );
  }, [activeGrid, suite?.terrainGrid, anomalies, effectiveFocusV]);

  const maxSectionDepthM = useMemo(() => {
    let maxD = 4;
    for (const p of profilePoints) {
      if (p.estimatedDepthM > maxD) maxD = p.estimatedDepthM;
    }
    for (const a of anomalies) {
      if (a.depthMaxM > maxD) maxD = a.depthMaxM;
    }
    return Math.ceil(maxD * 1.18);
  }, [profilePoints, anomalies]);

  const interpretationText = useMemo(() => {
    if (!suite || anomalies.length === 0) return null;
    const byCat = new Map<AnomalyCategory, number>();
    let deepest = anomalies[0];
    let strongest = anomalies[0];
    for (const a of anomalies) {
      byCat.set(a.category, (byCat.get(a.category) || 0) + 1);
      if (a.depthM > deepest.depthM) deepest = a;
      if (a.contrastSigma > strongest.contrastSigma) strongest = a;
    }
    const parts = Array.from(byCat.entries()).map(([k, cnt]) => `${cnt}× ${CATEGORY_LABELS[k]}`);
    return `${parts.join(' · ')} — En derin odak ${deepest.depthM.toFixed(2)} m, en güçlü kontrast ${strongest.id} (${strongest.contrastSigma.toFixed(1)}σ).`;
  }, [suite, anomalies]);

  const cutAnomalies = useMemo(() => {
    return anomalies.filter((a) => Math.abs(a.v - effectiveFocusV) <= Math.max(0.14, a.radiusV * 1.4));
  }, [anomalies, effectiveFocusV]);

  const handleSvgMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!svgWrapRef.current || profilePoints.length === 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const wrapRect = svgWrapRef.current.getBoundingClientRect();
    const padL = 46;
    const padR = 16;
    const vbW = 680;
    const plotW = vbW - padL - padR;

    const svgX = ((e.clientX - rect.left) / Math.max(1, rect.width)) * vbW;
    const norm = Math.max(0, Math.min(1, (svgX - padL) / plotW));
    const idx = Math.round(norm * (profilePoints.length - 1));
    const pt = profilePoints[idx];
    if (!pt) return;

    let nearestAnomaly: DetectedAnomaly | null = null;
    let bestD = Infinity;
    for (const a of anomalies) {
      const dU = Math.abs(pt.u - a.u) / Math.max(0.05, a.radiusU);
      const dV = Math.abs(effectiveFocusV - a.v) / Math.max(0.12, a.radiusV * 1.3);
      const dist = Math.hypot(dU, dV * 0.6);
      if (dist <= 1.3 && dist < bestD) {
        bestD = dist;
        nearestAnomaly = a;
      }
    }

    setProfileHover({
      idx,
      px: e.clientX - wrapRect.left,
      py: e.clientY - wrapRect.top,
      nearestAnomaly,
    });
  };

  if (!isOpen) return null;

  const terrainMin = suite?.terrainGrid.bounds.displayMinZ ?? 0;
  const terrainMax = suite?.terrainGrid.bounds.displayMaxZ ?? 0;
  const terrainDelta = terrainMax - terrainMin;

  return (
    <>
      {/* Mobile / Tablet backdrop to close left drawer cleanly */}
      <div
        aria-hidden="true"
        onClick={onToggleOpen}
        className="fixed inset-0 z-[640] bg-black/60 backdrop-blur-[1px] lg:hidden"
      />

      <aside
        aria-label="Sol Veri Paneli"
        className="fixed inset-y-0 left-0 z-[650] w-[92vw] max-w-[460px] shadow-2xl lg:static lg:inset-auto lg:z-auto lg:w-[440px] xl:w-[480px] lg:shadow-none shrink-0 flex flex-col border-r border-slate-800/90 bg-[#0b0e17] text-slate-100 h-full overflow-hidden"
      >
        {/* Left Panel Top Header */}
        <div className="shrink-0 flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-800/90 bg-[#0b0e17]">
          <div className="flex items-center gap-2 min-w-0">
            <Table2 className="w-4 h-4 text-cyan-400 shrink-0" />
            <span className="text-xs sm:text-sm font-display font-bold tracking-wide text-slate-100 truncate">
              VERİ PANELİ
            </span>
            {suite && (
              <span className="rounded bg-cyan-500/15 border border-cyan-500/35 px-1.5 py-0.5 text-[11px] font-mono tabular-nums text-cyan-300 whitespace-nowrap shrink-0">
                {anomalies.length}/{totalDetectedCount} tespit
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleOpen}
            title="Veri Panelini Kapat (Kontrollere Dön)"
            className="flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-[#07090e] hover:bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-300 hover:text-white transition-colors shrink-0 cursor-pointer"
          >
            <PanelLeftClose className="w-3.5 h-3.5 text-cyan-400 hidden lg:inline" />
            <X className="w-3.5 h-3.5 text-cyan-400 lg:hidden" />
            <span>Kapat</span>
          </button>
        </div>

        {/* Sub-Tabs */}
        <div className="shrink-0 px-3 pt-2.5 pb-2 border-b border-slate-800/80 bg-[#0b0e17] space-y-2">
          <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-[#07090e] border border-slate-800">
            <button
              type="button"
              onClick={() => onTabChange('table')}
              className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-md text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === 'table'
                  ? 'bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 font-semibold'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Table2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Anomali Tablosu</span>
            </button>

            <button
              type="button"
              onClick={() => onTabChange('2d')}
              className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-md text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === '2d'
                  ? 'bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 font-semibold'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Activity className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">2B Rölyef & Kesit</span>
            </button>

            <button
              type="button"
              onClick={() => onTabChange('3d')}
              className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-md text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                activeTab === '3d'
                  ? 'bg-cyan-500/15 border border-cyan-500/40 text-cyan-300 font-semibold'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              <Box className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">3B Yüzey</span>
            </button>
          </div>

          {/* Unbounded Depth Filter Bar */}
          {suite && (
            <div className="flex flex-wrap items-center justify-between gap-1.5 text-xs">
              <div className="flex items-center gap-1">
                <span className="text-[11px] text-slate-400 whitespace-nowrap">Derinlik (m):</span>
                <input
                  type="number"
                  min={0}
                  step={0.5}
                  aria-label="Minimum Derinlik (m)"
                  value={minDepthM}
                  onChange={(e) => onMinDepthChange(Math.max(0, parseFloat(e.target.value) || 0))}
                  className="w-12 rounded border border-slate-800 bg-[#07090e] px-1.5 py-1 text-[11px] font-mono tabular-nums text-slate-100 focus:border-cyan-500 focus:outline-none"
                />
                <span className="text-slate-600">–</span>
                <input
                  type="number"
                  min={0}
                  step={1}
                  aria-label="Maksimum Derinlik (Sınırsız için boş)"
                  placeholder="∞"
                  value={maxDepthM === null ? '' : maxDepthM}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    if (!raw) onMaxDepthChange(null);
                    else onMaxDepthChange(Math.max(0, parseFloat(raw) || 0));
                  }}
                  className="w-13 rounded border border-slate-800 bg-[#07090e] px-1.5 py-1 text-[11px] font-mono tabular-nums text-slate-100 placeholder:text-cyan-400 focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1 flex-wrap">
                {[
                  { label: '0–∞', min: 0, max: null },
                  { label: '0–3m', min: 0, max: 3 },
                  { label: '3–12m', min: 3, max: 12 },
                  { label: '12m–∞', min: 12, max: null },
                ].map((preset) => {
                  const active = minDepthM === preset.min && maxDepthM === preset.max;
                  return (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => {
                        onMinDepthChange(preset.min);
                        onMaxDepthChange(preset.max);
                      }}
                      className={`px-1.5 py-0.5 rounded text-[11px] font-mono border transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'border-cyan-500/60 bg-cyan-500/15 text-cyan-300'
                          : 'border-slate-800 bg-[#07090e] text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Scrollable Left Panel Body */}
        <div className="flex-1 min-h-0 overflow-y-auto bg-[#07090e] p-3">
          {!suite || !activeGrid ? (
            <div className="h-full min-h-[240px] flex flex-col items-center justify-center p-5 text-center gap-3">
              <p className="text-xs sm:text-sm text-slate-300 font-medium">
                Henüz analiz edilmiş veri yok
              </p>
              <p className="text-xs text-slate-400 leading-relaxed max-w-sm">
                Seçili koordinattaki arazi yükseklik ve yeraltı anomali tablosunu oluşturmak için &quot;Kapat&quot; butonuna basıp kontrol panelinden &quot;Tüm İşlemleri Otomatik Başlat&quot; seçeneğini kullanın.
              </p>
            </div>
          ) : activeTab === 'table' ? (
            <div className="space-y-2.5">
              {/* Compact 2x2 Summary Metrics */}
              <div className="rounded-lg border border-slate-800 bg-[#0b0e17] p-2.5 space-y-2 text-[11px] font-mono tabular-nums">
                <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                  <div className="truncate">
                    <span className="text-slate-400">Koord: </span>
                    <span className="text-slate-100 font-semibold">
                      {centerLat.toFixed(5)}, {centerLon.toFixed(5)}
                    </span>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-400">Alan: </span>
                    <span className="text-slate-100 font-semibold">{areaM2.toLocaleString('tr-TR')} m²</span>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-400">Rakım: </span>
                    <span className="text-cyan-300 font-semibold">
                      {terrainMin.toFixed(1)}–{terrainMax.toFixed(1)} m (Δ {terrainDelta.toFixed(2)} m)
                    </span>
                  </div>
                  <div className="truncate">
                    <span className="text-slate-400">Derinlik: </span>
                    <span className="text-amber-300 font-semibold">
                      {minDepthM} m – {maxDepthM === null ? '∞' : `${maxDepthM} m`}
                    </span>
                  </div>
                </div>
                {interpretationText && (
                  <p className="text-[11px] font-sans leading-snug text-slate-300 pt-1.5 border-t border-slate-800/80">
                    {interpretationText}
                  </p>
                )}
              </div>

              {/* Zero-horizontal-scroll Anomaly Cards optimized for Left Side Panel */}
              {anomalies.length === 0 ? (
                <div className="rounded-lg border border-slate-800 bg-[#0b0e17] p-4 text-xs text-slate-400">
                  Seçili derinlik aralığı ({minDepthM} m – {maxDepthM === null ? '∞' : `${maxDepthM} m`}) içinde
                  anomali tespit edilmedi.
                </div>
              ) : (
                <div className="space-y-2">
                  {anomalies.map((a) => {
                    const isSel = selectedAnomalyId === a.id;
                    const isHov = hoveredRow?.id === a.id;
                    const decimals = activeGrid.bounds.unit === 'Δm' ? 4 : 2;
                    const peakPrefix = a.peakValue > 0 ? '+' : '';
                    return (
                      <div
                        key={a.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onSelectAnomaly(a)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onSelectAnomaly(a);
                          }
                        }}
                        onMouseEnter={() => setHoveredRow(a)}
                        onMouseLeave={() => setHoveredRow(null)}
                        className={`rounded-lg border p-2.5 cursor-pointer transition-colors ${
                          isSel
                            ? 'border-cyan-400/70 bg-cyan-500/12 shadow-md'
                            : 'border-slate-800 bg-[#0b0e17] hover:border-slate-700 hover:bg-slate-900/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <MapPin className={`w-3.5 h-3.5 shrink-0 ${isSel ? 'text-amber-300' : 'text-cyan-400'}`} />
                            <span className="font-mono text-xs font-bold text-slate-100 shrink-0">
                              {a.id}
                            </span>
                            <span className="text-xs font-semibold text-slate-100 truncate">
                              {a.title}
                            </span>
                          </div>
                          <span className="font-mono tabular-nums text-xs font-bold text-amber-300 shrink-0">
                            {a.depthM.toFixed(2)} m
                          </span>
                        </div>

                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-400">
                          <span>
                            Alan <strong className="text-slate-200">{a.areaM2.toFixed(1)} m²</strong>
                          </span>
                          <span>
                            Rakım{' '}
                            <strong className="text-slate-200">
                              {a.surfaceElevM !== null ? `${a.surfaceElevM.toFixed(1)} m` : '—'}
                            </strong>
                          </span>
                          <span className={a.polarity === 'dense' ? 'text-amber-400' : 'text-cyan-400'}>
                            {peakPrefix}
                            {a.peakValue.toFixed(decimals)} {activeGrid.bounds.unit}
                          </span>
                        </div>

                        <div className="mt-1 text-[10px] font-mono tabular-nums text-slate-500">
                          {activeGrid.bounds.isGeographic
                            ? `${a.y.toFixed(6)}, ${a.x.toFixed(6)}`
                            : `${a.y.toFixed(2)}, ${a.x.toFixed(2)}`}
                        </div>

                        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300">
                          {isHov || isSel ? a.detailedComment : a.shortDesc}
                        </p>

                        {isSel && (
                          <div className="mt-2 flex items-center justify-end lg:hidden">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onToggleOpen();
                              }}
                              className="rounded border border-cyan-500/50 bg-cyan-500/15 px-2.5 py-1 text-[11px] font-semibold text-cyan-300 cursor-pointer"
                            >
                              Haritada Gör
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : activeTab === '2d' ? (
            <div className="flex flex-col gap-3">
              <div className="h-[250px] shrink-0 rounded-lg border border-slate-800 overflow-hidden bg-[#07090e]">
                <Relief2DVisualizer
                  grid={activeGrid}
                  anomalies={anomalies}
                  selectedAnomalyId={selectedAnomalyId}
                  showAnomalyOverlays={true}
                  onSelectAnomaly={(a) => {
                    onSelectAnomaly(a);
                    setManualFocusV(null);
                  }}
                  colorRamp={colorRamp}
                  showContours={showContours}
                  removeAxes={removeAxes}
                  title={activeGrid.label}
                />
              </div>

              <div
                ref={svgWrapRef}
                className="relative flex flex-col justify-between rounded-lg border border-slate-800 bg-[#0b0e17] p-3 min-h-[240px] shrink-0"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-800/80">
                  <div className="text-xs font-semibold text-slate-200">
                    Yeraltı Kesit Profili · Hat: {(effectiveFocusV * 100).toFixed(0)}%
                  </div>
                  <div className="flex items-center gap-2">
                    <label htmlFor="section-v-slider" className="text-[11px] text-slate-400">
                      Kesit Kaydır
                    </label>
                    <input
                      id="section-v-slider"
                      type="range"
                      min={0}
                      max={100}
                      value={Math.round(effectiveFocusV * 100)}
                      onChange={(e) => setManualFocusV(Number(e.target.value) / 100)}
                      className="w-20 accent-cyan-500 cursor-pointer"
                    />
                    {selectedAnomaly && manualFocusV !== null && (
                      <button
                        type="button"
                        onClick={() => setManualFocusV(null)}
                        className="text-[11px] text-cyan-400 hover:underline whitespace-nowrap cursor-pointer"
                      >
                        Seçiliye Odakla
                      </button>
                    )}
                  </div>
                </div>

                <div className="relative flex-1 min-h-[180px] pt-1">
                  <svg
                    viewBox="0 0 680 230"
                    className="w-full h-full select-none cursor-crosshair"
                    onPointerMove={handleSvgMove}
                    onPointerLeave={() => setProfileHover(null)}
                    onClick={() => {
                      if (profileHover?.nearestAnomaly) {
                        onSelectAnomaly(profileHover.nearestAnomaly);
                      }
                    }}
                  >
                    {(() => {
                      const padL = 46;
                      const padR = 16;
                      const padT = 16;
                      const padB = 26;
                      const vbW = 680;
                      const vbH = 230;
                      const plotW = vbW - padL - padR;
                      const plotH = vbH - padT - padB;
                      const surfBaseY = padT + 44;
                      const depthPxSpan = plotH - 48;

                      const toX = (u: number) => padL + u * plotW;
                      const toDepthY = (dM: number) =>
                        surfBaseY + Math.min(depthPxSpan, (dM / Math.max(1, maxSectionDepthM)) * depthPxSpan);

                      let minSz = Infinity;
                      let maxSz = -Infinity;
                      for (const p of profilePoints) {
                        if (p.surfaceZ < minSz) minSz = p.surfaceZ;
                        if (p.surfaceZ > maxSz) maxSz = p.surfaceZ;
                      }
                      const spanSz = Math.max(1e-5, maxSz - minSz);
                      const surfPath = profilePoints
                        .map((p, idx) => {
                          const x = toX(p.u);
                          const y = surfBaseY - ((p.surfaceZ - minSz) / spanSz) * 26;
                          return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ');

                      const depthPath = profilePoints
                        .map((p, idx) => {
                          const x = toX(p.u);
                          const y = toDepthY(p.estimatedDepthM);
                          return `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`;
                        })
                        .join(' ');

                      const areaFill =
                        profilePoints.length > 1
                          ? `${depthPath} L${toX(1).toFixed(1)},${surfBaseY.toFixed(1)} L${toX(0).toFixed(1)},${surfBaseY.toFixed(1)} Z`
                          : '';

                      const ticks = [0, 0.25, 0.5, 0.75, 1];

                      return (
                        <>
                          {ticks.map((f) => {
                            const dVal = f * maxSectionDepthM;
                            const y = toDepthY(dVal);
                            return (
                              <g key={f}>
                                <line
                                  x1={padL}
                                  y1={y}
                                  x2={vbW - padR}
                                  y2={y}
                                  stroke={f === 0 ? '#64748b' : '#1e293b'}
                                  strokeWidth={f === 0 ? 1.5 : 1}
                                  strokeDasharray={f === 0 ? undefined : '4 4'}
                                />
                                <text
                                  x={padL - 6}
                                  y={y + 4}
                                  textAnchor="end"
                                  fill="#94a3b8"
                                  fontSize="10"
                                  fontFamily="JetBrains Mono, monospace"
                                >
                                  {dVal.toFixed(0)}m
                                </text>
                              </g>
                            );
                          })}

                          {areaFill && <path d={areaFill} fill="rgba(34, 211, 238, 0.14)" />}
                          {surfPath && <path d={surfPath} fill="none" stroke="#f59e0b" strokeWidth="1.75" />}
                          {depthPath && <path d={depthPath} fill="none" stroke="#22d3ee" strokeWidth="2.2" />}

                          {cutAnomalies.map((a) => {
                            const cx = toX(a.u);
                            const cy = toDepthY(a.depthM);
                            const rx = Math.max(8, a.radiusU * plotW);
                            const isSel = selectedAnomalyId === a.id;
                            const col = isSel ? '#facc15' : a.polarity === 'void' ? '#22d3ee' : '#fb923c';
                            return (
                              <g key={a.id}>
                                <line
                                  x1={cx}
                                  y1={surfBaseY}
                                  x2={cx}
                                  y2={cy}
                                  stroke={col}
                                  strokeWidth={isSel ? 2 : 1.2}
                                  strokeDasharray="3 3"
                                />
                                <ellipse
                                  cx={cx}
                                  cy={cy}
                                  rx={rx}
                                  ry={10}
                                  fill={a.polarity === 'void' ? 'rgba(34,211,238,0.22)' : 'rgba(251,146,60,0.22)'}
                                  stroke={col}
                                  strokeWidth={isSel ? 2.2 : 1.4}
                                />
                                <text
                                  x={cx}
                                  y={Math.min(vbH - 8, cy + 21)}
                                  textAnchor="middle"
                                  fill={isSel ? '#fde047' : '#e2e8f0'}
                                  fontSize="10"
                                  fontFamily="JetBrains Mono, monospace"
                                >
                                  {a.id} ({a.depthM.toFixed(1)}m)
                                </text>
                              </g>
                            );
                          })}

                          {profileHover && profilePoints[profileHover.idx] && (
                            <line
                              x1={toX(profilePoints[profileHover.idx].u)}
                              y1={padT}
                              x2={toX(profilePoints[profileHover.idx].u)}
                              y2={vbH - padB}
                              stroke="#e2e8f0"
                              strokeWidth="1"
                              strokeDasharray="2 2"
                            />
                          )}

                          <text
                            x={padL}
                            y={vbH - 6}
                            fill="#64748b"
                            fontSize="10"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            0 m (Batı)
                          </text>
                          <text
                            x={vbW - padR}
                            y={vbH - 6}
                            textAnchor="end"
                            fill="#64748b"
                            fontSize="10"
                            fontFamily="JetBrains Mono, monospace"
                          >
                            {profilePoints.length > 0
                              ? `${profilePoints[profilePoints.length - 1].distanceM.toFixed(1)} m (Doğu)`
                              : ''}
                          </text>
                        </>
                      );
                    })()}
                  </svg>

                  {profileHover && profilePoints[profileHover.idx] && (
                    <div
                      className="absolute z-30 w-60 rounded-lg border border-cyan-500/60 bg-[#07090e]/95 p-2 shadow-xl pointer-events-none"
                      style={{
                        left: Math.min(
                          Math.max(8, profileHover.px + 12),
                          (svgWrapRef.current?.clientWidth || 380) - 248
                        ),
                        top: Math.max(8, profileHover.py - 84),
                      }}
                    >
                      {profileHover.nearestAnomaly ? (
                        <>
                          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-cyan-300">
                            <span className="truncate">
                              {profileHover.nearestAnomaly.id} · {profileHover.nearestAnomaly.title}
                            </span>
                            <span className="font-mono tabular-nums text-amber-300 shrink-0">
                              {profileHover.nearestAnomaly.depthM.toFixed(2)} m
                            </span>
                          </div>
                          <p className="mt-1 text-[11px] leading-snug text-slate-200">
                            {profileHover.nearestAnomaly.shortDesc}
                          </p>
                        </>
                      ) : (
                        <div className="text-[11px] font-mono tabular-nums text-slate-300 space-y-0.5">
                          <div>Mesafe: {profilePoints[profileHover.idx].distanceM.toFixed(1)} m</div>
                          <div>
                            Tahmini Derinlik:{' '}
                            <span className="text-cyan-300">
                              {profilePoints[profileHover.idx].estimatedDepthM.toFixed(2)} m
                            </span>
                          </div>
                          <div>Yüzey Rakımı: {profilePoints[profileHover.idx].surfaceZ.toFixed(2)} m</div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="w-full h-[380px] lg:h-full min-h-[340px] rounded-lg border border-slate-800 overflow-hidden bg-[#07090e]">
              {slot3D}
            </div>
          )}
        </div>
      </aside>
    </>
  );
};
