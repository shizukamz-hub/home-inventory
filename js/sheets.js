// ============================================================
// 設定：ここだけ自分の値に書き換えてください
// ============================================================
const CONFIG = {
  // Google Cloud で取得した OAuth クライアントID
  CLIENT_ID: '262679399299-ooegooshu2fcu3vojgm2pt2rdasjk3u9.apps.googleusercontent.com',

  // GoogleスプレッドシートのURL中のID
  // 例: https://docs.google.com/spreadsheets/d/【ここ】/edit
  SPREADSHEET_ID: '1G__8vESBtkFSB4-7lKTixqozAAm7ZBF3ohIaMrr5CaM',

  // 必要なアクセス権限
  SCOPES: 'https://www.googleapis.com/auth/spreadsheets',
};

// ============================================================
// 認証まわり
// ============================================================
let tokenClient = null;
let accessToken = null;

/** Google認証を初期化する（ページ読み込み時に1回呼ぶ） */
function initGoogleAuth(onReady) {
  // Google Identity Services の読み込みを待つ
  const wait = setInterval(() => {
    if (window.google?.accounts?.oauth2) {
      clearInterval(wait);
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CONFIG.CLIENT_ID,
        scope: CONFIG.SCOPES,
        callback: (resp) => {
          if (resp.error) {
            console.error('認証エラー:', resp.error);
            return;
          }
          accessToken = resp.access_token;
          onReady?.();
        },
      });
      console.log('Google認証の初期化完了');
    }
  }, 100);
}

/** ログインボタンを押したときに呼ぶ */
function signIn() {
  if (!tokenClient) {
    alert('Google認証の初期化がまだ完了していません。少し待ってから再試行してください。');
    return;
  }
  tokenClient.requestAccessToken({ prompt: 'consent' });
}

/** ログアウト */
function signOut() {
  if (accessToken) {
    google.accounts.oauth2.revoke(accessToken, () => {
      accessToken = null;
      console.log('ログアウト完了');
    });
  }
}

/** ログイン済みかどうか */
function isSignedIn() {
  return !!accessToken;
}

// ============================================================
// Sheets API 基本操作
// ============================================================

/**
 * シートからデータを取得する
 * @param {string} range - 例: 'items!A2:K1000'
 * @returns {Array[]} 2次元配列
 */
async function sheetsGet(range) {
  if (!accessToken) throw new Error('ログインが必要です');
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${CONFIG.SPREADSHEET_ID}/values/${encodeURIComponent(range)}`;
  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error?.message || 'データ取得に失敗しました');
  }
  const data = await res.json();
  return data.values || [];
}

/**
 * シートに1行追記する
 * @param {string} sheet - シート名 例: 'transactions'
 * @param {Array} row - 追記するデータの配列
 */
async function sheetsAppend(sheet, row) {
  if (!accessToken) throw new Error('ログインが必要です');
  const range = `${sheet}!A1`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${CONFIG.SPREADSHEET_ID}/values/${encodeURIComponent(range)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ values: [row] }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error?.message || '書き込みに失敗しました');
  }
  return await res.json();
}

/**
 * 特定セルを更新する
 * @param {string} range - 例: 'stock!C3'
 * @param {*} value - 更新する値
 */
async function sheetsUpdate(range, value) {
  if (!accessToken) throw new Error('ログインが必要です');
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${CONFIG.SPREADSHEET_ID}/values/${encodeURIComponent(range)}?valueInputOption=USER_ENTERED`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ values: [[value]] }),
  });
  if (!res.ok) {
    const err = await res.json();
    throw new Error(err.error?.message || '更新に失敗しました');
  }
  return await res.json();
}

// ============================================================
// アプリ用の高レベル操作
// ============================================================

/** 品目マスタを全件取得 */
async function fetchItems() {
  const rows = await sheetsGet('items!A3:K1000');
  return rows
    .filter(r => r[0])
    .map(r => ({
      id:          r[0] || '',
      name:        r[1] || '',
      category:    r[2] || '',
      unit:        r[3] || '',
      minStock:    Number(r[4]) || 0,
      alertDays:   Number(r[5]) || 7,
      location:    r[6] || '',
      note:        r[7] || '',
      active:      r[10] !== 'FALSE',
    }));
}

/** 在庫一覧を全件取得 */
async function fetchStock() {
  const rows = await sheetsGet('stock!A3:G1000');
  return rows
    .filter(r => r[0])
    .map((r, i) => ({
      rowIndex: i + 3,   // シート上の行番号（更新に使う）
      id:       r[0] || '',
      name:     r[1] || '',
      qty:      Number(r[2]) || 0,
      unit:     r[3] || '',
      minStock: Number(r[4]) || 0,
      status:   r[5] || '',
    }));
}

/** 消費期限リストを全件取得 */
async function fetchExpiry() {
  const rows = await sheetsGet('expiry!A3:H1000');
  return rows
    .filter(r => r[0])
    .map(r => ({
      id:         r[0] || '',
      itemId:     r[1] || '',
      name:       r[2] || '',
      qty:        Number(r[3]) || 0,
      expiryDate: r[4] || '',
      daysLeft:   Number(r[5]) || 0,
      status:     r[6] || '',
    }));
}

/**
 * 購入を記録する
 * transactions に追記 → stock の在庫数を加算
 */
async function recordPurchase({ itemId, qty, price, shop, note }) {
  const now = formatDateTime(new Date());
  const txId = 'TXN' + Date.now();

  // transactions に追記
  await sheetsAppend('transactions', [
    txId, now, itemId, '', '購入', qty, price, qty * price, shop || '', note || ''
  ]);

  // stock の在庫数を更新
  const stocks = await fetchStock();
  const target = stocks.find(s => s.id === itemId);
  if (target) {
    const newQty = target.qty + Number(qty);
    await sheetsUpdate(`stock!C${target.rowIndex}`, newQty);
  }
}

/**
 * 使用を記録する
 * transactions に追記 → stock の在庫数を減算
 */
async function recordUsage({ itemId, qty, note }) {
  const now = formatDateTime(new Date());
  const txId = 'TXN' + Date.now();

  await sheetsAppend('transactions', [
    txId, now, itemId, '', '使用', qty, 0, 0, '', note || ''
  ]);

  const stocks = await fetchStock();
  const target = stocks.find(s => s.id === itemId);
  if (target) {
    const newQty = Math.max(0, target.qty - Number(qty));
    await sheetsUpdate(`stock!C${target.rowIndex}`, newQty);
  }
}

/**
 * 消費期限を登録する
 */
async function recordExpiry({ itemId, qty, expiryDate }) {
  const expId = 'EXP' + Date.now();
  const today = formatDate(new Date());
  await sheetsAppend('expiry', [
    expId, itemId, '', qty, expiryDate, '', '', today
  ]);
}

// ============================================================
// ユーティリティ
// ============================================================

function formatDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}/${m}/${day}`;
}

function formatDateTime(d) {
  return formatDate(d) + ' ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}