"""Speech in, on the server: the fallback when the browser has no speech recognition (Firefox, some phones).
Uses faster-whisper when it is installed (`./start.sh --voice` installs Hermes's `voice` extra); otherwise the Core
uses the browser's own recognition, which needs no key. The model loads once, on first use."""
from __future__ import annotations

import importlib.util
import os
import tempfile
import threading

MODEL = os.environ.get("ASSIMILIS_WHISPER_MODEL", "base")
_model = None
_lock = threading.Lock()


def available() -> bool:
    return importlib.util.find_spec("faster_whisper") is not None


def transcribe(audio: bytes, suffix: str = ".webm") -> str:
    global _model
    if not available():
        raise RuntimeError("server speech recognition is not installed (start with --voice)")
    with _lock:
        if _model is None:
            from faster_whisper import WhisperModel
            _model = WhisperModel(MODEL, device="auto", compute_type="int8")
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as f:
        f.write(audio)
        name = f.name
    try:
        segments, _ = _model.transcribe(name, vad_filter=True)
        return " ".join(s.text.strip() for s in segments).strip()
    finally:
        os.unlink(name)
