import { TelegramClient, WebCryptoProvider, networkMiddlewares } from '@mtcute/web'
import wasm from '@mtcute/wasm/mtcute.wasm'
import qrcode from 'qrcode-generator'

/* dentro de outro site, alguém poderia esconder esta página e induzir a pessoa a clicar nela */
if (window.top !== window.self) { document.documentElement.replaceChildren(); throw new Error('O Fichário não abre dentro de outro site') }

const $ = i => document.getElementById(i)
const PART = 512 * 1024
const ADIANTA = 4 // blocos buscados além do que o player pediu
const PARALELO = 8 // o mesmo, para MP4 fragmentado: o Telegram é lento por bloco, mas aceita vários ao mesmo tempo
const show = id => ['boot', 'falha', 'keys', 'login', 'home', 'curso', 'aula', 'notas', 'afinacao'].forEach(x => { $(x).hidden = x !== id })
let avisoFim
const say = (t, bad, acao) => {
  clearTimeout(avisoFim); $('msg').className = bad ? 'bad' : ''; $('msg').replaceChildren(...(t ? [t] : []))
  if (!acao) return
  $('msg').append(el('button', { type: 'button', textContent: acao[0], onclick: () => { say(''); acao[1]() } })); avisoFim = setTimeout(say, 8000, '')
}
let tg, video, logado = false

const why = e => {
  const t = String(e?.text || e?.message || e)
  if (/API_ID_INVALID|API_ID_PUBLISHED/.test(t)) return 'O api_id ou o api_hash não confere. Clique em Trocar chave.'
  if (/sign ?up|UNOCCUPIED/i.test(t)) return 'Esse número não tem conta no Telegram.'
  if (/PHONE_NUMBER_BANNED/.test(t)) return 'O Telegram bloqueou esse número.'
  if (/PHONE_NUMBER|Invalid phone/.test(t)) return 'O Telegram não reconheceu esse número. Confira o código do país e o DDD.'
  if (/FLOOD/.test(t)) return 'O Telegram pediu para esperar um pouco antes de tentar de novo.'
  return 'Deu erro: ' + t
}

