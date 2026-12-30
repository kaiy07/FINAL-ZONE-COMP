'use strict'
// CONTRA SQUAD online: salas, rodadas, loja, gás, dano, granadas e placar. Quem decide tudo é o servidor.
const crypto = require('crypto'), { Pacote } = require('./ws')
const ARENAS = require('./arenas.json')

// ===== AJUSTES (pode mudar à vontade) =====
const REGRAS = {
  vitorias: 4,          // rodadas para ganhar a partida
  loja: 15,             // segundos para comprar
  preparo: 5,           // segundos antes da rodada quando não há loja
  dinheiro: 500,        // moedas no começo
  abate: 300, primeiro: 200, vitoria: 1500, derrota: 900, consolo: 200,
  vida: 200, kits: 2, cura: 130,
  // Etapas do gás: [parado, andando, raio no fim, quanto o centro andou, dano por segundo]
  gas: [[20, 14, 33, .5, 6], [20, 13, 16.5, .8, 9], [20, 13, 0, 1, 13]], raio: 66,
  espera: 90,           // segundos esperando todo mundo carregar
  volta: 40             // segundos para reconectar antes de sair da partida
}
const TEMPO = REGRAS.gas.reduce((s, g) => s + g[0] + g[1], 0), LIMITE = 90
const TAM = { 0: 30, 1: 32, 2: 6, 3: 5, 4: 12, 16: 75, 17: 30, 18: 5, 19: 15, 20: 10, 21: 6 }
const DANO = { 0: 24, 1: 17, 2: 14, 3: 86, 4: 28, 16: 22, 17: 27, 19: 40, 20: 7, 21: 48 }
const RITMO = { 0: .107, 1: .073, 2: .82, 3: 1.45, 4: .29, 16: .088, 17: .062, 19: .26, 20: .36, 21: .42 }
const QUEDA = { 0: [30, 120, .45], 1: [14, 60, .35], 2: [8, 40, .2], 4: [15, 70, .4], 16: [30, 120, .5], 17: [35, 130, .5], 19: [55, 170, .6], 20: [7, 34, .2], 21: [18, 75, .42] }
const FURA = { 0: .61, 1: .38, 3: .81, 16: .67, 17: .58, 19: .66, 21: .52 }
const RARO = [1, 1.1, 1.2, 1.32], CABECA = 2.25
const COLETE = [0, 33, 50, 66], CAPA = [0, 33, 45, 57], VDUR = [0, 190, 225, 260], HDUR = [0, 70, 155, 240]
const PRECO = { gun: { 4: 400, 21: 700, 1: 900, 2: 1000, 0: 1500, 20: 1600, 17: 1700, 19: 1900, 3: 2200, 16: 2400 }, vest: [0, 300, 600, 1000], helm: [0, 200, 400, 700], nade: 250, kit: 200, fum: 150, sil: 300 }
const MAXI = { nade: 3, kit: 3, fum: 2 }, PISTOLA = w => w === 4 || w === 21, ESCOPETA = w => w === 2 || w === 20
const MUNI = w => w === 17 || w === 19 ? 0 : w === 20 ? 2 : w === 21 ? 4 : w
const CHUTE = { combo0: 22, combo1: 20, combo2: 24, combo3: 32 }

const agora = () => performance.now(), num = (v, a, b, d = 0) => Number.isFinite(v) ? Math.min(b, Math.max(a, v)) : d
const int = (v, a, b, d) => Number.isInteger(v) && v >= a && v <= b ? v : d
const r2 = v => Math.round(v * 100) / 100, sorteia = l => l[Math.floor(Math.random() * l.length)]
const nomeLimpo = s => String(s ?? '').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e<>]/g, '').trim().slice(0, 16) || 'Jogador'
const LETRAS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const codigo = n => Array.from(crypto.randomBytes(n), b => LETRAS[b % LETRAS.length]).join('')
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z), dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)

const salas = new Map(), fichas = new Map()

function arsenal(v) {
  const ok = Array.isArray(v) ? v : [], main = w => w in DANO && !PISTOLA(w)
  const a = main(ok[0]) ? ok[0] : 0, b = main(ok[1]) && ok[1] !== a ? ok[1] : a === 3 ? 0 : 3
  return [a, b, PISTOLA(ok[2]) ? ok[2] : 4]
}
function regrasDaSala(o) {
  o = o && typeof o === 'object' ? o : {}
  const lado = int(o.lado, 1, 4, 2), itens = int(o.itens, 0, 2, 1)
  return { cs: true, lado, max: lado * 2, itens, times: true, x1: false, armas: 0, abates: REGRAS.vitorias, tempo: 12, rodadas: REGRAS.vitorias * 2 - 1, cidade: -1 }
}

