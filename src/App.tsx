import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Download,
  Layers,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  buildSurveyGrid,
  computeUtmConvergenceDeg,
  DEFAULT_CONFIG,
  type GridConfig,
  type SurveyGrid,
} from './lib/geodesy';
import {
  calibrateGridToCenterZ,
  fetchDemElevations,
  getGridCenterElevation,
  type DemSourceId,
} from './lib/elevation';
import { applyLocalDemFile } from './lib/localDem';
import {
  downloadAllFormatsZip,
  downloadFormat,
  EXPORT_FORMATS,
  type ExportFormatId,
} from './lib/exporters';
import {
  createSavedProject,
  loadSavedProjects,
  persistSavedProjects,
  type SavedProject,
} from './lib/storage';
import { ExportMenu } from './components/ExportMenu';
import { GridCanvas, type GridCanvasHandle } from './components/GridCanvas';
import { GridMapView } from './components/GridMapView';
import { CoordinateTable } from './components/CoordinateTable';
import { FilePreview } from './components/FilePreview';
import { SavedProjects } from './components/SavedProjects';
import { fetchSiteIntel, type SiteIntelResponse } from './lib/siteIntel';
import { SiteIntelPanel } from './components/SiteIntelPanel';
import type { ExternalSurveyTransfer } from './geotera/YeraltiAnalizApp';
import {
  ParameterSidebar,
  type ConfigDraft,
  type CoordOrder,
} from './components/ParameterSidebar';

const YeraltiAnalizApp = lazy(() => import('./geotera/YeraltiAnalizApp'));

type ActiveTab = 'preview' | 'analysis' | 'site' | 'table' | 'files' | 'projects';
type PreviewMode = 'map' | 'canvas';

