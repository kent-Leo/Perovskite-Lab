import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { Copy, Download, Plus, Trash2 } from 'lucide-react';
import Papa from 'papaparse';
import {
  compareSmartphoneExposure,
  parseSmartphoneExposureInput,
  SMARTPHONE_EXPOSURE_LABELS,
  smartphoneExposureReading,
  smartphoneRoiWarnings,
  type SmartphoneRoiAnalysis,
} from '../domain/smartphone-analysis-2026.12.12';
import {
  SMARTPHONE_ROLES,
  smartphoneResponseLabel,
  type SmartphoneExposureField,
  type SmartphoneExposureValues,
  type SmartphonePhoto,
  type SmartphoneRoi,
  type SmartphoneSheet,
} from '../domain/smartphone-detection-2026.12.12';
import type { SmartphoneDetectionResult } from '../domain/smartphone-results-2026.12.12';
import { calibrationEquationFormula } from '../domain/calibration-inverse-2026.12.6';
import { downloadBlob, exportExcel, filename } from '../services/download';
import { useWorkspace } from '../state/workspace';
import { SectionToggle } from './SectionToggle-2026.12.12';
import { ErrorNote, Field, SectionHead } from './ui';

const CHANNELS = ['R', 'G', 'B'] as const;
const ROLE_ENTRIES = Object.entries(SMARTPHONE_ROLES);
const format = (value: number | null | undefined) => value == null ? '—' : Number(value.toPrecision(10)).toString();
const percent = (value: number) => `${(value * 100).toFixed(2)}%`;
const EXPOSURE_FIELDS = [
  { key: 'iso', inputLabel: '手填 ISO', example: '100', inputMode: 'numeric' },
  { key: 'exposureTime', inputLabel: '手填快门时间（秒）', example: '1/125 或 0.008', inputMode: 'text' },
  { key: 'aperture', inputLabel: '手填光圈', example: '2.8', inputMode: 'decimal' },
] as const;
const EXPOSURE_SOURCE = { exif: 'EXIF', manual: '手动填写', missing: '缺失' };

function exposureValue(key: SmartphoneExposureField, value: number): string {
  if (key === 'exposureTime') return `${format(value)} s`;
  if (key === 'aperture') return `f/${format(value)}`;
  return String(value);
}

