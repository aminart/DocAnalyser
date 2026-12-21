# Historique des versions de DocAnalyser

Format : chaque version liste ses changements par type (Ajouté, Modifié, Corrigé). Les numéros suivent
le [versionnage sémantique](https://semver.org/lang/fr/) : voir README, « Versions ».

## [Non publié]

## [2.18.1] — 2026-12-21

### Corrigé

- Analyse personnalisée de plusieurs documents (ou d'un gros document) découpée en lots : elle échouait dès
  le premier lot sur « Erreur inattendue : 'custom' ». La recherche des lots déjà extraits par une ancienne version
  ne s'applique plus qu'aux modes qui existaient alors.

## [2.18.0] — 2026-12-16

### Ajouté

- Tableau de bord d'un dossier (nouvel onglet) : tuiles (analyses, documents, points clés, sources, période), fiabilité
  des synthèses (points sourcés, à vérifier, sans source), « Qui parle de quoi » (thèmes communs × analyses), chiffres
  clés, frise des analyses, synthèse croisée en un coup d'œil et sujets repris par plusieurs analyses. Aucun appel au
  modèle : tout vient des analyses et de la synthèse croisée enregistrée ; une section sans données n'est pas affichée
  et un chiffre « à vérifier » n'y figure jamais.
- Contrôle des faits dans les synthèses : chaque chiffre, date ou nom propre d'un point clé, d'un résumé de thème
  ou de « En bref » qui ne figure nulle part dans les documents est signalé « À vérifier » (à l'écran et dans les
  exports), comme les citations introuvables. Contrôle sans le modèle, donc sans temps d'analyse en plus.
- Contrôle par source : un chiffre ou un nom présent dans les documents, mais pas dans le passage que cite le point,
  est signalé « À vérifier, absent du passage cité » (souvent un fait attribué à la mauvaise personne ou au
  mauvais lieu). Un point qui ne s'appuie que sur une image lue par le modèle de vision le dit aussi.
- Oublis : quand la fin d'un long document n'est jamais citée par la synthèse, l'écran de résultat le signale.
- Option « Relecture de fidélité » au lancement : le modèle relit chaque point face à son passage d'origine,
  corrige ce qui n'y figure pas et retire ce qui n'est pas appuyé (les points retirés restent listés sous le
  thème). L'analyse dure environ un tiers de plus.
- Synthèse croisée d'un dossier : pour les analyses non archivées, le modèle reçoit aussi des extraits des
  documents d'origine (thème par thème) et s'en sert pour vérifier les synthèses ; points d'accord et
  divergences citent leurs sources.
- Synthèse croisée d'un dossier plus précise et adaptée au contenu : 3 à 8 thèmes communs (partagés par au moins
  deux analyses), puis « Ce que chaque analyse apporte en propre » (une ligne par analyse). Les autres rubriques
  n'apparaissent que si les analyses les justifient : points d'accord et divergences (4 au plus), recommandations
  (5 au plus), chiffres clés (6), questions ouvertes (4), évolution dans le temps (vagues successives, 4). Une
  phrase concrète par élément (chiffre, nom, échéance) plutôt qu'une formule générale.
- Synthèse croisée d'un dossier rédigée thème par thème : le modèle choisit d'abord les thèmes communs, puis rédige
  chacun avec les synthèses des analyses concernées et des extraits de leurs documents d'origine. Chaque thème
  commun est une fiche (plus de tableau à faire défiler) : ce qu'en dit chaque analyse, avec ses sources, et les
  analyses qui n'en parlent pas. Les chiffres et noms
  introuvables dans le dossier sont signalés « À vérifier ». Le modèle se choisit avant de lancer ou de refaire
  la synthèse (par défaut, celui de la dernière analyse).
- Questions sur un dossier : les réponses s'appuient sur les documents d'origine ; la synthèse d'une analyse ne
  sert plus que si l'analyse est archivée (il ne reste rien d'autre), et une réponse qui s'y appuie le dit.

### Modifié

- Moins d'hallucinations avec les modèles d'une passerelle (Mistral Small, Mistral Medium…) : une requête ne
  dépasse plus 48 000 tokens (`GATEWAY_MAX_REQUEST_TOKENS`). Ces modèles deviennent moins fidèles sur un très long
  texte lu d'un bloc ; un document plus long est analysé par lots, chaque thème rédigé depuis ses passages d'origine.
- Consignes de longueur : les longueurs des niveaux « Détaillé » et « Très détaillé » sont des maximums ; exemples,
  verbatim et nuance seulement si les documents en contiennent. Le modèle ne « complète » plus pour atteindre la
  longueur demandée.

### Corrigé

- Gros documents : un thème dont les passages d'origine ne tiennent pas dans une requête est rédigé en plusieurs
  parties, au lieu d'écrire ses derniers points sans leur texte d'origine.
- Gros documents : une citation introuvable dans les documents dès l'extraction n'est plus reprise comme
  verbatim, seulement comme propos rapporté.
