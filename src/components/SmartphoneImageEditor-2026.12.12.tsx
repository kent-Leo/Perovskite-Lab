import {
  Camera,
  Circle,
  Copy,
  Focus,
  Hand,
  ImagePlus,
  MousePointer2,
  RotateCw,
  Square,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import {
  createSmartphoneRoi,
  SMARTPHONE_ROLES,
  type SmartphonePhoto,
  type SmartphoneRoi,
} from '../domain/smartphone-detection-2026.12.12';
import { filename } from '../services/download';
import {
  readSmartphonePhoto,
  SMARTPHONE_IMAGE_ACCEPT,
} from '../services/smartphone-image-2026.12.12';
import { SectionToggle } from './SectionToggle-2026.12.12';
import { ErrorNote, Field } from './ui';
import './SmartphoneImageEditor-2026.12.12.css';

interface ImageEditorProps {
  photos: SmartphonePhoto[];
  rois: SmartphoneRoi[];
  activePhotoId: string;
  activeRoiId: string;
  expanded: boolean;
  onExpandedChange(expanded: boolean): void;
  onSelectPhoto(id: string): void;
  onSelectRoi(id: string): void;
  onImport(photos: SmartphonePhoto[]): void;
  onPhotoChange(photo: SmartphonePhoto): void;
  onPhotoDelete(id: string): void;
  onRoiCreate(roi: SmartphoneRoi): void;
  onRoiChange(roi: SmartphoneRoi): void;
  onRoiDelete(id: string): void;
}

type Point = { x: number; y: number };
type Geometry = Point & { width: number; height: number };
type EditorMode = 'select' | 'pan' | SmartphoneRoi['shape'];
type Gesture = { pointerId: number; screen: Point } & (
  | { type: 'pan'; pan: Point }
  | { type: 'draw'; start: Point; shape: SmartphoneRoi['shape'] }
  | { type: 'move' | 'resize'; start: Point; roi: SmartphoneRoi }
);

const ORIGIN = { x: 0, y: 0 };

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function moveRoi(roi: SmartphoneRoi, x: number, y: number, photo: SmartphonePhoto): SmartphoneRoi {
  return {
    ...roi,
    x: clamp(x, 0, photo.width - roi.width),
    y: clamp(y, 0, photo.height - roi.height),
  };
}

function drawGeometry(
  start: Point,
  end: Point,
  shape: SmartphoneRoi['shape'],
  photo: SmartphonePhoto,
): Geometry {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (shape === 'circle') {
    const diameter = Math.min(
      Math.max(Math.abs(dx), Math.abs(dy)),
      dx < 0 ? start.x : photo.width - start.x,
      dy < 0 ? start.y : photo.height - start.y,
    );
    return {
      x: dx < 0 ? start.x - diameter : start.x,
      y: dy < 0 ? start.y - diameter : start.y,
      width: diameter,
      height: diameter,
    };
  }
  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.abs(dx),
    height: Math.abs(dy),
  };
}

function resizeRoi(
  roi: SmartphoneRoi,
  width: number,
  height: number,
  photo: SmartphonePhoto,
): SmartphoneRoi {
  const maxWidth = photo.width - roi.x;
  const maxHeight = photo.height - roi.y;
  if (roi.shape === 'circle') {
    const diameter = clamp(Math.max(width, height), 1, Math.min(maxWidth, maxHeight));
    return { ...roi, width: diameter, height: diameter };
  }
  return {
    ...roi,
    width: clamp(width, 1, maxWidth),
    height: clamp(height, 1, maxHeight),
  };
}

function RoiGeometryInput({
  label,
  value,
  min,
  max,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit(value: number): void;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <Field label={label}>
      <input
        type="number"
        inputMode="numeric"
        step="1"
        min={min}
        max={max}
        value={draft}
        onChange={(event) => setDraft(event.currentTarget.value)}
        onBlur={() => {
          const entered = Number(draft);
          const next =
            draft.trim() && Number.isFinite(entered) ? clamp(Math.round(entered), min, max) : value;
          setDraft(String(next));
          if (next !== value) onCommit(next);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
          if (event.key === 'Escape') setDraft(String(value));
        }}
      />
    </Field>
  );
}

