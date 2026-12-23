/**
 * ARAÇ TAKİP — Google Apps Script Backend (Telegram)
 * ---------------------------------------------------
 * Telegram bot token ve yönetici ID'si Script Properties'te saklanır:
 *   TELEGRAM_TOKEN, TELEGRAM_ADMIN
 * Uygulamada Ayarlar > Telegram > Kaydet ile de yazılabilir (telegramAyar action).
 *
 * KURULUM (bir kez):
 *  1) Ayarlar > Telegram'a token + yönetici ID gir, Kaydet.
 *  2) Apps Script editöründe tetikleyiciKur() fonksiyonunu bir kez çalıştır.
 *  (Telegram webhook'u ilk girişte kendiliğinden kurulur.)
 *
 * GÜVENLİK:
 *  - Uygulama şifresi SUNUCUDA kontrol edilir. Doğru şifre, süreli bir oturum anahtarı alır;
 *    veri okuyan/yazan her istek bu anahtarı göndermek zorundadır (body.oturum).
 *  - Şoför linkleri kişiye özel imzalıdır (?u=<telegramId>&k=<imza>).
 *  - Şifre unutulursa: Apps Script editöründe sifreSifirla() çalıştır, yeni şifre günlükte yazar.
 */

function getSS() { return SpreadsheetApp.getActiveSpreadsheet(); }

// Gün sonu web formunun adresi (GitHub Pages)
var FORM_URL = 'https://senpakurumsal-ship-it.github.io/arac-takip/form.html';

// Yayındaki web uygulamasının sabit adresi (webhook buraya bağlanır)
var EXEC_URL = 'https://script.google.com/macros/s/AKfycbzJCYFTYDLr4t06ZewVj5j0dbim4LShcd7zMPVorboEPxq9XUeQboeFvgc71tC8Pu32/exec';

// Sayfa/sütun yapısı değişince artır: sheetKur() bir kez daha çalışır
var SEMA_SURUM = '26';
var OTURUM_SURE_MS = 12 * 60 * 60 * 1000;  // 12 saat
var GIRIS_HATA_SINIRI = 15;                // 15 dakikada en fazla bu kadar yanlış şifre
var SIFRE_EN_AZ = 8;

// ================= GÜVENLİK =================
function sha256Hex(metin) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(metin), Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}
function gizliAnahtar() {
  var p = PropertiesService.getScriptProperties();
  var k = p.getProperty('OTURUM_ANAHTARI');
  if (k) return k;
  return kilitli(function () {
    var mevcut = p.getProperty('OTURUM_ANAHTARI');
    if (mevcut) return mevcut;
    var yeni = Utilities.getUuid() + Utilities.getUuid();
    p.setProperty('OTURUM_ANAHTARI', yeni);
    return yeni;
  });
}
function imzala(metin) {
  var ham = Utilities.computeHmacSha256Signature(String(metin), gizliAnahtar(), Utilities.Charset.UTF_8);
  return Utilities.base64EncodeWebSafe(ham).replace(/=+$/, '');
}
// Karşılaştırma süresi içerikten bağımsız olsun
function esitMi(a, b) {
  a = String(a || ''); b = String(b || '');
  if (!a || a.length !== b.length) return false;
  var fark = 0;
  for (var i = 0; i < a.length; i++) fark |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return fark === 0;
}
// Aynı anda gelen yazmalar birbirinin satırını ezmesin
function kilitli(fn) {
  var kilit = LockService.getScriptLock();
  kilit.waitLock(25000);
  try {
    var sonuc = fn();
    SpreadsheetApp.flush();
    return sonuc;
  } finally { kilit.releaseLock(); }
}