- Ollama : la fenêtre réellement ouverte est aussi lue pour un Ollama installé sur un serveur, et pour
  l'approfondissement ; les Questions respectent la taille de requête des modèles locaux. Une réponse trop longue
  n'est plus poursuivie au-delà de la fenêtre (le début du document aurait été coupé sans prévenir) : la synthèse
  passe à l'analyse par lots.

## [2.17.0] — 2026-12-14

### Ajouté

- Dossiers dans l'historique, pour ranger les analyses par thème ou par projet. Une colonne à gauche liste
  « Toutes », « Sans dossier » et les dossiers avec leur nombre d'analyses ; « + Nouveau dossier » en crée un.
  Chaque analyse se range dans un dossier depuis son menu « Dossier », ou dès le lancement (« Ranger dans », dans
  les options) ; « Nouvelle analyse » depuis un dossier le propose d'office. Un dossier se renomme ou se supprime
  depuis son en-tête : ses analyses sont gardées et reviennent « sans dossier ». Les analyses existantes sont
  toutes « sans dossier ». `GET/POST /api/v2/folders`, `PUT/DELETE /api/v2/folders/{id}`,
  `PUT /api/v2/analyses/{id}/folder`.
- Recherche dans l'historique (titre, mode, modèle, noms des documents ; sans tenir compte des accents), dans le
  dossier affiché.
- Archiver une analyse pour libérer de la place : ses documents d'origine (fichier, texte extrait, images) sont
  supprimés, sauf s'ils servent à une autre analyse ; la synthèse, le texte exporté et tous les exports restent.
  Ne se défait pas : une analyse archivée ne permet plus les questions, les sources ni l'approfondissement.
  Elle garde son dossier, porte l'étiquette « Archivée » et se retrouve aussi sous « Archivées ».
  `POST /api/v2/analyses/{id}/archive`.
- Place occupée : l'historique affiche l'espace total de DocAnalyser et le poids de chaque analyse.
  `GET /api/v2/storage`.
- « Nettoyer » : cases à cocher et sélections rapides (plus de 3 mois, 6 mois, un an, échouées ou annulées,
  archivées) pour archiver ou supprimer plusieurs analyses d'un coup, avec la place libérée. La base est ensuite
  compactée pour rendre réellement la place au disque (`POST /api/v2/storage/compact`).

