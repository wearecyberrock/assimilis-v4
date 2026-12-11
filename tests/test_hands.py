"""PC Hands with a real headless Chromium: start, goto, read, type, click, screenshot, and the HTTP routes the
Live Browser card uses. Skipped when no Chrome/Edge/Chromium is installed."""
import socket
from urllib.parse import quote

import pytest
from starlette.testclient import TestClient

from core.hands import cdp
from core.hands.browser import Browser

PAGE = ("data:text/html," + quote("<title>Hands test</title><input id=q autofocus><button id=b onclick=\"document.title='clicked '+q.value\">Go</button>"
                                  "<a href='https://example.com/a'>Alpha link</a><p>Hello hands</p>"))


def free_port():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    return port


pytestmark = pytest.mark.skipif(not cdp.find_browser(), reason="no Chrome/Edge/Chromium on this machine")


@pytest.fixture
def browser():
    b = Browser(port=free_port())
    yield b
    b.stop()


def test_hands_drive_a_real_browser(browser):
    assert browser.shot() is None and not browser.running()  # nothing started yet: the card shows "not running"
    assert browser.act("goto", url=PAGE)["title"] == "Hands test"
    assert "Hello hands" in browser.act("text")["text"]
    assert browser.act("links", filter="alpha")["links"] == [{"title": "Alpha link", "href": "https://example.com/a"}]
    browser.act("click", selector="#q")
    browser.act("type", text="leaves")
    assert browser.act("click", selector="#b")["ok"]
    assert browser.info()["title"] == "clicked leaves"
    img = browser.shot()
    assert img[:3] == b"\xff\xd8\xff" and len(img) > 1000  # a JPEG
    with pytest.raises(ValueError):
        browser.act("format_disk")


def test_the_live_browser_card_routes(monkeypatch):
    port = free_port()
    monkeypatch.setattr(cdp, "DEFAULT_PORT", port)
    import server.routers.pc as pc
    from server.app import create_app
    from server.state import State
    with TestClient(create_app(State())) as c:
        try:
            monkeypatch.setattr("core.hands.browser.cdp.DEFAULT_PORT", port)
            assert c.get("/api/pc/browser/shot").status_code == 404
            r = c.post("/api/pc/browser/action", json={"session": "default", "action": "goto", "url": PAGE})
            assert r.status_code == 200 and r.json()["title"] == "Hands test"
            r = c.get("/api/pc/browser/shot")
            assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
            assert c.post("/api/pc/browser/action", json={"action": "nope"}).status_code == 400
        finally:
            c.post("/api/pc/browser/stop")
    assert pc.enabled()
