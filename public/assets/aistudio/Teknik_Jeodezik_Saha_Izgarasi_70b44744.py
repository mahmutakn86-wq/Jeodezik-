#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
AKINCI Teknik Jeodezik Saha Izgarası (Grid Engine)
Masaüstü Bağımsız Python Uygulaması (Standart Kütüphane — Ek Paket Gerektirmez)

Özellikler:
- WGS-84 merkez koordinat (Enlem, Boylam, Başlangıç Kotu Z)
- Kare Alan (m², varsayılan 3000 m²) veya Dikdörtgen (X × Y m)
- Yatay (X) ve Dikey (Y) adım aralığı (varsayılan 1.0 m)
- Azimut (°) ile ızgara döndürme
- Otomatik paralel tarama hatları, merkez artı işareti ve UTM dönüşümü
- Çevrimiçi rakım sorgulama (Open-Meteo Elevation API, çevrimdışı otomatik yedek)
- Dışa Aktarım: .DAT (Surfer/Oasis), .CSV (Excel/GIS), .TXT (Topografik Rapor),
  .GRD (Surfer DSAA ASCII Grid), .DXF (AutoCAD), .KML (Google Earth)
- Etkileşimli zoom/pan önizleme ve koordinat tablosu

Kullanım:
    python3 Teknik_Jeodezik_Saha_Izgarasi.py
