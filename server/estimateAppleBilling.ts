import {
  APIException,
  AppStoreServerAPIClient,
  Environment,
  SignedDataVerifier,
  Status,
  Type,
} from '@apple/app-store-server-library';
import { MONTHLY_PRO_PRODUCT, SINGLE_ESTIMATE_PRODUCT } from '../types/estimateBilling';
import { accountExists, BillingError, registerStorePurchase, type PurchaseKind } from './estimateBilling';

export const APPLE_PURCHASE_PREFIX = 'appstore:';
const APP_BUNDLE_ID = 'com.secondcheck.app';
const transactionIdPattern = /^\d{1,32}$/;

interface AppleServices {
  environment: Environment;
  client: AppStoreServerAPIClient;
  verifier: SignedDataVerifier;
}

let appleServices: AppleServices | undefined;

function getAppleServices(): AppleServices {
  if (appleServices) return appleServices;

  const environment = process.env.SECONDCHECK_APPLE_ENVIRONMENT;
  const key = process.env.SECONDCHECK_APPLE_PRIVATE_KEY;
  const keyId = process.env.SECONDCHECK_APPLE_KEY_ID;
  const issuerId = process.env.SECONDCHECK_APPLE_ISSUER_ID;
  const encodedRoots: string | undefined = process.env.SECONDCHECK_APPLE_ROOT_CA_BASE64;
  const rootCertificates = encodedRoots?.split(',')
    .map((value) => Buffer.from(value.trim(), 'base64')).filter((value) => value.length > 0);
  const appAppleId = Number(process.env.SECONDCHECK_APPLE_APP_ID);
  if ((environment !== Environment.PRODUCTION && environment !== Environment.SANDBOX)
      || !key || !keyId || !issuerId || !rootCertificates?.length
      || (environment === Environment.PRODUCTION && (!Number.isSafeInteger(appAppleId) || appAppleId < 1))) {
    throw new BillingError(503, 'App Store satın alma doğrulaması yapılandırılmamış.');
  }

  const client = new AppStoreServerAPIClient(key.replace(/\\n/g, '\n'), keyId, issuerId, APP_BUNDLE_ID, environment);
  const verifier = new SignedDataVerifier(rootCertificates, true, environment, APP_BUNDLE_ID,
    environment === Environment.PRODUCTION ? appAppleId : undefined);
  appleServices = { environment, client, verifier };
  return appleServices;
}

function plan(productId: string | undefined, type: string | undefined): PurchaseKind | undefined {
  if (productId === SINGLE_ESTIMATE_PRODUCT && type === Type.CONSUMABLE) return 'credit';
  if (productId === MONTHLY_PRO_PRODUCT && type === Type.AUTO_RENEWABLE_SUBSCRIPTION) return 'pro';
  return undefined;
}

function storageToken(environment: Environment, id: string): string {
  return APPLE_PURCHASE_PREFIX + environment + ':' + id;
}

