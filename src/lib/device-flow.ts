import type { DeviceState } from "./sealed-cookie";

export type DeviceTokenResponse = {
  access_token?: string;
  expires_in?: number;
  error?: string;
};

export type DevicePollResult =
  | { kind: "pending"; state: DeviceState }
  | { kind: "expired" }
  | { kind: "denied" }
  | { kind: "authorized"; accessToken: string; expiresIn?: number }
  | { kind: "failed" };

export function interpretDeviceTokenResponse(
  body: DeviceTokenResponse,
  state: DeviceState,
  now = Date.now(),
): DevicePollResult {
  if (body.error === "authorization_pending") {
    const nextState = { ...state, nextPollAt: now + state.intervalSeconds * 1000 };
    return { kind: "pending", state: nextState };
  }
  if (body.error === "slow_down") {
    const intervalSeconds = state.intervalSeconds + 5;
    const nextState = { ...state, intervalSeconds, nextPollAt: now + intervalSeconds * 1000 };
    return { kind: "pending", state: nextState };
  }
  if (body.error === "expired_token") return { kind: "expired" };
  if (body.error === "access_denied") return { kind: "denied" };
  if (body.access_token) return { kind: "authorized", accessToken: body.access_token, expiresIn: body.expires_in };
  return { kind: "failed" };
}

export function pendingPollInterval(
  status: number,
  body: { status?: string; intervalSeconds?: number },
  retryAfter: string | null,
): number | undefined {
  if (body.status !== "pending") return undefined;
  if (Number.isFinite(body.intervalSeconds) && (body.intervalSeconds ?? 0) > 0) return body.intervalSeconds;
  if (status !== 429 || retryAfter === null) return undefined;
  const seconds = Number(retryAfter);
  if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);
  const dateSeconds = (Date.parse(retryAfter) - Date.now()) / 1000;
  return Number.isFinite(dateSeconds) && dateSeconds > 0 ? Math.ceil(dateSeconds) : undefined;
}
