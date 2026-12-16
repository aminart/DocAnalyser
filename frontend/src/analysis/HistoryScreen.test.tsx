import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analysisApi } from './api';
import { HistoryScreen } from './HistoryScreen';
import { AnalysisSummary, HistoryFolder } from './types';

vi.mock('./api', () => ({
  analysisApi: {
    listAnalyses: vi.fn(),
    listFolders: vi.fn(),
    saveFolder: vi.fn(),
    deleteFolder: vi.fn(),
    moveAnalysis: vi.fn(),
    deleteAnalysis: vi.fn(),
    archiveAnalysis: vi.fn(),
    listFolderQuestions: vi.fn(),
    folderOverview: vi.fn(() => Promise.resolve({ analyses: [], stats: { analyses: 0, documents: 0, themes: 0, points: 0, sources: 0, first: null, last: null }, synthesis: null })),
    startFolderSynthesis: vi.fn(),
    listModels: vi.fn(() =>
      Promise.resolve([
        { id: 'M:qwen', name: 'qwen', provider_label: 'Ollama', configured: true },
        { id: 'M:mistral', name: 'mistral-medium', provider_label: 'Passerelle', configured: true },
        { id: 'M:off', name: 'absent', provider_label: '', configured: false },
      ]),
    ),
    folderSynthesisExportUrl: vi.fn(() => '#'),
    askFolderQuestion: vi.fn(),
    clearFolderQuestions: vi.fn(),
    getFolderSource: vi.fn(),
    storage: vi.fn(() => Promise.resolve({ total_bytes: 50 * 1024 * 1024 })),
    compactStorage: vi.fn(() => Promise.resolve({ total_bytes: 40 * 1024 * 1024 })),
  },
}));

const api = vi.mocked(analysisApi);

const item = (id: string, title: string, folder_id: string | null, documents = ['cr.docx'], extra: Partial<AnalysisSummary> = {}): AnalysisSummary => ({
  id, title, folder_id, documents, archived: false, size_bytes: 3 * 1024 * 1024, status: 'done', mode: 'global', mode_label: 'Synthèse globale', level_label: 'Détaillé',
  model_name: 'qwen', created_at: '2026-12-01T10:00:00Z', ...extra,
});
const rh: HistoryFolder = { id: 'f-rh', name: 'Projet RH', created_at: '2026-12-01T09:00:00Z', count: 1 };

afterEach(cleanup);

