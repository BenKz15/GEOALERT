import fs from 'node:fs/promises';
import path from 'node:path';

const API_BASE = 'https://geoalert-api.onrender.com';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const V92_FILE = path.join(DATA_DIR, 'v92-static.json');
const DAILY_FILE = path.join(DATA_DIR, 'daily-cache.json');

// Giới hạn an toàn 11 phút để luôn kịp lưu & push trước mốc timeout 15 phút của GitHub Actions
const START_TIME = Date.now();
const MAX_SCRIPT_MS = 11 * 60 * 1000;
const ICON_SCAN_RADIUS_M = 3000;

function isTimeBudgetExceeded() {
  return (Date.now() - START_TIME) >= MAX_SCRIPT_MS;
}

// 5 khu vực điểm nóng chiến lược trên thanh chọn nhanh
const STRATEGIC_ZONES = [
  { id: 'dalat', label: 'Trung tâm Đà Lạt', lat: 11.939272, lon: 108.461561 },
  { id: 'prenn', label: 'Đèo Prenn', lat: 11.896950, lon: 108.451639 },
  { id: 'mimosa', label: 'Đèo Mimosa', lat: 11.904572, lon: 108.463161 },
  { id: 'khanhle', label: 'Đèo Khánh Lê', lat: 12.222164, lon: 108.772731 },
  { id: 'baoloc', label: 'Đèo Bảo Lộc', lat: 11.455406, lon: 107.717100 }
];

// Trọn bộ 16 mốc kiểm chứng từ geoalert-v92.js (chỉ quét sẵn icon cho 6 mốc sạt lở thực tế)
const V92_ITEMS = [
  { id: 'baoloc_20230730', lat: 11.455536, lon: 107.717375, date: '2023-07-30', needIcons: true },
  { id: 'baoloc_20230729', lat: 11.455536, lon: 107.717375, date: '2023-07-29', needIcons: true },
  { id: 'mimosa_20251118', lat: 11.904572, lon: 108.463161, date: '2025-11-18', needIcons: true },
  { id: 'mimosa_20251119', lat: 11.904572, lon: 108.463161, date: '2025-11-19', needIcons: true },
  { id: 'prenn_20230623', lat: 11.896950, lon: 108.451639, date: '2023-06-23', needIcons: true },
  { id: 'khanhle_20241215', lat: 12.222164, lon: 108.772731, date: '2024-12-15', needIcons: true },
  { id: 'baoloc_dry_20230215', lat: 11.455536, lon: 107.717375, date: '2023-02-15', needIcons: false },
  { id: 'mimosa_dry_20250215', lat: 11.904572, lon: 108.463161, date: '2025-02-15', needIcons: false },
  { id: 'prenn_dry_20230215', lat: 11.896950, lon: 108.451639, date: '2023-02-15', needIcons: false },
  { id: 'khanhle_dry_20230215', lat: 12.222164, lon: 108.772731, date: '2023-02-15', needIcons: false },
  { id: 'lamvien_flat', lat: 11.9392, lon: 108.4419, date: '2023-07-30', needIcons: false },
  { id: 'lienkhuong_flat', lat: 11.7519, lon: 108.3711, date: '2023-07-30', needIcons: false },
  { id: 'baoloc_city_flat', lat: 11.5458, lon: 107.8055, date: '2023-07-30', needIcons: false },
  { id: 'liennghia_flat', lat: 11.7355, lon: 108.3735, date: '2023-07-30', needIcons: false },
  { id: 'cattien_flat', lat: 11.5664, lon: 107.3676, date: '2023-07-30', needIcons: false },
  { id: 'baoloc_lake_water', lat: 11.57113, lon: 107.81668, date: '2023-07-30', needIcons: false }
];

function getVnDateStr(offsetDays = 0) {
  const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
  const target = new Date(vnNow.getTime() + offsetDays * 86400 * 1000);
  return target.toISOString().slice(0, 10);
}

function pointKey(lat, lon, dateStr) {
  return `${Number(lat).toFixed(4)}_${Number(lon).toFixed(4)}_${dateStr}`;
}

function tileKey(lat, lon, dateStr) {
  return `${dateStr}_${Number(lat).toFixed(2)}_${Number(lon).toFixed(2)}`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchJsonWithRetry(url, options = {}, retries = 2, timeoutMs = 45000) {
  let lastErr = null;
  for (let attempt = 1; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: controller.signal });
      clearTimeout(timer);
      const text = await res.text();
      let data = {};
      try { data = JSON.parse(text); } catch { data = {}; }

      // Nếu Render đang khởi động lại (502/503/504), thử lại thêm 1 lần
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < retries) {
        console.warn(`[HTTP ${res.status}] Thử lại ${attempt}/${retries}: ${url}`);
        await sleep(4000);
        continue;
      }
      return { status: res.status, ok: res.ok, data };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      console.warn(`[Retry ${attempt}/${retries}] ${url} -> ${err.message}`);
      if (attempt < retries) {
        await sleep(3000);
      }
    }
  }
  throw lastErr || new Error(`Fetch failed: ${url}`);
}

