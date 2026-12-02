"""Notes d'une version, tirées de CHANGELOG.md (utilisé par le workflow Release).

    python scripts/notes_de_version.py 0.9.0

Affiche le contenu de la section « ## [0.9.0] — date », sans son titre. Échoue si la section manque ou est vide :
la release attend alors que le CHANGELOG soit complété (scripts/bump_version.py le date).
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

CHANGELOG = Path(__file__).resolve().parent.parent / "CHANGELOG.md"


def notes(version: str, texte: str) -> str:
    titre = re.compile(rf"^## \[{re.escape(version)}\]", re.M)
    debut = titre.search(texte)
    if not debut:
        raise SystemExit(f"Pas de section [{version}] dans CHANGELOG.md : lancer scripts/bump_version.py {version}.")
    corps = texte[texte.index("\n", debut.start()) + 1:]
    suivante = re.search(r"^## \[", corps, re.M)
    corps = (corps[:suivante.start()] if suivante else corps).strip()
    if not corps:
        raise SystemExit(f"La section [{version}] de CHANGELOG.md est vide.")
    return corps.replace("\n### ", "\n## ").replace("### ", "## ", 1) if corps.startswith("### ") else corps


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    sys.stdout.reconfigure(encoding="utf-8")
    print(notes(sys.argv[1], CHANGELOG.read_text(encoding="utf-8")))
