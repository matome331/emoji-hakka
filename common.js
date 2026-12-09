// 絵文字で発動 — 操作ページ（panel.html、OBSのドック）と表示ページ（index.html、ブラウザソース）で共通の部分
//
// 2つのページは、同じ保存領域（localStorage・IndexedDB）を読み書きしてやり取りする。
//   設定 SETTINGS_KEY … 操作ページだけが書く: 絵文字・受付を始めた時刻・第○問・演出の4か所
//   状況 LIVE_KEY     … 表示ページだけが書く: 発動済みの人・次に使う場所・わんコメとのつながり
//   合図 BroadcastChannel … 操作ページ→表示ページ: 試しに再生、動画を選び直した
// 書く側を分けておくと、2つのページが同時に保存しても上書きし合わない。
window.HAKKA = (() => { // F12 の Console から HAKKA.readLog() で記録を見られるように window に置く
  'use strict';
  const SETTINGS_KEY = 'emoji-hakka:settings';
  const LIVE_KEY = 'emoji-hakka:live';
  const FX_SRC = 'effects/hakka.webm';

  // spots: 演出を出す4か所（x, y は配信画面の左上を 0、右下を 1 とした中心の位置）・左右反転・選んだ動画の名前・off（使わない）
  //        w（演出の幅 px。なければ style.css の --fx-width ＝ 初期 360。前の版の設定は w なしで読む）
  // 標準の演出（右を指す手）が画面の内側を向くように、右側の2か所（2・4）は左右反転しておく
  const defaultSpots = () => [[.2, .3], [.8, .3], [.2, .72], [.8, .72]].map(([x, y]) => ({ x, y, mirror: x > .5, file: null }));
  const read = (key, base) => {
    try { return { ...base, ...JSON.parse(localStorage.getItem(key) || '{}') }; } catch (e) { return { ...base }; }
  };
  const write = (key, value) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { } };

  function loadSettings() {
    const s = read(SETTINGS_KEY, { words: ['✋'], startedAt: 0, round: 1, spots: defaultSpots() });
    // words: 発動する絵文字・言葉の一覧（どれか1つが入っていれば発動）。前の版の空白区切りの文字も読める
    if (!Array.isArray(s.words)) s.words = String(s.words || '').split(/\s+/).filter(Boolean);
    if (!Array.isArray(s.spots) || s.spots.length !== 4) s.spots = defaultSpots();
    return s;
  }
  // 発動済みの人は「どのお題の分か」（startedAt）と組にして持つ。お題が変われば空とみなす
  const loadLive = () => read(LIVE_KEY, { startedAt: 0, fired: [], next: 0, playing: null, alive: 0, conn: 'wait' });
  // from から順に見て、使う場所（off でない場所）の番号。全部 off なら -1
  const nextOn = (spots, from) => { for (let k = 0; k < 4; k++) { const i = (from + k) % 4; if (!spots[i].off) return i; } return -1; };
  const firedOf = (live, settings) => (settings.startedAt && live.startedAt === settings.startedAt ? live.fired : []);

  // 選んだ動画は IndexedDB に保存する（キーは場所の番号 0〜3）。外へは送らない
  const dbOpen = new Promise((resolve, reject) => {
    const req = indexedDB.open('emoji-hakka', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('videos');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  async function idb(mode, fn) {
    const db = await dbOpen;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('videos', mode);
      const req = fn(tx.objectStore('videos'));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
    });
  }
  // 場所ごとの動画のURL（選んでいなければ標準の hakka.webm）
  const urls = [null, null, null, null];
  async function loadVideo(i, file) {
    if (urls[i]) { URL.revokeObjectURL(urls[i]); urls[i] = null; }
    if (!file) return;
    try { const blob = await idb('readonly', (st) => st.get(i)); if (blob) urls[i] = URL.createObjectURL(blob); } catch (e) { }
  }
  const srcOf = (i) => urls[i] || FX_SRC;

  // ---------- 記録（ログ）: 再現しにくい不具合の原因を、あとから確かめるため ----------
  // 「コメントが届かない」「ドックが固まる」などは、起きたときの様子が分からないと直せない。
  // つながった・切れた・コメントを何件受け取った・エラー などを、時刻つきで直近100件だけ残す。
  // コメント本文や名前は残さない。外へは送らない（OBSの保存領域に残るだけ）。
  // 見かた: ブラウザで開いて F12 → Console で HAKKA.readLog()
  function log(who, ev, detail) {
    const key = 'emoji-hakka:log-' + who;
    let a = [];
    try { a = JSON.parse(localStorage.getItem(key) || '[]'); } catch (e) { }
    a.push([new Date().toISOString(), ev, detail === undefined ? '' : detail]);
    if (a.length > 100) a.splice(0, a.length - 100);
    // 日本語は \uXXXX にして保存する（OBSの保存ファイルをそのまま読んでも分かるように）
    const text = JSON.stringify(a).replace(/[^\x00-\x7f]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
    try { localStorage.setItem(key, text); } catch (e) { }
  }
  const readLog = () => ['display', 'panel'].flatMap((who) => {
    try { return JSON.parse(localStorage.getItem('emoji-hakka:log-' + who) || '[]').map((r) => [r[0], who === 'display' ? '表示' : '操作', r[1], r[2]]); } catch (e) { return []; }
  }).sort((x, y) => (x[0] < y[0] ? -1 : 1));
  // エラーと、タイマーが長く止まっていたこと（ページが固まっていた）を自動で残す
  function watch(who) {
    log(who, '読み込み', location.href);
    addEventListener('error', (e) => log(who, 'エラー', String(e.message || e.type)));
    addEventListener('unhandledrejection', (e) => log(who, 'エラー', String((e.reason && e.reason.message) || e.reason)));
    let last = Date.now();
    setInterval(() => { const now = Date.now(); if (now - last > 5000) log(who, '止まっていた', Math.round((now - last) / 1000) + '秒'); last = now; }, 1000);
  }

  return {
    log, readLog, watch,
    SETTINGS_KEY, LIVE_KEY, FX_SRC, loadSettings, loadLive, firedOf, nextOn, idb, loadVideo, srcOf,
    saveSettings: (s) => write(SETTINGS_KEY, s),
    saveLive: (l) => write(LIVE_KEY, l),
    channel: new BroadcastChannel('emoji-hakka'),
    params: new URLSearchParams(location.search),
  };
})();
