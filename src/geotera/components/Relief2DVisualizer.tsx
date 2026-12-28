import React, { useEffect, useRef, useState } from 'react';
import { ColorRampId, DetectedAnomaly, ProcessedGrid } from '../types/geo';
import { renderHighRes2DReliefCanvas } from '../engine/surferPipeline';
import { hitTestAnomalyAtNormalized } from '../engine/anomalyAnalyzer';

interface Relief2DVisualizerProps {
  grid: ProcessedGrid | null;
  anomalies?: DetectedAnomaly[];
  selectedAnomalyId?: string | null;
  showAnomalyOverlays?: boolean;
  onSelectAnomaly?: (anomaly: DetectedAnomaly) => void;
  colorRamp: ColorRampId;
  showContours: boolean;
  removeAxes: boolean;
  title?: string;
}

export const Relief2DVisualizer: React.FC<Relief2DVisualizerProps> = ({
  grid,
  anomalies = [],
  selectedAnomalyId = null,
  showAnomalyOverlays = false,
  onSelectAnomaly,
  colorRamp,
  showContours,
  removeAxes,
  title,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [probe, setProbe] = useState<{
    x: number;
    y: number;
    z: number;
    anomaly: DetectedAnomaly | null;
    px: number;
    py: number;
  } | null>(null);

  useEffect(() => {
    if (!showAnomalyOverlays) {
      setProbe((prev) => (prev && prev.anomaly ? { ...prev, anomaly: null } : prev));
    }
  }, [showAnomalyOverlays]);

  useEffect(() => {
    const target = canvasRef.current;
    if (!target || !grid) return;

    const rendered = renderHighRes2DReliefCanvas({
      grid,
      rampId: colorRamp,
      showContours,
      removeAxes,
      title: title || grid.label.toUpperCase(),
      width: 2400,
      height: 1800,
    });

    target.width = rendered.width;
    target.height = rendered.height;
    const ctx = target.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, target.width, target.height);
      ctx.drawImage(rendered, 0, 0);

      if (showAnomalyOverlays && anomalies.length > 0) {
        const mL = removeAxes ? Math.round(target.width * 0.04) : Math.round(target.width * 0.11);
        const mR = removeAxes ? Math.round(target.width * 0.04) : Math.round(target.width * 0.155);
        const mT = removeAxes ? Math.round(target.height * 0.05) : Math.round(target.height * 0.1);
        const mB = removeAxes ? Math.round(target.height * 0.05) : Math.round(target.height * 0.11);
        const plotW = target.width - mL - mR;
        const plotH = target.height - mT - mB;

        ctx.save();
        ctx.font = '700 22px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        for (const a of anomalies) {
          const isSel = a.id === selectedAnomalyId;
          const cx = mL + a.u * plotW;
          const cy = mT + (1 - a.v) * plotH;
          const ringColor = isSel ? '#facc15' : '#22d3ee';

          ctx.fillStyle = 'rgba(7, 9, 14, 0.55)';
          ctx.beginPath();
          ctx.arc(cx, cy, isSel ? 18 : 14, 0, Math.PI * 2);
          ctx.fill();

          ctx.strokeStyle = ringColor;
          ctx.lineWidth = isSel ? 4 : 3;
          ctx.beginPath();
          ctx.arc(cx, cy, isSel ? 18 : 14, 0, Math.PI * 2);
          if (isSel) {
            ctx.moveTo(cx - 26, cy);
            ctx.lineTo(cx + 26, cy);
            ctx.moveTo(cx, cy - 26);
            ctx.lineTo(cx, cy + 26);
          }
          ctx.stroke();

          const labelText = `${a.id} ${a.depthM.toFixed(1)}m`;
          const tw = ctx.measureText(labelText).width;
          const bw = tw + 18;
          const bh = 32;
          const bx = Math.max(mL + 4, Math.min(mL + plotW - bw - 4, cx - bw / 2));
          const by = Math.max(mT + 4, cy - (isSel ? 24 : 20) - bh);

          ctx.fillStyle = 'rgba(7, 9, 14, 0.86)';
          ctx.beginPath();
          ctx.roundRect(bx, by, bw, bh, 6);
          ctx.fill();
          ctx.strokeStyle = ringColor;
          ctx.lineWidth = 2;
          ctx.stroke();

          ctx.fillStyle = isSel ? '#fef08a' : '#e0f2fe';
          ctx.fillText(labelText, bx + bw / 2, by + bh / 2);
        }
        ctx.restore();
      }
    }
  }, [grid, anomalies, selectedAnomalyId, showAnomalyOverlays, colorRamp, showContours, removeAxes, title]);

  const mapPointerToGrid = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!grid || !canvasRef.current || !containerRef.current) return null;
    const rect = canvasRef.current.getBoundingClientRect();
    const contRect = containerRef.current.getBoundingClientRect();
    const rx = (e.clientX - rect.left) / Math.max(1, rect.width);
    const ry = (e.clientY - rect.top) / Math.max(1, rect.height);

    const mL = removeAxes ? 0.04 : 0.11;
    const mR = removeAxes ? 0.04 : 0.155;
    const mT = removeAxes ? 0.05 : 0.1;
    const mB = removeAxes ? 0.05 : 0.11;

    const u = (rx - mL) / (1 - mL - mR);
    const v = 1 - (ry - mT) / (1 - mT - mB);
    if (u < 0 || u > 1 || v < 0 || v > 1) return null;

    const c = Math.min(grid.cols - 1, Math.max(0, Math.round(u * (grid.cols - 1))));
    const r = Math.min(grid.rows - 1, Math.max(0, Math.round(v * (grid.rows - 1))));
    const z = grid.values[r * grid.cols + c];
    const x = grid.bounds.minX + u * (grid.bounds.maxX - grid.bounds.minX);
    const y = grid.bounds.minY + v * (grid.bounds.maxY - grid.bounds.minY);
    const anomaly = showAnomalyOverlays ? hitTestAnomalyAtNormalized(anomalies, u, v) : null;
    return {
      x,
      y,
      z,
      anomaly,
      px: e.clientX - contRect.left,
      py: e.clientY - contRect.top,
    };
  };

  if (!grid) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center w-full h-full min-h-[380px] bg-[#07090e] text-slate-400 p-6 text-center">
        <p className="text-sm font-medium text-slate-300">2B Görünüm Hazır</p>
        <p className="text-xs text-slate-500 mt-1 max-w-md">
          Sol panelden koordinat analizi başlatın veya harita araçlarındaki klasör simgesinden bir .DAT / .CSV / .KML dosyası seçin.
        </p>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className="relative flex-1 w-full h-full min-h-[380px] bg-[#07090e] flex items-center justify-center p-2 sm:p-3 overflow-hidden"
    >
      <canvas
        ref={canvasRef}
        onPointerMove={(e) => setProbe(mapPointerToGrid(e))}
        onPointerLeave={() => setProbe(null)}
        onClick={(e) => {
          const hit = mapPointerToGrid(e);
          setProbe(hit);
          if (showAnomalyOverlays && hit?.anomaly && onSelectAnomaly) onSelectAnomaly(hit.anomaly);
        }}
        className="max-w-full max-h-full w-auto h-auto object-contain cursor-crosshair rounded border border-slate-800/80"
      />

      {probe?.anomaly && showAnomalyOverlays && (
        <div
          className="absolute z-30 w-64 rounded-lg border border-cyan-500/60 bg-[#0b0e17]/95 p-2.5 shadow-xl pointer-events-none"
          style={{
            left: Math.min(Math.max(8, probe.px + 14), (containerRef.current?.clientWidth || 400) - 268),
            top: Math.max(8, probe.py - 84),
          }}
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-cyan-300">
            <span className="truncate">
              {probe.anomaly.id} · {probe.anomaly.title}
            </span>
            <span className="font-mono tabular-nums text-amber-300 shrink-0">
              {probe.anomaly.depthM.toFixed(2)} m
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-400">
            Alan {probe.anomaly.areaM2.toFixed(1)} m² · Band{' '}
            {probe.anomaly.depthMinM.toFixed(1)}–{probe.anomaly.depthMaxM.toFixed(1)} m
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-200">{probe.anomaly.shortDesc}</p>
        </div>
      )}

      {probe && (
        <div className="absolute bottom-3 left-3 bg-[#0b0e17]/95 border border-slate-800 rounded-lg px-3 py-1.5 text-xs font-mono tabular-nums text-slate-200 pointer-events-none">
          <span className="text-slate-400">{grid.bounds.isGeographic ? 'LON ' : 'X '}</span>
          {grid.bounds.isGeographic ? `${probe.x.toFixed(6)}°` : probe.x.toFixed(2)}
          <span className="text-slate-600 mx-2">·</span>
          <span className="text-slate-400">{grid.bounds.isGeographic ? 'LAT ' : 'Y '}</span>
          {grid.bounds.isGeographic ? `${probe.y.toFixed(6)}°` : probe.y.toFixed(2)}
          <span className="text-slate-600 mx-2">·</span>
          <span className="text-cyan-400 font-semibold">
            {grid.bounds.unit === 'Δm' ? 'ΔZ ' : 'Z '}
            {probe.z.toFixed(grid.bounds.unit === 'Δm' ? 4 : 2)} {grid.bounds.unit}
          </span>
        </div>
      )}
    </div>
  );
};
