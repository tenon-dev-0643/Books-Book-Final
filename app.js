"use strict";
/* ============================================================
   Books Book! v2（バグ修正版）
   ============================================================ */

/* ---------- ユーティリティ ---------- */
const $ = (s, el = document) => el.querySelector(s);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function dateOnly(value) {
  const d = value instanceof Date ? value : new Date(`${value}T00:00:00`);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
function isoDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}
function daysUntil(value) {
  if (!value) return null;
  return Math.round((dateOnly(value) - dateOnly(new Date())) / 86400000);
}
/* 実在する日付だけを通す厳密な正規化。"2025" や "2025.12" は弾く */
function normalizeDate(value) {
  if (!value) return "";
  const text = String(value).trim().replace(/\//g, "-");
  const compact = text.match(/^(\d{4})(\d{2})(\d{2})$/);
  if (compact) return normalizeDate(`${compact[1]}-${compact[2]}-${compact[3]}`);
  const match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!match) return "";
  const y = Number(match[1]), m = Number(match[2]), d = Number(match[3]);
  if (!y || m < 1 || m > 12 || d < 1 || d > 31) return "";
  const check = new Date(y, m - 1, d);
  if (check.getFullYear() !== y || check.getMonth() !== m - 1 || check.getDate() !== d) return "";
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}
/* RSSのpubDate（例: "Fri, 24 May 2024 00:00:00 +0900"）を YYYY-MM-DD に変換 */
function parsePubDate(value) {
  if (!value) return "";
  const direct = normalizeDate(value);
  if (direct) return direct;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? "" : isoDate(d);
}
function uniqueItems(items, keyFn) {
  const seen = new Set();
  return items.filter((item) => {
    const key = keyFn(item);
    if (!key || seen.has(key)) return false;
    seen.add(key); return true;
  });
}
function debounce(fn, delay) {
  let t = null;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), delay); };
}
function formatPrice(price) {
  if (!price) return "";
  return price.currency === "JPY" ? `¥${price.amount.toLocaleString("ja-JP")}`
    : `${price.amount.toLocaleString()} ${price.currency}`;
}
function normalizeText(value) {
  return String(value || "").toLowerCase()
    .replace(/[！-～]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    .replace(/\s+/g, "").replace(/\u3000/g, "");
}
function toHalfWidthNumber(value) {
  return String(value || "").replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
}
/* 巻数抽出: 「第12巻」「(12)」「 12」の数字形式と、「上巻」「前編」などのラベル形式に対応 */
function extractVolume(bookTitle, registeredTitle) {
  const withoutSeries = String(bookTitle || "").replace(String(registeredTitle || ""), "");
  const normalized = toHalfWidthNumber(withoutSeries);
  for (const pattern of [/(?:第|\s|^)(\d{1,3})\s*巻/, /[（(]\s*(\d{1,3})\s*[）)]/, /\s(\d{1,3})$/]) {
    const match = normalized.match(pattern);
    if (match) return match[1];
  }
  const label = normalized.match(/(前編|後編|完結編)/) || normalized.match(/([上中下])\s*巻/) || normalized.match(/\s([上中下])\s*$/);
  return label ? label[1] : "";
}
/* 巻ラベルの表示形: 数字と上中下は「〜巻」を付け、前編・後編・完結編はそのまま */
function volumeLabel(volume) {
  const v = String(volume ?? "");
  return /^(前編|後編|完結編)$/.test(v) ? v : `${v}巻`;
}
/* 巻ラベルを順序づけできる形に分解する。解釈できない場合は null */
function parseVolumeLabel(volume) {
  const v = toHalfWidthNumber(String(volume ?? "").trim());
  if (/^\d{1,3}$/.test(v)) return { kind: "num", n: Number(v), order: Number(v) * 10 };
  if (v === "上") return { kind: "part", part: "上", order: 1 };
  if (v === "中") return { kind: "part", part: "中", order: 2 };
  if (v === "下") return { kind: "part", part: "下", order: 3 };
  if (v === "前編") return { kind: "hen", part: "前編", order: 1 };
  if (v === "後編") return { kind: "hen", part: "後編", order: 2 };
  return null;
}
/* 最新の既知の巻から次の巻ラベルを推測する（strong=本命、weak=保険）。
   基準は登録済みの最新巻で、発売済みの未取り込み候補も加える。
   推測は追加検索と加点だけに使い、候補の絞り込みには使わない */
function predictNextVolumes(registeredTitle) {
  const none = { strong: [], weak: [], base: "" };
  const pool = [];
  for (const r of state.releases) if (r.titleId === registeredTitle.id) pool.push({ volume: r.volume, date: r.date || "" });
  const today = isoDate(new Date());
  for (const c of state.candidates) if (c.titleId === registeredTitle.id && c.date && c.date <= today) pool.push({ volume: c.volume, date: c.date });
  const known = pool.filter((p) => parseVolumeLabel(p.volume));
  if (!known.length) return none;
  known.sort((a, b) => b.date.localeCompare(a.date) || parseVolumeLabel(b.volume).order - parseVolumeLabel(a.volume).order);
  const base = parseVolumeLabel(known[0].volume);
  const baseLabel = String(known[0].volume);
  if (base.kind === "num") return { strong: [String(base.n + 1)], weak: [], base: baseLabel };
  if (base.kind === "part" && base.part === "上") return { strong: ["下"], weak: ["中"], base: baseLabel };
  if (base.kind === "part" && base.part === "中") return { strong: ["下"], weak: [], base: baseLabel };
  if (base.kind === "hen" && base.part === "前編") return { strong: ["後編"], weak: [], base: baseLabel };
  return { strong: [], weak: [], base: baseLabel }; /* 下巻・後編の次は推測しない */
}
/* 書名からシリーズ名だけを取り出す（巻数・版表記を除去） */
function guessSeriesName(rawTitle) {
  return String(rawTitle || "")
    .replace(/[（(\[［].*?[）)\]］]/g, "")
    .replace(/第?\d+\s*巻/g, "")
    .replace(/[上中下]\s*巻/g, "")
    .replace(/(前編|後編|完結編)/g, "")
    .replace(/vol\.?\s*\d+/gi, "")
    .replace(/\d+\s*$/, "")
    .replace(/\s+/g, " ").trim();
}
function getIsbn(info) {
  const ids = info.industryIdentifiers || [];
  return ids.find((i) => i.type === "ISBN_13")?.identifier
    || ids.find((i) => i.type === "ISBN_10")?.identifier || "";
}
function getPrice(volume) {
  const p = volume.saleInfo?.retailPrice || volume.saleInfo?.listPrice;
  if (!p || typeof p.amount !== "number") return null;
  return { amount: p.amount, currency: p.currencyCode || "JPY" };
}
function xmlText(node, tagName) {
  return node.getElementsByTagName(tagName)[0]?.textContent?.trim() || "";
}
function isbnFromText(value) {
  const compact = String(value || "").replace(/[-\s]/g, "");
  return compact.match(/97[89]\d{10}/)?.[0] || compact.match(/\d{9}[\dX]/i)?.[0] || "";
}
/* ---------- スコアリング（閾値45未満は候補に出さない） ---------- */
const NEGATIVE_WORDS = /小説|novel|公式ガイド|ガイドブック|ファンブック|画集|完全版|文庫版|新装版/i;
function scoreBookTitle(bookTitle, authors, registeredTitle, predicted) {
  let score = 0;
  if (normalizeText(bookTitle).includes(normalizeText(registeredTitle.name))) score += 55;
  if (registeredTitle.author && normalizeText(authors).includes(normalizeText(registeredTitle.author))) score += 25;
  const label = extractVolume(bookTitle, registeredTitle.name);
  if (label) score += 10;
  if (predicted && label) {
    if (predicted.strong.includes(label)) score += 20;
    else if (predicted.weak.includes(label)) score += 8;
  }
  if (NEGATIVE_WORDS.test(bookTitle)) score -= 30;
  return score;
}
function scoreGoogleVolume(volume, registeredTitle, predicted) {
  const info = volume.volumeInfo || {};
  let score = scoreBookTitle(info.title || "", (info.authors || []).join(" "), registeredTitle, predicted);
  if (normalizeDate(info.publishedDate)) score += 10;
  if (daysUntil(normalizeDate(info.publishedDate) || "1970-01-01") >= -45) score += 8;
  return score;
}

/* ---------- 状態と保存 ---------- */
const STORAGE_KEY = "manga-release-watch.v1";
const API_KEY_STORAGE_KEY = "manga-release-watch.googleBooksKey";
const DISCORD_WEBHOOK_STORAGE_KEY = "manga-release-watch.discordWebhook";
const NOTIFIED_KEY = "manga-release-watch.notified.v1";
const state = {
  titles: [], releases: [], candidates: [],
  googleApiKey: "", discordWebhookUrl: "",
  noticeDays: 3, autoNotify: false,
  search: "", sortOrder: "nextRelease",
  calendarDate: dateOnly(new Date()),
  currentTitleId: null, sheetTitleId: null, syncing: false,
};
/* 修正6: 保存に失敗しても画面の描画は止めない */
function save() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      titles: state.titles, releases: state.releases,
      noticeDays: state.noticeDays, autoNotify: state.autoNotify,
    }));
    localStorage.setItem(API_KEY_STORAGE_KEY, state.googleApiKey || "");
    localStorage.setItem(DISCORD_WEBHOOK_STORAGE_KEY, state.discordWebhookUrl || "");
  } catch (e) {
    console.warn("保存に失敗しました", e);
  }
  /* 認証済みならクラウドにも同期（未ログイン時は auth.js 側で無視される） */
  window.BooksAuth?.queueSave({
    titles: state.titles, releases: state.releases, noticeDays: state.noticeDays,
  });
}
function load(cloudData = null) {
  try {
    const parsed = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    state.autoNotify = Boolean(parsed.autoNotify);
    if (cloudData && typeof cloudData === "object") {
      /* ログイン時はクラウド側が正 */
      state.titles = Array.isArray(cloudData.titles) ? cloudData.titles : [];
      state.releases = Array.isArray(cloudData.releases) ? cloudData.releases : [];
      state.noticeDays = Number(cloudData.noticeDays) || 3;
    } else {
      state.titles = Array.isArray(parsed.titles) ? parsed.titles : [];
      state.releases = Array.isArray(parsed.releases) ? parsed.releases : [];
      state.noticeDays = parsed.noticeDays ?? 3;
    }
  } catch { state.titles = []; state.releases = []; }
  try {
    state.googleApiKey = localStorage.getItem(API_KEY_STORAGE_KEY) || "";
    state.discordWebhookUrl = localStorage.getItem(DISCORD_WEBHOOK_STORAGE_KEY) || "";
  } catch {}
}

