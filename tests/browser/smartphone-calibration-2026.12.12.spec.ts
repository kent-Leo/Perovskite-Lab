import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import * as XLSX from 'xlsx';
import { versionTag } from './version-tag-2026.11.5';

test('fits image standards, exports the scientific figures, and adopts the generated equation', async ({ page }) => {
  await page.goto('/#smartphone-detection');
  const greens = [10, 12, 20, 22];
  const encoded = await page.evaluate((values) => values.map((green) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 32;
    const context = canvas.getContext('2d')!;
    context.fillStyle = `rgb(45, ${green}, 90)`;
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL().split(',')[1];
  }), greens);
  const images = encoded.map((data, index) => ({
    name: `标准样品-${index + 1}-2026.12.12.png`,
    mimeType: 'image/png',
    buffer: Buffer.from(data, 'base64'),
  }));
  await page.getByLabel('选择照片文件', { exact: true }).setInputFiles(images);
  for (const image of images) {
    await page.getByRole('button', { name: image.name, exact: true }).click();
    await page.getByRole('button', { name: '矩形 ROI', exact: true }).click();
    await page.getByRole('button', { name: '从中心添加', exact: true }).click();
    await page.getByLabel('ROI 类型', { exact: true }).selectOption('standard');
  }

  const calibration = page.getByRole('region', { name: '手机检测标准曲线拟合', exact: true });
  await calibration.getByRole('button', { name: '建立标准曲线', exact: true }).click();
  for (const [index, green] of greens.entries()) {
    const concentration = green < 20 ? '1' : '2';
    await calibration.getByLabel(`标准样品浓度 ${index + 1}`, { exact: true }).fill(concentration);
    await calibration.getByLabel(`独立平行编号 ${index + 1}`, { exact: true }).fill(`实验-${index + 1}`);
  }
  await calibration.getByLabel('校准浓度单位', { exact: true }).selectOption('nmol/L');
  await expect(calibration.getByLabel('标准样品浓度 1', { exact: true })).toHaveValue('1');
  await expect(calibration.getByTestId('smartphone-calibration-chart').locator('[data-error-bar]')).toHaveCount(2);
  await expect(calibration).toContainText('y = 10x + 1');
  await calibration.getByLabel('独立空白重复响应', { exact: true }).fill('3, 4, 5');
  await expect(calibration.getByTestId('smartphone-limits')).toContainText('0.33');
  await calibration.getByRole('button', { name: '使用当前线性拟合', exact: true }).click();
  const inverse = page.getByRole('region', { name: '标准曲线反算浓度', exact: true });
  await expect(inverse.getByTestId('inverse-equation')).toContainText('y = 10x + 1');
  await expect(inverse.getByLabel('反算有效浓度上限', { exact: true })).toHaveValue('2');
  await expect(inverse.getByLabel('方程浓度单位', { exact: true })).toHaveValue('nmol/L');

  await page.getByLabel('RGB 通道', { exact: true }).selectOption('R');
  await expect(calibration).toContainText('请更新或确认空白重复值');
  await expect(calibration.getByTestId('smartphone-limits')).toHaveCount(0);
  await page.getByLabel('RGB 通道', { exact: true }).selectOption('G');
  await expect(calibration.getByTestId('smartphone-limits')).toContainText('0.33');

  const download = async (label: string) => {
    const [file] = await Promise.all([
      page.waitForEvent('download'),
      calibration.getByRole('button', { name: label, exact: true }).click(),
    ]);
    expect(file.suggestedFilename()).toMatch(new RegExp(`-${versionTag}-\\d{4}\\.\\d{1,2}\\.\\d{1,2}\\.`));
    return readFile((await file.path())!);
  };
  const svg = (await download('SVG')).toString();
  expect(svg.match(/data-error-bar="true"/g)).toHaveLength(2);
  const png = await download('PNG');
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  const pdf = await PDFDocument.load(await download('PDF'));
  expect(pdf.getPageCount()).toBe(1);
  const xlsx = XLSX.read(await download('导出拟合结果 Excel'), { type: 'buffer' });
  const table = XLSX.utils.sheet_to_json<{ 响应: number; 斜率: number; 同浓度平行SD: number }>(xlsx.Sheets.Data);
  expect(table.map((row) => row.响应)).toEqual(greens);
  expect(table[0].斜率).toBe(10);
  expect(table[0].同浓度平行SD).toBeCloseTo(Math.sqrt(2));

  await page.setViewportSize({ width: 390, height: 844 });
  await calibration.getByRole('button', { name: '样式', exact: true }).click();
  await calibration.getByLabel('图表标题', { exact: true }).fill('手机校准曲线 A');
  await expect(calibration.getByTestId('chart-title')).toHaveText('手机校准曲线 A');
  await page.setViewportSize({ width: 320, height: 700 });
  const checkLayout = async () => {
    expect(await calibration.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(1);
  };
  await checkLayout();
  await calibration.getByRole('button', { name: '收起拟合', exact: true }).click();
  await checkLayout();
  await calibration.getByRole('button', { name: '建立标准曲线', exact: true }).click();
  await expect(calibration.getByTestId('chart-title')).toHaveText('手机校准曲线 A');
  await expect.poll(() => page.evaluate(() => {
    const draft = JSON.parse(localStorage.getItem('perovskite-lab-workspace-v1') ?? '{}');
    const book = draft.workbooks?.['smartphone-detection'];
    return {
      unit: draft.smartphone?.fit?.unit,
      repeats: draft.smartphone?.fit?.blankRepeats,
      open: draft.smartphone?.fit?.open,
      title: book?.tabs.find((tab: { id: string }) => tab.id === book.activeId)?.chartTitle,
    };
  })).toEqual({ unit: 'nmol/L', repeats: '3, 4, 5', open: true, title: '手机校准曲线 A' });
  await page.reload();
  await expect(calibration.getByTestId('chart-title')).toHaveText('手机校准曲线 A');
  await expect(calibration.getByTestId('smartphone-limits')).toContainText('0.33');
  await expect(inverse.getByLabel('方程浓度单位', { exact: true })).toHaveValue('nmol/L');
});

