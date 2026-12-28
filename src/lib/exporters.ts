import JSZip from 'jszip';
import { latLngToUtm, safeFileName, type SurveyGrid } from './geodesy';
import { computeTerrainDerivatives } from './terrainDerivatives';
import { generateSiteIntelReportTxt, type SiteIntelResponse } from './siteIntel';

export type ExportFormatId = 'dat' | 'csv' | 'txt' | 'grd' | 'dxf' | 'kml';
export type CoordOrder = 'lngLat' | 'latLng';

export interface ExportFormatSpec {
  id: ExportFormatId;
  ext: string;
  label: string;
  shortLabel: string;
  description: string;
  mimeType: string;
  utf8Bom?: boolean;
}

export const EXPORT_FORMATS: ExportFormatSpec[] = [
  {
    id: 'dat',
    ext: '.dat',
    label: '.DAT (Surfer / Oasis)',
    shortLabel: 'DAT',
    description: 'Boylam/Enlem ve Yükseklik (XYZ) sekme ayrımlı dosya',
    mimeType: 'text/plain;charset=utf-8',
  },
  {
    id: 'csv',
    ext: '.csv',
    label: '.CSV (Excel / GIS)',
    shortLabel: 'CSV',
    description: 'UTF-8 BOM, noktalı virgül ayrımlı tam koordinat tablosu',
    mimeType: 'text/csv;charset=utf-8',
    utf8Bom: true,
  },
  {
    id: 'txt',
    ext: '.txt',
    label: '.TXT (Topografik Rapor)',
    shortLabel: 'TXT',
    description: 'Proje özeti ve hizalanmış nokta listesi raporu',
    mimeType: 'text/plain;charset=utf-8',
  },
  {
    id: 'grd',
    ext: '.grd',
    label: '.GRD (Surfer ASCII Grid)',
    shortLabel: 'GRD',
    description: 'Golden Software Surfer DSAA ASCII yükseklik matrisi',
    mimeType: 'text/plain;charset=utf-8',
  },
  {
    id: 'dxf',
    ext: '.dxf',
    label: '.DXF (AutoCAD R12)',
    shortLabel: 'DXF',
    description: 'UTM metre koordinatlarında katmanlı CAD çizimi',
    mimeType: 'application/dxf;charset=ascii',
  },
  {
    id: 'kml',
    ext: '.kml',
    label: '.KML (Google Earth)',
    shortLabel: 'KML',
    description: 'Sınır poligonu, paralel hatlar, merkez ekseni ve noktalar',
    mimeType: 'application/vnd.google-earth.kml+xml;charset=utf-8',
  },
];

