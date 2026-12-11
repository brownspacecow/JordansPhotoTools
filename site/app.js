"use strict";

const MAX_IMAGE_EDGE = 2000;
const REGISTRATION_SAMPLE_STEP = 4;
const MAX_SHIFT = 8;
const MAX_PYRAMID_LEVELS = 5;
const CLIPPING_REVIEW_PERCENT = 2;
const SHARPNESS_REVIEW_THRESHOLD = 50;

const photoInput = document.querySelector("#photos");
const bracketSizeInput = document.querySelector("#bracket-size");
const mergeButton = document.querySelector("#merge");
const selection = document.querySelector("#selection");
const statusMessage = document.querySelector("#status");
const results = document.querySelector("#results");
const gallery = document.querySelector("#gallery");
let resultUrls = [];

function setStatus(message, isError = false) {
  statusMessage.textContent = message;
  statusMessage.dataset.error = String(isError);
}

function supportedImage(file) {
  return /\.(jpe?g|png)$/i.test(file.name);
}

function updateSelection() {
  const files = Array.from(photoInput.files || []).filter(supportedImage);
  const bracketSize = Number(bracketSizeInput.value);
  selection.textContent = files.length
    ? `${files.length} photo${files.length === 1 ? "" : "s"} selected · ${
        Math.floor(files.length / bracketSize)
      } complete bracket${Math.floor(files.length / bracketSize) === 1 ? "" : "s"}`
    : "";
  mergeButton.disabled = files.length === 0;
  if (files.length && files.length % bracketSize !== 0) {
    setStatus(
      `${files.length} photos selected. Choose a bracket size that divides evenly into the total.`,
      true
    );
  } else if (files.length) {
    setStatus("Photos are ready. They will be sorted by filename before merging.");
  }
}

function luminancePixels(imageData) {
  const { data, width, height } = imageData;
  const gray = new Float32Array(width * height);
  for (let pixel = 0, offset = 0; pixel < gray.length; pixel++, offset += 4) {
    gray[pixel] =
      0.2126 * data[offset] + 0.7152 * data[offset + 1] + 0.0722 * data[offset + 2];
  }
  return gray;
}

function findTranslation(reference, candidate) {
  if (reference.width !== candidate.width || reference.height !== candidate.height) {
    throw new Error("All photos in a bracket must have the same dimensions.");
  }

  const ref = luminancePixels(reference);
  const other = luminancePixels(candidate);
  const width = reference.width;
  const height = reference.height;
  const limitX = Math.min(MAX_SHIFT, Math.floor(width / 5));
  const limitY = Math.min(MAX_SHIFT, Math.floor(height / 5));
  let best = { x: 0, y: 0, score: -Infinity };
  const margin = Math.max(limitX, limitY) + 1;

  for (let dy = -limitY; dy <= limitY; dy++) {
    for (let dx = -limitX; dx <= limitX; dx++) {
      let sumA = 0;
      let sumB = 0;
      let sumAA = 0;
      let sumBB = 0;
      let sumAB = 0;
      let count = 0;

      for (let y = margin; y < height - margin; y += REGISTRATION_SAMPLE_STEP) {
        const refRow = y * width;
        const otherRow = (y + dy) * width;
        for (let x = margin; x < width - margin; x += REGISTRATION_SAMPLE_STEP) {
          const a = ref[refRow + x];
          const b = other[otherRow + x + dx];
          sumA += a;
          sumB += b;
          sumAA += a * a;
          sumBB += b * b;
          sumAB += a * b;
          count++;
        }
      }

      const covariance = sumAB - (sumA * sumB) / count;
      const varianceA = sumAA - (sumA * sumA) / count;
      const varianceB = sumBB - (sumB * sumB) / count;
      const score = covariance / Math.sqrt(varianceA * varianceB || 1);
      if (score > best.score) best = { x: dx, y: dy, score };
    }
  }

  return { x: best.x, y: best.y };
}

function alignBracket(images) {
  const reference = images[0];
  const offsets = [{ x: 0, y: 0 }];
  for (let i = 1; i < images.length; i++) {
    offsets.push(findTranslation(reference, images[i]));
  }

  const width = reference.width;
  const height = reference.height;
  const left = Math.ceil(Math.max(0, ...offsets.map((offset) => -offset.x)));
  const top = Math.ceil(Math.max(0, ...offsets.map((offset) => -offset.y)));
  const right = Math.floor(Math.min(width, ...offsets.map((offset) => width - offset.x)));
  const bottom = Math.floor(Math.min(height, ...offsets.map((offset) => height - offset.y)));
  if (right <= left || bottom <= top) {
    throw new Error("Could not find a usable overlap between these photos.");
  }

  return images.map((image, index) => {
    const source = document.createElement("canvas");
    source.width = width;
    source.height = height;
    source.getContext("2d").putImageData(image, 0, 0);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(source, -offsets[index].x, -offsets[index].y);
    return context.getImageData(left, top, right - left, bottom - top);
  });
}

