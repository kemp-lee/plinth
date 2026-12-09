"""Camera aiming, exact WebGL2 column-major P@V extraction, and NDC verification."""

from __future__ import annotations

import math
import bpy
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector


def create_aimed_camera(
    name: str,
    position: tuple[float, float, float],
    target: tuple[float, float, float],
    lens_mm: float,
    collection: bpy.types.Collection,
    sensor_width_mm: float = 36.0,
    clip_start: float = 0.05,
    clip_end: float = 25.0,
    sensor_fit: str = "HORIZONTAL",
) -> bpy.types.Object:
    cam_data = bpy.data.cameras.new(name)
    cam_data.type = "PERSP"
    cam_data.lens = lens_mm
    cam_data.sensor_width = sensor_width_mm
    cam_data.sensor_fit = sensor_fit
    cam_data.clip_start = clip_start
    cam_data.clip_end = clip_end

    cam_obj = bpy.data.objects.new(name, cam_data)
    cam_obj.location = Vector(position)
    direction = Vector(target) - Vector(position)
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    collection.objects.link(cam_obj)
    return cam_obj


def compute_projection_matrix(
    scene: bpy.types.Scene,
    cam_obj: bpy.types.Object,
    width: int,
    height: int,
) -> tuple[Matrix, list[float]]:
    """
    Compute exact Blender-to-WebGL2 clip-space matrix P @ V and flatten in
    column-major order for gl.uniformMatrix4fv(..., false, mat).
    """
    bpy.context.view_layer.update()
    depsgraph = bpy.context.evaluated_depsgraph_get()
    proj = cam_obj.calc_matrix_camera(
        depsgraph,
        x=width,
        y=height,
        scale_x=1.0,
        scale_y=1.0,
    )
    view = cam_obj.matrix_world.inverted()
    mvp = proj @ view
    col_major = [round(float(mvp[r][c]), 7) for c in range(4) for r in range(4)]
    return mvp, col_major


def project_point_topdown_uv(mvp: Matrix, pt: tuple[float, float, float]) -> tuple[float, float]:
    """Project a 3D world point to top-down UV in [0, 1] x [0, 1] (v=0 at top)."""
    clip = mvp @ Vector((pt[0], pt[1], pt[2], 1.0))
    w = clip.w if abs(clip.w) > 1e-12 else 1e-12
    ndc_x = clip.x / w
    ndc_y = clip.y / w
    return (ndc_x * 0.5 + 0.5, -ndc_y * 0.5 + 0.5)


def verify_camera_projection(
    scene: bpy.types.Scene,
    cam_obj: bpy.types.Object,
    mvp: Matrix,
    anchors: list[tuple[float, float, float]],
    width: int,
    height: int,
    tol: float = 1e-5,
) -> float:
    """Assert matrix projection matches Blender's world_to_camera_view within tol."""
    prev_w, prev_h = scene.render.resolution_x, scene.render.resolution_y
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    bpy.context.view_layer.update()

    worst = 0.0
    for pt in anchors:
        co = world_to_camera_view(scene, cam_obj, Vector(pt))
        u_mvp, v_top = project_point_topdown_uv(mvp, pt)
        v_bl = 1.0 - v_top
        err = max(abs(u_mvp - co.x), abs(v_bl - co.y))
        if err > worst:
            worst = err

    scene.render.resolution_x = prev_w
    scene.render.resolution_y = prev_h
    if worst >= tol:
        raise RuntimeError(f"Camera matrix projection parity failed: max error {worst:.3e} >= {tol}")
    return worst


def horizontal_fov_deg(cam_obj: bpy.types.Object) -> float:
    return round(math.degrees(cam_obj.data.angle_x), 3)


def projected_bbox_rect_topdown(
    mvp: Matrix,
    points: list[tuple[float, float, float]],
    width: int,
    height: int,
    pad_px: int = 12,
) -> tuple[list[float], tuple[int, int, int, int]]:
    """
    Project 3D points into top-down pixel-snapped screen rect [u, v, w, h] in [0, 1]
    and return both normalized rect and integer pixel bounds (x0, y0, x1, y1).
    """
    us: list[float] = []
    vs: list[float] = []
    for pt in points:
        u, v = project_point_topdown_uv(mvp, pt)
        us.append(u)
        vs.append(v)

    x0 = max(0, int(math.floor(min(us) * width)) - pad_px)
    y0 = max(0, int(math.floor(min(vs) * height)) - pad_px)
    x1 = min(width, int(math.ceil(max(us) * width)) + pad_px)
    y1 = min(height, int(math.ceil(max(vs) * height)) + pad_px)

    rect = [
        round(x0 / width, 7),
        round(y0 / height, 7),
        round((x1 - x0) / width, 7),
        round((y1 - y0) / height, 7),
    ]
    return rect, (x0, y0, x1, y1)
