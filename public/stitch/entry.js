'use strict';

const el = (selector) => document.querySelector(selector);
const all = (selector) => [...document.querySelectorAll(selector)];
const reveal = (element, visible) => element?.classList.toggle('hidden', !visible);
const post = (path, body) => api(path, { method: 'POST', body });
const value = (selector) => el(selector).value.trim();
const otpKey = 'pm_stitch_otp';
let currentLang = localStorage.getItem('pm_lang') || 'en';

function setEntryLanguage(lang) {
  currentLang = I18N[lang] ? lang : 'en';
  localStorage.setItem('pm_lang', currentLang);
  document.documentElement.lang = currentLang;
  all('[data-entry-label]').forEach((item) => { item.textContent = t(item.dataset.entryLabel); });
  all('.lang-opt').forEach((button) => {
    const active = button.dataset.lang === currentLang;
    button.setAttribute('aria-pressed', String(active));
    button.classList.toggle('bg-primary-container', active);
    button.classList.toggle('text-on-primary', active);
    button.classList.toggle('text-on-surface-variant', !active);
  });
}

const errorBox = document.createElement('p');
errorBox.className = 'hidden p-3 my-2 rounded-lg bg-error-container text-on-error-container';
errorBox.setAttribute('role', 'alert');
(el('form') || el('#otp-container') || el('#step-pane-1')).before(errorBox);
function showEntryError(error) {
  errorBox.textContent = error?.message || '';
  reveal(errorBox, Boolean(error));
}

function normalizePhoneInput(raw) {
  const cleaned = String(raw || '').trim().replace(/[\s-]+/g, '');
  let local = cleaned;
  if (cleaned.startsWith('+91')) local = cleaned.slice(3);
  else if (cleaned.length === 12 && cleaned.startsWith('91')) local = cleaned.slice(2);
  else if (cleaned.length === 11 && cleaned.startsWith('0')) local = cleaned.slice(1);
  if (!/^[6-9]\d{9}$/.test(local)) {
    throw new Error('Enter a valid 10-digit Indian mobile number (starting with 6–9).');
  }
  return local;
}

function run(button, action) {
  return async (event) => {
    event.preventDefault();
    if (button.dataset.busy) return;
    button.dataset.busy = 'true';
    button.classList.add('opacity-70');
    showEntryError(null);
    try { await action(); } catch (error) { showEntryError(error); }
    finally {
      delete button.dataset.busy;
      button.classList.remove('opacity-70');
    }
  };
}

function login(data) {
  Auth.token = data.token;
  Auth.user = data.user;
  go(data.user.role === 'vet' ? 23 : 5);
}

function showAuthenticator(container) {
  let input = el('#entry-totp');
  if (!input) {
    const label = document.createElement('label');
    label.textContent = 'Authenticator code ';
    input = document.createElement('input');
    input.id = 'entry-totp';
    input.inputMode = 'numeric';
    input.autocomplete = 'one-time-code';
    input.maxLength = 6;
    input.className = 'w-full p-2 rounded bg-surface-container';
    label.append(input);
    container.before(label);
  }
  input.focus();
}

function setupDigits(cells, onEnter) {
  cells.forEach((input, index) => {
    input.setAttribute('aria-label', 'Code digit ' + (index + 1));
    input.addEventListener('input', () => {
      input.value = input.value.replace(/\D/g, '').slice(0, 1);
      if (input.value) cells[index + 1]?.focus();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Backspace' && !input.value) cells[index - 1]?.focus();
      if (event.key === 'Enter') onEnter.click();
    });
    input.addEventListener('paste', (event) => {
      const digits = event.clipboardData.getData('text').replace(/\D/g, '').slice(0, cells.length);
      if (!digits) return;
      event.preventDefault();
      cells.forEach((cell, cursor) => { cell.value = digits[cursor] || ''; });
      cells[Math.min(digits.length, cells.length - 1)].focus();
    });
  });
  return () => cells.map((cell) => cell.value).join('');
}

