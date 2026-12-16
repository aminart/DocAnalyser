import React, { useEffect, useState } from 'react';
import { analysisApi } from './api';
import { FolderOverview, FolderSynthesis, HistoryFolder, ModelInfo, SourceRef } from './types';
import { FactNotice, shortDocName } from './ui';

const POLL_MS = 1500;
const EXPORTS = [
  ['docx', 'Word'],
  ['pdf', 'PDF'],
  ['html', 'Page web'],
  ['md', 'Markdown'],
] as const;

const day = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
const dayShort = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const when = (iso?: string) =>
  iso ? new Date(iso).toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

const card = 'rounded-[14px] border border-line bg-surface px-5 py-4';
const section = 'm-0 mb-2.5 text-xs font-bold uppercase tracking-[0.07em] text-ink-body';
const smallButton = 'min-h-8 rounded-lg border border-line-strong bg-surface px-3 text-[13px] font-semibold text-ink hover:bg-bg disabled:opacity-50';
const countTag = 'ml-1.5 whitespace-nowrap rounded-full bg-surface-3 px-2 py-px text-[11px] font-semibold text-ink-muted';

/** Extraits des documents d'origine qui appuient un point d'accord ou une divergence. */
const Cites: React.FC<{ sources?: SourceRef[] }> = ({ sources }) =>
  sources && sources.length > 0 ? (
    <span className="mt-0.5 block text-xs text-ink-muted">
      {sources.map((x) => [shortDocName(x.document), x.location].filter(Boolean).join(' ')).join(' · ')}
    </span>
  ) : null;

