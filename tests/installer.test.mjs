import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { Codec, CMD, FrameReader, crc32, view } from "../docs/protocol.mjs";
import { header, parsePackage } from "../docs/package.mjs";
import { Watch } from "../docs/watch.mjs";

const data = new Uint8Array(await readFile(new URL("../docs/wired-interceptor.wp2app", import.meta.url)));
const pkg = parsePackage(data);
function modified(offset, value) {
  const copy = data.slice();
  copy[offset] = value;
  view(copy).setUint32(52, crc32(copy.subarray(0, 52)), true);
  return copy;
}

class TestWatch extends Watch {
  constructor(apps = [null, null], abiMinor = 3) {
    super({ bluetooth: {} });
    this.state = { stub: { abiMinor, version: 11 }, loader: { abiMinor: 0 }, apps };
    this.sent = [];
  }
  async read() { return this.state; }
  async readSlot(slot) { return this.state.apps[slot]; }
  async call(command, payload) {
    this.sent.push(command);
    if (command === CMD.BEGIN) this.slot = payload[0];
    if (command === CMD.DATA) {
      const ack = new Uint8Array(4);
      view(ack).setUint32(0, view(payload).getUint32(0, true) + payload.length - 4, true);
      return ack;
    }
    if (command === CMD.END && !this.missing) this.state.apps[this.slot] = pkg;
    return new Uint8Array();
  }
}

test("package metadata, header and body CRC, truncation and loader exclusion", () => {
  assert.equal(pkg.name, "wired-interceptor");
  assert.equal(pkg.crc, 0xaa41c6b4);
  assert.throws(() => parsePackage(data.subarray(0, -1)), /обрывается/);
  const damaged = data.slice();
  damaged[35] ^= 1;
  assert.throws(() => parsePackage(damaged), /CRC заголовка/);
  damaged[35] ^= 1;
  damaged[100] ^= 1;
  assert.throws(() => parsePackage(damaged), /CRC образа/);
  assert.throws(() => header(modified(6, 1), 0), /другой тип/);
});

test("split and interleaved notification parser", async () => {
  const codec = new Codec();
  await codec.setKey(new Uint8Array(16));
  const reply = await codec.encode(CMD.INFO | 0xa000, Uint8Array.of(0, 11, 0, 0, 0, 3));
  view(reply).setUint32(5, 0); // Stub replies use zero for both fragment fields.
  const r = new FrameReader();
  assert.deepEqual(r.feed(Uint8Array.of(8, 2, ...reply.subarray(0, 5))), []);
  assert.deepEqual(r.feed(reply.subarray(5, 16)), []);
  const frames = r.feed(Uint8Array.of(...reply.subarray(16), ...reply));
  assert.equal(frames.length, 2);
  assert.deepEqual(await codec.decode(CMD.INFO, frames[0]), Uint8Array.of(0, 11, 0, 0, 0, 3));
});

test("install selects free slot; matching build returns without writing", async () => {
  const watch = new TestWatch([{ ...pkg, name: "other" }, null]);
  assert.equal((await watch.install(pkg)).slot, 1);
  assert.equal(watch.sent[0], CMD.BEGIN);
  assert.equal(watch.sent.at(-1), CMD.END);
  const before = watch.sent.length;
  assert.ok((await watch.install(pkg)).skipped);
  assert.equal(watch.sent.length, before);
});

test("incompatible ABI, occupied slots and declined replacement send no writes", async () => {
  const incompatible = new TestWatch([null], 2);
  await assert.rejects(incompatible.install(pkg), /ABI 1.3/);
  const full = new TestWatch([{ ...pkg, name: "other" }]);
  await assert.rejects(full.install(pkg), /Свободных слотов/);
  const existing = new TestWatch([{ ...pkg, version: 42 }, null]);
  assert.ok((await existing.install(pkg)).cancelled);
  for (const watch of [incompatible, full, existing]) assert.deepEqual(watch.sent, []);
});

test("replacement needs confirmation and a fresh matching slot header", async () => {
  const watch = new TestWatch([{ ...pkg, version: 42 }, null]);
  const result = await watch.install(pkg, { confirmReplace: async ({ slot, old }) => slot === 0 && old.version === 42 });
  assert.equal(result.slot, 0);
  const changed = new TestWatch([{ ...pkg, version: 42 }]);
  await assert.rejects(changed.install(pkg, { confirmReplace: async () => {
    changed.state.apps[0] = { ...pkg, version: 43 };
    return true;
  } }), /Слот изменился/);
  assert.deepEqual(changed.sent, []);
});

test("END acknowledgement alone is insufficient", async () => {
  const watch = new TestWatch();
  watch.missing = true;
  await assert.rejects(watch.install(pkg), /После END пакет не найден/);
});

test("Bluefy native errors report the failed step without leaking device data", async () => {
  const { describeBluetoothError } = await import("../docs/bluetooth-error.mjs");
  const ruby = { error: { code: 7, localizedDescription: "Busy on AA:BB:CC:DD:EE:FF" } };
  assert.equal(describeBluetoothError(ruby), "7 · Busy on [redacted]");
  const watch = new Watch({ bluetooth: { requestDevice: async (options) => {
    assert.equal(options.filters.length, options.optionalServices.length + 1);
    throw ruby;
  } } });
  await assert.rejects(watch.connect(), /Выбор часов · 7 · Busy on \[redacted\]/);
});
