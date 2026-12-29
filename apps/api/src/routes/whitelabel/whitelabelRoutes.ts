import { eq, sql } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import {
	buildSmartMobileShortName,
	CLINIC_SLUG_REGEX,
	ClinicMobileAppUpsertInputSchema,
	DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR,
	DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
	formatShortEntityCode,
	PushSubscribeInputSchema,
	PushUnsubscribeInputSchema,
	type ClinicMobileAppConfig,
} from "@dental/shared";
import {
	definePublicRoute,
	defineStreamRoute,
	defineTenantMutation,
	defineTenantQuery,
} from "../../core/routeFactories.js";
import { withTenantReadCtx } from "../../db/rls.js";
import { getPgErrorCode } from "../../db/resilientTransaction.js";
import { resolveSafePublicOrigin } from "../../lib/publicOrigin.js";
import { clinicMobileApps, organizations } from "../../db/schema/index.js";
import { resolvePublicRouteIndex } from "../../security/publicRouteIndex.js";
import { publicApiErrorMessage } from "../../serverModules/lifecycleHooks.js";
import {
	buildClinicGetAppPayload,
	buildClinicWebAppManifest,
	consumeDemoAiCall,
	createEphemeralDemoSession,
	enqueueClinicApkBuild,
	ensureClinicVapidKeysInTx,
	getEphemeralDemoSession,
	persistSlicedIconsToCacheAndDisk,
	purgeClinicIconsForSlug,
	purgeExpiredDemoSessions,
	readOrGenerateClinicIconPng,
	revokePushSubscriptionsForPatient,
	saveClinicApkSigningKeystore,
	sliceClinicAppIcons,
	upsertPushSubscription,
	WhiteLabelDomainError,
	type ClinicIconVariant,
} from "../../services/whitelabel/index.js";
import {
	extractPortalPatient,
	extractPortalPatientFromRawToken,
} from "../portal/portalAuthStore.js";

const ClinicSlugParamsSchema = z.object({
	clinicSlug: z.string().regex(CLINIC_SLUG_REGEX),
}).strict();

const TokenParamsSchema = z.object({
	token: z.string().min(2).max(2048),
}).strict();

const KeystoreUploadBodySchema = z.object({
	keystoreBase64: z.string().min(64).max(512_000),
	keyAlias: z.string().min(1).max(80),
	keyPassword: z.string().min(4).max(128),
}).strict();

const BuildApkBodySchema = z
	.object({
		androidPackageId: z.string().min(3).max(120).optional(),
	})
	.strict()
	.optional();

const DemoSessionCreateBodySchema = z
	.object({
		preset: z.enum(["solo_doctor", "multi_chair_clinic"]).optional(),
		clinicName: z.string().min(2).max(120).optional(),
	})
	.strict()
	.optional();

const DemoSessionParamsSchema = z.object({
	sessionId: z.string().min(8).max(128),
}).strict();

function handleRouteError(err: unknown, reply: FastifyReply) {
	if (err instanceof WhiteLabelDomainError) {
		const isClientError = err.statusCode >= 400 && err.statusCode < 500;
		return reply.code(err.statusCode).send({
			ok: false,
			error: err.code,
			message: isClientError ? err.message : publicApiErrorMessage(err, err.statusCode),
			...(isClientError && err.details ? { details: err.details } : {}),
		});
	}
	throw err;
}

async function handleWhiteLabelMutationError(
	err: unknown,
	reply: FastifyReply,
): Promise<boolean> {
	if (err instanceof WhiteLabelDomainError) {
		const isClientError = err.statusCode >= 400 && err.statusCode < 500;
		await reply.code(err.statusCode).send({
			ok: false,
			error: err.code,
			message: isClientError ? err.message : publicApiErrorMessage(err, err.statusCode),
			...(isClientError && err.details ? { details: err.details } : {}),
		});
		return true;
	}
	return false;
}

