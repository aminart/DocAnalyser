"""Pipeline d'analyse documentaire structurée (API v2, interface DocAnalyser).

Étapes suivies par l'écran de progression :
  1. Lecture des documents          (0 → 15 %)
  2. Découpage et indexation         (15 → 30 %)  — condensation si le corpus dépasse le contexte
  3. Identification des grands thèmes (30 → 60 %)  — aperçu en direct des thèmes
  4. Rédaction de la synthèse        (60 → 90 %)
  5. Mise en forme                   (90 → 100 %)

Deux formats de résultat :
  - "themes"  : synthèse globale, transcription, notes en vrac
  - "journey" : flux et parcours utilisateurs

Ce module garde l'orchestration : documents, appels au modèle (essais, repli), déroulé d'une analyse.
Le reste vit à côté : models (catalogue), prompts (consignes), normalize (réponses du modèle),
report_markdown (export), errors ; batch_pipeline (gros corpus) et qa_service (questions).
Les noms déplacés restent importables depuis ce module.
"""
from __future__ import annotations

import asyncio
import contextvars
import logging
import json
import re
import time
import uuid
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Literal


from app.core.config import settings
from app.services import image_reader, llm_client, store
from app.services.errors import AnalysisError, InvalidModelOutput, ProviderUnavailable, ResponseTooLong, SettingsProblem
from app.services.models import (  # noqa: F401 : réexportés, utilisés via analysis_service ailleurs
    APP_ID, ENV_PROVIDERS, STUDIODOCK, ModelSpec, ProviderConf, all_models, connexions_studiodock, fallback_chain, get_model,
    is_configured, model_options, model_options_with_vision, providers,
)
from app.services.normalize import (  # noqa: F401
    FactChecker, QuoteChecker, _match_doc, _s, _str_list, normalize_contradictions, normalize_flow, normalize_journey, normalize_themes,
)
from app.services.parser_service import AnchoredTextBlock, MultiFormatDocumentParser, UnsupportedFormat, check_format
from app.services.prompts import (  # noqa: F401
    BASE_RULES, COMPLETENESS_RULE, LEVEL_GUIDANCE, LEVEL_LABELS, MODE_GUIDANCE, MODE_LABELS, _full_prompt,
    _language_rule, _outline_prompt, completeness_rule, mode_guidance, mode_label, point_quotas, short_theme_rule,
)
from app.services.report_markdown import to_markdown, to_mermaid  # noqa: F401

Mode = Literal["global", "transcript", "notes", "flow", "compare", "custom"]
Level = Literal["synth", "detail", "deep"]


CHARS_PER_TOKEN = 3.2  # estimation prudente pour le français
RESERVED_TOKENS = 16_000
TEMPERATURE = 0  # fidélité : réponses les plus déterministes possibles
MAX_CONTINUATIONS = 3
# Au-delà, un échec d'envoi en un seul bloc déclenche le repli sur l'analyse par lots.
LARGE_REQUEST_TOKENS = 150_000
FALLBACK_REQUEST_TOKENS = 128_000
CONTINUE_PROMPT = (
    "Ta réponse a été coupée faute de place. Reprends exactement au caractère où tu t'es arrêté, "
    "sans rien répéter ni ajouter de commentaire."
)


logger = logging.getLogger("analyse")




LOOP_WINDOW = 200  # caractères comparés pour reconnaître une réponse qui tourne en boucle
LOOP_SPAN = 4_000  # fin de réponse examinée
LOOP_REPEATS = 5  # le même passage revenu autant de fois dans cette fin de réponse : boucle


def looping(text: str) -> bool:
    """Vrai si la fin de la réponse répète le même passage en boucle (texte, ou retours à la ligne sans fin).

    À température 0, un modèle local peut se mettre à réécrire indéfiniment les mêmes lignes ; comme il envoie
    toujours quelque chose, le délai d'attente ne l'arrête jamais.
    """
    if len(text) < LOOP_WINDOW * LOOP_REPEATS:
        return False
    tail = text[-LOOP_SPAN:]
    return tail.count(text[-LOOP_WINDOW:]) >= LOOP_REPEATS


# Activité de l'analyse dont l'appel est en cours, renseignée par _complete (sans changer sa signature).
_ACTIVITY: contextvars.ContextVar[dict[str, Any] | None] = contextvars.ContextVar("activity", default=None)


def _max_output(prov: ProviderConf) -> int:
    if prov.max_output_tokens:
        return prov.max_output_tokens
    return settings.LOCAL_MAX_OUTPUT_TOKENS if prov.local else 0


async def _complete(
    spec: ModelSpec, system_prompt: str, user_content: str, want_json: bool = True,
    on_text: Callable[[str], None] | None = None,
) -> str:
    """Appel au modèle, réponse reçue en streaming ; on_text, s'il est fourni, reçoit le texte accumulé.

    Le streaming évite qu'une longue réponse soit coupée par le délai d'attente : celui-ci porte sur chaque morceau.
    L'activité de l'analyse en cours (_ACTIVITY) reçoit {"since", "chars"} : ce que fait le modèle, affiché à l'écran.
    Une réponse qui tourne en boucle est interrompue (InvalidModelOutput) : l'appelant la redemande ou redécoupe.
    """
    prov = spec.provider
    if not prov.api_base:
        raise SettingsProblem(f"L'adresse de la connexion « {prov.name} » n'est pas renseignée : complétez-la dans les Réglages.")
    # Claude ne gère pas la sortie JSON imposée : la consigne exige déjà un JSON strict.
    json_mode = want_json and prov.kind != "anthropic"

    extra, system_prompt = _thinking_off(spec, system_prompt)
    messages: list[dict[str, str]] = [
        {"role": "system", "content": system_prompt},
        {"role": "user", "content": user_content},
    ]
    parts: list[str] = []
    timeout = request_timeout(spec, streaming=True)
    activity = _ACTIVITY.get()
    if activity is not None:
        activity.clear()
        activity.update(since=time.time(), chars=0)
    checked = [0]

    def on_delta(text: str, done: str) -> None:
        full = done + text
        if activity is not None:
            activity["chars"] = len(full)
        if len(full) - checked[0] >= 500:  # vérification par paquets : la réponse peut compter des centaines de Ko
            checked[0] = len(full)
            if looping(full):
                logger.warning("%s répète le même passage en boucle : réponse interrompue après %s caractères",
                               spec.name, len(full))
                raise InvalidModelOutput(f"Le modèle {spec.name} s'est mis à répéter le même passage en boucle.")
        if on_text:
            on_text(full)

    thought = [0, 0]  # caractères de réflexion reçus, et ceux déjà vérifiés

    def on_reasoning(text: str) -> None:
        # Réflexion préalable que le serveur n'a pas pu désactiver : comptée à l'écran, et interrompue si elle
        # tourne en boucle (elle peut alors occuper toute la longueur de réponse sans rien écrire).
        thought[0] = len(text)
        if activity is not None:
            activity["thinking"] = len(text)
        if len(text) - thought[1] >= 500:
            thought[1] = len(text)
            if looping(text):
                logger.warning("%s répète le même passage en boucle dans sa réflexion : réponse interrompue après %s "
                               "caractères", spec.name, len(text))
                raise InvalidModelOutput(f"Le modèle {spec.name} s'est mis à réfléchir en boucle sans répondre.")

    for _ in range(1 + MAX_CONTINUATIONS):
        chunk, finish = await llm_client.chat(
            base_url=prov.api_base, api_key=prov.api_key, model=spec.name, messages=messages,
            temperature=TEMPERATURE, max_tokens=_max_output(prov), json_mode=json_mode,
            ca_bundle=prov.ca_bundle,
            on_delta=lambda text, done="".join(parts): on_delta(text, done),
            timeout=timeout, stream=True, extra=extra, on_reasoning=on_reasoning,
        )
        parts.append(chunk)
        if finish != "length" or not chunk:
            break
        # Réponse coupée faute de place : on demande la suite pour ne rien perdre de la fin.
        if prov.local and not _room_to_continue(spec, messages, chunk):
            # La demande de suite renvoie le document et la réponse déjà écrite : au-delà de la fenêtre, Ollama en
            # couperait le début sans prévenir, et le modèle écrirait la suite sans le texte source.
            raise ResponseTooLong(
                f"La réponse de {spec.name} est trop longue pour être poursuivie dans sa fenêtre de contexte."
            )
        messages += [
            {"role": "assistant", "content": chunk},
            {"role": "user", "content": CONTINUE_PROMPT},
        ]
        json_mode = False  # la suite n'est pas un objet JSON complet
    else:
        raise AnalysisError(
            f"La synthèse produite par {spec.name} dépasse sa longueur maximale de réponse, même en plusieurs parties. "
            "Essayez un modèle à plus grande capacité de sortie."
        )

    raw = "".join(parts)
    content = _THINK.sub("", raw).strip()
    if not content:
        # Réponse vide, le plus souvent parce que le modèle a passé toute sa longueur de réponse à réfléchir.
        # InvalidModelOutput : l'appelant redemande, puis découpe la demande en parties plus petites.
        if thought[0] or raw.strip():
            logger.warning("%s a réfléchi (%s caractères) sans rien répondre", spec.name, thought[0] or len(raw))
            raise InvalidModelOutput(
                f"Le modèle {spec.name} a passé toute sa réponse à réfléchir sans rien écrire. Si cela se répète, "
                "désactivez sa réflexion dans Ollama ou choisissez une version sans réflexion (« instruct »)."
            )
        raise InvalidModelOutput(f"Réponse vide du modèle {spec.name}.")
    return content


