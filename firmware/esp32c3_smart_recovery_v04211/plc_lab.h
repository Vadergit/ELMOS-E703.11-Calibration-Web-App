#pragma once
// Diagnostic command only. Uses documented, existing volatile startup helpers.
// No persistent programming and no authorization of normal NVM commands.
struct LabRead {uint32_t begin,end; uint8_t reg,slave,crc,initial,echo; uint16_t word,edges; const char *error;};
static LabRead labReads[64];
static size_t labReadCount=0;
static uint32_t labOffBegin=0,labOffEnd=0,labHoldBegin=0,labHoldEnd=0,labWallOffBegin=0,labWallOffEnd=0,labWallHoldBegin=0,labWallHoldEnd=0;
static unsigned labStrategy=0;
static const char *labInitError=nullptr;
static unsigned labRate=0,labStart=0,labGap=0,labOff=0,labForm=0,labRam=0,labHold=0;
static bool labPass=false,labIdentity=false,labReady=false;
static uint16_t labUid[3]{};
static unsigned labLive=0;
static int labActualReadGap=-1;
static unsigned labSlave=0x6D;
static bool labHostReady=false;
static unsigned labHostId=0,labHostRate=0,labHostSlave=0x6D;
static int labHostGap=-1;
static uint16_t labHostUid[3]{};
static bool labRead(uint8_t reg,uint8_t slave,uint16_t &word){
  if(labReadCount>=64)return false;
  auto &r=labReads[labReadCount++];r={};r.reg=reg;r.slave=slave;r.begin=plc::labTime();
  size_t edges=0;bool initial=false;
  r.error=plc::readWord(reg,labRate,r.word,&r.crc,slave,&edges,&initial,&r.echo);
  r.edges=edges;r.initial=initial;r.end=plc::labTime();word=r.word;
  return !r.error;
}
static bool labReadIdentity(uint8_t slave,uint16_t (&u)[3]){
  constexpr uint8_t regs[]={0x38,0x52,0x50};
  bool ok=true;for(unsigned i=0;i<3;i++)if(!labRead(regs[i],slave,u[i]))ok=false;
  return ok&&recovery::validUid(u);
}
static void labRun(unsigned rate,unsigned start,unsigned gap,unsigned off,unsigned form,unsigned ram,unsigned hold,unsigned tap,unsigned strategy=0,bool quiet=false,int readGap=-1){
  // Profile allowlist and bounds: no arbitrary register writes.
  if(!plc::singlePin||i2cMode||!(rate==125000||rate==187500||rate==100000)||
     start<100||start>2000||gap<25||gap>400||off<100||off>8000||form>2||ram>1||hold>1000||tap>1||strategy>5||readGap < -1||readGap>3500||(strategy==5&&readGap!=-1)){
    answer("!BRIDGE PLC_LAB_INVALID_PROFILE_OR_IO");return;
  }
  disarmNvm();coldStartVerified=false;recoveryUsed=false;
  const auto oldRate=plcBaud;const auto oldSlave=activeSlave;
  const auto oldDelay=plc::startupDelayUs;const auto oldGap=plc::gapOverrideUs;const auto oldOff=plc::powerOffMs;
  plc::startupDelayUs=start;plc::gapOverrideUs=gap;plc::powerOffMs=off;
  labRate=rate;labStart=start;labGap=gap;labOff=off;labForm=form;labRam=ram;labHold=hold;
  labStrategy=strategy;labInitError=nullptr;labReady=false;labPass=false;labIdentity=false;labLive=0;labReadCount=0;memset(labUid,0,sizeof(labUid));
  plc::labEdgeCount=plc::labFrameCount=0;plc::labOverflow=plc::labFrameOverflow=false;
  gpio_set_direction(plc::TapPin,GPIO_MODE_INPUT);gpio_pullup_dis(plc::TapPin);gpio_pulldown_dis(plc::TapPin);
  plc::labCapture=tap;plc::labInitial=plc::labLast=(GPIO.in.val&(1u<<plc::TapPin))!=0;
  plc::labWallEpoch=esp_timer_get_time();plc::labEpoch=esp_cpu_get_cycle_count();plc::labPowerCount=0;plc::labPowerWall=0;++plc::labId;plc::labActive=true;
  labOffBegin=plc::labTime();labWallOffBegin=plc::labWall();
  gpio_set_direction(plc::Tx,GPIO_MODE_INPUT);gpio_pullup_dis(plc::Tx);gpio_pulldown_dis(plc::Tx);
  uint8_t slave=form==2?0x7D:0x6D;
  if(strategy==5){
    // Real standard startup including normal fallback and continuous initialization.
    // Use normal timing, not diagnostic overrides, and never arm NVM.
    plc::startupDelayUs=oldDelay;plc::gapOverrideUs=oldGap;plc::powerOffMs=oldOff;plcBaud=100000;activeSlave=plc::ReadAddress;
    labInitError=openPlcAccess(true,false,true);slave=activeSlave;labRate=plcBaud;
    labOffEnd=plc::labTime();labWallOffEnd=plc::labWall();
  }else{
  plc::powerOffBeforeStart();labOffEnd=plc::labTime();labWallOffEnd=plc::labWall();plc::labSample();
  if(form==0){
    recovery::fixedBroadcast(0xAC,0x2B42,rate,true);
    recovery::fixedBroadcast(0x0E,0x5CFD,rate,false);
    if(ram)recovery::fixedBroadcast(0x06,0x6C05,rate,false);
  }else{
    plc::writeWord(0xAC,0x2B42,rate,true,true,slave);
    plc::writeWord(0x0E,0x5CFD,rate,false,true,slave);
    if(ram)plc::writeWord(0x06,0x6C05,rate,false,true,slave);
  }
  }
  uint16_t first=0,late=0,afe=0,adc=0,repeat[3]{};
  if(strategy==1||strategy==2||strategy==3||strategy==4)plc::gapOverrideUs=0;
  if(readGap>=0)plc::gapOverrideUs=readGap;
  const bool firstOk=labRead(0x06,slave,first);
  if(strategy==2&&firstOk&&first==0x6C05)plc::writeWord(0x06,first,labRate,false,true,slave);
  if(strategy==3&&firstOk&&(first&4)){plcBaud=labRate;activeSlave=slave;labInitError=startContinuousAfterCookie();}
  if(strategy==4&&firstOk&&(first&4)){plcBaud=labRate;activeSlave=slave;labInitError=startContinuousAfterCookie();plc::gapOverrideUs=oldGap;}
  if(readGap>=0)plc::gapOverrideUs=readGap;
  labActualReadGap=plc::gapOverrideUs;labSlave=slave;
  labHoldBegin=plc::labTime();labWallHoldBegin=plc::labWall();if(hold)delay(hold);labHoldEnd=plc::labTime();labWallHoldEnd=plc::labWall();plc::labSample();
  const bool lateOk=labRead(0x06,slave,late);
  const bool uidA=labReadIdentity(slave,labUid);const bool uidB=labReadIdentity(slave,repeat);
  labIdentity=uidA&&uidB&&!memcmp(labUid,repeat,sizeof(labUid));
  for(unsigned i=0;i<5;i++){
    uint16_t cfg=0;
    const bool a=labRead(0x1C,slave,afe),b=labRead(0x2A,slave,adc),c=labRead(0x06,slave,cfg);
    if(a&&b&&c&&(cfg&4))++labLive;
    delay(10);
  }
  labPass=!labInitError&&firstOk&&lateOk&&(first&4)&&(late&4)&&labIdentity&&labLive==5;
  plc::labActive=false;plc::startupDelayUs=oldDelay;plc::gapOverrideUs=oldGap;plc::powerOffMs=oldOff;
  plcBaud=oldRate;activeSlave=oldSlave;disarmNvm();clearFirstProof();coldStartVerified=false;recoveryUsed=false;
  // Diagnostic success is NOT a validated operational session or permission to write NVM.
  labReady=true;
  if(quiet)return;
  ble::out.printf("# LAB RUN ID=%lu PASS=%u FIRST=%u LATE=%u IDENTITY=%u UID=%04X%04X%04X LIVE=%u EDGES=%u FRAMES=%u READS=%u OVERFLOW=%u FRAME_OVERFLOW=%u CPU_HZ=%lu INITIAL=%u TAP=%u NOMINAL_MV=3300 VDD_MEASURED=0 NVM_WRITES=0\r\n",
    (unsigned long)plc::labId,unsigned(labPass),unsigned(firstOk),unsigned(lateOk),unsigned(labIdentity),unsigned(labUid[0]),unsigned(labUid[1]),unsigned(labUid[2]),labLive,unsigned(plc::labEdgeCount),unsigned(plc::labFrameCount),unsigned(labReadCount),unsigned(plc::labOverflow),unsigned(plc::labFrameOverflow),(unsigned long)esp_clk_cpu_freq(),unsigned(plc::labInitial),tap);
  ble::out.printf("# LAB PHASE OFF_BEGIN=%lu OFF_END=%lu HOLD_BEGIN=%lu HOLD_END=%lu\r\n",(unsigned long)labOffBegin,(unsigned long)labOffEnd,(unsigned long)labHoldBegin,(unsigned long)labHoldEnd);
  ble::out.printf("# LAB WALL_US OFF_BEGIN=%lu OFF_END=%lu HOLD_BEGIN=%lu HOLD_END=%lu LAST_POWER_ON=%lu POWER_COUNT=%u ACTUAL_RATE=%u STRATEGY=%u INIT=%s\r\n",(unsigned long)labWallOffBegin,(unsigned long)labWallOffEnd,(unsigned long)labWallHoldBegin,(unsigned long)labWallHoldEnd,(unsigned long)plc::labPowerWall,plc::labPowerCount,labRate,labStrategy,labInitError?labInitError:"OK_OR_NOT_REQUESTED");
  bool blankEvidence=labIdentity&&labLive==5;unsigned afeZero=0,adcZero=0;
  for(unsigned i=0;i<labReadCount;i++){const auto &r=labReads[i];if(!r.error&&r.word==0){if(r.reg==0x1C)++afeZero;if(r.reg==0x2A)++adcZero;}}
  blankEvidence=blankEvidence&&afeZero==5&&adcZero==5;
  ble::out.printf("# LAB DIAG BLANK_EVIDENCE=%u AFE_ZERO=%u ADC_ZERO=%u NVM_ARMED=0\r\n",unsigned(blankEvidence),afeZero,adcZero);
  ble::out.printf("# LAB TIMING START_GAP_US=%u READ_GAP_US=%d SLAVE=%02X\r\n",gap,labActualReadGap,labSlave);
  answer("# LAB RUN END");
}

