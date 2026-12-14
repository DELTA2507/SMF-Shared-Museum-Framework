import type { APIRoute } from "astro";
import { apiErrorResponse, configurationErrorResponse } from "../../../../lib/api-errors";
import { jsonResponse, verifySameOrigin } from "../../../../lib/api-security";
import { getServerConfig } from "../../../../lib/server-config";
import {
  clearUserSession,
  readDeviceState,
  writeDeviceState,
  type DeviceState,
} from "../../../../lib/sealed-cookie";

export const prerender = false;

type DeviceResponse = {
  device_code: string;
  user_code: string;
  verification_uri: string;
  expires_in: number;
  interval?: number;
};

export const POST: APIRoute = async ({ request, cookies }) => {
  try {
    const originError = verifySameOrigin(request);
    if (originError) return originError;
    const config = getServerConfig();
    const activeState = readDeviceState(cookies);
    if (activeState) {
      return jsonResponse({
        userCode: activeState.userCode,
        verificationUri: "https://github.com/login/device",
        expiresAt: activeState.expiresAt,
        intervalSeconds: activeState.intervalSeconds,
      });
    }

    const response = await fetch("https://github.com/login/device/code", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ client_id: config.clientId }),
      signal: AbortSignal.timeout(12000),
    });
    const body = await response.json().catch(() => undefined) as DeviceResponse | undefined;
    if (!response.ok || !body?.device_code || !body.user_code || !body.expires_in) {
      return jsonResponse({ error: "device_flow_unavailable", message: "GitHub could not start device authorization." }, 502);
    }

    const now = Date.now();
    const state: DeviceState = {
      deviceCode: body.device_code,
      userCode: body.user_code,
      intervalSeconds: Math.max(5, body.interval ?? 5),
      nextPollAt: now + Math.max(5, body.interval ?? 5) * 1000,
      expiresAt: now + Math.min(body.expires_in, 900) * 1000,
    };
    clearUserSession(cookies);
    writeDeviceState(cookies, state);
    return jsonResponse({
      userCode: body.user_code,
      verificationUri: "https://github.com/login/device",
      expiresAt: state.expiresAt,
      intervalSeconds: state.intervalSeconds,
    });
  } catch {
    try {
      getServerConfig();
    } catch {
      return configurationErrorResponse();
    }
    return apiErrorResponse(new Error("Could not start GitHub device flow."));
  }
};
