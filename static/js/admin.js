// Converso admin dashboard.
(function () {
  const $ = (s, root = document) => root.querySelector(s);
  const esc = (s) =>
    String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const KEY = "converso_admin_key";
  let key = sessionStorage.getItem(KEY) || "";
  let timer = null;
  let leadsCache = [];
  const seenLeads = new Set();
  const seenActivity = new Set();
  let firstLoad = true;

  // ---------------- API helper ----------------
  async function api(path, opts = {}) {
    const res = await fetch(path, { ...opts, headers: { ...(opts.headers || {}), "X-Admin-Key": key } });
    if (res.status === 401) {
      logout();
      throw new Error("unauthorised");
    }
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res;
  }

  // ---------------- Time formatting ----------------
  function ago(iso) {
    const d = new Date(iso.endsWith("Z") || /[+-]\d\d:\d\d$/.test(iso) ? iso : iso + "Z");
    const s = Math.max(0, (Date.now() - d.getTime()) / 1000);
    if (s < 60) return "just now";
    if (s < 3600) return `${Math.floor(s / 60)}m ago`;
    if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
    return d.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  }
  const fullDate = (iso) => new Date(iso.endsWith("Z") || /[+-]\d\d:\d\d$/.test(iso) ? iso : iso + "Z").toLocaleString();

  // ---------------- Login / logout ----------------
  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    key = $("#pw").value;
    $("#login-error").textContent = "";
    try {
      const res = await fetch("/api/admin/login", { method: "POST", headers: { "X-Admin-Key": key } });
      if (!res.ok) throw new Error();
      sessionStorage.setItem(KEY, key);
      const login = $("#login");
      login.classList.add("leaving");
      setTimeout(showDash, 650);
    } catch {
      $("#login-error").textContent = "That password didn't work.";
    }
  });

  function showDash() {
    $("#login").hidden = true;
    $("#dash").hidden = false;
    if (window.revealCheck) window.revealCheck();
    moveInk();
    loadAll();
    timer = setInterval(loadAll, 10000);
  }

  function logout() {
    sessionStorage.removeItem(KEY);
    key = "";
    clearInterval(timer);
    $("#dash").hidden = true;
    const login = $("#login");
    login.hidden = false;
    login.classList.remove("leaving");
  }
  $("#btn-logout").addEventListener("click", logout);
  $("#btn-refresh").addEventListener("click", loadAll);

  // ---------------- CSV export (needs the auth header, so fetch + blob) ----------------
  $("#btn-csv").addEventListener("click", async () => {
    const res = await api("/api/admin/leads.csv");
    const url = URL.createObjectURL(await res.blob());
    const a = Object.assign(document.createElement("a"), { href: url, download: "converso_leads.csv" });
    a.click();
    URL.revokeObjectURL(url);
  });

  // ---------------- Tabs ----------------
  function moveInk() {
    const active = $(".tab.active");
    const ink = $("#tab-ink");
    ink.style.left = active.offsetLeft + "px";
    ink.style.width = active.offsetWidth + "px";
  }
  document.querySelectorAll(".tab").forEach((t) =>
    t.addEventListener("click", () => {
      document.querySelectorAll(".tab").forEach((x) => x.classList.toggle("active", x === t));
      document.querySelectorAll(".tab-body").forEach((b) => (b.hidden = b.dataset.body !== t.dataset.tab));
      moveInk();
    })
  );
  window.addEventListener("resize", moveInk);

  // ---------------- Loading ----------------
  async function loadAll() {
    try {
      await Promise.all([loadStats(), loadLeads(), loadChats(), loadActivity()]);
      firstLoad = false;
    } catch (e) {
      if (e.message !== "unauthorised") console.error(e);
    }
  }

  async function loadStats() {
    const s = await (await api("/api/admin/stats")).json();
    $("#s-total").textContent = s.total_leads;
    $("#s-hot").textContent = s.hot_leads;
    $("#s-chats").textContent = s.chat_sessions;
    $("#s-msgs").textContent = `${s.chat_messages} messages`;
    $("#s-emails").textContent = s.emails_sent;

    const total = s.total_leads || 1;
    const bar = $("#temp-bar");
    $(".hot", bar).style.width = (s.hot_leads / total) * 100 + "%";
    $(".warm", bar).style.width = (s.warm_leads / total) * 100 + "%";
    $(".cold", bar).style.width = (s.cold_leads / total) * 100 + "%";
    $("#temp-legend").textContent = `${s.hot_leads} hot · ${s.warm_leads} warm · ${s.cold_leads} cold`;

    $("#status-chips").innerHTML =
      `<span class="status-chip ${s.llm_enabled ? "" : "off"}">LLM: ${s.llm_enabled ? "gemini" : "offline fallback"}</span>` +
      `<span class="status-chip ${s.email_provider === "none" ? "off" : ""}">email: ${esc(s.email_provider)}</span>` +
      `<span class="status-chip ${s.database.includes("temporary") ? "off" : ""}">db: ${esc(s.database)}</span>`;
  }

  async function loadLeads() {
    leadsCache = await (await api("/api/admin/leads")).json();
    $("#leads-empty").hidden = leadsCache.length > 0;
    $("#leads-body").innerHTML = leadsCache
      .map((l) => {
        const fresh = !firstLoad && !seenLeads.has(l.id);
        seenLeads.add(l.id);
        return `<tr data-id="${l.id}" class="${fresh ? "fresh" : ""}">
          <td><span class="lead-name">${esc(l.name)}</span><span class="lead-email">${esc(l.email)}</span></td>
          <td>${esc(l.interest || "—")}</td>
          <td><div class="score"><span class="score-num">${l.ai_score ?? "–"}</span>${
            l.temperature ? `<span class="badge badge-${esc(l.temperature)}">${esc(l.temperature)}</span>` : ""
          }</div></td>
          <td><span class="src">${esc(l.source)}</span></td>
          <td><span class="when" title="${esc(fullDate(l.created_at))}">${ago(l.created_at)}</span></td>
        </tr>`;
      })
      .join("");
  }

  async function loadChats() {
    const chats = await (await api("/api/admin/chats")).json();
    $("#chats-empty").hidden = chats.length > 0;
    $("#chat-list").innerHTML = chats
      .map(
        (c) => `<li data-session="${esc(c.session_id)}">
          <span class="q">“${esc(c.first_question)}”</span>
          <span class="meta">${c.messages} messages · ${ago(c.last_at)} · ${esc(c.session_id.slice(0, 8))}</span>
        </li>`
      )
      .join("");
  }

  const KIND_LABEL = {
    chat_started: "chat started",
    lead_intent: "intent detected",
    lead_created: "lead saved",
    lead_scored: "AI qualification",
    email_admin: "admin alert",
    email_lead: "reply to lead",
    lead_processed: "workflow complete",
  };

  async function loadActivity() {
    const items = await (await api("/api/admin/activity")).json();
    $("#feed").innerHTML = items.length
      ? items
          .map((a) => {
            const fresh = !firstLoad && !seenActivity.has(a.id);
            seenActivity.add(a.id);
            const dot = a.kind === "lead_intent" ? "intent" : a.status;
            return `<li class="${fresh ? "fresh" : ""}">
              <span class="dotc ${esc(dot)}"></span>
              <div><span class="kind">${esc(KIND_LABEL[a.kind] || a.kind)} · ${ago(a.created_at)}</span>
              <p class="detail">${esc(a.detail)}</p></div>
            </li>`;
          })
          .join("")
      : '<li><span></span><p class="detail muted">Nothing yet — activity appears as visitors chat and submit leads.</p></li>';
  }

  // ---------------- Drawer ----------------
  const drawer = $("#drawer");
  const scrim = $("#scrim");
  function openDrawer(html) {
    $("#drawer-content").innerHTML = html;
    scrim.hidden = false;
    drawer.classList.add("open");
    drawer.setAttribute("aria-hidden", "false");
  }
  function closeDrawer() {
    drawer.classList.remove("open");
    drawer.setAttribute("aria-hidden", "true");
    scrim.hidden = true;
  }
  $("#drawer-close").addEventListener("click", closeDrawer);
  scrim.addEventListener("click", closeDrawer);
  document.addEventListener("keydown", (e) => e.key === "Escape" && closeDrawer());

  $("#leads-body").addEventListener("click", (e) => {
    const row = e.target.closest("tr");
    if (!row) return;
    const l = leadsCache.find((x) => x.id === Number(row.dataset.id));
    if (!l) return;
    openDrawer(`
      <p class="mono muted">lead #${l.id} · ${esc(fullDate(l.created_at))}</p>
      <h2>${esc(l.name)}</h2>
      ${l.temperature ? `<span class="badge badge-${esc(l.temperature)}">${esc(l.temperature)} · ${l.ai_score}/100</span>` : ""}
      <h3>Contact</h3>
      <dl class="kv">
        <dt>Email</dt><dd><a href="mailto:${esc(l.email)}">${esc(l.email)}</a></dd>
        <dt>Phone</dt><dd>${esc(l.phone || "—")}</dd>
        <dt>Interest</dt><dd>${esc(l.interest || "—")}</dd>
        <dt>Source</dt><dd>${esc(l.source)}</dd>
        <dt>Status</dt><dd>${esc(l.status)}</dd>
      </dl>
      <h3>Their message</h3>
      <p>${esc(l.message || "—")}</p>
      <h3>AI qualification</h3>
      <div class="ai-box"><span class="label">◆ summary for sales</span>${esc(l.ai_summary || "—")}</div>
      <h3>Reply sent to lead</h3>
      <div class="reply-box">${esc(l.ai_reply || "—")}</div>
    `);
  });

  $("#chat-list").addEventListener("click", async (e) => {
    const li = e.target.closest("li[data-session]");
    if (!li) return;
    const sid = li.dataset.session;
    const msgs = await (await api(`/api/admin/chats/${encodeURIComponent(sid)}`)).json();
    openDrawer(`
      <p class="mono muted">session ${esc(sid.slice(0, 12))}…</p>
      <h2>Chat transcript</h2>
      <h3>${msgs.length} messages</h3>
      <div class="transcript">${msgs.map((m) => `<div class="t ${esc(m.role)}">${esc(m.content)}</div>`).join("")}</div>
    `);
  });

  // ---------------- Boot ----------------
  if (key) {
    fetch("/api/admin/login", { method: "POST", headers: { "X-Admin-Key": key } }).then((r) =>
      r.ok ? showDash() : logout()
    );
  }
})();
