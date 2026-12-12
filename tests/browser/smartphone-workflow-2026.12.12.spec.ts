import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import * as XLSX from 'xlsx';
import { versionTag } from './version-tag-2026.11.5';

async function photo(page: Page, large = false) {
  const src = await page.evaluate((large) => {
    const canvas = document.createElement('canvas');
    canvas.width = large ? 950 : 48;
    canvas.height = large ? 800 : 48;
    const context = canvas.getContext('2d')!;
    if (large) {
      const data = context.createImageData(canvas.width, canvas.height);
      let state = 123;
      for (let i = 0; i < data.data.length; i += 4) {
        for (let j = 0; j < 3; j++) {
          state = (Math.imul(1664525, state) + 1013904223) >>> 0;
          data.data[i + j] = state >>> 24;
        }
        data.data[i + 3] = 255;
      }
      context.putImageData(data, 0, 0);
    }
    context.fillStyle = 'rgb(60, 40, 20)';
    context.fillRect(canvas.width / 4, canvas.height / 4, canvas.width / 2, canvas.height / 2);
    return canvas.toDataURL();
  }, large);
  return {
    src,
    upload: { name: '手机检测-2026.12.12.png', mimeType: 'image/png', buffer: Buffer.from(src.split(',')[1], 'base64') },
  };
}

const resultRows = (page: Page) => page.getByTestId('smartphone-result-row');
const result = (page: Page, index = 0) => resultRows(page).nth(index).getByTestId('smartphone-concentration');
const setParam = (page: Page, name: string, value: string) => page.getByLabel(`方程参数 ${name}`, { exact: true }).fill(value);

async function download(page: Page, name: string) {
  const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name, exact: true }).click()]);
  expect(file.suggestedFilename()).toMatch(new RegExp(`-${versionTag}-\\d{4}\\.\\d{1,2}\\.\\d{1,2}\\.`));
  return readFile((await file.path())!);
}

