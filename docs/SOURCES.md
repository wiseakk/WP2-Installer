# Исходники и лицензия WP2 Installer

Статические файлы этой папки — исходники в предпочтительном для правки виде. Сборка не минифицирует их. Лицензия AGPL-3.0, полный текст в [LICENSE](./LICENSE).

- [FMC `96f1086`, ble-protocol.ts](https://github.com/fmctools/fmc/blob/96f1086aa2aa8895363587220961971511e3c83c/src/lib/modules/device/lib/ble-protocol.ts) — UUID, UUID-нормализация, кодирование AES-CBC и CRC32.
- [FMC `96f1086`, ble.ts](https://github.com/fmctools/fmc/blob/96f1086aa2aa8895363587220961971511e3c83c/src/lib/modules/device/lib/ble.ts) — режим выбора устройства для Bluefy, полное обнаружение GATT, отправка BEGIN/DATA/END.
- [FMC `96f1086`, wp2.ts](https://github.com/fmctools/fmc/blob/96f1086aa2aa8895363587220961971511e3c83c/src/lib/modules/device/lib/wp2.ts) — заголовок, статусы и блок иконок.
- [cmf-watch-sdk `b1128d6`, host channel](https://github.com/fmctools/cmf-watch-sdk/blob/b1128d651c0b881652e9b9a7ad69b133ee443b10/docs/abi-1.4.md) — Channel K и обработка BLE-уведомлений. SDK распространяется по MIT.
- [cmf-watch-sdk `b1128d6`, install.py](https://github.com/fmctools/cmf-watch-sdk/blob/b1128d651c0b881652e9b9a7ad69b133ee443b10/src/wp2apps/install.py) — размеры слотов, INFO, формат и подтверждения установки.
