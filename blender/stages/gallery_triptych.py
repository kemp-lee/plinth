"""Series 02: 02-gallery-triptych procedural concrete wall, 3 glazed frames, and Cycles baker."""

from __future__ import annotations

import shutil
import bmesh
import bpy
import numpy as np
from mathutils import Vector

from blender.core.atlas import (
    add_micro_grain,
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
    verify_camera_projection,
)
from blender.core.concrete import (
    add_beveled_box,
    add_bounce_enclosure,
    add_quad_mesh,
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
from blender.core.validation import (
    MAX_TRANSFER_BYTES,
    assert_finite_buffers,
    save_json_compact,
    save_manifest_with_budget,
)
from blender.stages.base import BakeOptions

FRAME_OUTER_W = 0.480
FRAME_OUTER_H = 0.700
FRAME_BEZEL = 0.012
FRAME_DEPTH = 0.028
FRAME_GAP = 0.034
FRAME_CENTER_Z = 1.450

PRINT_W = FRAME_OUTER_W - 2.0 * FRAME_BEZEL  # 0.456 m
PRINT_H = FRAME_OUTER_H - 2.0 * FRAME_BEZEL  # 0.676 m
PRINT_Y = -0.005
GLAZE_Y = -0.021
PAPER_ALBEDO = (0.94, 0.935, 0.92)


def _create_frame_assembly(
    slot_id: str,
    center_x: float,
    frame_mat: bpy.types.Material,
    rabbet_mat: bpy.types.Material,
    print_mat: bpy.types.Material,
    collection: bpy.types.Collection,
) -> dict:
    """Build 4 beveled perimeter bars, inner recessed rabbet walls, and print backing quad."""
    hw = FRAME_OUTER_W * 0.5
    hh = FRAME_OUTER_H * 0.5
    iw = PRINT_W * 0.5
    ih = PRINT_H * 0.5
    zc = FRAME_CENTER_Z

    frame_objs: list[bpy.types.Object] = []
    # Top & bottom horizontal molding bars
    frame_objs.append(
        add_beveled_box(
            f"{slot_id}_TopBar",
            (center_x, -FRAME_DEPTH * 0.5, zc + hh - FRAME_BEZEL * 0.5),
            (FRAME_OUTER_W, FRAME_DEPTH, FRAME_BEZEL),
            0.0008,
            2,
            frame_mat,
            collection,
        )
    )
    frame_objs.append(
        add_beveled_box(
            f"{slot_id}_BotBar",
            (center_x, -FRAME_DEPTH * 0.5, zc - hh + FRAME_BEZEL * 0.5),
            (FRAME_OUTER_W, FRAME_DEPTH, FRAME_BEZEL),
            0.0008,
            2,
            frame_mat,
            collection,
        )
    )
    # Left & right vertical molding bars
    frame_objs.append(
        add_beveled_box(
            f"{slot_id}_LeftBar",
            (center_x - hw + FRAME_BEZEL * 0.5, -FRAME_DEPTH * 0.5, zc),
            (FRAME_BEZEL, FRAME_DEPTH, PRINT_H),
            0.0008,
            2,
            frame_mat,
            collection,
        )
    )
    frame_objs.append(
        add_beveled_box(
            f"{slot_id}_RightBar",
            (center_x + hw - FRAME_BEZEL * 0.5, -FRAME_DEPTH * 0.5, zc),
            (FRAME_BEZEL, FRAME_DEPTH, PRINT_H),
            0.0008,
            2,
            frame_mat,
            collection,
        )
    )

    # Recessed inner rabbet spacer walls (connecting y=-0.028 front lip to y=-0.005 print plane)
    bm = bmesh.new()
    y_front = -FRAME_DEPTH
    y_back = PRINT_Y
    # 4 inner walls facing inward toward print aperture
    wall_quads = [
        # Left inner wall (+X normal)
        [
            (center_x - iw, y_front, zc - ih),
            (center_x - iw, y_back, zc - ih),
            (center_x - iw, y_back, zc + ih),
            (center_x - iw, y_front, zc + ih),
        ],
        # Right inner wall (-X normal)
        [
            (center_x + iw, y_back, zc - ih),
            (center_x + iw, y_front, zc - ih),
            (center_x + iw, y_front, zc + ih),
            (center_x + iw, y_back, zc + ih),
        ],
        # Bottom inner wall (+Z normal)
        [
            (center_x - iw, y_front, zc - ih),
            (center_x + iw, y_front, zc - ih),
            (center_x + iw, y_back, zc - ih),
            (center_x - iw, y_back, zc - ih),
        ],
        # Top inner wall (-Z normal)
        [
            (center_x - iw, y_back, zc + ih),
            (center_x + iw, y_back, zc + ih),
            (center_x + iw, y_front, zc + ih),
            (center_x - iw, y_front, zc + ih),
        ],
    ]
    for q in wall_quads:
        verts = [bm.verts.new(p) for p in q]
        bm.faces.new(verts)
    bm.normal_update()
    rabbet_mesh = bpy.data.meshes.new(f"{slot_id}_Rabbet")
    bm.to_mesh(rabbet_mesh)
    bm.free()
    rabbet_obj = bpy.data.objects.new(f"{slot_id}_Rabbet", rabbet_mesh)
    rabbet_obj.data.materials.append(rabbet_mat)
    collection.objects.link(rabbet_obj)

    # Pure-white print backing quad [BL, BR, TR, TL] facing -Y camera
    print_quad = [
        (center_x - iw, PRINT_Y, zc - ih),
        (center_x + iw, PRINT_Y, zc - ih),
        (center_x + iw, PRINT_Y, zc + ih),
        (center_x - iw, PRINT_Y, zc + ih),
    ]
    glaze_quad = [
        (center_x - iw, GLAZE_Y, zc - ih),
        (center_x + iw, GLAZE_Y, zc - ih),
        (center_x + iw, GLAZE_Y, zc + ih),
        (center_x - iw, GLAZE_Y, zc + ih),
    ]
    pmesh = bpy.data.meshes.new(f"{slot_id}_PrintBacking")
    pmesh.from_pydata(print_quad, [], [(0, 1, 2, 3)])
    pmesh.update()
    uv_layer = pmesh.uv_layers.new(name="BakeUV")
    # Blender UV: BL=(0,0), BR=(1,0), TR=(1,1), TL=(0,1) -> after top-down flip TL=(0,0), BL=(0,1)
    bl_uvs = [(0.0, 0.0), (1.0, 0.0), (1.0, 1.0), (0.0, 1.0)]
    for loop_idx, uv in enumerate(bl_uvs):
        uv_layer.data[loop_idx].uv = uv
    pobj = bpy.data.objects.new(f"{slot_id}_PrintBacking", pmesh)
    pobj.data.materials.append(print_mat)
    collection.objects.link(pobj)

    return {
        "slot_id": slot_id,
        "center_x": center_x,
        "frame_objs": frame_objs,
        "rabbet_obj": rabbet_obj,
        "print_obj": pobj,
        "print_quad": [[round(v, 5) for v in pt] for pt in print_quad],
        "print_uv": [[0.0, 1.0], [1.0, 1.0], [1.0, 0.0], [0.0, 0.0]],
        "glaze_quad": [[round(v, 5) for v in pt] for pt in glaze_quad],
    }


def _create_clerestory_reflection_card(collection: bpy.types.Collection) -> bpy.types.Object:
    """
    Create an off-camera opposite-wall architectural clerestory window emitter
    visible ONLY to glossy rays, producing an authentic soft horizontal gallery
    reflection band across all three glazed frames.
    """
    mat = bpy.data.materials.new("ClerestoryGlossyEmitter")
    nt = ensure_node_tree(mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emit = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])

    tex_coord = nt.nodes.new("ShaderNodeTexCoord")
    sep = nt.nodes.new("ShaderNodeSeparateXYZ")
    nt.links.new(tex_coord.outputs["Generated"], sep.inputs["Vector"])

    # Horizontal bright architectural window band in upper-middle third + soft vertical mullions
    # Generated coordinates on a vertical XZ quad vary along Z vertically and X horizontally.
    z_band_lo = nt.nodes.new("ShaderNodeMapRange")
    z_band_lo.interpolation_type = "SMOOTHSTEP"
    z_band_lo.inputs["From Min"].default_value = 0.28
    z_band_lo.inputs["From Max"].default_value = 0.44
    z_band_lo.inputs["To Min"].default_value = 0.0
    z_band_lo.inputs["To Max"].default_value = 1.0
    nt.links.new(sep.outputs["Z"], z_band_lo.inputs["Value"])

    z_band_hi = nt.nodes.new("ShaderNodeMapRange")
    z_band_hi.interpolation_type = "SMOOTHSTEP"
    z_band_hi.inputs["From Min"].default_value = 0.62
    z_band_hi.inputs["From Max"].default_value = 0.80
    z_band_hi.inputs["To Min"].default_value = 1.0
    z_band_hi.inputs["To Max"].default_value = 0.0
    nt.links.new(sep.outputs["Z"], z_band_hi.inputs["Value"])

    band = nt.nodes.new("ShaderNodeMath")
    band.operation = "MULTIPLY"
    nt.links.new(z_band_lo.outputs["Result"], band.inputs[0])
    nt.links.new(z_band_hi.outputs["Result"], band.inputs[1])

    # Subtle vertical mullion modulation across X
    x_wave = nt.nodes.new("ShaderNodeTexWave")
    x_wave.wave_type = "BANDS"
    x_wave.bands_direction = "X"
    x_wave.inputs["Scale"].default_value = 2.4
    x_wave.inputs["Distortion"].default_value = 0.0
    nt.links.new(tex_coord.outputs["Generated"], x_wave.inputs["Vector"])

    mullion = nt.nodes.new("ShaderNodeMapRange")
    mullion.interpolation_type = "SMOOTHSTEP"
    mullion.inputs["From Min"].default_value = 0.05
    mullion.inputs["From Max"].default_value = 0.18
    mullion.inputs["To Min"].default_value = 0.35
    mullion.inputs["To Max"].default_value = 1.0
    nt.links.new(x_wave.outputs["Fac"], mullion.inputs["Value"])

    combined = nt.nodes.new("ShaderNodeMath")
    combined.operation = "MULTIPLY"
    nt.links.new(band.outputs["Value"], combined.inputs[0])
    nt.links.new(mullion.outputs["Result"], combined.inputs[1])

    strength = nt.nodes.new("ShaderNodeMapRange")
    strength.inputs["From Min"].default_value = 0.0
    strength.inputs["From Max"].default_value = 1.0
    strength.inputs["To Min"].default_value = 0.04
    strength.inputs["To Max"].default_value = 0.78
    nt.links.new(combined.outputs["Value"], strength.inputs["Value"])

    emit.inputs["Color"].default_value = (0.94, 0.96, 0.98, 1.0)
    nt.links.new(strength.outputs["Result"], emit.inputs["Strength"])

    card = add_quad_mesh(
        "ClerestoryReflectionCard",
        [(-3.4, -3.1, 0.45), (3.4, -3.1, 0.45), (3.4, -3.1, 2.55), (-3.4, -3.1, 2.55)],
        mat,
        collection,
    )
    card.visible_camera = False
    card.visible_diffuse = False
    card.visible_shadow = False
    card.visible_glossy = True
    return card


