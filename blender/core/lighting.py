"""Softbox AREA light rig builder and normalized proxyLight manifest exporter."""

from __future__ import annotations

from dataclasses import dataclass
import math
import bpy
from mathutils import Vector


@dataclass(frozen=True)
class SoftboxSpec:
    id: str
    location: tuple[float, float, float]
    target: tuple[float, float, float]
    size_x: float
    size_y: float
    energy: float
    color: tuple[float, float, float] = (1.0, 1.0, 1.0)
    spread_deg: float = 115.0


def add_softbox_rig(
    specs: list[SoftboxSpec],
    collection: bpy.types.Collection,
) -> tuple[list[bpy.types.Object], list[dict]]:
    """
    Create rectangular Cycles AREA softboxes aimed at their target and return
    both Blender light objects and manifest-ready normalized proxyLights.
    """
    light_objs: list[bpy.types.Object] = []
    raw_weights: list[float] = []
    directions: list[list[float]] = []

    for spec in specs:
        ldata = bpy.data.lights.new(name=f"Light_{spec.id}", type="AREA")
        ldata.shape = "RECTANGLE"
        ldata.size = spec.size_x
        ldata.size_y = spec.size_y
        ldata.energy = spec.energy
        ldata.color = spec.color
        if hasattr(ldata, "spread"):
            ldata.spread = math.radians(spec.spread_deg)

        lobj = bpy.data.objects.new(name=f"Light_{spec.id}", object_data=ldata)
        lobj.location = Vector(spec.location)
        to_target = Vector(spec.target) - Vector(spec.location)
        lobj.rotation_euler = to_target.to_track_quat("-Z", "Y").to_euler()
        lobj.visible_camera = False
        collection.objects.link(lobj)
        light_objs.append(lobj)

        to_light = Vector(spec.location) - Vector(spec.target)
        dist = max(1e-4, to_light.length)
        d = to_light / dist
        directions.append([round(float(d.x), 5), round(float(d.y), 5), round(float(d.z), 5)])
        raw_weights.append(spec.energy / (dist * dist))

    total_w = sum(raw_weights) or 1.0
    proxy_lights = [
        {
            "id": spec.id,
            "direction": directions[i],
            "weight": round(raw_weights[i] / total_w, 4),
        }
        for i, spec in enumerate(specs)
    ]
    return light_objs, proxy_lights
