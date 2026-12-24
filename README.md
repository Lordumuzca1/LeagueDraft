# LeagueDraft

LeagueDraft, Windows bilgisayarındaki League of Legends istemcisini telefonun tarayıcısından takip etmeni sağlar. Maçı kabul edebilir veya reddedebilir, sıran geldiğinde şampiyon seçebilir veya banlayabilir ve istemcinin önerdiği rün sayfasını uygulayabilirsin. Otomatik kabul ilk kurulumda kapalıdır.

Aynı Wi‑Fi ve mobil veri adımları, güvenlik ve sorun giderme için [ayrıntılı kurulum rehberini](KURULUM.md) aç.

## Windows ve telefon

1. `LeagueDraft Setup 0.3.0.exe` kurulum dosyasını aç. Bu paket imzasız olduğu için Windows yayımlayıcı uyarısı gösterebilir.
2. Bilgisayarda League of Legends istemcisini aç ve giriş yap. LeagueDraft’ı başlat.
3. Telefonu bilgisayarla aynı yerel ağa bağla. LeagueDraft penceresindeki QR kodu telefonun kamerasıyla okut ve çıkan bağlantıya dokun. Sayfa doğrudan telefonun tarayıcısında açılır.
4. LeagueDraft penceresini kapatırsan uygulama Windows bildirim alanında açık kalır. Tamamen kapatmak için simgesine sağ tıkla ve **Çıkış**’ı seç.

Her açılışta yeni eşleştirme kodu oluşur. **Kodu yenile** bağlı telefonların bağlantısını keser. Telefon bağlanamazsa iki cihazın aynı ağda olduğunu kontrol et. Windows bir güvenlik duvarı izni sorarsa yalnızca güvendiğin özel ağda izin ver. Uygulamanın kullandığı `8765` numaralı bağlantı noktasını yönlendiriciden internete açma.

LeagueDraft telefonda tarayıcı üzerinden kullanılır. Windows uygulamasında bağlı telefon sayısını ve yeni tarayıcı bağlantılarını görebilirsin. Maç uyarılarını görmek için telefon ekranını açık ve sayfayı ön planda tut.

QR bağlantısı çalışmazsa **Bağlantıyı kontrol et** düğmesini kullan. Birden fazla ağ adresi varsa QR için telefonla aynı ağdaki adresi seçebilirsin.

**Build rehberi** sekmesinde bir şampiyon ve rol seç. Başlangıç eşyalarını, botu ve ana dizilimleri uygulama içinde görebilirsin. Eşya adları Riot Data Dragon’dan, dizilimler OP.GG’nin halka açık rehber sayfasından alınır. Öneriler seçtiğin role göre değişir ve sitenin örneklemine bağlıdır. Şampiyon seçimindeki yıldız, favoriyi bilgisayara kaydeder ve liste başına taşır. [OP.GG şampiyon rehberleri](https://op.gg/lol/champions) · [Riot Data Dragon](https://developer.riotgames.com/docs/lol#data-dragon)

### Mobil veri veya farklı Wi-Fi

1. LeagueDraft için bir HTTPS sunucusu hazırla. Kurulum için [internet sunucusu rehberini](relay/README.md) kullan.
2. Windows uygulamasında **İnternet → İnternet bağlantı ayarları** bölümünü aç. HTTPS adresini ve sunucu anahtarını girip **Bağlan**’a bas.
3. **İnternet** sekmesindeki QR kodu telefonun kamerasıyla okut. Sayfayı yer imlerine ekle. Mobil veriyle aynı sayfayı açtığında LeagueDraft’a bağlanırsın.

Windows bilgisayarı, LeagueDraft ve League of Legends istemcisi açık kalmalı. İnternet eşleştirmesi LeagueDraft yeniden başlatıldığında korunur. **İnternet kodunu yenile** düğmesi uzaktan eşleşen telefonların erişimini kaldırır. Ev ağındaki QR kod ayrı yönetilir.

Mobil veriyle yeni Build rehberini ve favorileri kullanmak için Windows uygulamasıyla birlikte internet sunucusu dosyalarını da 0.3.0’a güncelle.

### Tailscale ile erişim

Farklı ağdayken denemek için Tailscale’i bilgisayara ve telefona kurup cihazları aynı özel Tailscale ağına ekleyebilirsin. Bilgisayarda `http://localhost:8765/pair` adresini aç. Tailscale’in bilgisayara atadığı adresi gösteren QR kartını telefondan okut. Bu proje için farklı ağdan bağlantı fiziksel cihazla henüz doğrulanmadı. [Tailscale bağlantı rehberi](https://tailscale.com/docs/how-to/connect-to-devices)

## Kaynak koddan çalıştırma

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd start
```

Kurulum dosyasını üretmek için `npm.cmd run dist` komutunu çalıştır. Dosya `dist` klasöründe oluşur. GitHub’a yüklerken uygulamanın kaynak klasörünü depo kökü olarak kullan. **Windows kurulumu** iş akışı, elle çalıştırıldığında veya `v` ile başlayan bir etiket gönderildiğinde Windows paketini indirilebilir çıktı olarak üretir.

## Riot Games

LeagueDraft, Riot Games tarafından onaylanmamıştır. Riot Games’in veya oyunlarının geliştirilmesi ya da yönetiminde resmen görev alan kişilerin görüşlerini yansıtmaz. Riot Games ve ilgili fikrî mülkiyet Riot Games, Inc.’in ticari markaları veya tescilli ticari markalarıdır.

Uygulama, Riot’un üçüncü taraf uygulamalar için resmi destek vermediği League Client API’yi (LCU) kullanır. Riot, oyunculara sunulan ürünler için Developer Portal kaydı ve incelemesi istiyor. Herkese açık sürümden önce maç kabulü, otomatik kabul ve telefon üzerinden seçim akışını ürün kaydında belirt. [League of Legends geliştirici belgeleri](https://developer.riotgames.com/docs/lol) · [Riot genel politikaları](https://developer.riotgames.com/policies/general)
