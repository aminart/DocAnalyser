"""Analyse personnalisée : consigne préparée par le modèle à partir d'une phrase, et modèles d'analyse enregistrés.

1. L'utilisateur décrit son besoin en une phrase (« repérer les risques juridiques »). Le modèle de l'analyse
   le reformule en consigne précise, lui donne un nom et propose un plan de sortie (les parties de la synthèse).
   L'utilisateur relit et corrige le tout avant de lancer.
2. L'analyse passe ensuite par le pipeline habituel (mode « custom ») : envoi en un bloc, ou par lots pour les gros
   documents (extraction, classement dans les parties du plan, rédaction partie par partie), avec les mêmes
   garde-fous pour les modèles locaux (réflexion coupée, réponse vide redemandée puis découpée).
3. Une consigne réussie s'enregistre comme modèle d'analyse (consigne, plan, rubrique finale, niveau, ton), pour
   la relancer sur d'autres documents. Les modèles sont gardés dans STORAGE_DIR/modeles_analyse.json.
"""
from __future__ import annotations

import json
import threading
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace
from typing import Any

from app.core.config import settings
from app.services import analysis_service as svc
from app.services.prompts import TONES

MAX_PLAN_PARTS = 12
EXCERPT_CHARS = 4_000  # début des documents montré au modèle, pour adapter le plan (pas pour le résumer)

PREPARE_SCHEMA = """{
  "name": "nom court de l'analyse (2 à 5 mots)",
  "instruction": "la consigne d'analyse reformulée, précise et complète (2 à 4 phrases)",
  "plan": [{"title": "intitulé de la partie (3 à 6 mots)", "scope": "ce que couvre cette partie, en une phrase"}],
  "actions_label": "intitulé de la rubrique finale si la demande appelle des recommandations, questions ou actions ; chaîne vide sinon"
}"""


def _prepare_prompt(language: str) -> str:
    return "\n\n".join([
        "Un utilisateur décrit en une phrase l'analyse qu'il veut faire de ses documents. Tu prépares la consigne "
        "qu'un analyste suivra pour produire cette analyse à partir des documents, et uniquement d'eux.",
        "1. « instruction » : reformule la demande en consigne claire et précise : ce qu'il faut repérer, sous quel "
        "angle, ce qu'il faut ignorer. Garde l'intention de l'utilisateur, sans l'élargir à autre chose.\n"
        "2. « name » : un nom court pour cette analyse.\n"
        "3. « plan » : le plan de sortie, de 3 à 8 parties, dans l'ordre où les lire. Chaque partie regroupe un "
        "aspect de la demande. Le plan doit pouvoir resservir pour d'autres documents du même genre : pas de partie "
        "propre à un seul passage.\n"
        "4. « actions_label » : si la demande appelle une liste finale de recommandations, de questions à poser, "
        "d'actions ou de points à vérifier, l'intitulé de cette rubrique (2 à 5 mots) ; sinon chaîne vide.",
        "Tu ne rédiges pas l'analyse elle-même : seulement la consigne et le plan. L'aperçu des documents, s'il est "
        "fourni, sert à adapter le vocabulaire et le plan au genre de document, pas à en résumer le contenu.",
        svc._language_rule(language),
        "Réponds uniquement avec un objet JSON valide. Schéma JSON attendu :\n" + PREPARE_SCHEMA,
    ])


def _excerpt(document_ids: list[str]) -> str:
    docs = [svc.DOCUMENTS[i] for i in document_ids if i in svc.DOCUMENTS]
    if not docs:
        return ""
    share = EXCERPT_CHARS // len(docs)
    parts = [f"--- {d.name} (début) ---\n{d.plain_text()[:share]}" for d in docs]
    return "\n\n".join(parts)


def _clean_plan(raw: Any) -> list[dict[str, str]]:
    plan, seen = [], set()
    for p in raw if isinstance(raw, list) else []:
        title = svc._s(p.get("title")) if isinstance(p, dict) else svc._s(p)
        if title and title.lower() not in seen:
            seen.add(title.lower())
            plan.append({"title": title, "scope": svc._s(p.get("scope")) if isinstance(p, dict) else ""})
    return plan[:MAX_PLAN_PARTS]


