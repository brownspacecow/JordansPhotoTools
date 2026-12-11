# JordansPhotoTools

Merge DJI Mini 3 AEB photo brackets into aligned, exposure-fused JPEG previews
and review them in a browser before delivery.

## Install

```sh
python -m pip install .
```

## Merge and review

Copy one shoot's JPEG, PNG, or TIFF exposures into a folder, then run:

```sh
jordans-photo-tools ./AEB-photos
```

By default, the tool groups images in natural filename order in sets of three
and writes previews to a sibling `AEB-photos_HDR` folder. For five-shot AEB,
use `--bracket-size 5`; to choose another output folder, use
`--output-dir ./HDR-previews`. Brackets must contain a complete number of
images. The tool aligns each bracket, exposure-fuses it, and saves an
`*_hdr.jpg`-style preview, a `quality_report.json`, and a `review.html` gallery.
Open `review.html` to inspect each preview and any automated review flags.

The checks flag previews with substantial clipped highlights/shadows or low
sharpness. They are only a screening aid, not a substitute for checking each
image. The output is a tone-mapped JPEG for client delivery rather than a
high-bit-depth HDR master. DNG/RAW inputs are not supported; export JPEGs from
the camera or DJI software first.

## GitHub Pages site

The browser version is in [`site/`](site/) and merges JPEG/PNG brackets at
their native pixel scale on your device without resizing. It does not upload
photos. Alignment can trim small misaligned borders. Select one shoot's
images, choose the number of exposures per bracket, and download each
lossless PNG preview after reviewing it.

To publish the site, open the repository's **Settings → Pages**, choose
**GitHub Actions** as the build and deployment source, then push to `main`.
The workflow at `.github/workflows/pages.yml` publishes the `site/` folder.
The deployment URL appears in the workflow run and the Pages settings.