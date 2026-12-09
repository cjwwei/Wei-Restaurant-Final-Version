import { setAudioModeAsync, useAudioPlayer, useAudioPlaylist } from 'expo-audio';
import * as Speech from 'expo-speech';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { Platform } from 'react-native';

import { EMPTY_CARBON_SUMMARY, FALLBACK_MENU } from '@/data/fallbackMenu';
import {
  CarbonSummary,
  ChatMessage,
  ClientCounts,
  MenuItem,
  OrderReceipt,
  ShopInfoItem,
  ToolTraceItem,
} from '@/types/order';
import { getDefaultBackendUrl, toWebSocketUrl } from '@/utils/serverConfig';

type CartAction = 'add' | 'set' | 'remove' | 'clear' | 'checkout';

interface OrderSessionContextValue {
  serverUrl: string;
  setServerUrl: (url: string) => void;
  sessionId: string;
  setSessionId: (id: string) => void;
  role: 'mobile' | 'kiosk';
  setRole: (role: 'mobile' | 'kiosk') => void;
  wsConnected: boolean;
  backendOnline: boolean;
  liveReady: boolean;
  clients: ClientCounts;
  menu: MenuItem[];
  shopInfo: ShopInfoItem[];
  cart: Record<number, number>;
  carbonSummary: CarbonSummary;
  highlightedItemIds: number[];
  highlightedTags: string[];
  partialTranscript: string;
  partialAiReply: string;
  lastTranscript: string;
  lastAiReply: string;
  nudgeTip: string;
  toolTrace: ToolTraceItem[];
  chatMessages: ChatMessage[];
  isListening: boolean;
  isProcessingVoice: boolean;
  isAiSpeaking: boolean;
  isAiSpeakingRef: React.RefObject<boolean>;
  voiceMuted: boolean;
  setVoiceMuted: (muted: boolean) => void;
  lastOrderReceipt: OrderReceipt | null;
  clearReceipt: () => void;
  clearChat: () => Promise<void>;
  refreshMenu: () => Promise<void>;
  updateCart: (action: CartAction, itemId?: number, quantity?: number) => Promise<void>;
  prewarmLiveSession: () => void;
  unlockAudioPlayback: () => void;
  interruptAiPlayback: () => void;
  setListeningState: (listening: boolean) => void;
  sendLivePartial: (text: string) => void;
  sendPcmChunk: (base64Pcm16k: string) => void;
  endAudioStream: () => void;
  sendVoiceText: (text: string) => Promise<void>;
  sendVoiceAudio: (uri: string, liveTranscript?: string) => Promise<void>;
  playMessageAudio: (msg: ChatMessage) => void;
  speakMessage: (text: string) => void;
  replayAiVoice: () => void;
}

const OrderSessionContext = createContext<OrderSessionContextValue | null>(null);

