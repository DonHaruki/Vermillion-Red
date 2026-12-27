/* =====================================================================
   Vermillion-Red · 朱红音志 — 交互式和纸馆藏主控制器 (app.js v2)
   实体封面装帧 · OBI 侧标与黑胶滑出 · 盲盒拆封仪式 · 全馆图表钻取
   · 随笔行内歌名直连 · 博物柜色票封面墙 · 歌姬双人叠影波形 · 30s 试听
   ===================================================================== */
(function () {
  "use strict";

  const ROUTES = ["overview", "catalog", "cabinet", "acoustic", "dual", "essays"];
  const MOTIF_LABEL = {
    obj_phone: "电话与铃声",
    obj_window: "门扉·窗·玻璃",
    obj_cup: "杯盏与液体",
    obj_clock: "钟表与唱针",
    obj_keepsake_travel: "贴身旧物·远行",
    col_white: "色相 · 白",
    col_blue: "色相 · 青蓝",
    col_red: "色相 · 赤绯",
    col_metal_black: "色相 · 金银黑",
  };
  const ARTIST_COLORS = {
    中山美穂: "#B8332A",
    菊池桃子: "#2C5E8A",
    中森明菜: "#7C1B28",
    松田聖子: "#C89B4B",
    浅香唯: "#2A6B78",
  };
  const EXTREME_LABELS = {
    longest_intro: { title: "最长前奏", unit: "s", field: "intro" },
    shortest_intro: { title: "最短前奏", unit: "s", field: "intro" },
    highest_breath: { title: "最高留白占比", unit: "%", field: "blank" },
    longest_outro: { title: "最长尾奏", unit: "s", field: "outro" },
    fastest_vocal: { title: "最快演唱音拍", unit: "拍/s", field: "mora" },
    slowest_vocal: { title: "最慢演唱音拍", unit: "拍/s", field: "mora" },
  };

  const state = {
    route: "overview",
    summary: null,
    catalog: null,
    cabinet: null,
    essays: null,
    trackById: new Map(),
    prewarmed: false,
    circadianMode: "dual",
    // catalog filters & drill-down
    catView: "albums",
    catQuery: "",
    catArtist: "",
    catShelf: "",
    catStatus: "all",
    catFmt: "",
    catDecade: "",
    catHour: null,
    catMonth: "",
    catSort: "plays_desc",
    catPage: 1,
    expandedAlbumKey: null,
    highlightAlbumKey: null,
    // cabinet
    activeMotifId: "obj_phone",
    activeSwatchId: "sw_red_1",
    showPalettePlate: false,
    // acoustic
    waveMode: "compare",
    duetArtists: ["中森明菜", "松田聖子"],
    activeTheme: null,
    activeExtreme: "longest_intro",
    // dual
    dualMetric: "plays",
    eraMode: "real",
    // essays
    activeEssayId: "motifs",
    essayRelaxed: false,
    // lightbox
    lightboxList: [],
    lightboxIdx: 0,
    // search & focus management
    essayIndex: null,
    essayTrackMentions: new Map(),
    searchSelIdx: -1,
    lastFocused: null,
    activeDialog: null,
    // audio preview cache & player
    previewCache: new Map(),
    audio: null,
    audioPlaying: false,
    audioTrackId: null,
    // crate flip treasure picker
    crateHistory: [],
    crateTimers: [],
    crateSeq: 0,
    drawerCloseTimer: null,
    loadedCovers: new Set(),
    // remote ambient BGM vinyl deck (preload="none" lazy load)
    bgm: {
      tracks: [],
      spec: "AAC 192K",
      idx: 0,
      playing: false,
      expanded: false,
      mode: "list", // list | one | shuffle
      volume: 0.55,
      muted: false,
      audio: null,
      loadedIdx: -1,
      pausedByPreview: false,
      fadeSeq: 0,
    },
  };

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function numVal(v, suffix = "") {
    if (v === null || v === undefined) return "—";
    if (typeof v === "object" && v.median !== undefined) return `${v.median}${suffix}`;
    if (typeof v === "number" && Number.isFinite(v)) return `${v}${suffix}`;
    return String(v);
  }

  function fmtDur(sec) {
    const s = Math.max(0, Math.round(Number(sec) || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
  }

  function hexToRgbStr(hex) {
    const h = hex.replace("#", "");
    const n = parseInt(h, 16);
    return `RGB(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255})`;
  }

  function coverHTML(cover, altText, sizeClass = "cover-sm") {
    const ch = (altText || "音").trim().slice(0, 1);
    if (!cover) {
      return `<span class="cover-frame ${sizeClass}"><span class="cover-fallback">${esc(ch)}</span></span>`;
    }
    return `<span class="cover-frame ${sizeClass}"><img src="${esc(cover)}" alt="${esc(altText || "专辑封面")}" loading="lazy" decoding="async" data-cover-retry="1" /></span>`;
  }

  function showToast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => { t.hidden = true; }, 2200);
  }

  async function loadJSON(name) {
    const key = name.replace(".json", "");
    if (state[key]) return state[key];
    const resp = await fetch(`data/${name}`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status} loading ${name}`);
    const data = await resp.json();
    state[key] = data;
    if (key === "catalog") {
      state.trackById.clear();
      (data.tracks || []).forEach((t) => state.trackById.set(t.id, t));
    }
    if (key === "essays") {
      state.essayTrackMentions.clear();
      state.essayIndex = (data.essays || []).map((e) => {
        const tmp = document.createElement("div");
        tmp.innerHTML = e.html || "";
        indexEssayTrackMentions(e, tmp, state.essayTrackMentions);
        return {
          id: e.id,
          volume: e.volume,
          title: e.title,
          subtitle: e.subtitle,
          summary: e.summary,
          text: (tmp.textContent || "").replace(/\s+/g, " ").trim(),
        };
      });
    }
    return data;
  }

  /* WCAG 相对亮度钳位，确保博物柜色票强调色在昼夜双调下均清晰可读 */
  function clampAccentForTheme(hex) {
    const h = String(hex || "").replace("#", "");
    if (h.length !== 6) return document.documentElement.dataset.theme === "night" ? "#DF564B" : "#B8332A";
    const toLin = (c) => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    const r = parseInt(h.slice(0, 2), 16);
    const g = parseInt(h.slice(2, 4), 16);
    const b = parseInt(h.slice(4, 6), 16);
    const lum = 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
    const night = document.documentElement.dataset.theme === "night";
    if (!night && lum > 0.40) return "#635B50";
    if (night && lum < 0.14) return "#D6CEBF";
    return `#${h}`;
  }

  /* 模态与抽屉焦点捕获 / 归还 */
  function getFocusable(root) {
    return Array.from(root.querySelectorAll('button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter((n) => n.offsetParent !== null);
  }

  function activateDialog(dialogEl) {
    if (!state.activeDialog) state.lastFocused = document.activeElement;
    state.activeDialog = dialogEl;
    const focusables = getFocusable(dialogEl);
    if (focusables.length) focusables[0].focus();
  }

  function releaseDialog(dialogEl) {
    if (state.activeDialog === dialogEl) {
      state.activeDialog = null;
      const prev = state.lastFocused;
      state.lastFocused = null;
      if (prev && typeof prev.focus === "function" && document.body.contains(prev)) {
        prev.focus();
      }
    }
  }

  function prewarmData() {
    if (state.prewarmed) return;
    state.prewarmed = true;
    const run = () => {
      loadJSON("catalog.json").catch(() => {});
      loadJSON("cabinet.json").catch(() => {});
      loadJSON("essays.json").catch(() => {});
    };
    if ("requestIdleCallback" in window) window.requestIdleCallback(run, { timeout: 1800 });
    else setTimeout(run, 700);
  }

  /* ==================== 路由与深链解析 ==================== */
  function parseHash() {
    const raw = (location.hash || "#overview").replace(/^#/, "");
    const [pathPart, qs] = raw.split("?");
    const [r, sub] = pathPart.split("/");
    const params = qs ? new URLSearchParams(qs) : null;
    if (r === "track" && sub) {
      return { route: "overview", sub: null, openTrackId: sub, params: null };
    }
    return { route: ROUTES.includes(r) ? r : "overview", sub: sub || null, openTrackId: null, params };
  }

  function applyCatalogParams(params) {
    if (!params) return;
    resetCatalogFilters();
    if (params.get("artist")) state.catArtist = params.get("artist");
    if (params.get("shelf")) state.catShelf = params.get("shelf");
    if (params.get("status")) state.catStatus = params.get("status");
    if (params.get("fmt")) state.catFmt = params.get("fmt");
    if (params.get("decade")) state.catDecade = params.get("decade");
    if (params.get("month")) state.catMonth = params.get("month");
    if (params.get("q")) state.catQuery = params.get("q");
    if (params.get("view")) state.catView = params.get("view") === "tracks" ? "tracks" : "albums";
    if (params.get("hour") !== null && params.get("hour") !== "") {
      const h = parseInt(params.get("hour"), 10);
      if (Number.isFinite(h) && h >= 0 && h <= 23) state.catHour = h;
    }
  }

  async function navigate(route, sub, opts) {
    if (!ROUTES.includes(route)) route = "overview";
    state.route = route;
    if (opts && opts.params && route === "catalog") {
      applyCatalogParams(opts.params);
    }
    if (sub) {
      if (route === "essays") state.activeEssayId = sub;
      if (route === "cabinet") {
        if (MOTIF_LABEL[sub]) state.activeMotifId = sub;
        else if (sub.startsWith("sw_")) state.activeSwatchId = sub;
      }
    }

    $$(".nav-tab").forEach((b) => {
      const active = b.dataset.route === route;
      b.classList.toggle("is-active", active);
      b.setAttribute("aria-selected", String(active));
      b.tabIndex = active ? 0 : -1;
    });
    ROUTES.forEach((r) => {
      const sec = $(`#view-${r}`);
      if (!sec) return;
      sec.hidden = r !== route;
      sec.classList.toggle("is-active", r === route);
    });

    if (!(opts && opts.skipHash)) {
      const targetHash = sub ? `#${route}/${sub}` : `#${route}`;
      if (location.hash !== targetHash) history.replaceState(null, "", targetHash);
    }

    window.scrollTo({ top: 0, behavior: "instant" });
    $("#reading-progress").style.width = "0";

    // 若切入阅览室且数据尚未到达，先渲染轻量骨架屏避免短暂空白
    if (route === "essays" && !state.essays) {
      $("#view-essays").innerHTML = `
        <div class="essay-skeleton">
          <div class="skel-line" style="width:28%;height:12px;"></div>
          <div class="skel-line" style="width:52%;height:28px;"></div>
          <div class="skel-line" style="width:94%;"></div>
          <div class="skel-line" style="width:88%;"></div>
          <div class="skel-line" style="width:91%;"></div>
          <div class="skel-line" style="width:65%;"></div>
        </div>
      `;
    }

    try {
      if (route === "overview") await renderOverview();
      if (route === "catalog") await renderCatalog();
      if (route === "cabinet") await renderCabinet();
      if (route === "acoustic") await renderAcoustic();
      if (route === "dual") await renderDual();
      if (route === "essays") await renderEssays();
    } catch (err) {
      $(`#view-${route}`).innerHTML = `<div class="loading-placard">加载馆藏数据时出现问题：${esc(err.message)}</div>`;
    }
  }

  /* ==================== 序厅：总览 ==================== */
  async function renderOverview() {
    const s = await loadJSON("summary.json");
    $("#snapshot-chip").textContent = `快照 ${(s.generated_at || "").slice(0, 10)}`;
    $("#footer-stamp").textContent = `SNAPSHOT ${s.db_snapshot} · ${s.tracks} TRACKS · ${s.covers_count || 0} COVERS`;

    const el = $("#view-overview");
    el.innerHTML = `
      <header class="hero-header">
        <div class="hero-sleeve">
          <span class="hero-watermark" aria-hidden="true">VERMILLION-RED</span>
          <div class="kicker">Vermillion-Red · 小明藏音</div>
          <h1 class="hero-title hero-title-art">
            <span class="hero-art-main"><span class="hero-art-lead">朱</span>红音志</span>
            <span class="hero-art-sub">
              <span class="hero-art-rule" aria-hidden="true"></span>
              <span class="hero-art-tagline">一座私人无损听歌馆藏</span>
              <span class="mono hero-art-cat" aria-hidden="true">CAT. 2024–2026</span>
            </span>
          </h1>
          <p class="hero-lead">
            自 ${esc(s.first_ever.date.slice(0, 10))} 按下第一首《${esc(s.first_ever.title)}》起，
            这座和纸书志式的馆藏持续记录本地无损播放的每一个整点、每一枚昭和旧物与传统色相，以及字里行间的呼吸留白。
          </p>
        </div>
        <aside class="hero-side">
          <div class="milestone-row">
            <div class="milestone-with-cover">
              ${coverHTML(s.first_ever.cover, s.first_ever.artist, "cover-sm")}
              <div style="min-width:0;">
                <span class="milestone-label">生涯起点 · FIRST PLAY</span>
                <button type="button" class="milestone-value" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%;" data-open-track="${esc(s.first_ever.id)}">
                  ${esc(s.first_ever.artist)}《${esc(s.first_ever.title)}》
                </button>
                <span class="milestone-meta">${esc(s.first_ever.date)}</span>
              </div>
            </div>
          </div>
          <div class="milestone-row">
            <div class="milestone-with-cover">
              ${coverHTML(s.latest_ever.cover, s.latest_ever.artist, "cover-sm")}
              <div style="min-width:0;">
                <span class="milestone-label">最近驻留 · LATEST PLAY</span>
                <button type="button" class="milestone-value" style="display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;width:100%;" data-open-track="${esc(s.latest_ever.id)}">
                  ${esc(s.latest_ever.artist)}《${esc(s.latest_ever.title)}》
                </button>
                <span class="milestone-meta">${esc(s.latest_ever.date)} · 第 ${s.latest_ever.plays} 次播放</span>
              </div>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:4px;">
            <button type="button" class="action-btn" id="ov-blindbox">替我挑一张</button>
            <button type="button" class="ghost-btn" data-go="cabinet">入博物柜 →</button>
          </div>
        </aside>
      </header>

      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">累计无损聆听时长</div>
          <div class="kpi-val">${s.total_hours.toFixed(1)}<span class="kpi-unit">小时</span></div>
          <div class="kpi-note">折合连续 ${s.total_days.toFixed(1)} 天 · 加权曲长 ${s.weighted_hours}h</div>
        </div>
        <div class="kpi-card is-indigo">
          <div class="kpi-label">在役馆藏曲目</div>
          <div class="kpi-val">${s.tracks}<span class="kpi-unit">轨</span></div>
          <div class="kpi-note">${s.albums_count} 张专辑/合辑 · ${s.covers_count || 0} 幅纸感封面 · 无损 ${s.lossless_pct}%</div>
        </div>
        <div class="kpi-card is-gold">
          <div class="kpi-label">排重播放总次数</div>
          <div class="kpi-val">${s.total_plays.toLocaleString()}<span class="kpi-unit">次</span></div>
          <div class="kpi-note">已播 ${s.played_tracks} 首 · 均播 ${s.avg_plays} 次/首</div>
        </div>
        <div class="kpi-card is-sage">
          <div class="kpi-label">待拆封零播库存</div>
          <div class="kpi-val">${s.unplayed_tracks}<span class="kpi-unit">首</span></div>
          <div class="kpi-note">净长 ${s.unplayed_hours} 小时 · 留待有缘再遇</div>
        </div>
      </div>

      <div class="grid-2">
        <div class="panel">
          <div class="section-head">
            <div>
              <h2>24 小时听歌生物钟</h2>
              <div class="sec-sub">点击任意整点柱条，直接钻取该时段末播曲目</div>
            </div>
            <div class="seg-group" id="circ-mode">
              <button type="button" class="seg-btn ${state.circadianMode === "dual" ? "is-active" : ""}" data-mode="dual">双端对照</button>
              <button type="button" class="seg-btn ${state.circadianMode === "local" ? "is-active" : ""}" data-mode="local">仅本地</button>
              <button type="button" class="seg-btn ${state.circadianMode === "netease" ? "is-active" : ""}" data-mode="netease">仅云端</button>
            </div>
          </div>
          <div class="chart-box" id="chart-circadian"></div>
          <div class="chart-legend">
            <span class="legend-item"><span class="legend-swatch" style="background:#C85A50"></span>本地无损末播（N=${s.circadian.local_total}）</span>
            <span class="legend-item"><span class="legend-swatch" style="background:#2C5E8A"></span>云端缓存参考（N=${s.circadian.netease_total}，聚合占比）</span>
          </div>
        </div>

        <div class="panel">
          <div class="section-head">
            <div>
              <h2>月度聆听编年轴</h2>
              <div class="sec-sub">点击任意月份，跳至唱片架检视当月曲目</div>
            </div>
          </div>
          <div class="chart-box" id="chart-timeline"></div>
          <div class="chart-legend">
            <span class="legend-item"><span class="legend-swatch" style="background:#C89B4B"></span>当月初播曲目</span>
            <span class="legend-item"><span class="legend-swatch" style="background:#B8332A"></span>当月末播驻留</span>
          </div>
        </div>
      </div>

      <div class="grid-2 block-gap">
        <div class="panel">
          <div class="section-head">
            <div>
              <h2>最近在听</h2>
              <div class="sec-sub">点击任意曲目拉开墨晕藏品档案卡</div>
            </div>
            <button type="button" class="ghost-btn" data-go="catalog">查看全部 →</button>
          </div>
          <div class="track-mini-list">
            ${s.recent_tracks.slice(0, 10).map((t, idx) => `
              <button type="button" class="track-mini-row has-cover" data-open-track="${esc(t.id)}">
                <span class="track-mini-idx">${String(idx + 1).padStart(2, "0")}</span>
                ${coverHTML(t.cover, t.artist, "cover-sm")}
                <span class="track-mini-main">
                  <div class="track-mini-title">${esc(t.title)}</div>
                  <div class="track-mini-sub">${esc(t.artist)} · ${esc(t.album)}</div>
                </span>
                <span class="track-mini-stat">${t.plays} 播<br><span class="muted" style="font-size:10.5px;">${(t.last || "").slice(5, 16)}</span></span>
              </button>
            `).join("")}
          </div>
        </div>

        <div class="panel">
          <div class="section-head">
            <div>
              <h2>陪伴时长之冠</h2>
              <div class="sec-sub">按「单曲时长 × 播放次数」实时重算</div>
            </div>
          </div>
          <div class="track-mini-list">
            ${s.top_duration.slice(0, 10).map((t, idx) => `
              <button type="button" class="track-mini-row has-cover" data-open-track="${esc(t.id)}">
                <span class="track-mini-idx">${String(idx + 1).padStart(2, "0")}</span>
                ${coverHTML(t.cover, t.artist, "cover-sm")}
                <span class="track-mini-main">
                  <div class="track-mini-title">${esc(t.title)}</div>
                  <div class="track-mini-sub">${esc(t.artist)} · ${fmtDur(t.dur)} · <span class="pill">${esc(t.fmt)}</span></div>
                </span>
                <span class="track-mini-stat">${t.hours.toFixed(1)}h<br><span class="muted" style="font-size:10.5px;">${t.plays} 播</span></span>
              </button>
            `).join("")}
          </div>
        </div>
      </div>

      <div class="panel block-gap">
        <div class="section-head">
          <div>
            <h2>核心歌手星图</h2>
            <div class="sec-sub">点击歌手直达唱片架并按该歌手筛选</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            ${s.formats.map((f) => `<span class="pill">${esc(f.fmt)} ${f.tracks}</span>`).join("")}
          </div>
        </div>
        <div class="artist-bars">
          ${(() => {
            const maxP = Math.max(1, ...s.top_artists.map((a) => a.plays));
            return s.top_artists.slice(0, 10).map((a) => `
              <button type="button" class="artist-bar-btn" data-filter-artist="${esc(a.artist)}">
                <div class="artist-bar-top">
                  <span><strong>${esc(a.artist)}</strong> <span class="muted" style="font-size:12px;">${a.played}/${a.tracks} 轨</span></span>
                  <span class="mono" style="font-size:12px;">${a.plays} 播 · ${a.hours.toFixed(1)}h</span>
                </div>
                <div class="artist-bar-track">
                  <div class="artist-bar-fill" style="width:${(a.plays / maxP) * 100}%"></div>
                </div>
              </button>
            `).join("");
          })()}
        </div>
      </div>
    `;

    const onHourDrill = (h) => {
      resetCatalogFilters();
      state.catHour = h;
      state.catView = "tracks";
      state.catSort = "last_desc";
      showToast(`已筛选 ${String(h).padStart(2, "0")}:00–${String(h).padStart(2, "0")}:59 末播曲目`);
      navigate("catalog");
    };
    const onMonthDrill = (m) => {
      resetCatalogFilters();
      state.catMonth = m;
      state.catView = "tracks";
      state.catSort = "last_desc";
      showToast(`已筛选 ${m} 活跃曲目`);
      navigate("catalog");
    };

    VRCharts.renderCircadianChart($("#chart-circadian"), s.circadian.local_counts, s.circadian.netease_counts, state.circadianMode, onHourDrill);
    VRExperiments.attachCircadian({ chart: $("#chart-circadian"), counts: s.circadian.local_counts,
      loadTracks: async () => (await loadJSON("catalog.json")).tracks || [], onOpen: openTrackDrawer, notify: showToast });
    VRCharts.renderTimelineChart($("#chart-timeline"), s.monthly, onMonthDrill);

    $("#circ-mode").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-mode]");
      if (!btn) return;
      state.circadianMode = btn.dataset.mode;
      $$("#circ-mode .seg-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      VRCharts.renderCircadianChart($("#chart-circadian"), s.circadian.local_counts, s.circadian.netease_counts, state.circadianMode, onHourDrill);
    VRExperiments.attachCircadian({ chart: $("#chart-circadian"), counts: s.circadian.local_counts,
      loadTracks: async () => (await loadJSON("catalog.json")).tracks || [], onOpen: openTrackDrawer, notify: showToast });
    });

    $("#ov-blindbox").addEventListener("click", openBlindboxModal);
    $$("[data-go]", el).forEach((b) => b.addEventListener("click", () => navigate(b.dataset.go)));
    $$("[data-filter-artist]", el).forEach((b) => {
      b.addEventListener("click", () => {
        resetCatalogFilters();
        state.catArtist = b.dataset.filterArtist;
        state.catView = "albums";
        navigate("catalog");
      });
    });

    prewarmData();
  }

  function resetCatalogFilters() {
    state.catQuery = "";
    state.catArtist = "";
    state.catShelf = "";
    state.catStatus = "all";
    state.catFmt = "";
    state.catDecade = "";
    state.catHour = null;
    state.catMonth = "";
    state.catSort = "plays_desc";
    state.catPage = 1;
    state.expandedAlbumKey = null;
    state.highlightAlbumKey = null;
  }

  /* ==================== 第一展厅：唱片架（封套/OBI/黑胶滑出） ==================== */
  async function renderCatalog() {
    const cat = await loadJSON("catalog.json");
    const el = $("#view-catalog");

    const artists = Array.from(new Set(cat.tracks.map((t) => t.artist))).sort((a, b) => a.localeCompare(b, "zh-CN"));
    const fmts = Array.from(new Set(cat.tracks.map((t) => t.fmt))).sort();

    el.innerHTML = `
      <header class="hero-header">
        <div>
          <div class="kicker">Hall I · Discography & Ledger</div>
          <h1 class="hero-title">唱片架与馆藏总账</h1>
          <p class="hero-lead">每张实体封套附带日式 OBI 侧标与点亮进度，悬停时滑出半截黑胶碟边。编年合辑已自动合并为整张唱片，切至总账表可细查单轨。</p>
        </div>
        <aside class="hero-side">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
            <span class="milestone-label">宝藏抽碟 · CRATE FLIP</span>
            <button type="button" class="action-btn" id="cat-blindbox">替我挑一张</button>
          </div>
          <div class="milestone-meta">从 ${getTreasurePool(cat.tracks).pool.length} 首少播宝藏与久违遗珠中物理翻牌（排除 0 播）。</div>
          <div style="display:flex;gap:8px;align-items:center;padding-top:4px;">
            <div class="seg-group" id="cat-view-switch">
              <button type="button" class="seg-btn ${state.catView === "albums" ? "is-active" : ""}" data-cview="albums">唱片架</button>
              <button type="button" class="seg-btn ${state.catView === "tracks" ? "is-active" : ""}" data-cview="tracks">总账表</button>
            </div>
            <button type="button" class="ghost-btn" id="cat-reset">重置筛选</button>
          </div>
        </aside>
      </header>

      <div class="toolbar">
        <input type="search" class="filter-input" id="cat-query" placeholder="搜索曲名 / 歌手 / 专辑 / 编号…" value="${esc(state.catQuery)}" />
        <select class="filter-select" id="cat-artist">
          <option value="">全部歌手</option>
          ${artists.map((a) => `<option value="${esc(a)}" ${state.catArtist === a ? "selected" : ""}>${esc(a)}</option>`).join("")}
        </select>
        <select class="filter-select" id="cat-status">
          <option value="all" ${state.catStatus === "all" ? "selected" : ""}>全部状态</option>
          <option value="played" ${state.catStatus === "played" ? "selected" : ""}>已播放</option>
          <option value="core" ${state.catStatus === "core" ? "selected" : ""}>高频核心 (≥10播)</option>
          <option value="unplayed" ${state.catStatus === "unplayed" ? "selected" : ""}>未拆封 (0播)</option>
        </select>
        <select class="filter-select" id="cat-fmt">
          <option value="">全部格式</option>
          ${fmts.map((f) => `<option value="${esc(f)}" ${state.catFmt === f ? "selected" : ""}>${esc(f)}</option>`).join("")}
        </select>
        <select class="filter-select" id="cat-decade">
          <option value="">全部年代</option>
          <option value="1970" ${state.catDecade === "1970" ? "selected" : ""}>1970s 及以前</option>
          <option value="1980" ${state.catDecade === "1980" ? "selected" : ""}>1980s</option>
          <option value="1990" ${state.catDecade === "1990" ? "selected" : ""}>1990s</option>
          <option value="2000" ${state.catDecade === "2000" ? "selected" : ""}>2000s 至今</option>
        </select>
        <select class="filter-select" id="cat-sort">
          <option value="plays_desc" ${state.catSort === "plays_desc" ? "selected" : ""}>按播次降序</option>
          <option value="hours_desc" ${state.catSort === "hours_desc" ? "selected" : ""}>按陪伴时长</option>
          <option value="last_desc" ${state.catSort === "last_desc" ? "selected" : ""}>按最近播放</option>
          <option value="year_asc" ${state.catSort === "year_asc" ? "selected" : ""}>按年份升序</option>
        </select>
        <span class="toolbar-meta" id="cat-count">—</span>
      </div>

      <div id="cat-chips"></div>
      <div id="cat-body"></div>
    `;

    const paintChips = () => {
      const box = $("#cat-chips");
      const chips = [];
      if (state.catHour !== null) {
        chips.push(`<span class="filter-chip">末播时段：${String(state.catHour).padStart(2, "0")}:00–${String(state.catHour).padStart(2, "0")}:59 <button type="button" data-clear-chip="hour" aria-label="清除时段">×</button></span>`);
      }
      if (state.catMonth) {
        chips.push(`<span class="filter-chip">活跃月份：${esc(state.catMonth)} <button type="button" data-clear-chip="month" aria-label="清除月份">×</button></span>`);
      }
      if (state.catShelf) {
        chips.push(`<span class="filter-chip">馆藏架位：${esc(state.catShelf)} <button type="button" data-clear-chip="shelf" aria-label="清除架位">×</button></span>`);
      }
      box.innerHTML = chips.length ? `<div class="active-filter-chips">${chips.join("")}</div>` : "";
      $$("[data-clear-chip]", box).forEach((b) => {
        b.addEventListener("click", () => {
          const k = b.dataset.clearChip;
          if (k === "hour") state.catHour = null;
          if (k === "month") state.catMonth = "";
          if (k === "shelf") state.catShelf = "";
          state.catPage = 1;
          paint();
        });
      });
    };

    const paint = () => {
      paintChips();
      const q = state.catQuery.trim().toLowerCase();
      const filtered = cat.tracks.filter((t) => {
        if (state.catArtist && t.artist !== state.catArtist) return false;
        if (state.catShelf && t.shelf !== state.catShelf) return false;
        if (state.catFmt && t.fmt !== state.catFmt) return false;
        if (state.catStatus === "played" && t.plays <= 0) return false;
        if (state.catStatus === "core" && t.plays < 10) return false;
        if (state.catStatus === "unplayed" && t.plays > 0) return false;
        if (state.catHour !== null) {
          if (!t.last) return false;
          const h = parseInt(t.last.slice(11, 13), 10);
          if (h !== state.catHour) return false;
        }
        if (state.catMonth) {
          const inFirst = (t.first || "").startsWith(state.catMonth);
          const inLast = (t.last || "").startsWith(state.catMonth);
          if (!inFirst && !inLast) return false;
        }
        if (state.catDecade) {
          if (!t.year) return false;
          if (state.catDecade === "1970" && t.year >= 1980) return false;
          if (state.catDecade === "1980" && (t.year < 1980 || t.year >= 1990)) return false;
          if (state.catDecade === "1990" && (t.year < 1990 || t.year >= 2000)) return false;
          if (state.catDecade === "2000" && t.year < 2000) return false;
        }
        if (q) {
          const hay = `${t.id} ${t.title} ${t.artist} ${t.album}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const body = $("#cat-body");
      if (state.catView === "albums") {
        const map = new Map();
        filtered.forEach((t) => {
          const grpArtist = t.shelf === "编年合辑" ? "群星合辑" : t.artist;
          const k = `${grpArtist}|||${t.album}`;
          if (!map.has(k)) {
            map.set(k, { key: k, artist: grpArtist, album: t.album, year: t.year, fmt: t.fmt, shelf: t.shelf, cover: t.cover, tracks: [], plays: 0, played: 0, sec: 0, last: "", covers: {} });
          }
          const g = map.get(k);
          g.tracks.push(t);
          g.plays += t.plays;
          if (t.plays > 0) g.played += 1;
          g.sec += t.dur * t.plays;
          // 按当前筛选结果中的最新末播时间聚合（未播专辑留空）。
          if (t.last && t.last > g.last) g.last = t.last;
          if (t.cover) g.covers[t.cover] = (g.covers[t.cover] || 0) + 1;
          if (t.year && (!g.year || t.year < g.year)) g.year = t.year;
        });
        const albums = Array.from(map.values()).map((g) => {
          const bestCov = Object.entries(g.covers).sort((a, b) => b[1] - a[1])[0];
          g.cover = bestCov ? bestCov[0] : g.cover;
          return g;
        });
        albums.sort((a, b) => {
          if (state.catSort === "hours_desc") return b.sec - a.sec;
          if (state.catSort === "last_desc") return b.last.localeCompare(a.last) || b.plays - a.plays || b.sec - a.sec;
          if (state.catSort === "year_asc") return (a.year || 9999) - (b.year || 9999);
          return b.plays - a.plays || b.sec - a.sec;
        });
        $("#cat-count").textContent = `${albums.length} 张专辑 · ${filtered.length} 轨`;
        if (!albums.length) {
          body.innerHTML = `<div class="loading-placard">未找到符合条件的唱片。</div>`;
          return;
        }
        body.innerHTML = `<div class="album-grid">${albums.map((a) => {
          const pct = (a.played * 100) / Math.max(1, a.tracks.length);
          const expanded = state.expandedAlbumKey === a.key;
          const highlighted = state.highlightAlbumKey === a.key;
          const isDsd = a.fmt === "DSD64";
          return `
            <article class="album-card ${expanded ? "is-expanded" : ""} ${highlighted ? "is-highlighted" : ""}" data-album-card="${esc(a.key)}">
              <button type="button" class="album-card-head" data-album-key="${esc(a.key)}" aria-expanded="${expanded ? "true" : "false"}">
                <div class="album-sleeve-row">
                  <div class="album-sleeve-stage">
                    <span class="vinyl-peek" aria-hidden="true"></span>
                    <span class="obi-strip ${isDsd ? "is-dsd" : ""}">
                      <span>${esc(a.fmt)}</span>
                      <span class="obi-yr">${a.year ? esc(a.year) : "—"}</span>
                    </span>
                    ${coverHTML(a.cover, a.artist, "cover-md")}
                  </div>
                  <div class="album-meta-col">
                    <div class="album-title">${esc(a.album)}</div>
                    <div class="album-artist">${esc(a.artist)} · ${a.tracks.length} 轨</div>
                    <div class="mono" style="font-size:12px;color:var(--vermillion);margin-top:2px;">${a.plays} 播 · ${(a.sec / 3600).toFixed(2)}h</div>
                    <div class="album-progress-wrap" style="margin-top:auto;">
                      <div class="album-progress"><i style="width:${pct.toFixed(1)}%"></i></div>
                      <div class="album-stats">
                        <span>已点亮 ${a.played}/${a.tracks.length}</span>
                        <span>${Math.round(pct)}%</span>
                      </div>
                    </div>
                  </div>
                </div>
              </button>
              ${expanded ? `
                <div class="album-tracklist">
                  ${a.tracks.sort((x, y) => y.plays - x.plays).map((t, i) => `
                    <button type="button" class="track-mini-row" data-open-track="${esc(t.id)}">
                      <span class="track-mini-idx">${String(i + 1).padStart(2, "0")}</span>
                      <span class="track-mini-main">
                        <div class="track-mini-title">${esc(t.title)}</div>
                        <div class="track-mini-sub">${esc(t.artist)} · ${fmtDur(t.dur)}${t.intro !== null ? ` · 前奏${t.intro}s` : ""}${t.motifs.length ? ` · ${t.motifs.length}物` : ""}</div>
                      </span>
                      <span class="track-mini-stat">${t.plays > 0 ? `${t.plays} 播` : `<span class="pill pill-unplayed">未播</span>`}</span>
                    </button>
                  `).join("")}
                </div>
              ` : ""}
            </article>
          `;
        }).join("")}</div>`;

        $$("[data-album-key]", body).forEach((btn) => {
          btn.addEventListener("click", () => {
            const k = btn.dataset.albumKey;
            state.expandedAlbumKey = state.expandedAlbumKey === k ? null : k;
            state.highlightAlbumKey = null;
            paint();
          });
        });

        if (state.highlightAlbumKey) {
          const target = body.querySelector(`[data-album-card="${CSS.escape(state.highlightAlbumKey)}"]`);
          if (target) {
            setTimeout(() => target.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
          }
        }
      } else {
        filtered.sort((a, b) => {
          if (state.catSort === "hours_desc") return b.dur * b.plays - a.dur * a.plays;
          if (state.catSort === "last_desc") return (b.last || "").localeCompare(a.last || "");
          if (state.catSort === "year_asc") return (a.year || 9999) - (b.year || 9999);
          return b.plays - a.plays || b.dur * b.plays - a.dur * a.plays;
        });
        const pageSize = 40;
        const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
        state.catPage = Math.min(state.catPage, pages);
        const slice = filtered.slice((state.catPage - 1) * pageSize, state.catPage * pageSize);
        $("#cat-count").textContent = `共 ${filtered.length} 轨 · 第 ${state.catPage}/${pages} 页`;

        body.innerHTML = `
          <div class="table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>编号</th>
                  <th>封面</th>
                  <th>曲名</th>
                  <th>歌手</th>
                  <th>专辑</th>
                  <th>格式</th>
                  <th style="text-align:right">时长</th>
                  <th style="text-align:right">播次</th>
                  <th style="text-align:right">最近播放</th>
                </tr>
              </thead>
              <tbody>
                ${slice.map((t) => `
                  <tr class="is-clickable" data-open-track="${esc(t.id)}">
                    <td class="mono muted" style="font-size:11.5px;">${esc(t.id)}</td>
                    <td style="width:56px;">${coverHTML(t.cover, t.artist, "cover-sm")}</td>
                    <td><strong>${esc(t.title)}</strong>${t.motifs.length ? ` <span class="pill pill-vermillion">${t.motifs.length}物</span>` : ""}</td>
                    <td>${esc(t.artist)}</td>
                    <td class="muted">${esc(t.album)}</td>
                    <td><span class="pill">${esc(t.fmt)}</span></td>
                    <td class="num">${fmtDur(t.dur)}</td>
                    <td class="num">${t.plays > 0 ? t.plays : `<span class="pill pill-unplayed">0</span>`}</td>
                    <td class="num muted">${t.last ? esc(t.last.slice(0, 10)) : "—"}</td>
                  </tr>
                `).join("")}
              </tbody>
            </table>
          </div>
          <div class="pagination">
            <button type="button" class="ghost-btn" id="pg-prev" ${state.catPage <= 1 ? "disabled" : ""}>← 上一页</button>
            <span>${state.catPage} / ${pages}</span>
            <button type="button" class="ghost-btn" id="pg-next" ${state.catPage >= pages ? "disabled" : ""}>下一页 →</button>
          </div>
        `;
        $("#pg-prev")?.addEventListener("click", () => { if (state.catPage > 1) { state.catPage -= 1; paint(); } });
        $("#pg-next")?.addEventListener("click", () => { if (state.catPage < pages) { state.catPage += 1; paint(); } });
      }
    };

    paint();

    $("#cat-query").addEventListener("input", (e) => { state.catQuery = e.target.value; state.catPage = 1; paint(); });
    $("#cat-artist").addEventListener("change", (e) => { state.catArtist = e.target.value; state.catPage = 1; paint(); });
    $("#cat-status").addEventListener("change", (e) => { state.catStatus = e.target.value; state.catPage = 1; paint(); });
    $("#cat-fmt").addEventListener("change", (e) => { state.catFmt = e.target.value; state.catPage = 1; paint(); });
    $("#cat-decade").addEventListener("change", (e) => { state.catDecade = e.target.value; state.catPage = 1; paint(); });
    $("#cat-sort").addEventListener("change", (e) => { state.catSort = e.target.value; state.catPage = 1; paint(); });
    $("#cat-blindbox").addEventListener("click", openBlindboxModal);
    $("#cat-view-switch").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-cview]");
      if (!btn) return;
      state.catView = btn.dataset.cview;
      $$("#cat-view-switch .seg-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      paint();
    });
    $("#cat-reset").addEventListener("click", () => {
      resetCatalogFilters();
      renderCatalog();
    });
  }

  /* ==================== 第二展厅：博物柜（旧物 + 色相 + 同色封面墙） ==================== */
  async function renderCabinet() {
    const [cab, cat] = await Promise.all([loadJSON("cabinet.json"), loadJSON("catalog.json")]);
    const el = $("#view-cabinet");

    const allSwatches = cab.palettes.flatMap((g) =>
      g.swatches.map((sw) => ({ ...sw, motif_id: g.motif_id, group_title: g.title, plate: g.plate }))
    );

    const activeMotif = cab.motifs.find((m) => m.id === state.activeMotifId) || cab.motifs[0];
    const activeSwatch = allSwatches.find((sw) => sw.id === state.activeSwatchId) || allSwatches[0];
    const accent = clampAccentForTheme(activeSwatch.hex);
    el.style.setProperty("--cabinet-accent", accent);

    // 同色系馆藏唱片小封面墙（去重）
    const colorTracks = [];
    const seenCover = new Set();
    cat.tracks
      .filter((t) => t.motifs && t.motifs.includes(activeSwatch.motif_id) && t.cover)
      .sort((a, b) => b.plays - a.plays)
      .forEach((t) => {
        if (!seenCover.has(t.cover) && colorTracks.length < 12) {
          seenCover.add(t.cover);
          colorTracks.push(t);
        }
      });

    const highlightJa = (orig, rxStr) => {
      const safe = esc(orig);
      if (!rxStr) return safe;
      try {
        const rx = new RegExp(rxStr, "gi");
        return safe.replace(rx, (m) => `<mark>${m}</mark>`);
      } catch {
        return safe;
      }
    };

    const objectPlates = cab.motifs.filter((m) => m.group === "旧物").map((m) => ({ url: m.plate, caption: `旧物志 · ${m.name}` }));
    const colorPlates = cab.palettes.map((g) => ({ url: g.plate, caption: `${g.kicker} · ${g.title}` }));

    el.innerHTML = `
      <header class="hero-header">
        <div>
          <div class="kicker">Hall II · Objects & Traditional Colors</div>
          <h1 class="hero-title">昭和旧物与色相博物柜</h1>
          <p class="hero-lead">上编陈列五件反复出现在常听歌词里的微观旧物，下编陈列十六枚传统色票并与同色系专辑封面联动。点选任意色票，展签边线与下方唱片墙随色相轻染。</p>
        </div>
        <aside class="hero-side">
          <div class="milestone-row">
            <span class="milestone-label">展签藏品</span>
            <div style="font-size:15px;">9 幅和纸钢笔淡彩 / 色典展签</div>
            <span class="milestone-meta">原稿 1680×620 px · 无损 WebP 馆藏版</span>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="action-btn" id="open-all-plates">浏览全部展签</button>
            <button type="button" class="ghost-btn" data-go-essay="motifs">读《昭和旧物与色相志》→</button>
          </div>
        </aside>
      </header>

      <section>
        <div class="section-head">
          <div>
            <h2>上编 · 旧物与风物标本柜</h2>
            <div class="sec-sub">切换九组风物与色相词目，阅读已核实的原句标本（高亮命中词）</div>
          </div>
        </div>

        <div class="motif-tabs" id="motif-tabs">
          ${cab.motifs.map((m) => `
            <button type="button" class="motif-tab ${m.id === activeMotif.id ? "is-active" : ""}" data-motif="${esc(m.id)}">
              <span>${esc(m.name)}</span>
              <span class="cnt">${m.uniq_titles} 首</span>
            </button>
          `).join("")}
        </div>

        <div class="plate-stage">
          <button type="button" class="plate-zoom-btn" data-plate="${esc(activeMotif.plate)}" data-plate-caption="${esc(activeMotif.group)} · ${esc(activeMotif.name)}">
            <img src="${esc(activeMotif.plate)}" alt="${esc(activeMotif.name)}展签图" />
            <span class="plate-zoom-hint">点击放大展签</span>
          </button>
          <div style="display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding:12px 6px 2px;">
            <div style="font-size:13.5px;color:var(--ink-soft);">
              覆盖 <strong>${activeMotif.uniq_titles}</strong> 个独立歌名 · <strong>${activeMotif.matched_tracks}</strong> 个在役音轨 · 累计 <strong>${activeMotif.total_plays.toLocaleString()}</strong> 次播放
            </div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${Object.entries(activeMotif.top_artists || {}).slice(0, 5).map(([ar, cnt]) => `<span class="pill">${esc(ar)} ${cnt}</span>`).join("")}
            </div>
          </div>
        </div>

        <div class="quote-grid">
          ${activeMotif.quotes.slice(0, 12).map((q) => `
            <button type="button" class="quote-card" ${q.id ? `data-open-track="${esc(q.id)}"` : ""}>
              <div style="display:flex;gap:12px;align-items:flex-start;">
                ${coverHTML(q.cover, q.artist, "cover-sm")}
                <div style="min-width:0;flex:1;">
                  <div class="quote-ja">${highlightJa(q.orig, activeMotif.highlight_re)}</div>
                  ${q.trans ? `<div class="quote-zh">${esc(q.trans)}</div>` : ""}
                </div>
              </div>
              <div class="quote-src">
                <span>${esc(q.artist)}《${esc(q.title)}》</span>
                <span class="mono">${fmtDur(q.sec)} · ${q.plays} 播</span>
              </div>
            </button>
          `).join("")}
        </div>
      </section>

      <section class="block-gap">
        <div class="section-head">
          <div>
            <h2>下编 · 十六枚传统色相交互色票墙</h2>
            <div class="sec-sub">点击任一色票查看色号、出处原句与同色系馆藏唱片封面</div>
          </div>
          <button type="button" class="ghost-btn" id="toggle-palette-plate">
            ${state.showPalettePlate ? "收起原版四联色典" : "查看原版四联色典展签"}
          </button>
        </div>

        <div class="palette-spotlight">
          <div class="spot-color-block" style="background:${esc(activeSwatch.hex)}"></div>
          <div>
            <div class="kicker" style="margin-bottom:4px;">${esc(activeSwatch.group_title)} · 色典标本</div>
            <div class="spot-name-row">
              <span class="spot-name">${esc(activeSwatch.name)}</span>
              <span class="mono" style="font-size:14px;color:var(--ink-muted)">${esc(activeSwatch.hex)}</span>
              <span class="mono" style="font-size:12px;color:var(--ink-muted)">${hexToRgbStr(activeSwatch.hex)}</span>
            </div>
            <div class="spot-rule" style="background:${esc(accent)}"></div>
            <div class="jp" style="font-size:19px;margin-bottom:6px;">「${esc(activeSwatch.ja)}」</div>
            <div style="font-size:14px;color:var(--ink-soft);margin-bottom:12px;">${esc(activeSwatch.note)}</div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center;">
              <span class="pill">${esc(activeSwatch.artist)}《${esc(activeSwatch.song)}》</span>
              <button type="button" class="action-btn" id="copy-hex" data-hex="${esc(activeSwatch.hex)}">复制色号 ${esc(activeSwatch.hex)}</button>
              <button type="button" class="ghost-btn" id="jump-color-motif" data-cmotif="${esc(activeSwatch.motif_id)}">在上方查看该色系引句</button>
            </div>
          </div>
        </div>

        ${state.showPalettePlate ? `
          <div class="plate-stage">
            <button type="button" class="plate-zoom-btn" data-plate="${esc(activeSwatch.plate)}" data-plate-caption="色典 · ${esc(activeSwatch.group_title)}">
              <img src="${esc(activeSwatch.plate)}" alt="${esc(activeSwatch.group_title)}色典展签图" />
              <span class="plate-zoom-hint">放大查看原版四联色典</span>
            </button>
          </div>
        ` : ""}

        <div class="swatch-wall">
          ${allSwatches.map((sw) => `
            <button type="button" class="swatch-btn ${sw.id === activeSwatch.id ? "is-active" : ""}" data-swatch="${esc(sw.id)}">
              <div class="swatch-chip" style="background:${esc(sw.hex)}"></div>
              <div class="swatch-meta">
                <span class="swatch-cn">${esc(sw.name)}</span>
                <span class="swatch-hex">${esc(sw.hex)}</span>
              </div>
              <div style="font-size:11.5px;color:var(--ink-muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${esc(sw.artist)}《${esc(sw.song)}》</div>
            </button>
          `).join("")}
        </div>

        ${colorTracks.length ? `
          <div class="color-cover-section">
            <div style="display:flex;justify-content:space-between;align-items:baseline;flex-wrap:wrap;gap:8px;">
              <strong style="font-size:14.5px;letter-spacing:0.05em;">「${esc(activeSwatch.group_title)}」色系馆藏唱片墙</strong>
              <span class="mono muted" style="font-size:11.5px;">点击封面检视单曲档案 · 按播次排序去重</span>
            </div>
            <div class="color-cover-strip">
              ${colorTracks.map((t) => `
                <button type="button" class="color-cover-item" data-open-track="${esc(t.id)}" title="${esc(t.artist)}《${esc(t.title)}》 · ${t.plays} 播">
                  ${coverHTML(t.cover, t.artist, "")}
                  <span>${esc(t.title)}</span>
                </button>
              `).join("")}
            </div>
          </div>
        ` : ""}
      </section>
    `;

    $$("#motif-tabs [data-motif]", el).forEach((b) => {
      b.addEventListener("click", () => {
        state.activeMotifId = b.dataset.motif;
        renderCabinet();
      });
    });

    $$("[data-swatch]", el).forEach((b) => {
      b.addEventListener("click", () => {
        state.activeSwatchId = b.dataset.swatch;
        renderCabinet();
      });
    });

    $("#copy-hex")?.addEventListener("click", async (e) => {
      const hex = e.currentTarget.dataset.hex;
      try {
        await navigator.clipboard.writeText(hex);
        showToast(`已复制色号 ${hex}`);
      } catch {
        showToast(`色号：${hex}`);
      }
    });

    $("#jump-color-motif")?.addEventListener("click", (e) => {
      state.activeMotifId = e.currentTarget.dataset.cmotif;
      renderCabinet();
      window.scrollTo({ top: 240, behavior: "smooth" });
    });

    $("#toggle-palette-plate")?.addEventListener("click", () => {
      state.showPalettePlate = !state.showPalettePlate;
      renderCabinet();
    });

    $("#open-all-plates")?.addEventListener("click", () => {
      openLightbox([...objectPlates, ...colorPlates], 0);
    });

    $$("[data-go-essay]", el).forEach((b) => {
      b.addEventListener("click", () => navigate("essays", b.dataset.goEssay));
    });
  }

  /* ==================== 第三展厅：词境与听觉呼吸实验室 ==================== */
  async function renderAcoustic() {
    const [cab] = await Promise.all([loadJSON("cabinet.json"), loadJSON("catalog.json")]);
    const el = $("#view-acoustic");
    const c = cab.corpus;
    const r = cab.rhythm;

    const coreTier = r.tiers.played_weighted || r.tiers.core_10plus || {};
    const zeroTier = r.tiers.zero_plays || {};
    const extSpec = EXTREME_LABELS[state.activeExtreme] || EXTREME_LABELS.longest_intro;
    const extRows = r.extremes[state.activeExtreme] || [];
    const allTop5 = Object.keys(r.artist_rhythm || {});

    el.innerHTML = `
      <header class="hero-header">
        <div>
          <div class="kicker">Hall III · Lyric Corpus & Acoustic Breathing</div>
          <h1 class="hero-title">词境与听觉呼吸实验室</h1>
          <p class="hero-lead">已修复标量统计展示并扩容四象限散点。支持任选两位歌姬同屏「双人叠影」对比十等分呼吸波形，点击任意散点或极值曲目即可拉开藏品抽屉。</p>
        </div>
        <aside class="hero-side">
          <div class="milestone-row">
            <span class="milestone-label">黄金呼吸模板 · PLAYED MEDIAN</span>
            <div style="font-size:15px;" class="mono">前奏 ${numVal(coreTier.intro_sec, "s")} · 留白 ${numVal(coreTier.breath_ratio, "%")}</div>
            <span class="milestone-meta">总长 ${numVal(coreTier.duration, "s")} · 尾奏 ${numVal(coreTier.outro_sec, "s")} · 零播尾奏 ${numVal(zeroTier.outro_sec, "s")}</span>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="ghost-btn" data-go-essay="imagery">卷一《暗夜微距》</button>
            <button type="button" class="ghost-btn" data-go-essay="rhythm">卷二《二十一秒门槛》</button>
          </div>
        </aside>
      </header>

      <div class="grid-2">
        <div class="panel">
          <div class="section-head">
            <div>
              <h2>十等分听觉呼吸波形</h2>
              <div class="sec-sub">${state.waveMode === "compare" ? `双人叠影：${state.duetArtists[0]}（朱红）vs ${state.duetArtists[1]}（靛青）` : "全曲推进过程中的音拍密度曲线（横轴 0%→100%）"}</div>
            </div>
            <div class="seg-group" id="wave-mode-switch">
              <button type="button" class="seg-btn ${state.waveMode === "compare" ? "is-active" : ""}" data-wm="compare">双人叠影</button>
              <button type="button" class="seg-btn ${state.waveMode === "baseline" ? "is-active" : ""}" data-wm="baseline">全库对照</button>
            </div>
          </div>
          ${state.waveMode === "compare" ? `
            <div class="artist-toggle-bar" id="duet-bar">
              ${allTop5.map((a) => {
                const slot = state.duetArtists.indexOf(a);
                const cls = slot === 0 ? "is-slot-a" : slot === 1 ? "is-slot-b" : "";
                return `<button type="button" class="toggle-chip ${cls}" data-duet="${esc(a)}">${slot === 0 ? "A · " : slot === 1 ? "B · " : ""}${esc(a)}</button>`;
              }).join("")}
            </div>
          ` : ""}
          <div class="chart-box" id="chart-waveform"></div>
          <div class="chart-legend" id="wave-legend"></div>
        </div>

        <div class="panel">
          <div class="section-head">
            <div>
              <h2>听觉四象限散点（${r.quadrant_points.length} 曲）</h2>
              <div class="sec-sub">气泡大小对应播次，点击直开藏品档案卡</div>
            </div>
          </div>
          <div class="chart-box" id="chart-quadrant"></div>
          <div class="chart-legend">
            ${(r.quadrant_summary || []).map((q) => `<span class="pill">${esc(q.key)} · ${q.plays_pct}%播 (×${q.ratio})</span>`).join("")}
          </div>
        </div>
      </div>

      <div class="panel block-gap">
        <div class="section-head">
          <div>
            <h2>五大歌姬词境与节奏指纹</h2>
            <div class="sec-sub">当前叠影选手已用 A（朱红）/ B（靛青）标记</div>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>歌姬</th>
                <th style="text-align:right">有播曲数</th>
                <th style="text-align:right">前奏</th>
                <th style="text-align:right">尾奏</th>
                <th style="text-align:right">总留白</th>
                <th style="text-align:right">密度(拍/s)</th>
                <th>主导象限</th>
                <th>高辨识词境标签</th>
              </tr>
            </thead>
            <tbody>
              ${allTop5.map((a) => {
                const ra = r.artist_rhythm[a] || {};
                const ca = c.artist_profiles[a] || {};
                const sigs = (ca.signature_words || []).slice(0, 4).map((w) => typeof w === "string" ? w : w.word).filter(Boolean);
                const slot = state.duetArtists.indexOf(a);
                const rowBg = slot === 0 ? "background:rgba(184,51,42,0.05);" : slot === 1 ? "background:rgba(44,94,138,0.05);" : "";
                return `
                  <tr style="${rowBg}">
                    <td>
                      <span class="legend-dot" style="background:${ARTIST_COLORS[a] || "#B8332A"};margin-right:6px;"></span>
                      <strong>${esc(a)}</strong>
                      ${slot === 0 ? ` <span class="pill pill-vermillion">A</span>` : slot === 1 ? ` <span class="pill pill-indigo">B</span>` : ""}
                    </td>
                    <td class="num">${numVal(ra.count)}</td>
                    <td class="num">${numVal(ra.intro_sec, "s")}</td>
                    <td class="num">${numVal(ra.outro_sec, "s")}</td>
                    <td class="num">${numVal(ra.breath_ratio, "%")}</td>
                    <td class="num">${numVal(ra.mora_per_sec_vocal)}</td>
                    <td><span class="pill">${esc((ra.dominant_quadrant || "—").split(" ")[0])} ${(ra.quadrant_share_pct && typeof ra.quadrant_share_pct === "object" ? ra.quadrant_share_pct[ra.dominant_quadrant] : ra.quadrant_share_pct) ?? ""}%</span></td>
                    <td class="jp muted" style="font-size:12.5px;">${esc(sigs.join(" · "))}</td>
                  </tr>
                `;
              }).join("")}
            </tbody>
          </table>
        </div>
      </div>

      <div class="grid-2-eq block-gap">
        <div class="panel">
          <div class="section-head">
            <div>
              <h2>八大词境母题权重</h2>
              <div class="sec-sub">朱红表示高频核心偏好 ≥1.00，靛青表示低于全库均值</div>
            </div>
          </div>
          <div id="chart-themes"></div>
        </div>

        <div class="panel">
          <div class="section-head">
            <div>
              <h2>偏好剪刀差 (Lift Top / Bottom)</h2>
              <div class="sec-sub">核心常听歌里明显偏高 vs 常见却少被重播的词</div>
            </div>
          </div>
          <div class="lift-columns">
            <div>
              <div class="milestone-label" style="margin-bottom:8px;color:var(--vermillion);">偏高 · 高频核心挚爱</div>
              <div class="lift-list">
                ${c.lift_top_16.slice(0, 10).map((w) => `
                  <div class="lift-item">
                    <span class="jp">${esc(w.word)}</span>
                    <div class="lift-bar-bg"><div class="lift-bar-fg" style="width:${Math.min(100, (w.lift / 4) * 100)}%"></div></div>
                    <span class="mono" style="text-align:right;font-size:11.5px;">×${w.lift.toFixed(2)}</span>
                  </div>
                `).join("")}
              </div>
            </div>
            <div>
              <div class="milestone-label" style="margin-bottom:8px;color:var(--indigo);">偏低 · 常听歌里退场</div>
              <div class="lift-list">
                ${c.lift_bottom_15.slice(0, 10).map((w) => `
                  <div class="lift-item">
                    <span class="jp">${esc(w.word)}</span>
                    <div class="lift-bar-bg"><div class="lift-bar-fg is-low" style="width:${Math.min(100, w.lift * 100)}%"></div></div>
                    <span class="mono" style="text-align:right;font-size:11.5px;">×${w.lift.toFixed(2)}</span>
                  </div>
                `).join("")}
              </div>
            </div>
          </div>
        </div>
      </div>

      <div class="panel block-gap">
        <div class="section-head">
          <div>
            <h2>听觉极值标本榜</h2>
            <div class="sec-sub">曲库里最慢热、最克制、最留白与最疾走的极端样本</div>
          </div>
          <div class="seg-group" id="ext-tabs" style="flex-wrap:wrap;">
            ${Object.entries(EXTREME_LABELS).map(([k, v]) => `
              <button type="button" class="seg-btn ${state.activeExtreme === k ? "is-active" : ""}" data-ext="${k}">${v.title}</button>
            `).join("")}
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>#</th>
                <th>封面</th>
                <th>曲名</th>
                <th>歌手</th>
                <th style="text-align:right">${extSpec.title}</th>
                <th style="text-align:right">总时长</th>
                <th style="text-align:right">留白</th>
                <th style="text-align:right">播次</th>
              </tr>
            </thead>
            <tbody>
              ${extRows.map((x, idx) => `
                <tr class="${x.id ? "is-clickable" : ""}" ${x.id ? `data-open-track="${esc(x.id)}"` : ""}>
                  <td class="mono muted">${idx + 1}</td>
                  <td style="width:56px;">${coverHTML(x.cover, x.artist, "cover-sm")}</td>
                  <td><strong>${esc(x.title)}</strong></td>
                  <td>${esc(x.artist)}</td>
                  <td class="num" style="color:var(--vermillion);font-weight:600;">${x[extSpec.field]} ${extSpec.unit}</td>
                  <td class="num">${fmtDur(x.dur)}</td>
                  <td class="num">${x.blank}%</td>
                  <td class="num">${x.plays}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const paintWave = () => {
      const box = $("#chart-waveform");
      const leg = $("#wave-legend");
      if (state.waveMode === "compare" && r.artist_waveforms) {
        const cmp = state.duetArtists.map((name) => ({ name, data: r.artist_waveforms[name] || [] }));
        VRCharts.renderWaveformChart(box, r.waveform, cmp);
        leg.innerHTML = `
          <span class="legend-item"><span class="legend-swatch" style="background:#B8332A"></span>A · ${esc(cmp[0].name)}</span>
          <span class="legend-item"><span class="legend-swatch" style="background:#2C5E8A"></span>B · ${esc(cmp[1].name)}</span>
          <span class="legend-item"><span class="legend-swatch" style="background:#9A9287"></span>全库有播参考</span>
        `;
      } else {
        VRCharts.renderWaveformChart(box, r.waveform, null);
        leg.innerHTML = `
          <span class="legend-item"><span class="legend-swatch" style="background:#B8332A"></span>高频核心 (≥10播)</span>
          <span class="legend-item"><span class="legend-swatch" style="background:#C89B4B"></span>全库有播加权</span>
          <span class="legend-item"><span class="legend-swatch" style="background:#2C5E8A"></span>低播/零播对照</span>
        `;
      }
    };
    paintWave();

    VRCharts.renderQuadrantChart($("#chart-quadrant"), r.quadrant_points, (id) => openTrackDrawer(id));
    const onThemeSelect = (theme) => {
      state.activeTheme = state.activeTheme === theme ? null : theme;
      VRCharts.renderThemeBars($("#chart-themes"), c.themes, c.total_themed_wtf, state.activeTheme, onThemeSelect);
    };
    VRCharts.renderThemeBars($("#chart-themes"), c.themes, c.total_themed_wtf, state.activeTheme, onThemeSelect);

    $("#wave-mode-switch").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-wm]");
      if (!btn) return;
      state.waveMode = btn.dataset.wm;
      renderAcoustic();
    });

    $("#duet-bar")?.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-duet]");
      if (!btn) return;
      const ar = btn.dataset.duet;
      if (state.duetArtists.includes(ar)) return;
      // 轮换替入 B 槽，保持始终两人叠影
      state.duetArtists = [state.duetArtists[1], ar];
      renderAcoustic();
    });

    $("#ext-tabs").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-ext]");
      if (!btn) return;
      state.activeExtreme = btn.dataset.ext;
      renderAcoustic();
    });

    $$("[data-go-essay]", el).forEach((b) => b.addEventListener("click", () => navigate("essays", b.dataset.goEssay)));
  }

  /* ==================== 第四展厅：双栖对望 ==================== */
  async function renderDual() {
    const s = await loadJSON("summary.json");
    const d = s.dual;
    const el = $("#view-dual");

    el.innerHTML = `
      <header class="hero-header">
        <div>
          <div class="kicker">Hall IV · Local Sanctuary × Streaming Wilds</div>
          <h1 class="hero-title">跨端双栖对望志</h1>
          <p class="hero-lead">本地无损库负责「整专典藏与深度驻留」，云端流媒体截面（${esc(d.snapshot_date)}，已彻底脱敏）保留了少年时期的特摄图腾、华语书签与单曲循环。点击左侧有本地藏品的分类可直达唱片架。</p>
        </div>
        <aside class="hero-side">
          <div class="milestone-row">
            <span class="milestone-label">合流拐点 · CONVERGENCE</span>
            <div style="font-size:20px;" class="mono">${d.merge_stats.longterm_overlap_pct}% → ${d.merge_stats.recent_week_overlap_pct}%</div>
            <span class="milestone-meta">长期榜重叠 ${d.merge_stats.longterm_overlap_count}/100 · 近期周榜重叠 ${d.merge_stats.recent_week_overlap_count}/${d.merge_stats.recent_week_total}</span>
          </div>
          <div style="font-size:12.5px;color:var(--ink-soft);">${esc(d.ultraman_note)}</div>
        </aside>
      </header>

      <div class="grid-2">
        <div class="panel">
          <div class="section-head">
            <div>
              <h2>十三簇资产分工矩阵</h2>
              <div class="sec-sub">点击含本地曲目的分类行，直达唱片架筛选</div>
            </div>
            <div class="seg-group" id="dual-metric">
              <button type="button" class="seg-btn ${state.dualMetric === "plays" ? "is-active" : ""}" data-dm="plays">按播次</button>
              <button type="button" class="seg-btn ${state.dualMetric === "tracks" ? "is-active" : ""}" data-dm="tracks">按曲数</button>
            </div>
          </div>
          <div class="chart-box" id="chart-dual"></div>
        </div>

        <div class="panel">
          <div class="section-head">
            <div>
              <h2>初版年代还原对照</h2>
              <div class="sec-sub">剥离纪念合辑重制年份后，二十世纪作品实占 74.6% 播次</div>
            </div>
            <div class="seg-group" id="era-mode">
              <button type="button" class="seg-btn ${state.eraMode === "real" ? "is-active" : ""}" data-em="real">考证初版</button>
              <button type="button" class="seg-btn ${state.eraMode === "meta" ? "is-active" : ""}" data-em="meta">平台表象</button>
            </div>
          </div>
          <div class="chart-box" id="chart-era"></div>
          <div style="font-size:12.5px;color:var(--ink-muted);margin-top:8px;">
            云端 Top100 截面累计 ${d.netease_top100_plays.toLocaleString()} 次播放（约 ${d.netease_top100_hours} 小时），仅作横向参照。
          </div>
        </div>
      </div>

      <div class="panel block-gap">
        <div class="section-head">
          <div>
            <h2>十首双栖代表曲动态倍率</h2>
            <div class="sec-sub">本地播次随每次同步自动更新，倍率 = 云端历史截面 ÷ 本地最新播次</div>
          </div>
        </div>
        <div class="table-wrap">
          <table class="data-table">
            <thead>
              <tr>
                <th>封面</th>
                <th>曲名</th>
                <th>歌手</th>
                <th style="text-align:right">本地最新播次</th>
                <th style="text-align:right">云端截面</th>
                <th style="text-align:right">最新倍率</th>
                <th>双栖诊断</th>
              </tr>
            </thead>
            <tbody>
              ${d.tracks.map((t) => `
                <tr class="${t.id ? "is-clickable" : ""}" ${t.id ? `data-open-track="${esc(t.id)}"` : ""}>
                  <td style="width:56px;">${coverHTML(t.cover, t.artist, "cover-sm")}</td>
                  <td><strong>${esc(t.title)}</strong>${t.versions > 1 ? ` <span class="pill">${t.versions}版</span>` : ""}</td>
                  <td>${esc(t.artist)}</td>
                  <td class="num">${t.local_plays}</td>
                  <td class="num muted">${t.netease_plays}</td>
                  <td class="num" style="color:${t.ratio && t.ratio <= 3 ? "var(--vermillion)" : "var(--ink)"};font-weight:600;">${t.ratio ? `${t.ratio}×` : "—"}</td>
                  <td class="muted" style="font-size:12.5px;">${esc(t.note)}</td>
                </tr>
              `).join("")}
            </tbody>
          </table>
        </div>
      </div>
    `;

    const onClusterDrill = (c) => {
      resetCatalogFilters();
      if (c.filter_artist) state.catArtist = c.filter_artist;
      if (c.filter_shelf) state.catShelf = c.filter_shelf;
      state.catView = "albums";
      showToast(`已定位至「${c.cluster}」馆藏`);
      navigate("catalog");
    };

    VRCharts.renderDualComparison($("#chart-dual"), d.clusters, state.dualMetric, onClusterDrill);
    VRCharts.renderEraChart($("#chart-era"), d.eras, state.eraMode);

    $("#dual-metric").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-dm]");
      if (!btn) return;
      state.dualMetric = btn.dataset.dm;
      $$("#dual-metric .seg-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      VRCharts.renderDualComparison($("#chart-dual"), d.clusters, state.dualMetric, onClusterDrill);
    });

    $("#era-mode").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-em]");
      if (!btn) return;
      state.eraMode = btn.dataset.em;
      $$("#era-mode .seg-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      VRCharts.renderEraChart($("#chart-era"), d.eras, state.eraMode);
    });
  }

  /* ==================== 第五展厅：阅览室（行内歌名直连抽屉） ==================== */
  // 按现有正文中的明确曲目编号反查，不猜测歌名，也不增加新数据。
  function indexEssayTrackMentions(essay, root, index) {
    let section = "卷首";
    const occurrences = new Map();
    for (const node of $$("h2[id], h3[id], [data-open-track]", root)) {
      const id = node.dataset.openTrack;
      if (!id) {
        if (node.matches("h2[id], h3[id]")) section = node.textContent.trim();
        continue;
      }
      const occurrence = occurrences.get(id) || 0;
      occurrences.set(id, occurrence + 1);
      if (!index.has(id)) index.set(id, []);
      index.get(id).push({ essayId: essay.id, title: essay.title, volume: essay.volume, section, occurrence });
    }
  }

  function renderEssayTrackMentions(trackId, holder) {
    const mentions = state.essayTrackMentions.get(trackId) || [];
    if (!mentions.length || !holder.isConnected || state.drawerTrackId !== trackId) return;
    holder.innerHTML = `
      <h3 class="milestone-label drawer-pencil-title">随笔铅笔注 · ${mentions.length} 处</h3>
      <ul class="drawer-pencil-list">
        ${mentions.map((mention, i) => {
          const repeated = mentions.filter((m) => m.essayId === mention.essayId).length > 1;
          return `<li><button type="button" class="drawer-pencil-link" data-pencil-ref="${i}">
            <span>${esc(mention.volume)} · 《${esc(mention.title)}》</span>
            <span class="drawer-pencil-section">${esc(mention.section)}${repeated ? ` · 第 ${mention.occurrence + 1} 处` : ""} ↗</span>
          </button></li>`;
        }).join("")}
      </ul>`;
    holder.hidden = false;
    $$("[data-pencil-ref]", holder).forEach((b) => {
      b.addEventListener("click", () => jumpToEssayMention(trackId, mentions[Number(b.dataset.pencilRef)]));
    });
  }

  async function jumpToEssayMention(trackId, mention) {
    if (!mention) return;
    // 立即关闭抽屉，确保焦点归还不会在滚动定位之后又抢回去。
    closeDrawer({ immediate: true });
    await navigate("essays", mention.essayId);
    if (state.route !== "essays" || state.activeEssayId !== mention.essayId) return;
    const article = $("#essay-article");
    const target = article && $$("[data-open-track]", article)
      .filter((node) => node.dataset.openTrack === trackId)[mention.occurrence];
    if (!target) {
      showToast("该处随笔索引暂不可用");
      return;
    }
    target.classList.add("is-pencil-marked");
    target.focus({ preventScroll: true });
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduced ? "instant" : "smooth", block: "center", inline: "nearest" });
    setTimeout(() => target.classList.remove("is-pencil-marked"), 1500);
  }

  async function renderEssays() {
    const data = await loadJSON("essays.json");
    const list = data.essays || [];
    const active = list.find((e) => e.id === state.activeEssayId) || list[0];
    const el = $("#view-essays");

    el.innerHTML = `
      <header class="hero-header">
        <div>
          <div class="kicker">Hall V · Reading Room</div>
          <h1 class="hero-title">三卷随笔阅览室</h1>
          <p class="hero-lead">三卷随笔系基于小明本地曲库实算并由 AI 协助整理的阅读本（区别于纯手工原创）。正文中带朱红虚线下划线的《歌名》均已与馆藏总账打通——点击即可从右侧滑出对应藏品档案卡，也可循卡中的随笔铅笔注返回原文。</p>
        </div>
        <aside class="hero-side">
          <div class="milestone-label">排版舒适度</div>
          <div class="seg-group" id="font-toggle">
            <button type="button" class="seg-btn ${!state.essayRelaxed ? "is-active" : ""}" data-rel="0">标准书志</button>
            <button type="button" class="seg-btn ${state.essayRelaxed ? "is-active" : ""}" data-rel="1">舒展大字</button>
          </div>
          <span class="milestone-meta">当前约 ${active.chars.toLocaleString()} 字 · ${active.links || 0} 处可点击歌名直连</span>
        </aside>
      </header>

      <div class="essay-tabs">
        ${list.map((e) => `
          <button type="button" class="essay-tab-card ${e.id === active.id ? "is-active" : ""}" data-essay="${esc(e.id)}">
            <span class="mono muted" style="font-size:11px;letter-spacing:0.12em;">${esc(e.volume)} · ${esc(e.date)}</span>
            <strong style="font-size:17px;">${esc(e.title)}</strong>
            <span style="font-size:12.5px;color:var(--ink-muted);line-height:1.55;">${esc(e.summary)}</span>
          </button>
        `).join("")}
      </div>

      <div class="essay-layout">
        <aside class="essay-toc" aria-label="章节目录">
          <div class="essay-toc-title">目录 · CONTENTS</div>
          ${active.toc.map((t) => `<a href="#${esc(t.id)}" class="toc-link lvl-${t.level}">${esc(t.text)}</a>`).join("")}
        </aside>
        <article class="essay-article ${state.essayRelaxed ? "is-relaxed" : ""}" id="essay-article">
          <div class="kicker" style="margin-bottom:6px;">${esc(active.volume)} · ${esc(active.subtitle)}</div>
          <h1 class="essay-h1">${esc(active.title)}</h1>
          ${active.html}
        </article>
      </div>
    `;

    $$("[data-essay]", el).forEach((b) => {
      b.addEventListener("click", () => {
        state.activeEssayId = b.dataset.essay;
        history.replaceState(null, "", `#essays/${state.activeEssayId}`);
        renderEssays();
      });
    });

    $("#font-toggle").addEventListener("click", (e) => {
      const btn = e.target.closest("[data-rel]");
      if (!btn) return;
      state.essayRelaxed = btn.dataset.rel === "1";
      $$("#font-toggle .seg-btn").forEach((b) => b.classList.toggle("is-active", b === btn));
      $("#essay-article").classList.toggle("is-relaxed", state.essayRelaxed);
      try { localStorage.setItem("vr_essay_relaxed", state.essayRelaxed ? "1" : "0"); } catch {}
      showToast(state.essayRelaxed ? "已切至舒展大字（20px · 宽行距）" : "已切至标准书志（16px）");
    });

    $$(".toc-link", el).forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const id = a.getAttribute("href").slice(1);
        document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
  }

  /* ==================== 藏品检视抽屉（墨晕头部 + 30s 试听条） ==================== */
  function stopPreviewAudio() {
    const audio = state.audio;
    state.audio = null;
    state.audioPlaying = false;
    state.audioTrackId = null;
    if (audio) {
      try { audio.pause(); } catch {}
      audio.removeAttribute("src");
      audio.load();
    }
    resumeBgmIfReady();
  }

  async function fetchItunesPreview(artist, title) {
    const cleanTitle = title.replace(/[\(（\[【].*?[\)）\]】]/g, "").trim();
    const key = `${artist}|||${cleanTitle}`;
    if (state.previewCache.has(key)) return state.previewCache.get(key);
    const term = encodeURIComponent(`${artist} ${cleanTitle}`);
    const url = `https://itunes.apple.com/search?term=${term}&media=music&entity=song&country=jp&limit=6`;
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
    try {
      const resp = await fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      const hit = (json.results || []).find((x) => x.previewUrl) || null;
      const out = hit ? { url: hit.previewUrl, trackViewUrl: hit.trackViewUrl || "" } : null;
      state.previewCache.set(key, out);
      return out;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async function openTrackDrawer(id, opts = {}) {
    if (!id) return;
    await loadJSON("catalog.json");
    const t = state.trackById.get(id);
    if (!t) {
      showToast("未在馆藏总账中找到该曲目编号");
      return;
    }
    if (state.drawerCloseTimer) {
      clearTimeout(state.drawerCloseTimer);
      state.drawerCloseTimer = null;
    }
    const drawerEl = $("#specimen-drawer");
    const backdropEl = $("#drawer-backdrop");
    drawerEl.classList.remove("is-closing");
    backdropEl.classList.remove("is-closing");
    drawerEl.classList.toggle("is-from-crate", Boolean(opts.fromCrate));

    stopPreviewAudio();
    state.drawerTrackId = t.id;
    $("#drawer-id").textContent = `${t.id} · ${t.shelf}`;
    const hours = ((t.dur * t.plays) / 3600).toFixed(2);
    const hasBreath = t.intro !== null && t.dur > 0;
    let breathHtml = "";
    if (hasBreath) {
      const iPct = Math.min(60, (t.intro / t.dur) * 100);
      const oPct = Math.min(50, ((t.outro || 0) / t.dur) * 100);
      const intPct = Math.min(50, ((t.interlude || 0) / t.dur) * 100);
      const vPct = Math.max(5, 100 - iPct - oPct - intPct);
      breathHtml = `
        <div>
          <div class="milestone-label" style="margin-bottom:6px;">听觉呼吸比例</div>
          <div class="breath-bar">
            <span style="width:${iPct.toFixed(1)}%;background:#C89B4B" title="前奏 ${t.intro}s"></span>
            <span style="width:${vPct.toFixed(1)}%;background:#B8332A" title="演唱段"></span>
            <span style="width:${intPct.toFixed(1)}%;background:#2C5E8A" title="间奏 ${t.interlude || 0}s"></span>
            <span style="width:${oPct.toFixed(1)}%;background:#847D73" title="尾奏 ${t.outro || 0}s"></span>
          </div>
          <div class="milestone-meta" style="margin-top:6px;">
            前奏 ${t.intro}s · 间奏 ${t.interlude || 0}s · 尾奏 ${t.outro || 0}s · 总留白 ${t.blank}% · ${t.mora ?? "—"} 拍/s
          </div>
        </div>
      `;
    }

    const motifHtml = t.motifs && t.motifs.length ? `
      <div>
        <div class="milestone-label" style="margin-bottom:6px;">命中旧物与色相</div>
        <div style="display:flex;flex-wrap:wrap;gap:6px;">
          ${t.motifs.map((m) => `<button type="button" class="pill pill-vermillion" data-drawer-motif="${esc(m)}" style="cursor:pointer;">${esc(MOTIF_LABEL[m] || m)}</button>`).join("")}
        </div>
      </div>
    ` : "";

    const quoteHtml = t.quote ? `
      <div class="essay-note" style="margin:0;">
        <div class="milestone-label" style="margin-bottom:4px;">风物原句标本 · ${fmtDur(t.quote.sec)}</div>
        <div class="jp" style="font-size:15.5px;color:var(--ink);margin-bottom:4px;">「${esc(t.quote.orig)}」</div>
        ${t.quote.trans ? `<div style="font-size:13px;color:var(--ink-soft);">${esc(t.quote.trans)}</div>` : ""}
      </div>
    ` : "";

    const qStr = encodeURIComponent(`${t.artist} ${t.title}`);
    const ytUrl = `https://www.youtube.com/results?search_query=${qStr}`;
    const amUrl = `https://music.apple.com/jp/search?term=${qStr}`;

    $("#drawer-body").innerHTML = `
      <div class="drawer-hero-wash">
        ${t.cover ? `<div class="drawer-wash-bg" style="background-image:url('${esc(t.cover)}')"></div>` : ""}
        <div class="drawer-wash-fade"></div>
        <div class="drawer-hero-content">
          ${coverHTML(t.cover, t.artist, "cover-md")}
          <div style="min-width:0;">
            <h2 style="margin:0 0 6px;font-size:21px;line-height:1.32;">${esc(t.title)}</h2>
            <div style="color:var(--ink-soft);font-size:13.5px;line-height:1.45;">${esc(t.artist)}</div>
            <div class="muted" style="font-size:12.5px;margin-top:2px;">《${esc(t.album)}》${t.year ? ` (${t.year})` : ""}</div>
          </div>
        </div>
      </div>

      <div class="preview-box" id="preview-box">
        <div style="display:flex;justify-content:space-between;align-items:center;">
          <span class="milestone-label">听觉联想 · 30s 试听</span>
          <button type="button" class="ghost-btn" id="preview-load-btn" style="padding:3px 10px;font-size:11.5px;">拉取 30s 片段</button>
        </div>
        <div id="preview-area" class="preview-fallbacks">
          <a href="${amUrl}" target="_blank" rel="noopener noreferrer">Apple Music 检索 ↗</a>
          <a href="${ytUrl}" target="_blank" rel="noopener noreferrer">YouTube 检索 ↗</a>
        </div>
      </div>

      <div class="drawer-kv">
        <div class="kv-box">
          <div class="kv-label">播放次数</div>
          <div class="kv-val" style="color:var(--vermillion);">${t.plays} 次</div>
        </div>
        <div class="kv-box">
          <div class="kv-label">累计陪伴</div>
          <div class="kv-val">${hours} 小时</div>
        </div>
        <div class="kv-box">
          <div class="kv-label">单曲时长</div>
          <div class="kv-val">${fmtDur(t.dur)}</div>
        </div>
        <div class="kv-box">
          <div class="kv-label">无损规格</div>
          <div class="kv-val" style="font-size:13px;">${esc(t.fmt)} ${t.sr ? `${Math.round(t.sr / 1000)}kHz` : ""}${t.bps ? `/${t.bps}bit` : ""}</div>
        </div>
        <div class="kv-box">
          <div class="kv-label">初播入馆</div>
          <div class="kv-val" style="font-size:12.5px;">${esc(t.first || "尚未播放")}</div>
        </div>
        <div class="kv-box">
          <div class="kv-label">末播驻留</div>
          <div class="kv-val" style="font-size:12.5px;">${esc(t.last || "尚未播放")}</div>
        </div>
      </div>

      ${breathHtml}
      ${motifHtml}
      ${quoteHtml}

      <section class="drawer-pencil-note" id="drawer-essay-mentions" aria-label="随笔铅笔注" hidden></section>

      <div style="display:flex;gap:8px;flex-wrap:wrap;padding-top:6px;">
        <button type="button" class="action-btn" id="drawer-copy-link">复制藏品直达链接</button>
        <button type="button" class="ghost-btn" id="drawer-locate-album">在唱片架定位</button>
        <button type="button" class="ghost-btn" id="drawer-filter-artist">「${esc(t.artist)}」全部</button>
      </div>
    `;

    // 30 秒试听逻辑
    $("#preview-load-btn").addEventListener("click", async (e) => {
      const btn = e.currentTarget;
      const area = $("#preview-area");
      btn.disabled = true;
      btn.textContent = "检索中…";
      const hit = await fetchItunesPreview(t.artist, t.title);
      if (!btn.isConnected || state.drawerTrackId !== t.id || $("#specimen-drawer").hidden) {
        return;
      }
      if (!hit || !hit.url) {
        btn.textContent = "未命中试听";
        area.innerHTML = `<span class="muted">iTunes 暂未收录此曲试听片段，可直达：</span><a href="${amUrl}" target="_blank" rel="noopener noreferrer">Apple Music ↗</a><a href="${ytUrl}" target="_blank" rel="noopener noreferrer">YouTube ↗</a>`;
        return;
      }
      btn.remove();
      area.className = "preview-controls";
      area.innerHTML = `
        <button type="button" class="preview-play-btn" id="pv-toggle" aria-label="播放试听">▶</button>
        <div class="preview-track" id="pv-track"><div class="preview-fill" id="pv-fill"></div></div>
        <span class="mono muted" id="pv-time" style="font-size:11px;min-width:36px;text-align:right;">0:30</span>
      `;
      const audio = new Audio(hit.url);
      state.audio = audio;
      state.audioTrackId = t.id;
      const tog = $("#pv-toggle");
      const fill = $("#pv-fill");
      const tm = $("#pv-time");
      audio.addEventListener("timeupdate", () => {
        if (!audio.duration) return;
        fill.style.width = `${Math.min(100, (audio.currentTime / audio.duration) * 100).toFixed(1)}%`;
        const rem = Math.max(0, Math.ceil(audio.duration - audio.currentTime));
        tm.textContent = `0:${String(rem).padStart(2, "0")}`;
      });
      function markPreviewStopped() {
        if (state.audio !== audio) return;
        tog.textContent = "▶";
        tog.setAttribute("aria-label", "播放试听");
        state.audioPlaying = false;
        resumeBgmIfReady();
      }
      audio.addEventListener("pause", markPreviewStopped);
      audio.addEventListener("error", markPreviewStopped);
      audio.addEventListener("ended", () => {
        fill.style.width = "0";
        tm.textContent = "0:30";
        markPreviewStopped();
      });
      tog.addEventListener("click", async () => {
        if (audio.paused) {
          pauseBgmForPreview();
          try {
            await audio.play();
            if (state.audio !== audio || audio.paused) return;
            tog.textContent = "❚❚";
            tog.setAttribute("aria-label", "暂停试听");
            state.audioPlaying = true;
          } catch (err) {
            if (state.audio !== audio) return;
            markPreviewStopped();
            if (err?.name !== "AbortError") showToast("试听未能播放，请再点一次");
          }
        } else {
          audio.pause();
          markPreviewStopped();
        }
      });
      $("#pv-track").addEventListener("click", (ev) => {
        const rect = ev.currentTarget.getBoundingClientRect();
        if (audio.duration) audio.currentTime = ((ev.clientX - rect.left) / rect.width) * audio.duration;
      });
      // 拉取试听片段只准备播放器，必须由访客明确点击播放。
    });

    $$("[data-drawer-motif]", $("#drawer-body")).forEach((b) => {
      b.addEventListener("click", () => {
        closeDrawer();
        state.activeMotifId = b.dataset.drawerMotif;
        navigate("cabinet", state.activeMotifId);
      });
    });

    $("#drawer-copy-link").addEventListener("click", async () => {
      const shareUrl = `${location.origin}${location.pathname}#track/${t.id}`;
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast(`已复制直达链接 #track/${t.id}`);
      } catch {
        showToast(`直达链接：#track/${t.id}`);
      }
    });

    $("#drawer-locate-album").addEventListener("click", () => {
      closeDrawer();
      resetCatalogFilters();
      const grpArtist = t.shelf === "编年合辑" ? "群星合辑" : t.artist;
      state.catView = "albums";
      state.expandedAlbumKey = `${grpArtist}|||${t.album}`;
      state.highlightAlbumKey = `${grpArtist}|||${t.album}`;
      navigate("catalog");
    });

    $("#drawer-filter-artist").addEventListener("click", () => {
      closeDrawer();
      resetCatalogFilters();
      state.catArtist = t.artist;
      state.catView = "albums";
      navigate("catalog");
    });

    VRExperiments.attachDrawer({ container: $("#drawer-body"), track: t,
      tracks: state.catalog.tracks || [], onOpen: openTrackDrawer, notify: showToast });
    $("#drawer-backdrop").hidden = false;
    $("#specimen-drawer").hidden = false;
    activateDialog($("#specimen-drawer"));

    // 随笔尚未加载时不阻塞档案卡；失败或已切换藏品则不显示过期注记。
    const mentionsHolder = $("#drawer-essay-mentions");
    loadJSON("essays.json")
      .then(() => renderEssayTrackMentions(t.id, mentionsHolder))
      .catch(() => {});
  }

  function closeDrawer({ immediate = false } = {}) {
    const drawerEl = $("#specimen-drawer");
    const backdropEl = $("#drawer-backdrop");
    if (drawerEl.hidden) return;
    state.drawerTrackId = null;
    stopPreviewAudio();
    if (state.drawerCloseTimer) {
      clearTimeout(state.drawerCloseTimer);
      state.drawerCloseTimer = null;
    }
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || immediate) {
      backdropEl.hidden = true;
      drawerEl.hidden = true;
      drawerEl.classList.remove("is-closing", "is-from-crate");
      backdropEl.classList.remove("is-closing");
      releaseDialog(drawerEl);
      return;
    }
    drawerEl.classList.add("is-closing");
    backdropEl.classList.add("is-closing");
    state.drawerCloseTimer = setTimeout(() => {
      state.drawerCloseTimer = null;
      backdropEl.hidden = true;
      drawerEl.hidden = true;
      drawerEl.classList.remove("is-closing", "is-from-crate");
      backdropEl.classList.remove("is-closing");
      releaseDialog(drawerEl);
    }, 240);
  }

  /* ==================== 盲盒抽碟：实体唱片架物理翻牌（少播宝藏 / 久违遗珠） ==================== */
  function parseTrackDateMs(str) {
    if (!str) return 0;
    const ms = Date.parse(String(str).replace(" ", "T"));
    return Number.isFinite(ms) ? ms : 0;
  }

  function getTreasurePool(tracks) {
    const playedAll = (tracks || []).filter((t) => (t.plays || 0) > 0);
    if (!playedAll.length) return { pool: [], refMs: Date.now() };
    let refMs = 0;
    playedAll.forEach((t) => {
      const ms = parseTrackDateMs(t.last);
      if (ms > refMs) refMs = ms;
    });
    if (!refMs) refMs = Date.now();

    const nonComp = playedAll.filter((t) => t.shelf !== "编年合辑");
    const base = nonComp.length >= 10 ? nonComp : playedAll;

    const scored = base.map((t) => {
      const lastMs = parseTrackDateMs(t.last);
      const daysSilent = lastMs ? Math.max(0, Math.round((refMs - lastMs) / 86400000)) : 0;
      const playW = t.plays >= 2 && t.plays <= 8 ? 2.4 : (t.plays === 1 ? 1.0 : 1.7);
      const ageW = daysSilent >= 180 ? 1.8 : (daysSilent >= 30 ? 1.45 : 1.0);
      const durW = t.dur > 0 && t.dur < 70 ? 0.2 : 1.0;
      return { track: t, daysSilent, weight: playW * ageW * durW };
    });

    const filtered = scored.filter((x) => x.track.plays <= 8 || x.daysSilent >= 30);
    return { pool: filtered.length >= 10 ? filtered : scored, refMs };
  }

  function formatTreasureReason(item) {
    const { track, daysSilent } = item;
    if (daysSilent >= 180) {
      return `尘封遗珠 · ${Math.max(6, Math.round(daysSilent / 30))} 个月未听 · ${track.plays} 播`;
    }
    if (daysSilent >= 30) {
      return `久违重逢 · 已 ${daysSilent} 天未听 · ${track.plays} 播`;
    }
    return `少播宝藏 · 仅播 ${track.plays} 次`;
  }

  function pickWeightedTreasure(pool) {
    let cand = pool.filter((x) => !state.crateHistory.includes(x.track.id));
    if (!cand.length) {
      const previous = state.crateHistory[state.crateHistory.length - 1];
      state.crateHistory = [];
      const fresh = pool.filter((x) => x.track.id !== previous);
      cand = fresh.length ? fresh : pool;
    }
    const totalW = cand.reduce((s, x) => s + x.weight, 0);
    let r = Math.random() * totalW;
    let chosen = cand[cand.length - 1];
    for (const x of cand) {
      r -= x.weight;
      if (r <= 0) { chosen = x; break; }
    }
    state.crateHistory.push(chosen.track.id);
    if (state.crateHistory.length > 12) state.crateHistory = state.crateHistory.slice(-12);

    // 挑选 9 张封面尽量各不相同的陪跑唱片封套，保证哗啦翻掠质感丰富
    const shuffled = pool.filter((x) => x.track.id !== chosen.track.id).sort(() => Math.random() - 0.5);
    const decoys = [];
    const usedCovers = new Set([chosen.track.cover || ""]);
    for (const item of shuffled) {
      if (decoys.length >= 9) break;
      const cv = item.track.cover || "";
      if (cv && !usedCovers.has(cv)) {
        decoys.push(item.track);
        usedCovers.add(cv);
      }
    }
    for (const item of shuffled) {
      if (decoys.length >= 9) break;
      if (!decoys.includes(item.track)) decoys.push(item.track);
    }
    return { chosen, deck: [...decoys, chosen.track] };
  }

  function clearCrateTimers() {
    state.crateSeq += 1;
    state.crateTimers.forEach((id) => clearTimeout(id));
    state.crateTimers = [];
  }

  function preloadCover(url, timeoutMs = 2600) {
    if (!url) return Promise.resolve(false);
    if (state.loadedCovers.has(url)) return Promise.resolve(true);

    const tryOnce = (src) => new Promise((resolve) => {
      const img = new Image();
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(tm);
        img.onload = null;
        img.onerror = null;
        resolve(ok);
      };
      const tm = setTimeout(() => finish(false), timeoutMs);
      img.onload = () => {
        if (typeof img.decode === "function") {
          img.decode().then(() => finish(true)).catch(() => finish(true));
        } else {
          finish(true);
        }
      };
      img.onerror = () => finish(false);
      img.src = src;
    });

    return tryOnce(url).then((ok) => {
      if (ok) { state.loadedCovers.add(url); return true; }
      const retryUrl = url + (url.includes("?") ? "&" : "?") + "_r=1";
      return tryOnce(retryUrl).then((ok2) => {
        if (ok2) state.loadedCovers.add(url);
        return ok2;
      });
    });
  }

  async function openBlindboxModal() {
    clearCrateTimers();
    const seq = state.crateSeq;
    const cat = await loadJSON("catalog.json");
    if (seq !== state.crateSeq) return;

    const { pool } = getTreasurePool(cat.tracks);
    if (!pool.length) {
      showToast("曲库暂无已播宝藏曲目可供抽取");
      return;
    }
    const { chosen, deck: animatedDeck } = pickWeightedTreasure(pool);
    const pick = chosen.track;
    const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const deck = reduced ? [pick] : animatedDeck;
    const reason = formatTreasureReason(chosen);

    const body = $("#blindbox-body");
    $("#blindbox-modal").classList.remove("is-handoff");
    body.className = "blindbox-body crate-body";
    body.innerHTML = `
      <div class="crate-stage is-preparing" id="crate-stage" aria-live="polite">
        <div class="crate-stack" id="crate-stack">
          ${deck.map((t, i) => {
            const isWinner = i === deck.length - 1;
            const hiddenCls = i > 4 ? "is-hidden-back" : "";
            const ch = (t.artist || "音").trim().slice(0, 1);
            const preLoaded = t.cover && state.loadedCovers.has(t.cover);
            return `
              <div class="crate-card ${isWinner ? "is-winner" : ""} ${hiddenCls}" data-crate-i="${i}" style="--d:${i};" ${isWinner ? `title="点击立即打开档案卡"` : ""}>
                ${isWinner ? `<span class="crate-vinyl" aria-hidden="true"></span>` : ""}
                <div class="crate-cover">
                  <span class="crate-cover-bg" aria-hidden="true">${esc(ch)}</span>
                  ${t.cover ? `<img src="${esc(t.cover)}" data-cover-url="${esc(t.cover)}" class="${preLoaded ? "is-loaded" : ""}" alt="${esc(t.artist)}" decoding="async" data-cover-retry="1" />` : ""}
                  <div class="crate-card-cap">${esc(t.artist)} · ${esc(t.title)}</div>
                </div>
              </div>
            `;
          }).join("")}
        </div>
        <div class="crate-slot" aria-hidden="true"></div>
      </div>
      <div class="crate-status mono" id="crate-live-label">正在取碟备封（0/${deck.length}）…</div>
      <div class="crate-result" id="crate-result">
        <div class="crate-reason">${esc(reason)}</div>
        <h3 style="margin:0 0 4px;font-size:20px;">${esc(pick.title)}</h3>
        <div class="muted" style="font-size:13px;">${esc(pick.artist)} · 《${esc(pick.album)}》${pick.year ? ` (${pick.year})` : ""}</div>
        <div class="crate-auto-hint" id="crate-auto-hint">${reduced ? "已取出唱片，可打开档案卡或再挑一张。" : "即将自动滑开右侧档案卡…"}</div>
        ${reduced ? "" : `<div class="crate-countdown" aria-hidden="true"><div class="crate-countdown-fill"></div></div>`}
        <div style="display:flex;justify-content:center;gap:8px;flex-wrap:wrap;">
          <button type="button" class="action-btn" id="bb-open-drawer">立即打开档案卡</button>
          <button type="button" class="ghost-btn" id="bb-again">再挑一张</button>
        </div>
      </div>
    `;

    $("#blindbox-modal").hidden = false;
    activateDialog($("#blindbox-dialog"));

    const stageEl = $("#crate-stage");
    const cards = $$(".crate-card", body);
    const liveLbl = $("#crate-live-label");
    const resultEl = $("#crate-result");
    const winnerCard = cards[cards.length - 1];

    let handingOff = false;
    const handoffToDrawer = () => {
      if (handingOff) return;
      handingOff = true;
      clearCrateTimers();
      const modalEl = $("#blindbox-modal");
      if (reduced) {
        modalEl.classList.remove("is-handoff");
        modalEl.hidden = true;
        openTrackDrawer(pick.id, { fromCrate: true });
        return;
      }
      modalEl.classList.add("is-handoff");
      const openTid = setTimeout(() => {
        openTrackDrawer(pick.id, { fromCrate: true });
      }, 120);
      const hideTid = setTimeout(() => {
        modalEl.hidden = true;
        modalEl.classList.remove("is-handoff");
      }, 390);
      state.crateTimers.push(openTid, hideTid);
    };

    $("#bb-open-drawer").addEventListener("click", handoffToDrawer);
    winnerCard?.addEventListener("click", () => {
      if (winnerCard.classList.contains("is-pulled")) handoffToDrawer();
    });
    $("#bb-again").addEventListener("click", openBlindboxModal);

    // 减弱动效时直接显示所选唱片，不等九张陪跑封面，不倒计时。
    if (reduced) {
      stageEl?.classList.remove("is-preparing");
      winnerCard?.classList.remove("is-hidden-back");
      winnerCard?.style.setProperty("--d", "0");
      winnerCard?.classList.add("is-pulled");
      $(".crate-cover img", body).forEach((img) => {
        const markOk = () => { img.classList.add("is-loaded"); if (img.dataset.coverUrl) state.loadedCovers.add(img.dataset.coverUrl); };
        if (img.complete && img.naturalWidth > 0) markOk();
        else img.addEventListener("load", markOk, { once: true });
      });
      if (liveLbl) liveLbl.textContent = `${pick.id} · ${pick.fmt} · ${fmtDur(pick.dur)}`;
      resultEl?.classList.add("is-visible");
      $("#bb-open-drawer")?.focus();
      return;
    }

    // 即时点亮每张完成解码的图片
    $$(".crate-cover img", body).forEach((img) => {
      const markOk = () => {
        img.classList.add("is-loaded");
        if (img.dataset.coverUrl) state.loadedCovers.add(img.dataset.coverUrl);
      };
      if (img.complete && img.naturalWidth > 0) markOk();
      else img.addEventListener("load", markOk, { once: true });
    });

    // 先并发预加载并解码全部 10 张封面（最多等待 3.2s），避免翻过时白屏
    let loadedCnt = 0;
    const total = deck.length;
    const updateProg = () => {
      if (seq !== state.crateSeq || !liveLbl) return;
      liveLbl.textContent = loadedCnt < total
        ? `正在取碟备封（${loadedCnt}/${total}）…`
        : "正在拨动唱片架…";
    };
    const preloadAll = Promise.all(
      deck.map((t) =>
        preloadCover(t.cover, 2600).then((ok) => {
          loadedCnt += 1;
          if (ok && seq === state.crateSeq) {
            const im = body.querySelector(`img[data-cover-url="${CSS.escape(t.cover)}"]`);
            if (im) im.classList.add("is-loaded");
          }
          updateProg();
          return ok;
        })
      )
    );
    await Promise.race([
      preloadAll,
      new Promise((resolve) => {
        const gt = setTimeout(resolve, 3200);
        state.crateTimers.push(gt);
      }),
    ]);
    if (seq !== state.crateSeq) return;
    stageEl?.classList.remove("is-preparing");

    const revealWinner = () => {
      if (seq !== state.crateSeq) return;
      winnerCard?.classList.add("is-pulled");
      if (liveLbl) liveLbl.textContent = `${pick.id} · ${pick.fmt} · ${fmtDur(pick.dur)}`;
      resultEl?.classList.add("is-visible");
      const autoTimer = setTimeout(() => {
        if (seq !== state.crateSeq || $("#blindbox-modal").hidden) return;
        handoffToDrawer();
      }, 1650);
      state.crateTimers.push(autoTimer);
    };

    if (liveLbl && deck[0]) liveLbl.textContent = `${deck[0].artist} · ${deck[0].title}`;
    // 递增减速间隔：哗啦哗啦快速拨过 → 逐渐慢下停在命中唱片
    const delays = [80, 85, 95, 110, 130, 160, 200, 255, 330];
    let elapsed = 90;
    for (let step = 0; step < deck.length - 1; step += 1) {
      const tid = setTimeout(() => {
        if (seq !== state.crateSeq) return;
        cards[step].classList.add("is-flipped");
        for (let j = step + 1; j < deck.length; j += 1) {
          const depth = j - step - 1;
          cards[j].style.setProperty("--d", String(depth));
          cards[j].classList.toggle("is-hidden-back", depth > 4);
        }
        const cur = deck[step + 1];
        if (liveLbl && cur) liveLbl.textContent = `${cur.artist} · ${cur.title}`;
      }, elapsed);
      state.crateTimers.push(tid);
      elapsed += delays[step] || 220;
    }
    const endTid = setTimeout(revealWinner, elapsed + 160);
    state.crateTimers.push(endTid);
  }

  function closeBlindbox() {
    clearCrateTimers();
    const modalEl = $("#blindbox-modal");
    modalEl.classList.remove("is-handoff");
    modalEl.hidden = true;
    releaseDialog($("#blindbox-dialog"));
  }

  /* ==================== 和纸展签灯箱 ==================== */
  function openLightbox(list, idx) {
    if (!list.length) return;
    state.lightboxList = list;
    state.lightboxIdx = (idx + list.length) % list.length;
    paintLightbox();
    $("#plate-lightbox").hidden = false;
    activateDialog($("#plate-lightbox"));
  }

  function paintLightbox() {
    const item = state.lightboxList[state.lightboxIdx];
    if (!item) return;
    $("#lightbox-img").src = item.url;
    $("#lightbox-img").alt = item.caption || "展签原图";
    $("#lightbox-caption").textContent = `${item.caption || ""}  (${state.lightboxIdx + 1} / ${state.lightboxList.length})`;
  }

  function closeLightbox() {
    $("#plate-lightbox").hidden = true;
    releaseDialog($("#plate-lightbox"));
  }

  /* ==================== 全局快搜（含随笔全文索引 + 键盘导航） ==================== */
  async function openSearch() {
    $("#search-modal").hidden = false;
    state.searchSelIdx = -1;
    const input = $("#search-input");
    input.value = "";
    activateDialog($("#search-modal"));
    renderSearchResults("");
    await Promise.all([loadJSON("catalog.json"), loadJSON("cabinet.json"), loadJSON("essays.json")]);
    renderSearchResults(input.value);
  }

  function closeSearch() {
    $("#search-modal").hidden = true;
    state.searchSelIdx = -1;
    releaseDialog($("#search-modal"));
  }

  function highlightSnippet(text, query) {
    const safe = esc(text);
    const escQ = query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    try {
      return safe.replace(new RegExp(escQ, "gi"), (m) => `<mark>${m}</mark>`);
    } catch {
      return safe;
    }
  }

  function renderSearchResults(rawQ) {
    const box = $("#search-results");
    const q = (rawQ || "").trim().toLowerCase();
    state.searchSelIdx = -1;
    if (!state.catalog) {
      box.innerHTML = `<div style="padding:18px;text-align:center;color:var(--ink-muted);">正在载入检索索引……</div>`;
      return;
    }

    const parts = [];
    if (q) {
      const tracks = state.catalog.tracks.filter((t) =>
        `${t.id} ${t.title} ${t.artist} ${t.album}`.toLowerCase().includes(q)
      ).slice(0, 10);
      if (tracks.length) {
        parts.push(`<div class="search-group-label">曲目藏品 (${tracks.length})</div>`);
        tracks.forEach((t) => {
          parts.push(`<button type="button" class="search-hit" data-sh-track="${esc(t.id)}">
            <span style="display:flex;align-items:center;gap:10px;min-width:0;">
              ${coverHTML(t.cover, t.artist, "cover-sm")}
              <span style="min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"><strong>${esc(t.title)}</strong> <span class="muted">· ${esc(t.artist)} · ${esc(t.album)}</span></span>
            </span>
            <span class="mono muted" style="font-size:11.5px;flex-shrink:0;">${t.plays} 播</span>
          </button>`);
        });
      }

      if (state.cabinet) {
        const swHits = state.cabinet.palettes.flatMap((g) =>
          g.swatches.map((sw) => ({ ...sw, motif_id: g.motif_id }))
        ).filter((sw) => `${sw.name} ${sw.hex} ${sw.ja} ${sw.artist} ${sw.song}`.toLowerCase().includes(q));
        if (swHits.length) {
          parts.push(`<div class="search-group-label">传统色票 (${swHits.length})</div>`);
          swHits.forEach((sw) => {
            parts.push(`<button type="button" class="search-hit" data-sh-swatch="${esc(sw.id)}">
              <span><span class="legend-dot" style="background:${esc(sw.hex)};margin-right:8px;border:1px solid rgba(0,0,0,0.18);"></span><strong>${esc(sw.name)}</strong> <span class="muted">${esc(sw.hex)} · ${esc(sw.song)}</span></span>
              <span class="muted" style="font-size:11.5px;">色票墙</span>
            </button>`);
          });
        }

        const mHits = state.cabinet.motifs.filter((m) => m.name.toLowerCase().includes(q));
        if (mHits.length) {
          parts.push(`<div class="search-group-label">旧物与风物 (${mHits.length})</div>`);
          mHits.forEach((m) => {
            parts.push(`<button type="button" class="search-hit" data-sh-motif="${esc(m.id)}">
              <span><strong>${esc(m.name)}</strong></span>
              <span class="muted" style="font-size:11.5px;">${m.uniq_titles} 首</span>
            </button>`);
          });
        }
      }

      if (state.essayIndex && state.essayIndex.length) {
        const eHits = [];
        state.essayIndex.forEach((e) => {
          const hayTitle = `${e.title} ${e.subtitle} ${e.summary}`.toLowerCase();
          const idx = e.text.toLowerCase().indexOf(q);
          if (hayTitle.includes(q) || idx >= 0) {
            let snippet = e.summary;
            if (idx >= 0) {
              const s0 = Math.max(0, idx - 22);
              const s1 = Math.min(e.text.length, idx + q.length + 34);
              snippet = `${s0 > 0 ? "…" : ""}${e.text.slice(s0, s1)}${s1 < e.text.length ? "…" : ""}`;
            }
            eHits.push({ id: e.id, volume: e.volume, title: e.title, snippet });
          }
        });
        if (eHits.length) {
          parts.push(`<div class="search-group-label">随笔正文 (${eHits.length})</div>`);
          eHits.forEach((e) => {
            parts.push(`<button type="button" class="search-hit" style="align-items:flex-start;" data-sh-essay="${esc(e.id)}">
              <span style="display:flex;flex-direction:column;min-width:0;">
                <span><strong>${esc(e.volume)} · ${esc(e.title)}</strong></span>
                <span class="search-snippet">${highlightSnippet(e.snippet, rawQ.trim())}</span>
              </span>
              <span class="muted" style="font-size:11.5px;flex-shrink:0;">阅览室</span>
            </button>`);
          });
        }
      }
    } else {
      parts.push(`<div class="search-group-label">常用直达</div>`);
      parts.push(`<button type="button" class="search-hit" data-sh-route="cabinet"><span>昭和旧物、十六色票与同色系封面墙</span><span class="muted">博物柜</span></button>`);
      parts.push(`<button type="button" class="search-hit" data-sh-route="acoustic"><span>双人叠影呼吸波形与四象限散点</span><span class="muted">实验室</span></button>`);
      parts.push(`<button type="button" class="search-hit" data-sh-route="essays/motifs"><span>卷三《昭和旧物与色相志》（歌名可点击）</span><span class="muted">阅览室</span></button>`);
      parts.push(`<button type="button" class="search-hit" id="sh-unplayed"><span>替我挑一张：从少播宝藏与久违遗珠中物理翻牌抽碟</span><span class="muted">抽碟</span></button>`);
    }

    box.innerHTML = parts.length ? parts.join("") : `<div style="padding:20px;text-align:center;color:var(--ink-muted);">未检索到「${esc(rawQ)}」相关藏品</div>`;

    $$("[data-sh-track]", box).forEach((b) => b.addEventListener("click", () => { closeSearch(); openTrackDrawer(b.dataset.shTrack); }));
    $$("[data-sh-swatch]", box).forEach((b) => b.addEventListener("click", () => { closeSearch(); state.activeSwatchId = b.dataset.shSwatch; navigate("cabinet", b.dataset.shSwatch); }));
    $$("[data-sh-motif]", box).forEach((b) => b.addEventListener("click", () => { closeSearch(); state.activeMotifId = b.dataset.shMotif; navigate("cabinet", b.dataset.shMotif); }));
    $$("[data-sh-essay]", box).forEach((b) => b.addEventListener("click", () => { closeSearch(); navigate("essays", b.dataset.shEssay); }));
    $$("[data-sh-route]", box).forEach((b) => b.addEventListener("click", () => { closeSearch(); const [r, s] = b.dataset.shRoute.split("/"); navigate(r, s); }));
    $("#sh-unplayed")?.addEventListener("click", () => { closeSearch(); openBlindboxModal(); });
  }

  /* ==================== 昼/夜双调氛围切换 ==================== */
  function applyTheme(theme) {
    const next = theme === "night" ? "night" : "day";
    document.documentElement.dataset.theme = next;
    const lbl = $("#theme-toggle-label");
    if (lbl) lbl.textContent = next === "night" ? "夜 · 黑胶" : "昼 · 和纸";
    try { localStorage.setItem("vr_theme", next); } catch {}
  }

  /* 纸本清册：仅导出已公开的静态目录字段，不附歌词、播放史或路径。 */
  function publicCatalogMarkdown(catalog) {
    const cell = (value) => String(value ?? "—")
      .replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/[\r\n]+/g, " ")
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const tracks = catalog.tracks || [];
    const lines = [
      "# 朱红音志 · 馆藏清册",
      "",
      "仅含公开书目字段，未附歌词、试听资源或播放历史。",
      "",
      "馆藏曲目：" + tracks.length + " 首",
      "",
      "| 藏品编号 | 曲名 | 歌手 | 唱片 | 年份 | 时长 | 格式 |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      ...tracks.map((t) => "| " + [
        t.id, t.title, t.artist, t.album, t.year, fmtDur(t.dur), t.fmt
      ].map(cell).join(" | ") + " |"),
      "",
    ];
    return lines.join("\n");
  }

  async function exportPublicCatalog(e) {
    const button = e.currentTarget;
    button.disabled = true;
    let url;
    let link;
    try {
      const catalog = await loadJSON("catalog.json");
      const blob = new Blob([publicCatalogMarkdown(catalog)], { type: "text/markdown;charset=utf-8" });
      url = URL.createObjectURL(blob);
      link = document.createElement("a");
      link.href = url;
      link.download = "朱红音志_馆藏清册_" + new Date().toISOString().slice(0, 10) + ".md";
      document.body.appendChild(link);
      link.click();
      showToast("已发起公开馆藏清册下载");
    } catch {
      showToast("馆藏清册暂未能导出，请稍后重试");
    } finally {
      if (link) link.remove();
      if (url) setTimeout(() => URL.revokeObjectURL(url), 1000);
      button.disabled = false;
    }
  }

  /* ==================== 全局事件委托与初始化 ==================== */
  function bindGlobalEvents() {
    $("#theme-toggle")?.addEventListener("click", () => {
      const next = document.documentElement.dataset.theme === "night" ? "day" : "night";
      applyTheme(next);
      showToast(next === "night" ? "已切至暗调 · 午夜黑胶" : "已切至明调 · 和纸昼境");
      // 立即重绘当前展厅使 SVG 图表颜色自适配
      const { route, sub } = parseHash();
      navigate(route, sub);
    });
    $$(".nav-tab, .brand").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.preventDefault();
        navigate(el.dataset.route);
      });
    });
    $("#main-nav").addEventListener("keydown", (e) => {
      const tabs = $$(".nav-tab", e.currentTarget);
      const index = tabs.indexOf(document.activeElement);
      if (index < 0) return;
      let next;
      if (e.key === "ArrowLeft") next = (index - 1 + tabs.length) % tabs.length;
      else if (e.key === "ArrowRight") next = (index + 1) % tabs.length;
      else if (e.key === "Home") next = 0;
      else if (e.key === "End") next = tabs.length - 1;
      else return;
      e.preventDefault();
      tabs.forEach((tab, i) => { tab.tabIndex = i === next ? 0 : -1; });
      tabs[next].focus();
    });
    $("#main-nav").addEventListener("focusout", (e) => {
      if (e.relatedTarget && e.currentTarget.contains(e.relatedTarget)) return;
      $$(".nav-tab", e.currentTarget).forEach((tab) => {
        tab.tabIndex = tab.getAttribute("aria-selected") === "true" ? 0 : -1;
      });
    });
    $("#archive-export").addEventListener("click", exportPublicCatalog);

    document.body.addEventListener("error", (e) => {
      const img = e.target;
      if (!img || img.tagName !== "IMG" || !img.dataset.coverRetry) return;
      if (img.dataset.coverRetried) return;
      img.dataset.coverRetried = "1";
      const rawSrc = img.dataset.coverUrl || img.getAttribute("src") || "";
      if (!rawSrc || !rawSrc.includes("assets/covers/")) return;
      setTimeout(() => {
        img.src = rawSrc + (rawSrc.includes("?") ? "&" : "?") + "_r=1";
      }, 450);
    }, true);

    document.body.addEventListener("click", (e) => {
      const trackTrigger = e.target.closest("[data-open-track]");
      if (trackTrigger && trackTrigger.dataset.openTrack) {
        openTrackDrawer(trackTrigger.dataset.openTrack);
        return;
      }
      const plateBtn = e.target.closest("[data-plate]");
      if (plateBtn && plateBtn.dataset.plate) {
        const all = $$("[data-plate]").map((b) => ({
          url: b.dataset.plate,
          caption: b.dataset.plateCaption || b.querySelector("img")?.alt || "和纸展签",
        }));
        const unique = [];
        const seen = new Set();
        all.forEach((it) => { if (!seen.has(it.url)) { seen.add(it.url); unique.push(it); } });
        const idx = Math.max(0, unique.findIndex((it) => it.url === plateBtn.dataset.plate));
        openLightbox(unique, idx);
      }
    });

    $("#drawer-close").addEventListener("click", closeDrawer);
    $("#drawer-backdrop").addEventListener("click", closeDrawer);

    $("#blindbox-close").addEventListener("click", closeBlindbox);
    $("#blindbox-modal").addEventListener("click", (e) => { if (e.target === $("#blindbox-modal")) closeBlindbox(); });

    $("#lightbox-close").addEventListener("click", closeLightbox);
    $("#lightbox-prev").addEventListener("click", () => {
      state.lightboxIdx = (state.lightboxIdx - 1 + state.lightboxList.length) % state.lightboxList.length;
      paintLightbox();
    });
    $("#lightbox-next").addEventListener("click", () => {
      state.lightboxIdx = (state.lightboxIdx + 1) % state.lightboxList.length;
      paintLightbox();
    });
    $("#plate-lightbox").addEventListener("click", (e) => {
      if (e.target === $("#plate-lightbox")) closeLightbox();
    });

    $("#search-trigger").addEventListener("click", openSearch);
    $("#header-pick-btn")?.addEventListener("click", openBlindboxModal);
    $("#search-close").addEventListener("click", closeSearch);
    $("#search-modal").addEventListener("click", (e) => { if (e.target === $("#search-modal")) closeSearch(); });
    $("#search-input").addEventListener("input", (e) => renderSearchResults(e.target.value));

    document.addEventListener("keydown", (e) => {
      // 模态/抽屉焦点循环（Focus Trap）
      if (e.key === "Tab" && state.activeDialog) {
        const focusables = getFocusable(state.activeDialog);
        if (focusables.length) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }
      // 快搜上下方向键与回车直达
      if (!$("#search-modal").hidden && (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter")) {
        const hits = $$(".search-hit", $("#search-results"));
        if (hits.length) {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            state.searchSelIdx = (state.searchSelIdx + 1) % hits.length;
            hits.forEach((h, i) => h.classList.toggle("is-selected", i === state.searchSelIdx));
            hits[state.searchSelIdx].scrollIntoView({ block: "nearest" });
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            state.searchSelIdx = (state.searchSelIdx - 1 + hits.length) % hits.length;
            hits.forEach((h, i) => h.classList.toggle("is-selected", i === state.searchSelIdx));
            hits[state.searchSelIdx].scrollIntoView({ block: "nearest" });
          } else if (e.key === "Enter" && state.searchSelIdx >= 0 && document.activeElement === $("#search-input")) {
            e.preventDefault();
            hits[state.searchSelIdx].click();
          }
        }
      }
      if (e.key === "Escape") {
        if (!$("#plate-lightbox").hidden) closeLightbox();
        else if (!$("#blindbox-modal").hidden) closeBlindbox();
        else if (!$("#search-modal").hidden) closeSearch();
        else if (!$("#specimen-drawer").hidden) closeDrawer();
        else if (state.bgm.expanded) setBgmExpanded(false);
      }
      if (!$("#plate-lightbox").hidden) {
        if (e.key === "ArrowLeft") $("#lightbox-prev").click();
        if (e.key === "ArrowRight") $("#lightbox-next").click();
      }
      if (e.key === "/" && $("#search-modal").hidden && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        openSearch();
      }
    });

    window.addEventListener("hashchange", () => {
      const parsed = parseHash();
      navigate(parsed.route, parsed.sub, { params: parsed.params, skipHash: true }).then(() => {
        if (parsed.openTrackId) openTrackDrawer(parsed.openTrackId);
      });
    });

    window.addEventListener("scroll", () => {
      const bar = $("#reading-progress");
      const max = document.documentElement.scrollHeight - window.innerHeight;
      if (max <= 40) { bar.style.width = "0"; return; }
      bar.style.width = `${Math.min(100, (window.scrollY / max) * 100).toFixed(1)}%`;
    }, { passive: true });
  }

  /* ==================== 馆藏悬浮黑胶唱机（远程懒加载 · 零重排） ==================== */
  const BGM_MODE_META = {
    list: { icon: "↻", title: "顺序循环" },
    one: { icon: "①", title: "单曲循环" },
    shuffle: { icon: "⇄", title: "随机漫游" },
  };

  function getBgmAudio() {
    if (state.bgm.audio) return state.bgm.audio;
    const audio = new Audio();
    audio.preload = "none";
    audio.volume = state.bgm.muted ? 0 : state.bgm.volume;
    audio.addEventListener("timeupdate", () => updateBgmProgress());
    audio.addEventListener("loadedmetadata", () => updateBgmProgress());
    audio.addEventListener("waiting", () => {
      const sub = $("#bgm-pill-sub");
      if (sub && state.bgm.playing) sub.textContent = "缓冲中…";
    });
    audio.addEventListener("playing", () => {
      state.bgm.playing = true;
      paintBgmState();
    });
    audio.addEventListener("pause", () => {
      if (!audio.ended) {
        state.bgm.playing = false;
        paintBgmState();
      }
    });
    audio.addEventListener("ended", () => {
      if (state.bgm.mode === "one") {
        audio.currentTime = 0;
        audio.play().catch(() => {});
        return;
      }
      playBgmStep(1, true);
    });
    audio.addEventListener("error", () => {
      state.bgm.playing = false;
      paintBgmState();
      showToast("音频资源未就绪，请在线上站点收听");
    });
    state.bgm.audio = audio;
    return audio;
  }

  function resetBgmVolume(audio) {
    state.bgm.fadeSeq += 1;
    if (audio) audio.volume = state.bgm.muted ? 0 : state.bgm.volume;
  }

  function pauseBgmForPreview() {
    const audio = state.bgm.audio;
    if (!audio || audio.paused || audio.ended) return;
    // 先暂停伴听再打开试听，避免双音源交叠。仅记住确实播放中的伴听。
    state.bgm.pausedByPreview = state.bgm.playing;
    audio.pause();
    state.bgm.playing = false;
    resetBgmVolume(audio);
    paintBgmState();
  }

  function resumeBgmIfReady() {
    if (!state.bgm.pausedByPreview) return;
    state.bgm.pausedByPreview = false;
    const audio = state.bgm.audio;
    if (!audio || !audio.paused || state.bgm.loadedIdx !== state.bgm.idx || !state.bgm.tracks.length) return;
    const seq = ++state.bgm.fadeSeq;
    audio.volume = 0;
    audio.play().then(() => {
      if (seq !== state.bgm.fadeSeq || audio.paused || state.bgm.audio !== audio) return;
      state.bgm.playing = true;
      paintBgmState();
      const start = performance.now();
      const fadeIn = (now) => {
        if (seq !== state.bgm.fadeSeq || audio.paused || state.bgm.audio !== audio) return;
        const progress = Math.min(1, Math.max(0, (now - start) / 300));
        audio.volume = progress * (state.bgm.muted ? 0 : state.bgm.volume);
        if (progress < 1) requestAnimationFrame(fadeIn);
      };
      requestAnimationFrame(fadeIn);
    }).catch(() => {
      if (seq === state.bgm.fadeSeq) resetBgmVolume(audio);
    });
  }

  function syncBgmMediaSession(tr) {
    if (!("mediaSession" in navigator) || !tr) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: tr.title,
        artist: tr.artist,
        album: tr.album || "Vermillion-Red",
        artwork: tr.cover ? [{ src: tr.cover, sizes: "512x512", type: "image/webp" }] : [],
      });
      navigator.mediaSession.setActionHandler("play", () => { if (!state.bgm.playing) toggleBgmPlay(); });
      navigator.mediaSession.setActionHandler("pause", () => {
        if (state.bgm.playing) toggleBgmPlay();
        else state.bgm.pausedByPreview = false;
      });
      navigator.mediaSession.setActionHandler("previoustrack", () => playBgmStep(-1, true));
      navigator.mediaSession.setActionHandler("nexttrack", () => playBgmStep(1, true));
    } catch {}
  }

  function loadBgmTrack(idx, autoPlay = false) {
    const tracks = state.bgm.tracks;
    if (!tracks.length) return;
    const norm = (idx + tracks.length) % tracks.length;
    state.bgm.idx = norm;
    try { localStorage.setItem("vr_bgm_idx", String(norm)); } catch {}
    const tr = tracks[norm];

    paintBgmTrack(tr);
    updateBgmProgress(0, tr.dur || 0);

    // 主动选择伴听唱片会取消之前挂起的恢复请求。
    state.bgm.pausedByPreview = false;
    resetBgmVolume(state.bgm.audio);
    if (autoPlay) {
      if (state.audio && !state.audio.paused) {
        state.audio.pause();
        state.audioPlaying = false;
      }
      const audio = getBgmAudio();
      if (state.bgm.loadedIdx !== norm) {
        audio.src = tr.src;
        state.bgm.loadedIdx = norm;
      }
      syncBgmMediaSession(tr);
      audio.play().then(() => {
        if (state.bgm.loadedIdx !== norm || audio.paused) return;
        state.bgm.playing = true;
        paintBgmState();
      }).catch((err) => {
        if (state.bgm.loadedIdx !== norm || state.bgm.pausedByPreview || err?.name === "AbortError") return;
        state.bgm.playing = false;
        paintBgmState();
        showToast("伴听未能播放，请点击播放按钮重试");
      });
    } else {
      paintBgmState();
    }
  }

  function toggleBgmPlay() {
    if (!state.bgm.tracks.length) return;
    if (state.bgm.playing && state.bgm.audio) {
      state.bgm.pausedByPreview = false;
      state.bgm.audio.pause();
      resetBgmVolume(state.bgm.audio);
      state.bgm.playing = false;
      paintBgmState();
      return;
    }
    state.bgm.pausedByPreview = false;
    loadBgmTrack(state.bgm.idx, true);
  }

  function playBgmStep(dir, autoPlay = true) {
    const n = state.bgm.tracks.length;
    if (!n) return;
    let next = state.bgm.idx + dir;
    if (state.bgm.mode === "shuffle" && n > 1) {
      let cand = state.bgm.idx;
      while (cand === state.bgm.idx) cand = Math.floor(Math.random() * n);
      next = cand;
    }
    loadBgmTrack(next, autoPlay);
  }

  function setBgmExpanded(expanded) {
    state.bgm.expanded = Boolean(expanded);
    const panel = $("#bgm-panel");
    const btn = $("#bgm-expand-btn");
    if (panel) panel.hidden = !state.bgm.expanded;
    if (btn) btn.setAttribute("aria-expanded", String(state.bgm.expanded));
  }

  function paintBgmTrack(tr) {
    if (!tr) return;
    const cov = tr.cover || "";
    const pTitle = $("#bgm-panel-title");
    const pMeta = $("#bgm-panel-meta");
    const pNote = $("#bgm-panel-note");
    const pCov = $("#bgm-panel-cover");
    const pillTitle = $("#bgm-pill-title");
    const pillCov = $("#bgm-pill-cover");
    if (pTitle) pTitle.textContent = tr.title;
    if (pMeta) pMeta.textContent = `${tr.artist} · ${tr.album || ""}${tr.year ? ` (${tr.year})` : ""}`;
    if (pNote) pNote.textContent = tr.note || "";
    if (pCov && cov) { pCov.src = cov; pCov.alt = `${tr.artist} - ${tr.title}`; }
    if (pillTitle) pillTitle.textContent = tr.title;
    if (pillCov && cov) { pillCov.src = cov; pillCov.alt = ""; }
    $$(".bgm-row", $("#bgm-list")).forEach((row, i) => {
      const cur = i === state.bgm.idx;
      row.classList.toggle("is-current", cur);
      row.setAttribute("aria-selected", String(cur));
    });
  }

  function paintBgmState() {
    const dock = $("#bgm-dock");
    if (!dock) return;
    const playing = state.bgm.playing;
    dock.classList.toggle("is-playing", playing);
    const sym = playing ? "❚❚" : "▶";
    const lbl = playing ? "暂停背景音乐" : "播放背景音乐";
    const btnMain = $("#bgm-play-btn");
    const btnPill = $("#bgm-pill-play");
    if (btnMain) { btnMain.textContent = sym; btnMain.setAttribute("aria-label", lbl); }
    if (btnPill) { btnPill.textContent = sym; btnPill.setAttribute("aria-label", lbl); }
    const sub = $("#bgm-pill-sub");
    const tr = state.bgm.tracks[state.bgm.idx];
    if (sub && tr) {
      if (playing && state.bgm.audio && Number.isFinite(state.bgm.audio.duration)) {
        sub.textContent = `${tr.artist} · ${fmtDur(state.bgm.audio.currentTime)} / ${fmtDur(state.bgm.audio.duration)}`;
      } else if (playing) {
        sub.textContent = `${tr.artist} · 播放中`;
      } else {
        sub.textContent = `${tr.artist} · 点击聆听`;
      }
    }
    const modeBtn = $("#bgm-mode-btn");
    const mm = BGM_MODE_META[state.bgm.mode] || BGM_MODE_META.list;
    if (modeBtn) { modeBtn.textContent = mm.icon; modeBtn.title = mm.title; modeBtn.classList.toggle("is-active", state.bgm.mode !== "list"); }
    const muteBtn = $("#bgm-mute-btn");
    if (muteBtn) { muteBtn.textContent = state.bgm.muted || state.bgm.volume === 0 ? "✕" : "♪"; muteBtn.classList.toggle("is-active", state.bgm.muted); }
  }

  function updateBgmProgress(forceCur, forceDur) {
    const audio = state.bgm.audio;
    const tr = state.bgm.tracks[state.bgm.idx];
    const dur = forceDur !== undefined ? forceDur : (audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (tr?.dur || 0));
    const cur = forceCur !== undefined ? forceCur : (audio ? audio.currentTime : 0);
    const ratio = dur > 0 ? Math.max(0, Math.min(1, cur / dur)) : 0;
    const fill = $("#bgm-seek-fill");
    const thumb = $("#bgm-seek-thumb");
    const bar = $("#bgm-seek-bar");
    if (fill) fill.style.setProperty("--p", ratio.toFixed(4));
    if (thumb) thumb.style.left = `${(ratio * 100).toFixed(2)}%`;
    if (bar) bar.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
    const tCur = $("#bgm-time-cur");
    const tDur = $("#bgm-time-dur");
    if (tCur) tCur.textContent = fmtDur(cur);
    if (tDur) tDur.textContent = fmtDur(dur);
    if (state.bgm.playing && tr) {
      const sub = $("#bgm-pill-sub");
      if (sub) sub.textContent = `${tr.artist} · ${fmtDur(cur)} / ${fmtDur(dur)}`;
    }
  }

  function renderBgmList() {
    const list = $("#bgm-list");
    if (!list) return;
    list.innerHTML = state.bgm.tracks.map((tr, i) => `
      <button type="button" class="bgm-row ${i === state.bgm.idx ? "is-current" : ""}" role="option" aria-selected="${i === state.bgm.idx}" data-bgm-idx="${i}">
        <span class="mono bgm-row-idx">${String(i + 1).padStart(2, "0")}</span>
        <span class="bgm-row-title jp">${esc(tr.title)} <span class="muted" style="font-size:11px;">· ${esc(tr.artist)}</span></span>
        <span class="mono bgm-row-dur">${fmtDur(tr.dur)}</span>
      </button>
    `).join("");
    $$("[data-bgm-idx]", list).forEach((btn) => {
      btn.addEventListener("click", () => loadBgmTrack(Number(btn.dataset.bgmIdx), true));
    });
  }

  async function initBgmPlayer() {
    const dock = $("#bgm-dock");
    if (!dock) return;
    let data;
    try {
      const resp = await fetch("data/bgm.json", { cache: "no-cache" });
      if (!resp.ok) return;
      data = await resp.json();
    } catch {
      return;
    }
    const tracks = Array.isArray(data?.tracks) ? data.tracks : [];
    if (!tracks.length) return;

    state.bgm.tracks = tracks;
    if (data.format) {
      const badge = $("#bgm-spec-badge");
      if (badge) badge.textContent = data.format.split("·")[0].trim();
    }
    try {
      const savedIdx = parseInt(localStorage.getItem("vr_bgm_idx") || "0", 10);
      if (Number.isFinite(savedIdx) && savedIdx >= 0 && savedIdx < tracks.length) state.bgm.idx = savedIdx;
      const savedVol = parseFloat(localStorage.getItem("vr_bgm_vol") || "");
      if (Number.isFinite(savedVol) && savedVol >= 0 && savedVol <= 1) state.bgm.volume = savedVol;
      const savedMode = localStorage.getItem("vr_bgm_mode");
      if (savedMode && BGM_MODE_META[savedMode]) state.bgm.mode = savedMode;
    } catch {}

    const volEl = $("#bgm-vol-range");
    if (volEl) volEl.value = String(Math.round(state.bgm.volume * 100));

    renderBgmList();
    paintBgmTrack(tracks[state.bgm.idx]);
    updateBgmProgress(0, tracks[state.bgm.idx].dur || 0);
    paintBgmState();
    dock.hidden = false;

    $("#bgm-expand-btn")?.addEventListener("click", () => setBgmExpanded(!state.bgm.expanded));
    $("#bgm-collapse-btn")?.addEventListener("click", () => setBgmExpanded(false));
    $("#bgm-pill-play")?.addEventListener("click", (e) => { e.stopPropagation(); toggleBgmPlay(); });
    $("#bgm-play-btn")?.addEventListener("click", toggleBgmPlay);
    $("#bgm-prev-btn")?.addEventListener("click", () => playBgmStep(-1, state.bgm.playing));
    $("#bgm-next-btn")?.addEventListener("click", () => playBgmStep(1, state.bgm.playing));
    $("#bgm-mode-btn")?.addEventListener("click", () => {
      const order = ["list", "one", "shuffle"];
      const next = order[(order.indexOf(state.bgm.mode) + 1) % order.length];
      state.bgm.mode = next;
      try { localStorage.setItem("vr_bgm_mode", next); } catch {}
      paintBgmState();
      showToast(`伴听模式：${BGM_MODE_META[next].title}`);
    });
    $("#bgm-mute-btn")?.addEventListener("click", () => {
      state.bgm.muted = !state.bgm.muted;
      resetBgmVolume(state.bgm.audio);
      paintBgmState();
    });
    volEl?.addEventListener("input", (e) => {
      const v = Math.max(0, Math.min(1, Number(e.target.value) / 100));
      state.bgm.volume = v;
      state.bgm.muted = v === 0;
      resetBgmVolume(state.bgm.audio);
      try { localStorage.setItem("vr_bgm_vol", v.toFixed(2)); } catch {}
      paintBgmState();
    });
    $("#bgm-open-card")?.addEventListener("click", () => {
      const tr = state.bgm.tracks[state.bgm.idx];
      if (tr && tr.id && state.trackById.has(tr.id)) openTrackDrawer(tr.id);
    });

    const seekBar = $("#bgm-seek-bar");
    const seekByEvent = (ev) => {
      const tr = state.bgm.tracks[state.bgm.idx];
      const rect = seekBar.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
      const dur = state.bgm.audio && Number.isFinite(state.bgm.audio.duration) ? state.bgm.audio.duration : (tr?.dur || 0);
      if (state.bgm.audio && state.bgm.loadedIdx === state.bgm.idx && dur > 0) {
        state.bgm.audio.currentTime = ratio * dur;
      }
      updateBgmProgress(ratio * dur, dur);
    };
    let seeking = false;
    seekBar?.addEventListener("pointerdown", (ev) => {
      seeking = true;
      seekBar.setPointerCapture?.(ev.pointerId);
      seekByEvent(ev);
    });
    seekBar?.addEventListener("pointermove", (ev) => { if (seeking) seekByEvent(ev); });
    seekBar?.addEventListener("pointerup", () => { seeking = false; });
    seekBar?.addEventListener("keydown", (ev) => {
      if (!state.bgm.audio || state.bgm.loadedIdx !== state.bgm.idx) return;
      if (ev.key === "ArrowLeft") { state.bgm.audio.currentTime = Math.max(0, state.bgm.audio.currentTime - 5); }
      if (ev.key === "ArrowRight") { state.bgm.audio.currentTime = Math.min(state.bgm.audio.duration || 0, state.bgm.audio.currentTime + 5); }
    });
  }

  document.addEventListener("DOMContentLoaded", () => {
    let savedTheme = "day";
    try { savedTheme = localStorage.getItem("vr_theme") || "day"; } catch {}
    try { state.essayRelaxed = localStorage.getItem("vr_essay_relaxed") === "1"; } catch {}
    applyTheme(savedTheme);
    bindGlobalEvents();
    const parsed = parseHash();
    navigate(parsed.route, parsed.sub, { params: parsed.params, skipHash: Boolean(parsed.openTrackId || parsed.params) }).then(() => {
      if (parsed.openTrackId) openTrackDrawer(parsed.openTrackId);
    });
    initBgmPlayer();
  });
})();