function mapRowToConfig(row: typeof clinicMobileApps.$inferSelect): ClinicMobileAppConfig {
	const statusParsed =
		row.apkBuildStatus === "queued" ||
		row.apkBuildStatus === "building" ||
		row.apkBuildStatus === "ready" ||
		row.apkBuildStatus === "failed" ||
		row.apkBuildStatus === "signing_key_missing"
			? row.apkBuildStatus
			: "not_built";

	return {
		id: row.id,
		organizationId: row.organizationId,
		clinicSlug: row.clinicSlug,
		appName: row.appName,
		shortName: row.shortName,
		themeColor: row.themeColor,
		backgroundColor: row.backgroundColor,
		iconSourceStorageKey: row.iconSourceStorageKey,
		iconsGeneratedAt: row.iconsGeneratedAt?.toISOString() ?? null,
		manifestVersion: row.manifestVersion,
		androidPackageId: row.androidPackageId,
		rustoreUrl: row.rustoreUrl,
		apkBuildStatus: statusParsed,
		apkVersionCode: row.apkVersionCode,
		apkVersionName: row.apkVersionName,
		apkArtifactKey: row.apkArtifactKey,
		apkSha256: row.apkSha256,
		apkLastError: row.apkLastError,
		hasSigningKeystore: Boolean(
			row.signingKeystoreEncrypted &&
				row.signingKeyAlias &&
				row.signingKeyPasswordEncrypted,
		),
		vapidPublicKey: row.vapidPublicKey,
		isEnabled: row.isEnabled,
	};
}

async function resolveEnabledClinicMobileAppBySlug(clinicSlug: string): Promise<{
	organizationId: string;
	defaultLocale: string;
	config: ClinicMobileAppConfig;
} | null> {
	const pri = await resolvePublicRouteIndex("clinic_mobile_app_slug", clinicSlug);
	if (pri.status !== "found") return null;

	const resolvedRow = await withTenantReadCtx(pri.organizationId, async (tx) => {
		const [found] = await tx
			.select()
			.from(clinicMobileApps)
			.where(eq(clinicMobileApps.clinicSlug, clinicSlug))
			.limit(1);
		if (!found || !found.isEnabled) return null;
		const [orgRow] = await tx
			.select({ defaultLocale: organizations.defaultLocale })
			.from(organizations)
			.where(eq(organizations.id, pri.organizationId))
			.limit(1);
		return {
			app: found,
			defaultLocale: orgRow?.defaultLocale?.trim() || "ru",
		};
	});

	if (!resolvedRow) {
		return null;
	}
	return {
		organizationId: pri.organizationId,
		defaultLocale: resolvedRow.defaultLocale,
		config: mapRowToConfig(resolvedRow.app),
	};
}

function resolveRequestOrigin(request: FastifyRequest): string {
	const resolved = resolveSafePublicOrigin(request, {
		envKeys: ["DENTE_PUBLIC_ORIGIN", "PUBLIC_APP_ORIGIN", "PUBLIC_APP_URL"],
		logger: request.log,
	});
	if (!resolved) {
		throw new WhiteLabelDomainError(
			500,
			"PUBLIC_ORIGIN_NOT_CONFIGURED",
			"Публичный адрес приложения не настроен. Укажите DENTE_PUBLIC_ORIGIN в настройках сервера.",
		);
	}
	return resolved;
}

async function serveClinicIconRoute(
	app: FastifyInstance,
	suffix: string,
	variant: ClinicIconVariant,
) {
	definePublicRoute(app, {
		method: "GET",
		path: `/api/portal/:clinicSlug/${suffix}`,
		reason: "Публичная иконка PWA-приложения клиники (без ПДн)",
		paramsSchema: ClinicSlugParamsSchema,
		handler: async ({ params, reply }) => {
			try {
				const resolved = await resolveEnabledClinicMobileAppBySlug(params.clinicSlug);
				if (!resolved) {
					return reply.code(404).send({ ok: false, error: "CLINIC_APP_NOT_FOUND" });
				}
				const png = await readOrGenerateClinicIconPng({
					clinicSlug: resolved.config.clinicSlug,
					variant,
					shortName: resolved.config.shortName,
					themeColor: resolved.config.themeColor,
					backgroundColor: resolved.config.backgroundColor,
				});
				return reply
					.header("Content-Type", "image/png")
					.header("Cache-Control", "public, max-age=86400")
					.send(png);
			} catch (err) {
				return handleRouteError(err, reply);
			}
		},
	});
}

