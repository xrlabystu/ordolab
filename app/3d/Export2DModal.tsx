'use client';

import React, { useMemo, useState } from 'react';
import {
  Camera,
  Check,
  Download,
  FileCode2,
  Image as ImageIcon,
  Loader2,
  Lock,
  Unlock,
  X,
} from 'lucide-react';
import type * as THREE from 'three';
import {
  RASTER_RESOLUTION_PRESETS,
  buildLayeredVectorExport2D,
  clampRasterDimension,
  estimateRasterFileSize,
  extractSilhouetteEdges,
  formatEstimatedMb,
  getExportableEdges,
  renderSceneToRasterBlob,
  splitEdgesByVisibilityHlr,
  triggerTextDownload,
  type Export2DFormat,
  type RasterPresetId,
} from '@/lib/three-d/export-2d';
import { downloadBinaryFile } from '@/lib/three-d/export-utils';
import type { TessellationResult } from '@/lib/three-d/tessellate';
import type { ThreeDProjectionMode } from '@/components/CadSessionProvider';

export interface Export2DSnapshot {
  camera: THREE.Camera;
  projectionMode: ThreeDProjectionMode;
  viewportWidth: number;
  viewportHeight: number;
}

export interface Export2DRasterContext {
  scene: THREE.Scene | null;
  helperObjects: Array<THREE.Object3D | null | undefined>;
  toneMapping?: THREE.ToneMapping;
  toneMappingExposure?: number;
  fallbackCanvas?: HTMLCanvasElement | null;
}

export interface Export2DModalProps {
  snapshot: Export2DSnapshot;
  tessResult: TessellationResult | null;
  backgroundHex: string;
  getRasterContext: () => Export2DRasterContext;
  fileBaseName: string;
  onClose: () => void;
}

const FORMAT_META: ReadonlyArray<{
  id: Export2DFormat;
  group: 'vector' | 'raster';
  label: string;
  sublabel: string;
}> = [
  { id: 'dxf', group: 'vector', label: 'DXF', sublabel: 'Вектор · CAD R2000' },
  { id: 'svg', group: 'vector', label: 'SVG', sublabel: 'Вектор · графика' },
  { id: 'png', group: 'raster', label: 'PNG', sublabel: 'Прозрачный фон' },
  { id: 'jpg', group: 'raster', label: 'JPG', sublabel: 'Скриншот поля' },
];

