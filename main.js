const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, screen, safeStorage, shell } = require('electron')
const path = require('path')
const fs = require('fs')
const { randomBytes } = require('node:crypto')
const QRCode = require('qrcode')
const { createRemoteClient } = require('./remote-client')

let win = null
let tray = null
let engine = null
let quitting = false
let remote
let remoteConfig = null
let remoteSettingsFile
let changingRemote = false

const icon = () => nativeImage.createFromPath(path.join(__dirname, 'icon.png'))
const startupOptions = { args: ['--hidden'] }

// Uygulama bir kez açık olsun; ikinci kez açılırsa mevcut pencereyi göster
if (!app.requestSingleInstanceLock()) app.quit()
app.on('second-instance', () => showWindow())

async function status() {
  const s = engine
    ? engine.getStatus()
    : { lcu: false, account: null, phones: 0, autoAccept: false, pairUrl: null }
  const internet = remote?.getStatus()
  const toQr = (url) => url
    ? QRCode.toString(url, { type: 'svg', margin: 4, color: { dark: '#000000', light: '#ffffff' } })
    : ''
  const [qr, internetQr] = await Promise.all([toQr(s.pairUrl), toQr(internet?.pairUrl)])
  return { ...s, qr, internet: { ...internet, qr: internetQr }, startup: app.getLoginItemSettings(startupOptions).openAtLogin }
}

async function push() {
  const current = await status()
  if (win && !win.isDestroyed()) win.webContents.send('status', current)
  refreshTray()
}

function showWindow() {
  if (!win || win.isDestroyed()) {
    createWindow(true)
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

function createWindow(showOnReady = !process.argv.includes('--hidden')) {
  const { width, height } = screen.getPrimaryDisplay().workAreaSize
  win = new BrowserWindow({
    width: Math.min(1280, width - 24),
    height: Math.min(720, height - 64),
    minWidth: Math.min(760, width),
    minHeight: Math.min(480, height),
    useContentSize: true,
    backgroundColor: '#000000',
    title: 'LeagueDraft',
    icon: icon(),
    show: false,
    autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
  })
  win.removeMenu()
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.loadFile(path.join(__dirname, 'app.html'))
  // Windows ile otomatik açılınca pencere gösterilmez, sadece tepsi simgesi olur
  win.once('ready-to-show', () => {
    if (showOnReady) win.show()
  })
  // Pencereyi kapatınca uygulama kapanmaz, tepsiye iner
  win.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      win.hide()
    }
  })
  win.on('closed', () => { win = null })
}

function refreshTray() {
  if (!tray || !engine) return
  const s = engine.getStatus()
  const phones = s.phones + (remote?.getStatus().count ?? 0)
  tray.setToolTip(`LeagueDraft · ${s.lcu ? 'League Client bağlı' : 'League Client bekleniyor'} · ${phones} telefon tarayıcısı bağlı`)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'QR göster', click: showWindow },
      { label: 'Otomatik kabul', type: 'checkbox', checked: s.autoAccept, click: () => engine.toggleAutoAccept() },
      { type: 'separator' },
      {
        label: 'Çıkış',
        click: () => {
          quitting = true
          app.quit()
        },
      },
    ])
  )
}

function createTray() {
  tray = new Tray(icon().resize({ width: 32, height: 32 }))
  tray.on('click', showWindow)
  refreshTray()
}

ipcMain.handle('status', status)
ipcMain.handle('toggle-auto', async () => {
  engine.toggleAutoAccept()
  return status()
})
ipcMain.handle('toggle-startup', async () => {
  const on = !app.getLoginItemSettings(startupOptions).openAtLogin
  app.setLoginItemSettings({ ...startupOptions, openAtLogin: on })
  return status()
})
ipcMain.handle('renew', async () => {
  engine.regenerateCode()
  return status()
})

ipcMain.handle('check-connection', async () => {
  const check = await engine.checkPhoneConnection()
  return { ...check, status: await status() }
})

ipcMain.handle('select-lan-address', async (_event, address) => {
  engine.selectLanAddress(address)
  return status()
})

