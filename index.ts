import crypto from 'crypto'
import fs from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import readline from 'readline'
import {
  authenticate,
  createHttp1Request,
  createWebSocketConnection,
} from 'league-connect'
import type { Credentials } from 'league-connect'
import { championsForBuild, getBuildGuide } from './build-guide'

type Phase = string
type Status = 'available' | 'banned' | 'taken' | 'locked'

interface Champ {
  id: number
  name: string
}

interface Player {
  cellId: number
  championId: number // kilitlenmiş şampiyon
  intent: number // üzerine gelinen (henüz kilitlenmemiş), sadece kendi takımda görünür
  position: string
  isMe: boolean
}

const state = {
  phase: 'None' as Phase,
  readyCheck: null as null | { timer: number; playerResponse: string },
}

let credentials: Credentials
let champions: Champ[] = []
let owned: Set<number> | null = null // null = bilinmiyor (kilit gösterme)
let lastSession: any = null
let lastSignature = ''
let printTimer: NodeJS.Timeout | null = null
let lcuConnected = false
const BUILD = 'masaustu-2'
let readyRound = 0
let readyResponsePending = false
let draftRound = 0
let draftActionPending = false
let runeWritePending = false
let phoneServerReady = false
let phoneServerError: string | null = null
let timerKey = ''
let timerDeadline = 0
let profile: any = null
let notice: { text: string; kind: string; at: number } | null = null

// Beklenmedik hatalar ajanı çökertmesin
process.on('unhandledRejection', (err) =>
  console.log('[Uyarı] Beklenmedik hata yakalandı:', (err as Error)?.message ?? err)
)
process.on('uncaughtException', (err) =>
  console.log('[Uyarı] Beklenmedik hata yakalandı:', err?.message ?? err)
)

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

async function lcu(method: 'GET' | 'POST', url: string): Promise<any> {
  try {
    const res = await createHttp1Request({ method, url }, credentials)
    if (!res.ok) return null
    try {
      return await res.json()
    } catch {
      return null
    }
  } catch (e) {
    console.log(`[Uyarı] İstek başarısız (${url}):`, (e as Error).message)
    return null
  }
}

// Yazma işlemleri (PATCH/POST): durum kodunu da döndürür
async function lcuSend(method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, body?: any) {
  try {
    const res: any = await createHttp1Request({ method, url, body } as any, credentials)
    const status: number = res.status ?? 0
    const ok: boolean = res.ok ?? (status >= 200 && status < 300)
    let text = ''
    try {
      text = typeof res.text === 'function' ? await res.text() : JSON.stringify(await res.json())
    } catch {
      /* gövde yoksa sorun değil */
    }
    return { ok, status, text }
  } catch (e) {
    return { ok: false, status: 0, text: (e as Error).message }
  }
}

// ---------- Ayarlar (config.json) ----------

interface Config {
  autoAccept: boolean // maç bulununca otomatik kabul (varsayılan: kapalı)
  autoAcceptDelaySec: number // kabul etmeden önce bekleme (en fazla 6 sn, kabul süresi kısa)
  pairCode: string // eşleştirme kodu: sadece bellekte tutulur, her açılışta yenilenir (dosyaya yazılmaz)
  favorites: number[]
}

const CONFIG_FILE = 'config.json'
let config: Config = { autoAccept: false, autoAcceptDelaySec: 3, pairCode: '', favorites: [] }

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'))
      config = { ...config, ...saved }
      config.favorites = Array.isArray(config.favorites)
        ? [...new Set(config.favorites.filter((id) => Number.isSafeInteger(id) && id > 0).map(catalogId))].slice(0, 200)
        : []
    } else {
      saveConfig()
    }
  } catch {
    console.log('[Uyarı] config.json okunamadı, varsayılan ayarlar kullanılıyor')
  }
  // Her açılışta yeni kod: eski QR artık çalışmaz. (config.json'daki eski kod da silinir)
  config.pairCode = crypto.randomBytes(8).toString('hex')
  saveConfig()
}

function saveConfig() {
  try {
    const { pairCode: _kod, ...kaydedilecek } = config
    void _kod
    fs.writeFileSync(CONFIG_FILE + '.tmp', JSON.stringify(kaydedilecek, null, 2))
    fs.renameSync(CONFIG_FILE + '.tmp', CONFIG_FILE)
    return true
  } catch {
    console.log('[Uyarı] config.json yazılamadı')
    return false
  }
}

function catalogId(id: number) {
  return id > 60000 && id < 70000 ? id - 60000 : id
}

function setFavorite(id: unknown, value: unknown) {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 || typeof value !== 'boolean') {
    return { ok: false, msg: 'Geçerli bir şampiyon seç.' }
  }
  const championId = catalogId(id)
  const previous = config.favorites
  if (previous.includes(championId) === value) return { ok: true, favorites: previous }
  if (value && previous.length >= 200) return { ok: false, msg: 'Favori listesi dolu.' }
  config.favorites = value ? [...previous, championId] : previous.filter((favorite) => favorite !== championId)
  if (!saveConfig()) {
    config.favorites = previous
    return { ok: false, msg: 'Favori kaydedilemedi.' }
  }
  scheduleBroadcast()
  return { ok: true, favorites: config.favorites }
}

function setAutoAccept(value: boolean) {
  config.autoAccept = value
  saveConfig()
  console.log(`[Ayar] Otomatik kabul: ${config.autoAccept ? 'AÇIK' : 'KAPALI'}`)
  scheduleBroadcast()
}

function toggleAutoAccept() {
  setAutoAccept(!config.autoAccept)
}

// Maç bulununca kısa bir bekleme sonrası kabul eder; bu sürede D ile reddedebilirsin
function scheduleAutoAccept() {
  const round = readyRound
  const base = Math.min(Math.max(config.autoAcceptDelaySec, 1), 6)
  const delay = base * 1000 + Math.floor(Math.random() * 1000)
  console.log(`[Otomatik kabul] ${Math.round(delay / 1000)} sn sonra kabul edilecek (D ile reddedebilirsin)`)
  setTimeout(() => {
    if (state.phase !== 'ReadyCheck' || round !== readyRound || !config.autoAccept) return
    if (state.readyCheck && state.readyCheck.playerResponse !== 'None') return // zaten cevap verdin
    acceptMatch().catch(console.error)
  }, delay)
}

// ---------- Profil ----------

function formatRank(solo: any): string {
  if (!solo || !solo.tier || solo.tier === 'NA') return 'Derecesiz'
  return `${solo.tier} ${solo.division} | ${solo.leaguePoints} LP | ${solo.wins}G ${solo.losses}M`
}

// ---------- Şampiyon verisi ----------

async function loadChampionData() {
  // Asıl kaynak: istemcinin kendi şampiyon envanteri (oyundaki gerçek liste). Olmazsa genel listeye dön.
  let list: any = null
  const me = await lcu('GET', '/lol-summoner/v1/current-summoner')
  if (me?.summonerId) {
    list = await lcu('GET', `/lol-champions/v1/inventories/${me.summonerId}/champions-minimal`)
  }
  if (!Array.isArray(list) || list.length < 100) {
    console.log('[Veri] Envanter listesi alınamadı, genel şampiyon listesi kullanılıyor')
    list = await lcu('GET', '/lol-game-data/assets/v1/champion-summary.json')
  }
  if (Array.isArray(list)) {
    champions = list.filter((c: any) => c.id > 0 && c.name).map((c: any) => ({ id: c.id, name: c.name }))
  }

  const mine = await lcu('GET', '/lol-champions/v1/owned-champions-minimal')
  if (Array.isArray(mine) && mine.length > 0) {
    owned = new Set(
      mine
        .filter((c: any) => c.ownership?.owned || c.freeToPlay)
        .map((c: any) => c.id as number)
    )
  } else {
    owned = null
    console.log('[Uyarı] Sahip olunan şampiyonlar okunamadı, kilit simgesi gösterilmeyecek')
  }
  // Aynı isimli kayıtları tek şampiyona indir (sahip olunanı, yoksa küçük kimliği tercih et)
  const better = (a: Champ, b: Champ) => {
    const ao = owned?.has(a.id) ? 1 : 0
    const bo = owned?.has(b.id) ? 1 : 0
    return ao !== bo ? ao > bo : a.id < b.id
  }
  const byName = new Map<string, Champ>()
  const dupes: string[] = []
  for (const c of champions) {
    const key = norm(c.name)
    const prev = byName.get(key)
    if (!prev) {
      byName.set(key, c)
      continue
    }
    dupes.push(`${c.name} (kimlik ${prev.id} ve ${c.id})`)
    if (better(c, prev)) byName.set(key, c)
  }
  champions = [...byName.values()]
  if (dupes.length > 0) {
    console.log(`[Veri] Aynı isimli ${dupes.length} kayıt birleştirildi: ${dupes.slice(0, 5).join(', ')}`)
  }

  console.log(`[Veri] ${champions.length} şampiyon yüklendi, sahip olunan: ${owned ? owned.size : '?'}`)
}

