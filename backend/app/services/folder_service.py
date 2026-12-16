"""Vue d'ensemble d'un dossier de l'historique.

1. Les chiffres du dossier et les thèmes de chaque analyse, calculés sans le modèle (instantané).
2. La synthèse croisée, à la demande, en deux temps : le modèle lit les synthèses des analyses terminées et choisit
   3 à 5 thèmes communs, le résumé et les recommandations réunies ; puis chaque thème est rédigé à part, avec les
   synthèses des analyses concernées et des extraits de leurs documents d'origine (recherche par mots-clés ; une
   analyse archivée n'a plus que sa synthèse) : ce que dit chaque analyse, accords et divergences, avec leurs
   sources vérifiées. Les chiffres et noms introuvables dans le dossier sont signalés « à vérifier ».
   Le modèle se choisit au lancement (par défaut celui de l'analyse la plus récente).
   Elle est enregistrée avec le dossier, se refait à la demande et s'exporte comme une synthèse.
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

from app.services import analysis_service as svc
from app.services import qa_service, store
from app.services.normalize import FactChecker
from app.services.report_markdown import fact_note

if TYPE_CHECKING:
    from app.services.analysis_service import Analysis, ModelSpec

logger = logging.getLogger("analyse")

MAX_ANALYSES = 20  # au-delà, les plus récentes : la requête doit tenir dans la fenêtre du modèle
POINTS_PER_THEME = 6
# Synthèse croisée courte : au plus tant de thèmes communs, accords, divergences et recommandations
MIN_THEMES, MAX_THEMES = 3, 8
MAX_AGREEMENTS = MAX_DIVERGENCES = 4
MAX_RECOMMENDATIONS = 5
MAX_FIGURES, MAX_QUESTIONS, MAX_EVOLUTION = 6, 4, 4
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


_ARTICLES = {"le", "la", "les", "l", "un", "une", "des", "du", "de", "d", "the", "a", "an", "of"}


def _subject_key(title: str) -> str:
    """Intitulé de thème ramené à ses mots (sans accents, articles ni ponctuation) pour compter les répétitions."""
    import re
    import unicodedata
    text = "".join(c for c in unicodedata.normalize("NFKD", title.lower()) if not unicodedata.combining(c))
    return " ".join(w for w in re.split(r"[^a-z0-9]+", text) if w and w not in _ARTICLES)


def _subjects(sections: list[tuple["Analysis", list[dict[str, Any]]]]) -> list[dict[str, Any]]:
    """Thèmes que plusieurs analyses ont titrés de la même façon (sans IA) ; vide si aucun ne se répète."""
    groups: dict[str, dict[str, Any]] = {}
    for a, secs in sections:
        for s in secs:
            key = _subject_key(s["title"])
            if key:
                g = groups.setdefault(key, {"title": s["title"], "ids": set()})
                g["ids"].add(a.id)
    shared = [{"title": g["title"], "analyses": len(g["ids"])} for g in groups.values() if len(g["ids"]) > 1]
    return sorted(shared, key=lambda x: (-x["analyses"], x["title"].lower()))[:10]


def _reliability(analyses: list["Analysis"]) -> dict[str, int]:
    """Points clés des synthèses (hors parcours) : sourcés, à vérifier (fait introuvable ou hors du passage cité), sans source."""
    out = {"points": 0, "sourced": 0, "unverified": 0, "no_source": 0}
    for a in analyses:
        r = a.result or {}
        if r.get("kind") == "journey":
            continue
        for t in r.get("themes", []):
            for p in t.get("points", []):
                out["points"] += 1
                if p.get("unverified") or p.get("off_source"):
                    out["unverified"] += 1
                elif p.get("sources"):
                    out["sourced"] += 1
                else:
                    out["no_source"] += 1
    return out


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
        "reliability": _reliability(analyses),
        "subjects": _subjects(sections),
        "synthesis": synthesis,
    }


# ---------------------------------------------------------------------------
# Synthèse croisée
# ---------------------------------------------------------------------------

PLAN_PROMPT = """Tu croises plusieurs analyses documentaires d'un même projet pour en faire une vue d'ensemble
représentative de leur contenu. Chaque analyse est numérotée [A1], [A2]… et résumée par ses thèmes, leurs points
clés et ses recommandations. Première étape : le résumé, les thèmes communs, ce que chaque analyse apporte en propre
et les rubriques facultatives. Chaque thème commun sera ensuite rédigé à part, avec des extraits des documents.

