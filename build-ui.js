function createBuildPanel(root, { catalog, guide, favorite, openSource }) {
  root.innerHTML = `
    <div class="build-card">
      <h1>Build rehberi</h1>
      <form class="build-form">
        <label>Şampiyon<select name="champion" required disabled><option value="">Şampiyon seç</option></select></label>
        <label>Rol<select name="role">
          <option value="auto">En çok oynanan rol</option><option value="top">Üst</option>
          <option value="jungle">Orman</option><option value="mid">Orta</option>
          <option value="adc">Nişancı</option><option value="support">Destek</option>
        </select></label>
        <button type="submit">Önerileri getir</button>
        <button type="button" class="build-star" aria-label="Favoriye ekle" title="Favoriye ekle" aria-pressed="false" disabled>☆</button>
      </form>
      <p class="build-message" role="status"></p>
      <div class="build-items" hidden></div>
      <a class="build-source" target="_blank" rel="noopener noreferrer" hidden>OP.GG’de rehberi aç ↗</a>
    </div>`
  const form = root.querySelector('form')
  const champion = form.elements.champion
  const role = form.elements.role
  const submit = form.querySelector('[type="submit"]')
  const star = form.querySelector('.build-star')
  const message = root.querySelector('.build-message')
  const items = root.querySelector('.build-items')
  const source = root.querySelector('.build-source')
  let names = []
  let favorites = []
  let requests = 0
  let busy = false
  let loading = null
  let requestedChampion = 0
  let requestedRole = 'auto'
  let favoriting = false

  function renderStar() {
    const active = favorites.includes(Number(champion.value))
    const label = active ? 'Favoriden çıkar' : 'Favoriye ekle'
    star.textContent = active ? '★' : '☆'
    star.setAttribute('aria-pressed', String(active))
    star.setAttribute('aria-label', label)
    star.title = label
    star.disabled = favoriting || !champion.value
  }

  function clearResult() {
    requests++
    busy = false
    submit.textContent = 'Önerileri getir'
    items.hidden = true
    items.replaceChildren()
    source.hidden = true
    message.textContent = ''
    renderStar()
  }

  function fillChampions() {
    champion.replaceChildren(new Option('Şampiyon seç', ''), ...names.map(({ id, name }) => new Option(name, id)))
    champion.disabled = false
    if (names.some(({ id }) => id === requestedChampion)) champion.value = requestedChampion
    role.value = requestedRole
    renderStar()
  }

  async function loadCatalog() {
    if (names.length) return true
    if (!loading) {
      message.textContent = 'Şampiyonlar yükleniyor…'
      loading = (async () => {
        try {
          const result = await catalog()
          if (!result?.ok || !result.champions?.length) {
            message.textContent = result?.msg || 'Şampiyon listesi alınamadı. Önerileri getir düğmesiyle yeniden dene.'
            return false
          }
          names = result.champions
          fillChampions()
          message.textContent = ''
          return true
        } catch {
          message.textContent = 'Şampiyon listesi alınamadı. Önerileri getir düğmesiyle yeniden dene.'
          return false
        }
      })().finally(() => { loading = null })
    }
    return loading
  }

  function itemGroup(label, row) {
    if (!row?.length) return
    const group = document.createElement('section')
    const title = document.createElement('h2')
    title.textContent = label
    const list = document.createElement('ul')
    for (const item of row) {
      const entry = document.createElement('li')
      const img = document.createElement('img')
      img.src = item.icon
      img.alt = ''
      const name = document.createElement('span')
      name.textContent = item.name
      entry.append(img, name)
      list.append(entry)
    }
    group.append(title, list)
    items.append(group)
  }

  form.addEventListener('change', clearResult)
  form.onsubmit = async (event) => {
    event.preventDefault()
    if (busy || !await loadCatalog()) return
    if (!champion.value) {
      message.textContent = 'Önce bir şampiyon seç.'
      champion.focus()
      return
    }
    clearResult()
    const request = requests
    busy = true
    submit.textContent = 'Yükleniyor…'
    message.textContent = 'OP.GG build verisi alınıyor…'
    try {
      const result = await guide(Number(champion.value), role.value)
      if (request !== requests) return
      if (result?.url) {
        source.href = result.url
        source.hidden = false
      }
      if (!result?.ok) {
        message.textContent = result?.msg || 'Build önerileri alınamadı.'
        return
      }
      itemGroup('Başlangıç eşyaları', result.starter)
      itemGroup('Bot', result.boots)
      result.core.forEach((row, index) => itemGroup(index ? 'Alternatif ana dizilim' : 'Ana dizilim', row))
      items.hidden = false
      message.textContent = `OP.GG · Yama ${result.version}`
    } catch {
      if (request === requests) message.textContent = 'Build önerileri alınamadı.'
    } finally {
      if (request === requests) busy = false
      if (!busy) submit.textContent = 'Önerileri getir'
    }
  }

  star.onclick = async () => {
    const championId = Number(champion.value)
    if (!championId || favoriting) return
    favoriting = true
    renderStar()
    try {
      const result = await favorite(championId, !favorites.includes(championId))
      if (result?.ok) favorites = result.favorites
      else message.textContent = result?.msg || 'Favori kaydedilemedi.'
    } catch {
      message.textContent = 'Favori kaydedilemedi.'
    } finally {
      favoriting = false
      renderStar()
    }
  }

  if (openSource) source.onclick = (event) => {
    event.preventDefault()
    openSource(source.href)
  }

  return {
    open(id, preferredRole = 'auto') {
      if (id) {
        requestedChampion = id
        requestedRole = preferredRole
        if (names.length) {
          champion.value = names.some((entry) => entry.id === id) ? id : ''
          role.value = preferredRole
        }
        clearResult()
      }
      return loadCatalog()
    },
    setFavorites(list) {
      favorites = Array.isArray(list) ? list : []
      renderStar()
    },
  }
}
