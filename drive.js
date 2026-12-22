// Google Drive との同期（サーバー不要。ブラウザから直接 Google の API を呼ぶ）
//
// 認証は OAuth 2.0 の「リダイレクト方式（トークンを URL の # で受け取る）」を使う。
// ホーム画面に追加したアプリ（特に iPhone）ではポップアップ方式が不安定なため。
// 権限は drive.file のみ：このアプリが作ったファイルだけを読み書きでき、他のファイルは見えない。
(function () {
  const cfg = window.TINTORY_CONFIG || {};
  const SCOPE = 'https://www.googleapis.com/auth/drive.file';
  const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
  const API = 'https://www.googleapis.com/drive/v3';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
  const K = {
    token: 'tintory.drive.token',       // { accessToken, expiresAt }
    linked: 'tintory.drive.linked',     // 一度でも接続したら '1'
    fileId: 'tintory.drive.fileId',
    lastSync: 'tintory.drive.lastSync',
    dirty: 'tintory.drive.dirty',       // 未アップロードの変更あり
    oauthState: 'tintory.drive.oauthState',
    autoTried: 'tintory.drive.autoTried',
  };

  let status = 'idle'; // idle | syncing | error
  let lastError = '';
  let syncing = null;
  let again = false;
  const listeners = [];
  const emit = () => listeners.forEach((fn) => fn());

  const configured = () => !!cfg.GOOGLE_CLIENT_ID;
  const isLinked = () => localStorage.getItem(K.linked) === '1';
  const isDirty = () => localStorage.getItem(K.dirty) === '1';
  const lastSync = () => Number(localStorage.getItem(K.lastSync) || 0);

  function token() {
    try {
      const t = JSON.parse(localStorage.getItem(K.token) || 'null');
      if (t && t.expiresAt > Date.now() + 30 * 1000) return t.accessToken;
    } catch (e) { /* noop */ }
    return null;
  }

  function redirectUri() {
    return location.origin + location.pathname.replace(/index\.html$/, '');
  }

  // Google のログイン画面へ移動。silent=true なら画面を出さずに再取得を試す
  function connect(silent) {
    if (!configured()) { alert('config.js に Google のクライアントIDが設定されていません'); return; }
    const state = Math.random().toString(36).slice(2) + Date.now().toString(36);
    sessionStorage.setItem(K.oauthState, JSON.stringify({
      state, silent: !!silent, back: location.hash && location.hash.startsWith('#/') ? location.hash : '#/',
    }));
    const p = new URLSearchParams({
      client_id: cfg.GOOGLE_CLIENT_ID,
      redirect_uri: redirectUri(),
      response_type: 'token',
      scope: SCOPE,
      include_granted_scopes: 'true',
      state,
    });
    if (silent) p.set('prompt', 'none');
    location.replace(AUTH_URL + '?' + p.toString());
  }

  // ログイン画面から戻ってきたときに URL の # からトークンを取り出す。
  // 戻り値: 'ok' | 'retry-interactive' | null（関係なし）
  function handleRedirect() {
    const h = location.hash;
    if (!h || !/(access_token|error)=/.test(h) || h.startsWith('#/')) return null;
    const p = new URLSearchParams(h.slice(1));
    let saved = {};
    try { saved = JSON.parse(sessionStorage.getItem(K.oauthState) || '{}'); } catch (e) { /* noop */ }
    sessionStorage.removeItem(K.oauthState);
    const back = saved.back || '#/';
    history.replaceState(null, '', location.pathname + location.search + back);

    if (!saved.state || p.get('state') !== saved.state) {
      lastError = 'ログインの確認に失敗しました。もう一度お試しください';
      status = 'error';
      return null;
    }
    if (p.get('access_token')) {
      const expiresIn = Number(p.get('expires_in') || 3600);
      localStorage.setItem(K.token, JSON.stringify({
        accessToken: p.get('access_token'), expiresAt: Date.now() + expiresIn * 1000,
      }));
      localStorage.setItem(K.linked, '1');
      return 'ok';
    }
    const err = p.get('error');
    if (saved.silent && /interaction_required|login_required|consent_required/.test(err || '')) {
      return 'retry-interactive';
    }
    lastError = 'Google との接続がキャンセルされました（' + err + '）';
    status = 'error';
    return null;
  }

  function disconnect() {
    const t = token();
    if (t) {
      // トークンを無効化（失敗しても気にしない）
      fetch('https://oauth2.googleapis.com/revoke?token=' + encodeURIComponent(t), {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      }).catch(() => {});
    }
    [K.token, K.linked, K.fileId, K.lastSync].forEach((k) => localStorage.removeItem(k));
    emit();
  }

  async function api(url, opts) {
    const t = token();
    if (!t) { const e = new Error('auth'); e.auth = true; throw e; }
    opts = opts || {};
    opts.headers = Object.assign({ Authorization: 'Bearer ' + t }, opts.headers || {});
    const res = await fetch(url, opts);
    if (res.status === 401) {
      localStorage.removeItem(K.token);
      const e = new Error('auth'); e.auth = true; throw e;
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error('Drive API ' + res.status + ' ' + text.slice(0, 200));
    }
    return res;
  }

  const q = (s) => encodeURIComponent(s);

  async function findOrCreateFolder() {
    const name = cfg.DRIVE_FOLDER_NAME || 'Tintory';
    const query = "name='" + name.replace(/'/g, "\\'") +
      "' and mimeType='application/vnd.google-apps.folder' and trashed=false";
    const r = await (await api(API + '/files?q=' + q(query) + '&fields=files(id)&spaces=drive')).json();
    if (r.files && r.files.length) return r.files[0].id;
    const c = await (await api(API + '/files?fields=id', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, mimeType: 'application/vnd.google-apps.folder' }),
    })).json();
    return c.id;
  }

  async function findFile() {
    const cached = localStorage.getItem(K.fileId);
    if (cached) {
      try {
        const m = await (await api(API + '/files/' + cached + '?fields=id,trashed')).json();
        if (!m.trashed) return cached;
      } catch (e) { if (e.auth) throw e; }
      localStorage.removeItem(K.fileId);
    }
    const query = "appProperties has { key='tintory' and value='data' } and trashed=false";
    const r = await (await api(API + '/files?q=' + q(query) + '&orderBy=modifiedTime desc&fields=files(id)&spaces=drive')).json();
    if (r.files && r.files.length) {
      localStorage.setItem(K.fileId, r.files[0].id);
      return r.files[0].id;
    }
    return null;
  }

  async function createFile(content) {
    const folderId = await findOrCreateFolder();
    const meta = {
      name: cfg.DRIVE_FILE_NAME || 'tintory-data.json', mimeType: 'application/json',
      parents: [folderId], appProperties: { tintory: 'data' },
    };
    const b = 'tintory' + Date.now();
    const body = '--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + JSON.stringify(meta) +
      '\r\n--' + b + '\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n' + content + '\r\n--' + b + '--';
    const r = await (await api(UPLOAD + '/files?uploadType=multipart&fields=id', {
      method: 'POST', headers: { 'Content-Type': 'multipart/related; boundary=' + b }, body,
    })).json();
    localStorage.setItem(K.fileId, r.id);
    return r.id;
  }

  async function download(fileId) {
    const res = await api(API + '/files/' + fileId + '?alt=media');
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  async function upload(fileId, content) {
    await api(UPLOAD + '/files/' + fileId + '?uploadType=media', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json; charset=UTF-8' }, body: content,
    });
  }

  // Drive の内容と端末の内容を結合して、両方を同じ状態にする
  async function syncNow() {
    if (!configured() || !isLinked()) return;
    if (!token()) { emit(); return; }
    if (syncing) { again = true; return syncing; }
    status = 'syncing'; lastError = ''; emit();
    syncing = (async () => {
      try {
        do {
          again = false;
          const dirtyAtStart = isDirty();
          localStorage.removeItem(K.dirty);
          let fileId = await findFile();
          let merged;
          if (fileId) {
            const remote = await download(fileId);
            merged = window.Store.merge(window.Store.snapshot(), remote || {});
          } else {
            merged = window.Store.snapshot();
          }
          // 通信中に端末側で変更があっても失わないよう、最新の端末データともう一度結合
          merged = window.Store.merge(merged, window.Store.snapshot());
          window.Store.replaceAll(merged, false);
          const content = JSON.stringify(Object.assign(merged, { savedAt: new Date().toISOString() }));
          if (fileId) await upload(fileId, content); else fileId = await createFile(content);
          if (dirtyAtStart && isDirty()) again = true;
        } while (again);
        localStorage.setItem(K.lastSync, String(Date.now()));
        status = 'idle';
      } catch (e) {
        localStorage.setItem(K.dirty, '1');
        status = e.auth ? 'idle' : 'error';
        lastError = e.auth ? '' : (navigator.onLine ? String(e.message || e) : 'オフラインです');
      } finally {
        syncing = null;
        emit();
      }
    })();
    return syncing;
  }

  let timer = null;
  function markDirty() {
    localStorage.setItem(K.dirty, '1');
    emit();
    clearTimeout(timer);
    timer = setTimeout(() => { if (token()) syncNow(); }, 1500);
  }

  // 起動時：戻り処理 → 有効なトークンがあれば同期、切れていれば画面を出さずに取り直す
  function init() {
    const r = handleRedirect();
    if (r === 'retry-interactive') { connect(false); return 'redirecting'; }
    if (!configured() || !isLinked()) return null;
    if (token()) { syncNow(); return null; }
    if (navigator.onLine && !sessionStorage.getItem(K.autoTried)) {
      sessionStorage.setItem(K.autoTried, '1');
      connect(true);
      return 'redirecting';
    }
    return null;
  }

  // 画面表示用の状態
  function info() {
    if (!configured()) return { kind: 'off', text: 'Drive未設定' };
    if (!isLinked()) return { kind: 'off', text: 'Drive未接続' };
    if (status === 'syncing') return { kind: 'busy', text: '同期中…' };
    if (status === 'error') return { kind: 'error', text: '同期エラー' };
    if (!token()) return { kind: 'warn', text: isDirty() ? '未同期・要再接続' : '要再接続' };
    if (isDirty()) return { kind: 'warn', text: '未同期' };
    const t = lastSync();
    if (!t) return { kind: 'warn', text: '未同期' };
    const d = new Date(t);
    return { kind: 'ok', text: '同期済 ' + d.getHours() + ':' + String(d.getMinutes()).padStart(2, '0') };
  }

  // 同期ボタンが押されたとき
  function tap() {
    if (!configured()) { location.hash = '#/settings'; return; }
    if (!token()) { connect(isLinked()); return; }
    syncNow();
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && token()) syncNow();
  });
  window.addEventListener('online', () => { if (token() && isDirty()) syncNow(); });

  window.Drive = {
    init, connect, disconnect, syncNow, markDirty, info, tap,
    configured, isLinked, hasToken: () => !!token(), lastError: () => lastError,
    onChange: (fn) => listeners.push(fn),
  };
})();
