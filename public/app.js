const $ = (id) => document.getElementById(id);

const STAGES = ['Interested', 'Applied', 'Under Review', 'Accepted', 'Rejected'];
const STAGE_COLORS = {
  Interested: '#fdba74',
  Applied: '#f97316',
  'Under Review': '#fbbf24',
  Accepted: '#34d399',
  Rejected: '#f87171'
};

let state = {
  config: {
    googleEnabled: false,
    emailEnabled: false,
    geminiEnabled: false
  },
  user: null,
  regToken: '',
  regEmail: '',
  regRole: 'student',
  forgotEmail: '',
  apps: [],
  favourites: [],
  universities: [],
  documents: [],
  docMaxMb: 5,
  staffDocs: [],
  scholarships: [],
  schCategory: 'all',
  adminScholarships: [],
  notifications: [],
  notifUnread: 0,
  notifFilter: 'all',
  notifPrefs: { inApp: true, emailAppUpdates: true, emailDeadlines: true, emailAnnouncements: true },
  communityPosts: [],
  commTopic: 'all',
  facultyInsights: null,
  compareList: (() => {
    try {
      const saved = JSON.parse(localStorage.getItem('edutrack_compare') || '[]');
      return Array.isArray(saved) ? saved.slice(0, 4) : [];
    } catch {
      return [];
    }
  })(),
  adminInstitutions: [],
  countriesLoaded: false,
  chatHistory: [],
  staffStudents: [],
  staffApps: [],
  adminUsers: [],
  adminStats: null,
  emailCooldown: 0,
  emailTimer: null,
  uniLookupTimer: null,
  muted: localStorage.getItem('edutrack_muted') === '1'
};

// Lightweight Web Audio UI sound synthesizer (no external assets required)
let audioCtx = null;
function playUiSound(type = 'click') {
  if (state.muted) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();

    const trigger = () => {
      const now = audioCtx.currentTime;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);

      if (type === 'success') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(587, now);
        osc.frequency.setValueAtTime(880, now + 0.09);
        gain.gain.setValueAtTime(0.24, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.start(now);
        osc.stop(now + 0.29);
      } else if (type === 'error') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(340, now);
        osc.frequency.exponentialRampToValueAtTime(210, now + 0.22);
        gain.gain.setValueAtTime(0.24, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
        osc.start(now);
        osc.stop(now + 0.27);
      } else {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(820, now);
        osc.frequency.exponentialRampToValueAtTime(540, now + 0.07);
        gain.gain.setValueAtTime(0.16, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
        osc.start(now);
        osc.stop(now + 0.09);
      }
    };

    if (audioCtx.state === 'suspended') {
      audioCtx.resume().then(trigger).catch(() => {});
    } else {
      trigger();
    }
  } catch {
    // Ignore audio context restrictions
  }
}

function syncSoundButtons() {
  document.querySelectorAll('[data-sound-toggle]').forEach((btn) => {
    btn.textContent = state.muted ? '🔇 Muted' : '🔊 Sound On';
  });
}
syncSoundButtons();

document.querySelectorAll('[data-sound-toggle]').forEach((btn) => {
  btn.onclick = () => {
    state.muted = !state.muted;
    localStorage.setItem('edutrack_muted', state.muted ? '1' : '0');
    syncSoundButtons();
    if (!state.muted) playUiSound('click');
  };
});

document.addEventListener('click', (e) => {
  const btn = e.target.closest('button');
  if (btn && !btn.hasAttribute('data-sound-toggle')) playUiSound('click');
});

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const isValidEmail = (email) => {
  const e = String(email || '').trim().toLowerCase();
  return e.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e);
};

const formatInstLocation = (inst) => {
  if (!inst) return '';
  return [inst.city, inst.state, inst.country].filter(Boolean).join(', ');
};

function setupInstitutionAutocomplete({ inputId, dropdownId, selectedId, onChange }) {
  const input = $(inputId);
  const dropdown = $(dropdownId);
  const selectedBox = $(selectedId);
  if (!input || !dropdown) return { getSelected: () => null, setSelected: () => {}, setDisabled: () => {} };

  let timer = null;
  let page = 1;
  let currentQuery = '';
  let items = [];
  let selected = null;
  let disabled = false;

  const renderSelected = () => {
    if (!selectedBox) return;
    if (!selected) {
      selectedBox.classList.add('hide');
      selectedBox.innerHTML = '';
      return;
    }
    const loc = formatInstLocation(selected);
    selectedBox.classList.remove('hide');
    selectedBox.innerHTML = `
      <div>
        <b>✓ ${esc(selected.name)}</b>
        <small>${esc([selected.type, loc].filter(Boolean).join(' · ') || 'Verified institution')}</small>
      </div>
      ${disabled ? '' : '<button type="button" class="ghost-btn small inst-clear-btn">Change</button>'}`;
    const clearBtn = selectedBox.querySelector('.inst-clear-btn');
    if (clearBtn) {
      clearBtn.onclick = () => {
        selected = null;
        input.value = '';
        renderSelected();
        if (onChange) onChange(null);
        input.focus();
      };
    }
  };

  const renderDropdown = (loading = false, hasMore = false, errMsg = '') => {
    dropdown.classList.remove('hide');
    if (loading && page === 1) {
      dropdown.innerHTML = '<div class="inst-loading"><span class="spinner"></span> Searching global universities, degree colleges, polytechnics &amp; institutes…</div>';
      return;
    }
    if (errMsg) {
      dropdown.innerHTML = `
        <div class="inst-loading">${esc(errMsg)}</div>
        <div class="inst-foot">
          <button type="button" class="link-btn inst-req-btn">Institution not found? Request to add it →</button>
        </div>`;
      const reqBtn = dropdown.querySelector('.inst-req-btn');
      if (reqBtn) reqBtn.onclick = () => { dropdown.classList.add('hide'); openRequestInstitutionModal(currentQuery); };
      return;
    }
    if (!items.length) {
      dropdown.innerHTML = `
        <div class="inst-loading">No matching institutions found for "${esc(currentQuery)}".</div>
        <div class="inst-foot">
          <button type="button" class="link-btn inst-req-btn">Institution not found? Request to add it →</button>
        </div>`;
      const reqBtn = dropdown.querySelector('.inst-req-btn');
      if (reqBtn) reqBtn.onclick = () => { dropdown.classList.add('hide'); openRequestInstitutionModal(currentQuery); };
      return;
    }

    dropdown.innerHTML =
      items
        .map((it, idx) => {
          const loc = formatInstLocation(it) || 'Location not specified';
          return `
          <button type="button" class="inst-item" data-idx="${idx}">
            <b>${esc(it.name)}</b>
            <small>${esc(loc)}</small>
            <div class="inst-item-meta">
              <span class="inst-badge">${esc(it.type || 'Institution')}</span>
              <span class="inst-source">${esc(it.source || 'Directory')}</span>
            </div>
          </button>`;
        })
        .join('') +
      `<div class="inst-foot">
        ${hasMore ? '<button type="button" class="ghost-btn small inst-more-btn">Load more results</button>' : '<span class="inst-source">Select an institution from the list</span>'}
        <button type="button" class="link-btn inst-req-btn">Institution not found? Request to add it</button>
      </div>`;

    dropdown.querySelectorAll('.inst-item').forEach((btn) => {
      btn.onclick = () => {
        selected = items[Number(btn.dataset.idx)];
        input.value = selected.name;
        dropdown.classList.add('hide');
        renderSelected();
        if (onChange) onChange(selected);
      };
    });

    const moreBtn = dropdown.querySelector('.inst-more-btn');
    if (moreBtn) {
      moreBtn.onclick = async () => {
        moreBtn.disabled = true;
        moreBtn.textContent = 'Loading…';
        page += 1;
        await runSearch(true);
      };
    }
    const reqBtn = dropdown.querySelector('.inst-req-btn');
    if (reqBtn) reqBtn.onclick = () => { dropdown.classList.add('hide'); openRequestInstitutionModal(currentQuery); };
  };

  const runSearch = async (append = false) => {
    try {
      const data = await api(`/api/institutions/search?q=${encodeURIComponent(currentQuery)}&page=${page}&limit=12`);
      const next = data.items || [];
      items = append ? [...items, ...next] : next;
      renderDropdown(false, !!data.hasMore);
    } catch (err) {
      renderDropdown(false, false, err.message || 'Search unavailable.');
    }
  };

  input.oninput = () => {
    if (disabled) return;
    if (selected && input.value.trim() !== selected.name) {
      selected = null;
      renderSelected();
      if (onChange) onChange(null);
    }
    clearTimeout(timer);
    const q = input.value.trim();
    if (q.length < 3) {
      dropdown.classList.add('hide');
      return;
    }
    currentQuery = q;
    page = 1;
    items = [];
    renderDropdown(true);
    timer = setTimeout(() => runSearch(false), 300);
  };

  document.addEventListener('click', (e) => {
    if (!input.contains(e.target) && !dropdown.contains(e.target)) {
      dropdown.classList.add('hide');
    }
  });

  return {
    getSelected: () => selected,
    setSelected: (inst) => {
      selected = inst && inst.name ? inst : null;
      input.value = selected ? selected.name : '';
      renderSelected();
    },
    setDisabled: (val) => {
      disabled = !!val;
      input.disabled = disabled;
      renderSelected();
    }
  };
}

function openRequestInstitutionModal(prefillName = '') {
  openModal({
    eyebrow: 'INSTITUTION DIRECTORY',
    title: 'Request to Add Institution',
    bodyHtml: `
      <p style="color:var(--muted);font-size:13px;margin-top:0">If your college, polytechnic, or university is missing from global search results, submit it for verification.</p>
      <form id="reqInstForm" class="form-grid">
        <div class="field full">
          <label>Official Institution Name *</label>
          <input id="reqInstName" value="${esc(prefillName)}" required minlength="3" placeholder="e.g., Government Polytechnic Bengaluru">
        </div>
        <div class="field">
          <label>Institution Type *</label>
          <select id="reqInstType">
            <option value="Engineering College">Engineering College</option>
            <option value="Degree College">Degree College</option>
            <option value="Polytechnic College">Polytechnic College</option>
            <option value="University">University</option>
            <option value="Institute of Technology">Institute of Technology</option>
            <option value="Arts and Science College">Arts and Science College</option>
            <option value="Medical College">Medical College</option>
            <option value="Management College">Management College</option>
            <option value="Research Institution">Research Institution</option>
          </select>
        </div>
        <div class="field">
          <label>City / District *</label>
          <input id="reqInstCity" required placeholder="Bengaluru">
        </div>
        <div class="field">
          <label>State / Region</label>
          <input id="reqInstState" placeholder="Karnataka">
        </div>
        <div class="field">
          <label>Country *</label>
          <input id="reqInstCountry" required placeholder="India">
        </div>
        <div class="field full">
          <label>Official Website (optional)</label>
          <input id="reqInstWebsite" type="url" placeholder="https://example.edu.in">
        </div>
        <div class="field full form-actions">
          <button type="submit" class="primary">Submit for verification</button>
          <button type="button" id="cancelReqInst" class="ghost-btn">Cancel</button>
          <span id="reqInstMsg" class="msg inline-msg"></span>
        </div>
      </form>`
  });
  $('cancelReqInst').onclick = closeModal;
  $('reqInstForm').onsubmit = async (e) => {
    e.preventDefault();
    setMsg('reqInstMsg', 'Submitting…');
    try {
      const res = await api('/api/institutions/request', {
        method: 'POST',
        body: JSON.stringify({
          name: $('reqInstName').value.trim(),
          type: $('reqInstType').value,
          city: $('reqInstCity').value.trim(),
          state: $('reqInstState').value.trim(),
          country: $('reqInstCountry').value.trim(),
          website: $('reqInstWebsite').value.trim()
        })
      });
      closeModal();
      toast(res.message || 'Suggestion submitted for Admin review.');
      playUiSound('success');
    } catch (err) {
      setMsg('reqInstMsg', err.message);
    }
  };
}

const safeUrl = (raw) => {
  try {
    const u = new URL(String(raw || '').trim());
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
};

const stageClass = (s) => String(s || 'interested').toLowerCase().replace(/\s+/g, '-');

const roleLabel = (r) => {
  if (r === 'superadmin') return 'Super Admin';
  if (r === 'admin') return 'College Admin';
  if (r === 'teacher') return 'Teacher';
  return 'Student';
};

async function api(url, opts = {}) {
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) }
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    // Non-JSON response fallback
  }
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

let toastTimer;
function toast(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3200);
}

function setMsg(id, text, ok = false) {
  const el = $(id);
  if (!el) return;
  el.textContent = text || '';
  el.classList.toggle('ok', !!ok);
}

// Modal helpers
function openModal({ eyebrow = 'DETAILS', title = '', bodyHtml = '' }) {
  $('modalEyebrow').textContent = eyebrow;
  $('modalTitle').textContent = title;
  $('modalBody').innerHTML = bodyHtml;
  $('modalOverlay').classList.remove('hide');
}

function closeModal() {
  $('modalOverlay').classList.add('hide');
  $('modalBody').innerHTML = '';
}

$('modalClose').onclick = closeModal;
$('modalOverlay').onclick = (e) => {
  if (e.target === $('modalOverlay')) closeModal();
};
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('modalOverlay').classList.contains('hide')) closeModal();
});

// Mobile sidebar drawer
function toggleSidebar(open) {
  $('sidebar').classList.toggle('open', open);
  $('sidebarBackdrop').classList.toggle('hide', !open);
}
$('menuToggle').onclick = () => toggleSidebar(true);
$('closeSidebar').onclick = () => toggleSidebar(false);
$('sidebarBackdrop').onclick = () => toggleSidebar(false);

// Password visibility toggles
document.querySelectorAll('.pw-toggle').forEach((btn) => {
  btn.onclick = () => {
    const target = $(btn.dataset.target);
    if (!target) return;
    const isPw = target.type === 'password';
    target.type = isPw ? 'text' : 'password';
    btn.textContent = isPw ? 'Hide' : 'Show';
  };
});

// Live password checklist
function checkPasswordStrength(pw) {
  const rules = {
    len: pw.length >= 8,
    upper: /[A-Z]/.test(pw),
    lower: /[a-z]/.test(pw),
    num: /[0-9]/.test(pw)
  };
  document.querySelectorAll('#pwChecklist [data-rule]').forEach((el) => {
    el.classList.toggle('ok', !!rules[el.dataset.rule]);
  });
  return Object.values(rules).every(Boolean);
}
$('signupPassword').oninput = () => checkPasswordStrength($('signupPassword').value);

// Enrollment Role Toggle (Student or Teacher ONLY)
document.querySelectorAll('[data-enroll-role]').forEach((btn) => {
  btn.onclick = () => {
    const role = btn.dataset.enrollRole === 'teacher' ? 'teacher' : 'student';
    $('enrollRoleInput').value = role;
    document.querySelectorAll('[data-enroll-role]').forEach((b) => b.classList.toggle('active', b === btn));
    $('teacherNotice').classList.toggle('hide', role !== 'teacher');
    $('signupInstLabel').textContent =
      role === 'teacher'
        ? 'Which college or institution are you associated with? *'
        : 'Which college or institution have you studied at? *';
  };
});

const signupInstAC = setupInstitutionAutocomplete({
  inputId: 'signupInstitution',
  dropdownId: 'signupInstDropdown',
  selectedId: 'signupInstSelected'
});

const profileInstAC = setupInstitutionAutocomplete({
  inputId: 'profInstitution',
  dropdownId: 'profInstDropdown',
  selectedId: 'profInstSelected'
});

// Google reCAPTCHA v2 Checkbox Controller
const recaptchaState = {
  widgets: { login: null, register: null },
  renderedTheme: null,
  scriptPromise: null
};

function getRecaptchaTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function setRecaptchaStatus(slotName, text = '', isError = false) {
  const el = $(slotName === 'login' ? 'loginRecaptchaStatus' : 'regRecaptchaStatus');
  if (!el) return;
  if (!text) {
    el.textContent = '';
    el.className = 'recaptcha-status hide';
    return;
  }
  el.textContent = text;
  el.className = `recaptcha-status${isError ? ' error' : ''}`;
}

function loadRecaptchaScript() {
  if (window.grecaptcha && typeof window.grecaptcha.render === 'function') {
    return Promise.resolve(window.grecaptcha);
  }
  if (recaptchaState.scriptPromise) return recaptchaState.scriptPromise;

  recaptchaState.scriptPromise = new Promise((resolve, reject) => {
    const timeoutId = setTimeout(() => {
      recaptchaState.scriptPromise = null;
      reject(new Error('Google reCAPTCHA took too long to load. Please refresh or check internet access.'));
    }, 10000);

    window.__eduTrackRecaptchaReady = () => {
      clearTimeout(timeoutId);
      resolve(window.grecaptcha);
    };

    const existing = document.querySelector('script[data-recaptcha-api="1"]');
    if (existing) existing.remove();

    const script = document.createElement('script');
    script.src = 'https://www.google.com/recaptcha/api.js?onload=__eduTrackRecaptchaReady&render=explicit';
    script.async = true;
    script.defer = true;
    script.setAttribute('data-recaptcha-api', '1');
    script.onerror = () => {
      clearTimeout(timeoutId);
      recaptchaState.scriptPromise = null;
      reject(new Error('Unable to load Google reCAPTCHA. Disable strict script blockers and try again.'));
    };
    document.head.appendChild(script);
  });

  return recaptchaState.scriptPromise;
}

async function renderRecaptchaWidget(slotName, forceRerender = false) {
  const wrap = $(slotName === 'login' ? 'loginRecaptchaWrap' : 'regRecaptchaWrap');
  const box = $(slotName === 'login' ? 'loginRecaptchaBox' : 'regRecaptchaBox');
  if (!wrap || !box) return;

  if (!state.config.recaptchaEnabled || !state.config.recaptchaSiteKey) {
    wrap.classList.add('hide');
    return;
  }

  wrap.classList.remove('hide');
  const desiredTheme = getRecaptchaTheme();

  if (recaptchaState.widgets[slotName] !== null && !forceRerender && recaptchaState.renderedTheme === desiredTheme) {
    return;
  }

  setRecaptchaStatus(slotName, 'Loading CAPTCHA verification…', false);
  try {
    const gc = await loadRecaptchaScript();
    if (!gc || typeof gc.render !== 'function') {
      throw new Error('Google reCAPTCHA API failed to initialize.');
    }
    box.innerHTML = '';
    recaptchaState.widgets[slotName] = gc.render(box, {
      sitekey: state.config.recaptchaSiteKey,
      theme: desiredTheme,
      callback: () => setRecaptchaStatus(slotName, ''),
      'expired-callback': () => setRecaptchaStatus(slotName, 'CAPTCHA expired. Please check "I\'m not a robot" again.', true),
      'error-callback': () => setRecaptchaStatus(slotName, 'CAPTCHA error occurred. Please try again.', true)
    });
    recaptchaState.renderedTheme = desiredTheme;
    setRecaptchaStatus(slotName, '');
  } catch (err) {
    setRecaptchaStatus(slotName, err.message, true);
  }
}

function getRecaptchaToken(slotName) {
  const widgetId = recaptchaState.widgets[slotName];
  if (!state.config.recaptchaEnabled) return '';
  if (!window.grecaptcha || widgetId === null || typeof window.grecaptcha.getResponse !== 'function') return '';
  try {
    return String(window.grecaptcha.getResponse(widgetId) || '').trim();
  } catch {
    return '';
  }
}

function resetRecaptchaWidget(slotName) {
  const widgetId = recaptchaState.widgets[slotName];
  if (window.grecaptcha && widgetId !== null && typeof window.grecaptcha.reset === 'function') {
    try {
      window.grecaptcha.reset(widgetId);
    } catch {
      // ignore if widget unmounted
    }
  }
}

function syncRecaptchaWidgetsTheme() {
  if (!state.config.recaptchaEnabled) return;
  if (!$('loginForm')?.classList.contains('hide')) {
    void renderRecaptchaWidget('login', true);
  }
  if (!$('regStep4Form')?.classList.contains('hide')) {
    void renderRecaptchaWidget('register', true);
  }
}

// Auth View Mode & 4-Step Registration Wizard (Info -> Email OTP -> Password -> Active)
function setRegStep(stepNum) {
  $('regStep1Form').classList.toggle('hide', stepNum !== 1);
  $('regStep2Form').classList.toggle('hide', stepNum !== 2);
  $('regStep4Form').classList.toggle('hide', stepNum !== 3);
  $('regStep5Box').classList.toggle('hide', stepNum !== 4);
  document.querySelectorAll('#regStepper .reg-step').forEach((el) => {
    const s = Number(el.dataset.step);
    el.classList.toggle('active', s === stepNum);
    el.classList.toggle('done', s < stepNum || (stepNum === 4 && s === 4));
  });
  if (stepNum === 3) {
    void renderRecaptchaWidget('register');
  }
}

function setAuthMode(m) {
  $('loginForm').classList.toggle('hide', m !== 'login');
  $('signupWizard').classList.toggle('hide', m !== 'signup');
  $('forgotForm').classList.toggle('hide', m !== 'forgot');
  $('resetForm').classList.toggle('hide', m !== 'reset');
  $('authTabs').classList.toggle('hide', m === 'forgot' || m === 'reset');
  $('loginTab').classList.toggle('active', m === 'login');
  $('signupTab').classList.toggle('active', m === 'signup');

  if (m === 'login') {
    $('authTitle').textContent = 'Welcome back';
    $('authSubtitle').textContent = 'Sign in with Google or your email address.';
    void renderRecaptchaWidget('login');
  } else if (m === 'signup') {
    $('authTitle').textContent = 'Enroll in EduTrack';
    $('authSubtitle').textContent = 'Verify your email address before setting your password.';
    setRegStep(1);
  } else if (m === 'forgot') {
    $('authTitle').textContent = 'Forgot password';
    $('authSubtitle').textContent = 'We will send a 6-digit recovery code to your email.';
  } else if (m === 'reset') {
    $('authTitle').textContent = 'Reset password';
    $('authSubtitle').textContent = `Enter the 6-digit code sent to ${state.forgotEmail}.`;
  }
  ['loginMsg', 'regStep1Msg', 'regStep2Msg', 'regStep4Msg', 'forgotMsg', 'resetMsg'].forEach((id) => setMsg(id, ''));
}

$('loginTab').onclick = () => setAuthMode('login');
$('signupTab').onclick = () => setAuthMode('signup');
$('forgotBtn').onclick = () => setAuthMode('forgot');
$('backFromForgot').onclick = () => setAuthMode('login');
$('backFromReset').onclick = () => setAuthMode('forgot');
$('goToLoginBtn').onclick = () => {
  setAuthMode('login');
  if (state.regEmail) $('loginIdentifier').value = state.regEmail;
};

$('googleBtn').onclick = () => {
  if (!state.config.googleEnabled) {
    toast('Google Sign-In needs GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in .env');
    setMsg('loginMsg', 'Google Sign-In is not configured yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to .env.');
    return;
  }
  location.href = '/auth/google';
};

function startCooldown(btnId, timerKey, cooldownKey, label) {
  state[cooldownKey] = 30;
  clearInterval(state[timerKey]);
  const btn = $(btnId);
  const tick = () => {
    if (state[cooldownKey] > 0) {
      btn.disabled = true;
      btn.textContent = `Resend in ${state[cooldownKey]}s`;
      state[cooldownKey] -= 1;
    } else {
      btn.disabled = false;
      btn.textContent = label;
      clearInterval(state[timerKey]);
    }
  };
  tick();
  state[timerKey] = setInterval(tick, 1000);
}

// Login (Email + Password + Remember Me + reCAPTCHA)
$('loginForm').onsubmit = async (e) => {
  e.preventDefault();
  let recaptchaToken = '';
  if (state.config.recaptchaEnabled) {
    recaptchaToken = getRecaptchaToken('login');
    if (!recaptchaToken) {
      playUiSound('error');
      setRecaptchaStatus('login', 'Please complete the "I\'m not a robot" check first.', true);
      setMsg('loginMsg', 'Please complete the "I\'m not a robot" CAPTCHA check before signing in.');
      return;
    }
  }

  const btn = $('loginSubmit');
  btn.disabled = true;
  setMsg('loginMsg', 'Verifying and signing in…');
  try {
    const data = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        identifier: $('loginIdentifier').value.trim(),
        password: $('loginPassword').value,
        rememberMe: $('rememberMe').checked,
        recaptchaToken
      })
    });
    setMsg('loginMsg', '');
    playUiSound('success');
    await enterApp(data.user);
  } catch (err) {
    playUiSound('error');
    setMsg('loginMsg', err.message);
    resetRecaptchaWidget('login');
  } finally {
    btn.disabled = false;
  }
};

// Forgot & Reset Password
$('forgotForm').onsubmit = async (e) => {
  e.preventDefault();
  const email = $('forgotEmail').value.trim().toLowerCase();
  const btn = $('forgotSubmit');
  btn.disabled = true;
  setMsg('forgotMsg', 'Sending reset code…');
  try {
    const data = await api('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email })
    });
    state.forgotEmail = email;
    setAuthMode('reset');
    setMsg('resetMsg', data.message, true);
    playUiSound('success');
  } catch (err) {
    playUiSound('error');
    setMsg('forgotMsg', err.message);
  } finally {
    btn.disabled = false;
  }
};

