const MANIFEST_URL = "./json/manifest.json";
const JSON_BASE_URL = "./json/";
const SITE_FILES_URL = "./json/site_files.json";
const PROBE_RE = /(\.php|\.asp|\.aspx|\.jsp|\.cgi|\.env|\.git|\.svn|\.bak|\.sql|\.zip|\.tar|\.gz|wp-login|xmlrpc|phpmyadmin|adminer|actuator|wlwmanifest|sitemap\.txt|sitemap\.xml\.gz|llms\.txt|ai\.txt)/i;
const STATIC_RE = /\.(png|jpe?g|gif|webp|svg|ico|css|js|mjs|woff2?|ttf|map|json|xml|txt)$/i;
const HTML_RE = /(\.html?(\?.*)?$|\/$)/i;
const PIE_COLORS = ["#5cd698", "#4da3ff", "#f5b942", "#ff6b6b", "#a78bfa", "#38bdf8", "#f472b6", "#34d399", "#fb923c", "#94a3b8"];

let manifestItems = [];
let jsonCache = new Map();
let existingFilesSet = new Set();
let selectedFile = "";
let currentData = null;
let relSelection = null;
let statusFilter = "all";
let kindFilter = "all";

let wordFilterMode = "exclude";
let excludeRules = [];
let includeWords = [];

