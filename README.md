# Sakura AI

Sakura AI is a local full-stack web app for chatting with an animated VRM anime avatar. The backend uses FastAPI and WebSockets to coordinate text messages, microphone audio transcription, LLM responses, emotion extraction, and text-to-speech. The frontend is a static Three.js application that renders the VRM model, displays chat history, records microphone input, and animates avatar expressions.

## Key Features

- Realtime browser-to-backend communication over WebSockets.
- Text chat and microphone recording support.
- Groq Whisper integration for speech-to-text.
- Groq chat completion integration for short JSON responses with emotion metadata.
- Fish Audio text-to-speech support, with browser speech synthesis fallback.
- Three.js and `@pixiv/three-vrm` avatar rendering.
- Emotion states for `happy`, `sad`, `angry`, `surprised`, and `neutral`.
- Per-connection in-memory conversation history.
- Local development CORS controls and basic WebSocket input size limits.

## Tech Stack

- Backend: Python, FastAPI, Uvicorn, Groq SDK, Requests, python-dotenv
- Frontend: HTML, CSS, JavaScript ES modules, Three.js, `@pixiv/three-vrm`
- Testing: Python `unittest` with FastAPI `TestClient`

## Project Structure

```text
.
├── backend/
│   ├── ai_client.py          # Groq and Fish Audio API integrations
│   ├── config.py             # Environment loading and runtime settings
│   ├── emotion.py            # LLM JSON parsing and emotion fallback logic
│   ├── main.py               # FastAPI app, WebSocket endpoint, static frontend mount
│   ├── .env.example          # Example environment configuration
│   └── tests/
│       └── test_backend.py   # Backend unit and WebSocket tests
├── frontend/
│   ├── index.html            # Browser UI shell
│   ├── app.js                # Three.js, VRM, WebSocket, chat, and audio logic
│   ├── style.css             # App styling and responsive layout
│   └── assets/
│       └── avatar.vrm        # VRM avatar model
├── .gitignore
├── requirements.txt
└── README.md
```

## Prerequisites

- Python 3.10 or newer.
- A modern browser with WebSocket, Web Audio, and microphone support.
- Internet access for frontend CDN modules and remote AI services.
- Groq API key for LLM and optional Whisper transcription.
- Fish Audio API key if you want remote TTS instead of browser speech synthesis.

## Setup

From the project root:

```powershell
python -m venv backend\venv
backend\venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
Copy-Item backend\.env.example backend\.env
```

Edit `backend\.env` and add your API keys:

```env
GROQ_WHISPER_API_KEY=your_groq_key
GROQ_LLM_API_KEY=your_groq_key
FISH_AUDIO_API_KEY=your_fish_audio_key
CORS_ALLOWED_ORIGINS=http://127.0.0.1:8000,http://localhost:8000
MAX_TEXT_CHARS=4000
MAX_AUDIO_BYTES=10485760
```

The same Groq key can usually be used for both Whisper and LLM calls. Fish Audio is optional; when it is not configured, the frontend falls back to the browser's built-in speech synthesis.

## Run The App

Start the backend from the project root:

```powershell
backend\venv\Scripts\python.exe -m uvicorn backend.main:app --host 127.0.0.1 --port 8000 --reload
```

Open:

```text
http://127.0.0.1:8000
```

The FastAPI app serves the static frontend from `frontend/`, so no separate frontend build step is required.

## Run Tests

```powershell
backend\venv\Scripts\python.exe -m unittest discover -s backend\tests
```

Optional syntax checks:

```powershell
backend\venv\Scripts\python.exe -m py_compile backend\main.py backend\config.py backend\ai_client.py backend\emotion.py backend\tests\test_backend.py
node --check frontend\app.js
```

## WebSocket API

Client messages:

```json
{ "type": "text", "content": "Hello Sakura" }
```

```json
{ "type": "ping" }
```

The client may also send binary audio frames captured from the microphone.

Server messages:

```json
{ "type": "status", "content": "thinking" }
```

```json
{ "type": "transcript", "content": "transcribed user speech" }
```

```json
{
  "type": "response",
  "text": "Hi there!",
  "emotion": "happy",
  "audio": "base64-encoded-mp3"
}
```

```json
{ "type": "error", "content": "Human-readable error message" }
```

## Configuration Notes

- Keep real secrets in `backend/.env`; this file is ignored by Git.
- Use `backend/.env.example` as the template for new environments.
- Set `CORS_ALLOWED_ORIGINS` to the exact browser origins that should be allowed in deployment.
- Increase or reduce `MAX_TEXT_CHARS` and `MAX_AUDIO_BYTES` based on expected usage and hosting limits.

## Current Status

The app is a local development prototype. It has working backend tests and basic input validation, but it does not yet include persistent chat storage, authentication, production deployment configuration, or a bundled frontend dependency pipeline.
