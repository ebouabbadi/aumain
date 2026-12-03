// Public legal pages required by Meta App Review: privacy policy, terms, data deletion.
const APP_NAME = process.env.APP_NAME || 'MehdiCodes AutoDM';
const BUSINESS = process.env.BUSINESS_NAME || 'Mehdi Codes';
const IG_HANDLE = process.env.IG_USERNAME || 'elmehdibouabbadi';
const WEBSITE = process.env.WEBSITE_URL || 'https://mehdicodes.com';
const EMAIL = process.env.CONTACT_EMAIL || '';
const UPDATED = 'November 15, 2026';

const contactHtml = () =>
  [
    `Instagram: <a href="https://instagram.com/${IG_HANDLE}">@${IG_HANDLE}</a> (send us a Direct Message)`,
    `Website: <a href="${WEBSITE}">${WEBSITE.replace(/^https?:\/\//, '')}</a>`,
    EMAIL ? `Email: <a href="mailto:${EMAIL}">${EMAIL}</a>` : '',
  ]
    .filter(Boolean)
    .map((l) => `<li>${l}</li>`)
    .join('');

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} — ${APP_NAME}</title>
<link rel="stylesheet" href="/style.css">
<style>.legal{max-width:760px;margin:0 auto;padding:32px 16px 64px;line-height:1.65}.legal h1{font-size:26px;margin:0 0 4px}
.legal h2{font-size:18px;margin:28px 0 8px}.legal .muted{color:var(--muted)}.legal a{color:var(--accent)}
.legal nav{display:flex;gap:14px;margin-bottom:24px;font-size:14px}</style></head><body>
<main class="legal">
<nav><a href="/privacy">Privacy Policy</a><a href="/terms">Terms of Service</a><a href="/data-deletion">Data Deletion</a></nav>
${body}
</main></body></html>`;

export const privacyPage = () =>
  page(
    'Privacy Policy',
    `<h1>Privacy Policy</h1><p class="muted">${APP_NAME} · operated by ${BUSINESS} · Last updated ${UPDATED}</p>

<p>${APP_NAME} is an automation tool used only by ${BUSINESS} on its own Instagram professional account
(@${IG_HANDLE}). When someone comments a specific keyword on one of our posts, the app replies to the
comment and sends that person a Direct Message containing the resource they asked for (for example a link
to a free guide). This policy explains what data the app processes and why.</p>

<h2>Data we process</h2>
<ul>
<li><b>Comment data</b> from comments on our own posts: the comment ID, the comment text, and the commenter's
Instagram-scoped user ID and username. We use it only to detect the keyword and to reply.</li>
<li><b>Messaging data</b>: when you tap a button in our Direct Message, we receive your Instagram-scoped ID and
the button you tapped, so we can send the next message.</li>
<li><b>Follow status</b>: when a resource is reserved for followers, we check whether you follow @${IG_HANDLE}
(a yes/no value provided by Instagram). We do not store it.</li>
</ul>
<p>We do <b>not</b> collect passwords, email addresses, phone numbers, contacts, location, or payment data, and
we never read conversations that are unrelated to the automation.</p>

<h2>How we use the data</h2>
<ul>
<li>To reply to your comment and send you the Direct Message you requested.</li>
<li>To avoid sending the same message twice for the same comment.</li>
<li>To show ${BUSINESS} simple statistics (number of comments handled and links sent).</li>
</ul>
<p>We do not sell, rent, or share your data with third parties, and we do not use it for advertising.</p>

<h2>Storage and retention</h2>
<p>Data is stored on a private server controlled by ${BUSINESS}. The activity log keeps only the latest 300
events and older entries are deleted automatically. Processed comment IDs are kept only to prevent duplicate
messages and are rotated automatically. Access is protected by a password and HTTPS.</p>

<h2>Meta Platform Data</h2>
<p>Data received through the Instagram Graph API is used only for the purposes described above and in
accordance with the <a href="https://developers.facebook.com/terms/">Meta Platform Terms</a> and
<a href="https://developers.facebook.com/devpolicy/">Developer Policies</a>.</p>

<h2>Your rights and deleting your data</h2>
<p>You can ask us at any time to delete the data related to you. See the
<a href="/data-deletion">Data Deletion Instructions</a>. You can also stop all interaction simply by not
commenting the keyword, and you can block or restrict our account in Instagram at any time.</p>

<h2>Children</h2>
<p>The app is not directed to children under 13 and we do not knowingly process their data.</p>

<h2>Changes</h2>
<p>We may update this policy. The date at the top shows the latest version.</p>

<h2>Contact</h2><ul>${contactHtml()}</ul>`,
  );

export const termsPage = () =>
  page(
    'Terms of Service',
    `<h1>Terms of Service</h1><p class="muted">${APP_NAME} · operated by ${BUSINESS} · Last updated ${UPDATED}</p>

<p>${APP_NAME} is a private tool that ${BUSINESS} uses to answer comments on its own Instagram account
(@${IG_HANDLE}) and to send requested resources by Direct Message. It is not offered to other businesses.</p>

<h2>Use</h2>
<p>By commenting the keyword shown in one of our posts, you ask us to send you a Direct Message with the
related resource. You can ignore or delete the message at any time. Resources are provided free of charge and
"as is", for personal and educational use.</p>

<h2>Acceptable use</h2>
<p>Do not abuse the automation (spam, automated comments, or attempts to disrupt the service). We may stop
responding to accounts that do.</p>

<h2>Availability</h2>
<p>We try to keep the automation running but do not guarantee it will always be available or error-free.</p>

<h2>Liability</h2>
<p>To the extent permitted by law, ${BUSINESS} is not liable for indirect damages resulting from the use of the
resources or the automation.</p>

<h2>Privacy</h2><p>See our <a href="/privacy">Privacy Policy</a>.</p>

<h2>Contact</h2><ul>${contactHtml()}</ul>`,
  );

export const dataDeletionPage = () =>
  page(
    'Data Deletion Instructions',
    `<h1>Data Deletion Instructions</h1><p class="muted">${APP_NAME} · operated by ${BUSINESS}</p>

<p>${APP_NAME} stores very little data (your Instagram username/ID and the text of a comment that matched a
keyword, in a short rolling activity log). To have it deleted:</p>
<ol>
<li>Send a Direct Message to <a href="https://instagram.com/${IG_HANDLE}">@${IG_HANDLE}</a> on Instagram with the
text <b>DELETE MY DATA</b>${EMAIL ? `, or email <a href="mailto:${EMAIL}">${EMAIL}</a> with your Instagram username` : ''}.</li>
<li>We delete every record related to your account from our server within 30 days (usually within 48 hours)
and confirm by message.</li>
</ol>
<p>You can also remove any app's access to your own Instagram account in Instagram:
<b>Settings → Apps and websites</b>.</p>

<h2>Contact</h2><ul>${contactHtml()}</ul>`,
  );
