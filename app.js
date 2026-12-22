// Tintory 本体：旧PHP版の各画面を1ページの中で切り替えて表示する
//   #/                 トレーニング一覧（index.php）
//   #/ex/<id>          種目の記録・グラフ・履歴（detail.php）
//   #/ex/<id>/preset   プリセット編集（preset_edit.php）
//   #/log/<id>/edit    記録編集（log_edit.php）
//   #/settings         設定（settings.php）
(function () {
  const S = window.Store;
  const D = window.Drive;
  const app = document.getElementById('app');
  let charts = [];
  let flash = null; // 画面切り替え後に出すメッセージ { msg } / { err }

  // ---------- 共通の小道具 ----------
  function h(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  function todayStr() {
    const d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function daysAgoValue(dateStr) {
    if (!dateStr) return null;
    const [y, m, d] = dateStr.split('-').map(Number);
    const t = new Date(); t.setHours(0, 0, 0, 0);
    return Math.abs(Math.round((t - new Date(y, m - 1, d)) / 86400000));
  }
  function daysAgoText(dateStr) {
    const n = daysAgoValue(dateStr);
    if (n === null) return '未記録';
    if (n === 0) return '今日';
    return n + '日前';
  }
  function freshnessClass(dateStr) {
    const n = daysAgoValue(dateStr);
    if (n === null) return 'freshness-none';
    if (n === 0) return 'freshness-today';
    if (n <= 2) return 'freshness-good';
    if (n === 3) return 'freshness-warn';
    return 'freshness-bad';
  }
  function formatWeight(v) {
    if (v === null || v === undefined || v === '') return '-';
    const n = Number(v);
    if (Number.isInteger(n)) return String(n);
    return String(Number(n.toFixed(2)));
  }
  function formatSecondsJp(total) {
    if (total === null || total === undefined || total === '') return '-';
    total = Number(total);
    return Math.floor(total / 60) + '分' + (total % 60) + '秒';
  }
  const isIntStr = (v) => /^-?\d+$/.test(String(v));
  const isNumeric = (v) => v !== '' && v !== null && !isNaN(Number(v));
  function recordTypeLabel(t) {
    return { strength: '筋トレ', bodyweight: '自重トレーニング', endurance: '持久種目', distance: '距離種目' }[t] || 'その他';
  }
  const RECORD_TYPES = ['strength', 'bodyweight', 'endurance', 'distance'];
  const DEFAULT_WEIGHTS = ['20', '30', '40', '50', '60', '70', '80', '90', '100'];
  const DEFAULT_REPS = ['1', '3', '5', '6', '8', '10', '12', '15'];

  function toast(text) {
    const el = document.getElementById('toast');
    el.textContent = text; el.hidden = false;
    clearTimeout(toast.t);
    toast.t = setTimeout(() => { el.hidden = true; }, 2200);
  }

  function go(hash, message) {
    if (message) flash = message;
    if (location.hash === hash) render(); else location.hash = hash;
  }

  function syncPill() {
    const i = D.info();
    return '<button type="button" class="sync-pill ' + i.kind + '" data-sync>' + h(i.text) + '</button>';
  }
  function bindSyncPill() {
    $$('[data-sync]').forEach((b) => b.addEventListener('click', () => D.tap()));
  }
  function refreshSyncPill() {
    const i = D.info();
    $$('[data-sync]').forEach((b) => { b.className = 'sync-pill ' + i.kind; b.textContent = i.text; });
    const st = $('#driveStatus');
    if (st) renderDriveStatus(st);
  }

  function flashHtml() {
    if (!flash) return '';
    const out = flash.err ? '<div class="err">' + h(flash.err) + '</div>' : '<div class="msg">' + h(flash.msg) + '</div>';
    flash = null;
    return out;
  }

  function chipsHtml(values, cls, dataKey, active, fmt) {
    fmt = fmt || ((x) => x);
    const row = (arr) => '<div class="chip-group">' + arr.map((v) => {
      const f = fmt(v);
      return '<button type="button" class="chip ' + cls + (active !== '' && String(f) === String(active) ? ' active' : '') +
        '" data-' + dataKey + '="' + h(f) + '">' + h(f) + '</button>';
    }).join('') + '</div>';
    const r1 = values.slice(0, 5), r2 = values.slice(5, 10);
    return row(r1) + (r2.length ? row(r2) : '');
  }

  // 「単一選択のチップ」を動かす。toggle=true なら同じものを押すと解除（RPE用）
  function bindChips(cls, dataKey, onPick, toggle) {
    $$('.' + cls).forEach((btn) => btn.addEventListener('click', () => {
      const val = btn.dataset[dataKey];
      if (toggle && btn.classList.contains('active')) {
        btn.classList.remove('active'); onPick(''); return;
      }
      $$('.' + cls).forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      onPick(val);
    }));
  }

  function presetsOf(ex) {
    const w = (ex.weightPresets || []).length ? ex.weightPresets.slice(0, 10) : DEFAULT_WEIGHTS;
    const r = (ex.repPresets || []).length ? ex.repPresets.slice(0, 10) : DEFAULT_REPS;
    return { weights: w, reps: r };
  }

  // ---------- 画面：トレーニング一覧 ----------
  function viewIndex() {
    document.title = 'トレーニング一覧';
    const cats = S.categories();
    const latestByCat = {};
    for (const c of cats) {
      for (const e of S.exercisesOf(c.id)) {
        const last = S.logsOf(e.id)[0];
        if (last && (!latestByCat[c.id] || last.date > latestByCat[c.id])) latestByCat[c.id] = last.date;
      }
    }
    let html = '<div class="title-row"><h1 class="page-title">トレーニング一覧</h1>' +
      '<div class="title-actions">' + syncPill() + '<a href="#/settings" class="settings-link">設定</a></div></div>' + flashHtml();

    if (!cats.length) {
      html += '<div class="card"><div class="empty">まだ分類がありません。右上の「設定」から分類と種目を追加するか、旧データを取り込んでください。</div></div>';
    }
    for (const c of cats) {
      const exs = S.exercisesOf(c.id);
      const latest = latestByCat[c.id] || null;
      const canToggle = exs.length > 2;
      html += '<div class="category-card ' + freshnessClass(latest) + '" data-category-card>' +
        '<div class="category-header" data-category-toggle><div class="category-left"><h2 class="category-title">' + h(c.name) + '</h2></div>' +
        '<div class="category-right"><div class="category-latest-days">' + h(daysAgoText(latest)) + '</div>' +
        '<div class="category-toggle" data-toggle-text>' + (canToggle ? '＋' : '・') + '</div></div></div>';
      if (exs.length) {
        html += '<div class="exercise-grid">' + exs.map((e, i) =>
          '<a href="#/ex/' + encodeURIComponent(e.id) + '" class="exercise-item' + (i >= 2 ? ' is-hidden' : '') + '" data-exercise-item>' +
          '<div class="exercise-name">' + h(e.name) + '</div></a>').join('') + '</div>';
      } else {
        html += '<div class="empty-text">種目がありません</div>';
      }
      html += '</div>';
    }
    app.innerHTML = html;
    document.body.classList.add('page-index');
    bindSyncPill();

    $$('[data-category-card]').forEach((card) => {
      const items = $$('[data-exercise-item]', card);
      if (items.length <= 2) return;
      let expanded = false;
      $('[data-category-toggle]', card).addEventListener('click', () => {
        expanded = !expanded;
        items.forEach((it, i) => { if (i >= 2) it.classList.toggle('is-hidden', !expanded); });
        $('[data-toggle-text]', card).textContent = expanded ? '－' : '＋';
      });
    });
  }

  // ---------- 画面：種目の記録（detail） ----------
  function viewDetail(id) {
    const ex = S.exercise(id);
    if (!ex) return notFound('種目が見つかりません');
    const cat = S.category(ex.categoryId);
    const type = ex.recordType;
    const logs = S.logsOf(ex.id);
    const { weights, reps } = presetsOf(ex);
    document.title = ex.name;

    // 前回の1セット目を初期選択にする
    const last = logs[0];
    const lastSet = last && last.sets && last.sets[0];
    let selWeight = type === 'strength' && lastSet && lastSet.weight != null ? formatWeight(lastSet.weight) : '';
    let selReps = (type === 'strength' || type === 'bodyweight') && lastSet && lastSet.reps != null ? String(lastSet.reps) : '';
    let selRpe = '';
    let todaySets = [];

    let form = '';
    const rpeChips = '<div class="picker-block" style="margin-top:14px;"><div class="picker-label">RPE（未選択OK）</div>' +
      chipsHtml(['1', '2', '3', '4', '5'], 'rpe-chip', 'rpe', '') + '</div>';
    const todayList = '<div class="add-row"><button type="button" id="addSetBtn">＋追加</button></div>' +
      '<div class="today-list"><div class="today-list-title">今日のリスト</div><div id="todaySetsList"></div></div>';

    if (type === 'strength') {
      form = '<div class="picker-block"><div class="picker-label">重量</div>' +
        chipsHtml(weights, 'weight-chip', 'weight', selWeight, formatWeight) + '</div>' +
        '<div class="picker-block"><div class="picker-label">回数</div>' + chipsHtml(reps, 'reps-chip', 'reps', selReps) + '</div>' +
        todayList + rpeChips + '<div class="save-row"><button type="submit">SAVE</button></div>';
    } else if (type === 'bodyweight') {
      form = '<div class="picker-block"><div class="picker-label">回数</div>' + chipsHtml(reps, 'reps-chip', 'reps', selReps) + '</div>' +
        todayList + rpeChips + '<div class="save-row"><button type="submit">SAVE</button></div>';
    } else if (type === 'endurance') {
      form = '<div class="form-grid"><div class="form-row"><label for="minutes">分</label><input type="number" inputmode="numeric" id="minutes" min="0" placeholder="0"></div>' +
        '<div class="form-row"><label for="seconds">秒</label><input type="number" inputmode="numeric" id="seconds" min="0" max="59" placeholder="0"></div></div>' +
        todayList + rpeChips + '<div class="save-row"><button type="submit">保存する</button></div>';
    } else if (type === 'distance') {
      form = '<div class="form-grid">' +
        '<div class="form-row"><label for="minutes">分</label><input type="number" inputmode="numeric" id="minutes" min="0"></div>' +
        '<div class="form-row"><label for="seconds">秒</label><input type="number" inputmode="numeric" id="seconds" min="0" max="59"></div>' +
        '<div class="form-row"><label for="distance_km">距離(km)</label><input type="number" inputmode="decimal" step="0.01" id="distance_km"></div>' +
        '<div class="form-row"><label for="rpe">RPE</label><input type="number" inputmode="numeric" id="rpe" min="1" max="5"></div>' +
        '<div class="form-row full"><button type="submit">保存する</button></div></div>';
    }

    let html = '<div class="page-header"><div class="title-wrap"><div class="detail-header"><h1>' + h(ex.name) + '</h1>' +
      '<a href="#/ex/' + encodeURIComponent(ex.id) + '/preset" class="preset-edit-link">プリセット編集</a></div>' +
      '<div class="subline">分類: ' + h(cat ? cat.name : '-') + '</div></div>' +
      '<div class="btn-row" style="align-items:center">' + syncPill() + '<a href="#/" class="header-link">一覧へ戻る</a></div></div>' +
      flashHtml() +
      '<div class="card"><form id="mainForm" novalidate><div class="card-head"><h2>記録を追加</h2>' +
      '<div class="inline-date"><label for="workout_date">日</label><input type="date" id="workout_date" value="' + todayStr() + '" required></div></div>' +
      '<div id="formError"></div>' + form + '</form></div>';

    if (logs.length) {
      html += '<div class="card"><h2>グラフ</h2><div class="chart-box"><canvas id="mainChart"></canvas></div>' +
        (type === 'strength' ? '<div class="chart-box small"><canvas id="subChart"></canvas></div>' : '') + '</div>';
    }

    html += '<div class="card"><h2>過去の記録</h2>';
    if (logs.length) {
      const head = type === 'endurance' ? '<th>時間</th><th>セット</th>' :
        type === 'distance' ? '<th>時間</th><th>距離</th>' : '<th>内容</th>';
      html += '<div class="table-wrap"><table><thead><tr><th>日付</th>' + head + '<th>RPE</th></tr></thead><tbody>' +
        logs.map((l) => {
          let cells;
          if (type === 'strength') {
            cells = '<td>' + h(l.sets && l.sets.length ? l.sets.map((s) => formatWeight(s.weight) + 'kg×' + s.reps).join(' / ') : '-') + '</td>';
          } else if (type === 'bodyweight') {
            cells = '<td>' + h(l.sets && l.sets.length ? l.sets.map((s) => s.reps + '回').join(' / ') : '-') + '</td>';
          } else if (type === 'endurance') {
            cells = '<td>' + h(formatSecondsJp(l.durationSeconds)) + '</td><td>' + h(l.setCount ?? '') + 'set</td>';
          } else {
            cells = '<td>' + h(formatSecondsJp(l.durationSeconds)) + '</td><td>' + h(l.distanceKm ?? '') + 'km</td>';
          }
          return '<tr class="log-row" data-log-id="' + h(l.id) + '" data-log-date="' + h(l.date) + '"><td>' + h(l.date) + '</td>' +
            cells + '<td>' + (l.rpe != null ? h(l.rpe) : '-') + '</td></tr>';
        }).join('') + '</tbody></table></div><div class="note">行をタップすると編集や削除ができます</div>';
    } else {
      html += '<div class="empty">まだ記録がありません</div>';
    }
    html += '</div><div class="back"><a href="#/">一覧へ戻る</a></div>' +
      '<div class="modal-overlay" id="logModalOverlay"><div class="modal" role="dialog" aria-modal="true">' +
      '<h3>記録の操作</h3><div class="modal-info" id="logModalInfo">-</div><div class="modal-actions">' +
      '<a href="#" class="action-btn edit" id="editLogBtn">編集する</a>' +
      '<button type="button" class="action-btn delete" id="deleteLogBtn">削除する</button>' +
      '<button type="button" class="cancel-btn" id="closeModalBtn">キャンセル</button></div></div></div>';

    app.innerHTML = html;
    bindSyncPill();

    // ---- 履歴の行タップ → 編集/削除 ----
    const overlay = $('#logModalOverlay');
    let modalLogId = null;
    $$('.log-row').forEach((row) => row.addEventListener('click', () => {
      modalLogId = row.dataset.logId;
      $('#logModalInfo').textContent = '日付: ' + row.dataset.logDate + ' の記録';
      $('#editLogBtn').href = '#/log/' + encodeURIComponent(modalLogId) + '/edit';
      overlay.classList.add('show');
    }));
    $('#closeModalBtn').addEventListener('click', () => overlay.classList.remove('show'));
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.classList.remove('show'); });
    $('#deleteLogBtn').addEventListener('click', () => {
      if (!confirm('この記録を削除しますか？')) return;
      S.deleteLog(modalLogId);
      go('#/ex/' + encodeURIComponent(ex.id));
    });

    // ---- 入力フォーム ----
    const showError = (msg) => {
      $('#formError').innerHTML = msg ? '<div class="error">' + h(msg) + '</div>' : '';
      if (msg) $('#formError').scrollIntoView({ block: 'center', behavior: 'smooth' });
    };
    bindChips('rpe-chip', 'rpe', (v) => { selRpe = v; if (type === 'endurance') saveEnduranceDraft(); }, true);
    if (type === 'strength') bindChips('weight-chip', 'weight', (v) => { selWeight = v; });
    if (type === 'strength' || type === 'bodyweight') bindChips('reps-chip', 'reps', (v) => { selReps = v; });

    // 持久種目は入力途中の内容を端末に残す（旧版と同じ動き）
    const draftKey = 'endurance_input_exercise_' + ex.id;
    function saveEnduranceDraft() {
      if (type !== 'endurance') return;
      localStorage.setItem(draftKey, JSON.stringify({
        minutes: $('#minutes').value, seconds: $('#seconds').value, rpe: selRpe, todaySets,
      }));
    }
    function loadEnduranceDraft() {
      try {
        const d = JSON.parse(localStorage.getItem(draftKey) || 'null');
        if (!d) return;
        if (Array.isArray(d.todaySets)) todaySets = d.todaySets.map((r) => ({ minutes: String(parseInt(r.minutes || 0, 10)), seconds: String(parseInt(r.seconds || 0, 10)) }));
        if (typeof d.minutes === 'string') $('#minutes').value = d.minutes;
        if (typeof d.seconds === 'string') $('#seconds').value = d.seconds;
        if (typeof d.rpe === 'string') {
          selRpe = d.rpe;
          $$('.rpe-chip').forEach((b) => b.classList.toggle('active', b.dataset.rpe === d.rpe));
        }
      } catch (e) { /* noop */ }
    }

    function renderTodaySets() {
      const box = $('#todaySetsList');
      if (!box) return;
      if (!todaySets.length) {
        box.innerHTML = '<div class="empty">まだ追加されていません</div>';
      } else {
        box.innerHTML = todaySets.map((r, i) => {
          const text = type === 'strength' ? r.weight + 'kg × ' + r.reps + '回' :
            type === 'bodyweight' ? r.reps + '回' : parseInt(r.minutes, 10) + '分 ' + parseInt(r.seconds, 10) + '秒';
          return '<div class="today-set-item"><div class="today-set-text">' + (i + 1) + 'セット目　' + h(text) + '</div>' +
            '<button type="button" class="remove-set-btn" data-index="' + i + '">削除</button></div>';
        }).join('');
        $$('.remove-set-btn', box).forEach((b) => b.addEventListener('click', () => {
          todaySets.splice(parseInt(b.dataset.index, 10), 1);
          renderTodaySets();
        }));
      }
      saveEnduranceDraft();
    }

    if (type === 'endurance') {
      $('#minutes').addEventListener('input', saveEnduranceDraft);
      $('#seconds').addEventListener('input', saveEnduranceDraft);
      loadEnduranceDraft();
    }

    const addBtn = $('#addSetBtn');
    if (addBtn) addBtn.addEventListener('click', () => {
      if (type === 'strength') {
        if (selWeight === '') return alert('重量を選んでください');
        if (selReps === '') return alert('回数を選んでください');
        todaySets.push({ weight: selWeight, reps: selReps });
      } else if (type === 'bodyweight') {
        if (selReps === '') return alert('回数を選んでください');
        todaySets.push({ reps: selReps });
      } else if (type === 'endurance') {
        let m = $('#minutes').value.trim(), s = $('#seconds').value.trim();
        if (m === '' && s === '') return alert('分か秒のどちらかを入力してください');
        if (m === '') m = '0';
        if (s === '') s = '0';
        if (!/^\d+$/.test(m) || !/^\d+$/.test(s)) return alert('分と秒は整数で入力してください');
        if (parseInt(s, 10) > 59) return alert('秒は0〜59で入力してください');
        if (parseInt(m, 10) === 0 && parseInt(s, 10) === 0) return alert('0分0秒は追加できません');
        todaySets.push({ minutes: String(parseInt(m, 10)), seconds: String(parseInt(s, 10)) });
      }
      renderTodaySets();
    });
    renderTodaySets();

    $('#mainForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const date = $('#workout_date').value.trim();
      if (!date) return showError('日付は必須です');

      if (type === 'strength' || type === 'bodyweight') {
        const sets = todaySets
          .filter((r) => /^\d+$/.test(r.reps) && Number(r.reps) > 0 && (type === 'bodyweight' || isNumeric(r.weight)))
          .map((r) => ({ weight: type === 'strength' ? Number(r.weight) : null, reps: Number(r.reps) }));
        if (!sets.length) return showError('セットを1つ以上追加してください');
        S.addLog({ exerciseId: ex.id, date, rpe: selRpe === '' ? null : Number(selRpe), sets });
      } else if (type === 'endurance') {
        const valid = todaySets.filter((r) => Number(r.minutes) * 60 + Number(r.seconds) > 0 && Number(r.seconds) <= 59);
        if (!valid.length) return showError('時間を1つ以上追加してください');
        const total = valid.reduce((a, r) => a + Number(r.minutes) * 60 + Number(r.seconds), 0);
        S.addLog({ exerciseId: ex.id, date, rpe: selRpe === '' ? null : Number(selRpe), durationSeconds: total, setCount: valid.length });
      } else if (type === 'distance') {
        const m = $('#minutes').value.trim(), s = $('#seconds').value.trim();
        const km = $('#distance_km').value.trim(), rpe = $('#rpe').value.trim();
        if (m === '' || s === '' || km === '') return showError('時間と距離は必須です');
        if (!isNumeric(m) || !isNumeric(s) || !isNumeric(km) || (rpe !== '' && !isIntStr(rpe))) return showError('数値入力が正しくありません');
        const mi = parseInt(m, 10), si = parseInt(s, 10);
        if (mi < 0 || si < 0 || si > 59) return showError('秒は0〜59で入力してください');
        if (rpe !== '' && (Number(rpe) < 1 || Number(rpe) > 5)) return showError('RPEは1〜5の整数で入力してください');
        S.addLog({ exerciseId: ex.id, date, rpe: rpe === '' ? null : Number(rpe), durationSeconds: mi * 60 + si, distanceKm: Number(km) });
      }
      go('#/ex/' + encodeURIComponent(ex.id));
      toast('保存しました');
    });

    if (logs.length) drawCharts(type, logs);
  }

  // ---------- グラフ（旧版と同じ計算） ----------
  function drawCharts(type, logs) {
    if (!window.Chart) return;
    const labels = [], main = [], sub = [], margin = [];
    const chrono = logs.slice().reverse(); // 古い順

    if (type === 'strength') {
      const top = {}, mar = {}, vol = {};
      for (const l of logs) {
        for (const s of l.sets || []) {
          const w = Number(s.weight || 0), r = Number(s.reps || 0);
          vol[l.date] = (vol[l.date] || 0) + w * r;
          if (w > 0 && r > 0) {
            const est = w * (1 + r / 30);
            if (top[l.date] === undefined || est > top[l.date]) {
              top[l.date] = est;
              mar[l.date] = l.rpe != null ? 6 - l.rpe : null;
            }
          }
        }
      }
      const dates = Array.from(new Set(Object.keys(top).concat(Object.keys(vol)))).sort();
      for (const d of dates) {
        labels.push(d);
        main.push(top[d] !== undefined ? Math.round(top[d] * 10) / 10 : null);
        sub.push(vol[d] !== undefined ? Math.round(vol[d] * 10) / 10 : null);
        margin.push(mar[d] ?? null);
      }
    } else if (type === 'bodyweight') {
      const tot = {}, cnt = {}, mar = {};
      for (const l of logs) {
        for (const s of l.sets || []) {
          tot[l.date] = (tot[l.date] || 0) + Number(s.reps || 0);
          cnt[l.date] = (cnt[l.date] || 0) + 1;
          mar[l.date] = l.rpe != null ? 6 - l.rpe : null;
        }
      }
      for (const d of Object.keys(tot).sort()) {
        labels.push(d); main.push(tot[d]); sub.push(cnt[d] ?? null); margin.push(mar[d] ?? null);
      }
    } else {
      for (const l of chrono) {
        labels.push(l.date);
        if (type === 'endurance') { main.push(l.durationSeconds); sub.push(l.setCount); }
        else { main.push(l.distanceKm); sub.push(l.durationSeconds); }
        margin.push(l.rpe != null ? 6 - l.rpe : null);
      }
    }

    const red = { backgroundColor: 'rgba(255, 0, 0, 0.55)', borderColor: 'rgba(255, 0, 0, 0.9)', borderWidth: 1 };
    const line = (label, data, color, axis) => ({ type: 'line', label, data, borderColor: color, backgroundColor: color, tension: 0.25, pointRadius: 3, yAxisID: axis });
    const base = { responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false }, plugins: { legend: { display: true } } };
    const green = 'rgba(0, 160, 60, 1)', blue = 'rgba(0, 90, 255, 1)';

    if (type === 'strength') {
      charts.push(new Chart($('#mainChart'), {
        data: { labels, datasets: [
          Object.assign({ type: 'bar', label: '推定1RM', data: main, yAxisID: 'yLeft' }, red),
          line('余裕度', margin, green, 'yRight'),
        ] },
        options: Object.assign({}, base, { scales: {
          yLeft: { type: 'linear', position: 'left', title: { display: true, text: '推定1RM(kg)' } },
          yRight: { type: 'linear', position: 'right', min: 0, max: 5, title: { display: true, text: '余裕度' }, grid: { drawOnChartArea: false } },
        } }),
      }));
      charts.push(new Chart($('#subChart'), {
        type: 'bar',
        data: { labels, datasets: [{ label: '総ボリューム', data: sub, backgroundColor: 'rgba(0, 90, 255, 0.55)', borderColor: 'rgba(0, 90, 255, 0.9)', borderWidth: 1 }] },
        options: Object.assign({}, base, { scales: { y: { beginAtZero: true, title: { display: true, text: '総ボリューム' } } } }),
      }));
      return;
    }

    const names = {
      bodyweight: ['合計回数', 'セット数'],
      endurance: ['時間(秒)', 'セット数'],
      distance: ['距離(km)', '時間(秒)'],
    }[type];
    charts.push(new Chart($('#mainChart'), {
      data: { labels, datasets: [
        Object.assign({ type: 'bar', label: names[0], data: main, yAxisID: 'yLeft' }, red),
        line(names[1], sub, blue, 'yRight'),
        line('余裕度', margin, green, 'yMargin'),
      ] },
      options: Object.assign({}, base, { scales: {
        yLeft: { type: 'linear', position: 'left', title: { display: true, text: names[0] } },
        yRight: { type: 'linear', position: 'right', title: { display: true, text: names[1] }, grid: { drawOnChartArea: false } },
        yMargin: { type: 'linear', position: 'right', display: false, min: 0, max: 5, grid: { drawOnChartArea: false } },
      } }),
    }));
  }

  // ---------- 画面：記録編集（log_edit） ----------
  function viewLogEdit(id) {
    const log = S.log(id);
    if (!log) return notFound('記録が見つかりません');
    const ex = S.exercise(log.exerciseId);
    if (!ex) return notFound('種目が見つかりません');
    const cat = S.category(ex.categoryId);
    const type = ex.recordType;
    const { weights, reps } = presetsOf(ex);
    document.title = '記録編集';

    let sets = (log.sets || []).map((s) => type === 'strength'
      ? { weight: formatWeight(s.weight), reps: String(s.reps) } : { reps: String(s.reps) });
    let selWeight = type === 'strength' && sets[0] ? sets[0].weight : '';
    let selReps = sets[0] ? sets[0].reps : '';
    let selRpe = log.rpe != null ? String(log.rpe) : '';
    const dur = log.durationSeconds != null ? Number(log.durationSeconds) : 0;

    const dateRow = (full) => '<div class="form-row' + (full ? ' full' : '') + '"><label for="workout_date">日付</label>' +
      '<input type="date" id="workout_date" value="' + h(log.date) + '" required></div>';
    let form;
    if (type === 'strength' || type === 'bodyweight') {
      form = '<div class="form-grid">' + dateRow(true) + '</div>' +
        (type === 'strength' ? '<div class="picker-block" style="margin-top:12px"><div class="picker-label">重量</div>' +
          chipsHtml(weights, 'weight-chip', 'weight', selWeight, formatWeight) + '</div>' : '') +
        '<div class="picker-block"' + (type === 'bodyweight' ? ' style="margin-top:12px"' : '') + '><div class="picker-label">回数</div>' +
        chipsHtml(reps, 'reps-chip', 'reps', selReps) + '</div>' +
        '<div class="add-row"><button type="button" id="addSetBtn">＋セット追加</button></div>' +
        '<div class="today-list"><div class="today-list-title">セット一覧</div><div id="todaySetsList"></div></div>' +
        '<div class="picker-block" style="margin-top:14px;"><div class="picker-label">RPE（未選択OK）</div>' +
        chipsHtml(['1', '2', '3', '4', '5'], 'rpe-chip', 'rpe', selRpe) + '</div>' +
        '<div class="save-row"><button type="submit">更新する</button></div>';
    } else {
      form = '<div class="form-grid">' + dateRow(false) +
        '<div class="form-row"><label for="minutes">分</label><input type="number" inputmode="numeric" id="minutes" min="0" value="' + Math.floor(dur / 60) + '"></div>' +
        '<div class="form-row"><label for="seconds">秒</label><input type="number" inputmode="numeric" id="seconds" min="0" max="59" value="' + (dur % 60) + '"></div>' +
        (type === 'endurance'
          ? '<div class="form-row"><label for="sets">セット数</label><input type="number" inputmode="numeric" id="sets" value="' + h(log.setCount ?? '') + '"></div>'
          : '<div class="form-row"><label for="distance_km">距離(km)</label><input type="number" inputmode="decimal" step="0.01" id="distance_km" value="' + h(log.distanceKm ?? '') + '"></div>') +
        '<div class="form-row full"><label for="rpe">RPE(1〜5整数)</label><input type="number" inputmode="numeric" step="1" min="1" max="5" id="rpe" value="' + h(log.rpe ?? '') + '"></div>' +
        '<div class="form-row full"><button type="submit">更新する</button></div></div>';
    }

    app.innerHTML = '<h1>記録編集</h1><div class="sub" style="margin-top:6px">種目: ' + h(ex.name) + ' / 分類: ' + h(cat ? cat.name : '-') +
      ' / 種別: ' + h(recordTypeLabel(type)) + '</div>' +
      '<div class="card"><div id="formError"></div><form id="editForm" novalidate>' + form + '</form></div>' +
      '<div class="back"><a href="#/ex/' + encodeURIComponent(ex.id) + '">戻る</a></div>';

    const showError = (msg) => { $('#formError').innerHTML = '<div class="error">' + h(msg) + '</div>'; window.scrollTo(0, 0); };

    if (type === 'strength' || type === 'bodyweight') {
      if (type === 'strength') bindChips('weight-chip', 'weight', (v) => { selWeight = v; });
      bindChips('reps-chip', 'reps', (v) => { selReps = v; });
      bindChips('rpe-chip', 'rpe', (v) => { selRpe = v; }, true);
      const renderSets = () => {
        const box = $('#todaySetsList');
        if (!sets.length) { box.innerHTML = '<div class="empty">まだ追加されていません</div>'; return; }
        box.innerHTML = sets.map((r, i) => '<div class="today-set-item"><div class="today-set-text">' + (i + 1) + 'セット目　' +
          h(type === 'strength' ? r.weight + 'kg × ' + r.reps + '回' : r.reps + '回') +
          '</div><button type="button" class="remove-set-btn" data-index="' + i + '">削除</button></div>').join('');
        $$('.remove-set-btn', box).forEach((b) => b.addEventListener('click', () => { sets.splice(parseInt(b.dataset.index, 10), 1); renderSets(); }));
      };
      $('#addSetBtn').addEventListener('click', () => {
        if (type === 'strength' && selWeight === '') return alert('重量を選んでください');
        if (selReps === '') return alert('回数を選んでください');
        sets.push(type === 'strength' ? { weight: selWeight, reps: selReps } : { reps: selReps });
        renderSets();
      });
      renderSets();
    }

    $('#editForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const date = $('#workout_date').value.trim();
      if (!date) return showError('日付は必須です');
      if (type === 'strength' || type === 'bodyweight') {
        const valid = sets
          .filter((r) => /^\d+$/.test(r.reps) && Number(r.reps) > 0 && (type === 'bodyweight' || isNumeric(r.weight)))
          .map((r) => ({ weight: type === 'strength' ? Number(r.weight) : null, reps: Number(r.reps) }));
        if (!valid.length) return showError('セットを1つ以上追加してください');
        S.updateLog(log.id, { date, rpe: selRpe === '' ? null : Number(selRpe), sets: valid });
      } else {
        const m = $('#minutes').value.trim(), s = $('#seconds').value.trim(), rpe = $('#rpe').value.trim();
        const extra = type === 'endurance' ? $('#sets').value.trim() : $('#distance_km').value.trim();
        if (m === '' || s === '' || extra === '') return showError(type === 'endurance' ? '時間とセット数は必須です' : '時間と距離は必須です');
        if (!isNumeric(m) || !isNumeric(s) || !isNumeric(extra) || (rpe !== '' && !isIntStr(rpe))) return showError('数値入力が正しくありません');
        const mi = parseInt(m, 10), si = parseInt(s, 10);
        if (mi < 0 || si < 0 || si > 59) return showError('秒は0〜59で入力してください');
        if (rpe !== '' && (Number(rpe) < 1 || Number(rpe) > 5)) return showError('RPEは1〜5の整数で入力してください');
        const patch = { date, rpe: rpe === '' ? null : Number(rpe), durationSeconds: mi * 60 + si };
        if (type === 'endurance') patch.setCount = parseInt(extra, 10); else patch.distanceKm = Number(extra);
        S.updateLog(log.id, patch);
      }
      go('#/ex/' + encodeURIComponent(ex.id));
      toast('更新しました');
    });
  }

  // ---------- 画面：プリセット編集 ----------
  function viewPreset(id) {
    const ex = S.exercise(id);
    if (!ex) return notFound('種目が見つかりません');
    const cat = S.category(ex.categoryId);
    document.title = 'プリセット編集';
    const pad = (arr) => { const a = (arr || []).slice(0, 10); while (a.length < 10) a.push(''); return a; };
    const w = pad(ex.weightPresets), r = pad(ex.repPresets);
    const grid = (vals, name, ph) => '<div class="preset-grid">' + vals.map((v, i) =>
      '<div class="form-row"><input type="text" inputmode="decimal" name="' + name + '" value="' + h(v) + '" placeholder="' + ph + (i + 1) + '"></div>').join('') + '</div>';
    const back = '#/ex/' + encodeURIComponent(ex.id);
    app.innerHTML = '<div class="top-links"><a href="' + back + '">記録画面へ戻る</a><a href="#/">一覧へ戻る</a></div>' +
      '<h1>プリセット編集</h1><div class="sub" style="margin-top:6px">種目: ' + h(ex.name) + ' / 分類: ' + h(cat ? cat.name : '-') + '</div>' +
      '<div class="card"><h2>種目情報</h2><div class="note">この画面では、この種目専用のプリセットを編集できます。<br>' +
      '重量と回数はそれぞれ10個まで設定できます。<br>記録画面では、5個 + 5個 の2段で表示されます。</div></div>' +
      '<div class="card"><h2>プリセットを編集</h2><div id="formError"></div><form id="presetForm">' +
      '<div class="preset-group"><label>重量プリセット</label>' + grid(w, 'w', '重量') + '</div>' +
      '<div class="preset-group"><label>回数プリセット</label>' + grid(r, 'r', '回数') + '</div>' +
      '<div class="actions"><button type="submit">保存する</button><a href="' + back + '" class="cancel-btn sub-btn">戻る</a></div></form>' +
      '<div class="note">例<br>重量: 20, 30, 40, 50, 60, 70, 80, 90, 100, 110<br>回数: 1, 3, 5, 6, 8, 10, 12, 15, 20, 30</div></div>';

    $('#presetForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const read = (name) => $$('input[name="' + name + '"]').map((i) => i.value.trim()).filter((v) => v !== '');
      const ws = read('w'), rs = read('r');
      if (ws.some((v) => !isNumeric(v))) { $('#formError').innerHTML = '<div class="error">重量プリセットは数値で入力してください</div>'; return; }
      if (rs.some((v) => !isNumeric(v))) { $('#formError').innerHTML = '<div class="error">回数プリセットは数値で入力してください</div>'; return; }
      S.updateExercise(ex.id, { weightPresets: ws, repPresets: rs });
      go(back);
      toast('プリセットを保存しました');
    });
  }

  // ---------- 画面：設定 ----------
  function renderDriveStatus(el) {
    const i = D.info();
    let html = '';
    if (!D.configured()) {
      html = '<div class="note">config.js に Google のクライアントIDがまだ入っていません。設定手順書の手順で発行して貼り付けてください。データはこの端末内には保存されています。</div>';
    } else if (!D.isLinked()) {
      html = '<div class="note">記録をあなたの Google Drive の「Tintory」フォルダに保存します。このアプリが作ったファイル以外は見えない権限で接続します。</div>' +
        '<div class="btn-row" style="margin-top:10px"><button type="button" data-drive-connect>Google Drive に接続</button></div>';
    } else {
      html = '<div class="note">状態: ' + h(i.text) + (D.lastError() ? '<br><span style="color:#a40000">' + h(D.lastError()) + '</span>' : '') + '</div>' +
        '<div class="btn-row" style="margin-top:10px"><button type="button" data-drive-sync>今すぐ同期</button>' +
        '<button type="button" class="cancel-btn" data-drive-disconnect>接続を解除</button></div>' +
        '<div class="note">接続を解除しても、この端末のデータと Drive 上のファイルは消えません。</div>';
    }
    el.innerHTML = html;
    const c = $('[data-drive-connect]', el); if (c) c.addEventListener('click', () => D.connect(false));
    const s = $('[data-drive-sync]', el); if (s) s.addEventListener('click', () => D.tap());
    const d = $('[data-drive-disconnect]', el); if (d) d.addEventListener('click', () => {
      if (confirm('Google Drive との接続を解除しますか？')) D.disconnect();
    });
  }

  function viewSettings() {
    document.title = '設定';
    const cats = S.categories();
    const allLogs = S.snapshot().logs.filter((l) => !l.deleted);
    const exs = S.exercises().slice().sort((a, b) => {
      const ca = S.category(a.categoryId), cb = S.category(b.categoryId);
      return ((ca ? ca.sortOrder : 0) - (cb ? cb.sortOrder : 0)) || (a.displayOrder - b.displayOrder) || String(a.id).localeCompare(String(b.id));
    });
    const logCount = (exId) => allLogs.filter((l) => l.exerciseId === exId).length;
    const catOptions = (sel) => cats.map((c) => '<option value="' + h(c.id) + '"' + (c.id === sel ? ' selected' : '') + '>' + h(c.name) + '</option>').join('');
    const typeOptions = (sel) => RECORD_TYPES.map((t) => '<option value="' + t + '"' + (t === sel ? ' selected' : '') + '>' + recordTypeLabel(t) + '</option>').join('');
    const orderOptions = (sel) => [['1', '1'], ['2', '2'], ['99', 'その他']].map(([v, l]) =>
      '<option value="' + v + '"' + ((v === '99' ? (sel !== 1 && sel !== 2) : Number(v) === sel) ? ' selected' : '') + '>' + l + '</option>').join('');

    let html = '<div class="title-row"><h1 class="page-title">設定</h1><a href="#/" class="settings-link">一覧へ戻る</a></div>' + flashHtml() +
      '<div class="card"><h2>Google Drive 同期</h2><div id="driveStatus"></div></div>' +

      '<div class="card"><h2>大項目を追加</h2><form id="addCatForm"><div class="form-grid">' +
      '<div class="form-row"><label>分類名</label><input type="text" name="name" placeholder="例: 有酸素、腕、その他"></div>' +
      '<div class="form-row"><label>並び順</label><input type="number" inputmode="numeric" name="sort_order" placeholder="小さいほど上"></div>' +
      '<div class="form-row full"><button type="submit">分類を追加</button></div></div></form></div>' +

      '<div class="card"><h2>小項目を追加</h2><form id="addExForm"><div class="form-grid">' +
      '<div class="form-row"><label>分類</label><select name="category_id"><option value="">選択してください</option>' + catOptions('') + '</select></div>' +
      '<div class="form-row"><label>種目名</label><input type="text" name="name" placeholder="例: ランニング"></div>' +
      '<div class="form-row"><label>記録タイプ</label><select name="record_type">' + typeOptions('strength') + '</select></div>' +
      '<div class="form-row"><label>表示順</label><select name="display_order">' + orderOptions(99) + '</select></div>' +
      '<div class="form-row"><label><input type="checkbox" name="is_main" checked> メイン種目</label></div>' +
      '<div class="form-row full"><button type="submit">種目を追加</button></div></div></form></div>' +

      '<div class="card"><h2>現在の分類</h2>' +
      (cats.length ? cats.map((c) => {
        const ce = S.exercisesOf(c.id);
        const lc = ce.reduce((a, e) => a + logCount(e.id), 0);
        return '<div class="list-item"><form class="row-form cat-form" data-cat-id="' + h(c.id) + '">' +
          '<input type="text" name="name" class="cat-name" value="' + h(c.name) + '" required>' +
          '<input type="number" inputmode="numeric" name="sort_order" value="' + h(c.sortOrder) + '" placeholder="順">' +
          '<span class="meta">種目' + ce.length + ' / 記録' + lc + '</span>' +
          '<button type="submit" class="edit-btn">更新</button><button type="button" class="delete-btn" data-del-cat>削除</button></form></div>';
      }).join('') + '<div class="note">分類を削除すると、その分類に属する種目と記録も全部削除されます。</div>'
        : '<div class="list-item">分類がありません</div>') + '</div>' +

      '<div class="card"><h2>現在の種目</h2>' +
      (exs.length ? exs.map((e) =>
        '<div class="list-item"><form class="row-form" data-ex-id="' + h(e.id) + '">' +
        '<select name="category_id">' + catOptions(e.categoryId) + '</select>' +
        '<select name="record_type">' + typeOptions(e.recordType) + '</select>' +
        '<input type="text" name="name" class="span2" value="' + h(e.name) + '" required>' +
        '<select name="display_order">' + orderOptions(e.displayOrder) + '</select>' +
        '<label class="main-wrap"><input type="checkbox" name="is_main"' + (e.isMain ? ' checked' : '') + '>メイン</label>' +
        '<span class="meta span2">記録' + logCount(e.id) + '</span>' +
        '<button type="submit" class="edit-btn">更新</button><button type="button" class="delete-btn" data-del-ex>削除</button></form></div>'
      ).join('') + '<div class="note">表示順 1 と 2 が、各分類で最初に表示されます。その他は折りたたみ側です。</div>'
        : '<div class="list-item">種目がありません</div>') + '</div>' +

      '<div class="card"><h2>データの取り込み・書き出し</h2>' +
      '<div class="note">旧PHP版から移したデータ（JSON）や、このアプリのバックアップを取り込めます。「追加」は今のデータに足します（同じ記録は重複しません）。「置き換え」は今のデータを消して入れ替えます。</div>' +
      '<div class="btn-row" style="margin-top:10px">' +
      '<button type="button" data-import="merge">ファイルから追加</button>' +
      '<button type="button" class="cancel-btn" data-import="replace">ファイルで置き換え</button>' +
      '<button type="button" class="cancel-btn" data-export>バックアップを書き出す</button></div>' +
      '<input type="file" id="importFile" accept="application/json,.json" hidden></div>' +

      '<div class="back"><a href="#/">一覧へ戻る</a></div>';

    app.innerHTML = html;
    renderDriveStatus($('#driveStatus'));

    const fail = (msg) => { flash = { err: msg }; render(); window.scrollTo(0, 0); };
    const done = (msg) => { flash = { msg }; render(); window.scrollTo(0, 0); };

    $('#addCatForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target; const name = f.name.value.trim(); const so = f.sort_order.value.trim();
      if (!name) return fail('分類名を入力してください');
      S.addCategory(name, so === '' ? 999 : parseInt(so, 10));
      done('分類を追加しました');
    });
    $('#addExForm').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = e.target; const name = f.name.value.trim();
      if (!f.category_id.value || !name) return fail('分類と種目名を入力してください');
      S.addExercise({ categoryId: f.category_id.value, name, recordType: f.record_type.value,
        displayOrder: parseInt(f.display_order.value, 10), isMain: f.is_main.checked });
      done('種目を追加しました');
    });
    $$('form[data-cat-id]').forEach((f) => {
      const id = f.dataset.catId;
      f.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = f.name.value.trim(); const so = f.sort_order.value.trim();
        if (!name) return fail('分類名を入力してください');
        S.updateCategory(id, { name, sortOrder: so === '' ? 999 : parseInt(so, 10) });
        done('分類を更新しました');
      });
      $('[data-del-cat]', f).addEventListener('click', () => {
        if (!confirm('この分類を削除しますか？この分類に属する種目と記録もすべて削除されます。')) return;
        S.deleteCategory(id);
        done('分類を削除しました');
      });
    });
    $$('form[data-ex-id]').forEach((f) => {
      const id = f.dataset.exId;
      f.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = f.name.value.trim();
        if (!f.category_id.value) return fail('分類を選択してください');
        if (!name) return fail('種目名を入力してください');
        S.updateExercise(id, { categoryId: f.category_id.value, name, recordType: f.record_type.value,
          displayOrder: parseInt(f.display_order.value, 10), isMain: f.is_main.checked });
        done('種目を更新しました');
      });
      $('[data-del-ex]', f).addEventListener('click', () => {
        if (!confirm('この種目を削除しますか？紐づく記録も全部削除されます。')) return;
        S.deleteExercise(id);
        done('種目を削除しました');
      });
    });

    // 取り込み・書き出し
    let importMode = 'merge';
    const fileInput = $('#importFile');
    $$('[data-import]').forEach((b) => b.addEventListener('click', () => {
      importMode = b.dataset.import;
      if (importMode === 'replace' && !confirm('今のデータをすべて消して、ファイルの内容に置き換えます。よろしいですか？')) return;
      fileInput.value = '';
      fileInput.click();
    }));
    fileInput.addEventListener('change', async () => {
      const file = fileInput.files[0];
      if (!file) return;
      try {
        const obj = JSON.parse(await file.text());
        S.importData(obj, importMode === 'merge');
        const n = S.snapshot().logs.filter((l) => !l.deleted).length;
        done('取り込みました（記録 ' + n + ' 件）');
      } catch (err) {
        fail('取り込みに失敗しました: ' + (err.message || err));
      }
    });
    $('[data-export]').addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(S.exportData(), null, 1)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'tintory-backup-' + todayStr() + '.json';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  }

  function notFound(msg) {
    app.innerHTML = '<div class="card"><div class="error">' + h(msg) + '</div><a href="#/">一覧へ戻る</a></div>';
  }

  // ---------- 画面の切り替え ----------
  function render() {
    charts.forEach((c) => c.destroy());
    charts = [];
    document.body.classList.remove('page-index');
    const hash = location.hash || '#/';
    let m;
    if ((m = hash.match(/^#\/ex\/([^/]+)\/preset$/))) viewPreset(decodeURIComponent(m[1]));
    else if ((m = hash.match(/^#\/ex\/([^/]+)$/))) viewDetail(decodeURIComponent(m[1]));
    else if ((m = hash.match(/^#\/log\/([^/]+)\/edit$/))) viewLogEdit(decodeURIComponent(m[1]));
    else if (hash === '#/settings') viewSettings();
    else viewIndex();
  }

  let lastHash = null;
  window.addEventListener('hashchange', () => {
    const prev = lastHash;
    lastHash = location.hash;
    render();
    if (prev !== location.hash) window.scrollTo(0, 0);
  });

  // データが変わったら Drive へ送る予約。同期で Drive から新しい内容が来たら画面を描き直す
  S.onChange(() => D.markDirty());
  let lastSyncKind = null;
  D.onChange(() => {
    const i = D.info();
    // 同期が終わった瞬間だけ描き直す（入力途中の画面を壊さないよう、一覧と設定のみ）
    if (lastSyncKind === 'busy' && i.kind !== 'busy') {
      const hsh = location.hash || '#/';
      if (hsh === '#/' || hsh === '#/settings') render(); else refreshSyncPill();
    } else {
      refreshSyncPill();
    }
    lastSyncKind = i.kind;
  });

  // ---------- 起動 ----------
  if ('serviceWorker' in navigator && location.protocol === 'https:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  const r = D.init();
  if (r !== 'redirecting') {
    lastHash = location.hash;
    render();
  }
})();
