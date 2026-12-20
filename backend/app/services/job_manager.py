"""Separation jobs: one worker thread, persistent state, cancellation and cleanup.

Each job lives in its own directory under data_dir/jobs/<uuid>/ (the id is generated
here, never taken from the client, so it cannot point outside that folder):

    input.<fmt>      the uploaded file, unchanged (the original is preserved)
    job.json         state, parameters, timings, stem list
    stems/<name>.wav one WAV per stem, same rate / channels / length as the input
    views/<name>.json waveform peaks (+ spectrogram for guitar and the original)

Jobs that were running when the backend stopped are marked failed on the next start.
Finished jobs are deleted after the TTL; cancelled and failed jobs drop their files
immediately except job.json (kept for the error message until the TTL)."""
from __future__ import annotations

import json
import queue
import shutil
import sys
import threading
import time
import traceback
import uuid
from collections.abc import Callable
from pathlib import Path

from ..config import Settings
from . import audio_processor as ap
from .device_manager import resolve
from .model_manager import QUALITY, ModelManager
from .separation_engine import Cancelled, separate

ACTIVE = ("queued", "decoding", "loading_model", "separating", "writing")
STAGE_LABEL = {
    "queued": "Waiting for the processor",
    "decoding": "Decoding audio",
    "loading_model": "Loading the AI model",
    "separating": "Separating instruments",
    "writing": "Writing stems",
    "done": "Done",
    "failed": "Failed",
    "cancelled": "Cancelled",
}


class JobError(Exception):
    def __init__(self, message: str, status: int = 400):
        super().__init__(message)
        self.status = status