function CameraDialog({ onClose, onCapture }: { onClose(): void; onCapture(file: File): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [capturing, setCapturing] = useState(false);

  useEffect(() => {
    const panel = dialog.current;
    panel?.showModal();
    let stream: MediaStream | undefined;
    let closed = false;
    queueMicrotask(async () => {
      if (closed) return;
      try {
        const source = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: { ideal: 'environment' } },
        });
        if (closed) source.getTracks().forEach((track) => track.stop());
        else {
          stream = source;
          if (video.current) video.current.srcObject = source;
        }
      } catch {
        if (!closed) setError('无法开启摄像头，请检查设备和权限，或改用照片文件导入。');
      }
    });
    return () => {
      closed = true;
      stream?.getTracks().forEach((track) => track.stop());
      panel?.close();
    };
  }, []);

  function capture() {
    const frame = video.current;
    if (!frame?.videoWidth || !frame.videoHeight) return;
    const canvas = document.createElement('canvas');
    canvas.width = frame.videoWidth;
    canvas.height = frame.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setError('浏览器无法保存摄像头画面。');
      return;
    }
    setCapturing(true);
    context.drawImage(frame, 0, 0);
    canvas.toBlob((blob) => {
      if (!dialog.current?.open) return;
      setCapturing(false);
      if (blob) onCapture(new File([blob], filename('摄像头照片', 'png'), { type: 'image/png' }));
      else setError('摄像头照片生成失败。');
    }, 'image/png');
  }

  return (
    <dialog
      ref={dialog}
      className="smartphone-camera"
      aria-label="摄像头预览"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <h3>摄像头预览</h3>
      {error && <ErrorNote>{error}</ErrorNote>}
      <video ref={video} autoPlay muted playsInline onCanPlay={() => setReady(true)} />
      <div className="smartphone-editor-actions">
        <button type="button" onClick={onClose}>
          关闭
        </button>
        <button type="button" className="primary" disabled={!ready || capturing} onClick={capture}>
          拍摄
        </button>
      </div>
    </dialog>
  );
}

function usesNativeCamera() {
  return (
    /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (/Mac/i.test(navigator.platform) && navigator.maxTouchPoints > 1)
  );
}

export function SmartphoneImageEditor({
  photos,
  rois,
  activePhotoId,
  activeRoiId,
  expanded,
  onExpandedChange,
  onSelectPhoto,
  onSelectRoi,
  onImport,
  onPhotoChange,
  onPhotoDelete,
  onRoiCreate,
  onRoiChange,
  onRoiDelete,
}: ImageEditorProps) {
  const editorId = useId();
  const picker = useRef<HTMLInputElement>(null);
  const cameraPicker = useRef<HTMLInputElement>(null);
  const importing = useRef(false);
  const [busy, setBusy] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [error, setError] = useState('');
  const photo = photos.find(({ id }) => id === activePhotoId) ?? photos[0];

  async function importFiles(files: File[]) {
    if (!files.length || importing.current) return;
    importing.current = true;
    setBusy(true);
    setError('');
    const imported: SmartphonePhoto[] = [];
    const errors: string[] = [];
    try {
      for (const file of files) {
        try {
          imported.push(await readSmartphonePhoto(file));
        } catch (reason) {
          errors.push(
            `${file.name} · ${reason instanceof Error ? reason.message : '照片读取失败'}`,
          );
        }
      }
      if (imported.length) onImport(imported);
      setError(errors.join('\n'));
    } finally {
      importing.current = false;
      setBusy(false);
    }
  }

  function openCamera() {
    if (usesNativeCamera() || !navigator.mediaDevices?.getUserMedia) cameraPicker.current?.click();
    else setCameraOpen(true);
  }

  return (
    <section className="panel smartphone-image-editor" aria-label="照片与 ROI">
      <div
        className="smartphone-import"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes('Files')) event.preventDefault();
        }}
        onDrop={(event) => {
          event.preventDefault();
          void importFiles(Array.from(event.dataTransfer.files));
        }}
      >
        <div>
          <h2>照片与 ROI</h2>
          <p>上传或拖入 JPG、JPEG、PNG、WebP，可一次选择多张。</p>
        </div>
        <div className="smartphone-editor-actions">
          <button
            type="button"
            className="primary"
            disabled={busy}
            onClick={() => picker.current?.click()}
          >
            <ImagePlus size={16} />
            上传照片
          </button>
          <button type="button" disabled={busy} onClick={openCamera}>
            <Camera size={16} />
            拍摄照片
          </button>
          {photo && (
            <SectionToggle
              name="照片与 ROI"
              expanded={expanded}
              controls={editorId}
              onToggle={() => onExpandedChange(!expanded)}
            />
          )}
        </div>
        <input
          className="sr-only"
          ref={picker}
          type="file"
          multiple
          accept={SMARTPHONE_IMAGE_ACCEPT}
          aria-label="选择照片文件"
          tabIndex={-1}
          onChange={(event) => {
            void importFiles(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = '';
          }}
        />
        <input
          className="sr-only"
          ref={cameraPicker}
          type="file"
          accept="image/*"
          capture="environment"
          aria-label="手机摄像头照片"
          tabIndex={-1}
          onChange={(event) => {
            void importFiles(Array.from(event.currentTarget.files ?? []));
            event.currentTarget.value = '';
          }}
        />
      </div>
      {busy && (
        <p className="smartphone-editor-message" role="status">
          正在读取照片…
        </p>
      )}
      {error && (
        <div className="smartphone-editor-message">
          <ErrorNote>{error}</ErrorNote>
        </div>
      )}
      {photo && (
        <div id={editorId} hidden={!expanded}>
          <div className="smartphone-photo-list" role="group" aria-label="已导入照片">
            {photos.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={photo.id === item.id}
                title={item.name}
                onClick={() => onSelectPhoto(item.id)}
              >
                <img src={item.src} alt="" loading="lazy" />
                <span>{item.name}</span>
              </button>
            ))}
          </div>
          <PhotoStage
            key={photo.id}
            photo={photo}
            rois={rois.filter((roi) => roi.photoId === photo.id)}
            selectedId={activeRoiId}
            onSelect={onSelectRoi}
            onCreate={onRoiCreate}
            onChange={onRoiChange}
            onDelete={onRoiDelete}
            onRotate={() =>
              onPhotoChange({
                ...photo,
                rotation: ((photo.rotation + 90) % 360) as SmartphonePhoto['rotation'],
              })
            }
            onPhotoDelete={() => onPhotoDelete(photo.id)}
          />
        </div>
      )}
      {cameraOpen && (
        <CameraDialog
          onClose={() => setCameraOpen(false)}
          onCapture={(file) => {
            setCameraOpen(false);
            void importFiles([file]);
          }}
        />
      )}
    </section>
  );
}

