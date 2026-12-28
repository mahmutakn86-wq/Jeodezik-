import React, { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import {
  Camera,
  Eye,
  EyeOff,
  FolderOpen,
  Layers,
  LocateFixed,
  MapPinPlus,
  Minus,
  Pin,
  Plus,
  Ruler,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  AiTourStep,
  ColorRampId,
  DetectedAnomaly,
  MapLayerPiece,
  MarkerSubsurfaceAssessment,
  ProcessedGrid,
} from '../types/geo';
import { renderGeoOverlayCanvas } from '../engine/surferPipeline';
import { hitTestAnomalyAtNormalized } from '../engine/anomalyAnalyzer';

interface MapVisualizerProps {
  centerLat: number;
  centerLon: number;
  areaM2: number;
  grid: ProcessedGrid | null;
  layerPieces?: MapLayerPiece[];
  activePieceIdx?: number;
  onSelectPiece?: (index: number) => void;
  onClearAllLayers?: () => void;
  anomalies?: DetectedAnomaly[];
  selectedAnomalyId?: string | null;
  showAnomalyOverlays?: boolean;
  onSelectAnomaly?: (anomaly: DetectedAnomaly) => void;
  colorRamp: ColorRampId;
  showContours: boolean;
  removeAxes: boolean;
  overlayOpacity: number;
  onOpacityChange: (val: number) => void;
  layerVisible?: boolean;
  onLayerVisibleChange?: (visible: boolean) => void;
  onPickCoordinate?: (lat: number, lon: number) => void;
  onQuickExportPng?: () => void;
  onQuickOpenFile?: () => void;
  focusNonce?: number;
  activeTourStep?: AiTourStep | null;
  customMarkers?: MarkerSubsurfaceAssessment[];
  selectedCustomMarkerId?: string | null;
  markerFocusNonce?: number;
  onAddCustomMarker?: (lat: number, lon: number) => void;
  onMoveCustomMarker?: (id: string, lat: number, lon: number) => void;
  onSelectCustomMarker?: (id: string | null) => void;
}

const GRID_UID_MAP = new WeakMap<ProcessedGrid, number>();
let nextGridUid = 1;
function getGridUid(grid: ProcessedGrid): number {
  let id = GRID_UID_MAP.get(grid);
  if (id === undefined) {
    id = nextGridUid++;
    GRID_UID_MAP.set(grid, id);
  }
  return id;
}

type BaseLayerId = 'google_sat' | 'google_hybrid' | 'satellite' | 'topo' | 'street';

const BASE_LAYER_OPTIONS: Array<{
  id: BaseLayerId;
  label: string;
  url: string;
  attribution: string;
  maxNativeZoom: number;
  maxZoom: number;
}> = [
  {
    id: 'google_sat',
    label: 'Uydu Görünümü (HD)',
    url: 'https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
    attribution: '',
    maxNativeZoom: 21,
    maxZoom: 22,
  },
  {
    id: 'google_hybrid',
    label: 'Hibrit Uydu (HD)',
    url: 'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    attribution: '',
    maxNativeZoom: 21,
    maxZoom: 22,
  },
  {
    id: 'satellite',
    label: 'Alternatif Uydu',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '',
    maxNativeZoom: 19,
    maxZoom: 22,
  },
  {
    id: 'topo',
    label: 'Topoğrafya',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '',
    maxNativeZoom: 17,
    maxZoom: 22,
  },
  {
    id: 'street',
    label: 'Sokak Haritası',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '',
    maxNativeZoom: 19,
    maxZoom: 22,
  },
];

function haversineDistanceM(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function computeBearingDeg(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = Math.PI / 180;
  const phi1 = lat1 * toRad;
  const phi2 = lat2 * toRad;
  const dLam = (lon2 - lon1) * toRad;
  const y = Math.sin(dLam) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLam);
  const deg = (Math.atan2(y, x) * 180) / Math.PI;
  return (deg + 360) % 360;
}

function formatDistanceShort(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toFixed(3)} km`;
  if (meters >= 100) return `${meters.toFixed(1)} m`;
  return `${meters.toFixed(2)} m`;
}

function getYellowPushpinSvg(inlineDropShadow = true): string {
  const styleAttr = inlineDropShadow
    ? ' style="filter: drop-shadow(0 3px 5px rgba(0,0,0,0.65)); cursor: grab;"'
    : '';
  return `<svg width="32" height="38" viewBox="0 0 32 38" fill="none" xmlns="http://www.w3.org/2000/svg"${styleAttr}>
    <path d="M16 21L16 36" stroke="#e2e8f0" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M16 32L16 36.5" stroke="#0f172a" stroke-width="1.2" stroke-linecap="round"/>
    <ellipse cx="16" cy="21" rx="8.5" ry="3.2" fill="#ca8a04" stroke="#1e293b" stroke-width="1.2"/>
    <path d="M10.5 10.5H21.5L23.5 20C21.2 21.3 18.8 21.8 16 21.8C13.2 21.8 10.8 21.3 8.5 20L10.5 10.5Z" fill="#eab308" stroke="#1e293b" stroke-width="1.2" stroke-linejoin="round"/>
    <ellipse cx="16" cy="8.5" rx="7.5" ry="4.5" fill="#fde047" stroke="#1e293b" stroke-width="1.2"/>
    <ellipse cx="14" cy="7.3" rx="2.6" ry="1.2" fill="#fef9c3" opacity="0.9"/>
  </svg>`;
}

function createYellowPushpinIcon(): L.DivIcon {
  return L.divIcon({
    className: 'galilo-yellow-pushpin',
    iconSize: [32, 38],
    iconAnchor: [16, 36],
    tooltipAnchor: [0, -34],
    html: getYellowPushpinSvg(true),
  });
}

function getNumberedPushpinSvg(
  num: number,
  isSelected: boolean,
  hasDetectedAnomaly: boolean,
  inlineDropShadow = true
): string {
  const headFill = isSelected ? '#f59e0b' : hasDetectedAnomaly ? '#0ea5e9' : '#06b6d4';
  const ringStroke = isSelected ? '#fef08a' : '#e0f2fe';
  const textFill = isSelected ? '#07090e' : '#ffffff';
  const fontSize = num >= 100 ? 10 : num >= 10 ? 11.5 : 13;
  const labelY = num >= 100 ? 16.5 : 17.2;
  const styleAttr = inlineDropShadow
    ? ' style="filter: drop-shadow(0 3px 6px rgba(0,0,0,0.72)); cursor: grab;"'
    : '';

  return `<svg width="34" height="44" viewBox="0 0 34 44" fill="none" xmlns="http://www.w3.org/2000/svg"${styleAttr}>
    <path d="M17 25.5L17 42.5" stroke="#e2e8f0" stroke-width="2.6" stroke-linecap="round"/>
    <path d="M17 36.5L17 43" stroke="#07090e" stroke-width="1.3" stroke-linecap="round"/>
    <ellipse cx="17" cy="25.5" rx="6.5" ry="2.4" fill="#0f172a" stroke="${ringStroke}" stroke-width="1"/>
    <circle cx="17" cy="13" r="11.5" fill="${headFill}" stroke="#07090e" stroke-width="1.6"/>
    <circle cx="17" cy="13" r="9.8" fill="none" stroke="${ringStroke}" stroke-width="1" stroke-opacity="0.75"/>
    <text x="17" y="${labelY}" text-anchor="middle" fill="${textFill}" font-family="monospace" font-size="${fontSize}" font-weight="800">${num}</text>
  </svg>`;
}

function createNumberedPushpinIcon(
  num: number,
  isSelected: boolean,
  hasDetectedAnomaly: boolean
): L.DivIcon {
  return L.divIcon({
    className: 'galilo-numbered-pushpin',
    iconSize: [34, 44],
    iconAnchor: [17, 42],
    tooltipAnchor: [0, -40],
    html: getNumberedPushpinSvg(num, isSelected, hasDetectedAnomaly, true),
  });
}

function loadSvgAsImage(svg: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

interface MezuraSegment {
  id: number;
  start: { lat: number; lon: number };
  end: { lat: number; lon: number };
  distanceM: number;
  bearingDeg: number;
}

export const MapVisualizer: React.FC<MapVisualizerProps> = ({
  centerLat,
  centerLon,
  areaM2,
  grid,
  layerPieces = [],
  activePieceIdx = 0,
  onSelectPiece,
  onClearAllLayers,
  anomalies = [],
  selectedAnomalyId = null,
  showAnomalyOverlays = false,
  onSelectAnomaly,
  colorRamp,
  showContours,
  removeAxes,
  overlayOpacity,
  onOpacityChange,
  layerVisible: controlledLayerVisible,
  onLayerVisibleChange,
  onPickCoordinate,
  onQuickExportPng,
  onQuickOpenFile,
  focusNonce = 0,
  activeTourStep = null,
  customMarkers = [],
  selectedCustomMarkerId = null,
  markerFocusNonce = 0,
  onAddCustomMarker,
  onMoveCustomMarker,
  onSelectCustomMarker,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayLayerRef = useRef<L.ImageOverlay | null>(null);
  const previousOverlayGroupRef = useRef<L.LayerGroup | null>(null);
  const previousRenderCacheRef = useRef<
    Map<string, { dataUrl: string; bounds: L.LatLngBounds; isAnomaly: boolean }>
  >(new Map());
  const boundsRectRef = useRef<L.Rectangle | null>(null);
  const nextPreviewRectRef = useRef<L.Rectangle | null>(null);
  const axesLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const anomalyLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const tourLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const measureLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const customMarkersLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const centerMarkerRef = useRef<L.Marker | null>(null);
  const isDraggingPinRef = useRef(false);
  const isDraggingCustomMarkerRef = useRef(false);
  const fittedPieceIdsRef = useRef<Set<string>>(new Set());
  const lastPreviewAreaRef = useRef<number | null>(null);
  const lastFocusNonceRef = useRef<number>(focusNonce);
  const lastMarkerFocusNonceRef = useRef<number>(markerFocusNonce);
  const measureIdCounterRef = useRef(1);

  const [baseLayer, setBaseLayer] = useState<BaseLayerId>('google_sat');
  const [localLayerVisible, setLocalLayerVisible] = useState<boolean>(true);
  const layerVisible =
    controlledLayerVisible !== undefined ? controlledLayerVisible : localLayerVisible;
  const setLayerVisible = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === 'function' ? next(layerVisible) : next;
    if (onLayerVisibleChange) {
      onLayerVisibleChange(resolved);
    } else {
      setLocalLayerVisible(resolved);
    }
  };
  const [isCapturingPng, setIsCapturingPng] = useState<boolean>(false);
  const [markerModeActive, setMarkerModeActive] = useState<boolean>(false);
  const [measureActive, setMeasureActive] = useState<boolean>(false);
  const [activeMeasureStart, setActiveMeasureStart] = useState<{ lat: number; lon: number } | null>(null);
  const [completedMeasures, setCompletedMeasures] = useState<MezuraSegment[]>([]);
  const [measureCursor, setMeasureCursor] = useState<{ lat: number; lon: number } | null>(null);
  const [navPercent, setNavPercent] = useState<number>(() => {
    try {
      const saved = window.localStorage.getItem('akinci_nav_percent_v1');
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 100) return parsed;
      }
    } catch {
      // ignore storage errors
    }
    return 75;
  });
  const [navPercentInput, setNavPercentInput] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem('akinci_nav_percent_v1');
      if (saved) {
        const parsed = parseInt(saved, 10);
        if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 100) return String(parsed);
      }
    } catch {
      // ignore storage errors
    }
    return '75';
  });
  const [navToast, setNavToast] = useState<string | null>(null);
  const navToastTimerRef = useRef<number | null>(null);
  const [hoveredAnomaly, setHoveredAnomaly] = useState<{
    anomaly: DetectedAnomaly;
    px: number;
    py: number;
  } | null>(null);

  const onPickRef = useRef(onPickCoordinate);
  onPickRef.current = onPickCoordinate;

  const onSelectAnomalyRef = useRef(onSelectAnomaly);
  onSelectAnomalyRef.current = onSelectAnomaly;

  const gridRef = useRef(grid);
  gridRef.current = grid;

  const anomaliesRef = useRef(anomalies);
  anomaliesRef.current = anomalies;

  const showAnomalyOverlaysRef = useRef(showAnomalyOverlays);
  showAnomalyOverlaysRef.current = showAnomalyOverlays;

  useEffect(() => {
    if (!showAnomalyOverlays) {
      setHoveredAnomaly(null);
    }
  }, [showAnomalyOverlays]);

  const measureActiveRef = useRef(measureActive);
  measureActiveRef.current = measureActive;

  const markerModeActiveRef = useRef(markerModeActive);
  markerModeActiveRef.current = markerModeActive;

  const onAddCustomMarkerRef = useRef(onAddCustomMarker);
  onAddCustomMarkerRef.current = onAddCustomMarker;

  const onMoveCustomMarkerRef = useRef(onMoveCustomMarker);
  onMoveCustomMarkerRef.current = onMoveCustomMarker;

  const onSelectCustomMarkerRef = useRef(onSelectCustomMarker);
  onSelectCustomMarkerRef.current = onSelectCustomMarker;

  const activeMeasureStartRef = useRef(activeMeasureStart);
  activeMeasureStartRef.current = activeMeasureStart;

  // Initialize Leaflet map once (zoomControl false because we render unified top-left tool strip)
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [centerLat, centerLon],
      zoom: 17,
      maxZoom: 22,
      zoomControl: false,
      attributionControl: false,
      preferCanvas: true,
    });

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      if (measureActiveRef.current) {
        setMeasureCursor({ lat: e.latlng.lat, lon: e.latlng.lng });
        setHoveredAnomaly(null);
        return;
      }
      if (markerModeActiveRef.current || !showAnomalyOverlaysRef.current) {
        setHoveredAnomaly(null);
        return;
      }

      const g = gridRef.current;
      let hit: DetectedAnomaly | null = null;
      if (g && g.bounds.isGeographic) {
        const { minX, maxX, minY, maxY } = g.bounds;
        if (e.latlng.lng >= minX && e.latlng.lng <= maxX && e.latlng.lat >= minY && e.latlng.lat <= maxY) {
          const u = (e.latlng.lng - minX) / Math.max(1e-9, maxX - minX);
          const v = (e.latlng.lat - minY) / Math.max(1e-9, maxY - minY);
          hit = hitTestAnomalyAtNormalized(anomaliesRef.current, u, v);
        }
      }
      if (hit) {
        setHoveredAnomaly({
          anomaly: hit,
          px: e.containerPoint.x,
          py: e.containerPoint.y,
        });
      } else {
        setHoveredAnomaly(null);
      }
    });

    map.on('mouseout', () => {
      setHoveredAnomaly(null);
      setMeasureCursor(null);
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (markerModeActiveRef.current) {
        onAddCustomMarkerRef.current?.(e.latlng.lat, e.latlng.lng);
        return;
      }
      if (measureActiveRef.current) {
        const clicked = { lat: e.latlng.lat, lon: e.latlng.lng };
        const startPt = activeMeasureStartRef.current;
        if (!startPt) {
          // 1st click: start a new 2-point measurement
          setActiveMeasureStart(clicked);
        } else {
          // 2nd click: cut & complete this measurement, then ready for a brand-new 3rd-click measurement elsewhere
          const distanceM = haversineDistanceM(startPt.lat, startPt.lon, clicked.lat, clicked.lon);
          const bearingDeg = computeBearingDeg(startPt.lat, startPt.lon, clicked.lat, clicked.lon);
          const segId = measureIdCounterRef.current++;
          setCompletedMeasures((prev) => [
            ...prev,
            {
              id: segId,
              start: startPt,
              end: clicked,
              distanceM,
              bearingDeg,
            },
          ]);
          setActiveMeasureStart(null);
        }
        return;
      }
      if (onPickRef.current && e.originalEvent.shiftKey) {
        onPickRef.current(e.latlng.lat, e.latlng.lng);
        return;
      }
      const g = gridRef.current;
      if (showAnomalyOverlaysRef.current && g && g.bounds.isGeographic && onSelectAnomalyRef.current) {
        const { minX, maxX, minY, maxY } = g.bounds;
        if (e.latlng.lng >= minX && e.latlng.lng <= maxX && e.latlng.lat >= minY && e.latlng.lat <= maxY) {
          const u = (e.latlng.lng - minX) / Math.max(1e-9, maxX - minX);
          const v = (e.latlng.lat - minY) / Math.max(1e-9, maxY - minY);
          const hit = hitTestAnomalyAtNormalized(anomaliesRef.current, u, v);
          if (hit) onSelectAnomalyRef.current(hit);
        }
      }
    });

    mapRef.current = map;

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize();
      window.requestAnimationFrame(() => map.invalidateSize());
    });
    resizeObserver.observe(containerRef.current);
    if (wrapRef.current) {
      resizeObserver.observe(wrapRef.current);
    }

    const t1 = window.setTimeout(() => map.invalidateSize(), 60);
    const t2 = window.setTimeout(() => map.invalidateSize(), 260);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      centerMarkerRef.current = null;
      overlayLayerRef.current = null;
      boundsRectRef.current = null;
      axesLayerGroupRef.current = null;
      anomalyLayerGroupRef.current = null;
      tourLayerGroupRef.current = null;
      measureLayerGroupRef.current = null;
      customMarkersLayerGroupRef.current = null;
      tileLayerRef.current = null;
    };
  }, []);

  // Cursor & doubleClickZoom toggle while Mezura or Marker Placement Mode is active
  useEffect(() => {
    const map = mapRef.current;
    const cont = containerRef.current;
    if (!map || !cont) return;
    if (measureActive || markerModeActive) {
      cont.style.cursor = 'crosshair';
      map.doubleClickZoom.disable();
    } else {
      cont.style.cursor = '';
      map.doubleClickZoom.enable();
    }
    if (!measureActive) {
      setMeasureCursor(null);
      setActiveMeasureStart(null);
    }
  }, [measureActive, markerModeActive]);

  useEffect(() => {
    if (!measureActive && !markerModeActive) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (measureActive) {
          if (activeMeasureStartRef.current) {
            setActiveMeasureStart(null);
          } else {
            setMeasureActive(false);
            setMeasureCursor(null);
          }
        }
        if (markerModeActive) {
          setMarkerModeActive(false);
        }
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [measureActive, markerModeActive]);

  // Switch tile layer
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }

    const cfg = BASE_LAYER_OPTIONS.find((l) => l.id === baseLayer) || BASE_LAYER_OPTIONS[0];
    const layer = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxNativeZoom: cfg.maxNativeZoom,
      maxZoom: cfg.maxZoom,
    });
    layer.addTo(map);
    tileLayerRef.current = layer;

    if (overlayLayerRef.current) {
      overlayLayerRef.current.bringToFront();
    }
    if (boundsRectRef.current) {
      boundsRectRef.current.bringToFront();
    }
  }, [baseLayer]);

  // Update draggable Yellow Pushpin marker & survey preview box
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (!centerMarkerRef.current) {
      const marker = L.marker([centerLat, centerLon], {
        icon: createYellowPushpinIcon(),
        draggable: true,
        autoPan: true,
        zIndexOffset: 1000,
      }).addTo(map);

      marker.on('dragstart', () => {
        isDraggingPinRef.current = true;
      });
      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        if (onPickRef.current) {
          onPickRef.current(pos.lat, pos.lng);
        }
        window.setTimeout(() => {
          isDraggingPinRef.current = false;
        }, 50);
      });
      marker.bindTooltip(`Merkez: ${centerLat.toFixed(6)}, ${centerLon.toFixed(6)}`, {
        direction: 'top',
      });
      centerMarkerRef.current = marker;
    } else {
      centerMarkerRef.current.setLatLng([centerLat, centerLon]);
      centerMarkerRef.current.setTooltipContent(`Merkez: ${centerLat.toFixed(6)}, ${centerLon.toFixed(6)}`);
    }

    const focusRequested = focusNonce !== lastFocusNonceRef.current;
    if (focusRequested) {
      lastFocusNonceRef.current = focusNonce;
    }

    const halfM = Math.sqrt(Math.max(100, areaM2)) / 2;
    const dLat = halfM / 111320;
    const dLon = halfM / (111320 * Math.max(0.01, Math.cos((centerLat * Math.PI) / 180)));
    const previewBounds: L.LatLngBoundsExpression = [
      [centerLat - dLat, centerLon - dLon],
      [centerLat + dLat, centerLon + dLon],
    ];

    if (!grid) {
      if (nextPreviewRectRef.current) {
        map.removeLayer(nextPreviewRectRef.current);
        nextPreviewRectRef.current = null;
      }

      if (boundsRectRef.current) {
        map.removeLayer(boundsRectRef.current);
      }
      boundsRectRef.current = L.rectangle(previewBounds, {
        color: '#06b6d4',
        weight: 1.5,
        dashArray: '5, 5',
        fillOpacity: 0.06,
      }).addTo(map);

      const areaChanged = lastPreviewAreaRef.current !== areaM2;
      if (!isDraggingPinRef.current && (areaChanged || focusRequested || lastPreviewAreaRef.current === null)) {
        map.fitBounds(previewBounds, { padding: [48, 48], maxZoom: 20 });
      }
      lastPreviewAreaRef.current = areaM2;
    } else {
      const gridCenterLat = (grid.bounds.minY + grid.bounds.maxY) / 2;
      const gridCenterLon = (grid.bounds.minX + grid.bounds.maxX) / 2;
      const shiftedFromCurrentGrid =
        grid.bounds.isGeographic &&
        (Math.abs(centerLat - gridCenterLat) > 0.000005 ||
          Math.abs(centerLon - gridCenterLon) > 0.000005);

      if (shiftedFromCurrentGrid) {
        if (nextPreviewRectRef.current) {
          nextPreviewRectRef.current.setBounds(previewBounds);
          nextPreviewRectRef.current.bringToFront();
        } else {
          nextPreviewRectRef.current = L.rectangle(previewBounds, {
            color: '#facc15',
            weight: 1.8,
            dashArray: '6, 5',
            fillOpacity: 0.05,
            interactive: false,
          }).addTo(map);
        }
      } else if (nextPreviewRectRef.current) {
        map.removeLayer(nextPreviewRectRef.current);
        nextPreviewRectRef.current = null;
      }

      lastPreviewAreaRef.current = areaM2;

      if (focusRequested && !isDraggingPinRef.current) {
        map.setView([centerLat, centerLon], Math.max(map.getZoom(), 18));
      }
    }
  }, [centerLat, centerLon, areaM2, grid, focusNonce]);

  // Drape georeferenced 2D Color Relief overlays (previous wide-survey tiles + active grid), optional map coordinate axes, & subsurface anomaly rings
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (axesLayerGroupRef.current) {
      map.removeLayer(axesLayerGroupRef.current);
      axesLayerGroupRef.current = null;
    }

    if (previousOverlayGroupRef.current) {
      map.removeLayer(previousOverlayGroupRef.current);
      previousOverlayGroupRef.current = null;
    }

    const activePiece = layerPieces[activePieceIdx] ?? null;
    const otherGeoPieces = layerPieces.filter(
      (piece, idx) => idx !== activePieceIdx && piece.grid.bounds.isGeographic
    );

    if (otherGeoPieces.length > 0) {
      const prevGrp = L.layerGroup().addTo(map);
      const cache = previousRenderCacheRef.current;

      for (const piece of otherGeoPieces) {
        if (!piece.visible) continue;
        const prevGrid = piece.grid;
        const { minX: pMinX, maxX: pMaxX, minY: pMinY, maxY: pMaxY, unit: pUnit } = prevGrid.bounds;
        const pIsAnomaly = pUnit === 'Δm';
        const opacityKey = pIsAnomaly ? piece.opacity.toFixed(2) : '1';
        const cacheKey = `${getGridUid(prevGrid)}_${piece.colorRamp}_${showContours ? 1 : 0}_${opacityKey}`;
        let cached = cache.get(cacheKey);

        if (!cached) {
          const pPadX = pMaxX - pMinX < 1e-5 ? 1e-5 : 0;
          const pPadY = pMaxY - pMinY < 1e-5 ? 1e-5 : 0;
          const pBounds = L.latLngBounds([pMinY - pPadY, pMinX - pPadX], [pMaxY + pPadY, pMaxX + pPadX]);
          const pMidLatRad = (((pMinY + pMaxY) / 2) * Math.PI) / 180;
          const pSpanXM = Math.max(1e-6, (pMaxX - pMinX) * Math.cos(pMidLatRad));
          const pSpanYM = Math.max(1e-6, pMaxY - pMinY);
          const pAspect = pSpanXM / pSpanYM;
          const pOutW = pAspect >= 1 ? 1200 : Math.max(720, Math.round(1200 * pAspect));
          const pOutH = pAspect >= 1 ? Math.max(720, Math.round(1200 / pAspect)) : 1200;
          const pCanvas = renderGeoOverlayCanvas(
            prevGrid,
            piece.colorRamp,
            showContours,
            pOutW,
            pOutH,
            undefined,
            true,
            pIsAnomaly ? piece.opacity : 1
          );
          cached = {
            dataUrl: pCanvas.toDataURL('image/png'),
            bounds: pBounds,
            isAnomaly: pIsAnomaly,
          };
          if (cache.size >= 90) {
            const oldestKey = cache.keys().next().value;
            if (oldestKey !== undefined) cache.delete(oldestKey);
          }
          cache.set(cacheKey, cached);
        }

        const pLeafletOpacity = cached.isAnomaly ? 1 : piece.opacity;
        L.imageOverlay(cached.dataUrl, cached.bounds, {
          opacity: pLeafletOpacity,
          interactive: false,
        }).addTo(prevGrp);

        L.rectangle(cached.bounds, {
          color: '#38bdf8',
          weight: 1,
          opacity: 0.35,
          dashArray: '4, 4',
          fill: false,
          interactive: false,
        }).addTo(prevGrp);
      }

      previousOverlayGroupRef.current = prevGrp;
    }

    if (!grid || !grid.bounds.isGeographic) {
      if (overlayLayerRef.current) {
        map.removeLayer(overlayLayerRef.current);
        overlayLayerRef.current = null;
      }
      if (anomalyLayerGroupRef.current) {
        map.removeLayer(anomalyLayerGroupRef.current);
        anomalyLayerGroupRef.current = null;
      }
      if (layerPieces.length === 0) {
        fittedPieceIdsRef.current.clear();
        previousRenderCacheRef.current.clear();
      }
      return;
    }

    const { minX, maxX, minY, maxY, unit } = grid.bounds;
    const padX = maxX - minX < 1e-5 ? 1e-5 : 0;
    const padY = maxY - minY < 1e-5 ? 1e-5 : 0;
    const bMinX = minX - padX;
    const bMaxX = maxX + padX;
    const bMinY = minY - padY;
    const bMaxY = maxY + padY;
    const bounds = L.latLngBounds([bMinY, bMinX], [bMaxY, bMaxX]);

    if (boundsRectRef.current) {
      map.removeLayer(boundsRectRef.current);
    }
    boundsRectRef.current = L.rectangle(bounds, {
      color: removeAxes ? 'rgba(6,182,212,0.35)' : '#38bdf8',
      weight: removeAxes ? 1 : 2,
      fill: false,
      interactive: false,
    }).addTo(map);

    if (!removeAxes) {
      const axesGroup = L.layerGroup().addTo(map);
      const spanX = Math.max(1e-7, bMaxX - bMinX);
      const spanY = Math.max(1e-7, bMaxY - bMinY);
      const tickX = spanX * 0.03;
      const tickY = spanY * 0.03;
      const numTicks = 8; // 9 coordinate axes (0..8) along X and Y

      for (let i = 0; i <= numTicks; i++) {
        const f = i / numTicks;
        const lonVal = bMinX + f * spanX;
        const latVal = bMinY + f * spanY;

        if (i > 0 && i < numTicks) {
          L.polyline(
            [
              [bMinY, lonVal],
              [bMaxY, lonVal],
            ],
            { color: '#ffffff', weight: 1, opacity: 0.34, dashArray: '3, 4', interactive: false }
          ).addTo(axesGroup);
          L.polyline(
            [
              [latVal, bMinX],
              [latVal, bMaxX],
            ],
            { color: '#ffffff', weight: 1, opacity: 0.34, dashArray: '3, 4', interactive: false }
          ).addTo(axesGroup);
        }

        // Bottom X (Boylam) tick & label
        L.polyline(
          [
            [bMinY, lonVal],
            [bMinY - tickY, lonVal],
          ],
          { color: '#38bdf8', weight: 1.6, opacity: 0.95, interactive: false }
        ).addTo(axesGroup);

        L.marker([bMinY - tickY * 1.15, lonVal], {
          interactive: false,
          icon: L.divIcon({
            className: 'galilo-map-axis-x',
            iconSize: [0, 0],
            iconAnchor: [0, 0],
            html: `<span style="display:inline-block;transform:translate(-50%,2px);background:rgba(7,9,14,0.88);border:1px solid rgba(56,189,248,0.55);color:#e2e8f0;font-family:'JetBrains Mono',monospace;font-size:9px;line-height:1.1;padding:1px 3px;border-radius:3px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.65);">${lonVal.toFixed(5)}°</span>`,
          }),
        }).addTo(axesGroup);

        // Left Y (Enlem) tick & label
        L.polyline(
          [
            [latVal, bMinX],
            [latVal, bMinX - tickX],
          ],
          { color: '#38bdf8', weight: 1.6, opacity: 0.95, interactive: false }
        ).addTo(axesGroup);

        L.marker([latVal, bMinX - tickX * 1.15], {
          interactive: false,
          icon: L.divIcon({
            className: 'galilo-map-axis-y',
            iconSize: [0, 0],
            iconAnchor: [0, 0],
            html: `<span style="display:inline-block;transform:translate(-100%,-50%);margin-left:-3px;background:rgba(7,9,14,0.88);border:1px solid rgba(56,189,248,0.55);color:#e2e8f0;font-family:'JetBrains Mono',monospace;font-size:9px;line-height:1.1;padding:1px 3px;border-radius:3px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.65);">${latVal.toFixed(5)}°</span>`,
          }),
        }).addTo(axesGroup);
      }

      axesLayerGroupRef.current = axesGroup;
    }

    if (!layerVisible) {
      if (overlayLayerRef.current) {
        map.removeLayer(overlayLayerRef.current);
        overlayLayerRef.current = null;
      }
    } else {
      const isAnomaly = unit === 'Δm';
      const midLatRad = (((minY + maxY) / 2) * Math.PI) / 180;
      const spanXM = Math.max(1e-6, (maxX - minX) * Math.cos(midLatRad));
      const spanYM = Math.max(1e-6, maxY - minY);
      const geoAspect = spanXM / spanYM;
      const outW = geoAspect >= 1 ? 2400 : Math.max(1440, Math.round(2400 * geoAspect));
      const outH = geoAspect >= 1 ? Math.max(1440, Math.round(2400 / geoAspect)) : 2400;
      const canvas = renderGeoOverlayCanvas(
        grid,
        colorRamp,
        showContours,
        outW,
        outH,
        undefined,
        true,
        isAnomaly ? overlayOpacity : 1
      );
      const dataUrl = canvas.toDataURL('image/png');
      const leafletOpacity = isAnomaly ? 1 : overlayOpacity;

      if (overlayLayerRef.current) {
        overlayLayerRef.current.setUrl(dataUrl);
        overlayLayerRef.current.setBounds(bounds);
        overlayLayerRef.current.setOpacity(leafletOpacity);
        overlayLayerRef.current.bringToFront();
      } else {
        overlayLayerRef.current = L.imageOverlay(dataUrl, bounds, {
          opacity: leafletOpacity,
          interactive: false,
        }).addTo(map);
      }
      boundsRectRef.current?.bringToFront();
      nextPreviewRectRef.current?.bringToFront();
    }

    if (anomalyLayerGroupRef.current) {
      map.removeLayer(anomalyLayerGroupRef.current);
      anomalyLayerGroupRef.current = null;
    }

    if (layerVisible && showAnomalyOverlays && anomalies.length > 0) {
      const grp = L.layerGroup().addTo(map);
      for (const a of anomalies) {
        const isSel = a.id === selectedAnomalyId;
        const ringColor = isSel ? '#facc15' : '#22d3ee';
        L.circleMarker([a.y, a.x], {
          radius: isSel ? 7 : 6,
          color: ringColor,
          weight: isSel ? 2.6 : 2.1,
          fillColor: '#07090e',
          fillOpacity: 0.55,
          interactive: false,
        }).addTo(grp);

        L.marker([a.y, a.x], {
          interactive: false,
          zIndexOffset: isSel ? 700 : 500,
          icon: L.divIcon({
            className: 'akinci-anomaly-badge',
            iconSize: [0, 0],
            iconAnchor: [0, 0],
            html: `<div style="transform:translate(-50%,-155%);white-space:nowrap;font:700 10px/1.2 'JetBrains Mono',monospace;color:${isSel ? '#fef08a' : '#e0f2fe'};text-shadow:0 1px 3px rgba(0,0,0,0.98),0 0 6px rgba(0,0,0,0.95);pointer-events:none;">${a.id} ${a.depthM.toFixed(1)}m</div>`,
          }),
        }).addTo(grp);
      }
      anomalyLayerGroupRef.current = grp;
    }

    const activePieceKey = activePiece?.id ?? `grid_${getGridUid(grid)}`;
    if (!fittedPieceIdsRef.current.has(activePieceKey)) {
      fittedPieceIdsRef.current.add(activePieceKey);
      const targetFitZoom = Math.min(21, map.getBoundsZoom(bounds, false, L.point(72, 72)));
      const currentZoom = map.getZoom();
      if (!map.getBounds().intersects(bounds) || currentZoom < targetFitZoom) {
        map.fitBounds(bounds, { padding: [36, 36], maxZoom: 21, animate: true });
      } else if (!map.getBounds().pad(-0.08).contains(bounds.getCenter())) {
        map.panTo(bounds.getCenter(), { animate: true });
      }
    }
  }, [
    grid,
    layerPieces,
    activePieceIdx,
    anomalies,
    selectedAnomalyId,
    showAnomalyOverlays,
    colorRamp,
    showContours,
    removeAxes,
    overlayOpacity,
    layerVisible,
  ]);

  // Draw all independent 2-point Mezura measurements + active 1st-to-cursor preview
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (measureLayerGroupRef.current) {
      map.removeLayer(measureLayerGroupRef.current);
      measureLayerGroupRef.current = null;
    }

    if (completedMeasures.length === 0 && !activeMeasureStart) return;

    const grp = L.layerGroup().addTo(map);

    completedMeasures.forEach((seg, idx) => {
      const num = idx + 1;
      const pts: L.LatLngExpression[] = [
        [seg.start.lat, seg.start.lon],
        [seg.end.lat, seg.end.lon],
      ];

      L.polyline(pts, {
        color: '#07090e',
        weight: 4.5,
        opacity: 0.8,
        interactive: false,
      }).addTo(grp);

      L.polyline(pts, {
        color: '#facc15',
        weight: 2.5,
        opacity: 0.98,
        interactive: false,
      }).addTo(grp);

      L.circleMarker([seg.start.lat, seg.start.lon], {
        radius: 5,
        color: '#07090e',
        weight: 1.5,
        fillColor: '#22d3ee',
        fillOpacity: 1,
        interactive: false,
      }).addTo(grp);

      L.circleMarker([seg.end.lat, seg.end.lon], {
        radius: 5,
        color: '#07090e',
        weight: 1.5,
        fillColor: '#facc15',
        fillOpacity: 1,
        interactive: false,
      }).addTo(grp);

      const midLat = (seg.start.lat + seg.end.lat) / 2;
      const midLon = (seg.start.lon + seg.end.lon) / 2;
      L.marker([midLat, midLon], {
        interactive: false,
        zIndexOffset: 1200 + num,
        icon: L.divIcon({
          className: 'galilo-mezura-seg-badge',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
          html: `<span style="display:inline-block;transform:translate(-50%,-50%);background:rgba(11,14,23,0.93);border:1px solid rgba(250,204,21,0.8);color:#fef08a;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:700;padding:1px 6px;border-radius:4px;white-space:nowrap;box-shadow:0 2px 6px rgba(0,0,0,0.75);">#${num} · ${formatDistanceShort(seg.distanceM)}</span>`,
        }),
      }).addTo(grp);
    });

    if (activeMeasureStart) {
      L.circleMarker([activeMeasureStart.lat, activeMeasureStart.lon], {
        radius: 5.5,
        color: '#07090e',
        weight: 1.5,
        fillColor: '#22d3ee',
        fillOpacity: 1,
        interactive: false,
      }).addTo(grp);

      if (measureActive && measureCursor) {
        const liveDist = haversineDistanceM(
          activeMeasureStart.lat,
          activeMeasureStart.lon,
          measureCursor.lat,
          measureCursor.lon
        );
        L.polyline(
          [
            [activeMeasureStart.lat, activeMeasureStart.lon],
            [measureCursor.lat, measureCursor.lon],
          ],
          {
            color: '#fde047',
            weight: 2,
            dashArray: '5, 5',
            opacity: 0.92,
            interactive: false,
          }
        ).addTo(grp);

        if (liveDist > 0.05) {
          L.marker(
            [
              (activeMeasureStart.lat + measureCursor.lat) / 2,
              (activeMeasureStart.lon + measureCursor.lon) / 2,
            ],
            {
              interactive: false,
              zIndexOffset: 1350,
              icon: L.divIcon({
                className: 'galilo-mezura-live-badge',
                iconSize: [0, 0],
                iconAnchor: [0, 0],
                html: `<span style="display:inline-block;transform:translate(-50%,-50%);background:rgba(11,14,23,0.9);border:1px dashed rgba(253,224,71,0.85);color:#fde047;font-family:'JetBrains Mono',monospace;font-size:10px;font-weight:600;padding:1px 5px;border-radius:4px;white-space:nowrap;">#${completedMeasures.length + 1} · ${formatDistanceShort(liveDist)}</span>`,
              }),
            }
          ).addTo(grp);
        }
      }
    }

    measureLayerGroupRef.current = grp;
  }, [completedMeasures, activeMeasureStart, measureCursor, measureActive]);

  const livePreviewStats = useMemo(() => {
    if (!measureActive || !activeMeasureStart || !measureCursor) return null;
    const distanceM = haversineDistanceM(
      activeMeasureStart.lat,
      activeMeasureStart.lon,
      measureCursor.lat,
      measureCursor.lon
    );
    const bearingDeg = computeBearingDeg(
      activeMeasureStart.lat,
      activeMeasureStart.lon,
      measureCursor.lat,
      measureCursor.lon
    );
    return { distanceM, bearingDeg };
  }, [measureActive, activeMeasureStart, measureCursor]);

  const handleClearAllMeasures = () => {
    setActiveMeasureStart(null);
    setCompletedMeasures([]);
    setMeasureCursor(null);
  };

  // Render draggable numbered pushpins (1, 2, 3...) added via Marker tool
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (customMarkersLayerGroupRef.current) {
      map.removeLayer(customMarkersLayerGroupRef.current);
      customMarkersLayerGroupRef.current = null;
    }

    if (customMarkers.length === 0) return;

    const grp = L.layerGroup().addTo(map);
    customMarkers.forEach((m) => {
      const isSelected = m.markerId === selectedCustomMarkerId;
      const hasAnomaly = Boolean(m.anomalyId);
      const marker = L.marker([m.lat, m.lon], {
        icon: createNumberedPushpinIcon(m.index, isSelected, hasAnomaly),
        draggable: true,
        autoPan: true,
        zIndexOffset: isSelected ? 1750 : 1400 + m.index,
      }).addTo(grp);

      const depthLabel = !m.hasCoverage
        ? 'Analiz Dışı'
        : m.depthM !== null && m.depthM > 0
          ? `${m.depthM.toFixed(2)} m`
          : '0.00 m (Doğal Zemin)';
      const confLabel = m.hasCoverage ? `%${m.confidencePct}` : '%0';
      const esc = (s: string) =>
        s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

      marker.bindTooltip(
        `#${m.index} · ${m.lat.toFixed(6)}, ${m.lon.toFixed(6)} · ${depthLabel} (${confLabel})`,
        { direction: 'top' }
      );

      marker.bindPopup(
        `<div style="min-width:210px;max-width:265px;font-family:system-ui,-apple-system,sans-serif;font-size:12px;line-height:1.4;color:#0f172a;">
          <div style="font-weight:700;margin-bottom:4px;">Raptiye #${m.index} · ${esc(m.anomalyTitle)}</div>
          <div style="font-family:monospace;font-size:11px;color:#334155;margin-bottom:4px;">${m.lat.toFixed(6)}, ${m.lon.toFixed(6)}</div>
          <div><b>Tahmini Derinlik:</b> ${esc(depthLabel)}${m.depthMinM !== null && m.depthMaxM !== null && (m.depthM ?? 0) > 0 ? ` (${m.depthMinM.toFixed(1)}–${m.depthMaxM.toFixed(1)} m)` : ''}</div>
          <div><b>Tahmini Güvenirlik:</b> ${esc(confLabel)}</div>
          <div style="margin-top:4px;font-size:11px;color:#334155;">${esc(m.comment)}</div>
        </div>`,
        { maxWidth: 280 }
      );

      marker.on('click', (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(ev);
        onSelectCustomMarkerRef.current?.(m.markerId);
      });

      marker.on('dragstart', () => {
        isDraggingCustomMarkerRef.current = true;
        onSelectCustomMarkerRef.current?.(m.markerId);
      });

      marker.on('dragend', () => {
        const pos = marker.getLatLng();
        onMoveCustomMarkerRef.current?.(m.markerId, pos.lat, pos.lng);
        window.setTimeout(() => {
          isDraggingCustomMarkerRef.current = false;
        }, 40);
      });
    });

    customMarkersLayerGroupRef.current = grp;
  }, [customMarkers, selectedCustomMarkerId]);

  // Pan smoothly to a numbered marker when clicked from the Left Panel Coordinate List
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (markerFocusNonce === lastMarkerFocusNonceRef.current) return;
    lastMarkerFocusNonceRef.current = markerFocusNonce;
    if (!selectedCustomMarkerId || isDraggingCustomMarkerRef.current) return;
    const found = customMarkers.find((m) => m.markerId === selectedCustomMarkerId);
    if (found) {
      map.setView([found.lat, found.lon], Math.max(map.getZoom(), 18), { animate: true });
    }
  }, [markerFocusNonce, selectedCustomMarkerId, customMarkers]);

  // Pan smoothly to selected anomaly when chosen from Anomali Tablosu (unless guided tour controls camera)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || activeTourStep || !selectedAnomalyId || !grid?.bounds.isGeographic) return;
    const found = anomalies.find((a) => a.id === selectedAnomalyId);
    if (found) {
      map.panTo([found.y, found.x], { animate: true });
    }
  }, [selectedAnomalyId, anomalies, grid, activeTourStep]);

  // Synchronized Guided AI Tour Choreography: Zoom In + Point Arrow at Anomaly / Zoom Out for Overview
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (tourLayerGroupRef.current) {
      map.removeLayer(tourLayerGroupRef.current);
      tourLayerGroupRef.current = null;
    }

    if (!activeTourStep) return;

    const target = activeTourStep.anomalyId
      ? anomalies.find((a) => a.id === activeTourStep.anomalyId)
      : null;

    if (target && (activeTourStep.cameraAction === 'zoom_in' || activeTourStep.cameraAction === 'orbit_inspect')) {
      const grp = L.layerGroup().addTo(map);
      const maxSpanM = Math.max(target.widthM, target.lengthM);
      const radiusM = Math.max(2.6, maxSpanM * 0.62);

      L.circle([target.y, target.x], {
        radius: radiusM * 1.45,
        color: '#38bdf8',
        weight: 2,
        dashArray: '4, 6',
        fillColor: '#38bdf8',
        fillOpacity: 0.08,
      }).addTo(grp);

      L.circle([target.y, target.x], {
        radius: radiusM,
        color: '#facc15',
        weight: 3,
        dashArray: '7, 4',
        fillColor: '#facc15',
        fillOpacity: 0.18,
      }).addTo(grp);

      const pointerIcon = L.divIcon({
        className: 'galilo-ai-pointer',
        iconSize: [164, 82],
        iconAnchor: [82, 82],
        html: `
          <div style="display:flex;flex-direction:column;align-items:center;pointer-events:none;">
            <div style="background:rgba(11,14,23,0.95);border:2px solid #facc15;color:#fef08a;padding:4px 10px;border-radius:6px;font-family:'JetBrains Mono',monospace;font-size:11px;font-weight:700;white-space:nowrap;box-shadow:0 8px 20px rgba(0,0,0,0.75);">
              ${target.id} · ${target.depthM.toFixed(1)} m · ${target.widthM.toFixed(1)}×${target.lengthM.toFixed(1)}m
            </div>
            <svg width="28" height="32" viewBox="0 0 26 30" fill="none" style="margin-top:2px;filter:drop-shadow(0 2px 6px rgba(0,0,0,0.9));">
              <path d="M13 2V24M13 24L5 15M13 24L21 15" stroke="#facc15" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
        `,
      });
      L.marker([target.y, target.x], { icon: pointerIcon, interactive: false, zIndexOffset: 1500 }).addTo(grp);
      tourLayerGroupRef.current = grp;

      const targetZoom = maxSpanM > 14 ? 19 : 20;
      map.flyTo([target.y, target.x], targetZoom, { animate: true, duration: 0.95 });
    } else if (grid && grid.bounds.isGeographic) {
      map.flyToBounds(
        [
          [grid.bounds.minY, grid.bounds.minX],
          [grid.bounds.maxY, grid.bounds.maxX],
        ],
        { padding: [52, 52], maxZoom: 18, animate: true, duration: 0.95 }
      );
    }
  }, [activeTourStep, anomalies, grid]);

  const handleRecenter = (focusTargetPin = false) => {
    const map = mapRef.current;
    if (!map) return;

    if (focusTargetPin && !map.getBounds().contains([centerLat, centerLon])) {
      const viewCenter = map.getCenter();
      if (centerMarkerRef.current) {
        centerMarkerRef.current.setLatLng(viewCenter);
      }
      if (onPickRef.current) {
        onPickRef.current(viewCenter.lat, viewCenter.lng);
      }
      setNavToast('Merkez Raptiye Ekran Ortasına Taşındı');
      if (navToastTimerRef.current !== null) {
        window.clearTimeout(navToastTimerRef.current);
      }
      navToastTimerRef.current = window.setTimeout(() => {
        setNavToast(null);
        navToastTimerRef.current = null;
      }, 2600);
      return;
    }

    if (!focusTargetPin && grid && grid.bounds.isGeographic) {
      const unionBounds = L.latLngBounds(
        [grid.bounds.minY, grid.bounds.minX],
        [grid.bounds.maxY, grid.bounds.maxX]
      );
      for (const piece of layerPieces) {
        if (piece.grid.bounds.isGeographic) {
          unionBounds.extend([piece.grid.bounds.minY, piece.grid.bounds.minX]);
          unionBounds.extend([piece.grid.bounds.maxY, piece.grid.bounds.maxX]);
        }
      }
      map.fitBounds(unionBounds, {
        padding: [44, 44],
        maxZoom: layerPieces.length > 1 ? 20 : 21,
      });
    } else {
      const halfM = Math.sqrt(Math.max(100, areaM2)) / 2;
      const dLat = halfM / 111320;
      const dLon = halfM / (111320 * Math.max(0.01, Math.cos((centerLat * Math.PI) / 180)));
      map.fitBounds(
        [
          [centerLat - dLat, centerLon - dLon],
          [centerLat + dLat, centerLon + dLon],
        ],
        { padding: [48, 48], maxZoom: 20 }
      );
    }
  };

  useEffect(() => {
    return () => {
      if (navToastTimerRef.current !== null) {
        window.clearTimeout(navToastTimerRef.current);
      }
    };
  }, []);

  const commitNavPercent = (raw: string): number => {
    const parsed = parseInt(raw, 10);
    const clamped = Number.isFinite(parsed) ? Math.min(100, Math.max(1, parsed)) : 75;
    setNavPercent(clamped);
    setNavPercentInput(String(clamped));
    try {
      window.localStorage.setItem('akinci_nav_percent_v1', String(clamped));
    } catch {
      // ignore storage errors
    }
    return clamped;
  };

  const handleDirectionalShift = (dir: 'up' | 'down' | 'left' | 'right') => {
    const pctNum = commitNavPercent(navPercentInput || String(navPercent));
    const pct = pctNum / 100;
    const areaSide = Math.sqrt(Math.max(100, areaM2));
    const moveDistance = areaSide * pct;
    const dLat = moveDistance / 111320.0;
    const dLon = moveDistance / (111320.0 * Math.max(0.01, Math.cos((centerLat * Math.PI) / 180.0)));

    let nextLat = centerLat;
    let nextLon = centerLon;
    if (dir === 'up') nextLat += dLat;
    else if (dir === 'down') nextLat -= dLat;
    else if (dir === 'left') nextLon -= dLon;
    else if (dir === 'right') nextLon += dLon;

    if (centerMarkerRef.current) {
      centerMarkerRef.current.setLatLng([nextLat, nextLon]);
    }
    if (mapRef.current) {
      mapRef.current.setView([nextLat, nextLon], mapRef.current.getZoom(), { animate: true });
    }
    if (onPickRef.current) {
      onPickRef.current(nextLat, nextLon);
    }

    const dirLabel: Record<'up' | 'down' | 'left' | 'right', string> = {
      up: '▲ Yukarı',
      down: '▼ Aşağı',
      left: '◀ Sol',
      right: '▶ Sağ',
    };
    setNavToast(`${dirLabel[dir]} — ${moveDistance.toFixed(1)} m (%${pctNum})`);
    if (navToastTimerRef.current !== null) {
      window.clearTimeout(navToastTimerRef.current);
    }
    navToastTimerRef.current = window.setTimeout(() => {
      setNavToast(null);
      navToastTimerRef.current = null;
    }, 2600);
  };

  const handleCaptureMapScreenshot = async () => {
    const map = mapRef.current;
    if (!map || isCapturingPng) return;

    setIsCapturingPng(true);
    try {
      const size = map.getSize();
      const viewW = Math.max(320, size.x);
      const viewH = Math.max(320, size.y);
      const dpr = Math.max(2, Math.min(3, Math.round(1800 / Math.max(480, viewW))));
      const canvasW = viewW * dpr;
      const canvasH = viewH * dpr;

      const outCanvas = document.createElement('canvas');
      outCanvas.width = canvasW;
      outCanvas.height = canvasH;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) return;

      ctx.fillStyle = '#07090e';
      ctx.fillRect(0, 0, canvasW, canvasH);

      // 1. Render visible base map tiles cleanly via same-origin tile proxy
      const cfg = BASE_LAYER_OPTIONS.find((l) => l.id === baseLayer) || BASE_LAYER_OPTIONS[0];
      const mapBounds = map.getBounds();
      const tz = Math.max(0, Math.min(cfg.maxNativeZoom, Math.round(map.getZoom())));

      const lonToTileX = (lon: number, z: number) =>
        Math.floor((((lon + 180) / 360) * (1 << z)));
      const latToTileY = (lat: number, z: number) => {
        const clamped = Math.max(-85.0511, Math.min(85.0511, lat));
        const rad = (clamped * Math.PI) / 180;
        return Math.floor(
          ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * (1 << z)
        );
      };
      const tileXToLon = (tx: number, z: number) => (tx / (1 << z)) * 360 - 180;
      const tileYToLat = (ty: number, z: number) => {
        const n = Math.PI - (2 * Math.PI * ty) / (1 << z);
        return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
      };

      const maxTileCoord = (1 << tz) - 1;
      const xMin = Math.max(0, lonToTileX(mapBounds.getWest(), tz));
      const xMax = Math.min(maxTileCoord, lonToTileX(mapBounds.getEast(), tz));
      const yMin = Math.max(0, latToTileY(mapBounds.getNorth(), tz));
      const yMax = Math.min(maxTileCoord, latToTileY(mapBounds.getSouth(), tz));

      const buildTileUrl = (tx: number, ty: number, z: number) => {
        const sub = ['a', 'b', 'c'][Math.abs(tx + ty) % 3];
        return cfg.url
          .replace('{s}', sub)
          .replace('{x}', String(tx))
          .replace('{y}', String(ty))
          .replace('{z}', String(z));
      };

      const fetchTileImage = async (rawUrl: string): Promise<HTMLImageElement | null> => {
        try {
          const resp = await fetch(`/api/map-tile-proxy?url=${encodeURIComponent(rawUrl)}`);
          if (!resp.ok) return null;
          const blob = await resp.blob();
          const objUrl = URL.createObjectURL(blob);
          return await new Promise<HTMLImageElement | null>((resolve) => {
            const img = new Image();
            img.onload = () => {
              URL.revokeObjectURL(objUrl);
              resolve(img);
            };
            img.onerror = () => {
              URL.revokeObjectURL(objUrl);
              resolve(null);
            };
            img.src = objUrl;
          });
        } catch {
          return null;
        }
      };

      if (xMax - xMin <= 14 && yMax - yMin <= 14) {
        const tileTasks: Array<Promise<{
          tx: number;
          ty: number;
          z: number;
          img: HTMLImageElement | null;
        }>> = [];

        for (let ty = yMin; ty <= yMax; ty++) {
          for (let tx = xMin; tx <= xMax; tx++) {
            tileTasks.push(
              (async () => {
                let usedZ = tz;
                let usedTx = tx;
                let usedTy = ty;
                let img = await fetchTileImage(buildTileUrl(tx, ty, tz));
                if (!img && tz > 17) {
                  usedZ = 17;
                  const scaleDiff = 1 << (tz - 17);
                  usedTx = Math.floor(tx / scaleDiff);
                  usedTy = Math.floor(ty / scaleDiff);
                  img = await fetchTileImage(buildTileUrl(usedTx, usedTy, usedZ));
                }
                return { tx: usedTx, ty: usedTy, z: usedZ, img };
              })()
            );
          }
        }

        const loadedTiles = await Promise.all(tileTasks);
        const drawnFallbackKeys = new Set<string>();
        for (const t of loadedTiles) {
          if (!t.img) continue;
          const key = `${t.z}_${t.tx}_${t.ty}`;
          if (drawnFallbackKeys.has(key)) continue;
          drawnFallbackKeys.add(key);

          const nw = map.latLngToContainerPoint([tileYToLat(t.ty, t.z), tileXToLon(t.tx, t.z)]);
          const se = map.latLngToContainerPoint([
            tileYToLat(t.ty + 1, t.z),
            tileXToLon(t.tx + 1, t.z),
          ]);
          const drawX = nw.x * dpr;
          const drawY = nw.y * dpr;
          const drawW = (se.x - nw.x) * dpr + 0.8;
          const drawH = (se.y - nw.y) * dpr + 0.8;
          ctx.drawImage(t.img, drawX, drawY, drawW, drawH);
        }
      }

      // 2. Render all visible geographic analysis layers (other pieces + active grid)
      const drawGridLayerOnCanvas = (
        targetGrid: ProcessedGrid,
        ramp: ColorRampId,
        opacityVal: number,
        isSecondary: boolean
      ) => {
        if (!targetGrid.bounds.isGeographic) return;
        const { minX, maxX, minY, maxY, unit } = targetGrid.bounds;
        const padX = maxX - minX < 1e-5 ? 1e-5 : 0;
        const padY = maxY - minY < 1e-5 ? 1e-5 : 0;
        const bMinX = minX - padX;
        const bMaxX = maxX + padX;
        const bMinY = minY - padY;
        const bMaxY = maxY + padY;

        const nw = map.latLngToContainerPoint([bMaxY, bMinX]);
        const se = map.latLngToContainerPoint([bMinY, bMaxX]);
        const rx = nw.x * dpr;
        const ry = nw.y * dpr;
        const rw = (se.x - nw.x) * dpr;
        const rh = (se.y - nw.y) * dpr;

        const isAnomaly = unit === 'Δm';
        const midLatRad = (((minY + maxY) / 2) * Math.PI) / 180;
        const spanXM = Math.max(1e-6, (maxX - minX) * Math.cos(midLatRad));
        const spanYM = Math.max(1e-6, maxY - minY);
        const aspect = spanXM / spanYM;
        const maxDim = isSecondary ? 1200 : 1800;
        const outW = aspect >= 1 ? maxDim : Math.max(720, Math.round(maxDim * aspect));
        const outH = aspect >= 1 ? Math.max(720, Math.round(maxDim / aspect)) : maxDim;

        const layerCanvas = renderGeoOverlayCanvas(
          targetGrid,
          ramp,
          showContours,
          outW,
          outH,
          undefined,
          true,
          isAnomaly ? opacityVal : 1
        );

        ctx.save();
        ctx.globalAlpha = isAnomaly ? 1 : opacityVal;
        ctx.drawImage(layerCanvas, rx, ry, rw, rh);
        ctx.restore();

        ctx.save();
        if (isSecondary) {
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.38)';
          ctx.lineWidth = Math.max(1, dpr);
          ctx.setLineDash([4 * dpr, 4 * dpr]);
        } else {
          ctx.strokeStyle = removeAxes ? 'rgba(6, 182, 212, 0.45)' : '#38bdf8';
          ctx.lineWidth = (removeAxes ? 1 : 2) * dpr;
        }
        ctx.strokeRect(rx, ry, rw, rh);
        ctx.restore();
      };

      const otherGeoPieces = layerPieces.filter(
        (piece, idx) => idx !== activePieceIdx && piece.grid.bounds.isGeographic && piece.visible
      );
      for (const piece of otherGeoPieces) {
        drawGridLayerOnCanvas(piece.grid, piece.colorRamp, piece.opacity, true);
      }

      if (grid && grid.bounds.isGeographic) {
        if (layerVisible) {
          drawGridLayerOnCanvas(grid, colorRamp, overlayOpacity, false);
        } else {
          const { minX, maxX, minY, maxY } = grid.bounds;
          const nw = map.latLngToContainerPoint([maxY, minX]);
          const se = map.latLngToContainerPoint([minY, maxX]);
          ctx.save();
          ctx.strokeStyle = removeAxes ? 'rgba(6, 182, 212, 0.45)' : '#38bdf8';
          ctx.lineWidth = (removeAxes ? 1 : 2) * dpr;
          ctx.strokeRect(nw.x * dpr, nw.y * dpr, (se.x - nw.x) * dpr, (se.y - nw.y) * dpr);
          ctx.restore();
        }

        // Optional 9-axis coordinate grid lines & labels when removeAxes is false
        if (!removeAxes) {
          const { minX, maxX, minY, maxY } = grid.bounds;
          const padX = maxX - minX < 1e-5 ? 1e-5 : 0;
          const padY = maxY - minY < 1e-5 ? 1e-5 : 0;
          const bMinX = minX - padX;
          const bMaxX = maxX + padX;
          const bMinY = minY - padY;
          const bMaxY = maxY + padY;
          const spanX = Math.max(1e-7, bMaxX - bMinX);
          const spanY = Math.max(1e-7, bMaxY - bMinY);
          const tickX = spanX * 0.03;
          const tickY = spanY * 0.03;
          const numTicks = 8;

          ctx.save();
          ctx.font = `600 ${9 * dpr}px monospace`;
          for (let i = 0; i <= numTicks; i++) {
            const f = i / numTicks;
            const lonVal = bMinX + f * spanX;
            const latVal = bMinY + f * spanY;
            const pXTop = map.latLngToContainerPoint([bMaxY, lonVal]);
            const pXBot = map.latLngToContainerPoint([bMinY, lonVal]);
            const pYLeft = map.latLngToContainerPoint([latVal, bMinX]);
            const pYRight = map.latLngToContainerPoint([latVal, bMaxX]);

            if (i > 0 && i < numTicks) {
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.34)';
              ctx.lineWidth = dpr;
              ctx.setLineDash([3 * dpr, 4 * dpr]);
              ctx.beginPath();
              ctx.moveTo(pXBot.x * dpr, pXBot.y * dpr);
              ctx.lineTo(pXTop.x * dpr, pXTop.y * dpr);
              ctx.stroke();

              ctx.beginPath();
              ctx.moveTo(pYLeft.x * dpr, pYLeft.y * dpr);
              ctx.lineTo(pYRight.x * dpr, pYRight.y * dpr);
              ctx.stroke();
            }

            const pTickX = map.latLngToContainerPoint([bMinY - tickY, lonVal]);
            ctx.setLineDash([]);
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 1.6 * dpr;
            ctx.beginPath();
            ctx.moveTo(pXBot.x * dpr, pXBot.y * dpr);
            ctx.lineTo(pTickX.x * dpr, pTickX.y * dpr);
            ctx.stroke();

            const xLabel = `${lonVal.toFixed(5)}°`;
            const xLblW = ctx.measureText(xLabel).width + 6 * dpr;
            const xLblH = 13 * dpr;
            const xLblX = pTickX.x * dpr - xLblW / 2;
            const xLblY = pTickX.y * dpr + 2 * dpr;
            ctx.fillStyle = 'rgba(7, 9, 14, 0.88)';
            ctx.fillRect(xLblX, xLblY, xLblW, xLblH);
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
            ctx.lineWidth = dpr;
            ctx.strokeRect(xLblX, xLblY, xLblW, xLblH);
            ctx.fillStyle = '#e2e8f0';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(xLabel, pTickX.x * dpr, xLblY + xLblH / 2);

            const pTickY = map.latLngToContainerPoint([latVal, bMinX - tickX]);
            ctx.strokeStyle = '#38bdf8';
            ctx.lineWidth = 1.6 * dpr;
            ctx.beginPath();
            ctx.moveTo(pYLeft.x * dpr, pYLeft.y * dpr);
            ctx.lineTo(pTickY.x * dpr, pTickY.y * dpr);
            ctx.stroke();

            const yLabel = `${latVal.toFixed(5)}°`;
            const yLblW = ctx.measureText(yLabel).width + 6 * dpr;
            const yLblH = 13 * dpr;
            const yLblX = pTickY.x * dpr - yLblW - 3 * dpr;
            const yLblY = pTickY.y * dpr - yLblH / 2;
            ctx.fillStyle = 'rgba(7, 9, 14, 0.88)';
            ctx.fillRect(yLblX, yLblY, yLblW, yLblH);
            ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
            ctx.lineWidth = dpr;
            ctx.strokeRect(yLblX, yLblY, yLblW, yLblH);
            ctx.fillStyle = '#e2e8f0';
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(yLabel, yLblX + yLblW / 2, yLblY + yLblH / 2);
          }
          ctx.restore();
        }

        const gridCenterLat = (grid.bounds.minY + grid.bounds.maxY) / 2;
        const gridCenterLon = (grid.bounds.minX + grid.bounds.maxX) / 2;
        const shiftedFromCurrentGrid =
          Math.abs(centerLat - gridCenterLat) > 0.000005 ||
          Math.abs(centerLon - gridCenterLon) > 0.000005;
        if (shiftedFromCurrentGrid) {
          const halfM = Math.sqrt(Math.max(100, areaM2)) / 2;
          const dLat = halfM / 111320;
          const dLon = halfM / (111320 * Math.max(0.01, Math.cos((centerLat * Math.PI) / 180)));
          const pNw = map.latLngToContainerPoint([centerLat + dLat, centerLon - dLon]);
          const pSe = map.latLngToContainerPoint([centerLat - dLat, centerLon + dLon]);
          ctx.save();
          ctx.fillStyle = 'rgba(250, 204, 21, 0.05)';
          ctx.fillRect(pNw.x * dpr, pNw.y * dpr, (pSe.x - pNw.x) * dpr, (pSe.y - pNw.y) * dpr);
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 1.8 * dpr;
          ctx.setLineDash([6 * dpr, 5 * dpr]);
          ctx.strokeRect(pNw.x * dpr, pNw.y * dpr, (pSe.x - pNw.x) * dpr, (pSe.y - pNw.y) * dpr);
          ctx.restore();
        }
      } else {
        // Preview survey rectangle around centerLat, centerLon when no grid yet
        const halfM = Math.sqrt(Math.max(100, areaM2)) / 2;
        const dLat = halfM / 111320;
        const dLon = halfM / (111320 * Math.max(0.01, Math.cos((centerLat * Math.PI) / 180)));
        const nw = map.latLngToContainerPoint([centerLat + dLat, centerLon - dLon]);
        const se = map.latLngToContainerPoint([centerLat - dLat, centerLon + dLon]);
        ctx.save();
        ctx.fillStyle = 'rgba(6, 182, 212, 0.06)';
        ctx.fillRect(nw.x * dpr, nw.y * dpr, (se.x - nw.x) * dpr, (se.y - nw.y) * dpr);
        ctx.strokeStyle = '#06b6d4';
        ctx.lineWidth = 1.5 * dpr;
        ctx.setLineDash([5 * dpr, 5 * dpr]);
        ctx.strokeRect(nw.x * dpr, nw.y * dpr, (se.x - nw.x) * dpr, (se.y - nw.y) * dpr);
        ctx.restore();
      }

      // 3. Render anomaly circles & depth labels strictly when Veri Paneli is open
      if (layerVisible && showAnomalyOverlays && anomalies.length > 0) {
        ctx.save();
        ctx.font = `700 ${10 * dpr}px "JetBrains Mono", monospace`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        for (const a of anomalies) {
          const isSel = a.id === selectedAnomalyId;
          const pt = map.latLngToContainerPoint([a.y, a.x]);
          const ringColor = isSel ? '#facc15' : '#22d3ee';
          ctx.beginPath();
          ctx.arc(pt.x * dpr, pt.y * dpr, (isSel ? 7 : 6) * dpr, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(7, 9, 14, 0.55)';
          ctx.fill();
          ctx.strokeStyle = ringColor;
          ctx.lineWidth = (isSel ? 2.6 : 2.1) * dpr;
          ctx.stroke();

          ctx.shadowColor = 'rgba(0, 0, 0, 0.96)';
          ctx.shadowBlur = 4 * dpr;
          ctx.fillStyle = isSel ? '#fef08a' : '#e0f2fe';
          ctx.fillText(`${a.id} ${a.depthM.toFixed(1)}m`, pt.x * dpr, (pt.y - 10) * dpr);
          ctx.shadowBlur = 0;
        }
        ctx.restore();
      }

      // 4. Render completed Mezura lines & badges if present on map
      if (completedMeasures.length > 0) {
        ctx.save();
        ctx.font = `700 ${10 * dpr}px monospace`;
        completedMeasures.forEach((seg, idx) => {
          const p1 = map.latLngToContainerPoint([seg.start.lat, seg.start.lon]);
          const p2 = map.latLngToContainerPoint([seg.end.lat, seg.end.lon]);

          ctx.strokeStyle = 'rgba(7, 9, 14, 0.8)';
          ctx.lineWidth = 4.5 * dpr;
          ctx.beginPath();
          ctx.moveTo(p1.x * dpr, p1.y * dpr);
          ctx.lineTo(p2.x * dpr, p2.y * dpr);
          ctx.stroke();

          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 2.5 * dpr;
          ctx.beginPath();
          ctx.moveTo(p1.x * dpr, p1.y * dpr);
          ctx.lineTo(p2.x * dpr, p2.y * dpr);
          ctx.stroke();

          const midX = ((p1.x + p2.x) / 2) * dpr;
          const midY = ((p1.y + p2.y) / 2) * dpr;
          const badgeText = `#${idx + 1} · ${formatDistanceShort(seg.distanceM)}`;
          const bw = ctx.measureText(badgeText).width + 12 * dpr;
          const bh = 16 * dpr;
          ctx.fillStyle = 'rgba(11, 14, 23, 0.93)';
          drawRoundedRectPath(ctx, midX - bw / 2, midY - bh / 2, bw, bh, 4 * dpr);
          ctx.fill();
          ctx.strokeStyle = 'rgba(250, 204, 21, 0.8)';
          ctx.lineWidth = dpr;
          ctx.stroke();
          ctx.fillStyle = '#fef08a';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(badgeText, midX, midY);
        });
        ctx.restore();
      }

      // 5. Render Center Yellow Pushpin & all Numbered Custom Pushpins (1, 2, 3...)
      const [yellowPinImg, ...numberedPinImgs] = await Promise.all([
        loadSvgAsImage(getYellowPushpinSvg(false)),
        ...customMarkers.map((m) =>
          loadSvgAsImage(
            getNumberedPushpinSvg(
              m.index,
              m.markerId === selectedCustomMarkerId,
              Boolean(m.anomalyId),
              false
            )
          )
        ),
      ]);

      if (yellowPinImg) {
        const cp = map.latLngToContainerPoint([centerLat, centerLon]);
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.72)';
        ctx.shadowBlur = 6 * dpr;
        ctx.shadowOffsetY = 3 * dpr;
        ctx.drawImage(
          yellowPinImg,
          (cp.x - 16) * dpr,
          (cp.y - 36) * dpr,
          32 * dpr,
          38 * dpr
        );
        ctx.restore();
      }

      customMarkers.forEach((m, idx) => {
        const pinImg = numberedPinImgs[idx];
        if (!pinImg) return;
        const mp = map.latLngToContainerPoint([m.lat, m.lon]);
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.75)';
        ctx.shadowBlur = 6 * dpr;
        ctx.shadowOffsetY = 3 * dpr;
        ctx.drawImage(
          pinImg,
          (mp.x - 17) * dpr,
          (mp.y - 42) * dpr,
          34 * dpr,
          44 * dpr
        );
        ctx.restore();
      });

      // 6. Bottom-Right Coordinate List Box (excluding nav-controls / map selectors / toolbars)
      const edgePad = 14 * dpr;
      const coordLines: Array<{
        prefix: string;
        coords: string;
        meta: string;
        isHeader?: boolean;
        isCenter?: boolean;
      }> = [];

      coordLines.push({
        prefix: '',
        coords:
          customMarkers.length > 0
            ? `KOORDİNAT LİSTESİ (${customMarkers.length})`
            : 'KOORDİNAT LİSTESİ',
        meta: '',
        isHeader: true,
      });
      coordLines.push({
        prefix: 'Merkez:',
        coords: `${centerLat.toFixed(6)}, ${centerLon.toFixed(6)}`,
        meta: '',
        isCenter: true,
      });
      customMarkers.forEach((m) => {
        const depthStr = !m.hasCoverage
          ? 'Analiz Dışı'
          : m.depthM !== null && m.depthM > 0
            ? `${m.depthM.toFixed(2)}m`
            : '0.00m';
        const confStr = m.hasCoverage ? `%${m.confidencePct}` : '%0';
        coordLines.push({
          prefix: `(${m.index})`,
          coords: `${m.lat.toFixed(6)}, ${m.lon.toFixed(6)}`,
          meta: `${depthStr} · ${confStr}`,
        });
      });

      ctx.save();
      const baseListFontSize = 10.5 * dpr;
      const baseHeaderFontSize = 11 * dpr;
      const baseRowH = 16 * dpr;
      const basePadX = 11 * dpr;
      const basePadY = 9 * dpr;

      let baseMaxRowW = 190 * dpr;
      for (const row of coordLines) {
        ctx.font = row.isHeader
          ? `700 ${Math.round(baseHeaderFontSize)}px "Plus Jakarta Sans", system-ui, sans-serif`
          : `600 ${Math.round(baseListFontSize)}px monospace`;
        const fullText = [row.prefix, row.coords, row.meta].filter(Boolean).join(' ');
        baseMaxRowW = Math.max(baseMaxRowW, ctx.measureText(fullText).width + basePadX * 2 + 8 * dpr);
      }

      const maxAvailW = Math.max(200 * dpr, canvasW - edgePad * 2);
      const baseBoxH = basePadY * 2 + coordLines.length * baseRowH + 6 * dpr;
      const maxAvailH = Math.max(120 * dpr, canvasH * 0.62);
      const hScale = baseMaxRowW > maxAvailW ? maxAvailW / baseMaxRowW : 1;
      const vScale = baseBoxH > maxAvailH ? maxAvailH / baseBoxH : 1;
      const boxScale = Math.max(0.62, Math.min(hScale, vScale));

      const listFontSize = Math.max(7.5 * dpr, baseListFontSize * boxScale);
      const headerFontSize = Math.max(8 * dpr, baseHeaderFontSize * boxScale);
      const rowH = baseRowH * boxScale;
      const boxPadX = basePadX * boxScale;
      const boxPadY = basePadY * boxScale;

      let maxRowW = 180 * dpr * boxScale;
      for (const row of coordLines) {
        ctx.font = row.isHeader
          ? `700 ${headerFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`
          : `600 ${listFontSize}px monospace`;
        const fullText = [row.prefix, row.coords, row.meta].filter(Boolean).join(' ');
        maxRowW = Math.max(maxRowW, ctx.measureText(fullText).width + boxPadX * 2 + 8 * dpr * boxScale);
      }

      const boxW = Math.min(maxAvailW, Math.max(195 * dpr * boxScale, maxRowW));
      const boxH = boxPadY * 2 + coordLines.length * rowH + 5 * dpr * boxScale;
      const boxX = canvasW - edgePad - boxW;
      const boxY = canvasH - edgePad - boxH;

      ctx.fillStyle = 'rgba(7, 9, 14, 0.86)';
      drawRoundedRectPath(ctx, boxX, boxY, boxW, boxH, 8 * dpr);
      ctx.fill();
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
      ctx.lineWidth = 1.2 * dpr;
      ctx.stroke();

      let curY = boxY + boxPadY + rowH * 0.55;
      coordLines.forEach((row, rIdx) => {
        if (row.isHeader) {
          ctx.font = `700 ${headerFontSize}px "Plus Jakarta Sans", system-ui, sans-serif`;
          ctx.fillStyle = '#38bdf8';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(row.coords, boxX + boxPadX, curY);

          ctx.strokeStyle = 'rgba(51, 65, 85, 0.85)';
          ctx.lineWidth = dpr;
          ctx.beginPath();
          ctx.moveTo(boxX + boxPadX, curY + rowH * 0.55);
          ctx.lineTo(boxX + boxW - boxPadX, curY + rowH * 0.55);
          ctx.stroke();
          curY += rowH + 4 * dpr * boxScale;
        } else if (row.isCenter) {
          ctx.font = `600 ${listFontSize}px monospace`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#facc15';
          ctx.fillText(row.prefix, boxX + boxPadX, curY);
          const prefW = ctx.measureText(`${row.prefix} `).width;
          ctx.fillStyle = '#f8fafc';
          ctx.fillText(row.coords, boxX + boxPadX + prefW, curY);
          curY += rowH;
        } else {
          ctx.font = `700 ${listFontSize}px monospace`;
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#22d3ee';
          ctx.fillText(row.prefix, boxX + boxPadX, curY);
          const prefW = ctx.measureText(`${row.prefix} `).width;

          ctx.font = `500 ${listFontSize}px monospace`;
          ctx.fillStyle = '#f1f5f9';
          ctx.fillText(row.coords, boxX + boxPadX + prefW, curY);
          const coordW = ctx.measureText(`${row.coords} `).width;

          if (row.meta) {
            ctx.fillStyle = '#fbbf24';
            ctx.fillText(row.meta, boxX + boxPadX + prefW + coordW, curY);
          }
          if (rIdx < coordLines.length - 1) {
            curY += rowH;
          }
        }
      });
      ctx.restore();

      // 7. Bottom-Left Transparent High-Contrast 2863 Legal Warning
      ctx.save();
      const sideBySideAvailW = boxX - edgePad * 2;
      const canPlaceSideBySide = sideBySideAvailW >= 195 * dpr;
      const warnMaxW = canPlaceSideBySide ? sideBySideAvailW : canvasW - edgePad * 2;
      const titleFont = `700 ${Math.round(12 * dpr)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const bodyFont = `600 ${Math.round(11 * dpr)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const warnLineH = Math.round(15 * dpr);

      const wrapTextLines = (text: string, font: string, maxW: number): string[] => {
        ctx.font = font;
        const words = text.split(' ');
        const linesOut: string[] = [];
        let cur = '';
        for (const w of words) {
          const test = cur ? `${cur} ${w}` : w;
          if (ctx.measureText(test).width > maxW && cur) {
            linesOut.push(cur);
            cur = w;
          } else {
            cur = test;
          }
        }
        if (cur) linesOut.push(cur);
        return linesOut;
      };

      const l1 = wrapTextLines('⚠️ YASAL UYARI', titleFont, warnMaxW);
      const l2 = wrapTextLines(
        "‼️ 2863 Sayılı Kültür ve Tabiat Varlıklarını Koruma Kanunu'na göre izinsiz kazı yapmak suçtur!",
        bodyFont,
        warnMaxW
      );
      const l3 = wrapTextLines(
        '‼️ Gerekli analizleri yaptıktan sonra yasal izinlerinizi alarak faaliyet gösteriniz.',
        bodyFont,
        warnMaxW
      );
      const allWarnLines = [
        ...l1.map((text) => ({ text, isTitle: true })),
        ...l2.map((text) => ({ text, isTitle: false })),
        ...l3.map((text) => ({ text, isTitle: false })),
      ];

      const warnBottomY = canPlaceSideBySide ? canvasH - edgePad : boxY - 10 * dpr;
      let warnY = warnBottomY - (allWarnLines.length - 1) * warnLineH;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.shadowColor = 'rgba(0, 0, 0, 0.98)';
      ctx.shadowBlur = 6 * dpr;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 1.5 * dpr;

      for (const line of allWarnLines) {
        ctx.font = line.isTitle ? titleFont : bodyFont;
        ctx.fillStyle = line.isTitle ? '#fcd34d' : '#fef3c7';
        ctx.fillText(line.text, edgePad, warnY);
        warnY += warnLineH;
      }
      ctx.restore();

      outCanvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `akinci_harita_ekran_${Date.now()}.png`;
        a.click();
        URL.revokeObjectURL(url);
        setNavToast('Harita Ekran Resmi İndirildi');
        if (navToastTimerRef.current !== null) {
          window.clearTimeout(navToastTimerRef.current);
        }
        navToastTimerRef.current = window.setTimeout(() => {
          setNavToast(null);
          navToastTimerRef.current = null;
        }, 2600);
      }, 'image/png');
    } catch {
      onQuickExportPng?.();
    } finally {
      setIsCapturingPng(false);
    }
  };

  return (
    <div ref={wrapRef} className="relative w-full flex-1 h-full min-h-[380px] bg-[#07090e] overflow-hidden">
      <div ref={containerRef} className="absolute inset-0 w-full h-full" />

      {/* Top-left Vertical Map Tools Stack (+, -, Camera, Folder, Pin, Mezura) */}
      <div
        className="absolute top-2.5 left-2.5 sm:top-3 sm:left-3 z-[500] flex flex-col rounded-lg border border-slate-700/90 bg-[#0b0e17]/95 shadow-xl overflow-hidden divide-y divide-slate-800"
        onTouchStart={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => mapRef.current?.zoomIn()}
          title="Yakınlaştır"
          className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => mapRef.current?.zoomOut()}
          title="Uzaklaştır"
          className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center text-slate-200 hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <Minus className="w-4 h-4" />
        </button>
        <button
          type="button"
          disabled={isCapturingPng}
          onClick={handleCaptureMapScreenshot}
          title="Harita, Katman, İşaretler, Yasal Uyarı ve Koordinat Listesini Ekran Resmi (PNG) Olarak Kaydet"
          className={`w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center transition-colors cursor-pointer ${
            isCapturingPng
              ? 'bg-cyan-500/25 text-cyan-300 opacity-75 cursor-wait'
              : 'text-slate-200 hover:bg-slate-800'
          }`}
        >
          <Camera className={`w-4 h-4 ${isCapturingPng ? 'animate-pulse' : ''}`} />
        </button>
        <button
          type="button"
          onClick={() => onQuickOpenFile?.()}
          title="Cihaz / Arazi Dosyası Seç (.DAT / .CSV / .TXT / .GRD / .ASC / .XYZ / .GPR / .KML)"
          className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center text-amber-400 hover:bg-slate-800 transition-colors cursor-pointer"
        >
          <FolderOpen className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => handleRecenter(true)}
          title="Merkez Raptiyeye Odakla (Ekranda Görünmüyorsa Harita Ortasına Getir)"
          className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 transition-colors cursor-pointer"
        >
          <Pin className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setMarkerModeActive((active) => {
              const next = !active;
              if (next) setMeasureActive(false);
              return next;
            });
          }}
          title={
            markerModeActive
              ? 'İşaretçi Modunu Kapat (ESC)'
              : 'İşaretçi Ekle · Haritaya 1, 2, 3 Raptiye Bırak'
          }
          aria-pressed={markerModeActive}
          className={`w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center transition-colors cursor-pointer ${
            markerModeActive
              ? 'bg-cyan-500/30 text-cyan-200 hover:bg-cyan-500/40 ring-1 ring-inset ring-cyan-400/70'
              : customMarkers.length > 0
                ? 'bg-cyan-500/10 text-cyan-300 hover:bg-slate-800'
                : 'text-slate-200 hover:bg-slate-800'
          }`}
        >
          <MapPinPlus className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => {
            setMeasureActive((active) => {
              const next = !active;
              if (next) setMarkerModeActive(false);
              return next;
            });
          }}
          title={measureActive ? 'Mezurayı Durdur (ESC)' : 'Mezura · Harita Üzerinde Mesafe Ölç'}
          aria-pressed={measureActive}
          className={`w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center transition-colors cursor-pointer ${
            measureActive
              ? 'bg-amber-500/25 text-amber-300 hover:bg-amber-500/35'
              : completedMeasures.length > 0
                ? 'bg-amber-500/10 text-amber-300 hover:bg-slate-800'
                : 'text-slate-200 hover:bg-slate-800'
          }`}
        >
          <Ruler className="w-4 h-4" />
        </button>
      </div>

      {/* Top-right Map Controls */}
      <div
        className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-[500] max-w-[calc(100%-56px)] sm:max-w-[calc(100%-68px)] flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 bg-[#0b0e17]/90 border border-slate-800 rounded-lg p-1 sm:p-1.5 shadow-lg"
        onTouchStart={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-1 sm:gap-1.5 pl-0.5 sm:pl-1">
          <Layers className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <select
            aria-label="Harita Katmanı Seçin"
            value={baseLayer}
            onChange={(e) => setBaseLayer(e.target.value as BaseLayerId)}
            className="max-w-[116px] sm:max-w-none rounded border border-slate-700 bg-[#07090e] px-1.5 sm:px-2 py-1 text-[11px] sm:text-xs font-medium text-slate-200 focus:border-cyan-500 focus:outline-none cursor-pointer"
          >
            {BASE_LAYER_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {(grid || layerPieces.length > 0) && (
          <div className="flex items-center gap-1.5 sm:gap-2 pl-1.5 sm:pl-2 border-l border-slate-800 pr-0.5 sm:pr-1">
            <span className="hidden sm:inline text-[11px] text-slate-400 whitespace-nowrap">Şeffaflık</span>
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={overlayOpacity}
              onChange={(e) => onOpacityChange(parseFloat(e.target.value))}
              aria-label="Arka plan şeffaflığı"
              className="w-12 sm:w-16 accent-cyan-400 cursor-pointer"
            />
            <button
              type="button"
              onClick={() => setLayerVisible((v) => !v)}
              title={layerVisible ? 'Seçili Katmanı Gizle' : 'Seçili Katmanı Göster'}
              className={`flex items-center gap-1 px-1.5 sm:px-2 py-1 rounded text-[11px] sm:text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                layerVisible
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-500/30'
                  : 'bg-slate-800 text-slate-400 border border-slate-700 hover:text-slate-200'
              }`}
            >
              {layerVisible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{layerVisible ? 'Görünür' : 'Gizli'}</span>
            </button>
            {(layerPieces.length > 0 || Boolean(grid)) && (
              <button
                type="button"
                onClick={() => onClearAllLayers?.()}
                title="Tüm Katmanları Temizle"
                aria-label="Tüm Katmanları Temizle"
                className="flex items-center gap-1 px-1.5 py-1 rounded bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/40 text-[11px] font-medium text-rose-200 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span className="hidden sm:inline">Temizle</span>
              </button>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => handleRecenter(false)}
          title={layerPieces.length > 1 ? 'Tüm Geniş Analiz Alanına Odakla' : 'Merkeze Odakla'}
          className="p-1.5 rounded bg-slate-800/80 hover:bg-slate-700 text-slate-200 transition-colors cursor-pointer"
        >
          <LocateFixed className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Slim Right-Edge Piece Selector Strip (1, 2, 3...) */}
      {layerPieces.length > 0 && (
        <div
          className="absolute right-2.5 sm:right-3 top-[92px] sm:top-16 z-[500] max-h-[calc(100%-225px)] sm:max-h-[calc(100%-210px)] overflow-y-auto no-scrollbar w-7 flex flex-col rounded-md border border-slate-700/90 bg-[#0b0e17]/95 shadow-xl divide-y divide-slate-800 select-none"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
        >
          {layerPieces.map((piece, idx) => {
            const isSelected = idx === activePieceIdx;
            return (
              <button
                key={piece.id}
                type="button"
                onClick={() => onSelectPiece?.(idx)}
                aria-pressed={isSelected}
                aria-label={`${piece.label}. Parça`}
                title={`${piece.label}. Parça${piece.visible ? '' : ' (Gizli)'}`}
                className={`w-7 h-7 flex items-center justify-center text-[11px] font-mono tabular-nums font-bold leading-none transition-colors cursor-pointer shrink-0 ${
                  isSelected
                    ? piece.visible
                      ? 'bg-cyan-500/25 text-cyan-200 ring-1 ring-inset ring-cyan-400/70'
                      : 'bg-slate-800 text-amber-300/85 ring-1 ring-inset ring-amber-400/50 line-through'
                    : piece.visible
                      ? 'text-slate-300 hover:bg-slate-800 hover:text-white'
                      : 'text-slate-500 hover:bg-slate-800/70 line-through opacity-60'
                }`}
              >
                {piece.label}
              </button>
            );
          })}
        </div>
      )}

      {/* Interactive Multi-Segment Mezura HUD (bottom-left) */}
      {(measureActive || completedMeasures.length > 0 || activeMeasureStart !== null) && (
        <div
          className="absolute bottom-16 left-2.5 sm:bottom-14 sm:left-3 z-[500] max-w-[calc(100%-126px)] sm:max-w-[390px] rounded-lg border border-amber-500/50 bg-[#0b0e17]/95 px-2.5 sm:px-3 py-2 shadow-xl text-xs space-y-1.5"
          onTouchStart={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-amber-300 font-semibold min-w-0">
              <Ruler className="w-3.5 h-3.5 shrink-0" />
              <span>Mezura</span>
              {completedMeasures.length > 0 && (
                <span className="rounded bg-amber-500/20 border border-amber-500/40 px-1.5 py-0.2 text-[10px] font-mono tabular-nums text-amber-200">
                  {completedMeasures.length} ölçüm
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {(activeMeasureStart !== null || completedMeasures.length > 0) && (
                <button
                  type="button"
                  onClick={() => {
                    if (activeMeasureStart) {
                      setActiveMeasureStart(null);
                    } else {
                      setCompletedMeasures((prev) => prev.slice(0, -1));
                    }
                  }}
                  title="Son Nokta / Ölçümü Geri Al"
                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 transition-colors cursor-pointer"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                </button>
              )}
              {(activeMeasureStart !== null || completedMeasures.length > 0) && (
                <button
                  type="button"
                  onClick={handleClearAllMeasures}
                  title="Tüm Ölçümleri Sil / Temizle"
                  className="flex items-center gap-1 px-2 py-1 rounded bg-rose-950/60 hover:bg-rose-900/80 border border-rose-500/40 text-[11px] font-medium text-rose-200 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>Sil / Temizle</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setMeasureActive(false);
                  handleClearAllMeasures();
                }}
                title="Mezurayı Kapat ve Ölçümleri Temizle"
                className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {measureActive && (
            <div className="text-[11px] text-slate-300 font-mono tabular-nums">
              {!activeMeasureStart ? (
                <span>
                  #{completedMeasures.length + 1} başlangıç noktasını seçmek için haritaya tıklayın
                </span>
              ) : (
                <span className="text-amber-300">
                  #{completedMeasures.length + 1} bitiş noktasına tıklayın
                  {livePreviewStats
                    ? ` · ${formatDistanceShort(livePreviewStats.distanceM)} · ${livePreviewStats.bearingDeg.toFixed(0)}°`
                    : ''}
                </span>
              )}
            </div>
          )}

          {completedMeasures.length > 0 && (
            <div className="max-h-32 overflow-y-auto border-t border-slate-800 pt-1.5 space-y-1">
              {completedMeasures.map((seg, idx) => (
                <div
                  key={seg.id}
                  className="flex items-center justify-between gap-2 text-[11px] font-mono tabular-nums bg-[#07090e]/80 border border-slate-800/80 rounded px-2 py-1"
                >
                  <span className="text-amber-300 font-semibold">Ölçüm #{idx + 1}</span>
                  <span className="text-slate-100">
                    {formatDistanceShort(seg.distanceM)} · {seg.bearingDeg.toFixed(0)}°
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setCompletedMeasures((prev) => prev.filter((item) => item.id !== seg.id))
                    }
                    title={`Ölçüm #${idx + 1} Sil`}
                    className="text-slate-400 hover:text-rose-300 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Active Numbered Pushpin Placement HUD (bottom-left when marker tool is active) */}
      {markerModeActive && !measureActive && (
        <div
          className="absolute bottom-16 left-2.5 sm:bottom-14 sm:left-3 z-[500] max-w-[calc(100%-126px)] sm:max-w-[390px] rounded-lg border border-cyan-500/60 bg-[#0b0e17]/95 px-2.5 sm:px-3 py-2 shadow-xl text-xs space-y-1"
          onClick={(e) => e.stopPropagation()}
          onMouseDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-cyan-300 font-semibold min-w-0">
              <MapPinPlus className="w-3.5 h-3.5 shrink-0" />
              <span>İşaretçi Modu</span>
              <span className="rounded bg-cyan-500/20 border border-cyan-500/40 px-1.5 py-0.2 text-[10px] font-mono tabular-nums text-cyan-200">
                #{customMarkers.length + 1} hazır
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMarkerModeActive(false)}
              title="İşaretçi Modunu Kapat (ESC)"
              className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-slate-300 leading-snug">
            Haritada tıklayarak numaralı raptiye ({customMarkers.length + 1}) bırakın; mevcut raptiyeleri sürükleyerek yer değiştirebilirsiniz.
          </p>
        </div>
      )}

      {/* Mouse-hover Anomaly Depth & Short Description Tooltip */}
      {hoveredAnomaly && showAnomalyOverlays && !measureActive && !markerModeActive && (
        <div
          className="absolute z-[550] w-64 rounded-lg border border-cyan-500/60 bg-[#0b0e17]/95 p-2.5 shadow-2xl pointer-events-none"
          style={{
            left: Math.min(
              Math.max(12, hoveredAnomaly.px + 14),
              (wrapRef.current?.clientWidth || 440) - 270
            ),
            top: Math.max(12, hoveredAnomaly.py - 84),
          }}
        >
          <div className="flex items-center justify-between gap-2 text-xs font-semibold text-cyan-300">
            <span className="truncate">
              {hoveredAnomaly.anomaly.id} · {hoveredAnomaly.anomaly.title}
            </span>
            <span className="font-mono tabular-nums text-amber-300 shrink-0">
              {hoveredAnomaly.anomaly.depthM.toFixed(2)} m
            </span>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-400">
            Alan {hoveredAnomaly.anomaly.areaM2.toFixed(1)} m² · Band{' '}
            {hoveredAnomaly.anomaly.depthMinM.toFixed(1)}–{hoveredAnomaly.anomaly.depthMaxM.toFixed(1)} m
          </div>
          <p className="mt-1 text-[11px] leading-snug text-slate-200">
            {hoveredAnomaly.anomaly.shortDesc}
          </p>
        </div>
      )}

      {/* Bottom-right 3x3 Directional Map Shift Controls */}
      <div
        className="absolute bottom-4 right-2.5 sm:bottom-6 sm:right-3 z-[500] rounded-xl p-1 sm:p-1.5 select-none"
        onClick={(e) => e.stopPropagation()}
        onMouseDown={(e) => e.stopPropagation()}
        onTouchStart={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        <div className="grid grid-cols-[28px_28px_28px] grid-rows-[28px_28px_28px] gap-[3px] place-items-center">
          <div />
          <button
            type="button"
            onClick={() => handleDirectionalShift('up')}
            title={`Kuzeye (Yukarı) Kaydır · %${navPercent}`}
            aria-label="Kuzeye (Yukarı) Kaydır"
            className="w-7 h-7 flex items-center justify-center cursor-pointer transition-transform active:scale-85 hover:brightness-125"
          >
            <span
              className="block w-0 h-0 border-l-[10px] border-l-transparent border-r-[10px] border-r-transparent border-b-[18px] border-b-[#00d4ff] drop-shadow-[0_0_3px_rgba(0,212,255,0.5)]"
            />
          </button>
          <div />

          <button
            type="button"
            onClick={() => handleDirectionalShift('left')}
            title={`Batıya (Sol) Kaydır · %${navPercent}`}
            aria-label="Batıya (Sol) Kaydır"
            className="w-7 h-7 flex items-center justify-center cursor-pointer transition-transform active:scale-85 hover:brightness-125"
          >
            <span
              className="block w-0 h-0 border-t-[10px] border-t-transparent border-b-[10px] border-b-transparent border-r-[18px] border-r-[#00d4ff] drop-shadow-[0_0_3px_rgba(0,212,255,0.5)]"
            />
          </button>

          <div className="w-8 h-8 bg-[#0a0a0a]/65 backdrop-blur-sm border-[1.5px] border-[#00d4ff]/70 focus-within:border-[#ffd700] rounded-[5px] flex items-center justify-center p-0 transition-colors">
            <input
              type="number"
              min={1}
              max={100}
              step={5}
              value={navPercentInput}
              aria-label="Kaydırma Yüzdesi (%)"
              title="Kaydırma Adım Yüzdesi (%1 - %100)"
              onChange={(e) => {
                const raw = e.target.value;
                setNavPercentInput(raw);
                const parsed = parseInt(raw, 10);
                if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 100) {
                  setNavPercent(parsed);
                  try {
                    window.localStorage.setItem('akinci_nav_percent_v1', String(parsed));
                  } catch {
                    // ignore storage errors
                  }
                }
              }}
              onBlur={(e) => commitNavPercent(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitNavPercent(navPercentInput);
                  e.currentTarget.blur();
                }
              }}
              className="w-[26px] h-[26px] bg-transparent border-none text-[#00d4ff] focus:text-[#ffd700] text-center text-[10px] font-bold font-mono tabular-nums outline-none p-0 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            />
          </div>

          <button
            type="button"
            onClick={() => handleDirectionalShift('right')}
            title={`Doğuya (Sağ) Kaydır · %${navPercent}`}
            aria-label="Doğuya (Sağ) Kaydır"
            className="w-7 h-7 flex items-center justify-center cursor-pointer transition-transform active:scale-85 hover:brightness-125"
          >
            <span
              className="block w-0 h-0 border-t-[10px] border-t-transparent border-b-[10px] border-b-transparent border-l-[18px] border-l-[#00d4ff] drop-shadow-[0_0_3px_rgba(0,212,255,0.5)]"
            />
          </button>

          <div />
          <button
            type="button"
            onClick={() => handleDirectionalShift('down')}
            title={`Güneye (Aşağı) Kaydır · %${navPercent}`}
            aria-label="Güneye (Aşağı) Kaydır"
            className="w-7 h-7 flex items-center justify-center cursor-pointer transition-transform active:scale-85 hover:brightness-125"
          >
            <span
              className="block w-0 h-0 border-l-[10px] border-l-transparent border-r-[10px] border-r-transparent border-t-[18px] border-t-[#00d4ff] drop-shadow-[0_0_3px_rgba(0,212,255,0.5)]"
            />
          </button>
          <div />
        </div>
      </div>

      {/* Directional shift confirmation toast */}
      {navToast && (
        <div className="pointer-events-none absolute bottom-16 sm:bottom-14 left-1/2 -translate-x-1/2 z-[560] rounded-lg border border-emerald-500/50 bg-[#07090e]/95 px-3 py-1.5 text-[11px] font-mono tabular-nums font-semibold text-emerald-400 shadow-lg whitespace-nowrap">
          {navToast}
        </div>
      )}

      {/* Compact transparent bottom-edge 2863 legal warning */}
      <div className="pointer-events-none select-none absolute bottom-1.5 left-2.5 right-[106px] sm:bottom-2 sm:left-3 sm:right-[118px] z-[450] bg-transparent leading-[1.28] [text-shadow:0_1px_3px_rgba(0,0,0,0.98),0_0_8px_rgba(0,0,0,0.92)]">
        <div className="text-[10.5px] sm:text-[12px] font-bold tracking-wide text-amber-300">
          ⚠️ YASAL UYARI
        </div>
        <div className="text-[9.5px] sm:text-[11.5px] font-semibold text-amber-100">
          ‼️ 2863 Sayılı Kültür ve Tabiat Varlıklarını Koruma Kanunu&apos;na göre izinsiz kazı yapmak suçtur!
        </div>
        <div className="text-[9.5px] sm:text-[11.5px] font-semibold text-amber-100">
          ‼️ Gerekli analizleri yaptıktan sonra yasal izinlerinizi alarak faaliyet gösteriniz.
        </div>
      </div>
    </div>
  );
};