// Reuse exactly the successful diagnostic sequence; don't reimplement its
// cycle-sensitive entry or issue a further power cycle after success.
// Called only on failed normal single-pin cold starts, never for warm access.
static const char *labPromoteColdStart(){
  const auto oldRate=plcBaud;const auto oldSlave=activeSlave;const auto oldGap=plc::gapOverrideUs;
  struct PromoteProfile{unsigned rate,start,gap,off,form,strategy;int readGap;};
  const PromoteProfile candidates[]={{125000,1500,50,100,0,4,-1},{125000,1500,50,1000,0,4,-1},{100000,750,50,100,0,1,-1},{100000,750,50,500,0,3,-1},{100000,350,250,100,0,0,3500},{100000,350,250,100,0,0,1000},{125000,1500,400,100,1,0,1000}};
  for(const auto &p:candidates){
    if(startCancelCheck())break;
    const unsigned off=p.off;
    labRun(p.rate,p.start,p.gap,off,p.form,1,p.strategy==0?4:0,0,p.strategy,true,p.readGap);
    if(startCancelCheck())break;
    ble::out.printf("# PLC_LAB_PROMOTE OFF_MS=%u LAB_PASS=%u FIRST_PROFILE=%u/%u/%u STRATEGY=%u RAM_ENABLE=1 UID=%04X%04X%04X LIVE=%u NVM_WRITES=0\r\n",off,unsigned(labPass),p.rate,p.start,p.gap,p.strategy,unsigned(labUid[0]),unsigned(labUid[1]),unsigned(labUid[2]),labLive);
    if(!labPass)continue;
    // labRun restores firmware state by design. Promote only the already
    // verified live session, with the actual read address and baud.
    plcBaud=labRate;activeSlave=labSlave;plc::gapOverrideUs=labActualReadGap;recoveryUsed=true;
    const char *error=probeAtRate(activeSlave,plcBaud);
    if(!error)error=validateSinglePinStart();
    uint16_t uid[3]{};
    if(!error&&(!readActiveUid(uid)||memcmp(uid,labUid,sizeof(uid))))error="!BRIDGE PLC_IDENTITY_UNVERIFIED";
    if(!error){
      ble::out.printf("# PLC_LAB_PROMOTE VERIFIED BAUD=%u ADDR=%02X RAM_RECOVERY=1 NVM_WRITES=0\r\n",plcBaud,unsigned(activeSlave&0xFE));
      return nullptr;
    }
    ble::out.printf("# PLC_LAB_PROMOTE HANDOFF_FAILED ERROR=%s\r\n",error+(*error=='!'?1:0));
    disarmNvm();coldStartVerified=false;plcBaud=oldRate;activeSlave=oldSlave;plc::gapOverrideUs=oldGap;
  }
  plcBaud=oldRate;activeSlave=oldSlave;plc::gapOverrideUs=oldGap;disarmNvm();coldStartVerified=false;recoveryUsed=true;
  return startCancelCheck()?"!BRIDGE PLC_START_CANCELLED":"!BRIDGE PLC_NO_VALID_FRAME";
}