- « Poser une question au dossier » : une question posée à toutes les analyses terminées d'un dossier d'un coup.
  La réponse s'appuie sur leurs documents d'origine et sur leurs synthèses (seule trace d'une analyse archivée),
  cite ses sources et ouvre le passage d'origine au clic, comme les questions sur une analyse. Le modèle utilisé
  est celui de l'analyse la plus récente du dossier. `GET/POST/DELETE /api/v2/folders/{id}/questions`,
  `GET /api/v2/folders/{id}/source`.

- Vue d'ensemble d'un dossier (onglets « Vue d'ensemble », « Analyses », « Questions ») : chiffres du dossier
  (analyses, documents, thèmes, points clés, sources citées, période) et thèmes de chaque analyse côte à côte,
  sans appel au modèle. « Faire la synthèse du dossier » croise les synthèses des analyses terminées : résumé,
  thèmes communs avec les analyses qui les portent, points d'accord, divergences et recommandations réunies.
  Enregistrée avec le dossier, signalée « à refaire » quand le dossier change, exportable en Word, PDF, page web
  ou Markdown. `GET /api/v2/folders/{id}/overview`, `POST /api/v2/folders/{id}/synthesis`,
  `GET /api/v2/folders/{id}/synthesis/export`.

### Modifié

- Historique plus compact : une ligne par analyse (titre, date, mode, modèle, documents) au lieu d'une grande
  carte ; l'étiquette d'état n'apparaît que pour une analyse en cours, échouée ou annulée. Cliquer sur la ligne
  ouvre l'analyse.

## [2.16.0] — 2026-12-11

### Ajouté

- Modèles d'analyse partageables : chaque modèle s'exporte en fichier `.docanalyse.json` (ou tous en un seul) et
  s'importe sur un autre poste. Une catégorie, une description et un auteur les rangent : la liste est groupée par
  catégorie, avec une recherche au-delà de huit modèles. Chaque mise à jour augmente la `version` du modèle ; à
  l'import, seule une version plus récente remplace un modèle déjà présent. `GET /api/v2/templates/{id}/export`,
  `GET /api/v2/templates/export`, `POST /api/v2/templates/import`.

### Modifié

- Choix d'un modèle d'analyse plus clair et plus compact : le menu déroulant devient une liste d'une ligne par
  modèle (nom, description, nombre de parties, niveau de détail, auteur), groupée par catégorie, avec des filtres
  par catégorie et une recherche au-delà de six modèles. Le modèle choisi se résume en un bandeau d'une ligne,
  avec « Changer », « Exporter » et « Supprimer ».
- Les modèles d'analyse sont gardés un par fichier (`modeles_analyse/<id>.docanalyse.json`), au format d'échange
  versionné (`format`, `version`). L'ancien `modeles_analyse.json` est repris automatiquement puis renommé en
  `modeles_analyse.json.ancien`.
- `studiodock_ia` n'est plus copié dans l'app : il vient du paquet partagé `studiodock-contrat` (Studio Dock),
  ce qui apporte `transcription()` et `intervenants()`. Workflow « Mises à jour de la suite » : chaque jour, PR
  automatique si Night Navy ou ce contrat ont une nouvelle version (tests passés, sans changement de version).
- Publication automatique : fusionner sur `main` une PR qui change de version (`scripts/bump_version.py`) crée le
  tag, la release (notes tirées du CHANGELOG) et y joint les fichiers de l'app. Les autres PR ne publient rien.
## [2.15.0] — 2026-12-03

### Ajouté

- Mode « Analyse personnalisée », pour les besoins hors des quatre modes prévus : le besoin, décrit en une phrase,
  est reformulé par le modèle choisi en consigne précise, avec un nom, un plan de sortie et, si la demande en
  appelle une, une rubrique finale (« Points à vérifier », « Questions à poser »). Consigne, parties du plan (ajout,
  retrait, ordre), ton et rubrique se modifient avant de lancer ; la consigne peut aussi s'écrire à la main.
  L'analyse suit le même pipeline que les autres modes, gros documents et modèles locaux compris : par lots, les
  parties du plan remplacent le choix des thèmes et les éléments sans rapport avec la consigne sont écartés.
  `POST /api/v2/custom/prepare`, champ `custom` de `POST /api/v2/analyses`.
- Modèles d'analyse : une consigne s'enregistre (consigne, plan, ton, rubrique finale, niveau de détail) et se
  recharge depuis « Partir d'un modèle enregistré », se met à jour ou se supprime. Aucun modèle n'est fourni
  d'office. `GET|POST /api/v2/templates`, `PUT|DELETE /api/v2/templates/{id}`.
- Mode « Comparaison de documents » (au moins deux documents) : thèmes par point de comparaison, ce que dit chaque
  document, et rubrique « Écarts entre documents » (contradictions, modifications d'une version à l'autre, absences),
  avec ce qu'affirme chaque document et son repère vérifiable. L'ordre d'import sert de chronologie pour des
  versions. Écarts repris dans les exports Markdown, Word, PDF, page web et PowerPoint.

### Modifié

- Questions sur plusieurs documents : la recherche partage d'abord le budget entre les documents, pour qu'une
  question qui compare ou croise les sources voie chacune d'elles, et non seulement celle qui emploie le plus les
  mots de la question.

## [2.14.0] — 2026-11-30

### Ajouté

- Export « PowerPoint (.pptx) » dans le menu Exporter : une présentation 16:9 entièrement modifiable (PowerPoint,
  Keynote, Google Slides), faite de vraies diapos « Titre et contenu » : titre de l'étude, sommaire, « En bref », une
  diapo par thème (puces, verbatim d'origine dans un encadré, nuance), pistes d'action, documents analysés. Mêmes
  couleurs de thèmes que l'application. Mode Parcours : une diapo par étape (frictions, opportunités, points de
  contact) et une par friction prioritaire.
- Condensation par le modèle : avant le premier téléchargement, le modèle de l'analyse résume chaque thème (et
  « En bref ») en 3 à 5 puces « format diapo » et rédige les notes de l'orateur ; la progression s'affiche sous le
  bouton Exporter, puis la présentation se télécharge d'elle-même. Elle est gardée avec l'analyse (refaite si un
  thème est approfondi). Garde-fou de fidélité : une puce qui apporte un chiffre ou un nom absent du thème est
  retirée ; s'il reste moins de deux puces, les idées du thème sont reprises telles quelles. Les notes de l'orateur
  rappellent aussi le verbatim, la nuance et les sources du thème. « Télécharger sans condensation » reste possible
  à tout moment, et si le modèle échoue. `POST /api/v2/analyses/{id}/slides`, `GET …/export?format=pptx`.

## [2.13.0] — 2026-11-29

### Modifié

- Export « Page web (.html) » identique à la synthèse affichée à la fin de l'analyse : même bandeau, sommaire
  (avec liens vers chaque thème), sources, carte « En bref », carte des thèmes, sections et pistes d'action ; pour
  le mode Parcours, carte du parcours et schéma du flux déjà dessiné. La page est produite par les mêmes composants
  que l'écran, avec la feuille de style de l'application intégrée : un seul fichier, lisible sans l'application,
  clair ou sombre selon le système. Les commandes (Approfondir, Exporter, onglets…) n'y figurent pas, les repères de
  source restent affichés. « Avec l'annexe détaillée » décoché : le « Détail » des éléments extraits est retiré.
  Si le texte exporté a été modifié à la main, la page web reprend ce texte, comme Word et PDF (rendu précédent).

## [2.12.0] — 2026-11-29

### Ajouté

- Modèles qui voient les images détectés dans Ollama (`POST /api/show`, capacité « vision ») : dès qu'une image
  est déposée (photo de notes, post-it, page scannée), le premier est choisi d'office dans « Lire les images avec »
  et marqué « voit les images ». Les modèles qu'Ollama dit sans vision ne sont plus proposés ; un service en ligne
  reste au choix. Un choix « Ne pas lire les images » est gardé. Sans modèle de vision trouvé, l'écran indique
  `ollama pull qwen2.5vl:7b` ou `gemma3`. Champ `vision` (true, false ou null) dans `GET /api/v2/models`.

### Modifié

- La consigne de lecture des images couvre l'écriture manuscrite et les post-it (une ligne par note, mot illisible
  noté [illisible]).

