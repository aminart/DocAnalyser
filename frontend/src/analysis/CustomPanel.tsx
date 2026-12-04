import React, { useEffect, useState } from 'react';
import { analysisApi } from './api';
import { AnalysisLevel, AnalysisTemplate, CustomSpec, CustomTone, PlanPart } from './types';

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

  const prepare = async () => {
    if (!modelId || !value.request.trim()) return;
    setPreparing(true);
    setError(null);
    setNotice(null);
    try {
      const out = await analysisApi.prepareCustom({ request: value.request, model_id: modelId, language, document_ids: documentIds });
      onChange({ ...out, tone: value.tone, template_id: undefined });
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
      const saved = await analysisApi.saveTemplate({ ...spec, level }, asNew ? undefined : template_id);
      setTemplates((prev) => [...prev.filter((t) => t.id !== saved.id), saved].sort((a, b) => a.name.localeCompare(b.name)));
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

  return (
    <div className="mt-5 flex flex-col gap-5 rounded-xl border border-line bg-surface-2 p-5" aria-label="Analyse personnalisée">
      {templates.length > 0 && (
        <label className="flex flex-col gap-1.5">
          <span className="font-semibold">Partir d’un modèle enregistré</span>
          <span className="flex flex-wrap items-center gap-2">
            <select
              value={value.template_id ?? ''}
              onChange={(e) => pickTemplate(e.target.value)}
              className="min-h-11 max-w-[420px] flex-grow rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink"
            >
              <option value="">Aucun : nouvelle consigne</option>
              {templates.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            {current && (
              <button type="button" onClick={remove} className={linkButton}>
                Supprimer ce modèle
              </button>
            )}
          </span>
        </label>
      )}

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

          <div className="flex flex-wrap items-center gap-2.5 border-t border-line pt-4">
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
