import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { _electron as electron, expect } from '@playwright/test';

/**
 * Packaged v1.3.0 workflows: growing worksheets, explicit batch structure,
 * parameter-only inverse calibration, and actual project-file persistence.
 * APP_PATH=".../Perovskite Lab.app/Contents/MacOS/Perovskite Lab" node tests/desktop/smoke-v1.3.0-2026.12.6.mjs
 */
const executablePath = process.env.APP_PATH;
if (!executablePath)
  throw new Error('请用 APP_PATH 指定已打包的 v1.3.0 应用可执行文件；用法见本文件顶部注释。');
await access(executablePath);
const temp = await mkdtemp(path.join(os.tmpdir(), 'plab-v1.3.0-smoke-2026.12.6-'));
const projectPath = path.join(temp, '反算与批量表格-2026.12.6.plab');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
let application;
const pageErrors = [];
const raw = (page, row, column) => page.getByLabel(`原始数据第 ${row} 行第 ${column} 列`, { exact: true });

async function launch(profile, project) {
  console.log(`  启动测试配置 ${profile}`);
  const app = await electron.launch({
    env,
    executablePath,
    timeout: 30000,
    args: [`--user-data-dir=${path.join(temp, profile)}`, ...(project ? [project] : [])],
  });
  application = app;
  const page = await app.firstWindow({ timeout: 30000 });
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.waitForSelector('#root > *', { timeout: 30000 });
  assert.equal(await app.evaluate(({ app: instance }) => instance.getVersion()), '1.3.0');
  assert.equal(await page.evaluate(() => location.origin), 'app://local');
  assert.equal(await page.evaluate(() => window.desktopProject?.isDesktop), true);
  console.log('  打包版本 1.3.0 · app://local · preload 正常');
  await app.evaluate(({ dialog }) => {
    globalThis.__v130SavePath = null;
    globalThis.__v130OpenPath = null;
    dialog.showSaveDialog = async () => ({
      canceled: !globalThis.__v130SavePath,
      filePath: globalThis.__v130SavePath ?? undefined,
    });
    dialog.showOpenDialog = async () => ({
      canceled: !globalThis.__v130OpenPath,
      filePaths: globalThis.__v130OpenPath ? [globalThis.__v130OpenPath] : [],
    });
    dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false });
  });
  return page;
}

async function command(type, target) {
  await application.evaluate(({ BrowserWindow }, payload) => {
    if (payload.type === 'save') globalThis.__v130SavePath = payload.target;
    if (payload.type === 'open') globalThis.__v130OpenPath = payload.target;
    BrowserWindow.getAllWindows()[0]?.webContents.send('project:command', { type: payload.type });
  }, { type, target });
}

async function closeApplication() {
  const instance = application;
  application = undefined;
  if (!instance) return;
  // Only the isolated test instance is terminated if its native close confirmation stalls.
  const timer = setTimeout(() => instance.process().kill('SIGKILL'), 5000);
  try { await instance.close(); }
  finally { clearTimeout(timer); }
}

async function generate(panel, kind, a, b, c) {
  await panel.getByLabel('反算方程类型', { exact: true }).selectOption(kind);
  await panel.getByLabel('方程参数 a', { exact: true }).fill(a);
  await panel.getByLabel('方程参数 b', { exact: true }).fill(b);
  if (c !== undefined) await panel.getByLabel('方程参数 c', { exact: true }).fill(c);
  await panel.getByRole('button', { name: '生成方程', exact: true }).click();
}

async function result(panel, expected) {
  await expect.poll(async () => {
    const text = await panel.getByTestId('inverse-result').locator('strong').textContent();
    return Number(text.replace(/(?:µmol|nmol)\/L/g, '').trim());
  }).toBeCloseTo(expected, 7);
}

