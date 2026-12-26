// 与《校招导航 (campus-nav)》同架构：一次性加载 data.json，纯前端极速筛选，
// 并直接通过浏览器调用 GitHub Actions API 触发云端写稿 + 内置多主题墨滴级公众号排版复制！

const TOKEN_KEY = "daily-paper-gh-token-v1";
const DRAFT_EDIT_PREFIX = "daily-paper-md-draft-";

const WECHAT_THEMES = {
  lanqing: {
    name: "兰青",
    primary: "#0f766e",
    secondary: "#115e59",
    quoteBg: "#f0fdfa",
    quoteBorder: "#14b8a6",
    codeBg: "#f0fdfa",
    hrColor: "#99f6e4",
  },
  cuiwei: {
    name: "翠微绿",
    primary: "#00a870",
    secondary: "#008858",
    quoteBg: "#ecfdf5",
    quoteBorder: "#10b981",
    codeBg: "#ecfdf5",
    hrColor: "#a7f3d0",
  },
  geekblue: {
    name: "极客蓝",
    primary: "#1d4ed8",
    secondary: "#1e40af",
    quoteBg: "#eff6ff",
    quoteBorder: "#3b82f6",
    codeBg: "#eff6ff",
    hrColor: "#bfdbfe",
  },
  inkblack: {
    name: "简约墨黑",
    primary: "#18181b",
    secondary: "#27272a",
    quoteBg: "#f4f4f5",
    quoteBorder: "#52525b",
    codeBg: "#f4f4f5",
    hrColor: "#d4d4d8",
  },
};

const state = {
  data: null,
  tab: "radar",
  q: "",
  tag: "",
  sort: "top",
  onlyTop: false,
  hidePublished: true,
  activeSlug: null,
  theme: "lanqing",
  showEditor: false,
  pollTimer: null,
};

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function getToken() {
  try { return (localStorage.getItem(TOKEN_KEY) || "").trim(); } catch { return ""; }
}
function setToken(t) {
  try {
    if (t) localStorage.setItem(TOKEN_KEY, t.trim());
    else localStorage.removeItem(TOKEN_KEY);
  } catch {}
}

function flashBtn(btn, msg) {
  const old = btn.innerHTML;
  btn.innerHTML = msg;
  setTimeout(() => { btn.innerHTML = old; }, 1800);
}

// ---------------- GitHub API 云端触发与状态轮询 ----------------
async function ghFetch(path, opts = {}) {
  const token = getToken();
  if (!token) {
    $("#token-panel").open = true;
    $("#gh-token").focus();
    throw new Error("请先在左侧「云端写稿联动」填入你的 GitHub Token（仅存本机浏览器）！");
  }
  const repo = state.data?.repo || "haofu794/daily-paper-wechat";
  const url = path.startsWith("http") ? path : `https://api.github.com/repos/${repo}${path}`;
  const res = await fetch(url, {
    ...opts,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...(opts.headers || {}),
    },
  });
  if (!res.ok) {
    const errTxt = await res.text();
    throw new Error(`GitHub API (${res.status}): ${errTxt.slice(0, 140)}`);
  }
  return res.status === 204 ? null : res.json();
}

async function triggerWriteWorkflow(selection, btn) {
  try {
    if (btn) btn.disabled = true;
    $("#action-log").textContent = `⏳ 正在向 GitHub 云端发送写稿指令 (${selection})…`;
    await ghFetch("/actions/workflows/2_write_article.yml/dispatches", {
      method: "POST",
      body: JSON.stringify({ ref: "main", inputs: { selection: String(selection) } }),
    });
    $("#action-log").textContent = `🚀 已启动云端精读与裁图（${selection}）！约 2~3 分钟完成后本页将自动加载新成稿。`;
    startRunPolling();
  } catch (e) {
    alert(e.message);
    $("#action-log").textContent = `❌ ${e.message}`;
  } finally {
    if (btn) btn.disabled = false;
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunk = 0x8000;
  const parts = [];
  for (let i = 0; i < bytes.length; i += chunk) {
    parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + chunk)));
  }
  return btoa(parts.join(""));
}

