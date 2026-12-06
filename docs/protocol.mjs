import { t } from "./locale.mjs";
// Adapted from FMC ble-protocol.ts (AGPL-3.0). See SOURCES.md.
export const UUID = {
  cmdRead: "0000fff1-0000-1000-8000-00805f9b34fb",
  cmdWrite: "0000fff2-0000-1000-8000-00805f9b34fb",
  dataRead: "02f00000-0000-0000-0000-00000000ffe2",
  shellRead: "77d4ff02-2fe2-2334-0d35-9ccd078f529c",
  shellWrite: "77d4ff01-2fe2-2334-0d35-9ccd078f529c",
};

export const fullUuid = (u) => {
  const s = typeof u === "number" ? u.toString(16) : u.toLowerCase();
  return s.length <= 8 ? `${s.padStart(8, "0")}-0000-1000-8000-00805f9b34fb` : s;
};

export const SERVICES = [
  0xefe7, 0xfff0, 0x180f, 0x180a, 0xffd0,
  "02f00000-0000-0000-0000-00000000ffe0",
  "02f00000-0000-0000-0000-00000000fe00",
  "77d4ff00-2fe2-2334-0d35-9ccd078f529c",
  "77d4e67c-2fe2-2334-0d35-9ccd078f529c",
  "e49a3001-f69a-11e8-8eb2-f2801f1b9fd1",
  "f48a23c0-f69a-11e8-8eb2-f2801f1b9fd1",
].map(fullUuid);

const AES_IV = new Uint8Array([
  0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57, 0x60, 0x61, 0x62, 0x63, 0x64, 0x65, 0x66, 0x5a,
]);

// ---- crypto / checksum helpers ----
const CRC_T = new Uint32Array(256);

for (let i = 0; i < 256; i++) {
  let c = i;

  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  CRC_T[i] = c >>> 0;
}
// standard IEEE CRC32 (init/xor 0xFFFFFFFF) — matches Go's crc32.ChecksumIEEE
export function crc32(d) {
  let c = 0xffffffff;

  for (let i = 0; i < d.length; i++) c = CRC_T[(c ^ d[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
export const CMD = { INFO: 0x90a0, BEGIN: 0x90a1, DATA: 0x90a2, END: 0x90a3 };
const SYSTEM = 0xffff;
const FRAME_HEADER = 11;
const MAX_FRAME = 155; // DATA has 132 payload bytes plus CRC and PKCS#7 padding.

export const view = (d) => new DataView(d.buffer, d.byteOffset, d.byteLength);
export const hex = (n) => n.toString(16).padStart(8, "0");
const aes = { name: "AES-CBC", iv: AES_IV };

// wp2-stub ble.rs::reply leaves both fragment fields zero.
function unfragmented(header) {
  const count = header.getUint16(5);
  const index = header.getUint16(7);
  return count === index && count <= 1;
}

// SDK link.Parser: notifications may split or concatenate frames.
export class FrameReader {
  buffer = new Uint8Array();

  feed(bytes) {
    const data = new Uint8Array(this.buffer.length + bytes.length);
    data.set(this.buffer);
    data.set(bytes, this.buffer.length);
    const frames = [];
    let cursor = 0;
    while ((cursor = data.indexOf(0xf5, cursor)) !== -1) {
      if (data.length - cursor < FRAME_HEADER) break;
      const header = view(data.subarray(cursor));
      const len = header.getUint16(1);
      const opcode = header.getUint16(9);
      if (header.getUint16(3) !== SYSTEM || opcode < 0xb0a0 || opcode > 0xb0a3 ||
          !len || len % 16 || len > MAX_FRAME - FRAME_HEADER ||
          !unfragmented(header)) {
        cursor++;
        continue;
      }
      const end = cursor + FRAME_HEADER + len;
      if (end > data.length) break;
      frames.push(data.subarray(cursor, end));
      cursor = end;
    }
    this.buffer = cursor === -1 ? new Uint8Array() : data.slice(cursor);
    return frames;
  }
}

export class Codec {
  async setKey(secret) {
    this.key = await crypto.subtle.importKey("raw", secret, "AES-CBC", false, ["encrypt", "decrypt"]);
  }

  async encode(command, payload) {
    const plain = new Uint8Array(payload.length + 4);
    plain.set(payload);
    view(plain).setUint32(payload.length, crc32(payload), true);
    const encrypted = new Uint8Array(await crypto.subtle.encrypt(aes, this.key, plain));
    const frame = new Uint8Array(FRAME_HEADER + encrypted.length);
    const header = view(frame);
    frame[0] = 0xf5;
    header.setUint16(1, encrypted.length);
    header.setUint16(3, SYSTEM);
    header.setUint16(5, 1);
    header.setUint16(7, 1);
    header.setUint16(9, command);
    frame.set(encrypted, FRAME_HEADER);
    if (frame.length > MAX_FRAME) throw new Error(t("Слишком большой BLE-кадр.", "BLE frame too large."));
    return frame;
  }

  async decode(command, frame) {
    const header = view(frame);
    if (frame.length < FRAME_HEADER || frame[0] !== 0xf5 ||
        header.getUint16(3) !== SYSTEM || header.getUint16(9) !== (command | 0xa000)) return null;
    if (header.getUint16(1) !== frame.length - FRAME_HEADER ||
        !unfragmented(header)) return null;
    const plain = new Uint8Array(await crypto.subtle.decrypt(aes, this.key, frame.subarray(FRAME_HEADER)));
    if (plain.length < 5) throw new Error(t("Короткий ответ.", "Reply too short."));
    const body = plain.subarray(0, -4);
    if (view(plain).getUint32(body.length, true) !== crc32(body)) throw new Error(t("CRC ответа.", "Reply CRC mismatch."));
    return body;
  }
}
