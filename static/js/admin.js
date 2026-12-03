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
  // Eye button: show or hide the password while typing.
  $("#pw-toggle").addEventListener("click", () => {
    const pw = $("#pw");
    const show = pw.type === "password";
    pw.type = show ? "text" : "password";
    $("#pw-toggle").setAttribute("aria-pressed", String(show));
    $("#pw-toggle").setAttribute("aria-label", show ? "Hide password" : "Show password");
    pw.focus();
  });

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
      await Promise.all([loadStats(), loadLeads(), loadChats(), loadActivity(), loadChart()]);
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
    $("#s-enrolled").textContent = s.enrolled_leads;
    const conv = s.total_leads ? Math.round((s.enrolled_leads / s.total_leads) * 100) : 0;
    $("#s-conversion").textContent = `${conv}% conversion · ${s.contacted_leads} contacted`;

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

  // ---------------- Leads table + filters ----------------
  const filters = { temp: "", stage: "" };
  const stageBadge = (s) => `<span class="stage stage-${esc(s)}">${esc(s)}</span>`;

  async function loadLeads() {
    leadsCache = await (await api("/api/admin/leads")).json();
    renderLeads();
  }

  function renderLeads() {
    const rows = leadsCache.filter(
      (l) => (!filters.temp || l.temperature === filters.temp) && (!filters.stage || l.stage === filters.stage)
    );
    const filtering = filters.temp || filters.stage;
    $("#filter-count").textContent = filtering ? `${rows.length} of ${leadsCache.length} leads` : `${leadsCache.length} leads`;
    $("#leads-empty").hidden = rows.length > 0;
    $("#leads-empty").textContent = leadsCache.length
      ? "No leads match these filters."
      : "No leads yet. Submit the enquiry form on the home page.";
    $("#leads-body").innerHTML = rows
      .map((l) => {
        const fresh = !firstLoad && !seenLeads.has(l.id);
        seenLeads.add(l.id);
        return `<tr data-id="${l.id}" class="${fresh ? "fresh" : ""}">
          <td><span class="lead-name">${esc(l.name)}</span><span class="lead-email">${esc(l.email)}</span></td>
          <td>${esc(l.interest || "—")}</td>
          <td><div class="score"><span class="score-num">${l.ai_score ?? "–"}</span>${
            l.temperature ? `<span class="badge badge-${esc(l.temperature)}">${esc(l.temperature)}</span>` : ""
          }</div></td>
          <td>${stageBadge(l.stage)}</td>
          <td><span class="src">${esc(l.source)}</span></td>
          <td><span class="when" title="${esc(fullDate(l.created_at))}">${ago(l.created_at)}</span></td>
        </tr>`;
      })
      .join("");
  }

  $("#temp-filter").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    filters.temp = b.dataset.temp;
    document.querySelectorAll("#temp-filter button").forEach((x) => x.classList.toggle("active", x === b));
    renderLeads();
  });
  $("#stage-filter").addEventListener("change", (e) => {
    filters.stage = e.target.value;
    renderLeads();
  });

  // ---------------- Chart: leads by course (plain HTML/CSS stacked bars) ----------------
  let lastChart = "";
  async function loadChart() {
    const data = await (await api("/api/admin/analytics/by-course")).json();
    const key = JSON.stringify(data);
    if (key === lastChart) return; // unchanged — don't replay the animation on every refresh
    lastChart = key;

    const chart = $("#chart");
    const max = Math.max(1, ...data.map((d) => d.total));
    if (!data.some((d) => d.total)) {
      chart.innerHTML = '<p class="chart-empty">No leads yet — bars appear as enquiries come in.</p>';
      return;
    }
    const pct = (n, of) => (of ? (n / of) * 100 : 0);
    chart.innerHTML = data
      .map(
        (d) => `<div class="chart-row" title="${d.hot} hot · ${d.warm} warm · ${d.cold} cold">
          <div class="chart-label"><b>${esc(d.course)}</b><span>${d.total}</span></div>
          <div class="bar-track">
            <div class="bar" style="width:${pct(d.total, max)}%">
              <i class="hot" style="width:${pct(d.hot, d.total)}%"></i>
              <i class="warm" style="width:${pct(d.warm, d.total)}%"></i>
              <i class="cold" style="width:${pct(d.cold, d.total)}%"></i>
            </div>
          </div>
        </div>`
      )
      .join("");
    // Next tick: add .drawn so each bar wipes in with a clip-path transition.
    setTimeout(() => chart.querySelectorAll(".bar").forEach((b) => b.classList.add("drawn")), 60);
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
    stage_changed: "stage updated",
    lead_deleted: "lead deleted",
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

  const STAGES = ["new", "contacted", "enrolled", "lost"];

  function leadDrawer(l) {
    return `
      <p class="mono muted">lead #${l.id} · ${esc(fullDate(l.created_at))}</p>
      <h2>${esc(l.name)}</h2>
      ${l.temperature ? `<span class="badge badge-${esc(l.temperature)}">${esc(l.temperature)} · ${l.ai_score}/100</span>` : ""}
      <h3>Pipeline stage</h3>
      <div class="stage-picker" data-lead="${l.id}">
        ${STAGES.map((s) => `<button data-stage="${s}" class="${l.stage === s ? "active" : ""}">${s[0].toUpperCase() + s.slice(1)}</button>`).join("")}
      </div>
      <p class="stage-hint">New → Contacted after the first call → Enrolled or Lost.</p>
      <h3>Contact</h3>
      <dl class="kv">
        <dt>Email</dt><dd><a href="mailto:${esc(l.email)}">${esc(l.email)}</a></dd>
        <dt>Phone</dt><dd>${esc(l.phone || "—")}</dd>
        <dt>Interest</dt><dd>${esc(l.interest || "—")}</dd>
        <dt>Source</dt><dd>${esc(l.source)}</dd>
        <dt>Automation</dt><dd>${esc(l.status)}</dd>
      </dl>
      <h3>Their message</h3>
      <p>${esc(l.message || "—")}</p>
      <h3>AI qualification</h3>
      <div class="ai-box"><span class="label">◆ summary for sales</span>${esc(l.ai_summary || "—")}</div>
      <h3>AI-written reply to the lead</h3>
      <div class="reply-box">${esc(l.ai_reply || "—")}</div>
      <div class="danger-zone">
        <button class="btn-danger" data-delete="${l.id}" data-name="${esc(l.name)}">Delete lead</button>
        <p>Permanently removes this lead and its activity entries.</p>
      </div>
    `;
  }

  // Delete from the drawer: confirm first, because this cannot be undone.
  $("#drawer-content").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-delete]");
    if (!btn) return;
    const id = Number(btn.dataset.delete);
    if (!confirm(`Delete lead #${id} (${btn.dataset.name})?\n\nThis permanently removes it and cannot be undone.`)) return;
    btn.disabled = true;
    btn.textContent = "Deleting…";
    try {
      await api(`/api/admin/leads/${id}`, { method: "DELETE" });
      leadsCache = leadsCache.filter((l) => l.id !== id);
      closeDrawer();
      renderLeads();
      loadStats();
      loadActivity();
      loadChart();
    } catch (err) {
      console.error(err);
      btn.disabled = false;
      btn.textContent = "Delete failed — try again";
    }
  });

  $("#leads-body").addEventListener("click", (e) => {
    const row = e.target.closest("tr");
    if (!row) return;
    const l = leadsCache.find((x) => x.id === Number(row.dataset.id));
    if (l) openDrawer(leadDrawer(l));
  });

  // Stage change from the drawer: PATCH, then refresh everything that depends on it.
  $("#drawer-content").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-stage]");
    if (!btn || btn.classList.contains("active")) return;
    const picker = btn.closest(".stage-picker");
    const id = Number(picker.dataset.lead);
    picker.querySelectorAll("button").forEach((b) => (b.disabled = true));
    try {
      const res = await api(`/api/admin/leads/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ stage: btn.dataset.stage }),
      });
      const updated = await res.json();
      leadsCache = leadsCache.map((l) => (l.id === id ? updated : l));
      picker.querySelectorAll("button").forEach((b) => b.classList.toggle("active", b === btn));
      renderLeads();
      loadStats();
      loadActivity();
    } catch (err) {
      console.error(err);
    } finally {
      picker.querySelectorAll("button").forEach((b) => (b.disabled = false));
    }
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
