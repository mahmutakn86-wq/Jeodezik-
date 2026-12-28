import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Maximize2, Minimize2 } from 'lucide-react';
import { ColorRampId, DetectedAnomaly, ProcessedGrid, VolumeFilterId, VoxlerPaletteId } from '../types/geo';
import { renderGeoOverlayCanvas, sampleColorRamp, sampleRampStops } from '../engine/surferPipeline';
import { VOXLER_PALETTES } from '../engine/volumeFilters';
import { hitTestAnomalyAtNormalized } from '../engine/anomalyAnalyzer';
import { getPublicModeLabel } from '../engine/localVoiceCommentary';

interface Layer2DInsetCardProps {
  grid: ProcessedGrid;
  anomalies?: DetectedAnomaly[];
  selectedAnomalyId?: string | null;
  highlightAnomalyId?: string | null;
  showAnomalyOverlays?: boolean;
  onSelectAnomaly?: (anomaly: DetectedAnomaly) => void;
  paletteId: VoxlerPaletteId;
  showContours: boolean;
  filterLabel?: string;
}

const BASE_RAMPS = new Set<ColorRampId>([
  'surfer',
  'surfer2',
  'ak1',
  'ak2',
  'ak3',
  'ak4',
  'ak5',
  'ak6',
  'ak7',
  'ak8',
  'ak9',
  'ak10',
  'topo',
  'thermal',
  'relief',
]);

