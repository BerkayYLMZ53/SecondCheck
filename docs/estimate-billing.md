# Android fiyat tahmini ve Google Play ödemeleri

Android’de **İlan Kontrolü → Analiz Et & Değerlendir** kişiselleştirilmiş sonucu hesaplar. E-posta ile bağlanan hesap başına İstanbul saatine göre takvim ayı başında 5 ücretsiz hak açılır. Aynı ürün, girilen fiyat ve kondisyon hesabın kayıtlı sonucunu getirir. Yeni sonuç önce ücretsiz haktan, ardından tekli alım bakiyesinden düşer. Pro etkinse bakiyeler kullanılmaz. Katalog fiyatları, genel ilan incelemeleri, cihaz testleri ve mevcut kayıtlı ilanların yeniden görüntülenmesi bu sayaca bağlı değildir.

## Play Console

| Ürün | Kimlik | Ayar |
| --- | --- | --- |
| Tek tahmin | `secondcheck_estimate_1` | Tek seferlik satın alma. Çoklu adet, kiralama ve ön sipariş kapalı. Her satın alma bir hak verir. |
| SecondCheck Pro | `secondcheck_pro_monthly` | `monthly` kimlikli, bir aylık otomatik yenilenen temel plan. İlk sürümde tanıtım teklifi kullanmayın. |

Fiyatları, bölgeleri ve vergi ayarlarını Play Console’dan belirleyin. Uygulama Google Play’in yerelleştirilmiş fiyatını gösterir. Play Developer API’yi etkinleştirin. Sunucu servis hesabına bu uygulama için satın alma ve abonelik verilerini okuma, doğrulama, tüketme ve onaylama yetkisi verin.

Pub/Sub için Google Play bildirimleri yayınlayabilmeli. HTTPS push aboneliğini `/api/play-notifications` adresine yönlendirin ve kimliği doğrulanmış push kullanın. Hedef kitle ve push servis hesabının e-postası Vercel’deki `SECONDCHECK_PLAY_PUSH_AUDIENCE` ve `SECONDCHECK_PLAY_PUSH_SERVICE_EMAIL` ile eşleşmeli. Tek seferlik ürün bildirimlerini de etkinleştirin. Test bildirimi başarılı olmalı.

## Sunucu ve Expo

1. Supabase’de e-posta doğrulamayı ve üretime uygun SMTP’yi kurun. Parolasız giriş e-postasında bağlantı yerine `{{ .Token }}` içeren kod şablonu kullanın.
2. `supabase/migrations/202612070001_estimate_billing.sql` dosyasını uygulayın. Anonim ve normal kullanıcılar tahmin tablolarına veya kota fonksiyonlarına doğrudan erişemez.
3. Sunucu değişkenlerini `.env.example` dosyasındaki adlarla Vercel’e ekleyin. Supabase için legacy `anon` ve `service_role` anahtarları kullanılır. Play servis hesabı JSON’u ve `service_role` anahtarı yalnızca sunucuya tanımlanır.
4. Vercel dağıtımından sonra `/estimate-account.html` hesabı silme sayfasını ve güncel gizlilik politikasını doğrulayın. Play Console’daki Veri Güvenliği ve hesap silme alanlarını hesaplı sürüme göre güncelleyin.
5. Android production EAS ortamına `EXPO_PUBLIC_ESTIMATE_API_URL=https://www.secondcheck.gen.tr/api/estimates` tanımlayın. Adres yapılandırıldığında Android fiyat tahmini hesabı açılır. Bu sürümün yeni native modülleri 1.1.0 çalışma zamanı ve yeni bir AAB gerektirir.
6. Play Console test kanalında ve lisans testçisiyle fiziksel cihazda doğrulayın. 5 yeni tahmin, tekrar görüntüleme, 6. tahminde paket ekranı, tekli alma ve harcama, satın alma yenileme, Pro, bekleyen ve iptal edilen ödeme, iade, Google Play abonelik yönetimi ve hesap silme akışlarını tamamlayın.

[Google Play Billing entegrasyonu](https://developer.android.com/google/play/billing/integrate) · [Google Play bildirimleri](https://developer.android.com/google/play/billing/rtdn-reference) · [Supabase e-posta kodu](https://supabase.com/docs/guides/auth/auth-email-passwordless)
