export type AnalysisMode = 'global' | 'transcript' | 'notes' | 'flow' | 'compare' | 'custom';

/** Partie du plan de sortie d'une analyse personnalisée (un thème de la synthèse). */
export interface PlanPart {
  title: string;
  scope: string;
}

export type CustomTone = 'neutre' | 'formel' | 'pedagogique' | 'direct';

/** Consigne d'une analyse personnalisée : besoin décrit, consigne reformulée, plan, ton, rubrique finale. */
export interface CustomSpec {
  name: string;
  request: string;
  instruction: string;
  plan: PlanPart[];
  tone: CustomTone;
  /** Intitulé de la rubrique finale (« Points à vérifier ») ; vide = pas de rubrique. */
  actions_label: string;
  template_id?: string;
}

/** Classement et partage d'un modèle d'analyse (facultatifs). */
export interface TemplateMeta {
  category: string;
  description: string;
  author: string;
}
/** Modèle d'analyse enregistré : une consigne réutilisable, avec son niveau de détail. */
export interface AnalysisTemplate extends CustomSpec, TemplateMeta {
  id: string;
  /** Nombre de mises à jour (1 à la création) : à l'import, la version la plus récente l'emporte. */
  version: number;
  level: AnalysisLevel;
  created_at: string;
  updated_at: string;
}
export type AnalysisLevel = 'synth' | 'detail' | 'deep';
export type AnalysisStatus = 'running' | 'done' | 'failed' | 'cancelled';

export interface ModelInfo {
  id: string;
  name: string;
  provider: string; // préfixe .env du fournisseur (CUSTOM_LLM, CUSTOM_LLM_2)
  provider_label: string;
  description: string;
  quality: number;
  speed: number;
  economy: number;
  tier: 'deep' | 'balanced' | 'fast';
  configured: boolean;
  /** Modèle choisi pour DocAnalyser dans Studio Dock : proposé d'office. */
  preferred?: boolean;
  /** Modèle sur ce poste (Ollama, LM Studio…) : bien plus lent qu'un modèle en ligne. */
  local?: boolean;
  /** Voit les images : true ou false selon Ollama ; null ou absent si on ne peut pas le savoir. */
  vision?: boolean | null;
}

export interface UploadedDocument {
  id: string;
  name: string;
  ext: string;
  size_bytes: number;
  units: string;
  pages: number;
  warnings: string[]; // parties non lues (pages scannées, slides sans texte…)
  /** Le document se découpe en pages (PDF) ou slides (PowerPoint) qu'on peut choisir d'analyser. */
  sections?: 'pages' | 'slides' | null;
  last_section?: number;
  /** Images à lire par un modèle qui voit les images (pages scannées, schémas, photos). */
  images?: number;
  /** Aucun texte : le document n'est analysé qu'avec un modèle de vision. */
  images_only?: boolean;
}

export interface AnalysisStep {
  key: string;
  label: string;
  detail: string;
  state: 'done' | 'active' | 'pending';
  progress: number;
}

export interface SourceRef {
  document: string;
  location: string;
  found?: boolean; // false : le repère cité n'existe pas dans le document
  vision?: boolean; // true : passage lu dans une image par le modèle de vision
}

/** Demande d'affichage d'un passage d'origine dans le panneau « Source ». */
export interface SourceRequest {
  document: string; // vide : recherche dans tous les documents de l'analyse
  location: string;
  text: string; // propos à vérifier (point clé ou verbatim)
}

export interface SourcePassage {
  document: string;
  location: string;
  found: boolean;
  nearest: boolean;
  lines: { ref: string; text: string; hit: boolean }[];
}

/** Vérification d'un verbatim dans le texte réel des documents. */
export type QuoteCheck = 'exact' | 'close' | 'absent' | '';

export interface ThemePoint {
  lead: string;
  body: string;
  sources: SourceRef[];
  /** Chiffres et noms propres du point introuvables dans les documents : à vérifier. */
  unverified?: string[];
  /** Chiffres et noms présents dans les documents, mais pas dans les passages cités par le point. */
  off_source?: string[];
  /** Relecture de fidélité : point réécrit pour coller à ses passages d'origine. */
  reviewed?: 'corrected';
}

