// =============================================================================
// probe-page.js — diagnostyka strony produktu nowego sklepu
//
// Pokazuje, SKĄD w HTML-u można odczytać rozmiary i stany magazynowe: dane Schema.org (LD+JSON),
// skrypty z danymi (JSON), elementy z "size" w atrybutach oraz miejsca, w których występują
// rozmiary widoczne na stronie. Na tej podstawie pisze się parser nowego sklepu.
//
// Użycie:
//   npm run probe -- <URL | plik.html> ["rozmiar1,rozmiar2"]
//   np. npm run probe -- "https://jdsports.pl/..." "36 2/3,37 1/3"
//
// Drugi argument: rozmiary widoczne na stronie produktu (oddzielone przecinkami).
// Można też uruchomić workflow „🔎 Diagnostyka strony produktu” w GitHub Actions
// (pobiera stronę tym samym klientem co scraper, z adresu IP GitHub Actions).
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';
import { realpathSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import * as cheerio from 'cheerio';
import { Impit } from 'impit';
import { createCookieJar, detectBotBlock } from '../src/scraper.js';

const OUTPUT_DIR = 'probe-output';
const MAX_ATTEMPTS = 3;
const BROWSER_PROFILES = ['chrome', 'firefox'];
const TRACKING_PARAM = /^(utm_.+|gclid|gbraid|wbraid|fbclid|msclkid|_gl|_ga|mc_cid|mc_eid)$/i;
const DATA_MARKERS = ['sizes', 'stock', 'variants', 'availab', '__NEXT_DATA__', 'dataObject', 'productData', 'window.__', 'dataLayer', 'sku'];
const SKIPPED_TAGS = new Set(['script', 'style', 'meta', 'link', 'svg', 'path', 'noscript']);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const collapse = (text) => String(text ?? '').replace(/[\s ]+/g, ' ').trim();

function clip(text, max) {
  const t = collapse(text);
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

/** Usuwa parametry śledzące (gclid, _gl, utm_* …) z adresu. */
export function stripTracking(rawUrl) {
  const url = new URL(rawUrl);
  for (const key of [...url.searchParams.keys()]) {
    if (TRACKING_PARAM.test(key)) url.searchParams.delete(key);
  }
  url.hash = '';
  return url.href;
}

// ── Analiza HTML ─────────────────────────────────────────────────────────────

function flattenLd($) {
  const nodes = [];
  const collect = (item) => {
    if (Array.isArray(item)) item.forEach(collect);
    else if (item && typeof item === 'object') {
      if (Array.isArray(item['@graph'])) collect(item['@graph']);
      nodes.push(item);
    }
  };
  let invalid = 0;
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      collect(JSON.parse($(el).html()));
    } catch {
      invalid++;
    }
  });
  return { nodes, invalid };
}

