/**
 * publicGapOfferRoutes.ts — Публичный 2-шаговый аукцион освободившихся окон `/api/g/:shortCode`.
 *
 * Безопасность и 152-ФЗ:
 * - `GET /api/g/:shortCode` — строго READ ONLY через `public_route_index` (`gap_offer_claim`),
 *   возвращает чистую HTML-карточку < 5 КБ без диагнозов и без ПДн-справочников;
 *   внутри `<form method="POST">` передаётся HMAC CSRF-nonce.
 * - `POST /api/g/:shortCode/claim` — race-safe захват слота через `claimWaitlistSlotOffer`.
 */

import { escapeHtml, gapOfferClaimRequestSchema } from "@dental/shared";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { definePublicRoute } from "../core/routeFactories.js";
import { BoundedTtlMap } from "../lib/boundedTtlMap.js";
import {
	isOriginOrHostAllowed,
	parseAllowedPublicOrigins,
	parseHttpOrigin,
	readFirstHeaderValue,
} from "../lib/publicOrigin.js";
import { isTrustProxyEnabled } from "../lib/trustProxy.js";
import {
	claimWaitlistSlotOffer,
	loadGapOfferPreviewByShortCode,
	type AlternativeSlotSuggestion,
} from "../services/revenue/gapFiller/gapFillerClaimService.js";

const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 40;
const rateBuckets = new BoundedTtlMap<string, { count: number; resetAt: number }>({
	maxEntries: 5000,
	ttlMs: RATE_LIMIT_WINDOW_MS,
	touchOnGet: false,
});

