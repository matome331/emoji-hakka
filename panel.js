// 絵文字で発動 — 操作ページ（panel.html、OBSの「カスタムブラウザドック」に入れる）
// 設定を保存すると、表示ページ（index.html、ブラウザソース）がそれを読んで動く。
// 発動した人数・次に使う場所・わんコメとのつながりは、表示ページが保存した状況を読んで出す。
(() => {
  'use strict';
  const H = HAKKA;
  const $ = (id) => document.getElementById(id);
  let settings = H.loadSettings();
  let live = H.loadLive();
  const save = () => H.saveSettings(settings);

  // ---------- 上の帯: 灰色＝受付前、ピンク＝受付中（第○問と、そのお題で発動した人数） ----------
  let shownCount = 0;
  function render() {
    const open = !!settings.startedAt;
    const count = H.firedOf(live, settings).length;
    $('lamp').dataset.open = String(open);
    $('phase').textContent = open ? '第' + settings.round + '問' : '受付前';
    $('count').textContent = count;
    if (count > shownCount) replay($('count'), 'bump');
    shownCount = count;
    $('btnStart').hidden = open;
    $('roundRow').hidden = !open;
    // 表示ページから4秒以上合図がなければ「配信画面が見つからない」
    const conn = Date.now() - live.alive < 4500 ? live.conn : 'none';
    if (conn !== $('conn').dataset.state) H.log('panel', 'つながりの表示', conn); // ok / ng / none（配信画面が見つからない）など
    $('conn').dataset.state = conn;
    markUpcoming();
  }
  const replay = (node, cls) => { node.classList.remove(cls); void node.offsetWidth; node.classList.add(cls); };
  function startRound(round) {
    settings.startedAt = Date.now(); settings.round = round;
    save(); render(); replay($('lamp'), 'flash');
  }
  $('btnStart').addEventListener('click', () => { startRound(1); H.log('panel', '受付開始'); });
  $('btnNext').addEventListener('click', () => { startRound(settings.round + 1); H.log('panel', '次のお題へ', '第' + settings.round + '問'); });
  $('btnStop').addEventListener('click', () => { settings.startedAt = 0; save(); render(); H.log('panel', '終了'); });

  // ---------- 発動する絵文字・言葉: 打って Enter で札にする。札の × で外す ----------
  const input = $('words');
  function drawTags() {
    $('tags').replaceChildren(...settings.words.map((w, k) => {
      const tag = document.createElement('button');
      tag.type = 'button'; tag.className = 'tag';
      tag.setAttribute('aria-label', w + ' を外す');
      tag.append(w, Object.assign(document.createElement('span'), { className: 'x', textContent: '×' }));
      tag.addEventListener('click', () => { settings.words.splice(k, 1); save(); drawTags(); input.focus(); });
      return tag;
    }));
    $('wordsField').classList.toggle('empty', !settings.words.length); // 1つもないときは欄を点線で目立たせる
  }
  function commit() {
    const w = input.value.trim();
    input.value = '';
    if (!w || settings.words.includes(w)) return;
    settings.words.push(w); save(); drawTags();
  }
  input.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return; // 日本語の変換を確定する Enter は札にしない
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    if (e.key === 'Backspace' && !input.value && settings.words.length) { settings.words.pop(); save(); drawTags(); }
  });
  input.addEventListener('blur', commit); // 打ちかけのまま離れても札にする
  $('btnTest').addEventListener('click', () => { H.channel.postMessage({ type: 'test' }); H.log('panel', '試しに再生'); });

  // 表示ページの状況が変わったら出し直す（ほかの操作ページで設定が変わったときも）
  addEventListener('storage', (e) => {
    if (e.key === H.LIVE_KEY) { live = H.loadLive(); render(); }
    if (e.key === H.SETTINGS_KEY) { settings = H.loadSettings(); drawTags(); render(); drawAll(); }
  });
  setInterval(() => { live = H.loadLive(); render(); }, 1500);

  // ---------- 演出の場所: 縮小画面の枠をドラッグで位置、右下の角をドラッグで大きさ、下の行で場所ごとに動画と左右反転 ----------
  const COLORS = ['#e0708f', '#5f8fd6', '#d9a23a', '#4fa77a'];
  const W = 1920;
  const aspect = [1, 1, 1, 1]; // 場所ごとの動画の 高さ÷幅（縮小画面の枠の形に使う）
  const baseWidth = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--fx-width')) || 360;
  const widthOf = (spot) => spot.w || baseWidth(); // 配信画面での幅（px）
  async function measure(i) {
    await H.loadVideo(i, settings.spots[i].file);
    const v = document.createElement('video');
    v.preload = 'metadata';
    v.addEventListener('loadedmetadata', () => { if (v.videoWidth) aspect[i] = v.videoHeight / v.videoWidth; drawBox(i); });
    v.src = H.srcOf(i);
  }

  const picker = document.createElement('input');
  picker.type = 'file'; picker.accept = 'video/webm,video/*'; picker.hidden = true;
  document.body.append(picker);
  let pickingFor = -1;
  picker.addEventListener('change', async () => {
    const file = picker.files && picker.files[0], i = pickingFor;
    picker.value = '';
    if (!file || i < 0) return;
    try { await H.idb('readwrite', (st) => st.put(file, i)); } catch (e) { return; }
    settings.spots[i].file = file.name; save();
    H.channel.postMessage({ type: 'video', i });
    drawRow(i); measure(i);
  });

  const rows = [];
  const boxes = settings.spots.map((_, i) => {
    const box = document.createElement('div');
    box.className = 'box';
    const label = Object.assign(document.createElement('span'), { className: 'label', textContent: i + 1 });
    // 右下の角: ドラッグで大きさ（中心はそのまま）。ダブルクリックで元の大きさ
    const grip = Object.assign(document.createElement('span'), { className: 'grip' });
    grip.setAttribute('aria-label', (i + 1) + 'の大きさ');
    box.append(label, grip);
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.stopPropagation();
      const spot = settings.spots[i];
      grip.setPointerCapture(e.pointerId); box.classList.add('sizing');
      const move = (ev) => {
        const r = $('mini').getBoundingClientRect(), sx = r.width / W;
        const cx = r.left + spot.x * r.width, cy = r.top + spot.y * r.height;
        const half = Math.max(Math.abs(ev.clientX - cx), Math.abs(ev.clientY - cy) / aspect[i]);
        spot.w = Math.round(Math.min(W, Math.max(60, (2 * half) / sx)));
        label.textContent = spot.w; // 大きさを変えている間は幅（px）を出す
        drawBox(i);
      };
      const up = () => { box.classList.remove('sizing'); label.textContent = i + 1; grip.removeEventListener('pointermove', move); save(); };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('pointerup', up, { once: true });
      grip.addEventListener('pointercancel', up, { once: true });
    });
    grip.addEventListener('dblclick', (e) => { e.stopPropagation(); delete settings.spots[i].w; save(); drawBox(i); });
    box.style.setProperty('--c', COLORS[i]);
    box.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const r = $('mini').getBoundingClientRect(), spot = settings.spots[i];
      box.setPointerCapture(e.pointerId); box.classList.add('dragging');
      const move = (ev) => {
        spot.x = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
        spot.y = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height));
        drawBox(i);
      };
      const up = () => { box.classList.remove('dragging'); box.removeEventListener('pointermove', move); save(); };
      box.addEventListener('pointermove', move);
      box.addEventListener('pointerup', up, { once: true });
      box.addEventListener('pointercancel', up, { once: true });
    });
    $('mini').append(box);

    // 1行: 番号 / 動画（押すとファイルを選ぶ。選んだものは × で標準に戻す） / 反転
    const row = document.createElement('div');
    row.className = 'spot';
    row.style.setProperty('--c', COLORS[i]);
    const no = document.createElement('button');
    no.type = 'button'; no.className = 'no'; no.textContent = i + 1;
    no.setAttribute('aria-label', (i + 1) + 'の場所を使う');
    no.addEventListener('click', () => { settings.spots[i].off = !settings.spots[i].off; save(); drawBox(i); drawRow(i); markUpcoming(); });
    const pick = document.createElement('button');
    pick.type = 'button'; pick.className = 'pick'; pick.title = (i + 1) + 'の動画を選ぶ';
    pick.addEventListener('click', () => { pickingFor = i; picker.click(); });
    const clear = document.createElement('button');
    clear.type = 'button'; clear.className = 'clear'; clear.textContent = '×';
    clear.setAttribute('aria-label', (i + 1) + 'の動画を標準に戻す');
    clear.addEventListener('click', async () => {
      try { await H.idb('readwrite', (st) => st.delete(i)); } catch (e) { }
      settings.spots[i].file = null; save();
      H.channel.postMessage({ type: 'video', i });
      drawRow(i); measure(i);
    });
    const mirror = document.createElement('label');
    mirror.className = 'check';
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.addEventListener('change', () => { settings.spots[i].mirror = check.checked; save(); drawBox(i); });
    mirror.append(check, '反転');
    row.append(no, pick, clear, mirror);
    $('spots').append(row);
    rows.push({ row, no, pick, clear, check });
    return box;
  });
  function drawRow(i) {
    const { row, no, pick, clear, check } = rows[i], spot = settings.spots[i];
    row.classList.toggle('off', !!spot.off);
    no.setAttribute('aria-pressed', String(!spot.off));
    pick.textContent = spot.file || H.FX_SRC.split('/').pop();
    pick.classList.toggle('custom', !!spot.file);
    clear.style.visibility = spot.file ? '' : 'hidden'; // 消しても行の幅はそろえたまま
    check.checked = spot.mirror;
  }
  function drawBox(i) {
    const spot = settings.spots[i], box = boxes[i];
    const sx = $('mini').clientWidth / W;
    const w = widthOf(spot) * sx;
    Object.assign(box.style, { left: spot.x * 100 + '%', top: spot.y * 100 + '%', width: w + 'px', height: w * aspect[i] + 'px' });
    box.classList.toggle('mirror', spot.mirror);
    box.hidden = !!spot.off;
  }
  // 「次」の印＝この次に流れる場所（使わない場所は飛ばす）。流れている最中の場所は塗りつぶして ▶ の印（表示ページが知らせる）
  function markUpcoming() {
    const alive = Date.now() - live.alive < 4500;
    boxes.forEach((b, i) => {
      const on = alive && live.playing === i;
      b.classList.toggle('playing', on);
      b.classList.toggle('upcoming', i === H.nextOn(settings.spots, live.next % 4));
    });
  }
  function drawAll() { boxes.forEach((_, i) => { drawBox(i); drawRow(i); }); markUpcoming(); }
  new ResizeObserver(drawAll).observe($('mini')); // ドックの幅を変えたら縮小画面の枠も合わせる

  H.watch('panel');
  drawTags();
  render();
  drawAll();
  settings.spots.forEach((_, i) => measure(i));
})();