if (stitchScreen === 1) {
  const form = el('#signin-form');
  const submit = form.querySelector('[type=submit]');
  const mobile = el('#mobile-number');
  mobile.removeAttribute('pattern');
  mobile.maxLength = 16;
  const otp = el('[href="#screen-03-sms-otp"]');
  const admin = document.createElement('a');
  admin.href = stitchURL(4);
  admin.className = 'block text-center underline mt-3';
  admin.textContent = 'Administrator sign in';
  admin.dataset.entryLabel = 'adminSignIn';
  el('main').append(admin);
  for (const [selector,key] of [
    ['label[for="mobile-number"]','mobileNumber'], ['label[for="password"]','password'],
    ['#signin-form [type=submit] span','signIn'], ['[href="#screen-03-sms-otp"] span:last-child','signInSms'],
    ['[href="#screen-02-create-account"] span:first-child','createAccount'],
  ]) el(selector).dataset.entryLabel = key;
  all('.lang-opt').forEach((option) => { option.onclick = () => setEntryLanguage(option.dataset.lang); });
  setEntryLanguage(currentLang);
  reveal(el('#auth-error-banner'), false);
  el('[href="#screen-02-create-account"]').href = stitchURL(2);
  el('[href="#forgot-credentials"]')?.remove();
  el('#toggle-pwd-btn').onclick = () => togglePassword(el('#password'), el('#toggle-pwd-btn'));
  form.onsubmit = run(submit, async () => {
    const phone = normalizePhoneInput(mobile.value);
    try {
      login(await post('/auth/login', { phone, password: el('#password').value, totpCode: el('#entry-totp')?.value }));
    } catch (error) {
      if (error.details?.mfaRequired) showAuthenticator(submit);
      throw error;
    }
  });
  if (Auth.token && !new URLSearchParams(location.search).has('switch')) api('/me').then(({ user }) => go(user.role === 'vet' ? 23 : 5)).catch(() => {});
  const emailOtpBtn = document.createElement('button');
  emailOtpBtn.type = 'button';
  emailOtpBtn.className = 'w-full mt-2 py-2.5 px-4 rounded-xl border border-outline-variant text-primary font-semibold text-sm hidden';
  emailOtpBtn.textContent = 'Sign in with Email OTP';
  const emailOtpInput = document.createElement('input');
  emailOtpInput.type = 'email';
  emailOtpInput.id = 'entry-email-otp';
  emailOtpInput.placeholder = 'Email address for OTP';
  emailOtpInput.className = 'w-full mt-2 px-3 py-2 rounded-lg bg-surface-container-low text-on-surface text-sm hidden';
  otp.parentElement?.append(emailOtpInput, emailOtpBtn);
  api('/health').then((health) => {
    if (!health.demoOtpAvailable && !health.smsConfigured) reveal(otp, false);
    if (health.demoOtpAvailable || health.emailOtpConfigured) {
      emailOtpBtn.classList.remove('hidden');
      emailOtpInput.classList.remove('hidden');
    }
  }).catch(() => {});
  otp.onclick = run(otp, async () => {
    const phone = normalizePhoneInput(mobile.value);
    const data = await post('/auth/request-otp', { phone, intent: 'sign_in' });
    sessionStorage.setItem(otpKey, JSON.stringify({ phone, code: data.demoOtp, sentAt: Date.now() }));
    go(3);
  });
  emailOtpBtn.onclick = run(emailOtpBtn, async () => {
    const phone = normalizePhoneInput(mobile.value);
    const email = emailOtpInput.value.trim();
    if (!email) throw new Error('Enter your email address for Email OTP.');
    const data = await post('/auth/request-otp', { phone, email, channel: 'email', intent: 'sign_in' });
    sessionStorage.setItem(otpKey, JSON.stringify({ phone, code: data.demoOtp, sentAt: Date.now() }));
    go(3);
  });
}

function togglePassword(input, button) {
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  button.setAttribute('aria-pressed', String(show));
  button.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  const icon = button.querySelector('.material-symbols-outlined');
  if (icon) icon.textContent = show ? 'visibility_off' : 'visibility';
}

if (stitchScreen === 2) {
  const form = el('#create-account-form');
  const regMobile = el('#mobile');
  if (regMobile) { regMobile.removeAttribute('pattern'); regMobile.maxLength = 16; }
  for (const [selector,key] of [
    ['main h1','createAccount'], ['label[for=fullname]','fullName'], ['label[for=mobile]','mobileNumber'],
    ['label[for=password]','password'], ['#btn-text','createAccount'],
  ]) el(selector).dataset.entryLabel = key;
  const language = el('header select');
  language.value = [...language.options].some(option => option.value === currentLang) ? currentLang : 'en';
  language.onchange = () => setEntryLanguage(language.value);
  setEntryLanguage(language.value);
  let role = 'farmer';
  function selectRole(next) {
    role = next;
    for (const option of ['farmer', 'vet']) {
      const button = el('#role-' + option + '-btn');
      const active = option === role;
      button.setAttribute('aria-pressed', String(active));
      button.classList.toggle('bg-primary-container', active);
      button.classList.toggle('text-on-primary', active);
      button.classList.toggle('bg-transparent', !active);
      button.classList.toggle('text-on-surface', !active);
      reveal(el('#' + option + '-guidance'), option === role);
    }
    reveal(el('#vet-id-group'), role === 'vet');
    el('#vet-reg-no').required = role === 'vet';
  }
  selectRole(role);
  el('#confirm-password').addEventListener('input', () => {
    reveal(el('#match-feedback'), el('#confirm-password').value !== el('#password').value);
  });
  el('#role-farmer-btn').onclick = () => selectRole('farmer');
  el('#role-vet-btn').onclick = () => selectRole('vet');
  all('[data-action*="Navigate"]').forEach((button) => { button.onclick = () => go(1); });
  all('[data-action*="togglePassword"]').forEach((button) => {
    button.onclick = () => togglePassword(button.previousElementSibling, button);
  });
  form.onsubmit = run(el('#submit-btn'), async () => {
    const phone = normalizePhoneInput(value('#mobile'));
    if (el('#password').value.length < 8) throw new Error('Password must be at least 8 characters.');
    if (el('#password').value !== el('#confirm-password').value) throw new Error('Passwords must match.');
    login(await post('/auth/register', {
      name: value('#fullname'), phone, password: el('#password').value, role,
      ...(role === 'vet' ? { licenseNumber: value('#vet-reg-no') } : {}),
      ...(typeof registrationCoordinates === 'function' ? registrationCoordinates(form) : {}),
    }));
  });
}

