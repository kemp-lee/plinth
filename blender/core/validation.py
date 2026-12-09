"""Post-bake verification assertions and exact 2-pass byte budget serializer."""

from __future__ import annotations

import json
from pathlib import Path
import numpy as np

MAX_TRANSFER_BYTES = 2_500_000


def assert_finite_buffers(named_buffers: dict[str, np.ndarray]) -> None:
    """Verify zero NaN or Inf pixels across all baked float buffers."""
    for name, arr in named_buffers.items():
        if not np.all(np.isfinite(arr)):
            bad = int(np.size(arr) - np.count_nonzero(np.isfinite(arr)))
            raise RuntimeError(f"Baked buffer '{name}' contains {bad} NaN/Inf values.")


def save_json_compact(data: dict, out_path: Path) -> int:
    out_path.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    out_path.write_text(text, encoding="utf-8")
    return out_path.stat().st_size


def save_manifest_with_budget(
    manifest: dict,
    stage_dir: Path,
    allow_oversize: bool = False,
) -> tuple[int, dict[str, int]]:
    """
    Measure exact disk byte sizes for rig/model.json + all declared assets +
    stage.json (2-pass serialize so stage.json's own size is exact), write
    stage.json, and enforce the 2.5 MB transfer budget.
    """
    assets = manifest["assets"]
    referenced: list[str] = [assets["rig"]]
    for key in (
        "studioPlate",
        "roomPlate",
        "irradiance",
        "unshadowedPlate",
        "receiverAtlas",
        "edgeAtlas",
        "glazeReflection",
    ):
        desc = assets.get(key)
        if isinstance(desc, dict) and desc.get("path"):
            if desc["path"] not in referenced:
                referenced.append(desc["path"])
    for slot in manifest.get("slots", []):
        dp = slot.get("defaultDemoPreset") if isinstance(slot, dict) else None
        img_path = dp.get("imagePath") if isinstance(dp, dict) else None
        if img_path and img_path not in referenced:
            referenced.append(img_path)

    breakdown: dict[str, int] = {}
    assets_total = 0
    for rel in referenced:
        abs_p = stage_dir / rel
        if not abs_p.exists():
            raise FileNotFoundError(f"Missing baked asset referenced by manifest: {abs_p}")
        sz = int(abs_p.stat().st_size)
        breakdown[rel] = sz
        assets_total += sz

    manifest_path = stage_dir / "stage.json"
    # Two-pass serialization to converge exact byte size of stage.json itself.
    manifest["budget"]["assetBreakdown"] = breakdown
    manifest["budget"]["measuredBytes"] = assets_total
    for _ in range(3):
        text = json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"
        stage_bytes = len(text.encode("utf-8"))
        total_bytes = assets_total + stage_bytes
        if manifest["budget"]["measuredBytes"] == total_bytes:
            break
        manifest["budget"]["measuredBytes"] = total_bytes

    final_text = json.dumps(manifest, indent=2, ensure_ascii=False) + "\n"
    manifest_path.write_text(final_text, encoding="utf-8")
    actual_total = assets_total + int(manifest_path.stat().st_size)

    limit = min(int(manifest["budget"]["maxTransferBytes"]), MAX_TRANSFER_BYTES)
    print(f"[budget] {manifest['id']}: {actual_total / 1024:.1f} KB / {limit / 1024:.1f} KB ({actual_total} B)")
    for rel, sz in breakdown.items():
        print(f"         {rel:<28} {sz / 1024:.1f} KB")
    print(f"         {'stage.json':<28} {manifest_path.stat().st_size / 1024:.1f} KB")

    if actual_total > limit:
        msg = f"Stage '{manifest['id']}' exceeded transfer budget: {actual_total} B > {limit} B"
        if allow_oversize:
            print(f"[budget] WARNING (--allow-oversize): {msg}")
        else:
            raise RuntimeError(msg)

    return actual_total, breakdown
