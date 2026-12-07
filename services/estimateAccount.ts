import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';
import type { Estimate, EstimateQuota, EstimateSession } from '../types/estimateBilling';

import type { ValuationCondition } from '../types/savedListing';

const endpoint = (Platform.OS === 'ios' ? process.env.EXPO_PUBLIC_IOS_ESTIMATE_API_URL
  : Platform.OS === 'android' ? process.env.EXPO_PUBLIC_ESTIMATE_API_URL : undefined)?.trim();
export const estimateBillingEnabled = !!endpoint?.startsWith('https://');
const SESSION_KEY = 'secondcheck.estimate.session';

class EstimateError extends Error {
  constructor(readonly status: number, message: string, readonly quota?: EstimateQuota) {
    super(message);
  }
}

async function post<T>(body: object, accessToken?: string): Promise<T> {
  if (!endpoint) throw new Error('Tahmin servisi yapılandırılmamış.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}),
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const result = await response.json();
    if (!response.ok) {
      throw new EstimateError(response.status, result.error ?? 'İşlem tamamlanamadı.', result.quota);
    }
    return result as T;
  } catch (error) {
    if (error instanceof EstimateError) throw error;
    throw new Error('Tahmin servisine bağlanılamadı. Bağlantınızı kontrol edip tekrar deneyin.');
  } finally {
    clearTimeout(timer);
  }
}

export function useEstimateAccount() {
  const [session, setSession] = useState<EstimateSession | null>(null);
  const [quota, setQuota] = useState<EstimateQuota | null>(null);
  const [loading, setLoading] = useState(estimateBillingEnabled);
  const current = useRef<EstimateSession | null>(null);
  const refreshInFlight = useRef<Promise<EstimateSession> | null>(null);
  const storageWrites = useRef<Promise<unknown>>(Promise.resolve());

  useEffect(() => {
    if (!estimateBillingEnabled) return;
    let active = true;
    void getItemAsync(SESSION_KEY).then((raw) => {
      if (!active || !raw) return;
      const saved: EstimateSession = JSON.parse(raw);
      if (saved?.userId && saved.accessToken && saved.refreshToken && saved.expiresAt) {
        current.current = saved;
        setSession(saved);
      }
    }).catch(() => undefined).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, []);

  function writeSession(operation: () => Promise<void>) {
    const write = storageWrites.current.then(operation, operation);
    storageWrites.current = write;
    return write;
  }

  async function persist(next: EstimateSession, previous: EstimateSession | null) {
    await writeSession(async () => {
      if (current.current !== previous) throw new EstimateError(401, 'Oturum değişti. Tekrar giriş yapın.');
      await setItemAsync(SESSION_KEY, JSON.stringify(next));
      if (current.current !== previous) throw new EstimateError(401, 'Oturum değişti. Tekrar giriş yapın.');
      current.current = next;
      setSession(next);
    });
  }

  async function signOut() {
    current.current = null;
    setSession(null);
    setQuota(null);
    await writeSession(() => deleteItemAsync(SESSION_KEY));
  }

  function refresh() {
    if (refreshInFlight.current) return refreshInFlight.current;
    const previous = current.current;
    if (!previous) throw new EstimateError(401, 'Devam etmek için giriş yapın.');
    const task = post<{ session: EstimateSession }>({
      action: 'refresh', refreshToken: previous.refreshToken,
    }).then(async (result) => {
      await persist(result.session, previous);
      return result.session;
    }).catch(async (error) => {
      if (current.current === previous && error instanceof EstimateError && error.status === 401) await signOut();
      throw error;
    }).finally(() => {
      refreshInFlight.current = null;
    });
    refreshInFlight.current = task;
    return task;
  }

  async function authenticated<T>(body: object): Promise<T> {
    const currentSession = current.current;
    if (!currentSession) throw new EstimateError(401, 'Devam etmek için giriş yapın.');
    const authSession = currentSession.expiresAt <= Date.now() + 30000 ? await refresh() : currentSession;
    try {
      return await post<T>(body, authSession.accessToken);
    } catch (error) {
      if (!(error instanceof EstimateError) || error.status !== 401) throw error;
      if (current.current?.userId !== currentSession.userId) throw error;
      const next = current.current === authSession ? await refresh() : current.current;
      return post<T>(body, next.accessToken);
    }
  }

  async function withQuota<T extends { quota: EstimateQuota }>(body: object) {
    const owner = current.current?.userId;
    try {
      const result = await authenticated<T>(body);
      if (owner === current.current?.userId) setQuota(result.quota);
      return result;
    } catch (error) {
      if (owner === current.current?.userId && error instanceof EstimateError && error.quota) setQuota(error.quota);
      throw error;
    }
  }

  const updateQuota = useEffectEvent(() => {
    void withQuota({ action: 'quota' }).catch(() => undefined);
  });
  const userId = session?.userId;
  useEffect(() => {
    if (userId) updateQuota();
  }, [userId]);

  return {
    session,
    quota,
    loading,
    sendCode: (email: string) => post({ action: 'otp', email }),
    signIn: async (email: string, token: string) => {
      const previous = current.current;
      const result = await post<{ session: EstimateSession }>({ action: 'verify', email, token });
      await persist(result.session, previous);
    },
    signOut,
    readQuota: () => withQuota({ action: 'quota' }),
    purchase: (token: string, kind: 'credit' | 'pro', store: 'play' | 'appstore' = 'play') =>
      withQuota({ action: 'purchase', token, kind, store }),
    estimate: async (productId: string, askingPrice: number, condition: ValuationCondition) => {
      try {
        const result = await withQuota<{ quota: EstimateQuota; estimate: Estimate }>({ action: 'estimate', productId, askingPrice, condition });
        return result.estimate;
      } catch (error) {
        if (error instanceof EstimateError && error.status === 402) return null;
        throw error;
      }
    },
    deleteAccount: async () => {
      await authenticated({ action: 'delete' });
      await signOut();
    },
  };
}

export type EstimateAccount = ReturnType<typeof useEstimateAccount>;
