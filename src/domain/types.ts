export type Role = 'blank' | 'target' | 'interferent' | 'control' | 'other';
export const roles: Record<Role, string> = {
  blank: '空白',
  target: '目标物',
  interferent: '干扰物',
  control: '对照',
  other: '其他',
};
export type ResponseMode = 'F' | 'ratio' | 'inverse' | 'quench' | 'percent';
export const responses: Record<ResponseMode, string> = {
  F: 'F',
  ratio: 'F/F₀',
  inverse: 'F₀/F',
  quench: '(F₀−F)/F₀',
  percent: '猝灭率 %',
};
export const palette = [
  '#157c65',
  '#5984c7',
  '#ca9945',
  '#bb6d93',
  '#795bb0',
  '#d46b48',
  '#488e9c',
  '#668446',
];
export interface Point {
  x: number;
  y: number;
  /** Symmetric error around y; absent means no error bar, not zero. */
  error?: number | null;
  label?: string;
  tooltip?: string;
}
export interface Spectrum {
  id: string;
  name: string;
  role: Role;
  concentration: string;
  unit: string;
  color: string;
  visible: boolean;
  points: Point[];
  source: string;
}
// Per-column header metadata shared by every worksheet.
export interface ColumnMetadata {
  title?: string;
  unit?: string;
  comment?: string;
  color?: string;
}
export interface ObjectRow {
  id: string;
  name: string;
  role: Role;
  concentration: string;
  unit: string;
  intensity: string;
  notes: string;
}

