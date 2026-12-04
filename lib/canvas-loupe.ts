export interface CanvasLoupeState {
  worldX: number;
  worldY: number;
  boxLeft: number;
  boxTop: number;
  scaleMultiplier: number;
}

export const LOUPE_SIZE_PX = 248;
export const LOUPE_PADDING_PX = 8;
export const LOUPE_DEFAULT_SCALE = 5;
export const LOUPE_MIN_SCALE = 2;
export const LOUPE_MAX_SCALE = 16;

export function isLoupeToggleHotkey(e: {
  key: string;
  code?: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  if (e.code === 'KeyL') return true;
  const lower = e.key.toLowerCase();
  return lower === 'l' || lower === 'д';
}

export function clampLoupeBoxPosition(
  screenX: number,
  screenY: number,
  viewportSize: { w: number; h: number },
  size = LOUPE_SIZE_PX,
  padding = LOUPE_PADDING_PX
): { left: number; top: number } {
  const maxLeft = Math.max(padding, viewportSize.w - size - padding);
  const maxTop = Math.max(padding, viewportSize.h - size - padding);
  const left = Math.min(
    maxLeft,
    Math.max(padding, Math.round(screenX - size / 2))
  );
  const top = Math.min(
    maxTop,
    Math.max(padding, Math.round(screenY - size / 2))
  );
  return { left, top };
}

export function createCanvasLoupeState({
  cursorScreen,
  pan,
  zoom,
  viewportSize,
  scaleMultiplier = LOUPE_DEFAULT_SCALE,
  size = LOUPE_SIZE_PX,
}: {
  cursorScreen: { x: number; y: number } | null;
  pan: { x: number; y: number };
  zoom: number;
  viewportSize: { w: number; h: number };
  scaleMultiplier?: number;
  size?: number;
}): CanvasLoupeState {
  const safeZoom = Math.max(0.01, zoom);
  const sx = cursorScreen?.x ?? viewportSize.w / 2;
  const sy = cursorScreen?.y ?? viewportSize.h / 2;
  const worldX = (sx - pan.x) / safeZoom;
  const worldY = (sy - pan.y) / safeZoom;
  const { left, top } = clampLoupeBoxPosition(sx, sy, viewportSize, size);
  const clampedScale = Math.min(
    LOUPE_MAX_SCALE,
    Math.max(LOUPE_MIN_SCALE, scaleMultiplier)
  );
  return {
    worldX,
    worldY,
    boxLeft: left,
    boxTop: top,
    scaleMultiplier: clampedScale,
  };
}

export function stepLoupeScaleMultiplier(
  current: number,
  deltaY: number
): number {
  const factor = deltaY < 0 ? 1.25 : 1 / 1.25;
  const next = Math.round(current * factor * 10) / 10;
  return Math.min(LOUPE_MAX_SCALE, Math.max(LOUPE_MIN_SCALE, next));
}

export function computeLoupeTransform({
  loupe,
  zoom,
  size = LOUPE_SIZE_PX,
}: {
  loupe: Pick<CanvasLoupeState, 'worldX' | 'worldY' | 'scaleMultiplier'>;
  zoom: number;
  size?: number;
}) {
  const loupeZoom = Math.max(0.02, zoom * loupe.scaleMultiplier);
  const halfWorld = size / (2 * loupeZoom);
  const translateX = size / 2 - loupe.worldX * loupeZoom;
  const translateY = size / 2 - loupe.worldY * loupeZoom;
  return {
    loupeZoom,
    translateX,
    translateY,
    worldLeft: loupe.worldX - halfWorld,
    worldRight: loupe.worldX + halfWorld,
    worldTop: loupe.worldY - halfWorld,
    worldBottom: loupe.worldY + halfWorld,
  };
}

export function sampleLoupeGridLines(
  step: number,
  minVal: number,
  maxVal: number,
  maxCount = 60
): number[] {
  if (!(step > 0) || !Number.isFinite(step)) return [];
  const start = Math.floor(minVal / step) * step;
  const end = Math.ceil(maxVal / step) * step;
  const count = Math.ceil((end - start) / step);
  if (count > maxCount) return [];
  const lines: number[] = [];
  for (let i = 0; i <= count; i++) {
    lines.push(start + i * step);
  }
  return lines;
}