async function wakeUpRender() {
  console.log('Đang đánh thức máy chủ Render...');
  for (let i = 1; i <= 4; i++) {
    try {
      const r = await fetchJsonWithRetry(`${API_BASE}/health`, {}, 1, 30000);
      if (r.ok || r.status === 404) {
        console.log(`Máy chủ Render đã phản hồi (HTTP ${r.status}).`);
        return;
      }
    } catch (e) {
      console.log(`Chờ Render khởi động (lần ${i}/4)...`);
    }
    await sleep(4000);
  }
}

async function fetchPredictPoint(lat, lon, dateStr) {
  const res = await fetchJsonWithRetry(`${API_BASE}/api/predict-point`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lat: Number(lat), lon: Number(lon), date: dateStr })
  }, 2, 35000);

  if (!res.ok || res.data?.status === 'unavailable' || res.data?.detail?.status === 'unavailable') {
    throw new Error(`HTTP ${res.status}: ${JSON.stringify(res.data?.detail || res.data?.message || 'unavailable')}`);
  }
  return res.data;
}

async function fetchMapIconsOnly(lat, lon, dateStr) {
  const url = `${API_BASE}/api/map-layers?date=${encodeURIComponent(dateStr)}&lat=${encodeURIComponent(Number(lat).toFixed(6))}&lon=${encodeURIComponent(Number(lon).toFixed(6))}&radius_m=${ICON_SCAN_RADIUS_M}&include_rasters=false`;
  const res = await fetchJsonWithRetry(url, {}, 2, 45000);
  if (!res.ok || (res.data?.status && res.data.status !== 'ok')) {
    throw new Error(`HTTP ${res.status}: ${JSON.stringify(res.data?.detail || res.data?.message || 'error')}`);
  }
  const icons = Array.isArray(res.data.layer_2_icons)
    ? res.data.layer_2_icons
    : (Array.isArray(res.data.icons) ? res.data.icons : []);
  return {
    icons,
    meta_thresholds: res.data.meta_thresholds || null,
    weather_summary: res.data.weather_summary || '',
    source_mode: res.data.source_mode || ''
  };
}

