/*
 * Block/parcel <-> address completion in the order form.
 * Server side lookups on the Survey of Israel open parcels layer
 * (no GovMap key). Never blocks the form: no match leaves the fields as typed.
 */
(function () {
  'use strict';
  var busy = false;
  var lastAddrQuery = '', lastParcelQuery = '';

  function $(id) { return document.getElementById(id); }
  function val(id) { var el = $(id); return el ? String(el.value || '').trim() : ''; }
  function setVal(id, v) {
    var el = $(id);
    if (!el || el.value.trim() || !v) return false;
    el.value = v;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function note(msg, tone) {
    var el = $('gisNote');
    if (!el) {
      var anchor = $('parcel') && $('parcel').closest('.form-row');
      if (!anchor) return;
      el = document.createElement('div');
      el.id = 'gisNote';
      el.setAttribute('role', 'status');
      el.setAttribute('aria-live', 'polite');
      el.style.cssText = 'font-size:13px;margin:-6px 0 14px;line-height:1.5;';
      anchor.parentNode.insertBefore(el, anchor.nextSibling);
    }
    el.style.color = tone === 'warn' ? '#9a5b00' : 'var(--text-secondary, #555)';
    el.textContent = msg || '';
  }

  function muni() {
    var m = typeof window.getSelectedMunicipality === 'function' ? window.getSelectedMunicipality() : null;
    return (m && m.name) || '';
  }

  function norm(s) {
    return String(s || '').replace(/["'״׳`]/g, '').replace(/^(עיריית|עירית|מועצה מקומית|מועצה אזורית)\s*/, '').replace(/[־\-–\s]+/g, ' ').replace(/יי/g, 'י').replace(/וו/g, 'ו').trim();
  }
  function sameTown(a, b) {
    var x = norm(a), y = norm(b);
    return !!x && !!y && (x === y || x.indexOf(y) !== -1 || y.indexOf(x) !== -1);
  }

  function getJson(url) {
    return fetch(url, { headers: { Accept: 'application/json' } }).then(function (r) { return r.ok ? r.json() : null; });
  }

  // Picks the authority in the form's list when the user has not chosen one yet
  function autoSelectAuthority(names) {
    if (muni() || typeof window.selectMuni !== 'function') return Promise.resolve(false);
    var name = names.filter(Boolean)[0];
    if (!name) return Promise.resolve(false);
    return getJson('/api/municipalities?search=' + encodeURIComponent(name)).then(function (resp) {
      var list = Array.isArray(resp) ? resp : ((resp && resp.data) || []);
      var hit = null;
      names.forEach(function (n) { if (!hit) hit = list.filter(function (m) { return sameTown(m.name, n); })[0] || null; });
      if (!hit) return false;
      window.selectMuni(hit.name, hit);
      return true;
    }).catch(function () { return false; });
  }

  function addressToParcel() {
    if (busy || val('block') || val('parcel')) return;
    var address = val('propertyAddress');
    var street = val('q-street'), number = val('q-houseNumber');
    var city = muni();
    if (!/\d/.test(address) && !(street && number)) return;
    var q = '/api/geo/by-address?address=' + encodeURIComponent(address) + '&city=' + encodeURIComponent(city) +
      (street && number ? '&street=' + encodeURIComponent(street) + '&number=' + encodeURIComponent(number) : '');
    if (q === lastAddrQuery) return;
    lastAddrQuery = q;
    busy = true;
    getJson(q).then(function (r) {
      if (!r) return;
      if (!r.found) {
        if (r.reason === 'incomplete_address') note('כדי לאתר גוש וחלקה, כתבו רחוב, מספר בית ויישוב, או בחרו קודם את הרשות.', 'warn');
        else if (r.reason !== 'not_ready') note('לא אותרו גוש וחלקה לכתובת הזו באופן אוטומטי. אפשר למלא לפי נסח הטאבו או להשאיר ריק.', 'warn');
        return;
      }
      if (val('block') || val('parcel')) return; // the user typed meanwhile
      setVal('block', String(r.gush));
      setVal('parcel', String(r.helka));
      note('גוש ' + r.gush + ' חלקה ' + r.helka + (r.locality ? ' (' + r.locality + ')' : '') +
        ' הושלמו אוטומטית לפי הכתובת. כדאי לבדוק מול נסח הטאבו, ולהוסיף תת חלקה אם יש. מקור: המרכז למיפוי ישראל ו-OpenStreetMap.');
    }).catch(function () {}).then(function () { busy = false; });
  }

  function parcelToAddress() {
    var gush = val('block').replace(/\D/g, '');
    var helka = val('parcel').split(/[\/\\\-\s]/)[0].replace(/\D/g, '');
    if (busy || !gush || !helka) return;
    var q = '/api/geo/by-parcel?gush=' + gush + '&helka=' + helka;
    if (q === lastParcelQuery) return;
    lastParcelQuery = q;
    busy = true;
    getJson(q).then(function (r) {
      if (!r) return;
      if (!r.found) {
        if (r.reason === 'no_parcel') note('לא מצאנו את גוש ' + gush + ' חלקה ' + helka + ' במפת החלקות. כדאי לבדוק את המספרים מול הנסח.', 'warn');
        return;
      }
      var msgs = [];
      var chosen = muni();
      var place = r.locality || r.authority;
      return autoSelectAuthority([r.authority, r.locality]).then(function (picked) {
        if (picked) msgs.push('הרשות נבחרה לפי הגוש והחלקה: ' + muni() + '.');
        else if (chosen && !sameTown(chosen, r.authority) && !sameTown(chosen, r.locality)) {
          msgs.push('שימו לב: לפי מפת החלקות, גוש ' + r.gush + ' חלקה ' + r.helka + ' נמצאים ב' + place +
            (r.authority && r.authority !== r.locality ? ' (' + r.authority + ')' : '') + ', ולא ברשות שנבחרה.');
        }
        if (r.address && !val('propertyAddress')) {
          var a = r.address;
          setVal('propertyAddress', (a.street || '') + (a.number ? ' ' + a.number : '') + (a.city ? ', ' + a.city : ''));
          setVal('q-street', a.street);
          msgs.push('הכתובת הושלמה לפי מרכז החלקה ועשויה להיות משוערת. אפשר לתקן.');
        } else if (!r.address && place && !val('propertyAddress')) {
          msgs.push('החלקה נמצאת ב' + place + '.');
        }
        if (msgs.length) note(msgs.join(' ') + ' מקור: המרכז למיפוי ישראל ו-OpenStreetMap.', /שימו לב/.test(msgs[0]) ? 'warn' : '');
      });
    }).catch(function () {}).then(function () { busy = false; });
  }

  document.addEventListener('DOMContentLoaded', function () {
    if (!$('propertyAddress') || !$('block') || !$('parcel')) return;
    getJson('/api/geo/status').then(function (s) {
      if (!s || !s.parcels || !s.parcels.ready) return;
      $('propertyAddress').addEventListener('change', addressToParcel);
      ['q-street', 'q-houseNumber'].forEach(function (id) { if ($(id)) $(id).addEventListener('change', addressToParcel); });
      $('block').addEventListener('change', parcelToAddress);
      $('parcel').addEventListener('change', parcelToAddress);
    }).catch(function () {});
  });

  window.ishurGis = { addressToParcel: addressToParcel, parcelToAddress: parcelToAddress };
})();
