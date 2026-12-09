import { useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CartModal } from '@/components/CartModal';
import { SessionHeader } from '@/components/SessionHeader';
import { useOrderSession } from '@/context/OrderSessionContext';
import { MenuItem } from '@/types/order';

const FILTER_TABS = [
  { key: 'all', label: '全部餐點' },
  { key: 'surplus', label: '今日優惠8折' },
  { key: 'low_carbon', label: '低碳優選' },
  { key: 'main', label: '主餐' },
  { key: 'appetizer', label: '開胃菜' },
  { key: 'side', label: '副餐沙拉' },
  { key: 'soup', label: '湯品' },
  { key: 'drink', label: '飲品' },
  { key: 'dessert', label: '甜點' },
];

export default function MenuOrderingScreen() {
  const {
    menu,
    cart,
    carbonSummary,
    updateCart,
    setRole,
  } = useOrderSession();

  const [activeFilter, setActiveFilter] = useState<string>('all');
  const [cartVisible, setCartVisible] = useState<boolean>(false);

  useFocusEffect(
    useCallback(() => {
      setRole('mobile');
    }, [setRole])
  );

  const filteredMenu = useMemo(() => {
    return menu.filter((item) => {
      if (activeFilter === 'all') return true;
      if (activeFilter === 'surplus') return item.is_surplus;
      if (activeFilter === 'low_carbon') return item.carbon_g <= item.baseline_carbon_g * 0.6;
      return item.category === activeFilter;
    });
  }, [menu, activeFilter]);

  const renderMenuCard = ({ item }: { item: MenuItem }) => {
    const qty = cart[item.item_id] ?? 0;
    const isLowCarbon = item.carbon_g <= item.baseline_carbon_g * 0.65;
    const isHighCarbon = item.carbon_g > item.baseline_carbon_g;

    return (
      <View style={[styles.card, !item.available && styles.cardDisabled]}>
        <View style={styles.cardTopRow}>
          <View style={styles.emojiBox}>
            <Text style={styles.cardEmoji}>{item.emoji}</Text>
          </View>
          <View style={styles.cardTitleBlock}>
            <View style={styles.titleLine}>
              <Text style={styles.itemNameZh} numberOfLines={1}>
                {item.name_zh}
              </Text>
              {item.is_surplus && (
                <View style={styles.surplusBadge}>
                  <Text style={styles.surplusBadgeText}>今天優惠 8 折</Text>
                </View>
              )}
              {!item.available && (
                <View style={styles.soldOutBadge}>
                  <Text style={styles.soldOutBadgeText}>今日售完</Text>
                </View>
              )}
            </View>
            <Text style={styles.itemNameEn} numberOfLines={1}>
              {item.name}
            </Text>
            <Text style={styles.itemDesc} numberOfLines={2}>
              {item.description_zh}
            </Text>
          </View>
        </View>

        <View style={styles.tagRow}>
          <View
            style={[
              styles.carbonPill,
              isLowCarbon
                ? styles.carbonPillLow
                : isHighCarbon
                  ? styles.carbonPillHigh
                  : styles.carbonPillMid,
            ]}>
            <Text
              style={[
                styles.carbonPillText,
                isLowCarbon
                  ? styles.carbonTextLow
                  : isHighCarbon
                    ? styles.carbonTextHigh
                    : styles.carbonTextMid,
              ]}>
              🌍 {item.carbon_g}g CO₂e
            </Text>
          </View>
          {item.tags.slice(0, 3).map((tag) => (
            <View key={tag} style={styles.tagChip}>
              <Text style={styles.tagChipText}>#{tag}</Text>
            </View>
          ))}
        </View>

        <View style={styles.cardBottomRow}>
          <View>
            <View style={styles.priceRow}>
              <Text style={styles.finalPrice}>NT${item.final_price}</Text>
              {item.is_surplus && (
                <Text style={styles.origPrice}>NT${item.price}</Text>
              )}
            </View>
            <Text style={styles.allergenText} numberOfLines={1}>
              過敏原：{item.allergens}
            </Text>
          </View>

          {item.available ? (
            <View style={styles.qtyControl}>
              {qty > 0 ? (
                <>
                  <Pressable
                    onPress={() => updateCart('remove', item.item_id, 1)}
                    style={styles.minusBtn}>
                    <Text style={styles.minusBtnText}>−</Text>
                  </Pressable>
                  <Text style={styles.qtyText}>{qty}</Text>
                </>
              ) : null}
              <Pressable
                onPress={() => updateCart('add', item.item_id, 1)}
                style={styles.plusBtn}>
                <Text style={styles.plusBtnText}>＋</Text>
              </Pressable>
            </View>
          ) : (
            <Text style={styles.unavailableHint}>暫停供應</Text>
          )}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <SessionHeader title="Wei-Restaurant" subtitle="觸控點餐系統" showVoiceButton />

      <View style={styles.esgStrip}>
        <Text style={styles.esgStripBadge}>
          {carbonSummary.esg_badge.icon} {carbonSummary.esg_badge.label}
        </Text>
        <Text style={styles.esgStripMetric}>
          已減碳 {carbonSummary.carbon_saved_g}g · 價錢省 NT${carbonSummary.surplus_savings_ntd}
        </Text>
      </View>

      <View style={styles.filterContainer}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterScroll}>
          {FILTER_TABS.map((tab) => {
            const active = activeFilter === tab.key;
            return (
              <Pressable
                key={tab.key}
                onPress={() => setActiveFilter(tab.key)}
                style={[styles.filterChip, active && styles.filterChipActive]}>
                <Text style={[styles.filterText, active && styles.filterTextActive]}>
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>

      <FlatList
        data={filteredMenu}
        keyExtractor={(item) => String(item.item_id)}
        renderItem={renderMenuCard}
        contentContainerStyle={styles.listContent}
        showsVerticalScrollIndicator={false}
      />

      {/* Bottom Dock: Clean Cart Summary Bar Only */}
      <View style={styles.bottomDock}>
        <Pressable onPress={() => setCartVisible(true)} style={styles.cartSummaryBar}>
          <View style={styles.cartLeft}>
            <View style={styles.cartCountBubble}>
              <Text style={styles.cartCountText}>{carbonSummary.total_items}</Text>
            </View>
            <View>
              <Text style={styles.cartTotalText}>NT${carbonSummary.final_total}</Text>
              <Text style={styles.cartCarbonText}>
                🌱 減碳 {carbonSummary.carbon_saved_g}g CO₂e（點擊查看購物車）
              </Text>
            </View>
          </View>
          <Text style={styles.cartArrow}>結帳明細 ▸</Text>
        </Pressable>
      </View>

      <CartModal visible={cartVisible} onClose={() => setCartVisible(false)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F8FAFC',
  },
  esgStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#D1FAE5',
  },
  esgStripBadge: {
    fontSize: 12,
    fontWeight: '800',
    color: '#065F46',
  },
  esgStripMetric: {
    fontSize: 12,
    fontWeight: '700',
    color: '#047857',
  },
  filterContainer: {
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
  },
  filterScroll: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 8,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#F1F5F9',
  },
  filterChipActive: {
    backgroundColor: '#0F172A',
  },
  filterText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
  },
  filterTextActive: {
    color: '#FFFFFF',
  },
  listContent: {
    padding: 14,
    gap: 12,
    paddingBottom: 20,
  },
  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 2,
  },
  cardDisabled: {
    opacity: 0.55,
  },
  cardTopRow: {
    flexDirection: 'row',
    gap: 12,
  },
  emojiBox: {
    width: 56,
    height: 56,
    borderRadius: 14,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cardEmoji: {
    fontSize: 30,
  },
  cardTitleBlock: {
    flex: 1,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexWrap: 'wrap',
  },
  itemNameZh: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
    flexShrink: 1,
  },
  surplusBadge: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  surplusBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#B45309',
  },
  soldOutBadge: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  soldOutBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#B91C1C',
  },
  itemNameEn: {
    fontSize: 11,
    color: '#64748B',
    marginTop: 1,
  },
  itemDesc: {
    fontSize: 12,
    color: '#475569',
    marginTop: 4,
    lineHeight: 17,
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  carbonPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  carbonPillLow: {
    backgroundColor: '#DCFCE7',
  },
  carbonPillMid: {
    backgroundColor: '#E0F2FE',
  },
  carbonPillHigh: {
    backgroundColor: '#FEE2E2',
  },
  carbonPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  carbonTextLow: {
    color: '#166534',
  },
  carbonTextMid: {
    color: '#075985',
  },
  carbonTextHigh: {
    color: '#991B1B',
  },
  tagChip: {
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#E2E8F0',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
  },
  tagChipText: {
    fontSize: 11,
    color: '#475569',
    fontWeight: '600',
  },
  cardBottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F9',
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  finalPrice: {
    fontSize: 18,
    fontWeight: '900',
    color: '#0F172A',
  },
  origPrice: {
    fontSize: 13,
    color: '#94A3B8',
    textDecorationLine: 'line-through',
  },
  allergenText: {
    fontSize: 11,
    color: '#94A3B8',
    marginTop: 2,
    maxWidth: 200,
  },
  qtyControl: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  minusBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  minusBtnText: {
    fontSize: 18,
    fontWeight: '800',
    color: '#334155',
  },
  qtyText: {
    minWidth: 20,
    textAlign: 'center',
    fontSize: 15,
    fontWeight: '800',
    color: '#0F172A',
  },
  plusBtn: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: '#059669',
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusBtnText: {
    fontSize: 18,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  unavailableHint: {
    fontSize: 12,
    fontWeight: '700',
    color: '#94A3B8',
  },
  bottomDock: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 10,
  },
  cartSummaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#0F172A',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  cartLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cartCountBubble: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: '#10B981',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartCountText: {
    color: '#FFFFFF',
    fontWeight: '900',
    fontSize: 14,
  },
  cartTotalText: {
    color: '#FFFFFF',
    fontSize: 16,
    fontWeight: '900',
  },
  cartCarbonText: {
    color: '#6EE7B7',
    fontSize: 11,
    fontWeight: '600',
  },
  cartArrow: {
    color: '#F8FAFC',
    fontWeight: '700',
    fontSize: 13,
  },
});
