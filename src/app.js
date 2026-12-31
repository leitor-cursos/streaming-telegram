import { TelegramClient, WebCryptoProvider, networkMiddlewares } from '@mtcute/web'
import wasm from '@mtcute/wasm/mtcute.wasm'
import qrcode from 'qrcode-generator'

const $ = i => document.getElementById(i)
const PART = 512 * 1024
const ADIANTA = 4 // blocos buscados além do que o player pediu
const PARALELO = 8 // o mesmo, para MP4 fragmentado: o Telegram é lento por bloco, mas aceita vários ao mesmo tempo
const show = id => ['boot', 'keys', 'login', 'home', 'course'].forEach(x => { $(x).hidden = x !== id })
const say = (t, bad) => { $('msg').textContent = t || ''; $('msg').className = bad ? 'bad' : '' }
let tg, video, askPass

const why = e => {
  const t = String(e?.text || e?.message || e)
  if (/API_ID_INVALID|API_ID_PUBLISHED/.test(t)) return 'O api_id ou o api_hash não confere. Clique em Trocar chave.'
  if (/FLOOD/.test(t)) return 'O Telegram pediu para esperar um pouco antes de tentar de novo.'
  return 'Deu erro: ' + t
}

/* conexão e login */
async function connect() {
  const k = JSON.parse(localStorage.getItem('chave') || 'null')
  if (!k) return show('keys')
  say(''); show('boot')
  tg = new TelegramClient({ apiId: k.id, apiHash: k.hash, storage: "fichario", crypto: new WebCryptoProvider({ wasmInput: await WebAssembly.compile(wasm) }), updates: false, network: {
    connectionCount: tipo => ({ main: 0, download: 4, upload: 1, downloadSmall: 2 })[tipo],
    middlewares: [networkMiddlewares.mediaThrottle({ getResourceLimit: () => 4 * 1024 * 1024 }), ...networkMiddlewares.basic().slice(1)],
  } })
  let me = null
  try { me = await tg.getMe() } catch (e) {
    if (!/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED/.test(String(e?.text || e?.message))) return show(''), say(why(e), true)
  }
  if (!me) {
    show('login'); say('')
    try {
      await tg.signInQr({
        onUrlUpdated(url) { const q = qrcode(0, 'M'); q.addData(url); q.make(); $('qr').src = q.createDataURL(6, 12) },
        onQrScanned() { say('Código lido, entrando…') },
        password: () => new Promise(r => { $('scan').hidden = true; $('pf').hidden = false; $('pass').focus(); say(''); askPass = r }),
        invalidPasswordCallback() { say('Senha incorreta, tente de novo.', true) },
      })
    } catch (e) { return say(why(e), true) }
  }
  say(''); $('nav').hidden = false; route()
  await folders()
}

/* links e mensagens */
const parse = s => {
  const m = s.trim().match(/t(?:elegram)?\.me\/(?:c\/(\d+)|([A-Za-z]\w{3,}))\/(?:\d+\/)?(\d+)(?:\?\S*)?$/)
  return m && { chat: m[1] ? -1000000000000 - Number(m[1]) : m[2], id: Number(m[3]) }
}
async function message(l) {
  try { return (await tg.getMessages(l.chat, l.id))[0] } catch (e) {
    if (typeof l.chat !== 'number' || !/peer|CHANNEL_INVALID/i.test(`${e?.name} ${e?.message} ${e?.text}`)) throw e
  }
  say('Procurando o grupo nas suas conversas…')
  for await (const d of tg.iterDialogs({ archived: 'keep' })) if (d.peer.id === l.chat) return (await tg.getMessages(d.peer, l.id))[0]
  throw new Error('não achei esse grupo na conta conectada')
}

