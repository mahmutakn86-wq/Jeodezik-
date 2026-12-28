import React, { useEffect, useRef } from 'react';
import { Layers } from 'lucide-react';
import { ProcessedGrid, SurferBackgroundSuite } from '../types/geo';
import { renderGeoOverlayCanvas, SURFER_12_PALETTES } from '../engine/surferPipeline';

interface Layers12VisualizerProps {
  suite: SurferBackgroundSuite | null;
  modeGroup: 'mod1' | 'mod2';
  onModeGroupChange: (mode: 'mod1' | 'mod2') => void;
  showContours: boolean;
  removeAxes: boolean;
  selectedFormatId: string;
  onSelectFormat: (formatId: string, inspect2D?: boolean) => void;
}

interface CellCanvasProps {
  grid: ProcessedGrid;
  paletteIndex: number;
  showContours: boolean;
  removeAxes: boolean;
  isSelected: boolean;
  onClick: () => void;
}

const LayerCellCanvas: React.FC<CellCanvasProps> = ({
  grid,
  paletteIndex,
  showContours,
  removeAxes,
  isSelected,
  onClick,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const palette = SURFER_12_PALETTES[paletteIndex];

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !palette) return;
    const rendered = renderGeoOverlayCanvas(
      grid,
      'surfer',
      showContours,
      1200,
      1000,
      palette.stops,
      palette.shade
    );
    canvas.width = rendered.width;
    canvas.height = rendered.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(rendered, 0, 0);
  }, [grid, palette, showContours]);

  return (
    <button
      type="button"
      onClick={onClick}
      title={`${palette.title} · ${grid.label}`}
      className={`group relative flex flex-col overflow-hidden rounded bg-white transition-all cursor-pointer text-left ${
        isSelected
          ? 'ring-2 ring-cyan-500 shadow-lg'
          : 'ring-1 ring-slate-300/80 hover:ring-cyan-400'
      }`}
    >
      <canvas ref={canvasRef} className="w-full h-auto block aspect-[6/5]" />
      {!removeAxes && (
        <div className="flex items-center justify-between gap-1 px-2 py-1 bg-slate-950/90 text-[10px] font-mono text-slate-200 border-t border-slate-800">
          <span className="truncate">{palette.title}</span>
          <span className="text-cyan-400 shrink-0">{grid.id.toUpperCase()}</span>
        </div>
      )}
    </button>
  );
};

export const Layers12Visualizer: React.FC<Layers12VisualizerProps> = ({
  suite,
  modeGroup,
  onModeGroupChange,
  showContours,
  removeAxes,
  selectedFormatId,
  onSelectFormat,
}) => {
  if (!suite) {
    return (
      <div className="flex-1 w-full h-full min-h-[380px] flex flex-col items-center justify-center bg-[#07090e] text-slate-400 p-6 text-center">
        <Layers className="w-8 h-8 text-slate-600 mb-3" />
        <p className="text-sm font-medium text-slate-300">12 Katmanlı Analiz Matrisi Hazır</p>
        <p className="text-xs text-slate-500 mt-1 max-w-md">
          Otomatik işlem başlatıldığında veya dosya seçildiğinde 4×3 (12 katman) yeraltı anomali matrisi burada görüntülenir.
        </p>
      </div>
    );
  }

  const offset = modeGroup === 'mod2' ? 3 : 0;
  const grids = [
    suite.formats[offset],
    suite.formats[offset + 1],
    suite.formats[offset + 2],
  ];

  return (
    <div className="flex-1 w-full h-full min-h-[380px] flex flex-col bg-[#07090e] overflow-hidden">
      <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-slate-800/80 bg-[#0b0e17]/70">
        <div className="flex items-center gap-2 text-xs text-slate-300">
          <span className="font-semibold text-slate-100">12 Katmanlı Analiz Matrisi</span>
          <span className="text-[11px] text-slate-500 hidden md:inline">
            · Detay için katmana tıklayın
          </span>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#07090e] border border-slate-800">
            <button
              type="button"
              onClick={() => onModeGroupChange('mod1')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                modeGroup === 'mod1'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              MOD 1
            </button>
            <button
              type="button"
              onClick={() => onModeGroupChange('mod2')}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                modeGroup === 'mod2'
                  ? 'bg-cyan-500 text-slate-950 font-semibold'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              MOD 2
            </button>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-3 sm:p-4 flex items-start justify-center bg-[#111622]">
        <div className="w-full max-w-[920px] bg-white rounded-md p-2.5 sm:p-3.5 shadow-2xl">
          <div className="grid grid-cols-3 gap-2 sm:gap-3">
            {[0, 1, 2, 3].map((row) =>
              [0, 1, 2].map((col) => {
                const grid = grids[col];
                const paletteIndex = row * 3 + col;
                if (!grid) return null;
                return (
                  <LayerCellCanvas
                    key={`${grid.id}_${paletteIndex}`}
                    grid={grid}
                    paletteIndex={paletteIndex}
                    showContours={showContours}
                    removeAxes={removeAxes}
                    isSelected={selectedFormatId === grid.id}
                    onClick={() => onSelectFormat(grid.id, true)}
                  />
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
