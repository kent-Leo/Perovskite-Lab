import { describe, expect, it } from 'vitest';
import {
  analyzeSmartphonePixels,
  calculateSmartphoneResponses,
  compareSmartphoneExposure,
  parseSmartphoneExposureInput,
  smartphoneExposureReading,
  smartphoneRoiWarnings,
} from '../src/domain/smartphone-analysis-2026.12.12';
import {
  normalizeSmartphoneSheet,
  smartphoneProtocol,
  smartphoneResponseLabel,
  type SmartphoneExif,
  type SmartphonePhoto,
  type SmartphoneResponseSettings,
  type SmartphoneRoi,
} from '../src/domain/smartphone-detection-2026.12.12';

function roi(id: string, role: SmartphoneRoi['role'] = 'unknown', photoId = 'photo'): SmartphoneRoi {
  return {
    id, photoId, role, name: id, shape: 'rectangle', x: 0, y: 0, width: 4, height: 1,
    concentration: '', sampleNumber: id, dilution: '1', root: '', replicate: '',
  };
}

function pixels(values: number[][]) {
  return { x: 0, y: 0, width: values.length, data: new Uint8ClampedArray(values.flat()) };
}

describe('native-pixel RGB statistics', () => {
  it('computes exact mean, histogram median and population standard deviation across tiles', () => {
    const samples = analyzeSmartphonePixels(roi('a'), [
      pixels([[0, 2, 4, 255], [10, 20, 30, 255]]),
      { ...pixels([[100, 120, 130, 255], [255, 255, 255, 0]]), x: 2 },
    ]);
    expect(samples).toMatchObject({ pixelCount: 4, opaquePixelCount: 3, excludedRatio: 1 / 4 });
    expect(samples.channels?.R).toEqual({
      mean: 110 / 3,
      median: 10,
      standardDeviation: Math.sqrt(10100 / 3 - (110 / 3) ** 2),
      min: 0,
      max: 100,
    });
    expect(samples.channels?.G).toMatchObject({ mean: 142 / 3, median: 20, min: 2, max: 120 });
    expect(samples.channels?.B).toMatchObject({ mean: 164 / 3, median: 30, min: 4, max: 130 });
    expect(samples.underexposedRatio).toBe(1 / 3);
    expect(samples.overexposedRatio).toBe(0);
    expect(samples.saturatedRatio).toBe(0);
    expect(smartphoneRoiWarnings(samples)).toHaveLength(2);
  });

  it('tests pixel centers against circular and fractional rectangular regions', () => {
    const tile = { x: 0, y: 0, width: 4, data: new Uint8ClampedArray(4 * 4 * 4).fill(255) };
    const circle = analyzeSmartphonePixels({ ...roi('circle'), shape: 'circle', height: 4 }, [tile]);
    expect(circle).toMatchObject({ pixelCount: 12, opaquePixelCount: 12, overexposedRatio: 1, saturatedRatio: 1 });
    const fractional = analyzeSmartphonePixels({ ...roi('rect'), x: 1.2, y: 1.5, width: 1.3, height: 2 }, [tile]);
    expect(fractional.pixelCount).toBe(2);
  });

  it('reports quantization and saturation independently of near-white pixels', () => {
    const samples = analyzeSmartphonePixels(roi('saturation'), [pixels([
      [30, 255, 45, 255], [40, 100, 15, 255], [100, 15, 30, 128], [70, 80, 90, 0],
    ])]);
    expect(samples.channels?.R.median).toBe(35);
    expect(samples.channels?.G.median).toBe(177.5);
    expect(samples).toMatchObject({ saturatedRatio: 1 / 2, excludedRatio: 1 / 2, overexposedRatio: 0 });
    const transparent = analyzeSmartphonePixels(roi('empty'), [pixels([[30, 40, 50, 128]])]);
    expect(transparent.channels).toBeNull();
    expect(smartphoneRoiWarnings(transparent)).toContain('ROI 内无有效的完全不透明像素');
  });
});

