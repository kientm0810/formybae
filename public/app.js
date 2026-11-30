const $ = (selector) => document.querySelector(selector);
const money = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
let dashboardData = null;
let activeRequest = null;

function formatVnd(value) { return Number.isFinite(value) ? money.format(value) : '—'; }
function formatTime(value, withSeconds = false) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('vi-VN', { hour: '2-digit', minute: '2-digit', ...(withSeconds ? { second: '2-digit' } : {}) }).format(new Date(value));
}
function formatDate(value) {
  return new Intl.DateTimeFormat('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(value));
}

function setLoading(isLoading) {
  $('#refreshButton').disabled = isLoading;
  $('#refreshButton').classList.toggle('loading', isLoading);
  if (isLoading && !dashboardData) $('.skeleton-target').classList.add('loading');
  else $('.skeleton-target').classList.remove('loading');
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

function drawChart(points) {
  const canvas = $('#goldChart');
  const wrap = canvas.parentElement;
  const rect = wrap.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, rect.width * dpr);
  canvas.height = Math.max(1, rect.height * dpr);
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const width = rect.width, height = rect.height;
  if (points.length < 2) return;
  const prices = points.map((p) => p.price);
  const min = Math.min(...prices), max = Math.max(...prices);
  const range = max - min || 1;
  const pad = { top: 18, right: 6, bottom: 12, left: 6 };
  const coords = points.map((point, index) => ({
    x: pad.left + (index / (points.length - 1)) * (width - pad.left - pad.right),
    y: pad.top + (1 - (point.price - min) / range) * (height - pad.top - pad.bottom),
    ...point
  }));
  ctx.strokeStyle = '#29292d'; ctx.lineWidth = 1;
  for (let i = 1; i < 4; i++) { const y = (height / 4) * i; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width, y); ctx.stroke(); }
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, 'rgba(215,168,50,.28)'); gradient.addColorStop(1, 'rgba(215,168,50,0)');
  ctx.beginPath(); ctx.moveTo(coords[0].x, height);
  coords.forEach((p) => ctx.lineTo(p.x, p.y)); ctx.lineTo(coords.at(-1).x, height); ctx.closePath(); ctx.fillStyle = gradient; ctx.fill();
  ctx.beginPath(); coords.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)); ctx.strokeStyle = '#e0b64b'; ctx.lineWidth = 2; ctx.stroke();
  canvas._coords = coords;
  $('#chartStart').textContent = formatTime(points[0].time);
}

function handleChartMove(event) {
  const canvas = event.currentTarget, coords = canvas._coords;
  if (!coords?.length) return;
  const rect = canvas.getBoundingClientRect();
  const mouseX = event.clientX - rect.left;
  const point = coords.reduce((best, item) => Math.abs(item.x - mouseX) < Math.abs(best.x - mouseX) ? item : best);
  const tip = $('#chartTooltip');
  tip.innerHTML = `<strong>$${decimal.format(point.price)}</strong> · ${formatTime(point.time)}`;
  tip.style.display = 'block'; tip.style.left = `${point.x}px`; tip.style.top = `${point.y}px`;
}

async function loadDashboard() {
  if (activeRequest) activeRequest.abort();
  activeRequest = new AbortController();
  setLoading(true); $('#errorAlert').hidden = true;
  try {
    const response = await fetch('/api/dashboard', { signal: activeRequest.signal, cache: 'no-store' });
    if (!response.ok) throw new Error((await response.json()).error || `HTTP ${response.status}`);
    dashboardData = await response.json();
    renderWorld(dashboardData.world); renderDomestic(dashboardData.domestic, dashboardData.world); drawChart(dashboardData.chart);
    if (dashboardData.stale || dashboardData.warning) { $('#errorMessage').textContent = dashboardData.warning; $('#errorAlert').hidden = false; }
  } catch (error) {
    if (error.name !== 'AbortError') { $('#errorMessage').textContent = error.message || 'Không thể tải dữ liệu thị trường.'; $('#errorAlert').hidden = false; }
  } finally { setLoading(false); activeRequest = null; }
}

$('#refreshButton').addEventListener('click', loadDashboard);
$('#retryButton').addEventListener('click', loadDashboard);
$('#goldChart').addEventListener('mousemove', handleChartMove);
$('#goldChart').addEventListener('mouseleave', () => { $('#chartTooltip').style.display = 'none'; });
window.addEventListener('resize', () => dashboardData && drawChart(dashboardData.chart));
loadDashboard();
setInterval(loadDashboard, 5 * 60 * 1000);
