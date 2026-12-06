# Robodock v2 alpha web app

A plain test UI for the v2 firmware (ESP32 brain + RA4M1 io). Not published; the polished UI comes later.

Serve the repo root, then open the pages in Chrome (Web Bluetooth, Web Serial and WebHID need Chrome or Edge):

    python3 -m http.server 8772
    open http://localhost:8772/web-v2/

| Page | What it does |
|---|---|
| `index.html` | the alpha app: status, guided setup, settings, servos, paths, tests, log, raw requests. Has a demo robot. |
| `field.html` | the field map and path editor; sends paths to a slot. |
| `update.html` | wireless (BLE) update of the brain or the io firmware. |
| `install.html` | first install on a stock MATRIX Mini R4 over USB, no jumpers: reboots the stock ESP32 bridge into its ROM loader (WebHID), backs it up and writes the brain (esptool-js), then sends the io through the brain's `/ota`, which writes it and keeps a copy for self-repair. |

## Firmware files

`install.html` and `update.html` look for firmware in `web-v2/fw/` (not tracked):

    tools/robodock2 build all
    tools/robodock2 web-fw

## Going back to stock

`install.html` downloads the 8 MB ESP32 backup in step 2. To restore it:

    esptool --chip esp32s3 write-flash 0 esp32s3-stock-....bin

`vendor/esptool-js-0.7.1.js` is the esptool-js 0.7.1 bundle from npm (Apache-2.0, see `vendor/esptool-js-LICENSE`).
