import { useMemo, useState, type ReactNode } from 'react';
import { Calculator } from 'lucide-react';
import { numeric, units } from '../domain/math';
import {
  CALIBRATION_EQUATIONS,
  calibrationEquationFormula,
  calibrationInverseFormula,
  inverseCalibration,
  validateCalibrationEquation,
  type CalibrationEquationKind,
} from '../domain/calibration-inverse-2026.12.6';
import { type CalibrationInverseState } from '../domain/calibration-inverse-state-2026.12.6';
import { ErrorNote, Field, Metric, SectionHead } from './ui';
import './CalibrationInverse-2026.12.6.css';

export type { CalibrationInverseState } from '../domain/calibration-inverse-state-2026.12.6';
export { createCalibrationInverseState } from '../domain/calibration-inverse-state-2026.12.6';

export interface CalibrationInverseProps {
  state: CalibrationInverseState;
  onChange: (state: CalibrationInverseState) => void;
  /** Current page unit; copied only when adopting its fitted line. */
  unit: string;
  responseLabel: string;
  fittedLine?: { slope: number; intercept: number; min: number; max: number };
}

function concentrationText(value: number) {
  return Number(value.toPrecision(10)).toString();
}

/** Retain the exact domain formula while giving exponents their usual visual position. */
function FormulaText({ text }: { text: string }) {
  const nodes: ReactNode[] = [];
  let plain = '';
  const flush = () => {
    if (plain) nodes.push(plain);
    plain = '';
  };
  for (let index = 0; index < text.length; index++) {
    if (text[index] === '²') {
      flush();
      nodes.push(<sup key={index}>2</sup>);
    } else if (text.slice(index, index + 2) === '₁₀') {
      flush();
      nodes.push(<sub key={index}>10</sub>);
      index++;
    } else if (text[index] === '^') {
      const start = index + 1;
      let end = start;
      if (text[start] === '(') {
        let depth = 1;
        while (depth && ++end < text.length) {
          if (text[end] === '(') depth++;
          if (text[end] === ')') depth--;
        }
        if (depth) { plain += text[index]; continue; }
      } else {
        const match = /^(?:[+-]?\d+(?:\.\d+)?(?:e[+-]?\d+)?|[ab])/.exec(text.slice(start));
        if (!match) { plain += text[index]; continue; }
        end = start + match[0].length - 1;
      }
      flush();
      const exponent = text[start] === '(' ? text.slice(start + 1, end) : text.slice(start, end + 1);
      nodes.push(<sup key={index}><FormulaText text={exponent} /></sup>);
      index = end;
    } else {
      plain += text[index];
    }
  }
  flush();
  return <>{nodes}</>;
}

