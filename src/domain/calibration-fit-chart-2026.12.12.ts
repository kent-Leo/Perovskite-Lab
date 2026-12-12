import { fmt, regress } from './math';
import type { ChartStyle, PlotData, Point } from './types';

/** Shared linear regression and publication chart for intensity and image responses. */
export function linearCalibrationChart(used: Point[], style: ChartStyle) {
  const fit = regress(used);
  if (![fit.slope, fit.intercept, fit.residualSD ?? 0, fit.r2 ?? 0].every(Number.isFinite))
    throw new Error('拟合结果超出数值范围');
  const equation = `y = ${fmt(fit.slope, 5)}x ${fit.intercept < 0 ? '−' : '+'} ${fmt(Math.abs(fit.intercept), 5)}`;
  const data: PlotData = {
    series: [
      {
        name: '测量值',
        color: style.primaryColor ?? '#258873',
        kind: 'scatter',
        points: used,
      },
      {
        name: '线性拟合',
        color: style.secondaryColor ?? '#b6873f',
        showPointValues: false,
        points: [
          { x: fit.min, y: fit.slope * fit.min + fit.intercept },
          { x: fit.max, y: fit.slope * fit.max + fit.intercept },
        ],
      },
    ],
    annotation: `${equation}    R² = ${fmt(fit.r2, 6)}`,
  };
  return { fit, equation, data };
}
