import copy
import numpy as np
import pytest
from app.scoring import compare_sequences, dtw_path, QualityError


def sequence(n=46):
    p = np.zeros((n, 33, 3))
    for j, xyz in {
        11: (-0.3, -1, 0),
        12: (0.3, -1, 0),
        13: (-0.6, -0.7, 0),
        14: (0.6, -0.7, 0),
        15: (-0.7, -0.3, 0.2),
        16: (0.7, -0.3, 0.2),
        23: (-0.2, 0, 0),
        24: (0.2, 0, 0),
    }.items():
        p[:, j] = xyz
    p[:, 15, 1] += 0.25 * np.sin(np.linspace(0, 2 * np.pi, n))
    b = np.zeros((n, 8))
    b[:, 0] = 0.4 + 0.3 * np.sin(np.linspace(0, 2 * np.pi, n))
    return dict(
        times=np.linspace(0, 3, n),
        pose=p,
        visibility=np.ones((n, 33)),
        face=b,
        rotations=np.tile(np.eye(3), (n, 1, 1)),
        face_valid=np.ones(n, dtype=bool),
    )


def test_identical_video_scores_near_100():
    s = sequence()
    r = compare_sequences(s, s, "combined")
    assert r["scores"]["total"] > 99
    assert len(r["timeline"]) == len(s["times"])


def test_wrong_depth_lowers_body_score():
    s = sequence()
    a = copy.deepcopy(s)
    a["pose"][:, 15, 2] += 1.5
    assert compare_sequences(s, a, "body")["scores"]["body"] < 90


def test_stationary_attempt_is_not_a_good_dynamic_imitation():
    s = sequence()
    a = copy.deepcopy(s)
    a["face"][:] = s["face"][0]
    assert compare_sequences(s, a, "face")["scores"]["expression"] < 50


def test_missing_face_rejects_combined_but_body_works():
    s = sequence()
    a = copy.deepcopy(s)
    a["face_valid"][:] = False
    with pytest.raises(QualityError, match="面部"):
        compare_sequences(s, a, "combined")
    assert compare_sequences(s, a, "body")["scores"]["total"] > 99


def test_low_visibility_cannot_hide_wrong_joint():
    s = sequence()
    a = copy.deepcopy(s)
    a["visibility"][:, 15] = 0
    with pytest.raises(QualityError):
        compare_sequences(s, a, "body")


def test_dtw_has_fixed_endpoints_and_monotonic_path():
    x = np.linspace(0, 1, 46)
    y = np.linspace(0, 1, 53) ** 1.1
    p = dtw_path(abs(x[:, None] - y[None, :]))
    assert p[0] == (0, 0) and p[-1] == (45, 52)
    assert all(
        0 <= b[0] - a[0] <= 1 and 0 <= b[1] - a[1] <= 1 for a, b in zip(p, p[1:])
    )


def test_translation_and_scale_do_not_change_score():
    s = sequence()
    a = copy.deepcopy(s)
    a["pose"] = a["pose"] * 2 + [3, 2, 1]
    assert compare_sequences(s, a, "body")["scores"]["total"] > 99


def test_face_difference_lowers_score():
    s = sequence()
    a = copy.deepcopy(s)
    a["face"][:, 0] = 0.95
    assert compare_sequences(s, a, "face")["scores"]["expression"] < 75


def test_upper_body_does_not_require_hips_in_frame():
    s = sequence()
    s["visibility"][:, 23:25] = 0
    assert compare_sequences(s, s, "combined")["scores"]["total"] > 99


def test_mirror_rule_swaps_outer_brows_and_arms():
    s = sequence()
    s["face"] = np.zeros((46, 8))
    s["face"][:, 6] = 0.7
    a = copy.deepcopy(s)
    for l, r in [(11, 12), (13, 14), (15, 16), (23, 24)]:
        a["pose"][:, [l, r]] = a["pose"][:, [r, l]]
    a["pose"][:, :, 0] *= -1
    a["face"][:, 6] = 0
    a["face"][:, 7] = 0.7
    assert compare_sequences(s, a, "combined", True)["scores"]["total"] > 99
