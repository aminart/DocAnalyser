"""Hallucinations des synthèses : faits introuvables signalés, consignes de longueur, taille des requêtes."""
import asyncio
import json
from datetime import datetime

import httpx
import pytest

from app.services import analysis_service as svc
from app.services import batch_pipeline, llm_client, prompts
from app.services.errors import ResponseTooLong
from app.services.normalize import FactChecker, QuoteChecker, normalize_themes
from app.services.report_markdown import fact_note

CORPUS = ("Entretien avec Mme Durand, responsable RH à Lyon. Douze participants sur 1 200 salariés. "
          "Le taux de satisfaction est de 3.5 sur 5. En 2024, la Mairie a lancé le projet Cap'Avenir.")


def test_faits_du_document_acceptes_meme_ecrits_autrement():
    facts = FactChecker(CORPUS, ["entretien-1.docx"])
    assert facts.missing("Selon Mme Durand, 12 participants sur 1200 salariés ; satisfaction de 3,5 sur 5.") == []
    assert facts.missing("À Lyon, la Mairie a lancé en 2024 le projet Cap'Avenir (entretien-1.docx).") == []


def test_chiffres_et_noms_ajoutes_signales():
    facts = FactChecker(CORPUS)
    assert facts.missing("Selon M. Martin, 45 % des salariés de Marseille sont insatisfaits depuis 2022.") == [
        "45", "2022", "Martin", "Marseille"]
    # 120 n'est pas retrouvé dans 1 200, ni 20 dans 2024
    assert facts.missing("Soit 120 personnes, 20 de plus.") == ["120", "20"]


def test_points_et_resumes_marques_a_verifier():
    data = {"title": "Étude", "brief": "Satisfaction de 3,5 sur 5, et 80 % d'adhésion.", "themes": [{
        "title": "Satisfaction", "summary": "Douze participants à Lyon.", "nuance": "Sauf à Toulouse.",
        "points": [{"lead": "Note de 3,5 sur 5", "body": "", "sources": []},
                   {"lead": "Hausse de 15 points", "body": "Constatée par M. Martin.", "sources": []}],
    }]}
    result = normalize_themes(data, ["cr.txt"], QuoteChecker(CORPUS), FactChecker(CORPUS, ["cr.txt"]))
    theme = result["themes"][0]
    assert "unverified" not in theme["points"][0]
    assert theme["points"][1]["unverified"] == ["15", "Martin"]
    assert theme["unverified"] == ["Toulouse"]
    assert result["brief_unverified"] == ["80"]
    assert result["stats"]["unverified"] == 2
    # Sans contrôleur (anciens appels) : rien n'est marqué
    plain = normalize_themes(data, ["cr.txt"], QuoteChecker(CORPUS))
    assert "unverified" not in plain["themes"][0]["points"][1] and "brief_unverified" not in plain
    assert fact_note(["15", "Martin"]) == "_À vérifier, introuvables dans les documents : 15, Martin_"


def test_consignes_de_longueur_sans_pousser_a_inventer():
    assert "maximums, jamais des objectifs" in prompts.BASE_RULES
    assert "s'il y en a un dans le corpus" in prompts.LEVEL_GUIDANCE["detail"]
    assert "s'il y en a" in prompts.LEVEL_GUIDANCE["deep"]
    assert "avec exemples" not in prompts.THEMES_SCHEMA


def _spec(kind="openai", local=False, ctx=128_000):
    base = "http://localhost:11434/v1" if local else "https://llm.entreprise.fr/v1"
    prov = svc.ProviderConf("T", kind, "T", "", base, "", ctx, ("mistral-small",), local=local)
    return svc.ModelSpec("T:mistral-small", "mistral-small", prov, "", 3, 3, 3, "balanced")


