import { router, useFocusEffect } from 'expo-router';
import React, { ComponentRef, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { CartModal } from '@/components/CartModal';
import { SessionHeader } from '@/components/SessionHeader';
import { VoiceRecorderButton } from '@/components/VoiceRecorderButton';
import { useOrderSession } from '@/context/OrderSessionContext';

const QUICK_VOICE_PROMPTS = [
  '幫我推薦低碳又打折的今天優惠餐點',
  '我要一份黑松露野菇義大利麵和一杯氣泡檸檬飲',
  '請問肋眼牛排多少錢？有更低碳的選擇嗎？',
  '請問你們幾點打烊？可以刷 Line Pay 嗎？',
  '點好了，幫我送出訂單結帳',
];

export default function VoiceChatScreen() {
  const {
    menu,
    cart,
    carbonSummary,
    highlightedItemIds,
    chatMessages,
    partialTranscript,
    partialAiReply,
    isProcessingVoice,
    wsConnected,
    liveReady,
    prewarmLiveSession,
    voiceMuted,
    setVoiceMuted,
    lastOrderReceipt,
    playMessageAudio,
    clearChat,
    updateCart,
    sendVoiceText,
    setRole,
  } = useOrderSession();

  const [cartVisible, setCartVisible] = useState(false);
  const [quickModalVisible, setQuickModalVisible] = useState(false);
  const [inputText, setInputText] = useState('');
  const scrollRef = useRef<ComponentRef<typeof ScrollView> | null>(null);

  useFocusEffect(
    useCallback(() => {
      setRole('mobile');
      prewarmLiveSession();
    }, [setRole, prewarmLiveSession])
  );

  // Trigger pre-warm again whenever WebSocket reconnects while on this screen
  useEffect(() => {
    if (wsConnected) {
      prewarmLiveSession();
    }
  }, [wsConnected, prewarmLiveSession]);

  // Auto-scroll conversation box to the latest message or streaming text
  useEffect(() => {
    const timer = setTimeout(() => {
      scrollRef.current?.scrollToEnd({ animated: true });
    }, 80);
    return () => clearTimeout(timer);
  }, [chatMessages.length, isProcessingVoice, partialTranscript, partialAiReply]);

  const candidateItems = useMemo(() => {
    if (highlightedItemIds.length === 0) return [];
    const byId = new Map(menu.map((m) => [m.item_id, m]));
    return highlightedItemIds
      .map((id) => byId.get(id))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
  }, [menu, highlightedItemIds]);

  const handleSendText = async () => {
    const clean = inputText.trim();
    if (!clean || isProcessingVoice) return;
    setInputText('');
    await sendVoiceText(clean);
  };

  const handleQuickPromptSelect = async (promptText: string) => {
    const clean = promptText.trim();
    if (!clean || isProcessingVoice) return;
    setQuickModalVisible(false);
    await sendVoiceText(clean);
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <SessionHeader
        title="AI 語音點餐對話框"
        subtitle="Gemini 3.8 Live · 單一模型真人語音對答"
        backHref="/"
      />

      {/* Compact ESG & Chat Control Bar */}
      <View style={styles.statusStrip}>
        <Text style={styles.statusBadgeText} numberOfLines={1}>
          {liveReady ? '⚡ 極速連線就緒' : wsConnected ? '⚡ 預熱中' : '🟡 離線'} ·{' '}
          {carbonSummary.esg_badge.icon} 減碳 {carbonSummary.carbon_saved_g}g
        </Text>
        <View style={styles.statusActions}>
          <Pressable
            onPress={() => setQuickModalVisible(true)}
            style={styles.miniPill}>
            <Text style={styles.miniPillText}>💬 文字範例</Text>
          </Pressable>
          <Pressable
            onPress={() => setVoiceMuted(!voiceMuted)}
            style={[styles.miniPill, voiceMuted && styles.miniPillMuted]}>
            <Text style={styles.miniPillText}>{voiceMuted ? '🔇 靜音' : '🔊 AI 語音'}</Text>
          </Pressable>
          {chatMessages.length > 0 && (
            <Pressable onPress={clearChat} style={styles.miniPillClear}>
              <Text style={styles.miniPillClearText}>清空</Text>
            </Pressable>
          )}
        </View>
      </View>

      <KeyboardAvoidingView
        style={styles.flexBody}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        {/* Main Chat Conversation Box */}
        <ScrollView
          ref={scrollRef}
          style={styles.chatScroll}
          contentContainerStyle={styles.chatContent}
          showsVerticalScrollIndicator={false}>
          {/* Welcome AI Bubble */}
          <View style={styles.aiRow}>
            <View style={styles.avatarAi}>
              <Text style={styles.avatarEmoji}>🤖</Text>
            </View>
            <View style={styles.aiBubble}>
              <Text style={styles.senderAi}>Wei-Restaurant · Gemini 3.8 Live 極速即時通話</Text>
              <Text style={styles.aiText}>
                您好！按一下下方「按一下說話點餐」即可開啟「連續即時對話」：講完停頓 0.5 秒我會立刻邊想邊開口回答，不用重複按按鈕！說「點好了，幫我送出訂單」也會直接寫入訂單資料庫。
              </Text>
            </View>
          </View>

          {/* Inline Quick Prompt Chips when chat is fresh */}
          {chatMessages.length === 0 && !partialTranscript && !isProcessingVoice && (
            <View style={styles.inlineSampleCard}>
              <Text style={styles.inlineSampleTitle}>💡 快速文字範例（點擊直接傳送）</Text>
              <View style={styles.inlineSampleList}>
                {QUICK_VOICE_PROMPTS.map((q) => (
                  <Pressable
                    key={q}
                    onPress={() => handleQuickPromptSelect(q)}
                    style={styles.sampleChip}>
                    <Text style={styles.sampleChipText}>🎤 「{q}」</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {/* Conversation History Bubbles */}
          {chatMessages.map((msg) => {
            const isUser = msg.role === 'user';
            if (isUser) {
              return (
                <View key={msg.id} style={styles.userRow}>
                  <View style={styles.userBubble}>
                    <View style={styles.userMetaRow}>
                      <Text style={styles.senderUser}>🧑 我</Text>
                      <Text style={styles.sttTag}>Gemini Live</Text>
                    </View>
                    <Text style={styles.userText}>{msg.text}</Text>
                    {msg.tags && msg.tags.length > 0 && (
                      <View style={styles.userTagRow}>
                        {msg.tags.map((tg) => (
                          <View key={tg} style={styles.userTagChip}>
                            <Text style={styles.userTagText}>#{tg}</Text>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                </View>
              );
            }

            return (
              <View key={msg.id} style={styles.aiRow}>
                <View style={styles.avatarAi}>
                  <Text style={styles.avatarEmoji}>🤖</Text>
                </View>
                <View style={styles.aiBubble}>
                  <View style={styles.aiMetaRow}>
                    <Text style={styles.senderAi}>AI 點餐管家</Text>
                    <Pressable
                      onPress={() => playMessageAudio(msg)}
                      style={styles.replayBtn}>
                      <Text style={styles.replayBtnText}>
                        {msg.audio_url ? '🔊 播放真人語音' : '🔊 朗讀'}
                      </Text>
                    </Pressable>
                  </View>
                  <Text style={styles.aiText}>{msg.text}</Text>

                  {msg.nudge_tip ? (
                    <View style={styles.nudgeChip}>
                      <Text style={styles.nudgeChipText}>🌿 {msg.nudge_tip}</Text>
                    </View>
                  ) : null}

                  {msg.tool_trace && msg.tool_trace.length > 0 && (
                    <View style={styles.toolRow}>
                      {msg.tool_trace.map((t, idx) => (
                        <View key={`${t.tool}-${idx}`} style={styles.toolPill}>
                          <Text style={styles.toolPillText}>⚡ {t.tool}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              </View>
            );
          })}

          {/* Live Streaming User Transcript Bubble */}
          {partialTranscript ? (
            <View style={styles.userRow}>
              <View style={[styles.userBubble, styles.userBubblePending]}>
                <Text style={styles.senderUser}>🎙️ 即時聽寫中...</Text>
                <Text style={styles.userText}>{partialTranscript}</Text>
              </View>
            </View>
          ) : null}

          {/* Live Streaming AI Reply Bubble or Loading Indicator */}
          {partialAiReply ? (
            <View style={styles.aiRow}>
              <View style={styles.avatarAi}>
                <Text style={styles.avatarEmoji}>🤖</Text>
              </View>
              <View style={styles.aiBubble}>
                <Text style={styles.senderAi}>AI 回覆中...</Text>
                <Text style={styles.aiText}>{partialAiReply}</Text>
              </View>
            </View>
          ) : isProcessingVoice ? (
            <View style={styles.aiRow}>
              <View style={styles.avatarAi}>
                <Text style={styles.avatarEmoji}>🤖</Text>
              </View>
              <View style={styles.aiBubbleLoading}>
                <ActivityIndicator size="small" color="#059669" />
                <Text style={styles.loadingText}>
                  Gemini 3.8 Live 聆聽與生成真人語音回覆中...
                </Text>
              </View>
            </View>
          ) : null}
        </ScrollView>

        {/* Horizontal Highlighted Candidate Dishes Strip */}
        {candidateItems.length > 0 && (
          <View style={styles.recommendBar}>
            <Text style={styles.recommendLabel}>✨ AI 推薦與發光餐點（點擊快速加入購物車）</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.recommendScroll}>
              {candidateItems.map((item) => {
                const qty = cart[item.item_id] ?? 0;
                return (
                  <View key={item.item_id} style={styles.miniDishCard}>
                    <View style={styles.miniDishHead}>
                      <Text style={styles.miniDishEmoji}>{item.emoji}</Text>
                      <View style={styles.miniDishTitles}>
                        <Text style={styles.miniDishName} numberOfLines={1}>
                          {item.name_zh}
                        </Text>
                        <Text style={styles.miniDishMeta}>
                          NT${item.final_price}
                          {item.is_surplus ? ' · 今天優惠8折' : ''} · {item.carbon_g}g
                        </Text>
                      </View>
                    </View>
                    {item.available ? (
                      <Pressable
                        onPress={() => updateCart('add', item.item_id, 1)}
                        style={styles.miniAddBtn}>
                        <Text style={styles.miniAddBtnText}>
                          {qty > 0 ? `已加 ${qty} 份（＋1）` : '＋ 加入購物車'}
                        </Text>
                      </Pressable>
                    ) : (
                      <Text style={styles.miniSoldOut}>今日售完</Text>
                    )}
                  </View>
                );
              })}
            </ScrollView>
          </View>
        )}

        {/* Order Receipt Banner after Checkout */}
        {lastOrderReceipt && carbonSummary.total_items === 0 && (
          <Pressable
            onPress={() => setCartVisible(true)}
            style={styles.receiptBanner}>
            <Text style={styles.receiptBannerText}>
              ✅ 訂單 {lastOrderReceipt.order_no}
              {lastOrderReceipt.order_id ? `（#${lastOrderReceipt.order_id}）` : ''} 已寫入資料庫 · NT${lastOrderReceipt.final_total}（點擊查看明細）
            </Text>
          </Pressable>
        )}

        {/* Bottom Dock: Text Input + Voice Mic Button + Cart + Back */}
        <View style={styles.bottomDock}>
          <View style={styles.inputRow}>
            <TextInput
              value={inputText}
              onChangeText={setInputText}
              placeholder="輸入文字對答，或按下方按鈕說話點餐..."
              style={styles.textInput}
              returnKeyType="send"
              onSubmitEditing={handleSendText}
            />
            <Pressable
              onPress={() => setQuickModalVisible(true)}
              style={styles.sampleTriggerBtn}>
              <Text style={styles.sampleTriggerText}>💬 範例</Text>
            </Pressable>
            <Pressable
              onPress={handleSendText}
              style={[
                styles.sendBtn,
                (!inputText.trim() || isProcessingVoice) && styles.sendBtnDisabled,
              ]}>
              <Text style={styles.sendBtnText}>送出</Text>
            </Pressable>
          </View>

          <View style={styles.bottomActionRow}>
            <View style={styles.micWrap}>
              <VoiceRecorderButton compact label="按一下說話點餐" />
            </View>
            <Pressable onPress={() => setCartVisible(true)} style={styles.cartBtn}>
              <Text style={styles.cartBtnText}>
                🛒 {carbonSummary.total_items} · NT${carbonSummary.final_total}
              </Text>
            </Pressable>
            <Pressable onPress={() => router.replace('/')} style={styles.menuBtn}>
              <Text style={styles.menuBtnText}>菜單</Text>
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>

      <CartModal visible={cartVisible} onClose={() => setCartVisible(false)} />

      {/* Quick Text / Voice Sample Prompts Modal */}
      <Modal visible={quickModalVisible} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>💬 快速文字範例點餐</Text>
            <Text style={styles.modalSub}>
              點選任一範例語句，將直接傳送給 AI 點餐管家並同步更新購物車與訂單資料庫：
            </Text>

            <View style={styles.sampleList}>
              {QUICK_VOICE_PROMPTS.map((q) => (
                <Pressable
                  key={q}
                  onPress={() => handleQuickPromptSelect(q)}
                  style={styles.sampleChip}>
                  <Text style={styles.sampleChipText}>🎤 「{q}」</Text>
                </Pressable>
              ))}
            </View>

            <Pressable
              onPress={() => setQuickModalVisible(false)}
              style={styles.closeModalBtn}>
              <Text style={styles.closeModalBtnText}>關閉</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#F1F5F9',
  },
  flexBody: {
    flex: 1,
  },
  statusStrip: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#D1FAE5',
  },
  statusBadgeText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#065F46',
    flexShrink: 1,
  },
  statusActions: {
    flexDirection: 'row',
    gap: 6,
  },
  miniPill: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  miniPillMuted: {
    backgroundColor: '#F1F5F9',
    borderColor: '#CBD5E1',
  },
  miniPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#065F46',
  },
  miniPillClear: {
    backgroundColor: '#FEE2E2',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
  },
  miniPillClearText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#B91C1C',
  },
  chatScroll: {
    flex: 1,
  },
  chatContent: {
    padding: 14,
    gap: 12,
    paddingBottom: 18,
  },
  userRow: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
  },
  userBubble: {
    maxWidth: '84%',
    backgroundColor: '#059669',
    borderRadius: 18,
    borderBottomRightRadius: 4,
    paddingHorizontal: 14,
    paddingVertical: 11,
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 6,
    elevation: 2,
  },
  userBubblePending: {
    backgroundColor: '#047857',
    opacity: 0.9,
  },
  userMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    marginBottom: 4,
  },
  senderUser: {
    color: '#D1FAE5',
    fontSize: 11,
    fontWeight: '800',
  },
  sttTag: {
    color: '#ECFDF5',
    backgroundColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    fontSize: 10,
    fontWeight: '700',
  },
  userText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '600',
    lineHeight: 22,
  },
  userTagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 8,
  },
  userTagChip: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  userTagText: {
    color: '#ECFDF5',
    fontSize: 11,
    fontWeight: '700',
  },
  aiRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  avatarAi: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  avatarEmoji: {
    fontSize: 18,
  },
  aiBubble: {
    flex: 1,
    maxWidth: '84%',
    backgroundColor: '#FFFFFF',
    borderRadius: 18,
    borderTopLeftRadius: 4,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderWidth: 1,
    borderColor: '#D1FAE5',
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
    elevation: 1,
  },
  aiMetaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  senderAi: {
    color: '#047857',
    fontSize: 11,
    fontWeight: '800',
  },
  replayBtn: {
    backgroundColor: '#ECFDF5',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 999,
  },
  replayBtnText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#065F46',
  },
  aiText: {
    color: '#0F172A',
    fontSize: 15,
    lineHeight: 23,
    fontWeight: '500',
  },
  nudgeChip: {
    marginTop: 8,
    backgroundColor: '#ECFDF5',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  nudgeChipText: {
    color: '#065F46',
    fontSize: 12,
    fontWeight: '700',
  },
  toolRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    marginTop: 8,
  },
  toolPill: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
  },
  toolPillText: {
    fontSize: 10,
    color: '#475569',
    fontWeight: '700',
  },
  aiBubbleLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    borderTopLeftRadius: 4,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  loadingText: {
    color: '#065F46',
    fontSize: 13,
    fontWeight: '700',
  },
  recommendBar: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingTop: 8,
    paddingBottom: 10,
  },
  recommendLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#047857',
    paddingHorizontal: 14,
    marginBottom: 6,
  },
  recommendScroll: {
    paddingHorizontal: 14,
    gap: 10,
  },
  miniDishCard: {
    width: 205,
    backgroundColor: '#F0FDF4',
    borderRadius: 14,
    padding: 10,
    borderWidth: 1.5,
    borderColor: '#10B981',
    gap: 8,
  },
  miniDishHead: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  miniDishEmoji: {
    fontSize: 26,
  },
  miniDishTitles: {
    flex: 1,
  },
  miniDishName: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0F172A',
  },
  miniDishMeta: {
    fontSize: 11,
    color: '#047857',
    fontWeight: '700',
    marginTop: 1,
  },
  miniAddBtn: {
    backgroundColor: '#059669',
    borderRadius: 9,
    paddingVertical: 6,
    alignItems: 'center',
  },
  miniAddBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  miniSoldOut: {
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
    color: '#DC2626',
  },
  bottomDock: {
    backgroundColor: '#FFFFFF',
    borderTopWidth: 1,
    borderTopColor: '#E2E8F0',
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 12,
    gap: 8,
  },
  inputRow: {
    flexDirection: 'row',
    gap: 8,
  },
  textInput: {
    flex: 1,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#0F172A',
  },
  sendBtn: {
    backgroundColor: '#0F172A',
    borderRadius: 12,
    paddingHorizontal: 16,
    justifyContent: 'center',
  },
  sendBtnDisabled: {
    opacity: 0.45,
  },
  sendBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 13,
  },
  bottomActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  micWrap: {
    flex: 1,
  },
  cartBtn: {
    backgroundColor: '#0F172A',
    borderRadius: 14,
    paddingHorizontal: 11,
    paddingVertical: 13,
  },
  cartBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 12,
  },
  menuBtn: {
    backgroundColor: '#F1F5F9',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 13,
  },
  menuBtnText: {
    color: '#334155',
    fontWeight: '800',
    fontSize: 12,
  },
  inlineSampleCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: 12,
    borderWidth: 1,
    borderColor: '#E2E8F0',
    gap: 8,
  },
  inlineSampleTitle: {
    fontSize: 12,
    fontWeight: '800',
    color: '#047857',
  },
  inlineSampleList: {
    gap: 8,
  },
  receiptBanner: {
    backgroundColor: '#065F46',
    paddingHorizontal: 14,
    paddingVertical: 9,
    alignItems: 'center',
  },
  receiptBannerText: {
    color: '#ECFDF5',
    fontSize: 12,
    fontWeight: '800',
  },
  sampleTriggerBtn: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingHorizontal: 11,
    justifyContent: 'center',
  },
  sampleTriggerText: {
    color: '#065F46',
    fontWeight: '800',
    fontSize: 12,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
  },
  modalCard: {
    width: '100%',
    maxWidth: 440,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalSub: {
    fontSize: 13,
    color: '#475569',
    marginTop: 4,
    marginBottom: 14,
    lineHeight: 19,
  },
  sampleList: {
    gap: 8,
  },
  sampleChip: {
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  sampleChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#065F46',
  },
  closeModalBtn: {
    marginTop: 16,
    alignSelf: 'flex-end',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
  },
  closeModalBtnText: {
    color: '#475569',
    fontWeight: '700',
  },
});
