import {
  AiGuidedCommentaryResponse,
  AiTourStep,
  AnomalyCategory,
  VolumeFilterId,
} from '../types/geo';

export interface CommentaryAnomalyInput {
  id: string;
  title: string;
  category?: AnomalyCategory | string;
  polarity: 'void' | 'dense';
  depthM: number;
  depthMinM: number;
  depthMaxM: number;
  widthM: number;
  lengthM: number;
  areaM2: number;
  azimuthDeg: number;
  peakValue: number;
  contrastSigma: number;
  confidencePct: number;
  surfaceElevM: number | null;
  shortDesc: string;
}

export interface LocalTourBuildParams {
  mode: 'map' | 'vox4d';
  areaM2: number;
  gridLabel: string;
  unit: string;
  minVal: number;
  maxVal: number;
  maxDepthM: number;
  selectedAnomalyId?: string | null;
  anomalies: CommentaryAnomalyInput[];
}

export function pickOptimalVolumeFilter(
  category: string | undefined,
  polarity: 'void' | 'dense'
): VolumeFilterId {
  if (category === 'tunel') {
    return 'Tünel / Koridor Hattı (Ridge)';
  }
  if (category === 'tunel_kapagi') {
    return 'Yapısal Kenar (Tilt Türevi)';
  }
  if (polarity === 'void') {
    return 'Boşluk İzolasyonu (Void Core)';
  }
  return 'Yoğun Yapı / Metal İzolasyonu';
}

function categoryDescription(category: string | undefined, polarity: 'void' | 'dense'): string {
  switch (category) {
    case 'tunel':
      return 'uzunlamasına tünel veya geçiş koridoru';
    case 'tunel_kapagi':
      return 'tünel girişi veya kapak yapısı';
    case 'lahit':
      return 'dikdörtgen lahit veya sanduka odası';
    case 'mezar':
      return 'kapalı mezar veya yeraltı oda boşluğu';
    case 'kup':
      return 'yerel kap veya dairesel anomali';
    case 'duvar_yapi':
      return 'taş duvar veya mimari temel kalıntısı';
    case 'yogun_kutle':
      return 'yüksek yoğunluklu kütle veya metalik hedef';
    default:
      return polarity === 'void' ? 'negatif yeraltı boşluğu' : 'pozitif yoğunluklu yeraltı kütlesi';
  }
}

export function getPublicModeLabel(filterId: VolumeFilterId): string {
  switch (filterId) {
    case 'Nothing':
      return 'Standart Görünüm';
    case 'Çekirdek İzolasyonu (İzole 4D)':
      return 'İzole Çekirdek (4D Kesit)';
    case 'Boşluk İzolasyonu (Void Core)':
      return 'Boşluk Çekirdeği (Void Core)';
    case 'Yoğun Yapı / Metal İzolasyonu':
      return 'Yoğun Yapı & Metal';
    case 'Metal Filtresi (Sadece Metaller)':
      return 'Metal Filtresi (Sadece Metaller)';
    case 'Tünel / Koridor Hattı (Ridge)':
      return 'Tünel / Koridor Hattı';
    case 'Yapısal Kenar (Tilt Türevi)':
      return 'Yapısal Kenar (Tilt)';
    case 'Analitik Sinyal 3D':
      return '3D Analitik Sinyal';
    case 'Derinlik Telafisi (AGC)':
      return 'Derinlik Kazancı (AGC)';
    case 'Laplacian Edge Detect':
      return 'Laplacian Keskin Kenar';
    case 'Sobel Norm':
      return '3B Sobel Gradyan';
    case 'Brightness & Contrast':
      return 'Yüksek Kontrastlı Hacim';
    case 'Gauss':
      return 'Yumuşak Hacim';
    case 'Sobel Max':
      return 'Güçlü Kenar';
    case 'Prewitt':
      return 'Yanal Kontrast';
    case 'Unsharp Mask':
      return 'Ayrıntı Artırma';
    case 'Threshold Crossing':
      return 'Eşik Ayrımı';
    case 'Median':
      return 'Dengeli Hacim';
    case 'Histogram Equalization':
      return 'Ton Dağılımı';
    default:
      return 'Standart Görünüm';
  }
}

