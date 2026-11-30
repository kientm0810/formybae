const $ = (selector) => document.querySelector(selector);
const money = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const RANGE_LABELS = {
  '24h': '24 giờ gần nhất', '7d': '7 ngày gần nhất', '1m': '1 tháng gần nhất',
  '3m': '3 tháng gần nhất', '1y': '1 năm gần nhất', '5y': '5 năm gần nhất'
};
const APP_VERSION = '2026.12.01.3';

let dashboardData = null;
let activeRequest = null;
let historyRequest = null;
let activeMarket = 'world';
let activeRange = '24h';
let activeHistory = [];
let activeHistoryMeta = { market: 'world', range: '24h', unit: 'USD/oz', source: 'XAUS' };

document.documentElement.dataset.appVersion = APP_VERSION;

const initialParams = new URLSearchParams(window.location.search);
if (['world', 'vietnam'].includes(initialParams.get('market'))) activeMarket = initialParams.get('market');
if (Object.hasOwn(RANGE_LABELS, initialParams.get('range'))) activeRange = initialParams.get('range');

function formatVnd(value) { return Number.isFinite(value) ? money.format(value) : '—'; }
function formatTime(value, withSeconds = false) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('vi-VN', {
    hour: '2-digit', minute: '2-digit', ...(withSeconds ? { second: '2-digit' } : {})
  }).format(new Date(value));
}
function formatDate(value) {
  return new Intl.DateTimeFormat('vi-VN', {
    weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric'
  }).format(new Date(value));
}
function formatShortDate(value) {
  return new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit', year: '2-digit' }).format(new Date(value));
}
function formatChartValue(value, market = activeMarket) {
  return market === 'vietnam' ? `${decimal.format(value / 1_000_000)} triệu` : `$${decimal.format(value)}`;
}

function setLoading(isLoading) {
  $('#refreshButton').disabled = isLoading;
  $('#refreshButton').classList.toggle('loading', isLoading);
  if (isLoading && !dashboardData) $('.skeleton-target').classList.add('loading');
  else $('.skeleton-target').classList.remove('loading');
}

function setHistoryLoading(isLoading) {
  $('.chart-card').classList.toggle('history-loading', isLoading);
  $('#chartLoading').hidden = !isLoading;
  document.querySelectorAll('#marketControl button, #rangeControl button').forEach((button) => {
    button.disabled = isLoading;
  });
}

function renderWorld(world) {
  $('#worldPrice').textContent = decimal.format(world.usdPerOz);
  $('#worldVnd').textContent = `${decimal.format(world.vndPerLuong / 1_000_000)} triệu`;
  $('#fxRate').textContent = formatVnd(world.fxRate);
  const changeEl = $('#worldChange');
  const positive = world.change >= 0;
  changeEl.textContent = `${positive ? '+' : ''}${decimal.format(world.change)} (${positive ? '+' : ''}${decimal.format(world.changePercent)}%)`;
  changeEl.className = `change ${positive ? 'positive' : 'negative'}`;
  $('#updatedTime').textContent = formatTime(world.updatedAt, true);
  $('#updatedDate').textContent = formatDate(world.updatedAt);
}

function renderDomestic(items, world) {
  const tbody = $('#priceTable');
  if (!items.length) {
    tbody.innerHTML = '<tr class="loading-row"><td colspan="5">Chưa có dữ liệu trong nước.</td></tr>';
    return;
  }
  tbody.innerHTML = items.map((item) => `
    <tr>
      <td><div class="brand-cell"><span class="brand-avatar">${item.brand.slice(0, 2).toUpperCase()}</span><div><strong>${item.brand}</strong><small>${item.product}</small></div></div></td>
      <td class="money">${formatVnd(item.buy)}</td>
      <td class="money">${formatVnd(item.sell)}</td>
      <td class="money spread">+${formatVnd(item.spread)}</td>
      <td class="time-cell">${formatTime(item.observedAt)}<br>${new Intl.DateTimeFormat('vi-VN', { day: '2-digit', month: '2-digit' }).format(new Date(item.observedAt))}</td>
    </tr>`).join('');

  const averageSell = items.reduce((sum, item) => sum + item.sell, 0) / items.length;
  const premium = averageSell - world.vndPerLuong;
  const premiumPct = (premium / world.vndPerLuong) * 100;
  $('#premiumValue').textContent = decimal.format(premium / 1_000_000);
  $('#premiumPercent').textContent = `Tương đương ${decimal.format(premiumPct)}% so với giá quy đổi`;
  $('#premiumMeter').style.width = `${Math.min(Math.max(premiumPct, 0), 100)}%`;
  const direction = premium >= 0 ? 'cao hơn' : 'thấp hơn';
  $('#insightText').textContent = `Giá bán vàng miếng SJC trung bình đang ${direction} giá vàng thế giới quy đổi khoảng ${decimal.format(Math.abs(premium) / 1_000_000)} triệu đồng/lượng (${decimal.format(Math.abs(premiumPct))}%). Khoảng cách này phản ánh cung cầu, chi phí và đặc thù của thị trường nội địa.`;
  const latest = [...items].sort((a, b) => new Date(b.observedAt) - new Date(a.observedAt))[0];
  $('#dataFreshness').textContent = `Gần nhất: ${formatTime(latest.observedAt)}`;
}

