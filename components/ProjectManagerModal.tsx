'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  Check,
  Clock,
  Copy,
  Download,
  FileJson,
  FolderOpen,
  History,
  Plus,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useCadSession } from './CadSessionProvider';
import {
  estimateSnapshotBytes,
  formatBytes,
  type OrdoLabProjectVersion,
} from '@/lib/project-storage';

export interface ProjectManagerModalProps {
  open: boolean;
  onClose: () => void;
}

type ModalTab = 'projects' | 'versions' | 'transfer';

function formatTimestamp(iso: string): string {
  try {
    return new Date(iso).toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

export default function ProjectManagerModal({
  open,
  onClose,
}: ProjectManagerModalProps) {
  const { projectMeta } = useCadSession();
  if (!open) return null;
  return (
    <ProjectManagerModalContent
      key={projectMeta.id}
      onClose={onClose}
    />
  );
}

function ProjectManagerModalContent({
  onClose,
}: {
  onClose: () => void;
}) {
  const {
    projectMeta,
    projectList,
    projectVersions,
    projectSaveStatus,
    projectLastSavedAt,
    projectStorageBackend,
    buildProjectSnapshot,
    updateProjectMeta,
    createNewProject,
    switchProject,
    duplicateProject,
    deleteProject,
    saveProjectVersion,
    restoreProjectVersion,
    deleteProjectVersion,
    exportProjectAsJson,
    exportProjectAsZip,
    importProjectFromFile,
  } = useCadSession();

  const [tab, setTab] = useState<ModalTab>('projects');
  const [search, setSearch] = useState('');
  const [newProjectName, setNewProjectName] = useState('');
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [notice, setNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [editName, setEditName] = useState(projectMeta.name);
  const [editDesc, setEditDesc] = useState(projectMeta.description);
  const [editTags, setEditTags] = useState(projectMeta.tags.join(', '));
  const [editSourceTitle, setEditSourceTitle] = useState(
    projectMeta.sources?.printed?.title ?? ''
  );
  const [editSourceNote, setEditSourceNote] = useState(
    projectMeta.sources?.printed?.pages ?? projectMeta.sources?.printed?.subtitle ?? ''
  );
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return projectList;
    return projectList.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q))
    );
  }, [projectList, search]);

  const currentSnapshotBytes = useMemo(() => {
    return estimateSnapshotBytes(buildProjectSnapshot());
  }, [buildProjectSnapshot]);

  const handleSaveMeta = () => {
    const trimmed = editName.trim();
    if (!trimmed) {
      setNotice({ kind: 'err', text: 'Введите название проекта.' });
      return;
    }
    const tags = editTags
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const hasUrls = Boolean(projectMeta.sources?.urls?.length);
    const hasSrc = Boolean(editSourceTitle.trim() || editSourceNote.trim() || hasUrls);
    updateProjectMeta({
      name: trimmed,
      description: editDesc.trim(),
      tags,
      sources: hasSrc
        ? {
            ...(projectMeta.sources ?? {}),
            printed: {
              ...(projectMeta.sources?.printed ?? {}),
              title: editSourceTitle.trim() || undefined,
              pages: editSourceNote.trim() || undefined,
            },
          }
        : null,
    });
    setNotice({ kind: 'ok', text: `Сведения проекта «${trimmed}» сохранены.` });
  };

  const handleCreateProject = async () => {
    const name = newProjectName.trim() || `Новый проект ${projectList.length + 1}`;
    await createNewProject(name);
    setNewProjectName('');
    setNotice({ kind: 'ok', text: `Создан и открыт проект «${name}».` });
  };

  const handleSaveSnapshot = async () => {
    const label =
      snapshotLabel.trim() ||
      `Версия ${projectVersions.length + 1} (${formatTimestamp(new Date().toISOString())})`;
    await saveProjectVersion(label, 'manual');
    setSnapshotLabel('');
    setNotice({ kind: 'ok', text: `Сохранена версия «${label}».` });
  };

  const handleRestoreVersion = async (v: OrdoLabProjectVersion) => {
    await restoreProjectVersion(v.versionId);
    setNotice({ kind: 'ok', text: `Восстановлена версия «${v.label}».` });
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const res = await importProjectFromFile(file);
    if (res.ok) {
      setNotice({ kind: 'ok', text: `Импортирован проект «${res.name}».` });
      setTab('projects');
    } else {
      setNotice({ kind: 'err', text: res.error || 'Не удалось импортировать проект.' });
    }
  };

  const statusLabel =
    projectSaveStatus === 'saving'
      ? 'Сохранение…'
      : projectSaveStatus === 'error'
        ? 'Ошибка сохранения'
        : projectLastSavedAt
          ? `Автосохранено ${formatTimestamp(projectLastSavedAt)}`
          : 'Готово к автосохранению';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-[2px] p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Управление проектами OrdoLab"
        className="w-full max-w-3xl max-h-[88vh] flex flex-col rounded-xl border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 shadow-2xl overflow-hidden text-slate-900 dark:text-neutral-100"
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 dark:border-neutral-800 flex items-center justify-between gap-4 bg-slate-50 dark:bg-neutral-950">
          <div className="min-w-0">
            <h2 className="text-base font-semibold truncate flex items-center gap-2">
              <FolderOpen className="w-4 h-4 text-amber-600 shrink-0" />
              <span>Проект: {projectMeta.name}</span>
            </h2>
            <p className="text-[11px] text-slate-500 dark:text-neutral-400 flex flex-wrap items-center gap-2 mt-0.5">
              <span>{statusLabel}</span>
              <span>·</span>
              <span>
                Хранилище: {projectStorageBackend === 'indexeddb' ? 'IndexedDB' : 'Память'}
              </span>
              <span>·</span>
              <span>Размер: {formatBytes(currentSnapshotBytes)}</span>
            </p>
          </div>
          <button
            type="button"
            aria-label="Закрыть окно проектов"
            onClick={onClose}
            className="p-1.5 rounded-lg border border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 flex items-center gap-1.5 border-b border-slate-200 dark:border-neutral-800">
          {(
            [
              ['projects', 'Проекты', FolderOpen, projectList.length],
              ['versions', 'Версии', History, projectVersions.length],
              ['transfer', 'Экспорт / Импорт', Archive, null],
            ] as const
          ).map(([id, label, Icon, count]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setTab(id);
                  setNotice(null);
                }}
                className={`px-3 py-2 text-xs font-medium inline-flex items-center gap-1.5 border-b-2 transition-colors cursor-pointer ${
                  active
                    ? 'border-amber-600 text-amber-700 dark:text-amber-400'
                    : 'border-transparent text-slate-500 dark:text-neutral-400 hover:text-slate-900 dark:hover:text-neutral-100'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{label}</span>
                {count !== null && (
                  <span className="text-[10px] font-mono text-slate-400 dark:text-neutral-500">
                    ({count})
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Notice */}
        {notice && (
          <div
            role="status"
            className={`mx-5 mt-3 px-3 py-2 rounded-lg text-xs border flex items-center gap-2 ${
              notice.kind === 'ok'
                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-300'
                : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-800 dark:text-red-300'
            }`}
          >
            {notice.kind === 'ok' && <Check className="w-3.5 h-3.5 shrink-0" />}
            <span>{notice.text}</span>
          </div>
        )}

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4 text-xs">
          {tab === 'projects' && (
            <div className="space-y-4">
              {/* Active Project Meta Editor */}
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-2.5">
                <div className="font-semibold text-slate-700 dark:text-neutral-200">
                  Сведения текущего проекта
                </div>
                <div className="grid sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                      Название проекта
                    </span>
                    <input
                      type="text"
                      aria-label="Название текущего проекта"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                      Теги (через запятую)
                    </span>
                    <input
                      type="text"
                      aria-label="Теги проекта"
                      value={editTags}
                      onChange={(e) => setEditTags(e.target.value)}
                      placeholder="виньола, фасад, портал"
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                    />
                  </label>
                </div>
                <label className="block space-y-1">
                  <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                    Описание проекта
                  </span>
                  <textarea
                    rows={2}
                    aria-label="Описание проекта"
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    placeholder="Краткое описание состава проекта, трактатов и узлов..."
                    className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 resize-none"
                  />
                </label>
                <div className="grid sm:grid-cols-2 gap-2.5">
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                      Основной источник (трактат / издание)
                    </span>
                    <input
                      type="text"
                      aria-label="Источник проекта"
                      value={editSourceTitle}
                      onChange={(e) => setEditSourceTitle(e.target.value)}
                      placeholder="Виньола, Правило пяти ордеров..."
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[11px] text-slate-500 dark:text-neutral-400">
                      Примечание к источнику
                    </span>
                    <input
                      type="text"
                      aria-label="Примечание к источнику проекта"
                      value={editSourceNote}
                      onChange={(e) => setEditSourceNote(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900"
                    />
                  </label>
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleSaveMeta}
                    className="px-3 py-1.5 rounded bg-amber-600 text-white hover:bg-amber-700 font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Сохранить сведения</span>
                  </button>
                </div>
              </div>

              {/* Create new project */}
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="Название нового проекта"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleCreateProject();
                  }}
                  placeholder="Название нового проекта..."
                  className="flex-1 px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                />
                <button
                  type="button"
                  onClick={() => void handleCreateProject()}
                  className="px-3 py-1.5 rounded border border-amber-600 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/30 font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Создать проект</span>
                </button>
              </div>

              {/* Search & Project List */}
              <div className="space-y-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    aria-label="Поиск проекта"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Поиск по названию, описанию или тегам..."
                    className="w-full pl-8 pr-2.5 py-1.5 rounded border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-950"
                  />
                </div>
                <div className="space-y-1.5 max-h-60 overflow-y-auto pr-0.5">
                  {filteredProjects.length === 0 ? (
                    <div className="text-slate-400 dark:text-neutral-500 py-4 text-center">
                      Проекты не найдены.
                    </div>
                  ) : (
                    filteredProjects.map((p) => {
                      const isCurrent = p.id === projectMeta.id;
                      return (
                        <div
                          key={p.id}
                          className={`p-2.5 rounded-lg border flex items-center justify-between gap-3 ${
                            isCurrent
                              ? 'border-amber-500 bg-amber-50/50 dark:bg-amber-950/20'
                              : 'border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-950'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold truncate flex items-center gap-2">
                              <span>{p.name}</span>
                              {isCurrent && (
                                <span className="text-[10px] font-normal text-amber-700 dark:text-amber-400">
                                  активный
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] text-slate-500 dark:text-neutral-400 mt-0.5">
                              Библиотека: {p.stats.primitivesCount} · Профиль:{' '}
                              {p.stats.profileElementsCount} эл. · Композиции:{' '}
                              {p.stats.compositionsCount} · Источники: {p.stats.sourcesCount}
                            </div>
                            <div className="text-[10px] text-slate-400 dark:text-neutral-500">
                              Обновлён: {formatTimestamp(p.updatedAt)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {!isCurrent && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await switchProject(p.id);
                                  setNotice({
                                    kind: 'ok',
                                    text: `Открыт проект «${p.name}».`,
                                  });
                                }}
                                className="px-2.5 py-1 rounded bg-amber-600 text-white hover:bg-amber-700 text-[11px] font-medium cursor-pointer"
                              >
                                Открыть
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={`Дублировать проект ${p.name}`}
                              title="Дублировать проект"
                              onClick={async () => {
                                const dup = await duplicateProject(p.id);
                                if (dup) {
                                  setNotice({
                                    kind: 'ok',
                                    text: `Создана копия «${dup.name}».`,
                                  });
                                }
                              }}
                              className="p-1.5 rounded border border-slate-200 dark:border-neutral-800 hover:bg-slate-100 dark:hover:bg-neutral-800 cursor-pointer"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            {projectList.length > 1 && (
                              <button
                                type="button"
                                aria-label={`Удалить проект ${p.name}`}
                                title="Удалить проект"
                                onClick={async () => {
                                  await deleteProject(p.id);
                                  setNotice({
                                    kind: 'ok',
                                    text: `Проект «${p.name}» удалён.`,
                                  });
                                }}
                                className="p-1.5 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </div>
          )}

          {tab === 'versions' && (
            <div className="space-y-4">
              <div className="flex gap-2">
                <input
                  type="text"
                  aria-label="Название версии проекта"
                  value={snapshotLabel}
                  onChange={(e) => setSnapshotLabel(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') void handleSaveSnapshot();
                  }}
                  placeholder="Метка снимка (например: перед правкой капители)..."
                  className="flex-1 px-2.5 py-1.5 rounded border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950"
                />
                <button
                  type="button"
                  onClick={() => void handleSaveSnapshot()}
                  className="px-3 py-1.5 rounded bg-amber-600 text-white hover:bg-amber-700 font-medium inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>Сохранить версию</span>
                </button>
              </div>

              <div className="space-y-1.5 max-h-80 overflow-y-auto pr-0.5">
                {projectVersions.length === 0 ? (
                  <div className="text-slate-400 dark:text-neutral-500 py-6 text-center">
                    Сохранённых версий пока нет. Нажмите «Сохранить версию», чтобы создать контрольную точку.
                  </div>
                ) : (
                  projectVersions.map((v) => (
                    <div
                      key={v.versionId}
                      className="p-2.5 rounded-lg border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate flex items-center gap-2">
                          <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          <span>{v.label}</span>
                          <span className="text-[10px] text-slate-400 dark:text-neutral-500">
                            {v.kind === 'manual' ? 'ручная' : 'авто'}
                          </span>
                        </div>
                        <div className="text-[10px] text-slate-500 dark:text-neutral-400 mt-0.5">
                          {formatTimestamp(v.createdAt)} · {formatBytes(v.sizeBytes)} ·
                          Примитивы: {v.stats.primitivesCount} · Профиль:{' '}
                          {v.stats.profileElementsCount} · Композиции:{' '}
                          {v.stats.compositionsCount}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleRestoreVersion(v)}
                          className="px-2.5 py-1 rounded border border-slate-300 dark:border-neutral-700 hover:bg-slate-100 dark:hover:bg-neutral-800 inline-flex items-center gap-1 text-[11px] cursor-pointer"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>Восстановить</span>
                        </button>
                        <button
                          type="button"
                          aria-label={`Удалить версию ${v.label}`}
                          onClick={() => void deleteProjectVersion(v.versionId)}
                          className="p-1.5 rounded border border-red-200 dark:border-red-900 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {tab === 'transfer' && (
            <div className="space-y-4">
              <div className="grid sm:grid-cols-2 gap-3">
                <div className="p-4 rounded-lg border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-2.5">
                  <div className="font-semibold flex items-center gap-2">
                    <FileJson className="w-4 h-4 text-amber-600" />
                    <span>Единый JSON (.ordolab.json)</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-neutral-400 leading-relaxed">
                    Включает библиотеку примитивов, активный профиль, все композиции,
                    настройки 3D-операторов и библиографические источники в одном файле.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      exportProjectAsJson();
                      setNotice({
                        kind: 'ok',
                        text: 'Файл .ordolab.json подготовлен к скачиванию.',
                      });
                    }}
                    className="w-full px-3 py-2 rounded bg-amber-600 text-white hover:bg-amber-700 font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Скачать .ordolab.json</span>
                  </button>
                </div>

                <div className="p-4 rounded-lg border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-950 space-y-2.5">
                  <div className="font-semibold flex items-center gap-2">
                    <Archive className="w-4 h-4 text-emerald-600" />
                    <span>Архив проекта (.zip)</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-neutral-400 leading-relaxed">
                    Структурированный архив со сжатием DEFLATE: manifest, library,
                    profile, отдельные файлы композиций, three-d и sources.
                  </p>
                  <button
                    type="button"
                    onClick={async () => {
                      await exportProjectAsZip();
                      setNotice({
                        kind: 'ok',
                        text: 'ZIP-архив проекта подготовлен к скачиванию.',
                      });
                    }}
                    className="w-full px-3 py-2 rounded bg-emerald-600 text-white hover:bg-emerald-700 font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Скачать .zip</span>
                  </button>
                </div>
              </div>

              <div className="p-4 rounded-lg border border-dashed border-slate-300 dark:border-neutral-700 space-y-2.5 text-center">
                <Upload className="w-5 h-5 mx-auto text-slate-400" />
                <div className="font-medium">Импорт проекта из .ordolab.json или .zip</div>
                <p className="text-[11px] text-slate-500 dark:text-neutral-400">
                  Импортированный проект добавится в локальное хранилище и сразу откроется,
                  не затирая остальные проекты.
                </p>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".json,.ordolab.json,.zip,application/json,application/zip"
                  onChange={handleImportFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-1.5 rounded border border-slate-300 dark:border-neutral-700 hover:bg-slate-100 dark:hover:bg-neutral-800 font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Выбрать файл проекта…</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
