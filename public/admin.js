(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MB = 1;
  let token = localStorage.getItem('adminToken') || '';
  let current = null;
  let timer = null;

  const fmtSec = (s) => {
    s = Math.max(0, Math.floor(s));
    const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600),
          m = Math.floor((s % 3600) / 60), x = s % 60;
    if (d) return `${d}d ${h}h ${m}m`;
    return [h, m, x].map((v) => String(v).padStart(2, '0')).join(':');
  };
  const fmtDate = (ts) => (ts ? new Date(ts).toLocaleString() : '—');
  const badge = (cat) => `<span class="badge b-${esc(cat)}">${esc(cat)}</span>`;

  function toast(text, isError) {
    const old = document.getElementById('toast');
    if (old) old.remove();
    const el = document.createElement('div');
    el.id = 'toast';
    el.className = 'msg ' + (isError ? 'error' : 'ok');
    el.style.cssText = 'position:fixed;left:50%;bottom:20px;transform:translateX(-50%);z-index:60;max-width:90%;box-shadow:0 8px 24px rgba(0,0,0,.3)';
    el.textContent = text;
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3500);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      method: opts.method || 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    if (res.status === 401) { logout(); throw new Error('Session expired. Please log in again.'); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  // ----- auth -----
  $('#loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const r = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: f.username.value, password: f.password.value })
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error);
      token = d.token;
      localStorage.setItem('adminToken', token);
      f.reset();
      showApp();
    } catch (err) {
      toast(err.message || 'Login failed', true);
    }
  });

  $('#logoutBtn').addEventListener('click', () => {
    fetch('/api/admin/logout', { method: 'POST', headers: { Authorization: 'Bearer ' + token } }).catch(() => {});
    logout();
  });

  function logout() {
    token = '';
    localStorage.removeItem('adminToken');
    clearInterval(timer);
    current = null;
    $('#app').classList.add('hidden');
    $('#login').classList.remove('hidden');
    $('#manage').classList.add('hidden');
  }

  function showApp() {
    $('#login').classList.add('hidden');
    $('#app').classList.remove('hidden');
    loadNetworks();
    loadAnalytics();\n    loadCommerce();
  }

  async function loadAnalytics() {
    try {
      const a = await api('/api/admin/analytics');
      $('#analytics').innerHTML = [
        ['Networks', a.networks],
        ['Connected now', a.activeDevices],
        ['Devices seen', a.devices],
        ['Tokens total', a.tokenCounts.total],
        ['Tokens active', a.tokenCounts.active],
        ['Tokens unused', a.tokenCounts.unused],
        ['Data used', a.totalDataUsedMB + ' MB'],
        ['Hotspots', a.hotspots]
      ].map(([label, value]) => `<div class="stat"><span class="small">${esc(label)}</span><strong>${esc(value)}</strong></div>`).join('');
    } catch (err) {
      $('#analytics').innerHTML = '<p class="small">Analytics unavailable: ' + esc(err.message) + '</p>';
    }
  }

  // ----- networks -----
  async function loadNetworks() {
    try {
      const list = await api('/api/admin/networks');
      renderNetworks(list);
    } catch (err) { toast(err.message, true); }
  }

  function renderNetworks(list) {
    $('#networkList').innerHTML = list.length ? list.map((n) => `
      <div class="net-card ${current === n.id ? 'selected' : ''}">
        <div>
          <strong>${esc(n.name)}</strong>
          <div class="small">SSID: ${esc(n.ssid || '—')}</div>
          <div class="small">Active: ${n.activeDevices} · Devices: ${n.deviceCount} · Tokens: ${n.tokenCount}</div>
        </div>
        <details class="small"><summary>Router secret (for the gateway)</summary><code>${esc(n.secret)}</code></details>
        <div class="btns">
          <button class="small-btn" data-manage="${esc(n.id)}" data-name="${esc(n.name)}">Manage</button>
          <button class="small-btn danger" data-dereg="${esc(n.id)}" data-name="${esc(n.name)}">Deregister</button>
        </div>
      </div>`).join('') : '<p class="small">No networks yet. Register your WiFi network above.</p>';
  }

  $('#netForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    try {
      const n = await api('/api/admin/networks', {
        method: 'POST',
        body: { name: f.name.value, ssid: f.ssid.value }
      });
      f.reset();
      toast('Network registered');
      await loadNetworks();
      openNetwork(n.id, n.name);
    } catch (err) { toast(err.message, true); }
  });

  $('#networkList').addEventListener('click', async (e) => {
    const m = e.target.closest('[data-manage]');
    const d = e.target.closest('[data-dereg]');
    if (m) return openNetwork(m.dataset.manage, m.dataset.name);
    if (d) {
      if (!confirm(`Deregister "${d.dataset.name}"? All its tokens and devices will be removed.`)) return;
      try {
        await api(`/api/admin/networks/${d.dataset.dereg}`, { method: 'DELETE' });
        if (current === d.dataset.dereg) { current = null; clearInterval(timer); $('#manage').classList.add('hidden'); }
        toast('Network deregistered');
        loadNetworks();
      } catch (err) { toast(err.message, true); }
    }
  });

  function openNetwork(id, name) {
    current = id;
    $('#manageTitle').textContent = 'Manage: ' + name;
    $('#manage').classList.remove('hidden');
    $('#newToken').classList.add('hidden');
    loadDetails();
    loadNetworks();
    clearInterval(timer);
    timer = setInterval(() => { if (current) { loadDetails(); } }, 10000);
    $('#manage').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  // ----- tokens -----
  $('#tokenForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const f = e.target;
    const minutes = Math.floor(Number(f.durationValue.value) * Number(f.durationUnit.value));
    try {
      const t = await api(`/api/admin/networks/${current}/tokens`, {
        method: 'POST',
        body: { durationMinutes: minutes, dataMB: Number(f.dataMB.value) || 0 }
      });
      const box = $('#newToken');
      box.classList.remove('hidden');
      box.innerHTML = `New token key<br><strong>${esc(t.code)}</strong><div class="small">Valid for ${fmtSec(t.durationMinutes * 60)} after first use${t.dataMB ? ' · ' + t.dataMB + ' MB' : ' · unlimited data'}</div>`;
      loadDetails();
    } catch (err) { toast(err.message, true); }
  });

  async function revokeToken(code) {
    if (!confirm('Cancel token ' + code + '?')) return;
    try {
      await api(`/api/admin/networks/${current}/tokens/${encodeURIComponent(code)}`, { method: 'DELETE' });
      toast('Token cancelled');
      loadDetails();
    } catch (err) { toast(err.message, true); }
  }

  const TOKEN_LABEL = { unused: 'unused', active: 'active', expired: 'expired', revoked: 'revoked' };

  function renderTokens(list) {
    if (!list.length) { $('#tokenTable').innerHTML = '<p class="small">No tokens yet.</p>'; return; }
    $('#tokenTable').innerHTML = `
      <table>
        <thead><tr><th>Token</th><th>Status</th><th>Duration</th><th>Data</th><th>Used by</th><th>Expires</th><th></th></tr></thead>
        <tbody>${list.map((t) => `
          <tr>
            <td><code>${esc(t.code)}</code></td>
            <td><span class="badge b-${t.status === 'unused' ? 'unused' : t.status === 'active' ? 'active' : t.status === 'expired' ? 'expired' : 'disconnected'}">${esc(TOKEN_LABEL[t.status])}</span></td>
            <td>${esc(fmtSec(t.durationMinutes * 60))}</td>
            <td>${t.dataMB ? esc(t.usedMB + ' / ' + t.dataMB + ' MB') : esc(t.usedMB + ' MB / ∞')}</td>
            <td>${esc(t.deviceMac || '—')}</td>
            <td>${esc(fmtDate(t.expiresAt))}</td>
            <td>${t.status === 'unused' || t.status === 'active' ? `<button class="small-btn ghost" data-revoke="${esc(t.code)}">Cancel</button>` : ''}</td>
          </tr>`).join('')}
        </tbody>
      </table>`;
  }

  $('#tokenTable').addEventListener('click', (e) => {
    const b = e.target.closest('[data-revoke]');
    if (b) revokeToken(b.dataset.revoke);
  });

  // ----- devices -----
  function deviceRows(list, withAction) {
    return `
      <div class="table-wrap"><table>
        <thead><tr><th>Device (MAC)</th><th>IP</th><th>Data used</th><th>Data left</th><th>Time left</th><th>Token</th>${withAction ? '<th></th>' : ''}</tr></thead>
        <tbody>${list.map((d) => `
          <tr>
            <td><code>${esc(d.mac)}</code></td>
            <td>${esc(d.ip || '—')}</td>
            <td>${esc(d.usedMB)} MB</td>
            <td>${d.dataLeftMB == null ? '∞' : esc(d.dataLeftMB) + ' MB'}</td>
            <td>${d.category === 'active' ? esc(fmtSec(d.timeLeftSec)) : '—'}</td>
            <td>${d.tokenCode ? `<code>${esc(d.tokenCode)}</code>` : '—'}</td>
            ${withAction ? `<td><button class="small-btn danger" data-disconnect="${esc(d.mac)}">Disconnect</button></td>` : ''}
          </tr>`).join('')}
        </tbody>
      </table></div>`;
  }

  function renderDevices(groups) {
    const sections = [
      ['active', 'Active (connected with valid token)'],
      ['pending', 'Pending (connected, no token entered)'],
      ['expired', 'Expired (token used up or time over)'],
      ['disconnected', 'Disconnected']
    ];
    $('#devices').innerHTML = sections.map(([key, label]) => {
      const list = groups[key] || [];
      return `
        <div class="section-title">${badge(key)} <span>${esc(label)} — ${list.length}</span></div>
        ${list.length ? deviceRows(list, key !== 'disconnected') : '<p class="small">None</p>'}`;
    }).join('');
  }

  $('#devices').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-disconnect]');
    if (!b) return;
    if (!confirm('Disconnect ' + b.dataset.disconnect + '? Its token will be cancelled.')) return;
    try {
      await api(`/api/admin/networks/${current}/devices/${encodeURIComponent(b.dataset.disconnect)}/disconnect`, { method: 'POST' });
      toast('Device disconnected');
      loadDetails();
    } catch (err) { toast(err.message, true); }
  });

  async function loadDetails() {
    if (!current || !token) return;
    try {
      const [tokens, groups] = await Promise.all([
        api(`/api/admin/networks/${current}/tokens`),
        api(`/api/admin/networks/${current}/devices`)
      ]);
      renderTokens(tokens);
      renderDevices(groups);
    } catch (err) { toast(err.message, true); }
  }


  // ----- packages, vouchers and manual sales ledger -----
  async function loadCommerce() {
    try {
      const [packages, sales] = await Promise.all([api('/api/admin/packages'), api('/api/admin/sales')]);
      const active = packages.filter(p => p.active);
      $('#packageNetwork').innerHTML = (await api('/api/admin/networks')).map(n => `<option value="${esc(n.id)}">${esc(n.name)}</option>`).join('');
      $('#salePackage').innerHTML = active.map(p => `<option value="${esc(p.id)}">${esc(p.name)} — ${esc(p.price)} ${esc(p.currency)}</option>`).join('');
      $('#packageList').innerHTML = packages.length ? packages.map(p => `<div class="net-card"><strong>${esc(p.name)}</strong><span class="small">${esc(p.durationMinutes)} min · ${p.dataMB ? esc(p.dataMB)+' MB' : 'Unlimited'} · ${esc(p.price)} ${esc(p.currency)} · Recorded sales: ${esc(p.salesCount)}</span><div class="btns"><button class="small-btn" data-voucher-package="${esc(p.id)}">Generate vouchers</button><button class="small-btn ghost" data-package-active="${esc(p.id)}" data-active="${p.active ? 'false':'true'}">${p.active ? 'Deactivate':'Activate'}</button></div></div>`).join('') : '<p class="small">No packages created.</p>';
      $('#salesSummary').textContent = 'Operator-recorded totals: ' + Object.entries(sales.totals).map(([currency, amount]) => amount + ' ' + currency).join(' · ');
      $('#salesList').innerHTML = sales.sales.length ? '<table><thead><tr><th>Package</th><th>Qty</th><th>Amount</th><th>Method</th><th>Status</th></tr></thead><tbody>' + sales.sales.map(s => `<tr><td>${esc(s.packageName)}</td><td>${esc(s.quantity)}</td><td>${esc(s.amount)} ${esc(s.currency)}</td><td>${esc(s.paymentMethod)}</td><td>${esc(s.paymentStatus)}</td></tr>`).join('') + '</tbody></table>' : '<p class="small">No sales recorded.</p>';
    } catch (err) { toast('Commerce: ' + err.message, true); }
  }
  $('#packageForm').addEventListener('submit', async e => {
    e.preventDefault(); const f=e.target; const body=Object.fromEntries(new FormData(f).entries());
    try { await api('/api/admin/packages',{method:'POST',body}); f.reset(); await loadCommerce(); toast('Package saved'); }
    catch(err){toast(err.message,true);}
  });
  $('#saleForm').addEventListener('submit', async e => {
    e.preventDefault(); const f=e.target; const body=Object.fromEntries(new FormData(f).entries());
    try { const s=await api('/api/admin/sales',{method:'POST',body}); await loadCommerce(); toast('Sale recorded: '+s.amount+' '+s.currency); }
    catch(err){toast(err.message,true);}
  });
  $('#packageList').addEventListener('click', async e => {
    const v=e.target.closest('[data-voucher-package]'); const a=e.target.closest('[data-package-active]');
    try {
      if(v){ const quantity=Number(prompt('How many vouchers? (1–100)','10')); if(!Number.isInteger(quantity)||quantity<1||quantity>100)return; const result=await api('/api/admin/packages/'+encodeURIComponent(v.dataset.voucherPackage)+'/vouchers',{method:'POST',body:{quantity}}); const w=window.open('','_blank'); if(w){w.document.write('<pre>'+result.vouchers.map(x=>x.code).join('\n')+'</pre>');w.document.close();} toast(quantity+' voucher codes generated'); }
      if(a){await api('/api/admin/packages/'+encodeURIComponent(a.dataset.packageActive),{method:'PATCH',body:{active:a.dataset.active==='true'}}); await loadCommerce();}
    } catch(err){toast(err.message,true);}
  });
\n  // ----- install button -----
  window.addEventListener('beforeinstallprompt', () => $('#installBtn').classList.remove('hidden'));

  if (token) showApp();
})();