export async function registerWhiteLabelRoutes(app: FastifyInstance): Promise<void> {
	// 1. Dynamic per-clinic Web App Manifest (Public, 0 PHI, PRI lookup)
	definePublicRoute(app, {
		method: "GET",
		path: "/api/portal/:clinicSlug/manifest.webmanifest",
		reason: "Публичный Web App Manifest кабинета пациента клиники (без ПДн)",
		paramsSchema: ClinicSlugParamsSchema,
		handler: async ({ params, request, reply }) => {
			const resolved = await resolveEnabledClinicMobileAppBySlug(params.clinicSlug);
			if (!resolved) {
				return reply.code(404).send({ ok: false, error: "CLINIC_APP_NOT_FOUND" });
			}
			const built = buildClinicWebAppManifest({
				...resolved.config,
				locale: resolved.defaultLocale,
			});
			const ifNoneMatch = request.headers["if-none-match"];
			if (typeof ifNoneMatch === "string" && ifNoneMatch === built.etag) {
				return reply.code(304).send();
			}
			return reply
				.header("Content-Type", "application/manifest+json; charset=utf-8")
				.header("ETag", built.etag)
				.header("Cache-Control", "public, max-age=300")
				.send(built.jsonString);
		},
	});

	// 2. Sliced PWA/iOS/Android icons (Public, 0 PHI)
	await serveClinicIconRoute(app, "icon-180.png", "icon-180");
	await serveClinicIconRoute(app, "icon-192.png", "icon-192");
	await serveClinicIconRoute(app, "icon-512.png", "icon-512");
	await serveClinicIconRoute(app, "icon-512-maskable.png", "icon-512-maskable");
	await serveClinicIconRoute(app, "favicon-32.png", "favicon-32");

	// 3. Get-App Landing Payload + QR + iOS 16.4+ / RuStore Guide
	definePublicRoute(app, {
		method: "GET",
		path: "/api/portal/:clinicSlug/get-app",
		reason: "Публичная страница установки приложения клиники (PWA / iOS / Android)",
		paramsSchema: ClinicSlugParamsSchema,
		handler: async ({ params, request, reply }) => {
			try {
				const resolved = await resolveEnabledClinicMobileAppBySlug(params.clinicSlug);
				if (!resolved) {
					return reply.code(404).send({ ok: false, error: "CLINIC_APP_NOT_FOUND" });
				}
				const origin = resolveRequestOrigin(request);
				const payload = buildClinicGetAppPayload(resolved.config, origin);
				return reply.send({ ok: true, data: payload });
			} catch (err) {
				return handleRouteError(err, reply);
			}
		},
	});

	// 4. Patient Push Subscription Endpoints (0 PHI, verified Portal JWT, auto-revoked on logout)
	definePublicRoute(app, {
		method: "POST",
		path: "/api/portal/:clinicSlug/push/subscribe",
		reason: "Регистрация WebPush/FCM-подписки авторизованного пациента кабинета",
		paramsSchema: ClinicSlugParamsSchema,
		bodySchema: PushSubscribeInputSchema,
		handler: async ({ params, body, request, reply }) => {
			try {
				const auth = await extractPortalPatient(request);
				if (!auth) {
					return reply.code(401).send({
						ok: false,
						error: "PORTAL_AUTH_REQUIRED",
						message: "Требуется авторизация в кабинете пациента.",
					});
				}
				const resolved = await resolveEnabledClinicMobileAppBySlug(params.clinicSlug);
				if (!resolved || resolved.organizationId !== auth.organizationId) {
					return reply.code(404).send({ ok: false, error: "CLINIC_APP_NOT_FOUND" });
				}
				const saved = await upsertPushSubscription({
					organizationId: auth.organizationId,
					subject: { patientId: auth.patientId },
					input: body,
				});
				return reply.code(201).send({ ok: true, data: saved });
			} catch (err) {
				return handleRouteError(err, reply);
			}
		},
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/public/portal/:token/push-subscribe",
		reason: "Регистрация WebPush-подписки по валидному токену кабинета пациента",
		rateLimit: { max: 20, timeWindow: "1 minute" },
		paramsSchema: TokenParamsSchema,
		bodySchema: PushSubscribeInputSchema,
		handler: async ({ params, body, request, reply }) => {
			try {
				let auth = await extractPortalPatient(request);
				if (!auth) {
					auth = await extractPortalPatientFromRawToken(params.token);
				}
				// GOV-P1-8: одноразовые signing_packet токены больше не могут привязывать Push-endpoint к пациенту
				if (!auth) {
					return reply.code(401).send({
						ok: false,
						error: "PORTAL_TOKEN_INVALID",
						message: "Токен доступа пациента недействителен или отозван.",
					});
				}
				const saved = await upsertPushSubscription({
					organizationId: auth.organizationId,
					subject: { patientId: auth.patientId },
					input: body,
				});
				return reply.code(201).send({ ok: true, data: saved });
			} catch (err) {
				return handleRouteError(err, reply);
			}
		},
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/portal/:clinicSlug/push/unsubscribe",
		reason: "Отзыв WebPush-подписки авторизованного пациента",
		paramsSchema: ClinicSlugParamsSchema,
		bodySchema: PushUnsubscribeInputSchema,
		handler: async ({ params, body, request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				return reply.code(401).send({ ok: false, error: "PORTAL_AUTH_REQUIRED" });
			}
			const resolved = await resolveEnabledClinicMobileAppBySlug(params.clinicSlug);
			if (!resolved || resolved.organizationId !== auth.organizationId) {
				return reply.code(404).send({ ok: false, error: "CLINIC_APP_NOT_FOUND" });
			}
			const revokedCount = await revokePushSubscriptionsForPatient({
				organizationId: auth.organizationId,
				patientId: auth.patientId,
				endpoint: body.endpoint,
				reason: "patient_explicit_unsubscribe",
			});
			return reply.send({ ok: true, data: { revokedCount } });
		},
	});

	definePublicRoute(app, {
		method: "DELETE",
		path: "/api/portal/push-subscriptions",
		reason: "Массовый отзыв активных push-подписок пациента при выходе с устройства",
		bodySchema: PushUnsubscribeInputSchema.optional(),
		handler: async ({ body, request, reply }) => {
			const auth = await extractPortalPatient(request);
			if (!auth) {
				return reply.code(401).send({ ok: false, error: "PORTAL_AUTH_REQUIRED" });
			}
			const revokedCount = await revokePushSubscriptionsForPatient({
				organizationId: auth.organizationId,
				patientId: auth.patientId,
				endpoint: body?.endpoint,
				reason: "patient_delete_subscriptions",
			});
			return reply.send({ ok: true, data: { revokedCount } });
		},
	});

	// 5. Ephemeral /demo Sandbox (TTL 2h, 0 PHI export)
	definePublicRoute(app, {
		method: "POST",
		path: "/api/demo/ephemeral-session",
		reason: "Создание временной 2-часовой демо-песочницы без доступа к реальным ПДн",
		rateLimit: { max: 30, timeWindow: "1 minute" },
		bodySchema: DemoSessionCreateBodySchema,
		handler: async ({ body, reply }) => {
			const session = createEphemeralDemoSession({
				preset: body?.preset,
				clinicName: body?.clinicName,
			});
			return reply.code(201).send({ ok: true, data: session });
		},
	});

	definePublicRoute(app, {
		method: "GET",
		path: "/api/demo/ephemeral-session/:sessionId",
		reason: "Проверка активности 2-часовой демо-песочницы",
		rateLimit: { max: 30, timeWindow: "1 minute" },
		paramsSchema: DemoSessionParamsSchema,
		handler: async ({ params, reply }) => {
			const session = getEphemeralDemoSession(params.sessionId);
			if (!session) {
				return reply.code(404).send({
					ok: false,
					error: "DEMO_SESSION_EXPIRED",
					message: "Срок действия демо-сессии (2 часа) истёк.",
				});
			}
			return reply.send({ ok: true, data: session });
		},
	});

	definePublicRoute(app, {
		method: "POST",
		path: "/api/demo/ephemeral-session/:sessionId/ai-quota",
		reason: "Учёт лимита вызовов ассистента внутри демо-песочницы",
		rateLimit: { max: 20, timeWindow: "1 minute" },
		paramsSchema: DemoSessionParamsSchema,
		handler: async ({ params, reply }) => {
			try {
				const updated = consumeDemoAiCall(params.sessionId);
				return reply.send({ ok: true, data: updated });
			} catch (err) {
				return handleRouteError(err, reply);
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/demo/ephemeral-session/cleanup",
		permission: "settings.write",
		authOptions: {
			requireStaffToken: true,
		},
		handler: async ({ reply }) => {
			const summary = purgeExpiredDemoSessions();
			return reply.send({ ok: true, data: summary });
		},
	});

	// 6. Clinic Staff White-Label App Management (Tenant Isolated)
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/mobile-app",
		permission: "settings.read",
		handler: async ({ tx, organizationId }) => {
			const [existing] = await tx
				.select()
				.from(clinicMobileApps)
				.where(eq(clinicMobileApps.organizationId, organizationId))
				.limit(1);

			if (existing) {
				return { ok: true, data: mapRowToConfig(existing) };
			}

			const [org] = await tx
				.select({ name: organizations.name })
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);

			const fallbackSlug = `clinic-${formatShortEntityCode(organizationId, 8)}`.toLowerCase();
			return {
				ok: true,
				data: {
					organizationId,
					clinicSlug: fallbackSlug,
					appName: org?.name?.trim().slice(0, 40) ?? "",
					shortName: buildSmartMobileShortName(org?.name ?? ""),
					themeColor: DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR,
					backgroundColor: DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR,
					manifestVersion: 1,
					apkBuildStatus: "not_built",
					apkVersionCode: 1,
					apkVersionName: "1.0.0",
					hasSigningKeystore: false,
					isEnabled: false,
				},
			};
		},
	});

	defineStreamRoute(app, {
		method: "PUT",
		path: "/api/settings/mobile-app",
		permission: "settings.write",
		bodyLimit: 5 * 1024 * 1024,
		bodySchema: ClinicMobileAppUpsertInputSchema,
		handler: async ({ runReadTx, runWriteTx, organizationId, body, request, reply }) => {
			try {
				const rawBody = request.body;
				const rawBodyRecord =
					rawBody !== null && typeof rawBody === "object" && !Array.isArray(rawBody)
						? rawBody
						: null;
				const hasExplicitThemeColor =
					rawBodyRecord !== null &&
					Object.hasOwn(rawBodyRecord, "themeColor") &&
					Reflect.get(rawBodyRecord, "themeColor") !== undefined;
				const hasExplicitBackgroundColor =
					rawBodyRecord !== null &&
					Object.hasOwn(rawBodyRecord, "backgroundColor") &&
					Reflect.get(rawBodyRecord, "backgroundColor") !== undefined;

				const existingMeta = await runReadTx(async (tx) => {
					const [existing] = await tx
						.select({
							id: clinicMobileApps.id,
							clinicSlug: clinicMobileApps.clinicSlug,
							manifestVersion: clinicMobileApps.manifestVersion,
							themeColor: clinicMobileApps.themeColor,
							backgroundColor: clinicMobileApps.backgroundColor,
						})
						.from(clinicMobileApps)
						.where(eq(clinicMobileApps.organizationId, organizationId))
						.limit(1);
					return existing ?? null;
				});

				const clinicSlug =
					body.clinicSlug ??
					existingMeta?.clinicSlug ??
					`clinic-${formatShortEntityCode(organizationId, 8)}`.toLowerCase();
				const effectiveThemeColor = hasExplicitThemeColor
					? body.themeColor
					: (existingMeta?.themeColor ?? DEFAULT_CLINIC_MOBILE_APP_THEME_COLOR);
				const effectiveBackgroundColor = hasExplicitBackgroundColor
					? body.backgroundColor
					: (existingMeta?.backgroundColor ?? DEFAULT_CLINIC_MOBILE_APP_BACKGROUND_COLOR);

				const sourceBuffer = body.iconSourceBase64
					? Buffer.from(body.iconSourceBase64, "base64")
					: undefined;

				// Sharp icon slicing runs strictly in memory outside PG TX; disk/cache write happens ONLY after DB unique-slug commit.
				const sliced = await sliceClinicAppIcons({
					clinicSlug,
					shortName: body.shortName,
					themeColor: effectiveThemeColor,
					backgroundColor: effectiveBackgroundColor,
					sourceBuffer,
					persistToDisk: false,
				});

				let saved: ClinicMobileAppConfig;
				try {
					saved = await runWriteTx(async (tx) => {
						const now = new Date();
						const [row] = await tx
							.insert(clinicMobileApps)
							.values({
								organizationId,
								clinicSlug,
								appName: body.appName,
								shortName: body.shortName,
								themeColor: effectiveThemeColor,
								backgroundColor: effectiveBackgroundColor,
								iconSourceStorageKey: sliced.storageKeyPrefix,
								iconsGeneratedAt: now,
								manifestVersion: 1,
								androidPackageId: body.androidPackageId ?? null,
								rustoreUrl: body.rustoreUrl ?? null,
								isEnabled: body.isEnabled,
								createdAt: now,
								updatedAt: now,
							})
							.onConflictDoUpdate({
								target: [clinicMobileApps.organizationId],
								set: {
									clinicSlug,
									appName: body.appName,
									shortName: body.shortName,
									...(hasExplicitThemeColor ? { themeColor: effectiveThemeColor } : {}),
									...(hasExplicitBackgroundColor
										? { backgroundColor: effectiveBackgroundColor }
										: {}),
									iconSourceStorageKey: sliced.storageKeyPrefix,
									iconsGeneratedAt: now,
									manifestVersion: sql`${clinicMobileApps.manifestVersion} + 1`,
									androidPackageId: body.androidPackageId ?? null,
									rustoreUrl: body.rustoreUrl ?? null,
									isEnabled: body.isEnabled,
									updatedAt: now,
								},
							})
							.returning();

						if (!row) {
							throw new WhiteLabelDomainError(
								500,
								"MOBILE_APP_SAVE_FAILED",
								"Не удалось сохранить настройки мобильного приложения.",
							);
						}
						await ensureClinicVapidKeysInTx(tx, organizationId);
						const [refreshed] = await tx
							.select()
							.from(clinicMobileApps)
							.where(eq(clinicMobileApps.id, row.id))
							.limit(1);
						return mapRowToConfig(refreshed ?? row);
					});
				} catch (dbErr) {
					if (getPgErrorCode(dbErr) === "23505") {
						throw new WhiteLabelDomainError(
							409,
							"CLINIC_SLUG_TAKEN",
							"Этот адрес (slug) мобильного приложения уже занят другой клиникой.",
						);
					}
					throw dbErr;
				}

				await persistSlicedIconsToCacheAndDisk(clinicSlug, sliced);
				if (existingMeta?.clinicSlug && existingMeta.clinicSlug !== clinicSlug) {
					await purgeClinicIconsForSlug(existingMeta.clinicSlug);
				}

				return reply.send({ ok: true, data: saved });
			} catch (err) {
				return handleRouteError(err, reply);
			}
		},
	});

	defineTenantMutation(app, {
		method: "POST",
		path: "/api/settings/mobile-app/keystore",
		permission: "settings.write",
		idempotency: "optional_header",
		bodySchema: KeystoreUploadBodySchema,
		onHandlerError: handleWhiteLabelMutationError,
		handler: async ({ tx, organizationId, body }) => {
			const result = await saveClinicApkSigningKeystore({
				tx,
				organizationId,
				keystoreBase64: body.keystoreBase64,
				keyAlias: body.keyAlias,
				keyPassword: body.keyPassword,
			});
			return { ok: true, data: result };
		},
	});

	defineStreamRoute(app, {
		method: "POST",
		path: "/api/settings/mobile-app/build-apk",
		permission: "settings.write",
		bodySchema: BuildApkBodySchema,
		handler: async ({ organizationId, body, request, reply }) => {
			try {
				const originUrl = new URL(resolveRequestOrigin(request));
				const result = await enqueueClinicApkBuild({
					organizationId,
					originHost: originUrl.hostname,
					androidPackageIdOverride: body?.androidPackageId,
				});
				return reply.send({ ok: true, data: result });
			} catch (err) {
				return handleRouteError(err, reply);
			}
		},
	});

	defineTenantQuery(app, {
		method: "GET",
		path: "/api/settings/mobile-app/table-tent",
		permission: "settings.read",
		handler: async ({ tx, organizationId, request, reply }) => {
			try {
				const [row] = await tx
					.select()
					.from(clinicMobileApps)
					.where(eq(clinicMobileApps.organizationId, organizationId))
					.limit(1);
				if (!row) {
					return reply.code(404).send({
						ok: false,
						error: "MOBILE_APP_CONFIG_NOT_FOUND",
						message: "Сначала настройте мобильное приложение клиники.",
					});
				}
				const config = mapRowToConfig(row);
				const payload = buildClinicGetAppPayload(config, resolveRequestOrigin(request));
				return { ok: true, data: payload.tableTentPayload };
			} catch (err) {
				return handleRouteError(err, reply);
			}
		},
	});
}
