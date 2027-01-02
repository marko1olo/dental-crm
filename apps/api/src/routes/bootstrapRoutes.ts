import {
	bootstrapResponseSchema,
	clinicModeSchema,
	type ClinicMode,
} from "@dental/shared";
import { and, asc, eq, inArray } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { defineTenantQuery } from "../core/routeFactories.js";
import {
	clinics,
	clinicSettingsV2,
	organizations,
	userOnboardingProgress,
	users,
	workstationProfiles,
} from "../db/schema.js";
import { toPlainRecord } from "../lib/safeHttpJson.js";
import {
	permissionsForRole,
	staffAuthorityFlags,
} from "../security/permissions.js";
import { getStaticCatalogVersions } from "../services/catalogs/staticCatalogRegistry.js";
import { DEFAULT_CLINIC_TIME_ZONE } from "../services/reports/managerReports/timezone.js";

const bootstrapQuerySchema = z
	.object({
		clinicId: z.string().uuid().optional(),
		deviceFingerprint: z.string().trim().min(1).max(200).optional(),
	})
	.strict();

const BOOTSTRAP_SETTINGS_KEYS = [
	"finance.cashbox.simplified_walkin_without_inn",
	"finance.cashbox.enable_family_wallet",
	"integrations.booking.online_booking_enabled",
	"integrations.gov.egisz_enabled",
	"integrations.telephony.provider",
] as const;

function resolveClinicModeValue(raw: unknown): ClinicMode {
	const parsed = clinicModeSchema.safeParse(raw);
	return parsed.success ? parsed.data : "solo_doctor";
}

function readBooleanSetting(
	map: Map<string, unknown>,
	key: string,
	fallback: boolean,
): boolean {
	const val = map.get(key);
	return typeof val === "boolean" ? val : fallback;
}

function computeEffectiveStaffPermissions(
	role: string | null,
	overrides: { allow: string[]; deny: string[] } | null | undefined,
): string[] {
	const base = new Set<string>(permissionsForRole(role));
	if (overrides) {
		for (const item of overrides.allow) {
			if (typeof item === "string" && item.trim()) {
				base.add(item.trim());
			}
		}
		for (const item of overrides.deny) {
			base.delete(item);
		}
	}
	return [...base];
}

