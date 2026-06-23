import os
from pathlib import Path
from dotenv import load_dotenv

# Load .env file
ENV_PATH = Path(__file__).resolve().parent / ".env"
load_dotenv(dotenv_path=ENV_PATH)


def _split_csv(value: str | None) -> list[str]:
    if not value:
        return []
    return [item.strip() for item in value.split(",") if item.strip()]


def _get_positive_int(name: str, default: int) -> int:
    raw_value = os.getenv(name)
    if not raw_value:
        return default

    try:
        value = int(raw_value)
    except ValueError:
        return default

    return value if value > 0 else default


GROQ_WHISPER_API_KEY = os.getenv("GROQ_WHISPER_API_KEY")
GROQ_LLM_API_KEY = os.getenv("GROQ_LLM_API_KEY")
FISH_AUDIO_API_KEY = os.getenv("FISH_AUDIO_API_KEY")

# Local browser origins that are allowed to connect during development.
# Override with comma-separated origins in backend/.env for deployment.
CORS_ALLOWED_ORIGINS = _split_csv(os.getenv("CORS_ALLOWED_ORIGINS")) or [
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://127.0.0.1:5500",
    "http://localhost:5500",
]

# Basic WebSocket abuse protection.
MAX_TEXT_CHARS = _get_positive_int("MAX_TEXT_CHARS", 4000)
MAX_AUDIO_BYTES = _get_positive_int("MAX_AUDIO_BYTES", 10 * 1024 * 1024)

# Groq Configuration
GROQ_WHISPER_MODEL = "whisper-large-v3-turbo"
GROQ_LLM_MODEL = "llama-3.3-70b-versatile"  # Balanced, high-quality reasoning and speed

# Fish Audio Configuration
# Fish Audio offers multiple voices. We can use the default or a specified custom character voice.
# Here we'll configure a default TTS voice ID.
FISH_AUDIO_VOICE_ID = "7f40461839554bf0b1f2382f768565b9"  # Default anime/cute female voice or similar.
# Users can customize their voice by overriding this in their settings or request query.
