"use strict";

const MAX_IMAGE_EDGE = 2000;
const REGISTRATION_EDGE = 180;
const MAX_SHIFT = 8;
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

function registrationImage(imageData) {
  const scale = Math.min(1, REGISTRATION_EDGE / Math.max(imageData.width, imageData.height));
  const width = Math.max(1, Math.round(imageData.width * scale));
  const height = Math.max(1, Math.round(imageData.height * scale));
  const source = luminancePixels(imageData);
  const gray = new Float32Array(width * height);

  for (let y = 0; y < height; y++) {
    const sourceY = Math.min(imageData.height - 1, Math.round((y * imageData.height) / height));
    for (let x = 0; x < width; x++) {
      const sourceX = Math.min(imageData.width - 1, Math.round((x * imageData.width) / width));
      gray[y * width + x] = source[sourceY * imageData.width + sourceX];
    }
  }
  return { gray, width, height };
}

function findTranslation(reference, candidate) {
  const ref = registrationImage(reference);
  const other = registrationImage(candidate);
  if (ref.width !== other.width || ref.height !== other.height) {
    throw new Error("All photos in a bracket must have the same dimensions.");
  }

  const limitX = Math.min(MAX_SHIFT, Math.floor(ref.width / 5));
  const limitY = Math.min(MAX_SHIFT, Math.floor(ref.height / 5));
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

      for (let y = margin; y < ref.height - margin; y += 2) {
        const refRow = y * ref.width;
        const otherRow = (y + dy) * other.width;
        for (let x = margin; x < ref.width - margin; x += 2) {
          const a = ref.gray[refRow + x];
          const b = other.gray[otherRow + x + dx];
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

  const scaleX = reference.width / ref.width;
  const scaleY = reference.height / ref.height;
  return { x: best.x * scaleX, y: best.y * scaleY };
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

function mergeExposures(images) {
  const { width, height } = images[0];
  const grayImages = images.map(luminancePixels);
  const output = new ImageData(width, height);
  const pixelCount = width * height;
  let clipped = 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const pixel = y * width + x;
      const offset = pixel * 4;
      let weightSum = 0;
      let red = 0;
      let green = 0;
      let blue = 0;

      for (let imageIndex = 0; imageIndex < images.length; imageIndex++) {
        const data = images[imageIndex].data;
        const r = data[offset] / 255;
        const g = data[offset + 1] / 255;
        const b = data[offset + 2] / 255;
        const center = grayImages[imageIndex][pixel];
        const left = x > 0 ? grayImages[imageIndex][pixel - 1] : center;
        const right = x + 1 < width ? grayImages[imageIndex][pixel + 1] : center;
        const above = y > 0 ? grayImages[imageIndex][pixel - width] : center;
        const below = y + 1 < height ? grayImages[imageIndex][pixel + width] : center;
        const contrast = Math.abs(4 * center - left - right - above - below);
        const saturation = Math.sqrt(
          ((r - g) ** 2 + (g - b) ** 2 + (b - r) ** 2) / 3
        );
        const exposure = Math.exp(
          -((r - 0.5) ** 2 + (g - 0.5) ** 2 + (b - 0.5) ** 2) / (2 * 0.2 ** 2)
        );
        const weight = Math.max(contrast, 0.0001) * (saturation + 0.0001) * exposure;
        weightSum += weight;
        red += data[offset] * weight;
        green += data[offset + 1] * weight;
        blue += data[offset + 2] * weight;
      }

      const divisor = weightSum || 1;
      output.data[offset] = red / divisor;
      output.data[offset + 1] = green / divisor;
      output.data[offset + 2] = blue / divisor;
      output.data[offset + 3] = 255;
      if (
        output.data[offset] <= 2 ||
        output.data[offset + 1] <= 2 ||
        output.data[offset + 2] <= 2 ||
        output.data[offset] >= 253 ||
        output.data[offset + 1] >= 253 ||
        output.data[offset + 2] >= 253
      ) {
        clipped++;
      }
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
