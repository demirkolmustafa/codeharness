import zlib from 'node:zlib';

// A small real picture for demo projects: the sketch of a page, with a top bar
// and a few lines of text. The simulated agent has no browser, so there is no
// real page behind it. It exists so that the places where a tester's pictures
// are shown have something to show in a demo.

const WIDTH = 320;
const HEIGHT = 200;

/** The checksum every part of a PNG file ends with (CRC-32). */
function crc(data: Buffer): number {
  let c = ~0;
  for (const byte of data) {
    c ^= byte;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}

function part(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc(body), body.length + 4);
  return out;
}

/** How light one dot is: the bar at the top, lines of text of differing length, or the page behind them. */
function shade(x: number, y: number): number {
  if (y < 22) return 0xd3;
  const line = Math.floor((y - 44) / 26);
  const inLine = y >= 44 && (y - 44) % 26 < 9 && line < 5;
  return inLine && x >= 24 && x < 296 - ((line * 67) % 120) ? 0xb9 : 0xf4;
}

let made: Buffer | undefined;

export function demoPicture(): Buffer {
  if (made) return made;
  const row = WIDTH * 3 + 1; // one byte that says "as it is", then red, green and blue for each dot
  const dots = Buffer.alloc(row * HEIGHT);
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) dots.fill(shade(x, y), y * row + 1 + x * 3, y * row + 4 + x * 3);
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(WIDTH, 0);
  head.writeUInt32BE(HEIGHT, 4);
  head[8] = 8; // eight bits for each colour
  head[9] = 2; // red, green, blue
  made = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), part('IHDR', head), part('IDAT', zlib.deflateSync(dots)), part('IEND', Buffer.alloc(0))]);
  return made;
}