"""

from __future__ import annotations

import csv
import datetime
import json
import math
import os
import threading
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

# ---------------------------------------------------------------------------
# WGS-84 Jeodezi ve UTM Yardımcıları
# ---------------------------------------------------------------------------

WGS84_A = 6378137.0
WGS84_F = 1.0 / 298.257223563
WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F
WGS84_EP2 = WGS84_E2 / (1.0 - WGS84_E2)
UTM_K0 = 0.9996


def meters_per_degree(lat_deg: float) -> Tuple[float, float]:
    """WGS-84 elipsoidi üzerinde verilen enlemde 1° enlem ve boylamın metre karşılığı."""
    phi = math.radians(lat_deg)
    sin_p = math.sin(phi)
    denom = math.sqrt(1.0 - WGS84_E2 * sin_p * sin_p)
    m_radius = WGS84_A * (1.0 - WGS84_E2) / (denom ** 3)
    n_radius = WGS84_A / denom
    m_per_lat = math.radians(1.0) * m_radius
    m_per_lng = math.radians(1.0) * n_radius * math.cos(phi)
    return m_per_lat, max(m_per_lng, 1e-6)


def local_offset_to_latlng(
    center_lat: float, center_lng: float, east_m: float, north_m: float
) -> Tuple[float, float]:
    """Merkezden doğu/kuzey metre ofsetini WGS-84 (enlem, boylam) değerine çevirir."""
    m_per_lat, m_per_lng = meters_per_degree(center_lat)
    lat = center_lat + north_m / m_per_lat
    lng = center_lng + east_m / m_per_lng
    return lat, lng


def latlng_to_utm(lat_deg: float, lng_deg: float) -> Tuple[str, float, float]:
    """WGS-84 (enlem, boylam) -> (Zone, Easting, Northing)."""
    zone_num = int((lng_deg + 180.0) / 6.0) + 1
    zone_num = max(1, min(60, zone_num))
    hemisphere = "N" if lat_deg >= 0 else "S"

    lat_rad = math.radians(lat_deg)
    lng_rad = math.radians(lng_deg)
    lon0_rad = math.radians((zone_num - 1) * 6 - 180 + 3)

    sin_lat = math.sin(lat_rad)
    cos_lat = math.cos(lat_rad)
    tan_lat = math.tan(lat_rad)

    n = WGS84_A / math.sqrt(1.0 - WGS84_E2 * sin_lat * sin_lat)
    t = tan_lat * tan_lat
    c = WGS84_EP2 * cos_lat * cos_lat
    a = cos_lat * (lng_rad - lon0_rad)

    e4 = WGS84_E2 * WGS84_E2
    e6 = e4 * WGS84_E2
    m = WGS84_A * (
        (1.0 - WGS84_E2 / 4.0 - 3.0 * e4 / 64.0 - 5.0 * e6 / 256.0) * lat_rad
        - (3.0 * WGS84_E2 / 8.0 + 3.0 * e4 / 32.0 + 45.0 * e6 / 1024.0) * math.sin(2.0 * lat_rad)
        + (15.0 * e4 / 256.0 + 45.0 * e6 / 1024.0) * math.sin(4.0 * lat_rad)
        - (35.0 * e6 / 3072.0) * math.sin(6.0 * lat_rad)
    )

    easting = UTM_K0 * n * (
        a
        + (1.0 - t + c) * (a ** 3) / 6.0
        + (5.0 - 18.0 * t + t * t + 72.0 * c - 58.0 * WGS84_EP2) * (a ** 5) / 120.0
    ) + 500000.0

    northing = UTM_K0 * (
        m
        + n
        * tan_lat
        * (
            (a * a) / 2.0
            + (5.0 - t + 9.0 * c + 4.0 * c * c) * (a ** 4) / 24.0
            + (61.0 - 58.0 * t + t * t + 600.0 * c - 330.0 * WGS84_EP2) * (a ** 6) / 720.0
        )
    )
    if lat_deg < 0:
        northing += 10000000.0

    return f"{zone_num}{hemisphere}", easting, northing


def rotate_xy(x: float, y: float, azimuth_deg: float) -> Tuple[float, float]:
    """Lokal (x=doğu, y=kuzey) noktasını saat yönünde azimut açısı kadar döndürür."""
    theta = math.radians(azimuth_deg)
    cos_t = math.cos(theta)
    sin_t = math.sin(theta)
    east = x * cos_t + y * sin_t
    north = -x * sin_t + y * cos_t
    return east, north


# ---------------------------------------------------------------------------
# Veri Modelleri ve Izgara Üretimi
# ---------------------------------------------------------------------------

@dataclass
class GridConfig:
    name: str = "AKINCI-SURVEY-3000M2"
    prefix: str = "P"
    center_lat: float = 39.920770
    center_lng: float = 32.854110
    center_z: float = 890.0
    mode: str = "square"  # "square" | "rect"
    area_m2: float = 3000.0
    width_m: float = 54.77
    height_m: float = 54.77
    step_x: float = 1.0
    step_y: float = 1.0
    azimuth_deg: float = 0.0


@dataclass
class GridPoint:
    pid: str
    row: int
    col: int
    local_x: float
    local_y: float
    east_m: float
    north_m: float
    lat: float
    lng: float
    utm_zone: str
    easting: float
    northing: float
    z: float


@dataclass
class SurveyGrid:
    config: GridConfig
    width_m: float
    height_m: float
    actual_area_m2: float
    cols: int
    rows: int
    points: List[GridPoint] = field(default_factory=list)
    corners: List[Tuple[float, float, float, float]] = field(default_factory=list)  # (e, n, lat, lng)
    parallel_lines: List[Tuple[Tuple[float, float, float, float], Tuple[float, float, float, float]]] = field(default_factory=list)
    crosshair: List[Tuple[Tuple[float, float, float, float], Tuple[float, float, float, float]]] = field(default_factory=list)
    z_source: str = "Manuel Başlangıç Kotu"
    created_at: str = field(default_factory=lambda: datetime.datetime.now().strftime("%Y-%m-%d %H:%M:%S"))

    @property
    def z_min(self) -> float:
        return min((p.z for p in self.points), default=0.0)

    @property
    def z_max(self) -> float:
        return max((p.z for p in self.points), default=0.0)


def validate_config(cfg: GridConfig) -> Tuple[float, float, float, float]:
    """Konfigürasyonu doğrular ve (width_m, height_m, step_x, step_y) döndürür."""
    if not (-85.0 <= cfg.center_lat <= 85.0):
        raise ValueError("Enlem -85° ile +85° arasında olmalıdır.")
    if not (-180.0 <= cfg.center_lng <= 180.0):
        raise ValueError("Boylam -180° ile +180° arasında olmalıdır.")
    step_x = max(0.1, float(cfg.step_x))
    step_y = max(0.1, float(cfg.step_y))

    if cfg.mode == "square":
        area = max(1.0, float(cfg.area_m2))
        side = math.sqrt(area)
        width_m = side
        height_m = side
    else:
        width_m = max(0.5, float(cfg.width_m))
        height_m = max(0.5, float(cfg.height_m))

    cols = int(math.floor(width_m / step_x + 1e-9)) + 1
    rows = int(math.floor(height_m / step_y + 1e-9)) + 1
    if cols * rows > 25000:
        raise ValueError(
            f"Oluşacak nokta sayısı ({cols * rows:,}) çok yüksek. "
            "Lütfen alanı küçültün veya adım aralığını artırın (maks. 25.000 nokta)."
        )
    return width_m, height_m, step_x, step_y


def build_survey_grid(cfg: GridConfig) -> SurveyGrid:
    """Konfigürasyondan tam jeodezik saha ızgarası üretir."""
    width_m, height_m, step_x, step_y = validate_config(cfg)
    cols = int(math.floor(width_m / step_x + 1e-9)) + 1
    rows = int(math.floor(height_m / step_y + 1e-9)) + 1

    span_x = (cols - 1) * step_x
    span_y = (rows - 1) * step_y
    half_x = span_x / 2.0
    half_y = span_y / 2.0
    pad_w = width_m / 2.0
    pad_h = height_m / 2.0

    prefix = (cfg.prefix or "P").strip()
    points: List[GridPoint] = []
    idx = 1
    for r in range(rows):
        ly = -half_y + r * step_y
        # Boustrophedon (zikzak) saha yürüyüş sırası değil; standart satır-sütun matris
        for c in range(cols):
            lx = -half_x + c * step_x
            east_m, north_m = rotate_xy(lx, ly, cfg.azimuth_deg)
            lat, lng = local_offset_to_latlng(cfg.center_lat, cfg.center_lng, east_m, north_m)
            zone, easting, northing = latlng_to_utm(lat, lng)
            pid = f"{prefix}-{idx:04d}" if rows * cols >= 1000 else f"{prefix}-{idx:03d}"
            points.append(
                GridPoint(
                    pid=pid,
                    row=r + 1,
                    col=c + 1,
                    local_x=round(lx, 4),
                    local_y=round(ly, 4),
                    east_m=round(east_m, 4),
                    north_m=round(north_m, 4),
                    lat=lat,
                    lng=lng,
                    utm_zone=zone,
                    easting=easting,
                    northing=northing,
                    z=float(cfg.center_z),
                )
            )
            idx += 1

    def to_corner(lx: float, ly: float) -> Tuple[float, float, float, float]:
        em, nm = rotate_xy(lx, ly, cfg.azimuth_deg)
        la, lo = local_offset_to_latlng(cfg.center_lat, cfg.center_lng, em, nm)
        return (em, nm, la, lo)

    corners = [
        to_corner(-pad_w, -pad_h),
        to_corner(pad_w, -pad_h),
        to_corner(pad_w, pad_h),
        to_corner(-pad_w, pad_h),
    ]

    # Paralel tarama hatları (her sütun boyunca güney -> kuzey)
    parallel_lines: List[Tuple[Tuple[float, float, float, float], Tuple[float, float, float, float]]] = []
    for c in range(cols):
        lx = -half_x + c * step_x
        parallel_lines.append((to_corner(lx, -half_y), to_corner(lx, half_y)))

    # Merkez artı işareti (kızıl/kehribar çapraz eksenler)
    crosshair = [
        (to_corner(-pad_w, 0.0), to_corner(pad_w, 0.0)),
        (to_corner(0.0, -pad_h), to_corner(0.0, pad_h)),
    ]

    return SurveyGrid(
        config=cfg,
        width_m=width_m,
        height_m=height_m,
        actual_area_m2=width_m * height_m,
        cols=cols,
        rows=rows,
        points=points,
        corners=corners,
        parallel_lines=parallel_lines,
        crosshair=crosshair,
    )


# ---------------------------------------------------------------------------
# Çevrimiçi Rakım (DEM) Çekme — Open-Meteo Elevation API
# ---------------------------------------------------------------------------

def _bilinear_interpolate_grid(
    grid: SurveyGrid, sample_cols: int, sample_rows: int, sample_zs: List[List[float]]
) -> None:
    """Örneklenmiş DEM düğümlerinden tüm ızgara noktalarına bilinear enterpolasyon uygular."""
    max_r = max(1, grid.rows - 1)
    max_c = max(1, grid.cols - 1)
    for p in grid.points:
        u = ((p.col - 1) / max_c) * (sample_cols - 1)
        v = ((p.row - 1) / max_r) * (sample_rows - 1)
        c0 = min(sample_cols - 2, max(0, int(math.floor(u))))
        r0 = min(sample_rows - 2, max(0, int(math.floor(v))))
        fu = u - c0
        fv = v - r0
        z00 = sample_zs[r0][c0]
        z10 = sample_zs[r0][c0 + 1]
        z01 = sample_zs[r0 + 1][c0]
        z11 = sample_zs[r0 + 1][c0 + 1]
        p.z = (
            z00 * (1 - fu) * (1 - fv)
            + z10 * fu * (1 - fv)
            + z01 * (1 - fu) * fv
            + z11 * fu * fv
        )


def fetch_elevations_open_meteo(
    grid: SurveyGrid,
    timeout: float = 12.0,
    progress_cb: Optional[Callable[[str], None]] = None,
    cancel_event: Optional[threading.Event] = None,
) -> Tuple[bool, str]:
    """
    Open-Meteo Elevation API üzerinden gerçek yükseklik verilerini çeker.
    Çok büyük ızgaralarda (225+ nokta) düzenli 15×15 DEM matrisi sorgulanıp
    tüm noktalara bilinear enterpolasyon uygulanır.
    """
    total = len(grid.points)
    if total == 0:
        return False, "Izgarada nokta yok."

    use_sampling = total > 225
    if use_sampling:
        sc = min(grid.cols, 15)
        sr = min(grid.rows, 15)
        sample_coords: List[Tuple[float, float]] = []
        width_m, height_m = grid.width_m, grid.height_m
        step_x = (grid.cols - 1) * grid.config.step_x
        step_y = (grid.rows - 1) * grid.config.step_y
        hx, hy = step_x / 2.0, step_y / 2.0
        for r in range(sr):
            ly = -hy + (r / max(1, sr - 1)) * step_y
            for c in range(sc):
                lx = -hx + (c / max(1, sc - 1)) * step_x
                em, nm = rotate_xy(lx, ly, grid.config.azimuth_deg)
                la, lo = local_offset_to_latlng(grid.config.center_lat, grid.config.center_lng, em, nm)
                sample_coords.append((la, lo))
        _ = (width_m, height_m)
    else:
        sc, sr = grid.cols, grid.rows
        sample_coords = [(p.lat, p.lng) for p in grid.points]

    elevations: List[float] = []
    batch_size = 80
    batches = [sample_coords[i : i + batch_size] for i in range(0, len(sample_coords), batch_size)]

    try:
        for b_idx, batch in enumerate(batches, start=1):
            if cancel_event and cancel_event.is_set():
                return False, "Rakım sorgulaması iptal edildi."
            if progress_cb:
                progress_cb(f"DEM rakım verisi çekiliyor ({b_idx}/{len(batches)})...")
            lats = ",".join(f"{la:.6f}" for la, _ in batch)
            lngs = ",".join(f"{lo:.6f}" for _, lo in batch)
            url = f"https://api.open-meteo.com/v1/elevation?latitude={urllib.parse.quote(lats)}&longitude={urllib.parse.quote(lngs)}"
            req = urllib.request.Request(url, headers={"User-Agent": "AkinciSurveyGrid/1.0"})
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
            batch_el = payload.get("elevation")
            if not isinstance(batch_el, list) or len(batch_el) != len(batch):
                raise ValueError("Beklenmeyen API yanıtı.")
            elevations.extend(float(v) if v is not None else float(grid.config.center_z) for v in batch_el)

        if use_sampling:
            sample_zs = [elevations[r * sc : (r + 1) * sc] for r in range(sr)]
            _bilinear_interpolate_grid(grid, sc, sr, sample_zs)
            grid.z_source = f"Open-Meteo DEM ({sc}×{sr} Enterpolasyon)"
        else:
            for p, z in zip(grid.points, elevations):
                p.z = z
            grid.z_source = "Open-Meteo DEM (Doğrudan)"
        return True, f"Rakım güncellendi: {grid.z_min:.2f} m – {grid.z_max:.2f} m"
    except (urllib.error.URLError, TimeoutError, OSError, ValueError, json.JSONDecodeError) as exc:
        grid.z_source = "Çevrimdışı (Başlangıç Kotu Korundu)"
        return False, f"Çevrimiçi rakım alınamadı ({exc}). Başlangıç kotu korundu."


# ---------------------------------------------------------------------------
# Dışa Aktarım Fonksiyonları (DAT, CSV, TXT, GRD, DXF, KML)
# ---------------------------------------------------------------------------

def export_dat(grid: SurveyGrid, filepath: str) -> None:
    """Surfer & Oasis Montaj uyumlu .DAT (Boylam Enlem Yükseklik)."""
    with open(filepath, "w", encoding="utf-8", newline="\n") as f:
        for p in grid.points:
            f.write(f"{p.lng:.8f}\t{p.lat:.8f}\t{p.z:.3f}\n")


def export_csv(grid: SurveyGrid, filepath: str) -> None:
    """Excel ve CBS (GIS) uyumlu UTF-8 BOM .CSV tablosu."""
    with open(filepath, "w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f, delimiter=";")
        writer.writerow([
            "Nokta_ID", "Satir", "Sutun", "Lokal_X_m", "Lokal_Y_m",
            "Enlem_WGS84", "Boylam_WGS84", "UTM_Zone", "UTM_Easting_m",
            "UTM_Northing_m", "Yukseklik_Z_m",
        ])
        for p in grid.points:
            writer.writerow([
                p.pid, p.row, p.col, f"{p.local_x:.3f}", f"{p.local_y:.3f}",
                f"{p.lat:.8f}", f"{p.lng:.8f}", p.utm_zone,
                f"{p.easting:.3f}", f"{p.northing:.3f}", f"{p.z:.3f}",
            ])


def export_txt(grid: SurveyGrid, filepath: str) -> None:
    """İnsan okunabilir Topografik Saha Raporu (.TXT)."""
    c = grid.config
    with open(filepath, "w", encoding="utf-8", newline="\n") as f:
        f.write("======================================================================\n")
        f.write("  AKINCI TEKNIK JEODEZIK SAHA IZGARASI — TOPOGRAFIK RAPOR\n")
        f.write("======================================================================\n")
        f.write(f"Proje / Görev     : {c.name}\n")
        f.write(f"Tarih / Saat      : {grid.created_at}\n")
        f.write(f"Merkez (WGS-84)   : {c.center_lat:.8f}, {c.center_lng:.8f}\n")
        f.write(f"Alan Şekli        : {'Kare' if c.mode == 'square' else 'Dikdörtgen'} ({grid.width_m:.2f} m × {grid.height_m:.2f} m)\n")
        f.write(f"Toplam Alan       : {grid.actual_area_m2:,.2f} m²\n")
        f.write(f"Adım Aralığı      : X = {c.step_x:.2f} m | Y = {c.step_y:.2f} m\n")
        f.write(f"Azimut Açısı      : {c.azimuth_deg:.2f}°\n")
        f.write(f"Matris / Nokta    : {grid.cols} × {grid.rows} ({len(grid.points)} nokta)\n")
        f.write(f"Kot Kaynağı       : {grid.z_source}\n")
        f.write(f"Kot Aralığı (Z)   : {grid.z_min:.3f} m – {grid.z_max:.3f} m\n")
        f.write("----------------------------------------------------------------------\n")
        f.write(f"{'ID':<10} {'X(m)':>8} {'Y(m)':>8} {'ENLEM':>13} {'BOYLAM':>13} {'UTM_E':>12} {'UTM_N':>12} {'Z(m)':>9}\n")
        f.write("----------------------------------------------------------------------\n")
        for p in grid.points:
            f.write(
                f"{p.pid:<10} {p.local_x:>8.2f} {p.local_y:>8.2f} "
                f"{p.lat:>13.8f} {p.lng:>13.8f} {p.easting:>12.2f} {p.northing:>12.2f} {p.z:>9.3f}\n"
            )


def export_grd(grid: SurveyGrid, filepath: str) -> None:
    """Golden Software Surfer DSAA ASCII Grid (.GRD) formatı."""
    nx, ny = grid.cols, grid.rows
    x_min = min(p.local_x for p in grid.points)
    x_max = max(p.local_x for p in grid.points)
    y_min = min(p.local_y for p in grid.points)
    y_max = max(p.local_y for p in grid.points)
    z_min, z_max = grid.z_min, grid.z_max

    with open(filepath, "w", encoding="utf-8", newline="\n") as f:
        f.write("DSAA\n")
        f.write(f"{nx} {ny}\n")
        f.write(f"{x_min:.4f} {x_max:.4f}\n")
        f.write(f"{y_min:.4f} {y_max:.4f}\n")
        f.write(f"{z_min:.4f} {z_max:.4f}\n")
        for r in range(ny):
            row_vals = [f"{grid.points[r * nx + c].z:.4f}" for c in range(nx)]
            for i in range(0, len(row_vals), 10):
                f.write(" ".join(row_vals[i : i + 10]) + "\n")
            f.write("\n")


def export_dxf(grid: SurveyGrid, filepath: str) -> None:
    """AutoCAD R12 uyumlu .DXF (UTM metre koordinatlarında katmanlı çizim)."""
    def dxf_line(layer: str, x1: float, y1: float, z1: float, x2: float, y2: float, z2: float) -> str:
        return (
            f"0\nLINE\n8\n{layer}\n"
            f"10\n{x1:.4f}\n20\n{y1:.4f}\n30\n{z1:.4f}\n"
            f"11\n{x2:.4f}\n21\n{y2:.4f}\n31\n{z2:.4f}\n"
        )

    def dxf_point(layer: str, x: float, y: float, z: float) -> str:
        return f"0\nPOINT\n8\n{layer}\n10\n{x:.4f}\n20\n{y:.4f}\n30\n{z:.4f}\n"

    def to_utm(lat: float, lng: float) -> Tuple[float, float]:
        _, e, n = latlng_to_utm(lat, lng)
        return e, n

    c_zone, c_e, c_n = latlng_to_utm(grid.config.center_lat, grid.config.center_lng)
    _ = c_zone

    chunks: List[str] = [
        "0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n0\nENDSEC\n",
        "0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n4\n",
        "0\nLAYER\n2\nIZGARA_SINIR\n70\n0\n62\n40\n6\nCONTINUOUS\n",
        "0\nLAYER\n2\nPARALEL_HATLAR\n70\n0\n62\n4\n6\nCONTINUOUS\n",
        "0\nLAYER\n2\nMERKEZ_ARTI\n70\n0\n62\n1\n6\nCONTINUOUS\n",
        "0\nLAYER\n2\nNOKTALAR\n70\n0\n62\n3\n6\nCONTINUOUS\n",
        "0\nENDTAB\n0\nENDSEC\n",
        "0\nSECTION\n2\nENTITIES\n",
    ]

    # Sınır çizgileri
    corner_utm = [to_utm(la, lo) for _, _, la, lo in grid.corners]
    for i in range(4):
        x1, y1 = corner_utm[i]
        x2, y2 = corner_utm[(i + 1) % 4]
        chunks.append(dxf_line("IZGARA_SINIR", x1, y1, grid.config.center_z, x2, y2, grid.config.center_z))

    # Paralel tarama hatları
    for p1, p2 in grid.parallel_lines:
        x1, y1 = to_utm(p1[2], p1[3])
        x2, y2 = to_utm(p2[2], p2[3])
        chunks.append(dxf_line("PARALEL_HATLAR", x1, y1, grid.config.center_z, x2, y2, grid.config.center_z))

    # Merkez artı işareti
    for p1, p2 in grid.crosshair:
        x1, y1 = to_utm(p1[2], p1[3])
        x2, y2 = to_utm(p2[2], p2[3])
        chunks.append(dxf_line("MERKEZ_ARTI", x1, y1, grid.config.center_z, x2, y2, grid.config.center_z))

    # Izgara noktaları
    for p in grid.points:
        chunks.append(dxf_point("NOKTALAR", p.easting, p.northing, p.z))

    # Merkez metni
    chunks.append(
        f"0\nTEXT\n8\nMERKEZ_ARTI\n10\n{c_e:.4f}\n20\n{c_n:.4f}\n30\n{grid.config.center_z:.4f}\n"
        f"40\n0.8\n1\n{grid.config.name}\n"
    )
    chunks.append("0\nENDSEC\n0\nEOF\n")

    with open(filepath, "w", encoding="ascii", errors="replace", newline="\n") as f:
        f.writelines(chunks)


def _xml_escape(text: str) -> str:
    return (
        text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def export_kml(grid: SurveyGrid, filepath: str, max_placemarks: int = 2500) -> None:
    """Google Earth uyumlu .KML dosyası (sınır + paralel hatlar + merkez + noktalar)."""
    name = _xml_escape(grid.config.name)
    ring_coords = " ".join(f"{lo:.8f},{la:.8f},{grid.config.center_z:.2f}" for _, _, la, lo in (grid.corners + [grid.corners[0]]))

    lines_xml: List[str] = []
    for idx, (p1, p2) in enumerate(grid.parallel_lines, start=1):
        lines_xml.append(
            f"<Placemark><name>Hat {idx}</name><styleUrl>#surveyLine</styleUrl>"
            f"<LineString><tessellate>1</tessellate><coordinates>"
            f"{p1[3]:.8f},{p1[2]:.8f},{grid.config.center_z:.2f} {p2[3]:.8f},{p2[2]:.8f},{grid.config.center_z:.2f}"
            f"</coordinates></LineString></Placemark>"
        )

    cross_xml: List[str] = []
    for idx, (p1, p2) in enumerate(grid.crosshair, start=1):
        cross_xml.append(
            f"<Placemark><name>Merkez Eksen {idx}</name><styleUrl>#crossStyle</styleUrl>"
            f"<LineString><tessellate>1</tessellate><coordinates>"
            f"{p1[3]:.8f},{p1[2]:.8f},{grid.config.center_z:.2f} {p2[3]:.8f},{p2[2]:.8f},{grid.config.center_z:.2f}"
            f"</coordinates></LineString></Placemark>"
        )

    # Çok büyük ızgaralarda Google Earth performansı için düzenli örnekleme
    pts = grid.points
    stride = max(1, math.ceil(len(pts) / max_placemarks))
    pts_xml: List[str] = []
    for p in pts[::stride]:
        pts_xml.append(
            f"<Placemark><name>{_xml_escape(p.pid)}</name><styleUrl>#gridDot</styleUrl>"
            f"<description>Z: {p.z:.2f} m | Lokal: ({p.local_x:.1f}, {p.local_y:.1f}) | UTM: {p.utm_zone} {p.easting:.2f}E {p.northing:.2f}N</description>"
            f"<Point><coordinates>{p.lng:.8f},{p.lat:.8f},{p.z:.2f}</coordinates></Point></Placemark>"
        )

    kml = f"""<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>{name}</name>
    <Style id="boundaryStyle">
      <LineStyle><color>ff00b3ff</color><width>2.5</width></LineStyle>
      <PolyStyle><color>2200b3ff</color></PolyStyle>
    </Style>
    <Style id="surveyLine">
      <LineStyle><color>ccd4b606</color><width>1</width></LineStyle>
    </Style>
    <Style id="crossStyle">
      <LineStyle><color>ff4444ef</color><width>2</width></LineStyle>
    </Style>
    <Style id="gridDot">
      <IconStyle><scale>0.45</scale><Icon><href>http://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href></Icon></IconStyle>
      <LabelStyle><scale>0</scale></LabelStyle>
    </Style>
    <Folder>
      <name>Izgara Sınırı ve Merkez</name>
      <Placemark>
        <name>Sınır ({grid.actual_area_m2:.0f} m²)</name>
        <styleUrl>#boundaryStyle</styleUrl>
        <Polygon><outerBoundaryIs><LinearRing><coordinates>{ring_coords}</coordinates></LinearRing></outerBoundaryIs></Polygon>
      </Placemark>
      <Placemark>
        <name>MERKEZ</name>
        <description>{grid.config.center_lat:.8f}, {grid.config.center_lng:.8f} | Z: {grid.config.center_z:.2f} m</description>
        <Point><coordinates>{grid.config.center_lng:.8f},{grid.config.center_lat:.8f},{grid.config.center_z:.2f}</coordinates></Point>
      </Placemark>
      {"".join(cross_xml)}
    </Folder>
    <Folder>
      <name>Paralel Tarama Hatları ({len(grid.parallel_lines)})</name>
      {"".join(lines_xml)}
    </Folder>
    <Folder>
      <name>Izgara Noktaları ({len(pts) // stride}{" örneklenmiş" if stride > 1 else ""})</name>
      {"".join(pts_xml)}
    </Folder>
  </Document>
</kml>
"""
    with open(filepath, "w", encoding="utf-8", newline="\n") as f:
        f.write(kml)


# ---------------------------------------------------------------------------
# Masaüstü Arayüzü (Tkinter / TTK)
# ---------------------------------------------------------------------------

def _elevation_color(z: float, z_min: float, z_max: float) -> str:
    """Kot değerine göre mavi -> camgöbeği -> yeşil -> kehribar -> kırmızı renk geçişi."""
    span = z_max - z_min
    if span <= 1e-6:
        return "#22d3ee"
    t = max(0.0, min(1.0, (z - z_min) / span))
    stops = [
        (0.0, (37, 99, 235)),
        (0.25, (6, 182, 212)),
        (0.5, (16, 185, 129)),
        (0.75, (245, 158, 11)),
        (1.0, (239, 68, 68)),
    ]
    for i in range(len(stops) - 1):
        t0, c0 = stops[i]
        t1, c1 = stops[i + 1]
        if t0 <= t <= t1:
            f = (t - t0) / (t1 - t0)
            r = int(c0[0] + (c1[0] - c0[0]) * f)
            g = int(c0[1] + (c1[1] - c0[1]) * f)
            b = int(c0[2] + (c1[2] - c0[2]) * f)
            return f"#{r:02x}{g:02x}{b:02x}"
    return "#ef4444"


def run_gui() -> None:
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk

    BG = "#020617"
    PANEL = "#0f172a"
    CARD = "#1e293b"
    BORDER = "#334155"
    TEXT = "#f1f5f9"
    MUTED = "#94a3b8"
    AMBER = "#f59e0b"
    CYAN = "#06b6d4"
    GREEN = "#10b981"

    root = tk.Tk()
    root.title("AKINCI — Teknik Jeodezik Saha Izgarası (Grid Engine)")
    root.geometry("1260x780")
    root.minsize(1020, 640)
    root.configure(bg=BG)

    style = ttk.Style(root)
    style.theme_use("clam")
    style.configure(".", background=PANEL, foreground=TEXT, fieldbackground=CARD, font=("Segoe UI", 9))
    style.configure("TFrame", background=PANEL)
    style.configure("Dark.TFrame", background=BG)
    style.configure("Card.TFrame", background=CARD)
    style.configure("TLabel", background=PANEL, foreground=TEXT)
    style.configure("Muted.TLabel", background=PANEL, foreground=MUTED, font=("Segoe UI", 8))
    style.configure("Title.TLabel", background=PANEL, foreground=AMBER, font=("Segoe UI", 12, "bold"))
    style.configure("Section.TLabel", background=PANEL, foreground=CYAN, font=("Segoe UI", 9, "bold"))
    style.configure("TEntry", fieldbackground=CARD, foreground=TEXT, insertcolor=AMBER, bordercolor=BORDER)
    style.configure("TRadiobutton", background=PANEL, foreground=TEXT)
    style.map("TRadiobutton", background=[("active", PANEL)], foreground=[("active", AMBER)])
    style.configure("Accent.TButton", background=AMBER, foreground="#020617", font=("Segoe UI", 9, "bold"), padding=6)
    style.map("Accent.TButton", background=[("active", "#fbbf24")])
    style.configure("Soft.TButton", background=CARD, foreground=TEXT, font=("Segoe UI", 9), padding=5)
    style.map("Soft.TButton", background=[("active", BORDER)])
    style.configure("TNotebook", background=BG, borderwidth=0)
    style.configure("TNotebook.Tab", background=CARD, foreground=MUTED, padding=(12, 6), font=("Segoe UI", 9, "bold"))
    style.map("TNotebook.Tab", background=[("selected", PANEL)], foreground=[("selected", AMBER)])
    style.configure("Treeview", background="#0b1120", foreground=TEXT, fieldbackground="#0b1120", rowheight=22, font=("Consolas", 9))
    style.configure("Treeview.Heading", background=CARD, foreground=CYAN, font=("Segoe UI", 8, "bold"))

    # Durum değişkenleri
    current_grid: Dict[str, Optional[SurveyGrid]] = {"value": None}
    view_state = {"zoom": 1.0, "pan_x": 0.0, "pan_y": 0.0, "drag_start": None}
    cancel_evt = threading.Event()

    var_name = tk.StringVar(value="AKINCI-SURVEY-3000M2")
    var_prefix = tk.StringVar(value="P")
    var_lat = tk.StringVar(value="39.920770")
    var_lng = tk.StringVar(value="32.854110")
    var_z = tk.StringVar(value="890.0")
    var_mode = tk.StringVar(value="square")
    var_area = tk.StringVar(value="3000")
    var_width = tk.StringVar(value="60")
    var_height = tk.StringVar(value="50")
    var_step_x = tk.StringVar(value="1.0")
    var_step_y = tk.StringVar(value="1.0")
    var_azimuth = tk.StringVar(value="0.0")
    var_status = tk.StringVar(value="Hazır — Varsayılan 3000 m² kare ızgara yüklendi.")
    var_hover = tk.StringVar(value="Nokta bilgisi için önizleme üzerinde fareyi gezdirin.")

    # Üst başlık
    header = tk.Frame(root, bg=PANEL, height=54, highlightbackground=BORDER, highlightthickness=1)
    header.pack(side=tk.TOP, fill=tk.X)
    tk.Label(
        header, text="🌐  AKINCI — TEKNİK JEODEZİK SAHA IZGARASI", bg=PANEL, fg=AMBER,
        font=("Segoe UI", 13, "bold"),
    ).pack(side=tk.LEFT, padx=16, pady=10)
    tk.Label(
        header, text="WGS-84 / UTM • Paralel Tarama Hatları • DAT / CSV / TXT / GRD / DXF / KML",
        bg=PANEL, fg=MUTED, font=("Segoe UI", 9),
    ).pack(side=tk.LEFT, padx=8)

    # Ana gövde
    body = tk.Frame(root, bg=BG)
    body.pack(fill=tk.BOTH, expand=True, padx=10, pady=10)

    # Sol ayar paneli (kaydırılabilir)
    left_outer = tk.Frame(body, bg=PANEL, width=360, highlightbackground=BORDER, highlightthickness=1)
    left_outer.pack(side=tk.LEFT, fill=tk.Y, padx=(0, 10))
    left_outer.pack_propagate(False)

    left_canvas = tk.Canvas(left_outer, bg=PANEL, highlightthickness=0)
    left_scroll = ttk.Scrollbar(left_outer, orient=tk.VERTICAL, command=left_canvas.yview)
    left = tk.Frame(left_canvas, bg=PANEL)
    left.bind("<Configure>", lambda e: left_canvas.configure(scrollregion=left_canvas.bbox("all")))
    left_canvas.create_window((0, 0), window=left, anchor="nw", width=340)
    left_canvas.configure(yscrollcommand=left_scroll.set)
    left_canvas.pack(side=tk.LEFT, fill=tk.BOTH, expand=True)
    left_scroll.pack(side=tk.RIGHT, fill=tk.Y)

    def add_field(parent: tk.Widget, label: str, var: tk.StringVar, row: int, col: int = 0, span: int = 1) -> ttk.Entry:
        tk.Label(parent, text=label, bg=PANEL, fg=MUTED, font=("Segoe UI", 8)).grid(
            row=row * 2, column=col, columnspan=span, sticky="w", padx=4, pady=(6, 1)
        )
        ent = ttk.Entry(parent, textvariable=var)
        ent.grid(row=row * 2 + 1, column=col, columnspan=span, sticky="ew", padx=4, pady=(0, 2))
        return ent

    def add_section(text: str) -> tk.Frame:
        tk.Label(left, text=text, bg=PANEL, fg=CYAN, font=("Segoe UI", 9, "bold")).pack(anchor="w", padx=12, pady=(12, 2))
        frm = tk.Frame(left, bg=PANEL)
        frm.pack(fill=tk.X, padx=8)
        return frm

    # 1. Proje
    sec1 = add_section("1. PROJE VE NOKTA BİLGİSİ")
    sec1.columnconfigure(0, weight=2)
    sec1.columnconfigure(1, weight=1)
    add_field(sec1, "Proje / Görev Adı", var_name, 0, 0)
    add_field(sec1, "Önek", var_prefix, 0, 1)

    # 2. Merkez Koordinat
    sec2 = add_section("2. MERKEZ KOORDİNAT (WGS-84)")
    sec2.columnconfigure(0, weight=1)
    sec2.columnconfigure(1, weight=1)
    add_field(sec2, "Enlem (Lat °)", var_lat, 0, 0)
    add_field(sec2, "Boylam (Lng °)", var_lng, 0, 1)
    add_field(sec2, "Başlangıç Kotu Z (m)", var_z, 1, 0)
    add_field(sec2, "Azimut Açısı (°)", var_azimuth, 1, 1)

    # 3. Alan Şekli & Boyutlar
    sec3 = add_section("3. ALAN ŞEKLİ VE BOYUTU")
    mode_row = tk.Frame(sec3, bg=PANEL)
    mode_row.pack(fill=tk.X, pady=(2, 4))

    sq_frame = tk.Frame(sec3, bg=PANEL)
    sq_frame.columnconfigure(0, weight=1)
    rc_frame = tk.Frame(sec3, bg=PANEL)
    rc_frame.columnconfigure(0, weight=1)
    rc_frame.columnconfigure(1, weight=1)

    add_field(sq_frame, "Kare Alan (m²)", var_area, 0, 0)
    preset_row = tk.Frame(sq_frame, bg=PANEL)
    preset_row.grid(row=2, column=0, sticky="ew", padx=4, pady=(4, 2))
    for val in (1000, 3000, 6000, 9000, 12000, 20000):
        tk.Button(
            preset_row, text=f"{val}", bg=CARD, fg=TEXT, activebackground=AMBER,
            activeforeground="#020617", relief=tk.FLAT, font=("Segoe UI", 7, "bold"),
            padx=5, pady=2, cursor="hand2", command=lambda v=val: (var_area.set(str(v)), generate_and_draw()),
        ).pack(side=tk.LEFT, padx=2)

    add_field(rc_frame, "Genişlik X (m)", var_width, 0, 0)
    add_field(rc_frame, "Uzunluk Y (m)", var_height, 0, 1)

    def refresh_mode_ui() -> None:
        sq_frame.pack_forget()
        rc_frame.pack_forget()
        if var_mode.get() == "square":
            sq_frame.pack(fill=tk.X)
        else:
            rc_frame.pack(fill=tk.X)

    ttk.Radiobutton(mode_row, text="Kare Alan (m²)", variable=var_mode, value="square", command=refresh_mode_ui).pack(side=tk.LEFT, padx=6)
    ttk.Radiobutton(mode_row, text="Dikdörtgen (X × Y)", variable=var_mode, value="rect", command=refresh_mode_ui).pack(side=tk.LEFT, padx=6)
    refresh_mode_ui()

    # 4. Adım Aralığı
    sec4 = add_section("4. ADIM ARALIĞI (METRE)")
    sec4.columnconfigure(0, weight=1)
    sec4.columnconfigure(1, weight=1)
    add_field(sec4, "Yatay Adım X (m)", var_step_x, 0, 0)
    add_field(sec4, "Dikey Adım Y (m)", var_step_y, 0, 1)
    step_row = tk.Frame(sec4, bg=PANEL)
    step_row.grid(row=2, column=0, columnspan=2, sticky="ew", padx=4, pady=(4, 2))
    for st in ("0.5", "1.0", "1.5", "2.0", "5.0", "10.0"):
        tk.Button(
            step_row, text=f"{st}m", bg=CARD, fg=TEXT, activebackground=CYAN,
            activeforeground="#020617", relief=tk.FLAT, font=("Segoe UI", 7, "bold"),
            padx=6, pady=2, cursor="hand2",
            command=lambda s=st: (var_step_x.set(s), var_step_y.set(s), generate_and_draw()),
        ).pack(side=tk.LEFT, padx=2)

    # İşlem butonları
    act_frame = tk.Frame(left, bg=PANEL)
    act_frame.pack(fill=tk.X, padx=12, pady=(14, 6))
    ttk.Button(act_frame, text="⚙  IZGARAYI HESAPLA VE ÖNİZLE", style="Accent.TButton", command=lambda: generate_and_draw()).pack(fill=tk.X, pady=(0, 6))
    btn_dem = ttk.Button(act_frame, text="⛰  ÇEVRİMİÇİ RAKIM (DEM) ÇEK", style="Soft.TButton", command=lambda: start_dem_fetch())
    btn_dem.pack(fill=tk.X)

    # Özet Kartı
    tk.Label(left, text="5. ÖZET METRİKLER", bg=PANEL, fg=CYAN, font=("Segoe UI", 9, "bold")).pack(anchor="w", padx=12, pady=(12, 2))
    summary_lbl = tk.Label(
        left, text="-", bg=CARD, fg=TEXT, font=("Consolas", 8),
        justify=tk.LEFT, anchor="w", padx=10, pady=8,
        highlightbackground=BORDER, highlightthickness=1,
    )
    summary_lbl.pack(fill=tk.X, padx=12, pady=(0, 6))

    # Dışa Aktarım Butonları
    tk.Label(left, text="6. DIŞA AKTARIM FORMATLARI", bg=PANEL, fg=CYAN, font=("Segoe UI", 9, "bold")).pack(anchor="w", padx=12, pady=(10, 4))
    exp_grid = tk.Frame(left, bg=PANEL)
    exp_grid.pack(fill=tk.X, padx=12, pady=(0, 14))
    exp_grid.columnconfigure(0, weight=1)
    exp_grid.columnconfigure(1, weight=1)

    export_specs = [
        (".DAT (Surfer)", ".dat", export_dat, 0, 0),
        (".CSV (Excel/GIS)", ".csv", export_csv, 0, 1),
        (".TXT (Rapor)", ".txt", export_txt, 1, 0),
        (".GRD (ASCII Grid)", ".grd", export_grd, 1, 1),
        (".DXF (AutoCAD)", ".dxf", export_dxf, 2, 0),
        (".KML (Google Earth)", ".kml", export_kml, 2, 1),
    ]
    for label, ext, fn, r, c in export_specs:
        tk.Button(
            exp_grid, text=label, bg=CARD, fg=AMBER, activebackground=AMBER,
            activeforeground="#020617", relief=tk.FLAT, font=("Segoe UI", 8, "bold"),
            pady=6, cursor="hand2",
            command=lambda e=ext, func=fn, lbl=label: do_export(e, func, lbl),
        ).grid(row=r, column=c, sticky="ew", padx=3, pady=3)

    # Sağ panel: Sekmeli Önizleme + Tablo
    right = tk.Frame(body, bg=BG)
    right.pack(side=tk.LEFT, fill=tk.BOTH, expand=True)

    notebook = ttk.Notebook(right)
    notebook.pack(fill=tk.BOTH, expand=True)

    tab_preview = tk.Frame(notebook, bg=BG)
    tab_table = tk.Frame(notebook, bg=BG)
    notebook.add(tab_preview, text="  CANLI IZGARALI ÖNİZLEME  ")
    notebook.add(tab_table, text="  KOORDİNAT TABLOSU  ")

    # Canvas araç çubuğu
    p_bar = tk.Frame(tab_preview, bg=PANEL, height=34, highlightbackground=BORDER, highlightthickness=1)
    p_bar.pack(fill=tk.X)
    tk.Label(p_bar, textvariable=var_hover, bg=PANEL, fg=CYAN, font=("Consolas", 8)).pack(side=tk.LEFT, padx=10)
    tk.Button(
        p_bar, text="Sıfırla", bg=CARD, fg=TEXT, relief=tk.FLAT, font=("Segoe UI", 8),
        padx=8, pady=2, cursor="hand2", command=lambda: (view_state.update(zoom=1.0, pan_x=0.0, pan_y=0.0), draw_canvas()),
    ).pack(side=tk.RIGHT, padx=6, pady=4)

    canvas = tk.Canvas(tab_preview, bg="#060c1b", highlightthickness=0)
    canvas.pack(fill=tk.BOTH, expand=True)

    # Tablo
    cols_def = ("id", "row", "col", "lx", "ly", "lat", "lng", "utm_z", "utm_e", "utm_n", "z")
    tree = ttk.Treeview(tab_table, columns=cols_def, show="headings")
    headings = [
        ("id", "Nokta ID", 80), ("row", "Satır", 46), ("col", "Sütun", 46),
        ("lx", "X (m)", 68), ("ly", "Y (m)", 68),
        ("lat", "Enlem", 104), ("lng", "Boylam", 104),
        ("utm_z", "Zone", 50), ("utm_e", "UTM Easting", 96), ("utm_n", "UTM Northing", 100),
        ("z", "Kot Z (m)", 76),
    ]
    for cid, text, w in headings:
        tree.heading(cid, text=text)
        tree.column(cid, width=w, anchor="e" if cid not in ("id", "utm_z") else "center")
    t_scroll_y = ttk.Scrollbar(tab_table, orient=tk.VERTICAL, command=tree.yview)
    t_scroll_x = ttk.Scrollbar(tab_table, orient=tk.HORIZONTAL, command=tree.xview)
    tree.configure(yscrollcommand=t_scroll_y.set, xscrollcommand=t_scroll_x.set)
    t_scroll_y.pack(side=tk.RIGHT, fill=tk.Y)
    t_scroll_x.pack(side=tk.BOTTOM, fill=tk.X)
    tree.pack(fill=tk.BOTH, expand=True)
    table_note = tk.Label(tab_table, text="", bg=PANEL, fg=MUTED, font=("Segoe UI", 8))
    table_note.pack(fill=tk.X, side=tk.BOTTOM)

    # Alt durum çubuğu
    status_bar = tk.Frame(root, bg=PANEL, height=28, highlightbackground=BORDER, highlightthickness=1)
    status_bar.pack(side=tk.BOTTOM, fill=tk.X)
    tk.Label(status_bar, textvariable=var_status, bg=PANEL, fg=GREEN, font=("Segoe UI", 8)).pack(side=tk.LEFT, padx=12, pady=4)

    # Koordinat dönüşüm önbelleği (hover için)
    canvas_meta: Dict[str, float] = {"cx": 0.0, "cy": 0.0, "scale": 1.0}

    def read_config() -> GridConfig:
        return GridConfig(
            name=var_name.get().strip() or "AKINCI-SURVEY",
            prefix=var_prefix.get().strip() or "P",
            center_lat=float(var_lat.get().replace(",", ".")),
            center_lng=float(var_lng.get().replace(",", ".")),
            center_z=float(var_z.get().replace(",", ".")),
            mode=var_mode.get(),
            area_m2=float(var_area.get().replace(",", ".")),
            width_m=float(var_width.get().replace(",", ".")),
            height_m=float(var_height.get().replace(",", ".")),
            step_x=float(var_step_x.get().replace(",", ".")),
            step_y=float(var_step_y.get().replace(",", ".")),
            azimuth_deg=float(var_azimuth.get().replace(",", ".")),
        )

    def update_summary(grid: SurveyGrid) -> None:
        summary_lbl.config(
            text=(
                f"Alan          : {grid.actual_area_m2:,.1f} m² ({grid.width_m:.2f} × {grid.height_m:.2f} m)\n"
                f"Matris        : {grid.cols} sütun × {grid.rows} satır\n"
                f"Toplam Nokta  : {len(grid.points):,}\n"
                f"Paralel Hat   : {len(grid.parallel_lines)}\n"
                f"Kot (Z)       : {grid.z_min:.2f} – {grid.z_max:.2f} m\n"
                f"Kaynak        : {grid.z_source}"
            )
        )

    def populate_table(grid: SurveyGrid) -> None:
        tree.delete(*tree.get_children())
        limit = 1000
        shown = grid.points[:limit]
        for p in shown:
            tree.insert(
                "", tk.END,
                values=(
                    p.pid, p.row, p.col, f"{p.local_x:.2f}", f"{p.local_y:.2f}",
                    f"{p.lat:.7f}", f"{p.lng:.7f}", p.utm_zone,
                    f"{p.easting:.2f}", f"{p.northing:.2f}", f"{p.z:.2f}",
                ),
            )
        if len(grid.points) > limit:
            table_note.config(text=f"Performans için ilk {limit:,} nokta gösteriliyor. Dışa aktarım dosyalarında tüm {len(grid.points):,} nokta yer alır.")
        else:
            table_note.config(text=f"Toplam {len(grid.points):,} nokta listeleniyor.")

    def draw_canvas() -> None:
        canvas.delete("all")
        grid = current_grid["value"]
        if not grid:
            return
        w = max(canvas.winfo_width(), 200)
        h = max(canvas.winfo_height(), 200)

        all_e = [c[0] for c in grid.corners]
        all_n = [c[1] for c in grid.corners]
        span_e = max(1.0, max(all_e) - min(all_e))
        span_n = max(1.0, max(all_n) - min(all_n))
        pad = 60
        base_scale = min((w - 2 * pad) / span_e, (h - 2 * pad) / span_n)
        scale = base_scale * view_state["zoom"]
        cx = w / 2.0 + view_state["pan_x"]
        cy = h / 2.0 + view_state["pan_y"]
        canvas_meta.update(cx=cx, cy=cy, scale=scale)

        def to_px(e: float, n: float) -> Tuple[float, float]:
            return cx + e * scale, cy - n * scale

        # Arka plan referans ızgarası
        bg_step = 40
        for gx in range(0, w, bg_step):
            canvas.create_line(gx, 0, gx, h, fill="#0f172a")
        for gy in range(0, h, bg_step):
            canvas.create_line(0, gy, w, gy, fill="#0f172a")

        # Paralel tarama hatları
        line_stride = max(1, len(grid.parallel_lines) // 160)
        for p1, p2 in grid.parallel_lines[::line_stride]:
            x1, y1 = to_px(p1[0], p1[1])
            x2, y2 = to_px(p2[0], p2[1])
            canvas.create_line(x1, y1, x2, y2, fill="#0e7490", width=1)

        # Dış sınır poligonu
        poly: List[float] = []
        for e, n, _, _ in grid.corners:
            px, py = to_px(e, n)
            poly.extend((px, py))
        canvas.create_polygon(poly, outline=AMBER, fill="", width=2)

        # Izgara noktaları (performans için çok yoğunsa örneklenir)
        pt_stride = max(1, len(grid.points) // 1800)
        z_min, z_max = grid.z_min, grid.z_max
        r = 2.4 if len(grid.points) // pt_stride < 600 else 1.5
        for p in grid.points[::pt_stride]:
            px, py = to_px(p.east_m, p.north_m)
            col = _elevation_color(p.z, z_min, z_max)
            canvas.create_oval(px - r, py - r, px + r, py + r, fill=col, outline="")

        # Merkez artı işareti
        for p1, p2 in grid.crosshair:
            x1, y1 = to_px(p1[0], p1[1])
            x2, y2 = to_px(p2[0], p2[1])
            canvas.create_line(x1, y1, x2, y2, fill="#ef4444", width=1.5, dash=(5, 3))

        ox, oy = to_px(0.0, 0.0)
        canvas.create_oval(ox - 5, oy - 5, ox + 5, oy + 5, fill=AMBER, outline="#020617", width=1.5)
        canvas.create_text(ox + 10, oy - 12, text="MERKEZ", fill=AMBER, font=("Segoe UI", 8, "bold"), anchor="w")

        # Kuzey oku (sağ üst)
        nx, ny = w - 42, 46
        canvas.create_oval(nx - 22, ny - 22, nx + 22, ny + 22, fill=PANEL, outline=BORDER, width=1.5)
        canvas.create_line(nx, ny + 12, nx, ny - 12, fill=CYAN, width=2, arrow=tk.LAST)
        canvas.create_text(nx, ny - 17, text="K", fill=CYAN, font=("Segoe UI", 8, "bold"))

        # Sol üst bilgi etiketi
        canvas.create_text(
            14, 16, anchor="nw", fill=TEXT, font=("Consolas", 8),
            text=f"{grid.config.name} | {grid.width_m:.1f}×{grid.height_m:.1f} m | {grid.cols}×{grid.rows} | Azimut: {grid.config.azimuth_deg:.1f}°",
        )

    def generate_and_draw() -> None:
        try:
            cfg = read_config()
            grid = build_survey_grid(cfg)
        except Exception as exc:
            messagebox.showerror("Parametre Hatası", str(exc))
            return
        current_grid["value"] = grid
        update_summary(grid)
        populate_table(grid)
        draw_canvas()
        var_status.set(f"Izgara hesaplandı: {len(grid.points):,} nokta ({grid.cols}×{grid.rows}), {grid.actual_area_m2:,.1f} m².")

    def start_dem_fetch() -> None:
        grid = current_grid["value"]
        if not grid:
            generate_and_draw()
            grid = current_grid["value"]
        if not grid:
            return
        cancel_evt.clear()
        btn_dem.config(state=tk.DISABLED)
        var_status.set("Open-Meteo DEM sunucusuna bağlanılıyor...")

        def worker() -> None:
            ok, msg = fetch_elevations_open_meteo(
                grid,
                progress_cb=lambda m: root.after(0, var_status.set, m),
                cancel_event=cancel_evt,
            )

            def done() -> None:
                btn_dem.config(state=tk.NORMAL)
                update_summary(grid)
                populate_table(grid)
                draw_canvas()
                var_status.set(msg)
                if not ok:
                    messagebox.showwarning("Rakım Bilgisi", msg)

            root.after(0, done)

        threading.Thread(target=worker, daemon=True).start()

    def do_export(ext: str, writer_fn: Callable[[SurveyGrid, str], None], label: str) -> None:
        grid = current_grid["value"]
        if not grid:
            messagebox.showinfo("Bilgi", "Önce bir ızgara hesaplayın.")
            return
        safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in grid.config.name)
        filepath = filedialog.asksaveasfilename(
            title=f"{label} Olarak Kaydet",
            initialfile=f"{safe_name}{ext}",
            defaultextension=ext,
            filetypes=[(label, f"*{ext}"), ("Tüm Dosyalar", "*.*")],
        )
        if not filepath:
            return
        try:
            writer_fn(grid, filepath)
            var_status.set(f"Kaydedildi ({label}): {os.path.basename(filepath)}")
            messagebox.showinfo("Dışa Aktarım Tamamlandı", f"Dosya başarıyla kaydedildi:\n{filepath}")
        except Exception as exc:
            messagebox.showerror("Kayıt Hatası", str(exc))

    # Canvas etkileşimleri: zoom, pan, hover
    def on_resize(_e: object) -> None:
        draw_canvas()

    def on_wheel(event: tk.Event) -> None:
        factor = 1.15 if getattr(event, "delta", 0) > 0 or getattr(event, "num", 0) == 4 else 0.87
        view_state["zoom"] = max(0.25, min(12.0, view_state["zoom"] * factor))
        draw_canvas()

    def on_press(event: tk.Event) -> None:
        view_state["drag_start"] = (event.x, event.y, view_state["pan_x"], view_state["pan_y"])

    def on_drag(event: tk.Event) -> None:
        st = view_state["drag_start"]
        if not st:
            return
        view_state["pan_x"] = st[2] + (event.x - st[0])
        view_state["pan_y"] = st[3] + (event.y - st[1])
        draw_canvas()

    def on_motion(event: tk.Event) -> None:
        grid = current_grid["value"]
        if not grid or not grid.points:
            return
        scale = canvas_meta["scale"]
        if scale <= 0:
            return
        e = (event.x - canvas_meta["cx"]) / scale
        n = (canvas_meta["cy"] - event.y) / scale
        # En yakın noktayı hızlıca lokal/azimut ters dönüşümü ile bul
        lx, ly = rotate_xy(e, n, -grid.config.azimuth_deg)
        span_x = (grid.cols - 1) * grid.config.step_x
        span_y = (grid.rows - 1) * grid.config.step_y
        c_idx = round((lx + span_x / 2.0) / grid.config.step_x)
        r_idx = round((ly + span_y / 2.0) / grid.config.step_y)
        if 0 <= c_idx < grid.cols and 0 <= r_idx < grid.rows:
            p = grid.points[r_idx * grid.cols + c_idx]
            var_hover.set(
                f"{p.pid} | Lokal ({p.local_x:.1f}, {p.local_y:.1f}) m | "
                f"{p.lat:.6f}, {p.lng:.6f} | UTM {p.utm_zone} {p.easting:.1f}E {p.northing:.1f}N | Z: {p.z:.2f} m"
            )
        else:
            var_hover.set(f"İmleç: Doğu {e:.1f} m, Kuzey {n:.1f} m")

    canvas.bind("<Configure>", on_resize)
    canvas.bind("<MouseWheel>", on_wheel)
    canvas.bind("<Button-4>", on_wheel)
    canvas.bind("<Button-5>", on_wheel)
    canvas.bind("<ButtonPress-1>", on_press)
    canvas.bind("<B1-Motion>", on_drag)
    canvas.bind("<ButtonRelease-1>", lambda _e: view_state.update(drag_start=None))
    canvas.bind("<Motion>", on_motion)

    root.after(80, generate_and_draw)
    root.mainloop()


if __name__ == "__main__":
    run_gui()
