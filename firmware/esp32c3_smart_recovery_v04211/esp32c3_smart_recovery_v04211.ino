/*
  ELMOS E703.11 · ESP32-C3 SuperMini USB bridge for One-Wire and I2C register access
  ======================================================
  Board: ESP32-C3 SuperMini (ESP32-C3 with native USB Serial/JTAG)
  Arduino IDE: ESP32 by Espressif Systems
  Board: "ESP32C3 Dev Module"
  Tools > USB CDC On Boot > Enabled
  Port: the native USB-C device, not an external UART adapter
  Serial monitor: 115200 baud, close it before Chrome/Web Serial.

  Connect GPIO 4/5/6 through an external AODO transceiver.
  A pull-down on its active-high OE keeps it off during reset.
  GPIO18/19 are reserved for USB. Optional GPIO10 controls a sensor load switch.
*/
#include <Arduino.h>
#include <esp_system.h>
#include <string.h>
#include "plc_read.h"
#include <ElmosI2c.h>
#include "ble_transport.h"
#include "recovery_lab.h"
#include "adaptive_start_profile.h"

#if !defined(CONFIG_IDF_TARGET_ESP32C3)
#error "This sketch is specifically for ESP32-C3 SuperMini. Select ESP32C3 Dev Module."
#endif

// Select Tools > USB CDC On Boot > Enabled, otherwise Serial may be UART0.
#if defined(ARDUINO_USB_CDC_ON_BOOT) && !ARDUINO_USB_CDC_ON_BOOT
#warning "Enable USB CDC On Boot for native USB communication in Arduino IDE."
#endif

static char lineBuffer[96];
static size_t lineLength = 0;
static uint32_t requests = 0;
static unsigned plcBaud = 100000;
static uint8_t activeSlave = plc::ReadAddress;
static bool recoveryUsed = false;
static bool coldStartVerified = false;
static uint8_t coldStartAddress = 0;
static uint16_t coldStartUid[3];
// First-calibration proof is separate from normal cold-start authorization.
static bool firstPending=false, firstVerified=false, firstWriteMode=false;
static uint8_t firstSlave=0;
static unsigned firstRate=0;
static uint16_t firstUid[3]{}, firstOriginal[64]{}, firstData=0;
static void clearFirstProof(){firstPending=false;firstVerified=false;firstWriteMode=false;}
static bool nvmArmed = false;
static bool nvmOutputMode = false;
static bool nvmHostMode = false;
static bool nvmDataPending = false;
static uint32_t nvmArmedAt = 0;
static uint32_t nvmLastCommandAt = 0;
static bool outputDataPending = false;
static uint16_t outputPendingWord = 0;
static uint16_t originalOutputCfgEn = 0;
static bool i2cMode = false;
static bool recoveryMode = false;
static bool bridgeIoBeforeRecovery = false;

static void disarmNvm() {
  nvmArmed = false;
  firstWriteMode=false;
  nvmOutputMode = false;
  nvmHostMode = false;
  outputDataPending = false;
  nvmDataPending = false;
}

// Read the original (not temporary RAM) CFG_EN word from chip user NVM.
// Fail closed on read/status errors or timeout.
static bool readOriginalOutputCfgEn(uint16_t &cfg) {
  plc::writeWord(0x4E, 0x4C20, plcBaud, false, false, activeSlave);
  for (unsigned attempt = 0; attempt < 35; ++attempt) {
    uint16_t status = 0;
    if (plc::readWord(0x46, plcBaud, status, nullptr, activeSlave)) return false;
    if ((status & 7) == 0) {
      delay(3);
      uint16_t confirmed = 0;
      if (plc::readWord(0x46, plcBaud, confirmed, nullptr, activeSlave) ||
          (confirmed & 7) != 0) return false;
      return !plc::readWord(0x48, plcBaud, cfg, nullptr, activeSlave);
    }
    delay(6);
  }
  return false;
}

static void answer(const char *message) {
  // Same line-terminator as the existing SSP3-oriented Web Serial parser.
  // Let USB Serial/JTAG service frames after PLC bit timing masked interrupts.
  delay(2);
  ble::out.printf("%s\r\n:\r\n", message);
  ble::out.flush(); // Complete the prompt before the next USB request.
}

static void printUid(unsigned baud) {
  constexpr uint8_t addresses[] = {0x38, 0x52, 0x50};
  uint16_t words[3];
  for (unsigned i = 0; i < 3; ++i) {
    if (const char *error = plc::readWord(addresses[i], baud, words[i], nullptr, activeSlave)) {
      answer(error);
      return;
    }
  }
  ble::out.printf("# E70311 UID=%04X%04X%04X\r\n:\r\n",
                static_cast<unsigned>(words[0]), static_cast<unsigned>(words[1]),
                static_cast<unsigned>(words[2]));
  ble::out.flush();
}

static int hexDigit(char ch) {
  if (ch >= '0' && ch <= '9') return ch - '0';
  if (ch >= 'A' && ch <= 'F') return ch - 'A' + 10;
  return -1;
}

// Transport, not a second copy of the calibration logic. The Web-App
// validates chip registers. The bridge keeps an explicit user-NVM session.
static bool nvmSessionActive() {
  if (!nvmArmed) return false;
  const uint32_t now = millis();
  if (now - nvmLastCommandAt > 20000u || now - nvmArmedAt > 180000u) {
    disarmNvm();
    return false;
  }
  nvmLastCommandAt = now;
  return true;
}
static void armNvmSession() {
  nvmArmed = true;
  nvmArmedAt = nvmLastCommandAt = millis();
}
static bool allowedWrite(uint8_t address, uint16_t word) {
  if (address == 0x4A) return nvmSessionActive();
  if (address != 0x4E) return true; // Any other aligned 16-bit RAM register
  if ((word & 0xFF81) == 0x4C00 || word == 0x0000) return true;
  if (!nvmSessionActive()) return false;
  if (word == 0x98BD || word == 0x25BF || word == 0x36D8 || word == 0x8800) return true;
  if ((word & 0xFF81) != 0xA300) return false;
  const unsigned index = (word & 0xFF) >> 1;
  if(firstWriteMode){
    if(!nvmDataPending)return false;
    switch(index){
      case 16: return (firstData&3)==2 && ((firstData^firstOriginal[16])&~uint16_t(0x00CF))==0;
      case 17: return (firstOriginal[17]&4) && firstData==(firstOriginal[17]&~uint16_t(4));
      case 18: return (firstOriginal[17]&4) && firstData==(firstOriginal[18]&~uint16_t(0x3000));
      case 21: return firstData==1;
      case 22: return ((firstOriginal[16]>>9)&7)>=1&&((firstOriginal[16]>>9)&7)<=3&&firstData==0x0880;
      case 24: case 25: case 26: case 30: case 31: case 32:
      case 51: case 52: case 53: case 54: case 57: case 58: case 59: case 60: case 63: return true;
      case 27: return ((firstData^firstOriginal[27])&~uint16_t(3))==0 && (firstData&3)!=3;
      case 28: return (firstData&0x0800) && ((firstData^firstOriginal[28])&0xE000)==0;
      default: return index>=33&&index<=50;
    }
  }
  if (nvmHostMode) return nvmDataPending && index >= 16 && index <= 63;
  if (nvmOutputMode) {
    if (!outputDataPending) return false;
    if (index == 16)
      return ((outputPendingWord ^ originalOutputCfgEn) & ~uint16_t(0x00C0)) == 0;
    return index == 57 || index == 58 || index == 59 || index == 60 || index == 63;
  }
  return index == 28 || (index >= 30 && index <= 54) || index == 63;
}

static void plcFrame(const char *hex) {
  const size_t length = strlen(hex);
  const bool read = length == 9 && hex[8] == '.';
  if (!read && length != 14) {
    answer("!BRIDGE PLC_BAD_LENGTH");
    return;
  }
  uint8_t frame[7];
  for (size_t i = 0; i < length / 2; ++i) {
    const int high = hexDigit(hex[2 * i]), low = hexDigit(hex[2 * i + 1]);
    if (high < 0 || low < 0) {
      answer("!BRIDGE PLC_BAD_HEX");
      return;
    }
    frame[i] = (high << 4) | low;
  }
  const uint8_t address = frame[2], header = frame[3];
  const uint8_t slave = frame[1] | 1;
  if (frame[0] != plc::Preamble || (frame[1] & 1) != read ||
      (slave != 0x6D && slave != 0x7D) || (address & 1) ||
      header != plc::readHeader(address, slave)) {
    answer("!BRIDGE PLC_BAD_HEADER");
    return;
  }
  if (read) {
    uint16_t word;
    uint8_t checksum;
    if (const char *error = plc::readWord(address, plcBaud, word, &checksum, slave)) {
      answer(error);
      return;
    }
    char response[9];
    snprintf(response, sizeof(response), "%02X %02X %02X",
             unsigned(word >> 8), unsigned(word & 0xFF), unsigned(checksum));
    answer(response);
    return;
  }
  const uint16_t word = (uint16_t(frame[4]) << 8) | frame[5];
  if (frame[6] != plc::writeCrc(address, header, frame[4], frame[5])) {
    answer("!BRIDGE PLC_BAD_CRC");
    return;
  }
  if (slave != activeSlave || !allowedWrite(address, word)) {
    answer("!BRIDGE PLC_WRITE_DENIED");
    return;
  }
  plc::writeWord(address, word, plcBaud, false, false, slave);
  if (nvmHostMode && address == 0x4A) {nvmDataPending = true; if(firstWriteMode)firstData=word;}
  if (nvmHostMode && address == 0x4E && (word & 0xFF81) == 0xA300) nvmDataPending = false;
  if (nvmOutputMode) {
    if (address == 0x4A) {
      outputPendingWord = word;
      outputDataPending = true;
    } else if (address == 0x4E && (word & 0xFF81) == 0xA300) {
      outputDataPending = false;
    }
  }
  answer("# PLC FRAME SENT");
}

