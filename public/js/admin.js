/* ===========================================================================
   MIDAS MARKET v1.2 - admin dashboard JS
   - Login gate
   - Left sidebar menu switching views (no full page reload)
   - Real-time 5-second background sync that ONLY updates data-bound regions,
     never input fields the admin is typing into
   - Products CRUD + duplicate button
   - Categories CRUD
   - Orders status updates + verify-payment button
   - Tickets replies
   - Settings: branding (logo upload, hero title/body), crypto wallets, admin contact,
     marquee text, footer text, auto-payment config
   - Google Sheet URL configuration + status (debug)
   - Notifications config (email/Telegram test)
   - Mute/unmute sound + Web Notifications for new orders
   ========================================================================== */

(function () {
  const $ = (id) => document.getElementById(id);

  // ---------- state ----------
  let authed = false;
  let currentView = 'overview';
  let snap = null; // latest snapshot from server
  let editingProductId = null; // tracks the open product editor
  let lastSeenOrderIds = new Set(); // for new-order detection
  let lastSeenOrderCount = 0;

  // ---------- boot ----------
  document.addEventListener('DOMContentLoaded', async () => {
    bindShellEvents();
    bindLogin();
    bindMuteToggle();

    // check existing session
    try {
      const me = await MM.apiGet('/api/admin/me');
      if (me && me.ok) {
        authed = true;
        showShell();
        startAdminSync();
      } else {
        showLogin();
      }
    } catch {
      showLogin();
    }
  });

  // ---------- login ----------
  function bindLogin() {
    $('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const username = $('lu').value.trim();
      const password = $('lp').value;
      if (!username || !password) return;
      const btn = e.target.querySelector('button[type=submit]');
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Signing in...';
      try {
        const res = await MM.apiPost('/api/admin/login', { username, password });
        if (res && res.ok) {
          authed = true;
          showShell();
          startAdminSync();
        } else {
          MM.toast((res && res.error) || 'Login failed', 'error');
          btn.disabled = false; btn.textContent = 'Sign in';
        }
      } catch {
        MM.toast('Network error', 'error');
        btn.disabled = false; btn.textContent = 'Sign in';
      }
    });
  }

  function showLogin() {
    $('loginScreen').classList.remove('hidden');
    $('adminShell').classList.add('hidden');
  }
  function showShell() {
    $('loginScreen').classList.add('hidden');
    $('adminShell').classList.remove('hidden');
  }

  // ---------- shell events ----------
  function bindShellEvents() {
    document.querySelectorAll('.sidebar-item[data-view]').forEach(btn => {
      btn.addEventListener('click', () => {
        switchView(btn.dataset.view);
        // Auto-close sidebar on mobile after picking a view
        closeSidebar();
      });
    });
    $('logoutBtn').addEventListener('click', async () => {
      await MM.apiPost('/api/admin/logout', {});
      authed = false;
      showLogin();
    });

    // v1.1: sidebar open/close buttons
    $('sidebarCloseBtn').addEventListener('click', closeSidebar);
    $('sidebarOpenBtn').addEventListener('click', openSidebar);
    $('sidebarBackdrop').addEventListener('click', closeSidebar);
  }

  // v1.1: sidebar collapse/drawer logic
  function closeSidebar() {
    const shell = $('adminShell');
    if (!shell) return;
    // On mobile (<=800px) we use sidebar-open to control drawer; on desktop we use sidebar-collapsed
    if (window.matchMedia('(max-width: 800px)').matches) {
      shell.classList.remove('sidebar-open');
    } else {
      shell.classList.add('sidebar-collapsed');
    }
  }
  function openSidebar() {
    const shell = $('adminShell');
    if (!shell) return;
    if (window.matchMedia('(max-width: 800px)').matches) {
      shell.classList.add('sidebar-open');
      shell.classList.remove('sidebar-collapsed');
    } else {
      shell.classList.remove('sidebar-collapsed');
    }
  }

  function switchView(view) {
    currentView = view;
    document.querySelectorAll('.sidebar-item[data-view]').forEach(b => {
      b.classList.toggle('active', b.dataset.view === view);
    });
    const titles = {
      overview: 'Overview',
      products: 'Products',
      categories: 'Categories',
      sales: 'Total Sales',
      pending: 'Pending Orders',
      paid: 'Paid / Fulfilled Orders',
      cancelled: 'Cancelled Orders',
      expired: 'Expired Orders',
      tickets: 'Support Tickets',
      settings: 'Settings',
      sheet: 'Google Sheet',
      notify: 'Notifications'
    };
    $('viewTitle').textContent = titles[view] || view;
    renderView();
  }

  // ---------- admin sync (5s) ----------
  function startAdminSync() {
    // pull once immediately
    refreshAll();
    MM.startSync({
      intervalMs: 5000,
      onDelta: (data) => {
        snap = data;
        $('syncStatus').textContent = 'updated ' + new Date().toLocaleTimeString();
        updateCounts();
        // v1.2: detect new orders and fire notification
        detectNewOrders();
        // only re-render the current view if the user isn't actively editing
        if (!isEditing()) renderView();
      }
    });
    // v1.2: ask for browser notification permission once on first sync
    MM.ensureNotificationPermission();
  }

  // v1.2: detect new orders and fire sound + browser notification
  function detectNewOrders() {
    if (!snap || !Array.isArray(snap.orders)) return;
    const currentIds = new Set(snap.orders.map(o => o.id));
    if (lastSeenOrderCount === 0) {
      // first load - just seed the seen set, don't notify
      lastSeenOrderIds = currentIds;
      lastSeenOrderCount = snap.orders.length;
      return;
    }
    const newOnes = snap.orders.filter(o => !lastSeenOrderIds.has(o.id));
    if (newOnes.length > 0) {
      newOnes.forEach(o => {
        const msg = 'New order from ' + contactStr(o.contact) + ' for ' + o.productName +
          ' (' + o.total + ' ' + (o.currency || 'USDC') + ')';
        MM.playSound('new-order');
        MM.showBrowserNotification('🛒 New MIDAS MARKET order!', msg);
      });
      lastSeenOrderIds = currentIds;
      lastSeenOrderCount = snap.orders.length;
    }
  }

  async function refreshAll() {
    const data = await MM.apiGet('/api/sync?since=0');
    if (data && data.ok && data.changed) {
      snap = data;
      $('syncStatus').textContent = 'ready ' + new Date().toLocaleTimeString();
      updateCounts();
      // v1.2: update version badge if present
      if (data.settings && data.settings.appVersion) MM.setVersionDisplay(data.settings.appVersion);
      detectNewOrders();
      renderView();
    } else if (data && data.ok) {
      $('syncStatus').textContent = 'ready';
    }
  }

  // v1.2: mute/unmute toggle
  function bindMuteToggle() {
    const btn = $('muteToggleBtn');
    if (!btn) return;
    // sync initial state from common.js
    if (MM.isMuted()) btn.classList.add('muted');
    const icon = $('muteIcon');
    if (icon) icon.textContent = MM.isMuted() ? '🔇' : '🔊';
    btn.addEventListener('click', () => {
      MM.setMuted(!MM.isMuted());
      if (!MM.isMuted()) {
        // Play a test sound so the admin knows it works
        MM.playSound('new-order');
      }
    });
  }

  function isEditing() {
    // any open modal counts as editing - we don't want to clobber it
    return document.querySelector('.modal-backdrop') !== null;
  }

  function updateCounts() {
    if (!snap) return;
    $('cnt-products').textContent = (snap.products || []).length;
    $('cnt-pending').textContent = (snap.orders || []).filter(o => o.status === 'pending').length;
    $('cnt-tickets').textContent = (snap.tickets || []).filter(t => t.status === 'open').length;
  }

  // ---------- view router ----------
  function renderView() {
    if (!snap) return;
    const c = $('viewContainer');
    switch (currentView) {
      case 'overview':  c.innerHTML = viewOverview(); bindClickableStats(); break;
      case 'products':  c.innerHTML = viewProducts(); bindProducts(); break;
      case 'categories': c.innerHTML = viewCategories(); bindCategories(); break;
      case 'sales':     c.innerHTML = viewSales(); break;
      case 'pending':   c.innerHTML = viewOrders('pending'); bindOrders(); break;
      case 'paid':      c.innerHTML = viewOrders('paid', true); bindOrders(); break;
      case 'cancelled': c.innerHTML = viewOrders('cancelled'); bindOrders(); break;
      case 'expired':   c.innerHTML = viewOrders('expired'); bindOrders(); break;
      case 'tickets':   c.innerHTML = viewTickets(); bindTickets(); break;
      case 'settings':  c.innerHTML = viewSettings(); bindSettings(); break;
      case 'sheet':     c.innerHTML = viewSheet(); bindSheet(); break;
      case 'notify':    c.innerHTML = viewNotify(); bindNotify(); break;
      default: c.innerHTML = '<div class="empty-state">Unknown view</div>';
    }
  }

  // v2.1: bind clickable stat cards → navigate to the relevant view
  function bindClickableStats() {
    document.querySelectorAll('.stat-card.clickable[data-goto]').forEach(card => {
      card.addEventListener('click', () => {
        const target = card.dataset.goto;
        if (target) switchView(target);
      });
    });
  }

  // ---------- OVERVIEW ----------
  function viewOverview() {
    const s = snap.stats || {};
    const series = s.series || [];
    const max = Math.max(0.01, ...series.map(x => x.total));
    return `
      <div class="stat-grid">
        <div class="stat-card gold clickable" data-goto="sales" title="View total sales">
          <span class="label">Total Sales</span>
          <span class="value">${(s.totalSales || 0).toFixed(2)}</span>
          <span class="sub">${s.currency || 'USDC'} (paid + fulfilled)</span>
        </div>
        <div class="stat-card sky clickable" data-goto="pending" title="View pending orders">
          <span class="label">Pending Orders</span>
          <span class="value">${(s.orders || {}).pending || 0}</span>
          <span class="sub">awaiting payment confirmation</span>
        </div>
        <div class="stat-card clickable" data-goto="tickets" title="View tickets">
          <span class="label">Open Tickets</span>
          <span class="value">${(s.tickets || {}).open || 0}</span>
          <span class="sub">of ${(s.tickets || {}).total || 0} total</span>
        </div>
        <div class="stat-card clickable" data-goto="products" title="View products">
          <span class="label">Active Products</span>
          <span class="value">${(s.products || {}).active || 0}</span>
          <span class="sub">${(s.products || {}).lowStock || 0} low / ${(s.products || {}).outOfStock || 0} out</span>
        </div>
      </div>

      <div class="card mb-2">
        <h2 style="font-size:1.1rem; margin-bottom:0.8rem;">Sales &middot; last 7 days</h2>
        ${series.length === 0 ? '<div class="text-muted">No data yet.</div>' : `
          <div style="display:flex; align-items:flex-end; gap:8px; height:160px; padding:0.5rem 0;">
            ${series.map(d => `
              <div style="flex:1; display:flex; flex-direction:column; align-items:center; gap:6px; height:100%; justify-content:flex-end;">
                <div style="font-size:0.7rem; color:var(--text-muted);">${d.total.toFixed(1)}</div>
                <div style="width:80%; background:linear-gradient(180deg, var(--accent), var(--accent-strong)); border-radius:6px 6px 0 0; height:${(d.total / max * 100).toFixed(1)}%; min-height:4px; box-shadow:0 0 8px rgba(245,184,0,0.4);"></div>
                <div class="text-xs text-faint">${d.date}</div>
              </div>
            `).join('')}
          </div>
        `}
      </div>

      <div class="card">
        <h2 style="font-size:1.1rem; margin-bottom:0.8rem;">Recent Orders</h2>
        ${(snap.orders || []).length === 0 ? '<div class="text-muted">No orders yet.</div>' : `
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>When</th><th>Product</th><th>Total</th><th>Contact</th><th>Status</th></tr></thead>
              <tbody>
                ${(snap.orders || []).slice(0, 8).map(o => `
                  <tr>
                    <td class="text-xs">${MM.timeAgo(o.createdAt)}</td>
                    <td>${MM.escapeHtml(o.productName)}</td>
                    <td class="font-bold">${(o.total || 0).toFixed(2)} ${o.currency || 'USDC'}</td>
                    <td class="text-xs">${contactStr(o.contact)}</td>
                    <td><span class="status ${o.status}">${o.status}</span></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `}
      </div>
    `;
  }

  // ---------- PRODUCTS ----------
  function viewProducts() {
    const products = snap.products || [];
    return `
      <div class="flex justify-between items-center mb-2">
        <p class="text-muted" style="margin:0;">${products.length} product(s) total</p>
        <button class="btn btn-gold btn-sm" id="addProductBtn">+ Add product</button>
      </div>
      ${products.length === 0 ? '<div class="empty-state"><div class="icon">📦</div>No products yet. Click "Add product".</div>' : `
        <div class="table-wrap">
          <div class="table-scroll">
            <table class="data-table">
              <thead>
                <tr><th>Image</th><th>Name</th><th>Category</th><th>Price</th><th>Stock</th><th>Auto</th><th>Status</th><th>Created</th><th></th></tr>
              </thead>
              <tbody>
                ${products.map(p => `
                  <tr>
                    <td><img src="${MM.escapeHtml(p.image || 'assets/product-placeholder.svg')}" alt="" style="width:40px; height:30px; object-fit:cover; border-radius:4px;" onerror="this.src='assets/product-placeholder.svg'"></td>
                    <td class="font-bold">${MM.escapeHtml(p.name)}</td>
                    <td><span class="badge sky">${MM.escapeHtml(p.category || 'General')}</span></td>
                    <td class="font-bold">${Number(p.price).toFixed(2)} ${p.currency || 'USDC'}</td>
                    <td>${p.stock <= 0 ? '<span class="badge danger">0</span>' : p.stock <= 5 ? `<span class="badge gold">${p.stock}</span>` : p.stock}</td>
                    <td>${p.autoDeliver ? '<span class="auto-deliver-badge">auto</span>' : '<span class="text-xs text-faint">manual</span>'}</td>
                    <td>${p.active ? '<span class="status fulfilled">active</span>' : '<span class="status expired">hidden</span>'}</td>
                    <td class="text-xs">${MM.timeAgo(p.createdAt)}</td>
                    <td>
                      <button class="btn btn-ghost btn-sm" data-edit="${p.id}">Edit</button>
                      <button class="btn btn-ghost btn-sm" data-dup="${p.id}" title="Duplicate this product">⎘ Duplicate</button>
                      <button class="btn btn-ghost btn-sm" data-del="${p.id}" style="color:var(--danger);">Delete</button>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `}
    `;
  }

  function bindProducts() {
    const addBtn = $('addProductBtn');
    if (addBtn) addBtn.addEventListener('click', () => openProductEditor(null));

    document.querySelectorAll('[data-edit]').forEach(b => {
      b.addEventListener('click', () => openProductEditor(b.dataset.edit));
    });
    document.querySelectorAll('[data-dup]').forEach(b => {
      b.addEventListener('click', async () => {
        const r = await MM.apiPost('/api/admin/products/' + b.dataset.dup + '/duplicate', {});
        if (r && r.ok) { MM.toast('Product duplicated (starts hidden, edit & activate it)', 'success'); await refreshAll(); }
        else MM.toast('Duplicate failed', 'error');
      });
    });
    document.querySelectorAll('[data-del]').forEach(b => {
      b.addEventListener('click', async () => {
        if (!confirm('Delete this product? This cannot be undone.')) return;
        const r = await MM.apiDelete('/api/admin/products/' + b.dataset.del);
        if (r && r.ok) { MM.toast('Product deleted', 'success'); await refreshAll(); }
        else MM.toast('Delete failed', 'error');
      });
    });
  }

  function openProductEditor(id) {
    const p = id ? (snap.products || []).find(x => x.id === id) : null;
    editingProductId = id || null;
    // Build category dropdown from snap.categories (or fallback list)
    const cats = (snap && snap.categories && snap.categories.length) ? snap.categories :
      ['eBook', 'Software', 'Course', 'Gift Card', 'Subscription', 'General'];
    const curCat = (p && p.category) || 'General';
    const catOptions = cats.map(c =>
      `<option value="${MM.escapeHtml(c)}"${c === curCat ? ' selected' : ''}>${MM.escapeHtml(c)}</option>`
    ).join('');
    // Currency dropdown
    const currencies = ['USDC', 'LTC', 'USDT'];
    const curCur = (p && p.currency) || 'USDC';
    const curOptions = currencies.map(c =>
      `<option value="${c}"${c === curCur ? ' selected' : ''}>${c}</option>`
    ).join('');
    const html = `
      <div class="modal-header">
        <h3 class="modal-title">${p ? 'Edit product' : 'Add product'}</h3>
        <button class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <div class="field">
          <label class="label">Name</label>
          <input id="pName" class="input" type="text" value="${p ? MM.escapeHtml(p.name) : ''}" placeholder="e.g. 1-Year VPN License" />
        </div>
        <div class="field-row">
          <div class="field">
            <label class="label">Price</label>
            <input id="pPrice" class="input" type="number" step="0.01" min="0" value="${p ? p.price : ''}" placeholder="15.00" />
          </div>
          <div class="field">
            <label class="label">Stock</label>
            <input id="pStock" class="input" type="number" min="0" value="${p ? p.stock : 100}" placeholder="100" />
          </div>
        </div>
        <div class="field-row">
          <div class="field">
            <label class="label">Category</label>
            <select id="pCat" class="select">${catOptions}</select>
            <p class="text-xs text-faint mt-1">Manage categories in the Categories tab.</p>
          </div>
          <div class="field">
            <label class="label">Currency</label>
            <select id="pCur" class="select">${curOptions}</select>
          </div>
        </div>
        <div class="field">
          <label class="label">Product image</label>
          <div class="img-upload-zone" id="imgDropZone">
            <div class="upload-icon">📷</div>
            <div class="upload-hint"><strong>Click to upload</strong> or drop an image here</div>
            <div class="text-xs text-faint">PNG / JPG / WebP / GIF / SVG &middot; max 4 MB</div>
            <input type="file" id="pImgFile" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" />
          </div>
          <div class="img-upload-preview ${p && p.image ? 'show' : ''}" id="imgPreview">
            <img id="imgPreviewImg" src="${p && p.image ? MM.escapeHtml(p.image) : ''}" alt="" onerror="this.style.display='none'" />
            <div class="preview-meta">
              <div class="preview-name" id="imgPreviewName">${p && p.image ? MM.escapeHtml(p.image) : ''}</div>
              <div class="text-xs text-faint">Current image</div>
            </div>
            <button type="button" class="preview-clear" id="imgClear" title="Clear">&times;</button>
          </div>
          <div class="text-xs text-faint mt-1" style="text-align:center;">— or paste a URL below —</div>
          <input id="pImg" class="input" type="text" value="${p ? MM.escapeHtml(p.image || '') : ''}" placeholder="assets/product-xyz.svg or https://..." style="margin-top:0.4rem;" />
        </div>
        <div class="field">
          <label class="label">Description</label>
          <textarea id="pDesc" class="textarea" rows="4" placeholder="What does the buyer get? How is it delivered?">${p ? MM.escapeHtml(p.description || '') : ''}</textarea>
        </div>
        <div class="field">
          <label class="label"><input id="pActive" type="checkbox" ${(!p || p.active) ? 'checked' : ''} style="margin-right:6px;">Active (visible in store)</label>
        </div>
        <div class="field">
          <label class="label"><input id="pAutoDeliver" type="checkbox" ${(p && p.autoDeliver) ? 'checked' : ''} style="margin-right:6px;">Auto-deliver when payment is verified</label>
          <p class="text-xs text-faint mt-1">If checked, the order is auto-marked fulfilled and the buyer is emailed/DMed the product when payment confirms. Use for digital goods with a static delivery message. Leave unchecked for products that need manual confirmation.</p>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-outline" data-close>Cancel</button>
        <button class="btn btn-gold" id="saveProduct">Save product</button>
      </div>`;
    const back = MM.openModal(html);
    back.querySelector('.modal-close').onclick = () => { editingProductId = null; MM.closeModal(); };
    back.querySelector('[data-close]').onclick = () => { editingProductId = null; MM.closeModal(); };

    // v1.1: image upload handlers
    bindImageUpload(back);
    back.querySelector('#saveProduct').onclick = async (e) => {
      const data = {
        name: back.querySelector('#pName').value.trim(),
        price: Number(back.querySelector('#pPrice').value) || 0,
        stock: Number(back.querySelector('#pStock').value) || 0,
        category: back.querySelector('#pCat').value || 'General',
        currency: back.querySelector('#pCur').value || 'USDC',
        image: back.querySelector('#pImg').value.trim() || 'assets/product-placeholder.svg',
        description: back.querySelector('#pDesc').value.trim(),
        active: back.querySelector('#pActive').checked,
        autoDeliver: back.querySelector('#pAutoDeliver').checked
      };
      if (!data.name) { MM.toast('Name is required', 'error'); return; }
      const btn = e.currentTarget;
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Saving...';
      try {
        let r;
        if (editingProductId) {
          r = await MM.apiPut('/api/admin/products/' + editingProductId, data);
        } else {
          r = await MM.apiPost('/api/admin/products', data);
        }
        if (r && r.ok) {
          MM.toast('Product saved', 'success');
          editingProductId = null;
          MM.closeModal();
          await refreshAll();
        } else {
          MM.toast((r && r.error) || 'Save failed', 'error');
          btn.disabled = false; btn.textContent = 'Save product';
        }
      } catch {
        MM.toast('Network error', 'error');
        btn.disabled = false; btn.textContent = 'Save product';
      }
    };
  }

  // ---------- SALES ----------
  function viewSales() {
    const orders = (snap.orders || []).filter(o => o.status === 'paid' || o.status === 'fulfilled');
    const total = orders.reduce((s, o) => s + (o.total || 0), 0);
    return `
      <div class="stat-grid">
        <div class="stat-card gold"><span class="label">Total Revenue</span><span class="value">${total.toFixed(2)}</span><span class="sub">USDC</span></div>
        <div class="stat-card sky"><span class="label">Paid Orders</span><span class="value">${orders.filter(o => o.status === 'paid').length}</span></div>
        <div class="stat-card"><span class="label">Fulfilled</span><span class="value">${orders.filter(o => o.status === 'fulfilled').length}</span></div>
        <div class="stat-card"><span class="label">Avg Order</span><span class="value">${orders.length ? (total / orders.length).toFixed(2) : '0.00'}</span><span class="sub">USDC</span></div>
      </div>
      <div class="table-wrap">
        <div class="table-scroll">
          <table class="data-table">
            <thead><tr><th>Date</th><th>Order ID</th><th>Product</th><th>Qty</th><th>Total</th><th>Contact</th><th>TX</th><th>Status</th></tr></thead>
            <tbody>
              ${orders.length === 0 ? '<tr><td colspan="8" class="text-center text-muted" style="padding:2rem;">No paid orders yet.</td></tr>' :
                orders.map(o => `
                  <tr>
                    <td class="text-xs">${MM.fmtTime(o.createdAt)}</td>
                    <td class="text-xs font-mono">${o.id.slice(0, 10)}...</td>
                    <td>${MM.escapeHtml(o.productName)}</td>
                    <td>${o.quantity}</td>
                    <td class="font-bold">${(o.total || 0).toFixed(2)} ${o.currency || 'USDC'}</td>
                    <td class="text-xs">${contactStr(o.contact)}</td>
                    <td class="text-xs font-mono">${o.txHash ? MM.escapeHtml(o.txHash.slice(0, 10)) + '...' : '-'}</td>
                    <td><span class="status ${o.status}">${o.status}</span></td>
                  </tr>
                `).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // ---------- ORDERS by status ----------
  function viewOrders(status, includeFulfilled) {
    let orders = (snap.orders || []).filter(o => o.status === status);
    if (includeFulfilled) orders = (snap.orders || []).filter(o => o.status === 'paid' || o.status === 'fulfilled');
    return `
      ${orders.length === 0 ? `<div class="empty-state"><div class="icon">${status === 'pending' ? '⏳' : status === 'expired' ? '⌛' : '✅'}</div>No ${status} orders.</div>` : `
        <div class="table-wrap">
          <div class="table-scroll">
            <table class="data-table">
              <thead><tr><th>When</th><th>Order ID</th><th>Product</th><th>Qty</th><th>Total</th><th>Pay</th><th>Contact</th><th>TX Hash</th><th>Status</th><th>Actions</th></tr></thead>
              <tbody>
                ${orders.map(o => `
                  <tr>
                    <td class="text-xs">${MM.timeAgo(o.createdAt)}</td>
                    <td class="text-xs font-mono" title="${o.id}">${o.id.slice(0, 12)}</td>
                    <td>${MM.escapeHtml(o.productName)}<div class="text-xs text-faint">Unit: ${o.unitPrice} ${o.currency}</div></td>
                    <td>${o.quantity}</td>
                    <td class="font-bold">${(o.total || 0).toFixed(2)} ${o.currency || 'USDC'}</td>
                    <td class="text-xs"><span class="badge sky" title="${MM.escapeHtml(o.paymentAddress || '')}">${MM.escapeHtml(o.paymentMethod || 'USDC-Polygon')}</span></td>
                    <td class="text-xs">${contactStr(o.contact)}${o.note ? '<div class="text-faint" title="' + MM.escapeHtml(o.note) + '">📝 note</div>' : ''}</td>
                    <td class="text-xs font-mono">${o.txHash ? '<span title="' + MM.escapeHtml(o.txHash) + '">' + MM.escapeHtml(o.txHash.slice(0, 10)) + '...</span>' : '-'}</td>
                    <td><span class="status ${o.status}">${o.status}</span></td>
                    <td>
                      ${o.status === 'pending' && o.txHash ? '<button class="verify-pay-btn" data-verify="' + o.id + '" title="Verify on-chain payment via explorer API">Verify payment</button>' : ''}
                      <select class="select btn-sm" data-status="${o.id}" style="padding:4px 6px; min-height:auto; font-size:0.75rem;">
                        <option value="">Change status...</option>
                        <option value="paid">Mark paid</option>
                        <option value="fulfilled">Mark fulfilled</option>
                        <option value="cancelled">Cancel</option>
                        <option value="expired">Expire</option>
                        <option value="pending">Reopen pending</option>
                      </select>
                    </td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </div>
      `}
    `;
  }

  function bindOrders() {
    // v1.2: verify-payment buttons
    document.querySelectorAll('[data-verify]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const original = btn.textContent;
        btn.innerHTML = '<span class="spinner"></span>';
        const r = await MM.apiPost('/api/admin/orders/' + btn.dataset.verify + '/verify-payment', {});
        if (r && r.ok) {
          MM.toast('Payment verified! Order marked as paid.', 'success');
        } else {
          MM.toast('Verify failed: ' + ((r && r.reason) || 'unknown'), 'error');
          btn.disabled = false;
          btn.textContent = original;
        }
        await refreshAll();
      });
    });
    document.querySelectorAll('[data-status]').forEach(sel => {
      sel.addEventListener('change', async (e) => {
        const newStatus = e.target.value;
        if (!newStatus) return;
        const r = await MM.apiPut('/api/admin/orders/' + e.target.dataset.status + '/status', { status: newStatus });
        if (r && r.ok) { MM.toast('Order updated', 'success'); await refreshAll(); }
        else MM.toast('Update failed', 'error');
      });
    });
  }

  // ---------- TICKETS ----------
  function viewTickets() {
    const tickets = snap.tickets || [];
    return `
      ${tickets.length === 0 ? '<div class="empty-state"><div class="icon">🎫</div>No support tickets yet.</div>' : `
        <div class="flex-col gap-2">
          ${tickets.map(t => `
            <div class="card">
              <div class="flex justify-between items-center mb-1">
                <div class="font-bold">${MM.escapeHtml(t.subject)}</div>
                <span class="status ${t.status}">${t.status}</span>
              </div>
              <div class="text-sm" style="color:var(--text);">${MM.escapeHtml(t.message)}</div>
              <div class="text-xs text-faint mt-1">${MM.timeAgo(t.createdAt)} &middot; ${contactStr(t.contact)}${t.orderId ? ' &middot; order ' + MM.escapeHtml(t.orderId.slice(0, 10)) : ''}</div>
              ${t.reply ? `<div class="card mt-2" style="background:var(--bg-muted); padding:0.6rem;"><div class="text-xs text-muted">Your reply:</div><div class="text-sm">${MM.escapeHtml(t.reply)}</div></div>` : ''}
              <div class="flex gap-1 mt-2">
                <textarea class="textarea" data-reply-text="${t.id}" rows="2" placeholder="Type a reply...">${MM.escapeHtml(t.reply || '')}</textarea>
              </div>
              <div class="flex gap-1 mt-1">
                <button class="btn btn-primary btn-sm" data-reply="${t.id}">Save reply</button>
                <button class="btn btn-outline btn-sm" data-close-t="${t.id}">Close ticket</button>
                <button class="btn btn-ghost btn-sm" data-open-t="${t.id}">Reopen</button>
              </div>
            </div>
          `).join('')}
        </div>
      `}
    `;
  }

  function bindTickets() {
    document.querySelectorAll('[data-reply]').forEach(b => {
      b.addEventListener('click', async (e) => {
        const id = e.target.dataset.reply;
        const reply = document.querySelector(`[data-reply-text="${id}"]`).value.trim();
        const r = await MM.apiPut('/api/admin/tickets/' + id, { reply, status: 'replied' });
        if (r && r.ok) { MM.toast('Reply saved', 'success'); await refreshAll(); }
        else MM.toast('Save failed', 'error');
      });
    });
    document.querySelectorAll('[data-close-t]').forEach(b => {
      b.addEventListener('click', async (e) => {
        const r = await MM.apiPut('/api/admin/tickets/' + e.target.dataset.closeT, { status: 'closed' });
        if (r && r.ok) { MM.toast('Ticket closed', 'success'); await refreshAll(); }
      });
    });
    document.querySelectorAll('[data-open-t]').forEach(b => {
      b.addEventListener('click', async (e) => {
        const r = await MM.apiPut('/api/admin/tickets/' + e.target.dataset.openT, { status: 'open' });
        if (r && r.ok) { MM.toast('Ticket reopened', 'success'); await refreshAll(); }
      });
    });
  }

  // ---------- SETTINGS ----------
  function viewSettings() {
    const s = snap.settings || {};
    return `
      <div class="card" style="max-width:720px;">
        <h2 style="font-size:1.1rem; margin-bottom:0.8rem;">Store Settings</h2>

        <!-- v2.1: Payments master toggle - always visible at top -->
        <div class="payments-toggle-row">
          <div>
            <div class="ptr-label">Payments ${s.paymentsEnabled !== false ? 'enabled' : 'disabled'}</div>
            <div class="ptr-hint">Master switch — turn off to temporarily disable all checkout</div>
          </div>
          <button type="button" class="payments-toggle-switch ${s.paymentsEnabled !== false ? 'on' : ''}" id="paymentsToggleBtn" aria-label="Toggle payments">
            <span class="pt-knob"></span>
          </button>
        </div>

        <div class="settings-tabs" id="settingsTabs">
          <button class="settings-tab active" data-tab="branding">🏷️ Branding</button>
          <button class="settings-tab" data-tab="marquee">📢 Marquee & Footer</button>
          <button class="settings-tab" data-tab="wallets">💰 Crypto Wallets</button>
          <button class="settings-tab" data-tab="contact">💬 Admin Contact</button>
          <button class="settings-tab" data-tab="autopay">⚡ Auto-Payment</button>
        </div>

        <!-- Branding tab -->
        <div class="settings-panel active" data-panel="branding">
          <details class="settings-collapse" open>
            <summary>Store name & logo</summary>
            <div class="settings-collapse-body">
              <div class="field">
                <label class="label">Store name</label>
                <input id="setStoreName" class="input" type="text" value="${MM.escapeHtml(s.storeName || '')}" />
              </div>
              <div class="field">
                <label class="label">Store logo</label>
                <div class="img-upload-zone" id="logoDropZone" style="min-height:80px;">
                  <div class="upload-icon">🏷️</div>
                  <div class="upload-hint"><strong>Click to upload logo</strong></div>
                  <div class="text-xs text-faint">PNG / SVG / JPG &middot; max 4 MB</div>
                  <input type="file" id="logoFile" accept="image/png,image/jpeg,image/webp,image/gif,image/svg+xml" />
                </div>
                <div class="img-upload-preview ${s.storeLogo && s.storeLogo !== 'icon.svg' ? 'show' : ''}" id="logoPreview">
                  <img id="logoPreviewImg" src="${MM.escapeHtml(s.storeLogo || 'icon.svg')}" alt="" style="width:60px; height:60px; object-fit:contain;" onerror="this.src='icon.svg'" />
                  <div class="preview-meta">
                    <div class="preview-name" id="logoPreviewName">${MM.escapeHtml(s.storeLogo || 'icon.svg')}</div>
                    <div class="text-xs text-faint">Current logo</div>
                  </div>
                  <button type="button" class="preview-clear" id="logoClear" title="Reset to default">&times;</button>
                </div>
              </div>
            </div>
          </details>

          <details class="settings-collapse" open>
            <summary>Hero section</summary>
            <div class="settings-collapse-body">
              <div class="field">
                <label class="label">Hero title (top banner text)</label>
                <input id="setHeroTitle" class="input" type="text" value="${MM.escapeHtml(s.heroTitle || s.storeTagline || '')}" placeholder="Digital goods, instant delivery, paid in crypto" />
              </div>
              <div class="field">
                <label class="label">Hero body text</label>
                <textarea id="setHeroBody" class="textarea" rows="3" placeholder="Browse, click any product for full details...">${MM.escapeHtml(s.heroBody || '')}</textarea>
              </div>
              <div class="field">
                <label class="label">Hero background image URL (optional)</label>
                <input id="setHeroImage" class="input" type="text" value="${MM.escapeHtml(s.heroImage || '')}" placeholder="https://... or uploads/your-hero.jpg" />
                <p class="text-xs text-faint mt-1">Leave empty for the default gradient. If set, hero text turns white with a dark overlay.</p>
              </div>
            </div>
          </details>
        </div>

        <!-- Marquee tab -->
        <div class="settings-panel" data-panel="marquee">
          <details class="settings-collapse" open>
            <summary>Marquee warning banner</summary>
            <div class="settings-collapse-body">
              <div class="field">
                <label class="label">Marquee text (scrolls across the top, right to left)</label>
                <textarea id="setMarqueeText" class="textarea" rows="2">${MM.escapeHtml(s.marqueeText || '')}</textarea>
              </div>
            </div>
          </details>
          <details class="settings-collapse" open>
            <summary>Footer no-refund policy</summary>
            <div class="settings-collapse-body">
              <div class="field">
                <label class="label">Footer no-refund text</label>
                <textarea id="setFooterText" class="textarea" rows="2">${MM.escapeHtml(s.footerNoRefundText || '')}</textarea>
              </div>
            </div>
          </details>
        </div>

        <!-- Crypto wallets tab -->
        <div class="settings-panel" data-panel="wallets">
          <details class="settings-collapse" open>
            <summary>USDC &middot; Polygon (primary)</summary>
            <div class="settings-collapse-body">
              <div class="payments-toggle-row">
                <div>
                  <div class="ptr-label">USDC payments ${s.usdcEnabled !== false ? 'enabled' : 'disabled'}</div>
                  <div class="ptr-hint">Show USDC as a checkout option</div>
                </div>
                <button type="button" class="payments-toggle-switch ${s.usdcEnabled !== false ? 'on' : ''}" id="usdcToggleBtn" aria-label="Toggle USDC"><span class="pt-knob"></span></button>
              </div>
              <div class="field">
                <label class="label">Merchant wallet address</label>
                <input id="setAddr" class="input font-mono" type="text" value="${MM.escapeHtml(s.merchantUsdcAddress || '')}" placeholder="0x..." />
              </div>
              <div class="field-row">
                <div class="field">
                  <label class="label">Network</label>
                  <input id="setNet" class="input" type="text" value="${MM.escapeHtml(s.merchantUsdcNetwork || 'Polygon')}" />
                </div>
                <div class="field">
                  <label class="label">Token</label>
                  <input id="setTok" class="input" type="text" value="${MM.escapeHtml(s.merchantUsdcToken || 'USDC')}" />
                </div>
              </div>
            </div>
          </details>
          <details class="settings-collapse" open>
            <summary>Litecoin (LTC)</summary>
            <div class="settings-collapse-body">
              <div class="payments-toggle-row">
                <div>
                  <div class="ptr-label">LTC payments ${s.ltcEnabled !== false ? 'enabled' : 'disabled'}</div>
                  <div class="ptr-hint">Show LTC as a checkout option</div>
                </div>
                <button type="button" class="payments-toggle-switch ${s.ltcEnabled !== false ? 'on' : ''}" id="ltcToggleBtn" aria-label="Toggle LTC"><span class="pt-knob"></span></button>
              </div>
              <div class="field">
                <label class="label">LTC wallet address</label>
                <input id="setLtcAddr" class="input font-mono" type="text" value="${MM.escapeHtml(s.merchantLtcAddress || '')}" placeholder="ltc1..." />
              </div>
            </div>
          </details>
          <details class="settings-collapse" open>
            <summary>USDT &middot; BEP20 (BSC)</summary>
            <div class="settings-collapse-body">
              <div class="payments-toggle-row">
                <div>
                  <div class="ptr-label">USDT payments ${s.usdtEnabled !== false ? 'enabled' : 'disabled'}</div>
                  <div class="ptr-hint">Show USDT as a checkout option</div>
                </div>
                <button type="button" class="payments-toggle-switch ${s.usdtEnabled !== false ? 'on' : ''}" id="usdtToggleBtn" aria-label="Toggle USDT"><span class="pt-knob"></span></button>
              </div>
              <div class="field">
                <label class="label">USDT BEP20 wallet address</label>
                <input id="setUsdtAddr" class="input font-mono" type="text" value="${MM.escapeHtml(s.merchantUsdtBep20Address || '')}" placeholder="0x..." />
              </div>
            </div>
          </details>
        </div>

        <!-- Admin contact tab -->
        <div class="settings-panel" data-panel="contact">
          <details class="settings-collapse" open>
            <summary>Storefront contact methods</summary>
            <div class="settings-collapse-body">
              <p class="text-xs text-muted mb-2">These appear in the storefront "Contact admin" popup with a QR code for Telegram.</p>
              <div class="field">
                <label class="label">Telegram username</label>
                <input id="setAdminTg" class="input font-mono" type="text" value="${MM.escapeHtml(s.adminTelegram || '')}" placeholder="@your_username" />
              </div>
              <div class="field-row">
                <div class="field">
                  <label class="label">WhatsApp number</label>
                  <input id="setAdminWa" class="input" type="tel" value="${MM.escapeHtml(s.adminWhatsapp || '')}" placeholder="+234..." />
                </div>
                <div class="field">
                  <label class="label">Email</label>
                  <input id="setAdminEm" class="input" type="email" value="${MM.escapeHtml(s.adminEmail || '')}" placeholder="support@..." />
                </div>
              </div>
            </div>
          </details>
        </div>

        <!-- Auto-payment tab -->
        <div class="settings-panel" data-panel="autopay">
          <details class="settings-collapse" open>
            <summary>Auto payment verification</summary>
            <div class="settings-collapse-body">
              <div class="field">
                <label class="label"><input id="setAutoFulfill" type="checkbox" ${s.autoFulfillOnVerify !== false ? 'checked' : ''} style="margin-right:6px;">Auto-fulfill orders for products marked "auto-deliver"</label>
                <p class="text-xs text-faint mt-1">When auto-verify confirms a payment, the order is auto-fulfilled if the product has autoDeliver=true. Otherwise it's only marked paid for you to fulfill manually.</p>
              </div>
              <div class="field">
                <label class="label">Polygonscan API key (free)</label>
                <input id="setPolygonscanKey" class="input font-mono" type="text" value="${MM.escapeHtml(s.polygonscanApiKey || '')}" placeholder="free key from polygonscan.com" />
              </div>
              <div class="field">
                <label class="label">Bscscan API key (free)</label>
                <input id="setBscscanKey" class="input font-mono" type="text" value="${MM.escapeHtml(s.bscscanApiKey || '')}" placeholder="free key from bscscan.com" />
              </div>
            </div>
          </details>
        </div>

        <button class="btn btn-gold" id="saveSettings" style="margin-top:0.6rem;">Save settings</button>
      </div>

      <div class="card mt-2" style="max-width:720px;">
        <h3 style="font-size:0.95rem; margin-bottom:0.5rem;">Future Payment Methods (coming soon)</h3>
        <p class="text-xs text-faint">Listed in the storefront footer but NOT yet active.</p>
        <div class="flex gap-1 mt-1" style="flex-wrap:wrap;">
          ${(s.futurePaymentMethods || []).map(m => `<span class="badge">${MM.escapeHtml(m)}</span>`).join('')}
        </div>
      </div>
    `;
  }

  function bindSettings() {
    // v2.1: payments master toggle
    const payToggle = $('paymentsToggleBtn');
    if (payToggle) {
      payToggle.addEventListener('click', async () => {
        const currentlyOn = payToggle.classList.contains('on');
        const newVal = !currentlyOn;
        payToggle.classList.toggle('on', newVal);
        const label = payToggle.closest('.payments-toggle-row').querySelector('.ptr-label');
        if (label) label.textContent = 'Payments ' + (newVal ? 'enabled' : 'disabled');
        try {
          const r = await MM.apiPut('/api/admin/settings', { paymentsEnabled: newVal });
          if (r && r.ok) {
            MM.toast('Payments ' + (newVal ? 'enabled' : 'disabled'), 'success');
            await refreshAll();
          } else {
            MM.toast('Save failed', 'error');
            payToggle.classList.toggle('on', currentlyOn);
          }
        } catch (e) {
          MM.toast('Network error', 'error');
          payToggle.classList.toggle('on', currentlyOn);
        }
      });
    }

    // v2.2.1: Per-payment-method toggles
    function bindPaymentToggle(btnId, settingKey, label) {
      const btn = $(btnId);
      if (!btn) return;
      btn.addEventListener('click', async () => {
        const currentlyOn = btn.classList.contains('on');
        const newVal = !currentlyOn;
        btn.classList.toggle('on', newVal);
        const lbl = btn.closest('.payments-toggle-row').querySelector('.ptr-label');
        if (lbl) lbl.textContent = label + ' payments ' + (newVal ? 'enabled' : 'disabled');
        try {
          const r = await MM.apiPut('/api/admin/settings', { [settingKey]: newVal });
          if (r && r.ok) {
            MM.toast(label + ' ' + (newVal ? 'enabled' : 'disabled'), 'success');
            await refreshAll();
          } else {
            MM.toast('Save failed', 'error');
            btn.classList.toggle('on', currentlyOn);
          }
        } catch (e) {
          MM.toast('Network error', 'error');
          btn.classList.toggle('on', currentlyOn);
        }
      });
    }
    bindPaymentToggle('usdcToggleBtn', 'usdcEnabled', 'USDC');
    bindPaymentToggle('ltcToggleBtn', 'ltcEnabled', 'LTC');
    bindPaymentToggle('usdtToggleBtn', 'usdtEnabled', 'USDT');

    // v2.0: settings tab switcher
    const tabsContainer = $('settingsTabs');
    if (tabsContainer) {
      tabsContainer.querySelectorAll('.settings-tab').forEach(tab => {
        tab.addEventListener('click', () => {
          const target = tab.dataset.tab;
          tabsContainer.querySelectorAll('.settings-tab').forEach(t => t.classList.toggle('active', t === tab));
          document.querySelectorAll('.settings-panel').forEach(p => {
            p.classList.toggle('active', p.dataset.panel === target);
          });
        });
      });
    }

    // v1.2: store logo upload
    const logoFile = $('logoFile');
    if (logoFile) {
      logoFile.addEventListener('change', async () => {
        const file = logoFile.files && logoFile.files[0];
        if (!file) return;
        if (file.size > 4 * 1024 * 1024) { MM.toast('Logo too large (max 4 MB)', 'error'); return; }
        const fd = new FormData();
        fd.append('image', file);
        try {
          const res = await fetch(MM.withPort('/api/admin/upload-logo'), {
            method: 'POST', credentials: 'include', body: fd
          });
          const data = await res.json();
          if (data && data.ok) {
            $('logoPreviewImg').src = data.path;
            $('logoPreviewName').textContent = data.path;
            $('logoPreview').classList.add('show');
            MM.toast('Logo uploaded and saved', 'success');
            await refreshAll();
          } else MM.toast((data && data.error) || 'Upload failed', 'error');
        } catch (e) { MM.toast('Network error', 'error'); }
      });
    }
    const logoClear = $('logoClear');
    if (logoClear) {
      logoClear.addEventListener('click', async () => {
        const r = await MM.apiPut('/api/admin/settings', { storeLogo: 'icon.svg' });
        if (r && r.ok) {
          $('logoPreviewImg').src = 'icon.svg';
          $('logoPreviewName').textContent = 'icon.svg';
          MM.toast('Logo reset to default', 'success');
          await refreshAll();
        }
      });
    }

    const btn = $('saveSettings');
    if (!btn) return;
    btn.addEventListener('click', async () => {
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Saving...';
      const r = await MM.apiPut('/api/admin/settings', {
        storeName: $('setStoreName').value.trim(),
        storeTagline: $('setHeroTitle').value.trim(),
        heroTitle: $('setHeroTitle').value.trim(),
        heroBody: $('setHeroBody').value.trim(),
        heroImage: $('setHeroImage').value.trim(),
        marqueeText: $('setMarqueeText').value.trim(),
        footerNoRefundText: $('setFooterText').value.trim(),
        adminTelegram: $('setAdminTg').value.trim(),
        adminWhatsapp: $('setAdminWa').value.trim(),
        adminEmail: $('setAdminEm').value.trim(),
        merchantUsdcAddress: $('setAddr').value.trim(),
        merchantUsdcNetwork: $('setNet').value.trim(),
        merchantUsdcToken: $('setTok').value.trim(),
        merchantLtcAddress: $('setLtcAddr').value.trim(),
        merchantUsdtBep20Address: $('setUsdtAddr').value.trim(),
        autoFulfillOnVerify: $('setAutoFulfill').checked,
        polygonscanApiKey: $('setPolygonscanKey').value.trim(),
        bscscanApiKey: $('setBscscanKey').value.trim()
      });
      if (r && r.ok) { MM.toast('Settings saved', 'success'); await refreshAll(); }
      else MM.toast('Save failed', 'error');
      btn.disabled = false; btn.textContent = 'Save settings';
    });
  }

  // ---------- GOOGLE SHEET ----------
  function viewSheet() {
    const s = snap.settings || {};
    const connected = !!s.googleSheetUrl;
    const status = snap.sheetStatus || {};
    const lastErr = status.lastError;
    return `
      <div class="card" style="max-width:680px;">
        <h2 style="font-size:1.1rem; margin-bottom:0.5rem;">Google Sheets Backend</h2>
        <p class="text-muted">MIDAS MARKET uses Google Sheets as its database via a Google Apps Script Web App. Paste your <strong>Apps Script Web App URL</strong> below. The server pushes every product / order / ticket / setting change to the sheet, and pulls remote edits every 30 seconds.</p>

        <div class="field">
          <label class="label">Apps Script Web App URL (ends with /exec)</label>
          <input id="sheetUrl" class="input font-mono" type="text" value="${MM.escapeHtml(s.googleSheetUrl || '')}" placeholder="https://script.google.com/macros/s/AKfycb.../exec" />
        </div>

        <div class="flex gap-1" style="flex-wrap:wrap;">
          <button class="btn btn-gold" id="saveSheet">Save URL</button>
          <button class="btn btn-outline" id="syncNow">Pull from sheet now</button>
          <button class="btn btn-outline" id="pushAll">Push all data to sheet</button>
        </div>

        <div class="card mt-2" style="background:var(--bg-muted);">
          <div class="flex items-center gap-1" style="flex-wrap:wrap;">
            <span class="badge ${connected ? 'sky' : ''}">${connected ? 'Connected' : 'Not connected'}</span>
            ${status.lastPullOk === true ? '<span class="badge" style="background:#D1FAE5;color:#065F46;">Last pull OK</span>' : ''}
            ${status.lastPullOk === false ? '<span class="badge danger">Last pull failed</span>' : ''}
            ${status.lastPushOk === true ? '<span class="badge" style="background:#D1FAE5;color:#065F46;">Last push OK</span>' : ''}
            ${status.lastPushOk === false ? '<span class="badge danger">Last push failed</span>' : ''}
            ${status.lastPullAt ? '<span class="text-xs text-faint">Last pull: ' + new Date(status.lastPullAt).toLocaleString() + '</span>' : ''}
          </div>
          ${lastErr ? `
            <div class="card mt-2" style="background:rgba(220,38,38,0.08); border:1px solid rgba(220,38,38,0.25); padding:0.6rem 0.8rem;">
              <div class="text-xs font-bold" style="color:var(--danger);">⚠ Last error (${lastErr.stage})</div>
              <div class="text-xs" style="color:var(--text); font-family:ui-monospace,monospace; word-break:break-all; margin-top:4px;">${MM.escapeHtml(lastErr.message)}</div>
              <div class="text-xs text-faint mt-1">Common fixes:</div>
              <ul class="text-xs text-faint" style="margin:4px 0 0 1.2rem; padding:0;">
                <li>Make sure the URL ends with <code>/exec</code> (not <code>/dev</code>)</li>
                <li>In Apps Script Deploy → Manage deployments, set "Who has access" = <strong>Anyone</strong></li>
                <li>Open the URL directly in a browser - it should return JSON starting with <code>{"ok":true</code></li>
                <li>If you updated the script, redeploy: Deploy → Manage deployments → Edit → Version = New version</li>
              </ul>
            </div>
          ` : ''}
        </div>
      </div>

      <div class="card mt-2" style="max-width:680px;">
        <h3 style="font-size:0.95rem; margin-bottom:0.6rem;">📋 Apps Script source code</h3>
        <p class="text-xs text-muted mb-2">Copy this code into your Google Sheet's Apps Script editor (Extensions → Apps Script). Or download the file and upload it directly.</p>
        <div class="code-actions">
          <button class="btn btn-gold btn-sm" id="copyCodeBtn">📋 Copy code</button>
          <button class="btn btn-outline btn-sm" id="downloadCodeBtn">⬇ Download Code.gs</button>
          <button class="btn btn-outline btn-sm" id="toggleCodePreviewBtn">👁 Show / hide preview</button>
        </div>
        <div class="code-preview hidden" id="codePreview">Loading...</div>
      </div>

      <div class="card mt-2" style="max-width:680px;">
        <h3 style="font-size:0.95rem; margin-bottom:0.6rem;">Setup instructions</h3>
        <ol style="padding-left:1.2rem; line-height:1.7; color:var(--text-muted);">
          <li>Create a new Google Sheet.</li>
          <li>Open <strong>Extensions &rarr; Apps Script</strong>.</li>
          <li>Delete the default code, paste the Code.gs source (use Copy button above).</li>
          <li>Click <strong>Deploy &rarr; New deployment &rarr; Web app</strong>.</li>
          <li>Set <em>Execute as</em> = "Me", <em>Who has access</em> = "Anyone".</li>
          <li>Authorize when prompted, copy the <code>/exec</code> URL.</li>
          <li>Paste it above and click "Save URL".</li>
        </ol>
        <p class="text-xs text-faint">The sheet auto-creates 5 tabs: <code>Products</code>, <code>Orders</code>, <code>Tickets</code>, <code>Settings</code>, <code>Categories</code>. Build dashboards / pivot tables directly on the sheet.</p>
      </div>
    `;
  }

  function bindSheet() {
    const save = $('saveSheet');
    if (save) save.addEventListener('click', async () => {
      save.disabled = true; save.innerHTML = '<span class="spinner"></span> Saving...';
      const r = await MM.apiPut('/api/admin/settings', { googleSheetUrl: $('sheetUrl').value.trim() });
      if (r && r.ok) { MM.toast('Sheet URL saved', 'success'); await refreshAll(); }
      else MM.toast('Save failed', 'error');
      save.disabled = false; save.textContent = 'Save URL';
    });
    const sync = $('syncNow');
    if (sync) sync.addEventListener('click', async () => {
      sync.disabled = true; sync.innerHTML = '<span class="spinner"></span> Pulling...';
      const r = await MM.apiPost('/api/admin/sync-now', {});
      if (r && r.ok) { MM.toast('Pulled from sheet', 'success'); await refreshAll(); }
      else MM.toast('Pull failed - check URL', 'error');
      sync.disabled = false; sync.textContent = 'Pull from sheet now';
    });
    const push = $('pushAll');
    if (push) push.addEventListener('click', async () => {
      if (!confirm('Push ALL local data to the sheet? This overwrites sheet contents.')) return;
      push.disabled = true; push.innerHTML = '<span class="spinner"></span> Pushing...';
      const r = await MM.apiPost('/api/admin/push-all', {});
      if (r && r.ok) { MM.toast('Pushed to sheet', 'success'); }
      else MM.toast('Push failed - check URL', 'error');
      push.disabled = false; push.textContent = 'Push all data to sheet';
    });

    // v2.0: Code.gs copy + download + preview
    const copyBtn = $('copyCodeBtn');
    const dlBtn = $('downloadCodeBtn');
    const toggleBtn = $('toggleCodePreviewBtn');
    const preview = $('codePreview');

    async function loadCode() {
      if (!preview || preview.dataset.loaded) return;
      try {
        const res = await MM.apiGet('/api/apps-script');
        if (res && res.ok && res.source) {
          preview.dataset.loaded = '1';
          // Render with line numbers
          const lines = res.source.split('\n');
          preview.innerHTML = lines.map((line, i) =>
            `<span class="line-num">${String(i + 1).padStart(3, ' ')}</span>${MM.escapeHtml(line)}`
          ).join('\n');
        } else {
          preview.textContent = 'Failed to load: ' + (res && res.error ? res.error : 'unknown');
        }
      } catch (e) {
        preview.textContent = 'Error: ' + String(e);
      }
    }

    if (copyBtn) copyBtn.addEventListener('click', async () => {
      copyBtn.disabled = true; copyBtn.innerHTML = '<span class="spinner"></span> Loading...';
      try {
        const res = await MM.apiGet('/api/apps-script');
        if (res && res.ok && res.source) {
          await navigator.clipboard.writeText(res.source);
          MM.toast('Code.gs copied to clipboard (' + res.source.length + ' chars)', 'success');
        } else {
          MM.toast('Failed to load code', 'error');
        }
      } catch (e) {
        MM.toast('Clipboard error: ' + String(e), 'error');
      }
      copyBtn.disabled = false; copyBtn.textContent = '📋 Copy code';
    });

    if (dlBtn) dlBtn.addEventListener('click', () => {
      // Direct download via the download endpoint
      const a = document.createElement('a');
      a.href = MM.withPort('/api/apps-script?download=1');
      a.download = 'Code.gs';
      document.body.appendChild(a);
      a.click();
      a.remove();
      MM.toast('Download started', 'success');
    });

    if (toggleBtn) toggleBtn.addEventListener('click', () => {
      if (!preview) return;
      const isHidden = preview.classList.contains('hidden');
      if (isHidden) {
        preview.classList.remove('hidden');
        loadCode();
        toggleBtn.textContent = '👁 Hide preview';
      } else {
        preview.classList.add('hidden');
        toggleBtn.textContent = '👁 Show / hide preview';
      }
    });
  }

  // ---------- v1.2: CATEGORIES ----------
  function viewCategories() {
    const cats = (snap && snap.categories) || [];
    const products = snap.products || [];
    const countFor = (name) => products.filter(p => p.category === name).length;
    return `
      <div class="flex justify-between items-center mb-2">
        <p class="text-muted" style="margin:0;">${cats.length} categor${cats.length === 1 ? 'y' : 'ies'}</p>
      </div>
      <div class="card mb-2" style="max-width:600px;">
        <h3 style="font-size:0.95rem; margin-bottom:0.5rem;">Add new category</h3>
        <div class="flex gap-1">
          <input id="newCatName" class="input" type="text" placeholder="e.g. Vouchers, Memberships, ..." />
          <button class="btn btn-gold btn-sm" id="addCatBtn">Add</button>
        </div>
      </div>
      ${cats.length === 0 ? '<div class="empty-state"><div class="icon">🏷️</div>No categories yet.</div>' : `
        <div class="category-list">
          ${cats.map(c => `
            <div class="category-row">
              <span class="cat-name">${MM.escapeHtml(c)}</span>
              <span class="cat-count">${countFor(c)} product${countFor(c) === 1 ? '' : 's'}</span>
              <button class="btn btn-ghost btn-sm" data-ren-cat="${MM.escapeHtml(c)}">Rename</button>
              <button class="btn btn-ghost btn-sm" data-del-cat="${MM.escapeHtml(c)}" style="color:var(--danger);">Delete</button>
            </div>
          `).join('')}
        </div>
      `}
    `;
  }

  function bindCategories() {
    const addBtn = $('addCatBtn');
    if (addBtn) addBtn.addEventListener('click', async () => {
      const name = $('newCatName').value.trim();
      if (!name) { MM.toast('Enter a category name', 'error'); return; }
      const r = await MM.apiPost('/api/admin/categories', { name });
      if (r && r.ok) { MM.toast('Category added', 'success'); await refreshAll(); }
      else MM.toast((r && r.error) || 'Add failed', 'error');
    });
    document.querySelectorAll('[data-ren-cat]').forEach(b => {
      b.addEventListener('click', async () => {
        const oldName = b.dataset.renCat;
        const newName = prompt('Rename category to:', oldName);
        if (!newName || newName === oldName) return;
        const r = await MM.apiPut('/api/admin/categories/' + encodeURIComponent(oldName), { newName });
        if (r && r.ok) { MM.toast('Category renamed', 'success'); await refreshAll(); }
        else MM.toast('Rename failed', 'error');
      });
    });
    document.querySelectorAll('[data-del-cat]').forEach(b => {
      b.addEventListener('click', async () => {
        if (!confirm('Delete this category? Products using it will keep their current value but won\'t appear in the dropdown filter until you re-assign.')) return;
        const r = await MM.apiDelete('/api/admin/categories/' + encodeURIComponent(b.dataset.delCat));
        if (r && r.ok) { MM.toast('Category deleted', 'success'); await refreshAll(); }
        else MM.toast('Delete failed', 'error');
      });
    });
  }

  // ---------- v1.2: NOTIFICATIONS ----------
  function viewNotify() {
    const cfg = snap.notifyConfigured || {};
    const s = snap.settings || {};
    return `
      <div class="card" style="max-width:720px;">
        <h2 style="font-size:1.1rem; margin-bottom:0.5rem;">Notification channels</h2>
        <p class="text-muted text-sm">Configure email (Nodemailer) and Telegram bot delivery here. These take effect immediately and override any .env values. Values set here are stored in memory and reset on server restart — for permanent production use, set them in <code>.env</code>.</p>

        <div class="card mt-2 mb-2" style="background:var(--bg-muted); padding:0.7rem 0.9rem;">
          <div class="flex items-center justify-between">
            <div>
              <strong>📧 Email (Nodemailer)</strong>
              <div class="text-xs text-faint">Status: ${cfg.email ? '✓ configured (source: ' + (cfg.emailSource || 'env') + ')' : '✗ not configured'}</div>
            </div>
            <span class="badge ${cfg.email ? '' : 'danger'}">${cfg.email ? 'active' : 'inactive'}</span>
          </div>
        </div>

        <details class="settings-collapse" open>
          <summary>SMTP configuration</summary>
          <div class="settings-collapse-body">
            <div class="field-row">
              <div class="field">
                <label class="label">SMTP host</label>
                <input id="smtpHost" class="input" type="text" value="${MM.escapeHtml(s.smtpHost || '')}" placeholder="smtp.gmail.com / smtp.mailgun.org / ..." />
              </div>
              <div class="field">
                <label class="label">Port</label>
                <input id="smtpPort" class="input" type="number" value="${MM.escapeHtml(s.smtpPort || '587')}" placeholder="587 (TLS) or 465 (SSL)" />
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <label class="label">Username</label>
                <input id="smtpUser" class="input" type="text" value="${MM.escapeHtml(s.smtpUser || '')}" placeholder="your@email.com" autocomplete="off" />
              </div>
              <div class="field">
                <label class="label">Password</label>
                <input id="smtpPassword" class="input" type="password" value="${MM.escapeHtml(s.smtpPassword || '')}" placeholder="app-specific password" autocomplete="off" />
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <label class="label">From address</label>
                <input id="smtpFrom" class="input" type="text" value="${MM.escapeHtml(s.smtpFrom || '')}" placeholder="MIDAS MARKET <noreply@yourdomain.com>" />
              </div>
              <div class="field">
                <label class="label">Secure (SSL)</label>
                <select id="smtpSecure" class="select">
                  <option value="false" ${!s.smtpSecure ? 'selected' : ''}>false (STARTTLS - port 587)</option>
                  <option value="true" ${s.smtpSecure ? 'selected' : ''}>true (SSL - port 465)</option>
                </select>
              </div>
            </div>
            <button class="btn btn-gold btn-sm" id="saveSmtpBtn">Save SMTP config</button>
          </div>
        </details>

        <div class="card mt-2 mb-2" style="background:var(--bg-muted); padding:0.7rem 0.9rem;">
          <div class="flex items-center justify-between">
            <div>
              <strong>🤖 Telegram bot</strong>
              <div class="text-xs text-faint">Status: ${cfg.telegram ? '✓ configured (source: ' + (cfg.telegramSource || 'env') + ')' : '✗ not configured'}</div>
            </div>
            <span class="badge ${cfg.telegram ? '' : 'danger'}">${cfg.telegram ? 'active' : 'inactive'}</span>
          </div>
        </div>

        <details class="settings-collapse" open>
          <summary>Telegram bot configuration</summary>
          <div class="settings-collapse-body">
            <div class="field">
              <label class="label">Bot token</label>
              <input id="telegramBotToken" class="input font-mono" type="password" value="${MM.escapeHtml(s.telegramBotToken || '')}" placeholder="123456:ABC-DEF1234ghIkl-zyx57W2v1u123ew11" autocomplete="off" />
              <p class="text-xs text-faint mt-1">Create a bot with <a href="https://t.me/BotFather" target="_blank" rel="noopener">@BotFather</a> on Telegram, then paste the token here.</p>
            </div>
            <button class="btn btn-gold btn-sm" id="saveTelegramBtn">Save Telegram config</button>
          </div>
        </details>

        <h3 style="font-size:0.95rem; margin:1rem 0 0.5rem;">Test notification</h3>
        <p class="text-xs text-muted mb-2">Send a test message to verify your config works.</p>
        <div class="field-row">
          <div class="field">
            <label class="label">Test email to</label>
            <input id="testEmail" class="input" type="email" placeholder="you@mail.com" />
          </div>
          <div class="field">
            <label class="label">Test Telegram chat ID</label>
            <input id="testChatId" class="input" type="text" placeholder="numeric chat id" />
          </div>
        </div>
        <button class="btn btn-gold btn-sm" id="sendTestBtn">Send test notification</button>
      </div>

      <div class="card mt-2" style="max-width:720px;">
        <h3 style="font-size:0.95rem; margin-bottom:0.5rem;">In-browser notifications</h3>
        <p class="text-xs text-muted mb-2">The admin dashboard plays a sound and shows a browser notification when a new order arrives. Grant permission below to enable the OS-level notification.</p>
        <button class="btn btn-outline btn-sm" id="grantNotifBtn">Grant browser notification permission</button>
        <span class="text-xs text-faint mt-1" id="notifPermStatus"></span>
      </div>

      <div class="card mt-2" style="max-width:720px;">
        <h3 style="font-size:0.95rem; margin-bottom:0.5rem;">Auto-payment verification</h3>
        <p class="text-xs text-muted mb-2">The server checks every 60 seconds for pending orders with a txHash and verifies them via the explorer APIs. Configure API keys in Settings.</p>
        <p class="text-xs text-faint">USDC Polygon: requires <code>POLYGONSCAN_API_KEY</code><br>
        USDT BEP20: requires <code>BSCSCAN_API_KEY</code><br>
        LTC: free (no key needed, uses BlockCypher)</p>
      </div>
    `;
  }

  function bindNotify() {
    // v2.0: Save SMTP config
    const saveSmtp = $('saveSmtpBtn');
    if (saveSmtp) saveSmtp.addEventListener('click', async () => {
      saveSmtp.disabled = true; saveSmtp.innerHTML = '<span class="spinner"></span> Saving...';
      const r = await MM.apiPut('/api/admin/settings', {
        smtpHost: $('smtpHost').value.trim(),
        smtpPort: $('smtpPort').value.trim(),
        smtpSecure: $('smtpSecure').value === 'true',
        smtpUser: $('smtpUser').value.trim(),
        smtpPassword: $('smtpPassword').value,
        smtpFrom: $('smtpFrom').value.trim()
      });
      if (r && r.ok) { MM.toast('SMTP config saved - test it below', 'success'); await refreshAll(); }
      else MM.toast('Save failed', 'error');
      saveSmtp.disabled = false; saveSmtp.textContent = 'Save SMTP config';
    });
    // v2.0: Save Telegram bot token
    const saveTg = $('saveTelegramBtn');
    if (saveTg) saveTg.addEventListener('click', async () => {
      saveTg.disabled = true; saveTg.innerHTML = '<span class="spinner"></span> Saving...';
      const r = await MM.apiPut('/api/admin/settings', {
        telegramBotToken: $('telegramBotToken').value.trim()
      });
      if (r && r.ok) { MM.toast('Telegram bot token saved', 'success'); await refreshAll(); }
      else MM.toast('Save failed', 'error');
      saveTg.disabled = false; saveTg.textContent = 'Save Telegram config';
    });

    const btn = $('sendTestBtn');
    if (btn) btn.addEventListener('click', async () => {
      const toEmail = $('testEmail').value.trim();
      const toChatId = $('testChatId').value.trim();
      if (!toEmail && !toChatId) { MM.toast('Enter an email or chat ID', 'error'); return; }
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Sending...';
      const r = await MM.apiPost('/api/admin/notify-test', { toEmail, toChatId });
      if (r && r.ok) {
        const res = r.results || {};
        let msg = '';
        if (res.email) msg += 'Email: ' + (res.email.ok ? 'sent OK' : 'failed - ' + (res.email.reason || '?')) + '. ';
        if (res.telegram) msg += 'Telegram: ' + (res.telegram.ok ? 'sent OK' : 'failed - ' + (res.telegram.reason || '?')) + '.';
        MM.toast(msg || 'No channels configured', res.email && res.email.ok || res.telegram && res.telegram.ok ? 'success' : 'error');
      } else MM.toast('Test failed', 'error');
      btn.disabled = false; btn.textContent = 'Send test notification';
    });
    const grantBtn = $('grantNotifBtn');
    if (grantBtn) grantBtn.addEventListener('click', async () => {
      const ok = await MM.ensureNotificationPermission();
      $('notifPermStatus').textContent = ok ? '✓ Permission granted' : '✗ Denied or unavailable';
      if (ok) {
        MM.showBrowserNotification('MIDAS MARKET', 'Notifications enabled - you will be alerted when new orders arrive.');
        MM.playSound('new-order');
      }
    });
    // Show current permission status
    if ('Notification' in window) {
      const s = $('notifPermStatus');
      if (s) s.textContent = Notification.permission === 'granted'
        ? '✓ Already granted'
        : (Notification.permission === 'denied' ? '✗ Blocked' : 'not yet requested');
    }
  }

  // ---------- helpers ----------
  // v1.1: image upload - handles file input, drag-drop, preview, and the upload API call
  function bindImageUpload(modal) {
    const fileInput = modal.querySelector('#pImgFile');
    const dropZone = modal.querySelector('#imgDropZone');
    const preview = modal.querySelector('#imgPreview');
    const previewImg = modal.querySelector('#imgPreviewImg');
    const previewName = modal.querySelector('#imgPreviewName');
    const urlInput = modal.querySelector('#pImg');
    const clearBtn = modal.querySelector('#imgClear');

    if (!fileInput || !dropZone) return;

    // Drag-and-drop
    ['dragenter', 'dragover'].forEach(evt => {
      dropZone.addEventListener(evt, (e) => {
        e.preventDefault(); e.stopPropagation();
        dropZone.classList.add('dragover');
      });
    });
    ['dragleave', 'drop'].forEach(evt => {
      dropZone.addEventListener(evt, (e) => {
        e.preventDefault(); e.stopPropagation();
        dropZone.classList.remove('dragover');
      });
    });
    dropZone.addEventListener('drop', (e) => {
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) {
        fileInput.files = files;
        fileInput.dispatchEvent(new Event('change'));
      }
    });

    fileInput.addEventListener('change', async () => {
      const file = fileInput.files && fileInput.files[0];
      if (!file) return;
      if (file.size > 4 * 1024 * 1024) {
        MM.toast('Image too large (max 4 MB)', 'error');
        fileInput.value = '';
        return;
      }
      // Show a local preview immediately
      const objUrl = URL.createObjectURL(file);
      previewImg.src = objUrl;
      previewImg.style.display = '';
      previewName.textContent = file.name + ' (' + (file.size / 1024).toFixed(1) + ' KB)';
      preview.classList.add('show');

      // Upload to server
      const fd = new FormData();
      fd.append('image', file);
      try {
        const port = new URL(window.location.href).searchParams.get('XTransformPort');
        const uploadUrl = MM.withPort('/api/admin/upload');
        const res = await fetch(uploadUrl, {
          method: 'POST',
          credentials: 'include',
          body: fd
        });
        const data = await res.json();
        if (data && data.ok) {
          urlInput.value = data.path;
          previewName.textContent = data.path + ' (' + (file.size / 1024).toFixed(1) + ' KB)';
          MM.toast('Image uploaded', 'success');
        } else {
          MM.toast((data && data.error) || 'Upload failed', 'error');
        }
      } catch (err) {
        MM.toast('Network error during upload', 'error');
      } finally {
        URL.revokeObjectURL(objUrl);
      }
    });

    // URL field manual change -> update preview
    urlInput.addEventListener('input', () => {
      const v = urlInput.value.trim();
      if (v) {
        previewImg.src = v;
        previewImg.style.display = '';
        previewName.textContent = v;
        preview.classList.add('show');
      } else {
        preview.classList.remove('show');
      }
    });

    // Clear button
    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        urlInput.value = '';
        previewImg.src = '';
        previewImg.style.display = 'none';
        previewName.textContent = '';
        preview.classList.remove('show');
        fileInput.value = '';
      });
    }
  }

  function contactStr(c) {
    if (!c) return '-';
    const parts = [];
    if (c.telegram) parts.push('TG:' + c.telegram);
    if (c.whatsapp) parts.push('WA:' + c.whatsapp);
    if (c.email) parts.push(c.email);
    return parts.length ? parts.join(' · ') : '-';
  }
})();
