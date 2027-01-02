# /// script
# requires-python = ">=3.13"
# dependencies = ["numpy==2.6.0", "opencv-python-headless==5.1.0.95"]
# ///
"""Measure two local PNG details. Only the resulting observations go to the reviewer."""

import json
import sys
import cv2 as cv
import numpy as np


def caption(image, region):
    x, y, w, h = region
    if (
        x < 0
        or y < 0
        or x + w > image.shape[1]
        or y + h > image.shape[0]
        or min(w, h) < 4
    ):
        return {"visible": None}
    gray = cv.cvtColor(image[y : y + h, x : x + w], cv.COLOR_BGR2GRAY)
    ink = np.abs(gray.astype(float) - np.median(gray)) > 40
    count = int(ink.sum())
    return {
        "visible": bool(count >= 12 and ink.any(axis=0).sum() >= 5),
        "inkPixels": count,
    }


def travel(centers, width):
    if None in centers:
        return "missing thumb"
    a, b = sorted(centers)
    slack = max(2, width * 0.075)
    if abs(a - b) <= slack:
        return "stationary"
    # Compare insets symmetrically. Some controls intentionally protrude at both ends.
    if abs(a + b - width) > slack and (a < 0 or b > width):
        return "overshoot"
    if a >= width / 2 or b <= width / 2 or abs(a + b - width) > slack:
        return "short travel"
    return "opposite endpoints"


def observe(paths, geometry):
    details = []
    for path, state in zip(paths, geometry, strict=True):
        result = {"caption": caption(cv.imread(path), state["caption"])}
        if "box" in state:
            result.update(boxes(cv.imread(path), state["box"]))
        if "track" in state:
            result.update(
                trackWidth=state["track"], thumbCenterFromLeft=state["center"]
            )
        details.append(result)
    output = {"A": details[0], "B": details[1]}
    if (
        all("track" in s for s in geometry)
        and abs(geometry[0]["track"] - geometry[1]["track"]) < 1
    ):
        if any(s.get("clipped") for s in geometry):
            output["travel"] = "overshoot"
            for name, state in zip("AB", geometry):
                if state.get("clipped"):
                    output[name]["thumbClippedAtRailEdge"] = True
                    output[name]["thumbCenterFromLeft"] = None
            return output
        if any(s.get("uncertain") for s in geometry):
            output["travel"] = "unknown"
        else:
            output["travel"] = travel(
                [s["center"] for s in geometry], geometry[0]["track"]
            )
    return output


def locate(path):
    import hashlib, json
    from pathlib import Path

    region = json.loads(Path(path + ".region").read_text())
    if "rail" not in region:
        return region
    # Only open the sibling background from this capture, never a path supplied by metadata.
    background = str(
        Path(path).with_name(
            Path(path).name.removesuffix("-detail.png") + "-background.png"
        )
    )
    if hashlib.sha256(Path(background).read_bytes()).hexdigest() != region["digest"]:
        raise ValueError("changed background")
    x, y, w, h = region["rail"]
    delta = cv.absdiff(cv.imread(path), cv.imread(background)).max(axis=2)
    left = max(0, x - h)
    section = delta[y : y + h, left : x + w + h]
    # Split changed pixels from the local background, including pale thumbs on light rails.
    threshold, _ = cv.threshold(section, 0, 255, cv.THRESH_BINARY + cv.THRESH_OTSU)
    mask = (section > max(2, threshold)).astype("uint8")
    components = cv.connectedComponentsWithStats(mask)[2][1:]
    candidates = [
        (area, int(u + a / 2) + left - x)
        for u, v, a, b, area in components
        if area > 0.12 * h * h and a >= 0.4 * h and b >= 0.4 * h
    ]
    if not candidates:
        # A thumb clipped by overflow can leave a tall, narrow segment touching the rail edge.
        for u, v, a, b, area in components:
            edge = min(abs(u + left - x), abs(u + a + left - x - w))
            if edge <= 2 and b > 0.35 * h and a < b / 2 and area > 0.03 * h * h:
                return {
                    "caption": region["caption"],
                    "track": w,
                    "center": None,
                    "clipped": True,
                }
    if len(candidates) > 1 or (not candidates and np.any(section)):
        return {
            "caption": region["caption"],
            "track": w,
            "center": None,
            "uncertain": True,
        }
    return {
        "caption": region["caption"],
        "track": w,
        "center": candidates[0][1] if candidates else None,
    }


