export type ParamExpr =
  | number
  | string
  | [ParamExpr, '+' | '-' | '*' | '/', ParamExpr];

export interface SourceUrlEntry {
  url: string;
  description?: string;
}

export interface PrintedEditionInfo {
  title?: string;
  subtitle?: string;
  responsibility?: string;
  edition?: string;
  publication?: string;
  extent?: string;
  pages?: string;
}

export interface ElementSourceInfo {
  urls?: SourceUrlEntry[];
  printed?: PrintedEditionInfo;
}

export interface PartCall {
  name: string;
  args: Record<string, ParamExpr | boolean>;
  tag?: string;
  source?: ElementSourceInfo;
}

export interface PrimitiveLibraryMeta {
  startOffset?: { dx: number; dy: number };
  endOffset?: { dx: number; dy: number };
  solvedParams?: Record<string, number | boolean>;
  constructionDescription?: string;
}

export interface LibraryAnchorSettings {
  startXParts: number;
  startXMm?: number;
  elementId?: string | null;
  elementName?: string | null;
  edge?: 'start' | 'end' | null;
  stopIndex?: number | null;
  leafIndex?: number | null;
  xMm?: number;
  yMm?: number;
  offsetFromTopMm?: number;
  offsetFromTopParts?: number;
}

export interface LibraryDrawingSettings {
  moduleParts: 12 | 18;
  partMm: number;
  moduleMm?: number;
  scaleSizeTarget?: 'part' | 'module';
  anchorPoint?: LibraryAnchorSettings;
}

export interface LibraryNode {
  level: number;
  label?: string;
  tag?: string;
  description?: string;
  section?: string;
  differentiatingFeature?: string;
  methodId?: string;
  methodVersion?: string;
  semanticTermId?: string;
  primitiveMeta?: PrimitiveLibraryMeta;
  drawingSettings?: LibraryDrawingSettings;
  source?: ElementSourceInfo;
  args: string[];
  parts: PartCall[];
}

export function sanitizeTag(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim().slice(0, 48);
  return trimmed || undefined;
}

export const DEFAULT_ELEMENT_TAGS = [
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
] as const;

export type PartsDataset = Record<string, LibraryNode>;

const PRINTED_FIELD_KEYS = [
  'title',
  'subtitle',
  'responsibility',
  'edition',
  'publication',
  'extent',
  'pages',
] as const;

export const PRINTED_EDITION_FIELDS: Array<{
  key: keyof PrintedEditionInfo;
  label: string;
  placeholder: string;
}> = [
  {
    key: 'title',
    label: 'Основное заглавие',
    placeholder: 'Название книги / альбома',
  },
  {
    key: 'subtitle',
    label: 'Сведения, относящиеся к заглавию',
    placeholder: 'Подзаголовок, тип издания в квадратных скобках, если нужно',
  },
  {
    key: 'responsibility',
    label: 'Сведения об ответственности',
    placeholder: 'Автор, редактор, составитель; для сборника — под редакцией',
  },
  {
    key: 'edition',
    label: 'Издание',
    placeholder: 'Если это не первое издание',
  },
  {
    key: 'publication',
    label: 'Выходные данные',
    placeholder: 'Место издания, издательство, год',
  },
  {
    key: 'extent',
    label: 'Объём',
    placeholder: 'Общее количество страниц',
  },
  {
    key: 'pages',
    label: 'Страница',
    placeholder: 'Диапазон страниц / номер рисунка',
  },
];

export function sanitizeSourceInfo(raw: unknown): ElementSourceInfo | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;

  const urls: SourceUrlEntry[] = [];
  if (Array.isArray(obj.urls)) {
    for (const item of obj.urls) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const entry = item as Record<string, unknown>;
      const url = typeof entry.url === 'string' ? entry.url.trim() : '';
      const description =
        typeof entry.description === 'string'
          ? entry.description.trim().slice(0, 500)
          : '';
      if (!url && !description) continue;
      urls.push({
        url,
        ...(description ? { description } : {}),
      });
    }
  }

  const printed: PrintedEditionInfo = {};
  if (obj.printed && typeof obj.printed === 'object' && !Array.isArray(obj.printed)) {
    const rawPrinted = obj.printed as Record<string, unknown>;
    for (const key of PRINTED_FIELD_KEYS) {
      const val =
        typeof rawPrinted[key] === 'string'
          ? rawPrinted[key].trim().slice(0, 150)
          : '';
      if (val) {
        printed[key] = val;
      }
    }
  }

  const hasUrls = urls.length > 0;
  const hasPrinted = Object.keys(printed).length > 0;
  if (!hasUrls && !hasPrinted) return undefined;

  return {
    ...(hasUrls ? { urls } : {}),
    ...(hasPrinted ? { printed } : {}),
  };
}

