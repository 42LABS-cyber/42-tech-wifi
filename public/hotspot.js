(function () {
  const $ = (s) => document.querySelector(s);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const list = $('#hotspotList');
  const form = $('#hotspotForm');
  if (!list || !form) return;

  async function request(path, options = {}) {
    const token = localStorage.getItem('adminToken') || '';
    const response = await fetch(path, {
      method: options.method || 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
      body: options.body ? JSON.stringify(options.body) : undefined
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'Request failed');
    return data;
  }

  function render(hotspots) {
    if (!hotspots.length) {
      list.innerHTML = '<p class="small">No personal hotspots registered yet.</p>';
      return;
    }
    list.innerHTML = hotspots.map(h => `
      <article class="hotspot-card">
        <div class="hotspot-head">
          <div><strong>${esc(h.name)}</strong>
            <div class="small">SSID: ${esc(h.ssid || 'Not set')} · Device: ${esc(h.model || 'Not set')}</div>
            <div class="small">${(h.devices || []).length} manually registered device(s)</div>
          </div>
          <span class="badge b-active">Personal</span>
        </div>
        <form class="hotspot-profile-form" data-edit-hotspot="${esc(h.id)}">
          <label>Hotspot name<input name="name" maxlength="60" value="${esc(h.name)}" required></label>
          <div class="row">
            <label>SSID<input name="ssid" maxlength="32" value="${esc(h.ssid || '')}"></label>
            <label>Phone / model<input name="model" maxlength="80" value="${esc(h.model || '')}"></label>
          </div>
          <label>Notes<input name="notes" maxlength="500" value="${esc(h.notes || '')}"></label>
          <button class="small-btn ghost" type="submit">Save profile</button>
        </form>
        <div class="hotspot-actions">
          <button class="small-btn ghost" data-refresh-hotspots>Refresh</button>
          <button class="small-btn danger" data-delete-hotspot="${esc(h.id)}">Remove record</button>
        </div>
        <form class="hotspot-device-form" data-add-device="${esc(h.id)}">
          <input name="label" maxlength="60" placeholder="Device label (e.g. My laptop)" required>
          <input name="mac" maxlength="17" placeholder="MAC address (optional)">
          <input name="dataLimitMB" type="number" min="0" placeholder="Data limit MB (0 = none)">
          <button class="small-btn" type="submit">Add device</button>
        </form>
        <div class="hotspot-devices">
          ${(h.devices || []).length ? h.devices.map(d => `
            <div class="hotspot-device">
              <div><strong>${esc(d.label)}</strong><div class="small">${esc(d.mac || 'No MAC recorded')} · ${d.dataLimitMB ? esc(d.dataLimitMB) + ' MB limit' : 'No limit'}</div></div>
              <div class="btns">
                <button class="small-btn ${d.status === 'blocked' ? '' : 'danger'}" data-toggle-device="${esc(h.id)}" data-device-id="${esc(d.id)}" data-status="${d.status === 'blocked' ? 'allowed' : 'blocked'}">${d.status === 'blocked' ? 'Allow' : 'Block'}</button>
                <button class="small-btn ghost" data-remove-device="${esc(h.id)}" data-device-id="${esc(d.id)}">Remove</button>
              </div>
            </div>`).join('') : '<p class="small">Add devices you want to track in this hotspot inventory.</p>'}
        </div>
      </article>`).join('');
  }

  async function load() {
    try { render(await request('/api/admin/hotspots')); }
    catch (error) { list.innerHTML = '<p class="msg error">' + esc(error.message) + '</p>'; }
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(form).entries());
    try {
      await request('/api/admin/hotspots', { method: 'POST', body: data });
      form.reset();
      await load();
    } catch (error) { alert(error.message); }
  });

  list.addEventListener('submit', async event => {
    const profile = event.target.closest('[data-edit-hotspot]');
    const device = event.target.closest('[data-add-device]');
    if (!profile && !device) return;
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.target).entries());
    try {
      if (profile) {
        await request('/api/admin/hotspots/' + encodeURIComponent(profile.dataset.editHotspot), { method: 'PATCH', body });
      } else {
        await request('/api/admin/hotspots/' + encodeURIComponent(device.dataset.addDevice) + '/devices', { method: 'POST', body });
      }
      await load();
    } catch (error) { alert(error.message); }
  });

  list.addEventListener('click', async event => {
    const refresh = event.target.closest('[data-refresh-hotspots]');
    const removeHotspot = event.target.closest('[data-delete-hotspot]');
    const toggle = event.target.closest('[data-toggle-device]');
    const removeDevice = event.target.closest('[data-remove-device]');
    try {
      if (refresh) return load();
      if (removeHotspot && confirm('Remove this hotspot record and its device list?')) {
        await request('/api/admin/hotspots/' + encodeURIComponent(removeHotspot.dataset.deleteHotspot), { method: 'DELETE' });
      } else if (toggle) {
        await request('/api/admin/hotspots/' + encodeURIComponent(toggle.dataset.toggleDevice) + '/devices/' + encodeURIComponent(toggle.dataset.deviceId), { method: 'PATCH', body: { status: toggle.dataset.status } });
      } else if (removeDevice && confirm('Remove this device from the inventory?')) {
        await request('/api/admin/hotspots/' + encodeURIComponent(removeDevice.dataset.removeDevice) + '/devices/' + encodeURIComponent(removeDevice.dataset.deviceId), { method: 'DELETE' });
      } else return;
      await load();
    } catch (error) { alert(error.message); }
  });

  window.addEventListener('storage', event => { if (event.key === 'adminToken') load(); });
  load();
})();