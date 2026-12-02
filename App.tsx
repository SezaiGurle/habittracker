import * as Notifications from 'expo-notifications';
import Purchases from 'react-native-purchases';
import {
  ActivityIndicator,
  Animated,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Habit, Preferences, dateKey, habitStreak, isCompleteToday } from './src/model';
import { loadAppData, saveAppData } from './src/storage';
import { requestReminderPermission, syncDailyReminders } from './src/reminders';

const COLORS = {
  ink: '#25262B',
  muted: '#777982',
  canvas: '#F8F7F3',
  card: '#FFFFFF',
  line: '#E9E7E0',
  purple: '#7772E8',
  purplePale: '#EFEEFF',
  green: '#416D5A',
  greenPale: '#E8F1EA',
  peach: '#FBEEE2',
  danger: '#C45B56',
};

const PRO_ENTITLEMENT = 'habit_pro';
const EMOJIS = ['💧', '📖', '🧘', '🏃', '🥗', '🧠', '✨', '🛌', '🎨', '🌱'];

type StorePackage = NonNullable<Awaited<ReturnType<typeof Purchases.getOfferings>>['current']>['availablePackages'][number];
type Overlay = null | 'editor' | 'settings' | 'paywall';
type HabitWidgetController = {
  updateSnapshot: (props: {
    todayLabel: string;
    done: number;
    total: number;
    premium: boolean;
    language: 'tr' | 'en';
    items: { id: string; name: string; emoji: string; completed: boolean }[];
  }) => void;
};

// expo-widgets is native and is not bundled in Expo Go. Keep the app previewable there.
const HabitWidget: HabitWidgetController | null = (() => {
  try {
    return require('./widgets/HabitWidget').default as HabitWidgetController;
  } catch {
    return null;
  }
})();

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: false,
    shouldSetBadge: false,
  }),
});

function todayHeading(date: Date, language: 'tr' | 'en'): string {
  return new Intl.DateTimeFormat(language === 'tr' ? 'tr-TR' : 'en-US', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
  }).format(date);
}

function weekDayLabel(date: Date, language: 'tr' | 'en'): string {
  return new Intl.DateTimeFormat(language === 'tr' ? 'tr-TR' : 'en-US', { weekday: 'short' }).format(date).replace('.', '');
}

function isValidTime(value: string): boolean {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function formatSubscriptionPeriod(period: string | null, language: 'tr' | 'en'): string | null {
  if (!period) return null;
  const match = /^P(\d+)([DWMY])$/.exec(period);
  if (!match) return null;
  const count = Number(match[1]);
  const unit = match[2];
  if (language === 'en') {
    if (count === 1 && unit === 'D') return 'Daily';
    if (count === 1 && unit === 'W') return 'Weekly';
    if (count === 1 && unit === 'M') return 'Monthly';
    if (count === 1 && unit === 'Y') return 'Yearly';
    const labels: Record<string, string> = { D: 'days', W: 'weeks', M: 'months', Y: 'years' };
    return `Every ${count} ${labels[unit]}`;
  }
  if (count === 1 && unit === 'D') return 'Günlük';
  if (count === 1 && unit === 'W') return 'Haftalık';
  if (count === 1 && unit === 'M') return 'Aylık';
  if (count === 1 && unit === 'Y') return 'Yıllık';
  const labels: Record<string, string> = { D: 'günde', W: 'haftada', M: 'ayda', Y: 'yılda' };
  return `Her ${count} ${labels[unit]} bir`;
}

function PrimaryButton({
  title,
  onPress,
  disabled = false,
  secondary = false,
  dark = false,
}: {
  title: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  dark?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.primaryButton,
        secondary && styles.secondaryButton,
        secondary && dark && { backgroundColor: '#1A1A1F', borderColor: '#34343B' },
        disabled && styles.disabledButton,
        pressed && !disabled && styles.pressed,
      ]}
    >
      <Text style={[styles.primaryButtonText, secondary && styles.secondaryButtonText, secondary && dark && { color: '#F3F3F5' }]}>{title}</Text>
    </Pressable>
  );
}

