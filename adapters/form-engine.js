/**
 * Form engine - אישורטאבו / DML
 * ------------------------------------------------------------------
 * One Playwright engine for every municipal form provider. Each provider
 * has a profile (adapters/profiles.js): how to move between steps, how to
 * send, and how labels map to the order data. Fields are found by their
 * visible Hebrew label, never by fixed ids, so the same profile works for
 * every authority that uses the provider.
 *
 * Safety rules (all providers):
 *  1. Without opts.submit the run stops on the last step, before sending
 *     (status 'dry_run'), with a screenshot of every step.
 *  2. Any required field left empty, one-time code prompt, login wall or
 *     validation error stops the run with status 'manual_required'.
 *  3. Nothing is ever sent unless every required visible field is filled.
 */

const fs = require('fs');
const path = require('path');

const STEP_TIMEOUT = 25000;

async function launch() {
  let chromium;
  try { ({ chromium } = require('playwright')); } catch (e) { throw new Error('Playwright is not installed on the server'); }
  return chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined, args: ['--no-sandbox'] });
}

/** Browser side: fill text, select and radio fields by label. Runs inside the page. */
function browserFill(rules) {
  const vis = (e) => !!(e.offsetWidth || e.offsetHeight || e.getClientRects().length);
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').replace(/שדה חובה/g, '').trim();
  const labelOf = (e) => {
    let l = (e.labels && e.labels[0] && e.labels[0].innerText) || e.getAttribute('aria-label') || e.placeholder || '';
    if (!l.trim()) {
      const box = e.closest('.gfield, .form-group, .field, li, .row, div');
      const lb = box && box.querySelector('label, legend, .gfield_label');
      l = lb ? lb.innerText : '';
    }
    return clean(l);
  };
  const groupLabel = (e) => {
    const box = e.closest('fieldset, .gfield, .form-group, .field, li');
    const lb = box && box.querySelector('legend, .gfield_label, label');
    return clean(lb ? lb.innerText : '');
  };
  const isRequired = (e, l) => e.required || e.getAttribute('aria-required') === 'true' || /\(חובה\)|\*/.test(l);
  const setVal = (e, v) => {
    const proto = Object.getPrototypeOf(e);
    const d = Object.getOwnPropertyDescriptor(proto, 'value');
    if (d && d.set) d.set.call(e, v); else e.value = v;
    for (const t of ['input', 'change', 'blur']) e.dispatchEvent(new Event(t, { bubbles: true }));
  };
  const toInputDate = (v, type) => {
    const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return String(v);
    return type === 'date' ? String(v) : `${m[3]}/${m[2]}/${m[1]}`;
  };

  const filled = [];
  const missing = [];
  const used = new Set();

  // text-like inputs and textareas
  for (const e of document.querySelectorAll('input[type=text],input[type=tel],input[type=email],input[type=number],input[type=date],input:not([type]),textarea')) {
    if (!vis(e) || e.readOnly || e.disabled) continue;
    const l = labelOf(e);
    if (!l) continue;
    const rule = rules.find((r) => r.kind !== 'select' && r.kind !== 'radio' && new RegExp(r.label).test(l) && !(r.notLabel && new RegExp(r.notLabel).test(l)));
    if (rule && !e.value && rule.value !== '') {
      let v = /תאריך|מועד/.test(l) || e.type === 'date' ? toInputDate(rule.value, e.type) : String(rule.value);
      if (e.type === 'number') v = v.replace(/[^\d.]/g, '');
      setVal(e, v);
      filled.push(l);
    } else if (!e.value && isRequired(e, l)) missing.push(l);
  }

  // selects: choose the option whose text matches the rule value
  for (const s of document.querySelectorAll('select')) {
    if (!vis(s) || s.disabled) continue;
    const l = labelOf(s);
    const rule = rules.find((r) => (r.kind === 'select' || !r.kind) && new RegExp(r.label).test(l));
    const hasValue = s.selectedIndex > 0 && s.value;
    if (rule && !hasValue) {
      const want = new RegExp(rule.option || String(rule.value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      const opt = [...s.options].find((o) => want.test(o.text.trim()));
      if (opt) { s.value = opt.value; for (const t of ['input', 'change']) s.dispatchEvent(new Event(t, { bubbles: true })); filled.push(l); continue; }
    }
    if (!hasValue && isRequired(s, l)) missing.push(l);
  }

  // radios: within a group whose question matches, click the option whose label matches
  for (const r of rules.filter((x) => x.kind === 'radio')) {
    for (const e of document.querySelectorAll('input[type=radio]')) {
      if (!vis(e) || used.has(e.name + r.label)) continue;
      const q = groupLabel(e);
      const own = clean((e.labels && e.labels[0] && e.labels[0].innerText) || (e.parentElement && e.parentElement.innerText));
      if ((r.group ? new RegExp(r.group).test(q) : true) && new RegExp(r.label).test(own)) {
        if (!e.checked) e.click();
        used.add(e.name + r.label);
        filled.push(`${q} > ${own}`);
      }
    }
  }
  return { filled, missing };
}

async function attachFiles(page, fileRules) {
  const attached = [];
  for (const slot of await page.$$('input[type=file]')) {
    const info = await slot.evaluate((e) => {
      const box = e.closest('.gfield, .form-group, .field, li, div');
      const visible = !!(box && (box.offsetWidth || box.getClientRects().length));
      let t = (e.labels && e.labels[0] && e.labels[0].innerText) || '';
      let p = e.parentElement;
      for (let i = 0; i < 4 && p && !t.trim(); i++) { t = p.innerText || ''; p = p.parentElement; }
      return { visible, label: t.replace(/\s+/g, ' ').trim().slice(0, 90) };
    });
    if (!info.visible) continue;
    const hit = fileRules.find(([re]) => re.test(info.label));
    if (!hit) continue;
    const files = hit[1].filter((f) => f && fs.existsSync(f));
    if (!files.length) continue;
    try {
      await slot.setInputFiles(await slot.evaluate((e) => e.multiple) ? files : files[0]);
      attached.push({ label: info.label, files: files.map((f) => path.basename(f)) });
      await page.waitForTimeout(1200);
    } catch (e) { /* upload widget refused, left to the missing check */ }
  }
  return attached;
}

async function firstVisible(page, selectors) {
  for (const s of selectors) {
    const h = await page.$(`${s} >> visible=true`).catch(() => null);
    if (h) return h;
  }
  return null;
}

/**
 * profile: from profiles.js
 * packet:  from authority-dispatch buildPacket()
 * contact: { portalUrl }
 */
async function run(profile, packet, contact, opts = {}) {
  const pre = profile.precheck ? profile.precheck(packet, contact) : null;
  if (pre) return { status: 'manual_required', reason: pre };

  const dir = path.join(path.dirname(packet.poaPath), profile.name);
  fs.mkdirSync(dir, { recursive: true });
  const screenshots = [];
  const log = [];
  const browser = await launch();
  const page = await browser.newPage({ locale: 'he-IL' });
  page.setDefaultTimeout(STEP_TIMEOUT);
  const shot = async (name) => {
    const p = path.join(dir, `${String(screenshots.length + 1).padStart(2, '0')}-${name}.png`);
    await page.screenshot({ path: p, fullPage: true }).catch(() => {});
    screenshots.push(p);
  };
  const stop = async (reason) => { await shot('stopped'); return { status: 'manual_required', reason, screenshots, log }; };

  try {
    await page.goto(contact.portalUrl, { waitUntil: 'networkidle' });
    await page.waitForTimeout(profile.loadWait || 3000);
    // Never fill a page that is not a land registry (טאבו) form, e.g. a general payment gateway
    const firstText = await page.evaluate(() => `${document.title} ${document.body.innerText}`);
    if (!(profile.expectText || /טאבו|רשם המקרקעין|לשכת רישום/).test(firstText)) return stop('הדף שנפתח אינו טופס אישור לטאבו');
    const rules = profile.rules(packet.order).filter((r) => r.kind === 'radio' || (r.kind === 'select' && r.option) || (r.value !== undefined && r.value !== null && String(r.value).trim() !== ''))
      .map((r) => ({ ...r, label: r.label.source || r.label, notLabel: r.notLabel && (r.notLabel.source || r.notLabel), group: r.group && (r.group.source || r.group), option: r.option && (r.option.source || r.option) }));
    const fileRules = profile.files(packet);

    for (let step = 1; step <= (profile.maxSteps || 10); step++) {
      const text = await page.evaluate(() => document.body.innerText);
      if (profile.loginWall && profile.loginWall.test(text) && !(await page.$('input[type=file]'))) return stop('הטופס דורש כניסה לחשבון משתמש באתר הספק');
      if (/הקוד שנשלח|קוד אימות|קוד חד.?פעמי/.test(text) && await firstVisible(page, ['#txtPinCode', 'input[name*=otp i]', 'input[autocomplete=one-time-code]'])) return stop('הטופס ביקש קוד חד פעמי');
      if (profile.beforeStep) await profile.beforeStep(page, step);

      // multi page forms: keep only the rules of the page that is open (seller / buyer)
      let stepRules = rules;
      if (profile.pageOf) {
        const pageText = await page.evaluate((sel) => {
          const v = [...document.querySelectorAll(sel)].find((e) => e.offsetWidth || e.getClientRects().length);
          return v ? v.innerText : document.body.innerText;
        }, profile.pageSelector || 'body');
        const which = profile.pageOf(pageText);
        stepRules = rules.filter((x) => !x.page || x.page === which);
      }
      // two passes: some fields appear only after a radio or select is chosen
      let r = await page.evaluate(browserFill, stepRules);
      await page.waitForTimeout(600);
      const r2 = await page.evaluate(browserFill, stepRules);
      r = { filled: [...new Set([...r.filled, ...r2.filled])], missing: r2.missing };
      const att = await attachFiles(page, fileRules);
      log.push({ step, filled: r.filled, attached: att, missing: r.missing });
      await shot(`step${step}`);

      const send = await firstVisible(page, profile.submit);
      const next = await firstVisible(page, profile.next);
      const isLast = send && (!next || profile.lastStepText.test(text));

      if (r.missing.length) return stop(`שדות חובה שלא מולאו בשלב ${step}: ${r.missing.join(', ')}`);

      if (isLast) {
        if (profile.declarations) await page.evaluate(() => document.querySelectorAll('input[type=checkbox]').forEach((c) => { if ((c.offsetWidth || c.getClientRects().length) && !c.checked) c.click(); }));
        await shot('ready');
        if (!opts.submit) return { status: 'dry_run', screenshots, log };
        await send.click();
        await page.waitForTimeout(6000);
        await shot('confirmation');
        const done = await page.evaluate(() => document.body.innerText);
        const ref = (done.match(/(?:מספר|מס['׳]?)\s*(?:פנייה|הפנייה|בקשה|הבקשה|אסמכתא|אסמכתה)[^\d]{0,12}(\d{3,})/) || [])[1] || null;
        const ok = ref || profile.successText.test(done);
        return { status: ok ? 'submitted' : 'manual_required', reference: ref, reason: ok ? undefined : 'לא זוהה אישור קבלה אחרי השליחה', screenshots, log };
      }

      if (!next) return stop(`לא נמצא כפתור מעבר בשלב ${step}`);
      const before = await page.evaluate(() => document.body.innerText);
      await next.click();
      await page.waitForTimeout(profile.stepWait || 2500);
      if (before === await page.evaluate(() => document.body.innerText)) return stop(`הטופס לא התקדם אחרי שלב ${step}, כנראה שדה שלא מולא כראוי`);
      const errs = await page.evaluate((sel) => [...document.querySelectorAll(sel)]
        .filter((e) => (e.offsetWidth || e.getClientRects().length) && e.innerText.trim()).map((e) => e.innerText.trim()).slice(0, 4), profile.errorSelector);
      if (errs.length) return stop(errs.join(' | '));
    }
    return stop('הטופס ארוך מהצפוי');
  } catch (e) {
    return stop(e.message);
  } finally {
    await browser.close();
  }
}

module.exports = { run, browserFill };
