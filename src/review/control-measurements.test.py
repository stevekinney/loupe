"""Focused regression tests for the paired control measurement script."""

import runpy
import unittest
from pathlib import Path

import numpy as np

measure = runpy.run_path(
    str(
        Path(__file__).resolve().parents[2]
        / "plugins/loupe/scripts/control-measurements.py"
    )
)


class ControlMeasurements(unittest.TestCase):
    def test_unmarked_outline_on_contrasting_surface(self):
        image = np.full((40, 100, 3), 42, np.uint8)
        image[10:30, 40:60] = 128
        image[12:28, 42:58] = 255
        self.assertEqual(
            measure["boxes"](image, [40, 10, 20, 20])["visibleCheckboxMarks"], ["empty"]
        )
        image[10:30, 40:60] = (240, 100, 0)
        self.assertEqual(
            measure["boxes"](image, [40, 10, 20, 20])["visibleCheckboxMarks"], ["solid"]
        )

    def test_duplicate_on_either_side(self):
        for x in (16, 64):
            image = np.full((40, 100, 3), 255, np.uint8)
            for left in (40, x):
                image[10:30, left : left + 20] = 80
                image[12:28, left + 2 : left + 18] = 255
            self.assertEqual(
                measure["boxes"](image, [40, 10, 20, 20])["visibleCheckboxMarks"],
                ["empty", "empty"],
            )

    def test_both_edges_and_symmetric_protrusion(self):
        for centers, expected in [
            ([-3, 50], "overshoot"),
            ([73, 20], "overshoot"),
            ([-3, 73], "opposite endpoints"),
            ([35, 50], "short travel"),
        ]:
            self.assertEqual(measure["travel"](centers, 70), expected)


if __name__ == "__main__":
    unittest.main()