/* ---------- ドメイン参照 ---------- */
const titleFor = (id) => state.titles.find((t) => t.id === id) || null;
const sortedReleases = () => [...state.releases].sort((a, b) => a.date.localeCompare(b.date));
const upcomingReleases = () => sortedReleases().filter((r) => daysUntil(r.date) >= 0);
function nextReleaseDateFor(titleId) {
  return upcomingReleases().find((r) => r.titleId === titleId)?.date || "";
}
function noticeReleases() {
  return upcomingReleases().filter((r) => daysUntil(r.date) <= state.noticeDays);
}
/* 重複登録の防止: 同じ作品・同じ巻・同じ発売日は1件だけ */
function releaseExists(candidate) {
  return state.releases.some((r) => r.titleId === candidate.titleId
    && String(r.volume) === String(candidate.volume) && r.date === candidate.date);
}
function daysLabel(date) {
  const d = daysUntil(date);
  if (d === null) return "";
  return d < 0 ? `${Math.abs(d)}日前に発売` : d === 0 ? "今日発売" : `あと${d}日`;
}
function urgencyClass(date) {
  const d = daysUntil(date);
  return d === 0 ? "urgent" : d <= 7 ? "soon" : "calm";
}
const fmtDate = new Intl.DateTimeFormat("ja-JP", { month: "long", day: "numeric", weekday: "short" });

/* ============================================================
   外部API
   ============================================================ */
async function fetchOpenBdDate(isbn) {
  if (!isbn) return "";
  try {
    const res = await fetch(`https://api.openbd.jp/v1/get?isbn=${encodeURIComponent(isbn)}`);
    if (!res.ok) return "";
    const [item] = await res.json();
    const onixDate = item?.onix?.PublishingDetail?.PublishingDate?.[0]?.Date
      || item?.onix?.PublishingDetail?.PublishingDate?.Date;
    return normalizeDate(item?.summary?.pubdate)
      || normalizeDate(item?.hanmoto?.dateshuppan) || normalizeDate(onixDate);
  } catch { return ""; }
}
function usableGoogleKey() {
  const k = (state.googleApiKey || "").trim();
  return /^[A-Za-z0-9_-]{20,}$/.test(k) ? k : "";
}
/* ---------- 表紙画像の自動取得 ---------- */
const coverAttempts = new Set();
const COVER_RETRY_MS = 24 * 3600 * 1000;
/* 修正: 表紙取得の Google Books アクセスを0.8秒間隔に絞る（429対策） */
let coverNextSlot = 0;
async function coverThrottle() {
  const now = Date.now();
  const slot = Math.max(now, coverNextSlot);
  coverNextSlot = slot + 800;
  if (slot > now) await sleep(slot - now);
}
async function fetchOpenBdCover(isbn) {
  if (!isbn) return "";
  try {
    const res = await fetch(`https://api.openbd.jp/v1/get?isbn=${encodeURIComponent(isbn)}`);
    if (!res.ok) return "";
    const [item] = await res.json();
    return item?.summary?.cover || "";
  } catch { return ""; }
}
/* 話売り・分冊版の判定（単行本だけを取得するための除外フィルタ）。
   タイトル・サブタイトルの表記と、ページ数（単行本より大幅に少ない）で判定する */
function isChapterSaleItem(info) {
  const text = `${info?.title || ""} ${info?.subtitle || ""}`;
  if (/話売り|分冊版/.test(text)) return true;
  const pc = Number(info?.pageCount) || 0;
  if (pc > 0 && pc < 100) return true;
  return false;
}
async function fetchGoogleCover(registeredTitle, volume) {
  const query = [`intitle:${registeredTitle.name}`];
  if (registeredTitle.author) query.push(`inauthor:${registeredTitle.author}`);
  const params = new URLSearchParams({ q: query.join(" "), printType: "books",
    langRestrict: "ja", maxResults: "20", country: "JP" });
  const gk = usableGoogleKey(); if (gk) params.set("key", gk);
  await coverThrottle();
  let res;
  try { res = await fetch(`https://www.googleapis.com/books/v1/volumes?${params.toString()}`); }
  catch { return null; }
  if (!res.ok) return null;
  const data = await res.json();
  let earliest = null, fallback = "";
  for (const item of (Array.isArray(data.items) ? data.items : [])) {
    const info = item.volumeInfo || {};
    if (isChapterSaleItem(info)) continue; /* 話売り・分冊版は単行本ではないので除外 */
    const url = info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || "";
    if (!url) continue;
    if (!fallback) fallback = url;
    const volText = extractVolume(info.title || "", registeredTitle.name);
    const volNum = volText ? Number(volText) : null;
    if (volume && volText === String(volume)) return url.replace(/^http:/, "https:");
    if (volNum && (!earliest || volNum < earliest.volNum)) earliest = { volNum, url };
  }
  if (volume) return ""; /* 巻を指定されたら、その巻の表紙だけを返す（他巻で代替しない） */
  const chosen = earliest?.url || fallback;
  return chosen ? chosen.replace(/^http:/, "https:") : "";
}
/* シリーズ表紙の決定: 1巻の表紙を正とする。
   1巻の発売予定に表紙があればそれを、無ければ作品自体の表紙を使う */
function seriesCoverUrl(t) {
  if (!t) return "";
  const rels = state.releases.filter((r) => r.titleId === t.id && r.thumbnailUrl);
  const vol1 = rels.find((r) => String(r.volume) === "1");
  if (vol1) return vol1.thumbnailUrl;
  return t.thumbnailUrl || "";
}
function coverDue(checkedAt) { return !checkedAt || Date.now() - checkedAt > COVER_RETRY_MS; }
/* 版元ドットコム（hanmoto）の書影を ISBN から取得（画像が読めた場合のみ URL を返す） */
async function fetchHanmotoCover(isbn) {
  const isbn13 = toIsbn13(isbn);
  if (!isbn13) return "";
  const url = hanmotoCoverUrl(isbn13);
  const size = await probeImageSize(url, 5000);
  return size ? url : "";
}
async function ensureTitleCover(title) {
  if (
    !title ||
    title.thumbnailUrl ||
    coverAttempts.has("t:" + title.id) ||
    !coverDue(title.thumbnailCheckedAt)
  ) {
    return;
  }

  const key = "t:" + title.id;
  coverAttempts.add(key);

  let url = "";
  try {
    const vol1Isbn = (state.releases.find(
      (r) => r.titleId === title.id && r.isbn && String(r.volume) === "1"
    ) || {}).isbn || "";

    if (vol1Isbn) {
      url = await fetchOpenBdCover(vol1Isbn);
    }

    if (!url) {
      url = await fetchGoogleCover(title, "");
    }

    if (!url && vol1Isbn) {
      url = await fetchHanmotoCover(vol1Isbn);
    }

    if (url) {
      title.thumbnailUrl = url;
      title.thumbnailCheckedAt = Date.now();
      save();
      renderLibrary();
      renderHome();
    } else if (url === "") {
      // 画像が見つからなかった場合の再検索間隔
      title.thumbnailCheckedAt = Date.now();
      save();
    }
  } catch (error) {
    console.error("表紙画像の取得に失敗しました:", error);
  } finally {
    /* 通信・制限エラー（url === null）のときだけ試行中フラグを残し、
       描画のたびに即再リクエストするのを防ぐ。それ以外は次回も試行可。 */
    if (url !== null) coverAttempts.delete(key);
  }
}
/* シリーズ表紙の修復: 作品表紙が1巻でない（または出所不明の）場合、1巻の表紙を取り直す */
async function ensureSeriesCover(title) {
  if (!title || !title.thumbnailUrl) return;
  if (title.thumbnailVolume === "1") return;
  const key = "s:" + title.id;
  if (coverAttempts.has(key) || !coverDue(title.seriesCoverCheckedAt)) return;
  if (seriesCoverUrl(title) !== title.thumbnailUrl) return; /* 1巻の発売予定表紙で表示できている */
  coverAttempts.add(key);
  try {
    const vol1 = state.releases.find(
      (r) => r.titleId === title.id && r.isbn && String(r.volume) === "1"
    );
    let url = "";
    if (vol1) url = await fetchOpenBdCover(vol1.isbn);
    if (!url) url = await fetchGoogleCover(title, "1");
    if (!url && vol1) url = await fetchHanmotoCover(vol1.isbn);
    title.seriesCoverCheckedAt = Date.now();
    if (url) {
      title.thumbnailUrl = url;
      title.thumbnailVolume = "1";
      save(); renderLibrary(); renderHome();
    } else {
      save();
    }
  } catch { /* 取得失敗時は次回に任せる */ }
  finally { coverAttempts.delete(key); }
}
/* release の null チェックを先に行う */
async function ensureReleaseCover(release) {
  if (!release || release.thumbnailUrl || coverAttempts.has("r:" + release.id) || !coverDue(release.thumbnailCheckedAt)) return;
  const key = "r:" + release.id;
  const title = titleFor(release.titleId);
  coverAttempts.add(key);
  let url = "";
  try {
    url = await fetchOpenBdCover(release.isbn);
    if (!url && title) url = await fetchGoogleCover(title, release.volume);
    if (!url) url = await fetchHanmotoCover(release.isbn);
    if (url) {
      release.thumbnailUrl = url;
      release.thumbnailCheckedAt = Date.now();
      save(); renderHome(); renderLibrary();
      if (state.currentTitleId === release.titleId && $("#view-detail").classList.contains("is-active")) openDetail(release.titleId);
    } else if (url === "") {
      release.thumbnailCheckedAt = Date.now();
      save();
    }
  } catch (error) {
    console.warn("発売予定の表紙画像を取得できませんでした", error);
  } finally {
    if (url !== null) coverAttempts.delete(key);
  }
}

