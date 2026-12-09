// Hosted personal sites. A published site is rebuilt from the user's saved record on every visit,
// so it updates whenever their record changes, for as long as their site subscription is active.
// When it lapses, visitors get the last version (frozen_html) and it stops updating.
import { buildSite, scriptFor, THEMES, DEFAULT_SHOW } from "../../docs/site.js";

const now = () => Date.now();
export const siteActive = user => user.plan === "unlimited" || (user.site_until || 0) > now();
const credit = env => env.SITE_CREDIT_URL || "https://jakebrecknock.com/resume-tailor/";
export const siteUrl = (env, origin, slug) => (env.SITES_BASE || origin + "/s") + "/" + slug;

async function sha256b64(s) {
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  return btoa(String.fromCharCode(...d));
}

export async function render(env, userId, site) {
  const d = await env.DB.prepare("SELECT resume, bank FROM user_data WHERE user_id = ?").bind(userId).first();
  if (!d) return null;
  const resume = JSON.parse(d.resume);
  if (!resume) return null;
  return buildSite(resume, JSON.parse(site.copy || "{}"), site.theme, site.palette, { bank: JSON.parse(d.bank || "[]"), show: JSON.parse(site.show || "{}"), credit: credit(env) });
}

// Keep the frozen copy current while the subscription is active, so a lapse serves the latest version.
export async function refreshSnapshot(env, user) {
  if (!siteActive(user)) return;
  const site = await env.DB.prepare("SELECT * FROM sites WHERE user_id = ? AND published = 1").bind(user.id).first();
  if (!site) return;
  const html = await render(env, user.id, site);
  if (html) await env.DB.prepare("UPDATE sites SET frozen_html = ?, updated_at = ? WHERE user_id = ?").bind(html, now(), user.id).run();
}

export async function servePublic(env, slug) {
  const site = await env.DB.prepare("SELECT s.*, u.plan, u.site_until FROM sites s JOIN users u ON u.id = s.user_id WHERE s.slug = ? AND s.published = 1").bind(String(slug).toLowerCase()).first();
  const notFound = () => new Response("<!DOCTYPE html><title>Not found</title><p style=\"font:16px system-ui;padding:40px\">This site isn't published.</p>", { status: 404, headers: { "Content-Type": "text/html; charset=utf-8" } });
  if (!site) return notFound();
  const live = siteActive({ plan: site.plan, site_until: site.site_until });
  const html = live ? await render(env, site.user_id, site) : site.frozen_html;
  if (!html) return notFound();
  const hash = await sha256b64(scriptFor(site.theme));
  return new Response(html, { headers: {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": live ? "public, max-age=60" : "public, max-age=3600",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-" + hash + "'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer"
  } });
}

const slugify = s => String(s || "").toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "site";
async function freeSlug(env, base, userId) {
  for (let i = 0; i < 50; i++) {
    const s = i ? base + "-" + (i + 1) : base;
    const row = await env.DB.prepare("SELECT user_id FROM sites WHERE slug = ?").bind(s).first();
    if (!row || row.user_id === userId) return s;
  }
  return base + "-" + crypto.randomUUID().slice(0, 6);
}

export async function getSite(env, user, origin) {
  const s = await env.DB.prepare("SELECT slug, theme, palette, copy, show, published, updated_at FROM sites WHERE user_id = ?").bind(user.id).first();
  return {
    active: siteActive(user), until: user.site_until ? new Date(user.site_until).toISOString() : null, price: env.SITE_PRICE || "$5 a year",
    site: s ? { slug: s.slug, theme: s.theme, palette: s.palette, copy: JSON.parse(s.copy), show: JSON.parse(s.show), published: !!s.published, url: siteUrl(env, origin, s.slug), updatedAt: s.updated_at } : null
  };
}

export async function saveSite(env, user, body, origin) {
  const theme = THEMES[body.theme] ? body.theme : "transit";
  const palette = THEMES[theme].palettes[body.palette] ? body.palette : Object.keys(THEMES[theme].palettes)[0];
  const show = {}; for (const k of Object.keys(DEFAULT_SHOW)) show[k] = body.show && k in body.show ? !!body.show[k] : DEFAULT_SHOW[k];
  const c = body.copy && typeof body.copy === "object" ? body.copy : {};
  const s = (v, n) => String(v ?? "").slice(0, n);
  const copy = JSON.stringify({
    headline: s(c.headline, 120), about: s(c.about, 900),
    highlights: (Array.isArray(c.highlights) ? c.highlights.slice(0, 8) : []).map(x => ({ title: s(x && x.title, 160), subtitle: s(x && x.subtitle, 200), date: s(x && x.date, 60), blurb: s(x && x.blurb, 400) })),
    skills: (Array.isArray(c.skills) ? c.skills.slice(0, 8) : []).map(x => ({ label: s(x && x.label, 60), items: (Array.isArray(x && x.items) ? x.items.slice(0, 40) : []).map(i => s(i, 60)) }))
  });
  const wantPublish = !!body.publish;
  if (wantPublish && !siteActive(user)) return { error: "subscription_required", status: 402 };
  if (wantPublish && !user.cloud_save) return { error: "remember_off", status: 409 };
  const existing = await env.DB.prepare("SELECT slug, published FROM sites WHERE user_id = ?").bind(user.id).first();
  const slug = existing ? existing.slug : await freeSlug(env, slugify(user.name || (user.email || "").split("@")[0]), user.id);
  const published = wantPublish ? 1 : body.unpublish ? 0 : existing ? existing.published : 0;
  await env.DB.prepare("INSERT INTO sites (user_id, slug, theme, palette, copy, show, published, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET theme = excluded.theme, palette = excluded.palette, copy = excluded.copy, show = excluded.show, published = excluded.published, updated_at = excluded.updated_at")
    .bind(user.id, slug, theme, palette, copy, JSON.stringify(show), published, now()).run();
  if (!published) await env.DB.prepare("UPDATE sites SET frozen_html = '' WHERE user_id = ?").bind(user.id).run();
  else await refreshSnapshot(env, user);
  return { ok: true, ...(await getSite(env, user, origin)) };
}
