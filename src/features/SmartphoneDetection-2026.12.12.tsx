import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Redo2, Trash2, Undo2 } from 'lucide-react';
import { CalibrationInverse } from '../components/CalibrationInverse-2026.12.6';
import { SmartphoneCalibration } from '../components/SmartphoneCalibration-2026.12.12';
import { SmartphoneImageEditor } from '../components/SmartphoneImageEditor-2026.12.12';
import { SmartphoneResults, SmartphoneQuality } from '../components/SmartphoneResults-2026.12.12';
import { Field, SectionHead } from '../components/ui';
import { validateCalibrationEquation } from '../domain/calibration-inverse-2026.12.6';
import type { CalibrationInverseState } from '../domain/calibration-inverse-state-2026.12.6';
import { calculateSmartphoneResponses, type SmartphoneRoiAnalysis } from '../domain/smartphone-analysis-2026.12.12';
import {
  createSmartphoneRoi, createSmartphoneSheet, isSmartphoneRatio, SMARTPHONE_CHANNELS, SMARTPHONE_FORMULAS,
  smartphoneMeasurementSignature, smartphoneProtocol, smartphoneResponseLabel,
  type SmartphoneResponseSettings, type SmartphoneRoi, type SmartphoneSheet,
  type StoredSmartphoneAnalysis,
} from '../domain/smartphone-detection-2026.12.12';
import { smartphoneDetectionResult } from '../domain/smartphone-results-2026.12.12';
import { activeSheetIdOf, setActiveSheetChartTitle } from '../domain/workbook';
import { analyzePhoto } from '../services/smartphone-image-2026.12.12';
import { useSheetHistory } from '../state/useSheetHistory-2026.11.5';
import { useWorkbook } from '../state/useWorkbook';
import { useWorkspace } from '../state/workspace';
import './SmartphoneDetection-2026.12.12.css';

const WORKBOOK = 'smartphone-detection';

export function SmartphoneDetection() {
  const { projectRevision } = useWorkspace();
  return <SmartphoneWorkbook key={projectRevision} />;
}