class Jogador {
  constructor(id, con, m) {
    this.id = id; this.con = con; this.on = true; this.ficha = crypto.randomBytes(18).toString('base64url')
    this.nome = nomeLimpo(m.nome); this.hero = int(m.hero, 0, 8, 0); this.look = int(m.look, 0, 60, 0)
    this.skins = Array.from({ length: 22 }, (_, i) => int(m.skins?.[i], 0, 99, 0)); this.arm = arsenal(m.arm)
    this.time = 0; this.k = 0; this.m = 0; this.din = REGRAS.dinheiro; this.pronto = false; this.morto = true; this.conversa = 0; this.voz = 0; this.vozT = 0
    this.x = this.y = this.z = this.f = 0; this.pose = 0; this.mov = [0, '', 0, 0, null]; this.cura = 0; this.vida = REGRAS.vida; this.zera()
  }
  // Só o básico: pistola e nada de proteção
  zera() { Object.assign(this, { g: [-1, -1, 4], r: [0, 0, 0], sc: [0, 0, 0], ex: [0, 0, 0], si: [0, 0, 0], slot: 2, vest: 0, vd: 0, helm: 0, hd: 0, nade: 0, kit: 0, fum: 0 }) }
  ficha0() { return { id: this.id, nome: this.nome, hero: this.hero, look: this.look, skins: this.skins, time: this.time, on: this.on, arm: this.arm, k: this.k, m: this.m } }
  manda(m, p) { if (this.on) this.con.manda(m, p) }
}

class Sala {
  constructor(op) {
    do this.cod = codigo(5); while (salas.has(this.cod))
    this.op = regrasDaSala(op); this.js = []; this.dono = 0; this.prox = 1; this.fase = 'sala'; this.mexeu = agora()
    this.rod = 0; this.placar = [0, 0]; this.perdeu = [0, 0]; this.granadas = new Map(); this.chao = new Map(); this.nid = 1; this.usadas = []
    salas.set(this.cod, this)
  }
  todos(m, menos, pulavel) { const p = new Pacote(m); for (const j of this.js) if (j !== menos) j.manda(p, pulavel) }
  lista(para) { for (const j of para ? [para] : this.js) j.manda({ k: 'sala', cod: this.cod, eu: j.id, dono: this.dono, op: this.op, js: this.js.map(q => q.ficha0()) }) }
  entra(con, m) {
    const j = new Jogador(this.prox++, con, m), n = [0, 1].map(t => this.js.filter(q => q.time === t).length)
    j.time = n[1] < n[0] ? 1 : 0; this.js.push(j); if (!this.dono) this.dono = j.id
    con.sala = this; con.jog = j; fichas.set(j.ficha, [this, j]); j.manda({ k: 'ficha', ficha: j.ficha }); this.mexeu = agora(); this.lista(); return j
  }
  sai(j, motivo) {
    const i = this.js.indexOf(j); if (i < 0) return
    this.js.splice(i, 1); fichas.delete(j.ficha); if (j.con) { j.con.sala = j.con.jog = null }
    if (motivo) j.manda({ k: 'erro', m: motivo, fora: 1 })
    if (!this.js.length) { this.acaba(); return }
    if (this.dono === j.id) this.dono = (this.js.find(q => q.on) || this.js[0]).id
    this.todos({ k: 'foi', id: j.id, nome: j.nome }); this.lista()
    if (this.emJogo() && this.fase !== 'fim') { const v = [0, 1].map(t => this.js.some(q => q.time === t)); if (!v[0] || !v[1]) this.termina(v[0] ? 0 : 1); else if (this.fase === 'luta') this.confere() }
  }
  emJogo() { return this.fase !== 'sala' }
  acaba() { salas.delete(this.cod); for (const j of this.js) { fichas.delete(j.ficha); if (j.con) j.con.sala = j.con.jog = null } this.js = []; this.fase = 'morta' }
  vai() { const a = this.arena; return { k: 'vai', op: this.op, x: a.m[0], z: a.m[1], r: LIMITE, cidade: this.cidade, guns: [-1, -1, 4], js: this.js.map(q => q.ficha0()), x1: true } }

