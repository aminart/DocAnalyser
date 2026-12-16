import React, { useEffect, useState } from 'react';
import { analysisApi } from './api';
import { SourcePanel } from './SourcePanel';
import { Analysis, Contradiction, SourceRequest, Theme, ThemesResult } from './types';
import {
  Disclaimer,
  Emphasis,
  FileBadge,
  Icons,
  ReportBanner,
  ReportTabs,
  docCountLabel,
  extOf,
  modelLabel,
  CoverageNote,
  FactNotice,
  GapsNote,
  OffSourceNotice,
  QuoteNotice,
  SourceRef,
  VisionNotice,
  shortDocName,
  themeColor,
} from './ui';

const ACTIONS_LABEL: Record<string, string> = {
  global: "Pistes d'action",
  transcript: 'Décisions et prochaines étapes',
  notes: 'Prochaines étapes',
};

const GAP_STYLE: Record<Contradiction['kind'], string> = {
  Contradiction: 'bg-danger-soft text-danger-text',
  Modification: 'bg-accent-softer text-accent-ink',
  Absence: 'bg-warning-soft text-warning-text',
};

/** Mode Comparaison : contradictions, modifications et absences, avec ce que dit chaque document. */
const Gaps: React.FC<{ gaps: Contradiction[]; exported: boolean; onSource: (r: SourceRequest) => void }> = ({
  gaps,
  exported,
  onSource,
}) => (
  <section id="ecarts" aria-labelledby="ecarts-h" className="flex scroll-mt-6 flex-col gap-[18px] rounded-2xl border border-line bg-surface px-9 py-7">
    <div className="flex flex-col gap-1">
      <h2 id="ecarts-h" className="m-0 text-2xl font-bold tracking-[-0.01em]">
        Écarts entre documents
      </h2>
      <span className="text-sm text-ink-muted">
        Contradictions, modifications d’une version à l’autre et points passés sous silence par un document.
      </span>
    </div>
    <ul className="m-0 flex list-none flex-col p-0">
      {gaps.map((g, i) => (
        <li key={i} className="flex flex-col gap-2.5 border-t border-surface-3 py-4">
          <span className="flex flex-wrap items-center gap-2.5">
            <span className={`rounded-full px-2.5 py-[3px] text-xs font-semibold ${GAP_STYLE[g.kind] ?? GAP_STYLE.Contradiction}`}>{g.kind}</span>
            <span className="text-base font-bold">{g.title}</span>
          </span>
          {g.body && <span className="text-[15px] leading-[1.55] text-ink-body">{g.body}</span>}
          {g.sides.length > 0 && (
            <span className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(220px,1fr))]">
              {g.sides.map((sd, k) => (
                <span key={k} className="flex flex-col gap-1 rounded-lg border border-line bg-bg px-3 py-2.5">
                  <SourceRef
                    exported={exported}
                    onClick={() => onSource({ document: sd.document, location: sd.location, text: sd.says })}
                    title={`Voir le passage d'origine : ${sd.document} — ${sd.location}`}
                    className={`inline-flex w-fit items-center gap-[5px] border-none bg-transparent p-0 text-xs font-semibold hover:text-accent-ink ${
                      sd.found === false ? 'text-warning-text' : 'text-ink-muted'
                    }`}
                  >
                    <Icons.file size={12} />
                    {[shortDocName(sd.document), sd.location].filter(Boolean).join(' ')}
                  </SourceRef>
                  {sd.says && <span className="text-[15px] leading-[1.5] text-ink">{sd.says}</span>}
                </span>
              ))}
            </span>
          )}
        </li>
      ))}
    </ul>
  </section>
);

const DEEPEN_HINT = 'Réécrit ce thème en version très détaillée à partir des passages des documents qui le concernent.';

