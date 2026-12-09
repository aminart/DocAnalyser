"""Analyse personnalisée : consigne préparée par le modèle à partir d'une phrase, et modèles d'analyse enregistrés.

1. L'utilisateur décrit son besoin en une phrase (« repérer les risques juridiques »). Le modèle de l'analyse
   le reformule en consigne précise, lui donne un nom et propose un plan de sortie (les parties de la synthèse).
   L'utilisateur relit et corrige le tout avant de lancer.
2. L'analyse passe ensuite par le pipeline habituel (mode « custom ») : envoi en un bloc, ou par lots pour les gros
   documents (extraction, classement dans les parties du plan, rédaction partie par partie), avec les mêmes
   garde-fous pour les modèles locaux (réflexion coupée, réponse vide redemandée puis découpée).
3. Une consigne réussie s'enregistre comme modèle d'analyse (consigne, plan, rubrique finale, niveau, ton), pour
   la relancer sur d'autres documents, avec une catégorie et une description. Un fichier par modèle dans
   STORAGE_DIR/modeles_analyse/, au format d'échange (.docanalyse.json) : il s'exporte et s'importe tel quel.
"""
from __future__ import annotations

import json
import re
import threading
import unicodedata
import uuid
from datetime import datetime, timezone
from pathlib import Path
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
#
# Un fichier par modèle, STORAGE_DIR/modeles_analyse/<id>.docanalyse.json, au même format que l'export : un modèle
# exporté se dépose tel quel dans un dossier partagé ou s'envoie par mail. Deux personnes qui modifient deux modèles
# différents ne s'écrasent pas.
#
# Évolution du format : « format » ne change que si un fichier ne peut plus être lu tel quel par une version plus
# ancienne ; un champ ajouté ne le change pas (les champs inconnus sont ignorés à la lecture). « version » compte les
# mises à jour d'un modèle (1 à la création) : à l'import, la version la plus récente d'un même modèle l'emporte.

FORMAT = 1
APP = "DocAnalyser"
SUFFIX = ".docanalyse.json"
TEMPLATE_FIELDS = ("name", "description", "category", "author", "request", "instruction", "plan", "tone",
                   "actions_label", "level")
MAX_IMPORT_TEMPLATES = 500
_ID = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$")
_lock = threading.Lock()


def _dir() -> Path:
    return settings.STORAGE_DIR / "modeles_analyse"


def _legacy_file() -> Path:
    """Fichier unique des versions 2.15 : repris une fois dans le dossier, puis renommé en .ancien."""
    return settings.STORAGE_DIR / "modeles_analyse.json"


def _path(template_id: str) -> Path:
    return _dir() / f"{template_id}{SUFFIX}"


