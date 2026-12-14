import React, { useEffect, useMemo, useState } from 'react';
import { analysisApi } from './api';
import { AnalysisStatus, AnalysisSummary, HistoryFolder } from './types';
import { FileBadge, extOf } from './ui';

const STATUS: Record<AnalysisStatus, [string, string, string]> = {
  done: ['Terminée', 'var(--nn-success-soft)', 'var(--nn-success-text)'],
  running: ['En cours', 'var(--nn-accent-soft)', 'var(--nn-accent-ink)'],
  failed: ['Échouée', 'var(--nn-danger-soft)', 'var(--nn-danger-text)'],
  cancelled: ['Annulée', 'var(--nn-surface-3)', 'var(--nn-ink-muted)'],
};

/** Filtre de la colonne des dossiers : toutes les analyses, celles sans dossier, ou un dossier. */
const ALL = '*';
const NONE = '';

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Recherche sans tenir compte des majuscules ni des accents. */
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const smallLink = 'min-h-8 rounded-md border-none bg-transparent px-2 text-[13px] font-semibold hover:bg-surface-3';
const smallButton = 'min-h-8 rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-semibold text-ink hover:bg-bg';
const input = 'min-h-8 min-w-0 rounded-lg border border-line-strong bg-surface px-2.5 text-sm text-ink placeholder:text-ink-muted';

/** Champ de nom de dossier : Entrée valide, Échap annule. */
const NameField: React.FC<{ initial?: string; label: string; onSave: (name: string) => void; onCancel: () => void }> = ({
  initial = '',
  label,
  onSave,
  onCancel,
}) => {
  const [name, setName] = useState(initial);
  return (
    <form
      className="flex min-w-0 items-center gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) onSave(name.trim());
      }}
    >
      <input
        autoFocus
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === 'Escape' && onCancel()}
        aria-label={label}
        placeholder="Nom du dossier"
        className={`${input} flex-1`}
      />
      <button type="submit" disabled={!name.trim()} className={`${smallButton} disabled:opacity-50`}>
        OK
      </button>
    </form>
  );
};

