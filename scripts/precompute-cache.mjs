import fs from 'node:fs/promises';
import path from 'node:path';

const API_BASE = 'https://geoalert-api.onrender.com';
const SCHEMA_VERSION = 'v95e-v3';
const DATA_DIR = path.resolve(process.cwd(), 'data');
const V92_FILE = path.join(DATA_DIR, 'v92-static.json');
const DAILY_FILE = path.join(DATA_DIR, 'daily-cache.json');

// Giới hạn an toàn 11 phút để luôn kịp lưu & push trước mốc timeout 15 phút của GitHub Actions
const START_TIME = Date.now();
const MAX_SCRIPT_MS = 11 * 60 * 1000;

function isTimeBudgetExceeded() {
  return (Date.now() - START_TIME) >= MAX_SCRIPT_MS;
}

// 6 khu vực điểm nóng chiến lược trên thanh chọn nhanh (đã bổ sung Đèo Đa Mi QL55)
const STRATEGIC_ZONES = [
  { id: 'dalat', label: 'Trung tâm Đà Lạt', lat: 11.939272, lon: 108.461561 },
  { id: 'prenn', label: 'Đèo Prenn', lat: 11.896950, lon: 108.451639 },
  { id: 'mimosa', label: 'Đèo Mimosa', lat: 11.904572, lon: 108.463161 },
  { id: 'khanhle', label: 'Đèo Khánh Lê', lat: 12.222164, lon: 108.772731 },
  { id: 'baoloc', label: 'Đèo Bảo Lộc', lat: 11.455406, lon: 107.717100 },
  { id: 'dami', label: 'Đèo Đa Mi (QL55)', lat: 11.2876301, lon: 107.8784389 }
];

// Trọn bộ 16 mốc lịch sử từ geoalert-v92.js (mốc #17 Đèo Đa Mi dùng ngày hôm nay trong daily-cache.json)
const V92_ITEMS = [
  { id: 'baoloc_20230730', lat: 11.455536, lon: 107.717375, date: '2023-07-30' },
  { id: 'baoloc_20230729', lat: 11.455536, lon: 107.717375, date: '2023-07-29' },
  { id: 'mimosa_20251118', lat: 11.904572, lon: 108.463161, date: '2025-11-18' },
  { id: 'mimosa_20251119', lat: 11.904572, lon: 108.463161, date: '2025-11-19' },
  { id: 'prenn_20230623', lat: 11.896950, lon: 108.451639, date: '2023-06-23' },
  { id: 'khanhle_20241215', lat: 12.222164, lon: 108.772731, date: '2024-12-15' },
  { id: 'baoloc_dry_20230215', lat: 11.455536, lon: 107.717375, date: '2023-02-15' },
  { id: 'mimosa_dry_20250215', lat: 11.904572, lon: 108.463161, date: '2025-02-15' },
  { id: 'prenn_dry_20230215', lat: 11.896950, lon: 108.451639, date: '2023-02-15' },
  { id: 'khanhle_dry_20230215', lat: 12.222164, lon: 108.772731, date: '2023-02-15' },
  { id: 'lamvien_flat', lat: 11.9392, lon: 108.4419, date: '2023-07-30' },
  { id: 'lienkhuong_flat', lat: 11.7519, lon: 108.3711, date: '2023-07-30' },
  { id: 'baoloc_city_flat', lat: 11.5458, lon: 107.8055, date: '2023-07-30' },
  { id: 'liennghia_flat', lat: 11.7355, lon: 108.3735, date: '2023-07-30' },
  { id: 'cattien_flat', lat: 11.5664, lon: 107.3676, date: '2023-07-30' },
  { id: 'baoloc_lake_water', lat: 11.57113, lon: 107.81668, date: '2023-07-30' }
];

function getVnDateStr(offsetDays = 0) {
  const vnNow = new Date(Date.now() + 7 * 3600 * 1000);
  const target = new Date(vnNow.getTime() + offsetDays * 86400 * 1000);
  return target.toISOString().slice(0, 10);
}

