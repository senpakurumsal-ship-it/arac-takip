# Şenpa Panel — Devir & İşletme Rehberi

Araç takip uygulaması. Bu belge; uygulamanın nasıl çalıştığını, nasıl güncelleneceğini,
nerede ne olduğunu ve devirde nelerin teslim edileceğini açıklar.

> ⚠️ **Gizli bilgiler bu dosyada YOK** (bu repo herkese açık). Telegram bot token'ı,
> uygulama şifresi gibi sırlar Google tarafında (Script Properties) saklanır — yerleri aşağıda.

---

## 1. Adresler

| Ne | Adres |
|---|---|
| Uygulama (canlı) | https://senpakurumsal-ship-it.github.io/arac-takip/ |
| Gün sonu / form sayfası | https://senpakurumsal-ship-it.github.io/arac-takip/form.html |
| Kaynak kod (GitHub) | https://github.com/senpakurumsal-ship-it/arac-takip |
| Backend API (Apps Script /exec) | `https://script.google.com/macros/s/AKfycbzJCYFTYDLr4t06ZewVj5j0dbim4LShcd7zMPVorboEPxq9XUeQboeFvgc71tC8Pu32/exec` |

---

## 2. Mimari

- **Frontend:** `index.html` — tek dosyalık uygulama (HTML+CSS+JS, PWA). GitHub Pages'te yayınlanır.
- **Backend:** `kod.gs` — Google Apps Script. Google Sheets'e veri okur/yazar, Drive'a foto yükler, Telegram bot, şifre/ayar saklar.
- **Form:** `form.html` — şoförlerin doldurduğu gün sonu raporu + Mesajlar'dan oluşturulan özel formlar.
- **PWA:** `manifest.webmanifest`, `sw.js`, `icon-192.png`, `icon-512.png`.
- **Veri deposu:** Apps Script'e bağlı bir **Google E-Tablo** (Sheets). Sayfalar: `Araclar`, `Islemler`,
  `Kullanicilar`, `Kullanim`, `TgState`, `Formlar`, `FormCevaplari`.
- **Foto deposu:** Google Drive → "Şenpa Panel" klasörü (işlem tipine göre alt klasörler + "Çöp Kutusu").

Veri her cihazda **ortaktır** (buluttadır); localStorage sadece hız için önbellektir. Buluta
yazılamayan kayıt cihazda sıraya alınır, bağlantı gelince kendiliğinden gönderilir.

### Güvenlik nasıl çalışıyor?
- Şifreyi **sunucu** kontrol eder (`giris`) ve 12 saatlik oturum anahtarı verir. Veri okuyan/yazan her
  istek bu anahtarı ister; anahtarsız istek `{"error":"yetki"}` alır.
- Şifre değişince bütün eski oturumlar düşer. 15 dakikada 15 yanlış denemeden sonra giriş geçici kapanır.
- Şoför linkleri kişiye özel imzalıdır (`?u=…&k=…`). Kullanıcı silinince linki de çalışmaz.
- **`index.html` ve `form.html` herkese açıktır:** içlerine asla şifre, anahtar veya gerçek araç/kişi verisi yazma.

---

## 3. Güncelleme nasıl yapılır?

### a) Arayüz değişikliği (`index.html` / `form.html`)
```
git add .
git commit -m "açıklama"
git push
```
GitHub Pages **otomatik** yayınlar (~1-2 dk). Ayrı işlem gerekmez.

Her değişiklikte uygulama içindeki **Kullanım Kılavuzu** da (`index.html` → `kilavuz-modal`) aynı commit'te güncellenir.

### b) Backend değişikliği (`kod.gs`)  ⚠️ ÖNEMLİ TUZAK
`git push` backend'i CANLIYA ALMAZ. Apps Script'e ayrıca deploy gerekir:
```
clasp push -f
clasp deploy -i AKfycbzJCYFTYDLr4t06ZewVj5j0dbim4LShcd7zMPVorboEPxq9XUeQboeFvgc71tC8Pu32 --description "vXX: ..."
```
> `clasp deploy` (parametresiz) YENİ bir URL oluşturur ve uygulama eski URL'de kalır.
>
> Apps Script'te birden çok etkin dağıtım var ve hepsi herkese açık. Yayında **hepsini** yeni sürüme geçir, yoksa eski kod o adreslerde çalışmaya devam eder.
> **Mutlaka `-i <deploymentId>` ile MEVCUT deployment'ı güncelle** ki `/exec` adresi sabit kalsın.
> `.clasp.json` içindeki `scriptId` ile clasp script'e bağlıdır. Şu an canlı sürüm: **@26**.

