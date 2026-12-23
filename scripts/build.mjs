// Builds the static site into dist/ from the normalized data in data/cache/.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as esbuild from 'esbuild';
import sharp from 'sharp';
import cfg from './site.config.mjs';
import { ROOT, CACHE_DIR, DIST, readJsonGz, readJson, slugify, log } from './lib/util.mjs';
import { tokenize, CHUNK } from '../src/lib/search.js';
import { catIcon, primaryCat, recallRow } from '../src/lib/icons.js';

const t0 = Date.now();
const BUILD_DATE = new Date();
const TODAY = BUILD_DATE.toISOString().slice(0, 10);

// ---------------------------------------------------------------- data
const SOURCES = ['cpsc', 'fda-food', 'fda-drug', 'fda-device', 'nhtsa'];
let all = [];
for (const s of SOURCES) {
  const recs = readJsonGz(path.join(CACHE_DIR, `${s}.json.gz`), []);
  if (!recs.length) throw new Error(`No data for ${s}. Run npm run fetch first.`);
  all.push(...recs);
}
const status = readJson(path.join(CACHE_DIR, 'status.json'), { sources: {} });
// Newest first. Ties broken by id so ordering is stable between builds.
all.sort((a, b) => (b.date || '').localeCompare(a.date || '') || a.id.localeCompare(b.id));
all.forEach((r, i) => {
  r.idx = i;
  r.path = `/recall/${r.id}/`;
});
log(`records: ${all.length}`);

// ---------------------------------------------------------------- helpers
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const fmtDate = (iso) => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
};
const clipText = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s\S*$/, '') + '…' : s);
const AGENCY = {
  CPSC: { short: 'CPSC', long: 'U.S. Consumer Product Safety Commission', home: 'https://www.cpsc.gov/Recalls' },
  FDA: { short: 'FDA', long: 'U.S. Food and Drug Administration', home: 'https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts' },
  NHTSA: { short: 'NHTSA', long: 'National Highway Traffic Safety Administration', home: 'https://www.nhtsa.gov/recalls' },
};
const CATS = {
  cars: { label: 'Cars', path: '/cars/', listPath: '/cars/recalls/', h1: 'Car recalls', intro: 'Vehicle, tire, equipment and car seat recalls filed with NHTSA since 2010, newest first.' },
  baby: { label: 'Baby gear', path: '/baby-gear/', h1: 'Baby gear recalls', intro: 'Recalls of cribs, strollers, car seats, infant formula and other products for babies and toddlers, from CPSC, FDA and NHTSA.' },
  food: { label: 'Food', path: '/food/', h1: 'Food recalls', intro: 'Food recalls from FDA enforcement reports, newest first.' },
  medicine: { label: 'Medicine', path: '/medicine/', h1: 'Medicine recalls', intro: 'Prescription and over-the-counter drug recalls from FDA enforcement reports, newest first.' },
  pet: { label: 'Pet food', path: '/pet-food/', h1: 'Pet food recalls', intro: 'Pet food and animal feed recalls from FDA enforcement reports, newest first.' },
  devices: { label: 'Medical devices', path: '/medical-devices/', h1: 'Medical device recalls', intro: 'Medical device recalls from FDA enforcement reports, newest first.' },
  products: { label: 'Home & products', path: '/products/', h1: 'Consumer product recalls', intro: 'Recalls of toys, furniture, appliances and other consumer products from the CPSC, newest first.' },
};
const HOME_CHIPS = ['cars', 'baby', 'food', 'medicine', 'pet'];

const ICONS = {
  hound: (c = '#FF8A2B', s = 22) => `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9c0-3 2-5 5-5h3l4 3h2a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2h-3l-1 3v5H9v-4H7"/><path d="M5 9l-2 5 3 1"/><circle cx="14" cy="8" r="0.6" fill="${c}"/></svg>`,
  scan: (c = 'currentColor', s = 22) => `<svg aria-hidden="true" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2"/><path d="M7 8v8M10 8v8M13 8v8M17 8v8"/></svg>`,
  home: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 11l9-7 9 7v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/></svg>',
  heart: '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-7-4.5-7-11a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 6.5-7 11-7 11z"/></svg>',
  search: (c = '#5A6B78') => `<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="${c}" stroke-width="2" stroke-linecap="round"><circle cx="11" cy="11" r="7"/><path d="M20 20l-4-4"/></svg>`,
  back: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  share: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12M7 8l5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/></svg>',
  close: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
  torch: '<svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 2h10v5l-3 4v11h-4V11L7 7z"/><path d="M7 7h10"/></svg>',
};

// ---------------------------------------------------------------- output
fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });
const sitemapUrls = [];
let pageCount = 0;
function write(rel, content, { sitemap = false, lastmod = '' } = {}) {
  const file = path.join(DIST, rel.endsWith('/') ? rel + 'index.html' : rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
  if (rel.endsWith('/') || rel.endsWith('.html')) pageCount++;
  if (sitemap) sitemapUrls.push([rel, lastmod]);
}

// ---------------------------------------------------------------- assets
const ASSETS = path.join(DIST, 'assets');
fs.mkdirSync(ASSETS, { recursive: true });
const built = await esbuild.build({
  entryPoints: { app: path.join(ROOT, 'src/app.js'), scan: path.join(ROOT, 'src/scan.js') },
  bundle: true,
  splitting: true,
  format: 'esm',
  minify: true,
  target: ['safari15', 'chrome100'],
  outdir: ASSETS,
  entryNames: '[name]-[hash]',
  chunkNames: 'c-[hash]',
  metafile: true,
  logLevel: 'warning',
});
const outFor = (entry) => '/' + path.relative(DIST, Object.entries(built.metafile.outputs).find(([, o]) => o.entryPoint === `src/${entry}.js`)[0]).split(path.sep).join('/');
const css = fs.readFileSync(path.join(ROOT, 'src/styles.css'), 'utf8');
const cssHash = crypto.createHash('sha1').update(css).digest('hex').slice(0, 8);
const minCss = (await esbuild.transform(css, { loader: 'css', minify: true })).code;
fs.writeFileSync(path.join(ASSETS, `styles-${cssHash}.css`), minCss);
const A = { css: `/assets/styles-${cssHash}.css`, app: outFor('app'), scan: outFor('scan') };
fs.copyFileSync(path.join(ROOT, 'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm'), path.join(ASSETS, 'zxing_reader.wasm'));

// Icons
const logoSvg = (bg = '#0F2436', pad = 0) => {
  const s = 512, inner = s - pad * 2;
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}"><rect width="${s}" height="${s}" rx="${pad ? 0 : 112}" fill="${bg}"/><g transform="translate(${pad + inner * 0.16} ${pad + inner * 0.16}) scale(${(inner * 0.68) / 24})" fill="none" stroke="#FF8A2B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9c0-3 2-5 5-5h3l4 3h2a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2h-3l-1 3v5H9v-4H7"/><path d="M5 9l-2 5 3 1"/><circle cx="14" cy="8" r="0.6" fill="#FF8A2B"/></g></svg>`);
};
const ICON_DIR = path.join(DIST, 'icons');
fs.mkdirSync(ICON_DIR, { recursive: true });
await sharp(logoSvg()).resize(192, 192).png().toFile(path.join(ICON_DIR, 'icon-192.png'));
await sharp(logoSvg()).resize(512, 512).png().toFile(path.join(ICON_DIR, 'icon-512.png'));
await sharp(logoSvg('#0F2436', 80)).resize(512, 512).png().toFile(path.join(ICON_DIR, 'maskable-512.png'));
await sharp(logoSvg('#0F2436', 40)).resize(180, 180).png().toFile(path.join(DIST, 'apple-touch-icon.png'));
await sharp(logoSvg()).resize(32, 32).png().toFile(path.join(DIST, 'favicon-32.png'));
fs.writeFileSync(path.join(DIST, 'favicon.svg'), logoSvg());
// Social share image
await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="#0F2436"/><g transform="translate(90 170) scale(12)" fill="none" stroke="#FF8A2B" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 9c0-3 2-5 5-5h3l4 3h2a2 2 0 0 1 2 2v1a2 2 0 0 1-2 2h-3l-1 3v5H9v-4H7"/><path d="M5 9l-2 5 3 1"/></g><text x="430" y="300" font-family="Helvetica, Arial, sans-serif" font-weight="800" font-size="92" fill="#fff">RecallBeagle</text><text x="434" y="380" font-family="Helvetica, Arial, sans-serif" font-size="40" fill="#EAF0F3">Is it recalled? Let the beagle sniff.</text></svg>`)).png().toFile(path.join(DIST, 'og.png'));

fs.writeFileSync(
  path.join(DIST, 'manifest.webmanifest'),
  JSON.stringify({
    name: 'RecallBeagle',
    short_name: 'RecallBeagle',
    description: 'Check if a car, product, food or medicine has been recalled. Scan a barcode or VIN.',
    start_url: '/?source=pwa',
    scope: '/',
    display: 'standalone',
    background_color: '#EAF0F3',
    theme_color: '#0F2436',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    shortcuts: [{ name: 'Scan a barcode', url: '/scan/', icons: [{ src: '/icons/icon-192.png', sizes: '192x192' }] }],
  }),
);

// ---------------------------------------------------------------- layout
const adsHead = cfg.adsenseClient
  ? `<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${esc(cfg.adsenseClient)}" crossorigin="anonymous"></script>`
  : '';
function adSlot(slot) {
  if (!cfg.adsenseClient || !slot) return '';
  return `<div class="ad"><ins class="adsbygoogle" style="display:block" data-ad-client="${esc(cfg.adsenseClient)}" data-ad-slot="${esc(slot)}" data-ad-format="auto" data-full-width-responsive="true"></ins><script>(adsbygoogle=window.adsbygoogle||[]).push({});</script></div>`;
}