export interface Theme {
  title: string;
  summary: string;
  documents: string[];
  points: ThemePoint[];
  quote: string;
  quote_check: QuoteCheck;
  quote_by: string;
  nuance: string;
  /** Chiffres et noms propres du résumé ou de la nuance introuvables dans les documents. */
  unverified?: string[];
  /** Thème réécrit par « Approfondir ce thème » ; previous : version d'avant, pour y revenir. */
  deepened?: boolean;
  previous?: Theme;
  /** Remarque sur la rédaction (éléments repris tels qu'extraits). */
  note?: string;
  /** Synthèse courte d'un gros document : tous les éléments extraits du thème, en annexe. */
  details?: ThemeDetail[];
}

export interface ThemeDetail {
  text: string;
  kind: string;
  document: string;
  location: string;
}

export interface ActionItem {
  title: string;
  body: string;
  theme: number | null;
}

/** Mode Comparaison : écart entre documents, avec ce que dit chacun. */
export interface Contradiction {
  kind: 'Contradiction' | 'Modification' | 'Absence';
  title: string;
  body: string;
  sides: { document: string; location: string; says: string; found?: boolean }[];
}

export interface SourceCount {
  document: string;
  citations: number;
}

/** Présent quand le corpus dépassait la fenêtre du modèle et a été analysé par lots. */
export interface Coverage {
  batches: number;
  items: number;
  unassigned: number;
  recovered: number; // éléments non repris par la rédaction, rajoutés tels qu'extraits
  off_topic?: boolean; // analyse personnalisée : les éléments sans partie sont hors sujet, donc écartés
  short?: boolean; // synthèse courte : longueur bornée, le détail complet en annexe
}

export interface ThemesResult {
  kind: 'themes';
  title: string;
  brief: string;
  /** Chiffres et noms propres de « En bref » introuvables dans les documents. */
  brief_unverified?: string[];
  /** Oublis probables : fin d'un long document jamais citée. */
  coverage_gaps?: string[];
  themes: Theme[];
  actions: ActionItem[];
  sources: SourceCount[];
  stats: { themes: number; points: number; quotes: number; quotes_exact: number; actions: number; contradictions?: number };
  coverage?: Coverage | null;
  /** Mode Comparaison : contradictions, modifications et absences entre documents. */
  contradictions?: Contradiction[];
}

export interface JourneyPhase {
  name: string;
  mood: string;
  sentiment: number | null; // -2 … 2 ; null : aucun ressenti exprimé dans les documents
  does: string;
  touchpoints: string[];
  frictions: string[];
  opportunities: string[];
}

export interface FlowNode {
  id: string;
  label: string;
  type: 'entry' | 'step' | 'decision' | 'exit' | 'goal';
  friction: boolean;
}

export interface FlowEdge {
  from: string;
  to: string;
  label: string;
  kind: 'main' | 'alt' | 'exit' | 'loop';
}

/** Graphe libre reconstitué depuis les documents ; « mermaid » est généré par le backend. */
export interface FlowGraph {
  nodes: FlowNode[];
  edges: FlowEdge[];
  mermaid: string;
}

export interface Priority {
  severity: 'Bloquant' | 'Majeur' | 'Mineur';
  title: string;
  body: string;
  quote: string;
  quote_check: QuoteCheck;
  phase: string;
  frequency: string;
}

export interface JourneyResult {
  kind: 'journey';
  title: string;
  brief: string;
  phases: JourneyPhase[];
  flow: FlowGraph;
  priorities: Priority[];
  extra: { text: string; document: string; location: string }[];
  sources: SourceCount[];
  coverage?: Coverage | null;
}

/** Ligne de l'historique. */
export interface AnalysisSummary {
  id: string;
  title: string;
  status: AnalysisStatus;
  mode: AnalysisMode;
  mode_label: string;
  level_label: string;
  model_name: string;
  documents: string[];
  created_at: string;
  /** Dossier de l'historique (thème, projet) ; null = sans dossier. */
  folder_id: string | null;
  /** Archivée (allégée) : documents d'origine supprimés, synthèse et exports gardés. */
  archived: boolean;
  /** Place occupée sur le disque (fiche, documents d'origine, texte extrait, images), en octets. */
  size_bytes: number;
}

