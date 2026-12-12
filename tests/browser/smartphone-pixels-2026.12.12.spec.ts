import { expect, test, type Locator, type Page } from '@playwright/test';

type Point = { x: number; y: number };

async function swatchPhoto(page: Page, mimeType = 'image/png'): Promise<string> {
  return page.evaluate((mime) => {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 64;
    const context = canvas.getContext('2d')!;
    ['rgb(10,10,10)', 'rgb(20,100,10)', 'rgb(50,40,20)', 'rgb(255,255,255)'].forEach((color, index) => {
      context.fillStyle = color;
      context.fillRect(index * 32, 0, 32, 64);
    });
    return canvas.toDataURL(mime, 1);
  }, mimeType);
}

function fileFromDataUri(src: string, name: string) {
  const buffer = Buffer.from(src.slice(src.indexOf(',') + 1), 'base64');
  return { name, mimeType: src.slice(5, src.indexOf(';')), buffer };
}

async function screenPoint(image: Locator, point: Point): Promise<Point> {
  return image.evaluate((element, value) => {
    const at = new DOMPoint(value.x, value.y).matrixTransform((element as unknown as SVGImageElement).getScreenCTM()!);
    return { x: at.x, y: at.y };
  }, point);
}

async function mouseDraw(page: Page, shape: '矩形 ROI' | '圆形 ROI', start: Point, end: Point) {
  await page.getByRole('button', { name: shape, exact: true }).click();
  await page.getByTestId('smartphone-image-stage').scrollIntoViewIfNeeded();
  const image = page.getByTestId('smartphone-original-image');
  const first = await screenPoint(image, start);
  const last = await screenPoint(image, end);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.mouse.move(last.x, last.y, { steps: 5 });
  await page.mouse.up();
}

async function nameAndRole(page: Page, name: string, role: string) {
  await page.getByLabel('ROI 名称').fill(name);
  await page.getByLabel('ROI 类型', { exact: true }).selectOption(role);
}

test('imports original files and samples original pixels after display transforms and geometry edits', async ({ page }) => {
  await page.goto('/#smartphone-detection');
  const src = await swatchPhoto(page);
  const jpeg = await swatchPhoto(page, 'image/jpeg');
  const webp = await swatchPhoto(page, 'image/webp');
  await page.getByLabel('选择照片文件').setInputFiles([
    fileFromDataUri(src, 'Swatches.png'), fileFromDataUri(jpeg, 'Other.jpeg'), fileFromDataUri(webp, 'Third.webp'),
  ]);
  const photos = page.getByRole('group', { name: '已导入照片' });
  await expect(photos.getByRole('button')).toHaveCount(3);
  const dataTransfer = await page.evaluateHandle((original) => {
    const part = original.slice(original.indexOf(',') + 1);
    const data = Uint8Array.from(atob(part), (character) => character.charCodeAt(0));
    const transfer = new DataTransfer();
    transfer.items.add(new File([data], 'Dragged.png', { type: 'image/png' }));
    return transfer;
  }, src);
  await page.locator('.smartphone-import').dispatchEvent('drop', { dataTransfer });
  await dataTransfer.dispose();
  await expect(photos.getByRole('button')).toHaveCount(4);
  const image = page.getByTestId('smartphone-original-image');
  for (const [name, original] of [['Other.jpeg', jpeg], ['Third.webp', webp], ['Dragged.png', src], ['Swatches.png', src]]) {
    await photos.getByRole('button', { name }).click();
    await expect(image).toHaveAttribute('href', original);
  }

  await mouseDraw(page, '矩形 ROI', { x: 4, y: 4 }, { x: 20, y: 20 });
  await nameAndRole(page, '背景区域', 'background');
  await mouseDraw(page, '圆形 ROI', { x: 36, y: 4 }, { x: 52, y: 20 });
  await nameAndRole(page, '空白区域', 'blank');
  await expect(page.getByLabel('直径 (px)')).toHaveValue('16');
  await mouseDraw(page, '矩形 ROI', { x: 68, y: 4 }, { x: 84, y: 20 });
  await nameAndRole(page, '待测区域', 'unknown');
  await expect(page.getByRole('group', { name: '照片内 ROI' }).getByRole('button')).toHaveCount(3);

  const row = page.getByTestId('smartphone-result-row').and(page.locator('[data-sample="待测区域"]'));
  await expect(row).toBeVisible();
  await expect(row.getByTestId('smartphone-R')).toHaveText('50');
  await expect(row.getByTestId('smartphone-G')).toHaveText('40');
  await expect(row.getByTestId('smartphone-B')).toHaveText('20');

  await page.getByLabel('响应公式').selectOption('I/I0');
  await page.getByLabel(/扣除.*背景|扣背景/).check();
  const response = row.getByTestId('smartphone-response');
  await expect(response).toContainText(/0\.3333/);

  await page.getByRole('button', { name: '放大图像' }).click();
  await expect(response).toContainText(/0\.3333/);
  await page.getByRole('button', { name: '顺时针旋转图像' }).click();
  await expect(image).toHaveAttribute('href', src);
  const xCoordinate = page.getByLabel('横坐标 X (px)');
  await expect(xCoordinate).toHaveValue('68');
  await expect(response).toContainText(/0\.3333/);

  await xCoordinate.fill('100');
  await xCoordinate.press('Enter');
  await expect(response).toContainText(/2\.722/);
  await expect(row.getByRole('cell', { name: '255', exact: true })).toHaveCount(3);
  await expect(row.getByTestId('smartphone-status')).toContainText('检查过曝');
});

