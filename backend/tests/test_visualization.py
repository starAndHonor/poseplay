import json
import numpy as np
from app.visualization import visual_frame, visual_sequence


def frame():
    return dict(pose=np.arange(99, dtype=float).reshape(33, 3), pose_image=np.zeros((33,3)), visibility=np.ones(33), face=np.arange(8)/10, rotations=np.eye(3), face_valid=True, face_points=np.full((478,3),.25))


def test_visualization_masks_missing_points_and_does_not_mutate_scoring():
    f=frame(); f['visibility'][11]=.1; f['pose'][15]=np.nan
    before=f['pose'].copy()
    result=visual_frame(f, mirror=True)
    assert result['world'][12] is None
    assert result['world'][16] is None
    assert result['world'][13][0] == -f['pose'][14][0]
    assert result['expressions'][1] == f['face'][2]
    assert result['face_points'][0][0] == .75
    np.testing.assert_equal(before,f['pose'])
    json.dumps(result,allow_nan=False)


def test_visualization_supports_old_sequences_and_invalid_faces():
    f=frame(); del f['face_points']; f['face_valid']=np.array(False)
    seq={k:np.stack([v,v]) for k,v in f.items()}; seq['times']=np.array([0.,.1])
    result=visual_sequence(seq)
    assert result['version']==2 and len(result['frames'])==2
    assert result['frames'][0]['face_points']==[]
    assert result['frames'][0]['expressions']==[None]*8
    assert result['frames'][0]['rotation'] is None
    json.dumps(result,allow_nan=False)


def test_visualization_uses_sample_time_and_documents_coordinates():
    f = frame()
    seq = {k: np.stack([v, v]) for k, v in f.items()}
    seq['times'] = np.array([0.0, 0.125])
    result = visual_sequence(seq)
    assert result['frames'][1]['timestamp'] == 0.125
    assert result['coordinates']['landmarks'] == 'x-right_y-down_z-away'
    assert result['coordinates']['face_y'] == 'image-width-units'
    assert result['coordinates']['rotation'] == 'face-geometry-camera'
    assert visual_frame(f, timestamp=0.2)['timestamp'] == 0.2
