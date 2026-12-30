'use strict'
// Contas, amigos, guildas e progresso na nuvem.
// Sem configurar nada: amigos e guildas funcionam por aparelho, mas somem quando o servidor reinicia.
// Com UPSTASH_REDIS_REST_URL e UPSTASH_REDIS_REST_TOKEN: tudo fica guardado para sempre.
// Com GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET: libera o botão "Entrar com o Google".
const crypto = require('crypto'), fs = require('fs'), path = require('path'), { nomeLimpo, codigo, existe } = require('./cs')
const env = process.env, URL_DB = (env.UPSTASH_REDIS_REST_URL || '').trim().replace(/\/+$/, ''), CHAVE_DB = (env.UPSTASH_REDIS_REST_TOKEN || '').trim()
const GID = (env.GOOGLE_CLIENT_ID || '').trim(), GSEG = (env.GOOGLE_CLIENT_SECRET || '').trim(), PASTA = (env.PASTA_DADOS || '').trim()
const NUVEM = !!(URL_DB && CHAVE_DB), GOOGLE = !!(GID && GSEG), PERMANENTE = NUVEM || !!PASTA
const GAUTH = env.TESTE_GOOGLE_AUTH || 'https://accounts.google.com/o/oauth2/v2/auth', GTOKEN = env.TESTE_GOOGLE_TOKEN || 'https://oauth2.googleapis.com/token'

// ----- guardar e ler -----
const mem = new Map(), fila = new Map()
if (!NUVEM && PASTA) try { fs.mkdirSync(PASTA, { recursive: true }); for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(path.join(PASTA, 'dados.json'), 'utf8')))) mem.set(k, v) } catch {}
let grava = 0
function gravaArquivo() { if (grava) return; grava = setTimeout(() => { grava = 0; try { const f = path.join(PASTA, 'dados.json'); fs.writeFileSync(f + '.novo', JSON.stringify(Object.fromEntries(mem))); fs.renameSync(f + '.novo', f) } catch (e) { console.error('não consegui gravar', e.message) } }, 800) }
async function redis(cmd) {
  const r = await fetch(URL_DB, { method: 'POST', headers: { Authorization: 'Bearer ' + CHAVE_DB, 'Content-Type': 'application/json' }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(7000) })
  const j = await r.json().catch(() => ({})); if (!r.ok || j.error) throw Object.assign(Error('banco: ' + (j.error || r.status)), { status: 503 }); return j.result
}
async function le(k) {
  if (mem.has(k)) return mem.get(k)
  if (!NUVEM) return null
  const v = await redis(['GET', 'fz:' + k]); if (mem.has(k)) return mem.get(k)
  const o = v ? JSON.parse(v) : null; if (o) mem.set(k, o); if (mem.size > 4000) mem.delete(mem.keys().next().value); return o
}
async function guarda(k, v) {
  if (v) mem.set(k, v); else mem.delete(k)
  if (NUVEM) await redis(v ? ['SET', 'fz:' + k, JSON.stringify(v)] : ['DEL', 'fz:' + k]); else if (PASTA) gravaArquivo(); else if (mem.size > 20000) mem.delete(mem.keys().next().value)
}
// Uma mudança por vez em cada chave
function vez(k, f) { const p = (fila.get(k) || Promise.resolve()).then(f, f); fila.set(k, p.catch(() => {}).finally(() => { if (fila.get(k) === q) fila.delete(k) })); const q = fila.get(k); return p }