async function uploadLocalPdfAndGenerate(file, btn) {
  if (!file) return;
  try {
    if (btn) btn.disabled = true;
    $("#token-panel").open = true;
    const mb = (file.size / 1024 / 1024).toFixed(1);
    $("#action-log").textContent = `📤 正在将本地 PDF《${file.name}》(${mb} MB) 加密上传至你的私有仓库…`;

    const buf = await file.arrayBuffer();
    const b64 = arrayBufferToBase64(buf);
    const safeName = file.name.replace(/[^A-Za-z0-9._-]/g, "_");
    const relPath = `uploads/${Date.now()}_${safeName}`;

    // 使用 Git Data Blob API，支持高达 100MB 的大型顶会 PDF（如 30MB+ 的 CVPR 论文）
    const refData = await ghFetch("/git/ref/heads/main");
    const baseCommitSha = refData.object.sha;
    const baseCommit = await ghFetch(`/git/commits/${baseCommitSha}`);

    const blobRes = await ghFetch("/git/blobs", {
      method: "POST",
      body: JSON.stringify({ content: b64, encoding: "base64" }),
    });
    const newTree = await ghFetch("/git/trees", {
      method: "POST",
      body: JSON.stringify({
        base_tree: baseCommit.tree.sha,
        tree: [{ path: relPath, mode: "100644", type: "blob", sha: blobRes.sha }],
      }),
    });
    const newCommit = await ghFetch("/git/commits", {
      method: "POST",
      body: JSON.stringify({
        message: `chore(upload): upload local paper PDF ${file.name}`,
        tree: newTree.sha,
        parents: [baseCommitSha],
      }),
    });
    await ghFetch("/git/refs/heads/main", {
      method: "PATCH",
      body: JSON.stringify({ sha: newCommit.sha }),
    });

    $("#action-log").textContent = `✅ PDF 上传成功！正在唤醒云端 OpenAI 精读、300DPI 裁图与双封面生成…`;
    await triggerWriteWorkflow(`repo_pdf:${relPath}::${file.name}`, null);
  } catch (e) {
    alert(e.message);
    $("#action-log").textContent = `❌ 上传失败：${e.message}`;
  } finally {
    if (btn) btn.disabled = false;
    $("#pdf-upload-input").value = "";
  }
}
async function triggerDailyRefresh(btn) {
  try {
    btn.disabled = true;
    $("#action-log").textContent = "⏳ 正在唤醒云端重新抓取今日计算机热门论文…";
    await ghFetch("/actions/workflows/1_daily_candidates.yml/dispatches", {
      method: "POST",
      body: JSON.stringify({ ref: "main", inputs: { top_k: "5" } }),
    });
    $("#action-log").textContent = "🚀 已启动每日选题刷新，约 45 秒后自动更新页面！";
    startRunPolling();
  } catch (e) {
    alert(e.message);
    $("#action-log").textContent = `❌ ${e.message}`;
  } finally {
    btn.disabled = false;
  }
}

function startRunPolling() {
  if (state.pollTimer) clearInterval(state.pollTimer);
  const badge = $("#run-status");
  badge.classList.remove("hidden");
  badge.textContent = "⏳ 云端任务运行中…";

  let seenActive = false;
  state.pollTimer = setInterval(async () => {
    try {
      const data = await ghFetch("/actions/runs?per_page=3");
      const runs = data?.workflow_runs || [];
      const active = runs.find((r) => r.status === "queued" || r.status === "in_progress");
      if (active) {
        seenActive = true;
        badge.classList.remove("hidden");
        badge.textContent = `⏳ 云端执行中：${active.name.slice(0, 18)}…`;
      } else if (seenActive) {
        clearInterval(state.pollTimer);
        state.pollTimer = null;
        badge.textContent = "✅ 云端已完成，正在刷新数据…";
        setTimeout(() => loadSiteData(true), 2500);
      } else {
        badge.classList.add("hidden");
      }
    } catch {
      clearInterval(state.pollTimer);
      state.pollTimer = null;
    }
  }, 6000);
}