def test_passerelle_requetes_plafonnees(monkeypatch):
    monkeypatch.setattr(svc.settings, "GATEWAY_MAX_REQUEST_TOKENS", 48_000)
    monkeypatch.setattr(svc.settings, "MAX_REQUEST_TOKENS", 0)
    assert batch_pipeline.window_tokens(_spec()) == 48_000  # Mistral via une passerelle compatible OpenAI
    assert batch_pipeline.window_tokens(_spec(kind="anthropic", ctx=200_000)) == 200_000
    # Un document de ≈ 60 000 tokens n'est plus lu d'un bloc par Mistral : analyse par lots
    assert batch_pipeline.needs_batches(_spec(), "x" * 200_000)
    monkeypatch.setattr(svc.settings, "GATEWAY_MAX_REQUEST_TOKENS", 0)
    assert batch_pipeline.window_tokens(_spec()) == 128_000


def test_passages_trop_longs_signales():
    doc = svc.StoredDocument("d", "cr.txt", ".txt", 0, "", 1, [
        svc.AnchoredTextBlock("cr.txt", f"L{i}", f"L{i}: " + "x" * 500) for i in range(1, 5)])
    analysis = svc.Analysis(id="p", mode="global", level="detail", model_id="T:m", language="fr", cite=True,
                            documents=[doc], created_at=datetime.now())
    items = [batch_pipeline.Item(f"e{i}", "fait", f"Info {i}", "cr.txt", f"L{i}") for i in range(1, 5)]
    text, complete = batch_pipeline._passages_fit(analysis, items, 10_000)
    assert complete and text.count("L") >= 4
    text, complete = batch_pipeline._passages_fit(analysis, items, 1_200)
    assert not complete


def test_suite_de_reponse_hors_fenetre_refusee(monkeypatch):
    """Ollama : la suite renverrait le document et 16 000 tokens de réponse, au-delà de sa fenêtre."""
    def handler(request):
        events = [{"choices": [{"delta": {"content": " ".join(f"mot{i}" for i in range(400))}}]},
                  {"choices": [{"delta": {}, "finish_reason": "length"}]}]
        body = "".join(f"data: {json.dumps(e)}\n\n" for e in events) + "data: [DONE]\n\n"
        return httpx.Response(200, text=body, headers={"content-type": "text/event-stream"})

    monkeypatch.setattr(llm_client, "_CLIENTS", {"default": httpx.AsyncClient(transport=httpx.MockTransport(handler))})
    monkeypatch.setattr(svc.settings, "LOCAL_MAX_REQUEST_TOKENS", 32_000)
    spec = _spec(local=True)
    with pytest.raises(ResponseTooLong):
        asyncio.run(svc._complete(spec, "Consigne", "Corpus " + "y" * 60_000, want_json=False))
    assert svc._room_to_continue(spec, [{"role": "user", "content": "court"}], "x" * 2000)


# ---------------------------------------------------------------------------
# Contrôles par source, oublis, extraction, relecture de fidélité, synthèse de dossier
# ---------------------------------------------------------------------------

from app.services import folder_service, review_service, source_lookup, vision_service  # noqa: E402


def _txt_doc(name, lines, doc_id=None):
    content = "\n".join(f"L{i}: {t}" for i, t in enumerate(lines, start=1))
    doc = svc.StoredDocument(doc_id or f"id-{name}", name, ".txt", 0, "", 1,
                             [svc.AnchoredTextBlock(name, "Lignes", content)])
    source_lookup._INDEX.pop(doc.id, None)
    return doc


def _point(lead, src, body=""):
    return {"lead": lead, "body": body, "sources": src}


def test_chiffre_pris_ailleurs_que_dans_le_passage_cite():
    lines = ["Lyon : 12 participants."] + ["Texte neutre."] * 20 + ["Marseille : 45 participants."]
    doc = _txt_doc("cr.txt", lines)
    result = {"themes": [{"title": "T", "points": [
        _point("Lyon compte 12 participants", [{"document": "cr.txt", "location": "L1"}]),
        _point("Lyon compte 45 participants", [{"document": "cr.txt", "location": "L1"}]),
        _point("Sans repère valable : 45", [{"document": "cr.txt", "location": "L99"}]),
    ]}], "stats": {}}
    svc._flag_sources(result, [doc])
    pts = result["themes"][0]["points"]
    assert "off_source" not in pts[0]
    assert pts[1]["off_source"] == ["45"]
    assert pts[2]["sources"][0]["found"] is False and "off_source" not in pts[2]
    assert result["stats"]["off_source"] == 1