/** « Approfondir ce thème », son suivi, son échec éventuel et le retour à la version précédente. */
const DeepenBar: React.FC<{
  analysis: Analysis;
  theme: Theme;
  index: number;
  onUpdate?: (a: Analysis) => void;
}> = ({ analysis, theme, index, onUpdate }) => {
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const d = analysis.deepening;
  const mine = d?.theme === index;
  const busy = sending || d?.status === 'running';

  const act = async (call: () => Promise<Analysis>) => {
    setSending(true);
    setError(null);
    try {
      onUpdate?.(await call());
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action impossible.');
    } finally {
      setSending(false);
    }
  };
  const start = () => act(() => analysisApi.deepenTheme(analysis.id, index));

  if (mine && d?.status === 'running') {
    return (
      <div role="status" className="flex items-center gap-3 rounded-xl bg-bg px-4 py-3 text-sm text-ink-body">
        <svg className="ad-spin shrink-0" width={18} height={18} viewBox="0 0 64 64" aria-hidden="true">
          <circle cx="32" cy="32" r="26" fill="none" stroke="var(--nn-line)" strokeWidth={8} />
          <path d="M32 6a26 26 0 0 1 26 26" fill="none" stroke="var(--nn-primary)" strokeWidth={8} strokeLinecap="round" />
        </svg>
        <span>
          Approfondissement en cours : relecture des passages et réécriture du thème. Comptez quelques minutes avec un
          modèle installé sur ce poste ; le reste de la synthèse reste consultable.
        </span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {mine && d?.status === 'failed' && (
        <p role="alert" className="m-0 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger-text">
          <span>L'approfondissement a échoué : {d.error}</span>
          <button
            type="button"
            onClick={() => act(() => analysisApi.dismissDeepening(analysis.id))}
            className="border-none bg-transparent p-0 text-sm font-semibold text-danger-text underline"
          >
            Fermer
          </button>
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 text-sm text-danger-text">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={start}
          disabled={busy}
          title={busy && !mine ? `Attendez la fin de l'approfondissement de « ${d?.title} »` : DEEPEN_HINT}
          className="inline-flex min-h-11 items-center gap-2 rounded-[10px] border border-line-strong bg-surface px-4 text-sm font-semibold text-ink hover:bg-bg disabled:opacity-50"
        >
          {mine && d?.status === 'failed' ? 'Réessayer' : theme.deepened ? 'Approfondir encore' : 'Approfondir ce thème'}
        </button>
        {theme.previous && (
          <button
            type="button"
            onClick={() => act(() => analysisApi.undoDeepen(analysis.id, index))}
            disabled={busy}
            className="min-h-11 border-none bg-transparent px-2 text-sm font-semibold text-accent underline-offset-2 hover:underline disabled:opacity-50"
          >
            Revenir à la version précédente
          </button>
        )}
        {theme.deepened && analysis.markdown_edited && (
          <span className="text-xs text-warning-text">
            Le texte exporté ayant été modifié à la main, il ne reprend pas cette version : voir l'onglet « Texte exporté ».
          </span>
        )}
      </div>
    </div>
  );
};

const scrollTo = (id: string) => (e: React.MouseEvent) => {
  e.preventDefault();
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
};

export const ThemesReport: React.FC<{
  analysis: Analysis;
  result: ThemesResult;
  onNewAnalysis: () => void;
  tabs?: ReportTabs;
  /** Analyse mise à jour (thème approfondi) ; sans lui, le bouton « Approfondir ce thème » est masqué. */
  onUpdate?: (a: Analysis) => void;
  /** Rendu figé pour l'export « Page web » : mêmes sections et même mise en page, sans les commandes de l'application. */
  exported?: boolean;
  /** Avec le « Détail » des éléments extraits sous chaque thème (désactivable à l'export des synthèses courtes). */
  annex?: boolean;
}> = ({ analysis, result, onNewAnalysis, tabs, onUpdate, exported = false, annex = true }) => {
  const [closed, setClosed] = useState<number[]>([]);
  const [source, setSource] = useState<SourceRequest | null>(null);
  const deepening = analysis.deepening?.status === 'running';

  // Thème en cours d'approfondissement : l'analyse est relue jusqu'à ce qu'il soit réécrit.
  useEffect(() => {
    if (!deepening || !onUpdate) return;
    let stopped = false;
    const timer = window.setInterval(async () => {
      try {
        const a = await analysisApi.getAnalysis(analysis.id);
        if (!stopped && a.deepening?.status !== 'running') onUpdate(a);
      } catch {
        /* nouvel essai au prochain passage */
      }
    }, 2000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [deepening, analysis.id, onUpdate]);
  const nDocs = analysis.documents.length;
  // Tout ce que le modèle a rédigé est affiché : le niveau a déjà réglé la profondeur de la synthèse.
  const showSources = analysis.cite;
  const actionsLabel =
    (analysis.mode === 'custom' && analysis.custom?.actions_label) || ACTIONS_LABEL[analysis.mode] || ACTIONS_LABEL.global;
  const gaps = result.contradictions ?? [];

  const themes = result.themes.map((t, i) => ({
    ...t,
    ...themeColor(i),
    num: i + 1,
    anchor: `theme-${i + 1}`,
    presence: `Présent dans ${t.documents.length}/${nDocs} document${nDocs > 1 ? 's' : ''}`,
    open: !closed.includes(i),
  }));

  const stats = [
    [result.stats.themes, 'grands thèmes'],
    [result.stats.points, 'points clés'],
    [result.stats.quotes, result.stats.quotes_exact === result.stats.quotes ? 'verbatims, tous vérifiés' : `verbatims (${result.stats.quotes_exact} vérifiés mot pour mot)`],
    ...(analysis.mode === 'compare'
      ? ([[gaps.length, gaps.length > 1 ? 'écarts entre documents' : 'écart entre documents']] as const)
      : []),
    [result.stats.actions, actionsLabel.toLowerCase()],
  ] as const;

  return (
    <>
      <ReportBanner
        analysis={analysis}
        onNewAnalysis={onNewAnalysis}
        tabs={tabs}
        exported={exported}
        showCopy
        chips={[analysis.mode_label, analysis.level_label, docCountLabel(nDocs), modelLabel(analysis)]}
      />

      <div className="mx-auto box-border flex max-w-[1280px] flex-wrap items-start gap-10 px-8 pb-24 pt-8">
        {/* Sommaire */}
        <aside
          aria-label="Sommaire"
          className="flex min-w-0 max-w-[300px] flex-[1_1_240px] flex-col gap-6 lg:sticky lg:top-6"
        >
          <nav className="flex flex-col gap-1">
            <span className="px-3 pb-2 text-xs font-semibold uppercase tracking-[0.08em] text-ink-body">Sommaire</span>
            <a href="#bref" onClick={scrollTo('bref')} className="flex items-center gap-2.5 rounded-lg px-3 py-[9px] font-semibold text-ink no-underline hover:bg-surface">
              En bref
            </a>
            {themes.map((t) => (
              <a
                key={t.anchor}
                href={`#${t.anchor}`}
                onClick={scrollTo(t.anchor)}
                className="flex items-center gap-2.5 rounded-lg px-3 py-[9px] text-ink no-underline hover:bg-surface"
              >
                <span
                  className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md text-xs font-bold"
                  style={{ background: t.soft, color: t.ink }}
                >
                  {t.num}
                </span>
                <span className="flex-grow font-medium leading-[1.3]">{t.title}</span>
                <span className="text-xs text-ink-muted">{t.points.length}</span>
              </a>
            ))}
            {gaps.length > 0 && (
              <a href="#ecarts" onClick={scrollTo('ecarts')} className="flex items-center gap-2.5 rounded-lg px-3 py-[9px] font-semibold text-ink no-underline hover:bg-surface">
                Écarts entre documents
                <span className="ml-auto text-xs font-normal text-ink-muted">{gaps.length}</span>
              </a>
            )}
            {result.actions.length > 0 && (
              <a href="#actions" onClick={scrollTo('actions')} className="flex items-center gap-2.5 rounded-lg px-3 py-[9px] font-semibold text-ink no-underline hover:bg-surface">
                {actionsLabel}
              </a>
            )}
          </nav>
          <div className="flex flex-col gap-2.5 border-t border-line pt-5">
            <span className="px-3 text-xs font-semibold uppercase tracking-[0.08em] text-ink-body">Sources</span>
            {result.sources.map((s) => {
              const doc = analysis.documents.find((d) => d.name === s.document);
              const unused = analysis.cite && s.citations === 0 && !result.themes.some((t) => t.documents.includes(s.document));
              return (
                <div key={s.document} className="flex flex-col gap-1 px-3 text-[13px]">
                  <div className="flex items-center gap-2.5" title={s.document}>
                    <FileBadge ext={extOf(s.document)} size="sm" />
                    <span className="min-w-0 flex-grow truncate">{s.document}</span>
                    {analysis.cite && <span className="text-ink-muted">{s.citations} cit.</span>}
                  </div>
                  {unused && <span className="pl-8 text-xs text-warning-text">Aucun élément retenu de ce document</span>}
                  {doc?.warnings.map((w) => (
                    <span key={w} className="pl-8 text-xs text-warning-text">
                      {w}
                    </span>
                  ))}
                </div>
              );
            })}
            <div className="px-3 pt-1">
              <CoverageNote coverage={result.coverage} />
              <GapsNote gaps={result.coverage_gaps} />
            </div>
          </div>
        </aside>

        {/* Contenu */}
        <main className="flex min-w-0 max-w-[820px] flex-[999_1_620px] flex-col gap-7">
          <section
            id="bref"
            aria-labelledby="bref-h"
            className="flex scroll-mt-6 flex-col gap-[22px] rounded-2xl bg-[#15171C] px-9 py-8 text-white dark:border dark:border-line dark:bg-surface-2"
          >
            <h2 id="bref-h" className="m-0 text-[13px] font-semibold uppercase tracking-[0.1em] text-[#C9CDF5]">
              En bref
            </h2>
            <p className="m-0 text-2xl font-normal leading-[1.45]">
              <Emphasis text={result.brief} />
            </p>
            <FactNotice facts={result.brief_unverified} />
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(150px,1fr))]">
              {stats.map(([value, label]) => (
                <div key={label} className="rounded-xl border border-[#343845] dark:border-line-strong px-4 py-3.5">
                  <div className="text-[26px] font-bold">{value}</div>
                  <div className="text-[13px] text-[#C2C6D0]">{label}</div>
                </div>
              ))}
            </div>
          </section>

          {/* Carte des thèmes */}
          <section aria-label="Vue d'ensemble des thèmes" className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(180px,1fr))]">
            {themes.map((t) => (
              <a
                key={t.anchor}
                href={`#${t.anchor}`}
                onClick={scrollTo(t.anchor)}
                className="flex flex-col gap-2.5 rounded-[14px] border border-line bg-surface p-[18px] text-ink no-underline transition hover:border-line-strong"
              >
                <span className="flex items-center justify-between">
                  <span
                    className="flex h-7 w-7 items-center justify-center rounded-lg font-bold"
                    style={{ background: t.soft, color: t.ink }}
                  >
                    {t.num}
                  </span>
                  <span className="text-xs text-ink-muted">{t.presence}</span>
                </span>
                <span className="text-[15px] font-bold leading-[1.3]">{t.title}</span>
                <span className="flex gap-[3px]" aria-label={`Présent dans ${t.documents.length} documents sur ${nDocs}`}>
                  {analysis.documents.map((d, k) => (
                    <span
                      key={d.id}
                      className="h-[5px] flex-grow rounded-[3px]"
                      style={{ background: k < t.documents.length ? t.ink : 'var(--nn-line)' }}
                    />
                  ))}
                </span>
              </a>
            ))}
          </section>

          {/* Thèmes */}
          {themes.map((t, i) => (
            <section
              key={t.anchor}
              id={t.anchor}
              aria-labelledby={`${t.anchor}-h`}
              className="scroll-mt-6 overflow-hidden rounded-2xl border border-line bg-surface"
            >
              <div className="h-1" style={{ background: t.ink }} />
              <div className="flex items-start gap-4 px-9 pb-2 pt-7">
                <span
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-lg font-bold"
                  style={{ background: t.soft, color: t.ink }}
                >
                  {t.num}
                </span>
                <div className="flex min-w-0 flex-grow flex-col gap-1">
                  <h2 id={`${t.anchor}-h`} className="m-0 text-2xl font-bold leading-[1.25] tracking-[-0.01em]">
                    {t.title}
                  </h2>
                  <span className="text-[13px] text-ink-muted">
                    {t.presence} · {t.points.length} point{t.points.length > 1 ? 's' : ''} clé{t.points.length > 1 ? 's' : ''}
                    {t.deepened && ' · approfondi'}
                  </span>
                </div>
                {!exported && <button
                  type="button"
                  onClick={() => setClosed(t.open ? [...closed, i] : closed.filter((x) => x !== i))}
                  aria-expanded={t.open}
                  aria-label={t.open ? 'Réduire le thème' : 'Déplier le thème'}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-[10px] border border-line bg-surface text-ink-muted hover:bg-bg"
                >
                  <Icons.chevron
                    size={18}
                    style={{ transform: `rotate(${t.open ? 180 : 0}deg)`, transition: 'transform 0.2s' }}
                  />
                </button>}
              </div>

              {t.open && (
                <div className="flex flex-col gap-6 px-9 pb-8 pt-2 sm:pl-[92px]">
                  <p className="m-0 text-[19px] leading-[1.6] text-ink">{t.summary}</p>
                  <FactNotice facts={t.unverified} />
                  {t.note && <p className="m-0 text-sm italic leading-normal text-ink-muted">{t.note}</p>}

                  <ul className="m-0 flex list-none flex-col gap-4 p-0">
                    {t.points.map((p, k) => (
                      <li key={k} className="flex gap-3.5">
                        <span className="mt-[9px] h-[7px] w-[7px] shrink-0 rounded-full" style={{ background: t.ink }} />
                        <div className="flex flex-col gap-1.5">
                          <span className="text-base font-bold leading-[1.4]">{p.lead}</span>
                          {p.body && (
                            <span className=" text-[17px] leading-[1.6] text-ink-body">{p.body}</span>
                          )}
                          <FactNotice facts={p.unverified} />
                          <OffSourceNotice facts={p.off_source} />
                          {p.reviewed === 'corrected' && (
                            <span className="text-xs text-ink-muted">Corrigé à la relecture de fidélité</span>
                          )}
                          {showSources && <VisionNotice sources={p.sources} />}
                          {showSources && p.sources.length > 0 && (
                            <span className="flex flex-wrap gap-1.5">
                              {p.sources.map((s, j) => (
                                <SourceRef
                                  key={j}
                                  exported={exported}
                                  onClick={() =>
                                    setSource({ document: s.document, location: s.location, text: `${p.lead} ${p.body}`.trim() })
                                  }
                                  title={
                                    s.found === false
                                      ? `Repère « ${s.location} » introuvable dans ${s.document} : cliquer pour voir le passage le plus proche`
                                      : `Voir le passage d'origine : ${s.document} — ${s.location}`
                                  }
                                  className={`inline-flex items-center gap-[5px] rounded-md border px-2 py-0.5 text-xs transition hover:border-accent hover:text-accent-ink ${
                                    s.found === false
                                      ? 'border-dashed border-warning bg-surface text-warning-text'
                                      : 'border-line bg-bg text-ink-muted'
                                  }`}
                                >
                                  <Icons.file size={12} />
                                  {[shortDocName(s.document), s.location].filter(Boolean).join(' ')}
                                </SourceRef>
                              ))}
                            </span>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>

                  {t.quote && (
                    <figure
                      className={`m-0 flex flex-col gap-2.5 rounded-xl px-[26px] py-[22px] ${
                        t.quote_check === 'absent' ? 'border border-dashed border-warning' : ''
                      }`}
                      style={{ background: t.quote_check === 'absent' ? 'var(--nn-surface)' : t.soft }}
                    >
                      <blockquote className="m-0 text-[21px] italic leading-normal text-ink">
                        « {t.quote} »
                      </blockquote>
                      {t.quote_by && (
                        <figcaption className="text-[13px] font-semibold" style={{ color: t.ink }}>
                          {t.quote_by}
                        </figcaption>
                      )}
                      <QuoteNotice check={t.quote_check} />
                      {!exported && <button
                        type="button"
                        onClick={() => setSource({ document: '', location: '', text: t.quote })}
                        className="w-fit border-none bg-transparent p-0 text-[13px] font-semibold text-accent underline-offset-2 hover:underline"
                      >
                        Voir dans le document
                      </button>}
                    </figure>
                  )}

                  {t.nuance && (
                    <div className="flex gap-3 rounded-xl border border-dashed border-line-dashed px-[18px] py-4">
                      <Icons.nuance size={20} className="mt-0.5 shrink-0 text-ink-muted" />
                      <div className="flex flex-col gap-0.5">
                        <span className="text-[13px] font-bold text-ink-muted">Nuance / point de divergence</span>
                        <span className="text-[15px] leading-[1.55] text-ink-body">{t.nuance}</span>
                      </div>
                    </div>
                  )}

                  {annex && t.details && t.details.length > 0 && (
                    <details className="group rounded-xl border border-line px-[18px] py-3">
                      <summary className="cursor-pointer text-sm font-semibold text-ink-muted marker:text-ink-subtle">
                        Détail : {t.details.length} élément{t.details.length > 1 ? 's' : ''} extrait
                        {t.details.length > 1 ? 's' : ''} des documents
                      </summary>
                      <ul className="m-0 mt-3 flex list-disc flex-col gap-1.5 pl-5">
                        {t.details.map((d, k) => (
                          <li key={k} className="text-[15px] leading-[1.5] text-ink-body">
                            {d.text}
                            {d.document && (
                              <SourceRef
                                exported={exported}
                                onClick={() => setSource({ document: d.document, location: d.location, text: d.text })}
                                className="ml-2 border-none bg-transparent p-0 text-xs text-ink-muted underline-offset-2 hover:text-accent-ink hover:underline"
                              >
                                {[shortDocName(d.document), d.location].filter(Boolean).join(' ')}
                              </SourceRef>
                            )}
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}

                  {onUpdate && !exported && <DeepenBar analysis={analysis} theme={result.themes[i]} index={i} onUpdate={onUpdate} />}
                </div>
              )}
            </section>
          ))}

          {gaps.length > 0 && <Gaps gaps={gaps} exported={exported} onSource={setSource} />}

          {/* Pistes d'action */}
          {result.actions.length > 0 && (
            <section
              id="actions"
              aria-labelledby="actions-h"
              className="flex scroll-mt-6 flex-col gap-[18px] rounded-2xl border border-line bg-surface px-9 py-7"
            >
              <h2 id="actions-h" className="m-0 text-2xl font-bold tracking-[-0.01em]">
                {actionsLabel}
              </h2>
              <ol className="m-0 flex list-none flex-col p-0">
                {result.actions.map((a, i) => {
                  const c = a.theme ? themeColor(a.theme - 1) : null;
                  return (
                    <li key={i} className="flex items-start gap-4 border-t border-surface-3 py-4">
                      <span className="w-7 shrink-0 text-[28px] leading-none text-ink-subtle">{i + 1}</span>
                      <div className="flex flex-grow flex-col gap-1.5">
                        <span className="text-base font-bold">{a.title}</span>
                        <span className="text-[15px] leading-[1.55] text-ink-body">{a.body}</span>
                      </div>
                      {c && (
                        <span
                          className="whitespace-nowrap rounded-full px-2.5 py-[3px] text-xs font-semibold"
                          style={{ background: c.soft, color: c.ink }}
                        >
                          Thème {a.theme}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </section>
          )}

          <Disclaimer />
        </main>
      </div>
      {!exported && <SourcePanel analysisId={analysis.id} request={source} onClose={() => setSource(null)} />}
    </>
  );
};