### Corrigé

- Photo prise au téléphone : redressée selon son orientation avant la lecture, au lieu d'arriver couchée au modèle.

## [2.11.1] — 2026-11-28

### Sécurité

- Plus de CORS : aucune autre page, même une autre app sur localhost, ne peut lire les documents, les analyses ou
  les connexions (l'interface passe par le serveur lui-même, et Vite par son proxy en développement).
- Requêtes qui modifient (import, analyse, connexions…) acceptées seulement depuis l'interface de DocAnalyser, ou
  sans navigateur (Snappy Transcript qui dépose une transcription, Studio Dock).
- Nom d'hôte limité à 127.0.0.1 / localhost (« DNS rebinding ») ; en-têtes anti-intégration.

## [2.11.0] — 2026-11-26

### Ajouté

- Recevoir un document d'une autre app de la suite : Snappy Transcript (« Exporter › Envoyer à DocAnalyser ») dépose
  sa transcription et ouvre `#/importer/<id>?mode=transcript` ; le document arrive dans la liste, « Synthèse de
  transcription » est choisie, il ne reste qu'à lancer. Nouvelle route `GET /api/v2/documents/{id}`.

## [2.10.1] — 2026-11-24

### Corrigé

- Synthèse globale sur un gros document : l'« Identification des grands thèmes » ne s'arrête plus avec « Réponse
  vide du modèle » (Qwen 3.5/3.6 via Ollama, plusieurs centaines de sujets repérés). Le modèle passait toute sa
  réponse à réfléchir sans rien écrire : la réflexion préalable est maintenant vraiment désactivée pour un modèle
  sur ce poste (`reasoning_effort: "none"`, le seul réglage qu'Ollama respecte par son adresse compatible OpenAI ;
  un serveur qui le refuse reçoit la requête sans lui), et les thèmes sont choisis par parties de 80 sujets au plus,
  puis réunis en une liste finale. Une partie sans réponse est redemandée en deux moitiés ; si la réunion échoue,
  les thèmes des parties sont gardés.
- Une réponse vide n'arrête plus l'analyse d'emblée : elle est redemandée, puis la demande est découpée, comme une
  réponse illisible. Une réflexion qui tourne en boucle est interrompue, et le message d'erreur dit quand le modèle
  a réfléchi sans répondre.

### Modifié

- Écran de progression : « Le modèle réfléchit avant d'écrire » s'affiche, avec la longueur de sa réflexion, au lieu
  de « Le modèle lit la demande » quand un modèle réfléchit sans encore répondre.

## [2.10.0] — 2026-11-23

### Ajouté

- Version Mac : `DocAnalyser.app`, livrée en image disque pour les Mac à puce Apple (`-mac-apple.dmg`) et les Mac
  Intel (`-mac-intel.dmg`), jointe automatiquement à chaque release (workflow « Build macOS app », qui vérifie
  aussi que l'app démarre). Un double-clic ouvre une fenêtre du Terminal, l'équivalent de la fenêtre noire de
  Windows : la fermer arrête l'application. Icône Mac `icone/docanalyser.icns`. L'app n'est pas signée par un
  développeur Apple : au premier lancement, l'autoriser dans Réglages Système › Confidentialité et sécurité
  (voir README).
- Sur Mac, les clés API sont rangées dans le trousseau macOS (au lieu d'être seulement encodées), et retirées du
  trousseau quand une clé est remplacée ou une connexion supprimée. Données et connexions dans
  `~/Library/Application Support/DocAnalyser` (un ancien `~/.config/docanalyser` reste utilisé s'il existe).

### Modifié

- Écran Réglages : la protection des clés indiquée est celle du poste (compte Windows ou trousseau macOS).

### Corrigé

- Mode Flux et parcours sur un très gros document (plusieurs centaines de pages) : l'analyse ne s'arrête plus
  pendant la « fusion des doublons » avec « Le parcours décrit est trop volumineux pour ce modèle ». Quand les
  éléments extraits ne tiennent pas dans une seule requête, le parcours est désormais reconstitué étape par étape,
  comme la Synthèse globale thème par thème : plan des étapes sur une liste condensée (par parties si besoin),
  rangement de chaque élément dans son étape, rédaction de chaque étape depuis ses éléments et leurs passages
  d'origine, puis titre, « En bref » et graphe. Aucune requête ne grossit avec le document, quelle que soit la
  fenêtre du modèle. Les passes de fusion des doublons, lentes sur un modèle local, sont supprimées. Rien n'est
  perdu : un élément rangé dans aucune étape ou que le modèle n'a pas pu rédiger est repris tel quel en fin de
  parcours. Chaque appel reste gardé sur le disque pour « Reprendre l'analyse ». Les documents de taille moyenne
  sont analysés comme avant.

## [2.9.1] — 2026-11-22

### Modifié

- L'export PDF reprend la mise en page de l'export « Page web » : mêmes couleurs, grand titre, ligne
  mode · niveau en gris, filet au-dessus de chaque partie, puces avec l'idée en gras, explication et sources
  (petites, en italique gris) en retrait, citations sur fond doux avec un trait bleu, texte aligné à gauche,
  annexe sur une nouvelle page et numéro de page en bas. Gras et italique sont rendus, alors qu'ils étaient
  retirés jusqu'ici. Seul le schéma du parcours reste propre à la page web.
- Polices DejaVu Sans italique et gras italique ajoutées à l'application pour le PDF.
- Mode Parcours : une friction n'apparaît que si un document la signale (difficulté, blocage, erreur, abandon
  ou plainte rapportés, rubrique de dépannage). Un guide utilisateur, un mode opératoire ou une procédure sans
  retours d'utilisateurs donne seulement le parcours. Aucun ressenti n'est inventé : le ressenti vaut « aucun »
  au lieu de « neutre ». À l'écran, les lignes Ressenti, Frictions et Opportunités vides sont masquées, et une
  mention indique que seul le parcours est restitué (aussi dans les exports).

## [2.9.0] — 2026-11-21

### Modifié

- Gros documents (analyse par lots), mode Synthèse globale, transcription ou notes : la synthèse est désormais
  courte. Son nombre de points clés est borné selon le niveau : environ 60 points en Synthétique (≈ 5 pages Word),
  50 en Détaillé (≈ 8 à 10 pages) et 40 en Très détaillé (≈ 12 à 15 pages). Ce budget est réparti entre les
  thèmes selon leur poids, avec 3 à 8 points par thème. Avant, chaque élément extrait devenait un point clé :
  un document de 550 pages donnait plus de 100 pages. Un corpus qui tient déjà dans le budget, et tout document
  analysé en une seule fois, sont rédigés comme avant.
- Le détail complet n'est pas perdu : tous les éléments extraits restent rangés par thème, avec leur source. À
  l'écran, on les trouve dans « Détail » sous chaque thème ; à l'export, dans une annexe facultative.
  « Approfondir ce thème » garde l'annexe.
- Option « Synthèse complète pour les gros documents » (Lancement) pour retrouver l'ancien comportement.
- Thème rédigé en plusieurs parties : ses résumés partiels sont réunis en un seul résumé court au lieu d'être
  mis bout à bout. C'est ce qui faisait commencer les thèmes par un long pavé.
- Mise en page plus aérée. Dans le Markdown, chaque point a son idée en gras, son explication en dessous et ses
  sources à part ; un long résumé est coupé en paragraphes. Dans le Word, le gras, l'italique et les citations
  sont gardés ; l'explication et les sources (petites, en gris) sont en retrait sous la puce, les blocs mieux
  espacés, et l'annexe commence sur une nouvelle page. Le PDF suit les mêmes retraits.
- La remarque sur les éléments repris tels qu'extraits s'affiche à part du résumé du thème.

### Ajouté

- Export « Page web (.html) » pour tous les modes. C'est un fichier unique, lisible hors de l'application,
  imprimable et en thème sombre si le système l'est. L'annexe y est repliée, et le schéma du parcours est
  dessiné quand le navigateur a accès à Internet.
- Menu Exporter : case « Avec l'annexe détaillée » quand la synthèse en a une (non cochée par défaut).

## [2.8.2] — 2026-11-21

### Modifié

- Design system Night Navy 1.2.1 (au lieu de 1.1.0) : les cases à cocher et boutons radio, s'il y en a, prendront
  le style commun aux apps de la suite. Rien ne change à l'écran aujourd'hui.

## [2.8.1] — 2026-11-20

### Corrigé

- Modèle local (Ollama) qui se met à répéter le même passage en boucle : la réponse est interrompue, redemandée
  une fois, puis le lot est coupé en deux. Avant, l'analyse restait bloquée sans fin sur ce lot, car un modèle
  qui écrit encore n'était jamais arrêté.
- Longueur de réponse plafonnée pour un modèle local (`LOCAL_MAX_OUTPUT_TOKENS`, 16 000 tokens par défaut) si
  la connexion n'en fixe pas : une réponse plus longue est demandée en plusieurs parties.
- Mode Parcours, « fusion des doublons » : le modèle y recopie chaque paquet d'éléments presque en entier, ce qui
  est très long sur un modèle local. La progression s'affiche paquet par paquet, la durée restante est
  recalculée, les paquets fusionnés sont gardés pour « Reprendre l'analyse », et un paquet qui échoue (réponse en
  boucle, délai dépassé) est gardé tel quel au lieu d'arrêter l'analyse.
- « Identification des grands thèmes » (analyse par lots) : un paquet de classement dont la réponse numérote
  des éléments inexistants sans s'arrêter est interrompu ; un paquet en échec n'arrête plus l'analyse (ses
  éléments sont redemandés, sinon rangés dans « Autres points ») ; progression paquet par paquet et durée
  restante recalculée ; choix des thèmes et paquets classés gardés pour « Reprendre l'analyse ».
- Toutes les phases revues : rédaction d'un thème en délai dépassé redécoupée au lieu d'arrêter l'analyse ;
  titre et « En bref » en échec n'arrêtent plus l'analyse ; thèmes supplémentaires en échec rangés dans
  « Autres points » ; parties rédigées, titre, plan et rédaction du parcours gardés pour la reprise ;
  transcription d'image en boucle interrompue (longueur plafonnée aussi pour le modèle de vision).
- Temps restant : une fois l'estimation dépassée, l'écran indique « plus long que prévu » au lieu de
  « presque terminé ».

### Ajouté

- Les lots déjà extraits resservent quand on relance l'analyse des mêmes documents dans un autre mode (Parcours
  après Synthèse globale, Transcription après Notes…) : l'extraction est désormais commune à tous les modes, qui
  n'interviennent qu'au classement et à la rédaction. Les lots extraits avant cette version sont relus dans le
  même mode. Changer de modèle, de langue ou de pages à analyser refait l'extraction.
