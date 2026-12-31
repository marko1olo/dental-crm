import {
  buildPublicBookingPayload,
  classifyQueueResponse,
  SAFE_PATH_SEGMENT_REGEX,
} from "./utils.js";

const RETRY_AFTER_SECONDS = "30";

export function relayHealthIndicatesOnline(health, expectedClinicId) {
  if (!health || typeof health !== "object" || health.ok === false) {
    return { online: false, reason: "clinic_offline" };
  }
  const clinicId = typeof expectedClinicId === "string" ? expectedClinicId.trim() : "";
  if (!clinicId) {
    return { online: false, reason: "clinic_id_missing" };
  }
  if (typeof health.clinicConnected === "boolean") {
    if (!health.clinicConnected) {
      return { online: false, reason: "clinic_offline" };
    }
    if (typeof health.clinicId === "string" && health.clinicId.trim().length > 0) {
      return health.clinicId.trim() === clinicId
        ? { online: true }
        : { online: false, reason: "clinic_offline" };
    }
    return { online: true };
  }
  if (Array.isArray(health.connectedClinicIds)) {
    return health.connectedClinicIds.includes(clinicId)
      ? { online: true }
      : { online: false, reason: "clinic_offline" };
  }
  if (Array.isArray(health.clinicIds)) {
    return health.clinicIds.includes(clinicId)
      ? { online: true }
      : { online: false, reason: "clinic_offline" };
  }
  if (health.clinics && typeof health.clinics === "object" && !Array.isArray(health.clinics)) {
    return Object.prototype.hasOwnProperty.call(health.clinics, clinicId) &&
      health.clinics[clinicId] === true
      ? { online: true }
      : { online: false, reason: "clinic_offline" };
  }
  // Fail closed if an older/misconfigured relay returns only aggregate activeClinics
  // without per-clinic status (e.g. omitting clinicConnected for ?clinicId=).
  if (health.ok === true && typeof health.activeClinics === "number") {
    return { online: false, reason: "relay_missing_per_clinic_status" };
  }
  return { online: false, reason: "clinic_offline" };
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
    const clinicId = typeof config.relayClinicId === "string" ? config.relayClinicId.trim() : "";
    if (!clinicId || !SAFE_PATH_SEGMENT_REGEX.test(clinicId)) {
      return { online: false, reason: "clinic_id_missing" };
    }
    const healthRes = await fetchImpl(
      `${config.cloudRelayUrl}/health?clinicId=${encodeURIComponent(clinicId)}`,
      {
        signal: AbortSignal.timeout(2000),
      },
    );
    if (!healthRes.ok) {
      return { online: false, statusCode: healthRes.status, reason: "relay_health_unavailable" };
    }
    let health;
    try {
      health = await healthRes.json();
    } catch (err) {
      logWarn("[BookingServer:Relay] Invalid JSON from relay /health:", err);
      return { online: false, statusCode: healthRes.status, reason: "relay_health_invalid_json" };
    }
    const check = relayHealthIndicatesOnline(health, config.relayClinicId);
    if (!check.online) {
      if (check.reason === "relay_missing_per_clinic_status") {
        logWarn("[BookingServer:Relay] /health omitted per-clinic status for clinicId; failing closed (do not trust global activeClinics).");
      }
      return { online: false, reason: check.reason };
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