// Oturum anahtarı şifreye bağlıdır: şifre değişince eski oturumların hepsi düşer
function oturumImzasi(bitis) { return imzala('oturum|' + bitis + '|' + tgProp('APP_SIFRE_HASH')); }
function oturumUret() {
  var bitis = Date.now() + OTURUM_SURE_MS;
  return { oturum: bitis + '.' + oturumImzasi(bitis), bitis: bitis };
}
function oturumGecerli(anahtar) {
  var par = String(anahtar || '').split('.');
  if (par.length !== 2 || !/^\d+$/.test(par[0])) return false;
  if (Number(par[0]) < Date.now()) return false;
  return esitMi(par[1], oturumImzasi(par[0]));
}
// Döner: '' (doğru) | 'cok_deneme' | 'sifre_tanimsiz' | 'sifre_yanlis'
function sifreKontrol(sifre) {
  var onbellek = CacheService.getScriptCache();
  var hata = Number(onbellek.get('GIRIS_HATA') || '0');
  if (hata >= GIRIS_HATA_SINIRI) return 'cok_deneme';
  var kayitli = tgProp('APP_SIFRE_HASH');
  if (!kayitli) return 'sifre_tanimsiz';
  if (esitMi(sha256Hex(sifre || ''), kayitli)) return '';
  onbellek.put('GIRIS_HATA', String(hata + 1), 900);
  return 'sifre_yanlis';
}
function girisYap(sifre) {
  var hata = sifreKontrol(sifre);
  if (hata) return { error: hata };
  CacheService.getScriptCache().remove('GIRIS_HATA');
  if (TG_TOKEN() && tgProp('TG_WEBHOOK_SURUM') !== '2') { try { telegramWebhookKur(); } catch (e) {} }
  var o = oturumUret();
  return { ok: true, oturum: o.oturum, bitis: o.bitis };
}
function sifreDegistir(eski, yeni) {
  var hata = sifreKontrol(eski);
  if (hata) return { error: hata };
  if (String(yeni || '').length < SIFRE_EN_AZ) return { error: 'sifre_kisa' };
  PropertiesService.getScriptProperties().setProperty('APP_SIFRE_HASH', sha256Hex(yeni));
  var o = oturumUret();
  return { ok: true, oturum: o.oturum, bitis: o.bitis };
}
// Şifre unutulursa editörden elle çalıştırılır; geçici şifre yürütme günlüğünde görünür
function sifreSifirla() {
  var gecici = Utilities.getUuid().replace(/-/g, '').slice(0, 12);
  PropertiesService.getScriptProperties().setProperty('APP_SIFRE_HASH', sha256Hex(gecici));
  CacheService.getScriptCache().remove('GIRIS_HATA');
  Logger.log('Yeni geçici şifre: ' + gecici + '  (girişten sonra Ayarlar > Şifre Değiştir ile değiştir)');
}

