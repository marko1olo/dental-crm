import {
  buildPublicBookingPayload,
  classifyQueueResponse,
  SAFE_PATH_SEGMENT_REGEX,
} from "./utils.js";

const RETRY_AFTER_SECONDS = "30";

function relayHealthIndicatesOnline(health) {
  if (!health || typeof health !== "object") return false;
  if (health.clinicConnected === true) return true;
  if (health.ok === true && typeof health.activeClinics === "number" && health.activeClinics > 0) {
    return true;
  }
  return false;
}

export function sendRelayUnavailable(reply, message) {
  reply.header("Retry-After", RETRY_AFTER_SECONDS);
  return reply.status(503).send({
    error: "ClinicRelayUnavailable",
    message,
  });
}

export function createRelayClient({ config, fetchImpl, logWarn }) {
  function canUseRelay() {
    return Boolean(
      config.cloudRelayUrl &&
      config.relayClinicId &&
      SAFE_PATH_SEGMENT_REGEX.test(config.relayClinicId) &&
      config.relaySecret &&
      config.relaySecret.length >= 16,
    );
  }

  function buildRelayPortalUrl(targetPath) {
    return `${config.cloudRelayUrl}/portal/${encodeURIComponent(config.relayClinicId)}${targetPath}`;
  }

  async function isClinicOnline() {
    const healthRes = await fetchImpl(`${config.cloudRelayUrl}/health`, {
      signal: AbortSignal.timeout(2000),
    });
    if (!healthRes.ok) {
      return { online: false, statusCode: healthRes.status, reason: "relay_health_unavailable" };
    }
    const health = await healthRes.json();
    if (!relayHealthIndicatesOnline(health)) {
      return { online: false, reason: "clinic_offline" };
    }
    return { online: true };
  }

  async function postBooking(built) {
    const headers = {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${config.relaySecret}`,
      ...(built.idempotencyKey ? { "Idempotency-Key": built.idempotencyKey } : {}),
    };
    return fetchImpl(buildRelayPortalUrl(config.bookingIntakePath), {
      method: "POST",
      headers,
      body: JSON.stringify(built.payload),
      signal: AbortSignal.timeout(6000),
    });
  }

  async function forwardBookingToClinic(bookingRecord) {
    if (!canUseRelay() || !config.bookingIntakePath) {
      return { outcome: "unconfigured", reason: "relay_not_configured" };
    }
    const built = buildPublicBookingPayload(bookingRecord, {
      clinicOrgId: config.clinicOrgId,
      timezone: config.clinicInfo.timezone,
    });
    if (!built.ok) {
      return { outcome: "unconfigured", reason: built.reason };
    }
    const online = await isClinicOnline();
    if (!online.online) {
      return { outcome: "retry", statusCode: online.statusCode, reason: online.reason };
    }
    const res = await postBooking(built);
    return { outcome: classifyQueueResponse(res.status), statusCode: res.status };
  }

  async function proxyJsonViaRelay({ pathSuffix, method, authHeader, body, unavailableMessage, reply }) {
    if (!canUseRelay() || !pathSuffix) {
      return sendRelayUnavailable(reply, unavailableMessage);
    }
    try {
      const headers = {
        ...(authHeader ? { "Authorization": authHeader } : { "Authorization": `Bearer ${config.relaySecret}` }),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      };
      const upstreamRes = await fetchImpl(buildRelayPortalUrl(pathSuffix), {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
        signal: AbortSignal.timeout(5000),
      });
      if (upstreamRes.status >= 500) {
        logWarn(`[BookingServer:Relay] Upstream ${method} ${pathSuffix} returned ${upstreamRes.status}`);
        return sendRelayUnavailable(reply, unavailableMessage);
      }
      const rawText = await upstreamRes.text();
      let parsed = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          return sendRelayUnavailable(reply, unavailableMessage);
        }
      }
      return reply.status(upstreamRes.status).send(parsed ?? { status: upstreamRes.status });
    } catch (err) {
      logWarn(`[BookingServer:Relay] Upstream ${method} ${pathSuffix} failed:`, err);
      return sendRelayUnavailable(reply, unavailableMessage);
    }
  }

  return {
    canUseRelay,
    isClinicOnline,
    postBooking,
    forwardBookingToClinic,
    proxyJsonViaRelay,
  };
}
