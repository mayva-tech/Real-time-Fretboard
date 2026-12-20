from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app
from tests.conftest import ORIGIN, tone, wav_bytes


def test_health_is_public(stack):
    c, *_ = stack
    r = TestClient(c.app, base_url="http://127.0.0.1:8765").get("/api/v1/health")
    assert r.status_code == 200 and r.json()["api"] == "v1"


def test_token_required(stack):
    c, *_ = stack
    anon = TestClient(c.app, base_url="http://127.0.0.1:8765")
    assert anon.get("/api/v1/models").status_code == 401
    assert anon.get("/api/v1/models", headers={"Authorization": "Bearer wrong"}).status_code == 401
    assert c.get("/api/v1/models").status_code == 200


def test_foreign_host_rejected_dns_rebinding(stack):
    c, *_ = stack
    evil = TestClient(c.app, base_url="http://evil.example:8765")
    assert evil.get("/api/v1/health").status_code == 403


def test_foreign_origin_rejected(stack):
    c, *_ = stack
    assert c.get("/api/v1/models", headers={"Origin": "https://evil.example"}).status_code == 403
    assert c.get("/api/v1/models", headers={"Origin": ORIGIN}).status_code == 200


def test_pairing_only_for_allowed_origin(stack, settings):
    c, *_ = stack
    anon = TestClient(c.app, base_url="http://127.0.0.1:8765")
    assert anon.get("/api/v1/session").status_code == 403  # no Origin (curl, other programs)
    assert anon.get("/api/v1/session", headers={"Origin": "https://evil.example"}).status_code == 403
    r = anon.get("/api/v1/session", headers={"Origin": ORIGIN})
    assert r.status_code == 200 and r.json()["token"] == "test-token"
    settings.pairing = False
    assert anon.get("/api/v1/session", headers={"Origin": ORIGIN}).status_code == 403


def test_cors_preflight_allowed_origin(stack):
    c, *_ = stack
    r = c.options("/api/v1/jobs", headers={"Origin": ORIGIN, "Access-Control-Request-Method": "POST",
                                            "Access-Control-Request-Headers": "authorization"})
    assert r.status_code == 200 and r.headers["access-control-allow-origin"] == ORIGIN


def test_upload_size_limit(stack, settings):
    c, *_ = stack
    settings.max_upload_mb = 1
    big = b"RIFF" + b"\0" * (3 * 1024 * 1024)
    r = c.post("/api/v1/jobs", files={"file": ("big.wav", big, "audio/wav")})
    assert r.status_code == 413


def test_non_audio_upload_rejected(stack):
    c, jm, *_ = stack
    r = c.post("/api/v1/jobs", files={"file": ("song.mp3", b"#!/bin/sh\nrm -rf /\n" * 10, "audio/mpeg")})
    assert r.status_code == 415
    assert list(jm.root.iterdir()) == []  # nothing left behind


def test_path_traversal_ids_rejected(stack):
    c, jm, *_ = stack
    assert c.get("/api/v1/jobs/..%2F..%2Fetc").status_code == 404
    assert c.get("/api/v1/jobs/not-a-uuid").status_code == 404
    r = c.post("/api/v1/jobs", files={"file": ("../../evil.wav", wav_bytes(tone(), 44100), "audio/wav")})
    assert r.status_code == 201
    job = r.json()
    assert job["filename"] == "evil.wav"
    jm.process(job["id"])
    assert c.get(f"/api/v1/jobs/{job['id']}/stems/..%2F..%2Fjob.json").status_code == 404
    assert c.get(f"/api/v1/jobs/{job['id']}/stems/job").status_code == 404


def test_pairing_refused_from_non_loopback_client(stack):
    c, *_ = stack
    lan = TestClient(c.app, base_url="http://127.0.0.1:8765", client=("192.168.1.5", 54321))
    r = lan.get("/api/v1/session", headers={"Origin": ORIGIN})
    assert r.status_code == 403 and "this computer" in r.json()["detail"]


def test_public_bind_forces_pairing_off():
    s = Settings(host="0.0.0.0", pairing=True)
    assert s.pairing is False
    s2 = Settings(host="127.0.0.1", pairing=True)
    assert s2.pairing is True


def test_default_bind_is_localhost():
    assert Settings().host == "127.0.0.1"


def test_app_factory_uses_settings(settings):
    app = create_app(settings)
    assert app.state.settings is settings
    app.state.jobs.shutdown()
