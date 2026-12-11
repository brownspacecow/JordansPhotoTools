"use strict";

const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

class TestImageData {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }
}

function loadImageTools() {
  const elements = new Map();
  const canvases = [];
  const document = {
    querySelector(selector) {
      if (!elements.has(selector)) {
        elements.set(selector, { addEventListener() {} });
      }
      return elements.get(selector);
    },
    createElement(tagName) {
      assert.equal(tagName, "canvas");
      const canvas = {
        width: 0,
        height: 0,
        getContext() {
          return {
            drawImage() {},
            getImageData() {
              return { width: canvas.width, height: canvas.height };
            },
          };
        },
      };
      canvases.push(canvas);
      return canvas;
    },
  };
  const context = {
    document,
    ImageData: TestImageData,
    createImageBitmap: async (image) => image,
    testCanvases: canvases,
  };
  const app = readFileSync(join(__dirname, "../site/app.js"), "utf8");
  vm.runInNewContext(
    `${app}\nglobalThis.imageTools = { findTranslation, mergeExposures, prepareBracket, canvases: testCanvases };`,
    context
  );
  return context.imageTools;
}

function makeImage(width, height, pixelAt) {
  const image = new TestImageData(width, height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const offset = (y * width + x) * 4;
      const [red, green, blue] = pixelAt(x, y);
      image.data.set([red, green, blue, 255], offset);
    }
  }
  return image;
}

test("registration returns full-resolution pixel offsets", () => {
  const { findTranslation } = loadImageTools();
  const width = 256;
  const height = 256;
  const pattern = (x, y) => ((x * 37 + y * 61 + x * y * 3) % 192) + 32;
  const reference = makeImage(width, height, (x, y) => {
    const value = pattern(x, y);
    return [value, value, value];
  });
  const candidate = makeImage(width, height, (x, y) => {
    const value = pattern(x - 3, y + 2);
    return [value, value, value];
  });

  const offset = findTranslation(reference, candidate);
  assert.equal(offset.x, 3);
  assert.equal(offset.y, -2);
});

test("exposure weighting uses scene luminance for saturated colors", () => {
  const { mergeExposures } = loadImageTools();
  const brightRed = makeImage(8, 8, () => [255, 0, 0]);
  const dimRed = makeImage(8, 8, () => [128, 0, 0]);

  const result = mergeExposures([brightRed, dimRed]);
  assert.ok(result.image.data[0] > 200);
});

test("multiscale fusion preserves identical exposures", () => {
  const { mergeExposures } = loadImageTools();
  const reference = makeImage(32, 24, (x, y) => [
    (x * 7 + y * 3) % 256,
    (x * 5 + y * 11) % 256,
    (x * 13 + y * 2) % 256,
  ]);

  const result = mergeExposures([reference, reference, reference]);
  assert.deepEqual(Array.from(result.image.data), Array.from(reference.data));
});

test("bracket preparation preserves native source dimensions", async () => {
  const { prepareBracket, canvases } = loadImageTools();
  const bitmaps = [0, 1, 2].map(() => ({
    width: 4000,
    height: 3000,
    close() {},
  }));

  const images = await prepareBracket(bitmaps);
  assert.deepEqual(
    Array.from(images, ({ width, height }) => [width, height]),
    [[4000, 3000], [4000, 3000], [4000, 3000]]
  );
  assert.deepEqual(
    canvases.map(({ width, height }) => [width, height]),
    [[4000, 3000], [4000, 3000], [4000, 3000]]
  );
});
