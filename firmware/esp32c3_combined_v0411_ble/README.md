# ESP32-C3 V0.41.1 – experimental dual trace

Base: V0.41, main commit 5853208ec498b983a983c1af95698b8c22c652e3. No changes to the existing PLC timing functions or production binaries. The workflow reuses the same pinned V0.40 headers and toolchain as V0.41.

## Scope
Warm read of register 0x38 only, USB diagnostics only. Not a release or a validation result. No NVM writes, no cold start during the trace. Connect GPIO3 to GPIO4 through 1 kΩ only on the 3.3 V logic side, with power off. GPIO3 must be an input, without pulls. Use a sacrificial test setup and an independent oscilloscope before any production use. Do not connect an ESP pin to a higher voltage.

Establish a normal PLC GPIO4 session first, then issue USB ASCII commands (one line each):
- `PLC LAB TRACE INFO`
- `PLC LAB TRACE RUN 0` baseline
- `PLC LAB TRACE RUN 1` legacy
- `PLC LAB TRACE RUN 2` internal RMT
- `PLC LAB TRACE RUN 3` simultaneous
Save the entire response. Re-establish the normal session before any subsequent programming; the diagnostic invalidates authorization. If an initialization/cleanup/pin error occurs stop and reboot before resuming.

T3 lines: index, CPU cycles, level. TF lines: frame timing in CPU cycles. T4 lines: index, duration0 in 4 MHz ticks, level0, duration1, level1. TRACE summary includes read result, elapsed read time, configuration comparisons and capture status. Compare actual matching edges and interior pulse widths, preserving raw data and excluding initial/final idle segments explicitly. No automatic alignment or pass claim in firmware. RMT cannot reliably capture indefinitely; full block, early completion and timeouts are marked suspect. Hardware cannot rule out common-mode errors. Use baseline/legacy/internal/dual repeated in alternating order, plus internal with physical tap removed. Compare read CRC, static identity value, errors and timing. Check actual signal with scope, including glitches and response coverage.

Build is an Actions artifact only; do not replace standard V0.41. Arduino ESP32 3.3.7 / NimBLE 2.6.0. Hardware testing remains required.
