import { TelegramClient, WebCryptoProvider } from '@mtcute/web'
import wasm from '@mtcute/wasm/mtcute.wasm'
import qrcode from 'qrcode-generator'

const $ = i => document.getElementById(i)
const PART = 512 * 1024
const show = id => ['keys', 'login', 'player'].forEach(x => { $(x).hidden = x !== id })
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
  say('Conectando ao Telegram…')
  tg = new TelegramClient({ apiId: k.id, apiHash: k.hash, storage: "fichario", crypto: new WebCryptoProvider({ wasmInput: await WebAssembly.compile(wasm) }), updates: false })
  let me = null
  try { me = await tg.getMe() } catch (e) {
    if (!/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED/.test(String(e?.text || e?.message))) return say(why(e), true)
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
  say(''); show('player'); $('out').hidden = false
  await folders()
}

/* vídeo */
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
async function open(l = parse($('link').value), got) {
  if (!l) return say('Cole um link como https://t.me/c/1234567890/42', true)
  say('Buscando o vídeo…'); $('v').removeAttribute('src'); $('v').load(); video = null
  try {
    const m = got || await message(l), f = m?.media
    if (!m) return say('Essa mensagem não existe mais.', true)
    if (f?.type !== 'video') return say('Essa mensagem não é um vídeo.', true)
    video = { l, f, key: Date.now(), size: f.fileSize, mime: f.mimeType || 'video/mp4', parts: new Map() }
    $('cap').textContent = m.text || f.fileName || ''
    mark(l)
    await worker()
    $('v').src = 'stream/' + video.key; say('')
    $('v').play().catch(() => {})
  } catch (e) { say(why(e), true) }
}

/* pastas, grupos e vídeos */
const INICIAL = 'aprender'
const el = (t, p, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e }
const norm = t => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
const clock = t => { t = Math.round(t || 0); const h = t / 3600 | 0, p = n => String(n).padStart(2, '0'); return (h ? h + ':' + p((t % 3600) / 60 | 0) : (t / 60 | 0)) + ':' + p(t % 60) }
let dirs = [], groups = [], turn = 0, now = ''
const title = m => (m.text || '').split('\n').find(x => x.trim())?.trim().slice(0, 160) || m.media.fileName || 'Vídeo ' + m.id

async function folders() {
  try {
    const all = (await tg.getFolders()).filters.filter(f => f._ !== 'dialogFilterDefault')
    dirs = all.map(f => ({ f, name: f.title?.text ?? String(f.title) }))
    $('dir').replaceChildren(el('option', { value: '', textContent: 'Todas as conversas' }), ...dirs.map((d, i) => el('option', { value: i, textContent: d.name })))
    const i = dirs.findIndex(d => norm(d.name) === INICIAL)
    if (i < 0) { $('info').textContent = 'Não achei a pasta "Aprender". Escolha outra.'; $('dir').value = ''; return }
    $('dir').value = i; await list()
  } catch (e) { say(why(e), true) }
}
async function list() {
  const t = ++turn, d = dirs[$('dir').value], seen = new Set()
  groups = []; $('groups').replaceChildren(); $('exp').disabled = true; $('info').textContent = 'Carregando grupos…'
  try {
    for await (const x of tg.iterDialogs(d ? { folder: d.f } : { archived: 'keep' })) {
      if (t !== turn) return
      const c = x.peer
      if (c.type !== 'chat' || seen.has(c.id)) continue
      seen.add(c.id); const g = { c, name: c.title, videos: null, topics: new Map() }; groups.push(g); $('groups').append(box(g))
      $('info').textContent = groups.length + ' grupos…'
    }
    $('info').textContent = groups.length === 1 ? '1 grupo' : groups.length + ' grupos'; $('exp').disabled = !groups.length
  } catch (e) { if (t === turn) { $('info').textContent = ''; say(why(e), true) } }
}
function fetchVideos(g) {
  return g.job ||= (async () => {
    const out = []
    if (g.c.isForum) for await (const t of tg.iterForumTopics(g.c)) g.topics.set(t.id, t.title)
    for await (const m of tg.iterSearchMessages({ chatId: g.c, filter: { _: 'inputMessagesFilterVideo' } })) {
      if (m.media?.type !== 'video') continue
      out.push(m); g.count.textContent = out.length + '…'
    }
    g.videos = out.reverse(); g.count.textContent = g.videos.length; return g.videos
  })().catch(e => { g.job = null; g.count.textContent = ''; throw e })
}
const topic = (g, m) => { const r = m.replyToMessage; return !g.topics.size ? 0 : r?.threadId && g.topics.has(r.threadId) ? r.threadId : g.topics.has(r?.id) ? r.id : 1 }
function box(g) {
  g.count = el('span', { className: 'mut' })
  g.body = el('div', {})
  const d = el('details', {}, el('summary', {}, el('b', { textContent: g.name }), g.count), g.body)
  d.ontoggle = async () => {
    if (!d.open || g.videos) return
    g.body.textContent = 'Buscando vídeos…'
    try { await fetchVideos(g); videos(g) } catch (e) { g.body.textContent = why(e) }
  }
  return g.box = d
}
function videos(g) {
  const by = new Map()
  for (const m of g.videos) { const t = topic(g, m); by.has(t) || by.set(t, []); by.get(t).push(m) }
  g.body.replaceChildren(...(g.videos.length ? [...by].flatMap(([t, ms]) => [
    ...(g.topics.size ? [el('h3', { textContent: g.topics.get(t) || 'Geral' })] : []),
    ...ms.map(m => { const b = el('button', { className: 'it', onclick: () => open({ chat: g.c.id, id: m.id }, m) }, el('span', { textContent: title(m) }), el('span', { className: 'mut', textContent: clock(m.media.duration) })); b.dataset.k = g.c.id + '/' + m.id; if (b.dataset.k === now) b.classList.add('on'); return b }),
  ]) : ['Nenhum vídeo neste grupo.']))
}
function mark(l) { now = l.chat + '/' + l.id; document.querySelectorAll('.it').forEach(b => b.classList.toggle('on', b.dataset.k === now)) }