const CYRILLIC_TO_LATIN: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  д: 'd',
  е: 'e',
  ё: 'yo',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'y',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'kh',
  ц: 'ts',
  ч: 'ch',
  ш: 'sh',
  щ: 'shch',
  ъ: '',
  ы: 'y',
  ь: '',
  э: 'e',
  ю: 'yu',
  я: 'ya',
};

export function sanitizeDatasetKey(raw: string, fallback: string): string {
  const transliterated = Array.from(raw.trim().toLowerCase())
    .map((ch) => (ch in CYRILLIC_TO_LATIN ? CYRILLIC_TO_LATIN[ch] : ch))
    .join('');

  const cleaned = transliterated
    .replace(/[^a-z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return cleaned || fallback;
}

export const DRAWING_SETTINGS_KEY = 'drawingSettings' as const;

export function sanitizeDrawingSettings(
  raw: unknown
): LibraryDrawingSettings | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;

  const moduleParts: 12 | 18 = obj.moduleParts === 18 ? 18 : 12;
  const rawPartMm =
    typeof obj.partMm === 'number' &&
    Number.isFinite(obj.partMm) &&
    obj.partMm > 0
      ? obj.partMm
      : undefined;
  const rawModuleMm =
    typeof obj.moduleMm === 'number' &&
    Number.isFinite(obj.moduleMm) &&
    obj.moduleMm > 0
      ? obj.moduleMm
      : undefined;
  const partMm =
    rawPartMm ??
    (rawModuleMm !== undefined ? rawModuleMm / moduleParts : undefined);
  if (partMm === undefined || !(partMm > 0)) return undefined;

  const scaleSizeTarget =
    obj.scaleSizeTarget === 'module'
      ? 'module'
      : obj.scaleSizeTarget === 'part'
        ? 'part'
        : undefined;

  let anchorPoint: LibraryAnchorSettings | undefined;
  if (
    obj.anchorPoint &&
    typeof obj.anchorPoint === 'object' &&
    !Array.isArray(obj.anchorPoint)
  ) {
    const ap = obj.anchorPoint as Record<string, unknown>;
    const startXParts =
      typeof ap.startXParts === 'number' && Number.isFinite(ap.startXParts)
        ? ap.startXParts
        : typeof ap.startXMm === 'number' && Number.isFinite(ap.startXMm)
          ? ap.startXMm / partMm
          : 0;
    const edge =
      ap.edge === 'start' || ap.edge === 'end' ? ap.edge : null;
    const stopIndex =
      typeof ap.stopIndex === 'number' &&
      Number.isInteger(ap.stopIndex) &&
      ap.stopIndex >= 0
        ? ap.stopIndex
        : null;
    const leafIndex =
      typeof ap.leafIndex === 'number' &&
      Number.isInteger(ap.leafIndex) &&
      ap.leafIndex >= 0
        ? ap.leafIndex
        : null;
    const elementName =
      typeof ap.elementName === 'string' && ap.elementName.trim()
        ? ap.elementName.trim()
        : null;
    const elementId =
      typeof ap.elementId === 'string' && ap.elementId.trim()
        ? ap.elementId.trim()
        : null;

    anchorPoint = {
      startXParts,
      ...(typeof ap.startXMm === 'number' && Number.isFinite(ap.startXMm)
        ? { startXMm: ap.startXMm }
        : {}),
      ...(elementId !== null ? { elementId } : {}),
      ...(elementName !== null ? { elementName } : {}),
      edge,
      stopIndex,
      leafIndex,
      ...(typeof ap.xMm === 'number' && Number.isFinite(ap.xMm)
        ? { xMm: ap.xMm }
        : {}),
      ...(typeof ap.yMm === 'number' && Number.isFinite(ap.yMm)
        ? { yMm: ap.yMm }
        : {}),
      ...(typeof ap.offsetFromTopMm === 'number' &&
      Number.isFinite(ap.offsetFromTopMm)
        ? { offsetFromTopMm: ap.offsetFromTopMm }
        : {}),
      ...(typeof ap.offsetFromTopParts === 'number' &&
      Number.isFinite(ap.offsetFromTopParts)
        ? { offsetFromTopParts: ap.offsetFromTopParts }
        : {}),
    };
  }

  return {
    moduleParts,
    partMm,
    ...(rawModuleMm !== undefined ? { moduleMm: rawModuleMm } : {}),
    ...(scaleSizeTarget ? { scaleSizeTarget } : {}),
    ...(anchorPoint ? { anchorPoint } : {}),
  };
}

export function validatePartsDatasetInput(
  body: unknown
): { ok: true; dataset: PartsDataset } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: 'Ожидается JSON-объект в формате parts.json' };
  }

  const topLevelSettings = sanitizeDrawingSettings(
    (body as Record<string, unknown>)[DRAWING_SETTINGS_KEY]
  );

  const validated: PartsDataset = {};
  for (const [key, node] of Object.entries(body)) {
    if (!key || typeof node !== 'object' || node === null) continue;
    if (key === DRAWING_SETTINGS_KEY && !Array.isArray(node)) continue;
    const candidate = node as Record<string, unknown>;
    if (
      typeof candidate.level !== 'number' ||
      !Array.isArray(candidate.args) ||
      !Array.isArray(candidate.parts)
    ) {
      return {
        ok: false,
        error: `Некорректная структура узла "${key}": требуются level, args и parts`,
      };
    }

    const customSection =
      typeof candidate.section === 'string' && candidate.section.trim()
        ? candidate.section.trim()
        : typeof candidate.category === 'string' && candidate.category.trim()
          ? candidate.category.trim()
          : undefined;

    const sanitizedSource = sanitizeSourceInfo(candidate.source);
    const sanitizedNodeTag = sanitizeTag(candidate.tag);
    const differentiatingFeature =
      typeof candidate.differentiatingFeature === 'string' &&
      candidate.differentiatingFeature.trim()
        ? candidate.differentiatingFeature.trim()
        : undefined;
    const methodId =
      typeof candidate.methodId === 'string' && candidate.methodId.trim()
        ? candidate.methodId.trim()
        : undefined;
    const methodVersion =
      typeof candidate.methodVersion === 'string' &&
      candidate.methodVersion.trim()
        ? candidate.methodVersion.trim()
        : undefined;
    const semanticTermId =
      typeof candidate.semanticTermId === 'string' &&
      candidate.semanticTermId.trim()
        ? candidate.semanticTermId.trim()
        : undefined;
    const primitiveMeta =
      candidate.primitiveMeta &&
      typeof candidate.primitiveMeta === 'object' &&
      !Array.isArray(candidate.primitiveMeta)
        ? (candidate.primitiveMeta as PrimitiveLibraryMeta)
        : undefined;

    const nodeDrawingSettings = sanitizeDrawingSettings(candidate.drawingSettings);

    validated[key] = {
      level: candidate.level,
      label: typeof candidate.label === 'string' ? candidate.label : key,
      ...(sanitizedNodeTag ? { tag: sanitizedNodeTag } : {}),
      description:
        typeof candidate.description === 'string' ? candidate.description : undefined,
      ...(customSection ? { section: customSection } : {}),
      ...(differentiatingFeature ? { differentiatingFeature } : {}),
      ...(methodId ? { methodId } : {}),
      ...(methodVersion ? { methodVersion } : {}),
      ...(semanticTermId ? { semanticTermId } : {}),
      ...(primitiveMeta ? { primitiveMeta } : {}),
      ...(nodeDrawingSettings ? { drawingSettings: nodeDrawingSettings } : {}),
      ...(sanitizedSource ? { source: sanitizedSource } : {}),
      args: candidate.args.map(String),
      parts: candidate.parts.map((p) => {
        const item = p as Record<string, unknown>;
        const partSource = sanitizeSourceInfo(item.source);
        const partTag = sanitizeTag(item.tag);
        return {
          name: String(item.name ?? ''),
          args:
            item.args && typeof item.args === 'object'
              ? (item.args as Record<string, ParamExpr | boolean>)
              : {},
          ...(partTag ? { tag: partTag } : {}),
          ...(partSource ? { source: partSource } : {}),
        };
      }),
    };
  }

  const visitState = new Map<string, 1 | 2>();
  const findCycle = (nodeKey: string): string | null => {
    const state = visitState.get(nodeKey);
    if (state === 1) return nodeKey;
    if (state === 2) return null;
    visitState.set(nodeKey, 1);
    const node = validated[nodeKey];
    if (node) {
      for (const part of node.parts) {
        if (part.name && part.name in validated) {
          const hit = findCycle(part.name);
          if (hit) return hit;
        }
      }
    }
    visitState.set(nodeKey, 2);
    return null;
  };

  for (const key of Object.keys(validated)) {
    const cycleKey = findCycle(key);
    if (cycleKey) {
      return {
        ok: false,
        error: `Обнаружена циклическая ссылка в узле "${cycleKey}": элемент не может ссылаться сам на себя`,
      };
    }
  }

  if (topLevelSettings) {
    const referencedKeys = new Set<string>();
    for (const node of Object.values(validated)) {
      for (const part of node.parts) {
        if (part.name && part.name in validated) {
          referencedKeys.add(part.name);
        }
      }
    }
    const allKeys = Object.keys(validated);
    const rootKeys = allKeys.filter((k) => !referencedKeys.has(k));
    const targets = rootKeys.length > 0 ? rootKeys : allKeys;
    for (const targetKey of targets) {
      if (!validated[targetKey].drawingSettings) {
        validated[targetKey] = {
          ...validated[targetKey],
          drawingSettings: topLevelSettings,
        };
      }
    }
  }

  return { ok: true, dataset: validated };
}

