"""Présentation PowerPoint : chaque thème condensé par le modèle en 3 à 5 puces « format diapo », avec les notes de l'orateur.

1. Le modèle reçoit un thème de la synthèse (pas les documents) et le résume en puces courtes, plus un texte
   à dire à l'oral. « En bref » est traité de la même façon. Un appel par thème, un seul à la fois pour un
   modèle sur ce poste.
2. Garde-fou de fidélité : une puce qui apporte un chiffre ou un nom propre absent du thème est retirée ; s'il
   reste moins de deux puces, on reprend les idées principales du thème telles quelles. Même chose pour les notes.
3. Le résultat est gardé avec l'analyse, avec l'empreinte de la synthèse : si un thème est approfondi entre-temps,
   la préparation est à refaire. Sans préparation (ou si elle échoue), l'export reprend la synthèse telle quelle.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import re
from typing import Any

from app.services import analysis_service as svc
from app.services import batch_pipeline, store

logger = logging.getLogger("analyse")

MIN_BULLETS, MAX_BULLETS = 2, 5
MAX_BULLET_CHARS = 160  # au-delà, la puce n'est plus « format diapo » : coupée proprement
MAX_NOTES_CHARS = 1500

_TASKS: dict[str, asyncio.Task] = {}

SLIDE_SCHEMA = """{
  "bullets": ["3 à 5 puces courtes (12 mots au plus chacune), une idée par puce"],
  "notes": "ce que l'orateur dit en présentant cette diapo : 3 à 6 phrases, à l'oral, sans répéter les puces mot pour mot"
}"""


class SlidesError(svc.AnalysisError):
    """Erreur remontée telle quelle à l'interface."""


