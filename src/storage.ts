import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppData, DEFAULT_PREFERENCES, DEFAULT_PROFILE, STARTER_HABITS } from './model';

const DATA_KEY = 'rutin.app-data.v1';

export async function loadAppData(): Promise<AppData> {
  try {
    const saved = await AsyncStorage.getItem(DATA_KEY);
    if (!saved) return { habits: STARTER_HABITS, preferences: DEFAULT_PREFERENCES, profile: DEFAULT_PROFILE };
    const parsed = JSON.parse(saved) as Partial<AppData>;
    return {
      habits: Array.isArray(parsed.habits) ? parsed.habits : STARTER_HABITS,
      preferences: { ...DEFAULT_PREFERENCES, ...(parsed.preferences ?? {}) },
      profile: { ...DEFAULT_PROFILE, ...(parsed.profile ?? {}) },
    };
  } catch {
    return { habits: STARTER_HABITS, preferences: DEFAULT_PREFERENCES, profile: DEFAULT_PROFILE };
  }
}

export async function saveAppData(data: AppData): Promise<void> {
  await AsyncStorage.setItem(DATA_KEY, JSON.stringify(data));
}
