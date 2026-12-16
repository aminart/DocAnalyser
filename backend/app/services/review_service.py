"""Relecture de fidélité (option au lancement) : chaque point de la synthèse relu face à ses passages d'origine.

Le modèle reçoit, thème par thème, le résumé et les points avec les passages qu'ils citent (ou, sans source, les
passages trouvés par recherche de mots-clés). Pour chaque point, il répond « ok », « corrige » (réécrit avec les
seules informations des passages) ou « retire » (rien dans les passages ne l'appuie). Les points retirés restent
visibles dans la remarque du thème. En cas d'échec d'un appel, le thème est laissé tel quel.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import TYPE_CHECKING, Any

from app.services import analysis_service as svc
from app.services import batch_pipeline, qa_service, source_lookup
from app.services.normalize import FactChecker

if TYPE_CHECKING:
    from app.services.analysis_service import Analysis, ModelSpec, StoredDocument

logger = logging.getLogger("analyse")

CONTEXT = 2  # lignes autour du repère cité
SEARCH_CHARS = 1_500  # passages cherchés pour un point sans source
REVIEW_SHARE = 0.6  # part de la fenêtre pour un paquet de points et leurs passages

PROMPT = """Tu es relecteur chargé de la fidélité d'une synthèse documentaire. Pour chaque point numéroté, compare-le
aux passages d'origine qui l'accompagnent, et à eux seuls.

- « ok » : tout ce que dit le point (faits, chiffres, noms, dates, attributions) figure dans ses passages.
- « corrige » : le point est juste dans l'ensemble, mais un détail n'est pas dans les passages ou les déforme
  (chiffre, nom, date, personne ou lieu concerné, généralisation abusive). Réécris « lead » et « body » avec les
  seules informations des passages, en gardant la même langue et à peu près la même longueur, sans rien ajouter.
- « retire » : rien dans les passages n'appuie l'idée du point.
En cas de doute, préfère « ok » à « retire » : une reformulation fidèle est correcte.

Relis aussi le résumé du thème quand il est fourni : renvoie-le corrigé s'il contient une information absente des
points ou des passages, sinon renvoie-le tel quel.

