"""Blender 5.2 LTS Cycles configuration, device cascade, and render helpers."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
import tempfile
import bpy


@dataclass(frozen=True)
class QualityPreset:
    name: str
    plate_samples: int
    bake_samples: int
    width: int
    height: int


QUALITY_PRESETS: dict[str, QualityPreset] = {
    "draft": QualityPreset("draft", plate_samples=32, bake_samples=16, width=1920, height=1080),
    "standard": QualityPreset("standard", plate_samples=128, bake_samples=64, width=1920, height=1080),
    "production": QualityPreset("production", plate_samples=256, bake_samples=128, width=1920, height=1080),
}


def ensure_node_tree(block) -> bpy.types.NodeTree:
    """Blender 5.x/6.0 safe accessor avoiding deprecation warnings on use_nodes."""
    if block.node_tree is None:
        block.use_nodes = True
    return block.node_tree


def reset_scene() -> bpy.types.Scene:
    """Clear default Blender scene completely and configure metric units."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    world = bpy.data.worlds.new("PlinthWorld")
    scene.world = world
    nt = ensure_node_tree(world)
    nt.nodes.clear()
    bg = nt.nodes.new("ShaderNodeBackground")
    bg.inputs["Color"].default_value = (0.04, 0.04, 0.042, 1.0)
    bg.inputs["Strength"].default_value = 0.25
    out = nt.nodes.new("ShaderNodeOutputWorld")
    nt.links.new(bg.outputs["Background"], out.inputs["Surface"])
    return scene


def configure_cycles(
    scene: bpy.types.Scene,
    quality: str = "standard",
    device_pref: str = "auto",
    seed: int = 42,
) -> tuple[QualityPreset, str]:
    """Configure Cycles engine, GPU device cascade (OPTIX->CUDA->HIP->METAL->CPU), and OIDN."""
    if quality not in QUALITY_PRESETS:
        raise ValueError(f"Unknown quality preset '{quality}'. Expected one of {list(QUALITY_PRESETS)}.")
    preset = QUALITY_PRESETS[quality]

    scene.render.engine = "CYCLES"
    scene.render.resolution_x = preset.width
    scene.render.resolution_y = preset.height
    scene.render.resolution_percentage = 100
    scene.render.pixel_aspect_x = 1.0
    scene.render.pixel_aspect_y = 1.0
    scene.render.use_border = False
    scene.render.use_crop_to_border = False

    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0

    cycles = scene.cycles
    cycles.samples = preset.plate_samples
    cycles.use_adaptive_sampling = True
    cycles.adaptive_threshold = 0.015
    cycles.seed = seed
    cycles.use_animated_seed = False
    cycles.max_bounces = 8
    cycles.diffuse_bounces = 4
    cycles.glossy_bounces = 4
    cycles.transmission_bounces = 4
    cycles.transparent_max_bounces = 4
    cycles.sample_clamp_direct = 0.0
    cycles.sample_clamp_indirect = 8.0

    selected_backend = _select_cycles_device(scene, device_pref)
    use_gpu = selected_backend != "CPU"

    cycles.use_denoising = True
    cycles.denoiser = "OPENIMAGEDENOISE"
    cycles.denoising_input_passes = "RGB_ALBEDO_NORMAL"
    if hasattr(cycles, "denoising_use_gpu"):
        cycles.denoising_use_gpu = use_gpu

    print(
        f"[cycles] quality={preset.name} ({preset.plate_samples}/{preset.bake_samples} spp) "
        f"backend={selected_backend} oidn_gpu={use_gpu} seed={seed}"
    )
    return preset, selected_backend