function xmlEscape(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function generateDat(grid: SurveyGrid, coordOrder: CoordOrder = 'lngLat'): string {
  const lines = new Array<string>(grid.points.length);
  for (let i = 0; i < grid.points.length; i++) {
    const p = grid.points[i];
    if (coordOrder === 'lngLat') {
      lines[i] = `${p.lng.toFixed(8)}\t${p.lat.toFixed(8)}\t${p.z.toFixed(3)}`;
    } else {
      lines[i] = `${p.lat.toFixed(8)}\t${p.lng.toFixed(8)}\t${p.z.toFixed(3)}`;
    }
  }
  return lines.join('\n') + '\n';
}

export function generateCsv(grid: SurveyGrid, coordOrder: CoordOrder = 'lngLat'): string {
  const derivatives = computeTerrainDerivatives(grid);
  const lines = new Array<string>(grid.points.length + 1);
  const coordHeaders =
    coordOrder === 'lngLat'
      ? ['Boylam_WGS84', 'Enlem_WGS84']
      : ['Enlem_WGS84', 'Boylam_WGS84'];

  lines[0] = [
    'Nokta_ID',
    'Satir',
    'Sutun',
    'Lokal_X_m',
    'Lokal_Y_m',
    ...coordHeaders,
    'UTM_Zone',
    'UTM_Easting_m',
    'UTM_Northing_m',
    'Yukseklik_Z_m',
    'Kalinti_Z_m',
    'Egim_Derece',
    'Baki_Derece',
    'Egrilik_1_m',
  ].join(';');

  for (let i = 0; i < grid.points.length; i++) {
    const p = grid.points[i];
    const d = derivatives.points[i];
    const coordVals =
      coordOrder === 'lngLat'
        ? [p.lng.toFixed(8), p.lat.toFixed(8)]
        : [p.lat.toFixed(8), p.lng.toFixed(8)];
    lines[i + 1] = [
      p.pid,
      p.row,
      p.col,
      p.localX.toFixed(3),
      p.localY.toFixed(3),
      ...coordVals,
      p.utmZone,
      p.easting.toFixed(3),
      p.northing.toFixed(3),
      p.z.toFixed(3),
      d.residualZ.toFixed(4),
      d.slopeDeg.toFixed(2),
      d.aspectDeg.toFixed(1),
      d.curvature.toFixed(5),
    ].join(';');
  }
  return lines.join('\r\n') + '\r\n';
}

export function generateTxt(grid: SurveyGrid, coordOrder: CoordOrder = 'lngLat'): string {
  const c = grid.config;
  const centerLabel =
    coordOrder === 'lngLat'
      ? `${c.centerLng.toFixed(8)}, ${c.centerLat.toFixed(8)} (Boylam, Enlem)`
      : `${c.centerLat.toFixed(8)}, ${c.centerLng.toFixed(8)} (Enlem, Boylam)`;
  const col1Title = coordOrder === 'lngLat' ? 'BOYLAM' : 'ENLEM';
  const col2Title = coordOrder === 'lngLat' ? 'ENLEM' : 'BOYLAM';

  const header = [
    '======================================================================',
    '  AKINCI TEKNIK JEODEZIK SAHA IZGARASI — TOPOGRAFIK RAPOR',
    '======================================================================',
    `Proje / Görev     : ${c.name}`,
    `Tarih / Saat      : ${grid.createdAt}`,
    `Merkez (WGS-84)   : ${centerLabel}`,
    `Koordinat Sırası  : ${coordOrder === 'lngLat' ? 'Boylam, Enlem (Lon, Lat)' : 'Enlem, Boylam (Lat, Lon)'}`,
    `Alan Şekli        : ${c.mode === 'square' ? 'Kare' : 'Dikdörtgen'} (${grid.widthM.toFixed(2)} m × ${grid.heightM.toFixed(2)} m)`,
    `Toplam Alan       : ${grid.actualAreaM2.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m²`,
    `Adım Aralığı      : X = ${c.stepX.toFixed(2)} m | Y = ${c.stepY.toFixed(2)} m`,
    `Azimut Açısı      : ${c.azimuthDeg.toFixed(2)}°`,
    `Matris / Nokta    : ${grid.cols} × ${grid.rows} (${grid.points.length} nokta)`,
    `Kot Kaynağı       : ${grid.zSource}`,
    `Kot Aralığı (Z)   : ${grid.zMin.toFixed(3)} m – ${grid.zMax.toFixed(3)} m`,
    '----------------------------------------------------------------------',
    `${'ID'.padEnd(10)} ${'X(m)'.padStart(8)} ${'Y(m)'.padStart(8)} ${col1Title.padStart(13)} ${col2Title.padStart(13)} ${'UTM_E'.padStart(12)} ${'UTM_N'.padStart(12)} ${'Z(m)'.padStart(9)}`,
    '----------------------------------------------------------------------',
  ];

  const rows = new Array<string>(grid.points.length);
  for (let i = 0; i < grid.points.length; i++) {
    const p = grid.points[i];
    const c1 = coordOrder === 'lngLat' ? p.lng.toFixed(8) : p.lat.toFixed(8);
    const c2 = coordOrder === 'lngLat' ? p.lat.toFixed(8) : p.lng.toFixed(8);
    rows[i] = [
      p.pid.padEnd(10),
      p.localX.toFixed(2).padStart(8),
      p.localY.toFixed(2).padStart(8),
      c1.padStart(13),
      c2.padStart(13),
      p.easting.toFixed(2).padStart(12),
      p.northing.toFixed(2).padStart(12),
      p.z.toFixed(3).padStart(9),
    ].join(' ');
  }

  return header.join('\n') + '\n' + rows.join('\n') + '\n';
}

export function generateGrd(grid: SurveyGrid): string {
  const nx = grid.cols;
  const ny = grid.rows;
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  for (const p of grid.points) {
    if (p.localX < xMin) xMin = p.localX;
    if (p.localX > xMax) xMax = p.localX;
    if (p.localY < yMin) yMin = p.localY;
    if (p.localY > yMax) yMax = p.localY;
  }

  const lines: string[] = [
    'DSAA',
    `${nx} ${ny}`,
    `${xMin.toFixed(4)} ${xMax.toFixed(4)}`,
    `${yMin.toFixed(4)} ${yMax.toFixed(4)}`,
    `${grid.zMin.toFixed(4)} ${grid.zMax.toFixed(4)}`,
  ];

  for (let r = 0; r < ny; r++) {
    const rowVals: string[] = new Array(nx);
    for (let c = 0; c < nx; c++) {
      rowVals[c] = grid.points[r * nx + c].z.toFixed(4);
    }
    for (let i = 0; i < rowVals.length; i += 10) {
      lines.push(rowVals.slice(i, i + 10).join(' '));
    }
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

export type DerivedGridKind = 'residual' | 'slope' | 'curvature';

export function generateDerivedGrd(grid: SurveyGrid, kind: DerivedGridKind): string {
  const derivatives = computeTerrainDerivatives(grid);
  const nx = grid.cols;
  const ny = grid.rows;
  let xMin = Infinity;
  let xMax = -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;
  let vMin = Infinity;
  let vMax = -Infinity;

  const pickVal = (idx: number) => {
    const d = derivatives.points[idx];
    if (kind === 'residual') return d.residualZ;
    if (kind === 'slope') return d.slopeDeg;
    return d.curvature;
  };

  for (let i = 0; i < grid.points.length; i++) {
    const p = grid.points[i];
    const v = pickVal(i);
    if (p.localX < xMin) xMin = p.localX;
    if (p.localX > xMax) xMax = p.localX;
    if (p.localY < yMin) yMin = p.localY;
    if (p.localY > yMax) yMax = p.localY;
    if (v < vMin) vMin = v;
    if (v > vMax) vMax = v;
  }

  const decimals = kind === 'curvature' ? 6 : 4;
  const lines: string[] = [
    'DSAA',
    `${nx} ${ny}`,
    `${xMin.toFixed(4)} ${xMax.toFixed(4)}`,
    `${yMin.toFixed(4)} ${yMax.toFixed(4)}`,
    `${vMin.toFixed(decimals)} ${vMax.toFixed(decimals)}`,
  ];

  for (let r = 0; r < ny; r++) {
    const rowVals: string[] = new Array(nx);
    for (let c = 0; c < nx; c++) {
      rowVals[c] = pickVal(r * nx + c).toFixed(decimals);
    }
    for (let i = 0; i < rowVals.length; i += 10) {
      lines.push(rowVals.slice(i, i + 10).join(' '));
    }
    lines.push('');
  }
  return lines.join('\n') + '\n';
}

export function downloadDerivedGrd(grid: SurveyGrid, kind: DerivedGridKind): string {
  const suffixMap: Record<DerivedGridKind, string> = {
    residual: 'Kalinti_Z',
    slope: 'Egim_Derece',
    curvature: 'Egrilik',
  };
  const content = generateDerivedGrd(grid, kind);
  const filename = `${safeFileName(grid.config.name)}_${suffixMap[kind]}.grd`;
  triggerBlobDownload(new Blob([content], { type: 'text/plain;charset=utf-8' }), filename);
  return filename;
}

export function generateDxf(grid: SurveyGrid): string {
  const dxfLine = (
    layer: string,
    x1: number,
    y1: number,
    z1: number,
    x2: number,
    y2: number,
    z2: number
  ) =>
    `0\nLINE\n8\n${layer}\n` +
    `10\n${x1.toFixed(4)}\n20\n${y1.toFixed(4)}\n30\n${z1.toFixed(4)}\n` +
    `11\n${x2.toFixed(4)}\n21\n${y2.toFixed(4)}\n31\n${z2.toFixed(4)}\n`;

  const dxfPoint = (layer: string, x: number, y: number, z: number) =>
    `0\nPOINT\n8\n${layer}\n10\n${x.toFixed(4)}\n20\n${y.toFixed(4)}\n30\n${z.toFixed(4)}\n`;

  const toUtm = (lat: number, lng: number): [number, number] => {
    const [, e, n] = latLngToUtm(lat, lng);
    return [e, n];
  };

  const [, cE, cN] = latLngToUtm(grid.config.centerLat, grid.config.centerLng);
  const asciiName = grid.config.name.replace(/[^\x20-\x7E]/g, '?');

  const chunks: string[] = [
    '0\nSECTION\n2\nHEADER\n9\n$ACADVER\n1\nAC1009\n0\nENDSEC\n',
    '0\nSECTION\n2\nTABLES\n0\nTABLE\n2\nLAYER\n70\n4\n',
    '0\nLAYER\n2\nIZGARA_SINIR\n70\n0\n62\n40\n6\nCONTINUOUS\n',
    '0\nLAYER\n2\nPARALEL_HATLAR\n70\n0\n62\n4\n6\nCONTINUOUS\n',
    '0\nLAYER\n2\nMERKEZ_ARTI\n70\n0\n62\n1\n6\nCONTINUOUS\n',
    '0\nLAYER\n2\nNOKTALAR\n70\n0\n62\n3\n6\nCONTINUOUS\n',
    '0\nENDTAB\n0\nENDSEC\n',
    '0\nSECTION\n2\nENTITIES\n',
  ];

  const cornerUtm = grid.corners.map(([, , la, lo]) => toUtm(la, lo));
  for (let i = 0; i < 4; i++) {
    const [x1, y1] = cornerUtm[i];
    const [x2, y2] = cornerUtm[(i + 1) % 4];
    chunks.push(dxfLine('IZGARA_SINIR', x1, y1, grid.config.centerZ, x2, y2, grid.config.centerZ));
  }

  for (const [p1, p2] of grid.parallelLines) {
    const [x1, y1] = toUtm(p1[2], p1[3]);
    const [x2, y2] = toUtm(p2[2], p2[3]);
    chunks.push(dxfLine('PARALEL_HATLAR', x1, y1, grid.config.centerZ, x2, y2, grid.config.centerZ));
  }

  for (const [p1, p2] of grid.crosshair) {
    const [x1, y1] = toUtm(p1[2], p1[3]);
    const [x2, y2] = toUtm(p2[2], p2[3]);
    chunks.push(dxfLine('MERKEZ_ARTI', x1, y1, grid.config.centerZ, x2, y2, grid.config.centerZ));
  }

  for (const p of grid.points) {
    chunks.push(dxfPoint('NOKTALAR', p.easting, p.northing, p.z));
  }

  chunks.push(
    `0\nTEXT\n8\nMERKEZ_ARTI\n10\n${cE.toFixed(4)}\n20\n${cN.toFixed(4)}\n30\n${grid.config.centerZ.toFixed(4)}\n` +
      `40\n0.8\n1\n${asciiName}\n`
  );
  chunks.push('0\nENDSEC\n0\nEOF\n');

  return chunks.join('');
}

export function generateKml(grid: SurveyGrid, maxPlacemarks = 2500): string {
  const name = xmlEscape(grid.config.name);
  const closedCorners = [...grid.corners, grid.corners[0]];
  const ringCoords = closedCorners
    .map(([, , la, lo]) => `${lo.toFixed(8)},${la.toFixed(8)},${grid.config.centerZ.toFixed(2)}`)
    .join(' ');

  const linesXml = grid.parallelLines
    .map(
      ([p1, p2], idx) =>
        `<Placemark><name>Hat ${idx + 1}</name><styleUrl>#surveyLine</styleUrl>` +
        `<LineString><tessellate>1</tessellate><coordinates>` +
        `${p1[3].toFixed(8)},${p1[2].toFixed(8)},${grid.config.centerZ.toFixed(2)} ${p2[3].toFixed(8)},${p2[2].toFixed(8)},${grid.config.centerZ.toFixed(2)}` +
        `</coordinates></LineString></Placemark>`
    )
    .join('');

  const crossXml = grid.crosshair
    .map(
      ([p1, p2], idx) =>
        `<Placemark><name>Merkez Eksen ${idx + 1}</name><styleUrl>#crossStyle</styleUrl>` +
        `<LineString><tessellate>1</tessellate><coordinates>` +
        `${p1[3].toFixed(8)},${p1[2].toFixed(8)},${grid.config.centerZ.toFixed(2)} ${p2[3].toFixed(8)},${p2[2].toFixed(8)},${grid.config.centerZ.toFixed(2)}` +
        `</coordinates></LineString></Placemark>`
    )
    .join('');

  const pts = grid.points;
  const stride = Math.max(1, Math.ceil(pts.length / maxPlacemarks));
  const sampled: string[] = [];
  for (let i = 0; i < pts.length; i += stride) {
    const p = pts[i];
    sampled.push(
      `<Placemark><name>${xmlEscape(p.pid)}</name><styleUrl>#gridDot</styleUrl>` +
        `<description>Z: ${p.z.toFixed(2)} m | Lokal: (${p.localX.toFixed(1)}, ${p.localY.toFixed(1)}) | UTM: ${p.utmZone} ${p.easting.toFixed(2)}E ${p.northing.toFixed(2)}N</description>` +
        `<Point><coordinates>${p.lng.toFixed(8)},${p.lat.toFixed(8)},${p.z.toFixed(2)}</coordinates></Point></Placemark>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${name}</name>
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
        <name>Sınır (${grid.actualAreaM2.toFixed(0)} m²)</name>
        <styleUrl>#boundaryStyle</styleUrl>
        <Polygon><outerBoundaryIs><LinearRing><coordinates>${ringCoords}</coordinates></LinearRing></outerBoundaryIs></Polygon>
      </Placemark>
      <Placemark>
        <name>MERKEZ</name>
        <description>${grid.config.centerLat.toFixed(8)}, ${grid.config.centerLng.toFixed(8)} | Z: ${grid.config.centerZ.toFixed(2)} m</description>
        <Point><coordinates>${grid.config.centerLng.toFixed(8)},${grid.config.centerLat.toFixed(8)},${grid.config.centerZ.toFixed(2)}</coordinates></Point>
      </Placemark>
      ${crossXml}
    </Folder>
    <Folder>
      <name>Paralel Tarama Hatları (${grid.parallelLines.length})</name>
      ${linesXml}
    </Folder>
    <Folder>
      <name>Izgara Noktaları (${sampled.length}${stride > 1 ? ' örneklenmiş' : ''})</name>
      ${sampled.join('')}
    </Folder>
  </Document>
</kml>
`;
}

export function generateFormatContent(
  grid: SurveyGrid,
  formatId: ExportFormatId,
  coordOrder: CoordOrder = 'lngLat'
): string {
  switch (formatId) {
    case 'dat':
      return generateDat(grid, coordOrder);
    case 'csv':
      return generateCsv(grid, coordOrder);
    case 'txt':
      return generateTxt(grid, coordOrder);
    case 'grd':
      return generateGrd(grid);
    case 'dxf':
      return generateDxf(grid);
    case 'kml':
      return generateKml(grid);
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export function downloadFormat(
  grid: SurveyGrid,
  formatId: ExportFormatId,
  coordOrder: CoordOrder = 'lngLat'
): string {
  const spec = EXPORT_FORMATS.find((f) => f.id === formatId);
  if (!spec) throw new Error('Bilinmeyen dosya formatı.');
  const rawContent = generateFormatContent(grid, formatId, coordOrder);
  const payload = spec.utf8Bom ? `\uFEFF${rawContent}` : rawContent;
  const filename = `${safeFileName(grid.config.name)}${spec.ext}`;
  const blob = new Blob([payload], { type: spec.mimeType });
  triggerBlobDownload(blob, filename);
  return filename;
}

export async function downloadAllFormatsZip(
  grid: SurveyGrid,
  coordOrder: CoordOrder = 'lngLat',
  siteIntel?: SiteIntelResponse | null
): Promise<string> {
  const zip = new JSZip();
  const baseName = safeFileName(grid.config.name);

  for (const spec of EXPORT_FORMATS) {
    const rawContent = generateFormatContent(grid, spec.id, coordOrder);
    const payload = spec.utf8Bom ? `\uFEFF${rawContent}` : rawContent;
    zip.file(`${baseName}${spec.ext}`, payload);
  }

  // Real mathematical DEM derivatives for Surfer
  zip.file(`${baseName}_Kalinti_Z.grd`, generateDerivedGrd(grid, 'residual'));
  zip.file(`${baseName}_Egim_Derece.grd`, generateDerivedGrd(grid, 'slope'));
  zip.file(`${baseName}_Egrilik.grd`, generateDerivedGrd(grid, 'curvature'));

  // Regional soil, moisture, and WMM-2025 geomagnetic reference summary
  const derivatives = computeTerrainDerivatives(grid);
  zip.file(
    `${baseName}_Saha_Referans_Raporu.txt`,
    generateSiteIntelReportTxt(grid, derivatives, siteIntel ?? null)
  );
  if (siteIntel) {
    zip.file(`${baseName}_Saha_Referans.json`, JSON.stringify(siteIntel, null, 2));
  }

  const blob = await zip.generateAsync({ type: 'blob', compression: 'DEFLATE' });
  const zipName = `${baseName}_Tum_Formatlar.zip`;
  triggerBlobDownload(blob, zipName);
  return zipName;
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getUtf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}