function computeLocalCarbonSummary(
  cart: Record<number, number>,
  menu: MenuItem[]
): CarbonSummary {
  const byId = new Map(menu.map((m) => [m.item_id, m]));
  const lines = [];
  let originalTotal = 0;
  let finalTotal = 0;
  let totalCarbonG = 0;
  let totalBaselineCarbonG = 0;
  let surplusRescuedCount = 0;
  let surplusFoodSavedG = 0;
  let totalItems = 0;

  for (const [idStr, qty] of Object.entries(cart)) {
    const itemId = Number(idStr);
    if (qty <= 0) continue;
    const item = byId.get(itemId);
    if (!item) continue;

    const lineOrig = item.price * qty;
    const lineFinal = item.final_price * qty;
    const lineCarbon = item.carbon_g * qty;
    const lineBaseline = item.baseline_carbon_g * qty;

    originalTotal += lineOrig;
    finalTotal += lineFinal;
    totalCarbonG += lineCarbon;
    totalBaselineCarbonG += lineBaseline;
    totalItems += qty;

    if (item.is_surplus) {
      surplusRescuedCount += qty;
      surplusFoodSavedG += item.surplus_grams * qty;
    }

    lines.push({
      item_id: item.item_id,
      name: item.name,
      name_zh: item.name_zh,
      emoji: item.emoji,
      category: item.category,
      quantity: qty,
      unit_price: item.price,
      unit_final_price: item.final_price,
      line_original_total: lineOrig,
      line_final_total: lineFinal,
      carbon_g: lineCarbon,
      baseline_carbon_g: lineBaseline,
      carbon_delta_g: lineBaseline - lineCarbon,
      is_surplus: item.is_surplus,
      surplus_discount: item.surplus_discount,
    });
  }

  const netSaved = totalBaselineCarbonG - totalCarbonG;
  const carbonSaved = Math.max(0, netSaved);
  const pct =
    totalBaselineCarbonG > 0
      ? Math.round((netSaved / totalBaselineCarbonG) * 1000) / 10
      : 0;

  let badge = EMPTY_CARBON_SUMMARY.esg_badge;
  if (totalItems > 0) {
    if (carbonSaved >= 1800 || surplusRescuedCount >= 2) {
      badge = { code: 'gold', label: '🌍 永續惜食大使', icon: '🌍', tier: 3 };
    } else if (carbonSaved >= 700 || surplusRescuedCount >= 1) {
      badge = { code: 'silver', label: '🌿 低碳美食家', icon: '🌿', tier: 2 };
    } else if (netSaved > 0) {
      badge = { code: 'bronze', label: '🌱 減碳新鮮人', icon: '🌱', tier: 1 };
    } else {
      badge = { code: 'nudge', label: '💡 可搭配低碳副餐平衡碳排', icon: '💡', tier: 0 };
    }
  }

  return {
    lines,
    total_items: totalItems,
    original_total: originalTotal,
    final_total: finalTotal,
    surplus_savings_ntd: originalTotal - finalTotal,
    total_carbon_g: totalCarbonG,
    total_baseline_carbon_g: totalBaselineCarbonG,
    net_carbon_saved_g: netSaved,
    carbon_saved_g: carbonSaved,
    carbon_reduction_pct: pct,
    surplus_rescued_count: surplusRescuedCount,
    surplus_food_saved_g: surplusFoodSavedG,
    esg_badge: badge,
    green_nudges: [],
  };
}

async function readAudioUriAsBase64(uri: string): Promise<string> {
  const res = await fetch(uri);
  const blob = await res.blob();
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx >= 0) {
        resolve(result.slice(commaIdx + 1));
      } else {
        reject(new Error('Invalid data URL from FileReader'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader failed'));
    reader.readAsDataURL(blob);
  });
}

