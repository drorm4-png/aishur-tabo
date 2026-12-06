/**
 * CityForms adapter - אישורטאבו / DML
 * ------------------------------------------------------------------
 * Fills the "אישור לטאבו" online form on CityForms (porNNN.cityforms.co.il)
 * with the data the client typed on the site, attaches the packet and,
 * only when opts.submit === true, presses the final send button.
 *
 * Mapped live on 6.12.2026 (Netanya, lawyers' route SUG=4, read only):
 *   step 1 סוג פנייה, 2 הזדהות, 3 פרטי הפונה, 4 פרטי הישות,
 *   5 השלמת פרטים, 6 טעינת מסמכים, 7 הצהרה.
 *   Identification options: payer number + property number (no OTP),
 *   mobile SMS code, or email code. This adapter always uses payer number
 *   + property number, so no one-time code is needed.
 *   Steps 3 to 7 render only after a valid payer/property pair, so they are
 *   filled by label (fillByLabel) and every step is screenshotted.
 *
 * Safety: without opts.submit the adapter stops on the declaration step and
 * returns screenshots (dry run). Any unknown required field, OTP prompt or
 * validation error stops the run with status 'manual_required'.
 */

const fs = require('fs');
const path = require('path');

const STEP_TIMEOUT = 25000;

/** Office details that go in the "applicant" step. SMS and payment notices go to the office. */
function applicant() {
  return {
    name: process.env.OFFICE_APPLICANT_NAME || 'דרור מנור, עו"ד',
    id: process.env.OFFICE_APPLICANT_ID || '',
    phone: process.env.OFFICE_PHONE || '0547773789',
    email: process.env.REPLY_TO_EMAIL || 'Dror@Manor.Law',
    role: 'עורך דין / מיופה כוח',
  };
}

/** Label text (regex) -> value from the order. Used on every step. */
function fieldMap(order) {
  const q = order.questionnaire || {};
  const a = applicant();
  return [
    [/מספר משלם/, q.payerNumber || q.arnonaAccount],
    [/מספר נכס/, q.propertyNumber],
    [/שם (פרטי|מלא).*(פונה|מגיש)|^שם הפונה/, a.name],
    [/ת(עודת)?\.? ?ז(הות)?.*(פונה|מגיש)/, a.id],
    [/טלפון|נייד/, a.phone],
    [/דוא"?ל|אימייל|מייל/, a.email],
    [/שם (המוכר|בעל הנכס|הבעלים)/, order.sellerName],
    [/ת(עודת)?\.? ?ז(הות)?.*(מוכר|בעל)/, order.sellerId],
    [/שם (הקונה|הרוכש|המחזיק החדש)/, order.buyerName],
    [/ת(עודת)?\.? ?ז(הות)?.*(קונה|רוכש|מחזיק החדש)/, order.buyerId],
    [/^גוש/, order.block],
    [/^חלקה/, order.parcel],
    [/תת ?-?חלקה/, order.subParcel],
    [/כתובת הנכס|רחוב/, order.propertyAddress],
    [/תאריך (מסירת|העברת) ?(ה)?חזקה|תאריך מסירה/, q.possessionDate],
    [/תאריך (ה)?חוזה|תאריך (ה)?הסכם|תאריך העסקה/, q.contractDate],
    [/סכום|תמורה|שווי העסקה/, q.salePrice],
  ].filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '');
}

/** Which uploaded file goes to which upload slot (by slot label). */
function fileMap(packet) {
  const byType = (t) => packet.docs.filter((d) => d.type === t).map((d) => d.path);
  return [
    [/ייפוי כוח/, [packet.poaPath]],
    [/חוזה|הסכם/, byType('contract')],
    [/נסח/, byType('nesach')],
    [/תעודת זהות|ת\.ז|צילום ת/, byType('id').concat(process.env.OFFICE_ID_COPY_PATH ? [process.env.OFFICE_ID_COPY_PATH] : [])],
    [/ארנונה/, byType('arnona')],
    [/בקשה|מכתב|נוסף|אחר/, [packet.letters.municipality]],
  ].filter(([, list]) => list.length);
}