$('resetForm').onsubmit = async (e) => {
  e.preventDefault();
  const btn = $('resetSubmit');
  btn.disabled = true;
  setMsg('resetMsg', 'Resetting password…');
  try {
    const data = await api('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({
        email: state.forgotEmail,
        code: $('resetCode').value.trim(),
        newPassword: $('resetNewPw').value
      })
    });
    $('resetForm').reset();
    setAuthMode('login');
    $('loginIdentifier').value = state.forgotEmail;
    setMsg('loginMsg', data.message, true);
    toast('Password reset! Sign in with your new password.');
    playUiSound('success');
  } catch (err) {
    playUiSound('error');
    setMsg('resetMsg', err.message);
  } finally {
    btn.disabled = false;
  }
};

// Step 1: Collect Info & Send Email OTP
$('regStep1Form').onsubmit = async (e) => {
  e.preventDefault();
  const name = $('signupName').value.trim();
  const email = $('signupEmail').value.trim().toLowerCase();
  const enrollRole = $('enrollRoleInput').value === 'teacher' ? 'teacher' : 'student';
  const institutionData = signupInstAC.getSelected();

  if (!institutionData) {
    setMsg('regStep1Msg', 'Please search (3+ characters) and select your college/institution from the dropdown.');
    return;
  }
  if (!isValidEmail(email)) {
    setMsg('regStep1Msg', 'Please enter a valid email address.');
    return;
  }

  const btn = $('regStep1Btn');
  btn.disabled = true;
  setMsg('regStep1Msg', 'Sending Email OTP…');
  try {
    const data = await api('/api/auth/register/start', {
      method: 'POST',
      body: JSON.stringify({ name, email, enrollRole, institutionData })
    });
    state.regToken = data.regToken;
    state.regEmail = data.email;
    state.regRole = enrollRole;

    setRegStep(2);
    $('emailOtpSubtext').textContent = `Enter the 6-digit code sent to ${data.email} (expires in 10 minutes).`;
    setMsg('regStep2Msg', data.message, true);
    startCooldown('resendEmailOtpBtn', 'emailTimer', 'emailCooldown', 'Resend Email OTP');
    playUiSound('success');
  } catch (err) {
    playUiSound('error');
    setMsg('regStep1Msg', err.message);
  } finally {
    btn.disabled = false;
  }
};

$('backToStep1').onclick = () => setRegStep(1);

$('resendEmailOtpBtn').onclick = async () => {
  if (!state.regToken) return;
  $('resendEmailOtpBtn').disabled = true;
  setMsg('regStep2Msg', 'Resending Email OTP…');
  try {
    const data = await api('/api/auth/register/resend-email', {
      method: 'POST',
      body: JSON.stringify({ regToken: state.regToken })
    });
    setMsg('regStep2Msg', data.message, true);
    startCooldown('resendEmailOtpBtn', 'emailTimer', 'emailCooldown', 'Resend Email OTP');
  } catch (err) {
    setMsg('regStep2Msg', err.message);
    $('resendEmailOtpBtn').disabled = false;
  }
};

// Step 2: Verify Email OTP -> Proceed directly to Step 3 Password Creation
$('regStep2Form').onsubmit = async (e) => {
  e.preventDefault();
  const btn = $('regStep2Btn');
  btn.disabled = true;
  setMsg('regStep2Msg', 'Verifying Email OTP…');
  try {
    await api('/api/auth/register/verify-email', {
      method: 'POST',
      body: JSON.stringify({
        regToken: state.regToken,
        code: $('emailOtpCode').value.trim()
      })
    });
    setRegStep(3);
    playUiSound('success');
  } catch (err) {
    playUiSound('error');
    setMsg('regStep2Msg', err.message);
  } finally {
    btn.disabled = false;
  }
};

// Step 3 & 4: Create Password & Activate Account -> Redirect to Login
$('regStep4Form').onsubmit = async (e) => {
  e.preventDefault();
  const password = $('signupPassword').value;
  const confirm = $('signupConfirm').value;

  if (!checkPasswordStrength(password)) {
    setMsg('regStep4Msg', 'Password must be 8+ chars with uppercase, lowercase, and a number.');
    return;
  }
  if (password !== confirm) {
    setMsg('regStep4Msg', 'Passwords do not match.');
    return;
  }

  let recaptchaToken = '';
  if (state.config.recaptchaEnabled) {
    recaptchaToken = getRecaptchaToken('register');
    if (!recaptchaToken) {
      playUiSound('error');
      setRecaptchaStatus('register', 'Please complete the "I\'m not a robot" check first.', true);
      setMsg('regStep4Msg', 'Please complete the "I\'m not a robot" CAPTCHA check to activate your account.');
      return;
    }
  }

  const btn = $('regStep4Btn');
  btn.disabled = true;
  setMsg('regStep4Msg', 'Verifying and activating account…');
  try {
    const data = await api('/api/auth/register/complete', {
      method: 'POST',
      body: JSON.stringify({ regToken: state.regToken, password, recaptchaToken })
    });
    signupInstAC.setSelected(null);
    setRegStep(4);
    $('step5Icon').textContent = data.pendingApproval ? '⏳' : '✓';
    $('step5Title').textContent = data.pendingApproval ? 'Teacher Approval Pending' : 'Account Activated!';
    $('step5Msg').textContent = data.message;
    toast(data.pendingApproval ? 'Verified! Awaiting Admin approval.' : 'Account activated! Please sign in.');
    playUiSound('success');
  } catch (err) {
    playUiSound('error');
    setMsg('regStep4Msg', err.message);
    resetRecaptchaWidget('register');
  } finally {
    btn.disabled = false;
  }
};

async function handleLogout() {
  try {
    await api('/api/auth/logout', { method: 'POST', body: '{}' });
  } catch {
    // ignore
  }
  state.user = null;
  state.apps = [];
  state.favourites = [];
  state.chatHistory = [];
  activePeer = null;
  $('messages').innerHTML = '';
  $('chatWelcome').classList.remove('hide');
  $('appView').classList.add('hide');
  $('authView').classList.remove('hide');
  setAuthMode('login');
  resetRecaptchaWidget('login');
  resetRecaptchaWidget('register');
  toast('Signed out securely');
}
$('logout').onclick = handleLogout;
$('topLogout').onclick = handleLogout;

// Enter App
async function enterApp(user) {
  state.user = user;
  $('authView').classList.add('hide');
  $('appView').classList.remove('hide');
  syncUserHeader();

  const isStudent = user.role === 'student';
  const isTeacher = ['teacher', 'admin', 'superadmin'].includes(user.role);
  const isAdmin = ['admin', 'superadmin'].includes(user.role);

  document.querySelectorAll('.student-app-nav').forEach((el) => el.classList.toggle('hide', !isStudent));
  $('messagesNav').classList.toggle('hide', !['student', 'teacher'].includes(user.role));
  $('staffNavGroup').classList.toggle('hide', !isTeacher);
  $('adminNavGroup').classList.toggle('hide', !isAdmin);
  $('adminNavLabel').textContent = user.role === 'superadmin' ? 'Super Admin Panel' : 'Admin Panel';

  updateAssistantBanner();
  loadProfileForm();

  if (isStudent) {
    syncCompareCounts();
    await Promise.all([loadApps(), loadFavourites(), loadDocuments(), loadScholarships(), loadStudentOverview(), loadNotifications()]);
    navigate('overview');
  } else if (isAdmin) {
    await Promise.all([refreshPendingBadge(), loadNotifications()]);
    navigate('admin');
  } else {
    await loadNotifications();
    navigate('staff');
  }
}

function syncUserHeader() {
  const u = state.user;
  if (!u) return;
  const label = roleLabel(u.role);
  $('profileName').textContent = u.name;
  $('profileRole').textContent = `${label}${u.institution ? ` · ${u.institution}` : ''}`;
  $('rolePill').textContent = label;
  $('rolePill').className = `role-pill ${u.role === 'superadmin' ? 'superadmin' : ''}`;
  $('avatar').textContent = (u.name || 'U')[0].toUpperCase();
  $('greeting').textContent = `Welcome, ${u.name.split(' ')[0]}.`;
}

async function refreshPendingBadge() {
  try {
    const stats = await api('/api/admin/stats');
    const count = stats.pendingTeachers || 0;
    const badge = $('pendingTeacherBadge');
    badge.textContent = count;
    badge.classList.toggle('hide', count === 0);
  } catch {
    // ignore
  }
}

// Navigation
const PAGE_TITLES = {
  overview: 'Overview',
  applications: 'Applications',
  universities: 'Universities',
  compare: 'Compare Universities',
  favourites: 'Saved Universities',
  documents: 'Document Vault',
  scholarships: 'Scholarships & Grants',
  notifications: 'Notifications & Reminders',
  updates: 'Updates & Announcements',
  community: 'Student Community',
  messages: 'College Messages',
  assistant: 'AI Assistant',
  profile: 'Profile & Settings',
  staff: 'Teacher Dashboard',
  admin: 'Admin & Supervision'
};

function navigate(pageId) {
  const role = state.user?.role;
  if (['overview', 'applications', 'universities', 'compare', 'favourites', 'documents', 'scholarships'].includes(pageId) && role !== 'student') {
    pageId = ['admin', 'superadmin'].includes(role) ? 'admin' : 'staff';
  }
  if (pageId === 'messages' && !['student', 'teacher'].includes(role)) return;
  if (pageId === 'staff' && !['teacher', 'admin', 'superadmin'].includes(role)) return;
  if (pageId === 'admin' && !['admin', 'superadmin'].includes(role)) return;

  document.querySelectorAll('.page').forEach((p) => p.classList.add('hide'));
  const target = $('page-' + pageId);
  if (target) target.classList.remove('hide');

  document.querySelectorAll('.nav').forEach((n) => n.classList.toggle('active', n.dataset.page === pageId));
  $('pageName').textContent = PAGE_TITLES[pageId] || pageId;
  toggleSidebar(false);

  if (pageId === 'overview') {
    renderOverview();
    loadStudentOverview();
  }
  if (pageId === 'universities' && state.universities.length === 0) searchDirectory();
  if (pageId === 'compare') renderComparePage();
  if (pageId === 'favourites') renderFavourites();
  if (pageId === 'documents') loadDocuments();
  if (pageId === 'scholarships') loadScholarships();
  if (pageId === 'notifications') loadNotifications();
  if (pageId === 'community') loadCommunity();
  if (pageId === 'assistant') syncAiResumeDocSelect();
  if (pageId === 'updates') loadUpdates();
  if (pageId === 'messages') loadMessagesPage();
  if (pageId === 'profile') loadProfileForm();
  if (pageId === 'staff') loadStaffDashboard();
  if (pageId === 'admin') loadAdminDashboard();
}

document.querySelectorAll('[data-page]').forEach((el) => {
  el.addEventListener('click', () => navigate(el.dataset.page));
});

// SVG Chart Renderers (Dark Theme)
function renderDonutChart(container, items, emptyText = 'No data yet.') {
  const total = items.reduce((sum, i) => sum + i.value, 0);
  if (!total) {
    container.innerHTML = `<div class="empty">${esc(emptyText)}</div>`;
    return;
  }

  const size = 160;
  const stroke = 24;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;

  const segments = items
    .filter((i) => i.value > 0)
    .map((item) => {
      const pct = item.value / total;
      const dash = pct * circumference;
      const seg = `<circle class="donut-seg" cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="transparent" stroke="${item.color}" stroke-width="${stroke}" stroke-dasharray="${dash} ${circumference - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${size / 2} ${size / 2})" />`;
      offset += dash;
      return seg;
    })
    .join('');

  const legend = items
    .map(
      (item) => `
      <div class="legend-item">
        <div class="legend-left">
          <span class="legend-dot" style="background:${item.color}"></span>
          <span>${esc(item.label)}</span>
        </div>
        <b>${item.value}</b>
      </div>`
    )
    .join('');

  container.innerHTML = `
    <div class="donut-wrap">
      <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" aria-label="Breakdown chart">
        <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="transparent" stroke="rgba(148,163,184,0.14)" stroke-width="${stroke}" />
        ${segments}
        <text x="50%" y="48%" text-anchor="middle" font-size="22" font-weight="800" fill="var(--ink)" font-family="Manrope,sans-serif">${total}</text>
        <text x="50%" y="62%" text-anchor="middle" font-size="10" font-weight="700" fill="var(--muted)">TOTAL</text>
      </svg>
      <div class="donut-legend">${legend}</div>
    </div>`;
}

function renderBarChart(container, rows, emptyText = 'No country data yet.') {
  if (!rows.length) {
    container.innerHTML = `<div class="empty">${esc(emptyText)}</div>`;
    return;
  }
  const max = Math.max(...rows.map((r) => r.count), 1);
  container.innerHTML = `<div class="bar-chart">${rows
    .map(
      (r) => `
      <div class="bar-row">
        <div class="bar-meta"><span>${esc(r.label)}</span><b>${r.count}</b></div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.max(6, Math.round((r.count / max) * 100))}%"></div></div>
      </div>`
    )
    .join('')}</div>`;
}

// Applications
async function loadApps() {
  try {
    const all = await api('/api/applications');
    state.apps = all.filter((a) => a.userId === state.user.id);
    renderOverview();
    renderApplicationsList();
    syncDocAppOptions();
  } catch (err) {
    toast(err.message);
  }
}

async function loadStudentOverview() {
  if (state.user?.role !== 'student') return;
  try {
    const data = await api('/api/student/overview');
    renderProfileCompletion(data.profileCompletion || state.user?.profileCompletion);
    renderUpcomingDeadlines(data.upcomingDeadlines || []);
    renderRecentlyViewed(data.recentlyViewed || []);
    renderActivityTimeline(data.activity || []);
  } catch {
    renderProfileCompletion(state.user?.profileCompletion);
  }
}

function renderProfileCompletion(comp) {
  if (!comp) return;
  $('profCompPct').textContent = `${comp.percent}%`;
  $('profCompBar').style.width = `${comp.percent}%`;
  const missingBox = $('profCompMissing');
  if (comp.percent >= 100) {
    $('profCompHint').textContent = 'Your academic profile is 100% complete and ready for AI & faculty insights.';
    missingBox.innerHTML = '<span class="tag" style="color:var(--green)">✓ All key profile sections completed</span>';
  } else {
    $('profCompHint').textContent = `${comp.completed} of ${comp.total} sections completed. Add the items below to unlock stronger AI matches:`;
    missingBox.innerHTML = (comp.missing || []).slice(0, 6).map((m) => `<span class="tag">+ ${esc(m)}</span>`).join('');
  }
}

function renderUpcomingDeadlines(items) {
  const box = $('upcomingDeadlinesList');
  if (!items.length) {
    box.className = 'list empty';
    box.textContent = 'Add application deadlines to track upcoming cutoffs.';
    return;
  }
  box.className = 'list';
  box.innerHTML = items
    .map((d) => {
      const badgeText = d.overdue ? 'Past due' : d.daysLeft === 0 ? 'Due today' : `${d.daysLeft}d left`;
      const cls = d.overdue ? 'rejected' : d.daysLeft <= 14 ? 'under-review' : 'applied';
      return `<div class="row">
        <div class="uni-icon">${esc((d.university || 'U')[0].toUpperCase())}</div>
        <div class="row-info"><b>${esc(d.university)}</b><small>${esc(d.course)} · Due ${esc(d.deadline)}</small></div>
        <span class="status ${cls}">${esc(badgeText)}</span>
      </div>`;
    })
    .join('');
}

function renderRecentlyViewed(items) {
  const box = $('recentlyViewedList');
  if (!items.length) {
    box.className = 'list empty';
    box.textContent = 'Universities you inspect will appear here for quick access.';
    return;
  }
  box.className = 'list';
  box.innerHTML = items
    .slice(0, 5)
    .map((u, idx) => {
      const url = safeUrl(u.website);
      return `<div class="row">
        <div class="uni-icon">${esc((u.name || 'U')[0].toUpperCase())}</div>
        <div class="row-info"><b>${esc(u.name)}</b><small>${esc([u.city, u.country, u.type].filter(Boolean).join(' · '))}</small></div>
        <div class="row-actions">
          ${url ? `<a class="ghost-btn small" style="text-decoration:none" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Site ↗</a>` : ''}
          <button type="button" class="ghost-btn small rv-apply-btn" data-idx="${idx}">Apply</button>
        </div>
      </div>`;
    })
    .join('');
  box.querySelectorAll('.rv-apply-btn').forEach((btn) => {
    btn.onclick = () => prefillApplication(items[Number(btn.dataset.idx)]);
  });
}

function renderActivityTimeline(items) {
  const box = $('activityTimelineList');
  if (!items.length) {
    box.className = 'timeline empty';
    box.textContent = 'Your recent actions will appear here.';
    return;
  }
  box.className = 'timeline';
  box.innerHTML = items
    .slice(0, 8)
    .map(
      (a) => `<div class="timeline-item">
        <span class="timeline-dot"></span>
        <div>
          <b>${esc(a.title)}</b>
          <small>${esc(a.detail ? `${a.detail} · ` : '')}${esc(new Date(a.createdAt).toLocaleString())}</small>
        </div>
      </div>`
    )
    .join('');
}

function downloadStudentReport(format = 'html') {
  window.open(`/api/student/report?format=${encodeURIComponent(format)}`, '_blank', 'noopener,noreferrer');
}
$('downloadReportBtn').onclick = () => downloadStudentReport('html');
$('profDownloadReportBtn').onclick = () => downloadStudentReport('html');
$('profExportJsonBtn').onclick = () => downloadStudentReport('json');

function renderOverview() {
  const apps = state.apps;
  $('total').textContent = apps.length;
  $('activeCount').textContent = apps.filter((a) => a.status === 'Interested' || a.status === 'Applied').length;
  $('review').textContent = apps.filter((a) => a.status === 'Under Review').length;
  $('accepted').textContent = apps.filter((a) => a.status === 'Accepted').length;
  $('overviewFavCount').textContent = state.favourites.length;

  const recentBox = $('recent');
  if (!apps.length) {
    recentBox.className = 'list empty';
    recentBox.textContent = 'Your applications will appear here once you add them.';
  } else {
    recentBox.className = 'list';
    recentBox.innerHTML = apps.slice(0, 5).map((a) => appRowHtml(a, false)).join('');
    recentBox.querySelectorAll('.details-app-btn').forEach((btn) => {
      btn.onclick = () => {
        playUiSound('click');
        openApplicationDetailsModal(btn.dataset.id, 'student');
      };
    });
  }

  const stageData = STAGES.map((s) => ({
    label: s,
    value: apps.filter((a) => a.status === s).length,
    color: STAGE_COLORS[s]
  }));
  renderDonutChart($('overviewStageChart'), stageData, 'Add applications to see your stage pipeline.');

  const countryMap = {};
  apps.forEach((a) => {
    const c = a.country || 'International';
    countryMap[c] = (countryMap[c] || 0) + 1;
  });
  const countryRows = Object.entries(countryMap)
    .map(([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 6);
  renderBarChart($('overviewCountryChart'), countryRows, 'Applications by country will appear here.');
}

function appRowHtml(a, withControls = true) {
  const url = safeUrl(a.website);
  const portalUrl = safeUrl(a.portalUrl);
  const metaParts = [a.course, a.city ? `${a.city}, ${a.country}` : a.country, a.intake].filter(Boolean);
  const canToggleStudentStage = a.status === 'Interested' || a.status === 'Applied';
  const dm = a.deadlineMeta || { hasDeadline: false, urgency: 'none', label: a.deadline || '' };
  const cs = a.checklistSummary || {
    total: Array.isArray(a.checklist) ? a.checklist.length : 0,
    completed: Array.isArray(a.checklist) ? a.checklist.filter((c) => c.done).length : 0,
    percent: 0
  };
  const guideCount = Array.isArray(a.guidanceNotes) ? a.guidanceNotes.length : 0;

  return `
    <div class="row" data-app-id="${esc(a.id)}">
      <div class="uni-icon">${esc((a.university || 'U')[0].toUpperCase())}</div>
      <div class="row-info">
        <b>${esc(a.university)}</b>
        <small>${esc(metaParts.join(' · '))}</small>
        <div class="row-meta-chips">
          ${a.priority ? `<span class="priority-badge ${esc(a.priority)}">${esc(a.priority)}</span>` : ''}
          ${
            dm.hasDeadline
              ? `<span class="deadline-pill ${esc(dm.urgency)}">📅 ${esc(dm.label)} (${esc(a.deadline)})</span>`
              : a.deadline
              ? `<span class="deadline-pill normal">📅 ${esc(a.deadline)}</span>`
              : ''
          }
          ${
            cs.total > 0
              ? `<span class="mini-progress-wrap"><span class="mini-progress"><span class="mini-progress-fill" style="width:${cs.percent}%"></span></span>${cs.completed}/${cs.total} docs</span>`
              : ''
          }
          ${guideCount ? `<span class="tag">${guideCount} guidance ${guideCount === 1 ? 'note' : 'notes'}</span>` : ''}
        </div>
        ${a.staffNotes ? `<small style="color:var(--accent-text);margin-top:4px;display:block">Faculty note: ${esc(a.staffNotes)}</small>` : ''}
      </div>
      <div class="row-actions">
        ${url ? `<a class="ghost-btn small" style="text-decoration:none" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Website ↗</a>` : ''}
        ${portalUrl ? `<a class="ghost-btn small" style="text-decoration:none" href="${esc(portalUrl)}" target="_blank" rel="noopener noreferrer">Portal ↗</a>` : ''}
        <span class="status ${stageClass(a.status)}">${esc(a.status)}</span>
        ${
          withControls
            ? `
          <button type="button" class="ghost-btn small details-app-btn" data-id="${esc(a.id)}">Details &amp; Checklist</button>
          ${
            canToggleStudentStage
              ? `<button type="button" class="ghost-btn small toggle-stage-btn" data-id="${esc(a.id)}" data-next="${a.status === 'Interested' ? 'Applied' : 'Interested'}">${a.status === 'Interested' ? 'Mark Applied' : 'Move to Interested'}</button>`
              : ''
          }
          <button type="button" class="ghost-btn small edit-app-btn" data-id="${esc(a.id)}">Edit</button>
          <button type="button" class="danger-btn del-app-btn" data-id="${esc(a.id)}">Delete</button>`
            : `<button type="button" class="ghost-btn small details-app-btn" data-id="${esc(a.id)}">Details</button>`
        }
      </div>
    </div>`;
}

function renderApplicationsPipeline() {
  const strip = $('appPipelineStrip');
  const activeStage = $('appFilterStage').value;
  const counts = {
    all: state.apps.length,
    Interested: 0,
    Applied: 0,
    'Under Review': 0,
    Accepted: 0,
    Rejected: 0
  };
  for (const a of state.apps) {
    if (counts[a.status] !== undefined) counts[a.status] += 1;
  }
  const pills = ['all', ...STAGES];
  strip.innerHTML = pills
    .map(
      (stage) =>
        `<button type="button" class="pipe-pill ${activeStage === stage ? 'active' : ''}" data-stage="${esc(stage)}">${stage === 'all' ? 'All' : esc(stage)} (${counts[stage] || 0})</button>`
    )
    .join('');

  strip.querySelectorAll('.pipe-pill').forEach((btn) => {
    btn.onclick = () => {
      playUiSound('click');
      $('appFilterStage').value = btn.dataset.stage;
      renderApplicationsList();
    };
  });

  const banner = $('appDeadlineBanner');
  const urgentApps = state.apps
    .filter((a) => a.deadlineMeta?.reminderNeeded)
    .sort((a, b) => a.deadlineMeta.daysRemaining - b.deadlineMeta.daysRemaining);

  if (urgentApps.length) {
    const first = urgentApps[0];
    banner.classList.remove('hide');
    banner.innerHTML = `
      <span>⏰ <b>${urgentApps.length} deadline ${urgentApps.length === 1 ? 'reminder' : 'reminders'}:</b> ${esc(first.university)} (${esc(first.course)}) — <b>${esc(first.deadlineMeta.label)}</b></span>
      <button type="button" class="primary small" id="bannerOpenFirstAppBtn">Review checklist →</button>`;
    $('bannerOpenFirstAppBtn').onclick = () => openApplicationDetailsModal(first.id, 'student', 'checklist');
  } else {
    banner.classList.add('hide');
    banner.innerHTML = '';
  }
}

function renderApplicationsList() {
  renderApplicationsPipeline();
  const query = $('appFilterSearch').value.trim().toLowerCase();
  const stageFilter = $('appFilterStage').value;
  const sortMode = $('appFilterSort')?.value || 'recent';

  let filtered = [...state.apps];
  if (stageFilter !== 'all') filtered = filtered.filter((a) => a.status === stageFilter);
  if (query) {
    filtered = filtered.filter((a) =>
      [a.university, a.course, a.country, a.city, a.notes].filter(Boolean).some((v) => v.toLowerCase().includes(query))
    );
  }

  if (sortMode === 'deadline') {
    filtered.sort((a, b) => {
      const ad = a.deadlineMeta?.hasDeadline ? a.deadlineMeta.daysRemaining : 99999;
      const bd = b.deadlineMeta?.hasDeadline ? b.deadlineMeta.daysRemaining : 99999;
      return ad - bd;
    });
  } else if (sortMode === 'readiness') {
    filtered.sort((a, b) => (a.checklistSummary?.percent || 0) - (b.checklistSummary?.percent || 0));
  }

  $('appCount').textContent = `${filtered.length} ${filtered.length === 1 ? 'record' : 'records'}`;
  const container = $('allApps');
  if (!filtered.length) {
    container.className = 'list empty';
    container.textContent = state.apps.length ? 'No applications match your filters.' : 'No applications added yet.';
    return;
  }
  container.className = 'list';
  container.innerHTML = filtered.map((a) => appRowHtml(a, true)).join('');

  container.querySelectorAll('.details-app-btn').forEach((btn) => {
    btn.onclick = () => {
      playUiSound('click');
      openApplicationDetailsModal(btn.dataset.id, 'student');
    };
  });

  container.querySelectorAll('.toggle-stage-btn').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/applications/${btn.dataset.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: btn.dataset.next })
        });
        toast(`Updated stage to ${btn.dataset.next}`);
        await Promise.all([loadApps(), loadStudentOverview()]);
      } catch (err) {
        toast(err.message);
      }
    };
  });

  container.querySelectorAll('.edit-app-btn').forEach((btn) => {
    btn.onclick = () => {
      const item = state.apps.find((x) => x.id === btn.dataset.id);
      if (item) openEditApplicationModal(item);
    };
  });

  container.querySelectorAll('.del-app-btn').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Delete this application from your tracker?')) return;
      try {
        await api(`/api/applications/${btn.dataset.id}`, { method: 'DELETE' });
        toast('Application deleted');
        await Promise.all([loadApps(), loadStudentOverview()]);
      } catch (err) {
        toast(err.message);
      }
    };
  });
}