class JobManager:
    def __init__(self, settings: Settings, models: ModelManager, *, separate_fn: Callable = separate,
                 load_fn: Callable | None = None, start_worker: bool = True):
        self.s = settings
        self.models = models
        self.separate_fn = separate_fn
        self.load_fn = load_fn or models.load
        self.root = settings.jobs_dir
        self.root.mkdir(parents=True, exist_ok=True)
        self._jobs: dict[str, dict] = {}
        self._cancel: dict[str, threading.Event] = {}
        self._q: queue.Queue[str | None] = queue.Queue()
        self._lock = threading.RLock()
        self._last_write: dict[str, float] = {}
        self._doomed: set[Path] = set()
        self._reaper: threading.Thread | None = None
        self._recover()
        self.cleanup()
        self._worker: threading.Thread | None = None
        if start_worker:
            self._worker = threading.Thread(target=self._run, daemon=True, name="separation-worker")
            self._worker.start()

    # ---------- persistence ----------
    def _dir(self, job_id: str) -> Path:
        try:
            uuid.UUID(job_id)
        except ValueError as e:
            raise JobError("Unknown job.", 404) from e
        return self.root / job_id

    def _save(self, job: dict, force: bool = True) -> None:
        now = time.time()
        if not force and now - self._last_write.get(job["id"], 0) < 1.0:
            return
        self._last_write[job["id"]] = now
        d = self._dir(job["id"])
        if not d.exists():
            return
        tmp = d / "job.json.tmp"
        try:
            tmp.write_text(json.dumps(job, indent=1))
            tmp.replace(d / "job.json")
        except OSError:
            return  # in-memory status is still correct; a later save retries (KI-18)

    def _recover(self) -> None:
        for d in self.root.iterdir() if self.root.exists() else []:
            f = d / "job.json"
            if not f.is_file():
                shutil.rmtree(d, ignore_errors=True)  # half-created upload
                continue
            try:
                job = json.loads(f.read_text())
            except ValueError:
                shutil.rmtree(d, ignore_errors=True)
                continue
            if job.get("status") in ACTIVE:
                job.update(status="failed", stage=STAGE_LABEL["failed"], error="The backend stopped while this job was running. Start it again.")
                self._purge_files(d, keep_input=True)
            self._jobs[job["id"]] = job
            self._save(job)

    @staticmethod
    def _purge_files(d: Path, keep_input: bool) -> None:
        for p in d.iterdir():
            if p.name in ("job.json",) or (keep_input and p.name.startswith("input.")):
                continue
            shutil.rmtree(p, ignore_errors=True) if p.is_dir() else p.unlink(missing_ok=True)

    def _remove_dir(self, d: Path) -> bool:
        """Delete a job folder. Returns False if files are still in use (on Windows a stem that is
        being streamed cannot be removed); those folders are retried in the background until gone."""
        shutil.rmtree(d, ignore_errors=True)
        if not d.exists():
            return True
        with self._lock:
            self._doomed.add(d)
            if self._reaper is None:
                self._reaper = threading.Thread(target=self._reap, daemon=True, name="job-reaper")
                self._reaper.start()
        return False

    def _reap(self) -> None:
        delay = 0.1
        while True:
            time.sleep(delay)
            with self._lock:
                for d in list(self._doomed):
                    shutil.rmtree(d, ignore_errors=True)
                    if not d.exists():
                        self._doomed.discard(d)
                if not self._doomed:
                    self._reaper = None
                    return
            delay = min(delay * 2, 5.0)

    def cleanup(self) -> int:
        """Delete jobs older than the TTL. Returns how many were removed."""
        cutoff = time.time() - self.s.job_ttl_hours * 3600
        removed = 0
        with self._lock:
            for jid, job in list(self._jobs.items()):
                if job["status"] not in ACTIVE and job.get("updated", 0) < cutoff:
                    self._remove_dir(self.root / jid)
                    del self._jobs[jid]
                    removed += 1
        return removed

    # ---------- API ----------
    def create(self, upload_stream, filename: str, *, model: str, quality: str, device: str) -> dict:
        spec = self.models.spec(model)
        if quality not in QUALITY or quality not in spec.quality_modes:
            raise JobError(f"Quality '{quality}' is not supported by {model}.")
        if not self.models.installed(model):
            raise JobError(f"The model '{model}' is not downloaded yet. Download it first (Models panel).", 409)
        try:
            dev = resolve(device or self.s.device)
        except ValueError as e:
            raise JobError(str(e)) from e
        with self._lock:
            active = sum(1 for j in self._jobs.values() if j["status"] in ACTIVE)
            if active >= self.s.max_queued_jobs:
                raise JobError("Too many jobs are queued. Wait for one to finish or cancel one.", 429)
        jid = str(uuid.uuid4())
        d = self.root / jid
        d.mkdir(parents=True)
        limit = self.s.max_upload_mb * 1024 * 1024
        tmp = d / "upload.part"
        size = 0
        try:
            with open(tmp, "wb") as f:
                while True:
                    buf = upload_stream.read(1 << 20)
                    if not buf:
                        break
                    size += len(buf)
                    if size > limit:
                        raise JobError(f"The file is larger than the {self.s.max_upload_mb} MB limit.", 413)
                    f.write(buf)
            if size == 0:
                raise JobError("The file is empty.")
            with open(tmp, "rb") as f:
                fmt = ap.sniff(f.read(4096))
            if fmt is None:
                raise JobError("This file is not a recognised audio format (WAV, FLAC, OGG, AIFF, MP3, M4A or AAC).", 415)
            tmp.replace(d / f"input.{fmt}")
        except BaseException:
            shutil.rmtree(d, ignore_errors=True)
            raise
        safe_name = Path(filename or "song").name[:200]
        now = time.time()
        job = {
            "id": jid, "filename": safe_name, "format": fmt, "size_bytes": size, "model": model, "quality": quality,
            "device": dev, "status": "queued", "stage": STAGE_LABEL["queued"], "progress": 0.0, "error": None,
            "created": now, "updated": now, "audio": None, "stems": [], "timings": {}, "stats": None, "params": None,
        }
        with self._lock:
            self._jobs[jid] = job
            self._cancel[jid] = threading.Event()
        self._save(job)
        self._q.put(jid)
        return dict(job)

    def get(self, job_id: str) -> dict:
        self._dir(job_id)
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                raise JobError("Unknown job.", 404)
            return json.loads(json.dumps(job))

    def list(self) -> list[dict]:
        with self._lock:
            return sorted((dict(j) for j in self._jobs.values()), key=lambda j: -j["created"])

    def cancel_or_delete(self, job_id: str) -> dict:
        """Cancel a queued/running job, or delete a finished one with all its files."""
        job = self.get(job_id)
        if job["status"] in ACTIVE:
            self._cancel.setdefault(job_id, threading.Event()).set()
            if job["status"] == "queued":
                self._finish(job_id, "cancelled")
            return self.get(job_id)
        with self._lock:
            self._jobs.pop(job_id, None)
        gone = self._remove_dir(self._dir(job_id))
        return {**job, "status": "deleted" if gone else "deleting"}

    def stem_path(self, job_id: str, name: str) -> Path:
        job = self.get(job_id)
        if name == "original":
            return self._dir(job_id) / f"input.{job['format']}"
        if name not in [s["name"] for s in job["stems"]]:
            raise JobError("Unknown stem.", 404)
        return self._dir(job_id) / "stems" / f"{name}.wav"

    def view(self, job_id: str, name: str) -> dict:
        job = self.get(job_id)
        if name != "original" and name not in [s["name"] for s in job["stems"]]:
            raise JobError("Unknown stem.", 404)
        p = self._dir(job_id) / "views" / f"{name}.json"
        if not p.is_file():
            raise JobError("Not available yet.", 404)
        return json.loads(p.read_text())

    def shutdown(self) -> None:
        for ev in self._cancel.values():
            ev.set()
        self._q.put(None)

    def worker_alive(self) -> bool:
        return self._worker is None or self._worker.is_alive()

    # ---------- worker ----------
    def _claim(self, job_id: str, expected: str, new: str) -> bool:
        """Atomically move a job from expected → new. False if cancelled, missing, or already moved (KI-19)."""
        with self._lock:
            job = self._jobs.get(job_id)
            if not job or job["status"] != expected:
                return False
            if self._cancelled(job_id):
                return False
            job.update(status=new, stage=STAGE_LABEL[new], progress=0.0, updated=time.time())
            self._save(job)
            return True

    def _update(self, job_id: str, force: bool = True, **kw) -> None:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return
            if job["status"] == "cancelled":
                return
            job.update(kw, updated=time.time())
            if "status" in kw:
                job["stage"] = STAGE_LABEL[kw["status"]]
            self._save(job, force)

    def _finish(self, job_id: str, status: str, error: str | None = None) -> None:
        self._update(job_id, status=status, error=error)
        if status != "done":
            d = self.root / job_id
            if d.exists():
                self._purge_files(d, keep_input=False)

    def _cancelled(self, job_id: str) -> bool:
        ev = self._cancel.get(job_id)
        return bool(ev and ev.is_set())

    def _run(self) -> None:
        while True:
            jid = self._q.get()
            if jid is None:
                return
            try:
                if self._cancelled(jid) or self.get(jid)["status"] != "queued":
                    continue
                self.process(jid)
            except JobError:
                continue
            except Exception:
                traceback.print_exc(file=sys.stderr)
                try:
                    self._finish(jid, "failed", "The backend worker hit an unexpected error. Start the job again.")
                except Exception:
                    traceback.print_exc(file=sys.stderr)

    def process(self, jid: str) -> None:
        """Run one job to completion (called by the worker; tests call it directly)."""
        job = self.get(jid)
        d = self._dir(jid)
        t = {}
        try:
            if not self._claim(jid, "queued", "decoding"):
                return
            t0 = time.perf_counter()
            audio, info = ap.decode(d / f"input.{job['format']}", self.s.max_duration_s)
            t["decode_s"] = round(time.perf_counter() - t0, 2)
            self._update(jid, audio=info.as_dict())
            self._write_view(d, "original", audio, info.samplerate, spectro=True)
            if self._cancelled(jid):
                raise Cancelled()
            self._update(jid, status="loading_model")
            t0 = time.perf_counter()
            model = self.load_fn(job["model"], job["device"])
            t["load_model_s"] = round(time.perf_counter() - t0, 2)
            if self._cancelled(jid):
                raise Cancelled()
            self._update(jid, status="separating", progress=0.0)
            res = self.separate_fn(model, audio, info.samplerate, quality=job["quality"], device=job["device"],
                                   on_progress=lambda p: self._update(jid, False, progress=round(p, 3)),
                                   is_cancelled=lambda: self._cancelled(jid))
            t["separate_s"] = round(res.seconds, 2)
            t["realtime_factor"] = round(res.seconds / max(1e-6, info.duration), 3)
            del audio
            self._update(jid, status="writing", progress=1.0)
            t0 = time.perf_counter()
            (d / "stems").mkdir(exist_ok=True)
            stems = []
            for name, x in res.stems.items():
                if self._cancelled(jid):
                    raise Cancelled()
                w = ap.write_wav(d / "stems" / f"{name}.wav", x, res.samplerate)
                self._write_view(d, name, x, res.samplerate, spectro=name == "guitar")
                stems.append({"name": name, "samplerate": res.samplerate, "channels": int(x.shape[0]),
                              "frames": int(x.shape[1]), **w, "size_bytes": (d / "stems" / f"{name}.wav").stat().st_size})
            t["write_s"] = round(time.perf_counter() - t0, 2)
            self._update(jid, stems=stems, timings=t, stats=res.stats, params=res.params)
            self._finish(jid, "done")
        except Cancelled:
            self._finish(jid, "cancelled")
        except (ap.AudioError, ValueError) as e:
            self._update(jid, timings=t)
            self._finish(jid, "failed", str(e))
        except MemoryError:
            self._finish(jid, "failed", "Out of memory. Try Fast quality, the CPU, or a shorter song.")
        except Exception as e:  # noqa: BLE001 - surfaced to the user
            msg = str(e)
            if "out of memory" in msg.lower():
                msg = "The processing device ran out of memory. Try Fast quality, the CPU, or a shorter song."
            self._finish(jid, "failed", f"{e.__class__.__name__}: {msg}")
        finally:
            self._cancel.pop(jid, None)
            try:
                import gc

                gc.collect()
                import torch

                if torch.cuda.is_available():
                    torch.cuda.empty_cache()
            except Exception:  # noqa: BLE001, S110 - best-effort memory release
                pass

    @staticmethod
    def _write_view(d: Path, name: str, x, sr: int, spectro: bool) -> None:
        (d / "views").mkdir(exist_ok=True)
        v = {"name": name, "samplerate": sr, "duration": x.shape[1] / sr, "peaks": ap.peaks(x)}
        if spectro:
            v["spectrogram"] = ap.spectrogram(x, sr)
        (d / "views" / f"{name}.json").write_text(json.dumps(v))
