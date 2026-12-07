import { GoogleAuth } from 'google-auth-library';
import { MONTHLY_PRO_PRODUCT, SINGLE_ESTIMATE_PRODUCT } from '../types/estimateBilling';

const PACKAGE = 'com.secondcheck.app';
const PLAY = 'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/' + PACKAGE;
const activeSubscription = new Set([
  'SUBSCRIPTION_STATE_ACTIVE',
  'SUBSCRIPTION_STATE_IN_GRACE_PERIOD',
  'SUBSCRIPTION_STATE_CANCELED',
]);

export class BillingError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function billingConfig() {
  const url = process.env.SECONDCHECK_SUPABASE_URL;
  const publicKey = process.env.SECONDCHECK_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SECONDCHECK_SUPABASE_SERVICE_ROLE_KEY;
  if (!url?.startsWith('https://') || !publicKey || !serviceKey) {
    throw new BillingError(503, 'Tahmin servisi geçici olarak kullanılamıyor.');
  }
  return { url: url.replace(/\/$/, ''), publicKey, serviceKey };
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  accessToken?: string;
  service?: boolean;
}

export function supabase(path: string, options: RequestOptions = {}) {
  const config = billingConfig();
  const apiKey = options.service ? config.serviceKey : config.publicKey;
  return fetch(config.url + path, {
    method: options.method ?? 'GET',
    headers: {
      apikey: apiKey,
      Authorization: 'Bearer ' + (options.accessToken ?? apiKey),
      'Content-Type': 'application/json',
    },
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
    signal: AbortSignal.timeout(10000),
  });
}

export async function rpc<T>(name: string, body: object): Promise<T> {
  const response = await supabase('/rest/v1/rpc/' + name, { method: 'POST', service: true, body });
  if (!response.ok) throw new BillingError(503, 'Tahmin hakları şu anda güncellenemiyor.');
  return response.json() as Promise<T>;
}

let playAuth: GoogleAuth | undefined;

async function playRequest<T>(path: string, method: 'GET' | 'POST' = 'GET'): Promise<T | null> {
  const credentials = process.env.SECONDCHECK_PLAY_SERVICE_ACCOUNT_JSON;
  if (!credentials) throw new BillingError(503, 'Google Play satın alma doğrulaması yapılandırılmamış.');
  playAuth ??= new GoogleAuth({
    credentials: JSON.parse(credentials),
    scopes: ['https://www.googleapis.com/auth/androidpublisher'],
  });
  const client = await playAuth.getClient();
  const headers = await client.getRequestHeaders();
  const response = await fetch(PLAY + path, {
    method,
    headers: { Authorization: headers.get('authorization') ?? '', 'Content-Type': 'application/json' },
    body: method === 'POST' ? '{}' : undefined,
    signal: AbortSignal.timeout(10000),
  });
  if (method === 'GET' && (response.status === 404 || response.status === 410)) return null;
  if (!response.ok) throw new BillingError(503, 'Google Play doğrulaması tamamlanamadı. Tekrar deneyin.');
  return method === 'GET' ? response.json() as Promise<T> : null;
}

export type PurchaseKind = 'credit' | 'pro';

interface PlayCredit {
  obfuscatedExternalAccountId?: string;
  purchaseStateContext?: { purchaseState?: string };
  productLineItem?: {
    productId?: string;
    productOfferDetails?: { quantity?: number; refundableQuantity?: number; consumptionState?: string };
  }[];
}

interface PlaySubscription {
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  subscriptionState?: string;
  acknowledgementState?: string;
  lineItems?: { productId?: string; expiryTime?: string; offerDetails?: { basePlanId?: string } }[];
}

export function registerStorePurchase(user: string, token: string, kind: PurchaseKind, eligible: boolean, finalized: boolean, expiry: string | null) {
  return rpc<boolean>('estimate_register_purchase', {
    p_user: user, p_token: token, p_kind: kind, p_eligible: eligible, p_finalized: finalized, p_expires_at: expiry,
  });
}

function matchedOwner(actual: string | undefined, claimed: string | null) {
  if (!actual || !/^[a-f0-9-]{36}$/i.test(actual) || (claimed && actual !== claimed)) {
    throw new BillingError(403, 'Bu satın alma başka bir SecondCheck hesabına bağlı.');
  }
  return actual;
}

export async function accountExists(user: string) {
  const response = await supabase('/auth/v1/admin/users/' + user, { service: true });
  if (response.status === 404) return false;
  if (!response.ok) throw new BillingError(503, 'Hesap doğrulanamadı.');
  return true;
}