// Şoför linki: kişinin Telegram ID'si + bizim imzamız. Kullanıcı silinince linki de ölür.
function formLinki(telegramId, formId) {
  return FORM_URL + '?' + (formId ? 'form=' + encodeURIComponent(formId) + '&' : '') +
    'u=' + encodeURIComponent(telegramId) + '&k=' + formImzasi(telegramId);
}
function formImzasi(telegramId) { return imzala('form|' + telegramId).slice(0, 24); }
function formKullanicisi(u, k) {
  if (!u || !esitMi(k, formImzasi(u))) return null;
  return tgKullaniciByTgId(u);
}
// Şifresiz sayfadan gelen metin: HTML ve tablo formülü olarak çalışamasın
function temizMetin(v, enFazla) {
  var m = String(v === null || v === undefined ? '' : v).replace(/[<>]/g, '').trim().slice(0, enFazla || 1000);
  return /^[=+\-@]/.test(m) ? "'" + m : m;
}
function htmlKacis(v) {
  return String(v || '').replace(/^'/, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
function adSoyad(k) { return k ? (k.ad + ' ' + (k.soyad || '')).trim() : ''; }

// --- Telegram ayarları (Script Properties) ---
function tgProp(k) { return PropertiesService.getScriptProperties().getProperty(k) || ''; }
function TG_TOKEN() { return tgProp('TELEGRAM_TOKEN'); }
function TG_ADMIN() { return tgProp('TELEGRAM_ADMIN'); }
function telegramAyarKaydet(token, admin) {
  var p = PropertiesService.getScriptProperties();
  if (admin) p.setProperty('TELEGRAM_ADMIN', String(admin).trim());
  if (token) {
    p.setProperty('TELEGRAM_TOKEN', String(token).trim());
    p.deleteProperty('TG_WEBHOOK_SURUM');
    try { telegramWebhookKur(); } catch (e) {}
  }
  return { ok: true, tokenVar: !!TG_TOKEN(), admin: TG_ADMIN() };
}

// sheetKur() yavaştır; yapı değişmedikçe tekrar çalıştırma
function semaGarantile() {
  if (tgProp('SEMA_SURUM') === SEMA_SURUM) return;
  kilitli(sheetKur);
  PropertiesService.getScriptProperties().setProperty('SEMA_SURUM', SEMA_SURUM);
}

function sheetKur() {
  var ss = getSS();
  if (!ss.getSheetByName('Araclar')) {
    var s = ss.insertSheet('Araclar');
    s.appendRow(['id','plaka','model','yil','km','tip','kullanici','telefon','not','anaFoto','grup','takip','lastik','satis']);
  }
  if (!ss.getSheetByName('Islemler')) {
    var s = ss.insertSheet('Islemler');
    s.appendRow(['id','aracId','tur','tarih','bitis','km','maliyet','sonrakiKm','sonrakiTarih','detay','not','fotolar']);
  }
  if (!ss.getSheetByName('Kullanicilar')) {
    var s = ss.insertSheet('Kullanicilar');
    s.appendRow(['id','ad','soyad','telefon','unvan','telegramId']);
  }
  if (!ss.getSheetByName('TgState')) {
    var s = ss.insertSheet('TgState');
    s.appendRow(['chatId','durum','aracId','ad','guncelleme']);
  }
  if (!ss.getSheetByName('Kullanim')) {
    var s = ss.insertSheet('Kullanim');
    s.appendRow(['id','tarih','aracId','kullaniciAd','telegramId','km']);
  }
  sutunGarantile(ss.getSheetByName('Araclar'), ['grup','takip','lastik','satis']);
  sutunGarantile(ss.getSheetByName('Kullanicilar'), ['telegramId']);
  sutunGarantile(ss.getSheetByName('Islemler'), ['litre','lastikler','litreFiyat','pasif']);
  if (!ss.getSheetByName('Formlar')) {
    var sf = ss.insertSheet('Formlar');
    sf.appendRow(['id','baslik','aciklama','sorular','olusturuldu']);
  }
  if (!ss.getSheetByName('FormCevaplari')) {
    var sfc = ss.insertSheet('FormCevaplari');
    sfc.appendRow(['id','formId','tarih','cevaplar','gonderenId','gonderenAd']);
  }
}

function sutunGarantile(sheet, sutunlar) {
  if (!sheet) return;
  var son = sheet.getLastColumn();
  var header = sheet.getRange(1, 1, 1, son).getValues()[0];
  sutunlar.forEach(function (s) {
    if (header.indexOf(s) === -1) {
      son++;
      sheet.getRange(1, son).setValue(s);
      header.push(s);
    }
  });
}

// GET: sadece şifresiz form sayfasının ihtiyacı olanlar. Uygulama verisi buradan ASLA verilmez.
function doGet(e) {
  semaGarantile();
  var p = e.parameter;
  if (p.action === 'getForm') {
    var form = tabloOku('Formlar').filter(function (f) { return f.id === p.id; })[0];
    return jsonOut({ form: form ? { id: form.id, baslik: form.baslik, aciklama: form.aciklama, sorular: form.sorular } : null });
  }
  if (p.action === 'formVeri') {
    var ben = formKullanicisi(p.u, p.k);
    if (!ben) return jsonOut({ error: 'link_gecersiz' });
    return jsonOut({
      araclar: aktifAraclar().map(function (a) { return { id: a.id, plaka: a.plaka, model: a.model }; }),
      kullanicilar: tabloOku('Kullanicilar').map(function (k) { return { id: k.id, ad: adSoyad(k), ben: k.id === ben.id }; })
    });
  }
  return jsonOut({ error: 'yetki' });
}

function doPost(e) {
  var body;
  try { body = JSON.parse(e.postData.contents); } catch (err) { return jsonOut({ error: 'gecersiz json' }); }

  // Telegram webhook: yalnız adresinde bizim gizli parametremiz varsa kabul et
  if (body.update_id !== undefined) {
    if (!esitMi((e.parameter || {}).tg, webhookImzasi())) return jsonOut({ ok: true });
    semaGarantile();
    return telegramWebhook(body);
  }

  // --- Oturum gerektirmeyenler ---
  if (body.action === 'giris') return jsonOut(girisYap(body.sifre));
  if (body.action === 'gunSonuKaydet') { semaGarantile(); return jsonOut(gunSonuKaydet(body)); }
  if (body.action === 'saveFormCevap') { semaGarantile(); return jsonOut(saveFormCevap(body)); }

  // --- Buradan sonrası giriş yapmış kullanıcı ister ---
  if (!oturumGecerli(body.oturum)) return jsonOut({ error: 'yetki' });
  semaGarantile();
  try { return jsonOut(oturumluIslem(body)); }
  catch (err2) { return jsonOut({ error: String(err2) }); }
}

function oturumluIslem(body) {
  function kaydet(sayfa) { return kilitli(function () { satirKaydet(sayfa, body.data); return { ok: true }; }); }
  function sil(sayfa) { return kilitli(function () { satirSil(sayfa, body.id); return { ok: true }; }); }
  switch (body.action) {
    case 'getAll':
      return {
        araclar: tabloOku('Araclar'), islemler: tabloOku('Islemler'), kullanicilar: tabloOku('Kullanicilar'),
        kullanim: tabloOku('Kullanim'), formlar: tabloOku('Formlar'), ayarlar: { gemini: tgProp('GEMINI_KEY') }
      };
    case 'getFormCevaplari':
      return { cevaplar: tabloOku('FormCevaplari').filter(function (c) { return !body.formId || c.formId === body.formId; }) };
    case 'saveArac':         return kaydet('Araclar');
    case 'deleteArac':       return sil('Araclar');
    case 'saveIslem':        return kaydet('Islemler');
    case 'deleteIslem':      return sil('Islemler');
    case 'saveKullanici':    return kaydet('Kullanicilar');
    case 'deleteKullanici':  return sil('Kullanicilar');
    case 'saveKullanim':     return kaydet('Kullanim');
    case 'saveForm':         return kilitli(function () { return saveForm(body.data); });
    case 'deleteForm':       return sil('Formlar');
    case 'uploadPhoto':      return uploadPhoto(body.base64, body.mimeType, body.fileName, body.folder);
    case 'fotoBase64':       return fotoBase64Getir(body.url);
    case 'deletePhoto':      return deletePhoto(body.url);
    case 'moveToTrash':      return moveToTrashFolder(body.url);
    case 'restoreFromTrash': return restoreFromTrash(body.url, body.folder);
    case 'sifreDegistir':    return sifreDegistir(body.eski, body.yeni);
    case 'geminiAyar':
      PropertiesService.getScriptProperties().setProperty('GEMINI_KEY', String(body.key || '').trim());
      return { ok: true };
    case 'telegramAyar':     return telegramAyarKaydet(body.token, body.admin);
    case 'telegramTest':     return telegramTest();
    case 'topluMesaj':       return topluMesajGonder(body.idler, body.mesaj);
    case 'gunSonuGonder':    return gunSonuFormGonder(body.idler);
    case 'formGonder':       return formLinkGonder(body.formId, body.baslik, body.idler);
  }
  return { error: 'bilinmeyen action' };
}

function jsonOut(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function tabloOku(sheetName) {
  var ss = getSS();
  var s = ss.getSheetByName(sheetName);
  if (!s) { sheetKur(); s = ss.getSheetByName(sheetName); }
  var dilim = ss.getSpreadsheetTimeZone();
  var values = s.getDataRange().getValues();
  if (values.length < 2) return [];
  var headers = values[0];
  var out = [];
  for (var i = 1; i < values.length; i++) {
    var obj = {};
    for (var j = 0; j < headers.length; j++) {
      var v = values[i][j];
      if (headers[j] === 'fotolar' || headers[j] === 'lastikler' || headers[j] === 'sorular' || headers[j] === 'cevaplar') {
        try { obj[headers[j]] = v ? JSON.parse(v) : []; } catch (e2) { obj[headers[j]] = []; }
      } else if (headers[j] === 'takip' || headers[j] === 'lastik' || headers[j] === 'satis') {
        try { obj[headers[j]] = v ? JSON.parse(v) : {}; } catch (e3) { obj[headers[j]] = {}; }
      } else if (v instanceof Date) {
        obj[headers[j]] = Utilities.formatDate(v, dilim, 'yyyy-MM-dd');
      } else {
        obj[headers[j]] = (v === null || v === undefined) ? '' : String(v);
      }
    }
    if (obj.id) out.push(obj);
  }
  return out;
}

function satirKaydet(sheetName, data) {
  var s = getSS().getSheetByName(sheetName);
  var values = s.getDataRange().getValues();
  var headers = values[0];
  var satir = headers.map(function(h) {
    if (h === 'fotolar') return JSON.stringify(data.fotolar || []);
    if (h === 'takip') return JSON.stringify(data.takip || {});
    if (h === 'lastik') return JSON.stringify(data.lastik || {});
    if (h === 'satis') return JSON.stringify(data.satis || {});
    if (h === 'lastikler') return JSON.stringify(data.lastikler || []);
    if (h === 'sorular') return typeof data.sorular === 'string' ? data.sorular : JSON.stringify(data.sorular || []);
    if (h === 'cevaplar') return typeof data.cevaplar === 'string' ? data.cevaplar : JSON.stringify(data.cevaplar || {});
    return data[h] !== undefined && data[h] !== null ? data[h] : '';
  });
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]) === String(data.id)) {
      s.getRange(i + 1, 1, 1, headers.length).setValues([satir]);
      return;
    }
  }
  s.appendRow(satir);
}

