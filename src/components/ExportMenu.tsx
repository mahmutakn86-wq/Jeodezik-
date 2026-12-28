import { useEffect, useRef, useState } from 'react';
import { Archive, ChevronDown, Download, Image as ImageIcon } from 'lucide-react';
import { EXPORT_FORMATS, type ExportFormatId } from '../lib/exporters';

interface ExportMenuProps {
  onDownloadFormat: (format: ExportFormatId) => void;
  onDownloadZip: () => void;
  onDownloadPng: () => void;
  isZipping?: boolean;
}

export function ExportMenu({
  onDownloadFormat,
  onDownloadZip,
  onDownloadPng,
  isZipping = false,
}: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleEsc);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-[#07090e] bg-amber-500 hover:bg-amber-400 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
      >
        <Download className="w-3.5 h-3.5" />
        <span>Kaydet / İndir</span>
        <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-72 bg-[#0e131d] border border-[#334155] rounded-md shadow-2xl shadow-black/60 z-50 overflow-hidden">
          <div className="px-3 py-2 border-b border-[#1e293b] text-[11px] font-medium text-slate-400">
            Tüm Desteklenen Formatlar
          </div>

          <div className="py-1">
            {EXPORT_FORMATS.map((fmt) => (
              <button
                key={fmt.id}
                type="button"
                onClick={() => {
                  onDownloadFormat(fmt.id);
                  setOpen(false);
                }}
                className="w-full flex items-start gap-2.5 px-3 py-2 text-left hover:bg-[#1b2538] transition-colors cursor-pointer"
              >
                <span className="font-mono text-[11px] font-semibold text-amber-400 w-10 shrink-0 pt-0.5">
                  {fmt.ext}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-medium text-slate-100 leading-tight">
                    {fmt.label.replace(/^\.[A-Z]+\s*/, '')}
                  </span>
                  <span className="block text-[11px] text-slate-400 truncate mt-0.5">
                    {fmt.description}
                  </span>
                </span>
              </button>
            ))}
          </div>

          <div className="border-t border-[#1e293b] p-2 space-y-1.5 bg-[#07090e]/60">
            <button
              type="button"
              disabled={isZipping}
              onClick={() => {
                onDownloadZip();
                setOpen(false);
              }}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold text-[#07090e] bg-amber-500 hover:bg-amber-400 disabled:opacity-60 rounded transition-colors cursor-pointer"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>{isZipping ? 'Hazırlanıyor...' : 'Tüm Formatları İndir (.ZIP)'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onDownloadPng();
                setOpen(false);
              }}
              className="w-full flex items-center justify-center gap-2 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141b29] hover:bg-[#1b2538] border border-[#1e293b] rounded transition-colors cursor-pointer"
            >
              <ImageIcon className="w-3.5 h-3.5 text-cyan-400" />
              <span>Harita Önizlemesini İndir (.PNG)</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
