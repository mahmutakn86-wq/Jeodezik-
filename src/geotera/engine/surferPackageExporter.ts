import {
  ColorRampId,
  ProcessedGrid,
  SurferBackgroundSuite,
} from '../types/geo';
import {
  getColorRampStops,
  renderGeoOverlayCanvas,
} from './surferPipeline';
import { buildZipArchive, ZipEntryInput } from './kmzExporter';

export interface SurferPackageParams {
  suite: SurferBackgroundSuite;
  colorRamp: ColorRampId;
  removeAxes: boolean;
}

interface UniqueLayerSpec {
  id: string;
  grdName: string;
  pngName: string;
  title: string;
  surferColX: number;
  surferRowY: number;
  shaded: boolean;
  useTopoPalette?: boolean;
}

const UNIQUE_LAYER_SPECS: UniqueLayerSpec[] = [
  {
    id: 'mod1_f1',
    grdName: 'MOD1_Katman1.grd',
    pngName: '01_MOD1_Katman1.png',
    title: 'MOD 1 - Katman 1',
    surferColX: 1.0,
    surferRowY: 20.0,
    shaded: false,
  },
  {
    id: 'mod1_f2',
    grdName: 'MOD1_Katman2.grd',
    pngName: '02_MOD1_Katman2.png',
    title: 'MOD 1 - Katman 2',
    surferColX: 9.0,
    surferRowY: 20.0,
    shaded: false,
  },
  {
    id: 'mod1_f3',
    grdName: 'MOD1_Katman3.grd',
    pngName: '03_MOD1_Katman3.png',
    title: 'MOD 1 - Katman 3',
    surferColX: 17.0,
    surferRowY: 20.0,
    shaded: false,
  },
  {
    id: 'mod2_f1',
    grdName: 'MOD2_Katman1.grd',
    pngName: '04_MOD2_Katman1.png',
    title: 'MOD 2 - Katman 1',
    surferColX: 1.0,
    surferRowY: 11.0,
    shaded: true,
  },
  {
    id: 'mod2_f2',
    grdName: 'MOD2_Katman2.grd',
    pngName: '05_MOD2_Katman2.png',
    title: 'MOD 2 - Katman 2',
    surferColX: 9.0,
    surferRowY: 11.0,
    shaded: true,
  },
  {
    id: 'mod2_f3',
    grdName: 'MOD2_Katman3.grd',
    pngName: '06_MOD2_Katman3.png',
    title: 'MOD 2 - Katman 3',
    surferColX: 17.0,
    surferRowY: 11.0,
    shaded: true,
  },
];

const TERRAIN_LAYER_SPEC: UniqueLayerSpec = {
  id: 'terrain',
  grdName: 'Topografya_Yuzeyi.grd',
  pngName: '07_Topografya_Yuzeyi.png',
  title: 'Topografya Yüzeyi',
  surferColX: 26.0,
  surferRowY: 20.0,
  shaded: true,
  useTopoPalette: true,
};

/**
 * High-precision Surfer ASCII Grid (DSAA) serializer (6 decimal places for Z
 * so subtle Δm anomaly filters such as F3 never collapse to 0.000).
 */
export function serializeHighPrecisionSurferGrd(grid: ProcessedGrid): string {
  const { cols, rows, bounds, values } = grid;
  const isAnomaly = bounds.unit === 'Δm';
  const zDecimals = isAnomaly ? 6 : 3;
  const lines: string[] = [
    'DSAA',
    `${cols} ${rows}`,
    `${bounds.minX.toFixed(6)} ${bounds.maxX.toFixed(6)}`,
    `${bounds.minY.toFixed(6)} ${bounds.maxY.toFixed(6)}`,
    `${bounds.minZ.toFixed(zDecimals)} ${bounds.maxZ.toFixed(zDecimals)}`,
  ];
  for (let r = 0; r < rows; r++) {
    const rowVals: string[] = [];
    for (let c = 0; c < cols; c++) {
      rowVals.push(values[r * cols + c].toFixed(zDecimals));
    }
    lines.push(rowVals.join(' '));
  }
  return lines.join('\r\n') + '\r\n';
}

/**
 * Generates a space-delimited Golden Software Surfer .CLR file (`ColorMap 1 1`)
 * so `ColorMap.LoadFile` parses cleanly across all Surfer versions.
 */
