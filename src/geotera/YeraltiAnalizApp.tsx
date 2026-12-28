import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crosshair,
  Download,
  Eye,
  EyeOff,
  FileText,
  Layers,
  MapPin,
  Mountain,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Upload,
  Volume2,
  X,
} from 'lucide-react';
import {
  AiGuidedCommentaryResponse,
  ColorRampId,
  CustomMapMarker,
  GaliloParams,
  IzgaraMethod,
  MapLayerPiece,
  MarkerSubsurfaceAssessment,
  SamplePoint,
  SurferBackgroundSuite,
  SurferDisplayOptions,
  ViewMode,
} from './types/geo';
import {
  buildGaliloMultiScaleCoordinates,
  convertDatToCsv,
  metersToDegrees,
  parseCoordinateString,
  parseDatOrCsvContent,
  parseKmlCoordinates,
  serializeToCsv,
  serializeToDat,
  serializeToSurferAsciiGrd,
} from './engine/parsers';
import {
  renderHighRes2DReliefCanvas,
  renderSurfer12LayersCanvas,
  runScaleInvariantSurferPipeline,
  runSurferDualBackgroundPipeline,
} from './engine/surferPipeline';
import { exportMapLayersToKmzBlob, KmzExportParams } from './engine/kmzExporter';
import { exportSurferPackageToZipBlob } from './engine/surferPackageExporter';
import {
  EvaluableLayerForMarker,
  evaluatePointSubsurfaceAssessment,
  resolveSuiteAnomalies,
} from './engine/anomalyAnalyzer';
import {
  buildLocalGuidedTour,
  normalizeTurkishSpeechText,
} from './engine/localVoiceCommentary';
import { MapVisualizer } from './components/MapVisualizer';
import { Relief2DVisualizer } from './components/Relief2DVisualizer';
import { Isometric3DHandle, Isometric3DVisualizer } from './components/Isometric3DVisualizer';
import { Voxler4DHandle, Voxler4DVisualizer } from './components/Voxler4DVisualizer';
import { Layers12Visualizer } from './components/Layers12Visualizer';
import { BottomDataPanel, DataPanelTab } from './components/BottomDataPanel';
import { GuidedVoiceHud } from './components/GuidedVoiceHud';
import {
  DEM_SOURCES,
  fetchPointElevationsBySource,
  type DemSourceId,
} from '../lib/elevation';

export interface ExternalSurveyTransfer {
  token: number;
  name: string;
  centerLat: number;
  centerLng: number;
  areaM2: number;
  stepM: number;
  zSource: string;
  points: Array<{ lat: number; lon: number; z: number }>;
}

interface YeraltiAnalizAppProps {
  externalGrid?: ExternalSurveyTransfer | null;
}

const STORAGE_KEY = 'akinci_galilo_surfer_state_v4';
const MARKERS_STORAGE_KEY = 'akinci_custom_markers_v1';

const DEFAULT_METHOD_PARAMS: Record<
  IzgaraMethod,
  { areaM2: number; gridIntervalM: number; zoom?: number; mod?: number }
> = {
  yontem1: { areaM2: 3000, gridIntervalM: 0.5 },
  yontem2: { areaM2: 3000, gridIntervalM: 0.5, zoom: 15, mod: 9 },
  yontem3: { areaM2: 3000, gridIntervalM: 1.5 },
};

const DEFAULT_GALILO: GaliloParams = {
  coordinateInput: '37.626627,37.983345',
  areaM2: DEFAULT_METHOD_PARAMS.yontem1.areaM2,
  gridIntervalM: DEFAULT_METHOD_PARAMS.yontem1.gridIntervalM,
  method: 'yontem1',
  hideCoordinates: false,
  swapCoords: true,
  zoom: DEFAULT_METHOD_PARAMS.yontem2.zoom,
  mod: DEFAULT_METHOD_PARAMS.yontem2.mod,
  datFormat: 'wgs84',
};

const DEFAULT_SURFER_OPTIONS: SurferDisplayOptions = {
  removeAxes: true,
  show3D: false,
  showContours: true,
  colorRamp: 'surfer',
  overlayOpacity: 0.35,
  exaggeration3D: 1.0,
  analysisLayer: 'anomaly',
};

interface SurveyLayerEntry {
  id: string;
  suite: SurferBackgroundSuite;
  visible: boolean;
  opacity: number;
  colorRamp: ColorRampId;
  analysisLayer: 'anomaly' | 'terrain';
  selectedFormatId: string;
}

