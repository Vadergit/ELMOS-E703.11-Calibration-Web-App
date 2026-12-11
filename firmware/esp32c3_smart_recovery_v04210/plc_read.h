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
inline void waitUntil(uint32_t deadline) {
  if(labActive&&labCapture){
    while(static_cast<int32_t>(esp_cpu_get_cycle_count()-deadline)<0)labSample();
  }else while(static_cast<int32_t>(esp_cpu_get_cycle_count()-deadline)<0){}
}
inline void labDelayUs(unsigned us){
  if(labActive&&labCapture)waitUntil(esp_cpu_get_cycle_count()+uint32_t(uint64_t(esp_clk_cpu_freq())*us/1000000));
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

// Diagnostic-only counters. Ordinary transfer calls do not enable sampling.
struct ElectricalTx {
  unsigned highExpected=0,lowExpected=0,highSeen=0,lowSeen=0;
  unsigned highMismatch=0,lowMismatch=0;
  uint32_t releaseCycles=0;
  void sample(bool expected,bool actual){
    if(expected){++highExpected;if(!actual)++highMismatch;}else{++lowExpected;if(actual)++lowMismatch;}
    if(actual)++highSeen;else ++lowSeen;
  }
};
inline size_t transfer(const uint8_t *request, size_t length, unsigned baud,
                       Edge *edges, size_t capacity, bool startup = false, bool shortGap = false,
                       bool *rxStart = nullptr, uint8_t *txEcho = nullptr, unsigned replyWindowBits = 48, ElectricalTx *electrical = nullptr) {
  static portMUX_TYPE timingLock = portMUX_INITIALIZER_UNLOCKED;
  const uint32_t half = esp_clk_cpu_freq() / baud;
  const uint32_t bitTime = 2 * half;
  size_t count = 0;
  const uint32_t rxMask = singlePin ? TxMask : RxMask;

  LabFrame *lf=nullptr;
  if(labActive){
    if(labFrameCount<sizeof(labFrames)/sizeof(labFrames[0])&&length<=7){
      lf=&labFrames[labFrameCount++];*lf={};lf->begin=labTime();lf->wallBegin=labWall();lf->length=length;
      memcpy(lf->bytes,request,length);
    }else labFrameOverflow=true;
    labSample();
  }
  // Establish a stable low IFG, including the initial autobaud gap.
  txLevel(false);
  GPIO.enable_w1ts.val = TxMask;
  if (!singlePin) GPIO.out_w1ts.val = EnableMask;
  if (startup) {
    gpio_set_level(Power, 1);
    lastPowerCommandUs=micros();
    if(labActive){labPowerWall=labWall();++labPowerCount;}
    labDelayUs(startupDelayUs);
  } else {
    labDelayUs(gapOverrideUs >= 0 ? unsigned(gapOverrideUs) : (shortGap ? 10 * (1000000 / baud) : 3500));
  }

  portENTER_CRITICAL(&timingLock);
  if(lf){lf->wallTx=labWall();lf->tx=labTime();}
  uint32_t next = esp_cpu_get_cycle_count();
  for (size_t i = 0; i < length; ++i) {
    const uint8_t byte = request[i];
    for (int bit = 7; bit >= 0; --bit) {
      const bool one = byte & (1u << bit);
      txLevel(one);
      next += half;
      waitUntil(next);
      if (txEcho) *txEcho |= (GPIO.in.val & rxMask) ? 2 : 1;
      if(electrical)electrical->sample(one,(GPIO.in.val&rxMask)!=0);
      txLevel(!one);
      next += half;
      waitUntil(next);
      if(electrical)electrical->sample(!one,(GPIO.in.val&rxMask)!=0);
    }
  }
  txLevel(true);
  waitUntil(next + half);
  GPIO.out_w1tc.val = EnableMask;
  GPIO.enable_w1tc.val = TxMask;

  if(lf){lf->release=labTime();lf->wallRelease=labWall();}
  labSample();
  bool last = GPIO.in.val & rxMask;
  if(electrical)electrical->releaseCycles=esp_cpu_get_cycle_count();
  if(lf)lf->initial=last;
  if (rxStart) *rxStart = last;
  const uint32_t end = next + replyWindowBits * bitTime;
  while (count < capacity) {
    const uint32_t now = esp_cpu_get_cycle_count();
    if (static_cast<int32_t>(now - end) >= 0) break;
    const bool high = GPIO.in.val & rxMask;
    labSample();
    if (high != last) {
      edges[count++] = {now, high};
      last = high;
    }
  }
  if(lf){lf->end=labTime();lf->wallEnd=labWall();lf->rxCount=count;}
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
    delay(powerOffMs);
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

inline bool decodeNative(const Edge *edges, size_t count, uint32_t bitTime, uint8_t address,
                   uint8_t header, uint8_t *reply, size_t bytes, bool &badCrc) {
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
    memset(reply, 0, bytes);
    size_t index = start;
    uint32_t expected = edges[start].time;
    unsigned bit = 0;
    for (; bit < (bytes*8); ++bit) {
      while (index < count && static_cast<int32_t>(edges[index].time - expected) <
                                     -static_cast<int32_t>(tolerance)) ++index;
      if (index == count || static_cast<int32_t>(edges[index].time - expected) >
                                static_cast<int32_t>(tolerance)) break;
      reply[bit / 8] = (reply[bit / 8] << 1) | !edges[index].high;
      expected = edges[index++].time + recoveredBitTime;
      if (bit == 7 && reply[0] != Preamble) break;
    }
    if (bit == (bytes*8)) {
      uint8_t state=crc(0xF3,address,8,8,0x07); state=crc(state,header,8,8,0x07);
      for(size_t i=0;i+1<bytes;++i)state=crc(state,reply[i],8,8,0x07);
      if(state==reply[bytes-1])return true;
      badCrc = true;
    }
  }
  return false;
}

// Native random read (DS 25DS0170E.04 §6.4.5.5). Lab bounded to 2–4 words.
constexpr uint8_t nativeHeader(uint8_t address,uint8_t slave,unsigned words){
  const uint8_t length=uint8_t((words-1)<<4);
  return length|crc(crc(crc(0x0F,slave,8,4,0x03),address,8,4,0x03),length,4,4,0x03);
}
static_assert(nativeHeader(0x6A,ReadAddress,1)==readHeader(0x6A));
inline const char* readNative(uint8_t address,unsigned baud,uint16_t* words,unsigned n,uint8_t& checksum,uint8_t slave){
  if(n<2||n>4||address%2||unsigned(address)+2*(n-1)>0xFE)return "!BRIDGE PLCN_RANGE";
  const uint8_t header=nativeHeader(address,slave,n);
  const uint8_t request[]={Preamble,slave,address,header};
  const size_t bytes=2*n+2;
  Edge edges[192];uint8_t reply[10]{};bool badCrc=false;
  const size_t count=transfer(request,sizeof(request),baud,edges,192,false,false,nullptr,nullptr,unsigned(bytes*8+24));
  if(!decodeNative(edges,count,2*(esp_clk_cpu_freq()/baud),address,header,reply,bytes,badCrc))
    return badCrc?"!BRIDGE PLCN_BAD_CRC":"!BRIDGE PLCN_NO_FRAME";
  for(unsigned i=0;i<n;i++)words[i]=(uint16_t(reply[1+2*i])<<8)|reply[2+2*i];
  checksum=reply[bytes-1];return nullptr;
}
} // namespace plc
