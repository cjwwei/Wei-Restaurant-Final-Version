import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { useOrderSession } from '@/context/OrderSessionContext';

const ALL_KIOSK_TAGS = [
  '低碳減排',
  '今天優惠搶救',
  '8折優惠',
  '植蔬飲食',
  '海味鮮選',
  '海鮮',
  '義式麵飯',
  '主廚排餐',
  '高蛋白',
  '無牛肉',
  '暖心湯品',
  '特調飲品',
  '手作甜點',
];

export default function KioskMirrorScreen() {
  const { width } = useWindowDimensions();
  const isWide = width >= 860;

  const {
    sessionId,
    setSessionId,
    wsConnected,
    clients,
    menu,
    carbonSummary,
    highlightedItemIds,
    highlightedTags,
    partialTranscript,
    lastTranscript,
    lastAiReply,
    nudgeTip,
    isListening,
    setRole,
    updateCart,
  } = useOrderSession();

  useFocusEffect(
    useCallback(() => {
      setRole('kiosk');
      return () => {
        setRole('mobile');
      };
    }, [setRole])
  );

  const spotlightItems = useMemo(() => {
    const byId = new Map(menu.map((m) => [m.item_id, m]));
    const matched = highlightedItemIds
      .map((id) => byId.get(id))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    if (matched.length > 0) return matched;
    return menu.filter((m) => m.is_surplus || m.item_id === 103).slice(0, 4);
  }, [menu, highlightedItemIds]);

  const carbonProgressPct = useMemo(() => {
    if (carbonSummary.total_baseline_carbon_g <= 0) return 0;
    const ratio =
      (carbonSummary.total_carbon_g / carbonSummary.total_baseline_carbon_g) * 100;
    return Math.min(130, Math.round(ratio));
  }, [carbonSummary]);

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      {/* Top Kiosk Banner */}
      <View style={styles.topBar}>
        <View style={styles.brandRow}>
          <Text style={styles.brandLogo}>🖥️</Text>
          <View>
            <Text style={styles.brandTitle}>Wei-Restaurant · Kiosk 即時鏡射畫布</Text>
            <Text style={styles.brandSub}>
              FastAPI WebSocket Pub/Sub · 手機 {clients.mobile} 台 / Kiosk {clients.kiosk} 台連線中
            </Text>
          </View>
        </View>

        <View style={styles.topActions}>
          <View style={styles.tableSwitcher}>
            {['A1', 'A2', 'B1', 'VIP1'].map((t) => (
              <Pressable
                key={t}
                onPress={() => setSessionId(t)}
                style={[styles.tablePill, sessionId === t && styles.tablePillActive]}>
                <Text
                  style={[
                    styles.tablePillText,
                    sessionId === t && styles.tablePillTextActive,
                  ]}>
                  桌 {t}
                </Text>
              </Pressable>
            ))}
          </View>

          <View style={styles.wsPill}>
            <View style={[styles.wsDot, wsConnected ? styles.wsOn : styles.wsOff]} />
            <Text style={styles.wsText}>{wsConnected ? '即時同步' : '重連中'}</Text>
          </View>

          <Pressable onPress={() => router.replace('/')} style={styles.exitBtn}>
            <Text style={styles.exitBtnText}>📱 回手機點餐</Text>
          </Pressable>
        </View>
      </View>

      {/* Main Split Canvas */}
      <View style={[styles.body, isWide ? styles.bodyWide : styles.bodyStacked]}>
        {/* Left: Mirror Canvas + Glowing Tags + Enlarged Candidate Cards */}
        <ScrollView
          style={isWide ? styles.leftCol : styles.fullCol}
          contentContainerStyle={styles.leftContent}
          showsVerticalScrollIndicator={false}>
          {/* Live Voice & STT Ticker */}
          <View style={[styles.mirrorBox, isListening && styles.mirrorBoxListening]}>
            <View style={styles.mirrorHeader}>
              <Text style={styles.mirrorLabel}>
                {isListening
                  ? '🔴 手機麥克風即時串流中...'
                  : '🎙️ 語音串流鏡射區 (STREAMING STT)'}
              </Text>
              <Text style={styles.sessionTag}>SESSION: {sessionId}</Text>
            </View>
            <Text style={styles.mirrorTranscript}>
              {partialTranscript || lastTranscript
                ? `「${partialTranscript || lastTranscript}」`
                : '等待手機端點擊語音按鍵開始說話，標籤與推薦卡片將即時發光同步...'}
            </Text>
            {lastAiReply ? (
              <View style={styles.aiReplyBanner}>
                <Text style={styles.aiReplyBannerTitle}>🤖 AI 綠色助推回覆：</Text>
                <Text style={styles.aiReplyBannerBody}>{lastAiReply}</Text>
                {nudgeTip ? <Text style={styles.nudgeInline}>🌿 {nudgeTip}</Text> : null}
              </View>
            ) : null}
          </View>

          {/* Glowing Tag Wall */}
          <View style={styles.panelBox}>
            <Text style={styles.panelTitle}>✨ 語意標籤發光牆（即時高亮觸發）</Text>
            <View style={styles.tagWall}>
              {ALL_KIOSK_TAGS.map((tag) => {
                const glowing = highlightedTags.includes(tag);
                return (
                  <View
                    key={tag}
                    style={[styles.wallTag, glowing && styles.wallTagGlowing]}>
                    <Text
                      style={[
                        styles.wallTagText,
                        glowing && styles.wallTagTextGlowing,
                      ]}>
                      {glowing ? `✨ #${tag}` : `#${tag}`}
                    </Text>
                  </View>
                );
              })}
            </View>
          </View>

          {/* Enlarged Candidate Cards */}
          <View style={styles.panelBox}>
            <Text style={styles.panelTitle}>
              {highlightedItemIds.length > 0
                ? '🌟 AI 候選餐點放大舞台（Function Calling: highlight）'
                : '🌿 今日 ESG 今天優惠與低碳焦點'}
            </Text>
            <View style={styles.spotlightGrid}>
              {spotlightItems.map((item) => {
                const isSpotlight = highlightedItemIds.includes(item.item_id);
                return (
                  <View
                    key={item.item_id}
                    style={[
                      styles.spotCard,
                      isWide && styles.spotCardWide,
                      isSpotlight && styles.spotCardGlowing,
                    ]}>
                    <View style={styles.spotHead}>
                      <Text style={styles.spotEmoji}>{item.emoji}</Text>
                      <View style={styles.spotBadges}>
                        {item.is_surplus && (
                          <Text style={styles.spotSurplus}>今天優惠 8 折</Text>
                        )}
                        <Text style={styles.spotCarbon}>{item.carbon_g}g CO₂e</Text>
                      </View>
                    </View>
                    <Text style={styles.spotName}>{item.name_zh}</Text>
                    <Text style={styles.spotNameEn}>{item.name}</Text>
                    <Text style={styles.spotDesc}>{item.description_zh}</Text>
                    <View style={styles.spotFooter}>
                      <View>
                        <Text style={styles.spotPrice}>NT${item.final_price}</Text>
                        {item.carbon_saved_vs_baseline_g > 0 && (
                          <Text style={styles.spotSaved}>
                            減碳 -{item.carbon_saved_vs_baseline_g}g
                          </Text>
                        )}
                      </View>
                      <Pressable
                        onPress={() => updateCart('add', item.item_id, 1)}
                        style={styles.spotAddBtn}>
                        <Text style={styles.spotAddBtnText}>＋ 同步加購</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </View>
          </View>
        </ScrollView>

        {/* Right: Dynamic Synced Cart + ESG Carbon Dashboard */}
        <View style={isWide ? styles.rightCol : styles.fullColBottom}>
          <View style={styles.esgMeterCard}>
            <Text style={styles.esgMeterTitle}>🌍 ESG 減碳總量儀表板</Text>
            <View style={styles.badgeDisplay}>
              <Text style={styles.badgeIcon}>{carbonSummary.esg_badge.icon}</Text>
              <View>
                <Text style={styles.badgeLabel}>{carbonSummary.esg_badge.label}</Text>
                <Text style={styles.badgeSaved}>
                  已省下 {carbonSummary.carbon_saved_g}g CO₂e · 今天優惠省 NT$
                  {carbonSummary.surplus_savings_ntd}
                </Text>
              </View>
            </View>

            <View style={styles.barWrap}>
              <View style={styles.barLabels}>
                <Text style={styles.barText}>
                  實際碳排 {carbonSummary.total_carbon_g}g
                </Text>
                <Text style={styles.barText}>
                  基準線 {carbonSummary.total_baseline_carbon_g}g
                </Text>
              </View>
              <View style={styles.barTrack}>
                <View
                  style={[
                    styles.barFill,
                    {
                      width: `${Math.min(100, carbonProgressPct)}%`,
                      backgroundColor:
                        carbonSummary.net_carbon_saved_g >= 0 ? '#10B981' : '#F59E0B',
                    },
                  ]}
                />
              </View>
            </View>
          </View>

          <View style={styles.cartPanel}>
            <View style={styles.cartPanelHead}>
              <Text style={styles.cartPanelTitle}>
                🛒 即時同步購物車（{carbonSummary.total_items}）
              </Text>
              <Text style={styles.cartPanelTotal}>NT${carbonSummary.final_total}</Text>
            </View>

            <ScrollView style={styles.cartList} showsVerticalScrollIndicator={false}>
              {carbonSummary.lines.length === 0 ? (
                <Text style={styles.emptyCartText}>
                  尚未加入品項。手機點擊或語音下單後，品項會毫秒級同步顯示於此。
                </Text>
              ) : (
                carbonSummary.lines.map((line) => (
                  <View key={line.item_id} style={styles.cartRow}>
                    <Text style={styles.cartRowEmoji}>{line.emoji}</Text>
                    <View style={styles.cartRowInfo}>
                      <Text style={styles.cartRowName}>{line.name_zh}</Text>
                      <Text style={styles.cartRowMeta}>
                        x{line.quantity} · {line.carbon_g}g CO₂e
                      </Text>
                    </View>
                    <Text style={styles.cartRowPrice}>NT${line.line_final_total}</Text>
                  </View>
                ))
              )}
            </ScrollView>
          </View>
        </View>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#020617',
  },
  topBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
    backgroundColor: '#0F172A',
    borderBottomWidth: 1,
    borderBottomColor: '#1E293B',
    gap: 10,
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  brandLogo: {
    fontSize: 28,
  },
  brandTitle: {
    color: '#F8FAFC',
    fontSize: 17,
    fontWeight: '900',
  },
  brandSub: {
    color: '#6EE7B7',
    fontSize: 12,
    fontWeight: '600',
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
  },
  tableSwitcher: {
    flexDirection: 'row',
    gap: 6,
  },
  tablePill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: '#1E293B',
  },
  tablePillActive: {
    backgroundColor: '#059669',
  },
  tablePillText: {
    color: '#94A3B8',
    fontWeight: '700',
    fontSize: 12,
  },
  tablePillTextActive: {
    color: '#FFFFFF',
  },
  wsPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#1E293B',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
  },
  wsDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  wsOn: {
    backgroundColor: '#10B981',
  },
  wsOff: {
    backgroundColor: '#F59E0B',
  },
  wsText: {
    color: '#E2E8F0',
    fontSize: 12,
    fontWeight: '700',
  },
  exitBtn: {
    backgroundColor: '#334155',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  exitBtnText: {
    color: '#F8FAFC',
    fontWeight: '700',
    fontSize: 12,
  },
  body: {
    flex: 1,
    padding: 16,
    gap: 16,
  },
  bodyWide: {
    flexDirection: 'row',
  },
  bodyStacked: {
    flexDirection: 'column',
  },
  leftCol: {
    flex: 2.2,
  },
  rightCol: {
    flex: 1,
    gap: 14,
  },
  fullCol: {
    flex: 1,
  },
  fullColBottom: {
    gap: 12,
  },
  leftContent: {
    gap: 16,
    paddingBottom: 20,
  },
  mirrorBox: {
    backgroundColor: '#0F172A',
    borderRadius: 20,
    padding: 18,
    borderWidth: 1.5,
    borderColor: '#1E293B',
  },
  mirrorBoxListening: {
    borderColor: '#EF4444',
    shadowColor: '#EF4444',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: 14,
  },
  mirrorHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  mirrorLabel: {
    color: '#34D399',
    fontSize: 12,
    fontWeight: '800',
  },
  sessionTag: {
    color: '#94A3B8',
    fontSize: 11,
    fontWeight: '700',
  },
  mirrorTranscript: {
    color: '#F8FAFC',
    fontSize: 22,
    fontWeight: '800',
    lineHeight: 32,
  },
  aiReplyBanner: {
    marginTop: 14,
    backgroundColor: '#064E3B',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: '#10B981',
  },
  aiReplyBannerTitle: {
    color: '#6EE7B7',
    fontSize: 12,
    fontWeight: '800',
    marginBottom: 4,
  },
  aiReplyBannerBody: {
    color: '#ECFDF5',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 22,
  },
  nudgeInline: {
    marginTop: 6,
    color: '#FDE68A',
    fontSize: 12,
    fontWeight: '700',
  },
  panelBox: {
    backgroundColor: '#0F172A',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  panelTitle: {
    color: '#E2E8F0',
    fontSize: 14,
    fontWeight: '800',
    marginBottom: 12,
  },
  tagWall: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  wallTag: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
  },
  wallTagGlowing: {
    backgroundColor: '#059669',
    borderColor: '#6EE7B7',
    shadowColor: '#34D399',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.7,
    shadowRadius: 12,
    transform: [{ scale: 1.06 }],
  },
  wallTagText: {
    color: '#94A3B8',
    fontSize: 13,
    fontWeight: '700',
  },
  wallTagTextGlowing: {
    color: '#FFFFFF',
    fontWeight: '900',
  },
  spotlightGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  spotCard: {
    width: '100%',
    backgroundColor: '#1E293B',
    borderRadius: 18,
    padding: 16,
    borderWidth: 1.5,
    borderColor: '#334155',
  },
  spotCardWide: {
    width: '48.5%',
  },
  spotCardGlowing: {
    backgroundColor: '#064E3B',
    borderColor: '#34D399',
    shadowColor: '#34D399',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.45,
    shadowRadius: 14,
  },
  spotHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  spotEmoji: {
    fontSize: 34,
  },
  spotBadges: {
    flexDirection: 'row',
    gap: 6,
  },
  spotSurplus: {
    backgroundColor: '#F59E0B',
    color: '#0F172A',
    fontSize: 11,
    fontWeight: '900',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  spotCarbon: {
    backgroundColor: '#0F172A',
    color: '#6EE7B7',
    fontSize: 11,
    fontWeight: '800',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  spotName: {
    color: '#F8FAFC',
    fontSize: 18,
    fontWeight: '900',
    marginTop: 10,
  },
  spotNameEn: {
    color: '#94A3B8',
    fontSize: 12,
    marginTop: 2,
  },
  spotDesc: {
    color: '#CBD5E1',
    fontSize: 13,
    marginTop: 6,
    lineHeight: 19,
  },
  spotFooter: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: 12,
  },
  spotPrice: {
    color: '#FFFFFF',
    fontSize: 20,
    fontWeight: '900',
  },
  spotSaved: {
    color: '#6EE7B7',
    fontSize: 11,
    fontWeight: '700',
  },
  spotAddBtn: {
    backgroundColor: '#10B981',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 10,
  },
  spotAddBtnText: {
    color: '#022C22',
    fontWeight: '900',
    fontSize: 13,
  },
  esgMeterCard: {
    backgroundColor: '#064E3B',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#10B981',
  },
  esgMeterTitle: {
    color: '#6EE7B7',
    fontSize: 12,
    fontWeight: '800',
  },
  badgeDisplay: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 10,
  },
  badgeIcon: {
    fontSize: 34,
  },
  badgeLabel: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '900',
  },
  badgeSaved: {
    color: '#A7F3D0',
    fontSize: 12,
    fontWeight: '700',
    marginTop: 2,
  },
  barWrap: {
    marginTop: 14,
  },
  barLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  barText: {
    color: '#D1FAE5',
    fontSize: 11,
    fontWeight: '700',
  },
  barTrack: {
    height: 10,
    backgroundColor: '#022C22',
    borderRadius: 999,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 999,
  },
  cartPanel: {
    flex: 1,
    backgroundColor: '#0F172A',
    borderRadius: 20,
    padding: 16,
    borderWidth: 1,
    borderColor: '#1E293B',
  },
  cartPanelHead: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1E293B',
  },
  cartPanelTitle: {
    color: '#F8FAFC',
    fontSize: 15,
    fontWeight: '800',
  },
  cartPanelTotal: {
    color: '#34D399',
    fontSize: 20,
    fontWeight: '900',
  },
  cartList: {
    marginTop: 10,
  },
  emptyCartText: {
    color: '#64748B',
    fontSize: 13,
    lineHeight: 20,
    marginTop: 12,
  },
  cartRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#1E293B',
  },
  cartRowEmoji: {
    fontSize: 22,
  },
  cartRowInfo: {
    flex: 1,
  },
  cartRowName: {
    color: '#F8FAFC',
    fontSize: 14,
    fontWeight: '700',
  },
  cartRowMeta: {
    color: '#94A3B8',
    fontSize: 11,
    marginTop: 2,
  },
  cartRowPrice: {
    color: '#E2E8F0',
    fontWeight: '800',
    fontSize: 14,
  },
});
