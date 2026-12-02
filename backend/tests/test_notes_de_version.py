"""Notes de release tirées du CHANGELOG (workflow Release)."""
import importlib.util
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parents[2] / "scripts" / "notes_de_version.py"
spec = importlib.util.spec_from_file_location("notes_de_version", SCRIPT)
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

CHANGELOG = """# Historique

## [Non publié]

## [1.2.0] — 2026-12-02

### Ajouté

- Une nouveauté.

### Corrigé

- Un correctif.

## [1.1.0] — 2026-11-01

- Ancien.
"""


def test_section_de_la_version():
    notes = module.notes("1.2.0", CHANGELOG)
    assert notes == "## Ajouté\n\n- Une nouveauté.\n\n## Corrigé\n\n- Un correctif."
    assert module.notes("1.1.0", CHANGELOG) == "- Ancien."


def test_section_absente_ou_vide():
    with pytest.raises(SystemExit, match="Pas de section"):
        module.notes("1.3.0", CHANGELOG)
    with pytest.raises(SystemExit, match="vide"):
        module.notes("1.0.0", CHANGELOG + "\n## [1.0.0] — 2026-10-01\n\n")
    assert "1.2" not in module.notes("1.1.0", CHANGELOG)