describe('same-photo correction', () => {
  const regions = [roi('sample'), roi('bg', 'background'), roi('blank', 'blank'), roi('other', 'unknown', 'foreign')];
  const values = {
    sample: [[50, 30, 30, 255], [70, 41, 50, 255], [150, 50, 70, 255]],
    bg: [[10, 5, 10, 255]],
    blank: [[30, 100, 11, 255]],
    other: [[50, 50, 50, 255]],
  };
  const analysis = Object.fromEntries(regions.map((region) => [
    region.id,
    analyzeSmartphonePixels(region, [pixels(values[region.id as keyof typeof values])]),
  ]));
  const settings: SmartphoneResponseSettings = { channel: 'G', statistic: 'mean', formula: 'I', subtractBackground: true };

  it.each([
    ['I', 121 / 3 - 5],
    ['I0-I', 95 - (121 / 3 - 5)],
    ['I/I0', (121 / 3 - 5) / 95],
    ['I0/I', 95 / (121 / 3 - 5)],
    ['(I0-I)/I0', (95 - (121 / 3 - 5)) / 95],
    ['(I-I0)/I0', ((121 / 3 - 5) - 95) / 95],
    ['G/R', (121 / 3 - 5) / 80],
    ['G/B', (121 / 3 - 5) / 40],
    ['R/B', 80 / 40],
  ] as const)('preserves unrounded response for %s', (formula, expected) => {
    const output = calculateSmartphoneResponses(regions, analysis, { ...settings, formula });
    expect(output.sample).toEqual({ value: expected, issue: null });
    expect(output.other).toEqual({ value: null, issue: '当前照片缺少有效背景 ROI' });
  });

  it('uses selected statistic, and diagnoses missing blank references and zero denominator', () => {
    const ratio = calculateSmartphoneResponses(regions, analysis, {
      ...settings, statistic: 'median', formula: 'I/I0', subtractBackground: false,
    });
    expect(ratio.sample.value).toBe(0.41);
    expect(ratio.other).toEqual({ value: null, issue: '当前照片缺少有效空白探针 ROI' });
    const zero = calculateSmartphoneResponses(regions, analysis, { ...settings, formula: 'I0/I' });
    expect(zero.bg).toEqual({ value: null, issue: '响应公式的分母为零' });
  });

  it.each([
    ['R', 60], ['G', 36], ['B', 40],
    ['R+G', 96], ['R+B', 100], ['G+B', 76], ['R+G+B', 136],
  ] as const)('uses %s for the corrected intensity and keeps fixed color ratios independent', (channel, expected) => {
    const response = { ...settings, channel, statistic: 'median' as const };
    const intensity = calculateSmartphoneResponses(regions, analysis, response);
    expect(intensity.sample.value).toBe(expected);
    const ratio = calculateSmartphoneResponses(regions, analysis, { ...response, formula: 'G/R' });
    expect(ratio.sample.value).toBe(36 / 60);
    expect(smartphoneProtocol({ ...response, formula: 'G/R' })).toBe('["G/R","","median",true]');
  });

  it('uses the same channel sum for the signal and the blank reference', () => {
    const output = calculateSmartphoneResponses(regions, analysis, {
      ...settings, channel: 'R+G+B', statistic: 'median', formula: 'I/I0',
    });
    expect(output.sample.value).toBe(136 / 116);
    expect(output.blank.value).toBe(1);
  });

  it('sums the selected channel medians independently', () => {
    const sample = roi('sample');
    const measured = analyzeSmartphonePixels(sample, [pixels([
      [200, 0, 10, 255], [0, 70, 30, 255], [40, 10, 0, 255],
    ])]);
    const output = calculateSmartphoneResponses([sample], { sample: measured }, {
      ...settings, channel: 'R+G+B', statistic: 'median', subtractBackground: false,
    });
    expect(output.sample.value).toBe(60);
  });
});

describe('saved RGB response settings', () => {
  it('preserves a combined channel choice and keeps legacy protocols compatible', () => {
    const restored = normalizeSmartphoneSheet({ response: { channel: 'G+B', statistic: 'median' } }, 'µmol/L');
    expect(restored.response.channel).toBe('G+B');
    expect(smartphoneResponseLabel(restored.response)).toBe('I · G+B · 各通道中位数之和');
    expect(normalizeSmartphoneSheet(JSON.parse(JSON.stringify(restored)), 'µmol/L').response).toEqual(restored.response);
    const legacy = normalizeSmartphoneSheet({ response: { channel: 'B' } }, 'µmol/L');
    expect(smartphoneProtocol(legacy.response)).toBe('["I","B","mean",false]');
    const malformed = normalizeSmartphoneSheet({ response: { channel: 'G+G' } }, 'µmol/L');
    expect(malformed.response.channel).toBe('G');
  });
});