// ----- quem é você -----
const biscoito = req => Object.fromEntries((req.headers.cookie || '').split(/; */).map(c => { const i = c.indexOf('='); return [c.slice(0, i), c.slice(i + 1)] }).filter(c => c[0]))
const ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', curto = s => Array.from(crypto.createHash('sha256').update(s).digest().subarray(0, 10), b => ABC[b % 32]).join('')
const assina = s => crypto.createHmac('sha256', GSEG).update(s).digest('base64url')
const igual = (a, b) => { a = Buffer.from(a); b = Buffer.from(b); return a.length === b.length && crypto.timingSafeEqual(a, b) }
const sela = o => { const s = Buffer.from(JSON.stringify(o)).toString('base64url'); return s + '.' + assina(s) }
function abre(v) { if (!GOOGLE || !v) return null; const [s, a] = v.split('.'); if (!s || !a || !igual(a, assina(s))) return null; try { const o = JSON.parse(Buffer.from(s, 'base64url')); return o.exp > Date.now() ? o : null } catch { return null } }
const seguro = req => (req.headers['x-forwarded-proto'] || '').split(',')[0] === 'https'
const cookie = (req, n, v, seg) => `${n}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seg}${seguro(req) ? '; Secure' : ''}`
function conta(req) { const o = abre(biscoito(req).fzs); return o ? { id: o.id, nome: o.nome } : null }
function aparelho(req) { const v = biscoito(req).fzv; return v && /^[\w-]{32}$/.test(v) ? curto('aparelho' + v) : null }
const base = req => (env.RENDER_EXTERNAL_URL || (seguro(req) ? 'https://' : 'http://') + req.headers.host).replace(/\/+$/, '')

const corpo = (req, max) => new Promise((ok, no) => { let n = 0; const l = []; req.on('data', d => { n += d.length; if (n > max) { no(Object.assign(Error('grande demais'), { status: 413 })); req.destroy() } else l.push(d) }); req.on('end', () => { try { ok(JSON.parse(Buffer.concat(l) || '{}')) } catch { no(Object.assign(Error('pedido inválido'), { status: 400 })) } }); req.on('error', no) })
const json = (res, st, o, h = {}) => { res.writeHead(st, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...h }); res.end(JSON.stringify(o)) }
const vai = (res, u, h = {}) => { res.writeHead(302, { Location: u, 'Cache-Control': 'no-store', ...h }); res.end() }

