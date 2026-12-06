document.addEventListener('DOMContentLoaded', function () {
  var mapEl = document.getElementById('gar-map');
  if (!mapEl || typeof L === 'undefined') { return; }

  var API_BASE = 'https://geoalert-api.onrender.com';
  var STATIC_DATA_BASE = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? '../data'
    : 'https://benkz15.github.io/GEOALERT/data';
  var OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';
  var DANGER_THRESHOLD = 85; // Ngưỡng Nguy cơ cao / Lõi ưu tiên theo chuẩn V9.5e (>= 85%)
  var ROUTE_CORRIDOR_TOLERANCE_M = 75; // Lấy icon điểm nóng nằm trong phạm vi +-75m kể từ tim tuyến đường
  var HAZARD_YELLOW_SEGMENT_RADIUS_M = 450; // Tô màu vàng đoạn đường lân cận điểm cảnh báo tam giác
  var LAM_DONG_BOUNDS = L.latLngBounds([11.15, 107.30], [12.30, 108.85]);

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

  // --- Font chữ pill + Animation tam giác đỏ + Hover tuyến + Nút Google Maps ---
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

  // --- Ô chọn ngày bên cạnh nhãn "Trực tiếp (Hiện tại)" ---
  function getVnDateWithOffset(offsetDays) {
    var vnNow = new Date(Date.now() + 7 * 3600 * 1000);
    var d = new Date(vnNow.getTime() + (offsetDays || 0) * 86400 * 1000);
    return d.toISOString().slice(0, 10);
  }

  // --- BỘ NHỚ ĐỆM BỀN VỮNG (localStorage) DÙNG CHUNG VỚI BẢN ĐỒ NGUY CƠ ---
  var STORAGE_PREFIX = 'ga_v95_';
  var TTL_HISTORY_MS = 14 * 86400 * 1000; // Ngày lịch sử: lưu 14 ngày
  var TTL_LIVE_MS    = 90 * 60 * 1000;    // Hôm nay / dự báo: lưu 90 phút

  function getTtlForDate(dateStr) {
    return (dateStr && dateStr < getVnDateWithOffset(0)) ? TTL_HISTORY_MS : TTL_LIVE_MS;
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

  // --- BỘ NHỚ ĐỆM TĨNH TỪ GITHUB PAGES (Dùng chung daily-cache.json & v92-static.json) ---
  var v92StaticCache = null;
  var dailyStaticCache = null;
  var staticTileCentersByDate = {};

  function fetchStaticJsonWithTimeout(url, timeoutMs) {
    return new Promise(function (resolve) {
      var done = false;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (!done) {
          done = true;
          if (ctrl) { try { ctrl.abort(); } catch (e) {} }
          resolve(null);
        }
      }, timeoutMs || 4000);

      var opts = ctrl ? { signal: ctrl.signal, cache: 'no-cache' } : { cache: 'no-cache' };
      fetch(url, opts)
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(function (json) {
          if (!done) {
            done = true;
            clearTimeout(timer);
            resolve(json);
          }
        })
        .catch(function () {
          if (!done) {
            done = true;
            clearTimeout(timer);
            resolve(null);
          }
        });
    });
  }

  function registerStaticTilesMap(tilesMap) {
    if (!tilesMap || typeof tilesMap !== 'object') { return; }
    Object.keys(tilesMap).forEach(function (tKey) {
      var pack = tilesMap[tKey];
      var icons = Array.isArray(pack) ? pack : (pack && Array.isArray(pack.icons) ? pack.icons : null);
      if (icons) {
        if (!corridorTileCache[tKey]) {
          corridorTileCache[tKey] = icons;
        }
        var parts = tKey.split('_');
        if (parts.length === 3) {
          var dStr = parts[0];
          var latNum = Number(parts[1]);
          var lonNum = Number(parts[2]);
          if (!Number.isNaN(latNum) && !Number.isNaN(lonNum)) {
            if (!staticTileCentersByDate[dStr]) { staticTileCentersByDate[dStr] = []; }
            staticTileCentersByDate[dStr].push({ lat: latNum, lon: lonNum, tileKey: tKey });
          }
        }
      }
    });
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
  var yellowSegmentLayerGroup = L.layerGroup().addTo(map);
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
    selectedHazardIdx: 0
  };

  // Tự động nhận diện các API tối ưu của Backend (nếu 404 tự lùi về nhánh dự phòng)
  var provinceHotspotsSupported = null;
  var batchPredictSupported = null;

  var routeVisualRefs = [];
  var suggestTimer = null;
  var routeSearchToken = 0;
  var predictPointCache = {};
  var provinceHotspotsCache = {};
  var corridorTileCache = {};

  // Tải nền ngay khi mở trang để sẵn sàng trước khi người dùng bấm tìm đường
  var staticDataReadyPromise = Promise.all([
    fetchStaticJsonWithTimeout(STATIC_DATA_BASE + '/v92-static.json', 4000),
    fetchStaticJsonWithTimeout(STATIC_DATA_BASE + '/daily-cache.json?t=' + Math.floor(Date.now() / (15 * 60 * 1000)), 4000)
  ]).then(function (arr) {
    v92StaticCache = (arr[0] && typeof arr[0] === 'object') ? arr[0] : null;
    dailyStaticCache = (arr[1] && typeof arr[1] === 'object') ? arr[1] : null;
    if (v92StaticCache && v92StaticCache.hotspots) {
      registerStaticTilesMap(v92StaticCache.hotspots);
    }
    if (dailyStaticCache && dailyStaticCache.tiles) {
      registerStaticTilesMap(dailyStaticCache.tiles);
    }
  }).catch(function () {});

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
    return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function distancePointToSegmentM(pLat, pLon, lat1, lon1, lat2, lon2) {
    var meanLatRad = ((lat1 + lat2 + pLat) / 3) * (Math.PI / 180);
    var metersPerDegLat = 111320;
    var metersPerDegLon = 111320 * Math.cos(meanLatRad);

    var bx = (lon2 - lon1) * metersPerDegLon;
    var by = (lat2 - lat1) * metersPerDegLat;
    var px = (pLon - lon1) * metersPerDegLon;
    var py = (pLat - lat1) * metersPerDegLat;

    var lenSq = bx * bx + by * by;
    if (lenSq === 0) {
      return Math.hypot(px, py);
    }
    var t = (px * bx + py * by) / lenSq;
    if (t < 0) { t = 0; }
    else if (t > 1) { t = 1; }
    var projX = t * bx;
    var projY = t * by;
    return Math.hypot(px - projX, py - projY);
  }

  function distancePointToPolylineM(lat, lon, coords) {
    if (!Array.isArray(coords) || !coords.length) { return Infinity; }
    if (coords.length === 1) {
      return haversineM(lat, lon, coords[0][0], coords[0][1]);
    }
    var minDist = Infinity;
    for (var i = 0; i < coords.length - 1; i++) {
      var d = distancePointToSegmentM(lat, lon, coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1]);
      if (d < minDist) { minDist = d; }
    }
    return minDist;
  }

  // --- Tô màu vàng đoạn đường đi qua khu vực cảnh báo icon tam giác ---
  function renderYellowHazardSegments(route) {
    yellowSegmentLayerGroup.clearLayers();
    var coords = (route && Array.isArray(route.coords)) ? route.coords : [];
    var hazards = (route && Array.isArray(route.hazards)) ? route.hazards : [];
    if (coords.length < 2 || !hazards.length) { return; }

    var activeSeg = [];
    for (var i = 0; i < coords.length - 1; i++) {
      var midLat = (coords[i][0] + coords[i + 1][0]) / 2;
      var midLon = (coords[i][1] + coords[i + 1][1]) / 2;
      var nearHazard = hazards.some(function (h) {
        return haversineM(midLat, midLon, h.lat, h.lon) <= HAZARD_YELLOW_SEGMENT_RADIUS_M;
      });

      if (nearHazard) {
        if (!activeSeg.length) { activeSeg.push(coords[i]); }
        activeSeg.push(coords[i + 1]);
      } else if (activeSeg.length >= 2) {
        L.polyline(activeSeg, {
          color: '#eab308',
          weight: 7,
          opacity: 0.96,
          lineJoin: 'round',
          lineCap: 'round'
        }).addTo(yellowSegmentLayerGroup);
        activeSeg = [];
      } else {
        activeSeg = [];
      }
    }

    if (activeSeg.length >= 2) {
      L.polyline(activeSeg, {
        color: '#eab308',
        weight: 7,
        opacity: 0.96,
        lineJoin: 'round',
        lineCap: 'round'
      }).addTo(yellowSegmentLayerGroup);
    }
  }

  // --- Tìm tuyến ít nguy hiểm nhất trong danh sách tuyến có cảnh báo ---
  function getLeastHazardousRouteIndex(routesList) {
    if (!Array.isArray(routesList) || !routesList.length) { return 0; }
    var bestIdx = 0;
    var bestScore = Infinity;

    routesList.forEach(function (rt, idx) {
      var hs = Array.isArray(rt.hazards) ? rt.hazards : [];
      var maxProb = hs.length ? Math.max.apply(null, hs.map(function (item) { return Number(item.probPct) || 0; })) : 0;
      var score = maxProb * 10 + hs.length * 15 + (Number(rt.distanceM) || 0) / 10000;
      if (score < bestScore) {
        bestScore = score;
        bestIdx = idx;
      }
    });
    return bestIdx;
  }

  function buildGoogleMapsRouteUrl(route) {
    var coords = (route && Array.isArray(route.coords)) ? route.coords : [];
    var originPt = state.start
      ? [Number(state.start.lat), Number(state.start.lon)]
      : (coords.length ? coords[0] : null);
    var destPt = state.end
      ? [Number(state.end.lat), Number(state.end.lon)]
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

    if (coords.length >= 6) {
      var wpCount = Math.min(5, coords.length - 2);
      var waypoints = [];
      for (var w = 1; w <= wpCount; w++) {
        var idx = Math.round((w * (coords.length - 1)) / (wpCount + 1));
        var pt = coords[idx];
        if (pt && !Number.isNaN(pt[0]) && !Number.isNaN(pt[1])) {
          waypoints.push(Number(pt[0]).toFixed(6) + ',' + Number(pt[1]).toFixed(6));
        }
      }
      if (waypoints.length > 0) {
        params.push('waypoints=' + encodeURIComponent(waypoints.join('|')));
      }
    }

    return 'https://www.google.com/maps/dir/?' + params.join('&');
  }

  function buildGoogleMapsLinkHtml(route) {
    var url = buildGoogleMapsRouteUrl(route);
    return '<a href="' + escapeHtml(url) + '" target="_blank" rel="noopener noreferrer" class="gar-gmap-btn">'
      + '<span>🗺️ Mở lộ trình an toàn trên Google Maps</span>'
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

  function checkRouteOutOfLamDong(coords) {
    if (state.start && !LAM_DONG_BOUNDS.contains([state.start.lat, state.start.lon])) {
      return true;
    }
    if (state.end && !LAM_DONG_BOUNDS.contains([state.end.lat, state.end.lon])) {
      return true;
    }
    if (!Array.isArray(coords) || !coords.length) { return false; }
    for (var i = 0; i < coords.length; i++) {
      if (!LAM_DONG_BOUNDS.contains(coords[i])) {
        return true;
      }
    }
    return false;
  }

  function buildOutOfProvinceNoticeHtml(hasOutOfProvince) {
    if (!hasOutOfProvince) { return ''; }
    return [
      '<div style="margin-top:10px;padding:10px 12px;border-radius:10px;background:#fef2f2;border:1.5px solid #b91c1c;border-left:4px solid #b91c1c;color:#7f1d1d;font-size:12.5px;line-height:1.5;box-shadow:0 2px 6px rgba(185,28,28,0.08);">',
      '  <div style="font-weight:800;font-size:13px;color:#b91c1c;margin-bottom:3px;display:flex;align-items:center;gap:6px;">',
      '    <span>⚠️</span><span>Phạm vi áp dụng: Chỉ trong tỉnh Lâm Đồng</span>',
      '  </div>',
      '  <div>Hệ thống GEOALERT hiện chỉ áp dụng đánh giá và cảnh báo sạt lở tại khu vực <strong>tỉnh Lâm Đồng</strong>. Tuyến đường bạn chọn có đoạn nằm ngoài ranh giới tỉnh nên phần ngoài phạm vi chưa được quét dự báo.</div>',
      '</div>'
    ].join('');
  }

  function parseCoordinates(raw) {
    var text = (raw || '').trim();
    var ddRegex = /^([+-]?\d+(?:\.\d+)?)\s*[,;\s]+\s*([+-]?\d+(?:\.\d+)?)$/;
    var m = text.match(ddRegex);
    if (m) {
      var a = Number(m[1]), b = Number(m[2]);
      if (!Number.isNaN(a) && !Number.isNaN(b)) {
        if (Math.abs(a) > 90 && Math.abs(a) <= 180 && Math.abs(b) <= 90) {
          return { lat: b, lon: a };
        }
        if (Math.abs(a) <= 90 && Math.abs(b) <= 180) {
          return { lat: a, lon: b };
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
    routeVisualRefs = [];
    startInput.value = '';
    endInput.value = '';
    startInput.placeholder = 'Chọn điểm đi hoặc tọa độ...';
    closeSuggest();
    routeLayerGroup.clearLayers();
    yellowSegmentLayerGroup.clearLayers();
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

  async function fetchOsrmRoutes(waypoints) {
    var coordStr = waypoints.map(function (pt) { return pt.lon + ',' + pt.lat; }).join(';');
    var url = OSRM_BASE + '/' + coordStr + '?overview=full&geometries=geojson&alternatives=true&steps=false';
    var res = await fetch(url);
    if (!res.ok) { throw new Error('Không tìm được tuyến đường phù hợp.'); }
    var data = await res.json();
    if (!data || data.code !== 'Ok' || !Array.isArray(data.routes) || !data.routes.length) {
      throw new Error('Không tìm được tuyến đường giữa hai điểm này.');
    }
    return data.routes.map(function (r) {
      return {
        coords: r.geometry.coordinates.map(function (c) { return [c[1], c[0]]; }),
        distanceM: r.distance,
        durationS: r.duration
      };
    });
  }

  // Lấy mẫu thích ứng theo chiều dài tuyến để giữ tốc độ nhanh nhưng vẫn bao phủ tốt
  function samplePointsAlongRoute(coords, maxSamples) {
    if (!coords || !coords.length) { return []; }
    var dists = [0];
    var total = 0;
    for (var i = 1; i < coords.length; i++) {
      total += haversineM(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]);
      dists.push(total);
    }
    if (total < 100) {
      return LAM_DONG_BOUNDS.contains(coords[0]) ? [coords[0]] : [];
    }

    var targetCount;
    if (total < 15000) {
      targetCount = Math.max(4, Math.min(6, Math.ceil(total / 2500)));
    } else if (total < 50000) {
      targetCount = Math.max(6, Math.min(10, Math.ceil(total / 4000)));
    } else {
      targetCount = Math.min(maxSamples || 12, Math.ceil(total / 6000));
    }

    var sampled = [];
    for (var s = 0; s <= targetCount; s++) {
      var target = (total * s) / targetCount;
      var idx = 0;
      while (idx < dists.length - 1 && dists[idx + 1] < target) { idx++; }
      var pt = coords[idx];
      if (LAM_DONG_BOUNDS.contains(pt)) {
        sampled.push([Number(pt[0].toFixed(5)), Number(pt[1].toFixed(5))]);
      }
    }
    return sampled;
  }

  // Chia tuyến đường thành các tâm quét bán kính 5 km cách nhau ~7,5 km để phủ kín toàn bộ tuyến đường
  function buildScanCentersAlongRoute(coords, stepM) {
    if (!Array.isArray(coords) || !coords.length) { return []; }
    var centers = [];
    var lastCenter = null;
    var accumDist = 0;

    for (var i = 0; i < coords.length; i++) {
      var pt = coords[i];
      if (!LAM_DONG_BOUNDS.contains(pt)) {
        continue;
      }
      if (!lastCenter) {
        centers.push([Number(pt[0].toFixed(5)), Number(pt[1].toFixed(5))]);
        lastCenter = pt;
        accumDist = 0;
      } else {
        var segD = haversineM(coords[i - 1][0], coords[i - 1][1], pt[0], pt[1]);
        accumDist += segD;
        if (accumDist >= stepM) {
          centers.push([Number(pt[0].toFixed(5)), Number(pt[1].toFixed(5))]);
          lastCenter = pt;
          accumDist = 0;
        }
      }
    }

    for (var j = coords.length - 1; j >= 0; j--) {
      if (LAM_DONG_BOUNDS.contains(coords[j])) {
        var endPt = coords[j];
        if (!lastCenter || haversineM(lastCenter[0], lastCenter[1], endPt[0], endPt[1]) > 2500) {
          centers.push([Number(endPt[0].toFixed(5)), Number(endPt[1].toFixed(5))]);
        }
        break;
      }
    }

    if (centers.length > 14) {
      var reduced = [];
      for (var k = 0; k < 14; k++) {
        var idx = Math.round((k * (centers.length - 1)) / 13);
        reduced.push(centers[idx]);
      }
      return reduced;
    }
    return centers;
  }

  function buildSimpleWhyV95e(inputs) {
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
    if (inp.sm_sat !== undefined && inp.sm_sat !== null) {
      var smPct = Number(inp.sm_sat) <= 1.0001 ? (Number(inp.sm_sat) * 100).toFixed(0) : Number(inp.sm_sat).toFixed(0);
      parts.push('bão hòa ẩm đất ' + smPct + '%');
    }
    if (!parts.length) {
      return 'Độ dốc vách taluy kết hợp lượng mưa và độ bão hòa ẩm đất hiện tại ở mức cao.';
    }
    return 'Nguy cơ tăng cao chủ yếu do ' + parts.join(', ') + '.';
  }

  function buildPhysFactorsList(inputs) {
    var inp = inputs || {};
    var out = [];
    if (inp.slope_eff_deg !== undefined && inp.slope_eff_deg !== null) {
      out.push({ label: 'Dốc hiệu dụng', value: Number(inp.slope_eff_deg).toFixed(1), unit: '°' });
    }
    if (inp.rain_3d_mm !== undefined && inp.rain_3d_mm !== null) {
      out.push({ label: 'Mưa 3 ngày', value: Number(inp.rain_3d_mm).toFixed(1), unit: ' mm' });
    }
    if (inp.rain_15d_mm !== undefined && inp.rain_15d_mm !== null) {
      out.push({ label: 'Mưa 15 ngày', value: Number(inp.rain_15d_mm).toFixed(1), unit: ' mm' });
    }
    if (inp.sm_sat !== undefined && inp.sm_sat !== null) {
      var smVal = Number(inp.sm_sat) <= 1.0001 ? (Number(inp.sm_sat) * 100).toFixed(0) : Number(inp.sm_sat).toFixed(0);
      out.push({ label: 'Ẩm đất SM_Sat', value: smVal, unit: '%' });
    }
    return out;
  }

  function buildRecommendation(probPct, isPriority) {
    if (isPriority || probPct >= 91) {
      return 'Cảnh báo Lõi ưu tiên (≥ 91%): Đoạn đường có nguy cơ trượt lở rất nghiêm trọng. Khuyến cáo đổi tuyến đường tránh khu vực này hoặc tạm hoãn di chuyển qua đèo.';
    }
    return 'Cảnh báo Nguy cơ cao (≥ 85%): Đoạn đường có nguy cơ sạt lở cao. Nên cân nhắc đổi sang tuyến đường thay thế hoặc giảm tốc độ, chú ý quan sát vách taluy.';
  }

  function getCachedPredictPoint(lat, lon, dateStr) {
    var cacheKey = Number(lat).toFixed(4) + '_' + Number(lon).toFixed(4) + '_' + dateStr;
    if (predictPointCache[cacheKey]) {
      return predictPointCache[cacheKey];
    }
    // Kiểm tra bộ nhớ đệm tĩnh (v92-static.json & daily-cache.json)
    if (v92StaticCache && v92StaticCache.points && v92StaticCache.points[cacheKey]) {
      predictPointCache[cacheKey] = v92StaticCache.points[cacheKey];
      return predictPointCache[cacheKey];
    }
    if (dailyStaticCache && dailyStaticCache.points && dailyStaticCache.points[cacheKey]) {
      predictPointCache[cacheKey] = dailyStaticCache.points[cacheKey];
      return predictPointCache[cacheKey];
    }
    var stored = storageGet('pt_' + cacheKey);
    if (stored) {
      predictPointCache[cacheKey] = stored;
      return stored;
    }
    return null;
  }

  function saveCachedPredictPoint(lat, lon, dateStr, data) {
    var cacheKey = Number(lat).toFixed(4) + '_' + Number(lon).toFixed(4) + '_' + dateStr;
    predictPointCache[cacheKey] = data;
    storageSet('pt_' + cacheKey, data, dateStr);
  }

  async function predictSinglePointCached(lat, lon, dateStr) {
    var cached = getCachedPredictPoint(lat, lon, dateStr);
    if (cached) { return cached; }

    var res = await fetch(API_BASE + '/api/predict-point', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        lat: Number(lat),
        lon: Number(lon),
        date: dateStr
      })
    });
    if (!res.ok) { return null; }
    var data = await res.json();
    saveCachedPredictPoint(lat, lon, dateStr, data);
    return data;
  }

  // Dự báo theo lô POST /api/predict-batch (giảm 12 request xuống còn 1 request khi Backend hỗ trợ)
  async function predictPointsBatch(pointsList, dateStr, onProgress, token) {
    await staticDataReadyPromise;

    var results = new Array(pointsList.length);
    var uncached = [];
    var completed = 0;

    for (var i = 0; i < pointsList.length; i++) {
      var pt = pointsList[i];
      var c = getCachedPredictPoint(pt[0], pt[1], dateStr);
      if (c) {
        results[i] = c;
        completed++;
      } else {
        uncached.push({ origIdx: i, lat: pt[0], lon: pt[1] });
      }
    }

    if (typeof onProgress === 'function') { onProgress(completed, pointsList.length); }
    if (!uncached.length) { return results; }

    // Thử gọi /api/predict-batch nếu Backend hỗ trợ
    if (batchPredictSupported !== false && uncached.length > 1) {
      try {
        var bRes = await fetch(API_BASE + '/api/predict-batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            date: dateStr,
            points: uncached.map(function (u) { return { lat: u.lat, lon: u.lon }; })
          })
        });
        if (token !== undefined && token !== routeSearchToken) { return results; }

        if (bRes.status === 404 || bRes.status === 405 || bRes.status === 501) {
          batchPredictSupported = false;
        } else if (bRes.ok) {
          var bData = await bRes.json();
          var list = Array.isArray(bData)
            ? bData
            : (Array.isArray(bData.results) ? bData.results : (Array.isArray(bData.predictions) ? bData.predictions : null));
          if (list && list.length === uncached.length) {
            batchPredictSupported = true;
            for (var bIdx = 0; bIdx < uncached.length; bIdx++) {
              var itemRes = list[bIdx];
              var uItem = uncached[bIdx];
              if (itemRes) {
                saveCachedPredictPoint(uItem.lat, uItem.lon, dateStr, itemRes);
                results[uItem.origIdx] = itemRes;
              }
            }
            if (typeof onProgress === 'function') { onProgress(pointsList.length, pointsList.length); }
            return results;
          }
        }
      } catch (e) {}
    }

    // Nhánh dự phòng: gọi song song tối đa 3 request (phù hợp 0.1 vCPU Render Free)
    var nextPtr = 0;
    var concurrency = Math.min(3, uncached.length);

    async function worker() {
      while (nextPtr < uncached.length) {
        if (token !== undefined && token !== routeSearchToken) { return; }
        var u = uncached[nextPtr++];
        try {
          var data = await predictSinglePointCached(u.lat, u.lon, dateStr);
          if (token !== undefined && token !== routeSearchToken) { return; }
          results[u.origIdx] = data;
        } catch (err) {}
        completed++;
        if (token !== undefined && token !== routeSearchToken) { return; }
        if (typeof onProgress === 'function') { onProgress(completed, pointsList.length); }
      }
    }

    var workers = [];
    for (var w = 0; w < concurrency; w++) {
      workers.push(worker());
    }
    await Promise.all(workers);
    return results;
  }

  function enrichHazardFromPointData(h, ptData) {
    if (!h || !ptData) { return; }
    if (ptData.inputs) {
      h.whySimple = buildSimpleWhyV95e(ptData.inputs);
      h.factors = buildPhysFactorsList(ptData.inputs);
    }
    var pNum = Number(ptData.prob);
    if (!Number.isNaN(pNum)) {
      h.probPct = pNum <= 1.0001 ? pNum * 100 : pNum;
    }
    var sNum = Number(ptData.std);
    if (!Number.isNaN(sNum)) {
      h.stdPct = sNum <= 1.0001 ? sNum * 100 : sNum;
    }
    h.recommendation = buildRecommendation(h.probPct, h.isPriority);
    h.needsDetail = false;
  }

  // Lazy-load chi tiết giải thích cho icon tam giác mà không làm chậm quá trình quét tuyến
  function ensureHazardDetailAsync(h, onUpdated) {
    if (!h || !h.needsDetail || h._loadingDetail) { return; }
    var dateStr = h.date || getTargetScanDateStr();
    var cached = getCachedPredictPoint(h.lat, h.lon, dateStr);
    if (cached) {
      enrichHazardFromPointData(h, cached);
      if (typeof onUpdated === 'function') { onUpdated(); }
      return;
    }

    h._loadingDetail = true;
    var tokenSnapshot = routeSearchToken;
    predictSinglePointCached(h.lat, h.lon, dateStr)
      .then(function (ptData) {
        h._loadingDetail = false;
        if (tokenSnapshot !== routeSearchToken) { return; }
        if (ptData) {
          enrichHazardFromPointData(h, ptData);
        } else {
          h.needsDetail = false;
        }
        if (typeof onUpdated === 'function') { onUpdated(); }
      })
      .catch(function () {
        h._loadingDetail = false;
        h.needsDetail = false;
      });
  }

  function filterIconsOnCorridor(icons, coords, dateStr) {
    var matched = [];
    for (var i = 0; i < icons.length; i++) {
      var pt = icons[i];
      var pLat = Number(pt.lat);
      var pLon = Number(pt.lon);
      if (Number.isNaN(pLat) || Number.isNaN(pLon)) { continue; }
      if (!LAM_DONG_BOUNDS.contains([pLat, pLon])) { continue; }

      var distToRoute = distancePointToPolylineM(pLat, pLon, coords);
      if (distToRoute <= ROUTE_CORRIDOR_TOLERANCE_M) {
        var rawProb = Number(pt.prob);
        var probPct = !Number.isNaN(rawProb) ? (rawProb <= 1.0001 ? rawProb * 100 : rawProb) : DANGER_THRESHOLD;
        var rawStd = Number(pt.std);
        var stdPct = !Number.isNaN(rawStd) ? (rawStd <= 1.0001 ? rawStd * 100 : rawStd) : null;
        var zoneText = pt.zone === 'road'
          ? 'Hành lang đường chính (±200m)'
          : (pt.zone === 'residential' ? 'Khu dân cư (±200m)' : (pt.zone || 'Điểm nóng ưu tiên trên tuyến'));

        var item = {
          lat: pLat,
          lon: pLon,
          date: dateStr,
          probPct: probPct,
          stdPct: stdPct,
          isPriority: true,
          levelText: 'Điểm nóng ưu tiên (' + zoneText + ' · cách tuyến ' + Math.round(distToRoute) + 'm)',
          whySimple: 'Nằm trong vùng lõi điểm nóng động trên tuyến (cách tim đường ~' + Math.round(distToRoute) + 'm) với độ dốc vách taluy, mưa tích lũy và độ ẩm đất ở mức cao.',
          factors: [],
          recommendation: buildRecommendation(probPct, true),
          isDynamicHotspot: true,
          needsDetail: true
        };

        var cachedPt = getCachedPredictPoint(pLat, pLon, dateStr);
        if (cachedPt) {
          enrichHazardFromPointData(item, cachedPt);
        }

        matched.push(item);
      }
    }
    return matched;
  }

  function findNearbyStaticTile(lat, lon, dateStr) {
    var list = staticTileCentersByDate[dateStr];
    if (!Array.isArray(list) || !list.length) { return null; }
    for (var i = 0; i < list.length; i++) {
      if (haversineM(lat, lon, list[i].lat, list[i].lon) <= 2200) {
        return corridorTileCache[list[i].tileKey] || null;
      }
    }
    return null;
  }

  async function fetchCorridorHotspotIcons(coords, dateStr, token) {
    if (!Array.isArray(coords) || !coords.length) { return []; }
    await staticDataReadyPromise;
    if (token !== undefined && token !== routeSearchToken) { return []; }

    // 1. Ưu tiên đọc daily-cache.json nếu trùng ngày đang quét
    if (dailyStaticCache && dailyStaticCache.date === dateStr) {
      if (dailyStaticCache.province_hotspots && Array.isArray(dailyStaticCache.province_hotspots.icons)) {
        provinceHotspotsSupported = true;
        provinceHotspotsCache[dateStr] = dailyStaticCache.province_hotspots.icons;
        return filterIconsOnCorridor(dailyStaticCache.province_hotspots.icons, coords, dateStr);
      }
      if (dailyStaticCache.mode === 'strategic_zones') {
        provinceHotspotsSupported = false;
      }
    }

    // 2. Thử gọi /api/province-hotspots?date=... (dùng chung cache localStorage với Bản đồ nguy cơ)
    if (provinceHotspotsSupported !== false) {
      var cachedProv = provinceHotspotsCache[dateStr] || storageGet('prov_' + dateStr);
      if (cachedProv) {
        var cachedList = Array.isArray(cachedProv) ? cachedProv : (Array.isArray(cachedProv.icons) ? cachedProv.icons : null);
        if (cachedList) {
          provinceHotspotsSupported = true;
          provinceHotspotsCache[dateStr] = cachedList;
          return filterIconsOnCorridor(cachedList, coords, dateStr);
        }
      }

      try {
        var provRes = await fetch(API_BASE + '/api/province-hotspots?date=' + encodeURIComponent(dateStr));
        if (token !== undefined && token !== routeSearchToken) { return []; }

        if (provRes.status === 404) {
          provinceHotspotsSupported = false;
        } else if (provRes.ok) {
          var provData = await provRes.json();
          var provIcons = Array.isArray(provData.icons)
            ? provData.icons
            : (Array.isArray(provData.layer_2_icons) ? provData.layer_2_icons : []);
          provinceHotspotsSupported = true;
          provinceHotspotsCache[dateStr] = provIcons;
          storageSet('prov_' + dateStr, {
            icons: provIcons,
            meta_thresholds: provData.meta_thresholds,
            weather_summary: provData.weather_summary,
            source_mode: provData.source_mode
          }, dateStr);
          return filterIconsOnCorridor(provIcons, coords, dateStr);
        }
      } catch (e) {}
    }

    // 3. Nhánh dự phòng: Quét đa đoạn dọc toàn bộ tuyến đường (tận dụng trước các ô trong daily-cache.json & localStorage)
    var centers = buildScanCentersAlongRoute(coords, 7500);
    if (!centers.length) { return []; }

    var allIcons = [];
    var seen = {};
    function collectIcons(list) {
      (Array.isArray(list) ? list : []).forEach(function (it) {
        var k = Number(it.lat).toFixed(5) + '_' + Number(it.lon).toFixed(5);
        if (!seen[k]) {
          seen[k] = true;
          allIcons.push(it);
        }
      });
    }

    // Nạp sẵn tất cả icon chiến lược đã có trong daily-cache.json của ngày hôm nay
    if (dailyStaticCache && dailyStaticCache.date === dateStr && Array.isArray(dailyStaticCache.merged_icons)) {
      collectIcons(dailyStaticCache.merged_icons);
    }

    var uncachedCenters = [];
    centers.forEach(function (c) {
      var tileKey = dateStr + '_' + c[0].toFixed(2) + '_' + c[1].toFixed(2);
      var cachedTile = corridorTileCache[tileKey]
        || findNearbyStaticTile(c[0], c[1], dateStr)
        || storageGet('tile_' + tileKey);
      if (Array.isArray(cachedTile)) {
        corridorTileCache[tileKey] = cachedTile;
        collectIcons(cachedTile);
      } else {
        uncachedCenters.push({ lat: c[0], lon: c[1], tileKey: tileKey });
      }
    });

    if (uncachedCenters.length > 0) {
      var idxPtr = 0;
      var concurrency = Math.min(3, uncachedCenters.length);

      async function tileWorker() {
        while (idxPtr < uncachedCenters.length) {
          if (token !== undefined && token !== routeSearchToken) { return; }
          var item = uncachedCenters[idxPtr++];
          try {
            var url = API_BASE + '/api/map-layers?date=' + encodeURIComponent(dateStr)
              + '&lat=' + encodeURIComponent(item.lat.toFixed(6))
              + '&lon=' + encodeURIComponent(item.lon.toFixed(6))
              + '&radius_m=5000&include_rasters=false';
            var res = await fetch(url);
            if (token !== undefined && token !== routeSearchToken) { return; }
            if (res.ok) {
              var layerData = await res.json();
              var icons = Array.isArray(layerData.layer_2_icons)
                ? layerData.layer_2_icons
                : (Array.isArray(layerData.icons) ? layerData.icons : []);
              corridorTileCache[item.tileKey] = icons;
              storageSet('tile_' + item.tileKey, icons, dateStr);
              collectIcons(icons);
            }
          } catch (e) {}
        }
      }

      var workers = [];
      for (var w = 0; w < concurrency; w++) {
        workers.push(tileWorker());
      }
      await Promise.all(workers);
    }

    return filterIconsOnCorridor(allIcons, coords, dateStr);
  }

  async function scanHazardsOnRoute(coords, onProgress, token) {
    var sampled = samplePointsAlongRoute(coords, 12);
    var targetDateStr = getTargetScanDateStr();
    var found = [];

    // Chạy song song: quét icon điểm nóng hành lang + dự báo điểm mẫu dọc tuyến
    var corridorIconsPromise = fetchCorridorHotspotIcons(coords, targetDateStr, token);
    var batchPromise = sampled.length > 0
      ? predictPointsBatch(sampled, targetDateStr, onProgress, token)
      : Promise.resolve([]);

    var resultsArr = await Promise.all([batchPromise, corridorIconsPromise]);
    if (token !== undefined && token !== routeSearchToken) { return []; }

    var pointResults = resultsArr[0] || [];
    var corridorIcons = resultsArr[1] || [];

    for (var i = 0; i < sampled.length; i++) {
      var pt = sampled[i];
      var data = pointResults[i];
      if (data && data.status !== 'unavailable' && !(data.detail && data.detail.status === 'unavailable')) {
        var rawProb = Number(data.prob);
        if (!Number.isNaN(rawProb)) {
          var probPct = rawProb <= 1.0001 ? rawProb * 100 : rawProb;
          var rawStd = Number(data.std);
          var stdPct = (!Number.isNaN(rawStd)) ? (rawStd <= 1.0001 ? rawStd * 100 : rawStd) : null;
          var isPriority = Boolean(data.is_priority_hotspot) || probPct >= 91;

          if (probPct >= DANGER_THRESHOLD || isPriority) {
            var tierObj = data.tier || {};
            found.push({
              lat: pt[0],
              lon: pt[1],
              date: targetDateStr,
              probPct: probPct,
              stdPct: stdPct,
              isPriority: isPriority,
              levelText: tierObj.label || (isPriority ? 'Điểm nóng ưu tiên' : 'Nguy cơ cao'),
              whySimple: buildSimpleWhyV95e(data.inputs),
              factors: buildPhysFactorsList(data.inputs),
              recommendation: buildRecommendation(probPct, isPriority),
              needsDetail: false
            });
          }
        }
      }
    }

    // Đưa trực tiếp các icon hành lang vào danh sách mà không chặn vòng lặp await tuần tự
    for (var k = 0; k < corridorIcons.length; k++) {
      found.push(corridorIcons[k]);
    }

    found.sort(function (a, b) { return b.probPct - a.probPct; });
    var clustered = [];
    found.forEach(function (h) {
      var near = clustered.some(function (c) { return haversineM(h.lat, h.lon, c.lat, c.lon) < 600; });
      if (!near) { clustered.push(h); }
    });
    return clustered;
  }

  function routePassesNearHazards(coords, hazards, minDistM) {
    for (var i = 0; i < coords.length; i++) {
      for (var j = 0; j < hazards.length; j++) {
        if (haversineM(coords[i][0], coords[i][1], hazards[j].lat, hazards[j].lon) < minDistM) {
          return true;
        }
      }
    }
    return false;
  }

  function isDistinctRoute(coordsA, coordsB) {
    if (!coordsA.length || !coordsB.length) { return false; }
    var midB = coordsB[Math.floor(coordsB.length / 2)];
    var minDist = Infinity;
    for (var i = 0; i < coordsA.length; i += Math.max(1, Math.floor(coordsA.length / 60))) {
      var d = haversineM(coordsA[i][0], coordsA[i][1], midB[0], midB[1]);
      if (d < minDist) { minDist = d; }
    }
    return minDist > 250;
  }

  async function findAlternativeDetour(primaryRoute) {
    var hazards = primaryRoute.hazards || [];
    var candidates = [];

    try {
      var osrmList = await fetchOsrmRoutes([state.start, state.end]);
      for (var i = 1; i < osrmList.length; i++) {
        if (!routePassesNearHazards(osrmList[i].coords, hazards, 280) && isDistinctRoute(primaryRoute.coords, osrmList[i].coords)) {
          candidates.push(osrmList[i]);
        }
      }
    } catch (e) {}

    if (!candidates.length && hazards.length) {
      var h = hazards[0];
      var dLat = state.end.lat - state.start.lat;
      var dLon = state.end.lon - state.start.lon;
      var norm = Math.sqrt(dLat * dLat + dLon * dLon) || 1;
      var perpLat = -dLon / norm;
      var perpLon = dLat / norm;

      var offsetsDeg = primaryRoute.distanceM > 15000 ? [0.03, -0.03, 0.08, -0.08] : [0.006, -0.006, 0.015, -0.015];
      for (var k = 0; k < offsetsDeg.length; k++) {
        var via = {
          lat: h.lat + perpLat * offsetsDeg[k],
          lon: h.lon + perpLon * offsetsDeg[k]
        };
        try {
          var detours = await fetchOsrmRoutes([state.start, via, state.end]);
          var dRoute = detours[0];
          if (dRoute && !routePassesNearHazards(dRoute.coords, hazards, 260) && isDistinctRoute(primaryRoute.coords, dRoute.coords)) {
            candidates.push(dRoute);
          }
        } catch (e) {}
      }
    }

    if (!candidates.length) { return null; }
    candidates.sort(function (a, b) { return a.distanceM - b.distanceM; });
    return candidates[0];
  }

  function formatHazardProb(h) {
    var p = h.probPct.toFixed(1).replace('.', ',') + '%';
    if (h.stdPct !== null && h.stdPct !== undefined) {
      p += ' ± ' + h.stdPct.toFixed(1).replace('.', ',') + '%';
    }
    return p;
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
    yellowSegmentLayerGroup.eachLayer(function (segLyr) {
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
    yellowSegmentLayerGroup.clearLayers();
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

    // Tô màu vàng các đoạn đường đi qua khu vực cảnh báo icon tam giác
    renderYellowHazardSegments(active);

    (active.hazards || []).forEach(function (h, hIdx) {
      var triColor = h.isPriority ? '#b91c1c' : '#dc2626';
      var iconHtml = '<div class="gar-tri-wrap">'
        + '<div class="gar-pulse-ring"></div>'
        + '<svg class="gar-tri-svg" viewBox="0 0 28 26" width="28" height="28" xmlns="http://www.w3.org/2000/svg">'
        + '  <path d="M14 2 L26 24 L2 24 Z" fill="' + triColor + '" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/>'
        + '  <rect x="12.8" y="9.5" width="2.4" height="7" rx="1" fill="#ffffff"/>'
        + '  <circle cx="14" cy="19.5" r="1.4" fill="#ffffff"/>'
        + '</svg>'
        + '</div>';

      var triIcon = L.divIcon({
        className: 'gar-route-pill-wrap',
        html: iconHtml,
        iconSize: [30, 28],
        iconAnchor: [15, 24]
      });

      var m = L.marker([h.lat, h.lon], { icon: triIcon });
      m.bindTooltip(h.levelText + ' (' + formatHazardProb(h) + ') — Bấm để xem nguyên nhân', { direction: 'top' });
      m.on('click', function (ev) {
        L.DomEvent.stopPropagation(ev);
        state.selectedHazardIdx = hIdx;
        map.panTo([h.lat, h.lon]);
        if (state.compareMode) {
          renderComparePanel();
        } else {
          renderHazardDetailPanel(active, hIdx);
        }
      });
      m.addTo(hazardLayerGroup);
    });

    if (mainLineRef) {
      map.fitBounds(mainLineRef.getBounds(), { paddingTopLeft: [410, 40], paddingBottomRight: [40, 40], maxZoom: 15 });
    }
  }

  function renderSafePanel(route, isRerouted) {
    infoCard.innerHTML = [
      '<div class="gar-info-head">',
      '  <div>',
      '    <span class="gar-badge is-safe">' + (isRerouted ? 'ĐÃ ĐỔI TUYẾN AN TOÀN HƠN' : 'KHÔNG CÓ CẢNH BÁO CAO') + '</span>',
      '    <div style="font-weight:800;font-size:14px;color:#0f172a;margin-top:5px;">' + escapeHtml(route.label) + '</div>',
      '  </div>',
      '  <button type="button" class="gar-close-panel" id="gar-close-info" title="Đóng">✕</button>',
      '</div>',
      '<div class="gar-route-meta">',
      '  <span>Quãng đường: <strong>' + formatDistance(route.distanceM) + '</strong></span>',
      '  <span>Thời gian: <strong>' + formatDuration(route.durationS) + '</strong></span>',
      '</div>',
      buildOutOfProvinceNoticeHtml(route.hasOutOfProvince),
      '<div class="gar-rec-box is-safe" style="color:#166534;border:1.5px solid #166534;border-left:4px solid #166534;border-radius:10px;">',
      isRerouted
        ? 'Đã chuyển sang tuyến đường ngắn nhất tránh khu vực có cảnh báo sạt lở cao. Quét dọc tuyến mới hiện chưa ghi nhận điểm nguy cơ cao (≥ 85%).'
        : 'Không ghi nhận điểm dự báo sạt lở đạt ngưỡng nguy hiểm (≥ 85%) dọc tuyến đường đã chọn ở thời điểm hiện tại. Vui lòng vẫn quan sát thực tế khi lưu thông qua đèo dốc.',
      '</div>',
      buildGoogleMapsLinkHtml(route)
    ].join('');
    infoCard.classList.add('is-open');
    bindCloseBtn();
  }

  function renderHazardDetailPanel(route, hazardIdx) {
    var hazards = route.hazards || [];
    if (!hazards.length) { renderSafePanel(route, false); return; }
    var h = hazards[hazardIdx] || hazards[0];
    var badgeCls = h.isPriority ? 'is-priority' : 'is-high';
    var recCls = h.isPriority ? '' : ' is-high';

    var tabsHtml = '';
    if (hazards.length > 1) {
      tabsHtml = '<div class="gar-hazard-tabs">' + hazards.map(function (item, i) {
        return '<button type="button" class="gar-hazard-tab' + (i === hazardIdx ? ' is-active' : '') + '" data-hidx="' + i + '">'
          + 'Điểm #' + (i + 1) + ' (' + item.probPct.toFixed(0) + '%)</button>';
      }).join('') + '</div>';
    }

    var chipsHtml = (h.factors || []).map(function (f) {
      var val = (f.value !== undefined && f.value !== null) ? (': ' + f.value + (f.unit || '')) : '';
      return '<span class="gar-factor-chip">' + escapeHtml(f.label) + escapeHtml(val) + '</span>';
    }).join('');

    var loadingNoteHtml = h.needsDetail
      ? '<div style="font-size:11.5px;color:#64748b;font-style:italic;margin-top:4px;">Đang tải chi tiết độ dốc, lượng mưa &amp; độ ẩm đất...</div>'
      : '';

    infoCard.innerHTML = [
      '<div class="gar-info-head">',
      '  <div>',
      '    <span class="gar-badge ' + badgeCls + '">' + escapeHtml(h.levelText.toUpperCase()) + ' — ' + escapeHtml(formatHazardProb(h)) + '</span>',
      '    <div style="font-weight:800;font-size:14px;color:#0f172a;margin-top:5px;">Phát hiện ' + hazards.length + ' điểm cảnh báo dọc tuyến</div>',
      '  </div>',
      '  <button type="button" class="gar-close-panel" id="gar-close-info" title="Đóng">✕</button>',
      '</div>',
      '<div class="gar-route-meta">',
      '  <span>Quãng đường: <strong>' + formatDistance(route.distanceM) + '</strong></span>',
      '  <span>Thời gian: <strong>' + formatDuration(route.durationS) + '</strong></span>',
      '  <span>Tọa độ: <strong>' + h.lat.toFixed(4) + ', ' + h.lon.toFixed(4) + '</strong></span>',
      '</div>',
      tabsHtml,
      buildOutOfProvinceNoticeHtml(route.hasOutOfProvince),
      '<div class="gar-rec-box' + recCls + '">' + escapeHtml(h.recommendation) + '</div>',
      '<div class="gar-why-box">',
      '  <div class="gar-why-title">Vì sao có mức dự báo này?</div>',
      '  <p class="gar-why-text">' + escapeHtml(h.whySimple) + '</p>',
      (chipsHtml ? ('  <div class="gar-factor-chips">' + chipsHtml + '</div>') : ''),
      loadingNoteHtml,
      '</div>',
      '<div class="gar-decision-row">',
      '  <button type="button" class="gar-btn-continue" id="gar-btn-continue">Tiếp tục đi</button>',
      '  <button type="button" class="gar-btn-reroute" id="gar-btn-reroute">Đổi tuyến đường</button>',
      '</div>'
    ].join('');

    infoCard.classList.add('is-open');
    bindCloseBtn();

    // Tải lười chi tiết cho điểm đang xem mà không chặn hiển thị bản đồ
    if (h.needsDetail) {
      ensureHazardDetailAsync(h, function () {
        if (!state.compareMode && state.routes[state.activeRouteIdx] === route && state.selectedHazardIdx === hazardIdx && infoCard.classList.contains('is-open')) {
          renderHazardDetailPanel(route, hazardIdx);
        }
      });
    }

    infoCard.querySelectorAll('.gar-hazard-tab').forEach(function (tabBtn) {
      tabBtn.addEventListener('click', function () {
        var i = parseInt(tabBtn.getAttribute('data-hidx'), 10);
        state.selectedHazardIdx = i;
        map.panTo([hazards[i].lat, hazards[i].lon]);
        renderHazardDetailPanel(route, i);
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
          buildOutOfProvinceNoticeHtml(route.hasOutOfProvince),
          '<p style="margin:0;font-size:12.5px;color:#475569;line-height:1.45;">Bấm vào bất kỳ icon tam giác cảnh báo nào trên bản đồ để mở lại chi tiết hoặc đổi tuyến đường.</p>',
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
    var leastRiskName = leastRiskIdx === 1 ? 'Tuyến 2 (Thay thế)' : 'Tuyến 1 (Ngắn nhất)';

    if (!r2) {
      var h1 = r1.hazards[0];
      infoCard.innerHTML = [
        '<div class="gar-info-head">',
        '  <div>',
        '    <span class="gar-badge is-priority">TẠM DỪNG CHUYẾN ĐI (3–6 GIỜ)</span>',
        '    <div style="font-weight:800;font-size:14px;color:#0f172a;margin-top:5px;">Tuyến đường đều đang có cảnh báo sạt lở</div>',
        '  </div>',
        '  <button type="button" class="gar-close-panel" id="gar-close-info" title="Đóng">✕</button>',
        '</div>',
        buildOutOfProvinceNoticeHtml(r1.hasOutOfProvince),
        '<div class="gar-rec-box"><strong>Khuyến cáo tạm dừng chuyến đi:</strong> Nên tạm dừng di chuyển trong <strong>3–6 giờ tới</strong> để chờ mưa và độ ẩm đất giảm bớt. Hiện chưa có tuyến tránh riêng, ít nguy hiểm nhất vẫn là <strong>Tuyến 1 (Ngắn nhất)</strong> (' + formatHazardProb(h1) + ').</div>',
        '<div class="gar-why-box"><div class="gar-why-title">Vì sao có cảnh báo?</div><p class="gar-why-text">' + escapeHtml(h1.whySimple) + '</p></div>',
        '<div class="gar-decision-row">',
        '  <button type="button" class="gar-btn-continue" id="gar-keep-only">Xem chi tiết Tuyến 1</button>',
        '  <button type="button" class="gar-btn-reroute" id="gar-postpone" style="background:#b91028;">Tạm dừng chuyến đi</button>',
        '</div>'
      ].join('');
      infoCard.classList.add('is-open');
      bindCloseBtn();
      if (h1 && h1.needsDetail) {
        ensureHazardDetailAsync(h1, function () {
          if (state.compareMode && infoCard.classList.contains('is-open')) { renderComparePanel(); }
        });
      }
      document.getElementById('gar-keep-only').addEventListener('click', function () {
        state.compareMode = false;
        renderHazardDetailPanel(r1, 0);
      });
      document.getElementById('gar-postpone').addEventListener('click', function () {
        clearBtn.click();
      });
      return;
    }

    var h1Top = r1.hazards[0];
    var h2Top = r2.hazards[0];
    var anyOutOfProvince = Boolean(r1.hasOutOfProvince || r2.hasOutOfProvince);
    var chosenLabel = state.activeRouteIdx === 0 ? 'Tuyến 1' : 'Tuyến 2';

    infoCard.innerHTML = [
      '<div class="gar-info-head">',
      '  <div>',
      '    <span class="gar-badge is-priority">CÁC TUYẾN ĐỀU CÓ CẢNH BÁO SẠT</span>',
      '    <div style="font-weight:800;font-size:14px;color:#0f172a;margin-top:5px;">Nên tạm dừng chuyến đi &amp; chọn tuyến ít nguy hiểm nhất</div>',
      '  </div>',
      '  <button type="button" class="gar-close-panel" id="gar-close-info" title="Đóng">✕</button>',
      '</div>',
      buildOutOfProvinceNoticeHtml(anyOutOfProvince),
      '<div class="gar-rec-box"><strong>Khuyến cáo tạm dừng chuyến đi:</strong> Các tuyến đều ghi nhận cảnh báo sạt lở; bạn nên <strong>tạm dừng chuyến đi trong 3–6 giờ</strong> để đảm bảo an toàn.</div>',
      '<div class="gar-least-risk-box">💡 <strong>Gợi ý tuyến ít nguy hiểm nhất:</strong> <strong>' + escapeHtml(leastRiskName) + '</strong> (đang chọn: <strong>' + escapeHtml(chosenLabel) + '</strong>).</div>',
      '<div class="gar-compare-grid">',
      '  <div class="gar-compare-col' + (state.activeRouteIdx === 0 ? ' is-selected' : '') + '" data-ridx="0">',
      '    <div class="gar-compare-title">Tuyến 1 (Ngắn nhất)' + (leastRiskIdx === 0 ? ' · Ít nguy hiểm hơn' : '') + '</div>',
      '    <div><strong>' + formatDistance(r1.distanceM) + '</strong> · ' + formatDuration(r1.durationS) + '</div>',
      '    <div><span class="gar-badge ' + (h1Top.isPriority ? 'is-priority' : 'is-high') + '">' + escapeHtml(h1Top.levelText) + ' · ' + escapeHtml(formatHazardProb(h1Top)) + '</span></div>',
      '    <div style="font-size:11.5px;color:#64748b;">Số điểm cảnh báo: <strong>' + r1.hazards.length + '</strong></div>',
      '    <div class="gar-compare-why"><strong>Vì sao:</strong> ' + escapeHtml(h1Top.whySimple) + '</div>',
      '  </div>',
      '  <div class="gar-compare-col' + (state.activeRouteIdx === 1 ? ' is-selected' : '') + '" data-ridx="1">',
      '    <div class="gar-compare-title">Tuyến 2 (Thay thế)' + (leastRiskIdx === 1 ? ' · Ít nguy hiểm hơn' : '') + '</div>',
      '    <div><strong>' + formatDistance(r2.distanceM) + '</strong> · ' + formatDuration(r2.durationS) + '</div>',
      '    <div><span class="gar-badge ' + (h2Top.isPriority ? 'is-priority' : 'is-high') + '">' + escapeHtml(h2Top.levelText) + ' · ' + escapeHtml(formatHazardProb(h2Top)) + '</span></div>',
      '    <div style="font-size:11.5px;color:#64748b;">Số điểm cảnh báo: <strong>' + r2.hazards.length + '</strong></div>',
      '    <div class="gar-compare-why"><strong>Vì sao:</strong> ' + escapeHtml(h2Top.whySimple) + '</div>',
      '  </div>',
      '</div>',
      '<div class="gar-decision-row">',
      '  <button type="button" class="gar-btn-continue" id="gar-pick-r1">Chọn Tuyến 1</button>',
      '  <button type="button" class="gar-btn-reroute" id="gar-pick-r2">Chọn Tuyến 2</button>',
      '</div>',
      buildConfirmGoogleMapsBtnHtml(state.activeRouteIdx, '✅ Chấp nhận ' + chosenLabel + ' & mở Google Maps')
    ].join('');

    infoCard.classList.add('is-open');
    bindCloseBtn();
    bindConfirmGoogleMapsBtn();

    [h1Top, h2Top].forEach(function (topH) {
      if (topH && topH.needsDetail) {
        ensureHazardDetailAsync(topH, function () {
          if (state.compareMode && infoCard.classList.contains('is-open')) { renderComparePanel(); }
        });
      }
    });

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
  }

  function bindCloseBtn() {
    var cBtn = document.getElementById('gar-close-info');
    if (cBtn) {
      cBtn.addEventListener('click', function () {
        infoCard.classList.remove('is-open');
      });
    }
  }

  async function handleRerouteClick() {
    if (state.isBusy || !state.routes.length) { return; }
    var token = routeSearchToken;
    state.isBusy = true;
    goBtn.disabled = true;
    showLoadingPanel('Đang tìm tuyến đường tránh vùng cảnh báo sạt lở...', token);

    try {
      var primary = state.routes[0];
      var detour = await findAlternativeDetour(primary);
      if (token !== routeSearchToken) { return; }
      if (!detour) {
        state.compareMode = true;
        renderComparePanel();
        return;
      }

      showLoadingPanel('Đang kiểm tra nguy cơ sạt lở dọc tuyến đường thay thế...', token);
      var detourHazards = await scanHazardsOnRoute(detour.coords, function (done, total) {
        showLoadingPanel('Đang quét tuyến thay thế (' + done + '/' + total + ' điểm)...', token);
      }, token);
      if (token !== routeSearchToken) { return; }

      var route2 = {
        id: 'alt',
        label: 'Tuyến đường thay thế ngắn nhất',
        coords: detour.coords,
        distanceM: detour.distanceM,
        durationS: detour.durationS,
        hazards: detourHazards,
        hasOutOfProvince: checkRouteOutOfLamDong(detour.coords)
      };

      state.routes = [primary, route2];

      if (detourHazards.length === 0) {
        state.routes = [route2];
        state.activeRouteIdx = 0;
        state.compareMode = false;
        renderMapRoutes();
        renderSafePanel(route2, true);
      } else {
        state.activeRouteIdx = getLeastHazardousRouteIndex([primary, route2]);
        state.compareMode = true;
        renderMapRoutes();
        renderComparePanel();
      }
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

    var token = ++routeSearchToken;

    if (!state.start && startInput.value.trim()) {
      try {
        var sList = await fetchGeocode(startInput.value.trim());
        if (token !== routeSearchToken) { return; }
        if (sList.length) { setEndpoint('start', sList[0].lat, sList[0].lon, sList[0].label); }
      } catch (e) {}
    }
    if (!state.end && endInput.value.trim()) {
      try {
        var eList = await fetchGeocode(endInput.value.trim());
        if (token !== routeSearchToken) { return; }
        if (eList.length) { setEndpoint('end', eList[0].lat, eList[0].lon, eList[0].label); }
      } catch (e) {}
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
    showLoadingPanel('Đang tìm tuyến đường ngắn nhất...', token);

    try {
      var osrmRoutes = await fetchOsrmRoutes([state.start, state.end]);
      if (token !== routeSearchToken) { return; }
      var best = osrmRoutes[0];
      var primaryRoute = {
        id: 'primary',
        label: 'Tuyến đường ngắn nhất',
        coords: best.coords,
        distanceM: best.distanceM,
        durationS: best.durationS,
        hazards: [],
        hasOutOfProvince: checkRouteOutOfLamDong(best.coords)
      };

      state.routes = [primaryRoute];
      state.activeRouteIdx = 0;
      renderMapRoutes();

      showLoadingPanel('Đang quét điểm nóng & địa hình dọc tuyến đường đã chọn...', token);
      primaryRoute.hazards = await scanHazardsOnRoute(primaryRoute.coords, function (done, total) {
        showLoadingPanel('Đang quét dự báo sạt lở dọc tuyến (' + done + '/' + total + ' điểm)...', token);
      }, token);
      if (token !== routeSearchToken) { return; }

      renderMapRoutes();
      if (primaryRoute.hazards.length > 0) {
        state.selectedHazardIdx = 0;
        renderHazardDetailPanel(primaryRoute, 0);
      } else {
        renderSafePanel(primaryRoute, false);
      }
    } catch (err) {
      if (token !== routeSearchToken) { return; }
      infoCard.innerHTML = '<p style="margin:0;font-size:13px;color:#334155;">' + escapeHtml(err.message || 'Không thể tải tuyến đường lúc này.') + '</p>';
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