def _room_to_continue(spec: ModelSpec, messages: list[dict[str, str]], chunk: str) -> bool:
    """Vrai si la demande de suite (messages, réponse déjà écrite, nouvelle réponse) tient dans la fenêtre."""
    from app.services.batch_pipeline import window_tokens

    sent = sum(len(m["content"]) for m in messages) + len(chunk) + len(CONTINUE_PROMPT)
    return sent / CHARS_PER_TOKEN + _max_output(spec.provider) <= window_tokens(spec)


_THINK = re.compile(r"<think(?:ing)?>.*?</think(?:ing)?>", re.S | re.I)  # réflexion écrite dans la réponse


def _thinking_off(spec: ModelSpec, system_prompt: str) -> tuple[dict[str, Any], str]:
    """Désactive la réflexion préalable : champs « reasoning_effort » et « think » (modèle local), consigne /no_think.

    Par son adresse compatible OpenAI, Ollama ignore « think » : seul reasoning_effort « none » coupe la réflexion
    (Qwen 3.5 et suivants ignorent aussi /no_think). Ces champs ne sont envoyés qu'à un modèle local : un champ
    inconnu peut être refusé par une passerelle d'entreprise (et s'il l'est, la requête repart sans lui). La
    consigne /no_think ne s'adresse qu'aux modèles Qwen. Une réflexion écrite malgré tout dans la réponse
    (<think>…</think>) en est retirée.
    """
    if not settings.DISABLE_THINKING:
        return {}, system_prompt
    extra: dict[str, Any] = {"think": False, "reasoning_effort": "none"} if spec.provider.local else {}
    if re.search(r"qwen", spec.name, re.I) and "/no_think" not in system_prompt:
        system_prompt += "\n\n/no_think"
    return extra, system_prompt


def request_timeout(spec: ModelSpec, streaming: bool = False) -> float:
    """Attente maximale sans rien recevoir : plus longue pour un modèle sur ce poste (lent sur un gros lot).

    En streaming, le délai porte sur chaque morceau : un modèle qui écrit encore n'est jamais coupé. Un modèle
    local garde un délai plus long, car il lit tout le lot avant d'écrire le premier mot.
    """
    if spec.provider.local:
        return float(settings.LOCAL_STREAM_TIMEOUT_SECONDS if streaming else settings.LOCAL_LLM_TIMEOUT_SECONDS)
    return llm_client.STREAM_READ_TIMEOUT if streaming else float(settings.LLM_TIMEOUT_SECONDS)


def concurrency(spec: ModelSpec) -> int:
    """Appels simultanés au modèle : un seul à la fois, par défaut, pour un modèle sur ce poste."""
    limit = settings.LOCAL_CONCURRENT_LLM_REQUESTS if spec.provider.local else settings.MAX_CONCURRENT_LLM_REQUESTS
    return max(1, limit)


def _minutes(seconds: float) -> str:
    return f"{round(seconds / 60)} min" if seconds >= 120 else f"{round(seconds)} s"


_RETRYABLE = llm_client.RETRYABLE
RETRY_WAITS = (5, 15, 40)  # secondes, en cas de surcharge du fournisseur


def _friendly_error(spec: ModelSpec, exc: Exception) -> str:
    reason = str(exc)[:300]
    if isinstance(exc, llm_client.RateLimitError):
        return (f"Quota du fournisseur dépassé pour {spec.name} (limite atteinte). "
                "Réessayez plus tard ou choisissez un autre modèle.")
    if isinstance(exc, llm_client.AuthenticationError):
        return f"La clé API de la connexion « {spec.provider.name} » a été refusée : vérifiez-la dans les Réglages."
    if isinstance(exc, llm_client.NotFoundError):
        return f"Le modèle {spec.name} n'est pas disponible chez le fournisseur ({reason})."
    if isinstance(exc, llm_client.ServiceUnavailableError):
        return (f"Le fournisseur de {spec.name} est momentanément indisponible et n'a pas répondu malgré plusieurs "
                f"essais ({reason}). Relancez l'analyse dans quelques minutes.")
    if isinstance(exc, llm_client.TimeoutError):
        wait = _minutes(request_timeout(spec, streaming=True))
        if spec.provider.local:
            return (f"Le modèle {spec.name}, sur ce poste, n'a rien envoyé pendant {wait}. Il est peut-être surchargé ou "
                    "a manqué de mémoire (voir la fenêtre d'Ollama). Allongez LOCAL_STREAM_TIMEOUT_SECONDS ou réduisez "
                    "LOCAL_MAX_REQUEST_TOKENS dans backend/.env, ou choisissez un modèle plus léger.")
        return (f"Le modèle {spec.name} n'a rien envoyé pendant {wait}. Réessayez dans quelques minutes, ou avec "
                "un niveau moins détaillé.")
    if isinstance(exc, llm_client.ContextWindowExceededError):
        return f"Le corpus dépasse la fenêtre de contexte de {spec.name} : réduisez MAX_REQUEST_TOKENS ou CONTEXT_TOKENS."
    if isinstance(exc, llm_client.BadRequestError):
        return f"Le fournisseur de {spec.name} a refusé une requête : {reason}"
    return f"Échec de l'appel au modèle {spec.name} : {reason}"