export default function App() {
  const [habits, setHabits] = useState<Habit[]>([]);
  const [preferences, setPreferences] = useState<Preferences>({ language: 'tr', darkMode: false });
  const [profile, setProfile] = useState({ firstName: '', lastName: '', email: '' });
  const [draftProfile, setDraftProfile] = useState({ firstName: '', lastName: '', email: '' });
  const [loading, setLoading] = useState(true);
  const [hydrated, setHydrated] = useState(false);
  const [premium, setPremium] = useState(false);
  const [rcReady, setRcReady] = useState(false);
  const [offerPackages, setOfferPackages] = useState<StorePackage[]>([]);
  const [selectedPackageId, setSelectedPackageId] = useState<string | null>(null);
  const [loadingOffer, setLoadingOffer] = useState(false);
  const [purchasing, setPurchasing] = useState(false);
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [deleteTarget, setDeleteTarget] = useState<Habit | null>(null);
  const [deletingHabitId, setDeletingHabitId] = useState<string | null>(null);
  const deleteProgress = useRef(new Animated.Value(1)).current;
  const [activeTab, setActiveTab] = useState<'today' | 'stats'>('today');
  const [now, setNow] = useState(() => new Date());
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [formName, setFormName] = useState('');
  const [formEmoji, setFormEmoji] = useState('✨');
  const [formReminderEnabled, setFormReminderEnabled] = useState(false);
  const [formReminderTime, setFormReminderTime] = useState('20:00');
  const [pendingReminderAfterPurchase, setPendingReminderAfterPurchase] = useState(false);
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const reminderQueue = useRef<Promise<void>>(Promise.resolve());

  const language = preferences.language;
  const t = (turkish: string, english: string) => language === 'tr' ? turkish : english;
  const isDark = preferences.darkMode;
  const darkSurface = isDark ? { backgroundColor: '#111114', borderColor: '#2B2B31' } : undefined;
  const darkText = isDark ? { color: '#F3F3F5' } : undefined;
  const darkMuted = isDark ? { color: '#A3A3AC' } : undefined;
  const today = dateKey(now);
  const completedCount = habits.filter((habit) => isCompleteToday(habit, today)).length;
  const progress = habits.length === 0 ? 0 : Math.round((completedCount / habits.length) * 100);
  const todayDate = todayHeading(now, language);

  useEffect(() => {
    const refreshDate = () => setNow(new Date());
    const interval = setInterval(refreshDate, 60_000);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refreshDate();
    });
    return () => {
      clearInterval(interval);
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    let alive = true;
    const splashStartedAt = Date.now();
    const maxSplash = setTimeout(() => setLoading(false), 900);
    let minimumSplash: ReturnType<typeof setTimeout> | undefined;
    loadAppData()
      .then((data) => {
        if (!alive) return;
        setHabits(data.habits);
        setPreferences(data.preferences);
        setProfile(data.profile);
        setDraftProfile(data.profile);
      })
      .catch(() => undefined)
      .finally(() => {
        if (alive) {
          setHydrated(true);
          const remaining = Math.max(0, 650 - (Date.now() - splashStartedAt));
          minimumSplash = setTimeout(() => {
            if (alive) setLoading(false);
            clearTimeout(maxSplash);
          }, remaining);
        }
      });
    return () => {
      alive = false;
      clearTimeout(maxSplash);
      if (minimumSplash) clearTimeout(minimumSplash);
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const data = { habits, preferences, profile };
    saveQueue.current = saveQueue.current.catch(() => undefined).then(() => saveAppData(data));
    reminderQueue.current = reminderQueue.current.catch(() => undefined).then(() => syncDailyReminders(habits, premium, language));
  }, [habits, preferences, profile, premium, language, hydrated]);

  useEffect(() => {
    if (!hydrated || !HabitWidget) return;
    try {
      HabitWidget.updateSnapshot({
        todayLabel: new Intl.DateTimeFormat(language === 'tr' ? 'tr-TR' : 'en-US', { weekday: 'short', day: 'numeric', month: 'short' }).format(now),
        done: habits.filter((habit) => isCompleteToday(habit, today)).length,
        total: habits.length,
        premium,
        language,
        items: habits.slice(0, 4).map((habit) => ({
          id: habit.id,
          name: habit.name,
          emoji: habit.emoji,
          completed: isCompleteToday(habit, today),
        })),
      });
    } catch {
      // Widget targets are available in development and production builds, not Expo Go.
    }
  }, [habits, today, now, premium, language, hydrated]);

  useEffect(() => {
    const apiKey = Platform.OS === 'ios'
      ? process.env.EXPO_PUBLIC_RC_IOS_KEY
      : process.env.EXPO_PUBLIC_RC_ANDROID_KEY;
    if (!apiKey) return;

    let alive = true;
    try {
      Purchases.configure({ apiKey });
      setRcReady(true);
      void refreshCustomerInfo();
    } catch {
      setRcReady(false);
    }

    const appStateSubscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refreshCustomerInfo();
    });
    return () => {
      alive = false;
      appStateSubscription.remove();
    };

    async function refreshCustomerInfo() {
      try {
        const info = await Purchases.getCustomerInfo();
        if (alive) setPremium(Boolean(info.entitlements.active[PRO_ENTITLEMENT]));
      } catch {
        // The free tier stays available when the store cannot be reached.
      }
    }
  }, []);

  useEffect(() => {
    if (overlay === 'paywall' && rcReady && offerPackages.length === 0 && !loadingOffer) {
      void fetchOfferings();
    }
  }, [overlay, rcReady]);

  const week = useMemo(() => {
    return Array.from({ length: 7 }, (_, index) => {
      const date = new Date(now);
      date.setDate(date.getDate() - (6 - index));
      const key = dateKey(date);
      const done = habits.filter((habit) => habit.completedDates.includes(key)).length;
      return { key, label: weekDayLabel(date, language), done, total: habits.length, today: key === today };
    });
  }, [habits, today, language, now]);

  function openEditor(habit: Habit | null = null) {
    setEditingHabit(habit);
    setFormName(habit?.name ?? '');
    setFormEmoji(habit?.emoji ?? '✨');
    setFormReminderEnabled(Boolean(habit?.reminderTime) && premium);
    setFormReminderTime(habit?.reminderTime ?? '20:00');
    setPendingReminderAfterPurchase(false);
    setOverlay('editor');
  }

  async function saveHabit() {
    const name = formName.trim();
    if (!name) {
      Alert.alert(t('Bir isim yaz', 'Add a name'), t('Alışkanlığın adını boş bırakma.', 'Please enter a name for this habit.'));
      return;
    }
    if (formReminderEnabled && !isValidTime(formReminderTime)) {
      Alert.alert(t('Saat biçimini kontrol et', 'Check the time format'), t('Saati 24 saat biçiminde yaz; örnek: 20:00.', 'Use 24-hour time, for example 20:00.'));
      return;
    }
    let shouldSaveReminder = formReminderEnabled && premium;
    if (shouldSaveReminder) {
      const granted = await requestReminderPermission(language);
      if (!granted) {
        Alert.alert(t('Bildirim izni gerekli', 'Notifications are required'), t('Hatırlatıcı eklemek için cihaz ayarlarından Rutin bildirimlerine izin ver.', 'Allow Rutin notifications in your device settings to add a reminder.'));
        shouldSaveReminder = false;
      }
    }
    const reminderTime = premium ? (shouldSaveReminder ? formReminderTime : undefined) : editingHabit?.reminderTime;
    if (editingHabit) {
      setHabits((current) => current.map((item) => item.id === editingHabit.id ? { ...item, name, emoji: formEmoji, reminderTime } : item));
    } else {
      setHabits((current) => [
        ...current,
        { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, emoji: formEmoji, completedDates: [], createdAt: new Date().toISOString(), reminderTime },
      ]);
    }
    setOverlay(null);
  }

  function toggleHabit(habit: Habit) {
    setHabits((current) => current.map((item) => {
      if (item.id !== habit.id) return item;
      const completedDates = item.completedDates.includes(today)
        ? item.completedDates.filter((date) => date !== today)
        : [...item.completedDates, today];
      return { ...item, completedDates };
    }));
  }

  function deleteHabit(habit: Habit) {
    if (deletingHabitId) return;
    setDeleteTarget(habit);
  }

  function confirmDelete() {
    const target = deleteTarget;
    if (!target || deletingHabitId) return;

    setDeleteTarget(null);
    setDeletingHabitId(target.id);
    deleteProgress.setValue(1);
    Animated.timing(deleteProgress, {
      toValue: 0,
      duration: 230,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (!finished) return;
      setHabits((current) => current.filter((item) => item.id !== target.id));
      setDeletingHabitId(null);
    });
  }

  function saveProfile() {
    const next = { firstName: draftProfile.firstName.trim(), lastName: draftProfile.lastName.trim(), email: draftProfile.email.trim() };
    if (next.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(next.email)) {
      Alert.alert(t('E-posta adresini kontrol et', 'Check your email'), t('Geçerli bir e-posta adresi yaz.', 'Enter a valid email address.'));
      return;
    }
    setProfile(next);
    Alert.alert(t('Profil kaydedildi', 'Profile saved'), t('Bilgilerin bu cihazda saklanıyor.', 'Your details are saved on this device.'));
  }

  async function startReminderSetup() {
    if (formReminderEnabled) {
      setFormReminderEnabled(false);
      return;
    }
    if (!premium) {
      setPendingReminderAfterPurchase(true);
      setOverlay('paywall');
      return;
    }
    const granted = await requestReminderPermission(language);
    if (!granted) {
      Alert.alert(t('Bildirim izni gerekli', 'Notifications are required'), t('Hatırlatıcı eklemek için cihaz ayarlarından Rutin bildirimlerine izin ver.', 'Allow Rutin notifications in your device settings to add a reminder.'));
      return;
    }
    setFormReminderEnabled((current) => !current);
  }

  function setLanguage(next: 'tr' | 'en') {
    setPreferences((current) => ({ ...current, language: next }));
  }

  async function fetchOfferings() {
    if (!rcReady) return;
    setLoadingOffer(true);
    try {
      const offerings = await Purchases.getOfferings();
      setOfferPackages(offerings.current?.availablePackages ?? []);
      setSelectedPackageId(offerings.current?.availablePackages[0]?.identifier ?? null);
    } catch {
      setOfferPackages([]);
    } finally {
      setLoadingOffer(false);
    }
  }

  async function purchasePro() {
    const selectedPackage = offerPackages.find((item) => item.identifier === selectedPackageId) ?? offerPackages[0];
    if (!selectedPackage || !rcReady) {
      Alert.alert(t('Abonelik kurulumu tamamlanmadı', 'Subscription setup is incomplete'), t('Mağaza ürünleri ve RevenueCat anahtarları bağlandıktan sonra satın alma açılır.', 'Purchases will be available after store products and RevenueCat keys are connected.'));
      return;
    }
    setPurchasing(true);
    try {
      const result = await Purchases.purchasePackage(selectedPackage);
      const hasPro = Boolean(result.customerInfo.entitlements.active[PRO_ENTITLEMENT]);
      setPremium(hasPro);
      if (hasPro) {
        if (pendingReminderAfterPurchase) {
          setPendingReminderAfterPurchase(false);
          setFormReminderEnabled(true);
          setOverlay('editor');
        } else {
          setOverlay(null);
        }
      }
    } catch (error) {
      if (!(error as { userCancelled?: boolean }).userCancelled) {
        Alert.alert(t('Satın alma tamamlanamadı', 'Purchase could not be completed'), t('Biraz sonra tekrar deneyebilirsin.', 'Please try again in a moment.'));
      }
    } finally {
      setPurchasing(false);
    }
  }

  async function restorePurchases() {
    if (!rcReady) {
      Alert.alert(t('Mağaza bağlantısı yok', 'Store connection unavailable'), t('RevenueCat anahtarları eklendikten sonra satın alımları geri yükleyebilirsin.', 'Purchases can be restored after RevenueCat keys are added.'));
      return;
    }
    setPurchasing(true);
    try {
      const info = await Purchases.restorePurchases();
      const hasPro = Boolean(info.entitlements.active[PRO_ENTITLEMENT]);
      setPremium(hasPro);
      Alert.alert(hasPro ? t('Abonelik geri yüklendi', 'Subscription restored') : t('Aktif abonelik bulunamadı', 'No active subscription found'), hasPro ? t('Rutin Plus kullanıma hazır.', 'Rutin Plus is ready to use.') : t('Bu mağaza hesabında Rutin Plus aboneliği bulunamadı.', 'No Rutin Plus subscription was found for this store account.'));
    } catch {
      Alert.alert(t('Geri yükleme yapılamadı', 'Restore failed'), t('Biraz sonra tekrar deneyebilirsin.', 'Please try again in a moment.'));
    } finally {
      setPurchasing(false);
    }
  }

  if (loading) {
    return (
      <SafeAreaProvider>
        <SafeAreaView style={[styles.loadingScreen, isDark && { backgroundColor: '#000000' }]}>
          <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
          <View style={styles.brandMark}><Text style={styles.brandMarkText}>r</Text></View>
          <Text style={[styles.brandName, { marginTop: 13 }, darkText]}>RUTİN</Text>
          <Text style={[styles.brandDate, { marginBottom: 20 }, darkMuted]}>{t('Günlük küçük adımlar', 'Small steps every day')}</Text>
          <ActivityIndicator color={COLORS.purple} size="small" />
        </SafeAreaView>
      </SafeAreaProvider>
    );
  }

  return (
    <SafeAreaProvider>
      <SafeAreaView style={[styles.safeArea, isDark && { backgroundColor: '#000000' }]}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} backgroundColor={isDark ? '#000000' : COLORS.canvas} />
      <View style={[styles.page, isDark && { backgroundColor: '#000000' }]}>
        <View style={styles.topBar}>
          <View style={styles.brandGroup}>
            <View style={styles.brandMark}><Text style={styles.brandMarkText}>r</Text></View>
            <View>
              <Text style={[styles.brandName, darkText]}>RUTİN</Text>
              <Text style={[styles.brandDate, darkMuted]}>{todayDate}</Text>
            </View>
          </View>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setPendingReminderAfterPurchase(false);
              setOverlay('paywall');
            }}
            style={[styles.planPill, isDark && { backgroundColor: '#1B1A2A' }, premium && styles.planPillPro]}
          >
            <Text style={[styles.planPillText, premium && styles.planPillTextPro]}>{premium ? '✦ PLUS' : t('ÜCRETSİZ', 'FREE')}</Text>
          </Pressable>
        </View>

        {activeTab === 'today' ? (
          <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <View style={styles.heroTextBlock}>
              <Text style={styles.heroEyebrow}>{t('HER GÜN BİRAZ DAHA', 'A LITTLE MORE EACH DAY')}</Text>
              <Text style={[styles.heroTitle, darkText]}>{t('Bugün kendin için\nküçük bir adım at.', 'Take one small step\nfor yourself today.')}</Text>
            </View>

            <View style={[styles.progressCard, isDark && { backgroundColor: '#17221D' }]}>
              <View style={styles.progressTopRow}>
                <View>
                  <Text style={styles.progressLabel}>{t('BUGÜNÜN İLERLEMESİ', "TODAY'S PROGRESS")}</Text>
                  <Text style={[styles.progressCount, darkText]}>{completedCount}<Text style={styles.progressTotal}> / {habits.length}</Text></Text>
                </View>
                <View style={styles.percentBadge}><Text style={styles.percentText}>{progress}%</Text></View>
              </View>
              <View style={styles.progressTrack}>
                <View style={[styles.progressFill, { width: `${progress}%` }]} />
              </View>
              <Text style={[styles.progressHint, isDark && { color: '#A4B8AA' }]}>{habits.length === 0 ? t('İlk alışkanlığını ekleyerek başla.', 'Start by adding your first habit.') : completedCount === habits.length ? t('Hepsi tamam. Kendinle gurur duy! ✨', 'All done. Be proud of yourself! ✨') : t('Küçük adımlar, güzel alışkanlıklara dönüşür.', 'Small steps become lasting habits.')}</Text>
            </View>

            <View style={styles.sectionHeading}>
              <View>
                <Text style={[styles.sectionTitle, darkText]}>{t('Alışkanlıkların', 'Your habits')}</Text>
                <Text style={[styles.sectionSubtitle, darkMuted]}>{t('İstikrarlı ol, gerisi gelir.', 'Keep showing up, one day at a time.')}</Text>
              </View>
              <Pressable onPress={() => openEditor()} style={styles.smallAddButton} accessibilityRole="button">
                <Text style={styles.smallAddText}>＋ {t('Ekle', 'Add')}</Text>
              </Pressable>
            </View>

            {habits.length === 0 ? (
              <View style={[styles.emptyCard, darkSurface]}>
                <Text style={styles.emptyEmoji}>🌱</Text>
                <Text style={[styles.emptyTitle, darkText]}>{t('Buradan başlayalım', "Let's start here")}</Text>
                <Text style={[styles.emptyText, darkMuted]}>{t('Günlük yapmak istediğin bir şeyi alışkanlık olarak ekle.', 'Add something you want to do every day as a habit.')}</Text>
                <PrimaryButton title={t('İlk alışkanlığını ekle', 'Add your first habit')} onPress={() => openEditor()} />
              </View>
            ) : (
              <View style={styles.habitList}>
                {habits.map((habit) => {
                  const done = isCompleteToday(habit, today);
                  const streak = habitStreak(habit);
                  const deleting = deletingHabitId === habit.id;
                  return (
                    <Animated.View
                      key={habit.id}
                      style={[
                        styles.habitCard,
                        darkSurface,
                        done && (isDark ? { backgroundColor: '#17221D', borderColor: '#2D3A32' } : styles.habitCardDone),
                        deleting && {
                          opacity: deleteProgress,
                          transform: [{ translateX: deleteProgress.interpolate({ inputRange: [0, 1], outputRange: [20, 0] }) }],
                        },
                      ]}
                    >
                      <Pressable
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: done }}
                        disabled={deletingHabitId !== null}
                        onPress={() => toggleHabit(habit)}
                        style={styles.habitMain}
                      >
                        <View style={[styles.habitEmojiWrap, isDark && { backgroundColor: '#24242A' }, done && styles.habitEmojiWrapDone]}><Text style={styles.habitEmoji}>{habit.emoji}</Text></View>
                        <View style={styles.habitCopy}>
                          <Text numberOfLines={1} style={[styles.habitName, darkText, done && styles.habitNameDone]}>{habit.name}</Text>
                          <Text style={[styles.habitMeta, darkMuted]}>{streak > 0 ? `🔥 ${streak} ${t('günlük seri', 'day streak')}` : t('Yeni bir seri başlat', 'Start a new streak')}</Text>
                        </View>
                        <View style={[styles.checkCircle, done && styles.checkCircleDone]}>
                          {done && <Text style={styles.checkMark}>✓</Text>}
                        </View>
                      </Pressable>
                      <View style={styles.habitActions}>
                        <Pressable disabled={deletingHabitId !== null} accessibilityRole="button" accessibilityLabel={`${habit.name} ${t('düzenle', 'edit')}`} onPress={() => openEditor(habit)} style={styles.actionButton}>
                          <Text style={styles.actionGlyph}>···</Text>
                        </Pressable>
                        <Pressable disabled={deletingHabitId !== null} accessibilityRole="button" accessibilityLabel={`${habit.name} ${t('sil', 'delete')}`} onPress={() => deleteHabit(habit)} style={styles.actionButton}>
                          <Text style={styles.deleteGlyph}>×</Text>
                        </Pressable>
                      </View>
                    </Animated.View>
                  );
                })}
              </View>
            )}

            {!premium && (
              <Pressable onPress={() => { setPendingReminderAfterPurchase(false); setOverlay('paywall'); }} style={[styles.proBanner, isDark && { backgroundColor: '#292319' }]}>
                <View style={styles.proBannerIcon}><Text>✦</Text></View>
                <View style={styles.proBannerCopy}>
                  <Text style={styles.proBannerTitle}>{t('Widget ve hatırlatıcı ister misin?', 'Want widgets and reminders?')}</Text>
                  <Text style={styles.proBannerText}>{t('Plus ile ana ekran widget’ı ve alışkanlık hatırlatıcıları açılır.', 'Plus unlocks a home screen widget and habit reminders.')}</Text>
                </View>
                <Text style={styles.proBannerArrow}>›</Text>
              </Pressable>
            )}
            <View style={styles.bottomSpace} />
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <View style={styles.heroTextBlock}>
              <Text style={styles.heroEyebrow}>{t('İLERLEMEN', 'YOUR PROGRESS')}</Text>
              <Text style={[styles.heroTitle, darkText]}>{t('Her küçük adım\nbir iz bırakır.', 'Every small step\nleaves a mark.')}</Text>
            </View>
            <View style={[styles.statsCard, darkSurface]}>
              <Text style={styles.progressLabel}>{t('SON 7 GÜN', 'LAST 7 DAYS')}</Text>
              <Text style={[styles.statsHeadline, darkText]}>{t('Tamamlanan alışkanlıklar', 'Completed habits')}</Text>
              <View style={styles.chartRow}>
                {week.map((day) => {
                  const ratio = day.total === 0 ? 0 : day.done / day.total;
                  return (
                    <View key={day.key} style={styles.chartDay}>
                      <Text style={[styles.chartCount, darkMuted, day.today && styles.chartTodayText]}>{day.done}</Text>
                      <View style={[styles.chartTrack, isDark && { backgroundColor: '#29292F' }]}><View style={[styles.chartBar, { height: `${Math.max(ratio * 100, 5)}%`, backgroundColor: day.today ? COLORS.purple : COLORS.green }]} /></View>
                      <Text style={[styles.chartLabel, darkMuted, day.today && styles.chartTodayText]}>{day.label}</Text>
                    </View>
                  );
                })}
              </View>
              <View style={styles.statsLegend}><View style={styles.legendDot} /><Text style={[styles.statsLegendText, darkMuted]}>{t('Günlük tamamlanma sayısı', 'Daily completions')}</Text></View>
            </View>
            <View style={styles.statsTiles}>
              <View style={[styles.statTile, isDark && { backgroundColor: '#17221D' }]}><Text style={[styles.statTileValue, darkText]}>{habits.length}</Text><Text style={[styles.statTileLabel, darkMuted]}>{t('Aktif alışkanlık', 'Active habits')}</Text></View>
              <View style={[styles.statTile, styles.statTilePeach, isDark && { backgroundColor: '#292019' }]}><Text style={[styles.statTileValue, darkText]}>{habits.reduce((sum, habit) => sum + habit.completedDates.length, 0)}</Text><Text style={[styles.statTileLabel, darkMuted]}>{t('Toplam tamamlandı', 'Total completions')}</Text></View>
            </View>
            <Text style={[styles.statsFootnote, darkMuted]}>{t('Her gün mükemmel olmak zorunda değil. Tekrar başlamak da ilerlemenin bir parçası.', 'Every day does not have to be perfect. Starting again is part of progress.')}</Text>
            <View style={styles.bottomSpace} />
          </ScrollView>
        )}

        <View style={[styles.bottomNav, isDark && { backgroundColor: '#101013', borderTopColor: '#2B2B31' }]}>
          <Pressable onPress={() => setActiveTab('today')} style={styles.navItem} accessibilityRole="button">
            <Text style={[styles.navIcon, activeTab === 'today' && styles.navIconActive]}>◉</Text>
            <Text style={[styles.navLabel, isDark && { color: '#9A9AA3' }, activeTab === 'today' && styles.navLabelActive]}>{t('Bugün', 'Today')}</Text>
          </Pressable>
          <Pressable onPress={() => setActiveTab('stats')} style={styles.navItem} accessibilityRole="button">
            <Text style={[styles.navIcon, activeTab === 'stats' && styles.navIconActive]}>▥</Text>
            <Text style={[styles.navLabel, isDark && { color: '#9A9AA3' }, activeTab === 'stats' && styles.navLabelActive]}>{t('İlerleme', 'Progress')}</Text>
          </Pressable>
          <Pressable onPress={() => { setDraftProfile(profile); setOverlay('settings'); }} style={styles.navItem} accessibilityRole="button">
            <Text style={[styles.navIcon, isDark && { color: '#9A9AA3' }]}>⚙</Text>
            <Text style={[styles.navLabel, isDark && { color: '#9A9AA3' }]}>{t('Ayarlar', 'Settings')}</Text>
          </Pressable>
        </View>
      </View>

      <Modal transparent visible={overlay !== null} animationType="slide" onRequestClose={() => setOverlay(null)}>
        <View style={styles.modalBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setOverlay(null)} />
          <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.sheetWrap}>
            <View style={[styles.sheet, isDark && { backgroundColor: '#101013' }]}>
              <View style={styles.sheetHandle} />
              {overlay === 'editor' && (
                <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                  <Text style={styles.sheetEyebrow}>{editingHabit ? t('DÜZENLE', 'EDIT HABIT') : t('YENİ ALIŞKANLIK', 'NEW HABIT')}</Text>
                  <Text style={[styles.sheetTitle, darkText]}>{editingHabit ? t('Bir değişiklik yap.', 'Make a change.') : t('Küçük bir adım seç.', 'Choose a small step.')}</Text>
                  <Text style={styles.inputLabel}>{t('ALIŞKANLIK ADI', 'HABIT NAME')}</Text>
                  <TextInput
                    autoFocus
                    maxLength={40}
                    onChangeText={setFormName}
                    onSubmitEditing={saveHabit}
                    placeholder={t('Örn. 10 dakika kitap oku', 'E.g. read for 10 minutes')}
                    placeholderTextColor="#A3A4AA"
                    returnKeyType="done"
                    style={[styles.textInput, darkSurface, darkText]}
                    value={formName}
                  />
                  <Text style={[styles.inputLabel, styles.emojiLabel]}>{t('BİR SİMGE SEÇ', 'CHOOSE AN ICON')}</Text>
                  <View style={styles.emojiPicker}>
                    {EMOJIS.map((emoji) => (
                      <Pressable key={emoji} onPress={() => setFormEmoji(emoji)} style={[styles.emojiOption, darkSurface, formEmoji === emoji && styles.emojiOptionSelected]}>
                        <Text style={styles.emojiOptionText}>{emoji}</Text>
                      </Pressable>
                    ))}
                  </View>
                  <View style={[styles.settingsRow, darkSurface, { marginBottom: 14 }]}>
                    <View style={styles.settingsCopy}>
                      <Text style={[styles.settingsTitle, darkText]}>{t('Hatırlatıcı', 'Reminder')}</Text>
                      <Text style={[styles.settingsDescription, darkMuted]}>{premium ? t('Bu alışkanlık için günlük bildirim kur.', 'Schedule a daily notification for this habit.') : t('Plus ile alışkanlık başına hatırlatıcı açılır.', 'Per-habit reminders are included with Plus.')}</Text>
                    </View>
                    {!premium && <Text style={styles.manageLink}>✦ PLUS</Text>}
                    <Switch
                      value={formReminderEnabled}
                      onValueChange={() => void startReminderSetup()}
                      trackColor={{ false: '#777780', true: '#7772E8' }}
                      thumbColor={formReminderEnabled ? '#FFFFFF' : '#E8E8EC'}
                    />
                  </View>
                  {formReminderEnabled && premium && <>
                    <Text style={[styles.inputLabel, styles.emojiLabel]}>{t('HATIRLATMA SAATİ', 'REMINDER TIME')}</Text>
                    <View style={[styles.timeFieldRow, darkSurface]}>
                      <Text style={styles.timeClock}>◷</Text>
                      <TextInput keyboardType="numbers-and-punctuation" maxLength={5} onChangeText={setFormReminderTime} placeholder="20:00" placeholderTextColor="#A3A4AA" style={[styles.timeInput, darkText]} value={formReminderTime} />
                      <Text style={[styles.timeHint, darkMuted]}>{t('24 saat biçimi', '24-hour time')}</Text>
                    </View>
                    <Text style={[styles.settingsNote, darkMuted]}>{t('Bildirimler cihazında planlanır. Bildirim izni vermen gerekir.', 'Notifications are scheduled on this device. Notification permission is required.')}</Text>
                  </>}
                  <PrimaryButton title={editingHabit ? t('Değişiklikleri kaydet', 'Save changes') : t('Alışkanlığı ekle', 'Add habit')} onPress={() => void saveHabit()} />
                  {editingHabit && <PrimaryButton title={t('Vazgeç', 'Cancel')} onPress={() => setOverlay(null)} secondary dark={isDark} />}
                </ScrollView>
              )}

              {overlay === 'settings' && (
                <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
                  <Text style={styles.sheetEyebrow}>{t('HESAP VE TERCİHLER', 'PROFILE & SETTINGS')}</Text>
                  <Text style={[styles.sheetTitle, darkText]}>{t('Ayarlarını düzenle.', 'Manage your settings.')}</Text>
                  <Text style={[styles.inputLabel, styles.emojiLabel]}>{t('HESAP', 'ACCOUNT')}</Text>
                  <View style={styles.profileInputRow}>
                    <TextInput autoCapitalize="words" onChangeText={(firstName) => setDraftProfile((current) => ({ ...current, firstName }))} placeholder={t('Ad', 'First name')} placeholderTextColor="#A3A4AA" style={[styles.textInput, styles.profileHalf, darkSurface, darkText]} value={draftProfile.firstName} />
                    <TextInput autoCapitalize="words" onChangeText={(lastName) => setDraftProfile((current) => ({ ...current, lastName }))} placeholder={t('Soyad', 'Last name')} placeholderTextColor="#A3A4AA" style={[styles.textInput, styles.profileHalf, darkSurface, darkText]} value={draftProfile.lastName} />
                  </View>
                  <TextInput autoCapitalize="none" keyboardType="email-address" onChangeText={(email) => setDraftProfile((current) => ({ ...current, email }))} placeholder={t('E-posta adresi', 'Email address')} placeholderTextColor="#A3A4AA" style={[styles.textInput, darkSurface, darkText, { marginTop: 9 }]} value={draftProfile.email} />
                  <Text style={[styles.settingsNote, darkMuted]}>{t('Bu profil bilgileri şimdilik yalnızca bu cihazda saklanır.', 'This profile is currently stored on this device only.')}</Text>
                  <PrimaryButton title={t('Profili kaydet', 'Save profile')} onPress={saveProfile} />

                  <Text style={[styles.inputLabel, styles.emojiLabel]}>{t('DİL', 'LANGUAGE')}</Text>
                  <View style={[styles.languageRow, darkSurface]}>
                    <Pressable onPress={() => setLanguage('tr')} style={[styles.languageOption, language === 'tr' && styles.languageOptionSelected]}><Text style={[styles.languageOptionText, darkMuted, language === 'tr' && styles.languageOptionTextSelected]}>Türkçe</Text></Pressable>
                    <Pressable onPress={() => setLanguage('en')} style={[styles.languageOption, language === 'en' && styles.languageOptionSelected]}><Text style={[styles.languageOptionText, darkMuted, language === 'en' && styles.languageOptionTextSelected]}>English</Text></Pressable>
                  </View>
                  <View style={[styles.settingsRow, darkSurface, { marginTop: 12 }]}>
                    <View style={styles.settingsCopy}><Text style={[styles.settingsTitle, darkText]}>{t('Siyah ekran', 'Dark mode')}</Text><Text style={[styles.settingsDescription, darkMuted]}>{t('Uygulamanın koyu görünümünü kullan.', 'Use a dark appearance in the app.')}</Text></View>
                    <Switch value={isDark} onValueChange={(value) => setPreferences((current) => ({ ...current, darkMode: value }))} trackColor={{ false: '#777780', true: '#7772E8' }} thumbColor={isDark ? '#FFFFFF' : '#E8E8EC'} />
                  </View>
                  <View style={[styles.settingsDivider, isDark && { backgroundColor: '#2B2B31' }]} />
                  <View style={styles.planSettingsRow}>
                    <View style={styles.planSettingsIcon}><Text>✦</Text></View>
                    <View style={styles.settingsCopy}>
                      <Text style={[styles.settingsTitle, darkText]}>{premium ? t('Rutin Plus aktif', 'Rutin Plus is active') : t('Ücretsiz plan', 'Free plan')}</Text>
                      <Text style={[styles.settingsDescription, darkMuted]}>{premium ? t('Widget ve alışkanlık hatırlatıcıları açık.', 'Widgets and habit reminders are unlocked.') : t('Sınırsız alışkanlık ücretsiz. Widget ve hatırlatıcılar Plus ile açılır.', 'Unlimited habits are free. Widgets and reminders are included with Plus.')}</Text>
                    </View>
                    <Pressable onPress={() => { setPendingReminderAfterPurchase(false); setOverlay('paywall'); }}><Text style={styles.manageLink}>{premium ? t('Detay', 'Details') : t('Yükselt', 'Upgrade')}</Text></Pressable>
                  </View>
                  <PrimaryButton title={t('Satın alımları geri yükle', 'Restore purchases')} onPress={() => void restorePurchases()} secondary dark={isDark} />
                </ScrollView>
              )}

              {overlay === 'paywall' && (
                <ScrollView showsVerticalScrollIndicator={false}>
                  <View style={styles.paywallMark}><Text style={styles.paywallMarkText}>✦</Text></View>
                  <Text style={styles.sheetEyebrow}>RUTİN PLUS</Text>
                  <Text style={[styles.sheetTitle, darkText]}>{t('Günlük ritmini\ngüçlendir.', 'Build your daily\nrhythm.')}</Text>
                  <Text style={[styles.paywallDescription, darkMuted]}>{t('Alışkanlıklarını ücretsiz ve sınırsız oluştur. Plus ile ana ekran widget’ı ve her alışkanlık için ayrı hatırlatıcılar kullan.', 'Create unlimited habits for free. Plus adds a home screen widget and a separate reminder for each habit.')}</Text>
                  <View style={styles.benefitList}>
                    <Text style={[styles.benefitItem, darkText]}><Text style={styles.benefitCheck}>✓</Text> {t('Ana ekran widget’ı', 'Home screen widget')}</Text>
                    <Text style={[styles.benefitItem, darkText]}><Text style={styles.benefitCheck}>✓</Text> {t('Alışkanlık başına hatırlatıcı', 'A reminder for each habit')}</Text>
                    <Text style={[styles.benefitItem, darkText]}><Text style={styles.benefitCheck}>✓</Text> {t('App Store veya Google Play aboneliği', 'App Store or Google Play subscription')}</Text>
                  </View>
                  {loadingOffer ? (
                    <View style={styles.offerState}><ActivityIndicator color={COLORS.purple} /><Text style={styles.offerStateText}>{t('Teklifler yükleniyor…', 'Loading offers…')}</Text></View>
                  ) : offerPackages.length > 0 ? (
                    <View style={styles.offerList}>
                      {offerPackages.map((item) => {
                        const period = formatSubscriptionPeriod(item.product.subscriptionPeriod, language);
                        const selected = item.identifier === selectedPackageId;
                        return (
                          <Pressable key={item.identifier} onPress={() => setSelectedPackageId(item.identifier)} style={[styles.offerCard, isDark && { backgroundColor: '#1A1A24', borderColor: '#343343' }, selected && styles.offerCardSelected]}>
                            <View style={[styles.offerRadio, selected && styles.offerRadioSelected]}>{selected && <View style={styles.offerRadioDot} />}</View>
                            <View style={styles.offerCopy}>
                              <Text style={[styles.offerTitle, darkText]}>{item.product.title || 'Rutin Plus'}</Text>
                              <Text style={[styles.offerCaption, darkMuted]}>{period ? `${period} ${t('abonelik', 'subscription')}` : t('Abonelik', 'Subscription')}</Text>
                            </View>
                            <Text style={styles.offerPrice}>{item.product.priceString}</Text>
                          </Pressable>
                        );
                      })}
                    </View>
                  ) : (
                    <View style={[styles.offerPlaceholder, darkSurface]}>
                      <Text style={[styles.offerPlaceholderTitle, darkText]}>{rcReady ? t('Şu an teklif bulunamadı', 'No offers available') : t('Mağaza bağlantısı hazırlanıyor', 'Preparing store connection')}</Text>
                      <Text style={[styles.offerPlaceholderText, darkMuted]}>{rcReady ? t('RevenueCat panelinde bir ürün ve “current” offering tanımla.', 'Add a product and a “current” offering in RevenueCat.') : t('Ödeme anahtarları eklendiğinde mağazadaki fiyat burada görünür.', 'Prices will appear here after store keys are added.')}</Text>
                    </View>
                  )}
                  <PrimaryButton
                    title={purchasing ? t('İşleniyor…', 'Processing…') : offerPackages.length ? `${t("Plus'a geç", 'Get Plus')} · ${(offerPackages.find((item) => item.identifier === selectedPackageId) ?? offerPackages[0]).product.priceString}` : t('Satın alma şu an kullanılamıyor', 'Purchases are unavailable right now')}
                    onPress={() => void purchasePro()}
                    disabled={purchasing || loadingOffer || offerPackages.length === 0 || !rcReady}
                  />
                  {purchasing && <ActivityIndicator color={COLORS.purple} style={styles.purchaseSpinner} />}
                  <Pressable onPress={() => void restorePurchases()} style={styles.restoreButton}><Text style={styles.restoreText}>{t('Satın alımları geri yükle', 'Restore purchases')}</Text></Pressable>
                  <Text style={styles.termsText}>{t('Abonelik, mağaza hesabından iptal edilene kadar seçilen dönemde otomatik yenilenir. Ücret ve dönem yukarıda gösterilir; ödeme App Store veya Google Play üzerinden alınır.', 'The subscription renews for the selected period until cancelled in your store account. Price and period are shown above; payment is handled by the App Store or Google Play.')}</Text>
                </ScrollView>
              )}
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
      <Modal transparent visible={deleteTarget !== null} animationType="fade" onRequestClose={() => setDeleteTarget(null)}>
        <View style={styles.deleteBackdrop}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setDeleteTarget(null)} />
          <View style={[styles.deleteBubble, darkSurface]}>
            <View style={styles.deleteIconBubble}><Text style={styles.deleteIconBubbleText}>×</Text></View>
            <Text style={[styles.deleteBubbleTitle, darkText]}>{t('Emin misin?', 'Are you sure?')}</Text>
            <Text style={[styles.deleteBubbleMessage, darkMuted]}>
              {t(`“${deleteTarget?.name}” alışkanlığını silmek istiyor musun? Tamamlanma geçmişi de kaldırılacak.`, `Do you want to delete “${deleteTarget?.name}”? Its completion history will also be removed.`)}
            </Text>
            <View style={styles.deleteBubbleActions}>
              <Pressable onPress={() => setDeleteTarget(null)} style={({ pressed }) => [styles.deleteBubbleButton, styles.deleteCancelButton, isDark && { backgroundColor: '#24242A' }, pressed && styles.pressed]}>
                <Text style={[styles.deleteCancelText, isDark && { color: '#F3F3F5' }]}>{t('Vazgeç', 'Cancel')}</Text>
              </Pressable>
              <Pressable onPress={confirmDelete} style={({ pressed }) => [styles.deleteBubbleButton, styles.deleteConfirmButton, pressed && styles.pressed]}>
                <Text style={styles.deleteConfirmText}>{t('Sil', 'Delete')}</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: COLORS.canvas },
  loadingScreen: { flex: 1, backgroundColor: COLORS.canvas, alignItems: 'center', justifyContent: 'center' },
  page: { flex: 1, backgroundColor: COLORS.canvas },
  topBar: { height: 78, paddingHorizontal: 24, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  brandGroup: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  brandMark: { width: 38, height: 38, borderRadius: 13, backgroundColor: COLORS.purple, alignItems: 'center', justifyContent: 'center' },
  brandMarkText: { color: '#FFFFFF', fontSize: 23, fontWeight: '800', fontStyle: 'italic' },
  brandName: { color: COLORS.ink, fontSize: 13, fontWeight: '800', letterSpacing: 2.6 },
  brandDate: { color: COLORS.muted, fontSize: 12, marginTop: 2, textTransform: 'capitalize' },
  planPill: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 20, backgroundColor: COLORS.purplePale },
  planPillPro: { backgroundColor: '#F7E9CC' },
  planPillText: { color: COLORS.purple, fontSize: 10, fontWeight: '800', letterSpacing: 0.7 },
  planPillTextPro: { color: '#9B6B18' },
  scrollContent: { paddingHorizontal: 24, paddingBottom: 14 },
  heroTextBlock: { paddingTop: 14, paddingBottom: 21 },
  heroEyebrow: { color: COLORS.purple, fontSize: 10, fontWeight: '800', letterSpacing: 1.8, marginBottom: 9 },
  heroTitle: { color: COLORS.ink, fontSize: 28, lineHeight: 34, letterSpacing: -0.8, fontWeight: '700' },
  progressCard: { padding: 19, borderRadius: 22, backgroundColor: COLORS.greenPale, marginBottom: 27 },
  progressTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  progressLabel: { color: COLORS.green, fontSize: 9, fontWeight: '800', letterSpacing: 1.5 },
  progressCount: { color: COLORS.ink, fontSize: 31, fontWeight: '700', marginTop: 5 },
  progressTotal: { color: '#9DA39F', fontSize: 19, fontWeight: '500' },
  percentBadge: { width: 55, height: 55, borderRadius: 18, backgroundColor: '#FFFFFFA8', alignItems: 'center', justifyContent: 'center' },
  percentText: { color: COLORS.green, fontWeight: '800', fontSize: 14 },
  progressTrack: { height: 7, borderRadius: 6, backgroundColor: '#FFFFFFB8', marginTop: 15, overflow: 'hidden' },
  progressFill: { height: '100%', borderRadius: 6, backgroundColor: COLORS.green },
  progressHint: { color: '#678172', fontSize: 11, marginTop: 11 },
  sectionHeading: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  sectionTitle: { color: COLORS.ink, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  sectionSubtitle: { color: COLORS.muted, fontSize: 11, marginTop: 3 },
  smallAddButton: { paddingVertical: 9, paddingHorizontal: 13, backgroundColor: COLORS.purplePale, borderRadius: 13 },
  smallAddText: { color: COLORS.purple, fontSize: 12, fontWeight: '700' },
  habitList: { gap: 10 },
  habitCard: { minHeight: 78, flexDirection: 'row', alignItems: 'center', backgroundColor: COLORS.card, borderRadius: 18, borderWidth: 1, borderColor: '#F0EEE8', paddingLeft: 12, paddingRight: 5 },
  habitCardDone: { backgroundColor: '#FBFCFA', borderColor: '#E3EBE4' },
  habitMain: { flex: 1, flexDirection: 'row', alignItems: 'center', minHeight: 76 },
  habitEmojiWrap: { width: 46, height: 46, borderRadius: 15, backgroundColor: '#F6F4EF', alignItems: 'center', justifyContent: 'center' },
  habitEmojiWrapDone: { backgroundColor: COLORS.greenPale },
  habitEmoji: { fontSize: 21 },
  habitCopy: { flex: 1, marginLeft: 12, marginRight: 8 },
  habitName: { color: COLORS.ink, fontSize: 14, fontWeight: '700' },
  habitNameDone: { color: '#79867E' },
  habitMeta: { color: COLORS.muted, fontSize: 10, marginTop: 5 },
  checkCircle: { width: 24, height: 24, borderRadius: 12, borderWidth: 1.5, borderColor: '#D6D5D0', alignItems: 'center', justifyContent: 'center' },
  checkCircleDone: { backgroundColor: COLORS.green, borderColor: COLORS.green },
  checkMark: { color: '#FFFFFF', fontWeight: '800', fontSize: 13, marginTop: -1 },
  habitActions: { alignItems: 'center', justifyContent: 'center', marginLeft: 4 },
  actionButton: { width: 29, height: 28, alignItems: 'center', justifyContent: 'center' },
  actionGlyph: { color: '#999A9F', fontWeight: '800', fontSize: 17, marginTop: -10 },
  deleteGlyph: { color: '#B2B2B6', fontSize: 22, fontWeight: '300', marginTop: -2 },
  emptyCard: { alignItems: 'center', padding: 24, backgroundColor: COLORS.card, borderRadius: 20, borderWidth: 1, borderColor: COLORS.line },
  emptyEmoji: { fontSize: 34, marginBottom: 8 },
  emptyTitle: { color: COLORS.ink, fontSize: 17, fontWeight: '700' },
  emptyText: { color: COLORS.muted, textAlign: 'center', fontSize: 12, lineHeight: 18, marginTop: 7, marginBottom: 17 },
  proBanner: { flexDirection: 'row', alignItems: 'center', borderRadius: 17, backgroundColor: '#F4EDDE', padding: 14, marginTop: 18 },
  proBannerIcon: { width: 34, height: 34, borderRadius: 12, backgroundColor: '#EBDCBF', alignItems: 'center', justifyContent: 'center' },
  proBannerCopy: { flex: 1, marginLeft: 11 },
  proBannerTitle: { color: '#755921', fontSize: 12, fontWeight: '700' },
  proBannerText: { color: '#8C7953', fontSize: 10, marginTop: 3 },
  proBannerArrow: { color: '#9C7C43', fontSize: 27, paddingHorizontal: 2 },
  bottomSpace: { height: 20 },
  bottomNav: { height: 70, borderTopColor: COLORS.line, borderTopWidth: StyleSheet.hairlineWidth, backgroundColor: '#FFFFFF', flexDirection: 'row', justifyContent: 'space-around', alignItems: 'center', paddingBottom: 5 },
  navItem: { alignItems: 'center', justifyContent: 'center', width: 90, height: 55, gap: 4 },
  navIcon: { color: '#A0A1A5', fontSize: 19, fontWeight: '600' },
  navIconActive: { color: COLORS.purple },
  navLabel: { color: '#9A9BA0', fontSize: 10, fontWeight: '600' },
  navLabelActive: { color: COLORS.purple },
  statsCard: { backgroundColor: COLORS.card, borderRadius: 22, padding: 20, borderWidth: 1, borderColor: '#F0EEE8' },
  statsHeadline: { color: COLORS.ink, fontSize: 16, fontWeight: '700', marginTop: 7 },
  chartRow: { height: 175, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-end', marginTop: 20 },
  chartDay: { alignItems: 'center', justifyContent: 'flex-end', flex: 1, height: '100%' },
  chartCount: { fontSize: 10, color: COLORS.muted, marginBottom: 7 },
  chartTodayText: { color: COLORS.purple, fontWeight: '800' },
  chartTrack: { height: 112, width: 17, backgroundColor: '#F2F1EC', borderRadius: 9, justifyContent: 'flex-end', overflow: 'hidden' },
  chartBar: { width: '100%', borderRadius: 9, minHeight: 5 },
  chartLabel: { fontSize: 9, textTransform: 'capitalize', color: COLORS.muted, marginTop: 8 },
  statsLegend: { flexDirection: 'row', alignItems: 'center', marginTop: 18, gap: 7 },
  legendDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: COLORS.green },
  statsLegendText: { color: COLORS.muted, fontSize: 10 },
  statsTiles: { flexDirection: 'row', gap: 11, marginTop: 13 },
  statTile: { flex: 1, minHeight: 93, padding: 16, borderRadius: 18, backgroundColor: COLORS.greenPale, justifyContent: 'center' },
  statTilePeach: { backgroundColor: COLORS.peach },
  statTileValue: { color: COLORS.ink, fontSize: 25, fontWeight: '700' },
  statTileLabel: { color: COLORS.muted, fontSize: 10, marginTop: 4 },
  statsFootnote: { color: COLORS.muted, fontSize: 12, lineHeight: 19, textAlign: 'center', marginHorizontal: 16, marginTop: 20 },
  modalBackdrop: { flex: 1, backgroundColor: '#1F202B66', justifyContent: 'flex-end' },
  sheetWrap: { width: '100%', maxHeight: '92%' },
  sheet: { backgroundColor: COLORS.canvas, borderTopLeftRadius: 28, borderTopRightRadius: 28, paddingHorizontal: 24, paddingTop: 12, paddingBottom: Platform.OS === 'ios' ? 28 : 20, maxHeight: '100%' },
  sheetHandle: { width: 38, height: 4, borderRadius: 2, backgroundColor: '#D7D5CE', alignSelf: 'center', marginBottom: 23 },
  sheetEyebrow: { color: COLORS.purple, fontSize: 9, fontWeight: '800', letterSpacing: 1.8, marginBottom: 7 },
  sheetTitle: { color: COLORS.ink, fontSize: 26, fontWeight: '700', lineHeight: 31, letterSpacing: -0.6, marginBottom: 22 },
  inputLabel: { color: COLORS.muted, fontSize: 9, fontWeight: '800', letterSpacing: 1.3, marginBottom: 8 },
  textInput: { height: 52, borderRadius: 14, borderWidth: 1, borderColor: COLORS.line, backgroundColor: '#FFFFFF', paddingHorizontal: 15, color: COLORS.ink, fontSize: 14 },
  emojiLabel: { marginTop: 20 },
  emojiPicker: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, marginBottom: 23 },
  emojiOption: { width: 43, height: 43, borderRadius: 14, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: COLORS.line, alignItems: 'center', justifyContent: 'center' },
  emojiOptionSelected: { backgroundColor: COLORS.purplePale, borderColor: COLORS.purple },
  emojiOptionText: { fontSize: 21 },
  primaryButton: { minHeight: 52, borderRadius: 16, backgroundColor: COLORS.purple, alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  primaryButtonText: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  secondaryButton: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: COLORS.line },
  secondaryButtonText: { color: COLORS.ink },
  disabledButton: { opacity: 0.5 },
  pressed: { opacity: 0.82, transform: [{ scale: 0.99 }] },
  settingsRow: { backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: COLORS.line, borderRadius: 17, paddingVertical: 13, paddingHorizontal: 14, flexDirection: 'row', alignItems: 'center' },
  profileInputRow: { flexDirection: 'row', gap: 9 },
  profileHalf: { flex: 1 },
  languageRow: { flexDirection: 'row', gap: 6, padding: 5, borderRadius: 14, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: COLORS.line },
  languageOption: { flex: 1, minHeight: 38, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  languageOptionSelected: { backgroundColor: COLORS.purplePale },
  languageOptionText: { color: COLORS.muted, fontSize: 12, fontWeight: '600' },
  languageOptionTextSelected: { color: COLORS.purple, fontWeight: '800' },
  settingsCopy: { flex: 1, paddingRight: 8 },
  settingsTitle: { color: COLORS.ink, fontSize: 13, fontWeight: '700' },
  settingsDescription: { color: COLORS.muted, fontSize: 10, lineHeight: 15, marginTop: 4 },
  timeFieldRow: { height: 52, backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: COLORS.line, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14 },
  timeClock: { color: COLORS.purple, fontSize: 20, marginRight: 11 },
  timeInput: { color: COLORS.ink, fontWeight: '700', fontSize: 16, width: 64 },
  timeHint: { color: COLORS.muted, fontSize: 10, marginLeft: 'auto' },
  settingsNote: { color: COLORS.muted, fontSize: 10, lineHeight: 15, marginTop: 10, marginBottom: 12 },
  settingsDivider: { height: 1, backgroundColor: COLORS.line, marginVertical: 20 },
  planSettingsRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 4 },
  planSettingsIcon: { width: 35, height: 35, borderRadius: 12, backgroundColor: '#F5EBD7', alignItems: 'center', justifyContent: 'center', marginRight: 11 },
  manageLink: { color: COLORS.purple, fontWeight: '700', fontSize: 11 },
  paywallMark: { width: 54, height: 54, borderRadius: 19, backgroundColor: '#F5EBD7', alignItems: 'center', justifyContent: 'center', marginBottom: 18 },
  paywallMarkText: { color: '#A4782E', fontSize: 24, fontWeight: '700' },
  paywallDescription: { color: COLORS.muted, fontSize: 12, lineHeight: 19, marginTop: -10, marginBottom: 16 },
  benefitList: { gap: 11, marginBottom: 19 },
  benefitItem: { color: COLORS.ink, fontSize: 12, fontWeight: '600' },
  benefitCheck: { color: COLORS.green, fontWeight: '800' },
  offerState: { minHeight: 63, alignItems: 'center', justifyContent: 'center', gap: 7 },
  offerStateText: { color: COLORS.muted, fontSize: 10 },
  offerCard: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 13, borderRadius: 15, borderWidth: 1, borderColor: '#D6D2F6', backgroundColor: '#F4F2FF', marginBottom: 8 },
  offerList: { gap: 8, marginBottom: 8 },
  offerCardSelected: { borderColor: COLORS.purple, backgroundColor: '#F0EEFF' },
  offerRadio: { width: 18, height: 18, borderRadius: 9, borderWidth: 1.5, borderColor: '#B4B2C5', alignItems: 'center', justifyContent: 'center' },
  offerRadioSelected: { borderColor: COLORS.purple },
  offerRadioDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: COLORS.purple },
  offerCopy: { flex: 1 },
  offerTitle: { color: COLORS.ink, fontSize: 12, fontWeight: '700' },
  offerCaption: { color: COLORS.muted, fontSize: 9, lineHeight: 14, marginTop: 4, maxWidth: 195 },
  offerPrice: { color: COLORS.purple, fontSize: 13, fontWeight: '800', marginLeft: 'auto' },
  offerPlaceholder: { padding: 14, borderRadius: 15, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: COLORS.line, marginBottom: 8 },
  offerPlaceholderTitle: { color: COLORS.ink, fontSize: 11, fontWeight: '700' },
  offerPlaceholderText: { color: COLORS.muted, fontSize: 10, lineHeight: 15, marginTop: 4 },
  purchaseSpinner: { marginTop: 10 },
  restoreButton: { minHeight: 38, alignItems: 'center', justifyContent: 'center' },
  restoreText: { color: COLORS.purple, fontSize: 11, fontWeight: '700' },
  termsText: { color: '#8E8F94', fontSize: 9, lineHeight: 14, textAlign: 'center', marginTop: 4, marginBottom: 7 },
  deleteBackdrop: { flex: 1, backgroundColor: '#1F202B66', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28 },
  deleteBubble: { width: '100%', maxWidth: 360, borderRadius: 25, backgroundColor: '#FFFFFF', paddingHorizontal: 22, paddingTop: 22, paddingBottom: 18, alignItems: 'center', shadowColor: '#161721', shadowOpacity: 0.18, shadowRadius: 28, shadowOffset: { width: 0, height: 12 }, elevation: 12 },
  deleteIconBubble: { width: 46, height: 46, borderRadius: 16, backgroundColor: '#FCEDEA', alignItems: 'center', justifyContent: 'center', marginBottom: 13 },
  deleteIconBubbleText: { color: COLORS.danger, fontSize: 28, lineHeight: 31, fontWeight: '300' },
  deleteBubbleTitle: { color: COLORS.ink, fontSize: 19, fontWeight: '700', letterSpacing: -0.3 },
  deleteBubbleMessage: { color: COLORS.muted, fontSize: 12, lineHeight: 19, textAlign: 'center', marginTop: 8, marginBottom: 19 },
  deleteBubbleActions: { width: '100%', flexDirection: 'row', gap: 10 },
  deleteBubbleButton: { flex: 1, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  deleteCancelButton: { backgroundColor: '#F1F0EC' },
  deleteConfirmButton: { backgroundColor: COLORS.danger },
  deleteCancelText: { color: COLORS.ink, fontSize: 12, fontWeight: '700' },
  deleteConfirmText: { color: '#FFFFFF', fontSize: 12, fontWeight: '700' },
});
