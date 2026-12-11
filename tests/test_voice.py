"""Voice: speech out through Fish, Edge and the cache, the endpoints the Core's speech engine calls, and keys that are
saved but never sent back. No network: the engines are replaced with stand-ins."""
import base64
import os
import stat

import pytest
from starlette.testclient import TestClient

from core.voice import stt, tts
from server.app import create_app
from server.state import State


@pytest.fixture
def calls(monkeypatch):
    seen = []

    def edge(text, voice, rate=0, pitch=0):
        seen.append(("edge", voice, rate, pitch, text))
        return b"EDGE" + text.encode()

    def fish(text, voice_id, model):
        seen.append(("fish", voice_id, model, text))
        if "fail" in text:
            raise tts.VoiceError("Fish Audio refused the request (HTTP 402)")
        return b"FISH" + text.encode()

    monkeypatch.setattr(tts, "edge_speak", edge)
    monkeypatch.setattr(tts, "fish_speak", fish)
    return seen


@pytest.fixture
def client():
    with TestClient(create_app(State())) as c:
        yield c


def test_edge_persona_voices_and_cache(calls):
    r = tts.speak("Good evening.", persona="ultron")
    assert r["engine"] == "edge" and r["voice"] == "en-US-ChristopherNeural" and not r["cached"]
    assert calls[-1][2:4] == (-4, -8)
    again = tts.speak("Good evening.", persona="ultron")
    assert again["cached"] and again["audio"] == r["audio"] and len(calls) == 1


def test_fish_first_when_keyed_then_edge_on_failure(calls):
    tts.set_key("fish", "fk-test")
    r = tts.speak("Hello there", persona="jarvis")
    assert r["engine"] == "fish" and r["voice"] == tts.JARVIS_VOICE_ID
    r = tts.speak("this will fail", persona="roamie")
    assert r["engine"] == "edge" and r["voice"] == "en-US-AndrewMultilingualNeural"
    assert [c[0] for c in calls] == ["fish", "fish", "edge"]


def test_secrets_are_never_spoken(calls):
    tts.speak("my key is sk-abcdefghijklmnopqrstu ok")
    assert "sk-" not in calls[-1][-1] and "[redacted]" in calls[-1][-1]


def test_no_engine_is_an_error(monkeypatch):
    def none(*a, **k):
        raise tts.VoiceError("Edge returned no audio")
    monkeypatch.setattr(tts, "edge_speak", none)
    with pytest.raises(tts.VoiceError):
        tts.speak("hi")
    with pytest.raises(tts.VoiceError):
        tts.speak("   ")


def test_world_voice_endpoint(client, calls):
    r = client.post("/api/world/voice", json={"op": "speak", "text": "Systems online.", "persona": "roamie", "engine": "auto",
                                              "prefer_fish": True, "rate": "3", "pitch": 1})
    assert r.status_code == 200
    d = r.json()
    assert d["mime"] == "audio/mpeg" and base64.b64decode(d["audio_b64"]) == b"EDGESystems online."
    assert calls[-1][2:4] == (3, 1)
    st = client.post("/api/world/voice", json={"op": "state"}).json()["state"]
    assert set(st["personas"]) == {"jarvis", "ultron", "roamie"} and st["fish"]["configured"] is False
    assert client.post("/api/world/voice", json={"op": "dance"}).status_code == 400


def test_tts_bytes_and_503(client, calls, monkeypatch):
    r = client.post("/api/tts", json={"text": "hello"})
    assert r.status_code == 200 and r.content == b"EDGEhello" and r.headers["x-voice-engine"] == "edge"

    def none(*a, **k):
        raise tts.VoiceError("no")
    monkeypatch.setattr(tts, "edge_speak", none)
    assert client.post("/api/world/voice", json={"op": "speak", "text": "new words"}).status_code == 503


def test_keys_saved_private_and_never_returned(client, data_dir):
    r = client.post("/api/voice/keys", json={"fish": "fish-secret-123"})
    assert r.status_code == 200 and "fish-secret-123" not in r.text and r.json()["state"]["fish"]["configured"]
    f = data_dir / "voice" / ".fish-key"
    assert f.read_text() == "fish-secret-123" and stat.S_IMODE(os.stat(f).st_mode) == 0o600
    client.post("/api/voice/keys", json={"fish": ""})
    assert not f.exists()


def test_transcribe_without_whisper(client, monkeypatch):
    monkeypatch.setattr(stt, "available", lambda: False)
    assert client.get("/api/transcribe/capability").json() == {"available": False}
    assert client.post("/api/transcribe", content=b"").status_code == 400