$('appFilterSearch').oninput = renderApplicationsList;
$('appFilterStage').onchange = renderApplicationsList;
$('appFilterSort').onchange = renderApplicationsList;

async function openApplicationDetailsModal(appId, viewerMode = 'student', initialTab = 'checklist') {
  let payload;
  try {
    payload = await api(`/api/applications/${appId}`);
  } catch (err) {
    toast(err.message);
    return;
  }

  let currentTab = initialTab;
  let appItem = payload.application;
  const uniProfile = payload.universityProfile;
  const isStaffView = viewerMode === 'staff' || ['teacher', 'admin', 'superadmin'].includes(state.user?.role);

  function buildStepperHtml(status) {
    if (status === 'Rejected') {
      return `
        <div class="stage-stepper">
          <div class="stage-step done">1. Interested</div>
          <div class="stage-step done">2. Applied</div>
          <div class="stage-step done">3. Under Review</div>
          <div class="stage-step rejected">4. Rejected</div>
        </div>`;
    }
    const order = ['Interested', 'Applied', 'Under Review', 'Accepted'];
    const activeIdx = order.indexOf(status);
    return `
      <div class="stage-stepper">
        ${order
          .map((st, idx) => {
            const cls = idx < activeIdx ? 'done' : idx === activeIdx ? 'current' : '';
            return `<div class="stage-step ${cls}">${idx + 1}. ${esc(st)}</div>`;
          })
          .join('')}
      </div>`;
  }

  function renderModalContent() {
    const cs = appItem.checklistSummary || { completed: 0, total: 0, percent: 0 };
    const dm = appItem.deadlineMeta || { hasDeadline: false, urgency: 'none', label: 'No deadline set' };
    const checklist = appItem.checklist || [];
    const history = appItem.history || [];
    const guidanceNotes = appItem.guidanceNotes || [];
    const url = safeUrl(appItem.website);
    const portalUrl = safeUrl(appItem.portalUrl);

    openModal({
      eyebrow: `${esc(appItem.student || 'STUDENT')} · ${esc(appItem.country || 'International')}`,
      title: `${appItem.university} — ${appItem.course}`,
      bodyHtml: `
        ${buildStepperHtml(appItem.status)}
        <div class="row-meta-chips" style="margin-bottom:14px">
          <span class="status ${stageClass(appItem.status)}">${esc(appItem.status)}</span>
          <span class="priority-badge ${esc(appItem.priority || 'Target')}">${esc(appItem.priority || 'Target')} priority</span>
          ${dm.hasDeadline ? `<span class="deadline-pill ${esc(dm.urgency)}">📅 ${esc(dm.label)} (${esc(appItem.deadline)})</span>` : '<span class="deadline-pill normal">No deadline set</span>'}
          ${appItem.intake ? `<span class="tag">Intake: ${esc(appItem.intake)}</span>` : ''}
          ${url ? `<a class="ghost-btn small" style="text-decoration:none" href="${esc(url)}" target="_blank" rel="noopener noreferrer">University Site ↗</a>` : ''}
          ${portalUrl ? `<a class="ghost-btn small" style="text-decoration:none" href="${esc(portalUrl)}" target="_blank" rel="noopener noreferrer">Apply Portal ↗</a>` : ''}
        </div>
        ${appItem.notes ? `<p class="sub" style="margin-bottom:12px"><b>Student notes:</b> ${esc(appItem.notes)}</p>` : ''}
        ${
          uniProfile?.officialAdmissionsInfo
            ? `<p class="sub" style="margin-bottom:12px"><b>Official verified note:</b> ${esc(uniProfile.officialAdmissionsInfo)}</p>`
            : ''
        }

        <div class="modal-tabs">
          <button type="button" class="modal-tab-btn ${currentTab === 'checklist' ? 'active' : ''}" data-mtab="checklist">Checklist (${cs.completed}/${cs.total})</button>
          <button type="button" class="modal-tab-btn ${currentTab === 'history' ? 'active' : ''}" data-mtab="history">History (${history.length})</button>
          <button type="button" class="modal-tab-btn ${currentTab === 'guidance' ? 'active' : ''}" data-mtab="guidance">Faculty Guidance (${guidanceNotes.length})</button>
        </div>

        <div id="appTabChecklist" class="${currentTab === 'checklist' ? '' : 'hide'}">
          <div class="row-meta-chips" style="justify-content:space-between;margin-bottom:8px">
            <small class="sub">Track required documents and portal steps.</small>
            <b style="color:var(--accent-link)">${cs.percent}% ready</b>
          </div>
          <div class="checklist-list">
            ${
              checklist.length
                ? checklist
                    .map(
                      (c) => `
                  <div class="checklist-item ${c.done ? 'completed' : ''}">
                    <label class="checklist-left">
                      <input type="checkbox" class="chk-toggle" data-chk-id="${esc(c.id)}" ${c.done ? 'checked' : ''}>
                      <span>${esc(c.label)} ${c.required ? '<small style="color:var(--accent-link)">(Required)</small>' : '<small style="color:var(--muted)">(Optional)</small>'}</span>
                    </label>
                    <button type="button" class="ghost-btn small chk-remove" data-chk-id="${esc(c.id)}">Remove</button>
                  </div>`
                    )
                    .join('')
                : '<div class="empty">No checklist items yet. Add one below.</div>'
            }
          </div>
          <form id="addChecklistForm" class="toolbar">
            <input id="newChecklistLabel" class="compact-input" placeholder="Add requirement (e.g., Portfolio PDF, Visa Form)…" required style="flex:1">
            <label style="display:flex;align-items:center;gap:6px;margin:0;font-size:12px;color:var(--muted)">
              <input id="newChecklistReq" type="checkbox" checked style="width:auto"> Required
            </label>
            <button type="submit" class="primary small">+ Add</button>
          </form>
        </div>

        <div id="appTabHistory" class="${currentTab === 'history' ? '' : 'hide'}">
          <div class="history-timeline">
            ${
              history.length
                ? history
                    .map(
                      (h) => `
                  <div class="history-row">
                    <b>${esc(h.title)}</b>
                    ${h.note ? `<small style="display:block;color:var(--muted);margin-top:3px">${esc(h.note)}</small>` : ''}
                    <small style="display:block;color:var(--muted);margin-top:4px">${esc(h.actorName || 'System')} (${esc(h.actorRole || 'system')}) · ${new Date(h.createdAt).toLocaleString()}</small>
                  </div>`
                    )
                    .join('')
                : '<div class="empty">No application history recorded yet.</div>'
            }
          </div>
        </div>

        <div id="appTabGuidance" class="${currentTab === 'guidance' ? '' : 'hide'}">
          ${
            isStaffView
              ? `
            <div class="row-meta-chips" style="margin-bottom:12px;justify-content:space-between;padding:10px;border:1px solid var(--border);border-radius:10px">
              <span style="font-size:12px;color:var(--muted)">Update official stage:</span>
              <div class="row-actions">
                <select id="detailStaffStageSelect" class="compact-select">
                  ${STAGES.map((s) => `<option value="${s}" ${appItem.status === s ? 'selected' : ''}>${s}</option>`).join('')}
                </select>
                <button type="button" id="detailStaffStageBtn" class="primary small">Update stage</button>
              </div>
            </div>`
              : ''
          }
          <div class="guidance-thread">
            ${
              guidanceNotes.length
                ? guidanceNotes
                    .map(
                      (g) => `
                  <div class="guidance-card ${g.authorRole !== 'student' ? 'faculty' : ''}">
                    <div class="row-meta-chips" style="margin-top:0;justify-content:space-between">
                      <b>${esc(g.authorName)} <small style="color:var(--muted)">(${esc(g.authorRole)})</small></b>
                      <small style="color:var(--muted)">${new Date(g.createdAt).toLocaleString()}</small>
                    </div>
                    <p style="margin:6px 0 0;font-size:13px;line-height:1.5">${esc(g.text)}</p>
                  </div>`
                    )
                    .join('')
                : '<div class="empty">No guidance notes yet. Start a review note or question below.</div>'
            }
          </div>
          <form id="appGuidanceForm" class="toolbar">
            <input id="appGuidanceInput" class="compact-input" placeholder="${isStaffView ? 'Write personalized guidance for student…' : 'Ask faculty a question or post an application update…'}" required style="flex:1">
            <button type="submit" class="primary small">Post note</button>
          </form>
        </div>`
    });

    document.querySelectorAll('.modal-tab-btn').forEach((btn) => {
      btn.onclick = () => {
        playUiSound('click');
        currentTab = btn.dataset.mtab;
        renderModalContent();
      };
    });

    document.querySelectorAll('.chk-toggle').forEach((chk) => {
      chk.onchange = async () => {
        try {
          appItem = await api(`/api/applications/${appItem.id}/checklist`, {
            method: 'PATCH',
            body: JSON.stringify({ toggleId: chk.dataset.chkId })
          });
          playUiSound('click');
          renderModalContent();
          if (state.user?.role === 'student') await loadApps();
          else await loadStaffDashboard();
        } catch (err) {
          toast(err.message);
        }
      };
    });

    document.querySelectorAll('.chk-remove').forEach((btn) => {
      btn.onclick = async () => {
        try {
          appItem = await api(`/api/applications/${appItem.id}/checklist`, {
            method: 'PATCH',
            body: JSON.stringify({ removeId: btn.dataset.chkId })
          });
          toast('Checklist item removed');
          renderModalContent();
          if (state.user?.role === 'student') await loadApps();
        } catch (err) {
          toast(err.message);
        }
      };
    });

    const addChkForm = $('addChecklistForm');
    if (addChkForm) {
      addChkForm.onsubmit = async (e) => {
        e.preventDefault();
        const addLabel = $('newChecklistLabel').value.trim();
        const required = $('newChecklistReq').checked;
        if (addLabel.length < 2) return;
        try {
          appItem = await api(`/api/applications/${appItem.id}/checklist`, {
            method: 'PATCH',
            body: JSON.stringify({ addLabel, required })
          });
          playUiSound('success');
          toast('Checklist item added');
          renderModalContent();
          if (state.user?.role === 'student') await loadApps();
        } catch (err) {
          toast(err.message);
        }
      };
    }

    const stageBtn = $('detailStaffStageBtn');
    if (stageBtn) {
      stageBtn.onclick = async () => {
        try {
          appItem = await api(`/api/applications/${appItem.id}/status`, {
            method: 'PATCH',
            body: JSON.stringify({ status: $('detailStaffStageSelect').value })
          });
          playUiSound('success');
          toast(`Application updated to ${appItem.status}`);
          renderModalContent();
          await loadStaffDashboard();
        } catch (err) {
          toast(err.message);
        }
      };
    }

    const guideForm = $('appGuidanceForm');
    if (guideForm) {
      guideForm.onsubmit = async (e) => {
        e.preventDefault();
        const text = $('appGuidanceInput').value.trim();
        if (text.length < 2) return;
        try {
          const out = await api(`/api/applications/${appItem.id}/guidance`, {
            method: 'POST',
            body: JSON.stringify({ text })
          });
          appItem = out.application;
          playUiSound('success');
          toast('Guidance note saved');
          renderModalContent();
          if (state.user?.role === 'student') await loadApps();
          else await loadStaffDashboard();
        } catch (err) {
          toast(err.message);
        }
      };
    }
  }

  renderModalContent();
}

function openEditApplicationModal(item) {
  openModal({
    eyebrow: 'EDIT APPLICATION',
    title: item.university,
    bodyHtml: `
      <form id="editAppForm" class="form-grid">
        <div class="field full">
          <label>University name *</label>
          <input id="editUniName" value="${esc(item.university)}" required>
        </div>
        <div class="field">
          <label>Country</label>
          <input id="editUniCountry" value="${esc(item.country)}">
        </div>
        <div class="field">
          <label>City</label>
          <input id="editUniCity" value="${esc(item.city || '')}">
        </div>
        <div class="field">
          <label>Official website</label>
          <input id="editUniWebsite" type="url" value="${esc(item.website || '')}">
        </div>
        <div class="field">
          <label>Application portal URL</label>
          <input id="editUniPortalUrl" type="url" value="${esc(item.portalUrl || '')}">
        </div>
        <div class="field">
          <label>Course / Programme *</label>
          <input id="editUniCourse" value="${esc(item.course)}" required>
        </div>
        <div class="field">
          <label>Priority</label>
          <select id="editUniPriority">
            <option value="High" ${item.priority === 'High' ? 'selected' : ''}>High Priority</option>
            <option value="Target" ${!item.priority || item.priority === 'Target' ? 'selected' : ''}>Target</option>
            <option value="Safety" ${item.priority === 'Safety' ? 'selected' : ''}>Safety / Backup</option>
          </select>
        </div>
        <div class="field">
          <label>Target intake</label>
          <input id="editUniIntake" value="${esc(item.intake || '')}" placeholder="Fall 2027">
        </div>
        <div class="field">
          <label>Deadline</label>
          <input id="editUniDeadline" type="date" value="${esc(item.deadline || '')}">
        </div>
        <div class="field full">
          <label>Notes</label>
          <textarea id="editUniNotes" rows="3">${esc(item.notes || '')}</textarea>
        </div>
        <div class="field full form-actions">
          <button type="submit" class="primary">Save changes</button>
          <button type="button" id="cancelEditApp" class="ghost-btn">Cancel</button>
        </div>
      </form>`
  });

  $('cancelEditApp').onclick = closeModal;
  $('editAppForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api(`/api/applications/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          university: $('editUniName').value.trim(),
          country: $('editUniCountry').value.trim(),
          city: $('editUniCity').value.trim(),
          website: $('editUniWebsite').value.trim(),
          portalUrl: $('editUniPortalUrl').value.trim(),
          course: $('editUniCourse').value.trim(),
          priority: $('editUniPriority').value,
          intake: $('editUniIntake').value.trim(),
          deadline: $('editUniDeadline').value,
          notes: $('editUniNotes').value.trim()
        })
      });
      closeModal();
      toast('Application updated');
      await Promise.all([loadApps(), loadStudentOverview()]);
    } catch (err) {
      toast(err.message);
    }
  };
}

$('appForm').onsubmit = async (e) => {
  e.preventDefault();
  const btn = $('appSubmitBtn');
  btn.disabled = true;
  setMsg('appMsg', 'Saving application…');
  try {
    await api('/api/applications', {
      method: 'POST',
      body: JSON.stringify({
        university: $('uniName').value.trim(),
        country: $('uniCountry').value.trim(),
        city: $('uniCity').value.trim(),
        website: $('uniWebsite').value.trim(),
        portalUrl: $('uniPortalUrl').value.trim(),
        course: $('uniCourse').value.trim(),
        priority: $('uniPriority').value,
        status: $('uniStage').value,
        intake: $('uniIntake').value.trim(),
        deadline: $('uniDeadline').value,
        notes: $('uniNotes').value.trim()
      })
    });
    $('appForm').reset();
    $('uniResults').innerHTML = '';
    setMsg('appMsg', 'Application saved!', true);
    toast('Application added to tracker');
    await Promise.all([loadApps(), loadStudentOverview()]);
  } catch (err) {
    setMsg('appMsg', err.message);
  } finally {
    btn.disabled = false;
  }
};

// University autocomplete
$('uniSearch').oninput = () => {
  clearTimeout(state.uniLookupTimer);
  const q = $('uniSearch').value.trim();
  if (q.length < 2) {
    $('uniResults').innerHTML = '';
    return;
  }
  state.uniLookupTimer = setTimeout(async () => {
    try {
      const data = await api(`/api/universities?q=${encodeURIComponent(q)}`);
      const matches = (data.universities || []).slice(0, 8);
      $('uniResults').innerHTML = matches
        .map(
          (u, i) => `
          <button type="button" data-i="${i}">
            <b>${esc(u.name)}</b><br>
            <small style="color:var(--muted)">${esc(u.city ? `${u.city}, ${u.country}` : u.country)}</small>
          </button>`
        )
        .join('');
      $('uniResults')
        .querySelectorAll('button')
        .forEach((b, i) => {
          b.onclick = () => {
            const u = matches[i];
            $('uniName').value = u.name;
            $('uniCountry').value = u.country || '';
            $('uniCity').value = u.city || '';
            $('uniWebsite').value = u.website || '';
            $('uniSearch').value = u.name;
            $('uniResults').innerHTML = '';
          };
        });
    } catch {
      $('uniResults').innerHTML = '';
    }
  }, 260);
};

// Universities Directory & Favourites
async function loadFavourites() {
  try {
    state.favourites = await api('/api/favourites');
    $('favNavCount').textContent = state.favourites.length;
    $('uniFavCount').textContent = state.favourites.length;
    $('overviewFavCount').textContent = state.favourites.length;
    if (!$('page-universities').classList.contains('hide')) renderUniversitiesGrid();
    if (!$('page-favourites').classList.contains('hide')) renderFavourites();
  } catch (err) {
    toast(err.message);
  }
}

function findFavouriteRecord(uni) {
  return state.favourites.find(
    (f) => f.name.toLowerCase() === uni.name.toLowerCase() && (f.country || '').toLowerCase() === (uni.country || '').toLowerCase()
  );
}

async function toggleFavourite(uni) {
  const existing = findFavouriteRecord(uni);
  try {
    if (existing) {
      await api(`/api/favourites/${existing.id}`, { method: 'DELETE' });
      toast(`Removed ${uni.name} from saved`);
    } else {
      await api('/api/favourites', {
        method: 'POST',
        body: JSON.stringify({
          universityId: uni.id || '',
          name: uni.name,
          country: uni.country,
          city: uni.city,
          website: uni.website,
          type: uni.type,
          highlights: uni.highlights,
          courses: uni.courses
        })
      });
      toast(`Saved ${uni.name} to favourites`);
    }
    await loadFavourites();
  } catch (err) {
    toast(err.message);
  }
}

function prefillApplication(uni, chosenCourse = '') {
  $('uniName').value = uni.name || '';
  $('uniCountry').value = uni.country || '';
  $('uniCity').value = uni.city || '';
  $('uniWebsite').value = uni.website || '';
  if (chosenCourse) $('uniCourse').value = chosenCourse;
  closeModal();
  navigate('applications');
  toast(chosenCourse ? `Selected ${chosenCourse} at ${uni.name}` : `Pre-filled ${uni.name}. Enter your course and save.`);
}

async function trackRecentlyViewed(uni) {
  if (state.user?.role !== 'student' || !uni?.name) return;
  try {
    await api('/api/profile/recently-viewed', {
      method: 'POST',
      body: JSON.stringify({
        id: uni.id || '',
        name: uni.name,
        country: uni.country || '',
        city: uni.city || '',
        type: uni.type || '',
        website: uni.website || '',
        highlights: uni.highlights || '',
        courses: uni.courses || []
      })
    });
  } catch {
    // non-fatal
  }
}

function isComparing(uni) {
  return state.compareList.some(
    (x) =>
      String(x.name || '').toLowerCase() === String(uni?.name || '').toLowerCase() &&
      String(x.country || '').toLowerCase() === String(uni?.country || '').toLowerCase()
  );
}

function syncCompareCounts() {
  const n = state.compareList.length;
  if ($('compareNavCount')) $('compareNavCount').textContent = n;
  if ($('uniCompareCount')) $('uniCompareCount').textContent = n;
  if ($('compareBarCount')) $('compareBarCount').textContent = n;
  if ($('compareBar')) $('compareBar').classList.toggle('hide', n === 0);
}

function toggleCompare(uni) {
  if (!uni || !uni.name) return;
  const idx = state.compareList.findIndex(
    (x) =>
      String(x.name || '').toLowerCase() === uni.name.toLowerCase() &&
      String(x.country || '').toLowerCase() === String(uni.country || '').toLowerCase()
  );
  if (idx >= 0) {
    state.compareList.splice(idx, 1);
    toast(`Removed ${uni.name} from comparison`);
  } else {
    if (state.compareList.length >= 4) {
      toast('Compare limit is 4 universities. Remove one first.');
      return;
    }
    state.compareList.push(uni);
    toast(`Added ${uni.name} to comparison (${state.compareList.length}/4)`);
  }
  try {
    localStorage.setItem('edutrack_compare', JSON.stringify(state.compareList));
  } catch {}
  syncCompareCounts();
  if (!$('page-universities').classList.contains('hide')) renderUniversitiesGrid();
  if (!$('page-favourites').classList.contains('hide')) renderFavourites();
  if (!$('page-compare').classList.contains('hide')) renderComparePage();
}

function clearCompare() {
  state.compareList = [];
  try {
    localStorage.setItem('edutrack_compare', '[]');
  } catch {}
  syncCompareCounts();
  if (!$('page-universities').classList.contains('hide')) renderUniversitiesGrid();
  if (!$('page-favourites').classList.contains('hide')) renderFavourites();
  if (!$('page-compare').classList.contains('hide')) renderComparePage();
}
$('clearCompareBtn').onclick = clearCompare;
$('clearCompareTopBtn').onclick = clearCompare;

