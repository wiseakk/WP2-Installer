# WP2 Installer

[Open WP2 Installer](https://wiseakk.github.io/WP2-Installer/en.html) · [Русская версия](https://wiseakk.github.io/WP2-Installer/) · [Download WIRED Interceptor](https://wiseakk.github.io/WP2-Installer/wired-interceptor.wp2app)

Install local `.wp2app` packages on CMF Watch Pro 2. The browser validates the package, transfers it over Web Bluetooth and checks the installed slot. A different build of an installed app requires confirmation before replacement. The site has no account requirement or backend. Bluetooth credentials stay in browser memory and are excluded from the activity log.

| English · desktop | Русский · мобильный экран |
| --- | --- |
| ![English installer on desktop](screenshots/installer-en.png) | ![Русский установщик на мобильном экране](screenshots/installer-ru-mobile.png) |

## iPhone setup

1. Save [WIRED Interceptor](docs/wired-interceptor.wp2app) or another `.wp2app` to Files. Your watch needs FMC firmware with Channel K and an existing App Loader. Pair it in Nothing X before using the installer.
2. Close Nothing X and other apps connected to the watch. Open the installer’s HTTPS URL in **Bluefy**, tap **Connect watch** and pick your CMF Watch Pro 2.
3. Choose the file, tap **Install** and keep Bluefy in the foreground until **Installation confirmed** appears.
4. Disconnect in the installer and open the installed app from the watch’s Apps menu.

[English guide](https://wiseakk.github.io/WP2-Installer/iphone-en.html) · [Инструкция на русском](https://wiseakk.github.io/WP2-Installer/iphone.html)

## Compatibility and verification

- **Verified in QEMU** — JX402, firmware 1.0.0.73, FMC stub 11 and app ABI 1.3. WIRED Interceptor was transferred through virtual BLE, verified in slot 0 by INFO and recognized on repeat import without writing it again.
- **Physical testing pending** — the iPhone target is iOS 18.6 with Bluefy 3.9.3. The installer has yet to be tested on a physical iPhone or CMF Watch Pro 2.
- **Scope** — the installer handles app slots. It validates package CRCs and the app ABI reported by the stub. It provides no firmware or App Loader update controls.

## По-русски

Откройте установщик в Bluefy по HTTPS. Закройте Nothing X, подключите часы, выберите `.wp2app` из «Файлов» и дождитесь подтверждения установки. Для пробы скачайте WIRED Interceptor. Передача проверена через виртуальный BLE в QEMU. Проверка на физическом iPhone и CMF Watch Pro 2 ещё не проведена.

## Local preview and tests

```sh
python -m http.server 8080 --bind 127.0.0.1 --directory docs
node tests/installer.test.mjs
```

The static site lives in `docs/`. See [upstream sources and licenses](docs/SOURCES.md). The installer is AGPL-3.0. The WIRED demo is distributed under its separate [MIT license](docs/WIRED-LICENSE).
