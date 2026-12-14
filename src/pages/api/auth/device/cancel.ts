import type { APIRoute } from "astro";
import { configurationErrorResponse } from "../../../../lib/api-errors";
import { jsonResponse, verifySameOrigin } from "../../../../lib/api-security";
import { getServerConfig } from "../../../../lib/server-config";
import { clearDeviceState } from "../../../../lib/sealed-cookie";

export const prerender = false;

export const POST: APIRoute = ({ request, cookies }) => {
  try {
    const originError = verifySameOrigin(request);
    if (originError) return originError;
    getServerConfig();
    clearDeviceState(cookies);
    return jsonResponse({ cancelled: true });
  } catch {
    return configurationErrorResponse();
  }
};
