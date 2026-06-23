import json
import re

# Supported emotions for the VRM avatar
SUPPORTED_EMOTIONS = {"neutral", "happy", "sad", "angry", "surprised"}

def extract_emotion_and_text(llm_output: str) -> tuple[str, str]:
    """
    Parses LLM output. If it is formatted as a JSON object, extracts response and emotion.
    Otherwise, applies heuristic rules and returns (emotion, cleaned_text).
    """
    # Clean the LLM output (remove potential Markdown block markings)
    cleaned_output = llm_output.strip()
    
    # Attempt to extract JSON substring enclosed in braces { ... }
    # This is more robust against LLMs prefixing/suffixing conversational text
    match = re.search(r"(\{.*\})", cleaned_output, re.DOTALL)
    if match:
        json_str = match.group(1)
        try:
            data = json.loads(json_str)
            if isinstance(data, dict):
                response = data.get("response", "").strip()
                emotion = data.get("emotion", "neutral").lower().strip()
                if emotion not in SUPPORTED_EMOTIONS:
                    emotion = "neutral"
                if response:
                    return emotion, response
        except Exception:
            # JSON parsing failed, fallback to heuristic extraction below
            pass

    # Keyword analysis fallback
    text = llm_output.strip()
    emotion = "neutral"
    
    text_lower = text.lower()
    if any(word in text_lower for word in ["yay", "happy", "excited", "love", "smile", "great", "glad", "cute", "hehe", "haha"]):
        emotion = "happy"
    elif any(word in text_lower for word in ["sad", "sorry", "cry", "sob", "hurt", "lonely", "unhappy", "depressed"]):
        emotion = "sad"
    elif any(word in text_lower for word in ["angry", "mad", "hate", "annoyed", "furious", "stop it", "jerk"]):
        emotion = "angry"
    elif any(word in text_lower for word in ["what?!", "wow", "oh my", "really", "surprised", "shocked", "gasp"]):
        emotion = "surprised"

    return emotion, text