// ---------------- Tab 切换 ----------------
function switchTab(tab) {
  state.tab = tab;
  $$("#tabs button").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  $("#hero-bar").classList.toggle("hidden", tab !== "radar");
  $("#sidebar-radar").classList.toggle("hidden", tab !== "radar");
  $("#sidebar-studio").classList.toggle("hidden", tab !== "studio");
  $("#sidebar-assets").classList.toggle("hidden", tab !== "assets");

  $("#view-radar").classList.toggle("hidden", tab !== "radar");
  $("#view-studio").classList.toggle("hidden", tab !== "studio");
  $("#view-assets").classList.toggle("hidden", tab !== "assets");

  if (tab === "radar") renderRadar();
  if (tab === "studio") renderStudio();
  if (tab === "assets") renderAssets();
}

// ---------------- Tab 1: 今日选题雷达 ----------------
function renderTagChips() {
  const papers = state.data?.papers || [];
  const counts = new Map();
  papers.forEach((p) => {
    if (state.hidePublished && p.published) return;
    const t = p.cs_tag || p.category || "计算机科学";
    counts.set(t, (counts.get(t) || 0) + 1);
  });
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1]);
  const allBtn = `<button class="chip ${!state.tag ? "active" : ""}" data-tag="">全部方向 (${papers.filter((p) => !state.hidePublished || !p.published).length})</button>`;
  const items = sorted
    .map(([t, c]) => `<button class="chip ${state.tag === t ? "active" : ""}" data-tag="${esc(t)}">${esc(t)} (${c})</button>`)
    .join("");
  $("#tag-chips").innerHTML = allBtn + items;
  $$("#tag-chips .chip").forEach((btn) => {
    btn.onclick = () => {
      state.tag = btn.dataset.tag;
      renderTagChips();
      renderRadar();
    };
  });
}