def _parse_json(raw: str) -> dict[str, Any]:
    """Lecture tolérante : bloc ```json, texte autour, retours à la ligne non échappés, virgules en trop."""
    text = raw.strip()
    fence = re.search(r"```(?:json)?\s*(.*?)```", text, re.S)
    if fence:
        text = fence.group(1).strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise InvalidModelOutput("Le modèle n'a pas renvoyé de JSON exploitable.")
    body = text[start : end + 1]
    for candidate in (body, re.sub(r",\s*([}\]])", r"\1", body)):
        try:
            data = json.loads(candidate, strict=False)  # strict=False : caractères de contrôle dans les chaînes
            break
        except json.JSONDecodeError:
            continue
    else:
        raise InvalidModelOutput("Le modèle a renvoyé un JSON invalide.")
    if not isinstance(data, dict):
        raise InvalidModelOutput("Le modèle a renvoyé une structure inattendue.")
    return data


async def _call_json(analysis: "Analysis", chain: list[ModelSpec], system_prompt: str, user: str, **kwargs) -> dict[str, Any]:
    """Appel au modèle dont la réponse doit être un objet JSON ; un nouvel essai si elle est illisible."""
    for attempt in range(2):
        try:
            return _parse_json(await _call(analysis, chain, system_prompt, user, **kwargs))
        except InvalidModelOutput as exc:  # JSON illisible, réponse vide ou réflexion sans fin
            if attempt or isinstance(exc, ResponseTooLong):  # trop longue : la même demande le serait encore
                raise
            user += ("\n\n(Ta réponse précédente n'était pas un JSON valide. Réponds uniquement avec un objet JSON "
                     "valide et complet, en échappant les guillemets dans les textes.)")
    raise AssertionError("inatteignable")


# ---------------------------------------------------------------------------
# Documents
# ---------------------------------------------------------------------------

@dataclass
class StoredDocument:
    id: str
    name: str
    ext: str
    size_bytes: int
    units: str  # « 18 pages », « 412 lignes », « 12 slides »...
    pages: int  # équivalent en pages, pour l'estimation de durée
    blocks: list[AnchoredTextBlock]
    warnings: list[str] = field(default_factory=list)
    # Images mises de côté pour un modèle de vision : {"location", "file", "scanned", "done"} (image_reader)
    images: list[dict[str, Any]] = field(default_factory=list)

    @property
    def chars(self) -> int:
        return sum(len(b.content) for b in self.blocks)

    def plain_text(self) -> str:
        return "\n".join(b.plain_text() for b in self.blocks)

    def numbered(self) -> tuple[str, int] | None:
        """(« pages » ou « slides », dernier numéro) si le document se découpe en pages ou slides numérotées."""
        nums, kinds = [], set()
        for b in self.blocks:
            m = _NUMBERED.match(b.location)
            if not m:
                return None
            kinds.add(m.group(1))
            nums.append(int(m.group(2)))
        if len(kinds) != 1 or not nums:
            return None
        return ("pages" if kinds == {"Page"} else "slides"), max(nums)

    def public(self) -> dict[str, Any]:
        numbered = self.numbered()
        return {
            "id": self.id,
            "name": self.name,
            "ext": self.ext,
            "size_bytes": self.size_bytes,
            "units": self.units,
            "pages": self.pages,
            "warnings": self.warnings,
            "sections": numbered[0] if numbered else None,  # pages ou slides qu'on peut choisir d'analyser
            "last_section": numbered[1] if numbered else 0,
            "images": sum(1 for i in self.images if not i.get("done")),  # images à lire par un modèle de vision
            "images_only": not self.blocks,
        }


_NUMBERED = re.compile(r"^(Page|Slide) (\d+)$")


def parse_selection(text: str, last: int, word: str = "page") -> list[tuple[int, int]]:
    """« 12-45, 80, 100- » → [(12, 45), (80, 80), (100, last)] ; message clair si la saisie est illisible."""
    ranges = []
    text = re.sub(r"\s*(?:-|–|à)\s*", "-", text.strip())  # « 12 à 45 », « 12 – 45 » → « 12-45 »
    for part in re.split(r"[,;\s]+", text):
        if not part:
            continue
        m = re.fullmatch(r"(\d*)-(\d*)|(\d+)", part)
        if not m or part == "-":
            raise AnalysisError(f"« {part} » n'est pas une sélection de {word}s lisible : écrivez par exemple 12-45, 80.")
        start, end = (int(m.group(3)), int(m.group(3))) if m.group(3) else (int(m.group(1) or 1), int(m.group(2) or last))
        if start > end:
            start, end = end, start
        if start < 1 or start > last:
            raise AnalysisError(f"La {word} {start} n'existe pas : le document va de 1 à {last}.")
        ranges.append((start, min(end, last)))
    return ranges


def select_sections(doc: StoredDocument, text: str) -> StoredDocument:
    """Copie du document réduite aux pages (ou slides) choisies, enregistrée comme un document à part.

    Le nom reste le même : les sources citées (« Page 12 ») renvoient toujours au bon passage.
    """
    numbered = doc.numbered()
    if not numbered:
        raise AnalysisError(f"{doc.name} ne se découpe pas en pages : il est analysé en entier.")
    kind, last = numbered
    word = kind[:-1]
    ranges = parse_selection(text, last, word)
    if not ranges:
        return doc
    keep = lambda n: any(a <= n <= b for a, b in ranges)  # noqa: E731
    blocks = [b for b in doc.blocks if keep(int(_NUMBERED.match(b.location).group(2)))]
    if not blocks:
        raise AnalysisError(f"Aucune {word} avec du texte dans la sélection « {text} » de {doc.name}.")
    label = ", ".join(f"{a}-{b}" if a != b else str(a) for a, b in ranges)
    unit = "p." if kind == "pages" else "slides"
    plural = "s" if len(blocks) > 1 else ""
    selected = StoredDocument(
        str(uuid.uuid4()), doc.name, doc.ext, doc.size_bytes,
        f"{len(blocks)} {word}{plural} sur {doc.units} ({unit} {label})",
        len(blocks) if kind == "pages" else max(1, round(sum(len(b.content) for b in blocks) / 2500)),
        blocks, doc.warnings,
        [dict(i) for i in doc.images if (n := image_reader.number(i["location"])) is not None and keep(n)],
    )
    DOCUMENTS[selected.id] = selected
    store.save_document(selected)
    return selected


DOCUMENTS: dict[str, StoredDocument] = {}
_parser = MultiFormatDocumentParser()


# Anciens formats binaires d'Office : aucune des bibliothèques de lecture ne les ouvre.
LEGACY_FORMATS = {".doc": ".docx", ".xls": ".xlsx", ".ppt": ".pptx"}


def store_document(content: bytes, file_name: str) -> StoredDocument:
    safe_name = Path(file_name).name or "document.txt"
    suffix = Path(safe_name).suffix.lower()
    if suffix in LEGACY_FORMATS:
        modern = LEGACY_FORMATS[suffix]
        raise AnalysisError(
            f"{safe_name} est à l'ancien format {suffix}, que DocAnalyser ne sait pas lire. Ouvrez-le dans "
            f"Office et enregistrez-le au format {modern} (Fichier › Enregistrer sous), puis importez-le à nouveau."
        )
    try:
        check_format(safe_name, content)
    except UnsupportedFormat as exc:
        raise AnalysisError(str(exc)) from exc
    doc_id = str(uuid.uuid4())
    path = settings.STORAGE_DIR / f"v2_{doc_id}_{safe_name}"
    path.write_bytes(content)
    try:
        parsed = _parser.parse(path, safe_name)
    except Exception as exc:  # fichier corrompu, format non lisible
        raise AnalysisError(f"Impossible de lire {safe_name} : {exc}") from exc
    blocks = [b for b in parsed.blocks if b.content.strip()]
    images = image_reader.save(image_reader.extract(path, safe_name, parsed.empty_pages))
    if not blocks and not images:
        detail = f" ({parsed.warnings[0]})" if parsed.warnings else ""
        raise AnalysisError(f"Aucun texte lisible dans {safe_name}{detail}. Les documents scannés doivent être océrisés.")
    if not blocks:
        parsed.warnings = [f"Aucun texte dans {safe_name} : il ne sera analysé qu'avec un modèle qui voit les images "
                           "(« Lire les images avec », au lancement)."]
    ext = Path(safe_name).suffix.lower().lstrip(".") or "txt"
    chars = sum(len(b.plain_text()) for b in blocks)
    pages = len(blocks) if ext == "pdf" else max(1, round(chars / 2500))
    doc = StoredDocument(doc_id, safe_name, ext, len(content), parsed.units, pages, blocks, parsed.warnings, images)
    DOCUMENTS[doc_id] = doc
    store.save_document(doc)
    return doc


