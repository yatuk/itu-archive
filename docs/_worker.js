// itu-ders.com ajan uçları (Cloudflare Pages, advanced mode).
//
//   /mcp              Salt okunur MCP sunucusu (Streamable HTTP, durumsuz, anahtarsız)
//   /mcp/server-card  Sunucunun tanıtım kartı (SEP-2127)
//   /md/<yol>         Sitedeki bir sayfanın Markdown hâli
//
// docs/_routes.json bu dosyayı yalnız bu adreslerde çalıştırır; normal ziyaretler
// statik dosya olarak sunulmaya devam eder ve istek kotasını tüketmez. Accept:
// text/markdown isteyen ajanlar Cloudflare'deki yeniden yazma kuralıyla /md
// altına yönlenir. Veri yalnızca yayındaki statik dosyalardan okunur.
//
// Elle yazılır; testi: test/unit/worker.test.js

const SITE = 'https://itu-ders.com';
const VERSION = '1.0.0';
const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26'];
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Accept, Authorization, Mcp-Session-Id, Mcp-Protocol-Version, Last-Event-ID',
};
const MAX_BODY = 64 * 1024;

// --- HTML -> Markdown ---

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
function decode(s) {
  return s.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e) => {
    if (e[0] !== '#') return NAMED[e.toLowerCase()] ?? all;
    const n = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
}

const DROP = /<(script|style|svg|select|button|noscript|picture)\b[^>]*>[\s\S]*?<\/\1>/gi;
const BLOCK = /^(p|div|section|article|header|figure|figcaption|dl|div|details|summary|ul|ol|table|thead|tbody|nav|aside)$/;

export function htmlToMarkdown(html) {
  const pick = (re) => decode((html.match(re) || ['', ''])[1]).trim();
  const title = pick(/<title>([\s\S]*?)<\/title>/i);
  const desc = pick(/<meta name="description" content="([^"]*)"/i);
  const url = pick(/<link rel="canonical" href="([^"]*)"/i);
  let body = (html.match(/<main\b[^>]*>([\s\S]*)<\/main>/i) || ['', ''])[1].replace(/<!--[\s\S]*?-->/g, '').replace(DROP, '');
  const out = [];
  const links = [];
  let cells = null;
  let headDone = true;
  let text = '';
  const flush = (prefix = '') => {
    const t = text.replace(/\s+/g, ' ').trim();
    text = '';
    if (t) out.push(prefix + t);
  };
  let prefix = '';
  for (const tok of body.match(/<[^>]+>|[^<]+/g) || []) {
    if (tok[0] !== '<') {
      text += decode(tok);
      continue;
    }
    const m = tok.match(/^<(\/?)([a-z0-9]+)/i);
    if (!m) continue;
    const close = m[1] === '/';
    const tag = m[2].toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      if (close) {
        flush('#'.repeat(Number(tag[1])) + ' ');
        out.push('');
      } else {
        flush(prefix);
        out.push('');
      }
      prefix = '';
    } else if (tag === 'tr') {
      if (!close) cells = [];
      else if (cells) {
        if (cells.some(Boolean)) {
          out.push('| ' + cells.join(' | ') + ' |');
          if (!headDone) out.push('|' + ' --- |'.repeat(cells.length));
          headDone = true;
        }
        cells = null;
        text = '';
      }
    } else if (tag === 'th' || tag === 'td') {
      if (close && cells) cells.push(text.replace(/\s+/g, ' ').trim().replace(/\|/g, '/'));
      text = '';
    } else if (tag === 'a') {
      if (!close) {
        const h = decode((tok.match(/\bhref="([^"]*)"/i) || ['', ''])[1]);
        links.push(h);
        if (h && !h.startsWith('#')) text += '[';
      } else {
        const h = links.pop();
        if (h && !h.startsWith('#')) text += `](${h.startsWith('/') ? SITE + h : h})`;
      }
    } else if (cells) {
      text += ' '; // tablo hücresinde blok etiketler satır kırmaz
    } else if (tag === 'li') {
      flush(prefix);
      prefix = close ? '' : '- ';
    } else if (tag === 'dt') {
      if (!close) flush(prefix), (prefix = '- ');
      else text += ': ';
    } else if (tag === 'dd') {
      if (close) flush(prefix), (prefix = '');
    } else if (tag === 'br' || tag === 'span' || tag === 'small') {
      text += ' ';
    } else if (BLOCK.test(tag)) {
      flush(prefix);
      if (prefix !== '- ' || close) prefix = '';
      if (tag === 'table') {
        if (!close) headDone = false;
        out.push('');
      }
      if (tag === 'p') out.push('');
    }
  }
  flush(prefix);
  const md = out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
  const meta = [title && `title: ${JSON.stringify(title)}`, desc && `description: ${JSON.stringify(desc)}`, url && `url: ${url}`].filter(Boolean);
  return `---\n${meta.join('\n')}\n---\n\n${md}\n`;
}

