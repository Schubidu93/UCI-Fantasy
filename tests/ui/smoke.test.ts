// Oberflächentest (beide Apps gleich): Beispieldaten anlegen, Supabase-Nachbau und App starten und dann in der
// iPhone-Ansicht jeden Bereich, jeden Unterreiter, jeden Admin-Bereich und ein Profil öffnen. Jeder JavaScript-Fehler
// und jede fehlgeschlagene Anfrage lässt den Test scheitern. Die Seiten werden über die Navigation der App gefunden.
// Dazu die wichtigsten Abläufe per Klick: Wechsel-/Waiver-Antrag, Tausch anbieten, Snake-Draft (vormerken, Pick mit Ja/Nein)
// (Ergebnis wird in der Datenbank geprüft).
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { extname, join } from "node:path";
import pg from "pg";
import { chromium, devices, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const ROOT = join(import.meta.dirname, "..", "..");
const ADMIN_URL = process.env.TEST_DATABASE_URL ?? "postgres://postgres@localhost:54329/postgres?host=/tmp/fa-pg";
const DB = "ui_smoke";
const API_PORT = 54331, WEB_PORT = 8131;
const dbUrl = () => { const u = new URL(ADMIN_URL); u.pathname = `/${DB}`; return u.toString(); };
const TYPES: Record<string, string> = { ".js": "text/javascript", ".html": "text/html", ".css": "text/css", ".svg": "image/svg+xml",
  ".png": "image/png", ".json": "application/json", ".webmanifest": "application/manifest+json" };

let api: ChildProcess, web: Server, browser: Browser, page: Page, userId: string;
const errors: string[] = [];

beforeAll(async () => {
  userId = execFileSync("npx", ["tsx", "tests/ui/seed.ts"], { cwd: ROOT, env: { ...process.env, ADMIN_URL, DB }, encoding: "utf8" }).trim().split("\n").pop()!;
  api = spawn("npx", ["tsx", "tests/ui/mock-api.ts"], { cwd: ROOT, env: { ...process.env, DATABASE_URL: dbUrl(), PORT: String(API_PORT) }, stdio: "ignore" });
  // App ausliefern; config.js zeigt auf den Nachbau (die echte config.js wird nie eingecheckt)
  web = createServer((req, res) => {
    const path = decodeURIComponent((req.url ?? "/").split("?")[0]);
    if (path === "/config.js") { res.setHeader("content-type", TYPES[".js"]); res.end(`export default { url: "http://localhost:${API_PORT}", anonKey: "test" };`); return; }
    const file = join(ROOT, "web", path === "/" ? "index.html" : path);
    if (!file.startsWith(join(ROOT, "web")) || !existsSync(file)) { res.statusCode = 404; res.end(); return; }
    res.setHeader("content-type", TYPES[extname(file)] ?? "application/octet-stream");
    res.end(readFileSync(file));
  }).listen(WEB_PORT);
  for (let i = 0; i < 50; i++) {   // warten, bis der Nachbau antwortet
    try { await fetch(`http://localhost:${API_PORT}/rest/v1/`); break; } catch { await new Promise((r) => setTimeout(r, 200)); }
  }
  // lokal (z. B. Cloud-Sitzung mit fest installiertem Browser anderer Version): Pfad über PW_CHROMIUM vorgeben
  browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {});
  // SMOKE_DIR=…: Bildschirmfoto jeder Seite (dunkel wie auf dem iPhone des Nutzers) zum Anschauen
  const ctx = await browser.newContext({ ...devices["iPhone 13"], colorScheme: process.env.SMOKE_DIR && !process.env.SMOKE_LIGHT ? "dark" : "light" });
  const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
  const session = { access_token: `${b64({ alg: "none" })}.${b64({ sub: userId, role: "authenticated", exp: 9999999999 })}.x`,
    refresh_token: "r", token_type: "bearer", expires_in: 9e9, expires_at: 9999999999, user: { id: userId, aud: "authenticated", role: "authenticated" } };
  await ctx.addInitScript((s) => localStorage.setItem("sb-localhost-auth-token", s), JSON.stringify(session));
  page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`Fehler: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error" && !/WebSocket|realtime|navigator\.vibrate/.test(m.text())) errors.push(`Konsole: ${m.text()}`); });
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().includes("/realtime/")) errors.push(`HTTP ${r.status()}: ${r.url()}`); });
}, 120_000);

// Datenbank direkt (Ablauf-Tests: Ausgangslage anlegen, Ergebnis prüfen)
async function sql<T = Record<string, unknown>>(query: string, params: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: dbUrl() });
  await c.connect();
  try { return (await c.query(query, params)).rows as T[]; } finally { await c.end(); }
}

afterAll(async () => {
  await browser?.close();
  api?.kill();
  web?.close();
});

const open = async (hash: string) => {
  errors.length = 0;
  await page.goto(`http://localhost:${WEB_PORT}/#${hash}`);
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(300);
  return page.innerText("body");
};
const links = (sel: string) => page.$$eval(sel, (as) => as.map((a) => (a as HTMLAnchorElement).hash.slice(1)));

describe("Oberfläche (iPhone)", () => {
  it("Ligenliste und „Liga anlegen“", async () => {
    expect(await open("/")).toContain("Meine Ligen");
    await page.click('button:has-text("Liga anlegen")');
    // Draft-Modus als Karten: jede wählen, die gewählte ist markiert
    for (const mode of ["Snake-Draft", "Live-Auktion", "Blind-Auktion", "Offline-Import"]) {
      const card = page.getByRole("radio", { name: new RegExp(`^${mode}`) });
      await card.click();
      expect(await card.getAttribute("aria-checked")).toBe("true");
    }
    await page.getByRole("group", { name: /Anzahl Mitspieler/ }).getByRole("button", { name: "10" }).click();
    expect(await page.getByLabel(/Anzahl Mitspieler/).first().inputValue()).toBe("10");
    // Sportart-Auswahlen (z. B. Disziplinen der Liga), falls vorhanden
    const presets = page.locator('select:has(option[value="custom"])');
    if (await presets.count()) for (const v of ["all", "run", "custom"]) await presets.first().selectOption(v);
    // nichts ragt rechts über den Bildschirm hinaus
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.SMOKE_DIR) await page.screenshot({ path: `${process.env.SMOKE_DIR}/liga-anlegen.png`, fullPage: true });
    expect(errors).toEqual([]);
  });

  it("alle Bereiche, Unterreiter und Admin-Bereiche öffnen ohne Fehler", async () => {
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    expect(league).toBeTruthy();
    await open(league);
    const seen = new Set<string>();
    const visit = async (hash: string) => {
      if (seen.has(hash)) return;
      seen.add(hash);
      const text = await open(hash);
      if (process.env.SMOKE_DIR) await page.screenshot({ path: `${process.env.SMOKE_DIR}/${hash.split("/").slice(3).join("-") || "start"}.png` });
      expect.soft(errors, hash).toEqual([]);
      expect.soft(text.length, hash).toBeGreaterThan(100);
      // runde Symbole (Ticker, Team-Kürzel, Plätze) bleiben rund, ihr Inhalt sitzt mittig
      expect.soft(await page.evaluate(() => Array.from(document.querySelectorAll(".tick-ico, .team-badge, .rank-medal"))
        .filter((e) => {
          const b = e.getBoundingClientRect(), i = e.firstElementChild?.getBoundingClientRect();
          const off = i && e.tagName !== "IMG" ? Math.abs(i.x + i.width / 2 - (b.x + b.width / 2)) + Math.abs(i.y + i.height / 2 - (b.y + b.height / 2)) : 0;
          return Math.abs(b.width - b.height) > 1 || off > 2;   // nicht rund oder Inhalt nicht mittig
        }).map((e) => e.className)), hash).toEqual([]);
    };
    for (const main of await links(".mainnav a")) {
      await visit(main);
      for (const sub of await links(".subnav a")) await visit(sub);
    }
    for (const a of await links('a[href*="/admin/"]')) await visit(a);
    expect(seen.size).toBeGreaterThan(15);
  }, 120_000);

  it("Start ohne Ziel öffnet die zuletzt besuchte Liga (Übersicht)", async () => {
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    await open(league);
    await page.goto(`http://localhost:${WEB_PORT}/`);   // wie das Symbol auf dem Home-Bildschirm
    await page.waitForLoadState("networkidle");
    expect(new URL(page.url()).hash).toBe(`#${league}`);
    expect(await page.locator(".mainnav a.active").count()).toBe(1);
    expect(await open("/")).toContain("Meine Ligen");   // die Ligenliste bleibt erreichbar
    expect(errors).toEqual([]);
  });

  it("Teamname in Liste und Profil öffnet den Kader dieses Teams", async () => {
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    await open(league);
    await open((await links(".mainnav a"))[2]);   // dritter Bereich: Athleten bzw. Fahrer
    const href = (await links("tr a.owner-name"))[0];
    expect(href).toMatch(/\/team\/[0-9a-f-]{36}$/);
    // im Profil: „Im Kader von …“ antippen → Profil schließt, Kader des Teams ist gewählt
    await page.locator("tr:has(a.owner-name) .rider-name").first().click();
    await page.locator(".owner-line a").click();
    await page.waitForLoadState("networkidle");
    expect(await page.locator(".modal").count()).toBe(0);
    expect(new URL(page.url()).hash).toBe(`#${href}`);
    await expect.poll(() => page.locator("label.inline select").first().inputValue()).toBe(href.split("/").pop());
    expect(errors).toEqual([]);
  });

  it("Tabelle als Bild teilen (ohne Teilen-Menü: Download)", async () => {
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    await open(`${league}/table`);
    const [download] = await Promise.all([page.waitForEvent("download"), page.click('button:has-text("Als Bild teilen")')]);
    expect(download.suggestedFilename()).toBe("tabelle.png");
    const png = readFileSync((await download.path())!);
    expect(png.subarray(1, 4).toString()).toBe("PNG");
    expect(png.readUInt32BE(16)).toBe(1080);   // Breite
    if (process.env.SMOKE_DIR) await download.saveAs(`${process.env.SMOKE_DIR}/teilen-tabelle.png`);
    expect(errors).toEqual([]);
  });

  it("Duell-Tabelle: Rangliste mit Logos wie im Gesamtmodus", async () => {
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    const id = league.split("/").pop();
    await sql("update leagues set table_mode = 'duel' where id = $1", [id]);
    try {
      await open(`${league}/table`);
      await expect.poll(() => page.locator(".rank-list li .team-badge").count()).toBeGreaterThan(1);
      expect(await page.locator(".rank-list li").first().innerText()).toMatch(/Bilanz \d+-\d+ · [\s\S]*Siege?/);
      if (process.env.SMOKE_DIR) await page.screenshot({ path: `${process.env.SMOKE_DIR}/tabelle-duelle.png` });
    } finally { await sql("update leagues set table_mode = 'total' where id = $1", [id]); }
    expect(errors).toEqual([]);
  });

  it("Filter der Personenliste bleiben beim Zurückspringen erhalten", async () => {
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    const nav = await (async () => { await open(league); return links(".mainnav a"); })();
    await open(nav[2]);   // dritter Bereich: Athleten bzw. Fahrer
    const search = '.filter-bar input[type="search"]';
    await page.fill(search, "zz");
    await page.locator(".filter-bar .md-tabs button", { hasText: "Nur freie" }).click();
    await open(nav[0]);
    await open(nav[2]);
    expect(await page.inputValue(search)).toBe("zz");
    expect(await page.locator(".filter-bar .md-tabs button.on", { hasText: "Nur freie" }).count()).toBe(1);
    await page.fill(search, "");
    await page.locator(".filter-bar .md-tabs button", { hasText: "Alle" }).first().click();
    expect(errors).toEqual([]);
  });

  it("Wettkämpfe: Filter aufklappen, einer zählt mit, Zurücksetzen leert", async () => {
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    await open(`${league}/races`);
    const more = page.locator(".filter-bar .filter-more");
    await more.click();
    expect(await page.locator(".filter-panel").count()).toBe(1);
    const sel = page.locator(".filter-panel select").first();
    await sel.selectOption({ index: 2 });
    await expect.poll(() => more.innerText()).toMatch(/Filter · \d/);
    if (process.env.SMOKE_DIR) await page.screenshot({ path: `${process.env.SMOKE_DIR}/filter.png` });
    await page.locator("button", { hasText: "Filter zurücksetzen" }).click();
    await expect.poll(() => more.innerText()).toMatch(/^\s*Filter\s*$/);
    expect(errors).toEqual([]);
  });

  it("Wettkämpfe: gemerkter Spieltag, der nicht mehr angezeigt wird, leert die Liste nicht", async () => {
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    const id = league.split("/").pop();
    const [md] = await sql<{ id: string; name: string }>(
      "select id, name from matchdays where league_id = $1 and starts_on <= current_date order by starts_on limit 1", [id]);
    await open(`${league}/races`);
    const all = await page.locator(".race-list li").count();
    await page.locator(".filter-bar .md-tabs button", { hasText: md.name }).first().click();
    // Spieltag liegt plötzlich in der Zukunft (z. B. vom Admin verschoben): kein Knopf mehr, also auch kein Filter
    await sql("update matchdays set starts_on = starts_on + 400, ends_on = ends_on + 400 where id = $1", [md.id]);
    try {
      await open("/");
      await open(`${league}/races`);
      await expect.poll(() => page.locator(".race-list li").count()).toBe(all);
    } finally {
      await sql("update matchdays set starts_on = starts_on - 400, ends_on = ends_on - 400 where id = $1", [md.id]);
    }
    expect(errors).toEqual([]);
  });

  it("Spieltage: Team antippen zeigt seine Punkte, nochmal antippen schließt", async () => {
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    await open(`${league}/results`);
    const team = page.locator(".md-rank li.click").first();
    await team.click();
    expect(await page.locator(".md-rank .md-detail").count()).toBe(1);
    await team.click();
    expect(await page.locator(".md-rank .md-detail").count()).toBe(0);
    expect(errors).toEqual([]);
  });

  it("Draft-Report: Namen in „Kader“ öffnen das Profil", async () => {
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    // Beispieldaten haben nur Kader: daraus Draft-Picks ableiten (falls noch keine da sind)
    await sql(`insert into draft_lots (league_id, lot_no, athlete_id, manager_id)
      select league_id, row_number() over (order by id), athlete_id, manager_id from roster_entries
      where league_id = $1 and source = 'draft' on conflict do nothing`, [league.split("/").pop()]);
    await open(`${league}/draft`);
    // Draft-Board des Reports: passt in die Karte (nichts rechts abgeschnitten)
    await page.click('.seg button:has-text("Draft-Board")');
    await expect.poll(() => page.locator(".card .tbl tbody tr").count()).toBeGreaterThan(0);
    expect(await page.evaluate(() => Array.from(document.querySelectorAll(".card .tbl"))
      .filter((t) => t.scrollWidth > t.parentElement!.clientWidth + 1)
      .map((t) => `${t.scrollWidth} > ${t.parentElement!.clientWidth}: ${Array.from(t.querySelectorAll("tr")).find((r) => r.scrollWidth > t.parentElement!.clientWidth)?.textContent?.slice(0, 80)}`))).toEqual([]);
    if (process.env.SMOKE_DIR) await page.screenshot({ path: `${process.env.SMOKE_DIR}/draft-report-board.png` });
    await page.click('.seg button:has-text("Kader")');
    await page.locator(".cards .list .linkish").first().click();
    await page.waitForTimeout(800);
    expect(await page.locator(".modal, [role=dialog]").count()).toBeGreaterThan(0);
    expect(errors).toEqual([]);
    await page.goto("about:blank");   // offenes Profil würde Klicks im nächsten Test abfangen
  });

  it("Flaggen auch für seltene Ländercodes", async () => {
    await open("/");
    // als Text: der Testlauf würde ein import() in einer Funktion umschreiben
    const flags = await page.evaluate(`import("/lib.js").then((m) => ["CUR", "SIN", "AUT", "SLO", "SVN", "SGP"].map((c) => m.withFlag(c)))`);
    expect(flags).toEqual(["🇨🇼 CUR", "🇸🇬 SIN", "🇦🇹 AUT", "🇸🇮 SLO", "🇸🇮 SLO", "🇸🇬 SIN"]);
  });

  it("Profil einer Person öffnet sich", async () => {
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    const main = (await (async () => { await open(league); return links(".mainnav a"); })())[2];   // dritter Bereich: Athleten bzw. Fahrer
    await open(main);
    await page.click(".rider-name");
    await page.waitForTimeout(800);
    expect(await page.locator(".modal, [role=dialog]").count()).toBeGreaterThan(0);
    if (process.env.SMOKE_DIR) await page.screenshot({ path: `${process.env.SMOKE_DIR}/profil.png` });
    expect(errors).toEqual([]);
  });

  it("Profil zeigt eine Sperre mit Ende und Quelle", async () => {
    await page.goto("about:blank");   // offenes Profil aus dem Test davor würde Klicks abfangen
    await open("/");
    const league = (await links('a[href^="#/league/"]'))[0];
    const main = (await (async () => { await open(league); return links(".mainnav a"); })())[2];
    await open(main);
    const name = (await page.locator(".rider-name").first().innerText()).trim();
    const [a] = await sql<{ id: string }>("select id from athletes where name = $1 limit 1", [name]);
    await sql("update athletes set inactive = true, inactive_reason = 'suspended', inactive_until = '2027-06-30', inactive_url = 'https://example.org/x' where id = $1", [a.id]);
    try {
      await page.goto("about:blank");
      await open(main);
      await page.click(".rider-name");
      await page.waitForSelector(".modal .note.warn");
      const note = await page.locator(".modal .note.warn").innerText();
      expect(note).toContain("Gesperrt bis 30.06.27");
      expect(await page.locator('.modal .note.warn a[href="https://example.org/x"]').count()).toBe(1);
      if (process.env.SMOKE_DIR) await page.screenshot({ path: `${process.env.SMOKE_DIR}/profil-gesperrt.png` });
    } finally {
      await sql("update athletes set inactive = false, inactive_reason = null, inactive_until = null, inactive_url = null where id = $1", [a.id]);
    }
    expect(errors).toEqual([]);
  });
});

