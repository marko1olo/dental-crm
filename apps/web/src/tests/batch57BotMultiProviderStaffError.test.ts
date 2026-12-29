import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StaffProfileExtended } from "@dental/shared";
import {
	isKnownStaffProfile,
	mergeExtendedStaffList,
	SettingsStaffTab,
} from "../components/settings/SettingsStaffTab";
import { staffRoleTitle } from "../components/settings/settingsInviteRoles";
import { BotMessagePreviewCard } from "../features/settings-onboarding/sections/integrations/BotMessagePreviewCard";
import { CLINICAL_BOT_PRESETS } from "../features/settings-onboarding/sections/integrations/botPresets";
import { generateBotSourceEntries } from "../features/settings-onboarding/sections/integrations/botZipGenerator";
import {
	parseSavedBotConfigsPayload,
	resolveSavedWhatsappConfig,
	upsertSavedWhatsappProviderConfig,
} from "../features/settings-onboarding/sections/integrations/integrationsApi";
import { MessengerBridgesSettingsCard } from "../features/settings-onboarding/sections/integrations/MessengerBridgesSettingsCard";
import { buildCleanReadHttpError } from "../services/emrApi";
import type { StaffExtendedProfileDto } from "../services/settingsApi";

function makeBaseStaff(overrides?: Partial<StaffProfileExtended>): StaffProfileExtended {
	return {
		id: "11111111-1111-7111-8111-111111111111",
		organizationId: "22222222-2222-7222-8222-222222222222",
		fullName: "Тест Сотрудник",
		role: "doctor",
		specialties: ["therapist"],
		phone: null,
		email: null,
		active: true,
		color: "#3b82f6",
		assignedBranches: [],
		assignedCabinetRooms: [],
		assignedChairIds: [],
		priceCategory: "standard",
		baseSalaryRub: 0,
		baseSalaryKopecks: 0,
		commissionPct: 25,
		materialCostDeductionPct: 0,
		labCostDeductionPct: 0,
		canSignMedicalRecords: true,
		canManageMoney: false,
		canManageImports: false,
		hasPinCode: false,
		hasPassword: false,
		passwordEntropyBits: 0,
		isSessionActive: false,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		...overrides,
	};
}

function makeExtendedStaff(overrides?: Partial<StaffExtendedProfileDto>): StaffExtendedProfileDto {
	return {
		id: "11111111-1111-7111-8111-111111111111",
		organizationId: "22222222-2222-7222-8222-222222222222",
		fullName: "Тест Сотрудник",
		role: "doctor",
		specialties: ["therapist"],
		phone: null,
		email: null,
		active: true,
		baseSalaryRub: 0,
		baseSalaryKopecks: "0",
		commissionPct: 25,
		canSignMedicalRecords: true,
		canManageMoney: true,
		hasPinCode: false,
		hasPassword: false,
		isSessionActive: false,
		createdAt: "2026-12-01T00:00:00.000Z",
		updatedAt: "2026-12-01T00:00:00.000Z",
		...overrides,
	};
}

