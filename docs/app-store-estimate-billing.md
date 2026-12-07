# iOS fiyat tahmini ve App Store ödemeleri

iOS ve Android aynı SecondCheck e-posta hesabını kullanır. Ayda 5 ücretsiz hak, tek tahmin bakiyesi ve etkin Pro erişimi aynı sunucu kaydından okunur. iOS’ta satın alma ve abonelik yönetimi App Store üzerinden yürür.

## App Store Connect

- Uygulamayı `com.secondcheck.app` paket kimliğiyle kaydedin.
- `secondcheck_estimate_1` kimlikli bir **Consumable** oluşturun. Bir satın alma bir tahmin hakkı verir.
- `secondcheck_pro_monthly` kimlikli, **1 aylık otomatik yenilenen abonelik** oluşturun. Aboneliği uygun bir gruba ekleyin. Bu sürümde Aile Paylaşımı ve promosyon teklifleri kapalı tutulur.
- Ürün adlarını, açıklamalarını, fiyatlarını ve satış bölgelerini App Store Connect’te ayarlayın. Fiyatlar uygulamada App Store’dan okunur.

## Sunucu ve derleme

1. [Ortak kota veritabanını ve e-posta girişini](estimate-billing.md#sunucu-ve-expo) kurun. Apple test satın almaları için üretimden ayrı Supabase verileri ve bir HTTPS test dağıtımı kullanın.
2. App Store Connect’ten bir In-App Purchase anahtarı oluşturun. `SECONDCHECK_APPLE_PRIVATE_KEY`, `SECONDCHECK_APPLE_KEY_ID` ve `SECONDCHECK_APPLE_ISSUER_ID` değerlerini sunucuya tanımlayın. Apple PKI’dan alınan kök sertifikalarını DER biçiminde base64 olarak, aralarında virgül kullanarak `SECONDCHECK_APPLE_ROOT_CA_BASE64` değerine girin. Üretimde sayısal App Store kimliğini `SECONDCHECK_APPLE_APP_ID` olarak ekleyin.
3. Test sunucusunda `SECONDCHECK_APPLE_ENVIRONMENT=Sandbox`, canlı sunucuda `SECONDCHECK_APPLE_ENVIRONMENT=Production` kullanın. App Store Server Notifications V2 için ilgili ortamın `/api/app-store-notifications` adresini girin. App Store doğrulaması yalnızca yapılandırılmış ortamın imzalı verisini kabul eder.
4. İlgili iOS derlemesine `EXPO_PUBLIC_IOS_ESTIMATE_API_URL` olarak o ortamın `/api/estimates` URL’sini tanımlayın. Bu değişken olmadan iOS tahmin hesabı gösterilmez. iOS için yeni imzalı EAS derlemesi alın.
5. TestFlight veya Sandbox testçisiyle e-posta girişi, 5 ücretsiz tahmin, tekli satın alma, Pro, geri yükleme, iptal, iade ve hesap silmeyi sınayın. App Store incelemesi için Sandbox satın almalarını canlı kullanıcı haklarından ayrı kalacak şekilde test hesabı ve sunucu ortamıyla planlayın.
6. App Store Connect’te uygulama gizlilik beyanını ve inceleme erişimi bilgilerini doğrulayın.

[Apple sunucu doğrulama kütüphanesi](https://apple.github.io/app-store-server-library-node/) · [Sandbox satın alma testi](https://developer.apple.com/help/app-store-connect/test-in-app-purchases/overview-of-testing-in-sandbox/)
