"""Voice: the endpoints the Core's speech engine (ui/core/assimilis-jarvis.js, copied from V3) calls.

POST /api/world/voice   {op: "speak", text, engine?, persona?, voice?, fish_voice?, fish_model?, rate?, pitch?}
                        -> {audio_b64, mime, engine, voice}     ({op: "state"} -> engines and personas)
POST /api/tts           {text, persona?, engine?, voice?} -> audio/mpeg bytes
GET  /api/transcribe/capability                  {available}
POST /api/transcribe    raw audio body           -> {text}
POST /api/voice/keys    {fish?, elevenlabs?}     saved under data/voice (0600); "" removes; never sent back
"""
from __future__ import annotations

import asyncio
import base64

from starlette.requests import Request
from starlette.responses import JSONResponse, Response
from starlette.routing import Route

from core.voice import stt, tts

MAX_AUDIO = 25 * 1024 * 1024


def _speak_args(b: dict) -> dict:
    out = {k: b[k] for k in ("engine", "persona", "voice", "fish_voice", "fish_model") if b.get(k)}
    for k in ("rate", "pitch"):
        if b.get(k) is not None:
            try:
                out[k] = int(float(b[k]))
            except (TypeError, ValueError):
                pass
    if b.get("engine") == "auto" and b.get("prefer_fish") is False:
        out["engine"] = "edge"
    return out


def routes(state) -> list[Route]:
    async def world_voice(req: Request):
        b = await req.json()
        op = b.get("op", "speak")
        if op in ("state", "voices", "fish_config"):
            return JSONResponse({"state": await asyncio.to_thread(tts.state)})
        if op not in ("speak", "speak_pcm"):
            return JSONResponse({"error": f"unknown op {op}"}, 400)
        try:
            r = await asyncio.to_thread(tts.speak, b.get("text", ""), **_speak_args(b))
        except tts.VoiceError as e:
            return JSONResponse({"error": str(e)}, 503)  # the engine then speaks with the browser's own voice
        return JSONResponse({"audio_b64": base64.b64encode(r["audio"]).decode(), "mime": "audio/mpeg",
                             "engine": r["engine"], "voice": r["voice"], "cached": r["cached"]})

    async def tts_bytes(req: Request):
        b = await req.json()
        try:
            r = await asyncio.to_thread(tts.speak, b.get("text", ""), **_speak_args(b))
        except tts.VoiceError as e:
            return JSONResponse({"error": str(e)}, 503)
        return Response(r["audio"], media_type="audio/mpeg", headers={"x-voice-engine": r["engine"]})

    async def capability(_req: Request):
        return JSONResponse({"available": stt.available()})

    async def transcribe(req: Request):
        audio = await req.body()
        if not audio or len(audio) > MAX_AUDIO:
            return JSONResponse({"error": "send audio under 25 MB"}, 400)
        try:
            text = await asyncio.to_thread(stt.transcribe, audio)
        except RuntimeError as e:
            return JSONResponse({"error": str(e)}, 501)
        return JSONResponse({"text": text})

    async def keys(req: Request):
        b = await req.json()
        for name in ("fish", "elevenlabs"):
            if name in b:
                tts.set_key(name, str(b[name] or ""))
        return JSONResponse({"state": tts.state()})

    return [Route("/api/world/voice", world_voice, methods=["POST"]), Route("/api/tts", tts_bytes, methods=["POST"]),
            Route("/api/transcribe/capability", capability), Route("/api/transcribe", transcribe, methods=["POST"]),
            Route("/api/voice/keys", keys, methods=["POST"])]