static const char *probeAtRate(uint8_t slave, unsigned baud) {
  uint16_t afe, adc, cfg, pads;
  if (const char *e = plc::readWord(0x1C, baud, afe, nullptr, slave)) return e;
  if (!afe) return "!BRIDGE PLC_NO_VALID_FRAME"; // operational gate; guarded blank handoff separate
  if (const char *e = plc::readWord(0x2A, baud, adc, nullptr, slave)) return e;
  if (const char *e = plc::readWord(0x06, baud, cfg, nullptr, slave)) return e;
  if (const char *e = plc::readWord(0x0A, baud, pads, nullptr, slave)) return e;
  const uint8_t configured = ((cfg >> 8) & 0x7E) | ((pads & 0x1000) ? 0x80 : 0) | 1;
  if (configured != slave) return "!BRIDGE PLC_ADDRESS_MISMATCH";
  activeSlave = slave;
  return nullptr;
}

static const char *probe(uint8_t slave) {
  return probeAtRate(slave, plcBaud);
}

// The startup cookie can leave CFG_PERIOD set to its second frame.
static const char *startContinuousAfterCookie() {
  uint16_t period;
  if (const char *error = plc::readWord(0x0E, plcBaud, period, nullptr, activeSlave))
    return error;
  if (period != 0x5CFD) return nullptr;
  plc::writeWord(0x0E, 0x0001, plcBaud, false, false, activeSlave);
  if (const char *error = plc::readWord(0x0E, plcBaud, period, nullptr, activeSlave))
    return error;
  if (period != 0x0001) return "!BRIDGE PLC_PERIOD_READBACK_FAILED";
  plc::writeWord(0x22, 0x8B93, plcBaud, false, false, activeSlave);
  return nullptr;
}

static const char *probeAddresses() {
  const char *error = probe(activeSlave);
  if (error && strcmp(error, "!BRIDGE PLC_NO_VALID_FRAME") == 0)
    error = probe(activeSlave == 0x6D ? 0x7D : 0x6D);
  return error;
}

// Bounded, volatile-only cold-start fallback derived from R5 recovery.

static constexpr AdaptiveStartProfile adaptiveProfiles[] = {
  {125000,1500,50,100,false}, {125000,1500,50,100,true},
  {125000,1500,50,100,true}, {125000,1250,50,100,true},
  {125000,1750,50,100,true}, {187500,1500,50,100,true},
  {100000,1500,50,500,true},
  // R5 recovered sensors with a 4 ms startup window using this sequence.
  {100000,100,400,100,true}
};
static bool adaptiveReadUid(uint8_t slave,unsigned baud,uint16_t (&uid)[3]) {
  constexpr uint8_t regs[]={0x38,0x52,0x50};
  for(unsigned i=0;i<3;i++)if(plc::readWord(regs[i],baud,uid[i],nullptr,slave))return false;
  return recovery::validUid(uid);
}
static void sendBroadcastProfile(const AdaptiveStartProfile &profile);
static bool tryBroadcastProfile(const AdaptiveStartProfile &profile, int readGap, uint16_t (&uid)[3], int initialGap=0);
// Transmit the startup frames contiguously in firmware.
static void sendBroadcastProfile(const AdaptiveStartProfile &profile) {
  plc::startupDelayUs=profile.delayUs;
  plc::gapOverrideUs=profile.gapUs;
  plc::powerOffMs=profile.offMs;
  plc::powerOffBeforeStart();
  recovery::fixedBroadcast(0xAC,0x2B42,profile.baud,true);
  recovery::fixedBroadcast(0x0E,0x5CFD,profile.baud,false);
  if(profile.ramEnable)recovery::fixedBroadcast(0x06,0x6C05,profile.baud,false);
}
static bool tryBroadcastProfile(const AdaptiveStartProfile &profile, int readGap, uint16_t (&uid)[3], int initialGap) {
  sendBroadcastProfile(profile);
  plc::gapOverrideUs=initialGap;
  for(uint8_t slave:{uint8_t(0x6D),uint8_t(0x7D)}){
    uint16_t first=0,afe=0,repeat[3]{};
    plc::readWord(0x38,profile.baud,first,nullptr,slave);
    plc::readWord(0x1C,profile.baud,afe,nullptr,slave);
    if(!adaptiveReadUid(slave,profile.baud,uid)||!adaptiveReadUid(slave,profile.baud,repeat)||memcmp(uid,repeat,sizeof(uid)))continue;
    plc::gapOverrideUs=readGap;
    if(probeAtRate(slave,profile.baud)){plc::gapOverrideUs=initialGap;continue;}
    plcBaud=profile.baud;
    recoveryUsed=profile.ramEnable;
    return true;
  }
  return false;
}
static bool handoffBlankAfeToHost(unsigned requested);
static constexpr char BlankHostInit[]="!BRIDGE PLC_BLANK_HOST_INIT";
static bool startCancelled=false;
static bool startCancelCheck(){if(ble::out.route)return false;if(Serial.peek()=='!'){Serial.read();startCancelled=true;}return startCancelled;}
static const char *adaptiveColdStart(bool allowBlank=false) {
  const auto oldDelay=plc::startupDelayUs;
  const auto oldGap=plc::gapOverrideUs;
  const auto oldOff=plc::powerOffMs;
  const auto oldBaud=plcBaud;
  const auto oldSlave=activeSlave;
  const bool oldRecovery=recoveryUsed;
  for(unsigned i=0;i<sizeof(adaptiveProfiles)/sizeof(adaptiveProfiles[0])&&!startCancelCheck();++i){
    if(i==2){
      const AdaptiveStartProfile candidate={100000,750,50,100,true};
      uint16_t candidateUid[3]{};
      if(tryBroadcastProfile(candidate,oldGap,candidateUid)){
        plc::startupDelayUs=oldDelay;plc::powerOffMs=oldOff;
        ble::out.printf("# PLC_ADAPTIVE_CANDIDATE BAUD=100000 START_US=750 GAP_US=50 NVM_WRITES=0\r\n");
        return nullptr;
      }
      if(allowBlank){
        plcBaud=100000;activeSlave=0x6D;plc::gapOverrideUs=oldGap;
        if(handoffBlankAfeToHost(100000)){plc::startupDelayUs=oldDelay;plc::powerOffMs=oldOff;return BlankHostInit;}
        plcBaud=oldBaud;activeSlave=oldSlave;
      }
      if(startCancelCheck())break;
      const AdaptiveStartProfile longer={100000,750,50,500,true};
      if(tryBroadcastProfile(longer,oldGap,candidateUid)){
        plc::startupDelayUs=oldDelay;plc::powerOffMs=oldOff;
        ble::out.printf("# PLC_ADAPTIVE_CANDIDATE_LONG_OFF BAUD=100000 START_US=750 GAP_US=50 OFF_MS=500 NVM_WRITES=0\r\n");
        return nullptr;
      }
      if(allowBlank){
        plcBaud=100000;activeSlave=0x6D;plc::gapOverrideUs=oldGap;
        if(handoffBlankAfeToHost(100000)){plc::startupDelayUs=oldDelay;plc::powerOffMs=oldOff;return BlankHostInit;}
        plcBaud=oldBaud;activeSlave=oldSlave;
      }
    }
    if(startCancelCheck())break;
    if(i==2){
      // Slower read gap only as an additional fallback; never change the known-good primary sequence.
      const AdaptiveStartProfile slow={100000,750,50,500,true};
      uint16_t uid[3]{};
      if(tryBroadcastProfile(slow,3500,uid,1000)){
        plc::startupDelayUs=oldDelay;plc::powerOffMs=oldOff;
        ble::out.printf("# PLC_ADAPTIVE_SLOW_READ BAUD=100000 START_US=750 OFF_MS=500 READ_GAP_US=3500 NVM_WRITES=0\r\n");
        return nullptr;
      }
      if(allowBlank){
        plcBaud=100000;activeSlave=0x6D;plc::gapOverrideUs=1000;
        if(handoffBlankAfeToHost(100000)){plc::startupDelayUs=oldDelay;plc::powerOffMs=oldOff;return BlankHostInit;}
        plcBaud=oldBaud;activeSlave=oldSlave;
      }
    }
    if(startCancelCheck())break;
    const auto &p=adaptiveProfiles[i];
    uint16_t uid[3]{};
    if(!tryBroadcastProfile(p,oldGap,uid))continue;
    plc::startupDelayUs=oldDelay;plc::powerOffMs=oldOff;
    ble::out.printf("# PLC_ADAPTIVE_START profile=%u BAUD=%u START_US=%u GAP_US=%u OFF_MS=%u RAM_ENABLE=%u UID=%04X%04X%04X NVM_WRITES=0\r\n",i+1,p.baud,p.delayUs,p.gapUs,p.offMs,unsigned(p.ramEnable),unsigned(uid[0]),unsigned(uid[1]),unsigned(uid[2]));
    return nullptr;
  }
  // Additional early-start candidates for sensors that answer only inside their
  // startup window. Keep the known successful normal path and old profiles first.
  constexpr AdaptiveStartProfile early[]={
    {187500,350,50,100,true},{187500,500,100,100,true},
    {125000,100,50,100,true},{125000,350,50,100,true},
    {125000,500,100,100,true},{187500,350,50,500,true}
  };
  for(const auto &p:early){
    if(startCancelCheck())break;
    for(uint8_t slave:{uint8_t(0x6D),uint8_t(0x7D)}){
      if(startCancelCheck())break;
      plc::startupDelayUs=p.delayUs;plc::gapOverrideUs=p.gapUs;plc::powerOffMs=p.offMs;
      if(plc::singlePin){gpio_set_direction(plc::Tx,GPIO_MODE_INPUT);gpio_pullup_dis(plc::Tx);gpio_pulldown_dis(plc::Tx);}
      plc::powerOffBeforeStart();
      recovery::fixedBroadcast(0xAC,0x2B42,p.baud,true);
      recovery::fixedBroadcast(0x0E,0x5CFD,p.baud,false);
      recovery::fixedBroadcast(0x06,0x6C05,p.baud,false);
      plc::gapOverrideUs=0;
      uint16_t cfg=0,uid[3]{},again[3]{};
      if(plc::readWord(0x06,p.baud,cfg,nullptr,slave)||!(cfg&4))continue;
      plcBaud=p.baud;activeSlave=slave;
      // Use the exact existing volatile period/continuous initialization helper.
      if(startContinuousAfterCookie())continue;
      if(!adaptiveReadUid(slave,p.baud,uid)||!adaptiveReadUid(slave,p.baud,again)||memcmp(uid,again,sizeof(uid)))continue;
      plc::gapOverrideUs=oldGap;
      if(probeAtRate(slave,p.baud))continue;
      recoveryUsed=true;plc::startupDelayUs=oldDelay;plc::powerOffMs=oldOff;
      ble::out.printf("# PLC_ADAPTIVE_EARLY BAUD=%u START_US=%u GAP_US=%u OFF_MS=%u UID=%04X%04X%04X NVM_WRITES=0\r\n",p.baud,p.delayUs,p.gapUs,p.offMs,unsigned(uid[0]),unsigned(uid[1]),unsigned(uid[2]));
      return nullptr;
    }
  }
  plc::startupDelayUs=oldDelay;plc::gapOverrideUs=oldGap;plc::powerOffMs=oldOff;
  plcBaud=oldBaud;activeSlave=oldSlave;recoveryUsed=oldRecovery;
  return "!BRIDGE PLC_NO_VALID_FRAME";
}

