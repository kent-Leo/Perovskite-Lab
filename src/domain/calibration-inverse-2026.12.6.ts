import { numeric } from './math';

export type CalibrationEquationKind =
  | 'linear'
  | 'exponential'
  | 'logarithmic'
  | 'log10'
  | 'power'
  | 'quadratic';

export interface CalibrationEquation {
  kind: CalibrationEquationKind;
  a: string;
  b: string;
  c: string;
}

type Parameter = 'a' | 'b' | 'c';
export const CALIBRATION_EQUATIONS: readonly {
  kind: CalibrationEquationKind;
  label: string;
  template: string;
  parameters: readonly Parameter[];
}[] = [
  { kind: 'linear', label: '线性', template: 'y = ax + b', parameters: ['a', 'b'] },
  { kind: 'exponential', label: '指数', template: 'y = a · e^(bx) + c', parameters: ['a', 'b', 'c'] },
  { kind: 'logarithmic', label: '自然对数', template: 'y = a · ln(x) + b', parameters: ['a', 'b'] },
  { kind: 'log10', label: '常用对数', template: 'y = a · log₁₀(x) + b', parameters: ['a', 'b'] },
  { kind: 'power', label: '幂函数', template: 'y = a · x^b + c', parameters: ['a', 'b', 'c'] },
  { kind: 'quadratic', label: '二次多项式', template: 'y = ax² + bx + c', parameters: ['a', 'b', 'c'] },
];

function coefficients(equation: CalibrationEquation) {
  const model = CALIBRATION_EQUATIONS.find((item) => item.kind === equation.kind);
  if (!model) throw new Error('请选择支持的标准曲线方程');
  const values = { a: 0, b: 0, c: 0 };
  for (const key of model.parameters) {
    const value = numeric(equation[key]);
    if (value === null) throw new Error(`参数 ${key} 必须为有限数值`);
    values[key] = value;
  }
  if (equation.kind === 'quadratic') {
    if (values.a === 0 && values.b === 0)
      throw new Error('a 与 b 不能同时为 0，常数方程无法唯一反算浓度');
  } else if (values.a === 0) {
    throw new Error('参数 a 不能为 0，常数方程无法反算浓度');
  }
  if ((equation.kind === 'exponential' || equation.kind === 'power') && values.b === 0)
    throw new Error('参数 b 不能为 0，常数方程无法反算浓度');
  return values;
}

export function validateCalibrationEquation(equation: CalibrationEquation): void {
  coefficients(equation);
}

const n = (value: number) => String(Object.is(value, -0) ? 0 : value);
const signed = (value: number) => `${value < 0 ? '−' : '+'} ${n(Math.abs(value))}`;
const factor = (value: number) => value < 0 ? `(${n(value)})` : n(value);
const difference = (variable: string, offset: number) =>
  `${variable} ${offset < 0 ? '+' : '−'} ${n(Math.abs(offset))}`;

/** Coefficients are shown without display rounding, so the formula matches the calculation. */
export function calibrationEquationFormula(equation: CalibrationEquation): string {
  const { a, b, c } = coefficients(equation);
  switch (equation.kind) {
    case 'linear': return `y = ${n(a)}x ${signed(b)}`;
    case 'exponential': return `y = ${n(a)} · e^(${n(b)}x) ${signed(c)}`;
    case 'logarithmic': return `y = ${n(a)} · ln(x) ${signed(b)}`;
    case 'log10': return `y = ${n(a)} · log₁₀(x) ${signed(b)}`;
    case 'power': return `y = ${n(a)} · x^${factor(b)} ${signed(c)}`;
    case 'quadratic': return a === 0
      ? `y = ${n(b)}x ${signed(c)}`
      : `y = ${n(a)}x² ${signed(b)}x ${signed(c)}`;
  }
}

export function calibrationInverseFormula(equation: CalibrationEquation): string {
  const { a, b, c } = coefficients(equation);
  switch (equation.kind) {
    case 'linear': return `x = (${difference('y', b)}) / ${factor(a)}`;
    case 'exponential': return `x = ln((${difference('y', c)}) / ${factor(a)}) / ${factor(b)}`;
    case 'logarithmic': return `x = e^((${difference('y', b)}) / ${factor(a)})`;
    case 'log10': return `x = 10^((${difference('y', b)}) / ${factor(a)})`;
    case 'power': return `x = ((${difference('y', c)}) / ${factor(a)})^(1 / ${factor(b)})`;
    case 'quadratic': return a === 0
      ? `x = (${difference('y', c)}) / ${factor(b)}`
      : `x = (−${factor(b)} ± √(${factor(b)}² − 4 · ${factor(a)} · (${n(c)} − y))) / (2 · ${factor(a)})`;
  }
}