def _bake_glaze_reflection_map(
    scene: bpy.types.Scene,
    collection: bpy.types.Collection,
    hide_objs: list[bpy.types.Object],
    out_path: Path,
    samples: int,
) -> np.ndarray:
    """Render a smooth 1024x512 Cycles reflection pass off a flat low-roughness mirror plane."""
    prev_hidden = [o.hide_render for o in hide_objs]
    for o in hide_objs:
        o.hide_render = True

    mirror_mat = bpy.data.materials.new("GlazeMirrorProbe")
    nt = ensure_node_tree(mirror_mat)
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.95, 0.965, 0.98, 1.0)
    bsdf.inputs["Metallic"].default_value = 1.0
    bsdf.inputs["Roughness"].default_value = 0.055
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

    panel = add_quad_mesh(
        "GlazeReflectorProbe",
        [(-1.25, GLAZE_Y, 0.82), (1.25, GLAZE_Y, 0.82), (1.25, GLAZE_Y, 2.08), (-1.25, GLAZE_Y, 2.08)],
        mirror_mat,
        collection,
    )

    ortho_data = bpy.data.cameras.new("GlazeOrthoCam")
    ortho_data.type = "ORTHO"
    ortho_data.ortho_scale = 2.4
    ortho_cam = bpy.data.objects.new("GlazeOrthoCam", ortho_data)
    ortho_cam.location = Vector((0.0, -1.6, 1.45))
    ortho_cam.rotation_euler = (Vector((0.0, GLAZE_Y, 1.45)) - ortho_cam.location).to_track_quat("-Z", "Y").to_euler()
    collection.objects.link(ortho_cam)

    tmp_png, tmp_dir = render_beauty_temp_png(scene, ortho_cam, samples, width=1024, height=512)
    try:
        refl_rgb = load_image_raw_topdown(tmp_png)
        save_webp_raw(refl_rgb, out_path, quality=84)
    finally:
        tmp_dir.cleanup()
        bpy.data.objects.remove(panel, do_unlink=True)
        bpy.data.objects.remove(ortho_cam, do_unlink=True)
        bpy.data.cameras.remove(ortho_data)
        bpy.data.materials.remove(mirror_mat)
        for o, was_hidden in zip(hide_objs, prev_hidden):
            o.hide_render = was_hidden

    return refl_rgb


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


