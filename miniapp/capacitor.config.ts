import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.hdasebingo.app',
  appName: 'Hdase Bingo',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    // Allow navigation to Telegram, Cloudflare R2 media, and backend APIs if opened inside WebView
    allowNavigation: [
      '*.supabase.co',
      '*.r2.dev',
      '*.vercel.app',
      '*.onrender.com',
      '*.railway.app',
    ],
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#070b14',
    webContentsDebuggingEnabled: false,
  },
};

export default config;
