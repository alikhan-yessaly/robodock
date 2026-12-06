# Robodock v2 web app

The v2 firmware (ESP32 brain + RA4M1 io) and its browser pages. Published on GitHub Pages (pages.yml). `app/` is the new app; the other pages are plain test tools.

Serve the repo root, then open the pages in Chrome (Web Bluetooth, Web Serial and WebHID need Chrome or Edge):

    python3 -m http.server 8772
    open http://localhost:8772/web-v2/app/     # the new app
    open http://localhost:8772/web-v2/         # the plain test app

| Page | What it does |
|---|---|
| `app/` | **the Robodock app** (v2 beta, the site's front page): live robot home with four doors (Paths, Drive, Match, Robot), the full-screen field editor, Guided Setup, servos, settings built from `/describe`, firmware and diagnostics. Try it with the demo robot. |
| `index.html` | the plain alpha test app: status, guided setup, settings, servos, paths, tests, log, raw requests. Has a demo robot. |
| `field.html` | the field map and path editor; sends paths to a slot. |
| `update.html` | wireless (BLE) update of the brain or the io firmware (developer tool; the app has the same under Robot › Firmware › Update Robodock, over BLE or USB). |
| `install.html` | first install on a stock MATRIX Mini R4 over USB, no jumpers: reboots the stock ESP32 bridge into its ROM loader (WebHID), backs it up and writes the brain (esptool-js), then sends the io through the brain's `/ota`, which writes it and keeps a copy for self-repair. |

## Firmware files

`install.html`, `update.html` and the app's Firmware pages (`fwtools.js`) look for firmware in `web-v2/fw/` (not tracked):

    tools/robodock2 build all
    tools/robodock2 web-fw

## Going back to stock

In the app: Robot › Firmware › Go back to the original firmware. By default it writes Arduino's own ESP32 firmware (UNO R4 WiFi bridge 0.6.1, a merged image at 0x0) that `robodock2 web-fw` downloads into `fw/stock-bridge.bin` from Arduino's firmware index, checked by SHA-256. It can also write the 8 MB backup the installer saved (the app's installer also keeps a copy in the browser's IndexedDB), or Arduino's UNOR4-WIFI-S3 .bin, at 0x0 over the ESP32's USB, then restarts it. By hand:

    esptool --chip esp32s3 write-flash 0 esp32s3-stock-....bin

`vendor/esptool-js-0.7.1.js` is the esptool-js 0.7.1 bundle from npm (Apache-2.0, see `vendor/esptool-js-LICENSE`).
