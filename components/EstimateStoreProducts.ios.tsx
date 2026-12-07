import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button, Linking, Text } from 'react-native';
import {
  getAvailablePurchases,
  getPendingTransactionsIOS,
  isUserCancelledError,
  syncIOS,
  useIAP,
  type Purchase,
} from 'expo-iap';
import type { EstimateStoreProductsProps } from './EstimateStoreProducts';
import { MONTHLY_PRO_PRODUCT, SINGLE_ESTIMATE_PRODUCT } from '../types/estimateBilling';
import { useTheme } from '../context/ThemeContext';

const subscriptionUrl = 'https://apps.apple.com/account/subscriptions';
const termsUrl = 'https://www.apple.com/legal/internet-services/itunes/dev/stdeula/';
const privacyUrl = 'https://www.secondcheck.gen.tr/privacy.html';

export default function EstimateStoreProducts({ account, report }: EstimateStoreProductsProps) {
  const { colors } = useTheme();
  const userId = account.session?.userId;
  const processing = useRef(new Set<string>());
  const [busy, setBusy] = useState(false);

  function reportError(error: unknown) {
    if (!isUserCancelledError(error)) {
      report(error instanceof Error ? error.message : 'App Store işlemi tamamlanamadı.');
    }
  }

  async function verify(purchase: Purchase, finish: boolean) {
    if (purchase.storeId !== 'apple' || !('transactionId' in purchase) || !userId) return;
    const kind = purchase.productId === SINGLE_ESTIMATE_PRODUCT ? 'credit'
      : purchase.productId === MONTHLY_PRO_PRODUCT ? 'pro' : null;
    const transactionId = purchase.transactionId;
    if (!kind || !transactionId || processing.current.has(transactionId)) return;
    if ('appAccountToken' in purchase && purchase.appAccountToken
        && purchase.appAccountToken.toLowerCase() !== userId.toLowerCase()) return;
    if (purchase.purchaseState === 'pending') {
      report('App Store satın alma onayı bekleniyor.');
      return;
    }
    if (purchase.purchaseState !== 'purchased') return;

    processing.current.add(transactionId);
    try {
      await account.purchase(transactionId, kind, 'appstore');
      if (finish) await finishTransaction({ purchase, isConsumable: kind === 'credit' });
      report(kind === 'credit' ? 'Tek tahmin hakkınız güncellendi.' : 'Pro aboneliğiniz etkin.');
    } finally {
      processing.current.delete(transactionId);
    }
  }

  const { connected, products, subscriptions, fetchProducts, requestPurchase, finishTransaction, reconnect } = useIAP({
    onPurchaseSuccess: (purchase) => { void verify(purchase, true).catch(reportError); },
    onPurchaseError: reportError,
    onError: reportError,
  });

  const recoverPending = useEffectEvent(() => {
    void getPendingTransactionsIOS().then((pending) => {
      return Promise.allSettled(pending.map((purchase) => verify(purchase, true)));
    }).then((results) => {
      const failed = results.find((result) => result.status === 'rejected');
      if (failed?.status === 'rejected') reportError(failed.reason);
    }).catch(reportError);
  });

  useEffect(() => {
    if (connected) {
      void fetchProducts({ skus: [SINGLE_ESTIMATE_PRODUCT, MONTHLY_PRO_PRODUCT], type: 'all' });
      recoverPending();
    }
  }, [connected, fetchProducts]);

  const single = products.find((product) => product.id === SINGLE_ESTIMATE_PRODUCT && product.platform === 'ios');
  const monthly = subscriptions.find((product) => product.id === MONTHLY_PRO_PRODUCT && product.platform === 'ios'
    && product.subscriptionPeriodNumberIOS === '1' && product.subscriptionPeriodUnitIOS === 'month');

  async function buy(kind: 'credit' | 'pro') {
    if (!userId || busy) return;
    const product = kind === 'credit' ? single : monthly;
    if (!product) return;
    setBusy(true);
    report('');
    try {
      await requestPurchase({
        type: kind === 'credit' ? 'in-app' : 'subs',
        request: { apple: { sku: product.id, appAccountToken: userId, andDangerouslyFinishTransactionAutomatically: false } },
      });
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    if (busy) return;
    setBusy(true);
    report('');
    try {
      if (!connected && !await reconnect()) throw new Error('App Store’a bağlanılamadı.');
      await syncIOS();
      const pending = await getPendingTransactionsIOS();
      const available = await getAvailablePurchases({ onlyIncludeActiveItemsIOS: true });
      const transactions = new Map([...available, ...pending].map((purchase) => [purchase.id, purchase]));
      const unfinished = new Set(pending.map((purchase) => purchase.id));
      // A rejected purchase must not prevent the other owned purchases from being restored.
      const restored = await Promise.allSettled(
        [...transactions.values()].map((purchase) => verify(purchase, unfinished.has(purchase.id))),
      );
      await account.readQuota();
      const failed = restored.find((result) => result.status === 'rejected');
      if (failed?.status === 'rejected') reportError(failed.reason);
      else report('Satın almalar ve tahmin hakları güncellendi.');
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }

  function open(url: string) {
    void Linking.openURL(url).catch(reportError);
  }

  return <>
    <Text style={{ color: colors.text, fontWeight: '700' }}>Tek tahmin</Text>
    <Text style={{ color: colors.muted }}>Hesabınıza bir ek fiyat tahmini hakkı ekler.</Text>
    {single
      ? <Button title={'1 tahmin satın al · ' + single.displayPrice} disabled={busy} onPress={() => { void buy('credit'); }} />
      : <Text style={{ color: colors.muted }}>Tek tahmin ürünü şu anda satışta görünmüyor.</Text>}
    <Text style={{ color: colors.text, fontWeight: '700' }}>SecondCheck Pro</Text>
    <Text style={{ color: colors.muted }}>Sınırsız fiyat tahmini. İptal edilene kadar her ay otomatik yenilenir.</Text>
    {account.quota?.pro
      ? <Text style={{ color: colors.successText }}>Pro aboneliğiniz etkin.</Text>
      : monthly
        ? <Button title={'Pro’ya abone ol · ' + monthly.displayPrice + '/ay'} disabled={busy} onPress={() => { void buy('pro'); }} />
        : <Text style={{ color: colors.muted }}>Aylık Pro paketi şu anda satışta görünmüyor.</Text>}
    <Button title="Satın almaları geri yükle" disabled={busy} onPress={() => { void restore(); }} />
    <Button title="App Store aboneliklerini yönet" onPress={() => open(subscriptionUrl)} />
    <Button title="Kullanım Koşulları" onPress={() => open(termsUrl)} />
    <Button title="Gizlilik Politikası" onPress={() => open(privacyUrl)} />
  </>;
}