/* peças de tela */
const el = (t, p, ...k) => { const e = Object.assign(document.createElement(t), p); e.append(...k); return e }
function ic(nome, classe = 'lucide') {
  const ns = 'http://www.w3.org/2000/svg', s = document.createElementNS(ns, 'svg'), u = document.createElementNS(ns, 'use')
  s.setAttribute('class', classe); s.setAttribute('aria-hidden', 'true'); u.setAttribute('href', '#i-' + nome); s.append(u); return s
}
const liga = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', on) }
const norm = t => (t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
const clock = t => { t = Math.floor((t || 0) + .01); const h = t / 3600 | 0, p = n => String(n).padStart(2, '0'); return (h ? h + ':' + p((t % 3600) / 60 | 0) : (t / 60 | 0)) + ':' + p(t % 60) }
const espera = t => el('div', { className: 'espera' }, ic('logo', ''), el('p', { textContent: t }))
/* título grande: diminui com o tamanho do texto e nunca quebra uma palavra no meio */
function cartaz(h, t) {
  h.className = 'cartaz' + (t.length > 48 ? ' longo' : t.length > 24 ? ' medio' : '')
  h.style.setProperty('--w', Math.max(4, ...t.split(/\s+/).map(x => x.length))); h.textContent = t; return h
}

/* conexão e login */
const FORA = /SESSION_PASSWORD_NEEDED|AUTH_KEY_UNREGISTERED|SESSION_REVOKED|SESSION_EXPIRED|USER_DEACTIVATED/ // a conta não está conectada
async function connect() {
  const k = JSON.parse(localStorage.getItem('chave') || 'null')
  if (!k) { $('sobras').hidden = !Object.keys(localStorage).some(x => MEU.test(x)); return show('keys') }
  say(''); show('boot'); setTimeout(() => { $('demora').hidden = false }, 8000)
  tg = new TelegramClient({ apiId: k.id, apiHash: k.hash, storage: "fichario", crypto: new WebCryptoProvider({ wasmInput: await WebAssembly.compile(wasm) }), updates: false, network: {
    connectionCount: tipo => ({ main: 0, download: 4, upload: 1, downloadSmall: 2 })[tipo],
    middlewares: [networkMiddlewares.mediaThrottle({ getResourceLimit: () => 4 * 1024 * 1024 }), ...networkMiddlewares.basic().slice(1)],
  } })
  let me = null
  try { me = await tg.getMe() } catch (e) {
    if (!FORA.test(String(e?.text || e?.message))) return show('falha'), say(why(e), true)
  }
  if (!me) {
    show('login'); say('')
    try { await entra() } catch (e) { return say(why(e), true) }
  }
  say(''); logado = true; $('nav').hidden = false; route()
  await folders()
}

/* login: QR code lido por outro aparelho ou número e código, que serve quando o Telegram está neste mesmo celular */
const passo = id => ['scan', 'ff', 'cf', 'pf'].forEach(x => { $(x).hidden = x !== id })
/* mostra um formulário e espera a resposta; trocar o jeito de entrar cancela a espera */
const pede = (form, campo, signal) => new Promise((ok, no) => {
  signal.throwIfAborted(); passo(form); $(campo).focus()
  if (campo === 'fone') $(campo).setSelectionRange(99, 99) // o cursor vai para depois do +55
  signal.addEventListener('abort', () => no(signal.reason), { once: true })
  $(form).onsubmit = e => { e.preventDefault(); const v = campo === 'pass' ? $(campo).value : $(campo).value.trim(); if (campo !== 'fone') $(campo).value = ''; say('Entrando…'); ok(v) }
})
const senha = signal => { $('outro').hidden = true; if ($('msg').className !== 'bad') say(''); return pede('pf', 'pass', signal) }
const errada = () => say('Senha incorreta, tente de novo.', true)
async function porQr(signal) {
  passo('scan'); $('qr').hidden = false; $('denovo').hidden = true
  await tg.signInQr({ abortSignal: signal, password: () => senha(signal), invalidPasswordCallback: errada,
    onUrlUpdated(url) { const q = qrcode(0, 'M'); q.addData(url); q.make(); $('qr').src = q.createDataURL(6, 12) },
    onQrScanned() { say('Código lido, entrando…') } })
}
const LIGOU = 'O Telegram vai ligar para o seu número. O código são os 5 últimos dígitos de quem ligou.'
const CODIGO = {
  app: 'O Telegram mandou um código numa conversa do próprio aplicativo. Abra o Telegram, copie o código e volte aqui.',
  sms: 'O Telegram mandou um código por SMS.', call: 'O Telegram vai ligar para o seu número e falar o código.', flash_call: LIGOU, missed_call: LIGOU,
  email: 'O Telegram mandou um código para o seu e-mail.', fragment: 'O código está no site Fragment, onde o seu número foi comprado.',
}
async function porFone(signal) {
  const e2 = e => String(e?.text || e?.message)
  for (;;) {
    const phone = await pede('ff', 'fone', signal); let c, precisa = false
    try { c = await tg.sendCode({ phone, abortSignal: signal }) } catch (e) {
      if (signal.aborted) throw e
      if (/SESSION_PASSWORD_NEEDED/.test(e2(e))) precisa = true
      else if (/PHONE|FLOOD|Invalid phone/.test(e2(e))) { say(why(e), true); continue } else throw e
    }
    if (!precisa) {
      if (!c.phoneCodeHash) return // já estava conectado
      const onde = CODIGO[c.type]
      if (!onde) { say('O Telegram pediu um tipo de confirmação que não funciona aqui. Entre com o QR code.', true); continue }
      $('conde').textContent = onde
      say('')
    }
    let volta = false
    while (!precisa && !volta) try {
      const phoneCode = (await pede('cf', 'cod', signal)).replace(/\D/g, '')
      $('outro').hidden = true // trocar agora perderia um login já aceito
      return await tg.signIn({ phone, phoneCodeHash: c.phoneCodeHash, phoneCode, abortSignal: signal })
    } catch (e) {
      if (signal.aborted) throw e
      $('outro').hidden = false
      if (/SESSION_PASSWORD_NEEDED/.test(e2(e))) precisa = true
      else if (/PHONE_CODE_(INVALID|EMPTY)/.test(e2(e))) say('Código incorreto, tente de novo.', true)
      else if (/PHONE_CODE_EXPIRED/.test(e2(e))) { say('O código venceu. Peça outro.', true); volta = true }
      else throw e
    }
    while (precisa) {
      const password = await senha(signal)
      try { return await tg.checkPassword({ password, abortSignal: signal }) } catch (e) {
        if (/PASSWORD_HASH_INVALID/.test(e2(e))) errada(); else if (/FLOOD/.test(e2(e))) say(why(e), true); else throw e
      }
    }
  }
}
async function entra() {
  let fone = matchMedia('(pointer: coarse)').matches
  for (;;) {
    const c = new AbortController()
    $('outro').hidden = false; $('outro').textContent = fone ? 'Entrar com QR code' : 'Entrar com número de telefone'
    $('outro').onclick = () => { say(''); fone = !fone; c.abort() }
    try { return await (fone ? porFone : porQr)(c.signal) } catch (e) {
      if (c.signal.aborted) continue
      /* deixa a pessoa tentar de novo ou trocar o jeito de entrar; o QR não se repete sozinho para não irritar o limite do Telegram */
      say(why(e), true); if (fone) continue
      passo('scan'); $('qr').hidden = true; $('denovo').hidden = $('outro').hidden = false
      await new Promise(ok => { $('denovo').onclick = () => { say(''); ok() }; c.signal.addEventListener('abort', ok, { once: true }) })
    }
  }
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

/* endereços: #anotacoes, #afinacao, #curso/<grupo>, #curso/<grupo>/<vídeo>, #curso/<grupo>/<vídeo>/<segundo> e .../<começo>-<fim>, que já abre repetindo o trecho */
const url = (chat, id, em, ate) => `#curso/${chat}${id ? '/' + id : ''}${em == null ? '' : ate == null ? '/' + Math.floor(em) : `/${em.toFixed(2)}-${ate.toFixed(2)}`}`
let rota = 0, aberto = null, atual = 0, modulo = null
async function route() {
  if (!logado) return
  const t = ++rota, m = location.hash.match(/^#curso\/(-?\d+)(?:\/(\d+)(?:\/(\d+(?:\.\d+)?)(?:-(\d+(?:\.\d+)?))?)?)?$/), live = () => t === rota, anot = location.hash === '#anotacoes', afina = location.hash === '#afinacao'
  stop(); say(''); $('achados').hidden = true; $('nomes').close(); atual = 0
  for (const [a, on] of [['nini', !anot && !afina], ['nnot', anot], ['nafi', afina]]) on ? $(a).setAttribute('aria-current', 'page') : $(a).removeAttribute('aria-current')
  if (!m) { aberto = null; show(afina ? 'afinacao' : anot ? 'notas' : 'home'); scrollTo(0, 0); return afina ? undefined : anot ? telaNotas() : home() }
  const chat = Number(m[1]), id = Number(m[2]) || 0, em = m[3] == null ? null : Number(m[3]), ate = m[4] == null ? null : Number(m[4])
  if (em != null) history.replaceState(null, '', url(chat, id))
  if (aberto !== chat) { aberto = chat; modulo = null }
  atual = id; show(id ? 'aula' : 'curso'); id ? abreAula() : desenhaCurso(); scrollTo(0, 0)
  await Promise.all([lessons(chat, live), id && play({ chat, id, em, ate }, live)])
}
async function play(l, live) {
  $('player').classList.add('carregando')
  try {
    const m = G.get(l.chat)?.videos?.find(x => x.id === l.id) || await message(l), f = m?.media
    if (!live()) return
    if (!m) return falhou('Essa mensagem não existe mais.')
    if (f?.type !== 'video') return falhou('Essa mensagem não é um vídeo.')
    video = { l, f, key: Date.now(), size: f.fileSize, mime: f.mimeType || 'video/mp4', parts: new Map(), corte: new AbortController(), frags: [], lidos: new Set() }
    const linhas = (m.text || '').split('\n'), i = linhas.findIndex(x => x.trim())
    $('cap').textContent = (i >= 0 && linhas[i].trim().length <= 160 ? linhas.slice(i + 1).join('\n') : m.text || '').trim()
    start(m); cabecaAula(); trecho(l.ate > l.em ? { a: l.em, b: l.ate, on: true } : undefined)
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
const falhou = t => { $('player').classList.remove('carregando'); say(t, true) }
function stop() { save(); video?.corte.abort(); video = null; $('v').removeAttribute('src'); $('v').load() }
async function openLink() {
  const l = parse($('link').value)
  if (!l) return
  say('Buscando o vídeo…')
  try {
    const m = await message(l)
    if (!m) return say('Essa mensagem não existe mais.', true)
    if (!G.has(m.chat.id)) G.set(m.chat.id, course(m.chat))
    $('link').value = ''; const h = url(m.chat.id, m.id)
    if (location.hash === h) route(); else location.hash = h
  } catch (e) { say(why(e), true) }
}

/* guardado neste navegador:
   cursos      { [grupo]: { name, link, total, last, title, at, v: { [vídeo]: { t, d, ok, no, a, b, loop } } } }, "no" = a pessoa desmarcou depois de chegar ao fim
   indice:<g>  { nome, link, mods: [[módulo, [[id, título, duração], …]], …] }, a lista de aulas de cada curso já aberto
   nomes:<g>   { regras: [[regex, troca], …], um: { [vídeo]: nome } }, os nomes que a pessoa mudou; o índice guarda sempre o original
   anotacoes   [{ id, chat, video, t, fim, texto, at, aula, curso }], com "fim" quando é um trecho para repetir */
const le = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }
function grava(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch { say('O navegador está sem espaço para guardar seu progresso.', true); return false } }
const cursos = () => le('cursos', {})
const edit = f => { const c = cursos(); f(c); grava('cursos', c) }
const tlink = (c, id) => c.username ? `https://t.me/${c.username}/${id}` : c.type === 'chat' && c.chatType !== 'group' ? `https://t.me/c/${-c.id - 1000000000000}/${id}` : ''
const seen = c => Object.values(c?.v || {}).filter(x => x.ok).length

const indices = new Map()
const indice = chat => { if (!indices.has(chat)) { const i = le('indice:' + chat, null); if (!i) return null; indices.set(chat, i) } return indices.get(chat) }
const listas = new Map() // aulas já com os nomes trocados; apagada quando o índice ou os nomes mudam
function aulas(chat) {
  if (!indice(chat)) return []
  if (!listas.has(chat)) {
    const { regras = [], um = {} } = le('nomes:' + chat, {}), rs = compila(regras).filter(x => x.re)
    listas.set(chat, indice(chat).mods.flatMap(([mod, ms]) => ms.map(([id, t, d], i) => ({ id, t: um[id] || troca(rs, t), original: t, d, mod, n: i + 1, de: ms.length }))))
  }
  return listas.get(chat)
}
/* regras de nome: regex sem diferenciar maiúsculas, em todas as ocorrências, uma depois da outra */
const compila = regras => regras.map(([de, por]) => {
  if (!de) return {}
  try { return { re: new RegExp(de, 'giu'), por } } catch { try { return { re: new RegExp(de, 'gi'), por } } catch (e) { return { erro: true } } }
})
const troca = (rs, t) => rs.reduce((x, { re, por }) => x.replace(re, por), t).trim() || t
const aulaDaNota = n => (n.video && aulas(n.chat).find(a => a.id === n.video)?.t) || n.aula
const nomeDe = chat => G.get(chat)?.name || indice(chat)?.nome || cursos()[chat]?.name || 'Curso'
const totalDe = (chat, c) => indice(chat) ? aulas(chat).length : c?.total
const onde = (a, curso) => [curso, a.mod, curso ? 'aula ' + a.n : `Aula ${a.n} de ${a.de}`].filter(Boolean)
/* a aula em que a pessoa está: a última aberta ou, se já foi feita, a próxima que falta */
function alvo(chat, c = cursos()[chat]) {
  const ms = aulas(chat), falta = a => !c?.v[a.id]?.ok, i = ms.findIndex(a => a.id === c?.last)
  if (i < 0) return c?.last ? { id: c.last, t: c.title, d: c.v[c.last]?.d } : ms.find(falta) || ms[0]
  return falta(ms[i]) ? ms[i] : ms.slice(i + 1).find(falta) || ms.find(falta) || ms[i]
}
const conta = (chat, c) => {
  const n = seen(c), t = totalDe(chat, c)
  return t == null ? (n ? n + (n === 1 ? ' aula feita' : ' aulas feitas') : '') : n ? `${Math.min(n, t)} de ${t} aulas feitas` : t === 1 ? '1 aula' : t + ' aulas'
}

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
  w.saved = Date.now(); let virou = false
  edit(c => {
    const o = c[w.l.chat]; if (!o) return
    const x = o.v[w.l.id] ||= {}, fim = v.currentTime >= v.duration * .95, antes = !!x.ok
    if (!fim) delete x.no
    Object.assign(x, { t: v.currentTime, d: v.duration, ok: antes || (fim && !x.no) }); virou = x.ok && !antes; o.at = Date.now()
  })
  if (virou) mudou(w.l.chat)
}
function resume() {
  if (!video) return
  const { chat, id, em } = video.l, x = cursos()[chat]?.v[id]
  if (em != null) $('v').currentTime = em
  else if (x && !x.ok && x.t > 5 && x.t < x.d * .95) $('v').currentTime = x.t
  video.ready = true
}
function marca(chat, id, ok) {
  const a = aulas(chat).find(x => x.id === id)
  if (video?.l.chat === chat && video.l.id === id) save()
  edit(c => {
    const o = c[chat] ||= { v: {}, name: nomeDe(chat), link: indice(chat)?.link || '', total: totalDe(chat), at: Date.now() }
    const x = o.v[id] ||= { t: 0, d: a?.d || 0 }; x.ok = ok; if (!ok && x.t >= x.d * .95) x.no = true; else delete x.no
  })
  mudou(chat)
}
/* algo mudou no progresso: redesenha o que estiver na tela */
function mudou(chat) {
  if (aberto !== chat) return
  if (atual) { cabecaAula(); listaAula() } else desenhaCurso()
}

/* fotos dos grupos */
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
  olho.unobserve(e.target); const u = await foto(e.target.chat); if (u) e.target.append(el('img', { alt: '', src: u }))
}), { rootMargin: '200px' })
function capa(id) { const d = el('div', { className: 'capa', chat: id }, ic('guitarra')); olho.observe(d); return d }
/* retícula de cartaz: a foto do grupo vira pontos, maiores onde ela é mais clara */
const reticulas = new Map()
function reticula(id) {
  if (!reticulas.has(id)) reticulas.set(id, (async () => {
    const u = await foto(id); if (!u) return null
    const img = el('img', { src: u }); await img.decode()
    const W = 1080, H = 1280, P = 11, w = Math.ceil(W / P), h = Math.ceil(H / P) * 2, k = Math.max(w / img.width, h / 2 / img.height)
    const p = el('canvas', { width: w, height: h }).getContext('2d', { willReadFrequently: true })
    p.drawImage(img, (w - img.width * k) / 2, (h / 2 - img.height * k) * .2 * 2, img.width * k, img.height * k * 2)
    const d = p.getImageData(0, 0, w, h).data, luz = Array.from({ length: w * h }, (_, i) => d[i * 4] * .3 + d[i * 4 + 1] * .59 + d[i * 4 + 2] * .11)
    const em = [...luz].sort((a, b) => a - b), lo = em[em.length * .08 | 0], hi = Math.max(lo + 30, em[em.length * .94 | 0])
    const c = el('canvas', { width: W, height: H }), x = c.getContext('2d'); x.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent'); x.beginPath()
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const v = Math.min(1, Math.max(0, (luz[j * w + i] - lo) / (hi - lo))), r = P * .56 * Math.sqrt(v * v * (3 - 2 * v)); if (r < 1) continue
      const X = (i + (j % 2 ? 1 : .5)) * P, Y = (j + .5) * P / 2; x.moveTo(X + r, Y); x.arc(X, Y, r, 0, 7)
    }
    x.fill(); return c
  })().then(c => { if (!c) reticulas.delete(id); return c }, () => { reticulas.delete(id); return null }))
  return reticulas.get(id)
}

