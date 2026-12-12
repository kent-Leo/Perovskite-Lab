import { expect, test, type Locator, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import Papa from 'papaparse';

type ManualExposure = { aperture?: string; time?: string; iso?: string };

async function photoBuffer(page: Page, mimeType: 'image/png' | 'image/jpeg') {
  const data = await page.evaluate((mime) => {
    const canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 24;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#146c4a';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL(mime);
  }, mimeType);
  return Buffer.from(data.split(',')[1], 'base64');
}

function jpegWithExifIso(jpeg: Buffer, iso: number) {
  const tiff = Buffer.alloc(44);
  tiff.write('II', 0);
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x8769, 10);
  tiff.writeUInt16LE(4, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt32LE(26, 18);
  tiff.writeUInt16LE(1, 26);
  tiff.writeUInt16LE(0x8827, 28);
  tiff.writeUInt16LE(3, 30);
  tiff.writeUInt32LE(1, 32);
  tiff.writeUInt16LE(iso, 36);

  const payload = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const segment = Buffer.from([0xff, 0xe1, 0, payload.length + 2]);
  return Buffer.concat([jpeg.subarray(0, 2), segment, payload, jpeg.subarray(2)]);
}

function exposureField(quality: Locator, field: 'iso' | 'aperture' | 'exposureTime') {
  return quality.getByTestId(`smartphone-exposure-${field}`);
}

async function fillExposure(quality: Locator, values: ManualExposure, existing = false) {
  await quality
    .getByRole('button', { name: existing ? '编辑手填参数' : '补填拍摄参数', exact: true })
    .click();
  if (values.aperture !== undefined)
    await quality.getByLabel('手填光圈', { exact: true }).fill(values.aperture);
  if (values.time !== undefined)
    await quality.getByLabel('手填快门时间（秒）', { exact: true }).fill(values.time);
  if (values.iso !== undefined)
    await quality.getByLabel('手填 ISO', { exact: true }).fill(values.iso);
  await quality.getByRole('button', { name: '保存拍摄参数', exact: true }).click();
}

test('keeps manual exposure per photo and compares restored values', async ({ page }) => {
  await page.goto('/#smartphone-detection');
  const mimeType = 'image/png';
  const buffer = await photoBuffer(page, mimeType);
  const captured = '拍摄-2026.12.12.png';
  const imported = '上传-2026.12.12.png';
  await page.getByLabel('手机摄像头照片').setInputFiles({ name: captured, mimeType, buffer });
  await page.getByRole('button', { name: captured }).waitFor();
  await page.getByLabel('选择照片文件').setInputFiles({ name: imported, mimeType, buffer });

  const photos = page.getByRole('group', { name: '已导入照片' });
  await expect(photos.getByRole('button')).toHaveCount(2);
  const quality = page.getByRole('region', { name: '图像质量控制' });
  await expect(quality).toContainText('无法核实');
  const parameters = { aperture: '2.8', time: '1/125', iso: '100' };

  await photos.getByRole('button', { name: captured }).click();
  await fillExposure(quality, parameters);
  await expect(exposureField(quality, 'iso')).toContainText('100');
  await expect(exposureField(quality, 'iso')).toContainText('手动填写');
  await expect(exposureField(quality, 'aperture')).toContainText('f/2.8');
  await expect(exposureField(quality, 'exposureTime')).toContainText('0.008 s');
  await quality.getByRole('button', { name: '编辑手填参数' }).click();
  await quality.getByLabel('手填 ISO', { exact: true }).fill('400');
  await quality.getByRole('button', { name: '取消', exact: true }).click();
  await expect(exposureField(quality, 'iso')).toContainText('100');
  await photos.getByRole('button', { name: imported }).click();
  await expect(exposureField(quality, 'iso')).toContainText('缺失');
  await expect(quality).toContainText('无法核实');

  await fillExposure(quality, parameters);
  await expect(quality).toContainText('ISO、快门时间和光圈一致');
  await fillExposure(quality, { iso: '200' }, true);
  await expect(quality).toContainText(/ISO[^。]*不一致/);

  // Wait for the existing browser draft persistence to include the saved second photo.
  await expect
    .poll(() =>
      page.evaluate(() =>
        Object.values(localStorage).some(
          (item) => item.includes('上传-2026.12.12.png') && item.includes('"iso":200'),
        ),
      ),
    )
    .toBe(true);
  await page.reload();
  await expect(photos.getByRole('button')).toHaveCount(2);
  await photos.getByRole('button', { name: imported }).click();
  await expect(exposureField(quality, 'iso')).toContainText('200');
  await expect(quality).toContainText(/ISO[^。]*不一致/);
  await photos.getByRole('button', { name: captured }).click();
  await expect(exposureField(quality, 'iso')).toContainText('100');
});

test.describe('phone-sized viewport', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('retains original JPEG and exports EXIF and manually entered metadata', async ({ page }) => {
    await page.goto('/#smartphone-detection');
    const mimeType = 'image/jpeg';
    const buffer = jpegWithExifIso(await photoBuffer(page, mimeType), 200);
    await page
      .getByLabel('选择照片文件')
      .setInputFiles({ name: '部分-EXIF-2026.12.12.jpg', mimeType, buffer });
    const image = page.getByTestId('smartphone-original-image');
    const original = `data:${mimeType};base64,${buffer.toString('base64')}`;
    await expect(image).toHaveAttribute('href', original);
    const quality = page.getByRole('region', { name: '图像质量控制' });
    await expect(exposureField(quality, 'iso')).toContainText('200');
    await expect(exposureField(quality, 'iso')).toContainText('EXIF');

    await quality.getByRole('button', { name: '补填拍摄参数', exact: true }).click();
    await expect(quality.getByLabel('手填 ISO', { exact: true })).toHaveCount(0);
    await quality.getByLabel('手填光圈', { exact: true }).fill('1.8');
    await quality.getByLabel('手填快门时间（秒）', { exact: true }).fill('0.02');
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
    await quality.getByRole('button', { name: '保存拍摄参数', exact: true }).click();
    await expect(exposureField(quality, 'iso')).toContainText('200');
    await expect(exposureField(quality, 'iso')).toContainText('EXIF');
    await expect(exposureField(quality, 'aperture')).toContainText('手动填写');
    await expect(exposureField(quality, 'exposureTime')).toContainText('手动填写');
    await expect(image).toHaveAttribute('href', original);
    await page.getByRole('button', { name: '矩形 ROI', exact: true }).click();
    await page.getByRole('button', { name: '从中心添加', exact: true }).click();
    await expect(page.getByTestId('smartphone-result-row')).toHaveCount(1);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: '导出 CSV', exact: true }).click(),
    ]);
    const csv = await readFile(await download.path(), 'utf8');
    const { data } = Papa.parse<Record<string, string>>(csv, {
      header: true,
      skipEmptyLines: true,
    });
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      ISO: '200',
      'ISO 来源': 'EXIF',
      '曝光时间 (s)': '0.02',
      曝光时间来源: '手动填写',
      光圈: '1.8',
      光圈来源: '手动填写',
    });
  });
});