static const char *openPlcAccess(bool powerCycle, bool recover = false, bool allowBlankHandoff = false) {
  disarmNvm();
  if (powerCycle) {
    clearFirstProof();
    coldStartVerified = false;
    recoveryUsed = false;
  }
  const char *error = nullptr;
  if (powerCycle && recover) {
    // Replay the broadcast sequence captured from the SSP3 before falling back
    // to the existing address-specific start at the selected rate.
    constexpr unsigned ssp3Rate = 187500;
    constexpr uint8_t first[] = {0x02, 0xFE, 0xAC, 0x1C, 0x2B, 0x42, 0x86};
    constexpr uint8_t second[] = {0x02, 0xFE, 0x0E, 0x1A, 0x5C, 0xFD, 0xD5};
    plc::powerOffBeforeStart();
    plc::transfer(first, sizeof(first), ssp3Rate, nullptr, 0, true, false);
    plc::transfer(second, sizeof(second), ssp3Rate, nullptr, 0, false, true);
    plc::transfer(plc::PsscRamAccess, sizeof(plc::PsscRamAccess), ssp3Rate, nullptr, 0, false, true);
    recoveryUsed = true;
    error = probeAtRate(0x6D, ssp3Rate);
    if (!error) plcBaud = ssp3Rate;
    else {
      plc::enableAccess(plcBaud, true, true);
      error = probe(0x6D);
    }
  } else if (recover) {
    // Mark the session before attempting the write, including on a lost reply.
    recoveryUsed = true;
    plc::enableAccess(plcBaud, powerCycle, true);
    error = probe(0x6D);
  } else {
    if (powerCycle) plc::enableAccess(plcBaud, true, false);
    // A verified blank device needs host RAM initialization, not more resets.
    // Only the regular host cold-start caller opts into this early exit.
    if(allowBlankHandoff&&powerCycle&&handoffBlankAfeToHost(plcBaud))return BlankHostInit;
    error = probeAddresses();
    if (error && strcmp(error, "!BRIDGE PLC_NO_VALID_FRAME") == 0) {
      plc::enableAccess(plcBaud, false, false, 0x6D);
      error = probe(0x6D);
      if (error && strcmp(error, "!BRIDGE PLC_NO_VALID_FRAME") == 0) {
        plc::enableAccess(plcBaud, powerCycle, false, 0x7D);
        error = probe(0x7D);
      }
    }
  }
  if(startCancelCheck())return "!BRIDGE PLC_START_CANCELLED";
  if (error && powerCycle) error = adaptiveColdStart(allowBlankHandoff);
  if (!error) error = startContinuousAfterCookie();
  return error;
}

static bool readActiveUid(uint16_t (&uid)[3]) {
  constexpr uint8_t registers[] = {0x38, 0x52, 0x50};
  for (unsigned i = 0; i < 3; ++i) {
    if (plc::readWord(registers[i], plcBaud, uid[i], nullptr, activeSlave)) return false;
  }
  return (uid[0] & 0xFFF8) == 0x0020 && (uid[1] || uid[2]) &&
         !(uid[1] == 0xFFFF && uid[2] == 0xFFFF);
}

static bool coldStartMatches() {
  uint16_t uid[3];
  if (!coldStartVerified || coldStartAddress != activeSlave ||
      !readActiveUid(uid) || memcmp(uid, coldStartUid, sizeof(uid)) != 0) {
    coldStartVerified = false;
    return false;
  }
  return true;
}

