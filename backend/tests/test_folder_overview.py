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
        if user.startswith("Thème commun : Accès"):  # 2e étape : rédaction d'un thème
            return ('{"description": "Poste et badge en retard.", "positions": ['
                    '{"analysis": 1, "text": "Badge remis après 3 jours."}, {"analysis": "A2", "text": "Poste absent."}],'
                    '"agreements": [{"text": "Le premier jour compte."}], "divergences": []}')
        if user.startswith("Thème commun"):
            return "pas du JSON"  # thème non rédigé : il garde ce que la première étape en dit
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
    assert len(seen) == 3  # choix des thèmes, puis un appel par thème commun
    syn = client.get(f"/api/v2/folders/{folder['id']}/overview").json()["synthesis"]
    assert syn["status"] == "done" and syn["stale"] is False
    first = syn["themes"][0]
    assert first["title"] == "Accès le premier jour" and first["analyses"] == [0, 1]
    assert [(p["analysis"], p["text"]) for p in first["positions"]] == [(0, "Badge remis après 3 jours."), (1, "Poste absent.")]
    assert first["positions"][0]["unverified"] == ["3"]  # « 3 jours » ne figure dans aucune synthèse
    assert syn["themes"][1]["analyses"] == [1] and "positions" not in syn["themes"][1]  # « A2 » compris, 9 écarté
    assert syn["agreements"] == ["Le premier jour compte."]
    md = client.get(f"/api/v2/folders/{folder['id']}/synthesis/export", params={"format": "md"}).text
    assert "### Accès le premier jour" in md and "- **Parcours** : Badge remis après 3 jours." in md
    assert "- **Charge des managers**" in md and "_(Freins)_" in md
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


def test_tableau_de_bord_sans_ia():
    from app.services import folder_service

    def analysis(i, themes):
        return svc.Analysis(id=f"d{i}", mode="global", level="detail", model_id="T:m", language="fr", cite=True,
                            documents=[], created_at=datetime.now(), status="done", result={"themes": themes})

    a1 = analysis(1, [{"title": "Le tutorat", "points": [{"lead": "x", "sources": [{"document": "a"}]},
                                                         {"lead": "y", "sources": [{"document": "a"}], "unverified": ["3"]}]},
                      {"title": "Accès", "points": [{"lead": "z"}]}])
    a2 = analysis(2, [{"title": "Tutorat !", "points": [{"lead": "w", "sources": [{"document": "b"}], "off_source": ["Paul"]}]},
                      {"title": "Formation", "points": []}])
    sections = [(a, folder_service._sections(a)) for a in (a1, a2)]
    # Même thème titré autrement (article, ponctuation) : compté deux fois ; un thème isolé n'est pas listé
    assert folder_service._subjects(sections) == [{"title": "Le tutorat", "analyses": 2}]
    assert folder_service._subjects(sections[:1]) == []
    assert folder_service._reliability([a1, a2]) == {"points": 4, "sourced": 1, "unverified": 2, "no_source": 1}
