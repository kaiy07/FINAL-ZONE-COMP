'use strict'
// Conexão em tempo real (WebSocket) feita só com o que já vem no Node. Nada para instalar.
const crypto = require('crypto'), zlib = require('zlib')

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11'
const MAX = 256 * 1024          // maior mensagem aceita de um jogador
const FILA = 512 * 1024         // acima disso o jogador está com a internet lenta: pula as fotos
const CORTA = 6 * 1024 * 1024   // acima disso a conexão é encerrada

function cabeca(op, n, comprimido) {
  const b0 = 0x80 | (comprimido ? 0x40 : 0) | op
  if (n < 126) return Buffer.from([b0, n])
  if (n < 65536) { const h = Buffer.alloc(4); h[0] = b0; h[1] = 126; h.writeUInt16BE(n, 2); return h }
  const h = Buffer.alloc(10); h[0] = b0; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); return h
}

// Prepara a mensagem uma vez só, para mandar a mesma cópia pronta a todos.
class Pacote {
  constructor(m) { this.texto = Buffer.from(typeof m === 'string' ? m : JSON.stringify(m)) }
  normal() { return this.a ??= Buffer.concat([cabeca(1, this.texto.length, false), this.texto]) }
  curto() {
    if (this.texto.length < 220) return this.normal()
    if (!this.b) {
      const d = zlib.deflateRawSync(this.texto, { level: 1, finishFlush: zlib.constants.Z_SYNC_FLUSH }), c = d.subarray(0, d.length - 4)
      this.b = Buffer.concat([cabeca(1, c.length, true), c])
    }
    return this.b
  }
}

class Conexao {
  constructor(sock, comprime) {
    this.sock = sock; this.comprime = comprime; this.aberta = true; this.resto = null; this.partes = []; this.tam = 0; this.cp = false
    this.visto = Date.now(); this.msgs = 0; this.janela = Date.now(); this.aoMsg = this.aoFim = () => {}
    sock.setNoDelay(true); sock.setTimeout(0)
    sock.on('data', d => { try { this.recebe(d) } catch { this.fecha(1002) } })
    sock.on('error', () => this.acaba()); sock.on('close', () => this.acaba()); sock.on('end', () => this.acaba())
  }
  acaba() { if (!this.aberta) return; this.aberta = false; try { this.sock.destroy() } catch {} this.aoFim() }
  fecha(cod = 1000) {
    if (!this.aberta) return
    const b = Buffer.alloc(2); b.writeUInt16BE(cod, 0)
    try { this.sock.write(Buffer.concat([cabeca(8, 2, false), b])); this.sock.end() } catch {}
    setTimeout(() => this.acaba(), 400).unref()
  }
  // pulavel: foto de posição, que pode ser descartada se a internet do jogador estiver atrasada
  manda(m, pulavel) {
    if (!this.aberta) return false
    const fila = this.sock.writableLength
    if (fila > CORTA) { this.acaba(); return false }
    if (pulavel && fila > FILA) return false
    const p = m instanceof Pacote ? m : new Pacote(m)
    this.sock.write(this.comprime ? p.curto() : p.normal()); return true
  }
  recebe(d) {
    this.visto = Date.now()
    let b = this.resto ? Buffer.concat([this.resto, d]) : d; this.resto = null
    while (b.length >= 2) {
      const fin = b[0] & 128, rsv = b[0] & 64, op = b[0] & 15, masc = b[1] & 128; let n = b[1] & 127, i = 2
      if (!masc || b[0] & 48) return this.fecha(1002)
      if (n === 126) { if (b.length < 4) break; n = b.readUInt16BE(2); i = 4 }
      else if (n === 127) { if (b.length < 10) break; const g = b.readBigUInt64BE(2); if (g > BigInt(MAX)) return this.fecha(1009); n = Number(g); i = 10 }
      if (n > MAX || this.tam + n > MAX) return this.fecha(1009)
      if (b.length < i + 4 + n) break
      const k = b.subarray(i, i + 4), p = Buffer.from(b.subarray(i + 4, i + 4 + n)); for (let j = 0; j < n; j++) p[j] ^= k[j & 3]
      b = b.subarray(i + 4 + n)
      if (op === 8) return this.fecha(1000)
      if (op === 9) { this.sock.write(Buffer.concat([cabeca(10, p.length, false), p])); continue }
      if (op === 10) continue
      if (op === 1 || op === 2) { this.partes = [p]; this.tam = n; this.cp = !!rsv }
      else if (op === 0) { if (!this.partes.length) return this.fecha(1002); this.partes.push(p); this.tam += n }
      else return this.fecha(1002)
      if (!fin) continue
      let t = this.partes.length === 1 ? this.partes[0] : Buffer.concat(this.partes); this.partes = []; this.tam = 0
      if (this.cp) { if (!this.comprime) return this.fecha(1002); t = zlib.inflateRawSync(Buffer.concat([t, Buffer.from([0, 0, 255, 255])]), { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: MAX }) }
      const agora = Date.now(); if (agora - this.janela > 1000) { this.janela = agora; this.msgs = 0 }
      if (++this.msgs > 400) return this.fecha(1008)
      let m; try { m = JSON.parse(t) } catch { continue }
      if (m && typeof m === 'object' && !Array.isArray(m)) { try { this.aoMsg(m) } catch (e) { console.error('mensagem com erro:', e) } if (!this.aberta) return }
    }
    if (b.length) this.resto = Buffer.from(b)
  }
}

const todas = new Set()
setInterval(() => {
  const agora = Date.now(), ping = Buffer.from([0x89, 0])
  for (const c of todas) if (agora - c.visto > 60000) c.acaba(); else if (agora - c.visto > 15000 && c.aberta) c.sock.write(ping)
}, 10000).unref()

function aceita(req, sock) {
  const chave = req.headers['sec-websocket-key']
  if ((req.headers.upgrade || '').toLowerCase() !== 'websocket' || !chave || req.headers['sec-websocket-version'] !== '13') { sock.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return null }
  const comprime = /permessage-deflate/.test(req.headers['sec-websocket-extensions'] || '')
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' +
    crypto.createHash('sha1').update(chave + GUID).digest('base64') +
    (comprime ? '\r\nSec-WebSocket-Extensions: permessage-deflate; server_no_context_takeover; client_no_context_takeover' : '') + '\r\n\r\n')
  const c = new Conexao(sock, comprime); todas.add(c); sock.on('close', () => todas.delete(c)); return c
}
module.exports = { aceita, Pacote, quantas: () => todas.size }
