import {
  createCalibrationInverseState,
  normalizeCalibrationInverseState,
  type CalibrationInverseState,
} from './calibration-inverse-state-2026.12.6';
import { defaultStyle, type ChartStyle } from './types';
import type { SmartphoneRoiAnalysis } from './smartphone-analysis-2026.12.12';

export const SMARTPHONE_EXPOSURE_FIELDS = ['iso', 'exposureTime', 'aperture'] as const;
export type SmartphoneExposureField = (typeof SMARTPHONE_EXPOSURE_FIELDS)[number];
export type SmartphoneExposureValues = Partial<Record<SmartphoneExposureField, number>>;

export interface SmartphoneExif extends SmartphoneExposureValues {
  model?: string;
  make?: string;
}

export interface SmartphonePhoto {
  id: string;
  name: string;
  /** Original encoded file including its metadata. Rotation is a display transform. */
  src: string;
  width: number;
  height: number;
  rotation: 0 | 90 | 180 | 270;
  exif: SmartphoneExif;
  manualExposure?: SmartphoneExposureValues;
}

export const SMARTPHONE_ROLES = {
  blank: '空白探针',
  background: '背景',
  standard: '标准样品',
  unknown: '未知样品',
} as const;

export interface SmartphoneRoi {
  id: string;
  photoId: string;
  name: string;
  shape: 'rectangle' | 'circle';
  role: keyof typeof SMARTPHONE_ROLES;
  x: number;
  y: number;
  width: number;
  height: number;
  concentration: string;
  sampleNumber: string;
  dilution: string;
  root: '' | 'low' | 'high';
  replicate: string;
}

export const SMARTPHONE_FORMULAS = {
  I: 'I',
  'I0-I': 'I₀−I',
  'I/I0': 'I/I₀',
  'I0/I': 'I₀/I',
  '(I0-I)/I0': '(I₀−I)/I₀',
  '(I-I0)/I0': '(I−I₀)/I₀',
  'G/R': 'G/R',
  'G/B': 'G/B',
  'R/B': 'R/B',
} as const;

export const SMARTPHONE_CHANNELS = ['R', 'G', 'B', 'R+G', 'R+B', 'G+B', 'R+G+B'] as const;

export interface SmartphoneResponseSettings {
  channel: (typeof SMARTPHONE_CHANNELS)[number];
  statistic: 'mean' | 'median';
  formula: keyof typeof SMARTPHONE_FORMULAS;
  subtractBackground: boolean;
}

export interface SmartphoneFitSettings {
  unit: string;
  min: string;
  max: string;
  blankRepeats: string;
  blankProtocol?: string;
  lodFactor: 3 | 3.3;
  open: boolean;
  style: ChartStyle;
}

export interface StoredSmartphoneAnalysis {
  signature: string;
  analysis: SmartphoneRoiAnalysis;
}

export interface SmartphoneSheet {
  photos: SmartphonePhoto[];
  rois: SmartphoneRoi[];
  measurements: Record<string, StoredSmartphoneAnalysis>;
  response: SmartphoneResponseSettings;
  fit: SmartphoneFitSettings;
  inverse: CalibrationInverseState;
  equationProtocol: string;
}

export function createSmartphoneSheet(unit = 'µmol/L'): SmartphoneSheet {
  return {
    photos: [],
    rois: [],
    measurements: {},
    response: { channel: 'G', statistic: 'mean', formula: 'I', subtractBackground: false },
    fit: {
      unit, min: '', max: '', blankRepeats: '', lodFactor: 3.3, open: false,
      style: { ...defaultStyle('calibration'), xLabel: '', yLabel: '' },
    },
    inverse: createCalibrationInverseState(unit),
    equationProtocol: '',
  };
}

export function createSmartphoneRoi(
  photoId: string,
  shape: SmartphoneRoi['shape'],
  { x, y, width, height }: Pick<SmartphoneRoi, 'x' | 'y' | 'width' | 'height'>,
): SmartphoneRoi {
  const id = createSmartphoneId();
  return {
    id, photoId, name: '样品', sampleNumber: id.slice(-6), shape, role: 'unknown', x, y, width, height,
    concentration: '', dilution: '1', root: '', replicate: '',
  };
}

export function createSmartphoneId(): string {
  return globalThis.crypto.randomUUID?.() ??
    Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
}