async function launch() {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch (e) {
    throw new Error('Playwright is not installed on the server');
  }
  const executablePath = process.env.CHROMIUM_PATH || undefined;
  return chromium.launch({ headless: true, executablePath, args: ['--no-sandbox'] });
}

/** Fills every visible empty input whose label matches the map. Returns labels of required fields left empty. */
async function fillByLabel(page, map) {
  return page.evaluate((pairs) => {
    const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
    const labelOf = (e) => ((e.labels && e.labels[0] && e.labels[0].innerText) || e.getAttribute('aria-label') || e.placeholder || '').replace(/\s+/g, ' ').trim();
    const missing = [];
    const filled = [];
    for (const e of document.querySelectorAll('input[type=text],input[type=tel],input[type=email],input[type=number],input[type=date],input:not([type]),textarea')) {
      if (!vis(e) || e.readOnly || e.disabled) continue;
      const l = labelOf(e);
      if (!l) continue;
      const hit = pairs.find(([re]) => new RegExp(re).test(l));
      if (hit && !e.value) {
        let v = String(hit[1]);
        if (e.type === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(v) === false) v = '';
        if (!e.type || e.type !== 'date') {
          const m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
          if (m && /תאריך/.test(l)) v = `${m[3]}/${m[2]}/${m[1]}`;
        }
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e), 'value').set;
        setter.call(e, v);
        e.dispatchEvent(new Event('input', { bubbles: true }));
        e.dispatchEvent(new Event('change', { bubbles: true }));
        e.dispatchEvent(new Event('blur', { bubbles: true }));
        filled.push(l);
      } else if (!e.value && /חובה|\*/.test(l)) {
        missing.push(l);
      }
    }
    return { filled, missing };
  }, map.map(([re, v]) => [re.source, v]));
}

async function clickRadioByLabel(page, labelRe) {
  return page.evaluate((src) => {
    const re = new RegExp(src);
    for (const r of document.querySelectorAll('input[type=radio]')) {
      const l = (r.labels && r.labels[0] && r.labels[0].innerText) || '';
      if (re.test(l) && (r.offsetWidth || r.getClientRects().length)) { r.click(); return true; }
    }
    return false;
  }, labelRe.source);
}

async function attachFiles(page, map) {
  const slots = await page.$$('input[type=file]');
  const attached = [];
  for (const slot of slots) {
    const visible = await slot.evaluate((e) => {
      const box = e.closest('div');
      return !!(box && (box.offsetWidth || box.getClientRects().length));
    });
    if (!visible) continue;
    const label = await slot.evaluate((e) => {
      let p = e.parentElement; let t = '';
      for (let i = 0; i < 5 && p && !t.trim(); i++) { t = p.innerText || ''; p = p.parentElement; }
      return t.replace(/\s+/g, ' ').trim().slice(0, 80);
    });
    const hit = map.find(([re]) => re.test(label));
    if (hit) {
      const files = hit[1].filter((f) => f && fs.existsSync(f));
      if (files.length) { await slot.setInputFiles(files); attached.push({ label, files: files.map((f) => path.basename(f)) }); }
    }
  }
  return attached;
}

async function nextStep(page) {
  const btn = await page.$('input[id^=btnNextStep]:visible, button:has-text("לשלב הבא"):visible, input[value*="הבא"]:visible');
  if (!btn) return false;
  await btn.click();
  await page.waitForTimeout(2500);
  return true;
}

async function pageErrors(page) {
  return page.evaluate(() => [...document.querySelectorAll('.error,.validation-error,[class*=rror]')]
    .filter((e) => e.offsetWidth && e.innerText.trim()).map((e) => e.innerText.trim()).slice(0, 5));
}

/**
 * Runs the form. contact.portalUrl is the authority's CityForms link.
 * Returns { status: 'submitted'|'dry_run'|'manual_required', reason?, reference?, screenshots[] }
 */