async function renderComparePage() {
  const box = $('compareTableWrap');
  if (state.compareList.length < 2) {
    box.innerHTML =
      '<div class="empty">Select at least 2 universities (up to 4) using "+ Compare" in Universities or Saved to compare side-by-side.</div>';
    return;
  }
  box.innerHTML = '<div class="empty">Building comparison…</div>';
  try {
    const res = await api('/api/universities/compare', {
      method: 'POST',
      body: JSON.stringify({ universities: state.compareList })
    });
    const items = res.items || state.compareList;
    const rows = [
      { label: 'Location', render: (u) => esc([u.city, u.state, u.country].filter(Boolean).join(', ') || 'International') },
      { label: 'Institution Type', render: (u) => esc(u.type || 'University') },
      { label: 'Source & Verified', render: (u) => `${esc(u.source || 'Directory')} (${esc(u.lastVerifiedAt || '2026-12')})` },
      {
        label: 'Courses / Programs',
        render: (u) => `<div class="tag-list">${(u.courses || []).slice(0, 5).map((c) => `<span class="tag">${esc(c)}</span>`).join('')}</div>`
      },
      { label: 'Tuition Policy', render: (u) => `<b>${esc(u.tuitionTier || '')}</b><br><small style="color:var(--muted)">${esc(u.tuitionNote || '')}</small>` },
      { label: 'Eligibility', render: (u) => esc(u.eligibilityNote || 'Check official website') },
      { label: 'Scholarships', render: (u) => esc(u.scholarshipNote || 'Check financial aid portal') },
      { label: 'Deadlines', render: (u) => esc(u.deadlineNote || 'Check official admissions portal') },
      {
        label: 'Official Site',
        render: (u) => {
          const url = safeUrl(u.website);
          return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Official website ↗</a>` : 'Not listed';
        }
      },
      {
        label: 'Actions',
        render: (_u, idx) => `
          <div class="row-actions">
            <button type="button" class="primary small cmp-apply-btn" data-idx="${idx}">+ Apply</button>
            <button type="button" class="danger-btn cmp-remove-btn" data-idx="${idx}">Remove</button>
          </div>`
      }
    ];

    box.innerHTML = `
      <table class="data-table compare-table">
        <thead>
          <tr>
            <th>Attribute</th>
            ${items.map((u) => `<th>${esc(u.name)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${rows
            .map(
              (row) => `<tr>
                <td>${esc(row.label)}</td>
                ${items.map((u, i) => `<td>${row.render(u, i)}</td>`).join('')}
              </tr>`
            )
            .join('')}
        </tbody>
      </table>`;

    box.querySelectorAll('.cmp-apply-btn').forEach((btn) => {
      btn.onclick = () => prefillApplication(items[Number(btn.dataset.idx)]);
    });
    box.querySelectorAll('.cmp-remove-btn').forEach((btn) => {
      btn.onclick = () => toggleCompare(items[Number(btn.dataset.idx)]);
    });
  } catch (err) {
    box.innerHTML = `<div class="empty">${esc(err.message)}</div>`;
  }
}

function openUniversityDetailsModal(uni) {
  trackRecentlyViewed(uni);
  const saved = !!findFavouriteRecord(uni);
  const comparing = isComparing(uni);
  const url = safeUrl(uni.website);
  const courses = Array.isArray(uni.courses) && uni.courses.length ? uni.courses : ['Undergraduate & Postgraduate Programmes'];
  const locText = [uni.city, uni.state, uni.country].filter(Boolean).join(', ') || 'International';

  openModal({
    eyebrow: `${uni.country || 'INTERNATIONAL'} · ${uni.type || 'UNIVERSITY'}`,
    title: uni.name,
    bodyHtml: `
      <p style="color:var(--ink-soft);margin-top:0;line-height:1.6">${esc(uni.highlights || 'International higher-education institution.')}</p>
      <div class="account-meta" style="margin-bottom:14px">
        <div><small>Location</small><b>${esc(locText)}</b></div>
        <div><small>Official Website</small><b>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Visit website ↗</a>` : 'Not listed'}</b></div>
        <div><small>Tuition Policy</small><b>${esc(uni.tuitionTier || 'Verify on Official Website')}</b></div>
        <div><small>Directory Source</small><b>${esc(uni.source || 'Directory')} (${esc(uni.lastVerifiedAt || '2026-12')})</b></div>
      </div>
      <div style="font-size:12px;color:var(--ink-soft);line-height:1.6;margin-bottom:14px">
        <div><b>Tuition Guidance:</b> ${esc(uni.tuitionNote || 'Check official website.')}</div>
        <div><b>Eligibility:</b> ${esc(uni.eligibilityNote || 'Check official website.')}</div>
        <div><b>Scholarships:</b> ${esc(uni.scholarshipNote || 'Check EduTrack Scholarships & university portal.')}</div>
        <div><b>Deadlines:</b> ${esc(uni.deadlineNote || 'Verify on official portal.')}</div>
      </div>
      <label>Available Courses &amp; Programmes (click one to apply)</label>
      <div class="tag-list" style="margin-top:8px;margin-bottom:18px">
        ${courses
          .map(
            (c) => `<button type="button" class="ghost-btn small modal-course-btn" data-course="${esc(c)}">${esc(c)} →</button>`
          )
          .join('')}
      </div>
      <div class="form-actions">
        <button type="button" id="modalApplyBtn" class="primary">Apply to this university</button>
        <button type="button" id="modalFavBtn" class="fav-btn ${saved ? 'saved' : ''}">${saved ? '★ Saved' : '☆ Save'}</button>
        <button type="button" id="modalCompareBtn" class="fav-btn ${comparing ? 'comparing' : ''}">${comparing ? '✓ Comparing' : '+ Compare'}</button>
      </div>`
  });

  $('modalApplyBtn').onclick = () => prefillApplication(uni);
  $('modalFavBtn').onclick = async () => {
    await toggleFavourite(uni);
    openUniversityDetailsModal(uni);
  };
  $('modalCompareBtn').onclick = () => {
    toggleCompare(uni);
    openUniversityDetailsModal(uni);
  };
  $('modalBody')
    .querySelectorAll('.modal-course-btn')
    .forEach((btn) => {
      btn.onclick = () => prefillApplication(uni, btn.dataset.course);
    });
}

function universityCardHtml(uni, index, isFavList = false) {
  const saved = !!findFavouriteRecord(uni);
  const comparing = isComparing(uni);
  const url = safeUrl(uni.website);
  const courses = (uni.courses || []).slice(0, 3);
  const loc = [uni.city, uni.state, uni.country].filter(Boolean).join(', ');

  return `
    <article class="uni-card" data-uni-idx="${index}">
      <div class="uni-card-top">
        <div>
          <h3>${esc(uni.name)}</h3>
          <div class="uni-meta">${esc(loc || uni.country)}${uni.type ? ` · ${esc(uni.type)}` : ''}</div>
        </div>
        <div class="row-actions">
          <button type="button" class="fav-btn ${comparing ? 'comparing' : ''} uni-compare-btn" data-idx="${index}">${comparing ? '✓ Compare' : '+ Compare'}</button>
          <button type="button" class="fav-btn ${saved ? 'saved' : ''} uni-fav-btn" data-idx="${index}">${saved ? '★ Saved' : '☆ Save'}</button>
        </div>
      </div>
      <p class="uni-desc">${esc(uni.highlights || '')}</p>
      <div class="tag-list">
        ${courses.map((c) => `<span class="tag">${esc(c)}</span>`).join('')}
        ${uni.tuitionTier ? `<span class="tag">${esc(uni.tuitionTier)}</span>` : ''}
      </div>
      <div class="uni-card-foot">
        <div>${url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">Official website ↗</a>` : '<span class="uni-meta">No website listed</span>'}</div>
        <div class="row-actions">
          <button type="button" class="ghost-btn small uni-details-btn" data-idx="${index}">Details</button>
          <button type="button" class="primary uni-apply-btn" style="padding:7px 12px;font-size:12px" data-idx="${index}">Apply</button>
          ${isFavList ? `<button type="button" class="danger-btn fav-remove-btn" data-id="${esc(uni.id)}">Remove</button>` : ''}
        </div>
      </div>
    </article>`;
}

function renderUniversitiesGrid() {
  const box = $('directoryResults');
  if (!state.universities.length) {
    box.innerHTML = '<div class="empty" style="grid-column:1/-1">No matching universities found. Try another keyword or country.</div>';
    return;
  }
  box.innerHTML = state.universities.map((u, i) => universityCardHtml(u, i, false)).join('');
  bindUniversityCardEvents(box, state.universities);
}

function renderFavourites() {
  const box = $('favouritesList');
  if (!state.favourites.length) {
    box.innerHTML = '<div class="empty" style="grid-column:1/-1">You have not saved any universities yet. Explore Universities and click ☆ Save.</div>';
    return;
  }
  box.innerHTML = state.favourites.map((u, i) => universityCardHtml(u, i, true)).join('');
  bindUniversityCardEvents(box, state.favourites);
  box.querySelectorAll('.fav-remove-btn').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/favourites/${btn.dataset.id}`, { method: 'DELETE' });
        toast('Removed from saved universities');
        await loadFavourites();
      } catch (err) {
        toast(err.message);
      }
    };
  });
}

function bindUniversityCardEvents(container, list) {
  container.querySelectorAll('.uni-compare-btn').forEach((btn) => {
    btn.onclick = () => toggleCompare(list[Number(btn.dataset.idx)]);
  });
  container.querySelectorAll('.uni-fav-btn').forEach((btn) => {
    btn.onclick = () => toggleFavourite(list[Number(btn.dataset.idx)]);
  });
  container.querySelectorAll('.uni-details-btn').forEach((btn) => {
    btn.onclick = () => openUniversityDetailsModal(list[Number(btn.dataset.idx)]);
  });
  container.querySelectorAll('.uni-apply-btn').forEach((btn) => {
    btn.onclick = () => prefillApplication(list[Number(btn.dataset.idx)]);
  });
}

async function searchDirectory() {
  const q = $('directorySearch').value.trim();
  const country = $('directoryCountry').value;
  const cityOrState = $('directoryStateCity').value.trim();
  const type = $('directoryType').value;
  const course = $('directoryCourse').value.trim();
  const tuitionTier = $('directoryTuitionTier').value;
  $('directoryStatus').textContent = 'Searching global institutions & universities…';
  try {
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (country && country !== 'all') params.set('country', country);
    if (cityOrState) params.set('city', cityOrState);
    if (type && type !== 'all') params.set('type', type);
    if (course) params.set('course', course);
    if (tuitionTier && tuitionTier !== 'all') params.set('tuitionTier', tuitionTier);
    const data = await api(`/api/universities?${params.toString()}`);
    if (!state.countriesLoaded && Array.isArray(data.countries)) {
      const sel = $('directoryCountry');
      sel.innerHTML = '<option value="all">All countries</option>' + data.countries.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
      sel.value = country || 'all';
      state.countriesLoaded = true;
    }
    state.universities = data.universities || [];
    $('directoryStatus').textContent = `Showing ${state.universities.length} ${state.universities.length === 1 ? 'institution' : 'institutions'}${country !== 'all' ? ` in ${country}` : ''}`;
    renderUniversitiesGrid();
  } catch (err) {
    $('directoryStatus').textContent = err.message;
  }
}

$('searchBtn').onclick = searchDirectory;
$('directoryCountry').onchange = searchDirectory;
$('directoryType').onchange = searchDirectory;
$('directoryTuitionTier').onchange = searchDirectory;
$('directorySearch').onkeydown = (e) => {
  if (e.key === 'Enter') searchDirectory();
};
$('directoryStateCity').onkeydown = (e) => {
  if (e.key === 'Enter') searchDirectory();
};
$('directoryCourse').onkeydown = (e) => {
  if (e.key === 'Enter') searchDirectory();
};
$('clearUniBtn').onclick = () => {
  $('directorySearch').value = '';
  $('directoryCountry').value = 'all';
  $('directoryStateCity').value = '';
  $('directoryType').value = 'all';
  $('directoryCourse').value = '';
  $('directoryTuitionTier').value = 'all';
  searchDirectory();
};

// AI Assistant
function updateAssistantBanner() {
  const notice = $('aiNotice');
  const pill = $('aiStatusPill');
  if (!state.config.geminiEnabled) {
    pill.textContent = '⚠ GEMINI KEY MISSING';
    notice.classList.remove('hide');
    notice.innerHTML = '<b>Gemini API key is not configured:</b> Add <code>GEMINI_API_KEY</code> to your <code>.env</code> file and restart the server to enable AI responses.';
  } else {
    pill.textContent = '✧ GEMINI AI READY';
    notice.classList.add('hide');
    notice.textContent = '';
  }
}

function formatAiMessage(text) {
  const lines = String(text || '').split(/\r?\n/);
  const html = [];
  let inList = false;

  const formatInline = (line) =>
    esc(line)
      .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
      .replace(/`([^`]+)`/g, '<code>$1</code>');

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const bulletMatch = trimmed.match(/^[-*•]\s+(.+)$/);
    const headingMatch = trimmed.match(/^#{1,4}\s+(.+)$/);

    if (bulletMatch) {
      if (!inList) {
        html.push('<ul>');
        inList = true;
      }
      html.push(`<li>${formatInline(bulletMatch[1])}</li>`);
    } else {
      if (inList) {
        html.push('</ul>');
        inList = false;
      }
      if (headingMatch) {
        html.push(`<div style="font-weight:800;margin:8px 0 4px;color:var(--ink)">${formatInline(headingMatch[1])}</div>`);
      } else if (trimmed === '') {
        html.push('<div style="height:6px"></div>');
      } else {
        html.push(`<div>${formatInline(rawLine)}</div>`);
      }
    }
  }
  if (inList) html.push('</ul>');
  return html.join('');
}

function appendBubble(text, role, isError = false, rawHtml = null) {
  $('chatWelcome').classList.add('hide');
  const div = document.createElement('div');
  div.className = `bubble ${role === 'user' ? 'me' : 'ai'}${isError ? ' error' : ''}`;
  if (rawHtml !== null) {
    div.innerHTML = rawHtml;
  } else if (role === 'user') {
    div.textContent = text;
  } else {
    div.innerHTML = formatAiMessage(text);
  }
  $('messages').appendChild(div);
  div.scrollIntoView({ block: 'nearest' });
  return div;
}

let chatAbort = null;

$('chatForm').onsubmit = async (e) => {
  e.preventDefault();
  const message = $('chatInput').value.trim();
  if (!message) return;

  if (chatAbort) chatAbort.abort();
  chatAbort = new AbortController();
  const timeoutId = setTimeout(() => chatAbort?.abort(), 30000);

  $('chatInput').value = '';
  $('chatSendBtn').disabled = true;
  appendBubble(message, 'user');
  const waitingBubble = appendBubble(
    '',
    'assistant',
    false,
    '<span class="typing-dots"><span></span><span></span><span></span></span>'
  );

  try {
    const data = await api('/api/chat', {
      method: 'POST',
      signal: chatAbort.signal,
      body: JSON.stringify({
        message,
        history: state.chatHistory.slice(-6)
      })
    });
    waitingBubble.innerHTML = formatAiMessage(data.answer);
    state.chatHistory.push({ role: 'user', text: message });
    state.chatHistory.push({ role: 'assistant', text: data.answer });
  } catch (err) {
    waitingBubble.classList.add('error');
    waitingBubble.textContent = err.name === 'AbortError' ? 'Request cancelled or timed out. Please try again.' : err.message;
  } finally {
    clearTimeout(timeoutId);
    chatAbort = null;
    $('chatSendBtn').disabled = false;
  }
};

document.querySelectorAll('[data-prompt]').forEach((btn) => {
  btn.onclick = () => {
    $('chatInput').value = btn.dataset.prompt;
    $('chatForm').requestSubmit();
  };
});

$('clearChatBtn').onclick = () => {
  if (chatAbort) {
    chatAbort.abort();
    chatAbort = null;
  }
  $('chatSendBtn').disabled = false;
  state.chatHistory = [];
  $('messages').innerHTML = '';
  $('chatWelcome').classList.remove('hide');
};

// Module 7: 7-Tool Gemini AI Suite Controls
function switchAiTab(tabName) {
  document.querySelectorAll('[data-ai-tab]').forEach((b) => b.classList.toggle('active', b.dataset.aiTab === tabName));
  const map = {
    chat: 'aiPanelChat',
    career: 'aiPanelCareer',
    uni: 'aiPanelUni',
    resume: 'aiPanelResume',
    scholarship: 'aiPanelScholarship',
    roadmap: 'aiPanelRoadmap',
    profile: 'aiPanelProfile'
  };
  Object.entries(map).forEach(([k, id]) => {
    const el = $(id);
    if (el) el.classList.toggle('hide', k !== tabName);
  });
  $('clearChatBtn').classList.toggle('hide', tabName !== 'chat');
  if (tabName === 'resume') syncAiResumeDocSelect();
}

document.querySelectorAll('[data-ai-tab]').forEach((btn) => {
  btn.onclick = () => {
    playUiSound('click');
    switchAiTab(btn.dataset.aiTab);
  };
});

$('schMatchAiBtn').onclick = () => {
  navigate('assistant');
  switchAiTab('scholarship');
};

function syncAiResumeDocSelect() {
  const sel = $('aiResumeDocSelect');
  if (!sel) return;
  const current = sel.value;
  const supported = (state.documents || []).filter((d) => ['.pdf', '.txt', '.png', '.jpg', '.jpeg'].includes(d.ext));
  sel.innerHTML =
    '<option value="">Paste text below instead…</option>' +
    supported.map((d) => `<option value="${esc(d.id)}">${esc(d.title)} (${esc(d.originalName)})</option>`).join('');
  if (current) sel.value = current;
}

function renderAiLoading(container, label = 'EduTrack AI is analyzing your profile…') {
  container.innerHTML = `<div class="ai-result-card"><span class="typing-dots"><span></span><span></span><span></span></span> <span style="margin-left:8px;color:var(--muted)">${esc(label)}</span></div>`;
}

function renderAiErrorBox(container, message) {
  container.innerHTML = `<div class="ai-result-card" style="border-color:rgba(239,68,68,0.45);color:var(--danger-text)">${esc(message)}</div>`;
}

$('aiCareerBtn').onclick = async () => {
  const btn = $('aiCareerBtn');
  const out = $('aiCareerOut');
  btn.disabled = true;
  renderAiLoading(out, 'Generating personalized career guidance…');
  try {
    const res = await api('/api/ai/career-counsellor', {
      method: 'POST',
      body: JSON.stringify({
        workPreference: $('aiCareerWorkPref').value,
        focus: $('aiCareerFocus').value.trim()
      })
    });
    const d = res.result || {};
    out.innerHTML = `
      ${d.summary ? `<div class="ai-result-card"><b>Counselor Synthesis</b><p class="sub" style="margin-top:6px">${esc(d.summary)}</p></div>` : ''}
      ${(d.recommendedPaths || [])
        .map(
          (p) => `
        <div class="ai-result-card">
          <div class="row-meta-chips" style="margin-top:0;justify-content:space-between">
            <b>${esc(p.title)}</b>
            ${p.fitScore ? `<span class="pill-tag">${esc(p.fitScore)}% fit</span>` : ''}
          </div>
          <p class="sub" style="margin-top:6px">${esc(p.fitReason)}</p>
          <div class="tags" style="margin-top:8px">
            ${(p.suitableDegrees || []).map((deg) => `<span class="tag">🎓 ${esc(deg)}</span>`).join('')}
            ${(p.keySkillsToBuild || []).map((sk) => `<span class="tag">${esc(sk)}</span>`).join('')}
          </div>
          ${p.targetRoles?.length ? `<small style="color:var(--muted)">Target roles: ${esc(p.targetRoles.join(', '))}</small>` : ''}
        </div>`
        )
        .join('')}
      ${
        d.nextSteps?.length
          ? `<div class="ai-result-card"><b>Recommended Next Steps</b><ul>${d.nextSteps.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>`
          : ''
      }`;
    playUiSound('success');
  } catch (err) {
    playUiSound('error');
    renderAiErrorBox(out, err.message);
  } finally {
    btn.disabled = false;
  }
};

$('aiUniBtn').onclick = async () => {
  const btn = $('aiUniBtn');
  const out = $('aiUniOut');
  btn.disabled = true;
  renderAiLoading(out, 'Evaluating global university matches…');
  try {
    const res = await api('/api/ai/university-recommend', {
      method: 'POST',
      body: JSON.stringify({
        country: $('aiUniCountry').value.trim(),
        course: $('aiUniCourse').value.trim(),
        budgetNote: $('aiUniBudget').value.trim()
      })
    });
    const d = res.result || {};
    out.innerHTML = `
      ${d.strategyNote ? `<div class="ai-result-card"><b>Shortlist Strategy</b><p class="sub" style="margin-top:6px">${esc(d.strategyNote)}</p></div>` : ''}
      ${(d.recommendations || [])
        .map((u, idx) => {
          const url = safeUrl(u.website);
          return `
          <div class="ai-result-card">
            <div class="row-meta-chips" style="margin-top:0;justify-content:space-between">
              <b>${esc(u.name)}</b>
              <span class="pill-tag">${esc(u.matchTier || 'Target')}</span>
            </div>
            <small style="color:var(--muted)">${esc([u.city, u.country].filter(Boolean).join(', '))}${u.suggestedProgramme ? ` · ${esc(u.suggestedProgramme)}` : ''}</small>
            <p class="sub" style="margin-top:6px">${esc(u.fitReason)}</p>
            <div class="row-actions" style="margin-top:8px">
              <button type="button" class="primary small ai-uni-apply-btn" data-idx="${idx}">+ Track Application</button>
              ${url ? `<a class="ghost-btn small" style="text-decoration:none" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Official Site ↗</a>` : ''}
            </div>
          </div>`;
        })
        .join('')}`;
    out.querySelectorAll('.ai-uni-apply-btn').forEach((b) => {
      b.onclick = () => {
        const rec = (d.recommendations || [])[Number(b.dataset.idx)];
        if (rec) prefillApplication({ name: rec.name, country: rec.country, city: rec.city, website: rec.website, courses: [rec.suggestedProgramme] });
      };
    });
    playUiSound('success');
  } catch (err) {
    playUiSound('error');
    renderAiErrorBox(out, err.message);
  } finally {
    btn.disabled = false;
  }
};

$('aiResumeBtn').onclick = async () => {
  const btn = $('aiResumeBtn');
  const out = $('aiResumeOut');
  btn.disabled = true;
  renderAiLoading(out, 'Scanning resume content and calculating readiness score…');
  try {
    const res = await api('/api/ai/resume-analyze', {
      method: 'POST',
      body: JSON.stringify({
        documentId: $('aiResumeDocSelect').value,
        targetRole: $('aiResumeRole').value.trim(),
        resumeText: $('aiResumeText').value.trim()
      })
    });
    const d = res.result || {};
    out.innerHTML = `
      ${
        d.overallScore !== null && d.overallScore !== undefined
          ? `<div class="ai-score-banner">
              <div class="ai-score-num">${esc(d.overallScore)}</div>
              <div><b>Resume Readiness Score (${esc(res.source || 'Uploaded Resume')})</b><p class="sub" style="margin:4px 0 0">${esc(d.scoreExplanation)}</p></div>
            </div>`
          : `<div class="ai-result-card"><p class="sub">${esc(d.scoreExplanation || '')}</p></div>`
      }
      <div class="charts-grid">
        <div class="ai-result-card"><b>Strengths</b><ul>${(d.strengths || []).map((s) => `<li>${esc(s)}</li>`).join('') || '<li>Review feedback below</li>'}</ul></div>
        <div class="ai-result-card"><b>Missing Skills &amp; Gaps</b><ul>${(d.missingSkills || []).map((s) => `<li>${esc(s)}</li>`).join('') || '<li>No major skill gaps noted</li>'}</ul></div>
      </div>
      ${
        d.sectionFeedback?.length
          ? `<div class="ai-result-card"><b>Section-by-Section Feedback</b><ul>${d.sectionFeedback.map((s) => `<li><b>${esc(s.section)}:</b> ${esc(s.advice)}</li>`).join('')}</ul></div>`
          : ''
      }
      ${
        d.actionItems?.length
          ? `<div class="ai-result-card"><b>Priority Action Items</b><ul>${d.actionItems.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>`
          : ''
      }`;
    playUiSound('success');
  } catch (err) {
    playUiSound('error');
    renderAiErrorBox(out, err.message);
  } finally {
    btn.disabled = false;
  }
};

$('aiSchBtn').onclick = async () => {
  const btn = $('aiSchBtn');
  const out = $('aiSchOut');
  btn.disabled = true;
  renderAiLoading(out, 'Matching your profile against verified scholarships…');
  try {
    const res = await api('/api/ai/scholarship-match', {
      method: 'POST',
      body: JSON.stringify({ needNote: $('aiSchNeedNote').value.trim() })
    });
    const d = res.result || {};
    out.innerHTML = `
      ${d.overview ? `<div class="ai-result-card"><b>Eligibility Outlook</b><p class="sub" style="margin-top:6px">${esc(d.overview)}</p></div>` : ''}
      ${(d.matches || [])
        .map((m) => {
          const s = m.scholarship || {};
          const url = safeUrl(s.officialUrl);
          return `
          <div class="ai-result-card">
            <div class="row-meta-chips" style="margin-top:0;justify-content:space-between">
              <b>${esc(s.title || m.id)}</b>
              <span class="pill-tag">${esc(m.fitLevel || 'Eligible')}</span>
            </div>
            <small style="color:var(--muted)">${esc(s.category || '')} · ${esc(s.country || '')} · Verified: ${esc(s.lastVerifiedAt || '2026-12-14')}</small>
            <p class="sub" style="margin-top:6px">${esc(m.whyEligible)}</p>
            ${m.missingOrWatchouts ? `<small style="color:var(--accent-link);display:block;margin-top:4px">Watchout: ${esc(m.missingOrWatchouts)}</small>` : ''}
            ${url ? `<div class="row-actions" style="margin-top:8px"><a class="ghost-btn small" style="text-decoration:none" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Official Portal ↗</a></div>` : ''}
          </div>`;
        })
        .join('')}`;
    playUiSound('success');
  } catch (err) {
    playUiSound('error');
    renderAiErrorBox(out, err.message);
  } finally {
    btn.disabled = false;
  }
};

$('aiRoadBtn').onclick = async () => {
  const btn = $('aiRoadBtn');
  const out = $('aiRoadOut');
  btn.disabled = true;
  renderAiLoading(out, 'Designing phased skill and certification milestones…');
  try {
    const res = await api('/api/ai/roadmap', {
      method: 'POST',
      body: JSON.stringify({
        goal: $('aiRoadGoal').value.trim(),
        timeframe: $('aiRoadTimeframe').value
      })
    });
    const d = res.result || {};
    out.innerHTML = `
      <div class="ai-result-card"><b>${esc(d.roadmapTitle || 'Career Roadmap')}</b><p class="sub" style="margin-top:6px">${esc(d.summary || '')}</p></div>
      ${(d.milestones || [])
        .map(
          (m) => `
        <div class="ai-result-card">
          <div class="row-meta-chips" style="margin-top:0;justify-content:space-between">
            <b>${esc(m.phase)}</b>
            <span class="pill-tag">${esc(m.timeline)}</span>
          </div>
          <p class="sub" style="margin-top:6px">${esc(m.focus)}</p>
          <div class="tags" style="margin-top:8px">
            ${(m.skills || []).map((x) => `<span class="tag">${esc(x)}</span>`).join('')}
            ${(m.certifications || []).map((x) => `<span class="tag">✓ ${esc(x)}</span>`).join('')}
          </div>
          ${m.projects?.length ? `<small style="color:var(--muted);display:block;margin-top:6px"><b>Projects:</b> ${esc(m.projects.join(' · '))}</small>` : ''}
          ${m.deliverables?.length ? `<small style="color:var(--muted);display:block;margin-top:3px"><b>Checkpoints:</b> ${esc(m.deliverables.join(' · '))}</small>` : ''}
        </div>`
        )
        .join('')}`;
    playUiSound('success');
  } catch (err) {
    playUiSound('error');
    renderAiErrorBox(out, err.message);
  } finally {
    btn.disabled = false;
  }
};

$('aiProfAnalyzeBtn').onclick = async () => {
  const btn = $('aiProfAnalyzeBtn');
  const out = $('aiProfAnalyzeOut');
  btn.disabled = true;
  renderAiLoading(out, 'Auditing profile, applications, and uploaded documents…');
  try {
    const res = await api('/api/ai/profile-analyze', { method: 'POST', body: '{}' });
    const d = res.result || {};
    out.innerHTML = `
      ${
        d.readinessScore !== null && d.readinessScore !== undefined
          ? `<div class="ai-score-banner">
              <div class="ai-score-num">${esc(d.readinessScore)}</div>
              <div><b>Overall Admission Readiness Score</b><p class="sub" style="margin:4px 0 0">${esc(d.readinessSummary)}</p></div>
            </div>`
          : `<div class="ai-result-card"><p class="sub">${esc(d.readinessSummary || '')}</p></div>`
      }
      <div class="charts-grid">
        <div class="ai-result-card"><b>Academic Strengths</b><ul>${(d.academicStrengths || []).map((s) => `<li>${esc(s)}</li>`).join('') || '<li>Keep building projects & scores</li>'}</ul></div>
        <div class="ai-result-card"><b>Improvement Areas</b><ul>${(d.improvementAreas || []).map((s) => `<li>${esc(s)}</li>`).join('') || '<li>No gaps detected</li>'}</ul></div>
      </div>
      ${
        d.priorityActions?.length
          ? `<div class="ai-result-card"><b>Next High-Impact Actions</b><ul>${d.priorityActions.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>`
          : ''
      }
      ${
        d.facultyTalkPoints?.length
          ? `<div class="ai-result-card"><b>Topics to Discuss with Your Faculty Mentor</b><ul>${d.facultyTalkPoints.map((s) => `<li>${esc(s)}</li>`).join('')}</ul></div>`
          : ''
      }`;
    playUiSound('success');
  } catch (err) {
    playUiSound('error');
    renderAiErrorBox(out, err.message);
  } finally {
    btn.disabled = false;
  }
};

// Profile & Account Settings
function loadProfileForm() {
  const u = state.user;
  if (!u) return;
  $('profName').value = u.name || '';
  $('profPhone').value = u.phone || '';
  $('profCountry').value = u.residenceCountry || '';
  $('profInstLabel').textContent =
    u.role === 'teacher'
      ? 'Which college or institution are you associated with?'
      : u.role === 'student'
        ? 'Which college or institution have you studied at?'
        : 'College / Institution';
  profileInstAC.setSelected(
    u.institutionDetails || (u.institution ? { id: u.institutionId || '', name: u.institution, type: 'Institution' } : null)
  );
  profileInstAC.setDisabled(u.role === 'admin' || u.role === 'superadmin');
  $('profDegree').value = u.targetDegree || '';
  $('profField').value = u.targetField || '';
  $('profGpa').value = u.gpa || '';
  $('profBudget').value = u.budgetRange || '';
  $('profPrefCountries').value = u.preferredCountries || '';
  $('profSkills').value = Array.isArray(u.skills) ? u.skills.join(', ') : '';
  $('profInterests').value = Array.isArray(u.interests) ? u.interests.join(', ') : '';
  $('profAchievements').value = Array.isArray(u.achievements) ? u.achievements.join(', ') : '';
  $('profCareerGoals').value = u.careerGoals || '';
  renderEduHistoryEditor(Array.isArray(u.educationHistory) ? u.educationHistory : []);
  $('profBio').value = u.bio || '';
  $('studentReportActions').classList.toggle('hide', u.role !== 'student');

  $('acctEmail').textContent = u.email || '—';
  $('acctRole').textContent = roleLabel(u.role);
  $('acctVerified').textContent = u.verified ? 'Verified' : 'Pending';
  $('acctProvider').textContent = u.provider === 'google' ? 'Google Sign-In' : 'Email & Password';

  const hasPw = !!u.hasPassword;
  $('currentPwGroup').classList.toggle('hide', !hasPw);
  $('currentPassword').required = hasPw;
  $('pwCardTitle').textContent = hasPw ? 'Change password' : 'Set an account password';
  $('pwCardDesc').textContent = hasPw
    ? 'Update your account password. Requires uppercase, lowercase, number, and 8+ characters.'
    : 'You signed in with Google. Optionally set a password so you can also sign in with email.';
}

function parseCsvTags(val) {
  return String(val || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function eduRowHtml(item = {}) {
  return `<div class="edu-row">
    <input class="edu-level" placeholder="Level (e.g. B.Tech / 12th)" value="${esc(item.level || '')}">
    <input class="edu-inst" placeholder="School / College name" value="${esc(item.institution || '')}">
    <input class="edu-field" placeholder="Stream / Major" value="${esc(item.field || '')}">
    <input class="edu-year" placeholder="Year" value="${esc(item.year || '')}">
    <input class="edu-score" placeholder="GPA / %" value="${esc(item.score || '')}">
    <button type="button" class="danger-btn edu-del-btn" title="Remove">✕</button>
  </div>`;
}

function renderEduHistoryEditor(items) {
  const box = $('eduHistoryList');
  if (!box) return;
  box.innerHTML = (items.length ? items : [{}]).map((item) => eduRowHtml(item)).join('');
  box.querySelectorAll('.edu-del-btn').forEach((btn) => {
    btn.onclick = () => btn.closest('.edu-row')?.remove();
  });
}

function collectEduHistoryEditor() {
  const rows = [];
  document.querySelectorAll('#eduHistoryList .edu-row').forEach((row) => {
    const level = row.querySelector('.edu-level')?.value.trim() || '';
    const institution = row.querySelector('.edu-inst')?.value.trim() || '';
    const field = row.querySelector('.edu-field')?.value.trim() || '';
    const year = row.querySelector('.edu-year')?.value.trim() || '';
    const score = row.querySelector('.edu-score')?.value.trim() || '';
    if (level || institution) rows.push({ level, institution, field, year, score });
  });
  return rows;
}

$('addEduRowBtn').onclick = () => {
  const box = $('eduHistoryList');
  box.insertAdjacentHTML('beforeend', eduRowHtml({}));
  box.querySelectorAll('.edu-del-btn').forEach((btn) => {
    btn.onclick = () => btn.closest('.edu-row')?.remove();
  });
};

$('profileForm').onsubmit = async (e) => {
  e.preventDefault();
  setMsg('profileMsg', 'Saving…');
  const selectedInst = profileInstAC.getSelected();
  try {
    const data = await api('/api/profile', {
      method: 'PATCH',
      body: JSON.stringify({
        name: $('profName').value.trim(),
        phone: $('profPhone').value.trim(),
        residenceCountry: $('profCountry').value.trim(),
        institutionData: selectedInst,
        targetDegree: $('profDegree').value,
        targetField: $('profField').value.trim(),
        gpa: $('profGpa').value.trim(),
        budgetRange: $('profBudget').value,
        preferredCountries: $('profPrefCountries').value.trim(),
        skills: parseCsvTags($('profSkills').value),
        interests: parseCsvTags($('profInterests').value),
        achievements: parseCsvTags($('profAchievements').value),
        careerGoals: $('profCareerGoals').value.trim(),
        educationHistory: collectEduHistoryEditor(),
        bio: $('profBio').value.trim()
      })
    });
    state.user = data.user;
    syncUserHeader();
    renderProfileCompletion(data.user.profileCompletion);
    setMsg('profileMsg', data.message, true);
    toast('Profile updated');
  } catch (err) {
    setMsg('profileMsg', err.message);
  }
};

$('passwordForm').onsubmit = async (e) => {
  e.preventDefault();
  const newPassword = $('newPassword').value;
  const confirm = $('confirmNewPassword').value;
  if (newPassword !== confirm) {
    setMsg('passwordMsg', 'New passwords do not match.');
    return;
  }
  setMsg('passwordMsg', 'Updating password…');
  try {
    const data = await api('/api/profile/password', {
      method: 'POST',
      body: JSON.stringify({
        currentPassword: $('currentPassword').value,
        newPassword
      })
    });
    $('passwordForm').reset();
    state.user.hasPassword = true;
    loadProfileForm();
    setMsg('passwordMsg', data.message, true);
    toast('Password updated');
  } catch (err) {
    setMsg('passwordMsg', err.message);
  }
};

// Student Document Vault (Module 5)
function docStatusClass(status) {
  if (status === 'Verified') return 'accepted';
  if (status === 'Needs Revision') return 'rejected';
  return 'under-review';
}

function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (n >= 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, Math.round(n / 1024))} KB`;
}

function syncDocAppOptions() {
  const sel = $('docAppSelect');
  if (!sel) return;
  const currentVal = sel.value;
  sel.innerHTML =
    '<option value="">General profile document</option>' +
    (state.apps || [])
      .map((a) => `<option value="${esc(a.id)}">${esc(a.university)} — ${esc(a.course)}</option>`)
      .join('');
  if (currentVal) sel.value = currentVal;
}

async function loadDocuments() {
  if (state.user?.role !== 'student') return;
  syncDocAppOptions();
  try {
    const data = await api('/api/documents');
    state.documents = data.documents || [];
    state.docMaxMb = data.maxUploadMb || 5;
    $('docPolicyInfo').textContent = `PDF, PNG, JPG, TXT, DOCX · Max ${state.docMaxMb} MB · Private Vault`;
    $('docNavCount').textContent = state.documents.length;
    renderDocumentsList();
  } catch (err) {
    toast(err.message);
  }
}

function renderDocumentsList() {
  const q = $('docSearch').value.trim().toLowerCase();
  const cat = $('docCatFilter').value;
  const st = $('docStatusFilter').value;

  let list = state.documents || [];
  if (cat !== 'all') list = list.filter((d) => d.category === cat);
  if (st !== 'all') list = list.filter((d) => (d.status || 'Pending') === st);
  if (q) {
    list = list.filter((d) =>
      [d.title, d.originalName, d.category, d.applicationLabel, d.notes]
        .filter(Boolean)
        .some((v) => v.toLowerCase().includes(q))
    );
  }

  $('docCount').textContent = `${list.length} ${list.length === 1 ? 'file' : 'files'}`;
  const box = $('docsList');
  if (!list.length) {
    box.className = 'list empty';
    box.textContent = state.documents.length ? 'No documents match your filter.' : 'No documents uploaded yet.';
    return;
  }

  box.className = 'list';
  box.innerHTML = list
    .map(
      (d) => `
      <div class="row">
        <div class="uni-icon">${esc((d.ext || '.DOC').replace('.', '').toUpperCase().slice(0, 3))}</div>
        <div class="row-info">
          <b>${esc(d.title)}</b>
          <small>${esc(d.category)} · ${esc(d.originalName)} (${esc(formatFileSize(d.sizeBytes))})${d.applicationLabel ? ` · Linked: ${esc(d.applicationLabel)}` : ''}</small>
          ${d.notes ? `<small style="color:var(--muted)">Note: ${esc(d.notes)}</small>` : ''}
          ${d.reviewerNotes ? `<small style="color:var(--accent-text)">Reviewer (${esc(d.reviewedByName || 'Faculty')}): ${esc(d.reviewerNotes)}</small>` : ''}
        </div>
        <div class="row-actions">
          <span class="status ${docStatusClass(d.status)}">${esc(d.status || 'Pending')}</span>
          ${d.previewSupported ? `<button type="button" class="ghost-btn small preview-doc-btn" data-id="${esc(d.id)}">Preview</button>` : ''}
          <a class="ghost-btn small" style="text-decoration:none" href="/api/documents/${esc(d.id)}/file" download="${esc(d.originalName)}">Download ↓</a>
          <button type="button" class="danger-btn del-doc-btn" data-id="${esc(d.id)}">Delete</button>
        </div>
      </div>`
    )
    .join('');

  box.querySelectorAll('.preview-doc-btn').forEach((btn) => {
    btn.onclick = () => {
      const doc = state.documents.find((x) => x.id === btn.dataset.id);
      if (doc) openDocumentPreviewModal(doc);
    };
  });

  box.querySelectorAll('.del-doc-btn').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Delete this document permanently from your private vault?')) return;
      try {
        await api(`/api/documents/${btn.dataset.id}`, { method: 'DELETE' });
        toast('Document removed');
        await loadDocuments();
      } catch (err) {
        toast(err.message);
      }
    };
  });
}