function pointKey(lat, lon, dateStr) {
  return `${Number(lat).toFixed(4)}_${Number(lon).toFixed(4)}_${dateStr}`;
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
  console.log('Đang đánh thức máy chủ Render (/api/health)...');
  for (let i = 1; i <= 5; i++) {
    try {
      const r = await fetchJsonWithRetry(`${API_BASE}/api/health`, {}, 1, 30000);
      if (r.ok) {
        const cacheVer = (r.data && r.data.cache_version !== undefined && r.data.cache_version !== null)
          ? String(r.data.cache_version).trim()
          : null;
        console.log(`Máy chủ Render V9.5e đã sẵn sàng (HTTP ${r.status}, cache_version=${cacheVer || 'none'}).`);
        return cacheVer;
      }
    } catch (e) {
      console.log(`Chờ Render khởi động (lần ${i}/5)...`);
    }
    await sleep(4000);
  }
  return null;
}

// Gọi POST /predict để lưu đủ risk_level ("Rất cao"), Exact 4-Group Shapley (why_factors) và max_in_radius
async function fetchPredictV95e(lat, lon, dateStr, radiusM = 1000) {
  const res = await fetchJsonWithRetry(`${API_BASE}/predict`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      lat: Number(lat),
      lon: Number(lon),
      date: dateStr,
      radius_m: radiusM
    })
  }, 2, 40000);

  if (!res.ok || res.data?.prob_point_pct === undefined) {
    throw new Error(`HTTP ${res.status}: ${JSON.stringify(res.data?.detail || res.data?.message || 'error')}`);
  }
  if (res.data?.data_status === 'stale_same_location') {
    throw new Error('Backend đang trả dữ liệu cache trễ -> bỏ qua không ghi đè vào JSON tĩnh.');
  }
  return res.data;
}

