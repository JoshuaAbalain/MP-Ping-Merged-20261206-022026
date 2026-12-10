/* M.P. PING — app logic. Data is stored in IndexedDB. */
const $ = s => document.querySelector(s), pad = n => String(n).padStart(2, "0");
const peso = n => "₱" + Math.round(n).toLocaleString("en-PH");
const MO = ["January","February","March","April","May","June","July","August","September","October","November","December"];
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const ymd = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const mk = d => `${d.getFullYear()}-${pad(d.getMonth()+1)}`;
const fmtD = d => `${pad(d.getMonth()+1)}/${pad(d.getDate())}/${d.getFullYear()}`;
const ic = (name, cls = "") => `<img class="${cls}" src="assets/icons/${name}.svg" alt="">`;
const NOW = new Date(), KEY = "mpping-v2";
const initials = n => n.split(" ").filter(Boolean).slice(0,2).map(w => w[0]).join("").toUpperCase();
const hue = n => [...n].reduce((a, c) => a + c.charCodeAt(0), 0) % 360;
const avatar = n => `<span class="av" style="--h:${hue(n)}">${esc(initials(n))}</span>`;

const chip = k => {
  const m = {"Past Due": ["late", "Past due"], "Due Today": ["soon", "Due today"], "Due Tomorrow": ["soon", "Tomorrow"], "Paid": ["paid", "Paid"]}[k];
  return m ? `<span class="chip ${m[0]}">${m[1]}</span>` : "";
};

let S = {clients: [], payments: [], notes: []};   // app state
let hist = ymd(NOW);

async function init() {
  await DB.open();


  const old = localStorage.getItem("mpping-v2");
  if (old && !(await DB.all("clients")).length) {
    const o = JSON.parse(old);
    for (const c of o.clients)  await DB.add("clients", c);      /* ID and ignore errors if the client already exists */
    for (const p of o.payments) await DB.add("payments", p).catch(() => {});
  }
  localStorage.removeItem("mpping-v2");

  S.clients  = await DB.all("clients");
  S.payments = await DB.all("payments");
  indexPayments();
  S.notes = await DB.all("notes");

  hist = ymd(new Date(S.payments.reduce((m, p) => Math.max(m, p.ts), NOW.getTime())));
}
const reload = async () => {
  S.clients = await DB.all("clients");
  S.payments = await DB.all("payments");
   indexPayments();
  S.notes = await DB.all("notes");
};

let payIdx = new Map();   // "clientId_YYYY-MM" → payment, rebuilt whenever payments load
const indexPayments = () => { payIdx = new Map(S.payments.map(p => [p.cid + "_" + p.mk, p])); };
const isPaid = (c, d) => payIdx.has(c.id + "_" + mk(d));
const payOf  = (c, d) => payIdx.get(c.id + "_" + mk(d));
const dueOf = (c, d) => {
  const due = new Date(d.getFullYear(), d.getMonth(), Math.min(c.day, new Date(d.getFullYear(), d.getMonth()+1, 0).getDate()));
  const created = new Date(c.created);
  if (mk(d) === mk(created) && ymd(due) < ymd(created)) {
    return new Date(created.getFullYear(), created.getMonth(), created.getDate());
  }
  return due;
};
const dd = (a, b) => Math.round((new Date(a.getFullYear(),a.getMonth(),a.getDate()) - new Date(b.getFullYear(),b.getMonth(),b.getDate())) / 864e5);

/* every unpaid bill whose due date has passed, across all months since the client was added */
function overdueList() {
  const out = [];
  S.clients.forEach(c => {
    const cr = new Date(c.created);
    for (let d = new Date(cr.getFullYear(), cr.getMonth(), 1); d <= NOW; d = new Date(d.getFullYear(), d.getMonth()+1, 1)) {
      const due = dueOf(c, d);
      if (dd(due, NOW) < 0 && !isPaid(c, d)) out.push({c, d: new Date(d), due, late: dd(NOW, due)});
    }
  });
  return out.sort((a, b) => b.late - a.late);
}

//Error handling for payment dialog. Returns an error message if the payment is invalid, or an empty string if valid.

const MAX_AHEAD = 12
function payProblem(c, d) {
  if (mk(d) < mk(new Date(c.created))) return "This month is before the client was added.";
  const ahead = (d.getFullYear() - NOW.getFullYear()) * 12 + d.getMonth() - NOW.getMonth();
if (ahead > MAX_AHEAD) return `You can only record payments up to ${MAX_AHEAD} months ahead.`;
  const p = payOf(c, d);
  if (p) return `Already paid for ${MO[d.getMonth()]} ${d.getFullYear()} on ${fmtD(new Date(p.ts))} (${p.m.replace(" Payment", "")}).`;
  return "";
}

/* ---------- state ---------- */
let tab = "home", view = new Date(NOW.getFullYear(), NOW.getMonth(), 1), q = "", sort = {k:"name", d:1};
let sortOpen = false, calOpen = false, edit = false, year = NOW.getFullYear();
function toast(m) { const t = $("#toast"); t.textContent = m; t.classList.add("show"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("show"), Math.max(1900, m.length * 50)); }

/* ---------- views ---------- */

