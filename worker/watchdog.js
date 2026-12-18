// RecallBeagle morning email (Cloudflare Worker "rb-watchdog"). It runs once a
// day on its own, so it works with the Mac off. Every morning it emails one of:
//   ✅ RecallBeagle: website is working
//   ⚠️ RecallBeagle: errors with website, requires your look
// plus yesterday's visits and the last 7 days, from Cloudflare Web Analytics.
//
// "Working" means: today's data refresh ran, every agency source is fresh, the
// main pages, search and scanner load, and a few random recall pages load with
// their official-source link.
//
// Settings (set by deploy-watchdog.sh, never stored in git): ALERT_TO, and the
// secret CF_ANALYTICS_TOKEN (the read-only traffic key). Without the key the
// email still comes, without counts.
import { EmailMessage } from "cloudflare:email";

const SITE = "https://recallbeagle.com";
const FROM = "alerts@recallbeagle.com";
const ACCOUNT = "4b6c72b30e550710fc54ff17bee283fa";
const WEB_ANALYTICS_SITE = "0d61355f8f624e368c84d59b5b70b5c5";
const ACTIONS = "https://github.com/recallhound/recallbeagle/actions";
// The refresh starts at 09:17 UTC and is usually done by 10:00. From 12:00 UTC on,
// the site must have been rebuilt since 08:00 UTC today; before that, since
// 08:00 UTC yesterday. (The daily email runs at 14:00 UTC.)
function refreshDeadline(now = new Date()) {
  const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 8));
  if (now.getUTCHours() < 12) d.setUTCDate(d.getUTCDate() - 1);
  return d;
}
const MAX_SOURCE_AGE_DAYS = 3;
const SOURCES = { cpsc: "CPSC", "fda-food": "FDA food", "fda-drug": "FDA medicine", "fda-device": "FDA devices", nhtsa: "NHTSA" };
const PAGES = [
  ["/", "Let the beagle sniff"],
  ["/scan/", "Hold the barcode inside the frame"],
  ["/cars/", "Car recalls"],
  ["/food/", "Food recalls"],
  ["/medicine/", "Medicine recalls"],
  ["/products/", "Consumer product recalls"],
  ["/about/", "About RecallBeagle"],
  ["/app/", "Get the app"],
];
const RANDOM_RECALLS = 3;
const UA = { "User-Agent": "Mozilla/5.0 (RecallBeagle morning check)" };

async function get(path, method = "GET") {
  let last;
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(SITE + path, { method, headers: UA, cf: { cacheTtl: 0 } });
      return { status: r.status, text: r.ok && method === "GET" ? await r.text() : "" };
    } catch (e) {
      last = e;
      await new Promise(ok => setTimeout(ok, 5000));
    }
  }
  return { status: 0, text: "", error: String(last) };
}
const why = r => r.error || "HTTP " + r.status;

async function checkSite() {
  const problems = [];

  // Data refresh and each agency source
  const s = await get(`/status.json?t=${Date.now()}`);
  let status = null;
  try { status = JSON.parse(s.text); } catch {}
  if (!status) problems.push(`The site's status file didn't load (${why(s)}).`);
  else {
    const hours = (Date.now() - Date.parse(status.builtAt)) / 36e5;
    if (!(Date.parse(status.builtAt) >= refreshDeadline().getTime()))
      problems.push(`Today's data refresh didn't happen: the site was last rebuilt ${Math.round(hours)} hours ago. See ${ACTIONS}`);
    for (const [key, label] of Object.entries(SOURCES)) {
      const src = status.sources && status.sources[key];
      const days = src && src.lastSuccess ? (Date.now() - Date.parse(src.lastSuccess)) / 864e5 : Infinity;
      if (!src) problems.push(`${label} data is missing.`);
      else if (!(days <= MAX_SOURCE_AGE_DAYS))
        problems.push(`${label} data is ${isFinite(days) ? Math.floor(days) + " days" : "too"} old${src.error ? ` (last error: ${src.error})` : ""}.`);
      else if (src.ok === false)
        problems.push(`${label} didn't update on the last refresh, so the site shows the previous day's ${label} data${src.error ? ` (error: ${src.error})` : ""}.`);
    }
  }

  // Main pages
  for (const [path, must] of PAGES) {
    const r = await get(path);
    if (r.status !== 200) problems.push(`${path} didn't load (${why(r)}).`);
    else if (!r.text.includes(must)) problems.push(`${path} is missing its usual text ("${must}").`);
  }

  // Search and the barcode decoder
  const shard = await get("/data/t/ho.json");
  let ids = null;
  try { ids = JSON.parse(shard.text).honda; } catch {}
  if (!Array.isArray(ids) || !ids.length) problems.push("Search isn't returning results.");
  const wasm = await get("/assets/zxing_reader.wasm", "HEAD");
  if (wasm.status !== 200) problems.push("The barcode decoder file (used for iPhone scanning) is missing.");

  // A few random recall pages from the sitemap
  const sm = await get(`/sitemap-${1 + Math.floor(Math.random() * 2)}.xml`);
  const recalls = [...sm.text.matchAll(/<loc>https:\/\/recallbeagle\.com(\/recall\/[^<]+)<\/loc>/g)].map(m => m[1]);
  if (sm.status !== 200) problems.push(`The sitemap didn't load (${why(sm)}).`);
  else if (!recalls.length) problems.push("The sitemap lists no recall pages.");
  for (let i = 0; i < RANDOM_RECALLS && recalls.length; i++) {
    const path = recalls[Math.floor(Math.random() * recalls.length)];
    const r = await get(path);
    if (r.status !== 200) problems.push(`Recall page ${path} didn't load (${why(r)}).`);
    else if (!r.text.includes("Read the official")) problems.push(`Recall page ${path} is missing its link to the government source.`);
  }
  return problems;
}

