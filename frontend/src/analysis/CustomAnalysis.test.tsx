import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { analysisApi } from './api';
import { ConfigScreen } from './ConfigScreen';
import { ThemesReport } from './ThemesReport';
import { Analysis, AnalysisTemplate, ModelInfo, ThemesResult } from './types';

vi.mock('./api', () => ({
  MODELS_CHANGED: 'docanalyser:models-changed',
  analysisApi: {
    listModels: vi.fn(),
    uploadDocument: vi.fn(),
    deleteDocument: vi.fn(),
    createAnalysis: vi.fn(),
    listFolders: vi.fn(() => Promise.resolve([])),
    prepareCustom: vi.fn(),
    listTemplates: vi.fn(),
    saveTemplate: vi.fn(),
    deleteTemplate: vi.fn(),
    importTemplates: vi.fn(),
    templateExportUrl: (id?: string) => (id ? `/api/v2/templates/${id}/export` : '/api/v2/templates/export'),
  },
}));

const api = vi.mocked(analysisApi);

const model: ModelInfo = {
  id: 'CUSTOM_LLM:qwen', name: 'qwen', provider: 'CUSTOM_LLM', provider_label: 'Ollama', description: '',
  quality: 4, speed: 3, economy: 3, tier: 'balanced', configured: true, local: true,
};

const template: AnalysisTemplate = {
  id: 't1', name: 'Engagements chiffrés', request: 'lister les engagements chiffrés', instruction: 'Liste les engagements.',
  plan: [{ title: 'Montants', scope: '' }, { title: 'Échéances', scope: '' }], tone: 'direct', actions_label: '',
  level: 'deep', created_at: '', updated_at: '', version: 1, category: '', description: '', author: '',
};

afterEach(cleanup);

const upload = async (container: HTMLElement, names: string[]) => {
  let n = 0;
  api.uploadDocument.mockImplementation(async (file: File) => ({
    id: `d${++n}`, name: file.name, ext: 'txt', size_bytes: 10, units: '3 lignes', pages: 1, warnings: [],
  }));
  const input = container.querySelector('input[type="file"]') as HTMLInputElement;
  fireEvent.change(input, { target: { files: names.map((x) => new File(['contenu'], x)) } });
  await screen.findByText(names[names.length - 1]);
};