def test_passage_lu_dans_une_image_signale():
    doc = svc.StoredDocument("id-scan", "scan.pdf", ".pdf", 0, "", 2, [
        svc.AnchoredTextBlock("scan.pdf", "Page 1", "Texte imprimé de la page."),
        svc.AnchoredTextBlock("scan.pdf", "Page 2", vision_service.PREFIX["scanned_page"] + "\nBudget : 30 000 euros"),
    ])
    source_lookup._INDEX.pop(doc.id, None)
    result = {"themes": [{"title": "T", "points": [
        _point("Budget", [{"document": "scan.pdf", "location": "Page 2"}]),
        _point("Texte", [{"document": "scan.pdf", "location": "Page 1"}]),
    ]}]}
    svc._flag_sources(result, [doc])
    assert result["themes"][0]["points"][0]["sources"][0]["vision"] is True
    assert "vision" not in result["themes"][0]["points"][1]["sources"][0]


def test_fin_de_document_jamais_citee():
    doc = _txt_doc("long.txt", [f"Ligne {i}" for i in range(1, 101)])
    cite = lambda loc: {"themes": [{"title": "T", "points": [  # noqa: E731
        {**_point("x", [{"document": "long.txt", "location": loc, "found": True}])}]}]}
    gaps = svc.coverage_gaps(cite("L40"), [doc])
    assert len(gaps) == 1 and "après « L40 »" in gaps[0] and "60 %" in gaps[0]
    assert svc.coverage_gaps(cite("L95"), [doc]) == []
    assert svc.coverage_gaps(cite("L5"), [_txt_doc("court.txt", ["a"] * 10)]) == []  # document court


def test_verbatim_introuvable_garde_comme_simple_propos(monkeypatch):
    doc = _txt_doc("e.txt", ["Participante : on attend toujours le badge."])
    analysis = svc.Analysis(id="x", mode="global", level="detail", model_id="T:m", language="fr", cite=True,
                            documents=[doc], created_at=datetime.now())

    async def fake(analysis, chain, prompt, user, **kw):
        return {"items": [
            {"kind": "verbatim", "text": "on attend toujours le badge", "document": "e.txt", "location": "L1"},
            {"kind": "verbatim", "text": "la direction nous a abandonnés", "document": "e.txt", "location": "L1"},
        ], "topics": []}

    monkeypatch.setattr(svc, "_call_json", fake)
    monkeypatch.setattr(batch_pipeline, "_lot_load", lambda key: None)
    monkeypatch.setattr(batch_pipeline, "_lot_save", lambda key, data: None)
    checker = QuoteChecker(doc.plain_text())
    items, _, _ = asyncio.run(batch_pipeline.extract(analysis, [_spec()], checker))
    assert [(i.kind, i.quote_check) for i in items] == [("verbatim", "exact"), ("fait", "absent")]


def test_relecture_corrige_et_retire(monkeypatch):
    doc = _txt_doc("cr.txt", ["Lyon : 12 participants satisfaits.", "Le badge arrive en retard."])
    analysis = svc.Analysis(id="rv", mode="global", level="detail", model_id="T:m", language="fr", cite=True,
                            documents=[doc], created_at=datetime.now(), review=True)
    result = {"themes": [{"title": "Accueil", "summary": "Accueil réussi.", "nuance": "", "points": [
        _point("12 participants satisfaits à Lyon", [{"document": "cr.txt", "location": "L1"}]),
        _point("Badge livré avec 3 jours de retard", [{"document": "cr.txt", "location": "L2"}]),
        _point("Les managers sont débordés", [{"document": "cr.txt", "location": "L2"}]),
    ]}], "stats": {}, "sources": [{"document": "cr.txt", "citations": 3}]}
    sent = []

    async def fake(analysis, chain, prompt, user):
        sent.append(user)
        return {"summary": "Accueil réussi.", "points": [
            {"n": 1, "verdict": "ok"}, {"n": 2, "verdict": "corrige", "lead": "Badge livré en retard", "body": ""},
            {"n": 3, "verdict": "retire"}]}

    monkeypatch.setattr(batch_pipeline, "_cached_call_json", fake)
    asyncio.run(review_service.review(analysis, [_spec()], result))
    theme = result["themes"][0]
    assert "L2: Le badge arrive en retard." in sent[0]
    assert [p["lead"] for p in theme["points"]] == ["12 participants satisfaits à Lyon", "Badge livré en retard"]
    assert theme["points"][1]["reviewed"] == "corrected"
    assert "1 point retiré" in theme["note"] and "Les managers sont débordés" in theme["note"]
    assert result["stats"]["points"] == 2 and result["stats"]["corrected"] == 1
    assert result["sources"][0]["citations"] == 2