/* início */
function home() {
  const todos = cursos(), usados = Object.keys(todos).map(Number).sort((a, b) => todos[b].at - todos[a].at), chat = usados[0]
  grade(); recentes()
  const ret = el('div', { className: 'ret' }, ic('logo', '')); ret.setAttribute('aria-hidden', 'true')
  if (chat == null) {
    $('seguir').hidden = true
    return $('hero').replaceChildren(el('div', { className: 'palco' }, el('div', {}, cartaz(el('h1', {}), 'Escolha um curso'), el('p', { textContent: 'A última aula, o seu progresso e as suas anotações ficam guardados aqui.' }))), ret)
  }
  const c = todos[chat], a = alvo(chat, c), ms = aulas(chat), x = c.v[a?.id], nome = nomeDe(chat)
  /* curso começado antes de existir o índice: monta a lista por trás e volta aqui */
  if (!ms.length) group(chat).then(indexa).then(() => { if (!$('home').hidden && indice(chat)) home() }).catch(e => console.warn('índice:', e))
  const doMod = a ? ms.filter(y => y.mod === a.mod) : [], feitas = doMod.filter(y => c.v[y.id]?.ok).length
  const passo = doMod.length ? [el('div', { className: 'passo' }, el('div', { ariaHidden: 'true' }, ...(doMod.length <= 70 ? doMod.map(y => el('i', { className: c.v[y.id]?.ok ? 'ok' : y.id === a.id ? 'on' : '' })) : [])), el('span', { className: 'num', textContent: `${a.mod ? a.mod + ': ' : ''}${feitas} de ${doMod.length} aulas feitas` }))] : []
  $('hero').replaceChildren(el('div', { className: 'palco' },
    el('div', {}, cartaz(el('h1', {}), a?.t || nome), el('p', { textContent: a?.n ? onde(a, nome).join(', ') : nome })), ...passo,
    el('div', { className: 'acoes' }, ...(a ? [el('a', { className: 'btn', href: url(chat, a.id) }, ic('play'), x?.ok ? 'Rever' : x?.t > 5 ? 'Continuar em ' + clock(x.t) : 'Assistir')] : []), el('a', { className: 'btn ghost', href: url(chat), textContent: 'Ver curso' }))), ret)
  reticula(chat).then(r => { if (r) ret.replaceChildren(r) })
  const i = ms.findIndex(y => y.id === a?.id), fila = i < 0 ? [] : ms.slice(i + 1).filter(y => !c.v[y.id]?.ok).slice(0, 5)
  $('seguir').hidden = !fila.length; $('segtodas').href = url(chat)
  $('fila').replaceChildren(...fila.map(y => el('a', { className: 'item', href: url(chat, y.id), title: y.t }, el('span', { className: 'ci', textContent: y.n }), el('span', { className: 'meta' }, el('span', { className: 'n', textContent: y.t }), el('span', { className: 's num', textContent: clock(y.d) })))))
}
function cartao(id, nome, c) {
  const t = totalDe(id, c), n = seen(c), barra = n && t ? [el('span', { className: 'bar' }, el('i', {}))] : []
  if (barra[0]) barra[0].firstChild.style.width = Math.min(100, n / t * 100) + '%'
  return el('a', { className: 'cartao', href: url(id) }, capa(id), el('span', {}, ...barra, el('b', { textContent: nome }), el('small', { className: 'num', textContent: conta(id, c) })))
}
/* os cursos começados vêm primeiro, mesmo os de outra pasta */
function grade(...fim) {
  const c = cursos(), ids = Object.keys(c).map(Number).sort((a, b) => c[b].at - c[a].at)
  $('grade').replaceChildren(...ids.map(id => cartao(id, nomeDe(id), c[id])), ...groups.filter(g => !c[g.c.id]).map(g => cartao(g.c.id, g.name)), ...fim)
}