export function OrderSessionProvider({ children }: { children: React.ReactNode }) {
  const [serverUrl, setServerUrl] = useState<string>(getDefaultBackendUrl);
  const [sessionId, setSessionIdState] = useState<string>('A1');
  const [role, setRole] = useState<'mobile' | 'kiosk'>('mobile');
  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [backendOnline, setBackendOnline] = useState<boolean>(false);
  const [liveReady, setLiveReady] = useState<boolean>(false);
  const [clients, setClients] = useState<ClientCounts>({ mobile: 0, kiosk: 0, total: 0 });

  const [menu, setMenu] = useState<MenuItem[]>(FALLBACK_MENU);
  const [shopInfo, setShopInfo] = useState<ShopInfoItem[]>([]);
  const [cart, setCart] = useState<Record<number, number>>({});
  const [carbonSummary, setCarbonSummary] = useState<CarbonSummary>(EMPTY_CARBON_SUMMARY);

  const [highlightedItemIds, setHighlightedItemIds] = useState<number[]>([]);
  const [highlightedTags, setHighlightedTags] = useState<string[]>([]);
  const [partialTranscript, setPartialTranscript] = useState<string>('');
  const [partialAiReply, setPartialAiReply] = useState<string>('');
  const [lastTranscript, setLastTranscript] = useState<string>('');
  const [lastAiReply, setLastAiReply] = useState<string>('');
  const [lastAudioUrl, setLastAudioUrl] = useState<string | null>(null);
  const [nudgeTip, setNudgeTip] = useState<string>('');
  const [toolTrace, setToolTrace] = useState<ToolTraceItem[]>([]);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isProcessingVoice, setIsProcessingVoice] = useState<boolean>(false);
  const [isAiSpeaking, setIsAiSpeaking] = useState<boolean>(false);
  const [voiceMuted, setVoiceMutedState] = useState<boolean>(false);
  const [lastOrderReceipt, setLastOrderReceipt] = useState<OrderReceipt | null>(null);

  const audioPlayer = useAudioPlayer(null, { downloadFirst: true });
  const nativePlaylist = useAudioPlaylist({ loop: 'none' });
  const nativeAudioChainRef = useRef<Promise<void>>(Promise.resolve());
  const webAudioRef = useRef<HTMLAudioElement | null>(null);
  const playbackCtxRef = useRef<AudioContext | null>(null);
  const nextPlayTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const streamedThisTurnRef = useRef<boolean>(false);
  const isAiSpeakingRef = useRef<boolean>(false);
  const isListeningRef = useRef<boolean>(false);
  const prewarmRequestedRef = useRef<boolean>(false);

  const wsRef = useRef<WebSocket | null>(null);
  const roleRef = useRef(role);
  const mutedRef = useRef(voiceMuted);
  const serverUrlRef = useRef(serverUrl);
  roleRef.current = role;
  mutedRef.current = voiceMuted;
  serverUrlRef.current = serverUrl;
  isListeningRef.current = isListening;

  // Track native playlist completion for isAiSpeaking state
  useEffect(() => {
    if (Platform.OS === 'web') return;
    const sub = nativePlaylist.addListener('playlistStatusUpdate', (status) => {
      if (status.didJustFinish && nativePlaylist.currentIndex >= nativePlaylist.trackCount - 1) {
        isAiSpeakingRef.current = false;
        setIsAiSpeaking(false);
        nativePlaylist.clear();
      } else if (status.playing) {
        isAiSpeakingRef.current = true;
        setIsAiSpeaking(true);
      }
    });
    return () => sub.remove();
  }, [nativePlaylist]);

  // Clean up Web Audio playback context on unmount
  useEffect(() => {
    return () => {
      activeSourcesRef.current.forEach((src) => {
        try {
          src.stop();
          src.disconnect();
        } catch {}
      });
      activeSourcesRef.current.clear();
      playbackCtxRef.current?.close().catch(() => {});
    };
  }, []);

  const unlockAudioPlayback = useCallback(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined') return;
    try {
      if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (AudioCtx) {
          playbackCtxRef.current = new AudioCtx();
        }
      }
      if (playbackCtxRef.current?.state === 'suspended') {
        playbackCtxRef.current.resume().catch(() => {});
      }
    } catch {}
  }, []);

  const stopLocalAiPlayback = useCallback(() => {
    activeSourcesRef.current.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {}
    });
    activeSourcesRef.current.clear();
    nextPlayTimeRef.current = 0;

    if (webAudioRef.current) {
      try {
        webAudioRef.current.pause();
      } catch {}
    }
    if (Platform.OS !== 'web') {
      try {
        nativePlaylist.pause();
        nativePlaylist.clear();
        audioPlayer.pause();
      } catch {}
    }
    try {
      Speech.stop();
    } catch {}
    isAiSpeakingRef.current = false;
    setIsAiSpeaking(false);
  }, [audioPlayer, nativePlaylist]);

  const interruptAiPlayback = useCallback(() => {
    stopLocalAiPlayback();
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'interrupt_ai' }));
    }
  }, [stopLocalAiPlayback]);

  const setVoiceMuted = useCallback(
    (muted: boolean) => {
      mutedRef.current = muted;
      setVoiceMutedState(muted);
      if (muted) {
        stopLocalAiPlayback();
      }
    },
    [stopLocalAiPlayback]
  );

  const enqueueWebPcm24kChunk = useCallback((pcmB64: string, sampleRate = 24000) => {
    if (
      Platform.OS !== 'web' ||
      typeof window === 'undefined' ||
      mutedRef.current ||
      roleRef.current === 'kiosk'
    ) {
      return;
    }
    try {
      if (!playbackCtxRef.current || playbackCtxRef.current.state === 'closed') {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        playbackCtxRef.current = new AudioCtx();
      }
      const ctx = playbackCtxRef.current;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      const binary = atob(pcmB64);
      const byteLen = binary.length & ~1;
      if (byteLen <= 0) return;
      const bytes = new Uint8Array(byteLen);
      for (let i = 0; i < byteLen; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      const view = new DataView(bytes.buffer);
      const numSamples = byteLen / 2;
      const audioBuffer = ctx.createBuffer(1, numSamples, sampleRate);
      const channelData = audioBuffer.getChannelData(0);
      for (let i = 0; i < numSamples; i += 1) {
        channelData[i] = view.getInt16(i * 2, true) / 32768;
      }

      const source = ctx.createBufferSource();
      source.buffer = audioBuffer;
      source.connect(ctx.destination);

      const now = ctx.currentTime;
      const startAt = nextPlayTimeRef.current > now ? nextPlayTimeRef.current : now + 0.03;
      source.start(startAt);
      nextPlayTimeRef.current = startAt + audioBuffer.duration;
      streamedThisTurnRef.current = true;

      isAiSpeakingRef.current = true;
      setIsAiSpeaking(true);
      activeSourcesRef.current.add(source);
      source.onended = () => {
        activeSourcesRef.current.delete(source);
        if (activeSourcesRef.current.size === 0) {
          isAiSpeakingRef.current = false;
          setIsAiSpeaking(false);
        }
      };
    } catch {
      // Fall back to full WAV on turn_complete if Web Audio scheduling fails
    }
  }, []);

  const enqueueNativeAudioSegment = useCallback(
    (audioPath: string, wavB64?: string) => {
      if (Platform.OS === 'web' || mutedRef.current || roleRef.current === 'kiosk') return;
      const base = serverUrlRef.current.replace(/\/+$/, '');
      const fullUrl = audioPath.startsWith('http') ? audioPath : `${base}${audioPath}`;
      // On iOS, expo-audio AudioUtils.swift writes data:audio/wav;base64 directly to a local file
      // with zero HTTP round-trip and 100% AVQueuePlayer compatibility!
      const sourceUri =
        Platform.OS === 'ios' && wavB64 ? `data:audio/wav;base64,${wavB64}` : fullUrl;

      nativeAudioChainRef.current = nativeAudioChainRef.current.then(async () => {
        if (mutedRef.current || roleRef.current === 'kiosk') return;
        try {
          await setAudioModeAsync({
            playsInSilentMode: true,
            allowsRecording: isListeningRef.current,
            shouldRouteThroughEarpiece: false,
            interruptionMode: 'mixWithOthers',
          });
          nativePlaylist.add({ uri: sourceUri });
          streamedThisTurnRef.current = true;
          isAiSpeakingRef.current = true;
          setIsAiSpeaking(true);
          if (!nativePlaylist.playing) {
            nativePlaylist.play();
          }
        } catch {
          // Fall back to full WAV on turn_complete if segment queue fails
        }
      });
    },
    [nativePlaylist]
  );

  const prewarmLiveSession = useCallback(() => {
    prewarmRequestedRef.current = true;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'prewarm_live' }));
    }
  }, []);

  const speakMessage = useCallback((text: string) => {
    if (!text) return;
    try {
      Speech.stop();
      Speech.speak(text, {
        language: 'zh-TW',
        rate: 1.02,
      });
    } catch {
      // Ignore speech synthesis errors on unsupported environments
    }
  }, []);

  const playNativeOrFallbackAudio = useCallback(
    async (audioPath: string | null | undefined, fallbackText: string, forcePlay = false) => {
      if (!forcePlay && (mutedRef.current || roleRef.current === 'kiosk')) return;

      if (audioPath) {
        const base = serverUrlRef.current.replace(/\/+$/, '');
        const fullUrl = audioPath.startsWith('http') ? audioPath : `${base}${audioPath}`;
        try {
          if (Platform.OS === 'web' && typeof window !== 'undefined') {
            if (webAudioRef.current) {
              webAudioRef.current.pause();
            }
            const audio = new window.Audio(fullUrl);
            webAudioRef.current = audio;
            await audio.play();
            return;
          } else {
            await setAudioModeAsync({
              playsInSilentMode: true,
              allowsRecording: isListeningRef.current,
              shouldRouteThroughEarpiece: false,
              interruptionMode: 'mixWithOthers',
            });
            audioPlayer.replace({ uri: fullUrl });
            audioPlayer.play();
            return;
          }
        } catch {
          // Fall back to device TTS if audio playback is blocked/unavailable
        }
      }

      if (fallbackText) {
        speakMessage(fallbackText);
      }
    },
    [audioPlayer, speakMessage]
  );

  const playMessageAudio = useCallback(
    (msg: ChatMessage) => {
      playNativeOrFallbackAudio(msg.audio_url, msg.text, true);
    },
    [playNativeOrFallbackAudio]
  );

  const normalizeCartMap = useCallback((rawCart: Record<string, number> | undefined) => {
    const parsed: Record<number, number> = {};
    if (!rawCart) return parsed;
    for (const [k, v] of Object.entries(rawCart)) {
      const id = Number(k);
      if (id > 0 && v > 0) parsed[id] = v;
    }
    return parsed;
  }, []);

  const refreshMenu = useCallback(async () => {
    try {
      const res = await fetch(`${serverUrl.replace(/\/+$/, '')}/api/menu`);
      if (!res.ok) throw new Error('Menu fetch failed');
      const data = await res.json();
      if (Array.isArray(data.menu) && data.menu.length > 0) {
        setMenu(data.menu);
        setBackendOnline(true);
      }
      if (Array.isArray(data.shop_info)) {
        setShopInfo(data.shop_info);
      }
    } catch {
      setBackendOnline(false);
    }
  }, [serverUrl]);

  useEffect(() => {
    refreshMenu();
  }, [refreshMenu]);

  // Connect & maintain WebSocket room subscription
  useEffect(() => {
    let active = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let pingTimer: ReturnType<typeof setInterval> | null = null;

    const connect = () => {
      if (!active) return;
      const wsUrl = toWebSocketUrl(serverUrl, sessionId, role);
      try {
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (!active) return;
          setWsConnected(true);
          setBackendOnline(true);
          if (prewarmRequestedRef.current) {
            ws.send(JSON.stringify({ type: 'prewarm_live' }));
          }
          pingTimer = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'ping' }));
            }
          }, 20000);
        };

        ws.onmessage = (event) => {
          if (!active) return;
          try {
            const msg = JSON.parse(event.data);
            switch (msg.type) {
              case 'state_sync': {
                setCart(normalizeCartMap(msg.cart));
                if (msg.carbon_summary) setCarbonSummary(msg.carbon_summary);
                setHighlightedItemIds(msg.highlighted_item_ids ?? []);
                setHighlightedTags(msg.highlighted_tags ?? []);
                setPartialTranscript(msg.partial_transcript ?? '');
                setPartialAiReply(msg.partial_ai_reply ?? '');
                setLastTranscript(msg.last_transcript ?? '');
                setLastAiReply(msg.last_ai_reply ?? '');
                setNudgeTip(msg.nudge_tip ?? '');
                setToolTrace(msg.tool_trace ?? []);
                if (Array.isArray(msg.chat_messages)) {
                  setChatMessages(msg.chat_messages);
                }
                setIsListening(Boolean(msg.is_listening));
                if ('live_ready' in msg) {
                  setLiveReady(Boolean(msg.live_ready));
                }
                if ('last_order_receipt' in msg) {
                  setLastOrderReceipt(msg.last_order_receipt ?? null);
                }
                if (msg.clients) setClients(msg.clients);
                break;
              }
              case 'live_ready': {
                setLiveReady(Boolean(msg.live_ready));
                break;
              }
              case 'ai_audio_chunk': {
                if (Platform.OS === 'web' && msg.pcm_b64) {
                  enqueueWebPcm24kChunk(msg.pcm_b64, msg.sample_rate || 24000);
                }
                break;
              }
              case 'ai_audio_segment': {
                if (Platform.OS !== 'web' && (msg.wav_b64 || msg.audio_url)) {
                  enqueueNativeAudioSegment(msg.audio_url ?? '', msg.wav_b64);
                }
                break;
              }
              case 'ai_interrupted': {
                stopLocalAiPlayback();
                break;
              }
              case 'clients_update': {
                if (msg.clients) setClients(msg.clients);
                break;
              }
              case 'listening_state': {
                setIsListening(Boolean(msg.is_listening));
                if (msg.is_listening) {
                  setPartialTranscript('');
                  setPartialAiReply('');
                }
                break;
              }
              case 'stt_partial': {
                setPartialTranscript(msg.text ?? '');
                if (Array.isArray(msg.highlighted_tags)) {
                  setHighlightedTags(msg.highlighted_tags);
                }
                if (Array.isArray(msg.highlighted_item_ids) && msg.highlighted_item_ids.length > 0) {
                  setHighlightedItemIds(msg.highlighted_item_ids);
                }
                break;
              }
              case 'ai_partial': {
                setPartialAiReply(msg.text ?? '');
                break;
              }
              case 'highlight': {
                setHighlightedItemIds(msg.highlighted_item_ids ?? []);
                setHighlightedTags(msg.highlighted_tags ?? []);
                break;
              }
              case 'cart_update': {
                setCart(normalizeCartMap(msg.cart));
                if (msg.carbon_summary) setCarbonSummary(msg.carbon_summary);
                if ('last_order_receipt' in msg) {
                  setLastOrderReceipt(msg.last_order_receipt ?? null);
                }
                break;
              }
              case 'ai_reply': {
                setIsProcessingVoice(false);
                if ('is_listening' in msg) {
                  setIsListening(Boolean(msg.is_listening));
                } else {
                  setIsListening(false);
                }
                setPartialTranscript('');
                setPartialAiReply('');
                setLastTranscript(msg.transcript ?? '');
                setLastAiReply(msg.reply_text ?? '');
                setLastAudioUrl(msg.audio_url ?? null);
                setNudgeTip(msg.nudge_tip ?? '');
                setHighlightedItemIds(msg.highlighted_item_ids ?? []);
                setHighlightedTags(msg.highlighted_tags ?? []);
                setToolTrace(msg.tool_trace ?? []);
                if (Array.isArray(msg.chat_messages)) {
                  setChatMessages(msg.chat_messages);
                }
                if (msg.cart) setCart(normalizeCartMap(msg.cart));
                if (msg.carbon_summary) setCarbonSummary(msg.carbon_summary);
                if ('last_order_receipt' in msg) {
                  setLastOrderReceipt(msg.last_order_receipt ?? null);
                }
                const alreadyStreamed = streamedThisTurnRef.current;
                streamedThisTurnRef.current = false;
                if (!alreadyStreamed) {
                  playNativeOrFallbackAudio(msg.audio_url, msg.reply_text ?? '', false);
                }
                break;
              }
              default:
                break;
            }
          } catch {
            // Ignore malformed messages
          }
        };

        ws.onerror = () => {
          if (!active) return;
          setWsConnected(false);
        };

        ws.onclose = () => {
          if (!active) return;
          setWsConnected(false);
          if (pingTimer) clearInterval(pingTimer);
          reconnectTimer = setTimeout(connect, 2500);
        };
      } catch {
        setWsConnected(false);
        reconnectTimer = setTimeout(connect, 3000);
      }
    };

    connect();

    return () => {
      active = false;
      if (pingTimer) clearInterval(pingTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [
    serverUrl,
    sessionId,
    role,
    normalizeCartMap,
    playNativeOrFallbackAudio,
    enqueueWebPcm24kChunk,
    enqueueNativeAudioSegment,
    stopLocalAiPlayback,
  ]);

  const setSessionId = useCallback((id: string) => {
    const clean = id.trim().toUpperCase() || 'A1';
    setSessionIdState(clean);
  }, []);

  const updateCart = useCallback(
    async (action: CartAction, itemId?: number, quantity = 1) => {
      if (action === 'add' || (action === 'set' && quantity > 0)) {
        setLastOrderReceipt(null);
      }
      setCart((prev) => {
        const next = { ...prev };
        if (action === 'clear' || action === 'checkout') {
          Object.keys(next).forEach((k) => delete next[Number(k)]);
        } else if (itemId !== undefined) {
          const cur = next[itemId] ?? 0;
          const target =
            action === 'add' ? cur + quantity : action === 'remove' ? cur - quantity : quantity;
          if (target <= 0) delete next[itemId];
          else next[itemId] = Math.min(99, target);
        }
        setCarbonSummary(computeLocalCarbonSummary(next, menu));
        return next;
      });

      try {
        const res = await fetch(
          `${serverUrl.replace(/\/+$/, '')}/api/room/${encodeURIComponent(sessionId)}/cart`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, item_id: itemId ?? null, quantity }),
          }
        );
        if (res.ok) {
          const data = await res.json();
          if (data.cart) setCart(normalizeCartMap(data.cart));
          if (data.carbon_summary) setCarbonSummary(data.carbon_summary);
          if (data.receipt) setLastOrderReceipt(data.receipt);
          setBackendOnline(true);
        }
      } catch {
        if (action === 'checkout') {
          const summary = computeLocalCarbonSummary(cart, menu);
          setLastOrderReceipt({
            ...summary,
            order_no: `WEI-${sessionId}-${Date.now() % 10000}`,
            created_at: Date.now() / 1000,
          });
        }
      }
    },
    [serverUrl, sessionId, menu, cart, normalizeCartMap]
  );

  const setListeningState = useCallback((listening: boolean) => {
    isListeningRef.current = listening;
    setIsListening(listening);
    if (listening) {
      streamedThisTurnRef.current = false;
      setPartialTranscript('');
      setPartialAiReply('');
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(
        JSON.stringify({ type: listening ? 'listening_start' : 'listening_stop' })
      );
    }
  }, []);

  const sendLivePartial = useCallback((text: string) => {
    setPartialTranscript(text);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'stt_partial', text }));
    }
  }, []);

  const sendPcmChunk = useCallback((base64Pcm16k: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'audio_pcm', data: base64Pcm16k }));
    }
  }, []);

  const endAudioStream = useCallback(() => {
    setIsListening(false);
    setIsProcessingVoice(true);
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'audio_stream_end' }));
    }
  }, []);

  const applyVoiceResultLocally = useCallback(
    (data: Record<string, unknown>) => {
      setIsProcessingVoice(false);
      setIsListening(false);
      setPartialTranscript('');
      setPartialAiReply('');
      setLastTranscript(String(data.transcript ?? ''));
      setLastAiReply(String(data.reply_text ?? ''));
      setLastAudioUrl((data.audio_url as string | null) ?? null);
      setNudgeTip(String(data.nudge_tip ?? ''));
      setHighlightedItemIds((data.highlighted_item_ids as number[]) ?? []);
      setHighlightedTags((data.highlighted_tags as string[]) ?? []);
      setToolTrace((data.tool_trace as ToolTraceItem[]) ?? []);
      if (Array.isArray(data.chat_messages)) {
        setChatMessages(data.chat_messages as ChatMessage[]);
      }
      if (data.cart) setCart(normalizeCartMap(data.cart as Record<string, number>));
      if (data.carbon_summary) setCarbonSummary(data.carbon_summary as CarbonSummary);
      if ('last_order_receipt' in data) {
        setLastOrderReceipt((data.last_order_receipt as OrderReceipt | null) ?? null);
      }
      if (!wsConnected) {
        playNativeOrFallbackAudio(
          data.audio_url as string | null,
          String(data.reply_text ?? ''),
          false
        );
      }
    },
    [normalizeCartMap, playNativeOrFallbackAudio, wsConnected]
  );

  const sendVoiceText = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      unlockAudioPlayback();
      stopLocalAiPlayback();
      streamedThisTurnRef.current = false;
      setIsProcessingVoice(true);
      setPartialTranscript(clean);
      setPartialAiReply('');

      try {
        const res = await fetch(
          `${serverUrl.replace(/\/+$/, '')}/api/room/${encodeURIComponent(sessionId)}/voice`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ transcript: clean }),
          }
        );
        if (res.ok) {
          const data = await res.json();
          applyVoiceResultLocally(data);
          setBackendOnline(true);
          return;
        }
      } catch {
        // Fallback offline message
      }
      setIsProcessingVoice(false);
      const errText = '目前無法連線到 FastAPI 後端，請確認後端服務已啟動於 ' + serverUrl;
      setLastAiReply(errText);
      setChatMessages((prev) => [
        ...prev,
        { id: `local-u-${Date.now()}`, role: 'user', text: clean, timestamp: Date.now() / 1000 },
        { id: `local-a-${Date.now() + 1}`, role: 'assistant', text: errText, timestamp: Date.now() / 1000 },
      ]);
    },
    [serverUrl, sessionId, applyVoiceResultLocally, unlockAudioPlayback, stopLocalAiPlayback]
  );

  const sendVoiceAudio = useCallback(
    async (uri: string, liveTranscript?: string) => {
      stopLocalAiPlayback();
      streamedThisTurnRef.current = false;
      setIsProcessingVoice(true);
      setPartialAiReply('');
      if (liveTranscript?.trim()) {
        setPartialTranscript(liveTranscript.trim());
      }

      const base = serverUrl.replace(/\/+$/, '');
      let lastErr = '';

      // 1. Primary upload via JSON Base64 -> POST /api/room/{session_id}/voice
      // Avoids iOS React Native FormData local-file multipart quirks
      try {
        const audioBase64 = await readAudioUriAsBase64(uri);
        if (audioBase64) {
          const jsonRes = await fetch(
            `${base}/api/room/${encodeURIComponent(sessionId)}/voice`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                audio_base64: audioBase64,
                transcript: liveTranscript?.trim() || undefined,
              }),
            }
          );
          if (jsonRes.ok) {
            const data = await jsonRes.json();
            applyVoiceResultLocally(data);
            setBackendOnline(true);
            return;
          }
          lastErr = `HTTP ${jsonRes.status}`;
        }
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }

      // 2. Secondary fallback via multipart FormData -> POST /api/room/{session_id}/voice-audio
      try {
        const formData = new FormData();
        if (Platform.OS === 'web') {
          const blobRes = await fetch(uri);
          const blob = await blobRes.blob();
          formData.append('file', blob, 'voice.webm');
        } else {
          formData.append('file', {
            uri,
            name: 'voice.m4a',
            type: 'audio/m4a',
          } as unknown as Blob);
        }
        if (liveTranscript?.trim()) {
          formData.append('transcript', liveTranscript.trim());
        }

        const res = await fetch(
          `${base}/api/room/${encodeURIComponent(sessionId)}/voice-audio`,
          {
            method: 'POST',
            body: formData,
          }
        );
        if (res.ok) {
          const data = await res.json();
          applyVoiceResultLocally(data);
          setBackendOnline(true);
          return;
        }
        lastErr = `HTTP ${res.status}`;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }

      if (liveTranscript?.trim()) {
        await sendVoiceText(liveTranscript.trim());
        return;
      }

      setIsProcessingVoice(false);
      const errText =
        `錄音已完成，但傳送至後端失敗（${serverUrl}${lastErr ? ` · ${lastErr}` : ''}）。請確認後端正常運作且手機與電腦在同一區網。`;
      setLastAiReply(errText);
      setChatMessages((prev) => [
        ...prev,
        { id: `local-a-${Date.now()}`, role: 'assistant', text: errText, timestamp: Date.now() / 1000 },
      ]);
    },
    [serverUrl, sessionId, applyVoiceResultLocally, sendVoiceText, stopLocalAiPlayback]
  );

  const clearChat = useCallback(async () => {
    setChatMessages([]);
    setPartialTranscript('');
    setPartialAiReply('');
    setLastTranscript('');
    setLastAiReply('');
    setLastAudioUrl(null);
    setNudgeTip('');
    setHighlightedItemIds([]);
    setHighlightedTags([]);
    setToolTrace([]);
    try {
      await fetch(
        `${serverUrl.replace(/\/+$/, '')}/api/room/${encodeURIComponent(sessionId)}/chat/clear`,
        { method: 'POST' }
      );
    } catch {
      // ignore
    }
  }, [serverUrl, sessionId]);

  const replayAiVoice = useCallback(() => {
    playNativeOrFallbackAudio(lastAudioUrl, lastAiReply, true);
  }, [lastAudioUrl, lastAiReply, playNativeOrFallbackAudio]);

  const clearReceipt = useCallback(() => setLastOrderReceipt(null), []);

  const value = useMemo<OrderSessionContextValue>(
    () => ({
      serverUrl,
      setServerUrl,
      sessionId,
      setSessionId,
      role,
      setRole,
      wsConnected,
      backendOnline,
      liveReady,
      clients,
      menu,
      shopInfo,
      cart,
      carbonSummary,
      highlightedItemIds,
      highlightedTags,
      partialTranscript,
      partialAiReply,
      lastTranscript,
      lastAiReply,
      nudgeTip,
      toolTrace,
      chatMessages,
      isListening,
      isProcessingVoice,
      isAiSpeaking,
      isAiSpeakingRef,
      voiceMuted,
      setVoiceMuted,
      lastOrderReceipt,
      clearReceipt,
      clearChat,
      refreshMenu,
      updateCart,
      prewarmLiveSession,
      unlockAudioPlayback,
      interruptAiPlayback,
      setListeningState,
      sendLivePartial,
      sendPcmChunk,
      endAudioStream,
      sendVoiceText,
      sendVoiceAudio,
      playMessageAudio,
      speakMessage,
      replayAiVoice,
    }),
    [
      serverUrl,
      sessionId,
      setSessionId,
      role,
      wsConnected,
      backendOnline,
      liveReady,
      clients,
      menu,
      shopInfo,
      cart,
      carbonSummary,
      highlightedItemIds,
      highlightedTags,
      partialTranscript,
      partialAiReply,
      lastTranscript,
      lastAiReply,
      nudgeTip,
      toolTrace,
      chatMessages,
      isListening,
      isProcessingVoice,
      isAiSpeaking,
      voiceMuted,
      setVoiceMuted,
      lastOrderReceipt,
      clearReceipt,
      clearChat,
      refreshMenu,
      updateCart,
      prewarmLiveSession,
      unlockAudioPlayback,
      interruptAiPlayback,
      setListeningState,
      sendLivePartial,
      sendPcmChunk,
      endAudioStream,
      sendVoiceText,
      sendVoiceAudio,
      playMessageAudio,
      speakMessage,
      replayAiVoice,
    ]
  );

  return <OrderSessionContext.Provider value={value}>{children}</OrderSessionContext.Provider>;
}

export function useOrderSession(): OrderSessionContextValue {
  const ctx = useContext(OrderSessionContext);
  if (!ctx) {
    throw new Error('useOrderSession must be used within OrderSessionProvider');
  }
  return ctx;
}
