// Public facts about local authorities, for the MCP server and the city pages.
//
// Source: authorities.json only (the sourced directory). municipalities.js is
// not used here: its portal URLs, fees and day counts are not sourced.
//
// A city's own details (documents, fee, turnaround, notes, official links) are
// shown only when the record has an official source URL and the record says it
// was checked on the authority's own site. Everything else stays generic, so
// nothing unchecked is presented as fact. Internal fields (email, portalHint,
// emailCandidates, adapter, scan) are never exposed.

const raw = require('../authorities.json');

const TYPE_HE = {
  city: 'עירייה',
  local_council: 'מועצה מקומית',
  regional_council: 'מועצה אזורית',
};

const CHANNEL_HE = {
  portal: 'טופס מקוון באתר הרשות',
  email: 'פנייה בדואר אלקטרוני',
};

const SOURCED_STATUS = /^(נבדק באתר הרשות|טופס טאבו נפתח ונבדק)/;

/** Lower noise for matching: no geresh/gershayim/quotes, one space for dashes and spaces. */
function norm(s) {
  return String(s || '')
    .normalize('NFC')
    .replace(/["'\u05F3\u05F4\u2018\u2019\u201C\u201D]/g, '')
    .replace(/[\s\-\u2010-\u2015\u05BE]+/g, ' ')
    .trim();
}

function all() {
  return raw.authorities;
}

function hasSourcedDetails(a) {
  const m = (a && a.municipality) || {};
  if (!m.source || !/^https:\/\//.test(m.source)) return false;
  return !m.sourceStatus || SOURCED_STATUS.test(m.sourceStatus);
}

function namesOf(a) {
  return [a.name, ...(a.aliases || [])];
}

function findAuthority(query) {
  const q = norm(query);
  if (!q) return null;
  return all().find((a) => namesOf(a).some((n) => norm(n) === q)) || null;
}

function searchAuthorities(query, limit = 10) {
  const q = norm(query);
  if (!q) return [];
  const exact = [];
  const partial = [];
  for (const a of all()) {
    const names = namesOf(a).map(norm);
    if (names.includes(q)) exact.push(a);
    else if (names.some((n) => n.includes(q) || q.includes(n))) partial.push(a);
  }
  return [...exact, ...partial].slice(0, limit);
}

/** URL path segment for a city page: the Hebrew name, dashes for spaces, no quotes. */
function slugOf(a) {
  return norm(a.name).replace(/ /g, '-');
}

function findBySlug(slug) {
  let s;
  try { s = decodeURIComponent(String(slug || '')); } catch { return null; }
  return all().find((a) => slugOf(a) === s) || null;
}

/** Only the fields that may be shown to the public. */
function publicFacts(a) {
  const m = a.municipality || {};
  const sourced = hasSourcedDetails(a);
  const facts = {
    name: a.name,
    type: a.type,
    type_he: TYPE_HE[a.type] || 'רשות מקומית',
    has_sourced_details: sourced,
  };
  if (!sourced) {
    facts.note_he = 'עדיין אין לנו פרטים שנבדקו באתר הרשות הזו. הדרישות והאגרות משתנות בין רשויות, והמחייב הוא מה שהרשות מפרסמת.';
    return facts;
  }
  const details = {};
  if (CHANNEL_HE[m.channel]) details.channel_he = CHANNEL_HE[m.channel];
  if (m.channel === 'portal' && /^https:\/\//.test(m.portalUrl || '')) details.portal_url = m.portalUrl;
  if (m.requiredDocs) details.required_docs_he = m.requiredDocs;
  if (m.fee) details.fee_he = m.fee;
  if (m.turnaround) details.turnaround_he = m.turnaround;
  if (m.poaAccepted) details.poa_accepted_he = m.poaAccepted;
  if (m.altChannels) details.other_channels_he = m.altChannels;
  if (m.notes) details.notes_he = m.notes;
  facts.details = details;
  facts.source_url = m.source;
  if (m.infoUrl && /^https:\/\//.test(m.infoUrl)) facts.info_url = m.infoUrl;
  if (m.checked) facts.checked_on = m.checked;
  facts.note_he = 'הפרטים נאספו מאתר הרשות בתאריך הבדיקה ועשויים להשתנות. המחייב הוא מה שהרשות מפרסמת בפועל.';
  return facts;
}

module.exports = {
  all, norm, findAuthority, searchAuthorities, hasSourcedDetails, publicFacts, slugOf, findBySlug, TYPE_HE,
};