/* endereços: #curso/<grupo> e #curso/<grupo>/<vídeo> */
const url = (chat, id) => `#curso/${chat}${id ? '/' + id : ''}`
let rota = 0
async function route() {
  if ($('nav').hidden) return
  const t = ++rota, m = location.hash.match(/^#curso\/(-?\d+)(?:\/(\d+))?$/), live = () => t === rota
  stop(); say('')
  if (!m) { aberto = null; show('home'); return home() }
  const chat = Number(m[1]), id = Number(m[2])
  $('course').style.setProperty('--cor', cor(chat)); $('watch').hidden = !id; $('course').classList.toggle('tocando', !!id)
  if (!id) mark({})
  if (aberto !== chat) { aberto = chat; $('list').replaceChildren() }
  ficha(chat); show('course'); scrollTo(0, 0)
  await Promise.all([lessons(chat, live), id && play({ chat, id }, live)])
}
async function play(l, live) {
  $('tela').classList.add('carregando'); $('vt').textContent = $('cap').textContent = ''; mark(l)
  try {
    const m = G.get(l.chat)?.videos?.find(x => x.id === l.id) || await message(l), f = m?.media
    if (!live()) return
    if (!m) return falhou('Essa mensagem não existe mais.')
    if (f?.type !== 'video') return falhou('Essa mensagem não é um vídeo.')
    video = { l, f, key: Date.now(), size: f.fileSize, mime: f.mimeType || 'video/mp4', parts: new Map(), corte: new AbortController(), frags: [], lidos: new Set() }
    const t = title(m), text = m.text || ''
    $('vt').textContent = t; $('cap').textContent = text.trim() === t ? '' : text.trim().startsWith(t) ? text.trim().slice(t.length).trim() : text
    start(m); ficha(l.chat); ondas(l.chat + l.id)
    const w = video, frag = /mp4|quicktime/.test(w.mime) ? fragmentado(await miudo(w, 0, 65536)) : null
    if (!live()) return
    if (frag) fragmentos(w, frag).catch(e => { if (video === w) falhou(why(e)) })
    else {
      await worker()
      if (!live()) return
      $('v').src = 'stream/' + w.key
    }
    say('')
    $('v').play().catch(() => {})
  } catch (e) { if (live()) falhou(why(e)) }
}
const falhou = t => { $('tela').classList.remove('carregando'); say(t, true) }
function stop() { save(); video?.corte.abort(); video = null; $('v').removeAttribute('src'); $('v').load() }
async function openLink() {
  const l = parse($('link').value)
  if (!l) return say('Cole um link como https://t.me/c/1234567890/42', true)
  say('Buscando o vídeo…')
  try {
    const m = await message(l)
    if (!m) return say('Essa mensagem não existe mais.', true)
    if (!G.has(m.chat.id)) G.set(m.chat.id, course(m.chat))
    $('link').value = ''; const h = url(m.chat.id, m.id)
    if (location.hash === h) route(); else location.hash = h
  } catch (e) { say(why(e), true) }
}

/* cursos: progresso guardado neste navegador, { [grupo]: { name, link, total, last, title, at, v: { [vídeo]: { t, d, ok } } } } */
const cursos = () => JSON.parse(localStorage.getItem('cursos') || '{}')
const edit = f => { const c = cursos(); f(c); localStorage.setItem('cursos', JSON.stringify(c)) }
const tlink = (c, id) => c.username ? `https://t.me/${c.username}/${id}` : c.type === 'chat' && c.chatType !== 'group' ? `https://t.me/c/${-c.id - 1000000000000}/${id}` : ''
const seen = c => Object.values(c.v).filter(x => x.ok).length
const pct = x => x?.ok ? 1 : x?.d ? x.t / x.d : 0

function start(m) {
  const { chat, id } = video.l, g = G.get(chat), link = m.chat ? tlink(m.chat, id) : ''
  edit(c => {
    const o = c[chat] ||= { v: {} }
    Object.assign(o, { name: m.chat?.displayName || g?.name || 'Grupo', link, last: id, title: title(m), at: Date.now(), total: g?.videos?.length ?? o.total })
    o.v[id] ||= { t: 0, d: m.media.duration || 0, ok: false }
  })
}
/* só grava depois de retomar o ponto salvo; antes disso o player ainda está no zero */
function save() {
  const v = $('v'), w = video
  if (!w?.ready || !v.duration) return
  w.saved = Date.now(); let antes
  edit(c => {
    const o = c[w.l.chat]; if (!o) return
    const x = o.v[w.l.id]; antes = !!x?.ok
    o.v[w.l.id] = { t: v.currentTime, d: v.duration, ok: !!x?.ok || v.currentTime >= v.duration * .95 }; o.at = Date.now()
  })
  paint(w.l)
  if (antes === false && cursos()[w.l.chat].v[w.l.id].ok) ficha(w.l.chat)
}
function resume() {
  if (!video) return
  const x = cursos()[video.l.chat]?.v[video.l.id]
  if (x && !x.ok && x.t > 5) $('v').currentTime = x.t
  video.ready = true
}

/* desenho: cada curso tem uma cor fixa, tirada do id */
const CORES = ['#ff6a45', '#f4bb3f', '#55c8c4', '#86aaff', '#c9a0f5', '#86d092']
const cor = id => CORES[Math.abs(id) % CORES.length]
const seed = n => { n = Math.abs(n) % 2147483647 || 1; return () => (n = n * 48271 % 2147483647) / 2147483647 }
function bars(n, id, className, fill = 0) {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), rnd = seed(id); rnd()
  s.setAttribute('viewBox', `0 0 ${n * 10} 100`); s.setAttribute('preserveAspectRatio', 'none'); s.setAttribute('class', className); s.setAttribute('aria-hidden', 'true')
  for (let i = 0; i < n; i++) {
    const h = 14 + 80 * rnd() * (.55 + .45 * Math.sin(i / n * 9 + id % 7)), b = document.createElementNS(ns, 'rect'), base = className === 'onda'
    for (const [k, v] of Object.entries({ x: i * 10 + 2, y: base ? 50 - h / 2 : 100 - h, width: 6, height: h })) b.setAttribute(k, v)
    if (i / n < fill) b.setAttribute('class', 'f')
    s.append(b)
  }
  return s
}
const fotos = new Map()
function foto(id) {
  if (!fotos.has(id)) fotos.set(id, (async () => {
    const c = (await group(id)).c
    return c.photo ? URL.createObjectURL(new Blob([await tg.downloadAsBuffer(c.photo.big)], { type: 'image/jpeg' })) : null
  })().catch(() => { fotos.delete(id); return null }))
  return fotos.get(id)
}
const olho = new IntersectionObserver(es => es.forEach(async e => {
  if (!e.isIntersecting) return
  olho.unobserve(e.target); const u = await foto(e.target.chat); if (!u) return
  const i = el('img', { alt: '' }); i.onload = () => e.target.classList.add('foto'); i.src = u; e.target.append(i)
}), { rootMargin: '200px' })
function capa(id, name) {
  const d = el('div', { className: 'capa', chat: id }, bars(14, id, 'eq'), el('b', { textContent: name })); d.setAttribute('aria-hidden', 'true')
  olho.observe(d); return d
}
const trilho = (v, t) => { const d = el('div', { className: 'trilho' }, el('i', {})); d.firstChild.style.width = v * 100 + '%'; return meter(d, v, t) }
const meter = (d, v, t) => { for (const [k, x] of Object.entries({ role: 'progressbar', 'aria-label': t, 'aria-valuenow': Math.round(v * 100) })) d.setAttribute(k, x); return d }
const conta = c => { const n = seen(c); return c.total ? `${Math.min(n, c.total)} de ${c.total} vídeos concluídos` : n === 1 ? '1 vídeo concluído' : n + ' vídeos concluídos' }
const tgLink = c => c?.link ? [el('a', { href: c.link, target: '_blank', rel: 'noopener', textContent: 'Abrir grupo no Telegram' })] : []
function disco(id, name, c) {
  const a = el('a', { className: 'disco', href: url(id) }, capa(id, name), el('h3', { textContent: name }), ...(c ? [...(c.total ? [trilho(Math.min(1, seen(c) / c.total), 'Progresso do curso')] : []), el('span', { className: 'mut', textContent: conta(c) })] : []))
  a.style.setProperty('--cor', cor(id)); return a
}
function home() {
  const all = Object.entries(cursos()).map(([id, c]) => [Number(id), c]).sort((a, b) => b[1].at - a[1].at)
  $('shelf').hidden = !all.length; $('mine').replaceChildren(...all.map(([id, c]) => disco(id, c.name, c)))
  if (!all.length) return $('hero').replaceChildren(el('div', { className: 'vazio' }, el('h1', { textContent: 'Escolha um curso e aperte o play' }), el('p', { className: 'mut', textContent: 'O último vídeo e o seu progresso em cada curso ficam guardados aqui.' })))
  const [id, c] = all[0], x = c.v[c.last], onda = bars(96, id + c.last, 'onda', pct(x)); onda.removeAttribute('aria-hidden')
  const p = el('div', { className: 'palco' }, capa(id, c.name), el('div', {},
    el('p', { className: 'curso', textContent: c.name }), el('h1', { textContent: c.title }), meter(onda, pct(x), 'Progresso do vídeo'),
    el('p', { className: 'mut', textContent: x.ok ? 'Vídeo concluído' : `Você parou em ${clock(x.t)} de ${clock(x.d)}` }),
    el('div', { className: 'row' }, el('button', { className: 'go', textContent: x.ok ? 'Rever' : x.t > 5 ? 'Continuar' : 'Assistir', onclick: () => { location.hash = url(id, c.last) } }), ...tgLink(c))))
  p.style.setProperty('--cor', cor(id)); $('hero').replaceChildren(p)
}
let aberto = null
function ficha(id) {
  const c = cursos()[id], g = G.get(id), name = g?.name || c?.name || 'Curso', total = g?.videos?.length ?? c?.total, last = g?.videos?.at(-1)
  const link = c?.link || (last && tlink(g.c, last.id)), o = { v: {}, ...c, total, link }
  const h = el('h1', {}, ...($('watch').hidden ? [name] : [el('a', { href: url(id), textContent: name })]))
  const old = $('ficha').firstChild, art = old?.chat === id && old.lastChild.textContent !== 'Curso' ? old : capa(id, name)
  $('ficha').replaceChildren(art, el('div', {}, h, ...(total != null ? [el('p', { className: 'mut', textContent: conta(o) }), ...(total ? [trilho(Math.min(1, seen(o) / total), 'Progresso do curso')] : [])] : []), ...tgLink(o)))
}

