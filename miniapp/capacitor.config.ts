import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.hdasebingo.app',
  appName: 'Hdase Bingo',
  webDir: 'dist',
  server: {
    url: 'https://hdasebingo.com',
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
    backgroundColor: '#070b14',
    webContentsDebuggingEnabled: false,
  },
};

export default config;