function home() {
  const live = S.clients.filter(c => mk(view) >= mk(new Date(c.created)));
  const tot = live.reduce((a,c) => a + c.amt, 0), col = live.filter(c => isPaid(c, view)).reduce((a,c) => a + c.amt, 0);
  const pct = tot ? Math.round(col / tot * 100) : 0, cur = mk(view) === mk(NOW);
  const g = {"Past Due":[], "Due Today":[], "Due Tomorrow":[], "Upcoming":[], "Paid":[]};
  live.forEach(c => { if (isPaid(c, view)) return g.Paid.push(c); const x = dd(dueOf(c, view), NOW); g[x < 0 ? "Past Due" : x === 0 ? "Due Today" : x === 1 ? "Due Tomorrow" : "Upcoming"].push(c); });
  Object.values(g).forEach(a => a.sort((a, b) => dueOf(a, view) - dueOf(b, view)));
  const row = (c, k) => `<div class="item ${k === "Past Due" ? "past" : ""}"><button class="chk ${isPaid(c, view) ? "on" : ""}" data-pay="${c.id}" aria-label="Pay: ${esc(c.name)}">${ic("check")}</button>
    ${avatar(c.name)}
    <div class="info"><div class="name">${esc(c.name)}</div><div class="addr">${esc(c.addr)}</div></div>
    <div class="side"><div class="amt">${peso(c.amt)}</div><div class="due">${MO[view.getMonth()].slice(0,3)} ${dueOf(c, view).getDate()}</div></div></div>`;
  let cal = "";
  if (calOpen) {
    const n = new Date(view.getFullYear(), view.getMonth()+1, 0).getDate();
    cal = '<div class="cal">' + "SuMoTuWeThFrSa".match(/../g).map(x => `<b>${x}</b>`).join("") + "<span></span>".repeat(view.getDay());
    for (let i = 1; i <= n; i++) {
      const dt = new Date(view.getFullYear(), view.getMonth(), i), has = live.some(c => dueOf(c, view).getDate() === i && !isPaid(c, view));
      cal += `<span class="${dt.getDay() === 0 ? "sun" : ""} ${ymd(dt) === ymd(NOW) ? "today" : ""} ${has ? "has" : ""}">${i}</span>`;
    }
    cal += "</div>";
  }
  return `<div class="month"><button class="arrow" data-m="-1" aria-label="Previous month">${ic("prev")}</button>
    <div><h2>${MO[view.getMonth()]}<button class="calbtn" id="calb" aria-label="Show calendar">${ic("cal")}</button></h2><br><small>${view.getFullYear()}</small></div>
    <button class="arrow" data-m="1" aria-label="Next month">${ic("next")}</button>${cal}</div>
  <div class="stats">
    <div class="stat"><div class="lab">${ic("user")}Due Today</div><div class="val">${cur ? live.filter(c => !isPaid(c, view) && dd(dueOf(c, view), NOW) === 0).length : 0}</div></div>
    <div class="stat"><div class="lab">${ic("user")}Paid</div><div class="val">${live.filter(c => isPaid(c, view)).length}/${live.length}</div></div>
    <div class="stat out"><div class="lab"><span class="badge" style="background:var(--orange)">!</span>Outstanding</div><div class="row"><div class="val" style="font-size:1.2rem">${peso(tot - col)}</div><div class="ring" style="--p:${pct}"><span>${pct}%</span></div></div></div>
    <div class="stat col"><div class="lab"><span class="badge" style="background:var(--teal);color:#02121a">✓</span>Collected</div><div class="val teal">${peso(col)}</div></div>
  </div><div class="list">` + (live.length ? Object.entries(g).filter(e => e[1].length).map(([k, a]) => `<div class="sec">${k}</div>` + a.map(c => row(c, k)).join("")).join("") : '<div class="empty">No clients yet. Add one in the Clients tab.</div>') + "</div>";
}

function clients() {
  const t = q.toLowerCase(), L = S.clients.filter(c => (c.name + c.addr + c.phone).toLowerCase().includes(t));
  const val = {name: c => c.name.toLowerCase(), date: c => c.day, address: c => c.addr.toLowerCase()}[sort.k];
  L.sort((a, b) => (val(a) > val(b) ? 1 : val(a) < val(b) ? -1 : 0) * sort.d);
  const sr = (k, l) => `<div class="sr ${sort.k === k ? "on" : ""}">${l}<span class="ar">
    <button class="${sort.k === k && sort.d === 1 ? "on" : ""}" data-s="${k}|1" aria-label="${l} ascending">↑</button>
    <button class="${sort.k === k && sort.d === -1 ? "on" : ""}" data-s="${k}|-1" aria-label="${l} descending">↓</button></span></div>`;
  return `<div class="tools"><div class="search"><input id="q" type="search" placeholder="Search here" value="${esc(q)}" aria-label="Search clients">${ic("search")}</div>
    <button class="sortbtn" id="sb" aria-expanded="${sortOpen}">Sort By: ▾</button>
    <button class="iconbtn" id="eb" aria-pressed="${edit}" aria-label="Edit mode">${ic(edit ? "edit-active" : "edit")}</button></div>
  ${sortOpen ? `<div class="sortp"><h4>SORT BY:</h4>${sr("name","NAME")}${sr("date","DATE")}${sr("address","ADDRESS")}</div>` : ""}<div class="list">` +
  (L.length ? L.map(c => `<div class="item">${edit ? "" : `<button class="chk ${isPaid(c, NOW) ? "on" : ""}" data-pay="${c.id}" data-now="1" aria-label="Pay: ${esc(c.name)}">${ic("check")}</button>`}
    <div class="info"><div class="name">${esc(c.name)}</div><div class="addr">${esc(c.addr)}</div><div class="contact">Contact #: ${esc(c.phone)}</div></div>
    ${edit ? `<div class="acts"><button class="rnd" data-ed="${c.id}" aria-label="Edit ${esc(c.name)}">${ic("pen")}</button><button class="rnd red" data-del="${c.id}" aria-label="Delete ${esc(c.name)}">${ic("bin")}</button></div>`
    : `<div class="side"><div class="due">Due: ${MO[NOW.getMonth()]} ${dueOf(c, NOW).getDate()}</div><div class="amt">${peso(c.amt)}</div></div>`}</div>`).join("") : '<div class="empty">No clients found. Add one with the + button.</div>') + "</div>";
}