/* aulas de um curso, com o botão de marcar como feita */
function linha(chat, a, c) {
  const x = c?.v[a.id], ok = !!x?.ok, meio = !ok && (a.id === atual || x?.t > 5), dica = ok ? 'Desmarcar' : 'Marcar como feita'
  const b = el('button', { type: 'button', className: 'check' + (ok ? ' on' : meio ? ' meio' : ''), title: dica, onclick: () => {
    const lista = b.closest('#list, #aulasdaqui'); marca(chat, a.id, !ok); lista.querySelector(`[data-id="${a.id}"]`)?.focus({ preventScroll: true })
  } }, ok ? ic('feita') : meio ? ic('play') : String(a.n))
  b.dataset.id = a.id; b.setAttribute('aria-label', `${a.t}: ${dica.toLowerCase()}`)
  const l = el('a', { href: url(chat, a.id), title: a.t }, el('span', { className: 'meta' }, el('span', { className: 'n', textContent: a.t })), el('span', { className: 'v', textContent: !ok && x?.t > 5 ? `${clock(x.t)} de ${clock(x.d)}` : clock(a.d) }))
  if (a.id === atual) l.setAttribute('aria-current', 'true')
  return el('div', { className: 'item aula' + (a.id === atual ? ' on' : '') }, b, l)
}
function desenhaCurso() {
  const chat = aberto, c = cursos()[chat], i = indice(chat), ms = aulas(chat), nome = nomeDe(chat), a = alvo(chat, c), link = c?.link || i?.link, comecou = c?.last || seen(c)
  if ($('cnome').textContent !== nome) cartaz($('cnome'), nome)
  if ($('ccapa').firstChild?.chat !== chat) $('ccapa').replaceChildren(capa(chat))
  $('cconta').textContent = conta(chat, c)
  $('cacoes').replaceChildren(...(a ? [el('a', { className: 'btn', href: url(chat, a.id) }, ic('play'), comecou ? 'Continuar' + (a.n ? ' aula ' + a.n : '') : 'Começar')] : []), ...(link ? [el('a', { className: 'btn ghost', href: link, target: '_blank', rel: 'noopener', textContent: 'Abrir no Telegram' })] : []), ...(ms.length ? [el('button', { type: 'button', className: 'icon-btn', ariaLabel: 'Editar nomes das aulas', title: 'Editar nomes das aulas', onclick: abreNomes }, ic('ajustes'))] : []))
  const mods = i?.mods || [], esc = !!le('esconder', false)
  if (modulo == null || modulo >= mods.length) modulo = null
  const k = modulo ?? Math.max(0, mods.findIndex(([n]) => n === a?.mod))
  $('cmods').hidden = mods.length < 2; liga($('esconder'), esc); $('cmod').textContent = mods[k]?.[0] || 'Aulas'
  if (!i) { if (!$('list').querySelector('.espera')) $('list').replaceChildren(espera('Buscando aulas…')); return }
  const rolagem = $('mods').scrollTop
  $('mods').replaceChildren(...mods.map(([n, xs], j) => { const f = xs.filter(y => c?.v[y[0]]?.ok).length, b = el('button', { type: 'button', className: 'item' + (j === k ? ' on' : ''), onclick: () => { modulo = j; desenhaCurso(); $('mods').children[j].focus({ preventScroll: true }); if ($('caulas').getBoundingClientRect().top < 0 || innerWidth <= 760) $('caulas').scrollIntoView() } }, el('span', { className: 'meta' }, el('span', { className: 'n', textContent: n || 'Aulas' })), el('span', { className: 'v', textContent: f ? `${f}/${xs.length}` : xs.length })); b.setAttribute('aria-pressed', j === k); return b }))
  $('mods').scrollTop = rolagem
  const ids = new Set((mods[k]?.[1] || []).map(y => y[0])), vis = ms.filter(y => ids.has(y.id) && !(esc && c?.v[y.id]?.ok))
  $('list').replaceChildren(...(vis.length ? vis.map(y => linha(chat, y, c)) : [el('p', { className: 'hint item', textContent: ms.length ? 'Todas as aulas daqui já foram feitas.' : 'Nenhum vídeo neste grupo.' })]))
}

/* nomes das aulas: as regras valem para o curso todo, e um nome escrito à mão vale mais que elas */
const PRONTAS = { 'Tirar “By @…” do fim': '\\s*[-–|]?\\s*By @\\w+.*$', 'Tirar número do começo': '^\\d+\\s*[-–.):]*\\s*' }
let nomes = null // rascunho da janela aberta: { chat, regras, um, linhas, antes }
const limpos = () => ({ regras: nomes.regras.filter(x => x[0]), um: nomes.um })
function abreNomes() {
  const chat = aberto, g = le('nomes:' + chat, {})
  nomes = { chat, regras: g.regras?.length ? g.regras : [['', '']], um: g.um || {} }; nomes.antes = JSON.stringify(limpos())
  let mod
  nomes.linhas = aulas(chat).map(a => {
    const i = el('input', { className: 'input', ariaLabel: 'Nome de ' + a.original, oninput: () => { const v = i.value.trim(); if (v && v !== l.auto) nomes.um[a.id] = v; else delete nomes.um[a.id]; previa(i) }, onblur: () => previa() })
    const volta = el('button', { type: 'button', className: 'link', textContent: 'Desfazer edição', onclick: () => { delete nomes.um[a.id]; previa(); i.focus() } }), era = el('small', {}), l = { a, i, volta, era, auto: '' }
    l.no = el('div', { className: 'nome' }, i, el('div', {}, era, volta)); return l
  })
  $('nlinhas').replaceChildren(...nomes.linhas.flatMap(l => l.a.mod && l.a.mod !== mod ? [el('h3', { textContent: mod = l.a.mod }), l.no] : [l.no]))
  $('naviso').textContent = ''; desenhaRegras(); $('nomes').showModal(); $('nlinhas').scrollTop = 0
}
function desenhaRegras() {
  $('nregras').replaceChildren(...nomes.regras.map((x, k) => {
    const campo = (j, dica) => el('input', { className: 'input', value: x[j], placeholder: dica, ariaLabel: `${dica}, regra ${k + 1}`, spellcheck: false, autocomplete: 'off', oninput: e => { x[j] = e.target.value; previa() } })
    return el('div', { className: 'regra' }, campo(0, 'Procurar (regex)'), campo(1, 'Trocar por (vazio apaga)'), el('button', { type: 'button', className: 'icon-btn', ariaLabel: 'Apagar regra ' + (k + 1), onclick: () => { nomes.regras.splice(k, 1); if (!nomes.regras.length) nomes.regras.push(['', '']); desenhaRegras() } }, ic('lixo')))
  })); previa()
}
/* "escrevendo" é o campo em uso, que não pode ser reescrito no meio da digitação */
function previa(escrevendo) {
  const rs = compila(nomes.regras), ruim = rs.some(x => x.erro), bons = rs.filter(x => x.re); let mudam = 0
  ;[...$('nregras').children].forEach((d, k) => d.firstChild.setAttribute('aria-invalid', !!rs[k].erro))
  for (const l of nomes.linhas) {
    l.auto = troca(bons, l.a.original); const mao = nomes.um[l.a.id], t = mao || l.auto, muda = t !== l.a.original
    if (l.i !== escrevendo) l.i.value = t
    l.era.textContent = muda ? 'Era: ' + l.a.original : ''; l.volta.hidden = !mao; mudam += muda
  }
  $('nconta').textContent = ruim ? 'Tem uma regex com erro. Corrija para salvar.' : `${mudam} de ${nomes.linhas.length} nomes mudam`
  $('nconta').classList.toggle('erro', ruim); $('nsalvar').disabled = ruim
}
function regraPronta(de) {
  if (nomes.regras.some(x => x[0] === de)) return
  const vaga = nomes.regras.find(x => !x[0] && !x[1]); if (vaga) vaga[0] = de; else nomes.regras.push([de, ''])
  desenhaRegras()
}
function salvaNomes() {
  if (!grava('nomes:' + nomes.chat, limpos())) return
  listas.delete(nomes.chat); $('nomes').close(); mudou(nomes.chat); say('Nomes salvos.'); avisoFim = setTimeout(say, 4000, '')
}

