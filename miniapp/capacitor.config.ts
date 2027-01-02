import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.hdasebingo.app',
  appName: 'Hdase Bingo',
  // Ultra-light shell (only a few KB) because server.url loads live from https://hdasebingo.com
  webDir: 'capacitor-shell',
  server: {
    url: 'https://hdasebingo.com',
    errorPath: 'offline.html',
    cleartext: false,
    androidScheme: 'https',
    // Allow navigation to hdasebingo.com, Supabase, Cloudflare R2 media, and backend APIs
    allowNavigation: [
      'hdasebingo.com',
      '*.hdasebingo.com',
      '*.supabase.co',
      '*.r2.dev',
      '*.vercel.app',
      '*.onrender.com',
      '*.railway.app',
    ],
  },
  android: {
    allowMixedContent: false,
    backgroundColor: '#ffffff',
    webContentsDebuggingEnabled: false,
  },
};

export default config;
