import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConstructorElement } from '../lib/cad-engine';
import {
  collectUsedTags,
  deepCloneElement,
  elementOrDescendantMatchesTag,
  serializeElementsToPartsJson,
  serializeGroupForLibrary,
} from '../lib/element-tree';
import {
  DEFAULT_ELEMENT_TAGS,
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
