import { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Download, Plus, Save, Trash2 } from 'lucide-react';
import { useWorkspace } from '../state/workspace';
import { useWorkbook } from '../state/useWorkbook';
import { Worksheet } from '../components/Worksheet-v0.2.0-2026.10.19';
import { ChartPanel } from '../components/ChartPanel';
import { ErrorNote, Field, SectionHead } from '../components/ui';
import { columnLetter, type WorksheetColumn } from '../domain/worksheet-v0.2.0-2026.10.19';
import {
  structureAxis,
  structureCount,
  structureStart,
  padStructureRows,
  type WorksheetStructureAction,
} from '../domain/worksheet-structure-2026.11.5';
import { createSheetWithPayload, type RecognitionSheetPayload } from '../domain/workbook';
import { uid, type ChartStyle, type PlotData } from '../domain/types';
import { chartSVG } from '../domain/chart';
import {
  addProbe, analyzeRecognition, clusterColor, defaultRecognition, demoRecognition, finiteValue,
  ionColor, moveProbe, preprocessingLabel, recognitionFingerprint, removeProbe,
  RECOGNITION_LIMITS, type CellIssue, type RecognitionChart, type RecognitionData, type RecognitionSettings,
} from '../domain/recognition-2026.10.27';
import { hierarchySVG } from '../domain/recognition-charts-2026.10.27';
import { scorePlot, scoresSVG, treeStyle } from '../domain/recognition-paper-charts-v0.9.2-2026.10.29';
import { recognitionExcel, recognitionTables } from '../services/recognition-export-2026.10.27';
import { dateStamp } from '../services/download';
import './Recognition-2026.10.27.css';

const tableNames = ['猝灭率', 'PCA得分', 'PCA载荷', '方差解释率', '聚类结果', '分析设置'];
const chartNames: Record<RecognitionChart, string> = { scores: 'PCA 得分图', loadings: 'PCA 载荷图', tree: '层次聚类树状图', heatmap: '响应热图与树状图' };
const clone = (d: RecognitionData) => structuredClone(d);

