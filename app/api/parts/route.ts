import { NextRequest, NextResponse } from 'next/server';
import {
  DEFAULT_PARTS_DATASET,
  validatePartsDatasetInput,
} from '@/lib/parts-library';

export async function GET() {
  return NextResponse.json({ dataset: DEFAULT_PARTS_DATASET });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const result = validatePartsDatasetInput(body);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      count: Object.keys(result.dataset).length,
      dataset: result.dataset,
    });
  } catch {
    return NextResponse.json(
      { error: 'Не удалось разобрать JSON' },
      { status: 400 }
    );
  }
}