  // ----- começo -----
  sorteiaArena() {
    if (this.usadas.length >= ARENAS.length) this.usadas = []
    const c = sorteia(ARENAS.filter(c => !this.usadas.includes(c.n))); this.usadas.push(c.n); this.cidade = c.n; this.arena = sorteia(c.a); this.gasP = sorteia(this.arena.G)
  }
  comeca() {
    this.fase = 'carregando'; this.ate = agora() + REGRAS.espera * 1000; this.aviso = 0; this.sorteiaArena()
    for (const j of this.js) { j.pronto = false; j.k = j.m = 0; j.din = REGRAS.dinheiro; j.morto = true; j.zera() }
    this.todos(this.vai())
  }
  rodada() {
    this.rod++; if (this.rod > 1) this.sorteiaArena()
    if (this.rod === REGRAS.vitorias) this.troca = !this.troca
    this.fase = 'compra'; this.espera = this.op.itens === 1 ? REGRAS.loja : REGRAS.preparo; this.ate = agora() + this.espera * 1000
    this.granadas.clear(); this.chao.clear(); this.caiu = [0, 0]; this.primeiro = false
    const novo = this.op.itens !== 1, cont = [0, 0], S = this.arena.S
    const c = S.map(l => ({ x: l.reduce((s, p) => s + p[0], 0) / l.length, z: l.reduce((s, p) => s + p[1], 0) / l.length }))
    for (const j of this.js) {
      if (j.morto || novo || this.rod === 1) j.zera()
      if (this.op.itens === 0) { j.g = [...j.arm]; j.slot = 0; j.vest = j.helm = 2; j.vd = VDUR[2]; j.hd = HDUR[2]; j.nade = 2; j.fum = 1 }
      j.kit = Math.max(REGRAS.kits, j.kit); if (!(j.g[j.slot] >= 0)) j.slot = j.g.findIndex(g => g >= 0)
      const l = this.troca ? 1 - j.time : j.time, p = S[l][cont[j.time]++ % S[l].length], de = c[l], pa = c[1 - l]
      Object.assign(j, { x: p[0], y: p[2], z: p[1], f: Math.atan2(pa.x - de.x, de.z - pa.z), vida: REGRAS.vida, morto: false, pose: 0, mov: [0, '', 0, 0, null], cura: 0, fechou: false, feriu: new Map(), ficha2: 3, tiroEm: agora(), espera2: new Map(), nasceu: [p[0], p[1]] })
    }
    if (this.op.itens === 2) this.espalha()
    for (const j of this.js) this.conta(j)
    this.pontos()
  }
  // Tudo que a tela de um jogador precisa para entrar nesta rodada
  conta(j) {
    j.manda({ k: 'r', n: this.rod, s: Math.max(0, r2((this.ate - agora()) / 1000)) * +(this.fase === 'compra'), city: [this.arena.m[0], this.arena.m[1], this.cidade], gas: this.gasP })
    for (const q of this.js) j.manda(this.ar(q))
    for (const q of this.js) j.manda({ k: 'n', id: q.id, x: q.x, y: q.y, z: q.z, f: q.f, ...(q.morto ? { morto: 1 } : {}) })
    j.manda(this.iv(j, 1)); this.peca(j); if (this.op.itens === 2) j.manda({ k: 'L', l: [...this.chao.values()].map(o => o.q) })
  }
  ar(q) { return { k: 'ar', id: q.id, g: q.g, r: q.r, si: q.si, h: q.helm, v: q.vest } }
  iv(j, nv, pg) {
    const am = Array(24).fill(0); for (const w of j.g) if (w >= 0) am[MUNI(w)] += w === 18 ? 8 : w === 16 ? 150 : TAM[w] * 4
    return { k: 'iv', a: nv ? -1 : 1e9, nv: nv ? 1 : 0, ...(nv ? {} : { delta25: true }), g: j.g, m: j.g.map((w, i) => w < 0 ? 0 : Math.round(TAM[w] * (j.ex[i] ? 1.5 : 1))), am, it: [j.nade, j.fum, j.kit, 0, 0], r: j.r, sc: j.sc, ex: j.ex, si: j.si, h: j.helm, v: j.vest, sh: COLETE[j.vest], co: 0, din: j.din, s: j.slot, ...(pg ? { pg } : {}) }
  }
  peca(j) { j.manda({ k: 'pc', v: [j.vest, Math.ceil(j.vd), j.helm, Math.ceil(j.hd)] }) }
  pontos() { this.todos({ k: 'p', js: this.js.map(j => [j.id, j.k, j.m]), t: this.placar, falta: 0 }) }
  paga(j, n, t) { if (this.op.itens !== 1) return; j.din = Math.min(9999, j.din + n); j.manda({ k: '$', din: j.din, n, t }) }

  // ----- a cada instante -----
  passo(t) {
    if (this.fase === 'sala') return
    for (const j of [...this.js]) {
      if (j.on && t - j.con.vistoJogo > (this.fase === 'carregando' ? 75000 : 20000)) j.con.acaba()
      if (!j.on && t - j.caiu > REGRAS.volta * 1000) this.sai(j)
    }
    if (this.fase === 'morta') return
    if (this.fase === 'carregando') {
      const f = this.js.filter(j => !j.pronto)
      if (!f.length) { this.rodada(); return }
      if (t > this.ate) { for (const j of f) this.sai(j, 'O jogo demorou demais para carregar neste aparelho.'); if (this.fase === 'carregando') this.rodada(); return }
      if (t > this.aviso) { this.aviso = t + 1000; this.todos({ k: 'aguarde', m: 'CARREGANDO  ·  ' + f.map(j => j.nome).join(', ').slice(0, 60) }) }
      return
    }
    if (this.fase === 'fim') { if (t > this.ate) { this.todos({ k: 'retorno' }); this.acaba() } return }
    const falta = (this.ate - t) / 1000
    if (this.fase === 'compra') {
      if (this.op.itens === 1 && falta > 3.6 && this.js.every(j => j.fechou || !j.on)) this.ate = t + 3500
      if (falta <= 0) { this.fase = 'luta'; this.inicio = t; this.ate = t + TEMPO * 1000; this.gasT = t }
    } else if (this.fase === 'luta') { this.estoura(t); if (this.fase === 'luta') this.queima(t) }
    else if (this.fase === 'fimrod' && falta <= 0) {
      if (this.placar[this.venceu] >= REGRAS.vitorias) this.termina(this.venceu); else this.rodada()
      return
    }
    if (this.fase === 'luta' && this.js.length) this.confere()
    this.foto(t)
  }
  zona(e) {
    const G = REGRAS.gas, c = this.arena.m, g = this.gasP, em = i => i < 0 ? [REGRAS.raio, 0] : [G[i][2], G[i][3]]; let i = 0, t = e
    while (i < G.length - 1 && t >= G[i][0] + G[i][1]) { t -= G[i][0] + G[i][1]; i++ }
    const [para, anda, , , dano] = G[i], A = em(i - 1), B = em(i), k = t >= para ? Math.min(1, (t - para) / anda) : 0, q = A[1] + (B[1] - A[1]) * k
    return { x: c[0] + (g[0] - c[0]) * q, z: c[1] + (g[1] - c[1]) * q, r: Math.max(.15, A[0] + (B[0] - A[0]) * k), dano: dano + Math.max(0, e - TEMPO) * 2.5 }
  }
  queima(t) {
    const dt = (t - this.gasT) / 1000; if (dt < .25) return; this.gasT = t
    const z = this.zona((t - this.inicio) / 1000)
    for (const j of this.js) if (!j.morto && dist(j, z) > z.r) { j.vida -= z.dano * dt; if (j.vida <= 0) this.morre(j, null, { w: -1 }) }
  }
  foto(t) {
    const e = this.fase === 'compra' ? 0 : this.fase === 'luta' ? (t - this.inicio) / 1000 : this.parou || 0, z = this.zona(e)
    const p = this.js.map(j => {
      const v = j.mov, F = (j.pose & 79) | (v[0] & 12160) | (j.morto ? 16 : 0) | (j.y < -2.35 ? 32 : 0) | (j.cura ? 4096 : 0)
      return [j.id, r2(j.x), r2(j.y), r2(j.z), r2(j.f), F, v[1], r2(v[2]), r2(v[3]), j.slot, Math.max(0, Math.ceil(j.vida)), COLETE[j.vest], ...(v[4] ? [v[4]] : [])]
    })
    this.todos({ k: 's', t: Math.round(t), g: 0, z: [r2(z.r), this.rod, 0, Math.max(0, Math.ceil(TEMPO - e)), r2(e)], p, buy: this.fase === 'compra' ? Math.max(0, r2((this.ate - t) / 1000)) : 0 }, null, true)
  }
  confere() {
    const v = [0, 1].map(t => this.js.filter(j => j.time === t && !j.morto).length); if (v[0] && v[1]) return
    const w = v[0] ? 0 : v[1] ? 1 : this.caiu[0] === this.caiu[1] ? +(Math.random() < .5) : this.caiu[0] > this.caiu[1] ? 0 : 1
    this.parou = (agora() - this.inicio) / 1000; this.venceu = w; this.placar[w]++; this.perdeu[w] = 0; this.perdeu[1 - w]++
    this.fase = 'fimrod'; this.ate = agora() + 5000; this.granadas.clear(); this.pontos(); this.todos({ k: 'R', v: w + 1 })
    for (const j of this.js) j.time === w ? this.paga(j, REGRAS.vitoria, 'Round vencido') : this.paga(j, REGRAS.derrota + Math.min(3, this.perdeu[1 - w] - 1) * REGRAS.consolo, 'Round perdido')
  }
  termina(w) {
    this.fase = 'fim'; this.ate = agora() + 12000; this.granadas.clear()
    this.todos({ k: 'fim', venceu: w, js: this.js.map(j => [j.id, j.k, j.m]), t: this.placar })
  }