export default function YeraltiAnalizApp({ externalGrid }: YeraltiAnalizAppProps) {
  const [galilo, setGalilo] = useState<GaliloParams>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.galilo) return { ...DEFAULT_GALILO, ...parsed.galilo };
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_GALILO;
  });

  const [surferOpts, setSurferOpts] = useState<SurferDisplayOptions>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (parsed.surferOpts) return { ...DEFAULT_SURFER_OPTIONS, ...parsed.surferOpts };
      }
    } catch {
      // ignore storage errors
    }
    return DEFAULT_SURFER_OPTIONS;
  });

  const [viewMode, setViewMode] = useState<ViewMode>('map');
  const [modeGroup, setModeGroup] = useState<'mod1' | 'mod2'>('mod1');
  const [selectedFormatId, setSelectedFormatId] = useState<string>('mod1_f1');
  const [surveyLayers, setSurveyLayers] = useState<SurveyLayerEntry[]>([]);
  const [activeLayerIdx, setActiveLayerIdx] = useState<number>(0);
  const [selectedFileName, setSelectedFileName] = useState<string>('');
  const [demEnabled, setDemEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (typeof parsed.demEnabled === 'boolean') {
          return parsed.demEnabled;
        }
        if (typeof parsed.useSelectedDemForAllMethods === 'boolean') {
          return parsed.useSelectedDemForAllMethods;
        }
      }
    } catch {
      // ignore storage errors
    }
    return true;
  });
  const demSource: DemSourceId = 'glo30';
  const [calibZ, setCalibZ] = useState<string>('');
  const [isProcessing, setIsProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusText, setStatusText] = useState<string>('Hazır');
  const [mobileControlsOpen, setMobileControlsOpen] = useState(false);
  const [mapFocusNonce, setMapFocusNonce] = useState(0);
  const [appResetNonce, setAppResetNonce] = useState(0);
  const [minDepthM, setMinDepthM] = useState(0);
  const [maxDepthM, setMaxDepthM] = useState<number | null>(null);
  const [selectedAnomalyId, setSelectedAnomalyId] = useState<string | null>(null);
  const [dataPanelOpen, setDataPanelOpen] = useState(false);
  const [dataPanelTab, setDataPanelTab] = useState<DataPanelTab>('table');
  const [tourLoading, setTourLoading] = useState(false);
  const [tourError, setTourError] = useState<string | null>(null);
  const [aiTour, setAiTour] = useState<AiGuidedCommentaryResponse | null>(null);
  const [tourStepIdx, setTourStepIdx] = useState(0);
  const [tourPlaying, setTourPlaying] = useState(false);
  const [customMarkers, setCustomMarkers] = useState<CustomMapMarker[]>(() => {
    try {
      const saved = localStorage.getItem(MARKERS_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (item): item is CustomMapMarker =>
              item &&
              typeof item.id === 'string' &&
              Number.isFinite(item.lat) &&
              Number.isFinite(item.lon)
          );
        }
      }
    } catch {
      // ignore storage errors
    }
    return [];
  });
  const [selectedCustomMarkerId, setSelectedCustomMarkerId] = useState<string | null>(null);
  const [markerFocusNonce, setMarkerFocusNonce] = useState<number>(0);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const iso3DRef = useRef<Isometric3DHandle>(null);
  const vox4DRef = useRef<Voxler4DHandle>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioUrlsRef = useRef<string[]>([]);
  const loadedAudioKeyRef = useRef<string>('');
  const tourAbortRef = useRef<AbortController | null>(null);
  const processRunIdRef = useRef(0);
  const customMarkerSeqRef = useRef(1);
  const lastTourModeRef = useRef<'map' | 'vox4d'>('map');
  const lastOnlySelectedRef = useRef(false);
  const baseAnchorRef = useRef<{
    suite: SurferBackgroundSuite;
    areaM2: number;
    method: IzgaraMethod;
    gridIntervalM: number;
    demMode: 'glo30' | 'legacy';
  } | null>(null);
  const elevationCacheRef = useRef<Map<string, number>>(new Map());
  const elevationSourceRef = useRef<string | null>(null);
  const areaByMethodRef = useRef<Record<IzgaraMethod, number>>({
    yontem1: DEFAULT_METHOD_PARAMS.yontem1.areaM2,
    yontem2: DEFAULT_METHOD_PARAMS.yontem2.areaM2,
    yontem3: DEFAULT_METHOD_PARAMS.yontem3.areaM2,
  });
  const gridByMethodRef = useRef<Record<IzgaraMethod, number>>({
    yontem1: DEFAULT_METHOD_PARAMS.yontem1.gridIntervalM,
    yontem2: DEFAULT_METHOD_PARAMS.yontem2.gridIntervalM,
    yontem3: DEFAULT_METHOD_PARAMS.yontem3.gridIntervalM,
  });
  const lastCustomDatRef = useRef<{
    method: IzgaraMethod;
    datContent: string;
    swapCoords: boolean;
    datFormat?: 'wgs84' | 'utm' | 'both';
  } | null>(null);

  // Persist user preferences & placed numbered markers locally
  useEffect(() => {
    try {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ galilo, surferOpts, demEnabled })
      );
    } catch {
      // ignore quota issues
    }
  }, [galilo, surferOpts, demEnabled]);

  useEffect(() => {
    try {
      localStorage.setItem(MARKERS_STORAGE_KEY, JSON.stringify(customMarkers));
    } catch {
      // ignore quota issues
    }
  }, [customMarkers]);

  // Parse center coordinates safely for Map preview
  const parsedCenter = useMemo(() => {
    try {
      return parseCoordinateString(galilo.coordinateInput);
    } catch {
      return { lat: 37.626627, lon: 37.983345 };
    }
  }, [galilo.coordinateInput]);

  const surveyLayersRef = useRef<SurveyLayerEntry[]>([]);
  surveyLayersRef.current = surveyLayers;
  const activeLayerIdxRef = useRef<number>(0);
  activeLayerIdxRef.current = activeLayerIdx;
  const surferOptsRef = useRef<SurferDisplayOptions>(surferOpts);
  surferOptsRef.current = surferOpts;
  const layerIdCounterRef = useRef<number>(1);

  const safeActiveIdx =
    surveyLayers.length > 0 ? Math.min(activeLayerIdx, surveyLayers.length - 1) : 0;
  const activeLayerEntry = surveyLayers[safeActiveIdx] ?? null;
  const suite = activeLayerEntry?.suite ?? null;
  const activeFormatId = activeLayerEntry?.selectedFormatId ?? selectedFormatId;
  const activeAnalysisLayer = activeLayerEntry?.analysisLayer ?? surferOpts.analysisLayer;
  const activeColorRamp = activeLayerEntry?.colorRamp ?? surferOpts.colorRamp;
  const activeOverlayOpacity = activeLayerEntry?.opacity ?? surferOpts.overlayOpacity;

  const updateActiveLayer = useCallback((patch: Partial<SurveyLayerEntry>) => {
    const idx = activeLayerIdxRef.current;
    setSurveyLayers((prev) => {
      if (prev.length === 0) return prev;
      const clampedIdx = Math.min(idx, prev.length - 1);
      return prev.map((item, i) => (i === clampedIdx ? { ...item, ...patch } : item));
    });
  }, []);

  const computeSuiteCenterZ = useCallback((s: SurferBackgroundSuite | null): number | null => {
    if (!s) return null;
    if (s.rawPoints.length > 0) {
      const b = s.terrainGrid.bounds;
      const cx = (b.minX + b.maxX) / 2;
      const cy = (b.minY + b.maxY) / 2;
      let best = s.rawPoints[0];
      let bestD2 = Infinity;
      for (const pt of s.rawPoints) {
        const dx = pt.x - cx;
        const dy = pt.y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 < bestD2) {
          bestD2 = d2;
          best = pt;
        }
      }
      if (Number.isFinite(best.z)) return best.z;
    }
    const g = s.terrainGrid;
    if (g.rows > 0 && g.cols > 0) {
      const rMid = Math.floor(g.rows / 2);
      const cMid = Math.floor(g.cols / 2);
      const val = g.values[rMid * g.cols + cMid];
      if (typeof val === 'number' && Number.isFinite(val)) return val;
    }
    return null;
  }, []);

  const selectedDemSpec = useMemo(
    () => DEM_SOURCES.find((s) => s.id === 'glo30') ?? DEM_SOURCES[0],
    []
  );

  const currentCenterZ = useMemo(() => computeSuiteCenterZ(suite), [suite, computeSuiteCenterZ]);

  const handleDemEnabledChange = useCallback((enabled: boolean) => {
    setDemEnabled(enabled);
    elevationCacheRef.current.clear();
    elevationSourceRef.current = null;
    baseAnchorRef.current = null;
  }, []);

  const commitSuiteResult = useCallback((nextSuite: SurferBackgroundSuite) => {
    const centerVal = computeSuiteCenterZ(nextSuite);
    if (centerVal !== null && Number.isFinite(centerVal)) {
      setCalibZ(centerVal.toFixed(3));
    }
    const currentList = surveyLayersRef.current;
    const defaults = surferOptsRef.current;

    if (!nextSuite.terrainGrid.bounds.isGeographic) {
      const entry: SurveyLayerEntry = {
        id: `layer_${layerIdCounterRef.current++}`,
        suite: nextSuite,
        visible: true,
        opacity: defaults.overlayOpacity,
        colorRamp: defaults.colorRamp,
        analysisLayer: defaults.analysisLayer,
        selectedFormatId: 'mod1_f1',
      };
      setSurveyLayers([entry]);
      setActiveLayerIdx(0);
      return;
    }

    const b = nextSuite.terrainGrid.bounds;
    const matchIdx = currentList.findIndex((item) => {
      const ib = item.suite.terrainGrid.bounds;
      return (
        ib.isGeographic &&
        Math.abs(ib.minX - b.minX) <= 1e-6 &&
        Math.abs(ib.maxX - b.maxX) <= 1e-6 &&
        Math.abs(ib.minY - b.minY) <= 1e-6 &&
        Math.abs(ib.maxY - b.maxY) <= 1e-6
      );
    });

    if (matchIdx >= 0) {
      setSurveyLayers((prev) =>
        prev.map((item, idx) =>
          idx === matchIdx
            ? {
                ...item,
                suite: nextSuite,
                visible: true,
                selectedFormatId: 'mod1_f1',
              }
            : item
        )
      );
      setActiveLayerIdx(matchIdx);
    } else {
      const entry: SurveyLayerEntry = {
        id: `layer_${layerIdCounterRef.current++}`,
        suite: nextSuite,
        visible: true,
        opacity: defaults.overlayOpacity,
        colorRamp: defaults.colorRamp,
        analysisLayer: defaults.analysisLayer,
        selectedFormatId: 'mod1_f1',
      };
      const combined = [...currentList.filter((item) => item.suite.terrainGrid.bounds.isGeographic), entry].slice(-30);
      setSurveyLayers(combined);
      setActiveLayerIdx(combined.length - 1);
    }
  }, []);

  const activeGrid = useMemo(() => {
    if (!activeLayerEntry) return null;
    if (activeAnalysisLayer === 'terrain') return activeLayerEntry.suite.terrainGrid;
    return (
      activeLayerEntry.suite.formats.find((f) => f.id === activeFormatId) ||
      activeLayerEntry.suite.anomalyGrid
    );
  }, [activeLayerEntry, activeAnalysisLayer, activeFormatId]);

  const mapLayerPieces = useMemo<MapLayerPiece[]>(() => {
    return surveyLayers.map((entry, idx) => {
      const g =
        entry.analysisLayer === 'terrain'
          ? entry.suite.terrainGrid
          : entry.suite.formats.find((f) => f.id === entry.selectedFormatId) ||
            entry.suite.anomalyGrid;
      return {
        id: entry.id,
        label: String(idx + 1),
        grid: g,
        visible: entry.visible,
        opacity: entry.opacity,
        colorRamp: entry.colorRamp,
        analysisLayer: entry.analysisLayer,
      };
    });
  }, [surveyLayers]);

  const geographicKmzLayerCount = useMemo(
    () => mapLayerPieces.filter((piece) => piece.grid.bounds.isGeographic).length,
    [mapLayerPieces]
  );

  const allAnomalies = useMemo(() => {
    return resolveSuiteAnomalies(suite, activeGrid);
  }, [suite, activeGrid]);

  const filteredAnomalies = useMemo(
    () =>
      allAnomalies.filter(
        (a) => a.depthM >= minDepthM && (maxDepthM === null || a.depthM <= maxDepthM)
      ),
    [allAnomalies, minDepthM, maxDepthM]
  );

  const evaluableLayersForMarkers = useMemo<EvaluableLayerForMarker[]>(() => {
    const out: EvaluableLayerForMarker[] = [];
    surveyLayers.forEach((entry, idx) => {
      const layerGrid =
        entry.analysisLayer === 'terrain'
          ? entry.suite.terrainGrid
          : entry.suite.formats.find((f) => f.id === entry.selectedFormatId) ||
            entry.suite.anomalyGrid;
      if (!layerGrid || !layerGrid.bounds.isGeographic) return;
      const resolved = resolveSuiteAnomalies(entry.suite, layerGrid);
      out.push({
        id: entry.id,
        label: `${idx + 1}. Parça`,
        sourceName: entry.suite.sourceName,
        visible: entry.visible,
        grid: layerGrid,
        anomalies: resolved,
        volumetricData: entry.suite.volumetricData ?? null,
      });
    });
    return out;
  }, [surveyLayers]);

  const assessedCustomMarkers = useMemo<MarkerSubsurfaceAssessment[]>(() => {
    const activeId = activeLayerEntry?.id ?? null;
    return customMarkers.map((m, idx) =>
      evaluatePointSubsurfaceAssessment(
        m.lat,
        m.lon,
        m.id,
        idx + 1,
        evaluableLayersForMarkers,
        activeId
      )
    );
  }, [customMarkers, evaluableLayersForMarkers, activeLayerEntry]);

  const handleAddCustomMarker = useCallback((lat: number, lon: number) => {
    const id = `pin_${Date.now()}_${customMarkerSeqRef.current++}`;
    setCustomMarkers((prev) => [...prev, { id, lat, lon }]);
    setSelectedCustomMarkerId(id);
  }, []);

  const handleMoveCustomMarker = useCallback((id: string, lat: number, lon: number) => {
    setCustomMarkers((prev) =>
      prev.map((m) => (m.id === id ? { ...m, lat, lon } : m))
    );
  }, []);

  const handleRemoveCustomMarker = useCallback((id: string) => {
    setCustomMarkers((prev) => prev.filter((m) => m.id !== id));
    setSelectedCustomMarkerId((cur) => (cur === id ? null : cur));
  }, []);

  const handleClearCustomMarkers = useCallback(() => {
    setCustomMarkers([]);
    setSelectedCustomMarkerId(null);
  }, []);

  useEffect(() => {
    setSelectedAnomalyId(null);
  }, [suite, activeFormatId, activeAnalysisLayer]);

  const revokeTourAudio = useCallback(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.src = '';
      audioRef.current = null;
    }
    loadedAudioKeyRef.current = '';
    for (const url of audioUrlsRef.current) {
      URL.revokeObjectURL(url);
    }
    audioUrlsRef.current = [];
  }, []);

  const stopAiTour = useCallback(() => {
    if (tourAbortRef.current) {
      tourAbortRef.current.abort();
      tourAbortRef.current = null;
    }
    revokeTourAudio();
    setTourLoading(false);
    setTourError(null);
    setAiTour(null);
    setTourStepIdx(0);
    setTourPlaying(false);
  }, [revokeTourAudio]);

  // Stop AI voice tour if switching views or loading a new grid suite
  useEffect(() => {
    if (viewMode !== 'map' && viewMode !== 'vox4d') {
      stopAiTour();
    } else if (aiTour && viewMode !== lastTourModeRef.current) {
      stopAiTour();
    }
  }, [viewMode, aiTour, stopAiTour]);

  useEffect(() => {
    stopAiTour();
  }, [suite, stopAiTour]);

  useEffect(() => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.getVoices();
      const handleVoicesChanged = () => {
        window.speechSynthesis.getVoices();
      };
      window.speechSynthesis.addEventListener?.('voiceschanged', handleVoicesChanged);
      return () => {
        window.speechSynthesis.removeEventListener?.('voiceschanged', handleVoicesChanged);
        if (tourAbortRef.current) tourAbortRef.current.abort();
        revokeTourAudio();
      };
    }
    return () => {
      if (tourAbortRef.current) tourAbortRef.current.abort();
      revokeTourAudio();
    };
  }, [revokeTourAudio]);

  // Synchronize WAV Blob playback (or Turkish male SpeechSynthesis fallback) with active AI tour step
  useEffect(() => {
    if (!aiTour) return;
    const step = aiTour.steps[tourStepIdx];
    if (!step) return;

    if (step.anomalyId) {
      setSelectedAnomalyId(step.anomalyId);
    }

    if (!tourPlaying) {
      if (audioRef.current && !audioRef.current.paused) {
        audioRef.current.pause();
      }
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      return;
    }

    const advanceStep = () => {
      setTourStepIdx((prev) => {
        if (prev + 1 < aiTour.steps.length) {
          return prev + 1;
        }
        setTourPlaying(false);
        return prev;
      });
    };

    const url = audioUrlsRef.current[tourStepIdx] || '';
    const key = `${aiTour.title}_${tourStepIdx}_${url}`;

    if (url) {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      if (loadedAudioKeyRef.current !== key || !audioRef.current) {
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current.onended = null;
        }
        const audio = new Audio(url);
        audioRef.current = audio;
        loadedAudioKeyRef.current = key;
        audio.onended = advanceStep;
      }
      audioRef.current.play().catch(() => {
        setTourPlaying(false);
      });
      return;
    }

    // Zero-quota Turkish male Web Speech synthesis when Gemini TTS daily free quota is reached
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && step.narration) {
      let finished = false;
      const done = () => {
        if (finished) return;
        finished = true;
        advanceStep();
      };

      window.speechSynthesis.cancel();
      const spokenText = normalizeTurkishSpeechText(step.narration);
      const utter = new SpeechSynthesisUtterance(spokenText);
      utter.lang = 'tr-TR';
      utter.pitch = 0.92;
      utter.rate = 0.99;

      const voices = window.speechSynthesis.getVoices();
      const trVoices = voices.filter((v) => /^tr/i.test(v.lang));
      const preferredMale =
        trVoices.find((v) => /ahmet|tolga|cem|mehmet|mustafa|male|erkek/i.test(v.name)) ||
        trVoices.find((v) => !/emel|yelda|female|kadın/i.test(v.name)) ||
        trVoices[0];
      if (preferredMale) utter.voice = preferredMale;

      utter.onend = done;
      utter.onerror = done;
      window.speechSynthesis.speak(utter);

      const safetyMs = Math.max(5500, spokenText.length * 95);
      const timer = window.setTimeout(done, safetyMs);
      return () => {
        finished = true;
        window.clearTimeout(timer);
        window.speechSynthesis.cancel();
      };
    }

    const timer = window.setTimeout(advanceStep, 4800);
    return () => window.clearTimeout(timer);
  }, [aiTour, tourStepIdx, tourPlaying]);

  const startAiGuidedTour = useCallback(
    async (onlySelectedAnomaly = false) => {
      if (!suite || !activeGrid) return;
      if (viewMode !== 'map' && viewMode !== 'vox4d') return;

      stopAiTour();
      lastTourModeRef.current = viewMode;
      lastOnlySelectedRef.current = onlySelectedAnomaly;

      const controller = new AbortController();
      tourAbortRef.current = controller;
      setTourLoading(true);
      setTourError(null);

      const maxDepthEstimate = Math.max(
        18,
        ...filteredAnomalies.map((a) => a.depthMaxM + 2)
      );

      const activeCenterLat = activeGrid.bounds.isGeographic
        ? (activeGrid.bounds.minY + activeGrid.bounds.maxY) / 2
        : parsedCenter.lat;
      const activeCenterLon = activeGrid.bounds.isGeographic
        ? (activeGrid.bounds.minX + activeGrid.bounds.maxX) / 2
        : parsedCenter.lon;

      try {
        const snapshotBase64 =
          viewMode === 'vox4d' ? (vox4DRef.current?.captureSnapshotBase64() ?? '') : '';
        const activeFilters =
          viewMode === 'vox4d' ? (vox4DRef.current?.getActiveLayerSummary() ?? []) : [];

        const res = await fetch('/api/ai/guided-commentary', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            mode: viewMode,
            centerLat: activeCenterLat,
            centerLon: activeCenterLon,
            areaM2: galilo.areaM2,
            gridLabel: activeGrid.label,
            unit: activeGrid.bounds.unit,
            minVal: activeGrid.bounds.displayMinZ,
            maxVal: activeGrid.bounds.displayMaxZ,
            maxDepthM: maxDepthEstimate,
            selectedAnomalyId: onlySelectedAnomaly ? selectedAnomalyId : null,
            snapshotBase64: snapshotBase64 || undefined,
            activeFilters,
            anomalies: filteredAnomalies.slice(0, 8).map((a) => ({
              id: a.id,
              title: a.title,
              category: a.category,
              polarity: a.polarity,
              depthM: a.depthM,
              depthMinM: a.depthMinM,
              depthMaxM: a.depthMaxM,
              widthM: a.widthM,
              lengthM: a.lengthM,
              areaM2: a.areaM2,
              azimuthDeg: a.azimuthDeg,
              peakValue: a.peakValue,
              contrastSigma: a.contrastSigma,
              confidencePct: a.confidencePct,
              surfaceElevM: a.surfaceElevM,
              shortDesc: a.shortDesc,
            })),
          }),
        });

        const rawText = await res.text();
        let payload: (AiGuidedCommentaryResponse & { error?: string }) | null = null;
        try {
          payload = JSON.parse(rawText) as AiGuidedCommentaryResponse & { error?: string };
        } catch {
          throw new Error('Sunucudan geçersiz yanıt alındı. Lütfen tekrar deneyin.');
        }

        if (!res.ok || !payload) {
          throw new Error(payload?.error || 'Sesli AI yorumu alınamadı.');
        }
        if (!Array.isArray(payload.steps) || payload.steps.length === 0) {
          throw new Error('Yapay zeka yorum adımları boş döndü.');
        }

        const urls = payload.steps.map((st) => {
          if (!st.audioBase64) return '';
          const binStr = atob(st.audioBase64);
          const bytes = new Uint8Array(binStr.length);
          for (let i = 0; i < binStr.length; i++) {
            bytes[i] = binStr.charCodeAt(i);
          }
          const blob = new Blob([bytes], { type: st.mimeType || 'audio/wav' });
          return URL.createObjectURL(blob);
        });
        audioUrlsRef.current = urls;
        setAiTour(payload);
        setTourStepIdx(0);
        setTourPlaying(true);
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        // Never fail due to API/quota limits: seamlessly use local zero-quota geophysical tour
        const localTour = buildLocalGuidedTour({
          mode: viewMode,
          areaM2: galilo.areaM2,
          gridLabel: activeGrid.label,
          unit: activeGrid.bounds.unit,
          minVal: activeGrid.bounds.displayMinZ,
          maxVal: activeGrid.bounds.displayMaxZ,
          maxDepthM: maxDepthEstimate,
          selectedAnomalyId: onlySelectedAnomaly ? selectedAnomalyId : null,
          anomalies: filteredAnomalies.slice(0, 8),
        });
        audioUrlsRef.current = localTour.steps.map(() => '');
        setTourError(null);
        setAiTour(localTour);
        setTourStepIdx(0);
        setTourPlaying(true);
      } finally {
        if (tourAbortRef.current === controller) {
          tourAbortRef.current = null;
        }
        setTourLoading(false);
      }
    },
    [
      suite,
      activeGrid,
      viewMode,
      stopAiTour,
      filteredAnomalies,
      parsedCenter.lat,
      parsedCenter.lon,
      galilo.areaM2,
      selectedAnomalyId,
    ]
  );

  const activeTourStep = aiTour ? (aiTour.steps[tourStepIdx] ?? null) : null;
  const isTourPanelActive =
    (viewMode === 'map' || viewMode === 'vox4d') &&
    (tourLoading || Boolean(tourError) || Boolean(aiTour));

  // Helper to fetch elevations: Copernicus GLO-30 when demEnabled is checked, legacy /api/elevation otherwise
  const fetchElevationsFromApi = useCallback(
    async (
      coords: Array<{ lat: number; lon: number }>,
      useGlo30: boolean = demEnabled
    ): Promise<{ elevations: number[]; source: string }> => {
      const modeKey = useGlo30 ? 'glo30' : 'legacy';
      const cache = elevationCacheRef.current;
      const keyOf = (pt: { lat: number; lon: number }) =>
        `${modeKey}|${pt.lat.toFixed(6)},${pt.lon.toFixed(6)}`;

      const uncached: Array<{ lat: number; lon: number }> = [];
      const seenUncached = new Set<string>();
      for (const pt of coords) {
        const k = keyOf(pt);
        if (!cache.has(k) && !seenUncached.has(k)) {
          seenUncached.add(k);
          uncached.push(pt);
        }
      }

      if (!useGlo30) {
        let sourceLabel = elevationSourceRef.current || 'Yöntem 1';
        if (uncached.length > 0) {
          const batchSize = 650;
          const fetchedPairs: Array<{ key: string; z: number }> = [];
          let batchSource = '';

          for (let i = 0; i < uncached.length; i += batchSize) {
            const chunk = uncached.slice(i, i + batchSize);
            const response = await fetch('/api/elevation', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ points: chunk }),
            });
            const payload = await response.json();
            if (!response.ok) {
              throw new Error(payload?.error || 'Yükseklik verisi alınamadı.');
            }
            const elevs = payload.elevations as number[];
            batchSource = String(
              payload.source === 'Yöntem 2' ? 'Yöntem 1' : payload.source || batchSource || 'Yöntem 1'
            );
            for (let j = 0; j < chunk.length; j++) {
              fetchedPairs.push({ key: keyOf(chunk[j]), z: elevs[j] ?? 0 });
            }
          }

          if (
            elevationSourceRef.current &&
            batchSource &&
            elevationSourceRef.current !== batchSource &&
            uncached.length < coords.length
          ) {
            cache.clear();
            elevationSourceRef.current = batchSource;
            const allElevs: number[] = [];
            for (let i = 0; i < coords.length; i += batchSize) {
              const chunk = coords.slice(i, i + batchSize);
              const response = await fetch('/api/elevation', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ points: chunk }),
              });
              const payload = await response.json();
              if (!response.ok) {
                throw new Error(payload?.error || 'Yükseklik verisi alınamadı.');
              }
              const elevs = payload.elevations as number[];
              batchSource = String(payload.source || batchSource);
              for (let j = 0; j < chunk.length; j++) {
                const z = elevs[j] ?? 0;
                cache.set(keyOf(chunk[j]), z);
                allElevs.push(z);
              }
            }
            return { elevations: allElevs, source: batchSource };
          }

          elevationSourceRef.current = batchSource;
          sourceLabel = batchSource;
          for (const item of fetchedPairs) {
            cache.set(item.key, item.z);
          }
        }
        return {
          elevations: coords.map((pt) => cache.get(keyOf(pt)) ?? 0),
          source: sourceLabel,
        };
      }

      const specLabel = selectedDemSpec.label;
      let sourceLabel = elevationSourceRef.current || specLabel;

      if (uncached.length > 0) {
        const fetched = await fetchPointElevationsBySource(uncached, demSource, {
          onProgress: (msg) => setStatusText(msg),
        });
        const batchSource = fetched.source || specLabel;

        // If upstream DEM switched (e.g. fallback) vs cached entries, refresh full set for consistent datum
        if (
          elevationSourceRef.current &&
          batchSource &&
          elevationSourceRef.current !== batchSource &&
          uncached.length < coords.length
        ) {
          cache.clear();
          elevationSourceRef.current = batchSource;
          const full = await fetchPointElevationsBySource(coords, demSource, {
            onProgress: (msg) => setStatusText(msg),
          });
          for (let j = 0; j < coords.length; j++) {
            cache.set(keyOf(coords[j]), full.elevations[j] ?? 0);
          }
          elevationSourceRef.current = full.source || batchSource;
          return { elevations: full.elevations, source: full.source || batchSource };
        }

        elevationSourceRef.current = batchSource;
        sourceLabel = batchSource;
        for (let j = 0; j < uncached.length; j++) {
          cache.set(keyOf(uncached[j]), fetched.elevations[j] ?? 0);
        }
      }

      return {
        elevations: coords.map((pt) => cache.get(keyOf(pt)) ?? 0),
        source: sourceLabel,
      };
    },
    [demEnabled, demSource, selectedDemSpec.label]
  );

  // GALILO: Tüm İşlemleri Otomatik Başlat (World-Locked Position-Invariant + Scale-Invariant Pipeline)
  const handleRunAutomaticProcess = useCallback(async () => {
    const runId = ++processRunIdRef.current;
    setErrorMsg(null);
    setIsProcessing(true);

    try {
      setStatusText('Koordinat ve ızgara hesaplanıyor');
      const { lat, lon } = parseCoordinateString(galilo.coordinateInput);

      if (!Number.isFinite(galilo.areaM2) || galilo.areaM2 <= 0) {
        throw new Error('Alan (m²) pozitif bir değer olmalıdır.');
      }
      if (!Number.isFinite(galilo.gridIntervalM) || galilo.gridIntervalM <= 0) {
        throw new Error('Grid aralığı (m) pozitif bir değer olmalıdır.');
      }

      const sourceLabel =
        galilo.method === 'yontem1'
          ? 'AKINCI Yöntem 1'
          : galilo.method === 'yontem2'
            ? 'AKINCI Yöntem 2'
            : 'AKINCI Yöntem 3';
      let result: SurferBackgroundSuite;
      let totalPoints = 0;

      if (galilo.method === 'yontem3') {
        baseAnchorRef.current = null;
        setStatusText('Yöntem 3 çift ızgara tarama verisi alınıyor');
        const response = await fetch('/api/elevation/yontem1', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lat,
            lon,
            areaM2: galilo.areaM2,
            gridIntervalM: galilo.gridIntervalM,
            swapCoords: galilo.swapCoords,
          }),
        });
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload?.error || 'Yöntem 3 verisi alınamadı.');
        }
        let y3Points = (payload.points || []) as SamplePoint[];
        if (y3Points.length < 3) {
          throw new Error('Yöntem 3 için yeterli yükseklik noktası alınamadı.');
        }
        let y3Source = String(payload.source || 'Yöntem 3');
        let y3Dat = String(payload.datContent || '');
        if (demEnabled) {
          const demRes = await fetchElevationsFromApi(
            y3Points.map((pt) => ({ lat: pt.y, lon: pt.x })),
            true
          );
          y3Points = y3Points.map((pt, idx) => ({
            ...pt,
            z: demRes.elevations[idx] ?? pt.z,
          }));
          y3Source = demRes.source;
          y3Dat = serializeToDat(y3Points, galilo.swapCoords);
        }
        lastCustomDatRef.current = {
          method: 'yontem3',
          datContent: y3Dat,
          swapCoords: galilo.swapCoords,
        };
        setStatusText('Yöntem 3 katman analizleri işleniyor');
        await new Promise((r) => setTimeout(r, 16));
        result = runSurferDualBackgroundPipeline(
          y3Points,
          sourceLabel,
          'galilo',
          true,
          y3Source
        );
        totalPoints = y3Points.length;
      } else if (galilo.method === 'yontem2') {
        baseAnchorRef.current = null;
        const y2Zoom = Math.max(1, Math.min(15, Math.round(galilo.zoom ?? 15)));
        const y2Mod = Math.max(1, Math.min(30, Math.round(galilo.mod ?? 9)));
        const y2Fmt = galilo.datFormat ?? 'wgs84';
        setStatusText(`Yöntem 2 yüksek çözünürlüklü veri alınıyor (Ölçek ${y2Zoom} · Mod ${y2Mod})`);
        const response = await fetch('/api/elevation/yontem3', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lat,
            lon,
            areaM2: galilo.areaM2,
            gridIntervalM: galilo.gridIntervalM,
            zoom: y2Zoom,
            mod: y2Mod,
            swapCoords: galilo.swapCoords,
            datFormat: y2Fmt,
          }),
        });
        const payload = await response.json();
        if (!response.ok) {
          throw new Error(payload?.error || 'Yöntem 2 verisi alınamadı.');
        }
        let y2Points = (payload.points || []) as SamplePoint[];
        if (y2Points.length < 3) {
          throw new Error('Yöntem 2 için yeterli yükseklik noktası alınamadı.');
        }
        let y2Source = String(payload.source || 'Yöntem 2');
        let y2Dat = String(payload.datContent || '');
        if (demEnabled) {
          const demRes = await fetchElevationsFromApi(
            y2Points.map((pt) => ({ lat: pt.y, lon: pt.x })),
            true
          );
          y2Points = y2Points.map((pt, idx) => ({
            ...pt,
            z: demRes.elevations[idx] ?? pt.z,
          }));
          y2Source = demRes.source;
          if (y2Fmt === 'wgs84') {
            y2Dat = serializeToDat(y2Points, galilo.swapCoords);
          }
        }
        lastCustomDatRef.current = {
          method: 'yontem2',
          datContent: y2Dat,
          swapCoords: galilo.swapCoords,
          datFormat: y2Fmt,
        };
        setStatusText('Yöntem 2 hassas ızgara katmanları işleniyor');
        await new Promise((r) => setTimeout(r, 16));
        result = runSurferDualBackgroundPipeline(
          y2Points,
          sourceLabel,
          'galilo',
          true,
          y2Source,
          undefined,
          { exactSurferGrid: true }
        );
        totalPoints = y2Points.length;
      } else {
        lastCustomDatRef.current = null;
        const halfSideM = Math.sqrt(Math.max(100, galilo.areaM2)) / 2;
        const { latDeg: newHLat, lonDeg: newHLon } = metersToDegrees(halfSideM, lat);

        const currentDemMode: 'glo30' | 'legacy' = demEnabled ? 'glo30' : 'legacy';
        const anchor = baseAnchorRef.current;
        const canReuseAnchor =
          anchor !== null &&
          anchor.method === 'yontem1' &&
          anchor.demMode === currentDemMode &&
          Math.abs(anchor.gridIntervalM - galilo.gridIntervalM) < 1e-6 &&
          galilo.areaM2 > anchor.areaM2 * 1.05 &&
          anchor.suite.terrainGrid.bounds.minX >= lon - newHLon - 1e-5 &&
          anchor.suite.terrainGrid.bounds.maxX <= lon + newHLon + 1e-5 &&
          anchor.suite.terrainGrid.bounds.minY >= lat - newHLat - 1e-5 &&
          anchor.suite.terrainGrid.bounds.maxY <= lat + newHLat + 1e-5;

        if (canReuseAnchor && anchor) {
          const plan = buildGaliloMultiScaleCoordinates(
            lat,
            lon,
            galilo.areaM2,
            galilo.gridIntervalM,
            'yontem1',
            anchor.areaM2
          );
          const outerPlan = plan.outerPlan || plan.corePlan;
          setStatusText(`Çevre yükseklik verisi alınıyor (${outerPlan.sampleCoords.length} nokta)`);
          const { elevations, source } = await fetchElevationsFromApi(outerPlan.sampleCoords, demEnabled);
          const outerSamplePoints: SamplePoint[] = outerPlan.sampleCoords.map((pt, idx) => ({
            x: pt.lon,
            y: pt.lat,
            z: elevations[idx] ?? 0,
          }));

          setStatusText('Ölçek-sabit ızgara birleştiriliyor');
          await new Promise((r) => setTimeout(r, 16));

          result = runScaleInvariantSurferPipeline(
            anchor.suite,
            outerSamplePoints,
            sourceLabel,
            source,
            outerPlan.worldConfig
          );
          totalPoints = result.rawPoints.length;
        } else {
          const plan = buildGaliloMultiScaleCoordinates(
            lat,
            lon,
            galilo.areaM2,
            galilo.gridIntervalM,
            'yontem1',
            3000
          );

          const coreCoords = plan.corePlan.sampleCoords;
          const outerCoords = plan.outerPlan ? plan.outerPlan.sampleCoords : [];
          const allCoords = [...coreCoords, ...outerCoords];
          setStatusText(
            demEnabled
              ? `${selectedDemSpec.label} alınıyor (${allCoords.length} nokta)`
              : `Yükseklik verisi alınıyor (${allCoords.length} nokta)`
          );
          const { elevations, source } = await fetchElevationsFromApi(allCoords, demEnabled);

          const coreSamplePoints: SamplePoint[] = coreCoords.map((pt, idx) => ({
            x: pt.lon,
            y: pt.lat,
            z: elevations[idx] ?? 0,
          }));

          setStatusText('Izgara ve arka plan analizleri işleniyor');
          await new Promise((r) => setTimeout(r, 16));

          const coreSuite = runSurferDualBackgroundPipeline(
            coreSamplePoints,
            sourceLabel,
            'galilo',
            true,
            source,
            plan.corePlan.worldConfig
          );

          baseAnchorRef.current = {
            suite: coreSuite,
            areaM2: plan.coreAreaM2,
            method: galilo.method,
            gridIntervalM: galilo.gridIntervalM,
            demMode: currentDemMode,
          };

          if (plan.isMultiScale && plan.outerPlan && outerCoords.length > 0) {
            const offset = coreCoords.length;
            const outerSamplePoints: SamplePoint[] = outerCoords.map((pt, idx) => ({
              x: pt.lon,
              y: pt.lat,
              z: elevations[offset + idx] ?? 0,
            }));
            result = runScaleInvariantSurferPipeline(
              coreSuite,
              outerSamplePoints,
              sourceLabel,
              source,
              plan.outerPlan.worldConfig
            );
          } else {
            result = coreSuite;
          }
          totalPoints = allCoords.length;
        }
      }

      if (processRunIdRef.current !== runId) return;

      commitSuiteResult(result);
      setSelectedFormatId('mod1_f1');
      setSelectedFileName('');
      setStatusText(
        `Tamamlandı · ${totalPoints} nokta · ${result.elevationSource || selectedDemSpec.label} (${result.processingTimeMs} ms)`
      );
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setMobileControlsOpen(false);
      }
      if (surferOpts.show3D) {
        setViewMode('iso3d');
      } else {
        setDataPanelOpen(false);
        setViewMode('map');
        setMapFocusNonce((n) => n + 1);
      }
    } catch (err) {
      if (processRunIdRef.current !== runId) return;
      const msg = err instanceof Error ? err.message : 'İşlem sırasında beklenmeyen bir hata oluştu.';
      setErrorMsg(msg);
      setStatusText('Hata');
    } finally {
      if (processRunIdRef.current === runId) {
        setIsProcessing(false);
      }
    }
  }, [
    galilo,
    demEnabled,
    selectedDemSpec.label,
    fetchElevationsFromApi,
    commitSuiteResult,
    surferOpts.show3D,
  ]);

  const handleCalibrateCenterZ = useCallback(() => {
    const targetZ = Number(calibZ.trim().replace(',', '.'));
    if (!Number.isFinite(targetZ)) {
      setErrorMsg('Lütfen geçerli bir referans merkez kotu (m) girin.');
      return;
    }
    if (!suite || suite.rawPoints.length < 3) {
      setErrorMsg('Eşitleme için önce veri çekin veya bir ölçüm dosyası yükleyin.');
      return;
    }
    const baseZ = computeSuiteCenterZ(suite);
    if (baseZ === null || !Number.isFinite(baseZ)) {
      setErrorMsg('Aktif veri setinde merkez kotu bulunamadı.');
      return;
    }

    const delta = targetZ - baseZ;
    if (Math.abs(delta) < 1e-6) {
      setStatusText(`Merkez kot zaten ${targetZ.toFixed(3)} m seviyesinde.`);
      return;
    }

    setErrorMsg(null);
    const shiftedPoints: SamplePoint[] = suite.rawPoints.map((pt) => ({
      ...pt,
      z: Math.round((pt.z + delta) * 1000) / 1000,
    }));
    const sign = delta >= 0 ? '+' : '';
    const baseElevSource = (suite.elevationSource || selectedDemSpec.label).replace(
      /\s*\(ΔZ [^)]+\)$/,
      ''
    );
    const nextElevSource = `${baseElevSource} (ΔZ ${sign}${delta.toFixed(2)} m)`;
    const nextSuite = runSurferDualBackgroundPipeline(
      shiftedPoints,
      suite.sourceName,
      suite.sourceType,
      suite.terrainGrid.bounds.isGeographic,
      nextElevSource,
      undefined,
      {
        exactSurferGrid: galilo.method === 'yontem2' && suite.sourceType === 'galilo',
      }
    );
    commitSuiteResult(nextSuite);
    setMapFocusNonce((n) => n + 1);
    setStatusText(
      `Merkez kot eşitlendi: ${targetZ.toFixed(3)} m (ΔZ ${sign}${delta.toFixed(2)} m)`
    );
  }, [calibZ, suite, computeSuiteCenterZ, selectedDemSpec.label, galilo.method, commitSuiteResult]);

  // SURFER DUAL: Dosya Seç (.DAT, .CSV, .TXT, .KML)
  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    const runId = ++processRunIdRef.current;
    setErrorMsg(null);
    setIsProcessing(true);
    lastCustomDatRef.current = null;

    try {
      const text = await file.text();
      const isKml = file.name.toLowerCase().endsWith('.kml');

      if (isKml) {
        setStatusText('KML koordinatları okunuyor');
        const kmlPts = parseKmlCoordinates(text);
        const allZeroOrMissing = kmlPts.every((p) => p.elev === undefined || p.elev === 0);
        const needsElev = allZeroOrMissing || kmlPts.some((p) => p.elev === undefined);

        let points: SamplePoint[];
        let elevSource = 'KML Z';

        if (needsElev) {
          const limited = kmlPts.slice(0, 600);
          setStatusText(`KML için yükseklik alınıyor (${limited.length} nokta)`);
          const res = await fetchElevationsFromApi(limited.map((p) => ({ lat: p.lat, lon: p.lon })));
          elevSource = res.source;
          points = limited.map((p, i) => ({
            x: p.lon,
            y: p.lat,
            z: allZeroOrMissing ? (res.elevations[i] ?? 0) : (p.elev ?? res.elevations[i] ?? 0),
          }));
        } else {
          points = kmlPts.map((p) => ({ x: p.lon, y: p.lat, z: p.elev ?? 0 }));
        }

        const result = runSurferDualBackgroundPipeline(points, file.name, 'kml', true, elevSource);
        if (processRunIdRef.current !== runId) return;
        commitSuiteResult(result);
        setSelectedFormatId('mod1_f1');
        setSelectedFileName(file.name);
        const centerLatVal =
          result.terrainGrid.bounds.minY +
          (result.terrainGrid.bounds.maxY - result.terrainGrid.bounds.minY) / 2;
        const centerLonVal =
          result.terrainGrid.bounds.minX +
          (result.terrainGrid.bounds.maxX - result.terrainGrid.bounds.minX) / 2;
        setGalilo((prev) => ({
          ...prev,
          coordinateInput: `${centerLatVal.toFixed(6)},${centerLonVal.toFixed(6)}`,
        }));
        setStatusText(`Tamamlandı · ${points.length} nokta`);
      } else {
        setStatusText('Cihaz / veri dosyası işleniyor');
        const parsed = parseDatOrCsvContent(text, galilo.swapCoords, parsedCenter);
        await new Promise((r) => setTimeout(r, 16));
        const elevLabel =
          parsed.deviceKind === 'gpr_3d'
            ? '3D Yeraltı Radar Verisi'
            : parsed.deviceKind === 'gpr_2d'
              ? '2D Yeraltı Radar Verisi'
              : parsed.deviceKind === 'sensor_3d'
                ? '3D Sensör Verisi'
                : parsed.deviceKind === 'matrix'
                  ? 'Matris Sensör Verisi'
                  : 'Yerel Dosya';
        const result = runSurferDualBackgroundPipeline(
          parsed.points,
          file.name,
          'file',
          parsed.isGeographic,
          elevLabel,
          undefined,
          {
            exactSurferGrid: parsed.isFerganiV3,
            pregridded: parsed.pregridded,
            sensorMode: parsed.sensorMode,
            deviceKind: parsed.deviceKind,
            unitLabel: parsed.unitLabel,
            volumetricSamples: parsed.volumetricSamples,
          }
        );
        if (processRunIdRef.current !== runId) return;
        commitSuiteResult(result);
        setSelectedFormatId('mod1_f1');
        setSelectedFileName(file.name);
        setStatusText(`Tamamlandı · ${parsed.points.length} nokta (${result.processingTimeMs} ms)`);
      }

      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setMobileControlsOpen(false);
      }
      if (surferOpts.show3D) {
        setViewMode('iso3d');
      }
    } catch (err) {
      if (processRunIdRef.current !== runId) return;
      const msg = err instanceof Error ? err.message : 'Dosya okunamadı.';
      setErrorMsg(msg);
      setStatusText('Hata');
    } finally {
      if (processRunIdRef.current === runId) {
        setIsProcessing(false);
      }
    }
  };

  // Jump map to typed coordinates ("Git")
  const handleGoToCoordinate = useCallback(() => {
    try {
      parseCoordinateString(galilo.coordinateInput);
      setErrorMsg(null);
      setViewMode('map');
      setSurferOpts((prev) => ({ ...prev, show3D: false }));
      setMapFocusNonce((n) => n + 1);
      if (typeof window !== 'undefined' && window.innerWidth < 1024) {
        setMobileControlsOpen(false);
      }
      setStatusText('Koordinata gidildi');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Geçerli bir koordinat girin.';
      setErrorMsg(msg);
    }
  }, [galilo.coordinateInput]);

  // Capture device GPS coordinates (Mobile & Desktop Browser Geolocation)
  const handleUseDeviceLocation = () => {
    if (!navigator.geolocation) {
      setErrorMsg('Bu cihaz veya tarayıcı konum servisini desteklemiyor.');
      return;
    }
    setStatusText('Cihaz konumu alınıyor');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coord = `${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`;
        setGalilo((prev) => ({ ...prev, coordinateInput: coord }));
        setMapFocusNonce((n) => n + 1);
        setStatusText('Konum güncellendi');
      },
      () => {
        setErrorMsg('Konum izni reddedildi veya alınamadı.');
        setStatusText('Hazır');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  // Export High-Resolution 2D Color Relief PNG (3200x2400)
  const handleExport2DRelief = () => {
    if (!suite || !activeGrid) return;
    const canvas = renderHighRes2DReliefCanvas({
      grid: activeGrid,
      rampId: activeColorRamp,
      showContours: surferOpts.showContours,
      removeAxes: surferOpts.removeAxes,
      title: `${suite.sourceName} · ${activeGrid.label}`,
      width: 3200,
      height: 2400,
    });
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `color_raliyef_2b_${Date.now()}.png`;
      a.click();
      URL.revokeObjectURL(url);
    }, 'image/png');
  };

  // Export High-Resolution 3D Isometric Perspective PNG (2400x1800)
  const handleExport3DIsometric = () => {
    if (!suite || !iso3DRef.current) return;
    iso3DRef.current.exportHighResPng(`izometrik_3d_${Date.now()}.png`);
  };

  // Export High-Resolution 4D Volumetric Voxler PNG (2400x1800)
  const handleExport4DVoxler = () => {
    if (!suite || !vox4DRef.current) return;
    vox4DRef.current.exportHighResPng(`volumetrik_4d_${Date.now()}.png`);
  };

  // Export High-Resolution 12-Layer Surfer Dual Sheet PNG (3600x3600)
  const handleExport12Layers = () => {
    if (!suite) return;
    const canvas = renderSurfer12LayersCanvas(
      suite,
      modeGroup,
      surferOpts.showContours,
      surferOpts.removeAxes,
      3600,
      3600
    );
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `akinci_12_katman_${modeGroup}_${Date.now()}.png`;
      a.click();
      URL.revokeObjectURL(url);
    }, 'image/png');
  };

  // Export raw DAT or GRD
  const handleDownloadDat = () => {
    if (!suite) return;
    const isY1 = suite.sourceName.includes('Yöntem 1');
    const isY2 = suite.sourceName.includes('Yöntem 2');
    const isY3 = suite.sourceName.includes('Yöntem 3');
    const customDat = lastCustomDatRef.current;
    const activeFmt = galilo.datFormat ?? 'wgs84';
    const useCustom =
      customDat !== null &&
      customDat.swapCoords === galilo.swapCoords &&
      ((isY3 && customDat.method === 'yontem3') ||
        (isY2 && customDat.method === 'yontem2' && (customDat.datFormat ?? 'wgs84') === activeFmt));
    const text = useCustom
      ? customDat.datContent
      : serializeToDat(suite.rawPoints, galilo.swapCoords);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isY1
      ? 'yontem_1.dat'
      : isY2
        ? 'yontem_2.dat'
        : isY3
          ? 'yontem_3.dat'
          : `akinci_izgara_${Date.now()}.dat`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadCsv = () => {
    if (!suite) return;
    const isY1 = suite.sourceName.includes('Yöntem 1');
    const isY2 = suite.sourceName.includes('Yöntem 2');
    const isY3 = suite.sourceName.includes('Yöntem 3');
    const customDat = lastCustomDatRef.current;
    const activeFmt = galilo.datFormat ?? 'wgs84';
    const useCustom =
      customDat !== null &&
      customDat.swapCoords === galilo.swapCoords &&
      ((isY3 && customDat.method === 'yontem3') ||
        (isY2 && customDat.method === 'yontem2' && (customDat.datFormat ?? 'wgs84') === activeFmt));
    const text = useCustom
      ? convertDatToCsv(customDat.datContent)
      : serializeToCsv(
          suite.rawPoints,
          galilo.swapCoords,
          suite.terrainGrid.bounds.isGeographic
        );
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = isY1
      ? 'yontem_1.csv'
      : isY2
        ? 'yontem_2.csv'
        : isY3
          ? 'yontem_3.csv'
          : `akinci_izgara_${Date.now()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadGrd = () => {
    if (!suite || !activeGrid) return;
    const text = serializeToSurferAsciiGrd(activeGrid);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `analiz_izgara_${Date.now()}.grd`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadKmz = async () => {
    const geoLayers: KmzExportParams[] = [];

    surveyLayers.forEach((entry, idx) => {
      const layerGrid =
        entry.analysisLayer === 'terrain'
          ? entry.suite.terrainGrid
          : entry.suite.formats.find((f) => f.id === entry.selectedFormatId) ||
            entry.suite.anomalyGrid;
      if (!layerGrid || !layerGrid.bounds.isGeographic) return;

      const resolvedAnoms = resolveSuiteAnomalies(entry.suite, layerGrid);
      const layerFilteredAnoms = resolvedAnoms.filter(
        (a) => a.depthM >= minDepthM && (maxDepthM === null || a.depthM <= maxDepthM)
      );

      const layerCenterLat = (layerGrid.bounds.minY + layerGrid.bounds.maxY) * 0.5;
      const layerCenterLon = (layerGrid.bounds.minX + layerGrid.bounds.maxX) * 0.5;

      geoLayers.push({
        grid: layerGrid,
        layerName: `${idx + 1}. Parça`,
        sourceName: entry.suite.sourceName,
        centerLat: layerCenterLat,
        centerLon: layerCenterLon,
        colorRamp: entry.colorRamp,
        showContours: surferOpts.showContours,
        overlayOpacity: entry.opacity,
        visible: entry.visible,
        anomalies: layerFilteredAnoms,
      });
    });

    if (geoLayers.length === 0) return;

    try {
      setErrorMsg(null);
      setStatusText(
        geoLayers.length > 1
          ? `KMZ hazırlanıyor (${geoLayers.length} katman)`
          : 'KMZ hazırlanıyor'
      );
      const blob = await exportMapLayersToKmzBlob({
        documentName:
          geoLayers.length > 1
            ? `AKINCI GEO·TERA PRO · ${geoLayers.length} Katmanlı Analiz`
            : `${geoLayers[0].sourceName} · ${geoLayers[0].grid.label}`,
        layers: geoLayers,
      });

      let filename = `harita_katman_${Date.now()}.kmz`;
      if (geoLayers.length > 1) {
        filename = `akinci_harita_${geoLayers.length}_katman.kmz`;
      } else {
        const src = geoLayers[0].sourceName;
        const isY1 = src.includes('Yöntem 1');
        const isY2 = src.includes('Yöntem 2');
        const isY3 = src.includes('Yöntem 3');
        filename = isY1
          ? 'yontem_1_katman.kmz'
          : isY2
            ? 'yontem_2_katman.kmz'
            : isY3
              ? 'yontem_3_katman.kmz'
              : filename;
      }

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setStatusText(
        geoLayers.length > 1
          ? `KMZ indirildi (${geoLayers.length} katman)`
          : 'KMZ indirildi'
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'KMZ dosyası oluşturulamadı.';
      setErrorMsg(msg);
      setStatusText('Hata');
    }
  };

  const handleDownloadSurferPackage = async () => {
    if (!suite) return;
    try {
      setErrorMsg(null);
      const blob = await exportSurferPackageToZipBlob({
        suite,
        colorRamp: activeColorRamp,
        removeAxes: surferOpts.removeAxes,
      });
      const isY1 = suite.sourceName.includes('Yöntem 1');
      const isY2 = suite.sourceName.includes('Yöntem 2');
      const isY3 = suite.sourceName.includes('Yöntem 3');
      const filename = isY1
        ? 'yontem_1_katman_paketi.zip'
        : isY2
          ? 'yontem_2_katman_paketi.zip'
          : isY3
            ? 'yontem_3_katman_paketi.zip'
            : `katman_paketi_${Date.now()}.zip`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Katman paketi oluşturulamadı.';
      setErrorMsg(msg);
    }
  };

  const handleDownloadMarkerReportTxt = useCallback(() => {
    if (assessedCustomMarkers.length === 0) return;
    const now = new Date();
    const pad2 = (n: number) => String(n).padStart(2, '0');
    const timestamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}:${pad2(now.getSeconds())}`;
    const fileTag = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}_${pad2(now.getHours())}${pad2(now.getMinutes())}`;
    const methodLabel =
      galilo.method === 'yontem1'
        ? 'Yöntem 1'
        : galilo.method === 'yontem2'
          ? 'Yöntem 2'
          : 'Yöntem 3';

    const lines: string[] = [
      '═══════════════════════════════════════════════════════════════════════════════',
      '                        ⚠️  ÖNEMLİ YASAL UYARI  ⚠️',
      '═══════════════════════════════════════════════════════════════════════════════',
      '',
      '1) 2863 SAYILI KÜLTÜR VE TABİAT VARLIKLARINI KORUMA KANUNU VE YASAL İZİN',
      '   Türkiye Cumhuriyeti sınırları içerisinde yetkili makamlardan (Kültür ve',
      '   Turizm Bakanlığı, ilgili Müze Müdürlüğü ve mülki idare amirliklerinden)',
      '   usulsüz veya izinsiz olarak fiilî kazı, sondaj ya da herhangi bir şekilde',
      '   zemin altı araştırma faaliyeti yürütülmesi 2863 sayılı Kültür ve Tabiat',
      '   Varlıklarını Koruma Kanunu ile ilgili mevzuat hükümleri uyarınca SUÇ',
      '   TEŞKİL ETMEKTEDİR. Her türlü saha çalışması öncesinde gerekli resmî',
      '   izin ve ruhsatların alınması münhasıran kullanıcıya aittir. İşbu yasal',
      '   uyarı, yazılımı kullanan kişi ile raporu inceleyen veya paylaşan tüm',
      '   2. ve 3. şahıslara hukuken tebliğ edilmiş hükmünde olup; izinsiz',
      '   faaliyetlerden doğabilecek her türlü cezai, hukuki ve idari sorumluluktan',
      '   AKINCI AUTO hiçbir suretle sorumlu tutulamaz.',
      '',
      '2) ANALİZ SONUÇLARININ NİTELİĞİ, DOĞRULUĞU VE SORUMLULUK SINIRLAMASI',
      '   Bu yazılım tarafından üretilen yapay zekâ destekli analiz çıktıları,',
      '   anomali tespitleri, derinlik tahminleri ve koordinat verileri yalnızca',
      '   ön değerlendirme ve YÖNLENDİRİCİ niteliktedir. Üretilen hiçbir veri',
      '   %100 doğruluk veya kesinlik garantisi taşımamakta olup resmî ya da kesin',
      '   delil/veri olarak kabul edilemez. Saha uygulaması öncesinde kalibreli',
      '   jeofizik ölçüm cihazları ve yetkili uzman eşliğinde yerinde doğrulama',
      '   kontrolü yapılması şarttır. Verilerin hatalı veya izinsiz kullanımından',
      '   doğabilecek doğrudan ya da dolaylı hiçbir zarardan AKINCI AUTO sorumlu',
      '   değildir.',
      '',
      '========================================================================',
      'AKINCI GEO-TERA PRO · İŞARETÇİ KOORDİNAT VE YERALTI ANALİZ RAPORU',
      '========================================================================',
      `Rapor Tarihi       : ${timestamp}`,
      `Merkez Koordinat   : ${parsedCenter.lat.toFixed(6)}, ${parsedCenter.lon.toFixed(6)}`,
      `Tarama Ayarı       : ${galilo.areaM2} m² · Grid ${galilo.gridIntervalM} m · ${methodLabel}`,
      `Toplam İşaretçi    : ${assessedCustomMarkers.length} nokta`,
      `Analiz Katmanları  : ${evaluableLayersForMarkers.length} coğrafi katman`,
      '------------------------------------------------------------------------',
      '',
      '========================================================================',
      'SONUÇ KOORDİNATLARI',
      ...assessedCustomMarkers.map(
        (m) => `(${m.index}) ${m.lat.toFixed(6)}, ${m.lon.toFixed(6)}`
      ),
      '========================================================================',
      '',
    ];

    assessedCustomMarkers.forEach((m) => {
      const depthText = !m.hasCoverage
        ? 'Belirlenemedi (Analiz Alanı Dışında)'
        : m.depthM !== null && m.depthM > 0
          ? `${m.depthM.toFixed(2)} m${m.depthMinM !== null && m.depthMaxM !== null ? ` (Tahmini Bant: ${m.depthMinM.toFixed(2)} - ${m.depthMaxM.toFixed(2)} m)` : ''}`
          : '0.00 m (Doğal Zemin / Yüzey)';
      const layerText = m.layerLabel
        ? `${m.layerLabel}${m.sourceName ? ` (${m.sourceName})` : ''}`
        : 'Analiz Katmanı Yok';
      const confText = m.hasCoverage
        ? `%${m.confidencePct}${m.contrastSigma !== null ? ` (Sinyal Kontrastı: ${m.contrastSigma.toFixed(2)}σ)` : ''}`
        : '%0 (Analiz Yok)';

      lines.push(`[${m.index}] RAPTİYE #${m.index}`);
      lines.push(`  Koordinat (Enlem, Boylam) : ${m.lat.toFixed(6)}, ${m.lon.toFixed(6)}`);
      lines.push(`  Kapsayan Katman           : ${layerText}`);
      lines.push(`  Tahmini Derinlik          : ${depthText}`);
      lines.push(`  Tahmini Anomali Başlığı   : ${m.anomalyTitle}`);
      lines.push(`  Tahmini Anomali Yorumu    : ${m.comment}`);
      lines.push(`  Tahmini % Güvenirlik      : ${confText}`);
      lines.push('');
    });

    lines.push('========================================================================');

    const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `akinci_isaretci_raporu_${fileTag}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    setStatusText(`TXT Rapor indirildi (${assessedCustomMarkers.length} işaretçi)`);
  }, [assessedCustomMarkers, evaluableLayersForMarkers.length, galilo.areaM2, galilo.gridIntervalM, galilo.method, parsedCenter.lat, parsedCenter.lon]);

  const isAiStudioDevWorkspace = useMemo(() => {
    if (typeof window === 'undefined') return false;
    const host = window.location.hostname;
    const isDevHost = host.startsWith('ais-dev-') || host === 'localhost' || host === '127.0.0.1';
    let inAiStudioFrame = false;
    try {
      inAiStudioFrame = window.self !== window.top;
    } catch {
      inAiStudioFrame = true;
    }
    const isStandalone =
      Boolean(window.matchMedia?.('(display-mode: standalone)')?.matches) ||
      Boolean((navigator as Navigator & { standalone?: boolean }).standalone);
    const isMobileOrTablet = /Android|iPhone|iPad|iPod|Mobile|Tablet/i.test(navigator.userAgent);
    return isDevHost && inAiStudioFrame && !isStandalone && !isMobileOrTablet;
  }, []);

  const handleDownloadPython = useCallback(async () => {
    setErrorMsg('Masaüstü Python (.py) dosyası web birleşik sürümünde gömülü değil; tüm analiz ve dışa aktarım özellikleri tarayıcıda aktif.');
  }, []);

  const handleMethodChange = (method: IzgaraMethod) => {
    setGalilo((prev) => {
      if (prev.gridIntervalM > 0) {
        gridByMethodRef.current[prev.method] = prev.gridIntervalM;
      }
      if (prev.areaM2 > 0) {
        areaByMethodRef.current[prev.method] = prev.areaM2;
      }
      const def = DEFAULT_METHOD_PARAMS[method];
      const nextInterval = gridByMethodRef.current[method] ?? def.gridIntervalM;
      const nextArea = areaByMethodRef.current[method] ?? def.areaM2;
      return {
        ...prev,
        method,
        areaM2: nextArea,
        gridIntervalM: nextInterval,
        zoom: Math.max(1, Math.min(15, prev.zoom ?? DEFAULT_METHOD_PARAMS.yontem2.zoom ?? 15)),
        mod: prev.mod ?? DEFAULT_METHOD_PARAMS.yontem2.mod ?? 9,
        datFormat: prev.datFormat ?? 'wgs84',
      };
    });
  };

  // RESET: Uygulamanın tamamını bütünü ile varsayılan ayarlarına döndür
  const handleResetAll = useCallback(() => {
    processRunIdRef.current += 1;
    stopAiTour();

    try {
      localStorage.removeItem(STORAGE_KEY);
      localStorage.removeItem(MARKERS_STORAGE_KEY);
      localStorage.removeItem('akinci_galilo_surfer_state_v3');
      localStorage.removeItem('akinci_galilo_surfer_state_v2');
      localStorage.removeItem('akinci_galilo_surfer_state_v1');
    } catch {
      // ignore storage errors
    }

    baseAnchorRef.current = null;
    elevationCacheRef.current.clear();
    elevationSourceRef.current = null;
    lastCustomDatRef.current = null;
    areaByMethodRef.current = {
      yontem1: DEFAULT_METHOD_PARAMS.yontem1.areaM2,
      yontem2: DEFAULT_METHOD_PARAMS.yontem2.areaM2,
      yontem3: DEFAULT_METHOD_PARAMS.yontem3.areaM2,
    };
    gridByMethodRef.current = {
      yontem1: DEFAULT_METHOD_PARAMS.yontem1.gridIntervalM,
      yontem2: DEFAULT_METHOD_PARAMS.yontem2.gridIntervalM,
      yontem3: DEFAULT_METHOD_PARAMS.yontem3.gridIntervalM,
    };
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }

    setGalilo({ ...DEFAULT_GALILO });
    setSurferOpts({ ...DEFAULT_SURFER_OPTIONS });
    setDemEnabled(true);
    setCalibZ('');
    setViewMode('map');
    setModeGroup('mod1');
    setSelectedFormatId('mod1_f1');
    setSurveyLayers([]);
    setActiveLayerIdx(0);
    setCustomMarkers([]);
    setSelectedCustomMarkerId(null);
    setSelectedFileName('');
    setIsProcessing(false);
    setErrorMsg(null);
    setStatusText('Hazır');
    setMobileControlsOpen(true);
    setMinDepthM(0);
    setMaxDepthM(null);
    setSelectedAnomalyId(null);
    setDataPanelOpen(false);
    setDataPanelTab('table');
    setMapFocusNonce((n) => n + 1);
    setAppResetNonce((n) => n + 1);
  }, [stopAiTour]);

  // Accept grid data transferred from AKINCI Jeodezi in one click
  const lastExternalTokenRef = useRef<number>(0);
  useEffect(() => {
    if (!externalGrid || externalGrid.token === lastExternalTokenRef.current) return;
    if (externalGrid.points.length === 0) return;
    lastExternalTokenRef.current = externalGrid.token;

    try {
      const samplePoints: SamplePoint[] = externalGrid.points.map((pt) => ({
        x: pt.lon,
        y: pt.lat,
        z: pt.z,
      }));
      const coordStr = `${externalGrid.centerLat.toFixed(6)}, ${externalGrid.centerLng.toFixed(6)}`;
      setGalilo((prev) => ({
        ...prev,
        coordinateInput: coordStr,
        areaM2: Math.max(10, Math.round(externalGrid.areaM2)),
        gridIntervalM: Math.max(0.25, externalGrid.stepM),
      }));
      const result = runSurferDualBackgroundPipeline(
        samplePoints,
        externalGrid.name || 'AKINCI-SURVEY',
        'file',
        true,
        externalGrid.zSource
      );
      commitSuiteResult(result);
      setSelectedFormatId('mod1_f1');
      setSelectedFileName(`${externalGrid.name} (${externalGrid.zSource})`);
      setStatusText(
        `AKINCI Jeodezi verisi aktarıldı · ${samplePoints.length} nokta (${result.processingTimeMs} ms)`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusText(`Aktarım hatası: ${msg}`);
    }
  }, [externalGrid, commitSuiteResult]);

  return (
    <div className="h-full min-h-0 w-full flex flex-col bg-[#07090e] text-slate-100 overflow-hidden">
      {/* Hidden File Input (triggered via map toolbar Folder icon) */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".dat,.csv,.txt,.kml,.grd,.asc,.xyz,.gpr"
        onChange={handleFileChange}
        className="hidden"
      />
      {/* Top Bar Contract: [Brand title, one line] — [nav links] — [1 primary action] */}
      <header className="min-h-14 py-2 lg:py-0 lg:h-14 shrink-0 flex flex-wrap lg:flex-nowrap items-center justify-between gap-x-3 gap-y-2 sm:gap-x-6 lg:gap-8 px-3 sm:px-6 border-b border-slate-800/90 bg-[#0b0e17]">
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <div className="w-8 h-8 sm:w-9 sm:h-9 rounded-full overflow-hidden shrink-0 drop-shadow-[0_0_8px_rgba(245,158,11,0.35)]">
            <img
              src="/assets/aistudio/image_7aa250ce.png"
              alt="AKINCI GEO-TERA PRO Marka Logosu"
              className="w-full h-full object-cover object-top"
            />
          </div>
          <span className="text-sm sm:text-lg font-display font-bold tracking-tight text-slate-50 whitespace-nowrap">
            AKINCI GEO🌍TERA PRO
          </span>
        </div>

        <nav className="order-3 lg:order-none w-full lg:w-auto flex items-center gap-4 sm:gap-5 lg:gap-6 text-xs sm:text-sm font-medium overflow-x-auto no-scrollbar border-t border-slate-800/70 lg:border-t-0 pt-1.5 lg:pt-0">
          <button
            type="button"
            onClick={() => {
              setViewMode('map');
              setDataPanelOpen(false);
              setSurferOpts((prev) => ({ ...prev, show3D: false }));
            }}
            className={`py-1.5 min-h-[34px] border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              viewMode === 'map' && !dataPanelOpen
                ? 'border-cyan-400 text-cyan-300'
                : viewMode === 'map'
                  ? 'border-transparent text-slate-200 hover:text-white'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
            }`}
          >
            Harita
          </button>

          <button
            type="button"
            onClick={() => {
              if (isTourPanelActive) stopAiTour();
              setDataPanelOpen((o) => !o);
            }}
            className={`flex items-center gap-1.5 py-1.5 min-h-[34px] border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              dataPanelOpen
                ? 'border-cyan-400 text-cyan-300'
                : 'border-transparent text-slate-400 hover:text-slate-100'
            }`}
          >
            <span>Veri Paneli</span>
            {suite && dataPanelOpen && filteredAnomalies.length > 0 && (
              <span className="rounded bg-cyan-500/20 border border-cyan-500/40 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-cyan-300">
                {filteredAnomalies.length}
              </span>
            )}
          </button>

          {(
            [
              { id: 'layers12', label: '12 Katman' },
              { id: 'relief2d', label: '2B Görünüm' },
              { id: 'iso3d', label: '3D Görünüm' },
              { id: 'vox4d', label: '4D Görünüm' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setViewMode(tab.id);
                setSurferOpts((prev) => ({ ...prev, show3D: tab.id === 'iso3d' }));
              }}
              className={`py-1.5 min-h-[34px] border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === tab.id
                  ? 'border-cyan-400 text-cyan-300'
                  : 'border-transparent text-slate-400 hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={handleResetAll}
            title="Uygulamanın tamamını varsayılan ayarlarına sıfırla"
            className="flex items-center gap-1.5 rounded-lg bg-slate-800/90 hover:bg-rose-950/70 border border-slate-700 hover:border-rose-500/60 px-2.5 py-2 text-xs font-semibold text-slate-200 hover:text-rose-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5 text-rose-400" />
            <span>Reset</span>
          </button>
          {suite && (
            <button
              type="button"
              onClick={
                viewMode === 'vox4d'
                  ? handleExport4DVoxler
                  : viewMode === 'iso3d'
                    ? handleExport3DIsometric
                    : viewMode === 'layers12'
                      ? handleExport12Layers
                      : handleExport2DRelief
              }
              className="flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-2 text-xs font-semibold text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              <span className="hidden sm:inline">Yüksek Çözünürlüklü PNG</span>
              <span className="sm:hidden">PNG</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Unified Workspace */}
      <div className="relative flex-1 flex flex-col lg:flex-row min-h-0 lg:overflow-hidden">
        {/* Left-Side Guided AI Commentary Panel during active commentary */}
        {isTourPanelActive && (
          <GuidedVoiceHud
            isLoading={tourLoading}
            error={tourError}
            tour={aiTour}
            currentStepIndex={tourStepIdx}
            isPlaying={tourPlaying}
            onTogglePlay={() => setTourPlaying((p) => !p)}
            onPrevStep={() => {
              setTourStepIdx((i) => Math.max(0, i - 1));
              setTourPlaying(true);
            }}
            onNextStep={() => {
              if (!aiTour) return;
              setTourStepIdx((i) => Math.min(aiTour.steps.length - 1, i + 1));
              setTourPlaying(true);
            }}
            onSelectStep={(idx) => {
              setTourStepIdx(idx);
              setTourPlaying(true);
            }}
            onReplay={() => {
              if (audioRef.current) {
                audioRef.current.currentTime = 0;
              }
              loadedAudioKeyRef.current = '';
              setTourStepIdx(0);
              setTourPlaying(true);
            }}
            onRetry={() => startAiGuidedTour(lastOnlySelectedRef.current)}
            onClose={stopAiTour}
          />
        )}

        {/* Left-Side Veri Paneli (Windows/Desktop left dock + Tablet/Mobile left drawer) */}
        {!isTourPanelActive && dataPanelOpen && (
          <BottomDataPanel
            key={`panel-${appResetNonce}`}
            isOpen={dataPanelOpen}
            onToggleOpen={() => setDataPanelOpen((o) => !o)}
            activeTab={dataPanelTab}
            onTabChange={setDataPanelTab}
            centerLat={parsedCenter.lat}
            centerLon={parsedCenter.lon}
            areaM2={galilo.areaM2}
            suite={suite}
            activeGrid={activeGrid}
            anomalies={filteredAnomalies}
            totalDetectedCount={allAnomalies.length}
            selectedAnomalyId={selectedAnomalyId}
            onSelectAnomaly={(a) => setSelectedAnomalyId(a?.id ?? null)}
            minDepthM={minDepthM}
            maxDepthM={maxDepthM}
            onMinDepthChange={setMinDepthM}
            onMaxDepthChange={setMaxDepthM}
            colorRamp={activeColorRamp}
            showContours={surferOpts.showContours}
            removeAxes={surferOpts.removeAxes}
            slot3D={
              dataPanelOpen && dataPanelTab === '3d' ? (
                <Isometric3DVisualizer
                  ref={iso3DRef}
                  grid={activeGrid}
                  anomalies={filteredAnomalies}
                  selectedAnomalyId={selectedAnomalyId}
                  showAnomalyOverlays={true}
                  onSelectAnomaly={(a) => setSelectedAnomalyId(a.id)}
                  colorRamp={activeColorRamp}
                  showContours={surferOpts.showContours}
                  removeAxes={surferOpts.removeAxes}
                  exaggeration={surferOpts.exaggeration3D}
                  show2DInset={false}
                />
              ) : null
            }
          />
        )}

        {/* Left Control Column & Mobile Toggle visible in Harita view when AI tour and Veri Paneli are closed */}
        {viewMode === 'map' && !isTourPanelActive && (
          <>
            <div className="lg:hidden flex items-center justify-between px-4 py-2 bg-[#0b0e17] border-b border-slate-800">
              <button
                type="button"
                onClick={() => setMobileControlsOpen((o) => !o)}
                className="flex items-center gap-2 text-xs font-semibold text-slate-200 min-h-[38px] cursor-pointer"
              >
                <SlidersHorizontal className="w-4 h-4 text-cyan-400" />
                {mobileControlsOpen ? 'Kontrol Panelini Gizle' : 'Analiz Kontrolleri'}
              </button>
              <span className="text-xs font-mono text-slate-400 truncate max-w-[160px]">{statusText}</span>
            </div>

            <aside
              className={`${
                mobileControlsOpen ? 'flex' : 'hidden'
              } ${dataPanelOpen ? 'hidden lg:hidden' : 'lg:flex'} flex-col w-full lg:w-[355px] xl:w-[380px] shrink-0 border-b lg:border-b-0 lg:border-r border-slate-800/90 bg-[#0b0e17] overflow-y-auto`}
            >
          <div className="p-4 sm:p-5 space-y-6">
            {/* BÖLÜM 1: GALİLO */}
            <section aria-labelledby="galilo-heading" className="space-y-4">
              <div className="flex items-center justify-between">
                <h2
                  id="galilo-heading"
                  className="text-sm font-display font-semibold tracking-tight text-slate-100"
                >
                  Koordinat ve Izgara
                </h2>
                <span className="text-xs font-mono text-slate-500">{statusText}</span>
              </div>

              {/* Koordinat Inputu */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="coord-input" className="text-xs font-medium text-slate-300">
                    Koordinat (Enlem, Boylam)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setGalilo((prev) => ({ ...prev, hideCoordinates: !prev.hideCoordinates }))
                    }
                    className="flex items-center gap-1 text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    {galilo.hideCoordinates ? (
                      <>
                        <Eye className="w-3 h-3" /> Göster
                      </>
                    ) : (
                      <>
                        <EyeOff className="w-3 h-3" /> Gizle
                      </>
                    )}
                  </button>
                </div>
                <div className="flex items-center gap-1.5">
                  <div className="relative flex-1 min-w-0">
                    <input
                      id="coord-input"
                      type={galilo.hideCoordinates ? 'password' : 'text'}
                      value={galilo.coordinateInput}
                      onChange={(e) =>
                        setGalilo((prev) => ({ ...prev, coordinateInput: e.target.value }))
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          handleGoToCoordinate();
                        }
                      }}
                      placeholder="37.626627,37.983345"
                      className="w-full min-h-[44px] rounded-lg border border-slate-800 bg-[#07090e] px-2.5 py-2 text-xs sm:text-sm font-mono tabular-nums text-slate-100 placeholder:text-slate-600 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleGoToCoordinate}
                    title="Girilen Koordinata Git"
                    className="min-h-[44px] px-3 flex items-center justify-center rounded-lg border border-slate-700 bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-cyan-300 transition-colors cursor-pointer shrink-0"
                  >
                    Git
                  </button>
                  <button
                    type="button"
                    onClick={handleUseDeviceLocation}
                    title="Cihaz Konumunu Kullan"
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg border border-slate-800 bg-[#07090e] hover:border-slate-700 text-cyan-400 transition-colors cursor-pointer shrink-0"
                  >
                    <MapPin className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* İşaretçi Koordinat Listesi (1, 2, 3...) */}
              <div className="space-y-2 rounded-lg border border-slate-800/90 bg-[#07090e]/75 p-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="text-xs font-semibold text-slate-200 truncate">
                      Koordinat Listesi
                    </span>
                    <span className="rounded bg-cyan-500/15 border border-cyan-500/35 px-1.5 py-0.5 text-[10px] font-mono tabular-nums text-cyan-300">
                      {assessedCustomMarkers.length}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      disabled={assessedCustomMarkers.length === 0}
                      onClick={handleDownloadMarkerReportTxt}
                      title="İşaretçi Koordinatları, Derinlik, Anomali Yorumu ve % Güvenirlik TXT Raporu İndir"
                      className="flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold border border-cyan-500/40 bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      <FileText className="w-3 h-3 shrink-0" />
                      <span>TXT Rapor</span>
                    </button>
                    {assessedCustomMarkers.length > 0 && (
                      <button
                        type="button"
                        onClick={handleClearCustomMarkers}
                        title="Tüm İşaretçileri Temizle"
                        aria-label="Tüm İşaretçileri Temizle"
                        className="p-1 rounded border border-rose-500/35 bg-rose-950/50 hover:bg-rose-900/70 text-rose-300 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>

                {assessedCustomMarkers.length === 0 ? (
                  <p className="text-[11px] leading-snug text-slate-400">
                    Harita araç çubuğundaki işaretçi simgesine basıp harita üzerinde tıklayarak 1, 2, 3 numaralı raptiyeler ekleyebilirsiniz.
                  </p>
                ) : (
                  <div className="max-h-56 overflow-y-auto space-y-1.5 pr-0.5">
                    {assessedCustomMarkers.map((m) => {
                      const isSelected = m.markerId === selectedCustomMarkerId;
                      const coordText = galilo.hideCoordinates
                        ? '••.••••••, ••.••••••'
                        : `${m.lat.toFixed(6)}, ${m.lon.toFixed(6)}`;
                      const depthBadge = !m.hasCoverage
                        ? 'Analiz Dışı'
                        : m.depthM !== null && m.depthM > 0
                          ? `${m.depthM.toFixed(2)} m`
                          : '0.00 m';
                      return (
                        <div
                          key={m.markerId}
                          className={`rounded-md border p-2 transition-colors ${
                            isSelected
                              ? 'border-amber-400/70 bg-amber-500/10'
                              : 'border-slate-800 bg-[#0b0e17]/90 hover:border-slate-700'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedCustomMarkerId(m.markerId);
                                setViewMode('map');
                                setMarkerFocusNonce((n) => n + 1);
                              }}
                              title={`#${m.index} raptiyesine odaklan`}
                              className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <span
                                className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-mono font-bold shrink-0 ${
                                  isSelected
                                    ? 'bg-amber-400 text-[#07090e]'
                                    : 'bg-cyan-500 text-white'
                                }`}
                              >
                                {m.index}
                              </span>
                              <span className="text-[11px] font-mono tabular-nums text-slate-100 truncate">
                                {coordText}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleRemoveCustomMarker(m.markerId)}
                              title={`#${m.index} işaretçisini sil`}
                              aria-label={`#${m.index} işaretçisini sil`}
                              className="p-0.5 rounded text-slate-400 hover:text-rose-300 cursor-pointer shrink-0"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <div className="mt-1 pl-7 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10px] font-mono tabular-nums">
                            <span className="text-amber-300 font-semibold">
                              Derinlik: {depthBadge}
                            </span>
                            <span className="text-slate-600">·</span>
                            <span
                              className={
                                m.confidencePct >= 65
                                  ? 'text-emerald-300 font-semibold'
                                  : m.confidencePct >= 30
                                    ? 'text-cyan-300'
                                    : 'text-slate-400'
                              }
                            >
                              Güvenirlik: %{m.confidencePct}
                            </span>
                          </div>
                          <p className="mt-0.5 pl-7 text-[10px] leading-snug text-slate-300 line-clamp-2">
                            {m.anomalyTitle}
                          </p>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Parametreler */}
              <div className="space-y-3 pt-1">
                <p className="text-xs font-medium text-slate-400">Parametreler</p>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="area-input" className="text-xs text-slate-400 block">
                      Alan (m²)
                    </label>
                    <input
                      id="area-input"
                      type="number"
                      min={100}
                      step={100}
                      value={galilo.areaM2}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value) || 0;
                        setGalilo((prev) => {
                          if (val > 0) areaByMethodRef.current[prev.method] = val;
                          return {
                            ...prev,
                            areaM2: val,
                          };
                        });
                      }}
                      className="w-full min-h-[42px] rounded-lg border border-slate-800 bg-[#07090e] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="grid-input" className="text-xs text-slate-400 block">
                      Grid Aralığı (m)
                    </label>
                    <input
                      id="grid-input"
                      type="number"
                      min={0.25}
                      step={0.1}
                      value={galilo.gridIntervalM}
                      onChange={(e) => {
                        const val = parseFloat(e.target.value) || 0;
                        setGalilo((prev) => {
                          if (val > 0) gridByMethodRef.current[prev.method] = val;
                          return {
                            ...prev,
                            gridIntervalM: val,
                          };
                        });
                      }}
                      className="w-full min-h-[42px] rounded-lg border border-slate-800 bg-[#07090e] px-3 py-2 text-sm font-mono tabular-nums text-slate-100 focus:border-cyan-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div className="space-y-1">
                  <span className="text-xs text-slate-400 block">Izgara Yöntemi</span>
                  <div className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-[#07090e] border border-slate-800">
                    <button
                      type="button"
                      onClick={() => handleMethodChange('yontem1')}
                      title="Yöntem 1"
                      className={`min-h-[38px] rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        galilo.method === 'yontem1'
                          ? 'bg-slate-800 text-cyan-300 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Yöntem 1
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMethodChange('yontem2')}
                      title="Yöntem 2"
                      className={`min-h-[38px] rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        galilo.method === 'yontem2'
                          ? 'bg-slate-800 text-cyan-300 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Yöntem 2
                    </button>
                    <button
                      type="button"
                      onClick={() => handleMethodChange('yontem3')}
                      title="Yöntem 3"
                      className={`min-h-[38px] rounded-md text-xs font-medium transition-colors cursor-pointer ${
                        galilo.method === 'yontem3'
                          ? 'bg-slate-800 text-cyan-300 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Yöntem 3
                    </button>
                  </div>
                </div>

                {galilo.method === 'yontem2' && (
                  <div className="space-y-2.5 pt-1 rounded-lg border border-slate-800/80 bg-[#07090e]/60 p-2.5">
                    <div className="grid grid-cols-2 gap-3">
                      <div className="space-y-1">
                        <span className="text-xs text-slate-400 block">Ölçek Seviyesi</span>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              setGalilo((prev) => ({
                                ...prev,
                                zoom: Math.max(1, (prev.zoom ?? 15) - 1),
                              }))
                            }
                            className="min-h-[38px] w-9 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-sm font-bold text-slate-200 cursor-pointer"
                          >
                            -
                          </button>
                          <span className="flex-1 min-h-[38px] flex items-center justify-center rounded-md border border-slate-800 bg-[#07090e] text-sm font-mono tabular-nums text-cyan-300 font-semibold">
                            {Math.min(15, galilo.zoom ?? 15)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setGalilo((prev) => ({
                                ...prev,
                                zoom: Math.min(15, (prev.zoom ?? 15) + 1),
                              }))
                            }
                            className="min-h-[38px] w-9 rounded-md border border-slate-700 bg-slate-800 hover:bg-slate-700 text-sm font-bold text-slate-200 cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1">
                        <label htmlFor="y3-mod-input" className="text-xs text-slate-400 block">
                          Hassasiyet Modu
                        </label>
                        <input
                          id="y3-mod-input"
                          type="number"
                          min={1}
                          max={30}
                          step={1}
                          value={galilo.mod ?? 9}
                          onChange={(e) => {
                            const raw = parseInt(e.target.value, 10);
                            setGalilo((prev) => ({
                              ...prev,
                              mod: Number.isNaN(raw) ? 1 : Math.max(1, Math.min(30, raw)),
                            }));
                          }}
                          className="w-full min-h-[38px] rounded-md border border-slate-800 bg-[#07090e] px-3 py-1.5 text-sm font-mono tabular-nums text-slate-100 focus:border-cyan-500 focus:outline-none"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 items-end">
                      <div className="space-y-1">
                        <label htmlFor="y3-format-select" className="text-xs text-slate-400 block">
                          DAT Formatı
                        </label>
                        <select
                          id="y3-format-select"
                          value={galilo.datFormat ?? 'wgs84'}
                          onChange={(e) =>
                            setGalilo((prev) => ({
                              ...prev,
                              datFormat: e.target.value as 'wgs84' | 'utm' | 'both',
                            }))
                          }
                          className="w-full min-h-[36px] rounded-md border border-slate-800 bg-[#07090e] px-2.5 text-xs font-mono text-slate-100 focus:border-cyan-500 focus:outline-none cursor-pointer"
                        >
                          <option value="wgs84">WGS84</option>
                          <option value="utm">UTM</option>
                          <option value="both">WGS84 + UTM</option>
                        </select>
                      </div>

                      <label className="flex items-center gap-2 min-h-[36px] px-2.5 rounded-md border border-slate-800 bg-[#07090e] cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={galilo.swapCoords}
                          onChange={(e) =>
                            setGalilo((prev) => ({ ...prev, swapCoords: e.target.checked }))
                          }
                          className="w-3.5 h-3.5 accent-cyan-500 rounded cursor-pointer"
                        />
                        <span className="text-[11px] text-slate-300 truncate">
                          Boylam, Enlem (X, Y)
                        </span>
                      </label>
                    </div>
                  </div>
                )}
              </div>

              {/* 5. Yükseklik (DEM) ve Kalibrasyon */}
              <div className="space-y-2.5 rounded-lg border border-slate-800/90 bg-[#0b101b] p-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Mountain className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                    <h3 className="text-xs font-semibold text-cyan-400 truncate">
                      5. Yükseklik (DEM) ve Kalibrasyon
                    </h3>
                  </div>
                  <label
                    title={
                      demEnabled
                        ? 'Aktif: Yöntem 1/2/3 Copernicus GLO-30 kullanır'
                        : 'Pasif: Yöntem 1/2/3 eski düzende çalışır'
                    }
                    className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-200 cursor-pointer select-none shrink-0"
                  >
                    <input
                      type="checkbox"
                      checked={demEnabled}
                      onChange={(e) => handleDemEnabledChange(e.target.checked)}
                      className="w-3.5 h-3.5 accent-cyan-500 rounded cursor-pointer"
                    />
                    <span className={demEnabled ? 'text-cyan-300' : 'text-slate-500'}>
                      {demEnabled ? 'Aktif' : 'Pasif'}
                    </span>
                  </label>
                </div>

                <div className={`space-y-2.5 transition-opacity ${demEnabled ? 'opacity-100' : 'opacity-45'}`}>
                  <div>
                    <label htmlFor="geotera-dem-source" className="text-[11px] font-medium text-slate-300 block mb-1">
                      DEM Veri Kaynağı
                    </label>
                    <select
                      id="geotera-dem-source"
                      value="glo30"
                      disabled={!demEnabled}
                      onChange={() => {}}
                      className="w-full min-h-[38px] px-2.5 py-1.5 text-xs font-sans bg-[#07090e] text-slate-100 border border-slate-800 focus:border-amber-500 rounded-md focus:outline-none transition-colors cursor-pointer disabled:cursor-not-allowed"
                    >
                      <option value="glo30">{selectedDemSpec.label}</option>
                    </select>
                    <p className="mt-1 text-[10px] text-slate-500 leading-snug">
                      {demEnabled
                        ? selectedDemSpec.resolutionNote
                        : 'Pasif: Yöntem 1, Yöntem 2 ve Yöntem 3 eski düzen kendi veri kaynaklarıyla çalışır.'}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Kendi RTK / GNSS / İHA ölçüm dosyanızı (.dat, .csv, .txt, .kml, .grd) yükleyin"
                    className="w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-medium text-amber-300 bg-[#07090e] hover:bg-[#141b29] border border-amber-500/40 rounded-md transition-colors cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Yerel Ölçüm / DEM Yükle</span>
                  </button>

                  <div className="pt-0.5">
                    <label htmlFor="geotera-calib-z" className="text-[11px] font-medium text-slate-300 block mb-1">
                      Referans Merkez Kotu Eşitle (Otomatik DEM)
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        id="geotera-calib-z"
                        type="text"
                        inputMode="decimal"
                        disabled={!demEnabled}
                        placeholder={
                          currentCenterZ !== null ? currentCenterZ.toFixed(3) : 'Otomatik'
                        }
                        value={calibZ}
                        onChange={(e) => setCalibZ(e.target.value)}
                        className="flex-1 min-w-0 min-h-[34px] px-2.5 py-1 text-xs font-mono tabular-nums bg-[#07090e] text-slate-100 border border-slate-800 focus:border-cyan-500 rounded-md focus:outline-none disabled:cursor-not-allowed"
                      />
                      <button
                        type="button"
                        disabled={!demEnabled || !suite}
                        onClick={handleCalibrateCenterZ}
                        className="min-h-[34px] px-3 py-1 text-[11px] font-semibold text-slate-100 bg-[#141b29] hover:bg-[#1b2538] disabled:opacity-40 border border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
                      >
                        Eşitle
                      </button>
                    </div>
                    <p className="mt-1 text-[10px] text-slate-500 leading-snug">
                      Gerçek DEM kotu çekildiğinde otomatik dolar; isterseniz el ile RTK kotu girip eşitleyebilirsiniz.
                    </p>
                  </div>
                </div>
              </div>

              {/* Tüm İşlemleri Otomatik Başlat */}
              <button
                type="button"
                disabled={isProcessing}
                onClick={handleRunAutomaticProcess}
                className="w-full min-h-[46px] flex items-center justify-center gap-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-700 disabled:text-slate-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current" />
                {isProcessing ? 'İşleniyor...' : 'Tüm İşlemleri Otomatik Başlat'}
              </button>
            </section>

            <hr className="border-slate-800/80" />

            {/* BÖLÜM 2: SURFER DUAL (Aksları Kaldır, Kontur) */}
            <section aria-labelledby="surfer-heading" className="space-y-4">
              <div className="flex items-center justify-between">
                <h2
                  id="surfer-heading"
                  className="text-sm font-display font-semibold tracking-tight text-slate-100"
                >
                  Görünüm Seçenekleri
                </h2>
                {selectedFileName && (
                  <span className="text-xs font-mono text-cyan-400 truncate max-w-[150px]">
                    {selectedFileName}
                  </span>
                )}
              </div>

              {/* Aksları Kaldır · KONTUR */}
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center justify-center gap-2 min-h-[44px] px-2 rounded-lg border border-slate-800 bg-[#07090e] hover:border-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={surferOpts.removeAxes}
                    onChange={(e) =>
                      setSurferOpts((prev) => ({ ...prev, removeAxes: e.target.checked }))
                    }
                    className="w-4 h-4 accent-cyan-500 rounded cursor-pointer"
                  />
                  <span className="text-xs font-medium text-slate-200 whitespace-nowrap">
                    Aksları Kaldır
                  </span>
                </label>

                <label className="flex items-center justify-center gap-2 min-h-[44px] px-2 rounded-lg border border-slate-800 bg-[#07090e] hover:border-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={surferOpts.showContours}
                    onChange={(e) =>
                      setSurferOpts((prev) => ({ ...prev, showContours: e.target.checked }))
                    }
                    className="w-4 h-4 accent-cyan-500 rounded cursor-pointer"
                  />
                  <span className="text-xs font-medium text-slate-200 whitespace-nowrap">
                    KONTUR
                  </span>
                </label>
              </div>
            </section>

            {/* Error Alert */}
            {errorMsg && (
              <div
                role="alert"
                className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3.5 py-2.5 text-xs text-rose-200"
              >
                {errorMsg}
              </div>
            )}

            {/* Export & Data Download Section */}
            <section className="space-y-3 pt-1 border-t border-slate-800/80">
              {suite && (
                <>
                  <div className="flex items-center justify-between pt-2">
                    <span className="text-xs font-medium text-slate-300">Yüksek Çözünürlüklü Dışa Aktarım</span>
                    <span className="text-[11px] font-mono text-slate-500">
                      2400 × 1800 PNG
                    </span>
                  </div>

                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={handleExport12Layers}
                      className="min-h-[42px] flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 transition-colors cursor-pointer px-2"
                    >
                      <Download className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="truncate">12 Katman</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExport2DRelief}
                      className="min-h-[42px] flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 transition-colors cursor-pointer px-2"
                    >
                      <Download className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      <span className="truncate">2B Raliyef</span>
                    </button>

                    <button
                      type="button"
                      onClick={handleExport3DIsometric}
                      className="min-h-[42px] flex items-center justify-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-100 transition-colors cursor-pointer px-2"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="truncate">3D İzo</span>
                    </button>
                  </div>
                </>
              )}

              <div className="grid grid-cols-2 gap-2 pt-1">
                <button
                  type="button"
                  disabled={!suite}
                  onClick={handleDownloadDat}
                  title={suite ? 'DAT dosyası olarak indir' : 'Önce analiz başlatın veya dosya yükleyin'}
                  className="min-h-[38px] rounded-lg border border-slate-800 bg-[#07090e] hover:border-cyan-500/50 hover:text-cyan-200 disabled:opacity-45 disabled:hover:border-slate-800 disabled:hover:text-slate-300 disabled:cursor-not-allowed text-xs font-medium text-slate-300 transition-colors cursor-pointer"
                >
                  DAT İndir
                </button>
                <button
                  type="button"
                  disabled={!suite}
                  onClick={handleDownloadCsv}
                  title={suite ? 'CSV dosyası olarak indir' : 'Önce analiz başlatın veya dosya yükleyin'}
                  className="min-h-[38px] rounded-lg border border-slate-800 bg-[#07090e] hover:border-cyan-500/50 hover:text-cyan-200 disabled:opacity-45 disabled:hover:border-slate-800 disabled:hover:text-slate-300 disabled:cursor-not-allowed text-xs font-medium text-slate-300 transition-colors cursor-pointer"
                >
                  CSV İndir
                </button>
                <button
                  type="button"
                  disabled={!suite}
                  onClick={handleDownloadGrd}
                  title={suite ? 'GRD dosyası olarak indir' : 'Önce analiz başlatın veya dosya yükleyin'}
                  className="min-h-[38px] rounded-lg border border-slate-800 bg-[#07090e] hover:border-cyan-500/50 hover:text-cyan-200 disabled:opacity-45 disabled:hover:border-slate-800 disabled:hover:text-slate-300 disabled:cursor-not-allowed text-xs font-medium text-slate-300 transition-colors cursor-pointer"
                >
                  GRD İndir
                </button>
                <button
                  type="button"
                  disabled={geographicKmzLayerCount === 0}
                  onClick={handleDownloadKmz}
                  title={
                    !suite && geographicKmzLayerCount === 0
                      ? 'Önce analiz başlatın veya dosya yükleyin'
                      : geographicKmzLayerCount === 0
                        ? 'KMZ için coğrafi (WGS84) koordinatlı katman gereklidir'
                        : geographicKmzLayerCount > 1
                          ? `Haritadaki tüm katmanları (${geographicKmzLayerCount} parça) (.kmz) olarak indir`
                          : 'Harita katmanını (.kmz) olarak indir'
                  }
                  className="min-h-[38px] rounded-lg border border-slate-800 bg-[#07090e] hover:border-emerald-500/50 hover:text-emerald-200 disabled:opacity-45 disabled:hover:border-slate-800 disabled:hover:text-slate-300 disabled:cursor-not-allowed text-xs font-medium text-emerald-300 transition-colors cursor-pointer"
                >
                  {geographicKmzLayerCount > 1 ? `KMZ İndir (${geographicKmzLayerCount})` : 'KMZ İndir'}
                </button>
                <button
                  type="button"
                  disabled={assessedCustomMarkers.length === 0}
                  onClick={handleDownloadMarkerReportTxt}
                  title={
                    assessedCustomMarkers.length === 0
                      ? 'Önce harita araç çubuğundan en az 1 işaretçi raptiye ekleyin'
                      : `Eklenen ${assessedCustomMarkers.length} işaretçi için koordinat, derinlik, anomali yorumu ve % güvenirlik raporu (.TXT) indir`
                  }
                  className="col-span-2 min-h-[38px] flex items-center justify-center gap-1.5 rounded-lg border border-cyan-500/40 bg-cyan-500/10 hover:bg-cyan-500/20 hover:border-cyan-400/70 disabled:opacity-45 disabled:bg-[#07090e] disabled:border-slate-800 disabled:text-slate-400 disabled:cursor-not-allowed text-xs font-semibold text-cyan-200 transition-colors cursor-pointer px-3"
                >
                  <FileText className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                  <span>
                    {assessedCustomMarkers.length > 0
                      ? `İşaretçi Raporu İndir (.TXT · ${assessedCustomMarkers.length} nokta)`
                      : 'İşaretçi Raporu İndir (.TXT)'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={!suite}
                  onClick={handleDownloadSurferPackage}
                  title={
                    suite
                      ? 'Tekrarsız benzersiz katmanları (MOD 1, MOD 2 ve Topografya) PNG + .GRD + .CLR paketi olarak tek klasörlü .ZIP indir'
                      : 'Önce analiz başlatın veya dosya yükleyin'
                  }
                  className="col-span-2 min-h-[40px] flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 hover:border-amber-400/70 disabled:opacity-45 disabled:bg-[#07090e] disabled:border-slate-800 disabled:text-slate-400 disabled:cursor-not-allowed text-xs font-semibold text-amber-200 transition-colors cursor-pointer px-3"
                >
                  <Download className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  <span>Katman Paketi İndir · Benzersiz Katmanlar (ZIP)</span>
                </button>
                {isAiStudioDevWorkspace && (
                  <button
                    type="button"
                    onClick={handleDownloadPython}
                    title="Masaüstü uygulama kaynak dosyasını indir"
                    className="col-span-2 min-h-[40px] flex items-center justify-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 hover:bg-emerald-500/20 hover:border-emerald-400/70 text-xs font-semibold text-emerald-200 transition-colors cursor-pointer px-3"
                  >
                    <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>Masaüstü Uygulama Kodu İndir</span>
                  </button>
                )}
              </div>
            </section>
          </div>
        </aside>
          </>
        )}

        {/* Right Main Visualizer Stage */}
        <main className="flex-1 flex flex-col min-w-0 min-h-0 bg-[#07090e]">
          {/* Viewport Toolbar (Layer Switch + Slogan + Metrics + Color Palette; positioned above map upper border) */}
          <div className="shrink-0 flex flex-wrap items-center justify-between gap-2 sm:gap-3 px-3 sm:px-4 py-2 border-b border-slate-800/80 bg-[#0b0e17]/70">
            <div className="flex flex-wrap items-center gap-2 sm:gap-3 min-w-0">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#07090e] border border-slate-800 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setSurferOpts((prev) => ({ ...prev, analysisLayer: 'anomaly' }));
                    updateActiveLayer({ analysisLayer: 'anomaly' });
                  }}
                  className={`px-2 sm:px-2.5 py-1 rounded-md text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeAnalysisLayer === 'anomaly'
                      ? 'bg-slate-800 text-cyan-300 font-semibold'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  Yeraltı Değişkeni
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSurferOpts((prev) => ({ ...prev, analysisLayer: 'terrain' }));
                    updateActiveLayer({ analysisLayer: 'terrain' });
                  }}
                  className={`px-2 sm:px-2.5 py-1 rounded-md text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    activeAnalysisLayer === 'terrain'
                      ? 'bg-slate-800 text-cyan-300 font-semibold'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  Arazi Yüzeyi
                </button>
              </div>

              <span className="text-[11px] sm:text-[13px] font-display font-semibold tracking-wide text-amber-300 leading-snug sm:whitespace-nowrap">
                Tecrübe, Zamanın Sert Ama Dürüst Öğretmenidir
              </span>

              {suite && activeGrid && (
                <div className="hidden 2xl:flex items-center gap-2 text-xs font-mono tabular-nums text-slate-400">
                  <span>
                    Min {activeGrid.bounds.displayMinZ.toFixed(activeGrid.bounds.unit === 'Δm' ? 4 : 2)}{' '}
                    {activeGrid.bounds.unit}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    Max {activeGrid.bounds.displayMaxZ.toFixed(activeGrid.bounds.unit === 'Δm' ? 4 : 2)}{' '}
                    {activeGrid.bounds.unit}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="text-cyan-400">
                    Δ {(activeGrid.bounds.displayMaxZ - activeGrid.bounds.displayMinZ).toFixed(
                      activeGrid.bounds.unit === 'Δm' ? 4 : 2
                    )}{' '}
                    {activeGrid.bounds.unit}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{suite.rawPoints.length} nokta</span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {suite && activeGrid && (viewMode === 'map' || viewMode === 'vox4d') && (
                <>
                  <button
                    type="button"
                    disabled={tourLoading}
                    onClick={() => startAiGuidedTour(false)}
                    className="flex items-center gap-1.5 rounded-md border border-amber-400/60 bg-amber-400/15 hover:bg-amber-400/25 disabled:opacity-50 px-2.5 py-1.5 text-xs font-semibold text-amber-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>{tourLoading ? 'Hazırlanıyor...' : 'Sesli AI Yorumu'}</span>
                  </button>
                  {selectedAnomalyId && (
                    <button
                      type="button"
                      disabled={tourLoading}
                      onClick={() => startAiGuidedTour(true)}
                      title={`${selectedAnomalyId} anomalisini sesli yorumla`}
                      className="hidden sm:flex items-center gap-1 rounded-md border border-cyan-500/50 bg-cyan-500/15 hover:bg-cyan-500/25 disabled:opacity-50 px-2 py-1.5 text-xs font-mono font-semibold text-cyan-300 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      {selectedAnomalyId} Yorumla
                    </button>
                  )}
                </>
              )}

              <Layers className="w-3.5 h-3.5 text-slate-400" />
              <select
                aria-label="Renk Paleti"
                value={activeColorRamp}
                onChange={(e) => {
                  const ramp = e.target.value as ColorRampId;
                  setSurferOpts((prev) => ({
                    ...prev,
                    colorRamp: ramp,
                  }));
                  updateActiveLayer({ colorRamp: ramp });
                }}
                className="rounded-md border border-slate-800 bg-[#07090e] px-2.5 py-1.5 text-xs text-slate-200 focus:border-cyan-500 focus:outline-none cursor-pointer"
              >
                <option value="surfer">Spektrum 1</option>
                <option value="surfer2">Spektrum 2</option>
                <option value="ak1">AK-1</option>
                <option value="ak2">AK-2</option>
                <option value="ak3">AK-3</option>
                <option value="ak4">AK-4</option>
                <option value="ak5">AK-5</option>
                <option value="ak6">AK-6</option>
                <option value="ak7">AK-7</option>
                <option value="ak8">AK-8</option>
                <option value="ak9">AK-9</option>
                <option value="ak10">AK-10</option>
                <option value="topo">Topoğrafik</option>
                <option value="thermal">Termal</option>
                <option value="relief">Okyanus / Raliyef</option>
              </select>
            </div>
          </div>

          {/* Interactive Visualization Viewport (Full-height uncluttered stage across Windows/tablet/mobile) */}
          <div className="relative overflow-hidden flex-1 flex flex-col h-[70dvh] min-h-[420px] lg:h-auto lg:min-h-0">
            {viewMode === 'map' && (
              <MapVisualizer
                key={`map-${appResetNonce}`}
                centerLat={parsedCenter.lat}
                centerLon={parsedCenter.lon}
                areaM2={galilo.areaM2}
                grid={activeGrid}
                layerPieces={mapLayerPieces}
                activePieceIdx={safeActiveIdx}
                onSelectPiece={(idx) => {
                  setActiveLayerIdx(idx);
                }}
                onClearAllLayers={() => {
                  stopAiTour();
                  baseAnchorRef.current = null;
                  lastCustomDatRef.current = null;
                  setSurveyLayers([]);
                  setActiveLayerIdx(0);
                  setSelectedAnomalyId(null);
                  setSelectedFileName('');
                  setDataPanelOpen(false);
                  setErrorMsg(null);
                  setStatusText('Hazır');
                }}
                anomalies={filteredAnomalies}
                selectedAnomalyId={selectedAnomalyId}
                showAnomalyOverlays={dataPanelOpen}
                onSelectAnomaly={(a) => setSelectedAnomalyId(a.id)}
                activeTourStep={activeTourStep}
                colorRamp={activeColorRamp}
                showContours={surferOpts.showContours}
                removeAxes={surferOpts.removeAxes}
                overlayOpacity={activeOverlayOpacity}
                onOpacityChange={(val) => {
                  setSurferOpts((prev) => ({ ...prev, overlayOpacity: val }));
                  updateActiveLayer({ opacity: val });
                }}
                layerVisible={activeLayerEntry?.visible ?? true}
                onLayerVisibleChange={(visible) => updateActiveLayer({ visible })}
                onPickCoordinate={(lat, lon) =>
                  setGalilo((prev) => ({
                    ...prev,
                    coordinateInput: `${lat.toFixed(6)},${lon.toFixed(6)}`,
                  }))
                }
                onQuickExportPng={handleExport2DRelief}
                onQuickOpenFile={() => fileInputRef.current?.click()}
                focusNonce={mapFocusNonce}
                customMarkers={assessedCustomMarkers}
                selectedCustomMarkerId={selectedCustomMarkerId}
                markerFocusNonce={markerFocusNonce}
                onAddCustomMarker={handleAddCustomMarker}
                onMoveCustomMarker={handleMoveCustomMarker}
                onSelectCustomMarker={setSelectedCustomMarkerId}
              />
            )}

            {viewMode === 'layers12' && (
              <Layers12Visualizer
                key={`layers12-${appResetNonce}`}
                suite={suite}
                modeGroup={modeGroup}
                onModeGroupChange={setModeGroup}
                showContours={surferOpts.showContours}
                removeAxes={surferOpts.removeAxes}
                selectedFormatId={activeFormatId}
                onSelectFormat={(formatId, inspect2D) => {
                  setSelectedFormatId(formatId);
                  setSurferOpts((prev) => ({ ...prev, analysisLayer: 'anomaly' }));
                  updateActiveLayer({ selectedFormatId: formatId, analysisLayer: 'anomaly' });
                  if (inspect2D) {
                    setViewMode('relief2d');
                  }
                }}
              />
            )}

            {viewMode === 'relief2d' && (
              <Relief2DVisualizer
                key={`relief2d-${appResetNonce}`}
                grid={activeGrid}
                anomalies={filteredAnomalies}
                selectedAnomalyId={selectedAnomalyId}
                showAnomalyOverlays={dataPanelOpen}
                onSelectAnomaly={(a) => setSelectedAnomalyId(a.id)}
                colorRamp={activeColorRamp}
                showContours={surferOpts.showContours}
                removeAxes={surferOpts.removeAxes}
                title={suite && activeGrid ? `${suite.sourceName} · ${activeGrid.label}` : undefined}
              />
            )}

            {/* Single shared 3D WebGL scene (unmounted in vox4d so only 1 WebGL context runs at a time) */}
            {!(dataPanelOpen && dataPanelTab === '3d') && viewMode !== 'vox4d' && (
              <div
                className={
                  viewMode === 'iso3d'
                    ? 'absolute inset-0 z-10'
                    : 'absolute inset-0 opacity-0 pointer-events-none -z-10'
                }
              >
                <Isometric3DVisualizer
                  key={`iso3d-${appResetNonce}`}
                  ref={iso3DRef}
                  grid={activeGrid}
                  anomalies={filteredAnomalies}
                  selectedAnomalyId={selectedAnomalyId}
                  showAnomalyOverlays={dataPanelOpen}
                  onSelectAnomaly={(a) => setSelectedAnomalyId(a.id)}
                  colorRamp={activeColorRamp}
                  showContours={surferOpts.showContours}
                  removeAxes={surferOpts.removeAxes}
                  exaggeration={surferOpts.exaggeration3D}
                />
              </div>
            )}

            {viewMode === 'vox4d' && (
              <div className="absolute inset-0 z-10">
                <Voxler4DVisualizer
                  key={`vox4d-${appResetNonce}`}
                  ref={vox4DRef}
                  grid={activeGrid}
                  broadGrid={suite?.formats[3] ?? null}
                  terrainGrid={suite?.terrainGrid ?? null}
                  volumetricData={suite?.volumetricData ?? null}
                  anomalies={filteredAnomalies}
                  selectedAnomalyId={selectedAnomalyId}
                  showAnomalyOverlays={dataPanelOpen}
                  onSelectAnomaly={(a) => setSelectedAnomalyId(a.id)}
                  activeTourStep={activeTourStep}
                  tourActive={isTourPanelActive}
                  colorRamp={activeColorRamp}
                  showContours={surferOpts.showContours}
                  exaggeration={surferOpts.exaggeration3D}
                />
              </div>
            )}

            {isProcessing && (
              <div className="absolute inset-0 z-[700] flex items-center justify-center bg-[#07090e]/80">
                <div className="flex flex-col items-center gap-3 rounded-xl border border-slate-800 bg-[#0b0e17] px-6 py-5 shadow-2xl">
                  <Crosshair className="w-6 h-6 text-cyan-400 animate-spin" />
                  <p className="text-sm font-medium text-slate-100">{statusText}</p>
                </div>
              </div>
            )}
          </div>

          {/* Mobile / Compact Metrics Footer Strip when data exists */}
          {suite && activeGrid && (
            <div className="xl:hidden shrink-0 flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-t border-slate-800/80 bg-[#0b0e17] text-xs font-mono tabular-nums text-slate-400">
              <span>
                Min {activeGrid.bounds.displayMinZ.toFixed(activeGrid.bounds.unit === 'Δm' ? 4 : 2)}{' '}
                {activeGrid.bounds.unit} · Max{' '}
                {activeGrid.bounds.displayMaxZ.toFixed(activeGrid.bounds.unit === 'Δm' ? 4 : 2)}{' '}
                {activeGrid.bounds.unit}
              </span>
              <span className="text-cyan-400">
                Δ {(activeGrid.bounds.displayMaxZ - activeGrid.bounds.displayMinZ).toFixed(
                  activeGrid.bounds.unit === 'Δm' ? 4 : 2
                )}{' '}
                {activeGrid.bounds.unit} · {suite.rawPoints.length} nokta
              </span>
            </div>
          )}
        </main>
      </div>
</div>
  );
}