function history() {
  const L = S.payments.filter(p => ymd(new Date(p.ts)) === hist).sort((a, b) => b.ts - a.ts), sum = L.reduce((a, p) => a + p.amt, 0);
  const f = ts => { const d = new Date(ts), h = d.getHours() % 12 || 12; return `${fmtD(d)} ${h}:${pad(d.getMinutes())} ${d.getHours() < 12 ? "A.M." : "P.M."}`; };
  return `<div class="date">${ic("cal-teal")}<input type="date" id="hd" value="${hist}" aria-label="Select date"><span style="margin-left:auto;color:var(--teal)">${peso(sum)}</span></div><div class="list">` +
  (L.length ? L.map(p => `<div class="pay"><div><div class="m">${esc(p.m)}</div><div class="who">${esc(p.who)}</div><div class="t">${f(p.ts)}</div></div><div class="a">+ ${peso(p.amt)}</div></div>`).join("") : '<div class="empty">No payments recorded on this date.</div>') + "</div>";
}

let noteQuery = "";

function notes() {
    const search = (noteQuery || "").toLowerCase();

    const list = S.notes
        .filter(n =>
            n.title.toLowerCase().includes(search) ||
            n.content.toLowerCase().includes(search)
        )
        .sort((a, b) =>
            Number(b.pinned) - Number(a.pinned) ||
            b.updatedAt - a.updatedAt
        );

    return `
        <div class="notes-header">
            <div>
                <h2>My Notes</h2>
                <p>Keep important information organized.</p>
            </div>
        </div>

        <div class="notes-search">
            <input
                type="search"
                id="noteSearch"
                placeholder="Search notes..."
                value="${esc(noteQuery)}"
            >
        </div>

        <div class="notes-count">
            ${list.length} ${list.length === 1 ? "note" : "notes"}
        </div>

        <div class="notes-list">
            ${
                list.length
                ? list.map(n => `
                    <div class="note-card">
                        <div class="note-top">
                            <h3>${esc(n.title)}</h3>
                            ${n.pinned ? '<span class="pin-label">📌 Pinned</span>' : ''}
                        </div>

                        <p>${esc(n.content).replace(/\n/g, "<br>")}</p>

                        <div class="note-footer">
                            <small>
                                ${new Date(n.updatedAt).toLocaleDateString()}
                            </small>

                            <div class="note-actions">
                                <button data-pin="${n.id}" aria-label="Pin note">
                                    ${n.pinned ? "Unpin" : "Pin"}
                                </button>

                                <button data-note-edit="${n.id}">
                                    Edit
                                </button>

                                <button data-note-delete="${n.id}">
                                    Delete
                                </button>
                            </div>
                        </div>
                    </div>
                `).join("")
                : '<div class="empty">No notes found. Create your first note!</div>'
            }
        </div>
    `;
}

function overdue() {
  const L = overdueList(), sum = L.reduce((a, o) => a + o.c.amt, 0), people = new Set(L.map(o => o.c.id)).size;
  return `<div class="sumbar"><div><h2>Overdue clients</h2><p>${L.length} unpaid bill${L.length === 1 ? "" : "s"} from ${people} client${people === 1 ? "" : "s"}, oldest first</p></div><div class="amt">${peso(sum)}</div></div><div class="list">` +
  (L.length ? L.map((o, i) => `<div class="item past"><div class="info"><div class="name">${esc(o.c.name)}</div>
    <div class="addr">${MO[o.d.getMonth()]} ${o.d.getFullYear()} bill · due ${fmtD(o.due)}</div><span class="chip late">${o.late} day${o.late === 1 ? "" : "s"} late</span><div class="contact">Contact #: ${esc(o.c.phone)}</div></div>
    <div class="side"><div class="amt">${peso(o.c.amt)}</div><div class="acts"><a class="link" href="sms:${encodeURIComponent(o.c.phone)}?body=${encodeURIComponent(`Hello ${o.c.name}, a friendly reminder that your ${peso(o.c.amt)} bill for ${MO[o.d.getMonth()]} ${o.d.getFullYear()} was due on ${fmtD(o.due)}. Thank you!`)}">Text</a>
    <button class="rnd" data-od="${i}" aria-label="Record payment for ${esc(o.c.name)}">${ic("check")}</button></div></div></div>`).join("") : '<div class="empty">Nobody is overdue. All bills are paid up to today.</div>') + "</div>";
}

