from __future__ import annotations

import re
from typing import Literal

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.core.config import settings
from app.services import analysis_service as svc
from app.services import custom_service, deepen_service, folder_service, pptx_export, qa_service, slides_service
from app.services import store
from app.services.export_service import markdown_to_docx, markdown_to_html, markdown_to_pdf
from app.services.report_markdown import without_annex
from app.services.source_lookup import passage

router = APIRouter(prefix="/api/v2", tags=["DocAnalyser"])


class PlanPart(BaseModel):
    title: str = Field(max_length=160)
    scope: str = Field(default="", max_length=600)


class CustomSpec(BaseModel):
    """Consigne d'une analyse personnalisée (mode « custom »), ou d'un modèle d'analyse enregistré."""
    name: str = Field(default="", max_length=120)
    request: str = Field(default="", max_length=2000)
    instruction: str = Field(default="", max_length=6000)
    plan: list[PlanPart] = Field(default_factory=list, max_length=custom_service.MAX_PLAN_PARTS)
    tone: Literal["neutre", "formel", "pedagogique", "direct"] = "neutre"
    actions_label: str = Field(default="", max_length=80)
    template_id: str = Field(default="", max_length=64)


class AnalysisCreate(BaseModel):
    document_ids: list[str] = Field(min_length=1)
    mode: Literal["global", "transcript", "notes", "flow", "compare", "custom"]
    level: Literal["synth", "detail", "deep"]
    model_id: str
    language: Literal["fr", "en"] = "fr"
    cite: bool = True
    # Pages (ou slides) à analyser, par document : {"id du document": "12-45, 80"} ; absent = document entier
    sections: dict[str, str] = Field(default_factory=dict)
    # Modèle qui lit les images des documents (pages scannées, schémas, photos) ; vide = texte seul
    vision_model_id: str = ""
    # Gros documents : False = synthèse courte (longueur bornée, détail en annexe) ; True = tout rédiger
    full_length: bool = False
    # Relecture de fidélité : chaque point relu par le modèle face à ses passages d'origine (analyse plus longue)
    review: bool = False
    # Analyse personnalisée : consigne, plan, ton et rubrique finale (obligatoire en mode « custom »)
    custom: CustomSpec | None = None
    # Dossier de l'historique où ranger l'analyse ; vide = sans dossier
    folder_id: str = Field(default="", max_length=64)


def _get(analysis_id: str) -> svc.Analysis:
    analysis = svc.ANALYSES.get(analysis_id)
    if not analysis:
        raise HTTPException(status_code=404, detail="Analyse introuvable : elle a peut-être été supprimée de l’historique.")
    return analysis


@router.get("/models")
async def list_models() -> list[dict]:
    return await svc.model_options_with_vision()


@router.post("/documents")
async def upload_document(file: UploadFile = File(...)) -> dict:
    limit = settings.MAX_UPLOAD_MB * 1024 * 1024
    chunks, size = [], 0
    while chunk := await file.read(1024 * 1024):  # lu par morceaux : un fichier trop gros est refusé sans tout charger
        size += len(chunk)
        if size > limit:
            raise HTTPException(
                status_code=413,
                detail=f"{file.filename or 'Ce fichier'} dépasse {settings.MAX_UPLOAD_MB} Mo, la taille maximale "
                       "acceptée. Découpez-le, ou relevez MAX_UPLOAD_MB dans le fichier .env.",
            )
        chunks.append(chunk)
    content = b"".join(chunks)
    if not content:
        raise HTTPException(status_code=400, detail="Fichier vide.")
    try:
        doc = svc.store_document(content, file.filename or "document.txt")
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return doc.public()


@router.get("/documents/{document_id}")
async def get_document(document_id: str) -> dict:
    """Un document déjà importé, par exemple envoyé par Snappy Transcript (« Analyser dans DocAnalyser »)."""
    doc = svc.DOCUMENTS.get(document_id)
    if doc is None:
        raise HTTPException(status_code=404, detail="Ce document n'est plus disponible : renvoyez-le depuis l'application d'origine.")
    return doc.public()


