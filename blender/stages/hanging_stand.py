"""Series 01: 01-hanging-stand procedural scene & 6-pose Cycles irradiance/receiver baker."""

from __future__ import annotations

import math
from pathlib import Path
import shutil
import bmesh
import bpy
import numpy as np

from blender.core.atlas import (
    add_micro_grain,
    bilinear_resize,
    calibrate_irradiance_scale,
    encode_irradiance_sqrt,
    image_datablock_topdown,
    load_image_raw_topdown,
    pack_grid,
    save_webp_raw,
    verify_raw_webp_roundtrip,
)
from blender.core.camera import (
    compute_projection_matrix,
    create_aimed_camera,
    horizontal_fov_deg,
    project_point_topdown_uv,
    projected_bbox_rect_topdown,
    verify_camera_projection,
)
from blender.core.concrete import (
    add_beveled_box,
    add_bounce_enclosure,
    add_quad_mesh,
    create_concrete_floor_material,
    create_concrete_wall_material,
    create_matte_metal_material,
    create_simple_diffuse_material,
    export_triangulated_proxy,
)
from blender.core.cycles import (
    configure_cycles,
    ensure_node_tree,
    render_beauty_temp_png,
    render_beauty_webp,
    reset_scene,
)
from blender.core.lighting import SoftboxSpec, add_softbox_rig
from blender.core.paper_solver import PaperSolverPy
from blender.core.validation import (
    MAX_TRANSFER_BYTES,
    assert_finite_buffers,
    save_json_compact,
    save_manifest_with_budget,
)
from blender.stages.base import BakeOptions

SHEET_WIDTH_M = 0.104
FOLD_PITCH_M = 0.082
FOLD_COUNT = 6
ROWS_PER_FOLD = 24
SHEET_THICKNESS_M = 0.00020
CHANNELS = 7

# Explicit inner UV sub-rectangles (top-down [u0, v0, u1, v1]) inside each 256x768 pose tile
FRONT_IRRAD_RECT = [0.015625, 0.010417, 0.484375, 0.989583]
BACK_IRRAD_RECT = [0.515625, 0.010417, 0.984375, 0.989583]
PAPER_ALBEDO = (0.92, 0.915, 0.895)


def _stack_crown_z(x: float, y: float) -> float:
    """Subtle 0.25 mm natural paper-stack dome peaking at center (x=0, y=0.016)."""
    u = max(-1.0, min(1.0, x / (SHEET_WIDTH_M * 0.5)))
    v = max(-1.0, min(1.0, (y - 0.016) / (FOLD_PITCH_M * 0.5)))
    return 0.0520 + 0.00025 * (1.0 - 0.6 * u * u) * (1.0 - 0.7 * v * v)


def _build_rest_rows() -> tuple[np.ndarray, float, float]:
    """
    Build 145 cosine-clustered rows (Narain et al. 2013) aligned strictly to
    integer creases q in {0..6}, with a finite-radius 0.95 mm vertical drop
    at q in (5.0, 5.04] so outgoing & returning panels stay contact-free at rest.
    Returns (rows[145, 10], p0_y, p0_z).
    """
    p4_y, p4_z = -0.025, 0.05345
    p5_y, p5_z = p4_y + FOLD_PITCH_M, 0.05345
    p6_y, p6_z = p4_y, 0.05250

    # Hanging zigzag waypoints built strictly upward from p4 with exact pitch 0.082 m
    y_targets_up = [0.014, -0.004, 0.018, 0.006]  # p3, p2, p1, p0
    up_pts: list[tuple[float, float]] = [(p4_y, p4_z)]
    for ny in y_targets_up:
        py, pz = up_pts[-1]
        dy = ny - py
        dz = math.sqrt(max(1e-12, FOLD_PITCH_M * FOLD_PITCH_M - dy * dy))
        up_pts.append((ny, pz + dz))
    # Reverse to order p0 -> p1 -> p2 -> p3 -> p4
    waypoints = list(reversed(up_pts)) + [(p5_y, p5_z), (p6_y, p6_z)]

    half_w = SHEET_WIDTH_M * 0.5
    rows_list: list[list[float]] = []
    for f in range(FOLD_COUNT):
        y0, z0 = waypoints[f]
        y1, z1 = waypoints[f + 1]
        start_k = 0 if f == 0 else 1
        for k in range(start_k, ROWS_PER_FOLD + 1):
            u = k / ROWS_PER_FOLD
            t = 0.5 * (1.0 - math.cos(math.pi * u))
            q = f + t
            cy = y0 + (y1 - y0) * t
            cz = z0 + (z1 - z0) * t
            if f == 5 and t > 0.0:
                drop = min(1.0, t / 0.04)
                cz = p5_z - (p5_z - p6_z) * drop
            rows_list.append([q, -half_w, cy, cz, 0.0, cy, cz, half_w, cy, cz])

    rows = np.asarray(rows_list, dtype=np.float64)
    return rows, waypoints[0][0], waypoints[0][1]


def _build_stack_profiles() -> tuple[np.ndarray, list[list[float]]]:
    y_min, y_max = -0.025, -0.025 + FOLD_PITCH_M
    bed_ys = np.linspace(y_min, y_max, 33)
    bed = np.stack([bed_ys, [_stack_crown_z(0.0, float(y)) for y in bed_ys]], axis=1)

    top_ys = np.linspace(y_min, y_max, 41)
    half_w = SHEET_WIDTH_M * 0.5
    stock_top = [
        [round(_stack_crown_z(x, float(y)), 6) for y in top_ys]
        for x in (-half_w, 0.0, half_w)
    ]
    return bed, stock_top


