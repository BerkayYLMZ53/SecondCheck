import { useEffect, useRef, useState } from 'react';
import { Button, Linking, Text } from 'react-native';
import { getAvailablePurchases, isUserCancelledError, useIAP, type Purchase } from 'expo-iap';
import type { EstimateStoreProductsProps } from './EstimateStoreProducts';
import { MONTHLY_PRO_PRODUCT, SINGLE_ESTIMATE_PRODUCT } from '../types/estimateBilling';
import { useTheme } from '../context/ThemeContext';

const playSubscriptions = 'https://play.google.com/store/account/subscriptions?package=com.secondcheck.app';

export default function EstimateStoreProducts({ account, report }: EstimateStoreProductsProps) {
  const { colors } = useTheme();
  const userId = account.session?.userId;
  const processing = useRef(new Set<string>());
  const [busy, setBusy] = useState(false);

  async function verify(purchase: Purchase) {
    const kind = purchase.productId === SINGLE_ESTIMATE_PRODUCT ? 'credit'
      : purchase.productId === MONTHLY_PRO_PRODUCT ? 'pro' : null;
    const token = purchase.purchaseToken;
    if (purchase.storeId !== 'play' || !kind || !token || !userId) return;
    if ('obfuscatedAccountIdAndroid' in purchase && purchase.obfuscatedAccountIdAndroid
      && purchase.obfuscatedAccountIdAndroid !== userId) return;
    if (purchase.purchaseState === 'pending') {
      report('Google Play ödemeyi bekliyor. Tamamlandığında haklarınızı yenileyin.');
      return;
    }
    if (purchase.purchaseState !== 'purchased' || processing.current.has(token)) return;
    processing.current.add(token);
    try {
      await account.purchase(token, kind);
      report(kind === 'credit' ? 'Tek tahmin hakkı hesabınıza eklendi.' : 'Pro aboneliğiniz etkin.');
    } finally {
      processing.current.delete(token);
    }
  }

  function reportError(error: unknown) {
    if (!isUserCancelledError(error)) {
      report(error instanceof Error ? error.message : 'Google Play işlemi tamamlanamadı.');
    }
  }

  const { connected, products, subscriptions, fetchProducts, requestPurchase, reconnect } = useIAP({
    onPurchaseSuccess: (purchase) => { void verify(purchase).catch(reportError); },
    onPurchaseError: reportError,
    onError: reportError,
  });

  useEffect(() => {
    if (connected) {
      void fetchProducts({ skus: [SINGLE_ESTIMATE_PRODUCT, MONTHLY_PRO_PRODUCT], type: 'all' });
    }
  }, [connected, fetchProducts]);

  const single = products.find((product) => product.id === SINGLE_ESTIMATE_PRODUCT && product.platform === 'android');
  const singleOffer = single?.platform === 'android'
    ? single.discountOffers?.find((offer) => !offer.rentalDetailsAndroid && !offer.preorderDetailsAndroid && !offer.id)
    : undefined;
  const plan = subscriptions.find((entry) => entry.id === MONTHLY_PRO_PRODUCT);
  const monthly = plan?.subscriptionOffers?.find((offer) => offer.basePlanIdAndroid === 'monthly'
    && offer.pricingPhasesAndroid?.pricingPhaseList.length === 1
    && offer.pricingPhasesAndroid.pricingPhaseList[0]?.billingPeriod === 'P1M'
    && offer.pricingPhasesAndroid.pricingPhaseList[0]?.recurrenceMode === 1);

  async function buy(kind: 'credit' | 'pro') {
    if (!userId || busy) return;
    setBusy(true);
    report('');
    try {
      if (kind === 'credit' && single) {
        await requestPurchase({
          type: 'in-app',
          request: { google: { skus: [single.id], obfuscatedAccountId: userId,
            offerToken: singleOffer?.offerTokenAndroid } },
        });
      }
      if (kind === 'pro' && monthly?.offerTokenAndroid && plan) {
        await requestPurchase({
          type: 'subs',
          request: { google: { skus: [plan.id], obfuscatedAccountId: userId, subscriptionOffers: [
            { sku: plan.id, offerToken: monthly.offerTokenAndroid },
          ] } },
        });
      }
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
      if (!connected && !await reconnect()) throw new Error('Google Play mağazasına bağlanılamadı.');
      for (const purchase of await getAvailablePurchases()) await verify(purchase);
      await account.readQuota();
      report('Satın almalar ve tahmin hakları güncellendi.');
    } catch (error) {
      reportError(error);
    } finally {
      setBusy(false);
    }
  }

  return <>
    <Text style={{ color: colors.text, fontWeight: '700' }}>Tek tahmin</Text>
    <Text style={{ color: colors.muted }}>Hesabınıza bir ek fiyat tahmini hakkı ekler.</Text>
    {single
      ? <Button title={'1 tahmin satın al · ' + (singleOffer?.displayPrice ?? single.displayPrice)} disabled={busy} onPress={() => { void buy('credit'); }} />
      : <Text style={{ color: colors.muted }}>Tek tahmin ürünü şu anda satışta görünmüyor.</Text>}
    <Text style={{ color: colors.text, fontWeight: '700' }}>SecondCheck Pro</Text>
    <Text style={{ color: colors.muted }}>Sınırsız fiyat tahmini. İptal edilene kadar her ay otomatik yenilenir.</Text>
    {account.quota?.pro
      ? <Text style={{ color: colors.successText }}>Pro aboneliğiniz etkin.</Text>
      : monthly?.offerTokenAndroid
        ? <Button title={'Pro’ya abone ol · ' + (monthly.pricingPhasesAndroid?.pricingPhaseList[0]?.formattedPrice ?? monthly.displayPrice) + '/ay'}
            disabled={busy} onPress={() => { void buy('pro'); }} />
        : <Text style={{ color: colors.muted }}>Aylık Pro paketi şu anda satışta görünmüyor.</Text>}
    <Button title="Satın almaları ve hakları yenile" disabled={busy} onPress={() => { void restore(); }} />
    <Button title="Google Play aboneliklerini yönet" onPress={() => { void Linking.openURL(playSubscriptions).catch(reportError); }} />
  </>;
}
