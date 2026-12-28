import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { ColorRampId, DetectedAnomaly, ProcessedGrid } from '../types/geo';
import { getBicubicUpsampledField, getSmoothDisplayContours, sampleColorRamp } from '../engine/surferPipeline';
import { hitTestAnomalyAtNormalized } from '../engine/anomalyAnalyzer';
import { Eye, EyeOff, RotateCcw } from 'lucide-react';
import { Layer2DInsetCard } from './Layer2DInsetCard';

export interface Isometric3DHandle {
  exportHighResPng: (filename: string) => void;
  resetCamera: () => void;
}

interface Isometric3DVisualizerProps {
  grid: ProcessedGrid | null;
  anomalies?: DetectedAnomaly[];
  selectedAnomalyId?: string | null;
  showAnomalyOverlays?: boolean;
  onSelectAnomaly?: (anomaly: DetectedAnomaly) => void;
  colorRamp: ColorRampId;
  showContours: boolean;
  removeAxes: boolean;
  exaggeration: number;
  show2DInset?: boolean;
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

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-7, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export const Isometric3DVisualizer = forwardRef<Isometric3DHandle, Isometric3DVisualizerProps>(
  (
    {
      grid,
      anomalies = [],
      selectedAnomalyId = null,
      showAnomalyOverlays = false,
      onSelectAnomaly,
      colorRamp,
      showContours,
      removeAxes,
      exaggeration,
      show2DInset = true,
    },
    ref
  ) => {
    const mountRef = useRef<HTMLDivElement>(null);
    const [contextLost, setContextLost] = useState(false);
    // 0 = full surface visible, 1 = neutral white ground completely transparent (anomalies only)
    const [bgTransparency, setBgTransparency] = useState<number>(0);
    const [hoverTip, setHoverTip] = useState<{
      anomaly: DetectedAnomaly;
      px: number;
      py: number;
    } | null>(null);

    useEffect(() => {
      if (!showAnomalyOverlays) {
        setHoverTip(null);
      }
    }, [showAnomalyOverlays]);

    const engineRef = useRef<{
      scene: THREE.Scene;
      camera: THREE.OrthographicCamera;
      renderer: THREE.WebGLRenderer;
      terrainGroup: THREE.Group;
      surfaceMesh: THREE.Mesh | null;
      target: THREE.Vector3;
      requestRender: () => void;
      frustumSize: number;
      disposeScene: () => void;
    } | null>(null);

    const latestPropsRef = useRef({
      grid,
      anomalies,
      selectedAnomalyId,
      showAnomalyOverlays,
      colorRamp,
      showContours,
      removeAxes,
      exaggeration,
      bgTransparency,
    });
    latestPropsRef.current = {
      grid,
      anomalies,
      selectedAnomalyId,
      showAnomalyOverlays,
      colorRamp,
      showContours,
      removeAxes,
      exaggeration,
      bgTransparency,
    };

    const onSelectRef = useRef(onSelectAnomaly);
    onSelectRef.current = onSelectAnomaly;

    const handleResetCamera = () => {
      const eng = engineRef.current;
      if (!eng) return;
      eng.target.set(0, 0, 0);
      eng.camera.up.set(0, 1, 0);
      eng.camera.position.set(15.5, 13.0, 15.5);
      eng.camera.lookAt(eng.target);
      eng.camera.zoom = 1.08;
      eng.camera.updateProjectionMatrix();
      eng.requestRender();
    };

    useImperativeHandle(ref, () => ({
      resetCamera: handleResetCamera,
      exportHighResPng: (filename: string) => {
        const eng = engineRef.current;
        const { grid: g, colorRamp: ramp, removeAxes: noAxes } = latestPropsRef.current;
        if (!eng || !g) return;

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

        if (!noAxes) {
          ctx.fillStyle = 'rgba(7, 9, 14, 0.78)';
          ctx.fillRect(48, 40, 740, 96);
          ctx.strokeStyle = 'rgba(51, 65, 85, 0.9)';
          ctx.lineWidth = 2;
          ctx.strokeRect(48, 40, 740, 96);

          ctx.fillStyle = '#f8fafc';
          ctx.font = '700 30px "Plus Jakarta Sans", sans-serif';
          ctx.fillText(`3D IZOMETRIK PERSPEKTIF · ${g.label.toUpperCase()}`, 72, 82);

          const decimals = g.bounds.unit === 'Δm' ? 4 : 2;
          ctx.fillStyle = '#38bdf8';
          ctx.font = '500 22px "JetBrains Mono", monospace';
          ctx.fillText(
            `MIN: ${g.bounds.displayMinZ.toFixed(decimals)} ${g.bounds.unit}   MAX: ${g.bounds.displayMaxZ.toFixed(decimals)} ${g.bounds.unit}   Δ: ${(
              g.bounds.displayMaxZ - g.bounds.displayMinZ
            ).toFixed(decimals)} ${g.bounds.unit}`,
            72,
            118
          );

          const barX = exportW - 195;
          const barY = 180;
          const barW = 34;
          const barH = 560;
          for (let y = 0; y < barH; y++) {
            const t = 1 - y / (barH - 1);
            const [r, gr, b] = sampleColorRamp(t, ramp);
            ctx.fillStyle = `rgb(${r},${gr},${b})`;
            ctx.fillRect(barX, barY + y, barW, 2);
          }
          ctx.strokeStyle = '#64748b';
          ctx.strokeRect(barX, barY, barW, barH);
          ctx.fillStyle = '#e2e8f0';
          ctx.font = '500 20px "JetBrains Mono", monospace';
          for (let i = 0; i <= 4; i++) {
            const frac = i / 4;
            const zVal = g.bounds.displayMinZ + frac * (g.bounds.displayMaxZ - g.bounds.displayMinZ);
            const py = barY + (1 - frac) * barH;
            ctx.fillText(`${zVal.toFixed(decimals)} ${g.bounds.unit}`, barX + barW + 12, py + 7);
          }
        }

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
    }));

    // Initialize WebGL + rock-solid unrestricted 360° Quaternion Arcball rotation
    useEffect(() => {
      const container = mountRef.current;
      if (!container) return;

      const width = container.clientWidth || 800;
      const height = container.clientHeight || 520;
      const frustumSize = 16.0;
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
        250
      );
      camera.up.set(0, 1, 0);
      camera.position.set(15.5, 13.0, 15.5);
      camera.lookAt(target);
      camera.zoom = 1.08;
      camera.updateProjectionMatrix();

      const renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        preserveDrawingBuffer: true,
      });
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.08;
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

      // Omnidirectional lighting so top AND underside relief look vivid during 360° flips
      const hemi = new THREE.HemisphereLight(0xe0f2fe, 0xcbd5e1, 1.05);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xfff1dd, 1.35);
      keyLight.position.set(14, 22, 12);
      scene.add(keyLight);

      const rimLight = new THREE.DirectionalLight(0x38bdf8, 0.65);
      rimLight.position.set(-14, 10, -14);
      scene.add(rimLight);

      const underLight = new THREE.DirectionalLight(0xf1f5f9, 1.05);
      underLight.position.set(-8, -22, 10);
      scene.add(underLight);

      const terrainGroup = new THREE.Group();
      scene.add(terrainGroup);

      let frameId = 0;
      let dirty = true;
      let velYaw = 0;
      let velPitch = 0;

      const applyArcballDelta = (dx: number, dy: number) => {
        const w = Math.max(200, dom.clientWidth || 800);
        const h = Math.max(200, dom.clientHeight || 600);
        const rotScale = (Math.PI * 1.9) / Math.min(w, h);
        const yawAngle = -dx * rotScale;
        const pitchAngle = -dy * rotScale;

        const offset = camera.position.clone().sub(target);
        const forward = offset.clone().negate().normalize();
        const right = new THREE.Vector3().crossVectors(forward, camera.up).normalize();
        const upAxis = new THREE.Vector3().crossVectors(right, forward).normalize();

        const qYaw = new THREE.Quaternion().setFromAxisAngle(upAxis, yawAngle);
        const qPitch = new THREE.Quaternion().setFromAxisAngle(right, pitchAngle);
        const qCombined = qYaw.multiply(qPitch);

        offset.applyQuaternion(qCombined);
        camera.up.applyQuaternion(qCombined).normalize();
        camera.position.copy(target).add(offset);
        camera.lookAt(target);
      };

      const renderLoop = () => {
        frameId = requestAnimationFrame(renderLoop);
        if (Math.abs(velYaw) > 0.02 || Math.abs(velPitch) > 0.02) {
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

      const clearGroup = (grp: THREE.Group) => {
        while (grp.children.length > 0) {
          const child = grp.children[0];
          grp.remove(child);
          child.traverse((obj) => {
            if ((obj as THREE.Mesh).geometry) {
              (obj as THREE.Mesh).geometry.dispose();
            }
            const mat = (obj as THREE.Mesh).material;
            if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
            else if (mat) mat.dispose();
          });
        }
      };

      const raycaster = new THREE.Raycaster();
      const pointerNdc = new THREE.Vector2();

      const pickAnomalyFromPointer = (ev: PointerEvent) => {
        if (!latestPropsRef.current.showAnomalyOverlays) return null;
        const eng = engineRef.current;
        if (!eng || !eng.surfaceMesh) return null;
        const rect = dom.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return null;
        pointerNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
        pointerNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
        raycaster.setFromCamera(pointerNdc, camera);
        const hits = raycaster.intersectObject(eng.surfaceMesh, false);
        if (hits.length === 0) return null;
        const pt = hits[0].point;
        const u = pt.x / 10.0 + 0.5;
        const v = 0.5 - pt.z / 10.0;
        const found = hitTestAnomalyAtNormalized(latestPropsRef.current.anomalies, u, v);
        if (!found) return null;
        return {
          anomaly: found,
          px: ev.clientX - rect.left,
          py: ev.clientY - rect.top,
        };
      };

      // Unified Pointer Arcball + Pinch Zoom + Hover Pick (never freezes during rotation)
      const activePointers = new Map<number, { x: number; y: number }>();
      let dragMode: 'none' | 'rotate' | 'pan' = 'none';
      let downX = 0;
      let downY = 0;
      let lastX = 0;
      let lastY = 0;
      let lastPinchDist = 0;
      let movedDist = 0;

      const handlePointerDown = (ev: PointerEvent) => {
        activePointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
        try {
          dom.setPointerCapture(ev.pointerId);
        } catch {
          // ignore capture error
        }

        if (activePointers.size === 1) {
          dragMode = ev.button === 2 || ev.shiftKey ? 'pan' : 'rotate';
          downX = ev.clientX;
          downY = ev.clientY;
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
            const w = Math.max(200, dom.clientWidth || 800);
            const h = Math.max(200, dom.clientHeight || 600);
            const panScale = (frustumSize / camera.zoom) / h;
            const forward = target.clone().sub(camera.position).normalize();
            const right = new THREE.Vector3().crossVectors(forward, camera.up).normalize();
            const up = new THREE.Vector3().crossVectors(right, forward).normalize();
            const delta = right
              .multiplyScalar(-dx * panScale * (w / w))
              .add(up.multiplyScalar(dy * panScale));
            camera.position.add(delta);
            target.add(delta);
            camera.lookAt(target);
            requestRender();
          }
          return;
        }

        // Hover anomaly pick ONLY when not dragging
        setHoverTip(pickAnomalyFromPointer(ev));
      };

      const handlePointerUp = (ev: PointerEvent) => {
        const wasSingleClick = activePointers.size === 1 && movedDist < 5 && ev.button === 0;
        activePointers.delete(ev.pointerId);
        try {
          if (dom.hasPointerCapture(ev.pointerId)) {
            dom.releasePointerCapture(ev.pointerId);
          }
        } catch {
          // ignore
        }
        if (activePointers.size === 0) {
          dragMode = 'none';
          lastPinchDist = 0;
          dom.style.cursor = 'grab';
        }
        if (wasSingleClick) {
          const hit = pickAnomalyFromPointer(ev);
          if (hit && onSelectRef.current) {
            onSelectRef.current(hit.anomaly);
          }
        }
      };

      const handlePointerLeave = () => {
        if (activePointers.size === 0) {
          setHoverTip(null);
        }
      };

      const handleWheel = (ev: WheelEvent) => {
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.1 : 0.91;
        camera.zoom = Math.max(0.35, Math.min(6.0, camera.zoom * factor));
        camera.updateProjectionMatrix();
        requestRender();
      };

      const handleContextMenu = (ev: MouseEvent) => {
        ev.preventDefault();
      };

      dom.addEventListener('pointerdown', handlePointerDown);
      dom.addEventListener('pointermove', handlePointerMove);
      dom.addEventListener('pointerup', handlePointerUp);
      dom.addEventListener('pointercancel', handlePointerUp);
      dom.addEventListener('pointerleave', handlePointerLeave);
      dom.addEventListener('wheel', handleWheel, { passive: false });
      dom.addEventListener('contextmenu', handleContextMenu);

      // Suppress unused warning on downX/downY while keeping click distance accurate
      void downX;
      void downY;

      engineRef.current = {
        scene,
        camera,
        renderer,
        terrainGroup,
        surfaceMesh: null,
        target,
        requestRender,
        frustumSize,
        disposeScene: () => {
          clearGroup(terrainGroup);
          if (engineRef.current) engineRef.current.surfaceMesh = null;
        },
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
        clearGroup(terrainGroup);
        renderer.dispose();
        engineRef.current = null;
      };
    }, []);