function downsamplePixels(source, width, height, channels) {
  const nextWidth = Math.max(1, Math.ceil(width / 2));
  const nextHeight = Math.max(1, Math.ceil(height / 2));
  const next = new Float32Array(nextWidth * nextHeight * channels);

  for (let y = 0; y < nextHeight; y++) {
    for (let x = 0; x < nextWidth; x++) {
      const target = (y * nextWidth + x) * channels;
      let count = 0;
      for (let dy = 0; dy < 2; dy++) {
        const sourceY = y * 2 + dy;
        if (sourceY >= height) continue;
        for (let dx = 0; dx < 2; dx++) {
          const sourceX = x * 2 + dx;
          if (sourceX >= width) continue;
          const sourceOffset = (sourceY * width + sourceX) * channels;
          for (let channel = 0; channel < channels; channel++) {
            next[target + channel] += source[sourceOffset + channel];
          }
          count++;
        }
      }
      for (let channel = 0; channel < channels; channel++) {
        next[target + channel] /= count;
      }
    }
  }
  return { data: next, width: nextWidth, height: nextHeight };
}

function upsamplePixels(source, sourceWidth, sourceHeight, width, height, channels) {
  const expanded = new Float32Array(width * height * channels);
  const scaleX = sourceWidth / width;
  const scaleY = sourceHeight / height;

  for (let y = 0; y < height; y++) {
    const sourceY = Math.max(0, (y + 0.5) * scaleY - 0.5);
    const y0 = Math.floor(sourceY);
    const y1 = Math.min(sourceHeight - 1, y0 + 1);
    const fractionY = sourceY - y0;
    for (let x = 0; x < width; x++) {
      const sourceX = Math.max(0, (x + 0.5) * scaleX - 0.5);
      const x0 = Math.floor(sourceX);
      const x1 = Math.min(sourceWidth - 1, x0 + 1);
      const fractionX = sourceX - x0;
      const target = (y * width + x) * channels;
      const topLeft = (y0 * sourceWidth + x0) * channels;
      const topRight = (y0 * sourceWidth + x1) * channels;
      const bottomLeft = (y1 * sourceWidth + x0) * channels;
      const bottomRight = (y1 * sourceWidth + x1) * channels;

      for (let channel = 0; channel < channels; channel++) {
        const top =
          source[topLeft + channel] * (1 - fractionX) +
          source[topRight + channel] * fractionX;
        const bottom =
          source[bottomLeft + channel] * (1 - fractionX) +
          source[bottomRight + channel] * fractionX;
        expanded[target + channel] = top * (1 - fractionY) + bottom * fractionY;
      }
    }
  }
  return expanded;
}

function createWeightPyramid(image) {
  const { width, height, data } = image;
  const gray = luminancePixels(image);
  const weights = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      const offset = pixel * 4;
      const r = data[offset] / 255;
      const g = data[offset + 1] / 255;
      const b = data[offset + 2] / 255;
      const center = gray[pixel];
      const left = x > 0 ? gray[pixel - 1] : center;
      const right = x + 1 < width ? gray[pixel + 1] : center;
      const above = y > 0 ? gray[pixel - width] : center;
      const below = y + 1 < height ? gray[pixel + width] : center;
      const contrast = Math.abs(4 * center - left - right - above - below);
      const average = (r + g + b) / 3;
      const saturation = Math.sqrt(
        ((r - average) ** 2 + (g - average) ** 2 + (b - average) ** 2) / 3
      );
      const luminance = center / 255;
      const exposure = Math.exp(-((luminance - 0.5) ** 2) / (2 * 0.2 ** 2));
      weights[pixel] = Math.max(contrast, 0.0001) * (saturation + 0.0001) * exposure;
    }
  }

  const pyramid = [weights];
  let levelWidth = width;
  let levelHeight = height;
  while (
    pyramid.length < MAX_PYRAMID_LEVELS &&
    (levelWidth > 1 || levelHeight > 1)
  ) {
    const next = downsamplePixels(
      pyramid[pyramid.length - 1],
      levelWidth,
      levelHeight,
      1
    );
    pyramid.push(next.data);
    levelWidth = next.width;
    levelHeight = next.height;
  }
  return pyramid;
}