def _write_file(path: Path, data: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp.replace(path)  # écriture d'un bloc : un arrêt brutal ne laisse pas un fichier à moitié écrit


def _stored(template: dict[str, Any]) -> dict[str, Any]:
    """Contenu du fichier d'un modèle : en-tête du format, puis les champs du modèle."""
    return {"format": FORMAT, "app": APP, **{k: v for k, v in template.items() if k not in ("format", "app")}}


class TemplateFormatError(svc.AnalysisError):
    pass


def _parse(data: Any) -> dict[str, Any]:
    """Un modèle lu dans un fichier (stocké, exporté ou des versions 2.15), nettoyé et complété."""
    if not isinstance(data, dict):
        raise TemplateFormatError("Ce fichier ne contient pas de modèle d'analyse.")
    fmt = data.get("format", 1)
    if not isinstance(fmt, int) or fmt < 1:
        raise TemplateFormatError("Format de modèle d'analyse inconnu.")
    if fmt > FORMAT:
        raise TemplateFormatError("Ce modèle d'analyse vient d'une version plus récente de DocAnalyser : "
                                  "mettez l'application à jour pour l'importer.")
    clean = _clean_template(data)
    template_id = svc._s(data.get("id"))
    version = data.get("version")
    return {
        "id": template_id if _ID.match(template_id) else str(uuid.uuid4()),
        "version": version if isinstance(version, int) and version >= 1 else 1,
        **clean,
        "created_at": svc._s(data.get("created_at")),
        "updated_at": svc._s(data.get("updated_at")),
    }


def _migrate() -> None:
    """Reprend le fichier unique des versions 2.15 (un modèle par fichier désormais). Appelé sous _lock."""
    old = _legacy_file()
    if not old.exists():
        return
    try:
        data = json.loads(old.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return
    for raw in data.get("templates", []) if isinstance(data, dict) else []:
        try:
            t = _parse(raw)
        except svc.AnalysisError:
            continue
        if not _path(t["id"]).exists():
            _write_file(_path(t["id"]), _stored(t))
    old.replace(old.with_name(old.name + ".ancien"))


def _read() -> list[dict[str, Any]]:
    _migrate()
    templates = []
    for path in sorted(_dir().glob(f"*{SUFFIX}")) if _dir().is_dir() else []:
        try:
            t = _parse(json.loads(path.read_text(encoding="utf-8")))
        except (OSError, ValueError, svc.AnalysisError):
            continue  # fichier abîmé ou d'une version plus récente : ignoré, sans bloquer les autres
        if path.name == f"{t['id']}{SUFFIX}":
            templates.append(t)
    return templates


def _clean_template(data: dict[str, Any]) -> dict[str, Any]:
    c = svc.clean_custom(data)
    name = c["name"][:80]
    if not name:
        raise svc.AnalysisError("Donnez un nom au modèle d'analyse.")
    if not (c["instruction"] or c["request"]):
        raise svc.AnalysisError("La consigne du modèle d'analyse est vide.")
    level = data.get("level") if data.get("level") in svc.LEVEL_LABELS else "detail"
    tone = c["tone"] if c["tone"] in TONES else "neutre"
    return {"name": name, "description": svc._s(data.get("description"))[:300],
            "category": svc._s(data.get("category"))[:60], "author": svc._s(data.get("author"))[:80],
            "request": c["request"], "instruction": c["instruction"], "plan": c["plan"][:MAX_PLAN_PARTS],
            "tone": tone, "actions_label": c["actions_label"][:60], "level": level}


def _sort_key(t: dict[str, Any]) -> tuple[str, str]:
    return (t.get("category", "").lower() or "\uffff", t.get("name", "").lower())


def list_templates() -> list[dict[str, Any]]:
    """Modèles d'analyse, rangés par catégorie (sans catégorie en dernier) puis par nom."""
    with _lock:
        return sorted(_read(), key=_sort_key)


def get_template(template_id: str) -> dict[str, Any] | None:
    with _lock:
        return next((t for t in _read() if t["id"] == template_id), None)


def save_template(data: dict[str, Any], template_id: str | None = None) -> dict[str, Any]:
    """Crée un modèle d'analyse, ou remplace celui dont l'identifiant est donné (sa version augmente de 1)."""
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
            saved = {**current, **clean, "version": current["version"] + 1, "updated_at": now}
        else:
            if any(t["name"].lower() == clean["name"].lower() for t in templates):
                raise svc.AnalysisError(f"Un modèle d'analyse s'appelle déjà « {clean['name']} » : choisissez un autre nom.")
            saved = {"id": str(uuid.uuid4()), "version": 1, **clean, "created_at": now, "updated_at": now}
        _write_file(_path(saved["id"]), _stored(saved))
    return saved


def delete_template(template_id: str) -> None:
    if not _ID.match(template_id):
        return
    with _lock:
        _migrate()
        _path(template_id).unlink(missing_ok=True)


# ---------------------------------------------------------------------------
# Export et import
# ---------------------------------------------------------------------------

def export_file_name(name: str) -> str:
    slug = re.sub(r"[^A-Za-z0-9]+", "_", unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode())
    return (slug.strip("_")[:60] or "modele_analyse") + SUFFIX


def export_one(template_id: str) -> tuple[str, bytes] | None:
    """Fichier d'un modèle, à partager : (nom du fichier, contenu)."""
    t = get_template(template_id)
    if t is None:
        return None
    return export_file_name(t["name"]), json.dumps(_stored(t), ensure_ascii=False, indent=2).encode("utf-8")


def export_all() -> tuple[str, bytes]:
    """Tous les modèles dans un seul fichier (sauvegarde, ou envoi d'un lot à un collègue)."""
    data = {"format": FORMAT, "app": APP, "templates": list_templates()}
    return f"modeles_analyse{SUFFIX}", json.dumps(data, ensure_ascii=False, indent=2).encode("utf-8")


def _free_name(name: str, taken: set[str]) -> str:
    if name.lower() not in taken:
        return name
    n = 2
    while f"{name} ({n})".lower() in taken:
        n += 1
    return f"{name} ({n})"


def import_templates(content: bytes) -> dict[str, Any]:
    """Importe un fichier de modèle (ou de plusieurs, export complet ou fichier des versions 2.15).

    Même identifiant qu'un modèle déjà là : la version importée le remplace si elle est plus récente, sinon rien ne
    change. Nouveau modèle dont le nom est déjà pris : il est importé sous « Nom (2) ».
    """
    try:
        data = json.loads(content.decode("utf-8-sig"))
    except (UnicodeDecodeError, ValueError) as exc:
        raise TemplateFormatError("Ce fichier n'est pas un modèle d'analyse DocAnalyser (JSON illisible).") from exc
    if isinstance(data, dict) and isinstance(data.get("templates"), list):
        fmt = data.get("format", 1)
        if isinstance(fmt, int) and fmt > FORMAT:
            raise TemplateFormatError("Ces modèles d'analyse viennent d'une version plus récente de DocAnalyser : "
                                      "mettez l'application à jour pour les importer.")
        raws = data["templates"][:MAX_IMPORT_TEMPLATES]
    else:
        raws = [data]
    parsed, errors = [], []
    for raw in raws:
        try:
            parsed.append(_parse(raw))
        except TemplateFormatError:
            if len(raws) == 1:
                raise
            errors.append(svc._s(raw.get("name")) if isinstance(raw, dict) else "")
        except svc.AnalysisError as exc:
            if len(raws) == 1:
                raise TemplateFormatError(f"Modèle d'analyse incomplet : {exc}") from exc
            errors.append(svc._s(raw.get("name")) if isinstance(raw, dict) else "")
    added, updated, unchanged = [], [], []
    now = datetime.now(timezone.utc).isoformat()
    with _lock:
        templates = {t["id"]: t for t in _read()}
        for t in parsed:
            current = templates.get(t["id"])
            taken = {x["name"].lower() for x in templates.values() if x["id"] != t["id"]}
            t["name"] = _free_name(t["name"], taken)
            if current is None:
                t["created_at"] = t["created_at"] or now
                t["updated_at"] = t["updated_at"] or now
                added.append(t["name"])
            elif t["version"] > current["version"]:
                t["created_at"] = current["created_at"] or t["created_at"]
                t["updated_at"] = t["updated_at"] or now
                updated.append(t["name"])
            else:
                unchanged.append(current["name"])
                continue
            templates[t["id"]] = t
            _write_file(_path(t["id"]), _stored(t))
    return {"added": added, "updated": updated, "unchanged": unchanged, "errors": len(errors)}
