const http = require('node:http');
const fs = require('node:fs/promises');
const path = require('node:path');

const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || '0.0.0.0';
const PUBLIC_DIR = path.join(__dirname, 'public');
const CACHE_TTL = Number(process.env.CACHE_TTL_MS || 60_000);
const cache = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8'
};

async function fetchJson(url, timeoutMs = 10_000, attempts = 2) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'user-agent': 'KimGiaDashboard/1.0' }
      });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return await response.json();
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

async function fetchText(url, timeoutMs = 15_000, attempts = 2) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { 'user-agent': 'KimGiaDashboard/1.0' }
      });
      if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
      return await response.text();
    } catch (error) {
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError;
}

async function cached(key, loader) {
  const hit = cache.get(key);
  const now = Date.now();
  if (hit && now - hit.savedAt < CACHE_TTL) return hit.value;
  try {
    const value = await loader();
    cache.set(key, { value, savedAt: now });
    return value;
  } catch (error) {
    if (hit) return { ...hit.value, stale: true, warning: 'Đang hiển thị dữ liệu cache gần nhất.' };
    throw error;
  }
}

function normalizeDomestic(raw) {
  const labels = { doji: 'DOJI', pnj: 'PNJ', phuquy: 'Phú Quý' };
  return Object.entries(raw.sjc || {}).map(([key, item]) => ({
    id: key,
    brand: labels[key] || key.toUpperCase(),
    product: item.metrics?.buy?.source?.product_name || 'Vàng miếng SJC',
    buy: Number(item.buy),
    sell: Number(item.sell),
    spread: Number(item.sell) - Number(item.buy),
    observedAt: item.observed_at || item.metrics?.sell?.observed_at
  })).filter((item) => Number.isFinite(item.buy) && Number.isFinite(item.sell));
}

const RANGE_DAYS = { '7d': 7, '1m': 30, '3m': 90, '1y': 365, '5y': 1826 };

function filterRange(points, range) {
  if (range === '24h' || !RANGE_DAYS[range]) return points;
  const cutoff = Date.now() - RANGE_DAYS[range] * 86_400_000;
  return points.filter((point) => point.time >= cutoff);
}

function downsample(points, maxPoints = 720) {
  if (points.length <= maxPoints) return points;
  const result = [];
  const step = (points.length - 1) / (maxPoints - 1);
  for (let index = 0; index < maxPoints; index += 1) {
    result.push(points[Math.round(index * step)]);
  }
  return result;
}

function vietnamDateParts(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit'
  }).formatToParts(date).reduce((all, part) => ({ ...all, [part.type]: part.value }), {});
  return { iso: `${parts.year}-${parts.month}-${parts.day}`, compact: `${parts.year}${parts.month}${parts.day}` };
}

function parseSjcCsv(csv) {
  return csv.trim().split(/\r?\n/).slice(1).map((line) => {
    const [date, buy, sell] = line.split(',');
    return {
      time: Date.parse(`${date}T12:00:00Z`),
      buy: Number(buy) * 1_000_000,
      price: Number(sell) * 1_000_000
    };
  }).filter((point) => Number.isFinite(point.time) && Number.isFinite(point.price));
}

function parsePnjIntraday(raw) {
  const location = (raw.locations || []).find((item) => item.name === 'TPHCM') || raw.locations?.[0];
  const sjc = location?.gold_type?.find((item) => item.name === 'SJC');
  return (sjc?.data || []).map((item) => {
    const match = String(item.updated_at).match(/^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}:\d{2}:\d{2})$/);
    if (!match) return null;
    return {
      time: Date.parse(`${match[3]}-${match[2]}-${match[1]}T${match[4]}+07:00`),
      buy: Number(String(item.gia_mua).replace(',', '.')) * 1_000_000,
      price: Number(String(item.gia_ban).replace(',', '.')) * 1_000_000
    };
  }).filter((point) => point && Number.isFinite(point.price));
}

