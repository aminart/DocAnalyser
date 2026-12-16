"""Analyse personnalisée (consigne, plan, modèles enregistrés) et comparaison de plusieurs documents."""
import asyncio
import json

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.services import analysis_service as svc
from app.services import batch_pipeline, custom_service, qa_service
from app.services.prompts import _full_prompt, mode_guidance

MODEL = "GEMINI:gemini-3.8-flash"


@pytest.fixture
def gemini(monkeypatch):
    monkeypatch.setattr(svc.settings, "GEMINI_API_KEY", "cle-de-test")
    monkeypatch.setattr(svc.settings, "GEMINI_TEST_MODELS", "gemini-3.8-flash,gemini-3.5-flash-lite")


@pytest.fixture
def client():
    return TestClient(app, base_url="http://127.0.0.1")


CUSTOM = {
    "name": "Risques juridiques",
    "request": "repérer les risques juridiques",
    "instruction": "Repère les clauses et engagements qui exposent l'entreprise à un risque juridique.",
    "plan": [{"title": "Engagements contractuels", "scope": "obligations et pénalités"},
             {"title": "Données personnelles", "scope": "RGPD"}],
    "tone": "formel",
    "actions_label": "Points à vérifier",
}


# ---------------------------------------------------------------------------
# Consignes
# ---------------------------------------------------------------------------

def test_consigne_personnalisee_impose_le_plan_le_ton_et_la_rubrique():
    text = mode_guidance("custom", CUSTOM)
    assert CUSTOM["instruction"] in text
    assert "1. Engagements contractuels — obligations et pénalités" in text and "2. Données personnelles" in text
    assert "« Points à vérifier »" in text and "formel" in text
    prompt = _full_prompt("custom", "detail", "fr", True, text)
    assert "Ne retiens du corpus que ce qui sert cette analyse" in prompt
    assert "dégager les grands thèmes" not in prompt  # pas la consigne de la synthèse globale


def test_sans_rubrique_finale_les_actions_restent_vides():
    assert "« actions » reste une liste vide" in mode_guidance("custom", {**CUSTOM, "actions_label": ""})


def test_comparaison_donne_l_ordre_des_documents_et_demande_les_ecarts():
    text = mode_guidance("compare", None, ["v1.docx", "v2.docx"])
    assert "1. v1.docx\n2. v2.docx" in text and "chronologique" in text
    prompt = _full_prompt("compare", "detail", "fr", True, text)
    assert '"contradictions"' in prompt and "« Modification »" in prompt
    assert '"contradictions"' not in _full_prompt("global", "detail", "fr", True)


def test_noms_de_themes_en_streaming_sans_les_contradictions():
    partial = ('{"title": "T", "themes": [{"title": "Prix", "points": []}], '
               '"contradictions": [{"kind": "Contradiction", "title": "Prix différent"')
    assert svc._streamed_names(partial, "compare") == ("T", ["Prix"])


# ---------------------------------------------------------------------------
# Lancement
# ---------------------------------------------------------------------------

def _doc(name, text):
    return svc.store_document(text.encode("utf-8"), name)


def test_lancement_refuse_sans_consigne_ou_avec_un_seul_document(gemini):
    d1 = _doc("a.txt", "Le prix est de 10 euros.")
    with pytest.raises(svc.AnalysisError, match="consigne"):
        svc.create_analysis([d1.id], "custom", "detail", MODEL, "fr", True, custom={"name": "X"})
    with pytest.raises(svc.AnalysisError, match="deux documents"):
        svc.create_analysis([d1.id], "compare", "detail", MODEL, "fr", True)


