const USER_AGENT = 'EduTrackPro/3.2 (Higher Education Tracking Project)';
const CACHE_TTL_MS = 15 * 60 * 1000;
const searchCache = new Map();

const EDU_KEYWORDS = /(university|college|polytechnic|institute of|technical institute|medical school|business school|engineering college|degree college|higher education|academy|iit|nit|iiit|vidyapeeth)/i;
const EXCLUDE_DESC = /\b(town|township|municipality|borough|village|city in|county in|suburb|publisher|publishing|society|mycological|battery|software|protocol|disease|journal)\b/i;

function cleanStr(v) {
  return String(v || '').trim();
}

function normalizeType(rawType, name = '', desc = '') {
  const combined = `${rawType || ''} ${name || ''} ${desc || ''}`.toLowerCase();
  if (combined.includes('polytechnic')) return 'Polytechnic College';
  if (combined.includes('engineering') || combined.includes('institute of technology')) return 'Engineering College';
  if (combined.includes('medical') || combined.includes('health science')) return 'Medical College';
  if (combined.includes('management') || combined.includes('business school')) return 'Management College';
  if (combined.includes('arts and science') || combined.includes('degree college')) return 'Degree College';
  if (combined.includes('research')) return 'Research Institution';
  if (combined.includes('university')) return 'University';
  if (combined.includes('college')) return 'College';
  if (combined.includes('institute')) return 'Institute';
  return rawType ? cleanStr(rawType) : 'Higher Education Institution';
}

function parseWikidataDescription(desc) {
  const text = cleanStr(desc);
  if (!text) return { city: '', state: '', country: '' };
  const inMatch = text.match(/\bin\s+(.+)$/i);
  if (!inMatch) return { city: '', state: '', country: '' };
  const parts = inMatch[1]
    .split(',')
    .map((p) => p.replace(/\(.*?\)/g, '').trim())
    .filter(Boolean);
  if (parts.length === 1) return { city: '', state: '', country: parts[0] };
  if (parts.length === 2) return { city: parts[0], state: '', country: parts[1] };
  return { city: parts[0], state: parts[1], country: parts[parts.length - 1] };
}

