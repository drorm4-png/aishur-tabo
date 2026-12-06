/*
 * Address <-> block/parcel completion through the official GovMap API
 * (govmap.searchAndLocate). Runs in the visitor's browser with the site's
 * domain-bound token. Without a token (GOVMAP_TOKEN on the server) it does
 * nothing. It never blocks the form: no match means the fields stay as typed.
 */
(function () {
  'use strict';
  var state = { ready: false, loading: null, token: null, busy: false };

  function $(id) { return document.getElementById(id); }

  function note(msg, tone) {
    var el = $('gisNote');
    if (!el) {
      var anchor = $('parcel') && $('parcel').closest('.form-row');
      if (!anchor) return;
      el = document.createElement('div');
      el.id = 'gisNote';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.style.cssText = 'font-size:13px;margin:-6px 0 14px;';
      anchor.parentNode.insertBefore(el, anchor.nextSibling);
    }
    el.style.color = tone === 'warn' ? '#9a5b00' : 'var(--text-secondary, #555)';
    el.textContent = msg || '';
  }

  function loadApi() {
    if (state.loading) return state.loading;
    state.loading = fetch('/api/public-config').then(function (r) { return r.json(); }).then(function (cfg) {
      state.token = cfg && cfg.govmapToken;
      if (!state.token) throw new Error('no token');
      return new Promise(function (resolve, reject) {
        var s = document.createElement('script');
        s.src = 'https://www.govmap.gov.il/govmap/api/govmap.api.js';
        s.async = true;
        s.onload = resolve;
        s.onerror = reject;
        document.head.appendChild(s);
      });
    }).then(function () {
      // The API needs a map instance; keep it off screen
      var holder = document.createElement('div');
      holder.id = 'govmapHidden';
      holder.setAttribute('aria-hidden', 'true');
      holder.style.cssText = 'position:absolute;left:-10000px;top:0;width:320px;height:320px;overflow:hidden;';
      document.body.appendChild(holder);
      window.govmap.createMap('govmapHidden', { token: state.token, showXY: false, identifyOnClick: false, isEmbeddedToggle: false, layersMode: 1, zoomButtons: false });
      state.ready = true;
    });
    return state.loading;
  }

  function withTimeout(p, ms) {
    return Promise.race([p, new Promise(function (_, rej) { setTimeout(function () { rej(new Error('timeout')); }, ms); })]);
  }

  function muniName() {
    var m = typeof window.getSelectedMunicipality === 'function' ? window.getSelectedMunicipality() : null;
    return (m && m.name) || '';
  }

  function fullAddress() {
    var a = ($('propertyAddress').value || '').trim();
    var city = muniName();
    if (city && a.indexOf(city) === -1) a = a + ', ' + city;
    return a;
  }

  function hasNumber(s) { return /\d/.test(s || ''); }

  function addressToParcel() {
    var block = $('block'), parcel = $('parcel');
    if (!block || !parcel || block.value.trim() || parcel.value.trim()) return;
    var addr = ($('propertyAddress').value || '').trim();
    if (addr.length < 4 || !hasNumber(addr)) return;
    if (state.busy) return;
    state.busy = true;
    loadApi().then(function () {
      return withTimeout(window.govmap.searchAndLocate({ type: window.govmap.locateType.lotParcelToAddress, address: fullAddress() }), 8000);
    }).then(function (res) {
      var rows = (res && Array.isArray(res.data)) ? res.data.filter(function (x) { return x && Array.isArray(x.Values); }) : [];
      if (!rows.length) { note('לא אותרו גוש וחלקה לכתובת הזו. אפשר להשאיר ריק או למלא לפי הנסח.', 'warn'); return; }
      if (block.value.trim() || parcel.value.trim()) return; // the user typed meanwhile
      var v = rows[0].Values;
      block.value = String(v[0]);
      parcel.value = String(v[1]);
      block.dispatchEvent(new Event('input', { bubbles: true }));
      parcel.dispatchEvent(new Event('input', { bubbles: true }));
      note(rows.length > 1
        ? 'גוש וחלקה הושלמו לפי הכתובת (נמצאו כמה התאמות, נבחרה הראשונה). כדאי לבדוק מול נסח הטאבו.'
        : 'גוש וחלקה הושלמו אוטומטית לפי הכתובת. כדאי לבדוק מול נסח הטאבו.');
    }).catch(function () { /* silent: never block the form */ }).then(function () { state.busy = false; });
  }

  function parcelToAddress() {
    var addrEl = $('propertyAddress');
    if (!addrEl || addrEl.value.trim()) return;
    var lot = parseInt(($('block').value || '').replace(/\D/g, ''), 10);
    var par = parseInt(String($('parcel').value || '').split(/[\/\\\-\s]/)[0].replace(/\D/g, ''), 10);
    if (!lot || !par) return;
    if (state.busy) return;
    state.busy = true;
    loadApi().then(function () {
      return withTimeout(window.govmap.searchAndLocate({ type: window.govmap.locateType.addressToLotParcel, lot: lot, parcel: par }), 8000);
    }).then(function (res) {
      var rows = (res && Array.isArray(res.data)) ? res.data.filter(function (x) { return x && Array.isArray(x.Values); }) : [];
      if (!rows.length) { note('לא אותרה כתובת לגוש ולחלקה האלה. אפשר להשאיר ריק.', 'warn'); return; }
      if (addrEl.value.trim()) return;
      var v = rows[0].Values; // [street, city, house number]
      addrEl.value = (v[0] || '') + (v[2] ? ' ' + v[2] : '') + (v[1] ? ', ' + v[1] : '');
      addrEl.dispatchEvent(new Event('input', { bubbles: true }));
      note(rows.length > 1
        ? 'הכתובת הושלמה לפי הגוש והחלקה (בחלקה יש כמה כתובות, נבחרה הראשונה). אפשר לתקן.'
        : 'הכתובת הושלמה אוטומטית לפי הגוש והחלקה. אפשר לתקן.');
    }).catch(function () { /* silent */ }).then(function () { state.busy = false; });
  }

  document.addEventListener('DOMContentLoaded', function () {
    var a = $('propertyAddress'), b = $('block'), p = $('parcel');
    if (!a || !b || !p) return;
    // Check once whether the feature is on, so pages without a token load nothing
    fetch('/api/public-config').then(function (r) { return r.json(); }).then(function (cfg) {
      if (!cfg || !cfg.govmapToken) return;
      a.addEventListener('change', addressToParcel);
      b.addEventListener('change', parcelToAddress);
      p.addEventListener('change', parcelToAddress);
    }).catch(function () {});
  });

  window.ishurGis = { addressToParcel: addressToParcel, parcelToAddress: parcelToAddress };
})();
