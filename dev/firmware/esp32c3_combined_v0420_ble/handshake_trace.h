#pragma once
// Diagnostic-only wrapper of the original establishAccess(true,false).
#include <esp_heap_caps.h>
#include <esp_err.h>
#include <soc/soc.h>
#include <soc/gpio_reg.h>
#include <soc/io_mux_reg.h>
#include <stdlib.h>
namespace hs {
constexpr unsigned Hz=4000000, MaxFrames=192, MaxEdges=8192, MaxPower=128;
// Reuse the existing idle PLC lab buffer. No second 64 KiB allocation.
struct Pin {uint32_t mux,route,pin,oe;};
static Pin snap(){return {REG_READ(IO_MUX_GPIO4_REG),REG_READ(GPIO_FUNC4_OUT_SEL_CFG_REG),REG_READ(GPIO_PIN0_REG+4*4),REG_READ(GPIO_ENABLE_REG)&plc::TxMask};}
static bool same(Pin a,Pin b,bool oe=true){return a.mux==b.mux&&a.route==b.route&&a.pin==b.pin&&(!oe||a.oe==b.oe);}
static void restore(Pin p){GPIO.enable_w1tc.val=plc::TxMask;REG_WRITE(IO_MUX_GPIO4_REG,p.mux);REG_WRITE(GPIO_FUNC4_OUT_SEL_CFG_REG,p.route);REG_WRITE(GPIO_PIN0_REG+4*4,p.pin);}
struct Frame {uint32_t begin,tx,release,end,cycles;unsigned baud;uint16_t first,last,rx;uint8_t bytes[7],len,initial,startup;int16_t rmt;uint32_t armUs;};
struct Power {uint32_t t;bool on;};
static Frame* frames=nullptr;static Power* powers=nullptr;
static unsigned nf,ne,np,allFrames;static bool legacy,direct,frameOverflow,edgeOverflow,powerOverflow;
static unsigned edgeLimit=MaxEdges,frameLimit=MaxFrames;
static int active=-1;static uint8_t last=0;static int64_t epoch;
static uint32_t wall(){return uint32_t(esp_timer_get_time()-epoch);}
static uint8_t levels(){
 const uint32_t in=GPIO.in.val;
 return (legacy&&bool(in&(1u<<plc::TapPin))?1u:0u)|(direct&&bool(in&plc::TxMask)?2u:0u);
}
static void pinLog(const char* phase,Pin p){
 ble::out.printf("# HS PIN %s %08lX %08lX %08lX %08lX\r\n",phase,(unsigned long)p.mux,(unsigned long)p.route,(unsigned long)p.pin,(unsigned long)p.oe);
}
static void sample(){
 if(active<0)return;
 const uint8_t v=levels();if(v==last)return;last=v;
 if(ne<edgeLimit)plc::labEdges[ne++]={esp_cpu_get_cycle_count()-frames[active].cycles,v};else edgeOverflow=true;
}
static void begin(const uint8_t* req,size_t len,unsigned baud,bool startup){
 ++allFrames;active=-1;
 if(nf>=frameLimit||len>7){frameOverflow=true;return;}
 active=int(nf++);auto& f=frames[active];f={};f.begin=wall();f.cycles=esp_cpu_get_cycle_count();f.baud=baud;f.startup=startup;f.len=len;memcpy(f.bytes,req,len);
 f.first=f.last=ne;f.initial=last=levels();f.rmt=-1;
}
static void beforeTx(){if(active>=0){sample();frames[active].tx=wall();}}
static void release(){if(active>=0)frames[active].release=wall();}
static void end(size_t n){
 if(active<0)return;sample();auto& f=frames[active];f.end=wall();f.last=ne;f.rx=n;active=-1;
}
static void power(bool on){if(np<MaxPower)powers[np++]={wall(),on};else powerOverflow=true;}
static void clearHooks(){plc::traceBegin=nullptr;plc::traceBeforeTx=nullptr;plc::traceSample=nullptr;plc::traceRelease=nullptr;plc::traceEnd=nullptr;plc::tracePower=nullptr;}
static void freeBuffers(){free(frames);free(powers);frames=nullptr;powers=nullptr;}
static void run(unsigned mode){
 if(mode>3||!plc::singlePin||i2cMode||recoveryMode||nvmArmed||firstWriteMode||plc::labActive){
  answer("!BRIDGE HS_INVALID_STATE_OR_MODE");return;}
 edgeLimit=MaxEdges;frameLimit=MaxFrames;legacy=mode&1;direct=mode&2;nf=ne=np=allFrames=0;frameOverflow=edgeOverflow=powerOverflow=false;active=-1;
 const unsigned heapBefore=heap_caps_get_free_size(MALLOC_CAP_8BIT),largestBefore=heap_caps_get_largest_free_block(MALLOC_CAP_8BIT);
 if(mode){frames=(Frame*)calloc(MaxFrames,sizeof(Frame));powers=(Power*)calloc(MaxPower,sizeof(Power));
  if(!frames||!powers){freeBuffers();ble::out.printf("# HS MEMORY FREE=%u LARGEST=%u REQUEST=%u\r\n",heapBefore,largestBefore,unsigned(MaxFrames*sizeof(Frame)+MaxPower*sizeof(Power)));answer("!BRIDGE HS_MEMORY");return;}}
 if(legacy&&(REG_READ(GPIO_ENABLE_REG)&(1u<<plc::TapPin))){freeBuffers();answer("!BRIDGE HS_GPIO3_OUTPUT_ACTIVE");return;}
 if(legacy){gpio_set_direction(plc::TapPin,GPIO_MODE_INPUT);gpio_pullup_dis(plc::TapPin);gpio_pulldown_dis(plc::TapPin);}
 // Make all four runs start with the same normal request profile.
 disarmNvm();clearFirstProof();coldStartVerified=false;recoveryUsed=false;
 plcBaud=100000;activeSlave=plc::ReadAddress;prepareSinglePinColdStart();
 const Pin before=snap();
 if(before.oe){freeBuffers();answer("!BRIDGE HS_INIT_OR_PIN_CONFIG");return;}
 if(mode){plc::traceBegin=begin;plc::traceBeforeTx=beforeTx;plc::traceRelease=release;plc::traceEnd=end;plc::tracePower=power;plc::traceSample=sample;}
 epoch=esp_timer_get_time();handshakeAnswer[0]=0;handshakeCollect=true;
 // Exactly the same firmware function invoked by the normal PLC START command.
 establishAccess(true,false);
 handshakeCollect=false;const uint32_t elapsed=wall();clearHooks();const Pin after=snap();
 const bool restored=same(before,after);
 const bool ok=strncmp(handshakeAnswer,"# PLC ACCESS ",13)==0&&coldStartVerified;
 const unsigned uid0=coldStartUid[0],uid1=coldStartUid[1],uid2=coldStartUid[2];
 // Diagnostic cannot authorize later persistent programming.
 disarmNvm();clearFirstProof();coldStartVerified=false;
 ble::out.printf("# HS MODE=%u OK=%u ELAPSED_US=%lu BAUD=%u UID=%04X%04X%04X FRAMES=%u TOTAL_FRAMES=%u EDGES=%u RMT=%u POWER=%u MISSED=%u ARM_ERRORS=%u CONFIG_ERRORS=%u FRAME_OVERFLOW=%u EDGE_OVERFLOW=%u POWER_OVERFLOW=%u RESTORED=%u CLEANUP=%s CPU_HZ=%lu RMT_HZ=%u NVM_WRITES=0 TRACE=GPIO_POLL HEAP_FREE=%u HEAP_LARGEST=%u\r\n",mode,unsigned(ok),(unsigned long)elapsed,plcBaud,ok?uid0:0,ok?uid1:0,ok?uid2:0,nf,allFrames,ne,0u,np,0u,0u,0u,unsigned(frameOverflow),unsigned(edgeOverflow),unsigned(powerOverflow),unsigned(restored),"ESP_OK",(unsigned long)esp_clk_cpu_freq(),Hz,heapBefore,largestBefore);
 ble::out.printf("# HS RESULT %s\r\n",handshakeAnswer);
 pinLog("BEFORE",before);pinLog("READY",before);pinLog("AFTER",after);pinLog("RESTORED",snap());
 for(unsigned i=0;i<np;i++)ble::out.printf("# HP %u %lu %u\r\n",i,(unsigned long)powers[i].t,unsigned(powers[i].on));
 for(unsigned i=0;i<nf;i++){const auto& f=frames[i];ble::out.printf("# HF %u %lu %lu %lu %lu %u %u %u %u %u %d %lu %u ",i,(unsigned long)f.begin,(unsigned long)f.tx,(unsigned long)f.release,(unsigned long)f.end,f.baud,unsigned(f.first),unsigned(f.last),unsigned(f.rx),unsigned(f.initial),int(f.rmt),(unsigned long)f.armUs,unsigned(f.startup));for(unsigned j=0;j<f.len;j++)ble::out.printf("%02X",unsigned(f.bytes[j]));ble::out.print("\r\n");}
 for(unsigned i=0;i<ne;i++)ble::out.printf("# HE %u %lu %u\r\n",i,(unsigned long)plc::labEdges[i].cycles,unsigned(plc::labEdges[i].level));
 freeBuffers();
 if(!restored)answer("!BRIDGE HS_REBOOT_REQUIRED");else answer("# HS END");
}
 // Host explicitly requests exactly one ordinary read, never a write or retry loop.
 static void readTrace(const char* hex){
  if(strlen(hex)!=9||hex[8]!='.') {answer("!BRIDGE TRACE_BAD_LENGTH");return;}
  uint8_t req[4];for(unsigned i=0;i<4;i++){int a=hexDigit(hex[2*i]),b=hexDigit(hex[2*i+1]);if(a<0||b<0){answer("!BRIDGE TRACE_BAD_HEX");return;}req[i]=(a<<4)|b;}
  if(req[0]!=plc::Preamble||req[1]!=activeSlave||(req[1]!=0x6D&&req[1]!=0x7D)||(req[2]&1)||req[3]!=plc::readHeader(req[2],req[1])){answer("!BRIDGE TRACE_BAD_HEADER");return;}
  if(!plc::singlePin||i2cMode||recoveryMode||nvmArmed||firstWriteMode||plc::labActive||plc::traceBegin||plc::traceSample||snap().oe){answer("!BRIDGE TRACE_BUSY_OR_UNSAFE");return;}
  Frame frame{};frames=&frame;edgeLimit=256;frameLimit=1;legacy=false;direct=true;nf=ne=np=allFrames=0;frameOverflow=edgeOverflow=powerOverflow=false;active=-1;
  const Pin before=snap();epoch=esp_timer_get_time();
  plc::traceBegin=begin;plc::traceBeforeTx=beforeTx;plc::traceRelease=release;plc::traceEnd=end;plc::traceSample=sample;
  uint16_t word=0;uint8_t crc=0;
  const char* error=plc::readWord(req[2],plcBaud,word,&crc,req[1]);
  clearHooks();const auto elapsed=wall();const Pin after=snap();const bool restored=same(before,after);
  if(!restored){GPIO.enable_w1tc.val=plc::TxMask;disarmNvm();clearFirstProof();coldStartVerified=false;}
  ble::out.printf("# HS MODE=2 OK=%u ELAPSED_US=%lu BAUD=%u UID=000000000000 FRAMES=%u TOTAL_FRAMES=%u EDGES=%u RMT=0 POWER=0 MISSED=0 ARM_ERRORS=0 CONFIG_ERRORS=0 FRAME_OVERFLOW=%u EDGE_OVERFLOW=%u POWER_OVERFLOW=0 RESTORED=%u CLEANUP=%s CPU_HZ=%lu RMT_HZ=%u NVM_WRITES=0 TRACE=GPIO_POLL KIND=READ\r\n",unsigned(!error&&restored),(unsigned long)elapsed,plcBaud,nf,allFrames,ne,unsigned(frameOverflow),unsigned(edgeOverflow),unsigned(restored),restored?"ESP_OK":"PIN_MISMATCH",(unsigned long)esp_clk_cpu_freq(),Hz);
  if(error)ble::out.printf("# HS RESULT %s\r\n",error);else ble::out.printf("# HS RESULT %02X %02X %02X\r\n",unsigned(word>>8),unsigned(word&255),unsigned(crc));
  if(nf){const auto& f=frame;ble::out.printf("# HF 0 %lu %lu %lu %lu %u %u %u %u %u %d %lu %u ",(unsigned long)f.begin,(unsigned long)f.tx,(unsigned long)f.release,(unsigned long)f.end,f.baud,unsigned(f.first),unsigned(f.last),unsigned(f.rx),unsigned(f.initial),int(f.rmt),(unsigned long)f.armUs,unsigned(f.startup));for(unsigned i=0;i<f.len;i++)ble::out.printf("%02X",unsigned(f.bytes[i]));ble::out.print("\r\n");}
  for(unsigned i=0;i<ne;i++)ble::out.printf("# HE %u %lu %u\r\n",i,(unsigned long)plc::labEdges[i].cycles,unsigned(plc::labEdges[i].level));
  frames=nullptr;edgeLimit=MaxEdges;frameLimit=MaxFrames;
  answer(restored?"# HS END":"!BRIDGE HS_REBOOT_REQUIRED");
 }
}
static bool handshakeTraceCommand(const char* cmd){
 if(!strncmp(cmd,"PLC LAB TRACE READ ",19)){hs::readTrace(cmd+19);return true;}
 if(strncmp(cmd,"PLC LAB HS",10))return false;
 unsigned mode;char extra;
 if(!strcmp(cmd,"PLC LAB HS INFO"))answer("# HS V3 MODES=0_OFF,1_GPIO3,2_GPIO4_POLL,3_DUAL_POLL START=PLC_START USB_ONLY NVM_WRITES=0");
 else if(sscanf(cmd,"PLC LAB HS RUN %u %c",&mode,&extra)==1)hs::run(mode);
 else answer("!BRIDGE HS_UNKNOWN");
 return true;
}