static void labDump(unsigned id,unsigned offset){
  if(!labReady||id!=plc::labId||offset>plc::labEdgeCount){answer("!BRIDGE PLC_LAB_DUMP_INVALID");return;}
  unsigned end=min(unsigned(plc::labEdgeCount),offset+64);
  uint32_t hash=2166136261u;
  ble::out.printf("# LAB BLOCK %u %u %u %u\r\n",id,offset,end,unsigned(plc::labEdgeCount));
  for(unsigned i=offset;i<end;i++){
    auto &e=plc::labEdges[i];hash=(hash^e.cycles)*16777619u;hash=(hash^e.level)*16777619u;
    ble::out.printf("# E %u %lu %u\r\n",i,(unsigned long)e.cycles,unsigned(e.level));
  }
  ble::out.printf("# LAB HASH %08lX\r\n",(unsigned long)hash);answer("# LAB BLOCK END");
}
static void labMeta(unsigned id){
  if(!labReady||id!=plc::labId){answer("!BRIDGE PLC_LAB_META_INVALID");return;}
  for(unsigned i=0;i<plc::labFrameCount;i++){
    const auto &f=plc::labFrames[i];
    ble::out.printf("# F %u %lu %lu %lu %lu %u %u ",i,(unsigned long)f.begin,(unsigned long)f.tx,(unsigned long)f.release,(unsigned long)f.end,unsigned(f.rxCount),unsigned(f.initial));
    for(unsigned j=0;j<f.length;j++)ble::out.printf("%02X",unsigned(f.bytes[j]));ble::out.print("\r\n");
    ble::out.printf("# W %u %lu %lu %lu %lu\r\n",i,(unsigned long)f.wallBegin,(unsigned long)f.wallTx,(unsigned long)f.wallRelease,(unsigned long)f.wallEnd);
  }
  for(unsigned i=0;i<labReadCount;i++){
    const auto &r=labReads[i];
    ble::out.printf("# R %u %lu %lu %02X %02X %04X %02X %u %u %u %s\r\n",i,(unsigned long)r.begin,(unsigned long)r.end,unsigned(r.slave),unsigned(r.reg),unsigned(r.word),unsigned(r.crc),unsigned(r.edges),unsigned(r.initial),unsigned(r.echo),r.error?r.error:"CRC_OK");
  }
  answer("# LAB META END");
}