export function CalibrationInverse({
  state,
  onChange,
  unit,
  responseLabel,
  fittedLine,
}: CalibrationInverseProps) {
  const [generationError, setGenerationError] = useState('');
  const model = CALIBRATION_EQUATIONS.find((entry) => entry.kind === state.draft.kind)!;
  const patch = (change: Partial<CalibrationInverseState>) => onChange({ ...state, ...change });
  const calculation = useMemo(() => {
    if (!state.generated || !state.signal.trim()) return null;
    try {
      const signal = numeric(state.signal);
      if (signal === null) throw new Error('响应值 y 应为有限数值');
      const min = state.min.trim() ? numeric(state.min) : null;
      const max = state.max.trim() ? numeric(state.max) : null;
      if ((state.min.trim() && min === null) || (state.max.trim() && max === null))
        throw new Error('有效浓度范围应为有限数值');
      if ((min !== null && min < 0) || (max !== null && max < 0))
        throw new Error('有效浓度范围不能小于 0');
      if (min !== null && max !== null && min > max)
        throw new Error('有效浓度上限应不小于下限');
      const roots = inverseCalibration(state.generated, signal);
      const inRange = (value: number) =>
        (min === null || value >= min) && (max === null || value <= max);
      const candidates = roots.filter(inRange);
      // A declared range can isolate a unique branch; otherwise the user must select one.
      const selectable = candidates.length ? candidates : roots;
      const selected =
        selectable.length === 1
          ? selectable[0]
          : selectable.find((root) => String(root) === state.selectedRoot) ?? null;
      return {
        roots,
        selectable,
        selected,
        extrapolated: selected !== null && !inRange(selected),
        rangeFiltered: candidates.length > 0 && candidates.length < roots.length,
        error: '',
      };
    } catch (error) {
      return {
        roots: [],
        selectable: [],
        selected: null,
        extrapolated: false,
        rangeFiltered: false,
        error: (error as Error).message,
      };
    }
  }, [state.generated, state.signal, state.min, state.max, state.selectedRoot]);

  function generate() {
    try {
      validateCalibrationEquation(state.draft);
      patch({ generated: { ...state.draft }, selectedRoot: '' });
      setGenerationError('');
    } catch (error) {
      patch({ generated: null, selectedRoot: '' });
      setGenerationError((error as Error).message);
    }
  }

  return (
    <section className="panel calibration-inverse" aria-label="标准曲线反算浓度">
      <SectionHead
        title="标准曲线反算浓度"
        detail="选择方程并填写参数，生成公式后输入响应值 y。x 表示浓度。"
        action={<Calculator size={21} aria-hidden="true" />}
      />
      <div className="inverse-body">
        <div className="inverse-model-controls">
          <Field label="反算方程类型">
            <select
              value={state.draft.kind}
              onChange={(event) => {
                patch({
                  draft: { ...state.draft, kind: event.target.value as CalibrationEquationKind },
                  generated: null,
                  selectedRoot: '',
                  responseName: '响应值 y',
                });
                setGenerationError('');
              }}
            >
              {CALIBRATION_EQUATIONS.map((entry) => (
                <option key={entry.kind} value={entry.kind}>{entry.label}</option>
              ))}
            </select>
          </Field>
          <Field label="方程浓度单位" hint="参数对应此单位，独立于上方校准表单位。">
            <select
              value={state.unit}
              onChange={(event) => patch({ unit: event.target.value })}
            >
              {!units.includes(state.unit) && <option value={state.unit}>{state.unit}</option>}
              {units.map((entry) => <option key={entry}>{entry}</option>)}
            </select>
          </Field>
          <button
            className="small-button"
            disabled={!fittedLine}
            onClick={() => {
              if (!fittedLine) return;
              const equation = {
                kind: 'linear' as const,
                a: String(fittedLine.slope),
                b: String(fittedLine.intercept),
                c: '0',
              };
              try {
                validateCalibrationEquation(equation);
                onChange({
                  ...state,
                  draft: equation,
                  generated: equation,
                  min: String(fittedLine.min),
                  max: String(fittedLine.max),
                  unit,
                  responseName: responseLabel,
                  selectedRoot: '',
                });
                setGenerationError('');
              } catch (error) {
                setGenerationError((error as Error).message);
              }
            }}
          >
            使用当前线性拟合
          </button>
        </div>
        <div className="inverse-template" aria-label={`所选方程形式：${model.template}`}><FormulaText text={model.template} /></div>
        <div className="inverse-parameters">
          {model.parameters.map((parameter) => (
            <Field key={parameter} label={`方程参数 ${parameter}`}>
              <input
                type="text"
                inputMode="decimal"
                value={state.draft[parameter]}
                placeholder="支持科学计数法"
                onChange={(event) => {
                  patch({
                    draft: { ...state.draft, [parameter]: event.target.value },
                    generated: null,
                    selectedRoot: '',
                    responseName: '响应值 y',
                  });
                  setGenerationError('');
                }}
              />
            </Field>
          ))}
          <button className="primary" onClick={generate}>生成方程</button>
        </div>
        {generationError && <ErrorNote>{generationError}</ErrorNote>}
        {state.generated ? (
          <div className="inverse-formulas" aria-live="polite">
            <div>
              <span>标准曲线</span>
              <p data-testid="inverse-equation" aria-label={calibrationEquationFormula(state.generated)}><FormulaText text={calibrationEquationFormula(state.generated)} /></p>
            </div>
            <div>
              <span>浓度反算</span>
              <p data-testid="inverse-formula" aria-label={calibrationInverseFormula(state.generated)}><FormulaText text={calibrationInverseFormula(state.generated)} /></p>
            </div>
          </div>
        ) : (
          <p className="muted inverse-pending">填写参数后点击「生成方程」。</p>
        )}
        <div className="inverse-inputs">
          <Field label="待测响应值 y" hint={`方程响应：${state.responseName}；输入标准曲线对应的 y，不自动换算。`}>
            <input
              type="text"
              inputMode="decimal"
              value={state.signal}
              onChange={(event) => patch({ signal: event.target.value, selectedRoot: '' })}
            />
          </Field>
          <Field label="反算有效浓度下限" hint={state.unit}>
            <input
              type="text"
              inputMode="decimal"
              placeholder="可选"
              value={state.min}
              onChange={(event) => patch({ min: event.target.value, selectedRoot: '' })}
            />
          </Field>
          <Field label="反算有效浓度上限" hint={state.unit}>
            <input
              type="text"
              inputMode="decimal"
              placeholder="可选"
              value={state.max}
              onChange={(event) => patch({ max: event.target.value, selectedRoot: '' })}
            />
          </Field>
        </div>
        {calculation?.error && <ErrorNote>{calculation.error}</ErrorNote>}
        {calculation && !calculation.error && calculation.selectable.length > 1 && (
          <div className="inverse-root-choice">
            <div className="notice-note">当前响应对应多个非负浓度，请按标准曲线的有效区间选择解。</div>
            <Field label="选择浓度解">
              <select value={state.selectedRoot} onChange={(event) => patch({ selectedRoot: event.target.value })}>
                <option value="">请选择</option>
                {calculation.selectable.map((value) => (
                  <option key={value} value={String(value)}>{concentrationText(value)} {state.unit}</option>
                ))}
              </select>
            </Field>
          </div>
        )}
        <div className="inverse-result" aria-live="polite" data-testid="inverse-result">
          <Metric
            label="反算浓度 x"
            value={calculation?.selected === null || !calculation ? '—' : concentrationText(calculation.selected)}
            unit={state.unit}
          />
          {calculation?.rangeFiltered && <p className="muted">已按有效浓度范围筛选方程解。</p>}
          {calculation?.extrapolated && <div className="notice-note">反算浓度超出有效范围，属于外推结果。</div>}
        </div>
      </div>
    </section>
  );
}
