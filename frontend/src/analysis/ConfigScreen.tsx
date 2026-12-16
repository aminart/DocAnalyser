import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { analysisApi, MODELS_CHANGED } from './api';
import { Analysis, AnalysisLevel, AnalysisMode, CustomSpec, HistoryFolder, ModelInfo, UploadedDocument } from './types';
import { CustomPanel, EMPTY_CUSTOM } from './CustomPanel';
import { formatRemaining } from './ProgressScreen';
import { FileBadge, Icons, extOf, formatSize } from './ui';

interface FileEntry {
  key: string;
  name: string;
  ext: string;
  size: number;
  status: 'uploading' | 'ready' | 'error';
  doc?: UploadedDocument;
  error?: string;
  selection?: string; // pages ou slides à analyser (« 12-45, 80 ») ; vide = tout le document
}

/** Nombre de pages d'une sélection « 12-45, 80 », pour l'estimation de durée ; null si illisible ou vide. */
export const countSelection = (text: string, last: number): number | null => {
  const parts = text.replace(/\s*(?:-|–|à)\s*/g, '-').split(/[,;\s]+/).filter(Boolean);
  if (!parts.length) return null;
  const pages = new Set<number>();
  for (const part of parts) {
    const m = /^(\d*)-(\d*)$|^(\d+)$/.exec(part);
    if (!m || part === '-') return null;
    let [a, b] = m[3] ? [+m[3], +m[3]] : [+(m[1] || 1), +(m[2] || last)];
    if (a > b) [a, b] = [b, a];
    for (let i = Math.max(1, a); i <= Math.min(b, last); i++) pages.add(i);
  }
  return pages.size;
};

/**
 * Sélection vérifiée comme le fait le serveur au lancement (parse_selection) : nombre de pages retenues,
 * ou message à afficher sous le champ. Vide = tout le document.
 */
export const checkSelection = (
  text: string,
  last: number,
  word: 'page' | 'slide' = 'page',
): { count: number } | { error: string } | null => {
  const parts = text.trim().replace(/\s*(?:-|–|à)\s*/g, '-').split(/[,;\s]+/).filter(Boolean);
  if (!parts.length) return null;
  const pages = new Set<number>();
  for (const part of parts) {
    const m = /^(\d*)-(\d*)$|^(\d+)$/.exec(part);
    if (!m || part === '-') return { error: `« ${part} » n’est pas compris : écrivez par exemple 12-45, 80.` };
    let [a, b] = m[3] ? [+m[3], +m[3]] : [+(m[1] || 1), +(m[2] || last)];
    if (a > b) [a, b] = [b, a];
    if (a < 1 || a > last) return { error: `La ${word} ${a} n’existe pas : le document va de 1 à ${last}.` };
    for (let i = a; i <= Math.min(b, last); i++) pages.add(i);
  }
  return { count: pages.size };
};

export const MODES: {
  id: AnalysisMode;
  title: string;
  desc: string;
  ideal: string;
  Icon: (typeof Icons)[keyof typeof Icons];
}[] = [
  {
    id: 'global',
    title: 'Synthèse globale',
    desc: 'Croise l’ensemble des documents pour dégager les grands thèmes, les convergences et les points de divergence.',
    ideal: 'études, rapports, corpus hétérogènes',
    Icon: Icons.modeGlobal,
  },
  {
    id: 'transcript',
    title: 'Synthèse de transcription',
    desc: 'Extrait idées clés, décisions et verbatims marquants d’un entretien, d’une réunion ou d’un atelier.',
    ideal: 'interviews, comités, ateliers',
    Icon: Icons.modeTranscript,
  },
  {
    id: 'notes',
    title: 'Synthèse de notes en vrac',
    desc: 'Remet de l’ordre dans des notes brutes, post-its ou comptes rendus épars en les regroupant par thème.',
    ideal: 'notes de terrain, brainstorms',
    Icon: Icons.modeNotes,
  },
  {
    id: 'flow',
    title: 'Flux et parcours utilisateurs',
    desc: 'Reconstitue les étapes d’un parcours, ses points de friction, ses irritants et les opportunités.',
    ideal: 'recherche UX, parcours client',
    Icon: Icons.modeFlow,
  },
  {
    id: 'compare',
    title: 'Comparaison de documents',
    desc: 'Met plusieurs documents en regard, point par point, et relève contradictions, modifications et absences.',
    ideal: 'versions d’un contrat, sources croisées, offres',
    Icon: Icons.modeCompare,
  },
  {
    id: 'custom',
    title: 'Analyse personnalisée',
    desc: 'Décrivez votre besoin en une phrase : le modèle en tire une consigne et un plan, que vous ajustez.',
    ideal: 'risques, engagements, questions à poser…',
    Icon: Icons.modeCustom,
  },
];

