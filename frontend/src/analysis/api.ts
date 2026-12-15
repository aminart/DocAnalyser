import {
  Analysis, AnalysisLevel, AnalysisTemplate, Question, AnalysisSummary, AnalysisMode, ConnectionForm, ConnectionsState,
  ConnectionTest, CustomSpec, FolderOverview, FolderQuestions, FolderSynthesis, HistoryFolder, ModelInfo, SourcePassage, SourceRequest, TemplateImport, TemplateMeta, UploadedDocument,
} from './types';

// Même origine : le backend sert l'interface (et Vite relaie /api en développement, voir vite.config.ts).
const API_BASE = (import.meta.env.VITE_ANALYSIS_API_URL || '/api/v2').replace(/\/$/, '');

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, init);
  } catch {
    throw new Error('Serveur injoignable : l’application est-elle toujours lancée ? Relancez start.bat si besoin.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.detail || `Erreur HTTP ${res.status}`);
  return data as T;
}

export const analysisApi = {
  listModels: () => request<ModelInfo[]>('/models'),

  uploadDocument(file: File): Promise<UploadedDocument> {
    const form = new FormData();
    form.append('file', file);
    return request<UploadedDocument>('/documents', { method: 'POST', body: form });
  },

  getDocument: (id: string) => request<UploadedDocument>(`/documents/${id}`),

  deleteDocument(id: string): void {
    fetch(`${API_BASE}/documents/${id}`, { method: 'DELETE' }).catch(() => undefined);
  },

  createAnalysis(params: {
    document_ids: string[];
    mode: AnalysisMode;
    level: AnalysisLevel;
    model_id: string;
    language: 'fr' | 'en';
    cite: boolean;
    /** Pages (ou slides) à analyser par document, ex. { d1: '12-45, 80' } ; absent = document entier. */
    sections?: Record<string, string>;
    /** Modèle qui lit les images des documents ; absent = texte seul. */
    vision_model_id?: string;
    /** Gros documents : tout rédiger (true) plutôt qu'une synthèse courte avec le détail en annexe. */
    full_length?: boolean;
    review?: boolean;
    /** Analyse personnalisée : consigne, plan, ton et rubrique finale. */
    custom?: CustomSpec;
    /** Dossier de l'historique où ranger l'analyse ; absent = sans dossier. */
    folder_id?: string;
  }): Promise<Analysis> {
    return request<Analysis>('/analyses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
  },

  getAnalysis: (id: string) => request<Analysis>(`/analyses/${id}`),

  cancelAnalysis: (id: string) => request<Analysis>(`/analyses/${id}/cancel`, { method: 'POST' }),

  /** Reprend une analyse échouée ou annulée (nouvelle analyse, lots déjà extraits repris). */
  retryAnalysis: (id: string) => request<Analysis>(`/analyses/${id}/retry`, { method: 'POST' }),

  /** Texte exporté modifié ; null revient au texte produit par l'analyse. */
  updateMarkdown: (id: string, markdown: string | null) =>
    request<Analysis>(`/analyses/${id}/markdown`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ markdown }),
    }),

  /** « Approfondir ce thème » : réécrit ce thème en version très détaillée (index à partir de 0). */
  deepenTheme: (id: string, index: number) => request<Analysis>(`/analyses/${id}/themes/${index}/deepen`, { method: 'POST' }),

  /** Revient à la version du thème d'avant l'approfondissement. */
  undoDeepen: (id: string, index: number) => request<Analysis>(`/analyses/${id}/themes/${index}/undo`, { method: 'POST' }),

  /** Efface le message d'un approfondissement échoué. */
  dismissDeepening: (id: string) => request<Analysis>(`/analyses/${id}/deepening`, { method: 'DELETE' }),

  listAnalyses: () => request<AnalysisSummary[]>('/analyses'),

  async deleteAnalysis(id: string): Promise<void> {
    const res = await fetch(`${API_BASE}/analyses/${id}`, { method: 'DELETE' }).catch(() => null);
    if (!res || !res.ok) throw new Error('Impossible de supprimer cette analyse.');
  },

  listFolders: () => request<HistoryFolder[]>('/folders'),

  saveFolder: (name: string, id?: string) =>
    request<HistoryFolder>(id ? `/folders/${id}` : '/folders', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
    }),

  /** Supprime le dossier, jamais ses analyses : elles reviennent « sans dossier ». */
  async deleteFolder(id: string): Promise<void> {
    const res = await fetch(`${API_BASE}/folders/${id}`, { method: 'DELETE' }).catch(() => null);
    if (!res || !res.ok) throw new Error('Impossible de supprimer ce dossier.');
  },

  /** Vue d'ensemble d'un dossier (sans appel au modèle). */
  folderOverview: (id: string) => request<FolderOverview>(`/folders/${id}/overview`),

  /** Lance (ou refait) la synthèse croisée des analyses terminées du dossier. */
  startFolderSynthesis: (id: string, modelId = '') =>
    request<FolderSynthesis>(`/folders/${id}/synthesis`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model_id: modelId }),
    }),

  folderSynthesisExportUrl: (id: string, format: 'md' | 'docx' | 'pdf' | 'html') =>
    `${API_BASE}/folders/${id}/synthesis/export?format=${format}`,

  /** Questions posées à tout le dossier (documents et synthèses de ses analyses terminées). */
  listFolderQuestions: (id: string) => request<FolderQuestions>(`/folders/${id}/questions`),

  askFolderQuestion: (id: string, question: string) =>
    request<Question>(`/folders/${id}/questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    }),

  async clearFolderQuestions(id: string): Promise<void> {
    const res = await fetch(`${API_BASE}/folders/${id}/questions`, { method: 'DELETE' }).catch(() => null);
    if (!res || !res.ok) throw new Error('Impossible d’effacer les questions.');
  },

  getFolderSource: (id: string, req: SourceRequest) =>
    request<SourcePassage>(`/folders/${id}/source?${new URLSearchParams({ ...req })}`),

  /** Range l'analyse dans un dossier ; null = sans dossier. */
  moveAnalysis: (id: string, folderId: string | null) =>
    request<AnalysisSummary>(`/analyses/${id}/folder`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ folder_id: folderId }),
    }),

  /** Archive (allège) l'analyse : documents d'origine supprimés, synthèse gardée. Ne se défait pas. */
  archiveAnalysis: (id: string) =>
    request<AnalysisSummary & { freed_bytes: number }>(`/analyses/${id}/archive`, { method: 'POST' }),

  /** Place occupée par DocAnalyser sur le disque. */
  storage: () => request<{ total_bytes: number }>('/storage'),

  /** Après un nettoyage : la base rend au disque la place libérée. */
  compactStorage: () => request<{ total_bytes: number }>('/storage/compact', { method: 'POST' }),

  getSource: (id: string, req: SourceRequest) =>
    request<SourcePassage>(`/analyses/${id}/source?${new URLSearchParams({ ...req })}`),

  listQuestions: (id: string) => request<Question[]>(`/analyses/${id}/questions`),

  askQuestion: (id: string, question: string) =>
    request<Question>(`/analyses/${id}/questions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question }),
    }),

  async clearQuestions(id: string): Promise<void> {
    const res = await fetch(`${API_BASE}/analyses/${id}/questions`, { method: 'DELETE' }).catch(() => null);
    if (!res || !res.ok) throw new Error('Impossible d’effacer les questions.');
  },

  /** Présentation PowerPoint : le modèle condense chaque thème en puces et notes de l'orateur (une fois par synthèse). */
  prepareSlides: (id: string) => request<Analysis>(`/analyses/${id}/slides`, { method: 'POST' }),

  /** Besoin décrit en une phrase → consigne précise, nom et plan proposés par le modèle (à relire). */
  prepareCustom: (params: { request: string; model_id: string; language: 'fr' | 'en'; document_ids: string[] }) =>
    request<CustomSpec>('/custom/prepare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    }),

  listTemplates: () => request<AnalysisTemplate[]>('/templates'),

  saveTemplate: (tpl: CustomSpec & TemplateMeta & { level: AnalysisLevel }, id?: string) =>
    request<AnalysisTemplate>(id ? `/templates/${id}` : '/templates', {
      method: id ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tpl),
    }),

  async deleteTemplate(id: string): Promise<void> {
    const res = await fetch(`${API_BASE}/templates/${id}`, { method: 'DELETE' }).catch(() => null);
    if (!res || !res.ok) throw new Error('Impossible de supprimer ce modèle d’analyse.');
  },

  /** Fichier .docanalyse.json : un modèle, ou plusieurs (export complet). La version la plus récente l'emporte. */
  importTemplates(file: File): Promise<TemplateImport> {
    const form = new FormData();
    form.append('file', file);
    return request<TemplateImport>('/templates/import', { method: 'POST', body: form });
  },

  templateExportUrl: (id?: string) => (id ? `${API_BASE}/templates/${id}/export` : `${API_BASE}/templates/export`),

  exportUrl: (id: string, format: 'md' | 'docx' | 'pdf' | 'html' | 'pptx', annex = true) =>
    `${API_BASE}/analyses/${id}/export?format=${format}${annex ? '' : '&annex=false'}`,
};

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

/** Écran Réglages : connexions aux modèles. */
export const connectionsApi = {
  list: () => request<ConnectionsState>('/connections'),
  create: (form: ConnectionForm & { last_test?: ConnectionTest }) => request<ConnectionsState>('/connections', json('POST', form)),
  update: (id: string, form: ConnectionForm & { last_test?: ConnectionTest }) => request<ConnectionsState>(`/connections/${id}`, json('PUT', form)),
  remove: (id: string) => request<ConnectionsState>(`/connections/${id}`, { method: 'DELETE' }),
  uploadCertificate(id: string, file: File): Promise<ConnectionsState> {
    const body = new FormData();
    body.append('file', file);
    return request<ConnectionsState>(`/connections/${id}/certificate`, { method: 'POST', body });
  },
  removeCertificate: (id: string) => request<ConnectionsState>(`/connections/${id}/certificate`, { method: 'DELETE' }),
  test: (form: ConnectionForm & { id?: string; certificate_b64?: string }) =>
    request<ConnectionTest>('/connections/test', json('POST', form)),
};

/** Prévient l'écran de configuration que la liste des modèles a changé. */
export const MODELS_CHANGED = 'docanalyser:models-changed';