/** Synthèse croisée : thèmes communs, apports propres, puis seulement les rubriques que le modèle a remplies. */
const Synthesis: React.FC<{
  folderId: string;
  synthesis: FolderSynthesis;
  onRedo: () => void;
  busy: boolean;
  modelPicker: React.ReactNode;
}> = ({ folderId, synthesis: s, onRedo, busy, modelPicker }) => {
  const [exporting, setExporting] = useState(false);
  const titles = s.analysis_titles ?? [];
  const names = (idx: number[]) => idx.map((i) => titles[i]).filter(Boolean).join(', ');
  // Rédaction thème par thème : chaque case dit ce que l'analyse dit du thème
  const written = (s.themes ?? []).some((t) => (t.positions?.length ?? 0) > 0);
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2.5">
        <span className="rounded-full bg-ia-soft px-2.5 py-0.5 text-xs font-bold text-ia">Synthèse croisée</span>
        <span className="flex-1 text-[13px] text-ink-muted">
          Faite le {when(s.created_at)} avec {s.model_name}, à partir des {plural(titles.length, 'synthèse')} du dossier,
          chaque thème vérifié sur des extraits des documents d’origine (sauf analyses archivées, dont il ne reste que la
          synthèse)
        </span>
        {modelPicker}
        <button type="button" onClick={onRedo} disabled={busy} className={smallButton}>
          Refaire
        </button>
        <span className="relative">
          <button type="button" aria-expanded={exporting} onClick={() => setExporting((v) => !v)} className={smallButton}>
            Exporter ▾
          </button>
          {exporting && (
            <span className="absolute right-0 top-9 z-10 flex min-w-[140px] flex-col rounded-lg border border-line bg-surface py-1 shadow-lg">
              {EXPORTS.map(([fmt, label]) => (
                <a
                  key={fmt}
                  href={analysisApi.folderSynthesisExportUrl(folderId, fmt)}
                  download
                  onClick={() => setExporting(false)}
                  className="px-3 py-1.5 text-sm text-ink no-underline hover:bg-bg"
                >
                  {label}
                </a>
              ))}
            </span>
          )}
        </span>
      </div>
      {s.stale && (
        <p className="m-0 mb-3 rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-warning-text">
          Le dossier a changé depuis cette synthèse (analyse ajoutée, retirée ou terminée) : « Refaire » la met à jour.
        </p>
      )}
      {s.summary && (
        <p className="m-0 mb-4 text-[14.5px] text-ink-body">
          {s.summary} <FactNotice facts={s.summary_unverified} />
        </p>
      )}

      <p className={section}>Thèmes communs</p>
      <div className="flex flex-col gap-3">
        {(s.themes ?? []).map((t) => {
          const absent = titles.map((_, i) => i).filter((i) => !t.analyses.includes(i) && !t.positions?.some((p) => p.analysis === i));
          return (
            <article key={t.title} className="rounded-xl border border-line px-4 py-3">
              <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                <h3 className="m-0 text-[15px] font-semibold text-ink">{t.title}</h3>
                <span className={countTag} title={names(t.analyses)}>
                  {t.analyses.length} analyse{t.analyses.length > 1 ? 's' : ''} sur {titles.length}
                </span>
              </div>
              {t.description && <p className="m-0 mt-0.5 text-[13px] text-ink-muted">{t.description}</p>}
              <FactNotice facts={t.unverified} />
              {written && (t.positions?.length ?? 0) > 0 ? (
                <ul className="m-0 mt-2 flex list-none flex-col gap-1.5 p-0 text-sm">
                  {t.positions!.map((p) => (
                    <li key={p.analysis} className="flex gap-2">
                      <span className="mt-[7px] h-[7px] w-[7px] shrink-0 rounded-full bg-accent" />
                      <span className="min-w-0">
                        <span className="font-semibold text-ink">{titles[p.analysis]}</span>
                        <span className="text-ink-muted"> : </span>
                        <span className="text-ink-body">{p.text}</span>
                        <Cites sources={p.sources} />
                        <FactNotice facts={p.unverified} />
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="m-0 mt-1.5 text-[13px] text-ink-body">Abordé par : {names(t.analyses) || '—'}</p>
              )}
              {absent.length > 0 && (
                <p className="m-0 mt-1.5 text-xs text-ink-muted">Pas abordé par : {names(absent)}</p>
              )}
            </article>
          );
        })}
      </div>

      {(s.specifics?.length ?? 0) > 0 && (
        <>
          <p className={`${section} mt-4`}>Ce que chaque analyse apporte en propre</p>
          <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
            {s.specifics!.map((x) => (
              <li key={x.analysis} className="flex gap-2">
                <span className="mt-[7px] h-[7px] w-[7px] shrink-0 rounded-full bg-ia" />
                <span className="min-w-0">
                  <span className="font-semibold text-ink">{titles[x.analysis]}</span>
                  <span className="text-ink-muted"> : </span>
                  <span className="text-ink-body">{x.text}</span>
                  <FactNotice facts={x.unverified} />
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {(s.key_figures?.length ?? 0) > 0 && (
        <>
          <p className={`${section} mt-4`}>Chiffres clés</p>
          <ul className="m-0 list-disc pl-[18px] text-sm">
            {s.key_figures!.map((f) => (
              <li key={f.text} className="mb-1.5">
                {f.text}
                {f.analyses.length > 0 && <span className="text-ink-muted"> ({names(f.analyses)})</span>}
                <FactNotice facts={f.unverified} />
              </li>
            ))}
          </ul>
        </>
      )}

      {((s.agreements?.length ?? 0) > 0 || (s.divergences?.length ?? 0) > 0) && (
        <div className={`mt-4 grid gap-4 ${(s.agreements?.length ?? 0) > 0 && (s.divergences?.length ?? 0) > 0 ? 'md:grid-cols-2' : ''}`}>
          {(s.agreements?.length ?? 0) > 0 && (
            <div>
              <p className={`${section} text-success-text`}>Points d’accord</p>
              <ul className="m-0 list-disc pl-[18px] text-sm">
                {s.agreements!.map((a, k) => (
                  <li key={a} className="mb-1.5">
                    {a}
                    <Cites sources={s.agreement_sources?.[k]} />
                    <FactNotice facts={s.agreement_unverified?.[k]} />
                  </li>
                ))}
              </ul>
            </div>
          )}
          {(s.divergences?.length ?? 0) > 0 && (
            <div>
              <p className={`${section} text-warning-text`}>Divergences</p>
              <ul className="m-0 list-disc pl-[18px] text-sm">
                {s.divergences!.map((d) => (
                  <li key={d.text} className="mb-1.5" title={names(d.analyses)}>
                    {d.text}
                    {d.analyses.length > 0 && <span className={countTag}>{plural(d.analyses.length, 'analyse')}</span>}
                    <Cites sources={d.sources} />
                    <FactNotice facts={d.unverified} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {(s.recommendations?.length ?? 0) > 0 && (
        <>
          <p className={`${section} mt-4`}>Recommandations réunies</p>
          <ol className="m-0 list-decimal pl-5 text-sm">
            {s.recommendations!.map((r) => (
              <li key={r.title} className="mb-1.5" title={names(r.analyses)}>
                {r.title}
                {r.analyses.length > 0 && <span className={countTag}>{plural(r.analyses.length, 'analyse')}</span>}
                <FactNotice facts={r.unverified} />
              </li>
            ))}
          </ol>
        </>
      )}

      {(
        [
          ['Questions ouvertes', s.open_questions, s.open_questions_unverified],
          ['Évolution dans le temps', s.evolution, s.evolution_unverified],
        ] as const
      ).map(([label, items, flags]) =>
        (items?.length ?? 0) > 0 ? (
          <React.Fragment key={label}>
            <p className={`${section} mt-4`}>{label}</p>
            <ul className="m-0 list-disc pl-[18px] text-sm">
              {items!.map((x, k) => (
                <li key={x} className="mb-1.5">
                  {x}
                  <FactNotice facts={flags?.[k]} />
                </li>
              ))}
            </ul>
          </React.Fragment>
        ) : null,
      )}
    </>
  );
};

/** Vue d'ensemble d'un dossier : chiffres et thèmes de chaque analyse (sans IA), synthèse croisée à la demande. */
export const FolderOverviewView: React.FC<{ folder: HistoryFolder; onOpen: (analysisId: string) => void }> = ({ folder, onOpen }) => {
  const [data, setData] = useState<FolderOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelId, setModelId] = useState('');
  const running = data?.synthesis?.status === 'running';

  useEffect(() => {
    analysisApi.listModels().then((list) => setModels(list.filter((m) => m.configured))).catch(() => undefined);
  }, []);
  useEffect(() => {
    setModelId(data?.synthesis?.model_id ?? '');
  }, [folder.id, data?.synthesis?.model_id]);

  useEffect(() => {
    setData(null);
    setError(null);
    analysisApi.folderOverview(folder.id).then(setData).catch((e: Error) => setError(e.message));
  }, [folder.id]);

  // Synthèse en cours : relue jusqu'à la fin.
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      analysisApi.folderOverview(folder.id).then(setData).catch(() => undefined);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [folder.id, running]);

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      const synthesis = await analysisApi.startFolderSynthesis(folder.id, modelId);
      setData((d) => (d ? { ...d, synthesis } : d));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'La synthèse n’a pas pu être lancée.');
    } finally {
      setStarting(false);
    }
  };

  if (!data) {
    return error ? (
      <p role="alert" className="m-0 text-sm text-danger-text">{error}</p>
    ) : (
      <div className="ad-shimmer h-40 rounded-[14px]" aria-label="Chargement de la vue d'ensemble" />
    );
  }
  const { stats, synthesis } = data;
  if (!stats.analyses) {
    return (
      <div className="rounded-[14px] border border-dashed border-line-strong bg-surface px-6 py-10 text-center text-ink-muted">
        Ce dossier ne contient encore aucune analyse terminée.
      </div>
    );
  }
  const done = synthesis?.status === 'done' || (synthesis?.themes?.length ?? 0) > 0;
  const modelPicker = models.length > 1 && (
    <label className="flex items-center gap-1.5 text-[13px] text-ink-muted">
      Modèle
      <select
        value={modelId}
        onChange={(e) => setModelId(e.target.value)}
        className="min-h-8 max-w-[220px] rounded-lg border border-line-strong bg-surface px-2 text-[13px] text-ink"
      >
        <option value="">Celui de la dernière analyse</option>
        {models.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
            {m.provider_label ? ` (${m.provider_label})` : ''}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <div className="flex flex-col gap-3.5">
      <div className={`${card} flex flex-wrap items-baseline gap-x-6 gap-y-1 text-sm text-ink-muted`}>
        {(
          [
            [stats.analyses, 'analyse', 'analyses'],
            [stats.documents, 'document', 'documents'],
            [stats.themes, 'thème', 'thèmes'],
            [stats.points, 'point clé', 'points clés'],
            [stats.sources, 'source citée', 'sources citées'],
          ] as const
        ).map(([n, one, many]) => (
          <span key={one}>
            <b className="mr-1 text-lg text-ink">{n}</b>
            {n > 1 ? many : one}
          </span>
        ))}
        <span>{stats.first === stats.last ? `le ${day(stats.first)}` : `du ${day(stats.first)} au ${day(stats.last)}`}</span>
      </div>

      <section aria-label="Synthèse croisée" className={`${card} border-[#D9CFEE]`}>
        {error && (
          <p role="alert" className="m-0 mb-3 text-sm text-danger-text">{error}</p>
        )}
        {running ? (
          <div className="flex flex-col gap-2" aria-live="polite">
            <span className="text-sm text-ink-muted">
              Synthèse croisée en cours avec {synthesis?.model_name} : le modèle compare les {plural(stats.analyses, 'analyse')}
              {synthesis?.step ? ` · ${synthesis.step}` : ''}…
            </span>
            <div className="ad-shimmer h-24 rounded-lg" />
          </div>
        ) : done && synthesis ? (
          <>
            {synthesis.status === 'failed' && (
              <p role="alert" className="m-0 mb-3 text-sm text-danger-text">
                La dernière mise à jour a échoué : {synthesis.error}
              </p>
            )}
            <Synthesis folderId={folder.id} synthesis={synthesis} onRedo={start} busy={starting} modelPicker={modelPicker} />
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <span className="rounded-full bg-ia-soft px-2.5 py-0.5 text-xs font-bold text-ia">Synthèse croisée</span>
            <span className="flex-1 text-sm text-ink-body">
              {stats.analyses < 2
                ? 'Il faut au moins deux analyses terminées dans le dossier pour les croiser.'
                : `Le modèle compare les ${stats.analyses} synthèses du dossier, puis rédige chaque thème commun à partir des documents d’origine : ce que dit chaque analyse et ce que chacune apporte en propre ; accords, divergences, recommandations, chiffres clés ou questions ouvertes n’apparaissent que s’il y en a.`}
              {synthesis?.status === 'failed' && <span className="block text-danger-text">{synthesis.error}</span>}
            </span>
            {modelPicker}
            <button
              type="button"
              onClick={start}
              disabled={starting || stats.analyses < 2}
              className="inline-flex min-h-9 items-center rounded-[10px] border-none bg-primary px-4 text-sm font-semibold text-white hover:bg-primary-hover disabled:opacity-50"
            >
              Faire la synthèse du dossier
            </button>
          </div>
        )}
      </section>

      <section aria-label="Thèmes de chaque analyse" className={card}>
        <p className={section}>Thèmes de chaque analyse</p>
        {data.analyses.map((a) => (
          <div key={a.id} className="flex flex-wrap gap-x-3 gap-y-1.5 border-b border-surface-3 py-2 text-sm last:border-b-0">
            <button
              type="button"
              onClick={() => onOpen(a.id)}
              className="w-[260px] shrink-0 border-none bg-transparent p-0 text-left text-ink"
            >
              <span className="block font-semibold hover:text-accent-ink">{a.title}</span>
              <span className="block text-[12.5px] text-ink-muted">
                {dayShort(a.created_at)} · {a.mode_label} · {plural(a.documents, 'document')}
                {a.archived && ' · archivée'}
              </span>
            </button>
            <span className="flex min-w-0 flex-1 flex-wrap content-start gap-1">
              {a.sections.map((t) => (
                <span key={t} className="rounded-full bg-surface-3 px-2.5 py-0.5 text-[12.5px] text-ink-body">
                  {t}
                </span>
              ))}
            </span>
          </div>
        ))}
      </section>
    </div>
  );
};