Règles :
- Ne t'appuie que sur ce qui est fourni. N'invente aucun fait, chiffre ni nom.
- Thèmes communs : 3 à 8. Regroupe les thèmes qui parlent de la même chose d'une analyse à l'autre, même formulés
  autrement : mieux vaut un thème large et partagé que deux thèmes voisins. Ne retiens que des thèmes portés par au
  moins deux analyses, du plus partagé au moins partagé. Intitulé de 2 à 5 mots. Pour chaque thème, liste les
  numéros des analyses qui l'abordent vraiment.
- « specifics » : pour chaque analyse, ce qu'elle seule apporte d'important (un constat, un chiffre, un public, un
  sujet absent des autres), en une phrase. Omets une analyse qui n'apporte rien de propre.
- Rubriques facultatives : ne les remplis que si les analyses les justifient vraiment, sinon liste vide. Une
  rubrique vide vaut mieux qu'une rubrique remplie de généralités.
  « recommendations » (5 au plus) : seulement les recommandations, demandes ou décisions présentes dans les
  analyses ; fusionne celles qui se recoupent.
  « key_figures » (6 au plus) : les chiffres les plus parlants, recopiés tels quels, avec l'analyse qui les donne.
  « open_questions » (4 au plus) : ce que les analyses laissent explicitement sans réponse ou à approfondir.
  « evolution » (4 au plus) : seulement si les analyses sont des vagues successives sur le même sujet (dates
  différentes) : ce qui s'améliore, se dégrade ou apparaît d'une vague à l'autre.
- Concision et précision : une phrase de 25 mots au plus par élément, une seule idée, avec le fait concret (chiffre,
  nom, lieu, échéance) plutôt qu'une formule générale (« des difficultés », « un enjeu important »).
- Dans la langue des analyses.

Réponds uniquement avec un objet JSON :
{"summary": "2 phrases au plus",
 "themes": [{"title": "2 à 5 mots", "description": "une phrase courte et concrète", "analyses": [1, 2]}],
 "specifics": [{"analysis": 1, "text": "..."}],
 "recommendations": [{"title": "...", "analyses": [1, 2]}],
 "key_figures": [{"text": "...", "analysis": 1}],
 "open_questions": ["..."],
 "evolution": ["..."]}"""

THEME_PROMPT = """Tu rédiges un thème commun de la vue d'ensemble de plusieurs analyses documentaires d'un même projet.
Tu reçois le thème, la synthèse des analyses concernées ([A1], [A2]…) et, pour la plupart, des extraits de leurs
documents d'origine, chacun précédé de sa balise [SOURCE: document | LOC: repère].

Règles :
- Ne t'appuie que sur ce qui est fourni. N'invente aucun fait, chiffre ni nom. Les synthèses peuvent contenir des
  erreurs : quand des extraits sont fournis, ils font foi.
- « positions » : pour chaque analyse concernée, ce qu'elle dit de ce thème, en une phrase de 25 mots au plus, avec
  le fait concret (chiffre, nom, lieu, échéance). Si elle n'en dit rien de précis, ne la mets pas.
- Points d'accord (2 au plus) et divergences (2 au plus) : facultatifs, liste vide s'il n'y en a pas. Un accord
  est un constat que plusieurs analyses font ensemble sur ce thème ; une divergence, un écart net entre analyses,
  en disant qui dit quoi. Liste vide plutôt qu'un accord évident ou un écart faible.
- « sources » : les extraits qui appuient l'élément (nom exact du document et repère tels qu'écrits dans la balise) ;
  liste vide si aucun extrait n'en parle.