$('docSearch').oninput = renderDocumentsList;
$('docCatFilter').onchange = renderDocumentsList;
$('docStatusFilter').onchange = renderDocumentsList;

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file in browser.'));
    reader.readAsDataURL(file);
  });
}

$('docUploadForm').onsubmit = async (e) => {
  e.preventDefault();
  const file = $('docFileInput').files?.[0];
  if (!file) {
    setMsg('docUploadMsg', 'Please select a file to upload.');
    return;
  }
  const maxBytes = (state.docMaxMb || 5) * 1024 * 1024;
  if (file.size > maxBytes) {
    setMsg('docUploadMsg', `File exceeds the ${state.docMaxMb || 5} MB upload limit.`);
    return;
  }

  const btn = $('docUploadBtn');
  btn.disabled = true;
  setMsg('docUploadMsg', 'Validating and encrypting upload…');
  try {
    const contentBase64 = await readFileAsDataUrl(file);
    await api('/api/documents', {
      method: 'POST',
      body: JSON.stringify({
        title: $('docTitle').value.trim(),
        category: $('docCategory').value,
        applicationId: $('docAppSelect').value,
        notes: $('docNotes').value.trim(),
        fileName: file.name,
        mimeType: file.type,
        contentBase64
      })
    });
    $('docUploadForm').reset();
    playUiSound('success');
    setMsg('docUploadMsg', 'Document uploaded privately!', true);
    toast('Uploaded to private vault');
    await Promise.all([loadDocuments(), loadStudentOverview()]);
  } catch (err) {
    playUiSound('error');
    setMsg('docUploadMsg', err.message);
  } finally {
    btn.disabled = false;
  }
};

async function openDocumentPreviewModal(doc) {
  const ext = String(doc.ext || '').toLowerCase();
  const fileUrl = `/api/documents/${encodeURIComponent(doc.id)}/file?inline=1`;
  let previewHtml = `<p class="sub">Preview is unavailable for this format. Use Download below.</p>`;

  if (ext === '.png' || ext === '.jpg' || ext === '.jpeg') {
    previewHtml = `<img class="doc-preview-img" src="${fileUrl}" alt="${esc(doc.title)}">`;
  } else if (ext === '.pdf') {
    previewHtml = `<iframe class="doc-preview-frame" src="${fileUrl}" title="${esc(doc.title)}"></iframe>`;
  } else if (ext === '.txt') {
    try {
      const resp = await fetch(fileUrl);
      const txt = await resp.text();
      previewHtml = `<pre class="doc-preview-text">${esc(txt.slice(0, 25000))}</pre>`;
    } catch {
      previewHtml = `<p class="sub">Could not render text preview. Use Download below.</p>`;
    }
  }

  openModal({
    eyebrow: `${esc(doc.category)} · ${esc(doc.status || 'Pending')}`,
    title: doc.title,
    bodyHtml: `
      <div class="row-meta-chips" style="margin-bottom:12px">
        <span class="tag">${esc(doc.originalName)}</span>
        <span class="tag">${esc(formatFileSize(doc.sizeBytes))}</span>
        <span class="status ${docStatusClass(doc.status)}">${esc(doc.status || 'Pending')}</span>
      </div>
      ${previewHtml}
      <div class="form-actions" style="margin-top:14px">
        <a class="primary" style="text-decoration:none" href="/api/documents/${esc(doc.id)}/file" download="${esc(doc.originalName)}">Download Original File ↓</a>
        <button type="button" id="closeDocPreviewBtn" class="ghost-btn">Close</button>
      </div>`
  });
  $('closeDocPreviewBtn').onclick = closeModal;
}

// Teacher Dashboard
document.querySelectorAll('[data-staff-tab]').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('[data-staff-tab]').forEach((b) => b.classList.toggle('active', b === btn));
    const tab = btn.dataset.staffTab;
    $('staffApplicationsTab').classList.toggle('hide', tab !== 'applications');
    $('staffStudentsTab').classList.toggle('hide', tab !== 'students');
    $('staffDocumentsTab').classList.toggle('hide', tab !== 'documents');
    $('staffGuidanceTab').classList.toggle('hide', tab !== 'guidance');
  };
});

$('downloadCohortCsvBtn').onclick = () => {
  window.open('/api/faculty/export/cohort.csv', '_blank', 'noopener,noreferrer');
};

async function loadStaffDashboard() {
  try {
    const [students, apps, docsData, insights] = await Promise.all([
      api('/api/students'),
      api('/api/applications'),
      api('/api/documents').catch(() => ({ documents: [] })),
      api('/api/faculty/insights').catch(() => null)
    ]);
    state.staffStudents = students;
    state.staffApps = apps;
    state.staffDocs = docsData.documents || [];
    state.facultyInsights = insights;

    $('staffStudentCount').textContent = students.length;
    $('staffAppCount').textContent = apps.length;
    $('staffReviewCount').textContent = apps.filter((a) => a.status === 'Under Review').length;
    $('staffAcceptedCount').textContent = apps.filter((a) => a.status === 'Accepted').length;

    const stageData = STAGES.map((s) => ({
      label: s,
      value: apps.filter((a) => a.status === s).length,
      color: STAGE_COLORS[s]
    }));
    renderDonutChart($('staffStageChart'), stageData, 'No student applications submitted yet.');

    renderStaffApplicationsTable();
    renderStaffStudentsList();
    renderStaffDocumentsTable();
    renderStaffGuidanceAndAnalytics();
  } catch (err) {
    toast(err.message);
  }
}

function renderStaffGuidanceAndAnalytics() {
  const ins = state.facultyInsights;
  const gBox = $('staffGuidanceList');
  if (!ins) {
    gBox.className = 'list empty';
    gBox.textContent = 'Guidance analytics unavailable.';
    return;
  }
  const queue = ins.guidanceQueue || [];
  $('staffGuidanceCount').textContent = `${queue.length} flagged for mentoring`;
  if (!queue.length) {
    gBox.className = 'list empty';
    gBox.textContent = 'All tracked students are currently on schedule.';
  } else {
    gBox.className = 'list';
    gBox.innerHTML = queue
      .map(
        (s) => `
        <div class="row">
          <div class="uni-icon">${esc((s.name || 'S')[0].toUpperCase())}</div>
          <div class="row-info">
            <b>${esc(s.name)} <small style="color:var(--muted)">(${esc(s.profilePercent)}% profile · ${esc(s.applicationCount)} apps)</small></b>
            <small style="color:var(--accent-text)">${esc((s.reasons || []).join(' · '))}</small>
          </div>
          <div class="row-actions">
            <a class="ghost-btn small" style="text-decoration:none" href="/api/faculty/students/${esc(s.id)}/report" target="_blank" rel="noopener noreferrer">Progress Report ↗</a>
          </div>
        </div>`
      )
      .join('');
  }
  renderBarChart($('staffCountriesChart'), ins.topCountries || [], 'No country demand data yet.');
  renderBarChart($('staffUnisChart'), ins.topUniversities || [], 'No university demand data yet.');
}