async function readJsonSafe(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function dedupeIcons(iconsList, dateStr) {
  const seen = new Set();
  const out = [];
  for (const it of iconsList) {
    const lat = Number(it.lat);
    const lon = Number(it.lon);
    if (Number.isNaN(lat) || Number.isNaN(lon)) continue;
    const key = `${lat.toFixed(5)}_${lon.toFixed(5)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push({ ...it, date: it.date || dateStr });
    }
  }
  return out;
}

async function buildV92Static() {
  console.log('\n=== BẮT ĐẦU TẠO DATA TĨNH CHO 16 MỐC KIỂM CHỨNG V9.2 ===');
  const existing = (await readJsonSafe(V92_FILE)) || {};
  const points = { ...(existing.points || {}) };
  const hotspots = { ...(existing.hotspots || {}) };

  // Bước A: Lấy trước toàn bộ 16 điểm dự báo (rất nhẹ và nhanh)
  for (const item of V92_ITEMS) {
    if (isTimeBudgetExceeded()) {
      console.warn('Sắp chạm giới hạn thời gian -> Dừng lấy điểm V9.2 để kịp lưu dữ liệu.');
      break;
    }
    const pKey = pointKey(item.lat, item.lon, item.date);
    try {
      console.log(`[V9.2 Point] ${item.id} (${item.date})...`);
      points[pKey] = await fetchPredictPoint(item.lat, item.lon, item.date);
    } catch (err) {
      console.error(`  -> Lỗi điểm ${item.id}: ${err.message}`);
    }
    await sleep(300);
  }

  // Bước B: Chỉ quét icon Lớp 3 cho 6 mốc sạt lở thực tế
  for (const item of V92_ITEMS.filter((x) => x.needIcons)) {
    if (isTimeBudgetExceeded()) {
      console.warn('Sắp chạm giới hạn thời gian -> Dừng quét icon V9.2 để kịp lưu dữ liệu.');
      break;
    }
    const tKey = tileKey(item.lat, item.lon, item.date);
    if (!hotspots[tKey]) {
      try {
        console.log(`[V9.2 Icons] ${item.id} (${tKey})...`);
        hotspots[tKey] = await fetchMapIconsOnly(item.lat, item.lon, item.date);
      } catch (err) {
        console.error(`  -> Lỗi icon ${item.id}: ${err.message}`);
      }
      await sleep(500);
    }
  }

  const output = {
    version: 'v92-static-2',
    generated_at: new Date().toISOString(),
    points,
    hotspots
  };
  await fs.writeFile(V92_FILE, JSON.stringify(output, null, 2), 'utf8');
  console.log(`Đã lưu ${V92_FILE} (${Object.keys(points).length} điểm, ${Object.keys(hotspots).length} vùng icon).`);
}

async function buildDailyCache() {
  const todayStr = getVnDateStr(0);
  console.log(`\n=== BẮT ĐẦU TẠO DAILY CACHE CHO NGÀY ${todayStr} ===`);

  const points = {};
  const tiles = {};
  let provinceHotspots = null;
  let mergedIcons = [];
  let metaThresholds = null;
  let weatherSummary = '';
  let sourceMode = '';

  // Bước A: Tính sẵn 5 điểm nóng chiến lược trước (nhẹ, đảm bảo luôn có)
  for (const z of STRATEGIC_ZONES) {
    if (isTimeBudgetExceeded()) break;
    const pKey = pointKey(z.lat, z.lon, todayStr);
    try {
      console.log(`[Daily Point] ${z.label}...`);
      points[pKey] = await fetchPredictPoint(z.lat, z.lon, todayStr);
    } catch (err) {
      console.error(`  -> Lỗi điểm ${z.label}: ${err.message}`);
    }
    await sleep(300);
  }

  // Bước B: Thử gọi /api/province-hotspots (1 lần duy nhất)
  if (!isTimeBudgetExceeded()) {
    try {
      const provRes = await fetchJsonWithRetry(`${API_BASE}/api/province-hotspots?date=${encodeURIComponent(todayStr)}`, {}, 1, 35000);
      if (provRes.ok && (!provRes.data.status || provRes.data.status === 'ok')) {
        const icons = Array.isArray(provRes.data.icons)
          ? provRes.data.icons
          : (Array.isArray(provRes.data.layer_2_icons) ? provRes.data.layer_2_icons : []);
        provinceHotspots = {
          icons: dedupeIcons(icons, todayStr),
          meta_thresholds: provRes.data.meta_thresholds || null,
          weather_summary: provRes.data.weather_summary || '',
          source_mode: provRes.data.source_mode || 'forecast'
        };
        mergedIcons = provinceHotspots.icons;
        metaThresholds = provinceHotspots.meta_thresholds;
        weatherSummary = provinceHotspots.weather_summary;
        sourceMode = provinceHotspots.source_mode;
        console.log(`Đã lấy /api/province-hotspots: ${mergedIcons.length} icon toàn tỉnh.`);
      } else {
        console.log(`Backend chưa có /api/province-hotspots (HTTP ${provRes.status}) -> Quét sẵn 5 khu vực trọng điểm.`);
      }
    } catch (err) {
      console.warn(`Không gọi được /api/province-hotspots: ${err.message}`);
    }
  }

  // Bước C: Nếu chưa có toàn tỉnh, quét icon quanh 5 khu vực trọng điểm (bán kính 3km)
  if (!provinceHotspots) {
    for (const z of STRATEGIC_ZONES) {
      if (isTimeBudgetExceeded()) {
        console.warn('Sắp chạm giới hạn thời gian -> Dừng quét icon hằng ngày để kịp lưu dữ liệu.');
        break;
      }
      const tKey = tileKey(z.lat, z.lon, todayStr);
      try {
        console.log(`[Daily Icons] ${z.label} (${tKey})...`);
        const pack = await fetchMapIconsOnly(z.lat, z.lon, todayStr);
        tiles[tKey] = pack;
        mergedIcons.push(...pack.icons);
        if (!metaThresholds && pack.meta_thresholds) metaThresholds = pack.meta_thresholds;
        if (!weatherSummary && pack.weather_summary) weatherSummary = pack.weather_summary;
        if (!sourceMode && pack.source_mode) sourceMode = pack.source_mode;
      } catch (err) {
        console.error(`  -> Lỗi icon ${z.label}: ${err.message}`);
      }
      await sleep(500);
    }
  }

  const output = {
    version: 'daily-cache-2',
    date: todayStr,
    generated_at: new Date().toISOString(),
    mode: provinceHotspots ? 'province' : 'strategic_zones',
    province_hotspots: provinceHotspots,
    merged_icons: dedupeIcons(mergedIcons, todayStr),
    meta_thresholds: metaThresholds,
    weather_summary: weatherSummary,
    source_mode: sourceMode || 'forecast',
    tiles,
    points
  };

  await fs.writeFile(DAILY_FILE, JSON.stringify(output, null, 2), 'utf8');
  console.log(`Đã lưu ${DAILY_FILE} (${Object.keys(points).length} điểm, ${output.merged_icons.length} icon).`);
}

async function main() {
  const modeArg = process.argv.find((a) => a.startsWith('--mode='));
  const mode = modeArg ? modeArg.split('=')[1] : 'daily';

  await fs.mkdir(DATA_DIR, { recursive: true });
  await wakeUpRender();

  const v92Exists = Boolean(await readJsonSafe(V92_FILE));

  if (mode === 'all' || mode === 'v92' || !v92Exists) {
    await buildV92Static();
  }
  if (mode === 'all' || mode === 'daily') {
    await buildDailyCache();
  }

  console.log(`\nHoàn tất precompute trong ${Math.round((Date.now() - START_TIME) / 1000)} giây.`);
}

main().catch((err) => {
  console.error('Lỗi nghiêm trọng khi precompute:', err);
  process.exit(1);
});