import {
  SMARTPHONE_EXPOSURE_FIELDS,
  validManualSmartphoneExposure,
  type SmartphoneExposureField,
  type SmartphonePhoto,
  type SmartphoneResponseSettings,
  type SmartphoneRoi,
} from './smartphone-detection-2026.12.12';

const CHANNELS = ['R', 'G', 'B'] as const;
type Channel = (typeof CHANNELS)[number];

export interface SmartphoneChannelStatistics {
  mean: number;
  median: number;
  standardDeviation: number;
  min: number;
  max: number;
}

export interface SmartphoneRoiAnalysis {
  pixelCount: number;
  opaquePixelCount: number;
  channels: Record<Channel, SmartphoneChannelStatistics> | null;
  underexposedRatio: number;
  overexposedRatio: number;
  saturatedRatio: number;
  excludedRatio: number;
}

function channelStatistics(histogram: Uint32Array, count: number): SmartphoneChannelStatistics {
  const lowerRank = Math.floor((count - 1) / 2);
  const upperRank = Math.floor(count / 2);
  let cumulative = 0;
  let lower: number | undefined;
  let upper: number | undefined;
  let min: number | undefined;
  let max = 0;
  let sum = 0;
  let squares = 0;
  for (let value = 0; value < histogram.length; value += 1) {
    const frequency = histogram[value];
    if (frequency === 0) continue;
    cumulative += frequency;
    min ??= value;
    max = value;
    if (cumulative > lowerRank) lower ??= value;
    if (cumulative > upperRank) upper ??= value;
    sum += frequency * value;
    squares += frequency * value * value;
  }
  const mean = sum / count;
  return {
    mean,
    median: ((lower ?? 0) + (upper ?? 0)) / 2,
    standardDeviation: Math.sqrt(Math.max(0, squares / count - mean ** 2)),
    min: min ?? 0,
    max,
  };
}

export interface SmartphonePixelTile {
  x: number;
  y: number;
  width: number;
  data: Uint8ClampedArray;
}

/** Evaluate pixel centers in the original, EXIF-oriented raster. Tiles keep memory bounded. */
export function analyzeSmartphonePixels(
  roi: Pick<SmartphoneRoi, 'x' | 'y' | 'width' | 'height' | 'shape'>,
  tiles: Iterable<SmartphonePixelTile>,
): SmartphoneRoiAnalysis {
  const red = new Uint32Array(256);
  const green = new Uint32Array(256);
  const blue = new Uint32Array(256);
  let pixelCount = 0;
  let opaquePixelCount = 0;
  let underexposed = 0;
  let overexposed = 0;
  let saturated = 0;
  const centerX = roi.x + roi.width / 2;
  const centerY = roi.y + roi.height / 2;
  const radiusSquared = (Math.min(roi.width, roi.height) / 2) ** 2;
  const right = roi.x + roi.width;
  const bottom = roi.y + roi.height;
  for (const tile of tiles) {
    for (let offset = 0; offset < tile.data.length; offset += 4) {
      const index = offset / 4;
      const x = tile.x + (index % tile.width) + 0.5;
      const y = tile.y + Math.floor(index / tile.width) + 0.5;
      if (x < roi.x || x >= right || y < roi.y || y >= bottom) continue;
      if (roi.shape === 'circle' && (x - centerX) ** 2 + (y - centerY) ** 2 > radiusSquared) continue;
      pixelCount += 1;
      if (tile.data[offset + 3] !== 255) continue;
      opaquePixelCount += 1;
      const r = tile.data[offset];
      const g = tile.data[offset + 1];
      const b = tile.data[offset + 2];
      red[r] += 1;
      green[g] += 1;
      blue[b] += 1;
      if (r <= 5 && g <= 5 && b <= 5) underexposed += 1;
      if (r >= 250 && g >= 250 && b >= 250) overexposed += 1;
      if (r === 255 || g === 255 || b === 255) saturated += 1;
    }
  }
  const fraction = (count: number) => (opaquePixelCount ? count / opaquePixelCount : 0);
  return {
    pixelCount,
    opaquePixelCount,
    channels: opaquePixelCount
      ? {
          R: channelStatistics(red, opaquePixelCount),
          G: channelStatistics(green, opaquePixelCount),
          B: channelStatistics(blue, opaquePixelCount),
        }
      : null,
    underexposedRatio: fraction(underexposed),
    overexposedRatio: fraction(overexposed),
    saturatedRatio: fraction(saturated),
    excludedRatio: pixelCount ? (pixelCount - opaquePixelCount) / pixelCount : 0,
  };
}

