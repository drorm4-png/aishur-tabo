// Run: npm run test:mcp
const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const request = require('supertest');
const data = require('../data');
const pages = require('../../seo/city-pages');

test('off by default: no routes and no sitemap entries', async () => {
  const a = express();
  assert.equal(pages.register(a, {}), false);
  assert.deepEqual(pages.sitemapPaths({}), []);
  const res = await request(a).get(pages.BASE_PATH);
  assert.equal(res.status, 404);
});

test('on: index and every city page answer, RTL Hebrew', async () => {
  const a = express();
  assert.equal(pages.register(a, { CITY_PAGES_ENABLED: '1' }), true);
  const idx = await request(a).get(pages.BASE_PATH);
  assert.equal(idx.status, 200);
  for (const au of data.all()) {
    const res = await request(a).get(pages.pathOf(au));
    assert.equal(res.status, 200, au.name);
    assert.match(res.text, /<html lang="he" dir="rtl">/);
  }
  assert.equal(pages.sitemapPaths({ CITY_PAGES_ENABLED: '1' }).length, data.all().length + 1);
});

test('titles and descriptions are unique per city', () => {
  const titles = new Set(data.all().map(pages.titleOf));
  const descs = new Set(data.all().map(pages.descriptionOf));
  assert.equal(titles.size, data.all().length);
  assert.equal(descs.size, data.all().length);
});

test('FAQ structured data is valid JSON with questions', () => {
  for (const au of data.all()) {
    const html = pages.renderCityPage(au);
    const m = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    const ld = JSON.parse(m[1]);
    assert.equal(ld['@type'], 'FAQPage');
    assert.ok(ld.mainEntity.length >= 4);
  }
});

test('unchecked cities stay generic: no fee, no source link', () => {
  const au = data.all().find((x) => !data.hasSourcedDetails(x) && x.municipality.fee === undefined);
  const html = pages.renderCityPage(au);
  assert.ok(!html.includes('אגרה:'));
  assert.ok(!html.includes('אתר הרשות</a>'));
});

test('checked cities show the source and the check date', () => {
  const au = data.all().find((x) => data.hasSourcedDetails(x));
  const html = pages.renderCityPage(au);
  assert.ok(html.includes(au.municipality.source.replace(/&/g, '&amp;')));
  assert.ok(html.includes(au.municipality.checked));
});
