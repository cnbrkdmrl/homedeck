# HomeDeck

Boştaki bir tableti ya da eski bir telefonu sürekli açık bir ev sunucusu ekranına çeviren, sıfır bağımlılıklı (Node 20+) panel hub'ı. SSE ile canlı veri, eski WebView'larda çalışan sade JS arayüz, sürükle-bırak yerleşim editörü, Docker ile kurulum.

[English](README.md) | **Türkçe**

> Arayüz Türkçedir.

## Ekran görüntüleri

Demo modunda alındı (örnek veri, gerçek hesap yok). Varsayılan düzende on sayfa var; altısı gösteriliyor.

<p>
<img src="docs/screenshots/home.png" alt="Home page: clock, weather, FX, AI quotas, modem" width="49%"> <img src="docs/screenshots/markets.png" alt="Markets page: FX, crypto, gold, Hacker News, world clocks" width="49%">
</p>
<p>
<img src="docs/screenshots/ai-webhook.png" alt="AI sessions, webhook values and notifications" width="49%"> <img src="docs/screenshots/smart-home.png" alt="Smart-home devices via Home Assistant" width="49%">
</p>
<p>
<img src="docs/screenshots/calendar.png" alt="Calendar, next event and hourly forecast" width="49%"> <img src="docs/screenshots/server.png" alt="Server page: health summary, service checks and Docker" width="49%">
</p>

## Özellikler

