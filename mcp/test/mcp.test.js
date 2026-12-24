// Run: npm run test:mcp  (node:test, separate from the jest suite)
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const data = require('../data');
const service = require('../service');
const { mcpExpressHandler } = require('../http');

function app() {
  const a = express();
  a.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
  a.all('/mcp', mcpExpressHandler());
  return a;
}

/** Parses either a JSON body or a single SSE "data:" event. */
function rpc(res) {
  const t = res.text;
  const line = t.trim().startsWith('{') ? t : t.split('\n').find((l) => l.startsWith('data: ')).slice(6);
  return JSON.parse(line);
}

async function call(name, args) {
  const res = await request(app()).post('/mcp')
    .set('content-type', 'application/json')
    .set('accept', 'application/json, text/event-stream')
    .send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  assert.equal(res.status, 200);
  return rpc(res).result;
}

test('tools/list: three read-only tools with titles', async () => {
  const res = await request(app()).post('/mcp')
    .set('content-type', 'application/json')
    .set('accept', 'application/json, text/event-stream')
    .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  const tools = rpc(res).result.tools;
  assert.deepEqual(tools.map((t) => t.name).sort(), ['find_municipality', 'get_municipality_requirements', 'get_service_quote']);
  for (const t of tools) {
    assert.ok(t.title);
    assert.equal(t.annotations.readOnlyHint, true);
    assert.equal(t.annotations.destructiveHint, false);
    assert.equal(t.inputSchema.additionalProperties, false);
  }
});

test('a city found by alias returns sourced details with source and date', async () => {
  const r = await call('get_municipality_requirements', { municipality: 'תל-אביב' });
  assert.equal(r.structuredContent.found, true);
  assert.equal(r.structuredContent.name, 'תל אביב-יפו');
  assert.equal(r.structuredContent.has_sourced_details, true);
  assert.match(r.structuredContent.source_url, /^https:\/\//);
  assert.ok(r.structuredContent.checked_on);
});

test('an unchecked authority gets no details', () => {
  const a = data.all().find((x) => !data.hasSourcedDetails(x));
  const f = data.publicFacts(a);
  assert.equal(f.has_sourced_details, false);
  assert.equal(f.details, undefined);
  assert.equal(f.source_url, undefined);
});

test('internal fields are never exposed', () => {
  for (const a of data.all()) {
    const s = JSON.stringify(data.publicFacts(a));
    assert.ok(!/portalHint|emailCandidates|"email"|adapter|"scan"/.test(s), a.name);
  }
});

test('unknown municipality returns suggestions, not an error', async () => {
  const r = await call('get_municipality_requirements', { municipality: 'חיפ' });
  assert.equal(r.structuredContent.found, false);
  assert.ok(Array.isArray(r.structuredContent.suggestions));
});

test('personal-looking input is refused', async () => {
  for (const bad of ['123456789', 'a@b.co', 'https://x.example']) {
    const r = await call('find_municipality', { query: bad });
    assert.equal(r.isError, true, bad);
  }
});

test('extra fields are refused by the strict schema', async () => {
  const r = await call('get_service_quote', { name: 'ישראל ישראלי' });
  assert.equal(r.isError, true);
});

test('quote: 199 ILS with VAT, from the site terms', async () => {
  const r = await call('get_service_quote', {});
  assert.equal(r.structuredContent.price_ils, 199);
  assert.equal(r.structuredContent.vat_included, true);
  assert.equal(service.quote().price_ils, 199);
});

test('a browser page from another site is refused', async () => {
  const res = await request(app()).post('/mcp')
    .set('content-type', 'application/json')
    .set('accept', 'application/json, text/event-stream')
    .set('origin', 'https://evil.example')
    .send({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  assert.equal(res.status, 403);
});