ipcMain.handle('build-catalog', async () => (await engine.phoneApi('GET', '/api/builds/champions')).data)
ipcMain.handle('build-guide', async (_event, championId, role) => (
  await engine.phoneApi('POST', '/api/builds', { championId, role })
).data)
ipcMain.handle('favorite', async (_event, championId, value) => (
  await engine.phoneApi('POST', '/api/favorites', { championId, value })
).data)
ipcMain.handle('open-build-guide', (_event, url) => {
  if (typeof url === 'string' && /^https:\/\/op\.gg\/lol\/champions\/[a-z0-9]+\/build(?:\/(?:top|jungle|mid|adc|support))?$/.test(url)) {
    return shell.openExternal(url)
  }
})

async function useRemoteConfig(config) {
  if (changingRemote) throw new Error('İnternet bağlantı ayarları zaten değiştiriliyor.')
  changingRemote = true
  try {
    if (config) {
      if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Windows anahtarları koruyamadı.')
      const pending = remoteSettingsFile + '.tmp'
      const encrypted = await safeStorage.encryptStringAsync(JSON.stringify(config))
      fs.writeFileSync(pending, encrypted)
      fs.renameSync(pending, remoteSettingsFile)
    } else {
      fs.rmSync(remoteSettingsFile, { force: true })
    }
    remoteConfig = config
    remote.configure(config)
  } finally {
    changingRemote = false
  }
}

ipcMain.handle('remote-save', async (_event, address, hostToken) => {
  let url
  try {
    url = new URL(address)
    if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash || url.username || url.password ||
        url.origin.length > 180) throw new Error()
  } catch {
    return { ok: false, msg: 'Sunucunun HTTPS adresini gir. Örnek https://draft.ornek.com' }
  }
  const token = typeof hostToken === 'string' && hostToken.trim()
    ? hostToken.trim()
    : (remoteConfig?.origin === url.origin ? remoteConfig.hostToken : '')
  if (!/^[a-f0-9]{64}$/.test(token)) return { ok: false, msg: 'Sunucu anahtarı 64 karakter olmalı.' }
  try {
    const phoneToken = remoteConfig?.origin === url.origin ? remoteConfig.phoneToken : randomBytes(32).toString('hex')
    await useRemoteConfig({ origin: url.origin, hostToken: token, phoneToken })
    return { ok: true, status: await status() }
  } catch {
    return { ok: false, msg: 'İnternet bağlantı ayarları saklanamadı.' }
  }
})

ipcMain.handle('remote-renew', async () => {
  if (!remoteConfig) return status()
  await useRemoteConfig({ ...remoteConfig, phoneToken: randomBytes(32).toString('hex') })
  return status()
})

ipcMain.handle('remote-disable', async () => {
  await useRemoteConfig(null)
  return status()
})

app.whenReady().then(async () => {
  // Ayar dosyası kullanıcının kendi klasöründe tutulur (program klasörü yazılamayabilir)
  const dataDir = app.getPath('userData')
  fs.mkdirSync(dataDir, { recursive: true })
  process.chdir(dataDir)
  process.env.LD_APP_DIR = __dirname

  engine = require('./dist-engine/engine.js').engine
  remote = createRemoteClient(engine, push)
  remoteSettingsFile = path.join(dataDir, 'internet-pairing.bin')
  if (fs.existsSync(remoteSettingsFile)) {
    try {
      const decrypted = await safeStorage.decryptStringAsync(fs.readFileSync(remoteSettingsFile))
      remoteConfig = JSON.parse(decrypted.result)
      remote.configure(remoteConfig)
    } catch (error) {
      remoteConfig = null
      console.error('İnternet bağlantı ayarları okunamadı.', error.name)
    }
  }
  engine.onChange(() => {
    remote.publish()
    push()
  })
  engine.start().catch(console.error)

  createWindow()
  createTray()
})

app.on('before-quit', () => {
  quitting = true
  remote?.configure(null)
})
// Pencere kapansa da tepsi simgesiyle çalışmaya devam et
app.on('window-all-closed', () => {})
