# DocAnalyser : règles pour Claude

## Versions et releases

- **Ne jamais changer la version sans l'accord de l'utilisatrice.** Avant de lancer `scripts/bump_version.py`
  (ou de modifier `VERSION`), lui demander si les changements doivent faire une release, et lesquels, en lui
  proposant le numéro (correctif → patch, nouveauté → minor). Sans réponse : pas de changement de version.
- Les PR de travail ne touchent pas à `VERSION` : elles ajoutent leur ligne au CHANGELOG, section « Non publié ».
- Une release = une PR « Version X.Y.Z » qui ne fait que `python scripts/bump_version.py X.Y.Z`. Sa fusion sur `main`
  publie tout seul le tag, la release et les fichiers de l'app (workflow `.github/workflows/release.yml`).
- Ne jamais créer de tag ni de release à la main, ni donner de lien de release préremplie : le workflow s'en charge.

## PR

- Une PR par sujet, directement vers `main`, jamais empilée sur une autre. Ajouter des commits à une PR encore
  ouverte est possible.
- Tests : `cd backend && python -m pytest`, et `cd frontend && npm run build`.