static uint32_t labCrc32(uint32_t crc,const char *s){
  while(*s){crc^=uint8_t(*s++);for(unsigned b=0;b<8;b++)crc=(crc>>1)^((crc&1)?0xEDB88320u:0u);}
  return crc;
}
static void labMetaPage(unsigned id,unsigned offset){
  const unsigned total=unsigned(plc::labFrameCount*2+labReadCount);
  if(!labReady||id!=plc::labId||offset>total){answer("!BRIDGE PLC_LAB_META_INVALID");return;}
  const unsigned end=offset+4<total?offset+4:total;
  char packet[1300];size_t used=0;
  int header=snprintf(packet,sizeof(packet),"# LAB META PAGE %u %u %u %u\r\n",id,offset,end,total);if(header<0||size_t(header)>=sizeof(packet)){answer("!BRIDGE PLC_LAB_META_FORMAT");return;}used=size_t(header);
  uint32_t crc=0xFFFFFFFFu;
  for(unsigned i=offset;i<end;i++){
    char row[256];int n=0;
    if(i<plc::labFrameCount*2){
      const unsigned j=i/2;const auto &f=plc::labFrames[j];
      if(i%2)n=snprintf(row,sizeof(row),"# W %u %lu %lu %lu %lu\n",j,(unsigned long)f.wallBegin,(unsigned long)f.wallTx,(unsigned long)f.wallRelease,(unsigned long)f.wallEnd);
      else{
        char hex[15]{};for(unsigned k=0;k<f.length&&k<7;k++)snprintf(hex+2*k,3,"%02X",unsigned(f.bytes[k]));
        n=snprintf(row,sizeof(row),"# F %u %lu %lu %lu %lu %u %u %s\n",j,(unsigned long)f.begin,(unsigned long)f.tx,(unsigned long)f.release,(unsigned long)f.end,unsigned(f.rxCount),unsigned(f.initial),hex);
      }
    }else{
      const unsigned j=i-unsigned(plc::labFrameCount*2);const auto &r=labReads[j];
      n=snprintf(row,sizeof(row),"# R %u %lu %lu %02X %02X %04X %02X %u %u %u %s\n",j,(unsigned long)r.begin,(unsigned long)r.end,unsigned(r.slave),unsigned(r.reg),unsigned(r.word),unsigned(r.crc),unsigned(r.edges),unsigned(r.initial),unsigned(r.echo),r.error?r.error:"CRC_OK");
    }
    if(n<0||size_t(n)>=sizeof(row)){answer("!BRIDGE PLC_LAB_META_FORMAT");return;}
    crc=labCrc32(crc,row);if(used+size_t(n)>=sizeof(packet)){answer("!BRIDGE PLC_LAB_META_FORMAT");return;}memcpy(packet+used,row,size_t(n));used+=size_t(n);
  }
  int tail=snprintf(packet+used,sizeof(packet)-used,"# LAB META CRC %08lX\r\n# LAB META PAGE END\r\n:\r\n",(unsigned long)(crc^0xFFFFFFFFu));
  if(tail<0||size_t(tail)>=sizeof(packet)-used){answer("!BRIDGE PLC_LAB_META_FORMAT");return;}
  used+=size_t(tail);delay(2);
  ble::out.beginBoundedUsb();ble::out.write(reinterpret_cast<const uint8_t*>(packet),used);ble::out.drainRecoveryUsb();ble::out.endBoundedUsb();
}


