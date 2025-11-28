(() => {
  'use strict';

  const KEY = 'employeeCode';

  function validate(code) {
    if (!code) return '氏名コードを入力してください。';
    if (!/^[0-9A-Za-z._-]+$/.test(code)) return '半角英数と - _ . のみ使用できます。';
    return '';
  }

  function goMain() {
    window.location.href = 'recorder.html';
  }

  window.addEventListener('DOMContentLoaded', () => {
    const input = document.getElementById('setup-employee-code');
    const submit = document.getElementById('setup-submit');
    const error = document.getElementById('setup-error');

    // ログイン画面では毎回入力させるため、初期表示しない
    input.value = '';
    input.focus();

    const register = () => {
      const code = (input.value || '').trim();
      const msg = validate(code);
      if (msg) {
        error.textContent = msg;
        input.focus();
        return;
      }
      localStorage.setItem(KEY, code);
      goMain();
    };

    submit.addEventListener('click', register);
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') register();
    });
  });
})();
