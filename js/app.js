// ============================================================
// アプリの状態
// ============================================================
const state = {
  items:   [],   // 品目マスタ
  stock:   [],   // 在庫一覧
  expiry:  [],   // 消費期限
  currentTab: 'home',
  loading: false,
};

// ============================================================
// 初期化
// ============================================================
document.addEventListener('DOMContentLoaded', () => {
  initGoogleAuth(onSignedIn);
  registerServiceWorker();
  renderTab('home');
  setupTabBar();
  setupFab();
});

async function onSignedIn() {
  showLoading(true);
  try {
    await refreshAllData();
    renderCurrentTab();
    await notifyUrgentItems(state.expiry);
    await notifyLowStock(state.stock);
    await scheduleExpiryNotifications(state.expiry);
  } catch (e) {
    showToast('データ取得に失敗しました: ' + e.message, 'error');
  } finally {
    showLoading(false);
  }
}

async function refreshAllData() {
  const [items, stock, expiry] = await Promise.all([
    fetchItems(),
    fetchStock(),
    fetchExpiry(),
  ]);
  state.items  = items;
  state.stock  = stock;
  state.expiry = expiry;
}

// ============================================================
// Service Worker 登録
// ============================================================
async function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  try {
    await navigator.serviceWorker.register('./sw.js');
  } catch (e) {
    console.warn('SW登録失敗:', e);
  }
}

// ============================================================
// タブ制御
// ============================================================
function setupTabBar() {
  document.querySelectorAll('.tab-item').forEach(el => {
    el.addEventListener('click', () => {
      const tab = el.dataset.tab;
      switchTab(tab);
    });
  });
}

function switchTab(tab) {
  state.currentTab = tab;
  document.querySelectorAll('.tab-item').forEach(el => {
    el.classList.toggle('active', el.dataset.tab === tab);
  });
  renderTab(tab);
}

function renderCurrentTab() {
  renderTab(state.currentTab);
}

function renderTab(tab) {
  const main = document.getElementById('main-content');
  switch (tab) {
    case 'home':     main.innerHTML = renderHome();     setupHomeEvents();     break;
    case 'items':    main.innerHTML = renderItemList(); setupItemListEvents(); break;
    case 'analysis': main.innerHTML = renderAnalysis(); break;
    case 'settings': main.innerHTML = renderSettings(); setupSettingsEvents(); break;
  }
}

// ============================================================
// ホーム画面
// ============================================================
function renderHome() {
  const alerts = state.expiry.filter(e => e.status === '要注意' || e.status === '期限切れ');
  const lowStock = state.stock.filter(s => s.qty <= s.minStock);

  const alertHtml = alerts.length > 0
    ? alerts.map(e => `
        <div class="alert-card ${e.status === '期限切れ' ? 'alert-danger' : 'alert-warn'}">
          <span class="alert-icon">${e.status === '期限切れ' ? '✕' : '!'}</span>
          <div class="alert-body">
            <div class="alert-name">${e.name}</div>
            <div class="alert-sub">${e.status === '期限切れ' ? '期限切れ' : `あと${e.daysLeft}日`}</div>
          </div>
        </div>`).join('')
    : '<p class="empty-msg">期限アラートはありません</p>';

  const stockHtml = state.stock.slice(0, 8).map(s => `
    <div class="stock-row">
      <div class="stock-name">${s.name}
        ${s.qty === 0 ? '<span class="badge badge-danger">在庫なし</span>'
          : s.qty <= s.minStock ? '<span class="badge badge-warn">残りわずか</span>'
          : '<span class="badge badge-ok">在庫あり</span>'}
      </div>
      <div class="stock-qty">${s.qty}<span class="stock-unit">${s.unit}</span></div>
    </div>`).join('');

  return `
    <div class="section-title">クイック入力</div>
    <div class="quick-grid">
      <button class="quick-btn" id="btn-purchase">
        <div class="quick-icon icon-box"></div>
        <div class="quick-label">購入した</div>
      </button>
      <button class="quick-btn" id="btn-use">
        <div class="quick-icon icon-use"></div>
        <div class="quick-label">使用した</div>
      </button>
      <button class="quick-btn" id="btn-expiry">
        <div class="quick-icon icon-expiry"></div>
        <div class="quick-label">期限登録</div>
      </button>
      <button class="quick-btn" id="btn-analysis" onclick="switchTab('analysis')">
        <div class="quick-icon icon-chart"></div>
        <div class="quick-label">消費ペース</div>
      </button>
    </div>

    <div class="section-title">期限アラート</div>
    <div class="alert-list">${alertHtml}</div>

    <div class="section-title">在庫一覧</div>
    <div class="stock-list">${stockHtml}</div>
    ${state.stock.length > 8 ? `<button class="more-btn" onclick="switchTab('items')">すべて見る</button>` : ''}
  `;
}

