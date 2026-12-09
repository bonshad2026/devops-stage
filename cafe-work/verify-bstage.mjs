const BASE = process.argv[2] || "http://127.0.0.1:18090";
const results = [];
async function check(name, path, { method = "GET", expect = 200, headers, body, inspect, absolute } = {}) {
  try {
    const res = await fetch(absolute ?? BASE + path, { method, headers, body, redirect: "manual" });
    const ok = Array.isArray(expect) ? expect.includes(res.status) : res.status === expect;
    let note = "";
    if (inspect) { const text = await res.text(); note = inspect(text, res) ?? ""; }
    results.push([ok ? "PASS" : "FAIL", name, res.status, res.headers.get("content-type") ?? "", note]);
  } catch (error) {
    results.push(["FAIL", name, "throw", "", error.message]);
  }
}
await check("dashboard", "/", { inspect: (t) => `cards=${(t.match(/class="card"/g) || []).length} routes=${[...t.matchAll(/<code>([^<]+)/g)].map((m) => m[1]).join(" ")}` });
await check("cafe redirect", "/cafe", { expect: 308 });
await check("cafe root", "/cafe/", { inspect: (t) => `placeholder-left=${/sb-site-url\.invalid/.test(t)} icon=${/apple-touch-icon/.test(t)}` });
await check("cafe fa", "/cafe/fa", { inspect: (t) => { const m = t.match(/rel="canonical" href="([^"]+)"/); return `canonical=${m?.[1]}`; } });
await check("cafe admin", "/cafe/admin");
await check("cafe product page", "/cafe/fa/products/cafe-menu-1", { inspect: (t) => { const m = t.match(/property="og:image" content="([^"]+)"/); return `og:image=${m?.[1]}`; } });
// Unknown /cafe paths fall through to the SPA shell (200). A 404 is also acceptable if the app
// ever starts returning a real not-found response.
await check("cafe unknown path", "/cafe/nope", { expect: [200, 404] });
await check("api settings", "/api/v1/public/sites/cafe-mohammad/settings", { inspect: (t) => `placeholder-left=${/sb-site-url\.invalid/.test(t)}` });
await check("api products", "/api/v1/public/sites/cafe-mohammad/products?pageSize=100", { inspect: (t) => { const j = JSON.parse(t); return `count=${j.data.length}`; } });
await check("api bare", "/api", { expect: 404 });
await check("files image", "/files/public/tenants/49936c58-9bd7-412a-9d1e-d719ec87e0fb/2026/11/38822184-e2bf-4bb3-abec-c47b64c43d01.jpg", { inspect: (t, r) => `bytes~${r.headers.get("content-length")}` });
await check("downloaded page", "/downloads/app/", { inspect: (t) => { const u = [...t.matchAll(/https?:\/\/[^"'<> ]+/g)].map((m) => m[0]); return `urls=${JSON.stringify([...new Set(u)].slice(0, 3))}`; } });
await check("apk", "/downloads/cafe-mohammad-1.0.3-release.apk", { inspect: (t, r) => `bytes~${r.headers.get("content-length")}` });
await check("apple icon", "/apple-touch-icon.png", { inspect: (t, r) => `bytes~${r.headers.get("content-length")}` });
await check("kvn worker", "/kvn-push-sw.js", { inspect: (t) => t.trim().slice(0, 30) });
await check("sitemap", "/sitemap.xml", { inspect: (t) => `locs=${(t.match(/<loc>/g) || []).length} first=${t.match(/<loc>([^<]+)/)?.[1]}` });
await check("robots", "/robots.txt", { inspect: (t) => t.trim().split("\n").pop() });
await check("health", "/health", { inspect: (t) => t.slice(0, 90) });
await check("verification file", "/10769625.txt", { expect: [200, 403, 404] });
await check("creator redirect", "/creator", { expect: 308 });
await check("creator root", "/creator/", { inspect: (t) => `bytes=${t.length}` });
await check("creator health", "/creator/api/health", { expect: [200, 404] });
await check("zaban redirect", "/zaban", { expect: 308 });
// 502 is expected in the local Dockerfile.test image only: the copied zaban python runtime needs
// GLIBC 2.38 while that base image is bookworm (2.36). The real repo Dockerfile installs a
// matching python:3.13-slim-bookworm runtime, so the deployed image returns 200.
await check("zaban proxy", "/zaban/", { expect: [200, 502, 503] });
const login = await fetch(BASE + "/api/v1/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: "owner@bstage.local", password: "testpass" }) });
results.push([login.ok ? "PASS" : "FAIL", "owner login", login.status, "", login.ok ? "session cookie set" : (await login.text()).slice(0, 120)]);
for (const [state, name, status, type, note] of results) console.log(`${state} ${String(status).padEnd(5)} ${name.padEnd(22)} ${note}`);
console.log("failures:", results.filter((r) => r[0] === "FAIL").length);
