import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from 'react';
import {
  Camera,
  Maximize2,
  Minus,
  Plus,
  RotateCcw,
} from 'lucide-react';
import {
  elevationColor,
  rotateXY,
  safeFileName,
  type GridPoint,
  type SurveyGrid,
} from '../lib/geodesy';
import { triggerBlobDownload, type CoordOrder } from '../lib/exporters';

export interface GridCanvasHandle {
  exportPng: () => string | null;
  resetView: () => void;
}

interface GridCanvasProps {
  grid: SurveyGrid;
  coordOrder?: CoordOrder;
  viewSwitcher?: React.ReactNode;
  onNotify?: (message: string) => void;
}

interface LayerState {
  lines: boolean;
  points: boolean;
  boundary: boolean;
  crosshair: boolean;
  labels: boolean;
}

interface HoverInfo {
  point: GridPoint | null;
  eastM: number;
  northM: number;
  px: number;
  py: number;
}

function chooseNiceScaleMeters(pxPerMeter: number): { meters: number; pixels: number } {
  const targetPx = 110;
  const rawMeters = targetPx / Math.max(pxPerMeter, 1e-6);
  const candidates = [0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];
  let best = candidates[0];
  for (const c of candidates) {
    if (c <= rawMeters * 1.25) {
      best = c;
    }
  }
  return { meters: best, pixels: best * pxPerMeter };
}

