/* ตัวช่วยฝั่งเบราว์เซอร์ที่ทุกหน้าโหลด (web/layout.js ใส่ให้อัตโนมัติ)
 *   const r = await App.api('POST', '/api/drafts', { serviceId: 'SV-01', qty: 2 });  // { ok, status, data }
 *   const r = await App.api('POST', '/api/drafts/DR-0003/files', formData);          // multipart
 *   App.showError(r.data.message) · App.showSuccess('บันทึกแล้ว') · App.clearMessages()
 *   App.money(1010) → '฿1,010' · App.thaiDateTime('2026-12-04T16:30:00+07:00') → '4 ธ.ค. 2569 16:30'
 */
(function () {
  'use strict';
  var MONTHS = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function bkk(iso) {
    var t = new Date(new Date(iso).getTime() + 7 * 3600 * 1000);
    return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate(), hh: t.getUTCHours(), mm: t.getUTCMinutes() };
  }
  function byTestId(id) { return document.querySelector('[data-testid="' + id + '"]'); }

  var App = {
    byTestId: byTestId,
    api: function (method, url, body) {
      var opts = { method: method, headers: { Accept: 'application/json' }, credentials: 'same-origin' };
      if (body instanceof FormData) opts.body = body;
      else if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
      return fetch(url, opts).then(function (res) {
        var ct = res.headers.get('content-type') || '';
        var p = ct.indexOf('application/json') >= 0 ? res.json() : res.text();
        return p.then(function (data) { return { ok: res.ok, status: res.status, data: data }; });
      });
    },
    showError: function (msg) {
      var s = byTestId('action-success'); if (s) { s.hidden = true; s.textContent = ''; }
      var e = byTestId('action-error'); if (e) { e.textContent = msg || ''; e.hidden = !msg; }
    },
    showSuccess: function (msg) {
      var e = byTestId('action-error'); if (e) { e.hidden = true; e.textContent = ''; }
      var s = byTestId('action-success'); if (s) { s.textContent = msg || ''; s.hidden = !msg; }
    },
    clearMessages: function () { App.showError(''); App.showSuccess(''); },
    money: function (n) {
      var v = Math.round(Number(n));
      return (v < 0 ? '-' : '') + '฿' + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    },
    thaiDateTime: function (iso) {
      if (!iso) return '';
      var p = bkk(iso);
      return p.d + ' ' + MONTHS[p.m] + ' ' + (p.y + 543) + ' ' + pad(p.hh) + ':' + pad(p.mm);
    },
    thaiDate: function (iso) {
      if (!iso) return '';
      var p = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? bkk(iso + 'T00:00:00+07:00') : bkk(iso);
      return p.d + ' ' + MONTHS[p.m] + ' ' + (p.y + 543);
    },
  };
  window.App = App;

  document.addEventListener('click', function (ev) {
    var btn = ev.target.closest && ev.target.closest('[data-testid="logout-btn"]');
    if (!btn) return;
    ev.preventDefault();
    fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' })
      .catch(function () {})
      .then(function () { window.location.href = '/login'; });
  });
}());