/* espera com o equalizador animado */
function espera(t) {
  const n = el('strong', {}), p = el('p', {}, n, t), i = el('div', { className: 'eq' }, ...Array.from({ length: 7 }, () => el('i', {}))); i.setAttribute('aria-hidden', 'true')
  return Object.assign(el('div', { className: 'espera' }, i, p), { conta: x => { n.textContent = x } })
}

/* player: a onda é a barra de posição */
function ondas(id) { $('ondas').replaceChildren(...[1, 2, 3].map(() => bars(120, id, 'onda'))) }
function player() {
  const v = $('v'), T = $('tela'), pos = $('pos'), dur = () => Number.isFinite(v.duration) ? v.duration : 0
  let arrasta = false, timer
  const pula = s => { if (dur()) v.currentTime = Math.min(dur(), Math.max(0, v.currentTime + s)); acorda() }
  const toca = () => { if (v.getAttribute('src')) v.paused ? v.play().catch(() => {}) : v.pause(); acorda() }
  const cheia = () => { document.fullscreenElement ? document.exitFullscreen() : T.requestFullscreen ? T.requestFullscreen().catch(() => {}) : v.webkitEnterFullscreen?.() }
  const acorda = () => { T.classList.remove('quieto'); clearTimeout(timer); timer = setTimeout(() => { if (!v.paused && !arrasta && !T.querySelector('#ctl :focus-visible')) T.classList.add('quieto') }, 2600) }
  const pinta = () => {
    const d = dur(), t = arrasta ? Number(pos.value) : v.currentTime
    if (!arrasta) { pos.max = d || 1; pos.value = t }
    let b = 0; for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + .5) b = Math.max(b, v.buffered.end(i))
    $('ondas').style.setProperty('--p', d ? t / d : 0); $('ondas').style.setProperty('--b', d ? b / d : 0)
    $('tempo').textContent = clock(t) + ' / ' + clock(d); pos.setAttribute('aria-valuetext', `${clock(t)} de ${clock(d)}`)
  }
  const estado = () => {
    T.classList.toggle('tocandoja', !v.paused); $('toca').setAttribute('aria-label', v.paused ? 'Tocar' : 'Pausar')
    if (v.getAttribute('src') && !v.error) T.classList.toggle('carregando', v.readyState < 2 || v.seeking || (!v.paused && !v.ended && v.readyState < 3))
    pinta()
  }
  for (const e of ['play', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'canplay', 'loadeddata', 'emptied', 'ended']) v.addEventListener(e, estado)
  for (const e of ['timeupdate', 'progress', 'durationchange']) v.addEventListener(e, pinta)
  v.addEventListener('play', acorda); v.addEventListener('pause', acorda)
  pos.oninput = () => { arrasta = true; pinta(); acorda() }
  pos.onchange = () => { arrasta = false; if (dur()) v.currentTime = Number(pos.value); acorda() }
  $('busca').onpointermove = e => { const r = $('busca').getBoundingClientRect(), x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); $('dica').textContent = clock(x * dur()); $('dica').style.left = x * 100 + '%' }
  T.onpointermove = acorda; $('ctl').addEventListener('focusin', acorda)
  /* no toque, o primeiro toque só mostra os controles */
  let dormia = false
  v.onpointerdown = e => { dormia = e.pointerType !== 'mouse' && T.classList.contains('quieto'); acorda() }
  v.onclick = () => { if (!dormia) toca() }
  v.ondblclick = cheia
  $('toca').onclick = $('grande').onclick = toca; $('cheia').onclick = cheia
  $('menos').onclick = () => pula(-10); $('mais').onclick = () => pula(10)
  document.addEventListener('fullscreenchange', () => $('cheia').setAttribute('aria-label', document.fullscreenElement ? 'Sair da tela cheia' : 'Tela cheia'))

  /* volume e velocidade ficam para o próximo vídeo */
  const pref = JSON.parse(localStorage.getItem('player') || '{}'), guarda = () => localStorage.setItem('player', JSON.stringify({ vol: v.volume, mudo: v.muted, vel: v.defaultPlaybackRate }))
  v.volume = pref.vol ?? 1; v.muted = !!pref.mudo; v.defaultPlaybackRate = v.playbackRate = pref.vel || 1; $('vel').value = String(pref.vel || 1)
  const som = () => { const m = v.muted || !v.volume; T.classList.toggle('semsom', m); $('vol').value = m ? 0 : v.volume; $('mudo').setAttribute('aria-label', m ? 'Ligar o som' : 'Tirar o som') }
  som(); v.onvolumechange = () => { som(); guarda() }
  $('vol').oninput = () => { v.volume = Number($('vol').value); v.muted = false }
  const mudo = () => { if (v.muted || !v.volume) { v.muted = false; v.volume ||= .5 } else v.muted = true }
  $('mudo').onclick = mudo
  $('vel').onchange = () => { v.defaultPlaybackRate = v.playbackRate = Number($('vel').value); guarda() }

  const teclas = { ' ': toca, k: toca, arrowleft: () => pula(-5), arrowright: () => pula(5), j: () => pula(-10), l: () => pula(10), m: mudo, f: cheia }
  addEventListener('keydown', e => {
    if ($('course').hidden || $('watch').hidden || e.ctrlKey || e.metaKey || e.altKey) return
    const c = e.target, k = e.key.toLowerCase(), f = teclas[k]
    if (!f || (c !== pos && c.matches('input, select, textarea')) || (k === ' ' && c.matches('button, a'))) return
    e.preventDefault(); f()
  })
}

