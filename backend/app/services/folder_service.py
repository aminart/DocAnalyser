"""Vue d'ensemble d'un dossier de l'historique.

1. Les chiffres du dossier et les thèmes de chaque analyse, calculés sans le modèle (instantané).
2. La synthèse croisée, à la demande : le modèle lit les synthèses des analyses terminées du dossier et en tire
   les thèmes communs, avec les analyses qui les portent, les points d'accord, les divergences et les
   recommandations réunies. Pour les analyses non archivées, des extraits des documents d'origine (trouvés par
   recherche de mots-clés, thème par thème) accompagnent les synthèses : accords et divergences citent alors leurs
   sources, vérifiées comme celles d'une analyse. Une analyse archivée n'a plus que sa synthèse.
   Elle est enregistrée avec le dossier, se refait à la demande et s'exporte comme une synthèse.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

from app.services import analysis_service as svc
from app.services import qa_service, store

if TYPE_CHECKING:
    from app.services.analysis_service import Analysis, ModelSpec

logger = logging.getLogger("analyse")

MAX_ANALYSES = 20  # au-delà, les plus récentes : la requête doit tenir dans la fenêtre du modèle
POINTS_PER_THEME = 6
# Synthèse croisée courte : au plus tant de thèmes communs, accords, divergences et recommandations
MIN_THEMES, MAX_THEMES = 3, 5
MAX_AGREEMENTS = MAX_DIVERGENCES = 4
MAX_RECOMMENDATIONS = 5
_TASKS: dict[str, asyncio.Task] = {}


def _done(folder_id: str) -> list["Analysis"]:
    return sorted((a for a in svc.ANALYSES.values() if a.folder_id == folder_id and a.status == "done" and a.result),
                  key=lambda a: a.created_at)


def _sections(a: "Analysis") -> list[dict[str, Any]]:
    """Grandes parties de la synthèse : thèmes, ou étapes d'un parcours."""
    r = a.result or {}
    if r.get("kind") == "journey":
        return [{"title": p.get("name", ""), "points": [*p.get("frictions", []), *p.get("opportunities", [])],
                 "sources": 0} for p in r.get("phases", [])]
    return [{"title": t.get("title", ""), "summary": t.get("summary", ""),
             "points": [p.get("lead", "") for p in t.get("points", [])],
             "sources": sum(len(p.get("sources", [])) for p in t.get("points", []))} for t in r.get("themes", [])]


def _actions(a: "Analysis") -> list[str]:
    r = a.result or {}
    if r.get("kind") == "journey":
        return [p.get("title", "") for p in r.get("priorities", [])]
    return [x.get("title", "") for x in r.get("actions", [])]


def overview(folder_id: str) -> dict[str, Any]:
    """Chiffres du dossier, thèmes de chaque analyse et synthèse croisée enregistrée (sans appel au modèle)."""
    analyses = _done(folder_id)
    doc_names = {d.name for a in analyses for d in a.documents}
    sections = [(a, _sections(a)) for a in analyses]
    synthesis = svc.FOLDER_SYNTHESES.get(folder_id)
    if synthesis:
        current = {a.id: a.created_at.isoformat() for a in analyses}
        used = set(synthesis.get("analysis_ids", []))
        synthesis = {**synthesis, "stale": used != set(current)}
    return {
        "analyses": [{
            "id": a.id, "title": a.title or a.mode_label, "created_at": a.created_at.isoformat(),
            "mode_label": a.mode_label, "documents": len(a.documents), "archived": a.archived,
            "sections": [s["title"] for s in secs],
        } for a, secs in sections],
        "stats": {
            "analyses": len(analyses),
            "documents": len(doc_names),
            "themes": sum(len(secs) for _, secs in sections),
            "points": sum(len(s["points"]) for _, secs in sections for s in secs),
            "sources": sum(s["sources"] for _, secs in sections for s in secs),
            "first": analyses[0].created_at.isoformat() if analyses else None,
            "last": analyses[-1].created_at.isoformat() if analyses else None,
        },
        "synthesis": synthesis,
    }


# ---------------------------------------------------------------------------
# Synthèse croisée
# ---------------------------------------------------------------------------