def test_analyse_personnalisee_de_bout_en_bout(gemini, monkeypatch):
    seen = {}

    async def fake_complete(spec, system_prompt, user, want_json=True, on_text=None):
        seen["system"] = system_prompt
        return json.dumps({
            "title": "Risques du contrat", "brief": "Deux *risques majeurs*.",
            "themes": [{"title": "Engagements contractuels", "summary": "s", "documents": ["contrat.txt"],
                        "points": [{"lead": "Pénalité de 5 %", "body": "", "sources": [{"document": "contrat.txt", "location": "L1"}]}],
                        "quote": "", "quote_by": "", "nuance": ""}],
            "actions": [{"title": "Vérifier la pénalité", "body": "5 % par jour", "theme": 1}],
        }, ensure_ascii=False)

    monkeypatch.setattr(svc, "_complete", fake_complete)
    doc = _doc("contrat.txt", "Une pénalité de 5 % par jour de retard s'applique.\nLe client fournit ses données.")

    async def go():
        a = svc.create_analysis([doc.id], "custom", "detail", MODEL, "fr", True, custom=CUSTOM)
        await a.task
        return a

    a = asyncio.run(go())
    assert a.status == "done", a.error
    assert "Plan imposé" in seen["system"]
    pub = a.public()
    assert pub["mode_label"] == "Risques juridiques" and pub["custom"]["plan"][1]["title"] == "Données personnelles"
    assert "## Points à vérifier" in a.markdown and "_Risques juridiques ·" in a.markdown
    # La consigne est gardée avec l'analyse : « Reprendre l'analyse » la réutilise
    from app.services import store
    _, analyses = store.load_all()
    assert analyses[a.id].custom["instruction"] == CUSTOM["instruction"]


def test_comparaison_de_bout_en_bout(gemini, monkeypatch):
    async def fake_complete(spec, system_prompt, user, want_json=True, on_text=None):
        return json.dumps({
            "title": "Deux versions", "brief": "b",
            "themes": [{"title": "Prix", "summary": "s", "documents": ["v1.txt", "v2.txt"],
                        "points": [{"lead": "La v1 fixe 10 €", "body": "", "sources": [{"document": "v1.txt", "location": "L1"}]}],
                        "quote": "", "quote_by": "", "nuance": "Le prix change."}],
            "contradictions": [{"kind": "modification", "title": "Prix modifié", "body": "",
                                "sides": [{"document": "v1", "location": "L1", "says": "10 €"},
                                          {"document": "v2.txt", "location": "L9", "says": "12 €"},
                                          {"document": "inconnu.pdf", "location": "", "says": "?"}]}],
            "actions": [],
        }, ensure_ascii=False)

    monkeypatch.setattr(svc, "_complete", fake_complete)
    d1, d2 = _doc("v1.txt", "Le prix est de 10 €."), _doc("v2.txt", "Le prix est de 12 €.")

    async def go():
        a = svc.create_analysis([d1.id, d2.id], "compare", "detail", MODEL, "fr", True)
        await a.task
        return a

    a = asyncio.run(go())
    assert a.status == "done", a.error
    gaps = a.result["contradictions"]
    assert gaps[0]["kind"] == "Modification" and [s["document"] for s in gaps[0]["sides"]] == ["v1.txt", "v2.txt"]
    assert gaps[0]["sides"][0]["found"] and not gaps[0]["sides"][1]["found"]  # L9 n'existe pas dans v2.txt
    assert a.result["stats"]["contradictions"] == 1
    assert "## Contradictions et écarts entre documents" in a.markdown and "[Modification] Prix modifié" in a.markdown
    from app.services import pptx_export
    assert pptx_export.build(a)[:2] == b"PK"


# ---------------------------------------------------------------------------
# Gros documents (analyse par lots)
# ---------------------------------------------------------------------------

def _analysis(mode, custom=None):
    return svc.Analysis("lots-1", mode, "synth", MODEL, "fr", True, [], svc.datetime.now(svc.timezone.utc),
                        custom=custom or {})


