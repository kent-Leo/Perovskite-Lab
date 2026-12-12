import { useId, useMemo, type Ref } from 'react';
import { ChartPanel } from './ChartPanel';
import { ErrorNote, Field, Metric, SectionHead } from './ui';
import {
  fitSmartphoneCalibration,
  smartphoneDetectionLimits,
  type SmartphoneCalibrationRow,
} from '../domain/smartphone-calibration-2026.12.12';
import type { SmartphoneFitSettings, SmartphoneRoi } from '../domain/smartphone-detection-2026.12.12';
import { fmt, numeric, units } from '../domain/math';
import { exportExcel } from '../services/download';
import { useWorkspace } from '../state/workspace';
import './SmartphoneCalibration-2026.12.12.css';

interface SmartphoneCalibrationProps {
  sectionRef: Ref<HTMLElement>;
  rows: SmartphoneCalibrationRow[];
  settings: SmartphoneFitSettings;
  onChange: (settings: SmartphoneFitSettings) => void;
  onRoiChange: (id: string, changes: Partial<Pick<SmartphoneRoi, 'concentration' | 'replicate'>>) => void;
  onAdopt: (fit: { a: number; b: number; min: number; max: number; unit: string }) => void;
  chartTitle: string;
  onChartTitleChange: (title: string) => void;
  responseLabel: string;
  responseProtocol: string;
}