function satirSil(sheetName, id) {
  var s = getSS().getSheetByName(sheetName);
  var values = s.getDataRange().getValues();
  for (var i = values.length - 1; i >= 1; i--) {
    if (String(values[i][0]) === String(id)) s.deleteRow(i + 1);
  }
}

// ================= DRIVE =================
function getOrCreateBelgeFolder() {
  var name = 'Şenpa Panel';
  var folders = DriveApp.getFoldersByName(name);
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(name);
}
function getOrCreateSubFolder(subName) {
  var parent = getOrCreateBelgeFolder();
  var folders = parent.getFoldersByName(subName);
  return folders.hasNext() ? folders.next() : parent.createFolder(subName);
}

// Fotoğrafı "Şenpa Panel/Çöp Kutusu" klasörüne taşır (silinebilir ama kurtarılabilir)
function moveToTrashFolder(url) {
  try {
    var m = String(url || '').match(/[-\w]{25,}/);
    if (!m) return { error: 'id bulunamadi' };
    var file = DriveApp.getFileById(m[0]);
    var copKlasor = getOrCreateSubFolder('Çöp Kutusu');
    // Eski klasörlerden çıkar, çöpe taşı
    var parents = file.getParents();
    while (parents.hasNext()) {
      var p = parents.next();
      if (p.getId() !== copKlasor.getId()) {
        try { p.removeFile(file); } catch(e) {}
      }
    }
    copKlasor.addFile(file);
    return { ok: true };
  } catch(e) { return { error: e.toString() }; }
}