# ---------------------------------------------------------------------------
# Jobs
# ---------------------------------------------------------------------------

STEP_DEFS = [
    ("read", "Lecture des documents", 0, 15),
    ("index", "Découpage et indexation du contenu", 15, 30),
    ("themes", "Identification des grands thèmes", 30, 60),
    ("write", "Rédaction de la synthèse", 60, 90),
    ("format", "Mise en forme", 90, 100),
]


@dataclass
class Analysis:
    id: str
    mode: str
    level: str
    model_id: str
    language: str
    cite: bool
    documents: list[StoredDocument]
    created_at: datetime
    status: Literal["running", "done", "failed", "cancelled"] = "running"
    progress: float = 0.0
    step: int = 0
    preview: list[str] = field(default_factory=list)
    title: str = ""
    result: dict[str, Any] | None = None
    markdown: str = ""
    error: str | None = None
    task: asyncio.Task | None = None
    active_model_id: str = ""
    batched: bool = False  # corpus trop grand pour le modèle : analyse par lots
    step_notes: dict[int, str] = field(default_factory=dict)  # précisions d'étape (« lot 3/6 »)
    context_cap: int = 0  # plafond de taille de requête après un échec d'envoi en un seul bloc
    questions: list[dict[str, Any]] = field(default_factory=list)  # questions posées sur les documents (qa_service)
    markdown_edited: bool = False  # texte exporté modifié à la main après l'analyse
    vision_model_id: str = ""  # modèle qui lit les images des documents ; vide = texte seul
    error_settings: bool = False  # l'échec se corrige dans les Réglages (clé, adresse, modèle)
    eta_at: float = 0.0  # fin estimée (horodatage time.time()), mesurée sur les premiers lots ; 0 = inconnue
    # Appel au modèle en cours : {"since": horodatage, "chars": caractères reçus} ; vide = aucun
    activity: dict[str, Any] = field(default_factory=dict)
    # Thème en cours d'approfondissement (deepen_service) : {"theme", "title", "status", "error"} ; vide = aucun
    deepening: dict[str, Any] = field(default_factory=dict)
    # Gros documents : False = synthèse courte (longueur bornée, détail en annexe) ; True = tout rédiger
    full_length: bool = False
    # Relecture de fidélité (review_service) : chaque point relu par le modèle face à ses passages d'origine
    review: bool = False
    # Présentation PowerPoint (slides_service) : {"status", "key", "done", "total", "error", "items"} ; vide = jamais préparée
    slides: dict[str, Any] = field(default_factory=dict)
    # Analyse personnalisée : {"name", "request", "instruction", "plan": [{"title", "scope"}], "tone", "actions_label"}
    custom: dict[str, Any] = field(default_factory=dict)
    folder_id: str = ""  # dossier de l'historique (thème, projet) ; vide = sans dossier
    # Archivée (allégée) : documents d'origine supprimés, synthèse gardée ; documents = noms seulement (sans texte)
    archived: bool = False

    @property
    def mode_label(self) -> str:
        return mode_label(self.mode, self.custom)

    def step_details(self) -> list[str]:
        total_pages = sum(d.pages for d in self.documents)
        n = len(self.documents)
        cite = ", avec citations des sources" if self.cite else ""
        return [
            f"{n} fichier{'s' if n > 1 else ''} · {total_pages} page{'s' if total_pages > 1 else ''}",
            "Repérage des passages, intervenants et citations",
            "Reconstitution des étapes du parcours" if self.mode == "flow"
            else "Mise en regard des documents, point par point" if self.mode == "compare"
            else "Repérage de ce que demande la consigne" if self.mode == "custom"
            else "Regroupement des idées récurrentes entre documents",
            f"Niveau {LEVEL_LABELS[self.level].lower()}{cite}",
            "Structuration par étapes, frictions et opportunités" if self.mode == "flow"
            else "Structuration par thèmes et points clés",
        ]

    def public(self) -> dict[str, Any]:
        details = self.step_details()
        steps = []
        for i, (key, label, start, end) in enumerate(STEP_DEFS):
            if key == "themes" and self.mode == "flow":
                label = "Identification des étapes du parcours"
            if key == "index" and self.batched:
                label = "Découpage et extraction par lots"
            if self.status == "done" or i < self.step:
                state, local = "done", 100
            elif i == self.step and self.status == "running":
                state = "active"
                local = round(max(0.0, min(1.0, (self.progress - start) / (end - start))) * 100)
            else:
                state, local = "pending", 0
            detail = self.step_notes.get(i, details[i])
            steps.append({"key": key, "label": label, "detail": detail, "state": state, "progress": local})
        spec = next((m for m in all_models() if m.id == (self.active_model_id or self.model_id)), None)
        return {
            "id": self.id,
            "status": self.status,
            "progress": 100 if self.status == "done" else int(self.progress),
            "steps": steps,
            "preview": self.preview,
            "title": self.title,
            "mode": self.mode,
            "mode_label": self.mode_label,
            "custom": self.custom or None,
            "level": self.level,
            "level_label": LEVEL_LABELS[self.level],
            "model_id": self.model_id,
            "model_name": spec.name if spec else self.model_id.split(":", 1)[-1],
            "model_fallback": bool(self.active_model_id and self.active_model_id != self.model_id),
            "language": self.language,
            "cite": self.cite,
            "documents": [d.public() for d in self.documents],
            "created_at": self.created_at.isoformat(),
            "result": self.result,
            "markdown": self.markdown,
            "error": self.error,
            "error_settings": self.error_settings,
            "questions": self.questions,
            "deepening": self.deepening or None,
            "markdown_edited": self.markdown_edited,
            "vision_model_id": self.vision_model_id,
            "full_length": self.full_length,
            "review": self.review,
            "folder_id": self.folder_id or None,
            "archived": self.archived,
            "slides": self._slides(),
            "eta_seconds": max(0, round(self.eta_at - time.time())) if self.status == "running" and self.eta_at else None,
            "activity": self._activity() if self.status == "running" else None,
        }

    def _slides(self) -> dict[str, Any] | None:
        from app.services import slides_service  # import local : le module dépend de celui-ci

        return slides_service.public(self)

    def _activity(self) -> dict[str, Any] | None:
        """Ce que fait le modèle : il lit la requête (rien reçu encore) ou il écrit (caractères reçus)."""
        if not self.activity.get("since"):
            return None
        chars = int(self.activity.get("chars") or 0)
        thinking = int(self.activity.get("thinking") or 0)
        phase = "writing" if chars else "thinking" if thinking else "reading"
        return {"phase": phase, "seconds": max(0, round(time.time() - self.activity["since"])), "chars": chars or thinking}

    def summary(self) -> dict[str, Any]:
        spec = next((m for m in all_models() if m.id == (self.active_model_id or self.model_id)), None)
        return {
            "id": self.id,
            "title": self.title or self.mode_label,
            "status": self.status,
            "mode": self.mode,
            "mode_label": self.mode_label,
            "level_label": LEVEL_LABELS[self.level],
            "model_name": spec.name if spec else self.model_id.split(":", 1)[-1],
            "documents": [d.name for d in self.documents],
            "created_at": self.created_at.isoformat(),
            "folder_id": self.folder_id or None,
            "archived": self.archived,
            "size_bytes": analysis_size(self),
        }