if (stitchScreen === 3) {
  const state = JSON.parse(sessionStorage.getItem(otpKey) || 'null');
  el('#btn-mock-invalid')?.parentElement.parentElement.remove();
  const submit = el('#verify-button');
  const resend = el('#resend-sms-btn');
  const cells = all('.otp-cell');
  const digits = setupDigits(cells, submit);
  const phoneLabel = el('button.font-label-action')?.previousElementSibling;
  const status = document.createElement('p');
  status.className = 'p-2 font-label-action';
  status.setAttribute('role', 'status');
  phoneLabel?.parentElement.after(status);
  if (!state) {
    go(1);
  } else {
    if (phoneLabel) phoneLabel.textContent = '+91 ••••••' + state.phone.replace(/\D/g, '').slice(-4);
    all('button').filter((button) => /^(arrow_back|Change number)$/.test(button.textContent.trim())).forEach((button) => {
      button.onclick = () => { sessionStorage.removeItem(otpKey); go(1); };
    });
    const tick = () => {
      const left = Math.max(0, 30 - Math.floor((Date.now() - state.sentAt) / 1000));
      el('#countdown-timer').textContent = '0:' + String(left).padStart(2, '0');
      resend.disabled = left > 0;
      resend.classList.toggle('cursor-not-allowed', left > 0);
    };
    const showCode = () => {
      status.textContent = state.code ? 'Verification code: ' + state.code : '';
      if (state.code) {
        const caption = phoneLabel?.parentElement.previousElementSibling;
        if (caption) caption.textContent = 'Enter the 6-digit verification code for:';
      }
    };
    showCode();
    tick();
    setInterval(tick, 1000);
    resend.onclick = run(resend, async () => {
      const data = await post('/auth/request-otp', { phone: state.phone, intent: 'sign_in' });
      Object.assign(state, { code: data.demoOtp, sentAt: Date.now() });
      sessionStorage.setItem(otpKey, JSON.stringify(state));
      cells.forEach((input) => { input.value = ''; });
      cells[0].focus();
      showCode();
      tick();
    });
    submit.onclick = run(submit, async () => {
      const otp = digits();
      if (otp.length !== 6) throw new Error('Enter the 6-digit code.');
      try {
        const data = await post('/auth/verify-otp', { phone: state.phone, otp, totpCode: el('#entry-totp')?.value });
        sessionStorage.removeItem(otpKey);
        login(data);
      } catch (error) {
        if (error.details?.mfaRequired) showAuthenticator(submit);
        throw error;
      }
    });
  }
}