/* arquivo no mesmo formato da exportação do Telegram, para importar no Fichário de aulas */
const local = d => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
async function exportar() {
  const G = [...groups], out = [], fail = []; $('exp').disabled = true
  for (const [i, g] of G.entries()) {
    $('info').textContent = `Lendo ${i + 1} de ${G.length}: ${g.name}`
    try { await fetchVideos(g) } catch { fail.push(g.name); continue }
    if (g.box.open) videos(g)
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
async function load(v, n) {
  const run = async () => {
    const out = []
    for await (const c of tg.downloadAsIterable(v.f, { offset: n * PART, limit: Math.min(PART, v.size - n * PART), partSize: 512, fileSize: v.size })) out.push(c)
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
    if (v.parts.size > 40) v.parts.delete(v.parts.keys().next().value)
  }
  return v.parts.get(n)
}
async function answer({ key, start, end }) {
  const v = video
  if (!v || String(v.key) !== key) return { status: 404 }
  if (start == null) start = Math.max(0, v.size - end), end = v.size - 1
  if (start >= v.size) return { status: 416, size: v.size }
  const n = Math.floor(start / PART), data = await part(v, n)
  if ((n + 1) * PART < v.size) part(v, n + 1).catch(() => {})
  const from = start - n * PART, to = Math.min(data.length, (end ?? Infinity) - n * PART + 1)
  if (from >= data.length) return { status: 502 }
  return { status: 206, start, size: v.size, mime: v.mime, body: data.slice(from, to) }
}
async function worker() {
  if (!navigator.serviceWorker) throw new Error('abra por http://localhost ou https, não direto do arquivo')
  await navigator.serviceWorker.register('sw.js')
  if (!navigator.serviceWorker.controller) await new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }))
}
navigator.serviceWorker?.addEventListener('message', async e => {
  try { e.ports[0].postMessage(await answer(e.data)) } catch (x) { e.ports[0].postMessage({ status: 502 }); say(why(x), true) }
})

/* tela */
$('dir').onchange = list
$('exp').onclick = exportar
$('kf').onsubmit = e => {
  e.preventDefault()
  localStorage.setItem('chave', JSON.stringify({ id: Number($('aid').value), hash: $('ahash').value.trim() })); connect()
}
$('pf').onsubmit = e => { e.preventDefault(); const p = $('pass').value; $('pass').value = ''; say('Entrando…'); askPass?.(p) }
$('lf').onsubmit = e => { e.preventDefault(); open() }
$('jf').onsubmit = e => {
  e.preventDefault()
  const p = $('at').value.trim().split(':').map(Number)
  if (p.some(isNaN)) return say('Escreva o tempo como 12:30.', true)
  $('v').currentTime = p.reduce((a, b) => a * 60 + b, 0); $('v').play().catch(() => {})
}
$('v').onerror = () => { if ($('v').getAttribute('src')) say('O navegador não conseguiu tocar este vídeo. Pode ser um formato que ele não suporta.', true) }
$('reset').onclick = () => { localStorage.removeItem('chave'); indexedDB.deleteDatabase('fichario'); location.reload() }
$('out').onclick = async () => { say('Saindo…'); try { await tg.logOut() } catch (e) { return say(why(e), true) } location.reload() }
connect().catch(e => say(why(e), true))
