const origin = "https://propertymex.com";

const samplePages = new Set([
  "/",
  "/auth",
  "/buy/playa-del-carmen",
  "/rent/cancun",
  "/vacation-rentals/cozumel",
  "/property/3-bedroom-condo-for-sale-playa-del-carmen-pmx-14n294",
  "/rental/1-bedroom-condo-for-rent-cancun",
  "/vacation-rental/3-bedroom-house-vacation-rental-downtown-cozumel-pmx-rh5qqw",
  "/realtor/riviera-maya",
  "/agency/living-riviera-maya-real-estate",
  "/news",
]);
const publicPhoto = /^\/api\/public\/property-image\/[a-f0-9-]{36}\/partners\/[a-f0-9-]{36}\/[a-f0-9]{64}$/i;
const directAsset = /^\/(assets|images)\/[a-z0-9._/-]+$/i;
const localAsset = new Set(["/favicon.png", "/favicon.ico", "/robots.txt"]);
const edgeCookie = /^\s*(?:__cf_bm|_cfuvid|cf_clearance)=/;

function isPreviewPhoto(url) {
  return publicPhoto.test(url.pathname) && /^\?w=(160|400|800)&v=2$/.test(url.search);
}

function cacheable(response, html) {
  if (response.status !== 200 || !response.body) return false;
  const headers = response.headers;
  const contentType = headers.get("Content-Type") ?? "";
  if (html ? !contentType.startsWith("text/html") : !contentType.startsWith("image/")) return false;
  if (/private|no-store/i.test(headers.get("Cache-Control") ?? "")) return false;
  if ((headers.get("Vary") ?? "").split(",").some(x => x.trim() && x.trim().toLowerCase() !== "accept-encoding")) return false;
  return headers.getSetCookie().every(value => edgeCookie.test(value));
}

function forPreview(response, state) {
  const headers = new Headers(response.headers);
  headers.delete("Set-Cookie");
  headers.set("X-Robots-Tag", "noindex, nofollow");
  headers.set("Cache-Control", "private, no-cache");
  headers.set("X-PropertyMex-Edge-Preview", state);
  return new Response(response.body, {status:response.status,headers});
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!["GET", "HEAD"].includes(request.method)) return new Response("Read-only preview", {status:405,headers:{"X-Robots-Tag":"noindex, nofollow","Allow":"GET, HEAD"}});
    if (url.pathname === "/robots.txt") return new Response("User-agent: *\nDisallow: /\n",{headers:{"Content-Type":"text/plain","X-Robots-Tag":"noindex, nofollow"}});
    const doc = samplePages.has(url.pathname);
    const photo = isPreviewPhoto(url);
    const asset = directAsset.test(url.pathname) || localAsset.has(url.pathname);
    if (!doc && !photo && !asset) return new Response("Not in this preview", {status:404,headers:{"X-Robots-Tag":"noindex, nofollow"}});
    const eligible = request.method === "GET" && !request.headers.has("Authorization") &&
      !request.headers.has("Range") &&
      ((doc && !url.search && url.pathname !== "/auth") || photo);
    const cacheKey = new Request(url, {method:"GET"});
    if (eligible) {
      const cached = await caches.default.match(cacheKey);
      if (cached) return forPreview(cached, "hit");
    }
    const target = new URL(url.pathname+url.search,origin);
    const upstream = await fetch(target,{method:request.method,headers:{"Accept":doc?"text/html":request.headers.get("Accept")??"*/*"},redirect:"manual"});
    if (eligible && cacheable(upstream, doc)) {
      const candidate = upstream.clone();
      ctx.waitUntil((async () => {
        const payload = await candidate.arrayBuffer();
        if (doc && !new TextDecoder().decode(payload).includes("<h1")) return;
        const headers = new Headers(candidate.headers);
        headers.delete("Set-Cookie");
        headers.delete("Content-Encoding");
        headers.delete("Content-Length");
        headers.set("Cache-Control",`public, max-age=${doc ? 60 : 180}`);
        await caches.default.put(cacheKey,new Response(payload,{headers}));
      })().catch(error=>console.error("Preview cache fill failed", error.message)));
      return forPreview(upstream, "miss");
    }
    return forPreview(upstream,"bypass");
  },
};