interface StageProps {
  photo: SmartphonePhoto;
  rois: SmartphoneRoi[];
  selectedId: string;
  onSelect(id: string): void;
  onCreate(roi: SmartphoneRoi): void;
  onChange(roi: SmartphoneRoi): void;
  onDelete(id: string): void;
  onRotate(): void;
  onPhotoDelete(): void;
}

function PhotoStage({
  photo,
  rois,
  selectedId,
  onSelect,
  onCreate,
  onChange,
  onDelete,
  onRotate,
  onPhotoDelete,
}: StageProps) {
  const viewport = useRef<SVGSVGElement>(null);
  const layer = useRef<SVGGElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState(ORIGIN);
  const [mode, setMode] = useState<EditorMode>('select');
  const [preview, setPreview] = useState<{
    geometry: Geometry;
    shape: SmartphoneRoi['shape'];
    roiId?: string;
  } | null>(null);
  const active = rois.find(({ id }) => id === selectedId);
  const sideways = photo.rotation === 90 || photo.rotation === 270;
  const fit = Math.max(
    0.001,
    Math.min(
      (size.width - 24) / (sideways ? photo.height : photo.width),
      (size.height - 24) / (sideways ? photo.width : photo.height),
    ),
  );
  const scale = fit * zoom;
  const transform = `translate(${size.width / 2 + pan.x} ${size.height / 2 + pan.y}) rotate(${photo.rotation}) scale(${scale}) translate(${-photo.width / 2} ${-photo.height / 2})`;

  useEffect(() => {
    const svg = viewport.current;
    if (!svg) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(svg);
    return () => observer.disconnect();
  }, []);

  function photoPoint(event: PointerEvent<SVGSVGElement>, bounded: boolean): Point {
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      layer.current!.getScreenCTM()!.inverse(),
    );
    const x = Math.round(point.x);
    const y = Math.round(point.y);
    return bounded ? { x: clamp(x, 0, photo.width), y: clamp(y, 0, photo.height) } : { x, y };
  }

  function start(event: PointerEvent<SVGSVGElement>) {
    if (gesture.current || !event.isPrimary || event.button !== 0 || !size.width) return;
    const screen = { x: event.clientX, y: event.clientY };
    const base = { pointerId: event.pointerId, screen };
    const target = (event.target as Element).closest('[data-roi-id]');
    const hit = rois.find(({ id }) => id === target?.getAttribute('data-roi-id'));
    if (mode === 'rectangle' || mode === 'circle') {
      const location = photoPoint(event, false);
      if (
        location.x < 0 ||
        location.y < 0 ||
        location.x >= photo.width ||
        location.y >= photo.height
      )
        return;
      gesture.current = { ...base, type: 'draw', start: location, shape: mode };
    } else if (mode === 'pan' || !hit) {
      gesture.current = { ...base, type: 'pan', pan };
    } else {
      onSelect(hit.id);
      const type = (event.target as Element).hasAttribute('data-roi-resize') ? 'resize' : 'move';
      gesture.current = { ...base, type, start: photoPoint(event, false), roi: hit };
    }
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function geometryFor(
    event: PointerEvent<SVGSVGElement>,
    drag: Exclude<Gesture, { type: 'pan' }>,
  ) {
    if (drag.type === 'draw')
      return drawGeometry(drag.start, photoPoint(event, true), drag.shape, photo);
    const point = photoPoint(event, false);
    const dx = point.x - drag.start.x;
    const dy = point.y - drag.start.y;
    if (drag.type === 'move') return moveRoi(drag.roi, drag.roi.x + dx, drag.roi.y + dy, photo);
    if (drag.roi.shape === 'circle') {
      const delta = Math.abs(dx) >= Math.abs(dy) ? dx : dy;
      return resizeRoi(drag.roi, drag.roi.width + delta, drag.roi.height + delta, photo);
    }
    return resizeRoi(drag.roi, drag.roi.width + dx, drag.roi.height + dy, photo);
  }

  function move(event: PointerEvent<SVGSVGElement>) {
    const drag = gesture.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    if (drag.type === 'pan') {
      setPan({
        x: drag.pan.x + event.clientX - drag.screen.x,
        y: drag.pan.y + event.clientY - drag.screen.y,
      });
    } else {
      setPreview({
        geometry: geometryFor(event, drag),
        shape: drag.type === 'draw' ? drag.shape : drag.roi.shape,
        roiId: drag.type === 'draw' ? undefined : drag.roi.id,
      });
    }
  }

  function finish(event: PointerEvent<SVGSVGElement>, cancel = false) {
    const drag = gesture.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    gesture.current = null;
    setPreview(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    if (drag.type === 'pan') {
      if (cancel) setPan(drag.pan);
      else
        setPan({
          x: drag.pan.x + event.clientX - drag.screen.x,
          y: drag.pan.y + event.clientY - drag.screen.y,
        });
      return;
    }
    if (cancel) return;
    const geometry = geometryFor(event, drag);
    if (drag.type === 'draw') {
      if (geometry.width < 1 || geometry.height < 1) return;
      onCreate(createSmartphoneRoi(photo.id, drag.shape, geometry));
      setMode('select');
    } else if (
      geometry.x !== drag.roi.x ||
      geometry.y !== drag.roi.y ||
      geometry.width !== drag.roi.width ||
      geometry.height !== drag.roi.height
    ) {
      onChange({ ...drag.roi, ...geometry });
    }
  }

  function keyboard(event: KeyboardEvent<SVGSVGElement>) {
    if (!active || mode !== 'select') return;
    const step = event.shiftKey ? 10 : 1;
    const offsets: Record<string, Point> = {
      ArrowLeft: { x: -step, y: 0 },
      ArrowRight: { x: step, y: 0 },
      ArrowUp: { x: 0, y: -step },
      ArrowDown: { x: 0, y: step },
    };
    const offset = offsets[event.key];
    if (!offset) return;
    event.preventDefault();
    const angle = (photo.rotation * Math.PI) / 180;
    const x = active.x + Math.round(offset.x * Math.cos(angle) + offset.y * Math.sin(angle));
    const y = active.y + Math.round(-offset.x * Math.sin(angle) + offset.y * Math.cos(angle));
    const next = moveRoi(active, x, y, photo);
    if (next.x !== active.x || next.y !== active.y) onChange(next);
  }

  function addCenteredRoi() {
    const shape = mode === 'circle' ? 'circle' : 'rectangle';
    const side = Math.max(1, Math.round(Math.min(photo.width, photo.height) / 4));
    onCreate(
      createSmartphoneRoi(photo.id, shape, {
        x: Math.floor((photo.width - side) / 2),
        y: Math.floor((photo.height - side) / 2),
        width: side,
        height: side,
      }),
    );
    setMode('select');
  }

  const resetView = () => {
    setZoom(1);
    setPan(ORIGIN);
  };

  function renderShape(
    shape: SmartphoneRoi['shape'],
    area: Geometry,
    className: string,
    roiId?: string,
  ) {
    const props = { className, 'data-roi-id': roiId, vectorEffect: 'non-scaling-stroke' as const };
    return shape === 'circle' ? (
      <circle
        {...props}
        cx={area.x + area.width / 2}
        cy={area.y + area.height / 2}
        r={area.width / 2}
      />
    ) : (
      <rect {...props} x={area.x} y={area.y} width={area.width} height={area.height} />
    );
  }

  const displayed = active ? [...rois.filter(({ id }) => id !== active.id), active] : rois;
  return (
    <div className="smartphone-photo-stage">
      <div className="smartphone-photo-head">
        <div className="smartphone-photo-details">
          <strong>{photo.name}</strong>
          <small>
            {photo.width} × {photo.height} px
          </small>
        </div>
        <div className="smartphone-editor-actions">
          <button
            type="button"
            className="smartphone-icon-button"
            aria-label="缩小图像"
            title="缩小图像"
            disabled={zoom <= 0.25}
            onClick={() => setZoom((value) => Math.max(0.25, value / 1.35))}
          >
            <ZoomOut size={17} />
          </button>
          <button
            type="button"
            className="smartphone-icon-button"
            aria-label="放大图像"
            title="放大图像"
            disabled={zoom >= 12}
            onClick={() => setZoom((value) => Math.min(12, value * 1.35))}
          >
            <ZoomIn size={17} />
          </button>
          <button
            type="button"
            className="smartphone-icon-button"
            aria-label="适应画布"
            title="适应画布"
            onClick={resetView}
          >
            <Focus size={17} />
          </button>
          <button
            type="button"
            className="smartphone-icon-button"
            aria-label="顺时针旋转图像"
            title="顺时针旋转图像"
            onClick={() => {
              onRotate();
              resetView();
            }}
          >
            <RotateCw size={17} />
          </button>
          <button
            type="button"
            className="smartphone-icon-button"
            aria-label="删除照片"
            title="删除照片及其 ROI"
            onClick={onPhotoDelete}
          >
            <Trash2 size={17} />
          </button>
        </div>
      </div>
      <div className="smartphone-editor-tools" role="group" aria-label="图像编辑工具">
        <button type="button" aria-pressed={mode === 'select'} onClick={() => setMode('select')}>
          <MousePointer2 size={16} />
          选择 ROI
        </button>
        <button
          type="button"
          aria-pressed={mode === 'rectangle'}
          onClick={() => setMode('rectangle')}
        >
          <Square size={16} />
          矩形 ROI
        </button>
        <button type="button" aria-pressed={mode === 'circle'} onClick={() => setMode('circle')}>
          <Circle size={16} />
          圆形 ROI
        </button>
        <button type="button" aria-pressed={mode === 'pan'} onClick={() => setMode('pan')}>
          <Hand size={16} />
          移动图像
        </button>
        {(mode === 'rectangle' || mode === 'circle') && (
          <button type="button" onClick={addCenteredRoi}>
            从中心添加
          </button>
        )}
      </div>
      <svg
        ref={viewport}
        className={`smartphone-stage smartphone-stage--${mode}`}
        data-testid="smartphone-image-stage"
        aria-label="照片选区画布"
        tabIndex={0}
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={(event) => finish(event)}
        onPointerCancel={(event) => finish(event, true)}
        onLostPointerCapture={(event) => finish(event, true)}
        onKeyDown={keyboard}
      >
        <g ref={layer} transform={transform}>
          <image
            data-testid="smartphone-original-image"
            href={photo.src}
            width={photo.width}
            height={photo.height}
            preserveAspectRatio="none"
          />
          {displayed.map((roi) => {
            const area = preview?.roiId === roi.id ? preview.geometry : roi;
            const selected = roi.id === active?.id;
            const handleX = area.x + area.width + 10 / scale;
            const handleY = area.y + area.height + 10 / scale;
            return (
              <g key={roi.id}>
                {renderShape(
                  roi.shape,
                  area,
                  `smartphone-roi smartphone-roi--${roi.role}${selected ? ' smartphone-roi--selected' : ''}`,
                  roi.id,
                )}
                {selected && mode === 'select' && (
                  <>
                    <line
                      className="smartphone-roi-handle"
                      vectorEffect="non-scaling-stroke"
                      x1={area.x + area.width}
                      y1={area.y + area.height}
                      x2={handleX}
                      y2={handleY}
                    />
                    <circle
                      className="smartphone-roi-handle"
                      vectorEffect="non-scaling-stroke"
                      cx={handleX}
                      cy={handleY}
                      r={5 / scale}
                    />
                    <circle
                      className="smartphone-roi-hit-target"
                      data-roi-id={roi.id}
                      data-roi-resize=""
                      cx={handleX}
                      cy={handleY}
                      r={13 / scale}
                    />
                  </>
                )}
              </g>
            );
          })}
          {preview &&
            !preview.roiId &&
            renderShape(preview.shape, preview.geometry, 'smartphone-roi smartphone-roi--preview')}
        </g>
      </svg>
      {mode === 'rectangle' || mode === 'circle' ? (
        <p className="smartphone-editor-hint" role="status">
          在照片上拖动以框选{mode === 'circle' ? '圆形' : '矩形'}区域。
        </p>
      ) : (
        <p className="smartphone-editor-hint">选中 ROI 后可拖动选区，拖动角上的圆点调整大小。</p>
      )}
      {rois.length > 0 && (
        <div className="smartphone-roi-list" role="group" aria-label="照片内 ROI">
          {rois.map((roi, index) => (
            <button
              key={roi.id}
              type="button"
              aria-pressed={active?.id === roi.id}
              onClick={() => {
                onSelect(roi.id);
                setMode('select');
              }}
            >
              <span
                className={`smartphone-roi-dot smartphone-roi--${roi.role}`}
                aria-hidden="true"
              />
              {roi.name.trim() || `ROI ${index + 1}`}
            </button>
          ))}
        </div>
      )}
      {active && (
        <div className="smartphone-roi-editor" key={active.id}>
          <div className="smartphone-roi-editor-fields">
            <Field label="ROI 名称">
              <input
                value={active.name}
                onChange={(event) => onChange({ ...active, name: event.currentTarget.value })}
              />
            </Field>
            <Field label="ROI 类型">
              <select
                value={active.role}
                onChange={(event) =>
                  onChange({ ...active, role: event.currentTarget.value as SmartphoneRoi['role'] })
                }
              >
                {Object.entries(SMARTPHONE_ROLES).map(([role, label]) => (
                  <option key={role} value={role}>
                    {label}
                  </option>
                ))}
              </select>
            </Field>
            <RoiGeometryInput
              label="横坐标 X (px)"
              value={active.x}
              min={0}
              max={photo.width - active.width}
              onCommit={(x) => onChange(moveRoi(active, x, active.y, photo))}
            />
            <RoiGeometryInput
              label="纵坐标 Y (px)"
              value={active.y}
              min={0}
              max={photo.height - active.height}
              onCommit={(y) => onChange(moveRoi(active, active.x, y, photo))}
            />
            {active.shape === 'circle' ? (
              <RoiGeometryInput
                label="直径 (px)"
                value={active.width}
                min={1}
                max={Math.min(photo.width - active.x, photo.height - active.y)}
                onCommit={(diameter) => onChange(resizeRoi(active, diameter, diameter, photo))}
              />
            ) : (
              <>
                <RoiGeometryInput
                  label="宽度 (px)"
                  value={active.width}
                  min={1}
                  max={photo.width - active.x}
                  onCommit={(width) => onChange(resizeRoi(active, width, active.height, photo))}
                />
                <RoiGeometryInput
                  label="高度 (px)"
                  value={active.height}
                  min={1}
                  max={photo.height - active.y}
                  onCommit={(height) => onChange(resizeRoi(active, active.width, height, photo))}
                />
              </>
            )}
          </div>
          <div className="smartphone-editor-actions">
            <button
              type="button"
              onClick={() => {
                const offset = Math.max(1, Math.round(Math.min(active.width, active.height) / 8));
                const shifted = moveRoi(active, active.x + offset, active.y + offset, photo);
                const clone = createSmartphoneRoi(photo.id, active.shape, {
                  x: shifted.x,
                  y: shifted.y,
                  width: shifted.width,
                  height: shifted.height,
                });
                onCreate({
                  ...shifted,
                  id: clone.id,
                  name: active.name.trim() ? `${active.name} 副本` : 'ROI 副本',
                  sampleNumber: clone.sampleNumber,
                  replicate: '',
                  root: '',
                });
              }}
            >
              <Copy size={15} />
              复制 ROI
            </button>
            <button type="button" onClick={() => onDelete(active.id)}>
              <Trash2 size={15} />
              删除 ROI
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
