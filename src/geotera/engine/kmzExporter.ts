import {
  ColorRampId,
  DetectedAnomaly,
  ProcessedGrid,
} from '../types/geo';
import { renderGeoOverlayCanvas } from './surferPipeline';

// Precomputed IEEE 802.3 CRC-32 lookup table for PKZIP STORE archives
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function computeCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function getDosTimestamp(date = new Date()): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);
  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

export interface ZipEntryInput {
  name: string;
  data: Uint8Array;
}

/**
 * Builds a standards-compliant PKZIP (STORE / method 0) archive in memory.
 * Compatible with Google Earth Pro, Google Earth Web, QGIS, GDAL, Windows/macOS/Linux zip tools.
 */
export function buildZipArchive(entries: ZipEntryInput[]): Uint8Array {
  const encoder = new TextEncoder();
  const { dosTime, dosDate } = getDosTimestamp();

  const prepared = entries.map((entry) => {
    const nameBytes = encoder.encode(entry.name);
    const crc = computeCrc32(entry.data);
    return {
      nameBytes,
      data: entry.data,
      crc,
      localHeaderOffset: 0,
    };
  });

  let localTotal = 0;
  let cdTotal = 0;
  for (const item of prepared) {
    localTotal += 30 + item.nameBytes.length + item.data.length;
    cdTotal += 46 + item.nameBytes.length;
  }
  const totalSize = localTotal + cdTotal + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer);

  let offset = 0;
  for (const item of prepared) {
    item.localHeaderOffset = offset;
    // Local file header signature
    view.setUint32(offset, 0x04034b50, true);
    // Version needed to extract (2.0)
    view.setUint16(offset + 4, 20, true);
    // General purpose bit flag: UTF-8 encoding (bit 11 = 0x0800)
    view.setUint16(offset + 6, 0x0800, true);
    // Compression method: 0 = STORE
    view.setUint16(offset + 8, 0, true);
    // Last mod file time & date
    view.setUint16(offset + 10, dosTime, true);
    view.setUint16(offset + 12, dosDate, true);
    // CRC-32
    view.setUint32(offset + 14, item.crc, true);
    // Compressed & uncompressed size
    view.setUint32(offset + 18, item.data.length, true);
    view.setUint32(offset + 22, item.data.length, true);
    // File name length & extra field length
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true);

    out.set(item.nameBytes, offset + 30);
    out.set(item.data, offset + 30 + item.nameBytes.length);
    offset += 30 + item.nameBytes.length + item.data.length;
  }

  const cdOffset = offset;
  for (const item of prepared) {
    // Central directory file header signature
    view.setUint32(offset, 0x02014b50, true);
    // Version made by & version needed
    view.setUint16(offset + 4, 20, true);
    view.setUint16(offset + 6, 20, true);
    // Flags: UTF-8
    view.setUint16(offset + 8, 0x0800, true);
    // Compression method: STORE
    view.setUint16(offset + 10, 0, true);
    // Last mod file time & date
    view.setUint16(offset + 12, dosTime, true);
    view.setUint16(offset + 14, dosDate, true);
    // CRC-32
    view.setUint32(offset + 16, item.crc, true);
    // Compressed & uncompressed size
    view.setUint32(offset + 20, item.data.length, true);
    view.setUint32(offset + 24, item.data.length, true);
    // File name length, extra length, comment length
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true);
    view.setUint16(offset + 32, 0, true);
    // Disk number start, internal attrs, external attrs
    view.setUint16(offset + 34, 0, true);
    view.setUint16(offset + 36, 0, true);
    view.setUint32(offset + 38, 0, true);
    // Relative offset of local header
    view.setUint32(offset + 42, item.localHeaderOffset, true);

    out.set(item.nameBytes, offset + 46);
    offset += 46 + item.nameBytes.length;
  }

  // End of central directory record
  view.setUint32(offset, 0x06054b50, true);
  view.setUint16(offset + 4, 0, true);
  view.setUint16(offset + 6, 0, true);
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, cdTotal, true);
  view.setUint32(offset + 16, cdOffset, true);
  view.setUint16(offset + 20, 0, true);

  return out;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export interface KmzExportParams {
  grid: ProcessedGrid;
  sourceName: string;
  centerLat: number;
  centerLon: number;
  colorRamp: ColorRampId;
  showContours: boolean;
  overlayOpacity: number;
  anomalies?: DetectedAnomaly[];
  visible?: boolean;
  layerName?: string;
}

