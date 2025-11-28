(() => {
  'use strict';

  /**
   * 現在時刻を HH:MM 形式で返す（秒なし）
   */
  function getNowString() {
    const now = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${p(now.getHours())}:${p(now.getMinutes())}`;
  }

  /**
   * 現在日付を M月D日（曜）形式で返す（先頭ゼロなし）
   */
  function getDateString() {
    const now = new Date();
    const wd = ['日', '月', '火', '水', '木', '金', '土'];
    const m = now.getMonth() + 1;
    const d = now.getDate();
    const w = wd[now.getDay()];
    return `${m}月${d}日（${w}）`;
  }

  /**
   * 時計の更新
   */
  function startClock() {
    const timeEl = document.getElementById('current-time');
    const dateEl = document.getElementById('current-date');
    let lastDate = '';
    const tick = () => {
      const nowStr = getNowString();
      timeEl.textContent = nowStr;
      const dateStr = getDateString();
      if (dateStr !== lastDate) {
        dateEl.textContent = dateStr;
        lastDate = dateStr;
      }
    };
    tick();
    return setInterval(tick, 1000);
  }

  /**
   * シンプルなクリックハンドラ（今は画面要件のみ）
   * 将来的に記録保存やAPI連携を行う場合はここに処理を追加
   */
  function setupButtons() {
    const start = document.getElementById('start-btn');
    const end = document.getElementById('end-btn');

    start.addEventListener('click', () => {
      // ここに「業務開始」を記録する処理を追加予定
      flash(start);
      const code = getEmployeeCode();
      const nowStr = getNowString();
      record.start = nowStr;
      record.code = code;
      updateRecord('start', nowStr);
      void saveRecord();
      console.log('[業務開始]', labelCode(code), new Date().toISOString());
    });

    end.addEventListener('click', () => {
      // ここに「業務終了」を記録する処理を追加予定
      flash(end);
      const code = getEmployeeCode();
      const nowStr = getNowString();
      record.end = nowStr;
      record.code = code;
      updateRecord('end', nowStr);
      void saveRecord();
      console.log('[業務終了]', labelCode(code), new Date().toISOString());
    });
  }

  /**
   * 業務場所ボタンのセットアップ
   */
  function setupLocationButtons() {
    const buttons = document.querySelectorAll('.btn-location');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const place = btn.getAttribute('data-location');
        flash(btn);
        record.location = place || '';
        record.code = getEmployeeCode();
        updateRecord('location', place);
        void saveRecord();
        const code = getEmployeeCode();
        console.log('[業務場所]', place, labelCode(code), new Date().toISOString());
      });
    });
  }

  /**
   * 右側の最新記録パネル更新
   */
  function updateRecord(kind, value) {
    const id = `record-${kind}`;
    const el = document.getElementById(id);
    if (el) el.textContent = value || '—';
  }

  // ---- 永続化（当日ファイル） ----------------------------
  let record = { date: '', start: '', end: '', location: '', code: '' };
  let store = null; // { read: async () => data|null, write: async (data) => void }
  let csvHandle = null; // FileSystemFileHandle for time.csv（ユーザー選択）
  let legacyCsvFile = null; // File（非対応ブラウザのフォールバック: 保存時はダウンロード）
  let serverMode = false; // サーバーAPIへ保存するモード（本番は常にfalse運用）
  let savedCsvHandleRef = null; // 以前選択したハンドル（権限が無い場合の再許可用）

  function todayKey() {
    const d = new Date();
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())}`;
  }

  async function createStore() {
    const key = todayKey();
    // OPFS が使えれば最優先
    if (navigator.storage && navigator.storage.getDirectory) {
      try {
        const root = await navigator.storage.getDirectory();
        const dir = await root.getDirectoryHandle('records', { create: true });
        const fname = `${key}.json`;
        return {
          async read() {
            try {
              const fh = await dir.getFileHandle(fname, { create: false });
              const file = await fh.getFile();
              const text = await file.text();
              return JSON.parse(text);
            } catch (e) {
              return null;
            }
          },
          async write(data) {
            const fh = await dir.getFileHandle(fname, { create: true });
            const w = await fh.createWritable();
            await w.write(JSON.stringify(data));
            await w.close();
          }
        };
      } catch (_) {
        // フォールバックへ
      }
    }
    // localStorage フォールバック
    const lsKey = `rec:${key}`;
    return {
      async read() {
        try {
          const t = localStorage.getItem(lsKey);
          return t ? JSON.parse(t) : null;
        } catch (_) { return null; }
      },
      async write(data) {
        try { localStorage.setItem(lsKey, JSON.stringify(data)); } catch (_) {}
      }
    };
  }

  async function loadRecord() {
    store = await createStore();
    const data = await store.read();
    const code = getEmployeeCode();
    record = { date: todayKey(), start: '', end: '', location: '', code, ...(data || {}) };
    // UIへ反映
    if (record.start) updateRecord('start', record.start);
    if (record.end) updateRecord('end', record.end);
    if (record.location) updateRecord('location', record.location);
  }

  async function saveRecord() {
    if (!store) return;
    // 最新の氏名コードを同時保存
    record.code = getEmployeeCode();
    record.date = todayKey();
    try { await store.write(record); } catch (_) { /* no-op */ }
  }

  // ---- CSV ファイル連携 -----------------------------------
  const IDB_DB = 'time_recorder_db';
  const IDB_STORE = 'handles';
  const IDB_KEY_CSV = 'csvHandle';

  function idbOpen() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(IDB_DB, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbSet(key, value) {
    try {
      const db = await idbOpen();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(value, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch (_) {}
  }

  async function idbGet(key) {
    try {
      const db = await idbOpen();
      const val = await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return val;
    } catch (_) { return null; }
  }

  async function verifyPermission(handle, mode = 'readwrite') {
    if (!handle) return false;
    if (await handle.queryPermission({ mode }) === 'granted') return true;
    if (await handle.requestPermission({ mode }) === 'granted') return true;
    return false;
  }

  function updateCsvStatus(text) {
    const el = document.getElementById('csv-status');
    if (el) el.textContent = text;
  }

  async function bindCsvFileInteractively() {
    try {
      // まずは保存済みのハンドルに対する再許可を試みる
      if (!csvHandle && !legacyCsvFile && savedCsvHandleRef) {
        if (await verifyPermission(savedCsvHandleRef, 'readwrite')) {
          csvHandle = savedCsvHandleRef;
          updateCsvStatus(csvHandle.name || 'time.csv');
          return;
        }
      }
      if (window.showOpenFilePicker) {
        let pickedHandles = null;
        // まずはデスクトップを初期フォルダに指定して開く（Chrome/Edge）
        try {
          pickedHandles = await window.showOpenFilePicker({
            multiple: false,
            types: [{ description: 'CSV', accept: { 'text/csv': ['.csv'], 'application/vnd.ms-excel': ['.csv'] } }],
            excludeAcceptAllOption: false,
            startIn: 'desktop'
          });
        } catch (_) {
          // startIn 未対応や拒否時は通常のダイアログで再試行
          pickedHandles = await window.showOpenFilePicker({
            multiple: false,
            types: [{ description: 'CSV', accept: { 'text/csv': ['.csv'], 'application/vnd.ms-excel': ['.csv'] } }],
            excludeAcceptAllOption: false
          });
        }
        const [picked] = pickedHandles || [];
        if (!(await verifyPermission(picked, 'readwrite'))) return;
        csvHandle = picked;
        legacyCsvFile = null;
        await idbSet(IDB_KEY_CSV, picked);
        savedCsvHandleRef = picked;
        updateCsvStatus(picked.name || 'time.csv');
        return;
      }
      // フォールバック: input[type=file] を使って選択ダイアログを開く
      const input = document.createElement('input');
      input.type = 'file';
      input.accept = '.csv,text/csv';
      input.style.display = 'none';
      document.body.appendChild(input);
      const file = await new Promise((resolve) => {
        input.addEventListener('change', () => resolve(input.files && input.files[0] ? input.files[0] : null), { once: true });
        input.click();
      });
      input.remove();
      if (!file) return;
      // 非対応ブラウザでは保存時にダウンロードで更新ファイルを提供
      legacyCsvFile = file;
      csvHandle = null;
      updateCsvStatus(`${file.name}（保存時にダウンロードで更新）`);
    } catch (e) {
      // ユーザーキャンセル等は無視
    }
  }

  async function restoreCsvBinding() {
    const handle = await idbGet(IDB_KEY_CSV);
    if (!handle) { updateCsvStatus('未連携'); return; }
    savedCsvHandleRef = handle;
    if (await verifyPermission(handle, 'readwrite')) {
      csvHandle = handle;
      updateCsvStatus(handle.name || 'time.csv');
    } else {
      updateCsvStatus('再許可が必要です（CSV選択を押してください）');
    }
  }

  // ヘッダーなしCSV: 全行がデータ行（[日付, 開始, 終了, 場所]）
  function stripBom(text) {
    if (!text) return text;
    return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text;
  }

  function csvParse(text) {
    text = stripBom(text || '');
    const lines = text.split(/\r?\n/).filter((l) => l.length > 0);
    const rows = lines.map((l) => l.split(','));
    return rows;
  }

  function csvStringify(rows) {
    const esc = (s) => {
      if (s == null) return '';
      const needs = /[",\n]/.test(String(s));
      const body = String(s).replace(/"/g, '""');
      return needs ? `"${body}"` : body;
    };
    const body = rows.map((r) => r.map(esc).join(',')).join('\r\n') + '\r\n';
    // Excel などでの文字化け回避のため UTF-8 BOM を付与
    return "\uFEFF" + body;
  }

  async function readCsv(handle) {
    try {
      const file = await handle.getFile();
      const text = await file.text();
      return stripBom(text);
    } catch (_) { return ''; }
  }

  async function readLegacyCsv(file) {
    try {
      const text = await file.text();
      return stripBom(text);
    } catch (_) { return ''; }
  }

  async function writeCsv(handle, text) {
    const w = await handle.createWritable();
    // 文字化け回避: ここでも BOM 付きのテキストを書き込む
    await w.write(text);
    await w.close();
  }

  function triggerDownload(filename, text) {
    const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'time.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function saveToCsvIfBound() {
    if (!csvHandle && !legacyCsvFile) return;
    // レコードが空っぽなら書かない
    if (!record.start && !record.end && !record.location) return;
    const dateKey = record.date || todayKey();

    // 既存CSV読み込み
    let text = '';
    if (csvHandle) {
      // 書き込み権限の再確認（セッション跨ぎで失われることがある）
      if (!(await verifyPermission(csvHandle, 'readwrite'))) {
        throw new Error('CSV ファイルへの書き込み権限がありません');
      }
      text = await readCsv(csvHandle);
    } else if (legacyCsvFile) {
      text = await readLegacyCsv(legacyCsvFile);
    }
    let rows = text && text.trim().length > 0 ? csvParse(text) : [];
    // 日付キーで上書き（同日が複数行あれば1行に集約）
    const updatedRow = [dateKey, record.start || '', record.end || '', record.location || ''];
    const newRows = [];
    let replaced = false;
    for (const cols of rows) {
      const col0 = (cols[0] || '').replace(/^\uFEFF/, '').trim();
      if (col0 === dateKey) {
        if (!replaced) {
          newRows.push(updatedRow); // 最初の一致だけ残す
          replaced = true;
        }
        // 2つ目以降の一致行は破棄（重複排除）
      } else {
        newRows.push(cols);
      }
    }
    if (!replaced) newRows.push(updatedRow);
    rows = newRows;

    const out = csvStringify(rows);
    if (csvHandle) {
      await writeCsv(csvHandle, out);
    } else if (legacyCsvFile) {
      // 同名で更新版をダウンロード提供
      triggerDownload(legacyCsvFile.name || 'time.csv', out);
    }
  }

  // サーバーAPI関連は無効化（ローカルCSV方式のみ運用）

  // 右パネルの編集中（input type=time）があれば先に確定してから保存する
  function finalizePendingEdits() {
    const editBtns = document.querySelectorAll('.edit-btn[data-edit]');
    editBtns.forEach((btn) => {
      if (btn.dataset.mode === 'edit') {
        const kind = btn.getAttribute('data-edit');
        saveEditTime(kind, btn);
      }
    });
  }

  /**
   * 時刻編集（右パネル）
   */
  function setupTimeEditors() {
    const buttons = document.querySelectorAll('.edit-btn[data-edit]');
    buttons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const kind = btn.getAttribute('data-edit'); // 'start' | 'end'
        if (btn.dataset.mode === 'edit') {
          saveEditTime(kind, btn);
        } else {
          enterEditTime(kind, btn);
        }
      });
    });
  }

  function normalizeTimeString(v) {
    if (!v) return '';
    // input[type=time] は通常 "HH:MM" を返すが、互換のため秒が来たら無視
    const parts = v.split(':');
    if (parts.length >= 2) return `${parts[0].padStart(2,'0')}:${parts[1].padStart(2,'0')}`;
    return '';
  }

  function enterEditTime(kind, button) {
    const display = document.getElementById(`record-${kind}`);
    if (!display) return;
    const current = display.textContent?.trim();
    const input = document.createElement('input');
    input.type = 'time';
    input.className = 'time-input';
    const init = /\d{2}:\d{2}/.test(current || '') ? current : getNowString();
    input.value = init || '';

    display.dataset.orig = current || '';
    display.textContent = '';
    display.appendChild(input);

    button.textContent = '保存';
    button.dataset.mode = 'edit';

    const onKey = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); saveEditTime(kind, button); }
      if (e.key === 'Escape') { e.preventDefault(); cancelEditTime(kind, button); }
    };
    input.addEventListener('keydown', onKey);
    input.dataset.keyHandler = '1'; // マーカー（削除は不要）
    setTimeout(() => { input.focus(); }, 0);
  }

  function saveEditTime(kind, button) {
    const display = document.getElementById(`record-${kind}`);
    if (!display) return;
    const input = display.querySelector('input[type="time"]');
    const norm = normalizeTimeString(input ? input.value : '');
    if (norm) {
      updateRecord(kind, norm);
      record[kind] = norm;
      record.code = getEmployeeCode();
      void saveRecord();
    } else {
      updateRecord(kind, display.dataset.orig || '—');
    }
    button.textContent = '編集';
    delete button.dataset.mode;
  }

  function cancelEditTime(kind, button) {
    const display = document.getElementById(`record-${kind}`);
    if (!display) return;
    updateRecord(kind, display.dataset.orig || '—');
    button.textContent = '編集';
    delete button.dataset.mode;
  }

  /**
   * 氏名コード（社員番号）関連
   */
  const EMPLOYEE_CODE_KEY = 'employeeCode';

  function getEmployeeCodeInput() {
    return document.getElementById('employee-code');
  }

  function getEmployeeCode() {
    const el = getEmployeeCodeInput();
    return (el?.value || '').trim();
  }

  function labelCode(code) {
    return code ? `code=${code}` : '(氏名コード未設定)';
  }

  function setupIdentity() {
    const input = getEmployeeCodeInput();
    if (!input) return;
    // 保存済みコードを初期表示
    const saved = localStorage.getItem(EMPLOYEE_CODE_KEY);
    if (saved) input.value = saved;
    // 入力の都度保存
    const save = () => {
      const v = input.value.trim();
      if (v) {
        localStorage.setItem(EMPLOYEE_CODE_KEY, v);
      } else {
        localStorage.removeItem(EMPLOYEE_CODE_KEY);
      }
    };
    input.addEventListener('change', save);
    input.addEventListener('input', save);
  }

  /**
   * ボタンに一瞬のハイライト効果
   */
  function flash(button) {
    button.style.filter = 'brightness(1.2)';
    setTimeout(() => { button.style.filter = ''; }, 120);
  }

  // 初期化
  window.addEventListener('DOMContentLoaded', () => {
    (async () => {
      // 氏名コード未登録なら認証画面へ
      if (!localStorage.getItem('employeeCode')) {
        window.location.href = 'index.html';
        return;
      }
      startClock();
      setupIdentity();
      // 先にイベントをバインドして、読み込み中でも即時反応できるようにする
      setupButtons();
      setupLocationButtons();
      setupTimeEditors();
      // ローカル保存のみ使用
      await loadRecord();
      await restoreCsvBinding();
      const bindBtn = document.getElementById('csv-bind-btn');
      if (bindBtn) bindBtn.addEventListener('click', bindCsvFileInteractively);
      const saveBtn = document.getElementById('csv-save-btn');
      if (saveBtn) saveBtn.addEventListener('click', async () => {
        try {
          finalizePendingEdits();
          // ハンドル未選択ならここで選択/再許可させる
          if (!csvHandle && !legacyCsvFile) await bindCsvFileInteractively();
          if (!csvHandle && !legacyCsvFile) { alert('CSVファイルが選択されていません。'); return; }
          // 日付キーを最新化
          record.date = todayKey();
          await saveToCsvIfBound();
          alert('CSVにファイル記録しました。');
        } catch (e) {
          console.error(e);
          alert('ファイル記録に失敗しました。権限や接続、ファイルの場所を確認してください。');
        }
      });
    })();
  });
})();