/* tela da aula */
function abreAula() {
  $('cap').textContent = ''; $('nova').value = ''; momento = null; editando = 0
  cabecaAula(); listaAula(); notasDaAula(); trecho()
  $('aulasdaqui').querySelector('.on')?.scrollIntoView({ block: 'center' })
}
function cabecaAula() {
  const c = cursos()[aberto], a = aulas(aberto).find(x => x.id === atual), ok = !!c?.v[atual]?.ok, link = G.get(aberto) ? tlink(G.get(aberto).c, atual) : c?.last === atual ? c.link : ''
  $('acurso').textContent = nomeDe(aberto); $('volta').href = url(aberto)
  $('atg').hidden = !link; $('atg').href = link || '#'
  $('vt').textContent = a?.t || (c?.last === atual && c.title) || 'Carregando…'; $('onde').textContent = a ? onde(a).reverse().join(', ') : ''
  $('feita').className = ok ? 'btn' : 'btn ghost'; $('feita').setAttribute('aria-pressed', ok); $('feita').lastChild.textContent = ok ? 'Feita' : 'Marcar como feita'
}
function listaAula() {
  const ms = aulas(aberto), a = ms.find(x => x.id === atual) || ms[0], c = cursos()[aberto], topo = $('aulasdaqui').scrollTop
  $('amod').textContent = a?.mod || ''
  $('aulasdaqui').replaceChildren(...(a ? ms.filter(x => x.mod === a.mod).map(x => linha(aberto, x, c)) : [espera('Buscando aulas…')])); $('aulasdaqui').scrollTop = topo
}
function aba(k) {
  for (const [b, d, on] of [['tn', 'abanotas', k === 'n'], ['ta', 'abaaulas', k === 'a']]) { liga($(b), on); $(d).hidden = !on }
  const on = k === 'a' && $('aulasdaqui').querySelector('.on'); if (on) $('aulasdaqui').scrollTop = on.offsetTop - $('aulasdaqui').offsetTop - 120
}

/* anotações */
const notas = () => le('anotacoes', [])
const mudaNotas = f => grava('anotacoes', f(notas()))
let momento = null, editando = 0, notaAberta = 0
const tempoDaNota = n => n.t == null ? '' : clock(n.t) + (n.fim != null ? ' a ' + clock(n.fim) : '')
const minuto = () => momento ?? Math.floor($('v').currentTime || 0)
const pintaMinuto = () => { $('prt').textContent = 'Marcar em ' + clock(minuto()) }
function apaga(n, depois) {
  const i = notas().findIndex(x => x.id === n.id), copia = notas()[i]; if (!copia) return
  if (!mudaNotas(ns => ns.filter(x => x.id !== n.id))) return
  depois(); say('Anotação apagada.', false, ['Desfazer', () => { mudaNotas(ns => ns.toSpliced(i, 0, copia)); depois() }])
}
function notasDaAula() {
  if (!atual) return
  const ns = notas().filter(n => n.chat === aberto && n.video === atual).sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity) || a.at - b.at)
  $('notasaula').replaceChildren(...ns.map(n => {
    const ed = editando === n.id, corpo = ed ? el('textarea', { className: 'input', value: n.texto, placeholder: n.fim != null ? 'O que treinar neste trecho?' : '', ariaLabel: 'Editar anotação', oninput: e => { const v = e.target.value; mudaNotas(xs => xs.map(x => x.id === n.id ? { ...x, texto: v } : x)) } }) : el('p', { className: n.texto.trim() ? '' : 'hint', textContent: n.texto.trim() || (n.fim != null ? 'Trecho sem texto' : 'Vazia') })
    return el('div', { className: 'nota' + (n.fim != null ? ' comtrecho' : '') }, el('div', {}, ...(n.t != null ? [el('button', { type: 'button', className: 'mini num', ariaLabel: (n.fim != null ? 'Repetir de ' : 'Ir para ') + tempoDaNota(n), onclick: () => { if (video?.ready) { if (n.fim != null) trecho({ a: n.t, b: n.fim, on: true }); $('v').currentTime = n.t; $('v').play().catch(() => {}) } } }, ...(n.fim != null ? [ic('repetir')] : []), tempoDaNota(n))] : []), corpo),
      el('div', {}, el('button', { type: 'button', className: 'icon-btn', ariaLabel: ed ? 'Concluir' : 'Editar', title: ed ? 'Concluir' : 'Editar', onclick: () => { editando = ed ? 0 : n.id; notasDaAula(); if (!ed) $('notasaula').querySelector('textarea').focus() } }, ic(ed ? 'feita' : 'lapis')),
        el('button', { type: 'button', className: 'icon-btn', ariaLabel: 'Apagar', title: 'Apagar', onclick: () => apaga(n, notasDaAula) }, ic('lixo'))))
  }))
}
function anota1() {
  const texto = $('nova').value.trim(); if (!texto || !atual) return $('nova').focus()
  const t = $('prender').classList.contains('on') ? minuto() : null
  if (!mudaNotas(ns => [{ id: Date.now(), chat: aberto, video: atual, t, texto, at: Date.now(), aula: $('vt').textContent, curso: nomeDe(aberto) }, ...ns])) return
  $('nova').value = ''; momento = null; pintaMinuto(); notasDaAula()
}
/* guarda a repetição atual como anotação e já abre o texto dela; a mesma repetição não é guardada duas vezes */
function anotaTrecho() {
  if (!repete || !atual) return
  const { a, b } = repete, igual = notas().find(n => n.chat === aberto && n.video === atual && n.fim != null && Math.abs(n.t - a) < .01 && Math.abs(n.fim - b) < .01), id = igual?.id || Date.now()
  if (!igual && !mudaNotas(ns => [{ id, chat: aberto, video: atual, t: a, fim: b, texto: '', at: id, aula: $('vt').textContent, curso: nomeDe(aberto) }, ...ns])) return
  editando = id; aba('n'); notasDaAula(); $('notasaula').querySelector('textarea').focus()
}
function recentes() {
  const ns = notas().filter(n => n.texto.trim() || n.fim != null).sort((a, b) => b.at - a.at).slice(0, 3)
  $('recentes').hidden = !ns.length
  $('ultimas').replaceChildren(...ns.map(n => el('div', {}, ...(n.video && n.t != null ? [el('a', { className: 'mini num', href: url(n.chat, n.video, n.t, n.fim), ariaLabel: `${n.fim != null ? 'Treinar' : 'Assistir em'} ${tempoDaNota(n)}` }, ...(n.fim != null ? [ic('repetir')] : []), tempoDaNota(n))] : []), el('span', {}, el('b', { textContent: n.texto.trim() || 'Trecho sem texto' }), el('small', { textContent: aulaDaNota(n) || 'Anotação livre' })))))
}
function telaNotas() { $('nbusca').value = ''; const ns = notas(); if (!ns.some(n => n.id === notaAberta)) notaAberta = ns[0]?.id || 0; listaNotas(); abreNota() }
function listaNotas() {
  const q = norm($('nbusca').value), ns = notas(), vis = ns.filter(n => !q || norm(`${aulaDaNota(n)} ${n.curso} ${n.texto}`).includes(q)), topo = $('nitens').scrollTop
  $('nitens').replaceChildren(...(vis.length ? vis.map(n => {
    const b = el('button', { type: 'button', className: 'item' + (n.id === notaAberta ? ' on' : ''), onclick: () => { notaAberta = n.id; listaNotas(); abreNota(); $('nitens').querySelector('.on')?.focus({ preventScroll: true }); if (innerWidth <= 760) $('neditor').scrollIntoView() } }, el('span', { className: 'meta' }, el('span', { className: 'n', textContent: aulaDaNota(n) || 'Anotação livre' }), el('span', { className: 's', textContent: n.texto.trim() || (n.fim != null ? 'Trecho sem texto' : 'Vazia') })), el('span', { className: 'v', textContent: tempoDaNota(n) }))
    b.setAttribute('aria-pressed', n.id === notaAberta); return b
  }) : [el('p', { className: 'hint', textContent: ns.length ? 'Nenhuma anotação com esse texto.' : 'Suas anotações das aulas aparecem aqui.' })])); $('nitens').scrollTop = topo
}
function abreNota() {
  const n = notas().find(x => x.id === notaAberta), a = n?.video && aulas(n.chat).find(x => x.id === n.video)
  $('ntit').textContent = (n && aulaDaNota(n)) || 'Anotação livre'; $('nsub').textContent = a ? onde(a, nomeDe(n.chat)).join(', ') : n?.video ? n.curso : 'Não está ligada a nenhuma aula'
  $('nabrir').hidden = !n?.video; if (n?.video) { $('nabrir').href = url(n.chat, n.video, n.t, n.fim); $('nabrir').lastChild.textContent = n.fim != null ? 'Treinar ' + tempoDaNota(n) : n.t != null ? 'Assistir em ' + clock(n.t) : 'Abrir a aula' }
  $('ntexto').value = n?.texto || ''; $('napagar').hidden = !n
}
function novaNota(texto = '') {
  const vazia = !texto && notas().find(n => !n.texto.trim() && !n.video)
  if (vazia) notaAberta = vazia.id
  else { const id = Date.now(); if (!mudaNotas(ns => [{ id, chat: null, video: 0, t: null, texto, at: id, aula: '', curso: '' }, ...ns])) return; notaAberta = id }
  $('nbusca').value = ''; listaNotas(); if (!texto) { abreNota(); $('ntexto').focus() } else $('napagar').hidden = false
}
function escreveNota() {
  const v = $('ntexto').value
  if (!notas().some(n => n.id === notaAberta)) return novaNota(v)
  mudaNotas(ns => ns.map(n => n.id === notaAberta ? { ...n, texto: v } : n)); listaNotas()
}