async function searchGoogleCandidates(registeredTitle, extraTerm = "", predicted = null) {
  const query = [`intitle:${registeredTitle.name}`];
  if (extraTerm) query.push(extraTerm);
  if (registeredTitle.author) query.push(`inauthor:${registeredTitle.author}`);
  const params = new URLSearchParams({ q: query.join(" "), orderBy: "newest",
    printType: "books", langRestrict: "ja", maxResults: "20", country: "JP" });
  { const gk = usableGoogleKey(); if (gk) params.set("key", gk); }
  const res = await fetch(`https://www.googleapis.com/books/v1/volumes?${params.toString()}`);
  if (!res.ok) throw new Error(`Google Books から取得できませんでした (HTTP ${res.status})`);
  const data = await res.json();
  const candidates = [];
  for (const volume of (Array.isArray(data.items) ? data.items : [])) {
    const info = volume.volumeInfo || {};
    const score = scoreGoogleVolume(volume, registeredTitle, predicted);
    if (score < 45) continue;
    const isbn = getIsbn(info);
    const openBdDate = await fetchOpenBdDate(isbn);
    const date = openBdDate || normalizeDate(info.publishedDate);
    if (!date || daysUntil(date) < -45) continue;
    const candidate = {
      id: `${registeredTitle.id}:${isbn || volume.id}:${date}`,
      titleId: registeredTitle.id, bookTitle: info.title || registeredTitle.name,
      volume: extractVolume(info.title || "", registeredTitle.name) || "?",
      date, isbn, publisher: info.publisher || "", price: getPrice(volume),
      sourceId: isbn || volume.id,
      sourceLabel: openBdDate ? "Google Books + openBD" : "Google Books",
      thumbnail: info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || "",
      score,
    };
    candidate.memo = ["自動取得", isbn ? `ISBN ${isbn}` : "", candidate.publisher].filter(Boolean).join(" / ");
    if (!releaseExists(candidate)) candidates.push(candidate);
  }
  return candidates;
}
/* NDLは同時アクセス制限が厳しい。最低1.5秒あけ、429なら最大2回再試行する */
let ndlLastCall = 0;
async function ndlFetch(params, retries = 2, signal) {
  const waitMs = Math.max(0, 1500 - (Date.now() - ndlLastCall));
  if (waitMs) await sleep(waitMs);
  ndlLastCall = Date.now();
  const res = await fetch(`https://ndlsearch.ndl.go.jp/api/opensearch?${params.toString()}`, { signal });
  if (res.status === 429 && retries > 0) {
    await sleep(6000);
    return ndlFetch(params, retries - 1, signal);
  }
  return res;
}
/* 修正3: ISBNは全ての dc:identifier から探す。日付は pubDate や openBD で補う */
async function searchNdlCandidates(registeredTitle, predicted = null) {
  const params = new URLSearchParams({ cnt: "20", title: registeredTitle.name, mediatype: "books" });
  const res = await ndlFetch(params);
  if (!res.ok) throw new Error(res.status === 429
    ? "NDLサーチが混雑しています（429）。少し時間を置いてから再試行してください"
    : `NDLサーチから取得できませんでした (HTTP ${res.status})`);
  const doc = new DOMParser().parseFromString(await res.text(), "application/xml");
  const candidates = [];
  const items = [...doc.getElementsByTagName("item")];
  for (let index = 0; index < items.length; index++) {
    const item = items[index];
    const bookTitle = xmlText(item, "title");
    const authors = xmlText(item, "dc:creator") || xmlText(item, "author");
    const publisher = xmlText(item, "dc:publisher");
    const link = xmlText(item, "link");
    /* 先にタイトル・作者だけで見込みのない候補を除外（日付で最大+10点） */
    const baseScore = scoreBookTitle(bookTitle, authors, registeredTitle, predicted);
    if (baseScore + 10 < 45) continue;
    const isbn = [...item.getElementsByTagName("dc:identifier")]
      .map((n) => isbnFromText(n.textContent)).find(Boolean) || "";
    let date = normalizeDate(xmlText(item, "dc:date")) || parsePubDate(xmlText(item, "pubDate"));
    if (!date && isbn) date = await fetchOpenBdDate(isbn);
    const score = baseScore + (date ? 10 : 0);
    if (score < 45 || !date || daysUntil(date) < 0) continue;
    const candidate = {
      id: `${registeredTitle.id}:${isbn || `ndl-${link || index}`}:${date}`,
      titleId: registeredTitle.id, bookTitle,
      volume: extractVolume(bookTitle, registeredTitle.name) || "?",
      date, isbn, publisher, price: null,
      sourceId: isbn || link || `ndl-${index}`, sourceLabel: "NDLサーチ",
      thumbnail: "", score,
    };
    candidate.memo = ["自動取得", isbn ? `ISBN ${isbn}` : "", publisher, "NDLサーチ"].filter(Boolean).join(" / ");
    if (!releaseExists(candidate)) candidates.push(candidate);
  }
  return candidates;
}
async function searchTitleCandidates(registeredTitle) {
  const all = [], errors = [];
  let ok = 0;
  const predicted = predictNextVolumes(registeredTitle);
  try { all.push(...await searchGoogleCandidates(registeredTitle, "", predicted)); ok++; }
  catch (e) { errors.push(e.message); }
  /* 推測した次の巻だけを追加でピンポイント検索する（失敗しても広い検索の結果を優先） */
  for (const label of predicted.strong) {
    try { all.push(...await searchGoogleCandidates(registeredTitle, volumeLabel(label), predicted)); ok++; }
    catch (e) { /* 追加検索の失敗は無視する */ }
  }
  try { all.push(...await searchNdlCandidates(registeredTitle, predicted)); ok++; }
  catch (e) { errors.push(e.message); }
  if (!all.length && errors.length && ok === 0) throw new Error(errors.join(" / "));
  return uniqueItems(all, (c) => c.id);
}
/* 修正: 候補の上限は「全体」ではなく「作品ごと」に24件 */
function mergeCandidates(found) {
  const merged = uniqueItems([...state.candidates, ...found], (c) => c.id)
    .sort((a, b) => b.date.localeCompare(a.date) || b.score - a.score);
  const perTitle = new Map();
  state.candidates = merged.filter((c) => {
    const n = (perTitle.get(c.titleId) || 0) + 1;
    perTitle.set(c.titleId, n);
    return n <= 24;
  });
}
async function syncCandidatesFor(title) {
  state.syncing = true;
  const status = $("#syncStatus");
  status.textContent = `「${title.name}」の候補を検索しています…`;
  try {
    const found = await searchTitleCandidates(title);
    mergeCandidates(found);
    status.textContent = found.length
      ? `${found.length}件の候補が見つかりました。内容を確認して取り込んでください。`
      : "候補は見つかりませんでした。作品名・作者名を見直すと見つかる場合があります。";
  } catch (e) {
    status.textContent = `${e.message} ネットワークやAPI制限を確認してください。`;
  } finally { state.syncing = false; renderCandidates(); }
}
/* ---------- オートコンプリート ---------- */
const suggestionCache = new Map();
let suggestionCooldownUntil = 0, suggestionIndex = -1, suggestionItems = [];
let suggestSeq = 0, suggestAbort = null;
async function googleSuggestions(query, signal) {
  if (Date.now() < suggestionCooldownUntil) return [];
  const params = new URLSearchParams({ q: `intitle:${query}`, printType: "books",
    langRestrict: "ja", maxResults: "6",
    /* 必要な項目だけ返させて応答を軽くする */
    fields: "items(volumeInfo(title,authors))" });
  { const gk = usableGoogleKey(); if (gk) params.set("key", gk); }
  const res = await fetch(`https://www.googleapis.com/books/v1/volumes?${params.toString()}`, { signal });
  if (res.status === 429) { suggestionCooldownUntil = Date.now() + 60000; return []; }
  if (!res.ok) return [];
  const data = await res.json();
  return (Array.isArray(data.items) ? data.items : []).map((item) => {
    const info = item.volumeInfo || {};
    return { name: guessSeriesName(info.title), author: (info.authors || [])[0] || "" };
  }).filter((s) => s.name);
}
async function ndlSuggestions(query, signal) {
  const params = new URLSearchParams({ cnt: "10", title: query, mediatype: "books" });
  const res = await ndlFetch(params, 1, signal);
  if (!res.ok) return [];
  const doc = new DOMParser().parseFromString(await res.text(), "application/xml");
  return [...doc.getElementsByTagName("item")].map((item) => ({
    name: guessSeriesName(xmlText(item, "title")),
    author: (xmlText(item, "dc:creator") || xmlText(item, "author")).split(",")[0].trim(),
  })).filter((s) => s.name);
}
/* 複数の候補リストを重複なしでマージする */
function mergeSuggestionLists(lists, limit = 6) {
  const seen = new Set(); const out = [];
  for (const list of lists) for (const s of (list || [])) {
    if (!s?.name || seen.has(s.name)) continue;
    seen.add(s.name); out.push(s);
    if (out.length >= limit) return out;
  }
  return out;
}
/* プレフィックスキャッシュ: 「フリーレ」の結果を「フリーレン」入力時に絞って流用する */
function prefixCachedSuggestions(query) {
  let bestKey = "";
  for (const key of suggestionCache.keys()) {
    if (key && query.startsWith(key) && key.length > bestKey.length) bestKey = key;
  }
  if (!bestKey) return [];
  const nq = normalizeText(query);
  return suggestionCache.get(bestKey).filter((s) => normalizeText(s.name).includes(nq));
}
/* 高速化: (1)通信なし候補を即表示 (2)Googleが700msで返らなければNDLも並行 (3)旧リクエストはabort */
async function fetchTitleSuggestions(query) {
  const seq = ++suggestSeq;
  const list = $("#suggestionList");
  if (!query || query.length < 2) { list.hidden = true; return; }
  if (suggestionCache.has(query)) return renderSuggestions(suggestionCache.get(query));
  const local = state.titles
    .filter((t) => normalizeText(t.name).includes(normalizeText(query)))
    .map((t) => ({ name: t.name, author: t.author || "" }));
  /* 第1段: 登録済み＋キャッシュ流用を即表示（通信を待たない） */
  const instant = mergeSuggestionLists([local, prefixCachedSuggestions(query)]);
  if (instant.length) renderSuggestions(instant);
  /* 前のリクエストは打ち切って帯域を空ける */
  suggestAbort?.abort();
  const abort = new AbortController(); suggestAbort = abort;
  /* 第2段: Google。700ms経っても返らなければNDLも並行して走らせる */
  let ndlPromise = null;
  const hedge = setTimeout(() => {
    ndlPromise = ndlSuggestions(query, abort.signal).catch(() => []);
  }, 700);
  let remote = [];
  try { remote = await googleSuggestions(query, abort.signal); } catch {}
  clearTimeout(hedge);
  if (!remote.length) {
    try { remote = await (ndlPromise || ndlSuggestions(query, abort.signal)); } catch {}
  }
  if (seq !== suggestSeq) return; /* もっと新しい入力があった */
  const result = mergeSuggestionLists([local, remote]);
  if (remote.length) suggestionCache.set(query, result);
  renderSuggestions(result);
}
function renderSuggestions(suggestions) {
  const list = $("#suggestionList"), input = $("#mangaTitle");
  suggestionItems = suggestions; suggestionIndex = -1;
  list.replaceChildren(...suggestions.map((s, i) => {
    const b = document.createElement("button");
    b.type = "button"; b.className = "suggestion-item"; b.setAttribute("role", "option");
    b.innerHTML = `<span></span><span class="s-author"></span>`;
    b.children[0].textContent = s.name;
    b.children[1].textContent = s.author || "";
    b.addEventListener("click", () => pickSuggestion(i));
    return b;
  }));
  list.hidden = suggestions.length === 0;
  input.setAttribute("aria-expanded", String(suggestions.length > 0));
}
function pickSuggestion(i) {
  const s = suggestionItems[i]; if (!s) return;
  $("#mangaTitle").value = s.name;
  if (s.author) $("#mangaAuthor").value = s.author;
  $("#suggestionList").hidden = true;
  $("#mangaTitle").setAttribute("aria-expanded", "false");
}
const debouncedSuggestions = debounce((v) => fetchTitleSuggestions(v.trim()), 250);

