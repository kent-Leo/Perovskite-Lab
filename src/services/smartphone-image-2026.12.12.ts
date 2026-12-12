import {
  analyzeSmartphonePixels,
  type SmartphonePixelTile,
  type SmartphoneRoiAnalysis,
} from '../domain/smartphone-analysis-2026.12.12';
import {
  createSmartphoneId,
  type SmartphoneExif,
  type SmartphonePhoto,
  type SmartphoneRoi,
} from '../domain/smartphone-detection-2026.12.12';

export const SMARTPHONE_IMAGE_ACCEPT = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp';

type PhotoMime = 'image/jpeg' | 'image/png' | 'image/webp';
const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

function matches(bytes: Uint8Array, start: number, signature: readonly number[]): boolean {
  return signature.every((byte, index) => bytes[start + index] === byte);
}

function fourCC(bytes: Uint8Array, start: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + 4));
}

function photoMime(bytes: Uint8Array): PhotoMime | null {
  if (matches(bytes, 0, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (matches(bytes, 0, PNG_SIGNATURE)) return 'image/png';
  if (fourCC(bytes, 0) === 'RIFF' && fourCC(bytes, 8) === 'WEBP') return 'image/webp';
  return null;
}

const EXIF_HEADER = [0x45, 0x78, 0x69, 0x66, 0, 0];

function findExifTiff(bytes: Uint8Array, mime: PhotoMime): Uint8Array | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (mime === 'image/jpeg') {
    let position = 2;
    while (position + 3 < bytes.length && bytes[position] === 0xff) {
      position += 1;
      while (bytes[position] === 0xff) position += 1;
      const marker = bytes[position++];
      if (marker === 0xda || marker === 0xd9 || marker === undefined) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      if (position + 2 > bytes.length) break;
      const length = view.getUint16(position);
      const end = position + length;
      if (length < 2 || end > bytes.length) break;
      const data = position + 2;
      if (marker === 0xe1 && data + EXIF_HEADER.length <= end && matches(bytes, data, EXIF_HEADER)) {
        return bytes.subarray(data + EXIF_HEADER.length, end);
      }
      position = end;
    }
    return undefined;
  }

  if (mime === 'image/png') {
    let position = PNG_SIGNATURE.length;
    while (position + 12 <= bytes.length) {
      const length = view.getUint32(position);
      const end = position + 8 + length;
      if (end + 4 > bytes.length) break;
      const type = fourCC(bytes, position + 4);
      if (type === 'eXIf') return bytes.subarray(position + 8, end);
      if (type === 'IEND') break;
      position = end + 4;
    }
    return undefined;
  }

  const limit = Math.min(view.getUint32(4, true) + 8, bytes.length);
  let position = 12;
  while (position + 8 <= limit) {
    const length = view.getUint32(position + 4, true);
    const data = position + 8;
    const end = data + length;
    if (end > limit) break;
    if (fourCC(bytes, position) === 'EXIF') {
      const header = data + EXIF_HEADER.length <= end && matches(bytes, data, EXIF_HEADER);
      return bytes.subarray(header ? data + EXIF_HEADER.length : data, end);
    }
    position = end + (length % 2);
  }
  return undefined;
}

function readTiff(tiff: Uint8Array): SmartphoneExif {
  if (tiff.length < 8) return {};
  const order = fourCC(tiff, 0).slice(0, 2);
  if (order !== 'II' && order !== 'MM') return {};
  const little = order === 'II';
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength);
  const u16 = (at: number) => view.getUint16(at, little);
  const u32 = (at: number) => view.getUint32(at, little);
  if (u16(2) !== 42) return {};

  const ascii = new TextDecoder();
  const interpretedSizes: Record<number, number | undefined> = { 2: 1, 3: 2, 4: 4, 5: 8 };
  function directory(start: number): Map<number, number | string> {
    const entries = new Map<number, number | string>();
    if (start < 8 || start + 2 > view.byteLength) return entries;
    const count = Math.min(u16(start), Math.floor((view.byteLength - start - 2) / 12));
    for (let index = 0; index < count; index += 1) {
      const entry = start + 2 + index * 12;
      const type = u16(entry + 2);
      const quantity = u32(entry + 4);
      const byteSize = interpretedSizes[type];
      if (!byteSize || quantity === 0) continue;
      const size = byteSize * quantity;
      const valueOffset = size > 4 ? u32(entry + 8) : entry + 8;
      if (valueOffset + size > tiff.byteLength) continue;
      const tag = u16(entry);
      let value: number | string;
      if (type === 2) {
        if (size > 512) continue;
        value = ascii.decode(tiff.subarray(valueOffset, valueOffset + size)).split('\0')[0].trim();
      } else if (type === 3) {
        value = u16(valueOffset);
      } else if (type === 4) {
        value = u32(valueOffset);
      } else {
        value = u32(valueOffset) / u32(valueOffset + 4);
      }
      if (typeof value === 'string' ? value.length > 0 : Number.isFinite(value)) entries.set(tag, value);
    }
    return entries;
  }

  const primary = directory(u32(4));
  const exifPointer = primary.get(0x8769);
  const tags = new Map(primary);
  if (typeof exifPointer === 'number' && Number.isSafeInteger(exifPointer)) {
    for (const [key, value] of directory(exifPointer)) tags.set(key, value);
  }
  function textAt(tag: number): string | undefined {
    const value = tags.get(tag);
    return typeof value === 'string' ? value : undefined;
  }
  function positiveAt(tag: number): number | undefined {
    const value = tags.get(tag);
    return typeof value === 'number' && value > 0 ? value : undefined;
  }
  const values: SmartphoneExif = {
    make: textAt(0x010f),
    model: textAt(0x0110),
    iso: positiveAt(0x8833) ?? positiveAt(0x8827),
    exposureTime: positiveAt(0x829a),
    aperture: positiveAt(0x829d),
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => value !== undefined));
}