def boxes(image, region):
    result = scan_boxes(image, region)
    if result["checkboxPresence"] != "present":
        return result
    # Anchor both scans on the named box. An adjacent duplicate can be on either side.
    x, y, w, h = region
    other = scan_boxes(image[:, ::-1], [image.shape[1] - x - w, y, w, h])
    left = other["visibleCheckboxMarks"] or []
    result["visibleCheckboxMarks"].extend(left[1:])
    return result


def scan_boxes(image, region):
    x, y, w, h = region
    unknown = {"checkboxPresence": "unknown", "visibleCheckboxMarks": None}
    if (
        min(w, h) < 8
        or x < 3
        or y < 3
        or y + h + 3 > image.shape[0]
        or x + w + 3 > image.shape[1]
    ):
        return unknown
    # Compare against the surrounding surface in color so tinted outlines count.
    patch = image[y - 3 : y + h + 3, x - 3 : x + 3 * w].astype("int16")
    border = np.vstack([patch[:2, : w + 6], patch[-2:, : w + 6]])
    surface = np.median(border, axis=(0, 1))
    contrast = np.abs(patch - surface).max(axis=2)
    mask = (contrast > max(8, 3 * np.median(np.abs(border - surface)))).astype("uint8")
    marks = []
    for u, v, a, b, area in cv.connectedComponentsWithStats(mask)[2][1:]:
        count = round(a / w)
        if (
            count not in (1, 2)
            or abs(a - count * w) > 3
            or abs(b - w) > 3
            or abs(v + b / 2 - 3 - h / 2) > 3
        ):
            continue
        if not marks and abs(u - 3) > 3:
            continue
        if u > 1.65 * w or area < 0.07 * a * b:
            continue
        for index in range(count):
            left = u + round(index * a / count)
            right = u + round((index + 1) * a / count)
            inset = max(4, round(w * 0.18))
            inner = patch[v + inset : v + b - inset, left + inset : right - inset]
            if inner.size == 0:
                return unknown
            shade = np.median(inner, axis=(0, 1))
            ink = np.abs(inner - shade).max(axis=2) > 48
            ys, xs = np.where(ink)
            if len(xs) < 0.025 * ink.size:
                # An unchecked native box may have a white interior even on a dark page.
                # Look for a contrasting outline around the blank interior.
                rim = patch[v : v + b, left:right]
                edges = (rim[0], rim[-1], rim[:, 0], rim[:, -1])
                outlined = all(
                    np.median(np.abs(edge - shade).max(axis=1)) > 32 for edge in edges
                )
                marks.append(
                    "empty"
                    if outlined or np.max(abs(shade - surface)) < 48
                    else "solid"
                )
            else:
                marks.append(
                    "horizontal dash" if np.ptp(xs) > 2 * np.ptp(ys) else "tick"
                )
    if marks:
        return {"checkboxPresence": "present", "visibleCheckboxMarks": marks}
    # A failed shape match is inconclusive. Require a blank slot continuous with its surroundings.
    if (
        contrast[3 : h + 3, 3 : w + 3].max() <= 2
        and np.ptp(border, axis=(0, 1)).max() <= 2
    ):
        return {"checkboxPresence": "absent", "visibleCheckboxMarks": []}
    return unknown


if __name__ == "__main__":
    kind, *paths = sys.argv[1:]
    geometry = [locate(p) for p in paths]
    if any(
        ("box" in g) != (kind == "checkbox") or ("track" in g) != (kind == "switch")
        for g in geometry
    ):
        raise ValueError("Control kind and captured regions disagree")
    print(json.dumps(observe(paths, geometry), allow_nan=False))