- Pendant l'analyse, sous l'étape en cours : ce que fait le modèle (« lit la demande depuis 4 min », « écrit :
  12 300 caractères reçus en 2 min »), pour distinguer un lot long d'un lot bloqué.

## [2.8.0] — 2026-11-19

### Ajouté

- « Approfondir ce thème », sur chaque thème d'une synthèse terminée, y compris depuis l'Historique : le thème
  est réécrit en version très détaillée à partir des passages des documents qui le concernent (corpus entier
  s'il tient dans la fenêtre du modèle, sinon passages cités puis passages retrouvés par la recherche des
  Questions). Le reste de la synthèse ne change pas, l'export suit.
- Garde-fous : un point de l'ancienne version dont un chiffre ou un nom propre a disparu est repris tel quel ;
  « Revenir à la version précédente » ; un texte exporté modifié à la main n'est jamais écrasé.

## [2.7.0] — 2026-11-18

### Ajouté

- Suivi d'une longue analyse sans garder la page sous les yeux : l'onglet du navigateur affiche la progression
  (« 42 % · Analyse en cours »), puis « Synthèse prête » ou « Analyse échouée ». « Me prévenir à la fin »
  propose une notification du système, affichée seulement si DocAnalyser n'est pas au premier plan.
- Sous « Pages à analyser » : nombre de pages retenues, ou ce qui n'est pas compris (« La page 400 n'existe
  pas »). Le lancement attend une sélection lisible au lieu d'échouer après coup.
