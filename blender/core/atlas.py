"""Pure-NumPy atlas packing, repeat-clamp gutter dilation, Raw WebP I/O, and AgX calibration."""

from __future__ import annotations

from pathlib import Path
import tempfile
import bpy
import numpy as np


def image_datablock_topdown(img: bpy.types.Image) -> np.ndarray:
    """Read a Blender Image datablock into a top-down float32 array (H, W, 4)."""
    w, h = int(img.size[0]), int(img.size[1])
    buf = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(buf)
    return buf.reshape((h, w, 4))[::-1].copy()


def load_image_raw_topdown(path: Path) -> np.ndarray:
    """
    Load an already-tonemapped PNG/WebP without inverse display transform by
    tagging it Non-Color, returning top-down float32 RGB (H, W, 3) in [0, 1].
    """
    img = bpy.data.images.load(str(path), check_existing=False)
    try:
        img.colorspace_settings.name = "Non-Color"
        arr = image_datablock_topdown(img)
        return arr[:, :, :3].copy()
    finally:
        bpy.data.images.remove(img)


def save_webp_raw(topdown: np.ndarray, out_path: Path, quality: int = 85) -> Path:
    """
    Save a top-down float32 array (H, W, 3|4) in [0, 1] directly to RGB WebP
    using a temporary Raw export scene so pixel values are NOT double-gamma-encoded.
    """
    out_path.parent.mkdir(parents=True, exist_ok=True)
    arr = np.clip(np.asarray(topdown, dtype=np.float32), 0.0, 1.0)
    if arr.ndim != 3 or arr.shape[2] not in (3, 4):
        raise ValueError(f"Expected (H, W, 3|4) array, got {arr.shape}")
    h, w, c = arr.shape
    rgba = np.ones((h, w, 4), dtype=np.float32)
    rgba[:, :, :3] = arr[:, :, :3]
    if c == 4:
        rgba[:, :, 3] = arr[:, :, 3]

    bottom_up = np.ascontiguousarray(rgba[::-1]).ravel()
    img = bpy.data.images.new(
        name=f"PlinthExport_{out_path.stem}",
        width=w,
        height=h,
        alpha=False,
        float_buffer=True,
    )
    export_scene = bpy.data.scenes.new("PlinthRawExportScene")
    try:
        img.colorspace_settings.name = "Non-Color"
        img.pixels.foreach_set(bottom_up)
        img.pack()

        export_scene.view_settings.view_transform = "Raw"
        export_scene.view_settings.look = "None"
        export_scene.view_settings.exposure = 0.0
        export_scene.view_settings.gamma = 1.0

        iset = export_scene.render.image_settings
        iset.file_format = "WEBP"
        iset.color_mode = "RGB"
        iset.quality = int(quality)
        iset.color_management = "OVERRIDE"
        iset.view_settings.view_transform = "Raw"
        iset.view_settings.look = "None"
        iset.view_settings.exposure = 0.0
        iset.view_settings.gamma = 1.0

        img.save_render(filepath=str(out_path), scene=export_scene)
    finally:
        bpy.data.images.remove(img)
        bpy.data.scenes.remove(export_scene)
    return out_path


def verify_raw_webp_roundtrip() -> None:
    """Confirm save_webp_raw writes 0.5 near 0.5 (no accidental sRGB double gamma)."""
    with tempfile.TemporaryDirectory(prefix="plinth_raw_chk_") as tmp:
        test_path = Path(tmp) / "half.webp"
        patch = np.full((8, 8, 3), 0.5, dtype=np.float32)
        save_webp_raw(patch, test_path, quality=100)
        reloaded = load_image_raw_topdown(test_path)
        mean_val = float(reloaded.mean())
        if abs(mean_val - 0.5) > 0.02:
            raise RuntimeError(
                f"Raw WebP roundtrip failed: expected ~0.50, got {mean_val:.4f} (possible double-gamma)."
            )


def dilate_tile(tile: np.ndarray, gutter_px: int) -> np.ndarray:
    """Pad a (H, W, C) tile with repeat-clamp border pixels of width gutter_px."""
    if gutter_px <= 0:
        return tile.copy()
    return np.pad(
        tile,
        ((gutter_px, gutter_px), (gutter_px, gutter_px), (0, 0)),
        mode="edge",
    )


def pack_grid(
    tiles: list[np.ndarray],
    cols: int,
    rows: int,
    gutter_px: int = 0,
) -> np.ndarray:
    """Pack row-major tiles into a (rows * tile_h, cols * tile_w, C) atlas."""
    if len(tiles) != cols * rows:
        raise ValueError(f"Expected {cols * rows} tiles, got {len(tiles)}")
    padded = [dilate_tile(t, gutter_px) for t in tiles]
    th, tw, c = padded[0].shape
    atlas = np.zeros((rows * th, cols * tw, c), dtype=np.float32)
    for idx, tile in enumerate(padded):
        r = idx // cols
        col = idx % cols
        atlas[r * th : (r + 1) * th, col * tw : (col + 1) * tw, :] = tile
    return atlas


def bilinear_resize(arr: np.ndarray, out_h: int, out_w: int) -> np.ndarray:
    """Pure-NumPy bilinear resize for (H, W, C) float32 top-down images."""
    in_h, in_w, c = arr.shape
    if in_h == out_h and in_w == out_w:
        return arr.copy()

    ys = np.linspace(0.0, in_h - 1, out_h, dtype=np.float32)
    xs = np.linspace(0.0, in_w - 1, out_w, dtype=np.float32)
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    y1 = np.minimum(y0 + 1, in_h - 1)
    x1 = np.minimum(x0 + 1, in_w - 1)
    wy = (ys - y0)[:, None, None]
    wx = (xs - x0)[None, :, None]

    top = arr[y0][:, x0] * (1.0 - wx) + arr[y0][:, x1] * wx
    bot = arr[y1][:, x0] * (1.0 - wx) + arr[y1][:, x1] * wx
    return (top * (1.0 - wy) + bot * wy).astype(np.float32)


