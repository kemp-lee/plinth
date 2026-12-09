"""Procedural architectural concrete, troweled floor, and matte metal shaders (Blender 5.2)."""

from __future__ import annotations

import math
import bmesh
import bpy
from mathutils import Vector

from blender.core.cycles import ensure_node_tree


def _mix_rgba(nt: bpy.types.NodeTree, factor, col_a, col_b, blend_type: str = "MIX"):
    node = nt.nodes.new("ShaderNodeMix")
    node.data_type = "RGBA"
    node.blend_type = blend_type
    node.clamp_factor = True
    if isinstance(factor, (int, float)):
        node.inputs[0].default_value = float(factor)
    else:
        nt.links.new(factor, node.inputs[0])
    if isinstance(col_a, tuple):
        node.inputs[6].default_value = col_a
    else:
        nt.links.new(col_a, node.inputs[6])
    if isinstance(col_b, tuple):
        node.inputs[7].default_value = col_b
    else:
        nt.links.new(col_b, node.inputs[7])
    return node.outputs[2]


def _math(nt: bpy.types.NodeTree, op: str, a, b=None, clamp: bool = False):
    node = nt.nodes.new("ShaderNodeMath")
    node.operation = op
    node.use_clamp = clamp
    if isinstance(a, (int, float)):
        node.inputs[0].default_value = float(a)
    else:
        nt.links.new(a, node.inputs[0])
    if b is not None:
        if isinstance(b, (int, float)):
            node.inputs[1].default_value = float(b)
        else:
            nt.links.new(b, node.inputs[1])
    return node.outputs[0]


def _map_range(
    nt: bpy.types.NodeTree,
    val,
    fmin: float,
    fmax: float,
    tmin: float,
    tmax: float,
    smooth: bool = True,
):
    node = nt.nodes.new("ShaderNodeMapRange")
    node.clamp = True
    node.interpolation_type = "SMOOTHSTEP" if smooth else "LINEAR"
    if isinstance(val, (int, float)):
        node.inputs["Value"].default_value = float(val)
    else:
        nt.links.new(val, node.inputs["Value"])
    node.inputs["From Min"].default_value = fmin
    node.inputs["From Max"].default_value = fmax
    node.inputs["To Min"].default_value = tmin
    node.inputs["To Max"].default_value = tmax
    return node.outputs[0]