static void labLiveBatch(unsigned id,unsigned count,bool host=false){
  if(!(host?(labHostReady&&id==labHostId):(labReady&&id==plc::labId&&labPass&&labIdentity))||!plc::singlePin||i2cMode||nvmArmed||count<1||count>20){answer("!BRIDGE PLC_LAB_LIVE_INVALID");return;}
  disarmNvm();clearFirstProof();coldStartVerified=false;
  const unsigned slave=host?labHostSlave:labSlave, rate=host?labHostRate:labRate;
  const auto expected=host?labHostUid:labUid;
  const auto oldGap=plc::gapOverrideUs;plc::gapOverrideUs=host?labHostGap:labActualReadGap;
  uint16_t before[3]{},after[3]{};
  bool beforeValid=adaptiveReadUid(slave,rate,before);
  const bool sameBefore=beforeValid&&!memcmp(before,expected,sizeof(before));
  unsigned ok=0,bad=0,recovered=0,retryBad=0,crcErrors=0,noFrame=0,cfgErrors=0;
  if(sameBefore)for(unsigned k=0;k<count;k++){
    uint16_t afe=0,adc=0,cfg=0;
    const char *a=plc::readWord(0x1C,rate,afe,nullptr,slave),*b=plc::readWord(0x2A,rate,adc,nullptr,slave),*c=plc::readWord(0x06,rate,cfg,nullptr,slave);
    for(const char *e:{a,b,c})if(e){if(!strcmp(e,"!BRIDGE PLC_BAD_CRC"))++crcErrors;else ++noFrame;}
    if(!c&&!(cfg&4))++cfgErrors;
    if(!a&&!b&&!c&&(cfg&4))++ok;else {++bad;delay(2);const char *ra=plc::readWord(0x1C,rate,afe,nullptr,slave),*rb=plc::readWord(0x2A,rate,adc,nullptr,slave),*rc=plc::readWord(0x06,rate,cfg,nullptr,slave);if(!ra&&!rb&&!rc&&(cfg&4))++recovered;else ++retryBad;}
    delay(10);
  }
  bool afterValid=adaptiveReadUid(slave,rate,after);
  const bool sameAfter=afterValid&&!memcmp(after,expected,sizeof(after));
  const bool changed=(beforeValid&&!sameBefore)||(afterValid&&!sameAfter);
  plc::gapOverrideUs=oldGap;
  if(host&&(!sameBefore||!sameAfter))labHostReady=false;
  char line[380];snprintf(line,sizeof(line),"# LAB LIVE ID=%u COUNT=%u OK=%u BAD=%u UID_OK=%u UID=%04X%04X%04X RECOVERED=%u RETRY_BAD=%u UID_CHANGED=%u BEFORE_VALID=%u AFTER_VALID=%u CRC_ERRORS=%u NO_FRAME=%u CFG_ERRORS=%u NVM_WRITES=0",id,count,ok,bad,unsigned(sameBefore&&sameAfter),unsigned(after[0]),unsigned(after[1]),unsigned(after[2]),recovered,retryBad,unsigned(changed),unsigned(beforeValid),unsigned(afterValid),crcErrors,noFrame,cfgErrors);answer(line);
}