test.describe('phone-sized touch viewport', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 });

  test('draws, moves and resizes a circular ROI with touch events without widening the page', async ({ page, context }) => {
    await page.goto('/#smartphone-detection');
    const src = await swatchPhoto(page);
    await page.getByLabel('选择照片文件').setInputFiles(fileFromDataUri(src, 'Phone.png'));
    await page.getByRole('button', { name: '圆形 ROI', exact: true }).tap();
    const stage = page.getByTestId('smartphone-image-stage');
    await stage.scrollIntoViewIfNeeded();
    const image = page.getByTestId('smartphone-original-image');
    await expect(image).toBeVisible();
    const cdp = await context.newCDPSession(page);
    async function touchDrag(from: Point, to: Point) {
      await stage.scrollIntoViewIfNeeded();
      const start = await screenPoint(image, from);
      const end = await screenPoint(image, to);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [start] });
      for (let i = 1; i <= 5; i += 1) {
        await cdp.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: start.x + ((end.x - start.x) * i) / 5, y: start.y + ((end.y - start.y) * i) / 5 }],
        });
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    }
    await touchDrag({ x: 36, y: 12 }, { x: 56, y: 32 });
    const xCoordinate = page.getByLabel('横坐标 X (px)');
    await expect(xCoordinate).toHaveValue('36');
    await expect(page.getByLabel('直径 (px)')).toHaveValue('20');
    await touchDrag({ x: 46, y: 22 }, { x: 78, y: 22 });
    await expect(xCoordinate).toHaveValue('68');
    await expect(page.getByLabel('直径 (px)')).toHaveValue('20');
    const resize = await stage.locator('[data-roi-resize]').evaluate((handle) => ({
      x: Number(handle.getAttribute('cx')), y: Number(handle.getAttribute('cy')),
    }));
    await touchDrag(resize, { x: resize.x + 6, y: resize.y + 6 });
    await expect(page.getByLabel('直径 (px)')).toHaveValue('26');
    await cdp.detach();
    const width = await page.evaluate(() => ({ viewport: innerWidth, document: document.documentElement.scrollWidth }));
    expect(width.viewport).toBe(390);
    expect(width.document).toBeLessThanOrEqual(391);
  });
});