function renderStaffApplicationsTable() {
  const q = $('staffAppSearch').value.trim().toLowerCase();
  const stageFilter = $('staffStageFilter').value;

  let list = state.staffApps;
  if (stageFilter !== 'all') list = list.filter((a) => a.status === stageFilter);
  if (q) {
    list = list.filter((a) =>
      [a.student, a.studentEmail, a.university, a.course, a.country].filter(Boolean).some((v) => v.toLowerCase().includes(q))
    );
  }

  $('staffQueueCount').textContent = `${list.length} applications`;
  const box = $('staffAppsList');
  if (!list.length) {
    box.innerHTML = '<div class="empty">No student applications match your filter.</div>';
    return;
  }

  box.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Student</th>
          <th>University &amp; Country</th>
          <th>Course</th>
          <th>Readiness &amp; Deadline</th>
          <th>Current Stage</th>
          <th>Update Stage</th>
          <th>Guidance &amp; Details</th>
        </tr>
      </thead>
      <tbody>
        ${list
          .map((a) => {
            const cs = a.checklistSummary || { completed: 0, total: 0 };
            const dm = a.deadlineMeta || { hasDeadline: false, label: '—', urgency: 'normal' };
            return `
          <tr>
            <td><b>${esc(a.student)}</b><br><small style="color:var(--muted)">${esc(a.studentEmail || '')}</small></td>
            <td><b>${esc(a.university)}</b><br><small style="color:var(--muted)">${esc(a.country)}</small></td>
            <td>${esc(a.course)}${a.intake ? `<br><small style="color:var(--muted)">${esc(a.intake)}</small>` : ''}</td>
            <td>
              <small style="color:var(--accent-link)">${cs.completed}/${cs.total} docs</small><br>
              ${dm.hasDeadline ? `<span class="deadline-pill ${esc(dm.urgency)}">${esc(dm.label)}</span>` : '<small style="color:var(--muted)">No deadline</small>'}
            </td>
            <td><span class="status ${stageClass(a.status)}">${esc(a.status)}</span></td>
            <td>
              <select class="table-select staff-stage-select" data-id="${esc(a.id)}">
                ${STAGES.map((s) => `<option value="${s}" ${a.status === s ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
            </td>
            <td>
              <div class="row-actions">
                <button type="button" class="ghost-btn small staff-inspect-btn" data-id="${esc(a.id)}">Inspect</button>
                <button type="button" class="ghost-btn small staff-note-btn" data-id="${esc(a.id)}">${a.staffNotes ? 'Edit note' : '+ Note'}</button>
              </div>
            </td>
          </tr>`;
          })
          .join('')}
      </tbody>
    </table>`;

  box.querySelectorAll('.staff-inspect-btn').forEach((btn) => {
    btn.onclick = () => {
      playUiSound('click');
      openApplicationDetailsModal(btn.dataset.id, 'staff', 'guidance');
    };
  });

  box.querySelectorAll('.staff-stage-select').forEach((sel) => {
    sel.onchange = async () => {
      try {
        await api(`/api/applications/${sel.dataset.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ status: sel.value })
        });
        toast(`Application updated to ${sel.value}`);
        await loadStaffDashboard();
      } catch (err) {
        toast(err.message);
      }
    };
  });

  box.querySelectorAll('.staff-note-btn').forEach((btn) => {
    btn.onclick = () => {
      const appItem = state.staffApps.find((x) => x.id === btn.dataset.id);
      if (!appItem) return;
      openModal({
        eyebrow: 'TEACHER APPLICATION REVIEW',
        title: `${appItem.student} — ${appItem.university}`,
        bodyHtml: `
          <form id="staffNoteForm">
            <label>Stage</label>
            <select id="staffModalStage">
              ${STAGES.map((s) => `<option value="${s}" ${appItem.status === s ? 'selected' : ''}>${s}</option>`).join('')}
            </select>
            <label>Review note (visible to student)</label>
            <textarea id="staffModalNote" rows="3" placeholder="Document check completed, interview scheduled…">${esc(appItem.staffNotes || '')}</textarea>
            <div class="form-actions">
              <button type="submit" class="primary">Save review update</button>
              <button type="button" id="cancelStaffModal" class="ghost-btn">Cancel</button>
            </div>
          </form>`
      });
      $('cancelStaffModal').onclick = closeModal;
      $('staffNoteForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api(`/api/applications/${appItem.id}/status`, {
            method: 'PATCH',
            body: JSON.stringify({
              status: $('staffModalStage').value,
              staffNotes: $('staffModalNote').value.trim()
            })
          });
          closeModal();
          toast('Application review saved');
          await loadStaffDashboard();
        } catch (err) {
          toast(err.message);
        }
      };
    };
  });
}

$('staffAppSearch').oninput = renderStaffApplicationsTable;
$('staffStageFilter').onchange = renderStaffApplicationsTable;

function renderStaffStudentsList() {
  const q = $('staffStudentSearch').value.trim().toLowerCase();
  const locQ = $('staffLocFilter').value.trim().toLowerCase();
  const verFilter = $('staffVerifiedFilter').value;

  let list = state.staffStudents;
  if (verFilter === 'verified') list = list.filter((s) => s.verified);
  if (verFilter === 'unverified') list = list.filter((s) => !s.verified);
  if (q) {
    list = list.filter((s) =>
      [s.name, s.email, s.institution, s.residenceCountry, s.targetField, s.targetDegree]
        .filter(Boolean)
        .some((v) => v.toLowerCase().includes(q))
    );
  }
  if (locQ) {
    list = list.filter((s) =>
      [s.institution, s.institutionDetails?.city, s.institutionDetails?.state, s.institutionDetails?.country, s.residenceCountry]
        .filter(Boolean)
        .some((v) => v.toLowerCase().includes(locQ))
    );
  }

  $('staffStudentsTotal').textContent = `${list.length} students`;
  const box = $('staffStudentsList');
  if (!list.length) {
    box.className = 'list empty';
    box.textContent = 'No registered students match your filter.';
    return;
  }

  box.className = 'list';
  box.innerHTML = list
    .map((s) => {
      const instLoc = formatInstLocation(s.institutionDetails);
      return `
      <div class="row">
        <div class="uni-icon">${esc((s.name || 'S')[0].toUpperCase())}</div>
        <div class="row-info">
          <b>${esc(s.name)}</b>
          <small>${esc(s.email)}${s.institution ? ` · ${esc(s.institution)}` : ''}${instLoc ? ` (${esc(instLoc)})` : ''}</small>
        </div>
        <div class="row-actions">
          <span class="status ${s.verified ? 'accepted' : 'under-review'}">${s.verified ? 'Verified' : 'Unverified'}</span>
          <span class="status">${s.applicationCount} apps</span>
          <a class="ghost-btn small" style="text-decoration:none" href="/api/faculty/students/${esc(s.id)}/report" target="_blank" rel="noopener noreferrer">Report ↗</a>
          <button type="button" class="ghost-btn small inspect-student-btn" data-id="${esc(s.id)}">Inspect</button>
        </div>
      </div>`;
    })
    .join('');

  box.querySelectorAll('.inspect-student-btn').forEach((btn) => {
    btn.onclick = () => {
      const s = state.staffStudents.find((x) => x.id === btn.dataset.id);
      if (!s) return;
      const instLoc = formatInstLocation(s.institutionDetails);
      openModal({
        eyebrow: 'STUDENT PROFILE',
        title: s.name,
        bodyHtml: `
          <div class="account-meta" style="margin-bottom:16px">
            <div><small>Email</small><b>${esc(s.email)}</b></div>
            <div><small>Institution</small><b>${esc(s.institution || 'Not set')}${instLoc ? `<br><small style="color:var(--muted)">${esc(instLoc)}</small>` : ''}</b></div>
            <div><small>Target Study</small><b>${esc(`${s.targetDegree || ''} ${s.targetField || ''}`.trim() || 'Not set')}</b></div>
            <div><small>GPA / Score</small><b>${esc(s.gpa || 'Not set')}</b></div>
          </div>
          <label>Applications (${s.applications.length})</label>
          <div class="list">
            ${
              s.applications.length
                ? s.applications
                    .map(
                      (a) => `
                  <div class="row">
                    <div class="row-info"><b>${esc(a.university)}</b><small>${esc(a.course)} · ${esc(a.country)}</small></div>
                    <span class="status ${stageClass(a.status)}">${esc(a.status)}</span>
                  </div>`
                    )
                    .join('')
                : '<div class="empty">No applications submitted by this student yet.</div>'
            }
          </div>`
      });
    };
  });
}

$('staffStudentSearch').oninput = renderStaffStudentsList;
$('staffLocFilter').oninput = renderStaffStudentsList;
$('staffVerifiedFilter').onchange = renderStaffStudentsList;

function renderStaffDocumentsTable() {
  const q = $('staffDocSearch').value.trim().toLowerCase();
  const st = $('staffDocStatusFilter').value;

  let list = state.staffDocs || [];
  if (st !== 'all') list = list.filter((d) => (d.status || 'Pending') === st);
  if (q) {
    list = list.filter((d) =>
      [d.studentName, d.studentEmail, d.title, d.category, d.originalName, d.applicationLabel]
        .filter(Boolean)
        .some((v) => v.toLowerCase().includes(q))
    );
  }

  $('staffDocCount').textContent = `${list.length} documents`;
  const box = $('staffDocsList');
  if (!list.length) {
    box.innerHTML = '<div class="empty">No student documents match your filter.</div>';
    return;
  }

  box.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Student</th>
          <th>Document</th>
          <th>Category &amp; Linked App</th>
          <th>Status</th>
          <th>Verify Actions</th>
        </tr>
      </thead>
      <tbody>
        ${list
          .map(
            (d) => `
          <tr>
            <td><b>${esc(d.studentName)}</b><br><small style="color:var(--muted)">${esc(d.studentEmail || '')}</small></td>
            <td><b>${esc(d.title)}</b><br><small style="color:var(--muted)">${esc(d.originalName)} (${esc(formatFileSize(d.sizeBytes))})</small></td>
            <td>${esc(d.category)}${d.applicationLabel ? `<br><small style="color:var(--muted)">${esc(d.applicationLabel)}</small>` : ''}</td>
            <td><span class="status ${docStatusClass(d.status)}">${esc(d.status || 'Pending')}</span></td>
            <td>
              <div class="row-actions">
                ${d.previewSupported ? `<button type="button" class="ghost-btn small staff-doc-preview-btn" data-id="${esc(d.id)}">Preview</button>` : ''}
                <a class="ghost-btn small" style="text-decoration:none" href="/api/documents/${esc(d.id)}/file" download="${esc(d.originalName)}">↓</a>
                <button type="button" class="primary small staff-doc-verify-btn" data-id="${esc(d.id)}">Review</button>
              </div>
            </td>
          </tr>`
          )
          .join('')}
      </tbody>
    </table>`;

  box.querySelectorAll('.staff-doc-preview-btn').forEach((btn) => {
    btn.onclick = () => {
      const doc = state.staffDocs.find((x) => x.id === btn.dataset.id);
      if (doc) openDocumentPreviewModal(doc);
    };
  });

  box.querySelectorAll('.staff-doc-verify-btn').forEach((btn) => {
    btn.onclick = () => {
      const doc = state.staffDocs.find((x) => x.id === btn.dataset.id);
      if (!doc) return;
      openModal({
        eyebrow: `DOCUMENT VERIFICATION · ${esc(doc.studentName)}`,
        title: `${doc.title} (${doc.category})`,
        bodyHtml: `
          <form id="staffDocVerifyForm">
            <p class="sub">${esc(doc.originalName)} · ${esc(formatFileSize(doc.sizeBytes))}</p>
            <label for="staffDocVerifyStatus">Verification status</label>
            <select id="staffDocVerifyStatus">
              <option value="Pending" ${doc.status === 'Pending' ? 'selected' : ''}>Pending</option>
              <option value="Verified" ${doc.status === 'Verified' ? 'selected' : ''}>Verified</option>
              <option value="Needs Revision" ${doc.status === 'Needs Revision' ? 'selected' : ''}>Needs Revision</option>
            </select>
            <label for="staffDocVerifyNotes">Reviewer comments (visible to student)</label>
            <textarea id="staffDocVerifyNotes" rows="3" placeholder="e.g., Official seal clear and verified / Please upload colour scan with all pages.">${esc(doc.reviewerNotes || '')}</textarea>
            <div class="form-actions">
              <button type="submit" class="primary">Save verification</button>
              <button type="button" id="cancelDocVerifyBtn" class="ghost-btn">Cancel</button>
            </div>
          </form>`
      });
      $('cancelDocVerifyBtn').onclick = closeModal;
      $('staffDocVerifyForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api(`/api/documents/${doc.id}/verify`, {
            method: 'PATCH',
            body: JSON.stringify({
              status: $('staffDocVerifyStatus').value,
              reviewerNotes: $('staffDocVerifyNotes').value.trim()
            })
          });
          closeModal();
          playUiSound('success');
          toast('Document verification updated');
          await loadStaffDashboard();
        } catch (err) {
          toast(err.message);
        }
      };
    };
  });
}

$('staffDocSearch').oninput = renderStaffDocumentsTable;
$('staffDocStatusFilter').onchange = renderStaffDocumentsTable;

// Verified Scholarships Directory (Module 6)
async function loadScholarships() {
  try {
    const params = new URLSearchParams();
    const q = $('schSearch')?.value.trim() || '';
    const country = $('schCountryFilter')?.value || 'all';
    const degree = $('schDegreeFilter')?.value || 'all';
    if (q) params.set('q', q);
    if (country !== 'all') params.set('country', country);
    if (degree !== 'all') params.set('degree', degree);
    if (state.schCategory === 'saved') {
      params.set('saved', 'true');
    } else if (state.schCategory && state.schCategory !== 'all') {
      params.set('category', state.schCategory);
    }

    const data = await api(`/api/scholarships?${params.toString()}`);
    state.scholarships = data.scholarships || [];
    $('schNavCount').textContent = data.savedCount ?? 0;
    renderScholarshipsGrid();
  } catch (err) {
    toast(err.message);
  }
}

function renderScholarshipsGrid() {
  const list = state.scholarships || [];
  $('schCount').textContent = `${list.length} ${list.length === 1 ? 'scholarship' : 'scholarships'}`;
  const grid = $('scholarshipsGrid');
  if (!list.length) {
    grid.innerHTML = '<div class="empty">No verified scholarships match your filters.</div>';
    return;
  }

  grid.innerHTML = list
    .map((s) => {
      const url = safeUrl(s.officialUrl);
      const dm = s.deadlineMeta || {};
      return `
        <article class="uni-card">
          <div class="uni-head">
            <div>
              <span class="pill-tag">${esc(s.category)} · ${esc(s.country)}</span>
              <h3>${esc(s.title)}</h3>
              <p class="uni-loc">${esc(s.provider)}</p>
            </div>
            <button type="button" class="fav-btn sch-save-btn ${s.saved ? 'active' : ''}" data-id="${esc(s.id)}">${s.saved ? '★ Saved' : '☆ Save'}</button>
          </div>
          <p class="uni-desc">${esc(s.fundingSummary)}</p>
          <div class="tags">
            ${(s.degreeLevels || []).slice(0, 3).map((d) => `<span class="tag">${esc(d)}</span>`).join('')}
            ${dm.hasDeadline ? `<span class="deadline-pill ${esc(dm.urgency)}">📅 ${esc(dm.label)} (${esc(s.deadlineDate)})</span>` : `<span class="tag">Verified: ${esc(s.lastVerifiedAt || '2026-12-14')}</span>`}
          </div>
          <small style="color:var(--muted);display:block;margin-bottom:10px"><b>Cycle:</b> ${esc(s.typicalCycle || 'Check official website')}</small>
          <div class="uni-actions">
            <button type="button" class="primary small sch-details-btn" data-id="${esc(s.id)}">Eligibility &amp; Docs</button>
            ${url ? `<a class="ghost-btn small" style="text-decoration:none" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Official Site ↗</a>` : ''}
          </div>
        </article>`;
    })
    .join('');

  grid.querySelectorAll('.sch-save-btn').forEach((btn) => {
    btn.onclick = async () => {
      const sch = state.scholarships.find((x) => x.id === btn.dataset.id);
      if (!sch) return;
      try {
        if (sch.saved) {
          await api(`/api/scholarships/${sch.id}/save`, { method: 'DELETE' });
          toast('Removed from saved scholarships');
        } else {
          await api(`/api/scholarships/${sch.id}/save`, { method: 'POST', body: '{}' });
          toast('Scholarship bookmarked');
        }
        playUiSound('click');
        await loadScholarships();
      } catch (err) {
        toast(err.message);
      }
    };
  });

  grid.querySelectorAll('.sch-details-btn').forEach((btn) => {
    btn.onclick = () => {
      const s = state.scholarships.find((x) => x.id === btn.dataset.id);
      if (!s) return;
      const url = safeUrl(s.officialUrl);
      openModal({
        eyebrow: `${esc(s.category)} · ${esc(s.country)}`,
        title: s.title,
        bodyHtml: `
          <p class="sub"><b>Provider:</b> ${esc(s.provider)}<br><b>Source:</b> ${esc(s.sourceLabel || 'Official Portal')} (Last verified: ${esc(s.lastVerifiedAt || '2026-12-14')})</p>
          <div class="compare-item-box" style="margin:10px 0">
            <b>Funding Overview</b>
            <p style="margin:6px 0 0;font-size:13px">${esc(s.fundingSummary)}</p>
          </div>
          <div class="compare-item-box" style="margin:10px 0">
            <b>Eligibility Requirements</b>
            <p style="margin:6px 0 0;font-size:13px">${esc(s.eligibility)}</p>
          </div>
          <div class="compare-item-box" style="margin:10px 0">
            <b>Required Documents</b>
            <div class="tags" style="margin-top:8px">
              ${(s.requiredDocs || []).map((d) => `<span class="tag">✓ ${esc(d)}</span>`).join('')}
            </div>
          </div>
          <p class="sub"><b>Intake / Cycle:</b> ${esc(s.typicalCycle)}${s.deadlineDate ? ` (Cutoff: ${esc(s.deadlineDate)})` : ''}</p>
          <div class="form-actions" style="margin-top:14px">
            ${url ? `<a class="primary" style="text-decoration:none" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open Official Application Portal ↗</a>` : ''}
            <button type="button" id="closeSchModalBtn" class="ghost-btn">Close</button>
          </div>`
      });
      $('closeSchModalBtn').onclick = closeModal;
    };
  });
}

document.querySelectorAll('[data-sch-cat]').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('[data-sch-cat]').forEach((b) => b.classList.toggle('active', b === btn));
    state.schCategory = btn.dataset.schCat;
    playUiSound('click');
    loadScholarships();
  };
});

let schDebounce = null;
$('schSearch').oninput = () => {
  clearTimeout(schDebounce);
  schDebounce = setTimeout(loadScholarships, 220);
};
$('schCountryFilter').onchange = loadScholarships;
$('schDegreeFilter').onchange = loadScholarships;
$('schResetBtn').onclick = () => {
  $('schSearch').value = '';
  $('schCountryFilter').value = 'all';
  $('schDegreeFilter').value = 'all';
  state.schCategory = 'all';
  document.querySelectorAll('[data-sch-cat]').forEach((b) => b.classList.toggle('active', b.dataset.schCat === 'all'));
  loadScholarships();
};

// Module 8: Notifications & Deadline Reminders
function updateNotifBadges() {
  const count = state.notifUnread || 0;
  const navB = $('notifNavBadge');
  const bellB = $('notifBellCount');
  navB.textContent = count;
  navB.classList.toggle('hide', count === 0);
  bellB.textContent = count;
  bellB.classList.toggle('hide', count === 0);
}

async function loadNotifications() {
  if (!state.user) return;
  try {
    const data = await api('/api/notifications');
    state.notifications = data.notifications || [];
    state.notifUnread = data.unreadCount || 0;
    state.notifPrefs = data.preferences || state.notifPrefs;
    updateNotifBadges();
    renderNotificationPopover();
    renderNotificationsPage(data.smtpConfigured);
  } catch {
    // ignore background fetch errors
  }
}

function renderNotificationPopover() {
  const box = $('notifPopoverList');
  const items = (state.notifications || []).slice(0, 6);
  if (!items.length) {
    box.innerHTML = '<div class="empty" style="padding:14px">No notifications yet.</div>';
    return;
  }
  box.innerHTML = items
    .map(
      (n) => `
      <div class="notif-pop-item ${n.read ? '' : 'unread'}" data-nid="${esc(n.id)}" data-page="${esc(n.linkPage || 'overview')}">
        <b style="font-size:12px;display:block">${esc(n.title)}</b>
        <small style="color:var(--muted);display:block;margin-top:2px">${esc(n.message.slice(0, 95))}${n.message.length > 95 ? '…' : ''}</small>
      </div>`
    )
    .join('');

  box.querySelectorAll('.notif-pop-item').forEach((el) => {
    el.onclick = async () => {
      try {
        await api(`/api/notifications/${el.dataset.nid}/read`, { method: 'PATCH', body: '{"read":true}' });
      } catch {}
      $('notifPopover').classList.add('hide');
      await loadNotifications();
      navigate(el.dataset.page || 'overview');
    };
  });
}

function renderNotificationsPage(smtpConfigured = false) {
  const smtpBadge = $('notifSmtpBadge');
  if (smtpBadge) {
    smtpBadge.textContent = smtpConfigured ? 'Email Delivery: Active' : 'Email: Configure SMTP in .env';
    smtpBadge.className = `status ${smtpConfigured ? 'accepted' : 'under-review'}`;
  }

  const p = state.notifPrefs || {};
  if ($('prefInApp')) $('prefInApp').checked = p.inApp !== false;
  if ($('prefEmailApps')) $('prefEmailApps').checked = p.emailAppUpdates !== false;
  if ($('prefEmailDeadlines')) $('prefEmailDeadlines').checked = p.emailDeadlines !== false;
  if ($('prefEmailAnn')) $('prefEmailAnn').checked = p.emailAnnouncements !== false;

  const filter = state.notifFilter || 'all';
  let list = state.notifications || [];
  if (filter === 'unread') list = list.filter((n) => !n.read);
  else if (filter === 'announcement') list = list.filter((n) => n.type === 'announcement' || n.type === 'platform');
  else if (filter !== 'all') list = list.filter((n) => n.type === filter);

  $('notifCount').textContent = `${list.length} alerts (${state.notifUnread} unread)`;
  const box = $('notificationsList');
  if (!list.length) {
    box.className = 'list empty';
    box.textContent = state.notifications.length ? 'No notifications in this filter.' : 'You are all caught up.';
    return;
  }

  box.className = 'list';
  box.innerHTML = list
    .map(
      (n) => `
      <div class="row ${n.read ? '' : 'notif-unread'}">
        <div class="uni-icon">${n.read ? '✓' : '🔔'}</div>
        <div class="row-info">
          <b>${esc(n.title)} <span class="tag">${esc(n.type)}</span></b>
          <small>${esc(n.message)}</small>
          <small style="color:var(--muted)">${new Date(n.createdAt).toLocaleString()}</small>
        </div>
        <div class="row-actions">
          ${n.linkPage ? `<button type="button" class="ghost-btn small notif-open-btn" data-id="${esc(n.id)}" data-page="${esc(n.linkPage)}">Open →</button>` : ''}
          ${!n.read ? `<button type="button" class="ghost-btn small notif-read-btn" data-id="${esc(n.id)}">Mark Read</button>` : ''}
          <button type="button" class="danger-btn notif-del-btn" data-id="${esc(n.id)}">✕</button>
        </div>
      </div>`
    )
    .join('');

  box.querySelectorAll('.notif-open-btn').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/notifications/${btn.dataset.id}/read`, { method: 'PATCH', body: '{"read":true}' });
      } catch {}
      await loadNotifications();
      navigate(btn.dataset.page || 'overview');
    };
  });

  box.querySelectorAll('.notif-read-btn').forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/notifications/${btn.dataset.id}/read`, { method: 'PATCH', body: '{"read":true}' });
      await loadNotifications();
    };
  });

  box.querySelectorAll('.notif-del-btn').forEach((btn) => {
    btn.onclick = async () => {
      await api(`/api/notifications/${btn.dataset.id}`, { method: 'DELETE' });
      await loadNotifications();
    };
  });
}

$('notifBellBtn').onclick = (e) => {
  e.stopPropagation();
  playUiSound('click');
  $('notifPopover').classList.toggle('hide');
};

document.addEventListener('click', (e) => {
  const pop = $('notifPopover');
  if (pop && !pop.classList.contains('hide') && !e.target.closest('.notif-wrap')) {
    pop.classList.add('hide');
  }
});

$('notifPopViewAllBtn').onclick = () => {
  $('notifPopover').classList.add('hide');
  navigate('notifications');
};

async function markAllNotificationsRead() {
  try {
    await api('/api/notifications/read-all', { method: 'POST', body: '{}' });
    toast('All notifications marked read');
    await loadNotifications();
  } catch (err) {
    toast(err.message);
  }
}
$('notifPopReadAllBtn').onclick = markAllNotificationsRead;
$('markAllReadBtn').onclick = markAllNotificationsRead;

$('scanDeadlinesBtn').onclick = async () => {
  try {
    const out = await api('/api/notifications/check-deadlines', { method: 'POST', body: '{}' });
    playUiSound('success');
    toast(out.createdCount ? `Found ${out.createdCount} new deadline alert(s)!` : 'All upcoming deadlines are already synced.');
    await loadNotifications();
  } catch (err) {
    toast(err.message);
  }
};

document.querySelectorAll('[data-notif-filter]').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('[data-notif-filter]').forEach((b) => b.classList.toggle('active', b === btn));
    state.notifFilter = btn.dataset.notifFilter;
    playUiSound('click');
    renderNotificationsPage();
  };
});

$('notifPrefsForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/notifications/preferences', {
      method: 'PATCH',
      body: JSON.stringify({
        inApp: $('prefInApp').checked,
        emailAppUpdates: $('prefEmailApps').checked,
        emailDeadlines: $('prefEmailDeadlines').checked,
        emailAnnouncements: $('prefEmailAnn').checked
      })
    });
    state.notifPrefs = res.preferences;
    playUiSound('success');
    setMsg('notifPrefsMsg', 'Preferences saved!', true);
    toast('Notification preferences updated');
  } catch (err) {
    setMsg('notifPrefsMsg', err.message);
  }
};

// Module 9: Moderated Student & Faculty Community
async function loadCommunity() {
  try {
    const params = new URLSearchParams();
    const q = $('commSearch')?.value.trim() || '';
    const scope = $('commScopeFilter')?.value || 'all';
    if (q) params.set('q', q);
    if (scope !== 'all') params.set('scope', scope);
    if (state.commTopic && state.commTopic !== 'all') params.set('topic', state.commTopic);

    const data = await api(`/api/community?${params.toString()}`);
    state.communityPosts = data.posts || [];
    renderCommunityPosts();

    const isModerator = ['teacher', 'admin', 'superadmin'].includes(state.user?.role);
    $('commModerationCard').classList.toggle('hide', !isModerator);
    if (isModerator) await loadCommunityModeration();
  } catch (err) {
    toast(err.message);
  }
}

function renderCommunityPosts() {
  const posts = state.communityPosts || [];
  $('commCount').textContent = `${posts.length} ${posts.length === 1 ? 'discussion' : 'discussions'}`;
  const box = $('communityList');
  if (!posts.length) {
    box.className = 'stack-col empty';
    box.textContent = 'No discussions match your filter yet.';
    return;
  }

  const isModerator = ['teacher', 'admin', 'superadmin'].includes(state.user?.role);
  box.className = 'stack-col';
  box.innerHTML = posts
    .map((p) => {
      const canDelete =
        p.authorId === state.user?.id ||
        state.user?.role === 'superadmin' ||
        (isModerator && p.institution && p.institution === state.user?.institution);
      return `
      <article class="card" style="margin:0;padding:16px">
        <div class="row-meta-chips" style="margin-top:0;justify-content:space-between">
          <div class="row-meta-chips" style="margin-top:0">
            <span class="pill-tag">${esc(p.topic)}</span>
            <span class="tag">${p.visibility === 'college' ? `🏫 ${esc(p.institution || 'College Only')}` : '🌐 Global'}</span>
          </div>
          <small style="color:var(--muted)">${new Date(p.createdAt).toLocaleString()}</small>
        </div>
        <h3 style="margin:8px 0 4px">${esc(p.title)}</h3>
        <small style="color:var(--muted)">Posted by <b>${esc(p.authorName)}</b> (${esc(p.authorRole)})${p.institution ? ` · ${esc(p.institution)}` : ''}</small>
        <p style="margin:10px 0;white-space:pre-wrap;font-size:14px;line-height:1.55">${esc(p.body)}</p>
        ${(p.tags || []).length ? `<div class="tags" style="margin-bottom:10px">${p.tags.map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}</div>` : ''}
        <div class="row-actions" style="margin-bottom:10px">
          <button type="button" class="ghost-btn small comm-helpful-btn ${p.markedHelpful ? 'comparing' : ''}" data-id="${esc(p.id)}">▲ Helpful (${p.helpfulCount || 0})</button>
          <button type="button" class="ghost-btn small comm-report-btn" data-id="${esc(p.id)}">⚑ Report</button>
          ${canDelete ? `<button type="button" class="danger-btn comm-del-btn" data-id="${esc(p.id)}">Remove</button>` : ''}
        </div>
        <div style="border-top:1px solid var(--border);padding-top:10px">
          <small style="color:var(--muted);display:block;margin-bottom:6px">Replies (${p.commentCount || 0})</small>
          ${(p.comments || [])
            .map(
              (c) => `<div style="padding:6px 10px;border-left:2px solid var(--orange);margin-bottom:6px;background:var(--surface-subtle)">
                <b style="font-size:12px">${esc(c.authorName)} <small style="color:var(--muted)">(${esc(c.authorRole)})</small>:</b>
                <span style="font-size:13px">${esc(c.text)}</span>
              </div>`
            )
            .join('')}
          <form class="toolbar comm-reply-form" data-id="${esc(p.id)}" style="margin-top:8px">
            <input class="compact-input comm-reply-input" placeholder="Write a helpful reply…" required style="flex:1">
            <button type="submit" class="primary small">Reply</button>
          </form>
        </div>
      </article>`;
    })
    .join('');

  box.querySelectorAll('.comm-helpful-btn').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/community/${btn.dataset.id}/helpful`, { method: 'POST', body: '{}' });
        playUiSound('click');
        await loadCommunity();
      } catch (err) {
        toast(err.message);
      }
    };
  });

  box.querySelectorAll('.comm-del-btn').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Remove this discussion post?')) return;
      try {
        await api(`/api/community/${btn.dataset.id}`, { method: 'DELETE' });
        toast('Discussion removed');
        await loadCommunity();
      } catch (err) {
        toast(err.message);
      }
    };
  });

  box.querySelectorAll('.comm-report-btn').forEach((btn) => {
    btn.onclick = () => {
      openModal({
        eyebrow: 'COMMUNITY SAFETY',
        title: 'Report Post',
        bodyHtml: `
          <form id="commReportForm">
            <label for="commReportReason">Why are you reporting this post?</label>
            <textarea id="commReportReason" rows="3" required minlength="4" placeholder="Spam, harassment, misleading claim, or off-topic solicitation…"></textarea>
            <div class="form-actions">
              <button type="submit" class="primary">Submit Report</button>
              <button type="button" id="cancelCommRepBtn" class="ghost-btn">Cancel</button>
            </div>
          </form>`
      });
      $('cancelCommRepBtn').onclick = closeModal;
      $('commReportForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          const out = await api(`/api/community/${btn.dataset.id}/report`, {
            method: 'POST',
            body: JSON.stringify({ reason: $('commReportReason').value.trim() })
          });
          closeModal();
          toast(out.message || 'Report submitted');
          await loadCommunity();
        } catch (err) {
          toast(err.message);
        }
      };
    };
  });

  box.querySelectorAll('.comm-reply-form').forEach((form) => {
    form.onsubmit = async (e) => {
      e.preventDefault();
      const input = form.querySelector('.comm-reply-input');
      const text = input.value.trim();
      if (text.length < 2) return;
      try {
        await api(`/api/community/${form.dataset.id}/comments`, {
          method: 'POST',
          body: JSON.stringify({ text })
        });
        playUiSound('success');
        await loadCommunity();
      } catch (err) {
        toast(err.message);
      }
    };
  });
}

async function loadCommunityModeration() {
  try {
    const reports = await api('/api/community/reports');
    const pending = (reports || []).filter((r) => r.status === 'pending');
    $('commReportsCount').textContent = `${pending.length} pending`;
    const box = $('commReportsList');
    if (!pending.length) {
      box.className = 'list empty';
      box.textContent = 'No flagged posts awaiting review.';
      return;
    }
    box.className = 'list';
    box.innerHTML = pending
      .map(
        (r) => `
        <div class="row">
          <div class="row-info">
            <b>${esc(r.postTitle)} <small style="color:var(--muted)">by ${esc(r.postAuthorName)}</small></b>
            <small style="color:var(--danger-text)">Flagged by ${esc(r.reporterName)}: ${esc(r.reason)}</small>
          </div>
          <div class="row-actions">
            <button type="button" class="danger-btn comm-mod-hide" data-id="${esc(r.id)}">Hide Post</button>
            <button type="button" class="ghost-btn small comm-mod-dismiss" data-id="${esc(r.id)}">Dismiss</button>
          </div>
        </div>`
      )
      .join('');

    box.querySelectorAll('.comm-mod-hide').forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/community/reports/${btn.dataset.id}/resolve`, {
          method: 'PATCH',
          body: JSON.stringify({ decision: 'hide' })
        });
        toast('Post hidden & report resolved');
        await loadCommunity();
      };
    });
    box.querySelectorAll('.comm-mod-dismiss').forEach((btn) => {
      btn.onclick = async () => {
        await api(`/api/community/reports/${btn.dataset.id}/resolve`, {
          method: 'PATCH',
          body: JSON.stringify({ decision: 'dismiss' })
        });
        toast('Report dismissed');
        await loadCommunity();
      };
    });
  } catch {
    // ignore
  }
}

