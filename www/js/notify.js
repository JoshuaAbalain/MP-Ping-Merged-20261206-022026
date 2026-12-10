/* M.P. PING - native and browser payment reminders, plus native export sharing. */

const NATIVE = !!(window.Capacitor && Capacitor.isNativePlatform && Capacitor.isNativePlatform());
const REMIND_HOUR = 8;     // reminders fire at 8:00 AM
const REMIND_DAYS = 30;    // days scheduled ahead
const LN = NATIVE ? Capacitor.Plugins.LocalNotifications : null;

function remBills(horizon) {
  const out = [];
  for (const c of S.clients) {
    const cr = new Date(c.created);
    for (let m = new Date(cr.getFullYear(), cr.getMonth(), 1); m <= horizon; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
      const due = dueOf(c, m);
      if (due > horizon || isPaid(c, m)) continue;
      out.push({amt: c.amt, t: due.getTime()});
    }
  }
  return out;
}

function remSummary(day, bills) {
  const t0 = day.getTime(), t1 = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1).getTime();
  const r = {today: 0, sum: 0, tomorrow: 0, late: 0};
  for (const b of bills) {
    if (b.t < t0) r.late++;
    else if (b.t === t0) { r.today++; r.sum += b.amt; }
    else if (b.t === t1) r.tomorrow++;
  }
  return r;
}

function remBody(r) {
  const p = [];
  if (r.today)    p.push(`${r.today} due today (${peso(r.sum)})`);
  if (r.late)     p.push(`${r.late} overdue`);
  if (r.tomorrow) p.push(`${r.tomorrow} due tomorrow`);
  return p.join(" · ");
}

async function remRun() {
  try {
    const perm = await LN.checkPermissions();
    if (perm.display !== "granted") return;

    const pend = await LN.getPending();
    if (pend.notifications.length) await LN.cancel({notifications: pend.notifications});

    const now = new Date(), list = [];
    const bills = remBills(new Date(now.getFullYear(), now.getMonth(), now.getDate() + REMIND_DAYS + 1));
    for (let i = 0; i < REMIND_DAYS; i++) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i);
      const at = new Date(day.getFullYear(), day.getMonth(), day.getDate(), REMIND_HOUR, 0);
      if (at <= now) continue;
      const body = remBody(remSummary(day, bills));
      if (!body) continue;
      list.push({id: +ymd(day).replace(/-/g, ""), title: "M.P. PING", body, schedule: {at, allowWhileIdle: true}});
    }
    if (list.length) await LN.schedule({notifications: list});
  } catch (err) { console.error("Reminders:", err); }
}

const WEB_REMINDERS_ON = "mpping-browser-reminders-on";
const WEB_REMINDER_LAST = "mpping-browser-reminder-last";
const canNotifyInBrowser = !NATIVE && window.isSecureContext && typeof Notification !== "undefined";
let webRemindersOn = getReminderSetting(WEB_REMINDERS_ON) === "1";
let lastWebReminder = getReminderSetting(WEB_REMINDER_LAST);
let webReminderBusy = false;

function getReminderSetting(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function setReminderSetting(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}

async function browserReminder(body, tag) {
  const options = {body, tag, icon:"assets/icons/icon-192.png"};
  const registration = await navigator.serviceWorker?.getRegistration();
  if (registration?.active && registration.showNotification) {
    await registration.showNotification("M.P. PING", options);
  } else {
    new Notification("M.P. PING", options);
  }
}

async function checkBrowserReminders() {
  if (!canNotifyInBrowser || !webRemindersOn || Notification.permission !== "granted" || webReminderBusy || document.visibilityState !== "visible") return;
  const now = new Date();
  if (now.getHours() < REMIND_HOUR || ymd(now) !== ymd(NOW)) return;
  const key = ymd(now);
  if (lastWebReminder === key || getReminderSetting(WEB_REMINDER_LAST) === key) return;
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const horizon = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const body = remBody(remSummary(day, remBills(horizon)));
  if (!body) return;
  webReminderBusy = true;
  try {
    await browserReminder(body, "mpping-bills-" + key);
    lastWebReminder = key;
    setReminderSetting(WEB_REMINDER_LAST, key);
  } catch {
    toast("Could not show a reminder. Check browser and system notification settings.");
  } finally { webReminderBusy = false; }
}

function updateBrowserReminderButton() {
  const button = $("#mNotify");
  button.querySelector(".reminder-label").textContent = webRemindersOn && Notification.permission === "granted"
    ? "Send test reminder" : "Turn on reminders";
}

async function enableBrowserReminders() {
  if (!canNotifyInBrowser) return;
  try {
    const permission = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
    if (permission !== "granted") {
      toast(permission === "denied" ? "Notifications are blocked. Allow them in this site\x27s browser settings." : "Reminders are off. Allow notifications to turn them on.");
      return;
    }
    await browserReminder("Test reminder. Bill reminders are checked while MP-Ping is open.", "mpping-reminder-test");
    webRemindersOn = true;
    setReminderSetting(WEB_REMINDERS_ON, "1");
    updateBrowserReminderButton();
    toast("Test reminder sent. Keep MP-Ping open to receive bill reminders.");
  } catch {
    toast("Could not show a test reminder. Check browser and system notification settings.");
  }
}

let remTimer;
function scheduleReminders() {
  if (!LN && !canNotifyInBrowser) return;
  clearTimeout(remTimer);
  remTimer = setTimeout(NATIVE ? remRun : checkBrowserReminders, 400);
}

async function enableReminders() {
  const p = await LN.requestPermissions();
  if (p.display === "granted") {
    $("#mNotify").hidden = true;
    toast(`Reminders on: daily at ${REMIND_HOUR}:00 AM`);
    remRun();
  } else {
    toast("Notifications are blocked. Turn them on in the phone's Settings.");
  }
}

async function nativeSave(name, text) {
  const {Filesystem, Share} = Capacitor.Plugins;
  const f = await Filesystem.writeFile({path: name, data: text, directory: "CACHE", encoding: "utf8"});
  await Share.share({title: name, url: f.uri});
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  if (typeof NOW !== "undefined" && ymd(new Date()) !== ymd(NOW)) return location.reload();
  scheduleReminders();
});

window.addEventListener("load", () => {
  if (canNotifyInBrowser) {
    $("#mNotify").hidden = false;
    updateBrowserReminderButton();
    $("#mNotify").onclick = () => { closeMenu(); enableBrowserReminders(); };
    setInterval(() => {
      if (!webRemindersOn || document.visibilityState !== "visible") return;
      if (typeof NOW !== "undefined" && ymd(new Date()) !== ymd(NOW)) return location.reload();
      scheduleReminders();
    }, 60000);
    return;
  }
  if (!LN) return;
  LN.checkPermissions().then(p => { if (p.display !== "granted") $("#mNotify").hidden = false; });
  $("#mNotify").onclick = () => { closeMenu(); enableReminders(); };
});