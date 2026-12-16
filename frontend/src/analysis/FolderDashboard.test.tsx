import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analysisApi } from './api';
import { FolderDashboard, headline } from './FolderDashboard';

vi.mock('./api', () => ({ analysisApi: { folderOverview: vi.fn() } }));
const api = vi.mocked(analysisApi);
afterEach(cleanup);

const folder = { id: 'f', name: 'Onboarding', created_at: '2026-12-01T09:00:00Z', count: 2 };
const analyses = [
  { id: 'a1', title: 'Entretiens', created_at: '2026-10-01T10:00:00Z', mode_label: 'Globale', documents: 6, archived: false, sections: ['Tutorat'] },
  { id: 'a2', title: 'Enquête', created_at: '2026-12-01T10:00:00Z', mode_label: 'Globale', documents: 1, archived: true, sections: ['Le tutorat'] },
];
const stats = { analyses: 2, documents: 7, themes: 2, points: 9, sources: 0, first: analyses[0].created_at, last: analyses[1].created_at };

describe('FolderDashboard', () => {
  it('chiffre mis en avant recopié du texte', () => {
    expect(headline('41 % des répondants sans ordinateur')).toBe('41 %');
    expect(headline('7 sur 12 arrivants sans badge')).toBe('7 sur 12');
    expect(headline('Note de 3,4/5 pour l’accueil')).toBe('3,4/5');
    expect(headline('Aucun chiffre ici')).toBeNull();
  });

  it('sans synthèse croisée : seulement ce qui existe, rien d’inventé', async () => {
    api.folderOverview.mockResolvedValue({ analyses, stats, reliability: { points: 0, sourced: 0, unverified: 0, no_source: 0 }, subjects: [], synthesis: null });
    render(<FolderDashboard folder={folder} />);
    expect(await screen.findByText('documents')).toBeTruthy();
    expect(screen.queryByText(/sources? citées?/)).toBeNull(); // 0 source : pas de tuile
    expect(screen.queryByText('Fiabilité des synthèses')).toBeNull();
    expect(screen.queryByText('Qui parle de quoi')).toBeNull();
    expect(screen.queryByText('Chiffres clés')).toBeNull();
    expect(screen.queryByText(/Sujets repris/)).toBeNull();
    expect(screen.getByLabelText('Frise des analyses')).toBeTruthy();
  });

  it('avec synthèse : chiffres « à vérifier » écartés, rubriques vides masquées', async () => {
    api.folderOverview.mockResolvedValue({
      analyses, stats, reliability: { points: 9, sourced: 8, unverified: 1, no_source: 0 }, subjects: [{ title: 'Tutorat', analyses: 2 }],
      synthesis: {
        status: 'done', error: null, model_name: 'm', analysis_titles: ['Entretiens', 'Enquête'],
        themes: [{ title: 'Tutorat', description: '', analyses: [0, 1] }],
        key_figures: [{ text: '41 % sans ordinateur', analyses: [0] }, { text: '12 tuteurs formés', analyses: [1], unverified: ['12'] }],
        agreements: ['Accord'], divergences: [], specifics: [], open_questions: [],
      },
    });
    render(<FolderDashboard folder={folder} />);
    expect(await screen.findByText('Qui parle de quoi')).toBeTruthy();
    expect(screen.getByText('41 % sans ordinateur')).toBeTruthy();
    expect(screen.queryByText('12 tuteurs formés')).toBeNull();
    expect(screen.getByText('point d’accord')).toBeTruthy();
    expect(screen.queryByText(/divergence/)).toBeNull();
    expect(screen.getByText(/1 à vérifier/)).toBeTruthy();
    expect(screen.queryByText(/sans source/)).toBeNull();
    expect(screen.getByText(/Sujets repris/)).toBeTruthy();
  });
});