export async function verifyPlayPurchase(claimed: string | null, token: string, kind: PurchaseKind, stored = false) {
  const pathToken = encodeURIComponent(token);

  if (kind === 'credit') {
    const purchase = await playRequest<PlayCredit>('/purchases/productsv2/tokens/' + pathToken);
    const item = purchase?.productLineItem?.[0];
    const offer = item?.productOfferDetails;
    if (!purchase && stored && claimed) return registerStorePurchase(claimed, token, kind, false, true, null);
    if (!purchase || purchase.productLineItem?.length !== 1 || item?.productId !== SINGLE_ESTIMATE_PRODUCT
        || (offer?.quantity ?? 1) !== 1) {
      throw new BillingError(409, 'Tek tahmin satın alması doğrulanamadı.');
    }
    const user = matchedOwner(purchase.obfuscatedExternalAccountId, claimed);
    if (!claimed && !await accountExists(user)) return false;
    const state = purchase.purchaseStateContext?.purchaseState;
    const eligible = state === 'PURCHASED' && offer?.refundableQuantity !== 0;
    const consumed = offer?.consumptionState === 'CONSUMPTION_STATE_CONSUMED';
    // Commit the token before consuming it. A later sync can recover if consumption completed
    // but saving the local response or the final entitlement failed.
    if (!await registerStorePurchase(user, token, kind, eligible, consumed || state === 'CANCELLED', null)) {
      throw new BillingError(403, 'Bu satın alma başka bir SecondCheck hesabına bağlı.');
    }
    if (eligible && !consumed) {
      const endpoint = '/purchases/products/' + SINGLE_ESTIMATE_PRODUCT + '/tokens/' + pathToken + ':consume';
      try {
        await playRequest(endpoint, 'POST');
      } catch (error) {
        const current = await playRequest<PlayCredit>('/purchases/productsv2/tokens/' + pathToken);
        if (current?.productLineItem?.[0]?.productOfferDetails?.consumptionState !== 'CONSUMPTION_STATE_CONSUMED') throw error;
      }
      await registerStorePurchase(user, token, kind, true, true, null);
    }
    return eligible;
  }

  const purchase = await playRequest<PlaySubscription>('/purchases/subscriptionsv2/tokens/' + pathToken);
  if (!purchase && stored && claimed) return registerStorePurchase(claimed, token, kind, false, true, null);
  if (!purchase) throw new BillingError(409, 'Pro aboneliği doğrulanamadı.');
  const user = matchedOwner(purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId, claimed);
  if (!claimed && !await accountExists(user)) return false;
  const item = purchase.lineItems?.find((entry) => entry.productId === MONTHLY_PRO_PRODUCT && entry.offerDetails?.basePlanId === 'monthly');
  if (!item) throw new BillingError(409, 'Bu Pro paketi uygulamada tanımlı değil.');
  const expires = item.expiryTime && Number.isFinite(Date.parse(item.expiryTime)) ? item.expiryTime : null;
  const eligible = activeSubscription.has(purchase.subscriptionState ?? '') && !!expires && Date.parse(expires) > Date.now();
  const acknowledged = purchase.acknowledgementState === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED';
  if (!await registerStorePurchase(user, token, kind, eligible, acknowledged, expires)) {
    throw new BillingError(403, 'Bu satın alma başka bir SecondCheck hesabına bağlı.');
  }
  if (eligible && !acknowledged) {
    const endpoint = '/purchases/subscriptions/' + MONTHLY_PRO_PRODUCT + '/tokens/' + pathToken + ':acknowledge';
    try {
      await playRequest(endpoint, 'POST');
    } catch (error) {
      const current = await playRequest<PlaySubscription>('/purchases/subscriptionsv2/tokens/' + pathToken);
      if (current?.acknowledgementState !== 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED') throw error;
    }
    await registerStorePurchase(user, token, kind, true, true, expires);
  }
  return eligible;
}

export async function listStorePurchases(user: string) {
  const filter = new URLSearchParams({
    select: 'token,kind',
    user_id: 'eq.' + user,
    or: '(and(kind.eq.credit,redeemed_at.is.null,or(eligible.eq.true,finalized.eq.false)),and(kind.eq.pro,expires_at.not.is.null))',
  });
  const result = await supabase('/rest/v1/estimate_store_purchases?' + filter, { service: true });
  if (!result.ok) throw new BillingError(503, 'Satın alma kayıtları alınamadı.');
  return result.json() as Promise<{ token: string; kind: PurchaseKind }[]>;
}
