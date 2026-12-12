import { describe, expect, it } from 'vitest';
import { readSmartphoneExif } from '../src/services/smartphone-image-2026.12.12';

const ascii = (value: string) => [...new TextEncoder().encode(value)];
const expected = { make: 'Maker', model: 'Test Phone', iso: 200, exposureTime: 1 / 60, aperture: 1.8 };

function tiff(little: boolean) {
  const bytes = new Uint8Array(144);
  const view = new DataView(bytes.buffer);
  bytes.set(ascii(little ? 'II' : 'MM'));
  const u16 = (location: number, value: number) => view.setUint16(location, value, little);
  const u32 = (location: number, value: number) => view.setUint32(location, value, little);
  function tag(location: number, id: number, kind: number, count: number, value: number) {
    u16(location, id);
    u16(location + 2, kind);
    u32(location + 4, count);
    if (kind === 3) u16(location + 8, value);
    else u32(location + 8, value);
  }
  u16(2, 42);
  u32(4, 8);
  u16(8, 3);
  tag(10, 0x010f, 2, 6, 96);
  tag(22, 0x0110, 2, 11, 104);
  tag(34, 0x8769, 4, 1, 50);
  u16(50, 3);
  tag(52, 0x8827, 3, 1, 200);
  tag(64, 0x829a, 5, 1, 120);
  tag(76, 0x829d, 5, 1, 128);
  bytes.set(ascii('Maker\0'), 96);
  bytes.set(ascii('Test Phone\0'), 104);
  u32(120, 1);
  u32(124, 60);
  u32(128, 18);
  u32(132, 10);
  return bytes;
}

function exifSegment(tiffBytes: Uint8Array) {
  const payload = [...ascii('Exif\0\0'), ...tiffBytes];
  const length = payload.length + 2;
  return [0xff, 0xe1, length >> 8, length & 255, ...payload];
}

describe('smartphone photo EXIF', () => {
  it.each([true, false])('reads JPEG EXIF with little-endian=%s', (little) => {
    const exif = tiff(little);
    const jpeg = new Uint8Array([
      0xff, 0xd8, 0xff, 0xe1, 0, 5, ...ascii('XMP'), ...exifSegment(exif), 0xff, 0xd9,
    ]);
    expect(readSmartphoneExif(jpeg)).toEqual(expected);
  });

  it('reads PNG eXIf chunk and WebP EXIF chunk after an odd-sized padded chunk', () => {
    const exif = tiff(true);
    const png = new Uint8Array([
      137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, exif.length, ...ascii('eXIf'), ...exif, 0, 0, 0, 0,
    ]);
    expect(readSmartphoneExif(png)).toEqual(expected);

    const chunks = [...ascii('JUNK'), 1, 0, 0, 0, 25, 0, ...ascii('EXIF'), exif.length, 0, 0, 0, ...exif];
    const webp = new Uint8Array([...ascii('RIFF'), chunks.length + 4, 0, 0, 0, ...ascii('WEBP'), ...chunks]);
    expect(readSmartphoneExif(webp)).toEqual(expected);
  });

  it('leaves missing or malformed tags unknown without losing valid tags', () => {
    expect(readSmartphoneExif(new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))).toEqual({});
    expect(readSmartphoneExif(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 2, 3]))).toEqual({});
    const exif = tiff(true);
    new DataView(exif.buffer).setUint32(124, 0, true);
    expect(readSmartphoneExif(new Uint8Array([0xff, 0xd8, ...exifSegment(exif)]))).toEqual({
      make: 'Maker', model: 'Test Phone', iso: 200, aperture: 1.8,
    });
  });
});