- Après un échec dû à la connexion (clé refusée, modèle absent, adresse manquante ou serveur injoignable),
  un bouton « Ouvrir les Réglages ».

### Modifié

- Le menu du haut reste affiché pendant l'analyse : on peut aller dans l'Historique ou préparer une autre
  analyse, celle en cours continue.
- Durée estimée avant le lancement adaptée aux modèles installés sur ce poste (Ollama…), bien plus lents.
- « Annuler l'analyse » demande confirmation.
- Texte exporté : les modifications non enregistrées sont gardées en changeant d'onglet, et fermer la page
  demande confirmation.
- Messages d'erreur de connexion : ils renvoient aux Réglages plutôt qu'à backend/.env.

## [2.6.0] — 2026-11-18

### Ajouté

- Lecture des images par un modèle qui voit les images (facultatif) : pages scannées des PDF, images insérées
  dans les PDF, Word et PowerPoint, et fichiers image importés (PNG, JPG, WEBP). Au lancement, « Lire les images
  avec » propose les modèles configurés ; chaque image est transcrite (texte, tableau) ou décrite (schéma,
  graphique), puis analysée avec le texte à son repère d'origine (« Page 12 », « Slide 4 »). Les images
  décoratives (logos, icônes) sont ignorées, une image déjà lue n'est pas redemandée.
- Sans modèle de vision, rien ne change : l'analyse porte sur le texte seul. Un modèle qui refuse les images
  n'arrête pas l'analyse (texte seul, avec un message).

### Modifié

- Les fichiers image sont acceptés à l'import ; un document sans texte demande un modèle de vision au lancement.
- Nouvelle dépendance : pypdfium2, pour rendre en image les pages scannées des PDF.