function PhotoExposure({
  photos,
  photo,
  onChange,
}: {
  photos: SmartphonePhoto[];
  photo: SmartphonePhoto;
  onChange: (values: SmartphoneExposureValues) => void;
}) {
  const [draft, setDraft] = useState<Partial<Record<SmartphoneExposureField, string>> | null>(null);
  const [error, setError] = useState('');
  const comparison = compareSmartphoneExposure(photos);
  const fields = EXPOSURE_FIELDS.map((field) => ({
    ...field,
    label: SMARTPHONE_EXPOSURE_LABELS[field.key],
    ...smartphoneExposureReading(photo, field.key),
  }));
  const editable = fields.filter(({ source }) => source !== 'exif');
  const hasManual = editable.some(({ source }) => source === 'manual');
  const selectedMissing = editable.filter(({ source }) => source === 'missing').map(({ label }) => label);
  const status = {
    unverified: '部分拍摄参数缺失，无法核实拍摄参数是否一致。',
    single: '当前照片的 ISO、快门时间和光圈均有记录。',
    mismatch: `照片的${comparison.mismatches.join('、')}不一致，请核对拍摄条件。`,
    consistent: '照片记录中的 ISO、快门时间和光圈一致。',
  }[comparison.status];

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    const values: SmartphoneExposureValues = {};
    try {
      for (const { key } of editable) {
        const value = parseSmartphoneExposureInput(key, draft[key] ?? '');
        if (value !== undefined) values[key] = value;
      }
    } catch (reason) {
      setError((reason as Error).message);
      return;
    }
    onChange(values);
    setDraft(null);
    setError('');
  }

  return (
    <>
      <dl className="smartphone-exif">
        {fields.map(({ key, label, source, value }) => (
          <div key={key}>
            <dt>{label}</dt>
            <dd data-testid={`smartphone-exposure-${key}`}>
              {value === undefined ? '缺失' : (
                <>{exposureValue(key, value)} <small className="smartphone-exposure-source">{EXPOSURE_SOURCE[source]}</small></>
              )}
            </dd>
          </div>
        ))}
        <div><dt>手机型号</dt><dd>{[photo.exif.make, photo.exif.model].filter(Boolean).join(' ') || '缺失'}</dd></div>
      </dl>
      <p className={comparison.status === 'unverified' || comparison.status === 'mismatch' ? 'notice-note' : 'muted'}>
        {status}
        {selectedMissing.length > 0 && ` 当前照片缺少${selectedMissing.join('、')}。`}
        {comparison.usesManual && ' 拍摄记录包含手动填写的参数。'}
      </p>
      {editable.length > 0 && (draft ? (
        <form className="smartphone-exposure-form" aria-label="填写缺失的拍摄参数" onSubmit={save}>
          <div className="smartphone-exposure-inputs">
            {editable.map(({ key, inputLabel, inputMode, example }) => (
              <Field key={key} label={inputLabel}>
                <input
                  type="text"
                  inputMode={inputMode}
                  placeholder={example}
                  value={draft[key] ?? ''}
                  onChange={(event) => {
                    setDraft({ ...draft, [key]: event.target.value });
                    setError('');
                  }}
                />
              </Field>
            ))}
          </div>
          {error && <ErrorNote>{error}</ErrorNote>}
          <div className="smartphone-result-actions">
            <button className="small-button primary" type="submit">保存拍摄参数</button>
            <button className="small-button" type="button" onClick={() => { setDraft(null); setError(''); }}>取消</button>
          </div>
        </form>
      ) : (
        <button className="small-button" type="button" onClick={() => {
          setDraft(Object.fromEntries(editable.map(({ key, value }) => [key, value === undefined ? '' : String(value)])));
        }}>
          {hasManual ? '编辑手填参数' : '补填拍摄参数'}
        </button>
      ))}
    </>
  );
}

export function SmartphoneQuality({
  photos, activePhoto, activeRoi, analysis, onExposureChange,
}: {
  photos: SmartphonePhoto[];
  activePhoto?: SmartphonePhoto;
  activeRoi?: SmartphoneRoi;
  analysis?: SmartphoneRoiAnalysis;
  onExposureChange: (photoId: string, values: SmartphoneExposureValues) => void;
}) {
  const bodyId = useId();
  const [expanded, setExpanded] = useState(true);
  if (!activePhoto) return null;
  return (
    <section className="panel" aria-label="图像质量控制">
      <SectionHead title="图像质量控制" detail={activePhoto.name} action={<SectionToggle
        name="图像质量控制" expanded={expanded} controls={bodyId} onToggle={() => setExpanded(!expanded)}
      />} />
      <div className="smartphone-quality" id={bodyId} hidden={!expanded}>
        <PhotoExposure
          key={activePhoto.id}
          photo={activePhoto}
          photos={photos}
          onChange={(values) => onExposureChange(activePhoto.id, values)}
        />
        {activeRoi && analysis && <>
          <h3>{activeRoi.name} · 像素统计</h3>
          <p className="muted">完全不透明像素 {analysis.opaquePixelCount} / {analysis.pixelCount}。标准偏差按 ROI 内像素总体计算。</p>
          {analysis.channels && <>
            <dl className="smartphone-exif">
              <div><dt>近黑</dt><dd>{percent(analysis.underexposedRatio)}</dd></div>
              <div><dt>近白</dt><dd>{percent(analysis.overexposedRatio)}</dd></div>
              <div><dt>通道饱和</dt><dd>{percent(analysis.saturatedRatio)}</dd></div>
              <div><dt>透明度排除</dt><dd>{percent(analysis.excludedRatio)}</dd></div>
            </dl>
            <table className="smartphone-statistics" aria-label="ROI RGB 统计">
              <thead><tr><th>通道</th><th>平均值</th><th>中位数</th><th>标准偏差</th><th>最小值</th><th>最大值</th></tr></thead>
              <tbody>{CHANNELS.map((channel) => {
                const stats = analysis.channels![channel];
                return <tr key={channel}><th scope="row">{channel}</th>
                  {[stats.mean, stats.median, stats.standardDeviation, stats.min, stats.max].map((value, index) =>
                    <td key={index}>{format(value)}</td>,
                  )}
                </tr>;
              })}</tbody>
            </table>
          </>}
          {smartphoneRoiWarnings(analysis).map((warning) => <p key={warning} className="notice-note">{warning}</p>)}
          <p className="muted">近黑为三通道均 ≤5，近白为三通道均 ≥250，饱和为任一通道达到 255。比例达到 5% 时提示检查。</p>
        </>}
      </div>
    </section>
  );
}

