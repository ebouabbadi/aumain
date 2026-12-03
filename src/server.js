import express from 'express';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as store from './store.js';
import * as ig from './instagram.js';
import { handleComment, handleMessaging, handleFbFeed } from './flow.js';
import { privacyPage, termsPage, dataDeletionPage } from './legal.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;
const VERIFY_TOKEN = process.env.VERIFY_TOKEN || '';
// Secret can be set in .env or pasted in the dashboard (saved in data/db.json).
const appSecret = () => store.getDb().appSecret || process.env.APP_SECRET || '';
let ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;

store.load();

if (!ADMIN_PASSWORD) {
  ADMIN_PASSWORD = crypto.randomBytes(6).toString('hex');
  console.warn(`! ADMIN_PASSWORD ma kaynch f .env — password mo2a9at: ${ADMIN_PASSWORD}`);
}

const app = express();
app.set('trust proxy', true);
app.use(express.json({ limit: '2mb', verify: (req, _res, buf) => (req.rawBody = buf) }));

app.get('/health', (_req, res) => res.json({ ok: true }));

// Public legal pages (Meta App Review needs these URLs).
app.get('/privacy', (_req, res) => res.send(privacyPage()));
app.get('/terms', (_req, res) => res.send(termsPage()));
app.get('/data-deletion', (_req, res) => res.send(dataDeletionPage()));

// ── Meta webhooks (public) ──

app.get('/webhook', (req, res) => {
  const ok = req.query['hub.mode'] === 'subscribe' && VERIFY_TOKEN && req.query['hub.verify_token'] === VERIFY_TOKEN;
  if (!ok) return res.sendStatus(403);
  store.addLog('info', 'Webhook verified by Meta ✅');
  res.status(200).send(req.query['hub.challenge']);
});

app.post('/webhook', (req, res) => {
  if (appSecret() && !validSignature(req)) {
    store.addLog('warn', 'Webhook rejected: signature ghalta (APP_SECRET s7i7?)');
    return res.sendStatus(401);
  }
  res.sendStatus(200); // answer Meta fast, work after
  processWebhook(req.body).catch((e) => store.addLog('error', `Webhook processing failed: ${e.message}`));
});

function validSignature(req) {
  const got = Buffer.from(req.get('x-hub-signature-256') || '');
  const expected = Buffer.from(
    'sha256=' + crypto.createHmac('sha256', appSecret()).update(req.rawBody || '').digest('hex'),
  );
  return got.length === expected.length && crypto.timingSafeEqual(got, expected);
}

async function processWebhook(body) {
  // One-line summary of every delivery (helps debug what Meta actually sends).
  const summary = (body?.entry || []).flatMap((e) => [
    ...(e.changes || []).map((c) => `change:${c.field}`),
    ...(e.standby || []).map(() => 'standby'),
    ...(e.messaging || []).map((m) =>
      `messaging:${Object.keys(m).filter((k) => !['sender', 'recipient', 'timestamp'].includes(k)).join('+')}${m.message?.is_echo ? '(echo)' : ''}`,
    ),
  ]);
  console.log(`  ↳ webhook ${body?.object}: ${summary.join(', ') || 'empty'}`);
  const safe = (fn) => fn().catch((e) => store.addLog('error', e.message));
  if (body?.object === 'page') {
    // Facebook Page: comments arrive in "feed", Messenger button taps in "messaging".
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        if (change.field === 'feed') await safe(async () => handleFbFeed(change.value, entry.id));
      }
      for (const event of entry.messaging || []) await safe(() => handleMessaging(event, entry.id));
    }
    return;
  }
  if (body?.object !== 'instagram') return;
  for (const entry of body.entry || []) {
    // entry.id = the Instagram account the event is for → routes to the right connected account.
    for (const change of entry.changes || []) {
      if (change.field === 'comments') await safe(() => handleComment(change.value, entry.id));
      else if (change.field === 'messages' || change.field === 'messaging_postbacks')
        await safe(() => handleMessaging(change.value, entry.id));
    }
    for (const event of entry.messaging || []) await safe(() => handleMessaging(event, entry.id));
    // When another app (e.g. ManyChat) owns the conversation, Meta delivers events as "standby".
    for (const event of entry.standby || []) await safe(() => handleMessaging(event, entry.id));
  }
}

// ── Login (cookie session; Basic auth still accepted for scripts) ──

const sameSecret = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
const sessionValue = () => crypto.createHmac('sha256', ADMIN_PASSWORD).update('instaauto-session').digest('hex');
const readCookie = (req, name) =>
  (req.get('cookie') || '')
    .split(';')
    .map((c) => c.trim().split('='))
    .find(([k]) => k === name)?.[1];

