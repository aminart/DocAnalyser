import React, { useEffect, useMemo, useRef, useState } from 'react';
import { analysisApi } from './api';
import { AnalysisLevel, AnalysisTemplate, CustomSpec, CustomTone, PlanPart, TemplateImport, TemplateMeta } from './types';

export const EMPTY_CUSTOM: CustomSpec = {
  name: '',
  request: '',
  instruction: '',
  plan: [],
  tone: 'neutre',
  actions_label: '',
};

const TONES: { id: CustomTone; label: string }[] = [
  { id: 'neutre', label: 'Neutre' },
  { id: 'formel', label: 'Formel' },
  { id: 'pedagogique', label: 'Pédagogique' },
  { id: 'direct', label: 'Direct et opérationnel' },
];

const field = 'min-h-11 w-full rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-muted';
const button =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] border border-line-strong bg-surface px-4 text-sm font-semibold text-ink hover:bg-bg disabled:cursor-not-allowed disabled:opacity-50';
const linkButton =
  'min-h-11 border-none bg-transparent px-1 text-sm font-semibold text-accent underline-offset-2 hover:underline disabled:opacity-50';

const AUTHOR_KEY = 'docanalyser:auteur-modeles';
const storedAuthor = () => {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? '';
  } catch {
    return '';
  }
};
const emptyMeta = (): TemplateMeta => ({ category: '', description: '', author: storedAuthor() });
const byName = (a: AnalysisTemplate, b: AnalysisTemplate) => a.name.localeCompare(b.name);
/** Modèles regroupés par catégorie, dans l'ordre des catégories ; les modèles sans catégorie à la fin. */
const groupByCategory = (list: AnalysisTemplate[]) => {
  const groups = new Map<string, AnalysisTemplate[]>();
  [...list].sort(byName).forEach((t) => groups.set(t.category, [...(groups.get(t.category) ?? []), t]));
  return [...groups.entries()].sort(([a], [b]) => (!a ? 1 : !b ? -1 : a.localeCompare(b)));
};
const plural = (n: number, word: string) => `${n} ${word}${n > 1 ? 's' : ''}`;
const importSummary = (r: TemplateImport) => {
  const parts = [
    r.added.length && `${plural(r.added.length, 'modèle')} ajouté${r.added.length > 1 ? 's' : ''}`,
    r.updated.length && `${r.updated.length} mis à jour`,
    r.unchanged.length && `${r.unchanged.length} déjà à jour`,
    r.errors && `${r.errors} illisible${r.errors > 1 ? 's' : ''}, ignoré${r.errors > 1 ? 's' : ''}`,
  ].filter(Boolean);
  return parts.length ? `Import : ${parts.join(', ')}.` : 'Aucun modèle dans ce fichier.';
};
const SEARCH_FROM = 8; // au-delà, une recherche aide à retrouver un modèle

const Spinner = () => (
  <svg className="ad-spin shrink-0" width={16} height={16} viewBox="0 0 24 24" aria-hidden="true">
    <path d="M12 3a9 9 0 0 1 9 9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
  </svg>
);

/**
 * Analyse personnalisée : le besoin décrit en une phrase devient une consigne et un plan (proposés par le modèle,
 * modifiables), qu'on peut enregistrer comme modèle d'analyse pour les relancer sur d'autres documents.
 */
