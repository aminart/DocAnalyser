"""Vue d'ensemble d'un dossier : chiffres sans modèle, synthèse croisée à la demande, export."""
import asyncio
from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.main import app
from app.services import analysis_service as svc
from app.services import folder_service, store


def _themes_analysis(an_id, title, themes, actions, days):
    a = svc.Analysis(id=an_id, mode="global", level="detail", model_id="GEMINI:gemini-3.8-flash", language="fr",
                     cite=True, documents=[], created_at=datetime.now(timezone.utc) - timedelta(days=days),
                     status="done", title=title, markdown=f"# {title}",
                     result={"kind": "themes", "title": title, "brief": "", "actions": [{"title": x} for x in actions],
                             "themes": [{"title": t, "summary": "", "points": [
                                 {"lead": f"{t} : constat", "body": "", "sources": [{"document": "d", "location": "L1"}]}]}
                                 for t in themes]})
    svc.ANALYSES[a.id] = a
    store.save_analysis(a)
    return a


def test_vue_d_ensemble_et_synthese_croisee(monkeypatch):
    monkeypatch.setattr(svc.settings, "GEMINI_API_KEY", "cle-de-test")
    monkeypatch.setattr(svc.settings, "GEMINI_TEST_MODELS", "gemini-3.8-flash")
    seen = []

    async def fake_complete(spec, system, user, want_json=True, on_text=None):
        seen.append(user)
        return ('{"summary": "Le premier jour pose problème.", "themes": ['
                '{"title": "Accès le premier jour", "description": "Poste et badge en retard.", "analyses": [1, 2]},'
                '{"title": "Charge des managers", "description": "", "analyses": ["A2", 9]}],'
                '"agreements": ["Le premier jour compte."], "divergences": [{"text": "Satisfaction", "analyses": [1, 2]}],'
                '"recommendations": [{"title": "Préparer les accès la veille", "analyses": [1, 2]}]}')

    monkeypatch.setattr(svc, "_complete", fake_complete)
    folder = svc.create_folder("Projet vue d'ensemble")
    a1 = _themes_analysis("fo-1", "Parcours", ["Accès", "Tuteur"], ["Préparer les accès"], 3)
    a2 = _themes_analysis("fo-2", "Freins", ["Matériel", "Managers", "Formation"], ["Badge la veille"], 1)
    for a in (a1, a2):
        svc.move_analysis(a, folder["id"])
    client = TestClient(app, base_url="http://127.0.0.1")

    ov = client.get(f"/api/v2/folders/{folder['id']}/overview").json()
    assert ov["stats"]["analyses"] == 2 and ov["stats"]["themes"] == 5 and ov["stats"]["points"] == 5
    assert ov["stats"]["sources"] == 5 and ov["synthesis"] is None
    assert [x["sections"] for x in ov["analyses"]] == [["Accès", "Tuteur"], ["Matériel", "Managers", "Formation"]]
    assert client.get(f"/api/v2/folders/{folder['id']}/synthesis/export").status_code == 400

    async def go():
        folder_service.start_synthesis(folder["id"])
        await folder_service._TASKS[folder["id"]]

    asyncio.run(go())
    assert "[A1] Parcours" in seen[0] and "[A2] Freins" in seen[0] and "Badge la veille" in seen[0]
    syn = client.get(f"/api/v2/folders/{folder['id']}/overview").json()["synthesis"]
    assert syn["status"] == "done" and syn["stale"] is False
    assert syn["themes"][0] == {"title": "Accès le premier jour", "description": "Poste et badge en retard.", "analyses": [0, 1]}
    assert syn["themes"][1]["analyses"] == [1]  # « A2 » compris, 9 hors limites écarté
    md = client.get(f"/api/v2/folders/{folder['id']}/synthesis/export", params={"format": "md"}).text
    assert "## Thèmes communs" in md and "_(Parcours, Freins)_" in md
    assert client.get(f"/api/v2/folders/{folder['id']}/synthesis/export", params={"format": "docx"}).status_code == 200

    a3 = _themes_analysis("fo-3", "Ateliers", ["Rituels"], [], 0)  # une analyse de plus : synthèse à refaire
    svc.move_analysis(a3, folder["id"])
    assert client.get(f"/api/v2/folders/{folder['id']}/overview").json()["synthesis"]["stale"] is True

    svc.FOLDER_SYNTHESES.clear()
    svc.FOLDERS.clear()
    svc.load_history()  # enregistrée avec le dossier
    assert svc.FOLDER_SYNTHESES[folder["id"]]["summary"] == "Le premier jour pose problème."
    client.delete(f"/api/v2/folders/{folder['id']}")
    assert folder["id"] not in svc.FOLDER_SYNTHESES


def test_synthese_croisee_demande_deux_analyses():
    folder = svc.create_folder("Projet seul")
    a = _themes_analysis("fo-seule", "Seule", ["Un"], [], 0)
    svc.move_analysis(a, folder["id"])
    client = TestClient(app, base_url="http://127.0.0.1")
    r = client.post(f"/api/v2/folders/{folder['id']}/synthesis")
    assert r.status_code == 400 and "deux analyses" in r.json()["detail"]
    client.delete(f"/api/v2/folders/{folder['id']}")
