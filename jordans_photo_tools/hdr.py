"""Exposure-fuse AEB brackets and create files for image review."""

from __future__ import annotations

import html
import json
import re
from pathlib import Path

import cv2
import numpy as np

SUPPORTED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".tif", ".tiff"}
CLIPPING_REVIEW_PERCENT = 2.0
SHARPNESS_REVIEW_THRESHOLD = 50.0


def natural_sort_key(path: Path) -> list[int | str]:
    return [
        int(part) if part.isdigit() else part.casefold()
        for part in re.split(r"(\d+)", path.name)
    ]


def discover_images(input_dir: Path) -> list[Path]:
    return sorted(
        (
            path
            for path in input_dir.iterdir()
            if path.is_file()
            and path.suffix.casefold() in SUPPORTED_EXTENSIONS
            and not path.stem.casefold().endswith("_hdr")
        ),
        key=natural_sort_key,
    )


def group_brackets(images: list[Path], bracket_size: int) -> list[list[Path]]:
    if bracket_size < 2:
        raise ValueError("Bracket size must be at least 2.")
    if not images:
        raise ValueError("No supported images were found in the input directory.")
    if len(images) % bracket_size:
        raise ValueError(
            f"Found {len(images)} images, which is not divisible by the "
            f"bracket size of {bracket_size}. Check the input folder or set "
            "the correct --bracket-size."
        )
    return [
        images[index : index + bracket_size]
        for index in range(0, len(images), bracket_size)
    ]


def assess_preview(image: np.ndarray) -> dict[str, float | bool]:
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    clipped_pixels = np.any((image <= 2) | (image >= 253), axis=2)
    clipping_percent = float(np.mean(clipped_pixels) * 100)
    sharpness = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    return {
        "clipping_percent": round(clipping_percent, 2),
        "sharpness": round(sharpness, 2),
        "needs_review": (
            clipping_percent >= CLIPPING_REVIEW_PERCENT
            or sharpness < SHARPNESS_REVIEW_THRESHOLD
        ),
    }


def merge_bracket(paths: list[Path], output_path: Path) -> dict[str, float | bool]:
    images = []
    for path in paths:
        image = cv2.imread(str(path), cv2.IMREAD_COLOR)
        if image is None:
            raise ValueError(f"Could not read image: {path}")
        if images and image.shape != images[0].shape:
            raise ValueError(f"Bracket images must have matching dimensions: {path}")
        images.append(image)

    aligned = [image.copy() for image in images]
    cv2.createAlignMTB().process(images, aligned)
    fused = cv2.createMergeMertens().process(aligned)
    preview = np.uint8(np.clip(fused, 0, 1) * 255)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    if not cv2.imwrite(str(output_path), preview):
        raise OSError(f"Could not write preview: {output_path}")
    return assess_preview(preview)


def write_review_page(output_dir: Path, reports: list[dict]) -> None:
    cards = []
    for report in reports:
        status = "Review recommended" if report["needs_review"] else "Looks good"
        sources = ", ".join(html.escape(name) for name in report["source_files"])
        cards.append(
            "<article>"
            f"<h2>{html.escape(report['preview'])}</h2>"
            f'<img src="{html.escape(report["preview"], quote=True)}" '
            f'alt="Merged preview of {sources}">'
            f"<p><strong>{status}</strong></p>"
            f"<p>Sources: {sources}</p>"
            f"<p>Clipped pixels: {report['clipping_percent']}% · "
            f"Sharpness score: {report['sharpness']}</p>"
            "</article>"
        )

    page = (
        "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
        "<title>HDR photo review</title>"
        "<style>body{font:16px sans-serif;max-width:1100px;margin:2rem auto;"
        "padding:0 1rem}article{border-top:1px solid #ccc;padding:1rem 0}"
        "img{max-width:100%;height:auto}h1{margin-bottom:0}</style>"
        "<h1>HDR photo review</h1>"
        "<p>Automated checks are a guide; inspect each preview before delivery.</p>"
        + "".join(cards)
        + "</html>"
    )
    (output_dir / "review.html").write_text(page, encoding="utf-8")


def process_directory(
    input_dir: Path, output_dir: Path, bracket_size: int
) -> list[dict]:
    if not input_dir.is_dir():
        raise ValueError(f"Input directory does not exist: {input_dir}")

    groups = group_brackets(discover_images(input_dir), bracket_size)
    output_dir.mkdir(parents=True, exist_ok=True)
    reports = []
    for index, paths in enumerate(groups, start=1):
        preview_name = f"bracket_{index:03d}_hdr.jpg"
        metrics = merge_bracket(paths, output_dir / preview_name)
        reports.append(
            {
                "preview": preview_name,
                "source_files": [path.name for path in paths],
                **metrics,
            }
        )

    (output_dir / "quality_report.json").write_text(
        json.dumps({"brackets": reports}, indent=2) + "\n", encoding="utf-8"
    )
    write_review_page(output_dir, reports)
    return reports