const RANGE_ERROR = '反算结果超出数值范围，请检查方程参数和响应值';

/** The sign and log magnitude avoid overflow in y − offset and in subsequent ratios. */
function loggedDifference(value: number, offset: number) {
  if (value === offset) return { sign: 0, log: -Infinity };
  const direct = value - offset;
  if (Number.isFinite(direct))
    return { sign: Math.sign(direct), log: Math.log(Math.abs(direct)) };
  const scale = Math.max(Math.abs(value), Math.abs(offset));
  const delta = value / scale - offset / scale;
  return { sign: Math.sign(delta), log: Math.log(scale) + Math.log(Math.abs(delta)) };
}

function differenceQuotient(value: number, offset: number, divisor: number): number {
  const delta = value - offset;
  const direct = delta / divisor;
  if (Number.isFinite(direct) && (direct !== 0 || value === offset)) return direct;
  // Division first also handles a finite quotient when subtraction overflowed.
  const divided = value / divisor - offset / divisor;
  if (Number.isFinite(divided) && divided !== 0) return divided;
  const logged = loggedDifference(value, offset);
  return signedExp(logged.log - Math.log(Math.abs(divisor)), logged.sign * Math.sign(divisor));
}

function signedExp(logMagnitude: number, sign: number): number {
  if (sign === 0) return 0;
  const magnitude = Math.exp(logMagnitude);
  if (sign > 0 && (magnitude === 0 || !Number.isFinite(magnitude)))
    throw new Error(RANGE_ERROR);
  // A negative root outside machine precision remains negative, never a false zero solution.
  return sign * (magnitude === 0 ? Number.MIN_VALUE : magnitude);
}

function positiveExp(exponent: number): number {
  const value = Math.exp(exponent);
  if (!Number.isFinite(value) || value === 0) throw new Error(RANGE_ERROR);
  return value;
}

function safeRatio(numerator: number, denominator: number): number {
  const value = numerator / denominator;
  if (numerator === 0 || (Number.isFinite(value) && value !== 0)) return value;
  return signedExp(
    Math.log(Math.abs(numerator)) - Math.log(Math.abs(denominator)),
    Math.sign(numerator) * Math.sign(denominator),
  );
}

function logResponseRatio(signal: number, offset: number, a: number): number {
  const ratio = (signal - offset) / a;
  if (Number.isFinite(ratio) && ratio > 0) return Math.log(ratio);
  return loggedDifference(signal, offset).log - Math.log(Math.abs(a));
}

function solutions(candidates: number[]): number[] {
  if (candidates.some((value) => Number.isNaN(value) || value === Infinity))
    throw new Error(RANGE_ERROR);
  const valid = candidates
    .filter((value) => Number.isFinite(value) && value >= 0)
    .map((value) => Object.is(value, -0) ? 0 : value)
    .sort((left, right) => left - right)
    .filter((value, index, all) => index === 0 ||
      Math.abs(value - all[index - 1]) >
        8 * Number.EPSILON * Math.max(Math.abs(value), Math.abs(all[index - 1])));
  if (!valid.length) throw new Error('该响应值没有非负浓度解，请检查方程和响应值');
  return valid;
}

function discriminantWithRoundoff(left: number, right: number, uncertainty = 1): number {
  const value = left - right;
  // Decimal coefficients can make an exact repeated root slightly negative after scaling.
  // Compare against the arithmetic's own magnitude, rather than a fixed absolute epsilon.
  const tolerance = 4 * Number.EPSILON * uncertainty * (Math.abs(left) + Math.abs(right));
  return Math.abs(value) <= tolerance ? 0 : value;
}