// ---------- Şampiyon seçimi görünümü ----------

function buildView(session: any, all: Champ[], ownedSet: Set<number> | null) {
  const me = session.localPlayerCellId

  const mapTeam = (arr: any[], mine: boolean): Player[] =>
    (arr ?? []).map((p: any) => ({
      cellId: p.cellId,
      championId: p.championId || 0,
      intent: p.championPickIntent || 0,
      position: p.assignedPosition || '',
      isMe: mine && p.cellId === me,
    }))

  const myTeam = mapTeam(session.myTeam, true)
  const theirTeam = mapTeam(session.theirTeam, false)

  // Banlar: hem bans nesnesinden hem tamamlanan ban aksiyonlarından
  const myBans = new Set<number>()
  const theirBans = new Set<number>()
  for (const id of session.bans?.myTeamBans ?? []) if (id > 0) myBans.add(id)
  for (const id of session.bans?.theirTeamBans ?? []) if (id > 0) theirBans.add(id)
  for (const group of session.actions ?? []) {
    for (const a of group) {
      if (a.type === 'ban' && a.completed && a.championId > 0) {
        if (a.isAllyAction) myBans.add(a.championId)
        else theirBans.add(a.championId)
      }
    }
  }
  const banned = new Set<number>([...myBans, ...theirBans])

  const taken = new Set<number>()
  for (const p of [...myTeam, ...theirTeam]) if (p.championId > 0) taken.add(p.championId)

  // Sıra bende mi?
  const flat: any[] = (session.actions ?? []).flat()
  const current = flat.find((a: any) => a.actorCellId === me && a.isInProgress) ?? null
  const banPhase = current?.type === 'ban'

  // Izgara: banlı > alınmış > kilitli (ban aşamasında kilit yok, sahip olmadığın şampiyonu da banlayabilirsin)
  const grid = all.map((c) => {
    let status: Status = 'available'
    if (banned.has(c.id)) status = 'banned'
    else if (taken.has(c.id)) status = 'taken'
    else if (!banPhase && ownedSet && !ownedSet.has(c.id)) status = 'locked'
    return { ...c, status }
  })

  return {
    phase: session.timer?.phase ?? '?',
    secondsLeft: Math.max(0, Math.round((session.timer?.adjustedTimeLeftInPhase ?? 0) / 1000)),
    myTurn: current ? (current.type === 'ban' ? 'BAN' : 'PICK') : null,
    actionId: (current?.id ?? null) as number | null,
    myTeam,
    theirTeam,
    myBans: [...myBans],
    theirBans: [...theirBans],
    grid,
  }
}

function printView(view: ReturnType<typeof buildView>) {
  const names = new Map(champions.map((c) => [c.id, c.name]))
  const nm = (id: number) => (id > 0 ? names.get(id) ?? `#${id}` : '-')

  const line = (p: Player) => {
    const pos = (p.position || '?').padEnd(8)
    const locked =
      p.championId > 0
        ? `${nm(p.championId)} (kilitli)`
        : p.intent > 0
          ? `${nm(p.intent)} (üzerinde)`
          : 'seçmedi'
    return `  ${p.isMe ? '>' : ' '} ${pos} ${locked}`
  }

  const count = (s: Status) => view.grid.filter((c) => c.status === s).length

  console.log('\n===== ŞAMPİYON SEÇİMİ =====')
  console.log(`Aşama: ${view.phase} | Kalan süre: ${view.secondsLeft} sn | Sıra sende: ${view.myTurn ?? 'hayır'}`)
  console.log('Takımın:')
  view.myTeam.forEach((p) => console.log(line(p)))
  console.log('Rakip takım:')
  if (view.theirTeam.length === 0) console.log('  (görünmüyor)')
  view.theirTeam.forEach((p) => console.log(line(p)))
  console.log(`Banların:   ${view.myBans.map(nm).join(', ') || '-'}`)
  console.log(`Rakip banı: ${view.theirBans.map(nm).join(', ') || '-'}`)
  console.log(
    `Izgara: ${count('available')} seçilebilir | ${count('banned')} banlı (gri) | ${count('taken')} alınmış (gri) | ${count('locked')} kilitli (sahip değilsin)`
  )
  console.log('============================\n')
}

// İstemci, şampiyon seçimi bitince boş bir oturum nesnesi gönderebiliyor (faz boş, takım yok).
// Bunu gerçek oturum sayma.
function isLiveSession(s: any): boolean {
  return !!(s && s.timer?.phase && Array.isArray(s.myTeam) && s.myTeam.length > 0)
}

// Takas isteklerinin gerçek alan adlarını görmek için: "swap" ya da "trade" geçen dolu alanları kaydeder
let lastSwapSig = ''
function logSwaps(session: any) {
  const found: Record<string, any> = {}
  for (const [k, v] of Object.entries(session)) {
    if (/swap|trade/i.test(k) && Array.isArray(v) && v.length > 0) found[k] = v
  }
  const sig = JSON.stringify(found)
  if (Object.keys(found).length === 0 || sig === lastSwapSig) return
  lastSwapSig = sig
  try {
    if (!process.env.LD_APP_DIR) fs.appendFileSync('swap-log.txt', `${new Date().toISOString()} ${sig}\n`)
  } catch {
    /* yazılamazsa sorun değil */
  }
}

function onSession(data: any) {
  if (state.phase !== 'ChampSelect') return
  if (!isLiveSession(data)) {
    lastSession = null
    lastSignature = ''
    scheduleBroadcast()
    return
  }
  lastSession = data
  updateTimer(data)
  logSwaps(data)
  scheduleBroadcast()
  if (champions.length === 0) return

  // Ekran titremesin: kısa bekleme + sadece değişince yazdır
  if (printTimer) clearTimeout(printTimer)
  printTimer = setTimeout(() => {
    if (!lastSession) return
    const view = buildView(lastSession, champions, owned)
    const sig = JSON.stringify({
      phase: view.phase,
      myTurn: view.myTurn,
      myTeam: view.myTeam,
      theirTeam: view.theirTeam,
      myBans: view.myBans,
      theirBans: view.theirBans,
      grid: view.grid.map((c) => c.status),
    })
    if (sig === lastSignature) return
    lastSignature = sig
    printView(view)

    // Ham veriyi aşama başına dosyaya kaydet (ör. session-BAN_PICK.json), takas alanlarını görmek için
    try {
      if (!process.env.LD_APP_DIR) fs.writeFileSync(`session-${view.phase}.json`, JSON.stringify(lastSession, null, 2))
    } catch {
      /* yazılamazsa sorun değil */
    }
  }, 300)
}

// S tuşu: mevcut durumu yazdır + istemcinin kendi listesiyle doğrula
async function debugSnapshot() {
  if (!lastSession || state.phase !== 'ChampSelect') return console.log('Şu an şampiyon seçiminde değilsin')
  const view = buildView(lastSession, champions, owned)
  printView(view)

  const pickable = await lcu('GET', '/lol-champ-select/v1/pickable-champion-ids')
  const bannable = await lcu('GET', '/lol-champ-select/v1/bannable-champion-ids')
  console.log(
    `[Doğrulama] İstemcinin listesi -> seçilebilir: ${Array.isArray(pickable) ? pickable.length : '?'}, banlanabilir: ${Array.isArray(bannable) ? bannable.length : '?'}`
  )

  // Bizim hesapladığımız "seçilebilir" listesi ile istemcinin listesini karşılaştır
  const ref = view.myTurn === 'BAN' ? bannable : pickable
  const ours = view.grid.filter((c) => c.status === 'available').map((c) => c.id)
  if (Array.isArray(ref) && ref.length > 0) {
    const nm = (id: number) => champions.find((c) => c.id === id)?.name ?? `#${id}`
    const onlyClient = ref.filter((id: number) => !ours.includes(id))
    const onlyOurs = ours.filter((id) => !ref.includes(id))
    console.log(`[Karşılaştırma] Sadece istemcide seçilebilir: ${onlyClient.map(nm).join(', ') || '-'}`)
    console.log(`[Karşılaştırma] Sadece bizde seçilebilir: ${onlyOurs.map(nm).join(', ') || '-'}`)
  }
}

// ---------- Faz takibi ----------