export const CustomPanel: React.FC<{
  value: CustomSpec;
  onChange: (value: CustomSpec) => void;
  level: AnalysisLevel;
  onLevel: (level: AnalysisLevel) => void;
  /** Modèle qui prépare la consigne : celui choisi pour l'analyse. */
  modelId: string | null;
  local: boolean;
  language: 'fr' | 'en';
  documentIds: string[];
}> = ({ value, onChange, level, onLevel, modelId, local, language, documentIds }) => {
  const [templates, setTemplates] = useState<AnalysisTemplate[]>([]);
  const [preparing, setPreparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [editing, setEditing] = useState(!!value.instruction);
  const [meta, setMeta] = useState<TemplateMeta>(emptyMeta);
  const [search, setSearch] = useState('');
  const [importing, setImporting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    analysisApi
      .listTemplates()
      .then(setTemplates)
      .catch(() => setTemplates([]));
  }, []);

  const set = (patch: Partial<CustomSpec>) => onChange({ ...value, ...patch });
  const setPart = (i: number, patch: Partial<PlanPart>) =>
    set({ plan: value.plan.map((p, k) => (k === i ? { ...p, ...patch } : p)) });
  const movePart = (i: number, d: -1 | 1) => {
    const plan = [...value.plan];
    [plan[i], plan[i + d]] = [plan[i + d], plan[i]];
    set({ plan });
  };
  const current = templates.find((t) => t.id === value.template_id);
  const categories = useMemo(() => [...new Set(templates.map((t) => t.category).filter(Boolean))].sort(), [templates]);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    const hit = (t: AnalysisTemplate) =>
      !q || [t.name, t.category, t.description, t.request].some((x) => x.toLowerCase().includes(q));
    // Le modèle choisi reste dans la liste, même s'il ne correspond pas à la recherche.
    return groupByCategory(templates.filter((t) => hit(t) || t.id === value.template_id));
  }, [templates, search, value.template_id]);
  const setMetaField = (patch: Partial<TemplateMeta>) => setMeta((m) => ({ ...m, ...patch }));

  // Modèle choisi : son classement se reprend (il ne fait pas partie de la consigne envoyée à l'analyse).
  useEffect(() => {
    if (current) setMeta({ category: current.category, description: current.description, author: current.author });
  }, [current?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const prepare = async () => {
    if (!modelId || !value.request.trim()) return;
    setPreparing(true);
    setError(null);
    setNotice(null);
    try {
      const out = await analysisApi.prepareCustom({ request: value.request, model_id: modelId, language, document_ids: documentIds });
      onChange({ ...out, tone: value.tone, template_id: undefined });
      setMeta(emptyMeta());
      setEditing(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Le modèle n’a pas pu préparer la consigne.');
    } finally {
      setPreparing(false);
    }
  };

  const pickTemplate = (id: string) => {
    setError(null);
    setNotice(null);
    const t = templates.find((x) => x.id === id);
    if (!t) {
      onChange({ ...EMPTY_CUSTOM });
      setMeta(emptyMeta());
      setEditing(false);
      return;
    }
    onChange({
      name: t.name,
      request: t.request,
      instruction: t.instruction,
      plan: t.plan.map((p) => ({ ...p })),
      tone: t.tone,
      actions_label: t.actions_label,
      template_id: t.id,
    });
    onLevel(t.level);
    setEditing(true);
  };

  const save = async (asNew: boolean) => {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const { template_id, ...spec } = value;
      const saved = await analysisApi.saveTemplate({ ...spec, ...meta, level }, asNew ? undefined : template_id);
      try {
        if (meta.author.trim()) localStorage.setItem(AUTHOR_KEY, meta.author.trim());
      } catch {
        /* stockage du navigateur indisponible : l'auteur sera simplement à ressaisir */
      }
      setTemplates((prev) => [...prev.filter((t) => t.id !== saved.id), saved]);
      onChange({ ...value, name: saved.name, template_id: saved.id });
      setNotice(asNew || !template_id ? `Modèle « ${saved.name} » enregistré.` : `Modèle « ${saved.name} » mis à jour.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Impossible d’enregistrer ce modèle d’analyse.');
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!current || !window.confirm(`Supprimer le modèle d’analyse « ${current.name} » ?`)) return;
    try {
      await analysisApi.deleteTemplate(current.id);
      setTemplates((prev) => prev.filter((t) => t.id !== current.id));
      onChange({ ...value, template_id: undefined });
      setNotice(`Modèle « ${current.name} » supprimé.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Suppression impossible.');
    }
  };

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true);
    setError(null);
    setNotice(null);
    try {
      const result = await analysisApi.importTemplates(file);
      setTemplates(result.templates);
      setNotice(importSummary(result));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import impossible.');
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  return (
    <div className="mt-5 flex flex-col gap-5 rounded-xl border border-line bg-surface-2 p-5" aria-label="Analyse personnalisée">
      <div className="flex flex-col gap-1.5">
        <span className="flex flex-wrap items-baseline justify-between gap-x-4">
          <span id="templates-label" className="font-semibold">
            {templates.length ? 'Partir d’un modèle enregistré' : 'Modèles d’analyse'}
          </span>
          <span className="flex flex-wrap gap-x-3">
            <input
              ref={fileInput}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => importFile(e.target.files?.[0])}
            />
            <button type="button" onClick={() => fileInput.current?.click()} disabled={importing} className={linkButton}>
              {importing ? 'Import…' : 'Importer un modèle'}
            </button>
            {templates.length > 1 && (
              <a href={analysisApi.templateExportUrl()} download className={`${linkButton} inline-flex items-center`}>
                Tout exporter
              </a>
            )}
          </span>
        </span>
        {templates.length === 0 ? (
          <span className="text-[13px] text-ink-muted">
            Aucun modèle pour l’instant. Enregistrez une consigne plus bas, ou importez un fichier .docanalyse.json reçu
            d’un collègue.
          </span>
        ) : (
          <>
            {templates.length > SEARCH_FROM && (
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Rechercher un modèle (nom, catégorie, description)"
                aria-label="Rechercher un modèle d’analyse"
                className={`${field} max-w-[420px]`}
              />
            )}
            <span className="flex flex-wrap items-center gap-2">
              <select
                value={value.template_id ?? ''}
                onChange={(e) => pickTemplate(e.target.value)}
                aria-labelledby="templates-label"
                className="min-h-11 max-w-[420px] flex-grow rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink"
              >
                <option value="">Aucun : nouvelle consigne</option>
                {shown.map(([category, list]) => {
                  const options = list.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ));
                  return categories.length ? (
                    <optgroup key={category || '-'} label={category || 'Sans catégorie'}>
                      {options}
                    </optgroup>
                  ) : (
                    options
                  );
                })}
              </select>
              {current && (
                <>
                  <a href={analysisApi.templateExportUrl(current.id)} download className={`${linkButton} inline-flex items-center`}>
                    Exporter
                  </a>
                  <button type="button" onClick={remove} className={linkButton}>
                    Supprimer
                  </button>
                </>
              )}
            </span>
            {current && (current.description || current.author) && (
              <span className="text-[13px] text-ink-muted">
                {current.description}
                {current.author && `${current.description ? ' · ' : ''}par ${current.author}`}
                {` · version ${current.version}`}
              </span>
            )}
          </>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <label htmlFor="custom-request" className="font-semibold">
          Votre besoin, en une phrase
        </label>
        <span className="text-sm text-ink-muted">
          Par exemple : repérer les risques juridiques, lister les engagements chiffrés et leurs échéances, préparer
          les questions à poser au fournisseur.
        </span>
        <span className="flex flex-wrap gap-2">
          <input
            id="custom-request"
            type="text"
            value={value.request}
            maxLength={2000}
            onChange={(e) => set({ request: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                prepare();
              }
            }}
            placeholder="Ce que l’analyse doit faire ressortir"
            className={`${field} min-w-[240px] flex-[1_1_320px]`}
          />
          <button type="button" onClick={prepare} disabled={preparing || !modelId || !value.request.trim()} className={button}>
            {preparing && <Spinner />}
            {preparing ? 'Préparation…' : value.instruction ? 'Proposer une autre consigne' : 'Préparer la consigne'}
          </button>
        </span>
        {preparing && (
          <span role="status" className="text-[13px] text-ink-muted">
            Le modèle reformule votre besoin et propose un plan
            {local ? ' ; comptez une à deux minutes avec un modèle sur ce poste.' : '.'}
          </span>
        )}
        {!modelId && <span className="text-[13px] text-warning-text">Choisissez d’abord un modèle (étape 4).</span>}
        {!editing && (
          <button type="button" onClick={() => setEditing(true)} className={`${linkButton} w-fit`}>
            Ou rédiger la consigne moi-même
          </button>
        )}
      </div>

      {editing && (
        <>
          <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(220px,1fr))]">
            <label className="flex flex-col gap-1.5">
              <span className="font-semibold">Nom de l’analyse</span>
              <input
                type="text"
                value={value.name}
                maxLength={80}
                onChange={(e) => set({ name: e.target.value })}
                placeholder="ex. Risques juridiques"
                className={field}
              />
            </label>
            <label className="flex flex-col gap-1.5">
              <span className="font-semibold">Ton</span>
              <select value={value.tone} onChange={(e) => set({ tone: e.target.value as CustomTone })} className={field}>
                {TONES.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="flex flex-col gap-1.5">
            <span className="font-semibold">Consigne</span>
            <span className="text-[13px] text-ink-muted">Ce que le modèle doit chercher et sous quel angle. Modifiez-la librement.</span>
            <textarea
              value={value.instruction}
              rows={4}
              maxLength={6000}
              onChange={(e) => set({ instruction: e.target.value })}
              className={`${field} py-2.5 leading-normal`}
            />
          </label>

          <fieldset className="m-0 flex flex-col gap-2.5 border-0 p-0">
            <legend className="mb-1.5 p-0 font-semibold">Plan de la synthèse</legend>
            <span className="text-[13px] text-ink-muted">
              Chaque partie devient une section de la synthèse, dans cet ordre. Sans plan, le modèle choisit lui-même les
              parties.
            </span>
            {value.plan.map((p, i) => (
              <div key={i} className="flex flex-wrap items-center gap-2 rounded-lg border border-line bg-surface p-2.5">
                <span className="w-6 shrink-0 text-center text-sm font-bold text-ink-muted">{i + 1}</span>
                <input
                  type="text"
                  value={p.title}
                  maxLength={120}
                  onChange={(e) => setPart(i, { title: e.target.value })}
                  aria-label={`Intitulé de la partie ${i + 1}`}
                  placeholder="Intitulé"
                  className={`${field} flex-[1_1_180px]`}
                />
                <input
                  type="text"
                  value={p.scope}
                  maxLength={400}
                  onChange={(e) => setPart(i, { scope: e.target.value })}
                  aria-label={`Ce que couvre la partie ${i + 1}`}
                  placeholder="Ce qu’elle couvre (facultatif)"
                  className={`${field} flex-[2_1_240px]`}
                />
                <span className="flex shrink-0 gap-1">
                  <button type="button" onClick={() => movePart(i, -1)} disabled={i === 0} aria-label={`Monter la partie ${i + 1}`} className={`${button} w-11 px-0`}>
                    ↑
                  </button>
                  <button
                    type="button"
                    onClick={() => movePart(i, 1)}
                    disabled={i === value.plan.length - 1}
                    aria-label={`Descendre la partie ${i + 1}`}
                    className={`${button} w-11 px-0`}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    onClick={() => set({ plan: value.plan.filter((_, k) => k !== i) })}
                    aria-label={`Retirer la partie ${i + 1}`}
                    className={`${button} w-11 px-0`}
                  >
                    ×
                  </button>
                </span>
              </div>
            ))}
            {value.plan.length < 12 && (
              <button type="button" onClick={() => set({ plan: [...value.plan, { title: '', scope: '' }] })} className={`${linkButton} w-fit`}>
                + Ajouter une partie
              </button>
            )}
          </fieldset>

          <label className="flex flex-col gap-1.5">
            <span className="font-semibold">Rubrique finale (facultative)</span>
            <span className="text-[13px] text-ink-muted">
              Une liste en fin de synthèse, par exemple « Points à vérifier » ou « Questions à poser ». Vide : pas de
              rubrique.
            </span>
            <input
              type="text"
              value={value.actions_label}
              maxLength={60}
              onChange={(e) => set({ actions_label: e.target.value })}
              className={`${field} max-w-[420px]`}
            />
          </label>

          <fieldset className="m-0 flex flex-col gap-2.5 border-0 border-t border-line p-0 pt-4">
            <legend className="sr-only">Classement du modèle</legend>
            <span className="text-[13px] text-ink-muted">
              Pour ranger et partager le modèle (facultatif) : la catégorie regroupe les modèles dans la liste.
            </span>
            <div className="grid gap-4 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              <label className="flex flex-col gap-1.5">
                <span className="font-semibold">Catégorie</span>
                <input
                  type="text"
                  list="template-categories"
                  value={meta.category}
                  maxLength={60}
                  onChange={(e) => setMetaField({ category: e.target.value })}
                  placeholder="ex. Juridique"
                  className={field}
                />
                <datalist id="template-categories">
                  {categories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </label>
              <label className="flex flex-col gap-1.5">
                <span className="font-semibold">Auteur</span>
                <input
                  type="text"
                  value={meta.author}
                  maxLength={80}
                  onChange={(e) => setMetaField({ author: e.target.value })}
                  className={field}
                />
              </label>
            </div>
            <label className="flex flex-col gap-1.5">
              <span className="font-semibold">Description</span>
              <input
                type="text"
                value={meta.description}
                maxLength={300}
                onChange={(e) => setMetaField({ description: e.target.value })}
                placeholder="À quoi sert ce modèle, pour quels documents"
                className={field}
              />
            </label>
          </fieldset>

          <div className="flex flex-wrap items-center gap-2.5">
            {current ? (
              <>
                <button type="button" onClick={() => save(false)} disabled={saving || !value.name.trim() || !value.instruction.trim()} className={button}>
                  Mettre à jour le modèle « {current.name} »
                </button>
                <button type="button" onClick={() => save(true)} disabled={saving || !value.name.trim() || !value.instruction.trim()} className={linkButton}>
                  Enregistrer comme nouveau modèle
                </button>
              </>
            ) : (
              <button type="button" onClick={() => save(true)} disabled={saving || !value.name.trim() || !value.instruction.trim()} className={button}>
                Enregistrer comme modèle d’analyse
              </button>
            )}
            <span className="text-[13px] text-ink-muted">Garde la consigne, le plan, le ton et le niveau de détail pour d’autres documents.</span>
          </div>
        </>
      )}

      {notice && (
        <p role="status" className="m-0 text-sm text-success-text">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="m-0 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger-text">
          {error}
        </p>
      )}
    </div>
  );
};