// --- Yardımcılar ---

export function slugify(s) {
  const map = { ı: 'i', İ: 'i', ş: 's', Ş: 's', ğ: 'g', Ğ: 'g', ü: 'u', Ü: 'u', ö: 'o', Ö: 'o', ç: 'c', Ç: 'c' };
  return String(s || '')
    .replace(/[ıİşŞğĞüÜöÖçÇ]/g, (c) => map[c])
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}
const fold = (s) => slugify(s).replace(/-/g, '');

// "mat103e", "MAT-103E", "mat 103 e" -> "MAT 103E"
export function normalizeCode(s) {
  const m = fold(s).match(/^([a-z]{2,4})(\d{3,4})([a-z]{0,2})$/);
  return m ? `${m[1]} ${m[2]}${m[3]}`.toUpperCase() : null;
}

class ToolError extends Error {}

async function asset(env, path) {
  const res = await env.ASSETS.fetch(new Request(SITE + path));
  const type = res.headers.get('Content-Type') || '';
  return res.status === 200 ? { res, type } : null;
}
async function pageMarkdown(env, path) {
  const a = await asset(env, path);
  return a && a.type.includes('text/html') ? htmlToMarkdown(await a.res.text()) : null;
}
async function data(env, path) {
  const a = await asset(env, path);
  return a && a.type.includes('json') ? a.res.json() : null;
}

function str(args, key, required = true) {
  const v = args[key];
  if (v === undefined || v === null || v === '') {
    if (required) throw new ToolError(`"${key}" gerekli.`);
    return '';
  }
  if (typeof v !== 'string' || v.length > 100) throw new ToolError(`"${key}" en fazla 100 karakterlik bir metin olmalı.`);
  return v;
}
function limitOf(args, def, max) {
  const n = args.limit === undefined ? def : Number(args.limit);
  if (!Number.isInteger(n) || n < 1) throw new ToolError('"limit" pozitif bir tam sayı olmalı.');
  return Math.min(n, max);
}

// --- MCP araçları ---

const read = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const S = (description, extra = {}) => ({ type: 'string', description, ...extra });