PROMPT = """Tu croises plusieurs analyses documentaires d'un même projet pour en faire une vue d'ensemble.
Chaque analyse est numérotée [A1], [A2]… et résumée par ses thèmes, leurs points clés et ses recommandations.
Pour la plupart des analyses, des extraits des documents d'origine suivent, chacun précédé de sa balise
[SOURCE: document | LOC: repère].

Règles :
- Ne t'appuie que sur ce qui est fourni. N'invente aucun fait, chiffre ni nom.
- Quand des extraits sont fournis, vérifie dessus ce que disent les synthèses : un accord ou une divergence que
  les extraits contredisent n'est pas retenu. Les synthèses peuvent contenir des erreurs ; les extraits font foi.
- Pour chaque accord et chaque divergence, indique dans « sources » les extraits qui l'appuient (nom exact du
  document et repère tels qu'écrits dans la balise) ; liste vide si aucun extrait n'en parle.
- Thèmes communs : 3 à 5 au plus. Regroupe largement les thèmes qui parlent de la même chose d'une analyse à
  l'autre, même formulés autrement : mieux vaut un thème large et partagé que deux thèmes voisins. Ne retiens que
  des thèmes portés par au moins deux analyses, du plus partagé au moins partagé. Intitulé de 2 à 5 mots.
- Pour chaque thème, liste les numéros des analyses qui l'abordent vraiment.
- Points d'accord (4 au plus) : les constats les plus importants partagés par plusieurs analyses.
  Divergences (4 au plus) : seulement des écarts nets, en disant qui dit quoi. Liste vide plutôt qu'un écart faible.
- Recommandations (5 au plus) : fusionne celles qui se recoupent, garde les plus citées ; indique les analyses d'où
  elles viennent.
- Concision et précision : une phrase de 25 mots au plus par élément, une seule idée. Donne le fait concret
  (chiffre, nom, lieu, échéance) tel qu'il figure dans les analyses ou les extraits, plutôt qu'une formule
  générale (« des difficultés », « un enjeu important »). Pas de redite d'une rubrique à l'autre.
- Dans la langue des analyses.

Réponds uniquement avec un objet JSON :
{"summary": "2 phrases au plus",
 "themes": [{"title": "2 à 5 mots", "description": "une phrase courte et concrète", "analyses": [1, 2]}],
 "agreements": [{"text": "...", "sources": [{"document": "...", "location": "..."}]}],
 "divergences": [{"text": "...", "analyses": [1, 3], "sources": [{"document": "...", "location": "..."}]}],
 "recommendations": [{"title": "...", "analyses": [1, 2]}]}"""


def _brief(i: int, a: "Analysis") -> str:
    r = a.result or {}
    lines = [f"[A{i}] {a.title or a.mode_label} ({a.mode_label}, {a.created_at:%d/%m/%Y})"]
    if r.get("brief"):
        lines.append(f"En bref : {r['brief']}")
    for s in _sections(a):
        lines.append(f"- Thème : {s['title']}" + (f" — {s['summary']}" if s.get("summary") else ""))
        lines += [f"  • {p}" for p in s["points"][:POINTS_PER_THEME] if p]
    actions = [x for x in _actions(a) if x]
    if actions:
        lines.append("Recommandations : " + " ; ".join(actions))
    return "\n".join(lines)


def _indexes(raw: Any, n: int) -> list[int]:
    out = []
    for x in raw if isinstance(raw, list) else []:
        try:
            k = int(str(x).lstrip("Aa"))
        except ValueError:
            continue
        if 1 <= k <= n and k - 1 not in out:
            out.append(k - 1)
    return sorted(out)


EXCERPT_CHARS = 1_500  # extraits par thème d'une analyse, au plus
MIN_EXCERPT_CHARS = 300  # en dessous (dossier très fourni), pas d'extraits : ils seraient trop maigres


