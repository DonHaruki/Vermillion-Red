/* =====================================================================
   Vermillion-Red · 朱红音志 — 响应式手工 SVG 图表引擎 (charts.js)
   零外部图表库依赖，匹配和纸书志与朱红点缀印刷美学
   ===================================================================== */
(function (global) {
  "use strict";

  const NS = "http://www.w3.org/2000/svg";
  const COLORS = {
    ink: "#1F1D1A",
    inkSoft: "#4F4941",
    muted: "#847D73",
    line: "#D8D1C4",
    lineSoft: "#E7E0D4",
    vermillion: "#B8332A",
    indigo: "#2C5E8A",
    gold: "#C89B4B",
    sage: "#2A6B78",
    plum: "#7C1B28",
    sky: "#6C9BD2",
  };

  function isNight() {
    return document.documentElement.dataset.theme === "night";
  }

  function pal() {
    if (isNight()) {
      return {
        ink: "#EAE3D5",
        inkSoft: "#C2BBAE",
        muted: "#A59E92",
        line: "rgba(233, 227, 215, 0.22)",
        lineSoft: "rgba(233, 227, 215, 0.10)",
        vermillion: "#DF564B",
        vermillionSoft: "#C85A50",
        indigo: "#6FA6D9",
        gold: "#DFB25E",
        sage: "#5AA6B3",
        bandBg: "rgba(255, 255, 255, 0.05)",
        quadBg: "rgba(20, 25, 34, 0.55)",
        dotFill: "#181D26",
      };
    }
    return {
      ink: "#1F1D1A",
      inkSoft: "#4F4941",
      muted: "#635B50",
      line: "#D8D1C4",
      lineSoft: "#E7E0D4",
      vermillion: "#B8332A",
      vermillionSoft: "#C85A50",
      indigo: "#2C5E8A",
      gold: "#C89B4B",
      sage: "#2A6B78",
      bandBg: "#EAE5DA",
      quadBg: "#FAF7F0",
      dotFill: "#FCFBF8",
    };
  }

  function el(tag, attrs, text) {
    const node = document.createElementNS(NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, String(v));
      }
    }
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (m) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    }[m]));
  }

  function showTip(evt, htmlContent) {
    const tip = document.getElementById("chart-tooltip");
    if (!tip) return;
    tip.innerHTML = htmlContent;
    tip.hidden = false;
    moveTip(evt);
  }

  function moveTip(evt) {
    const tip = document.getElementById("chart-tooltip");
    if (!tip || tip.hidden) return;
    const pad = 14;
    let x = evt.clientX + pad;
    let y = evt.clientY + pad;
    const tw = tip.offsetWidth || 180;
    const th = tip.offsetHeight || 60;
    if (x + tw > window.innerWidth - 10) x = evt.clientX - tw - pad;
    if (y + th > window.innerHeight - 10) y = evt.clientY - th - pad;
    tip.style.left = `${Math.max(8, x)}px`;
    tip.style.top = `${Math.max(8, y)}px`;
  }

  function hideTip() {
    const tip = document.getElementById("chart-tooltip");
    if (tip) tip.hidden = true;
  }

  function bindTip(node, htmlFn) {
    node.addEventListener("mouseenter", (e) => showTip(e, htmlFn()));
    node.addEventListener("mousemove", moveTip);
    node.addEventListener("mouseleave", hideTip);
  }

  /* 1. 24 小时听歌生物钟双轨图（支持点击整点钻取 + 昼夜主题自适配） */
  function renderCircadianChart(container, localCounts, neteaseCounts, mode, onHourClick) {
    container.innerHTML = "";
    const C = pal();
    const W = 680, H = 250;
    const m = { t: 22, r: 16, b: 32, l: 38 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;

    const lTot = localCounts.reduce((a, b) => a + b, 0) || 1;
    const nTot = neteaseCounts.reduce((a, b) => a + b, 0) || 1;
    const lPct = localCounts.map((v) => (v * 100) / lTot);
    const nPct = neteaseCounts.map((v) => (v * 100) / nTot);

    let maxPct = 4;
    if (mode !== "netease") maxPct = Math.max(maxPct, ...lPct);
    if (mode !== "local") maxPct = Math.max(maxPct, ...nPct);
    maxPct = Math.ceil(maxPct / 2) * 2 + 1;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "24小时听歌生物钟分布图" });
    svg.appendChild(el("title", null, "24 小时听歌生物钟分布图（点击整点柱条筛选曲目）"));

    const step = iw / 24;
    const yOf = (p) => m.t + ih - (p / maxPct) * ih;

    // 凌晨 02-05 静默带底色
    svg.appendChild(el("rect", {
      x: m.l + 2 * step,
      y: m.t,
      width: 4 * step,
      height: ih,
      fill: C.bandBg,
      opacity: "0.8",
    }));
    svg.appendChild(el("text", {
      x: m.l + 4 * step,
      y: m.t + 16,
      "text-anchor": "middle",
      "font-size": 10,
      fill: C.muted,
      "font-family": "IBM Plex Mono, monospace",
    }, "02–05 静默带"));

    // 水平参考线
    const ticks = 4;
    for (let i = 0; i <= ticks; i++) {
      const p = (maxPct / ticks) * i;
      const y = yOf(p);
      svg.appendChild(el("line", {
        x1: m.l, y1: y, x2: W - m.r, y2: y,
        stroke: i === 0 ? C.line : C.lineSoft,
        "stroke-dasharray": i === 0 ? "" : "3 3",
      }));
      svg.appendChild(el("text", {
        x: m.l - 7, y: y + 4,
        "text-anchor": "end", "font-size": 10,
        fill: C.muted, "font-family": "IBM Plex Mono, monospace",
      }, `${Math.round(p)}%`));
    }

    // 本地柱状
    if (mode === "dual" || mode === "local") {
      for (let h = 0; h < 24; h++) {
        const p = lPct[h];
        const bh = Math.max(0, m.t + ih - yOf(p));
        const bx = m.l + h * step + step * 0.16;
        const bw = step * 0.68;
        const rect = el("rect", {
          x: bx, y: yOf(p), width: bw, height: bh,
          fill: h === 23 ? C.vermillion : C.vermillionSoft,
          opacity: mode === "dual" ? "0.80" : "0.92",
          rx: 1,
        });
        rect.style.cursor = "pointer";
        bindTip(rect, () =>
          `<strong>${String(h).padStart(2, "0")}:00 – ${String(h).padStart(2, "0")}:59</strong><br>` +
          `本地无损末播：${localCounts[h]} 首 (${p.toFixed(1)}%)` +
          (mode === "dual" ? `<br>云端缓存参考：${neteaseCounts[h]} 条 (${nPct[h].toFixed(1)}%)` : "") +
          (onHourClick && localCounts[h] > 0 ? `<br><span style="color:#E7B5AF">点击钻取该时段曲目 →</span>` : "")
        );
        if (onHourClick && localCounts[h] > 0) {
          rect.addEventListener("click", () => onHourClick(h));
        }
        svg.appendChild(rect);
      }
    }

    // 云端折线
    if (mode === "dual" || mode === "netease") {
      const pts = nPct.map((p, h) => `${(m.l + (h + 0.5) * step).toFixed(1)},${yOf(p).toFixed(1)}`);
      if (mode === "netease") {
        const area = `M ${m.l + 0.5 * step},${m.t + ih} L ${pts.join(" L ")} L ${m.l + 23.5 * step},${m.t + ih} Z`;
        svg.appendChild(el("path", { d: area, fill: isNight() ? "rgba(111,166,217,0.16)" : "rgba(44, 94, 138, 0.12)" }));
      }
      svg.appendChild(el("polyline", {
        points: pts.join(" "),
        fill: "none",
        stroke: C.indigo,
        "stroke-width": 2,
      }));
      for (let h = 0; h < 24; h++) {
        const dot = el("circle", {
          cx: m.l + (h + 0.5) * step,
          cy: yOf(nPct[h]),
          r: mode === "netease" ? 3.4 : 2.6,
          fill: C.dotFill,
          stroke: C.indigo,
          "stroke-width": 1.6,
        });
        dot.style.cursor = "pointer";
        bindTip(dot, () =>
          `<strong>${String(h).padStart(2, "0")}:00 – ${String(h).padStart(2, "0")}:59</strong><br>` +
          `云端缓存参考：${neteaseCounts[h]} 条 (${nPct[h].toFixed(1)}%)` +
          (mode === "dual" ? `<br>本地无损末播：${localCounts[h]} 首 (${lPct[h].toFixed(1)}%)` : "") +
          (onHourClick && localCounts[h] > 0 ? `<br><span style="color:#E7B5AF">点击钻取该时段曲目 →</span>` : "")
        );
        if (onHourClick && localCounts[h] > 0) {
          dot.addEventListener("click", () => onHourClick(h));
        }
        svg.appendChild(dot);
      }
    }

    // 当前整点的轻量轮廓。原有柱条与折线的钻取交互不受影响。
    svg.appendChild(el("rect", {
      x: m.l + new Date().getHours() * step,
      y: m.t + 1,
      width: step,
      height: ih - 2,
      fill: "none",
      stroke: C.vermillion,
      "stroke-width": 1.4,
      "stroke-dasharray": "4 3",
      "pointer-events": "none",
      "aria-hidden": "true",
      "data-vr-now-marker": "1",
      "data-vr-start": m.l,
      "data-vr-step": step,
    }));

    // X 轴标签
    for (let h = 0; h < 24; h += 2) {
      svg.appendChild(el("text", {
        x: m.l + (h + 0.5) * step,
        y: H - 10,
        "text-anchor": "middle",
        "font-size": 10,
        fill: C.muted,
        "font-family": "IBM Plex Mono, monospace",
      }, String(h).padStart(2, "0")));
    }

    container.appendChild(svg);
  }

  /* 2. 月度聆听编年轴（支持点击月份钻取） */
  function renderTimelineChart(container, monthly, onMonthClick) {
    container.innerHTML = "";
    if (!monthly || !monthly.length) return;
    const C = pal();
    const W = 520, H = 250;
    const m = { t: 22, r: 14, b: 36, l: 34 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;

    const maxV = Math.max(10, ...monthly.map((d) => Math.max(d.first, d.last)));
    const step = iw / monthly.length;
    const yOf = (v) => m.t + ih - (v / maxV) * ih;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "月度初播与活跃曲目时间轴" });
    svg.appendChild(el("title", null, "月度初播与末播驻留编年轴（点击月份筛选曲目）"));

    for (let i = 0; i <= 4; i++) {
      const v = (maxV / 4) * i;
      const y = yOf(v);
      svg.appendChild(el("line", {
        x1: m.l, y1: y, x2: W - m.r, y2: y,
        stroke: i === 0 ? C.line : C.lineSoft,
        "stroke-dasharray": i === 0 ? "" : "3 3",
      }));
      svg.appendChild(el("text", {
        x: m.l - 6, y: y + 4, "text-anchor": "end",
        "font-size": 10, fill: C.muted, "font-family": "IBM Plex Mono, monospace",
      }, Math.round(v)));
    }

    monthly.forEach((d, idx) => {
      const x = m.l + idx * step;
      const bw = Math.max(2, step * 0.42);
      const r1 = el("rect", {
        x: x + step * 0.08, y: yOf(d.first),
        width: bw, height: Math.max(0, m.t + ih - yOf(d.first)),
        fill: C.gold, opacity: "0.78",
      });
      const r2 = el("rect", {
        x: x + step * 0.50, y: yOf(d.last),
        width: bw, height: Math.max(0, m.t + ih - yOf(d.last)),
        fill: C.vermillion, opacity: "0.90",
      });
      const tipFn = () =>
        `<strong>${d.month}</strong><br>初播入馆：${d.first} 首<br>末播驻留：${d.last} 首（累计 ${d.plays} 播）` +
        (onMonthClick ? `<br><span style="color:#E7B5AF">点击筛选该月活跃曲目 →</span>` : "");
      r1.style.cursor = onMonthClick ? "pointer" : "default";
      r2.style.cursor = onMonthClick ? "pointer" : "default";
      if (onMonthClick) {
        r1.addEventListener("click", () => onMonthClick(d.month));
        r2.addEventListener("click", () => onMonthClick(d.month));
      }
      bindTip(r1, tipFn);
      bindTip(r2, tipFn);
      svg.appendChild(r1);
      svg.appendChild(r2);

      const showLbl = idx === 0 || idx === monthly.length - 1 || idx % Math.max(1, Math.floor(monthly.length / 5)) === 0;
      if (showLbl) {
        svg.appendChild(el("text", {
          x: x + step * 0.5, y: H - 12, "text-anchor": "middle",
          "font-size": 9.5, fill: C.muted, "font-family": "IBM Plex Mono, monospace",
        }, d.month.slice(2)));
      }
    });

    container.appendChild(svg);
  }

  /* 3. 十等分听觉呼吸波形图（支持全库对照 & 双人叠影对比） */
  function renderWaveformChart(container, waveform, compareArtists) {
    container.innerHTML = "";
    const labels = waveform.labels || [];
    if (!labels.length) return;
    const C = pal();
    const W = 680, H = 260;
    const m = { t: 22, r: 22, b: 36, l: 42 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;

    const isCompare = Array.isArray(compareArtists) && compareArtists.length > 0;
    const series = isCompare
      ? [
          { key: "ref", name: "全库有播参考", data: waveform.played_weighted || [], color: C.muted, dash: "3 4", fill: null, width: 1.5 },
          ...compareArtists.map((a, idx) => ({
            key: `cmp_${idx}`,
            name: a.name,
            data: a.data || [],
            color: idx === 0 ? C.vermillion : C.indigo,
            dash: "",
            fill: idx === 0 ? (isNight() ? "rgba(223,86,75,0.16)" : "rgba(184, 51, 42, 0.11)") : (isNight() ? "rgba(111,166,217,0.16)" : "rgba(44, 94, 138, 0.11)"),
            width: 2.6,
          })),
        ]
      : [
          { key: "core_weighted", name: "高频核心 (≥10播加权)", data: waveform.core_weighted || [], color: C.vermillion, dash: "", fill: isNight() ? "rgba(223,86,75,0.14)" : "rgba(184, 51, 42, 0.08)", width: 2.6 },
          { key: "played_weighted", name: "全库有播 (加权)", data: waveform.played_weighted || [], color: C.gold, dash: "4 3", fill: null, width: 1.9 },
          { key: "low_zero_unweighted", name: "低播 / 零播对照", data: waveform.low_zero_unweighted || [], color: C.indigo, dash: "2 3", fill: null, width: 1.9 },
        ];

    const maxV = Math.max(2.2, ...series.flatMap((s) => s.data)) * 1.12;
    const xOf = (i) => m.l + (i / (labels.length - 1)) * iw;
    const yOf = (v) => m.t + ih - (v / maxV) * ih;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "十等分听觉呼吸波形图" });
    svg.appendChild(el("title", null, "十等分听觉呼吸波形对比图"));

    for (let i = 0; i <= 4; i++) {
      const v = (maxV / 4) * i;
      const y = yOf(v);
      svg.appendChild(el("line", {
        x1: m.l, y1: y, x2: W - m.r, y2: y,
        stroke: i === 0 ? C.line : C.lineSoft,
        "stroke-dasharray": i === 0 ? "" : "3 3",
      }));
      svg.appendChild(el("text", {
        x: m.l - 7, y: y + 4, "text-anchor": "end",
        "font-size": 10, fill: C.muted, "font-family": "IBM Plex Mono, monospace",
      }, v.toFixed(1)));
    }

    series.forEach((s) => {
      if (!s.data || !s.data.length) return;
      const pts = s.data.map((v, i) => `${xOf(i).toFixed(1)},${yOf(v).toFixed(1)}`);
      if (s.fill) {
        const area = `M ${xOf(0).toFixed(1)},${(m.t + ih).toFixed(1)} L ${pts.join(" L ")} L ${xOf(s.data.length - 1).toFixed(1)},${(m.t + ih).toFixed(1)} Z`;
        svg.appendChild(el("path", { d: area, fill: s.fill }));
      }
      svg.appendChild(el("polyline", {
        points: pts.join(" "),
        fill: "none",
        stroke: s.color,
        "stroke-width": s.width,
        "stroke-dasharray": s.dash || "",
        opacity: s.key === "ref" ? "0.75" : "0.96",
      }));
      s.data.forEach((v, i) => {
        const dot = el("circle", {
          cx: xOf(i), cy: yOf(v), r: s.key === "ref" ? 2.1 : 3.2,
          fill: C.dotFill, stroke: s.color, "stroke-width": 1.6,
        });
        dot.style.cursor = "pointer";
        bindTip(dot, () =>
          `<strong>${esc(s.name)}</strong><br>进度区段：${esc(labels[i])}<br>密度：${v.toFixed(2)} 音拍/秒`
        );
        svg.appendChild(dot);
      });
    });

    labels.forEach((lbl, i) => {
      if (i % 2 === 0 || i === labels.length - 1) {
        svg.appendChild(el("text", {
          x: xOf(i), y: H - 12, "text-anchor": "middle",
          "font-size": 9.5, fill: C.muted, "font-family": "IBM Plex Mono, monospace",
        }, lbl));
      }
    });

    container.appendChild(svg);
  }

  /* 4. 听觉四象限散点图 */
  function renderQuadrantChart(container, points, onSelect) {
    container.innerHTML = "";
    if (!points || !points.length) return;
    const C = pal();
    const W = 640, H = 340;
    const m = { t: 28, r: 28, b: 42, l: 50 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;

    const blanks = points.map((p) => p.blank);
    const moras = points.map((p) => p.mora);
    const minX = Math.max(0, Math.floor(Math.min(...blanks) / 5) * 5 - 3);
    const maxX = Math.ceil(Math.max(...blanks) / 5) * 5 + 4;
    const minY = Math.max(0, Math.floor(Math.min(...moras) * 2) / 2 - 0.3);
    const maxY = Math.ceil(Math.max(...moras) * 2) / 2 + 0.4;
    const midX = 30;
    const midY = 2.04;

    const xOf = (v) => m.l + ((v - minX) / (maxX - minX || 1)) * iw;
    const yOf = (v) => m.t + ih - ((v - minY) / (maxY - minY || 1)) * ih;

    const qCol = {
      Q1: C.gold,
      Q2: C.sage,
      Q3: C.vermillion,
      Q4: C.indigo,
    };

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "留白占比与演唱词密度四象限散点图" });
    svg.appendChild(el("title", null, "器乐留白占比与演唱词密度四象限散点图"));

    svg.appendChild(el("rect", {
      x: m.l, y: m.t, width: iw, height: ih,
      fill: C.quadBg, stroke: C.line,
    }));

    if (midX > minX && midX < maxX) {
      svg.appendChild(el("line", {
        x1: xOf(midX), y1: m.t, x2: xOf(midX), y2: m.t + ih,
        stroke: C.line, "stroke-dasharray": "4 4",
      }));
    }
    if (midY > minY && midY < maxY) {
      svg.appendChild(el("line", {
        x1: m.l, y1: yOf(midY), x2: m.l + iw, y2: yOf(midY),
        stroke: C.line, "stroke-dasharray": "4 4",
      }));
    }

    const corners = [
      { x: m.l + 10, y: m.t + 16, anchor: "start", text: "Q4 直给疾走" },
      { x: m.l + iw - 10, y: m.t + 16, anchor: "end", text: "Q1 律动推进" },
      { x: m.l + 10, y: m.t + ih - 8, anchor: "start", text: "Q3 贴耳慢叙" },
      { x: m.l + iw - 10, y: m.t + ih - 8, anchor: "end", text: "Q2 悠长呼吸" },
    ];
    corners.forEach((c) => {
      svg.appendChild(el("text", {
        x: c.x, y: c.y, "text-anchor": c.anchor,
        "font-size": 10.5, fill: C.muted,
      }, c.text));
    });

    svg.appendChild(el("text", {
      x: m.l + iw / 2, y: H - 10, "text-anchor": "middle",
      "font-size": 11, fill: C.inkSoft,
    }, "器乐留白占比 (%) →"));
    svg.appendChild(el("text", {
      x: 15, y: m.t + ih / 2, "text-anchor": "middle",
      "font-size": 11, fill: C.inkSoft,
      transform: `rotate(-90 15 ${m.t + ih / 2})`,
    }, "净词密度 (音拍/秒) →"));

    for (let x = Math.ceil(minX / 10) * 10; x <= maxX; x += 10) {
      svg.appendChild(el("text", {
        x: xOf(x), y: m.t + ih + 15, "text-anchor": "middle",
        "font-size": 9.5, fill: C.muted, "font-family": "IBM Plex Mono, monospace",
      }, `${x}%`));
    }
    for (let y = Math.ceil(minY); y <= maxY; y += 1) {
      svg.appendChild(el("text", {
        x: m.l - 7, y: yOf(y) + 4, "text-anchor": "end",
        "font-size": 9.5, fill: C.muted, "font-family": "IBM Plex Mono, monospace",
      }, y.toFixed(1)));
    }

    points.forEach((p) => {
      const r = Math.max(5.5, Math.min(16, Math.sqrt(p.plays || 1) * 1.35));
      const g = el("g", {});
      g.style.cursor = p.id ? "pointer" : "default";
      const circle = el("circle", {
        cx: xOf(p.blank), cy: yOf(p.mora), r,
        fill: qCol[p.q] || C.vermillion,
        "fill-opacity": "0.70",
        stroke: C.dotFill,
        "stroke-width": 1.3,
      });
      g.appendChild(circle);
      if (p.plays >= 50 || p.blank >= 45 || p.mora >= 4.2) {
        g.appendChild(el("text", {
          x: xOf(p.blank), y: yOf(p.mora) - r - 4,
          "text-anchor": "middle", "font-size": 9.5, fill: C.ink,
        }, p.title.length > 10 ? p.title.slice(0, 10) + "…" : p.title));
      }
      bindTip(g, () =>
        `<strong>${esc(p.artist)}《${esc(p.title)}》</strong><br>` +
        `${p.q} · 播放 ${p.plays} 次<br>` +
        `留白 ${p.blank}% · 前奏 ${p.intro}s · 密度 ${p.mora} 拍/秒`
      );
      if (onSelect && p.id) {
        g.addEventListener("click", () => onSelect(p.id));
      }
      svg.appendChild(g);
    });

    container.appendChild(svg);
  }

  /* 5. 八大词境母题横条图 */
  function renderThemeBars(container, themes, totalWtf, activeTheme, onSelect) {
    container.innerHTML = "";
    const sorted = [...themes].sort((a, b) => b.wtf - a.wtf);
    const maxShare = Math.max(10, ...sorted.map((t) => (t.wtf * 100) / (totalWtf || 1)));
    const wrap = document.createElement("div");
    wrap.className = "lift-list";

    sorted.forEach((t) => {
      const pct = (t.wtf * 100) / (totalWtf || 1);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "artist-bar-btn";
      if (activeTheme === t.theme) {
        btn.style.background = isNight() ? "rgba(223, 86, 75, 0.14)" : "#EFEAE0";
        btn.style.borderBottomColor = pal().vermillion;
      }
      const isWarm = t.lift >= 1.0;
      btn.innerHTML = `
        <div class="artist-bar-top">
          <span><strong>${esc(t.theme)}</strong></span>
          <span class="mono" style="font-size:12px;color:var(--ink-soft)">${pct.toFixed(1)}% · ×${t.lift.toFixed(2)}</span>
        </div>
        <div class="artist-bar-track">
          <div class="artist-bar-fill" style="width:${(pct / maxShare) * 100}%;background:${isWarm ? COLORS.vermillion : COLORS.indigo}"></div>
        </div>
        <div style="font-size:11.5px;color:var(--ink-muted)">核心词：${esc((t.top_words || []).slice(0, 5).map((w) => w.word).join(" / "))}</div>
      `;
      btn.addEventListener("click", () => onSelect && onSelect(t.theme));
      wrap.appendChild(btn);
    });
    container.appendChild(wrap);
  }

  /* 6. 双栖 13 簇对照图（支持点击本地簇钻取） */
  function renderDualComparison(container, clusters, metric, onClusterClick) {
    container.innerHTML = "";
    const C = pal();
    const W = 680, H = 370;
    const m = { t: 18, r: 64, b: 22, l: 112 };
    const iw = W - m.l - m.r;
    const rowH = (H - m.t - m.b) / clusters.length;

    const lTot = clusters.reduce((a, c) => a + (metric === "plays" ? c.local_plays : c.local_tracks), 0) || 1;
    const nTot = clusters.reduce((a, c) => a + (metric === "plays" ? c.ne_plays : c.ne_tracks), 0) || 1;
    const lPct = clusters.map((c) => ((metric === "plays" ? c.local_plays : c.local_tracks) * 100) / lTot);
    const nPct = clusters.map((c) => ((metric === "plays" ? c.ne_plays : c.ne_tracks) * 100) / nTot);
    const maxP = Math.max(20, ...lPct, ...nPct);

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "双端音乐资产结构对照图" });
    svg.appendChild(el("title", null, "本地无损库与云端流媒体 13 簇资产分工对照图"));
    clusters.forEach((c, i) => {
      const y = m.t + i * rowH;
      const lw = (lPct[i] / maxP) * iw;
      const nw = (nPct[i] / maxP) * iw;

      svg.appendChild(el("text", {
        x: m.l - 8, y: y + rowH * 0.56,
        "text-anchor": "end", "font-size": 11.5, fill: C.ink,
      }, c.cluster));

      svg.appendChild(el("rect", {
        x: m.l, y: y + 4, width: Math.max(lPct[i] > 0 ? 2 : 0, lw),
        height: rowH * 0.32, fill: C.vermillion, rx: 1,
      }));
      svg.appendChild(el("rect", {
        x: m.l, y: y + 4 + rowH * 0.36, width: Math.max(nPct[i] > 0 ? 2 : 0, nw),
        height: rowH * 0.32, fill: C.indigo, opacity: "0.86", rx: 1,
      }));

      const hit = el("rect", {
        x: 0, y, width: W, height: rowH, fill: "transparent",
      });
      const clickable = onClusterClick && c.local_tracks > 0 && (c.filter_artist || c.filter_shelf);
      hit.style.cursor = clickable ? "pointer" : "default";
      bindTip(hit, () =>
        `<strong>${esc(c.cluster)}</strong><br>${esc(c.role)}<br>` +
        `本地：${c.local_tracks} 轨 / ${c.local_plays} 播 (${lPct[i].toFixed(1)}%)<br>` +
        `云端 Top100：${c.ne_tracks} 轨 / ${c.ne_plays} 播 (${nPct[i].toFixed(1)}%)` +
        (clickable ? `<br><span style="color:#E7B5AF">点击前往唱片架查看 →</span>` : "")
      );
      if (clickable) {
        hit.addEventListener("click", () => onClusterClick(c));
      }
      svg.appendChild(hit);

      svg.appendChild(el("text", {
        x: m.l + Math.max(lw, nw) + 6, y: y + rowH * 0.56,
        "font-size": 10, fill: C.muted, "font-family": "IBM Plex Mono, monospace",
      }, `${lPct[i].toFixed(0)}% / ${nPct[i].toFixed(0)}%`));
    });
    container.appendChild(svg);
  }

  /* 7. 初版年代还原对照图 */
  function renderEraChart(container, eras, mode) {
    container.innerHTML = "";
    const C = pal();
    const W = 540, H = 220;
    const m = { t: 22, r: 18, b: 36, l: 42 };
    const iw = W - m.l - m.r;
    const ih = H - m.t - m.b;
    const vals = eras.map((e) => (mode === "meta" ? e.meta_pct : e.real_plays_pct));
    const maxV = Math.max(45, ...vals) * 1.15;
    const step = iw / eras.length;
    const yOf = (v) => m.t + ih - (v / maxV) * ih;

    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": "年代分布去噪前后对比图" });
    svg.appendChild(el("title", null, "初版年代还原去噪前后对照图"));
    for (let i = 0; i <= 3; i++) {
      const v = (maxV / 3) * i;
      const y = yOf(v);
      svg.appendChild(el("line", {
        x1: m.l, y1: y, x2: W - m.r, y2: y,
        stroke: i === 0 ? C.line : C.lineSoft,
        "stroke-dasharray": i === 0 ? "" : "3 3",
      }));
      svg.appendChild(el("text", {
        x: m.l - 6, y: y + 4, "text-anchor": "end",
        "font-size": 10, fill: C.muted, "font-family": "IBM Plex Mono, monospace",
      }, `${Math.round(v)}%`));
    }

    eras.forEach((e, idx) => {
      const v = mode === "meta" ? e.meta_pct : e.real_plays_pct;
      const bw = step * 0.56;
      const bx = m.l + idx * step + (step - bw) / 2;
      const col = mode === "meta" ? C.muted : (e.era === "1980s" ? C.vermillion : C.indigo);
      const rect = el("rect", {
        x: bx, y: yOf(v), width: bw, height: Math.max(2, m.t + ih - yOf(v)),
        fill: col, rx: 1,
      });
      bindTip(rect, () =>
        `<strong>${esc(e.era)}</strong><br>${esc(e.note)}<br>` +
        (mode === "meta"
          ? `平台表象：${e.meta_tracks} 首 (${e.meta_pct}%)`
          : `初版考证：${e.real_tracks} 首 / ${e.real_plays} 播 (${e.real_plays_pct}%) · ${e.real_hours}h`)
      );
      svg.appendChild(rect);
      svg.appendChild(el("text", {
        x: bx + bw / 2, y: yOf(v) - 6, "text-anchor": "middle",
        "font-size": 11, fill: C.ink, "font-family": "IBM Plex Mono, monospace",
      }, `${v.toFixed(1)}%`));
      svg.appendChild(el("text", {
        x: bx + bw / 2, y: H - 12, "text-anchor": "middle",
        "font-size": 11, fill: C.inkSoft,
      }, e.era));
    });
    container.appendChild(svg);
  }

  global.VRCharts = {
    renderCircadianChart,
    renderTimelineChart,
    renderWaveformChart,
    renderQuadrantChart,
    renderThemeBars,
    renderDualComparison,
    renderEraChart,
  };
})(window);
