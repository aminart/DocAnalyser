import React, { useEffect, useMemo, useState } from 'react';
import { analysisApi } from './api';
import { FolderDashboard } from './FolderDashboard';
import { FolderOverviewView } from './FolderOverview';
import { QuestionScope, QuestionsView } from './QuestionsPanel';
import { AnalysisStatus, AnalysisSummary, FolderQuestions, HistoryFolder } from './types';
import { FileBadge, extOf } from './ui';

const STATUS: Record<AnalysisStatus, [string, string, string]> = {
  done: ['Terminée', 'var(--nn-success-soft)', 'var(--nn-success-text)'],
  running: ['En cours', 'var(--nn-accent-soft)', 'var(--nn-accent-ink)'],
  failed: ['Échouée', 'var(--nn-danger-soft)', 'var(--nn-danger-text)'],
  cancelled: ['Annulée', 'var(--nn-surface-3)', 'var(--nn-ink-muted)'],
};

/** Filtre de la colonne des dossiers : toutes les analyses, celles sans dossier, ou un dossier. */
type FolderTab = 'overview' | 'dashboard' | 'analyses' | 'questions';

const ALL = '*';
const NONE = '';
const ARCHIVED = '~archivées';

const DAY = 86_400_000;
/** Sélections rapides du panneau « Nettoyer ». */
const CLEAN_PICKS: [string, (it: AnalysisSummary, now: number) => boolean][] = [
  ['Plus de 3 mois', (it, now) => now - Date.parse(it.created_at) > 91 * DAY],
  ['Plus de 6 mois', (it, now) => now - Date.parse(it.created_at) > 182 * DAY],
  ['Plus d’un an', (it, now) => now - Date.parse(it.created_at) > 365 * DAY],
  ['Échouées ou annulées', (it) => it.status === 'failed' || it.status === 'cancelled'],
  ['Archivées', (it) => it.archived],
  ['Toutes celles affichées', () => true],
];

