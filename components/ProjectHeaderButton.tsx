'use client';

import React, { useState } from 'react';
import { FolderOpen } from 'lucide-react';
import { useCadSession } from './CadSessionProvider';
import ProjectManagerModal from './ProjectManagerModal';

export default function ProjectHeaderButton() {
  const { projectMeta, projectSaveStatus } = useCadSession();
  const [open, setOpen] = useState(false);

  const dotClass =
    projectSaveStatus === 'saving'
      ? 'bg-amber-500 animate-pulse'
      : projectSaveStatus === 'error'
        ? 'bg-red-500'
        : 'bg-emerald-500';

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Открыть менеджер проектов (${projectMeta.name})`}
        title={`Проект: ${projectMeta.name}`}
        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 hover:bg-slate-100 dark:hover:bg-neutral-800 text-slate-700 dark:text-neutral-200 transition-colors cursor-pointer max-w-[180px] shrink-0"
      >
        <FolderOpen className="w-3.5 h-3.5 text-amber-600 shrink-0" />
        <span className="truncate">{projectMeta.name}</span>
        <span
          aria-hidden="true"
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotClass}`}
        />
      </button>
      <ProjectManagerModal open={open} onClose={() => setOpen(false)} />
    </>
  );
}