/* busca: aulas dos cursos já abertos e cursos pelo nome */
function procura() {
  const bruto = $('link').value, ps = norm(bruto).split(/\s+/).filter(Boolean), D = $('achados'), bate = t => { const n = norm(t); return ps.every(p => n.includes(p)) }
  if (!ps.length) { D.hidden = true; return }
  D.hidden = false
  if (parse(bruto)) return D.replaceChildren(el('p', { className: 'hint', textContent: 'Aperte Enter para abrir o vídeo desse link.' }))
  const ids = new Set([...Object.keys(localStorage).filter(k => k.startsWith('indice:')).map(k => Number(k.slice(7))), ...Object.keys(cursos()).map(Number), ...groups.map(g => g.c.id)]), cs = [], as = []
  for (const id of ids) { const nome = nomeDe(id); if (bate(nome)) cs.push([url(id), nome, 'Curso']); for (const a of aulas(id)) if (as.length < 30 && bate(a.t)) as.push([url(id, a.id), a.t, onde(a, nome).join(', ')]) }
  const r = [...cs.slice(0, 5), ...as]
  D.replaceChildren(...(r.length ? r.map(([href, t, s]) => el('a', { href }, el('b', { textContent: t }), el('span', { className: 'hint', textContent: s }))) : [el('p', { className: 'hint', textContent: 'Nada encontrado. A busca olha os cursos que você já abriu.' })]))
}