export function normalizeSingleOrDatasetJson(
  parsed: unknown,
  fileName: string
): unknown {
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (
      typeof obj.level === 'number' &&
      Array.isArray(obj.args) &&
      Array.isArray(obj.parts)
    ) {
      const baseName =
        fileName
          .replace(/\.json$/i, '')
          .split(/[\\/]/)
          .pop() || 'imported_part';
      const cleanKey = sanitizeDatasetKey(baseName, 'imported_part');
      return { [cleanKey]: obj };
    }
  }
  return parsed;
}

export interface BasePrimitiveSpec {
  name: string;
  label: string;
  description: string;
  args: {
    key: string;
    label: string;
    type: 'number' | 'quarter' | 'boolean' | 'integer';
    defaultValue: number | boolean;
    step?: number;
  }[];
}

export const BASE_PRIMITIVES: BasePrimitiveSpec[] = [
  {
    name: 'line',
    label: 'Отрезок / Уступ (line)',
    description: 'Прямой сегмент; при height = 0 формирует горизонтальный уступ',
    args: [
      { key: 'width', label: 'width (ΔX)', type: 'number', defaultValue: 1, step: 0.5 },
      { key: 'height', label: 'height (ΔY)', type: 'number', defaultValue: 0, step: 0.5 },
    ],
  },
  {
    name: 'quart_arc',
    label: 'Четверть дуги (quart_arc)',
    description: 'Четверть окружности или эллипса по номеру четверти (1–4)',
    args: [
      { key: 'width', label: 'width (Rx)', type: 'number', defaultValue: 2, step: 0.5 },
      { key: 'height', label: 'height (Ry)', type: 'number', defaultValue: 2, step: 0.5 },
      { key: 'quarter', label: 'quarter (1–4)', type: 'quarter', defaultValue: 1 },
      { key: 'left', label: 'Центр слева (left)', type: 'boolean', defaultValue: true },
    ],
  },
  {
    name: 'relo_part',
    label: 'Дуга Рело 60° (relo_part)',
    description: 'Дуга треугольника Рело; смещает курсор на (-width, -height)',
    args: [
      { key: 'width', label: 'width (-ΔX)', type: 'number', defaultValue: 1.5, step: 0.5 },
      { key: 'height', label: 'height (ΔY)', type: 'number', defaultValue: 2, step: 0.5 },
      { key: 'left', label: 'Выпуклая (left)', type: 'boolean', defaultValue: true },
    ],
  },
  {
    name: 'spec_arc',
    label: 'Спец. дуга (spec_arc)',
    description: 'Дуговой сегмент по хорде и перпендикуляру со смещением',
    args: [
      { key: 'width', label: 'width (ΔX)', type: 'number', defaultValue: -2, step: 0.5 },
      { key: 'height', label: 'height (ΔY)', type: 'number', defaultValue: 2, step: 0.5 },
      { key: 'left', label: 'Центр слева (left)', type: 'boolean', defaultValue: false },
    ],
  },
  {
    name: 'chord_arc',
    label: 'Дуга по хорде и стреле (chord_arc)',
    description: 'Произвольная круговая дуга по ΔX, ΔY и перпендикулярной стреле прогиба',
    args: [
      { key: 'width', label: 'width (ΔX)', type: 'number', defaultValue: 2, step: 0.5 },
      { key: 'height', label: 'height (ΔY)', type: 'number', defaultValue: 2, step: 0.5 },
      { key: 'sagitta', label: 'sagitta (стрела)', type: 'number', defaultValue: 0.8, step: 0.1 },
      { key: 'left', label: 'Центр слева (left)', type: 'boolean', defaultValue: true },
    ],
  },
  {
    name: 'column',
    label: 'Энтазис колонны (column)',
    description: 'Стержень колонны с цилиндрической нижней третью и утонением',
    args: [
      { key: 'top_radius', label: 'top_radius', type: 'number', defaultValue: 9.5, step: 0.5 },
      { key: 'base_radius', label: 'base_radius', type: 'number', defaultValue: 12, step: 0.5 },
      { key: 'height', label: 'height (ΔY)', type: 'number', defaultValue: 140, step: 1 },
      { key: 'd', label: 'Сегментов (d)', type: 'integer', defaultValue: 24, step: 1 },
    ],
  },
];