def _select_cycles_device(scene: bpy.types.Scene, device_pref: str) -> str:
    pref = device_pref.lower()
    if pref == "cpu":
        scene.cycles.device = "CPU"
        return "CPU"

    order = (
        ["OPTIX", "CUDA", "HIP", "METAL"]
        if pref == "auto"
        else [pref.upper()]
    )

    prefs = bpy.context.preferences.addons["cycles"].preferences
    for backend in order:
        try:
            prefs.compute_device_type = backend
            prefs.refresh_devices()
            gpu_found = False
            for dev in prefs.devices:
                if dev.type == backend:
                    dev.use = True
                    gpu_found = True
                else:
                    dev.use = False
            if gpu_found:
                scene.cycles.device = "GPU"
                return backend
        except Exception:
            continue

    scene.cycles.device = "CPU"
    return "CPU"


def render_beauty_webp(
    scene: bpy.types.Scene,
    cam_obj: bpy.types.Object,
    out_path: Path,
    samples: int,
    quality: int = 84,
    width: int | None = None,
    height: int | None = None,
) -> Path:
    """Render an AgX-tonemapped RGB WebP directly from Cycles."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    prev_cam = scene.camera
    prev_w, prev_h = scene.render.resolution_x, scene.render.resolution_y
    prev_samples = scene.cycles.samples

    scene.camera = cam_obj
    if width is not None:
        scene.render.resolution_x = width
    if height is not None:
        scene.render.resolution_y = height
    scene.cycles.samples = samples
    scene.render.use_border = False
    scene.render.use_crop_to_border = False
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0

    iset = scene.render.image_settings
    iset.file_format = "WEBP"
    iset.color_mode = "RGB"
    iset.quality = int(quality)
    iset.color_management = "FOLLOW_SCENE"
    scene.render.filepath = str(out_path)

    bpy.ops.render.render(write_still=True)

    scene.camera = prev_cam
    scene.render.resolution_x = prev_w
    scene.render.resolution_y = prev_h
    scene.cycles.samples = prev_samples
    return out_path


def render_beauty_temp_png(
    scene: bpy.types.Scene,
    cam_obj: bpy.types.Object,
    samples: int,
    border_topdown: tuple[float, float, float, float] | None = None,
    width: int | None = None,
    height: int | None = None,
) -> tuple[Path, tempfile.TemporaryDirectory]:
    """
    Render an AgX-tonemapped 8-bit PNG into a temporary directory so headless
    code can reload exact sRGB pixel values without touching empty Render Result.
    If border_topdown=(u, v, w, h) is given, Cycles renders only that border region.
    """
    tmp_dir = tempfile.TemporaryDirectory(prefix="plinth_render_")
    out_path = Path(tmp_dir.name) / "render.png"

    prev_cam = scene.camera
    prev_w, prev_h = scene.render.resolution_x, scene.render.resolution_y
    prev_samples = scene.cycles.samples
    prev_border = scene.render.use_border

    scene.camera = cam_obj
    if width is not None:
        scene.render.resolution_x = width
    if height is not None:
        scene.render.resolution_y = height
    scene.cycles.samples = samples
    scene.view_settings.view_transform = "AgX"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0
    scene.view_settings.gamma = 1.0

    if border_topdown is not None:
        u, v, w, h = border_topdown
        scene.render.use_border = True
        scene.render.use_crop_to_border = False
        scene.render.border_min_x = max(0.0, u)
        scene.render.border_max_x = min(1.0, u + w)
        # Blender border Y is bottom-up while manifest rects are top-down.
        scene.render.border_min_y = max(0.0, 1.0 - (v + h))
        scene.render.border_max_y = min(1.0, 1.0 - v)
    else:
        scene.render.use_border = False
        scene.render.use_crop_to_border = False

    iset = scene.render.image_settings
    iset.file_format = "PNG"
    iset.color_mode = "RGB"
    iset.color_depth = "8"
    iset.compression = 15
    iset.color_management = "FOLLOW_SCENE"
    scene.render.filepath = str(out_path)

    bpy.ops.render.render(write_still=True)

    scene.camera = prev_cam
    scene.render.resolution_x = prev_w
    scene.render.resolution_y = prev_h
    scene.cycles.samples = prev_samples
    scene.render.use_border = prev_border
    scene.render.use_crop_to_border = False
    return out_path, tmp_dir