const esc = (s) => String(s ?? "")
  .replace(/&/g, "&amp;")
  .replace(/</g, "&lt;")
  .replace(/>/g, "&gt;")
  .replace(/"/g, "&quot;");

function normalizeLookupPath(u) {
  const raw = String(u || "").split("?")[0].trim().toLowerCase();
  if (!raw) return "";
  return raw.startsWith("/") ? raw : `/${raw}`;
}

function parseExceptionUri(rawUri) {
  const s = String(rawUri || "");
  if (s.startsWith("[EXCEPTION_PAYLOAD] ")) {
    return {
      uri: s.slice("[EXCEPTION_PAYLOAD] ".length),
      badgeText: "例外ペイロード",
      badgeClass: "exc-badge payload",
    };
  }
  if (s.startsWith("[MALFORMED_ROW] ")) {
    return {
      uri: s.slice("[MALFORMED_ROW] ".length),
      badgeText: "変形行",
      badgeClass: "exc-badge",
    };
  }
  return {
    uri: s,
    badgeText: "",
    badgeClass: "",
  };
}

function formatUriHtml(rawUri, opts = {}) {
  const parsed = parseExceptionUri(rawUri);
  const displayUri = parsed.uri || "(empty)";
  const excHtml = parsed.badgeText
    ? `<span class="${parsed.badgeClass}">${esc(parsed.badgeText)}</span>`
    : "";
  const probeHtml = (opts.markProbe && isProbeUri(parsed.uri))
    ? `<span class="probe-tag">探索/非存在系</span>`
    : "";
  return `${esc(displayUri)}${excHtml}${probeHtml}`;
}

function isExistingFile(u) {
  if (!existingFilesSet.size) return false;
  const p = normalizeLookupPath(u);
  if (!p) return false;
  if (existingFilesSet.has(p)) return true;
  if (p.endsWith("/") && existingFilesSet.has(`${p}index.html`)) return true;
  return false;
}

const isProbeUri = (u) => {
  const p = normalizeLookupPath(u);
  if (!p) return false;
  if (existingFilesSet.size > 0) {
    return !isExistingFile(p);
  }
  return PROBE_RE.test(String(u || ""));
};

const TYPE_LABELS = {
  ip: "IP",
  browser: "Client/Browser",
  os: "OS",
  status: "Status",
  uri: "URI",
  word: "除外",
};

function withBust(url, bust = false) {
  if (!bust) return url;
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}t=${Date.now()}`;
}

async function loadSiteFiles(bust = false) {
  if (location.protocol === "file:") return;
  try {
    const res = await fetch(withBust(SITE_FILES_URL, bust), {
      cache: bust ? "reload" : "no-store",
    });
    if (!res.ok) return;
    const data = await res.json();
    const list = Array.isArray(data.files) ? data.files : [];
    existingFilesSet = new Set(list.map((f) => normalizeLookupPath(f)).filter(Boolean));
  } catch (_) {}
}

function makeRuleId(type, value) {
  return `${type}:${String(value ?? "").trim().toLowerCase()}`;
}

function isRuleActive(type, value) {
  if (wordFilterMode !== "exclude") return false;
  const id = makeRuleId(type, value);
  return excludeRules.some((r) => r.id === id);
}

function toggleExcludeRule(type, rawValue, opts = {}) {
  const value = String(rawValue ?? "").trim();
  if (!value) return;
  if (wordFilterMode !== "exclude") {
    setWordFilterMode("exclude", { skipRender: true });
  }
  const id = makeRuleId(type, value);
  const idx = excludeRules.findIndex((r) => r.id === id);
  if (idx >= 0) {
    excludeRules.splice(idx, 1);
  } else {
    const defaultCascade = (type === "ip" || type === "browser" || type === "os");
    excludeRules.push({
      id,
      type,
      value,
      cascadeIp: opts.cascadeIp ?? defaultCascade,
    });
  }
  renderDetail();
}

function removeExcludeRuleById(id) {
  excludeRules = excludeRules.filter((r) => r.id !== id);
  renderDetail();
}

function addIncludeWord(rawValue) {
  const value = String(rawValue ?? "").trim();
  if (!value) return;
  const low = value.toLowerCase();
  if (!includeWords.some((w) => w.toLowerCase() === low)) {
    includeWords.push(value);
  }
  renderDetail();
}

function removeIncludeWord(targetWord) {
  const low = String(targetWord ?? "").toLowerCase();
  includeWords = includeWords.filter((w) => w.toLowerCase() !== low);
  renderDetail();
}

function syncWordModeUi() {
  const inp = document.getElementById("excludeWordInput");
  document.querySelectorAll("#wordModeGroup .chip-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-word-mode") === wordFilterMode);
  });
  if (inp) {
    inp.placeholder = wordFilterMode === "include"
      ? "例: 192.168.0., help.html, .zip..."
      : "例: Hetrix, UptimeRobot, .php...";
  }
}

function setWordFilterMode(nextMode, opts = {}) {
  if (nextMode !== "exclude" && nextMode !== "include") return;
  const changed = wordFilterMode !== nextMode;
  wordFilterMode = nextMode;
  if (changed) {
    excludeRules = [];
    includeWords = [];
    const inp = document.getElementById("excludeWordInput");
    if (inp) inp.value = "";
  }
  syncWordModeUi();
  if (!opts.skipRender) {
    renderDetail();
  }
}

function getRecordIp(rec) {
  return String(rec["c-ip"] ?? rec.c_ip ?? rec.ip ?? "").trim();
}

function getRecordUri(rec) {
  return String(rec["cs-uri-stem"] ?? rec.cs_uri_stem ?? rec.uri ?? "").trim();
}

function getRecordStatus(rec) {
  return String(rec["sc-status"] ?? rec.sc_status ?? rec.status ?? "").trim();
}

function getVisits(d) {
  if (Array.isArray(d.visits) && d.visits.length) return d.visits;
  return d.anomalies || [];
}

function matchesIncludeWords(recOrText, visitorIps = {}) {
  if (wordFilterMode !== "include" || !includeWords.length) return true;
  let hay = "";
  if (typeof recOrText === "string") {
    hay = recOrText.toLowerCase();
  } else {
    const ip = getRecordIp(recOrText);
    const uri = parseExceptionUri(getRecordUri(recOrText)).uri;
    const status = getRecordStatus(recOrText);
    const osVal = String(recOrText.os ?? visitorIps[ip]?.os ?? "");
    const brVal = String(recOrText.browser ?? visitorIps[ip]?.browser ?? "");
    const uaVal = String(recOrText.ua ?? visitorIps[ip]?.ua ?? "");
    hay = `${ip} ${uri} ${status} ${osVal} ${brVal} ${uaVal}`.toLowerCase();
  }
  return includeWords.some((w) => hay.includes(w.toLowerCase()));
}

function buildExclusionContext(d) {
  const excludedIps = new Set();
  if (!d || wordFilterMode !== "exclude" || !excludeRules.length) {
    return { excludedIps, isExcludedRecord: () => false };
  }

  const rawVisits = getVisits(d);
  const rawAnom = d.anomalies || [];
  const visitorIps = d.visitor_ips || {};

  for (const [ipKey, prof] of Object.entries(visitorIps)) {
    const ip = String(ipKey || "").trim();
    if (!ip) continue;
    const pOs = String(prof?.os ?? "").toLowerCase();
    const pBr = String(prof?.browser ?? "").toLowerCase();
    const pUa = String(prof?.ua ?? "").toLowerCase();
    for (const r of excludeRules) {
      if (!r.cascadeIp) continue;
      const target = r.value.toLowerCase();
      if (r.type === "browser" && (pBr === target || pBr.includes(target) || pUa.includes(target))) {
        excludedIps.add(ip);
      } else if (r.type === "os" && (pOs === target || pOs.includes(target))) {
        excludedIps.add(ip);
      } else if (r.type === "ip" && ip.toLowerCase() === target) {
        excludedIps.add(ip);
      }
    }
  }

  const matchSingleRule = (rec, r) => {
    const ip = getRecordIp(rec);
    const uri = getRecordUri(rec).toLowerCase();
    const status = getRecordStatus(rec).toLowerCase();
    const osVal = String(rec.os ?? visitorIps[ip]?.os ?? "").toLowerCase();
    const brVal = String(rec.browser ?? visitorIps[ip]?.browser ?? "").toLowerCase();
    const uaVal = String(rec.ua ?? visitorIps[ip]?.ua ?? "").toLowerCase();
    const target = r.value.toLowerCase();

    if (r.type === "ip") {
      return ip.toLowerCase() === target;
    }
    if (r.type === "browser") {
      return brVal === target || brVal.includes(target) || uaVal.includes(target);
    }
    if (r.type === "os") {
      return osVal === target || osVal.includes(target);
    }
    if (r.type === "status") {
      const norm = target.replace(/^status\s+/i, "");
      if (norm.endsWith("xx") && status.startsWith(norm[0])) return true;
      return status === norm || `status ${status}` === target;
    }
    if (r.type === "uri") {
      return uri.includes(target);
    }
    const hay = `${ip} ${uri} ${status} ${osVal} ${brVal} ${uaVal}`;
    return hay.includes(target);
  };

  const directMatch = (rec) => {
    for (const r of excludeRules) {
      if (matchSingleRule(rec, r)) {
        const ip = getRecordIp(rec);
        if (r.cascadeIp && ip) excludedIps.add(ip);
        return true;
      }
    }
    return false;
  };

  for (const v of rawVisits) directMatch(v);
  for (const a of rawAnom) directMatch(a);

  const isExcludedRecord = (rec) => {
    const ip = getRecordIp(rec);
    if (ip && excludedIps.has(ip)) return true;
    return directMatch(rec);
  };

  return { excludedIps, isExcludedRecord };
}

function renderExcludeTags() {
  const strip = document.getElementById("excludeTagStrip");

  if (wordFilterMode === "include") {
    if (!includeWords.length) {
      strip.innerHTML = `<span class="status-note">絞り込みワードなし（例: 192.168.0. / help.html / .zip を追加すると一致する項目のみ表示します）</span>`;
      return;
    }
    const tagsHtml = includeWords.map((w) => `
      <span class="sophos-tag is-cascade" title="絞り込みワード: ${esc(w)}">
        <span class="tag-prefix">抽出 :</span>
        <span>${esc(w)}</span>
        <button
          type="button"
          class="tag-remove"
          title="${esc(w)} を絞り込み条件から削除"
          aria-label="${esc(w)} を絞り込み条件から削除"
          data-remove-include="${esc(w)}"
        >×</button>
      </span>
    `).join("");

    strip.innerHTML = `${tagsHtml}<button type="button" id="btnClearAllExcludeTags" class="clear-all-x" title="絞り込みワードをすべて削除">× 全削除</button>`;

    strip.querySelectorAll(".tag-remove[data-remove-include]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const word = btn.getAttribute("data-remove-include");
        if (word) removeIncludeWord(word);
      });
    });

    const clearAllBtn = document.getElementById("btnClearAllExcludeTags");
    if (clearAllBtn) {
      clearAllBtn.addEventListener("click", () => {
        includeWords = [];
        renderDetail();
      });
    }
    return;
  }

  if (!excludeRules.length) {
    strip.innerHTML = `<span class="status-note">除外タグなし（各表やグラフの「除外」から追加すると関連IPも含めて一括除外され、×で解除できます）</span>`;
    return;
  }

  const tagsHtml = excludeRules.map((r) => {
    const prefix = TYPE_LABELS[r.type] || "除外";
    const cascadeBadge = r.cascadeIp ? " [IP連動]" : "";
    return `
      <span class="sophos-tag${r.cascadeIp ? " is-cascade" : ""}" title="${esc(prefix)}: ${esc(r.value)}${esc(cascadeBadge)}">
        <span class="tag-prefix">${esc(prefix)} :</span>
        <span>${esc(r.value)}</span>
        <button
          type="button"
          class="tag-remove"
          title="${esc(r.value)} を除外条件から削除"
          aria-label="${esc(r.value)} を除外条件から削除"
          data-remove-id="${esc(r.id)}"
        >×</button>
      </span>
    `;
  }).join("");

  strip.innerHTML = `${tagsHtml}<button type="button" id="btnClearAllExcludeTags" class="clear-all-x" title="除外タグをすべて削除">× 全削除</button>`;

  strip.querySelectorAll(".tag-remove[data-remove-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const rid = btn.getAttribute("data-remove-id");
      if (rid) removeExcludeRuleById(rid);
    });
  });

  const clearAllBtn = document.getElementById("btnClearAllExcludeTags");
  if (clearAllBtn) {
    clearAllBtn.addEventListener("click", () => {
      excludeRules = [];
      renderDetail();
    });
  }
}

function addWordFromInput() {
  const inp = document.getElementById("excludeWordInput");
  const raw = inp.value.trim();
  if (!raw) return;
  inp.value = "";
  if (wordFilterMode === "include") {
    addIncludeWord(raw);
  } else {
    toggleExcludeRule("word", raw, { cascadeIp: false });
  }
}

function matchKindFilter(uri) {
  if (kindFilter === "all") return true;
  const s = String(parseExceptionUri(uri).uri || "").trim();
  if (kindFilter === "php_probe") return isProbeUri(s);
  if (kindFilter === "static") return !isProbeUri(s) && STATIC_RE.test(s);
  if (kindFilter === "html") {
    if (isProbeUri(s)) return false;
    if (HTML_RE.test(s)) return true;
    return !/\.[a-z0-9]{1,6}$/i.test(s);
  }
  return true;
}

function matchStatusFilter(code) {
  if (statusFilter === "all") return true;
  const s = String(code ?? "").trim();
  return s.startsWith(statusFilter[0]);
}

function updateFilterNote() {
  const sLabel = statusFilter === "all" ? "全Status" : statusFilter;
  const kMap = {
    all: "全種別",
    html: "HTML/ページ系",
    php_probe: "PHP・探索系",
    static: "画像/CSS/JS/静的",
  };
  const kLabel = kMap[kindFilter] || "全種別";
  const wordLabel = wordFilterMode === "include"
    ? (includeWords.length ? ` / 抽出: ${includeWords.join(", ")}` : " / 抽出モード")
    : (excludeRules.length ? ` / 除外: ${excludeRules.map((r) => r.value).join(", ")}` : "");
  const isDefault = statusFilter === "all"
    && kindFilter === "all"
    && (wordFilterMode === "exclude" ? !excludeRules.length : !includeWords.length);

  document.getElementById("activeFilterNote").textContent = isDefault
    ? "現在: 絞り込みなし"
    : `現在: ${sLabel} × ${kLabel}${wordLabel}`;
}

function setStatus(msg) {
  document.getElementById("loadStatus").textContent = msg;
}

function getStatusMap(d) {
  return d.top_status || d.filtered_traffic?.by_status || d.all_traffic?.by_status || {};
}

function getUriMap(d) {
  return d.top_uris || d.filtered_traffic?.by_uri_stem_top100 || d.all_traffic?.by_uri_stem_top100 || {};
}

function getIpMap(d) {
  return d.top_ips || d.filtered_traffic?.by_client_ip_top50 || d.all_traffic?.by_client_ip_top50 || {};
}

function getOsMap(d) {
  return d.top_os || d.filtered_traffic?.by_os || d.all_traffic?.by_os || {};
}

function getBrowserMap(d) {
  return d.top_browsers || d.filtered_traffic?.by_browser || d.all_traffic?.by_browser || {};
}

function computeActiveDatasets(d) {
  const rawVisits = getVisits(d);
  const rawAnom = d.anomalies || [];
  const visitorIps = d.visitor_ips || {};
  const { excludedIps, isExcludedRecord } = buildExclusionContext(d);

  const hasStatusOrKindFilter = statusFilter !== "all" || kindFilter !== "all";
  const hasWordFilter = wordFilterMode === "include" ? includeWords.length > 0 : excludeRules.length > 0;
  const hasAnyFilter = hasStatusOrKindFilter || hasWordFilter;

  const passesRecordFilters = (rec) => {
    const uri = getRecordUri(rec);
    const status = getRecordStatus(rec);
    if (wordFilterMode === "exclude" && isExcludedRecord(rec)) return false;
    if (wordFilterMode === "include" && !matchesIncludeWords(rec, visitorIps)) return false;
    if (!matchStatusFilter(status)) return false;
    if (!matchKindFilter(uri)) return false;
    return true;
  };

  const hasDetailedVisits = Array.isArray(d.visits) && d.visits.length > 0;
  if (hasDetailedVisits) {
    const filteredVisits = hasAnyFilter ? rawVisits.filter(passesRecordFilters) : rawVisits;
    const filteredAnom = hasAnyFilter ? rawAnom.filter(passesRecordFilters) : rawAnom;

    if (!hasAnyFilter) {
      return {
        visits: filteredVisits,
        anom: filteredAnom,
        uris: getUriMap(d),
        ips: getIpMap(d),
        osMap: getOsMap(d),
        browserMap: getBrowserMap(d),
        statusMap: getStatusMap(d),
        excludedIps,
        hasRules: false,
      };
    }

    const uriCounts = {};
    const ipCounts = {};
    const osCounts = {};
    const browserCounts = {};
    const statusCounts = {};

    for (const v of filteredVisits) {
      const ip = getRecordIp(v);
      const uri = getRecordUri(v);
      const status = getRecordStatus(v);
      const osLabel = v.os || "Unknown";
      const brLabel = v.browser || "Unknown";

      if (uri) uriCounts[uri] = (uriCounts[uri] || 0) + 1;
      if (ip && !excludedIps.has(ip)) ipCounts[ip] = (ipCounts[ip] || 0) + 1;
      osCounts[osLabel] = (osCounts[osLabel] || 0) + 1;
      browserCounts[brLabel] = (browserCounts[brLabel] || 0) + 1;
      if (status) statusCounts[status] = (statusCounts[status] || 0) + 1;
    }

    const sortDesc = (obj) => Object.fromEntries(
      Object.entries(obj).sort((a, b) => Number(b[1]) - Number(a[1]))
    );

    return {
      visits: filteredVisits,
      anom: filteredAnom,
      uris: sortDesc(uriCounts),
      ips: sortDesc(ipCounts),
      osMap: sortDesc(osCounts),
      browserMap: sortDesc(browserCounts),
      statusMap: sortDesc(statusCounts),
      excludedIps,
      hasRules: true,
    };
  }

  const filteredVisits = hasAnyFilter ? rawVisits.filter(passesRecordFilters) : rawVisits;
  const filteredAnom = hasAnyFilter ? rawAnom.filter(passesRecordFilters) : rawAnom;

  const filterMap = (mapObj, kind) => {
    const out = {};
    for (const [k, v] of Object.entries(mapObj || {})) {
      const kStr = String(k);
      const kl = kStr.toLowerCase();
      if (wordFilterMode === "exclude") {
        if (kind === "ip" && excludedIps.has(kStr.trim())) continue;
        let hit = false;
        for (const r of excludeRules) {
          const t = r.value.toLowerCase();
          if (r.type === kind && (kl === t || kl.includes(t))) {
            hit = true;
            break;
          }
          if (r.type === "word" && kl.includes(t)) {
            hit = true;
            break;
          }
        }
        if (hit) continue;
      } else if (wordFilterMode === "include" && includeWords.length) {
        if (!matchesIncludeWords(kStr)) continue;
      }
      if (kind === "status" && !matchStatusFilter(kStr)) continue;
      if (kind === "uri" && !matchKindFilter(kStr)) continue;
      out[k] = v;
    }
    return out;
  };

  return {
    visits: filteredVisits,
    anom: filteredAnom,
    uris: filterMap(getUriMap(d), "uri"),
    ips: filterMap(getIpMap(d), "ip"),
    osMap: filterMap(getOsMap(d), "os"),
    browserMap: filterMap(getBrowserMap(d), "browser"),
    statusMap: filterMap(getStatusMap(d), "status"),
    excludedIps,
    hasRules: hasAnyFilter,
  };
}

function buildDonutSeries(countsMap) {
  const entries = Object.entries(countsMap || {})
    .filter(([, v]) => Number(v) > 0)
    .sort((a, b) => Number(b[1]) - Number(a[1]));

  const rawTotal = entries.reduce((acc, [, v]) => acc + Number(v), 0);
  if (!rawTotal) {
    return { series: [], rawTotal: 0 };
  }

  const top = entries.slice(0, 8);
  const restSum = entries.slice(8).reduce((acc, [, v]) => acc + Number(v), 0);
  if (restSum > 0) top.push(["その他", restSum]);

  const series = top.map(([label, val], idx) => ({
    label,
    value: Number(val),
    color: PIE_COLORS[idx % PIE_COLORS.length],
  }));

  return { series, rawTotal };
}

function renderDonutChart(containerId, metaId, ruleType, countsMap, defaultMetaText) {
  const el = document.getElementById(containerId);
  const metaEl = document.getElementById(metaId);
  const { series, rawTotal } = buildDonutSeries(countsMap);

  if (!rawTotal) {
    if (metaEl) metaEl.textContent = defaultMetaText;
    el.innerHTML = `<p style="color:#9aa5b8;margin:0;font-size:0.85rem;">該当データがありません。</p>`;
    return;
  }

  const isExcludedInRules = (label) => {
    if (wordFilterMode !== "exclude") return false;
    if (ruleType === "statusClass" && label.endsWith("xx")) {
      const prefix = label[0].toLowerCase();
      return excludeRules.some((r) => {
        if (r.type !== "status") return false;
        const norm = r.value.toLowerCase().replace(/^status\s+/i, "");
        return norm === `${prefix}xx` || norm.startsWith(prefix);
      });
    }
    return isRuleActive(ruleType, label);
  };

  const activeItems = series.filter((item) => !isExcludedInRules(item.label));
  const activeTotal = activeItems.reduce((acc, item) => acc + item.value, 0);
  const excludedCount = series.filter((item) => isExcludedInRules(item.label)).length;

  if (metaEl) {
    metaEl.textContent = excludedCount > 0
      ? `${defaultMetaText}（除外連動中 ${excludedCount}件）`
      : defaultMetaText;
  }

  const r = 64;
  const cx = 84;
  const cy = 84;
  const circ = 2 * Math.PI * r;
  let offset = 0;

  const circles = activeTotal > 0
    ? activeItems.map((item) => {
        const len = (item.value / activeTotal) * circ;
        const pct = ((item.value / activeTotal) * 100).toFixed(1);
        const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${item.color}" stroke-width="26"
          stroke-dasharray="${len.toFixed(2)} ${circ.toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}"
          transform="rotate(-90 ${cx} ${cy})">
          <title>${esc(item.label)}: ${item.value.toLocaleString()} (${pct}%)</title>
        </circle>`;
        offset += len;
        return seg;
      }).join("")
    : "";

  const centerSub = excludedCount > 0 ? "除外後合計" : "合計";

  const legendHtml = series.map((item) => {
    const isEx = isExcludedInRules(item.label);
    const pctText = (!isEx && activeTotal > 0)
      ? `${((item.value / activeTotal) * 100).toFixed(1)}%`
      : "除外中";
    const btnTitle = isEx ? `${item.label} の除外を解除` : `${item.label} を除外（全項目・関連IPに反映）`;
    const btnSymbol = isEx ? "↺" : "×";

    return `<div class="pie-row${isEx ? " excluded" : ""}" data-label="${esc(item.label)}">
      <span class="pie-name" title="${esc(item.label)}">
        <i class="dot" style="background:${item.color};"></i>${esc(item.label)}
      </span>
      <span class="pie-right">
        <span class="pie-val">${item.value.toLocaleString()} (${pctText})</span>
        <button type="button" class="exclude-btn" title="${esc(btnTitle)}" aria-label="${esc(btnTitle)}" data-toggle-label="${esc(item.label)}">${btnSymbol}</button>
      </span>
    </div>`;
  }).join("");

  el.innerHTML = `
    <svg class="donut-svg" viewBox="0 0 168 168" aria-label="ドーナツグラフ">
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#222838" stroke-width="26" />
      ${circles}
      <text x="${cx}" y="${cy - 4}" fill="#9aa5b8" font-size="10" text-anchor="middle">${centerSub}</text>
      <text x="${cx}" y="${cy + 14}" fill="#e6ebf5" font-size="14" font-weight="700" text-anchor="middle">${activeTotal.toLocaleString()}</text>
    </svg>
    <div class="pie-legend">${legendHtml}</div>
  `;

  el.querySelectorAll(".exclude-btn[data-toggle-label]").forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const lbl = btn.getAttribute("data-toggle-label");
      if (!lbl) return;
      if (ruleType === "statusClass" && lbl.endsWith("xx")) {
        toggleExcludeRule("status", lbl, { cascadeIp: false });
      } else {
        toggleExcludeRule(ruleType, lbl);
      }
    });
  });
}