describe("Abläufe per Klick (iPhone)", () => {
  // frisch laden: ein offenes Fenster (z. B. Profil aus dem Test davor) würde Klicks abfangen
  beforeEach(async () => { await page.goto("about:blank"); });
  const mainLeague = async () => (await sql<{ id: string }>("select id from leagues where status = 'active' order by created_at limit 1"))[0].id;
  const count = async (table: string, league: string) =>
    Number((await sql<{ n: string }>(`select count(*) n from ${table} where league_id = $1`, [league]))[0].n);

  it("Glocke: Mitteilungen ansehen, als gelesen markieren und Ziel öffnen", async () => {
    const L = await mainLeague();
    await sql("delete from notifications where user_id = $1", [userId]);
    await sql("insert into notifications (user_id, title, body, url) values ($1, '⏰ Testliga', 'Stichtag morgen', $2)", [userId, `#/league/${L}/rules`]);
    await open("/");
    const card = page.locator(`a.card[href="#/league/${L}"]`);
    await expect.poll(() => card.locator(".bell-count").innerText()).toBe("1");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.SMOKE_DIR) await page.screenshot({ path: `${process.env.SMOKE_DIR}/glocke-ligen.png` });
    await open(`/league/${L}`);
    await expect.poll(() => page.locator(".league-head .bell-count").innerText()).toBe("1");
    await page.click(".league-head .bell");
    const item = page.locator(".list.inbox li", { hasText: "Stichtag morgen" });
    await expect.poll(() => item.count()).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.SMOKE_DIR) await page.screenshot({ path: `${process.env.SMOKE_DIR}/glocke.png` });
    await item.click();
    await expect.poll(() => new URL(page.url()).hash).toBe(`#/league/${L}/rules`);
    expect(await page.locator(".league-head .bell-count").count()).toBe(0);
    await expect.poll(async () => (await sql("select 1 from notifications where user_id = $1 and read_at is not null", [userId])).length).toBe(1);
    expect(errors).toEqual([]);
  });

  it("Antrag auf einen freien Platz stellen (bzw. in der freien Phase sofort holen)", async () => {
    const L = await mainLeague();
    // einen freien Platz schaffen (in den Beispieldaten kann jede Person vergeben sein): ein fremder Kaderplatz wird frei
    await sql(`delete from roster_entries where id = (select r.id from roster_entries r join managers m on m.id = r.manager_id
                where r.league_id = $1 and m.user_id <> $2 order by r.id limit 1)`, [L, userId]);
    const before = (await count("waiver_claims", L)) + (await count("roster_entries", L));
    await open(`/league/${L}/waiver`);
    await page.getByRole("button", { name: /^(Antrag|Holen)$/ }).first().click();
    await page.getByRole("button", { name: /^(Antrag stellen|Jetzt tauschen)$/ }).click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    expect((await count("waiver_claims", L)) + (await count("roster_entries", L))).toBeGreaterThan(before);   // Antrag bzw. sofort geholt
    // offene Anträge stehen in der Übersicht
    const [{ n }] = await sql<{ n: string }>(`select count(*) n from waiver_claims w join managers m on m.id = w.manager_id
      where w.league_id = $1 and m.user_id = $2 and w.status = 'pending'`, [L, userId]);
    await open(`/league/${L}`);
    await expect.poll(() => page.locator(".note-card", { hasText: "Offene" }).count()).toBe(Number(n) > 0 ? 1 : 0);
    expect(errors).toEqual([]);
  });

  it("Profil: freie Person holen bzw. beantragen, fremde Person zum Tausch vorschlagen", async () => {
    const L = await mainLeague();
    await sql(`delete from roster_entries where id = (select r.id from roster_entries r join managers m on m.id = r.manager_id
                where r.league_id = $1 and m.user_id <> $2 and r.released_on is null order by r.id desc limit 1)`, [L, userId]);
    const [free] = await sql<{ id: string }>("select id from athletes a where _athlete_free($1, a.id, 'infinity') order by pool_rank nulls last limit 1", [L]);
    const [theirs] = await sql<{ id: string }>(`select r.athlete_id id from roster_entries r join managers m on m.id = r.manager_id
      where r.league_id = $1 and r.released_on is null and m.user_id <> $2 limit 1`, [L, userId]);
    const profile = async (id: string) => {
      await open(`/league/${L}`);
      await page.evaluate(`dispatchEvent(new CustomEvent("rider:open", { detail: ${JSON.stringify(id)} }))`);
    };
    await profile(free.id);
    await page.getByRole("button", { name: /(Antrag|Holen)$/ }).click();
    await expect.poll(() => page.getByRole("button", { name: /^(Antrag stellen|Jetzt tauschen)$/ }).count()).toBe(1);   // Formular gleich offen
    await profile(theirs.id);
    await page.getByRole("button", { name: /Tausch vorschlagen/ }).click();
    const take = page.locator(".grid2 > div", { has: page.locator("h4", { hasText: "Ich bekomme" }) }).locator("input[type=checkbox]:checked");
    await expect.poll(() => take.count()).toBe(1);   // Angebot an den Besitzer, Person schon ausgewählt
    expect(errors).toEqual([]);
  });

  it("Tausch anbieten", async () => {
    const L = await mainLeague();
    const before = await count("trades", L);
    await open(`/league/${L}/trade`);
    await page.locator("summary", { hasText: "Neues Angebot" }).click();
    const partner = page.locator("label", { hasText: "Tauschpartner" }).locator("select");
    await partner.selectOption({ index: 1 });
    const col = (h: string) => page.locator(".grid2 > div", { has: page.locator("h4", { hasText: h }) }).locator("input[type=checkbox]");
    await col("Ich gebe").first().check();
    await col("Ich bekomme").first().check();
    await page.locator("button", { hasText: "Angebot senden" }).click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    expect(await count("trades", L)).toBe(before + 1);
    expect(errors).toEqual([]);
  });

  it("Team-Logo: Symbol und Farbe wählen, eigenes Bild hochladen, zurück zum Kürzel", async () => {
    const L = await mainLeague();
    const logo = async () => (await sql<{ logo: string | null }>(
      "select m.logo from managers m join auth.users u on u.id = m.user_id where m.league_id = $1 and u.email like 'alice%'", [L]))[0]?.logo;
    await open(`/league/${L}/more`);
    await page.locator(".menu-item", { hasText: "Teamname und Logo" }).click();   // Mehr → eigene Seite
    await expect.poll(() => page.locator(".logo-grid button").count()).toBeGreaterThan(5);
    await page.waitForTimeout(1500);   // nachladende Inhalte dürfen nichts verschieben (Laptop: sprang zurück zur Aufstellung)
    expect(await page.locator(".logo-grid").isVisible() && await page.locator(".logo-grid").evaluate((e) => e.getBoundingClientRect().top < innerHeight)).toBe(true);
    expect(await page.locator(".lineup").count()).toBe(0);
    await page.locator(".logo-grid button[aria-label=blitz]").click();
    await expect.poll(logo).toMatch(/^sym:blitz:\d+$/);
    await page.locator(".logo-colors button[aria-label='Farbe 4']").click();
    await expect.poll(logo).toBe("sym:blitz:3");
    if (process.env.SMOKE_DIR) await page.locator(".logo-picker").screenshot({ path: `${process.env.SMOKE_DIR}/team-logo.png` });
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP4z8DwHwyYGRgAKfIE/O7JrSgAAAAASUVORK5CYII=", "base64");
    await page.locator(".logo-picker input[type=file]").setInputFiles({ name: "logo.png", mimeType: "image/png", buffer: png });
    await expect.poll(logo).toMatch(/^data:image\/jpeg;base64,/);
    await expect.poll(() => page.locator(".logo-preview img.team-badge").count()).toBe(1);
    await page.locator("button", { hasText: "Zurück zum Kürzel" }).click();
    await expect.poll(logo).toBe(null);
    expect(errors).toEqual([]);
  });

  it("Kader: laufender Spieltag fest mit Aufstellung, nächster Spieltag zum Vorbereiten", async () => {
    const L = await mainLeague();
    await sql("update leagues set scoring_mode = 'lineup' where id = $1", [L]);
    try {
      await open(`/league/${L}/team`);
      await page.locator(".seg button", { hasText: "Laufender Spieltag" }).click();
      await expect.poll(() => page.locator(".card > h3", { hasText: "Sommer" }).count()).toBe(1);
      await expect.poll(() => page.locator(".slot-head", { hasText: "Aufstellung" }).count()).toBe(1);
      expect(await page.locator("button", { hasText: "Speichern (" }).count()).toBe(0);   // nur ansehen
      await page.locator(".seg button", { hasText: "Nächster Spieltag" }).click();
      await expect.poll(() => page.locator("h3", { hasText: "Aufstellung für Herbst" }).count()).toBe(1);
    } finally {
      await sql("update leagues set scoring_mode = 'full' where id = $1", [L]);
    }
    expect(errors).toEqual([]);
  });

  it("Ungleicher Tausch: wer mehr bekommt, wählt beim Angebot, wen er falls nötig entlässt", async () => {
    const L = await mainLeague();
    await open(`/league/${L}/trade`);
    await page.locator("summary", { hasText: "Neues Angebot" }).click();
    await page.locator("label", { hasText: "Tauschpartner" }).locator("select").selectOption({ index: 1 });
    const col = (h: string) => page.locator(".grid2 > div", { has: page.locator("h4", { hasText: h }) }).locator("input[type=checkbox]");
    await col("Ich gebe").first().check();
    await col("Ich bekomme").nth(0).check();
    await col("Ich bekomme").nth(1).check();
    const send = page.locator("button", { hasText: "Angebot senden" });
    expect(await send.isDisabled()).toBe(true);   // erst nach Wahl des Kandidaten
    const pick = page.locator(".drop-pick", { hasText: "Falls nötig entlassen" }).locator("input[type=checkbox]:not([disabled])");
    const cand = await pick.first().evaluate((el) => el.closest("label")?.textContent?.trim() ?? "");
    await pick.first().check();
    await send.click();
    await page.waitForLoadState("networkidle");
    await page.waitForTimeout(500);
    const [t] = await sql<{ n: number }>("select cardinality(from_drop_options) n from trades where league_id = $1 order by created_at desc limit 1", [L]);
    expect(t.n).toBe(1);
    expect(cand.length).toBeGreaterThan(0);
    expect(await page.locator("text=entlässt falls nötig").count()).toBeGreaterThan(0);
    expect(await page.locator("text=verfällt am").count()).toBeGreaterThan(0);   // offene Angebote verfallen nach 14 Tagen
    expect(errors).toEqual([]);
  });

  it("Snake-Draft: Pick erst nach „Ja“, „Nein“ bricht ab", async () => {
    // eigene Liga im laufenden Snake-Draft (die Admin-Nutzerin darf auch für andere picken)
    const [me] = await sql<{ id: string }>("select id from auth.users where id = $1", [userId]);
    const [other] = await sql<{ id: string }>("select id from auth.users where id <> $1 order by email limit 1", [userId]);
    const c = new pg.Client({ connectionString: dbUrl() });
    await c.connect();
    const as = (u: string) => c.query("select set_config('request.jwt.claim.sub', $1, false)", [u]);
    await as(me.id);
    const L = (await c.query("select create_league('Draft-Test', 'Team A', $1) id", [{ draft_mode: "snake", bid_seconds: 600 }])).rows[0].id;
    const code = (await c.query("select invite_code from leagues where id = $1", [L])).rows[0].invite_code;
    await as(other.id);
    await c.query("select join_league($1, 'Team B')", [code]);
    await as(me.id);

    // vor dem Start: vormerken (☆) landet in der eigenen Vormerkliste
    await open(`/league/${L}/draft`);
    await page.getByRole("button", { name: "vormerken" }).first().click();
    await expect.poll(() => count("draft_queue", L)).toBe(1);
    await c.query("select start_draft($1)", [L]);
    await c.end();

    // im Draft-Raum: Reiter Auswahl (Filter wie bei freien Personen), Vormerkliste, Kader, Board
    await page.goto("about:blank");
    await open(`/league/${L}/draft`);
    const tab = (name: string) => page.locator(".draft-tabs button", { hasText: name }).click();
    await page.locator(".draft .filter-bar .filter-more").click();   // Filter klappen auf
    await expect.poll(() => page.locator(".draft .filter-panel select").count()).toBeGreaterThan(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.SMOKE_DIR) await page.screenshot({ path: `${process.env.SMOKE_DIR}/snake-draft.png` });
    await tab("Merkliste");
    await expect.poll(() => page.locator(".queue li").count()).toBe(1);
    await tab("Kader");
    await expect.poll(() => page.locator(".draft-roster").count()).toBe(1);
    await tab("Board");
    await expect.poll(() => page.locator(".board").count()).toBe(1);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    if (process.env.SMOKE_DIR) await page.screenshot({ path: `${process.env.SMOKE_DIR}/snake-draft-board.png` });
    await tab("Wählen");
    const choose = page.locator(".picker button", { hasText: "Wählen" }).first();
    await choose.click();
    await expect.poll(() => page.locator(".confirm-pick").innerText()).toContain("draften?");
    await page.locator(".confirm-pick button", { hasText: "Nein" }).click();
    expect(await page.locator(".confirm-pick").count()).toBe(0);
    expect(await count("roster_entries", L)).toBe(0);
    await choose.click();
    await page.locator(".confirm-pick button", { hasText: "Ja, draften" }).click();
    await page.waitForLoadState("networkidle");
    await expect.poll(() => count("roster_entries", L)).toBe(1);
    // im Profil einer freien Person: Vormerken (bzw. Draften, wenn man dran ist)
    await page.waitForLoadState("networkidle");
    await page.locator(".picker .rider-name").last().click();   // sicher frei (der eben Gewählte steht oben)
    await expect.poll(() => page.locator(".draft-actions button").count()).toBeGreaterThan(0);
    expect(errors, JSON.stringify(errors)).toEqual([]);
  });

  it("Liga anlegen: bekommt gleich Spieltage (Vorschlag der Sportart)", async () => {
    await open("/");
    await page.click('button:has-text("Liga anlegen")');
    await page.getByLabel("Name der Liga").fill("Neue Liga");
    await page.getByLabel("Dein Teamname").fill("Neues Team");
    await page.click('button:has-text("Anlegen")');
    await page.waitForURL(/\/admin\/invite/);   // gleich danach: Mitspieler einladen
    await expect.poll(() => page.locator(".invite-card").innerText()).toContain("Freunde einladen");
    const [l] = await sql<{ id: string }>("select id from leagues where name = 'Neue Liga'");
    await expect.poll(() => count("matchdays", l.id)).toBeGreaterThan(0);
    expect(errors, JSON.stringify(errors)).toEqual([]);
  });
});
