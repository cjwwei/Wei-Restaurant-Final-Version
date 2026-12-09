import { router } from 'expo-router';
import React, { useState } from 'react';
import {
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { useOrderSession } from '@/context/OrderSessionContext';

const PRESET_TABLES = ['A1', 'A2', 'B1', 'VIP1'];

export function SessionHeader({
  title = 'Wei-Restaurant',
  subtitle = 'ESG 永續智慧點餐',
  showKioskButton = true,
  showVoiceButton = false,
  backHref,
}: {
  title?: string;
  subtitle?: string;
  showKioskButton?: boolean;
  showVoiceButton?: boolean;
  backHref?: '/' | '/voice' | '/kiosk';
}) {
  const {
    sessionId,
    setSessionId,
    serverUrl,
    setServerUrl,
    wsConnected,
    clients,
    refreshMenu,
  } = useOrderSession();

  const [modalOpen, setModalOpen] = useState(false);
  const [draftTable, setDraftTable] = useState(sessionId);
  const [draftUrl, setDraftUrl] = useState(serverUrl);

  const openSettings = () => {
    setDraftTable(sessionId);
    setDraftUrl(serverUrl);
    setModalOpen(true);
  };

  const saveSettings = () => {
    setSessionId(draftTable || 'A1');
    if (draftUrl.trim()) {
      setServerUrl(draftUrl.trim());
    }
    setModalOpen(false);
    setTimeout(() => refreshMenu(), 150);
  };

  return (
    <View style={styles.container}>
      <View style={styles.leftRow}>
        {backHref ? (
          <Pressable
            onPress={() => (router.canGoBack() ? router.back() : router.replace(backHref))}
            style={styles.backBtn}>
            <Text style={styles.backBtnText}>← 返回</Text>
          </Pressable>
        ) : (
          <View style={styles.logoBadge}>
            <Text style={styles.logoEmoji}>🌿</Text>
          </View>
        )}
        <View style={styles.titleCol}>
          <Text style={styles.title} numberOfLines={1}>
            {title}
          </Text>
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </View>

      <View style={styles.rightRow}>
        <Pressable onPress={openSettings} style={styles.sessionPill}>
          <View style={[styles.dot, wsConnected ? styles.dotOnline : styles.dotOffline]} />
          <Text style={styles.sessionText}>桌 {sessionId}</Text>
        </Pressable>

        {showVoiceButton && (
          <Pressable onPress={() => router.push('/voice')} style={styles.voiceNavBtn}>
            <Text style={styles.voiceNavBtnText}>🎤 語音點餐</Text>
          </Pressable>
        )}

        {showKioskButton && (
          <Pressable onPress={() => router.push('/kiosk')} style={styles.kioskBtn}>
            <Text style={styles.kioskBtnText}>🖥️ 大螢幕</Text>
          </Pressable>
        )}
      </View>

      <Modal visible={modalOpen} transparent animationType="fade">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>桌號配對與連線設定</Text>
            <Text style={styles.modalDesc}>
              手機端與電腦 Kiosk 大螢幕輸入相同「桌號 / Session ID」，即可透過 FastAPI WebSocket 即時同步！
            </Text>

            <Text style={styles.fieldLabel}>快速選擇桌號</Text>
            <View style={styles.presetRow}>
              {PRESET_TABLES.map((t) => (
                <Pressable
                  key={t}
                  onPress={() => setDraftTable(t)}
                  style={[styles.presetChip, draftTable === t && styles.presetChipActive]}>
                  <Text
                    style={[
                      styles.presetChipText,
                      draftTable === t && styles.presetChipTextActive,
                    ]}>
                    {t}
                  </Text>
                </Pressable>
              ))}
            </View>

            <Text style={styles.fieldLabel}>自訂 Session ID / 桌號</Text>
            <TextInput
              value={draftTable}
              onChangeText={setDraftTable}
              placeholder="例如 A1"
              autoCapitalize="characters"
              style={styles.input}
            />

            <Text style={styles.fieldLabel}>FastAPI 後端位址</Text>
            <TextInput
              value={draftUrl}
              onChangeText={setDraftUrl}
              placeholder="http://192.168.x.x:8000"
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.input}
            />

            <Text style={styles.statusNote}>
              目前狀態：{wsConnected ? '🟢 WebSocket 已連線' : '🟡 嘗試連線中'}（手機 {clients.mobile} / Kiosk{' '}
              {clients.kiosk}）
            </Text>

            <View style={styles.modalActions}>
              <Pressable onPress={() => setModalOpen(false)} style={styles.cancelBtn}>
                <Text style={styles.cancelBtnText}>取消</Text>
              </Pressable>
              <Pressable onPress={saveSettings} style={styles.saveBtn}>
                <Text style={styles.saveBtnText}>套用並配對</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E2E8F0',
    gap: 8,
  },
  leftRow: {
    flex: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  titleCol: {
    flexShrink: 1,
  },
  logoBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  logoEmoji: {
    fontSize: 20,
  },
  backBtn: {
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
  },
  backBtnText: {
    color: '#0F172A',
    fontWeight: '700',
    fontSize: 13,
  },
  title: {
    fontSize: 16,
    fontWeight: '800',
    color: '#0F172A',
  },
  subtitle: {
    fontSize: 11,
    color: '#059669',
    fontWeight: '600',
  },
  rightRow: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  sessionPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F8FAFC',
    borderWidth: 1,
    borderColor: '#CBD5E1',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 999,
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  dotOnline: {
    backgroundColor: '#10B981',
  },
  dotOffline: {
    backgroundColor: '#F59E0B',
  },
  sessionText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#1E293B',
  },
  kioskBtn: {
    backgroundColor: '#0F172A',
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 999,
  },
  kioskBtnText: {
    color: '#F8FAFC',
    fontSize: 11,
    fontWeight: '700',
  },
  voiceNavBtn: {
    backgroundColor: '#059669',
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 4,
    elevation: 2,
  },
  voiceNavBtnText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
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
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: '#0F172A',
  },
  modalDesc: {
    fontSize: 13,
    color: '#475569',
    marginTop: 6,
    lineHeight: 19,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#334155',
    marginTop: 14,
    marginBottom: 6,
  },
  presetRow: {
    flexDirection: 'row',
    gap: 8,
  },
  presetChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  presetChipActive: {
    backgroundColor: '#ECFDF5',
    borderColor: '#059669',
  },
  presetChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#475569',
  },
  presetChipTextActive: {
    color: '#047857',
  },
  input: {
    borderWidth: 1,
    borderColor: '#CBD5E1',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontSize: 14,
    color: '#0F172A',
    backgroundColor: '#F8FAFC',
  },
  statusNote: {
    marginTop: 12,
    fontSize: 12,
    color: '#475569',
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
    marginTop: 18,
  },
  cancelBtn: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#F1F5F9',
  },
  cancelBtnText: {
    color: '#475569',
    fontWeight: '700',
  },
  saveBtn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 10,
    backgroundColor: '#059669',
  },
  saveBtnText: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
});