## [2.5.0] — 2026-11-18

### Ajouté

- Bouton « Reprendre l'analyse » sur une analyse échouée ou annulée : elle repart avec les mêmes documents et
  réglages, sans refaire les lots déjà extraits, et remplace l'ancienne dans l'historique.
- Temps restant estimé pendant une analyse par lots, mesuré sur les premiers lots puis sur la rédaction des thèmes.
- Onglet « Texte exporté » : le texte de la synthèse se corrige avant export ; les exports Markdown, Word et PDF
  reprennent le texte modifié, qui est gardé dans l'historique. « Revenir au texte d'origine » annule tout.

## [2.4.1] — 2026-11-18

### Modifié

- Analyse par lots : les réponses du modèle sont reçues au fil de l'eau. Le délai d'attente porte sur chaque
  morceau : un modèle qui écrit encore une longue réponse n'est plus coupé, un modèle bloqué est repéré plus vite
  (10 minutes sans rien recevoir pour un modèle local, `LOCAL_STREAM_TIMEOUT_SECONDS`).
- Modèles qui « réfléchissent » avant de répondre (Qwen…) : réflexion désactivée (champ `think` d'Ollama pour un
  modèle local, consigne `/no_think` pour Qwen), car elle ajoute des milliers de mots par lot. Une réflexion
  écrite malgré tout dans la réponse (`<think>…</think>`) en est retirée avant lecture. `DISABLE_THINKING=false`
  pour la garder.

## [2.4.0] — 2026-11-18

### Ajouté

- Choix des pages à analyser : pour un PDF (ou des slides pour un PowerPoint), un champ « Pages à analyser »
  (par exemple « 12-45, 80 ») sous le document importé. Seules ces pages sont envoyées au modèle ; les sources
  citées gardent leur numéro de page d'origine. Vide, le document est analysé en entier.

## [2.3.1] — 2026-11-18

### Corrigé

- Gros documents analysés avec un modèle local (Ollama) : l'analyse pouvait s'arrêter au bout d'une heure ou plus
  pendant le découpage en lots. Les lots étaient prévus pour la fenêtre théorique du modèle (128 000 tokens), alors
  qu'Ollama n'en ouvre souvent qu'une petite partie et coupe le reste sans prévenir ; envoyés par 4 à une carte
  graphique qui les traite un par un, ils attendaient leur tour en consommant leur délai de 10 minutes.
- Un lot en échec arrêtait l'analyse en perdant tous les lots déjà extraits, et les autres lots continuaient
  d'occuper le modèle après l'échec.

### Modifié

- Modèle local (adresse localhost ou port 11434) : une requête à la fois, lots d'au plus 32 000 tokens, jusqu'à
  30 minutes par réponse ; la fenêtre réellement ouverte par Ollama est lue avant de commencer (lots adaptés, ou
  arrêt immédiat avec le réglage à changer si elle est trop petite).
- Délais réglables dans le .env : `LLM_TIMEOUT_SECONDS`, `LOCAL_LLM_TIMEOUT_SECONDS`, ainsi que
  `LOCAL_CONCURRENT_LLM_REQUESTS` et `LOCAL_MAX_REQUEST_TOKENS`.
- Un lot qui dépasse le délai est coupé en deux et redemandé avant d'abandonner.

### Ajouté

- Reprise d'une analyse interrompue : les lots extraits sont gardés 7 jours, une analyse relancée avec les mêmes
  documents et le même modèle reprend là où elle s'était arrêtée.
- Message d'échec plus précis : lot où l'analyse s'est arrêtée, lots gardés, réglage à changer.

## [2.3.0] — 2026-11-17

### Ajouté

- Pages web (.html, .htm) : texte visible, titres, listes et tableaux, sans scripts, styles ni menus.
- Projets Mapline (.mapline, et .missionmap des anciennes versions) : cartes de parcours, flux, fiches persona et
  plans du site, lus document par document dans l'ordre de l'outil.
- Excel et CSV : un bloc « Statistiques » calculé par DocAnalyser (somme, moyenne, min, max des colonnes chiffrées,
  répartition des colonnes à quelques valeurs), pour des chiffres exacts dans les synthèses et les réponses.
- Word : zones de texte, notes de bas de page et de fin, en-têtes et pieds de page, texte des révisions.

### Modifié