ANALYSES: dict[str, Analysis] = {}


def clean_custom(custom: dict[str, Any] | None) -> dict[str, Any]:
    """Consigne d'une analyse personnalisée, nettoyée : textes rognés, parties vides retirées."""
    c = custom or {}
    plan = [{"title": _s(p.get("title")), "scope": _s(p.get("scope"))}
            for p in c.get("plan") or [] if isinstance(p, dict) and _s(p.get("title"))]
    return {
        "name": _s(c.get("name")), "request": _s(c.get("request")), "instruction": _s(c.get("instruction")),
        "plan": plan, "tone": _s(c.get("tone")) or "neutre", "actions_label": _s(c.get("actions_label")),
        **({"template_id": _s(c.get("template_id"))} if _s(c.get("template_id")) else {}),
    }


def guidance(analysis: Analysis) -> str:
    """Consigne propre au mode de l'analyse (documents comparés, demande de l'analyse personnalisée)."""
    return mode_guidance(analysis.mode, analysis.custom, [d.name for d in analysis.documents])


def create_analysis(
    document_ids: list[str], mode: str, level: str, model_id: str, language: str, cite: bool,
    sections: dict[str, str] | None = None, vision_model_id: str = "", full_length: bool = False,
    custom: dict[str, Any] | None = None, folder_id: str = "", review: bool = False,
) -> Analysis:
    """sections : pages (ou slides) à analyser par document, par exemple {id: "12-45, 80"} ; absent = tout.

    custom : consigne de l'analyse personnalisée (mode « custom »), voir clean_custom.
    """
    if mode not in MODE_LABELS:
        raise AnalysisError(f"Mode inconnu : {mode}")
    custom = clean_custom(custom) if mode == "custom" else {}
    if mode == "custom" and not (custom["instruction"] or custom["request"]):
        raise AnalysisError("Décrivez l'analyse voulue : la consigne de l'analyse personnalisée est vide.")
    if mode == "compare" and len(set(document_ids)) < 2:
        raise AnalysisError("La comparaison demande au moins deux documents.")
    if level not in LEVEL_LABELS:
        raise AnalysisError(f"Niveau inconnu : {level}")
    if folder_id and folder_id not in FOLDERS:
        raise AnalysisError("Ce dossier n'existe plus : choisissez-en un autre.")
    spec = get_model(model_id)
    if not is_configured(spec):
        raise SettingsProblem(f"L'adresse de la connexion « {spec.provider.name} » n'est pas renseignée pour {spec.name} : "
                              "complétez-la dans les Réglages.")
    docs = []
    for doc_id in document_ids:
        doc = DOCUMENTS.get(doc_id)
        if not doc:
            raise AnalysisError("Un des documents est introuvable : importez-le à nouveau.")
        wanted = (sections or {}).get(doc_id, "").strip()
        docs.append(select_sections(doc, wanted) if wanted else doc)
    if not docs:
        raise AnalysisError("Importez au moins un document.")
    if vision_model_id:
        vision = get_model(vision_model_id)
        if not is_configured(vision):
            raise AnalysisError(f"Le modèle {vision.name}, choisi pour lire les images, n'est pas configuré.")
    else:
        only_images = [d.name for d in docs if not d.blocks]
        if only_images:
            raise AnalysisError(
                f"{', '.join(only_images)} ne contien{'nent' if len(only_images) > 1 else 't'} que des images : "
                "choisissez un modèle qui voit les images (« Lire les images avec »), ou retirez ce document."
            )

    analysis = Analysis(
        id=str(uuid.uuid4()), mode=mode, level=level, model_id=model_id,
        language=language, cite=cite, documents=docs, created_at=datetime.now(timezone.utc),
        vision_model_id=vision_model_id, full_length=full_length, custom=custom, folder_id=folder_id,
        review=review and mode != "flow",
    )
    ANALYSES[analysis.id] = analysis
    store.save_analysis(analysis)
    analysis.task = asyncio.create_task(_run(analysis, spec))
    return analysis


def retry_analysis(old: Analysis) -> Analysis:
    """Relance une analyse échouée ou annulée, avec les mêmes documents et réglages, à la place de l'ancienne.

    Les lots déjà extraits (gardés sur le disque) sont repris : l'analyse repart là où elle s'était arrêtée.
    """
    if old.archived:
        raise AnalysisError("Cette analyse est archivée : ses documents d'origine ont été supprimés.")
    if old.status not in ("failed", "cancelled"):
        raise AnalysisError("Seule une analyse échouée ou annulée peut être reprise.")
    new = create_analysis([d.id for d in old.documents], old.mode, old.level, old.model_id, old.language, old.cite,
                          vision_model_id=old.vision_model_id, full_length=old.full_length, custom=old.custom,
                          folder_id=old.folder_id if old.folder_id in FOLDERS else "", review=old.review)
    delete_analysis(old)  # ses documents servent à la nouvelle : ils sont gardés
    return new


def set_markdown(analysis: Analysis, markdown: str | None) -> None:
    """Texte exporté (Markdown, Word, PDF) modifié à la main ; None revient au texte produit par l'analyse."""
    if analysis.status != "done":
        raise AnalysisError("La synthèse n'est pas encore prête.")
    if markdown is None or not markdown.strip():
        analysis.markdown, analysis.markdown_edited = to_markdown(analysis), False
    else:
        analysis.markdown, analysis.markdown_edited = markdown, True
    store.save_analysis(analysis)


def cancel_analysis(analysis: Analysis) -> None:
    if analysis.status == "running" and analysis.task:
        analysis.task.cancel()
    if analysis.status == "running":
        analysis.status = "cancelled"
    store.save_analysis(analysis)


def delete_analysis(analysis: Analysis) -> None:
    """Supprime une analyse, et ses documents s'ils ne servent à aucune autre analyse."""
    cancel_analysis(analysis)
    ANALYSES.pop(analysis.id, None)
    store.delete_analysis(analysis.id)
    if analysis.archived:  # ses documents sont déjà supprimés (il ne reste que leurs noms)
        return
    still_used = {d.id for a in ANALYSES.values() for d in a.documents}
    for doc in analysis.documents:
        if doc.id not in still_used:
            DOCUMENTS.pop(doc.id, None)
            store.delete_document(doc.id)


