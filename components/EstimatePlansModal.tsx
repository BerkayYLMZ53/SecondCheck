import { useState } from 'react';
import { ActivityIndicator, Alert, Button, Modal, Platform, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useThemedStyles, type ThemeColors } from '../context/ThemeContext';
import type { EstimateAccount } from '../services/estimateAccount';
import EstimateStoreProducts from './EstimateStoreProducts';

interface Props {
  account: EstimateAccount;
  onClose: () => void;
}

export default function EstimatePlansModal({ account, onClose }: Props) {
  const styles = useThemedStyles(createStyles);
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [codeSent, setCodeSent] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setMessage('');
    setBusy(true);
    try {
      await action();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'İşlem tamamlanamadı.');
    } finally {
      setBusy(false);
    }
  }

  function confirmDelete() {
    const store = Platform.OS === 'ios' ? 'App Store’dan' : 'Google Play’den';
    Alert.alert('Hesap silinsin mi?', 'Tahmin geçmişiniz ve kalan haklarınız silinir. Etkin bir Pro aboneliğiniz varsa ' + store + ' ayrıca iptal edin.', [
      { text: 'Vazgeç', style: 'cancel' },
      { text: 'Hesabı sil', style: 'destructive', onPress: () => {
        void run(async () => {
          await account.deleteAccount();
          setCodeSent(false);
          setCode('');
          setEmail('');
          setMessage('Hesabınız silindi.');
        });
      } },
    ]);
  }

  return <Modal visible animationType="slide" onRequestClose={onClose}>
    <SafeAreaView style={styles.screen}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <Text accessibilityRole="header" style={styles.title}>Tahmin hesabı ve paketler</Text>
          <Button title="Kapat" onPress={onClose} />
        </View>
        <Text style={styles.body}>Her takvim ayında 5 ücretsiz fiyat tahmini. Aynı cihaz, fiyat ve kondisyonla önceki tahmini yeniden açmak hak harcamaz.</Text>
        {account.loading ? <ActivityIndicator /> : account.session ? <>
          {account.quota && <Text style={styles.body}>
            {account.quota.pro ? 'Pro · Sınırsız tahmin' : 'Bu ay kalan ücretsiz hak: ' + account.quota.freeLeft + '/5'}
            {'\n'}Tek tahmin bakiyesi: {account.quota.paidLeft}
            {'\n'}Ücretsiz haklar {new Date(account.quota.resetsAt).toLocaleDateString('tr-TR', { timeZone: 'Europe/Istanbul' })} tarihinde yenilenir.
          </Text>}
          <EstimateStoreProducts account={account} report={setMessage} />
          <Button title="Oturumu kapat" disabled={busy} onPress={() => {
            void run(async () => { await account.signOut(); setCodeSent(false); setCode(''); });
          }} />
          <Button title="Hesabı sil" disabled={busy} onPress={confirmDelete} />
        </> : <>
          <Text style={styles.body}>Haklarınızı saklamak için e-postanıza gelen kodla giriş yapın.</Text>
          <TextInput
            style={styles.input}
            accessibilityLabel="E-posta adresi"
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            editable={!codeSent && !busy}
            value={email}
            onChangeText={setEmail}
          />
          {codeSent && <TextInput
            style={styles.input}
            accessibilityLabel="E-posta giriş kodu"
            keyboardType="number-pad"
            autoComplete="one-time-code"
            editable={!busy}
            value={code}
            maxLength={8}
            onChangeText={setCode}
          />}
          <Button title={codeSent ? 'Giriş yap' : 'Giriş kodu gönder'} disabled={busy || !email.trim() || (codeSent && code.length < 6)} onPress={() => {
            void run(async () => {
              if (codeSent) {
                await account.signIn(email, code);
                setCode('');
              } else {
                await account.sendCode(email);
                setCodeSent(true);
                setMessage('Giriş kodu e-postanıza gönderildi.');
              }
            });
          }} />
          {codeSent && <Button title="E-postayı değiştir veya yeni kod iste" disabled={busy} onPress={() => {
            setCodeSent(false); setCode(''); setMessage('');
          }} />}
        </>}
        {busy && <ActivityIndicator />}
        {!!message && <Text accessibilityLiveRegion="polite" style={styles.body}>{message}</Text>}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

const createStyles = (colors: ThemeColors) => StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, gap: 14, maxWidth: 560, width: '100%', alignSelf: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, color: colors.text, fontSize: 20, fontWeight: '800' },
  body: { color: colors.text, lineHeight: 21 },
  input: { color: colors.text, backgroundColor: colors.cardBg, borderColor: colors.cardBorder, borderWidth: 1,
    borderRadius: 12, minHeight: 48, paddingHorizontal: 12, fontSize: 16 },
});