function formatCenterLatLng(lat: number, lng: number): string {
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

function configToDraft(cfg: GridConfig, exportOrder: CoordOrder = 'lngLat', blankZ = false): ConfigDraft {
  const autoAz = computeUtmConvergenceDeg(cfg.centerLat, cfg.centerLng);
  return {
    name: cfg.name,
    prefix: cfg.prefix,
    centerCoord: formatCenterLatLng(cfg.centerLat, cfg.centerLng),
    exportOrder,
    centerZ: blankZ ? '' : String(cfg.centerZ),
    mode: cfg.mode,
    areaM2: String(cfg.areaM2),
    widthM: String(cfg.widthM),
    heightM: String(cfg.heightM),
    stepX: String(cfg.stepX),
    stepY: String(cfg.stepY),
    azimuthDeg: String(autoAz),
  };
}

function parseLocaleFloat(raw: string): number {
  return Number(raw.trim().replace(',', '.'));
}

function parseCombinedLatLng(raw: string): { centerLat: number; centerLng: number } {
  const cleaned = raw.trim();
  if (!cleaned) {
    throw new Error('Merkez koordinat boş olamaz. Örnek: 39.920770, 32.854110');
  }

  // Accepts: "39.920770,32.854110", "39.920770, 32.854110", "39.920770 ,32.854110", "39.920770 , 32.854110"
  const parts = cleaned
    .split(/\s*[,;]\s*|\s+/)
    .map((p) => p.trim())
    .filter(Boolean);

  if (parts.length !== 2) {
    throw new Error('Koordinatı Enlem, Boylam olarak girin. Örnek: 39.920770, 32.854110');
  }

  const centerLat = Number(parts[0]);
  const centerLng = Number(parts[1]);

  if (!Number.isFinite(centerLat) || !Number.isFinite(centerLng)) {
    throw new Error(
      'Geçersiz koordinat formatı. Ondalık ayraç olarak nokta (.) kullanın. Örnek: 39.920770, 32.854110'
    );
  }

  return { centerLat, centerLng };
}

function draftToConfig(draft: ConfigDraft, forceAutoAzimuth = false): GridConfig {
  const { centerLat, centerLng } = parseCombinedLatLng(draft.centerCoord);
  const autoAzimuth = computeUtmConvergenceDeg(centerLat, centerLng);
  const parsedZ = draft.centerZ.trim() ? parseLocaleFloat(draft.centerZ) : 0;
  const parsedAz =
    forceAutoAzimuth || !draft.azimuthDeg.trim()
      ? autoAzimuth
      : parseLocaleFloat(draft.azimuthDeg);

  return {
    name: draft.name.trim() || 'AKINCI-SURVEY',
    prefix: draft.prefix.trim() || 'P',
    centerLat,
    centerLng,
    centerZ: Number.isFinite(parsedZ) ? parsedZ : 0,
    mode: draft.mode,
    areaM2: parseLocaleFloat(draft.areaM2),
    widthM: parseLocaleFloat(draft.widthM),
    heightM: parseLocaleFloat(draft.heightM),
    stepX: parseLocaleFloat(draft.stepX),
    stepY: parseLocaleFloat(draft.stepY),
    azimuthDeg: Number.isFinite(parsedAz) ? parsedAz : autoAzimuth,
  };
}

export default function App() {
  const [draft, setDraft] = useState<ConfigDraft>(() =>
    configToDraft(DEFAULT_CONFIG, 'lngLat', true)
  );
  const [grid, setGrid] = useState<SurveyGrid>(() =>
    buildSurveyGrid({
      ...DEFAULT_CONFIG,
      azimuthDeg: computeUtmConvergenceDeg(DEFAULT_CONFIG.centerLat, DEFAULT_CONFIG.centerLng),
    })
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>('preview');
  const [previewMode, setPreviewMode] = useState<PreviewMode>('map');
  const [demSource, setDemSource] = useState<DemSourceId>('eudem25m');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isFetchingDem, setIsFetchingDem] = useState(false);
  const [demProgress, setDemProgress] = useState('');
  const [isZipping, setIsZipping] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [savedProjects, setSavedProjects] = useState<SavedProject[]>(() =>
    loadSavedProjects()
  );
  const [toast, setToast] = useState<{ message: string; tone: 'info' | 'warn' } | null>(null);
  const [siteIntel, setSiteIntel] = useState<SiteIntelResponse | null>(null);
  const [isLoadingIntel, setIsLoadingIntel] = useState(false);
  const [intelError, setIntelError] = useState<string | null>(null);
  const [transferredGrid, setTransferredGrid] = useState<ExternalSurveyTransfer | null>(null);

  const canvasRef = useRef<GridCanvasHandle | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const intelAbortRef = useRef<AbortController | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastAutoDemKeyRef = useRef<string>('');
  const lastIntelKeyRef = useRef<string>('');

  const notify = useCallback((message: string, tone: 'info' | 'warn' = 'info') => {
    setToast({ message, tone });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 3600);
  }, []);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      intelAbortRef.current?.abort();
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const loadSiteIntel = useCallback(
    async (lat: number, lng: number, altM: number, force = false) => {
      const key = `${lat.toFixed(4)}|${lng.toFixed(4)}`;
      if (!force && lastIntelKeyRef.current === key) return;
      lastIntelKeyRef.current = key;

      intelAbortRef.current?.abort();
      const controller = new AbortController();
      intelAbortRef.current = controller;

      setIsLoadingIntel(true);
      setIntelError(null);
      try {
        const data = await fetchSiteIntel(lat, lng, altM, controller.signal);
        if (controller.signal.aborted) return;
        setSiteIntel(data);
        if (force) {
          notify('Saha referans verileri (nem, toprak, WMM-2025) güncellendi.');
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : String(err);
        setIntelError(`Saha referans verileri alınamadı: ${msg}`);
        if (force) notify(`Saha verisi alınamadı: ${msg}`, 'warn');
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingIntel(false);
        }
      }
    },
    [notify]
  );

  const syncGridAndAutoDem = useCallback(
    async (
      targetGrid: SurveyGrid,
      source: DemSourceId,
      options?: { silent?: boolean; force?: boolean }
    ) => {
      const key = `${source}|${targetGrid.config.centerLat.toFixed(6)}|${targetGrid.config.centerLng.toFixed(6)}|${targetGrid.widthM.toFixed(2)}|${targetGrid.heightM.toFixed(2)}|${targetGrid.cols}x${targetGrid.rows}|${targetGrid.config.azimuthDeg.toFixed(3)}`;
      if (!options?.force && lastAutoDemKeyRef.current === key) return;
      lastAutoDemKeyRef.current = key;

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsFetchingDem(true);
      setDemProgress('Gerçek DEM kotu alınıyor...');

      const result = await fetchDemElevations(targetGrid, source, {
        onProgress: (m) => setDemProgress(m),
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      setIsFetchingDem(false);
      setDemProgress('');

      if (result.ok) {
        const realCenterZ = getGridCenterElevation(result.updatedGrid);
        const syncedGrid: SurveyGrid = {
          ...result.updatedGrid,
          config: {
            ...result.updatedGrid.config,
            centerZ: realCenterZ,
          },
        };
        setGrid(syncedGrid);
        setDraft((prev) => ({
          ...prev,
          centerZ: realCenterZ.toFixed(3),
        }));
        void loadSiteIntel(
          syncedGrid.config.centerLat,
          syncedGrid.config.centerLng,
          realCenterZ,
          false
        );
        if (!options?.silent) {
          notify(
            `Otomatik DEM eşitlendi · Merkez Z: ${realCenterZ.toFixed(2)} m · Aralık: ${syncedGrid.zMin.toFixed(2)}–${syncedGrid.zMax.toFixed(2)} m`
          );
        }
      } else {
        setGrid(result.updatedGrid);
        notify(result.message, 'warn');
        void loadSiteIntel(
          result.updatedGrid.config.centerLat,
          result.updatedGrid.config.centerLng,
          result.updatedGrid.config.centerZ,
          false
        );
      }
    },
    [notify, loadSiteIntel]
  );

  const calculateWithDraft = useCallback(
    (
      targetDraft: ConfigDraft,
      options?: { announce?: boolean; autoAzimuth?: boolean; fetchDem?: boolean; source?: DemSourceId }
    ): SurveyGrid | null => {
      try {
        const forceAz = options?.autoAzimuth ?? false;
        const cfg = draftToConfig(targetDraft, forceAz);
        const nextGrid = buildSurveyGrid(cfg);
        setGrid(nextGrid);
        setErrorMsg(null);
        if (forceAz) {
          setDraft((prev) => ({
            ...prev,
            azimuthDeg: String(cfg.azimuthDeg),
          }));
        }
        if (options?.announce) {
          notify(
            `Izgara hesaplandı: ${nextGrid.points.length.toLocaleString('tr-TR')} nokta (${nextGrid.cols}×${nextGrid.rows}), Azimut: ${cfg.azimuthDeg.toFixed(3)}°.`
          );
        }
        if (options?.fetchDem) {
          void syncGridAndAutoDem(nextGrid, options.source ?? demSource, {
            silent: true,
            force: false,
          });
        }
        return nextGrid;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setErrorMsg(msg);
        return null;
      }
    },
    [demSource, notify, syncGridAndAutoDem]
  );

  // Automatic initial real DEM fetch right on startup (no hardcoded 890!)
  useEffect(() => {
    void syncGridAndAutoDem(grid, demSource, { silent: false, force: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleDraftChange = <K extends keyof ConfigDraft>(key: K, value: ConfigDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    if (errorMsg) setErrorMsg(null);
    if (key === 'exportOrder') {
      notify(
        value === 'lngLat'
          ? 'Kayıt sırası: Boylam, Enlem (merkez koordinat değişmedi).'
          : 'Kayıt sırası: Enlem, Boylam (merkez koordinat değişmedi).'
      );
    }
  };

  const handleCoordBlur = () => {
    try {
      const { centerLat, centerLng } = parseCombinedLatLng(draft.centerCoord);
      const changed =
        Math.abs(centerLat - grid.config.centerLat) > 1e-7 ||
        Math.abs(centerLng - grid.config.centerLng) > 1e-7;
      if (changed) {
        const autoAz = computeUtmConvergenceDeg(centerLat, centerLng);
        const nextDraft = { ...draft, azimuthDeg: String(autoAz) };
        setDraft(nextDraft);
        calculateWithDraft(nextDraft, { autoAzimuth: true, fetchDem: true });
      }
    } catch {
      // Keep user editing peacefully until valid
    }
  };

  const handleSelectCenterFromMap = useCallback(
    (lat: number, lng: number) => {
      const coordText = formatCenterLatLng(lat, lng);
      const autoAz = computeUtmConvergenceDeg(lat, lng);
      const next = { ...draft, centerCoord: coordText, azimuthDeg: String(autoAz) };
      setDraft(next);
      calculateWithDraft(next, { autoAzimuth: true, fetchDem: true });
      notify(`Yeni merkez seçildi (${coordText}) · Azimut: ${autoAz.toFixed(3)}°`);
    },
    [draft, calculateWithDraft, notify]
  );

  const handlePresetArea = (area: number) => {
    const next = { ...draft, mode: 'square' as const, areaM2: String(area) };
    setDraft(next);
    calculateWithDraft(next, { announce: true, fetchDem: true });
  };

  const handlePresetStep = (step: string) => {
    const next = { ...draft, stepX: step, stepY: step };
    setDraft(next);
    calculateWithDraft(next, { announce: true, fetchDem: true });
  };

  const handleChangeDemSource = (source: DemSourceId) => {
    setDemSource(source);
    const targetGrid = calculateWithDraft(draft, { fetchDem: false });
    if (targetGrid) {
      void syncGridAndAutoDem(targetGrid, source, { silent: false, force: true });
    }
  };

  const handleFetchDem = async () => {
    const targetGrid = calculateWithDraft(draft, { fetchDem: false });
    if (!targetGrid) return;
    await syncGridAndAutoDem(targetGrid, demSource, { silent: false, force: true });
  };

  const handleImportLocalDem = async (file: File) => {
    try {
      const text = await file.text();
      const result = applyLocalDemFile(grid, file.name, text, draft.exportOrder);
      const realCenterZ = getGridCenterElevation(result.grid);
      const syncedGrid: SurveyGrid = {
        ...result.grid,
        config: { ...result.grid.config, centerZ: realCenterZ },
      };
      setGrid(syncedGrid);
      setDraft((prev) => ({ ...prev, centerZ: realCenterZ.toFixed(3) }));
      notify(
        `Yerel yükseklik uygulandı (${result.methodLabel}) · Merkez Z: ${realCenterZ.toFixed(2)} m · ${syncedGrid.zMin.toFixed(2)}–${syncedGrid.zMax.toFixed(2)} m`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify(`Dosya okunamadı: ${msg}`, 'warn');
    }
  };

  const handleCalibrateCenterZ = (targetZ: number) => {
    const { grid: calibrated, appliedDelta } = calibrateGridToCenterZ(grid, targetZ);
    const syncedGrid: SurveyGrid = {
      ...calibrated,
      config: { ...calibrated.config, centerZ: targetZ },
    };
    setGrid(syncedGrid);
    setDraft((prev) => ({ ...prev, centerZ: targetZ.toFixed(3) }));
    const sign = appliedDelta >= 0 ? '+' : '';
    notify(
      `Merkez kotu ${targetZ.toFixed(2)} m olarak eşitlendi (tüm noktalara ${sign}${appliedDelta.toFixed(2)} m uygulandı).`
    );
  };

  const handleCancelDem = () => {
    abortRef.current?.abort();
    setIsFetchingDem(false);
    setDemProgress('');
  };

  const handleDownloadFormat = useCallback(
    (formatId: ExportFormatId) => {
      try {
        const filename = downloadFormat(grid, formatId, draft.exportOrder);
        notify(`Dosya indirildi: ${filename}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        notify(`İndirme hatası: ${msg}`, 'warn');
      }
    },
    [grid, draft.exportOrder, notify]
  );

  const handleDownloadZip = useCallback(async () => {
    setIsZipping(true);
    try {
      const zipName = await downloadAllFormatsZip(grid, draft.exportOrder, siteIntel);
      notify(`Tüm formatlar + Surfer türev GRD + saha raporu indirildi: ${zipName}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify(`ZIP oluşturulamadı: ${msg}`, 'warn');
    } finally {
      setIsZipping(false);
    }
  }, [grid, draft.exportOrder, siteIntel, notify]);

  const handleDownloadPng = useCallback(() => {
    if (activeTab !== 'preview' || previewMode !== 'canvas') {
      setActiveTab('preview');
      setPreviewMode('canvas');
      window.setTimeout(() => {
        canvasRef.current?.exportPng();
      }, 160);
      return;
    }
    canvasRef.current?.exportPng();
  }, [activeTab, previewMode]);

  const handleSaveProject = () => {
    const validGrid = calculateWithDraft(draft, { announce: false, fetchDem: false });
    if (!validGrid) return;
    const entry = createSavedProject(
      validGrid.config,
      validGrid.points.length,
      validGrid.actualAreaM2
    );
    const updated = [entry, ...savedProjects];
    setSavedProjects(updated);
    persistSavedProjects(updated);
    notify(`Proje kaydedildi: ${validGrid.config.name}`);
  };

  const handleLoadProject = (project: SavedProject) => {
    const nextDraft = configToDraft(project.config, draft.exportOrder, true);
    setDraft(nextDraft);
    calculateWithDraft(nextDraft, { autoAzimuth: true, fetchDem: true });
    setActiveTab('preview');
    notify(`Proje yüklendi: ${project.config.name}`);
  };

  const handleDeleteProject = (id: string) => {
    const updated = savedProjects.filter((p) => p.id !== id);
    setSavedProjects(updated);
    persistSavedProjects(updated);
    notify('Kayıtlı proje silindi.');
  };

  const handleSendToAnalysis = useCallback(() => {
    setTransferredGrid({
      token: Date.now(),
      name: grid.config.name,
      centerLat: grid.config.centerLat,
      centerLng: grid.config.centerLng,
      areaM2: grid.actualAreaM2,
      stepM: Math.max(0.25, (grid.config.stepX + grid.config.stepY) / 2),
      zSource: grid.zSource,
      points: grid.points.map((p) => ({ lat: p.lat, lon: p.lng, z: p.z })),
    });
    setActiveTab('analysis');
    notify(
      `${grid.points.length.toLocaleString('tr-TR')} nokta Yeraltı Analiz modülüne aktarıldı.`
    );
  }, [grid, notify]);

  const navItems: Array<{ id: ActiveTab; label: string }> = [
    { id: 'preview', label: 'Önizleme' },
    { id: 'analysis', label: 'Yeraltı Analiz' },
    { id: 'site', label: 'Saha Verileri' },
    { id: 'table', label: 'Koordinat Tablosu' },
    { id: 'files', label: 'Dosya Önizleme' },
    { id: 'projects', label: 'Kayıtlı Projeler' },
  ];

  const previewSwitcher = (
    <div className="inline-flex items-center gap-0.5 p-0.5 bg-[#07090e] border border-[#1e293b] rounded shrink-0">
      <button
        type="button"
        onClick={() => setPreviewMode('map')}
        className={`px-2.5 py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
          previewMode === 'map'
            ? 'bg-amber-500 text-[#07090e] font-semibold'
            : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        Harita
      </button>
      <button
        type="button"
        onClick={() => setPreviewMode('canvas')}
        className={`px-2.5 py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap cursor-pointer ${
          previewMode === 'canvas'
            ? 'bg-amber-500 text-[#07090e] font-semibold'
            : 'text-slate-400 hover:text-slate-200'
        }`}
      >
        Izgara
      </button>
    </div>
  );

  const sidebarProps = {
    draft,
    onChange: handleDraftChange,
    onCoordBlur: handleCoordBlur,
    onApplyPresetArea: handlePresetArea,
    onApplyPresetStep: handlePresetStep,
    onCalculate: () => {
      calculateWithDraft(draft, { announce: true, autoAzimuth: true, fetchDem: true });
      setMobileMenuOpen(false);
    },
    demSource,
    onChangeDemSource: handleChangeDemSource,
    onFetchDem: handleFetchDem,
    onCancelDem: handleCancelDem,
    isFetchingDem,
    demProgress,
    onImportLocalDem: handleImportLocalDem,
    onCalibrateCenterZ: handleCalibrateCenterZ,
    errorMsg,
    grid,
    onDownloadFormat: handleDownloadFormat,
    onDownloadZip: handleDownloadZip,
    isZipping,
    onSaveProject: handleSaveProject,
  };

  return (
    <div className="flex flex-col h-screen w-full overflow-hidden bg-[#07090e] text-slate-200">
      {/* Strict 3-Zone Top Header */}
      <header className="flex items-center justify-between gap-4 lg:gap-8 h-13 px-4 bg-[#0e131d] border-b border-[#1e293b] shrink-0 z-30">
        {/* Zone 1: Wordmark */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            title="Parametre Panelini Aç"
            className="lg:hidden p-1.5 -ml-1 text-slate-300 hover:text-white hover:bg-[#1b2538] rounded transition-colors cursor-pointer"
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
          <span className="text-[15px] font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0">
            AKINCI Jeodezi
          </span>
        </div>

        {/* Zone 2: Clean single-line view navigation */}
        <nav className="hidden md:flex items-center gap-6 h-full">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`relative h-full inline-flex items-center text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'text-amber-400'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <span>{item.label}</span>
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-amber-500" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single Primary Download Action */}
        <ExportMenu
          onDownloadFormat={handleDownloadFormat}
          onDownloadZip={handleDownloadZip}
          onDownloadPng={handleDownloadPng}
          isZipping={isZipping}
        />
      </header>

      {/* Mobile Tab Strip */}
      <div className="flex md:hidden items-center gap-1 px-2 py-1.5 bg-[#0e131d] border-b border-[#1e293b] overflow-x-auto shrink-0">
        {navItems.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActiveTab(item.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === item.id
                ? 'bg-[#1b2538] text-amber-400'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Main Split Workspace */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Desktop Left Parameter Column (hidden in full-width Yeraltı Analiz workspace) */}
        {activeTab !== 'analysis' && (
          <div className="hidden lg:block w-[336px] shrink-0 h-full overflow-hidden">
            <ParameterSidebar {...sidebarProps} />
          </div>
        )}

        {/* Mobile Slide-Over Parameter Drawer */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <div
              className="fixed inset-0 bg-black/65"
              onClick={() => setMobileMenuOpen(false)}
            />
            <div className="relative w-full max-w-[340px] h-full bg-[#0e131d] border-r border-[#334155] flex flex-col z-10">
              <div className="flex items-center justify-between px-4 py-3 border-b border-[#1e293b] shrink-0">
                <span className="text-xs font-semibold text-slate-100">
                  Izgara Parametreleri
                </span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="p-1 text-slate-400 hover:text-white rounded cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 min-h-0 overflow-hidden">
                <ParameterSidebar {...sidebarProps} />
              </div>
            </div>
          </div>
        )}

        {/* Right Main Stage */}
        <main className="flex-1 min-w-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 overflow-hidden">
            {activeTab === 'preview' &&
              (previewMode === 'map' ? (
                <GridMapView
                  grid={grid}
                  coordOrder={draft.exportOrder}
                  onSelectCenter={handleSelectCenterFromMap}
                  viewSwitcher={previewSwitcher}
                />
              ) : (
                <GridCanvas
                  ref={canvasRef}
                  grid={grid}
                  coordOrder={draft.exportOrder}
                  viewSwitcher={previewSwitcher}
                  onNotify={(m) => notify(m)}
                />
              ))}
            {activeTab === 'analysis' && (
              <Suspense
                fallback={
                  <div className="flex items-center justify-center h-full bg-[#07090e] text-xs text-slate-400">
                    AKINCI Yeraltı Analiz modülü yükleniyor...
                  </div>
                }
              >
                <YeraltiAnalizApp externalGrid={transferredGrid} />
              </Suspense>
            )}
            {activeTab === 'site' && (
              <SiteIntelPanel
                grid={grid}
                siteIntel={siteIntel}
                isLoading={isLoadingIntel}
                errorMsg={intelError}
                onRefresh={() =>
                  void loadSiteIntel(
                    grid.config.centerLat,
                    grid.config.centerLng,
                    grid.config.centerZ,
                    true
                  )
                }
                onNotify={notify}
              />
            )}
            {activeTab === 'table' && (
              <CoordinateTable
                grid={grid}
                coordOrder={draft.exportOrder}
                onDownloadFormat={handleDownloadFormat}
              />
            )}
            {activeTab === 'files' && (
              <FilePreview
                grid={grid}
                coordOrder={draft.exportOrder}
                onDownloadFormat={handleDownloadFormat}
                onDownloadZip={handleDownloadZip}
                isZipping={isZipping}
                onNotify={(m) => notify(m)}
              />
            )}
            {activeTab === 'projects' && (
              <SavedProjects
                projects={savedProjects}
                onSaveCurrent={handleSaveProject}
                onLoad={handleLoadProject}
                onDelete={handleDeleteProject}
              />
            )}
          </div>

          {/* Docked Quick-Export Bar (always accessible outside full-screen Yeraltı Analiz) */}
          {activeTab !== 'analysis' && (
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2 bg-[#0e131d] border-t border-[#1e293b] shrink-0">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-400 min-w-0">
              <span>
                <strong className="text-slate-100 font-semibold">
                  {grid.actualAreaM2.toLocaleString('tr-TR', { maximumFractionDigits: 0 })}
                </strong>{' '}
                m²
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="text-slate-100 font-semibold">
                  {grid.cols}×{grid.rows}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="text-amber-400 font-semibold">
                  {grid.points.length.toLocaleString('tr-TR')}
                </strong>{' '}
                nokta
              </span>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span className="hidden sm:inline">
                Z:{' '}
                {isFetchingDem
                  ? '...'
                  : grid.zSource.startsWith('Manuel')
                    ? 'Bekleniyor'
                    : `${grid.zMin.toFixed(1)}–${grid.zMax.toFixed(1)} m`}
              </span>
            </div>

            <div className="flex items-center gap-1 overflow-x-auto max-w-full">
              <span className="text-[11px] text-slate-500 mr-1 whitespace-nowrap hidden xl:inline">
                Hızlı İndir:
              </span>
              {EXPORT_FORMATS.map((fmt) => (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => handleDownloadFormat(fmt.id)}
                  title={`${fmt.label} olarak kaydet`}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono font-semibold text-slate-200 bg-[#141b29] hover:bg-amber-500 hover:text-[#07090e] border border-[#1e293b] hover:border-amber-500 rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="w-3 h-3" />
                  <span>{fmt.shortLabel}</span>
                </button>
              ))}
              <button
                type="button"
                disabled={isZipping}
                onClick={handleDownloadZip}
                title="Tüm 6 formatı tek ZIP arşivinde indir"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono font-semibold text-cyan-300 bg-[#07090e] hover:bg-cyan-500 hover:text-[#07090e] disabled:opacity-60 border border-cyan-800/70 rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ml-0.5"
              >
                <Archive className="w-3 h-3" />
                <span>ZIP</span>
              </button>
              <button
                type="button"
                onClick={handleSendToAnalysis}
                title="Bu ızgara noktalarını AKINCI Yeraltı Analiz modülüne aktar"
                className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold text-[#07090e] bg-amber-500 hover:bg-amber-400 rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ml-1"
              >
                <Layers className="w-3 h-3" />
                <span>Analize Aktar</span>
              </button>
            </div>
          </div>
          )}
        </main>
      </div>

      {/* Inline Feedback Toast */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-14 right-4 z-50 flex items-center gap-2 px-3.5 py-2.5 rounded-md border text-xs font-medium shadow-xl shadow-black/60 max-w-sm ${
            toast.tone === 'warn'
              ? 'bg-[#1f1712] border-amber-600/70 text-amber-200'
              : 'bg-[#0e131d] border-[#334155] text-slate-100'
          }`}
        >
          <CheckCircle2
            className={`w-4 h-4 shrink-0 ${
              toast.tone === 'warn' ? 'text-amber-400' : 'text-emerald-400'
            }`}
          />
          <span className="leading-snug">{toast.message}</span>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="ml-1 text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}