export function registerBootstrapRoutes(app: FastifyInstance): void {
	defineTenantQuery(app, {
		method: "GET",
		path: "/api/bootstrap",
		permission: {
			anyOf: [
				"schedule.read",
				"patients.read",
				"clinical.read",
				"settings.read",
				"finance.read",
				"workstation.read",
			],
		},
		authOptions: {
			allowClinicTokenWithoutStaff: true,
		},
		querySchema: bootstrapQuerySchema,
		handler: async ({ tx, principal, organizationId, query, reply }) => {
			const [org] = await tx
				.select({
					id: organizations.id,
					name: organizations.name,
					inn: organizations.inn,
					clinicMode: organizations.clinicMode,
					workspaceFeatureFlags: organizations.workspaceFeatureFlags,
				})
				.from(organizations)
				.where(eq(organizations.id, organizationId))
				.limit(1);

			if (!org) {
				reply.code(404);
				return {
					ok: false,
					error: "OrganizationNotFound",
					message: "Организация не найдена.",
				};
			}

			const clinicRows = await tx
				.select({
					id: clinics.id,
					name: clinics.name,
					timezone: clinics.timezone,
					portalAccentHex: clinics.portalAccentHex,
					brandLogoUrl: clinics.brandLogoUrl,
				})
				.from(clinics)
				.where(eq(clinics.organizationId, organizationId))
				.orderBy(asc(clinics.createdAt), asc(clinics.id));

			let activeClinic = clinicRows[0] ?? null;
			if (query.clinicId) {
				const foundClinic = clinicRows.find((c) => c.id === query.clinicId);
				if (!foundClinic) {
					reply.code(404);
					return {
						ok: false,
						error: "ClinicNotFound",
						message: "Указанный филиал клиники не найден.",
					};
				}
				activeClinic = foundClinic;
			}

			const staffRow = principal.userId
				? await tx
						.select({
							id: users.id,
							fullName: users.fullName,
							role: users.role,
							permissionOverridesJson: users.permissionOverridesJson,
						})
						.from(users)
						.where(
							and(
								eq(users.organizationId, organizationId),
								eq(users.id, principal.userId),
							),
						)
						.limit(1)
				: [];
			const progressRows = principal.userId
				? await tx
						.select({
							status: userOnboardingProgress.status,
							trainingSandboxPatientId:
								userOnboardingProgress.trainingSandboxPatientId,
							trainingSandboxExpiresAt:
								userOnboardingProgress.trainingSandboxExpiresAt,
						})
						.from(userOnboardingProgress)
						.where(
							and(
								eq(userOnboardingProgress.organizationId, organizationId),
								eq(userOnboardingProgress.userId, principal.userId),
							),
						)
						.limit(1)
				: [];
			const settingRows = await tx
				.select({
					scopeType: clinicSettingsV2.scopeType,
					scopeId: clinicSettingsV2.scopeId,
					settingKey: clinicSettingsV2.settingKey,
					valueJson: clinicSettingsV2.valueJson,
				})
				.from(clinicSettingsV2)
				.where(
					and(
						eq(clinicSettingsV2.organizationId, organizationId),
						inArray(clinicSettingsV2.settingKey, [...BOOTSTRAP_SETTINGS_KEYS]),
					),
				)
				.orderBy(asc(clinicSettingsV2.updatedAt), asc(clinicSettingsV2.id));
			const workstationRows = query.deviceFingerprint
				? await tx
						.select({
							id: workstationProfiles.id,
							displayName: workstationProfiles.displayName,
							platform: workstationProfiles.platform,
							hardwareTier: workstationProfiles.hardwareTier,
							lowSpecOverride: workstationProfiles.lowSpecOverride,
						})
						.from(workstationProfiles)
						.where(
							and(
								eq(workstationProfiles.organizationId, organizationId),
								eq(
									workstationProfiles.deviceFingerprint,
									query.deviceFingerprint,
								),
							),
						)
						.limit(1)
				: [];

			const orgFlags = toPlainRecord(org.workspaceFeatureFlags);
			const clinicMode = resolveClinicModeValue(org.clinicMode);
			const isSoloDoctor = clinicMode === "solo_doctor";
			const onboardingCompleted = Boolean(orgFlags.onboardingCompleted);
			const workstationRow = workstationRows[0] ?? null;

			const settingMap = new Map<string, unknown>();
			const scopeOrder = ["org", "branch", "workstation", "user"] as const;
			for (const scope of scopeOrder) {
				for (const row of settingRows) {
					if (row.scopeType !== scope) continue;
					if (scope === "org" && row.scopeId !== organizationId) {
						continue;
					}
					if (
						scope === "branch" &&
						(!activeClinic || row.scopeId !== activeClinic.id)
					) {
						continue;
					}
					if (
						scope === "workstation" &&
						(!workstationRow || row.scopeId !== workstationRow.id)
					) {
						continue;
					}
					if (scope === "user") {
						if (!principal.userId || row.scopeId !== principal.userId) {
							continue;
						}
					}
					settingMap.set(row.settingKey, row.valueJson);
				}
			}

			const userRecord = staffRow[0] ?? null;
			const resolvedRole = userRecord?.role ?? principal.role ?? null;
			const effectivePermissions = computeEffectiveStaffPermissions(
				resolvedRole,
				userRecord?.permissionOverridesJson,
			);
			const authorityFlags = staffAuthorityFlags(resolvedRole, isSoloDoctor);

			const progressRecord = progressRows[0] ?? null;
			const nowMs = Date.now();
			const trainingSandboxActive = Boolean(
				progressRecord?.trainingSandboxPatientId &&
					(!progressRecord.trainingSandboxExpiresAt ||
						progressRecord.trainingSandboxExpiresAt.getTime() > nowMs),
			);

			const simplifiedWalkin = readBooleanSetting(
				settingMap,
				"finance.cashbox.simplified_walkin_without_inn",
				true,
			);
			const telephonyProvider = settingMap.get("integrations.telephony.provider");
			const logoFromFlags =
				typeof orgFlags.logoUrl === "string" && orgFlags.logoUrl.trim()
					? orgFlags.logoUrl.trim()
					: null;
			const accentFromClinic =
				activeClinic?.portalAccentHex && activeClinic.portalAccentHex.trim()
					? activeClinic.portalAccentHex.trim()
					: null;

			reply.header("Cache-Control", "private, no-store");

			return bootstrapResponseSchema.parse({
				ok: true,
				organization: {
					id: org.id,
					name: activeClinic?.name || org.name,
					legalName: org.name,
					inn: principal.authMode === "clinic_token" ? null : (org.inn ?? null),
					clinicMode,
					onboardingCompleted,
					timezone: activeClinic?.timezone || DEFAULT_CLINIC_TIME_ZONE,
					activeClinicId: activeClinic?.id ?? null,
					activeClinicName: activeClinic?.name || org.name,
				},
				branding: {
					clinicDisplayName: activeClinic?.name || org.name,
					portalAccentHex: accentFromClinic,
					brandLogoUrl: activeClinic?.brandLogoUrl ?? logoFromFlags,
				},
				capabilities: {
					isSoloDoctor,
					multiChair:
						clinicMode !== "one_chair" &&
						(Boolean(orgFlags.hasMultipleChairs) || clinicRows.length > 1),
					multiBranch:
						clinicMode === "network_clinic" || clinicRows.length > 1,
					hasMultiBranchNetwork: clinicRows.length > 1,
					hasAssistants: !isSoloDoctor,
					hasCurators:
						!isSoloDoctor &&
						(clinicMode === "small_clinic" || clinicMode === "network_clinic"),
					hasPayroll: !isSoloDoctor,
					hasPnl: !isSoloDoctor && effectivePermissions.includes("analytics.pnl"),
					requireInnForWalkin: !simplifiedWalkin,
					egiszEnabled: readBooleanSetting(
						settingMap,
						"integrations.gov.egisz_enabled",
						Boolean(orgFlags.egiszEnabled),
					),
					onlineBookingEnabled: readBooleanSetting(
						settingMap,
						"integrations.booking.online_booking_enabled",
						true,
					),
					telephonyEnabled:
						!isSoloDoctor &&
						typeof telephonyProvider === "string" &&
						telephonyProvider !== "none",
					familyWalletEnabled: readBooleanSetting(
						settingMap,
						"finance.cashbox.enable_family_wallet",
						true,
					),
				},
				staff: {
					userId: userRecord?.id ?? principal.userId ?? null,
					fullName: userRecord?.fullName ?? null,
					role: resolvedRole,
					permissions: effectivePermissions,
					authorityFlags,
				},
				onboarding: {
					completed: onboardingCompleted,
					myProgressStatus: progressRecord?.status ?? null,
					trainingSandboxActive,
				},
				workstation: workstationRow
					? {
							id: workstationRow.id,
							displayName: workstationRow.displayName,
							platform: workstationRow.platform,
							hardwareTier: workstationRow.hardwareTier,
							lowSpecOverride: workstationRow.lowSpecOverride,
						}
					: null,
				catalogVersions: getStaticCatalogVersions(),
				serverTimeIso: new Date(nowMs).toISOString(),
			});
		},
	});
}