// Drive dosyasını Çöp Kutusu'ndan çıkarıp belirtilen klasöre geri taşır
function restoreFromTrash(url, folderName) {
  try {
    var m = String(url || '').match(/[-\w]{25,}/);
    if (!m) return { error: 'id bulunamadi' };
    var file = DriveApp.getFileById(m[0]);
    var hedef = folderName ? getOrCreateSubFolder(folderName) : getOrCreateBelgeFolder();
    // Mevcut tüm klasörlerden çıkar
    var parents = file.getParents();
    while (parents.hasNext()) {
      try { parents.next().removeFile(file); } catch(e) {}
    }
    hedef.addFile(file);
    return { ok: true };
  } catch(e) { return { error: e.toString() }; }
}

// Drive'dan kalıcı olarak sil (Drive çöpüne gider, 30 günde otomatik temizlenir)
function deletePhoto(url) {
  try {
    var m = String(url || '').match(/[-\w]{25,}/);
    if (!m) return { error: 'id bulunamadi' };
    DriveApp.getFileById(m[0]).setTrashed(true);
    return { ok: true };
  } catch(e) { return { error: e.toString() }; }
}
// Drive fotoğrafını base64 olarak döndürür (PC'ye Aktar ZIP için; tarayıcı CORS'u aşar)
function fotoBase64Getir(url) {
  try {
    var m = String(url || '').match(/[-\w]{25,}/);
    if (!m) return { error: 'id bulunamadi' };
    var blob = DriveApp.getFileById(m[0]).getBlob();
    return { base64: Utilities.base64Encode(blob.getBytes()), mimeType: blob.getContentType() };
  } catch(e) { return { error: e.toString() }; }
}
function uploadPhoto(base64, mimeType, fileName, folderName) {
  try {
    var clean = base64.replace(/^data:[^;]+;base64,/, '');
    var bytes = Utilities.base64Decode(clean);
    var blob = Utilities.newBlob(bytes, mimeType || 'image/jpeg', fileName || ('belge_' + Date.now()));
    var folder = folderName ? getOrCreateSubFolder(folderName) : getOrCreateBelgeFolder();
    var file = folder.createFile(blob);
    file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW);
    return { url: 'https://drive.google.com/thumbnail?id=' + file.getId() + '&sz=w1000', id: file.getId() };
  } catch(e) { return { error: e.toString() }; }
}

// ================= TELEGRAM =================
function tgApi(method, payload) {
  return UrlFetchApp.fetch('https://api.telegram.org/bot' + TG_TOKEN() + '/' + method, {
    method: 'post', contentType: 'application/json',
    payload: JSON.stringify(payload), muteHttpExceptions: true
  });
}
function tgGonder(chatId, metin, inlineKeyboard) {
  var payload = { chat_id: chatId, text: metin, parse_mode: 'HTML' };
  if (inlineKeyboard) payload.reply_markup = { inline_keyboard: inlineKeyboard };
  return tgApi('sendMessage', payload);
}
function tgCallbackCevap(callbackId) {
  try { tgApi('answerCallbackQuery', { callback_query_id: callbackId }); } catch(e){}
}

// Webhook'u web uygulamasına bağlar. Adresteki gizli "tg" parametresi, mesajın gerçekten
// Telegram'dan geldiğini gösterir (Apps Script istek başlıklarını okuyamadığı için adreste).
function webhookImzasi() { return imzala('telegram-webhook').slice(0, 32); }
function telegramWebhookKur() {
  var r = tgApi('setWebhook', { url: EXEC_URL + '?tg=' + webhookImzasi() });
  var tamam = false;
  try { tamam = !!JSON.parse(r.getContentText()).ok; } catch (e) {}
  if (tamam) PropertiesService.getScriptProperties().setProperty('TG_WEBHOOK_SURUM', '2');
  Logger.log(r.getContentText());
  return tamam;
}

function telegramTest() {
  if (!TG_TOKEN()) return { error: 'Bot token tanımlı değil. Önce Ayarlar > Telegram > Kaydet.' };
  if (!TG_ADMIN()) return { error: 'Yönetici ID tanımlı değil.' };
  var r = tgGonder(TG_ADMIN(), '✅ Senpa Araç Takip botu aktif!');
  try { var j = JSON.parse(r.getContentText()); return j.ok ? { ok: true } : { error: r.getContentText() }; }
  catch(e) { return { error: r.getContentText() }; }
}

function topluMesajGonder(idler, mesaj) {
  if (!TG_TOKEN()) return { error: 'Bot token tanımlı değil.' };
  if (!mesaj) return { error: 'Mesaj boş.' };
  var basarili = 0, basarisiz = 0;
  (idler || []).forEach(function(id) {
    if (!id) { basarisiz++; return; }
    try {
      var r = tgGonder(id, mesaj);
      var j = JSON.parse(r.getContentText());
      if (j.ok) basarili++; else basarisiz++;
    } catch(e) { basarisiz++; }
  });
  return { ok: true, basarili: basarili, basarisiz: basarisiz, toplam: (idler||[]).length };
}

// Gün sonu formu — tetikleyici çağırır (link gönderir; in-chat değil, güvenilir)
function gunSonuMesajGonder() {
  sheetKur();
  gunSonuFormGonder(null);
}

