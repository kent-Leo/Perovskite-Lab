import { linearCalibrationChart } from './calibration-fit-chart-2026.12.12';
import { detectionLimits, fmt, numeric, parseNumbers, sampleSD } from './math';
import type { SmartphoneFitSettings, SmartphoneRoi } from './smartphone-detection-2026.12.12';
import type { Point } from './types';

export interface SmartphoneCalibrationRow {
  roi: SmartphoneRoi;
  response: number | null;
}

interface Observation extends Point {
  independent: boolean;
  photos: number;
  rois: number;
}

/** Combine technical repeats within one preparation. Unlabeled ROIs are grouped by frame. */
function measurements(rows: { roi: SmartphoneRoi; response: number }[], x: number): Observation[] {
  const groups = new Map<string, {
    rois: number;
    independent: boolean;
    frameResponses: Map<string, { sum: number; count: number }>;
  }>();
  for (const { roi, response } of rows) {
    const replicate = roi.replicate.trim();
    const key = replicate ? `replicate:${replicate}` : `photo:${roi.photoId}`;
    const group = groups.get(key) ?? {
      rois: 0, independent: Boolean(replicate), frameResponses: new Map(),
    };
    const frame = group.frameResponses.get(roi.photoId) ?? { sum: 0, count: 0 };
    group.frameResponses.set(roi.photoId, { sum: frame.sum + response, count: frame.count + 1 });
    group.rois++;
    groups.set(key, group);
  }
  return Array.from(groups.values(), (group) => ({
    x,
    y: Array.from(group.frameResponses.values())
      .reduce((sum, frame) => sum + frame.sum / frame.count, 0) / group.frameResponses.size,
    independent: group.independent,
    photos: group.frameResponses.size,
    rois: group.rois,
  }));
}

export function fitSmartphoneCalibration(
  rows: SmartphoneCalibrationRow[],
  settings: SmartphoneFitSettings,
) {
  const min = numeric(settings.min);
  const max = numeric(settings.max);
  if ((settings.min.trim() && (min === null || min < 0)) ||
      (settings.max.trim() && (max === null || max < 0)))
    throw new Error('拟合范围需要非负浓度');
  if (min !== null && max !== null && min > max)
    throw new Error('拟合上限应不小于下限');

  const levels = new Map<number, { roi: SmartphoneRoi; response: number }[]>();
  let incomplete = 0;
  for (const { roi, response } of rows) {
    if (roi.role !== 'standard') continue;
    const x = numeric(roi.concentration);
    if (x === null || x < 0 || response === null || !Number.isFinite(response)) {
      incomplete++;
      continue;
    }
    if ((min !== null && x < min) || (max !== null && x > max)) continue;
    const level = levels.get(x) ?? [];
    level.push({ roi, response });
    levels.set(x, level);
  }
  const used: Observation[] = [];
  const summary: { x: number; y: number; sd: number; n: number }[] = [];
  for (const [x, level] of [...levels].sort(([left], [right]) => left - right)) {
    const observations = measurements(level, x);
    used.push(...observations);
    const independent = observations.filter((entry) => entry.independent).map((entry) => entry.y);
    if (independent.length > 1) {
      summary.push({
        x,
        y: independent.reduce((sum, y) => sum + y, 0) / independent.length,
        sd: sampleSD(independent),
        n: independent.length,
      });
    }
  }
  const result = linearCalibrationChart(used, settings.style);
  if (summary.length) {
    result.data.series.splice(1, 0, {
      name: '平行均值 ± SD',
      kind: 'scatter',
      pointShape: 'diamond',
      color: '#555d86',
      points: summary.map(({ x, y, sd, n }) => ({
        x,
        y,
        error: sd,
        tooltip: `n = ${n}，SD = ${fmt(sd, 6)}`,
      })),
    });
  }
  return { ...result, used, summary, incomplete };
}

/** Repeat input consists of independently measured blank responses on the fitted y scale. */
export function smartphoneDetectionLimits(
  settings: SmartphoneFitSettings,
  slope: number,
  responseProtocol: string,
) {
  if (!settings.blankRepeats.trim()) throw new Error('请录入至少 3 次独立空白测量的响应值');
  if (settings.blankProtocol !== responseProtocol)
    throw new Error('响应或校正设置已变更，请更新或确认空白重复值');
  const values = parseNumbers(settings.blankRepeats);
  if (values.length < 3) throw new Error('请录入至少 3 次独立空白测量的响应值');
  const sigma = sampleSD(values);
  const { lod, loq } = detectionLimits(sigma, slope, settings.lodFactor);
  if (!Number.isFinite(lod) || !Number.isFinite(loq) || lod <= 0 || loq <= 0)
    throw new Error('计算结果超出数值范围，请检查响应值和浓度单位');
  return { lod, loq, sigma, n: values.length };
}
