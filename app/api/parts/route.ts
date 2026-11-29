import { NextRequest, NextResponse } from 'next/server';
import { DEFAULT_PARTS_DATASET, type PartsDataset } from '@/lib/parts-library';

export async function GET() {
  return NextResponse.json({ dataset: DEFAULT_PARTS_DATASET });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Ожидается JSON-объект в формате parts.json' },
        { status: 400 }
      );
    }

    const validated: PartsDataset = {};
    for (const [key, node] of Object.entries(body)) {
      if (!key || typeof node !== 'object' || node === null) continue;
      const candidate = node as Record<string, unknown>;
      if (
        typeof candidate.level !== 'number' ||
        !Array.isArray(candidate.args) ||
        !Array.isArray(candidate.parts)
      ) {
        return NextResponse.json(
          { error: `Некорректная структура узла "${key}": требуются level, args и parts` },
          { status: 400 }
        );
      }
      const customSection =
        typeof candidate.section === 'string' && candidate.section.trim()
          ? candidate.section.trim()
          : typeof candidate.category === 'string' && candidate.category.trim()
            ? candidate.category.trim()
            : undefined;
      validated[key] = {
        level: candidate.level,
        label: typeof candidate.label === 'string' ? candidate.label : key,
        description:
          typeof candidate.description === 'string' ? candidate.description : undefined,
        ...(customSection ? { section: customSection } : {}),
        args: candidate.args.map(String),
        parts: candidate.parts.map((p) => {
          const item = p as Record<string, unknown>;
          return {
            name: String(item.name ?? ''),
            args:
              item.args && typeof item.args === 'object'
                ? (item.args as Record<string, never>)
                : {},
          };
        }),
      };
    }

    return NextResponse.json({
      ok: true,
      count: Object.keys(validated).length,
      dataset: validated,
    });
  } catch {
    return NextResponse.json(
      { error: 'Не удалось разобрать JSON' },
      { status: 400 }
    );
  }
}
