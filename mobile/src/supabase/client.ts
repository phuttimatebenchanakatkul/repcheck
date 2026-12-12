import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as SecureStore from 'expo-secure-store';
import { AppState, Platform } from 'react-native';

import { getConfig } from '@/config';

import type { Database } from './database.types';
import { createChunkedStorage, type KeyValueStore } from './secureStorage';

export type Supabase = SupabaseClient<Database>;

/**
 * Where the session is kept. On a phone that is the Keychain. A browser has no Keychain (expo-secure-store has no web
 * implementation and throws on every read), so the web build used for development keeps it in the page's localStorage.
 * The shipped app is iOS only; this exists so `expo start --web` is usable for checking a screen.
 */
function sessionStore(): KeyValueStore {
  if (Platform.OS !== 'web') return SecureStore;
  return {
    getItemAsync: async (key) => globalThis.localStorage?.getItem(key) ?? null,
    setItemAsync: async (key, value) => void globalThis.localStorage?.setItem(key, value),
    deleteItemAsync: async (key) => void globalThis.localStorage?.removeItem(key),
  };
}

let client: Supabase | null = null;

/**
 * The app's one Supabase client. The session lives in the Keychain (see secureStorage.ts); refreshing it is paused while the
 * app is in the background and resumed on return, as Supabase recommends for React Native.
 */
export function getSupabase(): Supabase {
  if (client) return client;
  const { supabaseUrl, supabaseKey } = getConfig();
  client = createClient<Database>(supabaseUrl, supabaseKey, {
    auth: {
      storage: createChunkedStorage(sessionStore()),
      autoRefreshToken: true,
      persistSession: true,
      detectSessionInUrl: false, // there is no browser URL to read a session from
      flowType: 'pkce', // OAuth returns a one-time code, never the tokens themselves, in the callback URL
    },
  });
  const created = client;
  AppState.addEventListener('change', (state) => {
    if (state === 'active') created.auth.startAutoRefresh();
    else created.auth.stopAutoRefresh();
  });
  return created;
}
