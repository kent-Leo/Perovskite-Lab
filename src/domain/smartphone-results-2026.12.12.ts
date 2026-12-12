import { evaluateCalibrationInverse } from './calibration-inverse-2026.12.6';
import { numeric } from './math';
import {
  smartphoneRoiWarnings,
  type SmartphoneResponse,
  type SmartphoneRoiAnalysis,
} from './smartphone-analysis-2026.12.12';
import {
  SMARTPHONE_ROLES,
  smartphoneProtocol,
  type SmartphoneRoi,
  type SmartphoneSheet,
} from './smartphone-detection-2026.12.12';

export interface SmartphoneDetectionResult {
  roi: SmartphoneRoi;
  analysis?: SmartphoneRoiAnalysis;
  response: number | null;
  concentration: number | null;
  original: number | null;
  unit: string;
  roots: number[];
  status: string[];
}

export function smartphoneDetectionResult(
  sheet: SmartphoneSheet,
  roi: SmartphoneRoi,
  analysis: SmartphoneRoiAnalysis | undefined,
  response: SmartphoneResponse | undefined,
  measurementError?: string,
): SmartphoneDetectionResult {
  const status = analysis ? smartphoneRoiWarnings(analysis) : [];
  const result: SmartphoneDetectionResult = {
    roi, analysis, response: response?.value ?? null, concentration: null, original: null,
    unit: sheet.inverse.unit, roots: [], status,
  };
  if (measurementError) status.push(measurementError);
  else if (!analysis) status.push('正在读取像素');
  else if (roi.role === 'blank' || roi.role === 'background') status.push(SMARTPHONE_ROLES[roi.role]);
  else if (result.response === null) {
    status.push(response?.issue ?? '无法计算响应值');
  } else if (!sheet.inverse.generated) status.push('待生成方程');
  else if (sheet.equationProtocol !== smartphoneProtocol(sheet.response)) status.push('待确认方程适用性');
  else {
    try {
      const inverse = evaluateCalibrationInverse(
        sheet.inverse.generated, result.response, sheet.inverse.min, sheet.inverse.max, roi.root,
      );
      result.roots = inverse.selectable;
      result.concentration = inverse.selected;
      if (inverse.selected === null) status.push('请选择浓度解');
      else {
        if (inverse.extrapolated) status.push('超出有效范围（外推）');
        const dilution = numeric(roi.dilution);
        if (dilution === null || dilution <= 0) status.push('稀释倍数须为正数');
        else {
          const original = inverse.selected * dilution;
          if (Number.isFinite(original)) result.original = original;
          else status.push('原样品浓度超出数值范围');
        }
        if (status.length === 0) status.push('已反算');
      }
    } catch (error) {
      status.push((error as Error).message);
    }
  }
  return result;
}
