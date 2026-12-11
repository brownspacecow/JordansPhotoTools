"""Command-line entry point for DJI AEB HDR previews."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .hdr import process_directory


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Align and exposure-fuse sequential AEB photos into JPEG previews "
            "with a quality-review gallery."
        )
    )
    parser.add_argument("input_dir", type=Path, help="Folder containing AEB images")
    parser.add_argument(
        "-o",
        "--output-dir",
        type=Path,
        help="Output folder (default: a sibling folder named <input>_HDR)",
    )
    parser.add_argument(
        "-n",
        "--bracket-size",
        type=int,
        choices=range(2, 10),
        default=3,
        metavar="N",
        help="Images per bracket in natural filename order (default: 3)",
    )
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    output_dir = args.output_dir or args.input_dir.parent / f"{args.input_dir.name}_HDR"
    try:
        reports = process_directory(args.input_dir, output_dir, args.bracket_size)
    except (OSError, ValueError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 2

    review_count = sum(report["needs_review"] for report in reports)
    print(f"Created {len(reports)} HDR previews in {output_dir}")
    print(f"Review gallery: {output_dir / 'review.html'}")
    print(
        f"Automated checks recommend reviewing {review_count} "
        f"of {len(reports)} previews."
    )
    return 0
