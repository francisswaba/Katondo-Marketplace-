import { Text, View } from 'react-native';
import { money, shortDate, type OrderSummary } from '../lib/orders';
import { useTheme } from './kit';
import { Card, Pill, Row, go, statusTone } from './ui';

export default function OrderList({ orders, labels, showBuyer }: { orders: OrderSummary[]; labels: Record<string, string>; showBuyer?: boolean }) {
  const { theme } = useTheme();
  return (
    <View>
      {orders.map((order) => (
        <Card key={order.id} onPress={() => go(`/orders/${order.id}`)} accessibilityLabel={`${order.title}, ${labels[order.status] ?? order.status}, ${money(order.totalMinor, order.currency)}`}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 4 }}>
              <Pill text={labels[order.status] ?? order.status} tone={statusTone(order.status)} />
              <Text style={{ color: theme.ink, fontSize: 16, fontWeight: '700' }} numberOfLines={2}>{order.title}</Text>
              <Text style={{ color: theme.muted, fontSize: 13 }}>{order.reference} · {showBuyer ? order.buyerName : order.sellerName} · {shortDate(order.createdAt)}</Text>
            </View>
            <Text style={{ color: theme.ink, fontSize: 16, fontWeight: '800' }}>{money(order.totalMinor, order.currency)}</Text>
          </Row>
        </Card>
      ))}
    </View>
  );
}