// Match the successful Lab strategy 5 entry conditions. Do not power-cycle
// an already-established session and do not change split-pin wiring.
static void prepareSinglePinColdStart(){
  gpio_set_direction(plc::Tx,GPIO_MODE_INPUT);
  gpio_pullup_dis(plc::Tx);gpio_pulldown_dis(plc::Tx);
  activeSlave=plc::ReadAddress;
}
static const char *validateSinglePinStart(){
  uint16_t first=0,late=0,uid[3]{},again[3]{};
  const char *e=plc::readWord(0x06,plcBaud,first,nullptr,activeSlave);
  if(e)return e;
  if(!(first&4))return "!BRIDGE PLC_IDENTITY_UNVERIFIED";
  // CRC-valid traffic during startup can stop when the sensor switches AODO.
  recovery::waitFromPower(plc::lastPowerCommandUs,250000);
  if(plc::readWord(0x06,plcBaud,late,nullptr,activeSlave)||!(late&4))
    return "!BRIDGE PLC_START_WINDOW_ONLY";
  if(!adaptiveReadUid(activeSlave,plcBaud,uid)||!adaptiveReadUid(activeSlave,plcBaud,again)||memcmp(uid,again,sizeof(uid)))return "!BRIDGE PLC_IDENTITY_UNVERIFIED";
  for(unsigned i=0;i<5;i++){
    uint16_t afe=0,adc=0,cfg=0;
    if((e=plc::readWord(0x1C,plcBaud,afe,nullptr,activeSlave)))return e;
    if((e=plc::readWord(0x2A,plcBaud,adc,nullptr,activeSlave)))return e;
    if((e=plc::readWord(0x06,plcBaud,cfg,nullptr,activeSlave)))return e;
    if(!(cfg&4)||!(afe&0x0800))return "!BRIDGE PLC_IDENTITY_UNVERIFIED";
    delay(10);
  }
  return nullptr;
}
// A pressure-blank device may answer with a CRC-valid zero AFE. This is
// bus access, not a measurement-ready device or a firmware NVM permission.
// Leave the existing host blank-init protocol intact; it independently
// reads all 64 NVM words, checks UID and both CRCs before any RAM changes.
static bool handoffBlankAfeToHost(unsigned requested){
  if(requested!=100000||plcBaud!=requested||!plc::singlePin)return false;
  constexpr uint8_t slave=0x6D;
  uint16_t afe=0,again=0,cfg=0,pads=0,en=0,uid[3]{},repeat[3]{};
  if(plc::readWord(0x1C,requested,afe,nullptr,slave)||afe!=0||
     plc::readWord(0x06,requested,cfg,nullptr,slave)||!(cfg&4)||
     plc::readWord(0x0A,requested,pads,nullptr,slave)||
     (((cfg>>8)&0x7E)|((pads&0x1000)?0x80:0)|1)!=slave||
     plc::readWord(0x04,requested,en,nullptr,slave)||(en&3)!=0||
     !adaptiveReadUid(slave,requested,uid)||
     !adaptiveReadUid(slave,requested,repeat)||memcmp(uid,repeat,sizeof(uid))||
     plc::readWord(0x1C,requested,again,nullptr,slave)||again!=0)return false;
  activeSlave=slave;disarmNvm();coldStartVerified=false;recoveryUsed=true;
  firstPending=true;firstVerified=false;firstSlave=slave;firstRate=requested;memcpy(firstUid,uid,sizeof(firstUid));
  ble::out.printf("# PLC_BLANK_AFE CRC_OK UID=%04X%04X%04X BAUD=%u HOST_RAM_INIT_REQUIRED=1 NVM_ARMED=0 NVM_WRITES=0\r\n",unsigned(uid[0]),unsigned(uid[1]),unsigned(uid[2]),requested);
  // Legacy host recognizes this final marker and performs its guarded
  // blank-device RX and NVM validation. The distinct diagnostic above
  // preserves the actual reason without falsely returning PLC ACCESS.
  return true;
}
// Read CM without unlocking the user or factory areas.
static bool firstReadWord(unsigned i,uint16_t &word){
  plc::writeWord(0x4E,uint16_t(0x4C00|i*2),plcBaud,false,false,activeSlave);
  for(unsigned tries=0;tries<35;tries++){
    uint16_t status=0,again=0;
    if(plc::readWord(0x46,plcBaud,status,nullptr,activeSlave))return false;
    if(!(status&7)){
      delay(3);
      if(plc::readWord(0x46,plcBaud,again,nullptr,activeSlave)||(again&7))return false;
      return !plc::readWord(0x48,plcBaud,word,nullptr,activeSlave);
    }
    delay(6);
  }
  return false;
}
static bool firstIdentity(){
  uint16_t uid[3]{};
  return firstPending&&firstSlave==activeSlave&&firstRate==plcBaud&&
    readActiveUid(uid)&&!memcmp(uid,firstUid,sizeof(uid));
}
static bool firstReadImage(uint16_t (&w)[64]){
  if(!firstIdentity())return false;
  for(unsigned i=0;i<64;i++)if(!firstReadWord(i,w[i]))return false;
  if(!firstIdentity()||w[0]!=firstUid[2]||w[1]!=firstUid[1]||
    recovery::nvmCrc(w,63*16,16,0xFFFF,0x8005)!=w[63]||
    recovery::nvmCrc(w,15*16+8,8,0xFF,7)!=(w[15]>>8))return false;
  // Exact pressure-blank signature already required by the host.
  if(w[28]!=0||(w[16]&3)!=0||((w[16]&12)!=0&&(w[16]&12)!=4)||w[21]!=0||
    w[57]!=0||w[58]!=0||w[31]!=0||w[32]!=0x1000||w[51]!=0x0F4D||
    w[52]!=0xBC8E||w[53]!=0xFC54||w[54]!=0)return false;
  for(unsigned i=33;i<=50;i++)if(w[i]!=0)return false;
  return true;
}
static bool firstRamReady(){
  uint16_t afe=0,en=0,period=0;
  if(!firstIdentity()||probe(activeSlave)||
     plc::readWord(0x1C,plcBaud,afe,nullptr,activeSlave)||
     plc::readWord(0x04,plcBaud,en,nullptr,activeSlave)||
     plc::readWord(0x0E,plcBaud,period,nullptr,activeSlave))return false;
  return (afe&0x0800)&&!(afe&0xE000)&&(en&3)==2&&period==1&&firstIdentity();
}
static bool verifyFirstStart(bool again){
  uint16_t words[64]{};
  if(!firstRamReady()||!firstReadImage(words)||!firstRamReady())return false;
  if(again)return firstVerified&&!memcmp(words,firstOriginal,sizeof(words));
  memcpy(firstOriginal,words,sizeof(words));firstVerified=true;return true;
}
static const char *startPreferredBroadcast(){
  const auto delayUs=plc::startupDelayUs;
  const auto gap=plc::gapOverrideUs;
  const auto offMs=plc::powerOffMs;
  uint16_t uid[3]{};
  const bool connected=tryBroadcastProfile(adaptiveProfiles[0],gap,uid);
  plc::startupDelayUs=delayUs;
  plc::gapOverrideUs=gap;
  plc::powerOffMs=offMs;
  if(!connected)return "!BRIDGE PLC_NO_VALID_FRAME";
  if(const char *error=startContinuousAfterCookie())return error;
  return validateSinglePinStart();
}

// The archived successful R5 profile only opens RAM access. Waiting before
// the first read also keeps requests out of the AODO transition.
static const char *startRecoveryHandoff(){
  // Preserve the 20 us frame gap. A full second powered off was repeatable
  // on the loaded test sensor, where 100 ms left the startup intermittent.
  constexpr AdaptiveStartProfile profile={125000,1500,20,1000,true};
  const auto delayUs=plc::startupDelayUs;
  const auto gap=plc::gapOverrideUs;
  const auto offMs=plc::powerOffMs;
  for(unsigned attempt=1;attempt<=2&&!startCancelCheck();attempt++){
    prepareSinglePinColdStart();
    sendBroadcastProfile(profile);
    plc::gapOverrideUs=0;
    recovery::waitFromPower(plc::lastPowerCommandUs,250000);
    uint16_t cfg=0,uid[3]{},repeat[3]{},sample=0;
    constexpr uint8_t slave=plc::ReadAddress;
    const bool stable=!plc::readWord(0x06,profile.baud,cfg,nullptr,slave)&&(cfg&4)&&
      adaptiveReadUid(slave,profile.baud,uid)&&adaptiveReadUid(slave,profile.baud,repeat)&&
      !memcmp(uid,repeat,sizeof(uid))&&!plc::readWord(0x2A,profile.baud,sample,nullptr,slave);
    plc::startupDelayUs=delayUs;
    plc::gapOverrideUs=stable?3500:gap;
    plc::powerOffMs=offMs;
    if(!stable)continue;
    plcBaud=profile.baud;
    activeSlave=slave;
    recoveryUsed=true;
    if(startContinuousAfterCookie()||validateSinglePinStart()){plc::gapOverrideUs=gap;continue;}
    ble::out.printf("# PLC_R5_HANDOFF VERIFIED TRY=%u BAUD=%u GAP_US=%u READ_GAP_US=3500 NVM_WRITES=0\r\n",attempt,profile.baud,profile.gapUs);
    return nullptr;
  }
  return "!BRIDGE PLC_NO_VALID_FRAME";
}

