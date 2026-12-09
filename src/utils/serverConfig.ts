import Constants from 'expo-constants';
import { Platform } from 'react-native';

export function getDefaultBackendUrl(): string {
  const envUrl = process.env.EXPO_PUBLIC_BACKEND_URL?.trim();
  if (envUrl) {
    return envUrl.replace(/\/+$/, '');
  }

  if (Platform.OS === 'web') {
    if (typeof window !== 'undefined' && window.location?.hostname) {
      const host = window.location.hostname === 'localhost' ? '127.0.0.1' : window.location.hostname;
      return `http://${host}:8000`;
    }
    return 'http://127.0.0.1:8000';
  }

  // On Expo Go (iOS / Android), extract the Metro LAN IP so physical phones reach the PC backend
  const hostUri =
    Constants.expoConfig?.hostUri ??
    (Constants as unknown as { manifest2?: { extra?: { expoGo?: { debuggerHost?: string } } } })
      .manifest2?.extra?.expoGo?.debuggerHost;

  if (hostUri) {
    const host = hostUri.split(':')[0];
    const isTunnelHost =
      host.endsWith('.exp.direct') ||
      host.endsWith('.ngrok-free.app') ||
      host.endsWith('.ngrok.io') ||
      host.endsWith('.trycloudflare.com');
    if (host && host !== 'localhost' && host !== '127.0.0.1' && !isTunnelHost) {
      return `http://${host}:8000`;
    }
  }

  if (Platform.OS === 'android') {
    return 'http://10.0.2.2:8000';
  }
  // Fallback to detected PC LAN IP for iOS when using Expo Tunnel on the same LAN
  return 'http://192.168.0.184:8000';
}

export function toWebSocketUrl(httpUrl: string, sessionId: string, role: 'mobile' | 'kiosk'): string {
  const clean = httpUrl.trim().replace(/\/+$/, '');
  const wsBase = clean.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
  return `${wsBase}/ws/${encodeURIComponent(sessionId)}?role=${role}`;
}
