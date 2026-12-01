(function () {
  const $ = (s) => document.querySelector(s);
  const params = new URLSearchParams(location.search);
  const networkId = params.get('network');
  const mac = (params.get('mac') || '').trim().toUpperCase();
  let left = 0;
  let tick = null;
  let poll = null;

  const fmt = (s) => {
    s = Math.max(0, Math.floor(s));
    return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
      .map((v) => String(v).padStart(2, '0')).join(':');
  };

  function msg(text, kind) {
    const el = $('#msg');
    if (!text) { el.classList.add('hidden'); return; }
    el.textContent = text;
    el.className = 'msg ' + (kind || '');
  }

  function stopTimers() {
    clearInterval(tick); clearInterval(poll);
    tick = poll = null;
  }

  function showForm() {
    stopTimers();
    $('#status').classList.add('hidden');
    $('#tokenForm').classList.remove('hidden');
  }

  function render(v) {
    if (v.category === 'active') {
      $('#tokenForm').classList.add('hidden');
      msg('');
      $('#status').classList.remove('hidden');
      left = v.timeLeftSec;
      $('#timeLeft').textContent = fmt(left);
      $('#dataLeft').textContent = v.dataLeftMB == null ? 'Unlimited' : v.dataLeftMB + ' MB';
      if (!tick) tick = setInterval(() => {
        left -= 1;
        $('#timeLeft').textContent = fmt(left);
        if (left <= 0) check();
      }, 1000);
      if (!poll) poll = setInterval(check, 15000);
      return;
    }
    showForm();
    const texts = {
      pending: 'Enter your token key to start using this WiFi.',
      expired: 'Your token has expired. Enter a new token key to continue.',
      disconnected: 'Your access was stopped or the token was cancelled. Enter a new token key.'
    };
    msg(texts[v.category] || texts.pending, v.category === 'pending' ? '' : 'warn');
  }

  async function check() {
    try {
      const r = await fetch(`/api/status?networkId=${encodeURIComponent(networkId)}&mac=${encodeURIComponent(mac)}`);
      render(await r.json());
    } catch (err) {
      msg('You are offline. Reconnect to the WiFi and try again.', 'warn');
    }
  }

  $('#tokenForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = $('#code').value.trim();
    if (!code) return;
    try {
      const r = await fetch('/api/redeem', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ networkId, code, mac })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Something went wrong');
      $('#code').value = '';
      render(d);
    } catch (err) {
      const offline = err instanceof TypeError;
      msg(offline ? 'You are offline. Reconnect to the WiFi and try again.' : err.message, 'error');
    }
  });

  $('#reenter').addEventListener('click', () => { showForm(); msg(''); });

  if (!networkId) {
    msg('Open this page from the WiFi network you are connected to.', 'warn');
  } else if (!mac) {
    msg('We could not read your device. Reconnect to the WiFi and try again.', 'warn');
  } else {
    fetch('/api/network/' + encodeURIComponent(networkId))
      .then((r) => { if (!r.ok) throw new Error(); return r.json(); })
      .then((n) => {
        $('#netName').textContent = 'Network: ' + n.name;
        $('#tokenForm').classList.remove('hidden');
        check();
      })
      .catch(() => msg('This WiFi network is not registered with 42 tech, or you are offline.', 'warn'));
  }
})();
