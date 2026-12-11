# Smart Recovery RC2

v0.42.11 adds opt-in, cooperative USB start cancellation at safe boundaries to v0.42.10 RC1. Normal v0.42 remains default. The legacy and RC1 builds finish the current PLC command before stopping host retries. No NVM writes. RC2 must be hardware-tested before production. Cancellation during explicit recovery uses the existing CRC-ACK/END/EXIT protocol. Beta calibration runtime supports stopping ordinary discovery; advanced SSC recovery remains in normal Main runtime.