  // ----- combate -----
  // Cabeça: só o capacete protege. Corpo: só o colete. A proteção gasta e quebra.
  fere(b, d, a, cab) {
    if (b.morto || this.fase !== 'luta' || a && a !== b && a.time === b.time || !(d > 0)) return 0
    if (cab) d *= CABECA
    const p = cab ? CAPA[b.helm] : COLETE[b.vest], r = cab ? b.hd : b.vd
    if (p && r > 0) {
      const s = Math.min(d, r, Math.round(d * p / 100)); d -= s; if (cab) b.hd -= s; else b.vd -= s; b.mexeuPeca = true
      if ((cab ? b.hd : b.vd) <= .01) { this.todos({ k: 'q', id: b.id, c: cab ? 1 : 0, l: cab ? b.helm : b.vest, por: a?.id }); if (cab) b.helm = b.hd = 0; else b.vest = b.vd = 0; this.todos(this.ar(b), b) }
    }
    b.vida -= d; if (a && a !== b) b.feriu.set(a.id, agora()); return d
  }
  avisa(b, a, d, cab) {
    if (b.mexeuPeca) { b.mexeuPeca = false; this.peca(b) }
    if (!(d > 0)) return
    const m = { k: 'h', em: b.id, de: a ? a.id : b.id, d: Math.round(d), c: cab ? 1 : 0 }; b.manda(m); if (a && a !== b) a.manda(m)
  }
  bate(b, d, a, extra = {}) { const n = this.fere(b, d, a, extra.c); this.avisa(b, a, n, extra.c); if (b.vida <= 0 && !b.morto) this.morre(b, a, extra); return n }
  morre(b, a, { w = -1, c = 0, o } = {}) {
    const t = agora(); b.morto = true; b.vida = 0; b.m++; b.cura = 0; this.caiu[b.time] = t
    if (!a && b.feriu.size) { const [id, em] = [...b.feriu].sort((p, q) => q[1] - p[1])[0]; if (w !== -1 && t - em < 6000) a = this.js.find(j => j.id === id) }
    const aj = [...b.feriu].filter(([id, em]) => id !== a?.id && t - em < 12000).map(q => q[0])
    if (a && a !== b) { a.k++; this.paga(a, REGRAS.abate, 'Abate'); if (!this.primeiro) { this.primeiro = true; this.paga(a, REGRAS.primeiro, 'Primeiro abate') } }
    this.todos({ k: 'm', id: b.id, por: a ? a.id : 0, aj, w, c: c ? 1 : 0, ...(o ? { o } : {}) }); this.pontos()
    if (this.op.itens === 2) this.derruba(b)
  }
  atira(j, s, slot) {
    const w = j.g[slot]; if (!(w in DANO)) return
    const t = agora(); j.ficha2 = Math.min(Math.max(2, .7 / RITMO[w]), j.ficha2 + (t - j.tiroEm) / 1000 / (RITMO[w] * .88)); j.tiroEm = t
    if (j.ficha2 < 1) return; j.ficha2--
    const [, cx, cy, cz, yaw, pitch, , , H] = s; if (![cx, cy, cz, yaw, pitch].every(Number.isFinite) || Math.hypot(cx - j.x, cz - j.z) > 16) return
    const dx = Math.sin(yaw) * Math.cos(pitch), dy = -Math.sin(pitch), dz = -Math.cos(yaw) * Math.cos(pitch), soma = new Map(), pel = ESCOPETA(w), fins = []
    for (const h of Array.isArray(H) ? H.slice(0, pel ? 9 : 1) : []) {
      const b = Array.isArray(h) && this.js.find(q => q.id === h[0]); if (!b || b === j || b.time === j.time) continue
      const d = dist3(j, b), ux = b.x - cx, uy = b.y + 1.2 - cy, uz = b.z - cz, fr = ux * dx + uy * dy + uz * dz
      if (d > (pel ? 60 : 340) || fr < -3 || Math.sqrt(Math.max(0, ux * ux + uy * uy + uz * uz - fr * fr)) > 5 + d * .09) continue
      const q = QUEDA[w], k = q && d > q[0] ? 1 + (q[2] - 1) * Math.min(1, (d - q[0]) / (q[1] - q[0])) : 1, o = soma.get(b) || { d: 0, c: 0 }
      if (b.morto) continue
      o.d += this.fere(b, DANO[w] * RARO[j.r[slot]] * k * (h[2] ? FURA[w] || 0 : 1), j, !!h[1]); if (h[1]) o.c = 1; soma.set(b, o)
      if (!fins.length || pel && fins.length < 4) fins.push([b.x, b.y + (h[1] ? 2.3 : 1.5), b.z])
    }
    while (fins.length < (pel ? 4 : 1)) { const a = pel ? .07 : 0, u = dx + (Math.random() - .5) * a * 2, v = dy + (Math.random() - .5) * a * 2, q = dz + (Math.random() - .5) * a * 2, L = pel ? 34 : 130; fins.push([cx + u * L, cy + v * L, cz + q * L]) }
    this.todos({ k: 'f', id: j.id, w, p: fins.flat().map(r2), h: [...soma.keys()].map(b => b.id) }, j)
    for (const [b, o] of soma) { this.avisa(b, j, o.d, o.c); if (b.vida <= 0 && !b.morto) this.morre(b, j, { w, c: o.c }) }
  }
  // Golpes e poderes: confere alvo, distância e intervalo
  alvo(j, id, perto, chave) {
    const b = this.js.find(q => q.id === id); if (!b || b.morto || b.time === j.time || dist3(j, b) > perto) return null
    const t = agora(), k = chave + id; if ((j.espera2.get(k) || 0) > t) return null; j.espera2.set(k, t + 220); return b
  }
  comando(j, c, slot) {
    if (!Array.isArray(c) || this.fase !== 'luta' || j.morto) { if (Array.isArray(c) && c[0] === 'H') j.cura = c[1] ? 1 : 0; return }
    const k = c[0]
    if (k === 's') this.atira(j, c, slot)
    else if (k === 'H') j.cura = c[1] && j.kit > 0 ? 1 : 0
    else if (k === 'kit') { const t = agora(); j.cura = 0; if (j.kit > 0 && j.vida < REGRAS.vida && !(j.kitEm > t)) { j.kitEm = t + 1800; j.kit--; j.vida = Math.min(REGRAS.vida, j.vida + REGRAS.cura) } j.manda({ k: 'supplies', kit: j.kit, nade: j.nade }) }
    else if (k === 'grenade') this.lanca(j, c)
    else if (k === 'boom') { const n = this.granadas.get(c[1]); if (n?.fim && !n.levou.has(j.id)) { n.levou.add(j.id); this.explode(j, n) } }
    else if (k === 'melee') { const b = this.alvo(j, c[1], 5, 'm'); if (b) this.bate(b, 22, j, { o: 'Soco' }) }
    else if (k === 'kick') { const b = this.alvo(j, c[1], 6, 'k'), p = CHUTE[c[2]]; if (b && p) { this.bate(b, p * .5 * (j.mov[0] & 1024 && j.mov[4]?.[1] === 1 ? 1.2 : 1), j, { o: 'Capoeira' }); if (!b.morto) { const a = Math.atan2(b.x - j.x, j.z - b.z), e = .814; b.manda({ k: 'e', id: b.id, t: 'push', x: r2(Math.sin(a) * e), z: r2(-Math.cos(a) * e) }); if (c[2] === 'combo3') this.todos({ k: 'e', id: b.id, t: 'tomba' }) } } }
    else if (k === 'cut') { const b = j.hero === 0 && this.alvo(j, c[1], 14, 'c'); if (b) this.bate(b, 50, j, { o: 'Corte' }) }
    else if (k === 'soco') { const b = j.hero === 8 && this.alvo(j, c[1], 7, 'g'); if (b) this.bate(b, 35, j, { o: 'Gancho' }) }
    else if (k === 'light') { const b = j.hero === 4 && this.alvo(j, c[1], 13, 'l'); if (b) this.todos({ k: 'e', id: b.id, t: 'cego' }) }
    else if (k === 'wall') { if (j.hero === 1) this.todos({ k: 'w', id: j.id, x: r2(j.x), y: r2(j.y), z: r2(j.z), f: r2(j.f) }, j) }
    else if (k === 'fx') { const v = c[1]; if (j.hero >= 7 && Array.isArray(v) && v.length < 9 && v.every(Number.isFinite)) this.todos({ k: 'fx', id: j.id, v: v.map(r2) }, j) }
    else if (k === 'T') this.pega(j, c[1])
  }
  lanca(j, c) {
    const fum = !!c[4], t = num(c[1], 0, 8, 2.5), p = c[2], f = c[3]; if (!Array.isArray(p) || !Array.isArray(f) || ![...p, ...f].every(Number.isFinite) || p.length !== 6 || f.length !== 3) return
    if (!(fum ? j.fum-- > 0 : j.nade-- > 0)) { j.fum = Math.max(0, j.fum); j.nade = Math.max(0, j.nade); return }
    if (Math.hypot(p[0] - j.x, p[2] - j.z) > 6 || Math.hypot(f[0] - j.x, f[2] - j.z) > 170) return
    const n = { n: this.nid++, por: j, x: f[0], y: f[1], z: f[2], em: agora() + t * 1000, fum, levou: new Set() }; this.granadas.set(n.n, n)
    this.todos({ k: 'g', n: n.n, id: j.id, p: p.map(r2), t, hot: 0, fum: fum ? 1 : 0 })
  }
  estoura(t) {
    for (const n of this.granadas.values()) {
      if (n.fim) { if (t > n.fim) this.granadas.delete(n.n); continue }
      if (t < n.em) continue
      n.fim = t + 2500; this.todos({ k: 'G', n: n.n, x: r2(n.x), y: r2(n.y), z: r2(n.z), t: n.fum ? 2 : 1 }); if (n.fum) n.levou = new Set(this.js.map(j => j.id))
    }
  }
  // Cada tela confere se havia parede no caminho; a conta do dano é feita aqui.
  explode(b, n) {
    const d = Math.hypot(b.x - n.x, b.y + 1 - n.y, b.z - n.z), a = this.js.includes(n.por) ? n.por : null; if (d > 9) return
    if (a && a !== b && a.time === b.time) return
    this.bate(b, 118 * Math.max(0, 1 - d / 8) ** .8 * (a === b ? .6 : 1), a, { o: 'Granada', w: -2 })
  }

