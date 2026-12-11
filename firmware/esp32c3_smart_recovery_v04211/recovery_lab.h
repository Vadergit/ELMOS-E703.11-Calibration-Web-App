#pragma once
#include <Arduino.h>
#include <esp_random.h>
#include "plc_read.h"
// Explicit troubleshooting mode only. Never used by normal bridge commands.
namespace recovery {
static constexpr const char *VERSION="0.31-COMBINED/R5";
static constexpr unsigned rates[]={187500,100000,25000,50000,125000,150000,200000};
static constexpr uint8_t slaves[]={0x6D,0x7D};
static constexpr uint16_t modes[]={0x6C04,0x6C05,0x6C06};
struct Trial {unsigned rate,off,delay,gap,readGap;uint8_t form;uint16_t cfg;uint8_t order;bool refresh=false;};
static unsigned trials=0,frames=0,crcErrors=0,edgeFrames=0;
static bool running=false,stopRequested=false,found=false;
static bool pacedSearch=false,hostAckTimeout=false;
static constexpr unsigned LEGACY_PROFILE_LIMIT=71, PROFILE_LIMIT=79;
static bool smartMode=false;
static unsigned profileLimit(){return smartMode?PROFILE_LIMIT:LEGACY_PROFILE_LIMIT;}
static char profileRecords[PROFILE_LIMIT][240]{};
static unsigned acknowledgedProfiles=0;
static uint32_t profileSession=0;
static uint32_t probeUs=0;
static unsigned probeEdges=0,probeStatus=0,probeWord=0,probeInitial=0,probeEcho=0,probeCrc=0;
static uint16_t recordCrc(const char *s){
  uint16_t c=0xFFFF;
  for(;*s;s++){c^=uint16_t(uint8_t(*s))<<8;for(unsigned i=0;i<8;i++)c=(c&0x8000)?uint16_t((c<<1)^0x1021):uint16_t(c<<1);}
  return c;
}
static uint8_t foundSlave=0;
static unsigned foundRate=0;
static uint16_t foundUid[3]{};
static uint16_t candidateUid[3]{}, verifiedImage[64]{};
static bool candidateSeen=false, candidateChanged=false;
static uint16_t earlyCfg=0;
static bool earlyCfgOk=false;
static uint32_t earlyCfgUs=0;
static Trial lastTrial{};
static char line[80];static unsigned lineLen=0;
static bool validUid(const uint16_t *u){return (u[0]&0xFFF8)==0x0020&&(u[1]||u[2])&&!(u[1]==0xFFFF&&u[2]==0xFFFF);}
static void fixedBroadcast(uint8_t reg,uint16_t value,unsigned rate,bool startup){
  // Only the two documented cookie words and three whitelisted volatile CFG values.
  uint8_t head;
  if(reg==0xAC&&value==0x2B42)head=0x1C;
  else if(reg==0x0E&&value==0x5CFD)head=0x1A;
  else if(reg==0x06&&(value==0x6C04||value==0x6C05||value==0x6C06))head=0x07;
  else return;
  const uint8_t hi=value>>8,lo=value&255;
  const uint8_t frame[]={0x02,0xFE,reg,head,hi,lo,plc::writeCrc(reg,head,hi,lo)};
  plc::transfer(frame,sizeof(frame),rate,nullptr,0,startup,true);
}
static void writeStartup(uint8_t form,uint8_t reg,uint16_t word,unsigned rate,bool first){
  if(form==0)fixedBroadcast(reg,word,rate,first);
  else plc::writeWord(reg,word,rate,first,true,form==1?0x6D:0x7D);
}
static bool readLogged(uint8_t slave,unsigned rate,uint8_t reg,uint16_t &word,bool verbose=true){
  size_t edges=0;bool initial=false;uint8_t echo=0,checksum=0;
  word=0;
  const char *e=plc::readWord(reg,rate,word,&checksum,slave,&edges,&initial,&echo);
  if(!e)frames++;else if(strstr(e,"BAD_CRC"))crcErrors++;
  if(edges)edgeFrames++;
  if(verbose){
    ble::out.printf("READ trial=%u rate=%u addr=%02X reg=%02X result=%s word=%04X crc=%02X edges=%u initial=%u echo=%u\n",trials,rate,unsigned(slave&0xFE),unsigned(reg),e?e:"CRC_OK",unsigned(word),unsigned(checksum),unsigned(edges),unsigned(initial),unsigned(echo));
    if(e&&edges){
      ble::out.print("EDGES cpu_cycles=");
      for(size_t i=0;i<plc::lastCount;i++)ble::out.printf("%s%lu:%u",i?",":"",(unsigned long)plc::lastEdgeCycles[i],unsigned(plc::lastEdgeHigh[i]));
      ble::out.println();
    }
  }
  return !e;
}
static bool identity(uint8_t slave,unsigned rate,bool verbose=true){
  uint16_t a[3]{},b[3]{},afe=0;
  // Probe identity independently of AFE. AFE=0 must never veto a UID.
  bool afeOk=readLogged(slave,rate,0x1C,afe,verbose);
  bool ok=true;
  constexpr uint8_t regs[]={0x38,0x52,0x50};
  for(unsigned i=0;i<3;i++)if(!readLogged(slave,rate,regs[i],a[i],verbose))ok=false;
  if(!ok||!validUid(a)){
    if(afeOk&&verbose)ble::out.println("CLASS CRC_VALID_IDENTITY_UNCONFIRMED");
    return false;
  }
  for(unsigned i=0;i<3;i++)if(!readLogged(slave,rate,regs[i],b[i],verbose))return false;
  if(memcmp(a,b,sizeof(a))!=0)return false;
  found=true;foundSlave=slave;foundRate=rate;memcpy(foundUid,a,sizeof(a));
  if(verbose)ble::out.printf("RECOVERED UID=%04X%04X%04X rate=%u addr=%02X afe=%04X afe_bit11=%u\n",unsigned(a[0]),unsigned(a[1]),unsigned(a[2]),rate,unsigned(slave&0xFE),unsigned(afe),unsigned(afeOk&&((afe&0x0800)!=0)));
  return true;
}
static uint16_t nvmCrc(const uint16_t *w,unsigned bits,unsigned width,uint16_t init,uint16_t poly){
  uint32_t c=init,mask=(1u<<width)-1;
  for(unsigned i=0;i<bits;i++){
    unsigned bit=(w[i>>4]>>((15-(i%16)+16-width)%16))&1;
    c=((c<<1)^((bit!=((c>>(width-1))&1))?poly:0))&mask;
  }
  return uint16_t(c);
}
static bool nvmReadWord(uint8_t index,uint16_t &word){
  // CM read command ONLY. No programming command, no unlock, no data write.
  plc::writeWord(0x4E,uint16_t(0x4C00|index*2),foundRate,false,false,foundSlave);
  uint16_t s=0;
  for(unsigned tries=0;tries<35;tries++){
    if(!readLogged(foundSlave,foundRate,0x46,s,false))return false;
    if(!(s&7)){
      delay(3);
      if(!readLogged(foundSlave,foundRate,0x46,s,false)||s&7)return false;
      return readLogged(foundSlave,foundRate,0x48,word,false);
    }
    delay(6);
  }
  return false;
}
static bool validImage(const uint16_t *w,const uint16_t *uid){
  return w[0]==uid[2]&&w[1]==uid[1]&&
    nvmCrc(w,63*16,16,0xFFFF,0x8005)==w[63]&&nvmCrc(w,15*16+8,8,0xFF,7)==(w[15]>>8);
}
static void emitImage(const uint16_t *w){
  for(unsigned i=0;i<64;i++){
    ble::out.printf("NVM index=%u word=%04X\r\n",i,unsigned(w[i]));
    if(i%4==3)delay(2);
  }
  ble::out.printf("NVM_RESULT words=64 crc16=%04X stored=%04X crc16_ok=1 crc8_ok=1 uid_match=1\r\n",unsigned(w[63]),unsigned(w[63]));
}
static void waitFromPower(uint32_t started,uint32_t target){
  const uint32_t elapsed=micros()-started;
  if(elapsed<target)delay((target-elapsed+999)/1000);
}
static void traceWindow(uint32_t powerUs){
  struct Probe {uint32_t at;uint16_t cfg,pads;bool cfgOk,padsOk;};
  constexpr uint32_t timings[]={50000,150000,190000,198000,204000,215000};
  Probe probes[sizeof(timings)/sizeof(timings[0])]{};
  for(unsigned i=0;i<sizeof(probes)/sizeof(probes[0]);i++){
    if(i==2&&lastTrial.refresh){
      waitFromPower(powerUs,180000);
      // Same value and verified address, only the volatile interface register.
      plc::writeWord(0x06,lastTrial.cfg,foundRate,false,true,foundSlave);
    }
    waitFromPower(powerUs,timings[i]);
    auto &probe=probes[i];probe.at=micros()-powerUs;
    probe.cfgOk=readLogged(foundSlave,foundRate,0x06,probe.cfg,false);
    probe.padsOk=probe.cfgOk&&readLogged(foundSlave,foundRate,0x08,probe.pads,false);
  }
  for(const auto &probe:probes){
    ble::out.printf("WINDOW trial=%u t_us=%lu cfg_sent=%04X refresh=%u cfg_ok=%u cfg=%04X pads0_ok=%u pads0=%04X\r\n",
      trials,(unsigned long)probe.at,unsigned(lastTrial.cfg),unsigned(lastTrial.refresh),
      unsigned(probe.cfgOk),unsigned(probe.cfg),unsigned(probe.padsOk),unsigned(probe.pads));
    delay(2);
  }
}
static bool cancelCheck();
static bool qualifyCandidate(uint32_t powerUs){
  if(!found)return false;
  if(candidateSeen&&memcmp(candidateUid,foundUid,sizeof(candidateUid))){
    candidateChanged=true;found=false;ble::out.println("PARTIAL reason=UID_CHANGED");return false;
  }
  if(!candidateSeen)memcpy(candidateUid,foundUid,sizeof(candidateUid));
  candidateSeen=true;
  // >200 ms from the GPIO10 switching command. Actual VDD is not measured.
  if(trials>0&&trials<=7)traceWindow(powerUs);
  waitFromPower(powerUs,250000);
  uint16_t lateCfg=0,latePads0=0;
  const uint32_t lateUs=micros()-powerUs;
  const bool cfgOk=readLogged(foundSlave,foundRate,0x06,lateCfg,false);
  const bool padsOk=cfgOk&&readLogged(foundSlave,foundRate,0x08,latePads0,false);
  const bool lateIdentity=padsOk&&(lateCfg&4)&&identity(foundSlave,foundRate,false);
  unsigned words=0;
  if(lateIdentity&&!memcmp(candidateUid,foundUid,sizeof(candidateUid))){
    while(words<64&&(!smartMode||!cancelCheck())&&nvmReadWord(words,verifiedImage[words]))++words;
  }else if(lateIdentity){
    candidateChanged=true;
  }
  const bool imageOk=words==64&&validImage(verifiedImage,candidateUid);
  const bool finalIdentity=imageOk&&identity(foundSlave,foundRate,false);
  if(finalIdentity&&memcmp(candidateUid,foundUid,sizeof(candidateUid)))candidateChanged=true;
  found=finalIdentity&&!candidateChanged&&(!smartMode||!cancelCheck());
  ble::out.printf("CANDIDATE trial=%u uid=%04X%04X%04X cfg_sent=%04X early_us=%lu early_cfg_ok=%u early_cfg=%04X late_us=%lu late_cfg_ok=%u late_cfg=%04X pads0_ok=%u pads0=%04X words=%u finished_us=%lu result=%s\r\n",
    trials,unsigned(candidateUid[0]),unsigned(candidateUid[1]),unsigned(candidateUid[2]),unsigned(lastTrial.cfg),
    (unsigned long)earlyCfgUs,unsigned(earlyCfgOk),unsigned(earlyCfg),(unsigned long)lateUs,unsigned(cfgOk),unsigned(lateCfg),
    unsigned(padsOk),unsigned(latePads0),words,(unsigned long)(micros()-powerUs),found?"VERIFIED":"PARTIAL");
  return found;
}
static void snapshot(){
  if(!found){ble::out.println("SNAPSHOT NO_VERIFIED_UID");return;}
  uint16_t uid[3]{},w[64]{};
  memcpy(uid,foundUid,sizeof(uid));
  if(!identity(foundSlave,foundRate,false)||memcmp(uid,foundUid,sizeof(uid))){ble::out.println("SNAPSHOT UID_MISMATCH_OR_LOST");return;}
  for(unsigned i=0;i<64;i++){
    if(!nvmReadWord(i,w[i])){ble::out.printf("NVM_READ_FAILED index=%u\r\n",i);return;}
  }
  if(!validImage(w,uid)||!identity(foundSlave,foundRate,false)||memcmp(uid,foundUid,sizeof(uid))){
    ble::out.println("SNAPSHOT NVM_OR_UID_UNVERIFIED");return;
  }
  emitImage(w);
}
static bool cancelCheck(){
  if(pacedSearch&&ble::out.boundedFailed)stopRequested=true;
  while(Serial.available()){char c=char(Serial.read());if(c=='!')stopRequested=true;}
  return stopRequested;
}
static bool attempt(const Trial &t,bool qualify=false,bool quiet=false){
  if(cancelCheck())return false;
  ++trials;found=false;lastTrial=t;
  plc::startupDelayUs=t.delay;plc::gapOverrideUs=t.gap;plc::powerOffMs=t.off;
  plc::powerOffBeforeStart();
  // GPIO command timing is not a measurement of the actual VDD rise.
  uint32_t started=micros();
  if(t.order==2&&t.cfg){
    fixedBroadcast(0x06,t.cfg,t.rate,true);
    writeStartup(t.form,0xAC,0x2B42,t.rate,false);
    writeStartup(t.form,0x0E,0x5CFD,t.rate,false);
  }else{
    writeStartup(t.form,0xAC,0x2B42,t.rate,true);
    if(t.order==1&&t.cfg)fixedBroadcast(0x06,t.cfg,t.rate,false);
    writeStartup(t.form,0x0E,0x5CFD,t.rate,false);
    if(t.order==0&&t.cfg)fixedBroadcast(0x06,t.cfg,t.rate,false);
  }
  uint32_t elapsed=micros()-started;
  // No USB print between power-on and the first probe.
  plc::gapOverrideUs=t.readGap;
  const uint8_t preferred=t.form==2?0x7D:0x6D;
  uint16_t first=0;size_t firstEdges=0;bool initial=false;uint8_t echo=0,crc=0;
  const char *firstError=plc::readWord(0x38,t.rate,first,&crc,preferred,&firstEdges,&initial,&echo);
  uint32_t firstUs=micros()-started;
  if(!firstError)frames++;else if(strstr(firstError,"BAD_CRC"))crcErrors++;
  if(firstEdges)edgeFrames++;
  probeUs=firstUs;probeEdges=firstEdges;probeStatus=!firstError?0:strstr(firstError,"BAD_CRC")?2:1;
  probeWord=first;probeInitial=initial;probeEcho=echo;probeCrc=crc;
  if(qualify||quiet){
    const uint32_t powerUs=plc::lastPowerCommandUs;
    earlyCfg=0;earlyCfgUs=micros()-powerUs;
    earlyCfgOk=!firstError&&readLogged(preferred,t.rate,0x06,earlyCfg,false);
    if((!firstError&&identity(preferred,t.rate,false))||identity(preferred==0x6D?0x7D:0x6D,t.rate,false))
      return !qualify||qualifyCandidate(powerUs);
    if(!quiet)ble::out.printf("TRIAL n=%u rate=%u startup_us=%u off_ms=%u cfg=%04X form=%u order=%u first_probe_us=%lu early_cfg=%04X result=NO_UID\r\n",
      trials,t.rate,t.delay,t.off,unsigned(t.cfg),unsigned(t.form),unsigned(t.order),(unsigned long)firstUs,unsigned(earlyCfg));
    return false;
  }
  ble::out.printf("TRIAL n=%u rate=%u off_ms=%u startup_us=%u gap_us=%u read_gap_us=%u form=%u cfg=%04X order=%u sequence_us=%lu first_probe_us=%lu first_addr=%02X first_result=%s first_word=%04X first_edges=%u\n",trials,t.rate,t.off,t.delay,t.gap,t.readGap,unsigned(t.form),unsigned(t.cfg),unsigned(t.order),(unsigned long)elapsed,(unsigned long)firstUs,unsigned(preferred&0xFE),firstError?firstError:"CRC_OK",unsigned(first),unsigned(firstEdges));
  if(firstError&&firstEdges){ble::out.print("FIRST_EDGES cpu_cycles=");for(size_t i=0;i<plc::lastCount;i++)ble::out.printf("%s%lu:%u",i?",":"",(unsigned long)plc::lastEdgeCycles[i],unsigned(plc::lastEdgeHigh[i]));ble::out.println();}
  // A successful cookie or RAM enable must be verified with two UID reads.
  if(identity(preferred,t.rate)||identity(preferred==0x6D?0x7D:0x6D,t.rate))return true;
  delay(1);
  return false;
}
// The browser acknowledges each completed profile before another cold start.
// No NVM writes; missing ACK or transport failure stops the scan.
static bool sendRecordUntilAck(const char *kind,unsigned index,const char *record){
  const uint16_t crc=recordCrc(record);
  char expectedAck[64];snprintf(expectedAck,sizeof(expectedAck),"R5_ACK %lu %u %04X",(unsigned long)profileSession,index,unsigned(crc));
  const uint32_t started=millis();uint32_t nextNotice=started;
  char input[64]{};unsigned used=0;bool overflow=false;
  while(uint32_t(millis()-started)<8000){
    while(Serial.available()){
      const char c=char(Serial.read());
      if(c=='!'){stopRequested=true;return false;}
      if(c=='\r')continue;
      if(c=='\n'){
        input[used]=0;
        if(!overflow&&!strcmp(input,expectedAck)){return true;}
        used=0;overflow=false;
      }else if(used<sizeof(input)-1)input[used++]=c;else overflow=true;
    }
    if(int32_t(millis()-nextNotice)>=0){
      // Leading newline re-synchronizes after a truncated USB line.
      char wire[300];int length=snprintf(wire,sizeof(wire),"\r\n%s %s %04X\r\n",kind,record,unsigned(crc));
      if(length<0||size_t(length)>=sizeof(wire)){stopRequested=true;return false;}
      for(size_t pos=0;pos<size_t(length);){
        const size_t chunk=min(size_t(32),size_t(length)-pos);
        if(ble::out.write(reinterpret_cast<const uint8_t*>(wire+pos),chunk)!=chunk){stopRequested=true;return false;}
        pos+=chunk;delay(2);
      }
      if(ble::out.boundedFailed){stopRequested=true;return false;}
      ble::out.drainRecoveryUsb();
      nextNotice=millis()+250;
    }
    delay(1);
  }
  hostAckTimeout=true;stopRequested=true;return false;
}
static bool scanTrial(const Trial &t){
  if(!pacedSearch)return attempt(t,true);
  if(cancelCheck()||trials>=profileLimit()){stopRequested=true;return false;}
  const unsigned f0=frames,c0=crcErrors,e0=edgeFrames;
  probeUs=probeEdges=probeStatus=probeWord=probeInitial=probeEcho=probeCrc=0;
  earlyCfg=0;earlyCfgOk=false;
  const unsigned expected=trials+1;
  const bool ok=attempt(t,true,true);
  if(trials!=expected||cancelCheck())return false;
  // Store a canonical record before any USB output. All numeric fields are decimal:
  // session,profile,rate,off,delay,gap,readGap,form,cfg,order,refresh,probeUs,
  // probeStatus,probeEdges,probeWord,probeInitial,probeEcho,probeCrc,earlyCfgOk,
  // earlyCfg,validReads,crcErrors,edgeReads,outcome (0 no UID,1 partial,2 verified,3 changed).
  char *record=profileRecords[trials-1];
  int len=snprintf(record,240,"%lu,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%lu,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u,%u",
    (unsigned long)profileSession,trials,t.rate,t.off,t.delay,t.gap,t.readGap,unsigned(t.form),unsigned(t.cfg),unsigned(t.order),unsigned(t.refresh),
    (unsigned long)probeUs,probeStatus,probeEdges,probeWord,probeInitial,probeEcho,probeCrc,unsigned(earlyCfgOk),unsigned(earlyCfg),
    frames-f0,crcErrors-c0,edgeFrames-e0,candidateChanged?3u:ok?2u:candidateSeen?1u:0u);
  if(len<0||len>=240){stopRequested=true;return false;}
  if(!sendRecordUntilAck("R5_DATA",trials,record))return false;
  ++acknowledgedProfiles;return ok;
}
static void electricalScan(bool cold,bool cancellable);
static bool scan(){
  candidateSeen=candidateChanged=false;
  earlyCfgOk=false;earlyCfg=0;earlyCfgUs=0;lastTrial={};
  ble::out.println("PHASE current-access");
  plc::gapOverrideUs=3500;
  constexpr unsigned smartRates[]={100000,125000,187500,25000,50000,150000,200000};
  const unsigned *ordered=smartMode?smartRates:rates;
  for(unsigned ri=0;ri<7;ri++)for(uint8_t addr:slaves){
    const unsigned rate=ordered[ri];
    if(cancelCheck()||candidateChanged)return false;
    const uint32_t started=micros();
    if(identity(addr,rate,false)&&qualifyCandidate(started))return true;
  }
  if(smartMode){
    ble::out.println("PHASE smart-priority");
    const Trial fast[]={
      {100000,100,750,50,0,0,0x6C05,0},
      {100000,500,750,50,0,0,0x6C05,0},
      {100000,500,750,50,3500,0,0x6C05,0},
      {125000,1000,1500,20,3500,0,0x6C05,0},
      {100000,100,100,400,0,0,0x6C05,0},
      {187500,100,350,50,0,0,0x6C05,0},
      {125000,100,100,50,0,0,0x6C05,0},
      {125000,100,350,50,0,0,0x6C05,0}
    };
    for(const auto &profile:fast){
      if(cancelCheck()||candidateChanged)return false;
      if(scanTrial(profile))return true;
    }
    ble::out.println("PHASE smart-signal-analysis");
    if(plc::singlePin)electricalScan(false,true);
    if(cancelCheck()||candidateChanged)return false;
    ble::out.println("PHASE smart-deep-fallback");
  }
  ble::out.println("PHASE bounded-start-profiles");
  // Start with the previously observed profile. 6C06 sets PLC in RAM while
  // retaining I2C selection; 6C05 also changes the low interface-select bits.
  const Trial preferred[]={
    {125000,100,1500,50,0,0,0x6C05,0},
    {125000,100,1500,50,0,0,0x6C06,0},
    {125000,100,1500,50,0,0,0x6C06,0,true},
    {187500,100,500,50,0,0,0x6C06,0},
    {125000,100,1500,50,0,1,0x6C06,0},
    {125000,100,1500,50,0,0,0x6C06,2},
    {125000,1000,1500,50,0,0,0x6C06,0}
  };
  for(const auto &profile:preferred){
    if(cancelCheck()||candidateChanged)return false;
    if(scanTrial(profile))return true;
  }
  for(unsigned rate:{125000u,187500u,100000u,25000u})
    for(unsigned start:{500u,1500u})
      for(unsigned gap:{50u,200u})
        for(uint16_t cfg:{uint16_t(0x6C06),uint16_t(0x6C05),uint16_t(0x6C04),uint16_t(0)}){
          if(cancelCheck()||candidateChanged)return false;
          if(scanTrial({rate,100,start,gap,0,0,cfg,0}))return true;
        }
  return false;
}

// This is diagnostic evidence only. A segmented image may be used to compare
// configuration, but it must never set found or authorize the repair path.
static bool readInWindows(uint16_t (&image)[64]){
  constexpr Trial profile={125000,100,1500,50,0,0,0x6C06,0};
  constexpr unsigned batch=4;
  for(unsigned first=0;first<64;first+=batch){
    if(cancelCheck()||!attempt(profile,false,true)||
       memcmp(foundUid,candidateUid,sizeof(candidateUid)))return false;
    // Preserve the recovery protocol's documented turnaround while keeping
    // the short batch well within the observed 200 ms response interval.
    plc::gapOverrideUs=3500;
    for(unsigned i=first;i<first+batch;i++)if(!nvmReadWord(i,image[i])){
      ble::out.printf("WINDOW_NVM_READ_FAILED index=%u elapsed_us=%lu\r\n",i,(unsigned long)(micros()-plc::lastPowerCommandUs));
      return false;
    }
    if(!identity(foundSlave,foundRate,false)||
       memcmp(foundUid,candidateUid,sizeof(candidateUid)))return false;
  }
  return validImage(image,candidateUid);
}
static void reportWindowImage(){
  ble::out.println("PHASE segmented-read-only");
  uint16_t image[64]{},repeat[64]{};
  const bool complete=readInWindows(image)&&readInWindows(repeat)&&!memcmp(image,repeat,sizeof(image));
  found=false;
  if(!complete){ble::out.println("WINDOW_NVM_RESULT verified=0 repair_allowed=0");return;}
  for(unsigned i=0;i<64;i++){
    ble::out.printf("WINDOW_NVM index=%u word=%04X\r\n",i,unsigned(image[i]));
    if(i%4==3)delay(2);
  }
  ble::out.printf("WINDOW_NVM_RESULT verified=1 words=64 crc16=%04X crc8=%02X uid=%04X%04X%04X repair_allowed=0\r\n",
    unsigned(image[63]),unsigned(image[15]>>8),unsigned(candidateUid[0]),unsigned(candidateUid[1]),unsigned(candidateUid[2]));
}

// R5 targeted analyzer and separate NVM repair. The same known R4 transport
// is retained; rate is the transport's half-bit timing parameter.
static bool repairUncertain=false,repairPrepared=false;
static uint16_t original[64]{},target[64]{};
static uint16_t expectedUid[3]{};
static bool readIdentityAt(uint8_t addr,unsigned rate,uint16_t *u){
  constexpr uint8_t regs[]={0x38,0x52,0x50};
  for(unsigned i=0;i<3;i++)if(plc::readWord(regs[i],rate,u[i],nullptr,addr))return false;
  return validUid(u);
}
static bool sameIdentity(){
  uint16_t u[3]{};
  return found&&readIdentityAt(foundSlave,foundRate,u)&&!memcmp(u,expectedUid,sizeof(u));
}
static bool readImage(uint16_t *w){
  if(!sameIdentity())return false;
  for(unsigned i=0;i<64;i++)if(!nvmReadWord(i,w[i]))return false;
  return sameIdentity()&&validImage(w,expectedUid);
}
static bool captureOriginal(){
  repairPrepared=false;
  if(!found||repairUncertain)return false;
  memcpy(expectedUid,foundUid,sizeof(expectedUid));
  plc::gapOverrideUs=3500;
  uint16_t second[64]{};
  if(!readImage(original)||!readImage(second)||memcmp(original,second,sizeof(original)))return false;
  for(unsigned i=0;i<64;i++)ble::out.printf("BASE_NVM index=%u word=%04X\n",i,unsigned(original[i]));
  return true;
}
static bool sameImage(){
  plc::gapOverrideUs=3500;
  uint16_t now[64]{};
  return readImage(now)&&!memcmp(now,original,sizeof(now));
}
static bool safeTarget(){
  if(target[17]!=(original[17]|4)||target[18]!=((original[18]&~0x3000)|0x2000)||target[19]!=(original[19]|0x0980))return false;
  for(unsigned i=0;i<64;i++)if(i!=17&&i!=18&&i!=19&&i!=63&&original[i]!=target[i])return false;
  return nvmCrc(target,63*16,16,0xFFFF,0x8005)==target[63]&&nvmCrc(target,15*16+8,8,0xFF,7)==(target[15]>>8);
}
static void planRepair(){
  repairPrepared=false;
  if(!captureOriginal()){ble::out.println("REPAIR_BLOCKED UID/NVM not independently verified twice");return;}
  unsigned mode=(original[16]>>9)&7;
  if(mode<1||mode>5){ble::out.println("REPAIR_BLOCKED unsupported AODO configuration");return;}
  memcpy(target,original,sizeof(target));
  target[17]|=4;
  target[18]=(target[18]&~0x3000)|0x2000;
  target[19]|=0x0980;
  target[63]=nvmCrc(target,63*16,16,0xFFFF,0x8005);
  if(!safeTarget()){ble::out.println("REPAIR_BLOCKED invalid target");return;}
  for(unsigned i=0;i<64;i++)if(original[i]!=target[i])ble::out.printf("REPAIR_CHANGE index=%u before=%04X after=%04X\n",i,unsigned(original[i]),unsigned(target[i]));
  repairPrepared=true;
  ble::out.printf("REPAIR_READY UID=%04X%04X%04X CRC=%04X TARGET_CRC=%04X PLC=1 STARTUP_MS=200 AODO_RESERVED=1\n",unsigned(expectedUid[0]),unsigned(expectedUid[1]),unsigned(expectedUid[2]),unsigned(original[63]),unsigned(target[63]));
}
static bool waitCM(uint16_t &status){
  unsigned long start=millis();unsigned stable=0;delay(25);
  while(millis()-start<18000){
    if(plc::readWord(0x46,foundRate,status,nullptr,foundSlave))return false;
    if(!(status&7)){if(++stable>=2)return true;}else stable=0;
    delay(80);
  }return false;
}
static void cmWrite(uint8_t reg,uint16_t value){plc::writeWord(reg,value,foundRate,false,false,foundSlave);}
static void failRepair(const char *reason){
  repairPrepared=false;repairUncertain=true;
  if(sameIdentity())cmWrite(0x4E,0);
  ble::out.printf("REPAIR_UNCERTAIN %s; keep sensor powered; no retry or reset\n",reason);
}
static void executeRepair(const char *command){
  char expected[48];
  snprintf(expected,sizeof(expected),"REPAIR %04X%04X%04X %04X",unsigned(expectedUid[0]),unsigned(expectedUid[1]),unsigned(expectedUid[2]),unsigned(original[63]));
  if(!repairPrepared||repairUncertain||strcmp(command,expected)||!safeTarget()){ble::out.println("REPAIR_BLOCKED confirmation mismatch");return;}
  repairPrepared=false;plc::gapOverrideUs=3500;
  if(!sameImage()){ble::out.println("REPAIR_BLOCKED image changed");return;}
  uint16_t current[64]{},status=0;
  if(memcmp(original,target,sizeof(target))){
    for(uint16_t key:{uint16_t(0x98BD),uint16_t(0x25BF),uint16_t(0x36D8)})cmWrite(0x4E,key);
    if(plc::readWord(0x46,foundRate,status,nullptr,foundSlave)||!(status&8)){if(sameIdentity())cmWrite(0x4E,0);ble::out.println("REPAIR_BLOCKED CM unlock not confirmed; no word programmed");return;}
    constexpr uint8_t order[]={18,19,17,63};
    for(uint8_t i:order){
      if(original[i]==target[i])continue;
      if(!sameIdentity()){failRepair("UID before write");return;}
      cmWrite(0x4A,target[i]);cmWrite(0x4E,uint16_t(0xA300|i*2));
      uint16_t v=0;
      if(!waitCM(status)||(status&64)||!nvmReadWord(i,v)||v!=target[i]||!sameIdentity()){failRepair("word readback/CM status/UID");return;}
      ble::out.printf("REPAIR_WRITTEN index=%u word=%04X\n",unsigned(i),unsigned(v));
    }
    cmWrite(0x4E,0);cmWrite(0x4E,0x8800);
    if(!waitCM(status)||(status&64)||!readImage(current)||memcmp(current,target,sizeof(current))){failRepair("final CRC/image");return;}
    cmWrite(0x4E,0);
    if(!sameIdentity()||!readImage(current)||memcmp(current,target,sizeof(current))){failRepair("verification after lock");return;}
  }
  ble::out.println("REPAIR_NVM_VERIFIED PLC=1 STARTUP_MS=200 AODO_RESERVED=1");
  // Independent direct reconnect. Never alter NVM again if this fails.
  unsigned rate=foundRate;uint8_t addr=foundSlave;
  plc::powerOffMs=100;plc::powerOffBeforeStart();gpio_set_level(plc::Power,1);delay(30);
  found=false;uint16_t u[3]{};
  const unsigned tryRates[]={rate,125000,100000,187500,25000,50000,150000,200000};
  for(unsigned r:tryRates){
    memset(u,0,sizeof(u));bool valid=readIdentityAt(addr,r,u);
    if(valid&&!memcmp(u,expectedUid,sizeof(u))){
      found=true;foundSlave=addr;foundRate=r;memcpy(foundUid,u,sizeof(u));break;
    }
    if(valid&&memcmp(u,expectedUid,sizeof(u)))break;
  }
  uint16_t cfg=0,p0=0,p1=0;
  if(!found||!readImage(current)||memcmp(current,target,sizeof(current))||
    plc::readWord(0x06,foundRate,cfg,nullptr,foundSlave)||plc::readWord(0x08,foundRate,p0,nullptr,foundSlave)||plc::readWord(0x0A,foundRate,p1,nullptr,foundSlave)||
    !(cfg&4)||(p0&0x3000)!=0x2000||(p1&0x0980)!=0x0980){
    repairUncertain=true;ble::out.println("REPAIR_POSTBOOT_UNVERIFIED NVM verified before reset; no automatic retry");return;
  }
  ble::out.printf("REPAIR_COMPLETE UID=%04X%04X%04X PLC=1 STARTUP_MS=200 CRC=%04X AODO_RESERVED=1 VDD_PHYSICAL_MEASUREMENT=NONE\n",unsigned(expectedUid[0]),unsigned(expectedUid[1]),unsigned(expectedUid[2]),unsigned(current[63]));
}
// Measurements buffered until after first burst: separates USB logging latency
// from actual sensor response. No CM writes except read commands in analyzer.
struct Reading{uint8_t reg;uint16_t word;uint32_t us;size_t edges;const char *err;};
static unsigned samples=0,successes=0,partials=0;
static bool wrongUid=false;
static bool study(const char *group,Trial t,unsigned order,unsigned interUs,unsigned rep){
  if(cancelCheck()||wrongUid)return false;
  found=false;plc::startupDelayUs=t.delay;plc::gapOverrideUs=t.gap;plc::powerOffMs=t.off;plc::powerOffBeforeStart();
  uint32_t start=micros();
  writeStartup(t.form,0xAC,0x2B42,t.rate,true);
  writeStartup(t.form,0x0E,0x5CFD,t.rate,false);
  if(t.cfg)fixedBroadcast(0x06,t.cfg,t.rate,false);
  unsigned seq=micros()-start;plc::gapOverrideUs=t.readGap;
  constexpr uint8_t orders[3][9]={{0x38,0x1C,0x38,0x52,0x50,0x38,0x52,0x50,0x06},{0x38,0x52,0x50,0x38,0x52,0x50,0x06,0x1C,0x0A},{0x06,0x38,0x52,0x50,0x38,0x52,0x50,0x1C,0x0A}};
  Reading reads[9]{};
  uint16_t u[3]{},v[3]{};unsigned counts[3]{};bool any=false;
  for(unsigned i=0;i<9;i++){
    if(i&&interUs)delayMicroseconds(interUs);
    auto &x=reads[i];x.reg=orders[order][i];x.us=micros()-start;
    x.err=plc::readWord(x.reg,t.rate,x.word,nullptr,0x6D,&x.edges);
    if(!x.err){
      any=true;int k=x.reg==0x38?0:x.reg==0x52?1:x.reg==0x50?2:-1;
      if(k>=0){if(counts[k]==0)u[k]=x.word;v[k]=x.word;counts[k]++;}
    }
  }
  bool complete=counts[0]>=2&&counts[1]>=2&&counts[2]>=2&&validUid(u)&&!memcmp(u,v,sizeof(u));
  if(complete&&memcmp(u,expectedUid,sizeof(u)))wrongUid=true;
  bool ok=complete&&!wrongUid;
  ++samples;if(ok)++successes;else if(any)++partials;
  ble::out.printf("STUDY n=%u group=%s rep=%u rate=%u startup_us=%u gap_us=%u read_gap_us=%u inter_us=%u off_ms=%u cfg=%04X order=%u seq_us=%u result=%s\n",samples,group,rep,t.rate,t.delay,t.gap,t.readGap,interUs,t.off,unsigned(t.cfg),order,seq,wrongUid?"WRONG_UID":ok?"UID_OK":any?"PARTIAL":"NONE");
  for(auto &x:reads)ble::out.printf("STUDY_READ reg=%02X t_us=%lu result=%s word=%04X edges=%u\n",unsigned(x.reg),(unsigned long)x.us,x.err?x.err:"CRC_OK",unsigned(x.word),unsigned(x.edges));
  if(ok){found=true;foundRate=t.rate;foundSlave=0x6D;memcpy(foundUid,u,sizeof(u));}
  delay(1);return ok;
}
static void analyzer(){
  if(!found||repairUncertain||!captureOriginal()){ble::out.println("ANALYZER_BLOCKED first recover and verify NVM");return;}
  repairPrepared=false;stopRequested=false;wrongUid=false;samples=successes=partials=0;
  const Trial base={125000,100,1500,50,0,0,0x6C05,0};
  ble::out.println("ANALYZER_BEGIN NVM_WRITES=0 TOTAL=330");
  // 100 repeats of exact existing R4 attempt, including USB log timing.
  for(unsigned n=1;n<=100&&!cancelCheck()&&!wrongUid;n++){
    found=false;bool ok=attempt(base);if(ok&&memcmp(foundUid,expectedUid,sizeof(expectedUid)))wrongUid=true;
    ++samples;if(ok&&!wrongUid)++successes;
    ble::out.printf("STUDY n=%u group=exact695 rep=%u result=%s\n",samples,n,wrongUid?"WRONG_UID":ok?"UID_OK":"NO_UID");
  }
  // Interleave RAM variants; avoid systematic order bias.
  for(unsigned n=0;n<10&&!cancelCheck()&&!wrongUid;n++)for(unsigned k=0;k<3&&!cancelCheck()&&!wrongUid;k++){Trial t=base;t.cfg=modes[(k+n)%3];study("cfg",t,0,0,n+1);}
  // Fine grid around the successful region; repeat twice.
  for(unsigned n=1;n<=2&&!cancelCheck()&&!wrongUid;n++)for(unsigned rate:{115000u,120000u,125000u,130000u,135000u})for(unsigned d:{1000u,1250u,1500u,1750u,2000u}){Trial t=base;t.rate=rate;t.delay=d;study("rate_start",t,0,0,n);}
  for(unsigned n=1;n<=5&&!cancelCheck()&&!wrongUid;n++)for(unsigned g:{0u,20u,50u,100u,200u,400u}){Trial t=base;t.gap=g;study("cookie_gap",t,0,0,n);}
  for(unsigned n=1;n<=5&&!cancelCheck()&&!wrongUid;n++)for(unsigned o=0;o<3;o++)for(unsigned d:{0u,100u,500u,1000u,3500u})study("order_delay",base,o,d,n);
  for(unsigned n=1;n<=5&&!cancelCheck()&&!wrongUid;n++)for(unsigned off:{100u,500u,1500u,3000u}){Trial t=base;t.off=off;study("discharge",t,0,0,n);}
  for(unsigned n=1;n<=5&&!cancelCheck()&&!wrongUid;n++)for(unsigned rg:{0u,50u,100u,500u,3500u}){Trial t=base;t.readGap=rg;study("read_gap",t,0,0,n);}
  // Total: 100+30+50+30+75+20+25 = 330.
  if(wrongUid){found=false;repairUncertain=true;ble::out.println("ANALYZER_END WRONG_UID; no further reset");return;}
  if(!stopRequested){
    // Re-establish same sensor using proven sequence, then broad fallback.
    found=false;for(unsigned n=0;n<5&&!found&&!cancelCheck();n++)attempt(base);
    if(!found&&!stopRequested)scan();
  }
  bool same=found&&!memcmp(foundUid,expectedUid,sizeof(expectedUid))&&sameImage();
  if(!same){repairUncertain=true;ble::out.println("ANALYZER_END NVM_OR_UID_UNVERIFIED; review before further tests");return;}
  ble::out.printf("ANALYZER_END samples=%u uid_ok=%u partial=%u cancelled=%u nvm_unchanged=1\n",samples,successes,partials,unsigned(stopRequested));
  // Brief live stability check with no resets or RAM modifications.
  if(!stopRequested){unsigned ok=0,fail=0;for(unsigned i=0;i<120&&!cancelCheck();i++){uint16_t value=0;if(sameIdentity()&&!plc::readWord(0x2A,foundRate,value,nullptr,foundSlave))ok++;else fail++;delay(500);}ble::out.printf("LIVE_END ok=%u fail=%u\n",ok,fail);}
  snapshot();
}

// Bounded digital diagnostics; no ADC or physical VDD measurement. The
// cold variant is only called after explicit authorization of GPIO10 power.
static void electricalPassive(const char* phase,unsigned durationUs){
  const uint32_t start=micros();const uint32_t mask=plc::singlePin?plc::TxMask:plc::RxMask;
  bool initial=(GPIO.in.val&mask)!=0,last=initial;unsigned highs=0,lows=0,edges=0;
  uint32_t first=0,lastEdge=0;
  const uint32_t powerMask=1u<<plc::Power;
  while(uint32_t(micros()-start)<durationUs){
    bool level=(GPIO.in.val&mask)!=0;
    if(level)++highs;else ++lows;
    if(level!=last){uint32_t t=micros()-start;if(!edges)first=t;lastEdge=t;++edges;last=level;}
    delayMicroseconds(2);
  }
  ble::out.printf("# ELECTRIC PASSIVE PHASE=%s US=%u INITIAL=%u FINAL=%u HIGH=%u LOW=%u EDGES=%u FIRST_US=%lu LAST_US=%lu GPIO10_LATCH=%u GPIO10_INPUT_RAW=%u VDD_MEASURED=0\r\n",phase,durationUs,unsigned(initial),unsigned(last),highs,lows,edges,(unsigned long)first,(unsigned long)lastEdge,unsigned((GPIO.out.val&powerMask)!=0),unsigned((GPIO.in.val&powerMask)!=0));
}
static void electricalProbe(unsigned baud,uint8_t slave,unsigned bits){
  const uint8_t reg=0x38,header=plc::readHeader(reg,slave);
  const uint8_t request[]={plc::Preamble,slave,reg,header};
  plc::Edge edges[192];plc::ElectricalTx tx{};bool initial=false;uint8_t echo=0;
  const size_t count=plc::transfer(request,sizeof(request),baud,edges,192,false,false,&initial,&echo,bits,&tx);
  uint8_t legacy[4]{},native[4]{};bool badLegacy=false,badNative=false;
  const uint32_t bitTime=2*(esp_clk_cpu_freq()/baud);
  bool okLegacy=plc::decode(edges,count,bitTime,reg,header,legacy,badLegacy);
  bool okNative=plc::decodeNative(edges,count,bitTime,reg,header,native,4,badNative);
  unsigned firstUs=count?unsigned((edges[0].time-tx.releaseCycles)/(esp_clk_cpu_freq()/1000000)):0;
  unsigned lastUs=count?unsigned((edges[count-1].time-tx.releaseCycles)/(esp_clk_cpu_freq()/1000000)):0;
  ble::out.printf("# ELECTRIC PROBE BAUD=%u ADDR=%02X WINDOW_BITS=%u INITIAL=%u TX_HI_EXPECT=%u TX_LO_EXPECT=%u TX_HI_SEEN=%u TX_LO_SEEN=%u TX_HI_MISS=%u TX_LO_MISS=%u RX_EDGES=%u FIRST_US=%u LAST_US=%u OVERFLOW=%u LEGACY=%s NATIVE=%s LEGACY_WORD=%04X NATIVE_WORD=%04X NVM_WRITES=0\r\n",baud,unsigned(slave&0xFE),bits,unsigned(initial),tx.highExpected,tx.lowExpected,tx.highSeen,tx.lowSeen,tx.highMismatch,tx.lowMismatch,unsigned(count),firstUs,lastUs,unsigned(count==192),okLegacy?"CRC_OK":badLegacy?"BAD_CRC":"NO_FRAME",okNative?"CRC_OK":badNative?"BAD_CRC":"NO_FRAME",unsigned((legacy[1]<<8)|legacy[2]),unsigned((native[1]<<8)|native[2]));
  // Keep every captured edge; chunks are bounded to avoid oversized USB lines.
  for(size_t i=0;i<count;i+=12){
    char row[240];int pos=snprintf(row,sizeof(row),"# ELECTRIC EDGES BAUD=%u ADDR=%02X OFFSET=%u DATA=",baud,unsigned(slave&0xFE),unsigned(i));
    for(size_t j=i;j<count&&j<i+12;j++){
      unsigned us=unsigned((edges[j].time-tx.releaseCycles)/(esp_clk_cpu_freq()/1000000));
      pos+=snprintf(row+pos,sizeof(row)-pos,"%s%u:%u",j==i?"":",",us,unsigned(edges[j].high));
    }
    ble::out.printf("%s\r\n",row);
  }
}
static void electricalScan(bool cold,bool cancellable=false){
  if(!plc::singlePin){ble::out.println("# ELECTRIC SKIP REASON=GPIO4_REQUIRED");return;}
  // Release the bus before passive observation and during power-off.
  GPIO.out_w1tc.val=plc::EnableMask;GPIO.enable_w1tc.val=plc::TxMask;
  ble::out.printf("# ELECTRIC BEGIN COLD=%u VDD_MEASURED=0 NVM_WRITES=0\r\n",unsigned(cold));
  electricalPassive("before",10000);
  if(cold){
    const unsigned oldOff=plc::powerOffMs;
    for(unsigned off:{100u,500u,1000u}){
      if(cancellable&&cancelCheck())break;
      // Observe the off transition while GPIO4 remains an input.
      plc::powerOffMs=0;plc::powerOffBeforeStart();
      electricalPassive("off_early",10000);
      delay(off-20);electricalPassive("off_late",10000);
      gpio_set_level(plc::Power,1);
      plc::lastPowerCommandUs=micros();
      electricalPassive("on_early",4000);
      electricalPassive("on_late",20000);
      ble::out.printf("# ELECTRIC CYCLE OFF_REQUEST_MS=%u POWER_COMMAND_US=%lu VDD_MEASURED=0\r\n",off,(unsigned long)plc::lastPowerCommandUs);
    }
    plc::powerOffMs=oldOff;
  }
  for(unsigned baud:{100000u,25000u,125000u,187500u}){
    if(cancellable&&cancelCheck())break;
    for(uint8_t slave:{uint8_t(0x6D),uint8_t(0x7D)}){
      if(cancellable&&cancelCheck())break;
      electricalProbe(baud,slave,192);
    }
  }
  GPIO.out_w1tc.val=plc::EnableMask;GPIO.enable_w1tc.val=plc::TxMask;
  ble::out.println("# ELECTRIC END NVM_WRITES=0 VDD_MEASURED=0");
}

static void run(bool split,bool smart=false){
  if(repairUncertain){ble::out.println("RECOVERY_BLOCKED uncertain state; review before reset");return;}
  if(found){ble::out.println("ALREADY_RECOVERED; keeping session; use SNAPSHOT or reset ESP deliberately");return;}
  smartMode=smart;
  running=true;stopRequested=false;hostAckTimeout=false;pacedSearch=true;ble::out.beginBoundedUsb();trials=frames=crcErrors=edgeFrames=0;acknowledgedProfiles=0;profileSession=esp_random();if(!profileSession)profileSession=1;memset(profileRecords,0,sizeof(profileRecords));
  plc::singlePin=!split;plc::configurePins();
  ble::out.printf("BEGIN R5 version=%s io=%s cpu_hz=%lu NVM_PROGRAMMING=EXPLICIT_REPAIR_ONLY VDD_PHYSICAL_MEASUREMENT=NONE\n",VERSION,split?"SPLIT":"GPIO4",(unsigned long)esp_clk_cpu_freq());
  ble::out.println("WARNING TROUBLESHOOTING_ONLY: Experimental recovery may render SSC inaccessible or damage it. Never use on production sensors.");
  ble::out.printf("R5_PACED_USB=1 PROFILES=%u ACK_TIMEOUT_MS=8000\r\n",profileLimit());
  ble::out.println("R5_USB_DRAIN=1 NEXT_REPEAT_MS=250");
  ble::out.printf("R5_RECORDS_V1 session=%lu profiles=%u\r\n",(unsigned long)profileSession,profileLimit());
  if(!smartMode&&!split)electricalScan(true,true);
  bool ok=!stopRequested&&!ble::out.boundedFailed&&scan();
  if(ok&&!stopRequested&&!ble::out.boundedFailed){
    ble::out.printf("RECOVERED UID=%04X%04X%04X rate=%u addr=%02X NVM_VERIFIED=1\r\n",
      unsigned(foundUid[0]),unsigned(foundUid[1]),unsigned(foundUid[2]),foundRate,unsigned(foundSlave&0xFE));
    emitImage(verifiedImage);
  }
  const unsigned searchTrials=trials;
  // No untracked additional cold starts in this diagnostic-only build.
  // The final counters also have a CRC and require a session-bound ACK.
  // Aborted scans may lack this record; END alone never proves log completeness.
  if(!stopRequested&&!ble::out.boundedFailed){
    char finalRecord[160];
    unsigned outcome=ok?1u:candidateChanged?3u:candidateSeen?2u:0u;
    int length=snprintf(finalRecord,sizeof(finalRecord),"%lu,%u,%u,%u,%u,%u,%u",
      (unsigned long)profileSession,searchTrials,acknowledgedProfiles,frames,crcErrors,edgeFrames,outcome);
    if(length<0||size_t(length)>=sizeof(finalRecord))stopRequested=true;
    else sendRecordUntilAck("R5_FINAL",0,finalRecord);
  }
  ble::out.printf("R5_RECORDS_END session=%lu acknowledged=%u trials=%u\r\n",(unsigned long)profileSession,acknowledgedProfiles,searchTrials);
  ble::out.printf("END result=%s trials=%u crc_valid_reads=%u crc_errors=%u reads_with_edges=%u\n",ok&&!stopRequested&&!ble::out.boundedFailed?"UID_RECOVERED":ble::out.boundedFailed?"USB_OUTPUT_FAILED":hostAckTimeout?"HOST_ACK_TIMEOUT":stopRequested?"CANCELLED":candidateChanged?"UID_CHANGED":candidateSeen?"UID_ONLY":"NO_VERIFIED_UID",searchTrials,frames,crcErrors,edgeFrames);
  // Do not wait for a stalled USB TX flush in this read-only search.
  ble::out.drainRecoveryUsb();
  pacedSearch=false;ble::out.endBoundedUsb();running=false;
}

static bool enter(bool split,bool smart=false){
  if(repairUncertain)return false;
  found=false;repairPrepared=false;stopRequested=false;
  run(split,smart);return true;
}
static bool canExit(){return !running&&!repairUncertain;}
static void leave(){
  found=false;repairPrepared=false;stopRequested=false;
  plc::gapOverrideUs=-1;plc::startupDelayUs=500;plc::powerOffMs=100;
}
static void version(){ble::out.println("ELMOS ESP32-C3 Recovery Lab 0.19-R5 NVM_PROGRAMMING=EXPLICIT_REPAIR_ONLY TROUBLESHOOTING_ONLY COMBINED=0.31 SMART_RECOVERY_V1");}
static bool command(const char *cmd){
  if(!strcmp(cmd,"VERSION")){version();return true;}
  if(!strcmp(cmd,"SNAPSHOT")){snapshot();return true;}
  if(!strcmp(cmd,"ANALYZER START")){ble::out.println("RECOVERY_BLOCKED V41.6_DIAGNOSTIC_ONLY");return true;}
  if(!strcmp(cmd,"REPAIR PLAN")||!strncmp(cmd,"REPAIR ",7)){ble::out.println("RECOVERY_BLOCKED V41.6_DIAGNOSTIC_ONLY");return true;}
  if(!strcmp(cmd,"RECOVERY START")||!strcmp(cmd,"RECOVERY START SPLIT")||!strcmp(cmd,"RECOVERY SMART")){
    if(repairUncertain)ble::out.println("RECOVERY_BLOCKED uncertain state");
    else run(!strcmp(cmd,"RECOVERY START SPLIT"),!strcmp(cmd,"RECOVERY SMART"));
    return true;
  }
  return false;
}
} // namespace recovery