export function smartphoneRoiWarnings(analysis: SmartphoneRoiAnalysis): string[] {
  const warnings: string[] = [];
  if (!analysis.opaquePixelCount) warnings.push('ROI 内无有效的完全不透明像素');
  if (analysis.excludedRatio > 0) warnings.push('已排除含透明度的像素');
  if (analysis.underexposedRatio >= 0.05) warnings.push('近黑像素偏多，检查欠曝或低信号');
  if (analysis.overexposedRatio >= 0.05) warnings.push('近白像素偏多，检查过曝');
  if (analysis.saturatedRatio >= 0.05) warnings.push('达到通道上限的像素偏多');
  return warnings;
}

export interface SmartphoneResponse {
  value: number | null;
  issue: string | null;
}

type ChannelValues = Record<Channel, number>;

function accumulateReference(
  store: Map<string, { sums: ChannelValues; count: number }>,
  photoId: string,
  values: ChannelValues,
): void {
  const entry = store.get(photoId) ?? { sums: { R: 0, G: 0, B: 0 }, count: 0 };
  for (const channel of CHANNELS) entry.sums[channel] += values[channel];
  entry.count += 1;
  store.set(photoId, entry);
}

function responseValue(numerator: number, denominator = 1): SmartphoneResponse {
  if (denominator === 0) return { value: null, issue: '响应公式的分母为零' };
  const value = numerator / denominator;
  return Number.isFinite(value)
    ? { value, issue: null }
    : { value: null, issue: '响应值超出有效数值范围' };
}

const CHANNEL_RATIOS = { 'G/R': ['G', 'R'], 'G/B': ['G', 'B'], 'R/B': ['R', 'B'] } as const;

/** Equal weight per reference ROI. A reference is valid only for regions on its own photo. */
export function calculateSmartphoneResponses(
  rois: readonly SmartphoneRoi[],
  analysisById: Readonly<Record<string, SmartphoneRoiAnalysis | undefined>>,
  settings: SmartphoneResponseSettings,
): Record<string, SmartphoneResponse> {
  const measured = new Map<string, ChannelValues>();
  const backgrounds = new Map<string, { sums: ChannelValues; count: number }>();
  const blanks = new Map<string, { sums: ChannelValues; count: number }>();
  for (const roi of rois) {
    const channels = analysisById[roi.id]?.channels;
    if (!channels) continue;
    const { statistic } = settings;
    const values = { R: channels.R[statistic], G: channels.G[statistic], B: channels.B[statistic] };
    measured.set(roi.id, values);
    if (roi.role === 'background') accumulateReference(backgrounds, roi.photoId, values);
    if (roi.role === 'blank') accumulateReference(blanks, roi.photoId, values);
  }

  const { channel, formula } = settings;
  const selectedChannels = channel.split('+') as Channel[];
  const sumSelected = (values: ChannelValues) =>
    selectedChannels.reduce((sum, key) => sum + values[key], 0);

  function forRoi(roi: SmartphoneRoi): SmartphoneResponse {
    const values = measured.get(roi.id);
    if (!values) return { value: null, issue: 'ROI 内无可用像素' };
    const background = backgrounds.get(roi.photoId);
    if (settings.subtractBackground && !background) {
      return { value: null, issue: '当前照片缺少有效背景 ROI' };
    }
    const correction = (key: Channel) =>
      settings.subtractBackground && background ? background.sums[key] / background.count : 0;
    const ratio = CHANNEL_RATIOS[formula as keyof typeof CHANNEL_RATIOS];
    if (ratio) {
      const [numerator, denominator] = ratio;
      return responseValue(values[numerator] - correction(numerator), values[denominator] - correction(denominator));
    }

    const backgroundIntensity = settings.subtractBackground && background
      ? sumSelected(background.sums) / background.count
      : 0;
    const intensity = sumSelected(values) - backgroundIntensity;
    if (formula === 'I') return responseValue(intensity);
    const blank = blanks.get(roi.photoId);
    if (!blank) return { value: null, issue: '当前照片缺少有效空白探针 ROI' };
    const reference = sumSelected(blank.sums) / blank.count - backgroundIntensity;
    switch (formula) {
      case 'I0-I': return responseValue(reference - intensity);
      case 'I/I0': return responseValue(intensity, reference);
      case 'I0/I': return responseValue(reference, intensity);
      case '(I0-I)/I0': return responseValue(reference - intensity, reference);
      case '(I-I0)/I0': return responseValue(intensity - reference, reference);
      default: return { value: null, issue: '无法识别响应公式' };
    }
  }
  return Object.fromEntries(rois.map((roi) => [roi.id, forRoi(roi)]));
}

