import { expect, test } from '@playwright/test';
import { execFileSync } from 'node:child_process';

/** Texte d'un fichier de l'archive .pptx (zip). */
const zipEntry = (file: string, name: string): string => execFileSync('unzip', ['-p', file, name]).toString('utf-8');

test('PowerPoint : thèmes condensés par le modèle, puis téléchargement', async ({ page }) => {
  await page.goto('/#/analyse/e2e-demo/synthese');
  await page.getByRole('button', { name: 'Exporter' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'PowerPoint (.pptx)' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Ouverture_de_compte.pptx');
  const pptx = (await download.path())!;
  // Diapo 4 : le thème, avec les puces condensées par le (faux) modèle ; ses notes de l'orateur
  expect(zipEntry(pptx, 'ppt/slides/slide4.xml')).toContain('Simulateur : premier canal d');
  expect(zipEntry(pptx, 'ppt/notesSlides/*.xml')).toContain('La plupart des participants');
});
