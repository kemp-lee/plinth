"""StageBuilder contract and stage registry for headless Blender Cycles baking."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Callable


@dataclass(frozen=True)
class BakeOptions:
    stage_id: str
    quality: str
    device: str
    out_dir: Path
    seed: int
    allow_oversize: bool
    debug_dir: Path | None = None


StageBakeFn = Callable[[BakeOptions], dict]
