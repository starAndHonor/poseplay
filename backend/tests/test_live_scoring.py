import copy
import numpy as np
import pytest
from test_scoring import sequence
from app.scoring import LiveScorer, mirror_sequence


def frame(s, index):
    return {k: v[index] for k, v in s.items() if k != "times"}


def test_live_identity_and_missing_face_is_not_a_total():
    s = sequence()
    scorer = LiveScorer(s, "combined")
    r = scorer.score(frame(s, 10), s["times"][10])
    assert r["scores"]["body"] > 99 and r["scores"]["expression"] > 99
    assert r["scores"]["total"] > 99 and "timing" not in r["scores"]
    f = frame(s, 10)
    f["face_valid"] = False
    r = scorer.score(f, s["times"][10])
    assert r["scores"]["expression"] is None and r["scores"]["total"] is None
    assert r["scores"]["body"] > 99


def test_live_wrong_pose_and_reference_time_are_respected():
    s = sequence()
    scorer = LiveScorer(s, "body")
    f = frame(s, 10)
    f["pose"] = f["pose"].copy()
    f["pose"][15, 2] += 2
    assert scorer.score(f, s["times"][10])["scores"]["body"] < 90
    with pytest.raises(ValueError):
        scorer.score(f, -1)
    with pytest.raises(ValueError):
        scorer.score(f, 20)


def test_live_neutral_moment_uses_whole_reference_expression_channels():
    s = sequence()
    s["face"][0] = 0
    r = LiveScorer(s, "face").score(frame(s, 0), 0)
    assert r["scores"]["expression"] > 99


def test_live_mirror_uses_shared_sequence_rule():
    s = sequence()
    a = mirror_sequence(s)
    r = LiveScorer(s, "combined", True).score(frame(a, 10), s["times"][10])
    assert r["scores"]["total"] > 99


def test_live_does_not_present_interpolated_reference_as_observed():
    s = sequence()
    s["visibility"][10, 15] = 0
    result = LiveScorer(s, "combined").score(frame(s, 11), s["times"][10])
    assert result["scores"]["body"] is None
    assert result["scores"]["total"] is None
