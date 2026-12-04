// Generates assets/icon.png (256x256) without external image libraries.
// Design: dark rounded square + cyan download arrow.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const W = 256, H = 256;

// --- CRC32 (PNG requirement) ---
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

// --- Pixel buffer (RGBA) ---
const px = Buffer.alloc(W * H * 4);

function setPx(x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= W || y >= H) return;
  const i = (y * W + x) * 4;
  // Simple source-over alpha blend (draw arrow over bg)
  const al = a / 255;
  px[i] = Math.round(r * al + px[i] * (1 - al));
  px[i + 1] = Math.round(g * al + px[i + 1] * (1 - al));
  px[i + 2] = Math.round(b * al + px[i + 2] * (1 - al));
  px[i + 3] = 255;
}

// Rounded-rect coverage per pixel (anti-aliased via distance)
function roundedRectAlpha(x, y, x0, y0, x1, y1, radius) {
  const cx = Math.max(x0 + radius, Math.min(x, x1 - radius));
  const cy = Math.max(y0 + radius, Math.min(y, y1 - radius));
  const dx = x - cx, dy = y - cy;
  if (x >= x0 && x <= x1 && y >= y0 && y <= y1) {
    const insideCorner = (x < x0 + radius || x > x1 - radius) && (y < y0 + radius || y > y1 - radius);
    if (insideCorner) {
      const d = Math.sqrt(dx * dx + dy * dy);
      return Math.max(0, Math.min(1, radius - d + 0.5));
    }
    return 1;
  }
  return 0;
}

// 1) Background: dark rounded square
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const a = roundedRectAlpha(x + 0.5, y + 0.5, 8, 8, W - 8, H - 8, 48);
    if (a > 0) {
      const i = (y * W + x) * 4;
      px[i] = 0x0b; px[i + 1] = 0x0f; px[i + 2] = 0x19; px[i + 3] = Math.round(a * 255);
    }
  }
}

// 2) Download arrow: shaft + chevron head, cyan #38bdf8, thick with AA edges
function fillRect(x0, y0, x1, y1, r, g, b) {
  for (let y = Math.floor(y0); y <= Math.ceil(y1); y++)
    for (let x = Math.floor(x0); x <= Math.ceil(x1); x++) {
      const cov = Math.max(0, Math.min(x + 1, x1) - Math.max(x, x0)) * Math.max(0, Math.min(y + 1, y1) - Math.max(y, y0));
      if (cov > 0) setPx(x, y, r, g, b, Math.round(cov * 255));
    }
}

function fillTriangle(xx0, yy0, xx1, yy1, xx2, yy2, r, g, b) {
  const minY = Math.floor(Math.min(yy0, yy1, yy2)), maxY = Math.ceil(Math.max(yy0, yy1, yy2));
  const minX = Math.floor(Math.min(xx0, xx1, xx2)), maxX = Math.ceil(Math.max(xx0, xx1, xx2));
  const sign = (ax, ay, bx, by, cx, cy) => (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  for (let y = minY; y <= maxY; y++)
    for (let x = minX; x <= maxX; x++) {
      const px1 = x + 0.5, py1 = y + 0.5;
      const d1 = sign(px1, py1, xx0, yy0, xx1, yy1);
      const d2 = sign(px1, py1, xx1, yy1, xx2, yy2);
      const d3 = sign(px1, py1, xx2, yy2, xx0, yy0);
      const neg = d1 < 0 || d2 < 0 || d3 < 0;
      const pos = d1 > 0 || d2 > 0 || d3 > 0;
      if (!(neg && pos)) setPx(x, y, r, g, b);
    }
}

// Shaft (centered, 64px wide, from y=64 to y=140)
fillRect(96, 64, 160, 148, 0x38, 0xbd, 0xf8);
// Head: wide chevron
fillTriangle(56, 148, 200, 148, 128, 208, 0x38, 0xbd, 0xf8);
// Base bar
fillRect(64, 208, 192, 224, 0x0e, 0xa5, 0xe9);

// --- Encode PNG ---
const raw = Buffer.alloc(H * (1 + W * 4));
for (let y = 0; y < H; y++) {
  raw[y * (1 + W * 4)] = 0; // filter: none
  px.copy(raw, y * (1 + W * 4) + 1, y * W * 4, (y + 1) * W * 4);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(W, 0);
ihdr.writeUInt32BE(H, 4);
ihdr[8] = 8;  // bit depth
ihdr[9] = 6;  // color type RGBA
ihdr[10] = 0; // compression
ihdr[11] = 0; // filter
ihdr[12] = 0; // interlace

const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk('IHDR', ihdr),
  chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
  chunk('IEND', Buffer.alloc(0)),
]);

const out = path.join(__dirname, '..', 'assets', 'icon.png');
fs.writeFileSync(out, png);
console.log(`Wrote ${out} (${png.length} bytes)`);