@router.delete("/documents/{document_id}", status_code=204)
async def delete_document(document_id: str) -> Response:
    """Retire un document importé, sauf s'il sert à une analyse enregistrée."""
    if not any(d.id == document_id for a in svc.ANALYSES.values() for d in a.documents):
        svc.DOCUMENTS.pop(document_id, None)
        store.delete_document(document_id)
    return Response(status_code=204)


@router.get("/analyses")
async def list_analyses() -> list[dict]:
    items = sorted(svc.ANALYSES.values(), key=lambda a: a.created_at, reverse=True)
    return [a.summary() for a in items]


@router.post("/analyses", status_code=202)
async def create_analysis(payload: AnalysisCreate) -> dict:
    try:
        analysis = svc.create_analysis(
            payload.document_ids, payload.mode, payload.level, payload.model_id, payload.language, payload.cite,
            payload.sections, payload.vision_model_id, payload.full_length,
            payload.custom.model_dump() if payload.custom else None, payload.folder_id, payload.review,
        )
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return analysis.public()


@router.get("/analyses/{analysis_id}")
async def get_analysis(analysis_id: str) -> dict:
    return _get(analysis_id).public()


@router.post("/analyses/{analysis_id}/cancel")
async def cancel_analysis(analysis_id: str) -> dict:
    analysis = _get(analysis_id)
    svc.cancel_analysis(analysis)
    return analysis.public()


@router.post("/analyses/{analysis_id}/retry", status_code=202)
async def retry_analysis(analysis_id: str) -> dict:
    """Reprend une analyse échouée ou annulée ; les lots déjà extraits ne sont pas redemandés au modèle."""
    try:
        return svc.retry_analysis(_get(analysis_id)).public()
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class MarkdownUpdate(BaseModel):
    markdown: str | None = Field(default=None, max_length=2_000_000)  # None : retour au texte d'origine


@router.put("/analyses/{analysis_id}/markdown")
async def update_markdown(analysis_id: str, payload: MarkdownUpdate) -> dict:
    """Texte de la synthèse modifié avant export (Markdown, Word, PDF)."""
    analysis = _get(analysis_id)
    try:
        svc.set_markdown(analysis, payload.markdown)
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return analysis.public()


@router.post("/analyses/{analysis_id}/themes/{index}/deepen", status_code=202)
async def deepen_theme(analysis_id: str, index: int) -> dict:
    """« Approfondir ce thème » : réécrit ce thème en version très détaillée, le reste de la synthèse ne change pas."""
    analysis = _get(analysis_id)
    try:
        deepen_service.deepen(analysis, index)
    except deepen_service.DeepenError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return analysis.public()


@router.post("/analyses/{analysis_id}/themes/{index}/undo")
async def undo_deepen(analysis_id: str, index: int) -> dict:
    """Revient à la version du thème d'avant l'approfondissement."""
    analysis = _get(analysis_id)
    try:
        deepen_service.undo(analysis, index)
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return analysis.public()


@router.delete("/analyses/{analysis_id}/deepening")
async def dismiss_deepening(analysis_id: str) -> dict:
    analysis = _get(analysis_id)
    deepen_service.dismiss(analysis)
    return analysis.public()


@router.post("/analyses/{analysis_id}/slides", status_code=202)
async def prepare_slides(analysis_id: str) -> dict:
    """Présentation PowerPoint : le modèle condense chaque thème en puces et notes de l'orateur (une fois par synthèse)."""
    analysis = _get(analysis_id)
    try:
        slides_service.prepare(analysis)
    except slides_service.SlidesError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return analysis.public()


class FolderIn(BaseModel):
    name: str = Field(min_length=1, max_length=svc.MAX_FOLDER_NAME * 2)


class FolderMove(BaseModel):
    folder_id: str | None = Field(default=None, max_length=64)


@router.get("/folders")
async def list_folders() -> list[dict]:
    return svc.list_folders()


