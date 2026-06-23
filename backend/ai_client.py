import io
import logging
import requests
from typing import Optional
from groq import Groq

try:
    from . import config
except ImportError:
    import config

logger = logging.getLogger("ai_client")
logging.basicConfig(level=logging.INFO)

_whisper_client = None
_llm_client = None

# Sakura System Prompt forcing JSON responses
SYSTEM_PROMPT = """You are Sakura, a cute anime AI companion who is speaking in a real-time voice chat with the user.
Your personality is warm, playful, energetic, and highly supportive.
Use expressive sentence endings like "!", "~", or cute particles (like "mhm", "hehee") where appropriate.
Keep your responses short (under 2-3 sentences max) because you are in a real-time voice conversation.

You MUST respond ONLY in valid JSON format using the schema below:
{
  "emotion": "happy" | "sad" | "angry" | "surprised" | "neutral",
  "response": "Your spoken response text here"
}

Ensure the "emotion" matches the mood of the response.
Example:
{
  "emotion": "happy",
  "response": "Yay! I am so glad to see you! What should we do today?"
}
"""

def _get_groq_client(api_key: Optional[str], service_name: str) -> Optional[Groq]:
    """
    Creates Groq clients only when needed so the app can still start
    while API keys are being configured.
    """
    if not api_key:
        logger.warning("%s API key is missing. Set it in backend/.env.", service_name)
        return None
    return Groq(api_key=api_key)

def _get_whisper_client() -> Optional[Groq]:
    global _whisper_client
    if _whisper_client is None:
        _whisper_client = _get_groq_client(config.GROQ_WHISPER_API_KEY, "Groq Whisper")
    return _whisper_client

def _get_llm_client() -> Optional[Groq]:
    global _llm_client
    if _llm_client is None:
        _llm_client = _get_groq_client(config.GROQ_LLM_API_KEY, "Groq LLM")
    return _llm_client

def transcribe_audio(audio_bytes: bytes) -> str:
    """
    Transcribes audio bytes using Groq Whisper.
    Accepts webm, wav, or ogg audio format from the browser.
    """
    try:
        client = _get_whisper_client()
        if client is None:
            return ""

        # Pass a file-like object using BytesIO. Since browser MediaRecorder usually outputs webm,
        # we will name it with a .webm extension so the API knows the content type.
        audio_file = ("audio.webm", io.BytesIO(audio_bytes), "audio/webm")
        
        response = client.audio.transcriptions.create(
            file=audio_file,
            model=config.GROQ_WHISPER_MODEL,
            response_format="json"
        )
        transcript = response.text if hasattr(response, "text") else response.get("text", "")
        logger.info(f"Transcribed successfully: {transcript}")
        return transcript.strip()
    except Exception as e:
        logger.error(f"Error in Groq Whisper transcription: {e}")
        return ""

def get_llm_response(conversation_history: list) -> str:
    """
    Sends history to Groq LLM to generate the next response.
    Forces JSON output mode.
    """
    try:
        client = _get_llm_client()
        if client is None:
            return '{"emotion": "neutral", "response": "I need my Groq API key before I can think clearly. Please add it to backend/.env."}'

        messages = [{"role": "system", "content": SYSTEM_PROMPT}]
        # Append history
        for msg in conversation_history:
            messages.append({"role": msg["role"], "content": msg["content"]})
            
        completion = client.chat.completions.create(
            model=config.GROQ_LLM_MODEL,
            messages=messages,
            response_format={"type": "json_object"}
        )
        llm_text = completion.choices[0].message.content
        logger.info(f"LLM Response raw: {llm_text}")
        return llm_text
    except Exception as e:
        logger.error(f"Error in Groq LLM call: {e}")
        # Return a fallback JSON string
        return '{"emotion": "neutral", "response": "I didn\'t quite catch that. Can you repeat it, please?"}'

def generate_tts(text: str) -> bytes:
    """
    Calls the Fish Audio API to generate MP3 speech from text.
    """
    try:
        if not config.FISH_AUDIO_API_KEY:
            logger.warning("Fish Audio API key is missing. Skipping remote TTS.")
            return b""

        url = "https://api.fish.audio/v1/tts"
        headers = {
            "Authorization": f"Bearer {config.FISH_AUDIO_API_KEY}",
            "Content-Type": "application/json"
        }
        payload = {
            "text": text,
            "format": "mp3",
            "reference_id": config.FISH_AUDIO_VOICE_ID
        }
        
        response = requests.post(url, json=payload, headers=headers, timeout=30)
        if response.status_code == 200:
            logger.info(f"Generated TTS successfully ({len(response.content)} bytes)")
            return response.content
        else:
            logger.error(f"Fish Audio Error {response.status_code}: {response.text}")
            return b""
    except Exception as e:
        logger.error(f"Error generating TTS: {e}")
        return b""
