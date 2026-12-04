document.addEventListener('DOMContentLoaded', function () {
  var mapEl = document.getElementById('gar-map');
  if (!mapEl || typeof L === 'undefined') { return; }

  var API_BASE = 'https://geoalert-api.onrender.com';
  var OSRM_BASE = 'https://router.project-osrm.org/route/v1/driving';
  var DANGER_THRESHOLD = 85; // Ngưỡng Nguy cơ cao / Lõi ưu tiên theo chuẩn V9.5e (>= 85%)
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

  var routeLayerGroup = L.layerGroup().addTo(map);
  var hazardLayerGroup = L.layerGroup().addTo(map);
  var endpointLayerGroup = L.layerGroup().addTo(map);

  var state = {
    start: null,
    end: null,
    activeInput: 'start',
    isBusy: false,
    routes: [],
    activeRouteIdx: 0,
    compareMode: false,
    selectedHazardIdx: 0
  };

  var suggestTimer = null;

  function getVnTodayStr() {
    var vnNow = new Date(Date.now() + 7 * 3600 * 1000);
    return vnNow.toISOString().slice(0, 10);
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

  // BƯỚC 1 - SỬA LỖI NÚT XÓA: Cho phép hủy quá trình ngay lập tức
  clearBtn.addEventListener('click', function () {
    state.isBusy = false; 
    state.start = null;
    state.end = null;
    state.routes = [];
    state.activeRouteIdx = 0;
    state.compareMode = false;
    startInput.value = '';
    endInput.value = '';
    closeSuggest();
    routeLayerGroup.clearLayers();
    hazardLayerGroup.clearLayers();
    endpointLayerGroup.clearLayers();
    infoCard.classList.remove('is-open');
    infoCard.innerHTML = '';
    goBtn.disabled = false; // Bật lại nút Go
  });

  function showLoadingPanel(msg) {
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

  // Lấy mẫu tọa độ CHỈ DỌC THEO tuyến đường vừa chọn (nằm trong địa phận tỉnh Lâm Đồng)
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

    var count = Math.min(maxSamples, Math.max(4, Math.ceil(total / 2500)));
    var sampled = [];
    for (var s = 0; s <= count; s++) {
      var target = (total * s) / count;
      var idx = 0;
      while (idx < dists.length - 1 && dists[idx + 1] < target) { idx++; }
      var pt = coords[idx];
      if (LAM_DONG_BOUNDS.contains(pt)) {
        sampled.push([Number(pt[0].toFixed(5)), Number(pt[1].toFixed(5))]);
      }
    }
    return sampled;
  }

  // Giải thích ngắn gọn, dễ hiểu từ các thông số vật lý V9.5e (inputs)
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

  // Quét dự báo sạt lở CHỈ trên tuyến đường đã chọn bằng API V9.5e: POST /api/predict-point (ngày hiện tại)
  async function scanHazardsOnRoute(coords, onProgress) {
    var sampled = samplePointsAlongRoute(coords, 10);
    if (!sampled.length) { return []; }

    var todayStr = getVnTodayStr();
    var found = [];

    for (var i = 0; i < sampled.length; i++) {
      if (!state.isBusy) break; // BƯỚC 1: Ngưng loop nếu người dùng đã Xóa
      if (typeof onProgress === 'function') { onProgress(i + 1, sampled.length); }
      var pt = sampled[i];
      try {
        var res = await fetch(API_BASE + '/api/predict-point', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            lat: pt[0],
            lon: pt[1],
            date: todayStr
          })
        });
        if (!res.ok) { continue; }
        var data = await res.json();
        if (data.status === 'unavailable' || (data.detail && data.detail.status === 'unavailable')) { continue; }

        var rawProb = Number(data.prob);
        if (Number.isNaN(rawProb)) { continue; }
        var probPct = rawProb <= 1.0001 ? rawProb * 100 : rawProb;

        var rawStd = Number(data.std);
        var stdPct = (!Number.isNaN(rawStd)) ? (rawStd <= 1.0001 ? rawStd * 100 : rawStd) : null;
        var isPriority = Boolean(data.is_priority_hotspot) || probPct >= 91;

        if (probPct >= DANGER_THRESHOLD || isPriority) {
          var tierObj = data.tier || {};
          found.push({
            lat: pt[0],
            lon: pt[1],
            probPct: probPct,
            stdPct: stdPct,
            isPriority: isPriority,
            levelText: tierObj.label || (isPriority ? 'Điểm nóng ưu tiên' : 'Nguy cơ cao'),
            whySimple: buildSimpleWhyV95e(data.inputs),
            factors: buildPhysFactorsList(data.inputs),
            recommendation: buildRecommendation(probPct, isPriority)
          });
        }
      } catch (err) {
        // Bỏ qua nhẹ nhàng nếu 1 điểm gián đoạn kết nối
      }
    }

    // Gom cụm các điểm cảnh báo sát nhau (< 600m) để giữ lại điểm đỉnh đại diện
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

  function renderMapRoutes() {
    routeLayerGroup.clearLayers();
    hazardLayerGroup.clearLayers();

    if (!state.routes.length) { return; }

    state.routes.forEach(function (rt, idx) {
      if (idx === state.activeRouteIdx) { return; }
      L.polyline(rt.coords, { color: '#64748b', weight: 7, opacity: 0.55 }).addTo(routeLayerGroup);
      var altLine = L.polyline(rt.coords, { color: '#93c5fd', weight: 4.5, opacity: 0.9 }).addTo(routeLayerGroup);
      altLine.on('click', function () {
        state.activeRouteIdx = idx;
        renderMapRoutes();
        if (state.compareMode) { renderComparePanel(); }
      });

      var midAlt = rt.coords[Math.floor(rt.coords.length * 0.4)];
      
      // BƯỚC 1: Cấu hình lại giao diện icon của tuyến đường thay thế (để không bị lệch và tự co giãn)
      var altPill = L.divIcon({
        className: '',
        html: '<div class="gar-route-pill is-alt" style="display:flex; flex-direction:column; align-items:center; background:#f8fafc; border:2px solid #93c5fd; border-radius:8px; padding:4px 8px; font-family:sans-serif; white-space:nowrap; color:#1e40af; font-weight:700; font-size:13px; box-shadow:0 2px 4px rgba(0,0,0,0.15); cursor:pointer;">' +
              '<div style="display:flex; align-items:center; gap:4px;"><span>🚗</span> <span>' + formatDuration(rt.durationS) + '</span></div>' +
              '<small style="font-weight:500; color:#64748b; font-size:11.5px; margin-top:1px;">' + formatDistance(rt.distanceM) + '</small>' +
              '</div>',
        iconSize: null,
        iconAnchor: [45, 20]
      });
      
      L.marker(midAlt, { icon: altPill }).on('click', function () {
        state.activeRouteIdx = idx;
        renderMapRoutes();
        if (state.compareMode) { renderComparePanel(); }
      }).addTo(routeLayerGroup);
    });

    var active = state.routes[state.activeRouteIdx];
    L.polyline(active.coords, { color: '#1738b5', weight: 9, opacity: 0.92, lineJoin: 'round' }).addTo(routeLayerGroup);
    var mainLine = L.polyline(active.coords, { color: '#3b5bff', weight: 5.5, opacity: 1, lineJoin: 'round' }).addTo(routeLayerGroup);

    var midPt = active.coords[Math.floor(active.coords.length * 0.55)];
    
    // BƯỚC 1: Cấu hình lại giao diện icon của tuyến đường chính (không ép cứng iconSize)
    var mainPill = L.divIcon({
      className: '',
      html: '<div class="gar-route-pill" style="display:flex; flex-direction:column; align-items:center; background:#ffffff; border:2px solid #2563eb; border-radius:8px; padding:4px 8px; font-family:sans-serif; white-space:nowrap; color:#1e3a8a; font-weight:800; font-size:13.5px; box-shadow:0 3px 6px rgba(0,0,0,0.25);">' +
            '<div style="display:flex; align-items:center; gap:4px;"><span>🚗</span> <span>' + formatDuration(active.durationS) + '</span></div>' +
            '<small style="font-weight:600; color:#475569; font-size:12px; margin-top:1px;">' + formatDistance(active.distanceM) + '</small>' +
            '</div>',
      iconSize: null,
      iconAnchor: [50, 22]
    });
    
    L.marker(midPt, { icon: mainPill, interactive: false }).addTo(routeLayerGroup);

    (active.hazards || []).forEach(function (h, hIdx) {
      var triColor = h.isPriority ? '#8f0d14' : '#dc2626';
      var iconHtml = '<div class="gar-tri-wrap">'
        + '<div class="gar-pulse-ring"></div>'
        + '<svg viewBox="0 0 28 26" width="28" height="28" style="position:relative;z-index:2;filter:drop-shadow(0 2px 3px rgba(0,0,0,0.45));" xmlns="http://www.w3.org/2000/svg">'
        + '  <path d="M14 2 L26 24 L2 24 Z" fill="' + triColor + '" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/>'
        + '  <rect x="12.8" y="9.5" width="2.4" height="7" rx="1" fill="#ffffff"/>'
        + '  <circle cx="14" cy="19.5" r="1.4" fill="#ffffff"/>'
        + '</svg>'
        + '</div>';

      var triIcon = L.divIcon({
        className: '',
        html: iconHtml,
        iconSize: [28, 28],
        iconAnchor: [14, 24]
      });

      var m = L.marker([h.lat, h.lon], { icon: triIcon });
      m.bindTooltip(h.levelText + ' (' + formatHazardProb(h) + ') — Bấm để xem chi tiết', { direction: 'top' });
      m.on('click', function (ev) {
        L.DomEvent.stopPropagation(ev);
        state.selectedHazardIdx = hIdx;
        if (state.compareMode) {
          renderComparePanel();
        } else {
          renderHazardDetailPanel(active, hIdx);
        }
      });
      m.addTo(hazardLayerGroup);
    });

    map.fitBounds(mainLine.getBounds(), { paddingTopLeft: [410, 40], paddingBottomRight: [40, 40], maxZoom: 15 });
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
      '</div>'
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
      '</div>',
      '<div class="gar-decision-row">',
      '  <button type="button" class="gar-btn-continue" id="gar-btn-continue">Tiếp tục đi</button>',
      '  <button type="button" class="gar-btn-reroute" id="gar-btn-reroute">Đổi tuyến đường</button>',
      '</div>'
    ].join('');

    infoCard.classList.add('is-open');
    bindCloseBtn();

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
          '<p style="margin:0;font-size:12.5px;color:#475569;line-height:1.45;">Bấm vào bất kỳ icon tam giác cảnh báo nào trên bản đồ để mở lại chi tiết hoặc đổi tuyến đường.</p>'
        ].join('');
        bindCloseBtn();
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

    if (!r2) {
      var h1 = r1.hazards[0];
      infoCard.innerHTML = [
        '<div class="gar-info-head">',
        '  <div>',
        '    <span class="gar-badge is-priority">CÂN NHẮC HOÃN CHUYẾN ĐI</span>',
        '    <div style="font-weight:800;font-size:14px;color:#0f172a;margin-top:5px;">Không có tuyến tránh khả dụng</div>',
        '  </div>',
        '  <button type="button" class="gar-close-panel" id="gar-close-info" title="Đóng">✕</button>',
        '</div>',
        buildOutOfProvinceNoticeHtml(r1.hasOutOfProvince),
        '<div class="gar-rec-box">Khu vực này hiện chỉ có tuyến đường chính đang ghi nhận cảnh báo sạt lở (' + formatHazardProb(h1) + '). Khuyến cáo cân nhắc tạm hoãn chuyến đi cho tới khi thời tiết ổn định.</div>',
        '<div class="gar-why-box"><div class="gar-why-title">Vì sao có cảnh báo?</div><p class="gar-why-text">' + escapeHtml(h1.whySimple) + '</p></div>',
        '<div class="gar-decision-row">',
        '  <button type="button" class="gar-btn-continue" id="gar-keep-only">Vẫn tiếp tục đi</button>',
        '  <button type="button" class="gar-btn-reroute" id="gar-postpone" style="background:#b91028;">Hoãn chuyến đi</button>',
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

    var h1Top = r1.hazards[0];
    var h2Top = r2.hazards[0];
    var anyOutOfProvince = Boolean(r1.hasOutOfProvince || r2.hasOutOfProvince);

    infoCard.innerHTML = [
      '<div class="gar-info-head">',
      '  <div>',
      '    <span class="gar-badge is-priority">CẢ 2 TUYẾN ĐỀU CÓ CẢNH BÁO</span>',
      '    <div style="font-weight:800;font-size:14px;color:#0f172a;margin-top:5px;">So sánh tuyến đường hoặc cân nhắc hoãn chuyến đi</div>',
      '  </div>',
      '  <button type="button" class="gar-close-panel" id="gar-close-info" title="Đóng">✕</button>',
      '</div>',
      buildOutOfProvinceNoticeHtml(anyOutOfProvince),
      '<div class="gar-rec-box">Tuyến ngắn nhất và tuyến thay thế đều đi qua khu vực có cảnh báo sạt lở. Bạn nên cân nhắc hoãn chuyến đi, hoặc đối chiếu thông tin hai tuyến bên dưới trước khi quyết định.</div>',
      '<div class="gar-compare-grid">',
      '  <div class="gar-compare-col' + (state.activeRouteIdx === 0 ? ' is-selected' : '') + '" data-ridx="0">',
      '    <div class="gar-compare-title">Tuyến 1 (Ngắn nhất)</div>',
      '    <div><strong>' + formatDistance(r1.distanceM) + '</strong> · ' + formatDuration(r1.durationS) + '</div>',
      '    <div><span class="gar-badge ' + (h1Top.isPriority ? 'is-priority' : 'is-high') + '">' + escapeHtml(h1Top.levelText) + ' · ' + escapeHtml(formatHazardProb(h1Top)) + '</span></div>',
      '    <div style="font-size:11.5px;color:#64748b;">Số điểm cảnh báo: <strong>' + r1.hazards.length + '</strong></div>',
      '    <div class="gar-compare-why"><strong>Vì sao:</strong> ' + escapeHtml(h1Top.whySimple) + '</div>',
      '  </div>',
      '  <div class="gar-compare-col' + (state.activeRouteIdx === 1 ? ' is-selected' : '') + '" data-ridx="1">',
      '    <div class="gar-compare-title">Tuyến 2 (Thay thế)</div>',
      '    <div><strong>' + formatDistance(r2.distanceM) + '</strong> · ' + formatDuration(r2.durationS) + '</div>',
      '    <div><span class="gar-badge ' + (h2Top.isPriority ? 'is-priority' : 'is-high') + '">' + escapeHtml(h2Top.levelText) + ' · ' + escapeHtml(formatHazardProb(h2Top)) + '</span></div>',
      '    <div style="font-size:11.5px;color:#64748b;">Số điểm cảnh báo: <strong>' + r2.hazards.length + '</strong></div>',
      '    <div class="gar-compare-why"><strong>Vì sao:</strong> ' + escapeHtml(h2Top.whySimple) + '</div>',
      '  </div>',
      '</div>',
      '<div class="gar-decision-row">',
      '  <button type="button" class="gar-btn-continue" id="gar-pick-r1">Chọn Tuyến 1</button>',
      '  <button type="button" class="gar-btn-reroute" id="gar-pick-r2">Chọn Tuyến 2</button>',
      '</div>'
    ].join('');

    infoCard.classList.add('is-open');
    bindCloseBtn();

    infoCard.querySelectorAll('.gar-compare-col').forEach(function (col) {
      col.addEventListener('click', function () {
        state.activeRouteIdx = parseInt(col.getAttribute('data-ridx'), 10);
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
    state.isBusy = true;
    goBtn.disabled = true;
    showLoadingPanel('Đang tìm tuyến đường tránh vùng cảnh báo sạt lở...');

    try {
      var primary = state.routes[0];
      var detour = await findAlternativeDetour(primary);
      if (!detour) {
        state.compareMode = true;
        renderComparePanel();
        return;
      }

      showLoadingPanel('Đang kiểm tra nguy cơ sạt lở dọc tuyến đường thay thế...');
      var detourHazards = await scanHazardsOnRoute(detour.coords, function (done, total) {
        if (!state.isBusy) return;
        showLoadingPanel('Đang quét tuyến thay thế (' + done + '/' + total + ' điểm)...');
      });
      if (!state.isBusy) return;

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
        state.activeRouteIdx = 1;
        state.compareMode = true;
        renderMapRoutes();
        renderComparePanel();
      }
    } finally {
      state.isBusy = false;
      goBtn.disabled = false;
    }
  }

  async function startRouteSearch() {
    if (state.isBusy) { return; }
    closeSuggest();

    if (!state.start && startInput.value.trim()) {
      try {
        var sList = await fetchGeocode(startInput.value.trim());
        if (sList.length) { setEndpoint('start', sList[0].lat, sList[0].lon, sList[0].label); }
      } catch (e) {}
    }
    if (!state.end && endInput.value.trim()) {
      try {
        var eList = await fetchGeocode(endInput.value.trim());
        if (eList.length) { setEndpoint('end', eList[0].lat, eList[0].lon, eList[0].label); }
      } catch (e) {}
    }

    if (!state.start || !state.end) {
      infoCard.innerHTML = '<p style="margin:0;font-size:13px;color:#b45309;font-weight:600;">Vui lòng nhập hoặc bấm trên bản đồ để chọn đủ cả Điểm đi và Điểm đến.</p>';
      infoCard.classList.add('is-open');
      return;
    }

    state.isBusy = true;
    goBtn.disabled = true;
    state.compareMode = false;
    showLoadingPanel('Đang tìm tuyến đường ngắn nhất...');

    try {
      var osrmRoutes = await fetchOsrmRoutes([state.start, state.end]);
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

      showLoadingPanel('Đang quét dự báo sạt lở dọc tuyến đường đã chọn...');
      
      // BƯỚC 1: Ngưng quét và hiển thị nếu trạng thái isBusy đã bị hủy do bấm Xóa
      primaryRoute.hazards = await scanHazardsOnRoute(primaryRoute.coords, function (done, total) {
        if (!state.isBusy) return;
        showLoadingPanel('Đang quét dự báo sạt lở dọc tuyến (' + done + '/' + total + ' điểm)...');
      });
      if (!state.isBusy) return;

      renderMapRoutes();
      if (primaryRoute.hazards.length > 0) {
        state.selectedHazardIdx = 0;
        renderHazardDetailPanel(primaryRoute, 0);
      } else {
        renderSafePanel(primaryRoute, false);
      }
    } catch (err) {
      infoCard.innerHTML = '<p style="margin:0;font-size:13px;color:#334155;">' + escapeHtml(err.message || 'Không thể tải tuyến đường lúc này.') + '</p>';
      infoCard.classList.add('is-open');
    } finally {
      state.isBusy = false;
      goBtn.disabled = false;
    }
  }

  goBtn.addEventListener('click', startRouteSearch);
  startInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); startRouteSearch(); } });
  endInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); startRouteSearch(); } });
});