function setupHomeEvents() {
  document.getElementById('btn-purchase')?.addEventListener('click', () => openModal('purchase'));
  document.getElementById('btn-use')?.addEventListener('click', () => openModal('use'));
  document.getElementById('btn-expiry')?.addEventListener('click', () => openModal('expiry'));
}

// ============================================================
// 品目一覧画面
// ============================================================
function renderItemList() {
  if (!isSignedIn()) return renderLoginPrompt();

  const rows = state.stock.map(s => `
    <div class="item-row" data-id="${s.id}">
      <div class="item-info">
        <div class="item-name">${s.name}</div>
        <div class="item-meta">${getCategoryByItemId(s.id)}</div>
      </div>
      <div class="item-right">
        <div class="item-qty">${s.qty}<span class="item-unit">${s.unit}</span></div>
        <div class="item-status ${getStatusClass(s)}">${getStatusLabel(s)}</div>
      </div>
    </div>`).join('');

  return `
    <div class="list-header">
      <div class="section-title" style="margin:0">品目一覧</div>
    </div>
    <div class="item-list">${rows || '<p class="empty-msg">品目がありません</p>'}</div>
  `;
}

function setupItemListEvents() {
  document.querySelectorAll('.item-row').forEach(el => {
    el.addEventListener('click', () => openItemDetail(el.dataset.id));
  });
}

function openItemDetail(itemId) {
  const s = state.stock.find(s => s.id === itemId);
  const m = state.items.find(i => i.id === itemId);
  if (!s) return;

  const expiryItems = state.expiry.filter(e => e.itemId === itemId);
  const expiryHtml = expiryItems.length > 0
    ? expiryItems.map(e => `<div class="detail-row"><span>${e.expiryDate}</span><span>${e.daysLeft}日</span></div>`).join('')
    : '<div class="empty-msg">登録なし</div>';

  showModal(`
    <div class="modal-title">${s.name}</div>
    <div class="detail-grid">
      <div class="detail-item"><div class="detail-label">現在在庫</div><div class="detail-val">${s.qty} ${s.unit}</div></div>
      <div class="detail-item"><div class="detail-label">最小在庫数</div><div class="detail-val">${s.minStock} ${s.unit}</div></div>
      <div class="detail-item"><div class="detail-label">カテゴリ</div><div class="detail-val">${m?.category || '-'}</div></div>
      <div class="detail-item"><div class="detail-label">保管場所</div><div class="detail-val">${m?.location || '-'}</div></div>
    </div>
    <div class="detail-section-title">消費期限</div>
    ${expiryHtml}
    <div class="modal-actions">
      <button class="btn-primary" onclick="closeModal();openModal('purchase','${itemId}')">購入した</button>
      <button class="btn-secondary" onclick="closeModal();openModal('use','${itemId}')">使用した</button>
    </div>
  `);
}

// ============================================================
// 分析画面
// ============================================================
function renderAnalysis() {
  if (!isSignedIn()) return renderLoginPrompt();

  const rows = state.items.map(item => {
    const usages = state.stock.find(s => s.id === item.id);
    return `
      <div class="analysis-row">
        <div class="analysis-name">${item.name}</div>
        <div class="analysis-meta">${item.category} · ${item.location || '-'}</div>
      </div>`;
  }).join('');

  return `
    <div class="section-title">消費ペース・分析</div>
    <p class="analysis-note">usage_rate シートの「平均使用間隔」「次回購入推奨日」をご確認ください</p>
    <a class="sheets-link" href="https://docs.google.com/spreadsheets/d/${CONFIG.SPREADSHEET_ID}/edit#gid=0" target="_blank">
      スプレッドシートを開く
    </a>
    <div class="section-title" style="margin-top:1.5rem">登録品目一覧</div>
    <div class="item-list">${rows}</div>
  `;
}