function filterExplanation(filterId: VolumeFilterId): string {
  switch (filterId) {
    case 'Çekirdek İzolasyonu (İzole 4D)':
      return 'dış zarf kesiti açılarak iç çekirdek ve eş-derinlik halkaları ortaya çıkarıldı';
    case 'Boşluk İzolasyonu (Void Core)':
      return 'kapalı oda ve yeraltı boşluğu merkezi öne çıkarıldı';
    case 'Yoğun Yapı / Metal İzolasyonu':
      return 'taş kapak, duvar ve yoğun kütle sinyali belirginleştirildi';
    case 'Tünel / Koridor Hattı (Ridge)':
      return 'koridor ekseni ve uzanımı keskinleştirildi';
    case 'Yapısal Kenar (Tilt Türevi)':
      return 'sığ ve derin yapı sınırları eşitlenerek açığa çıkarıldı';
    case 'Analitik Sinyal 3D':
      return 'yoğunluk ve boşluk merkezleri netleştirildi';
    case 'Derinlik Telafisi (AGC)':
      return 'derin katmanlardaki zayıf sinyaller dengelendi';
    case 'Laplacian Edge Detect':
      return 'oda ve yapı sınırları netleştirildi';
    case 'Sobel Norm':
      return 'doğrultu ve duvar hatları açığa çıkarıldı';
    case 'Brightness & Contrast':
      return 'yoğun kütle çekirdeği vurgulandı';
    case 'Gauss':
      return 'hacimsel yapı görünümü belirginleştirildi';
    default:
      return 'hacimsel kesit görünümü ayarlandı';
  }
}

function fmtNum(val: number, decimals = 1): string {
  const fixed = Number(val.toFixed(decimals));
  return String(fixed).replace('.', ' virgül ');
}