describe('Analyse personnalisée', () => {
  it('prépare la consigne, la laisse modifier, l’enregistre comme modèle et lance l’analyse avec', async () => {
    api.listModels.mockResolvedValue([model]);
    api.listTemplates.mockResolvedValue([]);
    api.prepareCustom.mockResolvedValue({
      name: 'Risques juridiques', request: 'repérer les risques juridiques', instruction: 'Repère les clauses à risque.',
      plan: [{ title: 'Clauses', scope: 'pénalités' }, { title: 'Données', scope: 'RGPD' }], tone: 'neutre',
      actions_label: 'Points à vérifier',
    });
    api.saveTemplate.mockImplementation(async (tpl) => ({ ...tpl, id: 'new', created_at: '', updated_at: '' }) as AnalysisTemplate);
    api.createAnalysis.mockResolvedValue({ id: 'a1' } as Analysis);
    const { container } = render(<ConfigScreen onLaunched={vi.fn()} />);
    await upload(container, ['contrat.txt']);

    fireEvent.click(screen.getByRole('button', { name: /Analyse personnalisée/ }));
    const launch = screen.getByRole('button', { name: /Analyser/ }) as HTMLButtonElement;
    await waitFor(() => expect(screen.getByText('Décrivez votre besoin pour l’analyse personnalisée.')).toBeTruthy());
    expect(launch.disabled).toBe(true);

    fireEvent.change(screen.getByLabelText('Votre besoin, en une phrase'), { target: { value: 'repérer les risques juridiques' } });
    fireEvent.click(screen.getByRole('button', { name: 'Préparer la consigne' }));
    await waitFor(() =>
      expect(api.prepareCustom).toHaveBeenCalledWith({
        request: 'repérer les risques juridiques', model_id: 'CUSTOM_LLM:qwen', language: 'fr', document_ids: ['d1'],
      }),
    );
    expect(await screen.findByDisplayValue('Repère les clauses à risque.')).toBeTruthy();

    // Le plan se corrige : une partie retirée, une autre renommée
    fireEvent.click(screen.getByRole('button', { name: 'Retirer la partie 2' }));
    fireEvent.change(screen.getByLabelText('Intitulé de la partie 1'), { target: { value: 'Clauses sensibles' } });

    fireEvent.click(screen.getByRole('button', { name: 'Enregistrer comme modèle d’analyse' }));
    await waitFor(() => expect(api.saveTemplate).toHaveBeenCalled());
    expect(api.saveTemplate.mock.calls[0][0]).toMatchObject({ name: 'Risques juridiques', level: 'detail', plan: [{ title: 'Clauses sensibles' }] });
    expect(await screen.findByText('Modèle « Risques juridiques » enregistré.')).toBeTruthy();

    fireEvent.click(launch);
    await waitFor(() => expect(api.createAnalysis).toHaveBeenCalled());
    expect(api.createAnalysis.mock.calls[0][0]).toMatchObject({
      mode: 'custom',
      custom: { instruction: 'Repère les clauses à risque.', plan: [{ title: 'Clauses sensibles', scope: 'pénalités' }], actions_label: 'Points à vérifier', template_id: 'new' },
    });
  });

  it('recharge un modèle enregistré avec son niveau de détail', async () => {
    api.listModels.mockResolvedValue([model]);
    api.listTemplates.mockResolvedValue([template]);
    render(<ConfigScreen onLaunched={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Analyse personnalisée/ }));
    const card = await screen.findByRole('button', { name: /Engagements chiffrés.*2 parties · Très détaillé/ });
    fireEvent.click(card);
    expect(screen.getByDisplayValue('Liste les engagements.')).toBeTruthy();
    expect(screen.getByDisplayValue('Échéances')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Très détaillé/, pressed: true })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mettre à jour le modèle « Engagements chiffrés »' })).toBeTruthy();
    // La liste se replie en un résumé du modèle choisi
    expect(screen.getByRole('region', { name: 'Modèle utilisé : Engagements chiffrés' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Ne pas utiliser de modèle' }));
    expect(screen.queryByDisplayValue('Liste les engagements.')).toBeNull();
    expect(screen.getByRole('button', { name: /Engagements chiffrés/ })).toBeTruthy();
  });

  it('filtre les modèles par catégorie, reprend leur classement et en importe d’autres', async () => {
    const juridique = { ...template, id: 't2', name: 'Risques', category: 'Juridique', description: 'Pour les contrats', author: 'Albane', version: 3 };
    api.listModels.mockResolvedValue([model]);
    api.listTemplates.mockResolvedValue([template, juridique]);
    api.saveTemplate.mockImplementation(async (tpl) => ({ ...juridique, ...tpl, version: 4 }) as AnalysisTemplate);
    api.importTemplates.mockResolvedValue({
      added: ['Achats'], updated: ['Risques'], unchanged: [], errors: 0,
      templates: [template, juridique, { ...template, id: 't3', name: 'Questions fournisseur', category: 'Achats' }],
    });
    const { container } = render(<ConfigScreen onLaunched={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /Analyse personnalisée/ }));
    await screen.findByRole('group', { name: 'Filtrer par catégorie' });
    const chips = () =>
      [...screen.getByRole('group', { name: 'Filtrer par catégorie' }).querySelectorAll('button')].map((b) => b.textContent);
    expect(chips()).toEqual(['Toutes', 'Juridique', 'Sans catégorie']);
    expect(screen.getByRole('heading', { name: 'Juridique' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Juridique', pressed: false }));
    expect(screen.queryByRole('button', { name: /Engagements chiffrés/ })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Risques.*Pour les contrats.*Albane · v3/ }));
    expect(screen.getByRole('link', { name: 'Exporter' }).getAttribute('href')).toBe('/api/v2/templates/t2/export');
    expect(screen.getByDisplayValue('Juridique')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Mettre à jour le modèle « Risques »' }));
    await waitFor(() => expect(api.saveTemplate).toHaveBeenCalled());
    expect(api.saveTemplate.mock.calls[0][0]).toMatchObject({ category: 'Juridique', description: 'Pour les contrats', author: 'Albane' });
    expect(api.saveTemplate.mock.calls[0][1]).toBe('t2');

    const file = new File(['{}'], 'modeles.docanalyse.json');
    const input = container.querySelector('input[type="file"][accept=".json,application/json"]') as HTMLInputElement;
    fireEvent.change(input, { target: { files: [file] } });
    expect(await screen.findByText('Import : 1 modèle ajouté, 1 mis à jour.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Changer' }));
    expect(chips()).toEqual(['Toutes', 'Achats', 'Juridique', 'Sans catégorie']);
  });
});

describe('Comparaison de documents', () => {
  it('demande au moins deux documents', async () => {
    api.listModels.mockResolvedValue([model]);
    api.createAnalysis.mockResolvedValue({ id: 'a2' } as Analysis);
    const { container } = render(<ConfigScreen onLaunched={vi.fn()} />);
    await upload(container, ['v1.txt']);
    fireEvent.click(screen.getByRole('button', { name: /Comparaison de documents/ }));
    const launch = screen.getByRole('button', { name: /Analyser/ }) as HTMLButtonElement;
    await waitFor(() => expect(screen.getByText('La comparaison demande au moins deux documents.')).toBeTruthy());
    expect(launch.disabled).toBe(true);
  });

  it('affiche les écarts entre documents avec ce que dit chacun', () => {
    const result: ThemesResult = {
      kind: 'themes', title: 'Deux versions', brief: 'Bref', actions: [], sources: [],
      themes: [{ title: 'Prix', summary: 's', documents: ['v1.txt', 'v2.txt'], points: [], quote: '', quote_check: '', quote_by: '', nuance: '' }],
      stats: { themes: 1, points: 0, quotes: 0, quotes_exact: 0, actions: 0, contradictions: 1 },
      contradictions: [{
        kind: 'Modification', title: 'Prix relevé', body: 'Le prix augmente.',
        sides: [{ document: 'v1.txt', location: 'L1', says: '10 €', found: true }, { document: 'v2.txt', location: 'L3', says: '12 €', found: true }],
      }],
    };
    const a = {
      id: 'a3', status: 'done', mode: 'compare', mode_label: 'Comparaison de documents', level_label: 'Détaillé', model_name: 'm',
      documents: [], cite: true, result, steps: [], preview: [],
    } as unknown as Analysis;
    render(<ThemesReport analysis={a} result={result} onNewAnalysis={vi.fn()} />);
    const section = screen.getByRole('region', { name: 'Écarts entre documents' });
    expect(section.textContent).toContain('Prix relevé');
    expect(section.textContent).toContain('10 €');
    expect(section.textContent).toContain('12 €');
    expect(screen.getByText('écart entre documents')).toBeTruthy();
  });
});