export interface KmzMultiExportOptions {
  documentName?: string;
  layers: KmzExportParams[];
}

function buildKmzSharedStylesXml(): string {
  return `    <Style id="boundaryStyle">
      <LineStyle>
        <color>ffd4b606</color>
        <width>2.5</width>
      </LineStyle>
      <PolyStyle>
        <fill>0</fill>
      </PolyStyle>
    </Style>
    <Style id="centerPinStyle">
      <IconStyle>
        <scale>1.1</scale>
        <Icon>
          <href>https://maps.google.com/mapfiles/kml/pushpin/ylw-pushpin.png</href>
        </Icon>
      </IconStyle>
    </Style>
    <Style id="anomVoidStyle">
      <IconStyle>
        <color>ff24c8fb</color>
        <scale>0.85</scale>
        <Icon>
          <href>https://maps.google.com/mapfiles/kml/shapes/target.png</href>
        </Icon>
      </IconStyle>
    </Style>
    <Style id="anomDenseStyle">
      <IconStyle>
        <color>ff4444ef</color>
        <scale>0.85</scale>
        <Icon>
          <href>https://maps.google.com/mapfiles/kml/shapes/placemark_circle.png</href>
        </Icon>
      </IconStyle>
    </Style>`;
}

function getLayerBoundsBox(grid: ProcessedGrid): {
  west: number;
  east: number;
  south: number;
  north: number;
} {
  const { minX, maxX, minY, maxY } = grid.bounds;
  const padX = maxX - minX < 1e-5 ? 1e-5 : 0;
  const padY = maxY - minY < 1e-5 ? 1e-5 : 0;
  return {
    west: minX - padX,
    east: maxX + padX,
    south: minY - padY,
    north: maxY + padY,
  };
}

function buildGroundOverlayXml(
  params: KmzExportParams,
  imageHref: string,
  drawOrder: number,
  indentPrefix: string
): string {
  const { grid, overlayOpacity, visible = true } = params;
  const { west, east, south, north } = getLayerBoundsBox(grid);
  const { unit, displayMinZ, displayMaxZ } = grid.bounds;
  const isAnomaly = unit === 'Δm';
  const clampedOpacity = Math.max(0.05, Math.min(1, overlayOpacity));
  const groundColorHex = isAnomaly
    ? 'ffffffff'
    : `${Math.round(clampedOpacity * 255)
        .toString(16)
        .padStart(2, '0')}ffffff`;
  const visFlag = visible ? 1 : 0;
  const decimals = unit === 'Δm' ? 4 : 2;
  const docDescription =
    `Katman: ${grid.label} | Birim: ${unit} | Min: ${displayMinZ.toFixed(decimals)} | ` +
    `Max: ${displayMaxZ.toFixed(decimals)} | Izgara: ${grid.cols}x${grid.rows}`;
  const overlayTitle = params.layerName ? `${params.layerName} · ${grid.label}` : grid.label;

  return `${indentPrefix}<GroundOverlay>
${indentPrefix}  <name>${escapeXml(overlayTitle)}</name>
${indentPrefix}  <visibility>${visFlag}</visibility>
${indentPrefix}  <drawOrder>${drawOrder}</drawOrder>
${indentPrefix}  <color>${groundColorHex}</color>
${indentPrefix}  <description>${escapeXml(docDescription)}</description>
${indentPrefix}  <Icon>
${indentPrefix}    <href>${escapeXml(imageHref)}</href>
${indentPrefix}  </Icon>
${indentPrefix}  <LatLonBox>
${indentPrefix}    <north>${north.toFixed(8)}</north>
${indentPrefix}    <south>${south.toFixed(8)}</south>
${indentPrefix}    <east>${east.toFixed(8)}</east>
${indentPrefix}    <west>${west.toFixed(8)}</west>
${indentPrefix}    <rotation>0</rotation>
${indentPrefix}  </LatLonBox>
${indentPrefix}  <altitudeMode>clampToGround</altitudeMode>
${indentPrefix}</GroundOverlay>`;
}