export function Recognition() {
  const { w, update, notify } = useWorkspace(), wb = useWorkbook('recognition');
  const d = w.recognition ?? defaultRecognition(), s = d.settings;
  const [view, setView] = useState('猝灭率'), [chart, setChart] = useState<RecognitionChart>('scores');
  const [busy, setBusy] = useState(false);
  const tableRoot = useRef<HTMLDivElement>(null);
  const history = useRef(new Map<string, { past: RecognitionData[]; future: RecognitionData[] }>());
  const getHistory = () => {
    let entry = history.current.get(wb.activeId);
    if (!entry) { entry = { past: [], future: [] }; history.current.set(wb.activeId, entry); }
    return entry;
  };
  const change = (next: RecognitionData) => {
    const h = getHistory(); h.past = [...h.past.slice(-19), clone(d)]; h.future = [];
    update({ recognition: next });
  };
  const undo = (redo = false) => {
    const h = getHistory(), from = redo ? h.future : h.past, next = from.pop();
    if (!next) return;
    (redo ? h.past : h.future).push(clone(d)); update({ recognition: next });
  };
  const externalHistory = { canUndo: getHistory().past.length > 0, canRedo: getHistory().future.length > 0,
    undo: () => undo(), redo: () => undo(true) };
  const settings = (patch: Partial<RecognitionSettings>) => change({ ...d, settings: { ...s, ...patch } });
  const fingerprint = recognitionFingerprint(d);
  const validationLabels = JSON.stringify([d.rows.map((r) => [r.sample, r.ion, r.replicate]), d.probes.map((p) => p.name), d.batches.map((b) => b.name)]);
  // Purely visual changes do not rerun the numerical algorithms.
  const computed = useMemo(() => analyzeRecognition(d), [fingerprint, validationLabels]);
  const a = { ...computed, selected: d.probes.filter((p) => p.selected) };
  const tables = recognitionTables(d, a);
  const currentTable = d.snapshot?.table ?? tables.find((table) => table.name === view) ?? tables[0];
  const snapshot = d.snapshot;
  const editable = !snapshot && view === '猝灭率';
  const ready = !a.errors.length && !!a.pca && !!a.clusters;
  const rank = a.pca?.rank ?? 0;
  // Always show distinct, actually available axes after data/rank changes.
  const pcX = s.pcX < rank ? s.pcX : 0;
  const pcY = s.pcY < rank && s.pcY !== pcX ? s.pcY : pcX === 0 ? 1 : 0;
  const display = (value: string | number | null, column: number) => value === null ? '' : typeof value !== 'number' ? value
    : currentTable.name === '聚类结果' || currentTable.name === '分析设置' ? String(value)
    : (currentTable.name === '猝灭率' && column >= 3 && (column - 3) % 2 === 1)
      ? `${value.toFixed(s.decimals)}%` : value.toFixed(s.decimals);
  const modifyProbe = (id: string, patch: Partial<RecognitionData['probes'][number]>) =>
    change({ ...d, probes: d.probes.map((probe) => probe.id === id ? { ...probe, ...patch } : probe) });
  const insertProbe = (index?: number) => {
    try { change(addProbe(d, index)); } catch (e) { notify((e as Error).message); }
  };
  const insertRow = (at: number, count = 1) => {
    const rows = [...d.rows];
    rows.splice(Math.min(Math.max(0, at), rows.length), 0,
      ...Array.from({ length: count }, () => ({ id: uid(), sample: '', ion: '', replicate: '', batchId: '', values: {} })));
    change({ ...d, rows });
  };
  const PROBE_START = 3;
  const PROBE_END = PROBE_START + d.probes.length;
  /** 删除若干探针列：同步清理每行的猝灭率与批次数值。 */
  const deleteProbeColumns = (start: number, count: number) => {
    const ids = new Set(d.probes.slice(start - PROBE_START, start - PROBE_START + count).map((p) => p.id));
    const omit = (values: Record<string, string>) =>
      Object.fromEntries(Object.entries(values).filter(([key]) => !ids.has(key)));
    change({
      ...d,
      probes: d.probes.filter((p) => !ids.has(p.id)),
      rows: d.rows.map((row) => ({ ...row, values: omit(row.values) })),
      batches: d.batches.map((batch) => ({ ...batch, values: omit(batch.values) })),
    });
  };
  /** 工作表行列结构操作：行 = 实验行，列 = 探针列（必需列与操作列受保护）。 */
  const structure = (action: WorksheetStructureAction) => {
    if (!editable) return;
    if (structureAxis(action) === 'row') {
      if (action.type === 'delete-row') {
        const start = structureStart(action);
        const count = structureCount(action.count);
        change({ ...d, rows: d.rows.filter((_, index) => index < start || index >= start + count) });
        return;
      }
      if (action.type === 'append-row') {
        const blank = () => ({ id: uid(), sample: '', ion: '', replicate: '', batchId: '', values: {} });
        const padded = padStructureRows(d.rows, action, blank);
        change({ ...d, rows: [...padded, ...Array.from({ length: structureCount(action.count) }, blank)] });
      } else insertRow(structureStart(action), structureCount(action.count));
      return;
    }
    if (action.type === 'delete-column') {
      deleteProbeColumns(structureStart(action), structureCount(action.count));
      return;
    }
    const at =
      action.type === 'append-column'
        ? d.probes.length
        : Math.max(0, Math.min(structureStart(action) - PROBE_START, d.probes.length));
    const count = structureCount(action.count);
    try {
      let next = d;
      for (let index = 0; index < count; index++) next = addProbe(next, at + index);
      change(next);
    } catch (e) {
      notify((e as Error).message);
    }
  };
  const canStructure = (action: WorksheetStructureAction) => {
    if (!editable) return '已保存的结果 Sheet 为只读，不能修改结构';
    if (structureAxis(action) === 'row') return null;
    const start = structureStart(action);
    const count = structureCount(action.count);
    if (action.type === 'delete-column') {
      if (start < PROBE_START) return '样本 ID、离子种类、平行编号是必需列，不能删除';
      if (start >= PROBE_END) return '「删除行」是操作列，不能删除';
      if (start + count > PROBE_END) return '只能删除探针列，必需列不能一起删除';
      if (d.probes.length - count < 1) return '每个 Sheet 至少保留一个探针';
      return null;
    }
    if (action.type !== 'append-column' && (start < PROBE_START || start > PROBE_END))
      return '探针列只能插入在前三个必需列之后、「删除行」列之前';
    if (d.probes.length + count > RECOGNITION_LIMITS.probes)
      return `每个 Sheet 最多 ${RECOGNITION_LIMITS.probes} 个探针`;
    return null;
  };
  const jump = (issue: CellIssue) => {
    setView('猝灭率');
    requestAnimationFrame(() => {
      const cell = tableRoot.current?.querySelector<HTMLElement>(`[data-cell="${issue.row}:${issue.column}"]`);
      cell?.scrollIntoView({ block: 'center', inline: 'nearest' });
      (cell?.querySelector<HTMLElement>('input,select') ?? cell)?.focus();
    });
  };
  const inputColumns: WorksheetColumn[] = [
    { key: 'sample', title: '样本 ID', designation: 'Label' },
    { key: 'ion', title: '离子种类', designation: 'Label', comment: '自由输入，如 Fe³⁺、CO₃²⁻' },
    { key: 'replicate', title: '平行编号', designation: 'Meta' },
    ...d.probes.map((p): WorksheetColumn => ({ key: p.id, title: p.name, color: p.color, designation: 'Y', unit: 'q', comment: '猝灭率：0.74 或 74%；同一行须来自同一次实验' })),
    { key: 'delete', title: '删除行', readOnly: true },
  ];
  const columns = editable ? inputColumns.map((column): WorksheetColumn => ({ ...column, headerFields: d.probes.some((p) => p.id === column.key) ? ['title'] : [] }))
    : currentTable.headers.map((title, i): WorksheetColumn => ({ key: `result-${i}`, title, readOnly: true }));
  const rows = editable ? d.rows.map((r) => [r.sample, r.ion, r.replicate, ...d.probes.map((p) => r.values[p.id] ?? ''), ''])
    : currentTable.rows.map((row) => row.map(display));
  const tableChange = (values: string[][]) => {
    change({ ...d, rows: values.map((r, i) => ({
      id: d.rows[i]?.id ?? uid(), sample: r[0] ?? '', ion: r[1] ?? '', replicate: r[2] ?? '', batchId: '',
      values: Object.fromEntries(d.probes.map((p, j) => [p.id, r[j + 3] ?? ''])),
    })) });
  };
  const saveResult = () => {
    try {
      const capturedAt = `${dateStamp()} ${new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date())}`;
      const result: RecognitionData = { ...clone(d), snapshot: {
        table: cloneTable(currentTable), sourceSheetId: wb.activeId, sourceName: wb.activeName,
        sourceFingerprint: fingerprint, capturedAt,
      } };
      update((prev) => createSheetWithPayload(prev, 'recognition', `${currentTable.name}-${dateStamp()}`, { recognition: result }));
      notify('结果已保存为新的只读 Sheet 快照，原始 Sheet 保留');
    } catch (e) { notify((e as Error).message); }
  };
  const source = snapshot && wb.snapshots.find((item) => item.tab.id === snapshot.sourceSheetId);
  const sourceData = source && (source.payload as RecognitionSheetPayload).recognition;
  const staleSnapshot = snapshot && (!sourceData || recognitionFingerprint(sourceData) !== recognitionFingerprint(d));
  const ids = [...new Set(d.rows.map((r) => r.ion).filter(Boolean))];
  const paired = s.chartLayout === 'paired';
  const plotFor = (target: RecognitionChart): PlotData => {
    if (!ready || rank < 2) return { series: [] };
    if (target === 'scores') return scorePlot(d, a);
    if (target !== 'loadings') return { series: [] };
    return { series: a.selected.map((p, i) => ({ name: p.name, color: p.color, kind: 'scatter', arrows: true, labels: true,
      points: [{ x: a.pca!.loadings[i][pcX], y: a.pca!.loadings[i][pcY], label: p.name,
        tooltip: `${p.name}\nPC${pcX + 1}: ${a.pca!.loadings[i][pcX]}\nPC${pcY + 1}: ${a.pca!.loadings[i][pcY]}` }],
    })) };
  };
  const setStyle = (target: RecognitionChart, patch: Partial<ChartStyle>) => {
    const shared = Object.fromEntries(Object.entries(patch).filter(([key]) => ['fontFamily', 'cjkFontFamily', 'latinFontFamily', 'fontSize', 'lineWidth'].includes(key)));
    const peer = target === 'scores' ? 'tree' : target === 'tree' ? 'scores' : undefined;
    settings({ styles: { ...s.styles, ...(peer ? { [peer]: { ...s.styles[peer], ...shared } } : {}),
      [target]: { ...s.styles[target], ...patch } } });
  };
  const renderPanel = (target: RecognitionChart) => {
    if (rank < 2 && (target === 'scores' || target === 'loadings')) return null;
    const baseStyle = target === 'tree' ? treeStyle(s.styles[target]) : s.styles[target];
    const plot = plotFor(target);
    return <ChartPanel key={`${target}-${paired}`} kind="spectra" data={plot} title={chartNames[target]} chartTitle={baseStyle.title}
      onChartTitleChange={(title) => setStyle(target, { title })} subtitle={`${preprocessingLabel(s.preprocessing)} · ${target === 'heatmap' ? s.heatmap === 'q' ? '原始 q' : 'Z-score (ddof=1)' : '平行实验分别保留'}`}
      custom={{ id: `recognition-${target}`, name: chartNames[target], style: baseStyle,
        onChange: (patch) => setStyle(target, patch), initialSettingsOpen: !paired,
        paper: target === 'scores' || target === 'tree' ? target : undefined,
        categorical: target === 'tree' || target === 'heatmap',
        renderSVG: (style: ChartStyle) => {
          if (target === 'scores') return scoresSVG(d, a, style);
          if (target === 'tree' || target === 'heatmap') return hierarchySVG(d, a, style, target === 'heatmap');
          return chartSVG(plot, { ...style,
            xLabel: `${style.xLabel.replace(/PC\d+.*$/, '').trim()} PC${pcX + 1} (${((a.pca?.explained[pcX] ?? 0) * 100).toFixed(2)}%)`.trim(),
            yLabel: `${style.yLabel.replace(/PC\d+.*$/, '').trim()} PC${pcY + 1} (${((a.pca?.explained[pcY] ?? 0) * 100).toFixed(2)}%)`.trim(),
            xMin: style.xMin || '-1.2', xMax: style.xMax || '1.2', yMin: style.yMin || '-1.2', yMax: style.yMax || '1.2' });
        },
      }} />;
  };
  const resetDemo = () => {
    if (d.rows.length && !window.confirm('用演示数据替换当前多探针 Sheet？可通过撤销恢复。')) return;
    change(demoRecognition()); setView('猝灭率');
  };
  return <div className="recognition" data-testid="recognition-module">
    <section className="panel recognition-intro">
      <SectionHead title="从多探针猝灭率识别样本" detail="每行录入同一样本、同一次平行实验的全部探针猝灭率。离子标签仅用于展示；平行实验分别保留。"
        action={<div className="recognition-actions"><button onClick={resetDemo} disabled={!!snapshot}>载入演示数据</button>
          <button disabled={!ready || !!snapshot || busy} onClick={async () => {
            setBusy(true); try { await recognitionExcel(d, a); notify('完整分析工作簿已导出'); }
            catch (e) { notify((e as Error).message); } finally { setBusy(false); }
          }}><Download size={15} />{busy ? '导出中…' : '导出分析 Excel'}</button></div>} />
      {d.demo && <p className="recognition-demo">演示数据 · 仅用于验证操作流程。</p>}
      <p className="muted">直接输入 q（如 0.74）或百分数（如 74%）；Q = q × 100%。负值表示荧光增强，0 表示无变化。</p>
      {d.intensitySource && <p className="muted">旧强度数据已换算为猝灭率；原始强度与空白批次已保留，可随分析 Excel 一并导出。</p>}
      {snapshot ? <div className="recognition-snapshot" role="status">
        结果快照 · {snapshot.capturedAt} · 来源：{snapshot.sourceName}。快照保留保存时的数据。
        {staleSnapshot && <strong> 来源数据已改变或已删除，请返回原始 Sheet 重新分析。</strong>}
        {source && <button onClick={() => { wb.select(source.tab.id); setView('猝灭率'); }}>返回来源 Sheet</button>}
      </div> : <details className="recognition-manage" open>
        <summary>探针管理</summary>
        <div className="recognition-probes">
          {d.probes.map((probe, i) => <div className="recognition-probe" key={probe.id}>
            <input type="checkbox" aria-label={`选择探针 ${i + 1}`} checked={probe.selected} onChange={(e) => modifyProbe(probe.id, { selected: e.target.checked })} />
            <input type="color" aria-label={`探针颜色 ${i + 1}`} value={probe.color} onChange={(e) => modifyProbe(probe.id, { color: e.target.value })} />
            <input aria-label={`探针名称 ${i + 1}`} value={probe.name} onChange={(e) => modifyProbe(probe.id, { name: e.target.value })} />
            <button aria-label={`上移探针 ${i + 1}`} disabled={!i} onClick={() => change(moveProbe(d, i, i - 1))}><ArrowUp size={14} /></button>
            <button aria-label={`下移探针 ${i + 1}`} disabled={i === d.probes.length - 1} onClick={() => change(moveProbe(d, i, i + 1))}><ArrowDown size={14} /></button>
            <button aria-label={`删除探针 ${i + 1}`} onClick={() => change(removeProbe(d, probe.id))}><Trash2 size={14} /></button>
          </div>)}
        </div>
        <div className="recognition-actions"><button onClick={() => insertProbe()}><Plus size={14} />添加探针</button>
          <span className="muted">已选 {a.selected.length} 个探针；在「猝灭率」表填写各探针 q。</span></div>
      </details>}
    </section>
    {!snapshot && <section className="panel recognition-options">
      <div className="form-grid">
        <Field label="预处理方式"><select value={s.preprocessing} onChange={(e) => settings({ preprocessing: e.target.value as RecognitionSettings['preprocessing'] })}>
          <option value="center">仅中心化</option><option value="zscore">中心化＋Z-score 标准化</option></select></Field>
        <Field label="结果显示小数位"><input type="number" min={0} max={10} value={s.decimals} onChange={(e) => settings({ decimals: Math.max(0, Math.min(10, Math.round(Number(e.target.value)))) })} /></Field>
        <Field label="聚类截断方式"><select value={s.cutMode} onChange={(e) => settings({ cutMode: e.target.value as 'count' | 'height' })}>
          <option value="count">聚类数量</option><option value="height">截断高度</option></select></Field>
        <Field label={s.cutMode === 'count' ? '聚类数量' : '截断高度'}><input type="number" min={s.cutMode === 'count' ? 1 : 0} step={s.cutMode === 'count' ? 1 : 'any'}
          value={s.cutMode === 'count' ? s.clusterCount : s.cutHeight}
          onChange={(e) => settings(s.cutMode === 'count' ? { clusterCount: Number(e.target.value) } : { cutHeight: e.target.value })} /></Field>
      </div>
      <p className="muted">{preprocessingLabel(s.preprocessing)}。聚类固定采用欧氏距离＋Ward 法，基于全部所选探针，使用与 PCA 相同的预处理。单 Sheet 上限：{RECOGNITION_LIMITS.samples} 行、{RECOGNITION_LIMITS.probes} 个探针。</p>
    </section>}
    <section className="panel recognition-data">
      <SectionHead title={snapshot ? '已保存的结果 Sheet' : '识别分析工作表'} action={!snapshot && <button disabled={!ready || !wb.canCreate || editable} onClick={saveResult}><Save size={14} />保存当前结果到新 Sheet</button>} />
      {!snapshot && <div className="recognition-tabs" role="group" aria-label="分析数据视图">{tableNames.map((name) => <button key={name} className={view === name ? 'selected' : ''} aria-pressed={view === name} onClick={() => setView(name)}>{name}</button>)}</div>}
      <div ref={tableRoot}>
        <Worksheet key={`${wb.activeId}/${snapshot ? 'snapshot' : view}`} book="多探针识别分析" sheet={wb.activeName}
          sheetTabs={wb.tabs} activeSheetId={wb.activeId} onSelectSheet={wb.select} onCreateSheet={() => { wb.create(); setView('猝灭率'); }} onDeleteSheet={wb.remove} onRenameSheet={wb.rename}
          columns={columns} rows={rows} minRows={Math.max(1, rows.length)} allowAddRows={editable}
          externalHistory={editable ? externalHistory : undefined}
          onChange={editable ? tableChange : undefined}
          onStructure={editable ? structure : undefined}
          canStructure={canStructure}
          onMoveRow={editable ? (from, to) => {
            const next = [...d.rows]; next.splice(to, 0, next.splice(from, 1)[0]); change({ ...d, rows: next });
          } : undefined}
          onMetadataChange={editable ? (c, field, value) => {
            const p = d.probes[c - 3];
            if (p && field === 'title') modifyProbe(p.id, { name: value });
          } : undefined}
          cellLabel={(r, c) => `${snapshot ? currentTable.name : view} 第 ${r + 1} 行第 ${c + 1} 列`}
          invalidCell={(r, c) => editable && a.issues.some((issue) => issue.table === 'raw' && issue.row === r && issue.column === c)}
          renderCell={editable ? (r, c) => {
            if (c !== columns.length - 1) return undefined;
            const row = d.rows[r];
            if (!row) return undefined;
            return <button aria-label={`删除实验行 ${r + 1}`} onClick={() => {
              change({ ...d, rows: d.rows.filter((_, i) => i !== r) });
            }}><Trash2 size={14} /></button>;
          } : undefined} />
      </div>
      {!snapshot && editable && <p className="muted">可从 Excel 粘贴完整区域，按「样本 ID、离子种类、平行编号、各探针猝灭率」排列。无百分号的数值按 q 处理（0.74 = 74%）。撤销 / 重做同时支持数值与探针结构修改。</p>}
    </section>
    {!snapshot && <>
      {(a.errors.length > 0 || a.issues.length > 0) && <ErrorNote><strong>{a.errors.join('；') || '部分未选探针的猝灭率无效'}</strong>
        <div className="recognition-issues">{a.issues.slice(0, 18).map((issue, i) => <button key={i} onClick={() => jump(issue)}>
          猝灭率 {columnLetter(issue.column)}{issue.row + 1}：{issue.reason}{!issue.blocking && '（不参与本次分析）'}
        </button>)}{a.issues.length > 18 && <span>共 {a.issues.length} 处，先显示前 18 处；修正后自动更新。</span>}</div></ErrorNote>}
      {a.warnings.map((warning) => <p className="recognition-warning" role="status" key={warning}>{warning}</p>)}
      {ready && <>
        <section className="panel recognition-visual-options">
          <SectionHead title="图形与颜色" detail={`当前：${d.rows.length} 行独立实验 · ${a.selected.length} 个探针 · ${rank} 个有效主成分。颜色与标签不作为数值特征。`} />
          <div className="recognition-tabs" role="group" aria-label="识别分析图形">{(Object.keys(chartNames) as RecognitionChart[]).map((id) => <button key={id} aria-pressed={!paired && chart === id} className={!paired && chart === id ? 'selected' : ''} onClick={() => { setChart(id); if (paired) settings({ chartLayout: 'single' }); }}>{chartNames[id]}</button>)}</div>
          <div className="recognition-tabs" role="group" aria-label="图表展示方式">
            <button aria-pressed={!paired} className={!paired ? 'selected' : ''} onClick={() => settings({ chartLayout: 'single' })}>单图查看</button>
            <button aria-pressed={paired} className={paired ? 'selected' : ''} onClick={() => settings({ chartLayout: 'paired' })}>PCA + 聚类双图</button>
          </div>
          <div className="form-grid">
            {(paired || chart === 'scores' || chart === 'loadings') && <>
              <Field label="横轴主成分"><select value={pcX} onChange={(e) => { const x = Number(e.target.value); settings({ pcX: x, ...(x === pcY ? { pcY: pcX } : {}) }); }}>
                {a.pca!.explained.map((v, i) => <option value={i} key={i}>PC{i + 1} ({(v * 100).toFixed(2)}%)</option>)}</select></Field>
              <Field label="纵轴主成分"><select value={rank < 2 ? 0 : pcY} disabled={rank < 2} onChange={(e) => settings({ pcY: Number(e.target.value) })}>
                {a.pca!.explained.map((v, i) => <option value={i} disabled={i === pcX} key={i}>PC{i + 1} ({(v * 100).toFixed(2)}%)</option>)}</select></Field>
            </>}
            {(paired || chart === 'scores') && <>
              <Field label="样本点形状"><select value={s.shape} onChange={(e) => settings({ shape: e.target.value as RecognitionSettings['shape'] })}>
                <option value="circle">圆形</option><option value="square">方形</option><option value="triangle">三角形</option><option value="diamond">菱形</option></select></Field>
              <Field label="样本点透明度"><input type="number" min={0.05} max={1} step={0.05} value={s.opacity} onChange={(e) => settings({ opacity: Math.max(0.05, Math.min(1, Number(e.target.value))) })} /></Field>
              <p className="muted">每种离子标注一次；标签自动避让散点。</p>
            </>}
            {chart === 'heatmap' && <Field label="热图数值"><select value={s.heatmap} onChange={(e) => settings({ heatmap: e.target.value as 'q' | 'zscore' })}>
              <option value="q">原始 q</option><option value="zscore">Z-score 标准化值（ddof=1）</option></select></Field>}
          </div>
          <div className="recognition-colors">
            <fieldset><legend>离子颜色</legend>{ids.map((ion) => <label key={ion}><input type="color" aria-label={`离子颜色 ${ion}`} value={ionColor(d, ion)} onChange={(e) => settings({ ionColors: { ...s.ionColors, [ion]: e.target.value } })} />{ion}</label>)}</fieldset>
            <fieldset><legend>离子散点形状</legend>{ids.map((ion) => <label key={ion}>{ion}<select aria-label={`离子形状 ${ion}`} value={s.ionShapes?.[ion] ?? ''} onChange={(e) => {
              const ionShapes = { ...s.ionShapes };
              if (e.target.value) ionShapes[ion] = e.target.value as RecognitionSettings['shape']; else delete ionShapes[ion];
              settings({ ionShapes });
            }}><option value="">跟随默认</option><option value="circle">圆形</option><option value="square">方形</option><option value="triangle">三角形</option><option value="diamond">菱形</option></select></label>)}</fieldset>
            <fieldset><legend>聚类颜色</legend>{Array.from({ length: Math.max(...a.clusters!) }, (_, i) => i + 1).map((cluster) => <label key={cluster}><input type="color" aria-label={`聚类颜色 ${cluster}`} value={clusterColor(d, cluster)} onChange={(e) => settings({ clusterColors: { ...s.clusterColors, [String(cluster)]: e.target.value } })} />簇 {cluster}</label>)}</fieldset>
            <fieldset><legend>热图色阶（以零为中心）</legend>{(['negative', 'zero', 'positive'] as const).map((key, i) => <label key={key}><input type="color" aria-label={`热图${['负值', '零值', '正值'][i]}颜色`} value={s.heatColors[key]} onChange={(e) => settings({ heatColors: { ...s.heatColors, [key]: e.target.value } })} />{['负值', '零', '正值'][i]}</label>)}</fieldset>
          </div>
        </section>
        <div className={`recognition-charts ${paired ? 'recognition-charts-paired' : ''}`} data-testid="recognition-chart-layout">
          {(paired ? ['scores', 'tree'] as RecognitionChart[] : [chart]).map(renderPanel)}
        </div>
      </>}
    </>}
  </div>;
}
function cloneTable<T>(table: T): T { return structuredClone(table); }