static const char *labPromoteColdStart();
static void establishAccess(bool powerCycle, bool recover = false) {
  startCancelled=false;
  if(powerCycle||recover)clearFirstProof();
  const bool sync=powerCycle&&!recover&&plc::singlePin;
  const unsigned requested=plcBaud;
  if(sync){plc::gapOverrideUs=-1;prepareSinglePinColdStart();}
  const char *error=nullptr;
  // A previous successful start may have promoted the effective rate to
  // 125000. A subsequent PLC START must still use the same cold-start path.
  const bool preferBroadcast=sync&&(requested==100000||requested==125000);
  if(preferBroadcast){
    disarmNvm();
    coldStartVerified=false;
    recoveryUsed=false;
    error=startPreferredBroadcast();
    if(!error){
      ble::out.printf("# PLC_BROADCAST_START VERIFIED BAUD=%u NVM_WRITES=0\r\n",plcBaud);
    }else{
      ble::out.printf("# PLC_BROADCAST_START FALLBACK ERROR=%s\r\n",error+(*error=='!'?1:0));
      if(startCancelCheck()){clearFirstProof();answer("!BRIDGE PLC_START_CANCELLED");return;}
      error=startRecoveryHandoff();
      if(error){
        plcBaud=requested;
        recoveryUsed=false;
        prepareSinglePinColdStart();
      }
    }
  }
  if(startCancelCheck()){clearFirstProof();answer("!BRIDGE PLC_START_CANCELLED");return;}
  if(!preferBroadcast||error){
    error=openPlcAccess(powerCycle,recover,sync);
    if(error==BlankHostInit){answer("!BRIDGE PLC_NO_VALID_FRAME");return;}
    if(!error&&sync)error=validateSinglePinStart();
  }
  if(startCancelCheck()){clearFirstProof();answer("!BRIDGE PLC_START_CANCELLED");return;}
  if(sync&&error){
    if(handoffBlankAfeToHost(requested)){answer("!BRIDGE PLC_NO_VALID_FRAME");return;}
    ble::out.printf("# PLC_SYNC_STAGE FIRST_FAILED REQUESTED=%u ERROR=%s\r\n",requested,error+(*error=='!'?1:0));
    // Reuse the exact measured Lab path, including frame instrumentation
    // without GPIO3 polling. The Lab path proved successful with a single
    // 125 kBd / 1500 us / RAM-enable start, not just an adaptive chain.
    error=labPromoteColdStart();
    if(startCancelCheck()){clearFirstProof();answer("!BRIDGE PLC_START_CANCELLED");return;}
    if(error){
      if(handoffBlankAfeToHost(requested)){answer("!BRIDGE PLC_NO_VALID_FRAME");return;}
      prepareSinglePinColdStart();plcBaud=100000;
      error=openPlcAccess(true,false);
      if(!error)error=validateSinglePinStart();
    }
  }
  if(startCancelCheck()){clearFirstProof();answer("!BRIDGE PLC_START_CANCELLED");return;}
  if(error){
    clearFirstProof();
    if(sync)ble::out.printf("# PLC_SYNC_STAGE FAILED RATE=%u ERROR=%s\r\n",plcBaud,error+(*error=='!'?1:0));
    answer(error);return;
  }
  if (powerCycle) {
    clearFirstProof();
    coldStartAddress = activeSlave;
    coldStartVerified = readActiveUid(coldStartUid);
    if (!coldStartVerified) {
      answer("!BRIDGE PLC_IDENTITY_UNVERIFIED");
      return;
    }
  }
  if(sync)ble::out.printf("# PLC_SYNC_STAGE VERIFIED RATE=%u ADDR=%02X RAM_RECOVERY=%u NVM_WRITES=0\r\n",plcBaud,unsigned(activeSlave&0xFE),unsigned(recoveryUsed));
  char response[80];
  snprintf(response, sizeof(response), "# PLC ACCESS ADDR=%02X RAM_RECOVERY=%u BAUD=%u",
           unsigned(activeSlave & 0xFE), unsigned(recoveryUsed), plcBaud);
  answer(response);
}

// Report received transitions after releasing the external driver. Read-only.
static void diagnoseRx() {
  for (const uint8_t slave : {uint8_t(0x6D), uint8_t(0x7D)}) {
    uint16_t word = 0;
    size_t edges = 0;
    bool initial = false;
    uint8_t echo = 0;
    const char *error = plc::readWord(0x1C, plcBaud, word, nullptr, slave, &edges, &initial, &echo);
    delay(2);
    ble::out.printf("# RX %u kBd ADDR=%02X GPIO%u=%u ECHO=%s EDGES=%u RESULT=%s WORD=%04X\r\n",
                  plcBaud / 1000, unsigned(slave & 0xFE), unsigned(plc::singlePin ? plc::Tx : plc::Rx), unsigned(initial),
                  echo == 3 ? "BOTH" : echo == 2 ? "HIGH" : "LOW", unsigned(edges), error ? error + 8 : "CRC_OK", unsigned(word));
  }
  ble::out.print(":\r\n");
}

// Some AODO sensors boot with SPI/I2C disabled. Only change the interface
// selector for this session, after confirming the chip over One-Wire.
static const char *activateI2cThroughPlc() {
  Wire.end();
  plc::configurePins();
  const char *error = openPlcAccess(true);
  if (error && !strcmp(error, "!BRIDGE PLC_NO_VALID_FRAME"))
    error = openPlcAccess(true, true);
  if (error) return error;
  uint16_t version, ser0, ser1, config, verified;
  if (plc::readWord(0x38, plcBaud, version, nullptr, activeSlave) ||
      plc::readWord(0x50, plcBaud, ser0, nullptr, activeSlave) ||
      plc::readWord(0x52, plcBaud, ser1, nullptr, activeSlave) ||
      (version & 0xFFF8) != 0x0020 || !(ser0 || ser1) || (ser0 == 0xFFFF && ser1 == 0xFFFF) ||
      plc::readWord(0x06, plcBaud, config, nullptr, activeSlave))
    return "!BRIDGE I2C_PLC_IDENTITY_UNVERIFIED";
  if ((config & 3) == 1 || (config & 3) == 2)
    return "!BRIDGE I2C_SENSOR_NOT_FOUND";
  const uint16_t updated = (config & 0xFFFC) | 2;
  plc::writeWord(0x06, updated, plcBaud, false, false, activeSlave);
  if (plc::readWord(0x06, plcBaud, verified, nullptr, activeSlave) || verified != updated)
    return "!BRIDGE I2C_RAM_ENABLE_FAILED";
  return nullptr;
}

static void i2cCommand(const char *command) {
  if (!i2cMode) {
    answer("!BRIDGE I2C_MODE_REQUIRED");
    return;
  }
  if (!strcmp(command, "ARM HOST")) {
    disarmNvm();
    if (!elmosI2c::coldStartMatches()) {
      answer("!BRIDGE NVM_I2C_COLD_START_REQUIRED");
      return;
    }
    nvmHostMode = true;
    armNvmSession();
    answer("# NVM HOST ARMED");
    return;
  }
  const bool direct = !strcmp(command, "COLD START");
  const bool start = direct || !strcmp(command, "START");
  if (start || !strcmp(command, "ACCESS")) {
    disarmNvm();
    bool enabledInRam = false;
    const char *error = elmosI2c::connect(start);
    if (start && !direct && error && !strcmp(error, "!BRIDGE I2C_SENSOR_NOT_FOUND")) {
      error = activateI2cThroughPlc();
      if (!error) {
        enabledInRam = true;
        error = elmosI2c::connect(false);
      }
    }
    if (error) {
      answer(error);
      return;
    }
    const bool proven = start && !enabledInRam && elmosI2c::confirmColdStart();
    char reply[54];
    snprintf(reply, sizeof(reply), "# I2C ACCESS ADDR=%02X RAM_ENABLE=%u COLD_START=%u",
           unsigned(elmosI2c::slave), unsigned(enabledInRam), unsigned(proven));
    answer(reply);
    return;
  }
  const bool read = strncmp(command, "READ ", 5) == 0 && strlen(command) == 7;
  const bool write = strncmp(command, "WRITE ", 6) == 0 && strlen(command) == 12;
  if ((!read && !write) || !elmosI2c::slave) {
    answer("!BRIDGE I2C_COMMAND_OR_ACCESS_REQUIRED");
    return;
  }
  const char *hex = command + (read ? 5 : 6);
  uint32_t data = 0;
  for (unsigned i = 0; i < (read ? 2u : 6u); ++i) {
    const int digit = hexDigit(hex[i]);
    if (digit < 0) {
      answer("!BRIDGE I2C_BAD_HEX");
      return;
    }
    data = (data << 4) | digit;
  }
  const uint8_t reg = read ? data : data >> 16;
  if (reg & 1) {
    answer("!BRIDGE I2C_UNALIGNED_REGISTER");
    return;
  }
  uint16_t word = data;
  if (read) {
    if (const char *error = elmosI2c::readWord(elmosI2c::slave, reg, word)) {
      answer(error);
      return;
    }
    char reply[8];
    snprintf(reply, sizeof(reply), "%02X %02X", unsigned(word & 0xFF), unsigned(word >> 8));
    answer(reply);
  } else {
    const bool ramCookie = reg == 0x22 &&
        (word == 0xF75A || word == 0x0CC7 || word == 0xD21E || word == 0x62A2);
    const bool program = reg == 0x4E && (word & 0xFF81) == 0xA300;
    const uint8_t index = (word & 0x7F) >> 1;
    if ((!ramCookie && !allowedWrite(reg, word)) ||
        (program && !elmosI2c::userNvmWord(index))) {
      answer("!BRIDGE I2C_WRITE_DENIED");
      return;
    }
    const char *error = elmosI2c::writeWord(reg, word);
    if (!error && nvmHostMode && reg == 0x4A) nvmDataPending = true;
    if (program) nvmDataPending = false;
    answer(error ? error : "# I2C WRITE");
  }
}

#include "plc_lab.h"

