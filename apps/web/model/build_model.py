"""Build the STILL model from a pinned omnis-keyboard/case directory.

Install that directory's requirements.txt first. No CAD inputs beyond the
public case package and production STL set are needed. Units are mm.
"""

import argparse
import base64
import gzip
import hashlib
import json
from pathlib import Path
import sys

import numpy as np
import trimesh

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("case", type=Path)
parser.add_argument("--out", type=Path, default=Path(__file__).resolve().parents[1] / "src/model/rev0.bin")
args = parser.parse_args()
stl = args.case / "stl"
hashes = {f.name: hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(stl.glob("*.stl"))
          if f.name != "keycap_tray.stl"}
digest = hashlib.sha256("\n".join(f"{k}:{v}" for k, v in hashes.items()).encode()).hexdigest()[:12]
if len(hashes) != 31 or digest != "4c046b25a50c":
    sys.exit(f"Expected omnis-keyboard ff8668be, got {len(hashes)} STLs ({digest})")

sys.path.insert(0, str(args.case.resolve()))
from omnis_case import assembly, battery, bezel, fasteners, geom, keeper, keycaps, left_corner, manifest, parts, shell, upper_lock
from omnis_case.params import HEIGHT

deck_params, p, files = manifest.load_intact_set(stl)
code_digest = json.loads((stl / "build.json").read_text())["code_digest"]
if code_digest != "4efc576ebed5" or manifest.code_digest() != code_digest:
    sys.exit("Mismatched REV.0 case code")
if deck_params != p or set(files.values()) != hashes.keys():
    sys.exit("Mismatched REV.0 assembly")

meshes = {}
instances = []
identity = np.eye(3)
mirror = np.diag([-1., 1., 1.])
flip = np.diag([1., 1., -1.])
upside_down = np.diag([1., -1., -1.])


def encode(array, dtype):
    return base64.b64encode(np.asarray(array, dtype=dtype).tobytes()).decode()


def pack(name, mesh):
    # Split normals at creases but preserve every production triangle.
    smooth = trimesh.graph.smooth_shade(mesh, angle=np.radians(32), facet_minarea=None)
    points = np.rint(smooth.vertices * 256)
    if len(points) > 65536 or np.abs(points).max() > 32767 or len(mesh.faces) != len(smooth.faces):
        raise ValueError(name)
    meshes[name] = [encode(points, "<i2"), encode(np.rint(smooth.vertex_normals * 127), "i1"),
                    encode(smooth.faces, "<u2")]


for filename in hashes:
    stem = Path(filename).stem
    pack(keycaps.KINDS.get(stem, stem), trimesh.load_mesh(stl / filename))

pack("ball", trimesh.creation.icosphere(subdivisions=4, radius=p.ball_d / 2))
pack("switch", keycaps.to_mesh(parts.switch(p)[0]))
pack("lamp", trimesh.creation.box(extents=(p.light_length, p.light_reach, .1)))


def add(side, name, kind, rot=identity, pos=(0, 0, 0), index=-1):
    instances.append(dict(side=side, name=name, kind=kind, id=index,
                          rot=rot.T.flatten().tolist(), pos=np.asarray(pos).tolist()))


def cap(side, index, key, frame, origin, corner=False):
    # parts.place_on_key and left_corner.corner_items: a corner cap turns
    # 180 degrees about Y *before* its rotation about the module's Z axis.
    seat = origin + frame @ [key.u, key.v, p.corner_sink if corner else -key.sink]
    face = mirror @ flip if corner else identity
    rot = frame @ geom.rot_z(key.rot) @ face
    add(side, keycaps.kind(key), "key", rot, seat, index)
    add(side, "switch", "switch", frame @ geom.rot_z(key.rot + key.turn) @ face, seat)
    if key.name in ("space", "enter"):
        lip = -key.cap_d / 2 - p.wide_well_gap
        add(side, "lamp", "lamp", rot, seat + rot @ [0, lip - p.light_reach / 2, p.top])