@router.post("/folders", status_code=201)
async def create_folder(payload: FolderIn) -> dict:
    try:
        return svc.create_folder(payload.name)
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.put("/folders/{folder_id}")
async def rename_folder(folder_id: str, payload: FolderIn) -> dict:
    if folder_id not in svc.FOLDERS:
        raise HTTPException(status_code=404, detail="Ce dossier n'existe plus.")
    try:
        return svc.rename_folder(folder_id, payload.name)
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/folders/{folder_id}", status_code=204)
async def delete_folder(folder_id: str) -> Response:
    """Supprime le dossier, jamais ses analyses : elles reviennent « sans dossier »."""
    svc.delete_folder(folder_id)
    return Response(status_code=204)


class QuestionCreate(BaseModel):
    question: str = Field(min_length=1, max_length=2000)


def _folder(folder_id: str) -> str:
    if folder_id not in svc.FOLDERS:
        raise HTTPException(status_code=404, detail="Ce dossier n'existe plus.")
    return folder_id


@router.get("/folders/{folder_id}/overview")
async def folder_overview(folder_id: str) -> dict:
    """Vue d'ensemble : chiffres du dossier, thèmes de chaque analyse, synthèse croisée enregistrée."""
    return folder_service.overview(_folder(folder_id))


class FolderSynthesisStart(BaseModel):
    # Modèle choisi pour la synthèse croisée ; vide = celui de l'analyse la plus récente du dossier
    model_id: str = Field(default="", max_length=200)


@router.post("/folders/{folder_id}/synthesis", status_code=202)
async def start_folder_synthesis(folder_id: str, payload: FolderSynthesisStart | None = None) -> dict:
    """Lance (ou refait) la synthèse croisée des analyses terminées du dossier."""
    try:
        return folder_service.start_synthesis(_folder(folder_id), payload.model_id if payload else "")
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.get("/folders/{folder_id}/synthesis/export")
async def export_folder_synthesis(folder_id: str, format: Literal["md", "docx", "pdf", "html"] = "md") -> Response:
    synthesis = svc.FOLDER_SYNTHESES.get(_folder(folder_id))
    if not synthesis or not synthesis.get("themes"):
        raise HTTPException(status_code=400, detail="La synthèse du dossier n'a pas encore été faite.")
    name = svc.FOLDERS[folder_id]["name"]
    title = f"Synthèse du dossier {name}"
    markdown = folder_service.to_markdown(name, synthesis)
    if format == "md":
        content, media = markdown.encode("utf-8"), "text/markdown; charset=utf-8"
    elif format == "docx":
        content = markdown_to_docx(title, markdown)
        media = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    elif format == "html":
        content, media = markdown_to_html(title, markdown), "text/html; charset=utf-8"
    else:
        content, media = markdown_to_pdf(title, markdown), "application/pdf"
    slug = re.sub(r"[^A-Za-z0-9]+", "_", title).strip("_")[:60] or "synthese_dossier"
    return Response(content=content, media_type=media,
                    headers={"Content-Disposition": f'attachment; filename="{slug}.{format}"'})


@router.get("/folders/{folder_id}/questions")
async def list_folder_questions(folder_id: str) -> dict:
    """Questions posées à tout le dossier, et ce qu'elles interrogent (analyses terminées, documents, synthèses)."""
    folder_id = _folder(folder_id)
    return {"questions": qa_service.folder_questions(folder_id), **qa_service.folder_info(folder_id)}


@router.post("/folders/{folder_id}/questions", status_code=202)
async def ask_folder_question(folder_id: str, payload: QuestionCreate) -> dict:
    """Question à toutes les analyses terminées du dossier : leurs documents d'origine et leurs synthèses."""
    try:
        return qa_service.ask_folder(_folder(folder_id), payload.question)
    except qa_service.QuestionBusy as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/folders/{folder_id}/questions", status_code=204)
async def clear_folder_questions(folder_id: str) -> Response:
    qa_service.clear_folder(_folder(folder_id))
    return Response(status_code=204)