function SmartphoneWorkbook() {
  const { w, update, notify } = useWorkspace();
  const workbook = useWorkbook(WORKBOOK);
  const sheet = w.smartphone ?? createSmartphoneSheet(w.calUnit);
  const { activeId } = workbook;
  const containerRef = useRef<HTMLDivElement>(null);
  const calibrationRef = useRef<HTMLElement>(null);
  const [editorExpanded, setEditorExpanded] = useState(true);
  const scopeRef = useRef({ activeId, mounted: true });
  scopeRef.current.activeId = activeId;
  useEffect(() => {
    scopeRef.current.mounted = true;
    return () => { scopeRef.current.mounted = false; };
  }, []);

  const [selection, setSelection] = useState<{ sheetId: string; photoId: string; roiId: string }>();
  const photo = (selection?.sheetId === activeId && sheet.photos.find(({ id }) => id === selection.photoId)) || sheet.photos[0];
  const roi = (selection?.sheetId === activeId && sheet.rois.find(({ id, photoId }) => id === selection.roiId && photoId === photo?.id)) ||
    sheet.rois.find(({ photoId }) => photoId === photo?.id);
  const selectRoi = (id: string) => {
    const selected = sheet.rois.find((entry) => entry.id === id);
    if (selected) setSelection({ sheetId: activeId, photoId: selected.photoId, roiId: id });
  };
  const history = useSheetHistory(
    activeId,
    () => ({ sheet, title: workbook.chartTitle }),
    ({ sheet: previous, title }) => update((current) => ({
      smartphone: previous, ...setActiveSheetChartTitle(current, WORKBOOK, title),
    })),
  );

  const isActive = () => scopeRef.current.mounted && scopeRef.current.activeId === activeId;
  const commit = (mutate: (current: SmartphoneSheet) => SmartphoneSheet) => {
    if (!isActive()) return;
    history.record();
    update((current) => activeSheetIdOf(current, WORKBOOK) === activeId
      ? { smartphone: mutate(current.smartphone ?? sheet), demo: false }
      : {});
  };
  const patchRoi = (id: string, patch: Partial<SmartphoneRoi>) => commit((current) => {
    const rois = current.rois.map((entry) => entry.id === id ? { ...entry, ...patch } : entry);
    const changed = rois.find((entry) => entry.id === id);
    const stored = current.measurements[id];
    if (!stored || !changed || stored.signature === smartphoneMeasurementSignature(changed))
      return { ...current, rois };
    const measurements = { ...current.measurements };
    delete measurements[id];
    return { ...current, rois, measurements };
  });
  const addRoi = (entry: SmartphoneRoi) => {
    commit((current) => ({ ...current, rois: [...current.rois, entry] }));
    setSelection({ sheetId: activeId, photoId: entry.photoId, roiId: entry.id });
  };
  const removeRois = (ids: string[]) => commit((current) => {
    const removed = new Set(ids);
    return {
      ...current, rois: current.rois.filter(({ id }) => !removed.has(id)),
      measurements: Object.fromEntries(Object.entries(current.measurements).filter(([id]) => !removed.has(id))),
    };
  });

  const [failures, setFailures] = useState<Record<string, { signature: string; reason: string }>>({});
  const activeFailures = useMemo(() => Object.fromEntries(
    sheet.rois.flatMap((entry) => {
      const failure = failures[entry.id];
      return failure?.signature === smartphoneMeasurementSignature(entry) ? [[entry.id, failure.reason]] : [];
    }),
  ), [failures, sheet.rois]);

  useEffect(() => {
    const pending = sheet.rois.filter((entry) => {
      const signature = smartphoneMeasurementSignature(entry);
      return sheet.measurements[entry.id]?.signature !== signature && !activeFailures[entry.id];
    });
    if (!pending.length) return;
    let cancelled = false;
    async function measure() {
      const groups = new Map<string, SmartphoneRoi[]>();
      for (const entry of pending) {
        const group = groups.get(entry.photoId) ?? [];
        group.push(entry);
        groups.set(entry.photoId, group);
      }
      const completed: Record<string, StoredSmartphoneAnalysis> = {};
      const failed: typeof failures = {};
      for (const [photoId, entries] of groups) {
        const image = sheet.photos.find(({ id }) => id === photoId);
        if (!image) continue;
        try {
          const analyzed = await analyzePhoto(image, entries);
          if (cancelled) return;
          for (const entry of entries) {
            completed[entry.id] = { analysis: analyzed[entry.id], signature: smartphoneMeasurementSignature(entry) };
          }
        } catch (error) {
          if (cancelled) return;
          for (const entry of entries) {
            failed[entry.id] = { signature: smartphoneMeasurementSignature(entry), reason: (error as Error).message };
          }
        }
      }
      if (Object.keys(failed).length) setFailures((previous) => ({ ...previous, ...failed }));
      if (Object.keys(completed).length) update((current) => {
        if (activeSheetIdOf(current, WORKBOOK) !== activeId || !current.smartphone) return {};
        const liveSheet = current.smartphone;
        const valid = Object.fromEntries(liveSheet.rois.flatMap((entry) => {
          const next = completed[entry.id];
          return next?.signature === smartphoneMeasurementSignature(entry) ? [[entry.id, next]] : [];
        }));
        return { smartphone: { ...liveSheet, measurements: { ...liveSheet.measurements, ...valid } } };
      });
    }
    void measure();
    return () => { cancelled = true; };
  }, [activeId, activeFailures, sheet.photos, sheet.rois, sheet.measurements, update]);

  const measured = useMemo<Record<string, SmartphoneRoiAnalysis>>(() => Object.fromEntries(
    sheet.rois.flatMap((entry) => {
      const cached = sheet.measurements[entry.id];
      return cached?.signature === smartphoneMeasurementSignature(entry) ? [[entry.id, cached.analysis]] : [];
    }),
  ), [sheet.rois, sheet.measurements]);
  const responses = useMemo(
    () => calculateSmartphoneResponses(sheet.rois, measured, sheet.response),
    [sheet.rois, measured, sheet.response],
  );
  const results = useMemo(() => sheet.rois.map((entry) =>
    smartphoneDetectionResult(sheet, entry, measured[entry.id], responses[entry.id], activeFailures[entry.id]),
  ), [sheet, measured, responses, activeFailures]);

  const protocol = smartphoneProtocol(sheet.response);
  const responseLabel = smartphoneResponseLabel(sheet.response);
  const isRatio = isSmartphoneRatio(sheet.response.formula);
  const patchResponse = (change: Partial<SmartphoneResponseSettings>) => commit((current) => ({
    ...current, response: { ...current.response, ...change },
  }));
  const openFit = () => {
    if (!sheet.fit.open) commit((current) => ({ ...current, fit: { ...current.fit, open: true } }));
    calibrationRef.current?.focus({ preventScroll: true });
    calibrationRef.current?.scrollIntoView({ block: 'start' });
  };
  const changeEquation = (inverse: CalibrationInverseState) => commit((current) => {
    const generated = inverse.generated && inverse.generated !== current.inverse.generated;
    // Each stored quadratic branch belongs to the current equation, not the next one.
    const rois = generated ? current.rois.map((entry) => entry.root ? { ...entry, root: '' as const } : entry) : current.rois;
    return {
      ...current, rois,
      inverse: generated ? { ...inverse, responseName: responseLabel } : inverse,
      equationProtocol: generated ? protocol : current.equationProtocol,
    };
  });

  return (
    <div className="smartphone-workbook" ref={containerRef}>
      <section className="panel smartphone-sheet-bar" aria-label="智能手机检测工作表">
        <div className="smartphone-sheet-tabs" role="group" aria-label="检测 Sheet">
          {workbook.tabs.map((tab) => <button
            key={tab.id}
            aria-pressed={tab.id === activeId}
            onClick={() => workbook.select(tab.id)}
          >{tab.name}</button>)}
          <button disabled={!workbook.canCreate} onClick={workbook.create}><Plus size={16} />新增 Sheet</button>
        </div>
        <div className="smartphone-sheet-actions">
          <input
            key={activeId + workbook.activeName}
            aria-label="检测 Sheet 名称"
            defaultValue={workbook.activeName}
            maxLength={40}
            onBlur={(event) => {
              if (event.currentTarget.value.trim() !== workbook.activeName)
                workbook.rename(event.currentTarget.value);
              event.currentTarget.value = workbook.activeName;
            }}
            onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }}
          />
          <button disabled={workbook.tabs.length < 2} onClick={() => {
            if (window.confirm(`确定删除「${workbook.activeName}」及其中的照片和检测数据？`)) workbook.remove(activeId);
          }}><Trash2 size={15} />删除 Sheet</button>
          <button disabled={!history.canUndo} onClick={history.undo}><Undo2 size={15} />撤销</button>
          <button disabled={!history.canRedo} onClick={history.redo}><Redo2 size={15} />重做</button>
        </div>
      </section>

      <SmartphoneImageEditor
        key={`editor-${activeId}`}
        photos={sheet.photos}
        rois={sheet.rois}
        activePhotoId={photo?.id ?? ''}
        activeRoiId={roi?.id ?? ''}
        expanded={editorExpanded}
        onExpandedChange={setEditorExpanded}
        onSelectPhoto={(id) => setSelection({ sheetId: activeId, photoId: id, roiId: '' })}
        onSelectRoi={selectRoi}
        onImport={(photos) => {
          if (!isActive() || !photos.length) return;
          commit((current) => ({ ...current, photos: [...current.photos, ...photos] }));
          setEditorExpanded(true);
          setSelection({ sheetId: activeId, photoId: photos[0].id, roiId: '' });
        }}
        onPhotoChange={(changed) => commit((current) => ({
          ...current, photos: current.photos.map((image) => image.id === changed.id ? changed : image),
        }))}
        onPhotoDelete={(id) => commit((current) => {
          const rois = current.rois.filter((entry) => entry.photoId !== id);
          const remaining = new Set(rois.map((entry) => entry.id));
          return {
            ...current, rois, photos: current.photos.filter((image) => image.id !== id),
            measurements: Object.fromEntries(Object.entries(current.measurements).filter(([key]) => remaining.has(key))),
          };
        })}
        onRoiCreate={addRoi}
        onRoiChange={(changed) => patchRoi(changed.id, changed)}
        onRoiDelete={(id) => removeRois([id])}
      />

      <SmartphoneQuality
        key={`quality-${activeId}`}
        photos={sheet.photos}
        activePhoto={photo}
        activeRoi={roi}
        analysis={roi ? measured[roi.id] : undefined}
        onExposureChange={(id, values) => commit((current) => ({
          ...current,
          photos: current.photos.map((image) => image.id === id
            ? { ...image, manualExposure: Object.keys(values).length ? values : undefined }
            : image),
        }))}
      />
      <section className="panel" aria-label="RGB 响应设置">
        <SectionHead title="RGB 响应设置" detail="同一照片有多个背景或空白探针时，各参照 ROI 等权平均。" />
        <div className="smartphone-settings">
          <Field label="响应公式">
            <select value={sheet.response.formula} onChange={(event) =>
              patchResponse({ formula: event.target.value as SmartphoneResponseSettings['formula'] })}>
              {Object.entries(SMARTPHONE_FORMULAS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </Field>
          <Field label="RGB 通道" hint={isRatio ? '比值使用公式中指定的通道。' : '可选单通道或相加。'}>
            <select value={sheet.response.channel} disabled={isRatio}
              onChange={(event) => patchResponse({ channel: event.target.value as SmartphoneResponseSettings['channel'] })}>
              {SMARTPHONE_CHANNELS.map((channel) => <option key={channel} value={channel}>{channel.replaceAll('+', ' + ')}</option>)}
            </select>
          </Field>
          <Field label="ROI 代表值" hint={!isRatio && sheet.response.channel.includes('+') ? '各通道分别取值后相加。' : undefined}>
            <select value={sheet.response.statistic} onChange={(event) =>
              patchResponse({ statistic: event.target.value as SmartphoneResponseSettings['statistic'] })}>
              <option value="mean">平均值</option><option value="median">中位数</option>
            </select>
          </Field>
          <label className="smartphone-check">
            <input type="checkbox" checked={sheet.response.subtractBackground}
              onChange={(event) => patchResponse({ subtractBackground: event.target.checked })} />扣除同帧背景
          </label>
        </div>
      </section>

      {sheet.inverse.generated && sheet.equationProtocol !== protocol && (
        <div className="notice-note smartphone-protocol-warning" role="status">
          当前响应为 {responseLabel}。原方程基于 {sheet.inverse.responseName}，请核对后继续反算。
          <button className="small-button" onClick={() => commit((current) => ({
            ...current,
            equationProtocol: protocol,
            inverse: { ...current.inverse, responseName: responseLabel },
            rois: current.rois.map((entry) => entry.root ? { ...entry, root: '' } : entry),
          }))}>确认方程仍适用</button>
        </div>
      )}

      <SmartphoneResults
        key={`results-${activeId}`}
        sheet={sheet}
        results={results}
        activeRoiId={roi?.id ?? ''}
        onOpenFit={openFit}
        onSelectRoi={(id) => {
          selectRoi(id);
          setEditorExpanded(true);
          containerRef.current?.querySelector('.smartphone-image-editor')?.scrollIntoView({ block: 'start' });
        }}
        onAdd={photo ? () => {
          const width = Math.max(1, Math.round(photo.width / 4));
          const height = Math.max(1, Math.round(photo.height / 4));
          addRoi(createSmartphoneRoi(photo.id, 'rectangle', {
            x: Math.floor((photo.width - width) / 2), y: Math.floor((photo.height - height) / 2), width, height,
          }));
        } : undefined}
        onPatch={patchRoi}
        onBatch={(ids, patch) => {
          const selected = new Set(ids);
          commit((current) => ({
            ...current, rois: current.rois.map((entry) => selected.has(entry.id) ? { ...entry, ...patch } : entry),
          }));
        }}
        onDuplicate={(entry) => {
          const copy = createSmartphoneRoi(entry.photoId, entry.shape, entry);
          addRoi({
            ...entry, id: copy.id, sampleNumber: copy.sampleNumber, name: `${entry.name} 副本`,
            replicate: entry.replicate,
          });
        }}
        onDelete={removeRois}
      />

      <SmartphoneCalibration
        sectionRef={calibrationRef}
        rows={results.map(({ roi: currentRoi, response }) => ({ roi: currentRoi, response }))}
        settings={sheet.fit}
        onChange={(fit) => commit((current) => ({ ...current, fit }))}
        onRoiChange={patchRoi}
        onAdopt={({ a, b, min, max, unit }) => {
          const equation = { kind: 'linear' as const, a: String(a), b: String(b), c: '0' };
          try {
            validateCalibrationEquation(equation);
            changeEquation({
              ...sheet.inverse, draft: equation, generated: equation,
              min: String(min), max: String(max), unit, selectedRoot: '',
            });
            notify('已将线性拟合传入浓度反算');
          } catch (error) {
            notify((error as Error).message);
          }
        }}
        chartTitle={workbook.chartTitle}
        onChartTitleChange={(title) => {
          history.record();
          workbook.setChartTitle(title);
        }}
        responseLabel={responseLabel}
        responseProtocol={protocol}
      />

      <CalibrationInverse key={`inverse-${activeId}`} batch collapsible state={sheet.inverse}
        onChange={changeEquation} unit={sheet.fit.unit} responseLabel={responseLabel} />
    </div>
  );
}
