'use strict'
// SQUAD, MATA-MATA e BATTLE ROYALE com código. O servidor junta as equipes e repassa a partida entre os celulares.
const crypto = require('crypto'), { Pacote } = require('./ws'), { nomeLimpo, codigo } = require('./cs')

// ===== AJUSTES =====
const BUSCA = 10          // segundos procurando outros squads antes de completar com bots
const SQUADS = 7          // máximo de squads de gente de verdade por partida
const ABATES = 15         // mata-mata: abates para vencer
const RENASCE = 3         // mata-mata: segundos para voltar
const CARREGA = 100       // segundos esperando todos carregarem
const VOLTA = 22          // segundos para reconectar
const LIMITE = { br: 4, rank: 4, dm: 12, royal: 30 }, LETRA = { br: 'S', rank: 'S', dm: 'M', royal: 'B' }

const agora = () => performance.now(), int = (v, a, b, d) => Number.isInteger(v) && v >= a && v <= b ? v : d
const equipes = new Map(), partidas = new Set(), chaves = new Map()

function perfil(con, m) { con.nome = nomeLimpo(m.name); con.hero = int(m.hero, 0, 8, 0); con.look = int(m.look, 0, 60, 0) }

class Equipe {
  constructor(mode) { do this.cod = LETRA[mode] + codigo(5); while (equipes.has(this.cod)); equipes.set(this.cod, this); this.mode = mode; this.gente = []; this.fila = 0 }
  conta(erro) { for (const c of this.gente) c.manda({ k: 'team', code: this.cod, names: this.gente.map(q => q.nome), leader: c === this.gente[0], queued: !!this.fila }) }
  entra(c) { this.gente.push(c); c.equipe = this; this.fila = 0; this.conta() }
  sai(c) { const i = this.gente.indexOf(c); if (i < 0) return; this.gente.splice(i, 1); c.equipe = null; this.fila = 0; if (this.gente.length) this.conta(); else equipes.delete(this.cod) }
}

