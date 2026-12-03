import type { ConnectionTestResult } from "@dental/shared";
import { and, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineStreamRoute, defineTenantQuery } from "../../core/routeFactories.js";
import { clinicEncryptedSecrets, clinicSettingsV2 } from "../../db/schema/settingsV2.js";
import { resolveOperationalVaultSecret } from "../../services/settings/clinicSecretVaultService.js";
import {
	runBackupStorageTester,
	runCloudRelayTester,
	runKktTester,
	runPrinterTester,
	runRadiologyBridgeTester,
} from "./testers/hardwareAndStorageTesters.js";
import {
	runAcquiringTester,
	runAiVoiceTester,
	runDadataTester,
	runMessengersTester,
	runTelephonyTester,
} from "./testers/networkIntegrationTesters.js";
import {
	resolveTesterDescriptor,
	TESTER_DESCRIPTORS,
	type CanonicalTesterTarget,
	type TesterCandidateOverrides,
	type TesterExecutionContext,
} from "./testers/testerUtils.js";

const targetParamsSchema = z
	.object({
		target: z.string().trim().min(1).max(64),
	})
	.strict();

const testerOverrideBodySchema = z
	.object({
		host: z.string().trim().max(160).optional(),
		port: z.number().int().min(1).max(65535).optional(),
		endpointUrl: z.string().trim().max(500).optional(),
		path: z.string().trim().max(500).optional(),
		provider: z.string().trim().max(64).optional(),
		transport: z.string().trim().max(32).optional(),
		apiKey: z.string().max(500).optional(),
		channel: z.string().trim().max(32).optional(),
		deviceName: z.string().trim().max(200).optional(),
	})
	.strict()
	.optional();

const RELEVANT_SETTING_KEYS = [
	"hardware.kkt.driver_vendor",
	"hardware.kkt.connection_transport",
	"hardware.kkt.endpoint_address",
	"hardware.printer.a4_device_name",
	"hardware.imaging.rvg_hot_folder_path",
	"integrations.sms.provider",
	"integrations.telephony.provider",
	"ai.privacy.compliance_mode",
	"ai.llm.provider",
	"ai.voice.stt_provider",
	"data.backup.local_vault_directory",
	"data.backup.cloud_target",
	"data.backup.s3_endpoint_url",
	"system.it.cloud_relay_enabled",
] as const;

export interface ConnectionTestersRouteDeps {
	readonly fetchFn?: typeof fetch | undefined;
}

async function executeTargetTester(
	canonical: CanonicalTesterTarget,
	ctx: TesterExecutionContext,
): Promise<ConnectionTestResult> {
	switch (canonical) {
		case "kkt":
			return runKktTester(ctx);
		case "printer":
			return runPrinterTester(ctx);
		case "radiology_bridge":
			return runRadiologyBridgeTester(ctx);
		case "messengers":
			return runMessengersTester(ctx);
		case "telephony":
			return runTelephonyTester(ctx);
		case "acquiring":
			return runAcquiringTester(ctx);
		case "ai_voice":
			return runAiVoiceTester(ctx);
		case "dadata":
			return runDadataTester(ctx);
		case "backup_storage":
			return runBackupStorageTester(ctx);
		case "cloud_relay":
			return runCloudRelayTester(ctx);
	}
}

