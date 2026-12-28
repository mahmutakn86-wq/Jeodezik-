import React, { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Activity,
  ArrowUpRight,
  Axis3d,
  Box,
  Boxes,
  ChevronDown,
  ChevronRight,
  Compass,
  Copy,
  Download,
  Filter,
  Grid,
  Layers,
  Mountain,
  Palette,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  SquareStack,
  Trash2,
  Waves,
} from 'lucide-react';
import { Layer2DInsetCard } from './Layer2DInsetCard';
import {
  AiTourStep,
  ColorRampId,
  DetectedAnomaly,
  ProcessedGrid,
  VolumeFilterId,
  VolumetricDeviceData,
  VoxlerLayerId,
  VoxlerPaletteId,
} from '../types/geo';
import { hitTestAnomalyAtNormalized } from '../engine/anomalyAnalyzer';
import {
  buildMetalOnlyVolume,
  buildSubsurfaceVolume,
  CutawayIsoComposite,
  extractCutawayIsoComposite,
  extractIsosurfaceMesh,
  extractMetalMagneticOverlay,
  renderVolumeSliceCanvas,
  sampleVolume,
  sampleVolumeGradient,
  serializeVolumeToVoxlerCsv,
  SubsurfaceVolume,
  traceVolumeStreamlines,
} from '../engine/voxelVolume';
import {
  applyVolumeFilter,
  getPaletteAccentHex,
  MATH_3D_FILTERS,
  sampleVoxlerColor,
  VOXLER_PALETTES,
} from '../engine/volumeFilters';
import { getPublicModeLabel, pickOptimalVolumeFilter } from '../engine/localVoiceCommentary';

export interface Voxler4DHandle {
  exportHighResPng: (filename: string) => void;
  export4DCsv: (filename?: string) => void;
  resetCamera: () => void;
  captureSnapshotBase64: () => string;
  getActiveLayerSummary: () => string[];
}

interface Voxler4DVisualizerProps {
  grid: ProcessedGrid | null;
  broadGrid: ProcessedGrid | null;
  terrainGrid: ProcessedGrid | null;
  volumetricData?: VolumetricDeviceData | null;
  anomalies?: DetectedAnomaly[];
  selectedAnomalyId?: string | null;
  showAnomalyOverlays?: boolean;
  onSelectAnomaly?: (anomaly: DetectedAnomaly) => void;
  colorRamp: ColorRampId;
  showContours: boolean;
  exaggeration: number;
  activeTourStep?: AiTourStep | null;
  tourActive?: boolean;
}

interface VoxlerLayerInstance {
  uid: string;
  type: VoxlerLayerId;
  label: string;
  isClone: boolean;
  enabled: boolean;
  palette: VoxlerPaletteId | null; // null = inherit global toolbar palette
  filterId: VolumeFilterId;
}

const isSoftwareGl = (() => {
  if (typeof document === 'undefined') return false;
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
})();

interface LayerMeta {
  id: VoxlerLayerId;
  label: string;
  desc: string;
  accent: string;
  defaultEnabled: boolean;
  icon: React.ComponentType<{ className?: string }>;
}

const VOXLER_LAYERS_META: ReadonlyArray<LayerMeta> = [
  { id: 'Axes', label: 'Axes', desc: 'XYZ & Derinlik Eksenleri', accent: 'text-rose-400', defaultEnabled: true, icon: Axis3d },
  { id: 'BoundingBox', label: 'BoundingBox', desc: '3B Hacim Çerçevesi', accent: 'text-sky-400', defaultEnabled: true, icon: Box },
  { id: 'Contours', label: 'Contours', desc: 'İzohips / Derinlik Konturu', accent: 'text-amber-400', defaultEnabled: true, icon: Waves },
  { id: 'FaceRender', label: 'FaceRender', desc: '6 Yüzey Dış Kabuğu', accent: 'text-cyan-400', defaultEnabled: false, icon: Boxes },
  { id: 'HeightField', label: 'HeightField', desc: 'Üst Yüzey Rölyefi', accent: 'text-emerald-400', defaultEnabled: true, icon: Mountain },
  { id: 'Isosurface', label: 'Isosurface', desc: '3B Eş-Değer Anomali Kabuğu', accent: 'text-lime-400', defaultEnabled: true, icon: Layers },
  { id: 'ObliqueImage', label: 'ObliqueImage', desc: 'Eğik Kesit Düzlemi', accent: 'text-indigo-400', defaultEnabled: false, icon: Compass },
  { id: 'OrthoImage', label: 'OrthoImage', desc: 'Ortogonal X/Y/Z Kesitler', accent: 'text-blue-400', defaultEnabled: true, icon: SquareStack },
  { id: 'ScatterPlot', label: 'ScatterPlot', desc: '3B Anomali Nokta Bulutu', accent: 'text-teal-400', defaultEnabled: false, icon: Sparkles },
  { id: 'StreamLines', label: 'StreamLines', desc: '3B Akış / Gradyan Çizgileri', accent: 'text-orange-400', defaultEnabled: false, icon: Activity },
  { id: 'VectorPlot', label: 'VectorPlot', desc: '3B Yönlü Gradyan Vektörleri', accent: 'text-violet-400', defaultEnabled: false, icon: ArrowUpRight },
  { id: 'VolRender', label: 'VolRender', desc: '4D Hacimsel Şeffaf Bulut', accent: 'text-cyan-300', defaultEnabled: true, icon: Grid },
];

const LAYER_META_MAP: Record<VoxlerLayerId, LayerMeta> = Object.fromEntries(
  VOXLER_LAYERS_META.map((m) => [m.id, m])
) as Record<VoxlerLayerId, LayerMeta>;

function createInitialLayerItems(): VoxlerLayerInstance[] {
  return VOXLER_LAYERS_META.map((m) => ({
    uid: m.id,
    type: m.id,
    label: m.label,
    isClone: false,
    enabled: m.defaultEnabled,
    palette: null,
    filterId: 'Nothing',
  }));
}

const SIZE_XZ = 10.0;
const SIZE_Y = 6.4;

function makeTextSprite(text: string, color = '#cbd5e1', borderRgba = 'rgba(56, 189, 248, 0.45)'): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 256, 64);
  ctx.font = '600 24px "JetBrains Mono", monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(7, 9, 14, 0.78)';
  ctx.fillRect(16, 12, 224, 40);
  ctx.strokeStyle = borderRgba;
  ctx.lineWidth = 2;
  ctx.strokeRect(16, 12, 224, 40);
  ctx.fillStyle = color;
  ctx.fillText(text, 128, 33);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const sprite = new THREE.Sprite(mat);
  sprite.scale.set(2.3, 0.58, 1);
  return sprite;
}