---

## 4. Google tarafı (Apps Script ayarları)

Apps Script editöründe **Project Settings → Script Properties** altında saklanır:

| Anahtar | Ne |
|---|---|
| `TELEGRAM_TOKEN` | Telegram bot token'ı (gizli) |
| `TELEGRAM_ADMIN` | Yönetici Telegram ID'si — arıza bildirimleri buraya gider |
| `APP_SIFRE_HASH` | Uygulama giriş şifresinin SHA-256 hash'i (düz şifre saklanmaz) |
| `GEMINI_KEY` | Gemini API anahtarı (Ayarlar'dan girilir, girişten sonra cihazlara gider) |
| `OTURUM_ANAHTARI` | Oturum ve form linki imzası (otomatik). Silinirse herkes yeniden giriş yapar, eski linkler ölür |
| `SEMA_SURUM`, `TG_WEBHOOK_SURUM`, `TG_LAST_UPDATE` | Otomatik; elle değiştirme |

**Tetikleyiciler (Triggers):** `gunSonuMesajGonder` → Pazar hariç her gün **17:00** otomatik form gönderir.
İlk kurulumda Apps Script'te `tetikleyiciKur()` bir kez çalıştırılır. Webhook ilk girişte kendiliğinden kurulur.

---

## 5. Şifre

- Değiştirmek için: **Ayarlar → Şifre Değiştir** (mevcut şifre sorulur, en az 8 karakter). Diğer cihazlar yeniden giriş yapar.
- **Unutulursa:** Apps Script editöründe `sifreSifirla()` çalıştır; geçici şifre yürütme günlüğünde yazar.

---

## 6. Telegram bot

- Şoför bota **`/start`** yazınca kendi Telegram ID'sini öğrenir → bu ID **Kullanıcılar**'a girilir.
- Her akşam 17:00'de (Pazar hariç) kayıtlı şoförlere gün sonu form linki gider.
- Arıza bildirimleri yöneticiye (ADMIN) anlık düşer.
- Token/admin **Ayarlar → Telegram** bölümünden de güncellenebilir.

---

## 7. AI Asistan (Gemini)

- Fatura/makbuz okuma + araç verisi soru-cevap için Google **Gemini** kullanılır (`gemini-2.5-flash`).
- API anahtarı **Ayarlar → Bağlantı Ayarları → Gemini API Anahtarı**'ndan girilir, sunucuda saklanır.
- **ÜCRETSİZ kullanım için:** anahtar, **faturalandırması OLMAYAN** bir Google projesinden üretilmeli
  (https://aistudio.google.com/apikey → "Create API key in new project"). Faturalı projede üretilen
  anahtar "prepayment credits depleted" hatası verir.

---

## 8. Yedekleme

- **Ayarlar → 📦 ZIP İndir:** tüm veriler (Excel — çok sayfalı) + fotoğraflar + `ayarlar.txt` (şifre ve anahtar içermez).
- **Ayarlar → Dışa Aktar (Yedek):** veriyi JSON metin olarak.
- Asıl veri zaten Google Sheets'te güvende; bunlar ek yedektir.

---

## 9. Devirde teslim edilecek erişimler

1. **GitHub** hesabı/erişimi: `senpakurumsal-ship-it` (repo + GitHub Pages sahibi)
2. **Google hesabı**: Apps Script + bağlı Google Sheets + Drive klasörünün sahibi
   (Script Properties'teki token/şifre bu hesaptan görülür/değiştirilir)
3. **Telegram bot**: BotFather'daki bot sahipliği (token sıfırlama için)
4. **Gemini API**: Google AI Studio anahtarı (faturasız proje önerilir)
5. Yerelde geliştirme için: `clasp` kurulu + Google hesabıyla `clasp login` yapılmış makine

---

## 10. Bilinen / opsiyonel işler

- Sigorta/kasko prim tutarları (maliyet) çoğu kayıtta boş — belgelerde prim yok, sadece muayene ücretleri var.
- Bir araçta eski poliçe etiketleri (manuel temizlenebilir, kritik değil).
- Eski repo geçmişi 2026-12-23'te temizlendi; yedeği hesap sahibinin bilgisayarında.
- `Islemler.pasif`: personel bildiriminin pasife alındığı tarih. Dolu olanlar Hatırlatmalar'da "Pasif bildirimler" altında durur, kayıt silinmez.

---

*Son güncelleme: 2026-12-23. Canlı backend sürümü @26.*