  // ----- loja -----
  compra(j, k, v) {
    if (this.fase !== 'compra' || this.op.itens !== 1 || j.morto) return
    v = int(v, 0, 30, 0); const P = PRECO[k], p = Object.hasOwn(PRECO, k) ? typeof P === 'number' ? P : P[v] : 0
    const nega = () => j.manda(this.iv(j, 1, { cp: -1 })); if (!p || j.din < p) return nega()
    if (k === 'gun') {
      if (v === 4 ? j.g[2] === 4 && j.r[2] >= 2 : j.g.includes(v)) return nega()
      const s = PISTOLA(v) ? 2 : j.g[0] < 0 ? 0 : j.g[1] < 0 ? 1 : j.slot < 2 ? j.slot : 0
      j.g[s] = v; j.r[s] = v === 4 ? 2 : 0; j.sc[s] = j.ex[s] = j.si[s] = 0; j.slot = s
    } else if (k === 'vest') { if (v < j.vest || v === j.vest && j.vd >= VDUR[v] - .5) return nega(); j.vest = v; j.vd = VDUR[v] }
    else if (k === 'helm') { if (v < j.helm || v === j.helm && j.hd >= HDUR[v] - .5) return nega(); j.helm = v; j.hd = HDUR[v] }
    else if (k === 'sil') { const s = [j.slot, 0, 1, 2].find(s => j.g[s] >= 0 && !j.si[s] && j.g[s] !== 3); if (s === undefined) return nega(); j.si[s] = 1 }
    else { if (j[k] >= MAXI[k]) return nega(); j[k]++ }
    j.din -= p; j.manda(this.iv(j, 1, { cp: 1 })); this.peca(j); this.todos(this.ar(j), j)
  }

