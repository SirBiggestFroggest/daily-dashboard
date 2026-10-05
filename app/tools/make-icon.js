'use strict';

/**
 * Generates `build/icon.ico` (and a 512px PNG preview) from scratch — no image
 * libraries, no binary assets checked in. The mark is the app's own sage accent
 * with a cream check, drawn at 4x and downsampled for clean edges.
 */

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const BUILD_DIR = path.join(__dirname, '..', 'build');
const SRC_DIR = path.join(__dirname, '..', 'src');
const SIZES = [16, 24, 32, 48, 64, 128, 256];
const SS = 4; // supersampling factor

// ------------------------------------------------------ oklch -> sRGB bytes

function oklchToRgb(L, C, hDeg) {
  const h = (hDeg * Math.PI) / 180;
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);

  const l_ = L + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = L - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = L - 0.0894841775 * a - 1.291485548 * b;

  const l = l_ * l_ * l_;
  const m = m_ * m_ * m_;
  const s = s_ * s_ * s_;

  const lin = [
    +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s
  ];

  return lin.map((v) => {
    const c = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(Math.max(v, 0), 1 / 2.4) - 0.055;
    return Math.max(0, Math.min(255, Math.round(c * 255)));
  });
}

// The app's Sage theme: --accent and --on-accent.
const ACCENT = oklchToRgb(0.4, 0.075, 160);
const ACCENT_LIGHT = oklchToRgb(0.5, 0.08, 160);
const CREAM = oklchToRgb(0.975, 0.01, 90);

// ------------------------------------------------------------ drawing bits

function roundedRectCovers(x, y, size, radius) {
  const inset = size * 0.03;
  const min = inset;
  const max = size - inset;
  if (x < min || y < min || x > max || y > max) return false;

  const cx = Math.min(Math.max(x, min + radius), max - radius);
  const cy = Math.min(Math.max(y, min + radius), max - radius);
  return (x - cx) ** 2 + (y - cy) ** 2 <= radius * radius;
}

function distanceToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/** Renders one RGBA icon at `size` px using `SS`x supersampling. */
function renderIcon(size) {
  const big = size * SS;
  const radius = big * 0.235;
  const stroke = big * 0.085;

  // A check mark, in 0..1 space, scaled to the tile.
  const check = [
    [0.285, 0.525],
    [0.435, 0.675],
    [0.735, 0.34]
  ].map(([x, y]) => [x * big, y * big]);

  const acc = new Float64Array(size * size * 4);

  for (let y = 0; y < big; y++) {
    for (let x = 0; x < big; x++) {
      const px = x + 0.5;
      const py = y + 0.5;
      if (!roundedRectCovers(px, py, big, radius)) continue;

      // Subtle top-to-bottom lift so the tile is not a flat slab.
      const t = py / big;
      let r = ACCENT_LIGHT[0] + (ACCENT[0] - ACCENT_LIGHT[0]) * t;
      let g = ACCENT_LIGHT[1] + (ACCENT[1] - ACCENT_LIGHT[1]) * t;
      let b = ACCENT_LIGHT[2] + (ACCENT[2] - ACCENT_LIGHT[2]) * t;

      const onCheck =
        distanceToSegment(px, py, check[0][0], check[0][1], check[1][0], check[1][1]) <= stroke / 2 ||
        distanceToSegment(px, py, check[1][0], check[1][1], check[2][0], check[2][1]) <= stroke / 2;

      if (onCheck) {
        r = CREAM[0];
        g = CREAM[1];
        b = CREAM[2];
      }

      const di = (Math.floor(y / SS) * size + Math.floor(x / SS)) * 4;
      acc[di] += r;
      acc[di + 1] += g;
      acc[di + 2] += b;
      acc[di + 3] += 255;
    }
  }

  const samples = SS * SS;
  const out = Buffer.alloc(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const alpha = acc[i * 4 + 3] / samples;
    const covered = acc[i * 4 + 3] / 255; // number of covered subsamples
    out[i * 4 + 3] = Math.round(alpha);
    if (covered > 0) {
      // Average colour over covered subsamples only, so edges do not darken.
      out[i * 4] = Math.round(acc[i * 4] / covered);
      out[i * 4 + 1] = Math.round(acc[i * 4 + 1] / covered);
      out[i * 4 + 2] = Math.round(acc[i * 4 + 2] / covered);
    }
  }
  return out;
}

// ------------------------------------------------------------ PNG encoding

const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePng(rgba, size) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // truecolour with alpha
  ihdr[10] = 0; // deflate
  ihdr[11] = 0; // adaptive filtering
  ihdr[12] = 0; // no interlace

  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0))
  ]);
}

