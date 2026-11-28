# CarroBLE - Consola de Condução

**CarroBLE** é uma aplicação web progressiva (PWA) para controlar e configurar um carro robótico com ESP32-S3 e Bluetooth Low Energy.

A consola foi pensada para utilização em contexto educativo e permite conduzir o veículo num computador ou telemóvel, ajustar a resposta dos comandos em tempo real, guardar perfis de condução e consultar o registo da sessão.

> Plataforma de referência: **ESP32-S3 / JSIO DemoBoard V2.0**

---

## Funcionalidades

- Ligação Bluetooth Low Energy ao veículo
- Modo simulador, para testar sem hardware
- Joystick por toque ou rato
- Controlo por teclado com **WASD** ou teclas de seta
- Suporte a comandos de jogos compatíveis
- Ajuste imediato de velocidade, direção, curva de resposta e rampa
- Modos de condução **Treino**, **Normal**, **Sport** e **Personalizado**
- Perfis de configuração guardados no próprio dispositivo
- Importação e exportação de configurações em JSON
- Exportação do registo da sessão em CSV
- Gráfico visual da tração e da direção
- Aviso de estado da ligação e função failsafe
- Som sintetizado e vibração quando suportados
- Instalação como aplicação PWA
- Funcionamento offline depois da primeira visita

---

## Interface

A aplicação está organizada em três zonas principais:

| Zona | Função |
|---|---|
| Condução | Visualização do carro, joystick, paragem de emergência e indicadores |
| Afinação ao vivo | Velocidade máxima, ganho, expo, zona morta, rampa e outras opções |
| Histórico | Gráfico de comandos, perfis guardados e registo da sessão |

### Controlo por teclado

| Tecla | Ação |
|---|---|
| `W` ou `↑` | Acelerar |
| `S` ou `↓` | Recuar ou travar |
| `A` ou `←` | Virar à esquerda |
| `D` ou `→` | Virar à direita |
| `Espaço` | Paragem de emergência |
| `M` | Ativar ou silenciar o som |

---

## Execução local

O navegador só permite utilizar a API Web Bluetooth num contexto seguro. Execute a aplicação através de HTTPS ou de `localhost`.

### Opção 1 - Python

```bash
cd caminho/para/IORoverWebApp
python -m http.server 8080
```

Abra:

```text
http://localhost:8080
```

### Opção 2 - Node.js

```bash
npx serve .
```

Para uma instalação permanente, utilize um servidor HTTPS público ou uma plataforma de alojamento compatível, como GitHub Pages.

---

## Utilização

1. Abra a aplicação num navegador compatível.
2. Se não existirem Bluetooth ou hardware disponível, ative o **Simulador**.
3. Selecione **Ligar**.
4. Escolha o carro na janela de dispositivos Bluetooth apresentada pelo navegador.
5. Utilize o joystick, o teclado ou um comando compatível.
6. Ajuste os controlos no painel **Afinação ao vivo**.
7. Guarde combinações importantes na área **Perfis de condução**.

No modo real, a aplicação deixa de enviar valores seguros quando a ligação é perdida ou não responde.

---

## Navegadores compatíveis

| Plataforma | Recomendação |
|---|---|
| Windows | Google Chrome ou Microsoft Edge |
| Android | Google Chrome ou navegador Chromium compatível |
| macOS / Linux | Google Chrome ou Microsoft Edge |
| iOS / iPadOS | A aplicação pode funcionar em modo simulador; Web Bluetooth não é suportado pela maioria dos navegadores do sistema |

O Firefox pode não disponibilizar a API Web Bluetooth necessária.

---

## Protocolo Bluetooth

A aplicação procura um serviço BLE específico e envia comandos pela respetiva característica.

```text
Serviço:
7a1c0001-5f2e-4b8a-9c3d-0e1f2a3b4c5d

Característica:
7a1c0002-5f2e-4b8a-9c3d-0e1f2a3b4c5d
```

O firmware recebe uma estrutura binária com:

```text
1 byte int8: tração, entre -100 e 100
1 byte int8: direção, entre -100 e 100
```

- Valores positivos de tração correspondem à frente.
- Valores negativos correspondem à marcha atrás.
- Valores positivos de direção correspondem a uma direção.
- Valores negativos correspondem à direção oposta.
- O firmware deve implementar o failsafe com base em `500 ms` sem novos comandos.

### Taxas disponíveis

| Modo | Taxa |
|---|---|
| Económico | 10 Hz |
| Recomendado | 20 Hz |
| Rápido | 25 Hz |
| Competição | 50 Hz |

---

## Ajustes disponíveis

| Ajuste | Descrição |
|---|---|
| Velocidade máxima | Limita a tração enviada ao veículo |
| Ganho de direção | Amplifica ou reduz o comando de direção |
| Curva expo | Modifica a sensibilidade perto do centro do joystick |
| Zona morta | Ignora movimentos muito pequenos |
| Rampa de aceleração | Controla a rapidez com que o veículo muda de velocidade |
| Trim de direção | Corrige uma tendência para virar para um lado |
| Inverter tração | Troca frente e trás |
| Inverter direção | Troca esquerda e direita |
| Taxa de envio | Define quantos comandos são enviados por segundo |
| Cor de sinal | Personaliza a cor principal da consola |
| Volume | Controla o som sintetizado |

---

## Configuração persistente

A aplicação guarda no `localStorage` do navegador:

- Ajustes atuais
- Perfis de condução
- Perfil ativo

Dados guardados no navegador não são enviados automaticamente para um servidor.

Os botões **Exportar** e **Importar** permitem transportar configurações entre dispositivos através de um ficheiro JSON.

---

## Instalação como PWA

O projeto inclui:

- `manifest.json`
- ícones em `img/icons`
- `sw.js`, responsável pela cache offline

No Chrome ou Edge:

1. Abra o botão **Instalar** na barra superior.
2. Confirme a opção apresentada pelo navegador.

Em alternativa, utilize o menu do navegador e procure a opção para instalar ou adicionar à página inicial.

Depois da instalação, os ficheiros principais ficam disponíveis em cache para utilização offline.

---

## Estrutura do projeto

```text
.
├── index.html          Estrutura e conteúdo da interface
├── css/
│   └── style.css       Aparência, layout e versões responsivas
├── js/
│   └── app.js          Estado, ligações, comandos e animações
├── img/
│   └── icons/          Ícones da PWA
├── manifest.json       Identificação e opções de instalação
├── sw.js               Cache offline e atualizações
└── README.md
```

---

## Segurança e utilização

- Teste o veículo primeiro em modo simulador.
- Utilize o carro numa área livre de obstáculos e pessoas.
- Comece com o modo **Treino**.
- Mantenha o botão **PARAR** facilmente acessível.
- Certifique-se de que o firmware implementa uma paragem segura em caso de falha de ligação.

---

## Desenvolvimento

O projeto não necessita de instalação de pacotes ou compilação. É composto por HTML, CSS e JavaScript nativos.

Para alterações locais:

1. Edite os ficheiros necessários.
2. Execute a aplicação com um servidor local.
3. Atualize a página.
4. Teste o modo simulador antes de ligar hardware.

Ao modificar a aplicação para uma nova versão publicada, atualize `VERSION` em `sw.js` para que os navegadores substituam corretamente os ficheiros em cache.

---

## Licença

Defina neste local a licença pretendida para o projeto, por exemplo MIT, GPL ou uma licença educativa específica.
