/* 朱红音志：三项独立馆藏漫游与纸票试作。仅处理公开馆藏，状态留在本页内存。 */
(function (global) {
  "use strict";
  const picked = new Map();
  const hourPicks = new Map();
  const fields = ["intro", "interlude", "outro", "blank", "mora"];
  const finite = (n) => typeof n === "number" && Number.isFinite(n);
  const safeStr = (v) => typeof v === "string" ? v : "";
  function vec(t) {
    if (!t || !finite(t.dur) || t.dur <= 0 || !fields.every((k) => finite(t[k]) && t[k] >= 0)) return null;
    if (["intro", "interlude", "outro"].some((k) => t[k] > t.dur) || t.blank > 100) return null;
    return [t.intro / t.dur, t.interlude / t.dur, t.outro / t.dur, t.blank / 100, t.mora];
  }
  function neighbors(track, tracks, count = 3) {
    const target = vec(track);
    if (!target || !Array.isArray(tracks)) return [];
    const rows = tracks.map((t) => ({ t, v: vec(t) })).filter((r) => r.v && r.t.id);
    if (!rows.length) return [];
    const xs = [...rows.map((r) => r.v), target];
    const ranges = target.map((_, i) => Math.max(...xs.map((v) => v[i])) - Math.min(...xs.map((v) => v[i])));
    const identity = (t) => safeStr(t.artist).trim().toLocaleLowerCase() + "\u0000" + safeStr(t.title).trim().toLocaleLowerCase();
    const own = identity(track);
    const ranked = rows.filter(({ t }) => t.id !== track.id && identity(t) !== own).map(({t, v}) => ({
      t,
      d: Math.sqrt(v.reduce((sum, x, i) => sum + (ranges[i] > 0 ? ((x - target[i]) / ranges[i]) ** 2 : 0), 0))
    })).sort((a, b) => a.d - b.d || safeStr(a.t.id).localeCompare(safeStr(b.t.id)));
    const seen = new Set();
    return ranked.filter(({ t }) => {
      const k = identity(t);
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    }).slice(0, Math.max(0, count)).map(({ t }) => t);
  }

  function publicTrack(t) {
    if (!t || typeof t.id !== "string" || !t.id || typeof t.title !== "string" || !finite(t.dur) || t.dur < 0) return null;
    return { id: t.id, title: t.title, artist: safeStr(t.artist), album: safeStr(t.album),
      dur: t.dur, blank: finite(t.blank) && t.blank >= 0 && t.blank <= 100 ? t.blank : null };
  }

  function receiptTotals(tracks) {
    const rows = tracks.map(publicTrack).filter(Boolean);
    return { seconds: rows.reduce((s, r) => s + r.dur, 0),
      blankSeconds: rows.reduce((s, r) => s + (r.blank === null ? 0 : r.dur * r.blank / 100), 0),
      blankCount: rows.filter((r) => r.blank !== null).length, count: rows.length };
  }
  function fmt(seconds) {
    const n = Math.max(0, Math.round(seconds));
    return Math.floor(n / 60) + ":" + String(n % 60).padStart(2, "0");
  }
  function hourCandidates(tracks, hour) {
    if (!Number.isInteger(hour) || hour < 0 || hour > 23) return [];
    return tracks.filter((t) => t && t.id && t.plays > 0 && typeof t.last === "string" &&
      /^\d{4}-\d{2}-\d{2} [0-2]\d:[0-5]\d/.test(t.last) && Number(t.last.slice(11, 13)) === hour);
  }
  function chooseHour(tracks, hour, previousId, random = Math.random) {
    const candidates = hourCandidates(tracks, hour);
    const others = candidates.filter((t) => t.id !== previousId);
    const pool = others.length ? others : candidates;
    return pool.length ? pool[Math.min(pool.length - 1, Math.max(0, Math.floor(random() * pool.length)))] : null;
  }

  function element(tag, cls, value) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (value !== undefined) n.textContent = value;
    return n;
  }
  function button(cls, label, action) {
    const b = element("button", cls, label);
    b.type = "button";
    b.addEventListener("click", action);
    return b;
  }

  function attachCircadian({ chart, counts, loadTracks, onOpen, notify }) {
    if (!chart) return;
    const marker = chart.querySelector("[data-vr-now-marker]");
    if (!marker) return;
    if (chart._vrNowTimer) clearInterval(chart._vrNowTimer);
    const existing = chart.querySelector(".vr-now-tools");
    if (existing) existing.remove();
    const line = element("div", "vr-now-tools");
    const note = element("span", "muted");
    let busy = false;
    const choose = button("ghost-btn", "", async () => {
      if (busy) return;
      busy = true;
      const h = new Date().getHours();
      update();
      try {
        const tracks = await loadTracks();
        const t = chooseHour(tracks, h, hourPicks.get(h));
        if (!chart.isConnected || !choose.isConnected) return;
        if (!t) { notify("此时段暂无可抽取的本地公开曲目"); return; }
        hourPicks.set(h, t.id);
        await onOpen(t.id);
      } catch (_) {
        notify("暂时无法挑选此时段的曲目");
      } finally {
        busy = false;
        if (choose.isConnected) update();
      }
    });
    line.append(choose, note);
    chart.appendChild(line);
    function update() {
      const h = new Date().getHours();
      const label = String(h).padStart(2, "0") + " 时";
      const available = (Array.isArray(counts) ? Number(counts[h]) : 0) > 0;
      choose.textContent = busy ? "取碟中…" : "此刻 " + label + " · 随机落针";
      choose.disabled = busy || !available;
      note.textContent = available ? "朱红虚框为浏览器当地整点；仅从原有末播时段公开索引抽取，不会自动播放。" : "朱红虚框为浏览器当地整点；该时段暂无本地馆藏索引。";
      const start = Number(marker.getAttribute("data-vr-start"));
      const step = Number(marker.getAttribute("data-vr-step"));
      if (finite(start) && finite(step)) marker.setAttribute("x", String(start + h * step));
    }
    update();
    chart._vrNowTimer = setInterval(() => {
      if (!chart.isConnected || !choose.isConnected) {
        clearInterval(chart._vrNowTimer);
        chart._vrNowTimer = null;
        return;
      }
      update();
    }, 30000);
  }

  function attachDrawer({ container, track, tracks, onOpen, notify }) {
    if (!container || !track) return;
    const old = container.querySelector(".vr-experiments");
    if (old) old.remove();
    const root = element("div", "vr-experiments");
    const nearby = neighbors(track, tracks);
    if (nearby.length) {
      const section = element("section", "vr-experiment-panel");
      section.append(element("h3", "milestone-label", "呼吸节奏 · 邻座唱片"),
        element("p", "vr-experiment-note", "按前奏、间奏、尾奏占曲长比例、留白比例与演唱音拍归一化比较。仅是结构邻近，不代表情绪或曲风相同。"));
      const list = element("div", "vr-neighbors");
      nearby.forEach((t) => {
        const b = button("ghost-btn vr-neighbor", t.title + " · " + t.artist, () => onOpen(t.id));
        list.appendChild(b);
      });
      section.appendChild(list);
      root.appendChild(section);
    }

    const safe = publicTrack(track);
    if (!safe) { container.appendChild(root); return; }
    const section = element("section", "vr-experiment-panel");
    section.append(element("h3", "milestone-label", "朱红唱片店 · 收藏小票"),
      element("p", "vr-experiment-note", "选 3–5 首馆藏曲目；本页临时收集，不含播放记录、账号或私人注记。刷新页面即清空。"));
    const row = element("div", "vr-receipt-actions");
    const list = element("ol", "vr-receipt-list");
    const status = element("p", "vr-experiment-note");
    status.setAttribute("aria-live", "polite");
    const add = button("action-btn", "", () => {
      if (picked.has(safe.id)) { picked.delete(safe.id); render(); return; }
      if (picked.size >= 5) { notify("一张小票最多五首，请先移除一首"); return; }
      picked.set(safe.id, safe);
      render();
    });
    const exportBtn = button("ghost-btn", "保存小票 PNG", async () => {
      if (picked.size < 3 || picked.size > 5) return;
      exportBtn.disabled = true;
      try {
        await downloadReceipt([...picked.values()]);
        notify("已生成本机收藏小票");
      } catch (_) { notify("当前浏览器未能保存小票，可换浏览器重试"); }
      finally { if (exportBtn.isConnected) exportBtn.disabled = picked.size < 3; }
    });
    row.append(add, exportBtn);
    section.append(row, list, status);
    root.appendChild(section);
    container.appendChild(root);
    function render() {
      add.textContent = picked.has(safe.id) ? "从小票移除本曲" : "加入小票";
      add.setAttribute("aria-pressed", String(picked.has(safe.id)));
      exportBtn.disabled = picked.size < 3;
      list.replaceChildren();
      [...picked.values()].forEach((r) => {
        const li = element("li", "vr-receipt-line");
        const remove = button("ghost-btn", "移除", () => {
          picked.delete(r.id);
          render();
          add.focus();
        });
        remove.setAttribute("aria-label", "移除 " + r.title);
        li.append(element("span", "", r.title + " · " + r.artist), remove);
        list.appendChild(li);
      });
      const totals = receiptTotals([...picked.values()]);
      status.textContent = picked.size + " / 5 首 · 合计 " + fmt(totals.seconds) +
        (picked.size < 3 ? " · 至少选择 3 首可存图" : " · 可保存");
    }
    render();
  }

  function receiptDate(date = new Date()) {
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map((n, i) => i ? String(n).padStart(2, "0") : String(n)).join("-");
  }

  function makeReceiptCanvas(tracks, date = new Date()) {
    const rows = tracks.map(publicTrack).filter(Boolean);
    if (rows.length < 3 || rows.length > 5 || new Set(rows.map((r) => r.id)).size !== rows.length) throw new Error("Invalid receipt selection");
    const W = 680, pad = 54, max = W - 2 * pad;
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Canvas not available");
    const titleFont = '600 28px "Noto Serif SC","Noto Serif JP",serif';
    const detailFont = '400 23px "Noto Serif SC","Noto Serif JP",serif';
    function wrap(s, font) {
      ctx.font = font;
      let line = "";
      const lines = [];
      Array.from(safeStr(s)).forEach((ch) => {
        if (line && ctx.measureText(line + ch).width > max) { lines.push(line); line = ch; }
        else line += ch;
      });
      if (line) lines.push(line);
      return lines.length ? lines : ["—"];
    }
    const prepared = rows.map((r) => ({r, title: wrap(r.title, titleFont), artist: wrap(r.artist + (r.album ? " / " + r.album : ""), detailFont)}));
    const H = 470 + prepared.reduce((s, r) => s + r.title.length * 38 + r.artist.length * 32 + 64, 0);
    canvas.width = W; canvas.height = H;
    ctx.fillStyle = "#F5EFE1"; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = "#B8332A"; ctx.fillRect(0, 0, W, 13);
    ctx.fillStyle = "#B8332A";
    ctx.font = '700 44px "Noto Serif SC","Noto Serif JP",serif';
    ctx.textAlign = "center"; ctx.fillText("朱红音志", W / 2, 85);
    ctx.fillStyle = "#211D19"; ctx.font = '500 23px "IBM Plex Mono",monospace';
    ctx.fillText("VERMILLION RECORDS", W / 2, 128);
    ctx.font = detailFont; ctx.fillText("唱片店 · 馆藏收藏小票", W / 2, 164);
    ctx.font = '400 21px "IBM Plex Mono",monospace'; const serial = rows.map((r) => r.id).join("|").split("").reduce((v, ch) => (v * 31 + ch.charCodeAt(0)) >>> 0, 0).toString(16).toUpperCase().slice(-4).padStart(4, "0");
    ctx.fillText(receiptDate(date) + " · NO." + serial, W / 2, 203);
    ctx.textAlign = "left";
    function rule(y) {
      ctx.strokeStyle = "#83786A"; ctx.lineWidth = 2; ctx.setLineDash([7, 8]);
      ctx.beginPath(); ctx.moveTo(pad, y); ctx.lineTo(W - pad, y); ctx.stroke(); ctx.setLineDash([]);
    }
    rule(230);
    let y = 274;
    prepared.forEach(({r, title, artist}, i) => {
      ctx.font = titleFont; ctx.fillStyle = "#211D19";
      title.forEach((line) => { ctx.fillText(line, pad, y); y += 38; });
      ctx.font = detailFont; ctx.fillStyle = "#51493F";
      artist.forEach((line) => { ctx.fillText(line, pad, y); y += 32; });
      ctx.font = '400 22px "IBM Plex Mono",monospace';
      ctx.fillText(String(i + 1).padStart(2, "0") + " / " + fmt(r.dur), pad, y + 2);
      y += 64;
    });
    rule(y - 18);
    const totals = receiptTotals(rows);
    ctx.fillStyle = "#211D19"; ctx.font = titleFont;
    ctx.fillText("合计 " + fmt(totals.seconds), pad, y + 24);
    ctx.font = detailFont;
    const blankLabel = totals.blankCount === 0 ? "留白：尚无结构记录" :
      "留白约 " + fmt(totals.blankSeconds) + (totals.blankCount < rows.length ? "（" + totals.blankCount + "/" + rows.length + " 首有数据）" : "");
    ctx.fillText(blankLabel, pad, y + 62);
    ctx.fillStyle = "#B8332A"; ctx.font = '600 24px "Noto Serif SC","Noto Serif JP",serif';
    ctx.textAlign = "center"; ctx.fillText("声音可以复听，纸票可以留藏。", W / 2, H - 45);
    return canvas;
  }

  async function downloadReceipt(tracks) {
    const now = new Date();
    const canvas = makeReceiptCanvas(tracks, now);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) throw new Error("PNG unavailable");
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = "vermillion-receipt-" + receiptDate(now) + ".png";
    document.body.appendChild(a);
    a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }

  global.VRExperiments = { neighbors, publicTrack, receiptTotals, hourCandidates, chooseHour, attachCircadian, attachDrawer, makeReceiptCanvas };
})(typeof window !== "undefined" ? window : globalThis);
