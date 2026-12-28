import { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  Download,
  Search,
} from 'lucide-react';
import type { GridPoint, SurveyGrid } from '../lib/geodesy';
import type { CoordOrder, ExportFormatId } from '../lib/exporters';

interface CoordinateTableProps {
  grid: SurveyGrid;
  coordOrder: CoordOrder;
  onDownloadFormat: (format: ExportFormatId) => void;
}

type SortKey = 'idx' | 'row' | 'col' | 'localX' | 'localY' | 'lat' | 'lng' | 'easting' | 'northing' | 'z';

const PAGE_SIZE = 100;

export function CoordinateTable({ grid, coordOrder, onDownloadFormat }: CoordinateTableProps) {
  const [query, setQuery] = useState('');
  const [sortKey, setSortKey] = useState<SortKey>('idx');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(0);

  const filteredAndSorted = useMemo(() => {
    const q = query.trim().toLowerCase();
    let list: Array<{ pt: GridPoint; idx: number }> = grid.points.map((pt, idx) => ({ pt, idx }));
    if (q) {
      list = list.filter(
        ({ pt }) =>
          pt.pid.toLowerCase().includes(q) ||
          pt.utmZone.toLowerCase().includes(q) ||
          String(pt.row).includes(q) ||
          String(pt.col).includes(q)
      );
    }

    if (sortKey !== 'idx' || sortDir !== 'asc') {
      const mul = sortDir === 'asc' ? 1 : -1;
      list.sort((a, b) => {
        if (sortKey === 'idx') return (a.idx - b.idx) * mul;
        return (a.pt[sortKey] - b.pt[sortKey]) * mul;
      });
    }
    return list;
  }, [grid.points, query, sortKey, sortDir]);

  const totalPages = Math.max(1, Math.ceil(filteredAndSorted.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages - 1);
  const slice = filteredAndSorted.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
    setPage(0);
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) return <ArrowUpDown className="w-3 h-3 text-slate-600" />;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-amber-400" />
    ) : (
      <ArrowDown className="w-3 h-3 text-amber-400" />
    );
  };

  const coordColumns: Array<{ key: SortKey; label: string; align: string }> =
    coordOrder === 'lngLat'
      ? [
          { key: 'lng', label: 'Boylam (WGS-84)', align: 'text-right' },
          { key: 'lat', label: 'Enlem (WGS-84)', align: 'text-right' },
        ]
      : [
          { key: 'lat', label: 'Enlem (WGS-84)', align: 'text-right' },
          { key: 'lng', label: 'Boylam (WGS-84)', align: 'text-right' },
        ];

  const columns: Array<{ key: SortKey; label: string; align: string }> = [
    { key: 'idx', label: 'Nokta ID', align: 'text-left' },
    { key: 'row', label: 'Satır', align: 'text-right' },
    { key: 'col', label: 'Sütun', align: 'text-right' },
    { key: 'localX', label: 'Lokal X (m)', align: 'text-right' },
    { key: 'localY', label: 'Lokal Y (m)', align: 'text-right' },
    ...coordColumns,
    { key: 'easting', label: 'UTM Easting', align: 'text-right' },
    { key: 'northing', label: 'UTM Northing', align: 'text-right' },
    { key: 'z', label: 'Kot Z (m)', align: 'text-right' },
  ];

  return (
    <div className="flex flex-col h-full bg-[#07090e]">
      {/* Table toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-[#0e131d] border-b border-[#1e293b]">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="relative w-full max-w-xs">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-500 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              placeholder="Nokta ID, satır, sütun veya zone ara..."
              className="w-full pl-8 pr-3 py-1.5 text-xs bg-[#07090e] text-slate-100 placeholder:text-slate-500 border border-[#1e293b] focus:border-amber-500 rounded focus:outline-none transition-colors"
            />
          </div>
          <span className="hidden sm:inline text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
            {filteredAndSorted.length.toLocaleString('tr-TR')} / {grid.points.length.toLocaleString('tr-TR')} nokta
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {(['csv', 'dat', 'txt'] as ExportFormatId[]).map((fmt) => (
            <button
              key={fmt}
              type="button"
              onClick={() => onDownloadFormat(fmt)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 bg-[#141b29] hover:bg-[#1b2538] border border-[#1e293b] rounded transition-colors whitespace-nowrap cursor-pointer"
            >
              <Download className="w-3 h-3 text-amber-400" />
              <span>.{fmt.toUpperCase()}</span>
            </button>
          ))}
        </div>
      </div>

      {/* Table body */}
      <div className="flex-1 overflow-auto">
        <table className="w-full border-collapse text-xs font-mono tabular-nums">
          <thead className="sticky top-0 z-10 bg-[#0e131d] border-b border-[#1e293b]">
            <tr>
              {columns.map((col, idx) => (
                <th
                  key={col.key}
                  className={`px-3 py-2.5 text-[11px] font-semibold font-sans text-slate-400 whitespace-nowrap ${col.align} ${
                    idx === 6 ? '' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => handleSort(col.key)}
                    className={`inline-flex items-center gap-1 hover:text-slate-100 transition-colors cursor-pointer ${
                      col.align === 'text-right' ? 'flex-row-reverse' : ''
                    }`}
                  >
                    <span>{col.label}</span>
                    {renderSortIcon(col.key)}
                  </button>
                </th>
              ))}
              <th className="px-3 py-2.5 text-[11px] font-semibold font-sans text-slate-400 text-center whitespace-nowrap">
                Zone
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#1e293b]/60">
            {slice.map(({ pt }) => (
              <tr
                key={pt.pid}
                className="hover:bg-[#141b29]/80 transition-colors"
              >
                <td className="px-3 py-1.5 text-amber-400 font-medium whitespace-nowrap">
                  {pt.pid}
                </td>
                <td className="px-3 py-1.5 text-right text-slate-400 whitespace-nowrap">
                  {pt.row}
                </td>
                <td className="px-3 py-1.5 text-right text-slate-400 whitespace-nowrap">
                  {pt.col}
                </td>
                <td className="px-3 py-1.5 text-right text-slate-200 whitespace-nowrap">
                  {pt.localX.toFixed(2)}
                </td>
                <td className="px-3 py-1.5 text-right text-slate-200 whitespace-nowrap">
                  {pt.localY.toFixed(2)}
                </td>
                <td className="px-3 py-1.5 text-right text-cyan-300 whitespace-nowrap">
                  {(coordOrder === 'lngLat' ? pt.lng : pt.lat).toFixed(7)}
                </td>
                <td className="px-3 py-1.5 text-right text-cyan-300 whitespace-nowrap">
                  {(coordOrder === 'lngLat' ? pt.lat : pt.lng).toFixed(7)}
                </td>
                <td className="px-3 py-1.5 text-right text-slate-200 whitespace-nowrap">
                  {pt.easting.toFixed(2)}
                </td>
                <td className="px-3 py-1.5 text-right text-slate-200 whitespace-nowrap">
                  {pt.northing.toFixed(2)}
                </td>
                <td className="px-3 py-1.5 text-right text-slate-100 font-semibold whitespace-nowrap">
                  {pt.z.toFixed(3)}
                </td>
                <td className="px-3 py-1.5 text-center text-slate-400 whitespace-nowrap">
                  {pt.utmZone}
                </td>
              </tr>
            ))}
            {slice.length === 0 && (
              <tr>
                <td
                  colSpan={11}
                  className="px-4 py-12 text-center font-sans text-sm text-slate-500"
                >
                  Aramanızla eşleşen nokta bulunamadı.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="flex items-center justify-between gap-4 px-4 py-2 bg-[#0e131d] border-t border-[#1e293b]">
        <span className="text-xs text-slate-400 font-mono tabular-nums">
          Sayfa {safePage + 1} / {totalPages}
          {filteredAndSorted.length > 0 && (
            <>
              {' · '}
              {(safePage * PAGE_SIZE + 1).toLocaleString('tr-TR')}–
              {Math.min((safePage + 1) * PAGE_SIZE, filteredAndSorted.length).toLocaleString('tr-TR')}
            </>
          )}
        </span>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={safePage === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-200 bg-[#141b29] hover:bg-[#1b2538] disabled:opacity-40 disabled:cursor-not-allowed border border-[#1e293b] rounded transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Önceki</span>
          </button>
          <button
            type="button"
            disabled={safePage >= totalPages - 1}
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-200 bg-[#141b29] hover:bg-[#1b2538] disabled:opacity-40 disabled:cursor-not-allowed border border-[#1e293b] rounded transition-colors cursor-pointer"
          >
            <span>Sonraki</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
