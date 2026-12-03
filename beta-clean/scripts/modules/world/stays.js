import { db, firebasePaths, ref, onValue, update, remove } from "../../shared/data/index.js";
import { auth, getCurrentUserDataRootKey } from "../../shared/auth/index.js";
import { trackedOnValue } from "../../shared/data/read-debug.js";
import { renderCountryHeatmap, renderRegionHeatmap } from "./world-heatmap.js";
import { normalizeCountryInput } from "./countries.js";

let ctx = { root:null };
let stays = [];
let unsub = null;
let autoStayInFlight = false;
let lastAutoStayError = null;
const collapsedCountries = new Set();
const expandedCities = new Set();
let globalStayModalHandlerBound = false;
let activeEditStayId = null;
let searchAbortController = null;
let searchDebounceTimer = null;
let searchResults = [];
let memoStats = { key:"", value:null };
let activeStayHeatmapCountry = null;
const stayWarningState = { autoMessage:"", autoTone:"warning", showAllGaps:false };

const DAY_MS = 86400000;
const STAY_VIEW_STORAGE_KEY = "worldStayViewOptions";
const defaultStayViewOptions = () => ({ scope:"life", year:new Date().getFullYear(), showDays:true, showLifePct:true, showYearPct:false, view:"countryCities", sort:"days" });
let stayViewOptions = readStayViewOptions();
const toId = () => `stay_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
const $ = (sel) => ctx.root?.querySelector(sel);
const esc = (v = "") => String(v || "").replace(/[&<>"']/g, (m) => ({"&":"&amp;","<":"&lt;",">":"&gt;","\"":"&quot;","'":"&#39;"})[m]);
const flagFromCountryCode = (cc = "") => {
  const s = String(cc || "").trim().toUpperCase();
  return /^[A-Z]{2}$/.test(s) ? String.fromCodePoint(...[...s].map((c) => 127397 + c.charCodeAt(0))) : "🌍";
};
const fmtDate = (date = "") => {
  if (!date) return "";
  const [y, m, d] = String(date).split("-");
  return y && m && d ? `${d}/${m}/${y}` : "";
};
const todayIso = () => new Date().toISOString().slice(0, 10);
const yearStartIso = (year) => `${year}-01-01`;
const yearEndIso = (year) => `${year}-12-31`;
const addDaysIso = (iso, delta) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
};
const diffDaysInclusiveIso = (startIso, endIso) => {
  const startMs = Date.parse(`${startIso}T00:00:00Z`);
  const endMs = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return 0;
  return Math.floor((endMs - startMs) / DAY_MS) + 1;
};

function readStayViewOptions() {
  try {
    const saved = JSON.parse(localStorage.getItem(STAY_VIEW_STORAGE_KEY) || "{}");
    const defaults = defaultStayViewOptions();
    const year = Number(saved.year || defaults.year);
    return {
      scope:["life", "currentYear", "chosenYear"].includes(saved.scope) ? saved.scope : defaults.scope,
      year:Number.isFinite(year) && year > 1900 ? Math.floor(year) : defaults.year,
      showDays:saved.showDays !== false,
      showLifePct:saved.showLifePct !== false,
      showYearPct:Boolean(saved.showYearPct),
      view:saved.view === "countriesOnly" ? "countriesOnly" : defaults.view,
      sort:saved.sort === "lastDate" ? "lastDate" : defaults.sort
    };
  } catch (_error) {
    return defaultStayViewOptions();
  }
}

function persistStayViewOptions() {
  localStorage.setItem(STAY_VIEW_STORAGE_KEY, JSON.stringify(stayViewOptions));
}

function normalizeGroupText(value = "") {
  return String(value || "")
    .trim()
    .toLocaleLowerCase("es")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\s+/g, " ");
}

function isLeapYear(year) {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function daysInYear(year) {
  return isLeapYear(year) ? 366 : 365;
}

function resolveViewYear(options = stayViewOptions) {
  if (options.scope === "life") return null;
  return options.scope === "currentYear" ? new Date().getFullYear() : Number(options.year || new Date().getFullYear());
}

function daysWithinYear(stay, year) {
  if (!stay?.startDate || !stay?.endDate) return 0;
  const startMs = Date.parse(`${stay.startDate}T00:00:00Z`);
  const endMs = Date.parse(`${stay.endDate}T00:00:00Z`);
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs < startMs) return 0;
  const yearStart = Date.parse(`${year}-01-01T00:00:00Z`);
  const yearEnd = Date.parse(`${year}-12-31T00:00:00Z`);
  const clippedStart = Math.max(startMs, yearStart);
  const clippedEnd = Math.min(endMs, yearEnd);
  if (clippedEnd < clippedStart) return 0;
  return Math.floor((clippedEnd - clippedStart) / DAY_MS) + 1;
}

function metricDaysForStay(stay, options = stayViewOptions) {
  if (options.scope === "life") return Number(stay.daysTotal || 0);
  return daysWithinYear(stay, resolveViewYear(options));
}

function formatDayLabel(days) {
  const n = Number(days || 0);
  return `${n} día${n === 1 ? "" : "s"}`;
}

function addDaysLocal(date, days) {
  const next = new Date(date);
  next.setHours(0, 0, 0, 0);
  next.setDate(next.getDate() + Number(days || 0));
  return next;
}

function formatDateLongLocal(date) {
  if (!date || Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("es-ES", {
    day: "numeric",
    month: "long",
    year: "numeric"
  }).format(date);
}

function buildMetricSegments(days, alive, yearDays, options = stayViewOptions) {
  const segments = [];
  if (options.showDays) segments.push(formatDayLabel(days));
  if (options.showLifePct && alive) segments.push(`${pct(days, alive).toFixed(2)}% vida`);
  if (options.showYearPct && yearDays) segments.push(`${pct(days, yearDays).toFixed(2)}% del año`);
  return segments;
}

function formatLocationLine(city = "", region = "", country = "") {
  return [city || "Sin ciudad", region, country || "Sin país"].map((part) => String(part || "").trim()).filter(Boolean).join(", ");
}

function stayRecordDate(stay = {}) {
  return String(stay.endDate || stay.startDate || stay.date || "").trim();
}

function getLatestStayRecord() {
  return [...stays].filter((stay) => stayRecordDate(stay)).sort((a, b) => stayRecordDate(b).localeCompare(stayRecordDate(a)) || Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0))[0] || null;
}

function isValidStayDate(date = "") {
  return /^\d{4}-\d{2}-\d{2}$/.test(String(date || ""));
}

function compareIsoDate(a = "", b = "") {
  return String(a || "").localeCompare(String(b || ""));
}

function expandStayDates(stay, options = stayViewOptions) {
  if (!isValidStayDate(stay?.startDate) || !isValidStayDate(stay?.endDate) || compareIsoDate(stay.endDate, stay.startDate) < 0) return [];
  let start = stay.startDate;
  let end = stay.endDate;
  const viewYear = options.scope === "life" ? null : (options.scope === "currentYear" ? new Date().getFullYear() : Number(options.year || new Date().getFullYear()));
  if (viewYear) {
    start = start < `${viewYear}-01-01` ? `${viewYear}-01-01` : start;
    end = end > `${viewYear}-12-31` ? `${viewYear}-12-31` : end;
    if (compareIsoDate(end, start) < 0) return [];
  }
  const dates = [];
  for (let date = start; compareIsoDate(date, end) <= 0; date = addDaysIso(date, 1)) dates.push(date);
  return dates;
}

function sortStayGroups(a, b) {
  if (stayViewOptions.sort === "lastDate") return String(b.lastDate || "").localeCompare(String(a.lastDate || "")) || b.days - a.days || String(a.country || a.city || "").localeCompare(String(b.country || b.city || ""), "es");
  return b.days - a.days || String(b.country || b.city || "").localeCompare(String(a.country || a.city || ""), "es");
}

function calcInclusiveDays(startDate, endDate, manualDays) {
  if (startDate && endDate) {
    const s = new Date(`${startDate}T00:00:00Z`);
    const e = new Date(`${endDate}T00:00:00Z`);
    const diff = Math.floor((e - s) / DAY_MS) + 1;
    return Number.isFinite(diff) && diff > 0 ? diff : null;
  }
  const manual = Number(manualDays);
  return Number.isFinite(manual) && manual > 0 ? Math.floor(manual) : null;
}

function normalizeStay(raw = {}) {
  const startDate = String(raw.startDate || raw.date || "").trim();
  const endDate = String(raw.endDate || raw.date || startDate || "").trim();
  const daysTotal = calcInclusiveDays(startDate, endDate, raw.daysTotal);
  return {
    id: String(raw.id || toId()),
    country: String(raw.country || "Sin país").trim(),
    city: String(raw.city || "").trim(),
    region: String(raw.region || "").trim(),
    countryCode: String(raw.countryCode || "").trim().toUpperCase(),
    flagEmoji: String(raw.flagEmoji || flagFromCountryCode(raw.countryCode || "")).trim(),
    startDate,
    endDate,
    source: raw.source === "auto-location" ? "auto-location" : "manual",
    autoTracking: Boolean(raw.autoTracking || raw.source === "auto-location"),
    createdAt: Number(raw.createdAt || Date.now()),
    updatedAt: Number(raw.updatedAt || Date.now()),
    daysTotal
  };
}

function computeStaySummaries(options = stayViewOptions) {
  const viewYear = resolveViewYear(options);
  const key = JSON.stringify({ options:{ ...options, year:viewYear || options.year }, stays:stays.map((s) => [s.id, s.updatedAt, s.daysTotal, s.startDate, s.endDate, s.country, s.region, s.city, s.countryCode]) });
  if (memoStats.key === key && memoStats.value) return memoStats.value;
  const countriesMap = new Map();
  const citiesSet = new Set();

  for (const s of stays) {
    const stayDays = metricDaysForStay(s, options);
    if (!stayDays) continue;
    const countryName = s.country || "Sin país";
    const countryCode = s.countryCode || "";
    const regionName = s.region || "";
    const cityName = String(s.city || "Sin ciudad").trim() || "Sin ciudad";
    const countryKey = `${normalizeGroupText(countryName)}__${countryCode}`;
    const country = countriesMap.get(countryKey) || { key:countryKey, country:countryName, countryCode, days:0, lastDate:"", dateSet:new Set(), cities:new Map() };
    country.lastDate = [country.lastDate, stayRecordDate(s)].filter(Boolean).sort().pop() || "";

    const cityKey = `${normalizeGroupText(cityName)}__${normalizeGroupText(regionName)}__${normalizeGroupText(countryName)}__${countryCode}`;
    const city = country.cities.get(cityKey) || { key:cityKey, city:cityName, region:regionName, country:countryName, countryCode, days:0, lastDate:"", dateSet:new Set(), rangos:[] };
    city.lastDate = [city.lastDate, stayRecordDate(s)].filter(Boolean).sort().pop() || "";
    const dates = expandStayDates(s, options);
    if (dates.length) {
      dates.forEach((date) => { country.dateSet.add(date); city.dateSet.add(date); });
    } else {
      country.days += stayDays;
      city.days += stayDays;
    }
    city.rangos.push({ ...s, displayDays:stayDays });
    country.cities.set(cityKey, city);
    citiesSet.add(cityKey);
    countriesMap.set(countryKey, country);
  }

  const byCountry = Array.from(countriesMap.values()).map((country) => {
    const countryDays = country.dateSet.size ? country.days + country.dateSet.size : country.days;
    return {
      ...country,
      days:countryDays,
      dateSet:undefined,
      cities: Array.from(country.cities.values()).map((city) => ({
        ...city,
        days:city.dateSet.size ? city.days + city.dateSet.size : city.days,
        dateSet:undefined,
        rangos: [...city.rangos].sort((a, b) => String(a.startDate || "").localeCompare(String(b.startDate || "")) || a.createdAt - b.createdAt)
      })).sort(sortStayGroups)
    };
  }).sort(sortStayGroups);

  const totalDays = byCountry.reduce((sum, country) => sum + Number(country.days || 0), 0);
  memoStats = { key, value:{ totalDays, countriesCount:byCountry.length, citiesCount:citiesSet.size, dominant:byCountry[0] || null, byCountry, viewYear, yearDays:viewYear ? daysInYear(viewYear) : null } };
  return memoStats.value;
}

function clampStayRangeToYear(stay, year) {
  if (!isValidStayDate(stay?.startDate) || !isValidStayDate(stay?.endDate) || compareIsoDate(stay.endDate, stay.startDate) < 0) return null;
  const startDate = stay.startDate < yearStartIso(year) ? yearStartIso(year) : stay.startDate;
  const endDate = stay.endDate > yearEndIso(year) ? yearEndIso(year) : stay.endDate;
  if (compareIsoDate(endDate, startDate) < 0) return null;
  return { startDate, endDate };
}

function resolveCoverageWindow(year) {
  const startDate = yearStartIso(year);
  const endDate = yearEndIso(year);
  return { year, startDate, endDate, expectedDays:diffDaysInclusiveIso(startDate, endDate) };
}

function buildMergedCoverageRanges(year, sourceStays = stays) {
  const ranges = sourceStays
    .map((stay) => clampStayRangeToYear(stay, year))
    .filter(Boolean)
    .sort((a, b) => compareIsoDate(a.startDate, b.startDate) || compareIsoDate(a.endDate, b.endDate));
  const merged = [];
  for (const range of ranges) {
    const last = merged[merged.length - 1];
    if (!last) {
      merged.push({ ...range });
      continue;
    }
    if (compareIsoDate(range.startDate, addDaysIso(last.endDate, 1)) <= 0) {
      if (compareIsoDate(range.endDate, last.endDate) > 0) last.endDate = range.endDate;
      continue;
    }
    merged.push({ ...range });
  }
  return merged;
}

function computeYearCoverageSummary(year, sourceStays = stays) {
  const window = resolveCoverageWindow(year);
  const mergedRanges = buildMergedCoverageRanges(year, sourceStays);
  const gaps = [];
  let cursor = window.startDate;

  for (const range of mergedRanges) {
    if (compareIsoDate(range.startDate, cursor) > 0) {
      const gapEnd = addDaysIso(range.startDate, -1);
      gaps.push({ startDate:cursor, endDate:gapEnd, days:diffDaysInclusiveIso(cursor, gapEnd) });
    }
    const nextCursor = addDaysIso(range.endDate, 1);
    if (compareIsoDate(nextCursor, cursor) > 0) cursor = nextCursor;
  }

  if (compareIsoDate(cursor, window.endDate) <= 0) {
    gaps.push({ startDate:cursor, endDate:window.endDate, days:diffDaysInclusiveIso(cursor, window.endDate) });
  }

  const registeredDays = mergedRanges.reduce((sum, range) => sum + diffDaysInclusiveIso(range.startDate, range.endDate), 0);
  const missingDays = gaps.reduce((sum, gap) => sum + Number(gap.days || 0), 0);

  return {
    ...window,
    mergedRanges,
    gaps,
    registeredDays,
    missingDays,
    gapCount:gaps.length
  };
}

function getBirthDate() { return String(localStorage.getItem("worldBirthDate") || "").trim(); }
function persistBirthDate(date) { localStorage.setItem("worldBirthDate", date); }
function daysAlive(birthDate) { if (!birthDate) return null; const born = new Date(`${birthDate}T00:00:00Z`); const value = Math.floor((new Date() - born) / DAY_MS) + 1; return Number.isFinite(value) && value > 0 ? value : null; }
function pct(numerator, denominator) { if (!denominator) return 0; const value = (numerator / denominator) * 100; return Number.isFinite(value) ? value : 0; }

function resolveStayCountryCode(stay = {}) {
  const direct = String(stay.countryCode || "").trim().toUpperCase();
  if (/^[A-Z]{2}$/.test(direct)) return direct;
  return normalizeCountryInput(stay.country || "")?.code || "";
}

function scaleStayHeatmapValue(days, maxDays) {
  const d = Math.max(0, Number(days) || 0);
  const max = Math.max(1, Number(maxDays) || 1);
  return d ? Math.max(0.08, Math.log1p(d) / Math.log1p(max)) : 0;
}

function colorForStayHeatmap(days, maxDays) {
  const t = scaleStayHeatmapValue(days, maxDays);
  if (!t) return "rgba(255,255,255,.06)";
  const a = [56, 147, 255];
  const b = [255, 229, 92];
  const mix = a.map((v, i) => Math.round(v + (b[i] - v) * t));
  return `rgba(${mix[0]},${mix[1]},${mix[2]},${0.42 + t * 0.48})`;
}

function groupStayDaysByCountry(sourceStays = stays, options = stayViewOptions) {
  const grouped = new Map();
  for (const stay of sourceStays) {
    const days = metricDaysForStay(stay, options);
    if (!days) continue;
    const code = resolveStayCountryCode(stay);
    const label = String(stay.country || normalizeCountryInput(code)?.name || code || "Sin país").trim();
    const key = code || normalizeGroupText(label);
    const item = grouped.get(key) || { key, code, label, days:0, lastDate:"" };
    item.days += days;
    item.lastDate = [item.lastDate, stayRecordDate(stay)].filter(Boolean).sort().pop() || "";
    grouped.set(key, item);
  }
  return [...grouped.values()].sort((a, b) => b.days - a.days || a.label.localeCompare(b.label, "es"));
}

const REGIONAL_LABELS = { ES:"comunidades autónomas", CH:"cantones", BR:"estados", US:"estados" };
const REGION_CODE_ALIASES = {
  CH:{ "berna":"CH-BE", "bern":"CH-BE", "zurich":"CH-ZH", "zürich":"CH-ZH", "ginebra":"CH-GE", "geneve":"CH-GE", "genève":"CH-GE", "ticino":"CH-TI", "tesino":"CH-TI", "vaud":"CH-VD" },
  ES:{ "galicia":"ES-GA", "comunidad valenciana":"ES-VC", "valencia":"ES-VC", "cataluna":"ES-CT", "cataluña":"ES-CT", "andalucia":"ES-AN", "andalucía":"ES-AN", "madrid":"ES-MD", "comunidad de madrid":"ES-MD", "pais vasco":"ES-PV", "país vasco":"ES-PV", "canarias":"ES-CN", "islas canarias":"ES-CN" },
  BR:{ "sao paulo":"BR-SP", "são paulo":"BR-SP", "rio de janeiro":"BR-RJ", "bahia":"BR-BA", "minas gerais":"BR-MG", "parana":"BR-PR", "paraná":"BR-PR" },
  US:{ "california":"US-CA", "new york":"US-NY", "nueva york":"US-NY", "florida":"US-FL", "texas":"US-TX", "illinois":"US-IL", "washington":"US-WA" }
};

function normalizeRegionCode(countryCode, region = "") {
  const code = String(countryCode || "").toUpperCase();
  const raw = String(region || "").trim();
  const upper = raw.toUpperCase();
  if (/^[A-Z]{2}-[A-Z0-9]{1,3}$/.test(upper)) return upper;
  return REGION_CODE_ALIASES[code]?.[normalizeGroupText(raw)] || "";
}

function groupStayDaysByRegion(countryCode, sourceStays = stays, options = stayViewOptions) {
  const targetCode = String(countryCode || "").toUpperCase();
  const grouped = new Map();
  for (const stay of sourceStays) {
    if (resolveStayCountryCode(stay) !== targetCode) continue;
    const region = String(stay.region || "").trim();
    if (!region) continue;
    const days = metricDaysForStay(stay, options);
    if (!days) continue;
    const regionCode = normalizeRegionCode(targetCode, region);
    const key = regionCode || normalizeGroupText(region);
    const item = grouped.get(key) || { key, code:regionCode, region, days:0, lastDate:"" };
    item.days += days;
    item.lastDate = [item.lastDate, stayRecordDate(stay)].filter(Boolean).sort().pop() || "";
    grouped.set(key, item);
  }
  return [...grouped.values()].sort((a, b) => b.days - a.days || a.region.localeCompare(b.region, "es"));
}

async function renderRegionalMap(country) {
  const container = $("[data-world-stays-heatmap]");
  if (!container) return;
  const label = REGIONAL_LABELS[country.code] || "regiones";
  const regions = groupStayDaysByRegion(country.code);
  const maxDays = Math.max(...regions.map((r) => r.days), 1);
  container.innerHTML = `<div class="world-stay-heatmap-top world-stay-heatmap-top--regional"><div><span>🗺️ ${esc(country.label)} · ${esc(label)}</span><strong>${flagFromCountryCode(country.code)} ${esc(country.label)} · ${esc(label)}</strong></div><button type="button" data-world-stay-heatmap-back>← Mundo</button></div><div class="world-stay-heatmap-chart world-stay-heatmap-chart--regional" data-world-stay-region-map></div><small class="world-stay-heatmap-note">Escala logarítmica azul → amarillo según días registrados.</small>`;
  const host = container.querySelector("[data-world-stay-region-map]");
  const rendered = await renderRegionHeatmap(host, country.code, regions.map((r) => ({ code:r.code || r.key, label:r.region, value:scaleStayHeatmapValue(r.days, maxDays), rawValue:r.days })));
  if (!rendered) {
    host.innerHTML = `<div class="world-stay-regional-fallback"><p>Mapa regional no disponible para este país</p><button type="button" data-world-stay-heatmap-back>← Mundo</button></div>`;
  }
}

async function renderWorldStayHeatmap(stats = computeStaySummaries()) {
  const container = $("[data-world-stays-heatmap]");
  if (!container) return;
  if (activeStayHeatmapCountry) {
    await renderRegionalMap(activeStayHeatmapCountry);
    return;
  }
  const countries = groupStayDaysByCountry(stays, stayViewOptions);
  const maxDays = Math.max(...countries.map((c) => c.days), 1);
  container.innerHTML = `<div class="world-stay-heatmap-top"><div><span>🗺️ Heatmap de estancias</span><strong>${stats.countriesCount} país${stats.countriesCount === 1 ? "" : "es"}</strong></div></div><div class="world-stay-heatmap-chart" data-world-stay-map></div><small class="world-stay-heatmap-note">Escala logarítmica: incluso 1 día queda visible; amarillo indica más días.</small>`;
  await renderCountryHeatmap(container.querySelector("[data-world-stay-map]"), countries.map((c) => ({ code:c.code, label:c.label, value:scaleStayHeatmapValue(c.days, maxDays), rawValue:c.days })), { showTooltip:false, showCallouts:false, tooltipNoun:"días", onCountryClick:(country) => {
    const code = String(country.code || "").toUpperCase();
    if (!code) return;
    activeStayHeatmapCountry = { code, label:country.label || normalizeCountryInput(code)?.name || code };
    renderWorldStayHeatmap(stats);
  } });
}

function renderDistribution(byCountry = [], totalDays = 0) {
  const segs = byCountry.map((country, idx) => {
    const colorClass = `world-dist-color-${(idx % 8) + 1}`;
    const ratio = totalDays ? pct(country.days, totalDays) : 0;
    return `<span class="world-dist-seg ${colorClass}" style="width:${Math.max(2, ratio).toFixed(2)}%" title="${esc(country.country)} · ${country.days} días"><span aria-hidden="true">${flagFromCountryCode(country.countryCode)}</span></span>`;
  }).join("");
  const legend = byCountry.map((country, idx) => {
    const colorClass = `world-dist-color-${(idx % 8) + 1}`;
    return `<li class="world-dist-legend-item"><span class="world-dot ${colorClass}"></span><span class="world-dist-label">${flagFromCountryCode(country.countryCode)} ${esc(country.country)}</span><span class="world-dist-pct">${pct(country.days, totalDays).toFixed(2)}%</span></li>`;
  }).join("");
  return `<div class="world-dist-wrap"><div class="world-dist-bar" role="img" aria-label="Distribución de estancias por país">${segs || '<span class="world-dist-seg world-dist-color-1" style="width:100%">—</span>'}</div><ul class="world-dist-legend">${legend}</ul></div>`;
}

function compareStayOverlapPriority(a, b) {
  return Number(a.updatedAt || 0) - Number(b.updatedAt || 0)
    || Number(a.createdAt || 0) - Number(b.createdAt || 0)
    || String(a.id || "").localeCompare(String(b.id || ""), "es");
}

function isSpainCountry(country = {}) {
  const code = String(country.countryCode || country.code || "").trim().toUpperCase();
  if (code === "ES") return true;
  return normalizeCountryInput(country.country || country.label || "")?.code === "ES";
}

function computeFullYearDistribution(year, sourceStays = stays) {
  const coverage = computeYearCoverageSummary(year, sourceStays);
  const yearDays = coverage.expectedDays;
  const yearOptions = { ...stayViewOptions, scope:"chosenYear", year };
  const dayOwners = new Map();
  const relevantStays = sourceStays
    .filter((stay) => metricDaysForStay(stay, yearOptions) > 0)
    .sort(compareStayOverlapPriority);

  for (const stay of relevantStays) {
    const dates = expandStayDates(stay, yearOptions);
    if (!dates.length) continue;
    const countryCode = resolveStayCountryCode(stay);
    const country = String(stay.country || normalizeCountryInput(countryCode)?.name || countryCode || "Sin país").trim();
    for (const date of dates) dayOwners.set(date, { countryCode, country });
  }

  const byCountryMap = new Map();
  for (const owner of dayOwners.values()) {
    const key = `${owner.countryCode || normalizeGroupText(owner.country)}__${normalizeGroupText(owner.country)}`;
    const item = byCountryMap.get(key) || { key, countryCode:owner.countryCode, country:owner.country, days:0 };
    item.days += 1;
    byCountryMap.set(key, item);
  }

  const byCountry = [...byCountryMap.values()]
    .sort((a, b) => b.days - a.days || a.country.localeCompare(b.country, "es"));
  const registeredDays = coverage.registeredDays;
  const unregisteredDays = coverage.missingDays;
  const spainDays = byCountry.reduce((sum, country) => sum + (isSpainCountry(country) ? Number(country.days || 0) : 0), 0);
  const abroadDays = Math.max(0, registeredDays - spainDays);

  return {
    year,
    yearDays,
    registeredDays,
    unregisteredDays,
    byCountry,
    displayItems: unregisteredDays ? [...byCountry, { key:"__unregistered__", countryCode:"", country:"Sin registrar", days:unregisteredDays, isUnregistered:true }] : byCountry,
    fiscal: {
      spainDays,
      abroadDays,
      unregisteredDays,
      missingForSpain183: Math.max(0, 183 - spainDays),
      missingForAbroad183: Math.max(0, 183 - abroadDays)
    },
    coverage
  };
}

function renderFullYearDistribution(summary) {
  if (!summary) return "";
  const segs = summary.displayItems.map((country, idx) => {
    const colorClass = country.isUnregistered ? "world-dist-color-rest" : `world-dist-color-${(idx % 8) + 1}`;
    const ratio = pct(country.days, summary.yearDays);
    const icon = country.isUnregistered ? "◌" : flagFromCountryCode(country.countryCode);
    return `<span class="world-dist-seg ${colorClass}" style="width:${Math.max(1, ratio).toFixed(2)}%" title="${esc(country.country)} · ${country.days} días · ${ratio.toFixed(2)}%"><span aria-hidden="true">${icon}</span></span>`;
  }).join("");
  const legend = summary.displayItems.map((country, idx) => {
    const colorClass = country.isUnregistered ? "world-dist-color-rest" : `world-dist-color-${(idx % 8) + 1}`;
    const icon = country.isUnregistered ? "◌" : flagFromCountryCode(country.countryCode);
    return `<li class="world-dist-legend-item"><span class="world-dot ${colorClass}"></span><span class="world-dist-label">${icon} ${esc(country.country)}</span><span class="world-dist-meta">${formatDayLabel(country.days)} · ${pct(country.days, summary.yearDays).toFixed(2)}%</span></li>`;
  }).join("");
  return `<section class="world-year-summary-card" aria-label="Sobre el año completo"><div class="world-year-summary-head"><strong>📅 Sobre el año completo</strong><small>Base real: ${summary.yearDays} días en ${summary.year}.</small></div><div class="world-dist-wrap world-dist-wrap--full-year"><div class="world-dist-bar" role="img" aria-label="Distribución de estancias sobre el año completo">${segs || '<span class="world-dist-seg world-dist-color-rest" style="width:100%">—</span>'}</div><ul class="world-dist-legend">${legend}</ul></div></section>`;
}

function renderSpainFiscalCard(summary) {
  if (!summary) return "";
  const fiscal = summary.fiscal;
  const targetDateLine = (missingDays) => {
    const date = formatDateLongLocal(addDaysLocal(new Date(), missingDays));
    return date ? `Alcanzarás los 183 días el <strong>${esc(date)}</strong>` : "";
  };
  const spainLine = fiscal.missingForSpain183 > 0
    ? `<strong>Faltan ${formatDayLabel(fiscal.missingForSpain183)} en España</strong><span>${targetDateLine(fiscal.missingForSpain183)}</span>`
    : "España ya alcanza o supera 183 días.";
  const abroadLine = fiscal.missingForAbroad183 > 0
    ? `<strong>Faltan ${formatDayLabel(fiscal.missingForAbroad183)} fuera de España</strong><span>${targetDateLine(fiscal.missingForAbroad183)}</span>`
    : "Fuera de España ya alcanza o supera 183 días.";
  return `<section class="world-year-summary-card world-year-summary-card--fiscal" aria-label="Control fiscal España"><div class="world-year-summary-head"><strong>🧾 Control fiscal España</strong><small>Contador orientativo. No constituye una decisión legal.</small></div><div class="world-fiscal-grid"><div class="world-fiscal-stat"><span>España</span><strong>${formatDayLabel(fiscal.spainDays)}</strong></div><div class="world-fiscal-stat"><span>Fuera de España</span><strong>${formatDayLabel(fiscal.abroadDays)}</strong></div><div class="world-fiscal-stat"><span>Sin registrar</span><strong>${formatDayLabel(fiscal.unregisteredDays)}</strong></div></div><div class="world-fiscal-copy"><p>${spainLine}</p>
  <p>${abroadLine}</p></div></section>`;
}

function renderYearSummaryPanel(summary) {
  if (!summary) return "";
  return `<details class="world-year-summary-panel" aria-label="Año fiscal">
    <summary class="world-year-summary-panel-summary">Año fiscal</summary>
    <div class="world-year-summary-panel-body">${renderFullYearDistribution(summary)}${renderSpainFiscalCard(summary)}</div>
  </details>`;
}

async function mergeStayRecord(payload) {
  const uid = getCurrentUserDataRootKey() || auth.currentUser?.uid;
  if (!uid || !payload?.id) throw new Error("world-stay-no-session");
  await update(ref(db, firebasePaths.worldStays(uid)), { [payload.id]: payload });
}

function isStayCoveringDate(stay, date) {
  return isValidStayDate(stay?.startDate) && isValidStayDate(stay?.endDate) && compareIsoDate(stay.startDate, date) <= 0 && compareIsoDate(stay.endDate, date) >= 0;
}

function buildContiguousRanges(dates = []) {
  const sorted = [...new Set(dates)].filter(isValidStayDate).sort();
  const ranges = [];
  for (const date of sorted) {
    const last = ranges[ranges.length - 1];
    if (last && addDaysIso(last.endDate, 1) === date) last.endDate = date;
    else ranges.push({ startDate:date, endDate:date });
  }
  return ranges;
}

function buildDatedUnionRecords(records = [], target = {}) {
  const dated = records.filter((stay) => isValidStayDate(stay.startDate) && isValidStayDate(stay.endDate) && compareIsoDate(stay.endDate, stay.startDate) >= 0);
  const undated = records.filter((stay) => !dated.includes(stay));
  const dates = dated.flatMap((stay) => expandStayDates(stay, { ...stayViewOptions, scope:"life" }));
  const ranges = buildContiguousRanges(dates);
  const now = Date.now();
  const usedIds = new Set();
  const updates = {};
  ranges.forEach((range, index) => {
    const base = dated[index] || dated[0] || {};
    const id = base.id && !usedIds.has(base.id) ? base.id : toId();
    usedIds.add(id);
    updates[id] = normalizeStay({ ...base, ...target, id, startDate:range.startDate, endDate:range.endDate, daysTotal:calcInclusiveDays(range.startDate, range.endDate), updatedAt:now, createdAt:base.createdAt || now });
  });
  dated.forEach((stay) => { if (stay.id && !usedIds.has(stay.id)) updates[stay.id] = null; });
  undated.forEach((stay) => { if (stay.id) updates[stay.id] = normalizeStay({ ...stay, ...target, updatedAt:now }); });
  return updates;
}

async function overwriteStayDayWithPlace(place, date) {
  const uid = getCurrentUserDataRootKey() || auth.currentUser?.uid;
  if (!uid) return null;
  const now = Date.now();
  const updates = {};
  let replacementId = null;
  stays.filter((stay) => isStayCoveringDate(stay, date)).forEach((stay) => {
    if (stay.startDate === date && stay.endDate === date && !replacementId) {
      replacementId = stay.id;
      return;
    }
    if (stay.startDate === date && stay.endDate === date) {
      updates[stay.id] = null;
      return;
    }
    if (stay.startDate === date) {
      const nextStart = addDaysIso(date, 1);
      updates[stay.id] = normalizeStay({ ...stay, startDate:nextStart, daysTotal:calcInclusiveDays(nextStart, stay.endDate, stay.daysTotal), updatedAt:now });
      return;
    }
    if (stay.endDate === date) {
      const prevEnd = addDaysIso(date, -1);
      updates[stay.id] = normalizeStay({ ...stay, endDate:prevEnd, daysTotal:calcInclusiveDays(stay.startDate, prevEnd, stay.daysTotal), updatedAt:now });
      return;
    }
    const prevEnd = addDaysIso(date, -1);
    const nextStart = addDaysIso(date, 1);
    updates[stay.id] = normalizeStay({ ...stay, endDate:prevEnd, daysTotal:calcInclusiveDays(stay.startDate, prevEnd, stay.daysTotal), updatedAt:now });
    const rightId = toId();
    updates[rightId] = normalizeStay({ ...stay, id:rightId, startDate:nextStart, endDate:stay.endDate, daysTotal:calcInclusiveDays(nextStart, stay.endDate, stay.daysTotal), createdAt:now, updatedAt:now });
  });
  const id = replacementId || toId();
  const payload = normalizeStay({ id, source:"auto-location", autoTracking:true, city:place.city, region:place.region, country:place.country, countryCode:place.countryCode, flagEmoji:flagFromCountryCode(place.countryCode), startDate:date, endDate:date, createdAt:stays.find((stay) => stay.id === replacementId)?.createdAt || now, updatedAt:now });
  updates[id] = payload;
  await update(ref(db, `v2/users/${uid}/world/stays`), updates);
  return payload;
}

async function combineCityInto(sourceKey, countryKey) {
  const uid = getCurrentUserDataRootKey() || auth.currentUser?.uid;
  if (!uid) return;
  const country = computeStaySummaries().byCountry.find((item) => item.key === countryKey);
  const sourceCity = country?.cities.find((city) => city.key === sourceKey);
  if (!country || !sourceCity) return;
  const destinations = country.cities.filter((city) => city.key !== sourceKey);
  if (!destinations.length) {
    window.alert("No hay otra ciudad en este país para combinar.");
    return;
  }
  const destinationLines = destinations.map((city, index) => `${index + 1}. ${formatLocationLine(city.city, city.region, city.country)}`).join("\n");
  const choice = window.prompt(`Elige ciudad destino:\n${destinationLines}`);
  if (!choice) return;
  const target = destinations[Number(choice) - 1];
  if (!target) return window.alert("Selección no válida.");
  if (!window.confirm(`¿Combinar ${sourceCity.city} con ${target.city}? Esta acción unirá sus registros.`)) return;
  const targetFields = { city:target.city, region:target.region, country:target.country, countryCode:target.countryCode, flagEmoji:flagFromCountryCode(target.countryCode) };
  const records = [...sourceCity.rangos, ...target.rangos].map((stay) => normalizeStay({ ...stay, ...targetFields }));
  const updates = buildDatedUnionRecords(records, targetFields);
  await update(ref(db, `v2/users/${uid}/world/stays`), updates);
  memoStats = { key:"", value:null };
  render();
}

function renderStayViewControls(stats) {
  const currentYear = new Date().getFullYear();
  const selectedYear = Number(stayViewOptions.year || currentYear);
  return `<details class="world-stays-controls" aria-label="Filtros de estancias">
    <summary class="world-stays-controls-summary">Filtros de estancias</summary>
    <div class="world-stays-controls-body">
    <div class="world-stays-filter-group" role="group" aria-label="Periodo">
      <button type="button" class="world-stays-filter ${stayViewOptions.scope === "life" ? "active" : ""}" data-world-stay-scope="life">Vida total</button>
      <button type="button" class="world-stays-filter ${stayViewOptions.scope === "currentYear" ? "active" : ""}" data-world-stay-scope="currentYear">Año actual</button>
      <button type="button" class="world-stays-filter ${stayViewOptions.scope === "chosenYear" ? "active" : ""}" data-world-stay-scope="chosenYear">Año elegido</button>
      <input class="world-stays-year-input" type="number" min="1900" max="2100" value="${esc(selectedYear)}" data-world-stay-year aria-label="Año elegido">
    </div>
    <div class="world-stays-filter-group" role="group" aria-label="Métricas visibles">
      <button type="button" class="world-stays-filter ${stayViewOptions.showDays ? "active" : ""}" data-world-stay-toggle="showDays">Días</button>
      <button type="button" class="world-stays-filter ${stayViewOptions.showLifePct ? "active" : ""}" data-world-stay-toggle="showLifePct">% vida</button>
      <button type="button" class="world-stays-filter ${stayViewOptions.showYearPct ? "active" : ""}" data-world-stay-toggle="showYearPct">% del año</button>
    </div>
    <div class="world-stays-filter-group" role="group" aria-label="Tipo de vista y orden">
      <button type="button" class="world-stays-filter ${stayViewOptions.view === "countryCities" ? "active" : ""}" data-world-stay-view="countryCities">País → ciudades</button>
      <button type="button" class="world-stays-filter ${stayViewOptions.view === "countriesOnly" ? "active" : ""}" data-world-stay-view="countriesOnly">Solo países</button>
      <span class="world-stays-order-label">Orden</span>
      <button type="button" class="world-stays-filter ${stayViewOptions.sort === "days" ? "active" : ""}" data-world-stay-sort="days">Días</button>
      <button type="button" class="world-stays-filter ${stayViewOptions.sort === "lastDate" ? "active" : ""}" data-world-stay-sort="lastDate">Última fecha</button>
    </div>
    ${stats.viewYear ? `<small class="world-stays-scope-note">Mostrando días dentro de ${stats.viewYear} (${stats.yearDays} días).</small>` : ""}
    </div>
  </details>`;
}

function formatGapLine(gap) {
  if (!gap?.startDate || !gap?.endDate) return "";
  if (gap.startDate === gap.endDate) return `Sin constancia: ${fmtDate(gap.startDate)}`;
  return `Sin constancia: del ${fmtDate(gap.startDate)} al ${fmtDate(gap.endDate)}`;
}

function renderCoverageWarning(coverage) {
  if (!coverage) return "";
  if (!coverage.missingDays) {
    return `<div class="world-stays-warning-block world-stays-warning-block--ok">
      <strong>✅ Todas las fechas del periodo están registradas</strong>
      <small>Base revisada: ${coverage.expectedDays} días de ${coverage.year}.</small>
    </div>`;
  }
  const visibleGaps = stayWarningState.showAllGaps ? coverage.gaps : coverage.gaps.slice(0, 5);
  const toggleButton = coverage.gaps.length > 5
    ? `<button type="button" class="world-stays-warning-toggle" data-world-stay-gap-toggle>${stayWarningState.showAllGaps ? "Mostrar menos" : "Ver todos los huecos"}</button>`
    : "";
  return `<div class="world-stays-warning-block">
    <strong>⚠️ Faltan ${coverage.missingDays} días por registrar</strong>
    <small>Hay ${coverage.gapCount} huecos temporales sin constancia.</small>
    <div class="world-stays-warning-gap-list">${visibleGaps.map((gap) => `<button type="button" class="world-stays-warning-gap" data-world-stay-gap-start="${esc(gap.startDate)}" data-world-stay-gap-end="${esc(gap.endDate)}">${esc(formatGapLine(gap))}</button>`).join("")}</div>
    ${toggleButton}
  </div>`;
}

function renderAutoWarningBlock() {
  if (!stayWarningState.autoMessage) return "";
  const tone = stayWarningState.autoTone === "success" ? "ok" : (stayWarningState.autoTone === "progress" ? "progress" : "warning");
  return `<div class="world-stays-warning-block world-stays-warning-block--auto" data-tone="${esc(tone)}">
    <strong>${esc(stayWarningState.autoMessage)}</strong>
    ${(tone === "warning" || tone === "progress") ? `<div class="world-stays-warning-actions"><button type="button" data-world-auto-stay-retry>Reintentar ubicación</button><button type="button" data-world-force-auto-stay>Registrar ubicación actual</button></div>` : "" }
  </div>`;
}

function renderStayWarningPanel(stats = computeStaySummaries()) {
  const node = $("[data-world-stays-warning]");
  if (!node) return;
  const coverage = stats.viewYear ? computeYearCoverageSummary(stats.viewYear) : null;
  const parts = [renderCoverageWarning(coverage), renderAutoWarningBlock()].filter(Boolean);
  const hasCoverageGaps = Boolean(coverage?.missingDays);
  const tone = !hasCoverageGaps && (!stayWarningState.autoMessage || stayWarningState.autoTone === "success") ? "ok" : "warning";
  node.dataset.tone = tone;
  node.classList.toggle("is-hidden", !parts.length);
  node.innerHTML = parts.join("");
}

function render() {
  const mount = $("[data-world-stays-summary]");
  if (!mount) return;
  const stats = computeStaySummaries();
  const fullYearSummary = stats.viewYear ? computeFullYearDistribution(stats.viewYear) : null;
  const latestStay = getLatestStayRecord();
  const latestPlace = latestStay ? formatLocationLine(latestStay.city, latestStay.region, latestStay.country) : "Sin registros todavía";
  const latestDate = latestStay ? stayRecordDate(latestStay) : "—";
  const born = getBirthDate();
  const alive = daysAlive(born);
  const dominant = stats.dominant;
  const birthLine = born || "No definida";
  const countries = stats.byCountry.map((country) => {
    const isCollapsed = !collapsedCountries.has(country.key);
    const countryMetrics = buildMetricSegments(country.days, alive, stats.yearDays);
    const cities = stayViewOptions.view === "countriesOnly" ? "" : country.cities.map((city) => {
      const cityMetrics = buildMetricSegments(city.days, alive, stats.yearDays);
      const cityKey = `${country.key}::${normalizeGroupText(city.city)}::${normalizeGroupText(city.region)}`;
      const rows = city.rangos.map((stay) => {
        const rangeDays = Number(stay.displayDays || 0);
        const rangeMetrics = buildMetricSegments(rangeDays, alive, stats.yearDays);
        const dateLine = stay.startDate && stay.endDate ? `${fmtDate(stay.startDate)} → ${fmtDate(stay.endDate)}` : "Sin fechas exactas";
        return `<li class="world-stays-entry"><div class="world-stays-entry-top"><span class="world-stays-entry-main">${esc(dateLine)}${rangeMetrics.length ? ` · ${esc(rangeMetrics.join(" · "))}` : ""}</span><div class="world-stays-entry-actions"><button type="button" data-world-stay-edit="${esc(stay.id)}" aria-label="Editar rango">✏️</button><button type="button" data-world-stay-delete="${esc(stay.id)}" aria-label="Eliminar rango">🗑️</button></div></div></li>`;
      }).join("");
      return `<li class="world-stays-city-item"><details class="world-stays-city-card" ${expandedCities.has(cityKey) ? "open" : ""} data-city-key="${esc(cityKey)}"><summary class="world-stays-city-summary"><div class="world-stays-city-main">${esc(city.city)}${cityMetrics.length ? ` · ${esc(cityMetrics.join(" · "))}` : ""}</div><small class="world-stays-city-location">${esc(formatLocationLine(city.city, city.region, city.country))}</small></summary><div class="world-stays-city-actions"><button type="button" data-world-city-combine="${esc(city.key)}" data-world-country-key="${esc(country.key)}">Combinar</button></div><ul class="world-stays-entry-list">${rows}</ul></details></li>`;
    }).join("");
    return `<details class="world-stays-country" ${isCollapsed ? "" : "open"} data-country-key="${esc(country.key)}"><summary><span class="world-stays-country-main">${flagFromCountryCode(country.countryCode)} ${esc(country.country)}${countryMetrics.length ? ` · ${esc(countryMetrics.join(" · "))}` : ""} ▾</span></summary>${stayViewOptions.view === "countriesOnly" ? "" : `<ul class="world-stays-city-list">${cities || '<li class="world-stays-city-item">Sin ciudad registrada.</li>'}</ul>`}</details>`;
  }).join("");
  mount.innerHTML = `<div class="world-stays-head"><h3>Estancias</h3><button type="button" class="world-add-btn" data-world-stay-action="open-modal">+ Añadir estancia</button></div><div class="world-stays-warning is-hidden" data-world-stays-warning aria-live="polite"></div><div class="world-birth-compact"><span>🎂 Nacimiento: ${esc(birthLine)}</span><button type="button" data-world-set-birthdate>Editar</button></div>${renderStayViewControls(stats)}<button type="button" class="world-pill world-current-location-kpi" data-world-force-auto-stay><span class="world-current-location-title">📍 Lugar actual</span><strong>${esc(latestPlace)}</strong><small>Último registro: ${esc(latestDate)}</small></button><section class="world-stay-heatmap-card" data-world-stays-heatmap aria-label="Heatmap de estancias"></section>
  
  <div class="world-kpis world-kpis-compact">
  
    <div class="world-pill">
    <span>📅 ${formatDayLabel(stats.totalDays)}</span></div>
    
    <div class="world-pill">
    <span>🌍 ${stats.countriesCount} país${stats.countriesCount === 1 ? "" : "es"}</span></div>
    
    <div class="world-pill"><span>🏙️ ${stats.citiesCount} ciudad${stats.citiesCount === 1 ? "" : "es"}</span></div>
    

  
  </div>
  
      <div class="world-pill"><span>👑 ${dominant ? `${flagFromCountryCode(dominant.countryCode)} ${esc(dominant.country)}` : "-"}</span></div>
      
  ${renderDistribution(stats.byCountry, stats.totalDays)}${renderYearSummaryPanel(fullYearSummary)}<div class="world-stays-countries">${countries || '<div class="world-stays-empty">Sin estancias para este filtro.</div>'}</div>`;
  renderStayWarningPanel(stats);
  renderWorldStayHeatmap(stats).catch((error) => console.error("[world:stays:heatmap:error]", error));
  const btn = mount.querySelector("[data-world-stay-action='open-modal']");
  if (btn) btn.onclick = () => openWorldStayModal();
}

function fillStayForm(payload = {}) {
  const setField = (selector, value = "") => { const input = document.querySelector(selector); if (input) input.value = value; };
  setField("[data-world-stay-search]", "");
  setField("[data-world-stay-city]", payload.city || "");
  setField("[data-world-stay-region]", payload.region || "");
  setField("[data-world-stay-country]", payload.country || "");
  setField("[data-world-stay-country-code]", payload.countryCode || "");
  setField("[data-world-stay-flag]", payload.flagEmoji || flagFromCountryCode(payload.countryCode || ""));
  if ("startDate" in payload) setField("[data-world-stay-start]", payload.startDate || "");
  if ("endDate" in payload) setField("[data-world-stay-end]", payload.endDate || "");
  if ("daysTotal" in payload) setField("[data-world-stay-total-days]", payload.daysTotal || "");
}

function renderSearchResults(items = []) { searchResults = items; const box = document.querySelector("[data-world-stay-search-results]"); if (!box) return; box.hidden = !items.length; box.innerHTML = items.map((r, idx) => `<button type="button" class="world-stay-search-item" data-world-stay-suggest="${idx}">${esc(r.display_name)}</button>`).join(""); }
async function searchPlace(query) { if (searchAbortController) searchAbortController.abort(); searchAbortController = new AbortController(); const u = new URL("https://nominatim.openstreetmap.org/search"); u.searchParams.set("q", query); u.searchParams.set("format", "jsonv2"); u.searchParams.set("addressdetails", "1"); u.searchParams.set("limit", "8"); console.debug("[world:stays:search:start]", { query }); const raw = await (await fetch(u, { signal:searchAbortController.signal })).json(); console.debug("[world:stays:search:results]", { query, total:raw.length }); return raw; }

function openModal(stay = null) {
  const isEditing = Boolean(stay?.id);
  if (document.querySelector("[data-world-stay-modal]")) return;
  activeEditStayId = stay?.id || null;
  const modal = document.createElement("div");
  modal.setAttribute("data-world-stay-modal", "");
  modal.className = "world-stay-modal is-open";
  modal.dataset.pendingStayId = stay?.id || toId();
  modal.innerHTML = `<div class="world-stay-modal__backdrop" data-world-stay-close></div><section class="world-sheet world-stay-modal__sheet"><div class="world-sheet-header"><h3>${isEditing ? "Editar estancia" : "Añadir estancia"}</h3><button type="button" class="world-stay-close-x" data-world-stay-close aria-label="Cerrar">✕</button></div><div class="world-stay-block"><input data-world-stay-search placeholder="Buscar ciudad, país o dirección"><button type="button" class="world-optional-location-btn" data-world-use-current>Usar ubicación actual</button><div class="world-stay-search-results" data-world-stay-search-results hidden></div></div><div class="world-inline-2"><input data-world-stay-city placeholder="Ciudad"><input data-world-stay-region placeholder="Región"></div><div class="world-inline-2"><input data-world-stay-country placeholder="País"><input data-world-stay-flag placeholder="Bandera"></div><input data-world-stay-country-code hidden><div class="world-inline-2"><input type="date" data-world-stay-start><input type="date" data-world-stay-end></div><div class="world-inline-2"><input inputmode="numeric" data-world-stay-total-days placeholder="Días totales"></div><p class="hint" role="alert" data-world-stay-save-error></p><button type="button" class="world-save" data-world-stay-save>Guardar</button></section>`;
  document.body.appendChild(modal);
  fillStayForm(stay || {});
}
const closeModal = () => document.querySelector("[data-world-stay-modal]")?.remove();
const openWorldStayModal = (stay = null) => openModal(stay);
function setAutoStayWarning(message = "", tone = "warning") {
  stayWarningState.autoMessage = String(message || "").trim();
  stayWarningState.autoTone = tone;
  renderStayWarningPanel();
}

function renderAutoStayWarning(message = "") {
  setAutoStayWarning(message, "warning");
}

const showCompactWarning = (message = "", tone = "warning") => setAutoStayWarning(message, tone);
const normalizeText = (value = "") => String(value || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
function buildLocationComparisonKey(place = {}) {
  const countryCode = normalizeText(place.countryCode || "");
  const cityLike = normalizeText(place.city || place.region || "");
  return `${countryCode}__${cityLike}`;
}
async function reverseGeocode(lat, lon) {
  const u = new URL("https://nominatim.openstreetmap.org/reverse");
  u.searchParams.set("lat", String(lat));
  u.searchParams.set("lon", String(lon));
  u.searchParams.set("format", "jsonv2");
  u.searchParams.set("addressdetails", "1");
  const raw = await (await fetch(u)).json();
  const a = raw?.address || {};
  const city = String(a.city || a.town || a.village || a.municipality || a.county || a.region || "Ubicación actual").trim();
  return { city, region:String(a.state || a.region || a.county || "").trim(), country:String(a.country || "").trim(), countryCode:String(a.country_code || "").trim().toUpperCase() };
}

async function ensureAutoStayToday({ force = false } = {}) {
  if (autoStayInFlight) return;
  const uid = getCurrentUserDataRootKey() || auth.currentUser?.uid;
  if (!uid) return;
  const checkPath = `v2/users/${uid}/world/staysMeta/lastAutoLocationCheckDate`;
  const lastCheck = localStorage.getItem(checkPath);
  const today = todayIso();
  if (!force && lastCheck === today) return;
  autoStayInFlight = true;
  console.debug("[world:stays:auto:start]", { force, today, lastCheck });
  try {
    if (!window.isSecureContext || !navigator.geolocation) throw new Error("Geolocalización no disponible");
    const coords = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition((pos) => resolve({ lat:Number(pos.coords.latitude), lon:Number(pos.coords.longitude) }), (err) => reject(new Error(err?.message || "permiso denegado")), { enableHighAccuracy:true, maximumAge:60000, timeout:12000 }));
    console.debug("[world:stays:auto:coords]", coords);
    const place = await reverseGeocode(coords.lat, coords.lon);
    console.debug("[world:stays:auto:reverse]", place);
    if (!place.country) throw new Error("No se pudo detectar el país de la ubicación actual");
    const now = Date.now();
    const todayStay = todayIso();
    if (force) {
      const payload = await overwriteStayDayWithPlace(place, todayStay);
      console.debug("[world:stays:auto:force-overwrite]", { stayId:payload?.id || null, date:todayStay, city:place.city, country:place.country });
      localStorage.setItem(checkPath, today);
      lastAutoStayError = null;
      setAutoStayWarning("", "warning");
      return;
    }
    const autos = stays.filter((s) => s.source === "auto-location").sort((a, b) => Number(b.createdAt || 0) - Number(a.createdAt || 0) || String(b.endDate || "").localeCompare(String(a.endDate || "")));
    const last = autos[0] || null;
    console.debug("[world:stays:auto:last]", { stayId:last?.id || null, city:last?.city || "", countryCode:last?.countryCode || "", endDate:last?.endDate || "" });
    if (!last) {
      const payload = normalizeStay({ id:toId(), source:"auto-location", autoTracking:true, city:place.city, region:place.region, country:place.country, countryCode:place.countryCode, flagEmoji:flagFromCountryCode(place.countryCode), startDate:todayStay, endDate:todayStay, createdAt:now, updatedAt:now });
      await mergeStayRecord(payload);
      console.debug("[world:stays:auto:new-location]", { stayId:payload.id, city:payload.city, country:payload.country });
    } else {
      const same = buildLocationComparisonKey(last) === buildLocationComparisonKey(place);
      if (same) {
        if (last.endDate !== todayStay) {
          await mergeStayRecord({ ...last, endDate:todayStay, daysTotal:calcInclusiveDays(last.startDate, todayStay, last.daysTotal), updatedAt:now });
          console.debug("[world:stays:auto:same-location:update]", { stayId:last.id, endDate:todayStay });
        }
      } else {
        const prevEndDate = addDaysIso(todayStay, -1);
        const closedPrev = { ...last, endDate:prevEndDate, daysTotal:calcInclusiveDays(last.startDate, prevEndDate, last.daysTotal), updatedAt:now };
        await mergeStayRecord(closedPrev);
        console.debug("[world:stays:auto:new-location]", { closedStayId:closedPrev.id, endDate:prevEndDate });
        const nextPayload = normalizeStay({ id:toId(), source:"auto-location", autoTracking:true, city:place.city, region:place.region, country:place.country, countryCode:place.countryCode, flagEmoji:flagFromCountryCode(place.countryCode), startDate:todayStay, endDate:todayStay, createdAt:now, updatedAt:now });
        await mergeStayRecord(nextPayload);
        console.debug("[world:stays:auto:new-location]", { stayId:nextPayload.id, city:nextPayload.city, country:nextPayload.country });
      }
    }
    localStorage.setItem(checkPath, today);
    console.debug("[world:stays:auto:save:ok]", { day:today });
    lastAutoStayError = null;
    setAutoStayWarning("", "warning");
  } catch (error) {
    lastAutoStayError = String(error?.message || "error");
    console.warn("[world:stays:auto:error]", lastAutoStayError);
    renderAutoStayWarning(`No se pudo registrar ubicación automática: ${lastAutoStayError}`);
  } finally {
    autoStayInFlight = false;
  }
}

async function registerAutoStayFromCurrentLocation() {
  if (autoStayInFlight) return;
  setAutoStayWarning("Registrando ubicación…", "progress");
  await ensureAutoStayToday({ force:true });
  if (lastAutoStayError) {
    renderAutoStayWarning(`No se pudo registrar ubicación actual: ${lastAutoStayError}`);
    return;
  }
  setAutoStayWarning("✅ Ubicación actual registrada.", "success");
}

export function renderWorldStays() { render(); }
function initWorldStaysAsync() { Promise.resolve().then(() => ensureAutoStayToday()).catch((error) => console.error("[world:stays:init:error]", error)); }

function handleWorldRootClick(e) {
  const btn = e.target.closest("button");
  if (!btn) return;
  if (btn.dataset.worldStayScope) { stayWarningState.showAllGaps = false; stayViewOptions = { ...stayViewOptions, scope:btn.dataset.worldStayScope }; persistStayViewOptions(); memoStats = { key:"", value:null }; render(); return; }
  if (btn.dataset.worldStayToggle) { const key = btn.dataset.worldStayToggle; stayViewOptions = { ...stayViewOptions, [key]:!stayViewOptions[key] }; persistStayViewOptions(); memoStats = { key:"", value:null }; render(); return; }
  if (btn.dataset.worldStayView) { stayViewOptions = { ...stayViewOptions, view:btn.dataset.worldStayView }; persistStayViewOptions(); render(); return; }
  if (btn.dataset.worldStaySort) { stayViewOptions = { ...stayViewOptions, sort:btn.dataset.worldStaySort === "lastDate" ? "lastDate" : "days" }; persistStayViewOptions(); memoStats = { key:"", value:null }; render(); return; }
  if (btn.dataset.worldCityCombine) { e.preventDefault(); combineCityInto(btn.dataset.worldCityCombine, btn.dataset.worldCountryKey); return; }
  if (btn.dataset.worldStayHeatmapBack !== undefined) { activeStayHeatmapCountry = null; render(); return; }
  if (btn.dataset.worldStayEdit) { const stay = stays.find((s) => s.id === btn.dataset.worldStayEdit); if (stay) openWorldStayModal(stay); return; }
  if (btn.dataset.worldStayDelete) { const uid2 = getCurrentUserDataRootKey() || auth.currentUser?.uid; if (!uid2 || !window.confirm("¿Eliminar esta estancia?")) return; remove(ref(db, `v2/users/${uid2}/world/stays/${btn.dataset.worldStayDelete}`)); return; }
  if (btn.dataset.worldSetBirthdate !== undefined) { const val = window.prompt("Fecha de nacimiento (YYYY-MM-DD)", getBirthDate()); if (val) { persistBirthDate(val.trim()); render(); } return; }
  if (btn.dataset.worldStayGapToggle !== undefined) { stayWarningState.showAllGaps = !stayWarningState.showAllGaps; renderStayWarningPanel(); return; }
  if (btn.dataset.worldStayGapStart && btn.dataset.worldStayGapEnd) {
    openWorldStayModal({ startDate:btn.dataset.worldStayGapStart, endDate:btn.dataset.worldStayGapEnd, city:"", region:"", country:"", countryCode:"", flagEmoji:"" });
    return;
  }
  if (btn.dataset.worldAutoStayRetry !== undefined) { console.debug("[world:stays:auto:retry]", { lastAutoStayError }); setAutoStayWarning("Buscando ubicación…", "progress"); ensureAutoStayToday({ force:true }); }
  if (btn.dataset.worldForceAutoStay !== undefined) { registerAutoStayFromCurrentLocation(); return; }
}

export function initWorldStays({ root }) {
  ctx = { root };
  const uid = getCurrentUserDataRootKey() || auth.currentUser?.uid;
  if (uid && !unsub) {
    const path = `v2/users/${uid}/world/stays`;
    unsub = trackedOnValue(ref(db, path), (snap) => { stays = Object.values(snap.val() || {}).map((x) => normalizeStay(x)); memoStats = { key:"", value:null }; render(); }, { key:"world-stays", path, module:"world", mode:"onValue", reason:"world-stays", viewId:"view-world" }, onValue);
  }
  window.setTimeout(() => initWorldStaysAsync(), 0);

  if (!globalStayModalHandlerBound) {
    globalStayModalHandlerBound = true;
    document.addEventListener("click", async (e) => {
      const btn = e.target.closest("button,[data-world-stay-close]");
      const modal = btn?.closest("[data-world-stay-modal]");
      if (!modal) return;
      if (btn.dataset.worldStayClose !== undefined) { if (!modal.dataset.saving) closeModal(); return; }
      if (btn.dataset.worldStaySuggest !== undefined) {
        const selected = searchResults[Number(btn.dataset.worldStaySuggest)];
        if (!selected) return;
        const a = selected.address || {};
        fillStayForm({ city: a.city || a.town || a.village || a.municipality || "", region: a.state || a.region || a.county || "", country: a.country || "", countryCode: String(a.country_code || "").toUpperCase(), flagEmoji: flagFromCountryCode(String(a.country_code || "").toUpperCase()) });
        console.debug("[world:stays:search:select]", { display:selected.display_name });
        renderSearchResults([]);
      }
      if (btn.dataset.worldStaySave !== undefined) {
        const city = String(document.querySelector("[data-world-stay-city]")?.value || "").trim();
        const country = String(document.querySelector("[data-world-stay-country]")?.value || "").trim();
        const countryCode = String(document.querySelector("[data-world-stay-country-code]")?.value || "").trim().toUpperCase();
        const startDate = String(document.querySelector("[data-world-stay-start]")?.value || "").trim();
        const endDate = String(document.querySelector("[data-world-stay-end]")?.value || "").trim();
        const manualDays = String(document.querySelector("[data-world-stay-total-days]")?.value || "").trim();
        const prev = activeEditStayId ? stays.find((s) => s.id === activeEditStayId) : null;
        const now = Date.now();
        const feedback = modal.querySelector("[data-world-stay-save-error]");
        if (modal.dataset.saving) return;
        feedback.textContent = "";
        if (!country) { feedback.textContent = "Introduce el país."; return; }
        if ((endDate && !startDate) || (startDate && endDate && endDate < startDate)) {
          feedback.textContent = "Revisa el intervalo de fechas."; return;
        }
        const payload = normalizeStay({ id:modal.dataset.pendingStayId, city, region:String(document.querySelector("[data-world-stay-region]")?.value || "").trim(), country, countryCode, flagEmoji:String(document.querySelector("[data-world-stay-flag]")?.value || "").trim() || flagFromCountryCode(countryCode), startDate, endDate, daysTotal:manualDays, source:prev?.source || "manual", autoTracking:Boolean(prev?.autoTracking), createdAt:prev?.createdAt || now, updatedAt:now });
        if (!payload.daysTotal) {
          feedback.textContent = "Introduce las fechas o el total de días.";
          return;
        }
        modal.dataset.saving = "true";
        btn.disabled = true;
        try {
          await mergeStayRecord(payload);
          closeModal();
        } catch (error) {
          console.warn("[world:stays:save]", error);
          feedback.textContent = "No se guardó la estancia. Tus cambios siguen aquí.";
        } finally {
          delete modal.dataset.saving;
          btn.disabled = false;
        }
      }
      if (btn.dataset.worldUseCurrent !== undefined) {
        try {
          showCompactWarning("Buscando ubicación…", "progress");
          const coords = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition((pos) => resolve({ lat:Number(pos.coords.latitude), lon:Number(pos.coords.longitude) }), (err) => reject(new Error(err?.message || "permiso denegado")), { enableHighAccuracy:true, maximumAge:60000, timeout:12000 }));
          const place = await reverseGeocode(coords.lat, coords.lon);
          if (!place.country) throw new Error("No se pudo detectar el país de la ubicación actual");
          fillStayForm({ city:place.city, region:place.region, country:place.country, countryCode:place.countryCode, flagEmoji:flagFromCountryCode(place.countryCode) });
          showCompactWarning("", "warning");
        } catch (error) {
          const msg = `No se pudo usar la ubicación actual: ${String(error?.message || "error")}`;
          showCompactWarning(msg, "warning");
          console.warn("[world:stays:auto:error]", msg);
        }
      }
    });
    document.addEventListener("input", (e) => {
      const sourceInput = e.target.closest?.("[data-world-stay-search]");
      if (!sourceInput) return;
      const query = String(sourceInput.value || "").trim();
      if (searchDebounceTimer) window.clearTimeout(searchDebounceTimer);
      if (query.length < 3) return renderSearchResults([]);
      searchDebounceTimer = window.setTimeout(async () => { try { renderSearchResults(await searchPlace(query)); } catch { renderSearchResults([]); } }, 280);
    });
  }

  if (!root.dataset.worldStaysHandlersBound) {
    root.dataset.worldStaysHandlersBound = "1";
    root.addEventListener("click", handleWorldRootClick);
    root.addEventListener("input", (e) => {
      const yearInput = e.target.closest?.("[data-world-stay-year]");
      if (!yearInput) return;
      const year = Number(yearInput.value);
      if (!Number.isFinite(year) || year < 1900 || year > 2100) return;
      stayWarningState.showAllGaps = false;
      stayViewOptions = { ...stayViewOptions, scope:"chosenYear", year:Math.floor(year) };
      persistStayViewOptions();
      memoStats = { key:"", value:null };
      render();
    });
    root.addEventListener("toggle", (e) => {
    const details = e.target;
    if (!(details instanceof HTMLDetailsElement)) return;
    if (details.matches(".world-stays-country")) {
      const key = details.dataset.countryKey || "";
      if (!key) return;
      if (details.open) collapsedCountries.delete(key); else collapsedCountries.add(key);
      return;
    }
    if (details.matches(".world-stays-city-card")) {
      const key = details.dataset.cityKey || "";
      if (!key) return;
      if (details.open) expandedCities.add(key); else expandedCities.delete(key);
    }
    });
  }

  render();
}
