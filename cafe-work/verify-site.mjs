const BASE = "http://127.0.0.1:18080";
const results = [];
async function check(name, path, { method = "GET", expect = 200, headers, body, inspect } = {}) {
  try {
    const res = await fetch(BASE + path, { method, headers, body, redirect: "manual" });
    const ok = Array.isArray(expect) ? expect.includes(res.status) : res.status === expect;
    let note = "";
    if (ok && inspect) {
      const text = await res.text();
      note = inspect(text, res) ?? "";
    }
    results.push([ok ? "PASS" : "FAIL", name, res.status, res.headers.get("content-type") ?? "", note]);
  } catch (error) {
    results.push(["FAIL", name, "throw", "", error.message]);
  }
}
await check("root site", "/cafe/", { inspect: (t) => `placeholder-left=${/sb-site-url\.invalid/.test(t)} icon=${/apple-touch-icon/.test(t)} base-assets=${/\/cafe\/assets\//.test(t)}` });
await check("cafe redirect", "/cafe", { expect: 308 });
await check("fa home", "/cafe/fa", { inspect: (t) => { const m = t.match(/rel="canonical" href="([^"]+)"/); return `canonical=${m?.[1]}`; } });
await check("admin shell", "/cafe/admin", { inspect: (t) => `placeholder-left=${/sb-site-url\.invalid/.test(t)}` });
await check("deep product page", "/cafe/fa/products/cafe-menu-1", { inspect: (t) => { const m = t.match(/property="og:image" content="([^"]+)"/); return `og:image=${m?.[1]}`; } });
await check("settings api", "/api/v1/public/sites/cafe-mohammad/settings", { inspect: (t) => `placeholder-left=${/sb-site-url\.invalid/.test(t)} locales=${JSON.stringify(JSON.parse(t).data.locales)}` });
await check("products api", "/api/v1/public/sites/cafe-mohammad/products?pageSize=100", { inspect: (t) => { const j = JSON.parse(t); return `count=${j.data.length} image=${j.data[0].imageUrl}`; } });
await check("pages api", "/api/v1/public/sites/cafe-mohammad/pages", { inspect: (t) => `pages=${JSON.parse(t).data.length}` });
await check("sitemap", "/sitemap.xml", { inspect: (t) => `locs=${(t.match(/<loc>/g) || []).length} first=${t.match(/<loc>([^<]+)/)?.[1]}` });
await check("cafe sitemap", "/cafe/sitemap.xml", { inspect: (t) => `first=${t.match(/<loc>([^<]+)/)?.[1]}` });
await check("robots", "/robots.txt", { inspect: (t) => t.trim().split("\n").pop() });
await check("health", "/health", { inspect: (t) => t.slice(0, 120) });
await check("cafe health", "/cafe/health", { inspect: (t) => t.slice(0, 60) });
await check("download page", "/downloads/app/", { inspect: (t) => { const u = [...t.matchAll(/https?:\/\/[^"'<> ]+/g)].map((m) => m[0]); return `urls=${JSON.stringify([...new Set(u)].slice(0, 3))}`; } });
await check("apk download", "/downloads/cafe-mohammad-1.0.3-release.apk", { inspect: (t, r) => `bytes~${r.headers.get("content-length")}` });
await check("apk download root-alias", "/downloads/cafe-mohammad-admin-1.1.1-release.apk", { inspect: (t, r) => `bytes~${r.headers.get("content-length")}` });
await check("apple icon", "/apple-touch-icon.png", { inspect: (t, r) => `bytes~${r.headers.get("content-length")}` });
await check("cafe apple icon", "/cafe/apple-touch-icon.png", { inspect: (t, r) => `bytes~${r.headers.get("content-length")}` });
await check("push worker", "/kvn-push-sw.js", { inspect: (t) => t.trim().slice(0, 40) });
await check("verification file", "/10769625.txt", { expect: [200, 403, 404] });
await check("missing asset", "/cafe/assets/nope.js", { expect: 404 });
await check("unknown root", "/nope", { expect: 404 });
const login = await fetch(BASE + "/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "owner@bstage.local", password: "testpass" }) });
results.push([login.ok ? "PASS" : "FAIL", "owner login", login.status, login.headers.get("content-type") ?? "", login.ok ? (await login.text()).slice(0, 80) : (await login.text()).slice(0, 120)]);
for (const [state, name, status, type, note] of results) console.log(`${state} ${String(status).padEnd(5)} ${name.padEnd(22)} ${note}`);
console.log("failures:", results.filter((r) => r[0] === "FAIL").length);
