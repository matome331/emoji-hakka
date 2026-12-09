// 絵文字で発動（わんコメテンプレート）— 表示ページ（index.html、OBSのブラウザソース 1920×1080）
// お題ごとに、指定の絵文字をコメントした人1人につき1回だけ演出を再生する。
// コメントを受け取って判定するのは、このページだけ（操作ページでも受け取ると二重に発動するため）。
//
// 判定の流れ（ingest）:
//   1. 受付中か（受付開始・次のお題へ を押した時刻より後のコメントか）
//   2. コメントに指定の絵文字が入っているか（配信者本人のコメントも対象。試しやすいように）
//   3. その人（サービス＋ユーザーID）が、このお題でまだ発動していないか
// 「その配信の初コメか」は見ない。先にあいさつした人も、絵文字を打てば発動する。
(() => {
  'use strict';
  const H = HAKKA, params = H.params;

  let settings = H.loadSettings();
  let live = H.loadLive();
  const seen = new Set(); // 処理済みのコメント（再接続で同じコメントが届いても二重に数えない）
  let fired = new Set(H.firedOf(live, settings));
  function saveLive() {
    live.startedAt = settings.startedAt; live.fired = [...fired];
    H.saveLive(live);
  }

  // 操作ページで設定が変わったら読み直す。お題が変わっていれば発動済みの人を空に
  function reloadSettings() {
    const before = settings;
    settings = H.loadSettings();
    if (settings.startedAt !== before.startedAt) { fired = new Set(); saveLive(); H.log('display', settings.startedAt ? 'お題開始' : '受付終了', settings.startedAt ? '第' + settings.round + '問' : ''); }
    settings.spots.forEach((spot, i) => { if (spot.file !== (before.spots[i] || {}).file) H.loadVideo(i, spot.file); });
  }
  addEventListener('storage', (e) => { if (e.key === H.SETTINGS_KEY) reloadSettings(); });
  H.channel.onmessage = (e) => {
    const m = e.data || {};
    if (m.type === 'test') queueEffect();
    if (m.type === 'video') H.loadVideo(m.i, H.loadSettings().spots[m.i].file);
  };
  settings.spots.forEach((spot, i) => H.loadVideo(i, spot.file));

  // ---------- 絵文字の判定 ----------
  // 全角半角・大文字小文字・カタカナひらがなの違いは同じとみなす
  const fold = (s) => String(s || '').normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0x60));
  const triggerWords = () => settings.words.map(fold).filter(Boolean);
  // コメントはHTMLで届く。メンバー絵文字などの画像は代わりの文字（alt。:_名前: など）として読む
  function plainText(html) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    doc.querySelectorAll('img[alt]').forEach((img) => img.replaceWith(img.alt));
    return doc.body.textContent || '';
  }
  const toTime = (ts) => { const n = Number(ts); return Number.isFinite(n) ? n : Date.parse(ts); };

  function ingest(comments) {
    const words = triggerWords();
    let hit = false, fresh = 0, hits = 0;
    for (const c of comments || []) {
      const d = c && c.data;
      if (!d || !d.id) continue;
      const key = (c.service || '') + ':' + d.id;
      if (seen.has(key)) continue;
      seen.add(key);
      fresh++;

      if (!settings.startedAt || !(toTime(d.timestamp) >= settings.startedAt)) continue; // 1. 受付中か
      if (!(d.userId || d.name)) continue;
      const text = fold(plainText(d.comment));
      console.log('[絵文字で発動] コメント:', text, '／ 発動する絵文字:', words); // ブラウザで開いたとき F12 で判定の材料を確かめる
      if (!words.some((w) => text.includes(w))) continue;                                 // 2. 絵文字が入っているか
      const user = (c.service || '') + ':' + (d.userId || d.name);
      if (fired.has(user)) continue;                                                      // 3. このお題でまだか
      fired.add(user);
      hit = true; hits++;
      queueEffect();
    }
    if (fresh) H.log('display', 'コメント', '新着' + fresh + '件' + (settings.startedAt ? '' : '（受付前）') + (hits ? '・発動' + hits + '人' : ''));
    if (hit) saveLive();
  }

  // ---------- 演出: 1→2→3→4→1… の場所で1つずつ再生（使わない場所は飛ばす）（一斉に発動したら順番待ち、待ちは30件まで） ----------
  let waiting = 0, playing = false;
  function queueEffect() {
    waiting = Math.min(waiting + 1, 30);
    if (!playing) playNext();
  }
  function playNext() {
    if (!waiting) { playing = false; return; }
    waiting--; playing = true;
    playEffect(playNext);
  }
  function playEffect(done) {
    const i = H.nextOn(settings.spots, live.next % 4); // 使わない場所は飛ばす
    if (i < 0) { done(); return; }                     // 4か所とも使わないときは流さない
    live.next = (i + 1) % 4; live.playing = i; saveLive(); // playing: いま流している場所（操作ページで印を出す）
    const spot = settings.spots[i];
    const v = document.createElement('video');
    v.className = 'fx' + (spot.mirror ? ' mirror' : '');
    v.style.left = spot.x * 100 + '%'; v.style.top = spot.y * 100 + '%';
    if (spot.w) v.style.width = spot.w + 'px'; // 場所ごとの大きさ（なければ --fx-width）
    v.src = H.srcOf(i); v.playsInline = true;
    if ((params.has('demo') && !params.has('sound')) || params.has('mute')) v.muted = true; // デモと ?mute=1 は音なし（?demo=1&sound=1 で音あり）
    document.getElementById('stage').append(v);
    let finished = false;
    const end = () => { if (finished) return; finished = true; v.remove(); live.playing = null; saveLive(); done(); };
    v.addEventListener('ended', end);
    v.addEventListener('error', () => { H.log('display', '演出エラー', (i + 1) + 'の動画を再生できない'); end(); });
    setTimeout(end, 15000); // 終わりの合図が来なくても15秒で片付ける
    // OBSでは音つきで自動再生できる。ふつうのブラウザで止められたら音なしで再生する
    v.play().catch(() => { v.muted = true; v.play().catch(end); });
    (window.__played = window.__played || []).push(i + 1);
  }

  // 操作ページに「表示ページが動いている」ことと、わんコメとのつながりを知らせる
  function beat(conn) { if (conn) live.conn = conn; live.alive = Date.now(); saveLive(); }
  setInterval(beat, 2000);

  // ---------- わんコメ接続（OneSDK） ----------
  async function connect() {
    const sdk = window.OneSDK;
    if (!sdk) { beat('ng'); H.log('display', 'わんコメの部品（OneSDK）を読み込めない'); return; }
    // 権限は usePermission で渡す（配列のままだとコメントが届かない）
    sdk.setup({ permissions: sdk.usePermission([sdk.PERM.COMMENT]) });
    await sdk.ready();
    sdk.subscribe({ action: 'comments', callback: ingest });
    await sdk.connect();
    beat('ok'); H.log('display', 'わんコメにつながった');
    setInterval(() => {
      const now = sdk.connected === false ? 'ng' : 'ok';
      if (now !== live.conn) H.log('display', now === 'ok' ? 'わんコメにつながり直した' : 'わんコメから切れた');
      live.conn = now;
    }, 3000);
  }

  // ---------- デモ（?demo=1）: わんコメなしで疑似コメントを流す ----------
  // 期待: ねこまる・たぬき・もちこ・さくら・ゆう が1回ずつ発動（たぬき・もちこ・ゆう は先にあいさつ済み）
  function startDemo() {
    beat('demo');
    if (!settings.startedAt) { // 受付前なら、デモのときだけ表示ページから受付を始める
      settings = { ...settings, startedAt: Date.now(), round: 1 };
      H.saveSettings(settings); fired = new Set(); saveLive();
    }
    const script = [
      ['ねこまる', '✋'], ['たぬき', 'こんばんは'], ['もちこ', 'こんろね〜'], ['たぬき', '✋✋'],
      ['ねこまる', '✋'], ['もちこ', 'いくよ✋'], ['さくら', '<img alt="✋" src="x.png">'], ['たぬき', '✋'],
      ['ゆう', 'こんろね'], ['ゆう', 'わこつ'], ['ゆう', '✋！'],
    ];
    window.__demoFired = [];
    script.forEach(([name, comment], i) => setTimeout(() => {
      const before = fired.size;
      ingest([{ service: 'demo', data: { id: 'demo-' + i, userId: 'u-' + name, name, comment, timestamp: Date.now() } }]);
      if (fired.size > before) window.__demoFired.push(name);
    }, 600 * i));
  }

  window.__ingest = ingest;
  H.watch('display');
  beat('wait');
  if (params.has('demo')) startDemo();
  else connect().catch((e) => { beat('ng'); H.log('display', 'わんコメにつながらない', String(e && e.message || e)); });
})();
