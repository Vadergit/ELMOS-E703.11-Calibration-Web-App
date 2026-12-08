#pragma once
// Diagnostic-only wrapper of the original establishAccess(true,false).
#include <driver/rmt_rx.h>
#include <esp_err.h>
#include <soc/soc.h>
#include <soc/gpio_reg.h>
#include <soc/io_mux_reg.h>
#include <stdlib.h>
namespace hs {
constexpr unsigned Hz=4000000, Block=96, MaxFrames=192, MaxEdges=8192, MaxRmt=48, MaxPower=128;
struct Pin {uint32_t mux,route,pin,oe;};
static Pin snap(){return {REG_READ(IO_MUX_GPIO4_REG),REG_READ(GPIO_FUNC4_OUT_SEL_CFG_REG),REG_READ(GPIO_PIN0_REG+4*4),REG_READ(GPIO_ENABLE_REG)&plc::TxMask};}
static bool same(Pin a,Pin b,bool oe=true){return a.mux==b.mux&&a.route==b.route&&a.pin==b.pin&&(!oe||a.oe==b.oe);}
static void restore(Pin p){GPIO.enable_w1tc.val=plc::TxMask;REG_WRITE(IO_MUX_GPIO4_REG,p.mux);REG_WRITE(GPIO_FUNC4_OUT_SEL_CFG_REG,p.route);REG_WRITE(GPIO_PIN0_REG+4*4,p.pin);}
struct Frame {uint32_t begin,tx,release,end,cycles;unsigned baud;uint16_t first,last,rx;uint8_t bytes[7],len,initial,startup;int16_t rmt;uint32_t armUs;};
struct Edge {uint32_t cycles;uint8_t level;};
struct Capture {rmt_symbol_word_t s[Block];volatile unsigned n;volatile bool done;uint16_t frame;bool overlap;};
struct Power {uint32_t t;bool on;};
static Frame* frames=nullptr;static Edge* edges=nullptr;static Capture* captures=nullptr;static Power* powers=nullptr;
static unsigned nf,ne,nc,np,allFrames,missed,armErrors,configErrors;static bool legacy,internal,frameOverflow,edgeOverflow,powerOverflow,fault=false,enabled=false;
static int active=-1;static volatile int pending=-1;static uint8_t last=0;static int64_t epoch;static Pin baseline;
static rmt_channel_handle_t channel=nullptr;
static uint32_t wall(){return uint32_t(esp_timer_get_time()-epoch);}
static bool IRAM_ATTR done(rmt_channel_handle_t,const rmt_rx_done_event_data_t* e,void*){
 const int p=pending;if(p>=0&&captures){captures[p].n=e->num_symbols;captures[p].done=true;}return false;
}
static esp_err_t open(){
 rmt_rx_channel_config_t c{};c.gpio_num=plc::Tx;c.clk_src=RMT_CLK_SRC_DEFAULT;c.resolution_hz=Hz;c.mem_block_symbols=Block;
 c.flags.invert_in=false;c.flags.with_dma=false;c.flags.io_loop_back=false;
 esp_err_t e=rmt_new_rx_channel(&c,&channel);if(e!=ESP_OK)return e;
 rmt_rx_event_callbacks_t cb{};cb.on_recv_done=done;e=rmt_rx_register_event_callbacks(channel,&cb,nullptr);if(e!=ESP_OK)return e;
 e=rmt_enable(channel);enabled=e==ESP_OK;return e;
}
static esp_err_t close(){
 if(!channel)return ESP_OK;
 if(enabled){esp_err_t e=rmt_disable(channel);if(e!=ESP_OK){fault=true;return e;}enabled=false;}
 esp_err_t e=rmt_del_channel(channel);if(e==ESP_OK)channel=nullptr;else fault=true;return e;
}
static void pinLog(const char* phase,Pin p){
 ble::out.printf("# HS PIN %s %08lX %08lX %08lX %08lX\r\n",phase,(unsigned long)p.mux,(unsigned long)p.route,(unsigned long)p.pin,(unsigned long)p.oe);
}
static void sample(){
 if(!legacy||active<0)return;
 const uint8_t v=(GPIO.in.val&(1u<<plc::TapPin))!=0;if(v==last)return;last=v;
 if(ne<MaxEdges)edges[ne++]={esp_cpu_get_cycle_count()-frames[active].cycles,v};else edgeOverflow=true;
}
static void begin(const uint8_t* req,size_t len,unsigned baud,bool startup){
 ++allFrames;active=-1;
 if(pending>=0&&!captures[pending].done)captures[pending].overlap=true;
 if(nf>=MaxFrames||len>7){frameOverflow=true;return;}
 active=int(nf++);auto& f=frames[active];f={};f.begin=wall();f.cycles=esp_cpu_get_cycle_count();f.baud=baud;f.startup=startup;f.len=len;memcpy(f.bytes,req,len);
 f.first=f.last=ne;f.initial=last=uint8_t((GPIO.in.val&(1u<<plc::TapPin))!=0);f.rmt=-1;
}
static void beforeTx(){
 if(active<0)return;auto& f=frames[active];
 // RMT arm is outside the communication critical section. Never wait/retry.
 if(internal){
  if(!same(baseline,snap(),false)){++configErrors;++missed;}
  else if(pending>=0&&!captures[pending].done){++missed;}
  else if(nc>=MaxRmt){++missed;}
  else{
   const unsigned i=nc++;auto& c=captures[i];c.frame=active;c.n=0;c.done=false;c.overlap=false;
   pending=i;f.rmt=i;
   rmt_receive_config_t cfg{};cfg.signal_range_min_ns=0;cfg.signal_range_max_ns=300000;
   const uint32_t armStart=wall();esp_err_t e=rmt_receive(channel,c.s,sizeof(c.s),&cfg);f.armUs=wall()-armStart;
   if(e!=ESP_OK){++armErrors;pending=-1;c.overlap=true;}
  }
 }
 f.tx=wall();
}
static void release(){if(active>=0)frames[active].release=wall();}
static void end(size_t n){
 if(active<0)return;sample();auto& f=frames[active];f.end=wall();f.last=ne;f.rx=n;active=-1;
}
static void power(bool on){if(np<MaxPower)powers[np++]={wall(),on};else powerOverflow=true;}
static void clearHooks(){plc::traceBegin=nullptr;plc::traceBeforeTx=nullptr;plc::traceSample=nullptr;plc::traceRelease=nullptr;plc::traceEnd=nullptr;plc::tracePower=nullptr;}
static void freeBuffers(){free(frames);free(edges);free(captures);free(powers);frames=nullptr;edges=nullptr;captures=nullptr;powers=nullptr;}
static void run(unsigned mode){
 if(mode>3||fault||!plc::singlePin||i2cMode||recoveryMode||nvmArmed||firstWriteMode||plc::labActive){
  answer("!BRIDGE HS_INVALID_STATE_OR_MODE");return;}
 legacy=mode&1;internal=mode&2;nf=ne=nc=np=allFrames=missed=armErrors=configErrors=0;frameOverflow=edgeOverflow=powerOverflow=false;active=pending=-1;
 if(mode){frames=(Frame*)calloc(MaxFrames,sizeof(Frame));powers=(Power*)calloc(MaxPower,sizeof(Power));if(legacy)edges=(Edge*)calloc(MaxEdges,sizeof(Edge));if(internal)captures=(Capture*)calloc(MaxRmt,sizeof(Capture));
  if(!frames||!powers||(legacy&&!edges)||(internal&&!captures)){freeBuffers();answer("!BRIDGE HS_MEMORY");return;}}
 if(legacy&&(REG_READ(GPIO_ENABLE_REG)&(1u<<plc::TapPin))){freeBuffers();answer("!BRIDGE HS_GPIO3_OUTPUT_ACTIVE");return;}
 if(legacy){gpio_set_direction(plc::TapPin,GPIO_MODE_INPUT);gpio_pullup_dis(plc::TapPin);gpio_pulldown_dis(plc::TapPin);}
 // Make all four runs start with the same normal request profile.
 disarmNvm();clearFirstProof();coldStartVerified=false;recoveryUsed=false;
 plcBaud=100000;activeSlave=plc::ReadAddress;prepareSinglePinColdStart();
 const Pin before=snap();baseline=before;Pin driver=before,ready=before,after=before;
 esp_err_t init=ESP_OK,cleanup=ESP_OK;
 if(internal){init=open();driver=snap();if(init==ESP_OK&&!before.oe){restore(before);ready=snap();}}
 if(init!=ESP_OK||before.oe||!same(before,ready)){
  if(internal){cleanup=close();restore(before);}pinLog("BEFORE",before);pinLog("DRIVER",driver);pinLog("READY",ready);
  freeBuffers();answer("!BRIDGE HS_INIT_OR_PIN_CONFIG");return;}
 if(mode){plc::traceBegin=begin;plc::traceBeforeTx=beforeTx;plc::traceRelease=release;plc::traceEnd=end;plc::tracePower=power;if(legacy)plc::traceSample=sample;}
 epoch=esp_timer_get_time();handshakeAnswer[0]=0;handshakeCollect=true;
 // Exactly the same firmware function invoked by the normal PLC START command.
 establishAccess(true,false);
 handshakeCollect=false;const uint32_t elapsed=wall();clearHooks();after=snap();
 if(internal&&pending>=0&&!captures[pending].done){const int64_t deadline=esp_timer_get_time()+10000;while(!captures[pending].done&&esp_timer_get_time()<deadline)delay(1);}
 if(internal){cleanup=close();restore(before);}
 const bool restored=same(before,snap());
 const bool ok=strncmp(handshakeAnswer,"# PLC ACCESS ",13)==0&&coldStartVerified;
 const unsigned uid0=coldStartUid[0],uid1=coldStartUid[1],uid2=coldStartUid[2];
 // Diagnostic cannot authorize later persistent programming.
 disarmNvm();clearFirstProof();coldStartVerified=false;
 ble::out.printf("# HS MODE=%u OK=%u ELAPSED_US=%lu BAUD=%u UID=%04X%04X%04X FRAMES=%u TOTAL_FRAMES=%u EDGES=%u RMT=%u POWER=%u MISSED=%u ARM_ERRORS=%u CONFIG_ERRORS=%u FRAME_OVERFLOW=%u EDGE_OVERFLOW=%u POWER_OVERFLOW=%u RESTORED=%u CLEANUP=%s CPU_HZ=%lu RMT_HZ=%u NVM_WRITES=0\r\n",mode,unsigned(ok),(unsigned long)elapsed,plcBaud,ok?uid0:0,ok?uid1:0,ok?uid2:0,nf,allFrames,ne,nc,np,missed,armErrors,configErrors,unsigned(frameOverflow),unsigned(edgeOverflow),unsigned(powerOverflow),unsigned(restored),esp_err_to_name(cleanup),(unsigned long)esp_clk_cpu_freq(),Hz);
 ble::out.printf("# HS RESULT %s\r\n",handshakeAnswer);
 pinLog("BEFORE",before);pinLog("DRIVER",driver);pinLog("READY",ready);pinLog("AFTER",after);pinLog("RESTORED",snap());
 for(unsigned i=0;i<np;i++)ble::out.printf("# HP %u %lu %u\r\n",i,(unsigned long)powers[i].t,unsigned(powers[i].on));
 for(unsigned i=0;i<nf;i++){const auto& f=frames[i];ble::out.printf("# HF %u %lu %lu %lu %lu %u %u %u %u %u %d %lu %u ",i,(unsigned long)f.begin,(unsigned long)f.tx,(unsigned long)f.release,(unsigned long)f.end,f.baud,unsigned(f.first),unsigned(f.last),unsigned(f.rx),unsigned(f.initial),int(f.rmt),(unsigned long)f.armUs,unsigned(f.startup));for(unsigned j=0;j<f.len;j++)ble::out.printf("%02X",unsigned(f.bytes[j]));ble::out.print("\r\n");}
 for(unsigned i=0;i<ne;i++)ble::out.printf("# HE %u %lu %u\r\n",i,(unsigned long)edges[i].cycles,unsigned(edges[i].level));
 if(!fault)for(unsigned i=0;i<nc;i++){const auto& c=captures[i];const unsigned n=c.done?min(unsigned(c.n),Block):0;ble::out.printf("# HC %u %u %u %u %u\r\n",i,unsigned(c.frame),n,unsigned(c.done),unsigned(c.overlap));for(unsigned j=0;j<n;j++){const auto s=c.s[j];ble::out.printf("# HR %u %u %u %u %u %u\r\n",i,j,unsigned(s.duration0),unsigned(s.level0),unsigned(s.duration1),unsigned(s.level1));}}
 if(!fault)freeBuffers(); // if driver cleanup failed, keep ISR memory valid until reboot
 if(fault||!restored||cleanup!=ESP_OK)answer("!BRIDGE HS_REBOOT_REQUIRED");else answer("# HS END");
}
}
static bool handshakeTraceCommand(const char* cmd){
 if(strncmp(cmd,"PLC LAB HS",10))return false;
 unsigned mode;char extra;
 if(!strcmp(cmd,"PLC LAB HS INFO"))answer("# HS V2 MODES=0_OFF,1_GPIO3,2_GPIO4_RMT,3_DUAL START=PLC_START USB_ONLY NVM_WRITES=0");
 else if(sscanf(cmd,"PLC LAB HS RUN %u %c",&mode,&extra)==1)hs::run(mode);
 else answer("!BRIDGE HS_UNKNOWN");
 return true;
}