export function createConnectionTestersRoutes(
	deps: ConnectionTestersRouteDeps = {},
): (app: FastifyInstance) => void {
	const fetchFn = deps.fetchFn ?? globalThis.fetch;

	return function registerRoutes(app: FastifyInstance): void {
		defineTenantQuery(app, {
			method: "GET",
			path: "/api/settings/v2/test-connection",
			permission: {
				anyOf: ["settings.read", "workstation.read", "system.it_admin"],
			},
			authOptions: {
				allowClinicTokenWithoutStaff: true,
				allowAdminSecretBypass: true,
			},
			handler: async ({ tx, organizationId }) => {
				const secretStatusRows = await tx
					.select({
						secretKey: clinicEncryptedSecrets.secretKey,
						lastVerifiedAt: clinicEncryptedSecrets.lastVerifiedAt,
						lastVerifyOk: clinicEncryptedSecrets.lastVerifyOk,
						lastVerifyMessage: clinicEncryptedSecrets.lastVerifyMessage,
					})
					.from(clinicEncryptedSecrets)
					.where(eq(clinicEncryptedSecrets.organizationId, organizationId));

				const statusByKey = new Map(
					secretStatusRows.map((row) => [row.secretKey, row] as const),
				);

				const targets = TESTER_DESCRIPTORS.map((desc) => {
					const matchedStatuses = desc.secretKeys
						.map((key) => statusByKey.get(key))
						.filter((row): row is NonNullable<typeof row> => Boolean(row));
					const latestVerified = matchedStatuses
						.filter((row) => row.lastVerifiedAt !== null)
						.sort(
							(a, b) =>
								(b.lastVerifiedAt?.getTime() ?? 0) -
								(a.lastVerifiedAt?.getTime() ?? 0),
						)[0];

					return {
						target: desc.target,
						titleRu: desc.titleRu,
						aliases: desc.aliases,
						hasStoredSecrets: matchedStatuses.length > 0,
						lastVerifiedAt: latestVerified?.lastVerifiedAt
							? latestVerified.lastVerifiedAt.toISOString()
							: null,
						lastVerifyOk: latestVerified?.lastVerifyOk ?? null,
						lastVerifyMessage: latestVerified?.lastVerifyMessage ?? null,
					};
				});

				return { ok: true, targets };
			},
		});

		defineStreamRoute(app, {
			method: "POST",
			path: "/api/settings/v2/test-connection/:target",
			permission: {
				anyOf: ["settings.write", "workstation.write", "system.it_admin"],
			},
			authOptions: {
				allowClinicTokenWithoutStaff: true,
				allowAdminSecretBypass: true,
			},
			handler: async ({
				organizationId,
				runReadTx,
				runWriteTx,
				request,
				reply,
			}) => {
				if (!organizationId) {
					return reply.code(401).send({
						ok: false,
						error: "AuthRequired",
						message: "Требуется авторизация клиники.",
					});
				}

				const parsedParams = targetParamsSchema.safeParse(request.params ?? {});
				if (!parsedParams.success) {
					return reply.code(400).send({
						ok: false,
						error: "ValidationError",
						message: "Некорректный идентификатор проверяемой интеграции.",
					});
				}

				const descriptor = resolveTesterDescriptor(parsedParams.data.target);
				if (!descriptor) {
					return reply.code(404).send({
						ok: false,
						error: "UnknownTesterTarget",
						message: `Тестер подключения «${parsedParams.data.target}» не зарегистрирован.`,
						availableTargets: TESTER_DESCRIPTORS.map((d) => d.target),
					});
				}

				const rawBody =
					typeof request.body === "object" &&
					request.body !== null &&
					!Array.isArray(request.body) &&
					Object.keys(request.body).length > 0
						? request.body
						: undefined;
				const parsedBody = testerOverrideBodySchema.safeParse(rawBody);
				if (!parsedBody.success) {
					return reply.code(400).send({
						ok: false,
						error: "ValidationError",
						message: "Некорректные параметры проверки подключения.",
						issues: parsedBody.error.issues,
					});
				}
				const overrides: TesterCandidateOverrides = parsedBody.data ?? {};

				// 1. Short READ ONLY TX: resolve settings & vault secrets before external I/O
				const { settingsMap, secretsMap } = await runReadTx(async (tx) => {
					const sRows = await tx
						.select({
							scopeType: clinicSettingsV2.scopeType,
							settingKey: clinicSettingsV2.settingKey,
							valueJson: clinicSettingsV2.valueJson,
						})
						.from(clinicSettingsV2)
						.where(
							and(
								eq(clinicSettingsV2.organizationId, organizationId),
								inArray(clinicSettingsV2.settingKey, [...RELEVANT_SETTING_KEYS]),
							),
						);

					const sMap = new Map<string, unknown>();
					for (const scope of ["org", "branch", "workstation", "user"] as const) {
						for (const row of sRows) {
							if (row.scopeType === scope) {
								sMap.set(row.settingKey, row.valueJson);
							}
						}
					}

					const secMap = new Map<string, string>();
					for (const key of descriptor.secretKeys) {
						const resolved = await resolveOperationalVaultSecret(
							organizationId,
							key,
							{ tx },
						);
						if (resolved?.plaintext) {
							secMap.set(key, resolved.plaintext);
						}
					}

					return { settingsMap: sMap, secretsMap: secMap };
				});

				// 2. External I/O strictly OUTSIDE open PG transactions (AbortSignal.timeout(5000))
				const result = await executeTargetTester(descriptor.target, {
					organizationId,
					canonicalTarget: descriptor.target,
					rawTarget: parsedParams.data.target,
					settings: settingsMap,
					secrets: secretsMap,
					overrides,
					fetchFn,
				});

				// 3. Short WRITE TX: stamp lastVerifiedAt on vault secrets for this target if stored
				if (descriptor.secretKeys.length > 0) {
					await runWriteTx(async (tx) => {
						await tx
							.update(clinicEncryptedSecrets)
							.set({
								lastVerifiedAt: new Date(result.checkedAt),
								lastVerifyOk: result.ok,
								lastVerifyMessage: result.summaryRu.slice(0, 300),
								updatedAt: new Date(),
							})
							.where(
								and(
									eq(clinicEncryptedSecrets.organizationId, organizationId),
									inArray(
										clinicEncryptedSecrets.secretKey,
										[...descriptor.secretKeys],
									),
								),
							);
					});
				}

				return reply.code(200).send(result);
			},
		});
	};
}

export const registerConnectionTestersRoutes = createConnectionTestersRoutes();
