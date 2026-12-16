# DocAnalyser

Importez vos documents, choisissez comment les lire, et laissez un modèle de langage en dégager les grands thèmes.

Six modes d'analyse : **Synthèse globale**, **Synthèse de transcription**, **Synthèse de notes en vrac**, **Flux et parcours utilisateurs**, **Comparaison de documents** (contradictions, modifications et absences entre versions ou sources) et **Analyse personnalisée** (votre besoin décrit en une phrase, transformé en consigne et en plan, enregistrable comme modèle d'analyse), chacun en trois niveaux de détail (synthétique, détaillé, très détaillé).

Interface : design system commun **Night Navy** (le même que SpecGen et Audit ergonomique, paquet `night-navy` du dépôt [Design-system-](https://github.com/aminart/Design-system-)), en mode clair ou sombre : le bouton en haut à droite bascule, sinon le thème suit celui du système.

Écrans : Configuration → Analyse en cours (progression et thèmes en direct) → Synthèse par thèmes, ou carte du parcours pour le mode Flux. Les synthèses s'exportent en Markdown, Word, PDF, page web (.html, identique à la synthèse affichée, sommaire compris) ou présentation PowerPoint (.pptx, modifiable, chaque thème condensé en puces par le modèle avec les notes de l'orateur). L'onglet **Questions** permet ensuite d'interroger les documents analysés, avec des réponses sourcées.

## 1. Démarrage

### Windows : l'exécutable (recommandé)

`DocAnalyser.exe`, sans Python ni Node.js à installer. Le télécharger depuis la dernière release GitHub du dépôt (fichier `DocAnalyser-X.Y.Z.exe`), le copier dans un dossier, double-cliquer. Une fenêtre noire s'ouvre : la garder ouverte pendant l'utilisation (la fermer arrête l'application) ; le navigateur s'ouvre sur http://127.0.0.1:8020. Les connexions aux modèles se règlent dans l'onglet **Réglages**.

Depuis l'exe, les documents importés, l'historique et les connexions sont enregistrés dans `%APPDATA%\DocAnalyser` ; un fichier `.env` facultatif se place **à côté de l'exe**. Windows SmartScreen peut afficher « Windows a protégé votre ordinateur » au premier lancement (exécutable non signé) : « Informations complémentaires » puis « Exécuter quand même ».

### Mac : l'application

`DocAnalyser.app`, sans Python ni Node.js à installer. Depuis la dernière release GitHub du dépôt, télécharger l'image disque qui correspond au Mac (menu Pomme › À propos de ce Mac) : `DocAnalyser-X.Y.Z-mac-apple.dmg` pour une puce Apple (M1, M2, M3, M4…), `DocAnalyser-X.Y.Z-mac-intel.dmg` pour un Mac Intel. L'ouvrir et glisser DocAnalyser dans **Applications**. macOS 11 ou plus récent.

**Premier lancement** : l'app n'est pas signée par un développeur Apple (pas de compte Apple Developer, donc ni signature d'éditeur ni notarisation). macOS la bloque une première fois avec « Apple n'a pas pu vérifier que DocAnalyser ne contient pas de logiciel malveillant ». Pour l'autoriser, une seule fois :

- macOS 15 (Sequoia) et suivants : cliquer « Terminé », puis *Réglages Système › Confidentialité et sécurité*, en bas « DocAnalyser a été bloqué… » › **Ouvrir quand même**, et confirmer avec le mot de passe du Mac ;
- macOS 14 (Sonoma) et antérieurs : Ctrl-clic sur DocAnalyser dans Applications › **Ouvrir**, puis **Ouvrir** ;
- ou dans le Terminal : `xattr -dr com.apple.quarantine /Applications/DocAnalyser.app`.

Ensuite, un double-clic suffit. Une fenêtre du **Terminal** s'ouvre (l'équivalent de la fenêtre noire sous Windows) : la garder ouverte pendant l'utilisation, la fermer arrête l'application ; le navigateur s'ouvre sur http://127.0.0.1:8020. Les clés API sont rangées dans le **trousseau macOS** (application Trousseaux d'accès, service « DocAnalyser ») ; documents, historique, connexions et `.env` facultatif sont dans `~/Library/Application Support/DocAnalyser`.

### Sous Linux / macOS, depuis les sources
```bash
./start.sh
```

### Sous Windows, depuis les sources
Double-cliquez simplement sur **`start.bat`** (ou lancez `start.bat` dans un terminal).

Le script vérifie automatiquement l'installation, installe les dépendances manquantes si nécessaire, compile l'interface si elle est absente ou plus ancienne que ses sources, puis lance l'application sur **http://127.0.0.1:8020** et ouvre votre navigateur. Le backend sert lui-même l'interface compilée (`frontend/dist`) : un seul processus, une seule fenêtre, une seule adresse.

Pour arrêter, fermez la fenêtre (ou Ctrl+C), ou exécutez **`stop.bat`**.

Prérequis Windows : **Python 3.10+** (cochez « Add python.exe to PATH » à l'installation ; le lanceur `py` est utilisé en priorité) et **Node.js LTS**, nécessaire seulement pour compiler l'interface (premier lancement, puis après une mise à jour de ses sources). Au premier lancement, `start.bat` crée `backend\.venv`, installe les dépendances et copie `backend\.env.example` en `backend\.env`. La fenêtre reste ouverte en cas d'erreur pour que vous puissiez lire le message. Si le port 8020 est déjà pris par un ancien lancement, exécutez `stop.bat` puis relancez `start.bat`.

**Réseau d'entreprise** : l'application n'utilise que des bibliothèques Python courantes (FastAPI, httpx, pdfminer.six, python-docx…). Les appels aux modèles passent par un petit client interne compatible OpenAI, sans dépendance spécialisée souvent bloquée par les proxys. Si `pip install` échoue quand même avec une erreur 403 ou de certificat, c'est le dépôt de paquets de l'entreprise qui refuse le téléchargement : demandez à votre service informatique l'adresse du miroir PyPI interne, puis configurez-le avec `pip config set global.index-url <adresse>`.

### Première installation

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
```

```bash
cd frontend
npm install
npm run build      # interface compilée, servie par le backend
```

### Lancement par le portail

L'application respecte le contrat commun aux applications de la suite :

| | |
|---|---|
| Port par défaut | **8020** |
| Options | `--port N` (port imposé : échec explicite, code 2, s'il est pris par une autre application), `--no-browser`, `--version` |
| État | `GET /health` → `{"status": "ok", "app": "docanalyser", "name": "DocAnalyser", "version": "…"}` |

Exemple : `DocAnalyser.exe --port 8020 --no-browser`, ou depuis les sources `backend/.venv/bin/python backend/launcher.py --port 8020 --no-browser`. La version vient du fichier `VERSION` (voir « Versions »).

### Développement de l'interface

```bash
backend/.venv/bin/python backend/launcher.py --no-browser --reload   # API sur http://127.0.0.1:8020
cd frontend && npm run dev                                          # interface sur http://localhost:5173, rechargée à chaque modification
```

Vite relaie `/api` vers le backend (voir `frontend/vite.config.ts`).

## 2. Connexions aux modèles : écran Réglages

Les modèles se configurent dans l'application, onglet **Réglages**, avec la même logique que SpecGen et Audit ergonomique, et **plusieurs connexions** possibles, chacune avec **plusieurs modèles**.

| Champ | Rôle |
|---|---|
| Nom | Affiché à côté de chaque modèle au moment de lancer une analyse. |
| URL du service | Adresse du service **compatible OpenAI** : passerelle interne, Mistral, vLLM, Ollama, LM Studio, Azure… |
| Clé API | **Chiffrée avec le compte Windows** (DPAPI) ou rangée dans le **trousseau macOS**, jamais réaffichée en clair. Facultative pour un serveur sans clé (Ollama, LM Studio). |
| Certificat de l'entreprise *(facultatif)* | `.crt` (PEM ou DER) de l'autorité qui a signé le certificat HTTPS du serveur, copié dans l'application ; expiration affichée. Les autorités internes sans extension « key usage » sont acceptées (chaîne et nom du serveur vérifiés). |
| Modèles | Autant que voulu. Le profil (approfondi, équilibré, rapide) est déduit du nom. |
| Options avancées | Fenêtre de contexte (tokens). |

**Tester la connexion** vérifie les valeurs saisies avant d'enregistrer et indique la cause d'un échec : serveur injoignable, délai dépassé, certificat non reconnu, clé refusée, adresse ou modèle introuvable. Si le serveur liste ses modèles, le test signale ceux qui n'y sont pas et **propose ceux qui y sont, à ajouter d'un clic**.

Les connexions sont enregistrées dans `%APPDATA%\DocAnalyser` sous Windows, `~/Library/Application Support/DocAnalyser` sur Mac (un ancien dossier `~/.config/docanalyser` reste utilisé s'il existe), `~/.config/docanalyser` sous Linux ; `DOCANALYSER_CONFIG` pour un autre dossier.

### Déploiement sur plusieurs postes : fichier `backend/.env`

Les fournisseurs déclarés dans `backend/.env` (modèle : `backend/.env.example`) restent valables : ils **s'ajoutent** aux connexions de l'écran, qui les affiche en lecture seule (étiquette « Fichier .env »).

**Fournisseurs compatibles OpenAI** (vLLM, Ollama, Azure OpenAI, passerelle interne…), deux au plus : `CUSTOM_LLM_*` et `CUSTOM_LLM_2_*`.

```ini
CUSTOM_LLM_PROVIDER_NAME="Passerelle interne"
CUSTOM_LLM_API_KEY="..."            # facultative
CUSTOM_LLM_API_BASE="https://votre-endpoint/v1"
CUSTOM_LLM_CA_BUNDLE=""             # certificat d'entreprise (PEM), si nécessaire
CUSTOM_LLM_AVAILABLE_MODELS="mistral-large-latest,qwen2.5-32b"
CUSTOM_LLM_CONTEXT_TOKENS=128000
```

Un modèle n'est sélectionnable que si l'`API_BASE` de son fournisseur est renseignée.

**Clés de test** : renseignez `GEMINI_API_KEY` et/ou `ANTHROPIC_API_KEY`. Le fournisseur apparaît alors avec les modèles de `GEMINI_TEST_MODELS` / `ANTHROPIC_TEST_MODELS` ; sans clé, il reste masqué.

En cas de quota dépassé ou de surcharge, l'analyse bascule automatiquement sur un autre modèle du même fournisseur.

**Gros documents et offres limitées** : certaines offres (par exemple une clé Gemini gratuite) limitent le volume traité par minute, bien en dessous de la fenêtre théorique du modèle. Si un gros document envoyé d'un bloc est refusé, l'application bascule automatiquement sur l'analyse par lots. Pour l'éviter d'emblée, fixez `MAX_REQUEST_TOKENS` (par exemple `120000`) et réduisez `MAX_CONCURRENT_LLM_REQUESTS` à 1 ou 2.

**Analyser une partie d'un document** : sous un PDF ou un PowerPoint importé, le champ « Pages à analyser » (ou « Slides à analyser ») accepte par exemple `12-45, 80` ou `100-` (jusqu'à la fin). Seules ces pages sont analysées, et les sources citées gardent leur numéro de page d'origine. Pour les autres formats, copiez les parties utiles dans un nouveau fichier.

**Fidélité des synthèses (Mistral et autres modèles d'une passerelle)** : un modèle comme Mistral Small ou Medium annonce 128 000 tokens de fenêtre, mais devient moins fidèle sur un très long texte lu d'un bloc (détails mélangés ou inventés). Pour un modèle d'une passerelle compatible OpenAI, une requête ne dépasse donc pas 48 000 tokens (`GATEWAY_MAX_REQUEST_TOKENS`, `0` pour aller jusqu'à la fenêtre du modèle) : un document plus long est analysé par lots, chaque thème rédigé depuis ses passages d'origine. Après la rédaction, chaque chiffre, date ou nom propre de la synthèse introuvable dans les documents, ou absent du passage que cite le point, est signalé « À vérifier ». L'option « Relecture de fidélité » fait en plus relire chaque point par le modèle face à son passage d'origine (analyse environ un tiers plus longue).

**Gros documents sur un modèle local (Ollama, LM Studio)** : un modèle installé sur le poste est bien plus lent qu'un service en ligne, et Ollama n'ouvre souvent qu'une petite fenêtre de contexte (quelques milliers de tokens) quelle que soit la fenêtre théorique du modèle, en coupant sans prévenir ce qui dépasse. Pour un modèle local (adresse `localhost` ou port `11434`), DocAnalyser envoie donc une requête à la fois (`LOCAL_CONCURRENT_LLM_REQUESTS`), des lots d'au plus 32 000 tokens (`LOCAL_MAX_REQUEST_TOKENS`), reçoit les réponses au fil de l'eau (un modèle qui écrit n'est jamais coupé ; un modèle qui n'envoie plus rien pendant 10 minutes est arrêté : `LOCAL_STREAM_TIMEOUT_SECONDS` ; une réponse qui répète le même passage en boucle est interrompue et le lot redécoupé ; une réponse est plafonnée à 16 000 tokens, au-delà demandée en plusieurs parties : `LOCAL_MAX_OUTPUT_TOKENS`), désactive la réflexion préalable des modèles qui « pensent » avant de répondre comme Qwen (`DISABLE_THINKING`), et lit avant de commencer la fenêtre réellement ouverte par Ollama : plus petite, les lots s'y adaptent ; trop petite, l'analyse s'arrête tout de suite en indiquant le réglage à changer (« Context length » dans Ollama, ou `OLLAMA_CONTEXT_LENGTH`, par exemple `32768`). Les lots déjà extraits sont gardés 7 jours : si une analyse s'arrête en cours, le bouton « Reprendre l'analyse » la relance là où elle s'était arrêtée, et relancer les mêmes documents dans un autre mode ne refait pas l'extraction (même modèle et même langue). Pendant l'analyse, le temps restant est estimé à partir des premiers lots, et l'écran indique ce que fait le modèle (il lit la demande, ou il écrit et combien de caractères sont reçus).

**Images (pages scannées, schémas, photos)** : à l'import, DocAnalyser met de côté les pages scannées des PDF, les images insérées dans les PDF, Word et PowerPoint, et les fichiers image (PNG, JPG, WEBP). Elles ne sont lues que si vous choisissez, au lancement, un modèle qui voit les images (« Lire les images avec » : par exemple Qwen 2.5 VL ou Gemma 3 avec Ollama, GPT-4o, Gemini, Claude). Chaque image est alors transcrite ou décrite, et analysée avec le texte à son repère d'origine (« Page 12 »). Sans ce choix, seul le texte est analysé, comme avant.

**Corriger la synthèse avant export** : l'onglet « Texte exporté » d'une synthèse permet de modifier son texte (format Markdown) ; les exports Markdown, Word et PDF reprennent ce texte. La synthèse affichée à l'écran ne change pas, ni la présentation PowerPoint, tirée de la synthèse affichée (elle se modifie directement dans PowerPoint).

**Taille des fichiers** : un fichier importé est limité à 50 Mo ; `MAX_UPLOAD_MB` relève ou abaisse cette limite. Les anciens formats Office (`.doc`, `.xls`, `.ppt`) ne sont pas lus : enregistrez-les d'abord en `.docx`, `.xlsx` ou `.pptx`.

**Formats lus** :

| Format | Ce qui est lu |
|---|---|
| PDF | Texte de chaque page dans l'ordre de lecture. Les en-têtes et pieds de page répétés sur la plupart des pages (titre courant, « Page 3 / 12 ») sont retirés et signalés à l'import ; les tableaux sont rendus ligne par ligne (« \| France \| 120 \| »). Les pages scannées, sans texte, sont signalées mais pas lues : océrisez-les d'abord. |
| Word (.docx) | Paragraphes, titres et listes, tableaux à leur place (cellule fusionnée lue une fois), zones de texte, notes de bas de page et de fin (placées après le paragraphe qui les appelle), révisions acceptées, en-têtes et pieds de page. |
| PowerPoint (.pptx) | Texte des formes de haut en bas, tableaux, notes de l'orateur. |
| Excel (.xlsx), CSV | Toutes les feuilles ; la vraie ligne d'en-tête est cherchée sous les titres éventuels et rappelée en tête de chaque bloc ; colonnes vides retirées. Un bloc « Statistiques », calculé par DocAnalyser, donne la somme, la moyenne, le min et le max des colonnes chiffrées et la répartition des colonnes à quelques valeurs (statut, oui/non), pour que le modèle cite des chiffres exacts au lieu de les estimer. |
| Texte, Markdown, VTT/SRT | Lignes numérotées ; horodatages pour les sous-titres. |
| Page web (.html, .htm) | Texte visible, titres, listes et tableaux, sans scripts, styles, menus de navigation ni éléments masqués. |
| Projet Mapline (.mapline, .missionmap) | Cartes de parcours (phases, étapes, personas, activités et alternatives, étiquettes, commentaires, storyboard, lignes de texte, liens), flux, fiches persona et plans du site. Les images ne sont pas lues. |

Tout autre format (images, archives, .json…) est refusé à l'import avec un message, au lieu d'être lu comme du texte.

Redémarrez l'application après toute modification du `.env` (les changements faits dans l'écran Réglages s'appliquent tout de suite). Ne versionnez jamais `backend/.env` (il est exclu par `.gitignore`).

## Versions

Le numéro de version vit à **un seul endroit** : le fichier `VERSION`, à la racine. L'application (`/health`, `--version`) et l'exe (Propriétés › Détails sous Windows) le lisent là. Les changements sont notés au fil de l'eau dans `CHANGELOG.md`, section « Non publié ».

Numérotation `MAJEUR.MINEUR.CORRECTIF` ([versionnage sémantique](https://semver.org/lang/fr/)) : correction → `patch` (2.0.0 → 2.0.1), nouvelle fonction → `minor` (2.0.1 → 2.1.0), changement qui casse l'existant (historique ou connexions enregistrés illisibles par l'ancienne version) → `major` (2.1.0 → 3.0.0).

Publier une version :

1. Vérifier que `CHANGELOG.md` décrit bien ce qui a changé, sous « Non publié ». Les PR de travail ne changent pas la version : leurs changements s'y accumulent.
2. Une PR « Version X.Y.Z » : `python scripts/bump_version.py minor` (ou `patch`, `major`, ou un numéro) met à jour `VERSION`, la version de l'interface et date la section du journal.
3. La fusionner sur `main` : c'est tout. Le workflow « Release » crée le tag **`vX.Y.Z`** et la release, avec la section du journal en description, puis y joint `DocAnalyser-X.Y.Z.exe`, le zip Windows et les images disque Mac.

Ne pas créer le tag ni la release à la main : un tag posé avant la fusion pointerait sur l'ancienne version. En secours (workflow échoué, release supprimée) : onglet *Actions › Release › Run workflow* publie la version de `main` si elle ne l'est pas déjà.

À chaque push, le même workflow dépose l'exe en artefact `DocAnalyser-windows` (onglet *Actions*). Fabrication à la main, sur un PC Windows : `cd frontend && npm ci && npm run build`, puis à la racine `pip install -r backend/requirements.txt pyinstaller` et `pyinstaller --noconfirm DocAnalyser.spec` (résultat dans `dist\`). Sur un Mac, les mêmes commandes donnent `dist/DocAnalyser.app` ; l'icône Mac est `icone/docanalyser.icns`.

## 3. Fidélité aux documents

La synthèse doit pouvoir remplacer la lecture des documents. L'application applique pour cela plusieurs garde-fous :

- **Lecture** : aucun texte n'est inventé. Les pages scannées ou les slides sans texte sont signalées, pas décrites. L'ordre d'origine est conservé (tableaux Word, formes PowerPoint). Les CSV/TXT en Windows-1252 sont décodés correctement.
- **Sources** : chaque ligne porte un repère (`L12`, `§4`, `Page 3`, `Slide 2`, `00:01:10`) que le modèle cite pour chaque point.
- **Consignes** : rien en dehors du corpus (chiffres, fréquences, recommandations), tous les documents et tous les thèmes traités, même en fin de document. Le niveau ne règle que la profondeur de rédaction.
- **Vérification en un clic** : chaque source et chaque verbatim ouvre le passage d'origine surligné, avec son contexte ; un repère introuvable est signalé et le passage le plus proche est proposé.
- **Verbatims vérifiés** dans le texte réel : exact, légèrement reformulé, ou introuvable (signalé « à vérifier » à l'écran et dans l'export).
- **Signaux** : document dont rien n'a été retenu, parties non lues, estimations du modèle (ressenti, gravité).
- **Pas de troncature** : une réponse coupée faute de place est reprise automatiquement là où le modèle s'est arrêté.
- **Corpus volumineux** (plus grand que la fenêtre du modèle, fréquent avec Mistral Medium ou Small) : analyse automatique par lots. Chaque lot donne des éléments sourcés (faits, chiffres, décisions, verbatims…) recopiés avec leur repère. Ils sont ensuite classés en thèmes ; un élément non classé va dans « Autres points », il n'est jamais perdu. Enfin, chaque thème est rédigé à partir de ses éléments et des passages d'origine. Réglez `CUSTOM_LLM_CONTEXT_TOKENS` sur la fenêtre réelle du modèle.

### Questions sur les documents

L'onglet **Questions** de l'écran de résultat interroge les documents de l'analyse, avec le modèle de l'analyse :

- **Corpus entier s'il tient** dans `QA_CONTEXT_TOKENS` (24 000 tokens par défaut, dans la limite de la fenêtre du modèle) : rien ne peut manquer à la réponse.
- **Sinon, recherche par mots-clés** (BM25, sans dépendance ni modèle d'embeddings) sur des passages d'une dizaine de lignes qui gardent leurs repères. Le modèle propose d'abord des synonymes de la question, pour retrouver les passages formulés autrement. Les meilleurs passages remplissent le budget.
- **Réponses fidèles** : uniquement à partir des extraits, « Les documents ne permettent pas de répondre à cette question. » sinon, chaque affirmation suivie de sa source `[[document | repère]]`. Les sources s'ouvrent comme celles de la synthèse ; un repère introuvable est signalé.
- **Questions de suivi** : les trois derniers échanges sont rappelés au modèle. Les questions sont enregistrées avec l'analyse dans l'historique.
- **Plusieurs documents** : la moitié du budget est d'abord partagée entre les documents (les meilleurs passages de chacun), le reste va aux meilleurs passages tous documents confondus. Une question qui compare ou croise les documents voit ainsi chaque côté.

### Analyse personnalisée

Pour un besoin hors des modes prévus (« repérer les risques juridiques », « lister les engagements chiffrés et leurs
échéances », « préparer les questions à poser au fournisseur ») :

- **Consigne préparée par le modèle** : le besoin, écrit en une phrase, est reformulé par le modèle choisi en
  consigne précise, avec un nom, un plan de sortie (3 à 8 parties) et, si la demande en appelle une, une rubrique
  finale (« Points à vérifier »). Tout se modifie avant de lancer : consigne, parties (ajout, retrait, ordre), ton
  (neutre, formel, pédagogique, direct), rubrique finale. On peut aussi écrire la consigne soi-même.
- **Même pipeline que les autres modes** : envoi en un bloc ou analyse par lots pour les gros documents, réflexion
  des modèles locaux coupée, réponse vide redemandée puis découpée. Par lots, les parties du plan remplacent le choix
  des thèmes, et les éléments qui ne servent pas la consigne sont écartés (leur nombre est indiqué).
- **Modèles d'analyse** : une consigne réussie s'enregistre (consigne, plan, ton, rubrique finale et niveau de
  détail) et se recharge depuis « Partir d'un modèle enregistré ». Aucun modèle n'est fourni d'office. Chaque
  modèle peut avoir une catégorie (les modèles s'affichent en liste compacte rangée par catégorie, avec des filtres par
  catégorie et une recherche au-delà de six modèles),
  une description et un auteur. Un fichier par modèle, `modeles_analyse/<id>.docanalyse.json` dans le dossier de
  données ; l'ancien fichier unique `modeles_analyse.json` est repris tout seul.
- **Partager des modèles** : « Exporter » donne le fichier `.docanalyse.json` d'un modèle, « Tout exporter » les
  réunit en un seul fichier ; « Importer un modèle » les ajoute sur un autre poste. Chaque mise à jour d'un modèle
  augmente sa `version` : à l'import, un modèle déjà présent n'est remplacé que par une version plus récente, et un
  modèle différent du même nom est importé sous « Nom (2) ». Le champ `format` du fichier ne change que si une
  ancienne version de l'app ne peut plus le lire : elle refuse alors l'import au lieu de mal le lire.

### Comparaison de documents

Pour des versions successives d'un même document, ou plusieurs sources sur un même sujet (au moins deux documents) :
les thèmes sont les points de comparaison, chaque point dit ce qu'affirme chaque document, et la rubrique **Écarts
entre documents** liste les contradictions, les modifications d'une version à l'autre et les points passés sous
silence par un document, avec ce que dit chacun et son repère. L'ordre d'import sert de chronologie pour des
versions. Sur les gros documents, les écarts sont relevés à partir des thèmes rédigés.

### Approfondir un thème

Sur une synthèse par thèmes terminée (y compris depuis l'Historique), **Approfondir ce thème** réécrit un seul
thème en version « Très détaillé », sans relancer l'analyse :

- **Passages du thème** : le corpus entier s'il tient dans la fenêtre du modèle ; sinon, les passages cités par
  les points du thème, puis ceux que la recherche BM25 (celle des Questions) retrouve à partir de son intitulé,
  de son résumé et de ses points.
- **Rien de perdu** : un point de l'ancienne version dont un chiffre ou un nom propre a disparu est repris tel quel ;
  l'intitulé, le verbatim et la nuance sont gardés si le modèle n'en donne pas d'autres.
- **Retour possible** : « Revenir à la version précédente ». Un seul thème à la fois ; le reste de la synthèse ne
  change pas. L'export suit, sauf si le texte exporté a été modifié à la main (il n'est jamais écrasé).

## 4. Tests de fidélité

À lancer après toute modification des consignes, du code d'analyse ou du modèle utilisé, pour vérifier que rien n'a régressé.

```bash
cd backend
.venv/bin/python -m pip install -r requirements-dev.txt   # une seule fois
.venv/bin/python -m pytest                                # tests rapides, sans modèle (quelques secondes)
RUN_LLM_TESTS=1 .venv/bin/python -m pytest -m llm -v      # fidélité avec un vrai modèle (payant, quelques minutes)
```

Sous Windows, remplacez `.venv/bin/python` par `.venv\Scripts\python`.

Tests de l'interface, depuis `frontend/` :

```bash
npm test                                         # composants (Vitest), API simulée, quelques secondes
npm run build && npx playwright install chromium # une seule fois pour le navigateur
PYTHON=../backend/.venv/bin/python npm run e2e   # bout en bout : vrai backend, faux modèle (frontend/e2e/)
```

La CI GitHub lance les trois : tests backend, tests de l'interface, tests de bout en bout. Pour tester un modèle précis, ajoutez par exemple `TEST_MODEL="CUSTOM_LLM:mistral-medium-latest"` ; sinon, le premier modèle configuré est utilisé.

- **Tests rapides** : lecture de chaque format (pages scannées signalées, en-têtes et tableaux PDF, notes et zones de texte Word, statistiques Excel, formes PowerPoint groupées, CSV Windows-1252, HTML, projets Mapline, formats inconnus refusés), vérification des verbatims, résolution des sources, contrôle de couverture, graphe de flux, aperçu en streaming, historique après redémarrage.
- **Tests avec modèle**, sur les documents de `backend/tests/fixtures/` :
  - aux trois niveaux, aucune information clé perdue, y compris en fin de document ;
  - tous les documents exploités, aucun verbatim inventé, une source par point, des repères existants ;
  - un parcours reconstitué avec ses abandons ;
  - un corpus volumineux analysé par lots sans perte (16 faits uniques).

## 5. API

- `GET /health` : état et version de l'application (contrat du portail)
- `GET /api/v2/models` : modèles déclarés et leur disponibilité
- `POST /api/v2/documents` : import et lecture d'un fichier (PDF, DOCX, PPTX, XLSX, CSV, TXT, MD, VTT/SRT, HTML, MAPLINE)
- `POST /api/v2/analyses` puis `GET /api/v2/analyses/{id}` : analyse en 5 étapes avec aperçu des thèmes en direct (`mode` : global, transcript, notes, flow, compare ou custom ; `custom` : consigne de l'analyse personnalisée)
- `POST /api/v2/custom/prepare` : besoin décrit en une phrase → consigne, nom, plan et rubrique finale proposés par le modèle
- `GET|POST /api/v2/templates`, `PUT|DELETE /api/v2/templates/{id}` : modèles d'analyse enregistrés
- `GET /api/v2/templates/{id}/export`, `GET /api/v2/templates/export`, `POST /api/v2/templates/import` : partage des modèles d'analyse (fichiers `.docanalyse.json`)
- `GET /api/v2/analyses` : historique
- `GET/POST /api/v2/folders`, `PUT/DELETE /api/v2/folders/{id}` : dossiers de l'historique ; `PUT /api/v2/analyses/{id}/folder` : ranger une analyse (`folder_id`, `null` = sans dossier)
- `POST /api/v2/analyses/{id}/cancel` : annulation
- `DELETE /api/v2/analyses/{id}` : suppression (avec les documents qui ne servent plus)
- `GET /api/v2/analyses/{id}/source?document=&location=&text=` : passage d'origine d'une source, lignes concernées surlignées
- `GET /api/v2/analyses/{id}/export?format=md|docx|pdf|html|pptx` (la page web du bouton Exporter est produite par l'interface ; ce rendu serveur sert quand le texte exporté a été modifié)
- `POST /api/v2/analyses/{id}/slides` : le modèle condense chaque thème en puces et notes de l'orateur pour l'export PowerPoint (état dans `slides` de l'analyse ; sans cette étape, le .pptx reprend la synthèse telle quelle)
- `POST /api/v2/analyses/{id}/questions` puis `GET /api/v2/analyses/{id}/questions` : question sur les documents, réponse rédigée au fil de l'eau ; `DELETE` pour effacer les questions
- `POST /api/v2/analyses/{id}/themes/{n}/deepen` : approfondit le thème n (à partir de 0), suivi par `deepening` dans `GET /api/v2/analyses/{id}` ; `POST …/themes/{n}/undo` revient à la version précédente ; `DELETE /api/v2/analyses/{id}/deepening` efface un échec

## 6. Historique et données

Documents importés et analyses sont enregistrés dans `backend/data/` (base SQLite `analyses.db` et fichiers d'origine). Ce dossier est exclu de git, car il contient des données confidentielles. L'écran **Historique** permet de rouvrir ou de supprimer une analyse, de la retrouver par une recherche, et de la ranger dans un **dossier** (thème, projet) : une analyse va dans un seul dossier, choisi dans son menu « Dossier » ou dès le lancement (« Ranger dans »). Supprimer un dossier garde ses analyses, qui reviennent « sans dossier ». Le poids de chaque analyse et l'espace total sont affichés. **Archiver** une analyse supprime ses documents d'origine (sauf s'ils servent ailleurs) et garde la synthèse et les exports ; les questions, les sources et l'approfondissement ne sont alors plus possibles. **Nettoyer** archive ou supprime plusieurs analyses d'un coup (plus de 3 mois, 6 mois, un an, échouées, archivées). **Poser une question au dossier** interroge d'un coup toutes les analyses terminées d'un dossier (documents d'origine et synthèses), avec les sources citées. La **Vue d'ensemble** d'un dossier donne ses chiffres et les thèmes de chaque analyse, et sa **synthèse croisée** (à la demande) dégage les thèmes communs, les accords, les divergences et les recommandations réunies. Supprimer une analyse efface aussi ses documents s'ils ne servent à aucune autre. Un document importé mais jamais analysé est effacé au bout de 24 h. Une analyse en cours lors d'un arrêt du backend est marquée comme interrompue au redémarrage.