function onPhaseChange(prev: Phase, next: Phase) {
  if (prev === next) return
  console.log(`[Faz] ${prev} -> ${next}`)

  switch (next) {
    case 'Matchmaking':
      if (prev === 'ReadyCheck') console.log('>>> MAÇ BOZULDU: biri kabul etmedi, tekrar sıradasın')
      else console.log('>>> Sıradasın...')
      break
    case 'ReadyCheck':
      console.log('>>> MAÇ BULUNDU! Kabul için A, reddetmek için D tuşuna bas')
      if (config.autoAccept) scheduleAutoAccept()
      break
    case 'ChampSelect':
      console.log('>>> Şampiyon seçimi başladı (S: durum, C: sıra sendeyken ban/seçim, R: rünler)')
      break
    case 'Lobby':
      if (prev === 'ReadyCheck') console.log('>>> MAÇ BOZULDU: lobiye dönüldü')
      else if (prev === 'ChampSelect') console.log('>>> MAÇ BOZULDU: biri şampiyon seçiminden çıktı')
      break
    case 'GameStart':
    case 'InProgress':
      if (prev !== 'GameStart' && prev !== 'InProgress') {
        console.log('>>> MAÇ BAŞLADI, iyi oyunlar! (bundan sonra hiçbir komut gönderilmeyecek)')
      }
      break
    case 'WaitingForStats':
    case 'PreEndOfGame':
    case 'EndOfGame':
      if (prev !== 'WaitingForStats' && prev !== 'PreEndOfGame' && prev !== 'EndOfGame') {
        console.log('>>> Maç bitti')
      }
      break
    case 'TerminatedInError':
      console.log('>>> Oyun beklenmedik şekilde kapandı (çökme veya zorla çıkış)')
      break
    case 'Reconnect':
      console.log('>>> Oyuna yeniden bağlanabilirsin')
      break
    case 'None':
      if (prev === 'ChampSelect' || prev === 'ReadyCheck') {
        console.log('>>> MAÇ BOZULDU')
      }
      break
  }
}

function setPhase(next: Phase) {
  const prev = state.phase
  if (next === prev) return
  state.phase = next
  if (next === 'ReadyCheck') {
    readyRound++
    readyResponsePending = false
  }
  if (next === 'ChampSelect') draftRound++
  onPhaseChange(prev, next)
  setNotice(noticeFor(prev, next))
  if (next !== 'ReadyCheck') state.readyCheck = null
  if (next === 'ChampSelect') loadChampionData().catch(console.error) // sahiplik güncel olsun
  if (next !== 'ChampSelect') {
    lastSession = null
    lastSignature = ''
    lastRuneRecs = null
    timerKey = ''
  }
  scheduleBroadcast()
}

async function respondToMatch(action: 'accept' | 'decline') {
  if (!lcuConnected || state.phase !== 'ReadyCheck') return { ok: false, msg: 'Şu an cevaplanacak maç yok' }
  const response = state.readyCheck?.playerResponse
  if (readyResponsePending || (response && response !== 'None')) {
    return { ok: false, msg: 'Bu maça zaten cevap verdin veya cevabın gönderiliyor' }
  }
  const round = readyRound
  readyResponsePending = true
  try {
    const result = await lcuSend('POST', `/lol-matchmaking/v1/ready-check/${action}`)
    if (!result.ok) {
      return { ok: false, msg: result.status ? `İstemci cevabı kabul etmedi (kod ${result.status})` : 'League Client ile bağlantı kurulamadı' }
    }
    if (state.phase === 'ReadyCheck' && round === readyRound) {
      state.readyCheck = { timer: state.readyCheck?.timer ?? 0, playerResponse: action === 'accept' ? 'Accepted' : 'Declined' }
      scheduleBroadcast()
    }
    return { ok: true, msg: action === 'accept' ? 'Maç kabul edildi' : 'Maç reddedildi' }
  } finally {
    if (round === readyRound) readyResponsePending = false
  }
}

async function acceptMatch() {
  console.log((await respondToMatch('accept')).msg)
}

async function declineMatch() {
  console.log((await respondToMatch('decline')).msg)
}

// ---------- Bağlantı oturumu ----------

async function runSession() {
  console.log('League Client bekleniyor... (istemciyi aç ve giriş yap)')
  credentials = await authenticate({ awaitConnection: true })
  console.log('Bağlandı!')
  lcuConnected = true
  scheduleBroadcast()

  await sleep(1500)
  await loadChampionData()

  const ws = await createWebSocketConnection({
    authenticationOptions: { awaitConnection: true },
  })
  let active = true
  let profileTimer: NodeJS.Timeout | undefined
  let profilePending = false
  let profileQueued = false
  let profileRevision = 0

  function requestProfile(delay = 0) {
    if (!active) return
    clearTimeout(profileTimer)
    profileTimer = setTimeout(async () => {
      profileTimer = undefined
      if (!active) return
      if (profilePending) {
        profileQueued = true
        return
      }
      const revision = profileRevision
      profilePending = true
      try {
        await loadProfile(() => active && revision === profileRevision)
      } catch (error) {
        console.log('[Profil] Profil okunamadı:', (error as Error).message)
      } finally {
        profilePending = false
        if (profileQueued) {
          profileQueued = false
          requestProfile()
        } else if (!profile && !profileTimer) {
          requestProfile(4000)
        }
      }
    }, delay)
  }

  const closed = new Promise<void>((resolve) => {
    function endSession() {
      active = false
      clearTimeout(profileTimer)
      resolve()
    }
    ws.once('close', endSession)
    ws.once('error', endSession)
  })

  ws.subscribe('/lol-summoner/v1/current-summoner', (data, event) => {
    const name = profileName(data)
    const deleted = event && 'eventType' in event && event.eventType === 'Delete'
    if (!name && !deleted) return
    if (name !== profile?.name) {
      profileRevision++
      profile = null
      scheduleBroadcast()
    }
    requestProfile(name ? 0 : 4000)
  })
  requestProfile()

  function updatePhase(next: string) {
    const previous = state.phase
    setPhase(next)
    if (next === 'EndOfGame' && previous !== next) requestProfile(5000)
  }

  let phaseReceived = false
  ws.subscribe('/lol-gameflow/v1/gameflow-phase', (data: string | null) => {
    if (typeof data !== 'string') return
    phaseReceived = true
    updatePhase(data)
  })

  ws.subscribe('/lol-matchmaking/v1/ready-check', (data: any) => {
    if (!data || state.phase !== 'ReadyCheck') return
    const first = state.readyCheck === null
    state.readyCheck = { timer: data.timer, playerResponse: data.playerResponse }
    scheduleBroadcast()
    if (!first && data.playerResponse !== 'None') {
      console.log(`[Kabul ekranı] Cevabın: ${data.playerResponse}`)
    }
  })

  ws.subscribe('/lol-champ-select/v1/session', (data: any) => onSession(data))

  const initial = await lcu('GET', '/lol-gameflow/v1/gameflow-phase')
  if (active && !phaseReceived && typeof initial === 'string') updatePhase(initial)
  scheduleBroadcast()
  if (state.phase === 'ReadyCheck') {
    const round = readyRound
    const ready = await lcu('GET', '/lol-matchmaking/v1/ready-check')
    if (state.phase === 'ReadyCheck' && round === readyRound && !state.readyCheck && ready?.playerResponse) {
      state.readyCheck = { timer: ready.timer, playerResponse: ready.playerResponse }
      scheduleBroadcast()
    }
  }
  if (state.phase === 'ChampSelect') {
    const round = draftRound
    const previous = lastSession
    const session = await lcu('GET', '/lol-champ-select/v1/session')
    if (round === draftRound && previous === lastSession) onSession(session)
  }
  await closed
}

// ---------- Mock test (League Client gerekmez) ----------

