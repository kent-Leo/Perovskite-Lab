import {
  CALIBRATION_EQUATIONS,
  validateCalibrationEquation,
  type CalibrationEquation,
} from './calibration-inverse-2026.12.6';

/** Drafts, the confirmed equation and the equation's own concentration unit belong to one Sheet. */
export interface CalibrationInverseState {
  draft: CalibrationEquation;
  generated: CalibrationEquation | null;
  signal: string;
  min: string;
  max: string;
  selectedRoot: string;
  unit: string;
  /** Records the response scale when adopting a fitted equation. */
  responseName: string;
}

export function createCalibrationInverseState(unit = 'µmol/L'): CalibrationInverseState {
  return {
    draft: { kind: 'linear', a: '', b: '', c: '0' },
    generated: null,
    signal: '',
    min: '',
    max: '',
    selectedRoot: '',
    unit,
    responseName: '响应值 y',
  };
}

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function text(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function equation(value: unknown, fallback: CalibrationEquation): CalibrationEquation {
  const input = record(value);
  const kind = CALIBRATION_EQUATIONS.find((model) => model.kind === input?.kind)?.kind;
  return {
    kind: kind ?? fallback.kind,
    a: text(input?.a, fallback.a),
    b: text(input?.b, fallback.b),
    c: text(input?.c, fallback.c),
  };
}

/** Old projects start empty; malformed stored formulas never become an active equation. */
export function normalizeCalibrationInverseState(
  value: unknown,
  unit = 'µmol/L',
): CalibrationInverseState {
  const defaults = createCalibrationInverseState(unit);
  const input = record(value);
  if (!input) return defaults;
  const draft = equation(input.draft, defaults.draft);
  let generated: CalibrationEquation | null = null;
  const storedGenerated = record(input.generated);
  if (storedGenerated && CALIBRATION_EQUATIONS.some((entry) => entry.kind === storedGenerated.kind)) {
    try {
      const candidate = equation(input.generated, defaults.draft);
      validateCalibrationEquation(candidate);
      const model = CALIBRATION_EQUATIONS.find((entry) => entry.kind === candidate.kind)!;
      if (
        draft.kind === candidate.kind &&
        model.parameters.every((parameter) => draft[parameter] === candidate[parameter])
      ) generated = candidate;
    } catch {
      // Keep editable drafts so a user can repair the value after loading.
    }
  }
  return {
    draft,
    generated,
    signal: text(input.signal),
    min: text(input.min),
    max: text(input.max),
    selectedRoot: generated ? text(input.selectedRoot) : '',
    unit: text(input.unit).trim() || unit,
    responseName: text(input.responseName).trim() || defaults.responseName,
  };
}