export function buildSurferClrFromStops(
  rawStops: Array<{ stop: number; color: [number, number, number] }>
): string {
  const stops = rawStops
    .map((s) => ({ stop: s.stop, color: [...s.color] as [number, number, number] }))
    .sort((a, b) => a.stop - b.stop);
  if (stops.length === 0) {
    return 'ColorMap 1 1\r\n0.000000 0 0 255\r\n100.000000 255 0 0\r\n';
  }
  if (stops[0].stop > 0) {
    stops.unshift({ stop: 0, color: stops[0].color });
  }
  if (stops[stops.length - 1].stop < 1) {
    stops.push({ stop: 1, color: stops[stops.length - 1].color });
  }

  const lines = ['ColorMap 1 1'];
  for (const s of stops) {
    const pct = Math.max(0, Math.min(100, s.stop * 100));
    lines.push(`${pct.toFixed(6)} ${s.color[0]} ${s.color[1]} ${s.color[2]}`);
  }
  return lines.join('\r\n') + '\r\n';
}

export function buildSurferClrContent(rampId: ColorRampId): string {
  return buildSurferClrFromStops(getColorRampStops(rampId));
}

export function buildSurferScripterBas(params: {
  removeAxes: boolean;
  title: string;
  includeTerrain: boolean;
}): string {
  const safeTitle = params.title.replace(/"/g, "'");
  const removeAxesFlag = params.removeAxes ? 'True' : 'False';

  const specs = params.includeTerrain
    ? [...UNIQUE_LAYER_SPECS, TERRAIN_LAYER_SPEC]
    : UNIQUE_LAYER_SPECS;

  const placementCalls = specs.map((sp) => {
    const palFile = sp.useTopoPalette ? 'topografya_topo.clr' : 'akinci_spektrum.clr';
    const shadedFlag = sp.shaded ? 'True' : 'False';
    return `    AddUnique2DLayer Doc, GridDir & "${sp.grdName}", PalDir & "${palFile}", "${sp.title}", ${sp.surferColX.toFixed(1)}, ${sp.surferRowY.toFixed(1)}, ${shadedFlag}, RemoveAxes`;
  });

  const lines = [
    '\' AKINCI GEO&TERA PRO - Benzersiz Katmanlar (Tekrarsiz, 2B, Kontur ve 3D Yok)',
    '\' Katmanlar: MOD 1 + MOD 2 + Topografya Yüzeyi',
    '',
    'Option Explicit',
    '',
    'Sub RemoveMapAxes(MapObj As Object)',
    '    On Error Resume Next',
    '    Dim i As Integer',
    '    If MapObj Is Nothing Then Exit Sub',
    '    For i = MapObj.Axes.Count To 1 Step -1',
    '        MapObj.Axes.Item(i).Delete',
    '    Next i',
    '    Err.Clear',
    'End Sub',
    '',
    'Sub ApplyPaletteSafe(MapObj As Object, ClrPath As String, Shaded As Boolean)',
    '    On Error Resume Next',
    '    If MapObj Is Nothing Then Exit Sub',
    '    MapObj.Overlays(1).ColorMap.LoadFile(ClrPath)',
    '    If Err.Number <> 0 Then',
    '        Err.Clear',
    '        MapObj.ColorMap.LoadFile(ClrPath)',
    '    End If',
    '    Err.Clear',
    '    MapObj.Overlays(1).ShowHillShade = Shaded',
    '    Err.Clear',
    'End Sub',
    '',
    'Sub PlaceLabel(Doc As Object, XPos As Double, YPos As Double, LabelText As String, FontSize As Integer)',
    '    On Error Resume Next',
    '    Dim Lbl As Object',
    '    Set Lbl = Doc.Shapes.AddText(XPos, YPos, LabelText)',
    '    If Not Lbl Is Nothing Then',
    '        Lbl.Font.Bold = True',
    '        Lbl.Font.Size = FontSize',
    '    End If',
    '    Err.Clear',
    'End Sub',
    '',
    'Sub AddUnique2DLayer(Doc As Object, GridPath As String, ClrPath As String, LabelText As String, XPos As Double, YPos As Double, Shaded As Boolean, RemoveAxes As Boolean)',
    '    On Error Resume Next',
    '    PlaceLabel Doc, XPos, YPos + 0.65, LabelText, 11',
    '    Dim MapObj As Object',
    '    Set MapObj = Doc.Shapes.AddColorReliefMap(GridFileName:=GridPath)',
    '    If Err.Number <> 0 Or MapObj Is Nothing Then',
    '        Err.Clear',
    '        Set MapObj = Doc.Shapes.AddColorRelief(GridFileName:=GridPath)',
    '    End If',
    '    If Err.Number <> 0 Or MapObj Is Nothing Then',
    '        Err.Clear',
    '        Set MapObj = Doc.Shapes.AddImageMap(GridFileName:=GridPath)',
    '    End If',
    '    Err.Clear',
    '    If Not MapObj Is Nothing Then',
    '        MapObj.Left = XPos',
    '        MapObj.Top = YPos',
    '        ApplyPaletteSafe MapObj, ClrPath, Shaded',
    '        If RemoveAxes Then RemoveMapAxes MapObj',
    '    End If',
    '    Err.Clear',
    'End Sub',
    '',
    'Sub Main',
    '    Dim BaseDir As String',
    '    BaseDir = Trim$(Command$)',
    '    BaseDir = Replace(BaseDir, Chr$(34), "")',
    '    If BaseDir = "" Then BaseDir = CurDir$()',
    '    If Right$(BaseDir, 1) = "\\" Then BaseDir = Left$(BaseDir, Len(BaseDir) - 1)',
    '',
    '    Dim GridDir As String',
    '    Dim PalDir As String',
    '    Dim OutSrf As String',
    '    GridDir = BaseDir & "\\grids\\"',
    '    PalDir = BaseDir & "\\palette\\"',
    '    OutSrf = BaseDir & "\\AKINCI_MOD1_MOD2.srf"',
    '',
    '    Dim SurferApp As Object',
    '    Set SurferApp = CreateObject("Surfer.Application")',
    '    SurferApp.Visible = False',
    '',
    '    Dim Doc As Object',
    '    Set Doc = SurferApp.Documents.Add(1)',
    '',
    `    Dim RemoveAxes As Boolean: RemoveAxes = ${removeAxesFlag}`,
    '',
    `    PlaceLabel Doc, 1.0, 23.6, "${safeTitle}", 14`,
    '    PlaceLabel Doc, 1.0, 21.8, "MOD 1 (Katman 1 - 3)", 12',
    '    PlaceLabel Doc, 1.0, 12.8, "MOD 2 (Katman 1 - 3)", 12',
    ...(params.includeTerrain ? ['    PlaceLabel Doc, 26.0, 21.8, "TOPOGRAFYA YUZEYI", 12'] : []),
    '',
    ...placementCalls,
    '',
    '    On Error Resume Next',
    '    Doc.Windows.Item(1).Zoom(7)',
    '    Doc.Windows.Item(1).ZoomToExtents',
    '    Err.Clear',
    '',
    '    Doc.SaveAs(FileName:=OutSrf)',
    '    Doc.Close(False)',
    '    SurferApp.Quit',
    'End Sub',
  ];

  return lines.join('\r\n') + '\r\n';
}

export function buildSurferAutoLaunchPs1(params: {
  removeAxes: boolean;
  title: string;
  includeTerrain: boolean;
}): string {
  const safeTitle = params.title.replace(/'/g, "''");
  const psRemoveAxes = params.removeAxes ? '$true' : '$false';

  const specs = params.includeTerrain
    ? [...UNIQUE_LAYER_SPECS, TERRAIN_LAYER_SPEC]
    : UNIQUE_LAYER_SPECS;

  const layerEntriesPs = specs.map((sp, idx) => {
    const palFile = sp.useTopoPalette ? 'topografya_topo.clr' : 'akinci_spektrum.clr';
    const comma = idx < specs.length - 1 ? ',' : '';
    return `        @{ grid = "${sp.grdName}"; clr = "${palFile}"; title = "${sp.title}"; x = ${sp.surferColX.toFixed(1)}; y = ${sp.surferRowY.toFixed(1)}; shaded = ${sp.shaded ? '$true' : '$false'} }${comma}`;
  });

  const lines = [
    '$ErrorActionPreference = "Stop"',
    '$baseDir = $PSScriptRoot',
    '$gridDir = Join-Path $baseDir "grids"',
    '$palDir = Join-Path $baseDir "palette"',
    '$srfPath = Join-Path $baseDir "AKINCI_MOD1_MOD2.srf"',
    '',
    'function Remove-MapAxes($mapObj) {',
    '    if ($null -eq $mapObj) { return }',
    '    try {',
    '        for ($i = $mapObj.Axes.Count; $i -ge 1; $i--) {',
    '            try { $mapObj.Axes.Item($i).Delete() } catch {}',
    '        }',
    '    } catch {}',
    '}',
    '',
    'function Set-PaletteSafe($mapObj, $clrFile, [bool]$shaded) {',
    '    if ($null -eq $mapObj) { return }',
    '    if (Test-Path $clrFile) {',
    '        $loaded = $false',
    '        try { $mapObj.Overlays.Item(1).ColorMap.LoadFile($clrFile); $loaded = $true } catch {}',
    '        if (-not $loaded) {',
    '            try { $mapObj.ColorMap.LoadFile($clrFile) } catch {}',
    '        }',
    '    }',
    '    try { $mapObj.Overlays.Item(1).ShowHillShade = $shaded } catch {}',
    '}',
    '',
    'function Add-LabelSafe($doc, [double]$x, [double]$y, [string]$text, [int]$size) {',
    '    try {',
    '        $lbl = $doc.Shapes.AddText($x, $y, $text)',
    '        $lbl.Font.Bold = $true',
    '        $lbl.Font.Size = $size',
    '    } catch {}',
    '}',
    '',
    '$surfer = $null',
    '$wasAlreadyOpen = $false',
    'try {',
    '    $surfer = [Runtime.InteropServices.Marshal]::GetActiveObject("Surfer.Application")',
    '    if ($null -ne $surfer) { $wasAlreadyOpen = $true }',
    '} catch {',
    '    $wasAlreadyOpen = $false',
    '}',
    '',
    'if (-not $wasAlreadyOpen) {',
    '    try {',
    '        $surfer = New-Object -ComObject Surfer.Application',
    '    } catch {',
    '        $scripterExe = Get-ChildItem -Path @("C:\\Program Files\\Golden Software\\Surfer*", "C:\\Program Files (x86)\\Golden Software\\Surfer*") -Filter "Scripter.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1',
    '        if ($null -ne $scripterExe) {',
    '            & $scripterExe.FullName -x (Join-Path $baseDir "KATMAN_OLUSTUR.bas") $baseDir | Out-Null',
    '            if (Test-Path $srfPath) {',
    '                Start-Process -FilePath $srfPath',
    '                exit 0',
    '            }',
    '        }',
    '        Write-Host "Harici katman uygulamasi veya COM kaydi bulunamadi." -ForegroundColor Red',
    '        exit 1',
    '    }',
    '}',
    '',
    'try {',
    '    $surfer.Visible = $wasAlreadyOpen',
    '    $doc = $surfer.Documents.Add(1)',
    `    $rmAxes = ${psRemoveAxes}`,
    '',
    `    Add-LabelSafe $doc 1.0 23.6 '${safeTitle}' 14`,
    '    Add-LabelSafe $doc 1.0 21.8 "MOD 1 (Katman 1 - 3)" 12',
    '    Add-LabelSafe $doc 1.0 12.8 "MOD 2 (Katman 1 - 3)" 12',
    ...(params.includeTerrain ? ['    Add-LabelSafe $doc 26.0 21.8 "TOPOGRAFYA YUZEYI" 12'] : []),
    '',
    '    $layers = @(',
    ...layerEntriesPs,
    '    )',
    '',
    '    foreach ($ly in $layers) {',
    '        $gp = Join-Path $gridDir $ly.grid',
    '        $cp = Join-Path $palDir $ly.clr',
    '        if (-not (Test-Path $gp)) { continue }',
    '        $xPos = [double]$ly.x',
    '        $yPos = [double]$ly.y',
    '        $shaded = [bool]$ly.shaded',
    '',
    '        Add-LabelSafe $doc $xPos ($yPos + 0.65) $ly.title 11',
    '        $mapObj = $null',
    '        try { $mapObj = $doc.Shapes.AddColorReliefMap($gp) } catch {',
    '            try { $mapObj = $doc.Shapes.AddColorRelief($gp) } catch {',
    '                try { $mapObj = $doc.Shapes.AddImageMap($gp) } catch {}',
    '            }',
    '        }',
    '        if ($null -ne $mapObj) {',
    '            $mapObj.Left = $xPos',
    '            $mapObj.Top = $yPos',
    '            Set-PaletteSafe $mapObj $cp $shaded',
    '            if ($rmAxes) { Remove-MapAxes $mapObj }',
    '        }',
    '    }',
    '',
    '    try { $doc.Windows.Item(1).Zoom(7) } catch {}',
    '    try { $doc.Windows.Item(1).ZoomToExtents() } catch {}',
    '',
    '    if (Test-Path $srfPath) { Remove-Item -Force $srfPath -ErrorAction SilentlyContinue }',
    '    $doc.SaveAs($srfPath)',
    '',
    '    if (-not $wasAlreadyOpen) {',
    '        $surferExe = ""',
    '        try { $surferExe = Join-Path $surfer.Path "Surfer.exe" } catch {}',
    '        try { $doc.Close($false) } catch {}',
    '        try { $surfer.Quit() } catch {}',
    '        try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($doc) } catch {}',
    '        try { [void][Runtime.InteropServices.Marshal]::ReleaseComObject($surfer) } catch {}',
    '        [GC]::Collect()',
    '        [GC]::WaitForPendingFinalizers()',
    '',
    '        if ($surferExe -and (Test-Path $surferExe)) {',
    '            Start-Process -FilePath $surferExe -ArgumentList "`"$srfPath`""',
    '        } else {',
    '            Start-Process -FilePath $srfPath',
    '        }',
    '    } else {',
    '        $surfer.Visible = $true',
    '    }',
    '} catch {',
    '    Write-Host ("Katman otomasyon hatasi: " + $_.Exception.Message) -ForegroundColor Red',
    '    if (-not $wasAlreadyOpen -and $null -ne $surfer) {',
    '        try { $surfer.Quit() } catch {}',
    '    }',
    '    exit 1',
    '}',
  ];

  // UTF-8 BOM prefix ensures Windows PowerShell 5.1 parses script and paths cleanly
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export function buildSurferBatchLauncher(): string {
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    'powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0KATMAN_OTOMATIK_AC.ps1"',
    'if errorlevel 1 (',
    '    echo.',
    '    echo Katman paketi otomatik acilamadi. Sistem kurulumunu kontrol edin.',
    '    pause',
    ')',
  ];

  return lines.join('\r\n') + '\r\n';
}

function resolvePackageFolderName(sourceName: string): string {
  if (sourceName.includes('Yöntem 1')) return 'AKINCI_Yontem1_Katmanlar';
  if (sourceName.includes('Yöntem 2')) return 'AKINCI_Yontem2_Katmanlar';
  if (sourceName.includes('Yöntem 3')) return 'AKINCI_Yontem3_Katmanlar';
  return 'AKINCI_Katmanlar';
}

function buildReadmeTxt(sourceName: string, folderName: string, hasTerrain: boolean): string {
  const totalLayers = hasTerrain ? 7 : 6;
  const lines = [
    `AKINCI GEO-TERA PRO - ${totalLayers} BENZERSIZ KATMAN PAKETI`,
    `Analiz: ${sourceName}`,
    `Klasor: ${folderName}`,
    '===============================================================================',
    '',
    'TEKRARSIZ KATMANLAR (AYNI KATMAN YOKTUR, KONTUR VE 3D YOKTUR):',
    '  1. MOD 1 - Katman 1',
    '  2. MOD 1 - Katman 2',
    '  3. MOD 1 - Katman 3',
    '  4. MOD 2 - Katman 1',
    '  5. MOD 2 - Katman 2',
    '  6. MOD 2 - Katman 3',
    ...(hasTerrain ? ['  7. Topografya Yüzeyi'] : []),
    '',
    'KLASOR YAPISI:',
    `  ${folderName}/katmanlar_png/           -> Her katmanin bireysel PNG goruntusu`,
    `  ${folderName}/grids/                   -> Her katmanin .GRD izgara dosyasi`,
    `  ${folderName}/palette/                 -> Uyumlu .CLR renk paletleri`,
    `  ${folderName}/KATMAN_OLUSTUR_VE_AC.bat -> Tek tikla katman acici`,
    `  ${folderName}/KATMAN_OTOMATIK_AC.ps1   -> Otomatik katman olusturma betigi`,
    `  ${folderName}/KATMAN_OLUSTUR.bas       -> Yedek katman betigi`,
    '',
    'KULLANIM:',
    '  1. Bu ZIP dosyasini cikartin (tum dosyalar tek klasor icinde olusur).',
    `  2. "${folderName}" klasoru icindeki "KATMAN_OLUSTUR_VE_AC.bat" dosyasina cift tiklayin.`,
  ];
  return lines.join('\r\n') + '\r\n';
}

function canvasToPngBytes(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('PNG kodlanamadi.'));
        return;
      }
      blob
        .arrayBuffer()
        .then((ab) => resolve(new Uint8Array(ab)))
        .catch(reject);
    }, 'image/png');
  });
}