function runMock() {
  console.log('=== MOCK TEST: sahte şampiyon seçimi ===')
  champions = [
    { id: 1, name: 'Annie' },
    { id: 2, name: 'Olaf' },
    { id: 3, name: 'Galio' },
    { id: 4, name: 'Twisted Fate' },
    { id: 5, name: 'Xin Zhao' },
    { id: 22, name: 'Ashe' },
    { id: 82, name: 'Mordekaiser' },
    { id: 245, name: 'Ekko' },
    { id: 555, name: 'Pyke' },
    { id: 103, name: 'Ahri' },
    { id: 157, name: 'Yasuo' },
    { id: 238, name: 'Zed' },
  ]
  owned = new Set([1, 2, 3, 22, 82, 245, 103]) // 4, 5, 555 kilitli olmalı

  const session = {
    localPlayerCellId: 1,
    timer: { phase: 'BAN_PICK', adjustedTimeLeftInPhase: 27000 },
    myTeam: [
      { cellId: 0, championId: 103, championPickIntent: 0, assignedPosition: 'top' },
      { cellId: 1, championId: 0, championPickIntent: 245, assignedPosition: 'jungle' },
    ],
    theirTeam: [{ cellId: 5, championId: 22, championPickIntent: 0, assignedPosition: '' }],
    bans: { myTeamBans: [157], theirTeamBans: [238] },
    actions: [
      [
        { id: 0, actorCellId: 0, championId: 157, completed: true, isAllyAction: true, isInProgress: false, type: 'ban' },
        { id: 5, actorCellId: 5, championId: 238, completed: true, isAllyAction: false, isInProgress: false, type: 'ban' },
      ],
      [{ id: 10, actorCellId: 1, championId: 0, completed: false, isAllyAction: true, isInProgress: true, type: 'pick' }],
    ],
  }

  const view = buildView(session, champions, owned)
  printView(view)
  console.log('Izgara detayı:')
  const labels: Record<Status, string> = {
    available: 'seçilebilir',
    banned: 'BANLI (gri)',
    taken: 'ALINMIŞ (gri)',
    locked: 'KİLİTLİ (sahip değilsin)',
  }
  for (const c of view.grid) console.log(`  ${c.name.padEnd(14)} ${labels[c.status]}`)
  console.log(
    '\nBeklenen: Yasuo ve Zed banlı, Ahri ve Ashe alınmış, Twisted Fate / Xin Zhao / Pyke kilitli, geri kalanı seçilebilir.'
  )
}

// ---------- Terminalden ban / seçim (C tuşu) ----------

type InputState =
  | null
  | { step: 'name'; buffer: string; kind: string; actionId: number }
  | { step: 'confirm'; kind: string; actionId: number; champ: Champ }
  | { step: 'rune'; pages: any[]; champ: string }

let input: InputState = null

// "Kai'Sa" ile "kaisa" eşleşsin, Türkçe harfler sorun çıkarmasın
const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/ı/g, 'i')
    .replace(/[^a-z0-9]/g, '')

function startAction() {
  if (state.phase !== 'ChampSelect' || !lastSession) return console.log('Şu an şampiyon seçiminde değilsin')
  const view = buildView(lastSession, champions, owned)
  if (!view.myTurn || view.actionId === null) return console.log('Sıra sende değil, bekle')
  input = { step: 'name', buffer: '', kind: view.myTurn, actionId: view.actionId }
  process.stdout.write(`\n[${view.myTurn}] Şampiyon adını yaz (Enter: onay, Esc: iptal): `)
}

function submitName() {
  if (!input || input.step !== 'name') return
  const { buffer, kind, actionId } = input
  console.log('')
  const q = norm(buffer)
  if (!q || !lastSession) {
    input = null
    return console.log('İptal edildi')
  }

  const view = buildView(lastSession, champions, owned)
  const matches = view.grid.filter((c) => norm(c.name).includes(q))
  const exact = matches.filter((c) => norm(c.name) === q)
  const found = exact.length === 1 ? exact : matches

  if (found.length === 0) {
    input = null
    return console.log('Bulunamadı. C ile tekrar dene.')
  }
  if (found.length > 1) {
    input = null
    return console.log(`Birden fazla eşleşme: ${found.slice(0, 8).map((c) => c.name).join(', ')}. C ile daha uzun yazarak dene.`)
  }

  const champ = found[0]
  if (champ.status !== 'available') {
    input = null
    const reason = { banned: 'banlı', taken: 'başkası seçmiş', locked: 'sahip değilsin' }[champ.status]
    return console.log(`${champ.name} seçilemez: ${reason}`)
  }

  input = { step: 'confirm', kind, actionId, champ: { id: champ.id, name: champ.name } }
  process.stdout.write(`${champ.name} ${kind === 'BAN' ? 'BANLANSIN' : 'KİLİTLENSİN'} mı? (E: evet, başka tuş: iptal) `)
}

async function sendAction(kind: string, actionId: number, champ: Champ): Promise<{ ok: boolean; msg: string }> {
  if (draftActionPending) return { ok: false, msg: 'Şampiyon işlemi gönderiliyor' }
  if (!lastSession || state.phase !== 'ChampSelect') return { ok: false, msg: 'Şampiyon seçimi bitmiş, işlem iptal' }
  const view = buildView(lastSession, champions, owned)
  if (view.actionId !== actionId || view.myTurn !== kind) return { ok: false, msg: 'Sıra değişti, işlem iptal edildi' }
  const round = draftRound
  const stillActive = () => state.phase === 'ChampSelect' && round === draftRound && lastSession &&
    (lastSession.actions ?? []).flat().some((a: any) => a.id === actionId && a.isInProgress && !a.completed)

  const url = `/lol-champ-select/v1/session/actions/${actionId}`
  draftActionPending = true
  try {
    // Önce tek adımda dene, olmazsa "üstüne getir + tamamla" şeklinde dene
    let r = await lcuSend('PATCH', url, { championId: champ.id, completed: true })
    if (!r.ok && r.status && stillActive()) {
      r = await lcuSend('PATCH', url, { championId: champ.id })
      if (r.ok && !stillActive()) return { ok: false, msg: 'Sıra değişti, işlem iptal edildi' }
      if (r.ok) r = await lcuSend('POST', `${url}/complete`, { championId: champ.id })
    }
    if (r.ok) return { ok: true, msg: `${champ.name} ${kind === 'BAN' ? 'banlandı' : 'kilitlendi'}` }
    return { ok: false, msg: `İşlem başarısız (kod ${r.status}): ${r.text}` }
  } finally {
    draftActionPending = false
  }
}

async function performAction(kind: string, actionId: number, champ: Champ) {
  const r = await sendAction(kind, actionId, champ)
  console.log(r.ok ? `>>> ${r.msg}` : `[Hata] ${r.msg}`)
}

function handleInputKey(str: string | undefined, key: any) {
  if (!input) return

  if (key?.name === 'escape') {
    input = null
    return console.log('\nİptal edildi')
  }

  if (input.step === 'rune') {
    const { pages, champ } = input
    input = null
    const n = Number(str)
    if (Number.isInteger(n) && n >= 1 && n <= pages.length) {
      console.log(String(n))
      applyRunePage(pages[n - 1], champ).catch(console.error)
    } else {
      console.log('\nİptal edildi')
    }
    return
  }

  if (input.step === 'confirm') {
    const { kind, actionId, champ } = input
    input = null
    if (key?.name === 'e') {
      console.log('e')
      performAction(kind, actionId, champ).catch(console.error)
    } else {
      console.log('\nİptal edildi')
    }
    return
  }

  if (key?.name === 'return') return submitName()
  if (key?.name === 'backspace') {
    if (input.buffer.length > 0) {
      input.buffer = input.buffer.slice(0, -1)
      process.stdout.write('\b \b')
    }
    return
  }
  if (str && str.length === 1 && str >= ' ') {
    input.buffer += str
    process.stdout.write(str)
  }
}

// ---------- Rün testi (R tuşu): istemci önerilen rünleri veriyor mu? ----------

async function runeProbe() {
  if (state.phase !== 'ChampSelect' || !lastSession) {
    return console.log('Önce şampiyon seçimine gir ve bir şampiyon seç')
  }
  const meCell = lastSession.localPlayerCellId
  const mine = (lastSession.myTeam ?? []).find((p: any) => p.cellId === meCell)
  const champId: number = mine?.championId || mine?.championPickIntent || 0
  if (!champId) return console.log('Önce bir şampiyon seç (üzerine getirmen yeterli)')

  const name = champions.find((c) => c.id === champId)?.name ?? `#${champId}`
  const assigned = String(mine?.assignedPosition ?? '').toLowerCase()
  const positions = assigned ? [assigned] : ['top', 'jungle', 'middle', 'bottom', 'utility']
  const mapId = 11 // Summoner's Rift
  console.log(`\n[Rün testi] ${name} (kimlik ${champId}), rol: ${assigned || 'belirsiz'}`)

  const urls = [
    ...positions.map((p) => `/lol-perks/v1/recommended-pages/champion/${champId}/position/${p}/map/${mapId}`),
    `/lol-perks/v1/recommended-pages/champion/${champId}/position/none/map/${mapId}`,
  ]

  const results: any[] = []
  for (const url of urls) {
    const r = await lcuSend('GET', url)
    let body: any = r.text
    try {
      body = JSON.parse(r.text)
    } catch {
      /* JSON değilse metin olarak kalır */
    }
    results.push({ url, status: r.status, ok: r.ok, body })

    const summary = Array.isArray(body)
      ? `${body.length} kayıt`
      : body && typeof body === 'object'
        ? `alanlar: ${Object.keys(body).slice(0, 8).join(', ')}`
        : String(r.text).slice(0, 120)
    console.log(`  ${r.ok ? 'OK  ' : 'HATA'} (${r.status}) ${url.replace('/lol-perks/v1/', '')} -> ${summary}`)
    await sleep(200)
  }

  // Rün adları/ikonları için gerekecek referans veriler (bir kez kaydedilir)
  const refs: [string, string][] = [
    ['perks.json', '/lol-perks/v1/perks'],
    ['styles.json', '/lol-perks/v1/styles'],
  ]
  for (const [file, url] of refs) {
    if (fs.existsSync(file)) continue
    const r = await lcuSend('GET', url)
    if (r.ok) {
      fs.writeFileSync(file, r.text)
      console.log(`  ${file} kaydedildi`)
    }
  }

  const out = `runes-probe-${champId}.json`
  fs.writeFileSync(out, JSON.stringify(results, null, 2))
  console.log(`[Rün testi] Sonuç ${out} dosyasına yazıldı\n`)
}