// --- Traffic (Cloudflare Web Analytics: real browsers, bots left out) ---

// UTC instant of midnight in New York on the given YYYY-MM-DD.
function easternMidnight(ymd) {
  for (const off of [5, 4]) {
    const t = new Date(`${ymd}T0${off}:00:00Z`);
    const h = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(t);
    if (Number(h) === 0) return t;
  }
  return new Date(`${ymd}T05:00:00Z`);
}
const easternYmd = t => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(t);
const addDays = (ymd, n) => new Date(Date.parse(ymd + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);

async function visitsOn(env, ymd) {
  // One day per query: longer ranges come back sampled and miss days.
  // (limit:1 sometimes returns nothing at all, so ask for more and add them up.)
  const query = `query($a:String!,$f:AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject){viewer{accounts(filter:{accountTag:$a}){rumPageloadEventsAdaptiveGroups(limit:100,filter:$f){sum{visits}}}}}`;
  const f = { AND: [
    { datetime_geq: easternMidnight(ymd).toISOString(), datetime_lt: easternMidnight(addDays(ymd, 1)).toISOString() },
    { siteTag: WEB_ANALYTICS_SITE }, { bot: 0 }] };
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { Authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables: { a: ACCOUNT, f } }),
  });
  const d = await r.json();
  if (d.errors && d.errors.length) throw new Error(d.errors[0].message);
  const g = d.data.viewer.accounts[0].rumPageloadEventsAdaptiveGroups;
  return g.reduce((n, x) => n + x.sum.visits, 0);
}

async function traffic(env) {
  if (!env.CF_ANALYTICS_TOKEN) return ["Visit counts: not set up yet."];
  try {
    const yesterday = addDays(easternYmd(new Date()), -1);
    const days = Array.from({ length: 14 }, (_, i) => addDays(yesterday, -i));
    const v = await Promise.all(days.map(d => visitsOn(env, d)));
    const week = v.slice(0, 7).reduce((a, b) => a + b, 0);
    const before = v.slice(7).reduce((a, b) => a + b, 0);
    const label = new Date(yesterday + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });
    return [`Visits yesterday (${label}): ${v[0]}`, `Last 7 days: ${week} (the 7 days before: ${before})`];
  } catch (e) {
    return [`Visit counts: couldn't be read today (${e.message || e}).`];
  }
}

// --- Email ---

const b64 = s => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

async function send(env, subject, lines) {
  const raw = [
    `From: RecallBeagle <${FROM}>`,
    `To: ${env.ALERT_TO}`,
    `Subject: =?UTF-8?B?${b64(subject)}?=`,
    `Message-ID: <${crypto.randomUUID()}@recallbeagle.com>`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "", b64(lines.join("\r\n")).replace(/.{76}/g, "$&\r\n")].join("\r\n");
  await env.ALERT.send(new EmailMessage(FROM, env.ALERT_TO, raw));
}

async function morningNotice(env, test = false) {
  const [problems, counts] = await Promise.all([checkSite(), traffic(env)]);
  const ok = problems.length === 0;
  const subject = (test ? "TEST: " : "") + (ok
    ? "✅ RecallBeagle: website is working"
    : "⚠️ RecallBeagle: errors with website, requires your look");
  const lines = [ok ? "Website is working." : "Errors with website, requires your look:", ""];
  if (!ok) lines.push(...problems.map(p => "- " + p), "");
  lines.push(...counts);
  await send(env, subject, lines);
  return { ok, problems, counts };
}

export default {
  // Test trigger: only exists while deployed with TEST=1 (a private random link).
  async fetch(request, env) {
    const url = new URL(request.url);
    if (env.FORCE_TEST !== "1" || !env.TEST_KEY || url.pathname !== "/" + env.TEST_KEY)
      return new Response("Not found", { status: 404 });
    try {
      return Response.json({ sent: true, ...(await morningNotice(env, true)) });
    } catch (e) {
      return Response.json({ sent: false, error: String(e && (e.stack || e.message) || e) }, { status: 500 });
    }
  },
  async scheduled(event, env, ctx) {
    await morningNotice(env, env.FORCE_TEST === "1");
  },
};