/* ============================================================
   描画
   ============================================================ */
const els = {};
["hero","timeline","noticeList","noticeSummary","mangaList","titleBadge","calendar","monthLabel",
 "toast","toastText","toastUndo","detailBody","candidateList","syncStatus"].forEach((id) => els[id] = document.getElementById(id));
let toastTimer = null, undoAction = null;
function showToast(message, undo) {
  els.toastText.textContent = message;
  undoAction = undo || null;
  els.toastUndo.hidden = !undo;
  els.toast.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove("visible"), 5000);
}
els.toastUndo.addEventListener("click", () => {
  if (undoAction) { undoAction(); save(); }
  els.toast.classList.remove("visible"); render();
});
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
/* 修正: URLをエスケープしてからHTMLに入れる */
function coverHTML(url, title) {
  return url ? `<img src="${esc(String(url).replace(/^http:/, "https:"))}" alt="" loading="lazy" onerror="this.outerHTML='<div class=&quot;cover-fallback&quot;>📖</div>'">`
    : `<div class="cover-fallback" aria-hidden="true">📖</div>`;
}
function el(html) { const t = document.createElement("template"); t.innerHTML = html.trim(); return t.content.firstElementChild; }

function render() { renderHome(); renderLibrary(); renderCalendar(); renderSettingsBadge(); }
function renderStats() {
  const box = $("#collectionStats"); if (!box) return;
  const now = new Date();
  const thisMonth = upcomingReleases().filter((r) => {
    const d = dateOnly(r.date);
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  });
  const spend = thisMonth.reduce((sum, r) => sum + (r.price?.amount || 0), 0);
  const stats = [
    ["登録シリーズ", `${state.titles.length}`],
    ["追跡中の発売予定", `${upcomingReleases().length}`],
    ["今月の新刊", `${thisMonth.length}冊`],
    ["今月の合計（判明分）", spend ? `¥${spend.toLocaleString("ja-JP")}` : "—"],
  ];
  box.replaceChildren(...stats.map(([label, value]) =>
    el(`<div class="stat"><span class="stat-value">${esc(value)}</span><span class="stat-label">${esc(label)}</span></div>`)));
}
function renderSettingsBadge() {
  els.titleBadge.hidden = state.titles.length === 0;
  els.titleBadge.textContent = state.titles.length || "";
}
function renderHome() {
  renderStats();
  const upcoming = upcomingReleases();
  const next = upcoming[0];
  if (next) {
    const t = titleFor(next.titleId);
    const d = daysUntil(next.date);
    els.hero.replaceChildren(el(`<article class="hero">
      ${coverHTML(next.thumbnailUrl || t?.thumbnailUrl, t?.name)}
      <div class="hero-info">
        <p class="hero-label">次に買う1冊</p>
        <p class="hero-title">${esc(t?.name || "")} ${esc(volumeLabel(next.volume))}</p>
        <p class="hero-count">${d === 0 ? "今日" : `あと${d}<small>日</small>`}</p>
        <p class="hero-date">${esc(fmtDate.format(dateOnly(next.date)))} 発売${next.price ? " ・ " + esc(formatPrice(next.price)) : ""}</p>
      </div></article>`));
  } else {
    els.hero.replaceChildren(el(`<div class="hero-empty">
      <strong>まだ発売予定がありません</strong>
      <p>作品を登録すると、次に買う1冊がここに大きく表示されます。</p></div>`));
  }
  const groups = [["今週", (d) => d <= 7], ["今月", (d) => d <= 31], ["それ以降", () => true]];
  const used = new Set(); const frag = document.createDocumentFragment();
  if (!upcoming.length) {
    frag.append(el(`<div class="empty-state"><strong>発売予定はまだありません</strong><span>右下の「＋追加」から作品を登録してください。</span></div>`));
  }
  for (const [label, test] of groups) {
    const rows = upcoming.filter((r) => !used.has(r.id) && test(daysUntil(r.date)));
    rows.forEach((r) => used.add(r.id));
    if (!rows.length) continue;
    const g = el(`<p class="group-label">${label}</p>`); frag.append(g);
    rows.forEach((r) => frag.append(releaseRow(r)));
  }
  els.timeline.replaceChildren(frag);
  const notices = noticeReleases();
  els.noticeSummary.textContent = notices.length ? `${notices.length}件（${state.noticeDays}日前から）` : "";
  els.noticeList.replaceChildren(...(notices.length
    ? notices.map((r) => releaseRow(r))
    : [el(`<div class="empty-state"><span>${state.noticeDays}日以内に発売される作品はありません。</span></div>`)]));
  upcoming.forEach((r) => ensureReleaseCover(r));
}
function releaseRow(r) {
  const t = titleFor(r.titleId);
  const row = el(`<button type="button" class="row-card">
    ${coverHTML(r.thumbnailUrl || t?.thumbnailUrl, t?.name)}
    <span class="row-main"><span class="row-title">${esc(t?.name || "")} ${esc(volumeLabel(r.volume))}</span><br>
    <span class="row-sub">${esc(fmtDate.format(dateOnly(r.date)))}${r.memo ? " ・ " + esc(r.memo) : ""}</span></span>
    <span class="row-side"><span class="chip ${urgencyClass(r.date)}">${esc(daysLabel(r.date))}</span></span>
  </button>`);
  row.addEventListener("click", () => openDetail(r.titleId));
  return row;
}
/* 修正5: 比較関数が必ず 0 を返せるよう localeCompare を使う */
function sortTitles(titles) {
  const sorted = [...titles];
  if (state.sortOrder === "name") sorted.sort((a, b) => a.name.localeCompare(b.name, "ja"));
  else if (state.sortOrder === "recentlyAdded") sorted.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  else sorted.sort((a, b) => (nextReleaseDateFor(a.id) || "9999-12-31").localeCompare(nextReleaseDateFor(b.id) || "9999-12-31"));
  return sorted;
}
function renderLibrary() {
  const q = state.search.trim().toLowerCase();
  const matched = sortTitles(state.titles).filter((t) => {
    if (!q) return true;
    const rels = state.releases.filter((r) => r.titleId === t.id);
    return [t.name, t.author, ...rels.map((r) => r.memo || "")].join(" ").toLowerCase().includes(q);
  });
  if (!matched.length) {
    els.mangaList.replaceChildren(el(`<div class="empty-state"><strong>${state.titles.length ? "見つかりませんでした" : "まだ登録がありません"}</strong><span>${state.titles.length ? "検索のことばを変えてみてください。" : "右下の「＋追加」から最初の作品を登録してください。"}</span></div>`));
    return;
  }
  els.mangaList.replaceChildren(...matched.map((t) => {
    const nextDate = nextReleaseDateFor(t.id);
    const next = nextDate ? state.releases.find((r) => r.titleId === t.id && r.date === nextDate) : null;
    const count = state.releases.filter((r) => r.titleId === t.id).length;
    const card = el(`<button type="button" class="shelf-card">
      <span class="shelf-cover">${coverHTML(seriesCoverUrl(t), t.name)}
        ${nextDate ? `<span class="chip ${urgencyClass(nextDate)} shelf-badge">${esc(daysLabel(nextDate))}</span>`
                   : `<span class="chip shelf-badge">次巻未確認</span>`}
      </span>
      <span class="shelf-title">${esc(t.name)}</span>
      <span class="shelf-sub">${esc(t.author || "")}</span>
      <span class="shelf-sub">${next ? `次は${esc(volumeLabel(next.volume))} ・ ${esc(nextDate)}` : `発売予定 ${count}件`}</span>
    </button>`);
    card.addEventListener("click", () => openDetail(t.id));
    return card;
  }));
  matched.forEach((t) => {
    ensureTitleCover(t);
    ensureSeriesCover(t);
    const nd = nextReleaseDateFor(t.id);
    const nr = nd ? state.releases.find((r) => r.titleId === t.id && r.date === nd) : null;
    if (nr) ensureReleaseCover(nr);
  });
}

