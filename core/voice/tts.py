"""Speech out: Fish Audio (the JARVIS, Ultron and Roamie voices), ElevenLabs, and the free Edge voices, with a disk
cache so a phrase said twice is synthesised once (repeat acknowledgements cost nothing).

Copied from the donor's server/api/world_voice.py (personas and voice ids, fish_key, fish_speak with its model
chain, eleven_speak) and routes.py (_world_voice_speak for Edge). The assistant is always Assimilis; JARVIS, Ultron
and Roamie are only voices.
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import ssl
import urllib.error
import urllib.request
from pathlib import Path

from core import paths

FISH_API = "https://api.fish.audio"
JARVIS_VOICE_ID = "e13fa398a7f445a685316a3de6089ce7"
ULTRON_VOICE_ID = "06cfdb3653a4496983d6ad77f98cc184"
ROAMIE_VOICE_ID = "2680da81de8348a68e1f4dbaa79272f1"
FISH_MODELS = ("drama-3", "s2.1-pro", "s2.1-pro-free")
FISH_DEFAULT_MODEL = "s2.1-pro-free"
PERSONAS = {
    "jarvis": {"name": "JARVIS", "voice": "en-GB-RyanNeural", "rate": -6, "pitch": -3, "fish_voice": JARVIS_VOICE_ID},
    "ultron": {"name": "Ultron", "voice": "en-US-ChristopherNeural", "rate": -4, "pitch": -8, "fish_voice": ULTRON_VOICE_ID},
    "roamie": {"name": "Roamie", "voice": "en-US-AndrewMultilingualNeural", "rate": 0, "pitch": 0, "fish_voice": ROAMIE_VOICE_ID},
}
ELEVEN_API = "https://api.elevenlabs.io/v1/text-to-speech/"
ELEVEN_DEFAULT_VOICE = os.getenv("ELEVENLABS_VOICE_ID", "JBFqnCBsd6RMkjVDRZzb")
ELEVEN_MODEL = os.getenv("ELEVENLABS_MODEL", "eleven_flash_v2_5")
_ID = re.compile(r"^[A-Za-z0-9]{8,64}$")
_EDGE_VOICE = re.compile(r"^[a-z]{2,3}-[A-Z]{2}(-[A-Za-z]+)?-[A-Za-z]+Neural$")
CACHE_MAX = 400
SECRET = re.compile(r"(sk-[A-Za-z0-9_-]{12,}|hes_[A-Za-z0-9_-]{12,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16})")


class VoiceError(RuntimeError):
    pass


def _dir() -> Path:
    return paths.sub("voice")


def _key(name: str, env: str) -> str:
    """A cloud voice key: data/voice/.<name>-key (set from Settings) first, then the environment."""
    try:
        k = (_dir() / f".{name}-key").read_text("utf-8").strip()
        if k:
            return k
    except OSError:
        pass
    return os.getenv(env, "").strip()


def set_key(name: str, value: str | None) -> None:
    if name not in ("fish", "elevenlabs"):
        raise ValueError("unknown key")
    p = _dir() / f".{name}-key"
    if not value:
        p.unlink(missing_ok=True)
        return
    fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    with os.fdopen(fd, "w") as f:
        f.write(value.strip())


def fish_key() -> str:
    return _key("fish", "FISH_API_KEY")


def eleven_key() -> str:
    return _key("elevenlabs", "ELEVENLABS_API_KEY")


def edge_available() -> bool:
    import importlib.util
    return importlib.util.find_spec("edge_tts") is not None


def _fish_model_chain(preferred: str) -> list[str]:
    mdl = (preferred or FISH_DEFAULT_MODEL).strip() or FISH_DEFAULT_MODEL
    return list(FISH_MODELS[FISH_MODELS.index(mdl):]) if mdl in FISH_MODELS else [mdl, *FISH_MODELS]


def fish_speak(text: str, voice_id: str = JARVIS_VOICE_ID, model: str = FISH_DEFAULT_MODEL) -> bytes:
    key = fish_key()
    if not key:
        raise VoiceError("Fish Audio API key is not configured")
    if not _ID.match(voice_id or ""):
        raise VoiceError("Invalid Fish Audio voice id")
    payload = json.dumps({"text": text, "reference_id": voice_id, "format": "mp3", "mp3_bitrate": 128,
                          "latency": "balanced", "temperature": 0.7, "top_p": 0.7, "chunk_length": 100, "normalize": True,
                          "condition_on_previous_chunks": True,
                          "prosody": {"speed": 1, "volume": 0, "normalize_loudness": False}}).encode("utf-8")
    chain = _fish_model_chain(model)
    for idx, mdl in enumerate(chain):
        req = urllib.request.Request(f"{FISH_API}/v1/tts", data=payload, method="POST", headers={
            "Authorization": f"Bearer {key}", "Content-Type": "application/json", "Accept": "audio/mpeg", "model": mdl})
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                data = resp.read(8 * 1024 * 1024)
            if not data:
                raise VoiceError("Fish Audio returned no audio")
            return data
        except urllib.error.HTTPError as exc:
            if exc.code in (400, 402) and idx + 1 < len(chain):
                continue  # this model is not on the plan: try the next one
            raise VoiceError(f"Fish Audio refused the request (HTTP {exc.code})") from None
        except (urllib.error.URLError, TimeoutError, OSError) as exc:
            raise VoiceError(f"Could not reach Fish Audio: {exc}") from None
    raise VoiceError("Fish Audio refused every model")


def eleven_speak(text: str, voice_id: str = "", model: str = "") -> bytes:
    key = eleven_key()
    if not key:
        raise VoiceError("Add an ElevenLabs API key first")
    vid = voice_id if _ID.match(voice_id or "") else ELEVEN_DEFAULT_VOICE
    req = urllib.request.Request(ELEVEN_API + vid + "?output_format=mp3_44100_128", method="POST",
                                 data=json.dumps({"text": SECRET.sub("[redacted]", text), "model_id": model or ELEVEN_MODEL}).encode(),
                                 headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"})
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            return resp.read()
    except urllib.error.HTTPError as e:
        raise VoiceError(f"ElevenLabs refused the request ({e.code})") from None
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise VoiceError(f"Could not reach ElevenLabs: {e}") from None


def edge_speak(text: str, voice: str, rate: int = 0, pitch: int = 0) -> bytes:
    if not edge_available():
        raise VoiceError("The free Edge voices need the edge-tts package (the launchers install it)")
    import edge_tts
    from edge_tts import communicate as _edge
    if not isinstance(_edge._SSL_CTX, ssl.SSLContext):
        # Hermes swaps ssl.SSLContext for truststore's after edge-tts built its context at import; asyncio then refuses
        # the old one, so build it again from the current class.
        import certifi
        _edge._SSL_CTX = ssl.create_default_context(cafile=certifi.where())
    if not _EDGE_VOICE.match(voice or ""):
        voice = PERSONAS["jarvis"]["voice"]
    proxy = os.getenv("HTTPS_PROXY") or os.getenv("https_proxy") or None  # aiohttp ignores the proxy env by itself
    talk = edge_tts.Communicate(text, voice, rate=f"{int(rate):+d}%", pitch=f"{int(pitch):+d}Hz", proxy=proxy,
                                connect_timeout=10, receive_timeout=30)

    async def collect() -> bytes:
        out = bytearray()
        async for chunk in talk.stream():
            if chunk.get("type") == "audio" and chunk.get("data"):
                out.extend(chunk["data"])
        return bytes(out)

    # Its stream_sync() hands chunks over through a helper thread and can wait forever inside a server's worker
    # thread, so run the async stream here on a fresh loop with a hard limit.
    try:
        audio = asyncio.run(asyncio.wait_for(collect(), 45))
    except Exception as e:  # edge-tts raises aiohttp and its own errors; all mean "no Edge audio this time"
        raise VoiceError(f"Edge voice failed: {type(e).__name__}: {e}"[:300]) from None
    if not audio:
        raise VoiceError("Edge returned no audio")
    return bytes(audio)


def speak(text: str, *, engine: str = "auto", persona: str = "jarvis", voice: str = "", fish_voice: str = "",
          fish_model: str = "", rate: int | None = None, pitch: int | None = None) -> dict:
    """{audio: mp3 bytes, engine, voice}. auto = Fish when its key is set, else Edge; a cloud failure falls to Edge."""
    text = SECRET.sub("[redacted]", str(text or "").strip())[:4000]
    if not text:
        raise VoiceError("nothing to say")
    p = PERSONAS.get(persona, PERSONAS["jarvis"])
    voice, fish_voice = voice or p["voice"], fish_voice or p["fish_voice"]
    rate, pitch = p["rate"] if rate is None else int(rate), p["pitch"] if pitch is None else int(pitch)
    order = {"fish": ["fish", "edge"], "elevenlabs": ["elevenlabs", "edge"], "edge": ["edge"]}.get(
        engine, (["fish"] if fish_key() else []) + ["edge"])
    errors = []
    for eng in order:
        vid = fish_voice if eng == "fish" else voice
        cache = _dir() / "cache" / (hashlib.sha256(json.dumps([eng, vid, fish_model, rate, pitch, text]).encode()).hexdigest()[:32] + ".mp3")
        if cache.is_file():
            return {"audio": cache.read_bytes(), "engine": eng, "voice": vid, "cached": True}
        try:
            audio = (fish_speak(text, vid, fish_model or FISH_DEFAULT_MODEL) if eng == "fish"
                     else eleven_speak(text) if eng == "elevenlabs" else edge_speak(text, vid, rate, pitch))
        except VoiceError as e:
            errors.append(f"{eng}: {e}")
            continue
        cache.parent.mkdir(exist_ok=True)
        cache.write_bytes(audio)
        _trim(cache.parent)
        return {"audio": audio, "engine": eng, "voice": vid, "cached": False}
    raise VoiceError("; ".join(errors) or "no voice engine")


def _trim(d: Path) -> None:
    files = sorted(d.glob("*.mp3"), key=lambda f: f.stat().st_mtime)
    for f in files[:-CACHE_MAX]:
        f.unlink(missing_ok=True)


def state() -> dict:
    return {"fish": {"configured": bool(fish_key()), "models": list(FISH_MODELS), "model": FISH_DEFAULT_MODEL},
            "elevenlabs": {"configured": bool(eleven_key())}, "edge": edge_available(),
            "personas": {k: {"name": v["name"], "voice": v["voice"], "fish_voice": v["fish_voice"]} for k, v in PERSONAS.items()}}