def test_lots_le_plan_remplace_le_choix_des_themes_et_ecarte_le_hors_sujet(monkeypatch, tmp_path):
    monkeypatch.setattr(svc.settings, "STORAGE_DIR", tmp_path)
    prompts = []

    async def fake_call_json(analysis, chain, system_prompt, user, **kw):
        prompts.append(system_prompt)
        assert "Thèmes existants" not in system_prompt  # aucun thème proposé ni ajouté
        return {"assign": {"e1": 1, "e2": 2, "e3": 0, "e4": 0}}

    monkeypatch.setattr(svc, "_call_json", fake_call_json)
    items = [batch_pipeline.Item(f"e{i}", "fait", f"Fait {i}", "c.txt", f"L{i}") for i in range(1, 5)]
    a = _analysis("custom", svc.clean_custom(CUSTOM))
    spec = svc.ModelSpec("T:m", "m", svc.ProviderConf("T", "openai", "T", "", "http://x", "", 200_000, ("m",)),
                         "", 3, 3, 3, "balanced")
    title, themes, left = asyncio.run(batch_pipeline.classify(a, [spec], items, ["sujet"]))
    assert title == "Risques juridiques" and [t["title"] for t in themes] == ["Engagements contractuels", "Données personnelles"]
    assert left == 2 and all(t["title"] != batch_pipeline.OTHER_POINTS for t in themes)
    assert "ne sert pas l'analyse demandée" in prompts[0] and CUSTOM["instruction"] in prompts[0]


def test_lots_comparaison_releve_les_ecarts_sur_les_themes_rediges(monkeypatch, tmp_path):
    monkeypatch.setattr(svc.settings, "STORAGE_DIR", tmp_path)
    seen = {}

    async def fake_call_json(analysis, chain, system_prompt, user, **kw):
        seen["user"] = user
        return {"contradictions": [{"kind": "Contradiction", "title": "Dates", "sides": []}]}

    monkeypatch.setattr(svc, "_call_json", fake_call_json)
    spec = svc.ModelSpec("T:m", "m", svc.ProviderConf("T", "openai", "T", "", "http://x", "", 200_000, ("m",)),
                         "", 3, 3, 3, "balanced")
    themes = [{"title": "Calendrier", "summary": "s", "points": [
        {"lead": "Livraison en mars", "body": "", "sources": [{"document": "a.pdf", "location": "Page 2"}]}],
        "nuance": "b.pdf dit avril"}]
    out = asyncio.run(batch_pipeline.find_contradictions(_analysis("compare"), [spec], themes))
    assert out[0]["title"] == "Dates"
    assert "Livraison en mars" in seen["user"] and "[a.pdf Page 2]" in seen["user"] and "avril" in seen["user"]


# ---------------------------------------------------------------------------
# Questions sur plusieurs documents
# ---------------------------------------------------------------------------

def test_questions_chaque_document_a_sa_part_des_passages():
    big = svc.StoredDocument("q1", "long.txt", "txt", 0, "", 1, [
        svc.AnchoredTextBlock("long.txt", f"L{i}", f"L{i}: tarif tarif tarif ligne {i} " + "x" * 300) for i in range(1, 80)])
    small = svc.StoredDocument("q2", "court.txt", "txt", 0, "", 1, [
        svc.AnchoredTextBlock("court.txt", "L1", "L1: le tarif est indiqué ici " + "y" * 300)])
    index = qa_service.index_for([big, small])
    chosen = qa_service.select_passages(index, {"tarif": 1.0}, 3000)
    assert {p.document for p in chosen} == {"long.txt", "court.txt"}


# ---------------------------------------------------------------------------
# Routes : préparation de la consigne et modèles d'analyse
# ---------------------------------------------------------------------------

def test_preparation_de_la_consigne(gemini, monkeypatch, client):
    seen = {}

    async def fake_complete(spec, system_prompt, user, want_json=True, on_text=None):
        seen["user"] = user
        return json.dumps({"name": "Risques juridiques", "instruction": "Repère les risques.",
                           "plan": [{"title": "Clauses", "scope": "s"}, {"title": "clauses", "scope": "doublon"}, "Données"],
                           "actions_label": "Points à vérifier"}, ensure_ascii=False)

    monkeypatch.setattr(svc, "_complete", fake_complete)
    doc = _doc("contrat.txt", "Article 1. Le prestataire s'engage.")
    r = client.post("/api/v2/custom/prepare", json={"request": "risques juridiques", "model_id": MODEL,
                                                    "document_ids": [doc.id]})
    assert r.status_code == 200, r.text
    body = r.json()
    assert body["instruction"] == "Repère les risques." and body["request"] == "risques juridiques"
    assert [p["title"] for p in body["plan"]] == ["Clauses", "Données"]
    assert "Article 1" in seen["user"]  # aperçu des documents pour adapter le plan


