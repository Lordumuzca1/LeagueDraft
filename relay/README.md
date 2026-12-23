# LeagueDraft internet sunucusu

Bu servis Windows uygulaması ile telefonun tarayıcısını birbirine bağlar. Evdeki bilgisayar HTTPS bağlantısını kendisi başlatır. Telefona ek uygulama kurmadan ve ev modeminde port açmadan çalışır. Her servis örneği bir Windows bilgisayarı içindir.

## Render üzerinde kurulum

1. LeagueDraft kaynak klasörünü erişimin olan bir GitHub deposuna yükle. Depo kökünde `package.json` ve `relay` klasörü bulunmalı.
2. PowerShell’de aşağıdaki komutla bir sunucu anahtarı üret. Anahtarı yalnızca Render ayarına ve kendi LeagueDraft uygulamana gir.

   ```powershell
   node -p "require('node:crypto').randomBytes(32).toString('hex')"
   ```

3. Render’da **New → Web Service** seçip depoyu bağla. Çalışma ortamını **Node** olarak seç. **Build Command** alanına `npm ci --omit=dev`, **Start Command** alanına `npm run relay` yaz. [Render Web Service rehberi](https://render.com/docs/web-services)
4. **Environment** bölümüne `LD_RELAY_HOST_TOKEN` ekle ve ürettiğin anahtarı değer olarak gir. Servisi tek örnek olarak çalıştır. Tamamlandığında `https://…onrender.com` adresini kopyala. Özel alan adı kullanırsan `LD_RELAY_ORIGIN` değerini o alan adının HTTPS adresiyle değiştir. [Render ortam değişkenleri](https://render.com/docs/environment-variables)
5. Windows’ta LeagueDraft → **İnternet** bölümüne bu adresi ve aynı anahtarı gir. QR açıldığında telefonunla okut. Wi-Fi’yi kapatıp mobil veriden sayfayı tekrar açarak dene.

Ücretsiz servis uykuya geçebilir. Maç daveti süresi kısa olduğu için bağlantıyı maça girmeden önce kontrol et. [Render ücretsiz plan sınırları](https://render.com/docs/free)

## Kendi sunucun

Sunucuda depo kökünden `npm ci --omit=dev` çalıştır. `LD_RELAY_HOST_TOKEN` ve `LD_RELAY_ORIGIN` ortam değişkenlerini ayarlayıp `npm run relay` komutuyla servisi başlat. Varsayılan olarak `127.0.0.1:8080` üzerinde dinler. Caddy’de aşağıdaki yapılandırmayı kendi alan adınla kullanabilirsin. Alan adı internet sunucuna yönelmeli.

```caddyfile
draft.ornek.com {
    reverse_proxy 127.0.0.1:8080
}
```

[Caddy HTTPS ve ters vekil rehberi](https://caddyserver.com/docs/quick-starts/reverse-proxy)

Sunucu maç durumunu ve telefon komutlarını aktarır. Güvendiğin bir sunucuyu kullan. Telefon eşleştirme bağlantısı kontrol yetkisi verir. Başkasıyla paylaşma. Windows uygulaması sunucu anahtarını ve internet eşleştirme kodunu Windows’un korumalı depolamasıyla saklar.