$('communityForm').onsubmit = async (e) => {
  e.preventDefault();
  const btn = $('commSubmitBtn');
  btn.disabled = true;
  try {
    await api('/api/community', {
      method: 'POST',
      body: JSON.stringify({
        title: $('commTitle').value.trim(),
        topic: $('commTopic').value,
        visibility: $('commVisibility').value,
        tags: $('commTags').value.trim(),
        body: $('commBody').value.trim()
      })
    });
    $('communityForm').reset();
    playUiSound('success');
    setMsg('commPostMsg', 'Discussion published!', true);
    await loadCommunity();
  } catch (err) {
    setMsg('commPostMsg', err.message);
  } finally {
    btn.disabled = false;
  }
};

document.querySelectorAll('[data-comm-topic]').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('[data-comm-topic]').forEach((b) => b.classList.toggle('active', b === btn));
    state.commTopic = btn.dataset.commTopic;
    playUiSound('click');
    loadCommunity();
  };
});

let commTimer = null;
$('commSearch').oninput = () => {
  clearTimeout(commTimer);
  commTimer = setTimeout(loadCommunity, 220);
};
$('commScopeFilter').onchange = loadCommunity;

// Admin & Super Admin Dashboard
async function loadAdminDashboard() {
  try {
    const isSuper = state.user?.role === 'superadmin';
    $('adminEyebrow').textContent = isSuper ? 'SUPER ADMIN CONTROL CENTER' : 'COLLEGE ADMIN WORKSPACE';
    $('adminHeading').textContent = isSuper ? 'Super Admin Dashboard' : 'Admin Dashboard';
    $('adminSubheading').textContent = isSuper
      ? 'Supervise College Admins, create college admin accounts, approve teachers, and monitor platform analytics.'
      : 'Approve Teacher accounts, monitor statistics, and manage students & teachers.';
    $('superAdminPanel').classList.toggle('hide', !isSuper);

    const [stats, users, instReqs, instDir, schData] = await Promise.all([
      api('/api/admin/stats'),
      api('/api/admin/users'),
      api('/api/institutions/requests'),
      api('/api/admin/institutions'),
      api('/api/scholarships')
    ]);
    state.adminStats = stats;
    state.adminUsers = users;
    state.adminInstitutions = instDir.institutions || [];
    state.adminScholarships = schData.scholarships || [];
    renderInstRequestsQueue(instReqs || []);
    renderAdminInstitutionsTable();
    renderAdminScholarshipsTable();

    $('admTotalUsers').textContent = stats.totalUsers;
    $('admRoleSummary').textContent = `${stats.roleCounts.student} students · ${stats.roleCounts.teacher} teachers · ${stats.roleCounts.admin} admins`;
    $('admPendingTeachers').textContent = stats.pendingTeachers;
    $('admTotalApps').textContent = stats.totalApplications;
    $('admFavSummary').textContent = `${stats.totalFavourites} saved universities`;
    $('admAcceptRate').textContent = `${stats.acceptanceRate}%`;

    const badge = $('pendingTeacherBadge');
    badge.textContent = stats.pendingTeachers;
    badge.classList.toggle('hide', stats.pendingTeachers === 0);

    renderPendingTeachersQueue();
    if (isSuper) renderCollegeAdminsTable();

    renderDonutChart($('adminRoleChart'), [
      { label: 'Students', value: stats.roleCounts.student, color: '#f97316' },
      { label: 'Teachers', value: stats.roleCounts.teacher, color: '#fbbf24' },
      { label: 'College Admins', value: stats.roleCounts.admin, color: '#fb923c' },
      { label: 'Super Admins', value: stats.roleCounts.superadmin || 0, color: '#34d399' }
    ]);

    renderDonutChart(
      $('adminStageChart'),
      STAGES.map((s) => ({ label: s, value: stats.stageCounts[s] || 0, color: STAGE_COLORS[s] })),
      'No platform applications yet.'
    );

    renderBarChart(
      $('adminCountryChart'),
      (stats.topCountries || []).map((c) => ({ label: c.country, count: c.count })),
      'Country statistics will appear once applications are created.'
    );
    renderBarChart(
      $('adminUniChart'),
      (stats.topUniversities || []).map((u) => ({ label: u.university, count: u.count })),
      'Applied university trends will appear here.'
    );
    renderBarChart(
      $('adminCourseChart'),
      (stats.topCourses || []).map((c) => ({ label: c.course, count: c.count })),
      'Course popularity trends will appear here.'
    );

    const susBanner = $('adminSuspiciousBanner');
    if (stats.suspiciousAlertsCount > 0) {
      susBanner.classList.remove('hide');
      susBanner.innerHTML = `<span>⚠ <b>Security Watch:</b> ${stats.suspiciousAlertsCount} warning or alert event(s) logged in the audit trail. Review Security Audit Logs below.</span>`;
    } else {
      susBanner.classList.add('hide');
      susBanner.innerHTML = '';
    }

    renderAdminUsersTable();
    await loadAdminAuditLogs();
    $('superSettingsPanel').classList.toggle('hide', !isSuper);
    if (isSuper) await loadSuperAdminSettingsAndBackups();
  } catch (err) {
    toast(err.message);
  }
}

function renderPendingTeachersQueue() {
  const pending = state.adminUsers.filter((u) => u.role === 'teacher' && u.approvalStatus === 'pending');
  $('pendingCountPill').textContent = `${pending.length} pending`;
  const box = $('pendingTeachersList');
  if (!pending.length) {
    box.className = 'list empty';
    box.textContent = 'No pending Teacher requests right now.';
    return;
  }

  box.className = 'list';
  box.innerHTML = pending
    .map(
      (u) => `
      <div class="row">
        <div class="uni-icon">${esc((u.name || 'T')[0].toUpperCase())}</div>
        <div class="row-info">
          <b>${esc(u.name)}</b>
          <small>${esc(u.email)}${u.institution ? ` · ${esc(u.institution)}` : ''}</small>
        </div>
        <div class="row-actions">
          <button type="button" class="success-btn approve-teacher-btn" data-id="${esc(u.id)}">✓ Accept Teacher</button>
          <button type="button" class="danger-btn reject-teacher-btn" data-id="${esc(u.id)}">✕ Decline</button>
        </div>
      </div>`
    )
    .join('');

  box.querySelectorAll('.approve-teacher-btn').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/admin/users/${btn.dataset.id}/approval`, {
          method: 'PATCH',
          body: JSON.stringify({ approvalStatus: 'approved' })
        });
        toast('Teacher approved! They can now sign in.');
        await loadAdminDashboard();
      } catch (err) {
        toast(err.message);
      }
    };
  });

  box.querySelectorAll('.reject-teacher-btn').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/admin/users/${btn.dataset.id}/approval`, {
          method: 'PATCH',
          body: JSON.stringify({ approvalStatus: 'rejected' })
        });
        toast('Teacher request declined');
        await loadAdminDashboard();
      } catch (err) {
        toast(err.message);
      }
    };
  });
}

function renderCollegeAdminsTable() {
  const admins = state.adminUsers.filter((u) => u.role === 'admin');
  const box = $('collegeAdminsList');
  if (!admins.length) {
    box.innerHTML = '<div class="empty">No College Admin accounts created yet. Click "+ Create College Admin" above.</div>';
    return;
  }

  box.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>College Admin</th>
          <th>Institution</th>
          <th>Supervised By</th>
          <th>Status</th>
          <th>Last Login</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${admins
          .map(
            (a) => `
          <tr>
            <td><b>${esc(a.name)}</b><br><small style="color:var(--muted)">${esc(a.email)}</small></td>
            <td>${esc(a.institution || 'Unassigned College')}</td>
            <td>${esc(a.createdByName || 'System')}</td>
            <td><span class="status ${a.active ? 'accepted' : 'suspended'}">${a.active ? 'Active' : 'Suspended'}</span></td>
            <td><small style="color:var(--muted)">${a.lastLoginAt ? new Date(a.lastLoginAt).toLocaleDateString() : 'Never'}</small></td>
            <td>
              <div class="row-actions">
                <button type="button" class="ghost-btn small sup-toggle-btn" data-id="${esc(a.id)}" data-active="${a.active}">${a.active ? 'Suspend' : 'Activate'}</button>
                <button type="button" class="danger-btn sup-del-btn" data-id="${esc(a.id)}" data-name="${esc(a.name)}">Remove</button>
              </div>
            </td>
          </tr>`
          )
          .join('')}
      </tbody>
    </table>`;

  box.querySelectorAll('.sup-toggle-btn').forEach((btn) => {
    btn.onclick = async () => {
      const nextActive = btn.dataset.active !== 'true';
      try {
        await api(`/api/admin/users/${btn.dataset.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ active: nextActive })
        });
        toast(nextActive ? 'College Admin activated' : 'College Admin suspended');
        await loadAdminDashboard();
      } catch (err) {
        toast(err.message);
      }
    };
  });

  box.querySelectorAll('.sup-del-btn').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm(`Remove College Admin "${btn.dataset.name}"?`)) return;
      try {
        await api(`/api/admin/users/${btn.dataset.id}`, { method: 'DELETE' });
        toast('College Admin removed');
        await loadAdminDashboard();
      } catch (err) {
        toast(err.message);
      }
    };
  });
}

function renderInstRequestsQueue(reqs) {
  const pending = reqs.filter((r) => r.status === 'pending');
  const card = $('instRequestsCard');
  card.classList.toggle('hide', pending.length === 0);
  $('instReqCountPill').textContent = `${pending.length} pending`;
  const box = $('instRequestsList');
  if (!pending.length) {
    box.innerHTML = '';
    return;
  }
  box.innerHTML = pending
    .map(
      (r) => `
      <div class="row">
        <div class="uni-icon">🏛</div>
        <div class="row-info">
          <b>${esc(r.name)} <span class="inst-badge">${esc(r.type)}</span></b>
          <small>${esc([r.city, r.state, r.country].filter(Boolean).join(', '))} · Requested by ${esc(r.requestedByName)}</small>
        </div>
        <div class="row-actions">
          <button type="button" class="success-btn approve-inst-btn" data-id="${esc(r.id)}">✓ Approve</button>
          <button type="button" class="danger-btn reject-inst-btn" data-id="${esc(r.id)}">✕ Decline</button>
        </div>
      </div>`
    )
    .join('');

  box.querySelectorAll('.approve-inst-btn').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/institutions/requests/${btn.dataset.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'approved' })
        });
        toast('Institution approved & added to directory!');
        await loadAdminDashboard();
      } catch (err) {
        toast(err.message);
      }
    };
  });
  box.querySelectorAll('.reject-inst-btn').forEach((btn) => {
    btn.onclick = async () => {
      try {
        await api(`/api/institutions/requests/${btn.dataset.id}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'rejected' })
        });
        toast('Institution request declined');
        await loadAdminDashboard();
      } catch (err) {
        toast(err.message);
      }
    };
  });
}

function renderAdminInstitutionsTable() {
  const q = $('adminInstSearch').value.trim().toLowerCase();
  const isSuper = state.user?.role === 'superadmin';
  const list = (state.adminInstitutions || []).filter((i) => {
    if (!q) return true;
    return [i.name, i.city, i.state, i.country, i.type, i.source].filter(Boolean).some((v) => String(v).toLowerCase().includes(q));
  });
  $('adminInstCount').textContent = `${list.length} records`;
  const box = $('adminInstitutionsList');
  if (!list.length) {
    box.innerHTML = '<div class="empty">No canonical institutions stored yet. Add one or approve user suggestions above.</div>';
    return;
  }
  box.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Institution</th>
          <th>Location</th>
          <th>Type</th>
          <th>Source</th>
          <th>Action</th>
        </tr>
      </thead>
      <tbody>
        ${list
          .slice(0, 60)
          .map(
            (i) => `
          <tr>
            <td><b>${esc(i.name)}</b>${i.website ? `<br><a href="${esc(safeUrl(i.website))}" target="_blank" rel="noopener noreferrer" style="font-size:11px;color:var(--accent-link)">${esc(i.website)}</a>` : ''}</td>
            <td>${esc([i.city, i.state, i.country].filter(Boolean).join(', ') || 'International')}</td>
            <td><span class="inst-badge">${esc(i.type || 'Institution')}</span></td>
            <td><small style="color:var(--muted)">${esc(i.source || 'EduTrack')}</small></td>
            <td>${
              isSuper
                ? `<button type="button" class="danger-btn adm-del-inst-btn" data-id="${esc(i.id)}" data-name="${esc(i.name)}">Remove</button>`
                : '<small style="color:var(--muted)">Verified</small>'
            }</td>
          </tr>`
          )
          .join('')}
      </tbody>
    </table>`;
  if (isSuper) {
    box.querySelectorAll('.adm-del-inst-btn').forEach((btn) => {
      btn.onclick = async () => {
        if (!confirm(`Remove "${btn.dataset.name}" from verified institutions?`)) return;
        try {
          await api(`/api/admin/institutions/${btn.dataset.id}`, { method: 'DELETE' });
          toast('Institution removed');
          await loadAdminDashboard();
        } catch (err) {
          toast(err.message);
        }
      };
    });
  }
}

$('adminInstSearch').oninput = renderAdminInstitutionsTable;
$('openAddInstBtn').onclick = () => {
  openModal({
    eyebrow: 'DIRECTORY MANAGEMENT',
    title: 'Add Verified Institution',
    bodyHtml: `
      <form id="addInstForm" class="form-grid">
        <div class="field full">
          <label>Official institution name *</label>
          <input id="admInstName" required minlength="3" placeholder="e.g. NIT Karnataka Surathkal">
        </div>
        <div class="field">
          <label>Type</label>
          <select id="admInstType">
            <option value="Engineering College">Engineering College</option>
            <option value="University">University</option>
            <option value="Polytechnic College">Polytechnic College</option>
            <option value="Degree College">Degree College</option>
            <option value="Medical College">Medical College</option>
            <option value="Management College">Management College</option>
            <option value="Research Institution">Research Institution</option>
          </select>
        </div>
        <div class="field">
          <label>City</label>
          <input id="admInstCity" placeholder="Mangaluru">
        </div>
        <div class="field">
          <label>State / Region</label>
          <input id="admInstState" placeholder="Karnataka">
        </div>
        <div class="field">
          <label>Country *</label>
          <input id="admInstCountry" required placeholder="India">
        </div>
        <div class="field full">
          <label>Official website</label>
          <input id="admInstWebsite" type="url" placeholder="https://www.nitk.ac.in/">
        </div>
        <div class="field full form-actions">
          <button type="submit" class="primary">Save institution →</button>
          <button type="button" id="cancelAddInstBtn" class="ghost-btn">Cancel</button>
        </div>
      </form>`
  });
  $('cancelAddInstBtn').onclick = closeModal;
  $('addInstForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/institutions', {
        method: 'POST',
        body: JSON.stringify({
          name: $('admInstName').value.trim(),
          type: $('admInstType').value,
          city: $('admInstCity').value.trim(),
          state: $('admInstState').value.trim(),
          country: $('admInstCountry').value.trim(),
          website: $('admInstWebsite').value.trim()
        })
      });
      closeModal();
      toast('Verified institution added!');
      await loadAdminDashboard();
    } catch (err) {
      toast(err.message);
    }
  };
};

function renderAdminScholarshipsTable() {
  const list = state.adminScholarships || [];
  $('adminSchCount').textContent = `${list.length} verified records`;
  const box = $('adminScholarshipsList');
  if (!list.length) {
    box.innerHTML = '<div class="empty">No scholarships configured.</div>';
    return;
  }

  box.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>Scholarship</th>
          <th>Category &amp; Country</th>
          <th>Last Verified &amp; Cutoff</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${list
          .slice(0, 25)
          .map(
            (s) => `
          <tr>
            <td><b>${esc(s.title)}</b><br><small style="color:var(--muted)">${esc(s.provider)}</small></td>
            <td>${esc(s.category)}<br><small style="color:var(--muted)">${esc(s.country)}</small></td>
            <td>${esc(s.lastVerifiedAt || '2026-12-14')}${s.deadlineDate ? `<br><small style="color:var(--accent-link)">Cutoff: ${esc(s.deadlineDate)}</small>` : ''}</td>
            <td>
              <div class="row-actions">
                <button type="button" class="ghost-btn small adm-sch-verify-btn" data-id="${esc(s.id)}">Update / Verify</button>
                ${!s.curated ? `<button type="button" class="danger-btn adm-sch-del-btn" data-id="${esc(s.id)}">Remove</button>` : ''}
              </div>
            </td>
          </tr>`
          )
          .join('')}
      </tbody>
    </table>`;

  box.querySelectorAll('.adm-sch-verify-btn').forEach((btn) => {
    btn.onclick = () => {
      const sch = list.find((x) => x.id === btn.dataset.id);
      if (!sch) return;
      openModal({
        eyebrow: 'VERIFY SCHOLARSHIP CYCLE',
        title: sch.title,
        bodyHtml: `
          <form id="verifySchForm" class="form-grid">
            <div class="field">
              <label>Cutoff deadline date (optional)</label>
              <input id="verSchDate" type="date" value="${esc(sch.deadlineDate || '')}">
            </div>
            <div class="field">
              <label>Last verified date</label>
              <input id="verSchVerified" type="date" value="${esc(sch.lastVerifiedAt || new Date().toISOString().slice(0, 10))}">
            </div>
            <div class="field full">
              <label>Cycle information</label>
              <input id="verSchCycle" value="${esc(sch.typicalCycle || '')}">
            </div>
            <div class="field full">
              <label>Official URL *</label>
              <input id="verSchUrl" type="url" required value="${esc(sch.officialUrl || '')}">
            </div>
            <div class="field full form-actions">
              <button type="submit" class="primary">Save verification</button>
              <button type="button" id="cancelVerSchBtn" class="ghost-btn">Cancel</button>
            </div>
          </form>`
      });
      $('cancelVerSchBtn').onclick = closeModal;
      $('verifySchForm').onsubmit = async (e) => {
        e.preventDefault();
        try {
          await api(`/api/admin/scholarships/${sch.id}`, {
            method: 'PATCH',
            body: JSON.stringify({
              deadlineDate: $('verSchDate').value,
              lastVerifiedAt: $('verSchVerified').value,
              typicalCycle: $('verSchCycle').value.trim(),
              officialUrl: $('verSchUrl').value.trim()
            })
          });
          closeModal();
          toast('Scholarship verification updated');
          await loadAdminDashboard();
        } catch (err) {
          toast(err.message);
        }
      };
    };
  });

  box.querySelectorAll('.adm-sch-del-btn').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Delete this custom scholarship entry?')) return;
      try {
        await api(`/api/admin/scholarships/${btn.dataset.id}`, { method: 'DELETE' });
        toast('Scholarship deleted');
        await loadAdminDashboard();
      } catch (err) {
        toast(err.message);
      }
    };
  });
}

$('openAddSchBtn').onclick = () => {
  openModal({
    eyebrow: 'ADD SCHOLARSHIP',
    title: 'New Verified Scholarship',
    bodyHtml: `
      <form id="addSchForm" class="form-grid">
        <div class="field full">
          <label>Scholarship name *</label>
          <input id="addSchTitle" required minlength="3" placeholder="e.g. Charpak Master’s Scholarship">
        </div>
        <div class="field">
          <label>Provider organization *</label>
          <input id="addSchProvider" required placeholder="Embassy of France in India">
        </div>
        <div class="field">
          <label>Category</label>
          <select id="addSchCat">
            <option value="Government">Government</option>
            <option value="International">International</option>
            <option value="University">University</option>
            <option value="Private">Private</option>
          </select>
        </div>
        <div class="field">
          <label>Country / Region</label>
          <input id="addSchCountry" placeholder="France">
        </div>
        <div class="field">
          <label>Cutoff deadline (optional)</label>
          <input id="addSchDate" type="date">
        </div>
        <div class="field full">
          <label>Official website URL *</label>
          <input id="addSchUrl" type="url" required placeholder="https://www.inde.campusfrance.org/">
        </div>
        <div class="field full">
          <label>Eligibility requirements</label>
          <textarea id="addSchElig" rows="2" placeholder="Admitted full-time graduate applicant…"></textarea>
        </div>
        <div class="field full">
          <label>Funding overview</label>
          <textarea id="addSchFund" rows="2" placeholder="Tuition waiver and monthly allowance per official scheme…"></textarea>
        </div>
        <div class="field full form-actions">
          <button type="submit" class="primary">Publish verified scholarship →</button>
          <button type="button" id="cancelAddSchBtn" class="ghost-btn">Cancel</button>
        </div>
      </form>`
  });
  $('cancelAddSchBtn').onclick = closeModal;
  $('addSchForm').onsubmit = async (e) => {
    e.preventDefault();
    try {
      await api('/api/admin/scholarships', {
        method: 'POST',
        body: JSON.stringify({
          title: $('addSchTitle').value.trim(),
          provider: $('addSchProvider').value.trim(),
          category: $('addSchCat').value,
          country: $('addSchCountry').value.trim(),
          deadlineDate: $('addSchDate').value,
          officialUrl: $('addSchUrl').value.trim(),
          eligibility: $('addSchElig').value.trim(),
          fundingSummary: $('addSchFund').value.trim()
        })
      });
      closeModal();
      toast('Verified scholarship published!');
      await loadAdminDashboard();
    } catch (err) {
      toast(err.message);
    }
  };
};

function renderAdminUsersTable() {
  const q = $('adminUserSearch').value.trim().toLowerCase();
  const locQ = $('adminLocFilter').value.trim().toLowerCase();
  const roleFilter = $('adminRoleFilter').value;
  const isSuper = state.user?.role === 'superadmin';

  let list = state.adminUsers;
  if (roleFilter !== 'all') list = list.filter((u) => u.role === roleFilter);
  if (q) {
    list = list.filter((u) =>
      [u.name, u.email, u.role, u.institution].some((v) => String(v || '').toLowerCase().includes(q))
    );
  }
  if (locQ) {
    list = list.filter((u) =>
      [u.institution, u.institutionDetails?.city, u.institutionDetails?.state, u.institutionDetails?.country, u.residenceCountry]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(locQ))
    );
  }

  $('adminUserCount').textContent = `${list.length} users`;
  const box = $('adminUsersList');
  if (!list.length) {
    box.innerHTML = '<div class="empty">No users match your filter.</div>';
    return;
  }

  box.innerHTML = `
    <table class="data-table">
      <thead>
        <tr>
          <th>User</th>
          <th>Status</th>
          <th>Apps</th>
          <th>Role</th>
          <th>Actions</th>
        </tr>
      </thead>
      <tbody>
        ${list
          .map((u) => {
            const isSelf = u.id === state.user.id;
            const lockedForCollegeAdmin = !isSuper && ['admin', 'superadmin'].includes(u.role);
            const statusText = !u.active
              ? 'Suspended'
              : u.role === 'teacher' && u.approvalStatus === 'pending'
                ? 'Pending Approval'
                : u.approvalStatus === 'rejected'
                  ? 'Declined'
                  : u.verified
                    ? 'Active'
                    : 'Unverified';
            const statusCls = !u.active || u.approvalStatus === 'rejected'
              ? 'suspended'
              : statusText === 'Pending Approval'
                ? 'under-review'
                : 'accepted';

            return `
            <tr>
              <td>
                <b>${esc(u.name)}</b> ${isSelf ? '<span class="mini-pill">You</span>' : ''}<br>
                <small style="color:var(--muted)">${esc(u.email)}${u.institution ? ` · ${esc(u.institution)}` : ''}</small>
              </td>
              <td><span class="status ${statusCls}">${statusText}</span></td>
              <td>${u.applicationCount}</td>
              <td>
                <select class="table-select admin-role-select" data-id="${esc(u.id)}" ${isSelf || lockedForCollegeAdmin ? 'disabled' : ''}>
                  <option value="student" ${u.role === 'student' ? 'selected' : ''}>Student</option>
                  <option value="teacher" ${u.role === 'teacher' ? 'selected' : ''}>Teacher</option>
                  ${isSuper || u.role === 'admin' ? `<option value="admin" ${u.role === 'admin' ? 'selected' : ''}>College Admin</option>` : ''}
                  ${isSuper || u.role === 'superadmin' ? `<option value="superadmin" ${u.role === 'superadmin' ? 'selected' : ''}>Super Admin</option>` : ''}
                </select>
              </td>
              <td>
                <div class="row-actions">
                  ${
                    !isSelf && !lockedForCollegeAdmin
                      ? `
                    <button type="button" class="ghost-btn small admin-toggle-active" data-id="${esc(u.id)}" data-active="${u.active}">${u.active ? 'Suspend' : 'Activate'}</button>
                    <button type="button" class="danger-btn admin-del-user" data-id="${esc(u.id)}" data-name="${esc(u.name)}">Delete</button>`
                      : '<small style="color:var(--muted-2)">Protected</small>'
                  }
                </div>
              </td>
            </tr>`;
          })
          .join('')}
      </tbody>
    </table>`;

  box.querySelectorAll('.admin-role-select').forEach((sel) => {
    sel.onchange = async () => {
      try {
        await api(`/api/admin/users/${sel.dataset.id}/role`, {
          method: 'PATCH',
          body: JSON.stringify({ role: sel.value })
        });
        toast(`Updated user role to ${roleLabel(sel.value)}`);
        await loadAdminDashboard();
      } catch (err) {
        toast(err.message);
        await loadAdminDashboard();
      }
    };
  });

  box.querySelectorAll('.admin-toggle-active').forEach((btn) => {
    btn.onclick = async () => {
      const nextActive = btn.dataset.active !== 'true';
      try {
        await api(`/api/admin/users/${btn.dataset.id}/status`, {
          method: 'PATCH',
          body: JSON.stringify({ active: nextActive })
        });
        toast(nextActive ? 'User activated' : 'User suspended');
        await loadAdminDashboard();
      } catch (err) {
        toast(err.message);
      }
    };
  });

  box.querySelectorAll('.admin-del-user').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm(`Delete user "${btn.dataset.name}" and all their applications?`)) return;
      try {
        await api(`/api/admin/users/${btn.dataset.id}`, { method: 'DELETE' });
        toast('User deleted');
        await loadAdminDashboard();
      } catch (err) {
        toast(err.message);
      }
    };
  });
}

$('adminUserSearch').oninput = renderAdminUsersTable;
$('adminLocFilter').oninput = renderAdminUsersTable;
$('adminRoleFilter').onchange = renderAdminUsersTable;

function openCreateAccountModal(defaultRole = 'teacher') {
  const isSuper = state.user?.role === 'superadmin';
  openModal({
    eyebrow: isSuper ? 'SUPER ADMIN · CREATE ACCOUNT' : 'ADMIN · CREATE ACCOUNT',
    title: defaultRole === 'admin' ? 'Create College Admin Account' : 'Create User Account',
    bodyHtml: `
      <form id="createUserForm" class="form-grid">
        <div class="field full">
          <label>Full name *</label>
          <input id="newAdmName" required minlength="2" placeholder="Dr. Priya Nair">
        </div>
        <div class="field full">
          <label>Email address *</label>
          <input id="newAdmEmail" type="email" required placeholder="advisor@college.edu or name@outlook.com">
        </div>
        <div class="field">
          <label>Role *</label>
          <select id="newAdmRole">
            ${isSuper ? `<option value="admin" ${defaultRole === 'admin' ? 'selected' : ''}>College Admin</option>` : ''}
            <option value="teacher" ${defaultRole === 'teacher' ? 'selected' : ''}>Teacher</option>
            <option value="student" ${defaultRole === 'student' ? 'selected' : ''}>Student</option>
            ${isSuper ? `<option value="superadmin" ${defaultRole === 'superadmin' ? 'selected' : ''}>Super Admin</option>` : ''}
          </select>
        </div>
        <div class="field full inst-field-wrap">
          <label>College / Institution ${defaultRole === 'admin' ? '*' : ''}</label>
          <input id="newAdmInstitution" type="text" placeholder="Type 3+ chars to search global institutions…" autocomplete="off" ${!isSuper ? `value="${esc(state.user?.institution || '')}" readonly` : ''} ${defaultRole === 'admin' ? 'required' : ''}>
          <div id="newAdmInstDropdown" class="inst-dropdown hide"></div>
          <div id="newAdmInstSelected" class="inst-selected hide"></div>
        </div>
        <div class="field full">
          <label>Password (8+ chars, upper, lower &amp; number) *</label>
          <input id="newAdmPassword" type="password" required minlength="8" placeholder="Create strong password">
        </div>
        <div class="field full form-actions">
          <button type="submit" class="primary">Create verified account</button>
          <button type="button" id="cancelCreateUser" class="ghost-btn">Cancel</button>
          <span id="createUserMsg" class="msg inline-msg"></span>
        </div>
      </form>`
  });

  const modalInstAC = setupInstitutionAutocomplete({
    inputId: 'newAdmInstitution',
    dropdownId: 'newAdmInstDropdown',
    selectedId: 'newAdmInstSelected'
  });
  if (!isSuper && state.user?.institution) {
    modalInstAC.setSelected(state.user.institutionDetails || { id: state.user.institutionId || '', name: state.user.institution });
    modalInstAC.setDisabled(true);
  }

  $('cancelCreateUser').onclick = closeModal;
  $('createUserForm').onsubmit = async (e) => {
    e.preventDefault();
    const email = $('newAdmEmail').value.trim().toLowerCase();
    const role = $('newAdmRole').value;
    const selectedInst = modalInstAC.getSelected();
    if (!isValidEmail(email)) {
      setMsg('createUserMsg', 'Please enter a valid email address.');
      return;
    }
    if (role === 'admin' && !selectedInst) {
      setMsg('createUserMsg', 'Please select a verified College / Institution from the search suggestions.');
      return;
    }
    setMsg('createUserMsg', 'Creating…');
    try {
      await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          name: $('newAdmName').value.trim(),
          email,
          role,
          institution: $('newAdmInstitution').value.trim(),
          institutionData: selectedInst,
          password: $('newAdmPassword').value
        })
      });
      closeModal();
      toast('Account created successfully');
      await loadAdminDashboard();
    } catch (err) {
      setMsg('createUserMsg', err.message);
    }
  };
}

$('openCreateUserBtn').onclick = () => openCreateAccountModal('teacher');
$('openCreateCollegeAdminBtn').onclick = () => openCreateAccountModal('admin');

// Module 10: Admin Audit Logs, Settings, Backups & Theme Toggle
$('adminExportAnalyticsBtn').onclick = () => {
  window.open('/api/admin/export/analytics.csv', '_blank', 'noopener,noreferrer');
};

async function loadAdminAuditLogs() {
  try {
    const severity = $('adminAuditSeverity')?.value || 'all';
    const q = $('adminAuditSearch')?.value.trim() || '';
    const params = new URLSearchParams();
    if (severity !== 'all') params.set('severity', severity);
    if (q) params.set('q', q);

    const data = await api(`/api/admin/audit-logs?${params.toString()}`);
    const logs = data.logs || [];
    $('adminAuditCount').textContent = `${data.total ?? logs.length} security events`;
    const box = $('adminAuditList');
    if (!logs.length) {
      box.innerHTML = '<div class="empty">No matching audit log events recorded.</div>';
      return;
    }
    box.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Time</th>
            <th>Actor</th>
            <th>Action</th>
            <th>Details</th>
            <th>Severity &amp; IP</th>
          </tr>
        </thead>
        <tbody>
          ${logs
            .slice(0, 60)
            .map(
              (l) => `
            <tr>
              <td><small style="color:var(--muted)">${new Date(l.createdAt).toLocaleString()}</small></td>
              <td><b>${esc(l.actorName || 'System')}</b><br><small style="color:var(--muted)">${esc(l.actorRole || '')}</small></td>
              <td><code>${esc(l.action)}</code></td>
              <td>${esc(l.details || '—')}${l.institution ? `<br><small style="color:var(--muted)">${esc(l.institution)}</small>` : ''}</td>
              <td><span class="status ${l.severity === 'alert' ? 'rejected' : l.severity === 'warn' ? 'under-review' : 'accepted'}">${esc(l.severity || 'info')}</span><br><small style="color:var(--muted)">${esc(l.ip || '')}</small></td>
            </tr>`
            )
            .join('')}
        </tbody>
      </table>`;
  } catch {
    // ignore if non-admin
  }
}

let auditTimer = null;
$('adminAuditSearch').oninput = () => {
  clearTimeout(auditTimer);
  auditTimer = setTimeout(loadAdminAuditLogs, 220);
};
$('adminAuditSeverity').onchange = loadAdminAuditLogs;

async function loadSuperAdminSettingsAndBackups() {
  try {
    const [settings, backupsData] = await Promise.all([api('/api/admin/settings'), api('/api/admin/backups')]);
    $('setTagline').value = settings.tagline || '';
    $('setMaxUploadMb').value = settings.maxUploadMb || 5;
    $('setReminderDays').value = settings.reminderDaysBeforeDeadline || 14;
    $('setGlobalComm').checked = settings.communityEnabled !== false;
    $('setAllowTeacherSignup').checked = settings.allowTeacherSignup !== false;

    const backups = backupsData.backups || [];
    const box = $('adminBackupsList');
    if (!backups.length) {
      box.className = 'list empty';
      box.textContent = 'No snapshots recorded yet.';
    } else {
      box.className = 'list';
      box.innerHTML = backups
        .slice(0, 10)
        .map(
          (b) => `
          <div class="row">
            <div class="row-info"><b>${esc(b.filename)}</b><small>${Math.max(1, Math.round((b.sizeBytes || 0) / 1024))} KB · ${new Date(b.createdAt).toLocaleString()}</small></div>
            <span class="status accepted">Saved</span>
          </div>`
        )
        .join('');
    }
  } catch {
    // ignore
  }
}

$('adminSettingsForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api('/api/admin/settings', {
      method: 'PATCH',
      body: JSON.stringify({
        tagline: $('setTagline').value.trim(),
        maxUploadMb: Number($('setMaxUploadMb').value),
        reminderDaysBeforeDeadline: Number($('setReminderDays').value),
        communityEnabled: $('setGlobalComm').checked,
        allowTeacherSignup: $('setAllowTeacherSignup').checked
      })
    });
    playUiSound('success');
    setMsg('adminSettingsMsg', 'Platform settings updated!', true);
    toast('Settings saved');
  } catch (err) {
    setMsg('adminSettingsMsg', err.message);
  }
};

