export type ServerConfig = {
  clientId: string;
  repositoryId: string;
  siteOrigin: string;
  sessionSecret: string;
};

const astroServerValues: Record<keyof ImportMetaEnv, string | undefined> = {
  GITHUB_APP_CLIENT_ID: import.meta.env?.GITHUB_APP_CLIENT_ID,
  GITHUB_REPOSITORY_ID: import.meta.env?.GITHUB_REPOSITORY_ID,
  SITE_URL: import.meta.env?.SITE_URL,
  SESSION_SECRET: import.meta.env?.SESSION_SECRET,
};

function serverValue(name: keyof ImportMetaEnv): string | undefined {
  return process.env[name]?.trim() || astroServerValues[name]?.trim();
}

export function getServerConfig(): ServerConfig {
  const clientId = serverValue("GITHUB_APP_CLIENT_ID");
  const repositoryId = serverValue("GITHUB_REPOSITORY_ID");
  const siteUrl = serverValue("SITE_URL");
  const sessionSecret = serverValue("SESSION_SECRET");
  const missing = [
    !clientId && "GITHUB_APP_CLIENT_ID",
    !repositoryId && "GITHUB_REPOSITORY_ID",
    !siteUrl && "SITE_URL",
    !sessionSecret && "SESSION_SECRET",
  ].filter(Boolean);

  if (missing.length > 0) {
    throw new Error(`Missing required server configuration: ${missing.join(", ")}`);
  }
  if (!/^\d+$/.test(repositoryId!)) {
    throw new Error("GITHUB_REPOSITORY_ID must be a numeric GitHub repository ID.");
  }
  const decodedSecret = Buffer.from(sessionSecret!, "base64url");
  if (decodedSecret.byteLength < 32) {
    throw new Error("SESSION_SECRET must encode at least 32 random bytes as base64url.");
  }

  let url: URL;
  try {
    url = new URL(siteUrl!);
  } catch {
    throw new Error("SITE_URL must be an absolute site URL.");
  }
  if (url.origin !== siteUrl!.replace(/\/$/, "")) {
    throw new Error("SITE_URL must contain only the site's origin, without a path.");
  }
  if (import.meta.env?.PROD && url.protocol !== "https:") {
    throw new Error("SITE_URL must use HTTPS in production.");
  }

  return {
    clientId: clientId!,
    repositoryId: repositoryId!,
    siteOrigin: url.origin,
    sessionSecret: sessionSecret!,
  };
}