function exportRows(sheet: SmartphoneSheet, results: SmartphoneDetectionResult[]) {
  const photos = new Map(sheet.photos.map((photo) => [photo.id, photo]));
  const equation = sheet.inverse.generated ? calibrationEquationFormula(sheet.inverse.generated) : '';
  return results.map(({ roi, analysis, response, concentration, unit, original, status }) => {
    const photo = photos.get(roi.photoId);
    const iso = photo && smartphoneExposureReading(photo, 'iso');
    const exposureTime = photo && smartphoneExposureReading(photo, 'exposureTime');
    const aperture = photo && smartphoneExposureReading(photo, 'aperture');
    const channels = analysis?.channels;
    const rows: Record<string, unknown> = {
      样品编号: roi.sampleNumber,
      样品名称: roi.name,
      ROI角色: SMARTPHONE_ROLES[roi.role],
      照片: photo?.name,
      R: channels?.R[sheet.response.statistic],
      G: channels?.G[sheet.response.statistic],
      B: channels?.B[sheet.response.statistic],
      '响应值 y': response,
      '反算浓度 x': concentration,
      浓度单位: unit,
      稀释倍数: roi.dilution,
      原样品浓度: original,
      检测状态: status.join('；'),
      响应定义: smartphoneResponseLabel(sheet.response),
      已生成方程: equation,
      方程对应响应: equation ? sheet.inverse.responseName : '',
      有效浓度下限: sheet.inverse.min,
      有效浓度上限: sheet.inverse.max,
      标准样品浓度: roi.concentration,
      标准样品浓度单位: roi.role === 'standard' ? sheet.fit.unit : '',
      独立平行编号: roi.replicate,
      形状: roi.shape,
      'X (px)': roi.x,
      'Y (px)': roi.y,
      '宽度 (px)': roi.width,
      '高度 (px)': roi.height,
      完全不透明像素数: analysis?.opaquePixelCount,
      近黑比例: analysis?.underexposedRatio,
      近白比例: analysis?.overexposedRatio,
      通道饱和比例: analysis?.saturatedRatio,
      透明度排除比例: analysis?.excludedRatio,
      ISO: iso?.value,
      'ISO 来源': iso && EXPOSURE_SOURCE[iso.source],
      '曝光时间 (s)': exposureTime?.value,
      曝光时间来源: exposureTime && EXPOSURE_SOURCE[exposureTime.source],
      光圈: aperture?.value,
      光圈来源: aperture && EXPOSURE_SOURCE[aperture.source],
      手机型号: photo?.exif.model,
    };
    for (const channel of CHANNELS) {
      rows[`${channel} 平均值`] = channels?.[channel].mean;
      rows[`${channel} 中位数`] = channels?.[channel].median;
      rows[`${channel} 标准偏差`] = channels?.[channel].standardDeviation;
      rows[`${channel} 最小值`] = channels?.[channel].min;
      rows[`${channel} 最大值`] = channels?.[channel].max;
    }
    return rows;
  });
}

interface SmartphoneResultsProps {
  sheet: SmartphoneSheet;
  results: SmartphoneDetectionResult[];
  activeRoiId: string;
  onOpenFit(): void;
  onSelectRoi(id: string): void;
  onAdd?: () => void;
  onPatch(id: string, patch: Partial<SmartphoneRoi>): void;
  onBatch(ids: string[], patch: Partial<SmartphoneRoi>): void;
  onDuplicate(roi: SmartphoneRoi): void;
  onDelete(ids: string[]): void;
}