def create_concrete_wall_material(
    name: str = "ConcreteWall",
    panel_w: float = 1.20,
    panel_h: float = 0.56,
    z_offset: float = 0.0,
    cone_radius: float = 0.015,
    base_light: tuple[float, float, float, float] = (0.49, 0.495, 0.485, 1.0),
    base_dark: tuple[float, float, float, float] = (0.37, 0.376, 0.368, 1.0),
    vertical_seams: bool = True,
    lower_scuff: bool = False,
) -> bpy.types.Material:
    """
    Cast-in-place architectural concrete wall with horizontal/vertical formwork
    panel joints, periodic P-cone tie-rod dimples, and multi-scale mineral patina.
    """
    mat = bpy.data.materials.new(name)
    nt = ensure_node_tree(mat)
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tex_coord.outputs["Object"], sep.inputs["Vector"])

    x_coord = sep.outputs["X"]
    z_shifted = _math(nt, "ADD", sep.outputs["Z"], z_offset)

    # Multi-scale mineral mottling (3 octaves of ShaderNodeTexNoise)
    n_macro = nt.nodes.new("ShaderNodeTexNoise")
    n_macro.inputs["Scale"].default_value = 1.15
    n_macro.inputs["Detail"].default_value = 6.0
    n_macro.inputs["Roughness"].default_value = 0.62
    n_macro.inputs["Distortion"].default_value = 0.18
    nt.links.new(tex_coord.outputs["Object"], n_macro.inputs["Vector"])

    n_mid = nt.nodes.new("ShaderNodeTexNoise")
    n_mid.inputs["Scale"].default_value = 4.6
    n_mid.inputs["Detail"].default_value = 8.0
    n_mid.inputs["Roughness"].default_value = 0.68
    nt.links.new(tex_coord.outputs["Object"], n_mid.inputs["Vector"])

    n_fine = nt.nodes.new("ShaderNodeTexNoise")
    n_fine.inputs["Scale"].default_value = 28.0
    n_fine.inputs["Detail"].default_value = 5.0
    n_fine.inputs["Roughness"].default_value = 0.72
    nt.links.new(tex_coord.outputs["Object"], n_fine.inputs["Vector"])

    mottle = _math(
        nt,
        "ADD",
        _math(nt, "MULTIPLY", n_macro.outputs["Fac"], 0.65),
        _math(nt, "MULTIPLY", n_mid.outputs["Fac"], 0.35),
        clamp=True,
    )
    mottle_remapped = _map_range(nt, mottle, 0.25, 0.76, 0.0, 1.0)
    col = _mix_rgba(nt, mottle_remapped, base_dark, base_light)

    # Fine mineral micro-speckles (tiny aggregate pores)
    pore_mask = _map_range(nt, n_fine.outputs["Fac"], 0.72, 0.86, 0.0, 0.22)
    col = _mix_rgba(nt, pore_mask, col, (0.24, 0.245, 0.24, 1.0))

    # Horizontal formwork panel seam grooves
    z_mod = _math(nt, "MODULO", _math(nt, "ADD", z_shifted, 100.0 * panel_h), panel_h)
    z_dist_edge = _math(nt, "MINIMUM", z_mod, _math(nt, "SUBTRACT", panel_h, z_mod))
    h_seam = _map_range(nt, z_dist_edge, 0.0012, 0.0052, 1.0, 0.0)

    seam_mask = h_seam
    if vertical_seams:
        x_mod = _math(nt, "MODULO", _math(nt, "ADD", x_coord, 100.0 * panel_w), panel_w)
        x_dist_edge = _math(nt, "MINIMUM", x_mod, _math(nt, "SUBTRACT", panel_w, x_mod))
        v_seam = _map_range(nt, x_dist_edge, 0.0012, 0.0046, 0.85, 0.0)
        seam_mask = _math(nt, "MAXIMUM", h_seam, v_seam, clamp=True)

    # Subtle per-band tonal shift for cast formwork panels
    z_band = _math(nt, "FLOOR", _math(nt, "DIVIDE", z_shifted, panel_h))
    band_hash = _math(nt, "FRACT", _math(nt, "MULTIPLY", _math(nt, "SINE", _math(nt, "MULTIPLY", z_band, 12.9898)), 43758.5453))
    band_tint = _map_range(nt, band_hash, 0.0, 1.0, 0.0, 0.08)
    col = _mix_rgba(nt, band_tint, col, (0.56, 0.565, 0.555, 1.0))

    # Circular P-cone tie-rod indentations positioned cleanly inside each panel
    cone_period_x = panel_w * 0.5
    cx = _math(nt, "SUBTRACT", _math(nt, "MODULO", _math(nt, "ADD", x_coord, 100.25 * panel_w), cone_period_x), cone_period_x * 0.5)
    cz = _math(nt, "SUBTRACT", z_mod, panel_h * 0.5)
    r_cone = _math(
        nt,
        "SQRT",
        _math(nt, "ADD", _math(nt, "MULTIPLY", cx, cx), _math(nt, "MULTIPLY", cz, cz)),
    )
    cone_inner = _map_range(nt, r_cone, cone_radius * 0.65, cone_radius * 1.15, 1.0, 0.0)
    cone_rim = _math(
        nt,
        "MULTIPLY",
        _map_range(nt, r_cone, cone_radius * 0.8, cone_radius * 1.1, 0.0, 1.0),
        _map_range(nt, r_cone, cone_radius * 1.1, cone_radius * 1.6, 1.0, 0.0),
    )

    # Darken recessed seams and P-cone holes subtly
    col = _mix_rgba(nt, _math(nt, "MULTIPLY", seam_mask, 0.58), col, (0.10, 0.103, 0.10, 1.0))
    col = _mix_rgba(nt, _math(nt, "MULTIPLY", cone_inner, 0.50), col, (0.12, 0.124, 0.12, 1.0))
    col = _mix_rgba(nt, _math(nt, "MULTIPLY", cone_rim, 0.18), col, (0.48, 0.485, 0.478, 1.0))

    if lower_scuff:
        low_band = _map_range(nt, sep.outputs["Z"], 0.0, 0.32, 1.0, 0.0)
        scuff_noise = _map_range(nt, n_mid.outputs["Fac"], 0.58, 0.80, 0.0, 1.0)
        scuff = _math(nt, "MULTIPLY", low_band, _math(nt, "MULTIPLY", scuff_noise, 0.22))
        col = _mix_rgba(nt, scuff, col, (0.28, 0.285, 0.28, 1.0))

    nt.links.new(col, bsdf.inputs["Base Color"])

    # Roughness variation (matte mineral concrete 0.72..0.92)
    rough = _map_range(nt, n_macro.outputs["Fac"], 0.2, 0.8, 0.74, 0.90)
    rough = _math(nt, "ADD", rough, _math(nt, "MULTIPLY", cone_inner, 0.06), clamp=True)
    nt.links.new(rough, bsdf.inputs["Roughness"])

    # Combined bump height: fine mineral grain - recessed seams - P-cone dimples
    h_grain = _math(nt, "MULTIPLY", n_fine.outputs["Fac"], 0.08)
    h_mid = _math(nt, "MULTIPLY", n_mid.outputs["Fac"], 0.06)
    h_recess = _math(
        nt,
        "ADD",
        _math(nt, "MULTIPLY", seam_mask, 0.65),
        _math(nt, "MULTIPLY", cone_inner, 0.85),
    )
    height = _math(nt, "SUBTRACT", _math(nt, "ADD", h_grain, h_mid), h_recess)

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.42
    bump.inputs["Distance"].default_value = 0.005
    nt.links.new(height, bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def create_concrete_floor_material(
    name: str = "ConcreteFloor",
    base_light: tuple[float, float, float, float] = (0.58, 0.584, 0.576, 1.0),
    base_dark: tuple[float, float, float, float] = (0.47, 0.474, 0.466, 1.0),
) -> bpy.types.Material:
    """Light satin-matte troweled gallery concrete floor with clean expansion joint lines."""
    mat = bpy.data.materials.new(name)
    nt = ensure_node_tree(mat)
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tex_coord.outputs["Object"], sep.inputs["Vector"])

    n_macro = nt.nodes.new("ShaderNodeTexNoise")
    n_macro.inputs["Scale"].default_value = 1.4
    n_macro.inputs["Detail"].default_value = 6.0
    n_macro.inputs["Roughness"].default_value = 0.60
    nt.links.new(tex_coord.outputs["Object"], n_macro.inputs["Vector"])

    n_fine = nt.nodes.new("ShaderNodeTexNoise")
    n_fine.inputs["Scale"].default_value = 32.0
    n_fine.inputs["Detail"].default_value = 5.0
    n_fine.inputs["Roughness"].default_value = 0.68
    nt.links.new(tex_coord.outputs["Object"], n_fine.inputs["Vector"])

    col = _mix_rgba(nt, _map_range(nt, n_macro.outputs["Fac"], 0.25, 0.75, 0.0, 1.0), base_dark, base_light)
    speck = _map_range(nt, n_fine.outputs["Fac"], 0.76, 0.88, 0.0, 0.16)
    col = _mix_rgba(nt, speck, col, (0.30, 0.305, 0.30, 1.0))

    # Clean architectural floor expansion seam grid (1.10m x 1.10m offset away from plinth center)
    period = 1.10
    xm = _math(nt, "MODULO", _math(nt, "ADD", sep.outputs["X"], 100.38 * period), period)
    ym = _math(nt, "MODULO", _math(nt, "ADD", sep.outputs["Y"], 100.28 * period), period)
    dx = _math(nt, "MINIMUM", xm, _math(nt, "SUBTRACT", period, xm))
    dy = _math(nt, "MINIMUM", ym, _math(nt, "SUBTRACT", period, ym))
    seam = _math(
        nt,
        "MAXIMUM",
        _map_range(nt, dx, 0.001, 0.0045, 1.0, 0.0),
        _map_range(nt, dy, 0.001, 0.0045, 1.0, 0.0),
        clamp=True,
    )
    col = _mix_rgba(nt, _math(nt, "MULTIPLY", seam, 0.36), col, (0.24, 0.244, 0.24, 1.0))
    nt.links.new(col, bsdf.inputs["Base Color"])

    rough = _map_range(nt, n_macro.outputs["Fac"], 0.2, 0.8, 0.52, 0.74)
    nt.links.new(rough, bsdf.inputs["Roughness"])

    height = _math(
        nt,
        "SUBTRACT",
        _math(nt, "MULTIPLY", n_fine.outputs["Fac"], 0.05),
        _math(nt, "MULTIPLY", seam, 0.55),
    )
    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.20
    bump.inputs["Distance"].default_value = 0.003
    nt.links.new(height, bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])

    return mat