// ---------- Rün kartları (R tuşu) ----------

const styleNames = new Map<number, string>()

async function runePicker() {
  if (state.phase !== 'ChampSelect' || !lastSession) {
    return console.log('Önce şampiyon seçimine gir ve bir şampiyon seç')
  }
  const meCell = lastSession.localPlayerCellId
  const mine = (lastSession.myTeam ?? []).find((p: any) => p.cellId === meCell)
  const champId: number = mine?.championId || mine?.championPickIntent || 0
  if (!champId) return console.log('Önce bir şampiyon seç (üzerine getirmen yeterli)')

  const name = champions.find((c) => c.id === champId)?.name ?? `#${champId}`
  const assigned = String(mine?.assignedPosition ?? '').toLowerCase()
  const base = `/lol-perks/v1/recommended-pages/champion/${champId}`

  // Önce atanan rol, olmazsa istemcinin varsayılan rolü
  let recs: any = assigned ? await lcu('GET', `${base}/position/${assigned}/map/11`) : null
  if (!Array.isArray(recs) || recs.length === 0) recs = await lcu('GET', `${base}/position/none/map/11`)
  if (!Array.isArray(recs) || recs.length === 0) {
    return console.log(`${name} için istemci rün önerisi vermedi`)
  }
  recs = recs.slice(0, 3)

  if (styleNames.size === 0) {
    const styles = await lcu('GET', '/lol-perks/v1/styles')
    if (Array.isArray(styles)) for (const s of styles) styleNames.set(s.id, s.name)
  }
  const sn = (id: number) => styleNames.get(id) ?? `#${id}`

  console.log(`\n===== ${name}: ÖNERİLEN RÜNLER =====`)
  recs.forEach((p: any, i: number) => {
    // Sıra: anahtar taş, 3 ana rün, 2 ikincil rün, 3 parça
    const perks: any[] = p.perks ?? []
    const names = (from: number, to: number) => perks.slice(from, to).map((x) => x.name).join(', ')
    const desc = p.keystone?.recommendationDescriptor
    console.log(`[${i + 1}] ${sn(p.primaryPerkStyleId)} + ${sn(p.secondaryPerkStyleId)} | ${p.keystone?.name ?? perks[0]?.name}${desc ? ` (${desc})` : ''}`)
    console.log(`    Ana:      ${names(1, 4)}`)
    console.log(`    İkincil:  ${names(4, 6)}`)
    console.log(`    Parçalar: ${names(6, 9)}`)
  })
  process.stdout.write(`Uygulamak için 1-${recs.length} tuşuna bas (Esc: iptal): `)
  input = { step: 'rune', pages: recs, champ: name }
}

// Sadece "LeagueDraft" adlı tek sayfayı oluşturur/günceller, senin sayfalarına dokunmaz
async function writeRunePage(page: any, champName: string, expectedContext = currentRuneContext()) {
  if (runeWritePending) return { ok: false, msg: 'Başka bir rün sayfası yazılıyor' }
  if (state.phase !== 'ChampSelect') return { ok: false, msg: 'Şampiyon seçimi bitmiş, rün yazılmadı' }
  runeWritePending = true
  try {
    return await saveRunePage(page, champName, expectedContext)
  } finally {
    runeWritePending = false
  }
}

async function saveRunePage(page: any, champName: string, expectedContext: string) {
  const body = {
    name: 'LeagueDraft',
    primaryStyleId: page.primaryPerkStyleId,
    subStyleId: page.secondaryPerkStyleId,
    selectedPerkIds: (page.perks ?? []).map((x: any) => x.id),
    current: true,
  }

  const pages = await lcu('GET', '/lol-perks/v1/pages')
  if (state.phase !== 'ChampSelect' || currentRuneContext() !== expectedContext) {
    return { ok: false, msg: 'Şampiyon seçimi değişti, rün yazılmadı' }
  }
  if (!Array.isArray(pages)) return { ok: false, msg: 'İstemcideki rün sayfaları okunamadı' }
  const existing = pages.find((p: any) => p.name === 'LeagueDraft')

  let id: number | null = existing?.id ?? null
  let r
  if (existing) {
    r = await lcuSend('PUT', `/lol-perks/v1/pages/${existing.id}`, body)
  } else {
    r = await lcuSend('POST', '/lol-perks/v1/pages', body)
    try {
      id = JSON.parse(r.text)?.id ?? null
    } catch {
      /* gövde okunamadı */
    }
  }

  if (!r.ok) {
    return {
      ok: false,
      msg: `Rün sayfası yazılamadı (kod ${r.status}): ${r.text}. Rün sayfa sınırın dolmuş olabilir, istemcide kullanmadığın bir sayfayı silip tekrar dene.`,
    }
  }

  // Yazılan sayfayı aktif sayfa yap
  let warn = ''
  if (id !== null && state.phase === 'ChampSelect' && currentRuneContext() === expectedContext) {
    const c = await lcuSend('PUT', '/lol-perks/v1/currentpage', id)
    if (!c.ok) warn = ' (otomatik seçilemedi, istemciden "LeagueDraft" sayfasını seç)'
  }
  return { ok: true, msg: `${champName} için "LeagueDraft" rün sayfası yazıldı${warn}` }
}

async function applyRunePage(page: any, champName: string) {
  const r = await writeRunePage(page, champName)
  console.log(r.ok ? `>>> ${r.msg}` : `[Hata] ${r.msg}`)
}

// ---------- Telefon sunucusu (tarayıcıdan bağlanır) ----------

const PORT = 8765
const sseClients = new Set<http.ServerResponse>()
let broadcastTimer: NodeJS.Timeout | null = null
let lastRuneRecs: { context: string; champName: string; pages: any[]; keys: string[] } | null = null

function currentRuneContext() {
  const me = lastSession?.myTeam.find((p: any) => p.cellId === lastSession.localPlayerCellId)
  return `${draftRound}:${me?.championId || me?.championPickIntent || 0}:${String(me?.assignedPosition ?? '').toLowerCase()}`
}

// Rün ikonları için CommunityDragon adresi (telefon doğrudan internetten çeker)
const assetUrl = (p?: string) =>
  p
    ? p
        .replace('/lol-game-data/assets/', 'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/')
        .toLowerCase()
    : ''

// Faz geçişinden telefonda gösterilecek uyarı metni
function noticeFor(prev: Phase, next: Phase): { text: string; kind: string } | null {
  if (prev === next) return null
  const endPhases = ['WaitingForStats', 'PreEndOfGame', 'EndOfGame']
  switch (next) {
    case 'Matchmaking':
      return prev === 'ReadyCheck' ? { text: 'Maç bozuldu: biri kabul etmedi, tekrar sıradasın', kind: 'warn' } : null
    case 'Lobby':
      if (prev === 'ReadyCheck') return { text: 'Maç bozuldu, lobiye dönüldü', kind: 'warn' }
      if (prev === 'ChampSelect') return { text: 'Maç bozuldu: biri şampiyon seçiminden çıktı', kind: 'warn' }
      return null
    case 'None':
      return prev === 'ChampSelect' || prev === 'ReadyCheck' ? { text: 'Maç bozuldu', kind: 'warn' } : null
    case 'GameStart':
    case 'InProgress':
      return prev !== 'GameStart' && prev !== 'InProgress' ? { text: 'Maç başladı, iyi oyunlar!', kind: 'good' } : null
    case 'WaitingForStats':
    case 'PreEndOfGame':
    case 'EndOfGame':
      return endPhases.includes(prev) ? null : { text: 'Maç bitti', kind: 'info' }
    case 'TerminatedInError':
      return { text: 'Oyun beklenmedik şekilde kapandı', kind: 'warn' }
    case 'Reconnect':
      return { text: 'Oyuna yeniden bağlanabilirsin', kind: 'info' }
    default:
      return null
  }
}

