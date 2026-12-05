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
  size_t write(uint8_t v) override {return write(&v,1);}
  size_t write(const uint8_t* p,size_t n) override {
    if(!route)return Serial.write(p,n);
    if(n>sizeof(data)-used){overflow=true;return n;}
    memcpy(data+used,p,n);used+=n;return n;
  }
  void flush(){if(!route)Serial.flush();}
  void beginReply(uint16_t h){route=true;routePeer=h;used=0;overflow=false;}
  void finish(){
    if(overflow){const char* e="!BRIDGE BLE_REPLY_OVERFLOW\r\n:\r\n";used=strlen(e);memcpy(data,e,used);}
    for(size_t i=0;i<used&&peer.load()==routePeer;i+=20){
      const size_t count=min(size_t(20),used-i);
      if(!tx->notify(data+i,count,routePeer)){server->disconnect(routePeer);break;}
      delay(12);
    }
    route=false;used=0;
  }
};
static Reply out;
class ServerCallbacks:public NimBLEServerCallbacks{
 void onConnect(NimBLEServer* s,NimBLEConnInfo& c) override {
   uint16_t expected=NONE;
   if(!peer.compare_exchange_strong(expected,c.getConnHandle()))s->disconnect(c.getConnHandle());
 }
 void onDisconnect(NimBLEServer*,NimBLEConnInfo& c,int) override {
   uint16_t expected=c.getConnHandle();
   if(peer.compare_exchange_strong(expected,NONE))lost.store(true);
 }
 uint32_t onPassKeyDisplay() override{return pin;}
 void onAuthenticationComplete(NimBLEConnInfo& c) override{
   if(!c.isEncrypted()||!c.isAuthenticated())server->disconnect(c.getConnHandle());
 }
};
class RxCallbacks:public NimBLECharacteristicCallbacks{
 void onWrite(NimBLECharacteristic* ch,NimBLEConnInfo& c) override{
   if(c.getConnHandle()!=peer.load()||!c.isEncrypted()||!c.isAuthenticated())return;
   const auto v=ch->getValue(); Packet p{};p.peer=c.getConnHandle();
   if(v.size()==0||v.size()>sizeof(p.bytes)){server->disconnect(p.peer);return;}
   p.size=v.size();memcpy(p.bytes,v.data(),p.size);
   if(xQueueSend(queue,&p,0)!=pdTRUE)server->disconnect(p.peer);
 }
};
static ServerCallbacks serverCallbacks;static RxCallbacks rxCallbacks;
static void setup(){
  Preferences prefs; if(!prefs.begin("elmos-ble",false)){initStatus="NVS_OPEN_FAILED";return;}
  pin=prefs.getUInt("pin",0);enabled=prefs.getBool("enabled",true);
  if(pin<100000||pin>999999){pin=100000+esp_random()%900000;if(prefs.putUInt("pin",pin)!=sizeof(uint32_t)){pin=0;prefs.end();initStatus="PIN_SAVE_FAILED";return;}}
  prefs.end();if(!enabled){initStatus="DISABLED";return;}
  queue=xQueueCreate(24,sizeof(Packet));if(!queue){initStatus="QUEUE_FAILED";return;}
  snprintf(deviceName,sizeof(deviceName),"ELMOS-ESP32-%04X",unsigned(ESP.getEfuseMac()&0xffff));
  NimBLEDevice::init(deviceName);
  NimBLEDevice::setSecurityAuth(true,true,true);
  NimBLEDevice::setSecurityIOCap(BLE_HS_IO_DISPLAY_ONLY);
  NimBLEDevice::setSecurityPasskey(pin);
  server=NimBLEDevice::createServer();server->setCallbacks(&serverCallbacks);
  auto* service=server->createService(SERVICE);
  auto* rx=service->createCharacteristic(RX,NIMBLE_PROPERTY::WRITE|NIMBLE_PROPERTY::WRITE_AUTHEN|NIMBLE_PROPERTY::WRITE_ENC);
  tx=service->createCharacteristic(TX,NIMBLE_PROPERTY::NOTIFY);
  rx->setCallbacks(&rxCallbacks);service->start();
  auto* advertising=NimBLEDevice::getAdvertising();
  advertising->enableScanResponse(true);
  const bool uuidOk=advertising->addServiceUUID(SERVICE);
  const bool nameOk=advertising->setName(deviceName);
  const bool started=advertising->start();
  initStatus=!started?"ADVERTISING_FAILED":!uuidOk?"UUID_FAILED":!nameOk?"NAME_FAILED":"OK";
}
static bool configure(bool value){Preferences p;if(!p.begin("elmos-ble",false))return false;bool ok=p.putBool("enabled",value)>0;p.end();return ok;}
}
