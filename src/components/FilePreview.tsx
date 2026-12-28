import { useMemo, useState } from 'react';
import { Archive, Check, Copy, Download } from 'lucide-react';
import {
  EXPORT_FORMATS,
  formatByteSize,
  generateFormatContent,
  getUtf8ByteLength,
  type CoordOrder,
  type ExportFormatId,
} from '../lib/exporters';
import { safeFileName, type SurveyGrid } from '../lib/geodesy';

interface FilePreviewProps {
  grid: SurveyGrid;
  coordOrder: CoordOrder;
  onDownloadFormat: (format: ExportFormatId) => void;
  onDownloadZip: () => void;
  isZipping?: boolean;
  onNotify: (message: string) => void;
}

const PREVIEW_LINE_LIMIT = 350;

export function FilePreview({
  grid,
  coordOrder,
  onDownloadFormat,
  onDownloadZip,
  isZipping = false,
  onNotify,
}: FilePreviewProps) {
  const [selected, setSelected] = useState<ExportFormatId>('txt');
  const [copied, setCopied] = useState(false);

  const spec = EXPORT_FORMATS.find((f) => f.id === selected) ?? EXPORT_FORMATS[0];

  const generated = useMemo(() => {
    const full = generateFormatContent(grid, selected, coordOrder);
    const bytes = getUtf8ByteLength(spec.utf8Bom ? `\uFEFF${full}` : full);
    const lines = full.split(/\r?\n/);
    const totalLines = lines.length;
    const truncated = totalLines > PREVIEW_LINE_LIMIT;
    const previewText = truncated ? lines.slice(0, PREVIEW_LINE_LIMIT).join('\n') : full;
    return { full, bytes, totalLines, truncated, previewText };
  }, [grid, selected, coordOrder, spec.utf8Bom]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(generated.full);
      setCopied(true);
      onNotify(`${spec.shortLabel} içeriği panoya kopyalandı.`);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify('Panoya kopyalama desteklenmiyor.');
    }
  };

  return (
    <div className="flex flex-col h-full bg-[#07090e]">
      {/* Format selector ribbon */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#0e131d] border-b border-[#1e293b]">
        <div className="flex items-center gap-1 p-0.5 bg-[#07090e] border border-[#1e293b] rounded overflow-x-auto max-w-full">
          {EXPORT_FORMATS.map((fmt) => (
            <button
              key={fmt.id}
              type="button"
              onClick={() => {
                setSelected(fmt.id);
                setCopied(false);
              }}
              className={`px-3 py-1.5 text-xs font-mono font-semibold rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                selected === fmt.id
                  ? 'bg-amber-500 text-[#07090e]'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              {fmt.ext.toUpperCase()}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141b29] hover:bg-[#1b2538] border border-[#1e293b] rounded transition-colors whitespace-nowrap cursor-pointer"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-400" />
            )}
            <span>{copied ? 'Kopyalandı' : 'Kopyala'}</span>
          </button>

          <button
            type="button"
            onClick={() => onDownloadFormat(selected)}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-[#07090e] bg-amber-500 hover:bg-amber-400 rounded transition-colors whitespace-nowrap cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{spec.ext.toUpperCase()} İndir</span>
          </button>

          <button
            type="button"
            disabled={isZipping}
            onClick={onDownloadZip}
            className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-200 bg-[#141b29] hover:bg-[#1b2538] disabled:opacity-60 border border-[#1e293b] rounded transition-colors whitespace-nowrap cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5 text-cyan-400" />
            <span>{isZipping ? 'Paketleniyor...' : 'Tümü (.ZIP)'}</span>
          </button>
        </div>
      </div>

      {/* Metadata info row */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 bg-[#0b0f18] border-b border-[#1e293b] text-xs text-slate-400">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-mono text-slate-200 truncate">
            {safeFileName(grid.config.name)}
            {spec.ext}
          </span>
          <span aria-hidden="true">·</span>
          <span>{spec.description}</span>
          {(selected === 'dat' || selected === 'csv' || selected === 'txt') && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-400">
                {coordOrder === 'lngLat' ? 'Boylam, Enlem' : 'Enlem, Boylam'}
              </span>
            </>
          )}
        </div>
        <div className="flex items-center gap-2 font-mono tabular-nums text-[11px] shrink-0">
          <span>{generated.totalLines.toLocaleString('tr-TR')} satır</span>
          <span aria-hidden="true">·</span>
          <span>{formatByteSize(generated.bytes)}</span>
        </div>
      </div>

      {/* Code / File Content Viewer */}
      <div className="flex-1 overflow-auto bg-[#060a12] p-4">
        <pre className="font-mono text-[11.5px] leading-relaxed text-slate-300 whitespace-pre">
          {generated.previewText}
        </pre>
        {generated.truncated && (
          <div className="mt-4 pt-3 border-t border-[#1e293b] text-xs text-slate-400 flex flex-wrap items-center justify-between gap-2">
            <span>
              Performans için ilk {PREVIEW_LINE_LIMIT} satır gösteriliyor. İndirilen dosyada tüm{' '}
              {generated.totalLines.toLocaleString('tr-TR')} satır yer alır.
            </span>
            <button
              type="button"
              onClick={() => onDownloadFormat(selected)}
              className="text-amber-400 hover:text-amber-300 font-medium underline underline-offset-4 cursor-pointer"
            >
              Tam dosyayı indir ({formatByteSize(generated.bytes)})
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