export const HistoryScreen: React.FC<{
  onOpen: (item: AnalysisSummary) => void;
  /** folderId : dossier affiché, proposé d'office pour ranger la nouvelle analyse ; vide = aucun. */
  onNew: (folderId: string) => void;
  onDeleted: (id: string) => void;
}> = ({ onOpen, onNew, onDeleted }) => {
  const [items, setItems] = useState<AnalysisSummary[] | null>(null);
  const [folders, setFolders] = useState<HistoryFolder[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>(ALL);
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [confirmFolder, setConfirmFolder] = useState(false);

  const fail = (e: unknown, fallback: string) => setError(e instanceof Error ? e.message : fallback);

  useEffect(() => {
    analysisApi.listAnalyses().then(setItems).catch((e: Error) => setError(e.message));
    analysisApi.listFolders().then(setFolders).catch(() => setFolders([]));
  }, []);

  // Nombre d'analyses par dossier, recalculé à chaque déplacement ou suppression.
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    (items ?? []).forEach((it) => (c[it.folder_id ?? NONE] = (c[it.folder_id ?? NONE] ?? 0) + 1));
    return c;
  }, [items]);

  const current = folders.find((f) => f.id === filter) ?? null;

  const shown = useMemo(() => {
    const q = fold(search.trim());
    return (items ?? []).filter(
      (it) =>
        (filter === ALL || (it.folder_id ?? NONE) === filter) &&
        (!q || fold([it.title, it.mode_label, it.model_name, ...it.documents].join(' ')).includes(q)),
    );
  }, [items, filter, search]);

  const choose = (f: string) => {
    setFilter(f);
    setRenaming(false);
    setConfirmFolder(false);
  };

  const remove = async (id: string) => {
    try {
      await analysisApi.deleteAnalysis(id);
      setItems((prev) => prev?.filter((i) => i.id !== id) ?? null);
      onDeleted(id);
    } catch (e) {
      fail(e, 'Suppression impossible.');
    } finally {
      setConfirming(null);
    }
  };

  const move = async (it: AnalysisSummary, folderId: string) => {
    try {
      const updated = await analysisApi.moveAnalysis(it.id, folderId || null);
      setItems((prev) => prev?.map((i) => (i.id === it.id ? { ...i, folder_id: updated.folder_id } : i)) ?? null);
      setError(null);
    } catch (e) {
      fail(e, 'Déplacement impossible.');
    }
  };

  const create = async (name: string) => {
    try {
      const folder = await analysisApi.saveFolder(name);
      setFolders((prev) => [...prev, folder].sort((a, b) => a.name.localeCompare(b.name, 'fr')));
      setCreating(false);
      choose(folder.id);
      setError(null);
    } catch (e) {
      fail(e, 'Création impossible.');
    }
  };

  const rename = async (name: string) => {
    if (!current) return;
    try {
      const folder = await analysisApi.saveFolder(name, current.id);
      setFolders((prev) => prev.map((f) => (f.id === folder.id ? folder : f)).sort((a, b) => a.name.localeCompare(b.name, 'fr')));
      setRenaming(false);
      setError(null);
    } catch (e) {
      fail(e, 'Renommage impossible.');
    }
  };

  const removeFolder = async () => {
    if (!current) return;
    try {
      await analysisApi.deleteFolder(current.id);
      setFolders((prev) => prev.filter((f) => f.id !== current.id));
      setItems((prev) => prev?.map((i) => (i.folder_id === current.id ? { ...i, folder_id: null } : i)) ?? null);
      choose(ALL);
    } catch (e) {
      fail(e, 'Suppression du dossier impossible.');
    }
  };

  const folderButton = (id: string, label: string, count: number, italic = false) => (
    <button
      key={id || 'none'}
      type="button"
      aria-current={filter === id ? 'true' : undefined}
      onClick={() => choose(id)}
      className={`flex min-h-9 w-full items-center gap-2 rounded-lg border-none px-3 text-left text-sm ${
        filter === id ? 'bg-accent-soft font-semibold text-accent-ink' : 'bg-transparent text-ink-body hover:bg-surface-3'
      }`}
    >
      <span className={`min-w-0 flex-1 truncate ${italic ? 'italic' : ''}`}>{label}</span>
      <span className="shrink-0 text-[12px] text-ink-muted">{count}</span>
    </button>
  );

  const heading = filter === ALL ? 'Toutes les analyses' : filter === NONE ? 'Sans dossier' : current?.name ?? '';

  return (
    <main className="mx-auto box-border max-w-[1240px] px-8 pb-[72px] pt-10">
      <div className="mb-6 flex flex-wrap items-end gap-4">
        <div className="flex flex-grow flex-col gap-1.5">
          <h1 className="nn-page-title">Historique</h1>
          <p className="m-0 text-base text-ink-muted">
            Vos analyses enregistrées, rangées par dossier. Supprimer une analyse efface aussi ses documents s’ils ne
            servent à aucune autre.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNew(current?.id ?? '')}
          className="inline-flex min-h-11 items-center rounded-[10px] border-none bg-primary px-4 font-semibold text-white hover:bg-primary-hover"
        >
          Nouvelle analyse
        </button>
      </div>

      {error && (
        <p role="alert" className="m-0 mb-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger-text">
          {error}
        </p>
      )}

      <div className="flex flex-wrap items-start gap-6">
        {/* Colonne des dossiers */}
        <nav aria-label="Dossiers" className="flex w-full shrink-0 flex-col gap-0.5 md:w-[230px]">
          {folderButton(ALL, 'Toutes', items?.length ?? 0)}
          {folderButton(NONE, 'Sans dossier', counts[NONE] ?? 0, true)}
          {folders.length > 0 && <div className="mx-3 my-1.5 border-t border-line" />}
          {folders.map((f) => folderButton(f.id, f.name, counts[f.id] ?? 0))}
          <div className="mt-1.5 px-1">
            {creating ? (
              <NameField label="Nom du nouveau dossier" onSave={create} onCancel={() => setCreating(false)} />
            ) : (
              <button type="button" onClick={() => setCreating(true)} className={`${smallLink} text-accent hover:text-accent-ink`}>
                + Nouveau dossier
              </button>
            )}
          </div>
        </nav>

        {/* Analyses du dossier choisi */}
        <section aria-label={heading} className="flex min-w-0 flex-[1_1_480px] flex-col gap-3">
          <div className="flex min-h-9 flex-wrap items-center gap-2">
            {renaming && current ? (
              <div className="w-full max-w-[360px]">
                <NameField initial={current.name} label="Nouveau nom du dossier" onSave={rename} onCancel={() => setRenaming(false)} />
              </div>
            ) : (
              <h2 className="m-0 min-w-0 truncate text-[17px] font-bold">{heading}</h2>
            )}
            {current && !renaming && !confirmFolder && (
              <span className="flex items-center">
                <button type="button" onClick={() => setRenaming(true)} className={`${smallLink} text-ink-muted hover:text-ink`}>
                  Renommer
                </button>
                <button type="button" onClick={() => setConfirmFolder(true)} className={`${smallLink} text-ink-muted hover:bg-danger-soft hover:text-danger-text`}>
                  Supprimer le dossier
                </button>
              </span>
            )}
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher"
              aria-label="Rechercher une analyse"
              className="ml-auto min-h-8 w-full max-w-[240px] rounded-full border border-line-strong bg-surface px-3 text-[13px] text-ink placeholder:text-ink-muted"
            />
          </div>

          {confirmFolder && current && (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm text-ink-body">
              <span className="flex-1">
                Supprimer le dossier « {current.name} » ?{' '}
                {counts[current.id]
                  ? `Ses ${counts[current.id]} analyse${counts[current.id] > 1 ? 's' : ''} restent dans l’historique, sans dossier.`
                  : 'Il est vide.'}
              </span>
              <button type="button" onClick={removeFolder} className="min-h-8 rounded-lg border-none bg-[#9B2216] px-3 text-[13px] font-semibold text-white">
                Supprimer
              </button>
              <button type="button" onClick={() => setConfirmFolder(false)} className={smallButton}>
                Annuler
              </button>
            </div>
          )}

          {!items && !error && <div className="ad-shimmer h-40 rounded-[14px]" aria-label="Chargement de l'historique" />}
          {items && shown.length === 0 && (
            <div className="rounded-[14px] border border-dashed border-line-strong bg-surface px-6 py-10 text-center text-ink-muted">
              {items.length === 0
                ? 'Aucune analyse pour l’instant.'
                : search.trim()
                  ? 'Aucune analyse ne correspond à cette recherche.'
                  : filter === NONE
                    ? 'Toutes vos analyses sont rangées.'
                    : 'Ce dossier est vide : rangez-y une analyse avec son menu « Dossier ».'}
            </div>
          )}

          {shown.length > 0 && (
            <ul className="m-0 list-none overflow-hidden rounded-[14px] border border-line bg-surface p-0">
              {shown.map((it) => {
                const [label, bg, fg] = STATUS[it.status];
                return (
                  <li key={it.id} className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-line px-4 py-2.5 last:border-b-0 hover:bg-bg">
                    <button
                      type="button"
                      onClick={() => onOpen(it)}
                      className="flex min-w-0 flex-[999_1_360px] flex-col gap-0.5 border-none bg-transparent p-0 text-left text-ink"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span className="min-w-0 truncate text-[15px] font-semibold hover:text-accent-ink">{it.title}</span>
                        {it.status !== 'done' && (
                          <span className="shrink-0 rounded-full px-2 py-px text-[11px] font-semibold" style={{ background: bg, color: fg }}>
                            {label}
                          </span>
                        )}
                      </span>
                      <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-muted">
                        <span className="shrink-0">
                          {formatDateTime(it.created_at)} · {it.mode_label} · {it.model_name} ·
                        </span>
                        {it.documents[0] && <FileBadge ext={extOf(it.documents[0])} size="sm" />}
                        <span className="min-w-0 truncate" title={it.documents.join('\n')}>
                          {it.documents.join(', ')}
                        </span>
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {confirming === it.id ? (
                        <>
                          <span className="text-[13px] text-ink-body">Supprimer définitivement ?</span>
                          <button
                            type="button"
                            onClick={() => remove(it.id)}
                            className="min-h-8 rounded-lg border-none bg-[#9B2216] px-3 text-[13px] font-semibold text-white"
                          >
                            Supprimer
                          </button>
                          <button type="button" onClick={() => setConfirming(null)} className={smallButton}>
                            Annuler
                          </button>
                        </>
                      ) : (
                        <>
                          <select
                            value={it.folder_id ?? NONE}
                            onChange={(e) => move(it, e.target.value)}
                            aria-label={`Dossier de l'analyse ${it.title}`}
                            title="Ranger dans un dossier"
                            className="min-h-8 max-w-[170px] rounded-lg border border-line-strong bg-surface px-2 text-[13px] text-ink"
                          >
                            <option value={NONE}>Sans dossier</option>
                            {folders.map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.name}
                              </option>
                            ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => setConfirming(it.id)}
                            aria-label={`Supprimer l'analyse ${it.title}`}
                            title="Supprimer l'analyse"
                            className={`${smallLink} text-ink-muted hover:bg-danger-soft hover:text-danger-text`}
                          >
                            Supprimer
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
};