const loginPage = (error = '') => `<!doctype html><html lang="fr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>InstaAuto — Login</title>
<link rel="stylesheet" href="/style.css"></head><body>
<main style="max-width:360px;margin:12vh auto;padding:0 16px">
<div class="brand" style="justify-content:center;margin-bottom:20px"><span class="logo">◎</span> InstaAuto</div>
<form method="post" action="/login" class="connect" style="display:grid;gap:12px">
<label style="font-weight:600;font-size:13px">Password
<input name="password" type="password" autofocus required style="display:block;width:100%;margin-top:4px;padding:10px;font:inherit;border:1px solid var(--line);border-radius:8px;background:var(--bg);color:var(--text)"></label>
${error ? `<div style="color:var(--err);font-size:13px">${error}</div>` : ''}
<button class="btn primary" type="submit">Dkhol</button></form></main></body></html>`;

app.get('/login', (_req, res) => res.send(loginPage()));

app.post('/login', express.urlencoded({ extended: false }), (req, res) => {
  if (!sameSecret(req.body.password || '', ADMIN_PASSWORD)) return res.status(401).send(loginPage('Password ghalet'));
  res.set(
    'Set-Cookie',
    `ia_session=${sessionValue()}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${60 * 60 * 24 * 30}${req.secure ? '; Secure' : ''}`,
  );
  res.redirect('/');
});

app.get('/logout', (_req, res) => {
  res.set('Set-Cookie', 'ia_session=; Path=/; Max-Age=0').redirect('/login');
});

// ── Everything below needs the admin password ──

app.use((req, res, next) => {
  if (sameSecret(readCookie(req, 'ia_session') || '', sessionValue())) return next();
  const [scheme, encoded] = (req.get('authorization') || '').split(' ');
  if (scheme === 'Basic' && encoded) {
    const decoded = Buffer.from(encoded, 'base64').toString();
    if (sameSecret(decoded.slice(decoded.indexOf(':') + 1), ADMIN_PASSWORD)) return next();
  }
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Login required' });
  if (req.path === '/style.css') return next(); // login page styling
  res.redirect('/login');
});

app.get('/api/state', (req, res) => {
  const db = store.getDb();
  res.json({
    accounts: store.publicAccounts(),
    dryRun: ig.isDryRun,
    hasAppSecret: Boolean(appSecret()),
    webhookUrl: `${req.protocol}://${req.get('host')}/webhook`,
    verifyToken: VERIFY_TOKEN,
    rules: db.rules,
    ruleDefaults: store.RULE_DEFAULTS,
    stats: db.stats,
    log: db.log.slice(0, 100),
  });
});

app.post('/api/rules', (req, res) => res.json(store.createRule(req.body)));

app.put('/api/rules/:id', (req, res) => {
  const rule = store.updateRule(req.params.id, req.body);
  rule ? res.json(rule) : res.sendStatus(404);
});

app.delete('/api/rules/:id', (req, res) => res.sendStatus(store.deleteRule(req.params.id) ? 204 : 404));

