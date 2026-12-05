import { describe, expect, it } from 'vitest';
import { padStructureRows } from '../src/domain/worksheet-structure-2026.11.5';
import { defaultGroupedBar, structureGrouped } from '../src/domain/grouped-bar-2026.11.6';

describe('explicit batch append after virtual growth', () => {
  it('pads only explicit append commands and leaves original rows untouched', () => {
    const rows = [{ value: 'measured' }];
    const padded = padStructureRows(rows, { type: 'append-row', count: 3, minimumRows: 5 }, () => ({ value: '' }));
    expect(padded.map((row) => row.value)).toEqual(['measured', '', '', '', '']);
    expect(rows).toEqual([{ value: 'measured' }]);
    expect(padStructureRows(rows, { type: 'append-row', count: 3 }, () => ({ value: '' }))).toBe(rows);
  });

  it('rejects capacity outside row limits before allocating', () => {
    expect(() => padStructureRows([], { type: 'append-row', count: 1, minimumRows: 100001 }, () => '')).toThrow('行数上限');
    expect(() => padStructureRows([], { type: 'append-row', count: 1, minimumRows: NaN }, () => '')).toThrow('行数上限');
  });

  it('grouped tables retain blank reserved rows and append exactly N with distinct IDs', () => {
    const sheet = defaultGroupedBar();
    const next = structureGrouped(sheet, { type: 'append-row', count: 3, minimumRows: 6 });
    expect(next.categories).toHaveLength(9);
    expect(new Set(next.categories.map((row) => row.id)).size).toBe(9);
    expect(next.categories.every((row) => row.name === '' && Object.keys(row.cells).length === 0)).toBe(true);
    expect(sheet.categories).toEqual([]);
  });
});