function bars(vals, labels, fmt, cur, scroll) {
  const mx = Math.max(...vals, 1), h = Math.max(...vals);
  return `<div class="${scroll ? "scroll" : ""}"><div class="bars">` + vals.map((v, i) => `<div class="bar ${i === cur ? "cur" : ""} ${v === h && v > 0 && i !== cur ? "mx" : ""}"><em>${v ? fmt(v) : ""}</em><i style="height:${v / mx * 78}%"></i><small>${labels[i]}</small></div>`).join("") + "</div></div>";
}
function stats() {
  const inYear = y => S.payments.filter(p => +p.mk.slice(0,4) === y);
  const rev = Array.from({length:12}, (_, m) => inYear(year).filter(p => +p.mk.slice(5) === m + 1).reduce((a, p) => a + p.amt, 0));
  const added = Array.from({length:12}, (_, m) => S.clients.filter(c => { const d = new Date(c.created); return d.getFullYear() === year && d.getMonth() === m; }).length);
  const ys = [...new Set(S.payments.map(p => +p.mk.slice(0,4)).concat(NOW.getFullYear()))].sort(), yr = ys.map(y => inYear(y).reduce((a, p) => a + p.amt, 0));
  const ML = MO.map(m => m.slice(0,3)), thisM = S.payments.filter(p => p.mk === mk(NOW)).reduce((a, p) => a + p.amt, 0);
  const k = n => n >= 1000 ? (n / 1000).toFixed(n % 1000 ? 1 : 0) + "k" : n, ci = year === NOW.getFullYear() ? NOW.getMonth() : -1;
  const cum = S.clients.filter(c => c.created < new Date(year + 1, 0, 1).getTime()).length;
  return `<div class="yr"><button class="arrow" data-y="-1" aria-label="Previous year">${ic("prev")}</button><h2>${year}</h2><button class="arrow" data-y="1" aria-label="Next year">${ic("next")}</button></div>
  <div class="stats"><div class="stat"><div class="lab">${ic("user")}Total clients</div><div class="val">${S.clients.length}</div></div>
  <div class="stat"><div class="lab">${ic("user")}Added in ${year}</div><div class="val">${added.reduce((a, b) => a + b, 0)}</div></div>
  <div class="stat col"><div class="lab">This month</div><div class="val teal">${peso(thisM)}</div></div>
  <div class="stat col"><div class="lab">Revenue ${year}</div><div class="val teal">${peso(rev.reduce((a, b) => a + b, 0))}</div></div></div>
  <div class="grid2"><div class="panel wide"><h3>Monthly revenue</h3><p>Collected payments per month in ${year}. Orange is the current month, purple is the best month.</p>${bars(rev, ML, k, ci, 1)}</div>
  <div class="panel"><h3>New clients per month</h3><p>${cum} client${cum === 1 ? "" : "s"} in total by the end of ${year}.</p>${bars(added, ML, n => n, ci, 1)}</div>
  <div class="panel"><h3>Yearly revenue</h3><p>Total collected for each year.</p>${bars(yr, ys, k, ys.indexOf(NOW.getFullYear()))}</div></div>`;
}

const viewMotionPreference = matchMedia("(prefers-reduced-motion: no-preference)");
let viewMotionFrame = 0;

function queueViewMotion(pane, entering) {
  cancelAnimationFrame(viewMotionFrame);
  if (!viewMotionPreference.matches) return;
  const targetTab = tab;
  // Wait for the AI loading render, which is queued as a microtask.
  viewMotionFrame = requestAnimationFrame(() => {
    if (tab !== targetTab || !viewMotionPreference.matches) return;
    const cue = (node, type, delay) => {
      node.classList.add(type);
      node.style.setProperty("--mp-motion-delay", delay + "ms");
    };
    if (entering) {
      Array.from(pane.children).filter(node => !node.matches(".list,.notes-list,.stats,.grid2,.ai-panel"))
        .forEach((node, i) => cue(node, "mp-reveal", Math.min(i, 4) * 38));
      pane.querySelectorAll(".stats > .stat").forEach((node, i) => cue(node, "mp-reveal", 45 + i * 48));
      const ai = pane.querySelector(".ai-panel:not(.ai-panel-enter)");
      if (ai) cue(ai, "mp-reveal", 155);
      pane.querySelectorAll(".list > *, .notes-list > *").forEach((node, i) => {
        if (i < 6) cue(node, "mp-reveal", (targetTab === "home" ? 200 : 65) + i * 34);
      });
    }
    if (targetTab === "stats") {
      pane.querySelectorAll(".grid2 > .panel").forEach((panel, i) => {
        if (entering) cue(panel, "mp-reveal", 120 + i * 48);
        panel.querySelectorAll(".bar > i").forEach((bar, j) =>
          cue(bar, "mp-bar-grow", (entering ? 170 + i * 48 : 0) + Math.min(j, 11) * 16));
      });
    }
    const ring = pane.querySelector(".stat .ring");
    if (ring) cue(ring, "mp-ring-fill", entering ? 130 : 0);
  });
}