// ----- amigos e guildas -----
const convites = new Map(), novo = nome => ({ n: nome, f: {}, g: '' })
const erro = (t, status = 400) => { throw Object.assign(Error(t), { status, claro: true }) }
async function social(eu, m) {
  const nome = nomeLimpo(m.nick), a = m.action, para = String(m.to || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10)
  return vez('social', async () => {
    let U = await le('u:' + eu); const nova = !U; U ??= novo(nome); let mudou = nova || U.n !== nome; U.n = nome
    const T = async () => { if (!para) erro('Digite o ID.'); if (para === eu) erro('Esse é o seu próprio ID.'); return await le('u:' + para) || erro('ID não encontrado. Confira com o seu amigo.') }
    const salva = async (id, o) => guarda('u:' + id, o)
    if (a === 'friend') {
      const t = await T(); if (U.f[para]?.[0]) erro('Vocês já são amigos.'); if (Object.keys(U.f).length >= 100) erro('Sua lista de amigos está cheia.'); if (Object.keys(t.f).length >= 150) erro('A lista dessa pessoa está cheia.')
      const aceita = U.f[para]?.[1] === para ? 1 : 0; U.f[para] = [aceita, aceita ? para : eu]; t.f[eu] = [aceita, aceita ? para : eu]; await salva(para, t); mudou = true
    } else if (a === 'accept') { const t = await T(); if (U.f[para]?.[1] !== para) erro('Esse pedido não existe mais.'); U.f[para] = [1, para]; t.f[eu] = [1, para]; await salva(para, t); mudou = true }
    else if (a === 'remove') { const t = await le('u:' + para); delete U.f[para]; if (t) { delete t.f[eu]; await salva(para, t) } mudou = true }
    else if (a === 'invite') {
      const G = U.g && await le('g:' + U.g), sala = String(m.room || ''); if (!U.f[para]?.[0] && !G?.m.includes(para)) erro('Só dá para convidar amigos ou gente da sua guilda.'); if (!existe(sala)) erro('Essa sala não existe mais.')
      const L = (convites.get(para) || []).filter(c => c.de !== eu); L.push({ de: eu, sala, nome, em: Date.now() }); convites.set(para, L.slice(-10))
    } else if (a === 'found') {
      if (U.g) erro('Saia da guilda atual primeiro.'); const t = String(m.name || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 24); if (t.length < 3) erro('O nome precisa ter pelo menos 3 letras.')
      const c = codigo(8); await guarda('g:' + c, { t, m: [eu] }); U.g = c; mudou = true
    } else if (a === 'join') { if (U.g) erro('Saia da guilda atual primeiro.'); const G = await le('g:' + para); if (!G) erro('Guilda não encontrada.'); if (G.m.length >= 50) erro('Essa guilda está cheia.'); if (!G.m.includes(eu)) G.m.push(eu); await guarda('g:' + para, G); U.g = para; mudou = true }
    else if (a === 'leave' && U.g) { const G = await le('g:' + U.g); if (G) { G.m = G.m.filter(x => x !== eu); await guarda('g:' + U.g, G.m.length ? G : null) } U.g = ''; mudou = true }
    if (mudou) await salva(eu, U)
    const nomes = async L => Promise.all(L.map(async id => (await le('u:' + id))?.n || 'Jogador')), F = Object.entries(U.f), N = await nomes(F.map(f => f[0])), G = U.g ? await le('g:' + U.g) : null, M = G ? await nomes(G.m) : []
    const inv = (convites.get(eu) || []).filter(c => Date.now() - c.em < 15 * 60000 && existe(c.sala)); convites.set(eu, inv); if (!inv.length) convites.delete(eu)
    return { id: eu, invites: inv.map(c => [c.sala, c.nome]), friends: F.map(([id, [ok, src]], i) => [id, N[i], ok, src]), code: G ? U.g : '', title: G?.t || '', members: G ? G.m.map((id, i) => [id, M[i]]) : [], passageiro: !PERMANENTE }
  })
}

// ----- limite de pedidos -----
const uso = new Map(); setInterval(() => uso.clear(), 60000).unref()
const demais = (req, n) => { const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim(), k = ip + req.url.split('?')[0], v = (uso.get(k) || 0) + 1; uso.set(k, v); return v > n }