// ============================================================
// 設定画面
// ============================================================
function renderSettings() {
  const signed = isSignedIn();
  return `
    <div class="section-title">アカウント</div>
    <div class="settings-card">
      ${signed
        ? `<p class="settings-status ok">Googleアカウントに接続中</p>
           <button class="btn-secondary" id="btn-signout">ログアウト</button>`
        : `<p class="settings-status">未ログイン</p>
           <button class="btn-primary" id="btn-signin">Googleでログイン</button>`
      }
    </div>
    <div class="section-title">スプレッドシート</div>
    <div class="settings-card">
      <a class="sheets-link" href="https://docs.google.com/spreadsheets/d/${CONFIG.SPREADSHEET_ID}/edit" target="_blank">
        スプレッドシートを開く
      </a>
    </div>
    <div class="section-title">データ更新</div>
    <div class="settings-card">
      <button class="btn-secondary" id="btn-refresh">最新データを取得</button>
    </div>
  `;
}

function setupSettingsEvents() {
  document.getElementById('btn-signin')?.addEventListener('click', signIn);
  document.getElementById('btn-signout')?.addEventListener('click', () => {
    signOut();
    renderCurrentTab();
  });
  document.getElementById('btn-refresh')?.addEventListener('click', async () => {
    showLoading(true);
    try {
      await refreshAllData();
      showToast('データを更新しました');
      renderCurrentTab();
    } catch (e) {
      showToast('更新失敗: ' + e.message, 'error');
    } finally {
      showLoading(false);
    }
  });
}