export const LEVELS: { id: AnalysisLevel; title: string; desc: string; bars: number; minutes: number }[] = [
  { id: 'synth', title: 'Synthétique', desc: 'Tous les thèmes, rédigés à l’essentiel : une phrase par point clé.', bars: 3, minutes: 1 },
  { id: 'detail', title: 'Détaillé', desc: 'Chaque point développé avec un exemple et un verbatim par thème.', bars: 5, minutes: 2 },
  { id: 'deep', title: 'Très détaillé', desc: 'Points argumentés et décomposés, nuances et sources pour chacun.', bars: 7, minutes: 4 },
];

const BAR_WIDTHS = ['100%', '80%', '92%', '64%', '100%', '76%', '88%'];
const TIER_FOR_LEVEL: Record<AnalysisLevel, ModelInfo['tier']> = { synth: 'fast', detail: 'balanced', deep: 'deep' };
const ACCEPT = '.pdf,.docx,.pptx,.xlsx,.csv,.txt,.md,.vtt,.srt,.html,.htm,.mapline,.missionmap,.png,.jpg,.jpeg,.webp';
const VISION_KEY = 'docanalyser:vision-model';

/** Choix enregistré ; null : jamais choisi, le premier modèle détecté comme voyant les images est proposé. */
const readVision = (): string | null => {
  try {
    return localStorage.getItem(VISION_KEY);
  } catch {
    return null;
  }
};
const ACCEPTED_EXTS = new Set(ACCEPT.split(',').map((e) => e.slice(1)));
const LEGACY: Record<string, string> = { doc: 'docx', xls: 'xlsx', ppt: 'pptx' };

const SectionTitle: React.FC<{ n: number; id: string; children: React.ReactNode; right?: React.ReactNode }> = ({
  n,
  id,
  children,
  right,
}) => (
  <div className="mb-5 flex flex-wrap items-center gap-3">
    <span className="flex h-7 w-7 items-center justify-center rounded-full bg-ink text-[13px] font-bold text-bg">
      {n}
    </span>
    <h2 id={id} className="m-0 text-[19px] font-bold">
      {children}
    </h2>
    {right && <span className="ml-auto text-sm text-ink-muted">{right}</span>}
  </div>
);

/** Sous le champ « Pages à analyser » : pages retenues, ou ce qui n'est pas compris. */
const SelectionHint: React.FC<{ entry: FileEntry }> = ({ entry }) => {
  const doc = entry.doc!;
  const word = doc.sections === 'pages' ? 'page' : 'slide';
  const check = checkSelection(entry.selection ?? '', doc.last_section ?? doc.pages, word);
  if (!check) return <span>ex. 12-45, 80</span>;
  if ('error' in check)
    return (
      <span role="alert" className="font-medium text-danger-text">
        {check.error}
      </span>
    );
  return (
    <span aria-live="polite">
      {check.count} {word}
      {check.count > 1 ? 's' : ''} retenue{check.count > 1 ? 's' : ''}
    </span>
  );
};

