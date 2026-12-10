import React, { useMemo, useState } from 'react';
import { analysisApi } from './api';
import { AnalysisLevel, AnalysisTemplate } from './types';

const LEVEL_LABELS: Record<AnalysisLevel, string> = { synth: 'Synthétique', detail: 'Détaillé', deep: 'Très détaillé' };
const NONE = '';  // filtre « Sans catégorie »
const ALL = '*';
const SEARCH_FROM = 6; // au-delà, une recherche aide à retrouver un modèle

const linkButton =
  'min-h-11 border-none bg-transparent px-1 text-sm font-semibold text-accent underline-offset-2 hover:underline disabled:opacity-50';
const chip = (on: boolean) =>
  `min-h-9 rounded-full border px-3.5 text-sm font-semibold transition ${
    on ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line-strong bg-surface text-ink hover:border-accent'
  }`;

const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;

/** « 4 parties · Détaillé · par Albane · version 3 » */
const details = (t: AnalysisTemplate) =>
  [
    t.plan.length ? plural(t.plan.length, 'partie') : 'plan libre',
    LEVEL_LABELS[t.level],
    t.author && `par ${t.author}`,
    t.version > 1 && `version ${t.version}`,
  ]
    .filter(Boolean)
    .join(' · ');

/** Catégories dans l'ordre alphabétique, « Sans catégorie » en dernier. */
const categoryOrder = (a: string, b: string) => (!a ? 1 : !b ? -1 : a.localeCompare(b));

/**
 * Choix d'un modèle d'analyse enregistré : des cartes lisibles (nom, description, plan, niveau), filtrées par
 * catégorie ou par recherche. Une fois un modèle choisi, la liste se replie en un résumé.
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
        <button type="button" onClick={onImport} disabled={importing} className={linkButton}>
          {importing ? 'Import…' : 'Importer un modèle'}
        </button>
        {templates.length > 1 && (
          <a href={analysisApi.templateExportUrl()} download className={`${linkButton} inline-flex items-center`}>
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

  // Modèle choisi : un résumé, la liste ne revient qu'à la demande.
  if (selected && !browsing) {
    return (
      <div className="flex flex-col gap-2">
        {header}
        <section
          aria-label={`Modèle utilisé : ${selected.name}`}
          className="flex flex-wrap items-start justify-between gap-3 rounded-xl border-[1.5px] border-accent bg-accent-softer p-4"
        >
          <span className="flex min-w-[220px] flex-1 flex-col gap-1">
            <span className="text-[13px] font-semibold text-accent-ink">
              Modèle utilisé{selected.category && ` · ${selected.category}`}
            </span>
            <span className="text-base font-bold">{selected.name}</span>
            {selected.description && <span className="text-sm text-ink-body">{selected.description}</span>}
            <span className="text-[13px] text-ink-muted">{details(selected)}</span>
          </span>
          <span className="flex flex-wrap items-center gap-x-3">
            <button type="button" onClick={() => setBrowsing(true)} className={linkButton}>
              Changer de modèle
            </button>
            <a href={analysisApi.templateExportUrl(selected.id)} download className={`${linkButton} inline-flex items-center`}>
              Exporter
            </a>
            <button type="button" onClick={onRemove} className={linkButton}>
              Supprimer
            </button>
          </span>
        </section>
        <button type="button" onClick={() => pick(null)} className={`${linkButton} w-fit`}>
          Ne pas utiliser de modèle : nouvelle consigne
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      {header}
      <span className="-mt-1.5 text-[13px] text-ink-muted">
        Choisissez un modèle pour reprendre sa consigne, son plan, son ton et son niveau de détail, ou décrivez un nouveau
        besoin plus bas.
      </span>

      {(hasCategories || templates.length > SEARCH_FROM) && (
        <div className="flex flex-wrap items-center gap-2">
          {templates.length > SEARCH_FROM && (
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Rechercher un modèle"
              aria-label="Rechercher un modèle d’analyse"
              className="min-h-9 w-full max-w-[260px] rounded-full border border-line-strong bg-surface px-3.5 text-sm text-ink placeholder:text-ink-muted"
            />
          )}
          {hasCategories && (
            <span role="group" aria-label="Filtrer par catégorie" className="flex flex-wrap gap-2">
              {[ALL, ...categories].map((c) => (
                <button key={c || 'none'} type="button" aria-pressed={activeCategory === c} onClick={() => setCategory(c)} className={chip(activeCategory === c)}>
                  {c === ALL ? 'Toutes' : c || 'Sans catégorie'}
                </button>
              ))}
            </span>
          )}
        </div>
      )}

      <div aria-labelledby="templates-label" className="flex max-h-[420px] flex-col gap-4 overflow-y-auto pr-1">
        {groups.length === 0 && <span className="text-sm text-ink-muted">Aucun modèle ne correspond à cette recherche.</span>}
        {groups.map(([cat, list]) => (
          <div key={cat || 'none'} className="flex flex-col gap-2">
            {hasCategories && activeCategory === ALL && (
              <h4 className="m-0 text-[13px] font-bold uppercase tracking-wide text-ink-muted">{cat || 'Sans catégorie'}</h4>
            )}
            <div className="grid gap-2.5 [grid-template-columns:repeat(auto-fill,minmax(240px,1fr))]">
              {list.map((t) => {
                const on = t.id === selected?.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => pick(t.id)}
                    className={`flex flex-col gap-1 rounded-xl border-[1.5px] p-3.5 text-left text-ink transition ${
                      on ? 'border-accent bg-accent-softer' : 'border-line bg-surface hover:border-accent'
                    }`}
                  >
                    <span className="text-[15px] font-bold">{t.name}</span>
                    {t.description && <span className="line-clamp-2 text-sm text-ink-body">{t.description}</span>}
                    <span className="text-[13px] text-ink-muted">{details(t)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {selected && (
        <button type="button" onClick={() => setBrowsing(false)} className={`${linkButton} w-fit`}>
          Garder « {selected.name} »
        </button>
      )}
    </div>
  );
};
