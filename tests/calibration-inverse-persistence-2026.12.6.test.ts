import { describe, expect, it } from 'vitest';
import {
  createSheet,
  switchSheet,
  type CalibrationSheetPayload,
} from '../src/domain/workbook';
import { createCalibrationInverseState } from '../src/domain/calibration-inverse-state-2026.12.6';
import { blankWorkspace, prepareWorkspace, type Workspace } from '../src/state/workspace';
import { parseProject, serializeProject } from '../src/services/desktop-project-2026.11.4';

function withEquation(): Workspace {
  const w = prepareWorkspace(blankWorkspace());
  const equation = { kind: 'linear' as const, a: '2', b: '1', c: '0' };
  w.calInverse = {
    ...createCalibrationInverseState('nmol/L'),
    draft: equation,
    generated: { ...equation },
    signal: '7',
    min: '1',
    max: '10',
  };
  return w;
}

describe('浓度反算与校准 sheet 保存', () => {
  it('新建 sheet 有独立空状态，切回恢复方程、响应、范围和单位', () => {
    const original = withEquation();
    const second = { ...original, ...createSheet(original, 'calibration') };
    expect(second.calInverse).toEqual(createCalibrationInverseState(original.calUnit));
    expect(second.calInverse?.generated).toBeNull();
    const restored = { ...second, ...switchSheet(second, 'calibration', 'calibration') };
    expect(restored.calInverse).toEqual(original.calInverse);
    expect(restored.calInverse?.unit).toBe('nmol/L');
  });

  it('活动与非活动 sheet 的方程均通过项目文件保存和重新加载', () => {
    const first = withEquation();
    const second = { ...first, ...createSheet(first, 'calibration') };
    second.calInverse = {
      ...createCalibrationInverseState('mg/L'),
      draft: { kind: 'exponential', a: '3', b: '-2', c: '1' },
      signal: '2',
    };
    const loaded = prepareWorkspace(parseProject(serializeProject(second)).workspace);
    expect(loaded.calInverse).toEqual(second.calInverse);
    const restored = { ...loaded, ...switchSheet(loaded, 'calibration', 'calibration') };
    expect(restored.calInverse).toEqual(first.calInverse);
  });

  it('切换旧版 sheet 时不会沿用上一 sheet 的方程', () => {
    const first = withEquation();
    const second = { ...first, ...createSheet(first, 'calibration') };
    const stored = second.workbooks!.calibration!.store.calibration as CalibrationSheetPayload;
    delete stored.calInverse;
    const restored = { ...second, ...switchSheet(second, 'calibration', 'calibration') };
    expect(restored.calInverse).toBeUndefined();
  });

  it('页面浓度单位变化不会重新解释手动方程的系数或结果单位', () => {
    const first = withEquation();
    const changed = prepareWorkspace({ ...first, calUnit: 'mol/L' });
    expect(changed.calInverse).toEqual(first.calInverse);
    expect(changed.calInverse?.unit).toBe('nmol/L');
  });
});