export default function Export2DModal({
  snapshot,
  tessResult,
  backgroundHex,
  getRasterContext,
  fileBaseName,
  onClose,
}: Export2DModalProps) {
  const isOrtho = snapshot.projectionMode === 'orthographic';
  const defaultW = clampRasterDimension(snapshot.viewportWidth, 1280);
  const defaultH = clampRasterDimension(snapshot.viewportHeight, 720);
  const defaultAspect = defaultW / Math.max(1, defaultH);

  const [format, setFormat] = useState<Export2DFormat>('dxf');
  const [includeSilhouette, setIncludeSilhouette] = useState<boolean>(true);
  const [enableHlr, setEnableHlr] = useState<boolean>(false);
  const [includeHiddenLayer, setIncludeHiddenLayer] = useState<boolean>(false);
  const [rasterPreset, setRasterPreset] = useState<RasterPresetId>('fhd');
  const [customW, setCustomW] = useState<number>(1920);
  const [customH, setCustomH] = useState<number>(
    clampRasterDimension(Math.round(1920 / defaultAspect))
  );
  const [lockAspect, setLockAspect] = useState<boolean>(true);
  const [includeJpgHelpers, setIncludeJpgHelpers] = useState<boolean>(true);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const isVector = format === 'dxf' || format === 'svg';

  const vectorOutput = useMemo(() => {
    if (!tessResult || !isVector) return null;
    const rawHardEdges = getExportableEdges(tessResult);
    const rawSilhouetteEdges = includeSilhouette
      ? extractSilhouetteEdges(tessResult, snapshot.camera)
      : new Float32Array(0);

    let hardEdges = rawHardEdges;
    let silhouetteEdges = rawSilhouetteEdges;
    let hiddenHardEdges: Float32Array | undefined;
    let hiddenSilhouetteEdges: Float32Array | undefined;

    if (enableHlr) {
      const hardSplit = splitEdgesByVisibilityHlr({
        edges: rawHardEdges,
        tessResult,
        camera: snapshot.camera,
      });
      hardEdges = hardSplit.visible;
      if (includeHiddenLayer) {
        hiddenHardEdges = hardSplit.hidden;
      }

      if (rawSilhouetteEdges.length >= 6) {
        const silSplit = splitEdgesByVisibilityHlr({
          edges: rawSilhouetteEdges,
          tessResult,
          camera: snapshot.camera,
        });
        silhouetteEdges = silSplit.visible;
        if (includeHiddenLayer) {
          hiddenSilhouetteEdges = silSplit.hidden;
        }
      }
    }

    return buildLayeredVectorExport2D({
      layers: {
        hardEdges,
        silhouetteEdges,
        hiddenHardEdges,
        hiddenSilhouetteEdges,
      },
      camera: snapshot.camera,
      viewportWidth: snapshot.viewportWidth,
      viewportHeight: snapshot.viewportHeight,
      format: format === 'svg' ? 'svg' : 'dxf',
    });
  }, [
    enableHlr,
    format,
    includeHiddenLayer,
    includeSilhouette,
    isVector,
    snapshot,
    tessResult,
  ]);

  const activeRasterSize = useMemo(() => {
    if (rasterPreset === 'viewport') {
      return { width: defaultW, height: defaultH };
    }
    const found = RASTER_RESOLUTION_PRESETS.find((p) => p.id === rasterPreset);
    if (found) return { width: found.width, height: found.height };
    return {
      width: clampRasterDimension(customW),
      height: clampRasterDimension(customH),
    };
  }, [rasterPreset, defaultW, defaultH, customW, customH]);

  const rasterEstimate = useMemo(() => {
    const rasterFmt = format === 'png' ? 'png' : 'jpg';
    return estimateRasterFileSize(
      activeRasterSize.width,
      activeRasterSize.height,
      rasterFmt
    );
  }, [activeRasterSize.width, activeRasterSize.height, format]);

  const handleSelectPreset = (presetId: RasterPresetId) => {
    setRasterPreset(presetId);
    if (presetId === 'viewport') {
      setCustomW(defaultW);
      setCustomH(defaultH);
    } else {
      const found = RASTER_RESOLUTION_PRESETS.find((p) => p.id === presetId);
      if (found) {
        setCustomW(found.width);
        setCustomH(found.height);
      }
    }
  };

  const handleCustomWidthChange = (raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    const nextW = Math.max(128, Math.min(8192, Math.round(val)));
    setRasterPreset('custom');
    setCustomW(nextW);
    if (lockAspect) {
      setCustomH(clampRasterDimension(Math.round(nextW / defaultAspect)));
    }
  };

  const handleCustomHeightChange = (raw: string) => {
    const val = Number(raw);
    if (!Number.isFinite(val)) return;
    const nextH = Math.max(128, Math.min(8192, Math.round(val)));
    setRasterPreset('custom');
    setCustomH(nextH);
    if (lockAspect) {
      setCustomW(clampRasterDimension(Math.round(nextH * defaultAspect)));
    }
  };

  const handleRunExport = async () => {
    setErrorMsg(null);
    setNotice(null);
    setIsExporting(true);
    const modeTag = isOrtho ? 'ortho-1to1' : 'persp';
    const safeName = fileBaseName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9а-яё_-]+/gi, '-')
      .replace(/^-+|-+$/g, '') || 'ordolab-view';

    try {
      if (format === 'dxf' || format === 'svg') {
        if (!vectorOutput || vectorOutput.segmentCount === 0) {
          throw new Error('В текущем кадре нет линий объекта для 2D-экспорта.');
        }
        triggerTextDownload(
          vectorOutput.content,
          `${safeName}-${modeTag}.${vectorOutput.extension}`,
          vectorOutput.mimeType
        );
        setNotice(
          `Экспортировано ${vectorOutput.segmentCount.toLocaleString('ru-RU')} отрезков в ${vectorOutput.extension.toUpperCase()}.`
        );
      } else {
        const ctx = getRasterContext();
        if (!ctx.scene) {
          throw new Error('3D-сцена недоступна для растрового снимка.');
        }
        const blob = await renderSceneToRasterBlob({
          scene: ctx.scene,
          camera: snapshot.camera,
          format,
          width: activeRasterSize.width,
          height: activeRasterSize.height,
          backgroundHex,
          includeHelpers: format === 'jpg' ? includeJpgHelpers : false,
          helperObjects: ctx.helperObjects,
          toneMapping: ctx.toneMapping,
          toneMappingExposure: ctx.toneMappingExposure,
          fallbackCanvas: ctx.fallbackCanvas,
        });
        const buffer = await blob.arrayBuffer();
        downloadBinaryFile(
          new Uint8Array(buffer),
          `${safeName}-${modeTag}-${activeRasterSize.width}x${activeRasterSize.height}.${format}`,
          format === 'png' ? 'image/png' : 'image/jpeg'
        );
        setNotice(
          `Сохранено ${format.toUpperCase()} (${activeRasterSize.width}×${activeRasterSize.height}, ${(
            blob.size /
            (1024 * 1024)
          ).toFixed(2)} МБ).`
        );
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Не удалось выполнить экспорт 2D-вида.'
      );
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Экспорт 2D"
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-lg border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-neutral-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Camera className="w-4 h-4 text-amber-600 dark:text-amber-400" />
            <h2 className="text-sm font-semibold">Экспорт 2D (текущий вид)</h2>
          </div>
          <button
            type="button"
            aria-label="Закрыть окно экспорта 2D"
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 space-y-4 overflow-y-auto text-xs">
          {/* Active projection snapshot notice */}
          <div
            className={`px-3 py-2 rounded border text-[11px] leading-snug ${
              isOrtho
                ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200'
                : 'border-amber-500/35 bg-amber-500/10 text-amber-900 dark:text-amber-200'
            }`}
          >
            {isOrtho ? (
              <>
                <span className="font-semibold">
                  Снята ортографическая камера (Изометрия / орто-вид):
                </span>{' '}
                векторные файлы (DXF/SVG) будут экспортированы с{' '}
                <span className="font-semibold">точными размерами 1:1 в мм</span>.
              </>
            ) : (
              <>
                <span className="font-semibold">
                  Снята перспективная камера:
                </span>{' '}
                в вектор попадут все линии объекта в текущем экране{' '}
                <span className="font-semibold">без масштаба</span>.
              </>
            )}
          </div>

          {/* Format selector */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-600 dark:text-neutral-300">
              Формат экспорта
            </div>
            <div
              role="group"
              aria-label="Формат экспорта 2D"
              className="grid grid-cols-2 sm:grid-cols-4 gap-1.5"
            >
              {FORMAT_META.map((item) => {
                const active = format === item.id;
                const Icon = item.group === 'vector' ? FileCode2 : ImageIcon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      setFormat(item.id);
                      setNotice(null);
                      setErrorMsg(null);
                    }}
                    className={`p-2 rounded border text-left transition-colors cursor-pointer ${
                      active
                        ? 'border-amber-600 bg-amber-50/70 dark:bg-amber-950/35'
                        : 'border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 font-semibold text-xs">
                      <Icon className="w-3.5 h-3.5 text-slate-500 dark:text-neutral-400" />
                      <span>{item.label}</span>
                    </div>
                    <div className="text-[10px] text-slate-500 dark:text-neutral-400 mt-0.5 leading-tight">
                      {item.sublabel}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Vector summary & layer options */}
          {isVector && (
            <div className="p-3 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-950/70 space-y-2.5 text-[11px]">
              <div className="space-y-1.5">
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeSilhouette}
                    onChange={(e) => {
                      setIncludeSilhouette(e.target.checked);
                      setNotice(null);
                    }}
                    className="accent-amber-600 mt-0.5"
                  />
                  <span>
                    <span className="font-medium">
                      Силуэт кривых тел (слой SILHOUETTE)
                    </span>
                    <span className="block text-[10px] text-slate-500 dark:text-neutral-400">
                      Внешние контуры энтазиса и тел вращения без внутренних граней
                    </span>
                  </span>
                </label>

                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={enableHlr}
                    onChange={(e) => {
                      setEnableHlr(e.target.checked);
                      setNotice(null);
                    }}
                    className="accent-amber-600 mt-0.5"
                  />
                  <span>
                    <span className="font-medium">
                      Скрывать невидимые линии (HLR)
                    </span>
                    <span className="block text-[10px] text-slate-500 dark:text-neutral-400">
                      Отсекает перекрытые рёбра по буферу глубины
                    </span>
                  </span>
                </label>

                {enableHlr && (
                  <label className="flex items-center gap-2 pl-5 cursor-pointer text-[10px] text-slate-600 dark:text-neutral-300">
                    <input
                      type="checkbox"
                      checked={includeHiddenLayer}
                      onChange={(e) => {
                        setIncludeHiddenLayer(e.target.checked);
                        setNotice(null);
                      }}
                      className="accent-amber-600"
                    />
                    <span>Выводить скрытые линии на слой HIDDEN (пунктир)</span>
                  </label>
                )}
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-neutral-800 space-y-1">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-neutral-400">
                    Слой OUTLINE_HARD (рёбра):
                  </span>
                  <span className="font-mono font-medium">
                    {(vectorOutput?.hardSegmentCount ?? 0).toLocaleString('ru-RU')}
                  </span>
                </div>
                {includeSilhouette && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-neutral-400">
                      Слой SILHOUETTE (контуры):
                    </span>
                    <span className="font-mono font-medium">
                      {(vectorOutput?.silhouetteSegmentCount ?? 0).toLocaleString(
                        'ru-RU'
                      )}
                    </span>
                  </div>
                )}
                {enableHlr && includeHiddenLayer && (
                  <div className="flex justify-between gap-2">
                    <span className="text-slate-500 dark:text-neutral-400">
                      Слой HIDDEN (скрытые):
                    </span>
                    <span className="font-mono font-medium">
                      {(vectorOutput?.hiddenSegmentCount ?? 0).toLocaleString(
                        'ru-RU'
                      )}
                    </span>
                  </div>
                )}
                <div className="flex justify-between gap-2 pt-0.5">
                  <span className="text-slate-600 dark:text-neutral-300 font-medium">
                    Всего отрезков в кадре:
                  </span>
                  <span className="font-mono font-semibold">
                    {(vectorOutput?.segmentCount ?? 0).toLocaleString('ru-RU')}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-neutral-400">
                    Габариты чертежа:
                  </span>
                  <span className="font-mono font-medium">
                    {vectorOutput
                      ? isOrtho
                        ? `${vectorOutput.width.toFixed(1)} × ${vectorOutput.height.toFixed(1)} мм`
                        : `${Math.round(vectorOutput.width)} × ${Math.round(vectorOutput.height)} px (б/м)`
                      : '—'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 dark:text-neutral-400">
                    Единицы {format.toUpperCase()}:
                  </span>
                  <span className="font-mono font-medium">
                    {isOrtho
                      ? format === 'dxf'
                        ? 'мм ($INSUNITS=4)'
                        : 'мм (1:1)'
                      : format === 'dxf'
                        ? 'без масштаба ($INSUNITS=0)'
                        : 'экранные px'}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Raster options */}
          {!isVector && (
            <div className="space-y-3 p-3 rounded border border-slate-200 dark:border-neutral-800 bg-slate-50/70 dark:bg-neutral-950/70">
              <div className="space-y-1.5">
                <span className="text-[11px] font-medium text-slate-600 dark:text-neutral-300">
                  Размер изображения
                </span>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    aria-pressed={rasterPreset === 'viewport'}
                    onClick={() => handleSelectPreset('viewport')}
                    className={`px-2 py-1.5 rounded border text-[10px] cursor-pointer text-left ${
                      rasterPreset === 'viewport'
                        ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                        : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                    }`}
                  >
                    <div>Окно 3D</div>
                    <div className="font-mono opacity-75">
                      {defaultW}×{defaultH}
                    </div>
                  </button>
                  {RASTER_RESOLUTION_PRESETS.map((preset) => {
                    const active = rasterPreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => handleSelectPreset(preset.id)}
                        className={`px-2 py-1.5 rounded border text-[10px] cursor-pointer text-left ${
                          active
                            ? 'bg-slate-900 text-white dark:bg-neutral-100 dark:text-neutral-950 border-transparent font-semibold'
                            : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800'
                        }`}
                      >
                        <div>{preset.label.split(' ')[0]}</div>
                        <div className="font-mono opacity-75">
                          {preset.width}×{preset.height}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Custom dimensions */}
              <div className="flex items-end gap-2">
                <label className="flex-1 space-y-0.5 text-[11px]">
                  <span className="text-[10px] text-slate-500 dark:text-neutral-400">
                    Ширина (px)
                  </span>
                  <input
                    type="number"
                    aria-label="Ширина изображения (px)"
                    min={128}
                    max={8192}
                    step={16}
                    value={activeRasterSize.width}
                    onChange={(e) => handleCustomWidthChange(e.target.value)}
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-mono text-xs"
                  />
                </label>
                <button
                  type="button"
                  aria-label="Сохранять пропорции"
                  aria-pressed={lockAspect}
                  title={
                    lockAspect
                      ? 'Пропорции заблокированы'
                      : 'Свободные пропорции'
                  }
                  onClick={() => setLockAspect((v) => !v)}
                  className="p-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  {lockAspect ? (
                    <Lock className="w-3.5 h-3.5 text-amber-600" />
                  ) : (
                    <Unlock className="w-3.5 h-3.5 text-slate-400" />
                  )}
                </button>
                <label className="flex-1 space-y-0.5 text-[11px]">
                  <span className="text-[10px] text-slate-500 dark:text-neutral-400">
                    Высота (px)
                  </span>
                  <input
                    type="number"
                    aria-label="Высота изображения (px)"
                    min={128}
                    max={8192}
                    step={16}
                    value={activeRasterSize.height}
                    onChange={(e) => handleCustomHeightChange(e.target.value)}
                    className="w-full px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-mono text-xs"
                  />
                </label>
              </div>

              {format === 'jpg' ? (
                <label className="flex items-center gap-2 text-[11px] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeJpgHelpers}
                    onChange={(e) => setIncludeJpgHelpers(e.target.checked)}
                    className="accent-amber-600"
                  />
                  <span>Включать сетку, оси и фон (как в рабочем поле)</span>
                </label>
              ) : (
                <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                  Фон, сетка и оси скрываются — экспортируется только объект (и
                  линии обводки, если включены) на прозрачном фоне.
                </p>
              )}

              {/* Estimated file weight */}
              <div className="pt-2 border-t border-slate-200 dark:border-neutral-800 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-600 dark:text-neutral-300">
                  Ориентировочный вес ({rasterEstimate.megapixels.toFixed(1)} Мп):
                </span>
                <span
                  aria-label="Ориентировочный вес файла"
                  className="font-mono font-semibold text-slate-900 dark:text-neutral-100"
                >
                  {formatEstimatedMb(rasterEstimate.estimatedBytes)}
                </span>
              </div>
            </div>
          )}

          {notice && (
            <div className="px-2.5 py-1.5 rounded border border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200 text-[11px] flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{notice}</span>
            </div>
          )}

          {errorMsg && (
            <div className="px-2.5 py-1.5 rounded border border-red-500/35 bg-red-500/10 text-red-700 dark:text-red-300 text-[11px]">
              {errorMsg}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-neutral-800 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded border border-slate-300 dark:border-neutral-700 text-xs hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            Закрыть
          </button>
          <button
            type="button"
            disabled={isExporting || (isVector && !vectorOutput?.segmentCount)}
            onClick={() => void handleRunExport()}
            className="px-3.5 py-1.5 rounded bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {isExporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5" />
            )}
            <span>Скачать .{format}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