async def prepare(request: str, model_id: str, language: str = "fr", document_ids: list[str] | None = None) -> dict[str, Any]:
    """Consigne, nom, plan et rubrique finale proposés par le modèle pour la demande de l'utilisateur."""
    request = request.strip()
    if not request:
        raise svc.AnalysisError("Décrivez en une phrase l'analyse voulue.")
    spec = svc.get_model(model_id)
    if not svc.is_configured(spec):
        raise svc.SettingsProblem(f"Le modèle {spec.name} n'est pas configuré : complétez sa connexion dans les Réglages.")
    excerpt = _excerpt(document_ids or [])
    user = f"Demande de l'utilisateur : {request}"
    if excerpt:
        user += f"\n\nAperçu des documents :\n{excerpt}"
    # Appel isolé, hors de toute analyse : même chaîne de repli et mêmes garde-fous (réflexion, réponse vide).
    holder = SimpleNamespace(active_model_id="", activity={})
    data = await svc._call_json(holder, svc.fallback_chain(spec), _prepare_prompt(language), user)
    instruction = svc._s(data.get("instruction"))
    if not instruction:
        raise svc.InvalidModelOutput("Le modèle n'a pas proposé de consigne : reformulez la demande ou réessayez.")
    return {
        "name": svc._s(data.get("name"))[:80],
        "request": request,
        "instruction": instruction,
        "plan": _clean_plan(data.get("plan")),
        "tone": "neutre",
        "actions_label": svc._s(data.get("actions_label"))[:60],
    }


# ---------------------------------------------------------------------------
# Modèles d'analyse enregistrés
# ---------------------------------------------------------------------------

TEMPLATE_FIELDS = ("name", "request", "instruction", "plan", "tone", "actions_label", "level")
_lock = threading.Lock()


def _file():
    return settings.STORAGE_DIR / "modeles_analyse.json"


def _read() -> list[dict[str, Any]]:
    try:
        data = json.loads(_file().read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    return [t for t in data.get("templates", []) if isinstance(t, dict) and t.get("id")]


def _write(templates: list[dict[str, Any]]) -> None:
    path = _file()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps({"templates": templates}, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)  # écriture d'un bloc : un arrêt brutal ne laisse pas un fichier à moitié écrit


def _clean_template(data: dict[str, Any]) -> dict[str, Any]:
    c = svc.clean_custom(data)
    name = c["name"][:80]
    if not name:
        raise svc.AnalysisError("Donnez un nom au modèle d'analyse.")
    if not (c["instruction"] or c["request"]):
        raise svc.AnalysisError("La consigne du modèle d'analyse est vide.")
    level = data.get("level") if data.get("level") in svc.LEVEL_LABELS else "detail"
    tone = c["tone"] if c["tone"] in TONES else "neutre"
    return {"name": name, "request": c["request"], "instruction": c["instruction"], "plan": c["plan"][:MAX_PLAN_PARTS],
            "tone": tone, "actions_label": c["actions_label"][:60], "level": level}


def list_templates() -> list[dict[str, Any]]:
    with _lock:
        return sorted(_read(), key=lambda t: t.get("name", "").lower())


def save_template(data: dict[str, Any], template_id: str | None = None) -> dict[str, Any]:
    """Crée un modèle d'analyse, ou remplace celui dont l'identifiant est donné."""
    clean = _clean_template(data)
    now = datetime.now(timezone.utc).isoformat()
    with _lock:
        templates = _read()
        if template_id:
            current = next((t for t in templates if t["id"] == template_id), None)
            if current is None:
                raise svc.AnalysisError("Ce modèle d'analyse n'existe plus.")
            if any(t["id"] != template_id and t["name"].lower() == clean["name"].lower() for t in templates):
                raise svc.AnalysisError(f"Un autre modèle d'analyse s'appelle déjà « {clean['name']} ».")
            current.update(clean, updated_at=now)
            saved = current
        else:
            if any(t["name"].lower() == clean["name"].lower() for t in templates):
                raise svc.AnalysisError(f"Un modèle d'analyse s'appelle déjà « {clean['name']} » : choisissez un autre nom.")
            saved = {"id": str(uuid.uuid4()), **clean, "created_at": now, "updated_at": now}
            templates.append(saved)
        _write(templates)
    return saved


def delete_template(template_id: str) -> None:
    with _lock:
        templates = _read()
        _write([t for t in templates if t["id"] != template_id])