  // ----- armas pelo mapa -----
  poe(t, x, y, z, o = {}) { const n = this.nid++, q = [n, t, r2(x), r2(y), r2(z), o.rar || 0, o.lv || 0, (o.sil ? 4 : 0) | (o.ext ? 2 : 0), r2(Math.random() * 6), 0, o.qt || 0, o.am || 0, o.de || 0]; this.chao.set(n, { q, t, x, y, z, rar: 0, lv: 0, ...o }); return q }
  espalha() {
    const L = [...this.arena.I].sort(() => Math.random() - .5), A = [0, 0, 1, 1, 2, 3, 16, 17, 17, 19, 19, 20, 21], raro = () => { const r = Math.random(); return r < .6 ? 0 : r < .87 ? 1 : 2 }
    L.forEach((p, i) => {
      if (i < 20) { const w = i < A.length ? A[i] : sorteia([0, 1, 17, 19, 2]); this.poe(w, ...[p[0], p[2], p[1]], { rar: raro() }) }
      else { const t = sorteia([6, 6, 7, 7, 8, 13, 22, 6, 7]); this.poe(t, p[0], p[2], p[1], t < 8 ? { lv: 1 + raro() } : { qt: 1 }) }
    })
  }
  derruba(b) {
    const l = []; b.g.forEach((w, i) => { if (w >= 0 && !(w === 4 && !b.r[i])) l.push(this.poe(w, b.x + (i - 1) * 1.1, b.y, b.z + .6, { rar: b.r[i], sil: b.si[i], ext: b.ex[i] })) })
    if (b.kit) l.push(this.poe(8, b.x, b.y, b.z - .9, { qt: b.kit })); if (b.nade) l.push(this.poe(13, b.x + 1, b.y, b.z - .9, { qt: b.nade }))
    if (l.length) this.todos({ k: 'A', l })
  }
  pega(j, n) {
    const o = this.chao.get(n); if (!o || dist(j, o) > 6 || Math.abs(o.y - j.y) > 5) return
    const t = o.t, l = [], pg = { t, qt: o.qt, lv: o.lv, rar: o.rar }; let mais = 0
    if (t in DANO) {
      const s = PISTOLA(t) ? 2 : j.g[0] < 0 ? 0 : j.g[1] < 0 ? 1 : j.slot < 2 ? j.slot : 0, v = j.g[s]
      if (v >= 0) l.push(this.poe(v, o.x, o.y, o.z, { rar: j.r[s], sil: j.si[s], ext: j.ex[s], de: j.id }))
      j.g[s] = t; j.r[s] = o.rar; j.si[s] = o.sil ? 1 : 0; j.ex[s] = o.ext ? 1 : 0; j.sc[s] = 0; j.slot = s; mais = t === 16 ? 75 : TAM[t] * 2
    } else if (t === 6) { const d = o.du ?? VDUR[o.lv]; if (o.lv < j.vest || o.lv === j.vest && d <= j.vd) return; if (j.vest) l.push(this.poe(6, o.x, o.y, o.z, { lv: j.vest, du: j.vd, de: j.id })); j.vest = o.lv; j.vd = d }
    else if (t === 7) { const d = o.du ?? HDUR[o.lv]; if (o.lv < j.helm || o.lv === j.helm && d <= j.hd) return; if (j.helm) l.push(this.poe(7, o.x, o.y, o.z, { lv: j.helm, du: j.hd, de: j.id })); j.helm = o.lv; j.hd = d }
    else if (t === 8) j.kit = Math.min(6, j.kit + (o.qt || 1)); else if (t === 13) j.nade = Math.min(4, j.nade + (o.qt || 1)); else if (t === 22) j.fum = Math.min(4, j.fum + (o.qt || 1)); else return
    this.chao.delete(n); this.todos({ k: 'X', n }); if (l.length) this.todos({ k: 'A', l })
    if (mais) j.manda({ k: 'ammo25', am: MUNI(t), qt: mais })
    j.manda({ ...this.iv(j, 0, pg), troca: t in DANO ? 1 : 0 }); this.peca(j); this.todos(this.ar(j), j)
  }