/** EXIF metadata is optional. A missing or malformed field stays unknown. */
export function readSmartphoneExif(bytes: Uint8Array): SmartphoneExif {
  const mime = photoMime(bytes);
  const tiff = mime && findExifTiff(bytes, mime);
  return tiff ? readTiff(tiff) : {};
}

function readDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => resolve(String(reader.result)), { once: true });
    reader.addEventListener('error', () => reject(new Error('无法读取照片文件')), { once: true });
    reader.readAsDataURL(blob);
  });
}

function decodePhoto(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.addEventListener('load', () => {
      if (image.naturalWidth && image.naturalHeight) resolve(image);
      else reject(new Error('照片尺寸无效'));
    }, { once: true });
    image.addEventListener('error', () => reject(new Error('无法解码照片')), { once: true });
    image.src = src;
  });
}

export async function readSmartphonePhoto(file: File): Promise<SmartphonePhoto> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = photoMime(bytes);
  if (!mime) throw new Error('请选择 JPG、JPEG、PNG 或 WebP 照片');
  const src = await readDataUrl(file.slice(0, file.size, mime));
  const image = await decodePhoto(src);
  return {
    id: createSmartphoneId(),
    name: file.name,
    src,
    width: image.naturalWidth,
    height: image.naturalHeight,
    rotation: 0,
    exif: readSmartphoneExif(bytes),
  };
}

const TILE_SIZE = 512;

function* readRoiTiles(
  image: HTMLImageElement,
  roi: SmartphoneRoi,
  context: CanvasRenderingContext2D,
): Generator<SmartphonePixelTile> {
  const left = Math.max(0, Math.floor(roi.x));
  const top = Math.max(0, Math.floor(roi.y));
  const right = Math.min(image.naturalWidth, Math.ceil(roi.x + roi.width));
  const bottom = Math.min(image.naturalHeight, Math.ceil(roi.y + roi.height));
  for (let y = top; y < bottom; y += TILE_SIZE) {
    const height = Math.min(TILE_SIZE, bottom - y);
    for (let x = left; x < right; x += TILE_SIZE) {
      const width = Math.min(TILE_SIZE, right - x);
      context.clearRect(0, 0, width, height);
      context.drawImage(image, x, y, width, height, 0, 0, width, height);
      yield { x, y, width, data: context.getImageData(0, 0, width, height).data };
    }
  }
}

/** Read Canvas samples at 1:1 scale, independently of view zoom or rotation. */
export async function analyzePhoto(
  photo: SmartphonePhoto,
  rois: readonly SmartphoneRoi[],
): Promise<Record<string, SmartphoneRoiAnalysis>> {
  const relevant = rois.filter((roi) => roi.photoId === photo.id);
  if (!relevant.length) return {};
  const image = await decodePhoto(photo.src);
  const canvas = document.createElement('canvas');
  canvas.width = TILE_SIZE;
  canvas.height = TILE_SIZE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('当前浏览器无法读取照片像素');
  return Object.fromEntries(relevant.map((roi) => [roi.id, analyzeSmartphonePixels(roi, readRoiTiles(image, roi, context))]));
}
