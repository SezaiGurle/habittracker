import { Column, Row, Text } from '@expo/ui/jetpack-compose';
import { background, cornerRadius, paddingAll } from '@expo/ui/jetpack-compose/modifiers';
import { createWidget } from 'expo-widgets';
import type { HabitWidgetProps } from './HabitWidget.ios';

const HabitWidget = (props: HabitWidgetProps) => {
  'widget';
  return (
    <Column modifiers={[background('#F4F2EC'), cornerRadius(20), paddingAll(14)]}>
      <Text>RUTİN · {props.todayLabel}</Text>
      {props.premium
        ? <Text>{props.done}/{props.total} {props.language === 'tr' ? 'alışkanlık tamamlandı' : 'habits completed'}</Text>
        : <Text>✦ RUTİN PLUS · {props.language === 'tr' ? 'Widget kilitli' : 'Widget locked'}</Text>}
      {props.premium && props.items.slice(0, 3).map((item) => (
          <Row key={item.id}>
            <Text>{item.completed ? '✓' : '○'}</Text>
            <Text>{item.emoji} {item.name}</Text>
          </Row>
        ))}
    </Column>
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
