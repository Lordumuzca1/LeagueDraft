# LeagueDraft 0.3.0 kurulum ve erişim rehberi

| Nereden bağlanacaksın? | Ne gerekiyor? | Windows uygulamasındaki sekme |
| --- | --- | --- |
| Evde, telefon ve bilgisayar aynı yerel ağda | Windows kurulumu ve telefonun tarayıcısı | **Aynı Wi‑Fi** |
| Dışarıda, mobil veride veya farklı bir Wi‑Fi’da | Windows kurulumu, telefonun tarayıcısı ve bir HTTPS bağlantı sunucusu | **İnternet** |

## Güvenlik ve hesap erişimi

LeagueDraft telefonunda Riot giriş ekranı açmaz veya Riot şifreni istemez. Windows uygulaması, eşleştirilen bilgisayarda giriş yapılmış League Client oturumuyla çalışır. Sadece uygulamanın internet adresini bilen biri, geçerli telefon eşleştirmesi olmadan profilini göremez veya komut gönderemez. Bir kişinin kendi bilgisayarına ait QR kodu, başka bir bilgisayara erişim vermez.

**QR kodunu ve ilk eşleştirme bağlantısını şifre gibi sakla.** Bu bilgiye sahip biri, bağlantı kurabildiği sürece eşleşmiş bilgisayardaki aktif hesabın profilini görebilir. LeagueDraft’ın sunduğu işlemleri de yapabilir. Bunlara maç kabulü ve reddi, ban, seçim ve rün uygulama dahildir. Bilgisayarda hesap değişecekse veya cihaz ortak kullanılıyorsa önce ilgili eşleştirme kodlarını yenile.

- **Aynı Wi‑Fi** bağlantısı yerel HTTP kullanır. Ev ağı gibi güvendiğin bir ağda kullan. Ortak veya misafir ağında bağlantıyı açma. Modemde `8765` portunu internete yönlendirme.
- **İnternet** bağlantısında telefon ve Windows uygulaması HTTPS üzerinden sunucuna bağlanır. Sunucu, aktardığı profil ve maç verisini ve komutları görebilir. Kendi yönettiğin veya güvendiğin bir sunucu kullan. Sunucu anahtarını yalnızca barındırma paneline ve Windows uygulamasına gir.
- Telefon kaybolursa, QR paylaşılırsa veya tanımadığın bir bağlantı görürsen Windows uygulamasında ilgili sekmeye geç ve **Kodu yenile**’ye bas. O sekmedeki mevcut telefon eşleşmeleri iptal olur. Uzaktan erişimi kapatmak için **İnternet bağlantı ayarları → Bağlantıyı kaldır** seçeneğini kullan.
- Sunucu anahtarı açığa çıkarsa sunucunun `LD_RELAY_HOST_TOKEN` değerini değiştir, sunucuyu yeniden başlat ve yeni anahtarı Windows uygulamasına kaydet. Ardından **İnternet** sekmesindeki **Kodu yenile** düğmesiyle telefonları yeniden eşleştir.

