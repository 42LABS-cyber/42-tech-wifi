// Shared by the main and admin pages: About dialog, service worker, install button.
(function () {
  const CONTACT = {
    creator: '42',
    whatsapp1: '0787089348',
    whatsapp2: '0778671161',
    call: '0778671161',
    email: 'samuelnyazungu42@gmail.com'
  };

  function ensureAbout() {
    if (document.getElementById('aboutModal')) return;
    const wa = (num) => 'https://wa.me/263' + num.replace(/^0/, '');
    const box = document.createElement('div');
    box.id = 'aboutModal';
    box.className = 'modal hidden';
    box.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="aboutTitle">
        <button class="close" id="closeAbout" aria-label="Close">&times;</button>
        <h2 id="aboutTitle">About 42 tech</h2>
        <p>42 tech WiFi is a token-based internet access system. Network owners register their WiFi,
           sell time and data through token keys, and users unlock access by entering a token.</p>
        <p><strong>Website created by:</strong> ${CONTACT.creator}</p>
        <ul class="contacts">
          <li>WhatsApp: <a href="${wa(CONTACT.whatsapp1)}" target="_blank" rel="noopener">${CONTACT.whatsapp1}</a>
              / <a href="${wa(CONTACT.whatsapp2)}" target="_blank" rel="noopener">${CONTACT.whatsapp2}</a></li>
          <li>Call: <a href="tel:${CONTACT.call}">${CONTACT.call}</a></li>
          <li>Email: <a href="mailto:${CONTACT.email}">${CONTACT.email}</a></li>
        </ul>
        <p class="small">&copy; 2026 42 tech. All rights reserved.</p>
      </div>`;
    document.body.appendChild(box);
    box.addEventListener('click', (e) => { if (e.target === box) box.classList.add('hidden'); });
    document.getElementById('closeAbout').addEventListener('click', () => box.classList.add('hidden'));
  }

  window.show42About = function () {
    ensureAbout();
    document.getElementById('aboutModal').classList.remove('hidden');
  };

  document.addEventListener('click', (e) => {
    if (e.target.closest('[data-about]')) window.show42About();
  });

  // Service worker for offline use and installability
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {});
    });
  }

  // Install-as-app button (shown only when the browser allows it)
  let deferredPrompt = null;
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    const btn = document.getElementById('installBtn');
    if (btn) btn.classList.remove('hidden');
  });
  document.addEventListener('click', async (e) => {
    if (!e.target.closest('#installBtn') || !deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    e.target.closest('#installBtn').classList.add('hidden');
  });
})();