class Partida {
  constructor(mode, times) {
    this.mode = mode; this.seed = crypto.randomInt(1, 1e9); this.gente = []; this.foi = false; this.criada = agora(); this.mortos = new Map(); this.itens = new Set(); this.fixos = new Map(); this.carros = new Map(); this.linhas = new Map(); this.novas = new Map(); this.voltas = new Map(); this.fim = false
    times.forEach((t, i) => t.forEach(c => { const id = this.gente.length; this.gente.push({ id, team: i, nick: c.nome, hero: c.hero, look: c.look, con: c, on: true, pronto: false, chave: crypto.randomBytes(18).toString('base64url') }) }))
    this.placar = this.gente.map(() => 0); this.host = 0; this.grupos = times.length; partidas.add(this)
    const players = this.gente.map(({ id, team, nick, hero, look }) => ({ id, team, nick, hero, look }))
    for (const j of this.gente) { chaves.set(j.chave, [this, j]); j.con.partida = this; j.con.jog = j; j.con.manda({ k: 'match', mode, seed: this.seed, host: 0, me: j.id, players, groups: this.grupos, resume: j.chave }) }
  }
  todos(m, menos, pulavel) { const p = new Pacote(m); for (const j of this.gente) if (j !== menos && j.on && j.pronto) j.con.manda(p, pulavel) }
  vivos() { return this.gente.filter(j => !j.saiu) }
  // Quem comanda os bots. Se cair, passa para outro na hora.
  novoHost() { const h = this.gente[this.host]; if (h && h.on && !h.saiu && (h.pronto || !this.foi)) return; const n = this.gente.find(j => j.on && !j.saiu && j.pronto) || this.gente.find(j => j.on && !j.saiu); if (n && n.id !== this.host) { this.host = n.id; this.todos({ k: 'host', host: n.id }) } }
  comeca() { if (this.foi || !this.vivos().length) return; this.foi = true; this.novoHost(); const h = this.gente[this.host]; this.todos({ k: 'go', host: h.id }) }
  pronto(j) {
    if (this.foi) { if (!j.pronto) { j.con.manda({ k: 'lost', msg: 'A partida começou sem você.' }); this.sai(j) } return }
    j.pronto = true; if (this.vivos().every(q => q.pronto)) this.comeca()
  }
  sai(j) {
    if (j.saiu) return; j.saiu = true; j.on = false; chaves.delete(j.chave); if (j.con) j.con.partida = j.con.jog = null
    for (const [id, c] of this.carros) if (c.por === j.id) c.por = -1
    if (!this.vivos().length) { this.acaba(); return }
    this.novoHost(); this.todos({ k: 'left', id: j.id, host: this.host }); this.mortos.set(j.id, { k: 'left', id: j.id, host: this.host })
    if (!this.foi && this.vivos().every(q => q.pronto)) this.comeca()
    if (this.mode === 'dm' && this.foi && !this.fim && this.vivos().length === 1) this.vence(this.vivos()[0].id)
  }
  acaba() { partidas.delete(this); for (const j of this.gente) chaves.delete(j.chave) }
  vence(id) { this.fim = true; this.todos({ k: 'result', winner: id, scores: this.placar }) }
  msg(j, m) {
    const k = m.k
    if (k === 'ready') { this.pronto(j); return }
    if (k === 'leave') { this.sai(j); return }
    if (!this.foi || !j.pronto || j.saiu) return
    if (k === 'frame') {
      if (!Array.isArray(m.rows)) return
      const N = this.gente.length, rows = m.rows.filter(r => Array.isArray(r) && r.length < 40 && (r[0] === j.id || j.id === this.host && Number.isInteger(r[0]) && r[0] >= N && r[0] < 60))
      for (const r of rows) { this.linhas.set(r[0], r); this.novas.set(r[0], r); const d = this.mortos.get(r[0]); if (d && d.k === 'dead' && r[5] > 0 && agora() - d.em > 2500) this.mortos.delete(r[0]) }
    } else if (k === 'fx') {
      if (!Array.isArray(m.v) || m.v.length > 12 || typeof m.kind !== 'string' || !(m.id === j.id || j.id === this.host && m.id >= this.gente.length)) return
      const v = m.v
      if (m.kind === 'car') { const c = this.carros.get(v[0]), t = agora(); if (v[8]) { if (c && c.por >= 0 && c.por !== j.id && t - c.em < 1600) { j.con.manda({ k: 'busy', car: v[0] }); return } this.carros.set(v[0], { por: j.id, em: t, v }) } else if (!c || c.por === j.id || c.por < 0) this.carros.set(v[0], { por: -1, em: t, v }) }
      else if (m.kind === 'skill' && (v[3] === 923 || v[3] === 920)) this.fixos.set(v[3] === 923 ? 'p' + v[4] % 100 : 'u' + Math.round(v[0]) + ',' + Math.round(v[2]), { k: 'fx', kind: m.kind, v, id: m.id })
      this.todos({ k: 'fx', kind: m.kind, v, id: m.id }, j)
    } else if (k === 'hit') { const b = this.gente[m.b] || this.gente[this.host]; if (b && b !== j && b.on && Number.isFinite(m.d) && m.d > 0 && m.d < 2000) b.con.manda({ k: 'hit', a: m.a, b: m.b, d: m.d, head: !!m.head }) }
    else if (k === 'loot') { if (this.itens.size < 4000) this.itens.add(m.id); this.todos({ k: 'loot', id: m.id }, j) }
    else if (k === 'help') { const b = this.gente[m.id]; if (b && b !== j && b.on) b.con.manda({ k: 'help', by: j.id }) }
    else if (k === 'dead') {
      if (!(m.id === j.id || j.id === this.host && m.id >= this.gente.length)) return
      if (this.mode === 'dm') { if (this.fim || j.volta) return }
      const e = { k: 'dead', id: m.id, by: m.by, head: !!m.head, em: agora() }; if (this.mode !== 'dm') this.mortos.set(m.id, e); this.todos({ k: 'dead', id: m.id, by: m.by, head: !!m.head }, j)
      if (this.mode === 'dm') {
        const a = this.gente[m.by]; if (a && a !== j) this.placar[a.id]++
        this.todos({ k: 'score', scores: this.placar }); if (a && this.placar[a.id] >= ABATES) { this.vence(a.id); return }
        j.volta = agora() + RENASCE * 1000
      }
    }
  }
  volta(con, j) {
    if (j.con && j.con !== con) { const v = j.con; v.partida = v.jog = null; v.acaba() }
    j.con = con; j.on = true; con.partida = this; con.jog = j; this.novoHost()
    con.manda({ k: 'restored', host: this.host, ready: j.pronto, events: [...this.fixos.values(), ...[...this.mortos.values()].map(({ em, ...m }) => m), ...[...this.itens].map(id => ({ k: 'loot', id })), ...(this.mode === 'dm' ? [{ k: 'score', scores: this.placar }] : [])], rows: [...this.linhas.values()].filter(r => r[0] !== j.id), cars: [...this.carros].filter(([, c]) => c.por !== j.id).map(([id, c]) => [id, c.v]) })
  }
  // Junta as posições de todo mundo num envio só
  envia() { if (!this.novas.size) return; const rows = [...this.novas.values()]; this.novas.clear(); const h = this.gente[this.host], N = this.gente.length; this.todos({ k: 'frame', rows }, h, true); const o = rows.filter(r => r[0] < N && r[0] !== h.id); if (o.length && h.on && h.pronto) h.con.manda({ k: 'frame', rows: o }, true) }
  passo(t) {
    for (const j of this.gente) {
      if (j.saiu) continue
      if (j.on && t - j.con.vistoJogo > (this.foi ? 20000 : 90000)) j.con.acaba()
      if (!j.on && t - j.caiu > VOLTA * 1000) this.sai(j)
      if (j.volta && t > j.volta && !this.fim) { j.volta = 0; this.todos({ k: 'spawn', id: j.id }) }
    }
    if (!this.foi && t - this.criada > CARREGA * 1000) { const p = this.gente.filter(j => !j.saiu && !j.pronto); if (this.gente.some(j => j.pronto && !j.saiu)) for (const j of p) { if (j.on) j.con.manda({ k: 'lost', msg: 'O jogo demorou demais para carregar.' }); this.sai(j) } else for (const j of p) this.sai(j) }
    if (t - this.criada > 90 * 60000) { for (const j of [...this.gente]) this.sai(j) }
  }
}

