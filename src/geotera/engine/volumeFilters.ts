import { ColorRampId, VolumeFilterId, VoxlerPaletteId } from '../types/geo';
import { sampleColorRamp, sampleColorRampAlpha } from './surferPipeline';
import { AK_PALETTE_META, AK_RAMP_IDS, type AkRampId } from './akColorScales';
import type { SubsurfaceVolume } from './voxelVolume';

export const SPECIAL_4D_FILTERS: ReadonlyArray<VolumeFilterId> = [
  'Çekirdek İzolasyonu (İzole 4D)',
  'Boşluk İzolasyonu (Void Core)',
  'Yoğun Yapı / Metal İzolasyonu',
  'Metal Filtresi (Sadece Metaller)',
  'Tünel / Koridor Hattı (Ridge)',
  'Yapısal Kenar (Tilt Türevi)',
  'Analitik Sinyal 3D',
  'Derinlik Telafisi (AGC)',
];

export const MATH_3D_FILTERS: ReadonlyArray<VolumeFilterId> = [
  'Average (rectangular)',
  'Average (spherical)',
  'Bounding',
  'Brightness & Contrast',
  'Central Moment',
  'Coefficient of Variation',
  'Distance',
  'Distance (inverse)',
  "Distance 'Inf Norm'",
  'Gamma Correction',
  'Gauss',
  'Histogram Equalization',
  'Interquartile Range',
  'Laplacian Edge Detect',
  'Maximum (dilation)',
  'Mean Removal',
  'Median',
  'Median Difference',
  'Minimum (erosion)',
  'Prewitt',
  'Quartile (lower)',
  'Quartile (upper)',
  'Range',
  'Rank',
  'Sobel Max',
  'Sobel Norm',
  'Standard Deviation',
  'Threshold Averaging',
  'Threshold Crossing',
  'Unsharp Mask',
  'Zero Crossing',
];

export const VOLUME_FILTER_OPTIONS: ReadonlyArray<VolumeFilterId> = [
  'Nothing',
  ...SPECIAL_4D_FILTERS,
  ...MATH_3D_FILTERS,
];

type RGB = [number, number, number];

export interface VoxlerPaletteDef {
  id: VoxlerPaletteId;
  label: string;
  accentHex: number;
  swatchCss: string;
  stops?: Array<{ stop: number; color: RGB }>;
}

