/*
  Carro BLE — ESP32-S3 (Arduino-ESP32 core 3.x) — JSIO DemoBoard V2.0 / IORover
  Gabarito de referência do kit. Protocolo binário: 2 bytes int8 (acelerador, direcao).
  IDE: ESP32S3 Dev Module | Flash 8MB | PSRAM Disabled | Partition Huge APP
       USB CDC On Boot: Enabled | Upload Speed 115200
*/
#include <BLEDevice.h>
#include <BLEServer.h>
#include <BLEUtils.h>

// ---------- Pinos (JSIO DemoBoard V2.0) ----------
const int PIN_MOTOR_EN = 47;  // Enable da ponte H (interno): HIGH = ativa
const int PIN_MOTOR_A  = 48;  // Motor 2+ (terminal 18)
const int PIN_MOTOR_B  = 45;  // Motor 2- (terminal 17)
const int PIN_SERVO    = 12;  // Servo CRTL 2 (terminal 6, fio amarelo)

// ---------- Motor ----------
const bool USAR_PWM        = true;   // false = velocidade máxima
const int  DUTY_MIN        = 150;    // duty mínimo para vencer a zona morta (0-255)
const bool INVERTER_MOTOR  = true;   // true = troca frente/trás
const bool INVERTER_DIRECAO= false;  // true = troca esquerda/direita
const bool PONTE_IN1_IN2   = true;   // true = cada pino impulsiona um sentido
                                     // false = 48 velocidade, 45 sentido
const int  KICK_MS         = 80;     // impulso máximo ao arrancar (0 = desligado)

// ---------- Ajustes ----------
const int SERVO_CENTRO_US = 1450;    // pulso com rodas a direito
const int SERVO_CURSO_US  = 550;     // +/- µs por lado (reduzir se o servo forçar)
const uint32_t TIMEOUT_MS = 500;     // failsafe sem pacotes

#define SERVICE_UUID "7a1c0001-5f2e-4b8a-9c3d-0e1f2a3b4c5d"
#define CHAR_UUID    "7a1c0002-5f2e-4b8a-9c3d-0e1f2a3b4c5d"
#define NOME_BLE     "CarroBLE-3751"   // sufixo do MAC; único por kit

volatile int8_t  acelerador = 0, direcao = 0;
volatile uint32_t ultimoPacote = 0;

class RecebeComandos : public BLECharacteristicCallbacks {
  void onWrite(BLECharacteristic *c) override {
    if (c->getLength() >= 2) {
      const uint8_t *d = c->getData();
      acelerador = constrain((int8_t)d[0], -100, 100);
      direcao    = constrain((int8_t)d[1], -100, 100);
      ultimoPacote = millis();
    }
  }
};
class EstadoLigacao : public BLEServerCallbacks {
  void onConnect(BLEServer*) override { Serial.println("Cliente ligado"); }
  void onDisconnect(BLEServer*) override {
    acelerador = 0; direcao = 0;
    Serial.println("Cliente desligado");
    BLEDevice::startAdvertising();
  }
};

void aplicarMotor(int v) {
  if (INVERTER_MOTOR) v = -v;
  int duty = 0;
  if (v != 0) duty = USAR_PWM ? map(abs(v), 1, 100, DUTY_MIN, 255) : 255;
  static int vAnterior = 0; static uint32_t kickAte = 0;
  if (v != 0 && (vAnterior == 0 || (v > 0) != (vAnterior > 0))) kickAte = millis() + KICK_MS;
  if (v != 0 && millis() < kickAte) duty = 255;
  vAnterior = v;
  if (PONTE_IN1_IN2) {
    ledcWrite(PIN_MOTOR_A, v > 0 ? duty : 0);
    ledcWrite(PIN_MOTOR_B, v < 0 ? duty : 0);
  } else {
    ledcWrite(PIN_MOTOR_A, duty);
    ledcWrite(PIN_MOTOR_B, v < 0 ? 255 : 0);
  }
}
void aplicarServo(int v) {
  if (INVERTER_DIRECAO) v = -v;
  int us = SERVO_CENTRO_US + (v * SERVO_CURSO_US) / 100;
  ledcWrite(PIN_SERVO, (uint32_t)us * 16383UL / 20000UL);  // 50 Hz, 14 bits
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_MOTOR_EN, OUTPUT);
  digitalWrite(PIN_MOTOR_EN, HIGH);
  ledcAttachChannel(PIN_MOTOR_A, 5000, 8, 0);  // 5 kHz (audível; 20 kHz se o driver permitir)
  ledcAttachChannel(PIN_MOTOR_B, 5000, 8, 1);
  ledcAttachChannel(PIN_SERVO, 50, 14, 2);     // 50 Hz
  aplicarMotor(0); aplicarServo(0);

  BLEDevice::init(NOME_BLE);
  BLEServer *server = BLEDevice::createServer();
  server->setCallbacks(new EstadoLigacao());
  BLEService *service = server->createService(SERVICE_UUID);
  BLECharacteristic *ch = service->createCharacteristic(
      CHAR_UUID, BLECharacteristic::PROPERTY_WRITE | BLECharacteristic::PROPERTY_WRITE_NR);
  ch->setCallbacks(new RecebeComandos());
  service->start();
  BLEAdvertising *adv = BLEDevice::getAdvertising();
  adv->addServiceUUID(SERVICE_UUID);
  adv->setScanResponse(true);
  BLEDevice::startAdvertising();
  Serial.println("A anunciar como " NOME_BLE);
}

void loop() {
  static uint32_t t = 0;
  if (millis() - t < 20) return;   // tick 20 ms não bloqueante
  t = millis();

  bool fs = (millis() - ultimoPacote > TIMEOUT_MS);
  if (fs) { acelerador = 0; direcao = 0; }        // corta tração e centra direção
  digitalWrite(PIN_MOTOR_EN, fs ? LOW : HIGH);    // corte por hardware em failsafe

  static int8_t ultAcel = 0, ultDir = 0;
  if (acelerador != ultAcel || direcao != ultDir) {
    ultAcel = acelerador; ultDir = direcao;
    Serial.printf("acelerador=%d direcao=%d%s\n", ultAcel, ultDir, fs ? " [FS]" : "");
  }
  aplicarMotor(acelerador);
  aplicarServo(direcao);
}