export const DEFAULT_PARTS_DATASET: PartsDataset = {
  polochka: {
    level: 0,
    label: 'Полочка',
    description: 'Вертикальный плоский пояс (width = 0, height = length)',
    args: ['length'],
    parts: [
      {
        name: 'line',
        args: { width: 0, height: 'length' },
      },
    ],
  },
  val: {
    level: 0,
    label: 'Вал',
    description: 'Полукруглый выпуклый вал (высота/диаметр height, выступ height/2)',
    args: ['height'],
    parts: [
      {
        name: 'quart_arc',
        args: { width: ['height', '/', 2], height: ['height', '/', 2], quarter: 1, left: true },
      },
      {
        name: 'quart_arc',
        args: { width: ['height', '/', 2], height: ['height', '/', 2], quarter: 4, left: true },
      },
    ],
  },
  valik: {
    level: 0,
    label: 'Валик (астрагал)',
    description: 'Малый полукруглый вал (высота/диаметр height, выступ height/2)',
    args: ['height'],
    parts: [
      {
        name: 'quart_arc',
        args: { width: ['height', '/', 2], height: ['height', '/', 2], quarter: 1, left: true },
      },
      {
        name: 'quart_arc',
        args: { width: ['height', '/', 2], height: ['height', '/', 2], quarter: 4, left: true },
      },
    ],
  },
  vikruzhka_up: {
    level: 0,
    label: 'Выкружка верхняя',
    description: 'Вогнутая четвертная кривая, уходящая влево сверху вниз',
    args: ['height'],
    parts: [
      {
        name: 'quart_arc',
        args: { width: 'height', height: 'height', quarter: 2, left: false },
      },
    ],
  },
  vikruzhka_bottom: {
    level: 0,
    label: 'Выкружка нижняя',
    description: 'Вогнутая четвертная кривая, расширяющаяся вправо сверху вниз',
    args: ['height'],
    parts: [
      {
        name: 'quart_arc',
        args: { width: 'height', height: 'height', quarter: 3, left: false },
      },
    ],
  },
  quarter_val_top: {
    level: 0,
    label: 'Четвертной вал верхний',
    description: 'Выпуклая четвертная дуга, сужающаяся влево сверху вниз',
    args: ['height'],
    parts: [
      {
        name: 'quart_arc',
        args: { width: 'height', height: 'height', quarter: 4, left: true },
      },
    ],
  },
  quarter_val_bottom: {
    level: 0,
    label: 'Четвертной вал нижний',
    description: 'Выпуклая четвертная дуга, расширяющаяся вправо сверху вниз',
    args: [ 'height' ],
    parts: [
      {
        name: 'quart_arc',
        args: { width: 'height', height: 'height', quarter: 1, left: true },
      },
    ],
  },
  kabluchok: {
    level: 0,
    label: 'Каблучок',
    description: 'Волнообразный облом (верх выпуклый, низ вогнутый, сужается влево)',
    args: ['width', 'height'],
    parts: [
      {
        name: 'relo_part',
        args: {
          width: ['width', '/', 2],
          height: ['height', '/', 2],
          left: true,
        },
      },
      {
        name: 'relo_part',
        args: {
          width: ['width', '/', 2],
          height: ['height', '/', 2],
          left: false,
        },
      },
    ],
  },
  gusek: {
    level: 0,
    label: 'Гусек',
    description: 'Волнообразный облом (верх вогнутый, низ выпуклый, сужается влево)',
    args: ['width', 'height'],
    parts: [
      {
        name: 'relo_part',
        args: {
          width: ['width', '/', 2],
          height: ['height', '/', 2],
          left: false,
        },
      },
      {
        name: 'relo_part',
        args: {
          width: ['width', '/', 2],
          height: ['height', '/', 2],
          left: true,
        },
      },
    ],
  },
  skocia: {
    level: 0,
    label: 'Скоция',
    description: 'С-образная вогнутая выемка из двух дуг (R₁ = H/3, R₂ = 2H/3)',
    args: ['width', 'height'],
    parts: [
      {
        name: 'quart_arc',
        args: {
          width: ['height', '/', 3],
          height: ['height', '/', 3],
          quarter: 2,
          left: false,
        },
      },
      {
        name: 'quart_arc',
        args: {
          width: ['width', '+', ['height', '/', 3]],
          height: [['height', '*', 2], '/', 3],
          quarter: 3,
          left: false,
        },
      },
    ],
  },
  tuskanskiy_pyedestal_karniz: {
    level: 1,
    label: 'Карниз пьедестала (Тоск.)',
    description: 'Полочка 2п + уступ -0.5п + каблук 3×4п (общая высота 6п)',
    args: ['part'],
    parts: [
      { name: 'polochka', args: { length: ['part', '*', 2] } },
      { name: 'line', args: { width: ['part', '*', -0.5], height: 0 } },
      {
        name: 'kabluchok',
        args: { width: ['part', '*', 3], height: ['part', '*', 4] },
      },
    ],
  },
  tuskanskiy_pyedestal_stul: {
    level: 1,
    label: 'Стул пьедестала (Тоск.)',
    description: 'Стенка стула 42п + нижняя выкружка 2п (общая высота 44п)',
    args: ['part'],
    parts: [
      { name: 'polochka', args: { length: ['part', '*', 42] } },
      { name: 'vikruzhka_bottom', args: { height: ['part', '*', 2] } },
    ],
  },
  tuskanskiy_pyedestal_baza: {
    level: 1,
    label: 'База пьедестала (Тоск.)',
    description: 'Полочка 1п + уступ +2п + плинт 5п (общая высота 6п)',
    args: ['part'],
    parts: [
      { name: 'polochka', args: { length: ['part', '*', 1] } },
      { name: 'line', args: { width: ['part', '*', 2], height: 0 } },
      { name: 'polochka', args: { length: ['part', '*', 5] } },
    ],
  },
  toskanskiy_po_vinole: {
    level: 2,
    label: 'Тосканский по Виньоле',
    description:
      'Тосканский ордер по Виньоле (1 модуль = 12 парт): антаблемент, капитель, ствол колонны, база и пьедестал',
    drawingSettings: {
      moduleParts: 12,
      partMm: 12,
      moduleMm: 144,
      scaleSizeTarget: 'part',
      anchorPoint: {
        startXParts: 16.5,
        startXMm: 198,
        elementName: 'polochka',
        edge: 'end',
        stopIndex: 41,
        leafIndex: 40,
        xMm: 198,
        yMm: 0,
        offsetFromTopMm: 2520,
        offsetFromTopParts: 210,
      },
    },
    args: ['part'],
    parts: [
      { name: 'quarter_val_top', args: { height: ['part', '*', 4] } },
      { name: 'valik', args: { height: 'part' } },
      { name: 'polochka', args: { length: ['part', '*', 0.5] } },
      { name: 'vikruzhka_up', args: { height: 'part' } },
      { name: 'polochka', args: { length: ['part', '*', 5] } },
      { name: 'line', args: { width: ['part', '*', -1], height: 0 } },
      { name: 'quarter_val_bottom', args: { height: ['part', '*', -1.5] } },
      { name: 'polochka', args: { length: ['part', '*', 1.5] } },
      { name: 'vikruzhka_up', args: { height: ['part', '*', 0.5] } },
      { name: 'line', args: { width: ['part', '*', -1], height: 0 } },
      { name: 'polochka', args: { length: ['part', '*', -0.5] } },
      { name: 'line', args: { width: ['part', '*', -4.5], height: 0 } },
      { name: 'polochka', args: { length: ['part', '*', 0.5] } },
      { name: 'line', args: { width: ['part', '*', -0.5], height: 0 } },
      { name: 'kabluchok', args: { width: ['part', '*', 3.5], height: ['part', '*', 4] } },
      { name: 'line', args: { width: ['part', '*', -0.5], height: 0 } },
      { name: 'polochka', args: { length: ['part', '*', 14] } },
      { name: 'line', args: { width: ['part', '*', 2], height: 0 } },
      { name: 'polochka', args: { length: ['part', '*', 2] } },
      { name: 'vikruzhka_up', args: { height: ['part', '*', 2] } },
      { name: 'polochka', args: { length: ['part', '*', 8] } },
      { name: 'line', args: { width: ['part', '*', 5], height: 0 } },
      { name: 'polochka', args: { length: 'part' } },
      { name: 'vikruzhka_up', args: { height: 'part' } },
      { name: 'polochka', args: { length: ['part', '*', 2] } },
      { name: 'line', args: { width: ['part', '*', -0.25], height: 0 } },
      {
        name: 'arc_center_perp_bisector_horizontal_end',
        args: { width: ['part', '*', -2.75], height: ['part', '*', 3] },
      },
      { name: 'polochka', args: { length: 'part' } },
      { name: 'line', args: { width: ['part', '*', -1], height: 0 } },
      { name: 'polochka', args: { length: ['part', '*', 4] } },
      { name: 'line', args: { width: 'part', height: 0 } },
      { name: 'valik', args: { height: 'part' } },
      { name: 'polochka', args: { length: ['part', '*', 0.5] } },
      { name: 'vikruzhka_up', args: { height: 'part' } },
      {
        name: 'column',
        args: {
          top_radius: ['part', '*', 9.5],
          base_radius: ['part', '*', 12],
          height: ['part', '*', 140],
          d: 24,
        },
      },
      { name: 'vikruzhka_bottom', args: { height: ['part', '*', 1.5] } },
      { name: 'polochka', args: { length: 'part' }, tag: 'База колонны' },
      { name: 'line', args: { width: ['part', '*', 0.5], height: 0 }, tag: 'База колонны' },
      { name: 'val', args: { height: ['part', '*', 5] }, tag: 'База колонны' },
      { name: 'line', args: { width: ['part', '*', 2.5], height: 0 }, tag: 'База колонны' },
      { name: 'polochka', args: { length: ['part', '*', 6] }, tag: 'База колонны' },
      { name: 'line', args: { width: ['part', '*', 4], height: 0 }, tag: 'Карниз пьедестала' },
      { name: 'polochka', args: { length: ['part', '*', 2] }, tag: 'Карниз пьедестала' },
      { name: 'line', args: { width: ['part', '*', -0.5], height: 0 }, tag: 'Карниз пьедестала' },
      {
        name: 'kabluchok',
        args: { width: ['part', '*', 3], height: ['part', '*', 4] },
        tag: 'Карниз пьедестала',
      },
      { name: 'line', args: { width: ['part', '*', -0.5], height: 0 }, tag: 'Карниз пьедестала' },
      { name: 'polochka', args: { length: ['part', '*', 42] }, tag: 'Стул пьедестала' },
      { name: 'vikruzhka_bottom', args: { height: ['part', '*', 2] }, tag: 'Стул пьедестала' },
      { name: 'polochka', args: { length: 'part' }, tag: 'База пьедестала' },
      { name: 'line', args: { width: ['part', '*', 2], height: 0 }, tag: 'База пьедестала' },
      { name: 'polochka', args: { length: ['part', '*', 5] }, tag: 'База пьедестала' },
    ],
  },
  tuskanskiy_kapitel: {
    level: 1,
    label: 'Капитель тосканская (рис. 20)',
    description: 'Абака, четвертной вал, полочка и шейка (высота 1м = 12п)',
    args: ['part'],
    parts: [
      { name: 'polochka', args: { length: ['part', '*', 1] } },
      {
        name: 'quart_arc',
        args: {
          width: ['part', '*', 0.667],
          height: ['part', '*', 1],
          quarter: 2,
          left: false,
        },
      },
      {
        name: 'line',
        args: { width: ['part', '*', -0.333], height: 0 },
      },
      { name: 'polochka', args: { length: ['part', '*', 2] } },
      {
        name: 'line',
        args: { width: ['part', '*', -0.75], height: 0 },
      },
      {
        name: 'quart_arc',
        args: {
          width: ['part', '*', 2.25],
          height: ['part', '*', 3],
          quarter: 4,
          left: true,
        },
      },
      { name: 'polochka', args: { length: ['part', '*', 1] } },
      { name: 'line', args: { width: ['part', '*', -1], height: 0 } },
      { name: 'polochka', args: { length: ['part', '*', 4] } },
    ],
  },
  tuskanskiy_arhitrav: {
    level: 1,
    label: 'Архитрав тосканский (рис. 20)',
    description: 'Полочка 2п + выкружка 2п + пояс 8п (высота 1м = 12п)',
    args: ['part'],
    parts: [
      { name: 'polochka', args: { length: ['part', '*', 2] } },
      { name: 'vikruzhka_up', args: { height: ['part', '*', 2] } },
      { name: 'polochka', args: { length: ['part', '*', 8] } },
    ],
  },
  arc_center_perp_bisector_horizontal_end: {
    level: 0,
    section: 'Примитивы',
    label: 'Дуга AB с центром на серединном перпендикуляре и горизонтали через B',
    description:
      'Дуга AB с центром на серединном перпендикуляре и горизонтали через B (Центр F находится как пересечение серединного перпендикуляра к хорде AB и горизонтальной прямой d через точку B)',
    differentiatingFeature:
      'Центр F находится как пересечение серединного перпендикуляра к хорде AB и горизонтальной прямой d через точку B',
    methodId: 'arc_center_perp_bisector_horizontal_end',
    methodVersion: '1.0.0',
    primitiveMeta: {
      startOffset: { dx: 0, dy: 0 },
      endOffset: { dx: 2.75, dy: -3 },
      solvedParams: {},
      constructionDescription:
        'Дуга AB с центром на серединном перпендикуляре и горизонтали через B (Центр F находится как пересечение серединного перпендикуляра к хорде AB и горизонтальной прямой d через точку B)',
    },
    args: ['width', 'height'],
    parts: [
      {
        name: 'chord_arc',
        args: {
          width: 'width',
          height: 'height',
          sagitta: ['height', '*', -0.26384],
          left: false,
        },
      },
    ],
  },
};
