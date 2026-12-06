import { describeBluetoothError } from "./bluetooth-error.mjs";
import { t } from "./locale.mjs";
// Web Bluetooth discovery from FMC ble.ts. Channel K and wire operations from cmf-watch-sdk.
import { CMD, Codec, FrameReader, SERVICES, UUID, crc32, fullUuid, hex, view } from "./protocol.mjs";
import { HEADER_SIZE, compatible, header, same } from "./package.mjs";

const STUB = 0xfe;
const LOADER = 0xff;
const MAX_DATA = 128;
const STATUS = ["OK", t("неверный запрос", "invalid request"), t("ошибка NAND", "NAND error"), t("неверное смещение", "unexpected offset"),
  t("контрольная сумма", "checksum mismatch"), t("приложение выполняется или часы заняты", "app is running or watch is busy"), t("невалидный пакет", "invalid package"),
  t("приложение отсутствует", "app missing"), t("нет места", "no space"), t("пауза", "paused"), t("повторите позже", "try again later")];
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
function timeout(promise, ms, message) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

export class Watch {
  constructor({ bluetooth = navigator.bluetooth, log = () => {}, onDrop = () => {} } = {}) {
    this.bluetooth = bluetooth;
    this.log = log;
    this.onDrop = onDrop;
    this.codec = new Codec();
    this.frames = new FrameReader();
    this.listeners = new AbortController();
    this.cleanup = [];
  }

  async connect() {
    if (!this.bluetooth) throw new Error(t("Web Bluetooth недоступен. Откройте HTTPS-страницу в Bluefy.", "Web Bluetooth is unavailable. Open the HTTPS page in Bluefy."));
    // FMC's simple picker for Bluefy 3.9.3 uses full UUIDs, without manufacturerData.
    this.stage = t("Выбор часов", "Watch picker");
    this.log(this.stage);
    try {
      this.device = await this.bluetooth.requestDevice({
        filters: [{ namePrefix: "CMF Watch" }, ...SERVICES.map((u) => ({ services: [u] }))],
        optionalServices: SERVICES,
      });
      if (!this.device?.gatt) throw new Error(t("Браузер не предоставил GATT.", "The browser did not provide a GATT server."));
      this.listen(this.device, "gattserverdisconnected", () => this.close());
      await timeout(this.discover(), 18000, t("Истекло время ожидания.", "Operation timed out."));
      await delay(600); // SDK: the third subscription opens the command channel.
      this.stage = t("Авторизация Channel K", "Channel K authorization");
      for (let attempt = 1; attempt <= 3; attempt++) {
        this.log(t(`Авторизация Channel K · попытка ${attempt}`, `Channel K authorization · attempt ${attempt}`));
        try {
          const key = await timeout(this.getSecret(), 5000, t("Часы не ответили на запрос авторизации.", "The watch did not respond to authorization."));
          await this.codec.setKey(key);
          key.fill(0);
          break;
        } catch (error) {
          this.shellReply = undefined;
          if (attempt === 3 || this.listeners.signal.aborted) throw error;
          await delay(500);
        }
      }
      this.stage = t("Чтение слотов INFO", "Reading slots with INFO");
      const state = await this.read();
      this.log(t(`Авторизация принята · stub ${state.stub.version} · ABI 1.${state.stub.abiMinor}`, `Authorized · stub ${state.stub.version} · ABI 1.${state.stub.abiMinor}`));
      return state;
    } catch (error) {
      this.close();
      throw new Error(`${this.stage} · ${describeBluetoothError(error)}`);
    }
  }

  listen(target, event, handler) {
    target.addEventListener(event, handler);
    this.cleanup.push(() => target.removeEventListener(event, handler));
  }

