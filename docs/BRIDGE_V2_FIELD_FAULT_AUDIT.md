# E703.11 Bridge V2 field fault audit – Beta 9, v0.7.239

## Field evidence
UID 00200189E481, NVM CRC8/16 valid; original 0x0D00 / 0x1154 / 0x13D6; proposed 0x0DB0 / 0x114A / 0x13DA. HW_DIAG 0x8C00 during target trial, 0x0C00 after restoration. No ADC_T acquired. Bit 15 bs_fil is a filtered supply regulation fault. Bits 11:8 are reserved in public Rev.04 and cannot be interpreted. Original RPGA code 0 is not proof of load resistance.

## Manufacturer evidence
SSC library E703.11 25DS0170E.04, sections 4.4 (pp.9–10), 6.2.1.2 (p.20), 6.2.2.4 (pp.22–23), 6.2.3.2 (p.26), 6.5.1.3 (pp.61–64), 6.5.4 (pp.67–69), 6.7 (pp.83–84) and 7.1.2 (pp.85–86).
The RPGA2 resistor gain also determines the applicable bridge supply current range for regulator stability, not merely ADC scaling. Original code 0 (RPGA2=28): 1.119–2.74 mA; target code 11 (RPGA2=4): 0.160–0.435 mA. Disjoint ranges. At nominal SVDD=2.4 V these correspond to 0.876–2.145 kOhm and 5.517–15.000 kOhm respectively (current limits, not ADC window). The entered 10 kOhm ±30% is not independently confirmed. No valid evidence that actual load meets target current limit. A default original code is also possible. VDD must be at least 3.0 V for SVDD=2.4 V. Startup transient and VDD droop remain alternative causes. Do not bypass bs_fil or automatically scan RPGA codes.

## Native Elmos GUI v3.20
In SSC library: Elmos_allgemein/703 GUI/703 GUI v3.20/pssc_mc_dev/API/lib64/pssc_com_lib.dll, Git blob 27d24398acfd7ff2ae5446713f18fae9373fe812. Static inspection of PE x64 export and code, not a hardware run.
- pssc_com_measure_bridge_current RVA 0x133D0 dispatches to measure_bridge_current_over_supply (0x17380) for programmer types 1/3 (SSP3/SSP3_DUT_70311), and measure_bridge_current_over_aodo (0x16250) for types 4/5 and 6 (per API enum; check actual board support).
- Supply route stops measurement, accesses additional configuration and undocumented/test registers, calls board measurement callback twice (RVA 0x178xx/0x179xx), subtracts two double measurements (RVA 0x17C39), restores configuration and starts measurement. AODO route also accesses test configuration and board callback, with a difference path (RVA 0x172AA); GPIO switching is board-dependent.
- Public API pssc_com_measure_bridge_current(com_t, double*) returns mA and error code; pssc_com_measure_supply_current is a distinct API. Native helper is not equivalent to ADC_T/RPGA inversion. Do not reproduce undocumented test words on production sensors. Use vendor DLL/GUI and supported board for independent reference.
- pssc_cfg_afe_temp_path and pssc_cfg_afe_temp_range_br_kOhm configure/describe a known range, not measure unknown load. Recorded manufacturer-dll-reference.json confirms all 16 nominal I-to-U factors; its configuration selections sometimes use other TPGA gains, not a hardware validation of arbitrary reconfiguration.
- ESP32-C3 current firmware exposes power GPIO, PLC/I2C; VDD explicitly UNMEASURED and no calibrated current input. Pro Micro has A6 diagnostic voltage samples, no calibrated bridge-current sensing interface. A digital bridge cannot reproduce SSP3 board measurement merely by porting commands.

## Recommended next discriminating tests
1. Keep Main and NVM unchanged. Use vendor-supported SSP3 and same fully assembled sensor UID, if possible, record native bridge current and error/return code, nominal SVDD, measured VDD and interface; verify config/CRC after test. At nominal 2.4 V, 0.24 mA corresponds to 10 kOhm; 1.2 mA corresponds to 2 kOhm. Supply tolerance alone contributes roughly ±8.3% at nominal 2.4 V.
2. If no external reference exists, do not treat assumed range as proven. A baseline-only idle/start with original profile can isolate restart fault; capture HW_DIAG before/after, STATUS and CFG_SBC_INTF. Existing experimental diagnostic branch adds a baseline stage but also proceeds to target if it succeeds, so do not run it on an unverified load yet.
3. With actual load range independently established, use the documented RPGA2 current limits, SVDD/VDD and TPGA constraints; use only a compatible stage and restore original settings. Validate ADC_T inversion against independent measurement on multiple known loads. No NVM write, no reserved register modifications, no masked fault.
4. If user has no supported current measurement hardware or known load, the current setup cannot guarantee an absolute resistance for arbitrary unknown loads. Obtain Elmos guidance on a supported unknown-load acquisition procedure, especially whether RPGA2 may be switched safely and what conditions/settling are required.

Physical root cause remains unconfirmed pending independent current or VDD observation. No production fix or hardware-validation claim.
