#pragma once
#include <NimBLEDevice.h>
#include <Preferences.h>
#include <esp_random.h>
#include <atomic>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
namespace ble {
constexpr char SERVICE[]="6e400001-b5a3-f393-e0a9-e50e24dcca9e";
constexpr char RX[]="6e400002-b5a3-f393-e0a9-e50e24dcca9e";
constexpr char TX[]="6e400003-b5a3-f393-e0a9-e50e24dcca9e";
constexpr uint16_t NONE=0xffff;
struct Packet {uint16_t peer; uint8_t size; uint8_t bytes[20];};
static QueueHandle_t queue=nullptr;
static NimBLEServer* server=nullptr;
static NimBLECharacteristic* tx=nullptr;
static std::atomic<uint16_t> peer{NONE};
static std::atomic<bool> lost{false};
static uint32_t pin=0;
static bool requirePin=false;
static char alias[17]="ESP32_Elmos";
static char hardwareId[13]="";
static bool enabled=true;
static char deviceName[30]="-";
static const char* initStatus="NOT_STARTED";
static bool owner=false;
static bool route=false;
static uint16_t routePeer=NONE;
static char line[96]; static size_t length=0; static bool discard=false;
static uint32_t lastUsb=0;
class Reply:public Print{
 public:
  uint8_t data[16384]; size_t used=0; bool overflow=false;
  // Only explicit R5 search uses bounded USB queuing. Other commands are unchanged.
  bool boundedUsb=false, boundedFailed=false;
  unsigned long boundedFailures=0, boundedBytes=0;
  void beginBoundedUsb(){boundedUsb=true;boundedFailed=false;}
  void endBoundedUsb(){boundedUsb=false;}
  size_t boundedWrite(const uint8_t* p,size_t n){
    if(boundedFailed)return 0;
    size_t sent=0;const uint32_t started=millis();
    while(sent<n&&uint32_t(millis()-started)<500){
      const int room=Serial.availableForWrite();
      if(room<=0){delay(1);continue;}
      size_t chunk=n-sent;if(chunk>64)chunk=64;if(chunk>size_t(room))chunk=size_t(room);
      const size_t actual=Serial.write(p+sent,chunk);
      if(actual>chunk){boundedFailed=true;return sent;}
      sent+=actual;if(actual==0)delay(1);
    }
    if(sent!=n){boundedFailed=true;++boundedFailures;}boundedBytes+=sent;
    return sent;
  }
  size_t write(uint8_t v) override {return write(&v,1);}
  size_t write(const uint8_t* p,size_t n) override {
    if(!route)return boundedUsb?boundedWrite(p,n):Serial.write(p,n);
    if(n>sizeof(data)-used){overflow=true;return n;}
    memcpy(data+used,p,n);used+=n;return n;
  }
  // ESP32-C3 HWCDC::flush has a driver TX inactivity timeout (100 ms default).
  // Call only between complete PLC profiles, never in a timing-critical section.
  void drainRecoveryUsb(){if(!route&&boundedUsb&&!boundedFailed)Serial.flush();}
  void flush(){if(!route&&!boundedUsb)Serial.flush();}
  void beginReply(uint16_t h){route=true;routePeer=h;used=0;overflow=false;}
  void finish(){
    if(overflow){const char* e="!BRIDGE BLE_REPLY_OVERFLOW\r\n:\r\n";used=strlen(e);memcpy(data,e,used);}
    // Use the negotiated ATT payload, not the legacy fixed 20-byte limit.
    // Keep 20-byte RX writes for backward-compatible encrypted browser commands.
    const uint16_t mtu=server->getPeerMTU(routePeer);
    const size_t payload=mtu>23?min(size_t(244),size_t(mtu-3)):size_t(20);
    for(size_t i=0;i<used&&peer.load()==routePeer;){
      const size_t count=min(payload,used-i);
      bool sent=false;
      // Retry only a failed local notification submission, never a chip command.
      for(unsigned attempt=0;attempt<6&&peer.load()==routePeer;attempt++){
        if(tx->notify(data+i,count,routePeer)){sent=true;break;}
        delay(6);
      }
      if(!sent){if(peer.load()==routePeer)server->disconnect(routePeer);break;}
      i+=count;
      if(i<used)delay(4);
    }
    route=false;used=0;
  }
};
static Reply out;
class ServerCallbacks:public NimBLEServerCallbacks{
 void onConnect(NimBLEServer* s,NimBLEConnInfo& c) override {
   uint16_t expected=NONE;
   if(!peer.compare_exchange_strong(expected,c.getConnHandle()))s->disconnect(c.getConnHandle());
   else s->updateConnParams(c.getConnHandle(),12,24,0,400); // request 15–30 ms; central may reject
 }
 void onDisconnect(NimBLEServer*,NimBLEConnInfo& c,int) override {
   uint16_t expected=c.getConnHandle();
   if(peer.compare_exchange_strong(expected,NONE))lost.store(true);
 }
 uint32_t onPassKeyDisplay() override{return pin;}
 void onAuthenticationComplete(NimBLEConnInfo& c) override{
   if(!c.isEncrypted()||(requirePin&&!c.isAuthenticated()))server->disconnect(c.getConnHandle());
 }
};
class RxCallbacks:public NimBLECharacteristicCallbacks{
 void onWrite(NimBLECharacteristic* ch,NimBLEConnInfo& c) override{
   if(c.getConnHandle()!=peer.load()||!c.isEncrypted()||(requirePin&&!c.isAuthenticated()))return;
   const auto v=ch->getValue(); Packet p{};p.peer=c.getConnHandle();
   if(v.size()==0||v.size()>sizeof(p.bytes)){server->disconnect(p.peer);return;}
   p.size=v.size();memcpy(p.bytes,v.data(),p.size);
   if(xQueueSend(queue,&p,0)!=pdTRUE)server->disconnect(p.peer);
 }
};
static ServerCallbacks serverCallbacks;static RxCallbacks rxCallbacks;
static bool validAlias(const char* v){
  size_t n=strlen(v);if(n<1||n>16)return false;
  for(size_t i=0;i<n;i++){const char c=v[i];if(!((c>='A'&&c<='Z')||(c>='a'&&c<='z')||(c>='0'&&c<='9')||c=='-'||c=='_'))return false;}
  return true;
}
static bool validPin(const char* v){if(strlen(v)!=6)return false;for(unsigned i=0;i<6;i++)if(v[i]<'0'||v[i]>'9')return false;return true;}
static bool saveConfig(const char* a,const char* p){
  char previous[7];if(!strcmp(p,"KEEP")){if(!requirePin)return false;snprintf(previous,sizeof(previous),"%06lu",(unsigned long)pin);p=previous;}
  if(!validAlias(a)||(!validPin(p)&&strcmp(p,"OFF")))return false;
  char record[32];snprintf(record,sizeof(record),"%s %s",a,p);
  Preferences prefs;if(!prefs.begin("elmos-ble",false))return false;
  const bool ok=prefs.putString("config35",record)==strlen(record);prefs.end();return ok;
}
static void setup(){
  snprintf(hardwareId,sizeof(hardwareId),"%012llX",(unsigned long long)(ESP.getEfuseMac()&0xFFFFFFFFFFFFULL));
  Preferences prefs; if(!prefs.begin("elmos-ble",false)){initStatus="NVS_OPEN_FAILED";return;}
  enabled=prefs.getBool("enabled",true);
  // Default: no PIN. Preserve explicitly saved V0.34 settings when upgrading.
  String record=prefs.getString("config35","");if(!record.length())record=prefs.getString("config34","");
  if(record.length()){
    char a[17]{},p[7]{},extra[2]{};
    if(sscanf(record.c_str(),"%16s %6s %1s",a,p,extra)!=2||!validAlias(a)||(!validPin(p)&&strcmp(p,"OFF"))){prefs.end();initStatus="CONFIG_INVALID";return;}
    strcpy(alias,a);requirePin=strcmp(p,"OFF")!=0;if(requirePin)pin=strtoul(p,nullptr,10);
  }
  const String securityKey=requirePin?String(pin):String("OFF");
  const bool securityChanged=prefs.getString("bond36","")!=securityKey;
  prefs.end();snprintf(deviceName,sizeof(deviceName),"%s_%s",alias,hardwareId);if(!enabled){initStatus="DISABLED";return;}
  queue=xQueueCreate(24,sizeof(Packet));if(!queue){initStatus="QUEUE_FAILED";return;}
  NimBLEDevice::init(deviceName);
  NimBLEDevice::setMTU(247);
  if(securityChanged){NimBLEDevice::deleteAllBonds();Preferences p;if(p.begin("elmos-ble",false)){p.putString("bond36",securityKey);p.end();}}
  NimBLEDevice::setSecurityAuth(true,requirePin,true);
  NimBLEDevice::setSecurityIOCap(requirePin?BLE_HS_IO_DISPLAY_ONLY:BLE_HS_IO_NO_INPUT_OUTPUT);
  if(requirePin)NimBLEDevice::setSecurityPasskey(pin);
  server=NimBLEDevice::createServer();server->setCallbacks(&serverCallbacks);
  auto* service=server->createService(SERVICE);
  auto* rx=service->createCharacteristic(RX,NIMBLE_PROPERTY::WRITE|NIMBLE_PROPERTY::WRITE_ENC|(requirePin?NIMBLE_PROPERTY::WRITE_AUTHEN:0));
  tx=service->createCharacteristic(TX,NIMBLE_PROPERTY::NOTIFY);
  rx->setCallbacks(&rxCallbacks);service->start();
  auto* advertising=NimBLEDevice::getAdvertising();
  advertising->enableScanResponse(true);
  NimBLEAdvertisementData adv,scan;
  const bool flagsOk=adv.setFlags(0x06);
  const bool uuidOk=adv.addServiceUUID(SERVICE)&&flagsOk&&advertising->setAdvertisementData(adv);
  const bool nameOk=scan.setName(deviceName)&&advertising->setScanResponseData(scan);
  const bool started=advertising->start();
  initStatus=!started?"ADVERTISING_FAILED":!uuidOk?"UUID_FAILED":!nameOk?"NAME_FAILED":"OK";
}
static bool configure(bool value){Preferences p;if(!p.begin("elmos-ble",false))return false;bool ok=p.putBool("enabled",value)>0;p.end();return ok;}
}