try {
  const page = await launch('editing');
  const grid = page.getByRole('grid').first();
  const last = Number(await grid.getAttribute('aria-rowcount')) - 5;
  await raw(page, last, 1).fill('600');
  await expect(raw(page, last + 1, 1)).toHaveValue('');
  await raw(page, last + 1, 1).click();
  await page.keyboard.press('Enter');
  await expect(raw(page, last + 2, 1)).toBeFocused();
  const beforeRows = Number(await grid.getAttribute('aria-rowcount'));
  const beforeColumns = Number(await grid.getAttribute('aria-colcount'));
  await page.getByLabel('批量添加数量', { exact: true }).fill('3');
  await page.getByRole('button', { name: '批量添加行', exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(beforeRows + 3));
  await page.getByLabel('撤销工作表修改', { exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(beforeRows));
  await page.getByLabel('重做工作表修改', { exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(beforeRows + 3));
  await page.getByLabel('批量添加数量', { exact: true }).fill('2');
  await page.getByRole('button', { name: '批量添加列', exact: true }).click();
  await expect(grid).toHaveAttribute('aria-colcount', String(beforeColumns + 2));
  await raw(page, 1, 2).fill('保留空行');
  await expect(grid).toHaveAttribute('aria-rowcount', String(beforeRows + 3));
  await expect.poll(() => page.evaluate(() => {
    const stored = JSON.parse(localStorage.getItem('perovskite-lab-draft-v1:untitled') || '{}');
    return stored.rawSheet?.grid?.[0]?.[1];
  })).toBe('保留空行');
  await page.reload();
  await expect(grid).toHaveAttribute('aria-rowcount', String(beforeRows + 3));
  await expect(grid).toHaveAttribute('aria-colcount', String(beforeColumns + 2));
  await expect(raw(page, last, 1)).toHaveValue('600');
  console.log('✓ 打包桌面端自动扩行、Enter、批量增行增列、撤销重做与重载');

  await page.getByRole('link', { name: '校准与检出限', exact: true }).click();
  const panel = page.getByRole('region', { name: '标准曲线反算浓度', exact: true });
  await generate(panel, 'exponential', '1000', '-0.2', '50');
  await panel.getByLabel('方程浓度单位', { exact: true }).selectOption('nmol/L');
  await panel.getByLabel('待测响应值 y', { exact: true }).fill(String(1000 * Math.exp(-1) + 50));
  await panel.getByLabel('反算有效浓度下限', { exact: true }).fill('0');
  await panel.getByLabel('反算有效浓度上限', { exact: true }).fill('20');
  await result(panel, 5);
  await expect(panel.getByTestId('inverse-equation')).toHaveAttribute('aria-label', 'y = 1000 · e^(-0.2x) + 50');
  await expect(panel.getByTestId('inverse-equation').locator('sup')).toHaveCount(1);
  await page.getByLabel('新建 sheet', { exact: true }).click();
  await generate(panel, 'quadratic', '1', '-4', '3');
  await panel.getByLabel('待测响应值 y', { exact: true }).fill('0');
  await expect(panel.getByTestId('inverse-result')).toContainText('—');
  await panel.getByLabel('选择浓度解', { exact: true }).selectOption('3');
  await result(panel, 3);
  console.log('✓ 指数公式上标与浓度反算、二次方程显式分支选择');

  await command('save', projectPath);
  await expect.poll(async () => {
    try { return JSON.parse(await readFile(projectPath, 'utf8')).workspace?.calInverse?.selectedRoot; }
    catch { return null; }
  }).toBe('3');
  const saved = JSON.parse(await readFile(projectPath, 'utf8'));
  assert.equal(saved.format, 'perovskite-lab-project');
  assert.equal(saved.appVersion, '1.3.0');
  assert.equal(saved.workspace.rawSheet.grid.length, beforeRows + 3 - 5);
  assert.equal(saved.workspace.rawSheet.grid[0].length, beforeColumns + 2 - 1);
  assert.equal(saved.workspace.calInverse.generated.kind, 'quadratic');
  assert.equal(saved.workspace.workbooks.calibration.store.calibration.calInverse.generated.kind, 'exponential');
  assert.equal(saved.workspace.workbooks.calibration.store.calibration.calInverse.unit, 'nmol/L');
  await panel.getByLabel('方程参数 a', { exact: true }).fill('2');
  await expect(panel.getByTestId('inverse-equation')).toHaveCount(0);
  await command('open', projectPath);
  await expect(panel.getByLabel('方程参数 a', { exact: true })).toHaveValue('1');
  await expect(panel.getByLabel('选择浓度解', { exact: true })).toHaveValue('3');
  await result(panel, 3);
  await closeApplication();

  const reopened = await launch('reopened', projectPath);
  await reopened.getByRole('link', { name: '校准与检出限', exact: true }).click();
  const reopenedPanel = reopened.getByRole('region', { name: '标准曲线反算浓度', exact: true });
  await expect(reopenedPanel.getByLabel('反算方程类型', { exact: true })).toHaveValue('quadratic');
  await expect(reopenedPanel.getByLabel('选择浓度解', { exact: true })).toHaveValue('3');
  await result(reopenedPanel, 3);
  await reopened.getByRole('group', { name: '工作表标签', exact: true })
    .getByRole('button', { name: '校准数据', exact: true }).click();
  await expect(reopenedPanel.getByLabel('反算方程类型', { exact: true })).toHaveValue('exponential');
  await expect(reopenedPanel.getByLabel('方程浓度单位', { exact: true })).toHaveValue('nmol/L');
  await result(reopenedPanel, 5);
  await command('save', projectPath);
  await expect.poll(async () => JSON.parse(await readFile(projectPath, 'utf8')).workspace.calInverse.generated.kind)
    .toBe('exponential');
  await expect.poll(() => application.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getTitle().startsWith('*'),
  )).toBe(false);
  assert.deepEqual(pageErrors, []);
  console.log('✓ .plab 保存、重新打开与独立进程启动后恢复两张 Sheet 的方程/单位/分支');
  console.log('✓ v1.3.0 打包桌面端专项冒烟测试通过');
} finally {
  await closeApplication();
  await rm(temp, { recursive: true, force: true });
}
