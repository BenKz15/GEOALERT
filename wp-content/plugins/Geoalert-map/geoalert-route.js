document.addEventListener('DOMContentLoaded', function () {
  var mapEl = document.getElementById('gar-map');
  if (!mapEl || typeof L === 'undefined') { return; }

  var API_BASE = 'https://geoalert-api.onrender.com';
  var OSRM_SERVERS = [
    'https://router.project-osrm.org/route/v1/driving',
    'https://routing.openstreetmap.de/routed-car/route/v1/driving'
  ];
  var VALHALLA_ROUTE_URL = 'https://valhalla1.openstreetmap.de/route';
  var DANGER_THRESHOLD = 85; // Ngưỡng Cảnh báo Đỏ theo chuẩn V9.5e (>= 85%)
  var HAZARD_SEGMENT_RADIUS_M = 400; // Tô màu đoạn đường lân cận điểm cảnh báo trên tuyến

  // Khung ranh giới tỉnh Lâm Đồng mới (mặc định 10.50-12.85°N, 107.10-109.10°E, cập nhật động từ /api/health)
  var coverageBbox = {
    min_lat: 10.50,
    max_lat: 12.85,
    min_lon: 107.10,
    max_lon: 109.10
  };
  var LAM_DONG_BOUNDS = L.latLngBounds(
    [coverageBbox.min_lat, coverageBbox.min_lon],
    [coverageBbox.max_lat, coverageBbox.max_lon]
  );

  // Các cặp đèo & trục quốc lộ tránh song song thực tế tại Lâm Đồng mở rộng (ưu tiên thử trước via-point vuông góc)
  var PASS_BYPASS_PAIRS = [
    {
      from: { lat: 11.896950, lon: 108.451639, radiusM: 4500 }, // Đèo Prenn
      vias: [
        { lat: 11.904572, lon: 108.463161 }, // Đèo Mimosa
        { lat: 11.874800, lon: 108.352400 }  // Đèo Tà Nung (ĐT725)
      ]
    },
    {
      from: { lat: 11.904572, lon: 108.463161, radiusM: 4500 }, // Đèo Mimosa
      vias: [
        { lat: 11.896950, lon: 108.451639 }, // Đèo Prenn
        { lat: 11.874800, lon: 108.352400 }  // Đèo Tà Nung (ĐT725)
      ]
    },
    {
      from: { lat: 11.287630, lon: 107.878439, radiusM: 15000 }, // Đèo Đa Mi (QL55)
      vias: [
        { lat: 11.577800, lon: 108.074500 }, // TT. Di Linh (QL20 -> QL28)
        { lat: 11.331500, lon: 108.067200 }, // Đèo Gia Bắc (QL28)
        { lat: 11.124500, lon: 107.685200 }  // TT. Lạc Tánh / Tánh Linh (ĐT713)
      ]
    },
    {
      from: { lat: 11.385000, lon: 108.075000, radiusM: 15000 }, // Đèo Gia Bắc (QL28)
      vias: [
        { lat: 11.287630, lon: 107.878439 }, // Đèo Đa Mi (QL55)
        { lat: 11.462000, lon: 108.348000 }  // Đèo Đại Ninh (QL28B)
      ]
    },
    {
      from: { lat: 11.455406, lon: 107.717100, radiusM: 8000 }, // Đèo Bảo Lộc (QL20)
      vias: [
        { lat: 11.564000, lon: 107.530500 }, // Đạ Tẻh / Đèo Con Ó (ĐT725 - ĐT721)
        { lat: 11.287630, lon: 107.878439 }  // Đèo Đa Mi (QL55)
      ]
    },
    {
      from: { lat: 11.462000, lon: 108.348000, radiusM: 12000 }, // Đèo Đại Ninh (QL28B)
      vias: [
        { lat: 11.385000, lon: 108.075000 }, // Đèo Gia Bắc (QL28)
        { lat: 11.835000, lon: 108.665000 }  // Đèo Ngoạn Mục / Sông Pha (QL27)
      ]
    },
    {
      from: { lat: 12.222164, lon: 108.772731, radiusM: 12000 }, // Đèo Khánh Lê (QL27C)
      vias: [
        { lat: 11.835000, lon: 108.665000 }  // Đèo Ngoạn Mục / Sông Pha (QL27)
      ]
    },
    {
      from: { lat: 11.874800, lon: 108.352400, radiusM: 6000 }, // Đèo Tà Nung (ĐT725)
      vias: [
        { lat: 11.896950, lon: 108.451639 }, // Đèo Prenn
        { lat: 11.904572, lon: 108.463161 }  // Đèo Mimosa
      ]
    }
  ];

  var map = L.map('gar-map', {
    attributionControl: false,
    zoomControl: false,
    minZoom: 7,
    maxZoom: 18
  });
  map.fitBounds(LAM_DONG_BOUNDS);

  var osmLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 18,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  var satLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 18,
    attribution: 'Tiles &copy; Esri'
  });

  L.control.layers(
    { 'Bản đồ đường phố': osmLayer, 'Ảnh vệ tinh': satLayer },
    {},
    { position: 'topright', collapsed: true }
  ).addTo(map);
  L.control.zoom({ position: 'bottomright' }).addTo(map);
  L.control.scale({ metric: true, imperial: false, position: 'bottomright' }).addTo(map);
  L.control.attribution({ position: 'bottomright', prefix: false }).addTo(map);

  // --- CSS bổ trợ cho Pill, Icon, Bảng tóm tắt 2 khối, Hover tuyến và nút Google Maps ---
  if (!document.getElementById('geoalert-route-pill-fix-styles')) {
    var pillStyle = document.createElement('style');
    pillStyle.id = 'geoalert-route-pill-fix-styles';
    pillStyle.textContent = [
      '.gar-route-pill-wrap {',
      '  background: transparent !important;',
      '  border: none !important;',
      '  width: auto !important;',
      '  height: auto !important;',
      '}',
      '.gar-route-pill {',
      '  display: inline-flex;',
      '  flex-direction: column;',
      '  align-items: flex-start;',
      '  justify-content: center;',
      '  width: max-content;',
      '  min-width: 96px;',
      '  padding: 5px 11px;',
      '  border-radius: 10px;',
      '  background: #ffffff;',
      '  border: 1.5px solid #3b5bff;',
      '  box-shadow: 0 3px 10px rgba(15, 23, 42, 0.22);',
      '  font-family: Manrope, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
      '  font-size: 13px;',
      '  font-weight: 800;',
      '  line-height: 1.25;',
      '  color: #172554;',
      '  white-space: nowrap;',
      '  transform: translate(-50%, -50%);',
      '  transition: opacity 0.18s ease, transform 0.18s ease, box-shadow 0.18s ease;',
      '}',
      '.gar-route-pill.is-alt {',
      '  border-color: #64748b;',
      '  color: #1e293b;',
      '  background: #f8fafc;',
      '  cursor: pointer;',
      '}',
      '.gar-route-pill.is-hovered {',
      '  transform: translate(-50%, -50%) scale(1.05);',
      '  box-shadow: 0 6px 16px rgba(23, 56, 181, 0.35);',
      '  border-color: #1738b5;',
      '  z-index: 500;',
      '}',
      '.gar-route-pill.is-dimmed {',
      '  opacity: 0.35;',
      '}',
      '.gar-route-pill small {',
      '  display: block;',
      '  margin-top: 2px;',
      '  font-family: Manrope, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
      '  font-size: 11.5px;',
      '  font-weight: 600;',
      '  line-height: 1.2;',
      '  color: #475569;',
      '  white-space: nowrap;',
      '}',
      '.gar-badge.is-yellow { background: #eab308; color: #1c1917; }',
      '.gar-rec-box.is-yellow { border-left-color: #eab308; background: #fefce8; color: #713f12; }',
      '.gar-hazard-tab.is-yellow { border-color: #fde047; background: #fefce8; color: #854d0e; }',
      '.gar-hazard-tab.is-yellow.is-active { background: #ca8a04; border-color: #ca8a04; color: #ffffff; }',
      '@keyframes garRedBlink {',
      '  0% { transform: scale(0.85); opacity: 0.95; }',
      '  70% { transform: scale(1.65); opacity: 0; }',
      '  100% { transform: scale(0.85); opacity: 0; }',
      '}',
      '@keyframes garTriFlash {',
      '  0%, 100% { filter: drop-shadow(0 2px 4px rgba(220, 38, 38, 0.65)); transform: scale(1); }',
      '  50% { filter: drop-shadow(0 0 9px rgba(239, 68, 68, 0.98)); transform: scale(1.08); }',
      '}',
      '.gar-tri-wrap {',
      '  position: relative;',
      '  width: 30px;',
      '  height: 28px;',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: center;',
      '}',
      '.gar-tri-wrap.is-extreme .gar-tri-svg {',
      '  filter: drop-shadow(0 0 6px rgba(250, 204, 21, 0.95));',
      '}',
      '.gar-pulse-ring {',
      '  position: absolute;',
      '  top: -3px;',
      '  left: -2px;',
      '  width: 34px;',
      '  height: 34px;',
      '  border-radius: 50%;',
      '  background: rgba(220, 38, 38, 0.45);',
      '  animation: garRedBlink 1.35s infinite;',
      '  pointer-events: none;',
      '}',
      '.gar-tri-svg {',
      '  position: relative;',
      '  z-index: 2;',
      '  animation: garTriFlash 1.35s infinite;',
      '}',
      '.gar-yellow-wrap {',
      '  position: relative;',
      '  width: 24px;',
      '  height: 22px;',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: center;',
      '}',
      '.gar-yellow-svg {',
      '  filter: drop-shadow(0 2px 3px rgba(146, 64, 14, 0.45));',
      '}',
      '.gar-gmap-btn {',
      '  display: inline-flex;',
      '  align-items: center;',
      '  justify-content: center;',
      '  gap: 6px;',
      '  width: 100%;',
      '  box-sizing: border-box;',
      '  margin-top: 10px;',
      '  padding: 9px 12px;',
      '  border: none;',
      '  border-radius: 9px;',
      '  background: #1F4D2B;',
      '  color: #ffffff !important;',
      '  font-family: Manrope, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;',
      '  font-size: 13px;',
      '  font-weight: 700;',
      '  text-decoration: none !important;',
      '  cursor: pointer;',
      '  box-shadow: 0 2px 6px rgba(31, 77, 43, 0.25);',
      '  transition: background 0.2s ease;',
      '}',
      '.gar-gmap-btn:hover {',
      '  background: #16381f;',
      '}',
      '.gar-least-risk-box {',
      '  margin-top: 8px;',
      '  padding: 9px 11px;',
      '  border-radius: 9px;',
      '  background: #f0fdf4;',
      '  border: 1px solid #86efac;',
      '  color: #14532d;',
      '  font-size: 12.5px;',
      '  line-height: 1.45;',
      '}',
      '.gar-warn-note-box {',
      '  margin: 0 0 9px;',
      '  padding: 8px 10px;',
      '  border-radius: 9px;',
      '  background: #fff7ed;',
      '  border: 1px solid #fdba74;',
      '  color: #9a3412;',
      '  font-size: 12px;',
      '  line-height: 1.45;',
      '}',
      '.gar-btn-wide {',
      '  display: block;',
      '  width: 100%;',
      '  box-sizing: border-box;',
      '  margin-top: 8px;',
      '  padding: 8px 10px;',
      '  border-radius: 9px;',
      '  border: 1.5px solid #2563eb;',
      '  background: #eff6ff;',
      '  color: #1d4ed8;',
      '  font-size: 12.5px;',
      '  font-weight: 700;',
      '  cursor: pointer;',
      '  font-family: inherit;',
      '}',
      '.gar-btn-wide:hover { background: #dbeafe; }',
      '.gar-btn-wide:disabled { opacity: 0.6; cursor: not-allowed; }',
      '.gar-yellow-note-bar {',
      '  margin: 0 0 9px;',
      '  padding: 7px 10px;',
      '  border-radius: 8px;',
      '  background: #fefce8;',
      '  border: 1px solid #fde047;',
      '  color: #854d0e;',
      '  font-size: 12px;',
      '  line-height: 1.4;',
      '}',
      '.gar-sec-box {',
      '  margin-bottom: 10px;',
      '  padding: 9px 10px;',
      '  border-radius: 10px;',
      '  background: #f8fafc;',
      '  border: 1px solid #e2e8f0;',
      '}',
      '.gar-sec-title {',
      '  font-size: 12px;',
      '  font-weight: 800;',
      '  color: #0f172a;',
      '  text-transform: uppercase;',
      '  letter-spacing: 0.25px;',
      '  margin-bottom: 6px;',
      '}',
      '.gar-seg-list {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 5px;',
      '}',
      '.gar-seg-item {',
      '  display: flex;',
      '  align-items: center;',
      '  gap: 7px;',
      '  width: 100%;',
      '  text-align: left;',
      '  padding: 6px 8px;',
      '  border-radius: 8px;',
      '  border: 1px solid #e2e8f0;',
      '  background: #ffffff;',
      '  font-family: inherit;',
      '  font-size: 12px;',
      '  font-weight: 700;',
      '  color: #1e293b;',
      '  cursor: pointer;',
      '  transition: border-color 0.15s ease, background 0.15s ease;',
      '}',
      '.gar-seg-item:hover {',
      '  border-color: #94a3b8;',
      '  background: #fff7ed;',
      '}',
      '.gar-seg-dot {',
      '  width: 10px;',
      '  height: 10px;',
      '  border-radius: 50%;',
      '  flex-shrink: 0;',
      '}',
      '.gar-seg-dot.is-very-high { background: #b91c1c; }',
      '.gar-seg-dot.is-caution { background: #f97316; }',
      '.gar-top-list {',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 6px;',
      '}',
      '.gar-top-btn {',
      '  display: flex;',
      '  align-items: center;',
      '  justify-content: space-between;',
      '  gap: 8px;',
      '  width: 100%;',
      '  text-align: left;',
      '  padding: 7px 9px;',
      '  border-radius: 8px;',
      '  border: 1.5px solid #fecaca;',
      '  background: #ffffff;',
      '  color: #0f172a;',
      '  font-family: inherit;',
      '  cursor: pointer;',
      '  transition: border-color 0.15s ease, background 0.15s ease;',
      '}',
      '.gar-top-btn:hover {',
      '  background: #fef2f2;',
      '  border-color: #dc2626;',
      '}',
      '.gar-top-btn.is-active {',
      '  background: #fef2f2;',
      '  border-color: #b91028;',
      '  box-shadow: 0 0 0 2px rgba(185, 16, 40, 0.14);',
      '}',
      '.gar-top-main {',
      '  min-width: 0;',
      '  display: flex;',
      '  flex-direction: column;',
      '  gap: 2px;',
      '}',
      '.gar-top-head {',
      '  font-size: 12.5px;',
      '  font-weight: 800;',
      '  color: #0f172a;',
      '}',
      '.gar-top-sub {',
      '  font-size: 11.5px;',
      '  font-weight: 600;',
      '  color: #475569;',
      '}',
      '.gar-top-pct {',
      '  flex-shrink: 0;',
      '  font-size: 12px;',
      '  font-weight: 800;',
      '  padding: 3px 7px;',
      '  border-radius: 999px;',
      '  background: #b91028;',
      '  color: #ffffff;',
      '}',
      '.gar-top-pct.is-extreme {',
      '  background: #7f1d1d;',
      '  color: #fef08a;',
      '}'
    ].join('\n');
    document.head.appendChild(pillStyle);
  }

  var leftStack = document.getElementById('gar-left-stack');
  if (leftStack) {
    L.DomEvent.disableClickPropagation(leftStack);
    L.DomEvent.disableScrollPropagation(leftStack);
  }

  var startInput = document.getElementById('gar-start-input');
  var endInput = document.getElementById('gar-end-input');
  var gpsBtn = document.getElementById('gar-gps-btn');
  var swapBtn = document.getElementById('gar-swap-btn');
  var goBtn = document.getElementById('gar-go-btn');
  var clearBtn = document.getElementById('gar-clear-btn');
  var suggestList = document.getElementById('gar-suggest-list');
  var infoCard = document.getElementById('gar-info-card');

  function getVnDateWithOffset(offsetDays) {
    var vnNow = new Date(Date.now() + 7 * 3600 * 1000);
    var d = new Date(vnNow.getTime() + (offsetDays || 0) * 86400 * 1000);
    return d.toISOString().slice(0, 10);
  }

  // --- ĐỒNG BỘ CACHE_VERSION & TỰ ĐỘNG DỌN SẠCH CACHE CŨ TRONG localStorage ---
  var STORAGE_PREFIX = 'ga_v95_v3_';
  var CACHE_VERSION_KEY = 'ga_backend_cache_version';

  function cleanupLegacyStorageCache() {
    try {
      var toRemove = [];
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf('ga_v95_') === 0 && k.indexOf(STORAGE_PREFIX) !== 0) {
          toRemove.push(k);
        }
      }
      toRemove.forEach(function (k) { window.localStorage.removeItem(k); });
    } catch (e) {}
  }
  cleanupLegacyStorageCache();

  var ROUTE_TTL_HISTORY_MS = 14 * 86400 * 1000; // Ngày lịch sử: lưu 14 ngày
  var ROUTE_TTL_LIVE_MS    = 90 * 60 * 1000;    // Hôm nay / dự báo: lưu 90 phút

  function clearAllGaStorageCache() {
    try {
      var toRemove = [];
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf('ga_v95_') === 0) {
          toRemove.push(k);
        }
      }
      toRemove.forEach(function (k) { window.localStorage.removeItem(k); });
    } catch (e) {}
  }

  function getTtlForDate(dateStr) {
    return (dateStr && dateStr < getVnDateWithOffset(0)) ? ROUTE_TTL_HISTORY_MS : ROUTE_TTL_LIVE_MS;
  }

  function storageGet(subKey) {
    try {
      var raw = window.localStorage.getItem(STORAGE_PREFIX + subKey);
      if (!raw) { return null; }
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') { return null; }
      if (parsed.exp && Date.now() > parsed.exp) {
        window.localStorage.removeItem(STORAGE_PREFIX + subKey);
        return null;
      }
      return parsed.val;
    } catch (e) {
      return null;
    }
  }

  function pruneStorageCache() {
    try {
      var entries = [];
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf(STORAGE_PREFIX) === 0) {
          var raw = window.localStorage.getItem(k);
          var ts = 0;
          var expired = false;
          try {
            var p = JSON.parse(raw);
            ts = (p && p.ts) ? p.ts : 0;
            if (p && p.exp && Date.now() > p.exp) { expired = true; }
          } catch (err) { expired = true; }
          entries.push({ key: k, ts: ts, expired: expired });
        }
      }
      entries.forEach(function (it) {
        if (it.expired) { window.localStorage.removeItem(it.key); }
      });
      var remaining = entries.filter(function (it) { return !it.expired; });
      remaining.sort(function (a, b) { return a.ts - b.ts; });
      var removeCount = Math.max(10, Math.ceil(remaining.length * 0.3));
      for (var j = 0; j < Math.min(removeCount, remaining.length); j++) {
        window.localStorage.removeItem(remaining[j].key);
      }
    } catch (e) {}
  }

  function storageSet(subKey, val, dateStr) {
    var payload;
    try {
      payload = JSON.stringify({
        ts: Date.now(),
        exp: Date.now() + getTtlForDate(dateStr),
        val: val
      });
      window.localStorage.setItem(STORAGE_PREFIX + subKey, payload);
    } catch (e) {
      pruneStorageCache();
      try {
        if (payload) { window.localStorage.setItem(STORAGE_PREFIX + subKey, payload); }
      } catch (e2) {}
    }
  }

  var dateInput = document.getElementById('gar-date-input');
  var liveBadgeEl = leftStack ? leftStack.querySelector('.gar-live-pill, .gar-live-badge, [data-gar-live-badge]') : null;

  if (!liveBadgeEl && leftStack) {
    var nodes = leftStack.querySelectorAll('span, div, button');
    for (var nIdx = 0; nIdx < nodes.length; nIdx++) {
      var txt = (nodes[nIdx].textContent || '').trim();
      if (txt.indexOf('Trực tiếp') !== -1 && nodes[nIdx].children.length === 0) {
        liveBadgeEl = nodes[nIdx];
        break;
      }
    }
  }

  function syncDateBadge(selectedDate) {
    var today = getVnDateWithOffset(0);
    if (!liveBadgeEl) { return; }
    if (!selectedDate || selectedDate === today) {
      liveBadgeEl.textContent = 'Trực tiếp (Hiện tại)';
    } else {
      liveBadgeEl.textContent = 'Ngày: ' + selectedDate;
    }
  }

  var initialDateStr = getVnDateWithOffset(0);
  var maxAllowedDateStr = getVnDateWithOffset(15);

  if (!dateInput && liveBadgeEl && liveBadgeEl.parentNode) {
    dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.id = 'gar-date-input';
    dateInput.style.cssText = 'padding:4px 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:12px;background:#fff;color:#0f172a;font-weight:600;margin-left:auto;';
    if (liveBadgeEl.nextSibling) {
      liveBadgeEl.parentNode.insertBefore(dateInput, liveBadgeEl.nextSibling);
    } else {
      liveBadgeEl.parentNode.appendChild(dateInput);
    }
  }

  function getTargetScanDateStr() {
    if (dateInput && dateInput.value) {
      return dateInput.value;
    }
    return getVnDateWithOffset(0);
  }

  var routeLayerGroup = L.layerGroup().addTo(map);
  var hazardSegmentLayerGroup = L.layerGroup().addTo(map);
  var yellowWarningLayerGroup = L.layerGroup().addTo(map);
  var hazardLayerGroup = L.layerGroup().addTo(map);
  var endpointLayerGroup = L.layerGroup().addTo(map);

  var state = {
    start: null,
    end: null,
    activeInput: 'start',
    isBusy: false,
    routes: [],
    activeRouteIdx: 0,
    hoveredRouteIdx: null,
    compareMode: false,
    selectedHazardIdx: 0,
    selectedYellowIdx: 0,
    wideDetourTried: false,
    triedDetourCoords: [],
    accumulatedDetourHazards: []
  };

  var routeVisualRefs = [];
  var suggestTimer = null;
  var routeSearchToken = 0;
  var activeSearchAbortCtrl = null;
  var scanRouteSessionCache = {};
  var provinceHotspotsMemCache = {};
  var provinceHotspotsInFlight = {};
  var detourPrefetch = null;

  function abortDetourPrefetch() {
    if (detourPrefetch && detourPrefetch.controller) {
      try { detourPrefetch.controller.abort(); } catch (e) {}
    }
    detourPrefetch = null;
  }

  function resetActiveAbortController() {
    if (activeSearchAbortCtrl) {
      try { activeSearchAbortCtrl.abort(); } catch (e) {}
      activeSearchAbortCtrl = null;
    }
    if (typeof AbortController !== 'undefined') {
      activeSearchAbortCtrl = new AbortController();
    }
    return activeSearchAbortCtrl ? activeSearchAbortCtrl.signal : null;
  }

  // Đọc động coverage_bbox & tự động dọn cache cũ theo cache_version từ GET /api/health
  function syncHealthMetadata() {
    fetch(API_BASE + '/api/health')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (info) {
        if (!info || typeof info !== 'object') { return; }

        var bb = info.coverage_bbox;
        if (bb) {
          var minLat = Number(bb.min_lat);
          var maxLat = Number(bb.max_lat);
          var minLon = Number(bb.min_lon);
          var maxLon = Number(bb.max_lon);
          if (![minLat, maxLat, minLon, maxLon].some(Number.isNaN)) {
            coverageBbox = { min_lat: minLat, max_lat: maxLat, min_lon: minLon, max_lon: maxLon };
            LAM_DONG_BOUNDS = L.latLngBounds([minLat, minLon], [maxLat, maxLon]);
          }
        }

        var remoteVer = (info.cache_version !== undefined && info.cache_version !== null)
          ? String(info.cache_version).trim()
          : '';
        if (!remoteVer) { return; }

        var storedVer = null;
        try { storedVer = window.localStorage.getItem(CACHE_VERSION_KEY); } catch (e) {}

        if (storedVer !== remoteVer) {
          clearAllGaStorageCache();
          try { window.localStorage.setItem(CACHE_VERSION_KEY, remoteVer); } catch (e) {}
          scanRouteSessionCache = {};
          provinceHotspotsMemCache = {};
          abortDetourPrefetch();
        }
      })
      .catch(function () {});
  }
  syncHealthMetadata();

  if (dateInput) {
    dateInput.max = maxAllowedDateStr;
    dateInput.value = initialDateStr;
    syncDateBadge(initialDateStr);
    dateInput.addEventListener('change', function () {
      var val = dateInput.value || getVnDateWithOffset(0);
      dateInput.max = getVnDateWithOffset(15);
      syncDateBadge(val);
      if (state.start && state.end && state.routes.length > 0 && !state.isBusy) {
        startRouteSearch();
      }
    });
  }

  function escapeHtml(str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatDistance(meters) {
    if (meters >= 1000) { return (meters / 1000).toFixed(1).replace('.', ',') + ' km'; }
    return Math.round(meters) + ' m';
  }

  function formatKm(kmVal) {
    var n = Number(kmVal);
    if (Number.isNaN(n)) { return '-'; }
    return n.toFixed(1).replace('.', ',') + ' km';
  }

  function formatDuration(seconds) {
    var mins = Math.max(1, Math.round(seconds / 60));
    if (mins < 60) { return mins + ' phút'; }
    var h = Math.floor(mins / 60);
    var m = mins % 60;
    return h + ' giờ' + (m > 0 ? (' ' + m + ' phút') : '');
  }

  function haversineM(lat1, lon1, lat2, lon2) {
    var R = 6371000;
    var toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad;
    var dLon = (lon2 - lon1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(1 - a, 0)));
  }

  function flatDistSqM(lat1, lon1, lat2, lon2, cosLat) {
    var dy = (lat2 - lat1) * 111320;
    var dx = (lon2 - lon1) * 111320 * cosLat;
    return dx * dx + dy * dy;
  }

  function bearingDeg(lat1, lon1, lat2, lon2) {
    var toRad = Math.PI / 180;
    var phi1 = lat1 * toRad;
    var phi2 = lat2 * toRad;
    var dLon = (lon2 - lon1) * toRad;
    var y = Math.sin(dLon) * Math.cos(phi2);
    var x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLon);
    var brng = Math.atan2(y, x) * (180 / Math.PI);
    return (brng + 360) % 360;
  }

  function angleDiffDeg(a, b) {
    var diff = Math.abs(a - b) % 360;
    return diff > 180 ? (360 - diff) : diff;
  }

  function distancePointToPolylineM(lat, lon, coords) {
    if (!Array.isArray(coords) || !coords.length) { return Infinity; }
    if (coords.length === 1) {
      return haversineM(lat, lon, coords[0][0], coords[0][1]);
    }
    var mPerLat = 111320;
    var mPerLon = 111320 * Math.max(Math.cos(lat * Math.PI / 180), 0.2);
    var px = lon * mPerLon;
    var py = lat * mPerLat;
    var minDistSq = Infinity;

    for (var i = 0; i < coords.length - 1; i++) {
      var ax = coords[i][1] * mPerLon;
      var ay = coords[i][0] * mPerLat;
      var bx = coords[i + 1][1] * mPerLon;
      var by = coords[i + 1][0] * mPerLat;
      var abx = bx - ax;
      var aby = by - ay;
      var lenSq = abx * abx + aby * aby;
      var dx, dy;
      if (lenSq <= 1e-6) {
        dx = px - ax;
        dy = py - ay;
      } else {
        var t = ((px - ax) * abx + (py - ay) * aby) / lenSq;
        if (t < 0) { t = 0; }
        else if (t > 1) { t = 1; }
        dx = px - (ax + t * abx);
        dy = py - (ay + t * aby);
      }
      var dSq = dx * dx + dy * dy;
      if (dSq < minDistSq) { minDistSq = dSq; }
    }
    return Math.sqrt(minDistSq);
  }

  function resamplePolylineUniform(coords, stepM) {
    if (!Array.isArray(coords) || !coords.length) { return []; }
    var out = [{ lat: coords[0][0], lon: coords[0][1], cumDist: 0 }];
    var totalDist = 0;
    var nextTarget = stepM;

    for (var i = 1; i < coords.length; i++) {
      var lat1 = coords[i - 1][0];
      var lon1 = coords[i - 1][1];
      var lat2 = coords[i][0];
      var lon2 = coords[i][1];
      var segLen = haversineM(lat1, lon1, lat2, lon2);
      if (segLen < 0.5) { continue; }

      while (totalDist + segLen >= nextTarget) {
        var remain = nextTarget - totalDist;
        var ratio = remain / segLen;
        out.push({
          lat: lat1 + (lat2 - lat1) * ratio,
          lon: lon1 + (lon2 - lon1) * ratio,
          cumDist: nextTarget
        });
        nextTarget += stepM;
      }
      totalDist += segLen;
    }

    var last = coords[coords.length - 1];
    var tail = out[out.length - 1];
    if (haversineM(tail.lat, tail.lon, last[0], last[1]) > 5) {
      out.push({ lat: last[0], lon: last[1], cumDist: totalDist });
    }
    return out;
  }

  // Chuẩn hóa chuỗi polyline OSRM xuống tối đa 1.500 điểm (giữ trọn đầu, cuối và khúc cua) để gửi POST /api/scan-route
  function preparePointsForScanRoute(coords, maxPts) {
    var limit = maxPts || 1500;
    if (!Array.isArray(coords) || coords.length < 2) { return []; }
    var filtered = [coords[0]];
    var last = coords[0];
    for (var i = 1; i < coords.length - 1; i++) {
      if (haversineM(last[0], last[1], coords[i][0], coords[i][1]) >= 25) {
        filtered.push(coords[i]);
        last = coords[i];
      }
    }
    var endPt = coords[coords.length - 1];
    if (filtered.length < 2 || haversineM(last[0], last[1], endPt[0], endPt[1]) > 1) {
      filtered.push(endPt);
    }

    if (filtered.length > limit) {
      var reduced = [];
      for (var k = 0; k < limit; k++) {
        var idx = Math.round((k * (filtered.length - 1)) / (limit - 1));
        reduced.push(filtered[idx]);
      }
      filtered = reduced;
    }
    return filtered.map(function (pt) {
      return { lat: Number(pt[0].toFixed(6)), lon: Number(pt[1].toFixed(6)) };
    });
  }

  // --- BỘ LỌC CHẤT LƯỢNG HÌNH HỌC TUYẾN ĐƯỜNG (CHẶN NHÁNH CỤT THẬT, KHÔNG LOẠI NHẦM CUA TAY ÁO ĐÈO DỐC) ---
  function analyzeRouteGeometryQuality(route, primaryRoute) {
    var coords = (route && Array.isArray(route.coords)) ? route.coords : [];
    if (coords.length < 2) {
      return { ok: false, reason: 'tuyến không hợp lệ', slowRoadRatio: 1 };
    }

    var distM = Number(route.distanceM) || 0;
    var durS = Number(route.durationS) || 0;
    var pDistM = (primaryRoute && Number(primaryRoute.distanceM)) ? Number(primaryRoute.distanceM) : distM;
    var pDurS = (primaryRoute && Number(primaryRoute.durationS)) ? Number(primaryRoute.durationS) : durS;

    var maxAllowedDist = Math.max(pDistM * 2.5, pDistM + 35000);
    var maxAllowedDur = Math.max(pDurS * 2.5, pDurS + 3000);
    if (distM > maxAllowedDist || durS > maxAllowedDur) {
      return { ok: false, reason: 'tuyến quá vòng so với tuyến chính', slowRoadRatio: 1 };
    }

    var avgKmh = (distM / 1000) / Math.max(0.01, durS / 3600);
    var pAvgKmh = (pDistM / 1000) / Math.max(0.01, pDurS / 3600);
    if (distM > 2000 && avgKmh < 12 && pAvgKmh > 20) {
      return { ok: false, reason: 'tốc độ trung bình quá thấp (đường nhánh hẹp)', slowRoadRatio: 1 };
    }

    var legs = Array.isArray(route.legs) ? route.legs : [];
    var slowDistM = 0;
    var cumStepDist = 0;

    for (var l = 0; l < legs.length; l++) {
      var steps = Array.isArray(legs[l].steps) ? legs[l].steps : [];
      for (var s = 0; s < steps.length; s++) {
        var st = steps[s];
        var stDist = Number(st.distance) || 0;
        var stDur = Number(st.duration) || 0;
        var man = st.maneuver || {};
        var isMidRoute = cumStepDist > 180 && (distM - cumStepDist) > 180;

        // Chỉ chặn thao tác quay đầu thật (type === 'uturn'), không chặn cua tay áo trên đèo (modifier === 'uturn')
        if (isMidRoute && man.type === 'uturn') {
          return { ok: false, reason: 'có thao tác quay đầu giữa tuyến', slowRoadRatio: 1 };
        }
        if (stDist >= 250 && stDur > 0) {
          var stKmh = (stDist / 1000) / (stDur / 3600);
          if (stKmh < 15) { slowDistM += stDist; }
        }
        cumStepDist += stDist;
      }
    }

    var slowRoadRatio = distM > 0 ? (slowDistM / distM) : 0;
    if (distM > 4000 && slowRoadRatio > 0.55) {
      return { ok: false, reason: 'quá nhiều đoạn đường nhánh hẹp/đường đất', slowRoadRatio: slowRoadRatio };
    }

    var stepM = distM > 100000 ? 50 : (distM > 60000 ? 40 : 30);
    var pts = resamplePolylineUniform(coords, stepM);
    var n = pts.length;
    if (n < 8) {
      return { ok: true, reason: 'ok', slowRoadRatio: slowRoadRatio };
    }

    var meanLat = pts[Math.floor(n / 2)].lat;
    var cosLat = Math.cos(meanLat * Math.PI / 180);

    var viaSplitDist = null;
    if (legs.length >= 2 && Number(legs[0].distance) > 0) {
      viaSplitDist = Number(legs[0].distance);
    }

    // Chỉ loại tại điểm trung gian nếu thực sự quay ngược trên CÙNG tim đường (<= 8-10 m) dài >= ~150 m
    if (viaSplitDist !== null) {
      var splitIdx = -1;
      for (var k = 0; k < n; k++) {
        if (pts[k].cumDist >= viaSplitDist) { splitIdx = k; break; }
      }
      if (splitIdx >= 3 && splitIdx <= n - 4) {
        var inBrng = bearingDeg(pts[splitIdx - 3].lat, pts[splitIdx - 3].lon, pts[splitIdx].lat, pts[splitIdx].lon);
        var outBrng = bearingDeg(pts[splitIdx].lat, pts[splitIdx].lon, pts[splitIdx + 3].lat, pts[splitIdx + 3].lon);
        var exactOverlap =
          flatDistSqM(pts[splitIdx - 1].lat, pts[splitIdx - 1].lon, pts[splitIdx + 1].lat, pts[splitIdx + 1].lon, cosLat) <= 64 &&
          flatDistSqM(pts[splitIdx - 2].lat, pts[splitIdx - 2].lon, pts[splitIdx + 2].lat, pts[splitIdx + 2].lon, cosLat) <= 81 &&
          flatDistSqM(pts[splitIdx - 3].lat, pts[splitIdx - 3].lon, pts[splitIdx + 3].lat, pts[splitIdx + 3].lon, cosLat) <= 100;
        if (angleDiffDeg(inBrng, outBrng) >= 150 && exactOverlap) {
          return { ok: false, reason: 'rẽ vào nhánh cụt tại điểm trung gian', slowRoadRatio: slowRoadRatio };
        }
      }
    }

    // Chỉ phát hiện nhánh cụt đi ra rồi quay lại trên CÙNG tim đường (<= 8 m, >= 3 bước liên tiếp) để không nhận nhầm cua tay áo đèo dốc
    var maxWindowPts = Math.min(n - 1, Math.ceil(4500 / stepM));
    for (var i = 0; i < n - 7; i++) {
      var pi = pts[i];
      var jEnd = Math.min(n - 1, i + maxWindowPts);
      for (var j = i + 6; j <= jEnd; j++) {
        var pj = pts[j];
        var dSq = flatDistSqM(pi.lat, pi.lon, pj.lat, pj.lon, cosLat);

        if (dSq <= 64) { // 8^2 (trùng sát tim đường)
          if (
            flatDistSqM(pts[i + 1].lat, pts[i + 1].lon, pts[j - 1].lat, pts[j - 1].lon, cosLat) <= 64 &&
            flatDistSqM(pts[i + 2].lat, pts[i + 2].lon, pts[j - 2].lat, pts[j - 2].lon, cosLat) <= 81 &&
            flatDistSqM(pts[i + 3].lat, pts[i + 3].lon, pts[j - 3].lat, pts[j - 3].lon, cosLat) <= 100
          ) {
            return { ok: false, reason: 'rẽ vào đường nhánh cụt rồi quay ra', slowRoadRatio: slowRoadRatio };
          }
        }
      }
    }

    return { ok: true, reason: 'ok', slowRoadRatio: slowRoadRatio };
  }

  // --- Tô màu đoạn tuyến trực tiếp từ mảng response.danger_segments (Đỏ đậm >=92% & Cam 85%-<92%) ---
  function renderColoredHazardSegments(route) {
    hazardSegmentLayerGroup.clearLayers();
    var segments = (route && Array.isArray(route.dangerSegments)) ? route.dangerSegments : [];
    if (!segments.length) { return; }

    function drawSegmentList(list, colorHex, weightPx, opacityVal, labelText) {
      list.forEach(function (seg) {
        if (!seg || !Array.isArray(seg.coords) || seg.coords.length < 2) { return; }
        var poly = L.polyline(seg.coords, {
          color: colorHex,
          weight: weightPx,
          opacity: opacityVal,
          lineJoin: 'round',
          lineCap: 'round'
        }).addTo(hazardSegmentLayerGroup);

        var rangeTxt = (seg.startKm !== null && seg.endKm !== null)
          ? ('Km ' + seg.startKm.toFixed(1).replace('.', ',') + ' – Km ' + seg.endKm.toFixed(1).replace('.', ','))
          : 'Đoạn cảnh báo';
        var lenTxt = (seg.lengthKm !== null) ? (' · dài ' + seg.lengthKm.toFixed(1).replace('.', ',') + ' km') : '';
        var peakTxt = (seg.maxProbPct !== null) ? (' · Đỉnh ' + seg.maxProbPct.toFixed(1).replace('.', ',') + '%') : '';
        poly.bindTooltip(labelText + ': ' + rangeTxt + lenTxt + peakTxt, { sticky: true });
      });
    }

    // Vẽ đoạn Cam (caution: 85% - <92%) trước, đoạn Đỏ đậm (very_high: >= 92%) đè nổi lên trên
    var cautionSegs = segments.filter(function (s) { return s.level !== 'very_high'; });
    var veryHighSegs = segments.filter(function (s) { return s.level === 'very_high'; });

    drawSegmentList(cautionSegs, '#f97316', 7, 0.96, 'Cảnh báo chú ý (85%–<92%)');
    drawSegmentList(veryHighSegs, '#b91c1c', 8.5, 0.98, 'Nguy cơ rất cao (≥92%)');
  }

  // --- Risk-Aware Routing: Tổng phơi nhiễm rủi ro (Σ L_i * R_i) & Chi phí cân bằng W = T * (1 + α * R_eff²) ---
  function computeRouteExposureMetrics(rt) {
    var hs = Array.isArray(rt && rt.hazards) ? rt.hazards : [];
    var segs = Array.isArray(rt && rt.dangerSegments) ? rt.dangerSegments : [];
    var redCount = hs.length;
    var extremeCount = hs.filter(function (item) {
      return Boolean(item.isExtreme) || String(item.severity || '').toLowerCase() === 'extreme' || Number(item.probPct) >= 96;
    }).length;

    var segDangerKm = 0;
    var segExposure = 0;
    var maxSegProb = 0;
    for (var s = 0; s < segs.length; s++) {
      var lenKm = Math.max(0, Number(segs[s].lengthKm) || 0);
      var sProb = Number(segs[s].maxProbPct) || (segs[s].level === 'very_high' ? 92 : 85);
      segDangerKm += lenKm;
      segExposure += lenKm * (sProb / 100);
      if (sProb > maxSegProb) { maxSegProb = sProb; }
    }

    var hazardExposure = 0;
    var maxHazProb = 0;
    for (var i = 0; i < hs.length; i++) {
      var p = Number(hs[i].probPct) || 92;
      if (p > maxHazProb) { maxHazProb = p; }
      var isExt = Boolean(hs[i].isExtreme) || String(hs[i].severity || '').toLowerCase() === 'extreme' || p >= 96;
      var wMult = isExt ? 1.5 : (hs[i].isPriority || p >= 92 ? 1.15 : 0.85);
      hazardExposure += 0.5 * (p / 100) * wMult;
    }

    var exposureKm = Math.max(segExposure, hazardExposure);
    var peakProbPct = Math.max(Number(rt && rt.maxProbPct) || 0, maxHazProb, maxSegProb);
    var rEff = 0;

    if (redCount === 0 && segs.length === 0) {
      rEff = 0;
    } else if (redCount === 0 && segs.length > 0) {
      rEff = Math.min(0.45, 0.20 + Math.min(0.25, exposureKm / 10));
    } else {
      var rPeak = Math.min(1, peakProbPct / 100);
      var rCount = Math.min(1, (extremeCount * 1.4 + (redCount - extremeCount) * 0.9) / 6);
      var rExp = Math.min(1, exposureKm / 5.5);
      rEff = Math.min(1, 0.40 * rPeak + 0.35 * rCount + 0.25 * rExp);
    }

    var durMin = Math.max(1, (Number(rt && rt.durationS) || 0) / 60);
    var alpha = 5;
    var slowPenalty = (Number(rt && rt.slowRoadRatio) || 0) * 10;
    var weightedCost = durMin * (1 + alpha * rEff * rEff) + slowPenalty;

    return {
      redCount: redCount,
      extremeCount: extremeCount,
      segCount: segs.length,
      segDangerKm: segDangerKm,
      exposureKm: exposureKm,
      peakProbPct: peakProbPct,
      rEff: rEff,
      weightedCost: weightedCost
    };
  }

  // --- Điểm tổng hợp An toàn (tách tầng Sạch / Cam / Đỏ) + Chi phí cân bằng Risk-Aware ---
  function computeRouteSafetyTimeScore(rt) {
    var m = computeRouteExposureMetrics(rt);
    var durMin = Math.max(1, (Number(rt && rt.durationS) || 0) / 60);
    var slowPenalty = (Number(rt && rt.slowRoadRatio) || 0) * 10;
    if (m.redCount === 0 && m.segCount === 0) {
      return durMin + slowPenalty;
    }
    if (m.redCount === 0 && m.segCount > 0) {
      return 10000 + m.weightedCost;
    }
    return 100000 + m.weightedCost;
  }

  function getLeastHazardousRouteIndex(routesList) {
    if (!Array.isArray(routesList) || !routesList.length) { return 0; }
    var bestIdx = 0;
    var bestScore = Infinity;

    routesList.forEach(function (rt, idx) {
      var score = computeRouteSafetyTimeScore(rt);
      if (score < bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  function buildGoogleMapsRouteUrl(route) {
    var coords = (route && Array.isArray(route.coords)) ? route.coords : [];
    var sPt = (route && route.startPt) ? route.startPt : state.start;
    var ePt = (route && route.endPt) ? route.endPt : state.end;
    var originPt = sPt
      ? [Number(sPt.lat), Number(sPt.lon)]
      : (coords.length ? coords[0] : null);
    var destPt = ePt
      ? [Number(ePt.lat), Number(ePt.lon)]
      : (coords.length ? coords[coords.length - 1] : null);

    if (!originPt || !destPt) {
      return 'https://www.google.com/maps';
    }

    var params = [
      'api=1',
      'origin=' + originPt[0].toFixed(6) + ',' + originPt[1].toFixed(6),
      'destination=' + destPt[0].toFixed(6) + ',' + destPt[1].toFixed(6),
      'travelmode=driving'
    ];

    if (coords.length >= 6 && (Number(route.distanceM) || 0) > 1500) {
      var uniformPts = resamplePolylineUniform(coords, Math.max(250, Math.round((route.distanceM || 2000) / 40)));
      if (uniformPts.length >= 5) {
        var wpCount = Math.min(4, Math.max(2, Math.floor((route.distanceM || 0) / 8000) + 1));
        var waypoints = [];
        for (var w = 1; w <= wpCount; w++) {
          var idx = Math.round((w * (uniformPts.length - 1)) / (wpCount + 1));
          var pt = uniformPts[idx];
          if (pt && !Number.isNaN(pt.lat) && !Number.isNaN(pt.lon)) {
            waypoints.push(Number(pt.lat).toFixed(6) + ',' + Number(pt.lon).toFixed(6));
          }
        }
        if (waypoints.length > 0) {
          params.push('waypoints=' + encodeURIComponent(waypoints.join('|')));
        }
      }
    }

    return 'https://www.google.com/maps/dir/?' + params.join('&');
  }

  function buildGoogleMapsLinkHtml(route, customLabel) {
    var url = buildGoogleMapsRouteUrl(route);
    var label = customLabel || '🗺️ Mở lộ trình an toàn trên Google Maps';
    return '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer" class="gar-gmap-btn">'
      + '<span>' + escapeHtml(label) + '</span>'
      + '</a>';
  }

  function buildConfirmGoogleMapsBtnHtml(routeIdx, btnLabel) {
    var idx = (routeIdx !== undefined && routeIdx !== null) ? routeIdx : state.activeRouteIdx;
    var text = btnLabel || '✅ Xác nhận lộ trình & mở Google Maps';
    return '<button type="button" class="gar-gmap-btn" id="gar-confirm-gmap-btn" data-gmap-ridx="' + idx + '">'
      + '<span>' + escapeHtml(text) + '</span>'
      + '</button>';
  }

  function bindConfirmGoogleMapsBtn() {
    var cBtn = document.getElementById('gar-confirm-gmap-btn');
    if (!cBtn) { return; }
    cBtn.addEventListener('click', function () {
      var idx = parseInt(cBtn.getAttribute('data-gmap-ridx'), 10);
      var targetRoute = state.routes[idx] || state.routes[state.activeRouteIdx];
      if (!targetRoute) { return; }
      var url = buildGoogleMapsRouteUrl(targetRoute);
      window.open(url, '_blank', 'noopener,noreferrer');
    });
  }

  function buildOutOfProvinceNoticeHtml(routeOrInfo) {
    if (!routeOrInfo || !routeOrInfo.hasOutOfProvince) { return ''; }
    var inKm = routeOrInfo.inScopeKm;
    var totKm = routeOrInfo.totalRouteKm;
    var scopeDetail = '';
    if (inKm !== undefined && inKm !== null && totKm !== undefined && totKm !== null) {
      if (Number(inKm) <= 0.01) {
        scopeDetail = ' Toàn bộ tuyến đường (' + formatKm(totKm) + ') nằm ngoài phạm vi đánh giá nên chưa có dữ liệu dự báo.';
      } else {
        scopeDetail = ' Đã quét <strong>' + formatKm(inKm) + ' / ' + formatKm(totKm) + '</strong> nằm trong phạm vi tỉnh Lâm Đồng; phần ngoài phạm vi chưa được quét dự báo.';
      }
    } else {
      scopeDetail = ' Tuyến đường bạn chọn có đoạn nằm ngoài ranh giới tỉnh nên phần ngoài phạm vi chưa được quét dự báo.';
    }

    return [
      '<div style="margin-top:8px;margin-bottom:9px;padding:10px 12px;border-radius:10px;background:#fef2f2;border:1.5px solid #b91c1c;border-left:4px solid #b91c1c;color:#7f1d1d;font-size:12.5px;line-height:1.5;box-shadow:0 2px 6px rgba(185,28,28,0.08);">',
      '  <div style="font-weight:800;font-size:13px;color:#b91c1c;margin-bottom:3px;display:flex;align-items:center;gap:6px;">',
      '    <span>⚠️</span><span>Phạm vi áp dụng: Tỉnh Lâm Đồng mở rộng</span>',
      '  </div>',
      '  <div>Hệ thống GEOALERT hiện đánh giá và cảnh báo sạt lở trong phạm vi <strong>tỉnh Lâm Đồng</strong>.' + scopeDetail + '</div>',
      '</div>'
    ].join('');
  }

  function applyHemisphere(val, dir, isLat, isVietnamese) {
    var num = Math.abs(val);
    if (!dir) { return val; }
    var d = dir.toUpperCase();
    if (isLat) {
      return (d === 'S' || (d === 'N' && isVietnamese)) ? -num : num;
    }
    return (d === 'W' || d === 'T') ? -num : num;
  }

  function parseCoordinates(raw) {
    var text = (raw || '').trim();

    var dmsRegex = /^(\d{1,3})\s*[°º]\s*(\d{1,2})\s*['′’]\s*(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|'')?\s*([BbNnSs])\s*[,;\s]+\s*(\d{1,3})\s*[°º]\s*(\d{1,2})\s*['′’]\s*(\d{1,2}(?:\.\d+)?)\s*(?:["″”]|'')?\s*([ĐđEeWwTt])$/;
    var dmsMatch = text.match(dmsRegex);
    if (dmsMatch) {
      var isViDms = /[BbĐđTt]/.test(dmsMatch[4] + dmsMatch[8]);
      var latDms = Number(dmsMatch[1]) + Number(dmsMatch[2]) / 60 + Number(dmsMatch[3]) / 3600;
      var lonDms = Number(dmsMatch[5]) + Number(dmsMatch[6]) / 60 + Number(dmsMatch[7]) / 3600;
      latDms = applyHemisphere(latDms, dmsMatch[4], true, isViDms);
      lonDms = applyHemisphere(lonDms, dmsMatch[8], false, isViDms);
      if (Math.abs(latDms) <= 90 && Math.abs(lonDms) <= 180) {
        return { lat: latDms, lon: lonDms };
      }
    }

    var ddRegex = /^([+-]?\d+(?:\.\d+)?)\s*[°º]?\s*([BbNnSs])?\s*[,;\s]+\s*([+-]?\d+(?:\.\d+)?)\s*[°º]?\s*([ĐđEeWwTt])?$/;
    var m = text.match(ddRegex);
    if (m) {
      var a = Number(m[1]), latDir = m[2] || '';
      var b = Number(m[3]), lonDir = m[4] || '';
      if (!Number.isNaN(a) && !Number.isNaN(b)) {
        if (!latDir && !lonDir && Math.abs(a) > 90 && Math.abs(a) <= 180 && Math.abs(b) <= 90) {
          return { lat: b, lon: a };
        }
        var isViDd = /[BbĐđTt]/.test(latDir + lonDir);
        var lat = applyHemisphere(a, latDir, true, isViDd);
        var lon = applyHemisphere(b, lonDir, false, isViDd);
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
          return { lat: lat, lon: lon };
        }
      }
    }
    return null;
  }

  function closeSuggest() {
    suggestList.classList.remove('is-open');
    suggestList.innerHTML = '';
  }

  function setEndpoint(which, lat, lon, label) {
    var obj = {
      lat: Number(lat),
      lon: Number(lon),
      label: label || (Number(lat).toFixed(5) + ', ' + Number(lon).toFixed(5))
    };
    if (which === 'start') {
      state.start = obj;
      startInput.value = obj.label;
    } else {
      state.end = obj;
      endInput.value = obj.label;
    }
    drawEndpoints();
  }

  function drawEndpoints() {
    endpointLayerGroup.clearLayers();
    if (state.start) {
      var startIcon = L.divIcon({
        className: '',
        html: '<div style="width:16px;height:16px;border-radius:50%;background:#2563eb;border:3px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.4);"></div>',
        iconSize: [16, 16],
        iconAnchor: [8, 8]
      });
      L.marker([state.start.lat, state.start.lon], { icon: startIcon })
        .bindTooltip('Điểm đi: ' + state.start.label)
        .addTo(endpointLayerGroup);
    }
    if (state.end) {
      var endIcon = L.divIcon({
        className: '',
        html: '<svg viewBox="0 0 24 36" width="30" height="42" xmlns="http://www.w3.org/2000/svg">'
            + '<path d="M12 0C5.4 0 0 5.4 0 12c0 9 12 24 12 24s12-15 12-24C24 5.4 18.6 0 12 0z" fill="#EA4335" stroke="#ffffff" stroke-width="1.5"/>'
            + '<circle cx="12" cy="12" r="4.5" fill="#7A1F18"/></svg>',
        iconSize: [30, 42],
        iconAnchor: [15, 42]
      });
      L.marker([state.end.lat, state.end.lon], { icon: endIcon })
        .bindTooltip('Điểm đến: ' + state.end.label)
        .addTo(endpointLayerGroup);
    }
  }

  async function fetchGeocode(query) {
    var coords = parseCoordinates(query);
    if (coords) {
      return [{ lat: coords.lat, lon: coords.lon, label: coords.lat.toFixed(5) + ', ' + coords.lon.toFixed(5) }];
    }
    var url = 'https://photon.komoot.io/api/?q=' + encodeURIComponent(query) + '&lat=11.75&lon=108.15&limit=5';
    var res = await fetch(url);
    var data = await res.json();
    var feats = (data && data.features) || [];
    return feats.map(function (f) {
      var p = f.properties || {};
      var c = f.geometry && f.geometry.coordinates;
      if (!c) { return null; }
      var parts = [p.name, p.street, p.district, p.city, p.state].filter(Boolean);
      return { lat: c[1], lon: c[0], label: parts.join(', ') || query };
    }).filter(Boolean);
  }

  function handleTyping(which, inputEl) {
    state.activeInput = which;
    if (which === 'start') { state.start = null; } else { state.end = null; }
    clearTimeout(suggestTimer);
    var q = inputEl.value.trim();
    if (q.length < 2) { closeSuggest(); return; }

    suggestTimer = setTimeout(async function () {
      try {
        var items = await fetchGeocode(q);
        suggestList.innerHTML = '';
        if (!items.length) { closeSuggest(); return; }
        items.forEach(function (it) {
          var li = document.createElement('li');
          li.textContent = it.label;
          li.addEventListener('click', function () {
            setEndpoint(which, it.lat, it.lon, it.label);
            closeSuggest();
            map.setView([it.lat, it.lon], Math.max(map.getZoom(), 12));
          });
          suggestList.appendChild(li);
        });
        suggestList.classList.add('is-open');
      } catch (e) {
        closeSuggest();
      }
    }, 280);
  }

  startInput.addEventListener('input', function () { handleTyping('start', startInput); });
  endInput.addEventListener('input', function () { handleTyping('end', endInput); });
  startInput.addEventListener('focus', function () { state.activeInput = 'start'; });
  endInput.addEventListener('focus', function () { state.activeInput = 'end'; });

  map.on('click', function (e) {
    if (state.isBusy) { return; }
    closeSuggest();
    if (!state.start) {
      setEndpoint('start', e.latlng.lat, e.latlng.lng, '');
    } else if (!state.end) {
      setEndpoint('end', e.latlng.lat, e.latlng.lng, '');
    } else {
      setEndpoint(state.activeInput || 'end', e.latlng.lat, e.latlng.lng, '');
    }
  });

  gpsBtn.addEventListener('click', function () {
    if (!navigator.geolocation || state.isBusy) { return; }
    startInput.placeholder = 'Đang lấy tọa độ GPS...';
    navigator.geolocation.getCurrentPosition(
      function (pos) {
        setEndpoint('start', pos.coords.latitude, pos.coords.longitude, 'Vị trí hiện tại của bạn');
        map.setView([pos.coords.latitude, pos.coords.longitude], 13);
        startInput.placeholder = 'Chọn điểm đi hoặc tọa độ...';
      },
      function () {
        startInput.placeholder = 'Chọn điểm đi hoặc tọa độ...';
      },
      { enableHighAccuracy: true, timeout: 9000 }
    );
  });

  swapBtn.addEventListener('click', function () {
    if (state.isBusy) { return; }
    var tmp = state.start;
    state.start = state.end;
    state.end = tmp;
    startInput.value = state.start ? state.start.label : '';
    endInput.value = state.end ? state.end.label : '';
    drawEndpoints();
    if (state.start && state.end && state.routes.length > 0) {
      startRouteSearch();
    }
  });

  clearBtn.addEventListener('click', function () {
    routeSearchToken++;
    abortDetourPrefetch();
    if (activeSearchAbortCtrl) {
      try { activeSearchAbortCtrl.abort(); } catch (e) {}
      activeSearchAbortCtrl = null;
    }
    clearTimeout(suggestTimer);
    state.isBusy = false;
    goBtn.disabled = false;
    state.start = null;
    state.end = null;
    state.routes = [];
    state.activeRouteIdx = 0;
    state.hoveredRouteIdx = null;
    state.compareMode = false;
    state.selectedHazardIdx = 0;
    state.selectedYellowIdx = 0;
    state.wideDetourTried = false;
    state.triedDetourCoords = [];
    state.accumulatedDetourHazards = [];
    routeVisualRefs = [];
    startInput.value = '';
    endInput.value = '';
    startInput.placeholder = 'Chọn điểm đi hoặc tọa độ...';
    closeSuggest();
    routeLayerGroup.clearLayers();
    hazardSegmentLayerGroup.clearLayers();
    yellowWarningLayerGroup.clearLayers();
    hazardLayerGroup.clearLayers();
    endpointLayerGroup.clearLayers();
    infoCard.classList.remove('is-open');
    infoCard.innerHTML = '';
  });

  function showLoadingPanel(msg, token) {
    if (token !== undefined && token !== routeSearchToken) { return; }
    infoCard.innerHTML = '<div class="gar-loading"><div class="gar-spinner"></div><span>' + escapeHtml(msg) + '</span></div>';
    infoCard.classList.add('is-open');
  }

  function fetchWithTimeout(url, options, timeoutMs, parentSignal) {
    return new Promise(function (resolve, reject) {
      if (parentSignal && parentSignal.aborted) {
        var abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        reject(abortErr);
        return;
      }

      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timedOut = false;
      var timer = ctrl ? setTimeout(function () {
        timedOut = true;
        try { ctrl.abort(); } catch (e) {}
      }, timeoutMs || 15000) : null;

      var onParentAbort = function () {
        if (ctrl) { try { ctrl.abort(); } catch (e) {} }
      };
      if (parentSignal && parentSignal.addEventListener) {
        parentSignal.addEventListener('abort', onParentAbort, { once: true });
      }

      var reqOpts = Object.assign({}, options || {});
      if (ctrl) { reqOpts.signal = ctrl.signal; }

      fetch(url, reqOpts)
        .then(function (res) {
          if (timer) { clearTimeout(timer); }
          if (parentSignal && parentSignal.removeEventListener) {
            parentSignal.removeEventListener('abort', onParentAbort);
          }
          resolve(res);
        })
        .catch(function (err) {
          if (timer) { clearTimeout(timer); }
          if (parentSignal && parentSignal.removeEventListener) {
            parentSignal.removeEventListener('abort', onParentAbort);
          }
          if (timedOut) {
            var tErr = new Error('Timeout');
            tErr.name = 'TimeoutError';
            reject(tErr);
          } else {
            reject(err);
          }
        });
    });
  }

  // --- ĐỊNH TUYẾN OSRM BỀN VỮNG: đua song song 2 máy chủ (timeout 4,5s), tự hạ alternatives/steps nếu cần ---
  function raceOsrmServerBatch(urls, timeoutMs, parentSignal) {
    return new Promise(function (resolve) {
      var batchCtrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var batchSignal = batchCtrl ? batchCtrl.signal : parentSignal;
      var onParentAbort = function () {
        if (batchCtrl) { try { batchCtrl.abort(); } catch (e) {} }
      };
      if (batchCtrl && parentSignal && parentSignal.addEventListener) {
        if (parentSignal.aborted) {
          onParentAbort();
        } else {
          parentSignal.addEventListener('abort', onParentAbort, { once: true });
        }
      }

      var settled = false;
      var remaining = urls.length;
      var lastHttpStatus = 0;
      var lastOsrmCode = '';
      var aborted = false;

      function cleanup() {
        if (batchCtrl && parentSignal && parentSignal.removeEventListener) {
          parentSignal.removeEventListener('abort', onParentAbort);
        }
      }

      function finish(resultObj) {
        if (settled) { return; }
        settled = true;
        cleanup();
        if (resultObj.routes && batchCtrl) {
          try { batchCtrl.abort(); } catch (e) {}
        }
        resolve(resultObj);
      }

      if (!remaining) {
        finish({ routes: null, lastHttpStatus: 0, lastOsrmCode: '', aborted: false });
        return;
      }

      urls.forEach(function (url) {
        fetchWithTimeout(url, {}, timeoutMs, batchSignal)
          .then(function (res) {
            if (!res.ok) {
              lastHttpStatus = res.status;
              return null;
            }
            return res.json();
          })
          .then(function (data) {
            if (settled) { return; }
            if (data && data.code === 'Ok' && Array.isArray(data.routes) && data.routes.length) {
              finish({
                routes: data.routes.map(function (r) {
                  return {
                    coords: r.geometry.coordinates.map(function (c) { return [c[1], c[0]]; }),
                    distanceM: r.distance,
                    durationS: r.duration,
                    legs: Array.isArray(r.legs) ? r.legs : []
                  };
                }),
                lastHttpStatus: lastHttpStatus,
                lastOsrmCode: lastOsrmCode,
                aborted: false
              });
              return;
            }
            if (data && data.code) {
              lastOsrmCode = String(data.code);
            }
            remaining--;
            if (remaining <= 0) {
              finish({ routes: null, lastHttpStatus: lastHttpStatus, lastOsrmCode: lastOsrmCode, aborted: aborted });
            }
          })
          .catch(function (err) {
            if (settled) { return; }
            if (err && err.name === 'AbortError' && parentSignal && parentSignal.aborted) {
              aborted = true;
              finish({ routes: null, lastHttpStatus: lastHttpStatus, lastOsrmCode: lastOsrmCode, aborted: true });
              return;
            }
            remaining--;
            if (remaining <= 0) {
              finish({ routes: null, lastHttpStatus: lastHttpStatus, lastOsrmCode: lastOsrmCode, aborted: aborted });
            }
          });
      });
    });
  }

  async function fetchOsrmRoutes(waypoints, options) {
    var opts = options || {};
    var coordStr = waypoints.map(function (pt) {
      return Number(pt.lon).toFixed(6) + ',' + Number(pt.lat).toFixed(6);
    }).join(';');
    var wantAlt = (waypoints.length === 2) && (opts.alternatives !== false && opts.alternatives !== 'false');
    var wantSteps = Boolean(opts.withSteps);
    var parentSignal = opts.signal || null;
    var timeoutMs = Number(opts.timeoutMs) || 4500;

    var altTries = wantAlt ? ['true', 'false'] : ['false'];
    var stepTries = wantSteps ? ['true', 'false'] : ['false'];
    var lastHttpStatus = 0;
    var lastOsrmCode = '';

    for (var sIdx = 0; sIdx < stepTries.length; sIdx++) {
      for (var aIdx = 0; aIdx < altTries.length; aIdx++) {
        if (parentSignal && parentSignal.aborted) {
          var abErr = new Error('Aborted');
          abErr.name = 'AbortError';
          throw abErr;
        }

        var suffix = '/' + coordStr
          + '?overview=full&geometries=geojson'
          + '&alternatives=' + altTries[aIdx]
          + '&steps=' + stepTries[sIdx]
          + ((waypoints.length > 2 && sIdx === 0) ? '&continue_straight=true' : '');

        var urls = OSRM_SERVERS.map(function (srv) { return srv + suffix; });
        var batchRes = await raceOsrmServerBatch(urls, timeoutMs, parentSignal);

        if (batchRes.aborted || (parentSignal && parentSignal.aborted)) {
          var abErr2 = new Error('Aborted');
          abErr2.name = 'AbortError';
          throw abErr2;
        }
        if (batchRes.routes && batchRes.routes.length) {
          return batchRes.routes;
        }
        if (batchRes.lastHttpStatus) { lastHttpStatus = batchRes.lastHttpStatus; }
        if (batchRes.lastOsrmCode) { lastOsrmCode = batchRes.lastOsrmCode; }
      }
    }

    if (lastOsrmCode === 'NoRoute' || lastOsrmCode === 'NoSegment') {
      throw new Error('Không có đường ô tô kết nối giữa hai tọa độ này (hãy đặt điểm gần mặt đường giao thông hơn).');
    }
    if (lastHttpStatus) {
      throw new Error('Máy chủ định tuyến bản đồ đang bận (HTTP ' + lastHttpStatus + '). Vui lòng bấm tìm lại sau vài giây.');
    }
    throw new Error('Không thể kết nối máy chủ định tuyến lúc này. Vui lòng kiểm tra mạng và thử lại.');
  }

  function toSmPctValue(inputs) {
    if (!inputs) { return null; }
    if (inputs.sm_sat_pct !== undefined && inputs.sm_sat_pct !== null) {
      return Number(inputs.sm_sat_pct);
    }
    if (inputs.sm_sat !== undefined && inputs.sm_sat !== null) {
      var v = Number(inputs.sm_sat);
      if (Number.isNaN(v)) { return null; }
      return v <= 2.0 ? (v * 100) : v;
    }
    return null;
  }

  function buildSimpleWhyV95e(inputs, isYellow) {
    var inp = inputs || {};
    var parts = [];
    if (inp.slope_eff_deg !== undefined && inp.slope_eff_deg !== null) {
      parts.push('độ dốc hiệu dụng ' + Number(inp.slope_eff_deg).toFixed(1) + '°');
    }
    if (inp.rain_3d_mm !== undefined && inp.rain_3d_mm !== null && Number(inp.rain_3d_mm) > 0) {
      parts.push('mưa 3 ngày ' + Number(inp.rain_3d_mm).toFixed(1) + ' mm');
    }
    if (inp.rain_15d_mm !== undefined && inp.rain_15d_mm !== null && Number(inp.rain_15d_mm) > 0) {
      parts.push('mưa 15 ngày ' + Number(inp.rain_15d_mm).toFixed(1) + ' mm');
    }
    var smPct = toSmPctValue(inp);
    if (smPct !== null && !Number.isNaN(smPct)) {
      parts.push('bão hòa ẩm đất ' + smPct.toFixed(0) + '%' + (smPct > 100 ? ' (vượt ngưỡng P98)' : ''));
    }
    if (!parts.length) {
      return isYellow
        ? 'Khu vực đồi dốc có độ ẩm đất và lượng mưa tích lũy đạt ngưỡng cần chú ý quan sát.'
        : 'Độ dốc vách taluy kết hợp lượng mưa và độ bão hòa ẩm đất hiện tại ở mức cao.';
    }
    return (isYellow ? 'Cần chú ý quan sát do ' : 'Nguy cơ tăng cao chủ yếu do ') + parts.join(', ') + '.';
  }

  function buildPhysFactorsList(inputs) {
    var inp = inputs || {};
    var out = [];
    if (inp.slope_eff_deg !== undefined && inp.slope_eff_deg !== null) {
      out.push({ label: 'Dốc hiệu dụng', value: Number(inp.slope_eff_deg).toFixed(1), unit: '°' });
    }
    if (inp.rain_1d_mm !== undefined && inp.rain_1d_mm !== null) {
      out.push({ label: 'Mưa 1 ngày', value: Number(inp.rain_1d_mm).toFixed(1), unit: ' mm' });
    }
    if (inp.rain_3d_mm !== undefined && inp.rain_3d_mm !== null) {
      out.push({ label: 'Mưa 3 ngày', value: Number(inp.rain_3d_mm).toFixed(1), unit: ' mm' });
    }
    if (inp.rain_15d_mm !== undefined && inp.rain_15d_mm !== null) {
      out.push({ label: 'Mưa 15 ngày', value: Number(inp.rain_15d_mm).toFixed(1), unit: ' mm' });
    }
    var smPct = toSmPctValue(inp);
    if (smPct !== null && !Number.isNaN(smPct)) {
      out.push({
        label: 'Ẩm đất SM_Sat',
        value: smPct.toFixed(0) + (smPct > 100 ? '% (vượt P98)' : '%'),
        unit: ''
      });
    }
    return out;
  }

  function buildRecommendation(probPct, isPriority, isYellow, isExtreme, severity) {
    var sev = (typeof severity === 'string') ? severity.trim().toLowerCase() : '';
    if (isYellow) {
      return 'Cảnh báo Vàng (55% – <85%): Đoạn đường có nguy cơ trượt lở cục bộ mức trung bình. Giảm tốc độ, giữ khoảng cách và chú ý quan sát vách taluy khi trời mưa.';
    }
    if (isExtreme || sev === 'extreme') {
      return 'Cảnh báo Cực đoan (≥96% + mưa lớn): Đoạn đường có nguy cơ trượt lở đặc biệt nghiêm trọng. Tuyệt đối tránh lưu thông qua điểm này, đổi tuyến đường hoặc tạm dừng chuyến đi.';
    }
    if (sev === 'high' || (!sev && (isPriority || probPct >= 92))) {
      return 'Cảnh báo Rất cao (Lõi ≥92%): Đoạn đường có nguy cơ trượt lở rất nghiêm trọng. Khuyến cáo đổi tuyến đường tránh khu vực này hoặc tạm hoãn di chuyển qua đèo.';
    }
    return 'Chú ý giảm tốc (85–<92%): Đoạn đường có nguy cơ sạt lở cao. Nên cân nhắc đổi sang tuyến đường thay thế hoặc giảm tốc độ, chú ý quan sát vách taluy.';
  }

  function mapScanRouteItem(raw, dateStr, isYellow, fallbackRank) {
    var rawProb = (raw.prob_pct !== undefined && raw.prob_pct !== null)
      ? Number(raw.prob_pct)
      : (Number(raw.prob) <= 1.0001 ? Number(raw.prob) * 100 : Number(raw.prob));
    var probPct = Number.isNaN(rawProb) ? (isYellow ? 65 : DANGER_THRESHOLD) : rawProb;

    var stdPct = null;
    if (raw.std_pct !== undefined && raw.std_pct !== null) {
      stdPct = Number(raw.std_pct);
    } else if (raw.std !== undefined && raw.std !== null) {
      var s = Number(raw.std);
      stdPct = Number.isNaN(s) ? null : (s <= 1.0001 ? s * 100 : s);
    }

    var lat = Number(raw.lat);
    var lon = Number(raw.lon);
    var snapLat = (raw.snap_lat !== undefined && raw.snap_lat !== null && !Number.isNaN(Number(raw.snap_lat)))
      ? Number(raw.snap_lat) : lat;
    var snapLon = (raw.snap_lon !== undefined && raw.snap_lon !== null && !Number.isNaN(Number(raw.snap_lon)))
      ? Number(raw.snap_lon) : lon;

    var rankNum = (raw.rank !== undefined && raw.rank !== null && !Number.isNaN(Number(raw.rank)))
      ? Number(raw.rank)
      : (fallbackRank || null);
    var slopeEffDeg = (raw.inputs && raw.inputs.slope_eff_deg !== undefined && raw.inputs.slope_eff_deg !== null && !Number.isNaN(Number(raw.inputs.slope_eff_deg)))
      ? Number(raw.inputs.slope_eff_deg)
      : null;

    var rawSev = (raw && typeof raw.severity === 'string') ? raw.severity.trim().toLowerCase() : '';
    var isExtreme = !isYellow && (rawSev ? (rawSev === 'extreme') : (probPct >= 96));
    var severity = rawSev || (isExtreme ? 'extreme' : (isYellow ? 'caution' : ((Boolean(raw.is_priority_hotspot) || probPct >= 92) ? 'high' : 'caution')));
    var isPriority = !isYellow && (severity === 'extreme' || severity === 'high');
    var levelText = isYellow
      ? 'Chú ý quan sát (Cảnh báo Vàng)'
      : (isExtreme ? 'Cực đoan (≥96% + mưa lớn)' : (severity === 'high' ? 'Rất cao (Lõi ≥92%)' : 'Chú ý giảm tốc (85–<92%)'));

    return {
      rank: rankNum,
      lat: lat,
      lon: lon,
      snapLat: snapLat,
      snapLon: snapLon,
      routeKm: (raw.route_km !== undefined && raw.route_km !== null) ? Number(raw.route_km) : null,
      distToRouteM: (raw.dist_to_route_m !== undefined && raw.dist_to_route_m !== null) ? Math.round(Number(raw.dist_to_route_m)) : null,
      slopeEffDeg: slopeEffDeg,
      date: dateStr,
      probPct: probPct,
      stdPct: stdPct,
      severity: severity,
      isYellow: Boolean(isYellow),
      isPriority: isPriority,
      isExtreme: isExtreme,
      levelText: levelText,
      sourceTier: raw.source_tier || '',
      whySimple: buildSimpleWhyV95e(raw.inputs, isYellow),
      factors: buildPhysFactorsList(raw.inputs),
      recommendation: buildRecommendation(probPct, isPriority, isYellow, isExtreme, severity)
    };
  }

  function buildScanRouteCacheKey(pts, targetDateStr) {
    if (!Array.isArray(pts) || pts.length < 2) { return ''; }
    var p1 = pts[Math.floor((pts.length - 1) * 0.25)];
    var p2 = pts[Math.floor((pts.length - 1) * 0.5)];
    var p3 = pts[Math.floor((pts.length - 1) * 0.75)];
    var last = pts[pts.length - 1];
    return [
      'driver_v3',
      targetDateStr,
      pts[0].lat.toFixed(4), pts[0].lon.toFixed(4),
      p1.lat.toFixed(3), p1.lon.toFixed(3),
      p2.lat.toFixed(3), p2.lon.toFixed(3),
      p3.lat.toFixed(3), p3.lon.toFixed(3),
      last.lat.toFixed(4), last.lon.toFixed(4)
    ].join('_');
  }

  // Quét liên tục 100% hành lang tuyến đường qua POST /api/scan-route (chuẩn góc nhìn tài xế)
  async function scanRouteWithBackend(coords, token, parentSignal, options) {
    var opts = options || {};
    var silent = Boolean(opts.silent);
    var targetDateStr = getTargetScanDateStr();
    var currentMaxDate = getVnDateWithOffset(15);
    if (dateInput) { dateInput.max = currentMaxDate; }
    if (targetDateStr > currentMaxDate) {
      throw new Error('Ngày chọn (' + targetDateStr + ') vượt quá giới hạn dự báo tối đa +15 ngày (' + currentMaxDate + ').');
    }

    var pts = preparePointsForScanRoute(coords, 1500);
    if (pts.length < 2) {
      return {
        hazards: [],
        yellowWarnings: [],
        dangerSegments: [],
        maxProbPct: 0,
        hasOutOfProvince: false,
        inScopeKm: 0,
        totalRouteKm: 0,
        scanMode: 'none',
        maxRiskTier: 'low'
      };
    }

    var cacheKey = buildScanRouteCacheKey(pts, targetDateStr);
    if (scanRouteSessionCache[cacheKey]) {
      return scanRouteSessionCache[cacheKey];
    }

    var storedScan = storageGet('rt_' + cacheKey);
    if (storedScan && typeof storedScan === 'object' && Array.isArray(storedScan.hazards)) {
      scanRouteSessionCache[cacheKey] = storedScan;
      return storedScan;
    }

    var bodyStr = JSON.stringify({
      date: targetDateStr,
      points: pts,
      corridor_m: 75,
      nms_m: 2500,
      min_prob: 0.92,
      max_alerts: 6,
      max_yellow: 0,
      gap_min_km: 1.0,
      gee_gap_mode: 'smart',
      enable_gee_fallback: true
    });

    var coldTimer = silent ? null : setTimeout(function () {
      if (token === routeSearchToken) {
        showLoadingPanel('Đang khởi động máy chủ dự báo và quét hành lang 30m (có thể mất 20–40 giây ở lần đầu)...', token);
      }
    }, 3500);

    var res = null;
    var data = {};
    var lastErr = null;

    try {
      for (var attempt = 1; attempt <= 2; attempt++) {
        try {
          res = await fetchWithTimeout(
            API_BASE + '/api/scan-route',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: bodyStr
            },
            100000,
            parentSignal
          );
          data = await res.json().catch(function () { return {}; });
          if (token !== undefined && token !== routeSearchToken) { return null; }

          // Chỉ retry khi Render trả 502/504 (gateway cold-start), không retry 400 hay 503 báo thiếu thời tiết tường minh
          if ((res.status === 502 || res.status === 504) && attempt < 2) {
            await new Promise(function (r) { setTimeout(r, 2500); });
            continue;
          }
          break;
        } catch (err) {
          if (err && err.name === 'AbortError') { throw err; }
          lastErr = err;
          if (attempt < 2) {
            await new Promise(function (r) { setTimeout(r, 2500); });
            continue;
          }
          throw new Error('Không thể kết nối máy chủ dự báo sạt lở lúc này. Vui lòng thử lại sau vài giây.');
        }
      }
    } finally {
      if (coldTimer) { clearTimeout(coldTimer); }
    }

    if (!res) {
      throw lastErr || new Error('Tạm gián đoạn dịch vụ quét sạt lở — chưa thể đánh giá tuyến đường lúc này.');
    }
    if (token !== undefined && token !== routeSearchToken) { return null; }

    if (!res.ok || (data.status && data.status !== 'ok')) {
      var errMsg = (data.detail && data.detail.message)
        || (typeof data.detail === 'string' ? data.detail : '')
        || data.message
        || 'Tạm gián đoạn dịch vụ quét sạt lở — chưa thể đánh giá tuyến đường lúc này.';
      throw new Error(errMsg);
    }

    var redList = (Array.isArray(data.alerts) ? data.alerts : []).map(function (it, idx) {
      return mapScanRouteItem(it, targetDateStr, false, idx + 1);
    });
    var yellowList = (Array.isArray(data.yellow_warnings) ? data.yellow_warnings : []).map(function (it, idx) {
      return mapScanRouteItem(it, targetDateStr, true, idx + 1);
    });

    // Giữ đúng thứ tự xếp hạng từ nguy hiểm nhất xuống thấp nhất (rank 1, 2, 3...)
    redList.sort(function (a, b) {
      if (a.rank !== null && b.rank !== null && a.rank !== b.rank) { return a.rank - b.rank; }
      return b.probPct - a.probPct;
    });
    yellowList.sort(function (a, b) {
      if (a.routeKm !== null && b.routeKm !== null) { return a.routeKm - b.routeKm; }
      return b.probPct - a.probPct;
    });

    var dangerSegments = (Array.isArray(data.danger_segments) ? data.danger_segments : []).map(function (seg) {
      var segCoords = Array.isArray(seg && seg.coords) ? seg.coords : [];
      return {
        coords: segCoords,
        startKm: (seg && seg.start_km !== undefined && seg.start_km !== null) ? Number(seg.start_km) : null,
        endKm: (seg && seg.end_km !== undefined && seg.end_km !== null) ? Number(seg.end_km) : null,
        lengthKm: (seg && seg.length_km !== undefined && seg.length_km !== null) ? Number(seg.length_km) : null,
        maxProbPct: (seg && seg.max_prob_pct !== undefined && seg.max_prob_pct !== null) ? Number(seg.max_prob_pct) : null,
        level: (seg && seg.level) ? String(seg.level) : 'caution'
      };
    }).filter(function (seg) { return seg.coords.length >= 2; });

    var maxProbPct = (data.max_prob_pct !== undefined && data.max_prob_pct !== null && !Number.isNaN(Number(data.max_prob_pct)))
      ? Number(data.max_prob_pct)
      : ((data.max_prob !== undefined && data.max_prob !== null && !Number.isNaN(Number(data.max_prob)))
        ? (Number(data.max_prob) <= 1.0001 ? Number(data.max_prob) * 100 : Number(data.max_prob))
        : 0);

    var result = {
      hazards: redList,
      yellowWarnings: yellowList,
      dangerSegments: dangerSegments,
      maxProbPct: maxProbPct,
      hasOutOfProvince: Boolean(data.has_out_of_scope),
      inScopeKm: (data.in_scope_km !== undefined && data.in_scope_km !== null) ? Number(data.in_scope_km) : null,
      totalRouteKm: (data.total_route_km !== undefined && data.total_route_km !== null) ? Number(data.total_route_km) : null,
      scanMode: data.scan_mode || '',
      maxRiskTier: data.max_risk_tier || 'low',
      candidatesEvaluated: data.candidates_evaluated || 0
    };

    scanRouteSessionCache[cacheKey] = result;
    storageSet('rt_' + cacheKey, result, targetDateStr);
    return result;
  }

  function routePassesNearHazards(coords, hazards, minDistM) {
    if (!Array.isArray(hazards) || !hazards.length) { return false; }
    for (var j = 0; j < hazards.length; j++) {
      var h = hazards[j];
      if (distancePointToPolylineM(h.snapLat, h.snapLon, coords) < minDistM) {
        return true;
      }
      if (distancePointToPolylineM(h.lat, h.lon, coords) < minDistM) {
        return true;
      }
    }
    return false;
  }

  function isDistinctRoute(coordsA, coordsB) {
    if (!coordsA.length || !coordsB.length) { return false; }

    // Rút gọn coordsA tối đa ~240 đỉnh để đo khoảng cách chính xác tới đoạn tuyến mà vẫn chạy < 2 ms
    var refA = coordsA;
    if (coordsA.length > 240) {
      refA = [];
      for (var a = 0; a < 240; a++) {
        refA.push(coordsA[Math.round((a * (coordsA.length - 1)) / 239)]);
      }
    }

    // Lấy mẫu đều theo khoảng cách thật dọc coordsB (~60-75 điểm) để không bỏ sót đoạn rẽ đèo cục bộ 4-10 km trên tuyến dài >100 km
    var approxLenB = 0;
    var strideB = Math.max(1, Math.floor(coordsB.length / 100));
    for (var j = strideB; j < coordsB.length; j += strideB) {
      approxLenB += haversineM(coordsB[j - strideB][0], coordsB[j - strideB][1], coordsB[j][0], coordsB[j][1]);
    }
    var stepM = Math.max(350, Math.min(1800, Math.round(approxLenB / 70) || 500));
    var samplesB = resamplePolylineUniform(coordsB, stepM);
    if (samplesB.length < 3) {
      samplesB = coordsB.map(function (c) { return { lat: c[0], lon: c[1] }; });
    }

    var farPoints = 0;
    var maxDeviation = 0;
    for (var s = 1; s < samplesB.length - 1; s++) {
      var ptB = samplesB[s];
      var minD = distancePointToPolylineM(ptB.lat, ptB.lon, refA);
      if (minD > maxDeviation) { maxDeviation = minD; }
      if (minD > 150) { farPoints++; }
    }
    return (maxDeviation > 280 && farPoints >= 2) || (maxDeviation > 450 && farPoints >= 1);
  }

  function getLocalTangentAtHazard(coords, hazard, startPt, endPt) {
    var sPt = startPt || state.start;
    var ePt = endPt || state.end;
    if (!Array.isArray(coords) || coords.length < 2 || !hazard) {
      return { dLat: ePt.lat - sPt.lat, dLon: ePt.lon - sPt.lon };
    }
    var hLat = hazard.snapLat !== undefined ? hazard.snapLat : hazard.lat;
    var hLon = hazard.snapLon !== undefined ? hazard.snapLon : hazard.lon;
    var bestIdx = 0;
    var bestD = Infinity;
    for (var i = 0; i < coords.length; i++) {
      var d = haversineM(coords[i][0], coords[i][1], hLat, hLon);
      if (d < bestD) { bestD = d; bestIdx = i; }
    }
    var backIdx = bestIdx;
    while (backIdx > 0 && haversineM(coords[backIdx][0], coords[backIdx][1], coords[bestIdx][0], coords[bestIdx][1]) < 600) {
      backIdx--;
    }
    var fwdIdx = bestIdx;
    while (fwdIdx < coords.length - 1 && haversineM(coords[fwdIdx][0], coords[fwdIdx][1], coords[bestIdx][0], coords[bestIdx][1]) < 600) {
      fwdIdx++;
    }
    var dLat = coords[fwdIdx][0] - coords[backIdx][0];
    var dLon = coords[fwdIdx][1] - coords[backIdx][1];
    if (Math.hypot(dLat, dLon) < 1e-5) {
      return { dLat: ePt.lat - sPt.lat, dLon: ePt.lon - sPt.lon };
    }
    return { dLat: dLat, dLon: dLon };
  }

  // --- ĐỊNH TUYẾN TRÁNH VÙNG NGUY HIỂM ĐỘNG BẰNG VALHALLA (exclude_polygons, TỰ FALLBACK OSRM) ---
  function decodePolyline6(encoded) {
    if (!encoded || typeof encoded !== 'string') { return []; }
    var coords = [];
    var index = 0;
    var len = encoded.length;
    var lat = 0;
    var lon = 0;

    while (index < len) {
      var b, shift = 0, result = 0;
      do {
        b = encoded.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20 && index < len);
      var dlat = (result & 1) ? ~(result >> 1) : (result >> 1);
      lat += dlat;
      if (index >= len) { break; }

      shift = 0;
      result = 0;
      do {
        b = encoded.charCodeAt(index++) - 63;
        result |= (b & 0x1f) << shift;
        shift += 5;
      } while (b >= 0x20 && index < len);
      var dlon = (result & 1) ? ~(result >> 1) : (result >> 1);
      lon += dlon;

      coords.push([lat / 1e6, lon / 1e6]);
    }
    return coords;
  }

  function buildOctagonPolygonLonLat(centerLat, centerLon, radiusM) {
    var ring = [];
    var sides = 8;
    var cosLat = Math.max(Math.cos(centerLat * Math.PI / 180), 0.2);
    var dLat = radiusM / 111320;
    var dLon = radiusM / (111320 * cosLat);
    for (var i = 0; i < sides; i++) {
      var ang = (2 * Math.PI * i) / sides;
      ring.push([
        Number((centerLon + Math.cos(ang) * dLon).toFixed(6)),
        Number((centerLat + Math.sin(ang) * dLat).toFixed(6))
      ]);
    }
    ring.push(ring[0]);
    return ring;
  }

  function getCachedProvinceHotspots(dateStr) {
    if (!dateStr) { return null; }
    if (Array.isArray(provinceHotspotsMemCache[dateStr])) {
      return provinceHotspotsMemCache[dateStr];
    }
    var stored = storageGet('prov_' + dateStr);
    if (stored && Array.isArray(stored.icons)) {
      provinceHotspotsMemCache[dateStr] = stored.icons;
      return stored.icons;
    }
    return null;
  }

  function loadProvinceHotspotsForRouting(dateStr, parentSignal, timeoutMs) {
    var cached = getCachedProvinceHotspots(dateStr);
    if (cached) {
      return Promise.resolve(cached);
    }
    if (provinceHotspotsInFlight[dateStr]) {
      return provinceHotspotsInFlight[dateStr];
    }
    var reqPromise = fetchWithTimeout(
      API_BASE + '/api/province-hotspots?date=' + encodeURIComponent(dateStr),
      {},
      timeoutMs || 4000,
      parentSignal
    )
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || (data.status && data.status !== 'ok')) { return []; }
        var iconsList = Array.isArray(data.icons)
          ? data.icons
          : (Array.isArray(data.layer_2_icons) ? data.layer_2_icons : []);
        var provPack = {
          icons: iconsList,
          raw_hotspot_count: (data.raw_hotspot_count !== undefined && data.raw_hotspot_count !== null) ? Number(data.raw_hotspot_count) : null,
          icon_count: (data.icon_count !== undefined && data.icon_count !== null) ? Number(data.icon_count) : iconsList.length,
          extreme_count: (data.extreme_count !== undefined && data.extreme_count !== null) ? Number(data.extreme_count) : null,
          high_count: (data.high_count !== undefined && data.high_count !== null) ? Number(data.high_count) : null,
          meta_thresholds: data.meta_thresholds,
          weather_summary: data.weather_summary,
          source_mode: data.source_mode
        };
        provinceHotspotsMemCache[dateStr] = iconsList;
        storageSet('prov_' + dateStr, provPack, dateStr);
        return iconsList;
      })
      .catch(function () { return []; })
      .finally(function () {
        delete provinceHotspotsInFlight[dateStr];
      });
    provinceHotspotsInFlight[dateStr] = reqPromise;
    return reqPromise;
  }

  function buildValhallaExcludePolygons(avoidableHazards, dangerSegments, provinceIcons, options) {
    var opts = options || {};
    var sPt = opts.startPt || state.start;
    var ePt = opts.endPt || state.end;
    var centers = [];
    var MAX_PRIMARY_POLYGONS = Number(opts.maxPrimary) || 14;
    var MAX_TOTAL_POLYGONS = Number(opts.maxTotal) || 24;
    var DEDUP_M = Number(opts.dedupM) || 180;
    var POLY_RADIUS_M = Number(opts.polyRadiusM) || 75;
    var PROV_DEDUP_M = Number(opts.provDedupM) || 2500;
    var PROV_RADIUS_M = Number(opts.provRadiusM) || 220;
    var MAX_PROV_EXTRA = Number(opts.maxProvExtra) || 10;

    function tryAddCenter(lat, lon, cap, minSepM, radM) {
      if (centers.length >= cap) { return false; }
      if (Number.isNaN(lat) || Number.isNaN(lon)) { return false; }
      if (sPt && haversineM(lat, lon, sPt.lat, sPt.lon) <= 500) { return false; }
      if (ePt && haversineM(lat, lon, ePt.lat, ePt.lon) <= 500) { return false; }
      var tooClose = centers.some(function (c) {
        return haversineM(lat, lon, c.lat, c.lon) < minSepM;
      });
      if (!tooClose) {
        centers.push({ lat: lat, lon: lon, radiusM: radM });
        return true;
      }
      return false;
    }

    // 1. Khóa gọn tâm các điểm cảnh báo Đỏ trên tim đường (bán kính mặc định 75m để không bịt nhầm đèo kế bên)
    var sortedHazards = (avoidableHazards || []).slice().sort(function (a, b) {
      return (Number(b.probPct) || 0) - (Number(a.probPct) || 0);
    });
    for (var i = 0; i < sortedHazards.length; i++) {
      var h = sortedHazards[i];
      tryAddCenter(
        h.snapLat !== undefined ? Number(h.snapLat) : Number(h.lat),
        h.snapLon !== undefined ? Number(h.snapLon) : Number(h.lon),
        MAX_PRIMARY_POLYGONS,
        DEDUP_M,
        POLY_RADIUS_M
      );
    }

    // 2. Bổ sung các điểm đại diện dọc cung đường Đỏ đậm (very_high >= 92%) để tránh rẽ cắt vào giữa đoạn sạt
    var redSegs = (dangerSegments || []).filter(function (s) {
      return s && s.level === 'very_high' && Array.isArray(s.coords) && s.coords.length >= 2;
    });
    for (var s = 0; s < redSegs.length && centers.length < MAX_PRIMARY_POLYGONS; s++) {
      var sc = redSegs[s].coords;
      var sampleIdxs = [0, Math.floor(sc.length / 2), sc.length - 1];
      for (var k = 0; k < sampleIdxs.length && centers.length < MAX_PRIMARY_POLYGONS; k++) {
        var pt = sc[sampleIdxs[k]];
        if (pt && pt.length >= 2) {
          tryAddCenter(Number(pt[0]), Number(pt[1]), MAX_PRIMARY_POLYGONS, DEDUP_M, POLY_RADIUS_M);
        }
      }
    }

    // 3. Chế độ né rộng (wide): bổ sung điểm nóng toàn tỉnh đã gom cụm theo từng đèo (DEDUP 2.500m, bán kính 220m)
    if (Array.isArray(provinceIcons) && provinceIcons.length > 0 && sPt && ePt) {
      var minLat = Math.min(sPt.lat, ePt.lat);
      var maxLat = Math.max(sPt.lat, ePt.lat);
      var minLon = Math.min(sPt.lon, ePt.lon);
      var maxLon = Math.max(sPt.lon, ePt.lon);
      var distKm = haversineM(sPt.lat, sPt.lon, ePt.lat, ePt.lon) / 1000;
      var pad = Math.max(0.08, Math.min(0.28, distKm / 380));

      var corridorHotspots = provinceIcons.filter(function (p) {
        if (!p) { return false; }
        var pLat = Number(p.lat);
        var pLon = Number(p.lon);
        if (Number.isNaN(pLat) || Number.isNaN(pLon)) { return false; }
        if (pLat < minLat - pad || pLat > maxLat + pad || pLon < minLon - pad || pLon > maxLon + pad) {
          return false;
        }
        var sev = (typeof p.severity === 'string') ? p.severity.trim().toLowerCase() : '';
        var pPct = (p.prob_pct !== undefined && p.prob_pct !== null)
          ? Number(p.prob_pct)
          : (Number(p.prob) <= 1.0001 ? Number(p.prob) * 100 : Number(p.prob));
        return sev === 'extreme' || (!Number.isNaN(pPct) && pPct >= 94);
      }).sort(function (a, b) {
        var aExt = (String(a.severity || '').toLowerCase() === 'extreme') ? 1 : 0;
        var bExt = (String(b.severity || '').toLowerCase() === 'extreme') ? 1 : 0;
        if (aExt !== bExt) { return bExt - aExt; }
        var aP = Number(a.prob_pct !== undefined ? a.prob_pct : (a.prob || 0)) || 0;
        var bP = Number(b.prob_pct !== undefined ? b.prob_pct : (b.prob || 0)) || 0;
        return bP - aP;
      });

      var addedExtra = 0;
      for (var ph = 0; ph < corridorHotspots.length && centers.length < MAX_TOTAL_POLYGONS && addedExtra < MAX_PROV_EXTRA; ph++) {
        if (tryAddCenter(Number(corridorHotspots[ph].lat), Number(corridorHotspots[ph].lon), MAX_TOTAL_POLYGONS, PROV_DEDUP_M, PROV_RADIUS_M)) {
          addedExtra++;
        }
      }
    }

    return centers.map(function (c) {
      return buildOctagonPolygonLonLat(c.lat, c.lon, c.radiusM);
    });
  }

  function convertValhallaTripToRoute(trip) {
    if (!trip || !Array.isArray(trip.legs) || !trip.legs.length) { return null; }
    var fullCoords = [];
    var mappedLegs = [];

    for (var l = 0; l < trip.legs.length; l++) {
      var leg = trip.legs[l];
      var legCoords = decodePolyline6(leg && leg.shape);
      for (var c = 0; c < legCoords.length; c++) {
        if (fullCoords.length > 0 && c === 0) {
          var prev = fullCoords[fullCoords.length - 1];
          if (haversineM(prev[0], prev[1], legCoords[0][0], legCoords[0][1]) < 5) {
            continue;
          }
        }
        fullCoords.push(legCoords[c]);
      }

      var maneuvers = Array.isArray(leg && leg.maneuvers) ? leg.maneuvers : [];
      var steps = maneuvers.map(function (m) {
        var mType = Number(m && m.type);
        var isUturn = (mType === 12 || mType === 13);
        return {
          distance: (Number(m && m.length) || 0) * 1000,
          duration: Number(m && m.time) || 0,
          maneuver: { type: isUturn ? 'uturn' : 'turn' }
        };
      });

      mappedLegs.push({
        distance: (Number(leg && leg.summary && leg.summary.length) || 0) * 1000,
        duration: Number(leg && leg.summary && leg.summary.time) || 0,
        steps: steps
      });
    }

    if (fullCoords.length < 2) { return null; }
    var distM = (Number(trip.summary && trip.summary.length) || 0) * 1000;
    var durS = Number(trip.summary && trip.summary.time) || 0;
    if (distM <= 0 || durS <= 0) { return null; }

    return {
      coords: fullCoords,
      distanceM: distM,
      durationS: durS,
      legs: mappedLegs
    };
  }

  async function fetchValhallaDetourRoutes(startPt, endPt, excludePolygons, parentSignal) {
    if (!startPt || !endPt) {
      return [];
    }

    var payload = {
      locations: [
        { lat: Number(startPt.lat), lon: Number(startPt.lon) },
        { lat: Number(endPt.lat), lon: Number(endPt.lon) }
      ],
      costing: 'auto',
      costing_options: {
        auto: {
          use_tracks: 0,
          use_ferry: 0,
          service_penalty: 30,
          alley_factor: 5
        }
      },
      alternates: 2,
      units: 'kilometers',
      directions_options: {
        units: 'kilometers'
      }
    };
    if (Array.isArray(excludePolygons) && excludePolygons.length > 0) {
      payload.exclude_polygons = excludePolygons;
    }

    var res = await fetchWithTimeout(
      VALHALLA_ROUTE_URL,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      },
      10000,
      parentSignal
    );

    if (!res.ok) { return []; }
    var data = await res.json().catch(function () { return null; });
    if (!data) { return []; }

    var out = [];
    if (data.trip) {
      var mainAlt = convertValhallaTripToRoute(data.trip);
      if (mainAlt) { out.push(mainAlt); }
    }
    if (Array.isArray(data.alternates)) {
      for (var i = 0; i < data.alternates.length; i++) {
        var altTrip = data.alternates[i] && data.alternates[i].trip;
        var mapped = convertValhallaTripToRoute(altTrip);
        if (mapped) { out.push(mapped); }
      }
    }
    return out;
  }

  // --- BỘ TÌM TUYẾN THAY THẾ THÔNG MINH (VÒNG 1: NÉ CỤC BỘ 75m + HẠ NGƯỠNG FALLBACK; VÒNG 2: NÉ RỘNG KHI NGƯỜI DÙNG CHỦ ĐỘNG BẤM) ---
  async function findCleanDetourCandidates(primaryRoute, token, parentSignal, options) {
    var opts = options || {};
    var mode = opts.mode || 'local';
    var startPt = (primaryRoute && primaryRoute.startPt) || state.start;
    var endPt = (primaryRoute && primaryRoute.endPt) || state.end;
    if (!startPt || !endPt) { return []; }

    var extraHazards = Array.isArray(opts.extraHazards) ? opts.extraHazards : [];
    var excludeRouteCoordsList = Array.isArray(opts.excludeRouteCoordsList) ? opts.excludeRouteCoordsList : [];
    var hazards = (primaryRoute.hazards || []).concat(extraHazards);

    // Bỏ qua các điểm cảnh báo nằm sát điểm đi/đến (< 500 m) vì không thể tránh bằng việc đổi tuyến
    var avoidableHazards = hazards.filter(function (h) {
      var dStart = haversineM(h.snapLat, h.snapLon, startPt.lat, startPt.lon);
      var dEnd = haversineM(h.snapLat, h.snapLon, endPt.lat, endPt.lon);
      return dStart > 500 && dEnd > 500;
    });
    var cleanCandidates = [];

    function tryPushCandidate(rt, sourceTag, hazardsToCheck) {
      if (!rt || !Array.isArray(rt.coords) || rt.coords.length < 2) { return false; }
      var activeCheckHazards = Array.isArray(hazardsToCheck) ? hazardsToCheck : avoidableHazards;
      var minHazardClearM = (sourceTag === 'valhalla_tight_avoid')
        ? 38
        : ((sourceTag === 'valhalla_avoid' || sourceTag === 'valhalla_extreme_fallback')
          ? 65
          : (sourceTag === 'valhalla_natural' ? 100 : 220));
      if (activeCheckHazards.length && routePassesNearHazards(rt.coords, activeCheckHazards, minHazardClearM)) { return false; }
      if (!isDistinctRoute(primaryRoute.coords, rt.coords)) { return false; }

      var alreadyTried = excludeRouteCoordsList.some(function (prevCoords) {
        return prevCoords && prevCoords.length > 1 && !isDistinctRoute(prevCoords, rt.coords);
      });
      if (alreadyTried) { return false; }

      var quality = analyzeRouteGeometryQuality(rt, primaryRoute);
      if (!quality.ok) { return false; }

      var duplicate = cleanCandidates.some(function (existing) {
        return !isDistinctRoute(existing.coords, rt.coords);
      });
      if (duplicate) { return false; }

      rt.startPt = startPt;
      rt.endPt = endPt;
      rt.slowRoadRatio = quality.slowRoadRatio;
      rt.detourSource = sourceTag;
      cleanCandidates.push(rt);
      return true;
    }

    var targetDateStr = getTargetScanDateStr();

    if (mode === 'wide') {
      // VÒNG 2 (Né rộng theo yêu cầu 1B): cộng dồn điểm sạt các tuyến đã thử + điểm nóng toàn tỉnh gom cụm theo từng đèo
      var wideHazardPolygons = buildValhallaExcludePolygons(avoidableHazards, primaryRoute.dangerSegments, null, {
        startPt: startPt,
        endPt: endPt,
        polyRadiusM: 90,
        dedupM: 200,
        maxPrimary: 16
      });
      var provIcons = getCachedProvinceHotspots(targetDateStr);
      if (!provIcons) {
        provIcons = await loadProvinceHotspotsForRouting(targetDateStr, parentSignal, 4000);
        if (token !== routeSearchToken) { return []; }
      }
      var wideCombinedPolygons = (provIcons && provIcons.length > 0)
        ? buildValhallaExcludePolygons(avoidableHazards, primaryRoute.dangerSegments, provIcons, {
            startPt: startPt,
            endPt: endPt,
            polyRadiusM: 90,
            dedupM: 200,
            maxPrimary: 16,
            maxTotal: 24,
            provDedupM: 2500,
            provRadiusM: 220,
            maxProvExtra: 10
          })
        : wideHazardPolygons;

      if (wideCombinedPolygons.length > 0) {
        try {
          var wideList = await fetchValhallaDetourRoutes(startPt, endPt, wideCombinedPolygons, parentSignal);
          if (token !== routeSearchToken) { return []; }
          for (var w = 0; w < wideList.length; w++) {
            tryPushCandidate(wideList[w], 'valhalla_avoid', avoidableHazards);
          }
        } catch (e) {
          if (e && e.name === 'AbortError') { throw e; }
        }
      }

      // Fallback nếu điểm nóng toàn tỉnh khóa kín hết đèo: thử lại chỉ với các điểm sạt đã gom từ Tuyến 1 + Tuyến 2
      if (cleanCandidates.length === 0 && wideCombinedPolygons.length > wideHazardPolygons.length && wideHazardPolygons.length > 0) {
        try {
          var wideRetry = await fetchValhallaDetourRoutes(startPt, endPt, wideHazardPolygons, parentSignal);
          if (token !== routeSearchToken) { return []; }
          for (var wr = 0; wr < wideRetry.length; wr++) {
            tryPushCandidate(wideRetry[wr], 'valhalla_avoid', avoidableHazards);
          }
        } catch (e) {
          if (e && e.name === 'AbortError') { throw e; }
        }
      }
    } else {
      // VÒNG 1 (Multi-tier Valhalla gọn nhẹ): gọi song song Tầng 1 tự nhiên (không vùng cấm) + Né cục bộ 75m
      var localPolygons = buildValhallaExcludePolygons(avoidableHazards, primaryRoute.dangerSegments, null, {
        startPt: startPt,
        endPt: endPt,
        polyRadiusM: 75,
        dedupM: 180,
        maxPrimary: 14
      });

      if (localPolygons.length > 0) {
        var tierTasks = [
          fetchValhallaDetourRoutes(startPt, endPt, localPolygons, parentSignal),
          fetchValhallaDetourRoutes(startPt, endPt, null, parentSignal)
        ];
        var tierSettled = await Promise.allSettled(tierTasks);
        if (token !== routeSearchToken) { return []; }
        if (parentSignal && parentSignal.aborted) {
          var tAbErr = new Error('Aborted');
          tAbErr.name = 'AbortError';
          throw tAbErr;
        }
        if (tierSettled[0].status === 'fulfilled' && Array.isArray(tierSettled[0].value)) {
          for (var v = 0; v < tierSettled[0].value.length; v++) {
            tryPushCandidate(tierSettled[0].value[v], 'valhalla_avoid', avoidableHazards);
          }
        }
        if (tierSettled[1].status === 'fulfilled' && Array.isArray(tierSettled[1].value)) {
          for (var vn = 0; vn < tierSettled[1].value.length; vn++) {
            tryPushCandidate(tierSettled[1].value[vn], 'valhalla_natural', avoidableHazards);
          }
        }
      }

      // Nấc dự phòng bán kính siêu gọn 45m: kích hoạt khi 75m bị kín đường hoặc chỉ ra tuyến vòng quá xa (> +45% và >= +15 phút)
      var pDurS = Number(primaryRoute.durationS) || 0;
      var fastestCandDur = cleanCandidates.length
        ? Math.min.apply(null, cleanCandidates.map(function (c) { return Number(c.durationS) || Infinity; }))
        : Infinity;
      var needTightPass = (cleanCandidates.length === 0)
        || (pDurS > 0 && fastestCandDur > pDurS * 1.45 && fastestCandDur > pDurS + 900);

      if (needTightPass && avoidableHazards.length > 0) {
        var tightPolygons = buildValhallaExcludePolygons(avoidableHazards, primaryRoute.dangerSegments, null, {
          startPt: startPt,
          endPt: endPt,
          polyRadiusM: 45,
          dedupM: 120,
          maxPrimary: 14
        });
        if (tightPolygons.length > 0) {
          try {
            var tightList = await fetchValhallaDetourRoutes(startPt, endPt, tightPolygons, parentSignal);
            if (token !== routeSearchToken) { return []; }
            for (var tg = 0; tg < tightList.length; tg++) {
              tryPushCandidate(tightList[tg], 'valhalla_tight_avoid', avoidableHazards);
            }
          } catch (e) {
            if (e && e.name === 'AbortError') { throw e; }
          }
        }
      }

      // Hạ ngưỡng Fallback (Risk-Aware): nếu chặn hết điểm >=92% vẫn kín đường, hạ xuống chỉ chặn điểm cực đoan (extreme >=96%, bán kính 50m)
      if (cleanCandidates.length === 0 && avoidableHazards.length > 0) {
        var extremeHazards = avoidableHazards.filter(function (h) {
          return Boolean(h.isExtreme) || String(h.severity || '').toLowerCase() === 'extreme' || Number(h.probPct) >= 96;
        });
        if (extremeHazards.length > 0 && extremeHazards.length < avoidableHazards.length) {
          var extremePolygons = buildValhallaExcludePolygons(extremeHazards, null, null, {
            startPt: startPt,
            endPt: endPt,
            polyRadiusM: 50,
            dedupM: 140,
            maxPrimary: 12
          });
          if (extremePolygons.length > 0) {
            try {
              var extremeList = await fetchValhallaDetourRoutes(startPt, endPt, extremePolygons, parentSignal);
              if (token !== routeSearchToken) { return []; }
              for (var ex = 0; ex < extremeList.length; ex++) {
                tryPushCandidate(extremeList[ex], 'valhalla_extreme_fallback', extremeHazards);
              }
            } catch (e) {
              if (e && e.name === 'AbortError') { throw e; }
            }
          }
        }
      }
    }

    // Tầng 1 (Dự phòng): Chỉ gọi OSRM khi Valhalla không trả về tuyến hợp lệ nào
    if (cleanCandidates.length === 0 && mode !== 'wide') {
      try {
        var osrmList = await fetchOsrmRoutes([startPt, endPt], {
          alternatives: true,
          withSteps: true,
          signal: parentSignal
        });
        if (token !== routeSearchToken) { return []; }
        for (var i = 0; i < osrmList.length; i++) {
          tryPushCandidate(osrmList[i], 'osrm_natural', avoidableHazards);
        }
      } catch (e) {
        if (e && e.name === 'AbortError') { throw e; }
      }
    }

    // Tầng 2 (Dự phòng song song): Các cặp đèo & trục quốc lộ tránh song song thực tế của Lâm Đồng mở rộng
    if (cleanCandidates.length === 0 && hazards.length) {
      var passViaTargets = [];
      for (var pIdx = 0; pIdx < PASS_BYPASS_PAIRS.length; pIdx++) {
        var pair = PASS_BYPASS_PAIRS[pIdx];
        var hitsPass = hazards.some(function (h) {
          return haversineM(h.snapLat, h.snapLon, pair.from.lat, pair.from.lon) <= pair.from.radiusM;
        });
        if (!hitsPass) { continue; }

        var viaList = Array.isArray(pair.vias) ? pair.vias : (pair.via ? [pair.via] : []);
        for (var vIdx = 0; vIdx < viaList.length; vIdx++) {
          var viaPt = viaList[vIdx];
          var viaNearHazard = hazards.some(function (h) {
            return haversineM(h.snapLat, h.snapLon, viaPt.lat, viaPt.lon) <= 500;
          });
          if (!viaNearHazard) {
            passViaTargets.push(viaPt);
          }
        }
      }

      if (passViaTargets.length > 0) {
        var passTasks = passViaTargets.map(function (viaPt) {
          return fetchOsrmRoutes([startPt, viaPt, endPt], {
            alternatives: false,
            withSteps: true,
            signal: parentSignal
          }).then(function (passRoutes) {
            return passRoutes && passRoutes[0] ? passRoutes[0] : null;
          });
        });
        var passSettled = await Promise.allSettled(passTasks);
        if (token !== routeSearchToken) { return []; }
        if (parentSignal && parentSignal.aborted) {
          var pAbErr = new Error('Aborted');
          pAbErr.name = 'AbortError';
          throw pAbErr;
        }
        for (var ps = 0; ps < passSettled.length; ps++) {
          if (cleanCandidates.length >= 3) { break; }
          var item = passSettled[ps];
          if (item.status === 'fulfilled' && item.value) {
            tryPushCandidate(item.value, 'pass_hub', avoidableHazards);
          }
        }
      }
    }

    // Tầng 3 (Dự phòng cuối): Chỉ dùng via-point vuông góc khi Valhalla và các tầng OSRM trên đều không tìm được tuyến tránh
    if (cleanCandidates.length === 0 && hazards.length) {
      var topH = hazards.slice().sort(function (a, b) { return b.probPct - a.probPct; })[0];
      var tangent = getLocalTangentAtHazard(primaryRoute.coords, topH, startPt, endPt);
      var cosLat = Math.cos(topH.snapLat * Math.PI / 180) || 1;
      var tX = tangent.dLon * cosLat;
      var tY = tangent.dLat;
      var norm = Math.hypot(tX, tY) || 1;
      var perpLat = -tX / norm;
      var perpLon = (tY / norm) / cosLat;

      var offsetsDeg;
      if (primaryRoute.distanceM < 15000) {
        offsetsDeg = [0.012, -0.012, 0.028, -0.028];
      } else if (primaryRoute.distanceM < 60000) {
        offsetsDeg = [0.035, -0.035, 0.085, -0.085, 0.16, -0.16];
      } else {
        offsetsDeg = [0.08, -0.08, 0.18, -0.18, 0.30, -0.30];
      }

      for (var k = 0; k < offsetsDeg.length; k++) {
        if (token !== routeSearchToken) { return []; }
        if (cleanCandidates.length >= 3) { break; }
        var via = {
          lat: topH.snapLat + perpLat * offsetsDeg[k],
          lon: topH.snapLon + perpLon * offsetsDeg[k]
        };
        try {
          var detours = await fetchOsrmRoutes([startPt, via, endPt], {
            alternatives: false,
            withSteps: true,
            signal: parentSignal
          });
          if (token !== routeSearchToken) { return []; }
          if (detours[0]) {
            tryPushCandidate(detours[0], 'smart_via', avoidableHazards);
          }
        } catch (e) {
          if (e && e.name === 'AbortError') { throw e; }
        }
      }
    }

    cleanCandidates.sort(function (a, b) {
      var scoreA = (Number(a.durationS) || 0) * (1 + (a.slowRoadRatio || 0) * 0.45);
      var scoreB = (Number(b.durationS) || 0) * (1 + (b.slowRoadRatio || 0) * 0.45);
      return scoreA - scoreB;
    });

    return cleanCandidates.slice(0, 3);
  }

  function formatHazardProb(h) {
    var p = h.probPct.toFixed(1).replace('.', ',') + '%';
    if (h.stdPct !== null && h.stdPct !== undefined) {
      p += ' ± ' + h.stdPct.toFixed(1).replace('.', ',') + '%';
    }
    return p;
  }

  function formatPctCompact(val) {
    var n = Number(val);
    if (val === undefined || val === null || Number.isNaN(n)) { return '-'; }
    return n.toFixed(1).replace(/\.0$/, '').replace('.', ',') + '%';
  }

  function formatRouteKmTag(h) {
    var parts = [];
    if (h.routeKm !== null && h.routeKm !== undefined) {
      parts.push('Km ' + h.routeKm.toFixed(1).replace('.', ','));
    }
    if (h.distToRouteM !== null && h.distToRouteM !== undefined) {
      parts.push('cách taluy ' + h.distToRouteM + ' m');
    }
    return parts.join(' · ');
  }

  // Luôn tính tiêu đề mức nguy cơ theo ĐỈNH NGUY HIỂM CAO NHẤT của cả tuyến (max_prob_pct & max_risk_tier)
  function getRoutePeakRiskInfo(route) {
    var tier = String((route && route.maxRiskTier) || '').toLowerCase();
    var peak = (route && route.maxProbPct !== undefined && route.maxProbPct !== null && !Number.isNaN(Number(route.maxProbPct)))
      ? Number(route.maxProbPct)
      : 0;
    if (peak <= 0 && route) {
      if (Array.isArray(route.hazards) && route.hazards.length) {
        peak = Math.max.apply(null, route.hazards.map(function (h) { return Number(h.probPct) || 0; }));
      }
      if (Array.isArray(route.dangerSegments) && route.dangerSegments.length) {
        var segPeak = Math.max.apply(null, route.dangerSegments.map(function (s) { return Number(s.maxProbPct) || 0; }));
        if (segPeak > peak) { peak = segPeak; }
      }
    }

    var peakStr = peak > 0 ? formatPctCompact(peak) : '';
    if (peak >= 92 || tier === 'red_core' || tier === 'very_high') {
      return {
        level: 'very_high',
        peakPct: peak,
        badgeCls: 'is-priority',
        recCls: '',
        labelShort: 'NGUY CƠ RẤT CAO',
        title: 'NGUY CƠ RẤT CAO' + (peakStr ? (' — Đỉnh ' + peakStr) : '')
      };
    }
    if (peak >= 85 || tier === 'red' || tier === 'high' || tier === 'caution') {
      return {
        level: 'high',
        peakPct: peak,
        badgeCls: 'is-high',
        recCls: ' is-high',
        labelShort: 'NGUY CƠ CAO',
        title: 'NGUY CƠ CAO' + (peakStr ? (' — Đỉnh ' + peakStr) : '')
      };
    }
    return {
      level: 'low',
      peakPct: peak,
      badgeCls: 'is-safe',
      recCls: ' is-safe',
      labelShort: 'KHÔNG CÓ CẢNH BÁO CAO',
      title: 'KHÔNG CÓ CẢNH BÁO CAO'
    };
  }

  function getTopDangerSegments(route, limit) {
    var segs = (route && Array.isArray(route.dangerSegments)) ? route.dangerSegments.slice() : [];
    segs.sort(function (a, b) {
      var aVery = a.level === 'very_high' ? 1 : 0;
      var bVery = b.level === 'very_high' ? 1 : 0;
      if (aVery !== bVery) { return bVery - aVery; }
      var pDiff = (Number(b.maxProbPct) || 0) - (Number(a.maxProbPct) || 0);
      if (Math.abs(pDiff) > 0.05) { return pDiff; }
      return (Number(b.lengthKm) || 0) - (Number(a.lengthKm) || 0);
    });
    return segs.slice(0, limit || 3);
  }

  function applyRouteHoverHighlight(hoveredIdx) {
    state.hoveredRouteIdx = hoveredIdx;
    routeVisualRefs.forEach(function (ref) {
      var isTarget = (hoveredIdx !== null && hoveredIdx !== undefined) && (ref.routeIdx === hoveredIdx);
      var hasHover = (hoveredIdx !== null && hoveredIdx !== undefined);

      if (ref.outerLine && ref.innerLine) {
        if (!hasHover) {
          var isSelected = (ref.routeIdx === state.activeRouteIdx);
          ref.outerLine.setStyle({
            color: isSelected ? '#1738b5' : '#64748b',
            weight: isSelected ? 9 : 7,
            opacity: isSelected ? 0.92 : 0.55
          });
          ref.innerLine.setStyle({
            color: isSelected ? '#3b5bff' : '#93c5fd',
            weight: isSelected ? 5.5 : 4.5,
            opacity: isSelected ? 1 : 0.9
          });
          if (isSelected) {
            ref.outerLine.bringToFront();
            ref.innerLine.bringToFront();
          }
        } else if (isTarget) {
          ref.outerLine.setStyle({ color: '#1738b5', weight: 10, opacity: 1 });
          ref.innerLine.setStyle({ color: '#4f6bff', weight: 6.5, opacity: 1 });
          ref.outerLine.bringToFront();
          ref.innerLine.bringToFront();
        } else {
          ref.outerLine.setStyle({ opacity: 0.22 });
          ref.innerLine.setStyle({ opacity: 0.25 });
        }
      }

      if (ref.pillMarker) {
        var el = ref.pillMarker.getElement();
        var pillBox = el ? el.querySelector('.gar-route-pill') : null;
        if (pillBox) {
          if (!hasHover) {
            pillBox.classList.remove('is-hovered');
            pillBox.classList.remove('is-dimmed');
          } else if (isTarget) {
            pillBox.classList.add('is-hovered');
            pillBox.classList.remove('is-dimmed');
          } else {
            pillBox.classList.remove('is-hovered');
            pillBox.classList.add('is-dimmed');
          }
        }
      }
    });
    hazardSegmentLayerGroup.eachLayer(function (segLyr) {
      if (segLyr.bringToFront) { segLyr.bringToFront(); }
    });
  }

  function bindRouteHoverEvents(routeIdx, layersList, pillMarker) {
    layersList.forEach(function (lyr) {
      if (!lyr || !lyr.on) { return; }
      lyr.on('mouseover', function () { applyRouteHoverHighlight(routeIdx); });
      lyr.on('mouseout', function () { applyRouteHoverHighlight(null); });
    });

    if (pillMarker && pillMarker.on) {
      pillMarker.on('mouseover', function () { applyRouteHoverHighlight(routeIdx); });
      pillMarker.on('mouseout', function () { applyRouteHoverHighlight(null); });
      pillMarker.on('add', function () {
        var el = pillMarker.getElement();
        var box = el ? el.querySelector('.gar-route-pill') : null;
        if (box) {
          box.addEventListener('mouseenter', function () { applyRouteHoverHighlight(routeIdx); });
          box.addEventListener('mouseleave', function () { applyRouteHoverHighlight(null); });
        }
      });
    }
  }

  function renderMapRoutes() {
    routeLayerGroup.clearLayers();
    hazardSegmentLayerGroup.clearLayers();
    yellowWarningLayerGroup.clearLayers();
    hazardLayerGroup.clearLayers();
    routeVisualRefs = [];

    if (!state.routes.length) { return; }

    var active = state.routes[state.activeRouteIdx];
    var mainLineRef = null;

    state.routes.forEach(function (rt, idx) {
      var isSelected = (idx === state.activeRouteIdx);
      var outer = L.polyline(rt.coords, {
        color: isSelected ? '#1738b5' : '#64748b',
        weight: isSelected ? 9 : 7,
        opacity: isSelected ? 0.92 : 0.55,
        lineJoin: 'round'
      }).addTo(routeLayerGroup);

      var inner = L.polyline(rt.coords, {
        color: isSelected ? '#3b5bff' : '#93c5fd',
        weight: isSelected ? 5.5 : 4.5,
        opacity: isSelected ? 1 : 0.9,
        lineJoin: 'round'
      }).addTo(routeLayerGroup);

      if (isSelected) {
        mainLineRef = inner;
      } else {
        var selectAlt = function () {
          state.activeRouteIdx = idx;
          state.hoveredRouteIdx = null;
          renderMapRoutes();
          if (state.compareMode) { renderComparePanel(); }
        };
        outer.on('click', selectAlt);
        inner.on('click', selectAlt);
      }

      var ratio = isSelected ? 0.55 : 0.4;
      var midPt = rt.coords[Math.floor(rt.coords.length * ratio)];
      var pillIcon = L.divIcon({
        className: 'gar-route-pill-wrap',
        html: '<div class="gar-route-pill' + (isSelected ? '' : ' is-alt') + '">🚗 ' + escapeHtml(formatDuration(rt.durationS)) + '<small>' + escapeHtml(formatDistance(rt.distanceM)) + '</small></div>',
        iconSize: [140, 44],
        iconAnchor: [0, 0]
      });
      var pillMarker = L.marker(midPt, { icon: pillIcon, interactive: true });
      if (!isSelected) {
        pillMarker.on('click', function () {
          state.activeRouteIdx = idx;
          state.hoveredRouteIdx = null;
          renderMapRoutes();
          if (state.compareMode) { renderComparePanel(); }
        });
      }
      pillMarker.addTo(routeLayerGroup);

      bindRouteHoverEvents(idx, [outer, inner], pillMarker);
      routeVisualRefs.push({
        routeIdx: idx,
        outerLine: outer,
        innerLine: inner,
        pillMarker: pillMarker
      });
    });

    // Tô màu các đoạn tuyến nguy hiểm trực tiếp từ response.danger_segments (Đỏ đậm & Cam)
    renderColoredHazardSegments(active);

    // Chỉ cắm marker tam giác Đỏ cho 3-6 điểm xung yếu nhất trong response.alerts (không cắm tam giác Vàng)
    (active.hazards || []).forEach(function (h, hIdx) {
      var triColor = h.isExtreme ? '#7f1d1d' : (h.isPriority ? '#8f0d14' : '#dc2626');
      var strokeColor = h.isExtreme ? '#fde047' : '#ffffff';
      var markColor = h.isExtreme ? '#fde047' : '#ffffff';
      var iconHtml = '<div class="gar-tri-wrap' + (h.isExtreme ? ' is-extreme' : '') + '">'
        + '<div class="gar-pulse-ring"></div>'
        + '<svg class="gar-tri-svg" viewBox="0 0 28 26" width="28" height="28" xmlns="http://www.w3.org/2000/svg">'
        + '  <path d="M14 2 L26 24 L2 24 Z" fill="' + triColor + '" stroke="' + strokeColor + '" stroke-width="' + (h.isExtreme ? '2.4' : '2') + '" stroke-linejoin="round"/>'
        + '  <rect x="12.8" y="9.5" width="2.4" height="7" rx="1" fill="' + markColor + '"/>'
        + '  <circle cx="14" cy="19.5" r="1.4" fill="' + markColor + '"/>'
        + '</svg>'
        + '</div>';

      var triIcon = L.divIcon({
        className: 'gar-route-pill-wrap',
        html: iconHtml,
        iconSize: [30, 28],
        iconAnchor: [15, 24]
      });

      var rankLabel = '#' + (h.rank || (hIdx + 1));
      var kmTag = formatRouteKmTag(h);
      var m = L.marker([h.snapLat, h.snapLon], {
        icon: triIcon,
        zIndexOffset: (h.isExtreme ? 900 : 750) - hIdx
      });
      m.bindTooltip(
        rankLabel + ' · ' + h.levelText + ' (' + formatHazardProb(h) + ')' + (kmTag ? (' · ' + kmTag) : '') + ' — Bấm xem nguyên nhân',
        { direction: 'top' }
      );
      m.on('click', function (ev) {
        L.DomEvent.stopPropagation(ev);
        state.selectedHazardIdx = hIdx;
        map.flyTo([h.lat, h.lon], Math.max(map.getZoom(), 16), { duration: 0.6 });
        if (state.compareMode) {
          renderComparePanel();
        } else {
          renderHazardDetailPanel(active, hIdx);
        }
      });
      m.addTo(hazardLayerGroup);
    });

    if (mainLineRef) {
      var isMobile = window.innerWidth <= 768;
      map.fitBounds(mainLineRef.getBounds(), {
        paddingTopLeft: isMobile ? [24, 24] : [415, 40],
        paddingBottomRight: isMobile ? [24, 24] : [40, 40],
        maxZoom: 15
      });
    }
  }

  function renderSafePanel(route, isRerouted, primaryRef) {
    var diffHtml = '';
    if (isRerouted && primaryRef) {
      var dMin = Math.round(((route.durationS || 0) - (primaryRef.durationS || 0)) / 60);
      var dKm = ((route.distanceM || 0) - (primaryRef.distanceM || 0)) / 1000;
      var timeTxt = dMin > 0 ? ('+' + dMin + ' phút') : (dMin < 0 ? (dMin + ' phút') : 'thời gian tương đương');
      var distTxt = dKm >= 0 ? ('+' + dKm.toFixed(1).replace('.', ',') + ' km') : (dKm.toFixed(1).replace('.', ',') + ' km');
      diffHtml = '<div class="gar-least-risk-box">✅ <strong>Tối ưu thời gian &amp; an toàn:</strong> Chênh lệch so với tuyến cũ <strong>' + escapeHtml(timeTxt) + '</strong> (' + escapeHtml(distTxt) + '), tránh hoàn toàn khu vực cảnh báo đỏ và không đi vào nhánh cụt.</div>';
    }

    var peakInfo = getRoutePeakRiskInfo(route);
    var hasCautionSeg = Array.isArray(route.dangerSegments) && route.dangerSegments.length > 0;
    if (hasCautionSeg) {
      renderHazardDetailPanel(route, 0, diffHtml);
      return;
    }

    infoCard.innerHTML = [
      '<div class="gar-info-head">',
      '  <div>',
      '    <span class="gar-badge is-safe">' + (isRerouted ? 'ĐÃ ĐỔI TUYẾN AN TOÀN &amp; TỐI ƯU' : peakInfo.title) + '</span>',
      '    <div style="font-weight:800;font-size:14px;color:#0f172a;margin-top:5px;">' + escapeHtml(route.label) + '</div>',
      '  </div>',
      '  <button type="button" class="gar-close-panel" id="gar-close-info" title="Đóng">✕</button>',
      '</div>',
      '<div class="gar-route-meta">',
      '  <span>Quãng đường: <strong>' + formatDistance(route.distanceM) + '</strong></span>',
      '  <span>Thời gian: <strong>' + formatDuration(route.durationS) + '</strong></span>',
      '</div>',
      diffHtml,
      buildOutOfProvinceNoticeHtml(route),
      '<div class="gar-rec-box is-safe">',
      isRerouted
        ? 'Đã chuyển sang tuyến đường hợp lệ, tối ưu thời gian nhất tránh khu vực có cảnh báo sạt lở cao. Quét liên tục 100% tuyến mới không ghi nhận đoạn nguy cơ cao (≥ 85%).'
        : 'Quét liên tục dọc tuyến không ghi nhận cung đường hay điểm xung yếu đạt ngưỡng cảnh báo cao (≥ 85%) ở thời điểm hiện tại. Vui lòng vẫn quan sát thực tế khi lưu thông qua đèo dốc.',
      '</div>',
      buildGoogleMapsLinkHtml(route, '🗺️ Mở lộ trình an toàn trên Google Maps')
    ].join('');
    infoCard.classList.add('is-open');
    bindCloseBtn();
  }

  // Bảng tóm tắt chuẩn góc nhìn tài xế: Tiêu đề theo ĐỈNH CAO NHẤT + 2 khối (Cung đường nguy hiểm & Top điểm xung yếu nhất)
  function renderHazardDetailPanel(route, hazardIdx, extraBannerHtml) {
    var hazards = route.hazards || [];
    var topSegments = getTopDangerSegments(route, 3);
    var peakInfo = getRoutePeakRiskInfo(route);

    if (!hazards.length && !topSegments.length) {
      renderSafePanel(route, false);
      return;
    }

    var safeIdx = (hazardIdx >= 0 && hazardIdx < hazards.length) ? hazardIdx : 0;
    var h = hazards[safeIdx] || null;

    // Khối 1 — Cung đường nguy hiểm (1–3 dòng từ danger_segments)
    var block1Html = '';
    if (topSegments.length > 0) {
      var segRows = topSegments.map(function (seg, sIdx) {
        var dotCls = seg.level === 'very_high' ? 'is-very-high' : 'is-caution';
        var rangeTxt = (seg.startKm !== null && seg.endKm !== null)
          ? ('Km ' + seg.startKm.toFixed(1).replace('.', ',') + ' – Km ' + seg.endKm.toFixed(1).replace('.', ','))
          : ('Đoạn #' + (sIdx + 1));
        var lenTxt = (seg.lengthKm !== null) ? (' · dài ' + seg.lengthKm.toFixed(1).replace('.', ',') + ' km') : '';
        var peakTxt = (seg.maxProbPct !== null) ? (' · Đỉnh ' + formatPctCompact(seg.maxProbPct)) : '';
        return '<button type="button" class="gar-seg-item" data-sidx="' + sIdx + '">'
          + '<span class="gar-seg-dot ' + dotCls + '"></span>'
          + '<span>' + escapeHtml(rangeTxt + lenTxt + peakTxt) + '</span>'
          + '</button>';
      }).join('');

      block1Html = [
        '<div class="gar-sec-box">',
        '  <div class="gar-sec-title">1. Cung đường nguy hiểm (' + topSegments.length + ')</div>',
        '  <div class="gar-seg-list">' + segRows + '</div>',
        '</div>'
      ].join('');
    }

    // Khối 2 — Top điểm xung yếu nhất (3–6 nút từ response.alerts, xếp sẵn theo rank giảm dần)
    var block2Html = '';
    if (hazards.length > 0) {
      var ptButtons = hazards.map(function (item, i) {
        var rankNum = item.rank || (i + 1);
        var kmTxt = (item.routeKm !== null && item.routeKm !== undefined)
          ? ('Km ' + item.routeKm.toFixed(1).replace('.', ','))
          : ('Điểm #' + rankNum);
        var subParts = [];
        if (item.slopeEffDeg !== null && item.slopeEffDeg !== undefined) {
          subParts.push('Dốc ' + item.slopeEffDeg.toFixed(1).replace('.', ',') + '°');
        }
        if (item.distToRouteM !== null && item.distToRouteM !== undefined) {
          subParts.push('cách mép đường ' + item.distToRouteM + ' m');
        }
        var subLine = subParts.length ? subParts.join(' · ') : (item.lat.toFixed(4) + ', ' + item.lon.toFixed(4));
        return '<button type="button" class="gar-top-btn' + (i === safeIdx ? ' is-active' : '') + '" data-hidx="' + i + '">'
          + '  <span class="gar-top-main">'
          + '    <span class="gar-top-head">#' + rankNum + ' · ' + escapeHtml(kmTxt) + '</span>'
          + '    <span class="gar-top-sub">' + escapeHtml(subLine) + '</span>'
          + '  </span>'
          + '  <span class="gar-top-pct' + (item.isExtreme ? ' is-extreme' : '') + '">' + escapeHtml(formatPctCompact(item.probPct)) + '</span>'
          + '</button>';
      }).join('');

      block2Html = [
        '<div class="gar-sec-box">',
        '  <div class="gar-sec-title">2. Top điểm xung yếu nhất (' + hazards.length + ')</div>',
        '  <div class="gar-top-list">' + ptButtons + '</div>',
        '</div>'
      ].join('');
    } else {
      block2Html = [
        '<div class="gar-sec-box">',
        '  <div class="gar-sec-title">2. Top điểm xung yếu nhất</div>',
        '  <div style="font-size:12px;color:#475569;line-height:1.45;">Không có điểm lõi ≥ 92% sát mép đường; chỉ có cung đường mức chú ý (85%–&lt;92%, tô màu Cam).</div>',
        '</div>'
      ].join('');
    }

    // Chi tiết gọn cho điểm đang chọn
    var detailBoxHtml = '';
    if (h) {
      var chipsHtml = (h.factors || []).map(function (f) {
        var val = (f.value !== undefined && f.value !== null) ? (': ' + f.value + (f.unit || '')) : '';
        return '<span class="gar-factor-chip">' + escapeHtml(f.label) + escapeHtml(val) + '</span>';
      }).join('');
      var rankLbl = '#' + (h.rank || (safeIdx + 1));
      var distTxt = (h.distToRouteM !== null && h.distToRouteM !== undefined) ? (' · cách mép đường ' + h.distToRouteM + ' m') : '';
      detailBoxHtml = [
        '<div class="gar-why-box">',
        '  <div class="gar-why-title">Chi tiết điểm ' + rankLbl + ' (' + escapeHtml(formatHazardProb(h)) + escapeHtml(distTxt) + ')</div>',
        '  <p class="gar-why-text">' + escapeHtml(h.whySimple) + '</p>',
        (chipsHtml ? ('  <div class="gar-factor-chips">' + chipsHtml + '</div>') : ''),
        '</div>'
      ].join('');
    }

    var recText = h
      ? h.recommendation
      : 'Tuyến có đoạn đường mức nguy cơ cao (85%–<92%, tô màu Cam). Tài xế cần giảm tốc độ, giữ khoảng cách và quan sát kỹ vách taluy khi qua cung đường này.';

    var actionsHtml = hazards.length > 0
      ? '<div class="gar-decision-row"><button type="button" class="gar-btn-continue" id="gar-btn-continue">Tiếp tục đi</button><button type="button" class="gar-btn-reroute" id="gar-btn-reroute">Đổi tuyến đường</button></div>'
      : buildGoogleMapsLinkHtml(route, '🗺️ Mở lộ trình trên Google Maps');

    infoCard.innerHTML = [
      '<div class="gar-info-head">',
      '  <div>',
      '    <span class="gar-badge ' + peakInfo.badgeCls + '">' + escapeHtml(peakInfo.title) + '</span>',
      '    <div style="font-weight:800;font-size:13.5px;color:#0f172a;margin-top:5px;">' + escapeHtml(route.label) + '</div>',
      '  </div>',
      '  <button type="button" class="gar-close-panel" id="gar-close-info" title="Đóng">✕</button>',
      '</div>',
      '<div class="gar-route-meta">',
      '  <span>Quãng đường: <strong>' + formatDistance(route.distanceM) + '</strong></span>',
      '  <span>Thời gian: <strong>' + formatDuration(route.durationS) + '</strong></span>',
      '</div>',
      (extraBannerHtml || ''),
      buildOutOfProvinceNoticeHtml(route),
      block1Html,
      block2Html,
      detailBoxHtml,
      '<div class="gar-rec-box' + peakInfo.recCls + '">' + escapeHtml(recText) + '</div>',
      actionsHtml
    ].join('');

    infoCard.classList.add('is-open');
    bindCloseBtn();

    // Bấm vào dòng cung đường nguy hiểm -> zoom vừa cung đường đó
    infoCard.querySelectorAll('.gar-seg-item[data-sidx]').forEach(function (segBtn) {
      segBtn.addEventListener('click', function () {
        var sIdx = parseInt(segBtn.getAttribute('data-sidx'), 10);
        var seg = topSegments[sIdx];
        if (!seg || !Array.isArray(seg.coords) || seg.coords.length < 2) { return; }
        var isMobile = window.innerWidth <= 768;
        map.fitBounds(L.latLngBounds(seg.coords), {
          paddingTopLeft: isMobile ? [24, 24] : [415, 40],
          paddingBottomRight: isMobile ? [24, 24] : [40, 40],
          maxZoom: 15
        });
      });
    });

    // Bấm vào nút điểm xung yếu -> zoom thẳng tới vách taluy
    infoCard.querySelectorAll('.gar-top-btn[data-hidx]').forEach(function (ptBtn) {
      ptBtn.addEventListener('click', function () {
        var i = parseInt(ptBtn.getAttribute('data-hidx'), 10);
        var target = hazards[i];
        if (!target) { return; }
        state.selectedHazardIdx = i;
        map.flyTo([target.lat, target.lon], 16, { duration: 0.6 });
        renderHazardDetailPanel(route, i, extraBannerHtml);
      });
    });

    var btnContinue = document.getElementById('gar-btn-continue');
    if (btnContinue) {
      btnContinue.addEventListener('click', function () {
        infoCard.innerHTML = [
          '<div class="gar-info-head">',
          '  <div style="font-weight:800;font-size:13.5px;color:#0f172a;">Giữ nguyên tuyến đường hiện tại</div>',
          '  <button type="button" class="gar-close-panel" id="gar-close-info" title="Đóng">✕</button>',
          '</div>',
          '<div class="gar-route-meta">',
          '  <span>Quãng đường: <strong>' + formatDistance(route.distanceM) + '</strong></span>',
          '  <span>Thời gian: <strong>' + formatDuration(route.durationS) + '</strong></span>',
          '</div>',
          buildOutOfProvinceNoticeHtml(route),
          '<p style="margin:0;font-size:12.5px;color:#475569;line-height:1.45;">Bấm vào bất kỳ icon tam giác cảnh báo Đỏ nào trên bản đồ để mở lại danh sách điểm xung yếu hoặc đổi tuyến đường.</p>',
          buildConfirmGoogleMapsBtnHtml(state.activeRouteIdx, '✅ Chấp nhận lộ trình này & mở Google Maps')
        ].join('');
        bindCloseBtn();
        bindConfirmGoogleMapsBtn();
      });
    }

    var btnReroute = document.getElementById('gar-btn-reroute');
    if (btnReroute) {
      btnReroute.addEventListener('click', handleRerouteClick);
    }
  }

  function renderComparePanel() {
    var r1 = state.routes[0];
    var r2 = state.routes[1];
    if (!r1) { return; }

    var leastRiskIdx = getLeastHazardousRouteIndex(r2 ? [r1, r2] : [r1]);
    var leastRiskName = leastRiskIdx === 1 ? 'Tuyến 2 (Thay thế)' : 'Tuyến 1 (Chính)';

    if (!r2) {
      var h1 = (r1.hazards && r1.hazards[0]) || null;
      var whyText1 = h1 ? h1.whySimple : 'Độ dốc vách taluy kết hợp lượng mưa và độ ẩm đất đạt ngưỡng cảnh báo cao.';
      infoCard.innerHTML = [
        '<div class="gar-info-head">',
        '  <div>',
        '    <span class="gar-badge is-priority">TẠM DỪNG CHUYẾN ĐI (3–6 GIỜ)</span>',
        '    <div style="font-weight:800;font-size:14px;color:#0f172a;margin-top:5px;">Không có tuyến tránh hợp lệ nào khác</div>',
        '  </div>',
        '  <button type="button" class="gar-close-panel" id="gar-close-info" title="Đóng">✕</button>',
        '</div>',
        buildOutOfProvinceNoticeHtml(r1),
        '<div class="gar-rec-box"><strong>Khuyến cáo tạm dừng chuyến đi:</strong> Khu vực này không có tuyến đường tránh liền mạch phù hợp (các nhánh phụ đều là đường cụt hoặc vòng quá xa). Bạn nên tạm dừng di chuyển trong <strong>3–6 giờ tới</strong> để chờ mưa và độ ẩm đất giảm bớt.</div>',
        '<div class="gar-why-box"><div class="gar-why-title">Vì sao có cảnh báo?</div><p class="gar-why-text">' + escapeHtml(whyText1) + '</p></div>',
        '<div class="gar-decision-row">',
        '  <button type="button" class="gar-btn-continue" id="gar-keep-only">Xem chi tiết Tuyến 1</button>',
        '  <button type="button" class="gar-btn-reroute" id="gar-postpone" style="background:#b91028;">Tạm dừng chuyến đi</button>',
        '</div>'
      ].join('');
      infoCard.classList.add('is-open');
      bindCloseBtn();
      document.getElementById('gar-keep-only').addEventListener('click', function () {
        state.compareMode = false;
        renderHazardDetailPanel(r1, 0);
      });
      document.getElementById('gar-postpone').addEventListener('click', function () {
        clearBtn.click();
      });
      return;
    }

    var r1Peak = getRoutePeakRiskInfo(r1);
    var r2Peak = getRoutePeakRiskInfo(r2);
    var r1Exp = computeRouteExposureMetrics(r1);
    var r2Exp = computeRouteExposureMetrics(r2);
    var h1Top = (r1.hazards || [])[0] || null;
    var h2Top = (r2.hazards || [])[0] || null;
    var chosenRoute = state.routes[state.activeRouteIdx] || r1;
    var r2TitleShort = r2.isWideDetour ? 'Tuyến vòng xa' : 'Tuyến 2 (Thay thế)';
    var chosenLabel = state.activeRouteIdx === 0 ? 'Tuyến 1' : (r2.isWideDetour ? 'Tuyến vòng xa' : 'Tuyến 2');
    var leastRiskShort = leastRiskIdx === 1 ? r2TitleShort : 'Tuyến 1 (Chính)';

    var r1Badge = '<span class="gar-badge ' + r1Peak.badgeCls + '">' + escapeHtml(r1Peak.title) + '</span>';
    var r2Badge = '<span class="gar-badge ' + r2Peak.badgeCls + '">' + escapeHtml(r2Peak.title) + '</span>';

    var r1ExpTxt = r1Exp.segDangerKm > 0
      ? ('Đoạn nguy hiểm: <strong>' + formatKm(r1Exp.segDangerKm) + '</strong>')
      : ('Phơi nhiễm: <strong>~' + formatKm(r1Exp.exposureKm) + '</strong>');
    var r2ExpTxt = r2Exp.segDangerKm > 0
      ? ('Đoạn nguy hiểm: <strong>' + formatKm(r2Exp.segDangerKm) + '</strong>')
      : ('Phơi nhiễm: <strong>~' + formatKm(r2Exp.exposureKm) + '</strong>');

    var wideActionHtml = !state.wideDetourTried
      ? '<button type="button" class="gar-btn-wide" id="gar-btn-wide-reroute">🔄 Tìm hướng vòng xa hơn</button>'
      : '<div style="margin-top:8px;font-size:11.5px;color:#64748b;text-align:center;">Đã quét hướng vòng xa hơn nhưng các nhánh đèo quanh khu vực đều có cảnh báo cao.</div>';

    infoCard.innerHTML = [
      '<div class="gar-info-head">',
      '  <div>',
      '    <span class="gar-badge is-priority">MỌI TUYẾN ĐÈO ĐỀU NGUY HIỂM</span>',
      '    <div style="font-weight:800;font-size:14px;color:#991b1b;margin-top:5px;">Khuyến cáo tạm dừng chuyến đi (3–6 giờ)</div>',
      '  </div>',
      '  <button type="button" class="gar-close-panel" id="gar-close-info" title="Đóng">✕</button>',
      '</div>',
      buildOutOfProvinceNoticeHtml(chosenRoute),
      '<div class="gar-rec-box"><strong>Không tìm thấy tuyến an toàn:</strong> Cả tuyến chính và tuyến tránh đều ghi nhận nguy cơ sạt lở rất cao. Bạn nên <strong>tạm hoãn di chuyển trong 3–6 giờ</strong> để chờ mưa và độ ẩm đất giảm bớt.</div>',
      '<div class="gar-warn-note-box">⚠️ Nếu bắt buộc di chuyển khẩn cấp, <strong>' + escapeHtml(leastRiskShort) + '</strong> có mức độ rủi ro &amp; thời gian đỡ bất lợi hơn (đang xem: <strong>' + escapeHtml(chosenLabel) + '</strong>).</div>',
      '<div class="gar-compare-grid">',
      '  <div class="gar-compare-col' + (state.activeRouteIdx === 0 ? ' is-selected' : '') + '" data-ridx="0">',
      '    <div class="gar-compare-title">Tuyến 1 (Chính)</div>',
      '    <div><strong>' + formatDuration(r1.durationS) + '</strong> · ' + formatDistance(r1.distanceM) + '</div>',
      '    <div>' + r1Badge + '</div>',
      '    <div style="font-size:11.5px;color:#64748b;">Điểm xung yếu: <strong>' + r1Exp.redCount + '</strong> · ' + r1ExpTxt + '</div>',
      '    <div class="gar-compare-why">' + escapeHtml(h1Top ? h1Top.whySimple : 'Có đoạn cảnh báo nguy cơ cao.') + '</div>',
      '  </div>',
      '  <div class="gar-compare-col' + (state.activeRouteIdx === 1 ? ' is-selected' : '') + '" data-ridx="1">',
      '    <div class="gar-compare-title">' + escapeHtml(r2TitleShort) + '</div>',
      '    <div><strong>' + formatDuration(r2.durationS) + '</strong> · ' + formatDistance(r2.distanceM) + '</div>',
      '    <div>' + r2Badge + '</div>',
      '    <div style="font-size:11.5px;color:#64748b;">Điểm xung yếu: <strong>' + r2Exp.redCount + '</strong> · ' + r2ExpTxt + '</div>',
      '    <div class="gar-compare-why">' + escapeHtml(h2Top ? h2Top.whySimple : 'Có đoạn cảnh báo nguy cơ cao.') + '</div>',
      '  </div>',
      '</div>',
      '<div class="gar-decision-row">',
      '  <button type="button" class="gar-btn-continue" id="gar-pick-r1">Xem Tuyến 1</button>',
      '  <button type="button" class="gar-btn-reroute" id="gar-pick-r2">Xem ' + escapeHtml(r2.isWideDetour ? 'Tuyến vòng' : 'Tuyến 2') + '</button>',
      '</div>',
      wideActionHtml,
      buildConfirmGoogleMapsBtnHtml(state.activeRouteIdx, '⚠️ Vẫn đi ' + chosenLabel + ' & mở Google Maps')
    ].join('');

    infoCard.classList.add('is-open');
    infoCard.scrollTop = 0;
    bindCloseBtn();
    bindConfirmGoogleMapsBtn();

    infoCard.querySelectorAll('.gar-compare-col').forEach(function (col) {
      var rIdx = parseInt(col.getAttribute('data-ridx'), 10);
      col.addEventListener('mouseenter', function () { applyRouteHoverHighlight(rIdx); });
      col.addEventListener('mouseleave', function () { applyRouteHoverHighlight(null); });
      col.addEventListener('click', function () {
        state.activeRouteIdx = rIdx;
        renderMapRoutes();
        renderComparePanel();
      });
    });

    document.getElementById('gar-pick-r1').addEventListener('click', function () {
      state.activeRouteIdx = 0;
      state.compareMode = false;
      renderMapRoutes();
      renderHazardDetailPanel(state.routes[0], 0);
    });
    document.getElementById('gar-pick-r2').addEventListener('click', function () {
      state.activeRouteIdx = 1;
      state.compareMode = false;
      renderMapRoutes();
      renderHazardDetailPanel(state.routes[1], 0);
    });

    var wideBtn = document.getElementById('gar-btn-wide-reroute');
    if (wideBtn) {
      wideBtn.addEventListener('click', handleWideRerouteClick);
    }
  }

  function bindCloseBtn() {
    var cBtn = document.getElementById('gar-close-info');
    if (cBtn) {
      cBtn.addEventListener('click', function () {
        infoCard.classList.remove('is-open');
      });
    }
  }

  // PA 2 (Mức mạnh): Prefetch Valhalla (vòng 1 cục bộ 75m) + quét ngầm /api/scan-route cho tuyến tránh #1 ngay khi tuyến chính có cảnh báo Đỏ
  function startDetourPrefetch(primaryRoute, token) {
    abortDetourPrefetch();
    if (!primaryRoute || !Array.isArray(primaryRoute.hazards) || !primaryRoute.hazards.length) {
      return;
    }
    var targetDateStr = getTargetScanDateStr();
    var pPts = preparePointsForScanRoute(primaryRoute.coords, 1500);
    var pKey = buildScanRouteCacheKey(pPts, targetDateStr);
    if (!pKey) { return; }

    var pfCtrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    var pfSignal = pfCtrl ? pfCtrl.signal : null;
    var pf = {
      key: pKey,
      token: token,
      controller: pfCtrl,
      candidatesPromise: null,
      scanPromises: {}
    };
    detourPrefetch = pf;

    pf.candidatesPromise = findCleanDetourCandidates(primaryRoute, token, pfSignal, { mode: 'local' })
      .then(function (cands) {
        if (detourPrefetch !== pf || token !== routeSearchToken || (pfSignal && pfSignal.aborted)) {
          return [];
        }
        if (Array.isArray(cands) && cands.length > 0) {
          var cand0 = cands[0];
          var c0Pts = preparePointsForScanRoute(cand0.coords, 1500);
          var c0Key = buildScanRouteCacheKey(c0Pts, targetDateStr);
          if (c0Key && !pf.scanPromises[c0Key]) {
            pf.scanPromises[c0Key] = scanRouteWithBackend(cand0.coords, token, pfSignal, { silent: true })
              .catch(function () { return null; });
          }
        }
        return Array.isArray(cands) ? cands : [];
      })
      .catch(function () { return []; });
  }

  async function handleRerouteClick() {
    if (state.isBusy || !state.routes.length) { return; }
    var token = routeSearchToken;
    var signal = resetActiveAbortController();
    state.isBusy = true;
    goBtn.disabled = true;
    showLoadingPanel('Đang tìm tuyến tránh cục bộ gần nhất (ưu tiên rẽ đèo kế bên)...', token);

    var primary = state.routes[0];
    var lockedStart = primary.startPt || state.start;
    var lockedEnd = primary.endPt || state.end;
    var targetDateStr = getTargetScanDateStr();
    var primaryKey = buildScanRouteCacheKey(preparePointsForScanRoute(primary.coords, 1500), targetDateStr);
    var activePf = (detourPrefetch && detourPrefetch.key === primaryKey && detourPrefetch.token === token)
      ? detourPrefetch
      : null;

    var onMainAbort = function () { abortDetourPrefetch(); };
    if (activePf && signal && signal.addEventListener) {
      signal.addEventListener('abort', onMainAbort, { once: true });
    }

    try {
      var candidates = activePf
        ? await activePf.candidatesPromise
        : await findCleanDetourCandidates(primary, token, signal, { mode: 'local' });
      if (token !== routeSearchToken) { return; }

      if (!candidates.length) {
        state.routes = [primary];
        state.activeRouteIdx = 0;
        state.compareMode = true;
        renderMapRoutes();
        renderComparePanel();
        return;
      }

      var evaluatedDetours = [];
      var bestNoRedRoute = null;

      for (var cIdx = 0; cIdx < candidates.length; cIdx++) {
        if (token !== routeSearchToken) { return; }
        var cand = candidates[cIdx];
        var candKey = buildScanRouteCacheKey(preparePointsForScanRoute(cand.coords, 1500), targetDateStr);
        showLoadingPanel('Đang quét 100% khúc cua tuyến tránh ' + (cIdx + 1) + '/' + candidates.length + ' (' + formatDuration(cand.durationS) + ')...', token);

        var scanRes = null;
        if (activePf && candKey && activePf.scanPromises[candKey]) {
          scanRes = await activePf.scanPromises[candKey];
          if (token !== routeSearchToken || (signal && signal.aborted)) { return; }
        }
        if (!scanRes) {
          scanRes = await scanRouteWithBackend(cand.coords, token, signal);
        }
        if (token !== routeSearchToken || !scanRes) { return; }

        var routeObj = {
          id: 'alt_' + cIdx,
          label: 'Tuyến thay thế tối ưu thời gian & an toàn',
          startPt: lockedStart,
          endPt: lockedEnd,
          coords: cand.coords,
          distanceM: cand.distanceM,
          durationS: cand.durationS,
          slowRoadRatio: cand.slowRoadRatio || 0,
          hazards: scanRes.hazards,
          yellowWarnings: scanRes.yellowWarnings,
          dangerSegments: scanRes.dangerSegments || [],
          maxProbPct: scanRes.maxProbPct || 0,
          maxRiskTier: scanRes.maxRiskTier || 'low',
          hasOutOfProvince: scanRes.hasOutOfProvince,
          inScopeKm: scanRes.inScopeKm,
          totalRouteKm: scanRes.totalRouteKm
        };
        evaluatedDetours.push(routeObj);

        // PA 1: Dừng sớm ngay khi tìm thấy tuyến tránh sạch điểm Đỏ (không chờ quét thêm tuyến #2, #3)
        if (scanRes.hazards.length === 0) {
          bestNoRedRoute = routeObj;
          break;
        }
      }

      abortDetourPrefetch();

      if (bestNoRedRoute) {
        state.routes = [bestNoRedRoute];
        state.activeRouteIdx = 0;
        state.compareMode = false;
        renderMapRoutes();
        renderSafePanel(bestNoRedRoute, true, primary);
      } else {
        evaluatedDetours.sort(function (a, b) {
          return computeRouteSafetyTimeScore(a) - computeRouteSafetyTimeScore(b);
        });
        var bestAlt = evaluatedDetours[0];
        state.wideDetourTried = false;
        state.triedDetourCoords = evaluatedDetours.map(function (r) { return r.coords; });
        state.accumulatedDetourHazards = evaluatedDetours.reduce(function (acc, r) {
          return acc.concat(r.hazards || []);
        }, []);
        state.routes = [primary, bestAlt];
        state.activeRouteIdx = getLeastHazardousRouteIndex([primary, bestAlt]);
        state.compareMode = true;
        renderMapRoutes();
        renderComparePanel();
      }
    } catch (err) {
      if (token !== routeSearchToken || (err && err.name === 'AbortError')) { return; }
      infoCard.innerHTML = '<p style="margin:0;font-size:13px;color:#b91c1c;font-weight:600;">⚠️ ' + escapeHtml(err.message || 'Không thể quét tuyến tránh lúc này.') + '</p>';
      infoCard.classList.add('is-open');
    } finally {
      if (activePf && signal && signal.removeEventListener) {
        signal.removeEventListener('abort', onMainAbort);
      }
      if (token === routeSearchToken) {
        state.isBusy = false;
        goBtn.disabled = false;
      }
    }
  }

  // Chế độ 1B: Chỉ chạy khi người dùng chủ động bấm "Tìm hướng vòng xa hơn"
  async function handleWideRerouteClick() {
    if (state.isBusy || !state.routes.length) { return; }
    var token = routeSearchToken;
    var signal = resetActiveAbortController();
    abortDetourPrefetch();
    state.isBusy = true;
    goBtn.disabled = true;
    state.wideDetourTried = true;
    showLoadingPanel('Đang tìm hướng vòng xa hơn (né đồng thời các tuyến đèo đã có cảnh báo Đỏ)...', token);

    var primary = state.routes[0];
    var prevAlt = state.routes[1] || null;
    var lockedStart = primary.startPt || state.start;
    var lockedEnd = primary.endPt || state.end;

    try {
      var wideCandidates = await findCleanDetourCandidates(primary, token, signal, {
        mode: 'wide',
        extraHazards: state.accumulatedDetourHazards || [],
        excludeRouteCoordsList: state.triedDetourCoords || []
      });
      if (token !== routeSearchToken) { return; }

      if (!wideCandidates.length) {
        state.routes = prevAlt ? [primary, prevAlt] : [primary];
        state.activeRouteIdx = getLeastHazardousRouteIndex(state.routes);
        state.compareMode = true;
        renderMapRoutes();
        renderComparePanel();
        return;
      }

      var evaluatedWide = [];
      var bestNoRedRoute = null;
      var maxScan = Math.min(2, wideCandidates.length);

      for (var cIdx = 0; cIdx < maxScan; cIdx++) {
        if (token !== routeSearchToken) { return; }
        var cand = wideCandidates[cIdx];
        showLoadingPanel('Đang quét tuyến vòng xa ' + (cIdx + 1) + '/' + maxScan + ' (' + formatDuration(cand.durationS) + ')...', token);

        var scanRes = await scanRouteWithBackend(cand.coords, token, signal);
        if (token !== routeSearchToken || !scanRes) { return; }

        var routeObj = {
          id: 'wide_' + cIdx,
          label: 'Tuyến vòng xa tránh sạt lở',
          isWideDetour: true,
          startPt: lockedStart,
          endPt: lockedEnd,
          coords: cand.coords,
          distanceM: cand.distanceM,
          durationS: cand.durationS,
          slowRoadRatio: cand.slowRoadRatio || 0,
          hazards: scanRes.hazards,
          yellowWarnings: scanRes.yellowWarnings,
          dangerSegments: scanRes.dangerSegments || [],
          maxProbPct: scanRes.maxProbPct || 0,
          maxRiskTier: scanRes.maxRiskTier || 'low',
          hasOutOfProvince: scanRes.hasOutOfProvince,
          inScopeKm: scanRes.inScopeKm,
          totalRouteKm: scanRes.totalRouteKm
        };
        evaluatedWide.push(routeObj);

        if (scanRes.hazards.length === 0) {
          bestNoRedRoute = routeObj;
          break;
        }
      }

      if (bestNoRedRoute) {
        state.routes = [bestNoRedRoute];
        state.activeRouteIdx = 0;
        state.compareMode = false;
        renderMapRoutes();
        renderSafePanel(bestNoRedRoute, true, primary);
      } else {
        var pool = evaluatedWide.slice();
        if (prevAlt) { pool.push(prevAlt); }
        pool.sort(function (a, b) {
          return computeRouteSafetyTimeScore(a) - computeRouteSafetyTimeScore(b);
        });
        var bestAlt = pool[0];
        state.routes = [primary, bestAlt];
        state.activeRouteIdx = getLeastHazardousRouteIndex([primary, bestAlt]);
        state.compareMode = true;
        renderMapRoutes();
        renderComparePanel();
      }
    } catch (err) {
      if (token !== routeSearchToken || (err && err.name === 'AbortError')) { return; }
      infoCard.innerHTML = '<p style="margin:0;font-size:13px;color:#b91c1c;font-weight:600;">⚠️ ' + escapeHtml(err.message || 'Không thể quét hướng vòng xa hơn lúc này.') + '</p>';
      infoCard.classList.add('is-open');
    } finally {
      if (token === routeSearchToken) {
        state.isBusy = false;
        goBtn.disabled = false;
      }
    }
  }

  async function startRouteSearch() {
    if (state.isBusy) { return; }
    closeSuggest();
    abortDetourPrefetch();

    var token = ++routeSearchToken;
    var signal = resetActiveAbortController();

    // PA 1: Chạy geocode Điểm đi & Điểm đến song song thay vì nối tiếp
    var geocodeTasks = [];
    if (!state.start && startInput.value.trim()) {
      geocodeTasks.push(
        fetchGeocode(startInput.value.trim())
          .then(function (sList) {
            if (token === routeSearchToken && sList.length) {
              setEndpoint('start', sList[0].lat, sList[0].lon, sList[0].label);
            }
          })
          .catch(function () {})
      );
    }
    if (!state.end && endInput.value.trim()) {
      geocodeTasks.push(
        fetchGeocode(endInput.value.trim())
          .then(function (eList) {
            if (token === routeSearchToken && eList.length) {
              setEndpoint('end', eList[0].lat, eList[0].lon, eList[0].label);
            }
          })
          .catch(function () {})
      );
    }
    if (geocodeTasks.length) {
      await Promise.all(geocodeTasks);
    }

    if (token !== routeSearchToken) { return; }

    if (!state.start || !state.end) {
      infoCard.innerHTML = '<p style="margin:0;font-size:13px;color:#b45309;font-weight:600;">Vui lòng nhập hoặc bấm trên bản đồ để chọn đủ cả Điểm đi và Điểm đến.</p>';
      infoCard.classList.add('is-open');
      return;
    }

    state.isBusy = true;
    goBtn.disabled = true;
    state.compareMode = false;
    state.hoveredRouteIdx = null;
    state.wideDetourTried = false;
    state.triedDetourCoords = [];
    state.accumulatedDetourHazards = [];
    showLoadingPanel('Đang tìm tuyến đường tối ưu...', token);

    var lockedStart = { lat: Number(state.start.lat), lon: Number(state.start.lon), label: state.start.label };
    var lockedEnd = { lat: Number(state.end.lat), lon: Number(state.end.lon), label: state.end.label };

    try {
      var osrmRoutes = await fetchOsrmRoutes([lockedStart, lockedEnd], {
        alternatives: true,
        withSteps: false,
        signal: signal
      });
      if (token !== routeSearchToken) { return; }

      osrmRoutes.sort(function (a, b) { return a.durationS - b.durationS; });
      var best = osrmRoutes[0];
      var primaryRoute = {
        id: 'primary',
        label: 'Tuyến đường tối ưu thời gian',
        startPt: lockedStart,
        endPt: lockedEnd,
        coords: best.coords,
        distanceM: best.distanceM,
        durationS: best.durationS,
        hazards: [],
        yellowWarnings: [],
        dangerSegments: [],
        maxProbPct: 0,
        maxRiskTier: 'low',
        hasOutOfProvince: false,
        inScopeKm: null,
        totalRouteKm: null
      };

      state.routes = [primaryRoute];
      state.activeRouteIdx = 0;
      renderMapRoutes();

      showLoadingPanel('Đang quét liên tục 100% khúc cua dọc hành lang tuyến đường (POST /api/scan-route)...', token);
      var scanRes = await scanRouteWithBackend(primaryRoute.coords, token, signal);
      if (token !== routeSearchToken || !scanRes) { return; }

      primaryRoute.hazards = scanRes.hazards;
      primaryRoute.yellowWarnings = scanRes.yellowWarnings;
      primaryRoute.dangerSegments = scanRes.dangerSegments || [];
      primaryRoute.maxProbPct = scanRes.maxProbPct || 0;
      primaryRoute.maxRiskTier = scanRes.maxRiskTier || 'low';
      primaryRoute.hasOutOfProvince = scanRes.hasOutOfProvince;
      primaryRoute.inScopeKm = scanRes.inScopeKm;
      primaryRoute.totalRouteKm = scanRes.totalRouteKm;

      renderMapRoutes();
      if (primaryRoute.hazards.length > 0 || primaryRoute.dangerSegments.length > 0) {
        state.selectedHazardIdx = 0;
        renderHazardDetailPanel(primaryRoute, 0);
        if (primaryRoute.hazards.length > 0) {
          startDetourPrefetch(primaryRoute, token);
        }
      } else {
        renderSafePanel(primaryRoute, false);
      }
    } catch (err) {
      if (token !== routeSearchToken || (err && err.name === 'AbortError')) { return; }
      infoCard.innerHTML = '<p style="margin:0;font-size:13px;color:#b91c1c;font-weight:600;">⚠️ ' + escapeHtml(err.message || 'Không thể tải tuyến đường lúc này.') + '</p>';
      infoCard.classList.add('is-open');
    } finally {
      if (token === routeSearchToken) {
        state.isBusy = false;
        goBtn.disabled = false;
      }
    }
  }

  goBtn.addEventListener('click', startRouteSearch);
  startInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); startRouteSearch(); } });
  endInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); startRouteSearch(); } });
});