def create_matte_metal_material(
    name: str = "MatteBlackSteel",
    base_color: tuple[float, float, float, float] = (0.028, 0.029, 0.031, 1.0),
    metallic: float = 0.82,
    roughness_min: float = 0.40,
    roughness_max: float = 0.47,
) -> bpy.types.Material:
    """Powder-coated matte black steel / anodized gallery aluminum."""
    mat = bpy.data.materials.new(name)
    nt = ensure_node_tree(mat)
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = base_color
    bsdf.inputs["Metallic"].default_value = metallic
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    grain = nt.nodes.new("ShaderNodeTexNoise")
    grain.inputs["Scale"].default_value = 180.0
    grain.inputs["Detail"].default_value = 4.0
    grain.inputs["Roughness"].default_value = 0.65
    nt.links.new(tex_coord.outputs["Object"], grain.inputs["Vector"])

    rough = _map_range(nt, grain.outputs["Fac"], 0.25, 0.75, roughness_min, roughness_max)
    nt.links.new(rough, bsdf.inputs["Roughness"])

    bump = nt.nodes.new("ShaderNodeBump")
    bump.inputs["Strength"].default_value = 0.03
    bump.inputs["Distance"].default_value = 0.0005
    nt.links.new(grain.outputs["Fac"], bump.inputs["Height"])
    nt.links.new(bump.outputs["Normal"], bsdf.inputs["Normal"])
    return mat