function renderPieCharts(osMap, browserMap, statusMap, anomList) {
  const classCounts = {};
  for (const [code, cnt] of Object.entries(statusMap || {})) {
    const n = Number(cnt || 0);
    if (!n) continue;
    const s = String(code).trim();
    const group = /^[1-5]/.test(s) ? `${s[0]}xx` : `その他(${s})`;
    classCounts[group] = (classCounts[group] || 0) + n;
  }
  renderDonutChart("statusPie", "statusPieMeta", "statusClass", classCounts, "2xx / 3xx / 4xx / 5xx");

  const anomCounts = {};
  for (const a of (anomList || [])) {
    const st = String(a["sc-status"] ?? a.sc_status ?? a.status ?? "不明");
    anomCounts[`Status ${st}`] = (anomCounts[`Status ${st}`] || 0) + 1;
  }
  renderDonutChart("anomPie", "anomPieMeta", "status", anomCounts, "anomalies 集計");

  renderDonutChart("osPie", "osPieMeta", "os", osMap, "top_os 集計");
  renderDonutChart("browserPie", "browserPieMeta", "browser", browserMap, "top_browsers 集計");
}

function renderTrendChart() {
  const wrap = document.getElementById("trendChart");
  if (!manifestItems.length) {
    wrap.innerHTML = `<p style="color:#9aa5b8;margin:0;font-size:0.85rem;">manifest.json 読込後に推移グラフが表示されます。</p>`;
    return;
  }

  const items = manifestItems.slice(-20);
  const maxVal = Math.max(
    1,
    ...items.map((it) => Math.max(
      Number(it.included_rows || 0),
      Number(it.excluded_rows || 0),
      Number(it.anomalies_count || 0)
    ))
  );

  const width = 680;
  const height = 210;
  const padL = 44;
  const padR = 12;
  const padT = 14;
  const padB = 34;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const groupW = plotW / items.length;
  const barW = Math.max(4, Math.min(14, (groupW - 8) / 3));

  const gridLines = [0, 0.5, 1].map((ratio) => {
    const y = padT + plotH * (1 - ratio);
    const labelVal = Math.round(maxVal * ratio).toLocaleString();
    return `
      <line x1="${padL}" y1="${y}" x2="${width - padR}" y2="${y}" stroke="#2e374d" stroke-dasharray="3 3" />
      <text x="${padL - 6}" y="${y + 4}" fill="#9aa5b8" font-size="10" text-anchor="end">${labelVal}</text>
    `;
  }).join("");

  const bars = items.map((it, idx) => {
    const fname = it.file || "";
    const isSel = fname === selectedFile;
    const inc = Number(it.included_rows || 0);
    const exc = Number(it.excluded_rows || 0);
    const anom = Number(it.anomalies_count || 0);

    const hInc = Math.round((inc / maxVal) * plotH);
    const hExc = Math.round((exc / maxVal) * plotH);
    const hAnom = Math.round((anom / maxVal) * plotH);

    const gx = padL + idx * groupW + Math.max(2, (groupW - barW * 3 - 4) / 2);
    const shortLabel = String(it.source_file || fname)
      .replace(/^u_ex/i, "")
      .replace(/\.(log|json)$/i, "")
      .slice(-8);

    const highlightBg = isSel
      ? `<rect x="${padL + idx * groupW + 1}" y="${padT - 4}" width="${Math.max(4, groupW - 2)}" height="${plotH + 8}" fill="rgba(77,163,255,0.12)" rx="4" />`
      : "";

    return `
      <g class="trend-group" data-file="${esc(fname)}" style="cursor:pointer;">
        ${highlightBg}
        <rect x="${gx}" y="${padT + plotH - hInc}" width="${barW}" height="${hInc}" fill="#4da3ff" rx="1">
          <title>${esc(fname)} / 残存: ${inc.toLocaleString()}</title>
        </rect>
        <rect x="${gx + barW + 2}" y="${padT + plotH - hExc}" width="${barW}" height="${hExc}" fill="#64748b" rx="1">
          <title>${esc(fname)} / 除外: ${exc.toLocaleString()}</title>
        </rect>
        <rect x="${gx + (barW + 2) * 2}" y="${padT + plotH - hAnom}" width="${barW}" height="${hAnom}" fill="#ff6b6b" rx="1">
          <title>${esc(fname)} / 異常: ${anom.toLocaleString()}</title>
        </rect>
        <text x="${padL + idx * groupW + groupW / 2}" y="${height - 10}" fill="${isSel ? "#e6ebf5" : "#9aa5b8"}" font-size="9" text-anchor="middle">${esc(shortLabel)}</text>
      </g>
    `;
  }).join("");

  wrap.innerHTML = `<svg class="chart-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="ログ別件数推移">
    ${gridLines}
    <line x1="${padL}" y1="${padT + plotH}" x2="${width - padR}" y2="${padT + plotH}" stroke="#3a4661" />
    ${bars}
  </svg>`;

  wrap.querySelectorAll(".trend-group[data-file]").forEach((g) => {
    g.addEventListener("click", () => {
      const f = g.getAttribute("data-file");
      if (f) selectLogFile(f);
    });
  });
}

