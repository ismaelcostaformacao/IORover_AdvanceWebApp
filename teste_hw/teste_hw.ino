/*
  Teste de hardware - JSIO DemoBoard V2.0 (sem Bluetooth)
  Motor 1: sinal digital simples (sem PWM). Servo 1: PWM a 50 Hz.
  Usar com a bateria ligada e o carro levantado.
*/
const int PIN_MOTOR_A = 48;  // Motor 2+ (terminal 18)
const int PIN_MOTOR_B = 45;  // Motor 2- (terminal 17)
const int PIN_SERVO   = 12;  // Servo CRTL 2 (terminal 6)

void servoUs(int us) {
  ledcWrite(PIN_SERVO, (uint32_t)us * 16383UL / 20000UL);
}

void setup() {
  Serial.begin(115200);
  delay(1000);
  pinMode(PIN_MOTOR_A, OUTPUT);
  pinMode(PIN_MOTOR_B, OUTPUT);
  digitalWrite(PIN_MOTOR_A, LOW);
  digitalWrite(PIN_MOTOR_B, LOW);
  ledcAttach(PIN_SERVO, 50, 14);
  Serial.println("Teste de hardware iniciado");
}

void loop() {
  Serial.println("Motor: frente (2 s)");
  digitalWrite(PIN_MOTOR_A, HIGH);
  digitalWrite(PIN_MOTOR_B, LOW);
  delay(2000);

  Serial.println("Motor: parado (1 s)");
  digitalWrite(PIN_MOTOR_A, LOW);
  digitalWrite(PIN_MOTOR_B, LOW);
  delay(1000);

  Serial.println("Motor: tras (2 s)");
  digitalWrite(PIN_MOTOR_A, LOW);
  digitalWrite(PIN_MOTOR_B, HIGH);
  delay(2000);

  Serial.println("Motor: parado (1 s)");
  digitalWrite(PIN_MOTOR_A, LOW);
  digitalWrite(PIN_MOTOR_B, LOW);
  delay(1000);

  Serial.println("Servo: esquerda");
  servoUs(1100);
  delay(1000);
  Serial.println("Servo: centro");
  servoUs(1500);
  delay(1000);
  Serial.println("Servo: direita");
  servoUs(1900);
  delay(1000);
  Serial.println("Servo: centro");
  servoUs(1500);
  delay(1000);
}