# Troy Sobotka / Benjaminsen analytical AgX approximation (MIT), matching Stage 5 GLSL.
_AGX_INSET = np.array(
    [
        [0.842479062253094, 0.0784335999999992, 0.0792237451477643],
        [0.0423282422610123, 0.878468636469772, 0.0791661274605434],
        [0.0423756549057051, 0.0784336, 0.879142973793104],
    ],
    dtype=np.float64,
)

_AGX_OUTSET = np.array(
    [
        [1.19687900512017, -0.0980208811401368, -0.0990297440797205],
        [-0.0528968517574562, 1.15190312990417, -0.0989611768448433],
        [-0.0529716355144438, -0.0980434501171241, 1.15107367264116],
    ],
    dtype=np.float64,
)


def agx_tonemap_srgb(linear_rgb: np.ndarray) -> np.ndarray:
    """Analytical AgX view transform + sRGB OETF for pose-0 calibration."""
    x = np.maximum(np.asarray(linear_rgb, dtype=np.float64), 0.0)
    val = x @ _AGX_INSET.T
    val = np.maximum(val, 1e-10)
    val = np.log2(val)
    val = np.clip((val - (-12.47393)) / (4.026069 - (-12.47393)), 0.0, 1.0)
    # 6th-order default contrast polynomial
    v2 = val * val
    v4 = v2 * v2
    val = (
        15.5 * v4 * v2
        - 40.14 * v4 * val
        + 31.96 * v4
        - 6.868 * v2 * val
        + 0.4298 * v2
        + 0.1191 * val
        - 0.00232
    )
    val = np.clip(val @ _AGX_OUTSET.T, 0.0, 1.0)
    # AgX output is already gamma-shaped display encoding (~pow 2.2); keep directly in [0, 1]
    return val.astype(np.float32)


def calibrate_irradiance_scale(
    irradiance_tiles: list[np.ndarray],
    pose0_irrad_samples: np.ndarray,
    pose0_beauty_srgb_samples: np.ndarray,
    paper_albedo: tuple[float, float, float] = (0.92, 0.915, 0.895),
) -> tuple[float, float]:
    """
    Compute irradianceScale with headroom above the 99.9th percentile across all
    baked poses, and evaluate pose-0 AgX reconstruction RMSE against Cycles beauty.
    """
    stacked = np.concatenate([t.reshape(-1, 3) for t in irradiance_tiles], axis=0)
    p999 = float(np.percentile(stacked, 99.9))
    base_scale = max(p999 * 1.12, 1.0)

    albedo = np.array(paper_albedo, dtype=np.float32)[None, :]
    if pose0_irrad_samples.size == 0 or pose0_beauty_srgb_samples.size == 0:
        return round(base_scale, 5), 0.0

    # Quantized sqrt roundtrip simulation at base_scale
    enc = np.round(np.clip(np.sqrt(np.maximum(pose0_irrad_samples, 0.0) / base_scale), 0.0, 1.0) * 255.0) / 255.0
    recon_irrad = (enc * enc) * base_scale
    pred_srgb = agx_tonemap_srgb(recon_irrad * albedo)
    rmse = float(np.sqrt(np.mean((pred_srgb - pose0_beauty_srgb_samples) ** 2)))
    return round(base_scale, 5), round(rmse, 5)


def add_micro_grain(
    topdown: np.ndarray,
    strength: float = 0.0095,
    seed: int = 42,
) -> np.ndarray:
    """
    Apply subtle, deterministic monochrome mineral/film grain to denoised sRGB
    beauty plates so architectural concrete retains tactile depth without banding.
    """
    arr = np.clip(np.asarray(topdown, dtype=np.float32), 0.0, 1.0)
    h, w = arr.shape[:2]
    rng = np.random.default_rng(seed)
    fine = rng.normal(0.0, 1.0, (h, w)).astype(np.float32)
    coarse_h, coarse_w = max(1, h // 2), max(1, w // 2)
    coarse_small = rng.normal(0.0, 1.0, (coarse_h, coarse_w, 1)).astype(np.float32)
    coarse = bilinear_resize(coarse_small, h, w)[:, :, 0]
    grain = (fine * 0.62 + coarse * 0.38) * strength
    luma = arr[:, :, 0] * 0.2126 + arr[:, :, 1] * 0.7152 + arr[:, :, 2] * 0.0722
    envelope = np.clip(4.0 * luma * (1.0 - luma), 0.18, 1.0)
    out = arr.copy()
    out[:, :, :3] = np.clip(arr[:, :, :3] + (grain * envelope)[:, :, None], 0.0, 1.0)
    return out


def encode_irradiance_sqrt(
    tiles: list[np.ndarray],
    irradiance_scale: float,
) -> list[np.ndarray]:
    """Encode linear diffuse irradiance tiles via sqrt(E / irradianceScale) into [0, 1]."""
    inv_scale = 1.0 / max(irradiance_scale, 1e-6)
    encoded: list[np.ndarray] = []
    for t in tiles:
        rgb = np.maximum(t[:, :, :3], 0.0) * inv_scale
        encoded.append(np.clip(np.sqrt(rgb), 0.0, 1.0).astype(np.float32))
    return encoded
