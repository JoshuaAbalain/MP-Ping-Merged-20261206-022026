/* AI Collection Insights: send aggregate metrics only and generate automatically. */
const AI_CACHE_SESSION_KEY = "mpping-ai-insight-cache-pwa-v1";
function sessionWrite(key, value) { try { sessionStorage.setItem(key, value); } catch {} }
function readAiInsightCache() {
  try { return JSON.parse(sessionStorage.getItem(AI_CACHE_SESSION_KEY) || "null"); }
  catch { return null; }
}
const restoredAiCache = readAiInsightCache();
const aiInsightState = {
  text: restoredAiCache && restoredAiCache.text || "",
  error: "", busy: false, animateNextAnswer: false,
  generatedAt: restoredAiCache && restoredAiCache.generatedAt || "",
  lastSignature: restoredAiCache && restoredAiCache.signature || ""
};

function collectionInsightMetrics() {
  const active = S.clients.filter(c => mk(NOW) >= mk(new Date(c.created)));
  const paid = active.filter(c => isPaid(c, NOW));
  const expected = active.reduce((sum, c) => sum + Number(c.amt || 0), 0);
  const collected = paid.reduce((sum, c) => sum + Number(c.amt || 0), 0);
  const lateBills = overdueList();
  const start = mk(new Date(NOW.getFullYear(), NOW.getMonth() - 5, 1));
  let onTimePayments = 0, latePayments = 0;

  S.payments.forEach(p => {
    const c = S.clients.find(item => item.id === p.cid);
    if (!c || p.mk < start) return;
    const parts = p.mk.split("-").map(Number);
    const due = dueOf(c, new Date(parts[0], parts[1] - 1, 1));
    const paidDate = new Date(p.ts);
    if (ymd(paidDate) > ymd(due)) latePayments++;
    else onTimePayments++;
  });

  const monthlyCollections = Array.from({length: 6}, (_, i) => {
    const d = new Date(NOW.getFullYear(), NOW.getMonth() - 5 + i, 1);
    const key = mk(d);
    return {
      month: MO[d.getMonth()].slice(0, 3) + " " + d.getFullYear(),
      collected: S.payments.filter(p => p.mk === key).reduce((sum, p) => sum + Number(p.amt || 0), 0)
    };
  });

  return {
    activeClients: active.length,
    dueToday: active.filter(c => !isPaid(c, NOW) && dd(dueOf(c, NOW), NOW) === 0).length,
    paidThisMonth: paid.length,
    expectedThisMonth: expected,
    collectedThisMonth: collected,
    outstandingThisMonth: Math.max(0, expected - collected),
    overdueBills: lateBills.length,
    overdueClients: new Set(lateBills.map(item => item.c.id)).size,
    overdueAmount: lateBills.reduce((sum, item) => sum + Number(item.c.amt || 0), 0),
    onTimePayments: onTimePayments,
    latePayments: latePayments,
    monthlyCollections: monthlyCollections
  };
}

// Keep reminder wording direct, including in previously cached AI replies.
function directReminderWording(text) {
  return text.replace(/\b(a|an)\s+(?:(?:polite|friendly|gentle|courteous|respectful|professional)\s*[,/ -]?\s*)+(payment\s+reminder|reminder)\b/gi, "$1 $2")
    .replace(/\ban\s+(payment\s+reminder|reminder)\b/gi, "a $1")
    .replace(/\bpolitely\s+(?=remind\b|send\b)/gi, "")
    .replace(/\b(Send|Issue)\s+politely\s+/gi, "$1 ")
    .replace(/(^|[.!?]\s+)remind\b/g, "$1Remind")
    .replace(/(^|[.!?]\s+)send\b/g, "$1Send");
}

function renderAiAnswer(text, metrics) {
  const normalized = text.replace(/\*\*/g, "").trim();
  const lines = /^Collected\s*:\s*(.+?)\s+Unpaid\s*:\s*(.+?)\s+(?:Suggested\s+)?Next\s+step\s*:\s*([\s\S]+)$/i.exec(normalized);
  const advice = esc(directReminderWording(lines ? lines[3].trim() : text)).replace(/\r?\n/g, "<br>");
  return '<div class="ai-answer">' +
    '<div class="ai-numbers"><div><span class="ai-metric-label">Collected this month</span>' +
    '<strong class="ai-total">' + esc(peso(metrics.collectedThisMonth)) + '</strong></div>' +
    '<div><span class="ai-metric-label">Unpaid this month</span>' +
    '<strong class="ai-unpaid">' + esc(peso(metrics.outstandingThisMonth)) + '</strong></div></div>' +
    '<div class="ai-next-step"><span class="ai-metric-label">' + (lines ? 'Next step' : 'AI insight') +
    '</span><p>' + advice + '</p></div></div>';
}

