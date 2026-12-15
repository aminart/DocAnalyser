"""Persistance SQLite des documents et des analyses (historique conservé entre deux redémarrages).

Les dictionnaires en mémoire d'analysis_service restent la source de travail ; ce module les recharge
au démarrage et y écrit à chaque étape clé (import, lancement, fin, annulation, suppression).
"""
from __future__ import annotations

import json
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import TYPE_CHECKING

from app.core.config import settings
from app.services.parser_service import AnchoredTextBlock

if TYPE_CHECKING:
    from app.services.analysis_service import Analysis, StoredDocument

DB_PATH = settings.STORAGE_DIR / "analyses.db"
ORPHAN_DOC_TTL = timedelta(hours=24)  # document importé mais jamais analysé

_lock = threading.Lock()
_conn: sqlite3.Connection | None = None


def _db() -> sqlite3.Connection:
    global _conn
    if _conn is None:
        _conn = sqlite3.connect(DB_PATH, check_same_thread=False)
        _conn.executescript("""
            CREATE TABLE IF NOT EXISTS documents (
                id TEXT PRIMARY KEY, created_at TEXT NOT NULL, data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS analyses (
                id TEXT PRIMARY KEY, created_at TEXT NOT NULL, data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS folders (
                id TEXT PRIMARY KEY, created_at TEXT NOT NULL, name TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS folder_questions (
                folder_id TEXT PRIMARY KEY, data TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS folder_syntheses (
                folder_id TEXT PRIMARY KEY, data TEXT NOT NULL
            );
        """)
    return _conn


def _write(sql: str, params: tuple) -> None:
    with _lock:
        db = _db()
        db.execute(sql, params)
        db.commit()


# -- Documents ----------------------------------------------------------------

def save_document(doc: "StoredDocument") -> None:
    data = {
        "id": doc.id, "name": doc.name, "ext": doc.ext, "size_bytes": doc.size_bytes, "units": doc.units,
        "pages": doc.pages, "warnings": doc.warnings,
        "blocks": [[b.file_name, b.location, b.content] for b in doc.blocks],
        "images": doc.images,
    }
    _write("INSERT OR REPLACE INTO documents VALUES (?, ?, ?)",
           (doc.id, datetime.now(timezone.utc).isoformat(), json.dumps(data, ensure_ascii=False)))


def delete_document(doc_id: str) -> None:
    _write("DELETE FROM documents WHERE id = ?", (doc_id,))
    for f in Path(settings.STORAGE_DIR).glob(f"v2_{doc_id}_*"):
        f.unlink(missing_ok=True)


# -- Analyses -----------------------------------------------------------------

_ANALYSIS_FIELDS = ("id", "mode", "level", "model_id", "language", "cite", "status", "progress", "step", "preview",
                    "title", "result", "markdown", "error", "active_model_id", "batched", "questions",
                    "markdown_edited", "vision_model_id", "error_settings", "deepening", "full_length", "review", "slides", "custom",
                    "folder_id", "archived")


def save_analysis(a: "Analysis") -> None:
    data = {f: getattr(a, f) for f in _ANALYSIS_FIELDS}
    if a.archived:  # documents supprimés : seuls leurs noms et tailles restent
        data["document_ids"] = []
        data["archived_docs"] = [{"name": d.name, "ext": d.ext, "size_bytes": d.size_bytes, "units": d.units,
                                  "pages": d.pages} for d in a.documents]
    else:
        data["document_ids"] = [d.id for d in a.documents]
    data["step_notes"] = {str(k): v for k, v in a.step_notes.items()}
    _write("INSERT OR REPLACE INTO analyses VALUES (?, ?, ?)",
           (a.id, a.created_at.isoformat(), json.dumps(data, ensure_ascii=False)))


def delete_analysis(analysis_id: str) -> None:
    _write("DELETE FROM analyses WHERE id = ?", (analysis_id,))


# -- Place occupée ---------------------------------------------------------------

def document_bytes(doc_id: str) -> int:
    """Fichier d'origine sur le disque et texte extrait enregistré dans la base."""
    with _lock:
        row = _db().execute("SELECT length(data) FROM documents WHERE id = ?", (doc_id,)).fetchone()
    size = row[0] if row else 0
    for f in Path(settings.STORAGE_DIR).glob(f"v2_{doc_id}_*"):
        try:
            size += f.stat().st_size
        except OSError:
            pass
    return size


def analysis_bytes(analysis_id: str) -> int:
    with _lock:
        row = _db().execute("SELECT length(data) FROM analyses WHERE id = ?", (analysis_id,)).fetchone()
    return row[0] if row else 0


def vacuum() -> None:
    """Rend au disque la place des lignes supprimées (la base SQLite ne rétrécit pas d'elle-même)."""
    with _lock:
        try:
            _db().execute("VACUUM")
        except sqlite3.Error:
            pass