def test_relecture_ne_vide_jamais_un_theme(monkeypatch):
    doc = _txt_doc("cr.txt", ["Rien."])
    analysis = svc.Analysis(id="rv2", mode="global", level="detail", model_id="T:m", language="fr", cite=True,
                            documents=[doc], created_at=datetime.now(), review=True)
    result = {"themes": [{"title": "T", "summary": "", "nuance": "", "points": [_point("A", [])]}], "stats": {}}

    async def fake(analysis, chain, prompt, user):
        return {"points": [{"n": 1, "verdict": "retire"}]}

    monkeypatch.setattr(batch_pipeline, "_cached_call_json", fake)
    asyncio.run(review_service.review(analysis, [_spec()], result))
    assert len(result["themes"][0]["points"]) == 1 and "à vérifier" in result["themes"][0]["note"]


def test_synthese_de_dossier_appuyee_sur_les_documents():
    doc = _txt_doc("cr.txt", ["Le badge arrive en retard le premier jour.", "Les tuteurs sont disponibles."], "id-dossier")
    a = svc.Analysis(id="fd", mode="global", level="detail", model_id="T:m", language="fr", cite=True,
                     documents=[doc], created_at=datetime.now(), status="done", title="Parcours",
                     result={"kind": "themes", "themes": [{"title": "Badge", "summary": "Badge en retard",
                                                           "points": [{"lead": "badge premier jour"}]}]})
    archived = svc.Analysis(id="fa", mode="global", level="detail", model_id="T:m", language="fr", cite=True,
                            documents=[], created_at=datetime.now(), status="done", archived=True,
                            result={"kind": "themes", "themes": [{"title": "Badge", "points": []}]})
    theme = {"title": "Badge du premier jour", "description": "", "analyses": [0, 1]}
    excerpts = folder_service._theme_excerpts([a, archived], theme, 20_000)
    assert list(excerpts) == [0] and "badge arrive en retard" in excerpts[0]
    docs = folder_service._docs_of([a, archived])
    folder_service._normalize_theme(theme, {
        "description": "Le badge.",
        "positions": [{"analysis": 1, "text": "Badge en retard", "sources": [
            {"document": "cr.txt", "location": "L1"}, {"document": "cr.txt", "location": "L99"}]},
            {"analysis": 1, "text": "doublon"}, {"analysis": 7, "text": "hors limites"}],
        "agreements": [{"text": "Badge en retard", "sources": [{"document": "cr.txt", "location": "L1"}]}],
        "divergences": [{"text": "Tuteurs", "analyses": [1], "sources": [{"document": "autre.txt", "location": "L1"}]}],
    }, 2, docs)
    assert theme["positions"] == [{"analysis": 0, "text": "Badge en retard",
                                   "sources": [{"document": "cr.txt", "location": "L1"}]}]
    assert theme["divergences"][0]["sources"] == []
    md = folder_service.to_markdown("Projet", {"analysis_titles": ["Parcours", "Archivée"], "themes": [theme],
                                               "agreements": ["Badge en retard"],
                                               "agreement_sources": [[{"document": "cr.txt", "location": "L1"}]]})
    assert "- **Parcours** : Badge en retard _[cr.txt L1]_" in md and "- Badge en retard _[cr.txt L1]_" in md


