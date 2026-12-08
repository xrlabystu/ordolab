import test from 'node:test';
import assert from 'node:assert/strict';
import { DXFBuilder, type ConstructorElement } from '../lib/cad-engine';
import {
  applyTagToSelectedElements,
  collectSelectedEndpointMarkers,
  collectUsedTags,
  deepCloneElement,
  elementOrDescendantMatchesTag,
  flattenCompiledLeaves,
  groupSiblingsInTree,
  serializeElementsToPartsJson,
  serializeGroupForLibrary,
} from '../lib/element-tree';
import {
  DEFAULT_ELEMENT_TAGS,
  DEFAULT_PARTS_DATASET,
  sanitizeTag,
  validatePartsDatasetInput,
} from '../lib/parts-library';

test('Tags: collectUsedTags, filtering, cloning, and JSON round-trip preserve element and group tags', () => {
  const leafWithTag: ConstructorElement = {
    id: 'leaf-1',
    name: 'kabluchok',
    args: { width: ['part', '*', 2], height: ['part', '*', 3] },
    tag: 'плинт',
  };
  const nestedLeaf: ConstructorElement = {
    id: 'leaf-2',
    name: 'polochka',
    args: { length: ['part', '*', 1] },
    tag: 'шейка',
  };
  const group: ConstructorElement = {
    id: 'grp-1',
    name: 'baza_group',
    label: 'База',
    args: { part: 'part' },
    isGroup: true,
    groupLevel: 1,
    tag: 'база',
    children: [nestedLeaf],
  };

  const tree: ConstructorElement[] = [leafWithTag, group];

  assert.deepEqual(collectUsedTags(tree), ['плинт', 'база', 'шейка']);
  assert.equal(elementOrDescendantMatchesTag(group, 'шейка'), true);
  assert.equal(elementOrDescendantMatchesTag(group, 'база'), true);
  assert.equal(elementOrDescendantMatchesTag(leafWithTag, 'база'), false);

  let seq = 0;
  const cloned = deepCloneElement(group, () => `clone-${++seq}`);
  assert.equal(cloned.tag, 'база');
  assert.equal(cloned.children?.[0]?.tag, 'шейка');

  const serialized = serializeElementsToPartsJson(tree, 'test_profile', 'Тест');
  const validated = validatePartsDatasetInput(serialized);
  assert.equal(validated.ok, true);
  if (validated.ok) {
    assert.equal(validated.dataset.test_profile.parts[0]?.tag, 'плинт');
    assert.equal(validated.dataset.baza.tag, 'база');
    assert.equal(validated.dataset.baza.parts[0]?.tag, 'шейка');
  }

  const groupSaved = serializeGroupForLibrary(group, {});
  assert.equal(groupSaved.entries[groupSaved.rootKey]?.tag, 'база');
  assert.equal(sanitizeTag('   '), undefined);
});

test('Tags: DEFAULT_ELEMENT_TAGS exposes the 12 default architectural tags intact', () => {
  assert.deepEqual(DEFAULT_ELEMENT_TAGS, [
    'Антаблемент',
    'Архитрав',
    'Фриз',
    'Карниз',
    'Колонна',
    'Фуст',
    'База колонны',
    'Капитель',
    'Пьедестал',
    'Стул пьедестала',
    'Карниз пьедестала',
    'База пьедестала',
  ]);
  for (const tag of DEFAULT_ELEMENT_TAGS) {
    assert.equal(sanitizeTag(tag), tag);
  }
});

