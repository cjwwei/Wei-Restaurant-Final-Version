import React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { useOrderSession } from '@/context/OrderSessionContext';

export function CartModal({
  visible,
  onClose,
}: {
  visible: boolean;
  onClose: () => void;
}) {
  const {
    carbonSummary,
    updateCart,
    lastOrderReceipt,
    clearReceipt,
    sessionId,
  } = useOrderSession();

  return (
    <Modal visible={visible} transparent animationType="slide">
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <View style={styles.sheetHeader}>
            <View>
              <Text style={styles.sheetTitle}>🛒 桌號 {sessionId} 同步購物車</Text>
              <Text style={styles.sheetSub}>
                {carbonSummary.esg_badge.icon} {carbonSummary.esg_badge.label}
              </Text>
            </View>
            <Pressable onPress={onClose} style={styles.closeBtn}>
              <Text style={styles.closeBtnText}>關閉</Text>
            </Pressable>
          </View>

          {lastOrderReceipt ? (
            <View style={styles.receiptBox}>
              <Text style={styles.receiptTitle}>✅ 點餐已送出！</Text>
              <Text style={styles.receiptNo}>
                單號：{lastOrderReceipt.order_no}
                {lastOrderReceipt.order_id ? `（訂單編號 #${lastOrderReceipt.order_id}）` : ''}
              </Text>
              <Text style={styles.receiptStat}>
                實付金額：NT${lastOrderReceipt.final_total}（惜食省下 NT${lastOrderReceipt.surplus_savings_ntd}）
              </Text>
              <Text style={styles.receiptStat}>
                本次碳排：{lastOrderReceipt.total_carbon_g}g CO₂e（較基準線減少 {lastOrderReceipt.carbon_saved_g}g）
              </Text>
              <Pressable
                onPress={() => {
                  clearReceipt();
                  onClose();
                }}
                style={styles.newOrderBtn}>
                <Text style={styles.newOrderBtnText}>繼續點餐</Text>
              </Pressable>
            </View>
          ) : carbonSummary.lines.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyEmoji}>🥗</Text>
              <Text style={styles.emptyText}>購物車目前是空的，請瀏覽菜單或使用語音點餐！</Text>
            </View>
          ) : (
            <>
              <ScrollView style={styles.list} showsVerticalScrollIndicator={false}>
                {carbonSummary.lines.map((line) => (
                  <View key={line.item_id} style={styles.lineCard}>
                    <View style={styles.lineLeft}>
                      <Text style={styles.lineEmoji}>{line.emoji}</Text>
                      <View style={styles.lineInfo}>
                        <Text style={styles.lineTitle}>{line.name_zh}</Text>
                        <Text style={styles.lineMeta}>
                          NT${line.unit_final_price}
                          {line.is_surplus ? ' · 惜食8折' : ''} · {line.carbon_g}g CO₂e
                        </Text>
                      </View>
                    </View>

                    <View style={styles.qtyBox}>
                      <Pressable
                        onPress={() => updateCart('remove', line.item_id, 1)}
                        style={styles.qtyBtn}>
                        <Text style={styles.qtyBtnText}>−</Text>
                      </Pressable>
                      <Text style={styles.qtyVal}>{line.quantity}</Text>
                      <Pressable
                        onPress={() => updateCart('add', line.item_id, 1)}
                        style={[styles.qtyBtn, styles.qtyBtnPlus]}>
                        <Text style={[styles.qtyBtnText, styles.qtyBtnPlusText]}>＋</Text>
                      </Pressable>
                    </View>
                  </View>
                ))}
              </ScrollView>

              <View style={styles.esgPanel}>
                <View style={styles.esgRow}>
                  <Text style={styles.esgLabel}>基準線碳排</Text>
                  <Text style={styles.esgVal}>{carbonSummary.total_baseline_carbon_g}g CO₂e</Text>
                </View>
                <View style={styles.esgRow}>
                  <Text style={styles.esgLabel}>本單實際碳排</Text>
                  <Text style={styles.esgVal}>{carbonSummary.total_carbon_g}g CO₂e</Text>
                </View>
                <View style={styles.esgRow}>
                  <Text style={styles.esgHighlightLabel}>🌱 減碳總量 / 惜食搶救</Text>
                  <Text style={styles.esgHighlightVal}>
                    -{carbonSummary.carbon_saved_g}g CO₂e · 救回 {carbonSummary.surplus_food_saved_g}g
                  </Text>
                </View>
              </View>

              <View style={styles.footerRow}>
                <View>
                  <Text style={styles.totalLabel}>
                    總計 {carbonSummary.total_items} 項
                    {carbonSummary.surplus_savings_ntd > 0
                      ? `（已省 NT$${carbonSummary.surplus_savings_ntd}）`
                      : ''}
                  </Text>
                  <Text style={styles.totalPrice}>NT${carbonSummary.final_total}</Text>
                </View>

                <View style={styles.footerBtns}>
                  <Pressable onPress={() => updateCart('clear')} style={styles.clearBtn}>
                    <Text style={styles.clearBtnText}>清空</Text>
                  </Pressable>
                  <Pressable onPress={() => updateCart('checkout')} style={styles.checkoutBtn}>
                    <Text style={styles.checkoutBtnText}>送出點餐</Text>
                  </Pressable>
                </View>
              </View>
            </>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    maxHeight: '85%',
  },
  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  sheetTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  sheetSub: {
    fontSize: 12,
    color: '#059669',
    fontWeight: '700',
    marginTop: 2,
  },
  closeBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  closeBtnText: {
    color: '#334155',
    fontWeight: '700',
    fontSize: 13,
  },
  list: {
    maxHeight: 280,
  },
  lineCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#F1F5F9',
  },
  lineLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
  },
  lineEmoji: {
    fontSize: 26,
  },
  lineInfo: {
    flex: 1,
  },
  lineTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#0F172A',
  },
  lineMeta: {
    fontSize: 12,
    color: '#64748B',
    marginTop: 2,
  },
  qtyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  qtyBtn: {
    width: 30,
    height: 30,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    alignItems: 'center',
    justifyContent: 'center',
  },
  qtyBtnPlus: {
    backgroundColor: '#059669',
  },
  qtyBtnText: {
    fontSize: 16,
    fontWeight: '800',
    color: '#334155',
  },
  qtyBtnPlusText: {
    color: '#FFFFFF',
  },
  qtyVal: {
    minWidth: 20,
    textAlign: 'center',
    fontWeight: '800',
    color: '#0F172A',
  },
  esgPanel: {
    backgroundColor: '#ECFDF5',
    borderRadius: 14,
    padding: 12,
    marginTop: 12,
    gap: 4,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  esgRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  esgLabel: {
    fontSize: 12,
    color: '#065F46',
  },
  esgVal: {
    fontSize: 12,
    fontWeight: '700',
    color: '#065F46',
  },
  esgHighlightLabel: {
    fontSize: 13,
    fontWeight: '800',
    color: '#047857',
  },
  esgHighlightVal: {
    fontSize: 13,
    fontWeight: '800',
    color: '#047857',
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 16,
  },
  totalLabel: {
    fontSize: 12,
    color: '#64748B',
  },
  totalPrice: {
    fontSize: 22,
    fontWeight: '900',
    color: '#0F172A',
  },
  footerBtns: {
    flexDirection: 'row',
    gap: 10,
  },
  clearBtn: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#F1F5F9',
  },
  clearBtnText: {
    color: '#475569',
    fontWeight: '700',
  },
  checkoutBtn: {
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: '#059669',
  },
  checkoutBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 15,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 40,
    gap: 10,
  },
  emptyEmoji: {
    fontSize: 44,
  },
  emptyText: {
    color: '#64748B',
    fontSize: 14,
    textAlign: 'center',
  },
  receiptBox: {
    backgroundColor: '#ECFDF5',
    borderRadius: 18,
    padding: 20,
    alignItems: 'center',
    gap: 8,
  },
  receiptTitle: {
    fontSize: 20,
    fontWeight: '900',
    color: '#065F46',
  },
  receiptNo: {
    fontSize: 14,
    fontWeight: '700',
    color: '#047857',
  },
  receiptStat: {
    fontSize: 14,
    color: '#064E3B',
    textAlign: 'center',
  },
  newOrderBtn: {
    marginTop: 10,
    backgroundColor: '#059669',
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 12,
  },
  newOrderBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
  },
});