def fingerprint(analysis: svc.Analysis) -> str:
    """Empreinte du contenu présenté : change si un thème est approfondi ou rétabli."""
    r = analysis.result or {}
    keep = {"brief": r.get("brief", ""), "language": analysis.language,
            "themes": [{k: t.get(k) for k in ("title", "summary", "points", "quote", "nuance")} for t in r.get("themes", [])]}
    return hashlib.sha1(json.dumps(keep, ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()[:16]


def ready(analysis: svc.Analysis) -> bool:
    s = analysis.slides
    return s.get("status") == "done" and s.get("key") == fingerprint(analysis)


def public(analysis: svc.Analysis) -> dict[str, Any] | None:
    """État affiché par l'interface (sans le contenu des diapos)."""
    s = analysis.slides
    if not s:
        return None
    return {"status": s.get("status"), "done": s.get("done", 0), "total": s.get("total", 0),
            "error": s.get("error"), "ready": ready(analysis)}


def _prompt(analysis: svc.Analysis) -> str:
    return "\n\n".join([
        "Tu prépares une présentation (diapositives) à partir d'une synthèse de recherche qualitative déjà rédigée.",
        "Condense le contenu fourni en puces « format diapo » : 3 à 5 puces, 12 mots au plus chacune, une idée par "
        "puce, de la plus importante à la moins importante. Style télégraphique, sans point final. Les puces doivent "
        "couvrir l'essentiel du contenu, pas seulement le début.",
        "Rédige aussi les notes de l'orateur : ce qu'il dit en présentant la diapo, en 3 à 6 phrases à l'oral, qui "
        "expliquent et relient les puces (sans les recopier).",
        "Fidélité absolue : n'utilise que les informations du contenu fourni. N'ajoute aucun chiffre, nom, date ou "
        "exemple qui n'y figure pas ; reprends les chiffres tels quels. Ne cite pas les sources.",
        svc._language_rule(analysis.language),
        "Réponds uniquement avec un objet JSON valide. Schéma JSON attendu :\n" + SLIDE_SCHEMA,
    ])


def _plain(text: str) -> str:
    return re.sub(r"\*+", "", text or "").strip()


def theme_text(theme: dict[str, Any]) -> str:
    """Contenu d'un thème, tel qu'envoyé au modèle et comparé aux puces."""
    parts = [f"Thème : {theme['title']}", f"Résumé : {theme.get('summary', '')}", "Points :"]
    parts += [f"- {p['lead']} {p.get('body', '')}".rstrip() for p in theme.get("points", [])]
    if theme.get("quote"):
        parts.append(f"Verbatim : « {theme['quote']} » — {theme.get('quote_by', '')}".rstrip(" —"))
    if theme.get("nuance"):
        parts.append(f"Nuance : {theme['nuance']}")
    return "\n".join(parts)


def _sentences(text: str) -> list[str]:
    return [s.strip() for s in re.split(r"(?<=[.!?…])\s+", _plain(text)) if s.strip()]


def _short(text: str, limit: int = MAX_BULLET_CHARS) -> str:
    text = re.sub(r"\s+", " ", _plain(text)).strip().rstrip(".")
    if len(text) <= limit:
        return text
    cut = text[:limit].rsplit(" ", 1)[0]
    return cut.rstrip(",;:—- ") + "…"


def fallback_theme(theme: dict[str, Any]) -> dict[str, Any]:
    """Sans le modèle : les idées principales du thème telles quelles, le résumé en notes."""
    bullets = [_short(p["lead"]) for p in theme.get("points", [])[:MAX_BULLETS] if p.get("lead")]
    if not bullets:
        bullets = [_short(s) for s in _sentences(theme.get("summary", ""))[:MAX_BULLETS]]
    return {"bullets": bullets, "notes": _plain(theme.get("summary", "")), "condensed": False}


def fallback_brief(brief: str) -> dict[str, Any]:
    return {"bullets": [_short(s) for s in _sentences(brief)[:MAX_BULLETS]], "notes": "", "condensed": False}


def _missing_facts(text: str, blob: str) -> bool:
    """Le texte apporte-t-il un chiffre ou un nom propre absent du contenu de départ ?"""
    blob = re.sub(r"(?<=\d)\.(?=\d)", ",", blob).lower()
    facts = batch_pipeline._key_facts(re.sub(r"(?<=\d)\.(?=\d)", ",", text))
    # Nombre seul : il suffit qu'il figure dans le thème (le mot qui le suit peut changer à la condensation).
    return any(not batch_pipeline._present((f.split(" ")[0] if f[0].isdigit() else f).lower(), blob) for f in facts)


def checked(data: dict[str, Any], source: str, fallback: dict[str, Any]) -> dict[str, Any]:
    """Puces et notes du modèle, sans ce qui n'est pas dans le contenu de départ."""
    raw = data.get("bullets") if isinstance(data.get("bullets"), list) else []
    bullets = []
    for b in raw:
        text = _short(str(b)) if isinstance(b, (str, int, float)) else ""
        if text and not _missing_facts(text, source) and text not in bullets:
            bullets.append(text)
    bullets = bullets[:MAX_BULLETS]
    notes = _plain(str(data.get("notes") or ""))[:MAX_NOTES_CHARS]
    if notes and _missing_facts(notes, source):
        notes = " ".join(s for s in _sentences(notes) if not _missing_facts(s, source))
    if len(bullets) < MIN_BULLETS:
        return {**fallback, "notes": notes or fallback["notes"]}
    return {"bullets": bullets, "notes": notes or fallback["notes"], "condensed": True}


def _check(analysis: svc.Analysis) -> None:
    if analysis.status != "done" or not analysis.result:
        raise SlidesError("La synthèse n'est pas encore prête.")


def prepare(analysis: svc.Analysis) -> None:
    """Lance la condensation (sans effet si elle est déjà prête ou en cours)."""
    _check(analysis)
    if ready(analysis) or analysis.slides.get("status") == "running":
        return
    r = analysis.result
    if r.get("kind") != "themes":  # parcours : les étapes sont déjà courtes, rien à condenser
        analysis.slides = {"status": "done", "key": fingerprint(analysis), "done": 0, "total": 0, "items": {}}
        store.save_analysis(analysis)
        return
    spec = svc.get_model(analysis.active_model_id or analysis.model_id)
    if not svc.is_configured(spec):
        raise SlidesError(f"Le modèle {spec.name} de cette analyse n'est plus configuré : vérifiez l'onglet Réglages.")
    total = len(r["themes"]) + (1 if r.get("brief") else 0)
    analysis.slides = {"status": "running", "key": fingerprint(analysis), "done": 0, "total": total, "error": None}
    store.save_analysis(analysis)
    _TASKS[analysis.id] = asyncio.create_task(_run(analysis, spec))


async def _run(analysis: svc.Analysis, spec: svc.ModelSpec) -> None:
    state = analysis.slides
    r = analysis.result
    chain = svc.fallback_chain(spec)
    system = _prompt(analysis)
    gate = asyncio.Semaphore(svc.concurrency(spec))

    async def condense(source: str, fallback: dict[str, Any]) -> dict[str, Any]:
        async with gate:
            data = await svc._call_json(analysis, chain, system, f"Contenu de la diapo :\n{source}")
        state["done"] = state.get("done", 0) + 1
        return checked(data, source, fallback)

    try:
        jobs = [condense(theme_text(t), fallback_theme(t)) for t in r["themes"]]
        if r.get("brief"):
            jobs.append(condense(f"En bref : {_plain(r['brief'])}", fallback_brief(r["brief"])))
        out = await asyncio.gather(*jobs)
        if state.get("key") != fingerprint(analysis):  # synthèse changée pendant la préparation
            state.update(status="failed", error="La synthèse a changé pendant la préparation : relancez l'export.")
            return
        state.update(status="done", items={"themes": out[:len(r["themes"])],
                                           "brief": out[len(r["themes"])] if r.get("brief") else None})
    except asyncio.CancelledError:
        state.update(status="failed", error="Préparation de la présentation interrompue.")
    except svc.AnalysisError as exc:
        state.update(status="failed", error=str(exc))
    except Exception as exc:  # noqa: BLE001 : erreur inattendue, affichée telle quelle
        logger.exception("Présentation : erreur inattendue")
        state.update(status="failed", error=f"Erreur inattendue : {str(exc)[:300]}")
    finally:
        _TASKS.pop(analysis.id, None)
        if analysis.id in svc.ANALYSES:
            store.save_analysis(analysis)


def content(analysis: svc.Analysis) -> dict[str, Any]:
    """Puces et notes de chaque thème : celles du modèle si elles sont prêtes, sinon la synthèse telle quelle."""
    r = analysis.result or {}
    items = (analysis.slides.get("items") or {}) if ready(analysis) else {}
    themes = items.get("themes") or [fallback_theme(t) for t in r.get("themes", [])]
    brief = items.get("brief") or fallback_brief(r.get("brief", ""))
    return {"themes": themes, "brief": brief, "condensed": bool(items.get("themes"))}