@router.get("/folders/{folder_id}/source")
async def get_folder_source(folder_id: str, document: str = "", location: str = "", text: str = "") -> dict:
    """Passage d'origine d'une source citée dans une réponse sur le dossier."""
    _, docs = qa_service.folder_corpus(_folder(folder_id), all_syntheses=True)
    return _source_in(docs, document, location, text)


@router.put("/analyses/{analysis_id}/folder")
async def move_analysis(analysis_id: str, payload: FolderMove) -> dict:
    analysis = _get(analysis_id)
    try:
        svc.move_analysis(analysis, payload.folder_id)
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return analysis.summary()


@router.post("/analyses/{analysis_id}/archive")
async def archive_analysis(analysis_id: str) -> dict:
    """Allège l'analyse : documents d'origine supprimés, synthèse et exports gardés. Ne se défait pas."""
    analysis = _get(analysis_id)
    try:
        freed = svc.archive_analysis(analysis)
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    return {**analysis.summary(), "freed_bytes": freed}


@router.get("/storage")
async def storage() -> dict:
    """Place occupée par DocAnalyser sur le disque."""
    return {"total_bytes": svc.storage_bytes()}


@router.post("/storage/compact")
async def compact_storage() -> dict:
    """À appeler après un nettoyage : la base rend au disque la place des fiches supprimées."""
    return {"total_bytes": svc.compact_storage()}


@router.delete("/analyses/{analysis_id}", status_code=204)
async def delete_analysis(analysis_id: str) -> Response:
    """Supprime une analyse de l'historique, avec ses documents s'ils ne servent pas ailleurs."""
    svc.delete_analysis(_get(analysis_id))
    return Response(status_code=204)


@router.get("/analyses/{analysis_id}/questions")
async def list_questions(analysis_id: str) -> list[dict]:
    """Questions posées sur les documents de l'analyse ; une réponse en cours s'y écrit au fil de l'eau."""
    return _get(analysis_id).questions


@router.post("/analyses/{analysis_id}/questions", status_code=202)
async def ask_question(analysis_id: str, payload: QuestionCreate) -> dict:
    analysis = _get(analysis_id)
    try:
        return qa_service.ask(analysis, payload.question)
    except qa_service.QuestionBusy as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/analyses/{analysis_id}/questions", status_code=204)
async def clear_questions(analysis_id: str) -> Response:
    qa_service.clear(_get(analysis_id))
    return Response(status_code=204)


@router.get("/analyses/{analysis_id}/source")
async def get_source(analysis_id: str, document: str = "", location: str = "", text: str = "") -> dict:
    """Passage d'origine d'une source citée, pour la vérifier sans quitter la synthèse.

    Sans document (verbatim dont la source n'est pas précisée), on cherche dans tous les documents de l'analyse.
    """
    analysis = _get(analysis_id)
    if analysis.archived:
        raise HTTPException(status_code=410, detail="Analyse archivée : ses documents d'origine ont été supprimés.")
    return _source_in(analysis.documents, document, location, text)


def _source_in(documents: list, document: str, location: str, text: str) -> dict:
    """Sans document (verbatim dont la source n'est pas précisée), on cherche dans tous les documents."""
    text = text[:2000]
    if not documents:
        raise HTTPException(status_code=404, detail="Aucun document à consulter.")
    if not document:
        candidates = [(d, passage(d, "", text)) for d in documents]
        doc, found = max(candidates, key=lambda c: (bool(c[1]["lines"]), c[1]["score"]))
        return {"document": doc.name, "location": "", **found}
    doc = next((d for d in documents if d.name == document), None)
    if not doc:
        raise HTTPException(status_code=404, detail="Ce document ne fait pas partie de l'analyse.")
    return {"document": doc.name, "location": location, **passage(doc, location, text)}


def _no_diagram(md_text: str) -> str:
    return re.sub(r"```mermaid\n.*?```\n?", "", md_text, flags=re.S)  # schéma : utile en .md seulement