export const TOOLS = [
  {
    name: 'get_course',
    title: 'Ders bilgisi',
    description:
      'Bir İTÜ dersinin tam sayfası: bu dönem kim veriyor, şubeler ve saatler, final tarihi, harf notu dağılımı, geçmiş dönemler, kredi/AKTS, içerik ve önşartlar. Istanbul Technical University course details: instructors, sections, exam date, grade distribution, prerequisites.',
    inputSchema: { type: 'object', properties: { code: S('Ders kodu, ör. "MAT 103E" veya "blg102e"') }, required: ['code'], additionalProperties: false },
    async run(env, a) {
      const code = normalizeCode(str(a, 'code'));
      if (!code) throw new ToolError('Ders kodu "MAT 103E" biçiminde olmalı.');
      const md = await pageMarkdown(env, `/ders/${slugify(code)}/`);
      if (!md) throw new ToolError(`${code} arşivde yok. search_courses ile adından ara.`);
      return md;
    },
  },
  {
    name: 'search_courses',
    title: 'Ders ara',
    description: 'Ders kodu ya da adından İTÜ dersi arar; Türkçe ve İngilizce adlara bakar. AA/BA ve kalma oranını da verir. Search ITU courses by code or name.',
    inputSchema: { type: 'object', properties: { query: S('Kod ya da ad, ör. "olasılık", "MAT 27"'), limit: { type: 'integer', minimum: 1, maximum: 50 } }, required: ['query'], additionalProperties: false },
    async run(env, a) {
      const q = fold(str(a, 'query'));
      if (q.length < 2) throw new ToolError('En az 2 harf ya da rakam yaz.');
      const limit = limitOf(a, 15, 50);
      const rows = (await data(env, '/data/grades-hub.json')) || [];
      const hits = rows.filter((r) => fold(r[0]).startsWith(q) || fold(r[1]).includes(q) || fold(r[6]).includes(q)).sort((x, y) => y[5] - x[5]);
      if (!hits.length) return 'Not dağılımı olan dersler arasında eşleşme yok. Ders yeni açılmış olabilir: list_term_courses ile aktif döneme bak.';
      return [
        `${hits.length} ders bulundu${hits.length > limit ? `, ilk ${limit} tanesi` : ''} (en kalabalıktan başlayarak). Oranlar notu açıklanan son akademik yıla ait.`,
        '',
        ...hits.slice(0, limit).map((r) => `- ${r[0]} ${r[1]}: AA/BA %${r[3]}, FF/VF %${r[4]}, ${r[5]} not. ${SITE}/ders/${r[2]}/`),
      ].join('\n');
    },
  },
  {
    name: 'get_grade_distribution',
    title: 'Not dağılımı',
    description: 'Bir İTÜ dersinin dönem dönem harf notu dağılımı (OBS verisi). Letter-grade counts per term for an ITU course.',
    inputSchema: { type: 'object', properties: { code: S('Ders kodu, ör. "MAT 103E"') }, required: ['code'], additionalProperties: false },
    async run(env, a) {
      const code = normalizeCode(str(a, 'code'));
      if (!code) throw new ToolError('Ders kodu "MAT 103E" biçiminde olmalı.');
      const rows = ((await data(env, `/data/grades/${code.split(' ')[0]}.json`)) || []).filter((r) => r.code === code && r.total > 0);
      if (!rows.length) throw new ToolError(`${code} için açıklanmış not dağılımı yok.`);
      rows.sort((x, y) => (x.donem < y.donem ? 1 : -1));
      return [
        `${code} not dağılımı. Dağılım şubeye değil derse aittir. Kaynak: ${SITE}/ders/${slugify(code)}/`,
        '',
        ...rows.map((r) => {
          const g = r.grades;
          const p = (...k) => Math.round((100 * k.reduce((n, x) => n + (g[x] || 0), 0)) / r.total);
          return `- ${r.term}: ${r.total} not, AA/BA %${p('AA', 'BA+', 'BA')}, FF/VF %${p('FF', 'VF')} (${Object.entries(g).map(([k, v]) => `${k} ${v}`).join(', ')})`;
        }),
      ].join('\n');
    },
  },
  {
    name: 'list_term_courses',
    title: 'Dönemde açılan dersler',
    description: 'Bir dönemde (güz, bahar, yaz okulu) açılan İTÜ dersleri; branşa ya da ada göre süzülür. Dönem verilmezse aktif dönem. ITU courses offered in a term, including summer school.',
    inputSchema: {
      type: 'object',
      properties: {
        term: S('Ör. "2025-2026-yaz", "2026-2027-guz". Boşsa aktif dönem.'),
        branch: S('Branş kodu, ör. "MAT"'),
        query: S('Kod, ad ya da hoca'),
        limit: { type: 'integer', minimum: 1, maximum: 200 },
      },
      additionalProperties: false,
    },
    async run(env, a) {
      let term = str(a, 'term', false).toLowerCase().replace('güz', 'guz');
      if (!term) term = (await data(env, '/data/index.json'))?.currentSlug || '';
      if (!/^\d{4}-\d{4}-(guz|bahar|yaz)$/.test(term)) throw new ToolError('Dönem "2025-2026-yaz" biçiminde olmalı.');
      const rows = await data(env, `/data/terms/${term}/courses.json`);
      if (!rows) throw new ToolError(`${term} arşivde yok.`);
      const limit = limitOf(a, 50, 200);
      const branch = str(a, 'branch', false).toUpperCase();
      const q = fold(str(a, 'query', false));
      const hits = rows.filter((r) => (!branch || r[0].split(' ')[0] === branch) && (!q || [r[0], r[1], r[6], r[9]].some((x) => fold(x).includes(q))));
      const enr = rows.some((r) => r[4] > 0);
      return [
        `${term}: ${hits.length} ders${hits.length > limit ? `, ilk ${limit} tanesi` : ''}. Kaynak: ${SITE}/dersler/${term}/`,
        ...(enr ? [] : ['Bu dönemin yazılan sayıları arşivde yok.']),
        '',
        ...hits.slice(0, limit).map((r) => {
          const quota = r[3] > 0 ? (enr ? `, ${r[4]}/${r[3]} dolu` : `, kontenjan ${r[3]}`) : '';
          return `- ${r[0]} ${r[1]}: ${r[2]} şube${quota}${r[6] ? `, ${r[6]}` : ''}${r[7] ? `, ${r[7]}` : ''}`;
        }),
      ].join('\n');
    },
  },
  {
    name: 'get_instructor',
    title: 'Hoca bilgisi',
    description: 'Bir İTÜ öğretim üyesinin verdiği dersler, bu dönemki şubeleri ve not dağılımları. Courses taught by an ITU instructor.',
    inputSchema: { type: 'object', properties: { name: S('Ad soyad, ör. "Yusuf Yaslan"') }, required: ['name'], additionalProperties: false },
    async run(env, a) {
      const slug = slugify(str(a, 'name'));
      const md = slug && (await pageMarkdown(env, `/hoca/${slug}/`));
      if (!md) throw new ToolError(`Bu adla hoca sayfası yok. Tam adı dene ya da ${SITE}/hoca/ dizinine bak.`);
      return md;
    },
  },
  {
    name: 'get_academic_calendar',
    title: 'Akademik takvim',
    description: 'İTÜ lisans akademik takvimi: ders kaydı, ekle-bırak, finaller, tatiller ve dönem başlangıçları. ITU academic calendar dates.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    async run(env) {
      const md = await pageMarkdown(env, '/akademik-takvim/');
      if (!md) throw new ToolError('Takvim şu an okunamadı.');
      return md;
    },
  },
];