// Telegram ID'si olan kullanıcılara gün sonu form linkini gönderir.
// idler verilirse sadece onlara; null ise herkese.
function gunSonuFormGonder(idler) {
  if (!TG_TOKEN()) return { error: 'Bot token tanımlı değil.' };
  var kullanicilar = tabloOku('Kullanicilar');
  var n = 0, hedef = 0;
  kullanicilar.forEach(function(k) {
    if (!k.telegramId) return;
    if (idler && idler.length && idler.indexOf(String(k.telegramId)) < 0) return;
    hedef++;
    var link = formLinki(k.telegramId);
    var r = tgGonder(k.telegramId,
      '🚗 <b>Gün Sonu Raporu</b>\nMerhaba ' + htmlKacis(k.ad) + '! Bugünün raporunu doldurmak için tıkla:',
      [[ { text: '📝 Formu Doldur', url: link } ]]);
    try { if (JSON.parse(r.getContentText()).ok) n++; } catch(e){}
  });
  return { ok: true, gonderilen: n, hedef: hedef };
}

// Web formundan gelen gün sonu verisini işler. Kim olduğu imzalı linkten, adlar tablodan
// gelir; sayfanın gönderdiği isim/ID bilgisine güvenilmez.
function gunSonuKaydet(d) {
  try {
    var gonderen = formKullanicisi(d.u, d.k);
    if (!gonderen) return { error: 'link_gecersiz' };
    if (d.kullandi === false) return { ok: true };
    var arac = aracBul(d.aracId);
    if (!arac) return { error: 'Araç bulunamadı' };
    if (satildi(arac)) return { error: 'Bu araç satıldı, listeden başka araç seçin' };
    // Gerçek sürücü: formda seçilen "kullanan"; yoksa link sahibi
    var surucu = tabloOku('Kullanicilar').filter(function (k) { return k.id === d.kullananId; })[0] || gonderen;
    var ad = adSoyad(surucu);
    var bugun = Utilities.formatDate(new Date(), 'Europe/Istanbul', 'yyyy-MM-dd');
    var temizKm = String(d.km || '').replace(/[^0-9]/g, '').slice(0, 7);
    var ariza = d.arizaVar ? temizMetin(d.arizaDetay, 1000) : '';
    kilitli(function () {
      if (temizKm) kmGuncelle(arac.id, temizKm);
      satirKaydet('Kullanim', { id: 'kl_' + Date.now(), tarih: bugun, aracId: arac.id, kullaniciAd: ad, telegramId: surucu.telegramId, km: temizKm });
      if (ariza) satirKaydet('Islemler', { id: 'frm_' + Date.now(), aracId: arac.id, tur: 'Arıza Bildirimi', tarih: bugun, detay: ariza, not: 'Form · Bildiren: ' + ad });
    });
    if (ariza && TG_ADMIN()) tgGonder(TG_ADMIN(), '⚠️ <b>' + htmlKacis(ad || 'Bir şoför') + '</b> arıza bildirdi\n🚗 ' + htmlKacis(arac.plaka + ' ' + (arac.model || '')) + '\n📝 ' + htmlKacis(ariza));
    return { ok: true };
  } catch(e) { return { error: e.toString() }; }
}

// --- TgState (sohbet adım takibi) ---
function tgStateOku(chatId) {
  var s = getSS().getSheetByName('TgState');
  var v = s.getDataRange().getValues();
  for (var i = 1; i < v.length; i++) {
    if (String(v[i][0]) === String(chatId)) return { row: i + 1, durum: v[i][1], aracId: v[i][2], ad: v[i][3] };
  }
  return null;
}
function tgStateYaz(chatId, durum, aracId, ad) {
  var s = getSS().getSheetByName('TgState');
  var v = s.getDataRange().getValues();
  for (var i = 1; i < v.length; i++) {
    if (String(v[i][0]) === String(chatId)) { s.getRange(i + 1, 1, 1, 5).setValues([[chatId, durum, aracId || '', ad || '', new Date()]]); return; }
  }
  s.appendRow([chatId, durum, aracId || '', ad || '', new Date()]);
}
function tgStateTemizle(chatId) {
  var st = tgStateOku(chatId);
  if (st) getSS().getSheetByName('TgState').getRange(st.row, 2, 1, 3).setValues([['', '', '']]);
}

function tgKullaniciByTgId(tgId) {
  var ks = tabloOku('Kullanicilar');
  for (var i = 0; i < ks.length; i++) { if (String(ks[i].telegramId) === String(tgId)) return ks[i]; }
  return null;
}
// Satılan araç silinmez: satis = {tarih, fiyat, alici}. Şoföre araç olarak sunulmaz.
function satildi(a) { return !!(a && a.satis && a.satis.tarih); }
function aktifAraclar() { return tabloOku('Araclar').filter(function (a) { return !satildi(a); }); }

function aracBul(aracId) {
  var araclar = tabloOku('Araclar');
  for (var i = 0; i < araclar.length; i++) { if (String(araclar[i].id) === String(aracId)) return araclar[i]; }
  return null;
}