// ------------------------------------------------------------ ICO container

/**
 * Windows reads small entries most reliably as uncompressed DIBs and the 256px
 * entry as PNG, which is what every icon editor emits. We do the same.
 */
function encodeDib(rgba, size) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // XOR bitmap + AND mask
  header.writeUInt16LE(1, 12); // planes
  header.writeUInt16LE(32, 14); // bits per pixel
  header.writeUInt32LE(0, 16); // BI_RGB
  header.writeUInt32LE(size * size * 4, 20);

  const xor = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    const srcRow = (size - 1 - y) * size * 4; // DIBs are bottom-up
    for (let x = 0; x < size; x++) {
      const s = srcRow + x * 4;
      const d = (y * size + x) * 4;
      xor[d] = rgba[s + 2]; // B
      xor[d + 1] = rgba[s + 1]; // G
      xor[d + 2] = rgba[s]; // R
      xor[d + 3] = rgba[s + 3]; // A
    }
  }

  // 1bpp AND mask, rows padded to 4 bytes. All zero: alpha does the masking.
  const maskStride = Math.ceil(size / 32) * 4;
  const mask = Buffer.alloc(maskStride * size);

  return Buffer.concat([header, xor, mask]);
}

function encodeIco(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  const blobs = [];
  let offset = 6 + images.length * 16;

  images.forEach(({ size, data }) => {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0; // palette colours
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    blobs.push(data);
    offset += data.length;
  });

  return Buffer.concat([header, ...entries, ...blobs]);
}

// ----------------------------------------------------------- ICNS container

/**
 * An .icns file is a far simpler container than .ico: a magic word, the total
 * byte length, then a flat run of chunks of `OSType + length + data`. Every
 * type below takes a plain PNG, so the PNG encoder above is all that is needed
 * and no macOS tooling is involved.
 *
 * The types are the retina-era set: each one declares the pixel size macOS
 * should use it at, and omitting the legacy RLE formats is fine on 10.7+.
 */
const ICNS_TYPES = [
  ['ic11', 32],   // 16pt @2x
  ['ic12', 64],   // 32pt @2x
  ['ic07', 128],  // 128pt @1x
  ['ic13', 256],  // 128pt @2x
  ['ic08', 256],  // 256pt @1x
  ['ic14', 512],  // 256pt @2x
  ['ic09', 512],  // 512pt @1x
  ['ic10', 1024]  // 512pt @2x
];

function encodeIcns(pngBySize) {
  const chunks = ICNS_TYPES.map(([type, size]) => {
    const data = pngBySize.get(size);
    const header = Buffer.alloc(8);
    header.write(type, 0, 4, 'ascii');
    header.writeUInt32BE(data.length + 8, 4); // length counts its own header
    return Buffer.concat([header, data]);
  });

  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(8);
  header.write('icns', 0, 4, 'ascii');
  header.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([header, body]);
}

// -------------------------------------------------------------------- main

function main() {
  fs.mkdirSync(BUILD_DIR, { recursive: true });

  const images = SIZES.map((size) => {
    const rgba = renderIcon(size);
    return { size, data: size === 256 ? encodePng(rgba, size) : encodeDib(rgba, size) };
  });

  const ico = encodeIco(images);
  fs.writeFileSync(path.join(BUILD_DIR, 'icon.ico'), ico);
  console.log(`  icon     build/icon.ico  (${SIZES.join(', ')} px, ${(ico.length / 1024).toFixed(0)} KB)`);

  // electron-builder stamps the installer and .exe from build/icon.ico; the
  // running window needs a copy inside the packaged app too.
  fs.mkdirSync(SRC_DIR, { recursive: true });
  fs.writeFileSync(path.join(SRC_DIR, 'icon.ico'), ico);
  console.log('  icon     src/icon.ico   (window icon)');

  // macOS wants its own container. The sizes it asks for are larger than the
  // .ico set, so they are rendered here rather than reused.
  const icnsSizes = [...new Set(ICNS_TYPES.map(([, size]) => size))].sort((a, b) => a - b);
  const pngBySize = new Map(icnsSizes.map((size) => [size, encodePng(renderIcon(size), size)]));
  const icns = encodeIcns(pngBySize);
  fs.writeFileSync(path.join(BUILD_DIR, 'icon.icns'), icns);
  console.log(`  icon     build/icon.icns (${icnsSizes.join(', ')} px, ${(icns.length / 1024).toFixed(0)} KB)`);

  fs.writeFileSync(path.join(BUILD_DIR, 'icon.png'), pngBySize.get(512));
  console.log('  icon     build/icon.png  (512 px preview)');
}

main();