function setNotice(n: { text: string; kind: string } | null) {
  if (!n) return
  notice = { ...n, at: Date.now() }
}

function profileName(summoner: any): string {
  const gameName = typeof summoner?.gameName === 'string' ? summoner.gameName.trim() : ''
  const tag = typeof summoner?.tagLine === 'string' ? summoner.tagLine.trim() : ''
  if (gameName) return tag ? `${gameName}#${tag}` : gameName
  return typeof summoner?.displayName === 'string' ? summoner.displayName.trim() : ''
}

// Profil kimliği, lig ve ustalık istekleri tamamlanmadan telefona gönderilir.
async function loadProfile(isCurrent: () => boolean) {
  const me = await lcu('GET', '/lol-summoner/v1/current-summoner')
  const name = profileName(me)
  if (!name || !isCurrent()) return
  const previous = profile?.name === name ? profile : null
  const identity = { name, level: me.summonerLevel, iconId: me.profileIconId }
  profile = {
    ...identity,
    solo: previous?.solo ?? 'Yükleniyor…',
    flex: previous?.flex ?? 'Yükleniyor…',
    soloEmblem: previous?.soloEmblem ?? null,
    flexEmblem: previous?.flexEmblem ?? null,
    mastery: previous?.mastery ?? [],
  }
  scheduleBroadcast()
  const [ranked, mastery] = await Promise.all([
    lcu('GET', '/lol-ranked/v1/current-ranked-stats'),
    lcu('GET', '/lol-champion-mastery/v1/local-player/champion-mastery'),
  ])
  if (!isCurrent()) return
  const names = new Map(champions.map((c) => [c.id, c.name]))
  const top = Array.isArray(mastery)
    ? [...mastery]
        .sort((a: any, b: any) => b.championPoints - a.championPoints)
        .slice(0, 5)
        .map((m: any) => ({
          id: m.championId,
          name: names.get(m.championId) ?? `#${m.championId}`,
          points: m.championPoints,
          level: m.championLevel,
        }))
    : profile.mastery
  const solo = ranked?.queueMap?.RANKED_SOLO_5x5
  const flex = ranked?.queueMap?.RANKED_FLEX_SR
  profile = {
    ...identity,
    solo: ranked ? formatRank(solo) : previous?.solo ?? 'Alınamadı',
    flex: ranked ? formatRank(flex) : previous?.flex ?? 'Alınamadı',
    soloEmblem: ranked ? rankEmblem(solo?.tier) : previous?.soloEmblem ?? null,
    flexEmblem: ranked ? rankEmblem(flex?.tier) : previous?.flexEmblem ?? null,
    mastery: top,
  }
  if (!previous && !process.env.LD_APP_DIR) {
    console.log(`Sihirdar: ${name} | Seviye: ${identity.level}`)
    console.log('Solo/Duo:', profile.solo)
  }
  scheduleBroadcast()
}

function rankEmblem(tier: unknown) {
  const name = typeof tier === 'string' ? tier.toLowerCase() : ''
  const tiers = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond', 'master', 'grandmaster', 'challenger']
  return tiers.includes(name)
    ? `https://raw.communitydragon.org/latest/plugins/rcp-fe-lol-static-assets/global/default/ranked-emblem/emblem-${name}.png`
    : null
}

// Geri sayım: istemci süreyi her seferinde güncellemiyor, bu yüzden bitiş anını kendimiz tutarız.
// Aynı aksiyon sürerken bitiş anı sadece öne gelebilir, geriye gitmez (süre 30'a sıçramaz).
function updateTimer(session: any) {
  const t = session.timer ?? {}
  const active = (session.actions ?? [])
    .flat()
    .filter((a: any) => a.isInProgress)
    .map((a: any) => a.id)
    .join(',')
  const key = `${t.phase}:${active}`
  const deadline = Date.now() + (t.adjustedTimeLeftInPhase ?? 0)
  const keyChanged = key !== timerKey
  if (keyChanged) {
    timerKey = key
    timerDeadline = deadline
  } else {
    timerDeadline = Math.min(timerDeadline, deadline)
  }
}

function timerSeconds(): number | null {
  if (lastSession?.timer?.isInfinite) return null // süresiz (ör. özel oyun)
  return Math.max(0, Math.round((timerDeadline - Date.now()) / 1000))
}

// Telefona giden tam durum özeti (telefon her bağlandığında bunu alır)
function snapshot() {
  let champSelect: any = null
  if (state.phase === 'ChampSelect' && lastSession) {
    const v = buildView(lastSession, champions, owned)
    const me = (lastSession.myTeam ?? []).find((p: any) => p.cellId === lastSession.localPlayerCellId)
    champSelect = {
      phase: v.phase,
      secondsLeft: timerSeconds(),
      myTurn: v.myTurn,
      actionId: v.actionId,
      round: draftRound,
      runeContext: currentRuneContext(),
      myChampId: me?.championId || me?.championPickIntent || 0,
      myTeam: v.myTeam,
      theirTeam: v.theirTeam,
      myBans: v.myBans,
      theirBans: v.theirBans,
      grid: v.grid.map((c) => ({ id: c.id, name: c.name, status: c.status })),
    }
  }
  return {
    lcu: lcuConnected,
    phase: state.phase,
    profile,
    readyCheck: state.phase === 'ReadyCheck' ? state.readyCheck : null,
    champSelect,
    autoAccept: config.autoAccept,
    favorites: config.favorites,
    notice,
    now: Date.now(),
  }
}

// Değişiklikleri kısa bir bekleme ile toplu gönder (ekran titremesin)
function scheduleBroadcast() {
  if (broadcastTimer) return
  broadcastTimer = setTimeout(() => {
    broadcastTimer = null
    emitStatus()
    if (sseClients.size === 0) return
    const snap = snapshot()
    const data = `data: ${JSON.stringify(snap)}\n\n`
    for (const c of sseClients) {
      try {
        c.write(data)
      } catch {
        sseClients.delete(c)
      }
    }
  }, 100)
}

// Şampiyon seçimindeki kendi şampiyonum için istemcinin rün önerileri
async function getRuneRecs() {
  if (state.phase !== 'ChampSelect' || !lastSession) return { ok: false, msg: 'Şampiyon seçiminde değilsin' }
  const meCell = lastSession.localPlayerCellId
  const mine = (lastSession.myTeam ?? []).find((p: any) => p.cellId === meCell)
  const champId: number = mine?.championId || mine?.championPickIntent || 0
  if (!champId) return { ok: false, msg: 'Önce bir şampiyon seç' }
  const context = currentRuneContext()

  const name = champions.find((c) => c.id === champId)?.name ?? `#${champId}`
  const assigned = String(mine?.assignedPosition ?? '').toLowerCase()
  const base = `/lol-perks/v1/recommended-pages/champion/${champId}`
  let recs: any = assigned ? await lcu('GET', `${base}/position/${assigned}/map/11`) : null
  if (!Array.isArray(recs) || recs.length === 0) recs = await lcu('GET', `${base}/position/none/map/11`)
  if (!Array.isArray(recs) || recs.length === 0) return { ok: false, msg: `${name} için istemci rün önerisi vermedi` }
  recs = recs.slice(0, 3)

  if (styleNames.size === 0) {
    const styles = await lcu('GET', '/lol-perks/v1/styles')
    if (Array.isArray(styles)) for (const s of styles) styleNames.set(s.id, s.name)
  }
  const sn = (id: number) => styleNames.get(id) ?? `#${id}`

  if (state.phase !== 'ChampSelect' || context !== currentRuneContext()) {
    return { ok: false, msg: 'Şampiyon veya rol değişti, rünleri yeniden aç' }
  }
  const keys = recs.map((p: any) => [p.primaryPerkStyleId, p.secondaryPerkStyleId, ...p.perks.map((x: any) => x.id)].join(','))
  lastRuneRecs = { context, champName: name, pages: recs, keys }
  const cards = recs.map((p: any) => {
    const perks: any[] = p.perks ?? []
    return {
      primary: sn(p.primaryPerkStyleId),
      secondary: sn(p.secondaryPerkStyleId),
      keystone: p.keystone?.name ?? perks[0]?.name ?? '',
      keystoneIcon: assetUrl(p.keystone?.iconPath ?? perks[0]?.iconPath),
      descriptor: p.keystone?.recommendationDescriptor ?? '',
      main: perks.slice(1, 4).map((x) => x.name),
      sub: perks.slice(4, 6).map((x) => x.name),
      stats: perks.slice(6, 9).map((x) => x.name),
    }
  })
  return { ok: true, context, keys, champName: name, cards }
}

