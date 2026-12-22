'use client';

import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronDown } from 'lucide-react';
import type { GeometryDiagnosticIssue } from '@/lib/three-d/geometry-diagnostics';

export interface GeometryDiagnosticsBadgeProps {
  issues: GeometryDiagnosticIssue[];
  label?: string;
  compact?: boolean;
  okText?: string;
}

/**
 * Displays honest inline geometry diagnostics (degenerate paths, normal twists,
 * open caps / non-manifold edges) right next to a 3D path or operator element.
 */
export default function GeometryDiagnosticsBadge({
  issues,
  label = 'Диагностика геометрии',
  compact = false,
  okText = 'Норма · герметично',
}: GeometryDiagnosticsBadgeProps) {
  const [expanded, setExpanded] = useState(false);

  const hasError = issues.some((i) => i.severity === 'error');
  const count = issues.length;

  if (compact) {
    if (count === 0) return null;
    const summary = issues.map((i) => `${i.title}: ${i.detail}`).join('\n');
    return (
      <span
        role="status"
        title={summary}
        aria-label={`${label}: ${issues.map((i) => i.title).join(', ')}`}
        className={`inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[10px] font-medium shrink-0 ${
          hasError
            ? 'bg-red-500/15 text-red-700 dark:text-red-300 border border-red-500/30'
            : 'bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-500/30'
        }`}
      >
        <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
        <span>{count}</span>
      </span>
    );
  }

  if (count === 0) {
    return (
      <div
        role="status"
        aria-label={`${label}: норма`}
        className="px-2 py-1 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 text-[11px] inline-flex items-center gap-1.5"
      >
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>{okText}</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-label={label}
      className={`rounded border text-[11px] ${
        hasError
          ? 'border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200'
          : 'border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-200'
      }`}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full px-2 py-1.5 flex items-center justify-between gap-2 text-left cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 font-medium">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">
            {issues.map((i) => i.title).join(' · ')}
          </span>
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform ${
            expanded ? 'rotate-180' : ''
          }`}
        />
      </button>
      {expanded && (
        <ul className="px-2.5 pb-2 pt-0.5 space-y-1 border-t border-current/15 text-[10px] leading-snug">
          {issues.map((issue) => (
            <li key={issue.id} className="space-y-0.5">
              <div className="font-semibold">{issue.title}</div>
              <div className="opacity-85">{issue.detail}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
