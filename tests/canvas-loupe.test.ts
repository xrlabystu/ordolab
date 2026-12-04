import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOUPE_DEFAULT_SCALE,
  LOUPE_MAX_SCALE,
  LOUPE_MIN_SCALE,
  LOUPE_SIZE_PX,
  clampLoupeBoxPosition,
  computeLoupeTransform,
  createCanvasLoupeState,
  isLoupeToggleHotkey,
  sampleLoupeGridLines,
  stepLoupeScaleMultiplier,
} from '../lib/canvas-loupe';

describe('canvas loupe helpers', () => {
  it('recognizes both Latin "l" and Cyrillic "д" hotkeys without modifiers', () => {
    assert.equal(isLoupeToggleHotkey({ key: 'l', code: 'KeyL' }), true);
    assert.equal(isLoupeToggleHotkey({ key: 'L', code: 'KeyL' }), true);
    assert.equal(isLoupeToggleHotkey({ key: 'д', code: 'KeyL' }), true);
    assert.equal(isLoupeToggleHotkey({ key: 'Д', code: 'KeyL' }), true);
    assert.equal(isLoupeToggleHotkey({ key: 'д' }), true);
    assert.equal(
      isLoupeToggleHotkey({ key: 'l', code: 'KeyL', ctrlKey: true }),
      false
    );
    assert.equal(
      isLoupeToggleHotkey({ key: 'д', altKey: true }),
      false
    );
    assert.equal(isLoupeToggleHotkey({ key: 'a', code: 'KeyA' }), false);
  });

  it('captures cursor world coordinates and centers loupe box at cursor', () => {
    const loupe = createCanvasLoupeState({
      cursorScreen: { x: 400, y: 300 },
      pan: { x: 100, y: 50 },
      zoom: 2,
      viewportSize: { w: 900, h: 700 },
    });

    assert.equal(loupe.worldX, 150);
    assert.equal(loupe.worldY, 125);
    assert.equal(loupe.scaleMultiplier, LOUPE_DEFAULT_SCALE);
    assert.equal(loupe.boxLeft, 400 - LOUPE_SIZE_PX / 2);
    assert.equal(loupe.boxTop, 300 - LOUPE_SIZE_PX / 2);
  });

  it('clamps loupe square within canvas edges when cursor is near boundary', () => {
    const topLeft = clampLoupeBoxPosition(10, 12, { w: 800, h: 600 });
    assert.equal(topLeft.left, 8);
    assert.equal(topLeft.top, 8);

    const bottomRight = clampLoupeBoxPosition(795, 595, { w: 800, h: 600 });
    assert.equal(bottomRight.left, 800 - LOUPE_SIZE_PX - 8);
    assert.equal(bottomRight.top, 600 - LOUPE_SIZE_PX - 8);
  });

  it('maps anchored world coordinates directly to loupe center', () => {
    const loupe = createCanvasLoupeState({
      cursorScreen: { x: 350, y: 240 },
      pan: { x: 50, y: 40 },
      zoom: 2,
      viewportSize: { w: 900, h: 700 },
      scaleMultiplier: 6,
    });
    const tf = computeLoupeTransform({ loupe, zoom: 2 });

    assert.equal(tf.loupeZoom, 12);
    const centerScreenX = tf.translateX + loupe.worldX * tf.loupeZoom;
    const centerScreenY = tf.translateY + loupe.worldY * tf.loupeZoom;
    assert.ok(Math.abs(centerScreenX - LOUPE_SIZE_PX / 2) < 1e-6);
    assert.ok(Math.abs(centerScreenY - LOUPE_SIZE_PX / 2) < 1e-6);
  });

  it('clamps scale multiplier step and samples bounded grid lines', () => {
    let scale = LOUPE_DEFAULT_SCALE;
    for (let i = 0; i < 20; i++) scale = stepLoupeScaleMultiplier(scale, -100);
    assert.equal(scale, LOUPE_MAX_SCALE);

    for (let i = 0; i < 30; i++) scale = stepLoupeScaleMultiplier(scale, 100);
    assert.equal(scale, LOUPE_MIN_SCALE);

    const lines = sampleLoupeGridLines(10, -15, 25, 20);
    assert.deepEqual(lines, [-20, -10, 0, 10, 20, 30]);
    assert.deepEqual(sampleLoupeGridLines(1, 0, 1000, 20), []);
  });
});
