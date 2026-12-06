import { t } from "./locale.mjs";
// Adapted from FMC wp2.ts and cmf-watch-sdk package.py. See SOURCES.md.
import { crc32, view } from "./protocol.mjs";

export const HEADER_SIZE = 64;
const IMAGE_LIMIT = 0x20000;
export const MAX_PACKAGE = HEADER_SIZE + IMAGE_LIMIT * 2 + 12 + 16 * 4800;
const utf8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

export function header(data, kind) {
  if (data.length < HEADER_SIZE || String.fromCharCode(...data.subarray(0, 4)) !== "WP2A")
    throw new Error(t("Ожидается заголовок WP2A (.wp2app).", "Expected a WP2A (.wp2app) header."));
  const dv = view(data);
  if (crc32(data.subarray(0, 52)) !== dv.getUint32(52, true))
    throw new Error(t("CRC заголовка не совпадает.", "Header CRC mismatch."));
  if (data[6] !== kind) throw new Error(kind === 0 ? t("Выберите пакет приложения. Этот файл имеет другой тип.", "Choose an app package. This file is a different package type.") : t("Неверный тип App Loader.", "Unexpected App Loader package type."));
  if (data.subarray(56, 64).some((b) => b)) throw new Error(t("Неизвестный формат заголовка для Watch Pro 2.", "Unknown Watch Pro 2 header format."));
  if (dv.getUint16(4, true) !== 1) throw new Error(t("Ожидается ABI 1.x.", "Expected ABI 1.x."));
  const name = data.subarray(8, 32);
  const end = name.indexOf(0);
  if (end < 1 || name.subarray(end).some((b) => b)) throw new Error(t("Некорректное имя пакета.", "Invalid package name."));
  return {
    name: utf8.decode(name.subarray(0, end)), version: dv.getUint32(32, true),
    size: dv.getUint32(36, true), entry: dv.getUint32(40, true),
    relocs: dv.getUint32(44, true), crc: dv.getUint32(48, true), abiMinor: data[7],
  };
}

export function parsePackage(data) {
  const pkg = header(data, 0);
  if (pkg.size > IMAGE_LIMIT || pkg.entry >= pkg.size || pkg.relocs > Math.floor(pkg.size / 4))
    throw new Error(t("Размер образа, точка входа или число релокаций вне допустимых границ.", "Image size, entry point or relocation count is out of bounds."));
  const table = HEADER_SIZE + pkg.size;
  const end = table + 4 * pkg.relocs;
  if (end > data.length) throw new Error(t("Файл обрывается до конца образа или таблицы релокаций.", "The image or relocation table is truncated."));
  if (crc32(data.subarray(HEADER_SIZE, end)) !== pkg.crc) throw new Error(t("CRC образа и релокаций не совпадает.", "Image and relocation CRC mismatch."));
  const dv = view(data);
  let previous = -1;
  for (let i = table; i < end; i += 4) {
    const offset = dv.getUint32(i, true);
    if (offset <= previous || offset + 4 > pkg.size) throw new Error(t("Некорректная релокация.", "Invalid relocation."));
    previous = offset;
  }
  const trailer = data.subarray(end);
  if (trailer.length) {
    const count = trailer[5];
    if (trailer.length < 12 || String.fromCharCode(...trailer.subarray(0, 4)) !== "WP2W" ||
        trailer[4] !== 1 || count < 1 || count > 16 || trailer[6] !== 40 || trailer[7] !== 0 ||
        trailer.length !== 12 + 4800 * count || crc32(trailer.subarray(12)) !== view(trailer).getUint32(8, true))
      throw new Error(t("Повреждён блок иконок виджетов.", "Widget icon data is corrupt."));
  }
  return { ...pkg, data, end };
}

export function compatible(pkg, state) {
  if (!state.loader) throw new Error(t("На часах отсутствует App Loader.", "App Loader is missing from the watch."));
  if (state.stub.abiMinor === null) throw new Error(t("Stub не сообщает поддерживаемый ABI.", "The stub did not report its supported ABI."));
  // INFO for the stub advertises the app ABI limit. Loader packages have a
  // separate header and can carry abi_minor=0 even when their app API is 1.3.
  const max = state.stub.abiMinor;
  if (pkg.abiMinor > max) throw new Error(t(`Пакету нужен ABI 1.${pkg.abiMinor}, часы поддерживают до 1.${max}.`, `The package requires ABI 1.${pkg.abiMinor}. The watch supports up to 1.${max}.`));
}

export const same = (a, b) => !!a && !!b &&
  ["name", "version", "size", "entry", "relocs", "crc", "abiMinor"].every((key) => a[key] === b[key]);