/* ---------- 詳細 ---------- */
function switchTab(name) {
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("is-active", b.dataset.tab === name));
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("is-active", v.id === `view-${name}`));
  $("#main").scrollTop = 0; window.scrollTo({ top: 0 });
}
function openDetail(titleId) {
  const t = titleFor(titleId); if (!t) return;
  closeDay(); /* 修正2: 日別ポップアップが開いていたら閉じる */
  state.currentTitleId = titleId;
  const enteringDetail = !$("#view-detail").classList.contains("is-active");
  document.querySelectorAll(".view").forEach((v) => v.classList.toggle("is-active", v.id === "view-detail"));
  if (enteringDetail) { $("#main").scrollTop = 0; window.scrollTo({ top: 0 }); }
  document.querySelectorAll(".tab").forEach((b) => b.classList.toggle("is-active", b.dataset.tab === "library"));
  const rels = sortedReleases().filter((r) => r.titleId === titleId);
  const body = els.detailBody;
  body.replaceChildren(el(`<div>
    <div class="detail-head">${coverHTML(seriesCoverUrl(t), t.name)}
      <div><h1 class="view-title" style="margin:0">${esc(t.name)}</h1>
      <p class="row-sub">${esc(t.author || "")}</p>
      <div class="detail-actions">
        <button class="mini-button" id="detailSync" type="button">新刊候補を取得</button>
        <button class="mini-button" id="detailEdit" type="button">作品名・作者を編集</button>
        <button class="mini-button danger" id="detailDelete" type="button">作品を削除</button>
      </div></div>
    </div>
    <div id="detailEditArea"></div>
        <p class="sync-status" id="detailSyncStatus" role="status"></p>
    <div id="detailCandidates"></div>
    <h2 style="margin:18px 0 8px">発売予定</h2>
    <div id="detailReleases"></div>
    <h2 style="margin:18px 0 8px">発売日を手動で追加</h2>
    <form id="detailReleaseForm" class="settings-group" style="margin:0">
      <div class="field-row">
        <label class="field"><span>巻数</span><input id="dVolume" required inputmode="numeric"></label>
        <label class="field"><span>発売日</span><input id="dDate" required type="date"></label>
      </div>
      <label class="field"><span>メモ（任意）</span><input id="dMemo"></label>
      <button class="secondary-button" type="submit">追加する</button>
    </form></div>`));
  /* 詳細ヘッダーの表紙タップで拡大表示 */
  const headCover = body.querySelector(".detail-head img");
  if (headCover && t.thumbnailUrl) {
    headCover.classList.add("zoomable");
    headCover.title = "タップで拡大";
    headCover.addEventListener("click", () => openLightbox(seriesCoverUrl(t), t, (rels.find((r) => r.isbn && String(r.volume) === "1") || rels.find((r) => r.isbn) || {}).isbn || ""));
  }
  const list = $("#detailReleases");
  list.replaceChildren(...(rels.length ? rels.map((r) => {
    const isReleased = daysUntil(r.date) <= 0;
    const row = el(`<div class="row-card${r.purchased ? " is-purchased" : ""}" style="cursor:default">
      ${coverHTML(r.thumbnailUrl || t.thumbnailUrl, t.name)}
      <span class="row-main"><span class="row-title">${esc(volumeLabel(r.volume))}</span><br>
      <span class="row-sub">${esc(fmtDate.format(dateOnly(r.date)))} ・ ${esc(daysLabel(r.date))}${r.memo ? " ・ " + esc(r.memo) : ""}${r.price ? " ・ " + esc(formatPrice(r.price)) : ""}</span></span>
      ${isReleased ? `<button class="mini-button buy-toggle${r.purchased ? " is-on" : ""}" type="button">${r.purchased ? "購入済み" : "購入した"}</button>` : ""}
      <button class="mini-button danger release-delete" type="button">削除</button></div>`);
    const rowCover = row.querySelector("img");
    if (rowCover) rowCover.addEventListener("click", () => openLightbox(r.thumbnailUrl || t.thumbnailUrl, t, r.isbn || ""));
    const buyBtn = row.querySelector(".buy-toggle");
    if (buyBtn) buyBtn.addEventListener("click", () => {
      r.purchased = !r.purchased;
      save(); openDetail(titleId);
    });
    row.querySelector(".release-delete").addEventListener("click", () => {
      const snapshot = { ...r };
      state.releases = state.releases.filter((x) => x.id !== r.id);
      showToast("発売予定を削除しました", () => { state.releases.push(snapshot); });
      save(); render(); openDetail(titleId);
    });
    return row;
  }) : [el(`<div class="empty-state"><span>発売予定はまだありません。下のフォームか「新刊候補を取得」から追加できます。</span></div>`)]));
  rels.forEach((r) => ensureReleaseCover(r));
  /* 修正1: 残っている候補を描画し直す */
  renderCandidateCards($("#detailCandidates"), titleId);
  $("#detailBack").onclick = () => { switchTab("library"); renderLibrary(); };
  $("#detailDelete").addEventListener("click", () => {
    if (!confirm(`「${t.name}」とその発売予定をすべて削除します。よろしいですか？`)) return;
    const snapT = { ...t };
    const snapR = state.releases.filter((r) => r.titleId === t.id).map((r) => ({ ...r }));
    const snapC = state.candidates.filter((c) => c.titleId === t.id).map((c) => ({ ...c }));
    state.titles = state.titles.filter((x) => x.id !== t.id);
    state.releases = state.releases.filter((r) => r.titleId !== t.id);
    state.candidates = state.candidates.filter((c) => c.titleId !== t.id);
    showToast("作品を削除しました", () => {
      state.titles.push(snapT);
      state.releases.push(...snapR);
      state.candidates.push(...snapC);
    });
    switchTab("library"); save(); render();
  });
  $("#detailEdit").addEventListener("click", () => {
    const area = $("#detailEditArea");
    const form = el(`<form class="settings-group"><label class="field"><span>作品名</span>
      <input id="eName" required value="${esc(t.name)}"></label>
      <label class="field"><span>作者</span><input id="eAuthor" value="${esc(t.author || "")}"></label>
      <button class="secondary-button" type="submit">保存する</button></form>`);
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = $("#eName").value.trim();
      if (!name) { showToast("作品名を入力してください"); return; }
      if (state.titles.some((x) => x.id !== t.id && normalizeText(x.name) === normalizeText(name))) {
        showToast("同じ作品名がすでに登録されています"); return;
      }
      t.name = name; t.author = $("#eAuthor").value.trim();
      showToast("保存しました"); save(); render(); openDetail(t.id);
    });
    area.replaceChildren(form); $("#eName").focus();
  });
  $("#detailSync").addEventListener("click", async () => {
    const st = $("#detailSyncStatus"); st.textContent = "候補を検索しています…";
    const holder = $("#detailCandidates");
    try {
      const found = await searchTitleCandidates(t);
      mergeCandidates(found);
      st.textContent = found.length ? `${found.length}件の候補が見つかりました。` : "候補は見つかりませんでした。";
      renderCandidateCards(holder, t.id);
    } catch (e) { st.textContent = e.message; }
  });
  $("#detailReleaseForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const volume = $("#dVolume").value.trim(), date = normalizeDate($("#dDate").value);
    if (!volume || !date) { showToast("巻数と発売日を確認してください"); return; }
    if (releaseExists({ titleId: t.id, volume, date })) { showToast("同じ巻数・発売日はすでに登録されています"); return; }
    state.releases.push({ id: uid(), titleId: t.id, volume, date, memo: $("#dMemo").value.trim(), price: null, isbn: "", sourceId: "", thumbnailUrl: "" });
    showToast("発売予定を追加しました"); save(); render(); openDetail(t.id);
  });
}
function candidateCard(c) {
  const card = el(`<article class="candidate">
    ${coverHTML(c.thumbnail, c.bookTitle)}
    <div class="candidate-main"><div class="row-title">${esc(c.bookTitle)}</div>
    <div class="row-sub">${esc(volumeLabel(c.volume))} ・ ${esc(c.date)}（${esc(daysLabel(c.date))}） ・ ${esc(c.sourceLabel)}${c.price ? " ・ " + esc(formatPrice(c.price)) : ""}</div>
    <div class="score-bar" aria-label="当てはまり度 ${c.score}"><i style="width:${Math.min(100, Math.max(0, c.score))}%"></i></div></div>
    <button class="secondary-button" type="button">取り込む</button></article>`);
  card.querySelector("button").addEventListener("click", () => importCandidate(c.id));
  return card;
}
function renderCandidateCards(holder, titleId) {
  if (!holder) return;
  const list = state.candidates.filter((c) => c.titleId === titleId);
  holder.replaceChildren(...list.map(candidateCard));
}
function renderCandidates() {
  renderCandidateCards(els.candidateList, state.sheetTitleId);
}
function importCandidate(candidateId) {
  const c = state.candidates.find((x) => x.id === candidateId);
  if (!c || !c.date) return;
  if (!releaseExists(c)) {
    state.releases.push({ id: uid(), titleId: c.titleId, volume: c.volume, date: c.date,
      memo: c.memo, price: c.price || null, isbn: c.isbn || "", sourceId: c.sourceId,
      thumbnailUrl: c.thumbnail || "", thumbnailConfirmed: Boolean(c.thumbnail) });
    const t = titleFor(c.titleId);
    if (t && !t.thumbnailUrl && c.thumbnail && String(c.volume) === "1") { t.thumbnailUrl = c.thumbnail; t.thumbnailVolume = "1"; }
  }
  state.candidates = state.candidates.filter((x) => x.id !== candidateId);
  state.calendarDate = dateOnly(c.date);
  save();
  showToast("発売予定に取り込みました");
  render(); renderCandidates(); renderBulkResults();
  if (state.currentTitleId === c.titleId && $("#view-detail").classList.contains("is-active")) openDetail(c.titleId);
}