function quadraticSolutions(a: number, b: number, c: number, signal: number): number[] {
  if (a === 0) return solutions([differenceQuotient(signal, c, b)]);
  if (c === signal) return solutions([0, safeRatio(-b, a)]);
  const scale = Math.max(Math.abs(a), Math.abs(b), Math.abs(c), Math.abs(signal));
  const delta = c - signal;
  const aa = a / scale, bb = b / scale;
  // Subtract before scaling whenever possible: separate scaling loses small y − c differences.
  const dd = Number.isFinite(delta) ? delta / scale : c / scale - signal / scale;
  const squaredB = bb * bb, product = 4 * aa * dd;
  if (aa !== 0 && dd !== 0 && (b === 0 || squaredB !== 0) && product !== 0) {
    const discriminant = discriminantWithRoundoff(squaredB, product);
    if (discriminant < 0) throw new Error('该响应值对应的二次方程没有实数解');
    if (discriminant === 0) return solutions([safeRatio(-bb / 2, aa)]);
    // q-form avoids cancellation of the small root when |b| is large.
    const q = -0.5 * (bb + (bb >= 0 ? 1 : -1) * Math.sqrt(discriminant));
    return solutions([safeRatio(q, aa), safeRatio(dd, q)]);
  }
  // Very different coefficient magnitudes need logarithmic scaling to keep a nonzero a.
  const loggedDelta = loggedDifference(c, signal);
  const logA = Math.log(Math.abs(a)), logB = Math.log(Math.abs(b));
  const productLog = (logA + loggedDelta.log) / 2;
  const logScale = Math.max(logB, productLog);
  const bn = b === 0 ? 0 : Math.sign(b) * Math.exp(logB - logScale);
  const pn = Math.exp(productLog - logScale);
  // Taking logs introduces error proportional to their magnitudes before exponentiation.
  const uncertainty = 1 + Math.abs(logA) + Math.abs(loggedDelta.log) + (b ? Math.abs(logB) : 0);
  const discriminant = discriminantWithRoundoff(
    bn * bn,
    4 * Math.sign(a) * loggedDelta.sign * pn * pn,
    uncertainty,
  );
  if (discriminant < 0) throw new Error('该响应值对应的二次方程没有实数解');
  if (discriminant === 0)
    return solutions([signedExp(logB - Math.log(2) - logA, -Math.sign(b) * Math.sign(a))]);
  const q = -0.5 * (bn + (bn >= 0 ? 1 : -1) * Math.sqrt(discriminant));
  return solutions([
    signedExp(Math.log(Math.abs(q)) + logScale - logA, Math.sign(q) * Math.sign(a)),
    signedExp(loggedDelta.log - Math.log(Math.abs(q)) - logScale, loggedDelta.sign * Math.sign(q)),
  ]);
}

/** Return all finite nonnegative concentration roots; the caller must resolve multiple roots. */
export function inverseCalibration(equation: CalibrationEquation, signal: number): number[] {
  const { a, b, c } = coefficients(equation);
  if (!Number.isFinite(signal)) throw new Error('响应值 y 必须为有限数值');
  switch (equation.kind) {
    case 'linear': return solutions([differenceQuotient(signal, b, a)]);
    case 'quadratic': return quadraticSolutions(a, b, c, signal);
    case 'logarithmic':
      return [positiveExp(differenceQuotient(signal, b, a))];
    case 'log10':
      return [positiveExp(differenceQuotient(signal, b, a) * Math.LN10)];
    case 'exponential': {
      const delta = loggedDifference(signal, c);
      if (delta.sign === 0 || delta.sign !== Math.sign(a))
        throw new Error('指数方程要求 (y − c) / a > 0');
      return solutions([safeRatio(logResponseRatio(signal, c, a), b)]);
    }
    case 'power': {
      const delta = loggedDifference(signal, c);
      if (delta.sign === 0) {
        if (b > 0) return [0];
        throw new Error('负指数幂函数不能在 x = 0 取值，且 y 不能等于 c');
      }
      if (delta.sign !== Math.sign(a))
        throw new Error('非负浓度的幂函数要求 (y − c) / a > 0');
      return [positiveExp(logResponseRatio(signal, c, a) / b)];
    }
  }
}

/** Apply the declared working range and an optional, explicitly selected solution. */
export function evaluateCalibrationInverse(
  equation: CalibrationEquation,
  signal: number,
  minInput: string,
  maxInput: string,
  selectedRoot = '',
) {
  const min = numeric(minInput), max = numeric(maxInput);
  if ((minInput.trim() && min === null) || (maxInput.trim() && max === null))
    throw new Error('有效浓度范围应为有限数值');
  if ((min !== null && min < 0) || (max !== null && max < 0))
    throw new Error('有效浓度范围不能小于 0');
  if (min !== null && max !== null && min > max)
    throw new Error('有效浓度上限应不小于下限');
  const roots = inverseCalibration(equation, signal);
  const inRange = (value: number) =>
    (min === null || value >= min) && (max === null || value <= max);
  const candidates = roots.filter(inRange);
  // A declared range can isolate a unique branch; otherwise the user must select one.
  const selectable = candidates.length ? candidates : roots;
  let selected = selectable.find((root) => String(root) === selectedRoot) ?? null;
  if (selectable.length === 1 || selectedRoot === 'low') selected = selectable[0];
  else if (selectedRoot === 'high') selected = selectable[selectable.length - 1];
  return {
    roots,
    selectable,
    selected,
    extrapolated: selected !== null && !inRange(selected),
    rangeFiltered: candidates.length > 0 && candidates.length < roots.length,
  };
}
