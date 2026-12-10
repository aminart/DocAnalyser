import React, { useMemo, useState } from 'react';
import { analysisApi } from './api';
import { AnalysisLevel, AnalysisTemplate } from './types';

const LEVEL_LABELS: Record<AnalysisLevel, string> = { synth: 'Synthétique', detail: 'Détaillé', deep: 'Très détaillé' };
const NONE = '';  // filtre « Sans catégorie »
const ALL = '*';
const SEARCH_FROM = 6; // au-delà, une recherche aide à retrouver un modèle

const smallLink =
  'min-h-8 border-none bg-transparent px-1 text-[13px] font-semibold text-accent underline-offset-2 hover:underline disabled:opacity-50';
const chip = (on: boolean) =>
  `min-h-8 rounded-full border px-3 text-[13px] font-semibold transition ${
    on ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line-strong bg-surface text-ink hover:border-accent'
  }`;

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

/** « 4 parties · Détaillé · Albane · v3 » */
const details = (t: AnalysisTemplate) =>
  [
    t.plan.length ? plural(t.plan.length, 'partie') : 'plan libre',
    LEVEL_LABELS[t.level],
    t.author,
    t.version > 1 && `v${t.version}`,
  ]
    .filter(Boolean)
    .join(' · ');

/** Catégories dans l'ordre alphabétique, « Sans catégorie » en dernier. */
const categoryOrder = (a: string, b: string) => (!a ? 1 : !b ? -1 : a.localeCompare(b));

/**
 * Choix d'un modèle d'analyse enregistré : une liste compacte, une ligne par modèle (nom, description, plan, niveau),
 * filtrée par catégorie ou par recherche. Une fois un modèle choisi, la liste se replie en un bandeau d'une ligne.
 */
export const TemplatePicker: React.FC<{
  templates: AnalysisTemplate[];
  selected?: AnalysisTemplate;
  onPick: (id: string | null) => void;
  onRemove: () => void;
  onImport: () => void;
  importing: boolean;
}> = ({ templates, selected, onPick, onRemove, onImport, importing }) => {
  const [browsing, setBrowsing] = useState(false);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState(ALL);

  const categories = useMemo(() => [...new Set(templates.map((t) => t.category))].sort(categoryOrder), [templates]);
  const hasCategories = categories.some(Boolean);
  const activeCategory = categories.includes(category) ? category : ALL;

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const hit = (t: AnalysisTemplate) =>
      (activeCategory === ALL || t.category === activeCategory) &&
      (!q || [t.name, t.category, t.description, t.request, t.author].some((x) => x.toLowerCase().includes(q)));
    const byCategory = new Map<string, AnalysisTemplate[]>();
    templates
      .filter(hit)
      .sort((a, b) => a.name.localeCompare(b.name))
      .forEach((t) => byCategory.set(t.category, [...(byCategory.get(t.category) ?? []), t]));
    return [...byCategory.entries()].sort(([a], [b]) => categoryOrder(a, b));
  }, [templates, search, activeCategory]);

  const pick = (id: string | null) => {
    onPick(id);
    setBrowsing(false);
  };

  const header = (
    <span className="flex flex-wrap items-baseline justify-between gap-x-4">
      <span id="templates-label" className="font-semibold">
        Modèles enregistrés{templates.length > 0 && <span className="font-normal text-ink-muted"> ({templates.length})</span>}
      </span>
      <span className="flex flex-wrap gap-x-3">
        <button type="button" onClick={onImport} disabled={importing} className={smallLink}>
          {importing ? 'Import…' : 'Importer un modèle'}
        </button>
        {templates.length > 1 && (
          <a href={analysisApi.templateExportUrl()} download className={`${smallLink} inline-flex items-center`}>
            Tout exporter
          </a>
        )}
      </span>
    </span>
  );

  if (templates.length === 0) {
    return (
      <div className="flex flex-col gap-1.5">
        {header}
        <span className="text-[13px] text-ink-muted">
          Aucun modèle pour l’instant. Enregistrez une consigne plus bas, ou importez un fichier .docanalyse.json reçu d’un
          collègue.
        </span>
      </div>
    );
  }

  // Modèle choisi : un bandeau d'une ligne, la liste ne revient qu'à la demande.
  if (selected && !browsing) {
    return (
      <div className="flex flex-col gap-1.5">
        {header}
        <section
          aria-label={`Modèle utilisé : ${selected.name}`}
          className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-accent bg-accent-softer px-3 py-1.5"
        >
          <span className="min-w-0 flex-1 truncate text-sm" title={selected.description || undefined}>
            <span className="font-bold">{selected.name}</span>
            <span className="text-ink-muted">
              {' · '}
              {[selected.category, details(selected)].filter(Boolean).join(' · ')}
            </span>
          </span>
          <span className="flex shrink-0 flex-wrap gap-x-2">
            <button type="button" onClick={() => setBrowsing(true)} className={smallLink}>
              Changer
            </button>
            <a href={analysisApi.templateExportUrl(selected.id)} download className={`${smallLink} inline-flex items-center`}>
              Exporter
            </a>
            <button type="button" onClick={onRemove} className={smallLink}>
              Supprimer
            </button>
            <button type="button" onClick={() => pick(null)} aria-label="Ne pas utiliser de modèle" title="Ne pas utiliser de modèle" className={smallLink}>
              ×
            </button>
          </span>
        </section>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      {header}
      {(hasCategories || templates.length > SEARCH_FROM) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {templates.length > SEARCH_FROM && (
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher"
              aria-label="Rechercher un modèle d’analyse"
              className="min-h-8 w-full max-w-[200px] rounded-full border border-line-strong bg-surface px-3 text-[13px] text-ink placeholder:text-ink-muted"
            />
          )}
          {hasCategories && (
            <span role="group" aria-label="Filtrer par catégorie" className="flex flex-wrap gap-1.5">
              {[ALL, ...categories].map((c) => (
                <button key={c || 'none'} type="button" aria-pressed={activeCategory === c} onClick={() => setCategory(c)} className={chip(activeCategory === c)}>
                  {c === ALL ? 'Toutes' : c || 'Sans catégorie'}
                </button>
              ))}
            </span>
          )}
        </div>
      )}

      <div aria-labelledby="templates-label" className="max-h-[232px] overflow-y-auto rounded-lg border border-line bg-surface">
        {groups.length === 0 && <p className="m-0 px-3 py-2 text-sm text-ink-muted">Aucun modèle ne correspond à cette recherche.</p>}
        {groups.map(([cat, list]) => (
          <div key={cat || 'none'}>
            {hasCategories && activeCategory === ALL && (
              <h4 className="m-0 bg-bg px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-ink-muted">{cat || 'Sans catégorie'}</h4>
            )}
            {list.map((t) => {
              const on = t.id === selected?.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => pick(t.id)}
                  title={t.description || undefined}
                  className={`flex min-h-9 w-full items-baseline gap-3 border-0 border-b border-line px-3 py-1.5 text-left text-sm text-ink last:border-b-0 ${
                    on ? 'bg-accent-softer' : 'bg-transparent hover:bg-bg'
                  }`}
                >
                  <span className="shrink-0 font-semibold">{t.name}</span>
                  <span className="min-w-0 flex-1 truncate text-ink-muted">{t.description}</span>
                  <span className="shrink-0 text-[12px] text-ink-muted">{details(t)}</span>
                </button>
              );
            })}
          </div>
        ))}
      </div>
      {selected && (
        <button type="button" onClick={() => setBrowsing(false)} className={`${smallLink} w-fit`}>
          Garder « {selected.name} »
        </button>
      )}
    </div>
  );
};
