function env(name: string, fallback?: string): string {
  const v = process.env[name] ?? fallback;
  if (v === undefined) throw new Error(`Missing env var ${name}`);
  return v;
}

const IMAGE_MAX_BYTES = 8 * 1024 * 1024;

export const config = {
  port: Number(env('PORT', '3000')),
  databaseUrl: env('DATABASE_URL', 'postgres://tasks:tasks@localhost:5434/tasks'),
  publicUrl: env('PUBLIC_URL', 'http://localhost:5180').replace(/\/$/, ''),
  googleClientId: process.env.GOOGLE_CLIENT_ID ?? '',
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET ?? '',
  // Local-only shortcut: sign in as any email without Google. Never set in production.
  devLogin: process.env.DEV_LOGIN === '1',
  production: process.env.NODE_ENV === 'production',
  // Overridable so tests can point routine runs at a fake server.
  routineApiBase: (process.env.ROUTINE_API_BASE ?? 'https://api.anthropic.com').replace(/\/$/, ''),
  // Sign in with Apple in the iPhone app. The bundle id is what Apple's tokens are for; the key (PEM, or base64
  // of the PEM) is only needed to revoke access at Apple when someone deletes their account.
  apple: {
    bundleId: process.env.APPLE_BUNDLE_ID ?? 'dev.mustered.app',
    teamId: process.env.APPLE_TEAM_ID ?? '',
    keyId: process.env.APPLE_KEY_ID ?? '',
    privateKey: process.env.APPLE_PRIVATE_KEY ?? (process.env.APPLE_PRIVATE_KEY_B64 ? Buffer.from(process.env.APPLE_PRIVATE_KEY_B64, 'base64').toString('utf8') : ''),
    // Overridable so tests can use a fake Apple.
    apiBase: (process.env.APPLE_API_BASE ?? 'https://appleid.apple.com').replace(/\/$/, ''),
  },
  // Agents are pinged only after an item has been quiet this long, so a human can finish editing first.
  agentQuietSeconds: Number(process.env.AGENT_QUIET_SECONDS ?? 120),
  // GitHub App (one per deployment). The key may be given as PEM or base64 of the PEM.
  github: {
    appId: process.env.GITHUB_APP_ID ?? '',
    appSlug: process.env.GITHUB_APP_SLUG ?? '',
    clientId: process.env.GITHUB_CLIENT_ID ?? '',
    clientSecret: process.env.GITHUB_CLIENT_SECRET ?? '',
    webhookSecret: process.env.GITHUB_WEBHOOK_SECRET ?? '',
    privateKey: process.env.GITHUB_PRIVATE_KEY ?? (process.env.GITHUB_PRIVATE_KEY_B64 ? Buffer.from(process.env.GITHUB_PRIVATE_KEY_B64, 'base64').toString('utf8') : ''),
    // Overridable so tests can use a fake GitHub.
    apiBase: (process.env.GITHUB_API_BASE ?? 'https://api.github.com').replace(/\/$/, ''),
    webBase: (process.env.GITHUB_WEB_BASE ?? 'https://github.com').replace(/\/$/, ''),
  },
  // Headless browser for in-house agents. BROWSER_PATH overrides the Chromium lookup; BROWSER_ALLOW_LOOPBACK=1
  // lets it reach localhost (local tests only). Otherwise it only reaches the public internet.
  browser: {
    path: process.env.BROWSER_PATH ?? '',
    allowLoopback: process.env.BROWSER_ALLOW_LOOPBACK === '1',
    maxSessions: Number(process.env.BROWSER_MAX_SESSIONS ?? 2),
  },
  // Watchdog: an agent's item with no run, nothing queued and no activity for this long counts as stalled.
  watchdog: {
    stallSeconds: Number(process.env.WATCHDOG_STALL_SECONDS ?? 1800),
    intervalSeconds: Number(process.env.WATCHDOG_INTERVAL_SECONDS ?? 300),
    maxNudges: 2,
  },
  // Outgoing email (TAS-21). Defaults to 'log' so the server boots and works with no credentials;
  // 'smtp' is validated at first send, never at boot.
  email: {
    transport: (process.env.EMAIL_TRANSPORT ?? 'log').trim().toLowerCase(),
    from: process.env.EMAIL_FROM ?? '',
    smtpUrl: process.env.SMTP_URL ?? '',
    tickSeconds: Number(process.env.EMAIL_TICK_SECONDS ?? 60),
    windowHours: Number(process.env.EMAIL_WINDOW_HOURS ?? 6),
  },
  // Where reports of content and people are sent, by email and/or Telegram. Without either they are only
  // saved (the reports table).
  reportsEmail: process.env.REPORTS_EMAIL ?? '',
  reportsTelegram:
    process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID
      ? { botToken: process.env.TELEGRAM_BOT_TOKEN, chatId: process.env.TELEGRAM_CHAT_ID }
      : null,
  secretsKey: process.env.SECRETS_KEY ?? (process.env.NODE_ENV === 'production' ? '' : 'dev-only-insecure-secrets-key'),
  // Images pasted/uploaded into descriptions and comments (TAS-2). No env var: the limit is a product
  // decision, not a deployment one, and mirrored client-side so a rejection is immediate.
  images: {
    maxBytes: IMAGE_MAX_BYTES,
    allowedMimeTypes: ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const,
    // Fastify's own request-body cutoff for a base64 image upload — shared by the images route's JSON
    // path and the MCP upload_image tool (both send the same base64-in-JSON shape). domain.uploadImage
    // enforces the real maxBytes limit after decoding, with a clean 400; this only needs to comfortably
    // clear a realistically-oversized upload (a user's photo that's a few MB over the cap) so it reaches
    // that check instead of tripping Fastify's blunt cutoff, which — mid-upload, behind a proxy — surfaces
    // as a bare 502 instead of a readable error. 2x the base64'd max size leaves ample room for that
    // while still bounding worst-case body size.
    maxRequestBytes: Math.ceil((IMAGE_MAX_BYTES * 4) / 3) * 2,
  },
};
if (!config.secretsKey) throw new Error('SECRETS_KEY is required in production');