export async function exportSurferPackageToZipBlob(
  params: SurferPackageParams
): Promise<Blob> {
  const { suite, colorRamp, removeAxes } = params;
  const encoder = new TextEncoder();
  const entries: ZipEntryInput[] = [];
  const folderName = resolvePackageFolderName(suite.sourceName);

  const gridById = new Map<string, ProcessedGrid>();
  for (const g of suite.formats) {
    gridById.set(g.id, g);
  }

  for (const spec of UNIQUE_LAYER_SPECS) {
    const grid = gridById.get(spec.id);
    if (!grid) continue;
    entries.push({
      name: `${folderName}/grids/${spec.grdName}`,
      data: encoder.encode(serializeHighPrecisionSurferGrd(grid)),
    });
  }

  const hasTerrain = Boolean(suite.terrainGrid);
  if (suite.terrainGrid) {
    entries.push({
      name: `${folderName}/grids/${TERRAIN_LAYER_SPEC.grdName}`,
      data: encoder.encode(serializeHighPrecisionSurferGrd(suite.terrainGrid)),
    });
  }

  // Space-delimited Golden Software Surfer .clr files
  entries.push({
    name: `${folderName}/palette/akinci_spektrum.clr`,
    data: encoder.encode(buildSurferClrContent(colorRamp)),
  });
  entries.push({
    name: `${folderName}/palette/topografya_topo.clr`,
    data: encoder.encode(buildSurferClrContent('topo')),
  });

  // Render strictly unique PNGs (1 PNG per unique grid, zero duplicates, zero contours, zero 3D)
  if (typeof document !== 'undefined') {
    const pngJobs: Array<Promise<{ name: string; data: Uint8Array }>> = [];

    for (const spec of UNIQUE_LAYER_SPECS) {
      const grid = gridById.get(spec.id);
      if (!grid) continue;
      const canvas = renderGeoOverlayCanvas(
        grid,
        colorRamp,
        false,
        2048,
        1708,
        undefined,
        spec.shaded
      );
      pngJobs.push(
        canvasToPngBytes(canvas).then((data) => ({
          name: `${folderName}/katmanlar_png/${spec.pngName}`,
          data,
        }))
      );
    }

    if (suite.terrainGrid) {
      const terrainCanvas = renderGeoOverlayCanvas(
        suite.terrainGrid,
        'topo',
        false,
        2048,
        1708,
        undefined,
        true
      );
      pngJobs.push(
        canvasToPngBytes(terrainCanvas).then((data) => ({
          name: `${folderName}/katmanlar_png/${TERRAIN_LAYER_SPEC.pngName}`,
          data,
        }))
      );
    }

    const renderedEntries = await Promise.all(pngJobs);
    entries.push(...renderedEntries);
  }

  const title = `${suite.sourceName} - Benzersiz Katmanlar (MOD 1, MOD 2${hasTerrain ? ', Topografya' : ''})`;

  entries.push({
    name: `${folderName}/KATMAN_OTOMATIK_AC.ps1`,
    data: encoder.encode(
      buildSurferAutoLaunchPs1({
        removeAxes,
        title,
        includeTerrain: hasTerrain,
      })
    ),
  });

  entries.push({
    name: `${folderName}/KATMAN_OLUSTUR.bas`,
    data: encoder.encode(
      buildSurferScripterBas({
        removeAxes,
        title,
        includeTerrain: hasTerrain,
      })
    ),
  });

  entries.push({
    name: `${folderName}/KATMAN_OLUSTUR_VE_AC.bat`,
    data: encoder.encode(buildSurferBatchLauncher()),
  });

  entries.push({
    name: `${folderName}/OKU_BENI.txt`,
    data: encoder.encode(buildReadmeTxt(suite.sourceName, folderName, hasTerrain)),
  });

  const zipBytes = buildZipArchive(entries);
  const bufferCopy = new ArrayBuffer(zipBytes.byteLength);
  new Uint8Array(bufferCopy).set(zipBytes);
  return new Blob([bufferCopy], { type: 'application/zip' });
}