async function readJsonSafe(filePath) {
  try {
    const raw = await fs.readFile(filePath, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function buildV92Static(backendCacheVersion) {
  console.log('\n=== BẮT ĐẦU TẠO DATA TĨNH V9.5e (v95e-v3) CHO 16 MỐC LỊCH SỬ ===');
  const existing = await readJsonSafe(V92_FILE);
  const sameVersion = Boolean(
    existing
    && existing.schema_version === SCHEMA_VERSION
    && (!backendCacheVersion || existing.backend_cache_version === backendCacheVersion)
  );
  // Chỉ giữ lại điểm cũ nếu khớp cả schema lẫn cache_version từ Backend
  const points = (sameVersion && existing.points) ? { ...existing.points } : {};

  for (const item of V92_ITEMS) {
    if (isTimeBudgetExceeded()) {
      console.warn('Sắp chạm giới hạn thời gian -> Dừng lấy điểm V9.2 để kịp lưu dữ liệu.');
      break;
    }
    const pKey = pointKey(item.lat, item.lon, item.date);
    try {
      console.log(`[V9.5e Predict] ${item.id} (${item.date})...`);
      points[pKey] = await fetchPredictV95e(item.lat, item.lon, item.date, 1000);
    } catch (err) {
      console.error(`  -> Lỗi điểm ${item.id}: ${err.message}`);
    }
    await sleep(350);
  }

  const output = {
    schema_version: SCHEMA_VERSION,
    backend_cache_version: backendCacheVersion || null,
    version: 'v95e-static-3',
    generated_at: new Date().toISOString(),
    points
  };
  await fs.writeFile(V92_FILE, JSON.stringify(output, null, 2), 'utf8');
  console.log(`Đã lưu ${V92_FILE} (${Object.keys(points).length} điểm, cache_version=${backendCacheVersion || 'none'}).`);
}

async function buildDailyCache(backendCacheVersion) {
  const todayStr = getVnDateStr(0);
  console.log(`\n=== BẮT ĐẦU TẠO DAILY CACHE V9.5e (v95e-v3) CHO NGÀY ${todayStr} ===`);

  const points = {};
  let provinceHotspots = null;

  // Bước A: Tính sẵn 6 điểm nóng chiến lược bằng POST /predict (đủ risk_level & Exact Shapley)
  for (const z of STRATEGIC_ZONES) {
    if (isTimeBudgetExceeded()) break;
    const pKey = pointKey(z.lat, z.lon, todayStr);
    try {
      console.log(`[Daily Predict] ${z.label}...`);
      points[pKey] = await fetchPredictV95e(z.lat, z.lon, todayStr, 1000);
    } catch (err) {
      console.error(`  -> Lỗi điểm ${z.label}: ${err.message}`);
    }
    await sleep(350);
  }

  // Bước B: Gọi GET /api/province-hotspots?date=hôm_nay để lưu sẵn toàn bộ Lớp 3 + thống kê quy mô bão
  if (!isTimeBudgetExceeded()) {
    try {
      console.log(`[Daily Province Hotspots] GET /api/province-hotspots?date=${todayStr}...`);
      const provRes = await fetchJsonWithRetry(
        `${API_BASE}/api/province-hotspots?date=${encodeURIComponent(todayStr)}`,
        {},
        2,
        60000
      );
      if (provRes.ok && (!provRes.data.status || provRes.data.status === 'ok')) {
        const icons = Array.isArray(provRes.data.icons) ? provRes.data.icons : [];
        const rawCount = (provRes.data.raw_hotspot_count !== undefined && provRes.data.raw_hotspot_count !== null)
          ? Number(provRes.data.raw_hotspot_count)
          : null;
        const iconCount = (provRes.data.icon_count !== undefined && provRes.data.icon_count !== null)
          ? Number(provRes.data.icon_count)
          : icons.length;
        const extremeCount = (provRes.data.extreme_count !== undefined && provRes.data.extreme_count !== null)
          ? Number(provRes.data.extreme_count)
          : icons.filter((it) => String(it?.severity || '').toLowerCase() === 'extreme' || Number(it?.prob_pct ?? (Number(it?.prob) * 100)) >= 96).length;
        const highCount = (provRes.data.high_count !== undefined && provRes.data.high_count !== null)
          ? Number(provRes.data.high_count)
          : Math.max(0, iconCount - extremeCount);

        provinceHotspots = {
          icons,
          raw_hotspot_count: rawCount,
          icon_count: iconCount,
          extreme_count: extremeCount,
          high_count: highCount,
          meta_thresholds: provRes.data.meta_thresholds || null,
          weather_summary: provRes.data.weather_summary || '',
          source_mode: provRes.data.source_mode || 'forecast'
        };
        console.log(`Đã lấy /api/province-hotspots: raw=${rawCount ?? '-'}, hiển thị=${iconCount} (cực đoan=${extremeCount}, rất cao=${highCount}).`);
      } else {
        console.warn(`Lỗi /api/province-hotspots (HTTP ${provRes.status}).`);
      }
    } catch (err) {
      console.warn(`Không gọi được /api/province-hotspots: ${err.message}`);
    }
  }

  const output = {
    schema_version: SCHEMA_VERSION,
    backend_cache_version: backendCacheVersion || null,
    version: 'daily-cache-3',
    date: todayStr,
    generated_at: new Date().toISOString(),
    province_hotspots: provinceHotspots,
    points
  };

  await fs.writeFile(DAILY_FILE, JSON.stringify(output, null, 2), 'utf8');
  console.log(`Đã lưu ${DAILY_FILE} (${Object.keys(points).length} điểm, ${provinceHotspots ? provinceHotspots.icon_count : 0} icon toàn tỉnh, cache_version=${backendCacheVersion || 'none'}).`);
}

async function main() {
  const modeArg = process.argv.find((a) => a.startsWith('--mode='));
  const mode = modeArg ? modeArg.split('=')[1] : 'daily';

  await fs.mkdir(DATA_DIR, { recursive: true });
  const backendCacheVersion = await wakeUpRender();

  const existingV92 = await readJsonSafe(V92_FILE);
  const v92UpToDate = Boolean(
    existingV92
    && existingV92.schema_version === SCHEMA_VERSION
    && (!backendCacheVersion || existingV92.backend_cache_version === backendCacheVersion)
  );

  if (mode === 'all' || mode === 'v92' || !v92UpToDate) {
    await buildV92Static(backendCacheVersion);
  }
  if (mode === 'all' || mode === 'daily') {
    await buildDailyCache(backendCacheVersion);
  }

  console.log(`\nHoàn tất precompute V9.5e trong ${Math.round((Date.now() - START_TIME) / 1000)} giây.`);
}

main().catch((err) => {
  console.error('Lỗi nghiêm trọng khi precompute:', err);
  process.exit(1);
});