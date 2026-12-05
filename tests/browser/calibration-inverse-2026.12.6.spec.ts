import { test, expect, type Locator, type Page } from '@playwright/test';

async function calculator(page: Page) {
  await page.goto('/#calibration');
  return page.getByRole('region', { name: '标准曲线反算浓度', exact: true });
}

async function generate(panel: Locator, kind: string, a: string, b: string, c?: string) {
  await panel.getByLabel('反算方程类型', { exact: true }).selectOption(kind);
  await panel.getByLabel('方程参数 a', { exact: true }).fill(a);
  await panel.getByLabel('方程参数 b', { exact: true }).fill(b);
  if (c !== undefined) await panel.getByLabel('方程参数 c', { exact: true }).fill(c);
  await panel.getByRole('button', { name: '生成方程', exact: true }).click();
}

test('六类参数方程展示公式并反算，二次多解需指定浓度分支', async ({ page }) => {
  const panel = await calculator(page);
  const cases = [
    { kind: 'linear', a: '2', b: '1', y: '9', result: 4 },
    { kind: 'exponential', a: '3', b: '2', c: '5', y: String(3 * Math.exp(2) + 5), result: 1 },
    { kind: 'logarithmic', a: '2', b: '1', y: '3', result: Math.E },
    { kind: 'log10', a: '2', b: '1', y: '5', result: 100 },
    { kind: 'power', a: '3', b: '2', c: '1', y: '49', result: 4 },
  ];
  for (const entry of cases) {
    await generate(panel, entry.kind, entry.a, entry.b, entry.c);
    await expect(panel.getByTestId('inverse-equation')).toContainText('y =');
    await expect(panel.getByTestId('inverse-formula')).toContainText('x =');
    await panel.getByLabel('待测响应值 y', { exact: true }).fill(entry.y);
    const result = panel.getByTestId('inverse-result').locator('strong');
    await expect.poll(async () => Number((await result.innerText()).replace('µmol/L', '').trim())).toBeCloseTo(entry.result, 7);
    if (entry.kind === 'exponential' || entry.kind === 'power')
      await expect(panel.getByTestId('inverse-equation').locator('sup')).toHaveCount(1);
  }
  await generate(panel, 'quadratic', '1', '-4', '3');
  await panel.getByLabel('待测响应值 y', { exact: true }).fill('0');
  await expect(panel.getByTestId('inverse-result')).toContainText('—');
  await panel.getByLabel('选择浓度解', { exact: true }).selectOption('3');
  await expect(panel.getByTestId('inverse-result').locator('strong')).toContainText('3');
  await panel.getByLabel('反算有效浓度上限', { exact: true }).fill('2');
  await expect(panel.getByLabel('选择浓度解', { exact: true })).toHaveCount(0);
  await expect(panel.getByTestId('inverse-result').locator('strong')).toContainText('1');
  await expect(panel).toContainText('已按有效浓度范围筛选方程解');
});

test('修改参数使旧结果失效，非法参数和域错误不会返回误导浓度', async ({ page }) => {
  const panel = await calculator(page);
  await generate(panel, 'linear', '2', '1');
  await panel.getByLabel('待测响应值 y', { exact: true }).fill('9');
  await expect(panel.getByTestId('inverse-result')).toContainText('4');
  await panel.getByLabel('方程参数 a', { exact: true }).fill('0');
  await expect(panel.getByTestId('inverse-equation')).toHaveCount(0);
  await expect(panel.getByTestId('inverse-result')).toContainText('—');
  await panel.getByRole('button', { name: '生成方程', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('不能为 0');
  await generate(panel, 'exponential', '2', '1', '5');
  await panel.getByLabel('待测响应值 y', { exact: true }).fill('3');
  await expect(panel.getByRole('alert')).toContainText('> 0');
  await expect(panel.getByTestId('inverse-result')).toContainText('—');
});

test('方程按 sheet 保存，独立单位不随校准表单位变更且重载后恢复', async ({ page }) => {
  const panel = await calculator(page);
  await generate(panel, 'linear', '2', '1');
  await panel.getByLabel('方程浓度单位', { exact: true }).selectOption('nmol/L');
  await panel.getByLabel('待测响应值 y', { exact: true }).fill('9');
  await page.getByLabel('浓度单位', { exact: true }).selectOption('mol/L');
  await expect(panel.getByTestId('inverse-result')).toContainText('4nmol/L');
  await page.getByLabel('新建 sheet', { exact: true }).click();
  await expect(panel.getByLabel('方程参数 a', { exact: true })).toHaveValue('');
  await expect(panel.getByTestId('inverse-equation')).toHaveCount(0);
  await page.getByRole('button', { name: '绘图 sheet 校准数据', exact: true }).click();
  await expect(panel.getByLabel('方程参数 a', { exact: true })).toHaveValue('2');
  await expect(panel.getByTestId('inverse-result')).toContainText('4nmol/L');
  await expect.poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('perovskite-lab-workspace-v1') || '{}').calInverse?.signal)).toBe('9');
  await page.reload();
  await expect(panel.getByLabel('方程浓度单位', { exact: true })).toHaveValue('nmol/L');
  await expect(panel.getByTestId('inverse-result')).toContainText('4nmol/L');
});

test('批量增加空行保留有效拟合，采用拟合后的 y 尺度不随页面响应切换', async ({ page }) => {
  const panel = await calculator(page);
  const line = page.getByTestId('calibration-chart').locator('polyline');
  await expect(line).toHaveCount(1);
  const before = await line.getAttribute('points');
  const sheet = page.getByLabel('校准与检出限 校准数据 工作表', { exact: true });
  await sheet.getByLabel('批量添加数量', { exact: true }).fill('5');
  await sheet.getByRole('button', { name: '批量添加行', exact: true }).click();
  await expect(line).toHaveAttribute('points', before!);
  await panel.getByRole('button', { name: '使用当前线性拟合', exact: true }).click();
  await panel.getByLabel('待测响应值 y', { exact: true }).fill('0.35');
  const result = await panel.getByTestId('inverse-result').locator('strong').textContent();
  await expect(panel).toContainText('方程响应：(F₀−F)/F₀');
  await page.getByLabel('响应方式', { exact: true }).selectOption('F');
  await expect(panel).toContainText('方程响应：(F₀−F)/F₀');
  await expect(panel.getByTestId('inverse-result').locator('strong')).toHaveText(result!);
  await panel.getByLabel('方程参数 a', { exact: true }).fill('2');
  await expect(panel).toContainText('方程响应：响应值 y');
  for (let row = 1; row <= 6; row++)
    await page.getByLabel(`校准强度 ${row}`, { exact: true }).fill('100');
  await panel.getByRole('button', { name: '使用当前线性拟合', exact: true }).click();
  await expect(panel.getByRole('alert')).toContainText('不能为 0');
  await expect(panel.getByTestId('inverse-equation')).toHaveCount(0);
});

test('有效范围外标注外推且小屏幕不发生横向溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const panel = await calculator(page);
  await generate(panel, 'linear', '2', '1');
  await panel.getByLabel('反算有效浓度下限', { exact: true }).fill('0');
  await panel.getByLabel('反算有效浓度上限', { exact: true }).fill('2');
  await panel.getByLabel('待测响应值 y', { exact: true }).fill('9');
  await expect(panel.getByTestId('inverse-result')).toContainText('外推');
  const overflows = await panel.evaluate((element) => element.scrollWidth > element.clientWidth + 1);
  expect(overflows).toBe(false);
});