function mergeExposures(images) {
  const { width, height } = images[0];
  const weightPyramids = images.map(createWeightPyramid);
  const levelWidths = [width];
  const levelHeights = [height];
  while (levelWidths.length < weightPyramids[0].length) {
    const previousLevel = levelWidths.length - 1;
    levelWidths.push(Math.max(1, Math.ceil(levelWidths[previousLevel] / 2)));
    levelHeights.push(Math.max(1, Math.ceil(levelHeights[previousLevel] / 2)));
  }

  const weightSums = levelWidths.map((levelWidth, level) => {
    const sum = new Float32Array(levelWidth * levelHeights[level]);
    for (const pyramid of weightPyramids) {
      const weights = pyramid[level];
      for (let pixel = 0; pixel < sum.length; pixel++) {
        sum[pixel] += weights[pixel];
      }
    }
    return sum;
  });
  const fusedPyramid = levelWidths.map(
    (levelWidth, level) => new Float32Array(levelWidth * levelHeights[level] * 3)
  );

  for (let imageIndex = 0; imageIndex < images.length; imageIndex++) {
    const image = images[imageIndex];
    let gaussian = new Float32Array(width * height * 3);
    for (let pixel = 0; pixel < width * height; pixel++) {
      const sourceOffset = pixel * 4;
      const targetOffset = pixel * 3;
      gaussian[targetOffset] = image.data[sourceOffset];
      gaussian[targetOffset + 1] = image.data[sourceOffset + 1];
      gaussian[targetOffset + 2] = image.data[sourceOffset + 2];
    }

    for (let level = 0; level < levelWidths.length; level++) {
      let laplacian = gaussian;
      if (level + 1 < levelWidths.length) {
        const next = downsamplePixels(
          gaussian,
          levelWidths[level],
          levelHeights[level],
          3
        );
        const expanded = upsamplePixels(
          next.data,
          next.width,
          next.height,
          levelWidths[level],
          levelHeights[level],
          3
        );
        laplacian = new Float32Array(gaussian.length);
        for (let value = 0; value < gaussian.length; value++) {
          laplacian[value] = gaussian[value] - expanded[value];
        }
        gaussian = next.data;
      }

      const weights = weightPyramids[imageIndex][level];
      const sum = weightSums[level];
      const fused = fusedPyramid[level];
      for (let pixel = 0; pixel < sum.length; pixel++) {
        const weight = weights[pixel] / Math.max(sum[pixel], 1e-20);
        const offset = pixel * 3;
        fused[offset] += laplacian[offset] * weight;
        fused[offset + 1] += laplacian[offset + 1] * weight;
        fused[offset + 2] += laplacian[offset + 2] * weight;
      }
    }
  }

  let reconstructed = fusedPyramid[fusedPyramid.length - 1];
  let reconstructedWidth = levelWidths[levelWidths.length - 1];
  let reconstructedHeight = levelHeights[levelHeights.length - 1];
  for (let level = fusedPyramid.length - 2; level >= 0; level--) {
    const expanded = upsamplePixels(
      reconstructed,
      reconstructedWidth,
      reconstructedHeight,
      levelWidths[level],
      levelHeights[level],
      3
    );
    const details = fusedPyramid[level];
    for (let value = 0; value < expanded.length; value++) {
      expanded[value] += details[value];
    }
    reconstructed = expanded;
    reconstructedWidth = levelWidths[level];
    reconstructedHeight = levelHeights[level];
  }

  const output = new ImageData(width, height);
  const pixelCount = width * height;
  let clipped = 0;
  for (let pixel = 0; pixel < pixelCount; pixel++) {
    const sourceOffset = pixel * 3;
    const outputOffset = pixel * 4;
    const red = Math.max(0, Math.min(255, reconstructed[sourceOffset]));
    const green = Math.max(0, Math.min(255, reconstructed[sourceOffset + 1]));
    const blue = Math.max(0, Math.min(255, reconstructed[sourceOffset + 2]));
    output.data[outputOffset] = red;
    output.data[outputOffset + 1] = green;
    output.data[outputOffset + 2] = blue;
    output.data[outputOffset + 3] = 255;
    if (red <= 2 || green <= 2 || blue <= 2 || red >= 253 || green >= 253 || blue >= 253) {
      clipped++;
    }
  }

  const gray = luminancePixels(output);
  let laplacianSum = 0;
  let laplacianSquaredSum = 0;
  let samples = 0;
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const pixel = y * width + x;
      const laplacian =
        4 * gray[pixel] -
        gray[pixel - 1] -
        gray[pixel + 1] -
        gray[pixel - width] -
        gray[pixel + width];
      laplacianSum += laplacian;
      laplacianSquaredSum += laplacian * laplacian;
      samples++;
    }
  }
  const mean = laplacianSum / Math.max(samples, 1);
  const sharpness = laplacianSquaredSum / Math.max(samples, 1) - mean * mean;
  const clippingPercent = (clipped / pixelCount) * 100;
  return {
    image: output,
    clippingPercent: Number(clippingPercent.toFixed(2)),
    sharpness: Number(sharpness.toFixed(2)),
    needsReview:
      clippingPercent >= CLIPPING_REVIEW_PERCENT ||
      sharpness < SHARPNESS_REVIEW_THRESHOLD,
  };
}

