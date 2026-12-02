import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Notifications from 'expo-notifications';
import { Habit } from './model';

const IDS_KEY = 'rutin.daily-reminder-ids.v1';

export async function requestReminderPermission(language: 'tr' | 'en'): Promise<boolean> {
  await Notifications.setNotificationChannelAsync('daily-reminders', {
    name: language === 'tr' ? 'Alışkanlık hatırlatmaları' : 'Habit reminders',
    importance: Notifications.AndroidImportance.DEFAULT,
    vibrationPattern: [0, 180, 120, 180],
    lightColor: '#7772E8',
  });
  const current = await Notifications.getPermissionsAsync();
  const result = current.granted ? current : await Notifications.requestPermissionsAsync();
  return result.granted;
}

export async function syncDailyReminders(habits: Habit[], premium: boolean, language: 'tr' | 'en'): Promise<void> {
  const previousIds = await AsyncStorage.getItem(IDS_KEY);
  if (previousIds) {
    let ids: string[] = [];
    try {
      ids = JSON.parse(previousIds) as string[];
    } catch {
      await AsyncStorage.removeItem(IDS_KEY);
    }
    await Promise.all(
      ids.map((id) =>
        Notifications.cancelScheduledNotificationAsync(id).catch(() => undefined),
      ),
    );
  }

  const reminderHabits = premium ? habits.filter((habit) => Boolean(habit.reminderTime)) : [];
  if (reminderHabits.length === 0) {
    await AsyncStorage.removeItem(IDS_KEY);
    return;
  }

  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted) {
    await AsyncStorage.removeItem(IDS_KEY);
    return;
  }

  const ids: string[] = [];
  for (const habit of reminderHabits) {
    const [hour, minute] = (habit.reminderTime ?? '').split(':').map(Number);
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) continue;
    try {
      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: language === 'tr' ? `${habit.emoji} ${habit.name} zamanı` : `${habit.emoji} Time for ${habit.name}`,
          body: language === 'tr' ? 'Bugünkü alışkanlığını tamamlamayı unutma.' : 'Remember to check off today’s habit.',
          data: { screen: 'today', habitId: habit.id },
          sound: false,
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DAILY,
          hour,
          minute,
          channelId: 'daily-reminders',
        },
      });
      ids.push(id);
    } catch {
      // Keep other habit reminders scheduled if the OS rejects one request.
    }
  }

  await AsyncStorage.setItem(IDS_KEY, JSON.stringify(ids));
}
