#pragma once
// Experimental warm, read-only, USB-only capture. Do not call in normal PLC paths.
#include <driver/rmt_rx.h>
#include <esp_err.h>
#include <soc/soc.h>
#include <soc/gpio_reg.h>
#include <soc/io_mux_reg.h>

namespace dualtrace {
constexpr uint32_t Hz=4000000;
constexpr uint32_t IdleNs=7000000; // > normal 3.5 ms IFG, < 32767 ticks at 4 MHz
constexpr size_t Block=96;
static rmt_symbol_word_t symbols[128];
static volatile bool done=false;
static volatile size_t received=0;
static rmt_channel_handle_t rx=nullptr;
static bool enabled=false;
static bool fault=false;
struct PinState { uint32_t mux, route, pin, oe; };
static PinState snapshot(){
  return {REG_READ(IO_MUX_GPIO4_REG),REG_READ(GPIO_FUNC4_OUT_SEL_CFG_REG),
          REG_READ(GPIO_PIN0_REG+4*4),REG_READ(GPIO_ENABLE_REG)&plc::TxMask};
}
static bool equal(PinState a,PinState b){
  return a.mux==b.mux&&a.route==b.route&&a.pin==b.pin&&a.oe==b.oe;
}
// Only called when original GPIO4 output is disabled. Preserve all original pad settings.
static void restore(PinState a){
  GPIO.enable_w1tc.val=plc::TxMask;
  REG_WRITE(IO_MUX_GPIO4_REG,a.mux);
  REG_WRITE(GPIO_FUNC4_OUT_SEL_CFG_REG,a.route);
  REG_WRITE(GPIO_PIN0_REG+4*4,a.pin);
}
static bool IRAM_ATTR onDone(rmt_channel_handle_t,const rmt_rx_done_event_data_t *event,void*){
  received=event->num_symbols;done=true;return false;
}
static esp_err_t open(){
  rmt_rx_channel_config_t cfg{};
  cfg.gpio_num=plc::Tx;cfg.clk_src=RMT_CLK_SRC_DEFAULT;
  cfg.resolution_hz=Hz;cfg.mem_block_symbols=Block;
  cfg.flags.invert_in=false;cfg.flags.with_dma=false;
  // Input only, normal PLC transfer controls the output enable.
  cfg.flags.io_loop_back=false;
  esp_err_t e=rmt_new_rx_channel(&cfg,&rx);
  if(e!=ESP_OK)return e;
  rmt_rx_event_callbacks_t callbacks{};callbacks.on_recv_done=onDone;
  e=rmt_rx_register_event_callbacks(rx,&callbacks,nullptr);
  if(e!=ESP_OK)return e;
  e=rmt_enable(rx);enabled=(e==ESP_OK);return e;
}
static esp_err_t close(){
  if(!rx)return ESP_OK;
  if(enabled){
    esp_err_t e=rmt_disable(rx);
    if(e!=ESP_OK){fault=true;return e;}
    enabled=false;
  }
  esp_err_t e=rmt_del_channel(rx);
  if(e==ESP_OK)rx=nullptr;else fault=true;
  return e;
}
static void run(unsigned mode){
  if(mode>3||!plc::singlePin||i2cMode||recoveryMode||nvmArmed||
     firstPending||firstWriteMode||plc::labActive||fault||
     plc::gapOverrideUs!=-1||plcBaud<100000||plcBaud>187500){
    answer("!BRIDGE TRACE_INVALID_STATE_OR_MODE");return;
  }
  const bool legacy=mode&1, internal=mode&2;
  PinState before=snapshot();
  if(before.oe){answer("!BRIDGE TRACE_GPIO4_NOT_IDLE");return;}
  // Refuse to alter GPIO3 if it is currently driven.
  if(legacy && (REG_READ(GPIO_ENABLE_REG)&(1u<<plc::TapPin))){
    answer("!BRIDGE TRACE_GPIO3_OUTPUT_ACTIVE");return;
  }
  if(legacy){
    gpio_set_direction(plc::TapPin,GPIO_MODE_INPUT);
    gpio_pullup_dis(plc::TapPin);gpio_pulldown_dis(plc::TapPin);
  }
  // Never leave calibration/NVM proof valid after an experimental diagnostic.
  disarmNvm();clearFirstProof();coldStartVerified=false;
  labReady=false;
  done=false;received=0;
  esp_err_t init=ESP_OK,arm=ESP_OK,cleanup=ESP_OK;
  if(internal)init=open();
  const bool configOk=equal(before,snapshot());
  if(init!=ESP_OK||!configOk){
    cleanup=close();restore(before);
    ble::out.printf("# TRACE INIT=%s CONFIG_MATCH=%u CLEANUP=%s REBOOT_REQUIRED=%u\r\n",
      esp_err_to_name(init),unsigned(configOk),esp_err_to_name(cleanup),unsigned(fault));
    answer("!BRIDGE TRACE_INIT_OR_PIN_CONFIG");return;
  }
  plc::labEdgeCount=plc::labFrameCount=0;
  plc::labOverflow=plc::labFrameOverflow=false;
  plc::labCapture=legacy;
  plc::labInitial=plc::labLast=uint8_t((GPIO.in.val&(1u<<plc::TapPin))!=0);
  plc::labWallEpoch=esp_timer_get_time();plc::labEpoch=esp_cpu_get_cycle_count();
  plc::labActive=legacy;
  if(internal){
    rmt_receive_config_t cfg{};
    cfg.signal_range_min_ns=0;cfg.signal_range_max_ns=IdleNs;
    arm=rmt_receive(rx,symbols,sizeof(symbols),&cfg);
  }
  uint16_t word=0;uint8_t crc=0;
  const bool armed=arm==ESP_OK && (!internal||!done) && equal(before,snapshot());
  const int64_t start=esp_timer_get_time();
  const char* err=armed?plc::readWord(0x38,plcBaud,word,&crc,activeSlave):"TRACE_ARM_FAILED";
  const uint32_t elapsed=uint32_t(esp_timer_get_time()-start);
  const bool doneAtReadEnd=done;
  plc::labActive=false;plc::labCapture=false;
  const bool afterRead=equal(before,snapshot());
  // Wait only after the existing timing-critical transfer returns.
  if(internal&&armed){
    const int64_t deadline=esp_timer_get_time()+30000;
    while(!done&&esp_timer_get_time()<deadline)delay(1);
  }
  const bool complete=done;
  const size_t count=complete?received:0;
  if(internal){cleanup=close();restore(before);}
  const bool restored=equal(before,snapshot());
  // A full hardware block, early end, or timeout is not a valid trace.
  const bool suspect=internal&&(!armed||!complete||doneAtReadEnd||count==0||count>=Block);
  ble::out.printf("# TRACE MODE=%u BAUD=%u REG=38 WORD=%04X CRC=%02X READ=%s READ_US=%lu CPU_HZ=%lu RMT_HZ=%lu LEGACY_EDGES=%u RMT_SYMBOLS=%u LEGACY_INITIAL=%u LEGACY_OVERFLOW=%u ARM=%s RMT_DONE=%u EARLY_DONE=%u RMT_SUSPECT=%u CONFIG_BEFORE=%u CONFIG_AFTER_READ=%u CONFIG_RESTORED=%u CLEANUP=%s\r\n",
    mode,plcBaud,unsigned(word),unsigned(crc),err?err:"CRC_OK",(unsigned long)elapsed,
    (unsigned long)esp_clk_cpu_freq(),(unsigned long)Hz,unsigned(plc::labEdgeCount),
    unsigned(count),unsigned(plc::labInitial),unsigned(plc::labOverflow),esp_err_to_name(arm),
    unsigned(complete),unsigned(doneAtReadEnd),unsigned(suspect),unsigned(configOk),unsigned(afterRead),
    unsigned(restored),esp_err_to_name(cleanup));
  if(legacy){
    for(size_t i=0;i<plc::labEdgeCount;++i){
      const auto &e=plc::labEdges[i];
      ble::out.printf("# T3 %u %lu %u\r\n",unsigned(i),(unsigned long)e.cycles,unsigned(e.level));
    }
    for(size_t i=0;i<plc::labFrameCount;++i){
      const auto &f=plc::labFrames[i];
      ble::out.printf("# TF %u %lu %lu %lu %lu %u\r\n",unsigned(i),(unsigned long)f.begin,
        (unsigned long)f.tx,(unsigned long)f.release,(unsigned long)f.end,unsigned(f.rxCount));
    }
  }
  if(internal&&complete&&cleanup==ESP_OK){
    for(size_t i=0;i<count&&i<sizeof(symbols)/sizeof(symbols[0]);++i){
      const auto s=symbols[i];
      ble::out.printf("# T4 %u %u %u %u %u\r\n",unsigned(i),unsigned(s.duration0),
        unsigned(s.level0),unsigned(s.duration1),unsigned(s.level1));
    }
  }
  if(fault||!restored||!afterRead||!armed||cleanup!=ESP_OK)answer("!BRIDGE TRACE_INVALID_REBOOT_RECOMMENDED");
  else if(err||suspect||plc::labOverflow)answer("# TRACE END INCOMPLETE_OR_READ_ERROR");
  else answer("# TRACE END RAW_CAPTURE_ONLY");
}
}
static bool dualTraceCommand(const char* command){
  if(strncmp(command,"PLC LAB TRACE",13))return false;
  unsigned mode;char extra;
  if(!strcmp(command,"PLC LAB TRACE INFO")){
    answer("# TRACE V1 MODES=0_OFF,1_GPIO3,2_GPIO4_RMT,3_DUAL WARM_REG=38 USB_ONLY NVM_WRITES=0");return true;
  }
  if(sscanf(command,"PLC LAB TRACE RUN %u %c",&mode,&extra)==1)dualtrace::run(mode);
  else answer("!BRIDGE TRACE_UNKNOWN");
  return true;
}
