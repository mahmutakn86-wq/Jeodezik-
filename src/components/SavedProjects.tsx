import { FolderOpen, Plus, Trash2 } from 'lucide-react';
import type { SavedProject } from '../lib/storage';

interface SavedProjectsProps {
  projects: SavedProject[];
  onSaveCurrent: () => void;
  onLoad: (project: SavedProject) => void;
  onDelete: (id: string) => void;
}

export function SavedProjects({
  projects,
  onSaveCurrent,
  onLoad,
  onDelete,
}: SavedProjectsProps) {
  return (
    <div className="flex flex-col h-full bg-[#07090e]">
      <div className="flex items-center justify-between gap-3 px-4 py-3 bg-[#0e131d] border-b border-[#1e293b]">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Kayıtlı Projeler</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Sık kullandığınız saha ızgarası parametrelerini tarayıcınızda saklayın ve tek tıkla yükleyin.
          </p>
        </div>

        <button
          type="button"
          onClick={onSaveCurrent}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-[#07090e] bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Mevcut Ayarları Kaydet</span>
        </button>
      </div>

      <div className="flex-1 overflow-auto p-4 sm:p-6">
        {projects.length === 0 ? (
          <div className="max-w-md mx-auto mt-12 text-center border border-dashed border-[#334155] rounded-md px-6 py-10">
            <FolderOpen className="w-7 h-7 text-slate-500 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-200">Henüz kayıtlı proje yok</p>
            <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
              Mevcut merkez koordinatları, alan boyutunu ve adım aralığını kaydetmek için yukarıdaki düğmeyi kullanın.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-[#1e293b] border border-[#1e293b] rounded-md bg-[#0e131d] overflow-hidden">
            {projects.map((proj) => (
              <div
                key={proj.id}
                className="flex flex-wrap items-center justify-between gap-4 px-4 py-3.5 hover:bg-[#141b29]/70 transition-colors"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-100 truncate">
                      {proj.config.name}
                    </span>
                    <span className="text-xs text-slate-500 font-mono">
                      · {proj.savedAt}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-xs font-mono tabular-nums text-slate-400">
                    <span>
                      {proj.config.centerLat.toFixed(6)}, {proj.config.centerLng.toFixed(6)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{proj.areaM2.toLocaleString('tr-TR', { maximumFractionDigits: 1 })} m²</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      Adım {proj.config.stepX}×{proj.config.stepY} m
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>Azimut {proj.config.azimuthDeg}°</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-cyan-400">
                      {proj.pointCount.toLocaleString('tr-TR')} nokta
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onLoad(proj)}
                    className="px-3 py-1.5 text-xs font-semibold text-amber-400 bg-[#141b29] hover:bg-[#1b2538] border border-[#334155] rounded transition-colors whitespace-nowrap cursor-pointer"
                  >
                    Yükle
                  </button>
                  <button
                    type="button"
                    onClick={() => onDelete(proj.id)}
                    title="Projeyi Sil"
                    className="p-1.5 text-slate-400 hover:text-rose-400 hover:bg-[#1b2538] rounded transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