    // Rebuild pure floating open-air 3D relief (ZERO grey side skirts or grey bottom block!)
    useEffect(() => {
      const eng = engineRef.current;
      if (!eng) return;

      eng.disposeScene();
      if (!grid) {
        eng.requestRender();
        return;
      }

      const { bounds } = grid;
      const { displayMinZ, displayMaxZ, unit } = bounds;
      const spanZ = Math.max(1e-7, displayMaxZ - displayMinZ);
      const sizeXZ = 10.0;
      const maxHeight = 3.4 * exaggeration;

      const mCols = 220;
      const mRows = 220;
      const { zField } = getBicubicUpsampledField(grid, mCols, mRows, false);
      const sampleAt = (mr: number, mc: number) => {
        return zField[(mRows - 1 - mr) * mCols + mc];
      };

      const geo = new THREE.BufferGeometry();
      const vertexCount = mRows * mCols;
      const positions = new Float32Array(vertexCount * 3);
      const colors = new Float32Array(vertexCount * 4);

      const isAnomalyGrid = unit === 'Δm';
      const neutralRef = isAnomalyGrid
        ? displayMinZ < 0 && displayMaxZ > 0
          ? 0
          : displayMaxZ
        : bounds.meanZ;

      const computeAlphaForVal = (val: number, tNorm: number) => {
        if (bgTransparency <= 0.01) return 1.0;
        if (isAnomalyGrid && colorRamp === 'surfer') {
          // Spektrum 1: charcoal/black/red anomalies sit at t <= 0.96; fade strictly into top neon green background (0.968..0.984)
          const bgMask = smoothstep(0.968, 0.984, tNorm);
          const anomalyMask = 1 - bgMask;
          return Math.max(0, Math.min(1, anomalyMask + bgMask * (1 - bgTransparency)));
        }
        if (isAnomalyGrid && colorRamp === 'surfer2') {
          const bgMask = smoothstep(0.88, 0.975, tNorm);
          const anomalyMask = 1 - bgMask;
          return Math.max(0, Math.min(1, anomalyMask + bgMask * (1 - bgTransparency)));
        }
        const dev = Math.abs(val - neutralRef) / spanZ;
        const anomalyMask = isAnomalyGrid
          ? smoothstep(0.035, 0.14, dev)
          : smoothstep(0.18, 0.42, dev);
        return Math.max(0, Math.min(1, anomalyMask + (1 - anomalyMask) * (1 - bgTransparency)));
      };

      for (let r = 0; r < mRows; r++) {
        const zWorld = (0.5 - r / (mRows - 1)) * sizeXZ;
        for (let c = 0; c < mCols; c++) {
          const xWorld = (c / (mCols - 1) - 0.5) * sizeXZ;
          const val = sampleAt(r, c);
          const t = Math.max(0, Math.min(1, (val - displayMinZ) / spanZ));
          const yWorld = (t - 0.5) * maxHeight;

          const idx = r * mCols + c;
          positions[idx * 3] = xWorld;
          positions[idx * 3 + 1] = yWorld;
          positions[idx * 3 + 2] = zWorld;

          const [cr, cg, cb] = sampleColorRamp(t, colorRamp);
          colors[idx * 4] = cr / 255;
          colors[idx * 4 + 1] = cg / 255;
          colors[idx * 4 + 2] = cb / 255;
          colors[idx * 4 + 3] = computeAlphaForVal(val, t);
        }
      }

      const indices: number[] = [];
      for (let r = 0; r < mRows - 1; r++) {
        for (let c = 0; c < mCols - 1; c++) {
          const a = r * mCols + c;
          const b = r * mCols + (c + 1);
          const d = (r + 1) * mCols + c;
          const e = (r + 1) * mCols + (c + 1);
          indices.push(a, b, e);
          indices.push(a, e, d);
        }
      }

      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 4));
      geo.setIndex(indices);
      geo.computeVertexNormals();

