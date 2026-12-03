// Tiny JSON-file database: rules, stats, activity log, token.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const DATA_DIR = process.env.DATA_DIR || path.resolve('data');
const FILE = path.join(DATA_DIR, 'db.json');

const DEFAULTS = {
  // Connected Instagram accounts: [{ id, username, name, token, mode, pageId?, pageToken?, tokenRefreshedAt }]
  accounts: [],
  rules: [],
  processedComments: [],
  stats: { comments: 0, dmsOpened: 0, notFollowing: 0, linksSent: 0 },
  log: [],
};

export const RULE_DEFAULTS = {
  name: 'Automation jdida',
  accountId: '', // Instagram account this automation belongs to
  enabled: true,
  mediaId: '', // '' = kol l-posts
  mediaThumb: '',
  mediaCaption: '',
  keywords: [], // [] = ay comment
  dmTrigger: false, // ila kteb l-keyword f DM tahowa
  publicReplies: ['Sift lik f DM 📩', 'Checki l-messages dyalk 🔥', 'Tsifet lik! 👀'],
  openingMessage: 'Salam {username} 👋 Chokran 3la l-comment! Click 3la l-button bach nsift lik l-link 👇',
  buttonText: 'Sift lia l-link',
  requireFollow: true,
  notFollowingMessage: 'Ba9i ma dayrch follow 😅 Dir follow l-compte, 3ad click 3la l-button lte7t bach iwslk l-link 👇',
  followedButtonText: 'Drt follow ✅',
  linkMessage: 'Hahowa l-link dyalk 🎉 Chokran 3la l-follow!',
  linkUrl: 'https://example.com',
  linkButtonText: '7el l-link',
};

let db = null;

export function load() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  db = structuredClone(DEFAULTS);
  if (fs.existsSync(FILE)) {
    const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    db = { ...db, ...saved, stats: { ...DEFAULTS.stats, ...saved.stats } };
  }
  // Migration: single-account version → accounts list.
  if (!db.accounts?.length && db.account && db.token) {
    const a = db.account;
    db.accounts = [
      {
        id: a.user_id || a.id,
        username: a.username,
        name: a.name,
        token: db.token,
        mode: db.token.startsWith('IG') ? 'instagram' : 'facebook',
        pageId: a.page_id,
        tokenRefreshedAt: db.tokenRefreshedAt,
      },
    ];
  }
  delete db.account;
  delete db.token;
  delete db.tokenRefreshedAt;
  // Rules created before multi-account belong to the first account.
  const firstId = db.accounts[0]?.id || '';
  for (const r of db.rules) if (!r.accountId) r.accountId = firstId;
  save();
  return db;
}

// ── Accounts ──

export const getAccount = (id) => db.accounts.find((a) => a.id === id) || null;
export const isOwnAccount = (id) => Boolean(id) && db.accounts.some((a) => a.id === id);

/** Adds or refreshes accounts discovered from a token (keeps existing ones). */
export function upsertAccounts(list) {
  for (const acc of list) {
    const i = db.accounts.findIndex((a) => a.id === acc.id);
    const merged = { ...(i >= 0 ? db.accounts[i] : {}), ...acc, tokenRefreshedAt: new Date().toISOString() };
    if (i >= 0) db.accounts[i] = merged;
    else db.accounts.push(merged);
  }
  save();
}

export function removeAccount(id) {
  const before = db.accounts.length;
  db.accounts = db.accounts.filter((a) => a.id !== id);
  save();
  return db.accounts.length < before;
}

/** Accounts without secrets, for the dashboard. */
export const publicAccounts = () =>
  db.accounts.map(({ id, username, name, mode, pageId }) => ({ id, username, name, mode, hasPage: Boolean(pageId) }));

export function save() {
  const tmp = `${FILE}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, FILE);
}

export const getDb = () => db;

/** Returns false if this comment was already handled (Meta can resend webhooks). */
export function markComment(id) {
  if (db.processedComments.includes(id)) return false;
  db.processedComments.push(id);
  if (db.processedComments.length > 5000) db.processedComments.splice(0, 1000);
  save();
  return true;
}

export function bump(stat) {
  db.stats[stat] = (db.stats[stat] || 0) + 1;
  save();
}

export function addLog(type, text) {
  db.log.unshift({ at: new Date().toISOString(), type, text });
  if (db.log.length > 300) db.log.length = 300;
  save();
  const tag = type === 'error' ? '✖' : type === 'warn' ? '!' : '•';
  console.log(`${tag} [${type}] ${text}`);
}

// ── Rules ──

const toList = (v, sep) =>
  (Array.isArray(v) ? v : String(v ?? '').split(sep)).map((s) => String(s).trim()).filter(Boolean);
const clip = (s, n) => String(s ?? '').trim().slice(0, n);

export function sanitizeRule(input = {}, existing = {}) {
  const r = { ...RULE_DEFAULTS, ...existing };
  for (const key of Object.keys(RULE_DEFAULTS)) if (key in input) r[key] = input[key];
  r.keywords = toList(r.keywords, ',');
  r.publicReplies = toList(r.publicReplies, '\n');
  for (const key of ['enabled', 'dmTrigger', 'requireFollow']) r[key] = Boolean(r[key]);
  for (const key of ['name', 'accountId', 'mediaId', 'mediaThumb', 'mediaCaption', 'linkUrl']) r[key] = clip(r[key], 2000);
  if (!r.accountId) r.accountId = db.accounts[0]?.id || '';
  for (const key of ['openingMessage', 'notFollowingMessage', 'linkMessage']) r[key] = clip(r[key], 640);
  // Instagram button titles: max 20 chars
  for (const key of ['buttonText', 'followedButtonText', 'linkButtonText']) r[key] = clip(r[key], 20);
  return r;
}

export function createRule(input) {
  const rule = { id: crypto.randomUUID().slice(0, 8), ...sanitizeRule(input), createdAt: new Date().toISOString() };
  db.rules.push(rule);
  save();
  return rule;
}

export function updateRule(id, input) {
  const i = db.rules.findIndex((r) => r.id === id);
  if (i === -1) return null;
  db.rules[i] = { ...db.rules[i], ...sanitizeRule(input, db.rules[i]) };
  save();
  return db.rules[i];
}

export function deleteRule(id) {
  const before = db.rules.length;
  db.rules = db.rules.filter((r) => r.id !== id);
  save();
  return db.rules.length < before;
}