export const Voxler4DVisualizer = forwardRef<Voxler4DHandle, Voxler4DVisualizerProps>(
  (
    {
      grid,
      broadGrid,
      terrainGrid,
      volumetricData = null,
      anomalies = [],
      selectedAnomalyId = null,
      showAnomalyOverlays = false,
      onSelectAnomaly,
      colorRamp,
      showContours,
      exaggeration,
      activeTourStep = null,
      tourActive = false,
    },
    ref
  ) => {
    const mountRef = useRef<HTMLDivElement>(null);
    const [contextLost, setContextLost] = useState(false);
    const [layerPanelOpen, setLayerPanelOpen] = useState(() =>
      typeof window !== 'undefined' ? window.innerWidth >= 768 : true
    );
    const [controlsOpen, setControlsOpen] = useState(true);
    const wasLayerOpenBeforeTourRef = useRef(
      typeof window !== 'undefined' ? window.innerWidth >= 768 : true
    );

    useEffect(() => {
      if (tourActive) {
        setLayerPanelOpen((prev) => {
          wasLayerOpenBeforeTourRef.current = prev;
          return false;
        });
      } else {
        setLayerPanelOpen(wasLayerOpenBeforeTourRef.current);
      }
    }, [tourActive]);

    // Ordered layer instances (supports independent cloning, color palettes & per-layer 3D filters)
    const [layerItems, setLayerItems] = useState<VoxlerLayerInstance[]>(createInitialLayerItems);
    const [openLayerMenuUid, setOpenLayerMenuUid] = useState<string | null>(null);
    const [openPaletteUid, setOpenPaletteUid] = useState<string | null>(null);

    // Master Filter Combobox state (can apply to ALL layers or selected layer)
    const [masterFilter, setMasterFilter] = useState<VolumeFilterId>('Nothing');
    const [filterScope, setFilterScope] = useState<'all' | 'selected'>('all');
    const [activePreset, setActivePreset] = useState<
      | 'core'
      | 'isolated'
      | 'void'
      | 'tunnel'
      | 'dense'
      | 'metal'
      | 'tilt'
      | 'analytic'
      | 'agc'
      | 'vectors'
      | 'all'
      | 'custom'
    >('core');

    // 4D Interactive Parameters
    const [orthoX, setOrthoX] = useState(0.5);
    const [orthoY, setOrthoY] = useState(0.5);
    const [orthoZ, setOrthoZ] = useState(0.32);
    const [obliqueAngle, setObliqueAngle] = useState(42);
    const obliqueOffset = 0.5;
    const [isoThreshold, setIsoThreshold] = useState(0.34);
    const [volOpacity, setVolOpacity] = useState(0.36);
    const [isSweeping4D, setIsSweeping4D] = useState(false);

    const [hoverTip, setHoverTip] = useState<{
      anomaly: DetectedAnomaly;
      px: number;
      py: number;
    } | null>(null);

    const baseVolume = useMemo(() => {
      if (!grid) return null;
      return buildSubsurfaceVolume(grid, broadGrid, terrainGrid, anomalies, volumetricData);
    }, [grid, broadGrid, terrainGrid, anomalies, volumetricData]);

    // Cache filtered 3D volumes per filterId for the current baseVolume
    const filteredVolumeCache = useMemo(() => {
      const map = new Map<VolumeFilterId, SubsurfaceVolume>();
      if (baseVolume) map.set('Nothing', baseVolume);
      return map;
    }, [baseVolume]);

    const getVolumeForFilter = (filterId: VolumeFilterId): SubsurfaceVolume | null => {
      if (!baseVolume) return null;
      const cached = filteredVolumeCache.get(filterId);
      if (cached) return cached;
      const computed =
        filterId === 'Metal Filtresi (Sadece Metaller)'
          ? buildMetalOnlyVolume(baseVolume, anomalies)
          : applyVolumeFilter(baseVolume, filterId);
      filteredVolumeCache.set(filterId, computed);
      return computed;
    };

    const baseMetalOverlay = useMemo(() => {
      if (!baseVolume) return null;
      return extractMetalMagneticOverlay(baseVolume, anomalies, SIZE_XZ, SIZE_Y);
    }, [baseVolume, anomalies]);

    const engineRef = useRef<{
      scene: THREE.Scene;
      camera: THREE.OrthographicCamera;
      renderer: THREE.WebGLRenderer;
      rootGroup: THREE.Group;
      pickTargets: THREE.Object3D[];
      orthoZEntries: Array<{
        mesh: THREE.Mesh;
        frame: THREE.LineLoop;
        vol: SubsurfaceVolume;
        palette: VoxlerPaletteId;
      }>;
      isolatedDepthFrame: THREE.LineLoop | null;
      target: THREE.Vector3;
      requestRender: () => void;
      frustumSize: number;
      disposeGroup: () => void;
    } | null>(null);

    const orthoZRef = useRef(orthoZ);
    orthoZRef.current = orthoZ;

    const latestPropsRef = useRef({
      grid,
      baseVolume,
      anomalies,
      showAnomalyOverlays,
      activeTourAnomalyId: activeTourStep?.anomalyId ?? null,
      colorRamp,
      exaggeration,
      orthoZ,
    });
    latestPropsRef.current = {
      grid,
      baseVolume,
      anomalies,
      showAnomalyOverlays,
      activeTourAnomalyId: activeTourStep?.anomalyId ?? null,
      colorRamp,
      exaggeration,
      orthoZ,
    };

    useEffect(() => {
      if (!showAnomalyOverlays) {
        setHoverTip(null);
      }
    }, [showAnomalyOverlays]);

    const onSelectRef = useRef(onSelectAnomaly);
    onSelectRef.current = onSelectAnomaly;

    const layerItemsRef = useRef(layerItems);
    layerItemsRef.current = layerItems;

    const tourCamRef = useRef<{
      active: boolean;
      goalTarget: THREE.Vector3;
      goalZoom: number;
      orbitDxPerFrame: number;
    }>({
      active: false,
      goalTarget: new THREE.Vector3(0, 0, 0),
      goalZoom: 1.02,
      orbitDxPerFrame: 0,
    });

    const cloneSeqRef = useRef(1);
    const preTourSnapshotRef = useRef<{
      layerItems: VoxlerLayerInstance[];
      orthoX: number;
      orthoY: number;
      orthoZ: number;
      isoThreshold: number;
      volOpacity: number;
      masterFilter: VolumeFilterId;
    } | null>(null);

    // Save & restore user's 4D layers/filters/slices across AI Guided Tour start & close
    useEffect(() => {
      if (tourActive) {
        if (!preTourSnapshotRef.current) {
          preTourSnapshotRef.current = {
            layerItems: layerItemsRef.current.map((it) => ({ ...it })),
            orthoX,
            orthoY,
            orthoZ,
            isoThreshold,
            volOpacity,
            masterFilter,
          };
        }
      } else if (preTourSnapshotRef.current) {
        const snap = preTourSnapshotRef.current;
        preTourSnapshotRef.current = null;
        setIsSweeping4D(false);
        setLayerItems(snap.layerItems);
        setOrthoX(snap.orthoX);
        setOrthoY(snap.orthoY);
        setOrthoZ(snap.orthoZ);
        setIsoThreshold(snap.isoThreshold);
        setVolOpacity(snap.volOpacity);
        setMasterFilter(snap.masterFilter);
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tourActive]);

    // 4D Depth Sweep Timer
    useEffect(() => {
      if (!isSweeping4D || !baseVolume) return;
      const timer = window.setInterval(() => {
        setOrthoZ((prev) => {
          const next = prev + 0.018;
          return next > 1.0 ? 0.02 : next;
        });
      }, 65);
      return () => window.clearInterval(timer);
    }, [isSweeping4D, baseVolume]);

    // Sync AI Guided Tour Step -> Optimal Default Intro Slide, Anomaly Focus/Filter/Crosshair, and Zoom-Out
    useEffect(() => {
      const eng = engineRef.current;
      if (!activeTourStep) {
        tourCamRef.current.active = false;
        return;
      }

      if (activeTourStep.anomalyId && baseVolume) {
        const targetAnomaly = anomalies.find((a) => a.id === activeTourStep.anomalyId);
        if (targetAnomaly) {
          const ax = (targetAnomaly.u - 0.5) * SIZE_XZ;
          const az = (0.5 - targetAnomaly.v) * SIZE_XZ;
          const wCenter = Math.max(
            0.03,
            Math.min(0.96, targetAnomaly.depthM / baseVolume.maxDepthM)
          );
          const ay = (0.5 - wCenter) * SIZE_Y;

          // Stop intro slide and lock X/Y/Z slices directly onto this anomaly
          setIsSweeping4D(false);
          setOrthoX(Math.max(0.04, Math.min(0.96, targetAnomaly.u)));
          setOrthoY(Math.max(0.04, Math.min(0.96, targetAnomaly.v)));
          setOrthoZ(Math.max(0.02, Math.min(0.98, wCenter)));

          const isTunnel =
            targetAnomaly.category === 'tunel' || targetAnomaly.category === 'tunel_kapagi';

          const chosenFilter: VolumeFilterId =
            activeTourStep.recommendedFilter && activeTourStep.recommendedFilter !== 'Nothing'
              ? activeTourStep.recommendedFilter
              : pickOptimalVolumeFilter(targetAnomaly.category, targetAnomaly.polarity);

          setMasterFilter(chosenFilter);
          setIsoThreshold(targetAnomaly.polarity === 'dense' ? 0.4 : 0.3);
          setVolOpacity(0.14);

          setLayerItems((prev) =>
            prev.map((it) => {
              if (it.isClone) return { ...it, enabled: false };
              if (it.type === 'Isosurface' || it.type === 'OrthoImage') {
                return { ...it, enabled: true, filterId: chosenFilter };
              }
              if (it.type === 'StreamLines') {
                return { ...it, enabled: isTunnel, filterId: chosenFilter };
              }
              if (it.type === 'ScatterPlot') {
                return {
                  ...it,
                  enabled: targetAnomaly.polarity === 'dense',
                  filterId: chosenFilter,
                };
              }
              if (
                it.type === 'Axes' ||
                it.type === 'BoundingBox' ||
                it.type === 'HeightField' ||
                it.type === 'Contours' ||
                it.type === 'VolRender'
              ) {
                return { ...it, enabled: true, filterId: 'Nothing' };
              }
              return { ...it, enabled: false };
            })
          );

          tourCamRef.current.goalTarget.set(ax, ay, az);
          tourCamRef.current.goalZoom = 2.25;
          tourCamRef.current.orbitDxPerFrame = 0.88;
          tourCamRef.current.active = true;
          eng?.requestRender();
          return;
        }
      }

      // Overview (optimal default layers + gentle initial depth slide) or zoom_out closing view
      const isIntroOverview = activeTourStep.cameraAction === 'overview';
      setIsSweeping4D(isIntroOverview);
      setMasterFilter('Nothing');
      setOrthoX(0.5);
      setOrthoY(0.5);
      if (!isIntroOverview) {
        setOrthoZ(0.32);
      }
      setIsoThreshold(0.34);
      setVolOpacity(0.36);
      setLayerItems(createInitialLayerItems());
      setActivePreset('core');

      tourCamRef.current.goalTarget.set(0, 0, 0);
      tourCamRef.current.goalZoom = activeTourStep.cameraAction === 'zoom_out' ? 0.9 : 0.98;
      tourCamRef.current.orbitDxPerFrame = 0.78;
      tourCamRef.current.active = true;
      eng?.requestRender();
    }, [activeTourStep, anomalies, baseVolume]);

    const handleResetCamera = () => {
      const eng = engineRef.current;
      if (!eng) return;
      tourCamRef.current.active = false;
      eng.target.set(0, 0, 0);
      eng.camera.up.set(0, 1, 0);
      eng.camera.position.set(15.5, 11.8, 15.5);
      eng.camera.lookAt(eng.target);
      eng.camera.zoom = 1.02;
      eng.camera.updateProjectionMatrix();
      eng.requestRender();
    };

    useImperativeHandle(ref, () => ({
      resetCamera: handleResetCamera,
      getActiveLayerSummary: () =>
        layerItemsRef.current
          .filter((it) => it.enabled)
          .map((it) =>
            it.filterId !== 'Nothing' ? `${it.label} (${it.filterId})` : it.label
          ),
      captureSnapshotBase64: () => {
        const eng = engineRef.current;
        if (!eng) return '';
        eng.renderer.render(eng.scene, eng.camera);
        const srcCanvas = eng.renderer.domElement;
        const maxDim = 720;
        const scale = Math.min(1, maxDim / Math.max(1, srcCanvas.width, srcCanvas.height));
        const outW = Math.max(1, Math.round(srcCanvas.width * scale));
        const outH = Math.max(1, Math.round(srcCanvas.height * scale));
        const tmp = document.createElement('canvas');
        tmp.width = outW;
        tmp.height = outH;
        const ctx = tmp.getContext('2d');
        if (!ctx) return srcCanvas.toDataURL('image/jpeg', 0.78);
        ctx.fillStyle = '#070b12';
        ctx.fillRect(0, 0, outW, outH);
        ctx.drawImage(srcCanvas, 0, 0, outW, outH);
        return tmp.toDataURL('image/jpeg', 0.78);
      },
      exportHighResPng: (filename: string) => {
        const eng = engineRef.current;
        const { grid: g, baseVolume: v, colorRamp: ramp, orthoZ: liveOrthoZ } = latestPropsRef.current;
        if (!eng || !g || !v) return;

        const exportW = 2400;
        const exportH = 1800;
        const prevW = eng.renderer.domElement.clientWidth || 800;
        const prevH = eng.renderer.domElement.clientHeight || 600;
        const prevPixelRatio = eng.renderer.getPixelRatio();

        const aspect = exportW / exportH;
        const f = eng.frustumSize;
        eng.camera.left = (-f * aspect) / 2;
        eng.camera.right = (f * aspect) / 2;
        eng.camera.top = f / 2;
        eng.camera.bottom = -f / 2;
        eng.camera.updateProjectionMatrix();

        eng.renderer.setPixelRatio(1);
        eng.renderer.setSize(exportW, exportH, false);
        eng.renderer.render(eng.scene, eng.camera);

        const outCanvas = document.createElement('canvas');
        outCanvas.width = exportW;
        outCanvas.height = exportH;
        const ctx = outCanvas.getContext('2d')!;
        ctx.drawImage(eng.renderer.domElement, 0, 0, exportW, exportH);

        ctx.fillStyle = 'rgba(7, 9, 14, 0.82)';
        ctx.fillRect(48, 40, 880, 96);
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
        ctx.lineWidth = 2;
        ctx.strokeRect(48, 40, 880, 96);

        ctx.fillStyle = '#f8fafc';
        ctx.font = '700 30px "Plus Jakarta Sans", sans-serif';
        ctx.fillText(`4D HACİMSEL MODEL · ${g.label.toUpperCase()}`, 72, 82);

        ctx.fillStyle = '#38bdf8';
        ctx.font = '500 22px "JetBrains Mono", monospace';
        ctx.fillText(
          `DERİNLİK: 0.0–${v.maxDepthM.toFixed(1)} m   ALAN: ${v.widthM.toFixed(0)}×${v.lengthM.toFixed(0)} m   DİLİM: ${(liveOrthoZ * v.maxDepthM).toFixed(1)} m`,
          72,
          118
        );

        const barX = exportW - 195;
        const barY = 180;
        const barW = 34;
        const barH = 560;
        for (let y = 0; y < barH; y++) {
          const t = 1 - y / (barH - 1);
          const [r, gr, b] = sampleVoxlerColor(t, ramp);
          ctx.fillStyle = `rgb(${r},${gr},${b})`;
          ctx.fillRect(barX, barY + y, barW, 2);
        }
        ctx.strokeStyle = '#64748b';
        ctx.strokeRect(barX, barY, barW, barH);
        ctx.fillStyle = '#e2e8f0';
        ctx.font = '500 20px "JetBrains Mono", monospace';
        ctx.fillText('+Yoğun/Metal', barX + barW + 12, barY + 14);
        ctx.fillText('Nötr Zemin', barX + barW + 12, barY + barH * 0.5 + 6);
        ctx.fillText('-Boşluk/Oda', barX + barW + 12, barY + barH - 4);

        const restoreAspect = prevW / Math.max(1, prevH);
        eng.camera.left = (-f * restoreAspect) / 2;
        eng.camera.right = (f * restoreAspect) / 2;
        eng.camera.top = f / 2;
        eng.camera.bottom = -f / 2;
        eng.camera.updateProjectionMatrix();
        eng.renderer.setPixelRatio(prevPixelRatio);
        eng.renderer.setSize(prevW, prevH, false);
        eng.requestRender();

        outCanvas.toBlob((blob) => {
          if (!blob) return;
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = filename;
          a.click();
          URL.revokeObjectURL(url);
        }, 'image/png');
      },
      export4DCsv: (filename) => {
        handleDownload4DCsv(filename);
      },
    }));

    const handleDownload4DCsv = (customFilename?: string) => {
      if (!grid || !baseVolume) return;
      const openItem = openLayerMenuUid
        ? layerItems.find((it) => it.uid === openLayerMenuUid)
        : null;
      const primaryVisual =
        openItem ??
        layerItems.find(
          (it) =>
            it.enabled &&
            (it.type === 'Isosurface' ||
              it.type === 'VolRender' ||
              it.type === 'OrthoImage' ||
              it.type === 'ObliqueImage' ||
              it.type === 'HeightField' ||
              it.type === 'ScatterPlot')
        ) ??
        layerItems.find((it) => it.enabled);

      const targetFilter: VolumeFilterId =
        primaryVisual && primaryVisual.filterId !== 'Nothing'
          ? primaryVisual.filterId
          : masterFilter;

      const exportVol = getVolumeForFilter(targetFilter) || baseVolume;
      const csvText = serializeVolumeToVoxlerCsv(exportVol, grid);
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = customFilename || `volumetrik_4d_${Date.now()}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    };

    // Initialize WebGL context + 360° Quaternion Arcball camera
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const width = container.clientWidth || 800;
      const height = container.clientHeight || 520;
      const frustumSize = 18.0;
      const aspect = width / Math.max(1, height);

      const scene = new THREE.Scene();
      scene.background = new THREE.Color(0x07090e);

      const target = new THREE.Vector3(0, 0, 0);
      const camera = new THREE.OrthographicCamera(
        (-frustumSize * aspect) / 2,
        (frustumSize * aspect) / 2,
        frustumSize / 2,
        -frustumSize / 2,
        0.1,
        280
      );
      camera.up.set(0, 1, 0);
      camera.position.set(15.5, 11.8, 15.5);
      camera.lookAt(target);
      camera.zoom = 1.02;
      camera.updateProjectionMatrix();

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.06;
      renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
      renderer.setSize(width, height);
      renderer.shadowMap.enabled = false;

      const dom = renderer.domElement;
      dom.style.width = '100%';
      dom.style.height = '100%';
      dom.style.display = 'block';
      dom.style.touchAction = 'none';
      dom.style.cursor = 'grab';
      container.innerHTML = '';
      container.appendChild(dom);

      const handleContextLost = (e: Event) => {
        e.preventDefault();
        setContextLost(true);
      };
      const handleContextRestored = () => {
        setContextLost(false);
        requestRender();
      };
      dom.addEventListener('webglcontextlost', handleContextLost);
      dom.addEventListener('webglcontextrestored', handleContextRestored);

      const pmremGenerator = new THREE.PMREMGenerator(renderer);
      scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
      pmremGenerator.dispose();

      scene.add(new THREE.HemisphereLight(0xe0f2fe, 0x94a3b8, 1.05));
      const keyLight = new THREE.DirectionalLight(0xfff1dd, 1.35);
      keyLight.position.set(16, 24, 14);
      scene.add(keyLight);
      const fillLight = new THREE.DirectionalLight(0x38bdf8, 0.72);
      fillLight.position.set(-16, -12, -14);
      scene.add(fillLight);

      const rootGroup = new THREE.Group();
      scene.add(rootGroup);

      let frameId = 0;
      let dirty = true;
      let velYaw = 0;
      let velPitch = 0;

      const tmpOffset = new THREE.Vector3();
      const tmpForward = new THREE.Vector3();
      const tmpRight = new THREE.Vector3();
      const tmpUp = new THREE.Vector3();
      const tmpPrevTarget = new THREE.Vector3();
      const tmpTargetDelta = new THREE.Vector3();
      const tmpQYaw = new THREE.Quaternion();
      const tmpQPitch = new THREE.Quaternion();

      const applyArcballDelta = (dx: number, dy: number) => {
        const w = Math.max(200, dom.clientWidth || 800);
        const h = Math.max(200, dom.clientHeight || 600);
        const rotScale = (Math.PI * 1.9) / Math.min(w, h);
        const yawAngle = -dx * rotScale;
        const pitchAngle = -dy * rotScale;

        tmpOffset.copy(camera.position).sub(target);
        tmpForward.copy(tmpOffset).negate().normalize();
        tmpRight.crossVectors(tmpForward, camera.up).normalize();
        tmpUp.crossVectors(tmpRight, tmpForward).normalize();

        tmpQYaw.setFromAxisAngle(tmpUp, yawAngle);
        tmpQPitch.setFromAxisAngle(tmpRight, pitchAngle);
        tmpQYaw.multiply(tmpQPitch);

        tmpOffset.applyQuaternion(tmpQYaw);
        camera.up.applyQuaternion(tmpQYaw).normalize();
        camera.position.copy(target).add(tmpOffset);
        camera.lookAt(target);
      };

      const renderLoop = () => {
        frameId = requestAnimationFrame(renderLoop);
        const tc = tourCamRef.current;
        if (tc.active && activePointers.size === 0) {
          tmpPrevTarget.copy(target);
          target.lerp(tc.goalTarget, 0.085);
          tmpTargetDelta.copy(target).sub(tmpPrevTarget);
          camera.position.add(tmpTargetDelta);

          camera.zoom += (tc.goalZoom - camera.zoom) * 0.085;
          camera.updateProjectionMatrix();

          if (Math.abs(tc.orbitDxPerFrame) > 0.001) {
            applyArcballDelta(tc.orbitDxPerFrame, 0);
          } else {
            camera.lookAt(target);
          }
          dirty = true;
        } else if (Math.abs(velYaw) > 0.02 || Math.abs(velPitch) > 0.02) {
          applyArcballDelta(velYaw, velPitch);
          velYaw *= 0.86;
          velPitch *= 0.86;
          dirty = true;
        }
        if (dirty) {
          dirty = false;
          renderer.render(scene, camera);
        }
      };
      frameId = requestAnimationFrame(renderLoop);

      const requestRender = () => {
        dirty = true;
      };

      if (!isSoftwareGl) {
        renderer.compile(scene, camera);
      }

      const resizeObserver = new ResizeObserver((entries) => {
        for (const entry of entries) {
          const w = entry.contentRect.width;
          const h = entry.contentRect.height;
          if (w > 0 && h > 0) {
            const asp = w / h;
            camera.left = (-frustumSize * asp) / 2;
            camera.right = (frustumSize * asp) / 2;
            camera.top = frustumSize / 2;
            camera.bottom = -frustumSize / 2;
            camera.updateProjectionMatrix();
            renderer.setSize(w, h);
            requestRender();
          }
        }
      });
      resizeObserver.observe(container);

      const disposeObjectResources = (obj: THREE.Object3D) => {
        const mesh = obj as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const disposeMat = (m: THREE.Material) => {
          const std = m as THREE.MeshStandardMaterial;
          if (std.map) std.map.dispose();
          const spr = m as THREE.SpriteMaterial;
          if (spr.map) spr.map.dispose();
          m.dispose();
        };
        if (Array.isArray(mesh.material)) mesh.material.forEach(disposeMat);
        else if (mesh.material) disposeMat(mesh.material);
      };

      const disposeGroup = () => {
        while (rootGroup.children.length > 0) {
          const child = rootGroup.children[0];
          rootGroup.remove(child);
          child.traverse(disposeObjectResources);
        }
        if (engineRef.current) {
          engineRef.current.pickTargets = [];
          engineRef.current.orthoZEntries = [];
          engineRef.current.isolatedDepthFrame = null;
        }
      };

      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();

      const pickAnomalyFromPointer = (ev: PointerEvent) => {
        if (!latestPropsRef.current.showAnomalyOverlays) return null;
        const eng = engineRef.current;
        if (!eng || eng.pickTargets.length === 0) return null;
        const rect = dom.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObjects(eng.pickTargets, false);
        if (hits.length === 0) return null;

        const firstHit = hits[0];
        const explicitId = firstHit.object.userData?.anomalyId as string | undefined;
        if (explicitId) {
          const matched = latestPropsRef.current.anomalies.find((a) => a.id === explicitId);
          if (matched) {
            return {
              anomaly: matched,
              px: ev.clientX - rect.left,
              py: ev.clientY - rect.top,
            };
          }
        }

        const pt = firstHit.point;
        const u = pt.x / SIZE_XZ + 0.5;
        const v = 0.5 - pt.z / SIZE_XZ;
        const found = hitTestAnomalyAtNormalized(latestPropsRef.current.anomalies, u, v);
        if (!found) return null;
        return {
          anomaly: found,
          px: ev.clientX - rect.left,
          py: ev.clientY - rect.top,
        };
      };

      const activePointers = new Map<number, { x: number; y: number }>();
      let dragMode: 'none' | 'rotate' | 'pan' = 'none';
      let lastX = 0;
      let lastY = 0;
      let lastPinchDist = 0;
      let movedDist = 0;

      const handlePointerDown = (ev: PointerEvent) => {
        tourCamRef.current.active = false;
        activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        try {
          dom.setPointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        if (activePointers.size === 1) {
          dragMode = ev.button === 2 || ev.shiftKey ? 'pan' : 'rotate';
          lastX = ev.clientX;
          lastY = ev.clientY;
          movedDist = 0;
          velYaw = 0;
          velPitch = 0;
          dom.style.cursor = 'grabbing';
          setHoverTip(null);
        } else if (activePointers.size === 2) {
          const pts = Array.from(activePointers.values());
          lastPinchDist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
        }
      };

      const handlePointerMove = (ev: PointerEvent) => {
        if (activePointers.has(ev.pointerId)) {
          activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
          if (activePointers.size === 2) {
            const pts = Array.from(activePointers.values());
            const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
            if (lastPinchDist > 0) {
              const factor = dist / lastPinchDist;
              camera.zoom = Math.max(0.35, Math.min(6.0, camera.zoom * factor));
              camera.updateProjectionMatrix();
              requestRender();
            }
            lastPinchDist = dist;
            return;
          }
          const dx = ev.clientX - lastX;
          const dy = ev.clientY - lastY;
          lastX = ev.clientX;
          lastY = ev.clientY;
          movedDist += Math.hypot(dx, dy);
          if (dragMode === 'rotate') {
            applyArcballDelta(dx, dy);
            velYaw = dx * 0.45;
            velPitch = dy * 0.45;
            requestRender();
          } else if (dragMode === 'pan') {
            const h = Math.max(200, dom.clientHeight || 600);
            const panScale = frustumSize / camera.zoom / h;
            tmpForward.copy(target).sub(camera.position).normalize();
            tmpRight.crossVectors(tmpForward, camera.up).normalize();
            tmpUp.crossVectors(tmpRight, tmpForward).normalize();
            tmpOffset
              .copy(tmpRight)
              .multiplyScalar(-dx * panScale)
              .addScaledVector(tmpUp, dy * panScale);
            camera.position.add(tmpOffset);
            target.add(tmpOffset);
            camera.lookAt(target);
            requestRender();
          }
          return;
        }
        setHoverTip(pickAnomalyFromPointer(ev));
      };

      const handlePointerUp = (ev: PointerEvent) => {
        const wasClick = activePointers.size === 1 && movedDist < 5 && ev.button === 0;
        activePointers.delete(ev.pointerId);
        try {
          if (dom.hasPointerCapture(ev.pointerId)) dom.releasePointerCapture(ev.pointerId);
        } catch {
          // ignore
        }
        if (activePointers.size === 0) {
          dragMode = 'none';
          lastPinchDist = 0;
          dom.style.cursor = 'grab';
        }
        if (wasClick) {
          const hit = pickAnomalyFromPointer(ev);
          if (hit && onSelectRef.current) onSelectRef.current(hit.anomaly);
        }
      };

      const handlePointerLeave = () => {
        if (activePointers.size === 0) setHoverTip(null);
      };

      const handleWheel = (ev: WheelEvent) => {
        ev.preventDefault();
        tourCamRef.current.active = false;
        const factor = ev.deltaY < 0 ? 1.1 : 0.91;
        camera.zoom = Math.max(0.35, Math.min(6.0, camera.zoom * factor));
        camera.updateProjectionMatrix();
        requestRender();
      };

      const handleContextMenu = (ev: MouseEvent) => ev.preventDefault();

      dom.addEventListener('pointerdown', handlePointerDown);
      dom.addEventListener('pointermove', handlePointerMove);
      dom.addEventListener('pointerup', handlePointerUp);
      dom.addEventListener('pointercancel', handlePointerUp);
      dom.addEventListener('pointerleave', handlePointerLeave);
      dom.addEventListener('wheel', handleWheel, { passive: false });
      dom.addEventListener('contextmenu', handleContextMenu);

      engineRef.current = {
        scene,
        camera,
        renderer,
        rootGroup,
        pickTargets: [],
        orthoZEntries: [],
        isolatedDepthFrame: null,
        target,
        requestRender,
        frustumSize,
        disposeGroup,
      };

      requestRender();

      return () => {
        cancelAnimationFrame(frameId);
        resizeObserver.disconnect();
        dom.removeEventListener('webglcontextlost', handleContextLost);
        dom.removeEventListener('webglcontextrestored', handleContextRestored);
        dom.removeEventListener('pointerdown', handlePointerDown);
        dom.removeEventListener('pointermove', handlePointerMove);
        dom.removeEventListener('pointerup', handlePointerUp);
        dom.removeEventListener('pointercancel', handlePointerUp);
        dom.removeEventListener('pointerleave', handlePointerLeave);
        dom.removeEventListener('wheel', handleWheel);
        dom.removeEventListener('contextmenu', handleContextMenu);
        disposeGroup();
        renderer.dispose();
        engineRef.current = null;
      };
    }, []);

    // Rebuild all active layer instances (base + cloned) with independent palettes & 3D filters
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      eng.disposeGroup();
      if (!grid || !baseVolume) {
        eng.requestRender();
        return;
      }

      const halfXZ = SIZE_XZ * 0.5;
      const halfY = SIZE_Y * 0.5;
      const pickTargets: THREE.Object3D[] = [];
      const orthoZEntries: typeof eng.orthoZEntries = [];

      const createTextureFromCanvas = (canvas: HTMLCanvasElement): THREE.CanvasTexture => {
        const tex = new THREE.CanvasTexture(canvas);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.minFilter = THREE.LinearFilter;
        tex.magFilter = THREE.LinearFilter;
        tex.needsUpdate = true;
        return tex;
      };

      const hasVolOrIso = layerItems.some(
        (it) => it.enabled && (it.type === 'Isosurface' || it.type === 'VolRender')
      );
      const isInspectingAnomaly = Boolean(activeTourStep?.anomalyId);
      const cutawayCache = new Map<SubsurfaceVolume, Map<string, CutawayIsoComposite>>();
      const getCutawayComposite = (v: SubsurfaceVolume, thr: number) => {
        let volMap = cutawayCache.get(v);
        if (!volMap) {
          volMap = new Map<string, CutawayIsoComposite>();
          cutawayCache.set(v, volMap);
        }
        const key = `${thr.toFixed(3)}`;
        let cached = volMap.get(key);
        if (!cached) {
          cached = extractCutawayIsoComposite(v, thr, SIZE_XZ, SIZE_Y, anomalies);
          volMap.set(key, cached);
        }
        return cached;
      };
      let isolatedDepthFrame: THREE.LineLoop | null = null;
      let drewMetalOverlayInIsolated = false;

      for (let itemIdx = 0; itemIdx < layerItems.length; itemIdx++) {
        const item = layerItems[itemIdx];
        if (!item.enabled) continue;

        const vol = getVolumeForFilter(item.filterId) || baseVolume;
        const isMetalOnlyMode = item.filterId === 'Metal Filtresi (Sadece Metaller)';
        const layerPalette: VoxlerPaletteId = item.palette ?? (isMetalOnlyMode ? 'gold' : colorRamp);
        const accentHex = item.palette ? getPaletteAccentHex(item.palette) : isMetalOnlyMode ? 0xfbbf24 : 0x38bdf8;
        const cloneLift = item.isClone ? 0.015 * ((itemIdx % 4) + 1) : 0;

        switch (item.type) {
          case 'BoundingBox': {
            const boxGeo = new THREE.BoxGeometry(SIZE_XZ, SIZE_Y, SIZE_XZ);
            const edgesGeo = new THREE.EdgesGeometry(boxGeo);
            boxGeo.dispose();
            const edgesMat = new THREE.LineBasicMaterial({
              color: item.palette ? accentHex : 0x38bdf8,
              transparent: true,
              opacity: item.isClone ? 0.65 : 0.45,
            });
            const segs = new THREE.LineSegments(edgesGeo, edgesMat);
            if (item.isClone) segs.scale.setScalar(1.012);
            eng.rootGroup.add(segs);
            break;
          }

          case 'Axes': {
            const axesOrigin = new THREE.Vector3(
              -halfXZ - 0.15 - cloneLift * 3,
              -halfY - 0.1 - cloneLift * 2,
              halfXZ + 0.15 + cloneLift * 3
            );
            const makeAxisLine = (end: THREE.Vector3, colorHex: number) => {
              const geo = new THREE.BufferGeometry().setFromPoints([axesOrigin, end]);
              const mat = new THREE.LineBasicMaterial({ color: colorHex });
              eng.rootGroup.add(new THREE.Line(geo, mat));
            };

            makeAxisLine(
              new THREE.Vector3(halfXZ + 0.6, axesOrigin.y, axesOrigin.z),
              item.palette ? accentHex : 0xf43f5e
            );
            makeAxisLine(
              new THREE.Vector3(axesOrigin.x, axesOrigin.y, -halfXZ - 0.6),
              item.palette ? accentHex : 0x34d399
            );
            makeAxisLine(
              new THREE.Vector3(axesOrigin.x, halfY + 0.65, axesOrigin.z),
              item.palette ? accentHex : 0x38bdf8
            );

            if (!item.isClone) {
              const lblColor = item.palette ? `#${accentHex.toString(16).padStart(6, '0')}` : '#7dd3fc';
              const lblX = makeTextSprite(`Doğu +X (${vol.widthM.toFixed(0)} m)`, item.palette ? lblColor : '#fda4af');
              lblX.position.set(halfXZ + 0.8, axesOrigin.y - 0.25, axesOrigin.z);
              eng.rootGroup.add(lblX);

              const lblY = makeTextSprite(`Kuzey +Y (${vol.lengthM.toFixed(0)} m)`, item.palette ? lblColor : '#6ee7b7');
              lblY.position.set(axesOrigin.x - 0.4, axesOrigin.y - 0.25, -halfXZ - 0.7);
              eng.rootGroup.add(lblY);

              const lblZ0 = makeTextSprite('0.0 m (Yüzey)', lblColor);
              lblZ0.position.set(axesOrigin.x - 0.6, halfY + 0.55, axesOrigin.z);
              eng.rootGroup.add(lblZ0);

              const lblZMax = makeTextSprite(`-${vol.maxDepthM.toFixed(0)} m Derinlik`, lblColor);
              lblZMax.position.set(axesOrigin.x - 0.6, -halfY - 0.35, axesOrigin.z);
              eng.rootGroup.add(lblZMax);
            }
            break;
          }

          case 'HeightField': {
            const { cols, rows, values, bounds } = grid;
            const { displayMinZ, displayMaxZ } = bounds;
            const spanZ = Math.max(1e-7, displayMaxZ - displayMinZ);
            const reliefAmp = 1.45 * exaggeration;
            const useFilteredSurface = item.filterId !== 'Nothing';

            const stride = cols > 120 ? Math.ceil(cols / 110) : 1;
            const mCols = useFilteredSurface ? vol.nx : stride === 1 ? cols : Math.floor((cols - 1) / stride) + 1;
            const mRows = useFilteredSurface ? vol.ny : stride === 1 ? rows : Math.floor((rows - 1) / stride) + 1;

            const hfGeo = new THREE.BufferGeometry();
            const vCount = mRows * mCols;
            const pos = new Float32Array(vCount * 3);
            const col = new Float32Array(vCount * 3);

            for (let r = 0; r < mRows; r++) {
              const zW = (0.5 - r / (mRows - 1)) * SIZE_XZ;
              for (let c = 0; c < mCols; c++) {
                const xW = (c / (mCols - 1) - 0.5) * SIZE_XZ;
                let t = 0.5;
                if (useFilteredSurface) {
                  const vVal = vol.values[r * vol.nx + c];
                  t = Math.max(0, Math.min(1, 0.5 + vVal * 0.55));
                } else {
                  const sr = r === mRows - 1 ? rows - 1 : Math.min(rows - 1, r * stride);
                  const sc = c === mCols - 1 ? cols - 1 : Math.min(cols - 1, c * stride);
                  const val = values[sr * cols + sc];
                  t = Math.max(0, Math.min(1, (val - displayMinZ) / spanZ));
                }
                const yW = halfY + cloneLift * 6 + (t - 0.5) * reliefAmp;
                const idx = r * mCols + c;
                pos[idx * 3] = xW;
                pos[idx * 3 + 1] = yW;
                pos[idx * 3 + 2] = zW;
                const [cr, cg, cb] = sampleVoxlerColor(t, layerPalette);
                col[idx * 3] = cr / 255;
                col[idx * 3 + 1] = cg / 255;
                col[idx * 3 + 2] = cb / 255;
              }
            }

            const indices: number[] = [];
            for (let r = 0; r < mRows - 1; r++) {
              for (let c = 0; c < mCols - 1; c++) {
                const a = r * mCols + c;
                const b = r * mCols + (c + 1);
                const d = (r + 1) * mCols + c;
                const e = (r + 1) * mCols + (c + 1);
                indices.push(a, b, e, a, e, d);
              }
            }
            hfGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
            hfGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
            hfGeo.setIndex(indices);
            hfGeo.computeVertexNormals();

            const hfMat = new THREE.MeshStandardMaterial({
              vertexColors: true,
              roughness: 0.48,
              metalness: 0.06,
              side: THREE.DoubleSide,
              transparent: true,
              opacity: isInspectingAnomaly ? 0.34 : hasVolOrIso ? 0.66 : 0.96,
              depthWrite: !isInspectingAnomaly,
            });
            const hfMesh = new THREE.Mesh(hfGeo, hfMat);
            eng.rootGroup.add(hfMesh);
            pickTargets.push(hfMesh);
            break;
          }

          case 'Contours': {
            if (item.filterId === 'Çekirdek İzolasyonu (İzole 4D)') {
              const cutaway = getCutawayComposite(vol, isoThreshold);
              if (cutaway.floorGridLines.positions.length > 0) {
                const gridGeo = new THREE.BufferGeometry();
                gridGeo.setAttribute('position', new THREE.BufferAttribute(cutaway.floorGridLines.positions, 3));
                gridGeo.setAttribute('color', new THREE.BufferAttribute(cutaway.floorGridLines.colors, 3));
                const gridMat = new THREE.LineBasicMaterial({
                  vertexColors: true,
                  transparent: true,
                  opacity: 0.62,
                });
                eng.rootGroup.add(new THREE.LineSegments(gridGeo, gridMat));
              }
              if (cutaway.floorContours.positions.length > 0) {
                const floorGeo = new THREE.BufferGeometry();
                floorGeo.setAttribute('position', new THREE.BufferAttribute(cutaway.floorContours.positions, 3));
                floorGeo.setAttribute('color', new THREE.BufferAttribute(cutaway.floorContours.colors, 3));
                const floorMat = new THREE.LineBasicMaterial({
                  vertexColors: true,
                  transparent: true,
                  opacity: 0.9,
                });
                eng.rootGroup.add(new THREE.LineSegments(floorGeo, floorMat));
              }
              if (cutaway.shellIsoRings.positions.length > 0) {
                const ringGeo = new THREE.BufferGeometry();
                ringGeo.setAttribute('position', new THREE.BufferAttribute(cutaway.shellIsoRings.positions, 3));
                ringGeo.setAttribute('color', new THREE.BufferAttribute(cutaway.shellIsoRings.colors, 3));
                const ringMat = new THREE.LineBasicMaterial({
                  vertexColors: true,
                  transparent: true,
                  opacity: 0.34,
                });
                eng.rootGroup.add(new THREE.LineSegments(ringGeo, ringMat));
              }
              if (cutaway.strataLines.positions.length > 0) {
                const strataGeo = new THREE.BufferGeometry();
                strataGeo.setAttribute('position', new THREE.BufferAttribute(cutaway.strataLines.positions, 3));
                strataGeo.setAttribute('color', new THREE.BufferAttribute(cutaway.strataLines.colors, 3));
                const strataMat = new THREE.LineBasicMaterial({
                  vertexColors: true,
                  transparent: true,
                  opacity: 0.94,
                });
                const strataSegs = new THREE.LineSegments(strataGeo, strataMat);
                strataSegs.renderOrder = 2;
                eng.rootGroup.add(strataSegs);
              }
              if (cutaway.rimLines.positions.length > 0) {
                const rimGeo = new THREE.BufferGeometry();
                rimGeo.setAttribute('position', new THREE.BufferAttribute(cutaway.rimLines.positions, 3));
                rimGeo.setAttribute('color', new THREE.BufferAttribute(cutaway.rimLines.colors, 3));
                const rimMat = new THREE.LineBasicMaterial({
                  vertexColors: true,
                  transparent: true,
                  opacity: 0.95,
                });
                const rimSegs = new THREE.LineSegments(rimGeo, rimMat);
                rimSegs.renderOrder = 3;
                eng.rootGroup.add(rimSegs);
              }
              for (const anchor of cutaway.coreAnchors) {
                const floorY = -halfY + 0.032;
                const beamGeo = new THREE.BufferGeometry().setFromPoints([
                  new THREE.Vector3(anchor.wx, anchor.coreY, anchor.wz),
                  new THREE.Vector3(anchor.wx, floorY, anchor.wz),
                ]);
                const beamMat = new THREE.LineBasicMaterial({
                  color: 0x38bdf8,
                  transparent: true,
                  opacity: 0.68,
                });
                eng.rootGroup.add(new THREE.Line(beamGeo, beamMat));

                const targetRing = new THREE.Mesh(
                  new THREE.RingGeometry(0.18, 0.25, 24),
                  new THREE.MeshBasicMaterial({
                    color: 0x38bdf8,
                    side: THREE.DoubleSide,
                    transparent: true,
                    opacity: 0.85,
                  })
                );
                targetRing.rotation.x = -Math.PI / 2;
                targetRing.position.set(anchor.wx, floorY + 0.008, anchor.wz);
                eng.rootGroup.add(targetRing);
              }
              break;
            }

            if (!showContours && grid.contours.length === 0) break;
            const linePts: number[] = [];
            const { displayMinZ, displayMaxZ } = grid.bounds;
            const spanZ = Math.max(1e-7, displayMaxZ - displayMinZ);
            const reliefAmp = 1.45 * exaggeration;
            const hasHF = layerItems.some((it) => it.enabled && it.type === 'HeightField');
            const yBaseTop = hasHF ? halfY + cloneLift * 6 : halfY + 0.02 + cloneLift * 6;

            for (const contour of grid.contours) {
              const tL = Math.max(0, Math.min(1, (contour.level - displayMinZ) / spanZ));
              const yLift = hasHF ? yBaseTop + (tL - 0.5) * reliefAmp + 0.03 : yBaseTop;
              for (const [u1, v1, u2, v2] of contour.segments) {
                linePts.push(
                  (u1 - 0.5) * SIZE_XZ, yLift, (0.5 - v1) * SIZE_XZ,
                  (u2 - 0.5) * SIZE_XZ, yLift, (0.5 - v2) * SIZE_XZ
                );
              }
            }
            if (linePts.length > 0) {
              const cGeo = new THREE.BufferGeometry();
              cGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3));
              const cMat = new THREE.LineBasicMaterial({
                color: item.palette ? accentHex : 0x0f172a,
                transparent: true,
                opacity: 0.85,
              });
              eng.rootGroup.add(new THREE.LineSegments(cGeo, cMat));
            }
            break;
          }

          case 'FaceRender': {
            const faces: Array<{
              mode: 'x' | 'y' | 'z';
              frac: number;
              pos: [number, number, number];
              rot: [number, number, number];
              w: number;
              h: number;
            }> = [
              { mode: 'y', frac: 0, pos: [0, 0, halfXZ + cloneLift], rot: [0, 0, 0], w: SIZE_XZ, h: SIZE_Y },
              { mode: 'y', frac: 1, pos: [0, 0, -halfXZ - cloneLift], rot: [0, Math.PI, 0], w: SIZE_XZ, h: SIZE_Y },
              { mode: 'x', frac: 0, pos: [-halfXZ - cloneLift, 0, 0], rot: [0, -Math.PI / 2, 0], w: SIZE_XZ, h: SIZE_Y },
              { mode: 'x', frac: 1, pos: [halfXZ + cloneLift, 0, 0], rot: [0, Math.PI / 2, 0], w: SIZE_XZ, h: SIZE_Y },
              { mode: 'z', frac: 0, pos: [0, halfY + cloneLift, 0], rot: [-Math.PI / 2, 0, 0], w: SIZE_XZ, h: SIZE_XZ },
              { mode: 'z', frac: 1, pos: [0, -halfY - cloneLift, 0], rot: [Math.PI / 2, 0, 0], w: SIZE_XZ, h: SIZE_XZ },
            ];

            for (const f of faces) {
              const canvas = renderVolumeSliceCanvas(vol, f.mode, f.frac, layerPalette, 0, false);
              const tex = createTextureFromCanvas(canvas);
              const geo = new THREE.PlaneGeometry(f.w, f.h);
              const mat = new THREE.MeshBasicMaterial({
                map: tex,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: 0.38,
                depthWrite: false,
              });
              const mesh = new THREE.Mesh(geo, mat);
              mesh.position.set(...f.pos);
              mesh.rotation.set(...f.rot);
              eng.rootGroup.add(mesh);
            }
            break;
          }

          case 'Isosurface': {
            const thr = item.isClone
              ? isoThreshold <= 0.005 || isoThreshold >= 0.995
                ? isoThreshold
                : Math.min(1, isoThreshold + 0.08 * ((itemIdx % 3) + 1))
              : isoThreshold;
            if (item.filterId === 'Çekirdek İzolasyonu (İzole 4D)') {
              const cutaway = getCutawayComposite(vol, thr);
              if (cutaway.outerMesh.triangleCount > 0) {
                const outerGeo = new THREE.BufferGeometry();
                outerGeo.setAttribute('position', new THREE.BufferAttribute(cutaway.outerMesh.positions, 3));
                outerGeo.setAttribute('normal', new THREE.BufferAttribute(cutaway.outerMesh.normals, 3));
                outerGeo.setAttribute('color', new THREE.BufferAttribute(cutaway.outerMesh.colors, 3));
                const outerMat = new THREE.MeshPhysicalMaterial({
                  vertexColors: true,
                  roughness: 0.28,
                  metalness: 0.08,
                  clearcoat: 0.55,
                  clearcoatRoughness: 0.22,
                  side: THREE.DoubleSide,
                  transparent: item.isClone,
                  opacity: item.isClone ? 0.56 : 1.0,
                  depthWrite: !item.isClone,
                });
                const outerMesh = new THREE.Mesh(outerGeo, outerMat);
                eng.rootGroup.add(outerMesh);
                pickTargets.push(outerMesh);
              }
              if (cutaway.pitWallMesh.triangleCount > 0) {
                const pitGeo = new THREE.BufferGeometry();
                pitGeo.setAttribute('position', new THREE.BufferAttribute(cutaway.pitWallMesh.positions, 3));
                pitGeo.setAttribute('normal', new THREE.BufferAttribute(cutaway.pitWallMesh.normals, 3));
                pitGeo.setAttribute('color', new THREE.BufferAttribute(cutaway.pitWallMesh.colors, 3));
                const pitMat = new THREE.MeshStandardMaterial({
                  vertexColors: true,
                  roughness: 0.34,
                  metalness: 0.08,
                  side: THREE.DoubleSide,
                  polygonOffset: true,
                  polygonOffsetFactor: 1,
                  polygonOffsetUnits: 1,
                });
                const pitMesh = new THREE.Mesh(pitGeo, pitMat);
                eng.rootGroup.add(pitMesh);
              }
              if (cutaway.coreMesh.triangleCount > 0) {
                const coreGeo = new THREE.BufferGeometry();
                coreGeo.setAttribute('position', new THREE.BufferAttribute(cutaway.coreMesh.positions, 3));
                coreGeo.setAttribute('normal', new THREE.BufferAttribute(cutaway.coreMesh.normals, 3));
                coreGeo.setAttribute('color', new THREE.BufferAttribute(cutaway.coreMesh.colors, 3));
                const coreMat = new THREE.MeshPhysicalMaterial({
                  vertexColors: true,
                  roughness: 0.22,
                  metalness: 0.14,
                  clearcoat: 0.65,
                  clearcoatRoughness: 0.18,
                  emissive: new THREE.Color(0x450a03),
                  emissiveIntensity: 0.32,
                  side: THREE.DoubleSide,
                });
                const coreMesh = new THREE.Mesh(coreGeo, coreMat);
                coreMesh.renderOrder = 3;
                eng.rootGroup.add(coreMesh);
                pickTargets.push(coreMesh);
              }
              if (cutaway.metalCoreMesh.triangleCount > 0) {
                const metalGeo = new THREE.BufferGeometry();
                metalGeo.setAttribute('position', new THREE.BufferAttribute(cutaway.metalCoreMesh.positions, 3));
                metalGeo.setAttribute('normal', new THREE.BufferAttribute(cutaway.metalCoreMesh.normals, 3));
                metalGeo.setAttribute('color', new THREE.BufferAttribute(cutaway.metalCoreMesh.colors, 3));
                const metalMat = new THREE.MeshPhysicalMaterial({
                  vertexColors: true,
                  roughness: 0.16,
                  metalness: 0.88,
                  clearcoat: 0.8,
                  clearcoatRoughness: 0.14,
                  emissive: new THREE.Color(0x451a03),
                  emissiveIntensity: 0.28,
                  side: THREE.DoubleSide,
                });
                const metalMesh = new THREE.Mesh(metalGeo, metalMat);
                metalMesh.renderOrder = 3;
                eng.rootGroup.add(metalMesh);
                pickTargets.push(metalMesh);
              }
              if (cutaway.metalOverlay.hasMetalMagnetic && !drewMetalOverlayInIsolated) {
                drewMetalOverlayInIsolated = true;
                if (cutaway.metalOverlay.dipoleLines.positions.length > 0) {
                  const dipGeo = new THREE.BufferGeometry();
                  dipGeo.setAttribute('position', new THREE.BufferAttribute(cutaway.metalOverlay.dipoleLines.positions, 3));
                  dipGeo.setAttribute('color', new THREE.BufferAttribute(cutaway.metalOverlay.dipoleLines.colors, 3));
                  const dipMat = new THREE.LineBasicMaterial({
                    vertexColors: true,
                    transparent: true,
                    opacity: 0.86,
                  });
                  const dipSegs = new THREE.LineSegments(dipGeo, dipMat);
                  dipSegs.renderOrder = 4;
                  eng.rootGroup.add(dipSegs);
                }
                if (cutaway.metalOverlay.floorRings.positions.length > 0) {
                  const ringGeo = new THREE.BufferGeometry();
                  ringGeo.setAttribute('position', new THREE.BufferAttribute(cutaway.metalOverlay.floorRings.positions, 3));
                  ringGeo.setAttribute('color', new THREE.BufferAttribute(cutaway.metalOverlay.floorRings.colors, 3));
                  const ringMat = new THREE.LineBasicMaterial({
                    vertexColors: true,
                    transparent: true,
                    opacity: 0.9,
                  });
                  eng.rootGroup.add(new THREE.LineSegments(ringGeo, ringMat));
                }
                for (const anchor of cutaway.metalOverlay.anchors) {
                  const haloRing = new THREE.Mesh(
                    new THREE.TorusGeometry(0.46 + anchor.strength * 0.16, 0.032, 10, 28),
                    new THREE.MeshBasicMaterial({
                      color: 0xfbbf24,
                      transparent: true,
                      opacity: 0.92,
                      depthTest: false,
                    })
                  );
                  haloRing.rotation.x = Math.PI / 2;
                  haloRing.position.set(anchor.wx, anchor.wy, anchor.wz);
                  haloRing.renderOrder = 60;
                  eng.rootGroup.add(haloRing);

                  if (showAnomalyOverlays && anchor.id !== activeTourStep?.anomalyId) {
                    const metalBadge = makeTextSprite(
                      `${anchor.id} · Metal · ${anchor.depthM.toFixed(1)}m`,
                      '#fde047',
                      'rgba(251, 191, 36, 0.9)'
                    );
                    metalBadge.position.set(anchor.wx, anchor.wy + 0.78, anchor.wz);
                    metalBadge.scale.set(2.05, 0.5, 1);
                    metalBadge.renderOrder = 62;
                    eng.rootGroup.add(metalBadge);
                  }
                }
              }
              if (!item.isClone && !isolatedDepthFrame) {
                const scanGeo = new THREE.BufferGeometry().setFromPoints([
                  new THREE.Vector3(-halfXZ, 0, -halfXZ),
                  new THREE.Vector3(halfXZ, 0, -halfXZ),
                  new THREE.Vector3(halfXZ, 0, halfXZ),
                  new THREE.Vector3(-halfXZ, 0, halfXZ),
                ]);
                const scanMat = new THREE.LineBasicMaterial({
                  color: 0x38bdf8,
                  transparent: true,
                  opacity: 0.55,
                });
                isolatedDepthFrame = new THREE.LineLoop(scanGeo, scanMat);
                isolatedDepthFrame.position.y = (0.5 - orthoZRef.current) * SIZE_Y;
                eng.rootGroup.add(isolatedDepthFrame);
              }
              break;
            }

            const isoData = extractIsosurfaceMesh(vol, thr, layerPalette, SIZE_XZ, SIZE_Y);
            if (isoData.triangleCount > 0) {
              const isoGeo = new THREE.BufferGeometry();
              isoGeo.setAttribute('position', new THREE.BufferAttribute(isoData.positions, 3));
              isoGeo.setAttribute('normal', new THREE.BufferAttribute(isoData.normals, 3));
              isoGeo.setAttribute('color', new THREE.BufferAttribute(isoData.colors, 3));
              const isoMat = new THREE.MeshStandardMaterial({
                vertexColors: true,
                roughness: 0.32,
                metalness: 0.14,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: item.isClone ? 0.62 : 0.88,
              });
              const isoMesh = new THREE.Mesh(isoGeo, isoMat);
              eng.rootGroup.add(isoMesh);
              pickTargets.push(isoMesh);
            }
            break;
          }

          case 'OrthoImage': {
            const addSliceFrame = (
              w: number,
              h: number,
              pos: [number, number, number],
              rot: [number, number, number],
              colorHex: number
            ) => {
              const hw = w * 0.5;
              const hh = h * 0.5;
              const loopGeo = new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(-hw, -hh, 0),
                new THREE.Vector3(hw, -hh, 0),
                new THREE.Vector3(hw, hh, 0),
                new THREE.Vector3(-hw, hh, 0),
              ]);
              const loopMat = new THREE.LineBasicMaterial({ color: colorHex });
              const loop = new THREE.LineLoop(loopGeo, loopMat);
              loop.position.set(...pos);
              loop.rotation.set(...rot);
              eng.rootGroup.add(loop);
              return loop;
            };

            const activeZFrac = orthoZRef.current;
            const cZ = renderVolumeSliceCanvas(vol, 'z', activeZFrac, layerPalette, 0, true, 0.1);
            const tZ = createTextureFromCanvas(cZ);
            const mZ = new THREE.Mesh(
              new THREE.PlaneGeometry(SIZE_XZ, SIZE_XZ),
              new THREE.MeshBasicMaterial({
                map: tZ,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: isInspectingAnomaly ? 0.5 : 0.85,
                depthWrite: false,
              })
            );
            const yPosZ = (0.5 - activeZFrac) * SIZE_Y + cloneLift;
            mZ.position.set(0, yPosZ, 0);
            mZ.rotation.set(-Math.PI / 2, 0, 0);
            eng.rootGroup.add(mZ);
            const frameZ = addSliceFrame(
              SIZE_XZ,
              SIZE_XZ,
              [0, yPosZ, 0],
              [-Math.PI / 2, 0, 0],
              item.palette ? accentHex : 0x38bdf8
            );
            orthoZEntries.push({ mesh: mZ, frame: frameZ, vol, palette: layerPalette });

            const cX = renderVolumeSliceCanvas(vol, 'x', orthoX, layerPalette, 0, true, 0.1);
            const tX = createTextureFromCanvas(cX);
            const mX = new THREE.Mesh(
              new THREE.PlaneGeometry(SIZE_XZ, SIZE_Y),
              new THREE.MeshBasicMaterial({
                map: tX,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: isInspectingAnomaly ? 0.42 : 0.78,
                depthWrite: false,
              })
            );
            const xPos = (orthoX - 0.5) * SIZE_XZ + cloneLift;
            mX.position.set(xPos, 0, 0);
            mX.rotation.set(0, -Math.PI / 2, 0);
            eng.rootGroup.add(mX);
            addSliceFrame(SIZE_XZ, SIZE_Y, [xPos, 0, 0], [0, -Math.PI / 2, 0], item.palette ? accentHex : 0xf43f5e);

            const cY = renderVolumeSliceCanvas(vol, 'y', orthoY, layerPalette, 0, true, 0.1);
            const tY = createTextureFromCanvas(cY);
            const mY = new THREE.Mesh(
              new THREE.PlaneGeometry(SIZE_XZ, SIZE_Y),
              new THREE.MeshBasicMaterial({
                map: tY,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: isInspectingAnomaly ? 0.42 : 0.78,
                depthWrite: false,
              })
            );
            const zPos = (0.5 - orthoY) * SIZE_XZ + cloneLift;
            mY.position.set(0, 0, zPos);
            eng.rootGroup.add(mY);
            addSliceFrame(SIZE_XZ, SIZE_Y, [0, 0, zPos], [0, 0, 0], item.palette ? accentHex : 0x34d399);
            break;
          }

          case 'ObliqueImage': {
            const angle = item.isClone ? (obliqueAngle + 45) % 180 : obliqueAngle;
            const cOb = renderVolumeSliceCanvas(vol, 'oblique', obliqueOffset, layerPalette, angle, true, 0.08);
            const tOb = createTextureFromCanvas(cOb);
            const obWidth = SIZE_XZ * 1.15;
            const rad = (angle * Math.PI) / 180;
            const shift = (obliqueOffset - 0.5) * 0.85 * SIZE_XZ;
            const cx = -shift * Math.sin(rad);
            const cz = -shift * Math.cos(rad);

            const obMat = new THREE.MeshBasicMaterial({
              map: tOb,
              side: THREE.DoubleSide,
              transparent: true,
              opacity: 0.84,
              depthWrite: false,
            });
            const obMesh = new THREE.Mesh(new THREE.PlaneGeometry(obWidth, SIZE_Y), obMat);
            obMesh.position.set(cx, 0, cz);
            obMesh.rotation.set(0, rad, 0);
            eng.rootGroup.add(obMesh);

            const hw = obWidth * 0.5;
            const hh = SIZE_Y * 0.5;
            const obLoop = new THREE.LineLoop(
              new THREE.BufferGeometry().setFromPoints([
                new THREE.Vector3(-hw, -hh, 0),
                new THREE.Vector3(hw, -hh, 0),
                new THREE.Vector3(hw, hh, 0),
                new THREE.Vector3(-hw, hh, 0),
              ]),
              new THREE.LineBasicMaterial({ color: item.palette ? accentHex : 0xa78bfa })
            );
            obLoop.position.set(cx, 0, cz);
            obLoop.rotation.set(0, rad, 0);
            eng.rootGroup.add(obLoop);
            break;
          }

          case 'VolRender': {
            const sliceCount = 14;
            const alphaPerSlice = Math.max(0.08, Math.min(0.95, volOpacity * 0.52));
            for (let i = 0; i < sliceCount; i++) {
              const w = 0.04 + (i / (sliceCount - 1)) * 0.92;
              const cVol = renderVolumeSliceCanvas(vol, 'z', w, layerPalette, 0, true, 0.16);
              const tVol = createTextureFromCanvas(cVol);
              const vGeo = new THREE.PlaneGeometry(SIZE_XZ, SIZE_XZ);
              const vMat = new THREE.MeshBasicMaterial({
                map: tVol,
                side: THREE.DoubleSide,
                transparent: true,
                opacity: alphaPerSlice,
                depthWrite: false,
              });
              const vMesh = new THREE.Mesh(vGeo, vMat);
              vMesh.position.set(0, (0.5 - w) * SIZE_Y + cloneLift, 0);
              vMesh.rotation.set(-Math.PI / 2, 0, 0);
              vMesh.renderOrder = 2;
              eng.rootGroup.add(vMesh);
            }
            break;
          }

          case 'ScatterPlot': {
            const ptsPos: number[] = [];
            const ptsCol: number[] = [];
            const { nx, ny, nz, values } = vol;
            const stepXY = isMetalOnlyMode ? 1 : 2;
            const minScatterVal = isMetalOnlyMode ? 0.12 : 0.24;

            for (let iz = 0; iz < nz; iz++) {
              const w = iz / (nz - 1);
              const yW = (0.5 - w) * SIZE_Y + cloneLift;
              for (let iy = 0; iy < ny; iy += stepXY) {
                const zW = (0.5 - iy / (ny - 1)) * SIZE_XZ;
                for (let ix = 0; ix < nx; ix += stepXY) {
                  const val = values[iz * ny * nx + iy * nx + ix];
                  if (Math.abs(val) < minScatterVal) continue;
                  const xW = (ix / (nx - 1) - 0.5) * SIZE_XZ;
                  ptsPos.push(xW, yW, zW);
                  const [cr, cg, cb] = sampleVoxlerColor(
                    Math.max(0, Math.min(1, 0.5 + val * 0.55)),
                    layerPalette
                  );
                  ptsCol.push(cr / 255, cg / 255, cb / 255);
                }
              }
            }

            if (ptsPos.length > 0) {
              const scGeo = new THREE.BufferGeometry();
              scGeo.setAttribute('position', new THREE.Float32BufferAttribute(ptsPos, 3));
              scGeo.setAttribute('color', new THREE.Float32BufferAttribute(ptsCol, 3));
              const scMat = new THREE.PointsMaterial({
                size: isMetalOnlyMode ? 0.34 : item.isClone ? 0.28 : 0.22,
                vertexColors: true,
                sizeAttenuation: false,
                transparent: true,
                opacity: 0.92,
              });
              eng.rootGroup.add(new THREE.Points(scGeo, scMat));
            }
            break;
          }

          case 'StreamLines': {
            const stData = traceVolumeStreamlines(vol, anomalies, layerPalette, SIZE_XZ, SIZE_Y);
            if (stData.positions.length > 0) {
              const stGeo = new THREE.BufferGeometry();
              stGeo.setAttribute('position', new THREE.BufferAttribute(stData.positions, 3));
              stGeo.setAttribute('color', new THREE.BufferAttribute(stData.colors, 3));
              const stMat = new THREE.LineBasicMaterial({
                vertexColors: true,
                transparent: true,
                opacity: 0.92,
              });
              eng.rootGroup.add(new THREE.LineSegments(stGeo, stMat));
            }
            break;
          }

          case 'VectorPlot': {
            const vecSegs: number[] = [];
            const vecCols: number[] = [];
            const coneMatrices: THREE.Matrix4[] = [];
            const coneColors: THREE.Color[] = [];
            const dummy = new THREE.Object3D();
            const upAxis = new THREE.Vector3(0, 1, 0);
            const dirVec = new THREE.Vector3();

            for (let wz = 0.12; wz <= 0.88; wz += 0.22) {
              for (let wy = 0.14; wy <= 0.88; wy += 0.18) {
                for (let wx = 0.14; wx <= 0.88; wx += 0.18) {
                  const [gx, gy, gz] = sampleVolumeGradient(vol, wx, wy, wz);
                  const mag = Math.hypot(gx, gy, gz);
                  if (mag < 0.03) continue;

                  const x0 = (wx - 0.5) * SIZE_XZ;
                  const y0 = (0.5 - wz) * SIZE_Y + cloneLift;
                  const z0 = (0.5 - wy) * SIZE_XZ;

                  dirVec.set(gx, -gz, -gy).normalize();
                  const len = Math.min(0.85, 0.25 + mag * 1.4);
                  const x1 = x0 + dirVec.x * len;
                  const y1 = y0 + dirVec.y * len;
                  const z1 = z0 + dirVec.z * len;

                  vecSegs.push(x0, y0, z0, x1, y1, z1);
                  const val = sampleVolume(vol, wx, wy, wz);
                  const [cr, cg, cb] = sampleVoxlerColor(
                    Math.max(0, Math.min(1, 0.5 + val * 0.55)),
                    layerPalette
                  );
                  vecCols.push(cr / 255, cg / 255, cb / 255, cr / 255, cg / 255, cb / 255);

                  dummy.position.set(x1, y1, z1);
                  dummy.quaternion.setFromUnitVectors(upAxis, dirVec);
                  dummy.updateMatrix();
                  coneMatrices.push(dummy.matrix.clone());
                  coneColors.push(new THREE.Color(cr / 255, cg / 255, cb / 255));
                }
              }
            }

            if (vecSegs.length > 0) {
              const segGeo = new THREE.BufferGeometry();
              segGeo.setAttribute('position', new THREE.Float32BufferAttribute(vecSegs, 3));
              segGeo.setAttribute('color', new THREE.Float32BufferAttribute(vecCols, 3));
              const segMat = new THREE.LineBasicMaterial({ vertexColors: true });
              eng.rootGroup.add(new THREE.LineSegments(segGeo, segMat));

              const coneGeo = new THREE.ConeGeometry(0.08, 0.22, 8);
              const coneMat = new THREE.MeshBasicMaterial();
              const instCones = new THREE.InstancedMesh(coneGeo, coneMat, coneMatrices.length);
              for (let i = 0; i < coneMatrices.length; i++) {
                instCones.setMatrixAt(i, coneMatrices[i]);
                instCones.setColorAt(i, coneColors[i]);
              }
              instCones.instanceMatrix.needsUpdate = true;
              if (instCones.instanceColor) instCones.instanceColor.needsUpdate = true;
              eng.rootGroup.add(instCones);
            }
            break;
          }
        }
      }

      // Render metallic density cores & 3D magnetic dipole flux lines ONLY when verified metal/magnetic anomalies exist
      if (
        !drewMetalOverlayInIsolated &&
        masterFilter !== 'Boşluk İzolasyonu (Void Core)' &&
        baseMetalOverlay?.hasMetalMagnetic
      ) {
        const metalOverlay = baseMetalOverlay;

        if (metalOverlay.hasMetalMagnetic) {
          if (metalOverlay.dipoleLines.positions.length > 0) {
            const dipGeo = new THREE.BufferGeometry();
            dipGeo.setAttribute('position', new THREE.BufferAttribute(metalOverlay.dipoleLines.positions, 3));
            dipGeo.setAttribute('color', new THREE.BufferAttribute(metalOverlay.dipoleLines.colors, 3));
            const dipMat = new THREE.LineBasicMaterial({
              vertexColors: true,
              transparent: true,
              opacity: 0.78,
            });
            const dipSegs = new THREE.LineSegments(dipGeo, dipMat);
            dipSegs.renderOrder = 4;
            eng.rootGroup.add(dipSegs);
          }

          if (metalOverlay.floorRings.positions.length > 0) {
            const ringGeo = new THREE.BufferGeometry();
            ringGeo.setAttribute('position', new THREE.BufferAttribute(metalOverlay.floorRings.positions, 3));
            ringGeo.setAttribute('color', new THREE.BufferAttribute(metalOverlay.floorRings.colors, 3));
            const ringMat = new THREE.LineBasicMaterial({
              vertexColors: true,
              transparent: true,
              opacity: 0.88,
            });
            eng.rootGroup.add(new THREE.LineSegments(ringGeo, ringMat));
          }

          const floorTargetY = -halfY + 0.038;
          for (const anchor of metalOverlay.anchors) {
            const metalRadius = 0.28 + anchor.strength * 0.16;
            const metalCoreGeo = new THREE.OctahedronGeometry(metalRadius, 1);
            const metalCoreMat = new THREE.MeshPhysicalMaterial({
              color: 0xfbbf24,
              metalness: 0.92,
              roughness: 0.14,
              clearcoat: 0.85,
              clearcoatRoughness: 0.12,
              emissive: new THREE.Color(0x92400e),
              emissiveIntensity: 0.48,
            });
            const metalCoreNode = new THREE.Mesh(metalCoreGeo, metalCoreMat);
            metalCoreNode.position.set(anchor.wx, anchor.wy, anchor.wz);
            metalCoreNode.renderOrder = 10;
            metalCoreNode.userData = { anomalyId: anchor.id };
            eng.rootGroup.add(metalCoreNode);
            pickTargets.push(metalCoreNode);

            const auraGeo = new THREE.SphereGeometry(metalRadius * 1.48, 16, 16);
            const auraMat = new THREE.MeshBasicMaterial({
              color: 0xf59e0b,
              transparent: true,
              opacity: 0.26,
              depthWrite: false,
            });
            const auraMesh = new THREE.Mesh(auraGeo, auraMat);
            auraMesh.position.set(anchor.wx, anchor.wy, anchor.wz);
            auraMesh.renderOrder = 11;
            eng.rootGroup.add(auraMesh);

            const haloRing = new THREE.Mesh(
              new THREE.TorusGeometry(metalRadius * 1.65, 0.032, 10, 28),
              new THREE.MeshBasicMaterial({
                color: 0xfde047,
                transparent: true,
                opacity: 0.94,
                depthTest: false,
              })
            );
            haloRing.rotation.x = Math.PI / 2;
            haloRing.position.set(anchor.wx, anchor.wy, anchor.wz);
            haloRing.renderOrder = 60;
            eng.rootGroup.add(haloRing);

            const beamGeo = new THREE.BufferGeometry().setFromPoints([
              new THREE.Vector3(anchor.wx, anchor.wy, anchor.wz),
              new THREE.Vector3(anchor.wx, floorTargetY, anchor.wz),
            ]);
            const beamMat = new THREE.LineBasicMaterial({
              color: 0xfbbf24,
              transparent: true,
              opacity: 0.72,
            });
            eng.rootGroup.add(new THREE.Line(beamGeo, beamMat));

            if (showAnomalyOverlays && anchor.id !== activeTourStep?.anomalyId) {
              const metalBadge = makeTextSprite(
                `${anchor.id} · Metal · ${anchor.depthM.toFixed(1)}m`,
                '#fde047',
                'rgba(251, 191, 36, 0.92)'
              );
              metalBadge.position.set(anchor.wx, anchor.wy + metalRadius + 0.52, anchor.wz);
              metalBadge.scale.set(2.05, 0.5, 1);
              metalBadge.renderOrder = 62;
              eng.rootGroup.add(metalBadge);
            }
          }
        }
      }

      // Interactive Subsurface Anomaly Pick Nodes & Labels (shown when Veri Paneli is open or during active guided tour)
      const metalFilterOnly =
        activePreset === 'metal' ||
        layerItems.some((it) => it.enabled && it.filterId === 'Metal Filtresi (Sadece Metaller)');
      const visibleAnomalies = metalFilterOnly
        ? anomalies.filter((a) => a.isMetalMagnetic === true)
        : anomalies;
      const activeTourAnomalyId = activeTourStep?.anomalyId ?? null;
      for (const a of visibleAnomalies) {
        const isTourTarget = a.id === activeTourAnomalyId;
        if (!showAnomalyOverlays && !isTourTarget) continue;

        const ax = (a.u - 0.5) * SIZE_XZ;
        const az = (0.5 - a.v) * SIZE_XZ;
        const wCenter = Math.max(0.03, Math.min(0.96, a.depthM / baseVolume.maxDepthM));
        const ay = (0.5 - wCenter) * SIZE_Y;
        const isSel = a.id === selectedAnomalyId;

        const nodeGeo = new THREE.SphereGeometry(isTourTarget ? 0.34 : isSel ? 0.24 : 0.14, 16, 16);
        const nodeMat = new THREE.MeshBasicMaterial({
          color:
            isTourTarget || isSel
              ? 0xfacc15
              : a.polarity === 'void'
                ? 0x38bdf8
                : a.isMetalMagnetic
                  ? 0xfbbf24
                  : 0xf97316,
          transparent: true,
          opacity: isTourTarget || isSel ? 0.98 : a.isMetalMagnetic ? 0.85 : 0.65,
          depthTest: !isTourTarget,
        });
        const nodeMesh = new THREE.Mesh(nodeGeo, nodeMat);
        nodeMesh.position.set(ax, ay, az);
        if (isTourTarget) nodeMesh.renderOrder = 101;
        nodeMesh.userData = { anomalyId: a.id };
        eng.rootGroup.add(nodeMesh);
        pickTargets.push(nodeMesh);

        if (isSel || isTourTarget) {
          const dropLine = new THREE.Line(
            new THREE.BufferGeometry().setFromPoints([
              new THREE.Vector3(ax, halfY + 0.55, az),
              new THREE.Vector3(ax, ay, az),
            ]),
            new THREE.LineBasicMaterial({
              color: 0xfacc15,
              transparent: true,
              opacity: isTourTarget ? 0.92 : 0.7,
              depthTest: !isTourTarget,
            })
          );
          if (isTourTarget) dropLine.renderOrder = 100;
          eng.rootGroup.add(dropLine);
        }

        if (showAnomalyOverlays && !isTourTarget) {
          const infoBadge = makeTextSprite(
            `${a.id} ${a.depthM.toFixed(1)}m`,
            isSel ? '#fde047' : '#e0f2fe',
            isSel ? 'rgba(250, 204, 21, 0.9)' : 'rgba(34, 211, 238, 0.75)'
          );
          infoBadge.position.set(ax, ay + (isSel ? 0.58 : 0.44), az);
          infoBadge.scale.set(1.75, 0.44, 1);
          infoBadge.renderOrder = 61;
          eng.rootGroup.add(infoBadge);
        }

        if (isTourTarget) {
          // 3D Wireframe Bounding Footprint Box showing the anomaly's volume bounds
          const boxW = Math.max(0.75, Math.min(4.2, (a.widthM / Math.max(1, baseVolume.widthM)) * SIZE_XZ));
          const boxD = Math.max(0.75, Math.min(4.2, (a.lengthM / Math.max(1, baseVolume.lengthM)) * SIZE_XZ));
          const boxH = Math.max(
            0.65,
            Math.min(2.6, ((a.depthMaxM - a.depthMinM) / Math.max(1, baseVolume.maxDepthM)) * SIZE_Y)
          );
          const boxEdges = new THREE.EdgesGeometry(new THREE.BoxGeometry(boxW, boxH, boxD));
          const boxLine = new THREE.LineSegments(
            boxEdges,
            new THREE.LineBasicMaterial({
              color: 0x38bdf8,
              transparent: true,
              opacity: 0.95,
              depthTest: false,
            })
          );
          boxLine.position.set(ax, ay, az);
          boxLine.rotation.y = -(a.azimuthDeg * Math.PI) / 180;
          boxLine.renderOrder = 100;
          eng.rootGroup.add(boxLine);

          // Horizontal spotlight halo rings around target anomaly
          const innerRing = new THREE.Mesh(
            new THREE.TorusGeometry(0.56, 0.04, 12, 32),
            new THREE.MeshBasicMaterial({
              color: 0x38bdf8,
              transparent: true,
              opacity: 0.96,
              depthTest: false,
            })
          );
          innerRing.rotation.x = Math.PI / 2;
          innerRing.position.set(ax, ay, az);
          innerRing.renderOrder = 102;
          eng.rootGroup.add(innerRing);

          const outerRing = new THREE.Mesh(
            new THREE.TorusGeometry(0.88, 0.03, 10, 32),
            new THREE.MeshBasicMaterial({
              color: 0xfacc15,
              transparent: true,
              opacity: 0.95,
              depthTest: false,
            })
          );
          outerRing.rotation.x = Math.PI / 2;
          outerRing.position.set(ax, ay, az);
          outerRing.renderOrder = 102;
          eng.rootGroup.add(outerRing);

          // 3D Downward-pointing Golden Arrow above target anomaly
          const arrowTip = new THREE.Mesh(
            new THREE.ConeGeometry(0.28, 0.62, 16),
            new THREE.MeshBasicMaterial({
              color: 0xfacc15,
              transparent: true,
              opacity: 0.98,
              depthTest: false,
            })
          );
          arrowTip.rotation.x = Math.PI;
          arrowTip.position.set(ax, ay + 0.72, az);
          arrowTip.renderOrder = 104;
          eng.rootGroup.add(arrowTip);

          const arrowShaft = new THREE.Mesh(
            new THREE.CylinderGeometry(0.075, 0.075, 0.6, 12),
            new THREE.MeshBasicMaterial({
              color: 0xfacc15,
              transparent: true,
              opacity: 0.98,
              depthTest: false,
            })
          );
          arrowShaft.position.set(ax, ay + 1.28, az);
          arrowShaft.renderOrder = 104;
          eng.rootGroup.add(arrowShaft);

          const badge = makeTextSprite(
            `${a.id} · ${a.depthM.toFixed(1)}m`,
            '#fde047',
            'rgba(250, 204, 21, 0.95)'
          );
          badge.position.set(ax, ay + 1.94, az);
          badge.renderOrder = 106;
          eng.rootGroup.add(badge);
        }
      }

      eng.pickTargets = pickTargets;
      eng.orthoZEntries = orthoZEntries;
      eng.isolatedDepthFrame = isolatedDepthFrame;
      eng.requestRender();
    }, [
      grid,
      baseVolume,
      baseMetalOverlay,
      filteredVolumeCache,
      masterFilter,
      activePreset,
      anomalies,
      selectedAnomalyId,
      showAnomalyOverlays,
      activeTourStep?.anomalyId,
      colorRamp,
      showContours,
      exaggeration,
      layerItems,
      orthoX,
      orthoY,
      obliqueAngle,
      obliqueOffset,
      isoThreshold,
      volOpacity,
    ]);

    // Fast-path 4D depth sweep update (supports multiple OrthoImage clones & isolated depth scan frame)
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      const hasOrtho = eng.orthoZEntries.length > 0;
      const hasIsoFrame = Boolean(eng.isolatedDepthFrame);
      if (!hasOrtho && !hasIsoFrame) return;

      if (eng.isolatedDepthFrame) {
        eng.isolatedDepthFrame.position.y = (0.5 - orthoZ) * SIZE_Y;
      }

      for (let i = 0; i < eng.orthoZEntries.length; i++) {
        const entry = eng.orthoZEntries[i];
        const yPosZ = (0.5 - orthoZ) * SIZE_Y + i * 0.015;
        entry.mesh.position.y = yPosZ;
        entry.frame.position.y = yPosZ;

        const mat = entry.mesh.material as THREE.MeshBasicMaterial;
        const newCanvas = renderVolumeSliceCanvas(entry.vol, 'z', orthoZ, entry.palette, 0, true, 0.1);
        const newTex = new THREE.CanvasTexture(newCanvas);
        newTex.colorSpace = THREE.SRGBColorSpace;
        newTex.minFilter = THREE.LinearFilter;
        newTex.magFilter = THREE.LinearFilter;
        newTex.needsUpdate = true;
        if (mat.map) mat.map.dispose();
        mat.map = newTex;
        mat.needsUpdate = true;
      }
      eng.requestRender();
    }, [orthoZ]);

    // ONLY clicking checkbox directly toggles visibility
    const toggleItemCheckbox = (uid: string) => {
      setLayerItems((prev) =>
        prev.map((it) => (it.uid === uid ? { ...it, enabled: !it.enabled } : it))
      );
    };

    // Clicking the layer row opens/closes its options combobox without unchecking!
    const handleLayerRowClick = (uid: string) => {
      setOpenLayerMenuUid((prev) => (prev === uid ? null : uid));
      setOpenPaletteUid(null);
    };

    // Clone immediately below clicked layer with independent palette & filter state
    const handleCloneLayer = (uid: string) => {
      setLayerItems((prev) => {
        const idx = prev.findIndex((it) => it.uid === uid);
        if (idx === -1) return prev;
        const src = prev[idx];
        const seq = cloneSeqRef.current++;
        const newUid = `${src.type}_clone_${seq}`;
        const defaultClonePalette: VoxlerPaletteId =
          src.palette === 'gold' ? 'crimson' : src.palette ? src.palette : 'gold';
        const cloneItem: VoxlerLayerInstance = {
          uid: newUid,
          type: src.type,
          label: `${src.type} (Klon ${seq})`,
          isClone: true,
          enabled: true,
          palette: defaultClonePalette,
          filterId: src.filterId,
        };
        const next = [...prev];
        next.splice(idx + 1, 0, cloneItem);
        return next;
      });
    };

    const handleRemoveClone = (uid: string) => {
      setLayerItems((prev) => prev.filter((it) => it.uid !== uid || !it.isClone));
      if (openLayerMenuUid === uid) setOpenLayerMenuUid(null);
      if (openPaletteUid === uid) setOpenPaletteUid(null);
    };

    const handleChangeLayerPalette = (uid: string, palette: VoxlerPaletteId | null) => {
      setLayerItems((prev) =>
        prev.map((it) => (it.uid === uid ? { ...it, palette } : it))
      );
    };

    const handleChangeLayerFilter = (uid: string, filterId: VolumeFilterId) => {
      setLayerItems((prev) =>
        prev.map((it) => (it.uid === uid ? { ...it, filterId } : it))
      );
    };

    // Master Filter Combobox handler (applies to all 4D layers or selected layer)
    const handleMasterFilterChange = (filterId: VolumeFilterId) => {
      setMasterFilter(filterId);
      setActivePreset('custom');
      if (filterScope === 'all') {
        setLayerItems((prev) => prev.map((it) => ({ ...it, filterId })));
      } else if (openLayerMenuUid) {
        setLayerItems((prev) =>
          prev.map((it) => (it.uid === openLayerMenuUid ? { ...it, filterId } : it))
        );
      }
    };

    const handleApplyMasterFilterToAll = () => {
      setFilterScope('all');
      setActivePreset('custom');
      setLayerItems((prev) => prev.map((it) => ({ ...it, filterId: masterFilter })));
    };

    const applyAnalysisPreset = (
      mode:
        | 'core'
        | 'isolated'
        | 'void'
        | 'tunnel'
        | 'dense'
        | 'metal'
        | 'tilt'
        | 'analytic'
        | 'agc'
        | 'vectors'
        | 'all'
    ) => {
      setActivePreset(mode);
      if (mode === 'core') {
        setMasterFilter('Nothing');
        setIsoThreshold(0.34);
        setVolOpacity(0.36);
        setLayerItems((prev) =>
          prev.map((it) => ({
            ...it,
            enabled: it.isClone ? false : LAYER_META_MAP[it.type].defaultEnabled,
            filterId: 'Nothing',
          }))
        );
        return;
      }

      if (mode === 'void') {
        const f: VolumeFilterId = 'Boşluk İzolasyonu (Void Core)';
        setMasterFilter('Nothing');
        setIsoThreshold(0.24);
        setVolOpacity(0.42);
        setLayerItems((prev) =>
          prev.map((it) => {
            if (it.isClone) return { ...it, enabled: false };
            const on =
              it.type === 'Axes' ||
              it.type === 'BoundingBox' ||
              it.type === 'Contours' ||
              it.type === 'HeightField' ||
              it.type === 'Isosurface' ||
              it.type === 'OrthoImage' ||
              it.type === 'VolRender' ||
              it.type === 'ScatterPlot';
            const applyFilter =
              it.type === 'Isosurface' ||
              it.type === 'OrthoImage' ||
              it.type === 'VolRender' ||
              it.type === 'ScatterPlot';
            return { ...it, enabled: on, filterId: applyFilter ? f : 'Nothing' };
          })
        );
        return;
      }

      if (mode === 'tunnel') {
        const f: VolumeFilterId = 'Tünel / Koridor Hattı (Ridge)';
        setMasterFilter('Nothing');
        setIsoThreshold(0.22);
        setVolOpacity(0.38);
        setLayerItems((prev) =>
          prev.map((it) => {
            if (it.isClone) return { ...it, enabled: false };
            const on =
              it.type === 'Axes' ||
              it.type === 'BoundingBox' ||
              it.type === 'HeightField' ||
              it.type === 'Isosurface' ||
              it.type === 'OrthoImage' ||
              it.type === 'StreamLines' ||
              it.type === 'VolRender';
            const applyFilter =
              it.type === 'Isosurface' ||
              it.type === 'OrthoImage' ||
              it.type === 'StreamLines' ||
              it.type === 'VolRender';
            return { ...it, enabled: on, filterId: applyFilter ? f : 'Nothing' };
          })
        );
        return;
      }

      if (mode === 'dense') {
        const f: VolumeFilterId = 'Yoğun Yapı / Metal İzolasyonu';
        setMasterFilter('Nothing');
        setIsoThreshold(0.24);
        setVolOpacity(0.4);
        setLayerItems((prev) =>
          prev.map((it) => {
            if (it.isClone) return { ...it, enabled: false };
            const on =
              it.type === 'Axes' ||
              it.type === 'BoundingBox' ||
              it.type === 'Contours' ||
              it.type === 'Isosurface' ||
              it.type === 'OrthoImage' ||
              it.type === 'ScatterPlot' ||
              it.type === 'VolRender';
            const applyFilter =
              it.type === 'Isosurface' ||
              it.type === 'OrthoImage' ||
              it.type === 'ScatterPlot' ||
              it.type === 'VolRender';
            return { ...it, enabled: on, filterId: applyFilter ? f : 'Nothing' };
          })
        );
        return;
      }

      if (mode === 'tilt') {
        const fEdge: VolumeFilterId = 'Yapısal Kenar (Tilt Türevi)';
        const fAgc: VolumeFilterId = 'Derinlik Telafisi (AGC)';
        setMasterFilter('Nothing');
        setIsoThreshold(0.28);
        setVolOpacity(0.36);
        setLayerItems((prev) =>
          prev.map((it) => {
            if (it.isClone) return { ...it, enabled: false };
            const on =
              it.type === 'Axes' ||
              it.type === 'BoundingBox' ||
              it.type === 'HeightField' ||
              it.type === 'Isosurface' ||
              it.type === 'OrthoImage' ||
              it.type === 'ObliqueImage' ||
              it.type === 'VolRender';
            const filterId: VolumeFilterId =
              it.type === 'VolRender'
                ? fAgc
                : it.type === 'Isosurface' || it.type === 'OrthoImage' || it.type === 'ObliqueImage'
                  ? fEdge
                  : 'Nothing';
            return { ...it, enabled: on, filterId };
          })
        );
        return;
      }

      if (mode === 'analytic') {
        const fAnalytic: VolumeFilterId = 'Analitik Sinyal 3D';
        setMasterFilter('Nothing');
        setIsoThreshold(0.26);
        setVolOpacity(0.36);
        setLayerItems((prev) =>
          prev.map((it) => {
            if (it.isClone) return { ...it, enabled: false };
            const on =
              it.type === 'Axes' ||
              it.type === 'BoundingBox' ||
              it.type === 'Contours' ||
              it.type === 'Isosurface' ||
              it.type === 'OrthoImage' ||
              it.type === 'ScatterPlot' ||
              it.type === 'VolRender';
            const applyFilter =
              it.type === 'Isosurface' ||
              it.type === 'OrthoImage' ||
              it.type === 'ScatterPlot' ||
              it.type === 'VolRender';
            return { ...it, enabled: on, filterId: applyFilter ? fAnalytic : 'Nothing' };
          })
        );
        return;
      }

      if (mode === 'agc') {
        const fAgc: VolumeFilterId = 'Derinlik Telafisi (AGC)';
        setMasterFilter('Nothing');
        setIsoThreshold(0.28);
        setVolOpacity(0.38);
        setLayerItems((prev) =>
          prev.map((it) => {
            if (it.isClone) return { ...it, enabled: false };
            const on =
              it.type === 'Axes' ||
              it.type === 'BoundingBox' ||
              it.type === 'HeightField' ||
              it.type === 'Isosurface' ||
              it.type === 'OrthoImage' ||
              it.type === 'ObliqueImage' ||
              it.type === 'VolRender';
            const applyFilter =
              it.type === 'Isosurface' ||
              it.type === 'OrthoImage' ||
              it.type === 'ObliqueImage' ||
              it.type === 'VolRender';
            return { ...it, enabled: on, filterId: applyFilter ? fAgc : 'Nothing' };
          })
        );
        return;
      }

      if (mode === 'vectors') {
        const fVec: VolumeFilterId = 'Analitik Sinyal 3D';
        setMasterFilter('Nothing');
        setIsoThreshold(0.25);
        setVolOpacity(0.28);
        setLayerItems((prev) =>
          prev.map((it) => {
            if (it.isClone) return { ...it, enabled: false };
            const vecActive =
              it.type === 'Axes' ||
              it.type === 'BoundingBox' ||
              it.type === 'Isosurface' ||
              it.type === 'ScatterPlot' ||
              it.type === 'StreamLines' ||
              it.type === 'VectorPlot' ||
              it.type === 'VolRender';
            const applyFilter =
              it.type === 'Isosurface' ||
              it.type === 'ScatterPlot' ||
              it.type === 'StreamLines' ||
              it.type === 'VectorPlot';
            return { ...it, enabled: vecActive, filterId: applyFilter ? fVec : 'Nothing' };
          })
        );
        return;
      }

      if (mode === 'isolated') {
        const fIso: VolumeFilterId = 'Çekirdek İzolasyonu (İzole 4D)';
        setMasterFilter('Nothing');
        setIsoThreshold(0.36);
        setVolOpacity(0.28);
        setLayerItems((prev) =>
          prev.map((it) => {
            if (it.isClone) return { ...it, enabled: false };
            const on =
              it.type === 'Axes' ||
              it.type === 'BoundingBox' ||
              it.type === 'Contours' ||
              it.type === 'Isosurface';
            const applyIso = it.type === 'Contours' || it.type === 'Isosurface';
            return { ...it, enabled: on, filterId: applyIso ? fIso : 'Nothing' };
          })
        );
        return;
      }

      if (mode === 'metal') {
        const fMetal: VolumeFilterId = 'Metal Filtresi (Sadece Metaller)';
        setMasterFilter('Nothing');
        setIsoThreshold(0.28);
        setVolOpacity(0.32);
        setLayerItems((prev) =>
          prev.map((it) => {
            if (it.isClone) return { ...it, enabled: false };
            const on =
              it.type === 'Axes' ||
              it.type === 'BoundingBox' ||
              it.type === 'Isosurface' ||
              it.type === 'ScatterPlot' ||
              it.type === 'VolRender';
            const applyMetal =
              it.type === 'Isosurface' || it.type === 'ScatterPlot' || it.type === 'VolRender';
            return { ...it, enabled: on, filterId: applyMetal ? fMetal : 'Nothing' };
          })
        );
        return;
      }

      // 'all'
      setLayerItems((prev) =>
        prev.map((it) => ({
          ...it,
          enabled: true,
          filterId: it.filterId === 'Metal Filtresi (Sadece Metaller)' ? 'Nothing' : it.filterId,
        }))
      );
    };

    const activeCount = layerItems.filter((it) => it.enabled).length;
    const currentDepthM = baseVolume ? orthoZ * baseVolume.maxDepthM : 0;

    return (
      <div className="relative flex flex-1 w-full h-full min-h-[380px] bg-[#07090e] overflow-hidden">
        {layerPanelOpen && (
          <div
            aria-hidden="true"
            onClick={() => setLayerPanelOpen(false)}
            className="absolute inset-0 z-20 bg-black/55 md:hidden"
          />
        )}
        {/* Left Voxler 4D Module Filter Layer Panel (drawer on mobile, docked on md+) */}
        <aside
          className={`${
            layerPanelOpen
              ? 'absolute inset-y-0 left-0 w-[84vw] max-w-[288px] shadow-2xl md:static md:inset-auto md:w-72 md:shadow-none'
              : 'w-11'
          } shrink-0 border-r border-slate-800/90 bg-[#0b0e17] flex flex-col transition-all duration-150 z-30`}
        >
          <div className="flex items-center justify-between px-2.5 py-2 border-b border-slate-800">
            {layerPanelOpen && (
              <div className="min-w-0">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300 truncate">
                  4D Analiz Katmanları
                </p>
                <p className="text-[10px] font-mono text-slate-400">
                  {activeCount}/{layerItems.length} aktif
                </p>
                {baseMetalOverlay?.hasMetalMagnetic ? (
                  <p className="text-[10px] font-mono text-amber-300 truncate">
                    Metal / Manyetik Yoğunluk ({baseMetalOverlay.anchors.length})
                  </p>
                ) : activePreset === 'metal' ? (
                  <p className="text-[10px] font-mono text-slate-400 truncate">
                    Analiz Edilen Alanda Metal Yok
                  </p>
                ) : null}
              </div>
            )}
            <button
              type="button"
              onClick={() => setLayerPanelOpen((o) => !o)}
              title={layerPanelOpen ? 'Katman Listesini Daralt' : 'Katman Listesini Aç'}
              className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>
          </div>

          {layerPanelOpen && (
            <>
              <div className="p-2 border-b border-slate-800/90 bg-[#07090e]/70 space-y-1.5">
                <div className="flex items-center justify-between text-[10px] font-semibold text-slate-300">
                  <span className="flex items-center gap-1 text-cyan-300">
                    <Filter className="w-3 h-3" />
                    3B Hacim Filtreleri
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setFilterScope('all')}
                      className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                        filterScope === 'all'
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/50'
                          : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Tümü
                    </button>
                    <button
                      type="button"
                      onClick={() => setFilterScope('selected')}
                      className={`px-1.5 py-0.5 rounded text-[10px] cursor-pointer ${
                        filterScope === 'selected'
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/50'
                          : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Ayrı Ayrı
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1">
                  <select
                    aria-label="3B Hacim Filtreleri"
                    value={
                      (MATH_3D_FILTERS as ReadonlyArray<string>).includes(masterFilter)
                        ? masterFilter
                        : 'Nothing'
                    }
                    onChange={(e) => handleMasterFilterChange(e.target.value as VolumeFilterId)}
                    className="flex-1 min-w-0 rounded border border-slate-700 bg-[#0b0e17] px-2 py-1 text-[11px] text-slate-100 focus:border-cyan-500 focus:outline-none cursor-pointer"
                  >
                    <option value="Nothing">Nothing</option>
                    {MATH_3D_FILTERS.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={handleApplyMasterFilterToAll}
                    title="Seçili hacim filtresini tüm katmanlara uygula"
                    className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-[10px] font-medium text-cyan-300 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Tümüne
                  </button>
                </div>
              </div>

              {/* Specialized 4D Analysis Modes (Combobox) */}
              <div className="p-2 border-b border-slate-800/80 bg-[#07090e]/45 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="flex items-center gap-1 text-[10px] font-semibold text-indigo-300">
                    <Layers className="w-3 h-3 text-rose-400 shrink-0" />
                    Özel 4D Analiz Modları
                  </span>
                  <button
                    type="button"
                    onClick={() => applyAnalysisPreset('all')}
                    className={`text-[10px] font-medium cursor-pointer transition-colors ${
                      activePreset === 'all' ? 'text-cyan-300' : 'text-slate-400 hover:text-cyan-300'
                    }`}
                  >
                    Tüm Katmanlar
                  </button>
                </div>
                <select
                  aria-label="Özel 4D Analiz Modları"
                  value={activePreset}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val !== 'custom') {
                      applyAnalysisPreset(
                        val as
                          | 'core'
                          | 'isolated'
                          | 'void'
                          | 'tunnel'
                          | 'dense'
                          | 'metal'
                          | 'tilt'
                          | 'analytic'
                          | 'agc'
                          | 'vectors'
                          | 'all'
                      );
                    }
                  }}
                  className="w-full rounded border border-slate-700 bg-[#0b0e17] px-2 py-1 text-[11px] text-slate-100 focus:border-indigo-400 focus:outline-none cursor-pointer"
                >
                  {activePreset === 'custom' && (
                    <option value="custom" disabled>
                      Özel Katman Ayarı
                    </option>
                  )}
                  <option value="core">Standart 4D Görünüm</option>
                  <option value="isolated">İzole Çekirdek (4D Kesit Görünümü)</option>
                  <option value="void">Boşluk / Oda Odaklı</option>
                  <option value="tunnel">Tünel / Koridor Hattı</option>
                  <option value="dense">Yoğun Yapı / Metal Odaklı</option>
                  <option value="metal">Metal Filtresi (Sadece Metaller)</option>
                  <option value="tilt">Kenar / Yapısal Sınır Analizi</option>
                  <option value="analytic">3D Analitik Sinyal Yoğunluğu</option>
                  <option value="agc">Derin Katman Dengesi (AGC)</option>
                  <option value="vectors">3D Vektör & Akış Ağı</option>
                  <option value="all">Tüm Katmanlar Açık</option>
                </select>
              </div>

              {/* Layer Rows: Checkbox toggles ONLY on checkbox click; clicking row opens Clone / Color / Filter options */}
              <div className="flex-1 overflow-y-auto p-1.5 space-y-1">
                {layerItems.map((item) => {
                  const meta = LAYER_META_MAP[item.type];
                  const Icon = meta.icon;
                  const isMenuOpen = openLayerMenuUid === item.uid;
                  const isPaletteOpen = openPaletteUid === item.uid;
                  const activePaletteDef = VOXLER_PALETTES.find(
                    (p) => p.id === (item.palette ?? colorRamp)
                  );

                  return (
                    <div
                      key={item.uid}
                      className={`rounded border transition-colors ${
                        isMenuOpen
                          ? 'border-cyan-500/60 bg-slate-800/75'
                          : item.enabled
                            ? 'border-transparent bg-slate-800/45 hover:bg-slate-800/70'
                            : 'border-transparent hover:bg-slate-800/35'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 px-1.5 py-1.5">
                        {/* ONLY clicking the checkbox itself toggles enabled */}
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className="flex items-center justify-center p-0.5 shrink-0"
                        >
                          <input
                            type="checkbox"
                            aria-label={`${item.label} görünürlüğü`}
                            checked={item.enabled}
                            onChange={() => toggleItemCheckbox(item.uid)}
                            className="w-3.5 h-3.5 accent-cyan-400 rounded cursor-pointer"
                          />
                        </div>

                        {/* Clicking layer name/row NEVER toggles checkbox — opens Klonla / Renk Değiştir / Filtre menu */}
                        <button
                          type="button"
                          onClick={() => handleLayerRowClick(item.uid)}
                          className="flex-1 min-w-0 flex items-center gap-1.5 text-left cursor-pointer"
                          title="Seçenekleri Aç: Klonla, Renk Değiştir, Mod Seç"
                        >
                          <Icon className={`w-3.5 h-3.5 shrink-0 ${meta.accent}`} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1">
                              <span
                                className={`text-xs font-medium leading-tight truncate ${
                                  item.enabled ? 'text-slate-100' : 'text-slate-400'
                                }`}
                              >
                                {item.label}
                              </span>
                              {item.palette && activePaletteDef && (
                                <span
                                  className="w-3 h-1.5 rounded-sm shrink-0 border border-slate-600"
                                  style={{ background: activePaletteDef.swatchCss }}
                                  title={`Özel Renk: ${activePaletteDef.label}`}
                                />
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500 leading-tight truncate">
                              {item.filterId !== 'Nothing' ? getPublicModeLabel(item.filterId) : meta.desc}
                            </div>
                          </div>
                          {isMenuOpen ? (
                            <ChevronDown className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          )}
                        </button>
                      </div>

                      {/* Layer Options Dropdown / Inline Drawer */}
                      {isMenuOpen && (
                        <div className="px-2 pb-2 pt-1 border-t border-slate-700/70 space-y-1.5 bg-[#07090e]/85 rounded-b">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => handleCloneLayer(item.uid)}
                              className="flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-cyan-500/20 border border-slate-700 hover:border-cyan-500/50 text-[11px] font-medium text-cyan-300 cursor-pointer"
                            >
                              <Copy className="w-3 h-3" />
                              <span>Klonla</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setOpenPaletteUid((p) => (p === item.uid ? null : item.uid))
                              }
                              className={`flex-1 flex items-center justify-center gap-1 px-2 py-1 rounded border text-[11px] font-medium cursor-pointer ${
                                isPaletteOpen
                                  ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                                  : 'bg-slate-800 hover:bg-slate-700 border-slate-700 text-slate-200'
                              }`}
                            >
                              <Palette className="w-3 h-3 text-amber-300" />
                              <span>Renk Değiştir</span>
                            </button>

                            {item.isClone && (
                              <button
                                type="button"
                                onClick={() => handleRemoveClone(item.uid)}
                                title="Klonu Kaldır"
                                className="p-1 rounded bg-rose-950/60 hover:bg-rose-900/80 border border-rose-700/60 text-rose-300 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>

                          {/* Independent Color Palette Selector */}
                          {isPaletteOpen && (
                            <div className="p-1.5 rounded border border-slate-700 bg-[#0b0e17] space-y-1">
                              <div className="flex items-center justify-between text-[10px] text-slate-400">
                                <span>Bağımsız Renk Paleti</span>
                                {item.palette && (
                                  <button
                                    type="button"
                                    onClick={() => handleChangeLayerPalette(item.uid, null)}
                                    className="text-cyan-400 hover:underline cursor-pointer"
                                  >
                                    Genel Palet
                                  </button>
                                )}
                              </div>
                              <div className="grid grid-cols-1 gap-1 max-h-40 overflow-y-auto">
                                {VOXLER_PALETTES.map((pal) => {
                                  const selected = (item.palette ?? colorRamp) === pal.id;
                                  return (
                                    <button
                                      key={pal.id}
                                      type="button"
                                      onClick={() => {
                                        handleChangeLayerPalette(item.uid, pal.id);
                                      }}
                                      className={`flex items-center gap-2 px-1.5 py-1 rounded text-left text-[10px] cursor-pointer ${
                                        selected
                                          ? 'bg-cyan-500/20 border border-cyan-500/60 text-white'
                                          : 'hover:bg-slate-800 text-slate-300 border border-transparent'
                                      }`}
                                    >
                                      <span
                                        className="w-8 h-2.5 rounded-sm shrink-0 border border-slate-600"
                                        style={{ background: pal.swatchCss }}
                                      />
                                      <span className="truncate">{pal.label}</span>
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div className="space-y-0.5">
                            <span className="text-[10px] text-slate-400 block">3B Hacim Filtresi</span>
                            <select
                              aria-label={`${item.label} 3B Hacim Filtresi`}
                              value={
                                (MATH_3D_FILTERS as ReadonlyArray<string>).includes(item.filterId)
                                  ? item.filterId
                                  : 'Nothing'
                              }
                              onChange={(e) => {
                                setActivePreset('custom');
                                handleChangeLayerFilter(item.uid, e.target.value as VolumeFilterId);
                              }}
                              className="w-full rounded border border-slate-700 bg-[#0b0e17] px-1.5 py-1 text-[11px] text-slate-100 focus:border-cyan-500 focus:outline-none cursor-pointer"
                            >
                              <option value="Nothing">Nothing</option>
                              {MATH_3D_FILTERS.map((f) => (
                                <option key={f} value={f}>
                                  {f}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </aside>

        {/* Main 4D Volumetric WebGL Viewport */}
        <div className="relative flex-1 min-w-0 h-full overflow-hidden">
          <div ref={mountRef} className="absolute inset-0 w-full h-full" />

          {hoverTip && showAnomalyOverlays && (
            <div
              className="absolute z-30 w-64 rounded-lg border border-cyan-500/60 bg-[#0b0e17]/95 p-2.5 shadow-xl pointer-events-none"
              style={{
                left: Math.min(
                  Math.max(10, hoverTip.px + 14),
                  (mountRef.current?.clientWidth || 420) - 270
                ),
                top: Math.max(10, hoverTip.py - 84),
              }}
            >
              <div className="flex items-center justify-between gap-2 text-xs font-semibold text-cyan-300">
                <span className="truncate">
                  {hoverTip.anomaly.id} · {hoverTip.anomaly.title}
                </span>
                <span className="font-mono tabular-nums text-amber-300 shrink-0">
                  {hoverTip.anomaly.depthM.toFixed(2)} m
                </span>
              </div>
              <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-400">
                Alan {hoverTip.anomaly.areaM2.toFixed(1)} m² · Band{' '}
                {hoverTip.anomaly.depthMinM.toFixed(1)}–{hoverTip.anomaly.depthMaxM.toFixed(1)} m
              </div>
              <p className="mt-1 text-[11px] leading-snug text-slate-200">
                {hoverTip.anomaly.shortDesc}
              </p>
            </div>
          )}

          {!grid && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[#07090e] text-slate-400 p-6 text-center">
              <p className="text-sm font-medium text-slate-300">4D Volumetrik Görünüm Hazır</p>
              <p className="text-xs text-slate-500 mt-1 max-w-md">
                Analiz başlatıldığında tüm 4D katmanlar burada yeraltı derinliğiyle birlikte görüntülenir; her katmanı klonlayıp bağımsız renk ve görünüm modu uygulayabilirsiniz.
              </p>
            </div>
          )}

          {contextLost && (
            <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#07090e]/95 text-sm text-amber-400">
              WebGL bağlamı yeniden başlatılıyor...
            </div>
          )}

          {grid && baseVolume && (
            <>
              {/* Top-left 2B Katman Önizleme (mirrors active 4D grid, layer palette, filter & anomaly) */}
              {(() => {
                const openItem = openLayerMenuUid
                  ? layerItems.find((it) => it.uid === openLayerMenuUid)
                  : null;
                const primaryVisual =
                  openItem ??
                  layerItems.find(
                    (it) =>
                      it.enabled &&
                      (it.type === 'OrthoImage' ||
                        it.type === 'HeightField' ||
                        it.type === 'VolRender' ||
                        it.type === 'Isosurface' ||
                        it.type === 'ObliqueImage')
                  ) ??
                  layerItems.find((it) => it.enabled);
                const insetPalette: VoxlerPaletteId = primaryVisual?.palette ?? colorRamp;
                const insetFilter =
                  primaryVisual?.filterId && primaryVisual.filterId !== 'Nothing'
                    ? primaryVisual.filterId
                    : masterFilter !== 'Nothing'
                      ? masterFilter
                      : undefined;
                return (
                  <div className="hidden sm:block absolute top-3 left-3 z-10">
                    <Layer2DInsetCard
                      grid={grid}
                      anomalies={anomalies}
                      selectedAnomalyId={selectedAnomalyId}
                      highlightAnomalyId={activeTourStep?.anomalyId ?? null}
                      showAnomalyOverlays={showAnomalyOverlays || Boolean(activeTourStep?.anomalyId)}
                      onSelectAnomaly={onSelectAnomaly}
                      paletteId={insetPalette}
                      showContours={showContours}
                      filterLabel={insetFilter}
                    />
                  </div>
                );
              })()}

              <div className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-10 max-w-[calc(100%-20px)] sm:max-w-[calc(100%-200px)] flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => setIsSweeping4D((s) => !s)}
                  className={`flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border text-[11px] sm:text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shadow-lg ${
                    isSweeping4D
                      ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                      : 'bg-[#0b0e17] border-slate-800 hover:border-slate-700 text-slate-200'
                  }`}
                >
                  {isSweeping4D ? <Pause className="w-3.5 h-3.5 text-cyan-300" /> : <Play className="w-3.5 h-3.5 text-cyan-400" />}
                  <span>4D Derinlik ({currentDepthM.toFixed(1)} m)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setControlsOpen((o) => !o)}
                  className="px-2 sm:px-2.5 py-1.5 rounded-lg bg-[#0b0e17] border border-slate-800 hover:border-slate-700 text-[11px] sm:text-xs text-slate-300 cursor-pointer shadow-lg"
                >
                  {controlsOpen ? 'Dilimleri Gizle' : 'Dilim Ayarları'}
                </button>

                <button
                  type="button"
                  onClick={() => handleDownload4DCsv()}
                  title="4D hacim verisini CSV olarak indir"
                  className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#0b0e17] border border-emerald-500/50 hover:border-emerald-400 text-[11px] sm:text-xs font-semibold text-emerald-300 transition-colors cursor-pointer whitespace-nowrap shadow-lg"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-400" />
                  <span>CSV İndir</span>
                </button>

                <button
                  type="button"
                  onClick={handleResetCamera}
                  className="flex items-center gap-1 sm:gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#0b0e17] border border-slate-800 hover:border-slate-700 text-[11px] sm:text-xs font-medium text-slate-200 transition-colors cursor-pointer whitespace-nowrap shadow-lg"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-cyan-400" />
                  Sıfırla
                </button>
              </div>

              {controlsOpen && (
                <div className="absolute bottom-2.5 left-2.5 right-2.5 sm:bottom-3 sm:left-3 sm:right-3 z-10 max-h-[38%] overflow-y-auto rounded-lg bg-[#0b0e17]/95 border border-slate-800 px-2.5 sm:px-3 py-2 shadow-xl">
                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-x-4 gap-y-1.5 text-[11px]">
                    <label className="flex flex-col gap-0.5 text-slate-300">
                      <span className="flex justify-between font-mono">
                        <span>Ortho Z (Derinlik)</span>
                        <span className="text-cyan-300">{currentDepthM.toFixed(1)} m</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={orthoZ}
                        onChange={(e) => {
                          setIsSweeping4D(false);
                          setOrthoZ(parseFloat(e.target.value));
                        }}
                        className="accent-cyan-400 cursor-pointer"
                      />
                    </label>

                    <label className="flex flex-col gap-0.5 text-slate-300">
                      <span className="flex justify-between font-mono">
                        <span>Ortho X</span>
                        <span className="text-rose-300">{(orthoX * 100).toFixed(0)}%</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={orthoX}
                        onChange={(e) => setOrthoX(parseFloat(e.target.value))}
                        className="accent-rose-400 cursor-pointer"
                      />
                    </label>

                    <label className="flex flex-col gap-0.5 text-slate-300">
                      <span className="flex justify-between font-mono">
                        <span>Ortho Y</span>
                        <span className="text-emerald-300">{(orthoY * 100).toFixed(0)}%</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={orthoY}
                        onChange={(e) => setOrthoY(parseFloat(e.target.value))}
                        className="accent-emerald-400 cursor-pointer"
                      />
                    </label>

                    <label className="flex flex-col gap-0.5 text-slate-300">
                      <span className="flex justify-between font-mono">
                        <span>Oblique Açı</span>
                        <span className="text-violet-300">{obliqueAngle}°</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={180}
                        step={3}
                        value={obliqueAngle}
                        onChange={(e) => setObliqueAngle(parseFloat(e.target.value))}
                        className="accent-violet-400 cursor-pointer"
                      />
                    </label>

                    <label className="flex flex-col gap-0.5 text-slate-300">
                      <span className="flex justify-between font-mono">
                        <span>Isosurface Eşik</span>
                        <span className="text-lime-300">{(isoThreshold * 100).toFixed(0)}%</span>
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={isoThreshold}
                        onChange={(e) => setIsoThreshold(parseFloat(e.target.value))}
                        className="accent-lime-400 cursor-pointer"
                      />
                    </label>

                    <label className="flex flex-col gap-0.5 text-slate-300">
                      <span className="flex justify-between font-mono">
                        <span>VolRender Yoğunluk</span>
                        <span className="text-cyan-300">{(volOpacity * 100).toFixed(0)}%</span>
                      </span>
                      <input
                        type="range"
                        min={0.1}
                        max={1}
                        step={0.05}
                        value={volOpacity}
                        onChange={(e) => setVolOpacity(parseFloat(e.target.value))}
                        className="accent-cyan-400 cursor-pointer"
                      />
                    </label>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    );
  }
);
Voxler4DVisualizer.displayName = 'Voxler4DVisualizer';