  async discover() {
    this.stage = "GATT connect";
    this.log(this.stage);
    const server = await this.device.gatt.connect();
    if (this.listeners.signal.aborted) {
      this.device.gatt.disconnect();
      throw new Error(t("Подключение отменено.", "Connection cancelled."));
    }
    this.stage = t("Поиск служб GATT", "GATT service discovery");
    this.log(this.stage);
    const chars = new Map();
    for (const service of await server.getPrimaryServices()) {
      try {
        for (const ch of await service.getCharacteristics()) chars.set(fullUuid(ch.uuid), ch);
      } catch {
        this.log(t("Одна из служб пропущена при поиске характеристик.", "One service was skipped during characteristic discovery."));
      }
    }
    this.chars = Object.fromEntries(Object.entries(UUID).map(([key, uuid]) => {
      const ch = chars.get(uuid);
      if (!ch) throw new Error(t(`Часы не предоставили характеристику ${key}. Закройте Nothing X и попробуйте снова.`, `Missing GATT characteristic ${key}. Close Nothing X and retry.`));
      return [key, ch];
    }));
    const bind = async (ch, callback) => {
      this.stage = t("Подписка GATT", "GATT notification subscription");
      this.listen(ch, "characteristicvaluechanged", (event) => {
        const d = event.target?.value ?? ch.value;
        if (d) callback(new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice());
      });
      await ch.startNotifications();
    };
    await bind(this.chars.cmdRead, (bytes) => {
      for (const frame of this.frames.feed(bytes)) this.commandReply?.(frame);
    });
    await bind(this.chars.shellRead, (bytes) => this.shellReply?.(bytes));
    await this.chars.dataRead.startNotifications();
    this.log(t("GATT подключён. Командный канал подписан.", "GATT connected. Subscribed to command notifications."));
  }

  getSecret() {
    return new Promise((resolve, reject) => {
      let response = "";
      this.shellReply = (bytes) => {
        response = (response + new TextDecoder().decode(bytes)).slice(-256);
        const match = /GETSECRET:([a-f0-9]{32}),OK/i.exec(response);
        if (match) {
          this.shellReply = undefined;
          resolve(Uint8Array.from(match[1].match(/../g), (pair) => Number.parseInt(pair, 16)));
        } else if (/ERROR|FAIL|,OK/i.test(response)) {
          reject(new Error(t("Часы отклонили авторизацию. Проверьте сопряжение в Nothing X.", "Watch declined authorization. Check pairing in Nothing X.")));
        }
      };
      const ch = this.chars.shellWrite;
      const write = ch.writeValueWithResponse ?? ch.writeValue;
      write.call(ch, new TextEncoder().encode("AT GETSECRET\r\n")).catch(reject);
    });
  }

  close() {
    if (this.listeners.signal.aborted) return;
    this.listeners.abort();
    for (const detach of this.cleanup.splice(0)) detach();
    this.rejectReply?.(new Error(t("Bluetooth-соединение закрыто.", "Bluetooth connection closed.")));
    this.shellReply = undefined;
    this.codec.key = undefined;
    try { this.device?.gatt?.disconnect(); } catch { /* Already disconnected. */ }
    this.onDrop();
  }

  async call(command, payload) {
    if (this.commandReply) throw new Error(t("Командный канал занят.", "Command channel busy."));
    if (this.listeners.signal.aborted) throw new Error(t("Подключите часы заново.", "Reconnect the watch."));
    const label = Object.keys(CMD).find((key) => CMD[key] === command);
    const frame = await this.codec.encode(command, payload);
    const exchange = new Promise((resolve, reject) => {
      this.rejectReply = reject;
      this.commandReply = async (bytes) => {
        try {
          const decoded = await this.codec.decode(command, bytes);
          if (decoded) resolve(decoded);
        } catch { /* The same GATT link can carry replies encrypted for another session. */ }
      };
      const ch = this.chars.cmdWrite;
      const write = ch.writeValueWithoutResponse ?? ch.writeValue;
      write.call(ch, frame).catch(reject);
    });
    let r;
    try {
      r = await timeout(exchange, command === CMD.INFO ? 4200 : 8000, t(`Нет ответа на ${label}. Обновите список после переподключения.`, `No reply to ${label}. Reconnect and refresh the slots.`));
    } catch (error) {
      this.close(); // Drop late acknowledgements before another operation can consume them.
      throw error;
    } finally {
      this.commandReply = undefined;
      this.rejectReply = undefined;
    }
    if (r[0] !== 0) throw new Error(`${label}: ${STATUS[r[0]] ?? t(`статус ${r[0]}`, `status ${r[0]}`)}`);
    return r.subarray(1);
  }

  async readSlot(slot) {
    const data = await this.call(CMD.INFO, Uint8Array.of(slot));
    if (!data.length) return null;
    if (data.length !== HEADER_SIZE) throw new Error(t(`INFO вернул неполный заголовок слота ${slot}.`, `INFO returned an incomplete header for slot ${slot}.`));
    return header(data, slot === LOADER ? 1 : 0);
  }