def test_synthese_de_dossier_courte():
    analyses = [svc.Analysis(id=f"c{i}", mode="global", level="detail", model_id="T:m", language="fr", cite=True,
                             documents=[], created_at=datetime.now(), status="done", result={"themes": []})
                for i in range(3)]
    out = folder_service._normalize_plan({
        "themes": [{"title": f"Seul {k}", "analyses": [1]} for k in range(3)]
        + [{"title": f"Partagé {k}", "analyses": [1, 2]} for k in range(10)],
        "recommendations": [{"title": f"Reco {k}", "analyses": [1]} for k in range(8)],
    }, analyses)
    assert [t["title"] for t in out["themes"]] == [f"Partagé {k}" for k in range(8)]
    assert len(out["recommendations"]) == 5
    few = folder_service._normalize_plan({"themes": [{"title": "Partagé", "analyses": [1, 2]}, {"title": "Seul A", "analyses": [1]},
                                                     {"title": "Seul B", "analyses": [2]}, {"title": "Seul C", "analyses": [3]}]},
                                         analyses)
    assert [t["title"] for t in few["themes"]] == ["Partagé", "Seul A", "Seul B"]
    # Accords et divergences : un de chaque thème tour à tour, sans doublon, 4 au plus
    per_theme = [[{"text": f"T{t} accord {k}"} for k in range(3)] for t in range(3)] + [[{"text": "T0 ACCORD 0"}]]
    picked = folder_service._round_robin(per_theme, folder_service.MAX_AGREEMENTS)
    assert [x["text"] for x in picked] == ["T0 accord 0", "T1 accord 0", "T2 accord 0", "T0 accord 1"]
    assert "3 à 8" in folder_service.PLAN_PROMPT


def test_synthese_de_dossier_rubriques_adaptees():
    analyses = [svc.Analysis(id=f"r{i}", mode="global", level="detail", model_id="T:m", language="fr", cite=True,
                             documents=[], created_at=datetime.now(), status="done", result={"themes": []})
                for i in range(3)]
    out = folder_service._normalize_plan({
        "summary": "Résumé.",
        "themes": [{"title": "Accès", "analyses": [1, 2, 3]}],
        "specifics": [{"analysis": 2, "text": "Seule à parler des aidants."}, {"analysis": 2, "text": "Doublon"},
                      {"analysis": 9, "text": "Analyse inexistante"}, {"analysis": 1, "text": "Interroge 40 agents."}],
        "key_figures": [{"text": f"{k} %", "analysis": 1} for k in range(10)],
        "open_questions": ["Quel budget ?", ""],
    }, analyses)
    # Une ligne par analyse, dans l'ordre, sans doublon ni analyse inconnue
    assert out["specifics"] == [{"analysis": 0, "text": "Interroge 40 agents."},
                                {"analysis": 1, "text": "Seule à parler des aidants."}]
    assert len(out["key_figures"]) == folder_service.MAX_FIGURES and out["key_figures"][0]["analyses"] == [0]
    assert out["open_questions"] == ["Quel budget ?"]
    # Rubriques non justifiées : vides, donc absentes de l'export
    assert out["evolution"] == [] and out["recommendations"] == []
    result = {**out, "agreements": [], "divergences": []}
    folder_service._flag_facts(result, FactChecker("Interroge 40 agents. 0 % 1 %", []))
    assert result["specifics"][0].get("unverified") is None
    assert "unverified" not in result["key_figures"][0] and result["key_figures"][2].get("unverified")
    md = folder_service.to_markdown("Dossier", {**result, "analysis_titles": ["A", "B", "C"]})
    assert "## Ce que chaque analyse apporte en propre" in md and "**B** : Seule à parler des aidants." in md
    assert "## Chiffres clés" in md and "## Questions ouvertes" in md
    assert "## Évolution dans le temps" not in md and "## Recommandations" not in md and "## Divergences" not in md


def test_synthese_de_dossier_modele_choisi(monkeypatch):
    analyses = [svc.Analysis(id=f"m{i}", mode="global", level="detail", model_id="T:m", language="fr", cite=True,
                             documents=[], created_at=datetime.now(), status="done", result={"themes": []}, folder_id="fm")
                for i in range(2)]
    for a in analyses:
        svc.ANALYSES[a.id] = a
    try:
        with pytest.raises(svc.AnalysisError):
            folder_service.start_synthesis("fm", "INCONNU:modele")
    finally:
        for a in analyses:
            svc.ANALYSES.pop(a.id, None)