function render() {
  const pane = $("#view");
  const entering = pane.dataset.tab !== tab;
  const period = tab === "home" ? mk(view) : tab === "stats" ? String(year) : "";
  const periodChanged = !entering && period && pane.dataset.motionPeriod !== period;
  pane.dataset.motionPeriod = period;
  document.querySelectorAll("nav button").forEach(b => b.dataset.tab === tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current"));
  const focus = document.activeElement && document.activeElement.id === "q";
  $("#view").innerHTML = {home, clients, history, stats, overdue, notes}[tab]();
  if (tab === "home" || tab === "stats") {
    const summaryCards = $("#view .stats");
    if (summaryCards) summaryCards.insertAdjacentHTML("afterend", aiInsightsPanel(tab === "stats"));
    queueMicrotask(() => autoGenerateAiInsights());
  }
  pane.dataset.tab = tab;
  if (entering || periodChanged) queueViewMotion(pane, entering); 
  $("#fab").hidden = !["clients", "notes"].includes(tab);
  const n = overdueList().length; $("#odCount").textContent = n || "";
  if (focus) { const i = $("#q"); i.focus(); i.setSelectionRange(q.length, q.length); }
  if (typeof scheduleReminders === "function") scheduleReminders()
}

/* ---------- dialogs ---------- */
const dlg = $("#dlg");
function modal(html, fn) {
  dlg._ac?.abort();                      // remove listeners from the previous dialog
  dlg._ac = new AbortController();
  dlg.onkeydown = dlg.oninput = null;
  dlg.innerHTML = html;
  dlg.onclick = e => { if (e.target.closest("[data-x]")) return dlg.close(); fn && fn(e); };
  dlg.showModal();
}

function payDlg(c, d) {
  const dt = dueOf(c, d), past = dd(dt, NOW) < 0;
  modal(`<h3 class="mt">Confirm Payment</h3><div class="mp"><div><div class="name">${esc(c.name)}</div><div class="sub">Due date: ${fmtD(dt)}${mk(d) > mk(NOW) ? " · Advance payment" : ""}</div></div>
    <div><div class="amt">${peso(c.amt)}</div>${past ? '<div class="pd"><span class="badge" style="background:var(--orange);width:20px;height:20px;font-size:.7rem">!</span>Past Due</div>' : ""}</div></div>
    <h3 class="mt" style="margin:18px 0 4px;font-size:1.3rem">Mode of Payment</h3>
    <div class="modes"><label><input type="radio" name="mode" value="Cash Payment" checked><span>Cash</span></label><label><input type="radio" name="mode" value="GCash Payment"><span>GCash</span></label></div>
    <div class="two"><button class="y" data-y>YES</button><button class="n" data-x>NO</button></div>`, async e => {
  const btn = e.target.closest("[data-y]"); if (!btn || btn.disabled) return;
  btn.disabled = true;
  try {
    await reload();
    if (!S.clients.some(x => x.id === c.id)) { dlg.close(); render(); return toast("That client no longer exists."); }
    const bad = payProblem(c, d);
    if (bad) { dlg.close(); render(); return toast(bad); }
    await DB.add("payments", {cid: c.id, who: c.name, m: dlg.querySelector("input:checked").value,
                              amt: c.amt, ts: Date.now(), mk: mk(d)});
    await reload(); dlg.close(); hist = ymd(NOW); render(); toast("Payment recorded");
  } catch (err) {
    if (err.name === "ConstraintError") { await reload(); dlg.close(); render(); return toast("Already paid for that month."); }
    btn.disabled = false; toast("Could not save the payment. Please try again.");
  }
  });
}

const norm = s => s.replace(/\s+/g, " ").trim();

/* Accepts 09171234567, 0917 123 4567, +639171234567, 639171234567 → stores 09171234567 */
function normPhone(p) {
  let s = p.replace(/[\s\-().]/g, "");
  if (/^\+639\d{9}$/.test(s)) s = "0" + s.slice(3);
  else if (/^639\d{9}$/.test(s)) s = "0" + s.slice(2);
  return /^09\d{9}$/.test(s) ? s : null;
}

const FIELDS = {name: "fn", phone: "fp", addr: "fa", amt: "fm", day: "fd"};

/* Returns an error message, or "" if the value is fine.
   final=false → while typing: only flag clearly wrong input, not "not finished yet".
   final=true  → on blur / submit: flag everything. */
function fieldError(k, raw, final = true) {
  const v = raw.trim();

  if (k === "name") {
    if (!v) return final ? "Enter the client's name." : "";
    if (/\d/.test(v)) return "Name can't contain numbers.";
    if (!/^\p{L}[\p{L}\s.'’-]*$/u.test(v)) return "Use letters, spaces and . ' - only.";
    if (v.length < 2 && final) return "Name must be at least 2 letters.";
    if (v.length > 80) return "Name is too long (80 characters max).";
  }

  if (k === "phone") {
    if (!v) return final ? "Enter a mobile number like 09171234567." : "";
    if (/\p{L}/u.test(v)) return "Phone number can't contain letters.";
    const s = v.replace(/[\s\-().]/g, "");
    if (/[^\d+]/.test(s)) return "Use digits only, like 09171234567.";
    if (!normPhone(v)) return (final || s.replace("+", "").length >= 12) ? "Enter a valid mobile number like 09171234567." : "";
  }

  if (k === "addr") {
    if (!v) return final ? "Enter the address." : "";
    if (v.length > 150) return "Address is too long (150 characters max).";
  }

  if (k === "amt") {
    if (!v) return final ? "Enter the monthly bill." : "";
    if (/\D/.test(v)) return "Numbers only, no letters or symbols.";
    if (v.length <= 2) return "Amount must be at least 3 digits (₱100 or more).";
    if (+v > 1000000) return "Bill can't be more than ₱1,000,000.";
  }

  if (k === "day") {
    if (!v) return final ? "Enter a due day from 1 to 31." : "";
    if (!/^\d{1,2}$/.test(v) || +v < 1 || +v > 31) return "Pick a day from 1 to 31.";
  }
  return "";
}

function validateClient(f, ownId) {
  const err = {};
  for (const k of Object.keys(FIELDS)) { const m = fieldError(k, f[k], true); if (m) err[k] = m; }

  const name = norm(f.name), addr = norm(f.addr), phone = normPhone(f.phone);
  if (!err.name && !err.phone &&
      S.clients.some(c => c.id !== ownId && c.name.toLowerCase() === name.toLowerCase() && c.phone === phone))
    err.name = "This client is already in your list.";

  return {err, v: {name, phone, addr, amt: +f.amt.trim(), day: +f.day.trim()}};
}

function setErr(k, msg) {
  
  $("#e-" + k).textContent = msg || "";
  $("#" + FIELDS[k]).setAttribute("aria-invalid", String(!!msg));
}

function showErrors(err) {
  let first;
  for (const k of Object.keys(FIELDS)) { setErr(k, err[k]); if (err[k] && !first) first = $("#" + FIELDS[k]); }
  first && first.focus();
}

function formDlg(c) {
  const add = !c, v = k => add ? "" : esc(c[k]);
  const field = (id, k, label, attrs) =>
    `<label class="lbl" for="${id}">${label}</label><input class="fld" id="${id}" aria-describedby="e-${k}" aria-invalid="false" ${attrs}><div class="err" id="e-${k}" role="alert"></div>`;
  modal(`<h3 class="mt">${add ? "Add Client" : "Edit Information"}</h3>
    ${field("fn", "name", "NAME", `value="${v("name")}" maxlength="80" autocomplete="off" autocapitalize="words"`)}
    ${field("fp", "phone", "CONTACT NUMBER", `value="${v("phone")}" maxlength="16" inputmode="tel" placeholder="09171234567"`)}
    ${field("fa", "addr", "ADDRESS", `value="${v("addr")}" maxlength="150"`)}
    <div style="display:flex;gap:10px"><div style="flex:1">${field("fm", "amt", "MONTHLY BILL (₱)", `value="${add ? 1000 : c.amt}" inputmode="numeric" maxlength="7"`)}</div>
    <div style="flex:1">${field("fd", "day", "DUE DAY (1–31)", `value="${add ? 1 : c.day}" inputmode="numeric" maxlength="2"`)}</div></div>
    <div class="two"><button class="y" data-ok>${add ? "ADD" : "Change"}</button><button class="n" data-x>Cancel</button></div>`, async e => {
    const btn = e.target.closest("[data-ok]"); if (!btn || btn.disabled) return;
    const {err, v: data} = validateClient({name: $("#fn").value, phone: $("#fp").value, addr: $("#fa").value, amt: $("#fm").value, day: $("#fd").value}, add ? null : c.id);
    if (Object.keys(err).length) return showErrors(err);
    btn.disabled = true;
    try {
      if (add) await DB.add("clients", {created: Date.now(), ...data});
      else     await DB.put("clients", {...c, ...data});
      await reload(); dlg.close(); render(); toast(add ? "Client added" : "Client updated");
    } catch (x) { btn.disabled = false; toast("Could not save the client. Please try again."); }
  });

    const keyOf = el => Object.keys(FIELDS).find(k => FIELDS[k] === el.id);
  const on = (type, fn) => dlg.addEventListener(type, fn, {signal: dlg._ac.signal});

  // Enter submits
  on("keydown", e => { if (e.key === "Enter" && e.target.tagName === "INPUT") dlg.querySelector("[data-ok]").click(); });

  // While typing: bad characters show instantly, and erasing a field shows "required"
  on("input", e => {
    const k = keyOf(e.target); if (!k) return;
    setErr(k, fieldError(k, e.target.value, !e.target.value.trim()));
  });

  // Leaving a field (blank or not): check it
  on("focusout", e => {
    const k = keyOf(e.target); if (!k) return;
    if (e.relatedTarget && e.relatedTarget.closest("[data-x]")) return;   // pressing Cancel
    setErr(k, fieldError(k, e.target.value, true));
  });

  // Clicking into a field: check every field above it
  on("focusin", e => {
    const k = keyOf(e.target); if (!k) return;
    const keys = Object.keys(FIELDS);
    for (const p of keys.slice(0, keys.indexOf(k)))
      setErr(p, fieldError(p, $("#" + FIELDS[p]).value, true));
  });
}


function delDlg(c) {
  modal(`<h3 class="mt">Confirmation</h3><p style="font-weight:700">Are you sure you want to delete ${esc(c.name)}? This action cannot be undone.</p>
    <div class="two"><button class="y" data-ok>YES</button><button class="n" data-x>NO</button></div>`, async e => {
    if (!e.target.closest("[data-ok]")) return;
    await DB.del("clients", c.id);
    await reload(); dlg.close(); render(); toast("Client deleted");
  });
}

/* ---------- export & report ---------- */
const csv = rows => "\ufeff" + rows.map(r => r.map(v => `"${String(v ?? "").replace(/"/g, '""')}"`).join(",")).join("\r\n");
function download(name, text, type) {
  const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const stamp = () => ymd(NOW);
const clientRows = () => [["Name","Contact","Address","Monthly bill","Due day","Date added"], ...S.clients.map(c => [c.name, c.phone, c.addr, c.amt, c.day, ymd(new Date(c.created))])];
const payRows = () => [["Date","Time","Client","Mode","Amount","Bill month"], ...[...S.payments].sort((a, b) => a.ts - b.ts).map(p => { const d = new Date(p.ts); return [ymd(d), `${pad(d.getHours())}:${pad(d.getMinutes())}`, p.who, p.m, p.amt, p.mk]; })];

function exportDlg() {
  const o = (id, t, s) => `<button data-e="${id}">${ic("export", "ic")}<span>${t}<small>${s}</small></span></button>`;
  modal(`<h3 class="mt">Export data</h3><div class="opts">${o("clients","Clients (CSV)",S.clients.length + " clients, opens in Excel")}${o("payments","Payments (CSV)",S.payments.length + " payments")}${o("backup","Full backup (JSON)","Clients and payments in one file")}</div>
    <div class="two"><button class="n" data-x>Close</button></div>`, e => {
    const b = e.target.closest("[data-e]"); if (!b) return;
    if (b.dataset.e === "clients") download(`mpping-clients-${stamp()}.csv`, csv(clientRows()), "text/csv");
    if (b.dataset.e === "payments") download(`mpping-payments-${stamp()}.csv`, csv(payRows()), "text/csv");
    if (b.dataset.e === "backup") download(`mpping-backup-${stamp()}.json`, JSON.stringify(S, null, 2), "application/json");
    toast("Download started");
  });
}

async function importBackup(file) {
  const o = JSON.parse(await file.text());
  if (!Array.isArray(o.clients) || !Array.isArray(o.payments)) throw new Error("Not a valid backup");
  await DB.clear("clients"); await DB.clear("payments");
  for (const c of o.clients)  await DB.add("clients", c);
  for (const p of o.payments) { delete p.id; await DB.add("payments", p).catch(() => {}); }
  await reload(); render(); toast("Backup restored");
}

function reportRows(d) {
  return S.clients.map(c => { const p = payOf(c, d), due = dueOf(c, d);
    return {c, due, p, status: p ? "Paid" : dd(due, NOW) < 0 ? "Overdue" : "Unpaid"}; }).sort((a, b) => a.due - b.due);
}
function reportDlg() {
  modal(`<h3 class="mt">Monthly report</h3><label class="lbl" for="rm">MONTH</label><input class="fld" id="rm" type="month" value="${mk(view)}">
    <div class="opts" style="margin-top:14px"><button data-r="print">${ic("report", "ic")}<span>Print or save as PDF<small>Opens your browser's print window</small></span></button>
    <button data-r="csv">${ic("export", "ic")}<span>Download as CSV<small>For Excel or Google Sheets</small></span></button></div>
    <div class="two"><button class="n" data-x>Close</button></div>`, e => {
    const b = e.target.closest("[data-r]"); if (!b) return;
    const v = $("#rm").value; if (!v) return toast("Choose a month");
    const d = new Date(+v.slice(0,4), +v.slice(5) - 1, 1), R = reportRows(d), col = R.filter(r => r.p).reduce((a, r) => a + r.c.amt, 0), tot = R.reduce((a, r) => a + r.c.amt, 0);
    if (b.dataset.r === "csv") {
      download(`mpping-report-${v}.csv`, csv([["Client","Contact","Due date","Amount","Status","Paid on","Mode"], ...R.map(r => [r.c.name, r.c.phone, fmtD(r.due), r.c.amt, r.status, r.p ? fmtD(new Date(r.p.ts)) : "", r.p ? r.p.m : ""])]), "text/csv");
      return toast("Download started");
    }
    $("#report").innerHTML = `<h1>M.P. PING — ${MO[d.getMonth()]} ${d.getFullYear()} report</h1><p>Generated ${fmtD(NOW)}</p>
      <div class="tot"><span>Clients: ${R.length}</span><span>Collected: ${peso(col)}</span><span>Outstanding: ${peso(tot - col)}</span></div>
      <table><thead><tr><th>Client</th><th>Contact</th><th>Due date</th><th>Amount</th><th>Status</th><th>Paid on</th></tr></thead><tbody>` +
      R.map(r => `<tr><td>${esc(r.c.name)}</td><td>${esc(r.c.phone)}</td><td>${fmtD(r.due)}</td><td>${peso(r.c.amt)}</td><td>${r.status}</td><td>${r.p ? fmtD(new Date(r.p.ts)) + " (" + esc(r.p.m.replace(" Payment","")) + ")" : "—"}</td></tr>`).join("") + "</tbody></table>";
    dlg.close(); document.body.classList.add("printing");
    setTimeout(() => { window.print(); document.body.classList.remove("printing"); }, 50);
  });
}

function noteDlg(note = null) {
    const editing = !!note;

    modal(`
        <h3 class="mt">
            ${editing ? "Edit Note" : "Create Note"}
        </h3>

        <label class="lbl">TITLE</label>
        <input
            id="noteTitle"
            maxlength="100"
            placeholder="Enter note title"
            value="${esc(note?.title || "")}"
        >

        <label class="lbl">CONTENT</label>
        <textarea
            id="noteContent"
            rows="8"
            maxlength="10000"
            placeholder="Write your notes here..."
        >${esc(note?.content || "")}</textarea>

        <div class="two">
            <button class="y" data-note-save>
                ${editing ? "SAVE CHANGES" : "CREATE NOTE"}
            </button>

            <button class="n" data-x>Cancel</button>
        </div>
    `, async e => {
        if (!e.target.closest("[data-note-save]")) return;

        const title = $("#noteTitle").value.trim();
        const content = $("#noteContent").value.trim();

        if (!title || !content) {
            return toast("Please complete the title and content.");
        }

        const now = Date.now();

        const data = {
            ...(note || {}),
            title,
            content,
            pinned: note?.pinned || false,
            createdAt: note?.createdAt || now,
            updatedAt: now
        };

        try {
            if (editing) {
                await DB.put("notes", data);
            } else {
                await DB.add("notes", data);
            }

            await reload();
            dlg.close();
            render();

            toast(editing ? "Note updated!" : "Note created!");
        } catch (err) {
            console.error(err);
            toast("Unable to save note.");
        }
    });
}

async function deleteNote(id) {
    const note = S.notes.find(n => n.id === id);

    if (!note) return;

    modal(`
        <h3 class="mt">Delete Note?</h3>

        <p style="text-align:center">
            Are you sure you want to delete
            <b>${esc(note.title)}</b>?
        </p>

        <div class="two">
            <button class="y" data-note-confirm-delete>
                YES, DELETE
            </button>

            <button class="n" data-x>
                CANCEL
            </button>
        </div>
    `, async e => {
        if (!e.target.closest("[data-note-confirm-delete]")) return;

        try {
            await DB.del("notes", id);
            await reload();

            dlg.close();
            render();

            toast("Note deleted.");
        } catch (err) {
            console.error(err);
            toast("Unable to delete note.");
        }
    });
}

async function toggleNotePin(id) {
    const note = S.notes.find(n => n.id === id);

    if (!note) return;

    note.pinned = !note.pinned;
    note.updatedAt = Date.now();

    try {
        await DB.put("notes", note);
        await reload();
        render();

        toast(note.pinned ? "Note pinned!" : "Note unpinned!");
    } catch (err) {
        console.error(err);
        toast("Unable to update note.");
    }
}

/* ---------- events ---------- */
document.querySelectorAll("nav button").forEach(b => b.onclick = () => { tab = b.dataset.tab; calOpen = false; render(); scrollTo(0, 0); });
$("#burger").onclick = () => { const o = $("#menu").classList.toggle("open"); $("#burger").setAttribute("aria-expanded", o); };
const closeMenu = () => { $("#menu").classList.remove("open"); $("#burger").setAttribute("aria-expanded", false); };
$("#mExport").onclick = () => { closeMenu(); exportDlg(); };
$("#mReport").onclick = () => { closeMenu(); reportDlg(); };
$("#mOverdue").onclick = () => { closeMenu(); tab = "overdue"; calOpen = false; render(); scrollTo(0, 0); };
$("#fab").onclick = () => {
    if (tab === "notes") {
        noteDlg();
    } else {
        formDlg();
    }
};
document.addEventListener("click", e => {
  if (!e.target.closest("#menu,#burger")) closeMenu();
  if (calOpen && !e.target.closest(".cal,#calb")) { calOpen = false; render(); }
});
$("#view").addEventListener("click", e => {
  const f = s => e.target.closest(s); let x;
  if (x = f("[data-m]")) { view = new Date(view.getFullYear(), view.getMonth() + +x.dataset.m, 1); calOpen = false; return render(); }
  if (x = f("[data-y]")) { year += +x.dataset.y; return render(); }
  if (f("#calb")) { calOpen = !calOpen; e.stopPropagation(); return render(); }
  if (x = f("[data-pay]")) {
    const c = S.clients.find(c => c.id == x.dataset.pay), d = x.dataset.now ? NOW : view;
    const bad = payProblem(c, d);
    return bad ? toast(bad) : payDlg(c, d);
  }
  if (x = f("[data-od]")) { const o = overdueList()[+x.dataset.od]; return o && payDlg(o.c, o.d); }
  if (f("#sb")) { sortOpen = !sortOpen; return render(); }
  if (x = f("[data-s]")) { const [k, d] = x.dataset.s.split("|"); sort = {k, d:+d}; return render(); }
  if (f("#eb")) { edit = !edit; return render(); }
  if (x = f("[data-ed]")) return formDlg(S.clients.find(c => c.id == x.dataset.ed));
  if (x = f("[data-del]")) return delDlg(S.clients.find(c => c.id == x.dataset.del));

  // Create or edit a note
  if (x = f("[data-note-edit]")) {
    const note = S.notes.find(n => n.id === Number(x.dataset.noteEdit));
    if (note) noteDlg(note);
    return;
  }

  // Delete a note
  if (x = f("[data-note-delete]")) {
    deleteNote(Number(x.dataset.noteDelete));
    return;
  }

  // Pin or unpin a note
  if (x = f("[data-pin]")) {
    toggleNotePin(Number(x.dataset.pin));
    return;
  }
});
$("#view").addEventListener("input", e => {
    if (e.target.id === "q") {
        q = e.target.value;
        render();
    }

    if (e.target.id === "noteSearch") {
        noteQuery = e.target.value;
        render();

        const input = $("#noteSearch");
        input.focus();
        input.setSelectionRange(
            noteQuery.length,
            noteQuery.length
        );
    }
});
$("#view").addEventListener("change", e => { if (e.target.id === "hd" && e.target.value) { hist = e.target.value; render(); } });
init().then(() => {
  render();
  $("#splash")?.remove();
  document.body.classList.remove("booting");
}).catch(() => {
  $("#view").innerHTML = '<div class="empty">This browser blocked local storage. Try a normal (non-private) window.</div>';
});

/* ---------- Service worker + updates ---------- */
if ("serviceWorker" in navigator) {
  const hadController = !!navigator.serviceWorker.controller;   // false on the very first visit
  let reloading = false;

  navigator.serviceWorker.register("sw.js").then(reg => {
    reg.addEventListener("updatefound", () => {
      const w = reg.installing;
      w.addEventListener("statechange", () => {
        // a new version finished installing while the old one is still running: switch right away
        if (w.state === "installed" && navigator.serviceWorker.controller) {
          toast("Updating…");
          w.postMessage("skipWaiting");
        }
      });
    });
  }).catch(err => console.error("Service worker failed:", err));   // shows up in chrome://inspect if HTTPS is missing

  // when the new worker takes over, reload once so the page and its files match
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (!hadController || reloading) return;
    reloading = true;
    location.reload();
  });
} else {
  console.warn("No service worker support here (needs HTTPS or localhost).");
}

/* Ask the browser not to evict the saved clients/payments when storage runs low */
if (navigator.storage && navigator.storage.persist) navigator.storage.persist();

/* ---------- Installation ---------- */
let installEvt;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const isStandalone = navigator.standalone || matchMedia("(display-mode: standalone)").matches;

// Chrome / Edge / Android: real install prompt
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installEvt = e; $("#mInstall").hidden = false; });
// iPhone / iPad Safari: no prompt exists, so show the button and explain the manual steps
if (isIOS && !isStandalone) $("#mInstall").hidden = false;

$("#mInstall").onclick = async () => {
  closeMenu();
  if (installEvt) {
    installEvt.prompt(); await installEvt.userChoice; installEvt = null; $("#mInstall").hidden = true;
  } else if (isIOS) {
    toast("Tap the Share button, then “Add to Home Screen”.");
  }
};
window.addEventListener("appinstalled", () => { $("#mInstall").hidden = true; toast("App installed"); });