app.get('/api/media', async (req, res) => {
  const acc = store.getAccount(String(req.query.account || '')) || store.getDb().accounts[0];
  if (!acc) return res.status(400).json({ error: 'Ma kayn 7tta compte connecté' });
  try {
    res.json((await ig.listMedia(acc)).data || []);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// Paste a Meta access token: every Instagram account it gives access to gets connected.
app.post('/api/accounts', async (req, res) => {
  const token = String(req.body.token || '').trim();
  if (!token) return res.status(400).json({ error: 'Token khawi' });
  try {
    res.json({ accounts: await connectToken(token) });
  } catch (e) {
    store.addLog('error', `Token ma khdamch: ${e.message}`);
    res.status(400).json({ error: e.message });
  }
});

app.delete('/api/accounts/:id', (req, res) => {
  const acc = store.getAccount(req.params.id);
  if (!store.removeAccount(req.params.id)) return res.sendStatus(404);
  store.addLog('info', `Compte @${acc.username} t7iyed (automations dyalo ma ba9ach ykhdmo)`);
  res.sendStatus(204);
});

// App secret (and, for older dashboards, a token) pasted from Meta.
app.post('/api/settings', async (req, res) => {
  const db = store.getDb();
  const token = String(req.body.token || '').trim();
  const secret = String(req.body.appSecret || '').trim();
  if (secret) {
    db.appSecret = secret;
    store.save();
  }
  try {
    if (token) await connectToken(token);
    res.json({ accounts: store.publicAccounts() });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.use(express.static(path.join(__dirname, '..', 'public')));

// ── Startup ──

/** Discovers the IG accounts behind a token, saves them and turns on their webhooks. */
async function connectToken(token) {
  // A personal user token (Graph API Explorer): connect the Facebook Pages it manages, with
  // never-expiring Page tokens. Instagram accounts already connected are left untouched.
  if ((await ig.tokenType(token).catch(() => null)) === 'USER') {
    const pages = await ig.pagesFromUserToken(token);
    if (!pages.length) throw new Error('Had token ma 3endo 7tta Page');
    store.upsertAccounts(pages);
    for (const p of pages) {
      store.addLog('info', `Connected b ${p.username} (Facebook)`);
      await ig.subscribeWebhooks(store.getAccount(p.id)).catch((e) => store.addLog('warn', `${p.username}: subscription: ${e.message}`));
    }
    return store.publicAccounts();
  }
  const found = (await ig.discoverAccounts(token))
    // A Page token must not change how an already-working Instagram account sends DMs:
    // keep that IG account as is, and only connect the Facebook Page itself.
    .filter((acc) => !(acc.fromPage && store.getAccount(acc.id)))
    .map(({ fromPage, ...rest }) => rest);
  store.upsertAccounts(found);
  for (const acc of found) {
    store.addLog('info', `Connected b @${acc.username}`);
    await ig.subscribeWebhooks(store.getAccount(acc.id)).catch((e) =>
      store.addLog('warn', `@${acc.username}: webhook subscription: ${e.message}`),
    );
  }
  // Rules created before any account existed now belong to the first one.
  const first = store.getDb().accounts[0]?.id;
  for (const r of store.getDb().rules) if (!r.accountId && first) r.accountId = first;
  store.save();
  return store.publicAccounts();
}

async function initAccounts() {
  const db = store.getDb();
  if (!db.accounts.length) {
    const envToken = process.env.IG_ACCESS_TOKEN;
    if (envToken || ig.isDryRun) {
      await connectToken(envToken || 'dry').catch((e) => store.addLog('error', `Token ma khdamch: ${e.message}`));
    } else {
      store.addLog('warn', 'Ma kayn 7tta compte — zid token f dashboard (Connexion Meta)');
    }
    return;
  }
  for (const acc of db.accounts) {
    try {
      // One call to check the token. Webhook subscriptions persist at Meta, so they're only
      // (re)done when an account is connected — keeps restarts cheap on the API rate limit.
      await ig.ping(acc);
      store.addLog('info', `Connected b ${acc.mode === 'fbpage' ? acc.username + ' (Facebook)' : '@' + acc.username}`);
    } catch (e) {
      store.addLog('error', `@${acc.username}: token ma khdamch: ${e.message}`);
    }
  }
}

async function maybeRefreshTokens() {
  if (ig.isDryRun) return;
  for (const acc of store.getDb().accounts) {
    if (!ig.tokenNeedsRefresh(acc.token)) continue;
    const last = acc.tokenRefreshedAt ? Date.parse(acc.tokenRefreshedAt) : 0;
    if (Date.now() - last < 7 * 24 * 3600 * 1000) continue;
    try {
      const { access_token } = await ig.refreshToken(acc.token);
      store.upsertAccounts([{ ...acc, token: access_token }]);
      store.addLog('info', `@${acc.username}: token t-refresha (60 jour jdad)`);
    } catch (e) {
      store.addLog('warn', `@${acc.username}: token refresh failed: ${e.message}`);
    }
  }
}

// Facebook Pages: Meta doesn't deliver comment webhooks to apps in Development mode, so we
// also check for new comments every 90 s (1 API call per Page that has an active automation).
const FB_POLL_MS = 90 * 1000;
async function pollFacebookPages() {
  if (ig.isDryRun || ig.usage.percent >= 85) return;
  const db = store.getDb();
  for (const acc of db.accounts.filter((a) => a.mode === 'fbpage')) {
    if (!db.rules.some((r) => r.enabled && r.accountId === acc.id)) continue;
    try {
      const since = acc.lastCommentAt ? Date.parse(acc.lastCommentAt) : Date.now(); // first run: only new comments
      const comments = (await ig.recentPageComments(acc))
        .map((c) => ({ ...c, t: Date.parse(c.created_time) }))
        .filter((c) => c.t > since)
        .sort((a, b) => a.t - b.t);
      let newest = since;
      for (const c of comments) {
        newest = Math.max(newest, c.t);
        await handleFbFeed(
          { item: 'comment', verb: 'add', comment_id: c.id, message: c.message, from: c.from || {}, post_id: c.post_id },
          acc.id,
        ).catch((e) => store.addLog('error', e.message));
      }
      store.upsertAccounts([{ ...acc, lastCommentAt: new Date(newest).toISOString() }]);
    } catch (e) {
      store.addLog('warn', `${acc.username} (Facebook) poll: ${e.message}`);
    }
  }
}
setInterval(pollFacebookPages, FB_POLL_MS);

app.listen(PORT, async () => {
  console.log(`\n  InstaAuto khdam → http://localhost:${PORT}`);
  console.log(`  Webhook URL      → https://<domain-dyalk>/webhook${ig.isDryRun ? '\n  Mode             → DRY_RUN (ma kaysift walo l Instagram)' : ''}\n`);
  await initAccounts();
  await maybeRefreshTokens();
  setInterval(maybeRefreshTokens, 24 * 3600 * 1000);
});
