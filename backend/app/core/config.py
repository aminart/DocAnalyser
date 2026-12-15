from __future__ import annotations

import sys
from pathlib import Path
from typing import Optional

from pydantic_settings import BaseSettings, SettingsConfigDict

from app.core import connexions

# Depuis DocAnalyser.exe (PyInstaller) : ressources dans l'exe, .env facultatif à côté de l'exe, données
# (documents importés, historique) dans %APPDATA%\DocAnalyser, car le dossier de l'exe peut être en lecture seule.
# Depuis DocAnalyser.app (Mac) : l'exécutable est à l'intérieur de l'app (signée, à ne pas modifier), donc le .env
# facultatif et les données sont dans ~/Library/Application Support/DocAnalyser.
EMPAQUETE = bool(getattr(sys, "frozen", False))
BACKEND_DIR = Path(__file__).resolve().parent.parent.parent
if EMPAQUETE and sys.platform == "darwin":
    APP_DIR = connexions.dossier_config()
else:
    APP_DIR = Path(sys.executable).resolve().parent if EMPAQUETE else BACKEND_DIR
ENV_PATH = APP_DIR / ".env"


class Settings(BaseSettings):
    """Configuration lue dans backend/.env (modèle : backend/.env.example)."""

    model_config = SettingsConfigDict(
        env_file=(str(ENV_PATH),) if EMPAQUETE else (str(ENV_PATH), "backend/.env", ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # 1. Fournisseur principal compatible OpenAI
    CUSTOM_LLM_PROVIDER_NAME: str = "Custom Endpoint"
    CUSTOM_LLM_API_KEY: str = ""
    CUSTOM_LLM_API_BASE: str = ""
    CUSTOM_LLM_CA_BUNDLE: Optional[str] = None
    CUSTOM_LLM_AVAILABLE_MODELS: str = ""
    CUSTOM_LLM_CONTEXT_TOKENS: int = 128000
    CUSTOM_LLM_MAX_OUTPUT_TOKENS: int = 0  # 0 : valeur par défaut du serveur

    # 2. Fournisseur complémentaire compatible OpenAI
    CUSTOM_LLM_2_PROVIDER_NAME: str = "Fournisseur complémentaire"
    CUSTOM_LLM_2_API_KEY: str = ""
    CUSTOM_LLM_2_API_BASE: str = ""
    CUSTOM_LLM_2_CA_BUNDLE: Optional[str] = None
    CUSTOM_LLM_2_AVAILABLE_MODELS: str = ""
    CUSTOM_LLM_2_CONTEXT_TOKENS: int = 128000
    CUSTOM_LLM_2_MAX_OUTPUT_TOKENS: int = 0  # 0 : valeur par défaut du serveur

    # 3. Clés de test : Google Gemini et Anthropic Claude
    GEMINI_API_KEY: str = ""
    GEMINI_CA_BUNDLE: Optional[str] = None
    GEMINI_TEST_MODELS: str = ""
    GEMINI_CONTEXT_TOKENS: int = 1_000_000
    ANTHROPIC_API_KEY: str = ""
    ANTHROPIC_CA_BUNDLE: Optional[str] = None
    ANTHROPIC_TEST_MODELS: str = ""
    ANTHROPIC_CONTEXT_TOKENS: int = 200_000

    # Paramètres généraux
    # Documents importés et historique des analyses (hors de /tmp, que macOS vide au redémarrage)
    STORAGE_DIR: Path = connexions.dossier_config() / "donnees" if EMPAQUETE else BACKEND_DIR / "data"
    MAX_CONCURRENT_LLM_REQUESTS: int = 4
    # Attente maximale d'une réponse du modèle (secondes), modèles en ligne puis modèles sur ce poste (Ollama…).
    # Un modèle local traite un gros lot bien plus lentement qu'un service en ligne.
    LLM_TIMEOUT_SECONDS: int = 600
    LOCAL_LLM_TIMEOUT_SECONDS: int = 1800
    # Réponses reçues au fil de l'eau : délai maximal sans aucun nouveau morceau pour un modèle local (le premier
    # morceau arrive après la lecture du lot). Un modèle qui écrit encore n'est jamais coupé.
    LOCAL_STREAM_TIMEOUT_SECONDS: int = 600
    # Longueur maximale d'une réponse d'un modèle local (tokens), si la connexion n'en fixe pas : sans plafond,
    # Ollama laisse un modèle qui tourne en boucle écrire indéfiniment. Une réponse plus longue est demandée en
    # plusieurs parties. 0 = pas de plafond.
    LOCAL_MAX_OUTPUT_TOKENS: int = 16_000
    # Modèles qui « réfléchissent » avant de répondre (Qwen, DeepSeek R1…) : réflexion désactivée quand c'est
    # possible, car elle ajoute des milliers de mots par lot sans améliorer une extraction fidèle.
    DISABLE_THINKING: bool = True
    # Modèles sur ce poste : la carte graphique traite les requêtes une par une ; envoyées en parallèle, elles
    # attendent leur tour en consommant leur délai. Lots plus petits aussi : réponses plus rapides, et la fenêtre
    # réellement ouverte par Ollama est souvent bien plus petite que la fenêtre théorique du modèle.
    LOCAL_CONCURRENT_LLM_REQUESTS: int = 1
    LOCAL_MAX_REQUEST_TOKENS: int = 32_000  # 0 = pas de plafond propre aux modèles locaux
    # Taille maximale d'une requête (tokens), en dessous de la fenêtre du modèle : utile quand l'offre limite
    # le volume par minute (ex. clé Gemini gratuite). 0 = pas de limite autre que la fenêtre du modèle.
    MAX_REQUEST_TOKENS: int = 0
    # Taille maximale d'une requête (tokens) pour un modèle d'une passerelle compatible OpenAI (Mistral Small ou
    # Medium, GPT…), hors modèles sur ce poste. Ces modèles annoncent 128 000 tokens, mais leur fidélité baisse
    # nettement sur un très long texte lu d'un bloc : ils mélangent ou inventent des détails. Au-delà, le document
    # est analysé par lots, chaque thème rédigé depuis ses passages d'origine. 0 = jusqu'à la fenêtre du modèle.
    GATEWAY_MAX_REQUEST_TOKENS: int = 48_000
    # Taille maximale d'un fichier importé (Mo) : au-delà, l'import est refusé avec un message clair.
    MAX_UPLOAD_MB: int = 50
    # Questions sur les documents : taille maximale des extraits envoyés au modèle pour une question (tokens).
    # Un corpus plus petit est envoyé en entier ; au-delà, les passages sont choisis par recherche par mots-clés.
    QA_CONTEXT_TOKENS: int = 24_000

    @staticmethod
    def _is_key_set(raw_key: str) -> bool:
        placeholders = {"", "votre_cle_api_gemini", "local-dev-key"}
        return bool(raw_key and raw_key.strip() not in placeholders)


settings = Settings()
settings.STORAGE_DIR.mkdir(parents=True, exist_ok=True)