- PDF : en-têtes et pieds de page répétés retirés (et signalés à l'import), tableaux rendus ligne par ligne.
- Excel et CSV : la vraie ligne d'en-tête est cherchée sous les titres, les colonnes vides sont retirées, dates et
  nombres sont écrits comme dans Excel (« 2025-01-03 », « 12 » au lieu de « 2025-01-03 00:00:00 », « 12.0 »).
- Word : une cellule fusionnée n'est lue qu'une fois ; les listes numérotées sont repérées comme listes.

### Corrigé

- Un fichier d'un format non prévu (image, archive…) glissé dans la zone d'import était lu comme du texte et
  analysé : il est maintenant refusé, avec la liste des formats acceptés.

## [2.2.0] — 2026-11-17

### Ajouté

- Modèles d'IA de Studio Dock : les connexions réglées une fois dans Studio Dock (Réglages › Modèles d'IA),
  communes à toutes les apps de la suite, y compris les modèles locaux d'Ollama, sont proposées dans
  « Nouvelle analyse ». Elles apparaissent en lecture seule dans les Réglages, marquées « Studio Dock ».
  Le modèle choisi pour DocAnalyser dans Studio Dock est sélectionné d'office. Studio Dock peut aussi laisser
  à DocAnalyser sa configuration propre.

## [2.1.1] — 2026-11-09

### Modifié

- Exécutable plus léger (environ un tiers de moins) : les PDF sont lus avec pdfminer.six (Python pur) au lieu de
  PyMuPDF, dont la bibliothèque native pesait plus de 20 Mo ; vitesse et texte extrait équivalents, pages sans texte
  toujours signalées. Retirés aussi de l'exe : uvloop, watchfiles, yaml.

## [2.1.0] — 2026-11-08

### Ajouté

- Nouvelle icône DocAnalyser, commune avec Studio Dock : icône de l'exe, logo de l'en-tête et icône de l'onglet (dossier `icone/`).
- Exécutable Windows `DocAnalyser.exe`, sans Python ni Node.js à installer : fabriqué par GitHub à chaque
  push et joint à chaque release. Depuis l'exe, documents et historique sont dans `%APPDATA%\DocAnalyser`,
  le `.env` facultatif à côté de l'exe.
- Versionnement : fichier `VERSION` unique, ce journal, `scripts/bump_version.py`.
- Onglet Réglages : plusieurs connexions aux modèles compatibles OpenAI (passerelle interne, Ollama, LM Studio…), chacune avec ses
  modèles, clé chiffrée, certificat `.crt`, test avec diagnostic et modèles du serveur proposés à l'ajout.
  Les fournisseurs du `.env` restent valables, en lecture seule.
- Mode sombre.
- Onglet **Questions** : interroger les documents d'une analyse. Corpus envoyé en entier s'il tient dans
  `QA_CONTEXT_TOKENS`, sinon recherche par mots-clés (BM25, synonymes proposés par le modèle) sur des passages
  repérés. Réponses rédigées au fil de l'eau, uniquement à partir des documents, avec sources vérifiables en un
  clic ; questions enregistrées avec l'analyse.

### Modifié

- En-tête commun à la suite (design system Night Navy 1.1.0) : onglets soulignés, Réglages devient une icône à
  droite à côté du thème. Titres de page au format commun (32 px, alignés à gauche).
- Analyse documentaire devient **DocAnalyser** (identifiant du portail : `docanalyser`).
- Interface sur le design system commun Night Navy (couleurs, police Roboto, arrondis), comme SpecGen et
  Audit ergonomique ; plus de polices téléchargées.
- Dépendances à jour (FastAPI 0.162, Uvicorn 0.54, python-multipart 0.0.32, PyMuPDF 1.28, python-docx 1.2,
  fpdf2 2.8.9…) ; chargement de l'historique au démarrage par `lifespan` (remplace `on_event`, déprécié).
- Tests de l'interface : composants avec Vitest (`npm test`) et bout en bout avec Playwright (`npm run e2e`,
  vrai backend et faux modèle), lancés par la CI.
- Code : `analysis_service.py` découpé (catalogue des modèles, consignes, normalisation, export).

### Corrigé

- Sécurité : la clé API enregistrée d'une connexion n'est plus envoyée à une autre adresse que la sienne lors
  d'un test (il faut la saisir à nouveau), et l'API n'accepte plus que l'interface locale (CORS limité à
  `127.0.0.1` et `localhost`) : un site ouvert dans le navigateur ne peut plus lire l'historique ni utiliser
  les connexions.
- Anciens formats Office (`.doc`, `.xls`, `.ppt`) : message clair invitant à les enregistrer en `.docx`,
  `.xlsx` ou `.pptx`, au lieu d'une erreur technique.
- Import limité à 50 Mo par fichier (`MAX_UPLOAD_MB` dans le `.env`), lu par morceaux, avec un message clair.
- Export PDF en police Unicode embarquée (DejaVu Sans) : œ, guillemets, tirets, flèches et alphabets grec ou
  cyrillique ne sont plus remplacés par « ? ».
- Les autorités de certification internes sans extension « key usage », refusées par défaut depuis
  Python 3.13, sont acceptées.

## [2.0.0] — version de référence

État de l'application avant le versionnement : quatre modes d'analyse (synthèse globale, transcription,
notes en vrac, flux et parcours) en trois niveaux de détail, analyse par lots des gros corpus, sources
vérifiables, exports Markdown, Word et PDF, historique, contrat du portail (port 8020, `/health`).