async function fetchJsonWithTimeout(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' }
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchOpenAlex(query, page = 1) {
  const url = `https://api.openalex.org/institutions?filter=type:education&search=${encodeURIComponent(query)}&per-page=12&page=${page}`;
  const data = await fetchJsonWithTimeout(url, 4500);
  if (!data || !Array.isArray(data.results)) return { items: [], hasMore: false };

  const items = data.results.map((r) => {
    const rawId = cleanStr(r.id).split('/').pop() || cleanStr(r.id);
    const name = cleanStr(r.display_name);
    return {
      id: `openalex:${rawId}`,
      name,
      type: normalizeType('University', name),
      city: cleanStr(r.geo?.city),
      state: cleanStr(r.geo?.region),
      country: cleanStr(r.geo?.country),
      website: cleanStr(r.homepage_url),
      source: 'OpenAlex',
      externalId: cleanStr(r.id)
    };
  });

  const total = Number(data.meta?.count || 0);
  return { items, hasMore: page * 12 < total };
}

async function searchRor(query, page = 1) {
  const url = `https://api.ror.org/v2/organizations?filter=types:education&query=${encodeURIComponent(query)}&page=${page}`;
  const data = await fetchJsonWithTimeout(url, 4500);
  if (!data || !Array.isArray(data.items)) return { items: [], hasMore: false };

  const items = data.items.slice(0, 12).map((r) => {
    const rawId = cleanStr(r.id).split('/').pop() || cleanStr(r.id);
    const displayName =
      r.names?.find((n) => Array.isArray(n.types) && n.types.includes('ror_display'))?.value ||
      r.names?.[0]?.value ||
      '';
    const geo = r.locations?.[0]?.geonames_details || {};
    const website = r.links?.find((l) => l.type === 'website')?.value || '';
    return {
      id: `ror:${rawId}`,
      name: cleanStr(displayName),
      type: normalizeType(r.types?.[0], displayName),
      city: cleanStr(geo.name),
      state: cleanStr(geo.country_subdivision_name),
      country: cleanStr(geo.country_name),
      website: cleanStr(website),
      source: 'ROR',
      externalId: cleanStr(r.id)
    };
  });

  const total = Number(data.number_of_results || 0);
  return { items, hasMore: page * 20 < total };
}

async function searchWikidata(query) {
  const queries = [query];
  if (/^[a-zA-Z]{3,6}$/.test(query.trim())) {
    queries.push(`${query.trim()} Institute of Technology`);
  }
  const responses = await Promise.all(
    queries.map((q) =>
      fetchJsonWithTimeout(
        `https://www.wikidata.org/w/api.php?action=wbsearchentities&search=${encodeURIComponent(q)}&language=en&format=json&limit=10`,
        4500
      )
    )
  );

  const rawEntries = responses.flatMap((d) => (d && Array.isArray(d.search) ? d.search : []));
  const eduMatches = rawEntries.filter((entry) => {
    const label = cleanStr(entry.label);
    const desc = cleanStr(entry.description);
    const aliases = (entry.aliases || []).join(' ');
    const text = `${label} ${desc} ${aliases}`;
    if (EXCLUDE_DESC.test(text)) return false;
    return EDU_KEYWORDS.test(label) || EDU_KEYWORDS.test(desc) || EDU_KEYWORDS.test(aliases);
  });

  const items = eduMatches.slice(0, 10).map((entry) => {
    const aliasMatch =
      entry.match?.type === 'alias' && entry.match?.text && entry.match?.text.length > (entry.label || '').length
        ? entry.match.text
        : '';
    const name = cleanStr(aliasMatch || entry.label);
    const desc = cleanStr(entry.description);
    const parsedLoc = parseWikidataDescription(desc);
    return {
      id: `wikidata:${entry.id}`,
      name,
      type: normalizeType('', name, desc),
      city: parsedLoc.city,
      state: parsedLoc.state,
      country: parsedLoc.country,
      website: '',
      source: 'Wikidata',
      externalId: `https://www.wikidata.org/wiki/${entry.id}`
    };
  });

  return { items, hasMore: false };
}

function searchLocalCatalog(query, storedInstitutions = []) {
  const q = cleanStr(query).toLowerCase();
  const results = [];

  for (const inst of storedInstitutions) {
    if (!inst || inst.approved === false) continue;
    const hay = `${inst.name} ${inst.city || ''} ${inst.state || ''} ${inst.country || ''} ${inst.type || ''}`.toLowerCase();
    if (hay.includes(q)) {
      results.push({
        id: inst.id,
        name: inst.name,
        type: inst.type || normalizeType('', inst.name),
        city: inst.city || '',
        state: inst.state || '',
        country: inst.country || '',
        website: inst.website || '',
        source: inst.source || 'EduTrack Directory',
        externalId: inst.externalId || inst.id
      });
    }
  }

  const { CURATED_UNIVERSITIES } = require('./universities');
  for (const u of CURATED_UNIVERSITIES) {
    const hay = `${u.name} ${u.city || ''} ${u.country || ''}`.toLowerCase();
    if (hay.includes(q)) {
      results.push({
        id: `curated:${u.id}`,
        name: u.name,
        type: normalizeType(u.type, u.name),
        city: cleanStr(u.city),
        state: '',
        country: cleanStr(u.country),
        website: cleanStr(u.website),
        source: 'EduTrack Curated',
        externalId: u.id
      });
    }
  }

  return results;
}

function scoreMatch(item, query) {
  const q = cleanStr(query).toLowerCase();
  const qCompact = q.replace(/[^a-z0-9]/g, '');
  const name = cleanStr(item.name).toLowerCase();
  const nameCompact = name.replace(/[^a-z0-9]/g, '');
  let score = 0;
  if (name === q || nameCompact === qCompact) score += 100;
  else if (name.startsWith(q) || nameCompact.startsWith(qCompact)) score += 60;
  else if (name.includes(q) || nameCompact.includes(qCompact)) score += 35;
  if (item.city) score += 12;
  if (item.country) score += 12;
  if (['OpenAlex', 'ROR', 'EduTrack Curated', 'EduTrack Directory'].includes(item.source)) {
    score += 20;
  }
  return score;
}

function deduplicateInstitutions(items) {
  const seen = new Map();
  for (const item of items) {
    if (!item || !item.name) continue;
    const key = `${item.name.toLowerCase().replace(/[^a-z0-9]/g, '')}|${(item.country || '').toLowerCase()}`;
    const existing = seen.get(key);
    if (!existing) {
      seen.set(key, item);
    } else {
      if (!existing.city && item.city) existing.city = item.city;
      if (!existing.state && item.state) existing.state = item.state;
      if (!existing.country && item.country) existing.country = item.country;
      if (!existing.website && item.website) existing.website = item.website;
    }
  }
  return Array.from(seen.values());
}

async function searchGlobalInstitutions({ q = '', page = 1, limit = 12, storedInstitutions = [] } = {}) {
  const query = cleanStr(q);
  const pageNum = Math.max(1, Number(page) || 1);
  const pageSize = Math.min(25, Math.max(5, Number(limit) || 12));

  if (query.length < 3) {
    return { items: [], page: pageNum, hasMore: false, sources: [] };
  }

  const cacheKey = `${query.toLowerCase()}|p${pageNum}`;
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) {
    return {
      ...cached.payload,
      items: cached.payload.items.slice(0, pageSize)
    };
  }

  const allLocal = searchLocalCatalog(query, storedInstitutions);
  const localSliceStart = (pageNum - 1) * pageSize;
  const localItems = pageNum === 1 ? allLocal : allLocal.slice(localSliceStart);

  const tasks = [
    searchOpenAlex(query, pageNum),
    searchRor(query, pageNum),
    pageNum === 1 ? searchWikidata(query) : Promise.resolve({ items: [], hasMore: false })
  ];
  if (pageNum === 1 && /^[a-zA-Z]{2,6}$/.test(query)) {
    const dotted = query.toUpperCase().split('').join('.') + '.';
    tasks.push(searchOpenAlex(dotted, 1));
  }

  const [oaRes, rorRes, wdRes, oaDottedRes] = await Promise.allSettled(tasks);

  const combined = [...localItems];
  const sources = [];
  let hasMore = allLocal.length > pageNum * pageSize;

  if (oaRes.status === 'fulfilled') {
    combined.push(...oaRes.value.items);
    if (oaRes.value.items.length) sources.push('OpenAlex');
    hasMore = hasMore || oaRes.value.hasMore;
  }
  if (oaDottedRes && oaDottedRes.status === 'fulfilled') {
    combined.push(...oaDottedRes.value.items);
    if (oaDottedRes.value.items.length) sources.push('OpenAlex');
  }
  if (rorRes.status === 'fulfilled') {
    combined.push(...rorRes.value.items);
    if (rorRes.value.items.length) sources.push('ROR');
    hasMore = hasMore || rorRes.value.hasMore;
  }
  if (wdRes.status === 'fulfilled') {
    combined.push(...wdRes.value.items);
    if (wdRes.value.items.length) sources.push('Wikidata');
  }
  if (localItems.length) sources.push('EduTrack');

  const unique = deduplicateInstitutions(combined).sort((a, b) => scoreMatch(b, query) - scoreMatch(a, query));
  const payload = {
    items: unique.slice(0, pageSize),
    page: pageNum,
    hasMore,
    sources: Array.from(new Set(sources))
  };

  if (unique.length > 0) {
    searchCache.set(cacheKey, { ts: Date.now(), payload });
  }
  return payload;
}

module.exports = {
  searchGlobalInstitutions,
  normalizeType
};