static bool nvmReadTransportCurrent(uint16_t peer){
  return peer==ble::NONE?(!ble::route&&!ble::owner):(ble::route&&ble::owner&&ble::routePeer==peer&&ble::peer.load()==peer);
}
// Read-only USB/BLE NVM transfer. Keep the host's two idle polls and timing;
// never arm NVM, write CM_WDATA, program NVM, or change sensor config.
static bool readBleNvmWord(unsigned index,uint16_t &word,uint16_t peer){
  if(index>=64||!nvmReadTransportCurrent(peer))return false;
  plc::writeWord(0x4E,uint16_t(0x4C00|index*2),plcBaud,false,false,activeSlave);
  delay(12);
  const uint32_t started=millis();
  unsigned stable=0;
  do{
    if(!nvmReadTransportCurrent(peer))return false;
    uint16_t flags=0;
    if(plc::readWord(0x46,plcBaud,flags,nullptr,activeSlave))return false;
    if((flags&7)==0){if(++stable>=2)return !plc::readWord(0x48,plcBaud,word,nullptr,activeSlave);}
    else stable=0;
    delay(15);
  }while(millis()-started<1500);
  return false;
}
static void readBleNvmBlock(const char* args){
  unsigned start=0,count=0;char extra[2]{};
  if(!nvmReadTransportCurrent(ble::route?ble::routePeer:ble::NONE)||i2cMode||nvmArmed||sscanf(args,"%u %u %1s",&start,&count,extra)!=2||
      start>=64||count<1||count>8||count>64-start){answer("!BRIDGE NVM_READ_BLOCK_DENIED");return;}
  const uint16_t peer=ble::route?ble::routePeer:ble::NONE;
  uint16_t before[3]{},after[3]{},words[8]{};
  if(!readActiveUid(before)){answer("!BRIDGE NVM_READ_BLOCK_UID");return;}
  for(unsigned i=0;i<count;i++){
    if(!readBleNvmWord(start+i,words[i],peer)){answer("!BRIDGE NVM_READ_BLOCK_FAILED");return;}
  }
  if(!nvmReadTransportCurrent(peer)||!readActiveUid(after)||memcmp(before,after,sizeof(before))!=0){
    answer("!BRIDGE NVM_READ_BLOCK_UID");return;
  }
  ble::out.printf("# NVM READ BLOCK START=%u COUNT=%u UID=%04X%04X%04X WORDS=",start,count,
    unsigned(before[0]),unsigned(before[1]),unsigned(before[2]));
  for(unsigned i=0;i<count;i++)ble::out.printf("%s%04X",i?",":"",unsigned(words[i]));
  ble::out.print("\r\n:\r\n");ble::out.flush();
}

// USB/BLE read-only register batch; use the same exclusive route guard as NVM block reads. Preserve each CRC.
// Read-only native PLC laboratory command. No NVM/AFE changes.
static void nativePlcTest(const char* args){
  unsigned address=0,count=0;char extra[2]{};
  if(ble::route||!nvmReadTransportCurrent(ble::NONE)||i2cMode||nvmArmed||
    sscanf(args,"%x %u %1s",&address,&count,extra)!=2||
    (address!=0x04&&address!=0x14)||count<2||count>4){answer("!BRIDGE PLCN_DENIED");return;}
  uint16_t words[4]{};uint8_t checksum=0;
  if(const char* error=plc::readNative(uint8_t(address),plcBaud,words,count,checksum,activeSlave)){answer(error);return;}
  char response[96];int pos=snprintf(response,sizeof(response),"# PLCN START=%02X COUNT=%u DATA=",address,count);
  for(unsigned i=0;i<count;i++)pos+=snprintf(response+pos,sizeof(response)-pos,"%s%04X",i?",":"",unsigned(words[i]));
  pos+=snprintf(response+pos,sizeof(response)-pos," CRC=%02X\r\n:\r\n",unsigned(checksum));
  if(pos<=0||size_t(pos)>=sizeof(response)){answer("!BRIDGE PLCN_FORMAT");return;}
  delay(2);ble::out.beginBoundedUsb();
  ble::out.write(reinterpret_cast<const uint8_t*>(response),size_t(pos));ble::out.drainRecoveryUsb();ble::out.endBoundedUsb();
}
static void readBleRamBatch(const char* args){
  const size_t n=strlen(args);
  if(!nvmReadTransportCurrent(ble::route?ble::routePeer:ble::NONE)||i2cMode||nvmArmed||n<5||n>27||args[2]!=' '||((n-3)&1)){
    answer("!BRIDGE RAMR_DENIED");return;
  }
  const int sh=hexDigit(args[0]),sl=hexDigit(args[1]);
  if(sh<0||sl<0||uint8_t((sh<<4)|sl)!=activeSlave){answer("!BRIDGE RAMR_SLAVE");return;}
  const size_t count=(n-3)/2;
  uint8_t regs[12]{},crc[12]{};uint16_t words[12]{};
  for(size_t i=0;i<count;i++){
    const int hi=hexDigit(args[3+2*i]),lo=hexDigit(args[4+2*i]);
    if(hi<0||lo<0||(lo&1)){answer("!BRIDGE RAMR_ADDRESS");return;}
    regs[i]=uint8_t((hi<<4)|lo);
  }
  const uint16_t peer=ble::route?ble::routePeer:ble::NONE;
  for(size_t i=0;i<count;i++){
    if(!nvmReadTransportCurrent(peer)||nvmArmed)return;
    if(const char* error=plc::readWord(regs[i],plcBaud,words[i],&crc[i],activeSlave)){answer(error);return;}
  }
  if(!nvmReadTransportCurrent(peer)||nvmArmed)return;
  ble::out.print("# RAMR ");
  for(size_t i=0;i<count;i++)ble::out.printf("%s%02X%04X%02X",i?",":"",unsigned(regs[i]),unsigned(words[i]),unsigned(crc[i]));
  ble::out.print("\r\n:\r\n");ble::out.flush();
}

// Fixed-size USB/BLE pressure series. No RAM or NVM writes.
static void readBleAfeSeries(const char* args){
  const uint16_t peer=ble::route?ble::routePeer:ble::NONE;
  if(!nvmReadTransportCurrent(peer)||i2cMode||nvmArmed||strlen(args)!=2){
    answer("!BRIDGE AFES_DENIED");return;
  }
  const int hi=hexDigit(args[0]),lo=hexDigit(args[1]);
  if(hi<0||lo<0||uint8_t((hi<<4)|lo)!=activeSlave){answer("!BRIDGE AFES_SLAVE");return;}
  uint16_t before[3]{},after[3]{},period=0,words[21]{};
  uint8_t crc[21]{};
  const uint8_t regs[3]={4,0x36,0x2A};
  if(!readActiveUid(before)||plc::readWord(0x0E,plcBaud,period,nullptr,activeSlave)||period!=1){answer("!BRIDGE AFES_PROFILE");return;}
  for(unsigned i=0;i<7;i++){
    const uint32_t started=millis();
    while(millis()-started<(i==0?350u:120u)){
      if(!nvmReadTransportCurrent(peer))return;
      delay(5);
    }
    for(unsigned j=0;j<3;j++){
      if(!nvmReadTransportCurrent(peer)||nvmArmed)return;
      if(const char* error=plc::readWord(regs[j],plcBaud,words[3*i+j],&crc[3*i+j],activeSlave)){answer(error);return;}
      if((j==0&&(words[3*i]&3)!=2)||(j==1&&!(words[3*i+1]&2))){answer("!BRIDGE AFES_NOT_FRESH");return;}
    }
  }
  if(!nvmReadTransportCurrent(peer)||!readActiveUid(after)||memcmp(before,after,sizeof(before))!=0){answer("!BRIDGE AFES_UID");return;}
  if(plc::readWord(0x0E,plcBaud,period,nullptr,activeSlave)||period!=1){answer("!BRIDGE AFES_PROFILE");return;}
  ble::out.printf("# AFES UID=%04X%04X%04X FRAMES=",unsigned(before[0]),unsigned(before[1]),unsigned(before[2]));
  for(unsigned i=0;i<21;i++)ble::out.printf("%s%02X%04X%02X",i?",":"",unsigned(regs[i%3]),unsigned(words[i]),unsigned(crc[i]));
  ble::out.print("\r\n:\r\n");ble::out.flush();
}

