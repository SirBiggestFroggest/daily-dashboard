// GET /api/auth — step 1 of the admin page's GitHub login (Decap CMS).
// Sends the login popup to GitHub. Runs as a Cloudflare Pages Function.
//
// Needs these environment variables in Cloudflare Pages → Settings:
//   GITHUB_CLIENT_ID      from your GitHub OAuth App
//   GITHUB_CLIENT_SECRET  from your GitHub OAuth App (add as a Secret)
//   GITHUB_SCOPE          optional: "repo" (default, private repos) or "public_repo"

export async function onRequestGet({ request, env }) {
  if (!env.GITHUB_CLIENT_ID) {
    return new Response("Login isn't set up yet: GITHUB_CLIENT_ID is missing.", { status: 500 });
  }

  const url = new URL(request.url);
  const state = crypto.randomUUID();

  const github = new URL("https://github.com/login/oauth/authorize");
  github.searchParams.set("client_id", env.GITHUB_CLIENT_ID);
  github.searchParams.set("redirect_uri", `${url.origin}/api/callback`);
  github.searchParams.set("scope", env.GITHUB_SCOPE || "repo");
  github.searchParams.set("state", state);

  return new Response(null, {
    status: 302,
    headers: {
      Location: github.href,
      // Checked in /api/callback so nobody else can finish a login started here.
      "Set-Cookie": `mm_oauth_state=${state}; Path=/api; HttpOnly; Secure; SameSite=Lax; Max-Age=600`,
      "Cache-Control": "no-store",
    },
  });
}
