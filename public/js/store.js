/* ===========================================================================
   MIDAS MARKET v1.2 - customer storefront JS
   - Loads products from /api/products
   - In-memory filter/search/sort/stock-filter (preserves input on every 5s sync)
   - Product card with stock badge + quick view button
   - Quick view modal: image, stock, qty selector, add to cart, ask ticket, checkout
   - Cart modal: review items, checkout all
   - Admin contact modal: Telegram QR + click-to-copy
   - Marquee warning banner + no-refund footer (text from settings)
   ========================================================================== */

(function () {
  const $ = (id) => document.getElementById(id);

  // ---------- state ----------
  let allProducts = [];
  let categories = [];
  let currentViewMode = 'grid'; // v2.1: 'grid' or 'list' (mobile only)
  let cachedPrices = null; // v2.1: { USDC: 1, LTC: 85, USDT: 1 } from /api/prices
  let settings = {
    appVersion: '2.1.0',
    paymentsEnabled: true,
    merchantUsdcAddress: '',
    merchantUsdcNetwork: 'Polygon',
    merchantUsdcToken: 'USDC',
    merchantLtcAddress: '',
    merchantLtcNetwork: 'Litecoin',
    merchantLtcToken: 'LTC',
    merchantUsdtBep20Address: '',
    merchantUsdtBep20Network: 'BEP20 (BSC)',
    merchantUsdtBep20Token: 'USDT',
    storeName: 'MIDAS MARKET',
    storeTagline: '',
    storeLogo: 'icon.svg',
    heroImage: '',
    heroTitle: '',
    heroBody: '',
    marqueeText: '',
    footerNoRefundText: '',
    adminTelegram: '',
    adminWhatsapp: '',
    adminEmail: '',
    futurePaymentMethods: []
  };

  // ---------- initial load ----------
  async function boot() {
    try {
      const [productsRes, settingsRes] = await Promise.all([
        MM.apiGet('/api/products'),
        MM.apiGet('/api/settings')
      ]);
      if (productsRes && productsRes.ok) allProducts = productsRes.products || [];
      if (settingsRes && settingsRes.ok) {
        settings = Object.assign(settings, settingsRes.settings || {});
        if (Array.isArray(settingsRes.categories)) categories = settingsRes.categories;
        applySettings();
      }
      populateCategories();
      render();
    } catch (e) {
      MM.toast('Failed to load products', 'error');
    }

    // v2.1: fetch real-time crypto prices for currency conversion
    fetchPrices();

    // start 5s background sync (delta-only, never clears inputs)
    MM.startSync({
      intervalMs: 5000,
      onDelta: (snap) => {
        if (snap.products) allProducts = snap.products;
        if (snap.categories) categories = snap.categories;
        if (snap.settings) {
          settings = Object.assign(settings, snap.settings);
          applySettings();
        }
        populateCategories();
        render(); // re-renders ONLY the grid + result count, not the inputs
      }
    });

    // Initialize cart badge count
    MM.cartLoad();
  }

  // v2.1: fetch real-time prices from /api/prices (cached 60s server-side)
  async function fetchPrices() {
    try {
      const res = await MM.apiGet('/api/prices');
      if (res && res.ok && res.prices) {
        cachedPrices = res.prices;
      }
    } catch (e) { /* silent - prices are optional */ }
  }

  // v2.1: convert an amount from one currency to another using cached prices
  // amount: number, from: 'USDC'|'LTC'|'USDT', to: 'USDC'|'LTC'|'USDT'
  function convertCurrency(amount, from, to) {
    if (!cachedPrices) return amount; // can't convert without prices
    if (from === to) return amount;
    const fromUsd = (amount * (cachedPrices[from] || 1));
    const toUsd = cachedPrices[to] || 1;
    return +(fromUsd / toUsd).toFixed(6);
  }

  function applySettings() {
    // Title + brand text
    document.title = (settings.storeName || 'MIDAS MARKET') + ' - Digital Goods Store';
    const brand = document.querySelector('.brand-text');
    if (brand && settings.storeName) brand.textContent = settings.storeName;
    // Logo
    const brandLogo = $('brandLogo');
    if (brandLogo && settings.storeLogo) {
      brandLogo.src = settings.storeLogo;
      const favicon = $('faviconLink');
      if (favicon) favicon.href = settings.storeLogo;
    }
    // Version display
    if (settings.appVersion) MM.setVersionDisplay(settings.appVersion);
    // Hero
    if (settings.heroTitle) $('storeTagline').textContent = settings.heroTitle;
    else if (settings.storeTagline) $('storeTagline').textContent = settings.storeTagline;
    if (settings.heroBody) $('storeSub').textContent = settings.heroBody;
    // Hero background image
    const heroCard = $('heroCard');
    if (heroCard && settings.heroImage) {
      heroCard.style.setProperty('--hero-bg', `url('${settings.heroImage}')`);
      heroCard.classList.add('has-bg');
    } else if (heroCard) {
      heroCard.classList.remove('has-bg');
    }
    // Marquee text - duplicate for seamless loop
    const marqueeText = settings.marqueeText || '⚠️ No refund policy. Read product descriptions carefully before checkout.';
    const track = $('marqueeTrack');
    if (track) {
      track.innerHTML =
        '<span class="marquee-item">' + MM.escapeHtml(marqueeText) + '</span>' +
        '<span class="marquee-item">' + MM.escapeHtml(marqueeText) + '</span>';
    }
    // Footer no-refund text
    const nrf = $('noRefundFooter');
    if (nrf && settings.footerNoRefundText) nrf.textContent = settings.footerNoRefundText;
    // v2.1: payments enabled/disabled banner
    const pdb = $('paymentsDisabledBanner');
    if (pdb) pdb.classList.toggle('hidden', settings.paymentsEnabled !== false);
  }

  // ---------- categories dropdown ----------
  function populateCategories() {
    const sel = $('categoryFilter');
    if (!sel) return;
    const cur = sel.value;
    // Prefer the categories list from settings; fall back to extracting from products
    let cats = (categories && categories.length) ? categories.slice() :
      Array.from(new Set(allProducts.map(p => p.category).filter(Boolean))).sort();
    sel.innerHTML = '<option value="">All categories</option>' +
      cats.map(c => `<option value="${MM.escapeHtml(c)}">${MM.escapeHtml(c)}</option>`).join('');
    if (cur) sel.value = cur;
  }

  // ---------- filter logic ----------
  function getFiltered() {
    const q = ($('searchInput').value || '').trim().toLowerCase();
    const cat = $('categoryFilter').value;
    const stockF = $('stockFilter') ? $('stockFilter').value : '';
    const sort = $('sortSelect').value;
    let list = allProducts.slice();
    if (q) list = list.filter(p =>
      (p.name || '').toLowerCase().includes(q) ||
      (p.description || '').toLowerCase().includes(q) ||
      (p.category || '').toLowerCase().includes(q)
    );
    if (cat) list = list.filter(p => p.category === cat);
    if (stockF === 'in') list = list.filter(p => (Number(p.stock) || 0) > 0);
    if (stockF === 'out') list = list.filter(p => (Number(p.stock) || 0) <= 0);
    if (sort === 'price_asc') list.sort((a, b) => a.price - b.price);
    else if (sort === 'price_desc') list.sort((a, b) => b.price - a.price);
    else if (sort === 'name') list.sort((a, b) => (a.name || '').localeCompare(b.name || ''));
    else list.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
    return list;
  }

  function isNew(p) {
    if (!p.createdAt) return false;
    return Date.now() - p.createdAt < 1000 * 60 * 60 * 48; // 48h
  }

  function stockBadgeHtml(p) {
    const s = Number(p.stock) || 0;
    if (s <= 0) return '<span class="stock-badge out-of-stock">Out of stock</span>';
    if (s <= 5)  return '<span class="stock-badge low-stock">' + s + ' left</span>';
    return '<span class="stock-badge in-stock">In stock</span>';
  }

  // ---------- render ----------
  function render() {
    const list = getFiltered();
    const grid = $('productGrid');
    $('resultCount').textContent = list.length + ' product' + (list.length === 1 ? '' : 's');
    if (list.length === 0) {
      grid.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;">
          <div class="icon">🛒</div>
          <div>No products match your search.</div>
        </div>`;
      return;
    }
    grid.innerHTML = list.map(p => `
      <article class="product-card" data-id="${p.id}" tabindex="0" role="button" aria-label="${MM.escapeHtml(p.name)}">
        <div class="img-wrap">
          ${isNew(p) ? '<span class="new-badge">NEW</span>' : ''}
          ${stockBadgeHtml(p)}
          <img src="${MM.escapeHtml(p.image || 'assets/product-placeholder.svg')}" alt="${MM.escapeHtml(p.name)}" loading="lazy" onerror="this.src='assets/product-placeholder.svg'" />
        </div>
        <div class="body">
          <span class="category">${MM.escapeHtml(p.category || 'General')}</span>
          <div class="name">${MM.escapeHtml(p.name)}</div>
          <div class="price">${Number(p.price).toFixed(2)} <span class="currency">${MM.escapeHtml(p.currency || 'USDC')}</span></div>
        </div>
        <button class="quick-view-btn" data-qv="${p.id}" title="Quick view" aria-label="Quick view">👁 Quick view</button>
      </article>
    `).join('');
    grid.querySelectorAll('.product-card').forEach(card => {
      card.addEventListener('click', (e) => {
        // Ignore clicks on the quick view button itself - they have their own handler
        if (e.target.closest('.quick-view-btn')) return;
        openProductModal(card.dataset.id);
      });
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openProductModal(card.dataset.id); }
      });
    });
    // v1.2: quick view buttons
    grid.querySelectorAll('.quick-view-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        openQuickViewModal(btn.dataset.qv);
      });
    });
  }

  // ---------- v1.2: quick view modal ----------
  function openQuickViewModal(id) {
    const p = allProducts.find(x => x.id === id);
    if (!p) return;
    const inStock = (Number(p.stock) || 0) > 0;
    const max = Number(p.stock) || 0;
    let qty = 1;
    const cartItems = MM.cartLoad();
    const inCart = cartItems.find(i => i.productId === p.id);

    const html = `
      <div class="modal-header">
        <h3 class="modal-title">Quick view</h3>
        <button class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <div style="display:grid; grid-template-columns: 120px 1fr; gap:0.8rem; margin-bottom:0.8rem;">
          <div style="aspect-ratio:1; background:var(--bg-muted); border-radius:8px; overflow:hidden;">
            <img src="${MM.escapeHtml(p.image || 'assets/product-placeholder.svg')}" alt="${MM.escapeHtml(p.name)}" style="width:100%; height:100%; object-fit:cover;" onerror="this.src='assets/product-placeholder.svg'" />
          </div>
          <div>
            <span class="badge sky">${MM.escapeHtml(p.category || 'General')}</span>
            <div class="font-bold" style="font-size:1rem; margin-top:4px;">${MM.escapeHtml(p.name)}</div>
            <div class="font-bold" style="font-size:1.3rem; color:var(--primary-strong); margin-top:4px;">${MM.fmtPrice(p.price, p.currency)}</div>
            ${stockBadgeHtml(p)}
            ${inCart ? '<div class="text-xs text-muted mt-1">Already in cart: <strong>' + inCart.quantity + '</strong></div>' : ''}
          </div>
        </div>
        <p class="text-sm text-muted" style="margin-bottom:0.8rem;">${MM.escapeHtml((p.description || '').slice(0, 220))}${(p.description || '').length > 220 ? '...' : ''}</p>

        <div class="field">
          <label class="label">Quantity</label>
          <div class="qty-selector" id="qvQtySelector">
            <button type="button" id="qvQtyMinus" ${inStock ? '' : 'disabled'}>&minus;</button>
            <span class="qty-value" id="qvQtyValue">1</span>
            <button type="button" id="qvQtyPlus" ${inStock ? '' : 'disabled'}>+</button>
          </div>
          <span class="text-xs text-faint" style="margin-left:0.6rem;">${max} available</span>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-outline" data-close>Close</button>
        <button class="btn btn-ghost" id="qvAskBtn" title="Ask a question about this product">💬 Ask</button>
        <button class="btn btn-outline" id="qvDetailBtn">Full details</button>
        <button class="btn btn-gold" id="qvAddCart" ${inStock ? '' : 'disabled'}>${inCart ? 'Update cart' : 'Add to cart'}</button>
      </div>`;

    const back = MM.openModal(html);
    back.querySelector('.modal-close').onclick = MM.closeModal;
    back.querySelector('[data-close]').onclick = MM.closeModal;

    if (inStock) {
      back.querySelector('#qvQtyMinus').onclick = () => {
        if (qty > 1) { qty--; back.querySelector('#qvQtyValue').textContent = String(qty); }
      };
      back.querySelector('#qvQtyPlus').onclick = () => {
        if (qty < max) { qty++; back.querySelector('#qvQtyValue').textContent = String(qty); }
      };
    }

    back.querySelector('#qvAddCart').onclick = () => {
      if (!inStock) return;
      // If already in cart, update qty; else add fresh
      const items = MM.cartLoad();
      const ex = items.find(i => i.productId === p.id);
      if (ex) {
        MM.cartSetQty(p.id, qty);
      } else {
        MM.cartAdd(p, qty);
      }
      MM.toast(qty + ' x ' + p.name + ' added to cart', 'success');
      MM.closeModal();
    };

    back.querySelector('#qvDetailBtn').onclick = () => {
      MM.closeModal();
      openProductModal(p.id);
    };

    back.querySelector('#qvAskBtn').onclick = () => {
      MM.closeModal();
      openTicketModal(p);
    };
  }

  // ---------- v1.2: cart modal ----------
  function openCartModal() {
    const items = MM.cartLoad();
    // v2.1: Build available payment currencies from settings (only those with wallet addresses)
    const payCurrencies = [];
    // v2.2.1: Respect per-payment toggles
    if (settings.merchantUsdcAddress && settings.usdcEnabled !== false) payCurrencies.push({ key: 'USDC-Polygon', token: 'USDC', label: 'USDC · Polygon' });
    if (settings.merchantLtcAddress && settings.ltcEnabled !== false) payCurrencies.push({ key: 'LTC', token: 'LTC', label: 'LTC · Litecoin' });
    if (settings.merchantUsdtBep20Address && settings.usdtEnabled !== false) payCurrencies.push({ key: 'USDT-BEP20', token: 'USDT', label: 'USDT · BEP20' });
    const defaultCurrency = payCurrencies[0] || { key: 'USDC-Polygon', token: 'USDC', label: 'USDC' };

    const html = `
      <div class="modal-header">
        <h3 class="modal-title">🛒 Your cart</h3>
        <button class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        ${items.length === 0 ? `
          <div class="empty-state"><div class="icon">🛒</div><div>Your cart is empty.</div>
          <div class="text-xs text-faint mt-1">Add products via Quick view.</div></div>
        ` : `
          <div class="cart-list" id="cartList">
            ${items.map(i => `
              <div class="cart-list-item" data-pid="${i.productId}">
                <img src="${MM.escapeHtml(i.image)}" alt="" onerror="this.src='assets/product-placeholder.svg'" />
                <div class="ci-name">${MM.escapeHtml(i.name)}<div class="text-xs text-faint">${i.quantity} × ${Number(i.price).toFixed(2)} ${i.currency}</div></div>
                <div class="qty-selector" style="transform:scale(0.85); transform-origin:right center;">
                  <button type="button" data-ci-minus="${i.productId}">&minus;</button>
                  <span class="qty-value">${i.quantity}</span>
                  <button type="button" data-ci-plus="${i.productId}">+</button>
                </div>
                <div class="ci-price">${(i.price * i.quantity).toFixed(2)} ${i.currency}</div>
                <button class="ci-remove" data-ci-remove="${i.productId}" title="Remove">&times;</button>
              </div>
            `).join('')}
          </div>

          ${payCurrencies.length > 0 ? `
            <label class="label">Pay with</label>
            <div class="cart-currency-selector" id="cartCurrencySelector">
              ${payCurrencies.map((c, idx) => `
                <button type="button" class="cart-currency-btn ${idx === 0 ? 'active' : ''}" data-curkey="${c.key}" data-curtoken="${c.token}">${MM.escapeHtml(c.label)}</button>
              `).join('')}
            </div>
            <div class="cart-total-row">
              <span class="ctr-label">Total</span>
              <div>
                <div class="ctr-value" id="cartTotalValue">—</div>
                <div class="cart-conversion-info" id="cartConversionInfo"></div>
              </div>
            </div>
          ` : `
            <div class="payments-disabled-banner">No payment methods configured. Please contact admin.</div>
          `}
        `}
      </div>
      <div class="modal-footer">
        <button class="btn btn-outline" data-close>Close</button>
        ${items.length > 0 ? '<button class="btn btn-danger btn-sm" id="clearCartBtn">Clear cart</button>' : ''}
        ${items.length > 0 && payCurrencies.length > 0 ? '<button class="btn btn-gold" id="checkoutCartBtn">Checkout all</button>' : ''}
      </div>`;

    const back = MM.openModal(html);
    back.querySelector('.modal-close').onclick = MM.closeModal;
    back.querySelector('[data-close]').onclick = MM.closeModal;

    if (items.length === 0) return;

    // v2.1: selected payment currency state
    let selectedCurKey = defaultCurrency.key;
    let selectedCurToken = defaultCurrency.token;

    // Update total when currency changes
    function updateCartTotal() {
      const cartItems = MM.cartLoad();
      let totalInSelected = 0;
      const conversions = [];
      cartItems.forEach(i => {
        const itemTotal = i.price * i.quantity; // in item's original currency
        const converted = convertCurrency(itemTotal, i.currency, selectedCurToken);
        totalInSelected += converted;
        if (i.currency !== selectedCurToken) {
          conversions.push(`${itemTotal.toFixed(2)} ${i.currency} → ${converted.toFixed(6)} ${selectedCurToken}`);
        }
      });
      const totalEl = back.querySelector('#cartTotalValue');
      const infoEl = back.querySelector('#cartConversionInfo');
      if (totalEl) totalEl.textContent = totalInSelected.toFixed(6) + ' ' + selectedCurToken;
      if (infoEl) {
        infoEl.textContent = conversions.length > 0
          ? 'Real-time conversion via CoinGecko. ' + conversions.slice(0, 2).join(', ') + (conversions.length > 2 ? '...' : '')
          : 'All items already in ' + selectedCurToken;
      }
    }
    updateCartTotal();

    // Currency selector buttons
    back.querySelectorAll('.cart-currency-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedCurKey = btn.dataset.curkey;
        selectedCurToken = btn.dataset.curtoken;
        back.querySelectorAll('.cart-currency-btn').forEach(b => b.classList.toggle('active', b === btn));
        updateCartTotal();
      });
    });

    back.querySelectorAll('[data-ci-minus]').forEach(b => b.onclick = () => {
      const pid = b.dataset.ciMinus;
      const it = MM.cartLoad().find(i => i.productId === pid);
      if (it && it.quantity > 1) {
        MM.cartSetQty(pid, it.quantity - 1);
        MM.closeModal(); openCartModal();
      } else if (it && it.quantity === 1) {
        MM.cartRemove(pid);
        MM.closeModal(); openCartModal();
      }
    });
    back.querySelectorAll('[data-ci-plus]').forEach(b => b.onclick = () => {
      const pid = b.dataset.ciPlus;
      const it = MM.cartLoad().find(i => i.productId === pid);
      if (it && it.quantity < (it.maxStock || 999)) {
        MM.cartSetQty(pid, it.quantity + 1);
        MM.closeModal(); openCartModal();
      }
    });
    back.querySelectorAll('[data-ci-remove]').forEach(b => b.onclick = () => {
      MM.cartRemove(b.dataset.ciRemove);
      MM.closeModal(); openCartModal();
    });
    back.querySelector('#clearCartBtn').onclick = () => {
      if (!confirm('Clear all items from cart?')) return;
      MM.cartClear();
      MM.closeModal(); openCartModal();
    };

    // v2.1: Checkout ALL items at once with the selected currency
    back.querySelector('#checkoutCartBtn').onclick = async () => {
      if (settings.paymentsEnabled === false) {
        MM.toast('Payments are temporarily disabled', 'error');
        return;
      }
      const cartItems = MM.cartLoad();
      if (cartItems.length === 0) return;

      // Build the items array with converted paymentAmount per item
      const checkoutItems = cartItems.map(i => {
        const itemTotal = i.price * i.quantity;
        const converted = convertCurrency(itemTotal, i.currency, selectedCurToken);
        return {
          productId: i.productId,
          quantity: i.quantity,
          paymentAmount: converted
        };
      });

      // Compute the grand total in the selected currency
      const grandTotal = checkoutItems.reduce((s, ci) => s + ci.paymentAmount, 0);

      // Resolve the payment address for the selected currency
      let payAddress, payNetwork, payToken;
      if (selectedCurKey === 'LTC') {
        payAddress = settings.merchantLtcAddress;
        payNetwork = settings.merchantLtcNetwork;
        payToken = settings.merchantLtcToken;
      } else if (selectedCurKey === 'USDT-BEP20') {
        payAddress = settings.merchantUsdtBep20Address;
        payNetwork = settings.merchantUsdtBep20Network;
        payToken = settings.merchantUsdtBep20Token;
      } else {
        payAddress = settings.merchantUsdcAddress;
        payNetwork = settings.merchantUsdcNetwork;
        payToken = settings.merchantUsdcToken;
      }

      MM.closeModal();
      // Open the cart checkout modal with combined payment info
      openCartCheckoutModal({
        items: checkoutItems,
        cartItems: cartItems,
        paymentMethod: selectedCurKey,
        paymentToken: payToken,
        paymentAddress: payAddress,
        paymentNetwork: payNetwork,
        grandTotal: grandTotal
      });
    };
  }

  // v2.1: Combined cart checkout modal - shows total, payment address, QR, contact fields, submits all orders at once
  function openCartCheckoutModal(opts) {
    const { items, cartItems, paymentMethod, paymentToken, paymentAddress, paymentNetwork, grandTotal } = opts;
    const qrData = (paymentMethod === 'LTC' ? 'litecoin' : paymentMethod === 'USDT-BEP20' ? 'bep20' : 'polygon') + ':' + paymentAddress + '?amount=' + grandTotal.toFixed(6) + '&currency=' + encodeURIComponent(paymentToken);
    const qrUrl = MM.withPort('/api/qr?data=' + encodeURIComponent(qrData) + '&size=180');

    const html = `
      <div class="modal-header">
        <h3 class="modal-title">🛒 Checkout &middot; ${cartItems.length} item${cartItems.length === 1 ? '' : 's'}</h3>
        <button class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <div class="card mb-2" style="background:var(--bg-muted);">
          <div class="flex justify-between items-center">
            <div>
              <div class="text-xs text-muted">Total due (all items)</div>
              <div class="font-bold" style="font-size:1.5rem; color:var(--primary-strong);">${grandTotal.toFixed(6)} ${paymentToken}</div>
              <div class="text-xs text-faint mt-1">${cartItems.length} item${cartItems.length === 1 ? '' : 's'} · converted at real-time rate</div>
            </div>
            <div class="text-right">
              <div class="badge sky">${MM.escapeHtml(paymentNetwork)}</div>
              <div class="text-xs text-muted mt-1">${MM.escapeHtml(paymentToken)}</div>
            </div>
          </div>
        </div>

        <div class="cart-list" style="max-height:200px; margin-bottom:0.8rem;">
          ${cartItems.map(i => {
            const converted = convertCurrency(i.price * i.quantity, i.currency, paymentToken);
            return `
              <div class="cart-list-item">
                <img src="${MM.escapeHtml(i.image)}" alt="" style="width:40px;height:30px;" onerror="this.src='assets/product-placeholder.svg'" />
                <div class="ci-name">${MM.escapeHtml(i.name)}<div class="text-xs text-faint">${i.quantity} × ${Number(i.price).toFixed(2)} ${i.currency}</div></div>
                <div class="ci-price">${converted.toFixed(6)} ${paymentToken}</div>
              </div>
            `;
          }).join('')}
        </div>

        <label class="label">Send exactly ${grandTotal.toFixed(6)} ${paymentToken} to:</label>
        <div class="payment-info" id="payAddr">${MM.escapeHtml(paymentAddress)}
          <button class="copy-btn" id="copyAddr">Copy</button>
        </div>
        <div class="qr-wrap">
          <img src="${qrUrl}" alt="Payment QR" width="180" height="180" onerror="this.style.display='none'" />
        </div>
        <p class="text-xs text-faint text-center mb-2">Scan with any ${MM.escapeHtml(paymentNetwork)} compatible wallet. After sending, paste the tx hash below.</p>

        <div class="field">
          <label class="label" for="txHash">Transaction hash (recommended)</label>
          <input id="txHash" class="input" type="text" placeholder="paste your tx hash" autocomplete="off" />
        </div>

        <hr class="divider" />
        <label class="label">How should we reach you to deliver? <span class="text-faint">(at least 1)</span></label>
        <div class="contact-grid">
          <div>
            <label class="label" for="ctTel">Telegram</label>
            <input id="ctTel" class="input" type="text" placeholder="@username" autocomplete="off" />
          </div>
          <div>
            <label class="label" for="ctWa">WhatsApp</label>
            <input id="ctWa" class="input" type="tel" placeholder="+234..." autocomplete="off" />
          </div>
          <div>
            <label class="label" for="ctEm">Email</label>
            <input id="ctEm" class="input" type="email" placeholder="you@mail.com" autocomplete="off" />
          </div>
        </div>
        <div class="field">
          <label class="label" for="ordNote">Note (optional)</label>
          <textarea id="ordNote" class="textarea" placeholder="Any specific delivery instructions..."></textarea>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-outline" data-close>Cancel</button>
        <button class="btn btn-gold" id="placeCartOrder">I've paid - Submit orders</button>
      </div>`;

    const back = MM.openModal(html);
    back.querySelector('.modal-close').onclick = MM.closeModal;
    back.querySelector('[data-close]').onclick = MM.closeModal;

    back.querySelector('#copyAddr').onclick = () => {
      navigator.clipboard.writeText(paymentAddress).then(() => MM.toast('Address copied', 'success'));
    };

    back.querySelector('#placeCartOrder').onclick = async (e) => {
      const btn = e.currentTarget;
      const telegram = back.querySelector('#ctTel').value.trim();
      const whatsapp = back.querySelector('#ctWa').value.trim();
      const email = back.querySelector('#ctEm').value.trim();
      const txHash = back.querySelector('#txHash').value.trim();
      const note = back.querySelector('#ordNote').value.trim();

      if (!telegram && !whatsapp && !email) {
        MM.toast('At least one contact is required', 'error');
        return;
      }
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Submitting...';
      try {
        const res = await MM.apiPost('/api/cart/checkout', {
          items: items,
          paymentMethod: paymentMethod,
          telegram, whatsapp, email, txHash, note
        });
        if (res && res.ok) {
          MM.closeModal();
          MM.toast(res.count + ' order(s) submitted! We will deliver once payment confirms.', 'success');
          MM.cartClear();
          MM.forceSyncNow();
        } else {
          MM.toast((res && res.error) || 'Failed to submit', 'error');
          btn.disabled = false;
          btn.textContent = "I've paid - Submit orders";
        }
      } catch (err) {
        MM.toast('Network error - please retry', 'error');
        btn.disabled = false;
        btn.textContent = "I've paid - Submit orders";
      }
    };
  }

  // ---------- v1.2: admin contact modal ----------
  function openAdminContactModal() {
    const tg = settings.adminTelegram || '';
    const wa = settings.adminWhatsapp || '';
    const em = settings.adminEmail || '';
    if (!tg && !wa && !em) {
      MM.toast('Admin contact has not been configured yet.', 'warn');
      return;
    }
    // Normalize telegram to @username and a t.me URL
    let tgUser = tg.replace(/^@/, '');
    let tgUrl = tgUser ? 'https://t.me/' + encodeURIComponent(tgUser) : '';
    let tgQrUrl = tgUrl ? MM.withPort('/api/qr?data=' + encodeURIComponent(tgUrl) + '&size=200') : '';

    const waUrl = wa ? `https://wa.me/${wa.replace(/[^0-9]/g, '')}` : '';
    const waQrUrl = waUrl ? MM.withPort('/api/qr?data=' + encodeURIComponent(waUrl) + '&size=200') : '';

    const html = `
      <div class="modal-header">
        <h3 class="modal-title">💬 Contact admin</h3>
        <button class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        ${tg ? `
          <div class="contact-modal-method">
            <div class="method-icon">✈️</div>
            <div class="method-meta">
              <div class="method-label">Telegram</div>
              <a class="method-value" href="${tgUrl}" target="_blank" rel="noopener">@${MM.escapeHtml(tgUser)}</a>
            </div>
            <button class="copy-link" data-copy="${MM.escapeHtml('@' + tgUser)}">Copy</button>
          </div>
          <div class="qr-wrap"><img src="${tgQrUrl}" alt="Telegram QR" width="180" height="180" onerror="this.style.display='none'" /></div>
          <p class="text-xs text-faint text-center mb-2">Scan to open Telegram chat with admin</p>
        ` : ''}
        ${wa ? `
          <div class="contact-modal-method">
            <div class="method-icon">🟢</div>
            <div class="method-meta">
              <div class="method-label">WhatsApp</div>
              <a class="method-value" href="${waUrl}" target="_blank" rel="noopener">${MM.escapeHtml(wa)}</a>
            </div>
            <button class="copy-link" data-copy="${MM.escapeHtml(wa)}">Copy</button>
          </div>
        ` : ''}
        ${em ? `
          <div class="contact-modal-method">
            <div class="method-icon">✉️</div>
            <div class="method-meta">
              <div class="method-label">Email</div>
              <a class="method-value" href="mailto:${MM.escapeHtml(em)}">${MM.escapeHtml(em)}</a>
            </div>
            <button class="copy-link" data-copy="${MM.escapeHtml(em)}">Copy</button>
          </div>
        ` : ''}
        <hr class="divider" />
        <p class="text-xs text-faint text-center">Or submit a support ticket:</p>
        <button class="btn btn-outline btn-block" id="openTicketFromContact">🎫 Open a ticket</button>
      </div>
      <div class="modal-footer">
        <button class="btn btn-outline" data-close>Close</button>
      </div>`;

    const back = MM.openModal(html);
    back.querySelector('.modal-close').onclick = MM.closeModal;
    back.querySelector('[data-close]').onclick = MM.closeModal;
    back.querySelectorAll('[data-copy]').forEach(b => {
      b.onclick = () => {
        navigator.clipboard.writeText(b.dataset.copy).then(() => MM.toast('Copied: ' + b.dataset.copy, 'success'));
      };
    });
    const ticketBtn = back.querySelector('#openTicketFromContact');
    if (ticketBtn) ticketBtn.onclick = () => { MM.closeModal(); openTicketModal(null); };
  }

  // ---------- v1.2: ticket modal (shopper can ask about a product or general) ----------
  function openTicketModal(product) {
    const html = `
      <div class="modal-header">
        <h3 class="modal-title">${product ? '💬 Ask about this product' : '🎫 Open a support ticket'}</h3>
        <button class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        ${product ? `
          <div class="card mb-2" style="background:var(--bg-muted); padding:0.6rem 0.8rem;">
            <div class="text-xs text-muted">About:</div>
            <div class="font-bold">${MM.escapeHtml(product.name)}</div>
            <div class="text-xs text-faint">ID: ${MM.escapeHtml(product.id.slice(0, 16))}</div>
          </div>
        ` : ''}
        <div class="field">
          <label class="label">Subject</label>
          <input id="tkSubject" class="input" type="text" placeholder="${product ? 'Question about ' + product.name.slice(0, 30) : 'Brief summary'}" autocomplete="off" />
        </div>
        <div class="field">
          <label class="label">Message</label>
          <textarea id="tkMessage" class="textarea" rows="4" placeholder="Ask your question or describe your issue..."></textarea>
        </div>
        <hr class="divider" />
        <label class="label">How can we reply? <span class="text-faint">(at least 1)</span></label>
        <div class="contact-grid">
          <div>
            <label class="label" for="tkTel">Telegram</label>
            <input id="tkTel" class="input" type="text" placeholder="@username" autocomplete="off" />
          </div>
          <div>
            <label class="label" for="tkWa">WhatsApp</label>
            <input id="tkWa" class="input" type="tel" placeholder="+234..." autocomplete="off" />
          </div>
          <div>
            <label class="label" for="tkEm">Email</label>
            <input id="tkEm" class="input" type="email" placeholder="you@mail.com" autocomplete="off" />
          </div>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-outline" data-close>Cancel</button>
        <button class="btn btn-gold" id="submitTicket">Submit ticket</button>
      </div>`;

    const back = MM.openModal(html);
    back.querySelector('.modal-close').onclick = MM.closeModal;
    back.querySelector('[data-close]').onclick = MM.closeModal;

    back.querySelector('#submitTicket').onclick = async (e) => {
      const subject = back.querySelector('#tkSubject').value.trim();
      const message = back.querySelector('#tkMessage').value.trim();
      const telegram = back.querySelector('#tkTel').value.trim();
      const whatsapp = back.querySelector('#tkWa').value.trim();
      const email = back.querySelector('#tkEm').value.trim();
      if (!subject || !message) { MM.toast('Subject and message are required', 'error'); return; }
      if (!telegram && !whatsapp && !email) { MM.toast('At least one contact is required', 'error'); return; }
      const btn = e.currentTarget;
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Submitting...';
      const r = await MM.apiPost('/api/tickets', {
        subject, message,
        orderId: product ? product.id : '',
        telegram, whatsapp, email
      });
      if (r && r.ok) {
        MM.closeModal();
        MM.toast('Ticket submitted! We will reply via your contact.', 'success');
      } else {
        MM.toast((r && r.error) || 'Failed to submit', 'error');
        btn.disabled = false; btn.textContent = 'Submit ticket';
      }
    };
  }

  // ---------- product detail modal ----------
  function openProductModal(id) {
    const p = allProducts.find(x => x.id === id);
    if (!p) return;
    const html = `
      <div class="modal-header">
        <h3 class="modal-title">${MM.escapeHtml(p.name)}</h3>
        <button class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <div style="aspect-ratio:4/3; background:var(--bg-muted); border-radius:10px; overflow:hidden; margin-bottom:0.8rem;">
          <img src="${MM.escapeHtml(p.image || 'assets/product-placeholder.svg')}" alt="${MM.escapeHtml(p.name)}" style="width:100%; height:100%; object-fit:cover;" onerror="this.src='assets/product-placeholder.svg'" />
        </div>
        <div class="flex items-center justify-between mb-1">
          <span class="badge sky">${MM.escapeHtml(p.category || 'General')}</span>
          <span class="font-bold" style="font-size:1.3rem; color:var(--primary-strong);">${MM.fmtPrice(p.price, p.currency)}</span>
        </div>
        ${p.stock <= 0 ? '<div class="badge danger">Out of stock</div>' :
          p.stock <= 5 ? `<div class="badge gold">Only ${p.stock} left</div>` : ''}
        <p style="margin-top:0.8rem;">${MM.escapeHtml(p.description || 'No description available.')}</p>
        <div class="text-xs text-faint mt-1">Added ${MM.timeAgo(p.createdAt)}</div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-outline" data-close>Close</button>
        <button class="btn btn-gold" data-checkout ${p.stock <= 0 ? 'disabled' : ''}>
          ${p.stock <= 0 ? 'Out of stock' : '🛒 Update cart'}
        </button>
      </div>`;
    const back = MM.openModal(html);
    back.querySelector('.modal-close').onclick = MM.closeModal;
    back.querySelector('[data-close]').onclick = MM.closeModal;
    // v2.2.1: "Update cart" button adds the product to cart (like quick view) then opens cart
    back.querySelector('[data-checkout]').onclick = () => {
      if (p.stock <= 0) return;
      MM.cartAdd(p, 1);
      MM.toast(p.name + ' added to cart', 'success');
      MM.closeModal();
      // Open the cart modal so the user can adjust qty + checkout all
      setTimeout(openCartModal, 300);
    };
  }

  // ---------- checkout modal (v1.1: multi-crypto - USDC Polygon / LTC / USDT BEP20) ----------
  function openCheckoutModal(product, qty) {
    qty = Math.max(1, Number(qty) || 1);
    const totalDue = (Number(product.price) * qty).toFixed(2);
    // v2.2.1: Build the list of available payment methods
    // Only show methods that have BOTH a wallet address AND are enabled (per-payment toggle)
    const methods = [];
    if (settings.merchantUsdcAddress && settings.usdcEnabled !== false) {
      methods.push({
        key: 'USDC-Polygon',
        token: settings.merchantUsdcToken || 'USDC',
        network: settings.merchantUsdcNetwork || 'Polygon',
        address: settings.merchantUsdcAddress,
        qrProtocol: 'polygon',
        walletHint: 'MetaMask, Trust, Coinbase Wallet, Phantom'
      });
    }
    if (settings.merchantLtcAddress && settings.ltcEnabled !== false) {
      methods.push({
        key: 'LTC',
        token: settings.merchantLtcToken || 'LTC',
        network: settings.merchantLtcNetwork || 'Litecoin',
        address: settings.merchantLtcAddress,
        qrProtocol: 'litecoin',
        walletHint: 'Electrum-LTC, Exodus, Trust Wallet, Ledger'
      });
    }
    if (settings.merchantUsdtBep20Address && settings.usdtEnabled !== false) {
      methods.push({
        key: 'USDT-BEP20',
        token: settings.merchantUsdtBep20Token || 'USDT',
        network: settings.merchantUsdtBep20Network || 'BEP20 (BSC)',
        address: settings.merchantUsdtBep20Address,
        qrProtocol: 'bep20',
        walletHint: 'MetaMask (BSC), Trust Wallet, Binance Wallet'
      });
    }
    // Fallback: if nothing is configured, still show USDC Polygon placeholder
    if (methods.length === 0) {
      methods.push({
        key: 'USDC-Polygon',
        token: 'USDC',
        network: 'Polygon',
        address: '0xMIDAS_MERCHANT_WALLET_REPLACE_ME',
        qrProtocol: 'polygon',
        walletHint: 'MetaMask, Trust, Coinbase Wallet'
      });
    }
    const defaultMethod = methods[0];

    const html = `
      <div class="modal-header">
        <h3 class="modal-title">Checkout &middot; ${MM.escapeHtml(product.name)}</h3>
        <button class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <div class="card mb-2" style="background:var(--bg-muted);">
          <div class="flex justify-between items-center">
            <div>
              <div class="text-xs text-muted">${qty > 1 ? qty + ' x ' + Number(product.price).toFixed(2) + ' = ' : 'Total due'}</div>
              <div class="font-bold" style="font-size:1.5rem; color:var(--primary-strong);">${totalDue} ${product.currency || 'USDC'}</div>
              ${qty > 1 ? '<div class="text-xs text-faint mt-1">Quantity: ' + qty + '</div>' : ''}
            </div>
            <div class="text-right" id="payHeaderRight">
              <div class="badge sky">${MM.escapeHtml(defaultMethod.network)}</div>
              <div class="text-xs text-muted mt-1">${MM.escapeHtml(defaultMethod.token)}</div>
            </div>
          </div>
        </div>

        ${methods.length > 1 ? `
          <label class="label">Choose payment method</label>
          <div class="pay-methods" id="payMethods">
            ${methods.map((m, i) => `
              <button type="button" class="pay-method ${i === 0 ? 'selected' : ''}" data-method="${m.key}">
                <span class="pm-token">${MM.escapeHtml(m.token)}</span>
                <span class="pm-net">${MM.escapeHtml(m.network)}</span>
              </button>
            `).join('')}
          </div>
        ` : ''}

        <label class="label" id="payAddrLabel">Send exactly this amount to:</label>
        <div class="payment-info" id="payAddr">${MM.escapeHtml(defaultMethod.address)}
          <button class="copy-btn" id="copyAddr">Copy</button>
        </div>
        <div class="qr-wrap">
          <img id="payQr" src="" alt="Payment QR" width="180" height="180" onerror="this.style.display='none'" />
        </div>
        <p class="text-xs text-faint text-center mb-2" id="payWalletHint">
          Scan with any ${MM.escapeHtml(defaultMethod.walletHint)} compatible wallet.
          After sending, paste the transaction hash below and submit.
        </p>

        <div class="field">
          <label class="label" for="txHash">Transaction hash (optional but recommended)</label>
          <input id="txHash" class="input" type="text" placeholder="paste your tx hash" autocomplete="off" />
        </div>

        <hr class="divider" />
        <label class="label">How should we reach you to deliver? <span class="text-faint">(at least 1 required)</span></label>
        <div class="contact-grid">
          <div>
            <label class="label" for="ctTel">Telegram</label>
            <input id="ctTel" class="input" type="text" placeholder="@username" autocomplete="off" />
          </div>
          <div>
            <label class="label" for="ctWa">WhatsApp</label>
            <input id="ctWa" class="input" type="tel" placeholder="+234..." autocomplete="off" />
          </div>
          <div>
            <label class="label" for="ctEm">Email</label>
            <input id="ctEm" class="input" type="email" placeholder="you@mail.com" autocomplete="off" />
          </div>
        </div>
        <div class="field">
          <label class="label" for="ordNote">Note (optional)</label>
          <textarea id="ordNote" class="textarea" placeholder="Any specific delivery instructions..."></textarea>
        </div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-outline" data-close>Cancel</button>
        <button class="btn btn-gold" id="placeOrder">I've paid - Submit order</button>
      </div>`;

    const back = MM.openModal(html);
    back.querySelector('.modal-close').onclick = MM.closeModal;
    back.querySelector('[data-close]').onclick = MM.closeModal;

    // State of currently selected method
    let selected = defaultMethod;

    function renderMethod(m) {
      selected = m;
      // Update header right side
      back.querySelector('#payHeaderRight').innerHTML = `
        <div class="badge sky">${MM.escapeHtml(m.network)}</div>
        <div class="text-xs text-muted mt-1">${MM.escapeHtml(m.token)}</div>
      `;
      // Update address box
      back.querySelector('#payAddr').innerHTML = `${MM.escapeHtml(m.address)}<button class="copy-btn" id="copyAddr">Copy</button>`;
      // Update QR - use total due (price * qty)
      const amount = Number(totalDue).toFixed(m.token === 'LTC' ? 8 : 6);
      const qrData = m.qrProtocol + ':' + m.address + '?amount=' + amount + '&currency=' + encodeURIComponent(m.token);
      const qrUrl = MM.withPort('/api/qr?data=' + encodeURIComponent(qrData) + '&size=180');
      const qrImg = back.querySelector('#payQr');
      qrImg.src = qrUrl;
      qrImg.style.display = '';
      // Update wallet hint
      back.querySelector('#payWalletHint').textContent =
        `Scan with any ${m.walletHint} compatible wallet. After sending, paste the transaction hash below and submit.`;
      // Re-bind copy button (innerHTML replaced it)
      back.querySelector('#copyAddr').onclick = () => {
        navigator.clipboard.writeText(m.address).then(() => MM.toast('Address copied', 'success'));
      };
      // Update selected state on buttons
      back.querySelectorAll('.pay-method').forEach(btn => {
        btn.classList.toggle('selected', btn.dataset.method === m.key);
      });
    }

    // Initial render
    renderMethod(defaultMethod);

    // Method selector click handlers
    back.querySelectorAll('.pay-method').forEach(btn => {
      btn.addEventListener('click', () => {
        const m = methods.find(x => x.key === btn.dataset.method);
        if (m) renderMethod(m);
      });
    });

    back.querySelector('#placeOrder').onclick = async (e) => {
      const btn = e.currentTarget;
      const telegram = back.querySelector('#ctTel').value.trim();
      const whatsapp = back.querySelector('#ctWa').value.trim();
      const email = back.querySelector('#ctEm').value.trim();
      const txHash = back.querySelector('#txHash').value.trim();
      const note = back.querySelector('#ordNote').value.trim();

      if (!telegram && !whatsapp && !email) {
        MM.toast('At least one contact is required', 'error');
        return;
      }
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner"></span> Submitting...';
      try {
        const res = await MM.apiPost('/api/orders', {
          productId: product.id,
          quantity: qty,
          telegram, whatsapp, email, txHash, note,
          paymentMethod: selected.key
        });
        if (res && res.ok) {
          MM.closeModal();
          MM.toast('Order submitted! We will deliver once payment confirms.', 'success');
          // If this was a cart checkout, remove the item from the cart
          if (product._qty) MM.cartRemove(product.id);
          MM.forceSyncNow();
        } else {
          MM.toast((res && res.error) || 'Failed to submit order', 'error');
          btn.disabled = false;
          btn.textContent = "I've paid - Submit order";
        }
      } catch (err) {
        MM.toast('Network error - please retry', 'error');
        btn.disabled = false;
        btn.textContent = "I've paid - Submit order";
      }
    };
  }

  // ---------- input handlers (attached ONCE, never re-attached) ----------
  function bindInputs() {
    $('searchInput').addEventListener('input', render);
    $('categoryFilter').addEventListener('change', render);
    $('sortSelect').addEventListener('change', render);
    if ($('stockFilter')) $('stockFilter').addEventListener('change', render);
    $('clearBtn').addEventListener('click', () => {
      $('searchInput').value = '';
      $('categoryFilter').value = '';
      if ($('stockFilter')) $('stockFilter').value = '';
      $('sortSelect').value = 'new';
      render();
    });

    // v2.1: list/grid view toggle (mobile only)
    const viewGridBtn = $('viewGridBtn');
    const viewListBtn = $('viewListBtn');
    if (viewGridBtn) viewGridBtn.addEventListener('click', () => setViewMode('grid'));
    if (viewListBtn) viewListBtn.addEventListener('click', () => setViewMode('list'));

    // v1.2: cart button + admin contact buttons
    const cartBtn = $('cartBtn');
    if (cartBtn) cartBtn.addEventListener('click', openCartModal);
    const cab1 = $('contactAdminBtn');
    if (cab1) cab1.addEventListener('click', openAdminContactModal);
    const cab2 = $('contactAdminBtn2');
    if (cab2) cab2.addEventListener('click', openAdminContactModal);

    // v2.1: track ticket button
    const ttBtn = $('trackTicketBtn');
    if (ttBtn) ttBtn.addEventListener('click', openTrackTicketModal);
  }

  // v2.1: switch between grid and list view
  function setViewMode(mode) {
    currentViewMode = mode;
    const grid = $('productGrid');
    if (!grid) return;
    grid.classList.toggle('list-view', mode === 'list');
    // update button active states
    document.querySelectorAll('.view-toggle-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.view === mode);
    });
    // persist in localStorage
    try { localStorage.setItem('mm-view-mode', mode); } catch (e) {}
  }

  // v2.1: track ticket modal - buyer enters contact info to find their tickets
  function openTrackTicketModal() {
    const html = `
      <div class="modal-header">
        <h3 class="modal-title">🎫 Track your ticket</h3>
        <button class="modal-close" aria-label="Close">&times;</button>
      </div>
      <div class="modal-body">
        <p class="text-sm text-muted mb-2">Enter any contact info you submitted with your ticket (Telegram username, WhatsApp number, or email). We'll find all tickets linked to that contact.</p>
        <div class="field">
          <label class="label">Your contact info</label>
          <input id="ttContact" class="input" type="text" placeholder="@username, +234..., or email" autocomplete="off" />
        </div>
        <button class="btn btn-gold btn-block" id="ttSearchBtn">🔍 Search tickets</button>
        <div class="ticket-track-result" id="ttResult"></div>
      </div>
      <div class="modal-footer">
        <button class="btn btn-outline" data-close>Close</button>
      </div>`;
    const back = MM.openModal(html);
    back.querySelector('.modal-close').onclick = MM.closeModal;
    back.querySelector('[data-close]').onclick = MM.closeModal;

    back.querySelector('#ttSearchBtn').onclick = async () => {
      const contact = back.querySelector('#ttContact').value.trim();
      if (!contact || contact.length < 2) {
        MM.toast('Enter at least 2 characters', 'error');
        return;
      }
      const btn = back.querySelector('#ttSearchBtn');
      btn.disabled = true; btn.innerHTML = '<span class="spinner"></span> Searching...';
      try {
        const res = await MM.apiGet('/api/ticket-tracking?contact=' + encodeURIComponent(contact));
        const resultDiv = back.querySelector('#ttResult');
        if (res && res.ok) {
          const tickets = res.tickets || [];
          if (tickets.length === 0) {
            resultDiv.innerHTML = '<div class="empty-state" style="padding:1.5rem;"><div class="icon">🔍</div><div>No tickets found for that contact.</div></div>';
          } else {
            resultDiv.innerHTML = tickets.map(t => {
              const statusClass = t.status || 'open';
              return `
                <div class="ticket-track-result-item">
                  <div class="ttr-subject">${MM.escapeHtml(t.subject)} <span class="ttr-status status ${statusClass}">${MM.escapeHtml(t.status)}</span></div>
                  <div class="ttr-message">${MM.escapeHtml(t.message)}</div>
                  ${t.reply ? `<div class="ttr-reply"><strong>Admin reply:</strong> ${MM.escapeHtml(t.reply)}</div>` : ''}
                  <div class="text-xs text-faint mt-1">Submitted ${MM.timeAgo(t.createdAt)} · Ticket ID: ${MM.escapeHtml(t.id.slice(0, 16))}</div>
                </div>`;
            }).join('');
          }
        } else {
          MM.toast((res && res.error) || 'Search failed', 'error');
        }
      } catch (e) {
        MM.toast('Network error', 'error');
      }
      btn.disabled = false; btn.textContent = '🔍 Search tickets';
    };

    // Enter key triggers search
    back.querySelector('#ttContact').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') back.querySelector('#ttSearchBtn').click();
    });
  }

  // ---------- boot ----------
  document.addEventListener('DOMContentLoaded', () => {
    bindInputs();
    boot();
  });
})();