// Telefondan ban/seçim: sıra sende mi, şampiyon seçilebilir mi kontrol edip gönderir
async function phonePick(championId: number, actionId: number, round: number): Promise<{ ok: boolean; msg: string }> {
  if (state.phase !== 'ChampSelect' || !lastSession) return { ok: false, msg: 'Şampiyon seçiminde değilsin' }
  const view = buildView(lastSession, champions, owned)
  if (!view.myTurn || view.actionId === null) return { ok: false, msg: 'Sıra sende değil' }
  if (round !== draftRound || actionId !== view.actionId) return { ok: false, msg: 'Sıra değişti, şampiyonu tekrar seç' }
  const champ = view.grid.find((c) => c.id === championId)
  if (!champ) return { ok: false, msg: 'Şampiyon bulunamadı' }
  if (champ.status !== 'available') {
    const reason = { banned: 'banlı', taken: 'başkası seçmiş', locked: 'sahip değilsin', available: '' }[champ.status]
    return { ok: false, msg: `${champ.name} seçilemez: ${reason}` }
  }
  return sendAction(view.myTurn, view.actionId, { id: champ.id, name: champ.name })
}

// ---------- HTTP ----------

// Yanlış kod denemelerini sınırla: 10 dakikada 5 yanlış deneme -> 15 dakika engel
const failMap = new Map<string, { count: number; first: number; blockedUntil: number }>()

function clientIp(req: http.IncomingMessage): string {
  const ra = req.socket.remoteAddress ?? ''
  const local = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1'
  // Tünel programı (cloudflared) PC'nin içinden bağlanır, gerçek adres başlıkta gelir
  const fwd = req.headers['cf-connecting-ip']
  if (local && typeof fwd === 'string' && fwd) return fwd
  return ra
}

function isBlocked(ip: string): boolean {
  const f = failMap.get(ip)
  return !!f && f.blockedUntil > Date.now()
}

function recordFail(ip: string) {
  const now = Date.now()
  let f = failMap.get(ip)
  if (!f || now - f.first > 10 * 60 * 1000) f = { count: 0, first: now, blockedUntil: 0 }
  f.count++
  if (f.count >= 5) f.blockedUntil = now + 15 * 60 * 1000
  failMap.set(ip, f)
}

function codeOk(code: string): boolean {
  const a = Buffer.from(code)
  const b = Buffer.from(config.pairCode)
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

// Kodu yenile: eski kodla bağlı bütün telefonların bağlantısı kesilir
function regenerateCode() {
  config.pairCode = crypto.randomBytes(8).toString('hex')
  saveConfig()
  const n = sseClients.size
  for (const c of sseClients) {
    try {
      c.end()
    } catch {
      /* zaten kapanmış */
    }
  }
  sseClients.clear()
  failMap.clear()
  emitStatus()
  console.log(`[Güvenlik] Eşleştirme kodu yenilendi, ${n} telefonun bağlantısı kesildi. Yeni kodla yeniden eşleştir:`)
  if (!process.env.LD_APP_DIR) printPairInfo().catch(console.error)
}

function sendJson(res: http.ServerResponse, code: number, obj: any) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  res.end(JSON.stringify(obj))
}

function readJson(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (c) => {
      raw += c
      if (raw.length > 100000) req.destroy()
    })
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch {
        resolve(null)
      }
    })
    req.on('close', () => resolve(null))
    req.on('error', () => resolve(null))
  })
}

async function handleHttp(req: http.IncomingMessage, res: http.ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost')
  const route = url.pathname
  const buildAsset = route === '/build-ui.js' ? 'application/javascript' : route === '/build-ui.css' ? 'text/css' : null
  if (req.method === 'GET' && buildAsset) {
    const asset = fs.readFileSync(path.join(process.env.LD_APP_DIR || process.cwd(), route.slice(1)))
    res.writeHead(200, { 'Content-Type': buildAsset + '; charset=utf-8', 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' }).end(asset)
    return
  }

  if (req.method === 'GET' && route === '/icon.png') {
    try {
      const icon = fs.readFileSync(path.join(process.env.LD_APP_DIR || process.cwd(), 'icon.png'))
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-cache' }).end(icon)
    } catch {
      res.writeHead(404).end()
    }
    return
  }

  // Ekran dosyası (kod gerektirmez, ama hiçbir veri içermez)
  if (req.method === 'GET' && (route === '/' || route === '/index.html')) {
    try {
      const html = fs.readFileSync(path.join(process.env.LD_APP_DIR || process.cwd(), 'phone.html'))
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
      res.end(html)
    } catch {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      res.end('phone.html bulunamadı. Dosyayı index.ts ile aynı klasöre koy.')
    }
    return
  }

  // Büyük QR sayfası: kodu içerdiği için sadece bu PC'den (localhost) açılabilir
  if (req.method === 'GET' && route === '/pair') {
    const ra = req.socket.remoteAddress ?? ''
    const local = ra === '127.0.0.1' || ra === '::1' || ra === '::ffff:127.0.0.1'
    res.writeHead(local ? 200 : 403, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    if (!local) return void res.end('Bu sayfa sadece bilgisayarın kendisinde (localhost) açılır.')
    if (!QRCode) return void res.end('QR için PC terminalinde bir kez "npm install qrcode" çalıştır, programı yeniden başlat.')
    const ips = lanAddresses()
    const cards = await Promise.all(
      ips.map(async (ip) => {
        const u = `http://${ip}:${PORT}/?code=${config.pairCode}`
        const svg = await QRCode.toString(u, { type: 'svg', margin: 2, width: 280 })
        return `<div class="c"><div class="q">${svg}</div><p>${u}</p></div>`
      })
    )
    res.end(`<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>LeagueDraft eşleştirme</title>
<style>body{font-family:system-ui,sans-serif;background:#0b1220;color:#e8edf7;text-align:center;padding:30px}
.q{background:#fff;display:inline-block;border-radius:12px;padding:6px}.c{margin:22px 0}p{color:#8a97b2;word-break:break-all}</style></head>
<body><h2>LeagueDraft telefon eşleştirmesi</h2><p>Telefonun kamerasıyla okut. Sayfa tarayıcıda açılır. Telefon ve bilgisayar aynı ağda olmalı.</p>
${cards.join('') || '<p>Ağ adresi bulunamadı.</p>'}<p>Bu sayfayı başkasıyla paylaşma, eşleştirme kodunu içerir.</p></body></html>`)
    return
  }

  // Bundan sonrası eşleştirme kodu ister
  const ip = clientIp(req)
  if (isBlocked(ip)) return sendJson(res, 429, { ok: false, msg: 'Çok fazla yanlış deneme, bir süre sonra tekrar dene' })
  const code = url.searchParams.get('code') ?? String(req.headers['x-code'] ?? '')
  if (!codeOk(code)) {
    recordFail(ip)
    console.log(`[Güvenlik] Yanlış kod denemesi (${ip})`)
    return sendJson(res, 401, { ok: false, msg: 'Kod yanlış' })
  }

  if (route === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    })
    res.write(`data: ${JSON.stringify(snapshot())}\n\n`)
    sseClients.add(res)
    console.log(`[Telefon] Telefon bağlandı (${ip}), bağlı telefon sayısı: ${sseClients.size}`)
    emitStatus()
    res.on('close', () => {
      sseClients.delete(res)
      emitStatus()
      console.log(`[Telefon] Telefon ayrıldı (${ip}), bağlı telefon sayısı: ${sseClients.size}`)
    })
    return
  }

  const body = req.method === 'POST' ? await readJson(req) : undefined
  if (res.destroyed) return
  const result = await phoneApi(req.method, route, body)
  return sendJson(res, result.status, result.data)
}

async function phoneApi(method: string | undefined, route: string, body: any) {
  const reply = (data: object, status = 200) => ({ status, data })
  if (route === '/api/ping') return reply({ ok: true })
  if (route === '/api/runes' && method === 'GET') return reply(await getRuneRecs())
  if (route === '/api/builds/champions' && method === 'GET') {
    const list = await championsForBuild()
    return reply(list.length
      ? { ok: true, champions: list.map(({ id, name }) => ({ id, name })) }
      : { ok: false, msg: 'Riot şampiyon listesi alınamadı. Biraz sonra tekrar dene.' })
  }
  if (method !== 'POST') return reply({ ok: false, msg: 'Desteklenmiyor' }, 405)
  if (!body || typeof body !== 'object' || Array.isArray(body)) return reply({ ok: false, msg: 'İstek geçersiz' }, 400)
  if (route === '/api/builds') return reply(await getBuildGuide(catalogId(body.championId), body.role))
  if (route === '/api/favorites') return reply(setFavorite(body.championId, body.value))
  if (route === '/api/accept' || route === '/api/decline') {
    return reply(await respondToMatch(route === '/api/accept' ? 'accept' : 'decline'))
  }

  if (route === '/api/pick') {
    const r = await phonePick(body.championId, body.actionId, body.round)
    console.log(r.ok ? `>>> [Telefon] ${r.msg}` : `[Telefon] ${r.msg}`)
    return reply(r)
  }

  if (route === '/api/runes/apply') {
    const i = body.index
    const recs = lastRuneRecs
    if (!recs || !Number.isInteger(i) || i < 0 || i >= recs.pages.length ||
        body.context !== recs.context || recs.context !== currentRuneContext() || body.key !== recs.keys[i]) {
      return reply({ ok: false, msg: 'Rün önerisi bulunamadı, listeyi yenile' })
    }
    const r = await writeRunePage(recs.pages[i], recs.champName, recs.context)
    console.log(r.ok ? `>>> [Telefon] ${r.msg}` : `[Hata] ${r.msg}`)
    return reply(r)
  }

  if (route === '/api/autoaccept') {
    if (typeof body.value !== 'boolean') return reply({ ok: false, msg: 'Ayar değeri geçersiz' }, 400)
    setAutoAccept(body.value)
    return reply({ ok: true, msg: config.autoAccept ? 'Otomatik kabul açıldı' : 'Otomatik kabul kapandı' })
  }

  return reply({ ok: false, msg: 'Bulunamadı' }, 404)
}

function lanAddresses(): string[] {
  const out: string[] = []
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list ?? []) {
      if ((i.family === 'IPv4' || (i.family as any) === 4) && !i.internal) out.push(i.address)
    }
  }
  return out
}