Bu kontroller geliştirme ortamında sınandı. Bağımsız bir güvenlik denetimi yapılmadı. Riot, üçüncü taraf uygulamalar için League Client API’ye resmi destek vermiyor. [Riot League Client API belgeleri](https://developer.riotgames.com/docs/lol#league-client-api)

## 1. Windows’a kur

1. Saatin yanındaki bildirim alanında eski LeagueDraft açıksa simgesine sağ tıkla ve **Çıkış**’ı seç. Simge gizliyse yukarı oku aç. Pencerenin sağ üstündeki **X**, uygulamayı bildirim alanına küçültür.
2. `LeagueDraft Setup 0.3.0.exe` dosyasını aç ve kurulum adımlarını tamamla. Bu sürüm imzasızdır. Elindeki dosyanın bu proje için hazırlanan kurulum dosyası olduğunu doğrula.
3. League of Legends istemcisini aç ve kendi hesabına normal şekilde giriş yap. Ardından Windows Başlat menüsünden **LeagueDraft**’ı aç. Uygulamada **League Client bağlı** durumunu bekle.
4. Bilgisayarın açık ve uyanık kalmalı. League Client ve LeagueDraft açık kaldığı sürece LeagueDraft penceresini bildirim alanına küçültebilirsin.

## 2. Evde, aynı Wi‑Fi veya yerel ağda bağlan

1. Telefonu ev Wi‑Fi ağına bağla. Bilgisayar aynı modeme Ethernet kablosuyla bağlı olabilir.
2. LeagueDraft’ta **Aynı Wi‑Fi** sekmesini aç. Telefonun normal kamera uygulamasıyla QR kodu okut ve görünen bağlantıya dokun. Sayfa Safari, Chrome veya telefonunun varsayılan tarayıcısında açılır.
3. Telefonda **PC ve oyun bağlı** yazısını gör. Windows uygulamasında bağlı telefon sayısı artar. **PC bağlı, oyun bekleniyor** görürsen telefon eşleşmiştir. Windows’ta League Client’ı açıp giriş yap.
4. Yerel QR kodu LeagueDraft her açıldığında değişir. **Eşleştirme gerekli** yazısını görürsen yeni QR’ı okut.

Bağlantı açılmazsa aşağıdaki kontrolleri sırayla yap.

- Windows uygulamasında **Bağlantıyı kontrol et** düğmesine bas. Birden fazla ağ adresi görünüyorsa telefonunla aynı ağdaki adresi seç.
- Telefonun misafir Wi‑Fi’da olmadığını ve iki cihazın aynı modem üzerinden bağlandığını kontrol et.
- Windows’ta LeagueDraft **Telefon sunucusu başlatılamadı** diyorsa bildirim alanında eski bir örneğin açık olup olmadığına bak. Eski örnek aynı bağlantı noktasını kullanıyorsa **Çıkış** ile kapat ve güncel sürümü yeniden aç.
- Güvendiğin ev ağında Windows’un ağ profili **Özel** olabilir. Gerekirse **Windows Güvenliği → Güvenlik duvarı ve ağ koruması → Bir uygulamaya güvenlik duvarı üzerinden izin ver** menüsünden yalnızca LeagueDraft’a **Özel** ağ izni ver. Güvenlik duvarını açık tut. [Microsoft güvenlik duvarı rehberi](https://support.microsoft.com/tr-tr/windows/security/windows-security/firewall-and-network-protection-in-the-windows-security-app)
- QR yanlış ağ adresini gösteriyorsa bilgisayarda tarayıcıya `http://localhost:8765/pair` yaz. Bilgisayarın ev ağındaki adresini gösteren QR’ı okut.

## 3. Wi‑Fi dışında, mobil veriden veya başka bir ağdan bağlan

Bu yöntem telefona ek uygulama kurmadan çalışır. Bilgisayarda internet bağlantısı gerekir. Aşağıdaki sunucu kurulumu tek seferliktir. Kendi HTTPS sunucun varsa [kendi sunucunda kurulum adımlarını](relay/README.md#kendi-sunucun) kullanabilirsin.

### A. Bağlantı sunucusu dosyalarını GitHub’a koy

1. `LeagueDraft-Internet-Sunucusu.zip` paketini bir klasöre çıkart. Bu paket yalnızca bağlantı sunucusunun çalışması için gerekli dosyaları içerir.
2. GitHub Desktop’ı aç ve GitHub hesabınla giriş yap. **File → New repository** seçip örneğin `leaguedraft-internet` adlı bir depo oluştur.
3. GitHub Desktop’ta **Repository → Show in Explorer** seç. ZIP’ten çıkan dosyaları ve `relay` klasörünü bu deponun içine kopyala. Deponun ilk seviyesinde `package.json`, `package-lock.json`, `phone.html`, `build-ui.js`, `build-ui.css`, `icon.png` ve `relay` klasörü görünmeli. Ardından GitHub Desktop’taki **Commit** düğmesine bas.
4. **Publish repository** düğmesine bas. **Keep this code private** seçili kalsın ve yayımlamayı tamamla. Anahtarları veya eşleştirme bağlantılarını depoya ekleme. [GitHub Desktop rehberi](https://docs.github.com/en/desktop/overview/creating-your-first-repository-using-github-desktop)

### B. Render’da HTTPS sunucusunu aç

1. Windows’ta PowerShell’i aç ve aşağıdaki komutu çalıştır. Ekrana çıkan 64 karakter senin **sunucu anahtarın**. Bu komut bilgisayarında Node.js kurulu olmasını gerektirir.

   ```powershell
   node -p "require('node:crypto').randomBytes(32).toString('hex')"
   ```

2. Render hesabına giriş yap. **New → Web Service** seç ve az önceki GitHub deposunu bağla. Ortam olarak **Node** seç. **Root Directory** alanını boş bırak. [Render Web Service rehberi](https://render.com/docs/web-services)
3. Ayarları aşağıdaki gibi gir. Sunucu örneği sayısını **1** olarak bırak.

   | Render alanı | Değer |
   | --- | --- |
   | Build Command | `npm ci --omit=dev` |
   | Start Command | `npm run relay` |
   | Environment Variable adı | `LD_RELAY_HOST_TOKEN` |
   | Environment Variable değeri | PowerShell’de ürettiğin sunucu anahtarı |

4. Planı seç ve servisi oluştur. Yayın tamamlandığında Render’ın gösterdiği `https://….onrender.com` adresini kopyala. Ücretsiz plan uykuya geçebilir. Maç beklerken kullanacaksan bağlantıyı sıraya girmeden önce kontrol et. [Render ortam değişkenleri](https://render.com/docs/configure-environment-variables) · [Render ücretsiz plan sınırları](https://render.com/docs/free)

### C. Windows ve telefonu eşleştir

1. Windows’ta LeagueDraft’ı aç. **İnternet → İnternet bağlantı ayarları** bölümüne gir.
2. **HTTPS sunucu adresi** alanına Render adresini, **Sunucu anahtarı** alanına Render’a girdiğin aynı anahtarı yaz. **Bağlan**’a bas.
3. **İnternet** sekmesinde QR göründüğünde telefonun kamerasıyla okut. Açılan sayfayı aynı tarayıcıda yer imlerine ekle. Tarayıcı eşleştirmeyi saklar. Windows uygulaması yeniden başlatıldığında internet QR’ı geçerliliğini korur. Yeni tarayıcıda, gizli sekmede veya tarayıcı verileri silinirse QR’ı yeniden okut.
4. Telefonun Wi‑Fi’sini kapat ve mobil veriyi aç. Yer imindeki sayfayı yeniden aç. **PC ve oyun bağlı** görünüyorsa bağlantıyı doğruladın. Evden çıkmadan önce bu testi yap.

### İnternet bağlantısı açılmazsa

| Belirti | Kontrol |
| --- | --- |
| Yerel QR mobil veride açılmıyor | Windows’ta **İnternet** sekmesine geç ve o sekmenin QR kodunu okut. |
| Sunucu bekleniyor | Render servisinin çalıştığını, doğru HTTPS adresini girdiğini ve anahtarın iki tarafta aynı olduğunu kontrol et. |
| Sayfa açıldı, bilgisayar bekleniyor | Evdeki bilgisayar uykuya geçmiş olabilir veya LeagueDraft sunucuya bağlı olmayabilir. Windows’ta **İnternet** sekmesinin QR gösterdiğini kontrol et. |
| Eşleştirme gerekli | En güncel internet QR kodunu aynı telefon tarayıcısında okut. **Kodu yenile** düğmesi önceki bağlantıyı iptal eder. |
| Maç uyarısı ekran kapalıyken gelmiyor | Maç uyarısı tarayıcı sayfasında görünür. Maçı beklerken sayfayı ön planda tut. |

İnternet eşleştirmesi Windows ve tarayıcı arasında HTTPS ile test edildi. Herkese açık bir sunucu üzerinde fiziksel telefonla yapılan mobil veri testi henüz tamamlanmadı.
