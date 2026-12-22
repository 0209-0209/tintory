// データの保存・結合（端末内 localStorage が正、Google Drive はその複製）
//
// データ形式（tintory-data.json）
// {
//   format: 'tintory', version: 1,
//   categories: [{ id, name, sortOrder, updatedAt, deleted }],
//   exercises:  [{ id, categoryId, name, recordType, isMain, displayOrder,
//                  weightPresets: [..], repPresets: [..], updatedAt, deleted }],
//   logs:       [{ id, exerciseId, date, rpe, sets: [{ weight, reps }],
//                  durationSeconds, setCount, distanceKm, createdAt, updatedAt, deleted }]
// }
// 削除は deleted: true の「削除済み印」で残す（複数端末で同期しても復活しないように）。
(function () {
  const LS_KEY = 'tintory.data.v1';
  const COLLECTIONS = ['categories', 'exercises', 'logs'];

  function emptyData() {
    return { format: 'tintory', version: 1, categories: [], exercises: [], logs: [] };
  }

  function normalize(d) {
    const out = emptyData();
    if (d && typeof d === 'object') {
      for (const c of COLLECTIONS) out[c] = Array.isArray(d[c]) ? d[c] : [];
    }
    return out;
  }

  function load() {
    try {
      const raw = localStorage.getItem(LS_KEY);
      return raw ? normalize(JSON.parse(raw)) : emptyData();
    } catch (e) {
      return emptyData();
    }
  }

  let data = load();
  const listeners = [];

  function persist() {
    localStorage.setItem(LS_KEY, JSON.stringify(data));
  }

  function changed() {
    persist();
    listeners.forEach((fn) => fn());
  }

  function uid(prefix) {
    const r = (crypto.randomUUID && crypto.randomUUID()) ||
      (Date.now().toString(36) + Math.random().toString(36).slice(2));
    return prefix + '_' + r;
  }

  // ミリ秒が同じでも後勝ちになるように単調増加させる
  let lastStamp = 0;
  function now() {
    const t = Date.now();
    lastStamp = t > lastStamp ? t : lastStamp + 1;
    return lastStamp;
  }

  const alive = (x) => !x.deleted;

  // ---- 読み取り ----
  function categories() {
    return data.categories.filter(alive)
      .sort((a, b) => (a.sortOrder - b.sortOrder) || String(a.id).localeCompare(String(b.id)));
  }
  function exercises() {
    return data.exercises.filter(alive);
  }
  function exercisesOf(categoryId) {
    return exercises().filter((e) => e.categoryId === categoryId)
      .sort((a, b) => (a.displayOrder - b.displayOrder) || String(a.id).localeCompare(String(b.id)));
  }
  function category(id) { return data.categories.find((c) => c.id === id && alive(c)) || null; }
  function exercise(id) { return data.exercises.find((e) => e.id === id && alive(e)) || null; }
  function log(id) { return data.logs.find((l) => l.id === id && alive(l)) || null; }

  // 新しい順（日付の降順 → 作成順の降順）
  function logsOf(exerciseId) {
    return data.logs.filter((l) => alive(l) && l.exerciseId === exerciseId)
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.createdAt || 0) - (a.createdAt || 0)));
  }

  // ---- 書き込み ----
  function upsert(coll, item) {
    item.updatedAt = now();
    const arr = data[coll];
    const i = arr.findIndex((x) => x.id === item.id);
    if (i >= 0) arr[i] = item; else arr.push(item);
  }

  function softDelete(coll, id) {
    const x = data[coll].find((v) => v.id === id);
    if (x) { x.deleted = true; x.updatedAt = now(); }
  }

  function addCategory(name, sortOrder) {
    upsert('categories', { id: uid('c'), name, sortOrder });
    changed();
  }
  function updateCategory(id, patch) {
    const c = category(id); if (!c) return;
    upsert('categories', Object.assign({}, c, patch));
    changed();
  }
  function deleteCategory(id) {
    exercises().filter((e) => e.categoryId === id).forEach((e) => deleteExerciseInner(e.id));
    softDelete('categories', id);
    changed();
  }

  function addExercise(fields) {
    upsert('exercises', Object.assign({ id: uid('e'), weightPresets: [], repPresets: [] }, fields));
    changed();
  }
  function updateExercise(id, patch) {
    const e = exercise(id); if (!e) return;
    upsert('exercises', Object.assign({}, e, patch));
    changed();
  }
  function deleteExerciseInner(id) {
    data.logs.filter((l) => alive(l) && l.exerciseId === id).forEach((l) => softDelete('logs', l.id));
    softDelete('exercises', id);
  }
  function deleteExercise(id) { deleteExerciseInner(id); changed(); }

  function addLog(fields) {
    const t = now();
    upsert('logs', Object.assign({ id: uid('l'), createdAt: t, rpe: null, sets: [],
      durationSeconds: null, setCount: null, distanceKm: null }, fields));
    changed();
  }
  function updateLog(id, patch) {
    const l = log(id); if (!l) return;
    upsert('logs', Object.assign({}, l, patch));
    changed();
  }
  function deleteLog(id) { softDelete('logs', id); changed(); }

  // ---- 同期用：2つのデータを項目ごとに「更新が新しい方」で結合 ----
  function merge(a, b) {
    a = normalize(a); b = normalize(b);
    const out = emptyData();
    for (const c of COLLECTIONS) {
      const map = new Map();
      for (const x of a[c].concat(b[c])) {
        const cur = map.get(x.id);
        if (!cur || (x.updatedAt || 0) > (cur.updatedAt || 0)) map.set(x.id, x);
      }
      out[c] = Array.from(map.values());
    }
    return out;
  }

  function snapshot() { return JSON.parse(JSON.stringify(data)); }

  function replaceAll(newData, notify) {
    data = normalize(newData);
    for (const c of COLLECTIONS) for (const x of data[c]) if (x.updatedAt > lastStamp) lastStamp = x.updatedAt;
    persist();
    if (notify !== false) listeners.forEach((fn) => fn());
  }

  // ---- 取り込み ----
  // tintory 形式のバックアップ、または旧PHP版から書き出したJSON（tools/export_to_tintory.php）を受け付ける
  function fromAnyFormat(obj) {
    if (obj && obj.format === 'tintory') return normalize(obj);
    if (obj && obj.format === 'tintory-php-export') return fromPhpExport(obj);
    throw new Error('対応していないファイル形式です');
  }

  function fromPhpExport(src) {
    const t = now();
    const out = emptyData();
    const csv = (s) => (s == null ? [] : String(s).split(',').map((v) => v.trim()).filter(Boolean).slice(0, 10));
    const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));

    for (const c of src.categories || []) {
      out.categories.push({ id: 'c' + c.id, name: c.name, sortOrder: num(c.sort_order) ?? 999, updatedAt: t });
    }
    for (const e of src.exercises || []) {
      out.exercises.push({
        id: 'e' + e.id, categoryId: 'c' + e.category_id, name: e.name,
        recordType: e.record_type || 'strength', isMain: Number(e.is_main) === 1,
        displayOrder: num(e.display_order) ?? 99,
        weightPresets: csv(e.weight_presets), repPresets: csv(e.rep_presets), updatedAt: t,
      });
    }
    const setsByLog = {};
    for (const s of src.workout_log_sets || []) {
      (setsByLog[s.workout_log_id] = setsByLog[s.workout_log_id] || []).push(s);
    }
    for (const l of src.workout_logs || []) {
      const sets = (setsByLog[l.id] || [])
        .sort((a, b) => Number(a.set_no) - Number(b.set_no))
        .map((s) => ({ weight: num(s.weight), reps: num(s.reps) }));
      out.logs.push({
        id: 'l' + l.id, exerciseId: 'e' + l.exercise_id, date: String(l.workout_date).slice(0, 10),
        rpe: num(l.rpe), sets, durationSeconds: num(l.duration_seconds), setCount: num(l.sets),
        distanceKm: num(l.distance_km), createdAt: Number(l.id), updatedAt: t,
      });
    }
    return out;
  }

  // 取り込み：merge=true なら今のデータに足す、false なら置き換える
  function importData(obj, mergeMode) {
    const incoming = fromAnyFormat(obj);
    if (mergeMode) {
      replaceAll(merge(data, incoming));
    } else {
      // 置き換え：今ある項目は削除済み印にして、取り込んだ内容を新しいものとして入れる
      const t = now();
      const next = snapshot();
      for (const c of COLLECTIONS) {
        next[c].forEach((x) => { x.deleted = true; x.updatedAt = t; });
        incoming[c].forEach((x) => { x.updatedAt = t + 1; delete x.deleted; });
      }
      replaceAll(merge(next, incoming));
    }
  }

  // 書き出し用（削除済み印は除いた見やすい形）
  function exportData() {
    const d = snapshot();
    for (const c of COLLECTIONS) d[c] = d[c].filter(alive);
    d.exportedAt = new Date().toISOString();
    return d;
  }

  window.Store = {
    categories, exercises, exercisesOf, category, exercise, log, logsOf,
    addCategory, updateCategory, deleteCategory,
    addExercise, updateExercise, deleteExercise,
    addLog, updateLog, deleteLog,
    merge, snapshot, replaceAll, importData, exportData,
    onChange: (fn) => listeners.push(fn),
  };
})();
