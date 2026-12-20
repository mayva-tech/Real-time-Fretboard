import hashlib
import io
import urllib.request

import pytest

from app.services import model_manager as mmod
from app.services.model_manager import ModelError, ModelManager


class Resp(io.BytesIO):
    def __init__(self, data):
        super().__init__(data)
        self.headers = {"Content-Length": str(len(data))}


def _with_prefix(prefix: str) -> bytes:
    """Find bytes whose SHA-256 starts with `prefix` (short prefixes only)."""
    i = 0
    while True:
        b = f"weights-{i}".encode()
        if hashlib.sha256(b).hexdigest().startswith(prefix):
            return b
        i += 1


@pytest.fixture
def registry(monkeypatch):
    spec = mmod.REGISTRY["htdemucs_6s"]
    fake = mmod.ModelSpec(**{**spec.__dict__, "sha256_prefix": "ab", "sha256": None})
    monkeypatch.setitem(mmod.REGISTRY, "htdemucs_6s", fake)
    return fake


def test_registry_lists_only_guitar_capable_models():
    assert all(s.has_guitar_stem and "guitar" in s.stems for s in mmod.REGISTRY.values())
    assert mmod.REGISTRY["htdemucs_6s"].url.startswith("https://dl.fbaipublicfiles.com/")
    # the weights are NOT MIT: the Demucs author says their licence is likely CC BY-NC
    assert "non-commercial" in mmod.REGISTRY["htdemucs_6s"].license


def test_quality_modes_are_real_apply_model_parameters():
    pytest.importorskip("demucs")
    import inspect

    from demucs.apply import apply_model

    params = inspect.signature(apply_model).parameters
    for q in mmod.QUALITY.values():
        assert {"shifts", "overlap"} <= set(params) and q["shifts"] >= 0 and 0 <= q["overlap"] < 1


def test_download_verifies_checksum(tmp_path, registry):
    good = _with_prefix("ab")
    mm = ModelManager(tmp_path, opener=lambda url: Resp(good))
    st = mm.download_sync("htdemucs_6s")
    assert st.status == "done" and mm.installed("htdemucs_6s")
    mm.verify("htdemucs_6s")
    s = mm.status()[0]
    assert s["installed"] and s["sha256"] == hashlib.sha256(good).hexdigest() and s["size_bytes"] == len(good)


def test_bad_checksum_leaves_nothing(tmp_path, registry):
    bad = _with_prefix("cd")
    mm = ModelManager(tmp_path, opener=lambda url: Resp(bad))
    st = mm.download_sync("htdemucs_6s")
    assert st.status == "error" and "Checksum" in st.error
    assert not mm.installed("htdemucs_6s") and not list(tmp_path.glob("*.part")) and not mm.path("htdemucs_6s").exists()


def test_tampered_file_refused_on_load(tmp_path, registry):
    mm = ModelManager(tmp_path, opener=lambda url: Resp(_with_prefix("ab")))
    mm.download_sync("htdemucs_6s")
    mm.path("htdemucs_6s").write_bytes(b"evil")
    with pytest.raises(ModelError, match="changed on disk"):
        mm.load("htdemucs_6s", "cpu")


def test_delete_and_unknown(tmp_path, registry):
    mm = ModelManager(tmp_path, opener=lambda url: Resp(_with_prefix("ab")))
    mm.download_sync("htdemucs_6s")
    mm.delete("htdemucs_6s")
    assert not mm.installed("htdemucs_6s") and not mm.path("htdemucs_6s").exists()
    with pytest.raises(ModelError):
        mm.spec("not-a-model")


def test_full_hash_mismatch_leaves_nothing(tmp_path, monkeypatch):
    spec = mmod.REGISTRY["htdemucs_6s"]
    fake = mmod.ModelSpec(**{**spec.__dict__, "sha256_prefix": "ab", "sha256": "ab" + "0" * 62})
    monkeypatch.setitem(mmod.REGISTRY, "htdemucs_6s", fake)
    payload = _with_prefix("ab")
    assert hashlib.sha256(payload).hexdigest() != fake.sha256
    mm = ModelManager(tmp_path, opener=lambda url: Resp(payload))
    st = mm.download_sync("htdemucs_6s")
    assert st.status == "error" and "Checksum" in (st.error or "")
    assert not mm.installed("htdemucs_6s") and not mm.path("htdemucs_6s").exists()


def test_redirect_off_publisher_host_refused():
    h = mmod.RestrictedRedirectHandler()
    req = urllib.request.Request("https://dl.fbaipublicfiles.com/demucs/x")
    with pytest.raises(ModelError, match="redirected"):
        h.redirect_request(req, None, 302, "Found", {}, "https://evil.example/weights")


def test_network_error_reported(tmp_path, registry):
    def fail(url):
        raise OSError("Host not in allowlist")

    st = ModelManager(tmp_path, opener=fail).download_sync("htdemucs_6s")
    assert st.status == "error" and "allowlist" in st.error


def test_models_api(stack):
    c, *_ = stack
    j = c.get("/api/v1/models").json()
    assert j["models"][0]["id"] == "htdemucs_6s" and j["models"][0]["installed"]
    assert set(j["models"][0]["quality"]) == {"fast", "balanced", "high"}
    assert c.post("/api/v1/models/nope/download").status_code == 404
    assert c.delete("/api/v1/models/htdemucs_6s").json()["deleted"]