function page({ title, desc, canonical, body, nav = '', bodyClass = '', script = A.app, noindex = false, extraHead = '' }) {
  const fullTitle = title.includes('RecallBeagle') ? title : `${title} · RecallBeagle`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${esc(fullTitle)}</title>
<meta name="description" content="${esc(clipText(desc, 158))}">
${canonical ? `<link rel="canonical" href="${cfg.origin}${esc(canonical)}">` : ''}
${noindex ? '<meta name="robots" content="noindex">' : ''}
<meta name="theme-color" content="#0F2436">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon-32.png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="RecallBeagle">
<meta name="apple-mobile-web-app-status-bar-style" content="default">
<meta property="og:title" content="${esc(fullTitle)}">
<meta property="og:description" content="${esc(clipText(desc, 200))}">
<meta property="og:type" content="website">
${canonical ? `<meta property="og:url" content="${cfg.origin}${esc(canonical)}">` : ''}
<meta property="og:image" content="${cfg.origin}/og.png">
<meta name="twitter:card" content="summary_large_image">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,800&amp;family=Inter:wght@400;500;600;700&amp;display=swap" rel="stylesheet">
<link rel="stylesheet" href="${A.css}">
${extraHead}${adsHead}
</head>
<body${bodyClass ? ` class="${bodyClass}"` : ''}>
<a class="skip" href="#main">Skip to content</a>
${body}
${bodyClass === 'scan-page' ? '' : bottomNav(nav)}
<script type="module" src="${script}"></script>
${cfg.cfAnalyticsToken ? `<script defer src="https://static.cloudflareinsights.com/beacon.min.js" data-cf-beacon='{"token": "${esc(cfg.cfAnalyticsToken)}"}'></script>` : ''}
</body>
</html>`;
}

function topBar(active = '', dark = false) {
  const l = (href, label, key) => `<a href="${href}"${active === key ? ' aria-current="page"' : ''}>${label}</a>`;
  return `<header class="top${dark ? ' on-dark' : ''}"><a class="brand" href="/" aria-label="RecallBeagle home"><span class="brand-mark">${ICONS.hound()}</span><span class="brand-name">RecallBeagle</span></a>
<nav class="top-links" aria-label="Main">${l('/scan/', 'Scan', 'scan')}${l('/cars/', 'Cars', 'cars')}${l('/food/', 'Food', 'food')}${l('/medicine/', 'Medicine', 'medicine')}${l('/products/', 'Products', 'products')}${l('/my-stuff/', 'My stuff', 'mine')}</nav></header>`;
}

function bottomNav(active) {
  const a = (href, label, icon, key) => `<a href="${href}"${active === key ? ' aria-current="page"' : ''}>${icon}${label}</a>`;
  return `<nav class="nav" aria-label="App">${a('/', 'Home', ICONS.home, 'home')}${a('/scan/', 'Scan', ICONS.scan(), 'scan')}${a('/my-stuff/', 'My stuff', ICONS.heart, 'mine')}</nav>`;
}

function footer() {
  return `<footer class="foot"><a href="/about/">About</a><a href="/contact/">Contact</a><a href="/help/">Help</a><a href="/recalls/">Recalls by month</a><a href="/privacy/">Privacy</a><a href="/terms/">Terms</a><a href="/cars/">Cars</a><a href="/baby-gear/">Baby gear</a><a href="/food/">Food</a><a href="/medicine/">Medicine</a><a href="/pet-food/">Pet food</a><a href="/medical-devices/">Medical devices</a><a href="/products/">Products</a><a href="/app/">Get the app</a>
<p>RecallBeagle republishes public recall information from the CPSC, FDA and NHTSA. It is not affiliated with any government agency. Always check the official notice.</p>
<a class="pmi-badge" href="https://protectmyinterests.org/" title="Protect My Interests: a network of public-records sites">
  <span class="pmi-badge__stamp" aria-hidden="true">P</span>
  <span class="pmi-badge__text">Part of the <b>PROTECT MY INTERESTS</b> network</span>
</a></footer>`;
}

const shell = (inner, active = '') => `<div class="wrap wide">${topBar(active)}<main id="main">${inner}${footer()}</main></div>`;

function rowHtml(r) {
  return recallRow({ path: r.path, title: r.title, sub: r.reasonShort, badge: r.level, source: r.source, date: fmtDate(r.date), cat: primaryCat(r.cats) });
}

// Help guides, in the order they are listed on /help/, the home page and category pages.
const GUIDES = [
  { url: '/help/recalled-product/', title: 'What to do if you own a recalled product', sub: 'Products, medicine, food and cars' },
  { url: '/help/check-car-recalls/', title: 'How to check your car for recalls', sub: 'Find your VIN and get free repairs', cats: ['cars'] },
  { url: '/help/used-car-recalls/', title: 'Check a used car for recalls before you buy', sub: 'What to look up, and what to ask the seller', cats: ['cars'] },
  { url: '/help/do-not-drive/', title: 'Do Not Drive and Park Outside recalls', sub: 'What the warnings mean, and every recall that has one', cats: ['cars'] },
  { url: '/help/recall-classes/', title: 'What recall classes mean', sub: 'FDA Class I, II and III, and CPSC and NHTSA labels', cats: ['food', 'medicine', 'pet-food', 'medical-devices'] },
  { url: '/help/undeclared-allergens/', title: 'Undeclared allergens in food recalls', sub: 'Which allergens come up most, and what to do', cats: ['food'] },
  { url: '/help/food-lot-codes/', title: 'How to match a food package to a recall', sub: 'Lot codes, dates and barcodes', cats: ['food'] },
  { url: '/help/listeria-salmonella-e-coli/', title: 'Listeria, salmonella and E. coli recalls', sub: 'What to do with the food, and symptoms to know', cats: ['food'] },
  { url: '/help/check-medicine-recalls/', title: 'How to check your medicine for a recall', sub: 'Lot numbers, NDC numbers and what to ask the pharmacy', cats: ['medicine'] },
  { url: '/help/why-medicines-are-recalled/', title: 'Why medicines get recalled', sub: 'The most common reasons in FDA records', cats: ['medicine'] },
  { url: '/help/secondhand-baby-gear/', title: 'Check second-hand baby gear for recalls', sub: 'Cribs, sleepers, car seats and more', cats: ['baby-gear'] },
  { url: '/help/lithium-ion-battery-recalls/', title: 'Lithium-ion battery recalls', sub: 'What to do, and why not to use the trash', cats: ['products'] },
  { url: '/help/refund-repair-replace/', title: 'Refund, repair or replacement', sub: 'What a product recall offers, and how to claim it', cats: ['products', 'baby-gear'] },
  { url: '/help/recall-repair-delays/', title: "When a car recall can't be fixed yet", sub: 'Interim letters, the 60-day rule and getting money back', cats: ['cars'] },
  { url: '/help/most-recalled-car-parts/', title: 'Which car parts are recalled most', sub: 'Counts from every NHTSA vehicle recall since 2010', cats: ['cars'] },
];
const HOME_GUIDES = ['recalled-product', 'check-car-recalls', 'food-lot-codes', 'check-medicine-recalls', 'secondhand-baby-gear'].map((k) => GUIDES.find((g) => g.url === `/help/${k}/`));
const guideRow = (g) => `<li><a class="row" href="${g.url}"><span class="row-t"><b>${esc(g.title)}</b><span>${esc(g.sub)}</span></span></a></li>`;
const guidesFor = (path) => GUIDES.filter((g) => !g.cats || g.cats.some((c) => path === `/${c}/`));
const guideSection = (guides) => `<section class="sec"><div class="sec-h"><h2>Recall help</h2><a href="/help/">All guides</a></div><ul class="list one">${guides.map(guideRow).join('')}</ul></section>`;

const searchForm = (value = '', autofocus = false) => `<form class="searchbox" action="/search/" method="get" role="search"><label class="sr" for="q">Search recalls</label>${ICONS.search()}<input id="q" name="q" type="search" value="${esc(value)}" placeholder="Type a product, brand or car" autocomplete="off" enterkeyhint="search"${autofocus ? ' autofocus' : ''}><button type="submit">Search</button></form>`;

// ---------------------------------------------------------------- recall detail pages
const CLASS_NOTE = {
  'Class I': "Class I is the FDA's most serious recall level: use of the product could cause serious health problems or death.",
  'Class II': 'Class II means use of the product may cause temporary or medically reversible health problems, or a remote chance of serious problems.',
  'Class III': 'Class III means use of the product is not likely to cause health problems, but it violates FDA rules.',
};
const FDA_KIND = { food: 'Food', drug: 'Drug', device: 'Medical device' };

function factRows(rows) {
  return `<div class="facts">${rows.filter(([, v]) => v).map(([k, v]) => `<div class="fact"><span>${esc(k)}</span><span>${v}</span></div>`).join('')}</div>`;
}

const makeSlugs = new Map(); // make -> slug
const modelSlugs = new Map(); // make|model -> slug
function makeSlug(make) {
  if (!makeSlugs.has(make)) makeSlugs.set(make, slugify(make));
  return makeSlugs.get(make);
}
function modelSlug(make, model) {
  const k = `${make}|${model}`;
  if (!modelSlugs.has(k)) {
    const base = slugify(model) || 'model';
    let s = base, n = 2;
    const used = new Set([...modelSlugs.entries()].filter(([kk]) => kk.startsWith(make + '|')).map(([, v]) => v));
    while (used.has(s)) s = `${base}-${n++}`;
    modelSlugs.set(k, s);
  }
  return modelSlugs.get(k);
}

function detailPage(r) {
  const ag = AGENCY[r.source];
  const pCat = primaryCat(r.cats);
  const back = CATS[pCat]?.path || '/';
  const done = /Terminated|Completed/.test(r.status);
  const headCls = done ? 'done' : r.cls === 'Class II' ? 'cls-2' : r.cls === 'Class III' ? 'cls-3' : '';
  const tagO = [r.cls, r.status].filter(Boolean).join(' · ') || (r.source === 'NHTSA' ? r.nhtsaType : '');
  let sub = '';
  if (r.source === 'FDA') sub = [FDA_KIND[r.fdaKind], r.firm].filter(Boolean).join(' · ');
  else if (r.source === 'NHTSA') sub = [r.component, r.firm].filter(Boolean).join(' · ');
  else sub = [r.firm, r.units ? `${r.units} units` : ''].filter(Boolean).join(' · ');

  const why = [];
  if (r.source === 'FDA') {
    why.push(`<span class="big">${esc(r.reasonShort || 'Reason not listed')}</span>`);
    if (r.reason && r.reason.length > r.reasonShort.length + 5) why.push(`<p>${esc(r.reason)}</p>`);
    if (CLASS_NOTE[r.cls]) why.push(`<span class="muted">${esc(CLASS_NOTE[r.cls])} <a href="/help/recall-classes/">What recall classes mean</a></span>`);
  } else if (r.source === 'NHTSA') {
    why.push(`<span class="big">${esc(r.component)}</span>`);
    if (r.reason) why.push(`<p>${esc(r.reason)}</p>`);
    if (r.consequence) why.push(`<span class="muted"><b>Consequence:</b> ${esc(r.consequence)}</span>`);
  } else {
    why.push(`<span class="big">${esc(r.reasonShort || 'Hazard')}</span>`);
    if (r.reason && r.reason.trim() !== (r.reasonShort || '').trim()) why.push(`<p>${esc(r.reason)}</p>`);
    if (r.injuries) why.push(`<span class="muted"><b>Incidents/injuries:</b> ${esc(r.injuries)}</span>`);
  }

  let todo;
  if (r.whatToDo) {
    todo = `<p>${esc(r.whatToDo)}</p>${r.contact ? `<span class="muted" style="color:#C9D5DD"><b>Contact:</b> ${esc(r.contact)}</span>` : ''}`;
  } else {
    todo = `<p>The ${ag.short} record does not include instructions for consumers. Check the recall notice from ${esc(r.firm || 'the recalling firm')}, or contact the firm or the store where you bought it.</p>`;
  }

  const facts = [
    ['Recall started', fmtDate(r.date)],
    r.source === 'FDA' && r.reportDate && r.reportDate !== r.date ? ['FDA report', fmtDate(r.reportDate)] : null,
    r.ownerNotified ? ['Owners notified', fmtDate(r.ownerNotified)] : null,
    r.status ? ['Status', esc(r.status) + (r.terminated && done ? ` (${fmtDate(r.terminated)})` : '')] : null,
    [r.source === 'NHTSA' ? 'Manufacturer' : 'Recalling firm', esc(r.firm) + (r.firmPlace ? `<br><span style="font-weight:400;color:#3B4D5C">${esc(r.firmPlace)}</span>` : '')],
    r.units ? ['Units', esc(r.units)] : null,
    r.distribution ? ['Where it went', esc(clipText(r.distribution, 400))] : null,
    r.soldAt ? ['Where it was sold', esc(clipText(r.soldAt.replace(/^Sold (Online )?At:?\s*/i, ''), 400))] : null,
    r.countries?.length ? ['Made in', esc(r.countries.join(', '))] : null,
    r.campaign ? ['NHTSA campaign', esc(r.campaign)] : null,
    r.mfrCampaign ? ['Manufacturer campaign', esc(r.mfrCampaign)] : null,
    r.recallNumber ? ['CPSC recall number', esc(r.recallNumber)] : null,
    r.upcs?.length ? ['UPC', esc(r.upcs.slice(0, 12).join(', ') + (r.upcs.length > 12 ? ` and ${r.upcs.length - 12} more` : ''))] : null,
    ['Source', `<a href="${esc(r.sourceUrl)}" rel="noopener">${ag.short}${r.source === 'FDA' ? ' Enforcement Report' : ''}</a>`],
  ].filter(Boolean);

  let productsCard = '';
  if (r.source === 'FDA') {
    const items = r.products.map((p) => `<li><b>${esc(p.name)}</b>${p.detail && p.detail !== p.name ? `<span>${esc(p.detail)}</span>` : ''}${p.codes ? `<div class="codes"><b style="display:inline">Codes:</b> ${esc(p.codes)}</div>` : ''}${p.qty ? `<div class="codes">Quantity: ${esc(p.qty)}</div>` : ''}${r.products.length > 1 && p.cls ? `<div class="codes">${esc(p.cls)} · ${esc(p.number)}</div>` : ''}</li>`);
    const head = items.slice(0, 25).join('');
    const rest = items.slice(25);
    productsCard = `<section class="card" aria-labelledby="ph"><h2 class="lbl" id="ph">${r.products.length === 1 ? 'The product' : `${r.products.length} products`}</h2><ul class="prods">${head}</ul>${rest.length ? `<details><summary>Show ${rest.length} more</summary><ul class="prods">${rest.join('')}</ul></details>` : ''}</section>`;
  } else if (r.source === 'CPSC') {
    const imgs = r.images?.length ? `<div class="imgs">${r.images.map((i) => `<img src="${esc(i.url)}" alt="${esc(i.caption || r.title)}" loading="lazy" width="140" height="140" referrerpolicy="no-referrer">`).join('')}</div>` : '';
    const prods = r.products.filter((p) => p.name || p.detail).map((p) => `<li><b>${esc(p.name)}</b>${p.detail ? `<span>${esc(p.detail)}</span>` : ''}${p.qty ? `<div class="codes">Units: ${esc(p.qty)}</div>` : ''}</li>`).join('');
    productsCard = `<section class="card" aria-labelledby="ph"><h2 class="lbl" id="ph">The product</h2>${imgs}${r.description ? `<p>${esc(r.description)}</p>` : ''}${prods ? `<ul class="prods">${prods}</ul>` : ''}</section>`;
  } else {
    const vs = r.vehicles
      .slice()
      .sort((a, b) => a.make.localeCompare(b.make) || a.model.localeCompare(b.model))
      .map((v) => {
        const years = v.years.length ? (v.years.length > 6 ? `${v.years[0]}–${v.years[v.years.length - 1]}` : v.years.join(', ')) : '';
        const label = `${esc(prettyName(v.make))} ${esc(prettyName(v.model))}${years ? ` <span class="codes">(${years})</span>` : ''}`;
        return r.nhtsaType === 'Vehicle' ? `<li><a href="/cars/${makeSlug(v.make)}/${modelSlug(v.make, v.model)}/">${label}</a></li>` : `<li>${label}</li>`;
      });
    productsCard = `<section class="card" aria-labelledby="ph"><h2 class="lbl" id="ph">${r.nhtsaType === 'Vehicle' ? 'Vehicles covered' : 'Products covered'}</h2><ul class="prods">${vs.slice(0, 60).join('')}</ul>${vs.length > 60 ? `<details><summary>Show ${vs.length - 60} more</summary><ul class="prods">${vs.slice(60).join('')}</ul></details>` : ''}${r.nhtsaType === 'Vehicle' ? '<p class="muted">Not every vehicle of these models and years is included. Check your VIN at NHTSA or with a dealer.</p>' : ''}</section>`;
  }

  const save = esc(JSON.stringify({ type: 'recall', path: r.path, title: r.title, sub: r.reasonShort }));
  const notes = r.notes ? `<section class="card"><h2 class="lbl">Notes</h2><p>${esc(r.notes)}</p></section>` : '';
  const body = `<div class="rhead ${headCls}"><div class="wrap">
<div class="rbar"><a class="circ" href="${back}" aria-label="Back to ${esc(CATS[pCat]?.label || 'home')}">${ICONS.back}</a><button class="circ" type="button" data-share aria-label="Share">${ICONS.share}</button></div>
<div class="tags"><span class="tag-w">${r.level === 'RECALLED' || /^CLASS/.test(r.level) ? 'RECALLED' : esc(r.level)}</span>${tagO ? `<span class="tag-o">${esc(tagO)}</span>` : ''}</div>
<h1>${esc(r.title)}</h1>
<p>${esc(sub)}</p>
</div></div>
<div class="wrap"><main id="main">
<div class="cards">
${r.flags?.length ? `<div class="flag" role="note">${esc(r.flags.join(' '))}</div>` : ''}
<section class="card" aria-labelledby="why"><h2 class="lbl" id="why">Why it was pulled</h2>${why.join('')}</section>
<section class="card card-dark" aria-labelledby="todo"><h2 class="lbl" id="todo">What to do</h2>${todo}<a href="${r.source === 'NHTSA' ? '/help/check-car-recalls/' : '/help/recalled-product/'}" style="font-size:13px">${r.source === 'NHTSA' ? 'How to check your car and get free repairs' : 'More on what to do with a recalled product'}</a>${r.source === 'NHTSA' && r.flags?.length ? '<br><a href="/help/do-not-drive/" style="font-size:13px">What Do Not Drive and Park Outside mean</a>' : ''}</section>
${adSlot(cfg.adSlotDetail)}
${factRows(facts)}
${productsCard}
${notes}
<button class="btn btn-orange btn-block" type="button" data-save="${save}"><span data-label>Save to My stuff</span></button>
<a class="btn btn-ghost btn-block" href="${esc(r.sourceUrl)}" rel="noopener">Read the official ${ag.short} record</a>
</div>
<p class="disclaimer">Source: ${ag.long}. RecallBeagle shows what the agency published and does not add to it. Details can change; the official record is the final word. Page updated ${fmtDate(TODAY)}.</p>
${footer()}
</main></div>`;
  const descText = `${r.title}: ${r.reasonShort}. ${r.source} recall${r.date ? ` from ${fmtDate(r.date)}` : ''}${r.firm ? `, ${r.firm}` : ''}. What happened, what to do and the official source.`;
  // Structured data for search engines and AI tools. Facts only, straight from the agency record.
  const ld = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: `${r.title} recall`,
      description: clipText(descText, 300),
      url: cfg.origin + r.path,
      ...(r.date ? { datePublished: r.date } : {}),
      dateModified: TODAY,
      isBasedOn: r.sourceUrl,
      sourceOrganization: { '@type': 'GovernmentOrganization', name: ag.long, url: ag.home },
      // 'Thing', not 'Product': Google treats Product as a shopping listing and flags it
      // unless it has offers, reviews or ratings, which a recall page must never carry.
      about: { '@type': 'Thing', name: r.title },
      ...(r.firm ? { mentions: { '@type': 'Organization', name: r.firm } } : {}),
      publisher: { '@type': 'Organization', name: 'RecallBeagle', url: cfg.origin + '/' },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'RecallBeagle', item: cfg.origin + '/' },
        ...(CATS[pCat] ? [{ '@type': 'ListItem', position: 2, name: CATS[pCat].label, item: cfg.origin + CATS[pCat].path }] : []),
        { '@type': 'ListItem', position: CATS[pCat] ? 3 : 2, name: clipText(r.title, 80), item: cfg.origin + r.path },
      ],
    },
  ];
  const extraHead = ld.map((o) => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, '\\u003c')}</script>`).join('');
  return page({ title: `${clipText(r.title, 70)} recall`, desc: descText, canonical: r.path, body, nav: '', extraHead });
}