/** Taille lisible : 850 Ko, 12,4 Mo, 1,2 Go. */
export const formatSize = (bytes: number) => {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} Ko`;
  const [v, unit] = bytes < 1024 ** 3 ? [bytes / 1024 ** 2, 'Mo'] : [bytes / 1024 ** 3, 'Go'];
  return `${v.toLocaleString('fr-FR', { maximumFractionDigits: v < 10 ? 1 : 0 })} ${unit}`;
};

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

/** Recherche sans tenir compte des majuscules ni des accents. */
const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

const smallLink = 'min-h-8 rounded-md border-none bg-transparent px-2 text-[13px] font-semibold hover:bg-surface-3';
const smallButton = 'min-h-8 rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-semibold text-ink hover:bg-bg';
const input = 'min-h-8 min-w-0 rounded-lg border border-line-strong bg-surface px-2.5 text-sm text-ink placeholder:text-ink-muted';

/** Questions posées à tout le dossier : documents d'origine, et synthèse des seules analyses archivées. */
const FolderQuestionsView: React.FC<{ folder: HistoryFolder }> = ({ folder }) => {
  const [info, setInfo] = useState<FolderQuestions | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setInfo(null);
    setError(null);
    analysisApi.listFolderQuestions(folder.id).then(setInfo).catch((e: Error) => setError(e.message));
  }, [folder.id]);

  if (error) return <p role="alert" className="m-0 text-sm text-danger-text">{error}</p>;
  if (!info) return <div className="ad-shimmer h-32 rounded-[14px]" aria-label="Chargement des questions" />;
  if (!info.analyses) {
    return (
      <div className="rounded-[14px] border border-dashed border-line-strong bg-surface px-6 py-10 text-center text-ink-muted">
        Ce dossier ne contient encore aucune analyse terminée : rien à interroger.
      </div>
    );
  }
  const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;
  const scope: QuestionScope = {
    key: `dossier:${folder.id}`,
    title: `Questions sur « ${folder.name} »`,
    intro: (
      <>
        Les réponses s’appuient sur les {plural(info.analyses, 'analyse')} terminée{info.analyses > 1 ? 's' : ''} du dossier :
        {info.documents ? `leurs ${plural(info.documents, 'document')} d’origine` : 'aucun document d’origine'}
        {info.archived === 1 ? ', et la synthèse de l’analyse archivée' : ''}
        {info.archived > 1 ? `, et la synthèse des ${info.archived} analyses archivées` : ''}. Chaque affirmation cite sa source.
      </>
    ),
    suggestions: [
      ...info.themes.map((t) => `Que disent les analyses sur « ${t} » ?`),
      'Quels constats reviennent dans plusieurs analyses ?',
      'Sur quels points les analyses divergent-elles ?',
    ],
    initial: info.questions,
    list: () => analysisApi.listFolderQuestions(folder.id).then((r) => r.questions),
    ask: (q) => analysisApi.askFolderQuestion(folder.id, q),
    clear: () => analysisApi.clearFolderQuestions(folder.id),
    loadSource: (req) => analysisApi.getFolderSource(folder.id, req),
  };
  return (
    <div className="flex flex-col gap-5">
      <QuestionsView scope={scope} compactHeader />
    </div>
  );
};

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
  const [total, setTotal] = useState<number | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cleaning, setCleaning] = useState(false);
  const [bulk, setBulk] = useState<'archive' | 'delete' | null>(null);
  const [archiving, setArchiving] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [tab, setTab] = useState<FolderTab>('overview');

  const fail = (e: unknown, fallback: string) => setError(e instanceof Error ? e.message : fallback);

  useEffect(() => {
    analysisApi.listAnalyses().then(setItems).catch((e: Error) => setError(e.message));
    analysisApi.listFolders().then(setFolders).catch(() => setFolders([]));
    analysisApi.storage().then((s) => setTotal(s.total_bytes)).catch(() => setTotal(null));
  }, []);

  // Nombre d'analyses par dossier, recalculé à chaque déplacement ou suppression.
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    (items ?? []).forEach((it) => {
      c[it.folder_id ?? NONE] = (c[it.folder_id ?? NONE] ?? 0) + 1;
      if (it.archived) c[ARCHIVED] = (c[ARCHIVED] ?? 0) + 1;
    });
    return c;
  }, [items]);

  const current = folders.find((f) => f.id === filter) ?? null;

  const shown = useMemo(() => {
    const q = fold(search.trim());
    return (items ?? []).filter(
      (it) =>
        (filter === ALL || (filter === ARCHIVED ? it.archived : (it.folder_id ?? NONE) === filter)) &&
        (!q || fold([it.title, it.mode_label, it.model_name, ...it.documents].join(' ')).includes(q)),
    );
  }, [items, filter, search]);

  const picked = (items ?? []).filter((it) => selected.has(it.id));
  const pickedBytes = picked.reduce((n, it) => n + it.size_bytes, 0);
  const archivable = picked.filter((it) => !it.archived && it.status !== 'running');
  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  const pick = (test: (it: AnalysisSummary, now: number) => boolean) => {
    const now = Date.now();
    setSelected(new Set(shown.filter((it) => test(it, now)).map((it) => it.id)));
    setBulk(null);
  };
  const clearSelection = () => {
    setSelected(new Set());
    setBulk(null);
  };

  /** Archive ou supprime les analyses données, une par une, puis la base rend la place libérée. */
  const runBulk = async (action: 'archive' | 'delete', list: AnalysisSummary[]) => {
    setBusy(true);
    setNotice(null);
    let freed = 0;
    let done = 0;
    for (const it of list) {
      try {
        if (action === 'archive') {
          const updated = await analysisApi.archiveAnalysis(it.id);
          freed += updated.freed_bytes;
          setItems((prev) => prev?.map((i) => (i.id === it.id ? { ...i, archived: true, size_bytes: updated.size_bytes } : i)) ?? null);
        } else {
          await analysisApi.deleteAnalysis(it.id);
          freed += it.size_bytes;
          setItems((prev) => prev?.filter((i) => i.id !== it.id) ?? null);
          onDeleted(it.id);
        }
        done += 1;
      } catch (e) {
        fail(e, action === 'archive' ? 'Archivage impossible.' : 'Suppression impossible.');
      }
    }
    const after = await analysisApi.compactStorage().catch(() => null);
    if (after) setTotal(after.total_bytes);
    if (done) {
      const verb = action === 'archive' ? 'archivée' : 'supprimée';
      setNotice(`${done} analyse${done > 1 ? 's' : ''} ${verb}${done > 1 ? 's' : ''} : environ ${formatSize(freed)} libérés.`);
    }
    setBusy(false);
    setSelected(new Set());
    setBulk(null);
    setArchiving(null);
    setConfirming(null);
  };

  const choose = (f: string) => {
    setFilter(f);
    setTab('overview');
    setRenaming(false);
    setConfirmFolder(false);
  };

  const remove = (id: string) => runBulk('delete', (items ?? []).filter((i) => i.id === id));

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

  const listing = !current || tab === 'analyses';
  const asking = !!current && tab === 'questions';
  const heading =
    filter === ALL ? 'Toutes les analyses' : filter === NONE ? 'Sans dossier' : filter === ARCHIVED ? 'Archivées' : current?.name ?? '';

  return (
    <main className="mx-auto box-border max-w-[1240px] px-8 pb-[72px] pt-10">
      <div className="mb-6 flex flex-wrap items-end gap-4">
        <div className="flex flex-grow flex-col gap-1.5">
          <h1 className="nn-page-title">Historique</h1>
          <p className="m-0 text-base text-ink-muted">
            Vos analyses enregistrées, rangées par dossier.
            {total !== null && <> Espace occupé : <strong className="font-semibold text-ink-body">{formatSize(total)}</strong>.</>}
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
          {(counts[ARCHIVED] ?? 0) > 0 && (
            <>
              <div className="mx-3 my-1.5 border-t border-line" />
              {folderButton(ARCHIVED, 'Archivées', counts[ARCHIVED] ?? 0, true)}
            </>
          )}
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
            {listing && (
            <>
            <button
              type="button"
              aria-expanded={cleaning}
              onClick={() => {
                setCleaning((v) => !v);
                if (cleaning) clearSelection();
              }}
              className={`${smallButton} ml-auto ${cleaning ? 'bg-surface-3' : ''}`}
            >
              Nettoyer
            </button>
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher"
              aria-label="Rechercher une analyse"
              className="min-h-8 w-full max-w-[240px] rounded-full border border-line-strong bg-surface px-3 text-[13px] text-ink placeholder:text-ink-muted"
            />
            </>
            )}
          </div>

          {current && (
            <div role="tablist" aria-label="Affichage du dossier" className="flex gap-1 border-b border-line">
              {(
                [
                  ['overview', 'Vue d’ensemble'],
                  ['dashboard', 'Tableau de bord'],
                  ['analyses', `Analyses (${counts[current.id] ?? 0})`],
                  ['questions', 'Questions'],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={tab === key}
                  onClick={() => {
                    setTab(key);
                    setCleaning(false);
                    clearSelection();
                  }}
                  className={`-mb-px min-h-9 border-x-0 border-b-[3px] border-t-0 bg-transparent px-3.5 text-sm font-semibold ${
                    tab === key ? 'border-accent text-ink' : 'border-transparent text-ink-muted hover:text-ink'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {current && tab === 'overview' && (
            <FolderOverviewView folder={current} onOpen={(id) => {
              const it = items?.find((i) => i.id === id);
              if (it) onOpen(it);
            }} />
          )}
          {current && tab === 'dashboard' && <FolderDashboard folder={current} />}
          {asking && current && <FolderQuestionsView folder={current} />}

          {listing && cleaning && (
            <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-sm">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 text-ink-body">Sélectionner :</span>
                {CLEAN_PICKS.map(([label, test]) => (
                  <button key={label} type="button" onClick={() => pick(test)} className="min-h-7 rounded-full border border-line-strong bg-surface px-2.5 text-[13px] text-ink hover:bg-bg">
                    {label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2" aria-live="polite">
                <span className="flex-1 text-ink-body">
                  {picked.length
                    ? `${picked.length} analyse${picked.length > 1 ? 's' : ''} sélectionnée${picked.length > 1 ? 's' : ''} · ${formatSize(pickedBytes)}`
                    : 'Cochez des analyses, ou utilisez une sélection rapide.'}
                </span>
                {picked.length > 0 && !bulk && (
                  <>
                    {archivable.length > 0 && (
                      <button type="button" disabled={busy} onClick={() => setBulk('archive')} className={smallButton}>
                        Archiver
                      </button>
                    )}
                    <button type="button" disabled={busy} onClick={() => setBulk('delete')} className={`${smallButton} text-danger-text`}>
                      Supprimer
                    </button>
                    <button type="button" onClick={clearSelection} className={smallLink}>
                      Désélectionner
                    </button>
                  </>
                )}
              </div>
              {bulk && (
                <div role="alert" className="flex flex-wrap items-center gap-2 border-t border-line pt-2 text-ink-body">
                  <span className="flex-1">
                    {bulk === 'archive'
                      ? `Archiver ${archivable.length} analyse${archivable.length > 1 ? 's' : ''} ? Leurs documents d’origine seront supprimés ; synthèses et exports restent. Cela ne se défait pas.`
                      : `Supprimer définitivement ${picked.length} analyse${picked.length > 1 ? 's' : ''} (${formatSize(pickedBytes)}) ?`}
                  </span>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runBulk(bulk, bulk === 'archive' ? archivable : picked)}
                    className="min-h-8 rounded-lg border-none bg-[#9B2216] px-3 text-[13px] font-semibold text-white disabled:opacity-60"
                  >
                    {busy ? 'En cours…' : bulk === 'archive' ? 'Archiver' : 'Supprimer'}
                  </button>
                  <button type="button" disabled={busy} onClick={() => setBulk(null)} className={smallButton}>
                    Annuler
                  </button>
                </div>
              )}
            </div>
          )}

          {notice && (
            <p role="status" className="m-0 rounded-lg bg-success-soft px-3 py-2 text-sm text-success-text">
              {notice}
            </p>
          )}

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

          {listing && !items && !error && <div className="ad-shimmer h-40 rounded-[14px]" aria-label="Chargement de l'historique" />}
          {listing && items && shown.length === 0 && (
            <div className="rounded-[14px] border border-dashed border-line-strong bg-surface px-6 py-10 text-center text-ink-muted">
              {items.length === 0
                ? 'Aucune analyse pour l’instant.'
                : search.trim()
                  ? 'Aucune analyse ne correspond à cette recherche.'
                  : filter === NONE
                    ? 'Toutes vos analyses sont rangées.'
                    : filter === ARCHIVED
                      ? 'Aucune analyse archivée.'
                    : 'Ce dossier est vide : rangez-y une analyse avec son menu « Dossier ».'}
            </div>
          )}

          {listing && shown.length > 0 && (
            <ul className="m-0 list-none overflow-hidden rounded-[14px] border border-line bg-surface p-0">
              {shown.map((it) => {
                const [label, bg, fg] = STATUS[it.status];
                return (
                  <li
                    key={it.id}
                    className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 border-b border-line px-4 py-2.5 last:border-b-0 ${
                      selected.has(it.id) ? 'bg-accent-softer' : 'hover:bg-bg'
                    }`}
                  >
                    {cleaning && (
                      <input
                        type="checkbox"
                        checked={selected.has(it.id)}
                        onChange={() => toggle(it.id)}
                        aria-label={`Sélectionner l'analyse ${it.title}`}
                        className="h-4 w-4 shrink-0 accent-[var(--nn-accent)]"
                      />
                    )}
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
                        {it.archived && (
                          <span
                            className="shrink-0 rounded-full bg-surface-3 px-2 py-px text-[11px] font-semibold text-ink-muted"
                            title="Documents d’origine supprimés : la synthèse et les exports restent."
                          >
                            Archivée
                          </span>
                        )}
                      </span>
                      <span className="flex min-w-0 items-center gap-1.5 text-[12.5px] text-ink-muted">
                        <span className="shrink-0">
                          {formatDateTime(it.created_at)} · {it.mode_label} · {it.model_name} · {formatSize(it.size_bytes)} ·
                        </span>
                        {it.documents[0] && <FileBadge ext={extOf(it.documents[0])} size="sm" />}
                        <span className="min-w-0 truncate" title={it.documents.join('\n')}>
                          {it.documents.join(', ')}
                        </span>
                      </span>
                    </button>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {archiving === it.id ? (
                        <>
                          <span className="max-w-[360px] text-[13px] text-ink-body">
                            Supprimer ses documents d’origine pour libérer de la place ? La synthèse et les exports restent.
                          </span>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => runBulk('archive', [it])}
                            className="min-h-8 rounded-lg border-none bg-[#9B2216] px-3 text-[13px] font-semibold text-white"
                          >
                            Archiver
                          </button>
                          <button type="button" onClick={() => setArchiving(null)} className={smallButton}>
                            Annuler
                          </button>
                        </>
                      ) : confirming === it.id ? (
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
                          {!it.archived && it.status !== 'running' && (
                            <button
                              type="button"
                              onClick={() => {
                                setConfirming(null);
                                setArchiving(it.id);
                              }}
                              aria-label={`Archiver l'analyse ${it.title}`}
                              title="Supprimer les documents d’origine, garder la synthèse"
                              className={`${smallLink} text-ink-muted hover:text-ink`}
                            >
                              Archiver
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setArchiving(null);
                              setConfirming(it.id);
                            }}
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