static void onCommand(const char *command) {
  ++requests;
  // A host-live token is valid only across read-only diagnostic queries.
  if(strncmp(command,"PLC LAB HOSTLIVE ",17)&&strcmp(command,"BRIDGE_STATS")&&strcmp(command,"NVM DISARM"))labHostReady=false;
  // Only an explicit recovery command enters the experimental mode.
  // VERSION is a passive compatibility handshake for the R5 webpage.
  if (!strcmp(command, "VERSION")) { recovery::version(); return; }
  if (!strcmp(command, "RECOVERY EXIT") || (recoveryMode && !strcmp(command, "BRIDGE_INFO"))) {
    const bool explicitExit = !strcmp(command, "RECOVERY EXIT");
    if (!recovery::canExit()) {
      if(explicitExit)ble::out.println("RECOVERY_EXIT_BLOCKED uncertain state; preserve power and export diagnosis");
      else answer("!BRIDGE RECOVERY_UNCERTAIN");
      return;
    }
    if (recoveryMode) {
      recovery::leave();
      recoveryMode = false;
      plc::singlePin = bridgeIoBeforeRecovery;
      activeSlave = plc::ReadAddress; plcBaud = 100000;
      clearFirstProof(); coldStartVerified = false; recoveryUsed = false;
      coldStartAddress = 0;
      elmosI2c::slave = 0; elmosI2c::coldStartSlave = 0;
      disarmNvm();
    }
    if (explicitExit) { ble::out.println("RECOVERY_EXIT_OK STANDARD_MODE"); return; }
    // BRIDGE_INFO from a new standard session falls through to normal reply.
  }
  if (!recoveryMode && (!strcmp(command,"RECOVERY START") || !strcmp(command,"RECOVERY START SPLIT") || !strcmp(command,"RECOVERY SMART"))) {
    if(!recovery::canExit()){ble::out.println("RECOVERY_BLOCKED uncertain state");return;}
    disarmNvm(); clearFirstProof(); coldStartVerified = false; recoveryUsed = false;
    if (i2cMode) Wire.end();
    i2cMode = false; elmosI2c::slave = 0; elmosI2c::coldStartSlave = 0;
    bridgeIoBeforeRecovery = plc::singlePin;
    recoveryMode = true;
    recovery::enter(!strcmp(command,"RECOVERY START SPLIT"),!strcmp(command,"RECOVERY SMART"));
    return;
  }
  if (recoveryMode) {
    if (!recovery::command(command)) answer("!BRIDGE RECOVERY_MODE_ACTIVE");
    return;
  }
  if (!strncmp(command,"REPAIR ",7) || !strcmp(command,"ANALYZER START") || !strcmp(command,"SNAPSHOT")) {
    answer("!BRIDGE RECOVERY_MODE_REQUIRED"); return;
  }

  if (!strncmp(command,"PLC LAB RUN ",12)) {clearFirstProof();coldStartVerified=false;disarmNvm();}
  if (labCommand(command)) return;
  if (strcmp(command, "IF_CFG 2 1 0") == 0 || strcmp(command, "IF_CFG 7 0 0") == 0) {
    if (i2cMode) {
      Wire.end();
      plc::configurePins();
    }
    const bool nextI2cMode = strcmp(command, "IF_CFG 2 1 0") == 0;
    if (i2cMode || nextI2cMode) { disarmNvm(); clearFirstProof(); coldStartVerified = false; }
    i2cMode = nextI2cMode;
    elmosI2c::slave = 0;
    elmosI2c::coldStartSlave = 0;
    answer(i2cMode ? "# I2C" : "# PLC");
  } else if (strncmp(command, "I2C ", 4) == 0) {
    i2cCommand(command + 4);
  } else if (i2cMode && ((strncmp(command, "PLC", 3) == 0 &&
                        strncmp(command, "PLC IO ", 7) != 0 &&
                        strncmp(command, "PLC_BAUD ", 9) != 0) ||
                        strcmp(command, "NVM ARM CALIBRATION") == 0 ||
                        strcmp(command, "NVM ARM OUTPUT") == 0 ||
                        strcmp(command, "NVM ARM HOST") == 0)) {
    answer("!BRIDGE I2C_MODE_ACTIVE");
  } else if (strncmp(command, "AFES ", 5) == 0) {
    readBleAfeSeries(command+5);
  } else if (strncmp(command, "PLCN ", 5) == 0) {
    nativePlcTest(command+5);
  } else if (strncmp(command, "RAMR ", 5) == 0) {
    readBleRamBatch(command+5);
  } else if (strncmp(command, "NVM READ BLOCK ", 15) == 0) {
    readBleNvmBlock(command+15);
  } else if (strcmp(command, "NVM ARM CALIBRATION") == 0) {
    disarmNvm();
    if (coldStartMatches() && !probe(activeSlave)) armNvmSession();
    answer(nvmArmed ? "# NVM CALIBRATION ARMED" : "!BRIDGE NVM_COLD_START_REQUIRED");
  } else if (strcmp(command, "NVM ARM OUTPUT") == 0) {
    disarmNvm();
    // The chip must have been reached after a real power-cycle, not merely
    // through an arbitrary RAM unlock. Also require original NVM identity.
    if (!coldStartMatches() || probe(activeSlave)) {
      answer("!BRIDGE NVM_COLD_START_REQUIRED");
    } else {
      uint16_t cfg = 0;
      const bool readable = readOriginalOutputCfgEn(cfg);
      const unsigned aodoMode = (cfg >> 9) & 7;
      if (!readable || aodoMode < 1 || aodoMode > 3) {
        answer("!BRIDGE OUTPUT_NVM_CFG_UNVERIFIED");
      } else {
        originalOutputCfgEn = cfg;
        nvmOutputMode = true;
        armNvmSession();
        answer("# NVM OUTPUT ARMED");
      }
    }
  } else if (strcmp(command, "NVM VERIFY FIRST") == 0) {
    disarmNvm();firstVerified=false;
    if(i2cMode||!verifyFirstStart(false)){
      clearFirstProof();answer("!BRIDGE FIRST_CALIBRATION_PROOF_FAILED");
    } else {
      char reply[96];
      snprintf(reply,sizeof(reply),"# FIRST CALIBRATION VERIFIED UID=%04X%04X%04X CRC8=OK CRC16=OK NVM_WRITES=0",
        unsigned(firstUid[0]),unsigned(firstUid[1]),unsigned(firstUid[2]));
      answer(reply);
    }
  } else if (strcmp(command, "NVM ARM FIRST") == 0) {
    disarmNvm();
    if(i2cMode||!verifyFirstStart(true)){
      clearFirstProof();answer("!BRIDGE FIRST_CALIBRATION_PROOF_FAILED");
    } else {
      nvmHostMode=true;firstWriteMode=true;armNvmSession();
      answer("# NVM FIRST ARMED");
    }
  } else if (strcmp(command, "NVM ARM HOST") == 0) {
    disarmNvm();
    if (!coldStartMatches() || probe(activeSlave)) {
      answer("!BRIDGE NVM_COLD_START_REQUIRED");
    } else {
      nvmHostMode = true;
      armNvmSession();
      answer("# NVM HOST ARMED");
    }
  } else if (strcmp(command, "NVM DISARM") == 0) {
    disarmNvm();
    answer("# NVM DISARMED");
  } else if (strcmp(command, "BRIDGE_INFO") == 0) {
    disarmNvm();
    answer("# E70311-BRIDGE V1 CAPS=PLC_UID,PLC_READ,PLC_WRITE,NVM,POWER_GPIO_10,PSSC_RAM,AFE_FILTER,BRIDGE_CAL_NVM,BRIDGE_AODO_OUTPUT_NVM_TEST,BRIDGE_GENERIC_RAM_V1,BRIDGE_USER_NVM_V1,PLC_RX_DIAG,PLC_GPIO4_IO,I2C_CRC,BRIDGE_I2C_NVM_V1,RECOVERY_R5_EXPLICIT,PLC_ADAPTIVE_START_V1,PLC_LAB_V2,PLC_LAB_V3,PLC_START_SYNC_V1,PLC_LAB_PROMOTE_V1,FIRST_CALIBRATION_V1,BLE_TRANSPORT_V1,NVM_READ_BLOCK_V1,NVM_READ_BLOCK_USB_V1,RAM_READ_BATCH_V1,RAM_READ_BATCH_USB_V1,AFE_SAMPLE_SERIES_V1,AFE_SAMPLE_SERIES_USB_V1,R5_PACED_USB_V1,R5_USB_DRAIN_V1,R5_RECORDS_CRC_V1,PLC_NATIVE_READ_LAB_V1,PLC_ELECTRIC_DIAG_V1,PLC_LAB_META_CRC_V1,PLC_LAB_STABILITY_V1,PLC_LAB_RC2,PLC_LAB_LIVE_V1,PLC_LAB_READ_GAP_V1,PLC_LAB_RC3,PLC_LAB_HOSTCHECK_V1,PLC_LAB_RC4,PLC_LAB_HOSTLIVE_V1,SMART_RECOVERY_V1,PLC_START_CANCEL_V1");
  } else if (strcmp(command, ".VERSION") == 0) {
    answer("# ESP32-C3 SuperMini ELMOS PLC/I2C bridge v0.42.11 SMART RECOVERY RC2");
  } else if (strcmp(command, "BRIDGE_PING") == 0) {
    answer("# PONG ESP32-C3 SUPERMini PLC_UID");
  } else if (strcmp(command, "BRIDGE_STATS") == 0) {
    ble::out.printf("# BRIDGE_STATS requests=%lu freeheap=%lu minheap=%lu uptime_ms=%lu reset_reason=%u usb_short=%lu usb_bytes=%lu\r\n:\r\n",
                  static_cast<unsigned long>(requests),
                  static_cast<unsigned long>(ESP.getFreeHeap()),static_cast<unsigned long>(ESP.getMinFreeHeap()),static_cast<unsigned long>(millis()),unsigned(esp_reset_reason()),ble::out.boundedFailures,ble::out.boundedBytes);
    ble::out.flush();
  } else if (strcmp(command, "PLC IO GPIO4") == 0 || strcmp(command, "PLC IO SPLIT") == 0) {
    disarmNvm();
    clearFirstProof();coldStartVerified = false;
    plc::singlePin = strcmp(command, "PLC IO GPIO4") == 0;
    activeSlave = plc::ReadAddress;
    answer(plc::singlePin ? "# PLC IO GPIO4" : "# PLC IO SPLIT");
  } else if (!strcmp(command,"PLC ELECTRIC READ") || !strcmp(command,"PLC ELECTRIC COLD")) {
    if(i2cMode||nvmArmed||!plc::singlePin){answer("!BRIDGE ELECTRIC_DIAG_NOT_AVAILABLE");return;}
    clearFirstProof();coldStartVerified=false;
    recovery::electricalScan(!strcmp(command,"PLC ELECTRIC COLD"));
    answer("# ELECTRIC COMPLETE");
  } else if (strcmp(command, "PLC RX DIAG") == 0) {
    diagnoseRx();
  } else if (strcmp(command, "PLC_UID 25000") == 0) {
    printUid(25000);
  } else if (strcmp(command, "PLC_UID 100000") == 0) {
    printUid(100000);
  } else if (strcmp(command, "PLC_BAUD 25000") == 0 || strcmp(command, "PLC_BAUD 100000") == 0) {
    disarmNvm();
    clearFirstProof();coldStartVerified = false;
    plcBaud = strcmp(command, "PLC_BAUD 25000") == 0 ? 25000 : 100000;
    answer("# PLC BAUD");
  } else if (strcmp(command, "PLC ACCESS") == 0 || strcmp(command, "PLC START") == 0) {
    establishAccess(strcmp(command, "PLC START") == 0);
  } else if (strcmp(command, "PLC RECOVER") == 0 || strcmp(command, "PLC RECOVER START") == 0) {
    establishAccess(strcmp(command, "PLC RECOVER START") == 0, true);
  } else if (strncmp(command, "PLC ", 4) == 0) {
    plcFrame(command + 4);
  } else if (strncmp(command, "IF_CFG", 6) == 0 ||
             strncmp(command, "PLC", 3) == 0 ||
             strncmp(command, "#PLC", 4) == 0) {
    answer("!BRIDGE PLC_COMMAND_NOT_SUPPORTED");
  } else {
    answer("!BRIDGE UNSUPPORTED_COMMAND");
  }
}

