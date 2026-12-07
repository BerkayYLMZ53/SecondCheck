import { OAuth2Client } from 'google-auth-library';
import { BillingError, billingConfig, supabase, verifyPlayPurchase } from '../server/estimateBilling';
import { readLimitedText } from '../server/listingMetadata';
import { SINGLE_ESTIMATE_PRODUCT } from '../types/estimateBilling';

const oauth = new OAuth2Client();

async function processNotification(request: Request) {
  if (request.method !== 'POST') return new Response(null, { status: 405 });
  const audience = process.env.SECONDCHECK_PLAY_PUSH_AUDIENCE;
  const sender = process.env.SECONDCHECK_PLAY_PUSH_SERVICE_EMAIL;
  if (!audience || !sender) return new Response(null, { status: 503 });

  try {
    const idToken = request.headers.get('authorization')?.match(/^Bearer ([^\s]+)$/i)?.[1];
    if (!idToken) return new Response(null, { status: 401 });
    const ticket = await oauth.verifyIdToken({ idToken, audience });
    const payload = ticket.getPayload();
    if (payload?.email !== sender || !payload?.email_verified) return new Response(null, { status: 401 });
  } catch {
    return new Response(null, { status: 401 });
  }

  try {
    billingConfig();
    const envelope = JSON.parse(await readLimitedText(request, 16384));
    if (typeof envelope.message?.data !== 'string') return new Response(null, { status: 204 });
    const event = JSON.parse(Buffer.from(envelope.message.data, 'base64').toString('utf-8'));
    if (event.packageName !== 'com.secondcheck.app') return new Response(null, { status: 204 });

    const credit = event.oneTimeProductNotification;
    const subscription = event.subscriptionNotification;
    if (credit?.sku === SINGLE_ESTIMATE_PRODUCT && typeof credit.purchaseToken === 'string') {
      await verifyPlayPurchase(null, credit.purchaseToken, 'credit');
    } else if (typeof subscription?.purchaseToken === 'string') {
      await verifyPlayPurchase(null, subscription.purchaseToken, 'pro');
    } else if (typeof event.voidedPurchaseNotification?.purchaseToken === 'string') {
      const token = event.voidedPurchaseNotification.purchaseToken;
      const params = new URLSearchParams({ token: 'eq.' + token, select: 'user_id,kind' });
      const response = await supabase('/rest/v1/estimate_store_purchases?' + params, { service: true });
      if (!response.ok) return new Response(null, { status: 503 });
      const [purchase] = await response.json();
      if (purchase) await verifyPlayPurchase(purchase.user_id, token, purchase.kind, true);
    }
    return new Response(null, { status: 204 });
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof BillingError && [403, 409].includes(error.status))) {
      return new Response(null, { status: 204 });
    }
    return new Response(null, { status: 503 });
  }
}

export default { fetch: processNotification };
