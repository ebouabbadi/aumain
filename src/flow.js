// The automation logic (per Instagram account):
//   comment → (public reply) + private DM with a button
//   button tap → check follow → link  OR  "follow first" + "I followed" button → re-check
import * as store from './store.js';
import * as ig from './instagram.js';

const norm = (s) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .trim();

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const fill = (tpl, vars = {}) =>
  String(tpl || '')
    .replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? '')
    .replace(/ {2,}/g, ' ')
    .trim();

/**
 * Runs a Meta call; if Meta says "rate limit reached", retries in the background after
 * 1, 3 and 10 minutes so nobody is left without their message.
 */
async function withRetry(label, fn) {
  try {
    return await fn();
  } catch (e) {
    if (!e.rateLimited) throw e;
    store.addLog('warn', `${label}: Meta limit — ghan3awd mn b3d chwia`);
    const delays = [60_000, 180_000, 600_000];
    (async () => {
      for (const d of delays) {
        await new Promise((r) => setTimeout(r, d));
        try {
          await fn();
          return store.addLog('info', `${label}: tsifet mn b3d retry ✅`);
        } catch (err) {
          if (!err.rateLimited) return store.addLog('error', `${label}: ${err.message}`);
        }
      }
      store.addLog('error', `${label}: ma tsiftch (Meta limit ba9i)`);
    })();
    return null;
  }
}

const keywordMatch =(rule, text) => !rule.keywords.length || rule.keywords.some((k) => norm(text).includes(norm(k)));
const specificity = (r) => (r.mediaId ? 2 : 0) + (r.keywords.length ? 1 : 0);

export function findRule({ accountId, mediaId, text, source }) {
  const candidates = store.getDb().rules.filter((r) => {
    if (!r.enabled || r.accountId !== accountId) return false;
    if (source === 'dm') return r.dmTrigger && r.keywords.length && keywordMatch(r, text);
    return (!r.mediaId || r.mediaId === mediaId) && keywordMatch(r, text);
  });
  candidates.sort((a, b) => specificity(b) - specificity(a));
  return candidates[0] || null;
}

function openingButtons(rule, acc) {
  // No follow gate (or a Facebook Page, where Meta can't tell us who follows) → link right away.
  return rule.requireFollow && acc?.mode !== 'fbpage'
    ? [{ type: 'postback', title: rule.buttonText, payload: `GET_LINK:${rule.id}` }]
    : [{ type: 'web_url', title: rule.linkButtonText, url: rule.linkUrl }];
}

/** Resolves which connected account an event is for (webhook entry.id, or the DM recipient). */
function resolveAccount(...ids) {
  for (const id of ids) {
    const acc = id && store.getAccount(id);
    if (acc) return acc;
  }
  return null;
}

// ── Webhook: someone commented ──

export async function handleComment(value = {}, entryId) {
  const { id: commentId, text = '', from = {}, media = {} } = value;
  if (!commentId || store.isOwnAccount(from.id)) return;
  const acc = resolveAccount(entryId);
  if (!acc) return store.addLog('warn', `Comment l compte ma connectach (${entryId})`);
  if (!store.markComment(commentId)) return; // duplicate delivery

  const rule = findRule({ accountId: acc.id, mediaId: media.id, text, source: 'comment' });
  if (!rule) return;

  const username = from.username || '';
  const who = username ? `@${username}` : from.id || 'chi wa7ed';
  const tag = `[@${acc.username}]`;
  store.bump('comments');
  store.addLog('comment', `${tag} ${who} commenta "${text}" → ${rule.name}`);

  const replies = rule.publicReplies.filter(Boolean);
  // Near Meta's rate limit, skip the public reply so the DM (the important part) still goes out.
  if (replies.length && ig.usage.percent >= 70) {
    store.addLog('warn', `${tag} Usage ${ig.usage.percent}% — skip reply public, DM bo7do`);
  } else if (replies.length) {
    ig.replyToComment(acc, commentId, fill(pick(replies), { username })).catch((e) =>
      store.addLog('error', `${tag} Public reply failed: ${e.message}`),
    );
  }

  try {
    const sent = await withRetry(`${tag} DM l ${who}`, () =>
      ig.sendWithButtons(acc, { comment_id: commentId }, fill(rule.openingMessage, { username }), openingButtons(rule, acc)),
    );
    if (!sent) return; // will be retried in the background
    store.bump('dmsOpened');
    store.addLog('dm', `${tag} DM tsifet l ${who}`);
  } catch (e) {
    store.addLog('error', `${tag} Private reply to ${who} failed: ${e.message}`);
  }
}

// ── Webhook: Facebook Page feed (comments on Page posts) ──

