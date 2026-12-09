"""
Headless Blender 5.2+ Cycles auto-baker CLI for plinth stages.

Usage:
  blender --background --python blender/bake_stage.py -- --stage 01-hanging-stand
"""

from __future__ import annotations

import argparse
from pathlib import Path
import sys
import time

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from blender.stages.base import BakeOptions, StageBakeFn
from blender.stages.gallery_triptych import bake_gallery_triptych
from blender.stages.hanging_stand import bake_hanging_stand

STAGE_BUILDERS: dict[str, StageBakeFn] = {
    "01-hanging-stand": bake_hanging_stand,
    "02-gallery-triptych": bake_gallery_triptych,
}


def parse_args(argv: list[str]) -> argparse.Namespace:
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    else:
        argv = []

    parser = argparse.ArgumentParser(description="Bake a plinth 3D mockup stage with Blender Cycles.")
    parser.add_argument(
        "--stage",
        required=True,
        choices=sorted(STAGE_BUILDERS.keys()),
        help="Stage identifier to bake.",
    )
    parser.add_argument(
        "--quality",
        default="standard",
        choices=["draft", "standard", "production"],
        help="Cycles sampling quality preset.",
    )
    parser.add_argument(
        "--device",
        default="auto",
        choices=["auto", "optix", "cuda", "hip", "metal", "cpu"],
        help="Preferred Cycles compute backend.",
    )
    parser.add_argument(
        "--out",
        default=None,
        help="Output stage directory (defaults to stages/<stage>).",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Deterministic Cycles & procedural seed.",
    )
    parser.add_argument(
        "--allow-oversize",
        action="store_true",
        help="Warn instead of failing if total transfer bytes exceed 2.5 MB.",
    )
    parser.add_argument(
        "--debug-dir",
        default=None,
        help="Optional external directory for diagnostic pose-0 beauty previews.",
    )
    return parser.parse_args(argv)


def main() -> int:
    args = parse_args(sys.argv)
    out_dir = Path(args.out).resolve() if args.out else (REPO_ROOT / "stages" / args.stage)
    debug_dir = Path(args.debug_dir).resolve() if args.debug_dir else None

    opts = BakeOptions(
        stage_id=args.stage,
        quality=args.quality,
        device=args.device,
        out_dir=out_dir,
        seed=args.seed,
        allow_oversize=bool(args.allow_oversize),
        debug_dir=debug_dir,
    )

    t0 = time.perf_counter()
    print(f"=== plinth baker: stage={opts.stage_id} quality={opts.quality} out={opts.out_dir} ===")
    builder = STAGE_BUILDERS[opts.stage_id]
    builder(opts)
    elapsed = time.perf_counter() - t0
    print(f"=== plinth baker: {opts.stage_id} completed in {elapsed:.1f}s ===")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
