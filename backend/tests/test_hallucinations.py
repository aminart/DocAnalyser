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