// Same casing logic as the NHTSA source, for make/model labels.
const KEEP_CASE = new Set(['Kia', 'Ram', 'Fiat', 'Ford', 'Audi', 'Mini', 'Jeep', 'Ion', 'Ace']);
function prettyName(m) {
  return String(m || '')
    .trim()
    .split(/\s+/)
    .map((w) => {
      if (/[a-z]/.test(w) || /\d/.test(w)) return w;
      const t = w.charAt(0) + w.slice(1).toLowerCase();
      if (KEEP_CASE.has(t)) return t;
      if (w.replace(/[^A-Z]/g, '').length <= 3) return w;
      return t.replace(/([-/(])([a-z])/g, (_, a, b) => a + b.toUpperCase());
    })
    .join(' ');
}

// Pre-assign vehicle slugs in a stable order so links match pages.
// NHTSA spells some makes several ways ("MERCEDES-BENZ", "MERCEDES BENZ"). They share one web address, so
// use the most common spelling for all of them; otherwise one spelling's pages overwrite the other's.
{
  const spellings = new Map(); // slug -> Map(make -> recall count)
  for (const r of all) {
    if (r.source !== 'NHTSA' || r.nhtsaType !== 'Vehicle') continue;
    for (const make of new Set(r.vehicles.map((v) => v.make))) {
      const s = slugify(make);
      if (!spellings.has(s)) spellings.set(s, new Map());
      spellings.get(s).set(make, (spellings.get(s).get(make) || 0) + 1);
    }
  }
  const canon = new Map();
  for (const m of spellings.values()) {
    const best = [...m.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
    for (const make of m.keys()) if (make !== best) canon.set(make, best);
  }
  for (const r of all) {
    if (r.source !== 'NHTSA' || r.nhtsaType !== 'Vehicle' || !r.vehicles.some((v) => canon.has(v.make))) continue;
    const merged = new Map();
    for (const v of r.vehicles) {
      const make = canon.get(v.make) || v.make;
      const k = `${make}|${v.model}`;
      const prev = merged.get(k);
      merged.set(k, { ...v, make, years: [...new Set([...(prev?.years || []), ...v.years])].sort((a, b) => a - b) });
    }
    r.vehicles = [...merged.values()];
  }
}
const vehicleIndex = new Map(); // make -> Map(model -> Set(record))
for (const r of all) {
  if (r.source !== 'NHTSA' || r.nhtsaType !== 'Vehicle') continue;
  for (const v of r.vehicles) {
    if (!vehicleIndex.has(v.make)) vehicleIndex.set(v.make, new Map());
    const mm = vehicleIndex.get(v.make);
    if (!mm.has(v.model)) mm.set(v.model, new Map());
    mm.get(v.model).set(r.id, { r, years: v.years });
  }
}
for (const make of [...vehicleIndex.keys()].sort()) {
  makeSlug(make);
  for (const model of [...vehicleIndex.get(make).keys()].sort()) modelSlug(make, model);
}

for (const r of all) write(r.path, detailPage(r), { sitemap: true, lastmod: r.updated || r.date });
log(`detail pages: ${all.length}`);

// ---------------------------------------------------------------- list pages
function listPages({ base, records, h1, intro, crumbs = '', canonicalFirst = base, nav = '', active = '', head = '', tail = '' }) {
  const per = cfg.pageSize;
  const pages = Math.max(1, Math.ceil(records.length / per));
  for (let p = 1; p <= pages; p++) {
    const slice = records.slice((p - 1) * per, p * per);
    const url = p === 1 ? canonicalFirst : `${base}page/${p}/`;
    const prev = p > 1 ? (p === 2 ? canonicalFirst : `${base}page/${p - 1}/`) : '';
    const next = p < pages ? `${base}page/${p + 1}/` : '';
    const rows = slice.map(rowHtml);
    if (rows.length > 20 && cfg.adsenseClient && cfg.adSlotList) rows.splice(20, 0, `<li>${adSlot(cfg.adSlotList)}</li>`);
    const inner = `${crumbs}<div class="ph"><h1>${esc(h1)}${p > 1 ? ` <span style="font-size:.6em;color:#3B4D5C">page ${p}</span>` : ''}</h1>${p === 1 ? `<p>${esc(intro)}</p>` : ''}</div>
${p === 1 ? head : ''}
<p class="status">${records.length.toLocaleString('en-US')} recalls · page ${p} of ${pages}</p>
<ul class="list">${rows.join('')}</ul>
<nav class="pager" aria-label="Pages">${prev ? `<a class="btn btn-ghost" href="${prev}" rel="prev">Newer</a>` : '<span></span>'}${next ? `<a class="btn btn-ghost" href="${next}" rel="next">Older</a>` : ''}</nav>${p === 1 ? tail : ''}`;
    write(url, page({ title: p === 1 ? h1 : `${h1}, page ${p}`, desc: intro, canonical: url, body: shell(inner, active), nav }), { sitemap: true, lastmod: slice[0]?.updated || TODAY });
  }
}

for (const [key, c] of Object.entries(CATS)) {
  const recs = all.filter((r) => r.cats.includes(key));
  if (key === 'cars') {
    listPages({ base: c.listPath, records: recs, h1: 'All car recalls', intro: c.intro, crumbs: `<p class="crumbs"><a href="/cars/">Cars</a></p>`, active: 'cars' });
  } else {
    const chips = `<div class="chips" style="margin-bottom:10px">${Object.entries(CATS).filter(([k]) => k !== key).map(([, cc]) => `<a class="chip" href="${cc.path}">${esc(cc.label)}</a>`).join('')}</div>`;
    listPages({ base: c.path, records: recs, h1: c.h1, intro: c.intro, active: key, head: chips, tail: guideSection(guidesFor(c.path)) });
  }
  c.count = recs.length;
}

// Cars hub, make pages, model pages
{
  const makes = [...vehicleIndex.entries()].map(([make, models]) => {
    const ids = new Set();
    for (const m of models.values()) for (const id of m.keys()) ids.add(id);
    return { make, models, count: ids.size };
  });
  makes.sort((a, b) => b.count - a.count || a.make.localeCompare(b.make));
  const top = makes.slice(0, 40);
  const carRecs = all.filter((r) => r.cats.includes('cars'));
  const hub = `<div class="ph"><h1>Car recalls</h1><p>${esc(CATS.cars.intro)} Scan your VIN for the newest list straight from NHTSA.</p></div>
<a class="sniff" href="/scan/?mode=vin"><span class="sniff-ic">${ICONS.scan('#FF8A2B', 30)}</span><span class="sniff-t"><b>Scan your VIN</b><span>Door jamb or windshield barcode</span></span></a>
<section class="sec"><div class="sec-h"><h2>Pick a make</h2><a href="/cars/makes/">All ${makes.length} makes</a></div><ul class="grid-links">${top.map((m) => `<li><a href="/cars/${makeSlug(m.make)}/">${esc(prettyName(m.make))}<small>${m.count}</small></a></li>`).join('')}</ul></section>
<section class="sec"><div class="sec-h"><h2>Fresh scent</h2><a href="/cars/recalls/">All car recalls</a></div><ul class="list">${carRecs.slice(0, 15).map(rowHtml).join('')}</ul></section>
${guideSection(guidesFor('/cars/'))}`;
  write('/cars/', page({ title: 'Car recalls by make and model', desc: 'Look up vehicle recalls by make, model and year, or scan your VIN. Data from NHTSA, updated daily.', canonical: '/cars/', body: shell(hub, 'cars') }), { sitemap: true, lastmod: TODAY });

  const alpha = [...makes].sort((a, b) => a.make.localeCompare(b.make));
  write('/cars/makes/', page({ title: 'All vehicle makes with recalls', desc: 'Every vehicle make with NHTSA recalls since 2010.', canonical: '/cars/makes/', body: shell(`<p class="crumbs"><a href="/cars/">Cars</a></p><div class="ph"><h1>All makes</h1><p>Vehicle makes with NHTSA recalls since 2010. The number is how many recalls name that make.</p></div><ul class="grid-links">${alpha.map((m) => `<li><a href="/cars/${makeSlug(m.make)}/">${esc(prettyName(m.make))}<small>${m.count}</small></a></li>`).join('')}</ul>`, 'cars') }), { sitemap: true, lastmod: TODAY });

  // A make or model page that lists a single recall only repeats that recall's own page.
  // Visitors can still use it, but it is marked noindex and left out of the sitemap (hard rule 4: no thin pages).
  const isThin = (count) => count < 2;
  let modelPages = 0;
  let thinMakes = 0;
  let thinModels = 0;
  for (const m of makes) {
    const mk = prettyName(m.make);
    const ms = makeSlug(m.make);
    const models = [...m.models.entries()].map(([model, recs]) => ({ model, recs, count: recs.size })).sort((a, b) => a.model.localeCompare(b.model));
    const makeRecs = [...new Map(models.flatMap((x) => [...x.recs.values()].map((v) => [v.r.id, v.r]))).values()].sort((a, b) => a.idx - b.idx);
    const inner = `<p class="crumbs"><a href="/cars/">Cars</a> › <a href="/cars/makes/">Makes</a></p><div class="ph"><h1>${esc(mk)} recalls</h1><p>${makeRecs.length} NHTSA recall${makeRecs.length === 1 ? '' : 's'} since 2010 name ${esc(mk)} vehicles. Pick a model to see recalls by year.</p></div>
<ul class="grid-links">${models.map((x) => `<li><a href="/cars/${ms}/${modelSlug(m.make, x.model)}/">${esc(prettyName(x.model))}<small>${x.count}</small></a></li>`).join('')}</ul>
<section class="sec"><div class="sec-h"><h2>Newest ${esc(mk)} recalls</h2></div><ul class="list">${makeRecs.slice(0, 30).map(rowHtml).join('')}</ul></section>`;
    write(`/cars/${ms}/`, page({ title: `${mk} recalls`, desc: `${mk} vehicle recalls from NHTSA, by model and year. ${makeRecs.length} recalls since 2010.`, canonical: `/cars/${ms}/`, noindex: isThin(makeRecs.length), body: shell(inner, 'cars') }), { sitemap: !isThin(makeRecs.length), lastmod: makeRecs[0]?.date || TODAY });
    if (isThin(makeRecs.length)) thinMakes++;

    for (const x of models) {
      const md = prettyName(x.model);
      const url = `/cars/${ms}/${modelSlug(m.make, x.model)}/`;
      const byYear = new Map();
      const noYear = [];
      for (const { r, years } of x.recs.values()) {
        if (!years.length) noYear.push(r);
        for (const y of years) {
          if (!byYear.has(y)) byYear.set(y, []);
          byYear.get(y).push(r);
        }
      }
      const years = [...byYear.keys()].sort((a, b) => b - a);
      const sections = years
        .map((y) => `<section class="sec" id="y${y}"><div class="sec-h"><h2>${y} ${esc(mk)} ${esc(md)}</h2><span>${byYear.get(y).length} recall${byYear.get(y).length === 1 ? '' : 's'}</span></div><ul class="list">${byYear.get(y).sort((a, b) => a.idx - b.idx).map(rowHtml).join('')}</ul></section>`)
        .join('');
      const span = years.length ? (years.length > 1 ? `${years[years.length - 1]}–${years[0]}` : `${years[0]}`) : '';
      const inner = `<p class="crumbs"><a href="/cars/">Cars</a> › <a href="/cars/${ms}/">${esc(mk)}</a></p><div class="ph"><h1>${esc(mk)} ${esc(md)} recalls</h1><p>${x.count} NHTSA recall${x.count === 1 ? '' : 's'} since 2010${span ? ` covering model years ${span}` : ''}. A recall may cover only some vehicles of a model year; check your VIN to be sure.</p></div>
<a class="btn btn-navy btn-block" href="/scan/?mode=vin">Check my VIN</a>
${years.length > 1 ? `<nav class="yearnav" aria-label="Model years">${years.map((y) => `<a href="#y${y}">${y}</a>`).join('')}</nav>` : ''}
${sections}${noYear.length ? `<section class="sec"><div class="sec-h"><h2>Model year not listed</h2></div><ul class="list">${noYear.map(rowHtml).join('')}</ul></section>` : ''}`;
      write(url, page({ title: `${mk} ${md} recalls${span ? ` (${span})` : ''}`, desc: `${x.count} ${mk} ${md} recalls from NHTSA${span ? `, model years ${span}` : ''}. See each recall by year, what's wrong and what to do.`, canonical: url, noindex: isThin(x.count), body: shell(inner, 'cars') }), { sitemap: !isThin(x.count), lastmod: [...x.recs.values()].map((v) => v.r.date).sort().pop() || TODAY });
      modelPages++;
      if (isThin(x.count)) thinModels++;
    }
  }
  log(`makes: ${makes.length}, model pages: ${modelPages}; kept out of search engines (one recall only): ${thinMakes} makes, ${thinModels} models`);
}

// ---------------------------------------------------------------- home
{
  const fresh = all.filter((r) => r.date <= TODAY).slice(0, 10);
  const lastData = Object.values(status.sources).map((s) => s.lastSuccess).filter(Boolean).sort().pop();
  const total = all.length.toLocaleString('en-US');
  const updated = fmtDate((lastData || TODAY).slice(0, 10));
  const top = `<div class="navy"><div class="wrap wide">${topBar('home', true)}</div></div>`;
  const hero = `<section class="navy hero-a"><div class="wrap wide"><div class="hero-l"><h1>Is it recalled?<br><span>Let the beagle sniff.</span></h1><p>Cars, car seats, food and medicine, checked against federal recall lists every day.</p></div>
<div class="hero-r"><a class="sniff" href="/scan/"><span class="sniff-ic">${ICONS.scan('#FF8A2B', 30)}</span><span class="sniff-t"><b>Sniff it out</b><span>Scan a barcode or a car's VIN</span></span></a>
${searchForm()}
<dl class="stats"><div><dt>Recalls tracked</dt><dd>${total}</dd></div><div><dt>Checked</dt><dd>Daily</dd></div><div><dt>Updated</dt><dd>${updated.replace(/, \d{4}$/, '')}</dd></div></dl>
<p class="stats-src">From the CPSC, FDA and NHTSA</p></div></div></section>`;
  const chips = `<div class="chips icons">${HOME_CHIPS.map((k) => `<a class="chip" href="${CATS[k].path}">${catIcon(k, 18)}${esc(CATS[k].label)}</a>`).join('')}</div>`;
  const feed = `<section class="sec"><div class="sec-h"><h2>Fresh scent</h2><span>Updated ${updated}</span></div><ul class="list one">${fresh.map(rowHtml).join('')}</ul></section>`;
  const browse = `<section class="sec"><div class="sec-h"><h2>Browse by kind</h2></div><ul class="tiles">${Object.entries(CATS).map(([k, c]) => `<li><a href="${c.path}"><span class="row-ic">${catIcon(k)}</span><span>${esc(c.label)}<small>${c.count.toLocaleString('en-US')} recalls</small></span></a></li>`).join('')}</ul>
<a class="vin-card" href="/scan/?mode=vin"><b>Check your car by VIN</b><span>Scan the barcode in the driver's door jamb. The beagle reads the make, model and year and lists NHTSA recalls for them.</span></a></section>`;
  const body = `${top}<main id="main">${hero}<div class="wrap wide">${chips}<div class="home-cols">${feed}<div>${browse}${guideSection(HOME_GUIDES)}</div></div>${footer()}</div></main>`;
  write('/', page({ title: 'RecallBeagle: Is it recalled? Scan a barcode or VIN', desc: 'Check if a car, car seat, food, medicine or product has been recalled. Scan a barcode or VIN, or search federal recall lists from the CPSC, FDA and NHTSA, updated daily.', canonical: '/', body, nav: 'home', extraHead: `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', '@type': 'WebSite', name: 'RecallBeagle', url: cfg.origin + '/', potentialAction: { '@type': 'SearchAction', target: `${cfg.origin}/search/?q={query}`, 'query-input': 'required name=query' } })}</script>` }), { sitemap: true, lastmod: TODAY });
}

// ---------------------------------------------------------------- search, scan, my stuff, static pages
write('/search/', page({
  title: 'Search recalls',
  desc: 'Search CPSC, FDA and NHTSA recalls by product, brand, car, model or barcode.',
  canonical: '/search/',
  noindex: true,
  body: shell(`<div class="ph"><h1>Search recalls</h1></div>${searchForm('', false)}
<p class="status" id="search-status" role="status"></p>
<ul class="list" id="results"></ul>
<div class="empty" id="noresults" hidden><h2>No recalls found for this search</h2><p>RecallBeagle found no recalls matching “<span id="noresults-q"></span>”. That does not mean no recall exists.</p><ul><li>Try the product name, brand, model number or lot number.</li><li>Try fewer words, or a different spelling.</li><li>For a car, scan or type the VIN on the <a href="/scan/?mode=vin">scanner</a>.</li></ul><p>Official lists: <a href="https://www.cpsc.gov/Recalls">CPSC</a> · <a href="https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts">FDA</a> · <a href="https://www.fsis.usda.gov/recalls">USDA (meat, poultry, eggs)</a> · <a href="https://www.nhtsa.gov/recalls">NHTSA</a></p></div>`),
}));

write('/scan/', page({
  title: 'Scan a barcode or VIN',
  desc: 'Scan a product barcode or a car VIN with your phone camera to check for recalls.',
  canonical: '/scan/',
  bodyClass: 'scan-page',
  script: A.scan,
  body: `<div class="scanner"><header class="scan-top"><a class="circ" id="close" href="/" aria-label="Close scanner">${ICONS.close}</a><h1>Sniffing…</h1><span style="width:44px;display:flex"><button class="circ" id="torch" type="button" aria-label="Flashlight" aria-pressed="false" hidden>${ICONS.torch}</button></span></header>
<div class="seg"><div role="group" aria-label="What are you scanning"><button type="button" data-mode="upc" aria-pressed="true">Product barcode</button><button type="button" data-mode="vin" aria-pressed="false">Car VIN</button></div></div>
<main id="main" class="view"><video id="cam" playsinline muted autoplay aria-label="Camera view"></video>
<div class="frame" id="frame" aria-hidden="true"><i></i><i></i><i></i><i></i><div class="sweep"></div></div>
<div class="camoff" id="camoff" hidden><p>Starting the camera…</p><button class="btn btn-orange" id="camstart" type="button">Turn on camera</button></div>
<p class="hint" id="hint">Hold the barcode inside the frame</p></main>
<section class="sheet" id="sheet" aria-live="polite"></section>
<input type="file" id="photo" accept="image/*" capture="environment" hidden>
</div>`,
}), { sitemap: true, lastmod: TODAY });

write('/my-stuff/', page({
  title: 'My stuff',
  desc: 'Recalls and cars you saved on this device.',
  canonical: '/my-stuff/',
  noindex: true,
  nav: 'mine',
  body: shell(`<div class="ph"><h1>My stuff</h1><p>Recalls and cars you saved. They stay on this device only.</p></div><ul class="list" id="mystuff"></ul><div class="empty" id="mystuff-empty" hidden><h2>Nothing saved yet</h2><p>Tap “Save to My stuff” on a recall, or save your car after a VIN scan. Saved cars are checked against NHTSA each time you open this page.</p><p><a class="btn btn-orange" href="/scan/?mode=vin">Scan my VIN</a></p></div>`, 'mine'),
}));

// "Get the app": steps to add RecallBeagle to a home screen. Linked from the footer; not in the sitemap.
{
  const K = (t) => `<b class="ga-key">${t}</b>`;
  const SHARE = `<svg class="ga-icon" viewBox="0 0 20 24" width="16" height="19" role="img" aria-label="Share button"><path d="M10 2v13M5.5 6.5 10 2l4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M6.5 10H3.5v12h13V10h-3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>`;
  const inner = `<div class="ga-hero"><img src="/icons/icon-192.png" alt="" width="84" height="84"><div class="ph"><h1>Get the app</h1><p>Keep the beagle in your pocket. Put RecallBeagle on your home screen and one tap opens the barcode and VIN scanner. No app store, nothing to pay.</p></div></div>
<div class="ga" id="ga" data-url="${cfg.origin}/app/">
<section class="ga-box ga-only ga-done" aria-live="polite"><h2>You're all set</h2>
<p>RecallBeagle is on your home screen. Tap its icon any time to sniff out a recall.</p><p><a class="btn btn-orange" href="/scan/">Sniff it out</a></p></section>
<section class="ga-box ga-only ga-inapp"><h2>Open this page in your browser first</h2>
<p>You're reading this inside <span id="gaInApp">another app</span>, which can't add icons to your home screen. Tap the menu (${K('⋯')} or ${K('⋮')}) and choose ${K('Open in browser')} (it may say ${K('Open in Safari')} or ${K('Open in Chrome')}). Or copy the link below and paste it into your browser.</p></section>
<section class="ga-box ga-only ga-desk"><h2>Open this on your phone</h2>
<p>The scanner works best on a phone. On your phone, go to <b>recallbeagle.com/app</b> and follow the steps there, or use the buttons below to send yourself the link.</p>
<div class="ga-mac"><p>To put it in this Mac's Dock: in Safari, choose ${K('File')} → ${K('Add to Dock')}, then click ${K('Add')}.</p></div>
<div class="ga-pc"><p>Or add it to this computer:</p><p class="ga-install" hidden><button type="button" class="btn btn-orange ga-install">Add to home screen</button></p></div></section>
<section class="ga-box ga-and"><h2>On Android</h2>
<p class="ga-install" hidden><button type="button" class="btn btn-orange ga-install">Add to home screen</button></p>
<ol class="ga-chr"><li>Tap the menu ${K('⋮')} at the top right of Chrome.</li><li>Tap ${K('Add to Home screen')} or ${K('Install app')}.</li><li>Tap ${K('Install')} (or ${K('Add')}).</li></ol>
<ol class="ga-sam"><li>Tap the menu ${K('☰')} at the bottom right.</li><li>Tap ${K('Add page to')}, then ${K('Home screen')}.</li><li>Tap ${K('Add')}.</li></ol></section>
<section class="ga-box ga-ios"><h2 id="gaIosH">On iPhone or iPad</h2>
<p class="ga-note">Apple doesn't allow an install button, so it takes three taps:</p>
<ol class="ga-saf"><li>Tap ${K('⋯')} beside the address bar, then ${K('Share')}. <span class="ga-alt" id="gaIosAlt">On older iPhones, tap the Share button ${SHARE} in the toolbar instead.</span></li>
<li>Scroll down and tap ${K('Add to Home Screen')} (it may be under ${K('View More')}).</li><li>Leave ${K('Open as Web App')} on, and tap ${K('Add')}.</li></ol>
<ol class="ga-other"><li>In <span id="gaIosApp">your browser</span>, tap the Share button ${SHARE} beside the address bar (in Firefox, it is in the ${K('☰')} menu).</li>
<li>Tap ${K('Add to Home Screen')}.</li><li>Tap ${K('Add')}.</li></ol></section>
<p class="ga-share"><button type="button" class="btn btn-navy" id="gaShare" hidden>Share this page</button><button type="button" class="btn btn-ghost" id="gaCopy">Copy link</button></p>
</div>`;
  write('/app/', page({ title: 'Get the app', desc: 'Add RecallBeagle to your phone’s home screen: one tap opens the barcode and VIN recall scanner. No app store needed.', canonical: '/app/', body: shell(inner) }));
}

const staticPage = (url, title, desc, html) => write(url, page({ title, desc, canonical: url, body: shell(`<div class="ph"><h1>${esc(title)}</h1></div><div class="prose">${html}</div>`) }), { sitemap: true, lastmod: TODAY });

staticPage('/about/', 'About RecallBeagle', 'What RecallBeagle is and where its recall data comes from.', `
<p>RecallBeagle is a free tool for checking whether a car, product, food or medicine has been recalled. Search by name, or scan a barcode or VIN with your phone.</p>
<h2>Where the data comes from</h2>
<p>Every recall on RecallBeagle comes from a U.S. government source, and every recall page links to it:</p>
<p><b>CPSC</b> (U.S. Consumer Product Safety Commission): toys, cribs, appliances, furniture and other consumer products, through the <a href="https://www.saferproducts.gov/">SaferProducts.gov</a> recall data service.<br>
<b>FDA</b> (U.S. Food and Drug Administration): food, drug and medical device recalls from the weekly FDA Enforcement Report, through <a href="https://open.fda.gov/">openFDA</a>.<br>
<b>NHTSA</b> (National Highway Traffic Safety Administration): vehicle, tire, equipment and car seat recalls, from NHTSA's public recall data and its <a href="https://vpic.nhtsa.dot.gov/api/">vPIC</a> VIN decoder.</p>
<p>RecallBeagle checks these sources every day. Meat, poultry and egg recalls from USDA are not included yet; see <a href="https://www.fsis.usda.gov/recalls">USDA FSIS</a> for those.</p>
<h2>What RecallBeagle does and doesn't do</h2>
<p>RecallBeagle reports what the agency published. It does not rate products or companies. If a search or scan finds no recall, that only means none of these lists matched; it is not a statement that a product is safe. Recall notices often leave out barcodes, so try searching by name, model or lot number too.</p>
<h2>Who runs RecallBeagle</h2>
<p>RecallBeagle is an independent website and part of the <a href="https://protectmyinterests.org/">Protect My Interests</a> network of public-records sites. It is not affiliated with, or endorsed by, any government agency, and no company pays to be listed, left out or described differently.</p>
<p>${cfg.adsenseClient ? 'It is free to use and supported by ads.' : 'It is free to use. It does not show ads right now, and may in the future to cover its costs.'}</p>
<h2 id="how">How pages are made</h2>
<p><b>Recall pages</b> are built automatically each day from the agencies' records. Hazards, reasons and instructions are the agency's own words, sometimes shortened to fit a list. If one agency's data can't be loaded, RecallBeagle keeps the last good copy until the next update.</p>
<p><b><a href="/help/">Help guides</a></b> are written with the help of AI from the agency pages listed at the end of each guide. Any counts in them come from the recall data on this site.</p>
<h2>Corrections</h2>
<p>If something here doesn't match the official record, email <a href="mailto:${cfg.contactEmail}">${cfg.contactEmail}</a> with the page link. Mistakes made by RecallBeagle are corrected. To change the recall record itself, <a href="/contact/">contact the agency that issued it</a>.</p>
<p>Data as of ${fmtDate(TODAY)}: ${all.length.toLocaleString('en-US')} recalls.</p>`);

staticPage('/privacy/', 'Privacy policy', 'How RecallBeagle handles your information.', `
<p>Last updated ${fmtDate('2026-12-23')}.</p>
<h2>What we collect</h2>
<p>RecallBeagle does not ask you to create an account. Searches run in your browser against files on our server; we do not store your search terms in a database. Like most websites, our host keeps standard server logs (such as IP address, browser type and pages requested) for security and reliability.</p>
<h2>The camera</h2>
<p>The scanner uses your camera only while the scanner screen is open, and only after you allow it. Barcodes are read on your device. Video and photos are never uploaded. When you scan or type a VIN, the VIN is sent to NHTSA's public services (vpic.nhtsa.dot.gov and api.nhtsa.gov) to decode it and look up recalls.</p>
<h2>My stuff</h2>
<p>Items you save to “My stuff” are stored in your browser's local storage on your device. We never receive them. Saved cars are re-checked by sending the make, model and year to NHTSA.</p>
<h2>Advertising and cookies</h2>
<p>${cfg.adsenseClient ? 'RecallBeagle shows ads through Google AdSense.' : 'RecallBeagle does not show ads right now. If it does in the future, they will come through Google AdSense.'} When ads are shown, Google and its partners may use cookies or similar technologies to show ads based on your visits to this and other websites. You can learn how Google uses this information at <a href="https://policies.google.com/technologies/partner-sites">policies.google.com/technologies/partner-sites</a> and turn off personalized ads at <a href="https://adssettings.google.com/">Google Ad Settings</a>. Where the law requires, you will be asked for consent first.</p>
${cfg.cfAnalyticsToken ? '<h2>Visitor counts</h2>\n<p>RecallBeagle counts visits with Cloudflare Web Analytics, which does not use cookies and does not track you across other websites. It records pages viewed, the referring site, browser type and country.</p>\n' : ''}<h2>Fonts</h2>
<p>Pages load fonts from Google Fonts, which receives your IP address when the fonts load.</p>
<h2>Children</h2>
<p>RecallBeagle is not directed to children under 13 and does not knowingly collect their personal information.</p>
<h2>Contact</h2>
<p>Questions about privacy: <a href="mailto:${cfg.contactEmail}">${cfg.contactEmail}</a>.</p>`);

staticPage('/terms/', 'Terms of use', 'Terms for using RecallBeagle.', `
<p>Last updated ${fmtDate('2026-12-04')}.</p>
<p>RecallBeagle provides recall information published by U.S. government agencies (CPSC, FDA and NHTSA) for general information. By using the site you agree to these terms.</p>
<h2>No guarantee</h2>
<p>We work to show recall information accurately and promptly, but agency data can be incomplete, delayed or changed after publication, and our matching of barcodes and names can miss recalls. RecallBeagle is provided “as is,” without warranties of any kind. A search or scan with no match does not mean a product is safe or free of recalls. Always check the official agency notice, the manufacturer, or a professional (for example a doctor, pharmacist or car dealer) before acting.</p>
<h2>Not medical or legal advice</h2>
<p>Nothing on RecallBeagle is medical, legal or safety advice. If you think a product has harmed you, contact a medical professional and report it to the relevant agency.</p>
<h2>Agency content</h2>
<p>Recall descriptions, hazards and remedies are the agencies' words, shown with a link to the source. Company names appear because the agency named them in its recall notice. RecallBeagle makes no claims about any company beyond what the agency published.</p>
<h2>Limitation of liability</h2>
<p>To the fullest extent the law allows, RecallBeagle and its owner are not liable for any loss or damage arising from use of the site or reliance on its information.</p>
<h2>Changes</h2>
<p>We may update these terms. The date at the top shows the latest version.</p>
<h2>Contact</h2>
<p><a href="mailto:${cfg.contactEmail}">${cfg.contactEmail}</a></p>`);

staticPage('/contact/', 'Contact', 'How to reach RecallBeagle.', `
<p>Spotted an error, or a recall that looks out of date? Email <a href="mailto:${cfg.contactEmail}">${cfg.contactEmail}</a>. Please include the page link.</p>
<p>RecallBeagle shows what the agencies published. To correct the underlying recall record, contact the agency that issued it: <a href="https://www.cpsc.gov/About-CPSC/Contact-Information">CPSC</a>, <a href="https://www.fda.gov/about-fda/contact-fda">FDA</a> or <a href="https://www.nhtsa.gov/report-a-safety-problem">NHTSA</a>.</p>
<p>To report an unsafe product: <a href="https://www.saferproducts.gov/">SaferProducts.gov</a> (consumer products), <a href="https://www.fda.gov/safety/medwatch-fda-safety-information-and-adverse-event-reporting-program">FDA MedWatch</a> (drugs and devices), <a href="https://www.safetyreporting.hhs.gov/">Safety Reporting Portal</a> (food) or <a href="https://www.nhtsa.gov/report-a-safety-problem">NHTSA</a> (vehicles).</p>`);

// ---------------------------------------------------------------- help guides and monthly roundups
// Facts in these guides come from the agency pages linked at the bottom of each one
// (read 2026-12-11). Numbers come from the recall data in this build.
{
  const SRC = {
    fdaDefs: 'https://www.fda.gov/safety/industry-guidance-recalls/recalls-background-and-definitions',
    fdaDrug: 'https://www.fda.gov/drugs/drug-recalls/understanding-drug-recalls-what-know-and-what-do',
    fdaEnf: 'https://www.fda.gov/safety/recalls-market-withdrawals-safety-alerts/enforcement-reports',
    cpsc: 'https://www.cpsc.gov/Recalls',
    cpscReport: 'https://www.saferproducts.gov/IncidentReporting',
    nhtsa: 'https://www.nhtsa.gov/recalls',
  };
  const n = (x) => x.toLocaleString('en-US');
  const sources = (links) => `<h2>Sources</h2><p class="muted"><a href="/about/#how">Written with the help of AI</a> from the pages below.</p><p>${links.map(([t, u]) => `<a href="${u}" rel="noopener">${esc(t)}</a>`).join('<br>')}</p><p class="muted">RecallBeagle is not affiliated with these agencies. Their pages are the final word.</p>`;
  const helpPage = (url, title, desc, html) =>
    write(url, page({ title, desc, canonical: url, body: shell(`<p class="crumbs"><a href="/help/">Help</a></p><div class="ph"><h1>${esc(title)}</h1></div><div class="prose">${html}</div>`) }), { sitemap: true, lastmod: TODAY });

  const fda = all.filter((r) => r.source === 'FDA');
  const byCls = (c) => fda.filter((r) => r.cls === c).length;
  const nh = all.filter((r) => r.source === 'NHTSA');
  const dnd = nh.filter((r) => r.level === 'DO NOT DRIVE').length;
  const park = nh.filter((r) => r.level === 'PARK OUTSIDE').length;

  helpPage('/help/recall-classes/', 'What recall classes mean', 'What FDA Class I, II and III recalls mean, and how CPSC and NHTSA recalls are labeled instead.', `
<p>The FDA sorts food, drug and medical device recalls into three classes by how serious the health risk is. CPSC and NHTSA recalls do not use classes. Here is what each label on RecallBeagle means.</p>
<h2>FDA recall classes</h2>
<p><b>Class I.</b> There is a reasonable probability that using or being exposed to the product will cause serious health problems or death. The FDA calls this its most serious recall type.</p>
<p><b>Class II.</b> Using or being exposed to the product may cause temporary or medically reversible health problems, or the chance of serious health problems is remote.</p>
<p><b>Class III.</b> Using or being exposed to the product is not likely to cause health problems. The FDA's drug recall guide gives examples such as minor labeling errors, packaging problems or an incorrect expiration date.</p>
<p>The FDA lists recalls in its weekly Enforcement Report once they are classified. A recall can appear earlier as "not yet classified".</p>
<h2>Who starts a recall</h2>
<p>According to the FDA, a recall can happen on the company's own initiative, at the FDA's request, or by FDA order. NHTSA says most vehicle recalls are started voluntarily by the manufacturer before NHTSA is involved.</p>
<h2>Related FDA terms</h2>
<p><b>Market withdrawal:</b> the product has a minor problem that would not lead to FDA legal action, and the company removes it or corrects it.<br>
<b>Medical device safety alert:</b> issued when a device may present an unreasonable risk of substantial harm. The FDA says some of these are also treated as recalls.</p>
<h2>Consumer products (CPSC)</h2>
<p>CPSC recalls are not classed. Each one names a remedy instead:</p>
<p><b>Refund:</b> a full or partial refund, or a gift card.<br><b>Repair:</b> the company repairs the product.<br><b>Replace:</b> a new product, or another of similar value.<br><b>Dispose:</b> throw the product out or recycle it.<br><b>New instructions:</b> the company explains how to make the product safe.</p>
<h2>Cars, car seats and tires (NHTSA)</h2>
<p>NHTSA recalls are not classed either. NHTSA's data flags recalls where the manufacturer tells owners not to drive the vehicle, or to park it outside, until it is repaired. RecallBeagle shows these as <b>DO NOT DRIVE</b> and <b>PARK OUTSIDE</b>.</p>
<h2>By the numbers on RecallBeagle</h2>
<p>As of ${fmtDate(TODAY)}, RecallBeagle lists ${n(fda.length)} FDA recalls: ${n(byCls('Class I'))} Class I, ${n(byCls('Class II'))} Class II and ${n(byCls('Class III'))} Class III. Of ${n(nh.length)} NHTSA recalls, ${n(dnd)} carry a do-not-drive warning and ${n(park)} a park-outside warning.</p>
${sources([['FDA: Recalls background and definitions', SRC.fdaDefs], ['FDA: Understanding drug recalls', SRC.fdaDrug], ['FDA: Enforcement reports', SRC.fdaEnf], ['CPSC: Recalls', SRC.cpsc], ['NHTSA: Check for recalls', SRC.nhtsa]])}`);

  helpPage('/help/recalled-product/', 'What to do if you own a recalled product', 'Steps for recalled consumer products, medicine, food and vehicles, from the agencies that issue the recalls.', `
<p>Start with the recall notice. Every recall page on RecallBeagle has a <b>What to do</b> section and a link to the official record. Check that the model, lot number, barcode or dates match what you have, because a recall often covers only some units.</p>
<h2>Consumer products</h2>
<p>CPSC recalls name a remedy: a refund, a repair, a replacement, disposal, or new instructions. The recall notice tells you how to contact the company to get it. For questions, CPSC's hotline is <a href="tel:18006382772">800-638-2772</a> (TTY 800-638-8270), weekdays 8 a.m. to 5:30 p.m. Eastern.</p>
<h2>Medicine</h2>
<p>Compare the lot number on your medicine's label with the lot number in the recall notice. The FDA's guidance:</p>
<p>For a <b>Class I</b> recall, follow the instructions from the recalling company.<br>
For <b>Class II and III</b> recalls, you can generally keep taking the medicine unless the company or the FDA says otherwise. The FDA warns that stopping a medicine can sometimes be more harmful, so talk to your doctor or pharmacist first.</p>
<p>Companies may ask you to return a recalled medicine to where you bought it, and the FDA notes that most retailers have return and refund policies for recalled products.</p>
<h2>Food and pet food</h2>
<p>Follow the instructions in the recall notice. When an FDA record does not include consumer instructions, RecallBeagle says so. Check the company's own recall notice, or contact the company or the store where you bought it.</p>
<h2>Cars, car seats and tires</h2>
<p>NHTSA says manufacturers must notify registered owners by first-class mail within 60 days of telling NHTSA about a recall. When you get a notice, follow any interim safety instructions from the manufacturer and contact a dealer to fix the recalled part for free. Manufacturers must remedy the problem by repairing it, replacing it, offering a refund or, in rare cases, buying the vehicle back. See <a href="/help/check-car-recalls/">how to check your car for recalls</a>.</p>
<h2>Report a problem</h2>
<p><a href="${SRC.cpscReport}" rel="noopener">SaferProducts.gov</a> (consumer products), <a href="https://www.fda.gov/safety/medwatch-fda-safety-information-and-adverse-event-reporting-program" rel="noopener">FDA MedWatch</a> (drugs and devices), <a href="https://www.safetyreporting.hhs.gov/" rel="noopener">Safety Reporting Portal</a> (food) or <a href="https://www.nhtsa.gov/report-a-safety-problem" rel="noopener">NHTSA</a> (vehicles, car seats and tires).</p>
<p>If RecallBeagle finds no recall for something you own, that only means no recall list matched. It does not mean the product is safe.</p>
${sources([['CPSC: Recalls', SRC.cpsc], ['SaferProducts.gov: Report an unsafe product', SRC.cpscReport], ['FDA: Understanding drug recalls', SRC.fdaDrug], ['NHTSA: Check for recalls', SRC.nhtsa]])}`);

  helpPage('/help/check-car-recalls/', 'How to check your car for recalls', 'Find your VIN, check it for open recalls, and get recall repairs done for free.', `
<h2>1. Find your VIN</h2>
<p>Your VIN (vehicle identification number) is 17 characters long. NHTSA says to look on the lower left of the windshield. It is also on your registration card, and may be on your insurance card.</p>
<h2>2. Check it</h2>
<p><b>On RecallBeagle:</b> <a href="/scan/?mode=vin">scan or type your VIN</a>. RecallBeagle sends it to NHTSA to find the make, model and year, then lists NHTSA recalls for that model and year. You can also <a href="/cars/">browse by make and model</a>.</p>
<p><b>On NHTSA's site:</b> the <a href="${SRC.nhtsa}" rel="noopener">NHTSA VIN lookup</a> shows whether your specific car still has an unrepaired recall. NHTSA says that lookup does not show:</p>
<p>· recalls that were already repaired<br>· some very new recalls, while VINs are still being added<br>· recalls more than 15 years old, unless the manufacturer covers more<br>· recalls by some small manufacturers<br>· non-safety service campaigns, and vehicles sold outside the U.S.</p>
<h2>3. Get it fixed</h2>
<p>NHTSA says owners are notified by mail and should contact a dealer to fix the recalled part for free. Follow any safety instructions in the notice until then. On RecallBeagle, <b>DO NOT DRIVE</b> or <b>PARK OUTSIDE</b> means the manufacturer has asked owners to do that until the repair is done.</p>
<h2>4. Keep checking</h2>
<p>NHTSA suggests registering your vehicle, tires, car seats and equipment, and checking for recalls twice a year. Its free SaferCar app and email alerts can notify you about new recalls. Car seats, tires and other equipment can be searched on <a href="${SRC.nhtsa}" rel="noopener">NHTSA's recall page</a>.</p>
${sources([['NHTSA: Check for recalls', SRC.nhtsa]])}`);

  // ---- Car guides. Law and rule facts were read on 2026-12-23 at the pages in LAW; counts come from this build.
  const LAW = {
    remedy: ['49 U.S.C. 30120: Remedies for defects and noncompliance (Cornell LII)', 'https://www.law.cornell.edu/uscode/text/49/30120'],
    notice: ['49 CFR 577.5: What a recall notice must say (Cornell LII)', 'https://www.law.cornell.edu/cfr/text/49/577.5'],
    timing: ['49 CFR 577.7: Time and manner of recall notices (Cornell LII)', 'https://www.law.cornell.edu/cfr/text/49/577.7'],
    refund: ['49 CFR 573.13: Reimbursement for repairs before a recall (Cornell LII)', 'https://www.law.cornell.edu/cfr/text/49/573.13'],
    ftc: ['FTC: Buying a used car from a dealer', 'https://consumer.ftc.gov/articles/buying-used-car-dealer'],
  };
  const HOTLINE = '<a href="tel:18883274236">1-888-327-4236</a> (TTY 1-800-424-9153)';
  const pct = (a, b) => `${b ? Math.round((100 * a) / b) : 0}%`;
  const veh = nh.filter((r) => r.nhtsaType === 'Vehicle' && r.date && r.date <= TODAY);
  const yearAgo = `${Number(TODAY.slice(0, 4)) - 1}${TODAY.slice(4)}`;
  const recent = veh.filter((r) => r.date > yearAgo);
  const table = (heads, rows) => `<div class="tbl"><table><thead><tr>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((c) => `<tr>${c.map((v, i) => (i ? `<td>${v}</td>` : `<th scope="row">${v}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
  const recallLinks = (rs) => `<ul class="plain">${rs.map((r) => `<li><a href="${r.path}">${esc(r.title)}</a><span>${esc(r.component)} · ${fmtDate(r.date)}</span></li>`).join('')}</ul>`;

  {
    const flagged = (t) => nh.filter((r) => r.date <= TODAY && r.flags?.some((f) => f.includes(t))).sort((a, b) => b.date.localeCompare(a.date));
    const stop = flagged('Do Not Drive');
    const outside = flagged('Park Outside');
    const byYear = (rs) => {
      const years = [...new Set(rs.map((r) => r.date.slice(0, 4)))];
      return years.map((y, i) => { const g = rs.filter((r) => r.date.startsWith(y)); return `<details${i ? '' : ' open'}><summary>${y}: ${n(g.length)} recall${g.length === 1 ? '' : 's'}</summary>${recallLinks(g)}</details>`; }).join('');
    };
    helpPage('/help/do-not-drive/', 'Do Not Drive and Park Outside recalls', `What the two strongest vehicle recall warnings mean, what to do, and all ${n(new Set([...stop, ...outside]).size)} recalls since 2010 that carry one.`, `
<p>Most vehicle recalls let you keep driving until the repair. A small number come with a stronger warning. NHTSA's recall data marks these as <b>Do Not Drive</b> or <b>Park Outside</b>, and RecallBeagle shows the label at the top of the recall page.</p>
<h2>What each warning means</h2>
<p><b>Do Not Drive.</b> Owners are told to stop driving the vehicle until it has been repaired.</p>
<p><b>Park Outside.</b> Owners are told to park outside, and usually away from buildings and other vehicles, until the vehicle has been repaired. The reason is almost always fire: ${n(outside.filter((r) => /fire/i.test(r.consequence || '')).length)} of the ${n(outside.length)} Park Outside recalls on RecallBeagle list fire as a possible consequence.</p>
<h2>What to do</h2>
<p><b>1. Check that your vehicle is included.</b> A recall may cover only some vehicles of a model year. <a href="/scan/?mode=vin">Scan your VIN</a> to see recalls for your make, model and year, then use the <a href="${SRC.nhtsa}" rel="noopener">NHTSA VIN lookup</a> to see whether your own vehicle still needs the repair.</p>
<p><b>2. Read "What to do" on the recall page.</b> It is the instruction in NHTSA's record, with the manufacturer's phone number when one is listed.</p>
<p><b>3. Call the manufacturer or a dealer before you move a Do Not Drive vehicle.</b> Ask whether they will tow it or repair it where it is, and whether they provide a loaner. A few recall records mention towing or a loaner, but most don't.</p>
<p><b>4. If the repair isn't ready,</b> see <a href="/help/recall-repair-delays/">when a car recall can't be fixed yet</a>.</p>
<h2>How common they are</h2>
<p>Of the ${n(nh.length)} NHTSA recalls on RecallBeagle, which go back to 2010, ${n(stop.length)} are marked Do Not Drive and ${n(outside.length)} Park Outside. Together that is about ${((100 * new Set([...stop, ...outside]).size) / nh.length).toFixed(1)}% of them.</p>
<h2>Every Do Not Drive recall</h2>
${byYear(stop)}
<h2>Every Park Outside recall</h2>
${byYear(outside)}
<p class="muted">Listed by the date the recall was filed. A recall stays on this list after vehicles are repaired.</p>
${sources([['NHTSA: Check for recalls', SRC.nhtsa], ['NHTSA: Recall data file, 2010 to now (large download)', 'https://static.nhtsa.gov/odi/ffdd/rcl/FLAT_RCL_POST_2010.zip']])}`);
  }

  {
    const cut = Number(TODAY.slice(0, 4)) - 5;
    const older = recent.filter((r) => r.vehicles.some((v) => v.years.some((y) => y <= cut))).length;
    helpPage('/help/used-car-recalls/', 'Check a used car for recalls before you buy', 'How to look up open recalls on a used car, what to ask the seller, and what to do after you buy.', `
<p>A recall doesn't expire when a car is sold. If an earlier owner never had the repair done, it is still waiting for the next one. Older cars get new recalls too: of ${n(recent.length)} vehicle recalls filed in the past 12 months, ${n(older)} (${pct(older, recent.length)}) include a model from ${cut} or earlier.</p>
<h2>Before you pay</h2>
<p><b>1. Get the VIN.</b> It is the 17-character number on the lower left of the windshield. Check that it matches the title and any paperwork.</p>
<p><b>2. Look up that exact car.</b> Enter the VIN on the <a href="${SRC.nhtsa}" rel="noopener">NHTSA VIN lookup</a>, which shows recalls that have not been repaired on that vehicle. It has some gaps, such as very new recalls; <a href="/help/check-car-recalls/">see what it leaves out</a>.</p>
<p><b>3. Read the model's recall history.</b> <a href="/scan/?mode=vin">Scan the VIN here</a> or <a href="/cars/">find the make and model</a>. This lists every recall for that model and year, repaired or not, so you know what to ask about.</p>
<p><b>4. Ask for proof of repairs.</b> For each recall on the list, ask the seller for the dealer's repair record. A dealer for that brand may be able to confirm it from the VIN.</p>
<p><b>5. Have the car inspected.</b> The FTC recommends an independent inspection by a mechanic, and says a vehicle history report is not a substitute for one.</p>
<h2>Buying from a dealer</h2>
<p>The FTC says dealers must display a Buyers Guide on every used car they offer. It tells buyers to get a vehicle history report and to check for recalls, so don't assume that has been done for you.</p>
<p>Federal law says a dealer who has been told about a recall on a <b>new</b> vehicle must have it fixed before delivering the vehicle. That rule is written for new vehicles, which is one more reason to check a used one yourself. State laws vary.</p>
<h2>If you find an open recall</h2>
<p>You can ask the seller to have it repaired before the sale. Under federal law the manufacturer must fix it at no charge, unless the vehicle was first sold more than 15 years before the recall notice. For tires the limit is 5 years.</p>
<p>If the recall is marked <a href="/help/do-not-drive/">Do Not Drive or Park Outside</a>, follow that warning, including on the way home. If parts aren't ready, see <a href="/help/recall-repair-delays/">when a car recall can't be fixed yet</a>.</p>
<h2>After you buy</h2>
<p>Recall notices go by mail to the registered owner. Register the car promptly, and tell the manufacturer you are the new owner so letters don't go to the old address. You can also save the car in <a href="/my-stuff/">My stuff</a> and check it again whenever you like.</p>
${sources([['NHTSA: Check for recalls', SRC.nhtsa], LAW.ftc, LAW.remedy, LAW.timing])}`);
  }

  {
    const waiting = /interim (?:notice|notification|letter|owner)|under development|not yet available/i;
    const wait = recent.filter((r) => waiting.test(r.whatToDo || ''));
    helpPage('/help/recall-repair-delays/', "When a car recall can't be fixed yet", 'What an interim recall letter means, how the 60-day repair rule works, and how to get money back for an earlier repair.', `
<p>Manufacturers sometimes announce a recall before the parts or the repair are ready. You may get a letter that describes the problem but offers no fix yet. Of ${n(recent.length)} vehicle recalls filed in the past 12 months, ${n(wait.length)} (${pct(wait.length, recent.length)}) mention an interim letter or a repair that wasn't ready.</p>
<h2>Why you got a letter with no repair</h2>
<p>Federal rules give manufacturers 60 days after they report a defect to NHTSA to mail notices to owners. If the repair isn't available by then, they send the first notice anyway and must send a second one within a reasonable time once it is.</p>
<h2>What to do while you wait</h2>
<p><b>1. Follow any warning in the letter.</b> Some recalls say not to drive the vehicle, or to <a href="/help/do-not-drive/">park it outside</a>.</p>
<p><b>2. Call the manufacturer.</b> The number is in the letter and on the recall page under "What to do". Ask when parts are expected, whether there is a temporary fix, and whether they offer a loaner or rental. Not every recall includes one.</p>
<p><b>3. Ask the dealer to contact you when parts arrive,</b> and ask whether another dealer for the same brand could do it sooner.</p>
<p><b>4. Keep a record.</b> Write down when you called, when you brought the vehicle in, and what you were told.</p>
<h2>The 60-day rule</h2>
<p>By law, the manufacturer must fix the problem within a reasonable time after you bring the vehicle in. If it isn't adequately repaired within 60 days, the law treats that as evidence that the time was not reasonable. The manufacturer must then replace the vehicle with the same or a similar one, or refund the purchase price minus depreciation.</p>
<p>The clock does not start until the repair date given in the recall notice, so bringing the car in before then doesn't count. NHTSA can also extend the 60 days.</p>
<h2>If a dealer or manufacturer won't fix it</h2>
<p>You can complain to NHTSA. Recall letters must tell you how: call the Vehicle Safety Hotline at ${HOTLINE}, or write to the Administrator, National Highway Traffic Safety Administration, 1200 New Jersey Ave. SE, Washington, DC 20590. You can also <a href="https://www.nhtsa.gov/report-a-safety-problem" rel="noopener">report it online</a>.</p>
<h2>Already paid for the repair?</h2>
<p>You may be able to get your money back. Manufacturers must have a plan to reimburse owners who paid to fix the same problem shortly before the recall. For many recalls that covers repairs from one year before the manufacturer's report until at least 10 days after the last owner letters were mailed.</p>
<p>Send the manufacturer:</p>
<p>· your name and mailing address<br>· the make, model, model year and VIN<br>· the recall number<br>· proof that you owned the vehicle when it was repaired<br>· a receipt showing what was repaired and what you paid</p>
<p>The manufacturer has 60 days to respond and must explain a denial in writing. Repairs that were covered by a warranty, and older vehicles, may not qualify. NHTSA does not settle these disputes.</p>
<p class="muted">This is general information about federal rules, not legal advice.</p>
<h2>Newest recalls waiting for a repair</h2>
<p>These records mention an interim letter or a repair that wasn't ready. Some may have been updated since, so check the official record.</p>
${recallLinks(wait.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 10))}
${sources([LAW.remedy, LAW.notice, LAW.timing, LAW.refund, ['NHTSA: Check for recalls', SRC.nhtsa]])}`);
  }

  {
    const MERGE = { Engine: 'Engine and cooling', 'Engine and engine cooling': 'Engine and cooling', 'Back over prevention': 'Backup cameras and sensors', 'Service brakes': 'Brakes (not parking brake)', Equipment: 'Equipment and labels', 'Equipment adaptive/mobility': 'Wheelchair lifts and mobility equipment' };
    const part = (r) => { const p = r.component.split(/[,:]/)[0].trim(); return MERGE[p] || p; };
    const count = (rs) => rs.reduce((m, r) => m.set(part(r), (m.get(part(r)) || 0) + 1), new Map());
    const allC = count(veh);
    const recC = count(recent);
    const stopV = veh.filter((r) => r.flags?.some((f) => f.includes('Do Not Drive')));
    const stopC = [...count(stopV).entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const top = [...allC.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
    const y1 = String(Number(TODAY.slice(0, 4)) - 1);
    const y0 = String(Number(y1) - 10);
    const soft = (y) => { const rs = veh.filter((r) => r.date.startsWith(y)); return pct(rs.filter((r) => /software/i.test(r.whatToDo || '')).length, rs.length); };
    helpPage('/help/most-recalled-car-parts/', 'Which car parts are recalled most', `The parts named first most often in ${n(veh.length)} NHTSA vehicle recalls since 2010, with counts for the past 12 months.`, `
<p>RecallBeagle counted the first part named in each of the ${n(veh.length)} vehicle recalls NHTSA has listed since 2010. When a recall names several parts, only the first is counted. "Vehicle" here includes cars, trucks, motorcycles, buses, motorhomes and trailers.</p>
<h2>The most recalled parts</h2>
${table(['Part', 'Since 2010', 'Share', 'Past 12 months'], top.map(([p, c]) => [esc(p), n(c), pct(c, veh.length), n(recC.get(p) || 0)]))}
<p>"Equipment and labels" is a broad NHTSA group. It includes missing or wrong labels, and appliances and fittings in motorhomes and trailers.</p>
<h2>Parts behind Do Not Drive warnings</h2>
<p>The parts recalled most often are not always the ones with the strongest warnings. Among the ${n(stopV.length)} vehicle recalls marked <a href="/help/do-not-drive/">Do Not Drive</a>, these come up most:</p>
${table(['Part', 'Do Not Drive recalls', 'Share'], stopC.map(([p, c]) => [esc(p), n(c), pct(c, stopV.length)]))}
<h2>More fixes now involve software</h2>
<p>In ${y0}, ${soft(y0)} of vehicle recalls mentioned software in the repair instructions. In ${y1}, ${soft(y1)} did. Some of these updates still need a dealer visit; the recall page says how the repair is done.</p>
<h2>What these numbers don't show</h2>
<p>· They count recalls, not vehicles. One recall can cover eight vehicles or several million.<br>· A high count doesn't mean a part fails often. It can also reflect how many different vehicles use it, or how closely it is regulated.<br>· They say nothing about any one make or model.</p>
<p>To see what has been recalled on your own vehicle, <a href="/help/check-car-recalls/">check your car for recalls</a>.</p>
${sources([['NHTSA: Check for recalls', SRC.nhtsa], ['NHTSA: Recall data file, 2010 to now (large download)', 'https://static.nhtsa.gov/odi/ffdd/rcl/FLAT_RCL_POST_2010.zip']])}
<p class="muted">Counted by RecallBeagle from NHTSA's public recall data as of ${fmtDate(TODAY)}.</p>`);
  }

  // ---- Food guides. Agency facts were read on 2026-12-23 at the pages in FOOD_SRC; counts come from this build.
  {
    const FOOD_SRC = {
      allergy: ['FDA: Food allergies', 'https://www.fda.gov/food/nutrition-food-labeling-and-critical-foods/food-allergies'],
      recalls: ['FDA: Food recalls, what you need to know', 'https://www.fda.gov/food/buy-store-serve-safe-food/food-recalls-what-you-need-know'],
      dates: ['FDA: How to cut food waste and maintain food safety', 'https://www.fda.gov/food/consumers/how-cut-food-waste-and-maintain-food-safety'],
      cans: ['21 CFR 113.60: Codes on canned low-acid foods (Cornell LII)', 'https://www.law.cornell.edu/cfr/text/21/113.60'],
      listeria: ['CDC: Listeria symptoms', 'https://www.cdc.gov/listeria/signs-symptoms/index.html'],
      listeriaRisk: ['CDC: Preventing Listeria infection', 'https://www.cdc.gov/listeria/prevention/index.html'],
      salmonella: ['CDC: Salmonella symptoms', 'https://www.cdc.gov/salmonella/signs-symptoms/index.html'],
      salmonellaRisk: ['CDC: About Salmonella infection', 'https://www.cdc.gov/salmonella/about/index.html'],
      ecoli: ['CDC: E. coli symptoms', 'https://www.cdc.gov/ecoli/signs-symptoms/index.html'],
      ecoliRisk: ['CDC: E. coli risk factors', 'https://www.cdc.gov/ecoli/risk-factors/index.html'],
      data: ['openFDA: Food enforcement reports', 'https://open.fda.gov/apis/food/enforcement/'],
    };
    const FSIS = '<a href="https://www.fsis.usda.gov/recalls" rel="noopener">USDA FSIS</a>';
    const food = fda.filter((r) => r.cats.includes('food') && r.date && r.date <= TODAY).sort((a, b) => b.date.localeCompare(a.date));
    const since = food.filter((r) => r.date >= '2012-01-01');
    const lastYear = since.filter((r) => r.date > yearAgo);
    const readable = (r) => /^[A-Za-z]{2}[A-Za-z' ]/.test(r.title); // some FDA records start with an item number
    const foodLinks = (rs) => `<ul class="plain">${rs.map((r) => `<li><a href="${r.path}">${esc(r.title)}</a><span>${esc(r.reasonShort)} · ${fmtDate(r.date)}</span></li>`).join('')}</ul>`;
    const scope = `<p class="muted">Counts cover FDA food recalls since 2012. They don't include most meat, poultry and egg products, which ${FSIS} handles.</p>`;

    // Product names that contain an allergen word would otherwise count as that allergen.
    const reason = (r) => (r.reason || '').replace(/milk chocolate|soy sauce|malted milk balls/gi, '');
    const UNDECLARED = /undeclared|allergen|not declared|(?:does|do|did) not (?:declare|list)|fail(?:s|ed|ure)? to (?:declare|list)|not listed/i;
    const ALLERGENS = { Milk: /\bmilk\b|\bwhey\b|casein|\bdairy\b/i, Soy: /\bsoy/i, Wheat: /\bwheat\b/i, 'Tree nuts': /tree ?nut|almond|cashew|walnut|pecan|pistachio|hazelnut|macadamia|pine nut|brazil nut/i, Eggs: /\beggs?\b/i, Peanuts: /peanut/i, Fish: /\bfish\b|anchov/i, Sesame: /sesame|tahini/i, 'Crustacean shellfish': /shellfish|crustacean|\bshrimp|\bcrab\b|lobster/i };
    const named = (r) => (UNDECLARED.test(reason(r)) ? Object.keys(ALLERGENS).filter((k) => ALLERGENS[k].test(reason(r))) : []);
    const al = since.filter((r) => named(r).length);
    const alYear = al.filter((r) => r.date > yearAgo);
    const has = (rs, k) => rs.filter((r) => named(r).includes(k)).length;
    const sesame = al.filter((r) => named(r).includes('Sesame'));
    const sesameBefore = sesame.filter((r) => r.date < '2023-01-01').length;
    helpPage('/help/undeclared-allergens/', 'Undeclared allergens in food recalls', 'What an undeclared allergen recall means, which allergens are named most often, and what to do if you have the food.', `
<p>An undeclared allergen is one that is in the food, or may be, but isn't properly listed on the label. Of ${n(lastYear.length)} FDA food recalls from the past 12 months on RecallBeagle, ${n(alYear.length)} (${pct(alYear.length, lastYear.length)}) name a major allergen this way.</p>
<h2>What to do if you have the food</h2>
<p><b>1. Check who in your home it affects.</b> The recall names the allergen. If anyone is allergic to it, keep the food away from them.</p>
<p><b>2. Match the package.</b> Compare the lot code, date and barcode with the recall. <a href="/help/food-lot-codes/">Here is how</a>.</p>
<p><b>3. Follow the recall notice.</b> The FDA says recalled food can often be returned to the store for a full refund. Don't give it away or donate it.</p>
<p><b>4. If someone has a reaction,</b> the FDA says to stop eating the food right away, consider whether emergency medicine such as epinephrine is needed, and get medical care. In an emergency, call 911. Symptoms usually start within minutes to a few hours.</p>
<h2>The nine major allergens</h2>
<p>Federal law names milk, eggs, fish, crustacean shellfish, tree nuts, peanuts, wheat, soybeans and sesame. Labels must show them in one of two ways: in the ingredient list, such as "whey (milk)", or in a "Contains" statement next to it. For tree nuts, fish and shellfish, the label must name the type.</p>
<p>"May contain" warnings are voluntary, so a label without one doesn't tell you that cross-contact is impossible.</p>
<h2>Which allergens are named most</h2>
${table(['Allergen', 'Recalls since 2012', 'Past 12 months'], Object.keys(ALLERGENS).map((k) => [k, has(al, k), has(alYear, k)]).sort((a, b) => b[1] - a[1]).map(([k, a, b]) => [esc(k), n(a), n(b)]))}
<p>One recall can name several allergens, so the rows add up to more than the ${n(al.length)} recalls counted. RecallBeagle counts these from the wording of each FDA record, so treat them as close estimates.</p>
<h2>Sesame is the newest</h2>
<p>Sesame became the ninth major allergen on January 1, 2023. RecallBeagle has ${n(sesameBefore)} recalls naming undeclared sesame from 2012 through 2022, and ${n(sesame.length - sesameBefore)} since. Before 2023, federal law didn't require labels to list it as a major allergen.</p>
<h2>Report a problem</h2>
<p>If you had a reaction to a food whose label didn't list the allergen, you can tell the FDA through the <a href="https://www.safetyreporting.hhs.gov/" rel="noopener">Safety Reporting Portal</a>. Keep the package: the FDA asks for the lot number, expiration date, barcode number and photos of the label.</p>
<h2>Recent undeclared allergen recalls</h2>
${foodLinks(alYear.filter(readable).slice(0, 10))}
<p><a href="/food/">See all food recalls</a></p>
${scope}
${sources([FOOD_SRC.allergy, FOOD_SRC.recalls, FOOD_SRC.data])}`);

    const codes = (r) => r.products.map((p) => p.codes || '').join(' ');
    const share = (re) => pct(since.filter((r) => re.test(codes(r))).length, since.length);
    const examples = [];
    for (const r of food) {
      const c = (r.products[0]?.codes || '').replace(/\s+/g, ' ').trim();
      if (!readable(r) || c.length < 12 || c.length > 110 || !/\blot|best|use by|sell by/i.test(c) || examples.some((e) => e.r.firm === r.firm)) continue;
      examples.push({ r, c });
      if (examples.length === 6) break;
    }
    helpPage('/help/food-lot-codes/', 'How to match a food package to a recall', 'Where to look for the lot code, date and barcode on a food package, and how to compare them with a recall notice.', `
<p>A food recall often covers only certain batches. The same product with a different code may not be part of it. To tell, compare three things on your package with the recall: the barcode, the date and the lot code.</p>
<h2>1. Start with the barcode</h2>
<p><a href="/scan/">Scan it with RecallBeagle</a> or type the number under the bars. The barcode identifies the product and size, but not the batch. A match means the product has been in a recall, so go on to the date and lot code. Many recall records list no barcode, so if nothing comes up, <a href="/search/">search by name</a> too.</p>
<h2>2. Find the date</h2>
<p>Look for "Best if used by", "Best by", "Use by", "Sell by" or "Exp". Copy the whole date, including any letters or numbers printed beside it.</p>
<p>A date label is not a recall notice. The FDA says federal law doesn't require quality dates on packaged food, except infant formula, and that makers mostly use them to show when food is at its best quality.</p>
<h2>3. Find the lot code</h2>
<p>A lot code, also called a batch code, is a string of letters and numbers that marks when or where the food was packed. It is usually stamped or printed separately from the label design. Places to look:</p>
<p>· <b>Cans:</b> the top or bottom<br>· <b>Jars and bottles:</b> the lid, the neck or the edge of the label<br>· <b>Bags and pouches:</b> near the top or bottom seal, or on the back<br>· <b>Boxes:</b> an end flap or the bottom, and the inner bag<br>· <b>Tubs and trays:</b> the lid, the rim or the underside</p>
<p>It may have no "Lot" label, and it may run together with the date or a time. Canned low-acid foods, such as most canned vegetables and soups, must carry a visible code that identifies the plant, the product, and the year, day and period it was packed.</p>
<h2>4. Compare it with the recall</h2>
<p>Open the recall page and look for the lot codes and dates listed for your product. Watch for these:</p>
<p>· <b>Ranges.</b> "Best by 03/01 through 03/15" includes every date in between.<br>· <b>"All lots."</b> Every package of that product is covered, whatever the code says.<br>· <b>Look-alikes.</b> 0 and O, 1 and I, and 8 and B are easy to mix up.<br>· <b>Date order.</b> Imported food may put the day before the month.</p>
<h2>What recalls usually list</h2>
<p>Of ${n(since.length)} FDA food recalls since 2012, ${share(/\blots?\b/i)} use the word "lot" in their codes and ${share(/best|use[- ]?by|sell[- ]?by|\bexp/i)} give a best-by, use-by, sell-by or expiration date. Some give both.</p>
<h2>How codes look in recent recalls</h2>
<ul class="plain">${examples.map(({ r, c }) => `<li><a href="${r.path}">${esc(r.title)}</a><span>${esc(c)}</span></li>`).join('')}</ul>
<h2>If you can't read the code</h2>
<p>Take a photo and zoom in, or contact the company with the photo. If you threw away the package and can't rule out a match, treat the food as if it is recalled. See <a href="/help/listeria-salmonella-e-coli/">what to do with recalled food</a>.</p>
${scope}
${sources([FOOD_SRC.recalls, FOOD_SRC.dates, FOOD_SRC.cans, FOOD_SRC.data])}
<p class="muted">The places to look are general tips from RecallBeagle, not agency guidance.</p>`);

    const GERMS = [['Listeria', /listeria|monocytogenes/i], ['Salmonella', /salmonella/i], ['E. coli', /\be\.? ?coli|escherichia/i]];
    const germ = GERMS.map(([name, re]) => { const g = since.filter((r) => re.test(r.reason || '')); return { name, g, y: g.filter((r) => r.date > yearAgo).length, c1: g.filter((r) => r.cls === 'Class I').length }; });
    const anyGerm = lastYear.filter((r) => GERMS.some(([, re]) => re.test(r.reason || '')));
    helpPage('/help/listeria-salmonella-e-coli/', 'Listeria, salmonella and E. coli recalls', 'What to do with food recalled for Listeria, Salmonella or E. coli, how to clean up, and the symptoms the CDC lists.', `
<p>These three germs were named in ${n(anyGerm.length)} of ${n(lastYear.length)} FDA food recalls (${pct(anyGerm.length, lastYear.length)}) from the past 12 months. Food can look and smell normal and still be part of one.</p>
<h2>What to do with the food</h2>
<p><b>1. Don't eat it or taste it.</b> <a href="/help/food-lot-codes/">Match the lot code and date</a> with the recall first.</p>
<p><b>2. Follow the recall notice.</b> The FDA says recalled food can often be returned to the store for a full refund.</p>
<p><b>3. If you throw it away, wrap it securely first.</b> Don't give it to anyone else, a food bank or a pet.</p>
<p><b>4. Clean anything it touched.</b> The FDA's steps:</p>
<p>· Wash the inside walls and shelves of the refrigerator, cutting boards, counters and utensils.<br>· Sanitize them with 1 tablespoon of chlorine bleach in 1 gallon of hot water.<br>· Dry them with a clean cloth or a new paper towel.<br>· Wash your hands with warm water and soap.</p>
<p>Don't mix bleach with other cleaners.</p>
<h2>Symptoms the CDC lists</h2>
<p><b>Listeria.</b> Fever and flu-like symptoms, or headache, stiff neck, confusion, loss of balance or seizures. Serious illness usually starts within 2 weeks. It can also cause diarrhea and vomiting, usually within 24 hours. During pregnancy symptoms are often mild, but the infection can cause miscarriage, stillbirth or serious illness in a newborn.</p>
<p><b>Salmonella.</b> Diarrhea, stomach cramps and sometimes fever, nausea, vomiting or headache. It usually starts 6 hours to 6 days after infection and lasts 4 to 7 days.</p>
<p><b>E. coli.</b> Stomach cramps and diarrhea that may be bloody, sometimes with vomiting or a low fever. It can lead to hemolytic uremic syndrome (HUS), which is a medical emergency and is more likely in young children and older adults.</p>
<h2>Who is at higher risk</h2>
${table(['Germ', 'Higher risk of serious illness'], [['Listeria', 'Pregnant women, newborns, adults 65 and older, people with weakened immune systems'], ['Salmonella', 'Children under 5, adults 65 and older, people with weakened immune systems, adults 50 and older with conditions such as heart disease'], ['E. coli', 'Children under 5, adults 65 and older, people with weakened immune systems']]).replace('class="tbl"', 'class="tbl wrap"')}
<h2>When to call a doctor</h2>
<p><b>After eating food recalled for Listeria:</b> the CDC says to contact a health care provider if you have a fever or other symptoms, and to say what you ate. If you have no symptoms, it says most experts believe you don't need tests or treatment. If you are pregnant or at higher risk, you can always call and ask.</p>
<p><b>For Salmonella or E. coli symptoms:</b> call if you have diarrhea or vomiting for more than 2 days, bloody stool or urine, a fever above 102°F, or signs of dehydration.</p>
<p class="muted">This is general information, not medical advice. In an emergency, call 911.</p>
<h2>How often these recalls happen</h2>
${table(['Germ', 'Recalls since 2012', 'Class I', 'Past 12 months'], germ.map((g) => [esc(g.name), n(g.g.length), pct(g.c1, g.g.length), n(g.y)]))}
<p>Class I is the FDA's most serious recall level. See <a href="/help/recall-classes/">what recall classes mean</a>. A recall may name more than one germ. A recall doesn't mean anyone got sick.</p>
<h2>Recent recalls naming these germs</h2>
${foodLinks(anyGerm.filter(readable).slice(0, 10))}
<p><a href="/food/">See all food recalls</a></p>
${scope}
${sources([FOOD_SRC.recalls, FOOD_SRC.listeria, FOOD_SRC.listeriaRisk, FOOD_SRC.salmonella, FOOD_SRC.salmonellaRisk, FOOD_SRC.ecoli, FOOD_SRC.ecoliRisk, FOOD_SRC.data])}`);
  }

  // ---- Medicine, baby gear and product guides. Agency and law facts were read on 2026-12-23 at the pages in MORE_SRC.
  {
    const MORE_SRC = {
      ndc: ['FDA: National Drug Code Directory', 'https://www.fda.gov/drugs/drug-approvals-and-databases/national-drug-code-directory'],
      ndcRule: ['21 CFR 207.33: What a National Drug Code is (Cornell LII)', 'https://www.law.cornell.edu/cfr/text/21/207.33'],
      drug: ['FDA: Understanding drug recalls', SRC.fdaDrug],
      drugList: ['FDA: Drug recalls', 'https://www.fda.gov/drugs/drug-safety-and-availability/drug-recalls'],
      disposal: ['FDA: Disposal of unused medicines', 'https://www.fda.gov/drugs/safe-disposal-medicines/disposal-unused-medicines-what-you-should-know'],
      cgmp: ['FDA: Facts about current good manufacturing practice', 'https://www.fda.gov/drugs/pharmaceutical-quality-resources/facts-about-current-good-manufacturing-practice-cgmp'],
      nitro: ['FDA: Nitrosamine impurities in medications', 'https://www.fda.gov/drugs/drug-safety-and-availability/information-about-nitrosamine-impurities-medications'],
      medwatch: ['FDA: MedWatch', 'https://www.fda.gov/safety/medwatch-fda-safety-information-and-adverse-event-reporting-program'],
      drugData: ['openFDA: Drug enforcement reports', 'https://open.fda.gov/apis/drug/enforcement/'],
      resale: ['CPSC: Resale and thrift stores information', 'https://www.cpsc.gov/Business--Manufacturing/Business-Education/ResaleThrift-Stores-Information-Center'],
      sleep: ['CPSC: Safe sleep', 'https://www.cpsc.gov/SafeSleep'],
      crib: ['16 CFR 1219.1: Crib standard, new and used cribs (Cornell LII)', 'https://www.law.cornell.edu/cfr/text/16/1219.1'],
      cribGuide: ['CPSC: Full-size baby cribs', 'https://www.cpsc.gov/Business--Manufacturing/Business-Education/Business-Guidance/Full-Size-Baby-Cribs'],
      incline: ['15 U.S.C. 2057d: Inclined sleepers (Cornell LII)', 'https://www.law.cornell.edu/uscode/text/15/2057d'],
      bumper: ['15 U.S.C. 2057e: Crib bumpers (Cornell LII)', 'https://www.law.cornell.edu/uscode/text/15/2057e'],
      sell: ['15 U.S.C. 2068: Selling recalled products (Cornell LII)', 'https://www.law.cornell.edu/uscode/text/15/2068'],
      aap: ['American Academy of Pediatrics: Car seats, information for families', 'https://www.healthychildren.org/English/safety-prevention/on-the-go/Pages/Car-Safety-Seats-Information-for-Families.aspx'],
      micro: ['CPSC: Micromobility information center', 'https://www.cpsc.gov/Safety-Education/Safety-Education-Centers/Micromobility-Information-Center'],
      epa: ['EPA: Used lithium-ion batteries', 'https://www.epa.gov/recycle/used-lithium-ion-batteries'],
      epaFaq: ['EPA: Lithium-ion battery questions', 'https://www.epa.gov/recycle/frequent-questions-lithium-ion-batteries'],
      remedy: ['15 U.S.C. 2064: Refund, repair and replacement orders (Cornell LII)', 'https://www.law.cornell.edu/uscode/text/15/2064'],
      cpsc: ['CPSC: Recalls', SRC.cpsc],
      contact: ['CPSC: Contact information', 'https://www.cpsc.gov/About-CPSC/Contact-Information'],
      nhtsa: ['NHTSA: Check for recalls', SRC.nhtsa],
    };
    const HOT = '<a href="tel:18006382772">800-638-2772</a> (TTY 800-638-8270), weekdays 8 a.m. to 5:30 p.m. Eastern';
    const newest = (rs) => rs.filter((r) => r.date && r.date <= TODAY).sort((a, b) => b.date.localeCompare(a.date));
    const ok = (r) => /^[A-Za-z]{2}[A-Za-z' ]/.test(r.title);
    const links = (rs) => `<ul class="plain">${rs.map((r) => `<li><a href="${r.path}">${esc(r.title)}</a><span>${esc(r.reasonShort ? `${r.reasonShort} · ` : '')}${fmtDate(r.date)}</span></li>`).join('')}</ul>`;

    const med = newest(fda.filter((r) => r.cats.includes('medicine') && r.date >= '2012-01-01'));
    const medYear = med.filter((r) => r.date > yearAgo);
    const pText = (r) => r.products.map((p) => `${p.name} ${p.detail || ''} ${p.codes || ''}`).join(' ');
    const medShare = (re) => pct(med.filter((r) => re.test(pText(r))).length, med.length);
    helpPage('/help/check-medicine-recalls/', 'How to check your medicine for a recall', 'How to compare the lot number and NDC on your medicine with a recall, and what to do if they match.', `
<p>A medicine recall usually covers certain lots, not every bottle. To check yours, compare the name, strength, maker, NDC and lot number with the recall.</p>
<p><b>Don't stop a prescription medicine before you talk to your pharmacist or doctor.</b> The FDA warns that stopping can sometimes do more harm than the problem behind the recall.</p>
<h2>1. Search for the medicine</h2>
<p><a href="/search/">Search by name</a>, or <a href="/scan/">scan the barcode</a> on an over-the-counter package. Many medicine recall records list no barcode, so search by name if a scan finds nothing.</p>
<h2>2. Compare the NDC</h2>
<p>The NDC (National Drug Code) is a 10 or 11-digit number in three parts, such as 12345-678-90. The parts identify the company, the product and the package size. Look for "NDC" on the box or label.</p>
<p>The same NDC can be written with or without dashes, or with an extra zero. If it is close but not the same, ask your pharmacist. An NDC doesn't mean the FDA has approved a medicine.</p>
<h2>3. Compare the lot number</h2>
<p>The lot number identifies the batch. Look for "Lot" near the expiration date on the box, the bottle label, the blister pack or the crimped end of a tube. Of ${n(med.length)} FDA medicine recalls since 2012, ${medShare(/\blots?\b/i)} list a lot number and ${medShare(/\bexp/i)} an expiration date.</p>
<h2>4. No lot number on a pharmacy bottle?</h2>
<p>A bottle filled by a pharmacy may not show the maker's lot number. Call the pharmacy with the prescription number and the recall page open. Ask:</p>
<p>· Is this the maker and NDC you gave me?<br>· Was my refill from a recalled lot?<br>· If you can't tell, what should I do?<br>· If it was, can you replace it?</p>
<h2>If your medicine is part of a recall</h2>
<p><b>Class I:</b> the FDA calls these urgent and says to follow the recalling company's instructions. Call your pharmacist or doctor right away about a replacement.</p>
<p><b>Class II and III:</b> the FDA says you can generally keep taking the medicine unless the company says otherwise. Call your pharmacist or doctor with questions.</p>
<p>The company may ask you to return the medicine to where you got it. The FDA says most retailers have return and refund policies for recalled medicines. See <a href="/help/recall-classes/">what recall classes mean</a>.</p>
<h2>If you're told to throw it away</h2>
<p>The FDA says a drug take-back location or prepaid mail-back envelope is best. If you can't use one, check the FDA's flush list. For medicines not on that list, mix them with something unappealing such as used coffee grounds or cat litter, seal them in a bag, put it in the trash, and scratch out your details on the label. Needles and syringes have separate instructions.</p>
<h2>Report a problem</h2>
<p>Tell the FDA about a side effect or quality problem through <a href="${MORE_SRC.medwatch[1]}" rel="noopener">MedWatch</a>. In an emergency, call 911.</p>
<p class="muted">This is general information, not medical advice. Tips on where to look for a lot number and what to ask are from RecallBeagle, not the FDA.</p>
<h2>Recent medicine recalls</h2>
${links(medYear.filter(ok).slice(0, 8))}
<p><a href="/medicine/">See all medicine recalls</a></p>
${sources([MORE_SRC.drug, MORE_SRC.ndc, MORE_SRC.ndcRule, MORE_SRC.disposal, MORE_SRC.medwatch, MORE_SRC.drugData])}`);

    const WHY = [
      ['Quality rules not followed (CGMP)', /c?gmp deviat|lack of processing controls|manufacturing practice/i],
      ['May not be sterile', /steril(?!e products)/i],
      ['Impurities or breakdown', /impurit|degradation|nitrosamine|ndma|chemical contamination|cross[- ]contamination/i],
      ['Label or packaging errors', /label|mix-?up|missing (?:insert|leaflet)/i],
      ["Doesn't dissolve as it should", /dissolution/i],
      ['Too weak or too strong', /sub-?potent|super-?potent|potency|content uniformity|\bassay\b/i],
      ['Particles or foreign material', /particulate|foreign (?:substance|tablet|capsule|matter|object)|\bglass\b|\bmetal\b/i],
      ['Sold without FDA approval', /without (?:an )?approved|unapproved|undeclared (?:sildenafil|tadalafil|sibutramine)/i],
      ['Container or delivery device', /defective (?:container|delivery)|\bleak|\bclosure/i],
      ['Germs in a non-sterile product', /microbial contamination|burkholderia|bacteria/i],
    ];
    // Each recall is counted once, under the reason its record names first.
    const why = (r) => { let best = null; for (const [k, re] of WHY) { const i = (r.reason || '').search(re); if (i >= 0 && (!best || i < best[1])) best = [k, i]; } return best ? best[0] : 'Other reasons'; };
    const whyCount = (rs) => rs.reduce((m, r) => m.set(why(r), (m.get(why(r)) || 0) + 1), new Map());
    const wAll = whyCount(med); const wYear = whyCount(medYear);
    const rows = [...wAll.entries()].sort((a, b) => (a[0] === 'Other reasons') - (b[0] === 'Other reasons') || b[1] - a[1]);
    const cls = (c) => medYear.filter((r) => r.cls === c).length;
    helpPage('/help/why-medicines-are-recalled/', 'Why medicines get recalled', `The most common reasons in ${n(med.length)} FDA medicine recalls since 2012, and what each one means.`, `
<p>RecallBeagle grouped ${n(med.length)} FDA medicine recalls since 2012 by the reason each record gives first. The FDA describes a drug recall as a voluntary action by a company to remove a defective medicine from the market or warn about a possible risk.</p>
${table(['Reason', 'Since 2012', 'Share', 'Past 12 months'], rows.map(([k, c]) => [esc(k), n(c), pct(c, med.length), n(wYear.get(k) || 0)]))}
<p class="muted">Grouped from the wording of each record, so treat these as close estimates. One record can cover many products.</p>
<h2>What the reasons mean</h2>
<p><b>Quality rules not followed (CGMP).</b> CGMP stands for current good manufacturing practice, the FDA's rules for how medicines are made and tested. The FDA says breaking them doesn't necessarily mean something is wrong with the medicine itself.</p>
<p><b>May not be sterile.</b> Injections, eye drops and similar products must be free of germs. "Lack of assurance of sterility" means the company couldn't be sure, not that germs were found.</p>
<p><b>Impurities or breakdown.</b> Tests found too much of an unwanted substance. One group is nitrosamines, which are also common in water and foods. The FDA says they may raise the risk of cancer if people are exposed to more than the acceptable level over a long time, and that patients shouldn't stop their medicine without talking to a health care professional.</p>
<p><b>Label or packaging errors.</b> The label, leaflet or package had wrong or missing information, or held the wrong product.</p>
<p><b>Doesn't dissolve as it should.</b> A tablet or capsule failed a test of how it releases its medicine.</p>
<p><b>Too weak or too strong.</b> The amount of active ingredient was, or could be, outside its limits. Records call this subpotent or superpotent.</p>
<p><b>Particles or foreign material.</b> Something that doesn't belong was found, such as a particle in an injection or a different tablet in the bottle.</p>
<p><b>Sold without FDA approval.</b> The product was sold without the approval it needed. Some records name a drug that wasn't on the label.</p>
<h2>How serious are they?</h2>
<p>The FDA gives each recall a class. Of ${n(medYear.length)} medicine recalls in the past 12 months, ${n(cls('Class I'))} were Class I (the most serious), ${n(cls('Class II'))} Class II and ${n(cls('Class III'))} Class III.${cls('Not Yet Classified') ? ' The rest had no class yet.' : ''} The same reason can fall in different classes, so check the class on the recall page. See <a href="/help/recall-classes/">what recall classes mean</a>.</p>
<h2>If your medicine is on the list</h2>
<p>Don't stop a prescription medicine on your own. <a href="/help/check-medicine-recalls/">Check the lot number</a>, then ask your pharmacist or doctor.</p>
<p class="muted">This is general information, not medical advice.</p>
<p><a href="/medicine/">See all medicine recalls</a></p>
${sources([MORE_SRC.drug, MORE_SRC.drugList, MORE_SRC.cgmp, MORE_SRC.nitro, MORE_SRC.drugData])}`);

    const cp = newest(all.filter((r) => r.source === 'CPSC'));
    const cpYear = cp.filter((r) => r.date > yearAgo);
    const cpText = (r) => [r.title, r.headline, r.description, r.reason, r.whatToDo].join(' ');
    const baby = newest(all.filter((r) => r.cats.includes('baby') && r.source !== 'FDA'));
    const tenAgo = `${Number(TODAY.slice(0, 4)) - 10}${TODAY.slice(4)}`;
    const dropSide = cp.filter((r) => /drop[- ]side/i.test(cpText(r))).length;
    helpPage('/help/secondhand-baby-gear/', 'Check second-hand baby gear for recalls', 'What to check before you buy, borrow or accept a used crib, sleeper, car seat or stroller, and what federal law bans.', `
<p>Recalls don't expire, and used baby gear can be older than the news about it. RecallBeagle lists ${n(baby.length)} recalls of baby gear and children's items from CPSC and NHTSA. ${n(baby.filter((r) => r.date < tenAgo).length)} of them are more than 10 years old.</p>
<h2>Before you use it</h2>
<p><b>1. Find the label.</b> Look for the maker, the model name or number, and the date it was made. It may be under the seat, on the frame or beneath the mattress. No label means you can't check it properly.</p>
<p><b>2. Search for a recall.</b> <a href="/search/">Search the brand and model</a>, or <a href="/baby-gear/">browse baby gear recalls</a>. Then compare the model number and dates.</p>
<p><b>3. Check for the repair.</b> Some recalls are fixed with a free part. Ask the seller whether it was fitted, or contact the company.</p>
<p><b>4. Look it over.</b> CPSC advises against selling nursery furniture that is broken or wobbly, or infant products with missing parts, even when they haven't been recalled.</p>
<h2>Items to avoid</h2>
<p><b>Cribs that don't meet the 2011 standard.</b> Since June 28, 2011, any crib sold or resold, new or used, has had to meet a federal safety standard. An older crib may not. RecallBeagle has ${n(dropSide)} CPSC recalls that mention drop-side cribs.</p>
<p><b>Inclined sleepers.</b> Federal law bans sleep products for babies up to 1 year old with a surface tilted more than 10 degrees, whenever they were made.</p>
<p><b>Padded crib bumpers.</b> These are banned too, whenever they were made. Non-padded mesh liners are not covered by the ban.</p>
<p>For sleep, CPSC says to lay a baby on their back in a crib or similar product with only a fitted sheet: no pillows, blankets or bumpers.</p>
<h2>Used car seats</h2>
<p>The American Academy of Pediatrics advises against a used car seat unless you know its history. It says not to use one that:</p>
<p>· was in a moderate or severe crash<br>· is past its expiration date<br>· has no label with the date made and model number<br>· has no instructions<br>· has cracks or missing parts<br>· was recalled, unless you know it has been fixed</p>
<p>Car seat recalls come from NHTSA. <a href="${SRC.nhtsa}" rel="noopener">Search by brand and model</a> or call ${HOTLINE}.</p>
<h2>Selling or giving it away</h2>
<p>Federal law generally makes it illegal to sell a recalled product. CPSC says its rules apply to anyone who sells consumer products, including at thrift stores and yard sales. If yours was recalled, follow the recall instead of passing it on.</p>
<h2>After you bring it home</h2>
<p>Makers of cribs, strollers and similar products must offer registration, by card or online. Register it in your name so the company can reach you about a recall. You can also save it in <a href="/my-stuff/">My stuff</a>.</p>
<p>Questions? CPSC's hotline is ${HOT}.</p>
<h2>Newest baby gear recalls</h2>
${links(baby.slice(0, 10))}
<p><a href="/baby-gear/">See all baby gear recalls</a></p>
${sources([MORE_SRC.resale, MORE_SRC.sleep, MORE_SRC.crib, MORE_SRC.cribGuide, MORE_SRC.incline, MORE_SRC.bumper, MORE_SRC.sell, MORE_SRC.aap, MORE_SRC.nhtsa, MORE_SRC.cpsc])}`);

    const li = cp.filter((r) => r.date >= '2012-01-01' && /lithium[- ]ion|li-ion/i.test(cpText(r)) && !/ingest/i.test(r.reasonShort || '') && /fire|burn|overheat|explo|ignit/i.test(`${r.headline} ${r.reasonShort} ${r.reason}`));
    helpPage('/help/lithium-ion-battery-recalls/', 'Lithium-ion battery recalls', 'What to do with a recalled lithium-ion battery or device, why it should not go in the trash or a store drop box, and warning signs.', `
<p>Lithium-ion batteries power phones, power banks, e-bikes, tools and toys. RecallBeagle has ${n(li.length)} CPSC recalls since 2012 that mention them and list a fire, burn or overheating hazard, including ${n(li.filter((r) => r.date > yearAgo).length)} in the past 12 months.</p>
<h2>If your battery or device is recalled</h2>
<p><b>1. Stop using and charging it.</b> Unplug it.</p>
<p><b>2. Open the recall page and follow "What to do".</b> Many companies ask for a photo of the product marked "Recalled" before they send a refund or replacement. Don't get rid of it until you have what they need.</p>
<p><b>3. Keep it away from anything that can burn</b> until you can dispose of it.</p>
<h2>Don't put it in the trash or a store battery box</h2>
<p>CPSC recall notices say not to put a recalled lithium-ion battery or device in:</p>
<p>· the trash<br>· curbside recycling<br>· the used-battery boxes at retail and home improvement stores</p>
<p>CPSC says recalled lithium-ion batteries need different handling because they carry a greater risk of fire.</p>
<h2>How to dispose of it</h2>
<p><b>1. Call your local household hazardous waste center first.</b> Ask whether it accepts <b>recalled</b> lithium-ion batteries. CPSC says it may, so don't assume.</p>
<p><b>2. If it doesn't,</b> CPSC says to ask your city or county what to do.</p>
<p><b>3. Before you move it,</b> the EPA says to cover the battery's terminals with non-conductive tape, or put each battery in its own plastic bag.</p>
<h2>If it is swollen or damaged</h2>
<p>The EPA says swelling is a sign of damage and a fire hazard. Don't charge it. Put it somewhere away from anything flammable, such as in a bucket of sand or cat litter, and contact the maker, the store or your local waste program. If a fire has started or seems about to, get away from it and call 911.</p>
<h2>Charging tips from CPSC</h2>
<p>CPSC gives this advice for e-bikes, scooters and similar devices:</p>
<p>· Stay nearby while it charges, and don't charge it while you sleep.<br>· Use only the charger that came with it or one the maker recommends.<br>· Don't use modified or rebuilt battery packs.</p>
<h2>Batteries that aren't recalled</h2>
<p>The EPA says no lithium-ion battery should go in household trash or recycling bins. Take it to a battery recycling or household hazardous waste collection point.</p>
<h2>Newest of these recalls</h2>
${links(li.slice(0, 12))}
${sources([MORE_SRC.cpsc, MORE_SRC.micro, MORE_SRC.epa, MORE_SRC.epaFaq])}`);

    const rem = cp.filter((r) => r.date >= '2016-01-01' && r.whatToDo);
    const remY = rem.filter((r) => r.date > yearAgo);
    const REM = [['Refund', /refund/i], ['Replacement', /replace/i], ['Repair', /repair/i]];
    helpPage('/help/refund-repair-replace/', 'Refund, repair or replacement', 'What a consumer product recall can offer, who decides, and how to claim it.', `
<p>A consumer product recall tells you how the company will put things right. It is usually a refund, a replacement or a repair. The recall page's <b>What to do</b> section says which one applies.</p>
<h2>How often each is offered</h2>
${table(['Remedy mentioned', 'Since 2016', 'Share', 'Past 12 months'], REM.map(([k, re]) => { const c = rem.filter((r) => re.test(r.whatToDo)).length; const cy = remY.filter((r) => re.test(r.whatToDo)).length; return [k, n(c), pct(c, rem.length), `${n(cy)} (${pct(cy, remY.length)})`]; }))}
<p class="muted">From the wording of ${n(rem.length)} CPSC recalls. Some mention more than one remedy, so the shares don't add up to 100%.</p>
<h2>What each one means</h2>
<p><b>Refund.</b> You get money back. CPSC says this can be a full or partial refund, or a gift card. Some notices let you choose between cash and store credit.</p>
<p><b>Replacement.</b> You get a new product, or a new part to swap in.</p>
<p><b>Repair.</b> The company fixes it, or sends a free kit so you can.</p>
<p>Many recalls also ask you to destroy or throw away the product.</p>
<h2>How to claim</h2>
<p><b>1. Stop using the product</b> if the recall says to.</p>
<p><b>2. Match the model, date code or serial number</b> with the recall page.</p>
<p><b>3. Contact the company using the details in the recall notice.</b> Avoid numbers from ads or unexpected messages. A real recall can be found on <a href="${SRC.cpsc}" rel="noopener">CPSC's site</a>.</p>
<p><b>4. Don't throw it out yet.</b> You may need to send a photo of the product marked "Recalled", cut a cord or return a part first.</p>
<p><b>5. Keep a record.</b> Save photos, emails and any claim number. A receipt helps, but read the notice, because many don't ask for one.</p>
<h2>What the law says</h2>
<p>When CPSC orders a company to act, federal law allows three remedies: repair, replacement or a refund of the purchase price. Under such an order:</p>
<p>· The company can't charge you for the remedy.<br>· It must pay back reasonable and foreseeable costs you had in using the remedy.<br>· It may lower a refund for use if you had the product for a year or more.</p>
<p>CPSC decides which remedies serve the public, so you may not get to pick. In other recalls, the notice sets the terms.</p>
<h2>If the company doesn't respond</h2>
<p>Call CPSC's hotline at ${HOT}. You can also report the problem at <a href="${SRC.cpscReport}" rel="noopener">SaferProducts.gov</a>.</p>
<h2>Cars, food and medicine work differently</h2>
<p>Car recalls are repaired free at a dealer: see <a href="/help/check-car-recalls/">how to check your car</a>. For food and medicine, see <a href="/help/recalled-product/">what to do if you own a recalled product</a>.</p>
<p class="muted">This is general information, not legal advice.</p>
<p><a href="/products/">See all consumer product recalls</a></p>
${sources([MORE_SRC.cpsc, MORE_SRC.remedy, MORE_SRC.contact, ['SaferProducts.gov: Report an unsafe product', SRC.cpscReport]])}`);
  }

  // Monthly roundups: one page per calendar month that has recalls, last 12 months.
  const [ty, tm] = TODAY.split('-').map(Number);
  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const months = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(Date.UTC(ty, tm - 1 - i, 1));
    const key = d.toISOString().slice(0, 7);
    const recs = all.filter((r) => r.date && r.date.startsWith(key) && r.date <= TODAY);
    if (recs.length) months.push({ key, label: `${MONTH_NAMES[d.getUTCMonth()]} ${d.getUTCFullYear()}`, recs, current: i === 0 });
  }
  for (const [i, m] of months.entries()) {
    const url = `/recalls/${m.key}/`;
    const bySrc = (s) => m.recs.filter((r) => r.source === s).length;
    const cls1 = m.recs.filter((r) => r.cls === 'Class I').length;
    const parts = [['CPSC', bySrc('CPSC')], ['FDA', bySrc('FDA')], ['NHTSA', bySrc('NHTSA')]].filter(([, c]) => c).map(([s, c]) => `${n(c)} from ${s}`);
    const summary = `${n(m.recs.length)} recall${m.recs.length === 1 ? '' : 's'} started in ${m.label}${m.current ? ' so far' : ''}: ${parts.join(', ')}.${cls1 ? ` ${n(cls1)} of the FDA recalls are Class I, the FDA's most serious level.` : ''}`;
    const sections = Object.entries(CATS)
      .map(([k, c]) => {
        const rs = m.recs.filter((r) => primaryCat(r.cats) === k);
        if (!rs.length) return '';
        const shown = rs.slice(0, 100);
        return `<section class="sec"><div class="sec-h"><h2>${esc(c.label)} <small>${n(rs.length)}</small></h2><a href="${c.path}">All ${esc(c.label.toLowerCase())}</a></div><ul class="list">${shown.map(rowHtml).join('')}</ul>${rs.length > shown.length ? `<p class="muted">And ${n(rs.length - shown.length)} more in <a href="${c.path}">${esc(c.label)}</a>.</p>` : ''}</section>`;
      })
      .join('');
    const newer = months[i - 1];
    const older = months[i + 1];
    const inner = `<p class="crumbs"><a href="/recalls/">Recalls by month</a></p><div class="ph"><h1>${esc(m.label)} recalls</h1><p>${esc(summary)}</p></div>
<p class="muted">Recalls are grouped by the date the recall started. FDA recalls are often added to its weekly Enforcement Report weeks after they start, so earlier months can still grow.</p>
${sections}
<nav class="pager" aria-label="Months">${newer ? `<a class="btn btn-ghost" href="/recalls/${newer.key}/" rel="prev">${esc(newer.label)}</a>` : '<span></span>'}${older ? `<a class="btn btn-ghost" href="/recalls/${older.key}/" rel="next">${esc(older.label)}</a>` : ''}</nav>`;
    write(url, page({ title: `${m.label} recalls`, desc: summary, canonical: url, body: shell(inner) }), { sitemap: true, lastmod: TODAY });
  }
  write('/recalls/', page({ title: 'Recalls by month', desc: 'U.S. recalls from CPSC, FDA and NHTSA grouped by the month they started.', canonical: '/recalls/', body: shell(`<p class="crumbs"><a href="/help/">Help</a></p><div class="ph"><h1>Recalls by month</h1><p>Every recall on RecallBeagle that started in the past 12 months, grouped by month.</p></div><ul class="grid-links">${months.map((m) => `<li><a href="/recalls/${m.key}/">${esc(m.label)}<small>${n(m.recs.length)}</small></a></li>`).join('')}</ul>`) }), { sitemap: true, lastmod: TODAY });

  write('/help/', page({ title: 'Recall help', desc: 'Guides to checking for recalls, what recall warnings mean, and what to do if something you own is recalled.', canonical: '/help/', body: shell(`<div class="ph"><h1>Recall help</h1><p>Short guides built from what CPSC, FDA and NHTSA publish.</p></div>
<ul class="list">
${GUIDES.map(guideRow).join('')}
<li><a class="row" href="/recalls/"><span class="row-t"><b>Recalls by month</b><span>${months[0] ? `${esc(months[0].label)}: ${n(months[0].recs.length)} recalls${months[0].current ? ' so far' : ''}` : 'Monthly roundups'}</span></span></a></li>
</ul>`) }), { sitemap: true, lastmod: TODAY });
}

write('/404.html', page({ title: 'Page not found', desc: 'Page not found.', noindex: true, body: shell(`<div class="ph"><h1>The beagle lost the trail</h1><p>That page doesn't exist. Try a search.</p></div>${searchForm()}`) }));
write('/offline/', page({ title: 'Offline', desc: 'You are offline.', noindex: true, body: shell(`<div class="ph"><h1>No connection</h1><p>The beagle needs the internet to check recalls. Reconnect and try again.</p></div>`) }));

// ---------------------------------------------------------------- search index
{
  const tokMap = new Map();
  const add = (tok, i) => {
    let s = tokMap.get(tok);
    if (!s) tokMap.set(tok, (s = new Set()));
    s.add(i);
  };
  const upcMap = new Map();
  for (const r of all) {
    const parts = [r.title, r.firm, r.reasonShort, r.headline, r.component, r.campaign, r.recallNumber];
    for (const p of (r.products || []).slice(0, 15)) parts.push(p.name);
    if (r.source === 'CPSC') for (const p of r.products || []) parts.push(p.detail);
    if (r.source === 'NHTSA') for (const v of r.vehicles) parts.push(v.make, v.model, ...v.years.map(String));
    if (r.source === 'FDA' && r.fdaKind !== 'device') {
      // Lot and code tokens let people search by lot number (capped so the index stays small).
      const codeToks = tokenize((r.products || []).slice(0, 10).map((p) => p.codes).join(' ')).filter((t) => /\d/.test(t) && t.length >= 4);
      parts.push(codeToks.slice(0, 60).join(' '));
    }
    for (const u of r.upcs || []) parts.push(u);
    for (const t of new Set(tokenize(parts.filter(Boolean).join(' ')))) if (t.length <= 24) add(t, r.idx);
    for (const c of r.upcCores || []) {
      if (!upcMap.has(c)) upcMap.set(c, new Set());
      upcMap.get(c).add(r.idx);
    }
  }
  const shards = new Map();
  for (const [tok, set] of tokMap) {
    const k = tok.slice(0, 2);
    if (!shards.has(k)) shards.set(k, {});
    shards.get(k)[tok] = [...set].sort((a, b) => a - b);
  }
  let bytes = 0;
  fs.mkdirSync(path.join(DIST, 'data/t'), { recursive: true });
  for (const [k, obj] of shards) {
    const s = JSON.stringify(obj);
    bytes += s.length;
    fs.writeFileSync(path.join(DIST, 'data/t', `${k}.json`), s);
  }
  const ushards = new Map();
  for (const [c, set] of upcMap) {
    const k = c.slice(0, 2);
    if (!ushards.has(k)) ushards.set(k, {});
    ushards.get(k)[c] = [...set];
  }
  fs.mkdirSync(path.join(DIST, 'data/u'), { recursive: true });
  for (const [k, obj] of ushards) fs.writeFileSync(path.join(DIST, 'data/u', `${k}.json`), JSON.stringify(obj));
  fs.mkdirSync(path.join(DIST, 'data/d'), { recursive: true });
  for (let c = 0; c * CHUNK < all.length; c++) {
    const docs = all.slice(c * CHUNK, (c + 1) * CHUNK).map((r) => [r.path, r.title, r.reasonShort, r.level, r.date, r.source, primaryCat(r.cats)]);
    fs.writeFileSync(path.join(DIST, 'data/d', `${c}.json`), JSON.stringify(docs));
  }
  log(`search: ${tokMap.size} tokens in ${shards.size} shards (${(bytes / 1e6).toFixed(1)} MB), ${upcMap.size} UPC keys`);
}

// ---------------------------------------------------------------- sitemap, robots, status, sw
{
  const files = [];
  for (let i = 0; i * 40000 < sitemapUrls.length; i++) {
    const slice = sitemapUrls.slice(i * 40000, (i + 1) * 40000);
    const name = `sitemap-${i + 1}.xml`;
    fs.writeFileSync(path.join(DIST, name), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${slice.map(([u, lm]) => `<url><loc>${cfg.origin}${esc(u)}</loc>${lm ? `<lastmod>${lm.slice(0, 10)}</lastmod>` : ''}</url>`).join('\n')}\n</urlset>\n`);
    files.push(name);
  }
  fs.writeFileSync(path.join(DIST, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${files.map((f) => `<sitemap><loc>${cfg.origin}/${f}</loc><lastmod>${TODAY}</lastmod></sitemap>`).join('\n')}\n</sitemapindex>\n`);
  fs.writeFileSync(path.join(DIST, 'robots.txt'), `User-agent: *\nAllow: /\nDisallow: /search/\nDisallow: /my-stuff/\n\nSitemap: ${cfg.origin}/sitemap.xml\n`);
  fs.writeFileSync(
    path.join(DIST, 'llms.txt'),
    `# RecallBeagle

> Free lookup of U.S. government recalls for cars, car seats, food, medicine, medical devices, pet food and consumer products. Every recall page restates one agency record (CPSC, FDA or NHTSA) and links to it. Rebuilt daily; data as of ${TODAY}.

RecallBeagle reports what the agency published and adds no ratings or verdicts. A missing match does not mean a product is safe. The official agency record is the final word.

## Browse by category
${Object.values(CATS).map((c) => `- [${c.label}](${cfg.origin}${c.path})`).join('\n')}

## Guides
${GUIDES.map((g) => `- [${g.title}](${cfg.origin}${g.url})`).join('\n')}
- [Recalls by month](${cfg.origin}/recalls/)

## About the data
- [About RecallBeagle and its sources](${cfg.origin}/about/)
- [Sitemap of every recall page](${cfg.origin}/sitemap.xml)

## Sources
- [CPSC recalls](${AGENCY.CPSC.home})
- [FDA recalls](${AGENCY.FDA.home})
- [NHTSA recalls](${AGENCY.NHTSA.home})
`
  );
  fs.writeFileSync(path.join(DIST, `${cfg.indexNowKey}.txt`), cfg.indexNowKey);
  if (cfg.adsenseClient) fs.writeFileSync(path.join(DIST, 'ads.txt'), `google.com, ${cfg.adsenseClient.replace(/^ca-/, '')}, DIRECT, f08c47fec0942fa0\n`);

  const newest = {};
  for (const r of all) if (!newest[r.source] || r.date > newest[r.source]) newest[r.source] = r.date;
  // A long-lived recall page the health check can load every day.
  const sample = all.find((r) => r.id === 'nhtsa-15V285000') || all[Math.floor(all.length / 2)];
  fs.writeFileSync(
    path.join(DIST, 'status.json'),
    JSON.stringify({ builtAt: BUILD_DATE.toISOString(), records: all.length, pages: pageCount, newestRecord: newest, sources: status.sources, samplePath: sample.path, sampleQuery: 'honda' }, null, 2),
  );

  // this-month.json: small cross-site feed read by protectmyinterests.org/this-month/.
  // Window is the 30 days ending on the "Updated" date shown on the home page. Every record has a detail page.
  {
    const lastData = Object.values(status.sources).map((s) => s.lastSuccess).filter(Boolean).sort().pop();
    const asOf = (lastData || TODAY).slice(0, 10);
    const WINDOW = 30;
    const from = new Date(Date.parse(asOf + 'T00:00:00Z') - (WINDOW - 1) * 86400000).toISOString().slice(0, 10);
    // CPSC records with no product name fall back to the headline ("Firm Recalls Product Due to Hazard").
    // The feed shows only the product part so no hazard wording appears in it.
    const feedTitle = (t) => {
      let s = t.trim().replace(/\s*\(Recall Alert\)\s*$/i, '');
      const m = s.match(/^.+?\s+Recalls\s+(.+?)(?:\s+Due to\b.*)?$/i);
      if (m) s = m[1];
      return s.replace(/\s+Due to\b.*$/i, '').trim() || t.trim();
    };
    const inWindow = all.filter((r) => r.date && r.date >= from && r.date <= asOf && r.title); // `all` is newest first
    const feed = {
      version: 1,
      site: 'RecallBeagle',
      site_url: cfg.origin + '/',
      generated_at: BUILD_DATE.toISOString().replace(/\.\d+Z$/, 'Z'),
      data_as_of: asOf,
      window_days: WINDOW,
      count: inWindow.length,
      count_label: `new recalls posted in the past ${WINDOW} days`,
      items: inWindow.slice(0, 5).map((r) => ({
        title: clipText(feedTitle(r.title), 90),
        ...(CATS[primaryCat(r.cats)] ? { detail: CATS[primaryCat(r.cats)].label } : {}),
        source: r.source,
        date: r.date,
        date_label: 'Posted',
        url: cfg.origin + r.path,
      })),
      all_url: cfg.origin + '/',
    };
    fs.writeFileSync(path.join(DIST, 'this-month.json'), JSON.stringify(feed, null, 2) + '\n');
  }

  const version = crypto.createHash('sha1').update(JSON.stringify(A) + BUILD_DATE.toISOString()).digest('hex').slice(0, 10);
  const precache = ['/', '/scan/', '/offline/', '/my-stuff/', '/search/', A.css, A.app, A.scan, '/manifest.webmanifest', '/icons/icon-192.png', '/favicon.svg'];
  const sw = fs.readFileSync(path.join(ROOT, 'src/sw.js'), 'utf8').replace('__VERSION__', version).replace('__PRECACHE__', JSON.stringify(precache));
  fs.writeFileSync(path.join(DIST, 'sw.js'), sw);
  if (process.env.CNAME) fs.writeFileSync(path.join(DIST, 'CNAME'), process.env.CNAME + '\n');
  fs.writeFileSync(path.join(DIST, '.nojekyll'), '');
}

log(`done: ${pageCount} pages in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
