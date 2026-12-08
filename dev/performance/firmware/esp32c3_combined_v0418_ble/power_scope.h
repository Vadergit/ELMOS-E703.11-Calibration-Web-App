#pragma once
// Explicit USB-only scope. No NVM, no calibration proof, no repeated forced
// telegrams following a mismatch. Power pulses only with GPIO4 high-Z.
struct PowerScopeProfile {unsigned offMs,onPulseMs,secondOffMs;};
static constexpr PowerScopeProfile powerScopeProfiles[]={
  {1000,0,0},{100,0,0},{20,0,0},{1000,20,100},{1000,5,20}
};
static bool powerScopeReady=false;
static unsigned powerScopeId=0;
static void powerScopeRun(unsigned profile,unsigned tx){
  if(profile>=sizeof(powerScopeProfiles)/sizeof(powerScopeProfiles[0])||tx>1||i2cMode||!plc::singlePin||nvmArmed||ble::route){
    answer("!BRIDGE POWER_SCOPE_INVALID_OR_BUSY");return;
  }
  powerScopeReady=false;disarmNvm();clearFirstProof();coldStartVerified=false;recoveryUsed=false;
  const auto oldDelay=plc::startupDelayUs,oldOff=plc::powerOffMs;
  const auto oldGap=plc::gapOverrideUs;
  const auto p=powerScopeProfiles[profile];
  prepareSinglePinColdStart();
  plc::scopeBegin();++powerScopeId;
  plc::powerOffMs=p.offMs;plc::powerOffBeforeStart();
  if(p.onPulseMs){
    gpio_set_level(plc::Power,1);plc::scopeMark("PWR_ON",1);plc::scopeWaitUs(p.onPulseMs*1000u);
    plc::powerOffMs=p.secondOffMs;plc::powerOffBeforeStart();
  }
  uint16_t cfg=0;uint8_t crc=0,echo=0;size_t edges=0;bool initial=false,readValid=false;
  const char *result="POWER_ONLY";
  if(!tx){
    gpio_set_level(plc::Power,1);plc::scopeMark("PWR_ON",1);plc::scopeWaitUs(250000);
  }else{
    plc::startupDelayUs=1500;plc::gapOverrideUs=20;
    recovery::fixedBroadcast(0xAC,0x2B42,125000,true);
    if(!plc::scopeAbort&&!plc::scopeOverflow)recovery::fixedBroadcast(0x0E,0x5CFD,125000,false);
    if(!plc::scopeAbort&&!plc::scopeOverflow)recovery::fixedBroadcast(0x06,0x6C05,125000,false);
    plc::scopeMark("WAIT_FIRST");
    const uint32_t elapsed=micros()-plc::lastPowerCommandUs;
    if(elapsed<250000)plc::scopeWaitUs(250000-elapsed);
    if(!plc::scopeAbort&&!plc::scopeOverflow){
      plc::gapOverrideUs=0;
      plc::scopeMark("CFG_FIRST",6);
      const char *e=plc::readWord(0x06,125000,cfg,&crc,plc::ReadAddress,&edges,&initial,&echo);
      readValid=!e;result=e?"NO_VALID_FRAME":"CRC_OK";
    }
    if(plc::scopeAbort)result="TX_MISMATCH";
    else if(plc::scopeOverflow)result="OVERFLOW";
    // No continuous-start writes, no NVM, no additional reset on any result.
    plcBaud=125000;activeSlave=plc::ReadAddress;
  }
  plc::scopeMark("END");plc::scopeFinish();
  gpio_set_direction(plc::Tx,GPIO_MODE_INPUT);
  plc::startupDelayUs=oldDelay;plc::powerOffMs=oldOff;plc::gapOverrideUs=oldGap;
  disarmNvm();clearFirstProof();coldStartVerified=false;recoveryUsed=false;
  powerScopeReady=true;
  ble::out.printf("# PS SUMMARY ID=%u PROFILE=%u TX=%u RESULT=%s CPU_HZ=%lu INITIAL=%u EDGES=%u MARKS=%u END=%lu MAX_GAP=%lu CHECKS=%u MISMATCH=%u OVERFLOW=%u READ_VALID=%u RX_EDGES=%u CFG=%04X CRC=%02X ECHO=%u RX_INITIAL=%u VDD_MEASURED=0 NVM_WRITES=0\r\n",
    powerScopeId,profile,tx,result,(unsigned long)plc::scopeHz,unsigned(plc::scopeInitial),plc::scopeEdgeCount,plc::scopeMarkCount,(unsigned long)plc::scopeEnd,(unsigned long)plc::scopeMaxGap,plc::scopeChecks,plc::scopeMismatch,unsigned(plc::scopeOverflow),unsigned(readValid),unsigned(edges),unsigned(cfg),unsigned(crc),unsigned(echo),unsigned(initial));
  for(unsigned i=0;i<plc::scopeMarkCount;i++){
    const auto &m=plc::scopeMarks[i];ble::out.printf("# PS M %u %lu %s %u\r\n",i,(unsigned long)m.cycles,m.stage,m.value);
  }
  answer("# PS END");
}
static void powerScopeDump(unsigned id,unsigned offset){
  if(!powerScopeReady||id!=powerScopeId||offset>=plc::scopeEdgeCount){answer("!BRIDGE POWER_SCOPE_DUMP_INVALID");return;}
  unsigned end=min(plc::scopeEdgeCount,offset+64u);uint32_t hash=2166136261u;
  ble::out.printf("# PS BLOCK %u %u %u %u\r\n",id,offset,end,plc::scopeEdgeCount);
  for(unsigned i=offset;i<end;i++){const auto &e=plc::scopeEdges[i];hash=(hash^e.cycles)*16777619u;hash=(hash^e.level)*16777619u;
    ble::out.printf("# PS E %u %lu %u\r\n",i,(unsigned long)e.cycles,unsigned(e.level));}
  ble::out.printf("# PS HASH %08lX\r\n",(unsigned long)hash);answer("# PS BLOCK END");
}
static bool powerScopeCommand(const char *command){
  if(strncmp(command,"PLC POWER ",10))return false;
  unsigned a=0,b=0;char extra=0;
  if(sscanf(command,"PLC POWER TRACE %u %u %c",&a,&b,&extra)==2)powerScopeRun(a,b);
  else if(sscanf(command,"PLC POWER DUMP %u %u %c",&a,&b,&extra)==2)powerScopeDump(a,b);
  else answer("!BRIDGE POWER_SCOPE_UNKNOWN");
  return true;
}
