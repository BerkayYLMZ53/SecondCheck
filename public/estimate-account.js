const start = document.querySelector('#start');
const confirmForm = document.querySelector('#confirm');
const email = document.querySelector('#email');
const code = document.querySelector('#code');
const status = document.querySelector('#status');

async function submit(body, accessToken) {
  const response = await fetch('/api/estimates', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(accessToken ? { Authorization: 'Bearer ' + accessToken } : {}),
    },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function handler(form, action) {
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('button');
    if (button.disabled) return;
    button.disabled = true;
    status.textContent = '';
    try {
      await action();
    } catch (error) {
      status.textContent = error.message || 'İşlem tamamlanamadı.';
    } finally {
      button.disabled = false;
    }
  });
}

handler(start, async () => {
  await submit({ action: 'otp', purpose: 'delete', email: email.value });
  confirmForm.hidden = false;
  status.textContent = 'Adresiniz kayıtlıysa doğrulama kodu gönderildi.';
  code.focus();
});

handler(confirmForm, async () => {
  const { session } = await submit({ action: 'verify', email: email.value, token: code.value });
  await submit({ action: 'delete' }, session.accessToken);
  confirmForm.reset();
  confirmForm.hidden = true;
  start.reset();
  start.hidden = true;
  status.textContent = 'SecondCheck hesabınız silindi.';
});