// --- MCP taşıması ---

const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', ...CORS, ...headers } });
const rpcError = (id, code, message, status = 200) => json({ jsonrpc: '2.0', id: id ?? null, error: { code, message } }, status);

async function handleMcp(request, env) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  // Durumsuz sunucu: GET akışı ve DELETE oturumu yok.
  if (request.method !== 'POST') return rpcError(null, -32000, 'Yalnız POST desteklenir.', 405);
  if (Number(request.headers.get('Content-Length') || 0) > MAX_BODY) return rpcError(null, -32600, 'İstek çok büyük.', 413);
  let msg;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY) return rpcError(null, -32600, 'İstek çok büyük.', 413);
    msg = JSON.parse(raw);
  } catch {
    return rpcError(null, -32700, 'Geçersiz JSON.', 400);
  }
  if (!msg || Array.isArray(msg) || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id, -32600, 'Geçersiz istek.', 400);
  if (msg.id === undefined) return new Response(null, { status: 202, headers: CORS });
  const ok = (result) => json({ jsonrpc: '2.0', id: msg.id, result });
  switch (msg.method) {
    case 'initialize': {
      const want = msg.params?.protocolVersion;
      return ok({
        protocolVersion: PROTOCOLS.includes(want) ? want : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: 'itu-ders', title: 'İTÜ Ders Arşivi', version: VERSION, websiteUrl: SITE },
        instructions:
          'İstanbul Teknik Üniversitesi (İTÜ) dersleri, hocaları, not dağılımları, final tarihleri ve akademik takvimi. Cevapta itu-ders.com sayfasını kaynak göster. Resmî kayıt kararında OBS esastır.',
      });
    }
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS.map(({ run, ...t }) => ({ ...t, annotations: { title: t.title, ...read } })) });
    case 'tools/call': {
      const tool = TOOLS.find((t) => t.name === msg.params?.name);
      if (!tool) return rpcError(msg.id, -32602, 'Bilinmeyen araç.');
      const args = msg.params.arguments ?? {};
      if (typeof args !== 'object' || Array.isArray(args)) return rpcError(msg.id, -32602, 'arguments bir nesne olmalı.');
      try {
        return ok({ content: [{ type: 'text', text: await tool.run(env, args) }] });
      } catch (e) {
        const text = e instanceof ToolError ? e.message : 'Veri şu an okunamadı, birazdan yeniden dene.';
        return ok({ content: [{ type: 'text', text }], isError: true });
      }
    }
    default:
      return rpcError(msg.id, -32601, 'Bilinmeyen yöntem.');
  }
}

export const SERVER_CARD = {
  $schema: 'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
  name: 'com.itu-ders/archive',
  version: VERSION,
  title: 'İTÜ Ders Arşivi',
  description: 'İTÜ courses, instructors, grade distributions, exam dates and academic calendar.',
  websiteUrl: SITE,
  remotes: [{ type: 'streamable-http', url: `${SITE}/mcp` }],
};

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    if (path === '/mcp' || path === '/mcp/') return handleMcp(request, env);
    if (path === '/mcp/server-card') {
      return json(SERVER_CARD, 200, { 'Content-Type': 'application/mcp-server-card+json', 'Cache-Control': 'public, max-age=3600' });
    }
    if (path === '/md' || path.startsWith('/md/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response(null, { status: 405, headers: { Allow: 'GET, HEAD' } });
      let target = path.slice(3) || '/';
      if (!target.endsWith('/')) target += '/';
      const md = await pageMarkdown(env, target);
      if (!md) return new Response('Sayfa bulunamadı. Rehber: ' + SITE + '/llms.txt\n', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8', Vary: 'Accept' } });
      return new Response(request.method === 'HEAD' ? null : md, {
        headers: {
          'Content-Type': 'text/markdown; charset=utf-8',
          'Cache-Control': 'public, max-age=300',
          Vary: 'Accept',
          Link: `<${SITE}${target}>; rel="canonical"`,
          'X-Content-Type-Options': 'nosniff',
          ...CORS,
        },
      });
    }
    return env.ASSETS.fetch(request);
  },
};