- Dans la langue des analyses.

Réponds uniquement avec un objet JSON :
{"description": "une ou deux phrases sur ce que le thème recouvre",
 "positions": [{"analysis": 1, "text": "...", "sources": [{"document": "...", "location": "..."}]}],
 "agreements": [{"text": "...", "sources": [{"document": "...", "location": "..."}]}],
 "divergences": [{"text": "...", "analyses": [1, 3], "sources": [{"document": "...", "location": "..."}]}]}"""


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


EXCERPT_CHARS = 2_500  # extraits d'une analyse pour un thème commun, au plus
MIN_EXCERPT_CHARS = 300  # en dessous, pas d'extraits : ils seraient trop maigres
THEME_CONTEXT_SHARE = 0.6  # part de la fenêtre pour les synthèses et extraits d'un thème


def _has_docs(a: "Analysis") -> bool:
    return not a.archived and any(d.blocks for d in a.documents)


def _theme_excerpts(analyses: list["Analysis"], theme: dict[str, Any], room: int) -> dict[int, str]:
    """Extraits des documents d'origine de chaque analyse concernée (non archivée), les plus proches du thème."""
    concerned = [i for i in theme["analyses"] if i < len(analyses) and _has_docs(analyses[i])]
    if not concerned:
        return {}
    per_analysis = min(EXCERPT_CHARS, room // len(concerned))
    if per_analysis < MIN_EXCERPT_CHARS:
        return {}
    out = {}
    for i in concerned:
        a = analyses[i]
        index = qa_service.index_for([d for d in a.documents if d.blocks])
        # Le thème commun, et les thèmes de l'analyse qui en parlent (mêmes mots dans l'intitulé)
        words = set(qa_service.tokens(f"{theme['title']} {theme.get('description', '')}"))
        near = [sec for sec in _sections(a) if words & set(qa_service.tokens(sec["title"]))]
        text = f"{theme['title']} {theme.get('description', '')} " + " ".join(
            f"{sec['title']} " + " ".join(sec["points"][:3]) for sec in near)
        found = qa_service.select_passages(index, qa_service.query_terms(text, []), per_analysis)
        if found:
            out[i] = "\n".join(p.segment() for p in found)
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


def _docs_of(analyses: list["Analysis"]) -> dict[str, "StoredDocument"]:
    return {d.name: d for a in analyses if _has_docs(a) for d in a.documents if d.blocks}


def _normalize_plan(data: dict[str, Any], analyses: list["Analysis"]) -> dict[str, Any]:
    """Plan de la première étape : thèmes communs (3 à 8, partagés d'abord), résumé, apports propres et rubriques facultatives."""
    n, s = len(analyses), svc._s
    themes = [{"title": s(t.get("title")), "description": s(t.get("description")), "analyses": _indexes(t.get("analyses"), n)}
              for t in data.get("themes") or [] if isinstance(t, dict) and s(t.get("title"))]
    if not themes:
        raise svc.AnalysisError("Le modèle n'a dégagé aucun thème commun : réessayez avec « Refaire ».")
    themes.sort(key=lambda t: -len(t["analyses"]))
    shared = [t for t in themes if len(t["analyses"]) > 1]
    # Thèmes partagés d'abord ; un thème propre à une analyse ne complète que si les partagés sont trop peu nombreux
    themes = (shared + [t for t in themes if len(t["analyses"]) <= 1][:max(0, MIN_THEMES - len(shared))])[:MAX_THEMES]
    specifics, seen = [], set()
    for x in data.get("specifics") or []:
        idx = _indexes([x.get("analysis")], n) if isinstance(x, dict) else []
        if idx and idx[0] not in seen and s(x.get("text")):
            seen.add(idx[0])
            specifics.append({"analysis": idx[0], "text": s(x["text"])})

    def strings(key: str, limit: int) -> list[str]:
        return [s(x) for x in data.get(key) or [] if s(x)][:limit]

    return {
        "summary": s(data.get("summary")),
        "themes": themes,
        # Ce que chaque analyse apporte en propre (une ligne par analyse, absente si rien de propre)
        "specifics": sorted(specifics, key=lambda x: x["analysis"]),
        # Rubriques facultatives : vides quand les analyses ne les justifient pas
        "key_figures": [{"text": s(f.get("text")), "analyses": _indexes([f.get("analysis")], n)}
                        for f in data.get("key_figures") or [] if isinstance(f, dict) and s(f.get("text"))][:MAX_FIGURES],
        "open_questions": strings("open_questions", MAX_QUESTIONS),
        "evolution": strings("evolution", MAX_EVOLUTION),
        "recommendations": [{"title": s(r.get("title")), "analyses": _indexes(r.get("analyses"), n)}
                            for r in data.get("recommendations") or [] if isinstance(r, dict) and s(r.get("title"))]
                           [:MAX_RECOMMENDATIONS],
    }


def _normalize_theme(theme: dict[str, Any], data: dict[str, Any], n: int, docs: dict[str, "StoredDocument"]) -> None:
    """Complète un thème commun avec sa rédaction : positions par analyse, accords, divergences (modifie theme)."""
    s = svc._s
    if s(data.get("description")):
        theme["description"] = s(data["description"])
    positions, seen = [], set()
    for p in data.get("positions") or []:
        if not isinstance(p, dict) or not s(p.get("text")):
            continue
        idx = _indexes([p.get("analysis")], n)
        if idx and idx[0] not in seen:
            seen.add(idx[0])
            positions.append({"analysis": idx[0], "text": s(p["text"]), "sources": _sources(p.get("sources"), docs)})
    theme["positions"] = sorted(positions, key=lambda p: p["analysis"])
    theme["analyses"] = sorted(set(theme["analyses"]) | seen)
    theme["agreements"] = [{"text": s(x.get("text")), "sources": _sources(x.get("sources"), docs)}
                           for x in data.get("agreements") or [] if isinstance(x, dict) and s(x.get("text"))][:2]
    theme["divergences"] = [{"text": s(d.get("text")), "analyses": _indexes(d.get("analyses"), n),
                             "sources": _sources(d.get("sources"), docs)}
                            for d in data.get("divergences") or [] if isinstance(d, dict) and s(d.get("text"))][:2]


def _round_robin(lists: list[list[dict[str, Any]]], limit: int) -> list[dict[str, Any]]:
    """Un élément de chaque thème tour à tour (sans doublon), jusqu'à limit : chaque thème est représenté."""
    out, texts = [], set()
    for k in range(max((len(x) for x in lists), default=0)):
        for items in lists:
            if k < len(items) and items[k]["text"].lower() not in texts and len(out) < limit:
                texts.add(items[k]["text"].lower())
                out.append(items[k])
    return out


def _flag_facts(result: dict[str, Any], facts: FactChecker) -> None:
    """Chiffres et noms propres introuvables dans les synthèses et documents du dossier : « unverified »."""
    def mark(item: dict[str, Any], *keys: str) -> None:
        item.pop("unverified", None)
        if missing := facts.missing(". ".join(item.get(k, "") for k in keys)):
            item["unverified"] = missing

    result.pop("summary_unverified", None)
    if missing := facts.missing(result.get("summary", "")):
        result["summary_unverified"] = missing
    for t in result.get("themes", []):
        mark(t, "description")
        for p in t.get("positions", []):
            mark(p, "text")
    for d in result.get("divergences", []):
        mark(d, "text")
    for r in result.get("recommendations", []):
        mark(r, "title")
    for x in result.get("specifics", []) + result.get("key_figures", []):
        mark(x, "text")
    for key in ("open_questions", "evolution"):
        result[f"{key}_unverified"] = [facts.missing(x) for x in result.get(key, [])]
    result["agreement_unverified"] = [facts.missing(a) for a in result.get("agreements", [])]


def start_synthesis(folder_id: str, model_id: str = "") -> dict[str, Any]:
    """model_id : modèle choisi pour la synthèse ; vide = celui de l'analyse la plus récente encore configuré."""
    analyses = _done(folder_id)[-MAX_ANALYSES:]
    if len(analyses) < 2:
        raise svc.AnalysisError("Il faut au moins deux analyses terminées dans le dossier pour les croiser.")
    current = svc.FOLDER_SYNTHESES.get(folder_id) or {}
    if current.get("status") == "running":
        raise svc.AnalysisError("La synthèse du dossier est déjà en cours.")
    if model_id:
        spec = svc.get_model(model_id)
        if not svc.is_configured(spec):
            raise svc.SettingsProblem(f"Le modèle {spec.name} n'est pas configuré : vérifiez l'onglet Réglages.")
    else:
        spec = qa_service._folder_model(analyses)
    synthesis = {**current, "status": "running", "error": None, "model_name": spec.name, "model_id": model_id,
                 "step": "Choix des thèmes communs"}
    svc.FOLDER_SYNTHESES[folder_id] = synthesis
    _TASKS[folder_id] = asyncio.create_task(_run(folder_id, analyses, synthesis, spec))
    return synthesis


async def _run(folder_id: str, analyses: list["Analysis"], synthesis: dict[str, Any], spec: "ModelSpec") -> None:
    """1. Thèmes communs, résumé et recommandations, d'après les synthèses ; 2. chaque thème rédigé à part, avec
    les synthèses des analyses concernées et des extraits de leurs documents d'origine ; 3. contrôle des faits."""
    from app.services.batch_pipeline import budget_chars

    chain = svc.fallback_chain(spec)
    briefs = [_brief(i, a) for i, a in enumerate(analyses, start=1)]
    docs = _docs_of(analyses)
    try:
        raw, used = await qa_service._complete(chain, PLAN_PROMPT, "\n\n".join(briefs), want_json=True)
        result = _normalize_plan(svc._parse_json(raw), analyses)
        themes = result["themes"]
        done = 0
        sem = asyncio.Semaphore(svc.concurrency(spec))

        async def write(theme: dict[str, Any]) -> None:
            nonlocal done
            concerned = theme["analyses"] or list(range(len(analyses)))
            head = (f"Thème commun : {theme['title']}" + (f" — {theme['description']}" if theme["description"] else "")
                    + "\n\n" + "\n\n".join(briefs[i] for i in concerned))
            room = int(budget_chars(spec) * THEME_CONTEXT_SHARE) - len(head)
            excerpts = _theme_excerpts(analyses, {**theme, "analyses": concerned}, room)
            user = head + "".join(f"\n\nExtraits des documents de [A{i + 1}] :\n{x}" for i, x in excerpts.items())
            try:
                async with sem:
                    out, _ = await qa_service._complete(chain, THEME_PROMPT, user, want_json=True)
                _normalize_theme(theme, svc._parse_json(out), len(analyses), docs)
            except svc.AnalysisError as exc:
                if isinstance(exc, svc.SettingsProblem):
                    raise
                logger.warning("Thème commun « %s » non rédigé (%s)", theme["title"], exc)
            done += 1
            synthesis["step"] = f"Rédaction des thèmes communs ({done}/{len(themes)})"

        synthesis["step"] = f"Rédaction des thèmes communs (0/{len(themes)})"
        await asyncio.gather(*(write(t) for t in themes))
        agreements = _round_robin([t.pop("agreements", []) for t in themes], MAX_AGREEMENTS)
        result["agreements"] = [a["text"] for a in agreements]
        result["agreement_sources"] = [a["sources"] for a in agreements]
        result["divergences"] = _round_robin([t.pop("divergences", []) for t in themes], MAX_DIVERGENCES)
        corpus = "\n".join([a.markdown for a in analyses] + [d.plain_text() for d in docs.values()])
        _flag_facts(result, FactChecker(corpus, list(docs)))
        synthesis.clear()
        synthesis.update({
            "status": "done", "error": None, "model_name": used.name, "model_id": synthesis.get("model_id", ""),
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
        synthesis.pop("step", None)
        _TASKS.pop(folder_id, None)
        if folder_id in svc.FOLDERS:
            store.save_folder_synthesis(folder_id, synthesis)


def to_markdown(folder_name: str, synthesis: dict[str, Any]) -> str:
    """Synthèse croisée en Markdown, pour les exports (Word, PDF, page web, Markdown)."""
    titles = synthesis.get("analysis_titles", [])

    def names(idx: list[int]) -> str:
        return ", ".join(titles[i] for i in idx if i < len(titles))

    def cites(srcs: list[dict[str, str]] | None) -> str:
        listing = "; ".join(f"{x['document']} {x['location']}" for x in srcs or [])
        return f" _[{listing}]_" if listing else ""

    def check(facts: list[str] | None) -> str:
        return f" {fact_note(facts)}" if facts else ""

    out = [f"_Synthèse croisée de {len(titles)} analyses du dossier « {folder_name} »_", ""]
    if synthesis.get("summary"):
        out += [synthesis["summary"] + check(synthesis.get("summary_unverified")), ""]
    out += ["## Thèmes communs", ""]
    for t in synthesis.get("themes", []):
        if t.get("positions"):  # rédaction thème par thème : ce que dit chaque analyse
            out += [f"### {t['title']}", ""]
            if t.get("description"):
                out += [t["description"] + check(t.get("unverified")), ""]
            out += [f"- **{titles[p['analysis']] if p['analysis'] < len(titles) else ''}** : {p['text']}"
                    + cites(p.get("sources")) + check(p.get("unverified")) for p in t["positions"]] + [""]
        else:
            out.append(f"- **{t['title']}**" + (f" : {t['description']}" if t.get("description") else "")
                       + (f" _({names(t['analyses'])})_" if t.get("analyses") else ""))

    if synthesis.get("specifics"):
        out += ["", "## Ce que chaque analyse apporte en propre", ""] + [
            f"- **{titles[x['analysis']] if x['analysis'] < len(titles) else ''}** : {x['text']}" + check(x.get("unverified"))
            for x in synthesis["specifics"]]
    if synthesis.get("key_figures"):
        out += ["", "## Chiffres clés", ""] + [
            f"- {f['text']}" + (f" _({names(f['analyses'])})_" if f.get("analyses") else "") + check(f.get("unverified"))
            for f in synthesis["key_figures"]]
    if synthesis.get("agreements"):
        found = synthesis.get("agreement_sources") or []
        unverified = synthesis.get("agreement_unverified") or []
        out += ["", "## Points d'accord", ""] + [f"- {x}" + cites(found[k] if k < len(found) else None)
                                                  + check(unverified[k] if k < len(unverified) else None)
                                                  for k, x in enumerate(synthesis["agreements"])]
    if synthesis.get("divergences"):
        out += ["", "## Divergences", ""] + [
            f"- {d['text']}" + (f" _({names(d['analyses'])})_" if d.get("analyses") else "") + cites(d.get("sources"))
            + check(d.get("unverified")) for d in synthesis["divergences"]]
    if synthesis.get("recommendations"):
        out += ["", "## Recommandations réunies", ""] + [
            f"{i}. {r['title']}" + (f" _({names(r['analyses'])})_" if r.get("analyses") else "") + check(r.get("unverified"))
            for i, r in enumerate(synthesis["recommendations"], start=1)]
    for key, label in (("open_questions", "Questions ouvertes"), ("evolution", "Évolution dans le temps")):
        if synthesis.get(key):
            flags = synthesis.get(f"{key}_unverified") or []
            out += ["", f"## {label}", ""] + [f"- {x}" + check(flags[k] if k < len(flags) else None)
                                               for k, x in enumerate(synthesis[key])]
    out += ["", "## Analyses croisées", ""] + [f"- {t}" for t in titles]
    return "\n".join(out) + "\n"