def test_modeles_d_analyse_crud(client):
    assert client.get("/api/v2/templates").json() == []
    r = client.post("/api/v2/templates", json={**CUSTOM, "level": "deep"})
    assert r.status_code == 201, r.text
    tpl = r.json()
    assert tpl["level"] == "deep" and tpl["plan"][0]["title"] == "Engagements contractuels"
    assert client.post("/api/v2/templates", json=CUSTOM).status_code == 400  # même nom
    assert client.post("/api/v2/templates", json={**CUSTOM, "name": " "}).status_code == 400
    r = client.put(f"/api/v2/templates/{tpl['id']}", json={**CUSTOM, "name": "Risques (v2)", "tone": "direct"})
    assert r.status_code == 200 and r.json()["tone"] == "direct"
    assert [t["name"] for t in client.get("/api/v2/templates").json()] == ["Risques (v2)"]
    assert client.delete(f"/api/v2/templates/{tpl['id']}").status_code == 204
    assert client.get("/api/v2/templates").json() == []
    assert custom_service._dir().is_dir()


def _vider_modeles():
    import shutil
    shutil.rmtree(custom_service._dir(), ignore_errors=True)


def test_modele_un_fichier_versionne_par_modele(client):
    _vider_modeles()
    tpl = client.post("/api/v2/templates", json={**CUSTOM, "category": "Juridique", "description": "Contrats",
                                                 "author": "Albane"}).json()
    assert tpl["version"] == 1 and tpl["category"] == "Juridique"
    fichier = custom_service._path(tpl["id"])
    stocke = json.loads(fichier.read_text(encoding="utf-8"))
    assert stocke["format"] == custom_service.FORMAT and stocke["app"] == "DocAnalyser"
    assert stocke["name"] == "Risques juridiques" and stocke["author"] == "Albane"
    r = client.put(f"/api/v2/templates/{tpl['id']}", json={**CUSTOM, "category": "Juridique"})
    assert r.json()["version"] == 2 and r.json()["created_at"] == tpl["created_at"]
    # Rangement : par catégorie, les modèles sans catégorie à la fin
    client.post("/api/v2/templates", json={**CUSTOM, "name": "A sans catégorie"})
    client.post("/api/v2/templates", json={**CUSTOM, "name": "Zeta", "category": "Achats"})
    assert [t["name"] for t in client.get("/api/v2/templates").json()] == ["Zeta", "Risques juridiques", "A sans catégorie"]
    # Champ inconnu (ajouté par une version future) : ignoré ; format plus récent : fichier ignoré, sans bloquer
    (custom_service._dir() / f"futur{custom_service.SUFFIX}").write_text(
        json.dumps({**CUSTOM, "id": "futur", "format": 99}), encoding="utf-8")
    stocke["nouveau_champ"] = "x"
    fichier.write_text(json.dumps(stocke), encoding="utf-8")
    (custom_service._dir() / f"abime{custom_service.SUFFIX}").write_text("{pas du json", encoding="utf-8")
    noms = [t["name"] for t in client.get("/api/v2/templates").json()]
    assert noms == ["Zeta", "Risques juridiques", "A sans catégorie"]
    _vider_modeles()


def test_reprise_du_fichier_unique_des_versions_2_15(client):
    _vider_modeles()
    ancien = custom_service._legacy_file()
    ancien.write_text(json.dumps({"templates": [
        {"id": "ancien-1", **CUSTOM, "level": "deep", "created_at": "2026-12-03T10:00:00+00:00",
         "updated_at": "2026-12-03T10:00:00+00:00"},
        {"id": "ancien-2", "name": "", "instruction": ""},  # incomplet : écarté
    ]}), encoding="utf-8")
    templates = client.get("/api/v2/templates").json()
    assert [(t["id"], t["version"], t["level"], t["category"]) for t in templates] == [("ancien-1", 1, "deep", "")]
    assert not ancien.exists() and ancien.with_name(ancien.name + ".ancien").exists()
    ancien.with_name(ancien.name + ".ancien").unlink()
    _vider_modeles()