  // ----- o que chega de cada jogador -----
  quadros(j, m) {
    if (!Array.isArray(m.q) || this.fase === 'carregando' || this.fase === 'fim') return
    for (const q of m.q.slice(-45)) {
      if (!Array.isArray(q)) continue
      const p = q[9], certo = Array.isArray(p) && p[6] === this.rod
      if (!certo || j.morto) continue
      if (this.fase !== 'compra' && p.slice(0, 4).every(Number.isFinite) && Math.hypot(p[0] - this.arena.m[0], p[2] - this.arena.m[1]) < LIMITE + 14 && Math.abs(p[1]) < 400) { j.x = p[0]; j.y = p[1]; j.z = p[2] }
      if (Number.isFinite(p[3])) j.f = p[3]; j.pose = int(p[4], 0, 127, 0); const antes = j.slot; j.slot = int(p[5], 0, 3, 3)
      const v = q[10]; if (Array.isArray(v)) j.mov = [int(v[0], 0, 65535, 0), typeof v[1] === 'string' && /^[\w-]{0,24}$/.test(v[1]) ? v[1] : '', num(v[2], 0, 30), num(v[3], 0, 30), Array.isArray(v[4]) && v[4].length < 14 && v[4].every(z => Number.isFinite(z) || typeof z === 'string' && z.length < 24) ? v[4] : null]
      const slot = j.g[j.slot] >= 0 ? j.slot : antes
      for (const c of [...(Array.isArray(q[6]) ? q[6] : []), ...(Array.isArray(q[7]) ? q[7] : [])].slice(0, 40)) this.comando(j, c, slot)
    }
  }
  fala(j, m) {
    const t = agora(), quem = this.emJogo() ? this.js.filter(q => q.time === j.time) : this.js
    if (m.k === 'chat') { const s = String(m.text ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 180); if (!s || t - j.conversa < 600) return; j.conversa = t; const p = new Pacote({ k: 'chat', id: j.id, nome: j.nome, text: s }); for (const q of quem) q.manda(p); return }
    if (t - j.vozT > 1000) { j.vozT = t; j.voz = 0 } if (++j.voz > 26 || typeof m.text !== 'string' || m.text.length > 3000 || !/^[A-Za-z0-9+/=]+$/.test(m.text)) return
    const p = new Pacote({ k: 'voice', id: j.id, text: m.text }); for (const q of quem) if (q !== j) q.manda(p, true)
  }
}