/* pastas, grupos e vídeos */
const INICIAL = 'aprender'
const el = (t, p, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e }
const norm = t => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
const clock = t => { t = Math.round(t || 0); const h = t / 3600 | 0, p = n => String(n).padStart(2, '0'); return (h ? h + ':' + p((t % 3600) / 60 | 0) : (t / 60 | 0)) + ':' + p(t % 60) }
let dirs = [], groups = [], turn = 0, now = ''
const G = new Map(), course = c => ({ c, name: c.title || c.displayName, videos: null, topics: new Map() })
const buscas = new Map()
function group(id) {
  if (G.has(id)) return Promise.resolve(G.get(id))
  if (!buscas.has(id)) buscas.set(id, (async () => {
    let c
    try { c = await tg.getChat(id) } catch { for await (const d of tg.iterDialogs({ archived: 'keep' })) if (d.peer.id === id) { c = d.peer; break } }
    if (!c) throw new Error('não achei esse grupo na conta conectada')
    if (!G.has(id)) G.set(id, course(c))
    return G.get(id)
  })().finally(() => buscas.delete(id)))
  return buscas.get(id)
}
const title = m => (m.text || '').split('\n').find(x => x.trim())?.trim().slice(0, 160) || m.media.fileName || 'Vídeo ' + m.id

