#pragma once

#include <Arduino.h>
#include <driver/gpio.h>
#include <esp_cpu.h>
#include <esp_timer.h>
#include <esp_private/esp_clk.h>
#include <soc/gpio_struct.h>

namespace plc {

// TX and active-high OE feed an external tri-state driver.
// RX receives a 3.3 V logic signal from the AODO receiver.
constexpr gpio_num_t Tx = GPIO_NUM_4;
constexpr gpio_num_t Enable = GPIO_NUM_5;
constexpr gpio_num_t Rx = GPIO_NUM_6;
constexpr gpio_num_t Power = GPIO_NUM_10;
constexpr uint32_t TxMask = 1u << Tx;
constexpr uint32_t EnableMask = 1u << Enable;
constexpr uint32_t RxMask = 1u << Rx;
inline bool singlePin = false;
// Diagnostic timing overrides. Values are requested delays, not measured VDD.
inline int gapOverrideUs = -1;
inline unsigned startupDelayUs = 500;
inline unsigned powerOffMs = 100;
inline uint32_t lastPowerCommandUs = 0;
inline size_t lastCount = 0;
inline uint32_t lastEdgeCycles[80]{};
inline bool lastEdgeHigh[80]{};
constexpr uint8_t Preamble = 0x02;
constexpr uint8_t ReadAddress = 0x6D;
constexpr size_t ReplyBits = 32;

constexpr uint8_t crc(uint8_t state, uint8_t byte, unsigned bits, unsigned width, uint8_t polynomial) {
  for (unsigned i = 0; i < bits; ++i) {
    const bool feedback = ((state >> (width - 1)) ^ (byte >> (7 - i))) & 1;
    state = (state << 1) ^ (feedback ? polynomial : 0);
  }
  return state & ((1u << width) - 1);
}

constexpr uint8_t readHeader(uint8_t address, uint8_t slave = ReadAddress) {
  return crc(crc(crc(0x0F, slave, 8, 4, 0x03), address, 8, 4, 0x03), 0, 4, 4, 0x03);
}

constexpr uint8_t replyCrc(uint8_t address, uint8_t header, const uint8_t (&reply)[4]) {
  uint8_t state = crc(0xF3, address, 8, 8, 0x07);
  state = crc(state, header, 8, 8, 0x07);
  for (unsigned i = 0; i < 3; ++i) state = crc(state, reply[i], 8, 8, 0x07);
  return state;
}

// Validate the request and reply against the datasheet random-read example.
constexpr uint8_t ExampleReply[] = {0x02, 0x12, 0x34, 0x65};
static_assert(readHeader(0x6A) == 0x0A);
static_assert(replyCrc(0x6A, readHeader(0x6A), ExampleReply) == ExampleReply[3]);

// Optional independent input-only software tap. No interrupts or USB within TX/RX.
constexpr gpio_num_t TapPin = GPIO_NUM_3;
struct LabEdge { uint32_t cycles; uint8_t level; };
struct LabFrame { uint32_t begin, tx, release, end; uint32_t wallBegin,wallTx,wallRelease,wallEnd; uint8_t bytes[7], length; uint16_t rxCount; uint8_t initial; };
inline LabEdge labEdges[8192];
inline LabFrame labFrames[128];
inline size_t labEdgeCount=0, labFrameCount=0;
inline bool labActive=false, labCapture=false, labOverflow=false, labFrameOverflow=false;
inline uint32_t labEpoch=0, labId=0;
inline int64_t labWallEpoch=0;
inline uint32_t labWall(){return uint32_t(esp_timer_get_time()-labWallEpoch);}
inline uint32_t labPowerWall=0;
inline unsigned labPowerCount=0;
inline uint8_t labInitial=0, labLast=0;
inline uint32_t labTime(){return esp_cpu_get_cycle_count()-labEpoch;}
inline void labSample(){
  if(!labActive||!labCapture)return;
  uint8_t v=(GPIO.in.val&(1u<<TapPin))!=0;
  if(v==labLast)return;
  labLast=v;
  if(labEdgeCount<sizeof(labEdges)/sizeof(labEdges[0]))labEdges[labEdgeCount++]={labTime(),v};
  else labOverflow=true;
}

// Separate, bounded software logic trace; inactive for ordinary traffic.
// GPIO10 marks are COMMANDS only, not VDD. GPIO4 is sampled at its input pad.
// Cycle clock timestamps; IRQ/preemption gaps are reported, not interpolated.
struct ScopeEdge { uint32_t cycles; uint8_t level; };
struct ScopeMark { uint32_t cycles; const char *stage; unsigned value; };
inline ScopeEdge scopeEdges[2048];
inline ScopeMark scopeMarks[48];
inline unsigned scopeEdgeCount=0,scopeMarkCount=0,scopeChecks=0,scopeMismatch=0;
inline bool scopeActive=false,scopeOverflow=false,scopeAbort=false;
inline uint8_t scopeInitial=0,scopeLast=0;
inline uint32_t scopeEpoch=0,scopeLastSample=0,scopeMaxGap=0,scopeHz=0,scopeEnd=0;
inline uint32_t scopeTime(){return esp_cpu_get_cycle_count()-scopeEpoch;}
inline void scopeSample(){
  if(!scopeActive)return;
  uint32_t t=scopeTime(),gap=t-scopeLastSample;scopeLastSample=t;
  if(gap>scopeMaxGap)scopeMaxGap=gap;
  uint8_t v=(GPIO.in.val&TxMask)!=0;
  if(v==scopeLast)return;
  scopeLast=v;
  if(scopeEdgeCount<2048)scopeEdges[scopeEdgeCount++]={t,v};
  else scopeOverflow=true;
}
inline void scopeMark(const char *stage,unsigned value=0){
  if(!scopeActive)return;
  scopeSample();
  if(scopeMarkCount<48)scopeMarks[scopeMarkCount++]={scopeTime(),stage,value};
  else scopeOverflow=true;
}
inline void scopeBegin(){
  scopeEdgeCount=scopeMarkCount=scopeChecks=scopeMismatch=0;scopeOverflow=scopeAbort=false;
  scopeInitial=scopeLast=(GPIO.in.val&TxMask)!=0;scopeHz=esp_clk_cpu_freq();
  scopeEpoch=esp_cpu_get_cycle_count();scopeLastSample=scopeMaxGap=scopeEnd=0;
  scopeActive=true;scopeMark("BEGIN",scopeInitial);
}
inline void scopeFinish(){scopeSample();scopeEnd=scopeTime();scopeActive=false;}
inline bool scopeCheck(bool expected){
  if(!scopeActive)return true;
  scopeSample();++scopeChecks;
  bool got=(GPIO.in.val&TxMask)!=0;
  if(got==expected)return true;
  ++scopeMismatch;scopeAbort=true;
  scopeMark("TX_MISMATCH",(unsigned(expected)<<1)|unsigned(got));return false;
}
inline void scopeWaitUs(unsigned us){
  uint32_t end=esp_cpu_get_cycle_count()+uint32_t(uint64_t(scopeHz)*us/1000000);
  while(static_cast<int32_t>(esp_cpu_get_cycle_count()-end)<0)scopeSample();
}

inline void waitUntil(uint32_t deadline) {
  if(scopeActive||(labActive&&labCapture)){
    while(static_cast<int32_t>(esp_cpu_get_cycle_count()-deadline)<0){labSample();scopeSample();}
  }else while(static_cast<int32_t>(esp_cpu_get_cycle_count()-deadline)<0){}
}
inline void labDelayUs(unsigned us){
  if(scopeActive||(labActive&&labCapture))waitUntil(esp_cpu_get_cycle_count()+uint32_t(uint64_t(esp_clk_cpu_freq())*us/1000000));
  else delayMicroseconds(us);
}

inline void txLevel(bool high) {
  if (high) GPIO.out_w1ts.val = TxMask;
  else GPIO.out_w1tc.val = TxMask;
}

struct Edge {
  uint32_t time;
  bool high;
};

inline bool decode(const Edge *edges, size_t count, uint32_t bitTime, uint8_t address,
                   uint8_t header, uint8_t (&reply)[4], bool &badCrc) {
  // The first six zero bits provide six rising midpoint edges.
  const uint32_t tolerance = bitTime / 4;
  for (size_t start = 0; start < count; ++start) {
    if (!edges[start].high) continue;
    // The first six rising midpoints are spaced one sensor bit apart.
    // Recover the sensor's actual clock from this run, rather than assuming
    // the master and sensor use exactly the same oscillator frequency.
    uint32_t last = edges[start].time;
    size_t sync = start + 1;
    unsigned intervals = 0;
    for (; sync < count && intervals < 5; ++sync) {
      if (!edges[sync].high) continue;
      const uint32_t spacing = edges[sync].time - last;
      if (spacing < bitTime - tolerance || spacing > bitTime + tolerance) break;
      last = edges[sync].time;
      ++intervals;
    }
    if (intervals != 5) continue;
    const uint32_t recoveredBitTime = (last - edges[start].time + 2) / 5;
    memset(reply, 0, sizeof(reply));
    size_t index = start;
    uint32_t expected = edges[start].time;
    unsigned bit = 0;
    for (; bit < ReplyBits; ++bit) {
      while (index < count && static_cast<int32_t>(edges[index].time - expected) <
                                     -static_cast<int32_t>(tolerance)) ++index;
      if (index == count || static_cast<int32_t>(edges[index].time - expected) >
                                static_cast<int32_t>(tolerance)) break;
      reply[bit / 8] = (reply[bit / 8] << 1) | !edges[index].high;
      expected = edges[index++].time + recoveredBitTime;
      if (bit == 7 && reply[0] != Preamble) break;
    }
    if (bit == ReplyBits) {
      if (replyCrc(address, header, reply) == reply[3]) return true;
      badCrc = true;
    }
  }
  return false;
}

inline void configurePins() {
  gpio_set_level(Enable, 0);
  gpio_set_level(Tx, 0);
  // Select GPIO in the IO mux explicitly; GPIO4–GPIO7 also carry JTAG.
  gpio_config_t pins{};
  pins.pin_bit_mask = uint64_t(TxMask | RxMask);
  pins.mode = GPIO_MODE_INPUT;
  gpio_config(&pins);
  pins.pin_bit_mask = uint64_t(EnableMask);
  pins.mode = GPIO_MODE_OUTPUT;
  gpio_config(&pins);
}

inline size_t transfer(const uint8_t *request, size_t length, unsigned baud,
                       Edge *edges, size_t capacity, bool startup = false, bool shortGap = false,
                       bool *rxStart = nullptr, uint8_t *txEcho = nullptr) {
  static portMUX_TYPE timingLock = portMUX_INITIALIZER_UNLOCKED;
  const uint32_t half = esp_clk_cpu_freq() / baud;
  const uint32_t bitTime = 2 * half;
  size_t count = 0;
  const uint32_t rxMask = singlePin ? TxMask : RxMask;
  if(scopeActive&&scopeAbort)return 0;

  LabFrame *lf=nullptr;
  if(labActive){
    if(labFrameCount<sizeof(labFrames)/sizeof(labFrames[0])&&length<=7){
      lf=&labFrames[labFrameCount++];*lf={};lf->begin=labTime();lf->wallBegin=labWall();lf->length=length;
      memcpy(lf->bytes,request,length);
    }else labFrameOverflow=true;
    labSample();
  }
  // Establish a stable low IFG, including the initial autobaud gap.
  scopeMark("FRAME",length>2?request[2]:0);
  txLevel(false);
  GPIO.enable_w1ts.val = TxMask;
  scopeMark("DRIVE_LOW");
  if (!singlePin) GPIO.out_w1ts.val = EnableMask;
  if (startup) {
    gpio_set_level(Power, 1);
    lastPowerCommandUs=micros();
    scopeMark("PWR_ON",1);
    if(labActive){labPowerWall=labWall();++labPowerCount;}
    labDelayUs(startupDelayUs);
  } else {
    labDelayUs(gapOverrideUs >= 0 ? unsigned(gapOverrideUs) : (shortGap ? 10 * (1000000 / baud) : 3500));
  }

  if(scopeActive&&!scopeCheck(false)){
    GPIO.out_w1tc.val = EnableMask;GPIO.enable_w1tc.val = TxMask;scopeMark("RELEASE");return 0;
  }
  portENTER_CRITICAL(&timingLock);
  scopeMark("TX_BEGIN");
  if(lf){lf->wallTx=labWall();lf->tx=labTime();}
  uint32_t next = esp_cpu_get_cycle_count();
  for (size_t i = 0; i < length && !(scopeActive&&scopeAbort); ++i) {
    const uint8_t byte = request[i];
    for (int bit = 7; bit >= 0; --bit) {
      const bool one = byte & (1u << bit);
      txLevel(one);
      next += half;
      waitUntil(next);
      if (txEcho) *txEcho |= (GPIO.in.val & rxMask) ? 2 : 1;
      if(!scopeCheck(one))break;
      txLevel(!one);
      next += half;
      waitUntil(next);
      if(!scopeCheck(!one))break;
    }
  }
  if(!(scopeActive&&scopeAbort)){
    txLevel(true);
    waitUntil(next + half);
    scopeCheck(true);
  }
  GPIO.out_w1tc.val = EnableMask;
  GPIO.enable_w1tc.val = TxMask;
  scopeMark("RELEASE");

  if(lf){lf->release=labTime();lf->wallRelease=labWall();}
  labSample();
  bool last = GPIO.in.val & rxMask;
  if(lf)lf->initial=last;
  if (rxStart) *rxStart = last;
  const uint32_t end = next + 48 * bitTime;
  while (count < capacity && !(scopeActive&&scopeAbort)) {
    const uint32_t now = esp_cpu_get_cycle_count();
    if (static_cast<int32_t>(now - end) >= 0) break;
    const bool high = GPIO.in.val & rxMask;
    labSample();scopeSample();
    if (high != last) {
      edges[count++] = {now, high};
      last = high;
    }
  }
  if(lf){lf->end=labTime();lf->wallEnd=labWall();lf->rxCount=count;}
  scopeMark("RX_END",count);
  portEXIT_CRITICAL(&timingLock);

  return count;
}

constexpr uint8_t writeCrc(uint8_t address, uint8_t header, uint8_t high, uint8_t low) {
  uint8_t state = crc(0xF3, address, 8, 8, 0x07);
  state = crc(state, header, 8, 8, 0x07);
  state = crc(state, high, 8, 8, 0x07);
  return crc(state, low, 8, 8, 0x07);
}

static_assert(writeCrc(0x6A, 0x0A, 0x67, 0x89) == 0x5F);

inline void writeWord(uint8_t address, uint16_t word, unsigned baud, bool startup = false, bool shortGap = false, uint8_t slave = ReadAddress) {
  const uint8_t header = readHeader(address, slave);
  const uint8_t high = word >> 8;
  const uint8_t low = word & 0xFF;
  const uint8_t request[] = {Preamble, static_cast<uint8_t>(slave & 0xFE), address, header, high, low,
                             writeCrc(address, header, high, low)};
  transfer(request, sizeof(request), baud, nullptr, 0, startup, shortGap);
}

// PSSC 3.2.1 trace: 02 FE 06 07 6C 04 4E. Do not expose generic broadcast writes.
constexpr uint8_t PsscRamAccess[] = {0x02, 0xFE, 0x06, 0x07, 0x6C, 0x04, 0x4E};
static_assert(writeCrc(0x06, 0x07, 0x6C, 0x04) == 0x4E);

inline void powerOffBeforeStart() {
    gpio_set_level(Power, 0);
    gpio_config_t power{};
    power.pin_bit_mask = 1ULL << Power;
    power.mode = GPIO_MODE_OUTPUT;
    gpio_config(&power);
    if(scopeActive){scopeMark("PWR_OFF",0);scopeWaitUs(powerOffMs*1000u);}
    else delay(powerOffMs);
}

inline void enableAccess(unsigned baud, bool powerCycle, bool recover, uint8_t slave = ReadAddress) {
  if (powerCycle) powerOffBeforeStart();
  writeWord(0xAC, 0x2B42, baud, powerCycle, false, slave);
  // During a cold start the first preamble has already established the bit rate.
  // The second frame still needs a gap, but must fit inside the 4 ms window.
  writeWord(0x0E, 0x5CFD, baud, false, powerCycle, slave);
  if (recover) transfer(PsscRamAccess, sizeof(PsscRamAccess), baud, nullptr, 0, false, powerCycle);
}

inline const char *readWord(uint8_t address, unsigned baud, uint16_t &word, uint8_t *checksum = nullptr, uint8_t slave = ReadAddress,
                            size_t *rxEdges = nullptr, bool *rxStart = nullptr,
                            uint8_t *txEcho = nullptr) {
  const uint8_t header = readHeader(address, slave);
  const uint8_t request[] = {Preamble, slave, address, header};
  Edge edges[80];
  const size_t count = transfer(request, sizeof(request), baud, edges, 80, false, false, rxStart, txEcho);
  lastCount=count;
  for(size_t i=0;i<count;i++){lastEdgeCycles[i]=edges[i].time-edges[0].time;lastEdgeHigh[i]=edges[i].high;}
  if (rxEdges) *rxEdges = count;
  const uint32_t bitTime = 2 * (esp_clk_cpu_freq() / baud);
  uint8_t reply[4];
  bool badCrc = false;
  if (!decode(edges, count, bitTime, address, header, reply, badCrc))
    return badCrc ? "!BRIDGE PLC_BAD_CRC" : "!BRIDGE PLC_NO_VALID_FRAME";
  if (checksum) *checksum = reply[3];
  word = (static_cast<uint16_t>(reply[1]) << 8) | reply[2];
  return nullptr;
}

} // namespace plc
