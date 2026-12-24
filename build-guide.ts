const DRAGON = 'https://ddragon.leagueoflegends.com'
const OPGG = 'https://op.gg'
const roles = new Set(['auto', 'top', 'jungle', 'mid', 'adc', 'support'])
const cacheTime = 30 * 60 * 1000

interface Champion {
  id: number
  name: string
  slug: string
}

interface Item {
  id: string
  version: string
}

interface BuildRows {
  starter: Item[]
  boots: Item[]
  core: Item[][]
}

const buildCache = new Map<string, { time: number; value: Promise<BuildRows> }>()
const itemNames = new Map<string, Promise<Record<string, { name: string }>>>()
let championCatalog: { version: string; champions: Champion[] } | undefined
let nextCatalogCheck = 0
let catalogRequest: Promise<NonNullable<typeof championCatalog>> | undefined
let lastBuildRequest = 0

export async function championsForBuild() {
  if (!catalogRequest && Date.now() >= nextCatalogCheck) {
    nextCatalogCheck = Date.now() + 60_000
    catalogRequest = (async () => {
      const latest = await fetch(`${DRAGON}/api/versions.json`, { signal: AbortSignal.timeout(3500) })
      if (!latest.ok) throw new Error('Yama bilgisi okunamadı')
      const [version] = await latest.json() as string[]
      if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Yama bilgisi geçersiz')
      if (championCatalog?.version !== version) {
        const response = await fetch(`${DRAGON}/cdn/${version}/data/tr_TR/champion.json`, { signal: AbortSignal.timeout(3500) })
        if (!response.ok) throw new Error('Şampiyon listesi okunamadı')
        const data = (await response.json() as { data: Record<string, { id: string; key: string; name: string }> }).data
        const champions = Object.values(data).map((champion) => ({
          id: Number(champion.key), name: champion.name, slug: champion.id.toLowerCase(),
        })).filter((champion) => Number.isSafeInteger(champion.id) && /^[a-z0-9]+$/.test(champion.slug))
        if (!champions.length) throw new Error('Şampiyon listesi boş')
        champions.sort((a, b) => a.name.localeCompare(b.name, 'tr'))
        championCatalog = { version, champions }
      }
      nextCatalogCheck = Date.now() + 60 * 60 * 1000
      return championCatalog
    })().finally(() => { catalogRequest = undefined })
  }
  if (catalogRequest) {
    try { await catalogRequest } catch { return championCatalog?.champions ?? [] }
  }
  return championCatalog?.champions ?? []
}

function rowsFor(html: string, caption: string) {
  for (const [table] of html.matchAll(/<table\b[^>]*>[\s\S]*?<\/table>/gi)) {
    if (!table.includes(`>${caption}</caption>`)) continue
    const body = table.match(/<tbody\b[^>]*>([\s\S]+?)<\/tbody>/i)?.[1] ?? ''
    const rows: Item[][] = []
    for (const [row] of body.matchAll(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)) {
      const items = [...row.matchAll(/\/images\/lol\/(\d+\.\d+\.\d+)\/item\/(\d{3,6})\.png/g)]
        .map(([, version, id]) => ({ id, version }))
      // src ve srcset aynı eşyayı tekrar edebilir.
      const unique = [...new Map(items.map((item) => [item.id, item])).values()]
      if (unique.length) rows.push(unique)
    }
    return rows
  }
  return []
}

export function parseBuildPage(html: string): BuildRows {
  return {
    starter: rowsFor(html, 'Items Table')[0] ?? [],
    boots: rowsFor(html, 'Boots Table')[0] ?? [],
    core: rowsFor(html, 'Builds Table').slice(0, 2),
  }
}

async function getItemNames(version: string) {
  let pending = itemNames.get(version)
  if (!pending) {
    pending = fetch(`${DRAGON}/cdn/${version}/data/tr_TR/item.json`, { signal: AbortSignal.timeout(4500) })
      .then(async (response) => {
        if (!response.ok) throw new Error('Eşya adları okunamadı')
        return (await response.json() as { data: Record<string, { name: string }> }).data
      }).catch(() => {
        itemNames.delete(version)
        return {}
      })
    if (itemNames.size >= 4) itemNames.delete(itemNames.keys().next().value!)
    itemNames.set(version, pending)
  }
  return pending
}

export async function getBuildGuide(championId: unknown, role: unknown) {
  if (typeof role !== 'string' || !roles.has(role)) return { ok: false, msg: 'Geçerli bir rol seç.' }
  const champion = (await championsForBuild()).find((entry) => entry.id === championId)
  if (!champion) return { ok: false, msg: 'Şampiyon bulunamadı. Listeyi yenile.' }
  const path = `/lol/champions/${champion.slug}/build`
  const url = OPGG + path + (role === 'auto' ? '' : `/${role}`)
  const fallback = { ok: false, url, msg: 'Öğe önerileri alınamadı. Rehberi OP.GG’de açabilirsin.' }
  let cached = buildCache.get(url)
  if (!cached || Date.now() - cached.time >= cacheTime) {
    if (Date.now() - lastBuildRequest < 900) return { ...fallback, msg: 'Bir saniye bekleyip tekrar dene.' }
    lastBuildRequest = Date.now()
    const pending = (async () => {
      const response = await fetch(url, { signal: AbortSignal.timeout(4500) })
      const finalUrl = new URL(response.url)
      if (!response.ok || finalUrl.origin !== OPGG || finalUrl.pathname !== new URL(url).pathname) {
        throw new Error('Seçilen rehber bulunamadı')
      }
      const html = await response.text()
      if (html.length > 3_000_000) throw new Error('Build sayfası beklenenden büyük')
      const page = parseBuildPage(html)
      if (!page.core.length && !page.starter.length && !page.boots.length) throw new Error('Build tablosu boş')
      return page
    })()
    cached = { time: Date.now(), value: pending }
    if (buildCache.size >= 64) buildCache.delete(buildCache.keys().next().value!)
    buildCache.set(url, cached)
  }
  try {
    const rows = await cached.value
    const version = (rows.core[0]?.[0] ?? rows.starter[0] ?? rows.boots[0]).version
    const names = await getItemNames(version)
    const describe = (row: Item[]) => row.map((item) => ({
      id: item.id,
      name: names[item.id]?.name ?? `Eşya #${item.id}`,
      icon: `${DRAGON}/cdn/${item.version}/img/item/${item.id}.png`,
    }))
    return { ok: true, url, version, starter: describe(rows.starter), boots: describe(rows.boots), core: rows.core.map(describe) }
  } catch {
    if (buildCache.get(url) === cached) cached.time = Date.now() - cacheTime + 30_000
    return fallback
  }
}