export const VOXLER_PALETTES: ReadonlyArray<VoxlerPaletteDef> = [
  {
    id: 'surfer',
    label: 'Spektrum 1',
    accentHex: 0x38bdf8,
    swatchCss:
      'linear-gradient(90deg,#ffffff 0%,#996633 4%,#000000 8%,#000000 12%,#ffffff 16%,#0000ff 20%,#0000ff 24%,#000000 28%,#000000 36%,#00ffff 40%,#00ffff 48%,#000000 52%,#66ffcc 56%,#66ffcc 60%,#ffff00 64%,#ffff00 68%,#ff9933 72%,#ff6633 76%,#ff0000 80%,#990000 84%,#990000 88%,#000000 92%,#191919 96%,#00ff00 100%)',
  },
  {
    id: 'surfer2',
    label: 'Spektrum 2',
    accentHex: 0x14afe6,
    swatchCss: 'linear-gradient(90deg,#14afe6,#101418,#d71818,#f8e022,#16c626,#e8eaec)',
  },
  ...AK_PALETTE_META,
  {
    id: 'topo',
    label: 'Topoğrafik',
    accentHex: 0x86b860,
    swatchCss: 'linear-gradient(90deg,#16445c,#308066,#86b860,#dec676,#a8704a)',
  },
  {
    id: 'thermal',
    label: 'Termal',
    accentHex: 0xf58a24,
    swatchCss: 'linear-gradient(90deg,#0d0834,#62127c,#c0365c,#f58a24,#fcf8a8)',
  },
  {
    id: 'relief',
    label: 'Okyanus / Raliyef',
    accentHex: 0x06b6d4,
    swatchCss: 'linear-gradient(90deg,#0f172a,#06b6d4,#10b981,#f59e0b,#f8fafc)',
  },
  {
    id: 'gold',
    label: 'Altın / Amber',
    accentHex: 0xfacc15,
    swatchCss: 'linear-gradient(90deg,#1c1917,#92400e,#d97706,#facc15,#fef9c3)',
    stops: [
      { stop: 0.0, color: [28, 25, 23] },
      { stop: 0.28, color: [146, 64, 14] },
      { stop: 0.56, color: [217, 119, 6] },
      { stop: 0.82, color: [250, 204, 21] },
      { stop: 1.0, color: [254, 249, 195] },
    ],
  },
  {
    id: 'crimson',
    label: 'Kızıl / Magma',
    accentHex: 0xf43f5e,
    swatchCss: 'linear-gradient(90deg,#18181b,#881337,#e11d48,#fb7185,#ffe4e6)',
    stops: [
      { stop: 0.0, color: [24, 24, 27] },
      { stop: 0.28, color: [136, 19, 55] },
      { stop: 0.56, color: [225, 29, 72] },
      { stop: 0.82, color: [251, 113, 133] },
      { stop: 1.0, color: [255, 228, 230] },
    ],
  },
  {
    id: 'emerald',
    label: 'Zümrüt Yeşil',
    accentHex: 0x34d399,
    swatchCss: 'linear-gradient(90deg,#06281e,#065f46,#10b981,#6ee7b7,#ecfdf5)',
    stops: [
      { stop: 0.0, color: [6, 40, 30] },
      { stop: 0.28, color: [6, 95, 70] },
      { stop: 0.56, color: [16, 185, 129] },
      { stop: 0.82, color: [110, 231, 183] },
      { stop: 1.0, color: [236, 253, 245] },
    ],
  },
  {
    id: 'ice',
    label: 'Buz / Siyan',
    accentHex: 0x22d3ee,
    swatchCss: 'linear-gradient(90deg,#082f49,#0369a1,#06b6d4,#67e8f9,#ecfeff)',
    stops: [
      { stop: 0.0, color: [8, 47, 73] },
      { stop: 0.28, color: [3, 105, 161] },
      { stop: 0.56, color: [6, 182, 212] },
      { stop: 0.82, color: [103, 232, 249] },
      { stop: 1.0, color: [236, 254, 255] },
    ],
  },
  {
    id: 'violet',
    label: 'Mor / Spektral',
    accentHex: 0xa78bfa,
    swatchCss: 'linear-gradient(90deg,#1e1b4b,#5b21b6,#8b5cf6,#c4b5fd,#f5f3ff)',
    stops: [
      { stop: 0.0, color: [30, 27, 75] },
      { stop: 0.28, color: [91, 33, 182] },
      { stop: 0.56, color: [139, 92, 246] },
      { stop: 0.82, color: [196, 181, 253] },
      { stop: 1.0, color: [245, 243, 255] },
    ],
  },
];

export function sampleVoxlerColor(t: number, palette: VoxlerPaletteId): RGB {
  if (
    palette === 'surfer' ||
    palette === 'surfer2' ||
    palette === 'topo' ||
    palette === 'thermal' ||
    palette === 'relief' ||
    (AK_RAMP_IDS as ReadonlyArray<string>).includes(palette)
  ) {
    return sampleColorRamp(t, palette as ColorRampId);
  }
  const def = VOXLER_PALETTES.find((p) => p.id === palette);
  const stops = def?.stops;
  if (!stops || stops.length === 0) return sampleColorRamp(t, 'surfer');

  const clamped = Math.max(0, Math.min(1, t));
  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (clamped >= a.stop && clamped <= b.stop) {
      const f = (clamped - a.stop) / Math.max(1e-6, b.stop - a.stop);
      return [
        Math.round(a.color[0] + (b.color[0] - a.color[0]) * f),
        Math.round(a.color[1] + (b.color[1] - a.color[1]) * f),
        Math.round(a.color[2] + (b.color[2] - a.color[2]) * f),
      ];
    }
  }
  return stops[stops.length - 1].color;
}

export function sampleVoxlerColorAlpha(t: number, palette: VoxlerPaletteId): number {
  if (palette === 'surfer' || palette === ('ak1' satisfies AkRampId)) {
    return sampleColorRampAlpha(t, palette as ColorRampId);
  }
  return 1.0;
}

export function getPaletteAccentHex(palette: VoxlerPaletteId): number {
  return VOXLER_PALETTES.find((p) => p.id === palette)?.accentHex ?? 0x38bdf8;
}

/**
 * Applies any of the 32 Voxler 3D Grid Filters from the reference list
 * deterministically to a SubsurfaceVolume lattice, recomputing 3D gradients.
 */