function isRateLimited(ip: string, now = Date.now()): boolean {
	const entry = rateBuckets.get(ip);
	if (!entry || entry.resetAt <= now) {
		rateBuckets.set(ip, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
		return false;
	}
	entry.count += 1;
	return entry.count > RATE_LIMIT_MAX_REQUESTS;
}

function renderGapOfferHtml(params: {
	readonly title: string;
	readonly message: string;
	readonly tone: "ok" | "warn" | "error";
	readonly claimForm?:
		| {
				readonly actionPath: string;
				readonly csrfNonce: string;
				readonly buttonLabel: string;
		  }
		| undefined;
	readonly alternativeSlots?: readonly AlternativeSlotSuggestion[] | undefined;
}): string {
	const accent =
		params.tone === "ok"
			? "#0f766e"
			: params.tone === "warn"
				? "#b45309"
				: "#b91c1c";
	const formHtml = params.claimForm
		? `<form method="POST" action="${escapeHtml(params.claimForm.actionPath)}" style="margin-top:20px;">
<input type="hidden" name="nonce" value="${escapeHtml(params.claimForm.csrfNonce)}" />
<button type="submit" style="width:100%;min-height:48px;border:0;border-radius:12px;background:#0f766e;color:#fff;font-size:16px;font-weight:600;cursor:pointer;">${escapeHtml(params.claimForm.buttonLabel)}</button>
</form>`
		: "";
	const altHtml =
		params.alternativeSlots && params.alternativeSlots.length > 0
			? `<ul style="margin:16px 0 0;padding-left:18px;font-size:15px;">${params.alternativeSlots
					.map((s) => `<li>${escapeHtml(s.labelRu)}</li>`)
					.join("")}</ul>`
			: "";

	return `<!doctype html>
<html lang="ru">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<title>${escapeHtml(params.title)}</title>
<style>
body{margin:0;padding:28px 16px;font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a;line-height:1.5}
main{max-width:460px;margin:0 auto;background:#fff;border-radius:16px;padding:24px 20px;box-shadow:0 2px 12px rgba(15,23,42,.08)}
h1{margin:0 0 10px;font-size:20px;color:${accent}}
p{margin:0;font-size:15px}
</style>
</head>
<body><main><h1>${escapeHtml(params.title)}</h1><p>${escapeHtml(params.message)}</p>${formHtml}${altHtml}</main></body>
</html>`;
}

function prefersJson(request: FastifyRequest): boolean {
	const accept = String(request.headers.accept ?? "").toLowerCase();
	const contentType = String(request.headers["content-type"] ?? "").toLowerCase();
	return accept.includes("application/json") || contentType.includes("application/json");
}

function isGapOfferOriginAllowed(request: FastifyRequest): boolean {
	const rawOrigin = readFirstHeaderValue(request.headers.origin);
	if (!rawOrigin) {
		return true;
	}
	const candidateOrigin = parseHttpOrigin(rawOrigin);
	if (!candidateOrigin) {
		return false;
	}
	const trustProxy = isTrustProxyEnabled(process.env, request.log);
	const reqProtoRaw = trustProxy
		? readFirstHeaderValue(request.headers["x-forwarded-proto"])
		: request.protocol;
	const reqProto = reqProtoRaw?.trim().toLowerCase() === "https" ? "https" : "http";
	const reqHost =
		(trustProxy ? readFirstHeaderValue(request.headers["x-forwarded-host"]) : undefined) ??
		readFirstHeaderValue(request.headers.host);
	const reqOrigin = reqHost
		? parseHttpOrigin(`${reqProto}://${reqHost}`, { requireNoPath: true })
		: null;
	const allowlist = parseAllowedPublicOrigins([
		process.env.DENTE_ALLOWED_PUBLIC_ORIGINS,
		process.env.WEB_ORIGIN,
		process.env.DENTE_PUBLIC_ORIGIN,
		process.env.DENTE_PUBLIC_BASE_URL,
		process.env.PUBLIC_APP_ORIGIN,
		process.env.PUBLIC_APP_URL,
		reqOrigin ?? undefined,
	]);
	return isOriginOrHostAllowed(candidateOrigin, allowlist);
}

function readShortCode(request: FastifyRequest): string | null {
	const params = request.params;
	if (!params || typeof params !== "object" || !("shortCode" in params)) return null;
	const raw = params.shortCode;
	if (typeof raw !== "string") return null;
	const clean = raw.trim();
	return /^[A-Za-z0-9_-]{6,32}$/.test(clean) ? clean : null;
}

export async function registerPublicGapOfferRoutes(
	app: FastifyInstance,
): Promise<void> {
	definePublicRoute(app, {
		method: "GET",
		path: "/api/g/:shortCode",
		handler: async ({ request, reply }) => {
			if (isRateLimited(request.ip || "unknown")) {
				return reply
					.code(429)
					.type("text/html; charset=utf-8")
					.send(
						renderGapOfferHtml({
							title: "Слишком много запросов",
							message: "Повторите попытку через минуту.",
							tone: "error",
						}),
					);
			}

			const shortCode = readShortCode(request);
			if (!shortCode) {
				return reply
					.code(404)
					.type("text/html; charset=utf-8")
					.send(
						renderGapOfferHtml({
							title: "Ссылка недействительна",
							message: "Проверьте адрес или обратитесь в регистратуру клиники.",
							tone: "error",
						}),
					);
			}

			const preview = await loadGapOfferPreviewByShortCode(shortCode);
			if (preview.status === "not_found") {
				return reply
					.code(404)
					.type("text/html; charset=utf-8")
					.send(
						renderGapOfferHtml({
							title: "Приглашение неактивно",
							message: "Окно уже занято другим пациентом или срок ссылки истёк.",
							tone: "warn",
						}),
					);
			}

			if (preview.status === "unavailable") {
				return reply
					.code(409)
					.type("text/html; charset=utf-8")
					.send(
						renderGapOfferHtml({
							title: preview.clinicName,
							message: preview.reason,
							tone: "warn",
							alternativeSlots: preview.alternativeSlots,
						}),
					);
			}

			const doctorLabel = preview.doctorName
				? ` к врачу ${preview.doctorName}`
				: "";
			return reply
				.code(200)
				.type("text/html; charset=utf-8")
				.send(
					renderGapOfferHtml({
						title: preview.clinicName,
						message: `Освободилось окно${doctorLabel} на ${preview.slotLabelRu}. Нажмите кнопку ниже, чтобы закрепить время за собой.`,
						tone: "ok",
						claimForm: {
							actionPath: `/api/g/${shortCode}/claim`,
							csrfNonce: preview.csrfNonce,
							buttonLabel: "Занять это время",
						},
					}),
				);
		},
	});

	const handleClaim = async (request: FastifyRequest, reply: FastifyReply) => {
		if (isRateLimited(request.ip || "unknown")) {
			return reply.code(429).send({
				success: false,
				error: "RateLimited",
				message: "Слишком много запросов. Повторите попытку через минуту.",
			});
		}

		const shortCode = readShortCode(request);
		if (!shortCode) {
			return reply.code(404).send({
				success: false,
				error: "InvalidShortCode",
				message: "Некорректная ссылка приглашения.",
			});
		}

		if (!isGapOfferOriginAllowed(request)) {
			return reply.code(403).send({
				success: false,
				error: "OriginForbidden",
				message: "Запрос отклонён проверкой источника.",
			});
		}

		const parsedBody = gapOfferClaimRequestSchema.safeParse(request.body ?? {});
		if (!parsedBody.success) {
			return reply.code(400).send({
				success: false,
				error: "ValidationError",
				message: "Некорректные параметры подтверждения окна.",
			});
		}

		const result = await claimWaitlistSlotOffer({
			shortCode,
			action: parsedBody.data.action,
			csrfNonce: parsedBody.data.nonce,
			requireCsrfNonce: true,
		});

		if (result.outcome === "won") {
			if (prefersJson(request)) {
				return reply.code(200).send({
					success: true,
					outcome: "won",
					appointmentId: result.appointmentId,
					slotLabelRu: result.slotLabelRu,
				});
			}
			return reply
				.code(200)
				.type("text/html; charset=utf-8")
				.send(
					renderGapOfferHtml({
						title: result.clinicName,
						message: `Отлично! Время ${result.slotLabelRu} закреплено за Вами. Ждём на приём.`,
						tone: "ok",
					}),
				);
		}

		if (result.outcome === "lost_race") {
			if (prefersJson(request)) {
				return reply.code(409).send({
					success: false,
					outcome: "lost_race",
					message: result.message,
					alternativeSlots: result.alternativeSlots,
				});
			}
			return reply
				.code(409)
				.type("text/html; charset=utf-8")
				.send(
					renderGapOfferHtml({
						title: result.clinicName,
						message: result.message,
						tone: "warn",
						alternativeSlots: result.alternativeSlots,
					}),
				);
		}

		const statusCode = result.outcome === "invalid_nonce" ? 403 : 409;
		if (prefersJson(request)) {
			return reply.code(statusCode).send({
				success: false,
				outcome: result.outcome,
				message: result.message,
			});
		}
		return reply
			.code(statusCode)
			.type("text/html; charset=utf-8")
			.send(
				renderGapOfferHtml({
					title: "Приглашение",
					message: result.message,
					tone: "warn",
				}),
			);
	};

	definePublicRoute(app, {
		method: "POST",
		path: "/api/g/:shortCode/claim",
		handler: async ({ request, reply }) => handleClaim(request, reply),
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/g/:shortCode",
		handler: async ({ request, reply }) => handleClaim(request, reply),
	});
}