export function normalizeTurkishSpeechText(text: string): string {
  return text
    .replace(/Δm/g, 'delta metre')
    .replace(/m²/g, 'metrekare')
    .replace(/(\d+)\.(\d+)/g, '$1 virgül $2')
    .replace(/(\d+(?: virgül \d+)?)\s*m\b/g, '$1 metre')
    .replace(/(\d+(?: virgül \d+)?)\s*σ/g, '$1 sigma')
    .replace(/°/g, ' derece')
    .replace(/%/g, 'yüzde ')
    .replace(/#/g, 'numara ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildLocalGuidedTour(params: LocalTourBuildParams): AiGuidedCommentaryResponse {
  const {
    mode,
    areaM2,
    gridLabel,
    maxDepthM,
    selectedAnomalyId,
    anomalies,
  } = params;

  const validIds = new Set(anomalies.map((a) => a.id));
  const focusList =
    selectedAnomalyId && validIds.has(selectedAnomalyId)
      ? anomalies.filter((a) => a.id === selectedAnomalyId)
      : anomalies.slice(0, 4);

  const steps: AiTourStep[] = [];

  if (focusList.length === 0) {
    steps.push({
      anomalyId: null,
      cameraAction: 'overview',
      targetDepthM: null,
      recommendedFilter: mode === 'vox4d' ? 'Nothing' : null,
      headline: 'Genel Alan Değerlendirmesi',
      narration:
        `${Math.round(areaM2)} metrekarelik tarama alanında ${gridLabel} katmanı inceleniyor. ` +
        `Mevcut eşik değerlerinde kritik bir yeraltı anomalisi tespit edilmedi; zemin değerleri doğal dağılım gösteriyor.`,
      audioBase64: '',
      mimeType: 'audio/wav',
    });
    return {
      title: mode === 'vox4d' ? '4D Yeraltı Modeli Saha Yorumu' : 'Harita Üzeri Saha Yorumu',
      voiceName: 'tr-TR-Erkek',
      ttsFallback: true,
      engineSource: 'local',
      steps,
    };
  }

  const voidCount = anomalies.filter((a) => a.polarity === 'void').length;
  const denseCount = anomalies.length - voidCount;

  steps.push({
    anomalyId: null,
    cameraAction: 'overview',
    targetDepthM: null,
    recommendedFilter: mode === 'vox4d' ? 'Nothing' : null,
    headline: mode === 'vox4d' ? '4D Hacim Genel Görünümü' : 'Saha Genel Görünümü',
    narration:
      mode === 'vox4d'
        ? `${Math.round(areaM2)} metrekarelik alanın ${fmtNum(maxDepthM, 1)} metre derinliğe kadar 4 boyutlu yeraltı modeli inceleniyor. ` +
          `Toplam ${anomalies.length} hedef içinde ${voidCount} boşluk ve ${denseCount} yoğun kütle sinyali öne çıkıyor; şimdi hedefleri tek tek açığa çıkaralım.`
        : `${Math.round(areaM2)} metrekarelik uydu tarama alanında ${gridLabel} katmanı üzerinde ${anomalies.length} belirgin anomali saptandı. ` +
          `Şimdi en yüksek güven oranına sahip hedeflere sırasıyla yakınlaşarak detayları inceleyelim.`,
    audioBase64: '',
    mimeType: 'audio/wav',
  });

  for (const a of focusList) {
    const recFilter: VolumeFilterId | null =
      mode === 'vox4d' ? pickOptimalVolumeFilter(a.category, a.polarity) : null;
    const kindText = categoryDescription(a.category, a.polarity);
    const numId = a.id.replace('#', '');
    const signalDesc =
      a.polarity === 'void' ? 'negatif boşluk sinyali' : 'pozitif yoğunluk sinyali';

    const elevPart =
      a.surfaceElevM !== null
        ? ` Yüzey rakımı ${fmtNum(a.surfaceElevM, 1)} metre seviyesinde.`
        : '';

    const modeActionPart =
      mode === 'vox4d' && recFilter
        ? ` Kesit düzlemleri doğrudan bu hedefin derinliğine hizalandı ve ${filterExplanation(recFilter)}.`
        : '';

    steps.push({
      anomalyId: a.id,
      cameraAction: mode === 'vox4d' ? 'orbit_inspect' : 'zoom_in',
      targetDepthM: a.depthM,
      recommendedFilter: recFilter,
      headline: `${a.id} · ${a.title}`,
      narration:
        `${numId} numaralı hedefte, tahmini ${fmtNum(a.depthM, 1)} metre derinlikte (${fmtNum(a.depthMinM, 1)} ile ${fmtNum(a.depthMaxM, 1)} metre bandında) bir ${kindText} görülüyor. ` +
        `Yaklaşık ${fmtNum(a.widthM, 1)} çarpı ${fmtNum(a.lengthM, 1)} metre boyutunda, ${fmtNum(a.areaM2, 1)} metrekarelik bu alan ${a.azimuthDeg} derece yönelime, ` +
        `${fmtNum(a.contrastSigma, 1)} sigma kontrastla yüzde ${Math.round(a.confidencePct)} güven oranında ${signalDesc} veriyor.${elevPart}${modeActionPart}`,
      audioBase64: '',
      mimeType: 'audio/wav',
    });
  }

  const primary = focusList[0];
  steps.push({
    anomalyId: null,
    cameraAction: 'zoom_out',
    targetDepthM: null,
    recommendedFilter: mode === 'vox4d' ? 'Nothing' : null,
    headline: 'Özet ve Sonuç',
    narration:
      `Genel değerlendirmede en dikkat çekici hedef, ${fmtNum(primary.depthM, 1)} metre derinlikteki ` +
      `${primary.id.replace('#', '')} numaralı ${categoryDescription(primary.category, primary.polarity)} olarak öne çıkıyor. ` +
      `Diğer hedeflerle birlikte saha analizi tamamlandı; dilerseniz listeden dilediğiniz noktayı tekrar inceleyebilirsiniz.`,
    audioBase64: '',
    mimeType: 'audio/wav',
  });

  return {
    title: mode === 'vox4d' ? '4D Yeraltı Modeli Rehberli Yorumu' : 'Harita Üzeri Rehberli Saha Yorumu',
    voiceName: 'tr-TR-Erkek',
    ttsFallback: true,
    engineSource: 'local',
    steps,
  };
}
