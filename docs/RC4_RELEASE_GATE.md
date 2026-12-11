# ESP32-C3 v0.41.12 RC4 – Standardfreigabe

RC4 remains the immutable preview. Do not relabel it, overwrite its binaries, or select it by default until all release gates are met.

- Normal USB and BLE commands share the bridge dispatcher; BLE supports block NVM reads, RAM batches and AFE series. Recovery/repair, native PLC lab and electrical diagnostics intentionally require USB. Do not remove that gate without a separate bounded, cancellable, disconnect-safe BLE protocol and hardware tests.
- Main must recognize RC4 for supported USB diagnostics including R5 CRC records. No new NVM write permission or automatic retry is granted by this patch.
- Before promotion: green Main regression/CI, hardware checks over BLE and USB (normal and blank sensor, cold start, UID/CRC, RAM, NVM programming/readback on a dedicated test sensor, link loss/reconnect including write-state handling), and verified installer selection in both firmware-update.html and programmer-integrated.js. Preserve v0.41 as rollback.
- The BLE transport changes here are host-side only and must pass mock and real hardware tests. RC4 compiled binary is unchanged.
