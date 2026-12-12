import { expect, test } from '@playwright/test';

test('uses a local camera frame at its captured resolution and releases the camera', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', {
      value: async () => {
        const canvas = document.createElement('canvas');
        canvas.width = 128;
        canvas.height = 72;
        const context = canvas.getContext('2d')!;
        const paint = () => {
          context.fillStyle = '#0d804e';
          context.fillRect(0, 0, canvas.width, canvas.height);
        };
        paint();
        const stream = canvas.captureStream(20);
        const [track] = stream.getVideoTracks();
        Object.defineProperty(window, 'smartphoneCameraTrack', { value: track });
        setTimeout(paint, 100);
        return stream;
      },
    });
  });
  await page.goto('/#smartphone-detection');
  await page.getByRole('button', { name: '拍摄照片', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: '摄像头预览' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: '拍摄', exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByTestId('smartphone-original-image')).toHaveAttribute('width', '128');
  await expect(page.getByTestId('smartphone-original-image')).toHaveAttribute('height', '72');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          (window as Window & { smartphoneCameraTrack: MediaStreamTrack }).smartphoneCameraTrack
            .readyState,
      ),
    )
    .toBe('ended');
});

test.describe('mobile camera picker', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    userAgent:
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148',
    isMobile: true,
    hasTouch: true,
  });

  test('requests the rear camera and imports its original file', async ({ page }) => {
    await page.goto('/#smartphone-detection');
    const input = page.getByLabel('手机摄像头照片');
    await expect(input).toHaveAttribute('capture', 'environment');
    const buffer = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 18;
      canvas.height = 12;
      return canvas.toDataURL('image/png').split(',')[1];
    });
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: '拍摄照片', exact: true }).click(),
    ]);
    await chooser.setFiles({
      name: '手机拍摄-2026.12.12.png',
      mimeType: 'image/png',
      buffer: Buffer.from(buffer, 'base64'),
    });
    await expect(page.getByTestId('smartphone-original-image')).toHaveAttribute(
      'href',
      `data:image/png;base64,${buffer}`,
    );
    await expect(page.getByTestId('smartphone-original-image')).toHaveAttribute('width', '18');
    await expect(page.getByTestId('smartphone-original-image')).toHaveAttribute('height', '12');
  });
});