function ResultCell({ label, children, testId }: { label: string; children: ReactNode; testId?: string }) {
  return <td data-label={label} data-testid={testId}>{children}</td>;
}

export function SmartphoneResults({
  sheet, results, activeRoiId, onOpenFit, onSelectRoi, onAdd, onPatch, onBatch, onDuplicate, onDelete,
}: SmartphoneResultsProps) {
  const { notify } = useWorkspace();
  const bodyId = useId();
  const [expanded, setExpanded] = useState(true);
  const [checks, setChecks] = useState<string[]>([]);
  const [batchOpen, setBatchOpen] = useState(false);
  const [batchRole, setBatchRole] = useState<SmartphoneRoi['role'] | ''>('');
  const [batchDilution, setBatchDilution] = useState('');
  const selected = results.map(({ roi }) => roi.id).filter((id) => checks.includes(id));
  const selectedSet = new Set(selected);
  const allChecked = results.length > 0 && selected.length === results.length;
  const columns = ['选择', '样品编号', '样品名称', 'ROI 类型', ...CHANNELS, '响应值 y', '反算浓度 x', '浓度单位', '稀释倍数', '原样品浓度', '检测状态', '操作'];
  const resultDetail = `响应 y：${smartphoneResponseLabel(sheet.response)}${sheet.inverse.generated ? '。原样品浓度 = 反算浓度 × 稀释倍数。' : ''}`;

  function download(format: 'csv' | 'xlsx') {
    const rows = exportRows(sheet, results);
    if (format === 'csv') {
      downloadBlob(new Blob(['\uFEFF', Papa.unparse(rows, { escapeFormulae: true })], { type: 'text/csv;charset=utf-8;' }),
        filename('智能手机检测结果', 'csv'));
    } else {
      void exportExcel(rows, '智能手机检测结果').catch((error) => notify((error as Error).message));
    }
  }

  return (
    <section className="panel" aria-label="检测结果">
      <SectionHead title="检测结果" detail={resultDetail} action={
        <div className="smartphone-result-actions">
          <button type="button" className="small-button primary" disabled={!results.some(({ response }) => response !== null)}
            onClick={onOpenFit}>拟合标准曲线</button>
          <SectionToggle name="检测结果" expanded={expanded} controls={bodyId} onToggle={() => setExpanded(!expanded)} />
        </div>
      } />
      <div className="smartphone-results-body" id={bodyId} hidden={!expanded}>
        <div className="smartphone-result-actions">
          <button className="small-button" disabled={!onAdd} onClick={onAdd}><Plus size={15} />新增样品</button>
          <button className="small-button" disabled={!selected.length} onClick={() => setBatchOpen(!batchOpen)}>批量编辑</button>
          <button className="small-button" disabled={!selected.length} onClick={() => {
            onDelete(selected);
            setChecks([]);
          }}><Trash2 size={14} />删除所选</button>
          <button className="small-button" disabled={!results.length} onClick={() => download('xlsx')}><Download size={14} />导出 Excel</button>
          <button className="small-button" disabled={!results.length} onClick={() => download('csv')}><Download size={14} />导出 CSV</button>
        </div>
        {batchOpen && selected.length > 0 && <div className="smartphone-batch">
          <Field label="批量 ROI 类型">
            <select value={batchRole} onChange={(event) => setBatchRole(event.target.value as typeof batchRole)}>
              <option value="">保持原值</option>
              {ROLE_ENTRIES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
          <Field label="批量稀释倍数">
            <input value={batchDilution} inputMode="decimal" onChange={(event) => setBatchDilution(event.target.value)} placeholder="留空时保持原值" />
          </Field>
          <button className="small-button primary" disabled={!batchRole && !batchDilution.trim()} onClick={() => {
            onBatch(selected, {
              ...(batchRole ? { role: batchRole } : {}),
              ...(batchDilution.trim() ? { dilution: batchDilution } : {}),
            });
            setBatchOpen(false);
          }}>应用到所选样品</button>
        </div>}
        {results.length > 0 ? <div className="smartphone-results-scroll">
          <table className="smartphone-results-table" aria-label="检测结果表">
            <thead><tr>{columns.map((label) => <th key={label} scope="col">
              {label === '选择' ? <input type="checkbox" aria-label="选择全部样品"
                checked={allChecked} onChange={() => setChecks(allChecked ? [] : results.map(({ roi }) => roi.id))} /> : label}
            </th>)}</tr></thead>
            <tbody>{results.map((result, index) => {
              const { roi, analysis, response, concentration, unit, original, roots, status } = result;
              const inputName = `${index + 1}`;
              return <tr key={roi.id} data-testid="smartphone-result-row" data-sample={roi.name} className={roi.id === activeRoiId ? 'is-active' : ''}>
                <ResultCell label="选择">
                  <input type="checkbox" aria-label={`选择样品 ${inputName}`} checked={selectedSet.has(roi.id)} onChange={() =>
                    setChecks((previous) => selectedSet.has(roi.id) ? previous.filter((id) => id !== roi.id) : [...previous, roi.id])} />
                </ResultCell>
                <ResultCell label="样品编号">
                  <input aria-label={`样品编号 ${inputName}`} value={roi.sampleNumber}
                    onChange={(event) => onPatch(roi.id, { sampleNumber: event.target.value })} />
                </ResultCell>
                <ResultCell label="样品名称">
                  <input aria-label={`样品名称 ${inputName}`} value={roi.name}
                    onChange={(event) => onPatch(roi.id, { name: event.target.value })} />
                </ResultCell>
                <ResultCell label="ROI 类型">
                  <select aria-label={`样品 ${inputName} 的 ROI 类型`} value={roi.role}
                    onChange={(event) => onPatch(roi.id, { role: event.target.value as SmartphoneRoi['role'] })}>
                    {ROLE_ENTRIES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                </ResultCell>
                {CHANNELS.map((channel) => <ResultCell key={channel} label={channel} testId={`smartphone-${channel}`}>
                  {format(analysis?.channels?.[channel][sheet.response.statistic])}
                </ResultCell>)}
                <ResultCell label="响应值 y" testId="smartphone-response">{format(response)}</ResultCell>
                <ResultCell label="反算浓度 x" testId="smartphone-concentration">
                  {roots.length > 1 ? <select aria-label={`选择样品 ${inputName} 浓度解`} value={roi.root}
                    onChange={(event) => onPatch(roi.id, { root: event.target.value as SmartphoneRoi['root'] })}>
                    <option value="">请选择</option>
                    <option value="low">{format(roots[0])}</option>
                    <option value="high">{format(roots[roots.length - 1])}</option>
                  </select> : format(concentration)}
                </ResultCell>
                <ResultCell label="浓度单位">{unit}</ResultCell>
                <ResultCell label="稀释倍数">
                  <input aria-label={`稀释倍数 ${inputName}`} value={roi.dilution} inputMode="decimal"
                    onChange={(event) => onPatch(roi.id, { dilution: event.target.value })} />
                </ResultCell>
                <ResultCell label="原样品浓度" testId="smartphone-original-concentration">{format(original)}</ResultCell>
                <ResultCell label="检测状态" testId="smartphone-status">{status.join('；')}</ResultCell>
                <ResultCell label="操作">
                  <div className="smartphone-row-actions">
                    <button className="small-button" onClick={() => onSelectRoi(roi.id)}>定位 ROI</button>
                    <button className="icon-button" aria-label={`复制样品 ${inputName}`} onClick={() => onDuplicate(roi)}><Copy size={16} /></button>
                    <button className="icon-button" aria-label={`删除样品 ${inputName}`} onClick={() => onDelete([roi.id])}><Trash2 size={16} /></button>
                  </div>
                </ResultCell>
              </tr>;
            })}</tbody>
          </table>
        </div> : <p className="muted">在照片上框选 ROI，或点击「新增样品」。</p>}
      </div>
    </section>
  );
}