def half(side):
    lay = assembly.layout(p, side)
    right = side == "right"
    reflect = mirror if right else identity
    deck, origin = shell.frame(p, lay)
    deck, origin = reflect @ deck, reflect @ origin
    cup, centre = shell.ball_cup_frame(p, lay)
    cup, centre = reflect @ cup, reflect @ centre

    # These STLs already include the right-hand reflection at print time.
    add(side, side + "_foot", "body")
    add(side, side + "_base", "body", identity, [0, 0, p.foot_h])
    add(side, side + "_plate", "plate", deck @ reflect, origin - deck[:, 2] * p.seat_t)
    add(side, side + "_battery_cap", "body")
    for name, shape, undo in (("roof", battery.roof(), geom.rot_x(90)),
                              ("leaf", battery.leaf(), geom.rot_y(-90))):
        # Undo battery.printpart, keeping the spring in its unloaded shape.
        z = geom.move(shape, undo.T, np.zeros(3)).bounding_box()[2]
        rot = reflect @ undo @ reflect
        add(side, side + "_battery_" + name, "body", rot, rot[:, 2] * z)
    rear, at = fasteners.rear_frame(p, lay)
    add(side, "rear_switch_slider", "body", reflect @ rear @ upside_down,
        reflect @ (at + rear @ [p.switch_x, 0, 6.85]))
    for x, y in p.plate_locators:
        add(side, "plate_key", "plate", deck @ upside_down, origin + deck @ [x, y, p.key_depth - p.seat_t])

    # Typing order from firmware/omnis-core/src/pins.rs.
    for i in range(30):
        col = i % 10
        if (col >= 5) == right:
            cap(side, i, lay.key(f"c{9 - col if right else col}r{2 - i // 10}"), deck, origin)
    names = ("thumb3", "thumb2", "enter") if right else ("thumb2", "space", "thumb3")
    for i, name in enumerate(names, 36 if right else 33):
        cap(side, i, lay.key(name), deck, origin)

    if right:
        add(side, "right_ball_cup", "trim", cup @ mirror, centre)
        # The common keeper is printed flat and unmirrored. As in keeper_checks,
        # use its local Y symmetry to keep all three world rotations right-handed.
        for seat in range(3):
            frame, at = keeper.frame(seat)
            rot = cup @ frame @ np.diag([1, -np.linalg.det(frame), 1])
            add(side, "right_ball_keeper", "trim", rot, centre + cup @ at + rot[:, 2] * keeper.F)
        add(side, "right_ball_bezel", "trim", cup @ mirror, centre - cup[:, 2] * bezel.HEIGHT)
        add(side, "ball", "ball", identity, reflect @ shell.ball_centre(p))
        return

    add(side, "left_corner_module", "trim", cup, centre)
    add(side, "left_control_frame", "trim", cup, centre - cup[:, 2] * HEIGHT)
    # Reverse both print poses as in upper_lock.in_place.
    add(side, "left_corner_bridge", "trim", cup @ geom.rot_y(180),
        centre + cup @ [0, 20, upper_lock.REAR])
    add(side, "left_corner_latch", "trim", cup @ geom.rot_x(-90),
        centre + cup @ [0, upper_lock.tail_y(), upper_lock.REAR + 2.8])
    for x, y in p.clamp_screws:
        add(side, "left_corner_clamp", "trim", cup @ flip,
            centre + cup @ [x, y, parts.ball_cup_flange_top_z(p) + 3])
    # Undo the journal's print transform (case/build.py, all_parts).
    journal = cup @ geom.rot_y(-90)
    add(side, "left_wheel_journal", "trim", journal,
        centre - journal[:, 2] * left_corner.JOURNAL_BED)
    saddle = cup @ geom.rot_y(90 * p.encoder_side)
    add(side, "left_encoder_retainer", "trim", saddle,
        centre + saddle[:, 2] * abs(left_corner.encoder_transform(p)[1][0]))
    # Undo dial_print before applying dial_frame. The STL's z=0 is the
    # outer face of the web, not the centre or the contact point.
    drum, shaft = left_corner.dial_frame(p)
    add(side, "left_wheel", "dial", cup @ drum @ flip, centre + cup @ (shaft + drum[:, 2] * p.dial_t))
    # Keep the 39 original editor IDs, including the thumbs at 33–38.
    corner_ids = {"click1": 30, "click2": 31, "voice": 32, "macro": 39}
    for key in left_corner.keys(p):
        cap(side, corner_ids[key.name], key, cup, centre, corner=True)


for side in assembly.SIDES:
    half(side)
if {part["name"] for part in instances} != meshes.keys():
    sys.exit("Unplaced or missing meshes")

# The label sits on the dish (or sloping thumb surface), not the seat.
heights = {name: keycaps.height(name, 0., 0.) for name in keycaps.FILES}
model = dict(meshes=meshes, parts=instances, stl=hashes, heights=heights)
args.out.write_bytes(gzip.compress(json.dumps(model, separators=(",", ":")).encode(), compresslevel=9, mtime=0))
print(f"{args.out}: {len(hashes)} STLs ({digest}), {len(instances)} parts, {args.out.stat().st_size} bytes")