/* ---------- カレンダー ---------- */
function renderCalendar() {
  const y = state.calendarDate.getFullYear(), m = state.calendarDate.getMonth();
  els.monthLabel.textContent = `${y}年${m + 1}月`;
  const first = new Date(y, m, 1);
  const start = new Date(y, m, 1 - first.getDay());
  const cells = ["日","月","火","水","木","金","土"].map((d) => el(`<div class="cal-weekday">${d}</div>`));
  for (let i = 0; i < 42; i++) {
    const day = new Date(start); day.setDate(start.getDate() + i);
    const key = isoDate(day);
    const hits = state.releases.filter((r) => r.date === key);
    const cell = el(`<button type="button" class="cal-day ${day.getMonth() !== m ? "is-out" : ""} ${key === isoDate(new Date()) ? "is-today" : ""}">
      <span>${day.getDate()}</span>${hits.length ? `<span class="dots">${hits.slice(0, 3).map(() => `<span class="dot"></span>`).join("")}</span><span class="cal-count">${hits.length}冊</span>` : ""}</button>`);
    cell.addEventListener("click", () => openDay(key, hits));
    cells.push(cell);
  }
  els.calendar.replaceChildren(...cells);
}
function openDay(key, hits) {
  $("#dayTitle").textContent = fmtDate.format(dateOnly(key)) + " の発売";
  const body = $("#dayDetail");
  body.replaceChildren(...(hits.length ? hits.map((r) => releaseRow(r))
    : [el(`<div class="empty-state"><span>この日の発売予定はありません。</span></div>`)]));
  $("#dayOverlay").hidden = false;
}

/* ---------- シート開閉 ---------- */
/* 修正: 開くたびに前回の登録状態をリセットする */
function resetSheet() {
  state.sheetTitleId = null;
  const after = $("#sheetAfterAdd"); if (after) after.hidden = true;
  const form = $("#titleForm"); if (form) form.reset();
  const rform = $("#releaseForm"); if (rform) rform.reset();
  if (els.candidateList) els.candidateList.replaceChildren();
  if (els.syncStatus) els.syncStatus.textContent = "";
}
function openSheet() {
  resetSheet();
  $("#sheetOverlay").hidden = false;
  document.body.style.overflow = "hidden";
  setTimeout(() => $("#mangaTitle").focus(), 50);
}
function closeSheet() {
  $("#sheetOverlay").hidden = true;
  document.body.style.overflow = "";
  $("#suggestionList").hidden = true;
}
$("#fabAdd").addEventListener("click", openSheet);
$("#railAdd").addEventListener("click", openSheet);
$("#sheetClose").addEventListener("click", closeSheet);
$("#sheetOverlay").addEventListener("click", (e) => { if (e.target.id === "sheetOverlay") closeSheet(); });
function closeDay() { $("#dayOverlay").hidden = true; }
$("#dayClose").addEventListener("click", closeDay);
$("#dayOverlay").addEventListener("click", (e) => { if (e.target.id === "dayOverlay") closeDay(); });
/* ---------- 表紙の拡大表示 ---------- */
/* Google Books の表紙は zoom=0 で大きい版が返ることがあるので、拡大時だけ差し替える */
function hiResCoverUrl(url) {
  const u = String(url || "").replace(/^http:/, "https:");
  if (!u.includes("books.google")) return u;
  return u.replace(/([?&])zoom=\d/, "$1zoom=0").replace(/&edge=curl/g, "");
}
let lightboxToken = 0;
/* ---------- 別レコードの高解像度表紙を探す ----------
   Google Books では同じ本でも複数のレコードがあり、大きい表紙（zoom=0）が
   実物のレコードとプレースホルダーのレコードが混在する。現在のレコードに
   大きい表紙が無い場合、ISBN・書名から別レコードを探して付け替える */
function googleIdFromUrl(url) {
  const m = String(url || "").match(/[?&]id=([A-Za-z0-9_-]+)/);
  return m ? m[1] : null;
}
function googleCoverUrl(id, zoom) {
  return `https://books.google.com/books/content?id=${id}&printsec=frontcover&img=1&zoom=${zoom}&source=gbs_api`;
}
function probeImageSize(url, timeoutMs = 4000) {
  return new Promise((resolve) => {
    const im = new Image();
    const timer = setTimeout(() => resolve(null), timeoutMs);
    im.onload = () => { clearTimeout(timer); resolve({ w: im.naturalWidth, h: im.naturalHeight }); };
    im.onerror = () => { clearTimeout(timer); resolve(null); };
    im.src = url;
  });
}
const isPlaceholderSize = (s) => Boolean(s) && s.w === 575 && s.h === 750;
async function googleBookFetch(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error("google books " + res.status);
  return res.json();
}
async function googleVolumeById(id) {
  const params = new URLSearchParams({ fields: "volumeInfo(title,authors,industryIdentifiers)" });
  const gk = usableGoogleKey(); if (gk) params.set("key", gk);
  return googleBookFetch(`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(id)}?${params.toString()}`);
}
async function googleVolumeSearch(q) {
  const params = new URLSearchParams({ q, printType: "books", langRestrict: "ja", maxResults: "10", country: "JP",
    fields: "items(id,volumeInfo(title,authors,imageLinks))" });
  const gk = usableGoogleKey(); if (gk) params.set("key", gk);
  return googleBookFetch(`https://www.googleapis.com/books/v1/volumes?${params.toString()}`);
}
async function findAltCoverRecord(title, currentUrl, known) {
  const id0 = googleIdFromUrl(currentUrl);
  if (!id0 || !title) return { winner: null, completed: false };
  const deadline = Date.now() + 9000;
  let vol0 = known?.vol0 || "", isbn = known?.isbn || "";
  let completed = true;
  if (!known) {
    try {
      const info = (await googleVolumeById(id0))?.volumeInfo || {};
      vol0 = extractVolume(info.title || "", title.name);
      const ids = Array.isArray(info.industryIdentifiers) ? info.industryIdentifiers : [];
      isbn = (ids.find((x) => x.type === "ISBN_13") || ids.find((x) => x.type === "ISBN_10") || {}).identifier || "";
    } catch { completed = false; /* レコード情報が取れなくても書名検索で続行 */ }
  }
  const queries = [];
  if (isbn) queries.push(`isbn:${isbn}`);
  const titleQuery = [`intitle:${title.name}`];
  if (title.author) titleQuery.push(`inauthor:${title.author}`);
  queries.push(titleQuery.join(" "));
  const seen = new Set([id0]);
  const candidates = [];
  for (const q of queries) {
    if (candidates.length >= 6 || Date.now() > deadline) break;
    let data;
    try { data = await googleVolumeSearch(q); } catch { completed = false; continue; }
    for (const item of (Array.isArray(data.items) ? data.items : [])) {
      if (!item.id || seen.has(item.id)) continue;
      const info = item.volumeInfo || {};
      if (isChapterSaleItem(info)) continue;
      if (!info.imageLinks?.thumbnail && !info.imageLinks?.smallThumbnail) continue;
      const nt = normalizeText(info.title || ""), nname = normalizeText(title.name);
      const itemVol = extractVolume(info.title || "", title.name);
      const titleOk = nt === nname || nt.startsWith(nname) || Boolean(itemVol);
      const volOk = vol0 ? (!itemVol || itemVol === vol0) : (!itemVol || itemVol === "1");
      const authorOk = !title.author || !(info.authors || []).length
        || (info.authors || []).some((a) => normalizeText(a).includes(normalizeText(title.author)) || normalizeText(title.author).includes(normalizeText(a)));
      if (titleOk && volOk && authorOk) { seen.add(item.id); candidates.push(item.id); }
    }
  }
  for (const id of candidates.slice(0, 6)) {
    if (Date.now() > deadline) break;
    const size = await probeImageSize(googleCoverUrl(id, 0));
    if (size && !isPlaceholderSize(size)) return { winner: { thumbUrl: googleCoverUrl(id, 1), hiUrl: googleCoverUrl(id, 0) }, completed };
  }
  return { winner: null, completed };
}
/* ISBN の正規化（10桁は13桁に変換）と版元ドットコム（hanmoto）の書影URL */
function toIsbn13(isbn) {
  const d = String(isbn || "").replace(/[^0-9Xx]/g, "").toUpperCase();
  if (/^97[89]\d{10}$/.test(d)) return d;
  if (/^\d{9}[\dX]$/.test(d)) {
    const base = "978" + d.slice(0, 9);
    let sum = 0;
    for (let i = 0; i < 12; i++) sum += Number(base[i]) * (i % 2 ? 3 : 1);
    return base + String((10 - (sum % 10)) % 10);
  }
  return "";
}
const hanmotoCoverUrl = (isbn13) => `https://img.hanmoto.com/bd/img/${isbn13}.jpg`;
function openLightbox(url, title, isbnHint) {
  if (!url) return;
  const img = $("#lightboxImg");
  const original = String(url).replace(/^http:/, "https:");
  const token = ++lightboxToken;
  img.onerror = null;
  img.removeAttribute("src");
  img.style.opacity = "0"; /* 大きい版の判定が終わるまで表示しない */
  $("#lightbox").hidden = false;
  const show = (srcToShow) => {
    if (token !== lightboxToken) return;
    img.src = srcToShow;
    img.style.opacity = "1";
  };
  (async () => {
    /* 前回見つけた大きい表紙（hanmoto 等）があればそれを優先 */
    if (title?.hiCoverUrl && isbnHint && title.hiCoverIsbn && toIsbn13(title.hiCoverIsbn) === toIsbn13(isbnHint)) {
      const s = await probeImageSize(title.hiCoverUrl, 5000);
      if (token !== lightboxToken) return;
      if (s) { show(title.hiCoverUrl); return; }
    }
    const hi = hiResCoverUrl(original);
    let origSize = null;
    if (hi !== original) {
      const [hiSize, os] = await Promise.all([probeImageSize(hi, 6000), probeImageSize(original, 6000)]);
      origSize = os;
      if (token !== lightboxToken) return;
      if (hiSize && !isPlaceholderSize(hiSize)) { show(hi); return; }
    } else if (!isbnHint || !title) { show(original); return; }
    else {
      origSize = await probeImageSize(original, 6000);
      if (token !== lightboxToken) return;
    }
    /* 現在のレコードに大きい表紙が無い → 代替を探す（完了した場合のみ24時間は再探索しない） */
    if (!title) { show(original); return; }
    const searchedAt = Number(title.coverSearchAt || 0);
    if (Date.now() - searchedAt <= 24 * 3600 * 1000) { show(original); return; }
    let id0 = googleIdFromUrl(original);
    let isbn = isbnHint || "", vol0 = "", completed = true, recordKnown = null;
    if (id0 && !isbn) {
      try {
        const info = (await googleVolumeById(id0))?.volumeInfo || {};
        vol0 = extractVolume(info.title || "", title.name);
        const ids = Array.isArray(info.industryIdentifiers) ? info.industryIdentifiers : [];
        isbn = (ids.find((x) => x.type === "ISBN_13") || ids.find((x) => x.type === "ISBN_10") || {}).identifier || "";
        recordKnown = { isbn, vol0 };
      } catch { completed = false; }
    }
    /* 元画像が Google 以外（hanmoto 等）でも、ISBN があれば Google の大きい表紙を探す */
    if (!id0 && isbn) {
      try {
        const data = await googleVolumeSearch(`isbn:${toIsbn13(isbn) || isbn}`);
        const item = (Array.isArray(data.items) ? data.items : []).find((x) => x.id && !isChapterSaleItem(x.volumeInfo || {}));
        if (item) {
          const sz = await probeImageSize(googleCoverUrl(item.id, 0), 6000);
          if (token !== lightboxToken) return;
          if (sz && !isPlaceholderSize(sz) && (!origSize || sz.w > origSize.w)) {
            title.hiCoverUrl = googleCoverUrl(item.id, 0);
            title.hiCoverIsbn = toIsbn13(isbn) || isbn;
            save();
            show(title.hiCoverUrl);
            return;
          }
          id0 = item.id; /* 別レコード探索の起点にする */
        }
      } catch { completed = false; }
    }
    /* 版元ドットコム（hanmoto）: ISBN で書影を引く。Google の通常版より大きい場合だけ採用 */
    let hanmotoUrl = "";
    const isbn13 = toIsbn13(isbn);
    if (isbn13) {
      const hs = await probeImageSize(hanmotoCoverUrl(isbn13), 5000);
      if (token !== lightboxToken) return;
      if (hs && hs.w >= 180 && (!origSize || hs.w > origSize.w)) hanmotoUrl = hanmotoCoverUrl(isbn13);
    }
    /* Google の別レコード探索（見つかれば表紙ごと付け替え） */
    if (id0) {
      const alt = await findAltCoverRecord(title, googleIdFromUrl(original) ? original : googleCoverUrl(id0, 1), recordKnown).catch(() => ({ winner: null, completed: false }));
      if (token !== lightboxToken) return;
      if (alt.winner) {
        title.thumbnailUrl = alt.winner.thumbUrl;
        delete title.hiCoverUrl;
        save();
        show(alt.winner.hiUrl);
        return;
      }
      if (!alt.completed) completed = false;
    }
    if (hanmotoUrl) {
      title.hiCoverUrl = hanmotoUrl; /* 拡大表示用に保持（サムネイルは Google 側のまま） */
      title.hiCoverIsbn = isbn13;
      save();
      show(hanmotoUrl);
      return;
    }
    if (completed) {
      title.coverSearchAt = Date.now();
      delete title.coverAltCheckedAt;
      save();
    }
    show(original);
  })();
}
function closeLightbox() {
  lightboxToken++;
  $("#lightbox").hidden = true;
  const img = $("#lightboxImg");
  img.removeAttribute("src");
  img.style.opacity = "0";
}
$("#lightboxClose").addEventListener("click", closeLightbox);
$("#lightbox").addEventListener("click", (e) => { if (e.target.id === "lightbox") closeLightbox(); });