const Radio: React.FC<{ on: boolean }> = ({ on }) => (
  <span
    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 ${
      on ? 'border-accent' : 'border-line-dashed'
    }`}
  >
    <span className={`h-2.5 w-2.5 rounded-full ${on ? 'bg-primary' : 'bg-transparent'}`} />
  </span>
);

const optionClass = (on: boolean, disabled = false) =>
  `rounded-xl border-[1.5px] text-left text-ink transition ${
    on ? 'border-accent bg-accent-softer' : 'border-line bg-surface hover:border-line-strong'
  } ${disabled ? 'cursor-not-allowed opacity-60 hover:border-line' : ''}`;

const Dots: React.FC<{ label: string; value: number; on: boolean }> = ({ label, value, on }) => (
  <span className="flex flex-col gap-[5px]">
    <span className="text-xs text-ink-muted">{label}</span>
    <span className="flex gap-[3px]" aria-label={`${label} ${value} sur 5`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <span
          key={i}
          className="h-1.5 w-3.5 rounded-[3px]"
          style={{ background: i <= value ? (on ? 'var(--nn-primary)' : 'var(--nn-ink-muted)') : 'var(--nn-line)' }}
        />
      ))}
    </span>
  </span>
);

/** Document reçu d'une autre app de la suite (Snappy Transcript) : adresse #/importer/<id>?mode=transcript&from=… */
export interface Import { id: string; mode: AnalysisMode | null; from: string }

export const ConfigScreen: React.FC<{
  onLaunched: (analysis: Analysis) => void;
  importe?: Import | null;
  onImported?: () => void;
  /** Écran affiché : la liste des dossiers est relue (créés entre-temps dans l'historique). */
  active?: boolean;
  /** Dossier proposé d'office (« Nouvelle analyse » depuis un dossier de l'historique). */
  folder?: string;
}> = ({ onLaunched, importe, onImported, active = true, folder = '' }) => {
  const [files, setFiles] = useState<FileEntry[]>([]);
  const [recu, setRecu] = useState<string | null>(null);
  const [mode, setMode] = useState<AnalysisMode>('global');
  const [custom, setCustom] = useState<CustomSpec>(EMPTY_CUSTOM);
  const [level, setLevel] = useState<AnalysisLevel>('detail');
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [modelsError, setModelsError] = useState<string | null>(null);
  const [pickedModel, setPickedModel] = useState<string | null>(null);
  const [showAllModels, setShowAllModels] = useState(false);
  const [language, setLanguage] = useState<'fr' | 'en'>('fr');
  const [cite, setCite] = useState(true);
  const [folders, setFolders] = useState<HistoryFolder[]>([]);
  const [folderId, setFolderId] = useState(folder);
  // Gros documents : synthèse courte par défaut (détail en annexe) ; true = tout rédiger, comme avant la 2.9.0
  const [fullLength, setFullLength] = useState(false);
  const [review, setReview] = useState(false);
  const [visionId, setVisionId] = useState<string | null>(readVision);
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Document envoyé par une autre app : ajouté à la liste, mode choisi, prêt à lancer
  useEffect(() => {
    if (!importe) return;
    analysisApi
      .getDocument(importe.id)
      .then((doc) => {
        setFiles((prev) => (prev.some((f) => f.doc?.id === doc.id) ? prev
          : [...prev, { key: `import:${doc.id}`, name: doc.name, ext: doc.ext, size: doc.size_bytes, status: 'ready', doc }]));
        if (importe.mode) setMode(importe.mode);
        setRecu(`${doc.name} vient de ${importe.from || 'une autre application'} : choisissez le niveau de détail, puis lancez l'analyse.`);
        setError(null);
      })
      .catch((e: Error) => setError(e.message))
      .finally(() => onImported?.());
  }, [importe, onImported]);

  useEffect(() => {
    const load = () =>
      analysisApi
        .listModels()
        .then((list) => {
          setModels(list);
          setModelsError(null);
        })
        .catch((e: Error) => setModelsError(e.message));
    load();
    // Connexions modifiées dans l'écran Réglages : la liste des modèles est relue.
    window.addEventListener(MODELS_CHANGED, load);
    return () => window.removeEventListener(MODELS_CHANGED, load);
  }, []);

  useEffect(() => {
    if (!active) return;
    analysisApi
      .listFolders()
      .then((list) => {
        setFolders(list);
        setFolderId((cur) => (cur && !list.some((f) => f.id === cur) ? '' : cur));
      })
      .catch(() => setFolders([]));
  }, [active]);

  useEffect(() => setFolderId(folder), [folder]);

  const addFiles = useCallback((list: FileList | null) => {
    if (!list) return;
    Array.from(list).forEach((file) => {
      const key = `${file.name}:${file.size}:${file.lastModified}`;
      setFiles((prev) => {
        if (prev.some((f) => f.key === key)) return prev;
        return [...prev, { key, name: file.name, ext: extOf(file.name), size: file.size, status: 'uploading' }];
      });
      // Un format non lu (image, archive…) glissé dans la zone est refusé ici, sans l'envoyer.
      // Les anciens formats Office passent : le serveur explique comment les convertir.
      const ext = file.name.includes('.') ? file.name.split('.').pop()!.toLowerCase() : '';
      if (!ACCEPTED_EXTS.has(ext) && !LEGACY[ext]) {
        const error = `Format ${ext ? `.${ext}` : 'sans extension'} non lu par DocAnalyser (archives comprises).`;
        setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, status: 'error', error } : f)));
        return;
      }
      analysisApi
        .uploadDocument(file)
        .then((doc) =>
          setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, status: 'ready', doc } : f))),
        )
        .catch((e: Error) =>
          setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, status: 'error', error: e.message } : f))),
        );
    });
  }, []);

  const setSelection = (key: string, selection: string) =>
    setFiles((prev) => prev.map((f) => (f.key === key ? { ...f, selection } : f)));

  const removeFile = (entry: FileEntry) => {
    if (entry.doc) analysisApi.deleteDocument(entry.doc.id);
    setFiles((prev) => prev.filter((f) => f.key !== entry.key));
  };

  const configured = models.filter((m) => m.configured);
  const recommended = useMemo(() => {
    const tier = TIER_FOR_LEVEL[level];
    // Le modèle choisi pour DocAnalyser dans Studio Dock passe avant la recommandation par niveau
    return configured.find((m) => m.preferred) ?? configured.find((m) => m.tier === tier)
      ?? configured.find((m) => m.tier === 'balanced') ?? configured[0];
  }, [configured, level]);
  // Tant que l'utilisateur n'a pas choisi, on suit la recommandation.
  const selectedModel = models.find((m) => m.id === pickedModel && m.configured) ?? recommended;

  const visibleModels = showAllModels ? models : configured;
  const hiddenCount = models.length - configured.length;

  const ready = files.filter((f) => f.status === 'ready');
  const uploading = files.some((f) => f.status === 'uploading');
  const fileCountLabel = `${ready.length} fichier${ready.length > 1 ? 's' : ''}`;
  const lvl = LEVELS.find((l) => l.id === level)!;
  const pagesOf = (f: FileEntry): number => {
    const all = f.doc?.pages ?? 0;
    if (!f.selection?.trim() || f.doc?.sections !== 'pages') return all;
    return Math.min(all, countSelection(f.selection, f.doc.last_section ?? all) ?? all);
  };
  const totalPages = ready.reduce((n, f) => n + pagesOf(f), 0);
  // Estimation grossière avant lancement ; pendant l'analyse, le temps restant est mesuré sur les premiers lots.
  // Un modèle sur ce poste (Ollama…) traite une requête à la fois et bien plus lentement qu'un modèle en ligne.
  const localModel = !!selectedModel?.local;
  const etaMinutes = localModel
    ? lvl.minutes * 4 + Math.ceil(totalPages / 6)
    : lvl.minutes + Math.floor(totalPages / 150);
  const eta = formatRemaining(etaMinutes * 60);
  const selectionErrors = ready
    .map((f) => {
      if (!f.selection?.trim() || !f.doc?.sections) return null;
      const check = checkSelection(f.selection, f.doc.last_section ?? f.doc.pages, f.doc.sections === 'pages' ? 'page' : 'slide');
      return check && 'error' in check ? f.name : null;
    })
    .filter((n): n is string => !!n);

  // Images des documents : lues seulement si un modèle qui voit les images est choisi (facultatif).
  const imageCount = ready.reduce((n, f) => n + (f.doc?.images ?? 0), 0);
  const imagesOnly = ready.filter((f) => f.doc?.images_only).map((f) => f.name);
  // Ollama dit quels modèles voient les images (vision true/false) ; un service en ligne ne le dit pas (null).
  const visionModels = [...configured.filter((m) => m.vision === true), ...configured.filter((m) => m.vision == null)];
  const detectedVision = configured.find((m) => m.vision === true);
  const vision =
    imageCount > 0
      ? visionId === null
        ? detectedVision
        : visionModels.find((m) => m.id === visionId)
      : undefined;
  const pickVision = (id: string) => {
    setVisionId(id);
    try {
      localStorage.setItem(VISION_KEY, id);
    } catch {
      /* stockage indisponible */
    }
  };

  const customMissing = mode === 'custom' && !custom.instruction.trim() && !custom.request.trim();
  const compareMissing = mode === 'compare' && ready.length < 2;
  const canLaunch =
    ready.length > 0 && !uploading && !!selectedModel && !submitting && (!imagesOnly.length || !!vision) && !selectionErrors.length &&
    !customMissing && !compareMissing;
  const blocker: React.ReactNode = !ready.length
    ? 'Importez au moins un document.'
    : uploading
      ? 'Lecture des documents en cours…'
      : !selectedModel
        ? (
            <>
              Aucun modèle disponible : ajoutez une connexion dans les{' '}
              <a href="#/reglages" className="font-semibold text-accent underline">
                Réglages
              </a>
              .
            </>
          )
        : imagesOnly.length && !vision
          ? `${imagesOnly.join(', ')} ne contient que des images : choisissez un modèle pour les lire.`
          : selectionErrors.length
            ? `Corrigez les pages à analyser de ${selectionErrors.join(', ')}.`
            : compareMissing
              ? 'La comparaison demande au moins deux documents.'
              : customMissing
                ? 'Décrivez votre besoin pour l’analyse personnalisée.'
                : null;

  const launch = async () => {
    if (!canLaunch || !selectedModel) return;
    setSubmitting(true);
    setError(null);
    try {
      const analysis = await analysisApi.createAnalysis({
        document_ids: ready.map((f) => f.doc!.id),
        mode,
        level,
        model_id: selectedModel.id,
        language,
        cite,
        full_length: mode !== 'flow' && fullLength,
        review: mode !== 'flow' && review,
        custom:
          mode === 'custom'
            ? { ...custom, plan: custom.plan.filter((p) => p.title.trim()), instruction: custom.instruction.trim() || custom.request.trim() }
            : undefined,
        vision_model_id: vision?.id,
        folder_id: folderId || undefined,
        sections: Object.fromEntries(
          ready.filter((f) => f.doc?.sections && f.selection?.trim()).map((f) => [f.doc!.id, f.selection!.trim()]),
        ),
      });
      onLaunched(analysis);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Impossible de lancer l’analyse.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="mx-auto box-border max-w-[1240px] px-8 pb-[72px] pt-10">
      <div className="mb-8 flex flex-col gap-1.5">
        <h1 className="nn-page-title">Nouvelle analyse</h1>
        <p className="m-0 text-base text-ink-muted">
          Importez vos documents, choisissez comment les lire, et laissez le modèle en dégager les grands thèmes.
        </p>
      </div>
      {recu && (
        <p role="status" className="m-0 mb-6 flex items-center gap-3 rounded-lg border border-accent bg-accent-softer px-4 py-3 text-sm text-ink">
          <span className="min-w-0 flex-1">{recu}</span>
          <button type="button" className="rounded border-0 bg-transparent px-2 text-lg leading-none text-ink-muted hover:text-ink" aria-label="Fermer le message" onClick={() => setRecu(null)}>×</button>
        </p>
      )}

      <div className="flex flex-wrap items-start gap-7">
        <div className="flex min-w-0 flex-[999_1_640px] flex-col gap-5">
          {/* 1 · Documents */}
          <section aria-labelledby="s1" className="rounded-[14px] border border-line bg-surface p-7">
            <SectionTitle n={1} id="s1" right={fileCountLabel}>
              Documents
            </SectionTitle>

            <label
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragging(false);
                addFiles(e.dataTransfer.files);
              }}
              className={`relative flex cursor-pointer flex-col items-center gap-2.5 rounded-xl border-[1.5px] border-dashed px-6 py-8 text-center transition focus-within:outline focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent ${
                dragging ? 'border-accent bg-accent-softer' : 'border-line-dashed bg-surface-2 hover:border-line-dashed'
              }`}
            >
              <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-soft text-accent">
                <Icons.upload size={22} />
              </span>
              <span className="text-base font-semibold">
                Glissez vos documents ici, ou <span className="text-accent underline">parcourez vos fichiers</span>
              </span>
              <span className="text-[13px] text-ink-muted">
                PDF, DOCX, PPTX, XLSX, CSV, TXT, MD, VTT/SRT, HTML, MAPLINE, images · plusieurs fichiers acceptés
              </span>
              <input
                ref={inputRef}
                type="file"
                multiple
                accept={ACCEPT}
                className="absolute h-px w-px opacity-0"
                onChange={(e) => {
                  addFiles(e.target.files);
                  e.target.value = '';
                }}
              />
            </label>

            {files.length > 0 ? (
              <ul className="m-0 mt-4 flex list-none flex-col gap-2 p-0">
                {files.map((f) => (
                  <li key={f.key} className="flex items-center gap-3.5 rounded-[10px] border border-line px-3.5 py-3">
                    <FileBadge ext={f.ext} />
                    <span className="flex min-w-0 flex-grow flex-col">
                      <span className="truncate font-semibold">{f.name}</span>
                      <span className={`text-[13px] ${f.status === 'error' ? 'text-danger-text' : 'text-ink-muted'}`}>
                        {f.status === 'error'
                          ? f.error
                          : [f.ext.toUpperCase(), formatSize(f.size), f.doc?.units].filter(Boolean).join(' · ')}
                      </span>
                      {f.doc?.warnings.map((w) => (
                        <span key={w} className="text-[13px] font-medium text-warning-text">
                          ⚠ {w}
                        </span>
                      ))}
                      {f.status === 'ready' && f.doc?.sections && (
                        <label className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-ink-muted">
                          <span className="font-semibold text-ink">
                            {f.doc.sections === 'pages' ? 'Pages à analyser' : 'Slides à analyser'}
                          </span>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={f.selection ?? ''}
                            onChange={(e) => setSelection(f.key, e.target.value)}
                            placeholder={`toutes (1-${f.doc.last_section})`}
                            aria-label={`${f.doc.sections === 'pages' ? 'Pages' : 'Slides'} à analyser dans ${f.name}`}
                            className="min-h-[36px] w-[180px] rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-muted"
                          />
                          <SelectionHint entry={f} />
                        </label>
                      )}
                    </span>
                    <span
                      className={`flex shrink-0 items-center gap-1.5 text-[13px] font-semibold ${
                        f.status === 'ready' ? 'text-success-text' : f.status === 'error' ? 'text-danger-text' : 'text-ink-muted'
                      }`}
                    >
                      {f.status === 'ready' && (
                        <>
                          <Icons.check size={16} strokeWidth={2.2} />
                          Prêt
                        </>
                      )}
                      {f.status === 'uploading' && (
                        <>
                          <svg className="ad-spin" width="14" height="14" viewBox="0 0 24 24" aria-hidden="true">
                            <path d="M12 3a9 9 0 0 1 9 9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
                          </svg>
                          Lecture…
                        </>
                      )}
                      {f.status === 'error' && 'Erreur'}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeFile(f)}
                      aria-label={`Retirer ${f.name}`}
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border-none bg-transparent text-ink-muted hover:bg-bg"
                    >
                      <Icons.close size={18} />
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="m-0 mt-3.5 text-sm text-ink-muted">Aucun document importé pour l'instant.</p>
            )}
          </section>

          {/* 2 · Mode */}
          <section aria-labelledby="s2" className="rounded-[14px] border border-line bg-surface p-7">
            <SectionTitle n={2} id="s2">
              Mode d'analyse
            </SectionTitle>
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(260px,1fr))]">
              {MODES.map((m) => {
                const on = mode === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setMode(m.id)}
                    className={`flex flex-col gap-2.5 p-[18px] ${optionClass(on)}`}
                  >
                    <span className="flex w-full items-center gap-3">
                      <span
                        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] ${
                          on ? 'bg-primary text-white' : 'bg-surface-3 text-ink-muted'
                        }`}
                      >
                        <m.Icon size={20} />
                      </span>
                      <span className="flex-grow text-base font-bold">{m.title}</span>
                      <Radio on={on} />
                    </span>
                    <span className="text-sm leading-normal text-ink-body">{m.desc}</span>
                    <span className="text-[13px] text-ink-muted">
                      <strong className="font-semibold text-ink">Idéal pour :</strong> {m.ideal}
                    </span>
                  </button>
                );
              })}
            </div>
            {mode === 'compare' && (
              <p className="m-0 mt-4 text-sm text-ink-muted">
                Pour des versions successives d’un même document, importez-les dans l’ordre, de la plus ancienne à la
                plus récente : l’ordre sert de chronologie.
                {ready.length < 2 && <span className="font-semibold text-warning-text"> Importez au moins deux documents.</span>}
              </p>
            )}
            {mode === 'custom' && (
              <CustomPanel
                value={custom}
                onChange={setCustom}
                level={level}
                onLevel={setLevel}
                modelId={selectedModel?.id ?? null}
                local={!!selectedModel?.local}
                language={language}
                documentIds={ready.map((f) => f.doc!.id)}
              />
            )}
          </section>

          {/* 3 · Niveau */}
          <section aria-labelledby="s3" className="rounded-[14px] border border-line bg-surface p-7">
            <SectionTitle n={3} id="s3">
              Niveau d'analyse
            </SectionTitle>
            <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(200px,1fr))]">
              {LEVELS.map((l) => {
                const on = level === l.id;
                return (
                  <button
                    key={l.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setLevel(l.id)}
                    className={`flex items-start gap-4 p-[18px] ${optionClass(on)}`}
                  >
                    <span
                      aria-hidden="true"
                      className="box-border flex h-[54px] w-11 shrink-0 flex-col gap-[3px] rounded-md border border-line bg-surface px-[7px] py-2"
                    >
                      {BAR_WIDTHS.slice(0, l.bars).map((w, i) => (
                        <span
                          key={i}
                          className="h-[3px] rounded-sm"
                          style={{ width: w, background: on ? 'var(--nn-primary)' : 'var(--nn-line-strong)' }}
                        />
                      ))}
                    </span>
                    <span className="flex flex-col gap-1">
                      <span className="text-base font-bold">{l.title}</span>
                      <span className="text-sm leading-[1.45] text-ink-body">{l.desc}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 4 · Modèle */}
          <section aria-labelledby="s4" className="rounded-[14px] border border-line bg-surface p-7">
            <SectionTitle
              n={4}
              id="s4"
              right={<span className="text-[13px]">Recommandation adaptée au mode et au niveau choisis</span>}
            >
              Modèle LLM
            </SectionTitle>
            {modelsError && (
              <p role="alert" className="m-0 mb-3 text-sm text-danger-text">
                {modelsError}
              </p>
            )}
            {!modelsError && models.length === 0 && (
              <p className="m-0 mb-3 text-sm text-warning-text">
                Aucun modèle : ajoutez une connexion et ses modèles dans les{' '}
                <a href="#/reglages" className="font-semibold text-accent underline">
                  Réglages
                </a>
                .
              </p>
            )}
            {!modelsError && models.length > 0 && configured.length === 0 && (
              <p className="m-0 mb-3 text-sm text-warning-text">
                Aucun modèle utilisable : complétez l'adresse ou la clé API de la connexion dans les{' '}
                <a href="#/reglages" className="font-semibold text-accent underline">
                  Réglages
                </a>
                .
              </p>
            )}
            <div className="flex flex-col gap-2.5">
              {visibleModels.map((m) => {
                const on = selectedModel?.id === m.id;
                return (
                  <button
                    key={m.id}
                    type="button"
                    aria-pressed={on}
                    disabled={!m.configured}
                    onClick={() => setPickedModel(m.id)}
                    className={`flex flex-wrap items-center gap-x-6 gap-y-4 px-[18px] py-4 ${optionClass(on, !m.configured)}`}
                  >
                    <span className="flex min-w-0 flex-[999_1_280px] items-center gap-3.5">
                      <Radio on={on} />
                      <span className="flex min-w-0 flex-col gap-0.5">
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="text-base font-bold">{m.name}</span>
                          <span className="rounded-full border border-line-strong px-2 py-px text-xs text-ink-body">
                            {m.provider_label}
                          </span>
                          {m.configured && m.id === recommended?.id && (
                            <span className="rounded-full bg-success-soft px-2 py-0.5 text-xs font-semibold text-success-text">
                              Recommandé
                            </span>
                          )}
                          {!m.configured && (
                            <span className="rounded-full bg-surface-3 px-2 py-0.5 text-xs font-semibold text-ink-muted">
                              Non configuré
                            </span>
                          )}
                        </span>
                        <span className="text-sm text-ink-body">{m.description}</span>
                      </span>
                    </span>
                    <span className="flex flex-[1_1_260px] flex-wrap justify-end gap-5">
                      <Dots label="Qualité" value={m.quality} on={on} />
                      <Dots label="Vitesse" value={m.speed} on={on} />
                      <Dots label="Économie" value={m.economy} on={on} />
                    </span>
                  </button>
                );
              })}
            </div>
            {imageCount > 0 && (
              <div className="mt-5 flex flex-col gap-2 rounded-xl border border-line bg-surface-2 p-4">
                <label htmlFor="vision-model" className="font-semibold">
                  Lire les images avec
                </label>
                <p className="m-0 text-sm text-ink-muted">
                  Vos documents contiennent {imageCount} image{imageCount > 1 ? 's' : ''} (pages scannées, schémas,
                  photos). Un modèle qui voit les images peut les transcrire avant l’analyse ; sinon, seul le texte est
                  analysé.
                </p>
                <select
                  id="vision-model"
                  value={vision?.id ?? ''}
                  onChange={(e) => pickVision(e.target.value)}
                  className="min-h-11 max-w-[420px] rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink"
                >
                  <option value="">Ne pas lire les images</option>
                  {visionModels.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} · {m.provider_label}
                      {m.vision ? ' · voit les images' : ''}
                    </option>
                  ))}
                </select>
                {detectedVision ? (
                  <span className="text-[13px] text-ink-muted">
                    Les modèles marqués « voit les images » ont été détectés dans Ollama. Pour un service en ligne,
                    choisissez un modèle qui voit les images (GPT-4o, Gemini, Claude…).
                  </span>
                ) : (
                  <span className="text-[13px] text-ink-muted">
                    Aucun modèle qui voit les images n’a été trouvé dans Ollama. Installez-en un, par exemple avec{' '}
                    <code>ollama pull qwen2.5vl:7b</code> ou <code>ollama pull gemma3</code>, ou choisissez un modèle en
                    ligne qui voit les images (GPT-4o, Gemini, Claude).
                  </span>
                )}
              </div>
            )}
            {hiddenCount > 0 && (
              <button
                type="button"
                onClick={() => setShowAllModels((v) => !v)}
                className="mt-3 border-none bg-transparent p-0 text-sm font-semibold text-accent hover:text-accent-ink"
              >
                {showAllModels
                  ? 'Masquer les modèles non configurés'
                  : `Afficher les modèles non configurés (${hiddenCount})`}
              </button>
            )}
          </section>
        </div>

        {/* Récapitulatif */}
        <aside aria-label="Récapitulatif" className="flex min-w-0 flex-[1_1_320px] flex-col gap-4 lg:sticky lg:top-6">
          <div className="flex flex-col gap-[18px] rounded-[14px] border border-line bg-surface p-6">
            <h2 className="m-0 text-[17px] font-bold">Récapitulatif</h2>
            <dl className="m-0 flex flex-col gap-3.5">
              {(
                [
                  ['Documents', fileCountLabel],
                  ['Mode', MODES.find((m) => m.id === mode)!.title],
                  ['Niveau', lvl.title],
                  ['Modèle', selectedModel?.name ?? '—'],
                  ...(imageCount > 0 ? ([['Images', vision ? `lues par ${vision.name}` : 'non lues']] as const) : []),
                ] as const
              ).map(([dt, dd], i, arr) => (
                <div
                  key={dt}
                  className={`flex justify-between gap-3 ${i < arr.length - 1 ? 'border-b border-surface-3 pb-3' : ''}`}
                >
                  <dt className="text-ink-muted">{dt}</dt>
                  <dd className="m-0 text-right font-semibold">{dd}</dd>
                </div>
              ))}
            </dl>

            <div className="flex flex-col gap-3 rounded-[10px] bg-surface-2 px-4 py-3.5">
              <span className="text-[13px] font-semibold uppercase tracking-[0.06em] text-ink-body">Options</span>
              <label className="flex items-center justify-between gap-3 text-sm">
                Langue de la synthèse
                <select
                  value={language}
                  onChange={(e) => setLanguage(e.target.value as 'fr' | 'en')}
                  className="rounded-lg border border-line-strong bg-surface px-2 py-1.5 text-ink"
                >
                  <option value="fr">Français</option>
                  <option value="en">Anglais</option>
                </select>
              </label>
              {folders.length > 0 && (
                <label className="flex items-center justify-between gap-3 text-sm">
                  Ranger dans
                  <select
                    value={folderId}
                    onChange={(e) => setFolderId(e.target.value)}
                    className="max-w-[200px] rounded-lg border border-line-strong bg-surface px-2 py-1.5 text-ink"
                  >
                    <option value="">Sans dossier</option>
                    {folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <button
                type="button"
                aria-pressed={cite}
                onClick={() => setCite((c) => !c)}
                className="flex min-h-8 items-center justify-between gap-3 border-none bg-transparent p-0 text-left text-sm text-ink"
              >
                Citer les sources dans la synthèse
                <span
                  className={`box-border flex h-[22px] w-[38px] shrink-0 items-center rounded-full p-[3px] transition ${
                    cite ? 'justify-end bg-primary' : 'justify-start bg-line-strong'
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-surface" />
                </span>
              </button>
              {mode !== 'flow' && (
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    aria-pressed={fullLength}
                    aria-describedby="full-length-help"
                    onClick={() => setFullLength((c) => !c)}
                    className="flex min-h-8 items-center justify-between gap-3 border-none bg-transparent p-0 text-left text-sm text-ink"
                  >
                    Synthèse complète pour les gros documents
                    <span
                      className={`box-border flex h-[22px] w-[38px] shrink-0 items-center rounded-full p-[3px] transition ${
                        fullLength ? 'justify-end bg-primary' : 'justify-start bg-line-strong'
                      }`}
                    >
                      <span className="h-4 w-4 rounded-full bg-surface" />
                    </span>
                  </button>
                  <span id="full-length-help" className="text-xs leading-normal text-ink-muted">
                    {fullLength
                      ? 'Chaque élément relevé devient un point clé : la synthèse peut dépasser cent pages.'
                      : 'Désactivé : un gros document donne une synthèse de quelques pages, le détail complet en annexe. Les petits documents ne changent pas.'}
                  </span>
                </div>
              )}
              {mode !== 'flow' && (
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    aria-pressed={review}
                    aria-describedby="review-help"
                    onClick={() => setReview((c) => !c)}
                    className="flex min-h-8 items-center justify-between gap-3 border-none bg-transparent p-0 text-left text-sm text-ink"
                  >
                    Relecture de fidélité
                    <span
                      className={`box-border flex h-[22px] w-[38px] shrink-0 items-center rounded-full p-[3px] transition ${
                        review ? 'justify-end bg-primary' : 'justify-start bg-line-strong'
                      }`}
                    >
                      <span className="h-4 w-4 rounded-full bg-surface" />
                    </span>
                  </button>
                  <span id="review-help" className="text-xs leading-normal text-ink-muted">
                    {review
                      ? 'Le modèle relit chaque point face à son passage d’origine, corrige ce qui n’y figure pas et retire ce qui n’est pas appuyé. L’analyse dure environ un tiers de plus.'
                      : 'Désactivée : les chiffres et noms introuvables dans les documents restent signalés « À vérifier ».'}
                  </span>
                </div>
              )}
            </div>

            {error && (
              <p role="alert" className="m-0 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger-text">
                {error}
              </p>
            )}

            <button
              type="button"
              onClick={launch}
              disabled={!canLaunch}
              className="flex min-h-[52px] items-center justify-center gap-2.5 rounded-xl border-none bg-primary text-[17px] font-bold text-white transition hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {submitting ? 'Lancement…' : 'Analyser'}
              <Icons.arrow size={18} strokeWidth={2.2} />
            </button>
            <p className="m-0 text-center text-[13px] text-ink-muted">
              {blocker ??
                (localModel
                  ? `Durée estimée : ${eta} avec un modèle sur ce poste (estimation large : le temps restant se précise une fois l’analyse lancée).`
                  : `Durée estimée : ${eta}`)}
            </p>
          </div>
        </aside>
      </div>
    </main>
  );
};
