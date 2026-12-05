import { test, expect, type Locator } from '@playwright/test';

async function paste(cell: Locator, text: string) {
  await cell.evaluate((input, value) => {
    const data = new DataTransfer();
    data.setData('text/plain', value);
    input.dispatchEvent(new ClipboardEvent('paste', {
      clipboardData: data, bubbles: true, cancelable: true,
    }));
  }, text);
}
const raw = (page: import('@playwright/test').Page, row: number, column: number) =>
  page.getByLabel(`原始数据第 ${row} 行第 ${column} 列`, { exact: true });

test('末行输入和跨末行粘贴自动留出下一行，Enter 与 Tab 可继续录入', async ({ page }) => {
  await page.goto('/');
  const grid = page.getByRole('grid').first();
  const last = Number(await grid.getAttribute('aria-rowcount')) - 5;
  await raw(page, last, 1).fill('600');
  await expect(raw(page, last + 1, 1)).toBeVisible();
  await raw(page, last + 1, 1).click();
  await page.keyboard.press('Enter');
  await expect(raw(page, last + 2, 1)).toBeFocused();
  await raw(page, last + 2, 3).click();
  await page.keyboard.press('Tab');
  await expect(raw(page, last + 3, 1)).toBeFocused();
  await paste(raw(page, last + 3, 1), '610\t2\t3\n620\t4\t5\n630\t6\t7');
  await expect(raw(page, last + 5, 1)).toHaveValue('630');
  await expect(raw(page, last + 6, 1)).toBeVisible();
  await expect(raw(page, last, 1)).toHaveValue('600');
  await page.getByLabel('撤销工作表修改', { exact: true }).click();
  await expect(raw(page, last + 5, 1)).toHaveValue('');
  await expect(raw(page, last, 1)).toHaveValue('600');
});

test('指定数量批量增行增列，持久保存且每次可整体撤销', async ({ page }) => {
  await page.goto('/');
  await paste(raw(page, 1, 1), 'nm\tA\tB\n500\t10\t20\n510\t30\t40');
  const grid = page.getByRole('grid').first();
  const before = Number(await grid.getAttribute('aria-rowcount'));
  await page.getByLabel('批量添加数量', { exact: true }).fill('4');
  await page.getByRole('button', { name: '批量添加行', exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(before + 4));
  await page.getByLabel('撤销工作表修改', { exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(before));
  await page.getByLabel('重做工作表修改', { exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(before + 4));
  await page.getByLabel('批量添加数量', { exact: true }).fill('2');
  await page.getByRole('button', { name: '批量添加列', exact: true }).click();
  await expect(grid).toHaveAttribute('aria-colcount', '6');
  await expect(raw(page, 2, 2)).toHaveValue('10');
  await expect(raw(page, 3, 3)).toHaveValue('40');
  await page.getByLabel('撤销工作表修改', { exact: true }).click();
  await expect(grid).toHaveAttribute('aria-colcount', '4');
  await page.getByLabel('重做工作表修改', { exact: true }).click();
  await expect(grid).toHaveAttribute('aria-colcount', '6');
  await raw(page, 2, 2).fill('11');
  await expect(grid).toHaveAttribute('aria-rowcount', String(before + 4));
  await page.waitForTimeout(700);
  await page.reload();
  await expect(page.getByRole('grid').first()).toHaveAttribute('aria-colcount', '6');
  await expect(page.getByRole('grid').first()).toHaveAttribute('aria-rowcount', String(before + 4));
  await expect(raw(page, 2, 2)).toHaveValue('11');
  await expect(raw(page, 3, 3)).toHaveValue('40');
});

test('固定列校准表可扩行与批量加行，禁止改列且不生成虚假校准点', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: '校准与检出限', exact: true }).click();
  const grid = page.getByRole('grid').first();
  const last = Number(await grid.getAttribute('aria-rowcount')) - 4;
  await page.getByLabel(`校准浓度 ${last}`, { exact: true }).fill('100');
  await expect(page.getByLabel(`校准浓度 ${last + 1}`, { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '批量添加列', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '批量添加列', exact: true })).toHaveAttribute('title', /列固定/);
  await page.getByLabel('批量添加数量', { exact: true }).fill('3');
  await page.getByRole('button', { name: '批量添加行', exact: true }).click();
  await page.waitForTimeout(700);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('perovskite-lab-workspace-v1') || '{}'));
  expect(stored.calibration).toHaveLength(last + 4);
  expect(stored.calibration[last - 1].concentration).toBe('100');
});