describe('photo metadata consistency', () => {
  const good = { iso: 100, exposureTime: 1 / 60, aperture: 2.4, model: 'Test Phone' };
  const photo = (id: string, exif: SmartphoneExif): SmartphonePhoto => ({
    id, name: id, src: 'data:image/png;base64,AA==', width: 1, height: 1, rotation: 0, exif,
  });

  it('marks absent or partial parameters as unverifiable and lists known disagreements', () => {
    const incomplete = photo('second', { iso: 100 });
    const first = photo('first', good);
    expect(compareSmartphoneExposure([first, incomplete])).toEqual({
      status: 'unverified',
      missing: [{ id: 'second', fields: ['快门时间', '光圈'] }],
      mismatches: [],
      usesManual: false,
    });
    expect(compareSmartphoneExposure([first, photo('third', { iso: 200 })])).toMatchObject({
      status: 'mismatch', mismatches: ['ISO'],
    });
    expect(compareSmartphoneExposure([first, photo('third', { ...good, model: 'test phone' })]).status).toBe('consistent');
  });

  it('reads EXIF first and falls back to valid manual values for missing exposure fields', () => {
    const partial: SmartphonePhoto = {
      ...photo('partial', { iso: 160 }),
      manualExposure: { iso: 100, exposureTime: 0.008, aperture: -2 },
    };
    expect(smartphoneExposureReading(partial, 'iso')).toEqual({ value: 160, source: 'exif' });
    expect(smartphoneExposureReading(partial, 'exposureTime')).toEqual({ value: 0.008, source: 'manual' });
    expect(smartphoneExposureReading(partial, 'aperture')).toEqual({ value: undefined, source: 'missing' });
  });

  it('compares effective exposure even when one device model is unknown', () => {
    const first = photo('first', good);
    const second = {
      ...photo('second', {}),
      manualExposure: { iso: good.iso, exposureTime: good.exposureTime, aperture: good.aperture },
    };
    expect(compareSmartphoneExposure([first, second])).toEqual({
      status: 'consistent', missing: [], mismatches: [], usesManual: true,
    });
    expect(compareSmartphoneExposure([first, {
      ...second, manualExposure: { ...second.manualExposure, aperture: 2.8 },
    }])).toMatchObject({ status: 'mismatch', mismatches: ['光圈'], usesManual: true });
    expect(compareSmartphoneExposure([first, {
      ...second, exif: { model: 'Other Phone' },
    }])).toMatchObject({ status: 'mismatch', mismatches: ['手机型号'], usesManual: true });
    expect(compareSmartphoneExposure([first, {
      ...second, manualExposure: { iso: 100 },
    }])).toMatchObject({ status: 'unverified', missing: [{ id: 'second', fields: ['快门时间', '光圈'] }], usesManual: true });
  });

  it('restores valid manual measurements only for EXIF fields that are missing', () => {
    const stored = normalizeSmartphoneSheet({ photos: [
      { ...photo('partial', { iso: 160 }), manualExposure: { iso: 100, exposureTime: 1 / 125, aperture: 2.8 } },
      { ...photo('invalid', {}), manualExposure: { iso: 100.5, exposureTime: Infinity, aperture: '2.8' } },
      photo('legacy', good),
    ] }, 'µmol/L');
    expect(stored.photos.map(({ manualExposure }) => manualExposure)).toEqual([
      { exposureTime: 0.008, aperture: 2.8 }, undefined, undefined,
    ]);
    expect(stored.photos[0].exif).toEqual({ iso: 160 });
    expect(normalizeSmartphoneSheet(JSON.parse(JSON.stringify(stored)), 'µmol/L').photos).toEqual(stored.photos);
  });
});

describe('manual exposure input', () => {
  it.each([
    ['iso', ' 800 ', 800],
    ['iso', '', undefined],
    ['exposureTime', '1/125', 0.008],
    ['exposureTime', '0.008 s', 0.008],
    ['exposureTime', '0.008 秒', 0.008],
    ['exposureTime', '2 / 250 S', 0.008],
    ['aperture', 'f/2.8', 2.8],
    ['aperture', '2.8', 2.8],
  ] as const)('parses %s input %j', (field, input, expected) => {
    expect(parseSmartphoneExposureInput(field, input)).toBe(expected);
  });

  it.each([
    ['iso', '0'], ['iso', '100.5'], ['iso', 'ISO 50'],
    ['exposureTime', '1/0'], ['exposureTime', '1/2/3'], ['exposureTime', '10 ms'],
    ['aperture', '-2.4'], ['aperture', 'f/hey'],
  ] as const)('rejects invalid %s input %j', (field, input) => {
    expect(() => parseSmartphoneExposureInput(field, input)).toThrow(Error);
  });
});