export const SMARTPHONE_EXPOSURE_LABELS: Record<SmartphoneExposureField, string> = {
  iso: 'ISO',
  exposureTime: '快门时间',
  aperture: '光圈',
};

export function smartphoneExposureReading(photo: SmartphonePhoto, key: SmartphoneExposureField): {
  value: number | undefined;
  source: 'exif' | 'manual' | 'missing';
} {
  const exif = photo.exif[key];
  if (exif !== undefined && Number.isFinite(exif) && exif > 0) return { value: exif, source: 'exif' };
  const manual = photo.manualExposure?.[key];
  if (validManualSmartphoneExposure(key, manual)) return { value: manual, source: 'manual' };
  return { value: undefined, source: 'missing' };
}

const DECIMAL_EXPOSURE_INPUT = /^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;

function decimalExposureInput(text: string): number {
  return DECIMAL_EXPOSURE_INPUT.test(text) ? Number(text) : Number.NaN;
}

/** Return ISO, exposure time in seconds, or the aperture f-number. Empty input clears a manual value. */
export function parseSmartphoneExposureInput(key: SmartphoneExposureField, text: string): number | undefined {
  const input = text.trim();
  if (!input) return undefined;
  if (key === 'exposureTime') {
    const [numerator, denominator = '1', extra] = input.replace(/\s*(?:s|秒)$/i, '').trim().split(/\s*\/\s*/);
    const value = decimalExposureInput(numerator) / decimalExposureInput(denominator);
    if (extra === undefined && validManualSmartphoneExposure(key, value)) return value;
    throw new Error('快门时间须为正数，可输入 1/125 或 0.008 秒');
  }
  const value = decimalExposureInput(key === 'aperture' ? input.replace(/^f\s*\/\s*/i, '') : input);
  if (validManualSmartphoneExposure(key, value)) return value;
  throw new Error(key === 'iso' ? 'ISO 须为正整数' : '光圈须为正数，可输入 f/2.8 或 2.8');
}

export function compareSmartphoneExposure(photos: readonly SmartphonePhoto[]): {
  status: 'unverified' | 'mismatch' | 'consistent' | 'single';
  missing: { id: string; fields: string[] }[];
  mismatches: string[];
  usesManual: boolean;
} {
  const readings = photos.map((photo) => ({
    id: photo.id,
    values: SMARTPHONE_EXPOSURE_FIELDS.map((key) => smartphoneExposureReading(photo, key)),
  }));
  const usesManual = readings.some(({ values }) => values.some(({ source }) => source === 'manual'));
  const missing = readings.flatMap(({ id, values }) => {
    const fields = SMARTPHONE_EXPOSURE_FIELDS.flatMap((key, index) =>
      values[index].source === 'missing' ? [SMARTPHONE_EXPOSURE_LABELS[key]] : [],
    );
    return fields.length ? [{ id, fields }] : [];
  });
  const mismatches = SMARTPHONE_EXPOSURE_FIELDS.flatMap((key, index) => {
    const known = new Set(readings.flatMap(({ values }) => {
      const value = values[index].value;
      return value === undefined ? [] : [value];
    }));
    return known.size > 1 ? [SMARTPHONE_EXPOSURE_LABELS[key]] : [];
  });
  for (const [key, label] of [['model', '手机型号'], ['make', '设备厂商']] as const) {
    const known = new Set(photos.map(({ exif }) => exif[key]?.trim().toLowerCase()).filter(Boolean));
    if (known.size > 1) mismatches.push(label);
  }
  const evidence = { missing, mismatches, usesManual };
  if (mismatches.length) return { status: 'mismatch', ...evidence };
  if (!photos.length || missing.length) return { status: 'unverified', ...evidence };
  return { status: photos.length === 1 ? 'single' : 'consistent', ...evidence };
}
