"""Vehicle detection on camera pictures and clips (YOLO11s through ONNX Runtime, no PyTorch needed)."""
import threading
from pathlib import Path

import cv2
import numpy as np

MODEL = Path(__file__).parent / "models" / "yolo11s.onnx"
VEHICLES = {2: "car", 3: "motorcycle", 5: "bus", 7: "truck"}
SIZE, CONF, IOU = 640, 0.25, 0.5
_net, _lock = None, threading.Lock()


def _session():
    global _net
    if _net is None:
        import onnxruntime as ort

        opt = ort.SessionOptions()
        opt.intra_op_num_threads = 4  # leave the rest of the computer usable
        _net = ort.InferenceSession(str(MODEL), opt, providers=["CPUExecutionProvider"])
    return _net


def detect(img: np.ndarray) -> list[dict]:
    """Vehicles in one BGR picture. Boxes are fractions of the width and height, so they fit any display size."""
    h, w = img.shape[:2]
    k = SIZE / max(h, w)
    nw, nh = round(w * k), round(h * k)
    pad = np.full((SIZE, SIZE, 3), 114, np.uint8)
    pad[:nh, :nw] = cv2.resize(img, (nw, nh), interpolation=cv2.INTER_LINEAR if k > 1 else cv2.INTER_AREA)
    x = pad[:, :, ::-1].transpose(2, 0, 1)[None].astype(np.float32) / 255
    with _lock:
        out = _session().run(None, {"images": x})[0][0]  # 84 x 8400: centre, size, then a score per class
    ids = list(VEHICLES)
    score = out[4:][ids]
    best, conf = score.argmax(0), score.max(0)
    keep = conf > CONF
    b, best, conf = out[:4, keep].T, best[keep], conf[keep]
    if not len(b):
        return []
    xywh = np.c_[b[:, 0] - b[:, 2] / 2, b[:, 1] - b[:, 3] / 2, b[:, 2], b[:, 3]]
    pick = np.array(cv2.dnn.NMSBoxes(xywh.tolist(), conf.tolist(), CONF, IOU)).flatten()
    res = []
    for i in pick:
        x0, y0, bw, bh = xywh[i] / k
        res.append({"kind": VEHICLES[ids[best[i]]], "conf": round(float(conf[i]), 2),
                    "box": [round(float(v), 4) for v in (x0 / w, y0 / h, bw / w, bh / h)]})
    return res


def read(data: bytes, suffix: str) -> tuple[np.ndarray, list[dict], int]:
    """A picture, or a clip. For a clip, takes the frame with the typical (median) count so one odd frame can't skew it."""
    if suffix.lower() in (".mp4", ".mov", ".avi", ".webm", ".mkv"):
        import os
        import tempfile

        fd, name = tempfile.mkstemp(suffix)
        try:
            os.write(fd, data)
            os.close(fd)
            cap = cv2.VideoCapture(name)
            total = int(cap.get(cv2.CAP_PROP_FRAME_COUNT)) or 1
            shots = []
            for i in range(5):
                cap.set(cv2.CAP_PROP_POS_FRAMES, int(total * (i + 0.5) / 5))
                ok, frame = cap.read()
                if ok:
                    shots.append((frame, detect(frame)))
            cap.release()
        finally:
            os.unlink(name)
        if not shots:
            raise ValueError("That clip could not be read")
        shots.sort(key=lambda s: len(s[1]))
        frame, found = shots[len(shots) // 2]
        return frame, found, len(shots)
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("That picture could not be read")
    return img, detect(img), 1


def broken(img: np.ndarray) -> bool:
    """A camera that is offline often sends a mostly one-colour picture. Counting that would report an empty road."""
    _, n = np.unique(img.reshape(-1, 3) // 4, axis=0, return_counts=True)
    return n.max() / (img.shape[0] * img.shape[1]) > 0.4