/* ---------- キーボードショートカット ---------- */
function openShortcutHelp() { $("#helpOverlay").hidden = false; }
function closeShortcutHelp() { $("#helpOverlay").hidden = true; }
$("#helpClose").addEventListener("click", closeShortcutHelp);
$("#helpOverlay").addEventListener("click", (e) => { if (e.target.id === "helpOverlay") closeShortcutHelp(); });
document.addEventListener("keydown", (e) => {
  if (e.isComposing) return; /* 日本語変換中は誤発動させない */
  if (e.key === "Escape") {
    closeSheet(); closeDay(); closeShortcutHelp(); closeLightbox();
    document.body.style.overflow = "";
    return;
  }
  if (e.ctrlKey || e.metaKey || e.altKey) return; /* ブラウザ/OSの操作を奪わない */
  const target = e.target;
  const editing = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement
    || target instanceof HTMLSelectElement || target?.isContentEditable;
  if (editing) return; /* 入力中は Esc 以外無効 */
  /* 何か開いている間は Esc 以外無効（? でヘルプを閉じる操作だけ許可） */
  const anyOpen = !$("#sheetOverlay").hidden || !$("#dayOverlay").hidden || !$("#lightbox").hidden;
  if (e.key === "?") {
    e.preventDefault();
    if ($("#helpOverlay").hidden) openShortcutHelp(); else closeShortcutHelp();
    return;
  }
  if (anyOpen || !$("#helpOverlay").hidden) return;
  switch (e.key) {
    case "/": {
      e.preventDefault();
      switchTab("library");
      const input = $("#searchInput");
      input.focus(); input.select();
      break;
    }
    case "n":
      e.preventDefault();
      openSheet();
      break;
    case "1": switchTab("home"); render(); break;
    case "2": switchTab("library"); render(); break;
    case "3": switchTab("calendar"); render(); break;
    case "4": switchTab("settings"); render(); break;
  }
});

/* ---------- 作品登録フォーム + オートコンプリート ---------- */
const titleInput = $("#mangaTitle");
titleInput.addEventListener("input", (e) => debouncedSuggestions(e.target.value));
titleInput.addEventListener("focus", (e) => { if (e.target.value.trim().length >= 2) debouncedSuggestions(e.target.value); });
titleInput.addEventListener("keydown", (e) => {
  const list = $("#suggestionList");
  if (list.hidden) return;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    suggestionIndex = e.key === "ArrowDown"
      ? Math.min(suggestionIndex + 1, suggestionItems.length - 1)
      : Math.max(suggestionIndex - 1, 0);
    [...list.children].forEach((c, i) => c.classList.toggle("is-selected", i === suggestionIndex));
  } else if (e.key === "Enter" && suggestionIndex >= 0) {
    e.preventDefault(); pickSuggestion(suggestionIndex);
  }
});
document.addEventListener("click", (e) => {
  if (!e.target.closest(".autocomplete-field")) $("#suggestionList").hidden = true;
});
$("#titleForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const name = titleInput.value.trim();
  const author = $("#mangaAuthor").value.trim();
  if (!name) return;
  /* 修正: 全角/半角・大文字小文字・空白の違いを無視して重複判定 */
  let t = state.titles.find((x) => normalizeText(x.name) === normalizeText(name));
  if (!t) {
    t = { id: uid(), name, author, thumbnailUrl: "", createdAt: Date.now() };
    state.titles.push(t);
    showToast(`「${name}」を登録しました`);
  } else { showToast(`「${t.name}」は登録済みです`); }
  save();
  ensureTitleCover(t);
  render();
  closeSheet(); /* 追加後は「登録しました」のトーストだけを残す */
});

/* ---------- 一括新刊チェック ---------- */
let bulkRunning = false, bulkCancel = false;
async function bulkCheck() {
  if (bulkRunning) { bulkCancel = true; return; }
  if (!state.titles.length) { showToast("先に作品を登録してください"); return; }
  bulkRunning = true; bulkCancel = false;
  const status = $("#bulkStatus");
  const buttons = [$("#bulkCheckHome"), $("#bulkCheckLibrary")];
  buttons.forEach((b) => { if (b) { b.textContent = "チェックを止める"; } });
  const before = state.candidates.length;
  let done = 0, failures = 0;
  const targets = [...state.titles]; /* 実行中に作品が増減してもずれないようコピー */
  for (const t of targets) {
    if (bulkCancel) { status.textContent = "一括チェックを中断しました。"; break; }
    status.textContent = `一括チェック中… ${done + 1}/${targets.length} 「${t.name}」`;
    try {
      const found = await searchTitleCandidates(t);
      mergeCandidates(found);
    } catch { failures++; }
    done++;
  }
  const added = Math.max(0, state.candidates.length - before);
  if (!bulkCancel) {
    status.textContent = failures
      ? `チェック完了: 新しい候補 ${added}件（${failures}作品は取得に失敗しました）`
      : `チェック完了: 新しい候補 ${added}件が見つかりました。`;
  }
  bulkRunning = false;
  buttons.forEach((b) => { if (b) b.textContent = b.id === "bulkCheckHome" ? "一括でチェック" : "🔄 登録作品を一括で新刊チェック"; });
  renderBulkResults();
  if (added > 0) showToast(`新刊候補が${added}件見つかりました`);
}
function renderBulkResults() {
  const box = $("#bulkResults"); if (!box) return;
  if (!state.candidates.length) { box.replaceChildren(); return; }
  const head = el(`<div class="section-head"><h2>新刊候補（${state.candidates.length}件）</h2>
    <button class="secondary-button" type="button">すべて取り込む</button></div>`);
  head.querySelector("button").addEventListener("click", () => {
    const ids = state.candidates.map((c) => c.id);
    ids.forEach((id) => importCandidate(id));
    showToast(`${ids.length}件を取り込みました`);
  });
  const groups = new Map();
  state.candidates.forEach((c) => {
    if (!groups.has(c.titleId)) groups.set(c.titleId, []);
    groups.get(c.titleId).push(c);
  });
  const frag = [head];
  for (const [titleId, list] of groups) {
    frag.push(el(`<p class="group-label">${esc(titleFor(titleId)?.name || "")}</p>`));
    list.forEach((c) => frag.push(candidateCard(c)));
  }
  box.replaceChildren(...frag);
}