export const GridCanvas = forwardRef<GridCanvasHandle, GridCanvasProps>(
  function GridCanvas({ grid, coordOrder = 'lngLat', viewSwitcher, onNotify }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const [size, setSize] = useState<{ w: number; h: number }>({ w: 800, h: 520 });
    const [zoom, setZoom] = useState<number>(1.0);
    const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
    const [layers, setLayers] = useState<LayerState>({
      lines: true,
      points: true,
      boundary: true,
      crosshair: true,
      labels: true,
    });
    const [hover, setHover] = useState<HoverInfo | null>(null);
    const [isDragging, setIsDragging] = useState(false);

    const dragRef = useRef<{
      active: boolean;
      startX: number;
      startY: number;
      originPanX: number;
      originPanY: number;
    }>({ active: false, startX: 0, startY: 0, originPanX: 0, originPanY: 0 });

    const transformRef = useRef<{ cx: number; cy: number; scale: number }>({
      cx: 400,
      cy: 260,
      scale: 1,
    });

    const resetView = useCallback(() => {
      setZoom(1.0);
      setPan({ x: 0, y: 0 });
    }, []);

    const exportPng = useCallback((): string | null => {
      const canvas = canvasRef.current;
      if (!canvas) return null;
      const filename = `${safeFileName(grid.config.name)}_Onizleme.png`;
      canvas.toBlob((blob) => {
        if (blob) {
          triggerBlobDownload(blob, filename);
          onNotify?.(`PNG görüntüsü indirildi: ${filename}`);
        }
      }, 'image/png');
      return filename;
    }, [grid.config.name, onNotify]);

    useImperativeHandle(ref, () => ({ exportPng, resetView }), [exportPng, resetView]);

    // Observe container resize accurately
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = Math.max(240, Math.floor(entry.contentRect.width));
          const h = Math.max(260, Math.floor(entry.contentRect.height));
          setSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
        }
      });
      observer.observe(el);
      return () => observer.disconnect();
    }, []);

    // Draw high-DPI plot
    useEffect(() => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const { w, h } = size;

      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Deep obsidian technical viewport background
      ctx.fillStyle = '#060a12';
      ctx.fillRect(0, 0, w, h);

      // Calculate scale from corners
      let minE = Infinity;
      let maxE = -Infinity;
      let minN = Infinity;
      let maxN = -Infinity;
      for (const [e, n] of grid.corners) {
        if (e < minE) minE = e;
        if (e > maxE) maxE = e;
        if (n < minN) minN = n;
        if (n > maxN) maxN = n;
      }
      const spanE = Math.max(1.0, maxE - minE);
      const spanN = Math.max(1.0, maxN - minN);
      const pad = 64;
      const baseScale = Math.min((w - 2 * pad) / spanE, (h - 2 * pad) / spanN);
      const scale = Math.max(0.05, baseScale * zoom);
      const cx = w / 2 + pan.x;
      const cy = h / 2 + pan.y;

      transformRef.current = { cx, cy, scale };

      const toPx = (e: number, n: number): [number, number] => [cx + e * scale, cy - n * scale];

      // Subtle background coordinate grid
      const bgStep = 44;
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const startX = ((cx % bgStep) + bgStep) % bgStep;
      const startY = ((cy % bgStep) + bgStep) % bgStep;
      for (let gx = startX; gx < w; gx += bgStep) {
        ctx.moveTo(gx + 0.5, 0);
        ctx.lineTo(gx + 0.5, h);
      }
      for (let gy = startY; gy < h; gy += bgStep) {
        ctx.moveTo(0, gy + 0.5);
        ctx.lineTo(w, gy + 0.5);
      }
      ctx.stroke();

      // Parallel survey scan lines
      if (layers.lines && grid.parallelLines.length > 0) {
        const lineStride = Math.max(1, Math.floor(grid.parallelLines.length / 180));
        ctx.strokeStyle = 'rgba(6, 182, 212, 0.55)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i < grid.parallelLines.length; i += lineStride) {
          const [p1, p2] = grid.parallelLines[i];
          const [x1, y1] = toPx(p1[0], p1[1]);
          const [x2, y2] = toPx(p2[0], p2[1]);
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
        }
        ctx.stroke();
      }

      // Outer survey boundary polygon
      if (layers.boundary && grid.corners.length === 4) {
        ctx.beginPath();
        grid.corners.forEach(([e, n], i) => {
          const [px, py] = toPx(e, n);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        });
        ctx.closePath();
        ctx.fillStyle = 'rgba(245, 158, 11, 0.035)';
        ctx.fill();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Survey grid points colored by elevation
      if (layers.points && grid.points.length > 0) {
        const ptStride = Math.max(1, Math.floor(grid.points.length / 2600));
        const visibleCount = Math.ceil(grid.points.length / ptStride);
        const radius = visibleCount < 500 ? 2.6 : visibleCount < 1400 ? 1.9 : 1.35;
        const { zMin, zMax } = grid;
        const flatColor = Math.abs(zMax - zMin) <= 1e-6;

        if (flatColor) {
          ctx.fillStyle = '#22d3ee';
          ctx.beginPath();
          for (let i = 0; i < grid.points.length; i += ptStride) {
            const p = grid.points[i];
            const [px, py] = toPx(p.eastM, p.northM);
            ctx.moveTo(px + radius, py);
            ctx.arc(px, py, radius, 0, Math.PI * 2);
          }
          ctx.fill();
        } else {
          for (let i = 0; i < grid.points.length; i += ptStride) {
            const p = grid.points[i];
            const [px, py] = toPx(p.eastM, p.northM);
            ctx.fillStyle = elevationColor(p.z, zMin, zMax);
            ctx.beginPath();
            ctx.arc(px, py, radius, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      // Center crosshair axes
      if (layers.crosshair) {
        ctx.save();
        ctx.strokeStyle = 'rgba(239, 68, 68, 0.85)';
        ctx.lineWidth = 1.4;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        for (const [p1, p2] of grid.crosshair) {
          const [x1, y1] = toPx(p1[0], p1[1]);
          const [x2, y2] = toPx(p2[0], p2[1]);
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
        }
        ctx.stroke();
        ctx.restore();
      }

      // Center origin marker
      const [ox, oy] = toPx(0, 0);
      ctx.beginPath();
      ctx.arc(ox, oy, 5, 0, Math.PI * 2);
      ctx.fillStyle = '#f59e0b';
      ctx.fill();
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = '#060a12';
      ctx.stroke();

      // Labels (corners & center)
      if (layers.labels) {
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.fillStyle = '#fbbf24';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillText('MERKEZ', ox + 8, oy - 6);

        ctx.font = '500 9.5px "JetBrains Mono", monospace';
        ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
        const cornerLabels = ['K1 (GB)', 'K2 (GD)', 'K3 (KD)', 'K4 (KB)'];
        grid.corners.forEach(([e, n], idx) => {
          const [px, py] = toPx(e, n);
          const dx = e >= 0 ? 6 : -6;
          const dy = n >= 0 ? -6 : 13;
          ctx.textAlign = e >= 0 ? 'left' : 'right';
          ctx.textBaseline = 'alphabetic';
          ctx.fillText(cornerLabels[idx], px + dx, py + dy);
        });
      }

      // Hovered point highlight reticle
      if (hover?.point) {
        const [hx, hy] = toPx(hover.point.eastM, hover.point.northM);
        ctx.save();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(hx, hy, 7, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = 'rgba(251, 191, 36, 0.35)';
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, 0);
        ctx.lineTo(hx, h);
        ctx.moveTo(0, hy);
        ctx.lineTo(w, hy);
        ctx.stroke();
        ctx.restore();
      }

      // North Arrow Compass (Top Right)
      const nx = w - 40;
      const ny = 42;
      ctx.save();
      ctx.beginPath();
      ctx.arc(nx, ny, 21, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(14, 19, 29, 0.9)';
      ctx.fill();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // North shaft
      ctx.strokeStyle = '#06b6d4';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(nx, ny + 11);
      ctx.lineTo(nx, ny - 10);
      ctx.stroke();
      // Arrowhead
      ctx.fillStyle = '#06b6d4';
      ctx.beginPath();
      ctx.moveTo(nx, ny - 14);
      ctx.lineTo(nx - 4.5, ny - 5);
      ctx.lineTo(nx + 4.5, ny - 5);
      ctx.closePath();
      ctx.fill();
      ctx.font = '700 9px "IBM Plex Sans", sans-serif';
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('K', nx, ny + 1);

      if (Math.abs(grid.config.azimuthDeg) > 0.01) {
        ctx.font = '500 9px "JetBrains Mono", monospace';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(`${grid.config.azimuthDeg.toFixed(1)}°`, nx, ny + 25);
      }
      ctx.restore();

      // Top-left title stamp (useful when exported as PNG)
      ctx.save();
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(
        `${grid.config.name} · ${grid.widthM.toFixed(1)}×${grid.heightM.toFixed(1)} m · ${grid.cols}×${grid.rows}`,
        14,
        14
      );
      ctx.font = '400 10px "JetBrains Mono", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(
        `Merkez: ${grid.config.centerLat.toFixed(6)}, ${grid.config.centerLng.toFixed(6)} · Azimut: ${grid.config.azimuthDeg.toFixed(1)}°`,
        14,
        30
      );
      ctx.restore();

      // Metric Scale Bar (Bottom Left)
      const scaleBar = chooseNiceScaleMeters(scale);
      const sx = 16;
      const sy = h - 22;
      ctx.save();
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx, sy - 5);
      ctx.lineTo(sx, sy);
      ctx.lineTo(sx + scaleBar.pixels, sy);
      ctx.lineTo(sx + scaleBar.pixels, sy - 5);
      ctx.stroke();
      ctx.font = '500 10px "JetBrains Mono", monospace';
      ctx.fillStyle = '#cbd5e1';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(`${scaleBar.meters} m`, sx, sy - 7);
      ctx.restore();

      // Elevation legend bar (Bottom Right)
      const legW = 150;
      const legH = 8;
      const lx = w - legW - 16;
      const ly = h - 26;
      ctx.save();
      const hasRange = Math.abs(grid.zMax - grid.zMin) > 1e-6;
      const grad = ctx.createLinearGradient(lx, 0, lx + legW, 0);
      if (hasRange) {
        grad.addColorStop(0.0, 'rgb(37,99,235)');
        grad.addColorStop(0.25, 'rgb(6,182,212)');
        grad.addColorStop(0.5, 'rgb(16,185,129)');
        grad.addColorStop(0.75, 'rgb(245,158,11)');
        grad.addColorStop(1.0, 'rgb(239,68,68)');
      } else {
        grad.addColorStop(0.0, '#22d3ee');
        grad.addColorStop(1.0, '#22d3ee');
      }
      ctx.fillStyle = grad;
      ctx.fillRect(lx, ly, legW, legH);
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 1;
      ctx.strokeRect(lx + 0.5, ly + 0.5, legW - 1, legH - 1);

      ctx.font = '500 9.5px "JetBrains Mono", monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left';
      ctx.fillText(`${grid.zMin.toFixed(1)} m`, lx, ly - 4);
      ctx.textAlign = 'right';
      ctx.fillText(`${grid.zMax.toFixed(1)} m`, lx + legW, ly - 4);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#64748b';
      ctx.fillText(hasRange ? 'Kot (Z)' : 'Sabit Kot', lx + legW / 2, ly - 4);
      ctx.restore();
    }, [grid, size, zoom, pan, layers, hover]);

    const handleWheel = (e: ReactWheelEvent<HTMLCanvasElement>) => {
      e.preventDefault();
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      const factor = e.deltaY < 0 ? 1.16 : 0.86;
      const nextZoom = Math.max(0.25, Math.min(18, zoom * factor));
      const ratio = nextZoom / zoom;

      // Zoom towards pointer position
      const dxFromCenter = mx - (size.w / 2 + pan.x);
      const dyFromCenter = my - (size.h / 2 + pan.y);
      setPan({
        x: pan.x - dxFromCenter * (ratio - 1),
        y: pan.y - dyFromCenter * (ratio - 1),
      });
      setZoom(nextZoom);
    };

    const handlePointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
      if (e.button !== 0) return;
      dragRef.current = {
        active: true,
        startX: e.clientX,
        startY: e.clientY,
        originPanX: pan.x,
        originPanY: pan.y,
      };
      setIsDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
    };

    const handlePointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;

      if (dragRef.current.active) {
        setPan({
          x: dragRef.current.originPanX + (e.clientX - dragRef.current.startX),
          y: dragRef.current.originPanY + (e.clientY - dragRef.current.startY),
        });
      }

      const { cx, cy, scale } = transformRef.current;
      if (scale <= 0) return;
      const eastM = (px - cx) / scale;
      const northM = (cy - py) / scale;

      // Exact inverse azimuth rotation to find nearest grid node in O(1)
      const [lx, ly] = rotateXY(eastM, northM, -grid.config.azimuthDeg);
      const spanX = (grid.cols - 1) * grid.config.stepX;
      const spanY = (grid.rows - 1) * grid.config.stepY;
      const cIdx = Math.round((lx + spanX / 2.0) / grid.config.stepX);
      const rIdx = Math.round((ly + spanY / 2.0) / grid.config.stepY);

      if (cIdx >= 0 && cIdx < grid.cols && rIdx >= 0 && rIdx < grid.rows) {
        const pt = grid.points[rIdx * grid.cols + cIdx] ?? null;
        setHover({ point: pt, eastM, northM, px, py });
      } else {
        setHover({ point: null, eastM, northM, px, py });
      }
    };

    const handlePointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
      dragRef.current.active = false;
      setIsDragging(false);
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    };

    const toggleLayer = (key: keyof LayerState) => {
      setLayers((prev) => ({ ...prev, [key]: !prev[key] }));
    };

    const layerButtons: Array<{ key: keyof LayerState; label: string }> = [
      { key: 'lines', label: 'Hatlar' },
      { key: 'points', label: 'Noktalar' },
      { key: 'boundary', label: 'Sınır' },
      { key: 'crosshair', label: 'Eksen' },
      { key: 'labels', label: 'Etiketler' },
    ];

    return (
      <div className="flex flex-col h-full min-h-[420px] bg-[#060a12]">
        {/* Top HUD Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#0e131d] border-b border-[#1e293b]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {viewSwitcher}
            {/* Live Coordinate Readout */}
            <div className="hidden sm:block min-w-0 flex-1 font-mono text-[11px] tabular-nums text-cyan-400 truncate pl-1">
              {hover?.point ? (
                <span>
                  <span className="text-amber-400 font-semibold">{hover.point.pid}</span>
                  {' · '}
                  Lokal ({hover.point.localX.toFixed(1)}, {hover.point.localY.toFixed(1)}) m
                  {' · '}
                  {coordOrder === 'lngLat'
                    ? `${hover.point.lng.toFixed(6)}, ${hover.point.lat.toFixed(6)}`
                    : `${hover.point.lat.toFixed(6)}, ${hover.point.lng.toFixed(6)}`}
                  {' · '}
                  UTM {hover.point.utmZone} {hover.point.easting.toFixed(1)}E {hover.point.northing.toFixed(1)}N
                  {' · '}
                  <span className="text-slate-100">Z: {hover.point.z.toFixed(2)} m</span>
                </span>
              ) : hover ? (
                <span className="text-slate-400">
                  İmleç: Doğu {hover.eastM.toFixed(1)} m · Kuzey {hover.northM.toFixed(1)} m
                </span>
              ) : (
                <span className="text-slate-400">
                  Yakınlaştırmak için tekerlek, kaydırmak için sürükleyin, sıfırlamak için çift tıklayın.
                </span>
              )}
            </div>
          </div>

          {/* Layer Toggles + Zoom Controls */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden xl:flex items-center gap-1 p-0.5 bg-[#07090e] border border-[#1e293b] rounded">
              {layerButtons.map(({ key, label }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => toggleLayer(key)}
                  className={`px-2 py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    layers[key]
                      ? 'bg-[#1b2538] text-slate-100'
                      : 'text-slate-500 hover:text-slate-300'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-0.5 bg-[#07090e] border border-[#1e293b] rounded p-0.5">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))}
                title="Uzaklaştır"
                className="p-1.5 text-slate-300 hover:text-white hover:bg-[#1b2538] rounded-sm transition-colors cursor-pointer"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <span className="px-1.5 text-[11px] font-mono tabular-nums text-slate-300 min-w-[44px] text-center select-none">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(18, z * 1.25))}
                title="Yakınlaştır"
                className="p-1.5 text-slate-300 hover:text-white hover:bg-[#1b2538] rounded-sm transition-colors cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={resetView}
                title="Görünümü Sıfırla"
                className="p-1.5 text-slate-300 hover:text-white hover:bg-[#1b2538] rounded-sm transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={resetView}
                title="Ekrana Sığdır"
                className="hidden sm:inline-flex p-1.5 text-slate-300 hover:text-white hover:bg-[#1b2538] rounded-sm transition-colors cursor-pointer"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={exportPng}
              title="Önizleme Görüntüsünü PNG İndir"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 bg-[#141b29] hover:bg-[#1b2538] border border-[#1e293b] rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5 text-amber-400" />
              <span className="hidden sm:inline">PNG</span>
            </button>
          </div>
        </div>

        {/* Interactive Canvas Stage */}
        <div
          ref={containerRef}
          className="relative flex-1 min-h-[320px] w-full overflow-hidden select-none"
        >
          <canvas
            ref={canvasRef}
            onWheel={handleWheel}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerLeave={() => {
              if (!dragRef.current.active) setHover(null);
            }}
            onDoubleClick={resetView}
            style={{ width: `${size.w}px`, height: `${size.h}px` }}
            className={`block touch-none ${isDragging ? 'cursor-grabbing' : 'cursor-crosshair'}`}
          />
        </div>

        {/* Layer toggles on smaller screens */}
        <div className="flex xl:hidden items-center gap-1 px-3 py-1.5 bg-[#0e131d] border-t border-[#1e293b] overflow-x-auto">
          <span className="text-[11px] text-slate-500 mr-1 shrink-0">Katmanlar:</span>
          {layerButtons.map(({ key, label }) => (
            <button
              key={key}
              type="button"
              onClick={() => toggleLayer(key)}
              className={`px-2 py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                layers[key]
                  ? 'bg-[#1b2538] text-slate-100'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
    );
  }
);