/** Grouped screening data is independent of the legacy fluorescence intensity. */
export type ScreeningChartType = 'single' | 'grouped';
export type GroupedInputMode = 'statistics' | 'replicates';
export type GroupedErrorMode = 'none' | 'sd' | 'sem' | 'manual';
export interface GroupedBarCell {
  mean: string;
  sd: string;
  sem: string;
  manualError: string;
  /** Raw entries, including blanks, are retained when switching input modes. */
  replicates: string[];
}
export interface GroupedBarSeries {
  id: string;
  name: string;
  color: string;
  visible: boolean;
  unit?: string;
  comment?: string;
}
export interface GroupedBarCategory {
  id: string;
  name: string;
  cells: Record<string, GroupedBarCell>;
}
export interface GroupedBarOptions {
  inputMode: GroupedInputMode;
  errorMode: GroupedErrorMode;
  barWidth: number;
  innerGap: number;
  groupGap: number;
  fill: 'solid' | 'gradient';
  borderColor: string;
  borderWidth: number;
  errorColor: string;
  errorWidth: number;
  errorCapWidth: number;
  categoryAngle: number;
}
export interface GroupedBarSheet {
  categories: GroupedBarCategory[];
  series: GroupedBarSeries[];
  options: GroupedBarOptions;
  /** Grouped chart settings are stored with the sheet, not the global legacy chart. */
  style: ChartStyle;
}
export interface CalibrationRow {
  id: string;
  concentration: string;
  intensity: string;
  included: boolean;
}
export type AxisSide = 'bottom' | 'top' | 'left' | 'right';
export interface AxisStyle {
  visible: boolean;
  label: string;
  tickLabels: boolean;
  ticks: 'out' | 'in' | 'both' | 'none';
  tickLength: number;
  tickWidth: number;
  /** Tick interval in axis data units; 0 or missing picks a readable interval automatically. */
  step: number;
}
export const axisSides: AxisSide[] = ['bottom', 'top', 'left', 'right'];
export const axisNames: Record<AxisSide, string> = {
  bottom: '下轴', top: '上轴', left: '左轴', right: '右轴',
};
// Missing settings use the current defaults; explicit per-axis choices take precedence.
export function chartAxes(style: ChartStyle): Record<AxisSide, AxisStyle> {
  return Object.fromEntries(axisSides.map((side) => [side, {
    visible: true,
    tickLabels: side === 'bottom' || side === 'left',
    ticks: side === 'bottom' || side === 'left' ? 'in' : 'none',
    tickLength: 5, tickWidth: 1.1, step: 0,
    ...style.axes?.[side],
    // Persisted partial axes may omit their title; blank titles remain valid.
    label: (side === 'bottom' ? style.xLabel : side === 'left' ? style.yLabel : style.axes?.[side]?.label) ?? '',
  }])) as Record<AxisSide, AxisStyle>;
}
export interface ChartStyle {
  /** Optional independent legend typography; other text keeps the chart fonts. */
  legendFontFamily?: string;
  axes?: Partial<Record<AxisSide, Partial<AxisStyle>>>;
  primaryColor?: string;
  secondaryColor?: string;
  /** Legacy shared chart title (v0.5.5 and earlier); v0.6.0 stores titles per sheet. */
  title: string;
  xLabel: string;
  yLabel: string;
  xMin: string;
  xMax: string;
  yMin: string;
  yMax: string;
  lineWidth: number;
  pointSize: number;
  fontSize: number;
  fontFamily: string;
  /** 中文字体；缺省时沿用 fontFamily，旧工作区保持原字体效果。 */
  cjkFontFamily?: string;
  /** 西文字体；与 cjkFontFamily 各自独立保存，互不覆盖。 */
  latinFontFamily?: string;
  grid: boolean;
  points: boolean;
  // Show every data point's y value next to the mark (optional: older workspaces omit it).
  pointValues?: boolean;
  dashed: boolean;
  legend: 'right' | 'top' | 'bottom' | 'free' | 'none';
  // Free legend position as a fraction of the canvas width/height.
  legendX?: number;
  legendY?: number;
  // Independent legend font size; falls back to fontSize when unset.
  legendFontSize?: number;
  widthCm: number;
  dpi: 300 | 600;
}
export interface Series {
  name: string;
  color: string;
  points: Point[];
  kind?: 'line' | 'scatter' | 'bar';
  dashed?: boolean;
  /** Set to false for derived lines (for example a fit) that are not measured data points. */
  showPointValues?: boolean;
  pointShape?: 'circle' | 'square' | 'triangle' | 'diamond';
  opacity?: number;
  labels?: boolean;
  arrows?: boolean;
}
export interface PlotData {
  series: Series[];
  categories?: string[];
  groupedBars?: GroupedBarOptions;
  annotation?: string;
}
export const uid = () => crypto.randomUUID();
export const defaultStyle = (kind: 'spectra' | 'screening' | 'calibration'): ChartStyle => ({
  primaryColor: '#258873',
  secondaryColor: '#b6873f',
  // Empty by default: each sheet's own title (or the page default) fills it.
  title: '',
  xLabel:
    kind === 'spectra'
      ? 'Wavelength / nm'
      : kind === 'screening'
        ? 'Analysis object'
        : 'Concentration / µmol/L',
  yLabel:
    kind === 'calibration'
      ? '(F₀−F)/F₀'
      : kind === 'screening'
        ? 'F/F₀'
        : 'Fluorescence intensity / a.u.',
  xMin: '',
  xMax: '',
  yMin: '',
  yMax: '',
  lineWidth: 2.4,
  pointSize: 4,
  fontSize: 16,
  fontFamily: 'Arial',
  grid: false,
  points: false,
  pointValues: false,
  dashed: false,
  legend: kind === 'screening' ? 'none' : 'right',
  legendX: 0.72,
  legendY: 0.1,
  widthCm: 16,
  dpi: 300,
});

// ---- Workbook model shared by all four table areas (v0.5.5) ----
export type ImportKind = 'wide' | 'long' | 'objects' | 'calibration';
export interface SheetMapping {
  /** AI result sheets use empty intensities for masked or absent measurements. */
  allowEmptyIntensity?: boolean;
  kind: ImportKind;
  start: number;
  header: boolean;
  x: number;
  ys: number[];
  /** Raw-table columns explicitly excluded from intensity plotting (shown as Meta). */
  meta?: number[];
  name: number;
  concentration: number;
  unit: string;
}
export interface GradientSettings {
  stock: string;
  volume: string;
  fixed: string;
  targets: string;
  unit: string;
  targetUnit?: string;
}
export type WorkbookId = 'raw' | 'screening' | 'calibration' | 'smartphone-detection' | 'gradient' | 'recognition';
export interface WorkbookTab {
  id: string;
  name: string;
  /** Per-sheet chart title for the three plotting pages; empty/missing uses the page default. */
  chartTitle?: string;
}
