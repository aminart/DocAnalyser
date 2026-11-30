"""Export PowerPoint : thèmes condensés par le modèle (puces et notes de l'orateur), garde-fou, repli sans modèle."""
import asyncio
import io
import json
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from pptx import Presentation

from app.main import app
from app.services import analysis_service as svc
from app.services import pptx_export
from app.services import slides_service as slides
from app.services import store


@pytest.fixture
def gemini(monkeypatch):
    monkeypatch.setattr(svc.settings, "GEMINI_API_KEY", "cle-de-test")
    monkeypatch.setattr(svc.settings, "GEMINI_TEST_MODELS", "gemini-3.8-flash,gemini-3.5-flash-lite")


def _src(loc):
    return [{"document": "parcours.txt", "location": loc, "found": True}]


THEMES = [
    {"title": "Points d'entrée", "summary": "Deux canaux d'arrivée. Le simulateur domine.", "documents": ["parcours.txt"],
     "points": [{"lead": "7 participants viennent du simulateur", "body": "Ils comparent les offres.", "sources": _src("L4")},
                {"lead": "Le conseiller en agence rassure", "body": "Les 5 autres passent par lui.", "sources": _src("L9")}],
     "quote": "Le conseiller m'a envoyé un lien, j'ai cru que je devais tout refaire depuis le début.",
     "quote_by": "Participante 2", "quote_check": "exact", "nuance": "Les plus âgés préfèrent l'agence."},
    {"title": "Justificatifs", "summary": "Étape critique.", "documents": ["parcours.txt"],
     "points": [{"lead": "La photo est refusée sans explication", "body": "", "sources": _src("L16")},
                {"lead": "2 participants abandonnent", "body": "", "sources": _src("L18")}],
     "quote": "", "quote_by": "", "quote_check": "", "nuance": ""},
]


def _analysis(an_id, mode="global"):
    a = svc.Analysis(id=an_id, mode=mode, level="detail", model_id="GEMINI:gemini-3.8-flash", language="fr",
                     cite=True, documents=[], created_at=datetime.now(timezone.utc), status="done", title="Ouverture")
    if mode == "flow":
        a.result = {"kind": "journey", "title": "Parcours", "brief": "Deux étapes. Une sortie.",
                    "phases": [{"name": "Simulateur", "mood": "curieux", "does": "Compare les offres.", "touchpoints": ["Site"],
                                "frictions": ["Tarif peu clair"], "opportunities": []}],
                    "priorities": [{"severity": "Bloquant", "title": "Photo refusée", "body": "Refus sans raison.",
                                    "quote": "J'ai laissé tomber.", "quote_check": "exact", "phase": "Justificatifs",
                                    "frequency": "4 participants"}],
                    "flow": {}, "extra": [], "sources": [{"document": "parcours.txt", "citations": 2}]}
    else:
        a.result = {"kind": "themes", "title": "Ouverture de compte", "brief": "Le *simulateur* attire. Les justificatifs bloquent.",
                    "themes": json.loads(json.dumps(THEMES)),
                    "actions": [{"title": "Expliquer les refus", "body": "Afficher la raison du refus.", "theme": 2}],
                    "sources": [{"document": "parcours.txt", "citations": 4}], "stats": {}}
    a.markdown = svc.to_markdown(a)
    svc.ANALYSES[a.id] = a
    store.save_analysis(a)
    return a


def _reply(system, user):
    if "En bref" in user:
        return {"bullets": ["Le simulateur attire", "Les justificatifs bloquent"], "notes": "Deux messages clés."}
    if "Points d'entrée" in user:
        return {"bullets": ["7 participants via le simulateur", "Agence : canal rassurant",
                            "12 agences visitées"],  # chiffre absent du thème : puce retirée
                "notes": "La plupart des participants arrivent seuls en ligne. Le conseiller rassure les autres."}
    return {"bullets": ["Photo refusée sans explication", "Refus concentrés à Lyon"],  # nom absent : retiré
            "notes": "Étape la plus critique."}


def _prepare(a):
    async def go():
        slides.prepare(a)
        if a.id in slides._TASKS:
            await slides._TASKS[a.id]
    asyncio.run(go())


def _texts(pptx_bytes):
    prs = Presentation(io.BytesIO(pptx_bytes))
    out = []
    for s in prs.slides:
        body = [sh.text_frame.text for sh in s.shapes if sh.has_text_frame]
        notes = s.notes_slide.notes_text_frame.text if s.has_notes_slide else ""
        out.append((body, notes))
    return prs, out


