import json
import threading
import time

import numpy as np
import soundfile as sf

from app.services.job_manager import JobManager
from tests.conftest import STEMS, fake_separate, tone, wav_bytes


def _upload(c, x, sr=44100, name="song.wav", **form):
    r = c.post("/api/v1/jobs", files={"file": (name, wav_bytes(x, sr), "audio/wav")},
               data={"model": "htdemucs_6s", "quality": "balanced", **form})
    assert r.status_code == 201, r.text
    return r.json()


def test_full_job_produces_aligned_stems(stack):
    c, jm, *_ = stack
    x = tone(sr=48000, seconds=1.5)
    job = _upload(c, x, 48000)
    assert job["status"] == "queued" and job["device"] == "cpu"
    jm.process(job["id"])
    j = c.get(f"/api/v1/jobs/{job['id']}").json()
    assert j["status"] == "done", j
    assert j["audio"]["channels"] == 2 and j["audio"]["samplerate"] == 48000 and j["audio"]["frames"] == x.shape[1]
    assert [s["name"] for s in j["stems"]] == list(STEMS)
    for s in j["stems"]:
        assert (s["samplerate"], s["channels"], s["frames"]) == (48000, 2, x.shape[1])
    r = c.get(f"/api/v1/jobs/{job['id']}/stems/guitar")
    assert r.status_code == 200 and r.headers["content-type"] == "audio/wav"
    from urllib.parse import unquote

    assert "guitar (AI estimate)" in unquote(r.headers["content-disposition"])
    import io

    g, sr = sf.read(io.BytesIO(r.content), always_2d=True)
    assert sr == 48000 and g.shape == (x.shape[1], 2)
    orig = c.get(f"/api/v1/jobs/{job['id']}/stems/original")
    assert orig.content == wav_bytes(x, 48000)  # the original upload is preserved byte-for-byte
    v = c.get(f"/api/v1/jobs/{job['id']}/stems/guitar/view").json()
    assert len(v["peaks"]) == 2400 and v["spectrogram"]["bins"] == 128
    assert "spectrogram" not in c.get(f"/api/v1/jobs/{job['id']}/stems/drums/view").json()
    assert j["stats"]["guitar_presence"] == "present"
    assert set(j["timings"]) >= {"decode_s", "load_model_s", "separate_s", "write_s"}


def test_mono_input_stays_mono(stack):
    c, jm, *_ = stack
    job = _upload(c, tone(channels=1))
    jm.process(job["id"])
    j = jm.get(job["id"])
    assert j["status"] == "done" and all(s["channels"] == 1 for s in j["stems"])


def test_model_not_installed_is_refused(stack):
    c, jm, mm, _ = stack
    mm.delete("htdemucs_6s")
    r = c.post("/api/v1/jobs", files={"file": ("a.wav", wav_bytes(tone(), 44100), "audio/wav")}, data={"model": "htdemucs_6s"})
    assert r.status_code == 409 and "not downloaded" in r.json()["detail"]


def test_unknown_quality_and_device_refused(stack):
    c, *_ = stack
    f = {"file": ("a.wav", wav_bytes(tone(), 44100), "audio/wav")}
    assert c.post("/api/v1/jobs", files=f, data={"quality": "ultra"}).status_code == 400
    r = c.post("/api/v1/jobs", files=f, data={"device": "cuda"})
    assert r.status_code == 400 and "not available" in r.json()["detail"]


def test_duration_limit(stack, settings):
    c, jm, *_ = stack
    settings.max_duration_s = 1.0
    job = _upload(c, tone(seconds=2))
    jm.process(job["id"])
    j = jm.get(job["id"])
    assert j["status"] == "failed" and "limit" in j["error"]