// Junta os squads que estão procurando no mesmo modo
function junta() {
  const t = agora()
  for (const mode of ['br', 'rank']) {
    const F = [...equipes.values()].filter(e => e.mode === mode && e.fila).sort((a, b) => a.fila - b.fila)
    while (F.length && (F.length >= SQUADS || t - F[0].fila > BUSCA * 1000)) lanca(mode, F.splice(0, SQUADS))
  }
}
function lanca(mode, E) {
  const times = mode === 'dm' || mode === 'royal' ? E[0].gente.map(c => [c]) : E.map(e => [...e.gente])
  for (const e of E) { equipes.delete(e.cod); for (const c of e.gente) c.equipe = null }
  new Partida(mode, times)
}

function conecta(con) {
  con.vistoJogo = agora(); con.nome = 'Jogador'; con.hero = con.look = 0
  con.aoFim = () => { con.equipe?.sai(con); const j = con.jog; if (con.partida && j && j.con === con) { j.on = false; j.caiu = agora(); con.partida.novoHost() } }
  con.aoMsg = m => {
    con.vistoJogo = agora(); const k = m.k, e = con.equipe
    if (k === 'ping') { con.manda({ k: 'pong' }); return }
    if (con.partida) { con.partida.msg(con.jog, m); return }
    if (k === 'resume') { const F = typeof m.key === 'string' && chaves.get(m.key); if (F) F[0].volta(con, F[1]); else con.manda({ k: 'lost', msg: 'A partida já acabou.' }); return }
    if (k === 'leave') { e?.sai(con); return }
    if (k === 'create') { if (!Object.hasOwn(LIMITE, m.mode)) return; if (equipes.size > 600) { con.manda({ k: 'error', msg: 'O servidor está cheio.' }); return } perfil(con, m); e?.sai(con); new Equipe(m.mode).entra(con); return }
    if (!e) return
    if (k === 'profile') { perfil(con, m); e.conta() }
    else if (k === 'join') {
      const a = equipes.get(String(m.code || '').toUpperCase().replace(/[^A-Z0-9]/g, '')); if (a === e) return
      const erro = !a ? 'Código não encontrado.' : a.mode !== e.mode ? 'Esse código é de outro modo de jogo.' : a.gente.length >= LIMITE[a.mode] ? 'Já está cheio.' : ''
      if (erro) { con.manda({ k: 'error', msg: erro }); return } e.sai(con); a.entra(con)
    } else if (con !== e.gente[0]) return
    else if (k === 'queue') {
      perfil(con, m)
      if (e.mode === 'dm' || e.mode === 'royal') { if (e.gente.length < 2) con.manda({ k: 'error', msg: 'Chame pelo menos mais um jogador.' }); else lanca(e.mode, [e]); return }
      e.fila ||= agora(); e.conta()
    } else if (k === 'cancel') { e.fila = 0; e.conta() }
  }
}
setInterval(() => { try { junta() } catch (e) { console.error(e) } const t = agora(); for (const p of [...partidas]) try { p.passo(t) } catch (e) { console.error('partida', e); if ((p.erros = (p.erros || 0) + 1) > 20) p.acaba() } }, 200)
setInterval(() => { for (const p of partidas) try { p.envia() } catch (e) { console.error(e) } }, 40)
module.exports = { conecta, info: () => ({ equipes: equipes.size, partidas: partidas.size }) }