# -- Dossiers de l'historique ---------------------------------------------------

def save_folder(folder: dict) -> None:
    _write("INSERT OR REPLACE INTO folders VALUES (?, ?, ?)", (folder["id"], folder["created_at"], folder["name"]))


def delete_folder(folder_id: str) -> None:
    _write("DELETE FROM folders WHERE id = ?", (folder_id,))
    _write("DELETE FROM folder_questions WHERE folder_id = ?", (folder_id,))
    _write("DELETE FROM folder_syntheses WHERE folder_id = ?", (folder_id,))


def save_folder_synthesis(folder_id: str, synthesis: dict) -> None:
    _write("INSERT OR REPLACE INTO folder_syntheses VALUES (?, ?)", (folder_id, json.dumps(synthesis, ensure_ascii=False)))


def load_folder_syntheses() -> dict[str, dict]:
    with _lock:
        rows = _db().execute("SELECT folder_id, data FROM folder_syntheses").fetchall()
    return {folder_id: json.loads(raw) for folder_id, raw in rows}


def save_folder_questions(folder_id: str, questions: list[dict]) -> None:
    _write("INSERT OR REPLACE INTO folder_questions VALUES (?, ?)", (folder_id, json.dumps(questions, ensure_ascii=False)))


def load_folder_questions() -> dict[str, list[dict]]:
    with _lock:
        rows = _db().execute("SELECT folder_id, data FROM folder_questions").fetchall()
    return {folder_id: json.loads(raw) for folder_id, raw in rows}


def load_folders() -> dict[str, dict]:
    with _lock:
        rows = _db().execute("SELECT id, created_at, name FROM folders").fetchall()
    return {i: {"id": i, "name": name, "created_at": created} for i, created, name in rows}


# -- Chargement au démarrage ---------------------------------------------------

def load_all() -> tuple[dict[str, "StoredDocument"], dict[str, "Analysis"]]:
    from app.services.analysis_service import Analysis, StoredDocument

    with _lock:
        doc_rows = _db().execute("SELECT id, created_at, data FROM documents").fetchall()
        an_rows = _db().execute("SELECT id, created_at, data FROM analyses").fetchall()

    documents: dict[str, StoredDocument] = {}
    created: dict[str, datetime] = {}
    for doc_id, created_at, raw in doc_rows:
        d = json.loads(raw)
        documents[doc_id] = StoredDocument(
            d["id"], d["name"], d["ext"], d["size_bytes"], d["units"], d["pages"],
            [AnchoredTextBlock(*b) for b in d["blocks"]], d.get("warnings", []), d.get("images", []),
        )
        created[doc_id] = datetime.fromisoformat(created_at)

    analyses: dict[str, Analysis] = {}
    for an_id, created_at, raw in an_rows:
        d = json.loads(raw)
        docs = [documents[i] for i in d.pop("document_ids") if i in documents]
        docs += [StoredDocument("", x["name"], x["ext"], x["size_bytes"], x["units"], x["pages"], [])
                 for x in d.pop("archived_docs", [])]
        notes = {int(k): v for k, v in d.pop("step_notes", {}).items()}
        a = Analysis(documents=docs, created_at=datetime.fromisoformat(created_at), step_notes=notes, **d)
        if a.status == "running":  # le backend s'est arrêté pendant l'analyse
            a.status = "failed"
            a.error = "L'analyse a été interrompue par un redémarrage du serveur. Relancez-la."
            save_analysis(a)
        if a.deepening.get("status") == "running":  # approfondissement en cours au moment de l'arrêt
            a.deepening.update(status="failed", error="Approfondissement interrompu par un redémarrage du serveur. Relancez-le.")
        if a.slides.get("status") == "running":  # présentation en préparation au moment de l'arrêt
            a.slides.update(status="failed", error="Préparation interrompue par un redémarrage du serveur. Relancez l'export.")
        for q in a.questions:
            if q.get("status") == "running":  # réponse en cours au moment de l'arrêt
                q["status"], q["error"] = "failed", "Réponse interrompue par un redémarrage du serveur. Posez à nouveau la question."
        analyses[an_id] = a

    # Documents importés mais jamais analysés depuis plus de 24 h : supprimés.
    used = {d.id for a in analyses.values() for d in a.documents}
    now = datetime.now(timezone.utc)
    for doc_id in list(documents):
        if doc_id not in used and now - created[doc_id] > ORPHAN_DOC_TTL:
            delete_document(doc_id)
            documents.pop(doc_id)

    # Images qu'aucun document ne cite plus (documents supprimés) : retirées du disque.
    from app.services import image_reader

    image_reader.purge({i["file"] for d in documents.values() for i in d.images})
    return documents, analyses