/* player */
const VELS = [.5, .6, .75, .9, 1, 1.25, 1.5, 2]
let repete = null // { a, b, on } da aula aberta
function trecho(novo) {
  if (novo && video) edit(c => { const x = c[video.l.chat]?.v[video.l.id]; if (x) Object.assign(x, { a: novo.a, b: novo.b, loop: novo.on }) })
  const x = cursos()[aberto]?.v[atual], d = $('v').duration || x?.d || 0
  repete = novo || (x?.b ? { a: x.a, b: x.b, on: !!x.loop } : null)
  liga($('loop'), !!repete?.on); $('player').classList.toggle('repete', !!repete?.on); $('guarda').hidden = !repete; $('abtxt').textContent = repete ? `${clock(repete.a)} a ${clock(repete.b)}` : 'Marque onde começa e onde termina'
  $('busca').style.setProperty('--a', repete && d ? repete.a / d : 0); $('busca').style.setProperty('--ab', repete && d ? (repete.b - repete.a) / d : 0)
}
function player() {
  const v = $('v'), T = $('player'), pos = $('pos'), dur = () => Number.isFinite(v.duration) ? v.duration : 0
  let arrasta = false, timer
  const pula = s => { if (dur()) v.currentTime = Math.min(dur(), Math.max(0, v.currentTime + s)); acorda() }
  const toca = () => { if (v.getAttribute('src')) v.paused ? v.play().catch(() => {}) : v.pause(); acorda() }
  const cheia = () => { document.fullscreenElement ? document.exitFullscreen() : T.requestFullscreen ? T.requestFullscreen().catch(() => {}) : v.webkitEnterFullscreen?.() }
  /* em tela cheia os controles somem quando o mouse para */
  const acorda = () => { T.classList.remove('quieto'); clearTimeout(timer); timer = setTimeout(() => { if (document.fullscreenElement && !v.paused && !arrasta && !T.querySelector('#ctl :focus-visible')) T.classList.add('quieto') }, 2600) }
  const pinta = () => {
    const d = dur(), t = arrasta ? Number(pos.value) : v.currentTime
    if (!arrasta) { pos.max = d || 1; pos.value = t }
    let b = 0; for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + .5) b = Math.max(b, v.buffered.end(i))
    $('busca').style.setProperty('--p', d ? t / d : 0); $('busca').style.setProperty('--b', d ? b / d : 0)
    if (document.activeElement !== $('at')) $('at').value = clock(t)
    $('dur').textContent = clock(d); pos.setAttribute('aria-valuetext', `${clock(t)} de ${clock(d)}`); pintaMinuto()
  }
  const estado = () => {
    T.classList.toggle('tocando', !v.paused); $('toca').setAttribute('aria-label', v.paused ? 'Tocar' : 'Pausar')
    if (v.getAttribute('src') && !v.error) T.classList.toggle('carregando', v.readyState < 2 || v.seeking || (!v.paused && !v.ended && v.readyState < 3))
    pinta()
  }
  for (const e of ['play', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'canplay', 'loadeddata', 'emptied', 'ended']) v.addEventListener(e, estado)
  for (const e of ['timeupdate', 'progress', 'durationchange']) v.addEventListener(e, pinta)
  v.addEventListener('durationchange', () => trecho())
  v.addEventListener('play', acorda); v.addEventListener('pause', acorda)
  pos.oninput = () => { arrasta = true; pinta(); acorda() }
  pos.onchange = () => { arrasta = false; if (dur()) v.currentTime = Number(pos.value); acorda() }
  $('busca').onpointermove = e => { const r = $('busca').getBoundingClientRect(), x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)); $('dica').textContent = clock(x * dur()); $('dica').style.left = x * 100 + '%' }
  T.onpointermove = acorda; $('ctl').addEventListener('focusin', acorda)
  /* no toque em tela cheia, o primeiro toque só mostra os controles */
  let dormia = false
  v.onpointerdown = e => { dormia = e.pointerType !== 'mouse' && T.classList.contains('quieto'); acorda() }
  v.onclick = () => { if (!dormia) toca() }
  v.ondblclick = $('cheia').onclick = cheia
  $('toca').onclick = toca; $('menos').onclick = () => pula(-5); $('mais').onclick = () => pula(5)
  document.addEventListener('fullscreenchange', () => { acorda(); $('cheia').setAttribute('aria-label', document.fullscreenElement ? 'Sair da tela cheia' : 'Tela cheia') })

  /* repetição: só volta ao começo quando a reprodução cruza o fim do trecho; pular para depois dele não puxa de volta */
  let antes = 0
  const volta = () => {
    const t = v.currentTime, fim = repete && Math.min(repete.b, dur() - .15)
    if (repete?.on && !v.seeking && !v.paused && antes < fim && t >= fim) { v.currentTime = repete.a; antes = repete.a } else antes = t
  }
  const quadro = () => { volta(); if (!v.paused) requestAnimationFrame(quadro) }
  v.addEventListener('play', () => requestAnimationFrame(quadro)); v.addEventListener('timeupdate', volta)
  $('seta').onclick = () => { if (!dur()) return; const a = Math.min(v.currentTime, dur() - 1); trecho({ a, b: repete?.b > a ? repete.b : Math.min(dur(), a + 15), on: true }) }
  $('setb').onclick = () => { if (!dur()) return; const b = Math.max(1, v.currentTime); trecho({ b, a: repete && repete.a < b ? repete.a : Math.max(0, b - 15), on: true }) }
  $('loop').onclick = () => { if (repete) trecho({ ...repete, on: !repete.on }); else $('seta').click() }

  /* volume e velocidade ficam para o próximo vídeo */
  const pref = le('player', {}), guarda = () => grava('player', { vol: v.volume, mudo: v.muted, vel: v.defaultPlaybackRate })
  v.volume = pref.vol ?? 1; v.muted = !!pref.mudo
  const vel = x => { v.defaultPlaybackRate = v.playbackRate = x; [...$('vel').children].forEach((b, i) => liga(b, VELS[i] === x)) }
  $('vel').replaceChildren(...VELS.map(x => el('button', { type: 'button', className: 'chip num', textContent: Math.round(x * 100) + '%', onclick: () => { vel(x); guarda() } }))); vel(pref.vel || 1)
  const som = () => { const m = v.muted || !v.volume; T.classList.toggle('semsom', m); $('vol').value = m ? 0 : v.volume; $('mudo').setAttribute('aria-label', m ? 'Ligar o som' : 'Tirar o som') }
  som(); v.onvolumechange = () => { som(); guarda() }
  $('vol').oninput = () => { v.volume = Number($('vol').value); v.muted = false }
  const mudo = () => { if (v.muted || !v.volume) { v.muted = false; v.volume ||= .5 } else v.muted = true }
  $('mudo').onclick = mudo

  const teclas = { ' ': toca, k: toca, arrowleft: () => pula(-5), arrowright: () => pula(5), j: () => pula(-10), l: () => pula(10), m: mudo, f: cheia }
  addEventListener('keydown', e => {
    if ($('aula').hidden || e.ctrlKey || e.metaKey || e.altKey) return
    const c = e.target, k = e.key.toLowerCase(), f = teclas[k]
    if (!f || (c !== pos && c.matches('input, select, textarea')) || (k === ' ' && c.matches('button, a'))) return
    e.preventDefault(); f()
  })
}