void setup() {
  plc::configurePins();
#if ARDUINO_USB_CDC_ON_BOOT
  Serial.setTxBufferSize(2048);
#endif
  Serial.begin(115200);
  // USB is still available even if BLE initialization fails.
  ble::setup();
}

static void clearTransportProof(){
  disarmNvm();clearFirstProof();coldStartVerified=false;recoveryUsed=false;elmosI2c::coldStartSlave=0;
}
static void handleTransportCommand(const char* cmd,bool viaBle,uint16_t h=ble::NONE){
  if(viaBle){
    if(ble::peer.load()!=h)return;
    ble::out.beginReply(h);
    if(!strcmp(cmd,"BLE CLAIM")){
      if(recoveryMode||nvmArmed||millis()-ble::lastUsb<1200)answer("!BRIDGE USB_BUSY");
      else{clearTransportProof();ble::owner=true;answer("# BLE CLAIMED");}
    }else if(!ble::owner)answer("!BRIDGE BLE_CLAIM_REQUIRED");
    else if(!strcmp(cmd,"BLE STATUS")){char reply[200];snprintf(reply,sizeof(reply),"# BLE STATUS ENABLED=%u ADVERTISING=%u NAME=%s ID=%s ALIAS=%s PIN=%s INIT=%s",unsigned(ble::enabled),unsigned(ble::server&&NimBLEDevice::getAdvertising()->isAdvertising()),ble::deviceName,ble::hardwareId,ble::alias,ble::requirePin?"ON":"OFF",ble::initStatus);answer(reply);}
    else if(!strncmp(cmd,"BLE CONFIG ",11)){if(recoveryMode||nvmArmed){answer("!BRIDGE BLE_CONFIG_BUSY");ble::out.finish();return;}char a[17]{},p[7]{},extra[2]{};if(sscanf(cmd+11,"%16s %6s %1s",a,p,extra)!=2||!ble::saveConfig(a,p)){answer("!BRIDGE BLE_CONFIG_INVALID_OR_SAVE_FAILED");ble::out.finish();return;}answer("# BLE CONFIG SAVED REBOOT_REQUIRED");ble::out.finish();return;}
    else if(!strncmp(cmd,"RECOVERY",8)||!strncmp(cmd,"REPAIR",6)||!strcmp(cmd,"VERSION")||!strncmp(cmd,"PLC LAB",7)||!strncmp(cmd,"PLC ELECTRIC",12)||!strncmp(cmd,"ANALYZER",8)||!strcmp(cmd,"SNAPSHOT"))
      answer("!BRIDGE DIAGNOSTIC_REQUIRES_USB");
    else onCommand(cmd);
    ble::out.finish();
  }else{
    if(!strcmp(cmd,"BLE STATUS")){char reply[200];snprintf(reply,sizeof(reply),"# BLE STATUS ENABLED=%u ADVERTISING=%u NAME=%s ID=%s ALIAS=%s PIN=%s INIT=%s",unsigned(ble::enabled),unsigned(ble::server&&NimBLEDevice::getAdvertising()->isAdvertising()),ble::deviceName,ble::hardwareId,ble::alias,ble::requirePin?"ON":"OFF",ble::initStatus);answer(reply);return;}
    if(!strncmp(cmd,"BLE CONFIG ",11)){if(ble::owner||recoveryMode||nvmArmed){answer("!BRIDGE BLE_CONFIG_BUSY");return;}char a[17]{},p[7]{},extra[2]{};if(sscanf(cmd+11,"%16s %6s %1s",a,p,extra)!=2||!ble::saveConfig(a,p)){answer("!BRIDGE BLE_CONFIG_INVALID_OR_SAVE_FAILED");return;}answer("# BLE CONFIG SAVED REBOOT_REQUIRED");return;}
    if(!strcmp(cmd,"BLE PIN")){if(!ble::requirePin){answer("# BLE PIN OFF");return;}char reply[48];snprintf(reply,sizeof(reply),"# BLE PIN %06lu",(unsigned long)ble::pin);answer(reply);return;}
    if(ble::owner){answer("!BRIDGE BLE_BUSY");return;}
    ble::lastUsb=millis();
    if(!strcmp(cmd,"BLE OFF")||!strcmp(cmd,"BLE ON")){answer(ble::configure(!strcmp(cmd,"BLE ON"))?"# BLE SETTING SAVED REBOOT_REQUIRED":"!BRIDGE BLE_SETTING_FAILED");return;}
    onCommand(cmd);
  }
}
void loop(){
  if(ble::lost.exchange(false)){
    if(ble::owner)clearTransportProof();
    ble::owner=false;ble::length=0;ble::discard=false;
    if(ble::queue)xQueueReset(ble::queue);
    if(ble::server)NimBLEDevice::getAdvertising()->start();
  }
  static bool usbDiscard=false;
  while(Serial.available()>0){
    int v=Serial.read();if(v<0)break;char c=char(v);
    if(c=='!'&&!lineLength&&!usbDiscard)continue;
    if(c=='\r'||c=='\n'){
      if(!usbDiscard&&lineLength){lineBuffer[lineLength]=0;handleTransportCommand(lineBuffer,false);}
      lineLength=0;usbDiscard=false;
    }else if(!usbDiscard){
      if((unsigned char)c>=32&&lineLength<sizeof(lineBuffer)-1)lineBuffer[lineLength++]=c;
      else{usbDiscard=true;lineLength=0;answer("!BRIDGE INVALID_OR_TOO_LONG");}
    }
  }
  ble::Packet p{};
  if(ble::queue&&xQueueReceive(ble::queue,&p,0)==pdTRUE&&ble::peer.load()==p.peer){
    for(unsigned i=0;i<p.size&&ble::peer.load()==p.peer;i++){
      char c=char(p.bytes[i]);
      if(c=='\r'||c=='\n'){
        if(!ble::discard&&ble::length){ble::line[ble::length]=0;handleTransportCommand(ble::line,true,p.peer);}
        ble::length=0;ble::discard=false;
      }else if(!ble::discard){
        if((unsigned char)c>=32&&ble::length<sizeof(ble::line)-1)ble::line[ble::length++]=c;
        else{ble::discard=true;ble::length=0;ble::out.beginReply(p.peer);answer("!BRIDGE INVALID_OR_TOO_LONG");ble::out.finish();}
      }
    }
  }
  delay(1);
}