/** Questions posées à tout un dossier, et ce qu'elles interrogent. */
export interface FolderQuestions {
  questions: Question[];
  /** Analyses terminées du dossier (leurs synthèses sont interrogées, archivées comprises). */
  analyses: number;
  /** Documents d'origine encore disponibles (analyses non archivées). */
  documents: number;
  archived: number;
  /** Quelques grands thèmes des analyses, pour les suggestions de départ. */
  themes: string[];
}

/** Synthèse croisée des analyses d'un dossier (indices d'analyses : positions dans analysis_titles). */
export interface FolderSynthesis {
  status: 'running' | 'done' | 'failed';
  error: string | null;
  model_name: string;
  /** Modèle choisi au lancement ; vide = celui de l'analyse la plus récente. */
  model_id?: string;
  /** Étape en cours (choix des thèmes, rédaction n/N). */
  step?: string;
  created_at?: string;
  analysis_titles?: string[];
  /** Le dossier a changé depuis (analyse ajoutée, retirée, terminée) : à refaire. */
  stale?: boolean;
  summary?: string;
  /** Chiffres et noms introuvables dans les synthèses et documents du dossier : à vérifier. */
  summary_unverified?: string[];
  themes?: FolderTheme[];
  agreements?: string[];
  /** Extraits des documents d'origine qui appuient chaque point d'accord, dans le même ordre. */
  agreement_sources?: SourceRef[][];
  agreement_unverified?: string[][];
  divergences?: { text: string; analyses: number[]; sources?: SourceRef[]; unverified?: string[] }[];
  recommendations?: { title: string; analyses: number[]; unverified?: string[] }[];
  /** Ce que chaque analyse apporte en propre (une ligne par analyse qui a quelque chose de propre). */
  specifics?: { analysis: number; text: string; unverified?: string[] }[];
  /** Rubriques facultatives : vides (et masquées) quand les analyses ne les justifient pas. */
  key_figures?: { text: string; analyses: number[]; unverified?: string[] }[];
  open_questions?: string[];
  open_questions_unverified?: string[][];
  evolution?: string[];
  evolution_unverified?: string[][];
}

/** Thème commun d'un dossier ; positions : ce qu'en dit chaque analyse (index dans analysis_titles). */
export interface FolderTheme {
  title: string;
  description: string;
  analyses: number[];
  unverified?: string[];
  positions?: { analysis: number; text: string; sources?: SourceRef[]; unverified?: string[] }[];
}

/** Vue d'ensemble d'un dossier : chiffres, thèmes de chaque analyse, synthèse croisée enregistrée. */
export interface FolderOverview {
  analyses: { id: string; title: string; created_at: string; mode_label: string; documents: number; archived: boolean; sections: string[] }[];
  stats: { analyses: number; documents: number; themes: number; points: number; sources: number; first: string | null; last: string | null };
  /** Points clés des synthèses : sourcés, à vérifier, sans source (calculé sans IA). */
  reliability?: { points: number; sourced: number; unverified: number; no_source: number };
  /** Thèmes titrés de la même façon par plusieurs analyses (sans IA) ; vide si aucun ne se répète. */
  subjects?: { title: string; analyses: number }[];
  synthesis: FolderSynthesis | null;
}

/** Dossier de l'historique : une analyse est rangée dans un seul dossier, ou dans aucun. */
export interface HistoryFolder {
  id: string;
  name: string;
  created_at: string;
  /** Nombre d'analyses rangées dans ce dossier. */
  count: number;
}

export interface ModelActivity {
  /** reading : rien reçu ; thinking : réflexion préalable seulement ; writing : réponse en cours. */
  phase: 'reading' | 'thinking' | 'writing';
  /** Secondes depuis l'envoi de la demande. */
  seconds: number;
  /** Caractères de réponse reçus (de réflexion, en phase thinking). */
  chars: number;
}