def load_history() -> None:
    """Recharge documents, analyses et dossiers enregistrés (appelé au démarrage du serveur)."""
    documents, analyses = store.load_all()
    FOLDERS.update(store.load_folders())
    for folder_id, questions in store.load_folder_questions().items():
        if folder_id not in FOLDERS:
            continue
        for q in questions:
            if q.get("status") == "running":  # réponse en cours au moment de l'arrêt
                q["status"], q["error"] = "failed", "Réponse interrompue par un redémarrage du serveur. Posez à nouveau la question."
        FOLDER_QUESTIONS[folder_id] = questions
    for folder_id, synthesis in store.load_folder_syntheses().items():
        if folder_id not in FOLDERS:
            continue
        if synthesis.get("status") == "running":  # synthèse en cours au moment de l'arrêt
            synthesis.update(status="failed", error="Synthèse interrompue par un redémarrage du serveur. Relancez-la.")
        FOLDER_SYNTHESES[folder_id] = synthesis
    for a in analyses.values():
        if a.folder_id and a.folder_id not in FOLDERS:  # dossier disparu : l'analyse revient « sans dossier »
            a.folder_id = ""
    DOCUMENTS.update(documents)
    ANALYSES.update(analyses)


# -- Dossiers de l'historique (un dossier par analyse, à plat) ------------------

FOLDERS: dict[str, dict[str, Any]] = {}
# Questions posées à tout un dossier (qa_service.ask_folder), par dossier
FOLDER_QUESTIONS: dict[str, list[dict[str, Any]]] = {}
# Synthèse croisée des analyses d'un dossier (folder_service), par dossier
FOLDER_SYNTHESES: dict[str, dict[str, Any]] = {}
MAX_FOLDER_NAME = 60


def _folder_name(name: str, ignore_id: str = "") -> str:
    clean = " ".join((name or "").split())[:MAX_FOLDER_NAME]
    if not clean:
        raise AnalysisError("Donnez un nom au dossier.")
    if any(f["id"] != ignore_id and f["name"].lower() == clean.lower() for f in FOLDERS.values()):
        raise AnalysisError(f"Un dossier s'appelle déjà « {clean} ».")
    return clean


def list_folders() -> list[dict[str, Any]]:
    """Dossiers rangés par nom, avec le nombre d'analyses qu'ils contiennent."""
    counts: dict[str, int] = {}
    for a in ANALYSES.values():
        counts[a.folder_id] = counts.get(a.folder_id, 0) + 1
    return [{**f, "count": counts.get(f["id"], 0)} for f in sorted(FOLDERS.values(), key=lambda f: f["name"].lower())]


def create_folder(name: str) -> dict[str, Any]:
    folder = {"id": str(uuid.uuid4()), "name": _folder_name(name), "created_at": datetime.now(timezone.utc).isoformat()}
    FOLDERS[folder["id"]] = folder
    store.save_folder(folder)
    return {**folder, "count": 0}


def rename_folder(folder_id: str, name: str) -> dict[str, Any]:
    folder = FOLDERS.get(folder_id)
    if not folder:
        raise AnalysisError("Ce dossier n'existe plus.")
    folder["name"] = _folder_name(name, folder_id)
    store.save_folder(folder)
    return {**folder, "count": sum(1 for a in ANALYSES.values() if a.folder_id == folder_id)}


def delete_folder(folder_id: str) -> None:
    """Supprime le dossier ; ses analyses sont gardées et reviennent « sans dossier »."""
    FOLDERS.pop(folder_id, None)
    FOLDER_QUESTIONS.pop(folder_id, None)
    FOLDER_SYNTHESES.pop(folder_id, None)
    store.delete_folder(folder_id)
    for a in ANALYSES.values():
        if a.folder_id == folder_id:
            a.folder_id = ""
            store.save_analysis(a)


def move_analysis(analysis: Analysis, folder_id: str | None) -> None:
    if folder_id and folder_id not in FOLDERS:
        raise AnalysisError("Ce dossier n'existe plus.")
    analysis.folder_id = folder_id or ""
    store.save_analysis(analysis)


async def _creep(analysis: Analysis, target: float) -> None:
    """Fait avancer doucement la barre pendant un appel LLM dont on ne connaît pas la durée."""
    while True:
        await asyncio.sleep(0.5)
        analysis.progress += max(0.05, (target - analysis.progress) * 0.03)
        analysis.progress = min(analysis.progress, target)


async def _with_creep(analysis: Analysis, end: float, coro):
    creeper = asyncio.create_task(_creep(analysis, end - 1))
    try:
        return await coro
    finally:
        creeper.cancel()


async def _call(
    analysis: Analysis, chain: list[ModelSpec], system_prompt: str, user: str, want_json: bool = True,
    on_text: Callable[[str], None] | None = None, patient: bool = True,
) -> str:
    """Appelle le modèle actif ; bascule sur le suivant de la chaîne en cas de quota ou de surcharge.

    patient=False : un seul essai par modèle (inutile de renvoyer plusieurs fois une requête démesurée).
    """
    start = next((i for i, m in enumerate(chain) if m.id == analysis.active_model_id), 0)
    last: Exception | None = None
    for spec in chain[start:]:
        for attempt, wait in enumerate((0, *RETRY_WAITS) if patient else (0,)):
            if wait:
                await asyncio.sleep(wait)  # surcharge passagère : on patiente avant de réessayer
            try:
                token = _ACTIVITY.set(analysis.activity)
                try:
                    out = await _complete(spec, system_prompt, user, want_json, on_text)
                finally:
                    _ACTIVITY.reset(token)
                    analysis.activity.clear()
                analysis.active_model_id = spec.id
                return out
            except llm_client.RateLimitError as exc:
                last = exc
                if re.search(r"per ?day|PerDay|daily", str(exc), re.I):
                    break  # quota journalier épuisé : inutile d'insister, modèle suivant
                # limite par minute : elle se lève d'elle-même, on réessaie après une pause
            except llm_client.TimeoutError as exc:
                last = exc
                logger.warning("%s n'a pas répondu en %s", spec.name, _minutes(request_timeout(spec, streaming=True)))
                break  # modèle bloqué : on passe directement au suivant plutôt que de l'attendre à nouveau
            except _RETRYABLE as exc:
                last = exc
            except AnalysisError:
                raise
            except Exception as exc:
                logger.warning("Appel à %s refusé : %s", spec.name, exc)  # détail complet dans la console du backend
                settings = isinstance(exc, (llm_client.AuthenticationError, llm_client.NotFoundError))
                raise (SettingsProblem if settings else AnalysisError)(_friendly_error(spec, exc)) from exc
    raise ProviderUnavailable(_friendly_error(chain[-1] if len(chain) > 1 else chain[0], last or Exception()),
                              timed_out=isinstance(last, llm_client.TimeoutError),
                              settings=isinstance(last, llm_client.ConnectionFailedError))


def _enter(analysis: Analysis, step: int) -> None:
    analysis.step = step
    analysis.progress = max(analysis.progress, STEP_DEFS[step][2])


