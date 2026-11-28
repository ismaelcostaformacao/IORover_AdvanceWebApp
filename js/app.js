/* CarroBLE · consola PWA — protocolo binário 2 bytes (int8 acelerador, int8 direção) */
/*
  JAVASCRIPT: é o “cérebro” da aplicação.
  Este ficheiro responde às ações do utilizador, guarda preferências,
  estabelece a ligação Bluetooth, calcula os comandos e atualiza o desenho.
  Tudo está dentro de uma função que protege estas variáveis de interferências
  externas e impede que o ficheiro seja executado várias vezes por engano.
*/
(() => {
'use strict';

/* Endereços usados para encontrar o ESP32 por Bluetooth.
   O serviço identifica a família de funções; a característica é o canal
   específico pelo qual se enviam os dois valores de condução. */
const SVC = '7a1c0001-5f2e-4b8a-9c3d-0e1f2a3b4c5d';
const CHR = '7a1c0002-5f2e-4b8a-9c3d-0e1f2a3b4c5d';
const FAILSAFE_MS = 500;
const KEY = 'carroble.v3';

/* Atalhos: $ obtém um elemento pelo respetivo id.
   clamp impede um número de ultrapassar um limite mínimo ou máximo.
   now obtém uma hora precisa para medir temporizações e performance. */
const $ = id => document.getElementById(id);
const clamp = (v,a,b) => v<a?a:v>b?b:v;
const now = () => performance.now();
const pad2 = n => String(n).padStart(2,'0');

/* ---------- ESTADO INICIAL E CONFIGURAÇÃO ----------
   DEFAULTS contém os valores usados na primeira utilização.
   MODES são conjuntos pré-definidos de treino, normal e desportivo.
*/
const DEFAULTS = {
  max:70, gain:85, expo:35, dead:6, slew:45, trim:0,
  rate:20, mode:'normal', invMotor:false, invSteer:false,
  sim:true, haptics:true, sound:true, vol:50, accent:'#00E5A0'
};
const MODES = {
  treino:{max:45,gain:70,expo:60,dead:10,slew:25},
  normal:{max:70,gain:85,expo:35,dead:6,slew:45},
  sport :{max:100,gain:100,expo:12,dead:3,slew:85}
};
let cfg = {...DEFAULTS};
let profiles = [], activeProfile = null, editingId = null, undoBin = null;

const S = {
  connected:false, connecting:false, device:null, char:null,
  rawThr:0, rawSteer:0, thr:0, steer:0, cmdThr:0, cmdSteer:0,
  lastOk:0, packets:0, errors:0, writeMs:0, stamps:[], busy:false,
  started:Date.now(), logFilter:'all', logs:[], samples:[], fsMarks:[],
  padActive:false, keys:new Set(), gamepad:null, spin:0, trackY:0, deferred:null
};

/* ---------- MEMÓRIA NO DISPOSITIVO ----------
   load lê configurações guardadas anteriormente.
   save escreve as configurações no navegador, mesmo depois de fechar a página.
   Assim a aplicação preserva a personalização sem enviar dados para um servidor.
*/
function save(){
  try{ localStorage.setItem(KEY, JSON.stringify({cfg, profiles, activeProfile})); }catch(e){}
}
function load(){
  try{
    const raw = localStorage.getItem(KEY);
    if(raw){
      const d = JSON.parse(raw);
      cfg = {...DEFAULTS, ...(d.cfg||{})};
      profiles = Array.isArray(d.profiles) ? d.profiles : [];
      activeProfile = d.activeProfile || null;
    }
  }catch(e){}
  if(!profiles.length){
    const t = Date.now();
    profiles = [
      {id:'p1', name:'Treino · sala 12', note:'piso liso, velocidade contida', tag:'sala', created:t-400000, s:{...DEFAULTS, ...MODES.treino, mode:'treino'}},
      {id:'p2', name:'Corredor largo', note:'curvas amplas, boa visibilidade', tag:'corredor', created:t-300000, s:{...DEFAULTS, max:80, expo:28, slew:60, gain:90}},
      {id:'p3', name:'Sport · bancada', note:'resposta direta, sem rampa', tag:'sport', created:t-200000, s:{...DEFAULTS, ...MODES.sport, mode:'sport'}},
      {id:'p4', name:'Kit 3751 · trim +4', note:'puxa ligeiramente à esquerda', tag:'kit', created:t-100000, s:{...DEFAULTS, trim:4}}
    ];
  }
}

/* ---------- REGISTO DE ACONTECIMENTOS ----------
   Cada entrada guarda o momento, o tipo e uma mensagem legível.
   O limite de 240 entradas evita que o histórico ocupe memória indefinidamente.
*/
function log(kind, msg){
  S.logs.unshift({t:Date.now(), kind, msg});
  if(S.logs.length > 240) S.logs.pop();
  renderLog();
}
function renderLog(){
  const list = $('logList');
  const items = S.logs.filter(l => S.logFilter==='all' || l.kind===S.logFilter || (S.logFilter==='warn' && l.kind==='err'));
  $('logCount').textContent = S.logs.length;
  if(!items.length){ list.innerHTML = '<li class="empty">sem entradas neste filtro</li>'; return; }
  list.innerHTML = items.slice(0,80).map(l=>{
    const d = new Date(l.t);
    const tag = {link:'LIG', cmd:'CMD', warn:'AVS', err:'ERR'}[l.kind] || 'LOG';
    return `<li class="log-item ${l.kind}"><time>${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}</time><span class="tag">${tag}</span><span>${esc(l.msg)}</span></li>`;
  }).join('');
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));

/* ---------- AVISOS TEMPORÁRIOS E VIBRAÇÃO ----------
   toast mostra uma mensagem breve no canto do ecrã.
   buzz usa a vibração apenas se o equipamento suportar essa função.
*/
function toast(msg, kind='ok', action){
  const el = document.createElement('div');
  el.className = 'toast ' + (kind==='ok'?'':kind);
  el.innerHTML = `<span>${esc(msg)}</span>`;
  if(action){
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { action.fn(); el.remove(); };
    el.appendChild(b);
  }
  $('toasts').appendChild(el);
  setTimeout(()=>{ el.style.opacity='0'; el.style.transform='translateY(10px)'; setTimeout(()=>el.remove(),260); }, action?7000:3600);
}
function buzz(ms){ if(cfg.haptics && navigator.vibrate) try{ navigator.vibrate(ms); }catch(e){} }

/* ---------- SOM DO MOTOR ----------
   O Web Audio API gera sons sintetizados no dispositivo.
   Não reproduz um ficheiro gravado: calcula os sons em tempo real.
   Quanto maior a tração absoluta, mais rápido e forte fica o som.
*/
const A = {ctx:null, osc:null, sub:null, gain:null, filt:null, ready:false};
function audioInit(){
  if(A.ready || !cfg.sound) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if(!AC) return;
  try{
    A.ctx = new AC();
    A.gain = A.ctx.createGain(); A.gain.gain.value = 0;
    A.filt = A.ctx.createBiquadFilter(); A.filt.type='lowpass'; A.filt.frequency.value=760; A.filt.Q.value=6;
    A.osc = A.ctx.createOscillator(); A.osc.type='sawtooth'; A.osc.frequency.value=62;
    A.sub = A.ctx.createOscillator(); A.sub.type='square'; A.sub.frequency.value=31;
    const sg = A.ctx.createGain(); sg.gain.value=.35;
    A.osc.connect(A.filt); A.sub.connect(sg); sg.connect(A.filt);
    A.filt.connect(A.gain); A.gain.connect(A.ctx.destination);
    A.osc.start(); A.sub.start(); A.ready = true;
  }catch(e){}
}
function audioResume(){ audioInit(); if(A.ctx && A.ctx.state==='suspended') A.ctx.resume().catch(()=>{}); }
function engine(thr){
  if(!A.ready) return;
  const v = cfg.sound ? Math.abs(thr)/100 : 0;
  const t = A.ctx.currentTime;
  A.gain.gain.setTargetAtTime(v*0.055*(cfg.vol/100), t, .08);
  A.osc.frequency.setTargetAtTime(58 + v*168, t, .09);
  A.sub.frequency.setTargetAtTime(29 + v*84, t, .09);
  A.filt.frequency.setTargetAtTime(520 + v*1500, t, .12);
}
function blip(freqs, dur=.12, type='sine', vol=.16){
  if(!cfg.sound) return; audioResume(); if(!A.ready) return;
  const t0 = A.ctx.currentTime;
  freqs.forEach((f,i)=>{
    const o = A.ctx.createOscillator(), g = A.ctx.createGain();
    o.type = type; o.frequency.value = f;
    g.gain.setValueAtTime(0, t0+i*dur);
    g.gain.linearRampToValueAtTime(vol*(cfg.vol/100), t0+i*dur+.012);
    g.gain.exponentialRampToValueAtTime(.0001, t0+i*dur+dur);
    o.connect(g); g.connect(A.ctx.destination); o.start(t0+i*dur); o.stop(t0+i*dur+dur+.02);
  });
}

/* ---------- LIGAÇÃO BLUETOOTH LOW ENERGY ----------
   requestDevice pede ao utilizador que escolha o carro.
   Depois a aplicação abre o canal GATT e guarda a característica usada
   para escrever os comandos. O browser confirma sempre a ação do utilizador.
*/
async function connect(){
  if(S.connected){ disconnect(); return; }
  if(!navigator.bluetooth){
    toast('Web Bluetooth indisponível neste browser. Use Chrome/Edge ou o simulador.','warn');
    log('warn','Web Bluetooth indisponível'); return;
  }
  audioResume();
  S.connecting = true; paintLink();
  try{
    const dev = await navigator.bluetooth.requestDevice({filters:[{services:[SVC]}], optionalServices:[SVC]});
    S.device = dev;
    dev.addEventListener('gattserverdisconnected', onLost);
    const server = await dev.gatt.connect();
    const svc = await server.getPrimaryService(SVC);
    const ch = await svc.getCharacteristic(CHR);
    S.char = ch; S.connected = true; S.connecting = false;
    cfg.sim = false; $('tglSim').checked = false;
    S.lastOk = now(); S.packets = 0; S.errors = 0; S.stamps = [];
    $('deviceName').textContent = dev.name || 'dispositivo BLE';
    log('link','Ligado a ' + (dev.name||'dispositivo'));
    toast('Ligado a ' + (dev.name||'carro'), 'ok');
    blip([660,990], .1, 'sine', .18); buzz(30);
    paintLink(); save();
  }catch(e){
    S.connecting = false; paintLink();
    if(e && e.name === 'NotFoundError'){ log('warn','Seleção cancelada'); }
    else { log('err','Falha na ligação: ' + (e.message||e)); toast('Falha na ligação: ' + (e.message||e), 'err'); }
  }
}
function disconnect(){
  try{ if(S.device && S.device.gatt.connected) S.device.gatt.disconnect(); }catch(e){}
  S.connected = false; S.char = null; S.cmdThr = S.cmdSteer = 0;
  paintLink();
}
function onLost(){
  S.connected = false; S.char = null; S.thr = S.steer = S.cmdThr = S.cmdSteer = 0;
  log('err','Ligação perdida — failsafe do carro ativo');
  toast('Ligação perdida. O carro parou por failsafe.','err');
  blip([320,150], .16, 'square', .18); buzz([40,60,40]);
  paintLink();
}
function paintLink(){
  const dot = $('statusDot'), txt = $('statusText'), btn = $('btnConnect');
  dot.className = 'dot' + (S.connected?' live':cfg.sim?' sim':S.connecting?' err':'');
  txt.textContent = S.connected ? 'Ligado' : cfg.sim ? 'Simulador' : S.connecting ? 'A ligar…' : 'Desligado';
  if(!S.connected && !cfg.sim) $('deviceName').textContent = 'nenhum dispositivo';
  if(cfg.sim) $('deviceName').textContent = 'carro virtual';
  btn.classList.toggle('on', S.connected);
  btn.querySelector('span').textContent = S.connected ? 'Desligar' : 'Ligar';
  $('badgeSim').hidden = !cfg.sim;
}

/* ---------- ENVIO PERIODICO DE COMANDOS ----------
   tx envia dois números inteiros de -100 a 100:
   primeiro a tração e depois a direção.
   É executada várias vezes por segundo conforme a taxa selecionada.
   No modo simulador não envia pelo Bluetooth, apenas atualiza a interface.
*/
let txTimer = null;
function startTx(){
  if(txTimer) clearInterval(txTimer);
  txTimer = setInterval(tx, Math.round(1000/cfg.rate));
}
async function tx(){
  const t = now();
  const a = clamp(Math.round(S.cmdThr), -100, 100);
  const b = clamp(Math.round(S.cmdSteer), -100, 100);
  S.samples.push({t, a, b, fs:false});
  if(S.samples.length > 260) S.samples.shift();

  if(cfg.sim){
    S.lastOk = t; S.packets++; S.stamps.push(t); S.writeMs = 0.4 + Math.random()*0.9;
    return;
  }
  if(!S.connected || !S.char || S.busy){
    if(S.samples.length) S.samples[S.samples.length-1].fs = true;
    return;
  }
  S.busy = true;
  const t0 = now();
  try{
    const buf = new Int8Array([a,b]);
    if(S.char.properties && S.char.properties.writeValueWithoutResponse) await S.char.writeValueWithoutResponse(buf);
    else await S.char.writeValue(buf);
    S.writeMs = now() - t0;
    S.lastOk = now(); S.packets++; S.stamps.push(S.lastOk);
  }catch(e){
    S.errors++;
    if(S.samples.length) S.samples[S.samples.length-1].fs = true;
    if(S.errors === 1 || S.errors % 25 === 0) log('err','Escrita BLE falhou (' + S.errors + ')');
  }finally{ S.busy = false; }
  if(S.stamps.length > 120) S.stamps.splice(0, S.stamps.length-120);
}
function emergency(){
  S.rawThr = S.rawSteer = S.thr = S.steer = S.cmdThr = S.cmdSteer = 0;
  S.keys.clear(); moveStick(0,0);
  tx(); blip([200], .09, 'square', .2); buzz(45);
  log('cmd','Paragem de emergência');
  const b = $('btnStop'); b.style.transform='scale(.96)'; setTimeout(()=>b.style.transform='',130);
}

/* ---------- TRATAMENTO DOS COMANDOS ----------
   Esta parte recebe a posição do joystick ou teclado e transforma-a
   em valores seguros. Remove pequenas oscilações, aplica curvas de resposta,
   limites de velocidade, direção invertida e rampa de aceleração.
*/
function shape(v, expo){
  const s = Math.sign(v), x = Math.abs(v)/100;
  const e = expo/100;
  return s * 100 * ((1-e)*x + e*x*x*x);
}
function pipeline(dt){
  let rt = S.rawThr, rs = S.rawSteer;
  if(S.keys.size){
    rt = (S.keys.has('up')?100:0) + (S.keys.has('down')?-100:0);
    rs = (S.keys.has('right')?100:0) + (S.keys.has('left')?-100:0);
  }
  if(S.gamepad){ rt = S.gamepad.thr; rs = S.gamepad.steer; }
  const dz = cfg.dead;
  const apply = v => Math.abs(v) < dz ? 0 : Math.sign(v)*((Math.abs(v)-dz)/(100-dz))*100;
  rt = apply(rt); rs = apply(rs);

  const k = clamp((cfg.slew/100) * dt * 9, 0, 1);
  S.thr += (rt - S.thr) * k;
  S.steer += (rs - S.steer) * (cfg.slew>=90 ? 1 : clamp(k*1.7,0,1));

  const live = S.connected || cfg.sim;
  let a = live ? shape(S.thr, cfg.expo) * (cfg.max/100) : 0;
  let b = live ? shape(S.steer, cfg.expo*0.5) * (cfg.gain/100) + cfg.trim : 0;
  if(cfg.invMotor) a = -a;
  if(cfg.invSteer) b = -b;
  S.cmdThr = clamp(a, -100, 100);
  S.cmdSteer = clamp(b, -100, 100);
}

/* ---------- JOYSTICK, TECLADO E COMANDO DE JOGOS ----------
   O sistema aceita três formas de condução:
   arrastar no painel, usar setas/WASD ou ligar um comando do jogo.
*/
const padEl = $('pad'), stickEl = $('stick'), rawEl = $('padRaw');
function moveStick(x,y){
  const r = padEl.getBoundingClientRect(), R = r.width/2;
  stickEl.style.transform = `translate(${x*R*0.66}px, ${y*R*0.66}px)`;
  rawEl.style.transform = `translate(${x*R*0.82}px, ${y*R*0.82}px)`;
}
function padMove(ev){
  const r = padEl.getBoundingClientRect(), R = r.width/2;
  let x = (ev.clientX - r.left - R)/R, y = (ev.clientY - r.top - R)/R;
  const m = Math.hypot(x,y);
  if(m > 1){ x/=m; y/=m; }
  S.rawSteer = Math.round(x*100); S.rawThr = Math.round(-y*100);
  moveStick(x,y);
}
padEl.addEventListener('pointerdown', e=>{
  audioResume(); S.padActive = true; padEl.setPointerCapture(e.pointerId); padMove(e);
  $('padLabel').textContent = 'a conduzir';
});
padEl.addEventListener('pointermove', e=>{ if(S.padActive) padMove(e); });
['pointerup','pointercancel','lostpointercapture'].forEach(t=>padEl.addEventListener(t, ()=>{
  S.padActive = false; S.rawThr = 0; S.rawSteer = 0; moveStick(0,0);
  $('padLabel').textContent = 'arraste · setas · WASD';
}));

const KEYMAP = {ArrowUp:'up',ArrowDown:'down',ArrowLeft:'left',ArrowRight:'right',w:'up',s:'down',a:'left',d:'right',W:'up',S:'down',A:'left',D:'right'};
addEventListener('keydown', e=>{
  const tag = (e.target.tagName||'').toLowerCase();
  if(tag==='input'||tag==='select'||tag==='textarea') return;
  if(e.code==='Space'){ e.preventDefault(); emergency(); return; }
  if(e.key==='m'||e.key==='M'){ toggleSound(); return; }
  const k = KEYMAP[e.key];
  if(k){ e.preventDefault(); audioResume(); S.keys.add(k); }
});
addEventListener('keyup', e=>{ const k = KEYMAP[e.key]; if(k) S.keys.delete(k); });
addEventListener('blur', ()=>{ S.keys.clear(); S.rawThr=S.rawSteer=0; moveStick(0,0); });
document.addEventListener('visibilitychange', ()=>{ if(document.hidden) emergency(); });

function pollGamepad(){
  if(!navigator.getGamepads) return;
  const pads = navigator.getGamepads();
  let found = null;
  for(const p of pads){ if(p && p.connected){ found = p; break; } }
  if(found){
    const ax = found.axes[0]||0, ay = found.axes[1]||0;
    const dz = .12;
    S.gamepad = {
      steer: Math.abs(ax)>dz ? Math.round(ax*100) : 0,
      thr: Math.abs(ay)>dz ? Math.round(-ay*100) : 0
    };
    $('badgePad').hidden = false;
  } else { S.gamepad = null; $('badgePad').hidden = true; }
}

/* ---------- DESENHO E ANIMAÇÃO VISUAL ----------
   requestAnimationFrame pede ao navegador para atualizar a animação
   antes de cada novo desenho do ecrã. Canvas desenha o gráfico histórico;
   SVG permite transformar o modelo do carro e as rodas.
*/
const carBody = $('carBody'), wFL = $('wheelFL'), wFR = $('wheelFR');
const rear = $('rearLight'), glow = $('underglow'), head = $('headGlow');
const tread = document.getElementById('tread');
const streaksEl = $('streaks');
for(let i=0;i<14;i++){
  const s = document.createElement('i');
  s.style.left = (4 + Math.random()*92) + '%';
  s.style.animationDuration = (.5 + Math.random()*.7) + 's';
  s.style.animationDelay = (-Math.random()*1.2) + 's';
  s.style.opacity = (.25 + Math.random()*.6).toFixed(2);
  streaksEl.appendChild(s);
}
const cvs = $('chart'), ctx = cvs.getContext('2d');
let cw = 0, ch = 0;
function sizeCanvas(){
  const dpr = Math.min(2, window.devicePixelRatio||1);
  cw = cvs.clientWidth || 320; ch = 170;
  cvs.width = Math.round(cw*dpr); cvs.height = Math.round(ch*dpr);
  ctx.setTransform(dpr,0,0,dpr,0,0);
}
addEventListener('resize', sizeCanvas);

function drawChart(){
  if(!cw) sizeCanvas();
  const css = getComputedStyle(document.documentElement);
  const acid = css.getPropertyValue('--accent').trim() || '#00E5A0';
  ctx.clearRect(0,0,cw,ch);
  ctx.fillStyle = '#05100D'; ctx.fillRect(0,0,cw,ch);
  ctx.strokeStyle = 'rgba(30,59,51,.9)'; ctx.lineWidth = 1;
  for(let i=1;i<4;i++){ const y = ch*i/4; ctx.beginPath(); ctx.moveTo(0,y); ctx.lineTo(cw,y); ctx.stroke(); }
  for(let i=1;i<8;i++){ const x = cw*i/8; ctx.beginPath(); ctx.moveTo(x,0); ctx.lineTo(x,ch); ctx.stroke(); }
  ctx.strokeStyle = 'rgba(232,245,240,.28)'; ctx.beginPath(); ctx.moveTo(0,ch/2); ctx.lineTo(cw,ch/2); ctx.stroke();

  const n = S.samples.length; if(!n) return;
  const step = cw / Math.max(60, n-1);
  const X = i => cw - (n-1-i)*step;
  const Y = v => ch/2 - (v/100)*(ch/2-8);

  ctx.fillStyle = 'rgba(255,77,77,.22)';
  for(let i=0;i<n;i++) if(S.samples[i].fs) ctx.fillRect(X(i)-step/2, 0, Math.max(2,step), ch);

  const g = ctx.createLinearGradient(0,0,0,ch);
  g.addColorStop(0, acid+'55'); g.addColorStop(1, acid+'00');
  ctx.beginPath(); ctx.moveTo(X(0), ch/2);
  for(let i=0;i<n;i++) ctx.lineTo(X(i), Y(S.samples[i].a));
  ctx.lineTo(X(n-1), ch/2); ctx.closePath(); ctx.fillStyle = g; ctx.fill();

  ctx.lineWidth = 2; ctx.strokeStyle = acid; ctx.beginPath();
  for(let i=0;i<n;i++){ const x=X(i), y=Y(S.samples[i].a); i?ctx.lineTo(x,y):ctx.moveTo(x,y); }
  ctx.stroke();
  ctx.lineWidth = 1.6; ctx.strokeStyle = '#2D9CFF'; ctx.setLineDash([4,3]); ctx.beginPath();
  for(let i=0;i<n;i++){ const x=X(i), y=Y(S.samples[i].b); i?ctx.lineTo(x,y):ctx.moveTo(x,y); }
  ctx.stroke(); ctx.setLineDash([]);

  ctx.font = '10px ui-monospace,Consolas,monospace';
  ctx.fillStyle = acid; ctx.fillText('tração ' + Math.round(S.cmdThr), 8, 14);
  ctx.fillStyle = '#2D9CFF'; ctx.fillText('direção ' + Math.round(S.cmdSteer), 8, 27);
}

let lastT = now(), acc = 0;
function frame(){
  const t = now(); let dt = (t - lastT)/1000; lastT = t;
  if(dt > .12) dt = .12;
  pollGamepad();
  pipeline(dt);

  const thr = S.cmdThr, steer = S.cmdSteer;
  const ang = steer*0.30;
  wFL.setAttribute('transform', `rotate(${ang.toFixed(2)} 33 105)`);
  wFR.setAttribute('transform', `rotate(${ang.toFixed(2)} 187 105)`);
  carBody.setAttribute('transform', `translate(${(steer*0.05).toFixed(2)} 0) rotate(${(steer*0.018).toFixed(2)} 110 180)`);

  const sp = Math.abs(thr);
  S.spin = (S.spin + thr*dt*2.4) % 12;
  if(tread) tread.setAttribute('patternTransform', `translate(0 ${S.spin.toFixed(2)})`);
  S.trackY = (S.trackY + thr*dt*3.2) % 40;
  $('trackGrid').style.backgroundPosition = `0 ${S.trackY.toFixed(1)}px, 0 0`;
  streaksEl.style.opacity = (sp/140).toFixed(2);
  glow.setAttribute('opacity', (0.10 + sp/260).toFixed(3));
  glow.setAttribute('fill', thr < -1 ? 'var(--magenta)' : 'var(--accent)');
  rear.setAttribute('fill', thr < -1 ? 'var(--magenta)' : 'var(--acid)');
  rear.setAttribute('opacity', (0.35 + sp/200).toFixed(2));
  head.setAttribute('opacity', (0.55 + sp/220).toFixed(2));
  $('stageSpeed').textContent = Math.round(sp);
  $('dirFwd').classList.toggle('on', thr > 2);
  $('dirRev').classList.toggle('on', thr < -2);

  const setBar = (el,v)=>{ const w = Math.abs(v)/2; el.style.left = (v<0 ? 50-w : 50) + '%'; el.style.width = w + '%'; };
  setBar($('barThr'), thr); setBar($('barSteer'), steer);
  $('valThr').textContent = Math.round(thr);
  $('valSteer').textContent = Math.round(steer);
  $('miniThr').textContent = Math.round(thr);
  $('miniSteer').textContent = Math.round(steer);

  const live = S.connected || cfg.sim;
  const since = live ? t - S.lastOk : Infinity;
  const pct = live ? clamp(since/FAILSAFE_MS,0,1)*100 : 100;
  const wf = $('watchFill');
  wf.style.width = pct + '%';
  wf.classList.toggle('warn', pct > 60);
  $('watchText').textContent = !live ? 'sem ligação' : pct >= 100 ? 'FAILSAFE' : Math.max(0, Math.round(FAILSAFE_MS - since)) + ' ms';

  engine(live ? thr : 0);

  acc += dt;
  if(acc > .05){
    acc = 0;
    drawChart();
    const cut = t - 1000;
    while(S.stamps.length && S.stamps[0] < cut) S.stamps.shift();
    $('statPk').textContent = S.packets;
    $('statErr').textContent = S.errors;
    $('statHz').textContent = S.stamps.length + ' Hz';
    $('statMs').textContent = live ? S.writeMs.toFixed(1) + ' ms' : '— ms';
    const s = Math.floor((Date.now()-S.started)/1000);
    $('statUp').textContent = pad2(Math.floor(s/60)) + ':' + pad2(s%60);
  }
  requestAnimationFrame(frame);
}

/* ---------- CONTROLOS DA INTERFACE ----------
   Os "input" e "select" chamam funções ao serem alterados.
   Cada alteração atualiza a configuração, a aparência e a memória local.
*/
const BIND = [
  ['ctlMax','max','outMax'], ['ctlGain','gain','outGain'], ['ctlExpo','expo','outExpo'],
  ['ctlDead','dead','outDead'], ['ctlSlew','slew','outSlew'], ['ctlTrim','trim','outTrim'],
  ['ctlVol','vol','outVol']
];
function syncControls(){
  BIND.forEach(([id,key,out])=>{ $(id).value = cfg[key]; if(out) $(out).textContent = cfg[key]; });
  $('selRate').value = String(cfg.rate);
  $('selMode').value = cfg.mode;
  $('tglInvMotor').checked = cfg.invMotor;
  $('tglInvSteer').checked = cfg.invSteer;
  $('tglSim').checked = cfg.sim;
  $('tglHaptics').checked = cfg.haptics;
  $('ctlAccent').value = cfg.accent;
  $('btnSound').setAttribute('aria-pressed', String(cfg.sound));
  applyAccent();
  paintLink();
}
function applyAccent(){
  const hex = cfg.accent;
  document.documentElement.style.setProperty('--accent', hex);
  const r = parseInt(hex.slice(1,3),16), g = parseInt(hex.slice(3,5),16), b = parseInt(hex.slice(5,7),16);
  document.documentElement.style.setProperty('--accent-soft', `rgba(${r},${g},${b},.16)`);
  const meta = document.querySelector('meta[name=theme-color]');
  if(meta) meta.setAttribute('content', '#05100D');
}
BIND.forEach(([id,key,out])=>{
  $(id).addEventListener('input', e=>{
    cfg[key] = +e.target.value;
    if(out) $(out).textContent = cfg[key];
    if(key!=='vol' && key!=='trim'){ cfg.mode='custom'; $('selMode').value='custom'; }
    activeProfile = null; renderProfiles(); save();
  });
});
$('selRate').addEventListener('change', e=>{
  cfg.rate = +e.target.value; startTx(); save();
  log('cmd','Taxa de envio: ' + cfg.rate + ' Hz');
  if(1000/cfg.rate > FAILSAFE_MS*0.6) toast('Taxa baixa: margem de failsafe reduzida.','warn');
});
$('selMode').addEventListener('change', e=>{
  const m = e.target.value; cfg.mode = m;
  if(MODES[m]) Object.assign(cfg, MODES[m]);
  syncControls(); save(); log('cmd','Modo: ' + m);
  toast('Modo ' + m + ' aplicado');
});
$('tglInvMotor').addEventListener('change', e=>{ cfg.invMotor = e.target.checked; save(); log('cmd','Inverter tração: ' + cfg.invMotor); });
$('tglInvSteer').addEventListener('change', e=>{ cfg.invSteer = e.target.checked; save(); log('cmd','Inverter direção: ' + cfg.invSteer); });
$('tglHaptics').addEventListener('change', e=>{ cfg.haptics = e.target.checked; save(); buzz(20); });
$('tglSim').addEventListener('change', e=>{
  cfg.sim = e.target.checked;
  if(cfg.sim && S.connected) disconnect();
  S.lastOk = now(); paintLink(); save();
  log('link','Simulador ' + (cfg.sim?'ativo':'inativo'));
});
$('ctlAccent').addEventListener('input', e=>{ cfg.accent = e.target.value; applyAccent(); save(); });
function toggleSound(){
  cfg.sound = !cfg.sound;
  $('btnSound').setAttribute('aria-pressed', String(cfg.sound));
  if(cfg.sound){ audioResume(); blip([880], .08, 'sine', .12); }
  else if(A.ready) A.gain.gain.setTargetAtTime(0, A.ctx.currentTime, .05);
  save(); toast('Som ' + (cfg.sound?'ativo':'silenciado'), 'info');
}
$('btnSound').addEventListener('click', toggleSound);
$('btnStop').addEventListener('click', emergency);
$('btnCenter').addEventListener('click', ()=>{ cfg.trim = 0; syncControls(); save(); toast('Trim reposto a 0'); });
$('btnConnect').addEventListener('click', connect);
$('btnReset').addEventListener('click', ()=>{
  cfg = {...DEFAULTS, accent:cfg.accent, sound:cfg.sound, sim:cfg.sim};
  syncControls(); startTx(); save(); log('cmd','Ajustes repostos'); toast('Ajustes repostos');
});
$('btnRandom').addEventListener('click', ()=>{
  const R = (a,b)=>Math.round(a+Math.random()*(b-a));
  Object.assign(cfg, {max:R(45,95), gain:R(60,100), expo:R(0,70), dead:R(2,14), slew:R(25,95), trim:R(-6,6), mode:'custom'});
  syncControls(); save(); log('cmd','Afinação aleatória aplicada'); toast('Afinação aleatória aplicada','info');
});
$('btnExport').addEventListener('click', ()=>{
  download('carroble-perfil.json', JSON.stringify({app:'CarroBLE', v:3, cfg, profiles}, null, 2), 'application/json');
  toast('Configuração exportada');
});
$('btnImport').addEventListener('click', ()=> $('fileImport').click());
$('fileImport').addEventListener('change', e=>{
  const f = e.target.files && e.target.files[0]; if(!f) return;
  const rd = new FileReader();
  rd.onload = () => {
    try{
      const d = JSON.parse(rd.result);
      if(d.cfg) cfg = {...DEFAULTS, ...d.cfg};
      if(Array.isArray(d.profiles)) profiles = d.profiles;
      syncControls(); startTx(); renderProfiles(); save();
      log('cmd','Configuração importada'); toast('Configuração importada');
    }catch(err){ toast('Ficheiro inválido','err'); }
  };
  rd.readAsText(f); e.target.value = '';
});
function download(name, text, type){
  const blob = new Blob([text], {type});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  setTimeout(()=>URL.revokeObjectURL(url), 1500);
}

/* ---------- PERFIS DE CONDUÇÃO ----------
   Cada perfil é um conjunto guardado de todos os ajustes.
   Permite aplicar rapidamente uma configuração adequada a uma sala,
   corredor ou apresentação desportiva.
*/
function renderProfiles(){
  const q = $('profSearch').value.trim().toLowerCase();
  const sort = $('profSort').value;
  let list = profiles.filter(p => !q || (p.name+' '+(p.note||'')+' '+(p.tag||'')).toLowerCase().includes(q));
  list = list.slice().sort((a,b)=> sort==='name' ? a.name.localeCompare(b.name)
    : sort==='speed' ? (b.s.max||0)-(a.s.max||0) : (b.created||0)-(a.created||0));
  $('profCount').textContent = profiles.length;
  const el = $('profList');
  if(!list.length){ el.innerHTML = '<li class="empty">sem perfis — crie um com os ajustes atuais</li>'; return; }
  el.innerHTML = list.map(p=>`
    <li class="prof ${activeProfile===p.id?'active':''}" data-id="${p.id}">
      <div class="prof-top"><b>${esc(p.name)}</b><span class="count">${esc(p.tag||'kit')}</span></div>
      <p class="prof-spec">máx ${p.s.max}% · expo ${p.s.expo} · trim ${p.s.trim>0?'+':''}${p.s.trim} · ${p.s.rate} Hz</p>
      ${p.note?`<p class="prof-note">${esc(p.note)}</p>`:''}
      <div class="prof-btns">
        <button class="btn tiny primary" data-act="apply">Aplicar</button>
        <button class="btn tiny ghost" data-act="edit">Editar</button>
        <button class="btn tiny ghost" data-act="dup">Duplicar</button>
        <button class="btn tiny ghost" data-act="del">Eliminar</button>
      </div>
    </li>`).join('');
}
$('profList').addEventListener('click', e=>{
  const btn = e.target.closest('button[data-act]'); if(!btn) return;
  const li = e.target.closest('.prof'); const id = li.dataset.id;
  const p = profiles.find(x=>x.id===id); if(!p) return;
  const act = btn.dataset.act;
  if(act==='apply'){
    cfg = {...DEFAULTS, ...p.s}; activeProfile = id;
    syncControls(); startTx(); renderProfiles(); save();
    log('cmd','Perfil aplicado: ' + p.name); toast('Perfil «' + p.name + '» ativo'); blip([720,960],.08,'sine',.12);
  }
  if(act==='edit'){
    editingId = id; $('profForm').hidden = false;
    $('profName').value = p.name; $('profNote').value = p.note||''; $('profName').focus();
  }
  if(act==='dup'){
    const c = {...p, id:'p'+Date.now(), name:p.name+' (cópia)', created:Date.now()};
    profiles.push(c); renderProfiles(); save(); toast('Perfil duplicado');
  }
  if(act==='del'){
    const idx = profiles.findIndex(x=>x.id===id);
    undoBin = {p, idx};
    profiles.splice(idx,1);
    if(activeProfile===id) activeProfile = null;
    renderProfiles(); save();
    log('warn','Perfil eliminado: ' + p.name);
    toast('Perfil eliminado','warn',{label:'Anular', fn:()=>{
      profiles.splice(undoBin.idx,0,undoBin.p); renderProfiles(); save(); toast('Eliminação anulada');
    }});
  }
});
$('btnNewProfile').addEventListener('click', ()=>{
  editingId = null; $('profForm').hidden = false;
  $('profName').value = ''; $('profNote').value = ''; $('profName').focus();
});
$('btnProfCancel').addEventListener('click', ()=>{ $('profForm').hidden = true; editingId = null; });
$('profForm').addEventListener('submit', e=>{
  e.preventDefault();
  const name = $('profName').value.trim(); if(!name) return;
  const note = $('profNote').value.trim();
  if(editingId){
    const p = profiles.find(x=>x.id===editingId);
    if(p){ p.name = name; p.note = note; p.s = {...cfg}; }
    toast('Perfil atualizado');
  }else{
    const id = 'p'+Date.now();
    profiles.push({id, name, note, tag:'kit', created:Date.now(), s:{...cfg}});
    activeProfile = id; toast('Perfil criado e ativo');
  }
  $('profForm').hidden = true; editingId = null;
  renderProfiles(); save(); log('cmd','Perfil guardado: ' + name);
});
$('profSearch').addEventListener('input', renderProfiles);
$('profSort').addEventListener('change', renderProfiles);

/* ---------- FILTROS E EXPORTAÇÃO DO REGISTO ---------- */
$('logFilters').addEventListener('click', e=>{
  const b = e.target.closest('.chip'); if(!b) return;
  [...$('logFilters').children].forEach(c=>c.classList.toggle('on', c===b));
  S.logFilter = b.dataset.filter; renderLog();
});
$('btnLogClear').addEventListener('click', ()=>{ S.logs = []; renderLog(); toast('Registo limpo','info'); });
$('btnLogExport').addEventListener('click', ()=>{
  const rows = [['datahora','tipo','mensagem']].concat(
    S.logs.map(l=>[new Date(l.t).toISOString(), l.kind, '"'+l.msg.replace(/"/g,'""')+'"']));
  download('carroble-registo.csv', rows.map(r=>r.join(',')).join('\n'), 'text/csv');
  toast('Registo exportado');
});

/* ---------- INSTALAÇÃO PWA E FUNCIONAMENTO OFFLINE ----------
   PWA é uma aplicação web que pode ser instalada no dispositivo.
   O Service Worker guarda uma cópia dos ficheiros e permite abrir a consola
   sem Internet. A ligação Bluetooth continua sendo local ao dispositivo.
*/
function onlinePaint(){ $('badgeOffline').hidden = navigator.onLine; }
addEventListener('online', ()=>{ onlinePaint(); toast('Rede disponível','info'); });
addEventListener('offline', ()=>{ onlinePaint(); toast('Sem rede — a consola continua a funcionar','warn'); });

$('btnInstall').addEventListener('click', async ()=>{
  if(S.deferred){
    S.deferred.prompt();
    const r = await S.deferred.userChoice;
    log('link','Instalação: ' + r.outcome);
    S.deferred = null; $('btnInstall').hidden = true;
  }else{
    $('scrim').hidden = false; $('installHelp').hidden = false;
  }
});
$('btnInstallHelpClose').addEventListener('click', closeHelp);
$('scrim').addEventListener('click', closeHelp);
function closeHelp(){ $('scrim').hidden = true; $('installHelp').hidden = true; }
addEventListener('beforeinstallprompt', e=>{ e.preventDefault(); S.deferred = e; $('btnInstall').hidden = false; });
addEventListener('appinstalled', ()=>{
  $('badgeInstalled').hidden = false; $('btnInstall').hidden = true;
  log('link','Aplicação instalada'); toast('Consola instalada no dispositivo');
});
if(matchMedia('(display-mode: standalone)').matches){
  $('badgeInstalled').hidden = false; $('btnInstall').hidden = true;
}

let swReg = null;
if('serviceWorker' in navigator && location.protocol.startsWith('http')){
  addEventListener('load', ()=>{
    navigator.serviceWorker.register('./sw.js').then(reg=>{
      swReg = reg;
      if(reg.waiting) offerUpdate(reg.waiting);
      reg.addEventListener('updatefound', ()=>{
        const nw = reg.installing;
        if(!nw) return;
        nw.addEventListener('statechange', ()=>{
          if(nw.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(nw);
        });
      });
    }).catch(()=>{ log('warn','Service worker não registado'); });
  });
  navigator.serviceWorker.addEventListener('controllerchange', ()=>{
    if(window.__reloading) return; window.__reloading = true; location.reload();
  });
}
function offerUpdate(worker){
  toast('Nova versão da consola disponível','info',{label:'Atualizar', fn:()=>worker.postMessage('SKIP_WAITING')});
}

/* ---------- ARRANQUE DA APLICAÇÃO ----------
   Estas chamadas são executadas uma vez quando o ficheiro é carregado:
   recuperam dados, desenham as listas, iniciam o temporizador de envio,
   registam o estado inicial e começam o ciclo de animação.
*/
load();
syncControls();
renderProfiles();
sizeCanvas();
startTx();
onlinePaint();
S.lastOk = now();
log('link','Consola iniciada · protocolo 2 bytes int8');
log('cmd','Pronto: simulador ativo, ligue o carro quando quiser');
if(!navigator.bluetooth) log('warn','Browser sem Web Bluetooth — simulador disponível');
requestAnimationFrame(frame);
addEventListener('pointerdown', audioResume, {once:true});

})();