async function folders() {
  try {
    const all = (await tg.getFolders()).filters.filter(f => f._ !== 'dialogFilterDefault')
    dirs = all.map(f => ({ f, name: f.title?.text ?? String(f.title) }))
    $('dir').replaceChildren(el('option', { value: '', textContent: 'Todas as conversas' }), ...dirs.map((d, i) => el('option', { value: i, textContent: d.name })))
    const i = dirs.findIndex(d => norm(d.name) === INICIAL)
    if (i < 0) { $('info').textContent = 'Não achei a pasta "Aprender". Escolha outra.'; $('dir').value = '';
      $('dir').prepend(el('option', { value: 'x', textContent: 'Escolha uma pasta', disabled: true })); $('dir').value = 'x'; return }
    $('dir').value = i; await list()
  } catch (e) { say(why(e), true) }
}
async function list() {
  const t = ++turn, d = dirs[$('dir').value], seen = new Set()
  groups = []; $('groups').replaceChildren(); $('exp').disabled = true; $('info').textContent = ''
  const wait = espera('Carregando grupos…'); $('groups').append(wait)
  try {
    for await (const x of tg.iterDialogs(d ? { folder: d.f } : { archived: 'keep' })) {
      if (t !== turn) return
      wait.remove()
      const c = x.peer
      if (c.type !== 'chat' || seen.has(c.id)) continue
      seen.add(c.id); const g = G.get(c.id) || course(c); G.set(c.id, g); groups.push(g); $('groups').append(disco(c.id, g.name))
      $('info').textContent = groups.length + ' grupos…'
    }
    wait.remove(); $('info').textContent = groups.length === 1 ? '1 grupo' : groups.length + ' grupos'; $('exp').disabled = !groups.length
  } catch (e) { wait.remove(); if (t === turn) { $('info').textContent = ''; say(why(e), true) } }
}
function fetchVideos(g) {
  return g.job ||= (async () => {
    const out = []
    if (g.c.isForum) for await (const t of tg.iterForumTopics(g.c)) g.topics.set(t.id, t.title)
    for await (const m of tg.iterSearchMessages({ chatId: g.c, filter: { _: 'inputMessagesFilterVideo' } })) {
      if (m.media?.type !== 'video') continue
      out.push(m); g.tick?.(out.length)
    }
    g.videos = out.reverse()
    if (cursos()[g.c.id]) { edit(c => { c[g.c.id].total = out.length }) }
    return g.videos
  })().catch(e => { g.job = null; throw e })
}
const topic = (g, m) => { const r = m.replyToMessage; return !g.topics.size ? 0 : r?.threadId && g.topics.has(r.threadId) ? r.threadId : g.topics.has(r?.id) ? r.id : 1 }
async function lessons(chat, live) {
  if ($('list').childElementCount) return
  const wait = espera('Buscando vídeos…'); $('list').replaceChildren(wait)
  try {
    const g = await group(chat); if (live()) ficha(chat)
    g.tick = n => { wait.conta(n); wait.querySelector('p').lastChild.data = n === 1 ? 'vídeo encontrado' : 'vídeos encontrados' }
    await fetchVideos(g); if (aberto !== chat) return
    if (g.mods === undefined && !g.topics.size) {
      wait.conta(''); wait.querySelector('p').lastChild.data = 'Procurando o sumário…'
      try { g.mods = await sumario(g) } catch (e) { console.warn('sumário:', e) }
      if (aberto !== chat) return
    }
    videos(g); ficha(chat)
  } catch (e) { if (aberto === chat) $('list').replaceChildren(); if (live()) say(why(e), true) }
}
/* sumário: mensagem de texto que separa as tags das aulas (#F001) por módulo. Pode vir dividida em várias mensagens */
const tags = t => [...(t || '').matchAll(/#([\p{L}\d_]+)/gu)].map(x => x[1].toUpperCase()).filter(x => /\d/.test(x))
function lerSumario(texto) {
  const mods = new Map(); let path = [], nome = ''
  for (const linha of texto.split('\n')) {
    const i = linha.search(/#[\p{L}\d_]/u), t = (i < 0 ? linha : linha.slice(0, i)).trim(), limpo = t.replace(/^[=\-–—•*\s]+|[=:\s]+$/g, '')
    if (limpo) { const nivel = Math.max(1, t.match(/^=*/)[0].length); path = path.slice(0, nivel - 1); path[nivel - 1] = limpo; nome = path.filter(Boolean).join(' · ') }
    for (const x of tags(linha)) { if (!mods.has(nome)) mods.set(nome, []); mods.get(nome).push(x) }
  }
  return mods
}
async function sumario(g) {
  const porTag = new Map()
  for (const m of g.videos) for (const x of tags(m.text)) { if (!porTag.has(x)) porTag.set(x, []); porTag.get(x).push(m) }
  if (!porTag.size) return null
  const partes = new Map(), cobertas = new Set(), tentadas = new Set()
  const junta = ms => {
    const antes = partes.size
    for (const m of ms) {
      if (m.media?.type === 'video' || partes.has(m.id)) continue
      const c = tags(m.text).filter(x => porTag.has(x))
      if (c.length < 2 && !(c.length && /^\s*=/m.test(m.text))) continue
      partes.set(m.id, m.text); c.forEach(x => cobertas.add(x))
    }
    return partes.size > antes
  }
  junta(await tg.getHistory(g.c, { limit: 100 }))
  /* se não estava entre as últimas, procura pela tag de uma aula que ainda ficou sem módulo */
  for (let falhas = 0, i = 0; i < 8 && falhas < 2; i++) {
    const x = [...porTag.keys()].find(x => !cobertas.has(x) && !tentadas.has(x)); if (!x) break
    tentadas.add(x); const ms = []
    for await (const m of tg.iterSearchMessages({ chatId: g.c, query: '#' + x, limit: 30 })) ms.push(m)
    if (!junta(ms)) falhas++
  }
  if (!partes.size) return null
  const usados = new Set(), out = []
  for (const [nome, xs] of lerSumario([...partes].sort((a, b) => a[0] - b[0]).map(p => p[1]).join('\n'))) {
    const ms = xs.flatMap(x => porTag.get(x) || []).filter(m => !usados.has(m.id) && usados.add(m.id))
    if (ms.length) out.push([nome || 'Início', ms])
  }
  const resto = g.videos.filter(m => !usados.has(m.id)); if (resto.length) out.push(['Outros vídeos', resto])
  return out
}
function videos(g) {
  let mods = g.mods, n = 0
  if (!mods) {
    const by = new Map()
    for (const m of g.videos) { const t = topic(g, m); by.has(t) || by.set(t, []); by.get(t).push(m) }
    mods = [...by].map(([t, ms]) => [g.topics.size ? g.topics.get(t) || 'Geral' : '', ms])
  }
  const item = m => { const a = el('a', { className: 'it', href: url(g.c.id, m.id) }, el('span', { className: 'n', textContent: ++n }), el('span', { textContent: title(m) }), el('span', { className: 'mut', textContent: clock(m.media.duration) })); a.dataset.k = g.c.id + '/' + m.id; a.dataset.n = n; return a }
  $('list').replaceChildren(...(g.videos.length ? mods.flatMap(([nome, ms]) => nome ? [el('details', { className: 'mod' }, el('summary', {}, el('h3', { textContent: nome }), el('span', { className: 'mut' })), ...ms.map(item))] : ms.map(item))
    : [el('p', { className: 'mut', textContent: 'Nenhum vídeo neste grupo.' })]))
  const c = cursos()[g.c.id], v = c?.v || {}
  for (const id in v) paint({ chat: g.c.id, id }, v[id])
  document.querySelectorAll('.mod').forEach(contaMod)
  const atual = $('list').querySelector(`.it[data-k="${g.c.id}/${c?.last}"]`)?.closest('.mod') || $('list').querySelector('.mod')
  if (atual) atual.open = true
  const id = location.hash.match(/\/(\d+)$/)?.[1]; if (id) mark({ chat: g.c.id, id })
}
function contaMod(d) {
  const t = d.querySelectorAll('.it').length, k = d.querySelectorAll('.it.ok').length
  d.querySelector('summary .mut').textContent = `${k} de ${t}`; d.classList.toggle('feito', k === t); d.style.setProperty('--m', k / t)
}
function paint(l, x = cursos()[l.chat]?.v[l.id]) {
  const a = document.querySelector(`.it[data-k="${l.chat}/${l.id}"]`); if (!a || !x) return
  a.style.setProperty('--p', pct(x)); a.classList.toggle('ok', x.ok)
  a.firstChild.textContent = x.ok ? '✓' : a.dataset.n; if (x.ok) a.firstChild.setAttribute('aria-label', 'Concluído')
  const d = a.closest('.mod'); if (d) contaMod(d)
  a.lastChild.textContent = !x.ok && x.t > 5 ? `${clock(x.t)} de ${clock(x.d)}` : clock(x.d)
}
function mark(l) {
  now = l.chat + '/' + l.id
  document.querySelectorAll('.it').forEach(b => {
    const on = b.dataset.k === now; b.classList.toggle('on', on); on ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')
    if (on && b.closest('.mod')) b.closest('.mod').open = true
    if (on) $('list').scrollTop += b.getBoundingClientRect().top - $('list').getBoundingClientRect().top - 80
  })
}

/* arquivo no mesmo formato da exportação do Telegram, para importar no Fichário de aulas */
const local = d => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
async function exportar() {
  const G = [...groups], out = [], fail = []; $('exp').disabled = true
  for (const [i, g] of G.entries()) {
    $('info').textContent = `Lendo ${i + 1} de ${G.length}: ${g.name}`
    try { await fetchVideos(g) } catch { fail.push(g.name); continue }
    const basic = g.c.chatType === 'group'
    out.push({ name: g.name, type: basic ? 'private_group' : 'private_supergroup', id: basic ? -g.c.id : -g.c.id - 1000000000000, messages: [
      ...[...g.topics].map(([id, t]) => ({ id, type: 'service', action: 'topic_created', title: t })),
      ...g.videos.map(m => ({ id: m.id, type: 'message', date: local(m.date), from: m.sender?.displayName || '', media_type: 'video_file', mime_type: m.media.mimeType, duration_seconds: Math.round(m.media.duration || 0), file_name: m.media.fileName || '', text: m.text || '', ...(g.topics.size && { reply_to_message_id: topic(g, m) }) })),
    ] })
  }
  const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify({ chats: { list: out } })], { type: 'application/json' })), download: 'fichario.json' }); a.click()
  const n = out.reduce((x, c) => x + c.messages.filter(m => m.type === 'message').length, 0)
  $('info').textContent = `${out.length} grupos, ${n} vídeos no arquivo`; $('exp').disabled = false
  if (fail.length) say('Não consegui ler: ' + fail.join(', '), true)
}

