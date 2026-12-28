import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import {
  Crosshair,
  Eye,
  EyeOff,
  Maximize2,
  Minus,
  Plus,
} from 'lucide-react';
import {
  elevationColor,
  latLngToUtm,
  metersPerDegree,
  rotateXY,
  type GridPoint,
  type SurveyGrid,
} from '../lib/geodesy';
import type { CoordOrder } from '../lib/exporters';

export type BasemapId = 'google_sat' | 'google_hybrid' | 'esri' | 'topo' | 'osm' | 'dark';

interface BasemapDef {
  id: BasemapId;
  label: string;
  url: string;
  attribution: string;
  maxNativeZoom: number;
  maxZoom: number;
  subdomains?: string[];
}

const BASEMAPS: BasemapDef[] = [
  {
    id: 'google_sat',
    label: 'Uydu',
    url: 'https://{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}',
    subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
    attribution: 'Imagery &copy; Google',
    maxNativeZoom: 20,
    maxZoom: 22,
  },
  {
    id: 'google_hybrid',
    label: 'Hibrit',
    url: 'https://{s}.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
    subdomains: ['mt0', 'mt1', 'mt2', 'mt3'],
    attribution: 'Imagery &copy; Google',
    maxNativeZoom: 20,
    maxZoom: 22,
  },
  {
    id: 'esri',
    label: 'Esri',
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: 'Tiles &copy; Esri',
    maxNativeZoom: 17,
    maxZoom: 22,
  },
  {
    id: 'topo',
    label: 'Topo',
    url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap &copy; OpenTopoMap',
    maxNativeZoom: 17,
    maxZoom: 21,
  },
  {
    id: 'osm',
    label: 'Sokak',
    url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap',
    maxNativeZoom: 19,
    maxZoom: 22,
  },
  {
    id: 'dark',
    label: 'Koyu',
    url: 'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
    attribution: '&copy; OpenStreetMap &copy; CARTO',
    maxNativeZoom: 19,
    maxZoom: 22,
  },
];

interface LayerState {
  lines: boolean;
  points: boolean;
  boundary: boolean;
  crosshair: boolean;
  labels: boolean;
}

interface GridMapViewProps {
  grid: SurveyGrid;
  coordOrder: CoordOrder;
  onSelectCenter: (lat: number, lng: number) => void;
  viewSwitcher?: React.ReactNode;
}

interface HoverReadout {
  point: GridPoint | null;
  lat: number;
  lng: number;
}