def _create_stack_object(
    collection: bpy.types.Collection,
    bed_y0: float,
    bed_y1: float,
) -> bpy.types.Object:
    """Create the folded paper stack resting on top of the steel plinth (z=0.024..0.052)."""
    half_w = SHEET_WIDTH_M * 0.5
    z0 = 0.024
    nx, ny = 9, 17
    bm = bmesh.new()

    top_grid = []
    bot_grid = []
    for j in range(ny):
        ty = j / (ny - 1)
        y = bed_y0 + (bed_y1 - bed_y0) * ty
        t_row = []
        b_row = []
        for i in range(nx):
            tx = i / (nx - 1)
            x = -half_w + SHEET_WIDTH_M * tx
            t_row.append(bm.verts.new((x, y, _stack_crown_z(x, y))))
            b_row.append(bm.verts.new((x, y, z0)))
        top_grid.append(t_row)
        bot_grid.append(b_row)

    # Top & bottom faces
    for j in range(ny - 1):
        for i in range(nx - 1):
            bm.faces.new((top_grid[j][i], top_grid[j][i + 1], top_grid[j + 1][i + 1], top_grid[j + 1][i]))
            bm.faces.new((bot_grid[j][i], bot_grid[j + 1][i], bot_grid[j + 1][i + 1], bot_grid[j][i + 1]))

    # Front (j=0) and back (j=ny-1) walls
    for i in range(nx - 1):
        bm.faces.new((bot_grid[0][i], bot_grid[0][i + 1], top_grid[0][i + 1], top_grid[0][i]))
        bm.faces.new((bot_grid[ny - 1][i + 1], bot_grid[ny - 1][i], top_grid[ny - 1][i], top_grid[ny - 1][i + 1]))

    # Left (i=0) and right (i=nx-1) walls
    for j in range(ny - 1):
        bm.faces.new((bot_grid[j + 1][0], bot_grid[j][0], top_grid[j][0], top_grid[j + 1][0]))
        bm.faces.new((bot_grid[j][nx - 1], bot_grid[j + 1][nx - 1], top_grid[j + 1][nx - 1], top_grid[j][nx - 1]))

    bm.normal_update()
    mesh = bpy.data.meshes.new("FoldedPaperStack")
    bm.to_mesh(mesh)
    bm.free()

    mat = create_simple_diffuse_material("PaperStackStock", (0.87, 0.865, 0.845, 1.0), roughness=0.86)
    obj = bpy.data.objects.new("FoldedPaperStack", mesh)
    obj.data.materials.append(mat)
    collection.objects.link(obj)
    return obj