/* ---------- 通知（ブラウザ内 + Discord任意） ---------- */
async function sendDiscord(message) {
  if (!state.discordWebhookUrl) return false;
  try {
    const res = await fetch(state.discordWebhookUrl, { method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: message }) });
    return res.ok;
  } catch { return false; }
}
/* 修正: 手動実行（force）のときは「1日1回」の制限を無視して必ず送る */
async function checkNotifications({ automatic = false, force = false } = {}) {
  const targets = noticeReleases();
  if (!targets.length) { if (!automatic) showToast("通知対象はありません"); return; }
  let notified = {};
  try { notified = JSON.parse(localStorage.getItem(NOTIFIED_KEY) || "{}"); } catch {}
  const todayKey = isoDate(new Date());
  let sent = 0;
  for (const r of targets) {
    const key = `${r.id}:${r.date}`;
    /* 旧バージョンで保存した通知済み記録との互換性を保つ */
    if (!force && notified[key] === todayKey) continue;
    const browserKey = `browser:${key}`;
    const discordKey = `discord:${key}`;
    const t = titleFor(r.titleId);
    const message = `📚 ${t?.name || ""} ${volumeLabel(r.volume)} は ${daysLabel(r.date)}（${r.date}）`;
    let deliveredThisRelease = false;
    const browserEnabled = (state.autoNotify || force) && "Notification" in window && Notification.permission === "granted";
    const discordEnabled = (!automatic || state.autoNotify || force) && !!state.discordWebhookUrl;

    if (browserEnabled && (force || notified[browserKey] !== todayKey)) {
      try {
        new Notification("Books Book! 新刊のお知らせ", { body: message });
        notified[browserKey] = todayKey;
        deliveredThisRelease = true;
      } catch (error) {
        console.warn("ブラウザ通知を送信できませんでした", error);
      }
    }
    /* 自動実行時は自動通知設定が有効な場合だけ Discord に送る */
    if (discordEnabled && (force || notified[discordKey] !== todayKey)) {
      if (await sendDiscord(message)) {
        notified[discordKey] = todayKey;
        deliveredThisRelease = true;
      }
    }
    if (deliveredThisRelease) sent++;
  }
  try { localStorage.setItem(NOTIFIED_KEY, JSON.stringify(notified)); } catch {}
  if (!automatic) showToast(`${sent}件の通知を送りました`);
}

/* ---------- 設定・データ ---------- */
/* 修正: バックアップの中身を検証してから取り込む */
function sanitizeImport(parsed) {
  const titles = (Array.isArray(parsed.titles) ? parsed.titles : [])
    .filter((t) => t && typeof t.id === "string" && typeof t.name === "string");
  const ids = new Set(titles.map((t) => t.id));
  const releases = (Array.isArray(parsed.releases) ? parsed.releases : [])
    .map((r) => (r && ids.has(r.titleId) ? { ...r, date: normalizeDate(r.date), volume: String(r.volume ?? "?") } : null))
    .filter((r) => r && r.date)
    .map((r) => ({ ...r, id: r.id || uid() }));
  return { titles, releases };
}
function refreshSettingsFields() {
  $("#noticeDays").value = String(state.noticeDays);
  $("#autoNotify").checked = state.autoNotify;
  $("#googleApiKey").value = state.googleApiKey;
  $("#discordWebhook").value = state.discordWebhookUrl;
}
function bindSettings() {
  refreshSettingsFields();
  $("#noticeDays").addEventListener("change", (e) => { state.noticeDays = Number(e.target.value); save(); render(); });
  $("#autoNotify").addEventListener("change", async (e) => {
    state.autoNotify = e.target.checked;
    if (state.autoNotify && "Notification" in window && Notification.permission === "default") {
      await Notification.requestPermission();
    }
    save(); renderHome();
  });
  $("#googleApiKey").addEventListener("change", (e) => {
    state.googleApiKey = e.target.value.trim(); suggestionCache.clear(); save();
    if (state.googleApiKey && !usableGoogleKey()) {
      showToast("APIキーの形式が正しくありません。キーなしとして扱います（空欄でも検索できます）");
    }
  });
  $("#discordWebhook").addEventListener("change", (e) => { state.discordWebhookUrl = e.target.value.trim(); save(); });
  $("#notifyNow").addEventListener("click", () => checkNotifications({ force: true }));
  $("#discordTest").addEventListener("click", async () => {
    if (!state.discordWebhookUrl) { showToast("Webhook URLを入力してください"); return; }
    showToast(await sendDiscord("📚 Books Book! テスト通知です。") ? "テスト通知を送信しました" : "送信に失敗しました。URLを確認してください");
  });
  $("#exportButton").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify({ titles: state.titles, releases: state.releases }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `books-book-backup-${isoDate(new Date())}.json`;
    a.click(); URL.revokeObjectURL(a.href);
  });
  $("#importInput").addEventListener("change", async (e) => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const parsed = JSON.parse(await file.text());
      if (!Array.isArray(parsed.titles) || !Array.isArray(parsed.releases)) throw new Error("形式が違います");
      const clean = sanitizeImport(parsed);
      state.titles = clean.titles; state.releases = clean.releases; state.candidates = [];
      showToast(`バックアップを読み込みました（作品${clean.titles.length}件・発売予定${clean.releases.length}件）`); save(); render();
    } catch { showToast("読み込みに失敗しました。JSONバックアップを選んでください"); }
    e.target.value = "";
  });
  $("#clearAll").addEventListener("click", () => {
    if (!confirm("すべての作品・発売予定を削除します。本当によろしいですか？")) return;
    state.titles = []; state.releases = []; state.candidates = [];
    showToast("すべてのデータを削除しました"); save(); render(); renderBulkResults();
  });
}

$("#bulkCheckHome").addEventListener("click", bulkCheck);
$("#bulkCheckLibrary").addEventListener("click", () => { switchTab("home"); bulkCheck(); });

/* ---------- タブ・検索・カレンダー操作 ---------- */
document.querySelectorAll(".tab").forEach((b) =>
  b.addEventListener("click", () => { switchTab(b.dataset.tab); render(); }));
$("#homeToCalendar").addEventListener("click", () => switchTab("calendar"));
$("#searchInput").addEventListener("input", (e) => { state.search = e.target.value; renderLibrary(); });
$("#sortOrder").addEventListener("change", (e) => { state.sortOrder = e.target.value; renderLibrary(); });
$("#prevMonth").addEventListener("click", () => { state.calendarDate = new Date(state.calendarDate.getFullYear(), state.calendarDate.getMonth() - 1, 1); renderCalendar(); });
$("#nextMonth").addEventListener("click", () => { state.calendarDate = new Date(state.calendarDate.getFullYear(), state.calendarDate.getMonth() + 1, 1); renderCalendar(); });
$("#thisMonth").addEventListener("click", () => { state.calendarDate = dateOnly(new Date()); renderCalendar(); });

/* ---------- 起動 ---------- */
let settingsBound = false;
function bootApp(cloudData) {
  load(cloudData || null);
  if (!settingsBound) { bindSettings(); settingsBound = true; }
  else refreshSettingsFields();
  render();
  checkNotifications({ automatic: true });
}
if (window.BooksAuth?.start) window.BooksAuth.start(bootApp);
else bootApp(null); /* 認証が使えない環境ではローカルデータで起動 */
/* ---------- 手動更新（クラウドから最新を取得） ---------- */
let cloudRefreshing = false;
async function refreshFromCloud() {
  if (cloudRefreshing) return;
  if (!window.BooksAuth?.refresh) { showToast("この環境ではクラウド同期が無効です"); return; }
  cloudRefreshing = true;
  const btn = $("#railRefresh");
  if (btn) btn.classList.add("is-spinning");
  try {
    const res = await window.BooksAuth.refresh(() => ({
      titles: state.titles, releases: state.releases, noticeDays: state.noticeDays,
    }));
    if (res === "ok") showToast("最新の状態に更新しました");
    else if (res === "noauth") showToast("ログインが必要です");
    else if (res === "error") showToast("更新できませんでした。通信環境を確認してください");
  } finally {
    cloudRefreshing = false;
    if (btn) btn.classList.remove("is-spinning");
  }
}
$("#railRefresh")?.addEventListener("click", refreshFromCloud);
/* プル・トゥ・リフレッシュ: 先頭までスクロールした状態で引っ張ったら更新 */
(() => {
  const main = $("#main");
  const indicator = $("#ptrIndicator");
  if (!main || !indicator) return;
  let startY = null, pulling = false;
  main.addEventListener("touchstart", (e) => {
    startY = window.scrollY <= 0 && $("#lightbox").hidden && $("#sheetOverlay").hidden ? e.touches[0].clientY : null;
    pulling = false;
  }, { passive: true });
  main.addEventListener("touchmove", (e) => {
    if (startY === null) return;
    const dy = e.touches[0].clientY - startY;
    if (dy > 12 && window.scrollY <= 0) {
      if (e.cancelable) e.preventDefault();
      pulling = dy > 70;
      indicator.hidden = false;
      indicator.textContent = pulling ? "↻ 離すと更新" : "↓ 引っ張って更新";
    }
  }, { passive: false });
  main.addEventListener("touchend", () => {
    if (pulling) refreshFromCloud();
    indicator.hidden = true;
    startY = null; pulling = false;
  });
})();
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") { render(); checkNotifications({ automatic: true }); }
});
setInterval(() => checkNotifications({ automatic: true }), 15 * 60 * 1000);