if (stitchScreen === 4) {
  const firstPane = el('#step-pane-1');
  const secondPane = el('#step-pane-2');
  const submit = firstPane.querySelector('button[data-action="setAuthStep(2)"]');
  const verify = el('#submit-auth-btn');
  const cells = all('.totp-box');
  const digits = setupDigits(cells, verify);
  el('#step-tab-2').disabled = true;
  all('[data-action="setAuthStep(1)"]').forEach((button) => { button.onclick = () => {
    changeStep(false);
    showEntryError(null);
  }; });
  el('#toggle-pwd-btn').onclick = () => togglePassword(el('#admin-password'), el('#toggle-pwd-btn'));
  firstPane.querySelector('a[href="#"]')?.remove();
  el('#step-tab-1').setAttribute('aria-current', 'step');
  const changeStep = (two) => {
    reveal(firstPane, !two);
    reveal(secondPane, two);
    el('#step-tab-' + (two ? '1' : '2')).removeAttribute('aria-current');
    el('#step-tab-' + (two ? '2' : '1')).setAttribute('aria-current', 'step');
  };
  secondPane.querySelector('.text-center button')?.parentElement.remove();
  async function authenticate(mfaCode) {
    const emailInput = el('#admin-email');
    if (!emailInput.value || !el('#admin-password').value || !emailInput.reportValidity()) throw new Error('Enter your email and password.');
    const email = emailInput.value.trim();
    try {
      const data = await stitchAdminApi('/admin/login', { method: 'POST', body: { email, password: el('#admin-password').value, mfaCode } });
      StitchAdmin.token = data.token;
      StitchAdmin.user = data.user;
      go(29);
    } catch (error) {
      if (error.details?.mfaRequired) {
        secondPane.querySelector('p.truncate').textContent = email;
        changeStep(true);
        cells[0].focus();
      }
      throw error;
    }
  }
  submit.onclick = run(submit, () => authenticate());
  verify.onclick = run(verify, () => authenticate(digits()));
  firstPane.addEventListener('keydown', (event) => { if (event.key === 'Enter') submit.click(); });
  const backToApp = document.createElement('a');
  backToApp.href = stitchURL(1);
  backToApp.className = 'block text-center underline mt-4 text-sm text-on-surface-variant';
  backToApp.textContent = '← Farmer / Veterinarian sign in';
  el('main').append(backToApp);
  if (StitchAdmin.token) stitchAdminApi('/me').then(({ user }) => { if (user.role === 'admin') go(29); }).catch(() => {});
  stitchAdminApi('/admin/bootstrap/status').then(({ needsSetup, requiresSetupKey }) => {
    if (!needsSetup) return;
    const box = document.createElement('section');
    box.id = 'admin-bootstrap-box';
    box.className = 'mb-6 p-5 rounded-2xl bg-surface-container-low border border-outline-variant/30 space-y-3';
    box.innerHTML =
      '<div class="text-xs font-semibold uppercase tracking-wider text-primary">First-Time Setup</div>' +
      '<h2 class="text-lg font-bold text-on-surface">Create First Admin Account</h2>' +
      '<p class="text-xs text-on-surface-variant">No admin exists yet. Once created, this setup form permanently locks.</p>' +
      '<input id="boot-name" type="text" placeholder="Full Name" class="w-full p-3 rounded-xl bg-surface text-sm border border-outline-variant/20"/>' +
      '<input id="boot-email" type="email" placeholder="Admin Email" class="w-full p-3 rounded-xl bg-surface text-sm border border-outline-variant/20"/>' +
      '<input id="boot-pass" type="password" placeholder="Password (min 8 chars)" class="w-full p-3 rounded-xl bg-surface text-sm border border-outline-variant/20"/>' +
      (requiresSetupKey ? '<input id="boot-key" type="password" placeholder="Admin Setup Key" class="w-full p-3 rounded-xl bg-surface text-sm border border-outline-variant/20"/>' : '') +
      '<label class="flex items-center gap-2 text-xs text-on-surface"><input id="boot-mfa" type="checkbox" checked/> Enable 30s Authenticator MFA (Recommended)</label>' +
      '<button id="boot-submit" type="button" class="w-full py-3 rounded-xl bg-primary text-on-primary font-semibold text-sm">Create Admin Account</button>' +
      '<div id="boot-result" class="hidden p-3 rounded-xl bg-surface text-xs space-y-2"></div>';
    el('main').prepend(box);
    const btn = el('#boot-submit');
    btn.onclick = run(btn, async () => {
      const email = el('#boot-email').value.trim();
      const data = await stitchAdminApi('/admin/bootstrap', {
        method: 'POST',
        body: {
          name: el('#boot-name').value.trim(),
          email,
          password: el('#boot-pass').value,
          setupKey: el('#boot-key')?.value,
          enableMfa: el('#boot-mfa').checked,
        },
      });
      el('#admin-email').value = email;
      const resBox = el('#boot-result');
      resBox.classList.remove('hidden');
      resBox.innerHTML = data.mfaSecret
        ? `<p class="font-semibold text-primary">Admin created! Add this secret to Google Authenticator / Authy before signing in:</p><code class="block p-2 rounded bg-surface-container-high break-all select-all">${data.mfaSecret}</code><p class="text-on-surface-variant break-all">${data.otpauthUri}</p><button id="boot-done" type="button" class="px-3 py-1.5 rounded-lg bg-primary text-on-primary font-semibold">Continue to Sign In</button>`
        : '<p class="font-semibold text-primary">Admin created! You can sign in below now.</p>';
      el('#boot-done')?.addEventListener('click', () => box.remove());
    });
  }).catch(() => {});
}
