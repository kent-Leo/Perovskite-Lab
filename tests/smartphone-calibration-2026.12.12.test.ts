import { describe, expect, it } from 'vitest';
import { chartSVG } from '../src/domain/chart';
import {
  fitSmartphoneCalibration,
  smartphoneDetectionLimits,
  type SmartphoneCalibrationRow,
} from '../src/domain/smartphone-calibration-2026.12.12';
import { createSmartphoneSheet } from '../src/domain/smartphone-detection-2026.12.12';
import { evaluateCalibrationInverse } from '../src/domain/calibration-inverse-2026.12.6';

function row(
  id: string,
  photoId: string,
  concentration: string,
  response: number | null,
  replicate = '',
  role: SmartphoneCalibrationRow['roi']['role'] = 'standard',
): SmartphoneCalibrationRow {
  return {
    roi: { id, name: id, photoId, concentration, replicate, role, shape: 'rectangle',
      sampleNumber: id, dilution: '1', root: '', x: 0, y: 0, width: 20, height: 20 },
    response,
  };
}

describe('smartphone calibration', () => {
  const settings = createSmartphoneSheet().fit;

  it('fits only the standard responses and retains unrounded slopes and residuals', () => {
    const result = fitSmartphoneCalibration([
      row('one', 'a', '1', 2.1123456789),
      row('two', 'a', '2', 4.1123456789),
      row('three', 'b', '3', 6.1123456789),
      row('blank reference', 'a', '0', 42, '', 'blank'),
      row('unknown', 'a', '5', 22, '', 'unknown'),
      row('invalid', 'a', '-4', 22),
      row('missing response', 'b', '5', null),
    ], settings);
    expect(result.fit).toMatchObject({ min: 1, max: 3, n: 3, r2: 1 });
    expect(result.fit.slope).toBeCloseTo(2, 13);
    expect(result.fit.intercept).toBeCloseTo(0.1123456789, 13);
    expect(result.fit.residuals.map((point) => Math.abs(point.y))).toEqual([
      expect.closeTo(0, 13), expect.closeTo(0, 13), expect.closeTo(0, 13),
    ]);
    expect(result.incomplete).toBe(2);
  });

  it('pools each preparation across images and allows independent preparations in one frame', () => {
    const result = fitSmartphoneCalibration([
      row('01', 'a', '1', 4, 'experiment A'),
      row('02', 'a', '1', 8, 'experiment A'),
      row('03', 'b', '1', 6, 'experiment A'),
      row('04', 'a', '1', 10, 'experiment B'),
      row('05', 'd', '1', 20),
      row('07', 'd', '1', 18),
      row('06', 'd', '2', 30, 'experiment C'),
    ], settings);
    expect(result.used).toHaveLength(4);
    expect(result.used[0]).toMatchObject({ x: 1, y: 6, photos: 2, rois: 3 });
    expect(result.used[2]).toMatchObject({ x: 1, y: 19, photos: 1, rois: 2, independent: false });
    expect(result.summary).toEqual([{ x: 1, y: 8, n: 2, sd: Math.sqrt(8) }]);
    const svg = chartSVG(result.data, settings.style);
    expect(svg.match(/data-error-bar="true"/g)).toHaveLength(1);
  });

  it('rejects inverted bounds and fits only the declared standard range', () => {
    const rows = [
      row('01', 'a', '1', 8),
      row('02', 'a', '2', 10),
      row('03', 'a', '3', 23),
    ];
    expect(() => fitSmartphoneCalibration(rows, { ...settings, min: 'a' })).toThrow('非负浓度');
    expect(() => fitSmartphoneCalibration(rows, { ...settings, min: '3', max: '2' })).toThrow('上限');
    const result = fitSmartphoneCalibration(rows, { ...settings, min: '1', max: '2' });
    expect(result.fit).toMatchObject({ slope: 2, intercept: 6, min: 1, max: 2 });
  });

  it('requires independent nonconstant blank responses on the active response scale', () => {
    const repeats = { ...settings, blankRepeats: '1\n2,3', blankProtocol: 'I · G' };
    expect(smartphoneDetectionLimits(repeats, -2, 'I · G')).toEqual({ lod: 1.65, loq: 5, n: 3, sigma: 1 });
    expect(() => smartphoneDetectionLimits(repeats, -2, 'I · R')).toThrow('请更新或确认');
    expect(() => smartphoneDetectionLimits({ ...repeats, blankRepeats: '1,2' }, -2, 'I · G'))
      .toThrow('至少 3 次');
    expect(() => smartphoneDetectionLimits({ ...repeats, blankRepeats: '1,1,1' }, -2, 'I · G'))
      .toThrow('零变异');
  });

  it('shares existing inverse bounds, extrapolation and multi-root behavior', () => {
    const equation = { kind: 'quadratic' as const, a: '1', b: '-4', c: '3' };
    expect(evaluateCalibrationInverse(equation, 0, '', '')).toMatchObject({
      selectable: [1, 3], selected: null, extrapolated: false, rangeFiltered: false,
    });
    expect(evaluateCalibrationInverse(equation, 0, '0', '2', 'high')).toMatchObject({
      selectable: [1], selected: 1, rangeFiltered: true,
    });
    expect(evaluateCalibrationInverse(equation, 0, '4', '9', 'high')).toMatchObject({
      selectable: [1, 3], selected: 3, extrapolated: true,
    });
    expect(evaluateCalibrationInverse(equation, 0, '', '', '3').selected).toBe(3);
    expect(() => evaluateCalibrationInverse(equation, 0, '9', '3')).toThrow('上限');
  });
});