def create_simple_diffuse_material(
    name: str,
    color: tuple[float, float, float, float],
    roughness: float = 0.88,
) -> bpy.types.Material:
    mat = bpy.data.materials.new(name)
    nt = ensure_node_tree(mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = color
    bsdf.inputs["Roughness"].default_value = roughness
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    return mat


def add_quad_mesh(
    name: str,
    corners: list[tuple[float, float, float]],
    material: bpy.types.Material,
    collection: bpy.types.Collection,
) -> bpy.types.Object:
    """Create a 4-corner planar quad object (counter-clockwise normal)."""
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(corners, [], [(0, 1, 2, 3)])
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(material)
    collection.objects.link(obj)
    return obj


def add_beveled_box(
    name: str,
    center: tuple[float, float, float],
    size: tuple[float, float, float],
    bevel_width: float,
    bevel_segments: int,
    material: bpy.types.Material,
    collection: bpy.types.Collection,
) -> bpy.types.Object:
    """Create a chamfered/beveled box with clean normals."""
    mesh = bpy.data.meshes.new(name)
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    sx, sy, sz = size
    cx, cy, cz = center
    for v in bm.verts:
        v.co.x = v.co.x * sx + cx
        v.co.y = v.co.y * sy + cy
        v.co.z = v.co.z * sz + cz
    if bevel_width > 0.0:
        bmesh.ops.bevel(
            bm,
            geom=list(bm.edges),
            offset=bevel_width,
            segments=bevel_segments,
            affect="EDGES",
            clamp_overlap=True,
        )
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new(name, mesh)
    obj.data.materials.append(material)
    collection.objects.link(obj)
    return obj


def add_bounce_enclosure(
    collection: bpy.types.Collection,
    x_min: float,
    x_max: float,
    y_min: float,
    y_max: float,
    z_min: float,
    z_max: float,
    skip_sides: set[str] | None = None,
) -> list[bpy.types.Object]:
    """Add off-camera matte neutral bounce walls so Cycles GI wraps authentically."""
    skip = skip_sides or set()
    mat = create_simple_diffuse_material("BounceWall", (0.42, 0.425, 0.42, 1.0), roughness=0.92)
    created: list[bpy.types.Object] = []

    sides: dict[str, list[tuple[float, float, float]]] = {
        "left": [(x_min, y_min, z_min), (x_min, y_max, z_min), (x_min, y_max, z_max), (x_min, y_min, z_max)],
        "right": [(x_max, y_max, z_min), (x_max, y_min, z_min), (x_max, y_min, z_max), (x_max, y_max, z_max)],
        "rear": [(x_max, y_min, z_min), (x_min, y_min, z_min), (x_min, y_min, z_max), (x_max, y_min, z_max)],
        "ceiling": [(x_min, y_min, z_max), (x_min, y_max, z_max), (x_max, y_max, z_max), (x_max, y_min, z_max)],
        "floor": [(x_min, y_min, z_min), (x_max, y_min, z_min), (x_max, y_max, z_min), (x_min, y_max, z_min)],
    }

    for side_name, corners in sides.items():
        if side_name in skip:
            continue
        obj = add_quad_mesh(f"Bounce_{side_name}", corners, mat, collection)
        obj.visible_camera = False
        created.append(obj)
    return created


def export_triangulated_proxy(
    obj: bpy.types.Object,
    mesh_id: str,
    role: str,
    decimals: int = 5,
) -> dict:
    """Export an object's world-space triangulated mesh for rig/model.json."""
    depsgraph = bpy.context.evaluated_depsgraph_get()
    eval_obj = obj.evaluated_get(depsgraph)
    temp_mesh = eval_obj.to_mesh()
    bm = bmesh.new()
    bm.from_mesh(temp_mesh)
    bmesh.ops.triangulate(bm, faces=list(bm.faces))
    bm.verts.ensure_lookup_table()
    mat_world = obj.matrix_world

    positions: list[float] = []
    for v in bm.verts:
        p: Vector = mat_world @ v.co
        positions.append(round(float(p.x), decimals))
        positions.append(round(float(p.y), decimals))
        positions.append(round(float(p.z), decimals))

    indices: list[int] = []
    for f in bm.faces:
        if len(f.verts) == 3:
            indices.extend([f.verts[0].index, f.verts[1].index, f.verts[2].index])

    bm.free()
    eval_obj.to_mesh_clear()
    return {
        "id": mesh_id,
        "role": role,
        "positions": positions,
        "indices": indices,
    }
