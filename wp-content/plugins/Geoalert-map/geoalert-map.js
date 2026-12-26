// Biến toàn cục kết nối bản đồ với các nút chọn nhanh và bảng điểm kiểm chứng
var globalGeoAlertMap = null;
var zoomToZone = null;
var runGeoAlertZoneSelect = null;
var runGeoAlertVerificationPoint = null;

document.addEventListener('DOMContentLoaded', function () {
  var el = document.getElementById('geoalert-map');
  if (!el || typeof L === 'undefined') { return; }

  var API_BASE = 'https://geoalert-api.onrender.com';
  var STATIC_DATA_BASE = (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
    ? '../data'
    : 'https://benkz15.github.io/GEOALERT/data';
  var STATIC_SCHEMA_VERSION = 'v95e-v3';
  var DEFAULT_LAT = 11.455406;
  var DEFAULT_LON = 107.717100;

  // Khung ranh giới tỉnh Lâm Đồng mới (mặc định 10.50-12.85°N, 107.10-109.10°E, cập nhật động từ /api/health)
  var coverageBbox = {
    min_lat: 10.50,
    max_lat: 12.85,
    min_lon: 107.10,
    max_lon: 109.10
  };
  var tinhBounds = L.latLngBounds([coverageBbox.min_lat, coverageBbox.min_lon], [coverageBbox.max_lat, coverageBbox.max_lon]);
  var gioiHan = L.latLngBounds([coverageBbox.min_lat - 0.40, coverageBbox.min_lon - 0.40], [coverageBbox.max_lat + 0.40, coverageBbox.max_lon + 0.40]);

  var map = L.map('geoalert-map', {
    attributionControl: false,
    minZoom: 7,
    maxZoom: 17,
    maxBounds: gioiHan,
    maxBoundsViscosity: 0.8
  });
  map.fitBounds(tinhBounds);
  window.globalGeoAlertMap = map;
  globalGeoAlertMap = map;

  // Pane riêng cho Lớp 1 & Lớp 2 nằm dưới vòng tròn bán kính (overlayPane = 400)
  var layer1Pane = map.createPane('gaLayer1Pane');
  layer1Pane.style.zIndex = 350;
  layer1Pane.style.pointerEvents = 'none';

  var layer2Pane = map.createPane('gaLayer2Pane');
  layer2Pane.style.zIndex = 360;
  layer2Pane.style.pointerEvents = 'none';

  var osmLayer = L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 17,
    attribution: '&copy; OpenStreetMap contributors'
  });
  var satLayer = L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', {
    maxZoom: 17,
    attribution: 'Tiles &copy; Esri &mdash; Esri, Maxar, Earthstar Geographics'
  });
  osmLayer.addTo(map);

  L.control.layers(
    {
      'Bản đồ đường phố (OSM)': osmLayer,
      'Ảnh vệ tinh (Esri)': satLayer
    },
    {},
    { position: 'topright', collapsed: true }
  ).addTo(map);

  L.control.scale({ metric: true, imperial: false, position: 'bottomleft' }).addTo(map);
  L.control.attribution({ position: 'bottomleft', prefix: false }).addTo(map);

  // Tính ngày theo giờ Việt Nam (UTC+7)
  function getVnDateStr(offsetDays) {
    var vnNow = new Date(Date.now() + 7 * 3600 * 1000);
    var target = new Date(vnNow.getTime() + (offsetDays || 0) * 86400 * 1000);
    return target.toISOString().slice(0, 10);
  }

  var todayStr   = getVnDateStr(0);
  var maxDateStr = getVnDateStr(15);
  var MAX_RADIUS = 5000;

  // --- BỘ NHỚ ĐỆM BỀN VỮNG (localStorage) & TỰ ĐỘNG DỌN CACHE THEO cache_version BACKEND ---
  var STORAGE_PREFIX = 'ga_v95_v3_';
  var CACHE_VERSION_KEY = 'ga_backend_cache_version';
  var TTL_HISTORY_MS = 14 * 86400 * 1000; // Ngày lịch sử: lưu 14 ngày
  var TTL_LIVE_MS    = 90 * 60 * 1000;    // Hôm nay / dự báo: lưu 90 phút
  var activeBackendCacheVersion = null;

  try {
    activeBackendCacheVersion = window.localStorage.getItem(CACHE_VERSION_KEY) || null;
  } catch (e) {
    activeBackendCacheVersion = null;
  }

  function cleanupLegacyStorageCache() {
    try {
      var toRemove = [];
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf('ga_v95_') === 0 && k.indexOf(STORAGE_PREFIX) !== 0) {
          toRemove.push(k);
        }
      }
      toRemove.forEach(function (k) {
        window.localStorage.removeItem(k);
      });
    } catch (e) {}
  }
  cleanupLegacyStorageCache();

  function clearAllGaStorageCache() {
    var removedCount = 0;
    try {
      var toRemove = [];
      for (var i = 0; i < window.localStorage.length; i++) {
        var k = window.localStorage.key(i);
        if (k && k.indexOf('ga_v95_') === 0) {
          toRemove.push(k);
        }
      }
      toRemove.forEach(function (k) {
        window.localStorage.removeItem(k);
        removedCount++;
      });
    } catch (e) {}
    return removedCount;
  }

  function getTtlForDate(dateStr) {
    return (dateStr && dateStr < getVnDateStr(0)) ? TTL_HISTORY_MS : TTL_LIVE_MS;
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

  // --- BỘ NHỚ ĐỆM TĨNH TỪ GITHUB PAGES (Kiểm tra khớp schema v95e-v3 và cache_version Backend) ---
  var v92StaticCache = null;
  var dailyStaticCache = null;

  function isStaticCacheVersionValid(obj) {
    if (!obj || typeof obj !== 'object') { return false; }
    if (obj.schema_version !== STATIC_SCHEMA_VERSION) { return false; }
    if (activeBackendCacheVersion && obj.backend_cache_version !== activeBackendCacheVersion) {
      return false;
    }
    return true;
  }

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

  var staticDataReadyPromise = Promise.all([
    fetchStaticJsonWithTimeout(STATIC_DATA_BASE + '/v92-static.json?v=5', 4000),
    fetchStaticJsonWithTimeout(STATIC_DATA_BASE + '/daily-cache.json?v=5&t=' + Math.floor(Date.now() / (15 * 60 * 1000)), 4000)
  ]).then(function (arr) {
    var v92Obj = (arr[0] && typeof arr[0] === 'object') ? arr[0] : null;
    var dailyObj = (arr[1] && typeof arr[1] === 'object') ? arr[1] : null;
    v92StaticCache = isStaticCacheVersionValid(v92Obj) ? v92Obj : null;
    dailyStaticCache = isStaticCacheVersionValid(dailyObj) ? dailyObj : null;
  }).catch(function () {});

  var state = {
    lat: null,
    lon: null,
    label: '',
    radius: 1000,
    date: todayStr
  };

  // Trạng thái ghi đè mưa thực đo trạm Vrain (tùy chọn C5)
  var weatherOverride = {
    rain_1d_mm: null,
    rain_3d_mm: null,
    rain_15d_mm: null,
    soil_moisture_pct: null
  };

  function hasWeatherOverride() {
    return weatherOverride.rain_1d_mm !== null
      || weatherOverride.rain_3d_mm !== null
      || weatherOverride.rain_15d_mm !== null
      || weatherOverride.soil_moisture_pct !== null;
  }

  function attachOverrideFields(payload) {
    if (weatherOverride.rain_1d_mm !== null) { payload.override_rain_1d_mm = weatherOverride.rain_1d_mm; }
    if (weatherOverride.rain_3d_mm !== null) { payload.override_rain_3d_mm = weatherOverride.rain_3d_mm; }
    if (weatherOverride.rain_15d_mm !== null) { payload.override_rain_15d_mm = weatherOverride.rain_15d_mm; }
    if (weatherOverride.soil_moisture_pct !== null) { payload.override_soil_moisture_pct = weatherOverride.soil_moisture_pct; }
    return payload;
  }

  var marker = null;
  var circle = null;
  var maxRadiusMarker = null;
  var maxRadiusLine = null;

  // Tách độc lập 3 lớp:
  // - layer1Group: ảnh phân vùng 30m (Lớp 1)
  // - layer2Group: ảnh lõi ưu tiên + mảng icon cục bộ 220m (Lớp 2)
  // - layer3Group: gom cụm thông minh Leaflet.markercluster cho icon toàn tỉnh 280m (Lớp 3 - mặc định bật)
  var layer1Group = L.layerGroup();
  var layer2Group = L.layerGroup();
  var layer2RasterGroup = L.layerGroup().addTo(layer2Group);
  var layer2IconsGroup = L.layerGroup().addTo(layer2Group);

  function createLayer3ClusterGroup() {
    if (typeof L.markerClusterGroup === 'function') {
      return L.markerClusterGroup({
        disableClusteringAtZoom: 13,
        spiderfyOnMaxZoom: true,
        showCoverageOnHover: false,
        zoomToBoundsOnClick: true,
        maxClusterRadius: 48,
        chunkedLoading: true,
        iconCreateFunction: function (cluster) {
          var children = cluster.getAllChildMarkers();
          var count = children.length;
          var hasExtreme = children.some(function (m) { return m._gaSeverity === 'extreme'; });
          var sizePx = count >= 30 ? 44 : (count >= 10 ? 38 : 32);
          var cls = hasExtreme
            ? 'is-extreme'
            : (count >= 30 ? 'is-large' : (count >= 10 ? 'is-medium' : 'is-small'));
          return L.divIcon({
            className: 'ga-cluster-wrap',
            html: '<div class="ga-cluster-badge ' + cls + '" style="width:' + sizePx + 'px;height:' + sizePx + 'px;">' + count + '</div>',
            iconSize: [sizePx, sizePx],
            iconAnchor: [sizePx / 2, sizePx / 2]
          });
        }
      });
    }
    return L.layerGroup();
  }

  var layer3Group = createLayer3ClusterGroup().addTo(map);

  var layer1Overlay = null;
  var layer2Overlay = null;
  var currentOverlayBounds = null;
  var currentOverlayMeta = { date: null, latKey: null, lonKey: null, radius: 0, overrideSig: '' };
  var currentLayer2IconsData = [];
  var currentLayer2Date = todayStr;
  var currentLayer3IconsData = [];
  var currentLayer3Date = null;
  var currentLayer3Source = null; // 'live' | 'storage' | 'static'

  var predictToken = 0;
  var mapLoadToken = 0;
  var hotspotsToken = 0;
  var interactionToken = 0;
  var predictAbortCtrl = null;
  var mapLoadAbortCtrl = null;
  var hotspotsAbortCtrl = null;

  // Cache L1 trong RAM
  var provinceHotspotsCache = {};
  var mapLayersCache = {};
  var predictPointCache = {};

  var input           = document.getElementById('ga-search-input');
  var btn             = document.getElementById('ga-search-btn');
  var list            = document.getElementById('ga-search-results');
  var resultBody      = document.getElementById('ga-result-body');
  var radiusBtns      = document.querySelectorAll('#ga-radius-btns button');
  var toggleLayer1    = document.getElementById('ga-layer-1');
  var toggleLayer2    = document.getElementById('ga-layer-2');
  var toggleLayer3    = document.getElementById('ga-layer-3');
  var overlayStatusEl = document.getElementById('ga-overlay-status');
  var metaThreshEl    = document.getElementById('ga-meta-thresholds');
  var sourceModeBadge = document.getElementById('ga-source-mode-badge');
  var provSummaryBar  = document.getElementById('ga-province-summary-bar');
  var statusBanner    = document.getElementById('ga-map-status-banner');
  var todayBtn        = document.getElementById('ga-today-btn');
  var dateInput       = document.getElementById('ga-date-input');

  // Khung hiệu chỉnh mưa thực đo trạm Vrain (tùy chọn C5)
  var ovrR1dInput  = document.getElementById('ga-ovr-r1d');
  var ovrR3dInput  = document.getElementById('ga-ovr-r3d');
  var ovrR15dInput = document.getElementById('ga-ovr-r15d');
  var ovrSmInput   = document.getElementById('ga-ovr-sm');
  var ovrApplyBtn  = document.getElementById('ga-ovr-apply');
  var ovrResetBtn  = document.getElementById('ga-ovr-reset');
  var ovrBadgeEl   = document.getElementById('ga-ovr-badge');
  var ovrStatusEl  = document.getElementById('ga-ovr-status');

  // Đồng bộ coverage_bbox + tự động dọn sạch cache cũ khi Backend đổi cache_version (v4 -> v5...)
  function syncHealthMetadata() {
    fetch(API_BASE + '/api/health')
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (info) {
        if (!info || typeof info !== 'object') { return; }

        // 1. Cập nhật động ranh giới tỉnh từ coverage_bbox
        var bb = info.coverage_bbox;
        if (bb) {
          var minLat = Number(bb.min_lat);
          var maxLat = Number(bb.max_lat);
          var minLon = Number(bb.min_lon);
          var maxLon = Number(bb.max_lon);
          if (![minLat, maxLat, minLon, maxLon].some(Number.isNaN)) {
            coverageBbox = { min_lat: minLat, max_lat: maxLat, min_lon: minLon, max_lon: maxLon };
            tinhBounds = L.latLngBounds([minLat, minLon], [maxLat, maxLon]);
            gioiHan = L.latLngBounds([minLat - 0.40, minLon - 0.40], [maxLat + 0.40, maxLon + 0.40]);
            map.setMaxBounds(gioiHan);
            if (currentLayer3IconsData.length) {
              renderLayer3Icons();
            }
          }
        }

        // 2. Tự động kiểm tra cache_version từ Backend & dọn sạch cache cũ nếu phiên bản thay đổi
        var remoteVer = (info.cache_version !== undefined && info.cache_version !== null)
          ? String(info.cache_version).trim()
          : '';
        if (!remoteVer) { return; }

        var storedVer = null;
        try { storedVer = window.localStorage.getItem(CACHE_VERSION_KEY); } catch (e) {}

        var versionChanged = (storedVer !== remoteVer);
        activeBackendCacheVersion = remoteVer;

        if (versionChanged) {
          clearAllGaStorageCache();
          try { window.localStorage.setItem(CACHE_VERSION_KEY, remoteVer); } catch (e) {}

          predictPointCache = {};
          mapLayersCache = {};
          if (currentLayer3Source !== 'live') {
            provinceHotspotsCache = {};
          }
        }

        // Vô hiệu hóa cache tĩnh nếu chưa khớp cache_version mới từ Backend
        var dailyInvalidated = Boolean(dailyStaticCache && !isStaticCacheVersionValid(dailyStaticCache));
        var v92Invalidated = Boolean(v92StaticCache && !isStaticCacheVersionValid(v92StaticCache));
        if (dailyInvalidated) { dailyStaticCache = null; }
        if (v92Invalidated) { v92StaticCache = null; }

        var needRefreshLayer3 = versionChanged
          && (currentLayer3Source === 'storage' || (currentLayer3Source === 'static' && dailyInvalidated));
        if (needRefreshLayer3) {
          loadProvinceHotspots(state.date, true);
        }

        if (versionChanged && state.lat !== null && state.lon !== null) {
          runPredict();
          if (isRasterLayerEnabled()) {
            clearLayer1And2Overlays();
            loadPointMapLayers(state.date, state.lat, state.lon, state.radius);
          }
        }
      })
      .catch(function () {});
  }
  syncHealthMetadata();

  function getOverrideSignature() {
    if (!hasWeatherOverride()) { return ''; }
    return [
      weatherOverride.rain_1d_mm,
      weatherOverride.rain_3d_mm,
      weatherOverride.rain_15d_mm,
      weatherOverride.soil_moisture_pct
    ].join('|');
  }

  function parseOptionalNumber(inputEl) {
    if (!inputEl) { return null; }
    var raw = String(inputEl.value || '').trim();
    if (!raw) { return null; }
    var n = Number(raw.replace(',', '.'));
    return Number.isNaN(n) ? null : n;
  }

  function updateVrainBadgeUI() {
    if (!ovrBadgeEl) { return; }
    if (!hasWeatherOverride()) {
      ovrBadgeEl.textContent = 'Đang dùng dữ liệu vệ tinh / Open-Meteo';
      ovrBadgeEl.style.color = '#475569';
      if (ovrStatusEl) {
        ovrStatusEl.textContent = 'Để trống các ô không cần ghi đè; hệ thống tự đồng bộ với /predict và /overlay.';
      }
      return;
    }
    var parts = [];
    if (weatherOverride.rain_1d_mm !== null) { parts.push('R1d=' + weatherOverride.rain_1d_mm + 'mm'); }
    if (weatherOverride.rain_3d_mm !== null) { parts.push('R3d=' + weatherOverride.rain_3d_mm + 'mm'); }
    if (weatherOverride.rain_15d_mm !== null) { parts.push('R15d=' + weatherOverride.rain_15d_mm + 'mm'); }
    if (weatherOverride.soil_moisture_pct !== null) { parts.push('SM=' + weatherOverride.soil_moisture_pct + '%'); }
    ovrBadgeEl.textContent = 'Đang ghi đè: ' + parts.join(', ');
    ovrBadgeEl.style.color = '#b91c1c';
    if (ovrStatusEl) {
      ovrStatusEl.textContent = 'Đang áp dụng số liệu thực đo Vrain cho điểm khảo sát và lớp phủ 30m.';
    }
  }

  if (ovrApplyBtn) {
    ovrApplyBtn.addEventListener('click', function () {
      weatherOverride.rain_1d_mm = parseOptionalNumber(ovrR1dInput);
      weatherOverride.rain_3d_mm = parseOptionalNumber(ovrR3dInput);
      weatherOverride.rain_15d_mm = parseOptionalNumber(ovrR15dInput);
      weatherOverride.soil_moisture_pct = parseOptionalNumber(ovrSmInput);
      updateVrainBadgeUI();
      if (state.lat !== null && state.lon !== null) {
        runPointThenBackgroundLayers(false);
      } else if (isRasterLayerEnabled()) {
        loadPointMapLayers(state.date, state.lat, state.lon, state.radius);
      }
    });
  }

  if (ovrResetBtn) {
    ovrResetBtn.addEventListener('click', function () {
      weatherOverride.rain_1d_mm = null;
      weatherOverride.rain_3d_mm = null;
      weatherOverride.rain_15d_mm = null;
      weatherOverride.soil_moisture_pct = null;
      if (ovrR1dInput) { ovrR1dInput.value = ''; }
      if (ovrR3dInput) { ovrR3dInput.value = ''; }
      if (ovrR15dInput) { ovrR15dInput.value = ''; }
      if (ovrSmInput) { ovrSmInput.value = ''; }
      updateVrainBadgeUI();
      if (state.lat !== null && state.lon !== null) {
        runPointThenBackgroundLayers(false);
      } else if (isRasterLayerEnabled()) {
        loadPointMapLayers(state.date, state.lat, state.lon, state.radius);
      }
    });
  }

  function isRasterLayerEnabled() {
    return Boolean((toggleLayer1 && toggleLayer1.checked) || (toggleLayer2 && toggleLayer2.checked));
  }

  function isLayer2Enabled() {
    return Boolean(toggleLayer2 && toggleLayer2.checked);
  }

  function clearLayer1And2Overlays() {
    layer1Group.clearLayers();
    layer2RasterGroup.clearLayers();
    layer2IconsGroup.clearLayers();
    layer1Overlay = null;
    layer2Overlay = null;
    currentOverlayBounds = null;
    currentOverlayMeta = { date: null, latKey: null, lonKey: null, radius: 0, overrideSig: '' };
    currentLayer2IconsData = [];
  }

  function refreshActiveLayers(forceLayer3) {
    loadProvinceHotspots(state.date, Boolean(forceLayer3));
    if (isRasterLayerEnabled()) {
      loadPointMapLayers(state.date, state.lat, state.lon, state.radius);
    }
  }

  // Phương án 1: Ưu tiên chạy POST /predict tại điểm trước để ra số nhanh, xong mới tải lớp bản đồ nền
  function runPointThenBackgroundLayers(forceLayer3Refresh) {
    var mySeq = ++interactionToken;
    var needLayer3 = Boolean(forceLayer3Refresh || currentLayer3Date !== state.date);

    // Nếu đổi ngày, xóa ngay các icon Lớp 3 của ngày cũ để tránh hiển thị nhầm ngày
    if (needLayer3) {
      layer3Group.clearLayers();
      currentLayer3IconsData = [];
      hideProvinceSummaryBar();
    }

    runPredict().finally(function () {
      if (mySeq !== interactionToken) { return; }
      if (needLayer3) {
        loadProvinceHotspots(state.date, Boolean(forceLayer3Refresh));
      }
      if (isRasterLayerEnabled()) {
        loadPointMapLayers(state.date, state.lat, state.lon, state.radius);
      }
    });
  }

  if (dateInput) {
    dateInput.max = maxDateStr;
    dateInput.value = todayStr;
    dateInput.addEventListener('change', function () {
      var val = dateInput.value || getVnDateStr(0);
      state.date = val;
      clearLayer1And2Overlays();
      if (state.lat !== null && state.lon !== null) {
        runPointThenBackgroundLayers(true);
      } else {
        refreshActiveLayers(true);
      }
    });
  }

  if (todayBtn) {
    todayBtn.addEventListener('click', function () {
      var tStr = getVnDateStr(0);
      if (dateInput) {
        dateInput.max = getVnDateStr(15);
        dateInput.value = tStr;
      }
      state.date = tStr;
      clearLayer1And2Overlays();
      if (state.lat !== null && state.lon !== null) {
        runPointThenBackgroundLayers(true);
      } else {
        refreshActiveLayers(true);
      }
    });
  }

  var pinIcon = L.divIcon({
    className: 'ga-pin',
    html: '<svg viewBox="0 0 24 36" width="34" height="48" xmlns="http://www.w3.org/2000/svg">'
        + '<path d="M12 0C5.4 0 0 5.4 0 12c0 9 12 24 12 24s12-15 12-24C24 5.4 18.6 0 12 0z" fill="#EA4335" stroke="#B3261E" stroke-width="1"/>'
        + '<circle cx="12" cy="12" r="5" fill="#7A1F18"/></svg>',
    iconSize: [34, 48],
    iconAnchor: [17, 48],
    popupAnchor: [0, -44]
  });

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

  function escapeHtml(str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatIntVi(val) {
    var n = Number(val);
    if (val === undefined || val === null || val === '' || Number.isNaN(n)) { return null; }
    return Math.round(n).toLocaleString('vi-VN');
  }

  function toPctNumber(rawVal) {
    var n = Number(rawVal);
    if (rawVal === undefined || rawVal === null || rawVal === '' || Number.isNaN(n)) { return null; }
    return n <= 1.0001 ? n * 100 : n;
  }

  function formatPct(rawVal) {
    var pct = toPctNumber(rawVal);
    if (pct === null) { return '-'; }
    return pct.toFixed(1).replace('.', ',') + '%';
  }

  function formatNum(rawVal, digits) {
    var n = Number(rawVal);
    if (rawVal === undefined || rawVal === null || rawVal === '' || Number.isNaN(n)) { return '-'; }
    return n.toFixed(digits !== undefined ? digits : 1).replace('.', ',');
  }

  function formatSourceMode(mode) {
    var m = String(mode || '').toLowerCase();
    if (m === 'archive' || m === 'gee_historical') { return 'Dữ liệu lịch sử (Archive / GEE)'; }
    if (m === 'forecast' || m === 'open_meteo_forecast' || m.indexOf('forecast') === 0) { return 'Dự báo thời gian thực (Forecast)'; }
    if (m === 'manual_override') { return 'Số liệu thực đo Vrain (Ghi đè)'; }
    return mode || 'Không xác định';
  }

  function formatWeatherSummary(ws) {
    if (!ws) { return ''; }
    if (typeof ws === 'string') { return ws; }
    if (typeof ws === 'object') {
      var parts = [];
      if (ws.rain_1d_mm !== undefined && ws.rain_1d_mm !== null) { parts.push('1d: ' + formatNum(ws.rain_1d_mm, 1) + ' mm'); }
      if (ws.rain_3d_mm !== undefined && ws.rain_3d_mm !== null) { parts.push('3d: ' + formatNum(ws.rain_3d_mm, 1) + ' mm'); }
      if (ws.rain_15d_mm !== undefined && ws.rain_15d_mm !== null) { parts.push('15d: ' + formatNum(ws.rain_15d_mm, 1) + ' mm'); }
      return parts.length ? ('Mưa trung bình khu vực — ' + parts.join(' · ')) : '';
    }
    return String(ws);
  }

  function formatVnUpdatedAt(isoStr) {
    var d = isoStr ? new Date(isoStr) : new Date();
    var safeDate = Number.isNaN(d.getTime()) ? new Date() : d;
    return (
      safeDate.toLocaleTimeString('vi-VN', { hour12: false }) +
      ' ' +
      safeDate.toLocaleDateString('vi-VN')
    );
  }

  function formatRadius(r) {
    return r >= 1000 ? (r / 1000) + ' km' : r + ' m';
  }

  // --- THANH TÓM TẮT QUY MÔ BÃO TOÀN TỈNH (LỚP 3 — V9.5e v5) ---
  function hideProvinceSummaryBar() {
    if (!provSummaryBar) { return; }
    provSummaryBar.style.display = 'none';
    provSummaryBar.innerHTML = '';
  }

  function renderProvinceSummaryBar(pack, selectedDate) {
    if (!provSummaryBar || !pack) { return; }
    var icons = Array.isArray(pack.icons) ? pack.icons : [];
    var iconCount = (pack.icon_count !== undefined && pack.icon_count !== null)
      ? Number(pack.icon_count)
      : icons.length;

    var extremeCount = (pack.extreme_count !== undefined && pack.extreme_count !== null)
      ? Number(pack.extreme_count)
      : icons.filter(function (pt) { return getIconSeverity(pt) === 'extreme'; }).length;

    var highCount = (pack.high_count !== undefined && pack.high_count !== null)
      ? Number(pack.high_count)
      : Math.max(0, iconCount - extremeCount);

    var hasRawCount = pack.raw_hotspot_count !== undefined && pack.raw_hotspot_count !== null && !Number.isNaN(Number(pack.raw_hotspot_count));
    var rawCount = hasRawCount ? Number(pack.raw_hotspot_count) : null;
    var wxText = formatWeatherSummary(pack.weather_summary);

    var toneCls = '';
    if (iconCount === 0 && (!hasRawCount || rawCount === 0)) {
      toneCls = ' is-calm';
    } else if ((hasRawCount && rawCount >= 1000) || extremeCount >= 20 || iconCount >= 120) {
      toneCls = ' is-severe';
    }

    var chips = [];
    chips.push('<span style="font-weight:800;color:#0f172a;">📊 Quy mô toàn tỉnh (' + escapeHtml(selectedDate || state.date) + '):</span>');

    if (hasRawCount) {
      chips.push('<span class="ga-prov-stat-chip">Vượt ngưỡng 92%: ' + escapeHtml(formatIntVi(rawCount)) + ' vị trí</span>');
    }
    chips.push('<span class="ga-prov-stat-chip">Hiển thị: ' + escapeHtml(formatIntVi(iconCount)) + ' điểm chọn lọc</span>');

    if (extremeCount > 0) {
      chips.push('<span class="ga-prov-stat-chip is-extreme">Cực đoan (≥96% + mưa lớn): ' + escapeHtml(formatIntVi(extremeCount)) + '</span>');
    }
    if (highCount > 0 || (extremeCount === 0 && iconCount > 0)) {
      chips.push('<span class="ga-prov-stat-chip is-high">Rất cao (lõi ≥92%): ' + escapeHtml(formatIntVi(highCount)) + '</span>');
    }

    provSummaryBar.className = 'ga-prov-summary-bar' + toneCls;
    provSummaryBar.innerHTML =
      '<div class="ga-prov-summary-stats">' + chips.join('') + '</div>'
      + (wxText ? ('<div class="ga-prov-summary-text">' + escapeHtml(wxText) + '</div>') : '');
    provSummaryBar.style.display = 'block';
  }

  // C3: Đọc trực tiếp nhãn risk_level từ Backend (/predict) để ca >= 92% hiển thị đúng "Rất cao"
  function classifyRiskLevel(data, probPctNum) {
    var backendLabel = (data && data.risk_level) ? String(data.risk_level).trim() : '';
    var tier = (data && (data.tier_v95 || data.tier)) ? (data.tier_v95 || data.tier) : {};
    var tierCode = String((data && data.tier_code) || tier.code || '').toLowerCase();
    var rawLower = (backendLabel || String(tier.label || '')).toLowerCase();

    var isWater = Boolean(data && data.is_water)
      || tierCode === 'water'
      || rawLower.indexOf('nước') !== -1
      || rawLower.indexOf('nuoc') !== -1
      || rawLower.indexOf('water') !== -1;

    if (isWater) {
      return {
        label: backendLabel || 'Mặt nước',
        displayText: (backendLabel || 'Mặt nước') + ' - 0%',
        headCls: 'ga-risk-water',
        color: '#0284c7'
      };
    }

    var pctStr = probPctNum !== null ? (probPctNum.toFixed(1).replace('.', ',') + '%') : '';
    var isVeryHigh = rawLower.indexOf('rất cao') !== -1
      || rawLower.indexOf('rat cao') !== -1
      || Boolean(data && data.is_priority_hotspot)
      || (probPctNum !== null && probPctNum >= 92);

    if (isVeryHigh) {
      var vhLabel = backendLabel || 'Rất cao';
      return {
        label: vhLabel,
        displayText: pctStr ? (vhLabel + ' - ' + pctStr) : vhLabel,
        headCls: 'ga-risk-veryhigh',
        color: '#8f0d14'
      };
    }

    if (
      rawLower === 'cao' ||
      (probPctNum !== null && probPctNum >= 85) ||
      tierCode === 'red' || tierCode === 'high' || tierCode === 'core' || tierCode === 'priority'
    ) {
      var hLabel = backendLabel || 'Cao';
      return {
        label: hLabel,
        displayText: pctStr ? (hLabel + ' - ' + pctStr) : hLabel,
        headCls: 'ga-risk-high',
        color: '#dc2626'
      };
    }

    if (
      rawLower.indexOf('trung bình') !== -1 ||
      (probPctNum !== null && probPctNum >= 55) ||
      tierCode === 'yellow' || tierCode === 'medium' || tierCode === 'warning'
    ) {
      var mLabel = backendLabel || 'Trung bình';
      return {
        label: mLabel,
        displayText: pctStr ? (mLabel + ' - ' + pctStr) : mLabel,
        headCls: 'ga-risk-mid',
        color: '#ca8a04'
      };
    }

    var lLabel = backendLabel || 'Thấp';
    return {
      label: lLabel,
      displayText: pctStr ? (lLabel + ' - ' + pctStr) : lLabel,
      headCls: 'ga-risk-low',
      color: '#16a34a'
    };
  }

  function buildCausalSummary(infoObj) {
    var inp = infoObj || {};
    var parts = [];
    if (inp.slope_eff_deg !== undefined && inp.slope_eff_deg !== null) {
      parts.push('độ dốc hiệu dụng ' + formatNum(inp.slope_eff_deg, 1) + '°');
    }
    if (inp.rain_3d_mm !== undefined && inp.rain_3d_mm !== null && Number(inp.rain_3d_mm) > 0) {
      parts.push('mưa 3 ngày ' + formatNum(inp.rain_3d_mm, 1) + ' mm');
    }
    if (inp.rain_15d_mm !== undefined && inp.rain_15d_mm !== null && Number(inp.rain_15d_mm) > 0) {
      parts.push('mưa 15 ngày ' + formatNum(inp.rain_15d_mm, 1) + ' mm');
    }
    var smRaw = (inp.sm_sat_pct !== undefined && inp.sm_sat_pct !== null)
      ? Number(inp.sm_sat_pct)
      : toPctNumber(inp.sm_sat);
    if (smRaw !== null && !Number.isNaN(smRaw)) {
      parts.push('bão hòa ẩm đất ' + formatNum(smRaw, 1) + '%' + (smRaw > 100 ? ' (vượt ngưỡng lịch sử P98)' : ''));
    }
    if (!parts.length) {
      return 'Độ dốc vách taluy kết hợp mưa tích lũy và độ bão hòa ẩm đất tại khu vực này đang ở mức rất cao.';
    }
    return 'Nguy cơ tăng cao chủ yếu do ' + parts.join(', ') + '.';
  }

  function emptyMessage(text) {
    if (!resultBody) { return; }
    resultBody.innerHTML = '';
    var p = document.createElement('p');
    p.className = 'ga-empty';
    p.textContent = text;
    resultBody.appendChild(p);
  }

  function row(label, value) {
    var d = document.createElement('div');
    d.className = 'ga-sel-row';
    var a = document.createElement('span');
    a.className = 'ga-sel-label';
    a.textContent = label;
    var b = document.createElement('span');
    b.className = 'ga-sel-value';
    b.textContent = value;
    d.appendChild(a);
    d.appendChild(b);
    return d;
  }

  function makeDiv(cls, text) {
    var d = document.createElement('div');
    if (cls) { d.className = cls; }
    if (text) { d.textContent = text; }
    return d;
  }

  function ensureStatusBanner() {
    if (statusBanner) { return statusBanner; }
    var mapEl = document.getElementById('geoalert-map');
    if (!mapEl || !mapEl.parentNode) { return null; }
    statusBanner = document.createElement('div');
    statusBanner.id = 'ga-map-status-banner';
    statusBanner.style.cssText = 'margin-bottom:8px;padding:10px 12px;border-radius:8px;font-size:13px;line-height:1.45;display:none;';
    mapEl.parentNode.insertBefore(statusBanner, mapEl);
    return statusBanner;
  }

  function showLoadingBanner(msg) {
    var b = ensureStatusBanner();
    if (!b) { return; }
    b.className = 'ga-status-banner is-loading';
    b.style.display = 'flex';
    b.innerHTML = '<span class="ga-mini-spinner"></span><span>' + escapeHtml(msg) + '</span>';
  }

  function showErrorBanner(msg) {
    var b = ensureStatusBanner();
    if (!b) { return; }
    b.className = 'ga-status-banner is-error';
    b.style.display = 'block';
    b.textContent = '⚠️ ' + msg;
  }

  function hideErrorBanner() {
    if (!statusBanner) { return; }
    statusBanner.className = 'ga-status-banner';
    statusBanner.style.display = 'none';
    statusBanner.innerHTML = '';
  }

  function updateLegendMeta(meta, weatherSummary, sourceMode) {
    if (sourceModeBadge && sourceMode !== undefined) {
      sourceModeBadge.textContent = sourceMode ? ('Nguồn: ' + formatSourceMode(sourceMode)) : '';
    }
    if (overlayStatusEl && weatherSummary !== undefined) {
      overlayStatusEl.textContent = formatWeatherSummary(weatherSummary);
    }
    if (metaThreshEl && meta !== undefined) {
      if (meta && (meta.zone1_eff_pct !== undefined || meta.zone2_eff_pct !== undefined)) {
        var z1 = meta.zone1_eff_pct !== undefined ? formatPct(meta.zone1_eff_pct) : '92%';
        var z2 = meta.zone2_eff_pct !== undefined ? formatPct(meta.zone2_eff_pct) : '94%';
        var modeTxt = meta.mode ? (' · Chế độ ngưỡng: ' + meta.mode) : '';
        metaThreshEl.textContent = 'Ngưỡng lõi hiệu lực ngày này: Hành lang ±200m ≥ ' + z1 + ' · Rừng núi ≥ ' + z2 + modeTxt;
      } else {
        metaThreshEl.textContent = '';
      }
    }
  }

  // --- CẮT LỚP 1 & LỚP 2 THEO VÒNG TRÒN BÁN KÍNH (Lớp 3 KHÔNG bị cắt) ---
  function applyRadiusClip() {
    var overlays = [layer1Overlay, layer2Overlay];
    var hasPoint = (state.lat !== null && state.lon !== null && circle !== null);

    if (!hasPoint || !currentOverlayBounds) {
      overlays.forEach(function (ov) {
        var imgEl = (ov && ov.getElement) ? ov.getElement() : null;
        if (imgEl) {
          imgEl.style.clipPath = 'none';
          imgEl.style.webkitClipPath = 'none';
        }
      });
      return;
    }

    var centerPt = map.latLngToLayerPoint([state.lat, state.lon]);
    var rPx = 0;
    if (circle && typeof circle._radius === 'number' && circle._radius > 0) {
      rPx = circle._radius;
    } else {
      var dLat = state.radius / 111320;
      var northPt = map.latLngToLayerPoint([state.lat + dLat, state.lon]);
      rPx = Math.abs(centerPt.y - northPt.y);
    }

    var nwPt = map.latLngToLayerPoint(currentOverlayBounds.getNorthWest());
    var relX = centerPt.x - nwPt.x;
    var relY = centerPt.y - nwPt.y;
    var clipVal = 'circle(' + rPx.toFixed(1) + 'px at ' + relX.toFixed(1) + 'px ' + relY.toFixed(1) + 'px)';

    overlays.forEach(function (ov) {
      var imgEl = (ov && ov.getElement) ? ov.getElement() : null;
      if (imgEl) {
        imgEl.style.clipPath = clipVal;
        imgEl.style.webkitClipPath = clipVal;
      }
    });
  }

  map.on('zoomend viewreset moveend', applyRadiusClip);

  // --- PHÂN CẤP ICON TAM GIÁC & POPUP CHI TIẾT (DÙNG CHUNG CHO LỚP 2 & LỚP 3) ---
  function getIconSeverity(pt) {
    var rawSev = (pt && typeof pt.severity === 'string') ? pt.severity.trim().toLowerCase() : '';
    if (rawSev) {
      return rawSev === 'extreme' ? 'extreme' : 'high';
    }
    var probVal = (pt && pt.prob_pct !== undefined && pt.prob_pct !== null)
      ? Number(pt.prob_pct)
      : toPctNumber(pt && pt.prob);
    return (probVal !== null && probVal >= 96) ? 'extreme' : 'high';
  }

  function createTriangleDivIcon(severity) {
    var isExtreme = (severity === 'extreme');
    var fill = isExtreme ? '#7f1d1d' : '#dc2626';
    var stroke = isExtreme ? '#fde047' : '#ffffff';
    var markColor = isExtreme ? '#fde047' : '#ffffff';
    var w = isExtreme ? 32 : 28;
    var h = isExtreme ? 30 : 26;
    var svgW = isExtreme ? 30 : 26;
    var svgH = isExtreme ? 28 : 24;

    return L.divIcon({
      className: 'ga-tri-marker',
      html: '<div class="ga-tri-wrap' + (isExtreme ? ' is-extreme' : '') + '">'
        + '<div class="ga-tri-pulse"></div>'
        + '<svg class="ga-tri-svg" viewBox="0 0 28 26" width="' + svgW + '" height="' + svgH + '" xmlns="http://www.w3.org/2000/svg">'
        + '  <path d="M14 2 L26 24 L2 24 Z" fill="' + fill + '" stroke="' + stroke + '" stroke-width="' + (isExtreme ? '2.4' : '2') + '" stroke-linejoin="round"/>'
        + '  <rect x="12.8" y="9.2" width="2.4" height="7" rx="1" fill="' + markColor + '"/>'
        + '  <circle cx="14" cy="19.3" r="1.4" fill="' + markColor + '"/>'
        + '</svg>'
        + '</div>',
      iconSize: [w, h],
      iconAnchor: [w / 2, h - 4],
      popupAnchor: [0, -(h - 6)]
    });
  }

  function extractIconMetrics(pt, detailData) {
    var feat = (detailData && (detailData.features || detailData.inputs)) ? (detailData.features || detailData.inputs) : {};
    var slope = (pt && pt.slope_eff_deg !== undefined && pt.slope_eff_deg !== null) ? pt.slope_eff_deg : feat.slope_eff_deg;
    var r1    = (pt && pt.rain_1d_mm !== undefined && pt.rain_1d_mm !== null) ? pt.rain_1d_mm : feat.rain_1d_mm;
    var r3    = (pt && pt.rain_3d_mm !== undefined && pt.rain_3d_mm !== null) ? pt.rain_3d_mm : feat.rain_3d_mm;
    var r15   = (pt && pt.rain_15d_mm !== undefined && pt.rain_15d_mm !== null) ? pt.rain_15d_mm : feat.rain_15d_mm;
    var smPct = (pt && pt.sm_sat_pct !== undefined && pt.sm_sat_pct !== null)
      ? Number(pt.sm_sat_pct)
      : ((feat.sm_sat_pct !== undefined && feat.sm_sat_pct !== null) ? Number(feat.sm_sat_pct) : toPctNumber(feat.sm_sat));

    return {
      slope_eff_deg: slope,
      rain_1d_mm: r1,
      rain_3d_mm: r3,
      rain_15d_mm: r15,
      sm_sat_pct: (smPct !== null && !Number.isNaN(smPct)) ? smPct : null
    };
  }

  function hasInlineIconMetrics(pt) {
    return pt
      && pt.slope_eff_deg !== undefined && pt.slope_eff_deg !== null
      && pt.rain_1d_mm !== undefined && pt.rain_1d_mm !== null
      && pt.sm_sat_pct !== undefined && pt.sm_sat_pct !== null;
  }

  function buildTrianglePopupHtml(pt, dateText, detailData, isLoadingDetail, layerTag) {
    var lat = Number(pt.lat);
    var lon = Number(pt.lon);
    var zoneLabel = pt.zone === 'road'
      ? 'Hành lang đường chính (±200m)'
      : (pt.zone === 'residential' ? 'Khu dân cư (±200m)' : (pt.zone || 'Khu vực xung yếu (±200m)'));

    var probRaw = (detailData && detailData.prob_point_pct !== undefined && detailData.prob_point_pct !== null)
      ? detailData.prob_point_pct
      : ((pt.prob_pct !== undefined && pt.prob_pct !== null) ? pt.prob_pct : pt.prob);

    var probNum = toPctNumber(probRaw);
    var stdNum = null;
    if (detailData && detailData.std_point_pct !== undefined && detailData.std_point_pct !== null && !Number.isNaN(Number(detailData.std_point_pct))) {
      stdNum = Number(detailData.std_point_pct);
    } else if (pt.std_pct !== undefined && pt.std_pct !== null && !Number.isNaN(Number(pt.std_pct))) {
      stdNum = Number(pt.std_pct);
    } else if (pt.std !== undefined && pt.std !== null && !Number.isNaN(Number(pt.std))) {
      stdNum = Number(pt.std) * 100;
    }
    var severity = getIconSeverity(pt);
    var isExtreme = (severity === 'extreme');
    var sevText = isExtreme
      ? 'Điểm nóng CỰC ĐOAN (≥96% + mưa lớn)'
      : 'Điểm nóng RẤT CAO (Lõi ưu tiên ≥92%)';
    var rainNote = (!isExtreme && probNum !== null && probNum >= 96)
      ? ' — chưa đạt ngưỡng mưa cực đoan cục bộ'
      : '';
    var headColor = isExtreme ? '#7f1d1d' : '#dc2626';
    var probStr = probNum !== null ? (probNum.toFixed(1).replace('.', ',') + '%') : '-';
    var stdStr = stdNum !== null ? (' ± ' + stdNum.toFixed(1).replace('.', ',') + '%') : '';

    var metrics = extractIconMetrics(pt, detailData);
    var hasMetrics = (metrics.slope_eff_deg !== undefined && metrics.slope_eff_deg !== null) || metrics.sm_sat_pct !== null;

    var bodyExtra = '';
    if (isLoadingDetail && !hasMetrics) {
      bodyExtra = '<div style="margin-top:6px;font-size:12px;color:#475569;font-style:italic;">Đang tải giải thích nguyên nhân sạt lở...</div>';
    } else if (hasMetrics) {
      var slopeTxt = (metrics.slope_eff_deg !== undefined && metrics.slope_eff_deg !== null) ? (formatNum(metrics.slope_eff_deg, 1) + '°') : '-';
      var r1Txt = (metrics.rain_1d_mm !== undefined && metrics.rain_1d_mm !== null) ? (formatNum(metrics.rain_1d_mm, 1) + ' mm') : '-';
      var r3Txt = (metrics.rain_3d_mm !== undefined && metrics.rain_3d_mm !== null) ? (formatNum(metrics.rain_3d_mm, 1) + ' mm') : '-';
      var r15Txt = (metrics.rain_15d_mm !== undefined && metrics.rain_15d_mm !== null) ? (formatNum(metrics.rain_15d_mm, 1) + ' mm') : '-';

      var smHtml = '-';
      if (metrics.sm_sat_pct !== null) {
        smHtml = escapeHtml(formatNum(metrics.sm_sat_pct, 1) + '%');
        if (metrics.sm_sat_pct > 100) {
          smHtml += ' <span style="color:#b91c1c;font-weight:700;">(vượt 100% ngưỡng lịch sử P98)</span>';
        }
      }

      var whyTxt = buildCausalSummary(metrics);
      bodyExtra = [
        '<div style="margin:6px 0;padding:6px 8px;border-radius:7px;background:#fef2f2;border-left:3px solid ' + headColor + ';color:#7f1d1d;font-size:12px;line-height:1.45;">',
        '  <b>Giải thích sạt lở:</b> ' + escapeHtml(whyTxt),
        '</div>',
        '<div><b>Độ dốc hiệu dụng:</b> ' + escapeHtml(slopeTxt) + '</div>',
        '<div><b>Mưa 1d / 3d / 15d:</b> ' + escapeHtml(r1Txt + ' / ' + r3Txt + ' / ' + r15Txt) + '</div>',
        '<div><b>Độ bão hòa ẩm đất (SM_Sat):</b> ' + smHtml + '</div>'
      ].join('');
    } else {
      bodyExtra = [
        '<div style="margin:6px 0;padding:6px 8px;border-radius:7px;background:#fef2f2;border-left:3px solid ' + headColor + ';color:#7f1d1d;font-size:12px;line-height:1.45;">',
        '  <b>Giải thích sạt lở:</b> Khu vực nằm trong lõi điểm nóng ưu tiên với độ dốc địa hình, mưa tích lũy và độ ẩm đất đạt ngưỡng cảnh báo rất cao.',
        '</div>'
      ].join('');
    }

    var layerBadge = layerTag === 'layer2'
      ? '<span style="display:inline-block;padding:1px 6px;border-radius:999px;background:#fee2e2;color:#991b1b;font-size:10.5px;font-weight:700;margin-bottom:4px;">Lớp 2 cục bộ (220m)</span>'
      : '<span style="display:inline-block;padding:1px 6px;border-radius:999px;background:#f1f5f9;color:#334155;font-size:10.5px;font-weight:700;margin-bottom:4px;">Lớp 3 toàn tỉnh (280m)</span>';

    return [
      '<div style="font-size:12.5px;line-height:1.45;min-width:240px;max-width:300px;">',
      '  <div>' + layerBadge + '</div>',
      '  <div style="font-weight:800;font-size:13.5px;color:' + headColor + ';margin-bottom:4px;">',
      '    ⚠️ ' + escapeHtml(sevText + ' — ' + probStr + stdStr + rainNote),
      '  </div>',
      '  <div><b>Khu vực:</b> ' + escapeHtml(zoneLabel) + '</div>',
      bodyExtra,
      '  <div style="margin-top:5px;font-size:11.5px;color:#475569;">',
      '    <b>Tọa độ:</b> ' + lat.toFixed(5) + ', ' + lon.toFixed(5) + ' · <b>Ngày:</b> ' + escapeHtml(dateText),
      '  </div>',
      '</div>'
    ].join('');
  }

  function createHotspotMarker(pt, dateText, layerTag) {
    var lat = Number(pt.lat);
    var lon = Number(pt.lon);
    var severity = getIconSeverity(pt);
    var isExtreme = (severity === 'extreme');
    var triIcon = createTriangleDivIcon(severity);

    // A3: Đặt zIndexOffset cao hơn ghim đỏ (-500) để tam giác sát ghim không bao giờ bị che
    var triMarker = L.marker([lat, lon], {
      icon: triIcon,
      zIndexOffset: isExtreme ? 1000 : 900
    });
    triMarker._gaSeverity = severity;

    var probPreview = formatPct(pt.prob_pct !== undefined ? pt.prob_pct : pt.prob);
    var sevLabel = isExtreme ? 'Cực đoan' : 'Rất cao';
    triMarker.bindTooltip(sevLabel + ' (' + probPreview + ') — Bấm xem chi tiết', { direction: 'top' });

    triMarker.on('click', function (ev) {
      L.DomEvent.stopPropagation(ev);
      if (hasInlineIconMetrics(pt)) {
        triMarker.bindPopup(buildTrianglePopupHtml(pt, dateText, null, false, layerTag)).openPopup();
        return;
      }

      var cachedDetail = getCachedPredictPoint(lat, lon, dateText, 1000);
      if (cachedDetail) {
        triMarker.bindPopup(buildTrianglePopupHtml(pt, dateText, cachedDetail, false, layerTag)).openPopup();
        return;
      }

      triMarker.bindPopup(buildTrianglePopupHtml(pt, dateText, null, true, layerTag)).openPopup();
      fetchPredictPoint({ lat: lat, lon: lon, dateStr: dateText, radiusM: 1000, useOverrides: false }, null)
        .then(function (detailData) {
          saveCachedPredictPoint(lat, lon, dateText, 1000, detailData);
          triMarker.setPopupContent(buildTrianglePopupHtml(pt, dateText, detailData, false, layerTag));
        })
        .catch(function () {
          triMarker.setPopupContent(buildTrianglePopupHtml(pt, dateText, null, false, layerTag));
        });
    });

    return triMarker;
  }

  // Lớp 2 cục bộ (220 m): chỉ vẽ các icon nằm bên trong vòng tròn bán kính hiện tại
  function renderLayer2Icons() {
    layer2IconsGroup.clearLayers();
    if (!Array.isArray(currentLayer2IconsData) || !currentLayer2IconsData.length) { return; }
    var hasCircle = (state.lat !== null && state.lon !== null);

    currentLayer2IconsData.forEach(function (pt) {
      var lat = Number(pt.lat);
      var lon = Number(pt.lon);
      if (Number.isNaN(lat) || Number.isNaN(lon)) { return; }
      if (hasCircle && haversineM(state.lat, state.lon, lat, lon) > state.radius + 40) {
        return;
      }
      var m = createHotspotMarker(pt, pt.date || currentLayer2Date, 'layer2');
      m.addTo(layer2IconsGroup);
    });
  }

  // A1 & A2: Lớp 3 toàn tỉnh gom cụm thông minh; giữ nguyên ngoài vòng tròn, chỉ tạm ẩn bên trong khi Lớp 2 đang bật
  function renderLayer3Icons() {
    layer3Group.clearLayers();
    if (!Array.isArray(currentLayer3IconsData) || !currentLayer3IconsData.length) { return; }

    var hideInsideCircle = isLayer2Enabled() && state.lat !== null && state.lon !== null;
    var markersToAdd = [];

    currentLayer3IconsData.forEach(function (pt) {
      var lat = Number(pt.lat);
      var lon = Number(pt.lon);
      if (Number.isNaN(lat) || Number.isNaN(lon)) { return; }
      if (!tinhBounds.contains([lat, lon])) { return; }

      if (hideInsideCircle && haversineM(state.lat, state.lon, lat, lon) <= state.radius) {
        return;
      }

      var m = createHotspotMarker(pt, pt.date || currentLayer3Date || state.date, 'layer3');
      markersToAdd.push(m);
    });

    if (typeof layer3Group.addLayers === 'function') {
      layer3Group.addLayers(markersToAdd);
    } else {
      markersToAdd.forEach(function (m) { m.addTo(layer3Group); });
    }
  }

  // --- BỘ NHỚ ĐỆM KẾT QUẢ ĐIỂM (POST /predict) ---
  function makePredictCacheKey(lat, lon, dateStr, radiusM) {
    return Number(lat).toFixed(4) + '_' + Number(lon).toFixed(4) + '_' + dateStr + '_r' + (Number(radiusM) || 1000);
  }

  function getCachedPredictPoint(lat, lon, dateStr, radiusM) {
    if (hasWeatherOverride()) { return null; }
    var r = Number(radiusM) || 1000;
    var cacheKey = makePredictCacheKey(lat, lon, dateStr, r);
    if (predictPointCache[cacheKey]) { return predictPointCache[cacheKey]; }

    var baseKey = Number(lat).toFixed(4) + '_' + Number(lon).toFixed(4) + '_' + dateStr;
    if (isStaticCacheVersionValid(v92StaticCache) && v92StaticCache.points) {
      var v92Hit = v92StaticCache.points[cacheKey] || (r === 1000 ? v92StaticCache.points[baseKey] : null);
      if (v92Hit) {
        predictPointCache[cacheKey] = v92Hit;
        return v92Hit;
      }
    }
    if (isStaticCacheVersionValid(dailyStaticCache) && dailyStaticCache.points) {
      var dailyHit = dailyStaticCache.points[cacheKey] || (r === 1000 ? dailyStaticCache.points[baseKey] : null);
      if (dailyHit) {
        predictPointCache[cacheKey] = dailyHit;
        return dailyHit;
      }
    }

    var stored = storageGet('pt_' + cacheKey);
    if (stored) {
      predictPointCache[cacheKey] = stored;
      return stored;
    }
    return null;
  }

  function saveCachedPredictPoint(lat, lon, dateStr, radiusM, data) {
    if (hasWeatherOverride()) { return; }
    var cacheKey = makePredictCacheKey(lat, lon, dateStr, radiusM);
    predictPointCache[cacheKey] = data;
    storageSet('pt_' + cacheKey, data, dateStr);
  }

  // Luồng 1: Tải Lớp 3 toàn tỉnh Lâm Đồng từ /api/province-hotspots (bắt buộc làm mới theo ngày)
  async function loadProvinceHotspots(selectedDate, forceRefresh) {
    var currentMax = getVnDateStr(15);
    if (dateInput) { dateInput.max = currentMax; }

    if (hotspotsAbortCtrl) {
      try { hotspotsAbortCtrl.abort(); } catch (e) {}
      hotspotsAbortCtrl = null;
    }

    if (!selectedDate || selectedDate > currentMax) {
      hotspotsToken++;
      layer3Group.clearLayers();
      currentLayer3IconsData = [];
      currentLayer3Date = null;
      currentLayer3Source = null;
      hideProvinceSummaryBar();
      showErrorBanner('Ngày chọn (' + (selectedDate || 'trống') + ') vượt quá giới hạn dự báo tối đa +15 ngày (' + currentMax + ').');
      return;
    }

    await staticDataReadyPromise;

    // Ưu tiên đọc tệp daily-cache.json nếu trùng ngày & khớp cache_version Backend
    if (!forceRefresh && isStaticCacheVersionValid(dailyStaticCache) && dailyStaticCache.date === selectedDate) {
      var staticProv = dailyStaticCache.province_hotspots;
      if (staticProv && Array.isArray(staticProv.icons)) {
        provinceHotspotsCache[selectedDate] = staticProv;
        currentLayer3Date = selectedDate;
        currentLayer3IconsData = staticProv.icons;
        currentLayer3Source = 'static';
        renderLayer3Icons();
        hideErrorBanner();
        updateLegendMeta(staticProv.meta_thresholds, staticProv.weather_summary, staticProv.source_mode);
        renderProvinceSummaryBar(staticProv, selectedDate);
        return;
      }
    }

    if (!forceRefresh) {
      var cached = provinceHotspotsCache[selectedDate] || storageGet('prov_' + selectedDate);
      if (cached && Array.isArray(cached.icons)) {
        provinceHotspotsCache[selectedDate] = cached;
        currentLayer3Date = selectedDate;
        currentLayer3IconsData = cached.icons;
        currentLayer3Source = 'storage';
        renderLayer3Icons();
        hideErrorBanner();
        updateLegendMeta(cached.meta_thresholds, cached.weather_summary, cached.source_mode);
        renderProvinceSummaryBar(cached, selectedDate);
        return;
      }
    }

    var token = ++hotspotsToken;
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    hotspotsAbortCtrl = controller;

    // Xóa sạch Lớp 3 cũ trước khi tải ngày mới
    layer3Group.clearLayers();
    currentLayer3IconsData = [];
    hideProvinceSummaryBar();

    showLoadingBanner('Đang tải các điểm nóng cảnh báo toàn tỉnh Lâm Đồng ngày ' + selectedDate + '...');

    var coldStartTimer = setTimeout(function () {
      if (token === hotspotsToken) {
        showLoadingBanner('Đang khởi động máy chủ dự báo và cập nhật dữ liệu thời tiết (có thể mất 20–40 giây ở lần mở đầu)...');
      }
    }, 2500);

    try {
      var fetchOpts = controller ? { signal: controller.signal } : {};
      var res = await fetch(API_BASE + '/api/province-hotspots?date=' + encodeURIComponent(selectedDate), fetchOpts);
      var data = await res.json().catch(function () { return {}; });
      clearTimeout(coldStartTimer);
      if (token !== hotspotsToken) { return; }

      if (!res.ok || (data.status && data.status !== 'ok')) {
        var detailMsg = (data.detail && data.detail.message) || data.detail || data.message || 'Thiếu dữ liệu khí tượng cho ngày này.';
        throw new Error(typeof detailMsg === 'string' ? detailMsg : 'Thiếu dữ liệu khí tượng cho ngày này.');
      }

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
      provinceHotspotsCache[selectedDate] = provPack;
      storageSet('prov_' + selectedDate, provPack, selectedDate);

      currentLayer3Date = selectedDate;
      currentLayer3IconsData = iconsList;
      currentLayer3Source = 'live';
      renderLayer3Icons();
      hideErrorBanner();
      updateLegendMeta(data.meta_thresholds, data.weather_summary, data.source_mode);
      renderProvinceSummaryBar(provPack, selectedDate);
    } catch (err) {
      clearTimeout(coldStartTimer);
      if (token !== hotspotsToken || (err && err.name === 'AbortError')) { return; }
      layer3Group.clearLayers();
      currentLayer3IconsData = [];
      currentLayer3Date = null;
      currentLayer3Source = null;
      hideProvinceSummaryBar();
      showErrorBanner('Không thể tải điểm nóng toàn tỉnh: ' + (err && err.message ? err.message : 'Lỗi kết nối máy chủ dự báo.'));
    }
  }

  function applyRasterLayersFromData(data, selectedDate, metaInfo) {
    layer1Group.clearLayers();
    layer2RasterGroup.clearLayers();
    layer1Overlay = null;
    layer2Overlay = null;
    currentOverlayBounds = data.bounds ? L.latLngBounds(data.bounds) : null;
    if (metaInfo) {
      currentOverlayMeta = metaInfo;
    }

    if (data.layer_1_zoning_png && currentOverlayBounds) {
      layer1Overlay = L.imageOverlay(data.layer_1_zoning_png, currentOverlayBounds, {
        pane: 'gaLayer1Pane',
        opacity: 0.80,
        interactive: false,
        className: 'pixelated-overlay'
      });
      layer1Overlay.on('add load', applyRadiusClip);
      layer1Overlay.addTo(layer1Group);
    }

    if (data.layer_2_core_png && currentOverlayBounds) {
      layer2Overlay = L.imageOverlay(data.layer_2_core_png, currentOverlayBounds, {
        pane: 'gaLayer2Pane',
        opacity: 0.92,
        interactive: false,
        className: 'pixelated-overlay'
      });
      layer2Overlay.on('add load', applyRadiusClip);
      layer2Overlay.addTo(layer2RasterGroup);
    }

    // A2: Nạp riêng mảng icon cục bộ 220m vào layer2IconsGroup (tách hoàn toàn khỏi Lớp 3)
    var localIcons = Array.isArray(data.layer_2_icons)
      ? data.layer_2_icons
      : (Array.isArray(data.icons) ? data.icons : []);
    currentLayer2Date = selectedDate;
    currentLayer2IconsData = localIcons;
    renderLayer2Icons();
    renderLayer3Icons();

    applyRadiusClip();
    setTimeout(applyRadiusClip, 0);
  }

  // Phương án 1: Tái sử dụng ảnh trong RAM khi thu nhỏ bán kính cùng tọa độ & ngày (0 giây chờ)
  function findReusableMapLayerCache(selectedDate, latKey, lonKey, targetRadius, overrideSig) {
    var exactKey = selectedDate + '_' + latKey + '_' + lonKey + '_' + targetRadius + '_' + overrideSig;
    if (mapLayersCache[exactKey]) {
      return { data: mapLayersCache[exactKey], radius: targetRadius };
    }
    var prefix = selectedDate + '_' + latKey + '_' + lonKey + '_';
    var suffix = '_' + overrideSig;
    var bestRadius = Infinity;
    var bestData = null;
    Object.keys(mapLayersCache).forEach(function (k) {
      if (k.indexOf(prefix) === 0 && k.slice(-suffix.length) === suffix) {
        var rStr = k.slice(prefix.length, k.length - suffix.length);
        var r = parseInt(rStr, 10);
        if (!Number.isNaN(r) && r >= targetRadius && r < bestRadius) {
          bestRadius = r;
          bestData = mapLayersCache[k];
        }
      }
    });
    return bestData ? { data: bestData, radius: bestRadius } : null;
  }

  async function fetchOverlaySingleLayer(layerName, lat, lon, radiusM, dateStr, signal) {
    var bodyObj = attachOverrideFields({
      lat: Number(lat),
      lon: Number(lon),
      radius_m: Number(radiusM),
      date: dateStr,
      layer: layerName
    });
    var opts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj)
    };
    if (signal) { opts.signal = signal; }

    var res = await fetch(API_BASE + '/overlay', opts);
    var data = await res.json().catch(function () { return {}; });
    if (!res.ok) {
      var msg = (data.detail && data.detail.message) || data.detail || data.message || 'Lỗi tạo lớp phủ thực đo.';
      throw new Error(typeof msg === 'string' ? msg : 'Lỗi tạo lớp phủ thực đo.');
    }
    return data;
  }

  // Luồng 2: Tải Lớp 1 & Lớp 2 theo đúng điểm chọn (hỗ trợ cả /api/map-layers và /overlay khi có ghi đè Vrain)
  async function loadPointMapLayers(selectedDate, latVal, lonVal, radiusVal) {
    var currentMax = getVnDateStr(15);
    if (dateInput) { dateInput.max = currentMax; }

    if (mapLoadAbortCtrl) {
      try { mapLoadAbortCtrl.abort(); } catch (e) {}
      mapLoadAbortCtrl = null;
    }

    if (!selectedDate || selectedDate > currentMax) {
      mapLoadToken++;
      clearLayer1And2Overlays();
      showErrorBanner('Ngày chọn (' + (selectedDate || 'trống') + ') vượt quá giới hạn dự báo tối đa +15 ngày (' + currentMax + ').');
      return;
    }

    var targetLat = (latVal !== null && latVal !== undefined && !Number.isNaN(Number(latVal))) ? Number(latVal) : DEFAULT_LAT;
    var targetLon = (lonVal !== null && lonVal !== undefined && !Number.isNaN(Number(lonVal))) ? Number(lonVal) : DEFAULT_LON;
    var targetRadius = Math.min(5000, Math.max(500, Number(radiusVal) || 3000));
    var latKey = targetLat.toFixed(4);
    var lonKey = targetLon.toFixed(4);
    var ovrSig = getOverrideSignature();

    // Nếu ảnh đang hiển thị đã phủ trọn bán kính mới cùng cấu hình -> chỉ cắt lại clip-path & lọc lại icon
    if (
      currentOverlayBounds &&
      currentOverlayMeta.date === selectedDate &&
      currentOverlayMeta.latKey === latKey &&
      currentOverlayMeta.lonKey === lonKey &&
      currentOverlayMeta.overrideSig === ovrSig &&
      currentOverlayMeta.radius >= targetRadius
    ) {
      renderLayer2Icons();
      renderLayer3Icons();
      applyRadiusClip();
      hideErrorBanner();
      return;
    }

    var reusable = findReusableMapLayerCache(selectedDate, latKey, lonKey, targetRadius, ovrSig);
    if (reusable) {
      applyRasterLayersFromData(reusable.data, selectedDate, {
        date: selectedDate,
        latKey: latKey,
        lonKey: lonKey,
        radius: reusable.radius,
        overrideSig: ovrSig
      });
      hideErrorBanner();
      updateLegendMeta(reusable.data.meta_thresholds, reusable.data.weather_summary, reusable.data.source_mode);
      return;
    }

    var cacheKey = selectedDate + '_' + latKey + '_' + lonKey + '_' + targetRadius + '_' + ovrSig;
    var token = ++mapLoadToken;
    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    mapLoadAbortCtrl = controller;

    showLoadingBanner(hasWeatherOverride()
      ? 'Đang tính lại Lớp 1 & Lớp 2 (30m) theo số liệu mưa thực đo Vrain...'
      : 'Đang tải Lớp 1 & Lớp 2 (30m) tại khu vực đã chọn...');

    var coldStartTimer = setTimeout(function () {
      if (token === mapLoadToken) {
        showLoadingBanner('Đang khởi động máy chủ dự báo và vẽ lớp bản đồ 30m (có thể mất 20–40 giây ở lần mở đầu)...');
      }
    }, 2500);

    try {
      var data;
      if (hasWeatherOverride()) {
        // C5: Dùng POST /overlay khi người dùng nhập mưa thực đo trạm Vrain
        var sig = controller ? controller.signal : null;
        var needL1 = Boolean(toggleLayer1 && toggleLayer1.checked);
        var needL2 = Boolean(toggleLayer2 && toggleLayer2.checked);
        var resArr = await Promise.all([
          needL1 ? fetchOverlaySingleLayer('zoning', targetLat, targetLon, targetRadius, selectedDate, sig) : Promise.resolve(null),
          needL2 ? fetchOverlaySingleLayer('hotspot', targetLat, targetLon, targetRadius, selectedDate, sig) : Promise.resolve(null)
        ]);
        clearTimeout(coldStartTimer);
        if (token !== mapLoadToken) { return; }

        var zRes = resArr[0];
        var hRes = resArr[1];
        data = {
          status: 'ok',
          bounds: (hRes && hRes.bounds) || (zRes && zRes.bounds) || null,
          layer_1_zoning_png: zRes ? zRes.image_base64 : null,
          layer_2_core_png: hRes ? hRes.image_base64 : null,
          layer_2_icons: hRes && Array.isArray(hRes.icons) ? hRes.icons : [],
          meta_thresholds: (hRes && hRes.meta_thresholds) || (zRes && zRes.meta_thresholds) || null,
          weather_summary: (hRes && hRes.source) || (zRes && zRes.source) || '',
          source_mode: 'manual_override'
        };
      } else {
        var fetchOpts = controller ? { signal: controller.signal } : {};
        var url = API_BASE + '/api/map-layers?date=' + encodeURIComponent(selectedDate)
          + '&lat=' + encodeURIComponent(targetLat.toFixed(6))
          + '&lon=' + encodeURIComponent(targetLon.toFixed(6))
          + '&radius_m=' + encodeURIComponent(targetRadius);

        var res = await fetch(url, fetchOpts);
        data = await res.json().catch(function () { return {}; });
        clearTimeout(coldStartTimer);
        if (token !== mapLoadToken) { return; }

        if (!res.ok || data.status !== 'ok') {
          var detailMsg = (data.detail && data.detail.message) || data.detail || data.message || 'Thiếu dữ liệu khí tượng cho ngày này.';
          throw new Error(typeof detailMsg === 'string' ? detailMsg : 'Thiếu dữ liệu khí tượng cho ngày này.');
        }
      }

      mapLayersCache[cacheKey] = data;
      applyRasterLayersFromData(data, selectedDate, {
        date: selectedDate,
        latKey: latKey,
        lonKey: lonKey,
        radius: targetRadius,
        overrideSig: ovrSig
      });
      hideErrorBanner();
      updateLegendMeta(data.meta_thresholds, data.weather_summary, data.source_mode);
    } catch (err) {
      clearTimeout(coldStartTimer);
      if (token !== mapLoadToken || (err && err.name === 'AbortError')) { return; }
      clearLayer1And2Overlays();
      renderLayer3Icons();
      showErrorBanner('Không thể tải Lớp 1 & Lớp 2: ' + (err && err.message ? err.message : 'Lỗi kết nối máy chủ dự báo.'));
    }
  }

  // Công tắc bật/tắt độc lập 3 lớp (mặc định chỉ bật Lớp 3)
  if (toggleLayer1) {
    toggleLayer1.checked = false;
    toggleLayer1.addEventListener('change', function (e) {
      if (e.target.checked) {
        if (!map.hasLayer(layer1Group)) { layer1Group.addTo(map); }
        loadPointMapLayers(state.date, state.lat, state.lon, state.radius);
      } else {
        if (map.hasLayer(layer1Group)) { map.removeLayer(layer1Group); }
      }
    });
  }

  if (toggleLayer2) {
    toggleLayer2.checked = false;
    toggleLayer2.addEventListener('change', function (e) {
      if (e.target.checked) {
        if (!map.hasLayer(layer2Group)) { layer2Group.addTo(map); }
        renderLayer3Icons(); // A2: Ẩn tạm Lớp 3 bên trong vòng tròn, giữ nguyên bên ngoài
        loadPointMapLayers(state.date, state.lat, state.lon, state.radius);
      } else {
        if (map.hasLayer(layer2Group)) { map.removeLayer(layer2Group); }
        renderLayer3Icons(); // A2: Khôi phục đầy đủ Lớp 3 khi tắt Lớp 2
      }
    });
  }

  if (toggleLayer3) {
    toggleLayer3.checked = true;
    toggleLayer3.addEventListener('change', function (e) {
      if (e.target.checked) {
        if (!map.hasLayer(layer3Group)) { layer3Group.addTo(map); }
      } else {
        if (map.hasLayer(layer3Group)) { map.removeLayer(layer3Group); }
      }
    });
  }

  function drawCircle() {
    if (circle) { map.removeLayer(circle); }
    circle = L.circle([state.lat, state.lon], {
      radius: state.radius,
      color: '#1F4D2B',
      weight: 2,
      dashArray: '6 6',
      fillColor: '#4C8C4A',
      fillOpacity: 0.06
    }).addTo(map);
    applyRadiusClip();
  }

  function fitCircle() {
    if (circle) {
      map.fitBounds(circle.getBounds(), { padding: [40, 40], maxZoom: 15 });
    }
  }

  function clearMaxRadiusMarker() {
    if (maxRadiusMarker) { map.removeLayer(maxRadiusMarker); maxRadiusMarker = null; }
    if (maxRadiusLine) { map.removeLayer(maxRadiusLine); maxRadiusLine = null; }
  }

  function updateMaxRadiusMarker(data) {
    clearMaxRadiusMarker();
    var mr = data && data.max_in_radius;
    if (!mr || mr.distance_m < 25 || mr.prob_pct === null || mr.prob_pct === undefined || mr.prob_pct < 50) { return; }

    var pinColor = mr.tier_code === 'red' ? '#dc2626' : '#eab308';
    maxRadiusLine = L.polyline(
      [[data.lat || state.lat, data.lon || state.lon], [mr.lat, mr.lon]],
      { color: pinColor, weight: 2, dashArray: '5, 6', opacity: 0.9 }
    ).addTo(map);

    maxRadiusMarker = L.circleMarker([mr.lat, mr.lon], {
      radius: 7,
      color: '#111827',
      weight: 1.5,
      fillColor: pinColor,
      fillOpacity: 0.95
    })
      .bindTooltip(
        'Điểm nguy cơ cao nhất trong bán kính: ' + mr.prob_pct + '% (' + mr.risk_level + ')<br>' +
        mr.location_text + ' — Dốc ' + mr.slope_deg + '°',
        { direction: 'top' }
      )
      .addTo(map);
  }

  // --- C4: PHẦN "VÌ SAO?" DÙNG TRỰC TIẾP EXACT 4-GROUP SHAPLEY (TỔNG 4 YẾU TỐ = 100%) ---
  function renderWhySection(containerEl, data) {
    if (!containerEl || !data) { return; }
    var cObj = data.contributions || {};
    var feat = data.features || {};
    var inp  = data.inputs || {};

    var factors;
    if (Array.isArray(data.why_factors) && data.why_factors.length > 0) {
      factors = data.why_factors.map(function (f) {
        return {
          key: f.key,
          label: f.label,
          barPct: Math.min(100, Math.max(0, Number(f.contribution_pct) || 0)),
          shapley_pp: f.shapley_pp,
          value: f.value,
          rain_1d_value: f.rain_1d_value,
          unit: f.unit || ''
        };
      });
    } else {
      var slopeNum = (feat.slope_eff_deg !== undefined && feat.slope_eff_deg !== null)
        ? Number(feat.slope_eff_deg)
        : ((inp.slope_eff_deg !== undefined && inp.slope_eff_deg !== null) ? Number(inp.slope_eff_deg) : null);
      var r15Num = (feat.rain_15d_mm !== undefined && feat.rain_15d_mm !== null)
        ? Number(feat.rain_15d_mm)
        : ((inp.rain_15d_mm !== undefined && inp.rain_15d_mm !== null) ? Number(inp.rain_15d_mm) : null);
      var r3Num = (feat.rain_3d_mm !== undefined && feat.rain_3d_mm !== null)
        ? Number(feat.rain_3d_mm)
        : ((inp.rain_3d_mm !== undefined && inp.rain_3d_mm !== null) ? Number(inp.rain_3d_mm) : null);
      var r1Num = (feat.rain_1d_mm !== undefined && feat.rain_1d_mm !== null)
        ? Number(feat.rain_1d_mm)
        : ((inp.rain_1d_mm !== undefined && inp.rain_1d_mm !== null) ? Number(inp.rain_1d_mm) : null);
      var smNum = (feat.sm_sat_pct !== undefined && feat.sm_sat_pct !== null)
        ? Number(feat.sm_sat_pct)
        : toPctNumber(inp.sm_sat);

      factors = [
        {
          key: 'slope',
          label: 'Địa mạo 30m (Slope_Eff)',
          barPct: Math.min(100, Math.max(0, Number(cObj.slope) || 0)),
          value: slopeNum !== null ? formatNum(slopeNum, 1) : '-',
          unit: '°'
        },
        {
          key: 'rain_15d',
          label: 'Mưa tích lũy nền 15 ngày',
          barPct: Math.min(100, Math.max(0, Number(cObj.rain_15d) || 0)),
          value: r15Num !== null ? formatNum(r15Num, 1) : '-',
          unit: ' mm'
        },
        {
          key: 'rain_3d',
          label: 'Mưa kích hoạt 1–3 ngày',
          barPct: Math.min(100, Math.max(0, Number(cObj.rain_3d) || 0)),
          value: r3Num !== null ? formatNum(r3Num, 1) : '-',
          rain_1d_value: r1Num !== null ? formatNum(r1Num, 1) : null,
          unit: ' mm'
        },
        {
          key: 'soil_moisture',
          label: 'Độ bão hòa ẩm đất sâu (SM_Sat)',
          barPct: Math.min(100, Math.max(0, Number(cObj.soil_moisture) || 0)),
          value: smNum !== null ? formatNum(smNum, 1) : '-',
          unit: '%'
        }
      ].sort(function (a, b) { return b.barPct - a.barPct; });
    }

    var box = makeDiv('ga-why');
    box.appendChild(makeDiv('ga-why-title', 'Vì sao? (Exact 4-Group Shapley — Tổng = 100%)'));

    if (data.why_summary) {
      var sumP = document.createElement('p');
      sumP.className = 'why-summary';
      sumP.textContent = data.why_summary;
      box.appendChild(sumP);
    }

    factors.forEach(function (f) {
      var pct = Math.min(Math.max(Number(f.barPct) || 0, 0), 100);
      var hasShapley = f.shapley_pp !== undefined && f.shapley_pp !== null && !Number.isNaN(Number(f.shapley_pp));
      var rightLabel = '';
      if (hasShapley) {
        var shapNum = Number(f.shapley_pp);
        rightLabel = (shapNum >= 0 ? '+' : '') + shapNum.toFixed(1).replace('.', ',') + ' điểm % · ' + Math.round(pct) + '%';
      } else {
        rightLabel = Math.round(pct) + '%';
      }

      var rawNumVal = Number(f.value);
      var formattedVal = (f.value !== undefined && f.value !== null && f.value !== '')
        ? (Number.isNaN(rawNumVal) ? String(f.value) : formatNum(rawNumVal, 1))
        : '-';
      var valDisplay = formattedVal + (f.unit ? (' ' + f.unit).replace(' °', '°').replace(' %', '%') : '');

      if (f.rain_1d_value !== undefined && f.rain_1d_value !== null) {
        valDisplay = '1 ngày: ' + formatNum(f.rain_1d_value, 1) + ' mm · 3 ngày: ' + formattedVal + ' mm';
      } else if (f.key === 'soil_moisture' && !Number.isNaN(rawNumVal) && rawNumVal > 100) {
        valDisplay += ' — vượt ngưỡng P98';
      }

      var item = makeDiv('ga-why-item');
      var top = makeDiv('ga-why-top');
      top.appendChild(makeDiv('ga-why-name', f.label + ' (' + valDisplay + ')'));
      top.appendChild(makeDiv('ga-why-val', rightLabel));
      item.appendChild(top);

      var track = makeDiv('ga-why-track');
      var fill = makeDiv('ga-why-fill');
      fill.style.width = (pct > 0 ? Math.max(4, Math.round(pct)) : 0) + '%';
      track.appendChild(fill);
      item.appendChild(track);
      box.appendChild(item);
    });

    containerEl.appendChild(box);

    var sc = data.surface_context;
    if (sc && typeof sc === 'object') {
      var scBox = document.createElement('div');
      scBox.style.cssText = 'margin-top:10px;padding:10px 12px;border-radius:8px;background:#f8fafc;border:1px solid #cbd5e1;font-size:12.5px;color:#334155;';

      var scHeader = document.createElement('div');
      scHeader.style.cssText = 'font-weight:700;color:#1e293b;margin-bottom:4px;';
      var scVal = (sc.value !== undefined && sc.value !== null) ? (' = ' + sc.value) : '';
      scHeader.textContent = (sc.label || 'Thảm phủ thực vật 30m (NDVI — tham khảo)') + scVal;
      scBox.appendChild(scHeader);

      if (sc.status) {
        var scStatus = document.createElement('div');
        scStatus.style.cssText = 'font-weight:600;color:#0f766e;margin-bottom:2px;';
        scStatus.textContent = 'Trạng thái lớp phủ: ' + sc.status;
        scBox.appendChild(scStatus);
      }

      if (sc.note) {
        var scNote = document.createElement('div');
        scNote.style.cssText = 'color:#475569;line-height:1.4;';
        scNote.textContent = sc.note;
        scBox.appendChild(scNote);
      }

      containerEl.appendChild(scBox);
    }
  }

  function renderPointUnavailableWarning(detailMsg) {
    var msg = detailMsg || 'Chưa đủ dữ liệu khí tượng để đánh giá điểm này';
    var slot = document.getElementById('ga-risk-slot');
    if (!slot) { return; }
    slot.innerHTML = '';
    slot.className = 'ga-risk';

    var warnBox = document.createElement('div');
    warnBox.style.cssText = 'padding:12px 14px;border-radius:10px;background:#fff7ed;border:1.5px solid #ea580c;color:#4b5563;font-size:13px;line-height:1.5;';

    var titleEl = document.createElement('div');
    titleEl.style.cssText = 'font-weight:700;color:#c2410c;margin-bottom:4px;';
    titleEl.textContent = '⚠️ ' + msg;

    var subEl = document.createElement('div');
    subEl.style.cssText = 'font-weight:600;color:#374151;font-size:12.5px;';
    subEl.textContent = 'Chưa thể đánh giá nguy cơ — không dùng làm căn cứ lưu thông.';

    warnBox.appendChild(titleEl);
    warnBox.appendChild(subEl);
    slot.appendChild(warnBox);
  }

  function renderPredictionResult(data) {
    var rawProb = (data.prob_point_pct !== undefined && data.prob_point_pct !== null)
      ? data.prob_point_pct
      : ((data.prob !== undefined && data.prob !== null) ? data.prob : data.prob_point);
    var probPctNum = toPctNumber(rawProb);
    var riskInfo = classifyRiskLevel(data, probPctNum);
    var sourceText = data.source || formatSourceMode(data.source_mode);

    var slot = document.getElementById('ga-risk-slot');
    if (!slot) { return; }
    slot.innerHTML = '';
    slot.className = 'ga-risk';

    var head = makeDiv('ga-risk-head ' + riskInfo.headCls);
    head.appendChild(makeDiv('ga-risk-label', 'Nguy cơ sạt lở tại điểm'));
    head.appendChild(makeDiv('ga-risk-level', riskInfo.displayText));
    slot.appendChild(head);

    if (data.std_point_pct !== undefined && data.std_point_pct !== null && !data.is_water) {
      slot.appendChild(row('Độ bất định tổ hợp (±)', '± ' + formatNum(data.std_point_pct, 1) + '%'));
    }

    if (data.data_status === 'stale_same_location') {
      var staleBadge = document.createElement('div');
      staleBadge.style.cssText = 'margin:8px 0;padding:7px 10px;border-radius:8px;background:#fffbeb;border:1px solid #f59e0b;color:#b45309;font-size:12.5px;font-weight:600;';
      staleBadge.textContent = '⏱️ Đang dùng dữ liệu cache trễ (< 3h) tại đúng vị trí này';
      slot.appendChild(staleBadge);
    }

    var recText = data.recommendation || data.message;
    if (recText) {
      slot.appendChild(makeDiv('ga-rec-box', recText));
    }

    var mr = data.max_in_radius;
    if (mr && mr.prob_pct !== null && mr.prob_pct !== undefined) {
      var isHighRef = Number(mr.prob_pct) >= 50;
      var refBox = makeDiv('ga-max-ref' + (isHighRef ? '' : ' is-safe'));
      refBox.appendChild(makeDiv('ga-max-ref-title', 'Tham khảo trong bán kính'));
      refBox.appendChild(makeDiv('', 'Cao nhất trong bán kính: ' + formatNum(mr.prob_pct, 1) + '% (' + mr.risk_level + ')'));
      refBox.appendChild(makeDiv('', 'Vị trí: ' + mr.location_text + ' — Dốc ' + formatNum(mr.slope_deg, 1) + '° (' + Number(mr.lat).toFixed(5) + ', ' + Number(mr.lon).toFixed(5) + ')'));
      slot.appendChild(refBox);
    } else if (data.prob_max_radius_pct !== undefined && data.prob_max_radius_pct !== null) {
      slot.appendChild(row('Cao nhất trong bán kính', Number(data.prob_max_radius_pct).toFixed(1).replace('.', ',') + '%'));
    }

    updateMaxRadiusMarker(data);
    renderWhySection(slot, data);

    slot.appendChild(row('Cập nhật', formatVnUpdatedAt(data.updated_at)));
    slot.appendChild(row('Nguồn', sourceText));
  }

  function renderSelection(statusText) {
    if (!resultBody) { return; }
    resultBody.innerHTML = '';
    var name = document.createElement('div');
    name.className = 'ga-sel-name';
    name.textContent = state.label || 'Vị trí trên bản đồ';
    resultBody.appendChild(name);
    resultBody.appendChild(row('Tọa độ', state.lat.toFixed(5) + ', ' + state.lon.toFixed(5)));
    resultBody.appendChild(row('Ngày đánh giá', state.date));
    resultBody.appendChild(row('Bán kính', formatRadius(state.radius)));
    var area = Math.PI * state.radius * state.radius / 1e6;
    resultBody.appendChild(row('Diện tích khảo sát', area.toFixed(2).replace('.', ',') + ' km²'));

    var pending = document.createElement('div');
    pending.className = 'ga-pending';
    pending.id = 'ga-risk-slot';
    pending.textContent = statusText || 'Đang phân tích dữ liệu...';
    resultBody.appendChild(pending);

    var clear = document.createElement('button');
    clear.type = 'button';
    clear.className = 'ga-clear';
    clear.textContent = 'Xóa điểm đã chọn';
    clear.addEventListener('click', clearPoint);
    resultBody.appendChild(clear);
  }

  // Gọi POST /predict để nhận đủ risk_level ("Rất cao"), Exact 4-Group Shapley (why_factors), max_in_radius & hỗ trợ Vrain override
  async function fetchPredictPoint(payloadObj, signal) {
    var payload = {
      lat: Number(payloadObj.lat),
      lon: Number(payloadObj.lon),
      date: payloadObj.dateStr,
      radius_m: Number(payloadObj.radiusM) || 1000
    };
    if (payloadObj.useOverrides !== false && hasWeatherOverride()) {
      attachOverrideFields(payload);
    }

    var fetchOpts = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    };
    if (signal) { fetchOpts.signal = signal; }

    var response;
    try {
      response = await fetch(API_BASE + '/predict', fetchOpts);
    } catch (networkErr) {
      if (networkErr && networkErr.name === 'AbortError') {
        throw networkErr;
      }
      throw new Error('Tạm gián đoạn kết nối mạng hoặc máy chủ dự báo.');
    }
    var bodyJson = await response.json().catch(function () { return {}; });
    var detailObj = (bodyJson.detail && typeof bodyJson.detail === 'object') ? bodyJson.detail : {};
    if (!response.ok || bodyJson.status === 'unavailable' || detailObj.status === 'unavailable') {
      var errMsg = detailObj.message
        || (typeof bodyJson.detail === 'string' ? bodyJson.detail : '')
        || bodyJson.message
        || 'Chưa đủ dữ liệu khí tượng để đánh giá điểm này';
      throw new Error(errMsg);
    }
    return bodyJson;
  }

  async function runPredict() {
    if (state.lat === null || state.lon === null) { return; }

    if (predictAbortCtrl) {
      try { predictAbortCtrl.abort(); } catch (e) {}
      predictAbortCtrl = null;
    }

    var currentMax = getVnDateStr(15);
    if (!state.date || state.date > currentMax) {
      predictToken++;
      renderSelection('');
      renderPointUnavailableWarning('Ngày chọn vượt quá giới hạn dự báo tối đa +15 ngày (' + currentMax + ').');
      return;
    }

    var token = ++predictToken;
    var cachedNow = getCachedPredictPoint(state.lat, state.lon, state.date, state.radius);
    if (cachedNow) {
      clearMaxRadiusMarker();
      renderSelection('');
      renderPredictionResult(cachedNow);
      return;
    }

    await staticDataReadyPromise;
    if (token !== predictToken) { return; }

    var cachedAfterStatic = getCachedPredictPoint(state.lat, state.lon, state.date, state.radius);
    if (cachedAfterStatic) {
      clearMaxRadiusMarker();
      renderSelection('');
      renderPredictionResult(cachedAfterStatic);
      return;
    }

    var controller = (typeof AbortController !== 'undefined') ? new AbortController() : null;
    predictAbortCtrl = controller;

    clearMaxRadiusMarker();
    renderSelection(hasWeatherOverride()
      ? 'Đang phân tích điểm theo số liệu mưa thực đo Vrain...'
      : 'Đang phân tích dữ liệu tại điểm...');

    var coldTimer = setTimeout(function () {
      if (token === predictToken) {
        var slotEl = document.getElementById('ga-risk-slot');
        if (slotEl) {
          slotEl.textContent = 'Đang khởi động máy chủ dự báo và cập nhật dữ liệu thời tiết (có thể mất 20–40 giây)...';
        }
      }
    }, 2500);

    try {
      var res = await fetchPredictPoint({
        lat: state.lat,
        lon: state.lon,
        dateStr: state.date,
        radiusM: state.radius,
        useOverrides: true
      }, controller ? controller.signal : null);
      clearTimeout(coldTimer);
      if (token !== predictToken) { return; }
      saveCachedPredictPoint(state.lat, state.lon, state.date, state.radius, res);
      renderPredictionResult(res);
    } catch (err) {
      clearTimeout(coldTimer);
      if (token !== predictToken || (err && err.name === 'AbortError')) { return; }
      renderPointUnavailableWarning(err.message);
    }
  }

  function setPoint(lat, lon, label, shouldFit, zoomLevel, forceLayer3Refresh) {
    var numLat = Number(lat);
    var numLon = Number(lon);
    if (Number.isNaN(numLat) || Number.isNaN(numLon)) { return; }

    if (!tinhBounds.contains([numLat, numLon])) {
      emptyMessage('Vị trí này nằm ngoài phạm vi tỉnh Lâm Đồng mà GEOALERT hỗ trợ.');
      return;
    }
    state.lat = numLat;
    state.lon = numLon;
    state.label = label || '';

    // A3: Ghim đỏ đặt zIndexOffset âm (-500) để không bao giờ che tam giác cảnh báo (900-1000)
    if (marker) { map.removeLayer(marker); }
    marker = L.marker([state.lat, state.lon], { icon: pinIcon, zIndexOffset: -500 }).addTo(map);

    drawCircle();
    // Nếu Lớp 2 đang bật, cập nhật lại vùng tạm ẩn Lớp 3 quanh điểm mới ngay lập tức
    if (isLayer2Enabled()) {
      renderLayer3Icons();
    }

    map.stop();
    if (zoomLevel) {
      map.flyTo([state.lat, state.lon], zoomLevel, { duration: 0.7 });
    } else if (shouldFit) {
      fitCircle();
    }

    runPointThenBackgroundLayers(Boolean(forceLayer3Refresh));
  }

  // Kết nối trực tiếp các nút chọn nhanh điểm nóng
  window.runGeoAlertZoneSelect = function (lat, lon, zoom, label) {
    setPoint(Number(lat), Number(lon), label || 'Khu vực chọn nhanh', false, Number(zoom) || 15, false);
  };
  runGeoAlertZoneSelect = window.runGeoAlertZoneSelect;
  window.zoomToZone = window.runGeoAlertZoneSelect;
  zoomToZone = window.runGeoAlertZoneSelect;

  var zoneBtns = document.querySelectorAll('.ga-zone-btn');
  zoneBtns.forEach(function (zBtn) {
    var zLat = zBtn.getAttribute('data-lat');
    var zLon = zBtn.getAttribute('data-lon');
    var zZoom = zBtn.getAttribute('data-zoom');
    var zLabel = zBtn.getAttribute('data-label');
    if (zLat !== null && zLon !== null) {
      zBtn.removeAttribute('onclick');
      zBtn.addEventListener('click', function () {
        window.runGeoAlertZoneSelect(Number(zLat), Number(zLon), Number(zZoom) || 15, zLabel || zBtn.textContent.trim());
      });
    }
  });

  // A4: Khi bấm mốc kiểm chứng thực địa, bắt buộc đồng bộ ngày & làm mới Lớp 3 toàn tỉnh
  window.runGeoAlertVerificationPoint = function (item) {
    if (!item) { return; }
    var targetDate = (item.date && String(item.date).trim())
      ? String(item.date).trim()
      : ((dateInput && dateInput.value) || getVnDateStr(0));
    var numLat = Number(item.lat);
    var numLon = Number(item.lon);
    if (dateInput) {
      dateInput.value = targetDate;
    }
    var dateChanged = (state.date !== targetDate);
    state.date = targetDate;
    if (dateChanged) {
      clearLayer1And2Overlays();
    }
    setPoint(numLat, numLon, item.label, false, 15, true);
  };
  runGeoAlertVerificationPoint = window.runGeoAlertVerificationPoint;

  function clearPoint() {
    predictToken++;
    interactionToken++;
    if (predictAbortCtrl) {
      try { predictAbortCtrl.abort(); } catch (e) {}
      predictAbortCtrl = null;
    }
    clearMaxRadiusMarker();
    if (marker) { map.removeLayer(marker); marker = null; }
    if (circle) { map.removeLayer(circle); circle = null; }
    state.lat = null;
    state.lon = null;
    state.label = '';
    if (input) { input.value = ''; }

    // A2: Xóa điểm chọn -> dọn icon Lớp 2 cục bộ & khôi phục đủ toàn bộ Lớp 3 toàn tỉnh
    layer2IconsGroup.clearLayers();
    currentLayer2IconsData = [];
    applyRadiusClip();
    renderLayer3Icons();

    emptyMessage('Bấm lên bản đồ, chọn điểm nóng nhanh hoặc chọn mốc kiểm chứng để xem mức nguy cơ.');
  }

  var locateControl = L.control({ position: 'topleft' });
  locateControl.onAdd = function () {
    var container = L.DomUtil.create('div', 'leaflet-bar leaflet-control');
    var link = L.DomUtil.create('a', '', container);
    link.href = '#';
    link.title = 'Định vị vị trí hiện tại của tôi';
    link.setAttribute('aria-label', 'Định vị vị trí hiện tại');
    link.style.width = '30px';
    link.style.height = '30px';
    link.style.display = 'flex';
    link.style.alignItems = 'center';
    link.style.justifyContent = 'center';
    link.style.backgroundColor = '#FFFFFF';
    link.style.color = '#1F4D2B';
    link.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">'
      + '<circle cx="12" cy="12" r="3"></circle>'
      + '<path d="M12 2v3M12 19v3M2 12h3M19 12h3"></path>'
      + '<circle cx="12" cy="12" r="8"></circle></svg>';

    L.DomEvent.disableClickPropagation(container);
    L.DomEvent.on(link, 'click', function (e) {
      L.DomEvent.preventDefault(e);
      if (!navigator.geolocation) {
        emptyMessage('Trình duyệt của bạn không hỗ trợ định vị GPS.');
        return;
      }
      emptyMessage('Đang xác định tọa độ GPS của bạn...');
      navigator.geolocation.getCurrentPosition(
        function (pos) {
          var lat = pos.coords.latitude;
          var lon = pos.coords.longitude;
          if (!tinhBounds.contains([lat, lon])) {
            emptyMessage('Vị trí GPS hiện tại của bạn (' + lat.toFixed(4) + ', ' + lon.toFixed(4) + ') đang nằm ngoài phạm vi tỉnh Lâm Đồng.');
            return;
          }
          setPoint(lat, lon, 'Vị trí hiện tại của bạn', true, null, false);
        },
        function (err) {
          if (err.code === 1) {
            emptyMessage('Bạn đã từ chối quyền truy cập vị trí. Hãy cấp quyền định vị trên trình duyệt để sử dụng.');
          } else {
            emptyMessage('Không thể lấy tín hiệu GPS lúc này. Vui lòng thử lại.');
          }
        },
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });
    return container;
  };
  locateControl.addTo(map);

  map.on('click', function (e) {
    setPoint(e.latlng.lat, e.latlng.lng, '', false, null, false);
  });

  radiusBtns.forEach(function (b) {
    b.addEventListener('click', function () {
      var r = parseInt(b.getAttribute('data-r'), 10);
      if (!r || r > MAX_RADIUS) { return; }
      radiusBtns.forEach(function (x) { x.classList.remove('is-active'); });
      b.classList.add('is-active');
      state.radius = r;
      if (state.lat !== null && state.lon !== null) {
        drawCircle();
        fitCircle();
        if (isLayer2Enabled()) {
          renderLayer2Icons();
          renderLayer3Icons();
        }
        runPredict();
        if (isRasterLayerEnabled()) {
          loadPointMapLayers(state.date, state.lat, state.lon, state.radius);
        }
      }
    });
  });

  function applyHemisphere(val, dir, isLat, isVietnamese) {
    var num = Math.abs(val);
    if (!dir) { return val; }
    var d = dir.toUpperCase();
    if (isLat) {
      if (d === 'S' || (d === 'N' && isVietnamese)) { return -num; }
      return num;
    } else {
      if (d === 'W' || d === 'T') { return -num; }
      return num;
    }
  }

  function parseCoordinates(raw) {
    var text = raw.trim();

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
    var ddMatch = text.match(ddRegex);
    if (ddMatch) {
      var a = Number(ddMatch[1]);
      var latDir = ddMatch[2] || '';
      var b = Number(ddMatch[3]);
      var lonDir = ddMatch[4] || '';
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

  function doSearch() {
    if (!input || !list) { return; }
    var q = input.value.trim();
    list.innerHTML = '';
    if (!q) { return; }

    var coords = parseCoordinates(q);
    if (coords) {
      var coordLabel = 'Tọa độ: ' + coords.lat.toFixed(6) + ', ' + coords.lon.toFixed(6);
      setPoint(coords.lat, coords.lon, coordLabel, true, 15, false);
      return;
    }

    var bboxStr = [
      coverageBbox.min_lon.toFixed(2),
      coverageBbox.min_lat.toFixed(2),
      coverageBbox.max_lon.toFixed(2),
      coverageBbox.max_lat.toFixed(2)
    ].join(',');
    var url = 'https://photon.komoot.io/api/?q=' + encodeURIComponent(q)
            + '&bbox=' + encodeURIComponent(bboxStr) + '&limit=5';
    fetch(url)
      .then(function (res) { return res.json(); })
      .then(function (data) {
        list.innerHTML = '';
        var feats = (data && data.features) || [];
        if (!feats.length) {
          var li = document.createElement('li');
          li.textContent = 'Không tìm thấy địa điểm phù hợp tại Lâm Đồng.';
          list.appendChild(li);
          return;
        }
        feats.forEach(function (f) {
          var p = f.properties || {};
          var geomCoords = f.geometry && f.geometry.coordinates;
          if (!geomCoords) { return; }
          var parts = [p.name, p.street, p.district, p.city, p.state].filter(Boolean);
          var label = parts.join(', ') || q;
          var li = document.createElement('li');
          li.textContent = label;
          li.addEventListener('click', function () {
            list.innerHTML = '';
            input.value = label;
            setPoint(geomCoords[1], geomCoords[0], label, true, null, false);
          });
          list.appendChild(li);
        });
      })
      .catch(function () {
        list.innerHTML = '';
      });
  }

  if (btn) { btn.addEventListener('click', doSearch); }
  if (input) {
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); doSearch(); }
    });
  }

  // Mặc định khi mở web chỉ tải Lớp 3 toàn tỉnh
  loadProvinceHotspots(state.date, false);
});