function renderTrafficCharts(statusMap, uriMap) {
  let c2xx = 0, c3xx = 0, c4xx = 0, c5xx = 0, cOther = 0;
  for (const [code, cnt] of Object.entries(statusMap || {})) {
    const n = Number(cnt || 0);
    const s = String(code).trim();
    if (s.startsWith("2")) c2xx += n;
    else if (s.startsWith("3")) c3xx += n;
    else if (s.startsWith("4")) c4xx += n;
    else if (s.startsWith("5")) c5xx += n;
    else cOther += n;
  }
  const totalSt = c2xx + c3xx + c4xx + c5xx + cOther;
  const barEl = document.getElementById("statusSummaryBar");
  const legEl = document.getElementById("statusLegend");

  if (!totalSt) {
    barEl.innerHTML = "";
    legEl.innerHTML = `<span style="color:#9aa5b8;">ステータス集計なし</span>`;
  } else {
    const segs = [
      { label: "2xx", val: c2xx, color: "#5cd698" },
      { label: "3xx", val: c3xx, color: "#4da3ff" },
      { label: "4xx", val: c4xx, color: "#f5b942" },
      { label: "5xx", val: c5xx, color: "#ff6b6b" },
      { label: "他", val: cOther, color: "#a78bfa" },
    ].filter((x) => x.val > 0);

    barEl.innerHTML = segs.map((s) => {
      const pct = (s.val / totalSt) * 100;
      return `<div class="status-seg" style="width:${pct.toFixed(2)}%;background:${s.color};" title="${s.label}: ${s.val.toLocaleString()} (${pct.toFixed(1)}%)"></div>`;
    }).join("");

    legEl.innerHTML = segs.map((s) => {
      const pct = ((s.val / totalSt) * 100).toFixed(1);
      return `<span><i class="dot" style="background:${s.color};"></i>${s.label} ${s.val.toLocaleString()} (${pct}%)</span>`;
    }).join("");
  }

  const uriEntries = Object.entries(uriMap || {})
    .filter(([uri]) => matchKindFilter(uri))
    .slice(0, 6);
  const barsEl = document.getElementById("topUriBars");
  if (!uriEntries.length) {
    barsEl.innerHTML = `<p style="color:#9aa5b8;margin:0;font-size:0.85rem;">該当するURIデータなし</p>`;
  } else {
    const maxUri = Math.max(1, ...uriEntries.map(([, v]) => Number(v || 0)));
    barsEl.innerHTML = uriEntries.map(([uri, cnt]) => {
      const val = Number(cnt || 0);
      const pct = Math.max(2, Math.round((val / maxUri) * 100));
      const cleanUri = parseExceptionUri(uri).uri;
      const probeCls = isProbeUri(cleanUri) ? " probe" : "";
      return `<div class="hbar-row">
        <div class="hbar-label" title="${esc(uri)}">${formatUriHtml(uri)}</div>
        <div class="hbar-track"><div class="hbar-fill${probeCls}" style="width:${pct}%;"></div></div>
        <div class="hbar-val">${val.toLocaleString()}</div>
      </div>`;
    }).join("");
  }
}

