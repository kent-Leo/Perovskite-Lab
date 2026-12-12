import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Download, SlidersHorizontal, Image, FileCode2, FileText } from 'lucide-react';
import { chartSVG } from '../domain/chart';
import {
  CJK_FONT_OPTIONS,
  LATIN_FONT_OPTIONS,
  SONG_FONT_FAMILY,
  SERIF_FONT_FAMILY,
  TIMES_FONT_FAMILY,
  effectiveFonts,
  latinExportNote,
  previewRuns,
} from '../domain/chart-fonts-2026.11.3';
import { chartAxes, axisSides, axisNames, type AxisSide, type AxisStyle, type ChartStyle, type PlotData, type GroupedBarOptions } from '../domain/types';
import { exportChart } from '../services/export';
import { useWorkspace } from '../state/workspace';
import { Empty, ErrorNote, Field } from './ui';
/** 中西文混排预览文本：英文 / 公式 / 中文 / 单位一次覆盖。 */
const MIXED_FONT_SAMPLE = 'CsPbBr3 钙钛矿量子点 Intensity (a.u.)';
export function ChartPanel({
  kind,
  data,
  title,
  chartTitle,
  onChartTitleChange,
  subtitle,
  custom,
}: {
  kind: 'spectra' | 'screening' | 'calibration';
  data: PlotData;
  /** Page default title used when the current sheet's own title is blank. */
  title: string;
  /** The current sheet's own chart title (no sheet name is appended anywhere). */
  chartTitle: string;
  onChartTitleChange: (title: string) => void;
  subtitle?: string;
  /** Reuse the same style editor, persistence callback and portable SVG/PNG exporter. */
  custom?: {
    id: string; name: string; style: ChartStyle;
    onChange: (patch: Partial<ChartStyle>) => void;
    renderSVG?: (style: ChartStyle) => string;
    categorical?: boolean;
    grouped?: { options: GroupedBarOptions; onChange: (patch: Partial<GroupedBarOptions>) => void };
    /** Recognition paper figures have direct labels and only the relevant axes. */
    paper?: 'scores' | 'tree';
    initialSettingsOpen?: boolean;
    exportPdf?: boolean;
    seriesColors?: boolean;
  };
}) {
  const { w, update, notify } = useWorkspace(),
    style = custom?.style ?? w.styles[kind];
  const [settings, setSettings] = useState(custom?.initialSettingsOpen ?? true),
    [tab, setTab] = useState('appearance'),
    [axisSide, setAxisSide] = useState<AxisSide>('bottom'),
    [busy, setBusy] = useState('');
  const set = (p: Partial<ChartStyle>) => custom ? custom.onChange(p) :
    update((prev) => ({ styles: { ...prev.styles, [kind]: { ...prev.styles[kind], ...p } } }));
  const legendDrag = useRef<{
    pointerId: number;
    offsetX: number;
    offsetY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  function startLegendDrag(e: ReactPointerEvent<HTMLDivElement>) {
    const target = e.target as Element,
      group = target.closest?.('[data-legend]'),
      svg = group?.closest('svg');
    if (!group || !svg) return;
    const rect = svg.getBoundingClientRect(),
      x = Number(group.getAttribute('data-legend-x')) || 0,
      y = Number(group.getAttribute('data-legend-y')) || 0;
    legendDrag.current = {
      pointerId: e.pointerId,
      offsetX: x - (e.clientX - rect.left) / rect.width,
      offsetY: y - (e.clientY - rect.top) / rect.height,
      startX: e.clientX,
      startY: e.clientY,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
  }
  function moveLegend(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = legendDrag.current,
      svg = e.currentTarget.querySelector('svg');
    if (!drag || drag.pointerId !== e.pointerId || !svg) return;
    if (!drag.moved) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 3) return;
      drag.moved = true;
    }
    const rect = svg.getBoundingClientRect(),
      clamp = (value: number) => Math.max(0, Math.min(1, value)),
      x = clamp((e.clientX - rect.left) / rect.width + drag.offsetX),
      y = clamp((e.clientY - rect.top) / rect.height + drag.offsetY);
    set({ legend: 'free', legendX: x, legendY: y });
    e.preventDefault();
  }
  function endLegendDrag(e: ReactPointerEvent<HTMLDivElement>) {
    const drag = legendDrag.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    legendDrag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
    if (!drag.moved) return;
    // Sync the stored position with the clamped position actually drawn.
    const group = e.currentTarget.querySelector('[data-legend]');
    if (!group) return;
    const x = Number(group.getAttribute('data-legend-x')),
      y = Number(group.getAttribute('data-legend-y'));
    if (Number.isFinite(x) && Number.isFinite(y))
      set({ legend: 'free', legendX: x, legendY: y });
  }
  const axis = chartAxes(style)[axisSide];
  const setAxis = (patch: Partial<AxisStyle>) => {
    const { label, ...settings } = patch;
    const labels = label === undefined ? {} : axisSide === 'bottom' ? { xLabel: label }
      : axisSide === 'left' ? { yLabel: label } : {};
    set({ ...labels,
      axes: { ...style.axes, [axisSide]: { ...style.axes?.[axisSide],
        ...settings, ...(label !== undefined && (axisSide === 'top' || axisSide === 'right') ? { label } : {}),
      } },
    });
  };
  // Each sheet keeps its own chart title; the page default only fills a blank one.
  const effectiveTitle = chartTitle.trim() || title,
    chartStyle = useMemo(() => ({ ...style, title: effectiveTitle }), [style, effectiveTitle]);
  const chart = useMemo(() => {
    try {
      return { svg: custom?.renderSVG ? custom.renderSVG(chartStyle) : chartSVG(data, chartStyle), error: '' };
    } catch (e) {
      return { svg: '', error: (e as Error).message };
    }
  }, [data, chartStyle, custom?.renderSVG]);
  async function save(format: 'png' | 'svg' | 'pdf') {
    setBusy(format);
    try {
      await exportChart(
        chart.svg,
        format,
        chartStyle,
        custom?.name ?? (kind === 'spectra' ? '荧光光谱' : kind === 'screening' ? '对象筛选' : '校准曲线'),
      );
      notify(`${format.toUpperCase()} 图表已导出`);
    } catch (e) {
      notify(`导出失败：${(e as Error).message}`);
    } finally {
      setBusy('');
    }
  }
  return (
    <div className={`chart-layout ${settings ? '' : 'settings-hidden'} ${custom?.paper ? 'recognition-paper-chart' : ''} ${custom?.grouped ? 'grouped-chart' : ''}`}>
      <section className="chart-card">
        <div className="chart-head">
          <div>
            <h2 data-testid="chart-title">{effectiveTitle}</h2>
            <span>{subtitle}</span>
          </div>
          <button
            className={settings ? 'small-button active' : 'small-button'}
            onClick={() => setSettings((s) => !s)}
            aria-expanded={settings}
          >
            <SlidersHorizontal size={16} />
            样式
          </button>
        </div>
        <div className="chart-stage">
          {chart.svg ? (
            <div
              className="svg-chart"
              data-testid={`${custom?.id ?? kind}-chart`}
              onPointerDown={startLegendDrag}
              onPointerMove={moveLegend}
              onPointerUp={endLegendDrag}
              onPointerCancel={endLegendDrag}
              onLostPointerCapture={endLegendDrag}
              dangerouslySetInnerHTML={{ __html: chart.svg }}
            />
          ) : (
            <Empty title="图表待生成" detail={chart.error} />
          )}
        </div>
        <p className="chart-scroll-hint">可左右滑动查看完整图表</p>
        <footer className="chart-footer">
          <span>
            <Download size={15} /> 导出图表
          </span>
          <div>
            {(custom && !custom.grouped && !custom.exportPdf ? ['png', 'svg'] as const : ['png', 'svg', 'pdf'] as const).map((format, i) => {
              const Icon = [Image, FileCode2, FileText][i];
              return (
                <button
                  key={format}
                  className="small-button"
                  disabled={!chart.svg || !!busy}
                  onClick={() => save(format)}
                >
                  <Icon size={15} />
                  {busy === format ? '生成中…' : format.toUpperCase()}
                </button>
              );
            })}
          </div>
        </footer>
        {chart.error && data.series.length > 0 && <ErrorNote>{chart.error}</ErrorNote>}
      </section>
      {settings && (
        <aside className="style-panel">
          <h3>图表设置</h3>
          <div className="segmented compact">
            <button
              className={tab === 'appearance' ? 'selected' : ''}
              onClick={() => setTab('appearance')}
            >
              外观
            </button>
            <button className={tab === 'axes' ? 'selected' : ''} onClick={() => setTab('axes')}>
              坐标
            </button>
            <button className={tab === 'export' ? 'selected' : ''} onClick={() => setTab('export')}>
              导出
            </button>
          </div>
          {tab === 'appearance' && (
            <>
              {((!custom && kind !== 'spectra') || custom?.seriesColors) && (
                <div className="form-grid">
                  <Field label="数据色">
                    <input
                      type="color"
                      value={style.primaryColor ?? '#258873'}
                      onChange={(e) => set({ primaryColor: e.target.value })}
                    />
                  </Field>
                  <Field label={kind === 'screening' ? '目标色' : '拟合色'}>
                    <input
                      type="color"
                      value={style.secondaryColor ?? '#b6873f'}
                      onChange={(e) => set({ secondaryColor: e.target.value })}
                    />
                  </Field>
                </div>
              )}
              <Field
                label="图表标题"
                hint={`按 sheet 独立保存；留空时显示「${title}」`}
              >
                <input
                  value={chartTitle}
                  placeholder={title}
                  onChange={(e) => onChartTitleChange(e.target.value)}
                />
              </Field>
              {!custom?.grouped && <div className="form-grid">
                <Field label="线宽">
                  <input
                    type="number"
                    min={0.5}
                    max={10}
                    step={0.5}
                    value={style.lineWidth}
                    onChange={(e) =>
                      set({ lineWidth: Math.max(0.5, Math.min(10, Number(e.target.value))) })
                    }
                  />
                </Field>
                <Field label="点大小">
                  <input
                    type="number"
                    min={1}
                    max={12}
                    disabled={custom?.categorical}
                    value={style.pointSize}
                    onChange={(e) =>
                      set({ pointSize: Math.max(1, Math.min(12, Number(e.target.value))) })
                    }
                  />
                </Field>
              </div>}
              {custom?.grouped && <>
                <Field label="柱体填充"><select value={custom.grouped.options.fill} onChange={(e) => custom.grouped!.onChange({ fill: e.target.value as GroupedBarOptions['fill'] })}>
                  <option value="solid">纯色</option><option value="gradient">垂直渐变</option>
                </select></Field>
                <div className="form-grid">
                  {([
                    ['barWidth', '柱宽', 2, 100, 1], ['innerGap', '组内间距', 0, 100, 1],
                    ['groupGap', '组间间距', 0, 200, 1], ['borderWidth', '柱边框粗细', 0, 5, 0.5],
                    ['errorWidth', '误差棒线宽', 0.5, 5, 0.5], ['errorCapWidth', '误差棒端帽宽度', 0, 60, 1],
                    ['categoryAngle', '分类标签角度', -90, 90, 5],
                  ] as const).map(([key, label, min, max, step]) => <Field key={key} label={label}>
                    <input type="number" min={min} max={max} step={step} value={custom.grouped!.options[key]}
                      onChange={(e) => custom.grouped!.onChange({ [key]: Math.max(min, Math.min(max, Number(e.target.value))) })} />
                  </Field>)}
                  <Field label="柱边框颜色"><input type="color" value={custom.grouped.options.borderColor} onChange={(e) => custom.grouped!.onChange({ borderColor: e.target.value })} /></Field>
                  <Field label="误差棒颜色"><input type="color" value={custom.grouped.options.errorColor} onChange={(e) => custom.grouped!.onChange({ errorColor: e.target.value })} /></Field>
                </div>
                <p className="muted">数值标签或端帽较宽时，组内留白会自动扩展，避免相邻系列遮挡。</p>
              </>}
              <Field label="字体" hint="同时作为中西文的默认字体；单独设置后以中文 / 西文选择为准">
                <select
                  value={style.fontFamily}
                  onChange={(e) =>
                    // 选择基础字体等于重设整套排版：中西文都回到该字体。
                    set({
                      fontFamily: e.target.value,
                      cjkFontFamily: undefined,
                      latinFontFamily: undefined,
                    })
                  }
                >
                  <option>Arial</option>
                  <option>Times New Roman</option>
                  <option value={SONG_FONT_FAMILY}>宋体（Noto Serif SC）</option>
                  <option value={SERIF_FONT_FAMILY}>Claude 风格衬线</option>
                  <option>Perovskite Lab Sans</option>
                </select>
              </Field>
              <div className="form-grid">
                <Field label="中文字体" hint="仅影响中文、中文标点与全角字符">
                  <select
                    value={style.cjkFontFamily ?? ''}
                    onChange={(e) => set({ cjkFontFamily: e.target.value || undefined })}
                  >
                    <option value="">跟随上方字体</option>
                    {CJK_FONT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="西文字体" hint="英文、数字、西文标点与符号">
                  <select
                    value={style.latinFontFamily ?? ''}
                    onChange={(e) => set({ latinFontFamily: e.target.value || undefined })}
                  >
                    <option value="">跟随上方字体</option>
                    {LATIN_FONT_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              <div className="font-mix">
                <button
                  type="button"
                  className="small-button"
                  aria-pressed={
                    style.cjkFontFamily === SONG_FONT_FAMILY &&
                    style.latinFontFamily === TIMES_FONT_FAMILY
                  }
                  onClick={() =>
                    set({ cjkFontFamily: SONG_FONT_FAMILY, latinFontFamily: TIMES_FONT_FAMILY })
                  }
                >
                  宋体 + Times New Roman
                </button>
                <p className="font-mix-preview" data-testid="font-mix-preview">
                  {previewRuns(MIXED_FONT_SAMPLE, style).map((run, i) => (
                    <span key={i} style={{ fontFamily: run.family }}>
                      {run.text}
                    </span>
                  ))}
                </p>
                <small className="muted" data-testid="font-mix-note">
                  {effectiveFonts(style).mixed
                    ? `中文 ${effectiveFonts(style).cjk} · 西文 ${effectiveFonts(style).latin}｜${latinExportNote(effectiveFonts(style).latin)}`
                    : '未设置独立中西文字体，沿用上方字体'}
                </small>
              </div>
              <div className="form-grid">
                <Field label="字号">
                  <input
                    type="number"
                    min={12}
                    max={30}
                    value={style.fontSize}
                    onChange={(e) =>
                      set({ fontSize: Math.max(12, Math.min(30, Number(e.target.value))) })
                    }
                  />
                </Field>
                {!custom?.paper && <Field label="图例字号">
                  <input
                    type="number"
                    min={8}
                    max={30}
                    value={style.legendFontSize ?? style.fontSize}
                    onChange={(e) =>
                      set({
                        legendFontSize: Math.max(8, Math.min(30, Number(e.target.value))),
                      })
                    }
                  />
                </Field>}
              </div>
              {!custom?.paper && <><Field label="图例位置">
                <select
                  value={style.legend}
                  onChange={(e) => set({ legend: e.target.value as ChartStyle['legend'] })}
                >
                  <option value="right">右侧</option>
                  <option value="top">顶部</option>
                  <option value="bottom">底部</option>
                  <option value="free">自由拖动</option>
                  <option value="none">隐藏</option>
                </select>
              </Field>
              {custom?.grouped && <Field label="图例字体" hint="跟随时沿用中西文字体；单独选择只影响图例。">
                <select value={style.legendFontFamily ?? ''} onChange={(e) => set({ legendFontFamily: e.target.value || undefined })}>
                  <option value="">跟随图表字体</option>
                  {LATIN_FONT_OPTIONS.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </Field>}
              {style.legend === 'free' && (
                <>
                  <div className="form-grid">
                    <Field label="图例 X / %">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={Math.round((style.legendX ?? 0.72) * 100)}
                        onChange={(e) =>
                          set({
                            legendX: Math.max(0, Math.min(100, Number(e.target.value))) / 100,
                          })
                        }
                      />
                    </Field>
                    <Field label="图例 Y / %">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={Math.round((style.legendY ?? 0.1) * 100)}
                        onChange={(e) =>
                          set({
                            legendY: Math.max(0, Math.min(100, Number(e.target.value))) / 100,
                          })
                        }
                      />
                    </Field>
                  </div>
                  <button
                    type="button"
                    className="text-button"
                    onClick={() =>
                      set({
                        legend: kind === 'screening' ? 'none' : 'right',
                        legendX: undefined,
                        legendY: undefined,
                      })
                    }
                  >
                    重置图例位置
                  </button>
                </>
              )}
              <p className="muted">图例可直接在图中拖动；位置与字号随 {custom && !custom.grouped ? 'PNG / SVG' : 'PNG / SVG / PDF'} 导出。</p></>}
              {!custom?.categorical && <>{!custom?.paper && <label className="check-line">
                <input
                  type="checkbox"
                  checked={style.grid}
                  onChange={(e) => set({ grid: e.target.checked })}
                />
                显示网格
              </label>}
              {!custom && <label className="check-line">
                <input
                  type="checkbox"
                  checked={style.points}
                  onChange={(e) => set({ points: e.target.checked })}
                />
                显示数据点
              </label>}
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={!!style.pointValues}
                  onChange={(e) => set({ pointValues: e.target.checked })}
                />
                {custom?.grouped ? '显示柱顶数值' : '显示数据点数值'}
              </label>
              {!custom && <label className="check-line">
                <input
                  type="checkbox"
                  checked={style.dashed}
                  onChange={(e) => set({ dashed: e.target.checked })}
                />
                虚线
              </label>}
              </>}
            </>
          )}
          {tab === 'axes' && (
            <>
              {custom?.categorical ? <>
                <Field label="下轴名称"><input value={style.xLabel} onChange={(e) => set({ xLabel: e.target.value })} /></Field>
                <Field label="左轴名称"><input value={style.yLabel} onChange={(e) => set({ yLabel: e.target.value })} /></Field>
                <p className="muted">样本顺序由完整响应矩阵的 Ward 树确定。</p>
              </> : <><div className="axis-editor">
                <div className="axis-side-tabs" role="group" aria-label="选择坐标轴">
                  {axisSides.filter((side) => custom?.paper !== 'tree' || side === 'bottom' || side === 'left').map((side) => (
                    <button key={side} type="button" aria-pressed={axisSide === side}
                      className={axisSide === side ? 'selected' : ''} onClick={() => setAxisSide(side)}>
                      {axisNames[side]}
                    </button>
                  ))}
                </div>
                <label className="check-line">
                  <input type="checkbox" checked={axis.visible} onChange={(e) => setAxis({ visible: e.target.checked })} />
                  显示{axisNames[axisSide]}
                </label>
                <Field label={`${axisNames[axisSide]}名称`}>
                  <input value={axis.label} maxLength={120} placeholder="留空隐藏名称" onChange={(e) => setAxis({ label: e.target.value })} />
                </Field>
                <label className="check-line">
                  <input type="checkbox" checked={axis.tickLabels} onChange={(e) => setAxis({ tickLabels: e.target.checked })} />
                  显示{axisNames[axisSide]}刻度标签
                </label>
                <Field label={`${axisNames[axisSide]}刻度线`}>
                  <select value={axis.ticks} onChange={(e) => setAxis({ ticks: e.target.value as AxisStyle['ticks'] })}>
                    <option value="out">向外</option><option value="in">向内</option>
                    <option value="both">内外</option><option value="none">隐藏</option>
                  </select>
                </Field>
                <div className="form-grid">
                  <Field label={`${axisNames[axisSide]}刻度长度`}>
                    <input type="number" min={0} max={20} value={axis.tickLength}
                      onChange={(e) => setAxis({ tickLength: Math.max(0, Math.min(20, Number(e.target.value))) })} />
                  </Field>
                  <Field label={`${axisNames[axisSide]}刻度粗细`}>
                    <input type="number" min={0.5} max={5} step={0.5} value={axis.tickWidth}
                      onChange={(e) => setAxis({ tickWidth: Math.max(0.5, Math.min(5, Number(e.target.value))) })} />
                  </Field>
                </div>
                <Field label={`${axisNames[axisSide]}刻度间隔`} hint={data.categories && (axisSide === 'top' || axisSide === 'bottom') ? '分类轴按每个对象显示刻度' : '按数据单位填写，刻度落在间隔的整数倍，留空自动'}>
                  <input type="number" min={0} step="any" placeholder="自动" value={axis.step > 0 ? axis.step : ''}
                    disabled={!!data.categories && (axisSide === 'top' || axisSide === 'bottom')}
                    onChange={(e) => {
                      const value = Number(e.target.value);
                      setAxis({ step: e.target.value.trim() === '' || !Number.isFinite(value) ? 0 : Math.max(0, value) });
                    }} />
                </Field>
                {!custom?.paper && <p className="muted">上 / 下轴共用 X 范围，左 / 右轴共用 Y 范围。</p>}
              </div>
              <p className="muted">范围留空时自动计算</p>
              <div className="form-grid">
                {(['xMin', 'xMax', 'yMin', 'yMax'] as const).map((k, i) => (
                  <Field key={k} label={['X 最小值', 'X 最大值', 'Y 最小值', 'Y 最大值'][i]}>
                    <input
                      type="number"
                      placeholder="自动"
                      value={style[k]}
                      onChange={(e) => set({ [k]: e.target.value })}
                    />
                  </Field>
                ))}
              </div>
              </>}
            </>
          )}
          {tab === 'export' && (
            <>
              <Field label="图宽 / cm">
                <input
                  type="number"
                  min={4}
                  max={30}
                  step={1}
                  value={style.widthCm}
                  onChange={(e) =>
                    set({ widthCm: Math.min(30, Math.max(4, Number(e.target.value))) })
                  }
                />
              </Field>
              <Field label="PNG 分辨率">
                <select
                  value={style.dpi}
                  onChange={(e) => set({ dpi: Number(e.target.value) as 300 | 600 })}
                >
                  <option value={300}>300 dpi</option>
                  <option value={600}>600 dpi</option>
                </select>
              </Field>
              <div className="export-spec">
                <strong>{Math.round((style.widthCm / 2.54) * style.dpi)} px</strong>
                <span>PNG 宽度 · 白色背景</span>
              </div>
              <p className="muted">{custom && !custom.grouped ? 'SVG 保留矢量；SVG 与 PNG 均使用内置中文与科学字符字体。' : 'SVG / PDF 保留矢量。PDF 使用内置中文与科学字符字体。'}</p>
            </>
          )}
        </aside>
      )}
    </div>
  );
}
