import tempfile
import unittest
from pathlib import Path

import cv2
import numpy as np

from jordans_photo_tools.hdr import (
    assess_preview,
    discover_images,
    group_brackets,
    merge_bracket,
    process_directory,
)


class BracketTests(unittest.TestCase):
    def test_discovers_supported_images_in_natural_order(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            for name in ("DJI_10.JPG", "DJI_2.JPG", "notes.txt", "old_HDR.jpg"):
                (folder / name).touch()

            self.assertEqual(
                [path.name for path in discover_images(folder)],
                ["DJI_2.JPG", "DJI_10.JPG"],
            )

    def test_rejects_incomplete_bracket(self):
        with self.assertRaisesRegex(ValueError, "not divisible"):
            group_brackets([Path("one.jpg"), Path("two.jpg")], 3)

    def test_merge_writes_aligned_exposure_fusion_preview(self):
        with tempfile.TemporaryDirectory() as directory:
            folder = Path(directory)
            y, x = np.indices((96, 96))
            scene = np.where((x // 12 + y // 12) % 2, 160, 70).astype(np.uint8)
            paths = []
            for index, scale in enumerate((0.55, 1.0, 1.4)):
                image = np.clip(scene.astype(np.float32) * scale, 0, 255).astype(
                    np.uint8
                )
                path = folder / f"DJI_{index + 1}.jpg"
                self.assertTrue(
                    cv2.imwrite(
                        str(path), cv2.cvtColor(image, cv2.COLOR_GRAY2BGR)
                    )
                )
                paths.append(path)

            output = folder / "preview.jpg"
            metrics = merge_bracket(paths, output)

            self.assertTrue(output.is_file())
            preview = cv2.imread(str(output))
            self.assertEqual(preview.shape, (96, 96, 3))
            self.assertIn("needs_review", metrics)

    def test_quality_check_flags_a_blurry_preview(self):
        blurry = np.full((32, 32, 3), 128, dtype=np.uint8)
        self.assertTrue(assess_preview(blurry)["needs_review"])

    def test_directory_run_creates_review_gallery_and_json(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "input"
            output = root / "output"
            source.mkdir()
            image = np.full((48, 48, 3), 100, dtype=np.uint8)
            for index, level in enumerate((50, 100, 180), start=1):
                path = source / f"DJI_{index}.jpg"
                cv2.imwrite(str(path), np.full_like(image, level))

            reports = process_directory(source, output, 3)

            self.assertEqual(len(reports), 1)
            self.assertTrue((output / "review.html").is_file())
            self.assertTrue((output / "quality_report.json").is_file())
            self.assertTrue((output / "bracket_001_hdr.jpg").is_file())


if __name__ == "__main__":
    unittest.main()