function aiInsightsPanel(full) {
  const metrics = collectionInsightMetrics();
  const signature = JSON.stringify(metrics);
  if (aiInsightState.lastSignature && aiInsightState.lastSignature !== signature) {
    aiInsightState.text = "";
    aiInsightState.error = "";
    aiInsightState.generatedAt = "";
    aiInsightState.animateNextAnswer = false;
  }
  aiInsightState.lastSignature = signature;

  let output;
  let animate = false;
  if ((aiInsightState.error || !navigator.onLine) && S.clients.length) {
    const summary = peso(metrics.collectedThisMonth) + " collected of " +
      peso(metrics.expectedThisMonth) + " expected. " + peso(metrics.outstandingThisMonth) +
      " outstanding this month.";
    const action = metrics.outstandingThisMonth > 0 ? " Review unpaid accounts in the dashboard." : "";
    output = '<div class="ai-local"><strong>Local summary (not AI-generated)</strong><p>' +
      esc(summary + action) + '</p><p class="ai-error">' +
      esc(!navigator.onLine ? "Gemini is unavailable offline. The app will retry when you reconnect." :
        aiInsightState.error) + '</p></div>';
  } else if (aiInsightState.text) {
    // The dashboard rebuilds this card on render; animate only a fresh result.
    animate = aiInsightState.animateNextAnswer;
    aiInsightState.animateNextAnswer = false;
    output = renderAiAnswer(aiInsightState.text, metrics);
  } else if (!S.clients.length) {
    output = '<p class="ai-placeholder">Add client records to see collection insights automatically.</p>';
  } else if (aiInsightState.busy) {
    output = '<p class="ai-placeholder">Analyzing the payment summary…</p>';
  } else {
    output = '<p class="ai-placeholder">Insights will appear automatically from your payment records.</p>';
  }

  const updated = aiInsightState.generatedAt ? '<small class="ai-generated">Updated ' + esc(aiInsightState.generatedAt) + '</small>' : "";
  const insightMonth = MO[NOW.getMonth()] + " " + NOW.getFullYear();
  const description = !full && mk(view) !== mk(NOW)
    ? "This card covers the current billing month, not the month selected above."
    : "Review payment patterns and a suggested next step.";

  return '<section class="panel ai-panel ' + (full ? "ai-panel-full " : "") + (animate ? "ai-panel-enter" : "") + '" aria-labelledby="ai-title">' +
    '<div class="ai-heading"><span class="ai-spark" aria-hidden="true">AI</span><div>' +
    '<span class="ai-kicker">OWNER DECISION SUPPORT</span><h3 id="ai-title">AI Collection Insights for ' + esc(insightMonth) + '</h3>' +
    '<p>' + description + '</p></div></div>' +
    '<div class="ai-output" aria-live="polite">' + output + '</div>' +
    '<div class="ai-footer">' + updated + '</div>' +
    '<p class="ai-privacy">Only anonymous totals and monthly payment amounts are sent for analysis. Review suggestions before acting.</p>' +
    '</section>';
}

function autoGenerateAiInsights(force = false) {
  if (aiInsightState.busy || !S.clients.length || !navigator.onLine) return;
  const signature = JSON.stringify(collectionInsightMetrics());
  if (!force && aiInsightState.lastSignature === signature && (aiInsightState.text || aiInsightState.error)) return;
  const cached = readAiInsightCache();
  if (!force && cached && cached.signature === signature && cached.text) {
    aiInsightState.text = cached.text;
    aiInsightState.error = "";
    aiInsightState.generatedAt = cached.generatedAt || "";
    aiInsightState.lastSignature = signature;
    render();
    return;
  }
  generateAiInsights();
}

async function generateAiInsights() {
  if (aiInsightState.busy || !S.clients.length) return;

  const metrics = collectionInsightMetrics();
  const signature = JSON.stringify(metrics);
  aiInsightState.busy = true;
  aiInsightState.error = "";
  render();

  try {
    const response = await fetch("/api/insights", {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({metrics})
    });
    const result = await response.json().catch(() => ({}));
    // A payment may change while the provider works. Let render queue the new summary.
    if (signature !== JSON.stringify(collectionInsightMetrics())) return;
    if (!response.ok) throw new Error(result.error || "The AI service could not generate insights.");
    aiInsightState.text = result.insights || "No insight was returned. Add more payment history and try again.";
    aiInsightState.generatedAt = new Date().toLocaleString();
    aiInsightState.animateNextAnswer = Boolean(result.insights);
    aiInsightState.lastSignature = signature;
    sessionWrite(AI_CACHE_SESSION_KEY, JSON.stringify({
      signature: aiInsightState.lastSignature,
      text: aiInsightState.text,
      generatedAt: aiInsightState.generatedAt
    }));
  } catch (error) {
    if (signature !== JSON.stringify(collectionInsightMetrics())) return;
    aiInsightState.error = error.message || "Could not reach the AI service. Check that the app server is running.";
  } finally {
    aiInsightState.busy = false;
    render();
  }
}

window.addEventListener("offline", () => {
  if (["home", "stats"].includes(tab)) render();
});
window.addEventListener("online", () => {
  if (aiInsightState.error) {
    aiInsightState.error = "";
    aiInsightState.text = "";
  }
  if (["home", "stats"].includes(tab)) render();
});