async def _run(analysis: Analysis, spec: ModelSpec) -> None:
    from app.services import batch_pipeline  # import local : le module dépend de celui-ci

    chain = fallback_chain(spec)
    try:
        # 1. Lecture (et images lues par le modèle de vision, s'il y en a un)
        _enter(analysis, 0)
        if analysis.vision_model_id:
            from app.services import vision_service

            await vision_service.read_images(analysis)
        if not any(d.blocks for d in analysis.documents):
            detail = analysis.step_notes.get(0, "")
            raise AnalysisError("Aucun texte à analyser : le modèle de vision n'a rien pu lire dans les images."
                                + (f" ({detail})" if detail else ""))
        segments = [b.to_prompt_segment() for d in analysis.documents for b in d.blocks]
        corpus = "\n".join(segments)
        checker = QuoteChecker("\n".join(d.plain_text() for d in analysis.documents))
        await asyncio.sleep(0.6)  # laisse l'interface afficher l'étape
        await _fit_local_context(analysis, chain[0])

        run_batches = batch_pipeline.run_flow if analysis.mode == "flow" else batch_pipeline.run_themes
        if batch_pipeline.needs_batches(chain[0], corpus, analysis.context_cap):
            # Corpus plus grand que la fenêtre du modèle : extraction par lots, puis rédaction thème par thème.
            analysis.batched = True
            data = await run_batches(analysis, chain, checker)
        else:
            large = len(corpus) / CHARS_PER_TOKEN > LARGE_REQUEST_TOKENS
            try:
                data = await _run_single_pass(analysis, chain, corpus, patient=not large)
            except ResponseTooLong:
                # Synthèse trop longue pour être écrite d'un bloc dans la fenêtre du modèle local : rédaction
                # thème par thème, plutôt qu'une suite écrite sans le texte source.
                analysis.batched = True
                analysis.active_model_id, analysis.preview, analysis.title = "", [], ""
                analysis.progress, analysis.step = 15, 1
                analysis.step_notes[1] = "Synthèse trop longue pour être écrite d'un bloc : passage à l'analyse par lots"
                data = await run_batches(analysis, chain, checker)
            except ProviderUnavailable:
                if not large:
                    raise
                # Le fournisseur n'a pas traité le corpus d'un bloc (souvent une limite de volume par minute) :
                # on repart en analyse par lots, avec des requêtes de taille raisonnable.
                analysis.batched, analysis.context_cap = True, FALLBACK_REQUEST_TOKENS
                analysis.active_model_id, analysis.preview, analysis.title = "", [], ""
                analysis.progress, analysis.step = 15, 1
                tokens_k = round(len(corpus) / CHARS_PER_TOKEN / 1000)
                analysis.step_notes[1] = (
                    f"Le modèle n'a pas pu traiter les ≈ {tokens_k} 000 tokens d'un seul bloc : passage à l'analyse par lots"
                )
                data = await run_batches(analysis, chain, checker)

        # 5. Mise en forme
        _enter(analysis, 4)
        doc_names = [d.name for d in analysis.documents]
        if analysis.mode == "flow":
            result = normalize_journey(data, doc_names, checker)
        else:
            facts = FactChecker("\n".join(d.plain_text() for d in analysis.documents), doc_names)
            result = normalize_themes(data, doc_names, checker, facts)
        result["coverage"] = data.get("coverage")
        if analysis.mode == "compare":
            result["contradictions"] = normalize_contradictions(data.get("contradictions"), doc_names)
            result["stats"]["contradictions"] = len(result["contradictions"])
        if analysis.review and analysis.mode != "flow":
            from app.services import review_service

            await review_service.review(analysis, chain, result)
        _flag_sources(result, analysis.documents)
        if analysis.mode != "flow" and (gaps := coverage_gaps(result, analysis.documents)):
            result["coverage_gaps"] = gaps
        analysis.title = result["title"] or analysis.title or analysis.mode_label
        result["title"] = analysis.title
        analysis.result = result
        analysis.markdown = to_markdown(analysis)
        analysis.progress = 100
        analysis.status = "done"
    except asyncio.CancelledError:
        analysis.status = "cancelled"
    except AnalysisError as exc:
        analysis.status, analysis.error = "failed", str(exc)
        analysis.error_settings = isinstance(exc, SettingsProblem) or getattr(exc, "settings", False)
    except Exception as exc:  # erreur inattendue
        analysis.status, analysis.error = "failed", f"Erreur inattendue : {str(exc)[:300]}"
    finally:
        analysis.eta_at = 0.0
        if analysis.id in ANALYSES:  # pas d'enregistrement si l'analyse vient d'être supprimée
            store.save_analysis(analysis)


LOCAL_MIN_CONTEXT = RESERVED_TOKENS + 8_000  # en dessous, un lot ne laisse presque plus de place au texte


async def _fit_local_context(analysis: Analysis, spec: ModelSpec) -> None:
    """Modèle Ollama : vérifie la fenêtre réellement ouverte, que l'adresse compatible OpenAI ne laisse pas choisir.

    Une fenêtre plus petite que les requêtes prévues ferait couper chaque lot sans prévenir : les requêtes sont
    alors réduites à cette fenêtre, ou l'analyse s'arrête tout de suite avec la marche à suivre.
    Un serveur distant (Ollama installé sur un serveur, derrière une adresse sans le port 11434) n'est pas
    reconnu comme local : on lit quand même sa fenêtre si c'est un Ollama qui a déjà chargé le modèle, sans
    requête préalable (une passerelle d'entreprise ne répond simplement pas à /api/ps).
    """
    from app.services import batch_pipeline

    if spec.provider.kind != "openai":
        return
    try:
        if spec.provider.local:
            # Petite requête : charge le modèle (ce qui serait fait de toute façon) pour lire sa fenêtre.
            await llm_client.chat(base_url=spec.provider.api_base, api_key=spec.provider.api_key, model=spec.name,
                                  messages=[{"role": "user", "content": "OK"}], max_tokens=1,
                                  ca_bundle=spec.provider.ca_bundle, timeout=request_timeout(spec))
        ctx = await llm_client.ollama_context_length(spec.provider.api_base, spec.name, spec.provider.ca_bundle)
    except llm_client.LLMError:
        return  # le vrai appel donnera l'erreur, avec son message
    planned = batch_pipeline.window_tokens(spec, analysis.context_cap)
    if not ctx or ctx >= planned:
        return
    if ctx < LOCAL_MIN_CONTEXT:
        raise AnalysisError(
            f"Ollama n'ouvre que {ctx:,} tokens de contexte pour {spec.name}, alors que DocAnalyser a besoin d'au "
            f"moins {LOCAL_MIN_CONTEXT:,} (ici {planned:,}) : la fin de chaque lot serait ignorée sans prévenir. "
            f"Dans Ollama, réglez « Context length » (ou la variable OLLAMA_CONTEXT_LENGTH) à {planned:,} ou plus, "
            "redémarrez Ollama, puis relancez l'analyse.".replace(",", " ")
        )
    analysis.context_cap = ctx
    logger.warning("Fenêtre d'Ollama pour %s : %s tokens (au lieu de %s prévus)", spec.name, ctx, planned)


SOURCE_CONTEXT = 3  # lignes autour du repère cité où un chiffre ou un nom du point peut se trouver


def _vision_anchors(doc: StoredDocument) -> set[str]:
    """Repères (« Page 12 », « Image 3 ») dont tout le texte a été lu dans une image par le modèle de vision."""
    from app.services.vision_service import PREFIX

    marks = tuple(PREFIX.values())
    vision = {b.location for b in doc.blocks if b.content.startswith(marks)}
    return vision - {b.location for b in doc.blocks if not b.content.startswith(marks)}