function drawResult(report, sourceNames, bracketNumber) {
  const canvas = document.createElement("canvas");
  canvas.width = report.image.width;
  canvas.height = report.image.height;
  canvas.getContext("2d").putImageData(report.image, 0, 0);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error("Could not create a JPEG preview."));
        return;
      }
      const url = URL.createObjectURL(blob);
      resultUrls.push(url);
      const fileName = `bracket_${String(bracketNumber).padStart(3, "0")}_hdr.jpg`;
      const card = document.createElement("article");
      card.className = "result-card";

      const preview = document.createElement("img");
      preview.className = "result-image";
      preview.src = url;
      preview.alt = `HDR preview of ${sourceNames.join(", ")}`;

      const body = document.createElement("div");
      body.className = "card-body";
      const titleRow = document.createElement("div");
      titleRow.className = "card-title-row";
      const title = document.createElement("h3");
      title.textContent = fileName;
      const flag = document.createElement("span");
      flag.className = `review-flag${report.needsReview ? " warn" : ""}`;
      flag.textContent = report.needsReview ? "Review recommended" : "Looks good";
      titleRow.append(title, flag);

      const sources = document.createElement("p");
      sources.className = "sources";
      sources.textContent = `Sources: ${sourceNames.join(", ")}`;
      const metrics = document.createElement("div");
      metrics.className = "metrics";
      const clipping = document.createElement("span");
      clipping.className = "metric";
      clipping.textContent = `Clipped pixels: ${report.clippingPercent}%`;
      const sharpness = document.createElement("span");
      sharpness.className = "metric";
      sharpness.textContent = `Sharpness: ${report.sharpness}`;
      metrics.append(clipping, sharpness);

      const download = document.createElement("a");
      download.className = "download-link";
      download.href = url;
      download.download = fileName;
      download.textContent = "Download JPEG";
      body.append(titleRow, sources, metrics, download);
      card.append(preview, body);
      gallery.append(card);
      resolve();
    }, "image/jpeg", 0.94);
  });
}

async function prepareBracket(files) {
  const bitmaps = await Promise.all(files.map((file) => createImageBitmap(file)));
  try {
    const reference = bitmaps[0];
    if (bitmaps.some((image) => image.width !== reference.width || image.height !== reference.height)) {
      throw new Error("All photos in a bracket must have the same dimensions.");
    }
    const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(reference.width, reference.height));
    const width = Math.max(1, Math.round(reference.width * scale));
    const height = Math.max(1, Math.round(reference.height * scale));
    const pixels = [];
    for (const image of bitmaps) {
      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      context.drawImage(image, 0, 0, width, height);
      pixels.push(context.getImageData(0, 0, width, height));
    }
    return pixels;
  } finally {
    bitmaps.forEach((image) => image.close());
  }
}

async function mergeAll() {
  const files = Array.from(photoInput.files || [])
    .filter(supportedImage)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" }));
  const bracketSize = Number(bracketSizeInput.value);

  if (!files.length) {
    setStatus("Choose JPEG or PNG photos first.", true);
    return;
  }
  if (files.length % bracketSize !== 0) {
    setStatus(
      `${files.length} photos do not make complete brackets of ${bracketSize}. Adjust the bracket size or selection.`,
      true
    );
    return;
  }

  resultUrls.forEach((url) => URL.revokeObjectURL(url));
  resultUrls = [];
  gallery.replaceChildren();
  results.hidden = true;
  mergeButton.disabled = true;

  try {
    const bracketCount = files.length / bracketSize;
    for (let index = 0; index < bracketCount; index++) {
      setStatus(`Merging bracket ${index + 1} of ${bracketCount}…`);
      await new Promise((resolve) => requestAnimationFrame(resolve));
      const bracketFiles = files.slice(index * bracketSize, (index + 1) * bracketSize);
      const pixels = await prepareBracket(bracketFiles);
      const aligned = alignBracket(pixels);
      const report = mergeExposures(aligned);
      await drawResult(report, bracketFiles.map((file) => file.name), index + 1);
    }
    results.hidden = false;
    setStatus(
      `Finished merging ${bracketCount} bracket${bracketCount === 1 ? "" : "s"}. Download and inspect each preview.`
    );
  } catch (error) {
    setStatus(error instanceof Error ? error.message : "Something went wrong while merging these photos.", true);
  } finally {
    mergeButton.disabled = false;
  }
}

photoInput.addEventListener("change", updateSelection);
bracketSizeInput.addEventListener("change", updateSelection);
mergeButton.addEventListener("click", mergeAll);