async function run(packet, contact, opts = {}) {
  const order = packet.order;
  const q = order.questionnaire || {};
  if (!(q.payerNumber || q.arnonaAccount) || !q.propertyNumber) {
    return { status: 'manual_required', reason: 'חסרים מספר משלם ומספר נכס (מחשבון הארנונה) לזיהוי בטופס' };
  }
  const shotsDir = path.join(path.dirname(packet.poaPath), 'cityforms');
  fs.mkdirSync(shotsDir, { recursive: true });
  const screenshots = [];
  const shot = async (page, name) => {
    const p = path.join(shotsDir, `${String(screenshots.length + 1).padStart(2, '0')}-${name}.png`);
    await page.screenshot({ path: p, fullPage: true });
    screenshots.push(p);
  };

  const browser = await launch();
  const page = await browser.newPage({ locale: 'he-IL' });
  page.setDefaultTimeout(STEP_TIMEOUT);
  try {
    await page.goto(contact.portalUrl, { waitUntil: 'networkidle' });
    await page.waitForTimeout(3000);
    const map = fieldMap(order);
    const files = fileMap(packet);
    const log = [];

    for (let step = 1; step <= 9; step++) {
      const text = await page.evaluate(() => document.body.innerText);
      if (/הקוד שנשלח|קוד אימות/.test(text) && await page.$('#txtPinCode:visible')) {
        await shot(page, 'otp');
        return { status: 'manual_required', reason: 'הטופס ביקש קוד חד פעמי', screenshots, log };
      }
      await clickRadioByLabel(page, /מספר משלם ומספר נכס/);
      await clickRadioByLabel(page, /^\s*לא\s*$/); // "submitted by the payer?" no, by the attorney
      const r = await fillByLabel(page, map);
      const att = await attachFiles(page, files);
      log.push({ step, filled: r.filled, attached: att });
      await shot(page, `step${step}`);

      if (/הצהרה/.test(text) && await page.$('input[type=submit]:visible, button:has-text("שלח"):visible, input[value*="שלח"]:visible')) {
        if (r.missing.length) return { status: 'manual_required', reason: `שדות חובה ללא מיפוי: ${r.missing.join(', ')}`, screenshots, log };
        await page.evaluate(() => document.querySelectorAll('input[type=checkbox]').forEach((c) => { if (c.offsetWidth && !c.checked) c.click(); }));
        if (!opts.submit) { await shot(page, 'ready'); return { status: 'dry_run', screenshots, log }; }
        await page.click('input[type=submit]:visible, button:has-text("שלח"):visible, input[value*="שלח"]:visible');
        await page.waitForTimeout(5000);
        await shot(page, 'confirmation');
        const done = await page.evaluate(() => document.body.innerText);
        const ref = (done.match(/(?:מספר (?:פנייה|בקשה|אסמכתא)[^\d]{0,10})(\d{4,})/) || [])[1] || null;
        return { status: ref || /התקבל|נשלח בהצלחה|תודה/.test(done) ? 'submitted' : 'manual_required', reference: ref, screenshots, log, reason: ref ? undefined : 'לא זוהה אישור קבלה' };
      }

      if (r.missing.length) return { status: 'manual_required', reason: `שדות חובה ללא מיפוי בשלב ${step}: ${r.missing.join(', ')}`, screenshots, log };
      const moved = await nextStep(page);
      if (!moved) return { status: 'manual_required', reason: `לא נמצא כפתור מעבר בשלב ${step}`, screenshots, log };
      const errs = await pageErrors(page);
      if (errs.length) { await shot(page, `error${step}`); return { status: 'manual_required', reason: errs.join(' | '), screenshots, log }; }
    }
    return { status: 'manual_required', reason: 'הטופס ארוך מהצפוי', screenshots, log };
  } catch (e) {
    try { await shot(page, 'exception'); } catch (_) { /* ignore */ }
    return { status: 'manual_required', reason: e.message, screenshots };
  } finally {
    await browser.close();
  }
}

module.exports = { run, fieldMap, fileMap };