function drawChart(points, meta = activeHistoryMeta) {
  const canvas = $('#goldChart');
  const wrap = canvas.parentElement;
  const rect = wrap.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, rect.width * dpr);
  canvas.height = Math.max(1, rect.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const width = rect.width, height = rect.height;
  ctx.clearRect(0, 0, width, height);
  if (points.length < 2) {
    ctx.fillStyle = '#949497'; ctx.font = '14px Be Vietnam Pro'; ctx.textAlign = 'center';
    ctx.fillText('Chưa đủ dữ liệu cho khoảng thời gian này', width / 2, height / 2);
    canvas._coords = [];
    return;
  }

  const prices = points.map((point) => point.price);
  const min = Math.min(...prices), max = Math.max(...prices);
  const range = max - min || 1;
  const pad = { top: 18, right: 6, bottom: 12, left: 6 };
  const coords = points.map((point, index) => ({
    x: pad.left + (index / (points.length - 1)) * (width - pad.left - pad.right),
    y: pad.top + (1 - (point.price - min) / range) * (height - pad.top - pad.bottom),
    ...point
  }));
  ctx.strokeStyle = '#29292d'; ctx.lineWidth = 1;
  for (let index = 1; index < 4; index += 1) {
    const y = (height / 4) * index; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke();
  }
  const color = meta.market === 'vietnam' ? '#f0c858' : '#e0b64b';
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, 'rgba(215,168,50,.28)'); gradient.addColorStop(1, 'rgba(215,168,50,0)');
  ctx.beginPath(); ctx.moveTo(coords[0].x, height);
  coords.forEach((point) => ctx.lineTo(point.x, point.y));
  ctx.lineTo(coords.at(-1).x, height); ctx.closePath(); ctx.fillStyle = gradient; ctx.fill();
  ctx.beginPath();
  coords.forEach((point, index) => index ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y));
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.stroke();
  canvas._coords = coords; canvas._meta = meta;
}

function renderHistory(points, meta) {
  activeHistory = points;
  activeHistoryMeta = meta;
  $('#chartMarketLabel').textContent = meta.market === 'vietnam' ? 'DIỄN BIẾN VÀNG SJC VIỆT NAM' : 'DIỄN BIẾN XAU / USD';
  $('#chartRangeTitle').textContent = RANGE_LABELS[meta.range] || 'Lịch sử giá';
  $('#chartUnit').textContent = meta.market === 'vietnam' ? 'VNĐ / lượng' : 'USD / oz';
  $('#chartSource').textContent = meta.source || '—';

  if (points.length) {
    const prices = points.map((point) => point.price);
    const first = prices[0], last = prices.at(-1);
    const change = last - first;
    const percent = first ? change / first * 100 : 0;
    const changeEl = $('#chartChange');
    changeEl.textContent = `${change >= 0 ? '+' : ''}${decimal.format(percent)}%`;
    changeEl.className = change >= 0 ? 'positive' : 'negative';
    $('#chartHigh').textContent = formatChartValue(Math.max(...prices), meta.market);
    $('#chartLow').textContent = formatChartValue(Math.min(...prices), meta.market);
    $('#chartStart').textContent = meta.range === '24h' ? formatTime(points[0].time) : formatShortDate(points[0].time);
  } else {
    $('#chartChange').textContent = $('#chartHigh').textContent = $('#chartLow').textContent = '—';
    $('#chartStart').textContent = '—';
  }
  drawChart(points, meta);
}