export function handleFbFeed(value = {}, pageId) {
  if (value.item !== 'comment' || value.verb !== 'add') return;
  return handleComment(
    {
      id: value.comment_id,
      text: value.message || '',
      from: { id: value.from?.id, username: value.from?.name },
      media: { id: value.post_id },
    },
    pageId,
  );
}

// ── Webhook: DM / button tap ──

export async function handleMessaging(event = {}, entryId) {
  const senderId = event.sender?.id;
  if (!senderId || store.isOwnAccount(senderId) || event.message?.is_echo) return;
  const acc = resolveAccount(entryId, event.recipient?.id);
  if (!acc) return;

  const payload = event.postback?.payload || event.message?.quick_reply?.payload || '';
  const m = /^(GET_LINK|CHECK_FOLLOW):(.+)$/.exec(payload);
  if (m) {
    // Duplicate delivery (same message id) or same button tapped while we're still answering → answer once.
    const mid = event.postback?.mid || event.message?.mid;
    const key = `${senderId}:${payload}`;
    if (seenMid(mid) || inFlight.has(key)) return;
    inFlight.add(key);
    const rule = store.getDb().rules.find((r) => r.id === m[2]);
    if (!rule) return store.addLog('warn', `Button tapped for deleted automation ${m[2]}`);
    try {
      return await gate(store.getAccount(rule.accountId) || acc, senderId, rule, m[1] === 'CHECK_FOLLOW');
    } finally {
      inFlight.delete(key);
    }
  }

  const text = event.message?.text;
  if (!text) return;
  const rule = findRule({ accountId: acc.id, text, source: 'dm' });
  if (!rule) return;
  store.addLog('dm', `[@${acc.username}] DM "${text}" men ${senderId} → ${rule.name}`);
  await ig.sendWithButtons(acc, { id: senderId }, fill(rule.openingMessage), openingButtons(rule, acc));
  store.bump('dmsOpened');
}

// People confirmed as followers: skip the follow API call for 10 minutes (saves Meta API calls).
// "Not following" is never cached, so someone who just followed gets checked again.
const followCache = {
  map: new Map(),
  get(key) {
    const hit = this.map.get(key);
    if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.profile;
    this.map.delete(key);
    return null;
  },
  set(key, profile) {
    if (this.map.size > 5000) this.map.clear();
    this.map.set(key, { profile, at: Date.now() });
  },
};

const inFlight = new Set(); // "sender:payload" currently being answered
const mids = new Map(); // message id → timestamp (Meta can deliver the same event twice)
function seenMid(mid) {
  if (!mid) return false;
  const now = Date.now();
  for (const [k, t] of mids) if (now - t > 10 * 60 * 1000) mids.delete(k);
  if (mids.has(mid)) return true;
  mids.set(mid, now);
  return false;
}

async function gate(acc, igsid, rule, isRecheck) {
  const tag = `[@${acc.username}]`;
  let profile = {};
  if (rule.requireFollow) {
    try {
      profile = followCache.get(`${acc.id}:${igsid}`) || (await ig.getProfile(acc, igsid));
    } catch (e) {
      // Fail open: better to send the link than to tell a real follower they don't follow.
      store.addLog('error', `${tag} Ma qdrtch nchof follow status (${e.message}) — sifet l-link`);
      profile = { is_user_follow_business: true };
    }
    // Instagram updates the follow status a few seconds after someone follows. When they say
    // "I followed", re-check a few times before telling them they don't follow yet.
    if (!profile.is_user_follow_business && isRecheck) {
      for (const waitMs of [4000, 6000]) {
        await new Promise((r) => setTimeout(r, waitMs));
        try {
          profile = await ig.getProfile(acc, igsid);
        } catch {
          /* keep previous answer */
        }
        if (profile.is_user_follow_business) break;
      }
    }
    if (profile.is_user_follow_business) followCache.set(`${acc.id}:${igsid}`, profile);
    if (!profile.is_user_follow_business) {
      store.bump('notFollowing');
      store.addLog('gate', `${tag} @${profile.username || igsid} ba9i ma dayrch follow${isRecheck ? ' (re-check)' : ''}`);
      return withRetry(`${tag} "dir follow" l ${igsid}`, () =>
        ig.sendWithButtons(acc, { id: igsid }, fill(rule.notFollowingMessage, { username: profile.username }), [
          { type: 'postback', title: rule.followedButtonText, payload: `CHECK_FOLLOW:${rule.id}` },
        ]),
      );
    }
  }
  const sent = await withRetry(`${tag} link l ${profile.username || igsid}`, () =>
    ig.sendWithButtons(acc, { id: igsid }, fill(rule.linkMessage, { username: profile.username }), [
      { type: 'web_url', title: rule.linkButtonText, url: rule.linkUrl },
    ]),
  );
  if (!sent) return;
  store.bump('linksSent');
  store.addLog('link', `${tag} Link tsifet l @${profile.username || igsid} ✅`);
}