test('批量数量须为整数并提示实际可加列数，不会截断输入', async ({ page }) => {
  await page.goto('/');
  const input = page.getByLabel('批量添加数量', { exact: true });
  for (const value of ['0', '2.5', '201', '']) {
    await input.fill(value);
    await expect(page.getByRole('button', { name: '批量添加行', exact: true })).toBeDisabled();
    await expect(page.getByText('请输入 1–200 的整数', { exact: true })).toBeVisible();
  }
  await input.fill('62');
  await expect(page.getByRole('button', { name: '批量添加列', exact: true })).toBeDisabled();
  await expect(page.getByRole('button', { name: '批量添加列', exact: true })).toHaveAttribute('title', '最多还能添加 61 列');
  await expect(page.getByRole('grid').first()).toHaveAttribute('aria-colcount', '4');
});

test('空白校准 Sheet 可直接录入，自动预留的空行不保存为校准点且不串到另一 Sheet', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: '校准与检出限', exact: true }).click();
  const first = page.getByRole('group', { name: '工作表标签', exact: true }).getByRole('button').first();
  const originalRows = await page.getByRole('grid').first().getAttribute('aria-rowcount');
  await page.getByRole('button', { name: '新建 sheet', exact: true }).click();
  await expect(page.getByLabel('校准浓度 1', { exact: true })).toHaveValue('');
  await page.getByLabel('校准浓度 1', { exact: true }).fill('1');
  await expect(page.getByLabel('校准浓度 2', { exact: true })).toHaveValue('');
  await page.getByLabel('校准浓度 2', { exact: true }).click();
  for (let i = 0; i < 7; i++) await page.keyboard.press('Enter');
  await expect(page.getByLabel('校准浓度 9', { exact: true })).toBeFocused();
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('perovskite-lab-workspace-v1') || '{}').calibration?.length)).toBe(1);
  await first.click();
  await expect(page.getByRole('grid').first()).toHaveAttribute('aria-rowcount', originalRows!);
});

test('自动扩行后批量添加 N 行使可见行数精确增加 N，撤销、重做及刷新保留数据与行数', async ({ page }) => {
  await page.goto('/');
  const grid = page.getByRole('grid').first();
  const last = Number(await grid.getAttribute('aria-rowcount')) - 5;
  await raw(page, last, 1).fill('600');
  await raw(page, last + 1, 1).click();
  for (let index = 0; index < 4; index++) await page.keyboard.press('Enter');
  const visibleBefore = Number(await grid.getAttribute('aria-rowcount'));
  await page.getByLabel('批量添加数量', { exact: true }).fill('3');
  await page.getByRole('button', { name: '批量添加行', exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(visibleBefore + 3));
  await expect(raw(page, last, 1)).toHaveValue('600');
  await page.getByLabel('撤销工作表修改', { exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(visibleBefore));
  await expect(raw(page, last, 1)).toHaveValue('600');
  await page.getByLabel('重做工作表修改', { exact: true }).click();
  await expect(grid).toHaveAttribute('aria-rowcount', String(visibleBefore + 3));
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('perovskite-lab-workspace-v1') || '{}').rawSheet?.grid?.length)).toBe(visibleBefore - 5 + 3);
  await page.reload();
  await expect(page.getByRole('grid').first()).toHaveAttribute('aria-rowcount', String(visibleBefore + 3));
  await expect(raw(page, last, 1)).toHaveValue('600');
});