$('adminBackupBtn').onclick = async () => {
  try {
    const out = await api('/api/admin/backups', { method: 'POST', body: '{}' });
    playUiSound('success');
    toast(`Snapshot created: ${out.backup?.filename || 'backup.json'}`);
    await loadSuperAdminSettingsAndBackups();
  } catch (err) {
    toast(err.message);
  }
};

// Centralized Dark / Light Theme Controller (works uniformly on Sign-in, Sign-up, and all Dashboards)
function applyTheme(theme) {
  const mode = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', mode);
  try {
    localStorage.setItem('edutrack_theme', mode);
  } catch {
    // ignore storage quota errors
  }
  const meta = $('colorSchemeMeta');
  if (meta) meta.setAttribute('content', mode);
  document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
    btn.textContent = mode === 'light' ? '☀ Light' : '🌙 Dark';
    btn.setAttribute('aria-pressed', mode === 'light' ? 'true' : 'false');
    btn.title = mode === 'light' ? 'Switch to Dark Mode' : 'Switch to Light Mode';
  });
  syncRecaptchaWidgetsTheme();
}

applyTheme(
  (() => {
    try {
      return localStorage.getItem('edutrack_theme') || 'dark';
    } catch {
      return 'dark';
    }
  })()
);

document.querySelectorAll('[data-theme-toggle]').forEach((btn) => {
  btn.addEventListener('click', () => {
    playUiSound('click');
    const next = document.documentElement.getAttribute('data-theme') === 'light' ? 'dark' : 'light';
    applyTheme(next);
  });
});

// Updates & Scoped Announcements
async function loadUpdates() {
  const role = state.user?.role;
  const canPost = ['superadmin', 'admin', 'teacher'].includes(role);
  $('composeUpdateCard').classList.toggle('hide', !canPost);

  if (role === 'superadmin') {
    $('composeUpdateTitle').textContent = 'Broadcast Global Update';
    $('composeUpdateDesc').textContent = 'Send workshops, hackathons, opportunities, or application notices across the platform.';
    $('annAudienceWrap').classList.remove('hide');
    $('annAudience').innerHTML = '<option value="all">Both Teachers &amp; Students</option><option value="students">Students only</option><option value="teachers">Teachers only</option>';
  } else if (role === 'admin') {
    $('composeUpdateTitle').textContent = `Post College Update (${state.user?.institution || 'Your College'})`;
    $('composeUpdateDesc').textContent = 'Sent only to students and teachers of your own college.';
    $('annAudienceWrap').classList.remove('hide');
    $('annAudience').innerHTML = '<option value="students">College Students</option><option value="all">College Students &amp; Teachers</option>';
  } else if (role === 'teacher') {
    $('composeUpdateTitle').textContent = `Send Update to College Students (${state.user?.institution || 'Set College in Profile'})`;
    $('composeUpdateDesc').textContent = 'Only students in your own college will see this update.';
    $('annAudienceWrap').classList.add('hide');
  }

  try {
    const list = await api('/api/announcements');
    $('updatesCount').textContent = `${list.length} ${list.length === 1 ? 'update' : 'updates'}`;
    const box = $('announcementsList');
    if (!list.length) {
      box.className = 'list empty';
      box.textContent = 'No announcements or updates yet.';
      return;
    }

    box.className = 'list';
    box.innerHTML = list
      .map((a) => {
        const url = safeUrl(a.link);
        const scopeText = a.institution ? `College: ${a.institution}` : 'Platform Broadcast';
        const canForward = role === 'teacher' && a.authorRole === 'superadmin' && state.user?.institution;
        const canDelete = a.authorId === state.user?.id || role === 'superadmin';
        return `
        <div class="row">
          <div class="uni-icon">✦</div>
          <div class="row-info">
            <b>${esc(a.title)} <span class="status applied">${esc(a.category)}</span></b>
            <small>${esc(a.authorName)} (${esc(roleLabel(a.authorRole))}) · ${esc(scopeText)} · ${new Date(a.createdAt).toLocaleDateString()}</small>
            <div style="margin-top:6px;font-size:13px;color:var(--ink-2);line-height:1.55">${esc(a.body)}</div>
          </div>
          <div class="row-actions">
            ${url ? `<a class="ghost-btn small" style="text-decoration:none" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Open Link ↗</a>` : ''}
            ${canForward ? `<button type="button" class="ghost-btn small forward-ann-btn" data-id="${esc(a.id)}">Forward to My Students</button>` : ''}
            ${canDelete ? `<button type="button" class="danger-btn del-ann-btn" data-id="${esc(a.id)}">Delete</button>` : ''}
          </div>
        </div>`;
      })
      .join('');

    box.querySelectorAll('.forward-ann-btn').forEach((btn) => {
      btn.onclick = async () => {
        const orig = list.find((x) => x.id === btn.dataset.id);
        if (!orig) return;
        try {
          await api('/api/announcements', {
            method: 'POST',
            body: JSON.stringify({
              title: `[Forwarded] ${orig.title}`.slice(0, 140),
              category: orig.category,
              body: orig.body,
              link: orig.link || '',
              forwardedFromId: orig.id
            })
          });
          toast(`Forwarded to ${state.user.institution} students!`);
          playUiSound('success');
          await loadUpdates();
        } catch (err) {
          toast(err.message);
        }
      };
    });

    box.querySelectorAll('.del-ann-btn').forEach((btn) => {
      btn.onclick = async () => {
        try {
          await api(`/api/announcements/${btn.dataset.id}`, { method: 'DELETE' });
          toast('Update removed');
          await loadUpdates();
        } catch (err) {
          toast(err.message);
        }
      };
    });
  } catch (err) {
    toast(err.message);
  }
}

$('announcementForm').onsubmit = async (e) => {
  e.preventDefault();
  setMsg('annMsg', 'Publishing…');
  try {
    await api('/api/announcements', {
      method: 'POST',
      body: JSON.stringify({
        title: $('annTitle').value.trim(),
        category: $('annCategory').value,
        targetAudience: $('annAudience').value,
        link: $('annLink').value.trim(),
        body: $('annBody').value.trim()
      })
    });
    $('announcementForm').reset();
    setMsg('annMsg', 'Update published!', true);
    toast('Announcement published');
    playUiSound('success');
    await loadUpdates();
  } catch (err) {
    playUiSound('error');
    setMsg('annMsg', err.message);
  }
};

// Teacher <-> Student Direct College Messaging
let activePeer = null;

async function loadMessagesPage() {
  const role = state.user?.role;
  $('contactsHeading').textContent = role === 'student' ? 'College Teachers' : 'College Students';
  $('messagesSubtitle').textContent = state.user?.institution
    ? `Direct messaging within ${state.user.institution}`
    : 'Set your College / Institution in Profile & Settings to contact your college.';

  try {
    const contacts = await api('/api/contacts');
    const box = $('contactsList');
    if (!contacts.length) {
      box.className = 'list empty';
      box.textContent = state.user?.institution
        ? `No ${role === 'student' ? 'approved teachers' : 'verified students'} found in ${state.user.institution} yet.`
        : 'Add your College / Institution in Profile first.';
      $('directMessageForm').classList.add('hide');
      $('directMessagesBox').innerHTML = '';
      return;
    }

    box.className = 'list';
    box.innerHTML = contacts
      .map(
        (c) => `
      <div class="row contact-row ${activePeer?.id === c.id ? 'active' : ''}" data-id="${esc(c.id)}">
        <div class="uni-icon">${esc((c.name || 'U')[0].toUpperCase())}</div>
        <div class="row-info">
          <b>${esc(c.name)}</b>
          <small>${esc(c.email)}</small>
        </div>
      </div>`
      )
      .join('');

    box.querySelectorAll('.contact-row').forEach((row) => {
      row.onclick = () => {
        activePeer = contacts.find((c) => c.id === row.dataset.id);
        loadMessagesPage();
        if (activePeer) loadThread(activePeer);
      };
    });

    if (!activePeer && contacts.length) {
      activePeer = contacts[0];
      loadThread(activePeer);
    } else if (activePeer) {
      loadThread(activePeer);
    }
  } catch (err) {
    toast(err.message);
  }
}

async function loadThread(peer) {
  $('activePeerName').textContent = peer.name;
  $('activePeerMeta').textContent = `${roleLabel(peer.role)} · ${peer.institution}`;
  $('directMessageForm').classList.remove('hide');

  try {
    const thread = await api(`/api/messages?peerId=${encodeURIComponent(peer.id)}`);
    const box = $('directMessagesBox');
    if (!thread.length) {
      box.innerHTML = '<div class="empty">No messages yet. Start the conversation below!</div>';
      return;
    }
    box.innerHTML = thread
      .map((m) => {
        const isMine = m.senderId === state.user?.id;
        return `<div class="bubble ${isMine ? 'me' : 'ai'}"><div>${esc(m.text)}</div><small style="opacity:.7;font-size:10px">${esc(m.senderName)} · ${new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</small></div>`;
      })
      .join('');
    box.scrollTop = box.scrollHeight;
  } catch (err) {
    toast(err.message);
  }
}

$('directMessageForm').onsubmit = async (e) => {
  e.preventDefault();
  if (!activePeer) return;
  const text = $('directMessageInput').value.trim();
  if (!text) return;
  try {
    await api('/api/messages', {
      method: 'POST',
      body: JSON.stringify({ peerId: activePeer.id, text })
    });
    $('directMessageInput').value = '';
    playUiSound('success');
    await loadThread(activePeer);
  } catch (err) {
    playUiSound('error');
    toast(err.message);
  }
};

// Official Welcome 10-Second Countdown Popup
let welcomeTimerId = null;

async function startOfficialWelcomePopup(forceShow = false) {
  const overlay = $('welcomeOverlay');
  const confirmBtn = $('welcomeConfirmBtn');
  const bar = $('welcomeProgressBar');
  const countdownEl = $('welcomeCountdownText');
  const visitorEl = $('welcomeVisitorCount');
  const metaEl = $('welcomePlatformMeta');
  if (!overlay || !confirmBtn || !bar || !countdownEl) return;

  if (!forceShow && sessionStorage.getItem('edutrack_welcome_ack') === '1') {
    return;
  }

  overlay.classList.remove('hide');
  confirmBtn.disabled = true;
  confirmBtn.classList.remove('ready');
  confirmBtn.textContent = 'Yes, I Understood ✓';
  bar.style.width = '0%';

  try {
    const metrics = await api('/api/metrics/visit', { method: 'POST', body: '{}' });
    if (visitorEl) visitorEl.textContent = Number(metrics.totalVisitors || 1).toLocaleString('en-IN');
    if (metaEl) {
      metaEl.textContent = `${metrics.registeredUsers || 0} registered accounts · ${metrics.trackedApplications || 0} tracked applications`;
    }
  } catch {
    if (visitorEl) visitorEl.textContent = '1';
  }

  if (welcomeTimerId) clearInterval(welcomeTimerId);
  const DURATION_MS = 10000;
  const startedAt = Date.now();
  countdownEl.textContent = 'Please wait 10 seconds...';

  welcomeTimerId = setInterval(() => {
    const elapsed = Date.now() - startedAt;
    const pct = Math.min(100, (elapsed / DURATION_MS) * 100);
    const remainingSec = Math.max(0, Math.ceil((DURATION_MS - elapsed) / 1000));
    bar.style.width = `${pct.toFixed(1)}%`;

    if (remainingSec > 0) {
      countdownEl.textContent = `Please wait ${remainingSec} second${remainingSec === 1 ? '' : 's'}...`;
    } else {
      clearInterval(welcomeTimerId);
      welcomeTimerId = null;
      bar.style.width = '100%';
      countdownEl.textContent = 'Ready — click "Yes, I Understood ✓" to continue.';
      confirmBtn.disabled = false;
      confirmBtn.classList.add('ready');
      playUiSound('success');
    }
  }, 150);

  confirmBtn.onclick = () => {
    if (confirmBtn.disabled) return;
    sessionStorage.setItem('edutrack_welcome_ack', '1');
    overlay.classList.add('hide');
    playUiSound('click');
  };
}

const replayBtn = $('replayWelcomeBtn');
if (replayBtn) {
  replayBtn.onclick = () => {
    playUiSound('click');
    startOfficialWelcomePopup(true);
  };
}

// Bootstrap
(async () => {
  try {
    void startOfficialWelcomePopup(false);
    const [cfg, meData] = await Promise.all([api('/api/config'), api('/api/me')]);
    state.config = cfg;
    $('googleBadge').classList.toggle('hide', !!cfg.googleEnabled);

    const params = new URLSearchParams(location.search);
    if (params.has('authError')) {
      const code = params.get('authError');
      const msg =
        code === 'google-config'
          ? 'Google Sign-In is not configured yet in .env.'
          : code === 'suspended'
            ? 'Your account is suspended.'
            : code === 'pending-teacher'
              ? 'Your teacher account is pending admin approval.'
              : 'Google Sign-In failed. Please try again.';
      toast(msg);
      setMsg('loginMsg', msg);
    }

    if (meData.user) {
      await enterApp(meData.user);
    } else if (cfg.recaptchaEnabled) {
      void renderRecaptchaWidget('login');
    }
  } catch (err) {
    console.error('Initialization failed:', err);
    toast('Could not connect to server.');
  }
})();