export function isSmartphoneRatio(formula: SmartphoneResponseSettings['formula']): boolean {
  return formula === 'G/R' || formula === 'G/B' || formula === 'R/B';
}

export function smartphoneProtocol(response: SmartphoneResponseSettings): string {
  return JSON.stringify([
    response.formula, isSmartphoneRatio(response.formula) ? '' : response.channel,
    response.statistic, response.subtractBackground,
  ]);
}

export function smartphoneResponseLabel(response: SmartphoneResponseSettings): string {
  const ratio = isSmartphoneRatio(response.formula);
  const channel = ratio ? '' : ` · ${response.channel}`;
  const statistic = response.statistic === 'mean' ? '均值' : '中位数';
  const method = !ratio && response.channel.includes('+') ? `各通道${statistic}之和` : statistic;
  return `${SMARTPHONE_FORMULAS[response.formula]}${channel} · ${method}${response.subtractBackground ? ' · 扣背景' : ''}`;
}

/** Display rotation, zoom, role and name do not alter the pixels in a region. */
export function smartphoneMeasurementSignature(roi: SmartphoneRoi): string {
  return JSON.stringify([1, roi.photoId, roi.shape, roi.x, roi.y, roi.width, roi.height]);
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const string = (value: unknown, fallback = '') => typeof value === 'string' ? value : fallback;
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

function validPhoto(value: unknown): value is SmartphonePhoto {
  return record(value) && !!string(value.id) && typeof value.name === 'string' &&
    /^data:image\/(?:jpeg|png|webp);base64,[\w+/]+={0,2}$/i.test(string(value.src)) &&
    finite(value.width) && Number.isInteger(value.width) && value.width > 0 &&
    finite(value.height) && Number.isInteger(value.height) && value.height > 0;
}

function cleanExif(value: unknown): SmartphoneExif {
  if (!record(value)) return {};
  const exif: SmartphoneExif = {};
  for (const key of SMARTPHONE_EXPOSURE_FIELDS) {
    const candidate = value[key];
    if (finite(candidate) && candidate > 0) exif[key] = candidate;
  }
  for (const key of ['model', 'make'] as const) {
    const candidate = string(value[key]).trim();
    if (candidate) exif[key] = candidate;
  }
  return exif;
}

export function validManualSmartphoneExposure(key: SmartphoneExposureField, value: unknown): value is number {
  return finite(value) && value > 0 && (key !== 'iso' || Number.isInteger(value));
}

function cleanManualExposure(value: unknown, exif: SmartphoneExif): SmartphoneExposureValues | undefined {
  if (!record(value)) return undefined;
  const exposure: SmartphoneExposureValues = {};
  for (const key of SMARTPHONE_EXPOSURE_FIELDS) {
    const candidate = value[key];
    if (exif[key] === undefined && validManualSmartphoneExposure(key, candidate)) exposure[key] = candidate;
  }
  return Object.keys(exposure).length ? exposure : undefined;
}

function cleanMeasurement(value: unknown, signature: string): StoredSmartphoneAnalysis | null {
  if (!record(value) || value.signature !== signature || !record(value.analysis)) return null;
  const analysis = value.analysis;
  if (!finite(analysis.pixelCount) || !finite(analysis.opaquePixelCount) ||
      analysis.pixelCount < 0 || analysis.opaquePixelCount < 0 ||
      analysis.opaquePixelCount > analysis.pixelCount) return null;
  for (const key of ['underexposedRatio', 'overexposedRatio', 'saturatedRatio', 'excludedRatio']) {
    const ratio = analysis[key];
    if (!finite(ratio) || ratio < 0 || ratio > 1) return null;
  }
  if (analysis.channels === null && analysis.opaquePixelCount === 0)
    return value as unknown as StoredSmartphoneAnalysis;
  if (!record(analysis.channels) || analysis.opaquePixelCount === 0) return null;
  for (const channel of ['R', 'G', 'B']) {
    const stats = analysis.channels[channel];
    if (!record(stats)) return null;
    for (const key of ['mean', 'median', 'standardDeviation', 'min', 'max']) {
      const v = stats[key];
      if (!finite(v) || v < 0 || v > 255) return null;
    }
  }
  return value as unknown as StoredSmartphoneAnalysis;
}

/** Rebuild imported sheets with valid references, keeping their original encoded files. */
export function normalizeSmartphoneSheet(value: unknown, unit: string): SmartphoneSheet {
  const sheet = createSmartphoneSheet(unit);
  if (!record(value)) return sheet;
  const photoMap = new Map<string, SmartphonePhoto>();
  for (const photo of Array.isArray(value.photos) ? value.photos : []) {
    if (!validPhoto(photo) || photoMap.has(photo.id)) continue;
    const { manualExposure: rawManualExposure, ...stored } = photo;
    const exif = cleanExif(stored.exif);
    const manualExposure = cleanManualExposure(rawManualExposure, exif);
    photoMap.set(photo.id, {
      ...stored,
      rotation: [0, 90, 180, 270].includes(photo.rotation) ? photo.rotation : 0,
      exif,
      ...(manualExposure && { manualExposure }),
    });
  }
  sheet.photos = [...photoMap.values()];
  const roiIds = new Set<string>();
  for (const roi of Array.isArray(value.rois) ? value.rois : []) {
    if (!record(roi) || typeof roi.id !== 'string' || !roi.id ||
        Object.hasOwn(Object.prototype, roi.id) || roiIds.has(roi.id)) continue;
    const photo = photoMap.get(string(roi.photoId));
    if (!photo || !finite(roi.x) || !finite(roi.y) || !finite(roi.width) || !finite(roi.height)) continue;
    const x = Math.max(0, Math.min(photo.width, roi.x));
    const y = Math.max(0, Math.min(photo.height, roi.y));
    let width = Math.min(photo.width - x, roi.width);
    let height = Math.min(photo.height - y, roi.height);
    const shape = roi.shape === 'circle' ? 'circle' : 'rectangle';
    if (shape === 'circle') width = height = Math.min(width, height);
    if (width <= 0 || height <= 0) continue;
    roiIds.add(roi.id);
    const role = Object.keys(SMARTPHONE_ROLES).find((key) => key === roi.role) as SmartphoneRoi['role'] | undefined;
    const cleaned: SmartphoneRoi = {
      id: roi.id, photoId: photo.id, x, y, width, height, shape, role: role ?? 'unknown',
      name: string(roi.name, '样品'), sampleNumber: string(roi.sampleNumber, roi.id.slice(-6)),
      dilution: string(roi.dilution, '1'), concentration: string(roi.concentration),
      root: roi.root === 'low' || roi.root === 'high' ? roi.root : '',
      replicate: string(roi.replicate),
    };
    sheet.rois.push(cleaned);
    const stored = record(value.measurements)
      ? cleanMeasurement(value.measurements[roi.id], smartphoneMeasurementSignature(cleaned))
      : null;
    if (stored) sheet.measurements[roi.id] = stored;
  }
  if (record(value.response)) {
    const response = value.response;
    const formula = Object.keys(SMARTPHONE_FORMULAS).find((key) => key === response.formula) as SmartphoneResponseSettings['formula'] | undefined;
    sheet.response = {
      formula: formula ?? 'I',
      channel: SMARTPHONE_CHANNELS.find((channel) => channel === response.channel) ?? 'G',
      statistic: response.statistic === 'median' ? 'median' : 'mean',
      subtractBackground: response.subtractBackground === true,
    };
  }
  if (record(value.fit)) {
    const fit = value.fit;
    const style = record(fit.style) ? { ...sheet.fit.style, ...fit.style } : sheet.fit.style;
    const color = (candidate: unknown, fallback: string | undefined) =>
      typeof candidate === 'string' && /^#[\da-f]{6}$/i.test(candidate) ? candidate : fallback;
    sheet.fit = {
      unit: string(fit.unit).trim() || unit, min: string(fit.min), max: string(fit.max),
      blankRepeats: string(fit.blankRepeats), blankProtocol: string(fit.blankProtocol),
      lodFactor: fit.lodFactor === 3 ? 3 : 3.3, open: fit.open === true,
      style: {
        ...style,
        primaryColor: color(style.primaryColor, sheet.fit.style.primaryColor),
        secondaryColor: color(style.secondaryColor, sheet.fit.style.secondaryColor),
      },
    };
  }
  sheet.inverse = normalizeCalibrationInverseState(value.inverse, unit);
  sheet.equationProtocol = string(value.equationProtocol);
  return sheet;
}