export function applyVolumeFilter(
  vol: SubsurfaceVolume,
  filterId: VolumeFilterId
): SubsurfaceVolume {
  if (filterId === 'Nothing') return vol;

  const { nx, ny, nz, values } = vol;
  const total = nx * ny * nz;
  const out = new Float32Array(total);
  const strideZ = ny * nx;

  const at = (x: number, y: number, z: number): number => {
    const cx = x < 0 ? 0 : x >= nx ? nx - 1 : x;
    const cy = y < 0 ? 0 : y >= ny ? ny - 1 : y;
    const cz = z < 0 ? 0 : z >= nz ? nz - 1 : z;
    return values[cz * strideZ + cy * nx + cx];
  };

  // Precompute global histogram equalization LUT if selected
  if (filterId === 'Histogram Equalization') {
    const bins = 256;
    const hist = new Int32Array(bins);
    for (let i = 0; i < total; i++) {
      const b = Math.max(0, Math.min(bins - 1, Math.floor((values[i] * 0.5 + 0.5) * (bins - 1))));
      hist[b]++;
    }
    const cdf = new Float32Array(bins);
    let acc = 0;
    for (let b = 0; b < bins; b++) {
      acc += hist[b];
      cdf[b] = acc / total;
    }
    for (let i = 0; i < total; i++) {
      const b = Math.max(0, Math.min(bins - 1, Math.floor((values[i] * 0.5 + 0.5) * (bins - 1))));
      out[i] = cdf[b] * 2 - 1;
    }
  } else if (filterId === 'Brightness & Contrast') {
    for (let i = 0; i < total; i++) {
      out[i] = Math.tanh(values[i] * 2.1);
    }
  } else if (filterId === 'Gamma Correction') {
    for (let i = 0; i < total; i++) {
      const v = values[i];
      out[i] = Math.sign(v) * Math.pow(Math.abs(v), 0.58);
    }
  } else if (filterId === 'Çekirdek İzolasyonu (İzole 4D)') {
    // Smooth outer halo envelope while preserving crisp multi-lobed detail inside high-intensity cores
    const tmp = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const v = values[i];
      const av = Math.abs(v);
      tmp[i] = av > 0.035 ? Math.sign(v) * Math.min(1, Math.pow((av - 0.035) * 1.32, 0.84)) : 0;
    }
    const atTmp = (x: number, y: number, z: number): number => {
      const cx = x < 0 ? 0 : x >= nx ? nx - 1 : x;
      const cy = y < 0 ? 0 : y >= ny ? ny - 1 : y;
      const cz = z < 0 ? 0 : z >= nz ? nz - 1 : z;
      return tmp[cz * strideZ + cy * nx + cx];
    };
    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          let wSum = 0;
          let acc = 0;
          for (let dz = -1; dz <= 1; dz++) {
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                const d2 = dx * dx + dy * dy + dz * dz;
                const w = d2 === 0 ? 4 : d2 === 1 ? 2 : d2 === 2 ? 1 : 0.5;
                acc += atTmp(x + dx, y + dy, z + dz) * w;
                wSum += w;
              }
            }
          }
          const idx = z * strideZ + y * nx + x;
          const smoothed = acc / wSum;
          const sharp = tmp[idx];
          const coreBlend = Math.max(0, Math.min(1, (Math.abs(sharp) - 0.28) / 0.42));
          out[idx] = smoothed * (1 - coreBlend * 0.55) + sharp * (coreBlend * 0.55);
        }
      }
    }
  } else if (filterId === 'Boşluk İzolasyonu (Void Core)') {
    for (let i = 0; i < total; i++) {
      const v = values[i];
      out[i] = v < -0.04 ? -Math.min(1, Math.pow(-v * 1.38, 0.72)) : 0;
    }
  } else if (
    filterId === 'Yoğun Yapı / Metal İzolasyonu' ||
    filterId === 'Metal Filtresi (Sadece Metaller)'
  ) {
    for (let i = 0; i < total; i++) {
      const v = values[i];
      out[i] = v > 0.04 ? Math.min(1, Math.pow(v * 1.48, 0.72)) : 0;
    }
  } else if (filterId === 'Derinlik Telafisi (AGC)') {
    for (let z = 0; z < nz; z++) {
      const w = z / Math.max(1, nz - 1);
      const gain = 1.0 + 1.65 * Math.pow(w, 1.15);
      const sliceOff = z * strideZ;
      let sumSq = 0;
      for (let k = 0; k < strideZ; k++) {
        const v = values[sliceOff + k];
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / Math.max(1, strideZ));
      const normFactor = Math.min(2.6, Math.max(0.85, 0.24 / Math.max(0.05, rms)));
      const effGain = 0.55 * gain + 0.45 * normFactor;
      for (let k = 0; k < strideZ; k++) {
        out[sliceOff + k] = Math.tanh(values[sliceOff + k] * effGain * 1.25);
      }
    }
  } else if (filterId === 'Yapısal Kenar (Tilt Türevi)') {
    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const idx = z * strideZ + y * nx + x;
          const center = values[idx];
          const gx = (at(x + 1, y, z) - at(x - 1, y, z)) * 0.5;
          const gy = (at(x, y + 1, z) - at(x, y - 1, z)) * 0.5;
          const gz = (at(x, y, z + 1) - at(x, y, z - 1)) * 0.5;
          const horizGrad = Math.hypot(gx, gy);
          const tilt = Math.atan2(Math.abs(gz) + Math.abs(center) * 0.35, horizGrad + 0.035) / (Math.PI * 0.5);
          const polarity = Math.abs(center) > 0.025 ? Math.sign(center) : Math.sign(gz || center);
          out[idx] = Math.max(-1, Math.min(1, polarity * Math.pow(tilt, 0.88) * (Math.abs(center) > 0.015 ? 1 : 0.25)));
        }
      }
    }
  } else if (filterId === 'Analitik Sinyal 3D') {
    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const idx = z * strideZ + y * nx + x;
          const center = values[idx];
          const gx = (at(x + 1, y, z) - at(x - 1, y, z)) * 0.5;
          const gy = (at(x, y + 1, z) - at(x, y - 1, z)) * 0.5;
          const gz = (at(x, y, z + 1) - at(x, y, z - 1)) * 0.5;
          const mag3D = Math.hypot(gx, gy, gz);
          out[idx] = Math.min(1, Math.tanh(mag3D * 3.1 + Math.abs(center) * 0.45));
        }
      }
    }
  } else if (filterId === 'Tünel / Koridor Hattı (Ridge)') {
    // 4-axis directional Hessian ridge coherence across XY + vertical continuity
    const dirs: Array<[number, number]> = [
      [1, 0],
      [0, 1],
      [1, 1],
      [1, -1],
    ];
    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const idx = z * strideZ + y * nx + x;
          const c = values[idx];
          const absC = Math.abs(c);
          if (absC < 0.025) {
            out[idx] = 0;
            continue;
          }
          const sgn = Math.sign(c);
          let bestCrossCurv = 0;
          let minAlongCurv = Infinity;
          for (const [dx, dy] of dirs) {
            const p = Math.abs(at(x + dx, y + dy, z));
            const m = Math.abs(at(x - dx, y - dy, z));
            const p2 = Math.abs(at(x + 2 * dx, y + 2 * dy, z));
            const m2 = Math.abs(at(x - 2 * dx, y - 2 * dy, z));
            const drop = Math.max(0, absC - 0.5 * (p + m)) + 0.5 * Math.max(0, absC - 0.5 * (p2 + m2));
            if (drop > bestCrossCurv) bestCrossCurv = drop;
            const alongDiff = Math.abs(p - absC) + Math.abs(m - absC);
            if (alongDiff < minAlongCurv) minAlongCurv = alongDiff;
          }
          const zCoh = 0.5 * (Math.abs(at(x, y, z - 1)) + Math.abs(at(x, y, z + 1)));
          const anisotropy = Math.max(0, bestCrossCurv - 0.45 * minAlongCurv);
          const ridgeStrength = Math.min(1, anisotropy * 3.2 + Math.min(absC, zCoh) * 0.55);
          out[idx] = sgn * ridgeStrength;
        }
      }
    }
  } else {
    const nbr = new Float32Array(27);

    for (let z = 0; z < nz; z++) {
      for (let y = 0; y < ny; y++) {
        for (let x = 0; x < nx; x++) {
          const idx = z * strideZ + y * nx + x;
          const center = values[idx];

          // Fast 6-neighbor path for Laplacian
          if (filterId === 'Laplacian Edge Detect') {
            const sum6 =
              at(x - 1, y, z) +
              at(x + 1, y, z) +
              at(x, y - 1, z) +
              at(x, y + 1, z) +
              at(x, y, z - 1) +
              at(x, y, z + 1);
            out[idx] = Math.max(-1, Math.min(1, (6 * center - sum6) * 0.55));
            continue;
          }

          if (filterId === 'Prewitt') {
            const gx = at(x + 1, y, z) - at(x - 1, y, z);
            const gy = at(x, y + 1, z) - at(x, y - 1, z);
            const gz = at(x, y, z + 1) - at(x, y, z - 1);
            out[idx] = Math.min(1, Math.hypot(gx, gy, gz) * 1.15);
            continue;
          }

          if (filterId === 'Sobel Max' || filterId === 'Sobel Norm') {
            let sx = 0;
            let sy = 0;
            let sz = 0;
            for (let dz = -1; dz <= 1; dz++) {
              const wz = dz === 0 ? 2 : 1;
              for (let dy = -1; dy <= 1; dy++) {
                const wy = dy === 0 ? 2 : 1;
                sx += (at(x + 1, y + dy, z + dz) - at(x - 1, y + dy, z + dz)) * wy * wz;
              }
            }
            for (let dz = -1; dz <= 1; dz++) {
              const wz = dz === 0 ? 2 : 1;
              for (let dx = -1; dx <= 1; dx++) {
                const wx = dx === 0 ? 2 : 1;
                sy += (at(x + dx, y + 1, z + dz) - at(x + dx, y - 1, z + dz)) * wx * wz;
              }
            }
            for (let dy = -1; dy <= 1; dy++) {
              const wy = dy === 0 ? 2 : 1;
              for (let dx = -1; dx <= 1; dx++) {
                const wx = dx === 0 ? 2 : 1;
                sz += (at(x + dx, y + dy, z + 1) - at(x + dx, y + dy, z - 1)) * wx * wy;
              }
            }
            sx /= 16;
            sy /= 16;
            sz /= 16;
            out[idx] =
              filterId === 'Sobel Max'
                ? Math.min(1, Math.max(Math.abs(sx), Math.abs(sy), Math.abs(sz)) * 1.65)
                : Math.min(1, Math.hypot(sx, sy, sz) * 1.35);
            continue;
          }

          // Collect 27 neighborhood values for 3×3×3 filters
          let k = 0;
          let sum = 0;
          let wSum = 0;
          let wVal = 0;
          let minV = Infinity;
          let maxV = -Infinity;
          let rankCount = 0;
          let crossCount = 0;
          const thrSumTarget = 0.24;
          let tAvgSum = 0;
          let tAvgCount = 0;

          for (let dz = -1; dz <= 1; dz++) {
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = -1; dx <= 1; dx++) {
                const nv = at(x + dx, y + dy, z + dz);
                nbr[k++] = nv;
                sum += nv;
                if (nv < minV) minV = nv;
                if (nv > maxV) maxV = nv;
                if (nv <= center) rankCount++;
                if ((nv >= 0 && center < 0) || (nv < 0 && center >= 0)) crossCount++;
                if (Math.abs(nv - center) <= thrSumTarget) {
                  tAvgSum += nv;
                  tAvgCount++;
                }

                const d2 = dx * dx + dy * dy + dz * dz;
                if (filterId === 'Average (spherical)') {
                  if (d2 <= 2) {
                    wVal += nv;
                    wSum += 1;
                  }
                } else if (filterId === 'Gauss' || filterId === 'Unsharp Mask') {
                  const wg = Math.pow(0.5, d2);
                  wVal += nv * wg;
                  wSum += wg;
                } else if (filterId === 'Distance') {
                  const wd = 1 / (1 + Math.sqrt(d2));
                  wVal += nv * wd;
                  wSum += wd;
                } else if (filterId === 'Distance (inverse)') {
                  const wd = 1 / (d2 + 0.35);
                  wVal += nv * wd;
                  wSum += wd;
                } else if (filterId === "Distance 'Inf Norm'") {
                  const dInf = Math.max(Math.abs(dx), Math.abs(dy), Math.abs(dz));
                  const wd = 1 / (1 + dInf);
                  wVal += nv * wd;
                  wSum += wd;
                }
              }
            }
          }

          const mean = sum / 27;
          switch (filterId) {
            case 'Average (rectangular)':
              out[idx] = mean;
              break;
            case 'Average (spherical)':
            case 'Gauss':
            case 'Distance':
            case 'Distance (inverse)':
            case "Distance 'Inf Norm'":
              out[idx] = wSum > 0 ? wVal / wSum : center;
              break;
            case 'Unsharp Mask': {
              const blur = wSum > 0 ? wVal / wSum : center;
              out[idx] = Math.max(-1, Math.min(1, center + 1.4 * (center - blur)));
              break;
            }
            case 'Bounding':
              out[idx] = 0.5 * (maxV + minV);
              break;
            case 'Maximum (dilation)':
              out[idx] = maxV;
              break;
            case 'Minimum (erosion)':
              out[idx] = minV;
              break;
            case 'Range':
              out[idx] = Math.min(1, (maxV - minV) * 1.25);
              break;
            case 'Mean Removal':
              out[idx] = Math.max(-1, Math.min(1, (center - mean) * 1.9));
              break;
            case 'Rank':
              out[idx] = (rankCount / 27) * 2 - 1;
              break;
            case 'Threshold Averaging':
              out[idx] = tAvgCount > 0 ? tAvgSum / tAvgCount : center;
              break;
            case 'Threshold Crossing':
              out[idx] = Math.min(1, (crossCount / 26) * 1.8) * (Math.abs(center) > 0.08 ? 1 : 0.3);
              break;
            case 'Zero Crossing': {
              const hasPos = maxV > 0.04;
              const hasNeg = minV < -0.04;
              out[idx] = hasPos && hasNeg ? Math.min(1, (maxV - minV) * 1.15) : 0;
              break;
            }
            case 'Central Moment':
            case 'Standard Deviation':
            case 'Coefficient of Variation': {
              let sq = 0;
              for (let m = 0; m < 27; m++) {
                const diff = nbr[m] - mean;
                sq += diff * diff;
              }
              const variance = sq / 27;
              const std = Math.sqrt(variance);
              if (filterId === 'Central Moment') out[idx] = Math.min(1, variance * 6.5);
              else if (filterId === 'Standard Deviation') out[idx] = Math.min(1, std * 2.4);
              else out[idx] = Math.min(1, std / (Math.abs(mean) + 0.18));
              break;
            }
            case 'Median':
            case 'Median Difference':
            case 'Quartile (lower)':
            case 'Quartile (upper)':
            case 'Interquartile Range': {
              nbr.sort();
              const q1 = nbr[6];
              const med = nbr[13];
              const q3 = nbr[20];
              if (filterId === 'Median') out[idx] = med;
              else if (filterId === 'Median Difference') out[idx] = Math.max(-1, Math.min(1, (center - med) * 2.0));
              else if (filterId === 'Quartile (lower)') out[idx] = q1;
              else if (filterId === 'Quartile (upper)') out[idx] = q3;
              else out[idx] = Math.min(1, (q3 - q1) * 1.6);
              break;
            }
            default:
              out[idx] = center;
          }
        }
      }
    }
  }

  // Recompute minVal, maxVal & 3D central difference gradients on filtered values
  let minVal = Infinity;
  let maxVal = -Infinity;
  for (let i = 0; i < total; i++) {
    if (out[i] < minVal) minVal = out[i];
    if (out[i] > maxVal) maxVal = out[i];
  }

  const gradX = new Float32Array(total);
  const gradY = new Float32Array(total);
  const gradZ = new Float32Array(total);

  for (let z = 0; z < nz; z++) {
    const zm = Math.max(0, z - 1);
    const zp = Math.min(nz - 1, z + 1);
    for (let y = 0; y < ny; y++) {
      const ym = Math.max(0, y - 1);
      const yp = Math.min(ny - 1, y + 1);
      for (let x = 0; x < nx; x++) {
        const xm = Math.max(0, x - 1);
        const xp = Math.min(nx - 1, x + 1);
        const idx = z * strideZ + y * nx + x;
        gradX[idx] = (out[z * strideZ + y * nx + xp] - out[z * strideZ + y * nx + xm]) * 0.5;
        gradY[idx] = (out[z * strideZ + yp * nx + x] - out[z * strideZ + ym * nx + x]) * 0.5;
        gradZ[idx] = (out[zp * strideZ + y * nx + x] - out[zm * strideZ + y * nx + x]) * 0.5;
      }
    }
  }

  return {
    ...vol,
    values: out,
    gradX,
    gradY,
    gradZ,
    minVal: Number.isFinite(minVal) ? minVal : -1,
    maxVal: Number.isFinite(maxVal) ? maxVal : 1,
  };
}
