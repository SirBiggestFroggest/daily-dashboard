// GET /api/callback — step 2 of the admin page's GitHub login (Decap CMS).
// GitHub sends the popup back here with a one-time code. We swap it for an
// access token and hand that to the /admin page that opened the popup.

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const origin = url.origin;
  const allowed = new Set([origin, ...String(env.ALLOWED_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean)]);

  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const cookie = request.headers.get("Cookie") || "";
  const saved = (cookie.match(/(?:^|;\s*)mm_oauth_state=([^;]+)/) || [])[1];

  if (url.searchParams.get("error")) {
    return reply("error", { error: url.searchParams.get("error_description") || "GitHub refused the login." }, allowed);
  }
  if (!code || !state || !saved || state !== saved) {
    return reply("error", { error: "The login expired or didn't match. Close this window and try again." }, allowed);
  }
  if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
    return reply("error", { error: "Login isn't set up yet: the GitHub client ID or secret is missing." }, allowed);
  }

  let data;
  try {
    const res = await fetch("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "User-Agent": "measmanith-admin" },
      body: JSON.stringify({
        client_id: env.GITHUB_CLIENT_ID,
        client_secret: env.GITHUB_CLIENT_SECRET,
        code,
        redirect_uri: `${origin}/api/callback`,
      }),
    });
    data = await res.json();
  } catch {
    return reply("error", { error: "Couldn't reach GitHub. Try again in a minute." }, allowed);
  }

  if (!data || !data.access_token) {
    return reply("error", { error: (data && data.error_description) || "GitHub didn't return a token." }, allowed);
  }
  return reply("success", { token: data.access_token, provider: "github" }, allowed);
}

// The popup ↔ admin-page handshake Decap CMS expects. The token is only ever
// posted to an origin on the allow list, never to "*".
function reply(status, payload, allowed) {
  const message = `authorization:github:${status}:${JSON.stringify(payload)}`;
  const js = (v) => JSON.stringify(v).replace(/</g, "\\u003c");
  const text = status === "success"
    ? "You're logged in. This window will close by itself."
    : "Login didn't work: " + payload.error;

  const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>logging in…</title>
<style>body{font:18px/1.5 Georgia,serif;background:#fdfbf9;color:#2b1a07;padding:32px}</style></head>
<body><p id="msg"></p>
<script>
(function () {
  var allowed = ${js([...allowed])};
  var message = ${js(message)};
  document.getElementById("msg").textContent = ${js(text)};
  function receive(e) {
    if (allowed.indexOf(e.origin) === -1) return;
    window.removeEventListener("message", receive);
    e.source.postMessage(message, e.origin);
    ${status === "success" ? "setTimeout(function () { window.close(); }, 400);" : ""}
  }
  window.addEventListener("message", receive);
  if (window.opener) allowed.forEach(function (o) { window.opener.postMessage("authorizing:github", o); });
})();
</script></body></html>`;

  return new Response(html, {
    status: status === "success" ? 200 : 400,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Set-Cookie": "mm_oauth_state=; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=0",
    },
  });
}
