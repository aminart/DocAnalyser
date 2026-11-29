import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';

test('la page web exportée reprend la synthèse affichée, sommaire compris', async ({ page }) => {
  await page.goto('/#/analyse/e2e-demo/synthese');
  await expect(page.getByRole('complementary', { name: 'Sommaire' })).toBeVisible();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/apercu.png`, fullPage: true });

  await page.getByRole('button', { name: 'Exporter' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Page web (.html)' }).click(),
  ]);
  expect(download.suggestedFilename()).toBe('Ouverture_de_compte.html');
  const html = await readFile((await download.path())!, 'utf-8');
  if (process.env.SHOT_DIR) await download.saveAs(`${process.env.SHOT_DIR}/export.html`);

  // Ouverte seule, hors de l'application : même sommaire, mêmes sections, sans les boutons.
  await page.setContent(html);
  const sommaire = page.getByRole('complementary', { name: 'Sommaire' });
  await expect(sommaire.getByRole('link', { name: 'En bref' })).toBeVisible();
  await expect(sommaire.getByRole('link', { name: /Points d'entrée/ })).toBeVisible();
  await expect(page.getByRole('heading', { level: 1, name: 'Ouverture de compte' })).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(0);
  // Les styles de l'application sont embarqués : la carte « En bref » garde son fond sombre.
  await expect(page.locator('#bref')).toHaveCSS('background-color', 'rgb(21, 23, 28)');
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/export.png`, fullPage: true });
});

test('parcours : la page web garde la carte et le schéma du flux', async ({ page }) => {
  await page.goto('/#/analyse/e2e-parcours/synthese');
  await expect(page.getByRole('heading', { name: 'Carte du parcours' })).toBeVisible();
  await page.getByRole('button', { name: 'Exporter' }).click();
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('menuitem', { name: 'Page web (.html)' }).click(),
  ]);
  const html = await readFile((await download.path())!, 'utf-8');
  await page.setContent(html);
  await expect(page.getByRole('heading', { name: 'Flux et points de sortie' })).toBeVisible();
  await expect(page.getByRole('img', { name: /Schéma du parcours/ }).locator('svg')).toBeVisible();
  await expect(page.getByRole('button')).toHaveCount(0);
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/export-parcours.png`, fullPage: true });
});