function renderRadar() {
  const papers = state.data?.papers || [];
  const q = state.q.trim().toLowerCase();
  let list = papers.filter((p) => {
    if (state.onlyTop && !p.is_top) return false;
    if (state.hidePublished && p.published) return false;
    const tag = p.cs_tag || p.category || "计算机科学";
    if (state.tag && tag !== state.tag) return false;
    if (q) {
      const hay = `${p.wechat_title || ""} ${p.title || ""} ${p.plain_hook || ""} ${p.abstract || ""} ${p.arxiv_id || ""} ${tag}`.toLowerCase();
      if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
    }
    return true;
  });

  if (state.sort === "top") {
    list.sort((a, b) => Number(Boolean(b.is_top)) - Number(Boolean(a.is_top)) || (a.rank || 999) - (b.rank || 999) || (b.upvotes || 0) - (a.upvotes || 0));
  } else if (state.sort === "upvotes") {
    list.sort((a, b) => (b.upvotes || 0) - (a.upvotes || 0));
  } else {
    list.sort((a, b) => String(b.arxiv_id || "").localeCompare(String(a.arxiv_id || "")));
  }

  $("#radar-header").innerHTML = `
    <span>📅 选题池日期：<strong>${esc(state.data?.pool_date || "-")}</strong> · 当前匹配 <strong>${list.length}</strong> 篇（仅真正发过稿的论文才会隐藏，未选好文后续仍可参选）</span>
  `;

  if (!list.length) {
    $("#paper-cards").innerHTML = `<div class="empty-box">暂无符合筛选条件的候选论文（可点击左侧「🔄 刷新今日选题」抓取最新热榜，或在上方直接粘贴 arXiv 链接点播）。</div>`;
    return;
  }

  $("#paper-cards").innerHTML = list
    .map((p) => {
      const tag = p.cs_tag || p.category || "计算机科学";
      const headline = p.wechat_title || p.title;
      const hook = p.plain_hook || (p.abstract ? p.abstract.slice(0, 220) + "…" : "");
      const existingArt = (state.data?.articles || []).find((a) => a.arxiv_id === p.arxiv_id);
      return `
      <article class="card ${p.is_top ? "is-top" : ""}">
        <div class="card-top">
          <div>
            <div class="badges">
              ${p.is_top ? `<span class="badge badge-top">🔥 今日主编精选 #${p.rank || ""}</span>` : ""}
              <span class="badge">${esc(tag)}</span>
              <span class="badge">${esc(p.source || `arXiv:${p.arxiv_id}`)}</span>
              ${p.highlight_metric ? `<span class="badge badge-metric">${esc(p.highlight_metric)}</span>` : ""}
              ${p.published ? `<span class="badge badge-done">✅ 已生成发稿</span>` : ""}
            </div>
            <h3 class="card-title">${esc(headline)}</h3>
            <p class="card-en">arXiv:${esc(p.arxiv_id)} · ${esc(p.title)} ${p.authors?.length ? `(${esc(p.authors.slice(0, 3).join(", "))})` : ""}</p>
          </div>
          <div class="card-actions">
            ${
              existingArt
                ? `<button class="btn-outline btn-sm btn-open-art" data-slug="${esc(existingArt.slug)}">📖 打开排好版成稿</button>`
                : `<button class="btn-primary btn-sm btn-gen-paper" data-aid="${esc(p.arxiv_id)}">✨ 一键生成公众号图文</button>`
            }
            <a class="btn-ghost btn-sm" href="${esc(p.abs_url)}" target="_blank" rel="noopener">查看原论文 ↗</a>
          </div>
        </div>
        <p class="card-hook">${esc(hook)}</p>
      </article>`;
    })
    .join("");

  $$(".btn-gen-paper").forEach((btn) => {
    btn.onclick = () => triggerWriteWorkflow(btn.dataset.aid, btn);
  });
  $$(".btn-open-art").forEach((btn) => {
    btn.onclick = () => {
      state.activeSlug = btn.dataset.slug;
      switchTab("studio");
    };
  });
}

// ---------------- Tab 2: 内置墨滴排版与公众号一键复制工作台 ----------------
function styleHtmlForWeChat(rawHtml, themeKey) {
  const t = WECHAT_THEMES[themeKey] || WECHAT_THEMES.lanqing;
  const baseHref = window.location.href;

  const wrapper = document.createElement("div");
  wrapper.innerHTML = rawHtml;

  wrapper.querySelectorAll("h1, h2").forEach((el) => {
    el.setAttribute(
      "style",
      `margin: 32px 0 15px; padding-left: 12px; border-left: 4px solid ${t.primary}; font-size: 18.5px; font-weight: 700; color: ${t.primary}; line-height: 1.5;`
    );
  });
  wrapper.querySelectorAll("h3").forEach((el) => {
    el.setAttribute(
      "style",
      `margin: 22px 0 10px; font-size: 16.5px; font-weight: 700; color: ${t.secondary}; line-height: 1.5;`
    );
  });
  wrapper.querySelectorAll("p").forEach((el) => {
    el.setAttribute(
      "style",
      "margin: 14px 0; font-size: 15.5px; line-height: 1.85; color: #2b2b2b; letter-spacing: 0.3px;"
    );
  });
  wrapper.querySelectorAll("strong").forEach((el) => {
    el.setAttribute("style", `color: ${t.primary}; font-weight: 700;`);
  });
  wrapper.querySelectorAll("code").forEach((el) => {
    el.setAttribute(
      "style",
      `padding: 2px 6px; margin: 0 2px; background: ${t.codeBg}; color: ${t.primary}; border-radius: 4px; font-size: 13.8px; font-family: Menlo, Monaco, Consolas, monospace;`
    );
  });
  wrapper.querySelectorAll("blockquote").forEach((el) => {
    el.setAttribute(
      "style",
      `margin: 18px 0; padding: 13px 16px; background: ${t.quoteBg}; border-left: 4px solid ${t.quoteBorder}; border-radius: 5px; color: #334155; font-size: 14.5px; line-height: 1.75;`
    );
    el.querySelectorAll("p").forEach((p) => {
      p.setAttribute("style", "margin: 6px 0; font-size: 14.5px; line-height: 1.75; color: #334155;");
    });
  });
  wrapper.querySelectorAll("ul, ol").forEach((el) => {
    el.setAttribute("style", "margin: 12px 0 16px; padding-left: 22px; color: #2b2b2b; font-size: 15.5px; line-height: 1.8;");
  });
  wrapper.querySelectorAll("li").forEach((el) => {
    el.setAttribute("style", "margin: 6px 0; line-height: 1.8;");
  });
  wrapper.querySelectorAll("hr").forEach((el) => {
    el.setAttribute("style", `border: none; border-top: 1px dashed ${t.hrColor}; margin: 26px 0;`);
  });
  // 核心：把所有配图转为当前 GitHub Pages 站点的绝对 HTTPS 地址，粘贴进微信公众号后台时微信服务器会自动抓取转存！
  wrapper.querySelectorAll("img").forEach((img) => {
    const rawSrc = img.getAttribute("src") || "";
    if (rawSrc && !rawSrc.startsWith("http") && !rawSrc.startsWith("data:")) {
      img.setAttribute("src", new URL(rawSrc, baseHref).href);
    }
    img.setAttribute("style", "display: block; max-width: 100%; height: auto; margin: 18px auto; border-radius: 6px;");
  });

  return wrapper.innerHTML;
}