def _excerpts(analyses: list["Analysis"], room: int) -> dict[int, str]:
    """Extraits des documents d'origine, par analyse non archivée : les passages les plus proches de chaque thème."""
    sized = [(i, a, _sections(a)) for i, a in enumerate(analyses) if not a.archived and any(d.blocks for d in a.documents)]
    n_sections = sum(len(secs) for _, _, secs in sized)
    if not n_sections:
        return {}
    per_section = min(EXCERPT_CHARS, room // n_sections)
    if per_section < MIN_EXCERPT_CHARS:
        return {}
    out = {}
    for i, a, secs in sized:
        index = qa_service.index_for([d for d in a.documents if d.blocks])
        seen, parts = set(), []
        for sec in secs:
            terms = qa_service.query_terms(f"{sec['title']} {sec.get('summary', '')} " + " ".join(sec["points"][:3]), [])
            for p in qa_service.select_passages(index, terms, per_section):
                if (p.document, p.location) not in seen:
                    seen.add((p.document, p.location))
                    parts.append(p.segment())
        if parts:
            out[i] = "\n".join(parts)
    return out


def _sources(raw: Any, docs: dict[str, "StoredDocument"]) -> list[dict[str, str]]:
    """Sources citées par le modèle, gardées seulement si le document et le repère existent."""
    from app.services.source_lookup import location_exists

    out = []
    for src in raw if isinstance(raw, list) else []:
        if not isinstance(src, dict):
            continue
        name = svc._match_doc(svc._s(src.get("document")), list(docs))
        loc = svc._s(src.get("location"))
        if name and loc and location_exists(docs[name], loc) and {"document": name, "location": loc} not in out:
            out.append({"document": name, "location": loc})
    return out


def _normalize(data: dict[str, Any], analyses: list["Analysis"]) -> dict[str, Any]:
    n, s = len(analyses), svc._s
    docs = {d.name: d for a in analyses if not a.archived for d in a.documents if d.blocks}
    agreements = []
    for x in data.get("agreements") or []:  # chaîne (ancien format) ou {"text", "sources"}
        text = s(x) if isinstance(x, str) else s(x.get("text")) if isinstance(x, dict) else ""
        if text:
            agreements.append((text, _sources(x.get("sources"), docs) if isinstance(x, dict) else []))
    themes = [{"title": s(t.get("title")), "description": s(t.get("description")), "analyses": _indexes(t.get("analyses"), n)}
              for t in data.get("themes") or [] if isinstance(t, dict) and s(t.get("title"))]
    if not themes:
        raise svc.AnalysisError("Le modèle n'a dégagé aucun thème commun : réessayez avec « Refaire ».")
    themes.sort(key=lambda t: -len(t["analyses"]))
    shared = [t for t in themes if len(t["analyses"]) > 1]
    # Thèmes partagés d'abord ; un thème propre à une analyse ne complète que si les partagés sont trop peu nombreux
    themes = (shared + [t for t in themes if len(t["analyses"]) <= 1][:max(0, MIN_THEMES - len(shared))])[:MAX_THEMES]
    return {
        "summary": s(data.get("summary")),
        "themes": themes,
        "agreements": [text for text, _ in agreements][:MAX_AGREEMENTS],
        # Sources de chaque point d'accord, dans le même ordre (liste vide : aucun extrait cité)
        "agreement_sources": [srcs for _, srcs in agreements][:MAX_AGREEMENTS],
        "divergences": [{"text": s(d.get("text")), "analyses": _indexes(d.get("analyses"), n),
                         "sources": _sources(d.get("sources"), docs)}
                        for d in data.get("divergences") or [] if isinstance(d, dict) and s(d.get("text"))][:MAX_DIVERGENCES],
        "recommendations": [{"title": s(r.get("title")), "analyses": _indexes(r.get("analyses"), n)}
                            for r in data.get("recommendations") or [] if isinstance(r, dict) and s(r.get("title"))]
                           [:MAX_RECOMMENDATIONS],
    }


def start_synthesis(folder_id: str) -> dict[str, Any]:
    analyses = _done(folder_id)[-MAX_ANALYSES:]
    if len(analyses) < 2:
        raise svc.AnalysisError("Il faut au moins deux analyses terminées dans le dossier pour les croiser.")
    current = svc.FOLDER_SYNTHESES.get(folder_id) or {}
    if current.get("status") == "running":
        raise svc.AnalysisError("La synthèse du dossier est déjà en cours.")
    spec = qa_service._folder_model(analyses)
    synthesis = {**current, "status": "running", "error": None, "model_name": spec.name}
    svc.FOLDER_SYNTHESES[folder_id] = synthesis
    _TASKS[folder_id] = asyncio.create_task(_run(folder_id, analyses, synthesis, spec))
    return synthesis


async def _run(folder_id: str, analyses: list["Analysis"], synthesis: dict[str, Any], spec: "ModelSpec") -> None:
    from app.services.batch_pipeline import budget_chars

    briefs = [_brief(i, a) for i, a in enumerate(analyses, start=1)]
    room = budget_chars(spec) - sum(map(len, briefs)) - len(PROMPT)
    excerpts = _excerpts(analyses, room)
    user = "\n\n".join(b + (f"\nExtraits des documents de [A{i + 1}] :\n{excerpts[i]}" if i in excerpts else "")
                       for i, b in enumerate(briefs))
    try:
        raw, used = await qa_service._complete(svc.fallback_chain(spec), PROMPT, user, want_json=True)
        result = _normalize(svc._parse_json(raw), analyses)
        synthesis.clear()
        synthesis.update({
            "status": "done", "error": None, "model_name": used.name,
            "created_at": datetime.now(timezone.utc).isoformat(),
            "analysis_ids": [a.id for a in analyses],
            "analysis_titles": [a.title or a.mode_label for a in analyses],
            **result,
        })
    except asyncio.CancelledError:
        synthesis.update(status="failed", error="Synthèse annulée.")
    except svc.AnalysisError as exc:
        synthesis.update(status="failed", error=str(exc))
    except Exception as exc:  # noqa: BLE001 : erreur inattendue, affichée telle quelle
        logger.exception("Synthèse de dossier : erreur inattendue")
        synthesis.update(status="failed", error=f"Erreur inattendue : {str(exc)[:300]}")
    finally:
        _TASKS.pop(folder_id, None)
        if folder_id in svc.FOLDERS:
            store.save_folder_synthesis(folder_id, synthesis)


def to_markdown(folder_name: str, synthesis: dict[str, Any]) -> str:
    """Synthèse croisée en Markdown, pour les exports (Word, PDF, page web, Markdown)."""
    titles = synthesis.get("analysis_titles", [])

    def names(idx: list[int]) -> str:
        return ", ".join(titles[i] for i in idx if i < len(titles))

    out = [f"_Synthèse croisée de {len(titles)} analyses du dossier « {folder_name} »_", ""]
    if synthesis.get("summary"):
        out += [synthesis["summary"], ""]
    out += ["## Thèmes communs", ""]
    for t in synthesis.get("themes", []):
        out.append(f"- **{t['title']}**" + (f" : {t['description']}" if t.get("description") else "")
                   + (f" _({names(t['analyses'])})_" if t.get("analyses") else ""))
    def cites(srcs: list[dict[str, str]] | None) -> str:
        listing = "; ".join(f"{x['document']} {x['location']}" for x in srcs or [])
        return f" _[{listing}]_" if listing else ""

    if synthesis.get("agreements"):
        found = synthesis.get("agreement_sources") or []
        out += ["", "## Points d'accord", ""] + [f"- {x}" + cites(found[k] if k < len(found) else None)
                                                  for k, x in enumerate(synthesis["agreements"])]
    if synthesis.get("divergences"):
        out += ["", "## Divergences", ""] + [
            f"- {d['text']}" + (f" _({names(d['analyses'])})_" if d.get("analyses") else "") + cites(d.get("sources"))
            for d in synthesis["divergences"]]
    if synthesis.get("recommendations"):
        out += ["", "## Recommandations réunies", ""] + [
            f"{i}. {r['title']}" + (f" _({names(r['analyses'])})_" if r.get("analyses") else "")
            for i, r in enumerate(synthesis["recommendations"], start=1)]
    out += ["", "## Analyses croisées", ""] + [f"- {t}" for t in titles]
    return "\n".join(out) + "\n"
