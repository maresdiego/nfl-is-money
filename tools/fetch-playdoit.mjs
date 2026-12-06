import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = 'https://sb2frontend-altenar2.biahosted.com/api/widget/';
const PARAMS = 'culture=es-ES&timezoneOffset=360&integration=playdoit2&deviceType=1&numFormat=en-GB&countryCode=MX';
const HEADERS = {
  'User-Agent': 'Mozilla/5.0',
  Origin: 'https://www.playdoit.mx',
  Referer: 'https://www.playdoit.mx/',
  Accept: 'application/json',
};

async function getJson(url) {
  const routes = [
    `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    `https://test.cors.workers.dev/?${url}`,
    `https://api.cors.lol/?url=${encodeURIComponent(url)}`,
    url,
  ];
  let lastError;
  for (let round = 0; round < 3; round += 1) {
    for (const route of routes) {
      try {
        const res = await fetch(route, {
          headers: HEADERS,
          signal: AbortSignal.timeout(30000),
        });
        if (!res.ok) throw new Error(`${res.status} ${route}`);
        return await res.json();
      } catch (error) {
        lastError = error;
      }
    }
    if (round < 2) await new Promise((resolve) => { setTimeout(resolve, 5000 * (round + 1)); });
  }
  throw lastError;
}

function pick(obj, keys) {
  const out = {};
  for (const key of keys) if (obj && obj[key] !== undefined) out[key] = obj[key];
  return out;
}

function trimMarket(m) {
  return pick(m, [
    'id', 'typeId', 'name', 'shortName', 'childName', 'competitorId', 'sv',
    'childMarketIds', 'desktopOddIds', 'oddIds',
  ]);
}

function trimOdd(o) {
  return pick(o, ['id', 'typeId', 'price', 'oddStatus', 'sv', 'name', 'competitorId']);
}

function trimCompetitor(c) {
  return pick(c, ['id', 'abbreviation', 'name']);
}

function trimEvents(d) {
  return {
    fetchedAt: new Date().toISOString(),
    competitors: (d.competitors || []).map(trimCompetitor),
    markets: (d.markets || []).map(trimMarket),
    odds: (d.odds || []).filter((o) => o.oddStatus == null || o.oddStatus === 0).map(trimOdd),
    events: (d.events || []).map((e) => pick(e, [
      'id', 'name', 'startDate', 'competitorIds', 'marketIds', 'sportId', 'champId', 'status',
    ])),
  };
}

function trimDetail(d) {
  const groupKeys = ['id', 'name', 'marketIds', 'childMarketGroupIds'];
  return {
    fetchedAt: new Date().toISOString(),
    id: d.id,
    name: d.name,
    competitors: (d.competitors || []).map(trimCompetitor),
    marketGroups: (d.marketGroups || []).map((g) => pick(g, groupKeys)),
    childMarketGroups: (d.childMarketGroups || []).map((g) => pick(g, groupKeys)),
    markets: (d.markets || []).map(trimMarket),
    childMarkets: (d.childMarkets || []).map(trimMarket),
    odds: (d.odds || []).filter((o) => o.oddStatus == null || o.oddStatus === 0).map(trimOdd),
  };
}

async function writeJson(file, data) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, `${JSON.stringify(data)}\n`, 'utf8');
}

const eventsRaw = await getJson(`${BASE}GetEvents?${PARAMS}&eventCount=0&sportId=0&champIds=3281`);
const events = trimEvents(eventsRaw);
if (!events.events.length) throw new Error('PlayDoIt no devolvió eventos NFL');

await rm('playdoit/details', { recursive: true, force: true });
await mkdir('playdoit/details', { recursive: true });
await writeJson('playdoit/events.json', events);

let ok = 0;
const failures = [];
const queue = [...events.events];
async function worker() {
  while (queue.length) {
    const event = queue.shift();
    try {
      const detailRaw = await getJson(
        `${BASE}GetEventDetails?${PARAMS}&eventId=${encodeURIComponent(event.id)}&showNonBoosts=false`,
      );
      const detail = trimDetail(detailRaw);
      if (!detail.markets.length || !detail.odds.length) throw new Error('detalle vacío');
      await writeJson(`playdoit/details/${event.id}.json`, detail);
      ok += 1;
    } catch (error) {
      failures.push(`${event.id}: ${error.message}`);
    }
  }
}

await Promise.all([worker(), worker(), worker(), worker()]);
console.log(`PlayDoIt NFL: ${events.events.length} eventos, ${ok} detalles`);
if (failures.length) console.warn(`Fallaron: ${failures.join('; ')}`);
if (ok < Math.ceil(events.events.length / 2)) {
  throw new Error('Demasiados detalles de PlayDoIt fallaron; no se publica snapshot parcial');
}
