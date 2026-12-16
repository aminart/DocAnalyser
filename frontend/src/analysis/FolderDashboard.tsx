import React, { useEffect, useState } from 'react';
import { analysisApi } from './api';
import { FolderOverview, HistoryFolder } from './types';

/**
 * Tableau de bord d'un dossier : uniquement des données déjà présentes (analyses, synthèse croisée enregistrée).
 * Aucun appel au modèle ; une section sans données n'est pas affichée, et un chiffre « à vérifier » n'y figure pas.
 */

const card = 'rounded-[14px] border border-line bg-surface px-5 py-4';
const section = 'm-0 mb-3 flex items-baseline justify-between gap-3 text-xs font-bold uppercase tracking-[0.07em] text-ink-body';
const hint = 'text-xs font-normal normal-case tracking-normal text-ink-muted';
const monthYear = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { month: 'short', year: 'numeric' });
const dayShort = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n > 1 ? many : one}`;

/** Le chiffre mis en avant : recopié tel quel depuis le texte (premier nombre, avec son unité ou « sur N »). */
export const headline = (text: string): string | null => {
  const m = text.match(/\d[\d   .,]*\d|\d/);
  if (!m || m.index === undefined) return null;
  const rest = text.slice(m.index + m[0].length);
  const unit = rest.match(/^\s?(%|€|k€|M€|\/\s?\d+|\s?sur\s\d[\d   .,]*\d?)/);
  return (m[0] + (unit ? unit[0] : '')).trim();
};

const Tile: React.FC<{ n: number | string; label: string; extra?: string }> = ({ n, label, extra }) => (
  <div className={`${card} min-w-[150px] flex-1`}>
    <div className="text-[30px] font-bold leading-tight text-ink">{n}</div>
    <div className="text-[13px] text-ink-muted">{label}</div>
    {extra && <div className="mt-1 text-xs text-ink-muted">{extra}</div>}
  </div>
);

export const FolderDashboard: React.FC<{ folder: HistoryFolder }> = ({ folder }) => {
  const [data, setData] = useState<FolderOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setData(null);
    setError(null);
    analysisApi.folderOverview(folder.id).then(setData).catch((e: Error) => setError(e.message));
  }, [folder.id]);

  if (!data) {
    return error ? (
      <p role="alert" className="m-0 text-sm text-danger-text">{error}</p>
    ) : (
      <div className="ad-shimmer h-40 rounded-[14px]" aria-label="Chargement du tableau de bord" />
    );
  }
  const { stats, analyses } = data;
  if (!stats.analyses) {
    return (
      <div className="rounded-[14px] border border-dashed border-line-strong bg-surface px-6 py-10 text-center text-ink-muted">
        Ce dossier ne contient encore aucune analyse terminée.
      </div>
    );
  }
  const s = data.synthesis?.themes?.length ? data.synthesis : null;
  const titles = s?.analysis_titles ?? [];
  const archived = analyses.filter((a) => a.archived).length;
  const period =
    stats.first && stats.last
      ? monthYear(stats.first) === monthYear(stats.last)
        ? monthYear(stats.first)
        : `${monthYear(stats.first)} → ${monthYear(stats.last)}`
      : undefined;

  // Fiabilité : seulement s'il y a des points clés
  const rel = data.reliability && data.reliability.points > 0 ? data.reliability : null;
  const pct = (n: number) => Math.round((100 * n) / (rel?.points || 1));

  // Qui parle de quoi : thèmes communs de la synthèse croisée
  const matrix = s?.themes ?? [];
  const speaks = (t: (typeof matrix)[number], i: number) =>
    t.analyses.includes(i) || !!t.positions?.some((p) => p.analysis === i);

  // Chiffres clés : jamais ceux qui sont « à vérifier »
  const figures = (s?.key_figures ?? []).filter((f) => !f.unverified?.length);

  // Coup d'œil : seulement les rubriques non vides
  const glance = (
    [
      [s?.agreements?.length ?? 0, 'point d’accord', 'points d’accord', 'text-success-text'],
      [s?.divergences?.length ?? 0, 'divergence', 'divergences', 'text-warning-text'],
      [s?.specifics?.length ?? 0, 'apport propre à une analyse', 'apports propres à une analyse', 'text-ia'],
      [s?.recommendations?.length ?? 0, 'recommandation', 'recommandations', 'text-ink'],
      [s?.open_questions?.length ?? 0, 'question ouverte', 'questions ouvertes', 'text-ink'],
    ] as const
  ).filter(([n]) => n > 0);

  // Frise : position selon la date (régulière si tout est du même jour)
  const times = analyses.map((a) => new Date(a.created_at).getTime());
  const span = Math.max(...times) - Math.min(...times);
  const at = (k: number) => (span > 0 ? (100 * (times[k] - Math.min(...times))) / span : analyses.length > 1 ? (100 * k) / (analyses.length - 1) : 50);
  const maxDocs = Math.max(1, ...analyses.map((a) => a.documents || 0));
  const subjects = data.subjects ?? [];

  const matrixCard = matrix.length > 0 && (
    <section aria-label="Qui parle de quoi" className={`${card} min-w-0`}>
      <p className={section}>
        Qui parle de quoi <span className={hint}>thèmes communs de la synthèse croisée</span>
      </p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-sm">
          <thead>
            <tr>
              <th />
              {titles.map((name, i) => (
                <th key={i} title={name} className="w-9 pb-2 text-center text-xs font-semibold text-ink-muted">
                  {i + 1}
                </th>
              ))}
              <th className="w-24 pb-2 text-right text-xs font-semibold text-ink-muted">analyses</th>
            </tr>
          </thead>
          <tbody>
            {matrix.map((t) => {
              const n = titles.filter((_, i) => speaks(t, i)).length;
              return (
                <tr key={t.title} className="border-t border-surface-3">
                  <td className="py-2 pr-3 font-semibold text-ink-body">{t.title}</td>
                  {titles.map((name, i) => (
                    <td key={i} className="text-center" title={`${name} : ${speaks(t, i) ? 'en parle' : 'n’en parle pas'}`}>
                      {speaks(t, i) ? (
                        <span className="inline-block h-3.5 w-3.5 rounded-full bg-accent" aria-label="en parle" />
                      ) : (
                        <span className="inline-block h-3 w-3 rounded-full border-2 border-line-strong" aria-label="n’en parle pas" />
                      )}
                    </td>
                  ))}
                  <td className="whitespace-nowrap text-right text-xs text-ink-muted">
                    <span className="mr-2 inline-block h-2 rounded bg-accent align-middle" style={{ width: `${(48 * n) / titles.length}px` }} />
                    {n} / {titles.length}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 text-xs text-ink-muted">
        {titles.map((name, i) => (
          <span key={i}>
            <b className="text-ink">{i + 1}</b> {name}
          </span>
        ))}
      </div>
    </section>
  );

  const figuresCard = figures.length > 0 && (
    <section aria-label="Chiffres clés" className={card}>
      <p className={section}>Chiffres clés</p>
      {figures.map((f) => {
        const big = headline(f.text);
        return (
          <div key={f.text} className="border-t border-surface-3 py-2.5 first-of-type:border-t-0 first-of-type:pt-0">
            {big && <div className="text-[26px] font-bold leading-tight text-accent">{big}</div>}
            <div className="text-sm text-ink-body">{f.text}</div>
            {f.analyses.length > 0 && (
              <div className="text-xs text-ink-muted">{f.analyses.map((i) => titles[i]).filter(Boolean).join(', ')}</div>
            )}
          </div>
        );
      })}
    </section>
  );

  const timeline = analyses.length > 1 && (
    <section aria-label="Frise des analyses" className={`${card} min-w-0`}>
      <p className={section}>
        Frise des analyses <span className={hint}>taille = nombre de documents</span>
      </p>
      <div className="relative mx-16 h-[150px]">
        <div className="absolute inset-x-0 top-[68px] border-t-2 border-line" />
        {analyses.map((a, k) => {
          const size = 12 + Math.round(14 * Math.sqrt((a.documents || 0) / maxDocs));
          const above = k % 2 === 0;
          return (
            <React.Fragment key={a.id}>
              <span
                title={`${a.title} · ${dayShort(a.created_at)} · ${plural(a.documents, 'document')}${a.archived ? ' · archivée' : ''}`}
                className={`absolute top-[68px] -translate-x-1/2 -translate-y-1/2 rounded-full ${a.archived ? 'border-2 border-dashed border-accent bg-surface' : 'bg-accent'} shadow-[0_0_0_2px_#fff]`}
                style={{ left: `${at(k)}%`, width: size, height: size }}
              />
              <span
                className="absolute w-[130px] -translate-x-1/2 text-center text-xs leading-tight text-ink-body"
                style={{ left: `${at(k)}%`, top: above ? 4 : 88 }}
              >
                <span className="line-clamp-2">{a.title}</span>
                <span className="block text-[11px] text-ink-muted">
                  {dayShort(a.created_at)} · {plural(a.documents, 'doc')}
                  {a.archived && ' · archivée'}
                </span>
              </span>
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );

  const glanceCard = glance.length > 0 && (
    <section aria-label="Synthèse croisée en un coup d’œil" className={card}>
      <p className={section}>Synthèse croisée en un coup d’œil</p>
      <div className="grid grid-cols-2 gap-2.5">
        {glance.map(([n, one, many, color]) => (
          <div key={one} className="rounded-[10px] bg-surface-2 px-3 py-2.5">
            <b className={`block text-[22px] ${color}`}>{n}</b>
            <span className="text-xs text-ink-muted">{n > 1 ? many : one}</span>
          </div>
        ))}
      </div>
    </section>
  );

  const pair = (left: React.ReactNode, right: React.ReactNode, cols: string) =>
    left || right ? <div className={`grid gap-3.5 ${left && right ? cols : ''}`}>{left}{right}</div> : null;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap gap-3.5">
        <Tile n={stats.analyses} label={stats.analyses > 1 ? 'analyses' : 'analyse'} extra={archived ? `dont ${plural(archived, 'archivée')}` : undefined} />
        {stats.documents > 0 && <Tile n={stats.documents} label={stats.documents > 1 ? 'documents' : 'document'} />}
        {stats.points > 0 && (
          <Tile n={stats.points} label={stats.points > 1 ? 'points clés' : 'point clé'} extra={stats.themes ? `dans ${plural(stats.themes, 'thème')}` : undefined} />
        )}
        {stats.sources > 0 && <Tile n={stats.sources} label={stats.sources > 1 ? 'sources citées' : 'source citée'} extra={period} />}
        {rel && (
          <div className={`${card} min-w-[260px] flex-[1.4]`}>
            <div className="text-[13px] font-semibold text-ink-body">Fiabilité des synthèses</div>
            <div className="my-2 flex h-2 gap-0.5 overflow-hidden rounded bg-surface-3" role="img"
                 aria-label={`${pct(rel.sourced)} % sourcés, ${rel.unverified} à vérifier, ${rel.no_source} sans source`}>
              {rel.sourced > 0 && <i className="block rounded bg-success" style={{ width: `${pct(rel.sourced)}%` }} />}
              {rel.unverified > 0 && <i className="block rounded bg-warning" style={{ width: `${Math.max(2, pct(rel.unverified))}%` }} />}
              {rel.no_source > 0 && <i className="block rounded bg-line-strong" style={{ width: `${Math.max(2, pct(rel.no_source))}%` }} />}
            </div>
            <div className="flex flex-wrap gap-1.5 text-xs font-semibold">
              {rel.sourced > 0 && <span className="rounded-full bg-success-soft px-2 py-px text-success-text">✓ {pct(rel.sourced)} % sourcés</span>}
              {rel.unverified > 0 && <span className="rounded-full bg-warning-soft px-2 py-px text-warning-text">⚠ {rel.unverified} à vérifier</span>}
              {rel.no_source > 0 && <span className="rounded-full bg-surface-3 px-2 py-px text-ink-muted">{rel.no_source} sans source</span>}
            </div>
          </div>
        )}
      </div>

      {pair(matrixCard, figuresCard, 'lg:grid-cols-[2fr_1fr]')}
      {pair(timeline, glanceCard, 'lg:grid-cols-[7fr_5fr]')}

      {subjects.length > 0 && (
        <section aria-label="Sujets repris par plusieurs analyses" className={card}>
          <p className={section}>
            Sujets repris par plusieurs analyses <span className={hint}>mêmes intitulés de thème, comptés sans IA</span>
          </p>
          <div className="flex max-w-[760px] flex-col gap-1.5">
            {subjects.map((x) => (
              <div key={x.title} className="grid grid-cols-[180px_max-content_1fr] items-center gap-2.5 text-[13px] text-ink-body">
                <span className="truncate" title={x.title}>{x.title}</span>
                <i className="block h-3 rounded-r bg-accent" style={{ width: `${(480 * x.analyses) / stats.analyses}px` }} title={`${x.analyses} analyses`} />
                <span className="text-xs text-ink-muted">{x.analyses}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {!s && stats.analyses > 1 && (
        <p className="m-0 text-[13px] text-ink-muted">
          « Qui parle de quoi », les chiffres clés et le coup d’œil apparaissent une fois la synthèse croisée faite (onglet « Vue d’ensemble »).
        </p>
      )}
    </div>
  );
};