function buildAnomalyPlacemarkXml(
  a: DetectedAnomaly,
  layerLabel: string | undefined,
  visFlag: number,
  indentPrefix: string
): string {
  const commentBody =
    a.detailedComment && a.detailedComment !== a.shortDesc
      ? `${escapeXml(a.shortDesc)}<br/><i>${escapeXml(a.detailedComment)}</i>`
      : escapeXml(a.shortDesc);
  const layerLine = layerLabel ? `Katman: <b>${escapeXml(layerLabel)}</b><br/>` : '';
  const desc =
    `${layerLine}<b>${escapeXml(a.title)}</b><br/>` +
    `Derinlik: <b>${a.depthM.toFixed(2)} m</b> (${a.depthMinM.toFixed(1)}–${a.depthMaxM.toFixed(1)} m)<br/>` +
    `Boyut: ${a.widthM.toFixed(1)} × ${a.lengthM.toFixed(1)} m (${a.areaM2.toFixed(1)} m²)<br/>` +
    `Güven: %${a.confidencePct} · Kontrast: ${a.contrastSigma.toFixed(1)}σ<br/>` +
    commentBody;

  return `${indentPrefix}<Placemark>
${indentPrefix}  <name>${escapeXml(`${a.id} · ${a.title} (${a.depthM.toFixed(2)} m)`)}</name>
${indentPrefix}  <visibility>${visFlag}</visibility>
${indentPrefix}  <styleUrl>#${a.polarity === 'void' ? 'anomVoidStyle' : 'anomDenseStyle'}</styleUrl>
${indentPrefix}  <description><![CDATA[${desc}]]></description>
${indentPrefix}  <Point>
${indentPrefix}    <altitudeMode>clampToGround</altitudeMode>
${indentPrefix}    <coordinates>${a.x.toFixed(7)},${a.y.toFixed(7)},0</coordinates>
${indentPrefix}  </Point>
${indentPrefix}</Placemark>`;
}

function buildBoundaryAndPinXml(
  params: KmzExportParams,
  layerPrefix: string,
  visFlag: number,
  indentPrefix: string
): string {
  const { west, east, south, north } = getLayerBoundsBox(params.grid);
  const frameName = layerPrefix ? `${layerPrefix} · Tarama Alanı Çerçevesi` : 'Tarama Alanı Çerçevesi';
  const pinName = layerPrefix ? `${layerPrefix} · Tarama Merkezi` : 'Tarama Merkezi';

  return `${indentPrefix}<Placemark>
${indentPrefix}  <name>${escapeXml(frameName)}</name>
${indentPrefix}  <visibility>${visFlag}</visibility>
${indentPrefix}  <styleUrl>#boundaryStyle</styleUrl>
${indentPrefix}  <LineString>
${indentPrefix}    <tessellate>1</tessellate>
${indentPrefix}    <altitudeMode>clampToGround</altitudeMode>
${indentPrefix}    <coordinates>
${indentPrefix}      ${west.toFixed(8)},${south.toFixed(8)},0
${indentPrefix}      ${east.toFixed(8)},${south.toFixed(8)},0
${indentPrefix}      ${east.toFixed(8)},${north.toFixed(8)},0
${indentPrefix}      ${west.toFixed(8)},${north.toFixed(8)},0
${indentPrefix}      ${west.toFixed(8)},${south.toFixed(8)},0
${indentPrefix}    </coordinates>
${indentPrefix}  </LineString>
${indentPrefix}</Placemark>
${indentPrefix}<Placemark>
${indentPrefix}  <name>${escapeXml(pinName)}</name>
${indentPrefix}  <visibility>${visFlag}</visibility>
${indentPrefix}  <styleUrl>#centerPinStyle</styleUrl>
${indentPrefix}  <description>${escapeXml(`Enlem: ${params.centerLat.toFixed(6)}, Boylam: ${params.centerLon.toFixed(6)}`)}</description>
${indentPrefix}  <Point>
${indentPrefix}    <altitudeMode>clampToGround</altitudeMode>
${indentPrefix}    <coordinates>${params.centerLon.toFixed(7)},${params.centerLat.toFixed(7)},0</coordinates>
${indentPrefix}  </Point>
${indentPrefix}</Placemark>`;
}

export function buildKmzDocKml(params: KmzExportParams): string {
  return buildMultiLayerKmzDocKml({
    documentName: `${params.sourceName} · ${params.grid.label}`,
    layers: [params],
  });
}