export function GridMapView({
  grid,
  coordOrder,
  onSelectCenter,
  viewSwitcher,
}: GridMapViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const canvasRendererRef = useRef<L.Canvas | null>(null);
  const prevBoundsKeyRef = useRef<string>('');
  const pickModeRef = useRef(false);
  const gridRef = useRef(grid);
  const onSelectCenterRef = useRef(onSelectCenter);

  const [basemap, setBasemap] = useState<BasemapId>('google_sat');
  const [zoomLevel, setZoomLevel] = useState<number>(18);
  const [pickMode, setPickMode] = useState(false);
  const [showGrid, setShowGrid] = useState(true);
  const [hover, setHover] = useState<HoverReadout | null>(null);
  const [layers, setLayers] = useState<LayerState>({
    lines: true,
    points: true,
    boundary: true,
    crosshair: true,
    labels: true,
  });

  useEffect(() => {
    gridRef.current = grid;
  }, [grid]);

  useEffect(() => {
    onSelectCenterRef.current = onSelectCenter;
  }, [onSelectCenter]);

  useEffect(() => {
    pickModeRef.current = pickMode;
    const container = containerRef.current;
    if (container) {
      container.style.cursor = pickMode ? 'crosshair' : '';
    }
  }, [pickMode]);

  const boundsKey = useMemo(
    () =>
      `${grid.config.centerLat.toFixed(6)}_${grid.config.centerLng.toFixed(6)}_${grid.widthM.toFixed(2)}_${grid.heightM.toFixed(2)}_${grid.config.azimuthDeg.toFixed(1)}`,
    [grid.config.centerLat, grid.config.centerLng, grid.widthM, grid.heightM, grid.config.azimuthDeg]
  );

  const fitGridBounds = useCallback(() => {
    const map = mapRef.current;
    if (!map || gridRef.current.corners.length === 0) return;
    const latLngs: L.LatLngExpression[] = gridRef.current.corners.map(([, , la, lo]) => [la, lo]);
    const bounds = L.latLngBounds(latLngs);
    map.fitBounds(bounds, { padding: [52, 52], maxZoom: 20, animate: true });
  }, []);

  // Initialize Leaflet map once
  useEffect(() => {
    const el = containerRef.current;
    if (!el || mapRef.current) return;

    const renderer = L.canvas({ padding: 0.45 });
    canvasRendererRef.current = renderer;

    const map = L.map(el, {
      center: [gridRef.current.config.centerLat, gridRef.current.config.centerLng],
      zoom: 18,
      maxZoom: 22,
      minZoom: 3,
      zoomControl: false,
      attributionControl: true,
    });

    L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(map);

    const group = L.layerGroup().addTo(map);
    overlayGroupRef.current = group;
    mapRef.current = map;

    const handleZoomEnd = () => {
      setZoomLevel(map.getZoom());
    };

    const handleMouseMove = (e: L.LeafletMouseEvent) => {
      const g = gridRef.current;
      const { lat, lng } = e.latlng;
      const [mPerLat, mPerLng] = metersPerDegree(g.config.centerLat);
      const eastM = (lng - g.config.centerLng) * mPerLng;
      const northM = (lat - g.config.centerLat) * mPerLat;

      const [lx, ly] = rotateXY(eastM, northM, -g.config.azimuthDeg);
      const spanX = (g.cols - 1) * g.config.stepX;
      const spanY = (g.rows - 1) * g.config.stepY;
      const cIdx = Math.round((lx + spanX / 2.0) / g.config.stepX);
      const rIdx = Math.round((ly + spanY / 2.0) / g.config.stepY);

      if (cIdx >= 0 && cIdx < g.cols && rIdx >= 0 && rIdx < g.rows) {
        const pt = g.points[rIdx * g.cols + cIdx] ?? null;
        setHover({ point: pt, lat, lng });
      } else {
        setHover({ point: null, lat, lng });
      }
    };

    const handleClick = (e: L.LeafletMouseEvent) => {
      if (!pickModeRef.current) return;
      onSelectCenterRef.current(e.latlng.lat, e.latlng.lng);
      setPickMode(false);
    };

    map.on('zoomend', handleZoomEnd);
    map.on('mousemove', handleMouseMove);
    map.on('mouseout', () => setHover(null));
    map.on('click', handleClick);

    const resizeObserver = new ResizeObserver(() => {
      map.invalidateSize({ animate: false });
    });
    resizeObserver.observe(el);

    return () => {
      resizeObserver.disconnect();
      map.remove();
      mapRef.current = null;
      tileLayerRef.current = null;
      overlayGroupRef.current = null;
      canvasRendererRef.current = null;
    };
  }, []);

  // Swap basemap tiles cleanly
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const spec = BASEMAPS.find((b) => b.id === basemap) ?? BASEMAPS[0];
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
      tileLayerRef.current = null;
    }

    const layer = L.tileLayer(spec.url, {
      attribution: spec.attribution,
      maxNativeZoom: spec.maxNativeZoom,
      maxZoom: spec.maxZoom,
      ...(spec.subdomains ? { subdomains: spec.subdomains } : {}),
    });
    layer.addTo(map);
    layer.bringToBack();
    tileLayerRef.current = layer;
  }, [basemap]);

  // Render survey grid overlays on Leaflet canvas renderer
  useEffect(() => {
    const map = mapRef.current;
    const group = overlayGroupRef.current;
    const renderer = canvasRendererRef.current;
    if (!map || !group || !renderer) return;

    group.clearLayers();

    if (!showGrid) {
      // Still keep center marker if user wants context, or completely clear so ground is fully visible
      if (prevBoundsKeyRef.current !== boundsKey) {
        prevBoundsKeyRef.current = boundsKey;
        const latLngs: L.LatLngExpression[] = grid.corners.map(([, , la, lo]) => [la, lo]);
        const bounds = L.latLngBounds(latLngs);
        map.fitBounds(bounds, { padding: [52, 52], maxZoom: 20, animate: false });
        setZoomLevel(map.getZoom());
      }
      return;
    }

    // 1. Outer boundary polygon
    if (layers.boundary && grid.corners.length === 4) {
      const polyLatLngs: L.LatLngExpression[] = grid.corners.map(([, , la, lo]) => [la, lo]);
      L.polygon(polyLatLngs, {
        renderer,
        color: '#f59e0b',
        weight: 2.2,
        opacity: 0.95,
        fillColor: '#f59e0b',
        fillOpacity: 0.08,
        interactive: false,
      }).addTo(group);
    }

    // 2. Parallel survey scan lines
    if (layers.lines && grid.parallelLines.length > 0) {
      const lineStride = Math.max(1, Math.floor(grid.parallelLines.length / 180));
      for (let i = 0; i < grid.parallelLines.length; i += lineStride) {
        const [p1, p2] = grid.parallelLines[i];
        L.polyline(
          [
            [p1[2], p1[3]],
            [p2[2], p2[3]],
          ],
          {
            renderer,
            color: '#22d3ee',
            weight: 1,
            opacity: 0.72,
            interactive: false,
          }
        ).addTo(group);
      }
    }

    // 3. Center crosshair dashed lines
    if (layers.crosshair) {
      for (const [p1, p2] of grid.crosshair) {
        L.polyline(
          [
            [p1[2], p1[3]],
            [p2[2], p2[3]],
          ],
          {
            renderer,
            color: '#ef4444',
            weight: 1.6,
            opacity: 0.9,
            dashArray: '6 4',
            interactive: false,
          }
        ).addTo(group);
      }
    }

    // 4. Grid points colored by elevation (using Canvas renderer for 60fps zoom/pan)
    if (layers.points && grid.points.length > 0) {
      const ptStride = Math.max(1, Math.floor(grid.points.length / 2200));
      const visibleCount = Math.ceil(grid.points.length / ptStride);
      const radius = visibleCount < 450 ? 3.2 : visibleCount < 1200 ? 2.4 : 1.7;
      const { zMin, zMax } = grid;

      for (let i = 0; i < grid.points.length; i += ptStride) {
        const p = grid.points[i];
        L.circleMarker([p.lat, p.lng], {
          renderer,
          radius,
          color: '#060a12',
          weight: 0.4,
          fillColor: elevationColor(p.z, zMin, zMax),
          fillOpacity: 0.9,
          interactive: false,
        }).addTo(group);
      }
    }

    // 5. Center marker
    const centerMarker = L.circleMarker([grid.config.centerLat, grid.config.centerLng], {
      renderer,
      radius: 5.5,
      color: '#060a12',
      weight: 2,
      fillColor: '#f59e0b',
      fillOpacity: 1,
      interactive: false,
    }).addTo(group);

    if (layers.labels) {
      centerMarker.bindTooltip('MERKEZ', {
        permanent: true,
        direction: 'top',
        offset: [0, -7],
        className: 'akinci-map-label',
      });

      const cornerNames = ['K1 (GB)', 'K2 (GD)', 'K3 (KD)', 'K4 (KB)'];
      grid.corners.forEach(([, , la, lo], idx) => {
        L.circleMarker([la, lo], {
          renderer,
          radius: 2.5,
          color: '#f59e0b',
          fillColor: '#f59e0b',
          fillOpacity: 1,
          weight: 1,
          interactive: false,
        })
          .bindTooltip(cornerNames[idx], {
            permanent: true,
            direction: idx >= 2 ? 'top' : 'bottom',
            offset: [0, idx >= 2 ? -4 : 4],
            className: 'akinci-corner-label',
          })
          .addTo(group);
      });
    }

    // Auto-fit only when geometry/center changes
    if (prevBoundsKeyRef.current !== boundsKey) {
      prevBoundsKeyRef.current = boundsKey;
      const latLngs: L.LatLngExpression[] = grid.corners.map(([, , la, lo]) => [la, lo]);
      const bounds = L.latLngBounds(latLngs);
      map.fitBounds(bounds, { padding: [52, 52], maxZoom: 20, animate: false });
      setZoomLevel(map.getZoom());
    }
  }, [grid, layers, boundsKey, showGrid]);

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

  const hasElevRange = Math.abs(grid.zMax - grid.zMin) > 1e-6;

  const formatHoverPair = (lat: number, lng: number) =>
    coordOrder === 'lngLat'
      ? `${lng.toFixed(6)}, ${lat.toFixed(6)}`
      : `${lat.toFixed(6)}, ${lng.toFixed(6)}`;

  const hoverUtm = hover
    ? hover.point
      ? `${hover.point.utmZone} ${hover.point.easting.toFixed(1)}E ${hover.point.northing.toFixed(1)}N`
      : (() => {
          const [zone, e, n] = latLngToUtm(hover.lat, hover.lng);
          return `${zone} ${e.toFixed(1)}E ${n.toFixed(1)}N`;
        })()
    : '';

  return (
    <div className="flex flex-col h-full min-h-[420px] bg-[#060a12]">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-[#0e131d] border-b border-[#1e293b]">
        <div className="flex items-center gap-2 min-w-0 flex-1">
          {viewSwitcher}
          <div className="hidden sm:block min-w-0 flex-1 font-mono text-[11px] tabular-nums text-cyan-400 truncate pl-1">
            {pickMode ? (
              <span className="text-amber-300 font-sans font-medium">
                Yeni merkez noktasını seçmek için haritaya tıklayın...
              </span>
            ) : hover?.point ? (
              <span>
                <span className="text-amber-400 font-semibold">{hover.point.pid}</span>
                {' · '}
                {formatHoverPair(hover.point.lat, hover.point.lng)}
                {' · '}
                UTM {hoverUtm}
                {' · '}
                <span className="text-slate-100">Z: {hover.point.z.toFixed(2)} m</span>
              </span>
            ) : hover ? (
              <span className="text-slate-400">
                İmleç: {formatHoverPair(hover.lat, hover.lng)} · UTM {hoverUtm}
              </span>
            ) : (
              <span className="text-slate-400">
                Yüksek çözünürlüklü uydu haritası · Zoom {zoomLevel}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {/* Basemap Switcher */}
          <div className="flex items-center gap-0.5 p-0.5 bg-[#07090e] border border-[#1e293b] rounded">
            {BASEMAPS.map((bm) => (
              <button
                key={bm.id}
                type="button"
                onClick={() => setBasemap(bm.id)}
                className={`px-2 py-1 text-[11px] font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  basemap === bm.id
                    ? 'bg-[#1b2538] text-amber-400'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {bm.label}
              </button>
            ))}
          </div>

          {/* Hide / Show entire grid overlay */}
          <button
            type="button"
            onClick={() => setShowGrid((v) => !v)}
            title={showGrid ? 'Alttaki araziyi görmek için ızgarayı gizle' : 'Izgarayı tekrar göster'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              showGrid
                ? 'bg-[#141b29] hover:bg-[#1b2538] text-slate-200 border-[#1e293b]'
                : 'bg-cyan-500 text-[#07090e] border-cyan-500 font-semibold'
            }`}
          >
            {showGrid ? <EyeOff className="w-3.5 h-3.5 text-amber-400" /> : <Eye className="w-3.5 h-3.5" />}
            <span className="hidden lg:inline">{showGrid ? 'Izgara Gizle' : 'Izgara Göster'}</span>
          </button>

          {/* Pick center from map */}
          <button
            type="button"
            onClick={() => setPickMode((v) => !v)}
            title="Haritadan tıklayarak yeni merkez koordinat seç"
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-medium rounded border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              pickMode
                ? 'bg-amber-500 text-[#07090e] border-amber-500'
                : 'bg-[#141b29] hover:bg-[#1b2538] text-slate-200 border-[#1e293b]'
            }`}
          >
            <Crosshair className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{pickMode ? 'İptal' : 'Merkez Seç'}</span>
          </button>

          {/* Zoom Controls */}
          <div className="flex items-center gap-0.5 bg-[#07090e] border border-[#1e293b] rounded p-0.5">
            <button
              type="button"
              onClick={() => mapRef.current?.zoomOut()}
              title="Uzaklaştır"
              className="p-1.5 text-slate-300 hover:text-white hover:bg-[#1b2538] rounded-sm transition-colors cursor-pointer"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="px-1.5 text-[11px] font-mono tabular-nums text-slate-300 min-w-[34px] text-center select-none">
              z{zoomLevel}
            </span>
            <button
              type="button"
              onClick={() => mapRef.current?.zoomIn()}
              title="Yakınlaştır"
              className="p-1.5 text-slate-300 hover:text-white hover:bg-[#1b2538] rounded-sm transition-colors cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={fitGridBounds}
              title="Merkeze Dön / Izgaraya Sığdır"
              className="p-1.5 text-slate-300 hover:text-white hover:bg-[#1b2538] rounded-sm transition-colors cursor-pointer"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Interactive Map Stage */}
      <div className="relative flex-1 min-h-[320px] w-full overflow-hidden">
        <div ref={containerRef} className="w-full h-full z-0" />

        {/* Compact Elevation Color Scale Overlay */}
        {showGrid && (
          <div className="pointer-events-none absolute bottom-7 right-3 z-[400] px-2.5 py-2 bg-[#0e131d]/90 border border-[#334155] rounded">
            <div className="flex items-center justify-between gap-4 text-[9.5px] font-mono tabular-nums text-slate-300 mb-1">
              <span>{grid.zMin.toFixed(1)} m</span>
              <span className="text-slate-500">{hasElevRange ? 'Kot (Z)' : 'Sabit'}</span>
              <span>{grid.zMax.toFixed(1)} m</span>
            </div>
            <div
              className="w-36 h-2 rounded-[1px] border border-[#334155]"
              style={{
                background: hasElevRange
                  ? 'linear-gradient(90deg, rgb(37,99,235), rgb(6,182,212), rgb(16,185,129), rgb(245,158,11), rgb(239,68,68))'
                  : '#22d3ee',
              }}
            />
          </div>
        )}

        {/* Layer Toggles Overlay (Top Left inside map) */}
        {showGrid && (
          <div className="absolute top-3 left-3 z-[400] flex items-center gap-0.5 p-0.5 bg-[#0e131d]/90 border border-[#334155] rounded">
            {layerButtons.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                onClick={() => toggleLayer(key)}
                className={`px-2 py-1 text-[10.5px] font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  layers[key]
                    ? 'bg-[#1b2538] text-slate-100'
                    : 'text-slate-500 hover:text-slate-300'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
