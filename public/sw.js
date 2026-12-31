self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))
self.addEventListener('message', e => { if (e.data === 'assumir') e.waitUntil(self.clients.claim()) })
self.addEventListener('fetch', e => {
  const m = new URL(e.request.url).pathname.match(/\/stream\/(\d+)$/)
  if (m) e.respondWith(stream(e, m[1]))
})
async function stream(e, key) {
  const page = await self.clients.get(e.clientId)
  if (!page) return new Response(null, { status: 404 })
  const r = (e.request.headers.get('range') || 'bytes=0-').match(/bytes=(\d*)-(\d*)/) || [0, '0', '']
  const a = await new Promise(ok => {
    const c = new MessageChannel()
    c.port1.onmessage = x => ok(x.data)
    page.postMessage({ key, start: r[1] ? +r[1] : null, end: r[2] ? +r[2] : null }, [c.port2])
    setTimeout(() => ok({ status: 504 }), 60000)
  })
  if (a.status === 416) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${a.size}` } })
  if (a.status !== 206) return new Response(null, { status: a.status })
  return new Response(a.body, { status: 206, headers: {
    'Content-Type': a.mime, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store',
    'Content-Length': a.body.length, 'Content-Range': `bytes ${a.start}-${a.start + a.body.length - 1}/${a.size}` } })
}
