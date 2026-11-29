import { describe, expect, it, vi } from 'vitest';
import { buildReportHtml, exportFileName } from './htmlExport';
import { Analysis, Theme, ThemesResult } from './types';

vi.mock('./api', () => ({ analysisApi: { exportUrl: () => '' } }));

const theme = (title: string, extra: Partial<Theme> = {}): Theme => ({
  title, summary: `Résumé ${title}`, documents: ['a.pdf'],
  points: [{ lead: `Point ${title}`, body: 'Corps', sources: [{ document: 'a.pdf', location: 'Page 3' }] }],
  quote: 'On attend', quote_check: 'exact', quote_by: 'Usager', nuance: '', ...extra,
});

const make = (themes: Theme[]): Analysis => {
  const result: ThemesResult = {
    kind: 'themes', title: 'Étude <test>', brief: 'Bref *important*', themes,
    actions: [{ title: 'Publier la liste', body: 'Demandé.', theme: 2 }], sources: [{ document: 'a.pdf', citations: 2 }],
    stats: { themes: themes.length, points: themes.length, quotes: 1, quotes_exact: 1, actions: 1 },
  };
  return {
    id: 'a1', status: 'done', progress: 100, steps: [], preview: [], title: 'Étude <test>', mode: 'global', mode_label: 'Synthèse globale',
    level: 'detail', level_label: 'Détaillé', model_id: 'm', model_name: 'qwen', model_fallback: false, language: 'fr', cite: true,
    documents: [{ id: 'd', name: 'a.pdf', warnings: [] }], created_at: '2026-11-19T10:00:00Z', result, markdown: '', error: null, deepening: null,
  } as unknown as Analysis;
};

describe('export Page web', () => {
  const a = make([theme('Délais', { details: [{ text: 'Élément extrait', kind: 'fait', document: 'a.pdf', location: 'Page 9' }] }), theme('Accueil')]);

  it('reprend la vue de l’écran : sommaire, En bref, thèmes, pistes d’action', () => {
    const html = buildReportHtml(a, { css: '.x{color:red}' });
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('<title>Étude &lt;test&gt;</title>');
    expect(html).toContain('.x{color:red}');
    expect(html).toContain('aria-label="Sommaire"');
    for (const anchor of ['#bref', '#theme-1', '#theme-2', '#actions']) expect(html).toContain(`href="${anchor}"`);
    expect(html).toContain('id="theme-2"');
    expect(html).toContain('<em>important</em>');
    expect(html).toContain('Élément extrait');
    expect(html).toContain('a Page 3');
  });

  it('retire les commandes de l’application', () => {
    const html = buildReportHtml(a);
    expect(html).not.toContain('<button');
    for (const label of ['Nouvelle analyse', 'Exporter', 'Approfondir', 'Voir dans le document', 'role="tablist"']) {
      expect(html).not.toContain(label);
    }
  });

  it('sans l’annexe : le détail des éléments extraits n’est pas repris', () => {
    expect(buildReportHtml(a, { annex: false })).not.toContain('Élément extrait');
  });

  it('nomme le fichier comme les autres exports', () => {
    expect(exportFileName('Qualité du service')).toBe('Qualit_du_service.html');
    expect(exportFileName('')).toBe('Synthese.html');
  });
});
