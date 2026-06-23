import base64
import json
import logging
from pathlib import Path
from typing import Dict, List
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

try:
    from . import ai_client as ai
    from . import config
    from . import emotion as emotion_helper
except ImportError:
    import ai_client as ai
    import config
    import emotion as emotion_helper

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("main")

BASE_DIR = Path(__file__).resolve().parent
FRONTEND_DIR = BASE_DIR.parent / "frontend"

app = FastAPI(title="Sakura AI Waifu Backend")

# CORS middleware for local frontend development
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.CORS_ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# In-memory history lookup limit
MAX_HISTORY_LEN = 10

async def send_json(websocket: WebSocket, payload: dict):
    await websocket.send_text(json.dumps(payload))

async def send_status(websocket: WebSocket, status: str):
    await send_json(websocket, {
        "type": "status",
        "content": status
    })

async def send_error(websocket: WebSocket, message: str):
    await send_json(websocket, {
        "type": "error",
        "content": message
    })

def trim_history(history: List[Dict[str, str]]):
    if len(history) > MAX_HISTORY_LEN:
        del history[:-MAX_HISTORY_LEN]

@app.websocket("/api/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    logger.info("Client connected via WebSocket")
    
    # Each WebSocket session gets its own local history
    history: List[Dict[str, str]] = []
    
    try:
        while True:
            # Receive data from client
            # The client may send JSON text messages or raw binary audio
            message = await websocket.receive()
            message_type = message.get("type")
            if message_type == "websocket.disconnect":
                break
            
            user_text = ""
            
            # Handle text frame (e.g., chat messages or text queries)
            if message.get("text") is not None:
                try:
                    data = json.loads(message["text"])
                except json.JSONDecodeError:
                    logger.warning("Invalid JSON message received")
                    await send_error(websocket, "I received a broken message. Please try again.")
                    continue

                if not isinstance(data, dict):
                    await send_error(websocket, "I need messages to be JSON objects.")
                    continue

                msg_type = data.get("type")
                
                if msg_type == "text":
                    content = data.get("content", "")
                    if not isinstance(content, str):
                        await send_error(websocket, "Text messages must contain a string content field.")
                        continue

                    user_text = content.strip()
                    if len(user_text) > config.MAX_TEXT_CHARS:
                        await send_error(websocket, "That message is too long. Please send a shorter message.")
                        continue

                    logger.info("Received text message (%d chars)", len(user_text))
                elif msg_type == "ping":
                    await send_json(websocket, {"type": "pong"})
                    continue
                else:
                    logger.warning(f"Unknown message type received: {msg_type}")
                    await send_error(websocket, "That message type is not supported.")
                    continue
            
            # Handle binary frame (e.g., recorded voice audio bytes)
            elif message.get("bytes") is not None:
                audio_bytes = message["bytes"]
                if not audio_bytes:
                    await send_error(websocket, "I did not receive any audio. Please try recording again.")
                    continue
                if len(audio_bytes) > config.MAX_AUDIO_BYTES:
                    await send_error(websocket, "That audio clip is too large. Please record a shorter message.")
                    continue

                logger.info("Received audio bytes (%d bytes). Transcribing...", len(audio_bytes))
                
                # Notify frontend we are transcribing
                await send_status(websocket, "transcribing")
                
                user_text = await run_in_threadpool(ai.transcribe_audio, audio_bytes)
                if not user_text:
                    await send_error(websocket, "I could not understand that audio. Please try again.")
                    continue
                
                # Send the transcription back to the client
                await send_json(websocket, {
                    "type": "transcript",
                    "content": user_text
                })
            else:
                logger.warning(f"Unsupported WebSocket frame received: {message}")
                continue
                
            if not user_text:
                continue
                
            # Process prompt with LLM
            await send_status(websocket, "thinking")
            
            # Append user text to history
            history.append({"role": "user", "content": user_text})
            trim_history(history)
                
            # Call Groq LLM
            llm_raw_response = await run_in_threadpool(ai.get_llm_response, history)
            
            # Parse LLM response and emotion
            emotion, response_text = emotion_helper.extract_emotion_and_text(llm_raw_response)
            logger.info("Sakura response emotion=%s chars=%d", emotion, len(response_text))
            
            # Append Sakura response to history
            history.append({"role": "assistant", "content": response_text})
            trim_history(history)
                
            # Generate speech audio
            await send_status(websocket, "speaking")
            
            audio_data = await run_in_threadpool(ai.generate_tts, response_text)
            
            # Base64 encode the audio data for easy single-packet JSON transmission
            audio_base64 = ""
            if audio_data:
                audio_base64 = base64.b64encode(audio_data).decode("utf-8")
                
            # Send the complete package back to the frontend
            await send_json(websocket, {
                "type": "response",
                "text": response_text,
                "emotion": emotion,
                "audio": audio_base64
            })
            
    except WebSocketDisconnect:
        logger.info("Client disconnected")
    except Exception as e:
        logger.error(f"Error in websocket loop: {e}")
        try:
            await send_error(websocket, "Something went wrong on the server. Please reconnect and try again.")
        except Exception:
            pass
    finally:
        try:
            await websocket.close()
        except Exception:
            pass

# Mount static files at the root (/) to serve the frontend folder.
# IMPORTANT: This must be mounted AFTER other route definitions so it doesn't mask them.
app.mount("/", StaticFiles(directory=str(FRONTEND_DIR), html=True), name="frontend")

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("main:app", host="127.0.0.1", port=8000, reload=True)