function renderManifestTable() {
  if (!manifestItems.length) {
    document.getElementById("tblManifest").innerHTML =
      "<p style='color:#9aa5b8;margin:0;'>一覧データがありません（./json/manifest.json を確認してください）。</p>";
    return;
  }
  const rows = manifestItems.map((it) => {
    const fname = it.file || "";
    const selCls = (fname === selectedFile) ? "clickable selected" : "clickable";
    const loadedMark = jsonCache.has(fname) ? "読込済" : "未読込";
    return `<tr class="${selCls}" data-file="${esc(fname)}">
      <td class="mono">${esc(fname)}</td>
      <td class="mono">${esc(it.source_file || "-")}</td>
      <td class="num">${Number(it.total_rows || 0).toLocaleString()}</td>
      <td class="num">${Number(it.included_rows || 0).toLocaleString()}</td>
      <td class="num">${Number(it.excluded_rows || 0).toLocaleString()}</td>
      <td class="num">${Number(it.anomalies_count || 0).toLocaleString()}</td>
      <td>${loadedMark}</td>
    </tr>`;
  }).join("");

  document.getElementById("tblManifest").innerHTML = `<table>
    <thead>
      <tr>
        <th>JSONファイル</th><th>元ログ</th><th class="num">総行数</th>
        <th class="num">残存</th><th class="num">除外</th><th class="num">異常</th><th>状態</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`;

  document.querySelectorAll("#tblManifest tr[data-file]").forEach((tr) => {
    tr.addEventListener("click", () => selectLogFile(tr.getAttribute("data-file")));
  });
}

function rebuildSelect() {
  const sel = document.getElementById("logSelect");
  if (!manifestItems.length) {
    sel.innerHTML = `<option value="">-- 一覧未読込 --</option>`;
    return;
  }
  sel.innerHTML = manifestItems.map((it) => {
    const f = it.file || "";
    const optSel = (f === selectedFile) ? " selected" : "";
    return `<option value="${esc(f)}"${optSel}>${esc(f)} (${Number(it.total_rows || 0).toLocaleString()}行)</option>`;
  }).join("");
}