function telegramWebhook(update) {
  try {
    // Tekilleştirme: Apps Script POST'a 302 döndürdüğü için Telegram aynı
    // güncellemeyi tekrar gönderebilir. İşlenmiş update_id'yi atla (mükerrer mesaj olmasın).
    var props = PropertiesService.getScriptProperties();
    var son = Number(props.getProperty('TG_LAST_UPDATE') || '0');
    if (update.update_id) {
      if (update.update_id <= son) return jsonOut({ ok: true, skip: true });
      props.setProperty('TG_LAST_UPDATE', String(update.update_id));
    }
    if (update.callback_query) {
      var cq = update.callback_query;
      tgCallbackCevap(cq.id);
      tgCallbackIsle(cq.message.chat.id, cq.data || '', cq.from);
    } else if (update.message) {
      tgMesajIsle(update.message.chat.id, update.message.text || '', update.message.from);
    }
  } catch(err) {}
  return jsonOut({ ok: true });
}

function tgCallbackIsle(chatId, data, from) {
  var k = tgKullaniciByTgId(chatId);
  var ad = k ? (k.ad + ' ' + (k.soyad || '')).trim() : (from && from.first_name || '');

  if (data === 'gun:hayir') {
    tgStateTemizle(chatId);
    tgGonder(chatId, 'Tamam, iyi günler! 👋');
    return;
  }
  if (data === 'gun:evet') {
    var araclar = aktifAraclar();
    if (!araclar.length) { tgGonder(chatId, 'Kayıtlı araç bulunamadı.'); return; }
    var klavye = araclar.map(function(a) { return [{ text: a.plaka + ' · ' + (a.model || ''), callback_data: 'arac:' + a.id }]; });
    tgStateYaz(chatId, 'arac_bekleniyor', '', ad);
    tgGonder(chatId, 'Hangi aracı kullandınız?', klavye);
    return;
  }
  if (data.indexOf('arac:') === 0) {
    var aracId = data.slice(5);
    var a = aracBul(aracId);
    if (satildi(a)) { tgGonder(chatId, a.plaka + ' satıldı. Lütfen listeden başka araç seçin.'); return; }
    tgStateYaz(chatId, 'km_bekleniyor', aracId, ad);
    tgGonder(chatId, (a ? a.plaka : 'Araç') + ' seçildi.\n📏 Güncel KM kaç? (sadece sayı yazın)');
    return;
  }
  if (data === 'ariza:yok') {
    tgStateTemizle(chatId);
    tgGonder(chatId, 'Teşekkürler, kaydedildi. İyi günler! 👋');
    return;
  }
  if (data === 'ariza:var') {
    var st = tgStateOku(chatId);
    tgStateYaz(chatId, 'ariza_detay', st ? st.aracId : '', ad);
    tgGonder(chatId, '⚠️ Arızayı / durumu kısaca yazın:');
    return;
  }
}

function tgMesajIsle(chatId, metin, from) {
  var st = tgStateOku(chatId);
  if ((metin || '').trim().toLowerCase() === '/start' || (!st || !st.durum)) {
    if ((metin || '').trim().toLowerCase() === '/start') {
      var k = tgKullaniciByTgId(chatId);
      var msg = '👋 Merhaba!\n\n<b>Telegram ID:</b> <code>' + chatId + '</code>\n\n';
      msg += k ? '✅ Kaydiniz mevcut. Gun sonu formunu otomatik alacaksiniz.' : 'Bu ID-yi yoneticinize iletin; sisteme eklendikten sonra gun sonu formunu alirsiniz.';
      tgGonder(chatId, msg);
      return;
    }
    tgGonder(chatId, 'Merhaba! Gün sonu raporu için akşam göndereceğim mesajı bekleyin. 🚗');
    return;
  }
  if (st.durum === 'km_bekleniyor') {
    var sayi = (String(metin).match(/\d[\d.,]*/) || [''])[0].replace(/[.,]/g, '');
    if (!sayi) { tgGonder(chatId, 'Lütfen sadece sayı yazın. Örn: 142000'); return; }
    kmGuncelle(st.aracId, sayi);
    tgStateYaz(chatId, 'ariza_secimi', st.aracId, st.ad);
    tgGonder(chatId, '✅ Kaydedildi: ' + sayi + ' km\n\nArıza / durum var mı?',
      [[ { text: 'Sorun Yok ✅', callback_data: 'ariza:yok' }, { text: 'Arıza Var ⚠️', callback_data: 'ariza:var' } ]]);
    return;
  }
  if (st.durum === 'ariza_detay') {
    var a = aracBul(st.aracId);
    var bugun = Utilities.formatDate(new Date(), Session.getScriptTimeZone() || 'Europe/Istanbul', 'yyyy-MM-dd');
    satirKaydet('Islemler', {
      id: 'tg_' + Date.now(),
      aracId: st.aracId,
      tur: 'Arıza Bildirimi',
      tarih: bugun,
      detay: temizMetin(metin, 1000),
      not: 'Telegram · Bildiren: ' + (st.ad || '')
    });
    tgStateTemizle(chatId);
    tgGonder(chatId, '✅ Arıza bildiriminiz iletildi. Teşekkürler!');
    if (TG_ADMIN()) {
      tgGonder(TG_ADMIN(), '⚠️ <b>' + htmlKacis(st.ad || 'Bir şoför') + '</b> arıza bildirdi\n🚗 ' + htmlKacis(a ? (a.plaka + ' ' + (a.model || '')) : st.aracId) + '\n📝 ' + htmlKacis(metin));
    }
    return;
  }
  if (st.durum === 'ariza_secimi' || st.durum === 'arac_bekleniyor') {
    tgGonder(chatId, 'Lütfen yukarıdaki butonlardan seçim yapın.');
    return;
  }
}