/* transmissão: o player pede um trecho, o service worker repassa para cá */
const load = (v, n) => baixa(v, { offset: n * PART, partSize: 512, fileSize: Math.min((n + 1) * PART, v.size) })
async function baixa(v, trecho) {
  const run = async () => {
    const out = []
    // no mtcute, limit e fileSize são a posição final no arquivo, não o tamanho do trecho
    for await (const c of tg.downloadAsIterable(v.f, { ...trecho, abortSignal: v.corte.signal })) out.push(c)
    return new Uint8Array(await new Blob(out).arrayBuffer())
  }
  try { return await run() } catch (e) {
    if (!/FILE_REFERENCE/.test(String(e?.text || e?.message))) throw e
    v.f = (await message(v.l)).media; return run()
  }
}
function part(v, n) {
  if (!v.parts.has(n)) {
    const p = load(v, n); p.catch(() => v.parts.delete(n)); v.parts.set(n, p)
    if (v.parts.size > 100) v.parts.delete(v.parts.keys().next().value)
  }
  return v.parts.get(n)
}
function adianta(v, n, q = ADIANTA) { for (let i = n + 1; i <= n + q && i * PART < v.size; i++) part(v, i).catch(() => {}) }

/* MP4 fragmentado: não tem índice geral, e o Chrome varreria o arquivo inteiro antes de tocar.
   Aqui os fragmentos vão direto para o player, e o ponto de um pulo é achado por estimativa. */
