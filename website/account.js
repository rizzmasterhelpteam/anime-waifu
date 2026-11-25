const form = document.querySelector('form');
const status = document.querySelector('#account-status');
const signOut = document.querySelector('#sign-out');
const { url, publishableKey } = globalThis.WAIFU_CLOUD_CONFIG;
const storageKey = 'anime-waifu-website-session';
async function auth(path, body, token) {
  return fetch(url + '/auth/v1/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      apikey: publishableKey,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10000),
  });
}

function showAccount(session) {
  form.hidden = Boolean(session);
  signOut.hidden = !session;
  status.textContent = session ? 'Signed in as ' + session.user.email : 'Use the same account as your extension.';
}

async function restoreAccount() {
  const token = sessionStorage.getItem(storageKey);
  if (token) {
    try {
      const response = await auth('user', undefined, token);
      if (response.ok) return showAccount({ user: await response.json() });
      if (response.status === 401 || response.status === 403) sessionStorage.removeItem(storageKey);
    } catch {
      showAccount(null);
      status.textContent = 'Account service unavailable. Reload to try again.';
      return;
    }
  }
  showAccount(null);
}
void restoreAccount();
form.addEventListener('submit', async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const response = await auth('token?grant_type=password', {
      email: form.elements.email.value.trim(),
      password: form.elements.password.value,
    });
    if (!response.ok) {
      status.textContent = 'Sign-in failed. Check your email and password.';
      return;
    }
    const session = await response.json();
    sessionStorage.setItem(storageKey, session.access_token);
    showAccount(session);
    form.reset();
  } catch {
    status.textContent = 'Sign-in is temporarily unavailable.';
  } finally {
    button.disabled = false;
  }
});
signOut.addEventListener('click', () => {
  sessionStorage.removeItem(storageKey);
  showAccount(null);
});