static void labHostCheck(){
  if(!plc::singlePin||i2cMode||nvmArmed){disarmNvm();clearFirstProof();coldStartVerified=false;answer("!BRIDGE PLC_LAB_HOSTCHECK_INVALID");return;}
  uint16_t uid[3]{},again[3]{},afe=0,adc=0,cfg=0;
  const bool proof=coldStartVerified&&coldStartAddress==activeSlave;
  const bool blank=firstPending&&firstIdentity();
  const bool reads=readActiveUid(uid)&&readActiveUid(again)&&!memcmp(uid,again,sizeof(uid))&&
    !plc::readWord(0x1C,plcBaud,afe,nullptr,activeSlave)&&
    !plc::readWord(0x2A,plcBaud,adc,nullptr,activeSlave)&&
    !plc::readWord(0x06,plcBaud,cfg,nullptr,activeSlave)&&(cfg&4);
  const bool normalOk=proof&&reads&&!memcmp(uid,coldStartUid,sizeof(uid));
  const bool blankOk=blank&&reads&&afe==0&&adc==0&&!memcmp(uid,firstUid,sizeof(uid));
  labHostReady=normalOk; ++labHostId;labHostRate=plcBaud;labHostSlave=activeSlave;labHostGap=plc::gapOverrideUs;memcpy(labHostUid,uid,sizeof(uid));
  disarmNvm();clearFirstProof();coldStartVerified=false;
  char line[270];snprintf(line,sizeof(line),"# LAB HOSTCHECK NORMAL=%u BLANK=%u UID_OK=%u UID=%04X%04X%04X BAUD=%u AFE=%04X ADC=%04X CFG=%04X READ_GAP_US=%d HOST_ID=%u NVM_WRITES=0",unsigned(normalOk),unsigned(blankOk),unsigned(reads),unsigned(uid[0]),unsigned(uid[1]),unsigned(uid[2]),plcBaud,unsigned(afe),unsigned(adc),unsigned(cfg),plc::gapOverrideUs,labHostId);answer(line);
}

static bool labCommand(const char *command){
  if(strncmp(command,"PLC LAB ",8))return false;
  unsigned rate,start,gap,off,form,ram,hold,tap,id,offset,strategy;int readGap;char extra;
  if(!strcmp(command,"PLC LAB HOSTCHECK"))labHostCheck();
  else if(sscanf(command,"PLC LAB RUNX %u %u %u %u %u %u %u %u %u %d %c",&rate,&start,&gap,&off,&form,&ram,&hold,&tap,&strategy,&readGap,&extra)==10)labRun(rate,start,gap,off,form,ram,hold,tap,strategy,false,readGap);
  else if(sscanf(command,"PLC LAB HOSTLIVE %u %u %c",&id,&offset,&extra)==2)labLiveBatch(id,offset,true);
  else if(sscanf(command,"PLC LAB LIVE %u %u %c",&id,&offset,&extra)==2)labLiveBatch(id,offset);
  else if(sscanf(command,"PLC LAB RUN %u %u %u %u %u %u %u %u %u %c",&rate,&start,&gap,&off,&form,&ram,&hold,&tap,&strategy,&extra)==9)labRun(rate,start,gap,off,form,ram,hold,tap,strategy);
  else if(sscanf(command,"PLC LAB RUN %u %u %u %u %u %u %u %u %c",&rate,&start,&gap,&off,&form,&ram,&hold,&tap,&extra)==8)labRun(rate,start,gap,off,form,ram,hold,tap);
  else if(sscanf(command,"PLC LAB DUMP %u %u %c",&id,&offset,&extra)==2)labDump(id,offset);
  else if(sscanf(command,"PLC LAB PAGE %u %u %c",&id,&offset,&extra)==2)labMetaPage(id,offset);
  else if(sscanf(command,"PLC LAB META %u %c",&id,&extra)==1)labMeta(id);
  else answer("!BRIDGE PLC_LAB_UNKNOWN");
  return true;
}