const u32 = (b, i) => (b[i] << 24 | b[i + 1] << 16 | b[i + 2] << 8 | b[i + 3]) >>> 0
const u64 = (b, i) => u32(b, i) * 4294967296 + u32(b, i + 4)
const cc = (b, i) => String.fromCharCode(b[i], b[i + 1], b[i + 2], b[i + 3])
function caixas(b, i = 0, fim = b.length) {
  const out = []
  while (i + 8 <= fim) {
    let n = u32(b, i), c = i + 8
    if (n === 1) { n = u64(b, i + 8); c = i + 16 }
    if (n < 8) break
    out.push({ t: cc(b, i + 4), c, e: i + n }); i += n
  }
  return out
}
const filha = (b, x, ...nomes) => nomes.reduce((x, t) => x && caixas(b, x.c, x.e).find(y => y.t === t), x)
function codec(b, s) {
  const e = s.c + 8, t = cc(b, e + 4), fim = e + u32(b, e)
  if (t === 'avc1' || t === 'avc3') {
    const a = caixas(b, e + 86, fim).find(x => x.t === 'avcC')
    return a && t + '.' + [1, 2, 3].map(i => b[a.c + i].toString(16).padStart(2, '0')).join('')
  }
  if (t !== 'mp4a') return null
  const a = caixas(b, e + 36, fim).find(x => x.t === 'esds'); if (!a) return null
  let p = a.c + 4
  const desc = k => { if (b[p++] !== k) return false; while (b[p++] & 128); return true }
  if (!desc(3)) return null
  p += 3; if (!desc(4) || b[p] !== 0x40) return null
  p += 13; return desc(5) ? 'mp4a.40.' + (b[p] >> 3) : null
}
function fragmentado(b) {
  const moov = caixas(b).find(x => x.t === 'moov')
  if (!moov || moov.e > b.length || !filha(b, moov, 'mvex') || !window.MediaSource) return null
  const trilhas = caixas(b, moov.c, moov.e).filter(x => x.t === 'trak').map(x => {
    const id = filha(b, x, 'tkhd'), md = filha(b, x, 'mdia', 'mdhd'), h = filha(b, x, 'mdia', 'hdlr'), s = filha(b, x, 'mdia', 'minf', 'stbl', 'stsd')
    return { id: u32(b, id.c + (b[id.c] ? 20 : 12)), escala: u32(b, md.c + (b[md.c] ? 20 : 12)), tipo: cc(b, h.c + 8), codec: codec(b, s) }
  }).filter(x => x.tipo === 'vide' || x.tipo === 'soun')
  const mime = `video/mp4; codecs="${trilhas.map(x => x.codec).join(',')}"`
  if (!trilhas.length || trilhas.some(x => !x.codec) || !MediaSource.isTypeSupported(mime)) return null
  return { mime, fim: moov.e, guia: trilhas.find(x => x.tipo === 'vide') || trilhas[0] }
}
async function ler(w, pos, n) {
  const out = new Uint8Array(Math.max(0, Math.min(n, w.size - pos)))
  for (let i = 0; i < out.length;) {
    const k = Math.floor((pos + i) / PART), b = (await part(w, k)).subarray(pos + i - k * PART, pos + out.length - k * PART)
    if (!b.length) throw new Error('o Telegram devolveu um trecho vazio')
    out.set(b, i); i += b.length
  }
  return out
}
/* leitura pequena, para achar fragmentos sem baixar blocos inteiros */
async function miudo(w, pos, n) {
  if (w.parts.has(Math.floor(pos / PART)) && w.parts.has(Math.floor((pos + n - 1) / PART))) return ler(w, pos, n)
  const de = pos - pos % 4096, ate = Math.min(w.size, pos + n)
  const b = await baixa(w, { offset: de, partSize: 4, fileSize: ate })
  return b.subarray(pos - de, ate - de)
}
function tempoDe(b, moof, guia) {
  for (const tr of caixas(b, moof.c, Math.min(moof.e, b.length)).filter(x => x.t === 'traf')) {
    const h = filha(b, tr, 'tfhd'), d = filha(b, tr, 'tfdt')
    if (h && d && u32(b, h.c + 4) === guia.id) return (b[d.c] ? u64(b, d.c + 4) : u32(b, d.c + 4)) / guia.escala
  }
}
/* anota em w.frags os fragmentos { pos, t } que começam dentro de um bloco já baixado */
function anota(w, guia, b, base) {
  for (let i = b.indexOf(109, 4); i >= 0 && i + 12 <= b.length; i = b.indexOf(109, i + 1)) {
    if (cc(b, i) !== 'moof' || cc(b, i + 8) !== 'mfhd') continue
    const pos = base + i - 4, t = tempoDe(b, { c: i + 4, e: i - 4 + u32(b, i - 4) }, guia)
    if (t === undefined) w.separadas = true
    else if (!w.frags.some(x => x.pos === pos)) w.frags.push({ pos, t })
  }
  w.frags.sort((a, b) => a.pos - b.pos)
}
/* onde começar a ler para tocar em t. Cada ida ao Telegram pode levar segundos, então a faixa provável
   é pedida de uma vez, em paralelo, e o primeiro fragmento que servir já basta */