def _flag_sources(result: dict[str, Any], documents: list[StoredDocument]) -> None:
    """Vérifie les sources de chaque point.

    - « found » à False : le repère n'existe pas dans le document ;
    - « vision » à True : le passage cité a été lu dans une image par le modèle de vision (lecture à vérifier) ;
    - point « off_source » : chiffres et noms du point présents dans les documents, mais pas dans les passages
      qu'il cite (souvent un fait attribué à la mauvaise personne, au mauvais lieu ou au mauvais sujet).
    """
    from app.services import source_lookup

    by_name = {d.name: d for d in documents}
    vision = {d.name: _vision_anchors(d) for d in documents}
    for t in result.get("themes") or []:
        for p in t["points"]:
            cited: list[str] = []
            for src in p["sources"]:
                doc = by_name.get(src["document"])
                idx = source_lookup.resolve(doc, src["location"]) if doc and src["location"] else []
                src["found"] = bool(idx)
                if not idx:
                    continue
                lines = source_lookup.doc_lines(doc)
                if vision[doc.name] and all(lines[i].anchor in vision[doc.name] for i in idx):
                    src["vision"] = True
                lo, hi = max(0, min(idx) - SOURCE_CONTEXT), min(len(lines), max(idx) + SOURCE_CONTEXT + 1)
                cited += [ln.text for ln in lines[lo:hi]]
            p.pop("off_source", None)
            if cited:
                local = FactChecker("\n".join(cited))
                missing = [f for f in local.missing(f"{p['lead']}. {p['body']}") if f not in p.get("unverified", [])]
                if missing:
                    p["off_source"] = missing
    for c in result.get("contradictions") or []:
        for side in c["sides"]:
            doc = by_name.get(side["document"])
            side["found"] = bool(doc and side["location"] and source_lookup.location_exists(doc, side["location"]))
    if isinstance(result.get("stats"), dict) and result.get("themes"):
        result["stats"]["off_source"] = sum(1 for t in result["themes"] for p in t["points"] if p.get("off_source"))


GAP_MIN_LINES = 40  # documents plus courts : pas de contrôle (quelques lignes suffisent à tout couvrir)
GAP_SHARE = 0.25  # fin de document jamais citée au-delà de cette part : signalée


def coverage_gaps(result: dict[str, Any], documents: list[StoredDocument]) -> list[str]:
    """Oublis probables, d'après les sources citées : fin d'un long document jamais citée.

    Les modèles résument souvent bien le début d'un long texte et survolent la fin. Contrôle sans le modèle,
    seulement quand les points citent leurs sources.
    """
    from app.services import source_lookup

    themes = result.get("themes") or []
    sources = [s for t in themes for p in t["points"] for s in p["sources"] if s.get("found")]
    if not sources:
        return []
    gaps = []
    for doc in documents:
        lines = source_lookup.doc_lines(doc) if doc.blocks else []
        if len(lines) < GAP_MIN_LINES:
            continue
        cited = [i for s in sources if s["document"] == doc.name for i in source_lookup.resolve(doc, s["location"])]
        if not cited:
            continue  # document jamais cité : déjà signalé à l'écran (« Aucun élément retenu de ce document »)
        last = max(cited)
        if (len(lines) - 1 - last) / len(lines) > GAP_SHARE:
            share = round(100 * (len(lines) - 1 - last) / len(lines))
            gaps.append(f"Rien n'est cité dans {doc.name} après « {lines[last].ref} » : la fin du document "
                        f"(≈ {share} % du texte) est peut-être mal couverte.")
    return gaps


_JSON_STR = r'"((?:[^"\\]|\\.)*)"'


def _streamed_names(text: str, mode: str) -> tuple[str, list[str]]:
    """Titre de l'étude et noms des thèmes (ou étapes) déjà complets dans une réponse JSON en cours d'écriture."""
    def decode(raw: str) -> str:
        try:
            return json.loads(f'"{raw}"')
        except json.JSONDecodeError:
            return raw

    title_match = re.search(r'"title"\s*:\s*' + _JSON_STR, text)
    title = decode(title_match.group(1)) if title_match else ""
    key, field_name = ('"phases"', "name") if mode == "flow" else ('"themes"', "title")
    start = text.find(key)
    if start < 0:
        return title, []
    segment = text[start:]
    ends = [i for i in (segment.find(k) for k in (('"flow"',) if mode == "flow" else ('"contradictions"', '"actions"'))) if i > 0]
    if ends:
        segment = segment[:min(ends)]
    names = [decode(n) for n in re.findall(rf'"{field_name}"\s*:\s*' + _JSON_STR, segment)]
    return title, [n.strip() for n in names if n.strip()]


async def _run_single_pass(analysis: Analysis, chain: list[ModelSpec], corpus: str, patient: bool = True) -> dict[str, Any]:
    """Le corpus tient dans la fenêtre du modèle : un seul appel sur le texte intégral.

    La réponse arrive en streaming : les thèmes s'affichent dans l'aperçu dès que le modèle les écrit,
    et l'étape « Rédaction » commence au premier thème.
    """
    _enter(analysis, 1)
    analysis.progress = 30
    _enter(analysis, 2)

    def on_text(text: str) -> None:
        title, names = _streamed_names(text, analysis.mode)
        if title and not analysis.title:
            analysis.title = title
        if names:
            if analysis.step < 3:
                _enter(analysis, 3)
            analysis.preview = names

    async def creep() -> None:
        while True:
            await asyncio.sleep(0.5)
            target = 59 if analysis.step < 3 else 89
            analysis.progress = min(target, analysis.progress + max(0.05, (target - analysis.progress) * 0.03))

    creeper = asyncio.create_task(creep())
    try:
        data = await _call_json(
            analysis, chain, _full_prompt(analysis.mode, analysis.level, analysis.language, analysis.cite, guidance(analysis)),
            "Corpus :\n\n" + corpus, on_text=on_text, patient=patient,
        )
    finally:
        creeper.cancel()
    _enter(analysis, 3)
    return data




# -- Place occupée et archivage (allègement) -------------------------------------

def document_size(doc: StoredDocument) -> int:
    """Fichier d'origine, texte extrait (base) et images mises de côté."""
    if not doc.id:
        return 0
    return store.document_bytes(doc.id) + sum(image_reader.image_bytes(i.get("file", "")) for i in doc.images)


def analysis_size(analysis: Analysis) -> int:
    """Place occupée par l'analyse : sa fiche, et ses documents (comptés entiers, même partagés)."""
    return store.analysis_bytes(analysis.id) + sum(document_size(d) for d in analysis.documents)


def storage_bytes() -> int:
    """Tout ce que DocAnalyser garde sur le disque (base, documents, images, lots, modèles d'analyse)."""
    total = 0
    for f in settings.STORAGE_DIR.rglob("*"):
        try:
            if f.is_file():
                total += f.stat().st_size
        except OSError:
            pass
    return total


def archive_analysis(analysis: Analysis) -> int:
    """Allège l'analyse : supprime ses documents d'origine (sauf s'ils servent ailleurs), garde la synthèse.

    Ne se défait pas. Ensuite : plus de questions, de sources ni d'approfondissement. Rend la place libérée (octets),
    effective dans la base après compact_storage.
    """
    if analysis.archived:
        return 0
    if analysis.status == "running":
        raise AnalysisError("Attendez la fin de l'analyse avant de l'archiver.")
    shared = {d.id for a in ANALYSES.values() if a is not analysis for d in a.documents}
    freed = sum(document_size(d) for d in analysis.documents if d.id not in shared)
    docs = analysis.documents
    analysis.documents = [StoredDocument("", d.name, d.ext, d.size_bytes, d.units, d.pages, []) for d in docs]
    analysis.archived = True
    analysis.slides = {}  # préparation PowerPoint : se refait depuis la synthèse
    store.save_analysis(analysis)
    still_used = {d.id for a in ANALYSES.values() for d in a.documents}
    for doc in docs:
        if doc.id and doc.id not in still_used:
            DOCUMENTS.pop(doc.id, None)
            store.delete_document(doc.id)
    image_reader.purge({i["file"] for d in DOCUMENTS.values() for i in d.images})
    return freed


def compact_storage() -> int:
    """Après des suppressions ou archivages : la base rend au disque la place libérée. Rend la place totale."""
    store.vacuum()
    return storage_bytes()
