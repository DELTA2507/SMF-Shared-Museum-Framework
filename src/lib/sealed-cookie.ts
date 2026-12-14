import { createHash } from "node:crypto";
import type { AstroCookies } from "astro";
import { getServerConfig } from "./server-config";
import { sealPayload, unsealPayload } from "./sealed-payload";

const DEVICE_COOKIE = "sadf_device";
const SESSION_COOKIE = "sadf_session";

export type DeviceState = {
  deviceCode: string;
  userCode: string;
  intervalSeconds: number;
  nextPollAt: number;
  expiresAt: number;
};

export type UserSession = {
  accessToken: string;
  user: { id: number; login: string; name: string | null };
  repository: {
    id: number;
    fullName: string;
    defaultBranch: string;
    installationId: number;
  };
  expiresAt: number;
};

function encryptionKey(): Buffer {
  return createHash("sha256").update(getServerConfig().sessionSecret).digest();
}

export function seal(value: unknown): string {
  return sealPayload(value, encryptionKey());
}

export function unseal<T>(value: string | undefined): T | undefined {
  return unsealPayload<T>(value, encryptionKey());
}

function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    secure: import.meta.env?.PROD ?? false,
    sameSite: "strict" as const,
    path: "/",
    maxAge: Math.max(0, Math.floor(maxAge)),
  };
}

export function readDeviceState(cookies: AstroCookies): DeviceState | undefined {
  const state = unseal<DeviceState>(cookies.get(DEVICE_COOKIE)?.value);
  if (!state || state.expiresAt <= Date.now()) {
    cookies.delete(DEVICE_COOKIE, { path: "/" });
    return undefined;
  }
  return state;
}

export function writeDeviceState(cookies: AstroCookies, state: DeviceState): void {
  cookies.set(DEVICE_COOKIE, seal(state), cookieOptions((state.expiresAt - Date.now()) / 1000));
}

export function clearDeviceState(cookies: AstroCookies): void {
  cookies.delete(DEVICE_COOKIE, { path: "/" });
}

export function readUserSession(cookies: AstroCookies): UserSession | undefined {
  const session = unseal<UserSession>(cookies.get(SESSION_COOKIE)?.value);
  if (!session || session.expiresAt <= Date.now()) {
    cookies.delete(SESSION_COOKIE, { path: "/" });
    return undefined;
  }
  return session;
}

export function writeUserSession(cookies: AstroCookies, session: UserSession): void {
  cookies.set(SESSION_COOKIE, seal(session), cookieOptions((session.expiresAt - Date.now()) / 1000));
}

export function clearUserSession(cookies: AstroCookies): void {
  cookies.delete(SESSION_COOKIE, { path: "/" });
}
