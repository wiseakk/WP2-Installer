import { t } from "./locale.mjs";
import { MAX_PACKAGE, compatible, parsePackage } from "./package.mjs";
import { hex } from "./protocol.mjs";
import { Watch } from "./watch.mjs";

const el = (id) => document.getElementById(id);
const status = el("status");
const logBox = el("log");
const entries = [];
let watch;
let state;
let pkg;
let busy = false;

function log(message) {
  entries.push(`${new Date().toLocaleTimeString(t("ru-RU", "en-GB"))}  ${message}`);
  logBox.textContent = entries.join("\n");
  logBox.scrollTop = logBox.scrollHeight;
  el("save-log").disabled = false;
}

function render() {
  const capacity = state?.apps.length;
  const installed = state?.apps.filter(Boolean).length;
  status.textContent = state ? t("Часы подключены", "Watch connected") : busy && watch ? t("Подключение…", "Connecting…") : t("Часы не подключены", "Watch disconnected");
  status.dataset.online = Boolean(state);
  el("connect").hidden = Boolean(state);
  el("disconnect").hidden = !state;
  for (const id of ["connect", "disconnect", "package"]) el(id).disabled = busy;
  el("refresh").disabled = busy || !state;
  const ready = state && pkg;
  let incompatibility = "";
  if (ready) {
    try { compatible(pkg, state); } catch (error) { incompatibility = error.message; }
  }
  el("install").disabled = busy || !ready || Boolean(incompatibility);
  el("device-info").textContent = state
    ? `Stub ${state.stub.version} · App Loader ${state.loader ? `v${state.loader.version}` : t("отсутствует", "missing")} · ${t("ABI приложений", "App ABI")} 1.${state.stub.abiMinor}`
    : t("На часах должны быть установлены FMC и App Loader.", "Your watch needs FMC firmware and App Loader.");
  el("package-info").textContent = pkg
    ? `${pkg.name} · v${pkg.version} · ABI 1.${pkg.abiMinor} · CRC ${hex(pkg.crc)}${incompatibility ? ` · ${incompatibility}` : ""}`
    : "";
  el("slots-info").textContent = state ? t(`Занято ${installed} из ${capacity} слотов`, `${installed} of ${capacity} slots occupied`) : t("Подключите часы, чтобы прочитать слоты.", "Connect your watch to read its slots.");
  el("slots-table").hidden = !installed;
  const rows = [];
  state?.apps.forEach((app, slot) => {
    if (!app) return;
    const row = document.createElement("tr");
    for (const value of [slot, app.name, app.version, `1.${app.abiMinor}`, hex(app.crc)]) {
      const cell = row.insertCell();
      cell.textContent = value;
    }
    rows.push(row);
  });
  el("slots").replaceChildren(...rows);
}

async function perform(action) {
  if (busy) return;
  busy = true;
  el("error").hidden = true;
  render();
  try {
    await action();
  } catch (error) {
    const message = error?.message ?? (typeof error === "string" ? error : t("Ошибка Bluetooth.", "Bluetooth error."));
    el("error").textContent = message;
    el("error").hidden = false;
    if (!el("progress-box").hidden) el("progress-state").textContent = t("Проверка не завершена", "Verification incomplete");
    log(t(`Ошибка · ${message}`, `Error · ${message}`));
  } finally {
    busy = false;
    render();
  }
}

el("connect").addEventListener("click", () => perform(async () => {
  watch = new Watch({ log, onDrop: () => {
    state = undefined;
    if (el("replace-dialog").open) el("replace-dialog").close("cancel");
    log(t("Соединение закрыто.", "Connection closed."));
    render();
  } });
  state = await watch.connect();
}));
el("disconnect").addEventListener("click", () => watch?.close());
el("refresh").addEventListener("click", () => perform(async () => { state = await watch.read(); }));

el("package").addEventListener("change", () => perform(async () => {
  pkg = undefined;
  el("progress-box").hidden = true;
  const file = el("package").files[0];
  if (!file) return;
  if (file.size > MAX_PACKAGE) throw new Error(t("Размер файла превышает предел формата WP2APP.", "File exceeds the WP2APP size limit."));
  pkg = parsePackage(new Uint8Array(await file.arrayBuffer()));
  log(t(`Файл проверен · ${pkg.name} · ${file.size} Б · CRC ${hex(pkg.crc)}`, `File verified · ${pkg.name} · ${file.size} bytes · CRC ${hex(pkg.crc)}`));
}));

function confirmReplace({ slot, old, pkg: next }) {
  const dialog = el("replace-dialog");
  dialog.returnValue = "cancel";
  el("replace-detail").textContent = t(`Слот ${slot} занят приложением ${old.name} v${old.version} (CRC ${hex(old.crc)}). Заменить его пакетом v${next.version} (CRC ${hex(next.crc)})?`, `Slot ${slot} contains ${old.name} v${old.version} (CRC ${hex(old.crc)}). Replace it with v${next.version} (CRC ${hex(next.crc)})?`);
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener("close", () => resolve(dialog.returnValue === "replace"), { once: true });
  });
}

function progress(written, total, label) {
  el("progress-box").hidden = false;
  el("progress").value = Math.floor(written / total * 100);
  el("progress-state").textContent = label;
  el("progress-value").textContent = total === 1 ? "" : t(`${written} / ${total} Б`, `${written} / ${total} bytes`);
}

el("install").addEventListener("click", () => perform(async () => {
  el("progress-box").hidden = true;
  const result = await watch.install(pkg, { confirmReplace, progress });
  if (!watch.listeners.signal.aborted) state = result.state;
  if (result.cancelled) log(t("Замена отменена.", "Replacement cancelled."));
}));

el("save-log").addEventListener("click", () => {
  const url = URL.createObjectURL(new Blob([entries.join("\n")], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "wp2-installer.log";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

render();
