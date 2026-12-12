import { describe, expect, it } from 'vitest';
import {
  inverseCalibration, type CalibrationEquation,
} from '../src/domain/calibration-inverse-2026.12.6';
import {
  createSmartphoneRoi, createSmartphoneSheet, smartphoneProtocol,
} from '../src/domain/smartphone-detection-2026.12.12';
import { smartphoneDetectionResult } from '../src/domain/smartphone-results-2026.12.12';

describe('Smartphone batch inverse', () => {
  const equations: CalibrationEquation[] = [
    { kind: 'linear', a: '2', b: '0', c: '0' },
    { kind: 'exponential', a: '10', b: String(Math.LN2), c: '0' },
    { kind: 'logarithmic', a: '2', b: '36', c: '0' },
    { kind: 'log10', a: '5', b: '35', c: '0' },
    { kind: 'power', a: '10', b: '2', c: '0' },
    { kind: 'quadratic', a: '1', b: '-10', c: '56' },
  ];
  const statistics = { mean: 40, median: 40, standardDeviation: 0, min: 40, max: 40 };
  const measured = {
    pixelCount: 4, opaquePixelCount: 4, channels: { R: statistics, G: statistics, B: statistics },
    underexposedRatio: 0, overexposedRatio: 0, saturatedRatio: 0, excludedRatio: 0,
  };

  it.each(equations)('matches the original solver for $kind', (equation) => {
    const sheet = createSmartphoneSheet('mg/L');
    sheet.inverse.generated = equation;
    sheet.equationProtocol = smartphoneProtocol(sheet.response);
    const roi = { ...createSmartphoneRoi('photo', 'rectangle', { x: 0, y: 0, width: 2, height: 2 }), dilution: '2.5' };
    const response = { value: 40, issue: null };
    const expected = inverseCalibration(equation, response.value);
    const result = smartphoneDetectionResult(sheet, roi, measured, response);
    expect(result.roots).toEqual(expected);
    expect(result.concentration).toBe(expected.length === 1 ? expected[0] : null);
    const high = smartphoneDetectionResult(sheet, { ...roi, root: 'high' }, measured, response);
    expect(high.concentration).toBe(expected.at(-1));
    expect(high.original).toBe(expected.at(-1)! * 2.5);
    expect(high.unit).toBe('mg/L');
  });
});