function parseMarkdown(md) {
  if (window.marked && typeof window.marked.parse === "function") {
    return window.marked.parse(md, { breaks: false, gfm: true });
  }
  // 极简离线降级解析
  return md
    .replace(/^### (.+)$/gm, "<h3>$1</h3>")
    .replace(/^## (.+)$/gm, "<h2>$1</h2>")
    .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2" />')
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .split(/\n{2,}/)
    .map((blk) => (blk.startsWith("<h") || blk.startsWith("<img") ? blk : `<p>${blk}</p>`))
    .join("\n");
}

function getActiveArticle() {
  const arts = state.data?.articles || [];
  if (!arts.length) return null;
  return arts.find((a) => a.slug === state.activeSlug) || arts[0];
}

function renderWeChatPreview(mdText) {
  const html = parseMarkdown(mdText || "");
  $("#wechat-render-root").innerHTML = styleHtmlForWeChat(html, state.theme);
  const count = (mdText || "").replace(/\s+/g, "").length;
  $("#studio-word-count").textContent = `约 ${count} 字 · 当前主题：${WECHAT_THEMES[state.theme]?.name || "兰青"}`;
}

function renderStudio() {
  const arts = state.data?.articles || [];
  $("#studio-empty").classList.toggle("hidden", arts.length > 0);
  $("#studio-workspace").classList.toggle("hidden", arts.length === 0);
  if (!arts.length) return;

  const current = getActiveArticle();
  state.activeSlug = current.slug;

  $("#article-list").innerHTML = arts
    .map(
      (a) => `
      <button class="art-nav-item ${a.slug === current.slug ? "active" : ""}" data-slug="${esc(a.slug)}">
        <div class="art-nav-title">${esc(a.title)}</div>
        <div class="art-nav-meta">${esc(a.date)} · arXiv:${esc(a.arxiv_id)}</div>
      </button>`
    )
    .join("");

  $$("#article-list .art-nav-item").forEach((b) => {
    b.onclick = () => {
      state.activeSlug = b.dataset.slug;
      renderStudio();
    };
  });

  $("#studio-title-input").value = current.title || "";
  $("#studio-digest-input").value = current.digest || "";
  $("#studio-url-input").value = current.orig_url || "";

  const alts = current.alt_titles || [];
  const altBar = $("#alt-titles-bar");
  if (alts.length) {
    altBar.classList.remove("hidden");
    altBar.innerHTML = `<span style="font-size:12px;color:var(--muted);">点击切换备选标题：</span>` +
      alts.map((t) => `<button class="alt-pill" type="button">${esc(t)}</button>`).join("");
    $$("#alt-titles-bar .alt-pill").forEach((pill) => {
      pill.onclick = () => { $("#studio-title-input").value = pill.textContent; };
    });
  } else {
    altBar.classList.add("hidden");
  }

  // 渲染 2.35:1 封面下载区
  const covers = current.covers || [];
  $("#covers-strip").innerHTML = covers
    .map(
      (c) => `
      <div class="cover-box">
        <img src="${esc(c.url)}" alt="${esc(c.label)}" loading="lazy">
        <div class="cover-bar">
          <span>🖼️ ${esc(c.label)}</span>
          <a class="btn-primary btn-sm" href="${esc(c.url)}" download="${esc(c.filename)}">⬇ 下载封面图</a>
        </div>
      </div>`
    )
    .join("");

  const savedDraft = localStorage.getItem(DRAFT_EDIT_PREFIX + current.slug);
  const mdToUse = savedDraft !== null ? savedDraft : current.body_md;
  $("#md-textarea").value = mdToUse;
  renderWeChatPreview(mdToUse);
}

// ---------------- Tab 3: 账号素材与文风配置 ----------------
function renderAssets() {
  const avatars = state.data?.avatars || [];
  $("#avatars-grid").innerHTML = avatars
    .map(
      (av) => `
      <div class="avatar-card">
        <img src="${esc(av.url)}" alt="${esc(av.label)}">
        <div style="font-weight:600; margin:10px 0 8px;">${esc(av.label)}</div>
        <a class="btn-outline btn-sm" href="${esc(av.url)}" download="${esc(av.filename)}">⬇ 下载高清头像</a>
      </div>`
    )
    .join("");

  const welcomes = state.data?.welcome_templates || [];
  $("#welcome-grid").innerHTML = welcomes
    .map(
      (w, i) => `
      <div class="welcome-card">
        <div>
          <div style="font-weight:650;">${esc(w.title)}</div>
          <pre id="welcome-txt-${i}">${esc(w.text)}</pre>
        </div>
        <button class="btn-ghost btn-sm btn-copy-welcome" data-target="welcome-txt-${i}">📋 一键复制欢迎语</button>
      </div>`
    )
    .join("");

  $$(".btn-copy-welcome").forEach((btn) => {
    btn.onclick = () => {
      const txt = document.getElementById(btn.dataset.target).textContent;
      navigator.clipboard.writeText(txt).then(() => flashBtn(btn, "✅ 已复制"));
    };
  });

  const repo = state.data?.repo || "haofu794/daily-paper-wechat";
  $("#link-gh-actions").href = `https://github.com/${repo}/actions`;
  $("#link-gh-repo").href = `https://github.com/${repo}`;

  // 仅当主人连接了 GitHub Token 时，才从私有库实时拉取 writing_style.md（公开静态壳绝不泄漏 Prompt 源码）
  if (getToken()) {
    $("#prompt-textarea").placeholder = "正在从你的私有仓库加载 writing_style.md…";
    ghFetch("/contents/prompts/writing_style.md")
      .then((info) => {
        if (info?.content) {
          const decoded = decodeURIComponent(escape(atob(info.content.replace(/\s/g, ""))));
          $("#prompt-textarea").value = decoded;
        }
      })
      .catch(() => {
        $("#prompt-textarea").placeholder = "读取私有仓库 writing_style.md 失败，请检查左侧 GitHub Token 权限。";
      });
  } else {
    $("#prompt-textarea").value = "";
    $("#prompt-textarea").placeholder = "🔒 你的写作规范与去 AI 味秘籍保存在私有仓库中（对外不公开）。请在左侧「云端写稿联动」填入你的 GitHub Token 后即可在此查看与在线修改。";
  }
}

async function savePromptToGitHub(btn) {
  try {
    btn.disabled = true;
    const newContent = $("#prompt-textarea").value;
    const fileInfo = await ghFetch("/contents/prompts/writing_style.md");
    const b64 = btoa(unescape(encodeURIComponent(newContent)));
    await ghFetch("/contents/prompts/writing_style.md", {
      method: "PUT",
      body: JSON.stringify({
        message: "chore(prompt): update writing_style.md from web dashboard",
        content: b64,
        sha: fileInfo.sha,
      }),
    });
    state.data.writing_style_md = newContent;
    flashBtn(btn, "✅ 已同步保存至 GitHub！");
  } catch (e) {
    alert(e.message);
  } finally {
    btn.disabled = false;
  }
}

// ---------------- 初始化与事件绑定 ----------------
async function loadSiteData(silent = false) {
  try {
    const res = await fetch(`data.json?t=${Date.now()}`);
    state.data = await res.json();
    $("#paper-count").textContent = (state.data.papers || []).filter((p) => !p.published).length;
    $("#article-count").textContent = (state.data.articles || []).length;
    $("#meta").textContent = `更新于 ${state.data.updated_at || "-"}`;
    $("#run-status").classList.add("hidden");

    renderTagChips();
    if (state.tab === "radar") renderRadar();
    if (state.tab === "studio") renderStudio();
    if (state.tab === "assets") renderAssets();
  } catch (e) {
    if (!silent) $("#meta").textContent = "数据加载失败";
  }
}

function bindEvents() {
  $$("#tabs button").forEach((b) => {
    b.onclick = () => switchTab(b.dataset.tab);
  });

  // Token 管理
  const savedTok = getToken();
  if (savedTok) {
    $("#gh-token").value = savedTok;
    $("#token-state").textContent = "已连接";
    $("#token-state").classList.add("ok");
    $("#token-panel").open = false;
  }
  $("#btn-save-token").onclick = (e) => {
    const v = $("#gh-token").value.trim();
    setToken(v);
    $("#token-state").textContent = v ? "已连接" : "未连接";
    $("#token-state").classList.toggle("ok", Boolean(v));
    flashBtn(e.currentTarget, v ? "✅ 已保存" : "已清除");
  };
  $("#btn-refresh-daily").onclick = (e) => triggerDailyRefresh(e.currentTarget);

  // 搜索与过滤
  $("#q").oninput = (e) => {
    state.q = e.target.value;
    renderRadar();
  };
  $("#sort-select").onchange = (e) => {
    state.sort = e.target.value;
    renderRadar();
  };
  $("#only-top").onchange = (e) => {
    state.onlyTop = e.target.checked;
    renderRadar();
  };
  $("#hide-published").onchange = (e) => {
    state.hidePublished = e.target.checked;
    renderTagChips();
    renderRadar();
  };
  $("#btn-custom-gen").onclick = (e) => {
    const val = $("#custom-arxiv").value.trim();
    if (!val) {
      $("#custom-arxiv").focus();
      return;
    }
    triggerWriteWorkflow(val, e.currentTarget);
  };
  $("#btn-upload-pdf").onclick = () => $("#pdf-upload-input").click();
  $("#pdf-upload-input").onchange = (e) => {
    const file = e.target.files?.[0];
    if (file) uploadLocalPdfAndGenerate(file, $("#btn-upload-pdf"));
  };

  // Studio 主题与在线编辑
  $$("#theme-picker .theme-btn").forEach((btn) => {
    btn.onclick = () => {
      state.theme = btn.dataset.theme;
      $$("#theme-picker .theme-btn").forEach((b) => b.classList.toggle("active", b === btn));
      renderWeChatPreview($("#md-textarea").value);
    };
  });
  $("#toggle-editor").onchange = (e) => {
    state.showEditor = e.target.checked;
    $("#md-editor-pane").classList.toggle("hidden", !state.showEditor);
    $("#editor-preview-grid").className = state.showEditor ? "split-view" : "preview-only";
  };
  $("#md-textarea").oninput = (e) => {
    const art = getActiveArticle();
    if (art) localStorage.setItem(DRAFT_EDIT_PREFIX + art.slug, e.target.value);
    renderWeChatPreview(e.target.value);
  };
  $("#btn-reset-md").onclick = () => {
    const art = getActiveArticle();
    if (!art) return;
    localStorage.removeItem(DRAFT_EDIT_PREFIX + art.slug);
    $("#md-textarea").value = art.body_md;
    renderWeChatPreview(art.body_md);
  };
  $("#btn-copy-md").onclick = (e) => {
    navigator.clipboard.writeText($("#md-textarea").value).then(() => flashBtn(e.currentTarget, "✅ 已复制"));
  };

  // 一键复制标题/摘要/链接
  $$("[data-copy-input]").forEach((btn) => {
    btn.onclick = () => {
      const val = document.getElementById(btn.dataset.copyInput).value;
      navigator.clipboard.writeText(val).then(() => flashBtn(btn, "✅ 已复制"));
    };
  });

  // 核心：一键复制富文本排版到微信公众号剪贴板
  $("#btn-copy-rich").onclick = (e) => {
    const node = $("#wechat-render-root");
    const range = document.createRange();
    range.selectNodeContents(node);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    document.execCommand("copy");
    sel.removeAllRanges();
    flashBtn(e.currentTarget, "✅ 已复制全文与高清图！去公众号 Cmd+V 粘贴即可");
  };

  // 保存写作规范
  $("#btn-save-prompt").onclick = (e) => savePromptToGitHub(e.currentTarget);
}

bindEvents();
loadSiteData();