function kmGuncelle(aracId, yeniKm) {
  var s = getSS().getSheetByName('Araclar');
  var values = s.getDataRange().getValues();
  var headers = values[0];
  var kmCol = headers.indexOf('km');
  for (var i = 1; i < values.length; i++) {
    if (String(values[i][0]) === String(aracId)) { s.getRange(i + 1, kmCol + 1).setValue(yeniKm); return; }
  }
}

function tetikleyiciKur() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    var f = t.getHandlerFunction();
    if (f === 'gunSonuMesajGonder' || f === 'haftalikKmSor') ScriptApp.deleteTrigger(t);
  });
  // Pazar hariç her gün 17:00
  var gunler = [
    ScriptApp.WeekDay.MONDAY, ScriptApp.WeekDay.TUESDAY, ScriptApp.WeekDay.WEDNESDAY,
    ScriptApp.WeekDay.THURSDAY, ScriptApp.WeekDay.FRIDAY, ScriptApp.WeekDay.SATURDAY
  ];
  gunler.forEach(function(g) {
    ScriptApp.newTrigger('gunSonuMesajGonder').timeBased().onWeekDay(g).atHour(17).create();
  });
}

// ================= FORMLAR =================
function saveForm(data) {
  if (data.sorular && typeof data.sorular !== 'string') data.sorular = JSON.stringify(data.sorular);
  satirKaydet('Formlar', data);
  return { ok: true };
}

// Şifresiz form sayfasından gelir: yalnız var olan formun soruları, temizlenmiş olarak yazılır.
function saveFormCevap(d) {
  try {
    var form = tabloOku('Formlar').filter(function (f) { return f.id === d.formId; })[0];
    if (!form) return { error: 'Form bulunamadı' };
    var gonderen = formKullanicisi(d.u, d.k);   // linki elden alan kişi için null
    var gelen = d.cevaplar || {}, cevaplar = {};
    (form.sorular || []).forEach(function (s) { cevaplar[s.id] = temizMetin(gelen[s.id], 1000).replace(/^'/, ''); });
    kilitli(function () {
      satirKaydet('FormCevaplari', {
        id: 'fc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        formId: form.id,
        tarih: Utilities.formatDate(new Date(), 'Europe/Istanbul', 'yyyy-MM-dd'),
        cevaplar: JSON.stringify(cevaplar),
        gonderenId: gonderen ? gonderen.telegramId : '',
        gonderenAd: adSoyad(gonderen)
      });
    });
    if (TG_TOKEN() && TG_ADMIN()) {
      try { tgGonder(TG_ADMIN(), '📋 <b>' + htmlKacis(form.baslik) + '</b> formu dolduruldu\n👤 ' + htmlKacis(adSoyad(gonderen) || 'Bilinmiyor')); } catch (e) {}
    }
    return { ok: true };
  } catch (e2) { return { error: e2.toString() }; }
}

// Özel formu kişiye özel link ile gönderir (her kullanıcıya ?u=<telegramId> eklenir
// ki cevapta kimin doldurduğu bilinsin). idler verilirse sadece onlara, null ise herkese.
function formLinkGonder(formId, baslik, idler) {
  if (!TG_TOKEN()) return { error: 'Bot token tanımlı değil.' };
  if (!formId) return { error: 'Form id eksik.' };
  var kullanicilar = tabloOku('Kullanicilar');
  var n = 0, hedef = 0;
  kullanicilar.forEach(function(k) {
    if (!k.telegramId) return;
    if (idler && idler.length && idler.indexOf(String(k.telegramId)) < 0) return;
    hedef++;
    var link = formLinki(k.telegramId, formId);
    var r = tgGonder(k.telegramId,
      '📋 <b>' + htmlKacis(baslik || 'Form') + '</b>\nMerhaba ' + htmlKacis(k.ad) + '! Aşağıdaki formu doldurmanızı rica ederiz:',
      [[ { text: '📝 Formu Doldur', url: link } ]]);
    try { if (JSON.parse(r.getContentText()).ok) n++; } catch(e){}
  });
  return { ok: true, gonderilen: n, hedef: hedef };
}

// NOT: Eski otomatik km-sorma entegrasyonu kaldırıldı; artık Telegram kullanılıyor.
// Gerekirse git geçmişindeki önceki kod.gs sürümünden geri alınabilir.
