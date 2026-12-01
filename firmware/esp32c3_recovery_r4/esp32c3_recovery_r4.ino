/*
 ELMOS E703.11 Recovery Lab R4 / ESP32-C3 SuperMini.
 WARNING: EXPERIMENTAL TROUBLESHOOTING ONLY — NOT FOR NORMAL USE.
 Experimental startup sequences and volatile RAM writes can leave the SSC
 inaccessible or potentially damage it. Use only expendable test hardware.
 Never use for production, calibration or routine operation. No NVM programming
 or NVM unlock is implemented; this does not guarantee safety or recovery.
 Native USB CDC 115200. GPIO4 single-wire through suitable AODO interface;
 GPIO10 controls wired load switch. SPLIT only if separate transceiver wired.
 Based on existing v0.17 PLC transport. Do not use on production sensors.
*/
#include <Arduino.h>
#include "plc_read.h"
#if !defined(CONFIG_IDF_TARGET_ESP32C3)
#error "Select ESP32C3 Dev Module"
#endif
static constexpr const char *VERSION="0.18-R4";
static constexpr unsigned rates[]={187500,100000,25000,50000,125000,150000,200000};
static constexpr uint8_t slaves[]={0x6D,0x7D};
static constexpr uint16_t modes[]={0x6C04,0x6C05,0x6C06};
struct Trial {unsigned rate,off,delay,gap,readGap;uint8_t form;uint16_t cfg;uint8_t order;};
static unsigned trials=0,frames=0,crcErrors=0,edgeFrames=0;
static bool running=false,stopRequested=false,found=false;
static uint8_t foundSlave=0;
static unsigned foundRate=0;
static uint16_t foundUid[3]{};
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
    Serial.printf("READ trial=%u rate=%u addr=%02X reg=%02X result=%s word=%04X crc=%02X edges=%u initial=%u echo=%u\n",trials,rate,unsigned(slave&0xFE),unsigned(reg),e?e:"CRC_OK",unsigned(word),unsigned(checksum),unsigned(edges),unsigned(initial),unsigned(echo));
    if(e&&edges){
      Serial.print("EDGES cpu_cycles=");
      for(size_t i=0;i<plc::lastCount;i++)Serial.printf("%s%lu:%u",i?",":"",(unsigned long)plc::lastEdgeCycles[i],unsigned(plc::lastEdgeHigh[i]));
      Serial.println();
    }
  }
  return !e;
}
static bool identity(uint8_t slave,unsigned rate){
  uint16_t a[3]{},b[3]{},afe=0;
  // Probe identity independently of AFE. AFE=0 must never veto a UID.
  bool afeOk=readLogged(slave,rate,0x1C,afe);
  bool ok=true;
  constexpr uint8_t regs[]={0x38,0x52,0x50};
  for(unsigned i=0;i<3;i++)if(!readLogged(slave,rate,regs[i],a[i]))ok=false;
  if(!ok||!validUid(a)){
    if(afeOk)Serial.println("CLASS CRC_VALID_IDENTITY_UNCONFIRMED");
    return false;
  }
  for(unsigned i=0;i<3;i++)if(!readLogged(slave,rate,regs[i],b[i]))return false;
  if(memcmp(a,b,sizeof(a))!=0)return false;
  found=true;foundSlave=slave;foundRate=rate;memcpy(foundUid,a,sizeof(a));
  Serial.printf("RECOVERED UID=%04X%04X%04X rate=%u addr=%02X afe=%04X afe_bit11=%u\n",unsigned(a[0]),unsigned(a[1]),unsigned(a[2]),rate,unsigned(slave&0xFE),unsigned(afe),unsigned(afeOk&&((afe&0x0800)!=0)));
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
static void snapshot(){
  if(!found){Serial.println("SNAPSHOT NO_VERIFIED_UID");return;}
  plc::gapOverrideUs=3500;
  uint16_t u[3]{};
  constexpr uint8_t ids[]={0x38,0x52,0x50};
  for(unsigned i=0;i<3;i++)if(!readLogged(foundSlave,foundRate,ids[i],u[i])){Serial.println("SNAPSHOT UID_READ_FAILED");return;}
  if(memcmp(u,foundUid,sizeof(u))!=0){Serial.println("SNAPSHOT UID_MISMATCH");return;}
  constexpr uint8_t registers[]={0x00,0x02,0x04,0x06,0x08,0x0A,0x0E,0x1C,0x1E,0x26,0x28,0x2A,0x30,0x36,0x46};
  for(uint8_t reg:registers){uint16_t v;readLogged(foundSlave,foundRate,reg,v);}
  uint16_t w[64]{};
  for(unsigned i=0;i<64;i++){
    if(!nvmReadWord(i,w[i])){Serial.printf("NVM_READ_FAILED index=%u\n",i);return;}
    Serial.printf("NVM index=%u word=%04X\n",i,unsigned(w[i]));
  }
  const uint16_t c16=nvmCrc(w,63*16,16,0xFFFF,0x8005),c8=nvmCrc(w,15*16+8,8,0xFF,7);
  bool crc16=c16==w[63],crc8=c8==(w[15]>>8),uidMatch=w[0]==foundUid[2]&&w[1]==foundUid[1];
  Serial.printf("NVM_RESULT words=64 crc16=%04X stored=%04X crc16_ok=%u crc8_ok=%u uid_match=%u\n",unsigned(c16),unsigned(w[63]),unsigned(crc16),unsigned(crc8),unsigned(uidMatch));
}
static bool cancelCheck(){
  while(Serial.available()){char c=char(Serial.read());if(c=='!')stopRequested=true;}
  return stopRequested;
}
static bool attempt(const Trial &t){
  if(cancelCheck())return false;
  ++trials;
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
  Serial.printf("TRIAL n=%u rate=%u off_ms=%u startup_us=%u gap_us=%u read_gap_us=%u form=%u cfg=%04X order=%u sequence_us=%lu first_probe_us=%lu first_addr=%02X first_result=%s first_word=%04X first_edges=%u\n",trials,t.rate,t.off,t.delay,t.gap,t.readGap,unsigned(t.form),unsigned(t.cfg),unsigned(t.order),(unsigned long)elapsed,(unsigned long)firstUs,unsigned(preferred&0xFE),firstError?firstError:"CRC_OK",unsigned(first),unsigned(firstEdges));
  if(firstError&&firstEdges){Serial.print("FIRST_EDGES cpu_cycles=");for(size_t i=0;i<plc::lastCount;i++)Serial.printf("%s%lu:%u",i?",":"",(unsigned long)plc::lastEdgeCycles[i],unsigned(plc::lastEdgeHigh[i]));Serial.println();}
  // A successful cookie or RAM enable must be verified with two UID reads.
  if(identity(preferred,t.rate)||identity(preferred==0x6D?0x7D:0x6D,t.rate))return true;
  delay(1);
  return false;
}
static bool scan(){
  // First try without disturbing the sensor, then prioritize known sequences.
  Serial.println("PHASE current-access");
  plc::gapOverrideUs=3500;
  for(unsigned rate:rates)for(uint8_t addr:slaves){
    if(cancelCheck())return false;
    if(identity(addr,rate))return true;
  }
  Serial.println("PHASE legacy-and-field-cfg");
  for(unsigned rate:rates)for(uint16_t cfg:modes){
    if(cancelCheck())return false;
    if(attempt({rate,100,500,10*(1000000/rate),3500,0,cfg,0}))return true;
  }
  Serial.println("PHASE timing-grid");
  constexpr unsigned starts[]={0,100,250,500,1000,1500,2000,3000};
  constexpr unsigned gaps[]={0,20,50,100,200,400};
  // All combinations at the three observed rates, plus other exploratory rates.
  for(unsigned rate:rates)for(unsigned d:starts)for(unsigned g:gaps)for(uint16_t cfg:modes){
    if(cancelCheck())return false;
    if(attempt({rate,100,d,g,0,0,cfg,0}))return true;
  }
  Serial.println("PHASE address-and-order");
  for(unsigned rate:rates)for(uint8_t form:{uint8_t(0),uint8_t(1),uint8_t(2)})for(uint8_t order:{uint8_t(0),uint8_t(1),uint8_t(2)})for(uint16_t cfg:modes)for(unsigned d:{100u,500u,1000u}){
    if(cancelCheck())return false;
    if(attempt({rate,100,d,50,0,form,cfg,order}))return true;
  }
  Serial.println("PHASE cookie-only");
  for(unsigned rate:rates)for(uint8_t form:{uint8_t(0),uint8_t(1),uint8_t(2)})for(unsigned d:starts){
    if(cancelCheck())return false;
    if(attempt({rate,100,d,50,0,form,0,0}))return true;
  }
  Serial.println("PHASE long-discharge");
  for(unsigned off:{500u,1500u,3000u})for(unsigned rate:{187500u,100000u,25000u})for(unsigned d:{100u,500u,1000u})for(uint16_t cfg:modes){
    if(cancelCheck())return false;
    if(attempt({rate,off,d,50,0,0,cfg,0}))return true;
  }
  return false;
}
static void run(bool split){
  if(found){Serial.println("ALREADY_RECOVERED; keeping session; use SNAPSHOT or reset ESP deliberately");return;}
  running=true;stopRequested=false;trials=frames=crcErrors=edgeFrames=0;
  plc::singlePin=!split;plc::configurePins();
  Serial.printf("BEGIN R4 version=%s io=%s cpu_hz=%lu NVM_PROGRAMMING=DISABLED VDD_PHYSICAL_MEASUREMENT=NONE\n",VERSION,split?"SPLIT":"GPIO4",(unsigned long)esp_clk_cpu_freq());
  Serial.println("WARNING TROUBLESHOOTING_ONLY: Experimental recovery may render SSC inaccessible or damage it. Never use on production sensors.");
  bool ok=scan();
  if(ok){Serial.println("PHASE snapshot; no further resets");snapshot();}
  Serial.printf("END result=%s trials=%u crc_valid_reads=%u crc_errors=%u reads_with_edges=%u\n",ok?"UID_RECOVERED":stopRequested?"CANCELLED":"NO_VERIFIED_UID",trials,frames,crcErrors,edgeFrames);
  running=false;
}
void setup(){plc::configurePins();Serial.begin(115200);}
void loop(){
  while(Serial.available()){
    char c=char(Serial.read());
    if(c=='\n'||c=='\r'){
      if(!lineLen)continue;
      line[lineLen]=0;lineLen=0;
      if(!strcmp(line,"RECOVERY START"))run(false);
      else if(!strcmp(line,"RECOVERY START SPLIT"))run(true);
      else if(!strcmp(line,"SNAPSHOT"))snapshot();
      else if(!strcmp(line,"VERSION")||!strcmp(line,".VERSION"))Serial.println("ELMOS ESP32-C3 Recovery Lab 0.18-R4 NVM_PROGRAMMING=DISABLED TROUBLESHOOTING_ONLY");
      else Serial.println("COMMANDS RECOVERY START | RECOVERY START SPLIT | SNAPSHOT | VERSION");
    }else if(lineLen<sizeof(line)-1)line[lineLen++]=c;
  }
  delay(1);
}
