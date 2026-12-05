import { describe, expect, it } from 'vitest';
import {
  CALIBRATION_EQUATIONS,
  calibrationEquationFormula,
  calibrationInverseFormula,
  inverseCalibration,
  validateCalibrationEquation,
  type CalibrationEquation,
  type CalibrationEquationKind,
} from '../src/domain/calibration-inverse-2026.12.6';

const equation = (
  kind: CalibrationEquationKind,
  a: number | string,
  b: number | string,
  c: number | string = 0,
): CalibrationEquation => ({ kind, a: String(a), b: String(b), c: String(c) });

describe('manual standard curve inverse calibration', () => {
  it('exposes six parameter-only equation models', () => {
    expect(CALIBRATION_EQUATIONS.map((model) => model.kind)).toEqual([
      'linear', 'exponential', 'logarithmic', 'log10', 'power', 'quadratic',
    ]);
    expect(CALIBRATION_EQUATIONS.find((model) => model.kind === 'linear')?.parameters)
      .toEqual(['a', 'b']);
  });

  it.each(['linear', 'exponential', 'logarithmic', 'log10', 'power'] as const)(
    'rejects constant %s equations when generating and calculating', (kind) => {
      expect(() => validateCalibrationEquation(equation(kind, 0, 1))).toThrow('a 不能为 0');
      expect(() => calibrationEquationFormula(equation(kind, 0, 1))).toThrow('a 不能为 0');
      expect(() => inverseCalibration(equation(kind, 0, 1), 1)).toThrow('a 不能为 0');
    },
  );

  it('rejects missing, nonfinite and degenerate coefficients without treating blanks as zero', () => {
    for (const invalid of ['', ' ', 'NaN', 'Infinity', 'abc'])
      expect(() => validateCalibrationEquation(equation('linear', invalid, 1))).toThrow('有限数值');
    expect(() => validateCalibrationEquation(equation('exponential', 1, 0))).toThrow('b 不能为 0');
    expect(() => validateCalibrationEquation(equation('power', 1, 0))).toThrow('b 不能为 0');
    expect(() => validateCalibrationEquation(equation('quadratic', 0, 0, 1))).toThrow('同时为 0');
    expect(() => validateCalibrationEquation(equation('linear', 2, 3, ''))).not.toThrow();
    expect(() => validateCalibrationEquation(equation('exponential', 2, 3, ''))).toThrow('参数 c');
  });

  it('displays the full entered numeric precision and signed coefficients', () => {
    expect(calibrationEquationFormula(equation('linear', '1.23456789012345', -2)))
      .toBe('y = 1.23456789012345x − 2');
    expect(calibrationInverseFormula(equation('linear', -2, -3)))
      .toBe('x = (y + 3) / (-2)');
    expect(calibrationEquationFormula(equation('quadratic', 2, -3, -4)))
      .toBe('y = 2x² − 3x − 4');
    expect(calibrationEquationFormula(equation('exponential', 2, -0.5, 3)))
      .toContain('e^(-0.5x)');
    expect(calibrationEquationFormula(equation('log10', 2, 3)))
      .toContain('log₁₀(x)');
    expect(calibrationInverseFormula(equation('quadratic', 1, -4, 3)))
      .toContain('±');
  });

  it('inverts increasing and decreasing linear curves, including zero concentration', () => {
    expect(inverseCalibration(equation('linear', 5, 2), 17)).toEqual([3]);
    expect(inverseCalibration(equation('linear', -2, 10), 4)).toEqual([3]);
    expect(inverseCalibration(equation('linear', -2, 10), 10)).toEqual([0]);
    expect(() => inverseCalibration(equation('linear', 2, 10), 4)).toThrow('非负浓度解');
  });

  it('keeps a representable linear result when raw subtraction would overflow', () => {
    expect(inverseCalibration(equation('linear', 1e308, -1e308), 1e308)).toEqual([2]);
    expect(() => inverseCalibration(equation('linear', 1e308, 0), 1e-308))
      .toThrow('数值范围');
  });

  it('rejects nonfinite response values for every model', () => {
    for (const model of CALIBRATION_EQUATIONS)
      for (const invalid of [NaN, Infinity, -Infinity])
        expect(() => inverseCalibration(equation(model.kind, 1, 1, 0), invalid))
          .toThrow('响应值 y');
  });

  it.each([
    [2, 0.5, 3, 4], [2, -0.5, 3, 4], [-2, 0.5, 3, 4], [-2, -0.5, 3, 4],
  ])('round-trips exponential a=%s b=%s c=%s at x=%s', (a, b, c, x) => {
    expect(inverseCalibration(equation('exponential', a, b, c), a * Math.exp(b * x) + c)[0])
      .toBeCloseTo(x, 11);
  });

  it('handles exponential zero concentration and rejects logarithm-domain or negative solutions', () => {
    expect(inverseCalibration(equation('exponential', 2, -0.5, 1), 3)).toEqual([0]);
    expect(() => inverseCalibration(equation('exponential', 2, 1, 3), 3)).toThrow('> 0');
    expect(() => inverseCalibration(equation('exponential', 2, 1, 3), 2)).toThrow('> 0');
    expect(() => inverseCalibration(equation('exponential', 2, 1, 0), 1))
      .toThrow('非负浓度解');
    expect(inverseCalibration(equation('exponential', 1e308, 1, -1e308), 1e308)[0])
      .toBeCloseTo(Math.LN2, 11);
  });

  it.each(['logarithmic', 'log10'] as const)('inverts %s including negative slopes', (kind) => {
    const log = kind === 'logarithmic' ? Math.log : Math.log10;
    expect(inverseCalibration(equation(kind, 3, -5), 3 * log(7) - 5)[0]).toBeCloseTo(7, 12);
    expect(inverseCalibration(equation(kind, -3, 5), -3 * log(0.25) + 5)[0])
      .toBeCloseTo(0.25, 12);
    expect(inverseCalibration(equation(kind, 3, 5), 5)).toEqual([1]);
    expect(() => inverseCalibration(equation(kind, 1, 0), 1000)).toThrow('数值范围');
    expect(() => inverseCalibration(equation(kind, 1, 0), -1000)).toThrow('数值范围');
  });

  it.each([
    [2, 2, 3, 4], [2, -2, 3, 4], [-2, 0.5, 3, 4], [-2, -0.5, 3, 4],
  ])('round-trips power a=%s b=%s c=%s at x=%s', (a, b, c, x) => {
    expect(inverseCalibration(equation('power', a, b, c), a * x ** b + c)[0])
      .toBeCloseTo(x, 11);
  });

  it('restricts power functions to nonnegative concentrations and handles the zero boundary', () => {
    expect(inverseCalibration(equation('power', 2, 2, 3), 3)).toEqual([0]);
    expect(() => inverseCalibration(equation('power', 2, -2, 3), 3)).toThrow('负指数');
    expect(() => inverseCalibration(equation('power', 2, 3, 3), 1)).toThrow('幂函数要求');
    expect(() => inverseCalibration(equation('power', 1, 0.0001, 0), 2))
      .toThrow('数值范围');
  });

  it('returns both positive quadratic roots without choosing an ambiguous concentration', () => {
    const candidates = inverseCalibration(equation('quadratic', 1, -4, 3), 0);
    expect(candidates).toEqual([1, 3]);
    expect(inverseCalibration(equation('quadratic', 1, 0, 0), 9)).toEqual([3]);
    expect(inverseCalibration(equation('quadratic', 1, -4, 4), 0)).toEqual([2]);
    expect(inverseCalibration(equation('quadratic', 1, -3, 2), 2)).toEqual([0, 3]);
  });

  it('treats an a=0 quadratic as linear and rejects impossible or wholly negative roots', () => {
    expect(inverseCalibration(equation('quadratic', 0, 2, 1), 9)).toEqual([4]);
    expect(calibrationEquationFormula(equation('quadratic', 0, 2, 1)))
      .toBe('y = 2x + 1');
    expect(calibrationInverseFormula(equation('quadratic', 0, 2, 1)))
      .toBe('x = (y − 1) / 2');
    expect(() => inverseCalibration(equation('quadratic', 1, 0, 2), 1)).toThrow('没有实数解');
    expect(() => inverseCalibration(equation('quadratic', 1, 3, 2), 0)).toThrow('非负浓度解');
  });

  it('preserves the small root of an ill-conditioned quadratic', () => {
    const roots = inverseCalibration(equation('quadratic', 1, -1e8, 1), 0);
    expect(roots).toHaveLength(2);
    expect(roots[0] / 1e-8).toBeCloseTo(1, 12);
    expect(roots[1] / 1e8).toBeCloseTo(1, 12);
    const extreme = inverseCalibration(equation('quadratic', 1, -1e300, 1), 0);
    expect(extreme).toHaveLength(2);
    expect(extreme[0] / 1e-300).toBeCloseTo(1, 11);
    expect(extreme[1] / 1e300).toBeCloseTo(1, 11);
  });

  it('finds finite quadratic roots across extreme coefficient scales without overflowing the discriminant', () => {
    expect(inverseCalibration(equation('quadratic', 1e308, -1e308, 0), 0)).toEqual([0, 1]);
    const root = inverseCalibration(equation('quadratic', 1e-300, 0, 0), 1e308)[0];
    expect(root / 1e304).toBeCloseTo(1, 11);
    expect(() => inverseCalibration(equation('quadratic', 1e-308, -1e308, 1), 0))
      .toThrow('数值范围');
  });

  it('retains small measured response differences on top of a large quadratic offset', () => {
    const root = inverseCalibration(equation('quadratic', 1, 0, 1e16), 1e16 + 2)[0];
    expect(root).toBeCloseTo(Math.SQRT2, 13);
  });

  it('accepts decimal repeated roots while distinguishing nearby genuinely impossible responses', () => {
    expect(inverseCalibration(equation('quadratic', 0.1, -0.6, 0.9), 0)[0])
      .toBeCloseTo(3, 13);
    expect(inverseCalibration(equation('quadratic', 0.1, -0.6, 0.9), 0))
      .toHaveLength(1);
    expect(() => inverseCalibration(equation('quadratic', 0.1, -0.6, 0.900000000001), 0))
      .toThrow('没有实数解');
    expect(inverseCalibration(equation('quadratic', 0.1, -0.6, 0.899999999999), 0))
      .toHaveLength(2);
  });

  it('applies repeated-root tolerance when coefficient scales require logarithmic discriminants', () => {
    const repeated = inverseCalibration(equation('quadratic', 1e-300, -2e4, 1e308), 0);
    expect(repeated).toHaveLength(1);
    expect(repeated[0] / 1e304).toBeCloseTo(1, 11);
    expect(() => inverseCalibration(equation('quadratic', 1e-300, -2e4, 1.000000001e308), 0))
      .toThrow('没有实数解');
  });
});
