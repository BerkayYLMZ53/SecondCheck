# Google Play yayını

- Uygulama adı: **SecondCheck**
- Android paket kimliği: `com.secondcheck.app`
- Önerilen kategori: Araçlar
- Kısa açıklama: İkinci el telefonları test edin, karşılaştırın ve fiyatı değerlendirin.
- Gizlilik politikası: <https://secondcheck.gen.tr/privacy.html>. Web dağıtımından sonra bağlantıyı oturum açmadan açıp doğrulayın.

## Mağaza açıklaması

SecondCheck, ikinci el telefon ve donanım satın almadan önce cihazı adım adım kontrol etmenize yardımcı olur. Model ve ilan bilgilerini karşılaştırın, ekran, dokunmatik, ses ve titreşim kontrollerini uygulayın ve kontrollere dayalı bir ekspertiz özeti oluşturun. Kasa incelemesine fotoğraf ekleyebilir, kontrol sonuçlarını ve tahmini fiyat değerlendirmesini PDF olarak paylaşabilirsiniz.

Fiyatlar referans niteliğindedir. Test sonuçları uygulamanın sunduğu kontrolleri ve kullanıcı gözlemlerini yansıtır.

## İlk sürüm

1. Expo hesabında mevcut SecondCheck projesine erişimle `npx eas-cli@latest build --platform android --profile production` komutunu çalıştırın. Bu profil imzalı AAB üretir ve EAS üzerinden Android sürüm kodunu artırır. Önceden yüklenmiş bir paket varsa önce EAS sürüm kodunu Play Console'daki son sürümle eşitleyin.
2. AAB'de hedef API'yi, 16 KB desteğini ve izin listesini doğrulayın. Android cihazda kamera, sistem fotoğraf seçici, mikrofon testi, galeriye PNG kaydı ve PDF paylaşımını deneyin.
3. Play Console’da AAB'yi test kanalına yükleyin. Uygulama simgesini, tanıtım görselini ve gerçek Android ekran görüntülerini ekleyin. İçerik derecelendirmesi, hedef kitle, reklam beyanı ve Veri Güvenliği formunu yayımlayacağınız sürüme göre doldurun.
4. Yeni kişisel geliştirici hesabında en az 12 test kullanıcısını 14 gün boyunca kesintisiz olarak kapalı teste alın ve ardından üretim erişimine başvurun.

Veri Güvenliği formunu hazırlarken cihazda kalan kamera, mikrofon ve ilan metni verileriyle ağ üzerinden iletilebilen ilan bağlantıları ve SDK verilerini kontrol edin. Web gizlilik sayfası ve uygulamadaki profil bağlantısı aynı politikayı açar.

[Play Console test koşulları](https://support.google.com/googleplay/android-developer/answer/14151465) · [Google Play hedef API](https://developer.android.com/google/play/requirements/target-sdk) · [Expo Android gönderimi](https://docs.expo.dev/submit/android/)
