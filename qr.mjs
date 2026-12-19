import { deflateSync, crc32 } from "node:zlib";

// Version 4-L holds up to 78 URL bytes in a single Reed–Solomon block.
const SIZE = 33;
const DATA_BYTES = 80;
const PARITY_BYTES = 20;

function multiply(left, right) {
  let answer = 0;
  for (let bit = 7; bit >= 0; bit -= 1) {
    answer = (answer << 1) ^ ((answer >>> 7) * 0x11d);
    answer ^= ((right >>> bit) & 1) * left;
  }
  return answer;
}

function parity(data) {
  const divisor = new Uint8Array(PARITY_BYTES);
  divisor[PARITY_BYTES - 1] = 1;
  let root = 1;
  for (let degree = 0; degree < PARITY_BYTES; degree += 1) {
    for (let index = 0; index < divisor.length; index += 1) {
      divisor[index] = multiply(divisor[index], root) ^ (divisor[index + 1] ?? 0);
    }
    root = multiply(root, 2);
  }
  const remainder = new Uint8Array(PARITY_BYTES);
  for (const byte of data) {
    const factor = remainder[0] ^ byte;
    remainder.copyWithin(0, 1);
    remainder[PARITY_BYTES - 1] = 0;
    for (let index = 0; index < divisor.length; index += 1) {
      remainder[index] ^= multiply(divisor[index], factor);
    }
  }
  return remainder;
}

function encode(payload) {
  const bytes = Buffer.from(payload, "utf8");
  if (bytes.length > 78) throw new RangeError("QR address is longer than 78 bytes");
  const bits = [];
  const write = (value, width) => {
    for (let index = width - 1; index >= 0; index -= 1) bits.push((value >>> index) & 1);
  };
  write(0b0100, 4);
  write(bytes.length, 8);
  for (const byte of bytes) write(byte, 8);
  write(0, 4);
  const codewords = [];
  for (let offset = 0; offset < bits.length; offset += 8) {
    codewords.push(bits.slice(offset, offset + 8).reduce((value, bit) => (value << 1) | bit, 0));
  }
  for (let index = 0; codewords.length < DATA_BYTES; index += 1) {
    codewords.push(index % 2 === 0 ? 0xec : 0x11);
  }
  return [...codewords, ...parity(codewords)];
}

export function qrMatrix(payload) {
  const data = encode(payload);
  const grid = Array.from({ length: SIZE }, () => Array(SIZE).fill(null));
  const mark = (x, y, dark) => {
    if (x >= 0 && y >= 0 && x < SIZE && y < SIZE) grid[y][x] = Number(dark);
  };
  for (let index = 0; index < SIZE; index += 1) {
    mark(6, index, index % 2 === 0);
    mark(index, 6, index % 2 === 0);
  }
  for (const [centerX, centerY] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) {
    for (let dy = -4; dy <= 4; dy += 1) {
      for (let dx = -4; dx <= 4; dx += 1) {
        const distance = Math.max(Math.abs(dx), Math.abs(dy));
        mark(centerX + dx, centerY + dy, distance !== 2 && distance !== 4);
      }
    }
  }
  for (let dy = -2; dy <= 2; dy += 1) {
    for (let dx = -2; dx <= 2; dx += 1) {
      mark(26 + dx, 26 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }
  }

  // Format field for error correction L and mask pattern 0.
  const formatBit = index => (0x77c4 >>> index) & 1;
  for (let index = 0; index < 6; index += 1) mark(8, index, formatBit(index));
  mark(8, 7, formatBit(6));
  mark(8, 8, formatBit(7));
  mark(7, 8, formatBit(8));
  for (let index = 9; index < 15; index += 1) mark(14 - index, 8, formatBit(index));
  for (let index = 0; index < 8; index += 1) mark(SIZE - 1 - index, 8, formatBit(index));
  for (let index = 8; index < 15; index += 1) mark(8, SIZE - 15 + index, formatBit(index));
  mark(8, SIZE - 8, true);

  let bit = 0;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let row = 0; row < SIZE; row += 1) {
      const y = upward ? SIZE - 1 - row : row;
      for (let offset = 0; offset < 2; offset += 1) {
        const x = right - offset;
        if (grid[y][x] !== null) continue;
        const value = (data[bit >>> 3] >>> (7 - (bit & 7))) & 1;
        mark(x, y, value ^ ((x + y) % 2 === 0));
        bit += 1;
      }
    }
  }
  return grid;
}

function chunk(type, body = Buffer.alloc(0)) {
  const record = Buffer.concat([Buffer.from(type, "ascii"), body]);
  const length = Buffer.alloc(4);
  const checksum = Buffer.alloc(4);
  length.writeUInt32BE(body.length);
  checksum.writeUInt32BE(crc32(record));
  return Buffer.concat([length, record, checksum]);
}

export function qrPng(payload) {
  const matrix = qrMatrix(payload);
  const scale = 8;
  const width = (SIZE + 8) * scale;
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(width, 4);
  header[8] = 8;
  const pixels = Buffer.alloc((width + 1) * width);
  for (let y = 0; y < width; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dark = matrix[Math.floor(y / scale) - 4]?.[Math.floor(x / scale) - 4];
      pixels[y * (width + 1) + 1 + x] = dark ? 0 : 255;
    }
  }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)), chunk("IEND")
  ]);
}