async function selectLogFile(filename, bust = false) {
  if (!filename) return;
  selectedFile = filename;
  relSelection = null;
  rebuildSelect();
  renderManifestTable();
  renderTrendChart();

  if (!bust && jsonCache.has(filename)) {
    currentData = jsonCache.get(filename);
    renderDetail();
    setStatus(`表示中: ${filename}（キャッシュ）`);
    return;
  }

  if (location.protocol === "file:") {
    setStatus("HTTPサーバー経由で開くと ./json/ から自動取得できます。");
    return;
  }

  try {
    setStatus(`${filename} を${bust ? "強制再" : ""}取得中...`);
    const url = withBust(JSON_BASE_URL + encodeURIComponent(filename), bust);
    const res = await fetch(url, { cache: bust ? "reload" : "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    jsonCache.set(filename, data);
    currentData = data;
    renderManifestTable();
    renderDetail();
    setStatus(`表示中: ${filename}${bust ? "（最新再読込済）" : ""}`);
  } catch (err) {
    setStatus(`${filename} の取得に失敗しました（${err.message}）。`);
  }
}

async function tryAutoLoadManifest(bust = false) {
  if (location.protocol === "file:") {
    setStatus("file:// 直開きのため自動取得できません。HTTP経由で開いてください。");
    renderManifestTable();
    renderTrendChart();
    return;
  }
  try {
    await loadSiteFiles(bust);
    setStatus(`./json/manifest.json を${bust ? "強制再" : ""}取得中...`);
    const res = await fetch(withBust(MANIFEST_URL, bust), { cache: bust ? "reload" : "no-store" });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const manifest = await res.json();
    manifestItems = Array.isArray(manifest.items) ? manifest.items : [];
    rebuildSelect();
    renderManifestTable();
    renderTrendChart();

    if (manifestItems.length > 0) {
      const target = (bust && selectedFile && manifestItems.some((it) => it.file === selectedFile))
        ? selectedFile
        : manifestItems[manifestItems.length - 1].file;
      await selectLogFile(target, bust);
    } else {
      setStatus("manifest.json を読み込みましたが対象ログがありません。");
    }
  } catch (err) {
    setStatus(`manifest.json 取得エラー（${err.message}）。`);
    renderManifestTable();
    renderTrendChart();
  }
}

async function runSuperReload() {
  const cssLink = document.getElementById("appCss");
  if (cssLink) {
    cssLink.href = withBust("./console.css", true);
  }
  jsonCache.clear();
  setStatus("キャッシュを破棄して最新データを再読込中...");
  await loadSiteFiles(true);
  await tryAutoLoadManifest(true);
}

function sumMatching(obj, predicate) {
  let total = 0;
  for (const [k, v] of Object.entries(obj || {})) {
    if (predicate(parseExceptionUri(k).uri)) total += Number(v || 0);
  }
  return total;
}

function renderWatch(uriMap, statusMap) {
  const phpCount = sumMatching(uriMap, (k) => k.toLowerCase().includes(".php"));
  const probeCount = sumMatching(uriMap, isProbeUri);
  const s404 = Number(statusMap["404"] || 0);
  const s500 = Number(statusMap["500"] || 0);

  const items = [
    { label: "URI: /sitemap.xml", count: sumMatching(uriMap, (k) => k.toLowerCase().includes("sitemap")), clsHit: "hit" },
    { label: "URI: /robots.txt", count: sumMatching(uriMap, (k) => k.toLowerCase().includes("robots.txt")), clsHit: "hit" },
    { label: "TopURI 非存在/探索系", count: probeCount, clsHit: "probe-hit" },
    { label: "TopURI: *.php", count: phpCount, clsHit: "probe-hit" },
    { label: "Status: 404", count: s404, clsHit: "probe-hit" },
    { label: "Status: 500", count: s500, clsHit: "probe-hit" },
  ];
  document.getElementById("watchGrid").innerHTML = items.map((it) => {
    const cls = it.count > 0 ? it.clsHit : "zero";
    return `<div class="watch-item"><span>${esc(it.label)}</span><span class="count ${cls}">${it.count.toLocaleString()}</span></div>`;
  }).join("");
}

function renderMiniTable(title, mapObj, markProbeUri = false) {
  const entries = Object.entries(mapObj || {}).sort((a, b) => Number(b[1]) - Number(a[1]));
  if (!entries.length) {
    return `<div><h3>${esc(title)}</h3><p style='color:#9aa5b8;margin:0;'>該当レコードなし</p></div>`;
  }
  const rows = entries.slice(0, 30).map(([k, v]) => {
    const cellHtml = markProbeUri
      ? formatUriHtml(k, { markProbe: true })
      : esc(k);
    return `<tr><td class="mono">${cellHtml}</td><td class="num">${Number(v).toLocaleString()}</td></tr>`;
  }).join("");
  return `<div>
    <h3>${esc(title)}</h3>
    <div class="table-scroll" style="max-height: 220px;">
      <table><thead><tr><th>項目</th><th class="num">件数</th></tr></thead><tbody>${rows}</tbody></table>
    </div>
  </div>`;
}

function renderRelationPanel(d, visitsList) {
  const titleEl = document.getElementById("relTitle");
  const subEl = document.getElementById("relSub");
  const bodyEl = document.getElementById("relBody");
  const visitorIps = d.visitor_ips || {};

  if (!relSelection) {
    titleEl.textContent = "関連内訳（IP または URI をクリックすると正常・異常を含むアクセス内訳を表示）";
    subEl.textContent = "未選択";
    bodyEl.innerHTML = `<p style="color:#9aa5b8;margin:0;">下の「URIパス別」または「クライアントIP別」の行をクリックすると、正常アクセス（200/304など）も含めた該当レコードの内訳が表示されます。</p>`;
    return;
  }

  if (relSelection.type === "ip") {
    const ip = relSelection.key;
    const matched = visitsList.filter((v) => String(v["c-ip"] ?? v.c_ip ?? v.ip ?? "") === ip);
    const uriCounts = {};
    const statusCounts = {};
    const clientCounts = {};

    for (const v of matched) {
      const u = String(v["cs-uri-stem"] ?? v.cs_uri_stem ?? v.uri ?? "-");
      const s = String(v["sc-status"] ?? v.sc_status ?? v.status ?? "-");
      const osBr = `${v.os || "Unknown"} / ${v.browser || "Unknown"}`;
      uriCounts[u] = (uriCounts[u] || 0) + 1;
      statusCounts[`Status ${s}`] = (statusCounts[`Status ${s}`] || 0) + 1;
      clientCounts[osBr] = (clientCounts[osBr] || 0) + 1;
    }

    const prof = visitorIps[ip];
    const profHtml = prof
      ? `<div class="profile-box">
          <div><strong>OS / ブラウザ:</strong> ${esc(prof.os)} / ${esc(prof.browser)}</div>
          <div><strong>正常 / 異常:</strong> <span class="badge-ok">${Number(prof.ok || 0).toLocaleString()}</span> / <span class="badge-err">${Number(prof.err || 0).toLocaleString()}</span></div>
          <div><strong>期間:</strong> <span class="mono">${esc(prof.first_seen || "-")} 〜 ${esc(prof.last_seen || "-")}</span></div>
          <div><strong>User-Agent:</strong> <span class="mono">${esc(prof.ua || "-")}</span></div>
        </div>`
      : `<div><h3>クライアント内訳</h3>${renderMiniTable("", clientCounts, false)}</div>`;

    titleEl.textContent = `送信元IP ${ip} のアクセス内訳（履歴抽出 ${matched.length}件・正常含む）`;
    subEl.textContent = "IP → URI / Status / 端末情報";
    bodyEl.innerHTML = [
      renderMiniTable("見たURIパス（正常200/304含む）", uriCounts, true),
      renderMiniTable("ステータス内訳", statusCounts, false),
      profHtml,
    ].join("");
    return;
  }

  if (relSelection.type === "uri") {
    const uri = relSelection.key;
    const matched = visitsList.filter((v) => String(v["cs-uri-stem"] ?? v.cs_uri_stem ?? v.uri ?? "") === uri);
    const ipCounts = {};
    const clientCounts = {};
    const statusCounts = {};

    for (const v of matched) {
      const ip = String(v["c-ip"] ?? v.c_ip ?? v.ip ?? "-");
      const s = String(v["sc-status"] ?? v.sc_status ?? v.status ?? "-");
      const osBr = `${v.os || "Unknown"} / ${v.browser || "Unknown"}`;
      ipCounts[ip] = (ipCounts[ip] || 0) + 1;
      clientCounts[osBr] = (clientCounts[osBr] || 0) + 1;
      statusCounts[`Status ${s}`] = (statusCounts[`Status ${s}`] || 0) + 1;
    }

    titleEl.innerHTML = `URI <span class="mono">${formatUriHtml(uri, { markProbe: true })}</span> のアクセス内訳（履歴抽出 ${matched.length}件・正常含む）`;
    subEl.textContent = "URI → IP / OS・ブラウザ / Status";
    bodyEl.innerHTML = [
      renderMiniTable("アクセス元IP（正常200/304含む）", ipCounts, false),
      renderMiniTable("OS / ブラウザ内訳", clientCounts, false),
      renderMiniTable("ステータス内訳", statusCounts, false),
    ].join("");
  }
}

function renderKeyCountTable(obj, keyLabel, query = "", opts = {}) {
  const q = query.trim().toLowerCase();
  const entries = Object.entries(obj || {}).filter(([k]) => {
    const checkTarget = opts.ruleType === "uri" ? parseExceptionUri(k).uri : String(k);
    if (q && !String(k).toLowerCase().includes(q)) return false;
    if (typeof opts.predicate === "function" && !opts.predicate(checkTarget)) return false;
    return true;
  });
  if (!entries.length) return "<p style='color:#9aa5b8;margin:0;'>該当データなし</p>";

  const ruleType = opts.ruleType || "word";
  const showExBtn = Boolean(opts.excludable);
  const actHeader = showExBtn ? `<th class="act">除外</th>` : "";

  const rows = entries.map(([k, v]) => {
    const isSelected = opts.selectedKey === k;
    const cls = opts.clickable ? (isSelected ? "clickable selected" : "clickable") : "";
    const keyCellHtml = ruleType === "uri"
      ? formatUriHtml(k, { markProbe: opts.markProbe })
      : `${esc(k)}${(opts.markProbe && isProbeUri(k)) ? `<span class="probe-tag">探索/非存在系</span>` : ""}`;
    const alreadyTagged = isRuleActive(ruleType, k);
    const exBtnHtml = showExBtn
      ? `<td class="act"><button type="button" class="row-exclude-btn${alreadyTagged ? " is-tagged" : ""}" data-rule-type="${esc(ruleType)}" data-exclude-val="${esc(k)}" title="${esc(k)} を除外条件に追加/解除">${alreadyTagged ? "解除" : "除外"}</button></td>`
      : "";
    return `<tr class="${cls}" data-key="${esc(k)}"><td class="mono">${keyCellHtml}</td><td class="num">${Number(v).toLocaleString()}</td>${exBtnHtml}</tr>`;
  }).join("");

  return `<table><thead><tr><th>${esc(keyLabel)}</th><th class="num">件数</th>${actHeader}</tr></thead><tbody>${rows}</tbody></table>`;
}

function bindRowExcludeButtons(containerSelector) {
  document.querySelectorAll(`${containerSelector} .row-exclude-btn[data-exclude-val]`).forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.stopPropagation();
      const val = btn.getAttribute("data-exclude-val");
      const rtype = btn.getAttribute("data-rule-type") || "word";
      if (val) toggleExcludeRule(rtype, val);
    });
  });
}