@router.get("/analyses/{analysis_id}/export")
async def export_analysis(analysis_id: str, format: Literal["md", "docx", "pdf", "html", "pptx"] = "md", annex: bool = True) -> Response:
    """annex=false : sans l'annexe détaillée des gros documents (synthèse courte seule).

    pptx : présentation tirée de la synthèse (pas du texte exporté) ; puces condensées par le modèle si
    POST /slides a été fait pour cette version de la synthèse, sinon reprises telles quelles.
    """
    analysis = _get(analysis_id)
    if analysis.status != "done":
        raise HTTPException(status_code=400, detail="La synthèse n'est pas encore prête.")
    title = analysis.title or "Synthese"
    slug = re.sub(r"[^A-Za-z0-9]+", "_", title).strip("_")[:60] or "synthese"
    markdown = analysis.markdown if annex else without_annex(analysis.markdown)
    if format == "md":
        content, media = markdown.encode("utf-8"), "text/markdown; charset=utf-8"
    elif format == "docx":
        content = markdown_to_docx(title, _no_diagram(markdown))  # gras, italiques et citations rendus dans Word
        media = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    elif format == "pptx":
        content = pptx_export.build(analysis)
        media = "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    elif format == "html":
        content, media = markdown_to_html(title, markdown), "text/html; charset=utf-8"
    else:
        content, media = markdown_to_pdf(title, _no_diagram(markdown)), "application/pdf"
    return Response(
        content=content,
        media_type=media,
        headers={"Content-Disposition": f'attachment; filename="{slug}.{format}"'},
    )


# ---------------------------------------------------------------------------
# Analyse personnalisée et modèles d'analyse
# ---------------------------------------------------------------------------

class CustomPrepare(BaseModel):
    request: str = Field(min_length=1, max_length=2000)
    model_id: str
    language: Literal["fr", "en"] = "fr"
    document_ids: list[str] = Field(default_factory=list)


@router.post("/custom/prepare")
async def prepare_custom(payload: CustomPrepare) -> dict:
    """Le besoin décrit en une phrase devient une consigne précise, un nom et un plan de sortie, à relire."""
    try:
        return await custom_service.prepare(payload.request, payload.model_id, payload.language, payload.document_ids)
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


class TemplateIn(CustomSpec):
    level: Literal["synth", "detail", "deep"] = "detail"
    description: str = Field(default="", max_length=300)
    category: str = Field(default="", max_length=60)
    author: str = Field(default="", max_length=80)


MAX_TEMPLATE_FILE = 2 * 1024 * 1024


def _template_file(name: str, content: bytes) -> Response:
    return Response(content=content, media_type="application/json",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@router.get("/templates")
async def list_templates() -> list[dict]:
    return custom_service.list_templates()


@router.get("/templates/export")
async def export_templates() -> Response:
    """Tous les modèles d'analyse dans un seul fichier, à réimporter ailleurs."""
    return _template_file(*custom_service.export_all())


@router.post("/templates/import")
async def import_templates(file: UploadFile = File(...)) -> dict:
    """Fichier .docanalyse.json : un modèle, ou plusieurs (export complet). La version la plus récente l'emporte."""
    content = await file.read(MAX_TEMPLATE_FILE + 1)
    if len(content) > MAX_TEMPLATE_FILE:
        raise HTTPException(status_code=413, detail="Ce fichier est trop gros pour un modèle d'analyse.")
    try:
        result = custom_service.import_templates(content)
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {**result, "templates": custom_service.list_templates()}


@router.get("/templates/{template_id}/export")
async def export_template(template_id: str) -> Response:
    exported = custom_service.export_one(template_id)
    if exported is None:
        raise HTTPException(status_code=404, detail="Ce modèle d'analyse n'existe plus.")
    return _template_file(*exported)


@router.post("/templates", status_code=201)
async def create_template(payload: TemplateIn) -> dict:
    try:
        return custom_service.save_template(payload.model_dump())
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.put("/templates/{template_id}")
async def update_template(template_id: str, payload: TemplateIn) -> dict:
    try:
        return custom_service.save_template(payload.model_dump(), template_id)
    except svc.AnalysisError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@router.delete("/templates/{template_id}", status_code=204)
async def delete_template(template_id: str) -> Response:
    custom_service.delete_template(template_id)
    return Response(status_code=204)
