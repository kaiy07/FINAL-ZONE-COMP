'use strict'
// FINAL ZONE — servidor completo. Rode com:  node server.js
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto')
const { aceita, quantas } = require('./ws'), cs = require('./cs'), squad = require('./squad'), contas = require('./contas')

const PORTA = process.env.PORT || 3000, ARQ = path.join(__dirname, 'jogo.bin')
if (!fs.existsSync(ARQ)) { console.error('Falta o arquivo jogo.bin na mesma pasta do server.js.'); process.exit(1) }
const JOGO = fs.readFileSync(ARQ), VERSAO = crypto.createHash('sha256').update(JOGO).digest('hex')

// O jogo é grande. Se o repositório for público, ele é baixado direto do GitHub e não gasta a internet do Render.
const REPO = process.env.RENDER_GIT_REPO_SLUG, COMMIT = process.env.RENDER_GIT_COMMIT
const FONTES = [...(process.env.TESTE_FONTE ? [process.env.TESTE_FONTE] : REPO && COMMIT ? [`https://raw.githubusercontent.com/${REPO}/${COMMIT}/jogo.bin`] : []), '/jogo.bin?v=' + VERSAO.slice(0, 12)]
const PAGINA = Buffer.from(fs.readFileSync(path.join(__dirname, 'pagina.html'), 'utf8').replace('"@FONTES@"', JSON.stringify(FONTES)).replace('@VERSAO@', VERSAO).replace('"@TAMANHO@"', JOGO.length))

// Erros que os celulares contam. Aparecem em /saude e nos Logs do Render.
const relatos = []; let relatosMin = 0; setInterval(() => { relatosMin = 0 }, 60000).unref()
function relato(req, res) {
  let b = ''; req.on('data', d => { b += d; if (b.length > 3000) req.destroy() })
  req.on('end', () => {
    res.writeHead(204); res.end(); if (relatosMin++ > 60) return
    try {
      const m = JSON.parse(b), t = v => String(v ?? '').replace(/[\u0000-\u001f]+/g, ' ').slice(0, 420), ua = t(req.headers['user-agent'])
      const r = { quando: new Date().toISOString().slice(0, 19).replace('T', ' '), tipo: t(m.t).slice(0, 30), onde: t(m.o).slice(0, 90), oque: t(m.m), aparelho: (/\(([^)]*)\)/.exec(ua)?.[1] || '').slice(0, 70) + (/; ?wv\)/.test(ua) ? ' app' : ''), chrome: /Chrome\/(\d+)/.exec(ua)?.[1] || '', ram: +m.ram || 0 }
      relatos.unshift(r); relatos.length = Math.min(relatos.length, 40); console.log('RELATO', JSON.stringify(r))
    } catch {}
  })
}
const srv = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://x'), p = u.pathname
    res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Referrer-Policy', 'same-origin')
    if (await contas.trata(req, res, u)) return
    if (p === '/relato' && req.method === 'POST') { relato(req, res); return }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); res.end(); return }
    if (p === '/' || p === '/index.html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache', 'Content-Length': PAGINA.length }); res.end(req.method === 'HEAD' ? undefined : PAGINA); return }
    if (p === '/jogo.bin') { res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Length': JOGO.length }); res.end(req.method === 'HEAD' ? undefined : JOGO); return }
    if (p === '/fz') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end('{"fz":true}'); return }
    if (p === '/saude') { res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify({ ok: true, ligado: Math.round(process.uptime()) + ' s', memoria: Math.round(process.memoryUsage().rss / 1048576) + ' MB', conexoes: quantas(), cs: cs.info(), squad: squad.info(), contas: contas.estado, versao: VERSAO.slice(0, 12), relatos }, null, 1)); return }
    if (p === '/favicon.ico') { res.writeHead(204); res.end(); return }
    res.writeHead(302, { Location: '/' }); res.end()
  } catch (e) { console.error(e); if (!res.headersSent) res.writeHead(500); res.end() }
})
srv.on('upgrade', (req, sock) => {
  sock.on('error', () => {})
  const p = (req.url || '').split('?')[0], quem = p === '/ws' ? cs : p === '/squad' ? squad : null
  if (!quem || quantas() > 500) { sock.end('HTTP/1.1 404 Not Found\r\n\r\n'); return }
  const c = aceita(req, sock); if (c) quem.conecta(c)
})
srv.keepAliveTimeout = 65000
srv.listen(PORTA, '0.0.0.0', () => console.log(`FINAL ZONE ligado na porta ${PORTA}  ·  jogo ${(JOGO.length / 1048576).toFixed(1)} MB  ·  login Google: ${contas.estado.google ? 'ligado' : 'desligado'}  ·  dados: ${contas.estado.guarda}`))
process.on('uncaughtException', e => console.error('erro:', e)); process.on('unhandledRejection', e => console.error('erro:', e))
process.on('SIGTERM', () => { srv.close(); setTimeout(() => process.exit(0), 1500) })