def bake_gallery_triptych(opts: BakeOptions) -> dict:
    """Execute the full 7-step Cycles bake pipeline for 02-gallery-triptych."""
    scene = reset_scene()
    preset, _backend = configure_cycles(scene, opts.quality, opts.device, opts.seed)
    verify_raw_webp_roundtrip()

    col = scene.collection
    assets_dir = opts.out_dir / "assets"
    rig_dir = opts.out_dir / "rig"
    assets_dir.mkdir(parents=True, exist_ok=True)
    rig_dir.mkdir(parents=True, exist_ok=True)

    # 1. Architectural concrete elevation wall + enclosed bounce room
    wall_mat = create_concrete_wall_material(
        "TriptychConcreteWall",
        panel_w=1.80,
        panel_h=0.54,
        z_offset=-0.10,
        cone_radius=0.018,
        base_light=(0.35, 0.354, 0.348, 1.0),
        base_dark=(0.21, 0.214, 0.208, 1.0),
        vertical_seams=True,
        lower_scuff=False,
    )
    wall_obj = add_quad_mesh(
        "GalleryElevationWall",
        [(-2.7, 0.0, -0.15), (2.7, 0.0, -0.15), (2.7, 0.0, 3.15), (-2.7, 0.0, 3.15)],
        wall_mat,
        col,
    )
    add_bounce_enclosure(col, -2.7, 2.7, -3.5, 0.0, -0.15, 3.15)

    # 2. Overhead gallery wash lights + opposite clerestory glossy reflection card
    light_specs = [
        SoftboxSpec("gallery-wash-left", (-1.15, -1.65, 2.55), (-0.45, 0.0, 1.42), 1.6, 0.8, 34.0, (1.0, 0.994, 0.985), 105.0),
        SoftboxSpec("gallery-wash-right", (1.15, -1.65, 2.55), (0.45, 0.0, 1.42), 1.6, 0.8, 32.0, (0.975, 0.988, 1.0), 105.0),
        SoftboxSpec("gallery-fill", (0.0, -2.95, 1.45), (0.0, 0.0, 1.45), 2.4, 1.6, 10.0, (1.0, 1.0, 1.0), 130.0),
    ]
    _, proxy_lights = add_softbox_rig(light_specs, col)
    _create_clerestory_reflection_card(col)

    # 3. 3 matte-black aluminum gallery frames + inner rabbets + pure-white print backings
    frame_mat = create_matte_metal_material(
        "AnodizedBlackFrame",
        base_color=(0.016, 0.017, 0.019, 1.0),
        metallic=0.65,
        roughness_min=0.45,
        roughness_max=0.52,
    )
    rabbet_mat = create_simple_diffuse_material("FrameRabbetSpacer", (0.08, 0.08, 0.082, 1.0), roughness=0.85)
    print_mat = create_simple_diffuse_material(
        "NeutralPrintBacking",
        (PAPER_ALBEDO[0], PAPER_ALBEDO[1], PAPER_ALBEDO[2], 1.0),
        roughness=0.88,
    )

    step_x = FRAME_OUTER_W + FRAME_GAP  # 0.514 m
    frame_specs = [
        ("frame-left", "Left Frame", -step_x, "geo-poster", 1, 301),
        ("frame-center", "Center Frame", 0.0, "color-chart", 2, 302),
        ("frame-right", "Right Frame", step_x, "swiss-grid", 3, 303),
    ]
    assemblies = [
        _create_frame_assembly(sid, cx, frame_mat, rabbet_mat, print_mat, col)
        for sid, _, cx, _, _, _ in frame_specs
    ]

    # 4. Cameras & projection matrix parity check
    cam_pos = (0.0, -2.55, FRAME_CENTER_Z)
    cam_target = (0.0, 0.0, FRAME_CENTER_Z)
    hero_cam = create_aimed_camera("HeroCamera", cam_pos, cam_target, 42.0, col, clip_start=0.1, clip_end=25.0)
    wide_cam = create_aimed_camera("WideCamera", cam_pos, cam_target, 29.0, col, clip_start=0.1, clip_end=25.0)

    hero_mvp, hero_proj = compute_projection_matrix(scene, hero_cam, preset.width, preset.height)
    wide_mvp, wide_proj = compute_projection_matrix(scene, wide_cam, preset.width, preset.height)

    anchors = [
        (-step_x, PRINT_Y, FRAME_CENTER_Z),
        (0.0, PRINT_Y, FRAME_CENTER_Z),
        (step_x, PRINT_Y, FRAME_CENTER_Z),
        (0.0, 0.0, FRAME_CENTER_Z + 0.35),
    ]
    hero_err = verify_camera_projection(scene, hero_cam, hero_mvp, anchors, preset.width, preset.height)
    wide_err = verify_camera_projection(scene, wide_cam, wide_mvp, anchors, preset.width, preset.height)
    print(f"[camera] NDC parity err hero={hero_err:.2e} wide={wide_err:.2e}")

    # 5. Render studio.webp (Hero) and room.webp (Wide)
    print("[render] Rendering 02-gallery-triptych studio.webp (Hero 42mm)...")
    studio_tmp, studio_tmp_dir = render_beauty_temp_png(scene, hero_cam, preset.plate_samples)
    try:
        studio_rgb = add_micro_grain(load_image_raw_topdown(studio_tmp), strength=0.0085, seed=201)
        save_webp_raw(studio_rgb, assets_dir / "studio.webp", quality=88)
        if opts.debug_dir is not None:
            opts.debug_dir.mkdir(parents=True, exist_ok=True)
            shutil.copy2(assets_dir / "studio.webp", opts.debug_dir / "02-studio-hero.webp")
    finally:
        studio_tmp_dir.cleanup()

    print("[render] Rendering 02-gallery-triptych room.webp (Wide 29mm)...")
    room_tmp, room_tmp_dir = render_beauty_temp_png(scene, wide_cam, preset.plate_samples)
    try:
        room_rgb = add_micro_grain(load_image_raw_topdown(room_tmp), strength=0.008, seed=202)
        save_webp_raw(room_rgb, assets_dir / "room.webp", quality=84)
    finally:
        room_tmp_dir.cleanup()

    # 6. Bake 3x1 inner-rabbet linear DIFFUSE irradiance atlas (irradiance.webp)
    print("[bake]   Baking 3x1 inner-rabbet linear DIFFUSE irradiance atlas...")
    tile_w, tile_h = 256, 360
    bake_img = bpy.data.images.new("TriptychIrradBake", width=tile_w, height=tile_h, alpha=True, float_buffer=True)
    bake_img.colorspace_settings.name = "Linear Rec.709"
    bake_mat = _make_bake_diffuse_material("PrintIrradBake", bake_img)

    scene.cycles.samples = preset.bake_samples
    scene.render.use_border = False
    scene.render.bake.use_selected_to_active = False
    scene.render.bake.margin = 4

    irrad_tiles_linear: list[np.ndarray] = []
    for asm in assemblies:
        pobj = asm["print_obj"]
        pobj.data.materials.clear()
        pobj.data.materials.append(bake_mat)
        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = pobj
        pobj.select_set(True)
        bpy.ops.object.bake(
            type="DIFFUSE",
            pass_filter={"DIRECT", "INDIRECT"},
            width=tile_w,
            height=tile_h,
            margin=4,
            use_clear=True,
        )
        tile_rgba = image_datablock_topdown(bake_img)
        irrad_tiles_linear.append(tile_rgba[:, :, :3].copy())
        print(f"         {asm['slot_id']:<14} mean={float(tile_rgba[:, :, :3].mean()):.4f}")

    bpy.data.images.remove(bake_img)

    # Calibrate irradianceScale against center frame beauty render
    irrad_samples: list[np.ndarray] = []
    beauty_samples: list[np.ndarray] = []
    center_tile = irrad_tiles_linear[1]
    iw, ih = PRINT_W * 0.5, PRINT_H * 0.5
    for fy in np.linspace(-0.7, 0.7, 9):
        for fx in np.linspace(-0.7, 0.7, 7):
            wx = float(fx * iw)
            wz = float(FRAME_CENTER_Z + fy * ih)
            u_sc, v_sc = project_point_topdown_uv(hero_mvp, (wx, PRINT_Y, wz))
            px_x = int(round(u_sc * (preset.width - 1)))
            px_y = int(round(v_sc * (preset.height - 1)))
            tx = int(round((fx * 0.5 + 0.5) * (tile_w - 1)))
            ty = int(round((-fy * 0.5 + 0.5) * (tile_h - 1)))
            irrad_samples.append(center_tile[ty, tx])
            beauty_samples.append(studio_rgb[px_y, px_x])

    irrad_scale, rmse = calibrate_irradiance_scale(
        irrad_tiles_linear,
        np.asarray(irrad_samples, dtype=np.float32),
        np.asarray(beauty_samples, dtype=np.float32),
        paper_albedo=PAPER_ALBEDO,
    )
    print(f"[calib]  irradianceScale={irrad_scale:.5f}  center_AgX_RMSE={rmse:.5f}")

    encoded_tiles = encode_irradiance_sqrt(irrad_tiles_linear, irrad_scale)
    irrad_atlas = pack_grid(encoded_tiles, cols=3, rows=1, gutter_px=8)
    save_webp_raw(irrad_atlas, assets_dir / "irradiance.webp", quality=88)

    # 7. Bake planar glaze reflection map (glaze-refl.webp)
    print("[render] Rendering glaze-refl.webp (1024x512 planar reflection pass)...")
    hide_list = [wall_obj]
    for asm in assemblies:
        hide_list.extend(asm["frame_objs"])
        hide_list.append(asm["rabbet_obj"])
        hide_list.append(asm["print_obj"])
    glaze_rgb = _bake_glaze_reflection_map(
        scene,
        col,
        hide_list,
        assets_dir / "glaze-refl.webp",
        max(32, preset.bake_samples),
    )

    assert_finite_buffers({"irrad_atlas": irrad_atlas, "glaze_rgb": glaze_rgb})

    # Export rig/model.json
    studio_meshes = [export_triangulated_proxy(wall_obj, "gallery-wall", "room")]
    rig_frames = []
    for asm in assemblies:
        for idx, fobj in enumerate(asm["frame_objs"]):
            studio_meshes.append(export_triangulated_proxy(fobj, f"{asm['slot_id']}-bar-{idx}", "frame"))
        rabbet_proxy = export_triangulated_proxy(asm["rabbet_obj"], f"{asm['slot_id']}-rabbet", "frame")
        rig_frames.append(
            {
                "slotId": asm["slot_id"],
                "printQuad": asm["print_quad"],
                "printUv": asm["print_uv"],
                "glazeQuad": asm["glaze_quad"],
                "normal": [0.0, -1.0, 0.0],
                "rabbetMesh": {
                    "positions": rabbet_proxy["positions"],
                    "indices": rabbet_proxy["indices"],
                },
            }
        )

    rig_model = {
        "schemaVersion": "1.0.0",
        "projection": hero_proj,
        "roomProjection": wide_proj,
        "cameraPos": [round(c, 6) for c in cam_pos],
        "studioMeshes": studio_meshes,
        "frames": rig_frames,
    }
    save_json_compact(rig_model, rig_dir / "model.json")

    default_photos = {
        "frame-left": "assets/artwork/frame-vessel.webp",
        "frame-center": "assets/artwork/frame-materials.webp",
        "frame-right": "assets/artwork/frame-branch.webp",
    }
    aspect = round(PRINT_W / PRINT_H, 4)
    slots = [
        {
            "id": sid,
            "label": label,
            "face": "front",
            "aspectRatio": aspect,
            "physicalSizeM": [round(PRINT_W, 4), round(PRINT_H, 4)],
            "atlas": {"group": "dedicated", "tileSizePx": [1536, 2160], "gutterPx": 0},
            "uvMapping": {"quadId": sid, "flipU": False, "flipV": False},
            "defaultFit": "cover",
            "defaultMargin": 0.0,
            "defaultDemoPreset": {
                "kind": demo_kind,
                "variant": variant,
                "seed": seed,
                **({"imagePath": default_photos[sid]} if sid in default_photos else {}),
            },
        }
        for sid, label, _, demo_kind, variant, seed in frame_specs
    ]

    manifest = {
        "schemaVersion": "1.0.0",
        "id": "02-gallery-triptych",
        "seriesIndex": 2,
        "title": "Gallery Triptych",
        "subtitle": "Cast-in-place concrete wall with three matte black glazed frames",
        "kind": "framed-gallery",
        "units": "meters",
        "upAxis": "Z",
        "handedness": "right",
        "capabilities": {
            "paperWeight": False,
            "breeze": False,
            "glassGlare": True,
            "pointerDrag": False,
            "pointerParallax": True,
            "frontBackArtwork": False,
            "batchUpload": True,
            "stripSplit": False,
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
            "irradiance": {
                "path": "assets/irradiance.webp",
                "width": int(irrad_atlas.shape[1]),
                "height": int(irrad_atlas.shape[0]),
                "colorSpace": "linear-sqrt",
                "grid": [3, 1],
                "tileSize": [tile_w, tile_h],
                "gutterPx": 8,
            },
            "glazeReflection": {
                "path": "assets/glaze-refl.webp",
                "width": int(glaze_rgb.shape[1]),
                "height": int(glaze_rgb.shape[0]),
                "colorSpace": "srgb",
            },
        },
        "camera": {
            "baseAspect": round(preset.width / preset.height, 7),
            "heroFovDeg": horizontal_fov_deg(hero_cam),
            "wideFovDeg": horizontal_fov_deg(wide_cam),
            "position": [round(c, 5) for c in cam_pos],
            "target": [round(c, 5) for c in cam_target],
            "clipNear": 0.1,
            "clipFar": 25.0,
            "sensorFit": "HORIZONTAL",
            "defaultPreset": "hero",
            "presets": {
                "wide": {"label": "Wide", "zoom": 0.78, "pan": [0.0, 0.0], "plateSource": "room"},
                "hero": {
                    "label": "Hero",
                    "zoom": 1.0,
                    "pan": [0.0, 0.0],
                    "plateSource": "studio",
                    "aspectOverrides": {"4:5": {"zoom": 1.28, "pan": [0.0, 0.0]}},
                },
                "detail": {"label": "Detail", "zoom": 1.48, "pan": [0.0, 0.0], "plateSource": "studio"},
            },
            "parallax": {
                "maxShiftX_m": 0.034,
                "maxShiftZ_m": 0.014,
                "maxYawDeg": 0.7,
                "maxPitchDeg": 0.35,
                "dampingRatio": 1.08,
                "naturalFreqHz": 1.25,
            },
        },
        "lighting": {
            "mode": "static-irradiance",
            "irradianceScale": irrad_scale,
            "viewTransform": "agx",
            "exposureEV": 0.0,
            "proxyLights": proxy_lights,
        },
        "glazing": {
            "ior": 1.52,
            "defaultIntensity": 0.38,
            "minIntensity": 0.0,
            "maxIntensity": 0.85,
            "recessDepthM": round(abs(GLAZE_Y - PRINT_Y), 4),
            "frameDepthM": FRAME_DEPTH,
            "parallaxGain": 0.88,
            "tintLinear": [0.97, 0.99, 0.985],
            "blurSpread": 0.0,
        },
        "paper": {
            "defaultGsm": 240,
            "minGsm": 120,
            "maxGsm": 300,
            "thicknessAtDefaultGsmM": 0.00028,
            "caliperExponent": 1.0,
            "albedoLinear": list(PAPER_ALBEDO),
            "backfaceAlbedoLinear": [0.90, 0.90, 0.88],
            "rimAlbedoLinear": [0.85, 0.85, 0.83],
            "specBase": 0.001,
            "specShadeScale": 0.003,
            "specFresnelStrength": 0.02,
            "specFresnelPower": 4.0,
        },
        "physics": {
            "solver": "rigid-parallax",
            "dampingRatio": 1.08,
            "naturalFreqHz": 1.25,
            "sleepPosEps": 0.00005,
            "sleepVelEps": 0.0002,
            "settleDurationS": 0.25,
        },
        "slots": slots,
        "demoSequence": {
            "durationS": 5.5,
            "fps": 60,
            "keyframes": [
                {"t": 0.0, "shiftX": -0.85, "shiftZ": -0.15},
                {"t": 2.75, "shiftX": 0.85, "shiftZ": 0.20},
                {"t": 5.5, "shiftX": 0.0, "shiftZ": 0.0},
            ],
        },
        "fallback2d": {"mode": "homography-quads"},
    }

    save_manifest_with_budget(manifest, opts.out_dir, allow_oversize=opts.allow_oversize)
    return manifest