def test_cancel_running_job_releases_files(stack):
    c, jm, _, model = stack
    model.slow = True
    job = _upload(c, tone())
    th = threading.Thread(target=jm.process, args=(job["id"],))
    th.start()
    for _ in range(100):
        if jm.get(job["id"])["status"] == "separating":
            break
        time.sleep(0.02)
    assert c.delete(f"/api/v1/jobs/{job['id']}").status_code == 200
    th.join(5)
    j = jm.get(job["id"])
    assert j["status"] == "cancelled"
    assert [p.name for p in (jm.root / job["id"]).iterdir()] == ["job.json"]


def test_cancel_during_blocking_load_stays_cancelled(stack):
    c, jm, _, model = stack
    started, release = threading.Event(), threading.Event()

    def slow_load(m, d):
        started.set()
        release.wait(5)
        return model

    jm.load_fn = slow_load
    job = _upload(c, tone())
    th = threading.Thread(target=jm.process, args=(job["id"],))
    th.start()
    assert started.wait(3)
    assert c.delete(f"/api/v1/jobs/{job['id']}").status_code == 200
    release.set()
    th.join(5)
    j = jm.get(job["id"])
    assert j["status"] == "cancelled" and j["error"] is None


def test_cancel_queued_job(stack):
    c, jm, *_ = stack
    job = _upload(c, tone())
    assert c.delete(f"/api/v1/jobs/{job['id']}").json()["status"] == "cancelled"


def test_delete_finished_job_removes_everything(stack):
    c, jm, *_ = stack
    job = _upload(c, tone())
    jm.process(job["id"])
    assert c.delete(f"/api/v1/jobs/{job['id']}").json()["status"] == "deleted"
    assert not (jm.root / job["id"]).exists()
    assert c.get(f"/api/v1/jobs/{job['id']}").status_code == 404


def _wait_gone(path, seconds=10.0):
    end = time.time() + seconds
    while path.exists() and time.time() < end:
        time.sleep(0.05)
    return not path.exists()


def test_delete_while_a_file_is_locked_reports_deleting_and_finishes_later(stack, monkeypatch):
    """A stem still being streamed cannot be removed on Windows. The delete must not claim
    success while separated audio is left on disk, and must finish once the file is released."""
    import app.services.job_manager as jm_mod

    c, jm, *_ = stack
    job = _upload(c, tone())
    jm.process(job["id"])
    d = jm.root / job["id"]
    real_rmtree, locked = jm_mod.shutil.rmtree, {"left": 2}

    def rmtree(p, ignore_errors=False, **kw):
        if p == d and locked["left"] > 0:
            locked["left"] -= 1
            return None  # like ignore_errors=True when a file is in use: nothing removed
        return real_rmtree(p, ignore_errors=ignore_errors, **kw)

    monkeypatch.setattr(jm_mod.shutil, "rmtree", rmtree)
    r = c.delete(f"/api/v1/jobs/{job['id']}").json()
    assert r["status"] == "deleting" and d.exists()
    assert c.get(f"/api/v1/jobs/{job['id']}").status_code == 404
    assert _wait_gone(d), "the background retry never removed the job folder"


def test_delete_during_an_open_stem_handle_removes_the_files_after_release(stack):
    c, jm, *_ = stack
    job = _upload(c, tone())
    jm.process(job["id"])
    d = jm.root / job["id"]
    held = open(d / "stems" / "guitar.wav", "rb")  # what an in-flight FileResponse holds
    try:
        status = c.delete(f"/api/v1/jobs/{job['id']}").json()["status"]
        assert status == ("deleting" if d.exists() else "deleted")
    finally:
        held.close()
    assert _wait_gone(d), [str(p) for p in d.rglob("*")]


def test_restart_marks_interrupted_jobs_failed(stack, settings):
    c, jm, mm, model = stack
    job = _upload(c, tone())
    d = jm.root / job["id"]
    data = json.loads((d / "job.json").read_text())
    data["status"] = "separating"
    (d / "job.json").write_text(json.dumps(data))
    jm2 = JobManager(settings, mm, separate_fn=fake_separate, load_fn=lambda m, dev: model, start_worker=False)
    assert jm2.get(job["id"])["status"] == "failed"


