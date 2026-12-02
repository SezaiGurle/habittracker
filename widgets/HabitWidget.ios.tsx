import { HStack, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font, padding } from '@expo/ui/swift-ui/modifiers';
import { createWidget } from 'expo-widgets';

export type HabitWidgetProps = {
  todayLabel: string;
  done: number;
  total: number;
  premium: boolean;
  language: 'tr' | 'en';
  items: { id: string; name: string; emoji: string; completed: boolean }[];
};

const HabitWidget = (props: HabitWidgetProps) => {
  'widget';
  return (
    <VStack modifiers={[containerBackground('#F4F2EC', 'widget'), padding({ all: 14 })]}>
      <Text modifiers={[font({ weight: 'bold' })]}>RUTİN · {props.todayLabel}</Text>
      {props.premium
        ? <Text>{props.done}/{props.total} {props.language === 'tr' ? 'alışkanlık tamamlandı' : 'habits completed'}</Text>
        : <Text>✦ RUTİN PLUS · {props.language === 'tr' ? 'Widget kilitli' : 'Widget locked'}</Text>}
      {props.premium && props.items.slice(0, 3).map((item) => (
          <HStack key={item.id}>
            <Text>{item.completed ? '✓' : '○'}</Text>
            <Text>{item.emoji} {item.name}</Text>
          </HStack>
        ))}
    </VStack>
  );
};

export default createWidget('HabitWidget', HabitWidget, {
  todayLabel: 'Bugün',
  done: 0,
  total: 0,
  premium: false,
  language: 'tr',
  items: [],
});
