import { APPLE_PURCHASE_PREFIX, refreshApplePurchase, verifyApplePurchase } from '../server/estimateAppleBilling';
import { getProductById } from '../data/devices';
import { BillingError, billingConfig, rpc, supabase, listStorePurchases, verifyPlayPurchase } from '../server/estimateBilling';
import { ListingFetchError, readLimitedText } from '../server/listingMetadata';
import type { Estimate, EstimateQuota, EstimateSession } from '../types/estimateBilling';
import { buildValuation } from '../utils/priceEstimate';

type AuthPayload = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  user?: { id?: string };
};

function json(body: object, status = 200): Response {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

async function getUser(request: Request): Promise<string> {
  const token = request.headers.get('Authorization')?.match(/^Bearer ([^\s,]+)$/i)?.[1];
  if (!token) throw new BillingError(401, 'Devam etmek için hesabınıza giriş yapın.');
  const response = await supabase('/auth/v1/user', { accessToken: token });
  if (response.status === 401 || response.status === 403) throw new BillingError(401, 'Oturumunuzun süresi doldu.');
  if (!response.ok) throw new BillingError(503, 'Hesap doğrulanamadı.');
  const { id } = await response.json();
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/i.test(id)) throw new BillingError(401, 'Hesap doğrulanamadı.');
  return id;
}

async function auth(path: string, body: object): Promise<EstimateSession> {
  const response = await supabase('/auth/v1/' + path, { method: 'POST', body });
  if (response.status === 429) throw new BillingError(429, 'Çok fazla istek gönderildi. Biraz sonra tekrar deneyin.');
  if (!response.ok) throw new BillingError(response.status >= 500 ? 503 : 401, 'Kod veya oturum geçersiz. Yeni bir kod isteyin.');
  const payload: AuthPayload = await response.json();
  if (!payload.access_token || !payload.refresh_token || !payload.user?.id || !payload.expires_in) {
    throw new BillingError(503, 'Oturum açılamadı.');
  }
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token,
    userId: payload.user.id,
    expiresAt: Date.now() + payload.expires_in * 1000,
  };
}

function emailAddress(value: unknown): string {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new BillingError(400, 'Geçerli bir e-posta adresi yazın.');
  }
  return email;
}

function estimateInput(body: Record<string, unknown>) {
  const { productId, askingPrice, condition } = body;
  if (typeof productId !== 'string' || typeof askingPrice !== 'number' || !Number.isFinite(askingPrice)
      || askingPrice <= 0 || askingPrice > Number.MAX_SAFE_INTEGER / 100
      || (condition !== 'boxed' && condition !== 'device' && condition !== 'cosmetic')) {
    throw new BillingError(400, 'Ürün, fiyat ve kondisyon bilgilerini kontrol edin.');
  }
  const cents = Math.round(askingPrice * 100);
  if (cents < 1 || !Number.isSafeInteger(cents)) throw new BillingError(400, 'Geçerli bir fiyat girin.');
  const product = getProductById(productId);
  if (!product || product.fairPrice <= 0) throw new BillingError(404, 'Bu cihaz için fiyat tahmini bulunamadı.');
  return { product, cents, condition } as const;
}

async function syncPurchases(user: string) {
  const purchases = await listStorePurchases(user);
  await Promise.all(purchases.map(({ token, kind }) => token.startsWith(APPLE_PURCHASE_PREFIX)
    ? refreshApplePurchase(user, token, kind)
    : verifyPlayPurchase(user, token, kind, true)));
}

async function handler(request: Request) {
  if (request.method !== 'POST') return json({ error: 'Yalnızca POST kullanılabilir.' }, 405);
  try {
    billingConfig();
    let body: Record<string, unknown>;
    try {
      const input: unknown = JSON.parse(await readLimitedText(request, 8192));
      if (typeof input !== 'object' || !input || Array.isArray(input)) throw new Error();
      body = input as Record<string, unknown>;
    } catch (error) {
      if (error instanceof ListingFetchError) throw new BillingError(error.status, 'İstek çok büyük.');
      throw new BillingError(400, 'Geçerli bir istek gönderin.');
    }

    if (body.action === 'otp') {
      const deleting = body.purpose === 'delete';
      const response = await supabase('/auth/v1/otp', {
        method: 'POST',
        body: { email: emailAddress(body.email), create_user: !deleting },
      });
      if (response.status === 429) throw new BillingError(429, 'Biraz bekleyip yeniden kod isteyin.');
      if (!response.ok && (!deleting || response.status >= 500)) throw new BillingError(503, 'Kod gönderilemedi.');
      return json({ sent: true });
    }
    if (body.action === 'verify') {
      if (typeof body.token !== 'string' || !/^\d{6,8}$/.test(body.token)) throw new BillingError(400, 'E-posta kodunu kontrol edin.');
      return json({ session: await auth('verify', { type: 'email', email: emailAddress(body.email), token: body.token }) });
    }
    if (body.action === 'refresh') {
      if (typeof body.refreshToken !== 'string' || body.refreshToken.length > 2048) throw new BillingError(401, 'Yeniden giriş yapın.');
      return json({ session: await auth('token?grant_type=refresh_token', { refresh_token: body.refreshToken }) });
    }

    const user = await getUser(request);
    if (body.action === 'delete') {
      const response = await supabase('/auth/v1/admin/users/' + user, { method: 'DELETE', service: true });
      if (!response.ok) throw new BillingError(503, 'Hesap silinemedi. Tekrar deneyin.');
      return json({ deleted: true });
    }
    if (body.action === 'purchase') {
      const { token, kind, store = 'play' } = body;
      if (typeof token !== 'string' || !token || token.length > 2048
          || (kind !== 'credit' && kind !== 'pro') || (store !== 'play' && store !== 'appstore')
          || (store === 'play' && (token.length < 10 || token.startsWith(APPLE_PURCHASE_PREFIX)))) {
        throw new BillingError(400, 'Satın alma bilgileri geçersiz.');
      }
      const active = store === 'appstore'
        ? await verifyApplePurchase(user, token, kind)
        : await verifyPlayPurchase(user, token, kind);
      if (!active) throw new BillingError(409, 'Satın alma henüz etkin değil.');
      return json({ quota: await rpc<EstimateQuota>('estimate_billing_quota', { p_user: user }) });
    }
    if (body.action === 'quota') {
      await syncPurchases(user);
      return json({ quota: await rpc<EstimateQuota>('estimate_billing_quota', { p_user: user }) });
    }
    if (body.action === 'estimate') {
      const { product, cents, condition } = estimateInput(body);
      await syncPurchases(user);
      const result = await rpc<{ estimate: Estimate | null; quota: EstimateQuota }>('estimate_use_quota', {
        p_user: user,
        p_key: JSON.stringify([product.id, cents, condition]),
        p_result: buildValuation(product, cents / 100, condition),
      });
      return result.estimate ? json(result) : json({ ...result, error: 'Bu ayki ücretsiz tahmin haklarınız doldu.' }, 402);
    }
    return json({ error: 'İşlem bulunamadı.' }, 400);
  } catch (error) {
    if (error instanceof BillingError) return json({ error: error.message }, error.status);
    return json({ error: 'Tahmin servisine ulaşılamadı. Tekrar deneyin.' }, 503);
  }
}

export default { fetch: handler };