def test_themes_condenses_avec_garde_fou(gemini, monkeypatch):
    calls = []

    async def fake_complete(spec, system, user, want_json=True, on_text=None):
        calls.append(user)
        assert "format diapo" in system and "N'ajoute aucun chiffre" in system
        return json.dumps(_reply(system, user), ensure_ascii=False)

    monkeypatch.setattr(svc, "_complete", fake_complete)
    a = _analysis("sl-1")
    _prepare(a)
    assert len(calls) == 3  # deux thèmes et « En bref »
    assert a.slides["status"] == "done" and slides.ready(a)
    assert a.public()["slides"] == {"status": "done", "done": 3, "total": 3, "error": None, "ready": True}
    t1, t2 = a.slides["items"]["themes"]
    assert t1["condensed"] and t1["bullets"] == ["7 participants via le simulateur", "Agence : canal rassurant"]
    # Une seule puce fidèle pour le thème 2 : les idées du thème sont reprises telles quelles
    assert not t2["condensed"] and t2["bullets"] == ["La photo est refusée sans explication", "2 participants abandonnent"]

    prs, slides_text = _texts(pptx_export.build(a))
    assert prs.slide_width > prs.slide_height  # 16:9
    flat = "\n".join(" ".join(b) for b, _ in slides_text)
    assert "7 participants via le simulateur" in flat and "12 agences" not in flat and "Lyon" not in flat
    assert "Le simulateur attire" in flat and "Sommaire" in flat and "Pistes d'action" in flat
    theme_slide = next((b, n) for b, n in slides_text if "Points d'entrée" in b)
    assert "La plupart des participants" in theme_slide[1]  # notes de l'orateur
    assert "Sources : parcours.txt L4, L9" in theme_slide[1]
    assert any("j'ai cru que je devais tout refaire" in t for t in theme_slide[0])  # verbatim d'origine
    assert any("Les plus âgés préfèrent l'agence." in t for t in theme_slide[0])


def test_sans_preparation_ou_synthese_changee_on_reprend_la_synthese(gemini, monkeypatch):
    async def fake_complete(spec, system, user, want_json=True, on_text=None):
        return json.dumps(_reply(system, user), ensure_ascii=False)

    monkeypatch.setattr(svc, "_complete", fake_complete)
    a = _analysis("sl-2")
    _, texts = _texts(pptx_export.build(a))
    flat = "\n".join(" ".join(b) for b, _ in texts)
    assert "7 participants viennent du simulateur" in flat  # idées du thème telles quelles

    _prepare(a)
    assert slides.ready(a)
    a.result["themes"][0]["summary"] = "Version approfondie."  # thème approfondi depuis
    assert not slides.ready(a) and a.public()["slides"]["ready"] is False
    assert not slides.content(a)["condensed"]


def test_echec_du_modele_signale(gemini, monkeypatch):
    async def broken(spec, system, user, want_json=True, on_text=None):
        return "pas du JSON"

    monkeypatch.setattr(svc, "_complete", broken)
    a = _analysis("sl-3")
    _prepare(a)
    assert a.slides["status"] == "failed" and a.slides["error"]
    assert pptx_export.build(a)  # l'export reste possible, sans condensation


def test_parcours_sans_appel_au_modele(gemini, monkeypatch):
    async def never(*args, **kwargs):
        raise AssertionError("aucun appel attendu")

    monkeypatch.setattr(svc, "_complete", never)
    a = _analysis("sl-4", mode="flow")
    _prepare(a)
    assert slides.ready(a)
    _, texts = _texts(pptx_export.build(a))
    flat = "\n".join(" ".join(b) for b, _ in texts)
    assert "Étape 1 — Simulateur (curieux)" in flat and "Tarif peu clair" in flat and "Photo refusée" in flat


def test_routes(gemini, monkeypatch):
    async def fake_complete(spec, system, user, want_json=True, on_text=None):
        await asyncio.sleep(0.02)
        return json.dumps(_reply(system, user), ensure_ascii=False)

    monkeypatch.setattr(svc, "_complete", fake_complete)
    _analysis("sl-5")
    with TestClient(app, base_url="http://127.0.0.1") as client:
        r = client.post("/api/v2/analyses/sl-5/slides")
        assert r.status_code == 202 and r.json()["slides"]["status"] == "running"
        for _ in range(100):
            data = client.get("/api/v2/analyses/sl-5").json()
            if data["slides"]["status"] != "running":
                break
            asyncio.run(asyncio.sleep(0.05))
        assert data["slides"]["ready"]
        r = client.get("/api/v2/analyses/sl-5/export?format=pptx")
        assert r.status_code == 200
        assert r.headers["content-type"].startswith("application/vnd.openxmlformats-officedocument.presentationml")
        assert 'filename="Ouverture.pptx"' in r.headers["content-disposition"]
        assert "7 participants via le simulateur" in "\n".join(" ".join(b) for b, _ in _texts(r.content)[1])

    # Historique rechargé : la préparation est gardée
    _, loaded = store.load_all()
    assert loaded["sl-5"].slides["status"] == "done" and slides.ready(loaded["sl-5"])


def test_modele_plus_configure(gemini, monkeypatch):
    a = _analysis("sl-6")
    monkeypatch.setattr(svc.settings, "GEMINI_API_KEY", "")
    a.model_id = "GEMINI:gemini-3.8-flash"
    with TestClient(app, base_url="http://127.0.0.1") as client:
        r = client.post("/api/v2/analyses/sl-6/slides")
        assert r.status_code in (400, 409)