      const surfMat = new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.48,
        metalness: 0.06,
        side: THREE.DoubleSide,
        transparent: bgTransparency > 0.01,
        alphaTest: bgTransparency > 0.01 ? 0.08 : 0,
      });
      const surfaceMesh = new THREE.Mesh(geo, surfMat);
      eng.surfaceMesh = surfaceMesh;
      eng.terrainGroup.add(surfaceMesh);

      const smoothContours = showContours ? getSmoothDisplayContours(grid, zField, mCols, mRows) : [];
      if (showContours && smoothContours.length > 0) {
        const linePts: number[] = [];
        for (const contour of smoothContours) {
          const tLevel = Math.max(0, Math.min(1, (contour.level - displayMinZ) / spanZ));
          const alphaC = computeAlphaForVal(contour.level, tLevel);
          if (bgTransparency > 0.55 && alphaC < 0.2) continue;
          const yLift = (tLevel - 0.5) * maxHeight + 0.025;
          for (const [u1, v1, u2, v2] of contour.segments) {
            linePts.push(
              (u1 - 0.5) * sizeXZ, yLift, (0.5 - v1) * sizeXZ,
              (u2 - 0.5) * sizeXZ, yLift, (0.5 - v2) * sizeXZ
            );
          }
        }
        if (linePts.length > 0) {
          const contourGeo = new THREE.BufferGeometry();
          contourGeo.setAttribute('position', new THREE.Float32BufferAttribute(linePts, 3));
          const contourMat = new THREE.LineBasicMaterial({
            color: 0x0b0f19,
            transparent: true,
            opacity: 0.72,
          });
          eng.terrainGroup.add(new THREE.LineSegments(contourGeo, contourMat));
        }
      }

      // Render 3D anomaly beacons & depth labels strictly when Veri Paneli is open
      if (showAnomalyOverlays && anomalies.length > 0) {
        for (const a of anomalies) {
          const isSel = a.id === selectedAnomalyId;
          const ax = (a.u - 0.5) * sizeXZ;
          const az = (0.5 - a.v) * sizeXZ;
          const rIdx = Math.min(mRows - 1, Math.max(0, Math.round(a.v * (mRows - 1))));
          const cIdx = Math.min(mCols - 1, Math.max(0, Math.round(a.u * (mCols - 1))));
          const val = sampleAt(rIdx, cIdx);
          const tVal = Math.max(0, Math.min(1, (val - displayMinZ) / spanZ));
          const ay = (tVal - 0.5) * maxHeight;
          const pinColor = isSel ? 0xfacc15 : 0x22d3ee;
          const pinHeight = isSel ? 1.15 : 0.78;

          const stemGeo = new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(ax, ay, az),
            new THREE.Vector3(ax, ay + pinHeight, az),
          ]);
          const stemMat = new THREE.LineBasicMaterial({ color: pinColor });
          eng.terrainGroup.add(new THREE.Line(stemGeo, stemMat));

          const headGeo = new THREE.SphereGeometry(isSel ? 0.14 : 0.1, 14, 14);
          const headMat = new THREE.MeshBasicMaterial({ color: pinColor });
          const headMesh = new THREE.Mesh(headGeo, headMat);
          headMesh.position.set(ax, ay + pinHeight, az);
          eng.terrainGroup.add(headMesh);

          const lblCanvas = document.createElement('canvas');
          lblCanvas.width = 256;
          lblCanvas.height = 64;
          const lctx = lblCanvas.getContext('2d');
          if (lctx) {
            lctx.clearRect(0, 0, 256, 64);
            lctx.fillStyle = 'rgba(7, 9, 14, 0.86)';
            lctx.fillRect(16, 12, 224, 40);
            lctx.strokeStyle = isSel ? 'rgba(250, 204, 21, 0.95)' : 'rgba(34, 211, 238, 0.85)';
            lctx.lineWidth = 3;
            lctx.strokeRect(16, 12, 224, 40);
            lctx.fillStyle = isSel ? '#fde047' : '#e0f2fe';
            lctx.font = '700 22px "JetBrains Mono", monospace';
            lctx.textAlign = 'center';
            lctx.textBaseline = 'middle';
            lctx.fillText(`${a.id} ${a.depthM.toFixed(1)}m`, 128, 33);
            const tex = new THREE.CanvasTexture(lblCanvas);
            tex.colorSpace = THREE.SRGBColorSpace;
            const spriteMat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
            const sprite = new THREE.Sprite(spriteMat);
            sprite.position.set(ax, ay + pinHeight + 0.42, az);
            sprite.scale.set(1.9, 0.48, 1);
            sprite.renderOrder = 60;
            eng.terrainGroup.add(sprite);
          }
        }
      }

      eng.requestRender();
    }, [grid, anomalies, selectedAnomalyId, showAnomalyOverlays, colorRamp, showContours, removeAxes, exaggeration, bgTransparency]);

    const anomaliesOnly = bgTransparency >= 0.98;

    return (
      <div className="relative flex-1 w-full h-full min-h-[380px] bg-[#07090e] overflow-hidden">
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
            <p className="text-sm font-medium text-slate-300">3D Görünüm Hazır</p>
            <p className="text-xs text-slate-500 mt-1 max-w-md">
              Oluşturulan yüzeyler burada etrafı açık 3 boyutlu katman olarak görüntülenir, her yöne tam tur döndürülür ve 2400×1800 PNG olarak dışa aktarılır.
            </p>
          </div>
        )}

        {contextLost && (
          <div className="absolute inset-0 z-20 flex items-center justify-center bg-[#07090e]/95 text-sm text-amber-400">
            WebGL bağlamı yeniden başlatılıyor...
          </div>
        )}

        {grid && (
          <>
            {/* Top-left 2B Katman Önizleme (synchronized with active 3D layer, palette, contours & anomaly) */}
            {show2DInset && (
              <div className="hidden sm:block absolute top-3 left-3 z-10">
                <Layer2DInsetCard
                  grid={grid}
                  anomalies={anomalies}
                  selectedAnomalyId={selectedAnomalyId}
                  showAnomalyOverlays={showAnomalyOverlays}
                  onSelectAnomaly={onSelectAnomaly}
                  paletteId={colorRamp}
                  showContours={showContours}
                />
              </div>
            )}

            {/* Top-right 3D Controls: Background Transparency / Anomalies-Only + Reset Camera */}
            <div className="absolute top-2.5 right-2.5 sm:top-3 sm:right-3 z-10 max-w-[calc(100%-20px)] sm:max-w-[calc(100%-200px)] flex flex-wrap items-center justify-end gap-1.5 sm:gap-2">
              <div className="flex items-center gap-1.5 sm:gap-2 rounded-lg bg-[#0b0e17]/95 border border-slate-800 px-2 sm:px-2.5 py-1.5 shadow-lg">
                <span className="text-[11px] text-slate-400 whitespace-nowrap">Şeffaflık</span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={bgTransparency}
                  onChange={(e) => setBgTransparency(parseFloat(e.target.value))}
                  aria-label="3D Zemin Şeffaflığı"
                  className="w-14 sm:w-20 accent-cyan-400 cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => setBgTransparency(anomaliesOnly ? 0 : 1)}
                  title="Beyaz zemini kaldırıp sadece anomalileri göster"
                  className={`flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    anomaliesOnly
                      ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/50'
                      : 'bg-slate-800 text-slate-300 border border-slate-700 hover:text-white'
                  }`}
                >
                  {anomaliesOnly ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                  <span>Sadece Anomaliler</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleResetCamera}
                className="flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg bg-[#0b0e17]/95 border border-slate-800 hover:border-slate-700 text-[11px] sm:text-xs font-medium text-slate-200 transition-colors cursor-pointer whitespace-nowrap shadow-lg"
              >
                <RotateCcw className="w-3.5 h-3.5 text-cyan-400" />
                İzometrik Açıya Dön
              </button>
            </div>

            <div className="hidden sm:block absolute bottom-3 left-3 z-10 bg-[#0b0e17]/95 border border-slate-800 rounded-lg px-3 py-1.5 text-xs text-slate-400 pointer-events-none">
              360° Tam Tur Döndür: Sürükle · Anomali Üzerine Gel: Derinlik & Yorum · Yakınlaştır: Kaydır
            </div>
          </>
        )}
      </div>
    );
  }
);
Isometric3DVisualizer.displayName = 'Isometric3DVisualizer';