- **Makineler:** her makinede çalışan küçük agent CPU, RAM, diskler, ağ, sıcaklık, (varsa) GPU ve pil bilgisini gönderir (macOS / Linux / Windows).
- **Servis kontrolü:** listelediğin adreslerin / TCP portlarının ayakta olup olmadığı ve yanıt süresi (`SERVICES`), gecikme grafiğiyle.
- **Çalan şarkı:** macOS'ta Apple Music ve Spotify için şarkı bilgisi ve ⏮ ⏯ ⏭ düğmeleri (agent'ta opt-in).
- **Gece kısma:** ekran zamanlanmış kararır, dokununca uyanır; vektör ikonlar, adlı sayfa çubuğu (`PAGEBAR=dots` ile noktalar).
- **Ekrandan izin onayı:** Claude Code izin isteklerini ekrandan onayla ya da reddet, seçenekli sorularını cevapla (opt-in, onay için PIN).
- **Çekirdek başına CPU çubukları, aylık takvim, rozetler ve LCARS teması** (`THEME=lcars`); yeni widget'ları düzenleyicinin kataloğundan ekle.
- **Ayarlar ve temalar:** sağ alttaki durum çipine dokunup cihaz başına tema seç: Varsayılan, LCARS, OLED siyah, Terminal, Gün batımı. `THEME=` hub varsayılanını belirler.
- **Onaylar widget'ı:** bekleyen tüm izin istekleri ve Claude soruları; ayrıntı, seçenekler ve bekleme süresiyle (katalogdan ekle).
- **Web siteleri widget'ı:** `SERVICES` içindeki adresler için ayakta mı, 24 saatlik ayakta kalma, SSL sertifikasına kalan gün ve durumun süresi (örn. `Sitem=https://ornek.com`); kayıt 7 gün tutulur.
- **Geçmiş grafikleri:** CPU, RAM, disk, sıcaklık ve ağ; 1 saat, 6 saat, 24 saat ya da 7 gün, yeniden başlatmada kaybolmaz.
- **Kota hızı:** kota halkasında eşit hız işareti ve sıfırlanma tahmini; dinlenen oturumlar tek satırda toplanır, her oturumda bağlam doluluğu görünür.
- **Sağlık özeti:** yük, disk, bellek, sıcaklık, konteyner ve makine durumu tek bakışta.
- **Docker** konteyner listesi (salt okunur socket proxy), **sistem** metrikleri, **modem** trafik sayacı (UPnP/IGD).
- **Hava, güneş/ay, hava kalitesi** (Open-Meteo, anahtarsız); **takvim** ve **akıllı ev cihazları** Home Assistant üzerinden (salt okunur).
- **Piyasa:** döviz, kripto, altın (Türk kaynakları + PAXG), Hacker News. Hepsi anahtarsız herkese açık API; kapatmak için `MARKET=off`.
- **AI araçları:** Claude Code oturum kancaları (çalışıyor / bekliyor / boşta) ve AI kota çubukları.
- **Gitea paneli** (son commit'ler + CI) ve **webhook** (`POST /api/push`): kendi script'lerinden ekrana değer/bildirim gönder.
- **Smart Stack**, sıradaki etkinlik, dünya saatleri, kelime saati ve iPhone tarzı **yerleşim editörü**.
- **Ağ kilidi:** izleyici ve veri girişi için ayrı izin listeleri, makine başına token.

## Hızlı başlangıç

```bash
npm start            # http://localhost:8787
```

macOS/Windows'ta sistem metrikleri ve Docker **simüle** edilir ("demo" etiketi). Linux'ta gerçek veri gelir. Demo anahtarları: `DEMO_SESSIONS=1`, `DEMO_QUOTAS=1`, `DEMO_CALENDAR=1`, `DEMO_HA=1`, `DEMO_MODEM=1`.

## Docker ile kurulum

```bash
cp .env.example .env     # SERVER_TOKEN, VIEWER_IP, EDIT_PIN ... doldur
docker compose up -d --build
```

Ekran cihazında `http://<sunucu-ip>:8787` aç. Compose hub'ı, salt okunur `docker-socket-proxy`'yi ve sunucunun kendi agent'ını (`agent-server`) çalıştırır.

## Ayarlar

Tüm ayarlar ortam değişkenidir: [`.env.example`](.env.example) ve [`docker-compose.yml`](docker-compose.yml). Başlıcalar: `SERVER_TOKEN` (zorunlu), `VIEWER_IP` (ekran cihazının sabit IP'si; arayüzü yalnız o görür), `EDIT_PIN` (boşsa düzenleme kapalı), `EXTRA_AGENT_TOKENS` (`,laptop:token,desktop:token`), `VIEWER_EXTRA`, `WEATHER_CITY/LAT/LON`, `HA_URL/HA_TOKEN`, `GITEA_URL/GITEA_REPOS/GITEA_TOKEN`, `SERVICES` (`Ad=http://host:port,Ad2=tcp://host:22`), `MODEM_UPNP`, `PUSH_TOKEN`, `ACCESS_TOKEN` (LAN dışına açacaksan zorunlu).

## Makine ekleme

```bash
./agent/install-macos.sh http://<sunucu-ip>:8787 <TOKEN> laptop "Laptop"
```

```powershell
powershell -ExecutionPolicy Bypass -File .\install-windows.ps1 -Hub http://<sunucu-ip>:8787 -Token <TOKEN> -HostId desktop -Label "Desktop"
```

`laptop:<TOKEN>` değerini `EXTRA_AGENT_TOKENS`'a ekle. Windows güncelleme: [`agent/WINDOWS-UPDATE.txt`](agent/WINDOWS-UPDATE.txt).

## Webhook

```bash
curl -X POST http://<sunucu-ip>:8787/api/push \
  -H "Authorization: Bearer <TOKEN>" -H "Content-Type: application/json" \
  -d '{"id":"yedek","label":"Yedek","value":"OK","sub":"2 dk önce","level":"ok"}'
```

Değerler `id`'ye göre tutulur; bildirimler `ttl` dakika sonra düşer (varsayılan 60).

## Claude Code kancaları ve kota

`node hooks/install-hooks.mjs --dry-run` ile önce ne yapacağını gör, sonra `node hooks/install-hooks.mjs` ile kur. Makinede agent kurulu olmalı. Claude kotası için OAuth yöntemi **resmi olmayan, belgelenmemiş** bir uç nokta kullanır; varsayılan **kapalı**. Açmadan önce `agent/claude-usage.mjs` içindeki notları oku.

### Ekrandan izin onayı (opt-in)

Claude Code bir izin penceresi açtığında (ör. `Bash: npm test`) ekranın üstünde bir kart çıkar: **Reddet** (tek dokunuş) ya da **İzin ver** (PIN ister). Karar Claude Code'a iletilir; terminaldeki pencere de çalışır, hangisi önce cevaplanırsa o geçerli olur. Kurulum: `node hooks/install-hooks.mjs --approvals`.

- **İki taraf da açık olmalı:** makinede `--approvals` ile kurulum, hub'da `EDIT_PIN` ve `AGENT_TOKENS` tanımlı (yoksa hub onayları kapalı tutar; `APPROVALS=off` ile elle kapatılır). Makine tarafını kapatmak için `agent.config.json`'a `"approvals": false` ya da `HOMEDECK_APPROVALS=0`; kaldırmak için `--uninstall`.
- **Varsayılan her zaman "sor":** hub kapalı, ağ yok, yanlış token, 90 sn doldu, iptal, herhangi bir hata → kanca karar yazmaz, Claude Code normal pencereyi gösterir. Kendiliğinden "izin ver" diyen bir yol yok.
- **PIN:** "İzin ver" `EDIT_PIN` ister (5 yanlışta 1 dk kilit, düzenleme PIN'iyle ortak). "Reddet" PIN istemez. Doğru PIN 2 dk bellekte tutulur. Tahmin edilmesi zor bir PIN seç.
- **Ne gönderilir:** araç adı, proje klasörü adı ve kısa tek satır özet; `token=`, `password`, `Bearer …`, `sk-…` gibi sırlar `•••` ile gizlenir, dosya içeriği gitmez. `HOMEDECK_APPROVAL_DETAIL=0` yalnız araç adını gönderir.
- **Claude'un soruları (AskUserQuestion):** Claude seçenekli soru sorunca kart soruyu ve seçenekleri gösterir; dokunarak cevaplarsın (çok sorulu ise sırayla). Cevap için PIN gerekir (PIN bellekteyse tek dokunuş). **Terminalde cevapla** düğmesi kararı normal pencereye bırakır. Ekrandan yalnız seçenek sıra numarası gider; cevap metnini kanca kendi elindeki özgün seçeneklerden alır, ekrandan serbest metin Claude'a hiç ulaşmaz. Yalnız tek seçimli sorular desteklenir; çok seçimli, "Diğer" (serbest metin) ya da anlaşılmayan biçimler normal pencerede kalır.
- En çok 20 bekleyen istek; bir makine başkasının isteğini göremez; "her zaman izin ver" yoktur.

## Geçmiş grafikleri

Hub CPU, RAM, disk, sıcaklık ve ağ hızını kaydeder: son 24 saat dakikalık, son 7 gün 10 dakikalık ortalamalarla. Kayıt `DATA_DIR/history.json` dosyasında durur (yeniden başlatmada kaybolmaz; 2 dk'da bir ve kapanırken yazılır). Widget ayarları: makine, ölçü, süre (1 saat / 6 saat / 24 saat / 7 gün). **Widget'a dokununca süre sırayla değişir.** Veri olmayan aralıklar grafikte kopuk görünür. `GET /api/history?host=hub&metrics=cpu,ram&range=24h`.

## Çalan şarkı (macOS: Apple Music / Spotify)

"Müzik" sayfası şarkıyı gösterir ve ⏮ ⏯ ⏭ düğmeleriyle uygulamayı kontrol eder. macOS agent'ı Müzik ve Spotify masaüstünü AppleScript ile okur; hesap ya da anahtar gerekmez. Açmak için `~/.homedeck-agent/agent.config.json` dosyasına `"media": true` ekleyip agent'ı yeniden başlat; macOS ilk seferde Otomasyon izni sorar. Agent kapalı bir müzik uygulamasını açmaz. Telefon uygulamaları, YouTube Music ve tarayıcı oynatıcıları desteklenmez.

## Gece kısma

Varsayılan olarak 23:00–07:00 arası ekran kararır (parlaklık 0,35); dokununca 45 sn uyanır. Başka aralık için `DIM=22:30-06:30`, kapatmak için `DIM=off`, parlaklık için `DIM_LEVEL=0.2` (0,1–1). Adrese `?nodim` eklersen o sekmede kısma kapanır.

## Yerleşim editörü

Widget'a ~0,5 sn basılı tut, PIN'i gir; sürükle, dokun-boyutlandır, `＋ Widget` ile ekle, `−` ile kaldır. Değişiklikler otomatik kaydedilir (`data/backups` içinde son 10 yedek). `?profile=ad` ile cihaz başına ayrı düzen. Varsayılan düzen: [`config/layout.json`](config/layout.json).

## Güvenlik

İzleyici ve veri girişi listeleri ayrıdır; diğer adresler `403` alır. `docker.sock` yalnız salt okunur proxy'den erişilir. Sırlar hub ortamında kalır, ekrana gitmez. PIN zayıf bir korumadır: HomeDeck'i LAN/VPN içinde tut; başka yere açacaksan `ACCESS_TOKEN` ayarla.

## Lisans

[MIT](LICENSE). Kota yöntemi [PhoneBox](https://github.com/ersinkoc/phonebox)'tan (MIT) uyarlanmıştır.
