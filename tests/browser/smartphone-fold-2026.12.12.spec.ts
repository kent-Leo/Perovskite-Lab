import { expect, test, type Page } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

async function openPhoto(page: Page) {
  await page.goto('/#smartphone-detection');
  const src = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 24;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'rgb(60, 40, 20)';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL();
  });
  await page.getByLabel('选择照片文件').setInputFiles({
    name: '折叠测试-2026.12.12.png',
    mimeType: 'image/png',
    buffer: Buffer.from(src.split(',')[1], 'base64'),
  });
}

test('在手机上收起照片编辑后，从检测结果恢复画布和定位 ROI', async ({ page }) => {
  await openPhoto(page);
  const editor = page.getByRole('region', { name: '照片与 ROI', exact: true });
  const add = page.getByRole('button', { name: '新增样品', exact: true });
  await add.tap();
  await add.tap();
  const rows = page.getByTestId('smartphone-result-row');
  await expect(rows).toHaveCount(2);
  const firstName = '第一个选区';
  await rows.first().getByRole('textbox', { name: '样品名称 1', exact: true }).fill(firstName);
  await expect(editor.getByLabel('ROI 名称')).toHaveValue('样品');

  const stage = editor.getByTestId('smartphone-image-stage');
  const layer = stage.locator(':scope > g');
  const original = await layer.getAttribute('transform');
  await editor.getByRole('button', { name: '放大图像', exact: true }).tap();
  await expect(layer).not.toHaveAttribute('transform', original!);
  const zoomed = await layer.getAttribute('transform');
  const collapse = editor.getByRole('button', { name: '收起照片与 ROI', exact: true });
  await expect(collapse).toHaveAttribute('aria-expanded', 'true');
  await collapse.tap();
  await expect(editor.getByRole('button', { name: '展开照片与 ROI', exact: true })).toHaveAttribute('aria-expanded', 'false');
  await expect(stage).toBeHidden();
  await expect(editor.getByRole('button', { name: '上传照片', exact: true })).toBeVisible();

  await rows.first().getByRole('button', { name: '定位 ROI', exact: true }).tap();
  await expect(stage).toBeInViewport();
  await expect(editor.getByLabel('ROI 名称')).toHaveValue(firstName);
  await expect(layer).toHaveAttribute('transform', zoomed!);
});

test('收起图像质量控制时保留尚未保存的手填曝光参数', async ({ page }) => {
  await openPhoto(page);
  const quality = page.getByRole('region', { name: '图像质量控制', exact: true });
  await quality.getByRole('button', { name: '补填拍摄参数', exact: true }).tap();
  const iso = quality.getByLabel('手填 ISO', { exact: true });
  await iso.fill('200');
  await quality.getByRole('button', { name: '收起图像质量控制', exact: true }).tap();
  await expect(iso).toBeHidden();
  await quality.getByRole('button', { name: '展开图像质量控制', exact: true }).tap();
  await expect(iso).toHaveValue('200');
  await quality.getByRole('button', { name: '保存拍摄参数', exact: true }).tap();
  const savedIso = quality.getByTestId('smartphone-exposure-iso');
  await expect(savedIso).toContainText('200');
  await expect(savedIso).toContainText('手动填写');
});
