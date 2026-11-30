import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analysisApi } from './api';
import { Analysis, SlidesState } from './types';
import { ReportBanner } from './ui';

vi.mock('./api', () => ({
  analysisApi: {
    prepareSlides: vi.fn(),
    getAnalysis: vi.fn(),
    exportUrl: (id: string, format: string) => `/api/v2/analyses/${id}/export?format=${format}`,
  },
}));
const api = vi.mocked(analysisApi);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const make = (slides: SlidesState | null = null): Analysis =>
  ({
    id: 'a1', status: 'done', progress: 100, steps: [], preview: [], title: 'Étude', mode: 'global', mode_label: 'Synthèse globale',
    level: 'synth', level_label: 'Synthétique', model_id: 'm', model_name: 'm', model_fallback: false, language: 'fr', cite: false,
    documents: [], created_at: '2026-11-19T10:00:00Z', result: null, markdown: '', error: null, slides,
  }) as Analysis;

const openPowerPoint = () => {
  render(<ReportBanner analysis={make()} onNewAnalysis={vi.fn()} chips={[]} />);
  fireEvent.click(screen.getByRole('button', { name: 'Exporter' }));
  fireEvent.click(screen.getByRole('menuitem', { name: 'PowerPoint (.pptx)' }));
};

describe('Export PowerPoint', () => {
  it('fait condenser les thèmes par le modèle, suit la progression puis télécharge', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    api.prepareSlides.mockResolvedValueOnce(make({ status: 'running', done: 1, total: 4, error: null, ready: false }));
    api.getAnalysis.mockResolvedValueOnce(make({ status: 'done', done: 4, total: 4, error: null, ready: true }));
    openPowerPoint();
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain('(1/4)'));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/api/v2/analyses/a1/export?format=pptx'), { timeout: 3000 });
    expect(api.prepareSlides).toHaveBeenCalledWith('a1');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('propose la présentation sans condensation si le modèle échoue', async () => {
    api.prepareSlides.mockRejectedValueOnce(new Error('Modèle injoignable.'));
    openPowerPoint();
    await waitFor(() => expect(screen.getByRole('alert').textContent).toContain('Modèle injoignable.'));
    const link = screen.getByRole('link', { name: 'Télécharger sans condensation' }) as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('/api/v2/analyses/a1/export?format=pptx');
  });
});
