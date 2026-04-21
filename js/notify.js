// ============================================================
// 通知の許可を取得する
// ============================================================

/** アプリ起動時に通知許可をリクエスト */
async function requestNotificationPermission() {
  if (!('Notification' in window)) {
    console.warn('このブラウザは通知に対応していません');
    return false;
  }
  if (Notification.permission === 'granted') return true;
  if (Notification.permission === 'denied') return false;

  const result = await Notification.requestPermission();
  return result === 'granted';
}

// ============================================================
// 期限チェックと通知スケジュール
// ============================================================

/**
 * 消費期限リストをチェックして通知をスケジュールする
 * @param {Array} expiryList - fetchExpiry() の戻り値
 */
async function scheduleExpiryNotifications(expiryList) {
  if (!('serviceWorker' in navigator)) return;

  const reg = await navigator.serviceWorker.ready;
  const permitted = await requestNotificationPermission();
  if (!permitted) return;

  // 既存のスケジュール済み通知をローカルストレージから読む
  const scheduled = loadScheduled();

  for (const item of expiryList) {
    if (!item.expiryDate) continue;

    const expiryMs = parseDate(item.expiryDate);
    if (isNaN(expiryMs)) continue;

    // 期限の alertDays 日前の朝9時に通知
    const alertDays = item.alertDays || 7;
    const notifyMs  = expiryMs - alertDays * 24 * 60 * 60 * 1000;
    const notifyAt  = setHour(notifyMs, 9);

    // 過去 or 既にスケジュール済みならスキップ
    const key = `${item.id}_${item.expiryDate}`;
    if (notifyAt <= Date.now()) continue;
    if (scheduled[key] === notifyAt) continue;

    // Service Worker にメッセージを送ってタイマー登録
    reg.active?.postMessage({
      type: 'SCHEDULE_NOTIFICATION',
      payload: {
        key,
        notifyAt,
        title: '消費期限アラート',
        body:  `「${item.name}」の期限まであと${item.daysLeft}日です`,
        tag:   key,
      },
    });

    scheduled[key] = notifyAt;
  }

  saveScheduled(scheduled);
}

/**
 * 今日・明日期限切れになるものを即時通知する（アプリ起動時チェック）
 * @param {Array} expiryList
 */
async function notifyUrgentItems(expiryList) {
  const permitted = await requestNotificationPermission();
  if (!permitted) return;

  const urgent = expiryList.filter(item => {
    const d = item.daysLeft;
    return typeof d === 'number' && d >= 0 && d <= 3;
  });

  if (urgent.length === 0) return;

  const names = urgent.map(i => `・${i.name}（あと${i.daysLeft}日）`).join('\n');
  new Notification('期限が近い備品があります', {
    body: names,
    icon: '../icons/icon-192.png',
    tag:  'urgent-check',
  });
}

// ============================================================
// 在庫不足チェック
// ============================================================

/**
 * 在庫が最小数を下回っているものを通知する
 * @param {Array} stockList - fetchStock() の戻り値
 */
async function notifyLowStock(stockList) {
  const permitted = await requestNotificationPermission();
  if (!permitted) return;

  const low = stockList.filter(s => s.qty > 0 && s.qty <= s.minStock);
  const zero = stockList.filter(s => s.qty === 0);

  if (low.length === 0 && zero.length === 0) return;

  let body = '';
  if (zero.length > 0) body += '在庫なし: ' + zero.map(s => s.name).join('、') + '\n';
  if (low.length > 0)  body += '残りわずか: ' + low.map(s => `${s.name}(${s.qty}${s.unit})`).join('、');

  new Notification('在庫が不足しています', {
    body: body.trim(),
    icon: '../icons/icon-192.png',
    tag:  'low-stock',
  });
}

// ============================================================
// ローカルストレージ（スケジュール管理）
// ============================================================

const STORAGE_KEY = 'hi_scheduled_notifications';

function loadScheduled() {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveScheduled(obj) {
  // 古いエントリ（過去のもの）を掃除してから保存
  const now = Date.now();
  const cleaned = Object.fromEntries(
    Object.entries(obj).filter(([, ms]) => ms > now)
  );
  localStorage.setItem(STORAGE_KEY, JSON.stringify(cleaned));
}

// ============================================================
// ユーティリティ
// ============================================================

/** "YYYY/MM/DD" → タイムスタンプ(ms) */
function parseDate(str) {
  if (!str) return NaN;
  const parts = str.split(/[-\/]/);
  if (parts.length < 3) return NaN;
  return new Date(
    Number(parts[0]),
    Number(parts[1]) - 1,
    Number(parts[2])
  ).getTime();
}

/** タイムスタンプの時刻をhour時0分0秒に設定 */
function setHour(ms, hour) {
  const d = new Date(ms);
  d.setHours(hour, 0, 0, 0);
  return d.getTime();
}