// QR kütüphanesi isteğe bağlı: kurulu değilse program yine çalışır, sadece QR çıkmaz
let QRCode: any = null
try {
  QRCode = require('qrcode')
} catch {
  /* kurulu değil */
}

async function printPairInfo() {
  const ips = lanAddresses()
  console.log('[Telefon] Telefonun tarayıcısında şu adresi aç (PC ile aynı Wi-Fi):')
  if (ips.length === 0) console.log(`  http://<PC-IP-adresi>:${PORT}/?code=${config.pairCode}`)
  for (const ip of ips) console.log(`  http://${ip}:${PORT}/?code=${config.pairCode}`)

  if (!QRCode) return console.log('[Telefon] QR kod için bir kez şunu çalıştır: npm install qrcode')
  if (ips.length === 0) return
  try {
    const qr = await QRCode.toString(`http://${ips[0]}:${PORT}/?code=${config.pairCode}`, { type: 'terminal', small: true })
    console.log('\nYa da telefonun kamerasıyla bu QR kodu okut:\n' + qr)
    console.log(`Büyük QR için PC'de tarayıcıda şunu aç: http://localhost:${PORT}/pair  (Q tuşu bu bilgiyi tekrar yazar)`)
  } catch {
    console.log('[Telefon] QR oluşturulamadı')
  }
}

let phoneServer: http.Server | undefined
let listenAttempt: Promise<void> | undefined

function createPhoneServer() {
  const server = http.createServer((req, res) => {
    handleHttp(req, res).catch((e) => {
      try {
        sendJson(res, 500, { ok: false, msg: (e as Error).message })
      } catch {
        /* cevap zaten gönderilmiş olabilir */
      }
    })
  })
  // Bağlantılar boşta kapanmasın
  setInterval(() => {
    for (const c of sseClients) {
      try {
        c.write(': ping\n\n')
      } catch {
        sseClients.delete(c)
      }
    }
  }, 15000)
  return server
}

function startPhoneServer() {
  if (phoneServerReady) return Promise.resolve()
  if (listenAttempt) return listenAttempt
  const server = phoneServer ??= createPhoneServer()
  listenAttempt = new Promise<void>((resolve) => {
    function finish(error?: NodeJS.ErrnoException) {
      server.off('error', onError)
      server.off('listening', onListening)
      phoneServerReady = !error
      phoneServerError = error ? error.code ?? 'LISTEN_FAILED' : null
      if (error) console.log(`[Telefon] Sunucu başlatılamadı: ${error.message}`)
      else if (!process.env.LD_APP_DIR) printPairInfo().catch(console.error)
      emitStatus()
      resolve()
    }
    const onError = (error: NodeJS.ErrnoException) => finish(error)
    const onListening = () => finish()
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(PORT, '0.0.0.0')
  }).finally(() => { listenAttempt = undefined })
  return listenAttempt
}

async function checkPhoneConnection() {
  await startPhoneServer()
  if (!phoneServerReady) return { ok: false, code: phoneServerError }
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/api/ping`, {
      headers: { 'x-code': config.pairCode },
      signal: AbortSignal.timeout(1500),
    })
    return { ok: response.ok, code: response.ok ? null : 'PING_FAILED' }
  } catch {
    return { ok: false, code: 'PING_FAILED' }
  }
}

// ---------- Masaüstü uygulaması (Electron) için ----------

const statusListeners: Array<() => void> = []
function emitStatus() {
  for (const f of statusListeners) {
    try {
      f()
    } catch {
      /* dinleyici hatası motoru durdurmasın */
    }
  }
}

let selectedAddress = ''

function selectLanAddress(address: unknown) {
  if (typeof address === 'string' && lanAddresses().includes(address)) {
    selectedAddress = address
    emitStatus()
  }
}

function getPairUrl(): string | null {
  if (!phoneServerReady) return null
  const addresses = lanAddresses()
  const ip = addresses.includes(selectedAddress) ? selectedAddress : addresses[0]
  return ip ? `http://${ip}:${PORT}/?code=${config.pairCode}` : null
}

function getStatus() {
  return {
    lcu: lcuConnected,
    account: profile?.name ?? null,
    profile,
    phase: state.phase,
    notice,
    phoneServerReady,
    phoneServerError,
    lanAddresses: lanAddresses(),
    favorites: config.favorites,
    phones: sseClients.size,
    autoAccept: config.autoAccept,
    pairUrl: getPairUrl(),
  }
}

export const engine = {
  start: () => main(),
  getStatus,
  toggleAutoAccept,
  regenerateCode,
  snapshot,
  phoneApi,
  checkPhoneConnection,
  selectLanAddress,
  onChange: (f: () => void) => {
    statusListeners.push(f)
  },
}

function hasTerminal(): boolean {
  try {
    return !!process.stdin.isTTY
  } catch {
    return false
  }
}

// ---------- Ana döngü ----------

async function main() {
  if (process.argv.includes('--mock')) return runMock()

  console.log('=== LeagueDraft motoru başlıyor ===')
  console.log(`[Sürüm] ${BUILD}`)
  loadConfig()
  console.log(`[Ayar] Otomatik kabul: ${config.autoAccept ? 'AÇIK' : 'KAPALI'} (O tuşuyla aç/kapat)`)
  startPhoneServer()

  // Klavye: A = kabul, D = reddet, S = durum, C = ban/seç, R = rün, O = oto kabul, Q = QR, K = kodu yenile, Ctrl+C = çıkış
  if (!process.env.LD_APP_DIR && hasTerminal()) {
  readline.emitKeypressEvents(process.stdin)
  process.stdin.setRawMode(true)
  process.stdin.on('keypress', (str, key) => {
    if (key?.ctrl && key.name === 'c') process.exit()
    if (input) return handleInputKey(str, key) // isim yazılırken diğer tuşlar devre dışı
    if (key.name === 'a') acceptMatch().catch(console.error)
    if (key.name === 'd') declineMatch().catch(console.error)
    if (key.name === 's') debugSnapshot().catch(console.error)
    if (key.name === 'c') startAction()
    if (key.name === 'o') toggleAutoAccept()
    if (key.name === 'r') runePicker().catch(console.error)
    if (key.name === 'q') printPairInfo().catch(console.error)
    if (key.name === 'k') regenerateCode()
    if (key.name === 't') runeProbe().catch(console.error) // ham veri dökümü (geliştirme için)
  })
  }

  while (true) {
    try {
      await runSession()
    } catch (e) {
      console.log('[Uyarı] Oturum hatası:', (e as Error).message)
    }
    console.log('[Bağlantı] İstemci bağlantısı koptu, yeniden bağlanılıyor...')
    lcuConnected = false
    profile = null
    setPhase('None')
    scheduleBroadcast()
    await sleep(3000)
  }
}

// Terminalden çalıştırılırsa kendi başlar; masaüstü uygulaması engine.start() ile başlatır
if (require.main === module) main().catch(console.error)