test('智能手机检测批量反算、修改提醒、批量编辑和检测表导出', async ({ page }) => {
  await page.goto('/');
  const navigation = page.locator('aside nav a');
  const navText = await navigation.allTextContents();
  expect(navText[navText.indexOf('校准与检出限') + 1]).toBe('智能手机检测');
  await page.getByRole('link', { name: '智能手机检测', exact: true }).click();
  await expect(page).toHaveURL(/#smartphone-detection$/);
  const input = await photo(page);
  await page.getByLabel('选择照片文件').setInputFiles(input.upload);
  await page.getByRole('button', { name: '新增样品', exact: true }).click();
  const add = page.getByRole('button', { name: '复制样品 1', exact: true });
  await add.click();
  await expect(resultRows(page)).toHaveCount(2);
  await expect(resultRows(page).first().getByTestId('smartphone-response')).toHaveText('40');
  expect(await page.getByLabel('样品编号 1').inputValue()).not.toBe(await page.getByLabel('样品编号 2').inputValue());
  await expect(page.getByRole('region', { name: '图像质量控制' })).toContainText('无法核实');

  await setParam(page, 'a', '2');
  await setParam(page, 'b', '0');
  await page.getByRole('button', { name: '生成方程', exact: true }).click();
  await expect(result(page)).toHaveText('20');
  await expect(result(page, 1)).toHaveText('20');
  await page.getByLabel('反算有效浓度上限', { exact: true }).fill('15');
  await expect(resultRows(page).first().getByTestId('smartphone-status')).toContainText('外推');
  await page.getByLabel('反算有效浓度上限', { exact: true }).clear();

  await page.getByLabel('选择全部样品', { exact: true }).check();
  await page.getByRole('button', { name: '批量编辑', exact: true }).click();
  await page.getByLabel('批量稀释倍数').fill('2.5');
  await page.getByRole('button', { name: '应用到所选样品' }).click();
  await expect(resultRows(page).first().getByTestId('smartphone-original-concentration')).toHaveText('50');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(resultRows(page).first().getByTestId('smartphone-original-concentration')).toHaveText('20');
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await expect(resultRows(page).first().getByTestId('smartphone-original-concentration')).toHaveText('50');

  await page.getByLabel('RGB 通道').selectOption('R');
  await expect(resultRows(page).first().getByTestId('smartphone-response')).toHaveText('60');
  await expect(result(page)).toHaveText('—');
  await expect(resultRows(page).first().getByTestId('smartphone-status')).toContainText('待确认方程适用性');
  await page.getByRole('button', { name: '确认方程仍适用' }).click();
  await expect(result(page)).toHaveText('30');

  const csv = (await download(page, '导出 CSV')).toString();
  expect(csv).toContain('样品编号,样品名称,ROI角色');
  expect(csv).toContain(',60,40,20,60,30,µmol/L,2.5,75,');
  const workbook = XLSX.read(await download(page, '导出 Excel'), { type: 'buffer' });
  expect(XLSX.utils.sheet_to_json(workbook.Sheets.Data)).toEqual([
    expect.objectContaining({ R: 60, G: 40, B: 20, '反算浓度 x': 30, 原样品浓度: 75 }),
    expect.objectContaining({ R: 60, G: 40, B: 20, '反算浓度 x': 30, 原样品浓度: 75 }),
  ]);

  await page.getByLabel('反算方程类型').selectOption('quadratic');
  await setParam(page, 'a', '1');
  await setParam(page, 'b', '-10');
  await setParam(page, 'c', '76');
  await page.getByRole('button', { name: '生成方程', exact: true }).click();
  await expect(resultRows(page).first().getByTestId('smartphone-status')).toHaveText('请选择浓度解');
  await page.getByLabel('选择样品 1 浓度解', { exact: true }).selectOption('high');
  await page.getByLabel('选择样品 2 浓度解', { exact: true }).selectOption('low');
  await expect(resultRows(page).first().getByTestId('smartphone-original-concentration')).toHaveText('20');
  await expect(resultRows(page).nth(1).getByTestId('smartphone-original-concentration')).toHaveText('5');

  await page.getByRole('button', { name: '删除所选', exact: true }).click();
  await expect(resultRows(page)).toHaveCount(0);
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await expect(resultRows(page)).toHaveCount(2);
});

test('智能手机检测大图自动恢复、Sheet 隔离和项目文件恢复', async ({ page }) => {
  await page.goto('/#smartphone-detection');
  const input = await photo(page, true);
  expect(input.src.length).toBeGreaterThan(1_500_000);
  await page.getByLabel('选择照片文件').setInputFiles(input.upload);
  await page.getByRole('button', { name: '新增样品', exact: true }).click();
  await expect(resultRows(page).first().getByTestId('smartphone-response')).toHaveText('40');
  await setParam(page, 'a', '2');
  await setParam(page, 'b', '0');
  await page.getByRole('button', { name: '生成方程', exact: true }).click();
  await expect(result(page)).toHaveText('20');

  await page.getByRole('button', { name: '新增 Sheet', exact: true }).click();
  await expect(page.getByRole('region', { name: '照片与 ROI', exact: true })).toHaveCount(1);
  await expect(resultRows(page)).toHaveCount(0);
  await expect(page.getByTestId('inverse-equation')).toHaveCount(0);
  const name = page.getByLabel('检测 Sheet 名称');
  await name.fill('独立检测');
  await name.press('Enter');
  await expect(page.getByRole('button', { name: '独立检测', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '手机检测数据', exact: true }).click();

  const projectBuffer = await download(page, '保存项目');
  const project = JSON.parse(projectBuffer.toString());
  const phone = project.workspace.smartphone;
  expect(phone.photos[0].src === input.src).toBe(true);
  expect(phone.measurements[phone.rois[0].id].analysis.channels.G.mean).toBe(40);
  expect(phone.inverse.generated).toMatchObject({ kind: 'linear', a: '2', b: '0' });

  await expect.poll(() => page.evaluate(async () => {
    const key = 'perovskite-lab-workspace-v1';
    if (localStorage.getItem(key) !== '@perovskite-lab-indexed-draft-v1') return null;
    return new Promise<string | null>((resolve, reject) => {
      const request = indexedDB.open('perovskite-lab-large-drafts');
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const get = db.transaction('workspaces').objectStore('workspaces').get(key);
        get.onsuccess = () => { db.close(); resolve(JSON.parse(get.result).smartphone?.inverse.generated?.a ?? null); };
        get.onerror = () => { db.close(); reject(get.error); };
      };
    });
  })).toBe('2');
  await page.reload();
  await expect(result(page)).toHaveText('20');
  await expect(page.getByRole('button', { name: '独立检测', exact: true })).toBeVisible();

  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: '新建空白工作区', exact: true }).click();
  await expect(resultRows(page)).toHaveCount(0);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByLabel('选择项目文件').setInputFiles({
    name: '手机项目-2026.12.12.plab', mimeType: 'application/json', buffer: projectBuffer,
  });
  await expect(result(page)).toHaveText('20');
  expect(await page.getByTestId('smartphone-original-image').getAttribute('href') === input.src).toBe(true);
});
