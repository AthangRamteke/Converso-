// Converso landing page: agent console, chat, lead form + live workflow trace.
(function () {
  const $ = (s, root = document) => root.querySelector(s);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) =>
    String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  // ---------------- Nav ----------------
  const nav = $("#nav");
  const onScroll = () => nav.classList.toggle("scrolled", window.scrollY > 20);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  // ---------------- Meta (business name, courses, mode) ----------------
  fetch("/api/meta")
    .then((r) => r.json())
    .then((m) => {
      $("#biz-name").textContent = m.business;
      const sel = $("#f-interest");
      m.courses.forEach((c) => sel.insertAdjacentHTML("beforeend", `<option>${esc(c)}</option>`));
      $("#mode-label").textContent = m.llm_enabled ? "Online · Gemini" : "Online · offline-KB mode";
      renderCourses(m.course_details || [], m.policies || {});
    })
    .catch(() => {});

  // ---------------- Course cards ----------------
  const inr = (n) => "₹" + Number(n).toLocaleString("en-IN");

  function renderCourses(courses, policies) {
    const grid = $("#course-grid");
    if (!courses.length) return;
    if (policies.demo_class) $("#courses-note").textContent = policies.demo_class;

    // Flag the course whose batch starts first (the one purple accent in this section).
    const starts = courses.map((c) => Date.parse(c.next_batch));
    const soonest = starts.indexOf(Math.min(...starts.filter((t) => !isNaN(t))));

    grid.innerHTML = courses
      .map((c, i) => {
        const covers = c.covers.slice(0, 4).map((t) => `<span>${esc(t)}</span>`).join("");
        const more = c.covers.length > 4 ? `<span>+${c.covers.length - 4} more</span>` : "";
        return `<article class="course" data-reveal="up" style="--d:${i * 110}ms">
          <div class="course-top">
            <span class="course-idx">0${i + 1}</span>
            ${i === soonest ? '<span class="course-soon">● next to start</span>' : ""}
          </div>
          <h3>${esc(c.name)}</h3>
          <p class="course-level">${esc(c.level)}</p>
          <ul class="course-meta">
            <li><span>duration</span><span>${esc(c.duration)}</span></li>
            <li><span>mode</span><span>${esc(c.mode)}</span></li>
            <li><span>next batch</span><span>${esc(c.next_batch)}</span></li>
          </ul>
          <div class="course-covers">${covers}${more}</div>
          <div class="course-foot">
            <p class="course-fee">${inr(c.fee_inr)}<small>${c.fee_inr > 20000 ? "No-cost EMI · 3, 6 or 9 months" : "One-time fee"}</small></p>
            <div class="course-actions">
              <button class="btn btn-ghost" data-ask="${esc(c.name)}">Ask Converso</button>
              <button class="btn btn-primary" data-enquire="${esc(c.name)}">Enquire <span class="arrow">→</span></button>
            </div>
          </div>
        </article>`;
      })
      .join("");

    if (window.revealAdd) window.revealAdd([...grid.querySelectorAll("[data-reveal]")]);

    grid.addEventListener("click", (e) => {
      const ask = e.target.closest("[data-ask]");
      const enq = e.target.closest("[data-enquire]");
      if (ask) {
        document.getElementById("assistant").scrollIntoView({ behavior: "smooth" });
        send(`Tell me about the ${ask.dataset.ask} course — what will I learn and who is it for?`);
      } else if (enq) {
        $("#f-interest").value = enq.dataset.enquire;
        document.getElementById("enquire").scrollIntoView({ behavior: "smooth" });
        setTimeout(() => $("#f-name").focus({ preventScroll: true }), 600);
      }
    });
  }

  // ---------------- Agent console (illustrative loop) ----------------
  const script = [
    { c: "q", s: "›", h: "<b>visitor:</b> Is EMI available for Deep Learning?" },
    { c: "dim", s: "◇", t: "reading knowledge base · 4 courses · 6 policies" },
    { c: "ok", s: "✓", t: "answer drafted · ₹39,999 · no-cost EMI 3/6/9 mo" },
    { c: "q", s: "›", h: "<b>visitor:</b> Great — can someone call me?" },
    { c: "hl", s: "◆", t: "buying intent detected → offering callback" },
    { c: "ok", s: "✓", t: "lead #128 saved · source: chat" },
    { c: "hl", s: "◆", t: "AI score 86/100 → HOT" },
    { c: "ok", s: "✓", t: "admin alerted · personalised reply sent" },
    { c: "dim caret", s: "", t: "waiting for next visitor" },
  ];
  const consoleBody = $("#console-body");
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  async function runConsole() {
    for (;;) {
      consoleBody.innerHTML = "";
      for (const line of script) {
        const li = document.createElement("li");
        li.className = line.c;
        li.innerHTML = `<span class="sym">${line.s}</span><span>${line.h || esc(line.t)}</span>`;
        consoleBody.appendChild(li);
        await sleep(reduceMotion ? 0 : 950);
      }
      if (reduceMotion) return;
      await sleep(3800);
    }
  }
  setTimeout(runConsole, 900);

  // ---------------- Chat ----------------
  const log = $("#chat-log");
  const form = $("#chat-form");
  const input = $("#chat-text");
  const sendBtn = $(".send", form);
  let busy = false;

  const newId = () =>
    (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/-/g, "");
  let sessionId = localStorage.getItem("converso_session") || newId();
  localStorage.setItem("converso_session", sessionId);
  let chatted = false;

  // Minimal, safe markdown: escape first, then **bold**, bullet lists, paragraphs.
  function md(text) {
    const blocks = esc(text).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>").split(/\n{2,}/);
    return blocks
      .map((b) => {
        const lines = b.split("\n");
        if (lines.every((l) => /^\s*([-*•]|\d+\.)\s+/.test(l))) {
          return "<ul>" + lines.map((l) => `<li>${l.replace(/^\s*([-*•]|\d+\.)\s+/, "")}</li>`).join("") + "</ul>";
        }
        return `<p>${lines.join("<br>")}</p>`;
      })
      .join("");
  }

  function addMsg(role, text, meta) {
    const div = document.createElement("div");
    div.className = `msg msg-${role}`;
    div.innerHTML = role === "bot" ? md(text) : esc(text);
    if (meta) div.insertAdjacentHTML("beforeend", `<div class="msg-meta">${esc(meta)}</div>`);
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return div;
  }

  function addTyping() {
    const div = document.createElement("div");
    div.className = "msg msg-bot";
    div.innerHTML = '<span class="typing"><span></span><span></span><span></span></span>';
    div.style.padding = "0";
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
    return div;
  }

  function addIntentCard() {
    const div = document.createElement("div");
    div.className = "intent-card";
    div.innerHTML = `<p><small>◆ intent detected</small>Want a counsellor to reach out? It takes 20 seconds.</p>
      <a href="#enquire" class="btn btn-primary">Fill quick form <span class="arrow">→</span></a>`;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  function greet() {
    log.innerHTML = "";
    addMsg("bot", "Hi! I'm **Converso**. Ask me about courses, fees, batch dates, EMI or placements — I'll answer from the academy's own information.");
  }

  async function send(text) {
    text = text.trim();
    if (!text || busy) return;
    busy = true;
    sendBtn.disabled = true;
    addMsg("user", text);
    input.value = "";
    const typing = addTyping();
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ session_id: sessionId, message: text }),
      });
      const data = await res.json().catch(() => ({}));
      typing.remove();
      if (!res.ok) {
        addMsg("bot", data.detail && typeof data.detail === "string" ? data.detail : "Something went wrong. Please try again.");
      } else {
        addMsg("bot", data.reply, data.source === "fallback" ? "answered from knowledge base (offline mode)" : null);
        chatted = true;
        $("#attach-chat-wrap").hidden = false;
        if (data.lead_intent) addIntentCard();
      }
    } catch {
      typing.remove();
      addMsg("bot", "I couldn't reach the server. Check your connection and try again.");
    } finally {
      busy = false;
      sendBtn.disabled = false;
      input.focus();
    }
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    send(input.value);
  });
  document.querySelectorAll(".chip").forEach((chip) =>
    chip.addEventListener("click", () => {
      document.getElementById("assistant").scrollIntoView({ behavior: "smooth" });
      send(chip.dataset.q);
    })
  );
  $("#chat-reset").addEventListener("click", () => {
    sessionId = newId();
    localStorage.setItem("converso_session", sessionId);
    chatted = false;
    $("#attach-chat-wrap").hidden = true;
    greet();
  });
  greet();

  // ---------------- Lead form + live workflow trace ----------------
  const leadForm = $("#lead-form");
  const errBox = $("#form-error");
  const submitBtn = $("#lead-submit");
  const steps = [...document.querySelectorAll("#trace-steps li")];
  const state = $("#trace-state");
  const result = $("#trace-result");

  function resetTrace() {
    steps.forEach((li) => {
      li.className = "";
      $("small", li).textContent = "waiting…";
    });
    result.hidden = true;
    state.className = "trace-state mono";
    state.textContent = "idle";
  }

  function validate(f) {
    if (f.name.value.trim().length < 2) return "Please enter your full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.value.trim())) return "Please enter a valid email address.";
    return "";
  }

  leadForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = leadForm.elements;
    const problem = validate(f);
    errBox.textContent = problem;
    if (problem) return;

    resetTrace();
    submitBtn.disabled = true;
    state.className = "trace-state mono running";
    state.textContent = "running";
    steps[0].classList.add("active");
    if (window.innerWidth < 1000) $(".trace").scrollIntoView({ behavior: "smooth", block: "center" });

    const payload = {
      name: f.name.value.trim(),
      email: f.email.value.trim(),
      phone: f.phone.value.trim(),
      interest: f.interest.value,
      message: f.message.value.trim(),
      session_id: chatted && $("#attach-chat").checked ? sessionId : null,
    };

    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = Array.isArray(data.detail) ? data.detail.map((d) => d.msg).join("; ") : data.detail;
        throw new Error(msg || "Submission failed.");
      }

      // Replay the real pipeline result step by step.
      for (let i = 0; i < steps.length; i++) {
        const li = steps[i];
        const s = data.steps[i];
        li.className = "active";
        await sleep(reduceMotion ? 0 : 520);
        li.className = s ? s.status : "skipped";
        $("small", li).textContent = s ? s.detail : "—";
      }
      state.className = "trace-state mono done";
      state.textContent = "done";
      result.innerHTML = `<p class="muted">Lead #${data.lead_id} classified as</p>
        <p class="big"><span class="badge badge-${esc(data.temperature)}">${esc(data.temperature)}</span></p>
        <p class="muted">Open the <a href="/admin">admin dashboard</a> to see the AI summary and the reply it wrote.</p>`;
      result.hidden = false;
      leadForm.reset();
    } catch (err) {
      resetTrace();
      errBox.textContent = err.message || "Could not submit. Please try again.";
    } finally {
      submitBtn.disabled = false;
    }
  });
})();