export const Layer2DInsetCard: React.FC<Layer2DInsetCardProps> = ({
  grid,
  anomalies = [],
  selectedAnomalyId = null,
  highlightAnomalyId = null,
  showAnomalyOverlays = false,
  onSelectAnomaly,
  paletteId,
  showContours,
  filterLabel,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [collapsed, setCollapsed] = useState(false);

  const customStops = useMemo(() => {
    if (BASE_RAMPS.has(paletteId as ColorRampId)) return undefined;
    return VOXLER_PALETTES.find((p) => p.id === paletteId)?.stops;
  }, [paletteId]);

  const effectiveRamp: ColorRampId = BASE_RAMPS.has(paletteId as ColorRampId)
    ? (paletteId as ColorRampId)
    : 'surfer';

  const activeFocusId = highlightAnomalyId ?? selectedAnomalyId;

  useEffect(() => {
    if (collapsed) return;
    const target = canvasRef.current;
    if (!target) return;

    const plotW = 720;
    const plotH = 600;
    const barW = 20;
    const gap = 12;
    const labelW = 64;
    const pad = 10;

    const totalW = pad + plotW + gap + barW + labelW + pad;
    const totalH = pad + plotH + pad;

    const fieldCanvas = renderGeoOverlayCanvas(
      grid,
      effectiveRamp,
      showContours,
      plotW,
      plotH,
      customStops,
      true,
      1
    );

    target.width = totalW;
    target.height = totalH;
    const ctx = target.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#07090e';
    ctx.fillRect(0, 0, totalW, totalH);

    ctx.drawImage(fieldCanvas, pad, pad, plotW, plotH);

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 2;
    ctx.strokeRect(pad, pad, plotW, plotH);

    if (showAnomalyOverlays && anomalies.length > 0) {
      ctx.save();
      ctx.font = '700 15px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const a of anomalies) {
        const isFocus = a.id === activeFocusId;
        const cx = pad + a.u * plotW;
        const cy = pad + (1 - a.v) * plotH;
        const color = isFocus ? '#facc15' : '#22d3ee';

        ctx.strokeStyle = color;
        ctx.lineWidth = isFocus ? 3.2 : 2.4;
        ctx.beginPath();
        ctx.arc(cx, cy, isFocus ? 15 : 11, 0, Math.PI * 2);
        if (isFocus) {
          ctx.moveTo(cx - 22, cy);
          ctx.lineTo(cx + 22, cy);
          ctx.moveTo(cx, cy - 22);
          ctx.lineTo(cx, cy + 22);
        }
        ctx.stroke();

        const lbl = a.id;
        const bw = ctx.measureText(lbl).width + 12;
        const bh = 22;
        const bx = Math.min(pad + plotW - bw - 4, Math.max(pad + 4, cx - bw / 2));
        const by = Math.max(pad + 4, cy - (isFocus ? 20 : 16) - bh);
        ctx.fillStyle = 'rgba(7, 9, 14, 0.88)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.fillStyle = isFocus ? '#fde047' : '#e0f2fe';
        ctx.fillText(lbl, bx + bw / 2, by + bh / 2);
      }
      ctx.restore();
    }

    // Compact right-side colorbar matching 2D scale
    const barX = pad + plotW + gap;
    for (let y = 0; y < plotH; y++) {
      const t = 1 - y / Math.max(1, plotH - 1);
      const [r, g, b] = customStops
        ? sampleRampStops(t, customStops)
        : sampleColorRamp(t, effectiveRamp);
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(barX, pad + y, barW, 2);
    }
    ctx.strokeStyle = '#475569';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(barX, pad, barW, plotH);

    const { displayMinZ, displayMaxZ, unit } = grid.bounds;
    const decimals = unit === 'Δm' ? 3 : 1;
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '600 16px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    for (let i = 0; i <= 4; i++) {
      const f = i / 4;
      const val = displayMinZ + f * (displayMaxZ - displayMinZ);
      const py = pad + (1 - f) * plotH;
      const clampedY = Math.min(pad + plotH - 6, Math.max(pad + 16, py + 5));
      ctx.fillText(val.toFixed(decimals), barX + barW + 7, clampedY);
    }
  }, [grid, effectiveRamp, customStops, showContours, activeFocusId, showAnomalyOverlays, anomalies, collapsed]);

  const handleClickCanvas = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!showAnomalyOverlays || !onSelectAnomaly || !canvasRef.current || anomalies.length === 0) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const rx = (e.clientX - rect.left) / Math.max(1, rect.width);
    const ry = (e.clientY - rect.top) / Math.max(1, rect.height);

    // Plot box normalized inside total canvas (pad=10, plotW=720, totalW=836, plotH=600, totalH=620)
    const pad = 10;
    const plotW = 720;
    const plotH = 600;
    const totalW = pad + plotW + 12 + 20 + 64 + pad;
    const totalH = pad + plotH + pad;
    const u = (rx * totalW - pad) / plotW;
    const v = 1 - (ry * totalH - pad) / plotH;
    if (u < 0 || u > 1 || v < 0 || v > 1) return;

    const hit = hitTestAnomalyAtNormalized(anomalies, u, v);
    if (hit) onSelectAnomaly(hit);
  };

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        title="2B Katman Önizlemesini Aç"
        className="flex items-center gap-1.5 rounded-lg border border-slate-700/90 bg-[#0b0e17]/95 hover:border-cyan-500/60 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 shadow-xl cursor-pointer"
      >
        <Maximize2 className="w-3 h-3 text-cyan-400" />
        <span className="truncate max-w-[140px]">2B: {grid.label}</span>
      </button>
    );
  }

  return (
    <div className="w-[162px] sm:w-[210px] xl:w-[252px] rounded-lg border border-slate-700/90 bg-[#0b0e17]/95 shadow-2xl overflow-hidden backdrop-blur-sm">
      <div className="flex items-center justify-between gap-1.5 px-2 py-1 border-b border-slate-800 bg-[#0b0e17]">
        <div className="min-w-0 flex items-center gap-1">
          <span className="inline-block w-1.5 h-1.5 rounded-full bg-cyan-400 shrink-0" />
          <span className="text-[10px] sm:text-[11px] font-semibold text-slate-100 truncate">
            2B · {grid.label}
          </span>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed(true)}
          title="2B Önizlemeyi Küçült"
          className="p-0.5 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
        >
          <Minimize2 className="w-3 h-3" />
        </button>
      </div>

      <canvas
        ref={canvasRef}
        onClick={handleClickCanvas}
        title="Anomali seçmek için tıklayın"
        className="w-full h-auto block cursor-crosshair"
      />

      {filterLabel && filterLabel !== 'Nothing' && (
        <div className="px-2 py-0.5 border-t border-slate-800/80 bg-[#07090e] text-[9px] font-mono text-cyan-300 truncate">
          Mod: {getPublicModeLabel(filterLabel as VolumeFilterId)}
        </div>
      )}
    </div>
  );
};