const CAMPOS = ['finalZone', 'finalZonePerfil', 'quedaHero', 'finalZoneVolta']
// Devolve true quando o endereço é daqui
async function trata(req, res, u) {
  const p = u.pathname, M = req.method
  if (!/^\/(auth\/|social$|progress$)/.test(p)) return false
  try {
    if (demais(req, 150)) { json(res, 429, { error: 'Muitos pedidos. Espere um minuto.' }); return true }
    if (p === '/auth/me' && M === 'GET') {
      const c = conta(req); let v = aparelho(req), h = {}
      if (!v) { const n = crypto.randomBytes(24).toString('base64url'); v = curto('aparelho' + n); h = { 'Set-Cookie': cookie(req, 'fzv', n, 400 * 86400) } }
      json(res, 200, c ? { enabled: GOOGLE, connected: true, name: c.nome, player: c.id, cloud: PERMANENTE, aparelho: v } : { enabled: GOOGLE, connected: false, aparelho: v }, h)
    } else if (p === '/auth/google' && M === 'GET') {
      if (!GOOGLE) { vai(res, '/?login=config'); return true }
      const est = crypto.randomBytes(18).toString('base64url'), sala = (u.searchParams.get('sala') || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5)
      const g = new URL(GAUTH); for (const [k, v] of Object.entries({ client_id: GID, redirect_uri: base(req) + '/auth/google/callback', response_type: 'code', scope: 'openid profile', state: est, prompt: 'select_account' })) g.searchParams.set(k, v)
      vai(res, g.href, { 'Set-Cookie': cookie(req, 'fzg', est + '.' + sala, 600) })
    } else if (p === '/auth/google/callback' && M === 'GET') {
      const [est, sala] = (biscoito(req).fzg || '').split('.'), S = sala ? '&sala=' + sala : '', limpa = cookie(req, 'fzg', '', 0)
      if (u.searchParams.get('error')) { vai(res, '/?login=cancelado' + S, { 'Set-Cookie': limpa }); return true }
      const cod = u.searchParams.get('code'); if (!GOOGLE || !est || !cod || !igual(est, u.searchParams.get('state') || '')) { vai(res, '/?login=erro' + S, { 'Set-Cookie': limpa }); return true }
      try {
        const r = await fetch(GTOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ code: cod, client_id: GID, client_secret: GSEG, redirect_uri: base(req) + '/auth/google/callback', grant_type: 'authorization_code' }), signal: AbortSignal.timeout(8000) }), j = await r.json()
        if (!j.id_token) throw Error(j.error || 'sem resposta')
        // Veio direto do Google por conexão segura, então basta conferir para quem e de quem é
        const t = JSON.parse(Buffer.from(j.id_token.split('.')[1], 'base64url')); if (t.aud !== GID || !/^(https:\/\/)?accounts\.google\.com$/.test(t.iss) || t.exp * 1000 < Date.now() || !t.sub) throw Error('resposta inválida')
        vai(res, '/?login=ok' + S, { 'Set-Cookie': [limpa, cookie(req, 'fzs', sela({ id: curto('google' + t.sub), nome: nomeLimpo(t.given_name || t.name), exp: Date.now() + 60 * 86400000 }), 60 * 86400)] })
      } catch (e) { console.error('login:', e.message); vai(res, '/?login=erro' + S, { 'Set-Cookie': limpa }) }
    } else if (p === '/auth/logout' && M === 'POST') {
      if (req.headers['x-fz'] !== 'logout') json(res, 403, { error: 'negado' }); else json(res, 200, { ok: true }, { 'Set-Cookie': cookie(req, 'fzs', '', 0) })
    } else if (p === '/social' && M === 'POST') {
      const pediu = req.headers['x-fz-player'], eu = [conta(req)?.id, aparelho(req)].find(x => x && x === pediu)
      if (!eu) { json(res, 401, { error: 'Reabra o jogo e tente de novo.' }); return true }
      json(res, 200, await social(eu, await corpo(req, 4096)))
    } else if (p === '/progress' && (M === 'GET' || M === 'PUT')) {
      const c = conta(req); if (!c) { json(res, 401, { error: 'sem conta' }); return true }
      if (req.headers['x-fz-player'] !== c.id) { json(res, 403, { error: 'outra conta' }); return true }
      if (!PERMANENTE) { json(res, 503, { error: 'sem banco' }); return true }
      if (M === 'GET') json(res, 200, await le('p:' + c.id) || { rev: 0, data: {} })
      else {
        const m = await corpo(req, 400000), data = {}; for (const k of CAMPOS) if (typeof m.data?.[k] === 'string') data[k] = m.data[k]
        await vez('p:' + c.id, async () => { const v = await le('p:' + c.id) || { rev: 0, data: {} }; if (m.rev !== v.rev) { json(res, 409, v); return } const n = { rev: v.rev + 1, data }; await guarda('p:' + c.id, n); json(res, 200, n) })
      }
    } else json(res, 404, { error: 'não existe' })
  } catch (e) { if (!e.claro) console.error(p, e.message); if (!res.headersSent) json(res, e.status || 500, { error: e.claro ? e.message : e.status === 503 ? 'O banco de dados não respondeu. Tente de novo.' : 'Algo deu errado. Tente de novo.' }) }
  return true
}
module.exports = { trata, estado: { google: GOOGLE, guarda: NUVEM ? 'nuvem' : PASTA ? 'disco' : 'só na memória' } }