def _compute_thick_shell(pose_rows: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """
    Build (row_count, CHANNELS, 3) front and back offset surfaces matching
    @plinth/stage-runtime shell() outward normal convention:
    front normal = normalize(t_v x t_u) pointing toward -Y camera on hanging panels.
    """
    row_count = len(pose_rows)
    center = np.zeros((row_count, CHANNELS, 3), dtype=np.float64)
    for c in range(CHANNELS):
        t = c / (CHANNELS - 1)
        if t <= 0.5:
            u = t * 2.0
            center[:, c, :] = pose_rows[:, 0:3] * (1.0 - u) + pose_rows[:, 3:6] * u
        else:
            u = (t - 0.5) * 2.0
            center[:, c, :] = pose_rows[:, 3:6] * (1.0 - u) + pose_rows[:, 6:9] * u

    front = np.zeros_like(center)
    back = np.zeros_like(center)
    for r in range(row_count):
        r_up = max(0, r - 1)
        r_dn = min(row_count - 1, r + 1)
        for c in range(CHANNELS):
            c_l = max(0, c - 1)
            c_r = min(CHANNELS - 1, c + 1)
            a = center[r, c_r] - center[r, c_l]
            b = center[r_dn, c] - center[r_up, c]
            n = -np.cross(a, b)
            n_len = float(np.linalg.norm(n)) or 1.0
            n /= n_len
            front[r, c] = center[r, c] + (SHEET_THICKNESS_M * 0.25) * n
            back[r, c] = center[r, c] - (SHEET_THICKNESS_M * 0.75) * n
    return front, back


def _create_or_update_sheet_object(
    rows: np.ndarray,
    pose_rows: np.ndarray,
    collection: bpy.types.Collection,
    existing_obj: bpy.types.Object | None = None,
) -> bpy.types.Object:
    """
    Create or update the double-sided thickened accordion sheet with explicit
    outward normals and separated front/back UV islands matching FRONT_IRRAD_RECT
    and BACK_IRRAD_RECT (Blender UV y = 1 - v_topdown).
    """
    row_count = len(rows)
    front, back = _compute_thick_shell(pose_rows)
    flat_verts = np.concatenate([front.reshape(-1, 3), back.reshape(-1, 3)], axis=0)

    if existing_obj is not None:
        mesh = existing_obj.data
        mesh.vertices.foreach_set("co", flat_verts.astype(np.float32).ravel())
        mesh.update()
        return existing_obj

    vert_offset = row_count * CHANNELS
    faces: list[tuple[int, int, int, int]] = []
    # Front faces: loop (v00, v10, v11, v01) -> outward normal t_v x t_u (-Y on hanging panels)
    for r in range(row_count - 1):
        for c in range(CHANNELS - 1):
            v00 = r * CHANNELS + c
            v10 = (r + 1) * CHANNELS + c
            v11 = (r + 1) * CHANNELS + c + 1
            v01 = r * CHANNELS + c + 1
            faces.append((v00, v10, v11, v01))

    # Back faces: reversed winding -> outward normal +Y on hanging panels
    for r in range(row_count - 1):
        for c in range(CHANNELS - 1):
            v00 = vert_offset + r * CHANNELS + c
            v10 = vert_offset + (r + 1) * CHANNELS + c
            v11 = vert_offset + (r + 1) * CHANNELS + c + 1
            v01 = vert_offset + r * CHANNELS + c + 1
            faces.append((v00, v01, v11, v10))

    mesh = bpy.data.meshes.new("AccordionSheet")
    mesh.from_pydata([tuple(v) for v in flat_verts], [], faces)
    mesh.update()

    uv_layer = mesh.uv_layers.new(name="BakeUV")
    last_q = float(rows[-1, 0])
    fu0, fv0, fu1, fv1 = FRONT_IRRAD_RECT
    bu0, bv0, bu1, bv1 = BACK_IRRAD_RECT

    for poly in mesh.polygons:
        is_back = poly.vertices[0] >= vert_offset
        u0, v0, u1, v1 = (bu0, bv0, bu1, bv1) if is_back else (fu0, fv0, fu1, fv1)
        for loop_idx in poly.loop_indices:
            vi = mesh.loops[loop_idx].vertex_index
            local_vi = vi - vert_offset if is_back else vi
            r = local_vi // CHANNELS
            c = local_vi % CHANNELS
            st_x = c / (CHANNELS - 1)
            st_y = float(rows[r, 0]) / last_q
            u_tile = u0 + (u1 - u0) * st_x
            v_top = v0 + (v1 - v0) * st_y
            uv_layer.data[loop_idx].uv = (u_tile, 1.0 - v_top)

    for poly in mesh.polygons:
        poly.use_smooth = True
    mesh.update()

    obj = bpy.data.objects.new("AccordionSheet", mesh)
    collection.objects.link(obj)
    return obj


def _make_bake_diffuse_material(name: str, target_img: bpy.types.Image) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    nt = ensure_node_tree(mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfDiffuse")
    bsdf.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex = nt.nodes.new("ShaderNodeTexImage")
    tex.image = target_img
    nt.nodes.active = tex
    return mat


def _generate_edges_atlas(seed: int) -> np.ndarray:
    """
    Generate procedural 2x2 Nyquist-prefiltered stack edge strata atlas:
    row 0 = front exposed stack edge, row 1 = right exposed stack edge;
    col 0 = vertically band-limited (prefiltered), col 1 = sharp detailed strata.
    Each tile is 512x224 + 8px repeat-clamp gutter -> 1056x480 RGB float32 [0, 1].
    """
    rng = np.random.default_rng(seed)
    th, tw = 224, 512
    strata = 30

    def make_side(base_tone: float, contrast: float, seed_shift: float) -> tuple[np.ndarray, np.ndarray]:
        ys = np.linspace(0.0, 1.0, th, dtype=np.float32)
        xs = np.linspace(0.0, 1.0, tw, dtype=np.float32)
        # Layered sheet wave + per-sheet tone jitter
        sheet_idx = np.clip((ys * strata).astype(np.int32), 0, strata - 1)
        sheet_jitter = rng.uniform(-0.025, 0.025, size=strata).astype(np.float32)
        phase = ys * strata * 2.0 * math.pi + seed_shift
        grooves = 0.5 + 0.5 * np.cos(phase)
        groove_shadow = np.power(grooves, 0.42)

        # Gentle vertical ambient occlusion near bottom of stack resting on black plinth
        ao = 0.87 + 0.13 * (1.0 - np.power(ys, 1.5))
        fiber = rng.normal(0.0, 0.008, size=(th, tw)).astype(np.float32)
        horiz_grad = 0.96 + 0.04 * np.cos((xs - 0.5) * math.pi)

        lum = (base_tone + sheet_jitter[sheet_idx] - contrast * (1.0 - groove_shadow))[:, None]
        lum = np.clip(lum * ao[:, None] * horiz_grad[None, :] + fiber, 0.0, 1.0)

        detailed = np.stack([lum * 1.0, lum * 0.994, lum * 0.972], axis=2).astype(np.float32)

        # Vertically band-limited version via separable box filter across ~1.5 sheet heights
        k_size = max(5, int(round(th / strata * 1.6)) | 1)
        pad = k_size // 2
        padded = np.pad(detailed, ((pad, pad), (0, 0), (0, 0)), mode="edge")
        cumsum = np.cumsum(padded, axis=0)
        cumsum = np.concatenate([np.zeros((1, tw, 3), dtype=np.float32), cumsum], axis=0)
        averaged = (cumsum[k_size:] - cumsum[:-k_size]) / float(k_size)
        return averaged.astype(np.float32), detailed

    front_avg, front_det = make_side(0.84, 0.14, 0.0)
    side_avg, side_det = make_side(0.76, 0.11, 0.8)
    return pack_grid([front_avg, front_det, side_avg, side_det], cols=2, rows=2, gutter_px=8)


def _physics_config_dict() -> dict:
    return {
        "solver": "inextensible-chain",
        "boundaryMode": "clamped-pinned",
        "fixedSubstepS": round(1.0 / 120.0, 10),
        "gravityMps2": 9.81,
        "sheetWidthM": SHEET_WIDTH_M,
        "foldCount": FOLD_COUNT,
        "foldPitchM": FOLD_PITCH_M,
        "totalArcLengthM": round(FOLD_PITCH_M * FOLD_COUNT, 6),
        "thicknessOffsetBias": {"front": 0.25, "back": -0.75},
        "nodesQ": [
            0.14, 0.55, 1.0, 1.48, 2.0, 2.48, 3.0, 3.4, 3.74,
            4.0, 4.25, 4.56, 4.84, 5.0, 5.24, 5.5, 5.76, 6.0,
        ],
        "creaseQs": [1.0, 2.0, 3.0, 4.0, 5.0],
        "clampEndQ": 0.14,
        "flexZone": {
            "startQ": 0.14,
            "endQ": 5.95,
            "creaseRadiusM": 0.0011,
            "panelRadiusM": 0.012,
        },
        "stiffness": {
            "refGsm": 160,
            "exponent": 2.6,
            "rootNmPerRad": 0.032,
            "creaseNmPerRad": 0.0018,
            "panelNmMPerRad": 0.00026,
            "rootDamping": 0.00062,
            "creaseDamping": 0.000072,
            "panelDamping": 0.00021,
            "linearAirDrag": 3.8,
            "maxAngularVelRadS": 14.0,
        },
        "torsionXpbd": {
            "mode": "clamped-envelope",
            "inertia": 0.0000036,
            "stiffness": 0.027,
            "damping": 0.00048,
            "compliance": 0.00002,
            "fadeInRange": [0.14, 1.35],
            "fadeOutRange": [5.95, 1.15],
            "gripTorqueScale": 0.016,
        },
        "drag": {
            "qRange": [0.35, 5.85],
            "springStiffness": 11.5,
            "springDamping": 0.08,
            "maxForceN": 0.42,
            "maxDeltaY": [-0.11, 0.08],
            "maxDeltaZ": [-0.04, 0.13],
            "pxToMeterClamp": [0.00042, 0.0011],
            "screenAxes": [[0.84, 0.2], [0.0, -1.0]],
        },
        "breeze": {
            "defaultEnabled": False,
            "amplitudeN": 0.0011,
            "frequenciesRadS": [1.83, 3.13],
            "weights": [0.65, 0.35],
            "phaseRad": 0.7,
            "attenuationLinkCount": 10,
        },
        "contact": {
            "floorClearanceM": 0.00022,
            "offBedFloorM": 0.00011,
            "reliefBiasM": 0.000006,
            "selfClearanceM": 0.000225,
            "regionRangeQ": [3.65, 6.0],
            "selfPairsQ": [
                [4.012, 4.992, 5.008, 5.988, 1],
                [5.008, 5.988, 4.012, 4.992, -1],
            ],
            "minPairDeltaQ": 0.045,
            "frictionMu": 0.34,
            "triggerGapM": -0.000003,
            "maxPushM": 0.0025,
            "pushSlopM": 0.000012,
            "maxIterations": 10,
            "backtrackTriggerGapM": -0.000007,
            "backtrackSteps": 8,
            "wallPlaneY": None,
        },
        "sleep": {
            "angularVelEps": 0.00035,
            "twistVelEps": 0.00035,
            "cornerVelEps": 0.00001,
            "positionDriftEpsM": 0.000004,
            "settleDurationS": 0.28,
        },
    }


def _generate_six_poses(rows: np.ndarray, bed: np.ndarray, phys_cfg: dict) -> list[np.ndarray]:
    """Generate 6 physically admissible hysteresis poses via PaperSolverPy."""
    solver = PaperSolverPy(rows, bed, phys_cfg)
    h = float(phys_cfg["fixedSubstepS"])
    poses: list[np.ndarray] = []

    def record(label: str) -> None:
        len_err = solver.max_link_length_error_m()
        pen = solver.max_penetration_m()
        print(f"[pose] {label:<10} max_len_err={len_err:.2e} m  max_pen={pen:.2e} m")
        if len_err >= 1e-12:
            raise RuntimeError(f"Pose '{label}' violated inextensibility: {len_err:.3e} m")
        if pen >= 5e-5:
            raise RuntimeError(f"Pose '{label}' violated penetration gate: {pen:.3e} m")
        poses.append(solver.evaluate_pose_rows())

    # Pose 0: Rest equilibrium
    record("0:rest")

    # Pose 1: Gentle forward-upward pull
    y0, z0 = solver.grab(2.4)
    for s in range(45):
        f = (s + 1) / 45.0
        solver.target(y0 - 0.022 * f, z0 + 0.012 * f)
        solver.step(h)
    record("1:pull_low")

    # Pose 2: Mid pull
    for s in range(50):
        f = (s + 1) / 50.0
        solver.target(y0 - 0.022 - 0.020 * f, z0 + 0.012 + 0.012 * f)
        solver.step(h)
    record("2:pull_mid")

    # Pose 3: Peak lifted lower-mid fold
    y1, z1 = solver.grab(3.3)
    for s in range(55):
        f = (s + 1) / 55.0
        solver.target(y1 - 0.036 * f, z1 + 0.030 * f)
        solver.step(h)
    record("3:pull_peak")

    # Pose 4: Unloading return hysteresis branch
    solver.release()
    for _ in range(28):
        solver.step(h)
    record("4:return")

    # Pose 5: Gentle inward push from rest
    solver.reset()
    y2, z2 = solver.grab(2.3)
    for s in range(45):
        f = (s + 1) / 45.0
        solver.target(y2 + 0.020 * f, z2 - 0.006 * f)
        solver.step(h)
    record("5:push_in")

    return poses


def _build_slots_manifest() -> list[dict]:
    aspect = round(SHEET_WIDTH_M / FOLD_PITCH_M, 4)
    demo_cycle = ["swiss-grid", "geo-poster", "color-chart", "swiss-grid", "geo-poster", "color-chart"]
    default_photos = {
        "front-3": "assets/artwork/panel-courtyard.webp",
        "front-5": "assets/artwork/panel-stone.webp",
    }
    slots: list[dict] = []
    for i in range(FOLD_COUNT):
        col = i % 2
        row = i // 2
        slot_id = f"front-{i + 1}"
        demo_preset: dict = {
            "kind": demo_cycle[i],
            "variant": i + 1,
            "seed": 101 + i,
        }
        if slot_id in default_photos:
            demo_preset["imagePath"] = default_photos[slot_id]
        slots.append(
            {
                "id": slot_id,
                "label": f"Front Panel {i + 1}",
                "face": "front",
                "aspectRatio": aspect,
                "physicalSizeM": [SHEET_WIDTH_M, FOLD_PITCH_M],
                "atlas": {
                    "group": "front",
                    "tileSizePx": [1024, 808],
                    "gutterPx": 16,
                    "gridPos": [col, row],
                    "gridShape": [2, 3],
                },
                "uvMapping": {"qRange": [i, i + 1], "flipU": False, "flipV": False},
                "defaultFit": "cover",
                "defaultMargin": 0.0,
                "defaultDemoPreset": demo_preset,
            }
        )
    for i in range(FOLD_COUNT):
        col = i % 2
        row = i // 2
        slots.append(
            {
                "id": f"back-{i + 1}",
                "label": f"Back Panel {i + 1}",
                "face": "back",
                "aspectRatio": aspect,
                "physicalSizeM": [SHEET_WIDTH_M, FOLD_PITCH_M],
                "atlas": {
                    "group": "back",
                    "tileSizePx": [1024, 808],
                    "gutterPx": 16,
                    "gridPos": [col, row],
                    "gridShape": [2, 3],
                },
                "uvMapping": {"qRange": [i, i + 1], "flipU": True, "flipV": False},
                "defaultFit": "cover",
                "defaultMargin": 0.0,
                "defaultDemoPreset": {
                    "kind": "blank-stock",
                    "variant": 0,
                    "seed": 201 + i,
                },
            }
        )
    return slots


def bake_hanging_stand(opts: BakeOptions) -> dict:
    """Execute the full 9-step Cycles bake pipeline for 01-hanging-stand."""
    scene = reset_scene()
    preset, _backend = configure_cycles(scene, opts.quality, opts.device, opts.seed)
    verify_raw_webp_roundtrip()

    col = scene.collection
    assets_dir = opts.out_dir / "assets"
    rig_dir = opts.out_dir / "rig"
    assets_dir.mkdir(parents=True, exist_ok=True)
    rig_dir.mkdir(parents=True, exist_ok=True)

    # 1. Concrete gallery corner + enclosed bounce walls
    wall_mat = create_concrete_wall_material(
        "GalleryCornerWall",
        panel_w=1.12,
        panel_h=0.56,
        z_offset=0.04,
        cone_radius=0.015,
        base_light=(0.35, 0.354, 0.348, 1.0),
        base_dark=(0.21, 0.214, 0.208, 1.0),
        vertical_seams=True,
        lower_scuff=True,
    )
    floor_mat = create_concrete_floor_material(
        "GalleryCornerFloor",
        base_light=(0.43, 0.434, 0.428, 1.0),
        base_dark=(0.31, 0.314, 0.308, 1.0),
    )
    back_wall = add_quad_mesh(
        "GalleryBackWall",
        [(-2.5, 0.58, 0.0), (2.5, 0.58, 0.0), (2.5, 0.58, 2.8), (-2.5, 0.58, 2.8)],
        wall_mat,
        col,
    )
    floor_slab = add_quad_mesh(
        "GalleryFloorSlab",
        [(-2.5, -3.4, 0.0), (2.5, -3.4, 0.0), (2.5, 0.58, 0.0), (-2.5, 0.58, 0.0)],
        floor_mat,
        col,
    )
    add_bounce_enclosure(col, -2.3, 2.4, -3.4, 0.58, 0.0, 2.6, skip_sides={"floor"})

    # 2. 3-softbox gallery lighting (balanced for mid-grey architectural concrete)
    light_specs = [
        SoftboxSpec("key-left", (-1.35, -0.95, 1.85), (0.0, 0.02, 0.20), 1.8, 1.4, 38.0, (1.0, 0.992, 0.98), 115.0),
        SoftboxSpec("fill-right", (1.45, -1.25, 1.55), (0.0, 0.02, 0.20), 2.0, 1.6, 18.0, (0.965, 0.982, 1.0), 125.0),
        SoftboxSpec("kicker-top", (0.15, 0.35, 2.25), (0.0, 0.02, 0.20), 1.6, 1.2, 15.0, (1.0, 1.0, 1.0), 110.0),
    ]
    _, proxy_lights = add_softbox_rig(light_specs, col)

    # 3. Sheet rest rows, crowned stack, and matte black steel stand
    rows, p0_y, p0_z = _build_rest_rows()
    bed, stock_top = _build_stack_profiles()
    phys_cfg = _physics_config_dict()
    poses = _generate_six_poses(rows, bed, phys_cfg)

    steel_mat = create_matte_metal_material(
        "StandMatteBlackSteel",
        base_color=(0.018, 0.019, 0.021, 1.0),
        metallic=0.68,
        roughness_min=0.42,
        roughness_max=0.50,
    )
    stand_parts: list[tuple[str, bpy.types.Object]] = []

    skirt = add_beveled_box("Stand_Skirt", (0.010, 0.015, 0.003), (0.168, 0.124, 0.006), 0.0008, 2, steel_mat, col)
    base_plate = add_beveled_box("Stand_Base", (0.010, 0.015, 0.015), (0.178, 0.134, 0.018), 0.0014, 3, steel_mat, col)

    post_h = (p0_z + 0.0095) - 0.024
    post = add_beveled_box(
        "Stand_Post",
        (0.075, p0_y, 0.024 + post_h * 0.5),
        (0.0095, 0.0095, post_h),
        0.0007,
        2,
        steel_mat,
        col,
    )
    arm_len = 0.080 - (-0.056)
    arm = add_beveled_box(
        "Stand_TopArm",
        ((-0.056 + 0.080) * 0.5, p0_y, p0_z + 0.005),
        (arm_len, 0.0095, 0.0095),
        0.0007,
        2,
        steel_mat,
        col,
    )
    clamp_bar = add_beveled_box(
        "Stand_Clamp",
        (0.0, p0_y, p0_z - 0.001),
        (0.108, 0.011, 0.0055),
        0.0006,
        2,
        steel_mat,
        col,
    )
    stand_parts.extend(
        [
            ("stand-skirt", skirt),
            ("stand-base", base_plate),
            ("stand-post", post),
            ("stand-arm", arm),
            ("stand-clamp", clamp_bar),
        ]
    )

    bed_y0, bed_y1 = float(bed[0, 0]), float(bed[-1, 0])
    _create_stack_object(col, bed_y0, bed_y1)

    sheet_obj = _create_or_update_sheet_object(rows, poses[0], col)

    # 4. Cameras & projection matrix parity check
    cam_pos = (0.37, -0.96, 0.42)
    cam_target = (0.008, 0.015, 0.185)
    hero_cam = create_aimed_camera("HeroCamera", cam_pos, cam_target, 45.0, col, clip_start=0.05, clip_end=25.0)
    wide_cam = create_aimed_camera("WideCamera", cam_pos, cam_target, 28.0, col, clip_start=0.05, clip_end=25.0)

    hero_mvp, hero_proj = compute_projection_matrix(scene, hero_cam, preset.width, preset.height)
    wide_mvp, wide_proj = compute_projection_matrix(scene, wide_cam, preset.width, preset.height)

    anchors = [
        (0.0, p0_y, p0_z),
        (0.0, 0.016, 0.052),
        (-0.052, -0.025, 0.024),
        (0.075, p0_y, 0.20),
    ]
    hero_err = verify_camera_projection(scene, hero_cam, hero_mvp, anchors, preset.width, preset.height)
    wide_err = verify_camera_projection(scene, wide_cam, wide_mvp, anchors, preset.width, preset.height)
    print(f"[camera] NDC parity err hero={hero_err:.2e} wide={wide_err:.2e}")

    # Compute screen rects for clean stack area and receiver crop
    half_w = SHEET_WIDTH_M * 0.5
    stack_corners = [
        (x, y, z)
        for x in (-half_w, half_w)
        for y in (bed_y0, bed_y1)
        for z in (0.024, 0.053)
    ]
    clean_rect, clean_px = projected_bbox_rect_topdown(hero_mvp, stack_corners, preset.width, preset.height, pad_px=42)
    top_corners = [
        (x, y, 0.0523)
        for x in (-half_w, half_w)
        for y in (bed_y0, bed_y1)
    ]
    active_rect, active_px = projected_bbox_rect_topdown(hero_mvp, top_corners, preset.width, preset.height, pad_px=14)

    # 5. Render beauty plates (studio.webp & room.webp with sheet completely hidden)
    sheet_obj.hide_render = True
    print("[render] Rendering studio.webp (Hero, sheet hidden)...")
    studio_tmp, studio_tmp_dir = render_beauty_temp_png(scene, hero_cam, preset.plate_samples)
    try:
        studio_rgb = add_micro_grain(load_image_raw_topdown(studio_tmp), strength=0.0085, seed=101)
        save_webp_raw(studio_rgb, assets_dir / "studio.webp", quality=88)

        # Crop unshadowed.webp directly from studio_rgb
        cx0, cy0, cx1, cy1 = clean_px
        clean_crop = bilinear_resize(studio_rgb[cy0:cy1, cx0:cx1, :], 256, 512)
        save_webp_raw(clean_crop, assets_dir / "unshadowed.webp", quality=88)
    finally:
        studio_tmp_dir.cleanup()

    print("[render] Rendering room.webp (Wide, sheet hidden)...")
    room_tmp, room_tmp_dir = render_beauty_temp_png(scene, wide_cam, preset.plate_samples)
    try:
        room_rgb = add_micro_grain(load_image_raw_topdown(room_tmp), strength=0.008, seed=102)
        save_webp_raw(room_rgb, assets_dir / "room.webp", quality=84)
    finally:
        room_tmp_dir.cleanup()

    # 6. Render pose-0 neutral white sheet beauty for AgX calibration & visual debug
    sheet_obj.hide_render = False
    sheet_obj.visible_camera = True
    sheet_obj.visible_shadow = True
    sheet_obj.visible_diffuse = True
    beauty_paper_mat = create_simple_diffuse_material(
        "NeutralPaperBeauty",
        (PAPER_ALBEDO[0], PAPER_ALBEDO[1], PAPER_ALBEDO[2], 1.0),
        roughness=0.86,
    )
    sheet_obj.data.materials.clear()
    sheet_obj.data.materials.append(beauty_paper_mat)
    _create_or_update_sheet_object(rows, poses[0], col, existing_obj=sheet_obj)

    print("[render] Rendering pose-0 neutral white sheet beauty for RMSE calibration...")
    p0_tmp, p0_tmp_dir = render_beauty_temp_png(scene, hero_cam, max(32, preset.plate_samples // 2))
    try:
        pose0_beauty_rgb = load_image_raw_topdown(p0_tmp)
        if opts.debug_dir is not None:
            opts.debug_dir.mkdir(parents=True, exist_ok=True)
            save_webp_raw(pose0_beauty_rgb, opts.debug_dir / "01-pose0-beauty.webp", quality=88)
    finally:
        p0_tmp_dir.cleanup()

    # 7. Render 6-pose receiver shadow crops (border-cropped Cycles render for speed)
    print("[render] Rendering 6-pose receivers.webp border crops...")
    sheet_obj.visible_camera = False
    sheet_obj.visible_shadow = True
    sheet_obj.visible_diffuse = True
    ax0, ay0, ax1, ay1 = active_px
    receiver_tiles: list[np.ndarray] = []
    for p_idx, pose_rows in enumerate(poses):
        _create_or_update_sheet_object(rows, pose_rows, col, existing_obj=sheet_obj)
        r_tmp, r_tmp_dir = render_beauty_temp_png(
            scene,
            hero_cam,
            preset.bake_samples,
            border_topdown=(active_rect[0], active_rect[1], active_rect[2], active_rect[3]),
        )
        try:
            full_border = load_image_raw_topdown(r_tmp)
            crop = full_border[ay0:ay1, ax0:ax1, :]
            receiver_tiles.append(bilinear_resize(crop, 144, 360))
        finally:
            r_tmp_dir.cleanup()
        print(f"         receiver pose {p_idx + 1}/6 done")

    receivers_atlas = pack_grid(receiver_tiles, cols=3, rows=2, gutter_px=8)
    save_webp_raw(receivers_atlas, assets_dir / "receivers.webp", quality=88)

    # 8. Bake 6-pose linear DIFFUSE (Direct + Indirect, Color OFF) irradiance atlas
    print("[bake]   Baking 6-pose linear DIFFUSE irradiance atlas (baked.webp)...")
    sheet_obj.visible_camera = True
    sheet_obj.visible_shadow = True
    sheet_obj.visible_diffuse = True
    bake_w, bake_h = 256, 768
    bake_img = bpy.data.images.new("PoseIrradBake", width=bake_w, height=bake_h, alpha=True, float_buffer=True)
    bake_img.colorspace_settings.name = "Linear Rec.709"
    bake_mat = _make_bake_diffuse_material("SheetBakeDiffuse", bake_img)
    sheet_obj.data.materials.clear()
    sheet_obj.data.materials.append(bake_mat)

    scene.cycles.samples = preset.bake_samples
    scene.render.use_border = False
    scene.render.bake.use_selected_to_active = False
    scene.render.bake.margin = 4

    bpy.ops.object.select_all(action="DESELECT")
    bpy.context.view_layer.objects.active = sheet_obj
    sheet_obj.select_set(True)

    irrad_tiles_linear: list[np.ndarray] = []
    for p_idx, pose_rows in enumerate(poses):
        _create_or_update_sheet_object(rows, pose_rows, col, existing_obj=sheet_obj)
        bpy.ops.object.bake(
            type="DIFFUSE",
            pass_filter={"DIRECT", "INDIRECT"},
            width=bake_w,
            height=bake_h,
            margin=4,
            use_clear=True,
        )
        tile_rgba = image_datablock_topdown(bake_img)
        irrad_tiles_linear.append(tile_rgba[:, :, :3].copy())
        print(f"         irradiance pose {p_idx + 1}/6 mean={float(tile_rgba[:, :, :3].mean()):.4f}")

    bpy.data.images.remove(bake_img)

    # Sample interior hanging panel centers on pose 0 for AgX calibration RMSE
    irrad_samples: list[np.ndarray] = []
    beauty_samples: list[np.ndarray] = []
    last_q = float(rows[-1, 0])
    fu0, fv0, fu1, fv1 = FRONT_IRRAD_RECT
    p0_tile = irrad_tiles_linear[0]
    for r in range(8, 85, 3):
        q_val = float(rows[r, 0])
        if abs(q_val - round(q_val)) < 0.12:
            continue
        cx, cy, cz = float(poses[0][r, 3]), float(poses[0][r, 4]), float(poses[0][r, 5])
        u_sc, v_sc = project_point_topdown_uv(hero_mvp, (cx, cy, cz))
        px_x = int(round(u_sc * (preset.width - 1)))
        px_y = int(round(v_sc * (preset.height - 1)))
        if 0 <= px_x < preset.width and 0 <= px_y < preset.height:
            u_t = fu0 + (fu1 - fu0) * 0.5
            v_t = fv0 + (fv1 - fv0) * (q_val / last_q)
            bx = int(round(u_t * (bake_w - 1)))
            by = int(round(v_t * (bake_h - 1)))
            irrad_samples.append(p0_tile[by, bx])
            beauty_samples.append(pose0_beauty_rgb[px_y, px_x])

    irrad_scale, pose0_rmse = calibrate_irradiance_scale(
        irrad_tiles_linear,
        np.asarray(irrad_samples, dtype=np.float32),
        np.asarray(beauty_samples, dtype=np.float32),
        paper_albedo=PAPER_ALBEDO,
    )
    print(f"[calib]  irradianceScale={irrad_scale:.5f}  pose0_AgX_RMSE={pose0_rmse:.5f}")

    encoded_tiles = encode_irradiance_sqrt(irrad_tiles_linear, irrad_scale)
    baked_atlas = pack_grid(encoded_tiles, cols=3, rows=2, gutter_px=0)
    save_webp_raw(baked_atlas, assets_dir / "baked.webp", quality=89)

    # 9. Procedural Nyquist edges atlas
    edges_atlas = _generate_edges_atlas(opts.seed)
    save_webp_raw(edges_atlas, assets_dir / "edges.webp", quality=89)

    assert_finite_buffers(
        {
            "baked_atlas": baked_atlas,
            "receivers_atlas": receivers_atlas,
            "edges_atlas": edges_atlas,
        }
    )

    # Export rig/model.json
    studio_meshes = [
        export_triangulated_proxy(floor_slab, "gallery-floor", "room"),
        export_triangulated_proxy(back_wall, "gallery-wall", "room"),
    ]
    for mesh_id, obj in stand_parts:
        studio_meshes.append(export_triangulated_proxy(obj, mesh_id, "fixture"))

    rig_model = {
        "schemaVersion": "1.0.0",
        "projection": hero_proj,
        "roomProjection": wide_proj,
        "cameraPos": [round(c, 6) for c in cam_pos],
        "studioMeshes": studio_meshes,
        "rows": [[round(float(v), 6) for v in row] for row in rows],
        "bed": [[round(float(v), 6) for v in pt] for pt in bed],
        "stockTop": stock_top,
        "poses": [
            [[round(float(v), 5) for v in row] for row in pose_arr]
            for pose_arr in poses
        ],
    }
    save_json_compact(rig_model, rig_dir / "model.json")

    manifest = {
        "schemaVersion": "1.0.0",
        "id": "01-hanging-stand",
        "seriesIndex": 1,
        "title": "Hanging Stand",
        "subtitle": "Concrete gallery corner with matte black steel stand & 6-panel accordion sheet",
        "kind": "folded-strip",
        "units": "meters",
        "upAxis": "Z",
        "handedness": "right",
        "capabilities": {
            "paperWeight": True,
            "breeze": True,
            "glassGlare": False,
            "pointerDrag": True,
            "pointerParallax": False,
            "frontBackArtwork": True,
            "batchUpload": True,
            "stripSplit": True,
        },
        "budget": {
            "maxTransferBytes": MAX_TRANSFER_BYTES,
            "measuredBytes": 0,
            "assetBreakdown": {},
        },
        "assets": {
            "rig": "rig/model.json",
            "studioPlate": {"path": "assets/studio.webp", "width": preset.width, "height": preset.height, "colorSpace": "srgb"},
            "roomPlate": {"path": "assets/room.webp", "width": preset.width, "height": preset.height, "colorSpace": "srgb"},
            "unshadowedPlate": {"path": "assets/unshadowed.webp", "width": 512, "height": 256, "colorSpace": "srgb"},
            "receiverAtlas": {
                "path": "assets/receivers.webp",
                "width": int(receivers_atlas.shape[1]),
                "height": int(receivers_atlas.shape[0]),
                "colorSpace": "srgb",
                "grid": [3, 2],
                "tileSize": [360, 144],
                "gutterPx": 8,
            },
            "irradiance": {
                "path": "assets/baked.webp",
                "width": int(baked_atlas.shape[1]),
                "height": int(baked_atlas.shape[0]),
                "colorSpace": "linear-sqrt",
                "grid": [3, 2],
                "tileSize": [bake_w, bake_h],
                "gutterPx": 0,
            },
            "edgeAtlas": {
                "path": "assets/edges.webp",
                "width": int(edges_atlas.shape[1]),
                "height": int(edges_atlas.shape[0]),
                "colorSpace": "srgb",
                "grid": [2, 2],
                "tileSize": [512, 224],
                "gutterPx": 8,
            },
        },
        "camera": {
            "baseAspect": round(preset.width / preset.height, 7),
            "heroFovDeg": horizontal_fov_deg(hero_cam),
            "wideFovDeg": horizontal_fov_deg(wide_cam),
            "position": [round(c, 5) for c in cam_pos],
            "target": [round(c, 5) for c in cam_target],
            "clipNear": 0.05,
            "clipFar": 25.0,
            "sensorFit": "HORIZONTAL",
            "defaultPreset": "hero",
            "presets": {
                "wide": {"label": "Wide", "zoom": 0.72, "pan": [0.0, 0.0], "plateSource": "room"},
                "hero": {
                    "label": "Hero",
                    "zoom": 1.0,
                    "pan": [0.0, 0.0],
                    "plateSource": "studio",
                    "aspectOverrides": {"4:5": {"zoom": 1.12, "pan": [0.0, -0.02]}},
                },
                "detail": {"label": "Detail", "zoom": 1.55, "pan": [0.0, 0.04], "plateSource": "studio"},
            },
        },
        "lighting": {
            "mode": "pose-space",
            "irradianceScale": irrad_scale,
            "viewTransform": "agx",
            "exposureEV": 0.0,
            "proxyLights": proxy_lights,
            "poseSpace": {
                "poseCount": 6,
                "foldCount": FOLD_COUNT,
                "railSampleQs": [i * 0.5 for i in range(13)],
                "zones": [
                    {"rangeIndices": [0, 5], "blendRangeQ": [0.5, 2.4]},
                    {"rangeIndices": [2, 7], "blendRangeQ": [2.0, 3.8]},
                    {"rangeIndices": [5, 10], "blendRangeQ": [3.6, 4.8]},
                    {"rangeIndices": [7, 12], "blendRangeQ": [4.0, 5.2]},
                ],
                "softmax": {"minVarianceM2": 2.5e-8, "relativeScale": 0.10},
                "visibility": {
                    "normalBiasM": 3.5e-5,
                    "minDistanceM": 4.5e-5,
                    "selfExcludeMarginQ": 0.018,
                    "ambientFloor": 0.035,
                },
                "residualSheet": {
                    "expGain": 1.45,
                    "expMin": -0.55,
                    "expMax": 0.65,
                    "addGain": 0.032,
                    "minShade": 0.002,
                },
                "residualReceiver": {
                    "expGain": 1.20,
                    "expMin": -0.50,
                    "expMax": 0.60,
                    "addGain": 0.055,
                    "maxOverFree": 1.05,
                },
                "irradianceUvPadding": {
                    "frontRect": FRONT_IRRAD_RECT,
                    "backRect": BACK_IRRAD_RECT,
                },
            },
        },
        "receiver": {
            "cleanRect": clean_rect,
            "activeRect": active_rect,
            "bounds": [round(bed_y0, 5), round(bed_y1, 5), 0.024, 0.0525],
            "edgeAtlas": {
                "strataCount": 30,
                "nyquistStart": 0.23,
                "nyquistEnd": 0.55,
                "tilePx": [512, 224],
                "gutterPx": 8,
            },
        },
        "paper": {
            "defaultGsm": 160,
            "minGsm": 60,
            "maxGsm": 300,
            "thicknessAtDefaultGsmM": SHEET_THICKNESS_M,
            "caliperExponent": 1.0,
            "albedoLinear": list(PAPER_ALBEDO),
            "backfaceAlbedoLinear": [0.86, 0.855, 0.835],
            "rimAlbedoLinear": [0.82, 0.81, 0.785],
            "specBase": 0.0015,
            "specShadeScale": 0.0045,
            "specFresnelStrength": 0.045,
            "specFresnelPower": 4.0,
        },
        "physics": phys_cfg,
        "slots": _build_slots_manifest(),
        "demoSequence": {
            "durationS": 5.5,
            "fps": 60,
            "keyframes": [
                {"t": 0.0, "action": "rest"},
                {"t": 0.35, "action": "grab", "q": 2.4, "across": 0.35},
                {"t": 1.75, "action": "target", "dy": -0.040, "dz": 0.024},
                {"t": 2.55, "action": "target", "dy": -0.018, "dz": 0.012},
                {"t": 2.80, "action": "release"},
                {"t": 5.5, "action": "settle"},
            ],
        },
        "fallback2d": {"mode": "strip-quads"},
    }

    save_manifest_with_budget(manifest, opts.out_dir, allow_oversize=opts.allow_oversize)
    if opts.debug_dir is not None:
        shutil.copy2(assets_dir / "studio.webp", opts.debug_dir / "01-studio.webp")
    return manifest
