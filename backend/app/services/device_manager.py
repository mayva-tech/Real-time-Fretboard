"""Processing-device detection: CPU, NVIDIA CUDA and Apple Silicon (MPS).

Only devices that PyTorch reports as usable are offered. Nothing here promises
acceleration: if torch was installed without CUDA support, CUDA is not listed even
when an NVIDIA card is present (a warning says so)."""
from __future__ import annotations

import os
import platform
import shutil
from dataclasses import asdict, dataclass, field


@dataclass
class Device:
    id: str  # 'cpu' | 'cuda:0' | 'mps'
    kind: str  # 'cpu' | 'cuda' | 'mps'
    name: str
    available: bool
    memory_gb: float | None = None
    warnings: list[str] = field(default_factory=list)


def _cpu_name() -> str:
    name = platform.processor() or platform.machine()
    try:
        with open("/proc/cpuinfo", encoding="utf-8") as f:
            for line in f:
                if line.startswith("model name"):
                    return line.split(":", 1)[1].strip()
    except OSError:
        pass
    return name or "CPU"


def _ram_gb() -> float | None:
    try:
        pages = os.sysconf("SC_PHYS_PAGES")
        size = os.sysconf("SC_PAGE_SIZE")
        return round(pages * size / 1e9, 1)
    except (ValueError, OSError, AttributeError):
        return None


def list_devices() -> list[Device]:
    cpu = Device("cpu", "cpu", f"{_cpu_name()} ({os.cpu_count()} threads)", True, _ram_gb())
    devices = [cpu]
    try:
        import torch
    except ImportError:  # pragma: no cover - torch is a hard dependency of separation
        cpu.warnings.append("PyTorch is not installed: AI separation is unavailable.")
        return devices
    if torch.cuda.is_available():
        for i in range(torch.cuda.device_count()):
            p = torch.cuda.get_device_properties(i)
            d = Device(f"cuda:{i}", "cuda", p.name, True, round(p.total_memory / 1e9, 1))
            if p.total_memory < 4e9:
                d.warnings.append("Less than 4 GB of GPU memory: long songs may run out of memory; use Fast quality or the CPU.")
            devices.append(d)
    elif shutil.which("nvidia-smi"):
        cpu.warnings.append(
            "An NVIDIA driver was found but this PyTorch build has no CUDA support. "
            "Install a CUDA build of PyTorch to use the GPU (see backend/README.md)."
        )
    mps = getattr(torch.backends, "mps", None)
    if mps is not None and mps.is_available():
        devices.append(Device("mps", "mps", "Apple Silicon GPU (Metal)", True, None,
                              ["Metal support in PyTorch is newer than CUDA; if separation fails, use the CPU."]))
    if cpu.memory_gb is not None and cpu.memory_gb < 8:
        cpu.warnings.append("Less than 8 GB of RAM: separate shorter songs or use Fast quality.")
    return devices


def resolve(requested: str, devices: list[Device] | None = None) -> str:
    """Pick a device id. 'auto' prefers CUDA, then MPS, then the CPU.
    An unavailable explicit choice raises ValueError (never silently falls back)."""
    devices = devices if devices is not None else list_devices()
    ids = [d.id for d in devices if d.available]
    if requested in ("", "auto"):
        for prefix in ("cuda", "mps"):
            for i in ids:
                if i.startswith(prefix):
                    return i
        return "cpu"
    if requested == "cuda":
        requested = "cuda:0"
    if requested not in ids:
        raise ValueError(f"Device '{requested}' is not available here (available: {', '.join(ids)}).")
    return requested


def as_dicts(devices: list[Device]) -> list[dict]:
    return [asdict(d) for d in devices]