function expiryDate(expiresDate: number | undefined): string | null {
  if (typeof expiresDate !== 'number' || !Number.isFinite(expiresDate)) return null;
  const date = new Date(expiresDate);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

async function subscriptionEntitlement(
  { client, verifier }: AppleServices, originalId: string, owner: string,
): Promise<{ eligible: boolean; expiry: string | null }> {
  const statuses = await client.getAllSubscriptionStatuses(originalId);
  const item = statuses.data?.flatMap((group) => group.lastTransactions ?? [])
    .find((entry) => entry.originalTransactionId === originalId);
  if (!item?.signedTransactionInfo) throw new BillingError(503, 'App Store abonelik durumu henüz alınamadı.');
  const latest = await verifier.verifyAndDecodeTransaction(item.signedTransactionInfo);
  if (latest.originalTransactionId !== originalId || plan(latest.productId, latest.type) !== 'pro'
      || (latest.appAccountToken && latest.appAccountToken.toLowerCase() !== owner)) {
    throw new BillingError(403, 'App Store aboneliği bu hesapla eşleşmiyor.');
  }

  if (latest.revocationDate || item.status === Status.REVOKED) return { eligible: false, expiry: null };
  let expiry = expiryDate(latest.expiresDate);
  let active = item.status === Status.ACTIVE;
  if (item.status === Status.BILLING_GRACE_PERIOD && item.signedRenewalInfo) {
    const renewal = await verifier.verifyAndDecodeRenewalInfo(item.signedRenewalInfo);
    const graceExpiry = expiryDate(renewal.gracePeriodExpiresDate);
    if (renewal.originalTransactionId === originalId && graceExpiry) {
      expiry = graceExpiry;
      active = true;
    }
  }
  return { eligible: active && !!expiry && Date.parse(expiry) > Date.now(), expiry };
}

export async function verifyApplePurchase(
  claimedUser: string | null, transactionId: string, expectedKind: PurchaseKind, storedToken?: string,
): Promise<boolean> {
  if (!transactionIdPattern.test(transactionId)) throw new BillingError(400, 'App Store işlem kimliği geçersiz.');
  const services = getAppleServices();
  let signedTransactionInfo: string | undefined;
  try {
    ({ signedTransactionInfo } = await services.client.getTransactionInfo(transactionId));
  } catch (error) {
    if (!(error instanceof APIException) || error.httpStatusCode !== 404) throw error;
    if (!claimedUser || !storedToken) throw new BillingError(409, 'App Store satın alması bulunamadı.');
    await registerStorePurchase(claimedUser, storedToken, expectedKind, false, true, null);
    return false;
  }
  if (!signedTransactionInfo) throw new BillingError(503, 'App Store işlem doğrulaması tamamlanamadı.');
  const transaction = await services.verifier.verifyAndDecodeTransaction(signedTransactionInfo);
  const kind = plan(transaction.productId, transaction.type);
  if (kind !== expectedKind || transaction.transactionId !== transactionId
      || (kind === 'credit' && transaction.quantity !== 1)) {
    throw new BillingError(409, 'App Store ürünü veya satın alma türü uyuşmuyor.');
  }
  let owner = transaction.appAccountToken?.toLowerCase();
  const originalId = transaction.originalTransactionId;
  if (!owner && kind === 'pro' && originalId && originalId !== transactionId) {
    const original = await services.client.getTransactionInfo(originalId);
    if (original.signedTransactionInfo) {
      const firstPurchase = await services.verifier.verifyAndDecodeTransaction(original.signedTransactionInfo);
      if (firstPurchase.transactionId === originalId && plan(firstPurchase.productId, firstPurchase.type) === 'pro') {
        owner = firstPurchase.appAccountToken?.toLowerCase();
      }
    }
  }
  if (!owner || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(owner)
      || (claimedUser && owner !== claimedUser.toLowerCase())) {
    throw new BillingError(403, 'Bu satın alma başka bir SecondCheck hesabına bağlı.');
  }
  if (!claimedUser && !await accountExists(owner)) return false;

  const receiptId = kind === 'pro' ? transaction.originalTransactionId : transaction.transactionId;
  if (!receiptId || !transactionIdPattern.test(receiptId)) throw new BillingError(409, 'App Store işlem kimliği doğrulanamadı.');
  const key = storageToken(services.environment, receiptId);
  if (storedToken && key !== storedToken) throw new BillingError(403, 'App Store satın alma kaydı uyuşmuyor.');
  const { eligible, expiry } = kind === 'pro' ? await subscriptionEntitlement(services, receiptId, owner)
    : { eligible: !transaction.revocationDate, expiry: null };

  if (!await registerStorePurchase(owner, key, kind, eligible, true, expiry)) {
    throw new BillingError(403, 'Bu satın alma başka bir SecondCheck hesabına bağlı.');
  }
  return eligible;
}

export async function refreshApplePurchase(user: string, stored: string, kind: PurchaseKind): Promise<boolean> {
  const { environment } = getAppleServices();
  const prefix = APPLE_PURCHASE_PREFIX + environment + ':';
  if (!stored.startsWith(prefix)) throw new BillingError(503, 'App Store satın almasının çalışma ortamı uyuşmuyor.');
  return verifyApplePurchase(user, stored.slice(prefix.length), kind, stored);
}

export async function processAppleNotification(signedPayload: string) {
  const { verifier } = getAppleServices();
  const notification = await verifier.verifyAndDecodeNotification(signedPayload);
  const signed = notification.data?.signedTransactionInfo;
  if (!signed) return;
  const transaction = await verifier.verifyAndDecodeTransaction(signed);
  const kind = plan(transaction.productId, transaction.type);
  if (!kind || !transaction.transactionId) return;
  await verifyApplePurchase(null, transaction.transactionId, kind);
}