function volta(con, m) {
  const F = typeof m.ficha === 'string' && fichas.get(m.ficha); if (!F) { con.manda({ k: 'semvolta' }); return }
  const [s, j] = F; if (j.con && j.con !== con) { const v = j.con; v.sala = v.jog = null; v.acaba() }
  j.con = con; j.on = true; con.sala = s; con.jog = j; s.lista()
  if (!s.emJogo()) return
  if (!m.vai) { j.pronto = false; j.manda(s.vai()) }
  if (s.fase === 'carregando') { j.manda({ k: 'resumed', phase: 'loading' }); return }
  if (!m.vai) return                                // a tela ainda vai abrir a partida e avisar que está pronta
  const same = m.rod === s.rod; j.manda({ k: 'resumed', phase: s.fase, same, pos: [j.x, j.y, j.z, j.f], life: Math.ceil(j.vida), kit: j.kit, nade: j.nade, buy: s.fase === 'compra' ? Math.max(0, (s.ate - agora()) / 1000) : 0 })
  if (!same) s.conta(j); else { for (const q of s.js) if (q !== j) j.manda(s.ar(q)); s.peca(j) }
  j.manda({ k: 'p', js: s.js.map(q => [q.id, q.k, q.m]), t: s.placar, falta: 0 })
  if (s.fase === 'fimrod') j.manda({ k: 'R', v: s.venceu + 1 }); if (s.fase === 'fim') j.manda({ k: 'fim', venceu: s.placar[0] > s.placar[1] ? 0 : 1, js: s.js.map(q => [q.id, q.k, q.m]), t: s.placar })
}

function conecta(con) {
  con.vistoJogo = agora(); con.manda({ k: 'oi', cs: true, nome: 'FINAL ZONE CS', cidades: ARENAS.map(c => c.n) })
  con.aoFim = () => { const j = con.jog, s = con.sala; if (!j || j.con !== con) return; j.on = false; j.caiu = agora(); if (s.js.every(q => !q.on) && !s.emJogo()) s.vazia = agora(); s.lista() }
  con.aoMsg = m => {
    con.vistoJogo = agora(); const s = con.sala, j = con.jog, k = m.k
    if (k === 'ping') { con.manda({ k: 'pong', t: num(m.t, 0, 1e15), s: Math.round(agora()) }); return }
    if (k === 'volta') { volta(con, m); return }
    if (k === 'sair') { if (s) s.sai(j); return }
    if (k === 'criar' || k === 'entrar') {
      if (s) s.sai(j)
      if (k === 'criar') { if (salas.size >= 300) { con.manda({ k: 'erro', m: 'O servidor está cheio. Tente daqui a pouco.' }); return } new Sala(m.op).entra(con, m); return }
      const a = salas.get(String(m.cod || '').toUpperCase().replace(/[^A-Z0-9]/g, ''))
      if (!a) con.manda({ k: 'erro', m: 'Sala não encontrada. Confira o código.' })
      else if (a.emJogo()) con.manda({ k: 'erro', m: 'Essa partida já começou. Peça para criarem outra sala.' })
      else if (a.js.length >= a.op.max) con.manda({ k: 'erro', m: 'Essa sala está cheia.' })
      else a.entra(con, m)
      return
    }
    if (!s || !j) return
    s.mexeu = agora()
    if (k === 'i') s.quadros(j, m)
    else if (k === 'chat' || k === 'voice') s.fala(j, m)
    else if (k === 'cp') s.compra(j, m.t, m.v)
    else if (k === 'lp') j.fechou = !!m.v
    else if (k === 'pronto') { if (s.fase === 'carregando') j.pronto = true; else if (s.emJogo() && !j.pronto) { j.pronto = true; s.conta(j); s.pontos() } }
    else if (s.emJogo()) return
    else if (k === 'time') { j.time = m.v ? 1 : 0; s.lista() }
    else if (k === 'arm') { j.arm = arsenal(m.v); s.lista() }
    else if (j.id !== s.dono) return
    else if (k === 'op') { const o = regrasDaSala(m.op); if (o.max < s.js.length) { j.manda({ k: 'erro', m: 'Tem gente demais para ' + o.lado + 'x' + o.lado + '.' }); s.lista(j); return } s.op = o; s.lista() }
    else if (k === 'tira') { const q = s.js.find(q => q.id === m.id); if (q && q !== j) s.sai(q, 'O dono tirou você da sala.') }
    else if (k === 'comecar') { const n = [0, 1].map(t => s.js.filter(q => q.on && q.time === t).length); if (n[0] !== s.op.lado || n[1] !== s.op.lado) j.manda({ k: 'erro', m: 'Os dois times precisam ter ' + s.op.lado + ' jogador' + (s.op.lado > 1 ? 'es' : '') + '.' }); else s.comeca() }
  }
}

setInterval(() => {
  const t = agora()
  for (const s of [...salas.values()]) try {
    if (s.fase === 'sala') { for (const j of [...s.js]) if (!j.on && t - j.caiu > 30000) s.sai(j); if (t - s.mexeu > 45 * 60000) { for (const j of [...s.js]) s.sai(j, 'A sala ficou parada e foi fechada.') } }
    else s.passo(t)
  } catch (e) { console.error('sala', s.cod, e); if ((s.erros = (s.erros || 0) + 1) > 40) { try { s.todos({ k: 'erro', m: 'A sala teve um problema e foi fechada.', fora: 1 }); s.acaba() } catch { salas.delete(s.cod) } } }
}, 50)
module.exports = { conecta, nomeLimpo, codigo, info: () => ({ salas: salas.size, jogadores: fichas.size }), existe: c => salas.has(c), REGRAS }
