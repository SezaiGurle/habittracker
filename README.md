# Rutin

Basit iOS ve Android alışkanlık takip uygulaması. Alışkanlıklar ve günlük kayıtlar cihazda tutulur; giriş veya sunucu hesabı gerektirmez.

## Özellikler

- Günlük alışkanlık ekleme, düzenleme, tamamlama ve silme
- Tamamlanma serisi ve son 7 gün özeti
- Ana ekranda iOS WidgetKit ve Android ana ekran widget'ı
- Ücretsiz planda sınırsız alışkanlık
- Rutin Plus ile ana ekran widget'ı ve alışkanlık başına yerel hatırlatıcı
- Ayarlardan düzenlenebilen ad, soyad ve e-posta profili
- Türkçe/İngilizce arayüz ve koyu görünüm seçeneği
- Açılışta kısa, markalı logo ekranı

## Çalıştırma

```sh
npm install
cp .env.example .env
npx expo prebuild
npx expo run:ios
# veya
npx expo run:android
```

Ekranları fiziksel iPhone'da Expo Go ile önizleyebilirsin. `expo-dev-client` kurulu olduğu için Expo Go'yu özellikle seçen komut:

```sh
npx expo start --go
```

QR kodunu Expo Go ile aç; telefon ve bilgisayar aynı Wi-Fi'da olsun. iOS'ta Expo CLI ile Expo Go aynı Expo hesabında oturum açmış olmalı. Alışkanlıklar ve yerel hatırlatmalar önizlemede kullanılabilir; ana ekran widget'ı ve gerçek mağaza satın alımları Expo Go'da çalışmaz. Bunlar iOS ve Android geliştirme derlemesi gerektirir. iOS derlemesini Xcode ile yerelde veya EAS Build ile bulutta alabilirsin.

## RevenueCat bağlantısı

Mağazaya göndermeden önce `app.json` içindeki iOS bundle ID ve Android package değerlerini sana ait benzersiz kimliklerle değiştir; widget için kullanılan App Group değerini de güncelle.

1. RevenueCat'te App Store Connect ve Google Play uygulamalarını ekle.
2. `habit_pro` adlı entitlement oluştur.
3. Abonelik ürünlerini iki mağazada oluşturup bu entitlement'a bağla.
4. Ürünleri içeren bir `current` offering oluştur.
5. `.env` içindeki iki `EXPO_PUBLIC_RC_*_KEY` değerini RevenueCat **public SDK key** değerleriyle doldur.
6. Değişkenleri değiştirdikten sonra native geliştirme derlemesini yeniden oluştur.

Uygulama fiyatı ve dönem bilgisini RevenueCat offering'inden alır; burada sabit fiyat tanımlı değil. Mağaza/RevenueCat ürünleri tanımlanmadan satın alma düğmesi çalışmaz. `habit_pro` entitlement'ı widget ve alışkanlık başına hatırlatıcıları açar. Alışkanlık sayısında ücretli sınır yoktur.

## Hatırlatmalar

Hatırlatıcı, alışkanlık ekleme/düzenleme ekranından açılır; Rutin Plus ve sistem bildirim izni gerekir. Hatırlatmalar cihazda her gün seçilen saatte yinelenen yerel bildirimler olarak planlanır. Bildirim zamanlaması cihazın yerel saatini kullanır.

## Profil ve hesap

Ad, soyad ve e-posta alanları yalnızca cihazda saklanan yerel profil bilgisidir; uygulamada Google ile giriş veya bulut hesabı/eşitleme bulunmaz. Gerçek kullanıcı hesabı ve cihazlar arası eşitleme için sunucu kimlik doğrulaması eklenmelidir.
