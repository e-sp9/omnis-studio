# Omnis Studio

Web configurator, firmware updater, and lightweight desktop companion app for the [Omnis](https://github.com/e-sp9/omnis-keyboard) 39-key split trackball keyboard.

## Architecture (Planned)

- `packages/core`: Shared 39-key physical layout, keymap/settings schema, and transport abstraction (mock + future WebHID / WebUSB DFU / BLE GATT)
- `apps/web`: Browser-based keymap & device configurator and step-by-step firmware updater
- `apps/desktop`: Lightweight Tauri v2 tray/menubar companion app (split battery levels, low-battery notifications, global-shortcut keymap HUD)

## License

MIT License (see `LICENSE`).