/* pastas, grupos e vídeos */
const INICIAL = 'aprender'
let dirs = [], groups = [], turn = 0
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
/* primeira linha da mensagem, sem as tags de aula (#F001) quando sobra algum texto */
function title(m) {
  const l = (m.text || '').split('\n').find(x => x.trim())?.trim() || '', limpo = l.replace(/#[\p{L}_]*\d[\p{L}\d_]*/gu, '').replace(/^[\s\-–—:|.]+|[\s\-–—:|]+$/g, '')
  return (limpo || l || m.media.fileName?.replace(/\.\w{2,4}$/, '') || 'Vídeo ' + m.id).slice(0, 160)
}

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
  const t = ++turn, d = dirs[$('dir').value], vistos = new Set(), wait = espera('Carregando cursos…')
  groups = []; $('exp').disabled = true; $('info').textContent = ''; grade(wait)
  try {
    for await (const x of tg.iterDialogs(d ? { folder: d.f } : { archived: 'keep' })) {
      if (t !== turn) return
      wait.remove()
      const c = x.peer
      if (c.type !== 'chat' || vistos.has(c.id)) continue
      vistos.add(c.id); const g = G.get(c.id) || course(c); G.set(c.id, g); groups.push(g)
      if (!cursos()[c.id]) $('grade').append(cartao(c.id, g.name))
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
/* lê o grupo no Telegram e guarda a lista de aulas por módulo, uma vez por visita */
function indexa(g) {
  return g.idx ||= (async () => {
    const chat = g.c.id; await fetchVideos(g); let mods, falha = false
    if (!g.topics.size) try { mods = await sumario(g) } catch (e) { console.warn('sumário:', e); falha = true }
    /* sem conseguir ler o sumário, a lista guardada antes é melhor que uma sem módulos */
    if (falha) { g.idx = null; if (indice(chat)) return }
    if (!mods) {
      const by = new Map()
      for (const m of g.videos) { const t = topic(g, m); by.has(t) || by.set(t, []); by.get(t).push(m) }
      mods = [...by].map(([t, ms]) => [g.topics.size ? g.topics.get(t) || 'Geral' : '', ms])
    }
    const ultimo = g.videos.at(-1), novo = { nome: g.name, link: ultimo ? tlink(g.c, ultimo.id) : '', mods: mods.map(([n, ms]) => [n, ms.map(m => [m.id, title(m), Math.round(m.media.duration || 0)])]) }
    indices.set(chat, novo); listas.delete(chat); grava('indice:' + chat, novo)
  })().catch(e => { g.idx = null; throw e })
}
/* com a lista guardada a tela abre na hora, e o Telegram só confirma se há aula nova */
async function lessons(chat, live) {
  try {
    const g = await group(chat), conta = n => { const p = document.querySelector(atual ? '#aulasdaqui .espera p' : '#list .espera p'); if (p && aberto === chat) p.textContent = n === 1 ? '1 vídeo encontrado' : n + ' vídeos encontrados' }
    if (live()) mudou(chat)
    g.tick = conta; await indexa(g); if (live()) mudou(chat)
  } catch (e) {
    if (!live()) return
    if (!indice(chat)) $(atual ? 'aulasdaqui' : 'list').replaceChildren()
    say(why(e), true)
  }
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

/* arquivo no mesmo formato da exportação do Telegram, para importar no Fichário de aulas */
const local = d => new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 19)
async function exportar() {
  const G = [...groups], out = [], fail = []; $('exp').disabled = true
  for (const [i, g] of G.entries()) {
    say(`Lendo ${i + 1} de ${G.length}: ${g.name}`)
    try { await fetchVideos(g) } catch { fail.push(g.name); continue }
    const basic = g.c.chatType === 'group'
    out.push({ name: g.name, type: basic ? 'private_group' : 'private_supergroup', id: basic ? -g.c.id : -g.c.id - 1000000000000, messages: [
      ...[...g.topics].map(([id, t]) => ({ id, type: 'service', action: 'topic_created', title: t })),
      ...g.videos.map(m => ({ id: m.id, type: 'message', date: local(m.date), from: m.sender?.displayName || '', media_type: 'video_file', mime_type: m.media.mimeType, duration_seconds: Math.round(m.media.duration || 0), file_name: m.media.fileName || '', text: m.text || '', ...(g.topics.size && { reply_to_message_id: topic(g, m) }) })),
    ] })
  }
  const a = el('a', { href: URL.createObjectURL(new Blob([JSON.stringify({ chats: { list: out } })], { type: 'application/json' })), download: 'fichario.json' }); a.click()
  const n = out.reduce((x, c) => x + c.messages.filter(m => m.type === 'message').length, 0)
  say(`${out.length} grupos, ${n} vídeos no arquivo`); $('exp').disabled = false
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
$('exp').onclick = () => { $('menu').hidePopover(); exportar() }
$('kf').onsubmit = e => {
  e.preventDefault()
  localStorage.setItem('chave', JSON.stringify({ id: Number($('aid').value), hash: $('ahash').value.trim() })); connect()
}
$('link').oninput = $('link').onfocus = procura
$('lf').onsubmit = e => { e.preventDefault(); if (parse($('link').value)) { $('achados').hidden = true; openLink() } else { procura(); $('achados').querySelector('a')?.click() } }
$('lf').onkeydown = e => { if (e.key === 'Escape') $('achados').hidden = true }
$('lf').addEventListener('focusout', e => { if (!$('lf').contains(e.relatedTarget)) $('achados').hidden = true })
$('achados').onpointerdown = e => e.preventDefault()
$('achados').onclick = e => { if (e.target.closest('a')) { $('link').value = ''; $('link').blur(); $('achados').hidden = true } }
$('nprontas').replaceChildren(...Object.entries(PRONTAS).map(([t, de]) => el('button', { type: 'button', className: 'chip', textContent: t, onclick: () => regraPronta(de) })), el('button', { type: 'button', className: 'chip', onclick: () => { nomes.regras.push(['', '']); desenhaRegras(); $('nregras').lastChild.firstChild.focus() } }, ic('mais'), 'Outra regra'))
$('nform').onsubmit = e => { e.preventDefault(); salvaNomes() }
$('ncancelar').onclick = () => $('nomes').close()
/* Esc com mudanças não salvas só avisa, para não perder nomes digitados */
$('nomes').oncancel = e => { if (JSON.stringify(limpos()) !== nomes.antes && !$('naviso').textContent) { e.preventDefault(); $('naviso').textContent = 'Há mudanças não salvas. Salve ou cancele.' } }
$('esconder').onclick = () => { grava('esconder', !le('esconder', false)); desenhaCurso() }
$('guarda').onclick = anotaTrecho
$('feita').onclick = () => { if (atual) marca(aberto, atual, $('feita').getAttribute('aria-pressed') !== 'true') }
$('tn').onclick = () => aba('n'); $('ta').onclick = () => aba('a')
$('prender').onclick = () => liga($('prender'), !$('prender').classList.contains('on'))
/* o minuto marcado é o de quando a pessoa começou a escrever */
$('nova').oninput = () => { if (!$('nova').value) momento = null; else momento ??= Math.floor($('v').currentTime || 0); pintaMinuto() }
$('nova').onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); anota1() } }
$('nf').onsubmit = e => { e.preventDefault(); anota1() }
$('nnova').onclick = () => novaNota(); $('nbusca').oninput = listaNotas; $('ntexto').oninput = escreveNota
$('napagar').onclick = () => apaga({ id: notaAberta }, () => { if (!$('notas').hidden) telaNotas() })
$('jf').onsubmit = e => {
  e.preventDefault()
  const p = $('at').value.trim().split(':').map(Number)
  if (p.some(isNaN)) return say('Escreva o tempo como 12:30.', true)
  $('v').currentTime = p.reduce((a, b) => a * 60 + b, 0); $('at').blur(); $('v').play().catch(() => {})
}
$('at').onfocus = () => $('at').select()
$('v').onloadedmetadata = resume
$('v').ontimeupdate = () => { if (!$('v').paused && Date.now() - (video?.saved || 0) > 5000) save() }
$('v').onpause = $('v').onseeked = $('v').onended = save
addEventListener('pagehide', save)
addEventListener('hashchange', route)
$('v').onerror = () => { if ($('v').getAttribute('src')) falhou('O navegador não conseguiu tocar este vídeo. Pode ser um formato que ele não suporta.') }
for (const b of document.querySelectorAll('.trocar')) b.onclick = () => { localStorage.removeItem('chave'); indexedDB.deleteDatabase('fichario'); location.reload() }
$('out').onclick = async () => { $('menu').hidePopover(); say('Saindo…'); try { await tg.logOut() } catch (e) { return say(why(e), true) } location.reload() }

/* apaga deste navegador só o que é do Fichário: outros sites do mesmo endereço dividem o mesmo localStorage */
const MEU = /^(chave|cursos|anotacoes|esconder|player|(indice|nomes):.+)$/
const prazo = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('demorou demais')), ms))])
async function apagaTudo() {
  /* mesmo na tela de login pode haver sessão: QR code recém-lido ou login feito em outra aba */
  let saiu = !tg
  if (tg) try { if (logado || await prazo(tg.getMe(), 10000)) await prazo(tg.logOut(), 10000); saiu = true } catch (e) { saiu = FORA.test(String(e?.text || e?.message)) }
  /* sem vídeo aberto, nada volta a ser gravado ao fechar a página */
  video?.corte.abort(); video = null; logado = false
  localStorage.removeItem('chave') // avisa as outras abas, que soltam o banco e recarregam
  try { await prazo(tg?.destroy(), 3000) } catch {}
  const banco = await prazo(new Promise((ok, no) => { const q = indexedDB.deleteDatabase('fichario'); q.onsuccess = ok; q.onerror = no }), 5000).then(() => true, () => false)
  const meu = new URL('sw.js', location.href).href
  for (const x of await navigator.serviceWorker?.getRegistrations() ?? []) if ([x.active, x.waiting, x.installing].some(w => w?.scriptURL === meu)) await x.unregister()
  for (const k of Object.keys(localStorage)) if (MEU.test(k)) localStorage.removeItem(k)
  return { saiu, banco }
}
for (const b of document.querySelectorAll('.apagar')) b.onclick = () => { if ($('menu').matches(':popover-open')) $('menu').hidePopover(); $('limpar').showModal() }
$('lnao').onclick = () => $('limpar').close()
$('limpar').oncancel = e => { if ($('lsim').disabled) e.preventDefault() }
$('lform').onsubmit = async e => {
  e.preventDefault(); $('lsim').disabled = $('lnao').disabled = true; $('laviso').textContent = 'Apagando…'
  const { saiu, banco } = await apagaTudo().catch(() => ({ saiu: false, banco: false }))
  if (saiu && banco) return location.replace(location.pathname)
  $('laviso').textContent = [!banco && 'Não consegui apagar a sessão deste navegador. Feche as outras abas do Fichário para terminar de apagar.', !saiu && 'Não consegui encerrar a sessão no Telegram. No celular, abra Configurações, Dispositivos e encerre a do Fichário.'].filter(Boolean).join(' ')
  if (!$('limpar').open) $('limpar').showModal() // o navegador deixa fechar com Esc repetido
  $('lnao').hidden = true; $('lsim').textContent = 'Recarregar'; $('lsim').disabled = false
  $('lform').onsubmit = x => { x.preventDefault(); location.replace(location.pathname) }
}
/* a chave foi apagada em outra aba: larga tudo sem gravar */
addEventListener('storage', async e => {
  if (e.key !== 'chave' || e.newValue) return
  video?.corte.abort(); video = null; logado = false
  try { await prazo(tg?.destroy(), 3000) } catch {}
  location.reload()
})

connect().catch(e => { show('falha'); say(why(e), true) })