def test_ttl_cleanup(stack, settings):
    c, jm, *_ = stack
    job = _upload(c, tone())
    jm.process(job["id"])
    settings.job_ttl_hours = 0
    jm._jobs[job["id"]]["updated"] = time.time() - 10
    assert jm.cleanup() == 1 and not (jm.root / job["id"]).exists()


def test_failed_separation_reports_error_and_cleans(stack):
    c, jm, *_ = stack

    def boom(*a, **k):
        raise RuntimeError("CUDA out of memory")

    jm.separate_fn = boom
    job = _upload(c, tone())
    jm.process(job["id"])
    j = jm.get(job["id"])
    assert j["status"] == "failed" and "ran out of memory" in j["error"]
    assert [p.name for p in (jm.root / job["id"]).iterdir()] == ["job.json"]


def test_queue_limit(stack, settings):
    c, *_ = stack
    settings.max_queued_jobs = 1
    _upload(c, tone())
    r = c.post("/api/v1/jobs", files={"file": ("a.wav", wav_bytes(tone(), 44100), "audio/wav")})
    assert r.status_code == 429


def test_sse_events_stream_until_done(stack):
    c, jm, *_ = stack
    job = _upload(c, tone())
    jm.process(job["id"])
    with c.stream("GET", f"/api/v1/jobs/{job['id']}/events") as r:
        body = "".join(r.iter_text())
    assert "event: job" in body and '"status": "done"' in body


def test_worker_thread_runs_jobs(settings):
    import io

    from app.services.model_manager import ModelManager
    from tests.conftest import FakeModel, install_fake_weights

    mm = ModelManager(settings.models_dir)
    install_fake_weights(mm)
    jm = JobManager(settings, mm, separate_fn=fake_separate, load_fn=lambda m, d: FakeModel())
    job = jm.create(io.BytesIO(wav_bytes(tone(), 44100)), "a.wav", model="htdemucs_6s", quality="fast", device="cpu")
    for _ in range(200):
        if jm.get(job["id"])["status"] == "done":
            break
        time.sleep(0.02)
    assert jm.get(job["id"])["status"] == "done"
    assert jm.worker_alive()
    jm.shutdown()


def test_worker_survives_unexpected_error_and_runs_the_next_job(settings, monkeypatch):
    import io

    from app.services.model_manager import ModelManager
    from tests.conftest import FakeModel, install_fake_weights

    mm = ModelManager(settings.models_dir)
    install_fake_weights(mm)
    orig = JobManager.process
    blows = {"left": 1}

    def once(self, jid):
        if blows["left"]:
            blows["left"] -= 1
            raise OSError("disk full")
        return orig(self, jid)

    monkeypatch.setattr(JobManager, "process", once)
    jm = JobManager(settings, mm, separate_fn=fake_separate, load_fn=lambda m, d: FakeModel())
    a = jm.create(io.BytesIO(wav_bytes(tone(), 44100)), "a.wav", model="htdemucs_6s", quality="fast", device="cpu")
    b = jm.create(io.BytesIO(wav_bytes(tone(), 44100)), "b.wav", model="htdemucs_6s", quality="fast", device="cpu")
    for _ in range(250):
        if jm.get(b["id"])["status"] == "done":
            break
        time.sleep(0.02)
    assert jm.get(a["id"])["status"] == "failed"
    assert jm.get(b["id"])["status"] == "done"
    assert jm.worker_alive()
    jm.shutdown()


def test_silent_guitar_flagged_absent(stack):
    c, jm, *_ = stack

    def no_guitar(model, audio, sr, **k):
        from app.services.separation_engine import SeparationResult, stem_stats

        stems = {n: (audio * (0 if n == "guitar" else 0.2)).astype(np.float32) for n in STEMS}
        return SeparationResult(stems, sr, 0.0, "cpu", {}, stem_stats(audio, stems))

    jm.separate_fn = no_guitar
    job = _upload(c, tone())
    jm.process(job["id"])
    assert jm.get(job["id"])["stats"]["guitar_presence"] == "absent"
