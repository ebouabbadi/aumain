// Instagram Graph API wrapper — supports several Instagram accounts, each with its own token.
//  - "IG..." tokens  (Instagram API with Instagram Login)    → graph.instagram.com, /me/...
//  - "EA..." tokens  (Unified / Facebook login, incl. never-expiring system-user tokens)
//                                                             → graph.facebook.com, /{ig-id}/..., page token for DMs if any
//
// An "account" object looks like:
//   { id, username, name, token, mode: 'instagram'|'facebook', pageId?, pageToken? }
import * as store from './store.js';

const VERSION = process.env.GRAPH_VERSION || 'v23.0';
export const isDryRun = process.env.DRY_RUN === 'true';

const modeOf = (token = '') => (token.startsWith('IG') ? 'instagram' : 'facebook');
const hostOf = (token) => (modeOf(token) === 'facebook' ? 'https://graph.facebook.com' : 'https://graph.instagram.com');

async function api(token, method, pathname, { query = {}, body, versioned = true } = {}) {
  if (isDryRun) return dryRun(method, pathname, query, body);

  const url = new URL(`${hostOf(token)}${versioned ? `/${VERSION}` : ''}${pathname}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  trackUsage(res.headers);
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text };
  }
  if (!res.ok || data.error) {
    const err = new Error(data.error?.message || `HTTP ${res.status}`);
    err.details = data.error;
    err.rateLimited = RATE_LIMIT_CODES.has(data.error?.code);
    throw err;
  }
  return data;
}

// ── Rate limits ──
// Meta reports usage (percent of the limit) in response headers; above 100% calls fail with code 4/17/32/613.
const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80002, 80006]);
export const usage = { percent: 0, at: 0 };
let lastUsageWarn = 0;
function trackUsage(headers) {
  let max = 0;
  let what = '';
  try {
    const app = headers.get('x-app-usage');
    if (app) {
      const v = Math.max(...Object.values(JSON.parse(app)).map(Number));
      if (v > max) [max, what] = [v, `app ${app}`];
    }
    const buc = headers.get('x-business-use-case-usage');
    if (buc)
      for (const [id, list] of Object.entries(JSON.parse(buc)))
        for (const u of list) {
          const v = Math.max(u.call_count || 0, u.total_time || 0, u.total_cputime || 0);
          if (v > max) [max, what] = [v, `${u.type} ${id} (calls ${u.call_count}%, time ${u.total_time}%, regain ${u.estimated_time_to_regain_access} min)`];
        }
  } catch {
    return;
  }
  if (max >= 80) console.log(`  ↳ usage ${max}%: ${what}`);
  usage.percent = max;
  usage.at = Date.now();
  if (max >= 80 && Date.now() - lastUsageWarn > 10 * 60 * 1000) {
    lastUsageWarn = Date.now();
    store.addLog('warn', `Meta API usage ${max}% dyal limit — ila wsel 100% Meta kat7bes l-app chi d9aye9`);
  }
}

// Token to use for page-scoped calls (DMs, profiles, replies).
const msgToken = (acc) => acc.pageToken || acc.token;
// Node that owns the IG account's edges.
const igNode = (acc) => (acc.mode === 'instagram' ? '/me' : `/${acc.id}`);

// ── Discovery: which Instagram accounts does this token give access to? ──

const IG_FIELDS = 'id,username,name,profile_picture_url';

export async function discoverAccounts(token) {
  if (isDryRun) {
    const me = await api(token, 'GET', '/me');
    return [{ id: me.user_id, username: me.username, name: me.username, token, mode: 'instagram' }];
  }

  if (modeOf(token) === 'instagram') {
    const me = await api(token, 'GET', '/me', { query: { fields: 'user_id,username,name,profile_picture_url' } });
    return [{ id: me.user_id || me.id, username: me.username, name: me.name, token, mode: 'instagram' }];
  }

  const found = new Map();
  // 1) Pages (user / system-user tokens with page access) that have an IG account linked.
  try {
    const { data = [] } = await api(token, 'GET', '/me/accounts', {
      query: { fields: `id,name,access_token,instagram_business_account{${IG_FIELDS}}`, limit: '100' },
    });
    for (const p of data) {
      const ig = p.instagram_business_account;
      if (ig) found.set(ig.id, { id: ig.id, username: ig.username, name: ig.name, token, mode: 'facebook', pageId: p.id, pageToken: p.access_token });
    }
  } catch {
    /* not available for this token type */
  }
  // 2) Unified-login system users: IG accounts assigned directly (no Page).
  try {
    const { data = [] } = await api(token, 'GET', '/me/assigned_instagram_accounts', { query: { fields: IG_FIELDS, limit: '100' } });
    for (const ig of data) if (!found.has(ig.id)) found.set(ig.id, { id: ig.id, username: ig.username, name: ig.name, token, mode: 'facebook' });
  } catch {
    /* not available */
  }
  // 3) The token itself is a Page token → connect the Facebook Page itself (comments → Messenger),
  //    and if an IG account is linked, also give that IG account Page access.
  if (!found.size) {
    try {
      const me = await api(token, 'GET', '/me', { query: { fields: 'id,name,category' } });
      if (me.category !== undefined) {
        // It's a Page token → connect the Facebook Page itself.
        found.set(me.id, { id: me.id, username: me.name, name: me.name, token, mode: 'fbpage' });
        // Linked IG account (needs Instagram permissions on the token; optional).
        try {
          const { instagram_business_account: ig } = await api(token, 'GET', `/${me.id}`, {
            query: { fields: `instagram_business_account{${IG_FIELDS}}` },
          });
          // fromPage: this token only adds Page access to an IG account (keep its existing IG token).
          if (ig) found.set(ig.id, { id: ig.id, username: ig.username, name: ig.name, token, mode: 'facebook', pageId: me.id, pageToken: token, fromPage: true });
        } catch {
          /* no Instagram permission on this Page token */
        }
      }
    } catch (e) {
      // Reading the Page needs pages_read_engagement. Fall back to asking Meta what the token
      // is (debug_token with the app secret), which works with only pages_messaging/metadata.
      const page = await pageFromDebugToken(token).catch(() => null);
      if (page) found.set(page.id, { id: page.id, username: page.name, name: page.name, token, mode: 'fbpage' });
      else store.addLog('warn', `Token: ${e.message}`);
    }
  }
  if (!found.size) throw new Error('Ma l9it 7tta compte Instagram wla Page b had token');
  return [...found.values()];
}

const APP_ID = process.env.APP_ID || '4724348531163677';

/** For a Page token: { id, name } using debug_token (needs the app secret saved in the dashboard). */
async function pageFromDebugToken(token) {
  const secret = store.getDb().appSecret || process.env.APP_SECRET;
  if (!secret) return null;
  const { data } = await api(`${APP_ID}|${secret}`, 'GET', '/debug_token', { query: { input_token: token } });
  if (data?.type !== 'PAGE' || !data.profile_id) return null;
  let name = 'Facebook Page';
  try {
    name = (await api(token, 'GET', `/${data.profile_id}`, { query: { fields: 'name' } })).name || name;
  } catch {
    /* name needs pages_read_engagement — keep generic */
  }
  return { id: data.profile_id, name };
}

/** What kind of token is this? ('USER' | 'PAGE' | 'SYSTEM_USER' …) — needs the app secret. */
export async function tokenType(token) {
  const secret = store.getDb().appSecret || process.env.APP_SECRET;
  if (!secret || isDryRun || token.startsWith('IG')) return null;
  const { data } = await api(`${APP_ID}|${secret}`, 'GET', '/debug_token', { query: { input_token: token } });
  return data?.type || null;
}

/**
 * Short-lived user token (e.g. from Graph API Explorer) → long-lived user token → Page tokens.
 * Page tokens obtained from a long-lived user token don't expire.
 */
export async function pagesFromUserToken(userToken) {
  const secret = store.getDb().appSecret || process.env.APP_SECRET;
  const { access_token: longToken } = await api(userToken, 'GET', '/oauth/access_token', {
    query: { grant_type: 'fb_exchange_token', client_id: APP_ID, client_secret: secret, fb_exchange_token: userToken },
  });
  let { data = [] } = await api(longToken, 'GET', '/me/accounts', { query: { fields: 'id,name,access_token', limit: '100' } });
  // Business-owned Pages often don't show in /me/accounts: ask for the Pages we already know directly.
  if (!data.length) {
    const known = store.getDb().accounts.filter((a) => a.mode === 'fbpage').map((a) => a.id);
    for (const id of known) {
      try {
        const p = await api(longToken, 'GET', `/${id}`, { query: { fields: 'id,name,access_token' } });
        if (p.access_token) data.push(p);
      } catch (e) {
        store.addLog('warn', `Page ${id}: ${e.message}`);
      }
    }
  }
  return data.map((p) => ({ id: p.id, username: p.name, name: p.name, token: p.access_token, mode: 'fbpage' }));
}

/** Quick check that an account's token still works. */
export async function ping(acc) {
  if (acc.mode === 'fbpage') {
    if (!(await pageFromDebugToken(acc.token))) throw new Error('Page token ma b9ach valide');
    return { ok: true };
  }
  return api(acc.token, 'GET', `/${acc.mode === 'instagram' ? 'me' : acc.id}`, { query: { fields: 'username' } });
}

/** Turns on webhook delivery for this account (idempotent). */
export async function subscribeWebhooks(acc) {
  if (acc.mode === 'fbpage') {
    const r = await api(acc.token, 'POST', `/${acc.id}/subscribed_apps`, { query: { subscribed_fields: 'feed,messages,messaging_postbacks' } });
    store.addLog('info', `${acc.username} (Facebook): Page subscribed ✅`);
    return r;
  }
  const fields = 'comments,messages,messaging_postbacks';
  const r = await api(acc.token, 'POST', `${igNode(acc)}/subscribed_apps`, { query: { subscribed_fields: `${fields},standby` } }).catch(() =>
    api(acc.token, 'POST', `${igNode(acc)}/subscribed_apps`, { query: { subscribed_fields: fields } }),
  );
  if (acc.pageId) {
    // Instagram DM events can be delivered through the linked Facebook Page's subscription.
    let ok = false;
    for (const f of ['messages,messaging_postbacks,feed', 'messages,messaging_postbacks', 'feed']) {
      try {
        await api(acc.pageToken || acc.token, 'POST', `/${acc.pageId}/subscribed_apps`, { query: { subscribed_fields: f } });
        store.addLog('info', `@${acc.username}: Page subscribed (${f}) ✅`);
        ok = true;
        break;
      } catch (e) {
        store.addLog('warn', `@${acc.username}: Page subscription (${f}): ${e.message}`);
      }
    }
    if (!ok) store.addLog('error', `@${acc.username}: Page ma t-abonnatch — DMs/buttons ma ghaywslouch`);
  }
  return r;
}

export async function listMedia(acc) {
  if (acc.mode === 'fbpage') {
    const { data = [] } = await api(acc.token, 'GET', `/${acc.id}/posts`, {
      query: { fields: 'id,message,full_picture,permalink_url,created_time', limit: '50' },
    });
    return { data: data.map((p) => ({ id: p.id, caption: p.message || '', media_url: p.full_picture || '', permalink: p.permalink_url, timestamp: p.created_time })) };
  }
  return api(acc.token, 'GET', `${igNode(acc)}/media`, {
    query: { fields: 'id,caption,media_type,media_url,thumbnail_url,permalink,timestamp', limit: '50' },
  });
}

/** Facebook Page: latest comments on the latest posts, in one call (used for polling). */
export async function recentPageComments(acc) {
  const { data = [] } = await api(acc.token, 'GET', `/${acc.id}/posts`, {
    query: { fields: 'id,comments.limit(25).order(reverse_chronological){id,message,created_time,from}', limit: '10' },
  });
  return data.flatMap((post) => (post.comments?.data || []).map((c) => ({ ...c, post_id: post.id })));
}

/** IG-login tokens last 60 days and need refreshing. System-user tokens never expire. */
export const tokenNeedsRefresh = (token) => modeOf(token) === 'instagram';
export const refreshToken = (token) =>
  api(token, 'GET', '/refresh_access_token', { versioned: false, query: { grant_type: 'ig_refresh_token', access_token: token } });

// ── Comments & messages ──

export const replyToComment = (acc, commentId, message) =>
  acc.mode === 'fbpage'
    ? api(acc.token, 'POST', `/${commentId}/comments`, { body: { message } })
    : api(msgToken(acc), 'POST', `/${commentId}/replies`, { body: { message } });

/**
 * Instagram: includes is_user_follow_business → whether this person follows the account.
 * Facebook Pages: Meta doesn't expose "likes/follows the Page", so it's always treated as yes.
 */
export async function getProfile(acc, userId) {
  if (acc.mode === 'fbpage') {
    const p = await api(acc.token, 'GET', `/${userId}`, { query: { fields: 'name' } }).catch(() => ({}));
    return { username: p.name, is_user_follow_business: true };
  }
  return api(msgToken(acc), 'GET', `/${userId}`, { query: { fields: 'username,name,is_user_follow_business' } });
}

/** recipient = { id } for a DM, or { comment_id } for a private reply to a comment. */
export function sendMessage(acc, recipient, message) {
  const node = acc.mode === 'instagram' ? '/me' : `/${acc.pageId || acc.id}`;
  const body = { recipient, message, ...(acc.mode === 'fbpage' && recipient.id ? { messaging_type: 'RESPONSE' } : {}) };
  return api(msgToken(acc), 'POST', `${node}/messages`, { body });
}

/**
 * Text + buttons. Tries a button template first; if Instagram refuses it,
 * falls back to quick replies (for postback buttons) or plain text with the URL.
 * buttons: [{ type: 'postback', title, payload } | { type: 'web_url', title, url }]
 */
export async function sendWithButtons(acc, recipient, text, buttons = []) {
  if (!buttons.length) return sendMessage(acc, recipient, { text });
  const template = {
    attachment: {
      type: 'template',
      payload: {
        template_type: 'button',
        text,
        buttons: buttons.map((b) =>
          b.type === 'web_url'
            ? { type: 'web_url', url: b.url, title: b.title.slice(0, 20) }
            : { type: 'postback', payload: b.payload, title: b.title.slice(0, 20) },
        ),
      },
    },
  };
  try {
    return await sendMessage(acc, recipient, template);
  } catch (err) {
    if (err.rateLimited) throw err; // not a template problem — let the caller retry later
    store.addLog('warn', `@${acc.username}: button template refused (${err.message}) — sending fallback`);
    const postbacks = buttons.filter((b) => b.type === 'postback');
    const urls = buttons.filter((b) => b.type === 'web_url');
    const fullText = [text, ...urls.map((b) => `👉 ${b.url}`)].join('\n\n');
    if (postbacks.length) {
      return sendMessage(acc, recipient, {
        text: fullText,
        quick_replies: postbacks.map((b) => ({ content_type: 'text', title: b.title.slice(0, 20), payload: b.payload })),
      });
    }
    return sendMessage(acc, recipient, { text: fullText });
  }
}

// ── DRY_RUN: fake responses so you can test without Instagram ──

function dryRun(method, pathname, query, body) {
  console.log(`  ↳ [DRY_RUN] ${method} ${pathname}`, body ? JSON.stringify(body) : JSON.stringify(query));
  if (pathname === '/me') return { user_id: '17840000000000000', id: '17840000000000000', username: 'dry_run_account' };
  if (pathname.endsWith('/media')) {
    return {
      data: [1, 2, 3].map((n) => ({
        id: `media_${n}`,
        caption: `Post test ${n}`,
        media_type: 'IMAGE',
        media_url: `https://picsum.photos/seed/insta${n}/400/400`,
        permalink: 'https://instagram.com',
        timestamp: new Date().toISOString(),
      })),
    };
  }
  if (method === 'GET' && query.fields?.includes('is_user_follow_business')) {
    const id = pathname.slice(1);
    // In dry run: IDs starting with "F" follow you, others don't.
    return { id, username: `user_${id}`, is_user_follow_business: id.startsWith('F') };
  }
  return { id: `dry_${Date.now()}`, success: true, username: 'dry_run_account' };
}