async function getHistory(market, range) {
  return cached(`history:${market}:${range}`, async () => {
    if (market === 'vietnam') {
      if (range === '24h') {
        let lastError;
        for (let offset = 0; offset < 7; offset += 1) {
          const candidate = new Date(Date.now() - offset * 86_400_000);
          const { compact, iso } = vietnamDateParts(candidate);
          try {
            const raw = await fetchJson(`https://edge-api.pnj.io/ecom-frontend/v1/get-gold-price-history?date=${compact}`, 8_000, 1);
            const points = parsePnjIntraday(raw);
            if (points.length) {
              return {
                market, range, unit: 'VND/lượng', points,
                source: offset === 0 ? 'PNJ' : 'PNJ · phiên gần nhất',
                asOf: iso
              };
            }
          } catch (error) {
            lastError = error;
          }
        }
        throw lastError || new Error('Không có dữ liệu SJC trong 7 ngày gần nhất.');
      }

      const [csv, liveRaw] = await Promise.all([
        fetchText('https://raw.githubusercontent.com/vkhuy/SJC-price/main/docs/data/sjc_final.csv'),
        fetchJson('https://taichinh.com/api/v1/gold').catch(() => null)
      ]);
      let points = parseSjcCsv(csv);
      if (liveRaw) {
        const liveItems = normalizeDomestic(liveRaw);
        if (liveItems.length) {
          const { iso } = vietnamDateParts();
          const livePoint = {
            time: Date.parse(`${iso}T12:00:00Z`),
            buy: liveItems.reduce((sum, item) => sum + item.buy, 0) / liveItems.length,
            price: liveItems.reduce((sum, item) => sum + item.sell, 0) / liveItems.length
          };
          points = points.filter((point) => new Date(point.time).toISOString().slice(0, 10) !== iso);
          points.push(livePoint);
        }
      }
      points.sort((a, b) => a.time - b.time);
      return { market, range, unit: 'VND/lượng', points: downsample(filterRange(points, range)), source: 'SJC Price dataset' };
    }

    if (range === '24h') {
      const raw = await fetchJson('https://xaus.com/api/v1/intraday?range=24h');
      const points = (raw.points || []).map((point) => ({ time: Number(point.t) * 1000, price: Number(point.p) }));
      return { market, range, unit: 'USD/oz', points, source: 'XAUS' };
    }

    const [historyRaw, spotRaw] = await Promise.all([
      fetchJson('https://xaus.com/api/v1/history'),
      fetchJson('https://xaus.com/api/v1/spot?compact=1')
    ]);
    let points = (historyRaw.points || []).map((point) => ({
      time: Date.parse(`${point.d}T12:00:00Z`), price: Number(point.c)
    })).filter((point) => Number.isFinite(point.time) && Number.isFinite(point.price));
    points = filterRange(points, range);
    points.push({ time: Date.now(), price: Number(spotRaw.spot_usd_oz) });
    points.sort((a, b) => a.time - b.time);
    return { market, range, unit: 'USD/oz', points: downsample(points), source: 'XAUS' };
  });
}

