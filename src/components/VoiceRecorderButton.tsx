import {
  AudioStreamBuffer,
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
  useAudioStream,
} from 'expo-audio';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { useOrderSession } from '@/context/OrderSessionContext';

interface VoiceRecorderButtonProps {
  onBeforeNavigate?: () => void;
  onFinished?: () => void;
  compact?: boolean;
  label?: string;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function uint8ToBase64(bytes: Uint8Array): string {
  let out = '';
  const len = bytes.length;
  for (let i = 0; i < len; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < len ? bytes[i + 1] : 0;
    const b2 = i + 2 < len ? bytes[i + 2] : 0;
    out += B64_CHARS[b0 >> 2];
    out += B64_CHARS[((b0 & 3) << 4) | (b1 >> 4)];
    out += i + 1 < len ? B64_CHARS[((b1 & 15) << 2) | (b2 >> 6)] : '=';
    out += i + 2 < len ? B64_CHARS[b2 & 63] : '=';
  }
  return out;
}

function downsampleFloat32To16kBase64(input: Float32Array, inputSampleRate: number): string {
  const targetRate = 16000;
  let samples: Float32Array;
  if (inputSampleRate === targetRate) {
    samples = input;
  } else {
    const ratio = inputSampleRate / targetRate;
    const outLen = Math.max(1, Math.round(input.length / ratio));
    samples = new Float32Array(outLen);
    for (let i = 0; i < outLen; i += 1) {
      const idx = Math.min(input.length - 1, Math.floor(i * ratio));
      samples[i] = input[idx];
    }
  }

  const buffer = new ArrayBuffer(samples.length * 2);
  const view = new DataView(buffer);
  for (let i = 0; i < samples.length; i += 1) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  return uint8ToBase64(new Uint8Array(buffer));
}

const FAST_VOICE_RECORDER_OPTIONS = {
  ...RecordingPresets.HIGH_QUALITY,
  numberOfChannels: 1,
  bitRate: 64000,
};

export function VoiceRecorderButton({
  onBeforeNavigate,
  onFinished,
  compact = false,
  label = '按一下說話點餐',
}: VoiceRecorderButtonProps) {
  const {
    wsConnected,
    setListeningState,
    sendPcmChunk,
    endAudioStream,
    sendVoiceAudio,
    unlockAudioPlayback,
    interruptAiPlayback,
    partialTranscript,
    isProcessingVoice,
    isAiSpeaking,
    isAiSpeakingRef,
  } = useOrderSession();

  const audioRecorder = useAudioRecorder(FAST_VOICE_RECORDER_OPTIONS);
  const recorderState = useAudioRecorderState(audioRecorder);

  const [webStreaming, setWebStreaming] = useState(false);
  const [nativeStreaming, setNativeStreaming] = useState(false);
  const [seconds, setSeconds] = useState(0);

  const webStreamRef = useRef<MediaStream | null>(null);
  const webAudioCtxRef = useRef<AudioContext | null>(null);
  const webProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const nativePcmAccRef = useRef<number[]>([]);

  const flushNativePcm = useCallback(() => {
    if (nativePcmAccRef.current.length === 0) return;
    const int16 = Int16Array.from(nativePcmAccRef.current);
    nativePcmAccRef.current = [];
    sendPcmChunk(uint8ToBase64(new Uint8Array(int16.buffer)));
  }, [sendPcmChunk]);

  const handleNativeAudioBuffer = useCallback(
    (buf: AudioStreamBuffer) => {
      // Echo gate while AI voice plays out of speaker so continuous mode never self-interrupts
      if (isAiSpeakingRef.current) return;
      const src = new Int16Array(buf.data);
      if (src.length === 0) return;
      const ch = Math.max(1, buf.channels);
      const ratio = buf.sampleRate / 16000;

      if (Math.abs(ratio - 1) < 0.01) {
        for (let i = 0; i < src.length; i += ch) {
          nativePcmAccRef.current.push(src[i]);
        }
      } else {
        const frames = Math.floor(src.length / ch);
        const outFrames = Math.max(1, Math.round(frames / ratio));
        for (let i = 0; i < outFrames; i += 1) {
          const f = Math.min(frames - 1, Math.floor(i * ratio));
          nativePcmAccRef.current.push(src[f * ch]);
        }
      }

      // Send ~80ms (1280 samples @ 16kHz) low-latency PCM frames
      if (nativePcmAccRef.current.length >= 1280) {
        flushNativePcm();
      }
    },
    [flushNativePcm, isAiSpeakingRef]
  );

  const { stream: nativeAudioStream } = useAudioStream({
    sampleRate: 16000,
    channels: 1,
    encoding: 'int16',
    onBuffer: handleNativeAudioBuffer,
  });

  const isLiveStream = webStreaming || nativeStreaming;
  const isRec = isLiveStream || recorderState.isRecording;

  useEffect(() => {
    if (!isRec) {
      setSeconds(0);
      return;
    }
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [isRec]);

  // Clean up audio streaming resources on unmount
  useEffect(() => {
    return () => {
      webProcessorRef.current?.disconnect();
      webAudioCtxRef.current?.close().catch(() => {});
      webStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      try {
        nativeAudioStream?.stop();
      } catch {}
    };
  }, [nativeAudioStream]);

  const startWebLivePcmStream = async (): Promise<boolean> => {
    if (
      Platform.OS !== 'web' ||
      !wsConnected ||
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia
    ) {
      return false;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
          sampleRate: 16000,
        },
      });
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      // 2048 buffer = ~42ms ultra-low latency capture
      const processor = ctx.createScriptProcessor(2048, 1, 1);

      processor.onaudioprocess = (event) => {
        // Gate mic transmission while AI is actively speaking to prevent laptop speaker echo
        if (isAiSpeakingRef.current) return;
        const channelData = event.inputBuffer.getChannelData(0);
        const b64 = downsampleFloat32To16kBase64(channelData, ctx.sampleRate);
        sendPcmChunk(b64);
      };

      source.connect(processor);
      processor.connect(ctx.destination);

      webStreamRef.current = stream;
      webAudioCtxRef.current = ctx;
      webProcessorRef.current = processor;
      setListeningState(true);
      setWebStreaming(true);
      return true;
    } catch {
      return false;
    }
  };

  const stopWebLivePcmStream = async () => {
    webProcessorRef.current?.disconnect();
    webProcessorRef.current = null;
    await webAudioCtxRef.current?.close().catch(() => {});
    webAudioCtxRef.current = null;
    webStreamRef.current?.getTracks().forEach((tr) => tr.stop());
    webStreamRef.current = null;
    setWebStreaming(false);

    onBeforeNavigate?.();
    endAudioStream();
    onFinished?.();
  };

  const startNativeLivePcmStream = async (): Promise<boolean> => {
    // Only use expo-audio AudioStream on Android; iOS AudioStream.swift hardcodes .record
    // which mutes speakers and stops AVAudioEngine if category is changed.
    if (Platform.OS !== 'android' || !wsConnected || !nativeAudioStream) {
      return false;
    }
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('需要麥克風權限', '請允許麥克風權限以使用 Gemini Live 即時語音點餐。');
        return true;
      }
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: true,
        shouldRouteThroughEarpiece: false,
        interruptionMode: 'mixWithOthers',
      });
      nativePcmAccRef.current = [];
      setListeningState(true);
      await nativeAudioStream.start();
      setNativeStreaming(true);
      return true;
    } catch {
      setListeningState(false);
      return false;
    }
  };

  const stopNativeLivePcmStream = async () => {
    try {
      nativeAudioStream?.stop();
    } catch {}
    flushNativePcm();
    setNativeStreaming(false);

    await setAudioModeAsync({
      playsInSilentMode: true,
      allowsRecording: false,
      shouldRouteThroughEarpiece: false,
      interruptionMode: 'mixWithOthers',
    }).catch(() => {});

    onBeforeNavigate?.();
    endAudioStream();
    onFinished?.();
  };

  const startRecording = async () => {
    if (isRec) return;
    unlockAudioPlayback();
    if (isAiSpeaking) {
      interruptAiPlayback();
    }

    // 1. Web real-time 16kHz PCM stream
    if (Platform.OS === 'web') {
      const startedWeb = await startWebLivePcmStream();
      if (startedWeb) return;
    } else if (Platform.OS === 'android') {
      // 2. Android real-time 16kHz PCM stream (expo-audio AudioStream)
      const startedNative = await startNativeLivePcmStream();
      if (startedNative) return;
    }

    // 3. iOS (AudioRecorder uses .playAndRecord + .defaultToSpeaker) or offline fallback
    if (isProcessingVoice) return;
    try {
      const perm = await requestRecordingPermissionsAsync();
      if (!perm.granted) {
        Alert.alert('需要麥克風權限', '請允許麥克風權限以使用 Gemini Live 語音點餐。');
        return;
      }
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: true,
        shouldRouteThroughEarpiece: false,
        interruptionMode: 'mixWithOthers',
      });

      setListeningState(true);
      await audioRecorder.prepareToRecordAsync();
      audioRecorder.record();
    } catch (err) {
      setListeningState(false);
      Alert.alert('無法啟動錄音', String(err));
    }
  };

  const stopRecordingAndGo = async () => {
    if (webStreaming) {
      await stopWebLivePcmStream();
      return;
    }
    if (nativeStreaming) {
      await stopNativeLivePcmStream();
      return;
    }
    if (!recorderState.isRecording) return;
    try {
      await audioRecorder.stop();
      setListeningState(false);
      await setAudioModeAsync({
        playsInSilentMode: true,
        allowsRecording: false,
        shouldRouteThroughEarpiece: false,
        interruptionMode: 'mixWithOthers',
      }).catch(() => {});
      const uri = audioRecorder.uri;

      onBeforeNavigate?.();

      if (uri) {
        await sendVoiceAudio(uri);
      }
      onFinished?.();
    } catch (err) {
      setListeningState(false);
      Alert.alert('錄音結束發生錯誤', String(err));
    }
  };

  const handlePress = () => {
    unlockAudioPlayback();
    if (isRec) {
      stopRecordingAndGo();
    } else {
      startRecording();
    }
  };

  return (
    <View style={styles.wrapper}>
      {isRec && partialTranscript ? (
        <View style={styles.liveBubble}>
          <Text style={styles.liveBubbleLabel}>⚡ Gemini Live 即時聽寫中</Text>
          <Text style={styles.liveBubbleText}>{partialTranscript}</Text>
        </View>
      ) : null}

      <View style={styles.row}>
        <Pressable
          onPress={handlePress}
          style={({ pressed }) => [
            styles.button,
            compact && styles.buttonCompact,
            isRec && styles.buttonRecording,
            isLiveStream && isAiSpeaking && styles.buttonAiSpeaking,
            pressed && styles.buttonPressed,
          ]}>
          {isProcessingVoice && !isRec ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={[styles.micIcon, compact && styles.micIconCompact]}>
              {isRec ? (isAiSpeaking ? '🔊' : '⏹') : '🎤'}
            </Text>
          )}
          <View style={styles.textCol}>
            <Text style={[styles.buttonTitle, compact && styles.buttonTitleCompact]} numberOfLines={1}>
              {isRec
                ? isLiveStream
                  ? isAiSpeaking
                    ? 'AI 回覆中（講完自動繼續聽）'
                    : `即時對話中 ${seconds}s（停頓秒回 / 點此結束）`
                  : `說話中 ${seconds}s（點擊結束並送出）`
                : isProcessingVoice
                  ? 'AI 極速回覆中...'
                  : label}
            </Text>
            {!compact && (
              <Text style={styles.buttonSub}>
                {isRec
                  ? '連續即時對話已開啟，不需重複按鍵，講完停頓 0.5 秒自動秒回'
                  : '⚡ 點擊開啟即時連續對話 · 邊講邊聽、邊生成邊播放'}
              </Text>
            )}
          </View>
        </Pressable>

        {isAiSpeaking && (
          <Pressable onPress={interruptAiPlayback} style={styles.interruptBtn}>
            <Text style={styles.interruptBtnText}>🤚 打斷</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    width: '100%',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  liveBubble: {
    backgroundColor: '#064E3B',
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#34D399',
  },
  liveBubbleLabel: {
    color: '#6EE7B7',
    fontSize: 11,
    fontWeight: '700',
    marginBottom: 2,
  },
  liveBubbleText: {
    color: '#ECFDF5',
    fontSize: 15,
    fontWeight: '600',
  },
  button: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#059669',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 18,
    shadowColor: '#059669',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.35,
    shadowRadius: 12,
    elevation: 6,
  },
  buttonCompact: {
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 14,
  },
  buttonRecording: {
    backgroundColor: '#DC2626',
    shadowColor: '#DC2626',
  },
  buttonAiSpeaking: {
    backgroundColor: '#0284C7',
    shadowColor: '#0284C7',
  },
  buttonPressed: {
    opacity: 0.9,
    transform: [{ scale: 0.985 }],
  },
  micIcon: {
    fontSize: 22,
  },
  micIconCompact: {
    fontSize: 18,
  },
  textCol: {
    flexShrink: 1,
  },
  buttonTitle: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  buttonTitleCompact: {
    fontSize: 13,
  },
  buttonSub: {
    color: '#D1FAE5',
    fontSize: 12,
    marginTop: 2,
  },
  interruptBtn: {
    backgroundColor: '#FEF3C7',
    borderWidth: 1,
    borderColor: '#F59E0B',
    borderRadius: 14,
    paddingHorizontal: 10,
    paddingVertical: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  interruptBtnText: {
    color: '#B45309',
    fontSize: 12,
    fontWeight: '800',
  },
});
