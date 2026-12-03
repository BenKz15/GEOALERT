// Biến toàn cục kết nối bản đồ với các nút chọn vùng nhanh và điểm kiểm chứng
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

  var state = {
    lat: null,
    lon: null,
    label: '',
    date: todayStr
  };

  var marker = null;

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
    warnBox.style.cssText = 'padding:11px 13px;border-radius:9px;background:#fff7ed;border:1.5px solid #ea580c;color:#7c2d12;font-size:13px;line-height:1.45;';

    var titleEl = document.createElement('div');
    titleEl.style.cssText = 'font-weight:700;margin-bottom:3px;';
    titleEl.textContent = '⚠️ Chưa đủ dữ liệu khí tượng để đánh giá điểm này';

    var subEl = document.createElement('div');
    subEl.style.cssText = 'font-size:12px;color:#475569;';
    subEl.textContent = msg;

    warnBox.appendChild(titleEl);
    warnBox.appendChild(subEl);
    slot.appendChild(warnBox);
  }

  function renderPredictionResult(data) {
    var probText = formatPct(data.prob);
    var stdText  = (data.std !== undefined && data.std !== null) ? (' ± ' + formatPct(data.std)) : '';
    var probFull = probText + stdText;

    var tier      = data.tier || {};
    var tierLabel = tier.label || 'Đánh giá';
    var tierColor = tier.color || '#16a34a';
    var tierCode  = String(tier.code || '').toLowerCase();
    var isWater   = tierCode === 'water' || (Number(data.prob) === 0 && tierLabel.toLowerCase().indexOf('nước') !== -1);
    var badgeBg   = isWater ? '#0284c7' : tierColor;

    var inputs     = data.inputs || {};
    var slopeText  = (inputs.slope_eff_deg !== undefined && inputs.slope_eff_deg !== null) ? (formatNum(inputs.slope_eff_deg, 1) + '°') : '-';
    var r1Text     = (inputs.rain_1d_mm !== undefined && inputs.rain_1d_mm !== null) ? (formatNum(inputs.rain_1d_mm, 1) + ' mm') : '-';
    var r3Text     = (inputs.rain_3d_mm !== undefined && inputs.rain_3d_mm !== null) ? (formatNum(inputs.rain_3d_mm, 1) + ' mm') : '-';
    var r15Text    = (inputs.rain_15d_mm !== undefined && inputs.rain_15d_mm !== null) ? (formatNum(inputs.rain_15d_mm, 1) + ' mm') : '-';
    var smSatRaw   = inputs.sm_sat;
    var smSatText  = (smSatRaw !== undefined && smSatRaw !== null)
      ? (Number(smSatRaw) <= 1.0001 ? formatPct(smSatRaw) : (formatNum(smSatRaw, 1) + '%'))
      : '-';
    var sourceText = formatSourceMode(data.source_mode);

    // Hiển thị Popup trực tiếp tại điểm click trên bản đồ
    if (marker) {
      var popupHtml = [
        '<div style="font-size:13px;line-height:1.45;min-width:230px;">',
        '  <div style="font-weight:800;font-size:14px;color:' + escapeHtml(badgeBg) + ';margin-bottom:5px;">',
        '    ' + escapeHtml(tierLabel) + ' — ' + escapeHtml(probFull),
        '  </div>',
        '  <div><b>Độ dốc hiệu dụng:</b> ' + escapeHtml(slopeText) + '</div>',
        '  <div><b>Mưa 1d / 3d / 15d:</b> ' + escapeHtml(r1Text + ' / ' + r3Text + ' / ' + r15Text) + '</div>',
        '  <div><b>Độ bão hòa ẩm đất (SM_Sat):</b> ' + escapeHtml(smSatText) + '</div>',
        '  <div><b>Nguồn:</b> ' + escapeHtml(sourceText) + '</div>',
        '</div>'
      ].join('');
      marker.bindPopup(popupHtml).openPopup();
    }

    // Hiển thị chi tiết ở bảng cột bên phải
    var slot = document.getElementById('ga-risk-slot');
    if (!slot) { return; }
    slot.innerHTML = '';
    slot.className = 'ga-risk';

    var head = document.createElement('div');
    head.style.cssText = 'padding:10px 12px;border-radius:9px;color:#ffffff;font-weight:800;font-size:14px;display:flex;justify-content:space-between;align-items:center;gap:8px;background:' + badgeBg + ';';
    head.appendChild(makeDiv('', tierLabel + (data.is_priority_hotspot ? ' ★' : '')));
    head.appendChild(makeDiv('', probFull));
    slot.appendChild(head);

    if (data.is_priority_hotspot) {
      var hotNote = document.createElement('div');
      hotNote.style.cssText = 'margin-top:7px;padding:6px 10px;border-radius:7px;background:#fef2f2;border:1px solid #fecaca;color:#8f0d14;font-size:12px;font-weight:700;';
      hotNote.textContent = '★ Thuộc vùng Lõi / Điểm nóng ưu tiên cảnh báo';
      slot.appendChild(hotNote);
    }

    var recText = data.recommendation || data.message;
    if (recText) {
      slot.appendChild(makeDiv('ga-rec-box', recText));
    }

    var physBox = document.createElement('div');
    physBox.className = 'ga-phys-box';
    physBox.innerHTML = [
      '<div class="ga-phys-title">Thông số vật lý tại điểm (30m)</div>',
      '<div class="ga-phys-grid">',
      '  <div class="ga-phys-item"><span class="ga-phys-label">Độ dốc hiệu dụng</span><span class="ga-phys-val">' + escapeHtml(slopeText) + '</span></div>',
      '  <div class="ga-phys-item"><span class="ga-phys-label">Bão hòa ẩm đất (SM_Sat)</span><span class="ga-phys-val">' + escapeHtml(smSatText) + '</span></div>',
      '  <div class="ga-phys-item"><span class="ga-phys-label">Mưa 1 ngày / 3 ngày</span><span class="ga-phys-val">' + escapeHtml(r1Text + ' / ' + r3Text) + '</span></div>',
      '  <div class="ga-phys-item"><span class="ga-phys-label">Mưa tích lũy 15 ngày</span><span class="ga-phys-val">' + escapeHtml(r15Text) + '</span></div>',
      '</div>'
    ].join('');
    slot.appendChild(physBox);

    slot.appendChild(row('Nguồn dữ liệu', sourceText));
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

  function setPoint(lat, lon, label, zoomLevel) {
    if (!tinhBounds.contains([lat, lon])) {
      emptyMessage('Vị trí này nằm ngoài khu vực Lâm Đồng mà GEOALERT hỗ trợ.');
      return;
    }
    state.lat = Number(lat);
    state.lon = Number(lon);
    state.label = label || '';

    if (marker) { map.removeLayer(marker); }
    marker = L.marker([state.lat, state.lon], { icon: pinIcon }).addTo(map);

    if (zoomLevel) {
      map.flyTo([state.lat, state.lon], zoomLevel, { duration: 0.9 });
    }
    runPredict();
  }

  window.runGeoAlertZoneSelect = function (lat, lon, zoom, label) {
    if (isPredicting) { return; }
    setPoint(Number(lat), Number(lon), label || 'Khu vực chọn nhanh', Number(zoom) || 15);
  };
  runGeoAlertZoneSelect = window.runGeoAlertZoneSelect;
  window.zoomToZone = window.runGeoAlertZoneSelect;
  zoomToZone = window.runGeoAlertZoneSelect;

  window.runGeoAlertVerificationPoint = function (item) {
    if (!item || isPredicting) { return; }
    var targetDate = item.date || getVnDateStr(0);
    if (dateInput) {
      dateInput.value = targetDate;
    }
    state.date = targetDate;
    loadMapByDate(targetDate);
    setPoint(Number(item.lat), Number(item.lon), item.label, 15);
  };
  runGeoAlertVerificationPoint = window.runGeoAlertVerificationPoint;

  function clearPoint() {
    predictToken++;
    setControlsDisabled(false);
    if (marker) { map.removeLayer(marker); marker = null; }
    state.lat = null;
    state.lon = null;
    state.label = '';
    if (input) { input.value = ''; }
    emptyMessage('Bấm lên bản đồ hoặc tìm địa điểm/tọa độ để xem xác suất sạt lở (± độ bất định) và thông số vật lý.');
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
          setPoint(lat, lon, 'Vị trí hiện tại của bạn', 15);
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
    setPoint(e.latlng.lat, e.latlng.lng, '', null);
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
      setPoint(coords.lat, coords.lon, coordLabel, 15);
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
            setPoint(geomCoords[1], geomCoords[0], label, 15);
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