export function buildMultiLayerKmzDocKml(options: KmzMultiExportOptions): string {
  const { layers } = options;
  if (layers.length === 0) {
    throw new Error('KMZ dışa aktarım için en az bir coğrafi katman gereklidir.');
  }

  let unionWest = Infinity;
  let unionEast = -Infinity;
  let unionSouth = Infinity;
  let unionNorth = -Infinity;
  for (const layer of layers) {
    const { west, east, south, north } = getLayerBoundsBox(layer.grid);
    if (west < unionWest) unionWest = west;
    if (east > unionEast) unionEast = east;
    if (south < unionSouth) unionSouth = south;
    if (north > unionNorth) unionNorth = north;
  }

  const midLat = (unionNorth + unionSouth) * 0.5;
  const midLon = (unionEast + unionWest) * 0.5;
  const midLatRad = (midLat * Math.PI) / 180;
  const spanYMeters = Math.max(10, (unionNorth - unionSouth) * 111320);
  const spanXMeters = Math.max(
    10,
    (unionEast - unionWest) * 111320 * Math.max(0.05, Math.cos(midLatRad))
  );
  const lookAtRangeM = Math.max(110, Math.round(Math.max(spanXMeters, spanYMeters) * 2.35));

  const first = layers[0];
  const isMulti = layers.length > 1;
  const docTitle =
    options.documentName ||
    (isMulti
      ? `AKINCI GEO·TERA PRO · ${layers.length} Katmanlı Analiz`
      : `${first.sourceName} · ${first.grid.label}`);

  const docDescription = isMulti
    ? `Toplam ${layers.length} coğrafi yeraltı analiz katmanı (Coğrafi Katmanlı Analiz Paketi)`
    : `Katman: ${first.grid.label} | Birim: ${first.grid.bounds.unit} | Izgara: ${first.grid.cols}x${first.grid.rows}`;

  // 1. Master Folder: Analiz Katmanları (one checkbox toggles all overlays)
  const overlaysXml = layers
    .map((layer, idx) =>
      buildGroundOverlayXml(
        layer,
        isMulti ? `files/overlay_${idx + 1}.png` : 'files/overlay.png',
        idx + 1,
        '      '
      )
    )
    .join('\n');
  const overlaysFolderXml = `    <Folder>
      <name>${escapeXml(isMulti ? `Analiz Katmanları (${layers.length})` : 'Analiz Katmanı')}</name>
      <visibility>1</visibility>
      <open>0</open>
${overlaysXml}
    </Folder>\n`;

  // 2. Master Folder: Yorumlar ve Anomaliler (SINGLE checkbox toggles all comments/pins across single OR multi layers!)
  const totalAnomalies = layers.reduce((sum, l) => sum + (l.anomalies?.length ?? 0), 0);
  let commentsFolderXml = '';
  if (totalAnomalies > 0) {
    let commentsInnerXml = '';
    if (!isMulti) {
      const visFlag = first.visible !== false ? 1 : 0;
      commentsInnerXml = (first.anomalies ?? [])
        .map((a) => buildAnomalyPlacemarkXml(a, first.layerName, visFlag, '      '))
        .join('\n');
    } else {
      commentsInnerXml = layers
        .map((layer, idx) => {
          const anoms = layer.anomalies ?? [];
          if (anoms.length === 0) return '';
          const visFlag = layer.visible !== false ? 1 : 0;
          const subLabel = layer.layerName || `${idx + 1}. Parça`;
          const placemarks = anoms
            .map((a) => buildAnomalyPlacemarkXml(a, subLabel, visFlag, '        '))
            .join('\n');
          return `      <Folder>
        <name>${escapeXml(`${subLabel} (${anoms.length} yorum)`)}</name>
        <visibility>${visFlag}</visibility>
        <open>0</open>
${placemarks}
      </Folder>`;
        })
        .filter(Boolean)
        .join('\n');
    }

    commentsFolderXml = `    <Folder>
      <name>${escapeXml(`Yorumlar ve Anomaliler (${totalAnomalies})`)}</name>
      <visibility>1</visibility>
      <open>0</open>
${commentsInnerXml}
    </Folder>\n`;
  }

  // 3. Master Folder: Tarama Sınırları ve Merkezler (one checkbox toggles all frames & center pins)
  const boundariesInnerXml = layers
    .map((layer, idx) => {
      const visFlag = layer.visible !== false ? 1 : 0;
      const prefix = isMulti ? layer.layerName || `${idx + 1}. Parça` : '';
      return buildBoundaryAndPinXml(layer, prefix, visFlag, '      ');
    })
    .join('\n');
  const boundariesFolderXml = `    <Folder>
      <name>${escapeXml(isMulti ? 'Tarama Sınırları ve Merkezler' : 'Tarama Sınırı ve Merkez')}</name>
      <visibility>1</visibility>
      <open>0</open>
${boundariesInnerXml}
    </Folder>\n`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
  <Document>
    <name>${escapeXml(docTitle)}</name>
    <open>1</open>
    <description>${escapeXml(docDescription)}</description>
    <LookAt>
      <longitude>${midLon.toFixed(7)}</longitude>
      <latitude>${midLat.toFixed(7)}</latitude>
      <altitude>0</altitude>
      <heading>0</heading>
      <tilt>0</tilt>
      <range>${lookAtRangeM}</range>
      <altitudeMode>clampToGround</altitudeMode>
    </LookAt>
${buildKmzSharedStylesXml()}
${overlaysFolderXml}${commentsFolderXml}${boundariesFolderXml}  </Document>
</kml>
`;
}

async function renderLayerOverlayPngBytes(
  layer: KmzExportParams,
  maxCanvasDim: number
): Promise<Uint8Array> {
  const { grid, colorRamp, showContours, overlayOpacity } = layer;
  const { minX, maxX, minY, maxY, unit } = grid.bounds;
  const isAnomaly = unit === 'Δm';
  const midLatRad = (((minY + maxY) / 2) * Math.PI) / 180;
  const spanXM = Math.max(1e-6, (maxX - minX) * Math.cos(midLatRad));
  const spanYM = Math.max(1e-6, maxY - minY);
  const geoAspect = spanXM / spanYM;
  const minDim = Math.round(maxCanvasDim * 0.6);
  const outW = geoAspect >= 1 ? maxCanvasDim : Math.max(minDim, Math.round(maxCanvasDim * geoAspect));
  const outH = geoAspect >= 1 ? Math.max(minDim, Math.round(maxCanvasDim / geoAspect)) : maxCanvasDim;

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

  const pngBlob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('Harita katmanı PNG görüntüsü oluşturulamadı.'));
    }, 'image/png');
  });

  return new Uint8Array(await pngBlob.arrayBuffer());
}

/**
 * Generates a complete .kmz Blob containing `doc.kml` + `files/overlay.png`
 * matching the exact georeferenced map overlay shown on the Leaflet map.
 */
export async function exportMapOverlayToKmzBlob(params: KmzExportParams): Promise<Blob> {
  return exportMapLayersToKmzBlob({
    documentName: `${params.sourceName} · ${params.grid.label}`,
    layers: [params],
  });
}

/**
 * Generates a complete multi-layer .kmz Blob containing `doc.kml` and one georeferenced
 * `files/overlay_*.png` + anomaly/boundary placemarks for EVERY analysis layer on the map.
 * Compatible with Google Earth Pro, Google Earth Web, QGIS, Global Mapper, and mobile GIS apps.
 */
export async function exportMapLayersToKmzBlob(options: KmzMultiExportOptions): Promise<Blob> {
  const geoLayers = options.layers.filter((l) => l.grid.bounds.isGeographic);
  if (geoLayers.length === 0) {
    throw new Error('KMZ dışa aktarım için coğrafi (WGS84 Enlem/Boylam) koordinatlı katman gereklidir.');
  }

  const maxCanvasDim =
    geoLayers.length === 1
      ? 2400
      : geoLayers.length <= 4
        ? 1800
        : geoLayers.length <= 10
          ? 1400
          : 1024;

  const zipEntries: ZipEntryInput[] = [];
  const kmlText = buildMultiLayerKmzDocKml({
    documentName: options.documentName,
    layers: geoLayers,
  });
  zipEntries.push({
    name: 'doc.kml',
    data: new TextEncoder().encode(kmlText),
  });

  for (let idx = 0; idx < geoLayers.length; idx++) {
    const pngBytes = await renderLayerOverlayPngBytes(geoLayers[idx], maxCanvasDim);
    const entryName =
      geoLayers.length === 1 ? 'files/overlay.png' : `files/overlay_${idx + 1}.png`;
    zipEntries.push({
      name: entryName,
      data: pngBytes,
    });
  }

  const zipBytes = buildZipArchive(zipEntries);
  const bufferCopy = new ArrayBuffer(zipBytes.byteLength);
  new Uint8Array(bufferCopy).set(zipBytes);
  return new Blob([bufferCopy], { type: 'application/vnd.google-earth.kmz' });
}
