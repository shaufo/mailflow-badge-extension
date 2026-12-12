/* 生成扩展图标：从 tools/source-icon.png（277×277 高清源图）缩放出 16/32/48/128
 * 纯 Node 实现（自写 PNG 解码 + 面积平均重采样 + PNG 编码），无需第三方依赖。
 * 用法：node tools/make-icons.js
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SRC = path.join(__dirname, 'source-icon.png');
const OUT_DIR = path.join(__dirname, '..', 'icons');
const SIZES = [16, 32, 48, 128, 256];

/* ---------- PNG 解码（仅支持 8 位 RGBA、非隔行） ---------- */

function decodePNG(buf) {
  if (buf.readUInt32BE(0) !== 0x89504e47) throw new Error('不是 PNG 文件');
  let pos = 8;
  let ihdr = null;
  const idat = [];

  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      ihdr = {
        width: data.readUInt32BE(0),
        height: data.readUInt32BE(4),
        depth: data[8],
        colorType: data[9],
        interlace: data[12],
      };
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }

  if (!ihdr) throw new Error('缺少 IHDR');
  if (ihdr.depth !== 8 || ihdr.colorType !== 6 || ihdr.interlace !== 0) {
    throw new Error(`不支持的 PNG 格式（depth=${ihdr.depth} colorType=${ihdr.colorType} interlace=${ihdr.interlace}），需要 8 位 RGBA`);
  }

  const raw = zlib.inflateSync(Buffer.concat(idat));
  const bpp = 4;
  const stride = ihdr.width * bpp;
  const out = Buffer.alloc(stride * ihdr.height);

  let p = 0;
  for (let y = 0; y < ihdr.height; y++) {
    const filter = raw[p++];
    const line = raw.subarray(p, p + stride);
    p += stride;
    const cur = out.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;

    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? cur[x - bpp] : 0;
      const b = prev ? prev[x] : 0;
      const c = prev && x >= bpp ? prev[x - bpp] : 0;
      let v = line[x];
      switch (filter) {
        case 0: break;
        case 1: v = (v + a) & 0xff; break;
        case 2: v = (v + b) & 0xff; break;
        case 3: v = (v + ((a + b) >> 1)) & 0xff; break;
        case 4: {
          const pa = Math.abs(b - c);
          const pb = Math.abs(a - c);
          const pc = Math.abs(a + b - 2 * c);
          const pr = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
          v = (v + pr) & 0xff;
          break;
        }
        default:
          throw new Error('未知的行过滤类型: ' + filter);
      }
      cur[x] = v;
    }
  }

  return { width: ihdr.width, height: ihdr.height, data: out };
}

/* ---------- 面积平均重采样（预先乘 alpha，避免边缘发黑） ---------- */

function resize(src, sw, sh, dw, dh) {
  const out = Buffer.alloc(dw * dh * 4);
  const scaleX = sw / dw;
  const scaleY = sh / dh;

  for (let dy = 0; dy < dh; dy++) {
    const sy0 = dy * scaleY;
    const sy1 = (dy + 1) * scaleY;
    for (let dx = 0; dx < dw; dx++) {
      const sx0 = dx * scaleX;
      const sx1 = (dx + 1) * scaleX;
      let r = 0, g = 0, b = 0, alpha = 0, wsum = 0;

      for (let sy = Math.floor(sy0); sy < Math.ceil(sy1); sy++) {
        const wy = Math.min(sy1, sy + 1) - Math.max(sy0, sy);
        if (wy <= 0) continue;
        for (let sx = Math.floor(sx0); sx < Math.ceil(sx1); sx++) {
          const wx = Math.min(sx1, sx + 1) - Math.max(sx0, sx);
          if (wx <= 0) continue;
          const w = wx * wy;
          const i = (sy * sw + sx) * 4;
          const a = src[i + 3] / 255;
          r += src[i] * a * w;
          g += src[i + 1] * a * w;
          b += src[i + 2] * a * w;
          alpha += a * w;
          wsum += w;
        }
      }

      const o = (dy * dw + dx) * 4;
      if (alpha > 0 && wsum > 0) {
        out[o] = Math.round(r / alpha);
        out[o + 1] = Math.round(g / alpha);
        out[o + 2] = Math.round(b / alpha);
        out[o + 3] = Math.round((alpha / wsum) * 255);
      }
    }
  }
  return out;
}

/* ---------- PNG 编码 ---------- */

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
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function encodePNG(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;  // bit depth
  ihdr[9] = 6;  // color type: RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------- 主流程 ---------- */

const src = decodePNG(fs.readFileSync(SRC));
console.log(`源图 ${src.width}×${src.height}，开始缩放…`);

fs.mkdirSync(OUT_DIR, { recursive: true });

// 先缩到 128，再从 128 缩到小尺寸，避免一次缩太多导致 16px 发糊
const base = resize(src.data, src.width, src.height, 128, 128);
fs.writeFileSync(path.join(OUT_DIR, 'icon128.png'), encodePNG(128, base));
console.log('wrote icon128.png (128)');

for (const size of [48, 32, 16]) {
  const data = resize(base, 128, 128, size, size);
  fs.writeFileSync(path.join(OUT_DIR, `icon${size}.png`), encodePNG(size, data));
  console.log(`wrote icon${size}.png (${size})`);
}

// 气泡用的大图（128 够用，同时留一张 256 方便未来用）
const big = resize(src.data, src.width, src.height, 256, 256);
fs.writeFileSync(path.join(__dirname, 'icon-256-preview.png'), encodePNG(256, big));
console.log('wrote tools/icon-256-preview.png (256)');