Réponds uniquement avec un objet JSON :
{"summary": "résumé du thème (tel quel ou corrigé ; chaîne vide s'il n'est pas fourni)",
 "points": [{"n": 1, "verdict": "ok | corrige | retire", "lead": "seulement si corrige", "body": "seulement si corrige"}]}"""


def _cited_text(point: dict[str, Any], by_name: dict[str, "StoredDocument"]) -> str:
    out = []
    for src in point["sources"]:
        doc = by_name.get(src["document"])
        idx = source_lookup.resolve(doc, src["location"]) if doc and src["location"] else []
        if not idx:
            continue
        lines = source_lookup.doc_lines(doc)
        lo, hi = max(0, min(idx) - CONTEXT), min(len(lines), max(idx) + CONTEXT + 1)
        out.append(f"[{doc.name} | {src['location']}]\n" + "\n".join(f"{ln.ref}: {ln.text}" for ln in lines[lo:hi]))
    return "\n".join(out)


def _passages(point: dict[str, Any], analysis: "Analysis", by_name: dict[str, "StoredDocument"]) -> str:
    """Passages cités par le point ; sans source retrouvée, les passages les plus proches de son texte."""
    cited = _cited_text(point, by_name)
    if cited:
        return cited
    index = qa_service.index_for(analysis.documents)
    found = qa_service.select_passages(index, qa_service.query_terms(f"{point['lead']} {point['body']}", []),
                                       SEARCH_CHARS)
    return "\n".join(p.segment() for p in found)


def _packs(blocks: list[str], budget: int) -> list[list[int]]:
    """Points regroupés par paquets dont le texte tient dans budget caractères (au moins un point par paquet)."""
    packs: list[list[int]] = [[]]
    size = 0
    for i, b in enumerate(blocks):
        if packs[-1] and size + len(b) > budget:
            packs.append([])
            size = 0
        packs[-1].append(i)
        size += len(b)
    return packs


async def _review_theme(analysis: "Analysis", chain: list["ModelSpec"], theme: dict[str, Any],
                        by_name: dict[str, "StoredDocument"], facts: FactChecker) -> None:
    points = theme["points"]
    if not points:
        return
    blocks = [f"Point {k}. {p['lead']}" + (f" — {p['body']}" if p["body"] else "")
              + f"\nPassages d'origine :\n{_passages(p, analysis, by_name) or '(aucun passage retrouvé)'}"
              for k, p in enumerate(points, start=1)]
    budget = int(batch_pipeline.budget_chars(chain[0], analysis.context_cap) * REVIEW_SHARE)
    verdicts: dict[int, dict[str, Any]] = {}
    for n, pack in enumerate(_packs(blocks, budget)):
        user = (f"Thème : {theme['title']}\n" + (f"Résumé du thème : {theme['summary']}\n" if n == 0 else "")
                + "\n\n" + "\n\n".join(blocks[i] for i in pack))
        try:
            out = await batch_pipeline._cached_call_json(analysis, chain, PROMPT, user)
        except svc.AnalysisError as exc:
            if isinstance(exc, svc.SettingsProblem):
                raise
            logger.warning("Relecture du thème « %s » non faite (%s)", theme["title"], exc)
            continue
        if n == 0 and svc._s(out.get("summary")):
            summary = svc._s(out.get("summary"))
            if summary != theme["summary"]:
                theme["summary"] = summary
                theme.pop("unverified", None)
                if missing := facts.missing(f"{summary}. {theme['nuance']}"):
                    theme["unverified"] = missing
        for v in out.get("points") or []:
            try:
                k = int(v.get("n")) - 1
            except (TypeError, ValueError, AttributeError):
                continue
            if k in pack:
                verdicts[k] = v

    kept, removed = [], []
    for k, p in enumerate(points):
        v = verdicts.get(k) or {}
        verdict = svc._s(v.get("verdict")).lower()
        if verdict.startswith("retir"):
            removed.append(p)
            continue
        if verdict.startswith("corrig") and svc._s(v.get("lead")):
            p["lead"], p["body"] = svc._s(v.get("lead")), svc._s(v.get("body"))
            p["reviewed"] = "corrected"
            p.pop("unverified", None)
            if missing := facts.missing(f"{p['lead']}. {p['body']}"):
                p["unverified"] = missing
        kept.append(p)
    if not kept:  # tout retiré : plutôt un thème mal relu qu'un thème vide ; les points restent, signalés
        theme["note"] = " ".join(x for x in (theme.get("note", ""), "La relecture de fidélité n'a trouvé aucun point "
                                             "appuyé par les documents : thème à vérifier.") if x)
        return
    theme["points"] = kept
    if removed:
        s = "s" if len(removed) > 1 else ""
        listing = " ; ".join(f"« {p['lead']} »" for p in removed)
        theme["note"] = " ".join(x for x in (theme.get("note", ""), f"{len(removed)} point{s} retiré{s} à la "
                                             f"relecture de fidélité, faute d'appui dans les documents : {listing}.") if x)


async def review(analysis: "Analysis", chain: list["ModelSpec"], result: dict[str, Any]) -> None:
    """Relit tous les thèmes de result (synthèse par thèmes) ; modifie result sur place."""
    themes = result.get("themes") or []
    if not themes:
        return
    by_name = {d.name: d for d in analysis.documents}
    facts = FactChecker("\n".join(d.plain_text() for d in analysis.documents), list(by_name))
    sem = asyncio.Semaphore(svc.concurrency(chain[0]))
    done = 0
    started = time.monotonic()

    async def one(theme: dict[str, Any]) -> None:
        nonlocal done
        async with sem:
            await _review_theme(analysis, chain, theme, by_name, facts)
        done += 1
        analysis.step_notes[4] = f"Relecture de fidélité ({done}/{len(themes)} thèmes)"
        analysis.progress = 90 + 9 * done / len(themes)
        analysis.eta_at = time.time() + (time.monotonic() - started) / done * (len(themes) - done)

    analysis.step_notes[4] = f"Relecture de fidélité (0/{len(themes)} thèmes)"
    await asyncio.gather(*(one(t) for t in themes))
    stats = result.setdefault("stats", {})
    stats["points"] = sum(len(t["points"]) for t in themes)
    stats["unverified"] = sum(1 for t in themes for x in [t, *t["points"]] if x.get("unverified"))
    stats["corrected"] = sum(1 for t in themes for p in t["points"] if p.get("reviewed") == "corrected")
    for entry in result.get("sources") or []:  # citations par document, sans les points retirés
        entry["citations"] = sum(1 for t in themes for p in t["points"] for x in p["sources"]
                                 if x["document"] == entry["document"])
