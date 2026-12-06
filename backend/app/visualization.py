"""Finite, quality-masked visualization data; never modifies scoring inputs."""

import numpy as np
from app.scoring import FACE_NAMES, mirror_sequence

COORDINATES = {
    "landmarks": "x-right_y-down_z-away",
    "face_y": "image-width-units",
    "rotation": "face-geometry-camera",
    "depth": "monocular-estimate",
}


def finite_points(values, confidence=None):
    return [
        p.tolist()
        if np.isfinite(p).all() and (confidence is None or confidence[i] >= 0.5)
        else None
        for i, p in enumerate(values)
    ]


def visual_frame(seq, index=None, mirror=False, timestamp=None):
    frame = {
        k: v[index] if index is not None and isinstance(v, np.ndarray) else v
        for k, v in seq.items()
    }
    world = np.array(frame["pose"], copy=True)
    visibility = frame["visibility"]
    face = np.array(frame.get("face_points", np.full((478, 3), np.nan)), copy=True)
    coefficients = np.array(frame["face"], copy=True)
    rotation = np.array(frame["rotations"], copy=True)
    if mirror:
        mirrored = mirror_sequence({
            k: np.expand_dims(frame[k], 0)
            for k in ("pose", "visibility", "pose_image", "face", "rotations", "face_valid")
        })
        world, visibility = mirrored["pose"][0], mirrored["visibility"][0]
        coefficients, rotation = mirrored["face"][0], mirrored["rotations"][0]
        face[:, 0] = 1 - face[:, 0]
    face_valid = bool(frame["face_valid"])
    if index is not None and "times" in seq:
        timestamp = float(seq["times"][index])
    return dict(
        timestamp=timestamp,
        world=finite_points(world, visibility),
        face_points=finite_points(face) if face_valid else [],
        expressions=[float(x) if np.isfinite(x) and face_valid else None for x in coefficients],
        rotation=rotation.tolist() if face_valid and np.isfinite(rotation).all() else None,
    )


def visual_sequence(seq, mirror=False):
    return dict(
        version=2,
        coordinates=COORDINATES,
        times=seq["times"].tolist(),
        expression_names=FACE_NAMES,
        frames=[visual_frame(seq, i, mirror) for i in range(len(seq["times"]))],
    )
