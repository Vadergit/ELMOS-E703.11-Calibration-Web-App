#pragma once
// Independent single-read capture. No shared handshake or lab buffers.
// Only an explicit USB command can install these callbacks.
namespace rt {
constexpr unsigned Limit=256;
struct Frame {
 uint32_t begin,tx,release,end,cycles; unsigned baud,rx;
 uint8_t bytes[4],initial,last;
};
struct Edge {uint32_t cycles;uint8_t level;};
struct Capture {
 Frame frame; Edge edges[Limit]; unsigned count,total;
 bool active,finished,overflow,invalid;
 int64_t epoch;
};
static Capture* current=nullptr;
static uint8_t level(){return (GPIO.in.val&plc::TxMask)?2u:0u;}
static uint32_t elapsed(){return uint32_t(esp_timer_get_time()-current->epoch);}
static void sample(){
 Capture* c=current;if(!c||!c->active)return;
 uint8_t v=level();if(v==c->frame.last)return;c->frame.last=v;
 if(c->count<Limit)c->edges[c->count++]={esp_cpu_get_cycle_count()-c->frame.cycles,v};else c->overflow=true;
}
static void begin(const uint8_t* req,size_t len,unsigned baud,bool startup){
 Capture* c=current;if(!c)return;
 if(++c->total!=1||len!=4||startup){c->invalid=true;c->active=false;return;}
 auto& f=c->frame;f.begin=elapsed();f.cycles=esp_cpu_get_cycle_count();f.baud=baud;
 memcpy(f.bytes,req,4);f.initial=f.last=level();c->active=true;
}
static void beforeTx(){if(current&&current->active){sample();current->frame.tx=elapsed();}}
static void release(){if(current&&current->active){sample();current->frame.release=elapsed();}}
static void end(size_t n){if(current&&current->active){sample();current->frame.end=elapsed();current->frame.rx=n;current->active=false;current->finished=true;}}
static bool hooksIdle(){return !plc::traceBegin&&!plc::traceBeforeTx&&!plc::traceSample&&!plc::traceRelease&&!plc::traceEnd&&!plc::tracePower;}
static void run(const char* hex){
 if(strlen(hex)!=9||hex[8]!='.'){answer("!BRIDGE TRACE_BAD_LENGTH");return;}
 uint8_t req[4];for(unsigned i=0;i<4;i++){int a=hexDigit(hex[2*i]),b=hexDigit(hex[2*i+1]);if(a<0||b<0){answer("!BRIDGE TRACE_BAD_HEX");return;}req[i]=(a<<4)|b;}
 if(req[0]!=plc::Preamble||req[1]!=activeSlave||(req[1]!=0x6D&&req[1]!=0x7D)||(req[2]&1)||req[3]!=plc::readHeader(req[2],req[1])){answer("!BRIDGE TRACE_BAD_HEADER");return;}
 if(ble::route||ble::owner||!plc::singlePin||i2cMode||recoveryMode||nvmArmed||firstWriteMode||plc::labActive||current||!hooksIdle()||hs::snap().oe){answer("!BRIDGE TRACE_BUSY_OR_UNSAFE");return;}
 Capture* c=(Capture*)calloc(1,sizeof(Capture));if(!c){answer("!BRIDGE TRACE_MEMORY");return;}
 const auto before=hs::snap();c->epoch=esp_timer_get_time();current=c;
 plc::traceBegin=begin;plc::traceBeforeTx=beforeTx;plc::traceRelease=release;plc::traceEnd=end;plc::traceSample=sample;
 uint16_t word=0;uint8_t crc=0;
 const char* error=plc::readWord(req[2],plcBaud,word,&crc,req[1]);
 // Always remove callbacks before output, free, or any subsequent command.
 plc::traceBegin=nullptr;plc::traceBeforeTx=nullptr;plc::traceRelease=nullptr;plc::traceEnd=nullptr;plc::traceSample=nullptr;
 current=nullptr;const uint32_t duration=uint32_t(esp_timer_get_time()-c->epoch);
 const auto after=hs::snap();const bool restored=hs::same(before,after)&&hooksIdle();
 const bool valid=c->finished&&c->total==1&&!c->invalid;
 if(!restored){GPIO.enable_w1tc.val=plc::TxMask;disarmNvm();clearFirstProof();coldStartVerified=false;}
 ble::out.printf("# HS MODE=2 OK=%u ELAPSED_US=%lu BAUD=%u UID=000000000000 FRAMES=%u TOTAL_FRAMES=%u EDGES=%u RMT=0 POWER=0 MISSED=0 ARM_ERRORS=0 CONFIG_ERRORS=%u FRAME_OVERFLOW=%u EDGE_OVERFLOW=%u POWER_OVERFLOW=0 RESTORED=%u CLEANUP=%s CPU_HZ=%lu RMT_HZ=%u NVM_WRITES=0 TRACE=GPIO_POLL KIND=READ\r\n",unsigned(!error&&restored&&valid),(unsigned long)duration,plcBaud,unsigned(c->finished),c->total,c->count,unsigned(!valid),unsigned(c->total>1),unsigned(c->overflow),unsigned(restored),restored?"ESP_OK":"PIN_MISMATCH",(unsigned long)esp_clk_cpu_freq(),hs::Hz);
 if(error)ble::out.printf("# HS RESULT %s\r\n",error);else if(!valid)ble::out.print("# HS RESULT !BRIDGE TRACE_INCOMPLETE\r\n");else ble::out.printf("# HS RESULT %02X %02X %02X\r\n",unsigned(word>>8),unsigned(word&255),unsigned(crc));
 hs::pinLog("BEFORE",before);hs::pinLog("AFTER",after);
 if(c->finished){const auto& f=c->frame;ble::out.printf("# HF 0 %lu %lu %lu %lu %u 0 %u %u %u -1 0 0 %02X%02X%02X%02X\r\n",(unsigned long)f.begin,(unsigned long)f.tx,(unsigned long)f.release,(unsigned long)f.end,f.baud,c->count,f.rx,unsigned(f.initial),unsigned(f.bytes[0]),unsigned(f.bytes[1]),unsigned(f.bytes[2]),unsigned(f.bytes[3]));}
 for(unsigned k=0;k<c->count;k++)ble::out.printf("# HE %u %lu %u\r\n",k,(unsigned long)c->edges[k].cycles,unsigned(c->edges[k].level));
 free(c);
 answer(restored?"# HS END":"!BRIDGE HS_REBOOT_REQUIRED");
}
}
static bool readTraceCommand(const char* command){
 if(strncmp(command,"PLC LAB TRACE READ ",19))return false;
 rt::run(command+19);return true;
}
