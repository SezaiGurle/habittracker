export type Habit = {
  id: string;
  name: string;
  emoji: string;
  completedDates: string[];
  createdAt: string;
  reminderTime?: string;
};

export type Preferences = {
  language: 'tr' | 'en';
  darkMode: boolean;
};

export type UserProfile = {
  firstName: string;
  lastName: string;
  email: string;
};

export type AppData = {
  habits: Habit[];
  preferences: Preferences;
  profile: UserProfile;
};

export const DEFAULT_PREFERENCES: Preferences = {
  language: 'tr',
  darkMode: false,
};

export const DEFAULT_PROFILE: UserProfile = { firstName: '', lastName: '', email: '' };
export const STARTER_HABITS: Habit[] = [];

export function dateKey(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function isCompleteToday(habit: Habit, today: string = dateKey()): boolean {
  return habit.completedDates.includes(today);
}

export function habitStreak(habit: Habit): number {
  const completed = new Set(habit.completedDates);
  const cursor = new Date();
  if (!completed.has(dateKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (completed.has(dateKey(cursor))) {
    streak += 1;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}