describe("Batch57 — Multi-provider BotConfigs, BotZip/Preview hygiene, Staff fail-closed, Clean HTTP errors", () => {
	it("integrationsApi parses whatsappConfigs alongside legacy whatsapp without breaking legacy shape", () => {
		const multi = parseSavedBotConfigsPayload({
			whatsapp: {
				provider: "cloud_api",
				phoneNumberId: "100200",
				tokenMasked: "waba_****",
				isActive: true,
				isEnabled: true,
			},
			whatsappConfigs: [
				{
					provider: "cloud_api",
					phoneNumberId: "100200",
					tokenMasked: "waba_****",
					isActive: true,
					isEnabled: true,
				},
				{
					provider: "green_api",
					greenApiInstanceId: "110777",
					tokenMasked: "grn_****",
					isActive: true,
					isEnabled: true,
				},
				"malformed-entry",
			],
		});
		assert.ok(multi);
		assert.equal(multi.whatsapp?.provider, "cloud_api");
		assert.equal(multi.whatsappConfigs?.length, 2);
		assert.deepEqual(resolveSavedWhatsappConfig(multi, "green_api"), {
			isActive: true,
			hasToken: true,
			provider: "green_api",
			greenApiInstanceId: "110777",
			isEnabled: true,
		});
		assert.equal(resolveSavedWhatsappConfig(multi, "cloud_api")?.phoneNumberId, "100200");

		// Authoritative whatsappConfigs without green_api must return null even if legacy slot has something else
		const cloudOnly = parseSavedBotConfigsPayload({
			whatsapp: {
				provider: "green_api",
				greenApiInstanceId: "legacy",
				tokenMasked: "grn_****",
				isActive: true,
			},
			whatsappConfigs: [
				{
					provider: "cloud_api",
					phoneNumberId: "100200",
					tokenMasked: "waba_****",
					isActive: true,
				},
			],
		});
		assert.equal(resolveSavedWhatsappConfig(cloudOnly, "green_api"), null);

		// Legacy response without whatsappConfigs keeps exact key set
		const legacy = parseSavedBotConfigsPayload({
			whatsapp: {
				provider: "green_api",
				greenApiInstanceId: "110111",
				tokenMasked: "grn_****",
				isActive: false,
			},
		});
		assert.ok(legacy);
		assert.equal("whatsappConfigs" in legacy, false);
		assert.equal(resolveSavedWhatsappConfig(legacy, "green_api")?.greenApiInstanceId, "110111");
		assert.equal(resolveSavedWhatsappConfig(legacy, "cloud_api"), null);

		// Upserting green_api keeps cloud_api untouched and primary
		const merged = upsertSavedWhatsappProviderConfig(
			{
				whatsapp: { isActive: true, hasToken: true, provider: "cloud_api", phoneNumberId: "100200" },
				whatsappConfigs: [
					{ isActive: true, hasToken: true, provider: "cloud_api", phoneNumberId: "100200" },
				],
			},
			{ isActive: false, hasToken: true, provider: "green_api", greenApiInstanceId: "110999" },
		);
		assert.equal(merged.whatsapp?.provider, "cloud_api");
		assert.equal(merged.whatsappConfigs?.length, 2);
		assert.equal(resolveSavedWhatsappConfig(merged, "green_api")?.greenApiInstanceId, "110999");

		// SSR honesty: MessengerBridgesSettingsCard must never render connected badge before API reply
		const bridgesHtml = renderToStaticMarkup(React.createElement(MessengerBridgesSettingsCard));
		assert.equal(bridgesHtml.includes("Green-API подключён"), false);
		assert.equal(bridgesHtml.includes("Официальный WhatsApp подключён"), false);
		assert.equal(bridgesHtml.includes("Оба канала WhatsApp подключены"), false);
	});

	it("botZipGenerator removes clinic.example.com and BotMessagePreviewCard removes hardcoded demo identities", () => {
		const entries = generateBotSourceEntries({
			channel: "whatsapp",
			clinicName: "Тест",
			botToken: "",
			welcomeText: "Привет",
			enabledPlugins: {
				onlineBooking: true,
				reminders: true,
				reviews: false,
				priceFaq: true,
				adminEscalation: true,
			},
		});
		const envContent = String(entries.find((e) => e.name === ".env.example")?.content ?? "");
		const readmeContent = String(entries.find((e) => e.name === "README.md")?.content ?? "");
		assert.equal(envContent.includes("clinic.example.com"), false);
		assert.equal(readmeContent.includes("clinic.example.com"), false);
		assert.ok(envContent.includes("https://<домен-вашей-клиники>/api/webhooks/bot"));

		const defaultPreview = renderToStaticMarkup(
			React.createElement(BotMessagePreviewCard, {
				preset: CLINICAL_BOT_PRESETS.solo_doctor,
				channel: "telegram",
			}),
		);
		assert.equal(defaultPreview.includes("Анна"), false);
		assert.equal(defaultPreview.includes("Орлов Д.В."), false);
		assert.equal(defaultPreview.includes("ул. Центральная, 10"), false);
		assert.equal(defaultPreview.includes("Клиника DENTE"), false);
		assert.equal(defaultPreview.includes("Центральный филиал"), false);
		assert.ok(defaultPreview.includes("[имя пациента]"));

		const customPreview = renderToStaticMarkup(
			React.createElement(BotMessagePreviewCard, {
				preset: CLINICAL_BOT_PRESETS.premium,
				clinicName: "Стоматология Север",
				clinicAddress: "ул. Мира, 5",
				samplePatientName: "Елена",
				sampleDoctorName: "Петров И.И.",
				sampleTime: "10:15",
				customWelcomeText: "Здравствуйте, {patient_name}. Врач {doctor_name}, {time}, {address}.",
				channel: "whatsapp",
			}),
		);
		assert.ok(customPreview.includes("Елена"));
		assert.ok(customPreview.includes("Петров И.И."));
		assert.ok(customPreview.includes("10:15"));
		assert.ok(customPreview.includes("ул. Мира, 5"));
	});

	it("SettingsStaffTab fails closed on invalid users.role without escalating to doctor", () => {
		const reported: Array<{ staffId: string; rawRole: string }> = [];

		// Case 1: extended row with NO base entry and invalid role
		const mergedNoBase = mergeExtendedStaffList(
			[],
			[makeExtendedStaff({ id: "33333333-3333-7333-8333-333333333333", role: "rogue_role", specialties: [] })],
			(info) => reported.push(info),
		);
		assert.equal(mergedNoBase.length, 1);
		const member1 = mergedNoBase[0];
		assert.ok(member1);
		assert.equal(member1.role, "unknown");
		assert.equal(member1.rawRole, "rogue_role");
		assert.equal(member1.canSignMedicalRecords, false);
		assert.equal(member1.canManageMoney, false);
		assert.equal(member1.canManageImports, false);
		assert.deepEqual(member1.specialties, []);
		assert.equal(isKnownStaffProfile(member1), false);

		// Case 2: stale base entry has role="doctor", server extended row has invalid role -> must override to unknown
		const baseDoctor = makeBaseStaff({ role: "doctor", canSignMedicalRecords: true, canManageMoney: true, canManageImports: true });
		const mergedWithBase = mergeExtendedStaffList(
			[baseDoctor],
			[makeExtendedStaff({ id: baseDoctor.id, role: "corrupted_role" })],
			(info) => reported.push(info),
		);
		assert.equal(mergedWithBase[0]?.role, "unknown");
		assert.equal(mergedWithBase[0]?.rawRole, "corrupted_role");
		assert.equal(mergedWithBase[0]?.canSignMedicalRecords, false);
		assert.equal(mergedWithBase[0]?.canManageMoney, false);
		assert.equal(mergedWithBase[0]?.canManageImports, false);

		// Case 3: extendedStaff missing, dashboardStaff itself carries invalid role
		const badDashboard = Object.assign(makeBaseStaff({
			id: "44444444-4444-7444-8444-444444444444",
		}), { role: "ghost_role" });
		const mergedDashOnly = mergeExtendedStaffList([badDashboard], null, (info) => reported.push(info));
		assert.equal(mergedDashOnly[0]?.role, "unknown");
		assert.equal(mergedDashOnly[0]?.canSignMedicalRecords, false);
		assert.equal(mergedDashOnly[0]?.canManageMoney, false);
		assert.equal(reported.length, 3);

		assert.equal(staffRoleTitle("unknown"), "Роль не распознана");

		// SSR renders unrecognized role honestly without "Врач"
		const html = renderToStaticMarkup(
			React.createElement(SettingsStaffTab, {
				props: {
					dashboard: {
						clinicSettings: {
							staff: [badDashboard],
							name: "Тест",
						},
					},
				},
			}),
		);
		assert.ok(html.includes("Должность не распознана"));
		assert.ok(html.includes("ghost_role"));
	});

	it("emrApi.buildCleanReadHttpError reads payload.error and blocks HTML/SQL/stack/raw codes", async () => {
		const fallbackFactory = (status: number) => `Не удалось загрузить данные (код ${status})`;

		// { ok: false, error: "<clean Russian>" }
		const errOnlyRes = new Response(
			JSON.stringify({ ok: false, error: "Недостаточно прав для просмотра отчёта" }),
			{ status: 403, headers: { "Content-Type": "application/json" } },
		);
		const err1 = await buildCleanReadHttpError(errOnlyRes, fallbackFactory);
		assert.equal(err1.status, 403);
		assert.equal(err1.message, "Недостаточно прав для просмотра отчёта");

		// message takes precedence over error when both are safe
		const bothRes = new Response(
			JSON.stringify({ ok: false, message: "Отчёт временно недоступен", error: "Вторичная ошибка" }),
			{ status: 503, headers: { "Content-Type": "application/json" } },
		);
		const err2 = await buildCleanReadHttpError(bothRes, fallbackFactory);
		assert.equal(err2.message, "Отчёт временно недоступен");

		// Unsafe message falls through to safe error
		const fallbackToSafeErrorRes = new Response(
			JSON.stringify({ ok: false, message: "<html>Сбой</html>", error: "Сбой загрузки сводки" }),
			{ status: 502, headers: { "Content-Type": "application/json" } },
		);
		const err3 = await buildCleanReadHttpError(fallbackToSafeErrorRes, fallbackFactory);
		assert.equal(err3.message, "Сбой загрузки сводки");

		// All unsafe payloads must fall back to fallbackFactory
		const unsafePayloads = [
			{ ok: false, error: "<html><b>Ошибка прокси</b></html>" },
			{ ok: false, error: "Ошибка запроса: SELECT id FROM patients" },
			{ ok: false, error: "Сбой at readRows (/app/src/db.ts:12:4)" },
			{ ok: false, error: "DoctorsNotAllowed" },
			{ ok: false, error: "Ошибка формы 043/у" },
			{ ok: false, message: "Ошибка SQLSTATE 42501" },
		];
		for (const payload of unsafePayloads) {
			const res = new Response(JSON.stringify(payload), {
				status: 500,
				headers: { "Content-Type": "application/json" },
			});
			const err = await buildCleanReadHttpError(res, fallbackFactory);
			assert.equal(err.message, "Не удалось загрузить данные (код 500)");
		}
	});
});