async function achaTempo(w, info, t, dur) {
  const base = { pos: info.fim, t: 0 }, ultimo = () => w.frags.filter(x => x.t <= t).at(-1) || base
  const escolhe = lo => { const antes = w.frags[w.frags.indexOf(lo) - 1]; return w.separadas && antes && lo.t - antes.t < 5 ? antes.pos : lo.pos }
  let recuo = 0
  for (let k = 0; k < 6; k++) {
    const lo = ultimo(), hi = w.frags.find(x => x.t > t) || { pos: w.size, t: dur }
    const alvo = lo.pos + (t - lo.t) / Math.max(.1, hi.t - lo.t) * (hi.pos - lo.pos)
    if (t - lo.t < 10 || alvo - lo.pos < 8 * PART) return escolhe(lo)
    const fim = Math.min(Math.floor((w.size - 1) / PART), Math.floor(alvo / PART) - recuo), ini = Math.max(Math.floor(lo.pos / PART), fim - 7)
    if (fim <= ini) return escolhe(lo)
    const antes = w.frags.length
    await new Promise((ok, no) => {
      let faltam = fim - ini + 1
      for (let n = ini; n <= fim; n++) part(w, n).then(b => { anota(w, info.guia, b, n * PART); if (!--faltam || t - ultimo().t < 10) ok() }, no)
    })
    recuo = w.frags.length === antes ? recuo + 8 : 0
  }
  return escolhe(ultimo())
}
async function fragmentos(w, info) {
  const v = $('v'), ms = new MediaSource(), endereco = URL.createObjectURL(ms), vivo = () => video === w
  const evento = (x, ...ns) => new Promise(ok => { const f = () => { ns.forEach(n => x.removeEventListener(n, f)); ok() }; ns.forEach(n => x.addEventListener(n, f)); if (x === v) setTimeout(f, 500) })
  const aberta = evento(ms, 'sourceopen'); v.src = endereco; await aberta; URL.revokeObjectURL(endereco)
  if (!vivo()) return
  const sb = ms.addSourceBuffer(info.mime), faz = async f => { const p = evento(sb, 'updateend'); f(); await p }
  const tem = t => sb.buffered.length && t >= sb.buffered.start(0) - .1 && t < sb.buffered.end(sb.buffered.length - 1)
  if (w.f.duration) ms.duration = w.f.duration
  let salto = false, pos = info.fim
  /* um pulo para fora do que já carregou cancela os downloads em andamento */
  const pulou = () => { salto = true; if (!tem(v.currentTime)) { w.corte.abort(); w.corte = new AbortController() } }
  v.addEventListener('seeking', pulou)
  try {
    const inicio = await miudo(w, 0, info.fim); if (!vivo()) return
    await faz(() => sb.appendBuffer(inicio))
    if (v.readyState < 1) await evento(v, 'loadedmetadata')
    salto = v.currentTime > 0
    while (vivo()) {
      if (salto) {
        salto = false; const t = v.currentTime
        if (!tem(t)) {
          let p; try { p = await achaTempo(w, info, t, ms.duration) } catch (e) { if (salto) continue; throw e }
          if (!vivo()) return
          if (salto) continue
          await faz(() => sb.remove(0, Infinity)); if (!vivo()) return
          sb.abort(); pos = p
        }
      }
      if (sb.buffered.length && !salto && v.currentTime < sb.buffered.start(0) && sb.buffered.start(0) - v.currentTime < 3) v.currentTime = sb.buffered.start(0)
      const fim = pos >= w.size, frente = tem(v.currentTime) ? sb.buffered.end(sb.buffered.length - 1) - v.currentTime : 0
      if (fim && ms.readyState === 'open') ms.endOfStream()
      if (fim || frente > 40) { await evento(v, 'seeking', 'timeupdate'); continue }
      const n = Math.floor(pos / PART), atual = part(w, n); adianta(w, n, PARALELO)
      let b; try { b = (await atual).subarray(pos - n * PART) } catch (e) { if (salto) continue; throw e }
      if (!vivo()) return
      if (salto && !tem(v.currentTime)) continue
      if (!b.length) throw new Error('o Telegram devolveu um trecho vazio')
      if (!w.lidos.has(n)) { w.lidos.add(n); anota(w, info.guia, await part(w, n), n * PART) }
      if (sb.buffered.length && v.currentTime - sb.buffered.start(0) > 60) await faz(() => sb.remove(0, v.currentTime - 30))
      if (!vivo()) return
      try { await faz(() => sb.appendBuffer(b)); pos += b.length } catch (e) {
        if (e.name !== 'QuotaExceededError') throw e
        if (v.currentTime > 10) await faz(() => sb.remove(0, v.currentTime - 5))
        await evento(v, 'seeking', 'timeupdate')
      }
    }
  } catch (e) { if (vivo() && !v.error) throw e } finally { v.removeEventListener('seeking', pulou) }
}
async function answer({ key, start, end }) {
  const v = video
  if (!v || String(v.key) !== key) return { status: 404 }
  if (start == null) start = Math.max(0, v.size - end), end = v.size - 1
  if (start >= v.size) return { status: 416, size: v.size }
  const n = Math.floor(start / PART), atual = part(v, n)
  /* só adianta na leitura em sequência; quando o player está pulando pelo arquivo, seria baixar à toa */
  if (n === v.ultimo || n === v.ultimo + 1) adianta(v, n)
  v.ultimo = n
  const data = await atual
  const from = start - n * PART, to = Math.min(data.length, (end ?? Infinity) - n * PART + 1)
  if (from >= data.length) return { status: 502 }
  return { status: 206, start, size: v.size, mime: v.mime, body: data.slice(from, to) }
}
async function worker() {
  if (!navigator.serviceWorker) throw new Error('abra por http://localhost ou https, não direto do arquivo')
  await navigator.serviceWorker.register('sw.js')
  if (navigator.serviceWorker.controller) return
  /* com Ctrl+F5 o Chrome abre a página sem o service worker, mesmo já instalado: é preciso pedir que ele assuma */
  const pronto = new Promise((ok, no) => {
    navigator.serviceWorker.addEventListener('controllerchange', ok, { once: true })
    setTimeout(() => no(new Error('o navegador não ligou o tocador; recarregue a página com F5')), 10000)
  })
  navigator.serviceWorker.ready.then(r => r.active.postMessage('assumir'))
  await pronto
}
navigator.serviceWorker?.addEventListener('message', async e => {
  try { e.ports[0].postMessage(await answer(e.data)) } catch (x) { e.ports[0].postMessage({ status: 502 }); if (x?.name !== 'AbortError') say(why(x), true) }
})

/* tela */
player()
$('dir').onchange = list
$('exp').onclick = exportar
$('kf').onsubmit = e => {
  e.preventDefault()
  localStorage.setItem('chave', JSON.stringify({ id: Number($('aid').value), hash: $('ahash').value.trim() })); connect()
}
$('pf').onsubmit = e => { e.preventDefault(); const p = $('pass').value; $('pass').value = ''; say('Entrando…'); askPass?.(p) }
$('lf').onsubmit = e => { e.preventDefault(); openLink() }
$('jf').onsubmit = e => {
  e.preventDefault()
  const p = $('at').value.trim().split(':').map(Number)
  if (p.some(isNaN)) return say('Escreva o tempo como 12:30.', true)
  $('v').currentTime = p.reduce((a, b) => a * 60 + b, 0); $('v').play().catch(() => {})
}
$('v').onloadedmetadata = resume
$('v').ontimeupdate = () => { if (!$('v').paused && Date.now() - (video?.saved || 0) > 5000) save() }
$('v').onpause = $('v').onseeked = $('v').onended = save
addEventListener('pagehide', save)
addEventListener('hashchange', route)
$('v').onerror = () => { if ($('v').getAttribute('src')) falhou('O navegador não conseguiu tocar este vídeo. Pode ser um formato que ele não suporta.') }
$('reset').onclick = () => { localStorage.removeItem('chave'); indexedDB.deleteDatabase('fichario'); location.reload() }
$('out').onclick = async () => { say('Saindo…'); try { await tg.logOut() } catch (e) { return say(why(e), true) } location.reload() }
connect().catch(e => { show(''); say(why(e), true) })
