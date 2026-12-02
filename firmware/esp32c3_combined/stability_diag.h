#pragma once
// Explicit, isolated PLC stability diagnostics. No NVM access, no generic writes.
// The only optional volatile writes are the existing cold-start cookies and
// whitelisted 0x6C05 RAM access, requested by the operator via COLD.
namespace stability {
static bool active=false,identified=false,faulted=false,cancelled=false;
static unsigned rate=100000;static uint8_t slave=0x6D;
static uint16_t uid[3]{};
static bool savedSingle=false;
static int savedGap=-1;static unsigned savedDelay=500,savedOff=100;
struct Sample{uint32_t ms,us;uint16_t word;uint8_t reg,edges,initial,echo,result;};
static constexpr unsigned MAX=1300;
static Sample samples[MAX];static unsigned used=0;static uint32_t phaseAt=0;
static Sample fault{};static bool faultValid=false;
static uint32_t faultCycles[80]{};static bool faultHigh[80]{};
static unsigned faultRate=0,faultSlave=0;static int faultGap=0;
static uint8_t status(const char *e){return !e?0:strstr(e,"BAD_CRC")?2:1;}
static bool stop(){
 while(Serial.available()){int c=Serial.read();if(c=='!')cancelled=true;}
 return cancelled;
}
static void pause(unsigned ms){uint32_t t=millis();while(millis()-t<ms&&!stop())delay(1);}
static void resetSamples(){used=0;phaseAt=millis();cancelled=false;}
static bool read(uint8_t reg,uint16_t &word,bool record=true,bool capture=false){
 size_t n=0;bool initial=false;uint8_t echo=0;word=0;
 uint32_t at=millis()-phaseAt,t=micros();
 const char *e=plc::readWord(reg,rate,word,nullptr,slave,&n,&initial,&echo);
 Sample s{at,micros()-t,word,reg,uint8_t(n),uint8_t(initial),echo,status(e)};
 if(record&&used<MAX)samples[used++]=s;
 if(e&&capture&&!faultValid){
  fault=s;faultValid=true;faultRate=rate;faultSlave=slave;faultGap=plc::gapOverrideUs;
  for(unsigned i=0;i<n;i++){faultCycles[i]=plc::lastEdgeCycles[i];faultHigh[i]=plc::lastEdgeHigh[i];}
 }
 return !e;
}
static bool identity(uint16_t (&out)[3],bool record=true,bool capture=false){
 constexpr uint8_t regs[]={0x38,0x52,0x50};uint16_t repeat[3]{};
 for(unsigned i=0;i<3;i++)if(!read(regs[i],out[i],record,capture))return false;
 if(!recovery::validUid(out))return false;
 for(unsigned i=0;i<3;i++)if(!read(regs[i],repeat[i],record,capture))return false;
 return !memcmp(out,repeat,sizeof(out));
}
static void line(const char *s){Serial.println(s);Serial.flush();}
static void result(const char *s){Serial.printf("# DIAG %s\r\n:\r\n",s);Serial.flush();}
static void reportSample(const Sample &s,unsigned i){
 Serial.printf("# S %u %lu %lu %02X %04X %u %u %u %u\r\n",i,(unsigned long)s.ms,(unsigned long)s.us,unsigned(s.reg),unsigned(s.word),unsigned(s.edges),unsigned(s.initial),unsigned(s.echo),unsigned(s.result));Serial.flush();
}
static void uidLine(){Serial.printf("# UID %04X%04X%04X RATE=%u ADDR=%02X CPU_HZ=%lu GPIO=%u\r\n",unsigned(uid[0]),unsigned(uid[1]),unsigned(uid[2]),rate,unsigned(slave&0xFE),(unsigned long)esp_clk_cpu_freq(),unsigned(plc::singlePin?plc::Tx:plc::Rx));Serial.flush();}
static bool accept(uint16_t (&candidate)[3]){
 if(identified&&memcmp(uid,candidate,sizeof(uid))){faulted=true;line("# DIAG UID_CHANGED");return false;}
 memcpy(uid,candidate,sizeof(uid));identified=true;uidLine();return true;
}
static void find(){
 resetSamples();faultValid=false;const unsigned oldRate=rate;const uint8_t oldSlave=slave;
 constexpr unsigned rates[]={100000,125000,187500,25000,50000,150000,200000};
 for(unsigned r:rates)for(uint8_t a:{uint8_t(0x6D),uint8_t(0x7D)}){
  if(stop()){rate=oldRate;slave=oldSlave;result("CANCELLED");return;}
  rate=r;slave=a;uint16_t u[3]{};
  bool ok=identity(u,true,true);
  Serial.printf("# FIND RATE=%u ADDR=%02X UID_OK=%u SAMPLE_COUNT=%u\r\n",r,unsigned(a&0xFE),unsigned(ok),used);Serial.flush();
  if(ok){if(accept(u)){faultValid=false;result("FOUND");}else result("UID_CHANGED");return;}
 }
 rate=oldRate;slave=oldSlave;result("NOT_FOUND");
}
static void cold(bool adaptive){
 resetSamples();if(!identified)faultValid=false;plc::gapOverrideUs=-1;
 rate=adaptive?125000:100000;slave=0x6D;
 if(adaptive){
  plc::startupDelayUs=1500;plc::gapOverrideUs=50;plc::powerOffMs=100;
  plc::powerOffBeforeStart();
  recovery::fixedBroadcast(0xAC,0x2B42,rate,true);
  recovery::fixedBroadcast(0x0E,0x5CFD,rate,false);
  recovery::fixedBroadcast(0x06,0x6C05,rate,false);
  plc::gapOverrideUs=0;
 }else{
  plc::startupDelayUs=500;plc::powerOffMs=100;
  plc::enableAccess(rate,true,false,slave);
 }
 uint16_t candidate[3]{};bool ok=identity(candidate,true,true);
 if(ok&&(!identified||!memcmp(uid,candidate,sizeof(uid)))){
  uint16_t period=0;ok=read(0x0E,period,true,true);
  if(ok&&period==0x5CFD){plc::writeWord(0x0E,0x0001,rate,false,false,slave);ok=read(0x0E,period,true,true)&&period==1;if(ok)plc::writeWord(0x22,0x8B93,rate,false,false,slave);}
 }
 plc::gapOverrideUs=savedGap;plc::startupDelayUs=savedDelay;plc::powerOffMs=savedOff;
 if(ok&&accept(candidate)){faultValid=false;result("COLD_OK");return;}
 if(identified)faulted=true;
 result("COLD_FAILED");
}
struct Phase{const char *name;unsigned duration,interval;int gap;bool multi;};
static constexpr Phase phases[]={
 {"IDLE",30000,0,-1,false},{"ADC",60000,250,-1,false},
 {"I50",10000,50,-1,false},{"I100",10000,100,-1,false},
 {"I250",10000,250,-1,false},{"I500",10000,500,-1,false},
 {"I1000",10000,1000,-1,false},{"G500",10000,250,500,false},
 {"G1000",10000,250,1000,false},{"G3500",10000,250,3500,false},
 {"G7000",10000,250,7000,false},{"LIVE",60000,250,-1,true}
};
static void run(const Phase &p){
 resetSamples();plc::gapOverrideUs=p.gap;
 uint16_t startUid[3]{},endUid[3]{},word=0;bool ok=identity(startUid,true,true)&&!memcmp(uid,startUid,sizeof(uid));
 constexpr uint8_t regs[]={0x2A,0x30,0x2A,0x2E,0x2A,0x28,0x2A,0x26,0x2A,0x04,0x06,0x0E};
 unsigned idx=0;uint32_t start=millis();
 if(ok&&p.interval==0){pause(p.duration);if(!cancelled)ok=read(0x2A,word,true,true);}
 else while(ok&&!stop()&&millis()-start<p.duration&&used<MAX-10){
  uint32_t t=millis();ok=read(p.multi?regs[idx++%(sizeof(regs)/sizeof(regs[0]))]:0x2A,word,true,true);
  if(ok){unsigned elapsed=millis()-t;if(elapsed<p.interval)pause(p.interval-elapsed);}
 }
 if(ok&&!cancelled)ok=identity(endUid,true,true)&&!memcmp(uid,endUid,sizeof(uid));
 plc::gapOverrideUs=savedGap;
 if(!ok)faulted=true;
 Serial.printf("# PHASE %s SAMPLES=%u ELAPSED_MS=%lu GAP_US=%d STATUS=%s\r\n",p.name,used,(unsigned long)(millis()-start),p.gap,cancelled?"CANCELLED":ok?"OK":"FAILED");Serial.flush();
 result(cancelled?"CANCELLED":ok?"PASS":"FAILED");
}
static void probe(){
 resetSamples(); // raw first fault remains immutable
 const unsigned previousRate=rate;const uint8_t previousSlave=slave;
 constexpr uint8_t regs[]={0x38,0x52,0x50,0x04,0x06,0x08,0x0A,0x0E,0x1C,0x26,0x2A,0x46};
 for(unsigned r:{previousRate,100000u,125000u,187500u,25000u})for(uint8_t a:{previousSlave,uint8_t(previousSlave==0x6D?0x7D:0x6D)}){
  if(stop())break;
  rate=r;slave=a;unsigned first=used;uint16_t w=0,u[3]{};
  bool same=identity(u)&&(!identified||!memcmp(uid,u,sizeof(uid)));
  for(uint8_t reg:regs)read(reg,w);
  Serial.printf("# PROBE RATE=%u ADDR=%02X SAME_UID=%u FIRST=%u COUNT=%u\r\n",r,unsigned(a&0xFE),unsigned(same),first,used-first);Serial.flush();
 }
 rate=previousRate;slave=previousSlave;result("PROBE_DONE");
}
static void begin(bool split){
 savedSingle=plc::singlePin;savedGap=plc::gapOverrideUs;savedDelay=plc::startupDelayUs;savedOff=plc::powerOffMs;
 active=true;identified=false;faulted=false;faultValid=false;cancelled=false;used=0;
 plc::singlePin=!split;plc::configurePins();plc::gapOverrideUs=-1;
 result("BEGIN NO_NVM VDD_NOT_MEASURED COLD_VOLATILE_ONLY");
}
static bool command(const char *cmd){
 if(!active)return false;
 if(!strcmp(cmd,"DIAG END")){
  plc::gapOverrideUs=savedGap;plc::startupDelayUs=savedDelay;plc::powerOffMs=savedOff;
  plc::singlePin=savedSingle;plc::configurePins();active=false;result("END");return true;
 }
 if(!strcmp(cmd,"DIAG FAULT")){
  if(faultValid){
   Serial.printf("# FAULT RATE=%u ADDR=%02X GAP_US=%d CPU_HZ=%lu\r\n",faultRate,faultSlave&0xFE,faultGap,(unsigned long)esp_clk_cpu_freq());Serial.flush();reportSample(fault,0);
   for(unsigned i=0;i<fault.edges;i++){Serial.printf("# EDGE %u %lu %u\r\n",i,(unsigned long)faultCycles[i],unsigned(faultHigh[i]));Serial.flush();}
  }
  result(faultValid?"FAULT_SAVED":"NO_FAULT");return true;
 }
 unsigned offset=0;
 if(sscanf(cmd,"DIAG DUMP %u",&offset)==1&&offset<=used){
  for(unsigned i=offset;i<used&&i<offset+12;i++)reportSample(samples[i],i);
  Serial.printf("# COUNT %u\r\n",used);Serial.flush();result("DUMP");return true;
 }
 if(!strcmp(cmd,"DIAG PROBE")){probe();return true;}
 if(faulted){result("BLOCKED_FIRST_FAILURE");return true;}
 if(!strcmp(cmd,"DIAG FIND")){find();return true;}
 if(!strcmp(cmd,"DIAG COLD NORMAL")){cold(false);return true;}
 if(!strcmp(cmd,"DIAG COLD ADAPTIVE")){cold(true);return true;}
 if(!identified){result("BLOCKED_NO_UID");return true;}
 if(!strcmp(cmd,"DIAG SAMPLE")){
  resetSamples();uint16_t w=0;bool ok=read(0x2A,w,true,true);if(!ok)faulted=true;
  result(ok?"PASS":"FAILED");return true;
 }
 for(const auto &p:phases)if(!strncmp(cmd,"DIAG RUN ",9)&&!strcmp(cmd+9,p.name)){run(p);return true;}
 result("BLOCKED_DIAGNOSTIC_ACTIVE");return true;
}
} // namespace stability