// ============================================================
// 入力モーダル
// ============================================================
function openModal(type, preselectedId = '') {
  const itemOptions = state.items
    .map(i => `<option value="${i.id}" ${i.id === preselectedId ? 'selected' : ''}>${i.name}</option>`)
    .join('');

  let content = '';

  if (type === 'purchase') {
    content = `
      <div class="modal-title">購入を記録</div>
      <label class="form-label">品目</label>
      <select class="form-select" id="f-item">${itemOptions}</select>
      <label class="form-label">個数</label>
      <input class="form-input" type="number" id="f-qty" min="1" value="1">
      <label class="form-label">単価（円）</label>
      <input class="form-input" type="number" id="f-price" min="0" value="0">
      <label class="form-label">購入店舗</label>
      <input class="form-input" type="text" id="f-shop" placeholder="例：スーパー">
      <label class="form-label">メモ</label>
      <input class="form-input" type="text" id="f-note" placeholder="任意">
      <div class="modal-actions">
        <button class="btn-primary" id="modal-submit">記録する</button>
        <button class="btn-ghost" onclick="closeModal()">キャンセル</button>
      </div>`;
    showModal(content);
    document.getElementById('modal-submit').addEventListener('click', async () => {
      const itemId = document.getElementById('f-item').value;
      const qty    = Number(document.getElementById('f-qty').value);
      const price  = Number(document.getElementById('f-price').value);
      const shop   = document.getElementById('f-shop').value;
      const note   = document.getElementById('f-note').value;
      if (!itemId || qty < 1) { showToast('品目と個数を入力してください', 'error'); return; }
      showLoading(true);
      try {
        await recordPurchase({ itemId, qty, price, shop, note });
        await refreshAllData();
        closeModal();
        renderCurrentTab();
        showToast('購入を記録しました');
      } catch (e) {
        showToast('記録失敗: ' + e.message, 'error');
      } finally {
        showLoading(false);
      }
    });

  } else if (type === 'use') {
    content = `
      <div class="modal-title">使用を記録</div>
      <label class="form-label">品目</label>
      <select class="form-select" id="f-item">${itemOptions}</select>
      <label class="form-label">個数</label>
      <input class="form-input" type="number" id="f-qty" min="1" value="1">
      <label class="form-label">メモ</label>
      <input class="form-input" type="text" id="f-note" placeholder="任意">
      <div class="modal-actions">
        <button class="btn-primary" id="modal-submit">記録する</button>
        <button class="btn-ghost" onclick="closeModal()">キャンセル</button>
      </div>`;
    showModal(content);
    document.getElementById('modal-submit').addEventListener('click', async () => {
      const itemId = document.getElementById('f-item').value;
      const qty    = Number(document.getElementById('f-qty').value);
      const note   = document.getElementById('f-note').value;
      if (!itemId || qty < 1) { showToast('品目と個数を入力してください', 'error'); return; }
      showLoading(true);
      try {
        await recordUsage({ itemId, qty, note });
        await refreshAllData();
        closeModal();
        renderCurrentTab();
        showToast('使用を記録しました');
      } catch (e) {
        showToast('記録失敗: ' + e.message, 'error');
      } finally {
        showLoading(false);
      }
    });

  } else if (type === 'expiry') {
    content = `
      <div class="modal-title">消費期限を登録</div>
      <label class="form-label">品目</label>
      <select class="form-select" id="f-item">${itemOptions}</select>
      <label class="form-label">数量</label>
      <input class="form-input" type="number" id="f-qty" min="1" value="1">
      <label class="form-label">消費期限日</label>
      <input class="form-input" type="date" id="f-date">
      <div class="modal-actions">
        <button class="btn-primary" id="modal-submit">登録する</button>
        <button class="btn-ghost" onclick="closeModal()">キャンセル</button>
      </div>`;
    showModal(content);
    document.getElementById('modal-submit').addEventListener('click', async () => {
      const itemId     = document.getElementById('f-item').value;
      const qty        = Number(document.getElementById('f-qty').value);
      const expiryDate = document.getElementById('f-date').value.replace(/-/g, '/');
      if (!itemId || !expiryDate) { showToast('品目と期限日を入力してください', 'error'); return; }
      showLoading(true);
      try {
        await recordExpiry({ itemId, qty, expiryDate });
        await refreshAllData();
        closeModal();
        showToast('期限を登録しました');
      } catch (e) {
        showToast('登録失敗: ' + e.message, 'error');
      } finally {
        showLoading(false);
      }
    });
  }
}

// ============================================================
// モーダル UI
// ============================================================
function showModal(html) {
  const overlay = document.getElementById('modal-overlay');
  document.getElementById('modal-body').innerHTML = html;
  overlay.classList.add('visible');
}

function closeModal() {
  document.getElementById('modal-overlay').classList.remove('visible');
}

// ============================================================
// FAB（ホーム画面の＋ボタン）
// ============================================================
function setupFab() {
  document.getElementById('fab')?.addEventListener('click', () => openModal('purchase'));
}

// ============================================================
// ローディング・トースト
// ============================================================
function showLoading(on) {
  state.loading = on;
  document.getElementById('loading').classList.toggle('visible', on);
}

function showToast(msg, type = 'success') {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast visible ' + type;
  setTimeout(() => el.classList.remove('visible'), 3000);
}

// ============================================================
// ログインプロンプト
// ============================================================
function renderLoginPrompt() {
  return `
    <div class="login-prompt">
      <div class="login-icon"></div>
      <p>Googleアカウントでログインして<br>スプレッドシートと連携してください</p>
      <button class="btn-primary" onclick="signIn()">Googleでログイン</button>
    </div>`;
}

// ============================================================
// ヘルパー
// ============================================================
function getCategoryByItemId(itemId) {
  return state.items.find(i => i.id === itemId)?.category || '';
}

function getStatusClass(s) {
  if (s.qty === 0) return 'status-danger';
  if (s.qty <= s.minStock) return 'status-warn';
  return 'status-ok';
}

function getStatusLabel(s) {
  if (s.qty === 0) return '在庫なし';
  if (s.qty <= s.minStock) return '残りわずか';
  return '在庫あり';
}