describe('HistoryScreen', () => {
  it('filtre par dossier et par recherche, range une analyse et propose le dossier à la nouvelle analyse', async () => {
    api.listAnalyses.mockResolvedValue([item('a1', 'Entretiens RH', 'f-rh'), item('a2', 'Atelier client', null, ['atelier-éte.pdf'])]);
    api.listFolders.mockResolvedValue([rh]);
    api.moveAnalysis.mockResolvedValue(item('a2', 'Atelier client', 'f-rh'));
    const onNew = vi.fn();
    render(<HistoryScreen onOpen={vi.fn()} onNew={onNew} onDeleted={vi.fn()} />);

    const nav = screen.getByRole('navigation', { name: 'Dossiers' });
    await screen.findByText('Atelier client');
    fireEvent.click(within(nav).getByRole('button', { name: /Projet RH/ }));
    fireEvent.click(screen.getByRole('tab', { name: /Analyses/ }));
    expect(screen.queryByText('Atelier client')).toBeNull();
    expect(screen.getByText('Entretiens RH')).toBeTruthy();

    fireEvent.click(within(nav).getByRole('button', { name: /Toutes/ }));
    fireEvent.change(screen.getByLabelText('Rechercher une analyse'), { target: { value: 'ETE' } });  // accents ignorés
    expect(screen.queryByText('Entretiens RH')).toBeNull();
    fireEvent.change(screen.getByLabelText('Rechercher une analyse'), { target: { value: '' } });

    fireEvent.change(screen.getByLabelText('Dossier de l\'analyse Atelier client'), { target: { value: 'f-rh' } });
    await waitFor(() => expect(api.moveAnalysis).toHaveBeenCalledWith('a2', 'f-rh'));
    await waitFor(() => expect(within(nav).getByRole('button', { name: /Projet RH/ }).textContent).toContain('2'));

    fireEvent.click(within(nav).getByRole('button', { name: /Projet RH/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Nouvelle analyse' }));
    expect(onNew).toHaveBeenCalledWith('f-rh');
  });

  it('supprimer un dossier garde ses analyses, sans dossier', async () => {
    api.listAnalyses.mockResolvedValue([item('a1', 'Entretiens RH', 'f-rh')]);
    api.listFolders.mockResolvedValue([rh]);
    api.deleteFolder.mockResolvedValue();
    render(<HistoryScreen onOpen={vi.fn()} onNew={vi.fn()} onDeleted={vi.fn()} />);

    const nav = screen.getByRole('navigation', { name: 'Dossiers' });
    fireEvent.click(await within(nav).findByRole('button', { name: /Projet RH/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer le dossier' }));
    expect(screen.getByRole('alert').textContent).toContain('Ses 1 analyse restent');
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => expect(api.deleteFolder).toHaveBeenCalledWith('f-rh'));
    expect(within(nav).queryByRole('button', { name: /Projet RH/ })).toBeNull();
    expect(within(nav).getByRole('button', { name: /Sans dossier/ }).textContent).toContain('1');
    expect(screen.getByText('Entretiens RH')).toBeTruthy();
    expect(api.deleteAnalysis).not.toHaveBeenCalled();
  });

  it('crée un dossier depuis la colonne', async () => {
    api.listAnalyses.mockResolvedValue([]);
    api.listFolders.mockResolvedValue([]);
    api.saveFolder.mockResolvedValue({ id: 'f-new', name: 'Clients', created_at: '', count: 0 });
    render(<HistoryScreen onOpen={vi.fn()} onNew={vi.fn()} onDeleted={vi.fn()} />);

    fireEvent.click(await screen.findByRole('button', { name: '+ Nouveau dossier' }));
    const field = screen.getByLabelText('Nom du nouveau dossier');
    fireEvent.change(field, { target: { value: 'Clients' } });
    fireEvent.submit(field);
    await waitFor(() => expect(api.saveFolder).toHaveBeenCalledWith('Clients'));
    expect(await screen.findByRole('heading', { name: 'Clients' })).toBeTruthy();
  });

  it('archive une analyse (documents supprimés, synthèse gardée) et nettoie les vieilles en lot', async () => {
    const vieille = item('a1', 'Vieille analyse', null, ['old.pdf'], { created_at: '2025-01-10T10:00:00Z' });
    const recente = item('a2', 'Analyse récente', null, ['new.pdf'], { created_at: new Date().toISOString() });
    api.listAnalyses.mockResolvedValue([vieille, recente]);
    api.listFolders.mockResolvedValue([]);
    api.archiveAnalysis.mockResolvedValue({ ...recente, archived: true, size_bytes: 2048, freed_bytes: 3 * 1024 * 1024 });
    api.deleteAnalysis.mockResolvedValue();
    render(<HistoryScreen onOpen={vi.fn()} onNew={vi.fn()} onDeleted={vi.fn()} />);

    expect(await screen.findByText(/50 Mo/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Archiver l\'analyse Analyse récente' }));
    fireEvent.click(screen.getByRole('button', { name: 'Archiver' }));
    await waitFor(() => expect(api.archiveAnalysis).toHaveBeenCalledWith('a2'));
    expect(await screen.findByText('Archivée')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toContain('3 Mo libérés');
    expect(api.compactStorage).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Nettoyer' }));
    fireEvent.click(screen.getByRole('button', { name: 'Plus de 6 mois' }));
    expect((screen.getByLabelText('Sélectionner l\'analyse Vieille analyse') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Sélectionner l\'analyse Analyse récente') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Supprimer' }));
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Supprimer' }));
    await waitFor(() => expect(api.deleteAnalysis).toHaveBeenCalledWith('a1'));
    expect(api.deleteAnalysis).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(screen.queryByText('Vieille analyse')).toBeNull());
  });

  it('pose une question à tout le dossier', async () => {
    api.listAnalyses.mockResolvedValue([item('a1', 'Entretiens RH', 'f-rh')]);
    api.listFolders.mockResolvedValue([rh]);
    api.listFolderQuestions.mockResolvedValue({ questions: [], analyses: 2, documents: 3, archived: 1, themes: ['Accueil'] });
    api.askFolderQuestion.mockResolvedValue({
      id: 'q1', question: 'Quels freins ?', answer: 'Les accès tardent [[cr.docx | L4]].', status: 'done', error: null,
      sources: [{ document: 'cr.docx', location: 'L4', found: true }], scope: 'full', passages: 3, keywords: [],
      model_name: 'qwen', created_at: '',
    });
    render(<HistoryScreen onOpen={vi.fn()} onNew={vi.fn()} onDeleted={vi.fn()} />);

    const nav = screen.getByRole('navigation', { name: 'Dossiers' });
    fireEvent.click(await within(nav).findByRole('button', { name: /Projet RH/ }));
    fireEvent.click(screen.getByRole('tab', { name: 'Questions' }));
    expect(await screen.findByText(/2 analyses terminées/)).toBeTruthy();
    expect(screen.getByText(/et la synthèse de l’analyse archivée/)).toBeTruthy();
    expect(screen.queryByText('Entretiens RH')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Que disent les analyses sur « Accueil » ?' }));
    await waitFor(() => expect(api.askFolderQuestion).toHaveBeenCalledWith('f-rh', 'Que disent les analyses sur « Accueil » ?'));
    expect(await screen.findByText(/Les accès tardent/)).toBeTruthy();

    fireEvent.click(screen.getByRole('tab', { name: /Analyses/ }));
    expect(screen.getByText('Entretiens RH')).toBeTruthy();
  });

  it('vue d’ensemble : chiffres, thèmes de chaque analyse, puis synthèse croisée à la demande', async () => {
    api.listAnalyses.mockResolvedValue([item('a1', 'Parcours', 'f-rh'), item('a2', 'Freins', 'f-rh')]);
    api.listFolders.mockResolvedValue([rh]);
    const base = {
      analyses: [
        { id: 'a1', title: 'Parcours', created_at: '2026-12-01T10:00:00Z', mode_label: 'Flux', documents: 2, archived: false, sections: ['Premier jour'] },
        { id: 'a2', title: 'Freins', created_at: '2026-12-03T10:00:00Z', mode_label: 'Globale', documents: 1, archived: true, sections: ['Tutorat'] },
      ],
      stats: { analyses: 2, documents: 3, themes: 2, points: 9, sources: 14, first: '2026-12-01T10:00:00Z', last: '2026-12-03T10:00:00Z' },
      synthesis: null,
    };
    api.folderOverview.mockResolvedValueOnce(base).mockResolvedValue({
      ...base,
      synthesis: {
        status: 'done', error: null, model_name: 'qwen', created_at: '2026-12-14T19:00:00Z', analysis_titles: ['Parcours', 'Freins'],
        stale: false, summary: 'Le premier jour pose problème.', themes: [
          { title: 'Accès', description: 'En retard.', analyses: [0, 1] },
          {
            title: 'Tutorat', description: 'Suivi.', analyses: [0, 1],
            positions: [{ analysis: 0, text: 'Tuteur nommé à J+3.', unverified: ['3'] }, { analysis: 1, text: 'Pas de tuteur.' }],
          },
        ],
        agreements: ['Le premier jour compte.'], divergences: [], recommendations: [{ title: 'Préparer la veille', analyses: [0, 1] }],
        specifics: [{ analysis: 1, text: 'Seule à interroger les managers.' }], key_figures: [], open_questions: ['Quel budget ?'], evolution: [],
      },
    });
    api.startFolderSynthesis.mockResolvedValue({ status: 'running', error: null, model_name: 'qwen' });
    const onOpen = vi.fn();
    render(<HistoryScreen onOpen={onOpen} onNew={vi.fn()} onDeleted={vi.fn()} />);

    const nav = screen.getByRole('navigation', { name: 'Dossiers' });
    fireEvent.click(await within(nav).findByRole('button', { name: /Projet RH/ }));
    expect(await screen.findByText('points clés')).toBeTruthy();
    expect(screen.getByText('Premier jour')).toBeTruthy();
    expect(screen.getByText(/archivée/)).toBeTruthy();

    const picker = await screen.findByRole('combobox', { name: /Modèle/ });
    expect(within(picker).queryByText(/absent/)).toBeNull(); // modèle non configuré : pas proposé
    fireEvent.change(picker, { target: { value: 'M:mistral' } });
    fireEvent.click(screen.getByRole('button', { name: 'Faire la synthèse du dossier' }));
    await waitFor(() => expect(api.startFolderSynthesis).toHaveBeenCalledWith('f-rh', 'M:mistral'));
    expect(await screen.findByText('Le premier jour pose problème.', {}, { timeout: 4000 })).toBeTruthy();
    expect(screen.getByText('Abordé par : Parcours, Freins')).toBeTruthy(); // ancienne synthèse, sans positions
    expect(screen.getByText('Préparer la veille')).toBeTruthy();
    expect(screen.getByText('Tuteur nommé à J+3.')).toBeTruthy(); // ce que dit chaque analyse, dans sa case
    expect(screen.getByText(/À vérifier, introuvable dans les documents : 3/)).toBeTruthy();
    // Rubriques adaptées : apports propres et rubriques remplies affichés, les vides masquées
    expect(screen.getByText('Ce que chaque analyse apporte en propre')).toBeTruthy();
    expect(screen.getByText('Seule à interroger les managers.')).toBeTruthy();
    expect(screen.getByText('Quel budget ?')).toBeTruthy();
    expect(screen.queryByText('Divergences')).toBeNull();
    expect(screen.queryByText('Chiffres clés')).toBeNull();
    expect(screen.queryByText('Évolution dans le temps')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Parcours/ }));
    expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ id: 'a1' }));
  });
});