export function SmartphoneCalibration({
  sectionRef,
  rows,
  settings,
  onChange,
  onRoiChange,
  onAdopt,
  chartTitle,
  onChartTitleChange,
  responseLabel,
  responseProtocol,
}: SmartphoneCalibrationProps) {
  const { notify } = useWorkspace();
  const bodyId = useId();
  const patch = (change: Partial<SmartphoneFitSettings>) => onChange({ ...settings, ...change });
  const standards = rows.filter(({ roi }) => roi.role === 'standard');
  const calculation = useMemo(() => {
    if (!settings.open || !rows.some(({ roi }) => roi.role === 'standard'))
      return { result: null, error: '' };
    try {
      return { result: fitSmartphoneCalibration(rows, settings), error: '' };
    } catch (error) {
      return { result: null, error: (error as Error).message };
    }
  }, [rows, settings]);
  const { result } = calculation;
  const fit = result?.fit;
  const limits = useMemo(() => {
    if (!fit) return { values: null, error: '' };
    try {
      return {
        values: smartphoneDetectionLimits(settings, fit.slope, responseProtocol),
        error: '',
      };
    } catch (error) {
      return { values: null, error: (error as Error).message };
    }
  }, [fit, settings, responseProtocol]);
  const limitsOutdated = settings.blankRepeats.trim().length > 0 && settings.blankProtocol !== responseProtocol;

  async function exportFit() {
    if (!result) return;
    const summaries = new Map(result.summary.map((entry) => [entry.x, entry]));
    try {
      await exportExcel(result.used.map((point, index) => {
        const summary = summaries.get(point.x);
        return {
          浓度: point.x,
          浓度单位: settings.unit,
          响应方式: responseLabel,
          响应: point.y,
          拟合值: result.fit.slope * point.x + result.fit.intercept,
          残差: result.fit.residuals[index].y,
          图像数: point.photos,
          ROI数: point.rois,
          标记为独立测量: point.independent ? '是' : '否',
          同浓度独立平行数: summary?.n ?? null,
          同浓度平行均值: summary?.y ?? null,
          同浓度平行SD: summary?.sd ?? null,
          方程: result.equation,
          斜率: result.fit.slope,
          截距: result.fit.intercept,
          R2: result.fit.r2,
          空白重复数: limits.values?.n ?? null,
          空白响应SD: limits.values?.sigma ?? null,
          空白重复响应: limits.values ? settings.blankRepeats : null,
          LOD系数: settings.lodFactor,
          LOD: limits.values?.lod ?? null,
          LOQ: limits.values?.loq ?? null,
        };
      }), '智能手机检测-标准曲线');
    } catch (error) {
      notify(`导出失败：${(error as Error).message}`);
    }
  }

  return (
    <section className="panel smartphone-calibration" ref={sectionRef} tabIndex={-1} aria-label="手机检测标准曲线拟合">
      <SectionHead
        title="标准曲线拟合"
        detail="填写标准样品的浓度 x，使用已提取的响应 y 进行线性拟合。"
        action={<button type="button" className="small-button section-toggle" aria-expanded={settings.open} aria-controls={bodyId}
          onClick={() => patch({ open: !settings.open })}>
          {settings.open ? '收起拟合' : '建立标准曲线'}
        </button>}
      />
      <div className="smartphone-calibration-body" id={bodyId} hidden={!settings.open}>{settings.open && <>
        <div className="smartphone-calibration-controls">
          <Field label="校准浓度单位" hint="用于表内浓度和拟合结果，切换时保留输入数值。">
            <select value={settings.unit} onChange={(event) => patch({ unit: event.target.value })}>
              {!units.includes(settings.unit) && <option>{settings.unit}</option>}
              {units.map((unit) => <option key={unit}>{unit}</option>)}
            </select>
          </Field>
          <Field label="拟合浓度下限" hint={settings.unit}>
            <input inputMode="decimal" placeholder="可选" value={settings.min}
              onChange={(event) => patch({ min: event.target.value })} />
          </Field>
          <Field label="拟合浓度上限" hint={settings.unit}>
            <input inputMode="decimal" placeholder="可选" value={settings.max}
              onChange={(event) => patch({ max: event.target.value })} />
          </Field>
        </div>
        {standards.length > 0 ? <>
          <p className="muted">
            给每份独立制备的样品填写不同编号。同浓度、同编号的 ROI 合并为一次测量。
            未编号的 ROI 按同浓度、同照片合并，用于拟合。误差棒显示已编号样品的均值 ± 样本标准差。
          </p>
          <div className="smartphone-calibration-scroll" tabIndex={0} role="region" aria-label="标准样品表">
            <table data-testid="smartphone-calibration-rows">
              <thead><tr><th scope="col">标准样品</th><th scope="col">浓度 / {settings.unit}</th>
                <th scope="col">响应 y</th><th scope="col">独立平行编号</th></tr></thead>
              <tbody>
                {standards.map(({ roi, response }, index) => <tr key={roi.id}>
                  <th scope="row">
                    {roi.name || '标准样品'}
                    {roi.sampleNumber && <small className="muted">{roi.sampleNumber}</small>}
                  </th>
                  <td><input
                    aria-label={`标准样品浓度 ${index + 1}`}
                    inputMode="decimal"
                    value={roi.concentration}
                    aria-invalid={!!roi.concentration.trim() && (numeric(roi.concentration) ?? -1) < 0}
                    onChange={(event) => onRoiChange(roi.id, { concentration: event.target.value })}
                  /></td>
                  <td>{fmt(response, 8)}</td>
                  <td><input aria-label={`独立平行编号 ${index + 1}`}
                    value={roi.replicate} placeholder="可选"
                    onChange={(event) => onRoiChange(roi.id, { replicate: event.target.value })}
                  /></td>
                </tr>)}
              </tbody>
            </table>
          </div>
        </> : <p className="muted">在检测结果中将已知浓度样品的 ROI 类型设为「标准样品」。</p>}
        {calculation.error && <ErrorNote>{calculation.error}</ErrorNote>}
        {result && <>
          {!!result.incomplete && <div className="notice-note">
            {result.incomplete} 个 ROI 缺少有效浓度或响应，未参与拟合。
          </div>}
          <ChartPanel
            kind="calibration"
            title="智能手机检测标准曲线"
            chartTitle={chartTitle}
            onChartTitleChange={onChartTitleChange}
            subtitle="普通最小二乘 · 含截距 · 不加权"
            data={result.data}
            custom={{
              id: 'smartphone-calibration',
              name: '智能手机检测-标准曲线',
              style: {
                ...settings.style,
                xLabel: settings.style.xLabel || `Concentration / ${settings.unit}`,
                yLabel: settings.style.yLabel || responseLabel,
              },
              onChange: (style) => patch({ style: { ...settings.style, ...style } }),
              initialSettingsOpen: false,
              exportPdf: true,
              seriesColors: true,
            }}
          />
          <div className="smartphone-calibration-metrics" aria-label="拟合结果">
            <Metric label="拟合方程" value={result.equation} />
            <Metric label="决定系数 R²" value={fmt(result.fit.r2, 6)} />
            <Metric label="斜率" value={fmt(result.fit.slope, 8)} />
            <Metric label="截距" value={fmt(result.fit.intercept, 8)} />
          </div>
          <div className="button-group">
            <button type="button" className="primary" disabled={result.fit.slope === 0}
              onClick={() => onAdopt({
                a: result.fit.slope, b: result.fit.intercept,
                min: result.fit.min, max: result.fit.max, unit: settings.unit,
              })}>使用当前线性拟合</button>
            <button type="button" className="small-button" onClick={() => void exportFit()}>导出拟合结果 Excel</button>
          </div>
          {result.fit.n === 2 && <div className="notice-note">两次测量可确定直线，评估残差标准差需要更多测量。</div>}
          {result.fit.r2 === null && <div className="notice-note">响应值恒定，R² 未定义。</div>}
          <details className="smartphone-calibration-residuals">
            <summary>残差分析</summary>
            <p className="muted">测量数 n = {result.fit.n} · 残差标准差 = {fmt(result.fit.residualSD, 7)}</p>
            <div className="smartphone-calibration-scroll" tabIndex={0} role="region" aria-label="残差表">
              <table>
                <thead><tr><th scope="col">浓度 / {settings.unit}</th><th scope="col">响应 y</th>
                  <th scope="col">拟合值</th><th scope="col">残差</th></tr></thead>
                <tbody>{result.used.map((point, index) => <tr key={index}>
                  <td>{fmt(point.x, 7)}</td><td>{fmt(point.y, 8)}</td>
                  <td>{fmt(result.fit.slope * point.x + result.fit.intercept, 8)}</td>
                  <td>{fmt(result.fit.residuals[index].y, 8)}</td>
                </tr>)}</tbody>
              </table>
            </div>
          </details>
        </>}
        <div className="smartphone-calibration-limits">
          <h3>LOD / LOQ</h3>
          <div className="smartphone-calibration-controls">
            <Field label="独立空白重复响应"
              hint="至少 3 次独立空白样品的当前响应值，以逗号或换行分隔。使用不同于待测空白的参照 ROI。">
              <textarea rows={3} value={settings.blankRepeats} placeholder="例如 0.004, 0.005, 0.003"
                onChange={(event) => patch({
                  blankRepeats: event.target.value,
                  blankProtocol: responseProtocol,
                })} />
            </Field>
            <Field label="LOD 系数">
              <select value={settings.lodFactor}
                onChange={(event) => patch({ lodFactor: Number(event.target.value) as 3 | 3.3 })}>
                <option value={3.3}>3.3 σ / |k|</option>
                <option value={3}>3 σ / |k|</option>
              </select>
            </Field>
          </div>
          {limitsOutdated && <button type="button" className="small-button"
            onClick={() => patch({ blankProtocol: responseProtocol })}>确认空白重复值适用当前响应</button>}
          {limits.values ? <>
            <div className="smartphone-calibration-metrics" data-testid="smartphone-limits">
              <Metric label="LOD" value={fmt(limits.values.lod, 6)} unit={settings.unit} />
              <Metric label="LOQ" value={fmt(limits.values.loq, 6)} unit={settings.unit} />
            </div>
            <p className="muted">空白响应 σ = {fmt(limits.values.sigma, 6)} · n = {limits.values.n} · LOQ = 10σ / |k|</p>
          </> : <p className="muted">{limits.error || '完成有效拟合后计算。'}</p>}
        </div>
      </>}</div>
    </section>
  );
}