function handleChartMove(event) {
  const canvas = event.currentTarget, coords = canvas._coords, meta = canvas._meta || activeHistoryMeta;
  if (!coords?.length) return;
  const rect = canvas.getBoundingClientRect();
  const mouseX = event.clientX - rect.left;
  const point = coords.reduce((best, item) => Math.abs(item.x - mouseX) < Math.abs(best.x - mouseX) ? item : best);
  const timestamp = meta.range === '24h' ? formatTime(point.time) : formatShortDate(point.time);
  const tip = $('#chartTooltip');
  tip.innerHTML = `<strong>${formatChartValue(point.price, meta.market)}</strong> · ${timestamp}`;
  tip.style.display = 'block'; tip.style.left = `${point.x}px`; tip.style.top = `${point.y}px`;
}

function syncControlState() {
  document.querySelectorAll('#marketControl button').forEach((button) => button.classList.toggle('active', button.dataset.market === activeMarket));
  document.querySelectorAll('#rangeControl button').forEach((button) => button.classList.toggle('active', button.dataset.range === activeRange));
}

async function loadHistory() {
  if (historyRequest) historyRequest.abort();
  historyRequest = new AbortController();
  setHistoryLoading(true); syncControlState();
  const shareUrl = new URL(window.location.href);
  shareUrl.searchParams.set('market', activeMarket);
  shareUrl.searchParams.set('range', activeRange);
  window.history.replaceState({}, '', shareUrl);
  try {
    const response = await fetch(`/api/history?market=${activeMarket}&range=${activeRange}`, {
      signal: historyRequest.signal, cache: 'no-store'
    });
    if (!response.ok) throw new Error((await response.json()).error || `HTTP ${response.status}`);
    const data = await response.json();
    renderHistory(data.points || [], data);
  } catch (error) {
    if (error.name !== 'AbortError') {
      activeMarket = activeHistoryMeta.market;
      activeRange = activeHistoryMeta.range;
      syncControlState();
      const fallbackUrl = new URL(window.location.href);
      fallbackUrl.searchParams.set('market', activeMarket);
      fallbackUrl.searchParams.set('range', activeRange);
      window.history.replaceState({}, '', fallbackUrl);
      $('#errorMessage').textContent = `Không thể tải lịch sử giá: ${error.message}`;
      $('#errorAlert').hidden = false;
    }
  } finally {
    setHistoryLoading(false); historyRequest = null;
  }
}

async function loadDashboard() {
  if (activeRequest) activeRequest.abort();
  activeRequest = new AbortController();
  setLoading(true); $('#errorAlert').hidden = true;
  try {
    const response = await fetch('/api/dashboard', { signal: activeRequest.signal, cache: 'no-store' });
    if (!response.ok) throw new Error((await response.json()).error || `HTTP ${response.status}`);
    dashboardData = await response.json();
    renderWorld(dashboardData.world);
    renderDomestic(dashboardData.domestic, dashboardData.world);
    if (!activeHistory.length && activeMarket === 'world' && activeRange === '24h') {
      renderHistory(dashboardData.chart, { market: 'world', range: '24h', unit: 'USD/oz', source: 'XAUS' });
    }
    if (dashboardData.stale || dashboardData.warning) {
      $('#errorMessage').textContent = dashboardData.warning; $('#errorAlert').hidden = false;
    }
  } catch (error) {
    if (error.name !== 'AbortError') {
      $('#errorMessage').textContent = error.message || 'Không thể tải dữ liệu thị trường.'; $('#errorAlert').hidden = false;
    }
  } finally { setLoading(false); activeRequest = null; }
}

$('#marketControl').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-market]');
  if (!button || button.dataset.market === activeMarket) return;
  activeMarket = button.dataset.market; loadHistory();
});
$('#rangeControl').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-range]');
  if (!button || button.dataset.range === activeRange) return;
  activeRange = button.dataset.range; loadHistory();
});
$('#refreshButton').addEventListener('click', () => { loadDashboard(); loadHistory(); });
$('#retryButton').addEventListener('click', () => { loadDashboard(); loadHistory(); });
$('#goldChart').addEventListener('mousemove', handleChartMove);
$('#goldChart').addEventListener('mouseleave', () => { $('#chartTooltip').style.display = 'none'; });
window.addEventListener('resize', () => activeHistory.length && drawChart(activeHistory, activeHistoryMeta));

syncControlState();
loadDashboard();
if (activeMarket !== 'world' || activeRange !== '24h') loadHistory();
setInterval(loadDashboard, 5 * 60 * 1000);
