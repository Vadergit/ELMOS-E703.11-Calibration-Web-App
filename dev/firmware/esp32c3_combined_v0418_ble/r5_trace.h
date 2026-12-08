#pragma once
// USB-only, bounded R5 diagnostic. No NVM commands, no cold-start proof.
// A CRC-valid reply or any receive edges prevent subsequent automated resets.
// Buffer read instrumentation until after the timing-sensitive sequence.
struct R5TraceRead {
  const char *stage;const char *error;
  unsigned long sincePowerUs,elapsedUs;
  uint16_t word;uint8_t reg,slave,crc,echo;size_t edges;bool initial;
};
static R5TraceRead traceReads[64];
static unsigned traceCount=0,traceValid=0,traceEdges=0;
static bool traceOverflow=false;
static const char *traceRead(const char *stage,uint8_t reg,uint8_t slave,unsigned rate,uint16_t &word){
  if(traceCount>=64){traceOverflow=true;return "!BRIDGE TRACE_OVERFLOW";}
  auto &r=traceReads[traceCount++];r={};r.stage=stage;r.reg=reg;r.slave=slave;
  uint32_t start=micros();r.sincePowerUs=start-plc::lastPowerCommandUs;
  r.error=plc::readWord(reg,rate,r.word,&r.crc,slave,&r.edges,&r.initial,&r.echo);
  r.elapsedUs=micros()-start;word=r.word;
  if(!r.error)++traceValid;
  traceEdges+=r.edges;
  return r.error;
}
static bool traceUid(const char *stage,uint8_t slave,unsigned rate,uint16_t (&uid)[3]){
  constexpr uint8_t regs[]={0x38,0x52,0x50};
  for(unsigned i=0;i<3;i++)if(traceRead(stage,regs[i],slave,rate,uid[i]))return false;
  return recovery::validUid(uid);
}
static void traceDump(){
  for(unsigned i=0;i<traceCount;i++){
    auto &r=traceReads[i];
    ble::out.printf("# R5TRACE READ I=%u STAGE=%s REG=%02X ADDR=%02X US=%lu DUR=%lu WORD=%04X CRC=%02X EDGES=%u INITIAL=%u ECHO=%u RESULT=%s\r\n",
      i,r.stage,unsigned(r.reg),unsigned(r.slave&0xFE),r.sincePowerUs,r.elapsedUs,unsigned(r.word),unsigned(r.crc),unsigned(r.edges),unsigned(r.initial),unsigned(r.echo),r.error?r.error:"CRC_OK");
  }
}
static void r5Trace(unsigned pre,unsigned firstMs,unsigned gap){
  if(!plc::singlePin||i2cMode||nvmArmed||ble::route||pre>1||
    !(firstMs==5||firstMs==25||firstMs==100||firstMs==250||firstMs==500)||
    !(gap==20||gap==25||gap==50)){
    answer("!BRIDGE R5TRACE_INVALID_OR_BUSY");return;
  }
  disarmNvm();clearFirstProof();coldStartVerified=false;recoveryUsed=false;
  const auto oldDelay=plc::startupDelayUs,oldOff=plc::powerOffMs;
  const auto oldGap=plc::gapOverrideUs;
  traceCount=traceValid=traceEdges=0;traceOverflow=false;
  unsigned long sendEnd=0,preReads=0;
  const char *stage="CFG_FIRST";const char *result="NO_FRAME";
  uint16_t cfg=0,uid[3]{},repeat[3]{},sample=0,period=0;
  bool verified=false,preEvidence=false;
  uint8_t slave=plc::ReadAddress;
  constexpr unsigned rate=125000;
  prepareSinglePinColdStart();
  if(pre){
    // Reproduce the initial no-RAM broadcast probe, but do not throw away
    // evidence by starting a new cold cycle if ANY reply or edges appeared.
    sendBroadcastProfile(adaptiveProfiles[0]);plc::gapOverrideUs=0;
    for(uint8_t a:{uint8_t(0x6D),uint8_t(0x7D)}){
      uint16_t u=0,afe=0,tmp[3]{},again[3]{};
      traceRead("PRE_UID0",0x38,a,rate,u);
      traceRead("PRE_AFE",0x1C,a,rate,afe);
      if(traceUid("PRE_UID",a,rate,tmp))traceUid("PRE_UID_REPEAT",a,rate,again);
      if(traceValid||traceEdges){slave=a;preEvidence=true;break;}
    }
    preReads=traceCount;
  }
  if(preEvidence){stage="PRE_EVIDENCE";result="PARTIAL";}
  else{
    prepareSinglePinColdStart();
    const AdaptiveStartProfile profile={rate,1500,gap,1000,true};
    sendBroadcastProfile(profile);
    sendEnd=micros()-plc::lastPowerCommandUs;
    plc::gapOverrideUs=0;
    recovery::waitFromPower(plc::lastPowerCommandUs,firstMs*1000u);
    // Same read order as the successful R5 path, with stage-local diagnostics.
    if(traceRead("CFG_FIRST",0x06,slave,rate,cfg))stage="CFG_FIRST";
    else if(!(cfg&4))stage="PLC_BIT_OFF";
    else if(!traceUid("UID_FIRST",slave,rate,uid))stage="UID_FIRST";
    else if(!traceUid("UID_REPEAT",slave,rate,repeat)||memcmp(uid,repeat,sizeof(uid)))stage="UID_REPEAT";
    else if(traceRead("ADC_FIRST",0x2A,slave,rate,sample))stage="ADC_FIRST";
    else{
      // Preserve exact normal continuation: restore timings before period
      // initialization and never change persistent memory.
      plc::startupDelayUs=oldDelay;plc::powerOffMs=oldOff;plc::gapOverrideUs=oldGap;
      plcBaud=rate;activeSlave=slave;recoveryUsed=true;
      stage="CONT_PERIOD";
      bool ok=!traceRead("CONT_PERIOD",0x0E,slave,rate,period);
      if(ok&&period==0x5CFD){
        plc::writeWord(0x0E,0x0001,rate,false,false,slave);
        stage="CONT_READBACK";
        ok=!traceRead("CONT_READBACK",0x0E,slave,rate,period)&&period==1;
        if(ok)plc::writeWord(0x22,0x8B93,rate,false,false,slave);
      }
      uint16_t first=0,late=0,u[3]{},v[3]{};
      if(ok){stage="VALID_CFG_FIRST";ok=!traceRead(stage,0x06,slave,rate,first)&&(first&4);}
      if(ok){recovery::waitFromPower(plc::lastPowerCommandUs,250000);stage="VALID_CFG_LATE";ok=!traceRead(stage,0x06,slave,rate,late)&&(late&4);}
      if(ok){stage="VALID_UID_FIRST";ok=traceUid(stage,slave,rate,u);}
      if(ok){stage="VALID_UID_REPEAT";ok=traceUid(stage,slave,rate,v)&&!memcmp(u,v,sizeof(u))&&!memcmp(u,uid,sizeof(u));}
      for(unsigned i=0;ok&&i<5;i++){
        uint16_t afe=0,adc=0,liveCfg=0;
        stage="VALID_AFE";ok=!traceRead(stage,0x1C,slave,rate,afe);
        if(ok){stage="VALID_ADC";ok=!traceRead(stage,0x2A,slave,rate,adc);}
        if(ok){stage="VALID_CFG";ok=!traceRead(stage,0x06,slave,rate,liveCfg)&&(liveCfg&4)&&(afe&0x0800);}
        if(ok)delay(10);
      }
      if(ok){verified=true;stage="COMPLETE";}
    }
    result=verified?"VERIFIED":traceOverflow?"UNCERTAIN":(traceValid||traceEdges)?"PARTIAL":"NO_FRAME";
  }
  plc::startupDelayUs=oldDelay;plc::powerOffMs=oldOff;plc::gapOverrideUs=oldGap;
  // Preserve the observed rate/address, even on partial evidence.
  plcBaud=rate;activeSlave=slave;recoveryUsed=verified;
  disarmNvm();clearFirstProof();coldStartVerified=false;
  traceDump();
  ble::out.printf("# R5TRACE SUMMARY RESULT=%s STAGE=%s PRE=%u WAIT_MS=%u GAP_US=%u BAUD=%u ADDR=%02X UID=%04X%04X%04X CFG=%04X READS=%u VALID=%u EDGES=%u OVERFLOW=%u PRE_READS=%lu SEND_END_US=%lu VDD_MEASURED=0 NVM_WRITES=0\r\n",
    result,stage,pre,firstMs,gap,rate,unsigned(slave&0xFE),unsigned(uid[0]),unsigned(uid[1]),unsigned(uid[2]),unsigned(cfg),traceCount,traceValid,traceEdges,unsigned(traceOverflow),preReads,sendEnd);
  answer("# R5TRACE END");
}
static bool r5TraceCommand(const char *command){
  if(strncmp(command,"PLC R5 TRACE ",13))return false;
  unsigned pre=0,ms=0,gap=0;char extra=0;
  if(sscanf(command+13,"%u %u %u %c",&pre,&ms,&gap,&extra)!=3){answer("!BRIDGE R5TRACE_INVALID_ARGUMENT");return true;}
  r5Trace(pre,ms,gap);return true;
}