def test_export_et_import_de_modeles(client):
    _vider_modeles()
    tpl = client.post("/api/v2/templates", json={**CUSTOM, "category": "Juridique"}).json()
    r = client.get(f"/api/v2/templates/{tpl['id']}/export")
    assert r.status_code == 200
    assert 'filename="Risques_juridiques.docanalyse.json"' in r.headers["content-disposition"]
    exporte = r.content
    assert client.get("/api/v2/templates/inconnu/export").status_code == 404

    def importer(contenu: bytes):
        return client.post("/api/v2/templates/import", files={"file": ("m.docanalyse.json", contenu, "application/json")})

    # Même modèle, même version : rien ne change
    r = importer(exporte)
    assert r.status_code == 200 and r.json()["unchanged"] == ["Risques juridiques"] and not r.json()["added"]
    # Version plus récente (mise à jour faite par un collègue) : remplace
    plus_recent = {**json.loads(exporte), "version": 5, "instruction": "Nouvelle consigne."}
    r = importer(json.dumps(plus_recent).encode())
    assert r.json()["updated"] == ["Risques juridiques"]
    assert client.get("/api/v2/templates").json()[0]["instruction"] == "Nouvelle consigne."
    # Autre modèle du même nom : importé sous « Nom (2) »
    autre = {**json.loads(exporte), "id": "autre-modele"}
    assert importer(json.dumps(autre).encode()).json()["added"] == ["Risques juridiques (2)"]
    # Export complet, réimporté sur un poste vide
    complet = client.get("/api/v2/templates/export")
    assert 'filename="modeles_analyse.docanalyse.json"' in complet.headers["content-disposition"]
    _vider_modeles()
    r = importer(complet.content)
    assert sorted(r.json()["added"]) == ["Risques juridiques", "Risques juridiques (2)"]
    assert len(r.json()["templates"]) == 2
    # Fichiers refusés
    assert importer(b"pas du json").status_code == 400
    assert importer(json.dumps({"name": "Sans consigne"}).encode()).status_code == 400
    r = importer(json.dumps({**CUSTOM, "format": 99}).encode())
    assert r.status_code == 400 and "plus récente" in r.json()["detail"]
    # Identifiant dangereux : remplacé, le fichier reste dans le dossier des modèles
    r = importer(json.dumps({**CUSTOM, "name": "Piège", "id": "../../evil"}).encode())
    assert r.status_code == 200
    assert all(p.parent == custom_service._dir() for p in custom_service._dir().iterdir())
    _vider_modeles()


def test_relecture_de_fidelite_de_bout_en_bout(gemini, monkeypatch):
    calls = []

    async def fake_complete(spec, system_prompt, user, want_json=True, on_text=None):
        calls.append(system_prompt)
        if "relecteur" in system_prompt:
            return json.dumps({"summary": "s", "points": [{"n": 1, "verdict": "corrige", "lead": "La v1 fixe 10 €"}]},
                              ensure_ascii=False)
        return json.dumps({
            "title": "Prix", "brief": "b",
            "themes": [{"title": "Prix", "summary": "s", "documents": ["v1.txt"],
                        "points": [{"lead": "La v1 fixe 15 €", "body": "", "sources": [{"document": "v1.txt", "location": "L1"}]}],
                        "quote": "", "quote_by": "", "nuance": ""}],
            "actions": [],
        }, ensure_ascii=False)

    monkeypatch.setattr(svc, "_complete", fake_complete)
    doc = _doc("v1.txt", "Le prix est de 10 €.")

    async def go():
        a = svc.create_analysis([doc.id], "global", "detail", MODEL, "fr", True, review=True)
        await a.task
        return a

    a = asyncio.run(go())
    assert a.status == "done", a.error
    assert any("relecteur" in c for c in calls)
    point = a.result["themes"][0]["points"][0]
    assert point["lead"] == "La v1 fixe 10 €" and point["reviewed"] == "corrected" and "unverified" not in point
    assert a.public()["review"] is True