export interface Analysis {
  id: string;
  status: AnalysisStatus;
  progress: number;
  steps: AnalysisStep[];
  preview: string[];
  title: string;
  mode: AnalysisMode;
  mode_label: string;
  /** Analyse personnalisée : sa consigne ; null pour les autres modes. */
  custom?: CustomSpec | null;
  level: AnalysisLevel;
  level_label: string;
  model_id: string;
  model_name: string;
  model_fallback: boolean;
  language: 'fr' | 'en';
  cite: boolean;
  documents: UploadedDocument[];
  created_at: string;
  result: ThemesResult | JourneyResult | null;
  markdown: string;
  /** Texte exporté modifié à la main après l'analyse. */
  markdown_edited?: boolean;
  /** Archivée (allégée) : plus de questions, de sources ni d'approfondissement. */
  archived?: boolean;
  /** Modèle qui a lu les images des documents ; vide = texte seul. */
  vision_model_id?: string;
  /** Gros documents : tout rédigé plutôt qu'une synthèse courte. */
  full_length?: boolean;
  /** Relecture de fidélité : chaque point relu par le modèle face à ses passages d'origine. */
  review?: boolean;
  /** Durée restante estimée (secondes), mesurée sur les premiers lots ; null si inconnue. */
  eta_seconds?: number | null;
  /** Appel au modèle en cours : il lit la demande (rien reçu) ou il écrit ; null si aucun. */
  activity?: ModelActivity | null;
  error: string | null;
  /** L'échec se corrige dans les Réglages (clé refusée, adresse manquante ou injoignable, modèle absent). */
  error_settings?: boolean;
  questions?: Question[];
  /** Thème en cours d'approfondissement, ou dont l'approfondissement a échoué ; null si aucun. */
  deepening?: Deepening | null;
  /** Présentation PowerPoint : condensation des thèmes par le modèle ; null si jamais demandée. */
  slides?: SlidesState | null;
}

export interface SlidesState {
  status: 'running' | 'done' | 'failed';
  /** Thèmes déjà condensés, sur le total (« En bref » compris). */
  done: number;
  total: number;
  error: string | null;
  /** Prête pour la synthèse telle qu'elle est (un thème approfondi depuis : à refaire). */
  ready: boolean;
}

export interface Deepening {
  theme: number;
  title: string;
  status: 'running' | 'failed';
  error: string | null;
}

/** Question posée sur les documents d'une analyse (réponse sourcée, rédigée au fil de l'eau). */
export interface Question {
  id: string;
  question: string;
  answer: string;
  status: 'running' | 'done' | 'failed';
  error: string | null;
  sources: SourceRef[];
  /** full : corpus envoyé en entier ; search : passages choisis par la recherche par mots-clés. */
  scope: 'full' | 'search' | '';
  passages: number;
  keywords: string[];
  model_name: string;
  created_at: string;
}

/* ---------- Réglages : connexions aux modèles ---------- */

export type ConnectionKind = 'openai' | 'gemini' | 'anthropic';

export interface ConnectionTest {
  ok: boolean;
  /** Champ en cause : api_base, api_key, certificate, models. */
  field: string | null;
  title: string;
  message: string;
  at: string;
  /** Modèles proposés par le serveur (null s'il ne les liste pas). */
  available?: string[] | null;
  missing?: string[];
}

export interface Connection {
  id: string;
  /** app : enregistrée depuis l'écran ; env : déclarée dans le fichier .env ; studiodock : réglée dans Studio Dock
   * (Réglages › Modèles d'IA). Les deux dernières sont en lecture seule. */
  source: 'app' | 'env' | 'studiodock';
  env_prefix?: string;
  kind: ConnectionKind;
  kind_label: string;
  name: string;
  api_base: string;
  has_api_key: boolean;
  api_key_hint: string;
  certificate: { name: string; imported_at?: string; expires_at?: string } | null;
  models: string[];
  context_tokens: number;
  max_output_tokens: number;
  last_test: ConnectionTest | null;
}

export interface ConnectionsState {
  connections: Connection[];
  env_file: string | null;
  storage_dir: string;
  /** Façon dont les clés sont protégées sur ce poste (compte Windows, trousseau macOS…). */
  key_protection?: string;
  /** Studio Dock laisse à DocAnalyser sa configuration propre. */
  studiodock_own?: boolean;
  created?: string;
}

export interface ConnectionForm {
  kind: ConnectionKind;
  name: string;
  api_base: string;
  /** null : garder la clé enregistrée. */
  api_key: string | null;
  models: string[];
  context_tokens: number | null;
}

/** Résultat de l'import d'un fichier .docanalyse.json (noms des modèles). */
export interface TemplateImport {
  added: string[];
  updated: string[];
  unchanged: string[];
  errors: number;
  templates: AnalysisTemplate[];
}
