import sys
import unittest
from pathlib import Path
from unittest.mock import patch

BACKEND_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND_DIR))

import emotion
import main
from fastapi.testclient import TestClient


class EmotionParsingTests(unittest.TestCase):
    def test_extracts_valid_json_response(self):
        mood, text = emotion.extract_emotion_and_text(
            '{"emotion": "happy", "response": "Yay, that sounds fun!"}'
        )

        self.assertEqual(mood, "happy")
        self.assertEqual(text, "Yay, that sounds fun!")

    def test_unknown_emotion_falls_back_to_neutral(self):
        mood, text = emotion.extract_emotion_and_text(
            '{"emotion": "confused", "response": "I am not sure yet."}'
        )

        self.assertEqual(mood, "neutral")
        self.assertEqual(text, "I am not sure yet.")

    def test_plain_text_uses_keyword_fallback(self):
        mood, text = emotion.extract_emotion_and_text("Wow, really?")

        self.assertEqual(mood, "surprised")
        self.assertEqual(text, "Wow, really?")


class WebSocketTests(unittest.TestCase):
    def test_invalid_json_returns_error_without_disconnect(self):
        with TestClient(main.app) as client:
            with client.websocket_connect("/api/ws") as websocket:
                websocket.send_text("{")

                response = websocket.receive_json()

        self.assertEqual(response["type"], "error")
        self.assertIn("broken message", response["content"])

    def test_empty_audio_returns_error(self):
        with TestClient(main.app) as client:
            with client.websocket_connect("/api/ws") as websocket:
                websocket.send_bytes(b"")

                response = websocket.receive_json()

        self.assertEqual(response["type"], "error")
        self.assertIn("audio", response["content"].lower())

    def test_non_string_text_content_returns_error(self):
        with TestClient(main.app) as client:
            with client.websocket_connect("/api/ws") as websocket:
                websocket.send_json({"type": "text", "content": {"bad": "shape"}})

                response = websocket.receive_json()

        self.assertEqual(response["type"], "error")
        self.assertIn("string", response["content"].lower())

    def test_oversized_text_returns_error(self):
        with patch.object(main.config, "MAX_TEXT_CHARS", 3):
            with TestClient(main.app) as client:
                with client.websocket_connect("/api/ws") as websocket:
                    websocket.send_json({"type": "text", "content": "hello"})

                    response = websocket.receive_json()

        self.assertEqual(response["type"], "error")
        self.assertIn("too long", response["content"].lower())

    def test_oversized_audio_returns_error(self):
        with patch.object(main.config, "MAX_AUDIO_BYTES", 3):
            with TestClient(main.app) as client:
                with client.websocket_connect("/api/ws") as websocket:
                    websocket.send_bytes(b"abcd")

                    response = websocket.receive_json()

        self.assertEqual(response["type"], "error")
        self.assertIn("too large", response["content"].lower())

    def test_text_message_returns_statuses_and_response(self):
        with patch.object(
            main.ai,
            "get_llm_response",
            return_value='{"emotion": "happy", "response": "Hello there!"}',
        ), patch.object(main.ai, "generate_tts", return_value=b""):
            with TestClient(main.app) as client:
                with client.websocket_connect("/api/ws") as websocket:
                    websocket.send_json({"type": "text", "content": "hello"})

                    thinking = websocket.receive_json()
                    speaking = websocket.receive_json()
                    response = websocket.receive_json()

        self.assertEqual(thinking, {"type": "status", "content": "thinking"})
        self.assertEqual(speaking, {"type": "status", "content": "speaking"})
        self.assertEqual(response["type"], "response")
        self.assertEqual(response["emotion"], "happy")
        self.assertEqual(response["text"], "Hello there!")
        self.assertEqual(response["audio"], "")


if __name__ == "__main__":
    unittest.main()
