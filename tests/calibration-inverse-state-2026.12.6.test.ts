import { describe, expect, it } from 'vitest';
import {
  createCalibrationInverseState,
  normalizeCalibrationInverseState,
} from '../src/domain/calibration-inverse-state-2026.12.6';

describe('反算方程保存内容校验', () => {
  const linear = { kind: 'linear' as const, a: '2', b: '1', c: '0' };

  it('旧项目使用独立空状态，参数草稿可保留未输入完整的值', () => {
    expect(normalizeCalibrationInverseState(undefined, 'mg/L')).toEqual(createCalibrationInverseState('mg/L'));
    const stored = {
      ...createCalibrationInverseState('nmol/L'),
      draft: { ...linear, a: '-', b: '1e-' },
      signal: '-2.',
      unit: 'nmol/L',
    };
    expect(normalizeCalibrationInverseState(stored)).toEqual(stored);
  });

  it('未知模型不得在加载时变成有效的线性方程', () => {
    const unknown = { kind: 'unsupported', a: '2', b: '1', c: '0' };
    const loaded = normalizeCalibrationInverseState({ draft: unknown, generated: unknown });
    expect(loaded.draft.kind).toBe('linear');
    expect(loaded.generated).toBeNull();
  });

  it('草稿与生成方程不一致或参数无效时，清除旧方程及选中的根', () => {
    const stale = normalizeCalibrationInverseState({
      draft: { ...linear, a: '3' },
      generated: linear,
      selectedRoot: '4',
    });
    expect(stale.generated).toBeNull();
    expect(stale.selectedRoot).toBe('');
    const invalid = { ...linear, a: '0' };
    expect(normalizeCalibrationInverseState({ draft: invalid, generated: invalid }).generated).toBeNull();
  });

  it('有效公式、方程单位、响应尺度和待测响应在加载后保持一致', () => {
    const stored = {
      ...createCalibrationInverseState('µg/L'),
      draft: linear,
      generated: { ...linear },
      signal: '9',
      min: '0',
      max: '5',
      selectedRoot: '4',
      responseName: 'F₀/F',
    };
    expect(normalizeCalibrationInverseState(stored, 'mol/L')).toEqual(stored);
  });
});