  async read() {
    const r = await this.call(CMD.INFO, Uint8Array.of(STUB));
    if (r.length !== 5 && r.length !== 6) throw new Error(t("Неверный ответ INFO от stub.", "Unexpected INFO reply from the stub."));
    if (r.length === 6 && r[5] !== 1) throw new Error(t("Установщик предназначен для Watch Pro 2.", "This installer requires a Watch Pro 2."));
    const stub = { version: view(r).getUint32(0, true), abiMinor: r[4] };
    this.log(`INFO · stub ${stub.version} · ABI 1.${stub.abiMinor}`);
    const loader = await this.readSlot(LOADER);
    const apps = [];
    for (let slot = 0; slot < (stub.version >= 8 ? 16 : 8); slot++) {
      apps.push(await this.readSlot(slot));
    }
    this.log(t(`INFO · занято ${apps.filter(Boolean).length} из ${apps.length} слотов`, `INFO · ${apps.filter(Boolean).length} of ${apps.length} slots occupied`));
    return { stub, loader, apps };
  }

  async install(pkg, { confirmReplace = async () => false, progress = () => {} } = {}) {
    const state = await this.read();
    compatible(pkg, state);
    const existing = state.apps.findIndex((one) => one?.name === pkg.name);
    const old = state.apps[existing];
    if (same(old, pkg)) {
      this.log(t(`INFO · слот ${existing} уже содержит этот пакет · CRC ${hex(pkg.crc)}`, `INFO · slot ${existing} already contains this package · CRC ${hex(pkg.crc)}`));
      progress(1, 1, t("Пакет уже установлен", "Package already installed"));
      return { state, slot: existing, skipped: true };
    }
    const slot = existing >= 0 ? existing : state.apps.indexOf(null);
    if (slot < 0) throw new Error(t("Свободных слотов нет.", "No free slots."));
    if (old && !(await confirmReplace({ slot, old, pkg }))) return { state, cancelled: true };

    const current = await this.readSlot(slot);
    if (old ? !same(old, current) : current !== null) throw new Error(t("Слот изменился. Обновите список и начните заново.", "Slot changed. Refresh the list and retry."));
    const body = state.stub.version < 10 ? pkg.data.subarray(0, pkg.end) : pkg.data;
    if (body.length !== pkg.data.length) this.log(t("Stub ниже 10 · передача без блока иконок виджетов.", "Stub below 10 · widget icons omitted from transfer."));
    const begin = new Uint8Array(9);
    begin[0] = slot;
    view(begin).setUint32(1, body.length, true);
    view(begin).setUint32(5, crc32(body), true);
    progress(0, body.length, t("Начало передачи", "Starting transfer"));
    this.log(t(`BEGIN · слот ${slot} · ${body.length} Б · CRC файла ${hex(view(begin).getUint32(5, true))}`, `BEGIN · slot ${slot} · ${body.length} bytes · file CRC ${hex(view(begin).getUint32(5, true))}`));
    if ((await this.call(CMD.BEGIN, begin)).length) throw new Error(t("Неверный ответ BEGIN.", "Unexpected BEGIN reply."));
    for (let offset = 0; offset < body.length; offset += MAX_DATA) {
      const part = body.subarray(offset, offset + MAX_DATA);
      const data = new Uint8Array(part.length + 4);
      view(data).setUint32(0, offset, true);
      data.set(part, 4);
      const ack = await this.call(CMD.DATA, data);
      const written = offset + part.length;
      if (ack.length !== 4 || view(ack).getUint32(0, true) !== written)
        throw new Error(t(`Неверное подтверждение DATA на смещении ${offset}.`, `Unexpected DATA acknowledgement at offset ${offset}.`));
      progress(written, body.length, t("Передача", "Transferring"));
      if (written === body.length || written % 4096 === 0)
        this.log(t(`DATA · часы подтвердили ${written} / ${body.length} Б`, `DATA · watch acknowledged ${written} / ${body.length} bytes`));
    }
    this.log(t("END · проверка и сохранение на часах", "END · validating and saving on the watch"));
    progress(body.length, body.length, t("Проверка на часах", "Verifying on the watch"));
    if ((await this.call(CMD.END, Uint8Array.of(0))).length) throw new Error(t("Неверный ответ END.", "Unexpected END reply."));
    const result = await this.read();
    if (!same(pkg, result.apps[slot])) throw new Error(t("После END пакет не найден в выбранном слоте или его заголовок отличается.", "After END, the slot is empty or its package header differs."));
    this.log(t(`INFO · установка подтверждена · слот ${slot} · CRC образа ${hex(pkg.crc)}`, `INFO · installation confirmed · slot ${slot} · image CRC ${hex(pkg.crc)}`));
    progress(body.length, body.length, t("Установка подтверждена", "Installation confirmed"));
    return { state: result, slot, skipped: false };
  }
}