test('opens a standard curve from extracted RGB sums and applies it to unknown samples on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/#smartphone-detection');
  const colors = ['10,20,30', '40,50,70', '25,35,50'];
  const images = await page.evaluate((colors) => colors.map((color) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 24;
    const context = canvas.getContext('2d')!;
    context.fillStyle = `rgb(${color})`;
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL().split(',')[1];
  }), colors);
  const uploads = images.map((data, index) => ({
    name: `RGB 样品-${index + 1}-2026.12.12.png`,
    mimeType: 'image/png',
    buffer: Buffer.from(data, 'base64'),
  }));
  await page.getByLabel('选择照片文件', { exact: true }).setInputFiles(uploads);
  const results = page.getByRole('region', { name: '检测结果', exact: true });
  for (const upload of uploads) {
    await page.getByRole('button', { name: upload.name, exact: true }).click();
    await results.getByRole('button', { name: '新增样品', exact: true }).click();
  }

  const channel = page.getByLabel('RGB 通道', { exact: true });
  await expect(channel.locator('option')).toHaveText(['R', 'G', 'B', 'R + G', 'R + B', 'G + B', 'R + G + B']);
  await channel.selectOption('R+G+B');
  await expect(results.getByTestId('smartphone-response')).toHaveText(['60', '160', '110']);
  await results.getByLabel('样品 1 的 ROI 类型', { exact: true }).selectOption('standard');
  await results.getByLabel('样品 2 的 ROI 类型', { exact: true }).selectOption('standard');

  const selected = results.getByLabel('选择样品 1', { exact: true });
  await selected.check();
  await results.getByRole('button', { name: '收起检测结果', exact: true }).click();
  await expect(selected).not.toBeVisible();
  const calibration = page.getByRole('region', { name: '手机检测标准曲线拟合', exact: true });
  await expect(calibration.getByLabel('标准样品浓度 1', { exact: true })).not.toBeVisible();
  await results.getByRole('button', { name: '拟合标准曲线', exact: true }).click();
  await expect(calibration).toBeFocused();
  await expect(calibration.getByRole('heading', { name: '标准曲线拟合', exact: true })).toBeInViewport();
  await calibration.getByLabel('标准样品浓度 1', { exact: true }).fill('1');
  await calibration.getByLabel('标准样品浓度 2', { exact: true }).fill('3');
  await expect(calibration).toContainText('y = 50x + 10');
  await calibration.getByLabel('独立空白重复响应', { exact: true }).fill('2, 3, 4');
  await expect(calibration.getByTestId('smartphone-limits')).toContainText('0.066');
  await calibration.getByRole('button', { name: '使用当前线性拟合', exact: true }).click();
  await results.getByRole('button', { name: '展开检测结果', exact: true }).click();
  await expect(selected).toBeChecked();
  const unknown = results.getByTestId('smartphone-result-row').nth(2);
  await expect(unknown.getByTestId('smartphone-concentration')).toHaveText('2');

  const inverse = page.getByRole('region', { name: '标准曲线反算浓度', exact: true });
  await inverse.getByRole('button', { name: '收起标准曲线反算浓度', exact: true }).click();
  await expect(inverse.getByTestId('inverse-equation')).not.toBeVisible();
  await expect(unknown.getByTestId('smartphone-concentration')).toHaveText('2');
  await inverse.getByRole('button', { name: '展开标准曲线反算浓度', exact: true }).click();
  await expect(inverse.getByTestId('inverse-equation')).toHaveText('y = 50x + 10');

  await channel.selectOption('R+B');
  await expect(unknown.getByTestId('smartphone-response')).toHaveText('75');
  await expect(unknown.getByTestId('smartphone-concentration')).toHaveText('—');
  await expect(calibration).toContainText('请更新或确认空白重复值');
  await channel.selectOption('R+G+B');
  await expect(unknown.getByTestId('smartphone-concentration')).toHaveText('2');
  await expect(calibration.getByTestId('smartphone-limits')).toContainText('0.066');
  await expect.poll(() => page.evaluate(() => JSON.parse(
    localStorage.getItem('perovskite-lab-workspace-v1') ?? '{}',
  ).smartphone?.response?.channel)).toBe('R+G+B');
  await page.reload();
  await expect(channel).toHaveValue('R+G+B');
  await expect(unknown.getByTestId('smartphone-concentration')).toHaveText('2');
});