function describeLdNode(node) {
  const types = [].concat(node['@type'] ?? []).join('/') || '(brak @type)';
  const lines = [`• ${types} — klucze: ${Object.keys(node).slice(0, 15).join(', ')}`];
  if (!/Product/i.test(types)) return lines;

  const offers = node.offers == null ? [] : [].concat(node.offers);
  if (offers.length > 0) {
    const availability = {};
    for (const offer of offers) {
      const key = String(offer?.availability ?? offer?.['@type'] ?? '?').replace(/^https?:\/\/schema\.org\//, '');
      availability[key] = (availability[key] ?? 0) + 1;
    }
    lines.push(`   offers: ${offers.length} szt., availability: ${JSON.stringify(availability)}`);
    lines.push(`   pierwsza oferta: ${clip(JSON.stringify(offers[0]), 320)}`);
  }
  if (Array.isArray(node.hasVariant)) {
    lines.push(`   hasVariant: ${node.hasVariant.length} szt., pierwszy: ${clip(JSON.stringify(node.hasVariant[0]), 320)}`);
  }
  return lines;
}

function dataScripts($) {
  const found = [];
  $('script').each((_, el) => {
    if ($(el).attr('src') || $(el).attr('type') === 'application/ld+json') return;
    const content = $(el).html() ?? '';
    if (content.length < 200) return;
    const markers = DATA_MARKERS.filter((m) => content.includes(m));
    if (markers.length === 0) return;
    found.push({ id: $(el).attr('id') || '-', type: $(el).attr('type') || 'js', length: content.length, markers, head: clip(content, 150) });
  });
  return found.sort((a, b) => b.markers.length - a.markers.length || b.length - a.length).slice(0, 12);
}

function sizeElements($) {
  const groups = new Map();
  $('*').each((_, el) => {
    if (!el.attribs || SKIPPED_TAGS.has(el.name)) return;
    const attrText = Object.entries(el.attribs).map(([k, v]) => `${k}=${v}`).join(' ');
    if (!/size|rozmiar/i.test(attrText)) return;

    const classes = (el.attribs.class || '').split(/\s+/).filter(Boolean).slice(0, 3).join('.');
    const attrs = Object.keys(el.attribs).filter((k) => k !== 'class').slice(0, 6).join(',');
    const signature = `${el.name}${classes ? `.${classes}` : ''}[${attrs}]`;
    const group = groups.get(signature) ?? { count: 0, example: clip($.html(el), 300) };
    group.count++;
    groups.set(signature, group);
  });
  return [...groups.entries()].sort((a, b) => b[1].count - a[1].count).slice(0, 12);
}

function tokenVariants(token) {
  const t = token.trim();
  return [...new Set([
    t,
    t.replace(/ /g, ' '),
    t.replace(/ /g, '&nbsp;'),
    t.replace(/\//g, '\\/'),
    t.replace(/\//g, '&#x2F;'),
    t.replace(/\//g, '&#47;'),
  ])];
}

function tokenContexts(html, token, { max = 2, radius = 160 } = {}) {
  const results = [];
  for (const variant of tokenVariants(token)) {
    const total = html.split(variant).length - 1;
    if (total === 0) continue;
    const hits = [];
    let pos = 0;
    while (hits.length < max && (pos = html.indexOf(variant, pos)) !== -1) {
      hits.push(clip(html.slice(Math.max(0, pos - radius), pos + variant.length + radius), radius * 2 + variant.length + 8));
      pos += variant.length;
    }
    results.push({ variant, total, hits });
  }
  return results;
}

/** Adresy w HTML wyglądające na endpointy API (gdy dane są doładowywane skryptem). */
function apiUrls(html) {
  const found = new Set();
  const re = /https?:(?:\\?\/){2}[^"'\s<>]+/g;
  for (const raw of html.match(re) ?? []) {
    const url = raw.replace(/\\\//g, '/').replace(/\\+$/, '');
    if (/schema\.org|w3\.org/i.test(url)) continue;
    if (/(\/api\/|stock|size|variant|availab|product)/i.test(url) && !/\.(png|jpe?g|webp|gif|svg|css|woff2?|ico)(\?|$)/i.test(url)) found.add(url);
  }
  return [...found].slice(0, 15);
}

/**
 * Analizuje HTML strony produktu i zwraca raport jako listę linii.
 * @param {string} html
 * @param {string[]} [tokens] rozmiary widoczne na stronie
 * @returns {string[]}
 */
export function analyzeHtml(html, tokens = []) {
  const $ = cheerio.load(html);
  const out = [];
  const section = (title) => out.push('', `=== ${title} ===`);

  section('STRONA');
  out.push(`title: ${collapse($('title').first().text()) || '(brak)'}`);
  out.push(`og:title: ${$('meta[property="og:title"]').attr('content') || '(brak)'}`);
  out.push(`og:image: ${$('meta[property="og:image"]').attr('content') || '(brak)'}`);
  out.push(`długość HTML: ${html.length} znaków`);

  section('LD+JSON (Schema.org)');
  const { nodes, invalid } = flattenLd($);
  if (nodes.length === 0) out.push(`brak bloków LD+JSON${invalid ? ` (nieczytelnych: ${invalid})` : ''}`);
  for (const node of nodes) out.push(...describeLdNode(node));

  section('SKRYPTY Z DANYMI (zawierają: sizes/stock/variants/availab/…)');
  const scripts = dataScripts($);
  if (scripts.length === 0) out.push('brak');
  for (const s of scripts) out.push(`• id=${s.id} type=${s.type} długość=${s.length} markery=[${s.markers.join(',')}]`, `   ${s.head}`);

  section('ELEMENTY Z "size"/"rozmiar" W ATRYBUTACH (liczba × sygnatura)');
  const elements = sizeElements($);
  if (elements.length === 0) out.push('brak');
  for (const [signature, group] of elements) out.push(`• ${group.count}× ${signature}`, `   np. ${group.example}`);

  if (tokens.length > 0) {
    section('WYSTĄPIENIA ROZMIARÓW W HTML');
    for (const token of tokens) {
      const results = tokenContexts(html, token);
      if (results.length === 0) {
        out.push(`• "${token}": nie znaleziono w HTML (może być doładowywany skryptem po stronie przeglądarki)`);
        continue;
      }
      for (const result of results) {
        out.push(`• "${token}" jako ${JSON.stringify(result.variant)}: ${result.total}×`);
        result.hits.forEach((hit, i) => out.push(`   [${i + 1}] ${hit}`));
      }
    }
  }

  section('ADRESY W HTML wyglądające na API (api/stock/size/variant/product)');
  const urls = apiUrls(html);
  if (urls.length === 0) out.push('brak');
  for (const url of urls) out.push(`• ${clip(url, 200)}`);

  return out;
}

// ── Pobieranie ───────────────────────────────────────────────────────────────

async function fetchPage(url) {
  const origin = new URL(url).origin;
  const headers = { 'Accept-Language': 'pl-PL,pl;q=0.9,en-US;q=0.8,en;q=0.7', Referer: `${origin}/` };
  let lastError = '';
  let lastHtml = '';

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    const profile = BROWSER_PROFILES[(attempt - 1) % BROWSER_PROFILES.length];
    try {
      const impit = new Impit({ browser: profile, cookieJar: createCookieJar(), timeout: 30_000, followRedirects: true });
      if (attempt > 1) {
        try { await impit.fetch(`${origin}/`, { headers: { 'Accept-Language': headers['Accept-Language'] } }); } catch { /* best effort */ }
      }
      const response = await impit.fetch(url, { headers });
      const html = await response.text();
      const reason = detectBotBlock(response.status, html);
      console.log(`Próba ${attempt}/${MAX_ATTEMPTS} (${profile}): HTTP ${response.status}, ${html.length} znaków${reason ? `, BLOKADA: ${reason}` : ''}`);
      if (!reason && response.ok) return { ok: true, html };
      lastError = reason || `HTTP ${response.status}`;
      lastHtml = html;
    } catch (err) {
      lastError = err.message;
      console.log(`Próba ${attempt}/${MAX_ATTEMPTS} (${profile}): błąd ${err.message}`);
    }
    if (attempt < MAX_ATTEMPTS) await sleep(1500 + Math.random() * 2000);
  }
  return { ok: false, error: lastError, html: lastHtml };
}

async function main() {
  const [, , target, tokensArg = ''] = process.argv;
  if (!target) {
    console.error('Użycie: npm run probe -- <URL | plik.html> ["rozmiar1,rozmiar2"]');
    process.exit(1);
  }
  const tokens = tokensArg.split(',').map((t) => t.trim()).filter(Boolean);

  let html;
  if (fs.existsSync(target)) {
    console.log(`Plik: ${target}`);
    html = fs.readFileSync(target, 'utf8');
  } else {
    let url;
    try {
      url = stripTracking(target);
    } catch {
      console.error(`Nieprawidłowy adres URL: ${target}`);
      process.exit(1);
    }
    if (!url.startsWith('https://')) {
      console.error('Adres musi zaczynać się od https://');
      process.exit(1);
    }
    console.log(`URL: ${url}`);
    const result = await fetchPage(url);
    if (!result.ok) {
      console.log(`\nNie udało się pobrać strony: ${result.error}`);
      if (result.html) {
        const title = collapse(cheerio.load(result.html)('title').first().text());
        console.log(`Tytuł strony zwróconej przez sklep: ${title || '(brak)'}`);
      }
      process.exitCode = 1;
      return;
    }
    html = result.html;
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
    fs.writeFileSync(path.join(OUTPUT_DIR, 'page.html'), html, 'utf8');
  }

  for (const line of analyzeHtml(html, tokens)) console.log(line);
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isMain) main();
