// Biến toàn cục kết nối bản đồ với các nút chọn vùng nhanh và bảng 12 điểm kiểm chứng
var globalGeoAlertMap = null;
var zoomToZone = null;
var runGeoAlertZoneSelect = null;
var runGeoAlertVerificationPoint = null;

document.addEventListener('DOMContentLoaded', function () {
  var el = document.getElementById('geoalert-map');
  if (!el || typeof L === 'undefined') { return; }

  var API_BASE = 'https://geoalert-api.onrender.com';
  var tinhBounds = L.latLngBounds([11.15, 107.30], [12.30, 108.85]);
  var gioiHan    = L.latLngBounds([10.80, 106.90], [12.65, 109.25]);

  var map = L.map('geoalert-map', {
    attributionControl: false,
    minZoom: 8,
    maxZoom: 17,
    maxBounds: gioiHan,
    maxBoundsViscosity: 0.8
  });
  map.fitBounds(tinhBounds);
  window.globalGeoAlertMap = map;
  globalGeoAlertMap = map;

  // Giữ nguyên Bản đồ đường phố OSM làm nền mặc định + nút chuyển Ảnh vệ tinh Esri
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

  // Tính ngày Hôm nay và Hôm nay + 15 ngày theo giờ Việt Nam (UTC+7)
  function getVnDateStr(offsetDays) {
    var vnNow = new Date(Date.now() + 7 * 3600 * 1000);
    var target = new Date(vnNow.getTime() + (offsetDays || 0) * 86400 * 1000);
    return target.toISOString().slice(0, 10);
  }

  var todayStr   = getVnDateStr(0);
  var maxDateStr = getVnDateStr(15);

  var MAX_RADIUS = 3000;
  var state = {
    lat: null,
    lon: null,
    label: '',
    radius: 1000,
    date: todayStr
  };

  var marker = null;
  var circle = null;
  var maxRadiusMarker = null;
  var maxRadiusLine = null;

  // Khởi tạo 2 LayerGroup ĐỘC LẬP — cả hai đều addTo(map) để BẬT MẶC ĐỊNH khi mở web
  var layer1Group = L.layerGroup().addTo(map); // Lớp 1: Phân vùng nguy cơ 30m
  var layer2Group = L.layerGroup().addTo(map); // Lớp 2: Lõi 2 vùng ưu tiên + Icon Điểm nóng

  // Giữ sắc nét ô lưới 30m trên nền bản đồ
  if (!document.getElementById('geoalert-v95e-inline-styles')) {
    var styleEl = document.createElement('style');
    styleEl.id = 'geoalert-v95e-inline-styles';
    styleEl.textContent = [
      '.pixelated-overlay, .leaflet-image-layer {',
      '  image-rendering: pixelated;',
      '  image-rendering: crisp-edges;',
      '}'
    ].join('\n');
    document.head.appendChild(styleEl);
  }

  var isPredicting = false;
  var predictToken = 0;
  var mapLoadToken = 0;

  var input           = document.getElementById('ga-search-input');
  var btn             = document.getElementById('ga-search-btn');
  var list            = document.getElementById('ga-search-results');
  var resultBody      = document.getElementById('ga-result-body');
  var radiusBtns      = document.querySelectorAll('#ga-radius-btns button');
  var toggleLayer1    = document.getElementById('ga-layer-1');
  var toggleLayer2    = document.getElementById('ga-layer-2');
  var overlayStatusEl = document.getElementById('ga-overlay-status');
  var metaThreshEl    = document.getElementById('ga-meta-thresholds');
  var sourceModeBadge = document.getElementById('ga-source-mode-badge');
  var statusBanner    = document.getElementById('ga-map-status-banner');
  var todayBtn        = document.getElementById('ga-today-btn');

  // Bộ chọn ngày đồng bộ Lớp 1 & Lớp 2 (khóa max = Hôm nay + 15 ngày UTC+7)
  var dateInput = document.getElementById('ga-date-input');
  if (!dateInput && input && input.parentNode) {
    var dateWrap = document.createElement('div');
    dateWrap.style.cssText = 'display:flex;align-items:center;gap:8px;margin-bottom:8px;flex-wrap:wrap;font-size:13px;';

    var dateLabel = document.createElement('label');
    dateLabel.setAttribute('for', 'ga-date-input');
    dateLabel.textContent = 'Ngày đánh giá / dự báo:';
    dateLabel.style.fontWeight = '600';

    dateInput = document.createElement('input');
    dateInput.type = 'date';
    dateInput.id = 'ga-date-input';
    dateInput.style.cssText = 'padding:5px 8px;border:1px solid #cbd5e1;border-radius:6px;font-size:13px;background:#fff;';

    todayBtn = document.createElement('button');
    todayBtn.type = 'button';
    todayBtn.id = 'ga-today-btn';
    todayBtn.textContent = 'Hôm nay';
    todayBtn.style.cssText = 'padding:5px 10px;border:1px solid #1F4D2B;border-radius:6px;background:#f0f7f2;color:#1F4D2B;cursor:pointer;font-size:12px;font-weight:600;';

    dateWrap.appendChild(dateLabel);
    dateWrap.appendChild(dateInput);
    dateWrap.appendChild(todayBtn);
    input.parentNode.parentNode.insertBefore(dateWrap, input.parentNode);
  }

  if (dateInput) {
    dateInput.max = maxDateStr;
    dateInput.value = todayStr;
    dateInput.addEventListener('change', function () {
      var val = dateInput.value || getVnDateStr(0);
      state.date = val;
      loadMapByDate(val);
      if (state.lat !== null && state.lon !== null) {
        runPredict();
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
      loadMapByDate(tStr);
      if (state.lat !== null && state.lon !== null) {
        runPredict();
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

  function escapeHtml(str) {
    return String(str === undefined || str === null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatPct(rawVal) {
    var n = Number(rawVal);
    if (Number.isNaN(n)) { return '-'; }
    var pct = n <= 1.0001 ? n * 100 : n;
    return pct.toFixed(1).replace('.', ',') + '%';
  }

  function formatNum(rawVal, digits) {
    var n = Number(rawVal);
    if (Number.isNaN(n)) { return '-'; }
    return n.toFixed(digits !== undefined ? digits : 1).replace('.', ',');
  }

  function formatSourceMode(mode) {
    var m = String(mode || '').toLowerCase();
    if (m === 'archive') { return 'Dữ liệu lịch sử (Archive)'; }
    if (m === 'forecast') { return 'Dự báo thời gian thực (Forecast)'; }
    return mode || 'Không xác định';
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

  // Banner trạng thái tải / Cold Start / Lỗi an toàn thiên tai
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
    b.style.alignItems = 'center';
    b.style.gap = '8px';
    b.style.background = '#f0f7f2';
    b.style.border = '1px solid #b7d7c2';
    b.style.color = '#1F4D2B';
    b.style.fontWeight = '600';
    b.innerHTML = '<span class="ga-mini-spinner"></span><span>' + escapeHtml(msg) + '</span>';
  }

  function showErrorBanner(msg) {
    var b = ensureStatusBanner();
    if (!b) { return; }
    b.className = 'ga-status-banner is-error';
    b.style.display = 'block';
    b.style.background = '#fef2f2';
    b.style.border = '1.5px solid #dc2626';
    b.style.color = '#991b1b';
    b.style.fontWeight = '600';
    b.textContent = '⚠️ ' + msg;
  }

  function hideErrorBanner() {
    if (!statusBanner) { return; }
    statusBanner.className = 'ga-status-banner';
    statusBanner.style.display = 'none';
    statusBanner.innerHTML = '';
  }

  function updateLegendMeta(meta, weatherSummary, sourceMode) {
    if (sourceModeBadge) {
      sourceModeBadge.textContent = sourceMode ? ('Nguồn: ' + formatSourceMode(sourceMode)) : '';
    }
    if (overlayStatusEl) {
      overlayStatusEl.textContent = weatherSummary || '';
    }
    if (metaThreshEl) {
      if (meta && (meta.zone1_eff_pct !== undefined || meta.zone2_eff_pct !== undefined)) {
        var z1 = meta.zone1_eff_pct !== undefined ? formatPct(meta.zone1_eff_pct) : '91%';
        var z2 = meta.zone2_eff_pct !== undefined ? formatPct(meta.zone2_eff_pct) : '92%';
        var modeTxt = meta.mode ? (' · Chế độ ngưỡng: ' + meta.mode) : '';
        metaThreshEl.textContent = 'Ngưỡng lõi hiệu lực ngày này: Hành lang ±200m ≥ ' + z1 + ' · Rừng núi ≥ ' + z2 + modeTxt;
      } else {
        metaThreshEl.textContent = '';
      }
    }
  }

  // Công tắc bật/tắt độc lập Lớp 1 & Lớp 2
  if (toggleLayer1) {
    toggleLayer1.checked = true;
    toggleLayer1.addEventListener('change', function (e) {
      if (e.target.checked) {
        if (!map.hasLayer(layer1Group)) { layer1Group.addTo(map); }
      } else {
        if (map.hasLayer(layer1Group)) { map.removeLayer(layer1Group); }
      }
    });
  }

  if (toggleLayer2) {
    toggleLayer2.checked = true;
    toggleLayer2.addEventListener('change', function (e) {
      if (e.target.checked) {
        if (!map.hasLayer(layer2Group)) { layer2Group.addTo(map); }
      } else {
        if (map.hasLayer(layer2Group)) { map.removeLayer(layer2Group); }
      }
    });
  }

  // Tải & đồng bộ cả 2 lớp mỗi khi người dùng đổi ngày: GET /api/map-layers?date=YYYY-MM-DD
  async function loadMapByDate(selectedDate) {
    var currentMax = getVnDateStr(15);
    if (dateInput) { dateInput.max = currentMax; }

    // Chặn ngày vượt ngưỡng +15 ngày
    if (!selectedDate || selectedDate > currentMax) {
      layer1Group.clearLayers();
      layer2Group.clearLayers();
      updateLegendMeta(null, '', '');
      showErrorBanner('Ngày chọn (' + (selectedDate || 'trống') + ') vượt quá giới hạn dự báo tối đa +15 ngày (' + currentMax + ').');
      return;
    }

    var token = ++mapLoadToken;
    showLoadingBanner('Đang tải dữ liệu bản đồ cảnh báo ngày ' + selectedDate + '...');

    // Xử lý chờ Render Free Cold Start (20–40 giây)
    var coldStartTimer = setTimeout(function () {
      if (token === mapLoadToken) {
        showLoadingBanner('Đang khởi động máy chủ dự báo và cập nhật dữ liệu thời tiết (có thể mất 20–40 giây ở lần mở đầu)...');
      }
    }, 2500);

    try {
      var res = await fetch(API_BASE + '/api/map-layers?date=' + encodeURIComponent(selectedDate));
      var data = await res.json().catch(function () { return {}; });
      clearTimeout(coldStartTimer);
      if (token !== mapLoadToken) { return; }

      if (!res.ok || data.status !== 'ok') {
        var detailMsg = (data.detail && data.detail.message) || data.detail || data.message || 'Thiếu dữ liệu khí tượng cho ngày này.';
        throw new Error(typeof detailMsg === 'string' ? detailMsg : 'Thiếu dữ liệu khí tượng cho ngày này.');
      }

      // Xóa sạch lớp cũ & icon cũ trước khi vẽ ngày mới
      layer1Group.clearLayers();
      layer2Group.clearLayers();

      // 1. Vẽ Lớp 1 (Phân vùng 30m)
      if (data.layer_1_zoning_png && data.bounds) {
        L.imageOverlay(data.layer_1_zoning_png, data.bounds, {
          opacity: 0.80,
          interactive: false,
          className: 'pixelated-overlay'
        }).addTo(layer1Group);
      }

      // 2. Vẽ Lớp 2 (Lõi 2 vùng + tối đa 10 Icon Điểm nóng ưu tiên)
      if (data.layer_2_core_png && data.bounds) {
        L.imageOverlay(data.layer_2_core_png, data.bounds, {
          opacity: 0.92,
          interactive: false,
          className: 'pixelated-overlay'
        }).addTo(layer2Group);
      }

      var icons = Array.isArray(data.layer_2_icons) ? data.layer_2_icons : [];
      icons.forEach(function (pt) {
        var lat = Number(pt.lat);
        var lon = Number(pt.lon);
        if (Number.isNaN(lat) || Number.isNaN(lon)) { return; }

        var zoneLabel = pt.zone === 'road'
          ? 'Hành lang đường chính (±200m)'
          : (pt.zone === 'residential' ? 'Khu dân cư (±200m)' : (pt.zone || 'Khu vực xung yếu (±200m)'));
        var probText = formatPct(pt.prob);
        var stdText  = (pt.std !== undefined && pt.std !== null) ? (' ± ' + formatPct(pt.std)) : '';
        var dateText = pt.date || selectedDate;

        var cm = L.circleMarker([lat, lon], {
          radius: 6,
          color: '#ffffff',
          weight: 2,
          fillColor: '#b91c1c',
          fillOpacity: 0.95
        });

        cm.bindPopup(
          '<div style="font-size:13px;line-height:1.45">'
          + '<b style="color:#8f0d14">Điểm nóng ưu tiên V9.5e</b><br>'
          + '<b>Xác suất:</b> ' + escapeHtml(probText + stdText) + '<br>'
          + '<b>Khu vực:</b> ' + escapeHtml(zoneLabel) + '<br>'
          + '<b>Tọa độ:</b> ' + lat.toFixed(5) + ', ' + lon.toFixed(5) + '<br>'
          + '<b>Ngày:</b> ' + escapeHtml(dateText)
          + '</div>'
        );

        cm.on('click', function (ev) {
          L.DomEvent.stopPropagation(ev);
          cm.openPopup();
        });

        cm.addTo(layer2Group);
      });

      hideErrorBanner();
      updateLegendMeta(data.meta_thresholds, data.weather_summary, data.source_mode);
    } catch (err) {
      clearTimeout(coldStartTimer);
      if (token !== mapLoadToken) { return; }
      // QUY TẮC AN TOÀN THIÊN TAI: Khi lỗi phải xóa lớp cũ & hiện cảnh báo, CẤM giữ ngày cũ hoặc báo An toàn
      layer1Group.clearLayers();
      layer2Group.clearLayers();
      updateLegendMeta(null, '', '');
      showErrorBanner('Không thể tải dữ liệu cảnh báo: ' + (err && err.message ? err.message : 'Lỗi kết nối máy chủ dự báo.'));
    }
  }

  // --- YÊU CẦU 1: Vẽ & chọn vòng tròn bán kính ---
  function drawCircle() {
    if (circle) { map.removeLayer(circle); }
    circle = L.circle([state.lat, state.lon], {
      radius: state.radius,
      color: '#1F4D2B',
      weight: 2,
      dashArray: '6 6',
      fillColor: '#4C8C4A',
      fillOpacity: 0.08
    }).addTo(map);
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

  // --- YÊU CẦU 2: Giao diện kết quả điểm chọn kiểu cũ (bảng "Vì sao?") ---
  function renderWhySection(containerEl, data) {
    if (!containerEl || !data) { return; }
    var cObj = data.contributions || {};
    var feat = data.features || {};
    var inp  = data.inputs || {};

    var slopeVal = feat.slope_point_deg !== undefined
      ? feat.slope_point_deg
      : (inp.slope_eff_deg !== undefined && inp.slope_eff_deg !== null ? formatNum(inp.slope_eff_deg, 1) : '-');
    var r15Val = feat.rain_15d_mm !== undefined
      ? feat.rain_15d_mm
      : (inp.rain_15d_mm !== undefined && inp.rain_15d_mm !== null ? formatNum(inp.rain_15d_mm, 1) : '-');
    var r3Val = feat.rain_3d_mm !== undefined
      ? feat.rain_3d_mm
      : (inp.rain_3d_mm !== undefined && inp.rain_3d_mm !== null ? formatNum(inp.rain_3d_mm, 1) : '-');
    var r1Val = (inp.rain_1d_mm !== undefined && inp.rain_1d_mm !== null) ? formatNum(inp.rain_1d_mm, 1) : null;
    var smVal = feat.soil_moisture_pct !== undefined
      ? feat.soil_moisture_pct
      : (inp.sm_sat !== undefined && inp.sm_sat !== null
          ? (Number(inp.sm_sat) <= 1.0001 ? formatNum(Number(inp.sm_sat) * 100, 1) : formatNum(inp.sm_sat, 1))
          : '-');

    var factors = (Array.isArray(data.why_factors) && data.why_factors.length > 0)
      ? data.why_factors
      : [
          { key: 'slope', label: 'Độ dốc địa hình (30m)', contribution_pct: cObj.slope !== undefined ? cObj.slope : 0, value: slopeVal, unit: '°' },
          { key: 'rain_15d', label: 'Mưa 15 ngày', contribution_pct: cObj.rain_15d !== undefined ? cObj.rain_15d : 0, value: r15Val, unit: ' mm' },
          { key: 'rain_3d', label: 'Mưa ngắn hạn 1–3 ngày', contribution_pct: cObj.rain_3d !== undefined ? cObj.rain_3d : 0, value: r3Val, rain_1d_value: r1Val, unit: ' mm' },
          { key: 'soil_moisture', label: 'Độ ẩm đất nền', contribution_pct: cObj.soil_moisture !== undefined ? cObj.soil_moisture : 0, value: smVal, unit: '%' }
        ].sort(function (a, b) { return Number(b.contribution_pct) - Number(a.contribution_pct); });

    var box = makeDiv('ga-why');
    box.appendChild(makeDiv('ga-why-title', 'Vì sao có mức nguy cơ này? (4 nhóm yếu tố AI)'));

    if (data.why_summary) {
      var sumP = document.createElement('p');
      sumP.className = 'why-summary';
      sumP.textContent = data.why_summary;
      box.appendChild(sumP);
    }

    factors.forEach(function (f) {
      var pct = Math.min(Math.max(Number(f.contribution_pct) || 0, 0), 100);
      var hasShapley = f.shapley_pp !== undefined && f.shapley_pp !== null && !Number.isNaN(Number(f.shapley_pp));
      var shapleyNum = hasShapley ? Number(f.shapley_pp) : 0;
      var shapleyLabel = hasShapley
        ? ((shapleyNum >= 0 ? '+' : '') + shapleyNum.toFixed(1) + ' điểm % · chiếm ' + pct + '%')
        : (pct > 0 ? ('chiếm ' + pct + '%') : '');

      var valDisplay = (f.value !== undefined && f.value !== null ? f.value : '-') + (f.unit || '');
      if (f.rain_1d_value !== undefined && f.rain_1d_value !== null) {
        valDisplay = '1 ngày: ' + f.rain_1d_value + ' mm · 3 ngày: ' + (f.value !== undefined ? f.value : '-') + (f.unit || ' mm');
      }

      var item = makeDiv('ga-why-item');
      var top = makeDiv('ga-why-top');
      top.appendChild(makeDiv('ga-why-name', f.label + ' (' + valDisplay + ')'));
      if (shapleyLabel) {
        top.appendChild(makeDiv('ga-why-val', shapleyLabel));
      }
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
      scHeader.textContent = (sc.label || 'Thảm phủ thực vật 30m (NDVI — chỉ số tham khảo ngoài lõi AI)') + scVal;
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

    if (marker) {
      marker.bindPopup(
        '<div style="font-size:13px;line-height:1.45;color:#7c2d12;">'
        + '<b>⚠️ Chưa đủ dữ liệu khí tượng để đánh giá điểm này</b><br>'
        + '<span style="font-size:12px;color:#475569;">' + escapeHtml(msg) + '</span>'
        + '</div>'
      ).openPopup();
    }

    var slot = document.getElementById('ga-risk-slot');
    if (!slot) { return; }
    slot.innerHTML = '';
    slot.className = 'ga-risk';

    var warnBox = document.createElement('div');
    warnBox.style.cssText = 'padding:12px 14px;border-radius:10px;background:#fff7ed;border:1.5px solid #ea580c;color:#4b5563;font-size:13.5px;line-height:1.5;';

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
    var rawProb = (data.prob !== undefined && data.prob !== null) ? data.prob : data.prob_point_pct;
    var hasValidProb = rawProb !== undefined && rawProb !== null && !Number.isNaN(Number(rawProb));
    var probPctNum = hasValidProb ? (Number(rawProb) <= 1.0001 ? Number(rawProb) * 100 : Number(rawProb)) : null;
    var probText = hasValidProb ? formatPct(rawProb) : '';
    var stdText  = (data.std !== undefined && data.std !== null) ? (' ± ' + formatPct(data.std)) : '';
    var probFull = probText + stdText;

    var tier      = data.tier || {};
    var tierCode  = String(tier.code || data.tier_code || '').toLowerCase();
    var tierLabel = tier.label || data.risk_level || 'Thấp';
    var tierColor = tier.color || '#16a34a';
    var isWater   = Boolean(data.is_water) || tierCode === 'water' || (probPctNum === 0 && tierLabel.toLowerCase().indexOf('nước') !== -1);
    var badgeBg   = isWater ? '#0284c7' : tierColor;

    var headCls = 'ga-risk-low';
    var badgeText = hasValidProb ? (tierLabel + ' — ' + probFull) : tierLabel;

    if (isWater) {
      headCls = 'ga-risk-water';
      badgeText = 'Mặt nước — 0%';
    } else if (tierCode === 'red' || tierCode === 'high' || tierCode === 'core' || tierCode === 'priority' || data.risk_level === 'Cao' || (probPctNum !== null && probPctNum >= 85)) {
      headCls = 'ga-risk-high';
    } else if (tierCode === 'yellow' || tierCode === 'medium' || tierCode === 'warning' || data.risk_level === 'Trung bình' || (probPctNum !== null && probPctNum >= 55)) {
      headCls = 'ga-risk-mid';
    }

    var inputs     = data.inputs || {};
    var slopeText  = (inputs.slope_eff_deg !== undefined && inputs.slope_eff_deg !== null) ? (formatNum(inputs.slope_eff_deg, 1) + '°') : '-';
    var r1Text     = (inputs.rain_1d_mm !== undefined && inputs.rain_1d_mm !== null) ? (formatNum(inputs.rain_1d_mm, 1) + ' mm') : '-';
    var r3Text     = (inputs.rain_3d_mm !== undefined && inputs.rain_3d_mm !== null) ? (formatNum(inputs.rain_3d_mm, 1) + ' mm') : '-';
    var r15Text    = (inputs.rain_15d_mm !== undefined && inputs.rain_15d_mm !== null) ? (formatNum(inputs.rain_15d_mm, 1) + ' mm') : '-';
    var smSatRaw   = inputs.sm_sat;
    var smSatText  = (smSatRaw !== undefined && smSatRaw !== null)
      ? (Number(smSatRaw) <= 1.0001 ? formatPct(smSatRaw) : (formatNum(smSatRaw, 1) + '%'))
      : '-';
    var sourceText = formatSourceMode(data.source_mode || data.source);

    // Hiển thị Popup trực tiếp tại điểm click trên bản đồ
    if (marker) {
      var popupHtml = [
        '<div style="font-size:13px;line-height:1.45;min-width:230px;">',
        '  <div style="font-weight:800;font-size:14px;color:' + escapeHtml(badgeBg) + ';margin-bottom:5px;">',
        '    ' + escapeHtml(badgeText),
        '  </div>',
        '  <div><b>Độ dốc hiệu dụng:</b> ' + escapeHtml(slopeText) + '</div>',
        '  <div><b>Mưa 1d / 3d / 15d:</b> ' + escapeHtml(r1Text + ' / ' + r3Text + ' / ' + r15Text) + '</div>',
        '  <div><b>Độ bão hòa ẩm đất (SM_Sat):</b> ' + escapeHtml(smSatText) + '</div>',
        '  <div><b>Nguồn:</b> ' + escapeHtml(sourceText) + '</div>',
        '</div>'
      ].join('');
      marker.bindPopup(popupHtml).openPopup();
    }

    // Hiển thị chi tiết ở bảng cột bên phải theo giao diện cũ
    var slot = document.getElementById('ga-risk-slot');
    if (!slot) { return; }
    slot.innerHTML = '';
    slot.className = 'ga-risk';

    var head = makeDiv('ga-risk-head ' + headCls);
    head.appendChild(makeDiv('ga-risk-label', 'Nguy cơ sạt lở tại điểm'));
    head.appendChild(makeDiv('ga-risk-level', badgeText));
    slot.appendChild(head);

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
      refBox.appendChild(makeDiv('', 'Cao nhất trong bán kính: ' + mr.prob_pct + '% (' + mr.risk_level + ')'));
      refBox.appendChild(makeDiv('', 'Vị trí: ' + mr.location_text + ' — Dốc ' + mr.slope_deg + '° (' + Number(mr.lat).toFixed(5) + ', ' + Number(mr.lon).toFixed(5) + ')'));
      slot.appendChild(refBox);
    } else if (data.prob_max_radius_pct !== undefined && data.prob_max_radius_pct !== null) {
      slot.appendChild(row('Cao nhất trong bán kính', Number(data.prob_max_radius_pct).toFixed(1) + '%'));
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
    resultBody.appendChild(row('Diện tích khảo sát', area.toFixed(2) + ' km²'));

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

  function setControlsDisabled(disabled) {
    isPredicting = disabled;
    if (btn) { btn.disabled = disabled; }
    if (dateInput) { dateInput.disabled = disabled; }
    radiusBtns.forEach(function (b) { b.disabled = disabled; });
  }

  // Chấm 1 điểm bất kỳ: POST /api/predict-point
  async function fetchPredictPoint(payloadObj) {
    var payload = {
      lat: Number(payloadObj.lat),
      lon: Number(payloadObj.lon),
      date: payloadObj.dateStr
    };
    var response;
    try {
      response = await fetch(API_BASE + '/api/predict-point', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch (networkErr) {
      throw new Error('Tạm gián đoạn kết nối mạng hoặc máy chủ dự báo.');
    }
    var bodyJson = await response.json().catch(function () { return {}; });
    var detailObj = bodyJson.detail || {};
    if (!response.ok || bodyJson.status === 'unavailable' || detailObj.status === 'unavailable') {
      var errMsg = detailObj.message || (typeof bodyJson.detail === 'string' ? bodyJson.detail : '') || bodyJson.message || 'Chưa đủ dữ liệu khí tượng để đánh giá điểm này';
      throw new Error(errMsg);
    }
    return bodyJson;
  }

  function runPredict() {
    if (state.lat === null || state.lon === null) { return; }

    var currentMax = getVnDateStr(15);
    if (!state.date || state.date > currentMax) {
      renderSelection('');
      renderPointUnavailableWarning('Ngày chọn vượt quá giới hạn dự báo tối đa +15 ngày (' + currentMax + ').');
      return;
    }

    var token = ++predictToken;
    setControlsDisabled(true);
    clearMaxRadiusMarker();
    renderSelection('Đang phân tích dữ liệu tại điểm...');

    var coldTimer = setTimeout(function () {
      if (token === predictToken) {
        var slotEl = document.getElementById('ga-risk-slot');
        if (slotEl) {
          slotEl.textContent = 'Đang khởi động máy chủ dự báo và cập nhật dữ liệu thời tiết (có thể mất 20–40 giây)...';
        }
      }
    }, 2500);

    fetchPredictPoint({
      lat: state.lat,
      lon: state.lon,
      dateStr: state.date
    })
      .then(function (res) {
        clearTimeout(coldTimer);
        if (token !== predictToken) { return; }
        renderPredictionResult(res);
      })
      .catch(function (err) {
        clearTimeout(coldTimer);
        if (token !== predictToken) { return; }
        renderPointUnavailableWarning(err.message);
      })
      .finally(function () {
        if (token === predictToken) {
          setControlsDisabled(false);
        }
      });
  }

  function setPoint(lat, lon, label, shouldFit, zoomLevel) {
    if (!tinhBounds.contains([lat, lon])) {
      emptyMessage('Vị trí này nằm ngoài khu vực Lâm Đồng mà GEOALERT hỗ trợ.');
      return;
    }
    state.lat = Number(lat);
    state.lon = Number(lon);
    state.label = label || '';

    if (marker) { map.removeLayer(marker); }
    marker = L.marker([state.lat, state.lon], { icon: pinIcon }).addTo(map);

    drawCircle();
    if (zoomLevel) {
      map.flyTo([state.lat, state.lon], zoomLevel, { duration: 0.9 });
    } else if (shouldFit) {
      fitCircle();
    }
    runPredict();
  }

  window.runGeoAlertZoneSelect = function (lat, lon, zoom, label) {
    if (isPredicting) { return; }
    setPoint(Number(lat), Number(lon), label || 'Khu vực chọn nhanh', false, Number(zoom) || 15);
  };
  runGeoAlertZoneSelect = window.runGeoAlertZoneSelect;
  window.zoomToZone = window.runGeoAlertZoneSelect;
  zoomToZone = window.runGeoAlertZoneSelect;

  // --- YÊU CẦU 3: Kết nối bảng 12 mốc kiểm chứng ---
  window.runGeoAlertVerificationPoint = function (item) {
    if (!item || isPredicting) { return; }
    var targetDate = item.date || getVnDateStr(0);
    if (dateInput) {
      dateInput.value = targetDate;
    }
    state.date = targetDate;
    loadMapByDate(targetDate);
    setPoint(Number(item.lat), Number(item.lon), item.label, false, 15);
  };
  runGeoAlertVerificationPoint = window.runGeoAlertVerificationPoint;

  function clearPoint() {
    predictToken++;
    setControlsDisabled(false);
    clearMaxRadiusMarker();
    if (marker) { map.removeLayer(marker); marker = null; }
    if (circle) { map.removeLayer(circle); circle = null; }
    state.lat = null;
    state.lon = null;
    state.label = '';
    if (input) { input.value = ''; }
    emptyMessage('Bấm lên bản đồ, chọn chấm trọng điểm hoặc chọn mốc kiểm chứng để xem mức nguy cơ.');
  }

  // Nút định vị GPS hiện tại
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
      if (isPredicting) { return; }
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
          setPoint(lat, lon, 'Vị trí hiện tại của bạn', true, null);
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
    if (isPredicting) { return; }
    setPoint(e.latlng.lat, e.latlng.lng, '', false, null);
  });

  // Sự kiện chọn nút bán kính (#ga-radius-btns)
  radiusBtns.forEach(function (b) {
    b.addEventListener('click', function () {
      if (isPredicting) { return; }
      var r = parseInt(b.getAttribute('data-r'), 10);
      if (!r || r > MAX_RADIUS) { return; }
      radiusBtns.forEach(function (x) { x.classList.remove('is-active'); });
      b.classList.add('is-active');
      state.radius = r;
      if (state.lat !== null && state.lon !== null) {
        drawCircle();
        fitCircle();
        runPredict();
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
    if (!input || !list || isPredicting) { return; }
    var q = input.value.trim();
    list.innerHTML = '';
    if (!q) { return; }

    var coords = parseCoordinates(q);
    if (coords) {
      var coordLabel = 'Tọa độ: ' + coords.lat.toFixed(6) + ', ' + coords.lon.toFixed(6);
      setPoint(coords.lat, coords.lon, coordLabel, true, 15);
      return;
    }

    var url = 'https://photon.komoot.io/api/?q=' + encodeURIComponent(q)
            + '&bbox=107.30,11.15,108.85,12.30&limit=5';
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
            setPoint(geomCoords[1], geomCoords[0], label, true, null);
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

  // Tự động tải đồng thời Lớp 1 & Lớp 2 cho ngày hôm nay ngay khi mở web
  loadMapByDate(state.date);
});