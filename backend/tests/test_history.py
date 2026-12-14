"""Historique : enregistrement, rechargement après redémarrage, suppression."""
from datetime import datetime, timezone

from app.services import analysis_service as svc
from app.services import store


def _restart() -> None:
    """Simule un redémarrage du serveur : mémoire vidée, puis rechargement depuis la base."""
    svc.DOCUMENTS.clear()
    svc.ANALYSES.clear()
    svc.FOLDERS.clear()
    svc.load_history()


def test_historique_survit_au_redemarrage_et_suppression_propre(fixtures_dir):
    d1 = svc.store_document((fixtures_dir / "compte_rendu_6_sujets.txt").read_bytes(), "cr.txt")
    d2 = svc.store_document((fixtures_dir / "entretiens_parcours.txt").read_bytes(), "parcours.txt")
    now = datetime.now(timezone.utc)
    done = svc.Analysis(id="h-done", mode="global", level="detail", model_id="X:m", language="fr", cite=True,
                        documents=[d1, d2], created_at=now, status="done", title="Terminée", markdown="# ok")
    running = svc.Analysis(id="h-run", mode="flow", level="synth", model_id="X:m", language="fr", cite=True,
                           documents=[d2], created_at=now, status="running")
    for a in (done, running):
        svc.ANALYSES[a.id] = a
        store.save_analysis(a)

    _restart()
    assert svc.ANALYSES["h-done"].status == "done" and svc.ANALYSES["h-done"].markdown == "# ok"
    assert svc.ANALYSES["h-run"].status == "failed"  # interrompue par le redémarrage
    assert [d.name for d in svc.ANALYSES["h-done"].documents] == ["cr.txt", "parcours.txt"]

    svc.delete_analysis(svc.ANALYSES["h-done"])
    assert d1.id not in svc.DOCUMENTS  # ne servait plus
    assert d2.id in svc.DOCUMENTS  # sert encore à « h-run »

    _restart()
    assert "h-done" not in svc.ANALYSES and d1.id not in svc.DOCUMENTS


def test_document_recu_d_une_autre_app_se_relit(fixtures_dir):
    """Snappy Transcript envoie un fichier puis ouvre #/importer/<id> : l'interface relit le document par son id."""
    from fastapi.testclient import TestClient
    from app.main import app

    client = TestClient(app, base_url="http://127.0.0.1")
    envoi = client.post("/api/v2/documents", files={"file": ("Réunion.txt", "[00:00:01] Alice : bonjour\n".encode(), "text/plain")})
    assert envoi.status_code == 200
    doc = client.get(f"/api/v2/documents/{envoi.json()['id']}")
    assert doc.status_code == 200 and doc.json()["name"] == "Réunion.txt"
    assert client.get("/api/v2/documents/inconnu").status_code == 404


def test_dossiers_ranger_renommer_supprimer_sans_perdre_les_analyses(fixtures_dir):
    from fastapi.testclient import TestClient
    from app.main import app

    client = TestClient(app, base_url="http://127.0.0.1")
    doc = svc.store_document((fixtures_dir / "compte_rendu_6_sujets.txt").read_bytes(), "cr.txt")
    a = svc.Analysis(id="h-dossier", mode="global", level="detail", model_id="X:m", language="fr", cite=True,
                     documents=[doc], created_at=datetime.now(timezone.utc), status="done", title="Ancienne")
    svc.ANALYSES[a.id] = a
    store.save_analysis(a)
    assert client.get("/api/v2/analyses").json()[0]["folder_id"] is None  # analyse existante : sans dossier

    projet = client.post("/api/v2/folders", json={"name": "  Projet   RH "}).json()
    assert projet["name"] == "Projet RH" and projet["count"] == 0
    assert client.post("/api/v2/folders", json={"name": "projet rh"}).status_code == 400  # doublon
    assert client.put(f"/api/v2/analyses/{a.id}/folder", json={"folder_id": "inconnu"}).status_code == 400
    moved = client.put(f"/api/v2/analyses/{a.id}/folder", json={"folder_id": projet["id"]})
    assert moved.status_code == 200 and moved.json()["folder_id"] == projet["id"]
    renamed = client.put(f"/api/v2/folders/{projet['id']}", json={"name": "Projet Paie"}).json()
    assert renamed["name"] == "Projet Paie" and renamed["count"] == 1

    _restart()
    assert svc.ANALYSES[a.id].folder_id == projet["id"]
    assert [f["name"] for f in client.get("/api/v2/folders").json()] == ["Projet Paie"]

    assert client.delete(f"/api/v2/folders/{projet['id']}").status_code == 204
    assert svc.ANALYSES[a.id].folder_id == ""  # l'analyse est gardée, sans dossier
    _restart()
    assert a.id in svc.ANALYSES and svc.ANALYSES[a.id].folder_id == "" and client.get("/api/v2/folders").json() == []