async function getDashboard() {
  return cached('dashboard', async () => {
    const [domesticResult, spotResult, chartResult] = await Promise.allSettled([
      fetchJson('https://taichinh.com/api/v1/gold'),
      fetchJson('https://xaus.com/api/v1/spot?currency=VND&unit=oz&compact=1'),
      fetchJson('https://xaus.com/api/v1/intraday?range=24h')
    ]);

    if (spotResult.status === 'rejected') throw spotResult.reason;
    const warnings = [];
    if (domesticResult.status === 'rejected') warnings.push('Nguồn giá trong nước tạm thời chưa phản hồi.');
    if (chartResult.status === 'rejected') warnings.push('Biểu đồ 24 giờ tạm thời chưa phản hồi.');
    const domesticRaw = domesticResult.status === 'fulfilled' ? domesticResult.value : { sjc: {} };
    const spotRaw = spotResult.value;
    const chartRaw = chartResult.status === 'fulfilled' ? chartResult.value : { points: [] };

    const domestic = normalizeDomestic(domesticRaw);
    const chart = (chartRaw.points || []).map((point) => ({
      time: Number(point.t) * 1000,
      price: Number(point.p)
    })).filter((point) => Number.isFinite(point.time) && Number.isFinite(point.price));
    const first = chart[0]?.price || spotRaw.spot_usd_oz;
    const current = Number(spotRaw.spot_usd_oz);
    const change = current - first;
    const changePercent = first ? (change / first) * 100 : 0;
    const fxRate = Number(spotRaw.fx_rate);
    const worldVndPerLuong = current * fxRate * (37.5 / 31.1034768);

    return {
      stale: warnings.length > 0,
      warning: warnings.join(' '),
      domestic,
      world: {
        usdPerOz: current,
        usdPerGram: Number(spotRaw.per_gram_usd),
        vndPerLuong: worldVndPerLuong,
        fxRate,
        silverUsdOz: Number(spotRaw.silver_usd_oz),
        change,
        changePercent,
        updatedAt: spotRaw.price_as_of || spotRaw.updated_at,
        status: spotRaw.data_state?.status || (spotRaw.stale ? 'stale' : 'fresh')
      },
      chart,
      meta: {
        generatedAt: new Date().toISOString(),
        unit: 'VND/lượng',
        sources: [
          { name: 'taichinh.com', url: 'https://taichinh.com/api', note: 'Giá niêm yết doanh nghiệp' },
          { name: 'XAUS', url: 'https://xaus.com/api/', note: 'XAU/USD và dữ liệu 24 giờ' }
        ]
      }
    };
  });
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  });
  res.end(body);
}

async function serveStatic(req, res) {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const requested = pathname === '/' ? '/index.html' : pathname;
  const safePath = path.normalize(requested).replace(/^(\.\.(\/|\\|$))+/, '');
  const filePath = path.join(PUBLIC_DIR, safePath);
  if (!filePath.startsWith(PUBLIC_DIR)) return sendJson(res, 403, { error: 'Forbidden' });
  try {
    const content = await fs.readFile(filePath);
    const extension = path.extname(filePath);
    const cacheControl = ['.html', '.js', '.css'].includes(extension)
      ? 'no-store, max-age=0'
      : 'public, max-age=3600';
    res.writeHead(200, {
      'content-type': MIME[path.extname(filePath)] || 'application/octet-stream',
      'cache-control': cacheControl,
      'x-kim-gia-version': '2026.12.01.3',
      'x-content-type-options': 'nosniff'
    });
    res.end(content);
  } catch (error) {
    if (error.code === 'ENOENT') return sendJson(res, 404, { error: 'Not found' });
    throw error;
  }
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method !== 'GET') return sendJson(res, 405, { error: 'Method not allowed' });
    if (req.url === '/healthz') return sendJson(res, 200, { status: 'ok' });
    if (req.url?.startsWith('/api/history')) {
      const url = new URL(req.url, 'http://localhost');
      const market = url.searchParams.get('market') || 'world';
      const range = url.searchParams.get('range') || '24h';
      if (!['world', 'vietnam'].includes(market) || !['24h', '7d', '1m', '3m', '1y', '5y'].includes(range)) {
        return sendJson(res, 400, { error: 'Invalid market or range' });
      }
      return sendJson(res, 200, await getHistory(market, range));
    }
    if (req.url?.startsWith('/api/dashboard')) return sendJson(res, 200, await getDashboard());
    await serveStatic(req, res);
  } catch (error) {
    console.error(error);
    sendJson(res, 502, { error: 'Không thể tải dữ liệu thị trường lúc này.', detail: error.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Kim Gia dashboard listening on http://${HOST}:${PORT}`);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