function renderVisits(list, query = "") {
  if (!Array.isArray(list) || !list.length) {
    return "<p style='color:#9aa5b8;margin:0;'>該当するアクセス履歴がありません。</p>";
  }
  const q = query.trim().toLowerCase();
  const filtered = list.filter((v) => {
    const uri = v["cs-uri-stem"] ?? v.cs_uri_stem ?? v.uri ?? "";
    const status = String(v["sc-status"] ?? v.sc_status ?? v.status ?? "");
    if (!matchKindFilter(uri)) return false;
    if (!matchStatusFilter(status)) return false;
    if (!q) return true;
    const hay = [
      v.line, v.date, v.time,
      v["c-ip"] ?? v.c_ip,
      v["cs-method"] ?? v.cs_method,
      uri,
      status,
      v.os,
      v.browser,
      v.ua
    ].join(" ").toLowerCase();
    return hay.includes(q);
  });
  if (!filtered.length) return "<p style='color:#9aa5b8;margin:0;'>絞り込み条件に一致するアクセスがありません</p>";

  const rows = filtered.slice(0, 300).map((v) => {
    const line = v.line ?? "-";
    const dt = v.date || "";
    const tm = v.time || "";
    const ip = v["c-ip"] ?? v.c_ip ?? "-";
    const uri = v["cs-uri-stem"] ?? v.cs_uri_stem ?? "-";
    const status = String(v["sc-status"] ?? v.sc_status ?? "-");
    const stCls = /^5/.test(status) ? "badge-err" : (/^4/.test(status) ? "badge-warn" : (/^2/.test(status) ? "badge-ok" : ""));
    const client = `${v.os || "Unknown"} / ${v.browser || "Unknown"}`;
    const ua = v.ua || "-";

    return `<tr class="clickable" data-ip="${esc(ip)}">
      <td class="num">${esc(line)}</td>
      <td class="mono">${esc(dt)} ${esc(tm)}</td>
      <td class="mono">${esc(ip)}</td>
      <td>${esc(client)}</td>
      <td class="mono">${formatUriHtml(uri)}</td>
      <td class="${stCls}">${esc(status)}</td>
      <td class="mono" title="${esc(ua)}">${esc(ua)}</td>
    </tr>`;
  }).join("");

  return `<table>
    <thead>
      <tr>
        <th class="num">行</th><th>日時</th><th>IP</th><th>OS / ブラウザ</th><th>URI</th><th>Status</th><th>User-Agent</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function renderAnomalies(list, query = "") {
  if (!Array.isArray(list) || !list.length) {
    return "<p style='color:#9aa5b8;margin:0;'>該当なし</p>";
  }
  const q = query.trim().toLowerCase();
  const filtered = list.filter((a) => {
    const uri = a["cs-uri-stem"] ?? a.cs_uri_stem ?? a.uri ?? "";
    const status = String(a["sc-status"] ?? a.sc_status ?? a.status ?? "");
    if (!matchKindFilter(uri)) return false;
    if (!matchStatusFilter(status)) return false;
    if (!q) return true;
    const hay = [
      a.line, a.date, a.time,
      a["c-ip"] ?? a.c_ip,
      a["cs-method"] ?? a.cs_method,
      uri,
      status
    ].join(" ").toLowerCase();
    return hay.includes(q);
  });
  if (!filtered.length) return "<p style='color:#9aa5b8;margin:0;'>絞り込み条件に一致する項目がありません</p>";

  const rows = filtered.slice(0, 300).map((a) => {
    const line = a.line ?? "-";
    const dt = a.date || "";
    const tm = a.time || "";
    const ip = a["c-ip"] ?? a.c_ip ?? "-";
    const method = a["cs-method"] ?? a.cs_method ?? "-";
    const uri = a["cs-uri-stem"] ?? a.cs_uri_stem ?? "-";
    const status = String(a["sc-status"] ?? a.sc_status ?? "-");
    const stCls = /^5/.test(status) ? "badge-err" : (/^4/.test(status) ? "badge-warn" : "");

    return `<tr>
      <td class="num">${esc(line)}</td>
      <td class="mono">${esc(dt)} ${esc(tm)}</td>
      <td class="mono">${esc(ip)}</td>
      <td>${esc(method)}</td>
      <td class="mono">${formatUriHtml(uri)}</td>
      <td class="${stCls}">${esc(status)}</td>
    </tr>`;
  }).join("");

  return `<table>
    <thead>
      <tr>
        <th class="num">行</th><th>日時</th><th>IP</th><th>Method</th><th>URI</th><th>Status</th>
      </tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>`;
}

function renderDetail() {
  syncWordModeUi();
  renderExcludeTags();
  if (!currentData) return;
  const d = currentData;
  const c = d.counts || {};
  const active = computeActiveDatasets(d);
  const { visits, anom, uris, ips, osMap, browserMap, statusMap, excludedIps, hasRules } = active;

  if (relSelection) {
    if (relSelection.type === "ip" && excludedIps.has(relSelection.key)) {
      relSelection = null;
    } else if (relSelection.type === "uri" && hasRules && !Object.prototype.hasOwnProperty.call(uris, relSelection.key)) {
      relSelection = null;
    }
  }

  const probeHits = sumMatching(uris, isProbeUri);
  const totalRows = c.total_rows ?? 0;
  const rawIncRows = c.included_rows ?? 0;
  const excRows = c.excluded_rows ?? Math.max(0, totalRows - rawIncRows);
  const dispIncRows = (hasRules && Array.isArray(d.visits) && d.visits.length > 0)
    ? visits.length
    : rawIncRows;

  updateFilterNote();
  document.getElementById("meta").textContent =
    `元ログ: ${d.source_file || "-"} / 生成日時: ${d.generated_at || "-"}`;
  document.getElementById("cTotal").textContent = Number(totalRows).toLocaleString();
  document.getElementById("cInc").textContent = Number(dispIncRows).toLocaleString();
  document.getElementById("cExc").textContent = Number(excRows).toLocaleString();
  document.getElementById("cProbe").textContent = Number(probeHits).toLocaleString();
  document.getElementById("cAnom").textContent = anom.length.toLocaleString();

  renderTrafficCharts(statusMap, uris);
  renderPieCharts(osMap, browserMap, statusMap, anom);
  renderWatch(uris, statusMap);
  renderRelationPanel(d, visits);

  document.getElementById("tblUri").innerHTML = renderKeyCountTable(
    uris,
    "URI Stem",
    document.getElementById("qUri").value,
    {
      clickable: true,
      excludable: true,
      ruleType: "uri",
      markProbe: true,
      predicate: matchKindFilter,
      selectedKey: relSelection?.type === "uri" ? relSelection.key : null,
    }
  );

  document.getElementById("tblIp").innerHTML = renderKeyCountTable(
    ips,
    "Client IP",
    document.getElementById("qIp").value,
    {
      clickable: true,
      excludable: true,
      ruleType: "ip",
      selectedKey: relSelection?.type === "ip" ? relSelection.key : null,
    }
  );

  document.querySelectorAll("#tblUri tr.clickable[data-key]").forEach((tr) => {
    tr.addEventListener("click", () => {
      relSelection = { type: "uri", key: tr.getAttribute("data-key") };
      renderDetail();
    });
  });

  document.querySelectorAll("#tblIp tr.clickable[data-key]").forEach((tr) => {
    tr.addEventListener("click", () => {
      relSelection = { type: "ip", key: tr.getAttribute("data-key") };
      renderDetail();
    });
  });

  document.getElementById("tblVisits").innerHTML = renderVisits(
    visits,
    document.getElementById("qVisit").value
  );

  document.querySelectorAll("#tblVisits tr.clickable[data-ip]").forEach((tr) => {
    tr.addEventListener("click", () => {
      const ip = tr.getAttribute("data-ip");
      if (ip && ip !== "-") {
        relSelection = { type: "ip", key: ip };
        renderDetail();
      }
    });
  });

  document.getElementById("tblOs").innerHTML = renderKeyCountTable(
    osMap,
    "OS",
    document.getElementById("qOs").value,
    { excludable: true, ruleType: "os" }
  );

  document.getElementById("tblBrowser").innerHTML = renderKeyCountTable(
    browserMap,
    "Browser / Client",
    document.getElementById("qBrowser").value,
    { excludable: true, ruleType: "browser" }
  );

  document.getElementById("tblStatus").innerHTML = renderKeyCountTable(
    statusMap,
    "Status",
    document.getElementById("qStatus").value,
    { predicate: matchStatusFilter, excludable: true, ruleType: "status" }
  );
  document.getElementById("tblAnom").innerHTML = renderAnomalies(
    anom, document.getElementById("qAnom").value
  );

  bindRowExcludeButtons("#tblUri");
  bindRowExcludeButtons("#tblIp");
  bindRowExcludeButtons("#tblOs");
  bindRowExcludeButtons("#tblBrowser");
  bindRowExcludeButtons("#tblStatus");
}

document.querySelectorAll("#statusFilterGroup .chip-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    statusFilter = btn.getAttribute("data-status") || "all";
    document.querySelectorAll("#statusFilterGroup .chip-btn").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    renderDetail();
  });
});

document.querySelectorAll("#kindFilterGroup .chip-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    kindFilter = btn.getAttribute("data-kind") || "all";
    document.querySelectorAll("#kindFilterGroup .chip-btn").forEach((b) => {
      b.classList.toggle("active", b === btn);
    });
    renderDetail();
  });
});

document.querySelectorAll("#wordModeGroup .chip-btn[data-word-mode]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const mode = btn.getAttribute("data-word-mode");
    if (mode) setWordFilterMode(mode);
  });
});

document.getElementById("btnAddExcludeWord").addEventListener("click", addWordFromInput);
document.getElementById("excludeWordInput").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    addWordFromInput();
  }
});

document.getElementById("btnResetFilters").addEventListener("click", () => {
  statusFilter = "all";
  kindFilter = "all";
  excludeRules = [];
  includeWords = [];
  document.querySelectorAll("#statusFilterGroup .chip-btn").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-status") === "all");
  });
  document.querySelectorAll("#kindFilterGroup .chip-btn").forEach((b) => {
    b.classList.toggle("active", b.getAttribute("data-kind") === "all");
  });
  renderDetail();
});

document.getElementById("btnReloadManifest").addEventListener("click", () => tryAutoLoadManifest(false));
document.getElementById("btnSuperReload").addEventListener("click", runSuperReload);
document.getElementById("logSelect").addEventListener("change", (e) => selectLogFile(e.target.value));

["qUri", "qIp", "qVisit", "qOs", "qBrowser", "qStatus", "qAnom"].forEach((id) => {
  document.getElementById(id).addEventListener("input", renderDetail);
});

renderExcludeTags();
tryAutoLoadManifest(false);