test('Tags: applyTagToSelectedElements preserves constituent tags when tagging a group and supports shared tags', () => {
  const tree: ConstructorElement[] = [
    { id: 'el-1', name: 'polochka', args: { length: 2 }, tag: 'Старый 1' },
    { id: 'el-2', name: 'line', args: { width: -0.5, height: 0 }, tag: 'Старый 2' },
    {
      id: 'grp-collapsed',
      name: 'g1',
      label: 'Группа 1',
      args: { part: 'part' },
      isGroup: true,
      groupLevel: 1,
      collapsed: true,
      tag: 'Старый группы',
      children: [
        { id: 'c-1', name: 'polochka', args: { length: 1 }, tag: 'Гусек' },
        { id: 'c-2', name: 'val', args: { height: 2 }, tag: 'Полочка' },
      ],
    },
    {
      id: 'grp-expanded',
      name: 'g2',
      label: 'Группа 2',
      args: { part: 'part' },
      isGroup: true,
      groupLevel: 2,
      collapsed: false,
      tag: 'Антаблемент',
      children: [
        { id: 'e-1', name: 'polochka', args: { length: 1 }, tag: 'Старый E1' },
        { id: 'e-2', name: 'polochka', args: { length: 2 }, tag: 'Старый E2' },
      ],
    },
    { id: 'untouched', name: 'polochka', args: { length: 3 }, tag: 'Не трогать' },
  ];

  // Selecting multiple leaves, a group, and all leaves of another group:
  // - multiple elements can share the same tag ('Карниз')
  // - tagging 'grp-collapsed' does NOT strip or change 'c-1'/'c-2' tags
  // - tagging all leaves ('e-1', 'e-2') does NOT strip parent group's 'Антаблемент' tag
  const updated = applyTagToSelectedElements(
    tree,
    ['el-1', 'el-2', 'grp-collapsed', 'e-1', 'e-2'],
    'Карниз'
  );

  assert.equal(updated[0].tag, 'Карниз');
  assert.equal(updated[1].tag, 'Карниз');
  assert.equal(updated[2].tag, 'Карниз');
  assert.equal(updated[2].children?.[0]?.tag, 'Гусек');
  assert.equal(updated[2].children?.[1]?.tag, 'Полочка');
  assert.equal(updated[3].tag, 'Антаблемент');
  assert.equal(updated[3].children?.[0]?.tag, 'Карниз');
  assert.equal(updated[3].children?.[1]?.tag, 'Карниз');
  assert.equal(updated[4].tag, 'Не трогать');
  assert.deepEqual(collectUsedTags(updated), [
    'Карниз',
    'Гусек',
    'Полочка',
    'Антаблемент',
    'Не трогать',
  ]);

  // Clearing a group's tag removes only the group's own tag, keeping constituent tags intact
  const clearedGroup = applyTagToSelectedElements(updated, ['grp-collapsed'], '');
  assert.equal(clearedGroup[2].tag, undefined);
  assert.equal(clearedGroup[2].children?.[0]?.tag, 'Гусек');
  assert.equal(clearedGroup[2].children?.[1]?.tag, 'Полочка');
});

test('Tags: grouping elements across level 0/1/2 and naming + tagging the group preserves inner tags', () => {
  const base: ConstructorElement[] = [
    { id: 'a1', name: 'polochka', args: { length: 1 }, tag: 'Вал' },
    { id: 'a2', name: 'val', args: { height: 2 }, tag: 'Вал' },
    { id: 'a3', name: 'polochka', args: { length: 3 }, tag: 'Фриз' },
  ];

  for (const level of [0, 1, 2] as const) {
    let seq = 0;
    const grouped = groupSiblingsInTree(
      base,
      null,
      ['a1', 'a2'],
      level,
      `Узел L${level}`,
      () => `grp-${level}-${++seq}`
    );
    const tagged = applyTagToSelectedElements(grouped, [`grp-${level}-1`], 'Карниз');

    assert.equal(tagged[0].isGroup, true);
    assert.equal(tagged[0].groupLevel, level);
    assert.equal(tagged[0].label, `Узел L${level}`);
    assert.equal(tagged[0].tag, 'Карниз');
    assert.equal(tagged[0].children?.[0]?.tag, 'Вал');
    assert.equal(tagged[0].children?.[1]?.tag, 'Вал');
    assert.equal(tagged[1]?.tag, 'Фриз');
  }
});

test('Selection markers: hides start/end dots when nothing is selected and renders start/end points for selected elements or groups without duplicates', () => {
  const tree: ConstructorElement[] = [
    { id: 'el-1', name: 'polochka', args: { length: ['part', '*', 2] } },
    {
      id: 'grp-1',
      name: 'g1',
      label: 'Группа',
      args: { part: 'part' },
      isGroup: true,
      groupLevel: 1,
      children: [
        { id: 'el-2', name: 'quarter_val_top', args: { height: ['part', '*', 3] } },
        { id: 'el-3', name: 'polochka', args: { length: ['part', '*', 4] } },
      ],
    },
    { id: 'el-4', name: 'polochka', args: { length: ['part', '*', 5] } },
  ];

  const compiled = new DXFBuilder(DEFAULT_PARTS_DATASET).compileProfile(tree, {
    partMm: 10,
    startXParts: 10,
    close: false,
  });
  const leaves = flattenCompiledLeaves(compiled.items);

  // Unselected -> strict drawing with 0 start/end dots
  assert.deepEqual(collectSelectedEndpointMarkers(leaves, null, []), []);

  // Single middle element selected -> both its start and end markers
  const singleMiddle = collectSelectedEndpointMarkers(leaves, 'el-2', []);
  assert.equal(singleMiddle.length, 2);
  assert.equal(singleMiddle[0].kind, 'start');
  assert.deepEqual({ x: singleMiddle[0].x, y: singleMiddle[0].y }, leaves[1].leaf.start);
  assert.equal(singleMiddle[1].kind, 'end');
  assert.deepEqual({ x: singleMiddle[1].x, y: singleMiddle[1].y }, leaves[1].leaf.end);

  // Group selected -> start of first child + ends of both children (no duplicate at shared junction)
  const groupMarkers = collectSelectedEndpointMarkers(leaves, 'grp-1', []);
  assert.equal(groupMarkers.length, 3);
  assert.equal(groupMarkers[0].key, 'start-el-2');
  assert.equal(groupMarkers[1].key, 'end-el-2');
  assert.equal(groupMarkers[2].key, 'end-el-3');
});

