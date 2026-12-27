/**
 * apps/api/src/tests/routes/rot29AuditRemediation.test.ts
 *
 * 6Г Регресс-сьют против живого PG18 + Fastify HTTP на 5 классов системной гнили (29 находок):
 * 1. `post_commit_side_effect_inside_tx`: WS broadcast не улетает при откате TX и улетает строго после COMMIT.
 * 2. `unvalidated_org_header_in_prod`: `diagnocat.ts` & `telegramAccountQrRoutes.ts` игнорируют подменённые заголовки `x-organization-id` / `x-clinic-id`.
 * 3. `silent_limit_one_entity_fallback`: `TelegramEmergencyEscalationService`, `OnlineBookingPlugin`, `appointmentDefaults` не подбирают случайного пациента/врача.
 * 4. `unsealed_mutation_zod_schema`: `.strict()` отбивает 400 при инъекции лишних полей (`organizationId`, `isAdmin`).
 * 5. `zero_clamp_hides_negative_balance`: честная арифметика отрицательных остатков и долга в `loyaltyProgram`, `doctorRentalAndBonusEngine`, `doctorPayrollCalculator`, `advanceDebitOp`.
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { and, eq } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import {
	applyMinimumGuarantee,
	calculateDoctorPeriodPayroll,
	calculateLoyaltyRedemption54Fz,
} from "@dental/shared";
import { withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	communicationEvents,
	communicationTasks,
	denteTelegramChatLinks,
	familyGroups,
	messengerInboundEvents,
	organizations,
	patients,
	users,
} from "../../db/schema.js";
import { resolveDefaultDoctorForCreate } from "../../routes/appointments/queries/appointmentDefaults.js";
import { debitAdvanceOp } from "../../routes/cashbox/balanceModules/advanceDebitOp.js";
import { PatientBalanceError } from "../../routes/cashbox/balanceModules/types.js";
import { registerDoctorPreferencesRoutes } from "../../routes/doctorPreferencesRoutes.js";
import { registerExportRoutes } from "../../routes/export.js";
import { registerChunkedUploadRoutes } from "../../routes/imaging/chunkedUploadRoutes.js";
import { registerDiagnocatRoutes } from "../../routes/integrations/diagnocat.js";
import { batchTrackingRoutes } from "../../routes/inventory/batchTrackingRoutes.js";
import { registerTechCardNormHandlers } from "../../routes/inventory/consumables/techCardNormHandlers.js";
import { registerItemCatalogQueries } from "../../routes/inventory/itemCatalog/itemCatalogQueries.js";
import { procedureRuleRoutes } from "../../routes/inventory/procedureRuleRoutes.js";
import { registerMarketingRoutes } from "../../routes/marketing.js";
import { registerPublicAppointmentActionRoutes } from "../../routes/publicAppointmentActions.js";
import { registerScheduleWorkplacesRoutes } from "../../routes/scheduleModules/scheduleWorkplacesRoutes.js";
import { registerTelegramAccountQrRoutes } from "../../routes/telegram/telegramAccountQrRoutes.js";
import { registerTelegramWebAppSessionRoutes } from "../../routes/telegramBotLoyalty/telegramWebAppSessionHandlers.js";
import { resetAuthSecretCacheForTests } from "../../security/authSecret.js";
import { CLINIC_TOKEN_HEADER, STAFF_TOKEN_HEADER } from "../../security/identity.js";
import { OnlineBookingPlugin } from "../../services/bots/plugins/OnlineBookingPlugin.js";
import { issueAppointmentActionLinks } from "../../services/communications/appointmentActionLinks.js";
import { TelegramEmergencyEscalationService } from "../../services/telegram/TelegramEmergencyEscalationService.js";
import { TelegramRedFlagDetector } from "../../services/telegram/TelegramRedFlagDetector.js";
import { confirmFamilyAppointment } from "../../services/telegram/referralLoyalty/familyAndChurnManager.js";
import { TelegramReferralLoyaltyService } from "../../services/telegram/referralLoyalty/referralLoyaltyServiceClass.js";
import { wsBroker } from "../../services/websocketBroker.js";
import { signToken } from "../../utils/cryptoHelper.js";
import { hashTelegramChatFingerprint } from "../../utils/telegramChatHash.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../support/fixtureOrganizations.js";
import { createIdempotentTenantTestApp } from "../support/tenantTestApp.js";

const NS = "rot29AuditRemediation";
const ORG_A = fixtureUuid(NS, 1);
const ORG_B = fixtureUuid(NS, 2);
const ORG_SOLO = fixtureUuid(NS, 3);
const CLINIC_A = fixtureUuid(NS, 11);
const CLINIC_B = fixtureUuid(NS, 12);
const CLINIC_SOLO = fixtureUuid(NS, 13);
const CHAIR_A = fixtureUuid(NS, 21);
const CHAIR_SOLO = fixtureUuid(NS, 23);
const DOCTOR_A1 = fixtureUuid(NS, 31);
const DOCTOR_A2 = fixtureUuid(NS, 32);
const DOCTOR_SOLO = fixtureUuid(NS, 33);
const PATIENT_A1 = fixtureUuid(NS, 41);
const PATIENT_B1 = fixtureUuid(NS, 42);
const APPT_A_CONFIRM = fixtureUuid(NS, 51);
const APPT_A_FAMILY = fixtureUuid(NS, 52);
const FAMILY_A = fixtureUuid(NS, 61);
const SESSION_A = randomUUID();
const SESSION_SOLO = randomUUID();
const TEST_SECRET = "rot29-audit-remediation-pg18-secret-key-".padEnd(52, "q");

describe(
	"ROT-29 Backend Deep Audit Remediation Suite (Live PG18 + Fastify HTTP)",
	{ concurrency: 1 },
	() => {
		const originalEnv = { ...process.env };
		let app: FastifyInstance;
		let clinicTokenA = "";
		let ownerTokenA = "";

		before(async () => {
			process.env.NODE_ENV = "test";
			process.env.AUTH_TOKEN_SECRET = TEST_SECRET;
			process.env.DIAGNOCAT_WEBHOOK_SECRET = "rot29-diagnocat-secret";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_READS = "0";
			process.env.DENTE_CLINICAL_ALLOW_UNGUARDED_MUTATIONS = "0";
			process.env.DENTE_SETTINGS_ALLOW_UNGUARDED_MUTATIONS = "0";
			delete process.env.DENTE_DEV_ALLOW_HEADER_ORG;
			resetAuthSecretCacheForTests();

			await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SOLO]);

			await withFixtureTenant(ORG_A, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_A, name: "Клиника А (РОТ-29)", clinicMode: "small_clinic" })
					.onConflictDoNothing();
				await tx
					.insert(clinics)
					.values({ id: CLINIC_A, organizationId: ORG_A, name: "Филиал А", timezone: "Europe/Moscow" })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values([
						{
							id: DOCTOR_A1,
							organizationId: ORG_A,
							fullName: "Врач Первый А",
							role: "owner",
							passwordHash: "hash-a1",
							currentSessionId: SESSION_A,
							isActive: true,
						},
						{
							id: DOCTOR_A2,
							organizationId: ORG_A,
							fullName: "Врач Второй А",
							role: "doctor",
							passwordHash: "hash-a2",
							isActive: true,
						},
					])
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: fixtureUuid(NS, 34),
						organizationId: ORG_A,
						fullName: "Доктор Третий А",
						role: "doctor",
						passwordHash: "hash-a3",
						isActive: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(chairs)
					.values({ id: CHAIR_A, organizationId: ORG_A, clinicId: CLINIC_A, name: "Кресло А1", isActive: true })
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: PATIENT_A1,
						organizationId: ORG_A,
						fullName: "Пациент А1 Тест",
						phone: "+79995550001",
					})
					.onConflictDoNothing();
				const futureStart = new Date(Date.now() + 24 * 3600_000);
				const futureEnd = new Date(futureStart.getTime() + 30 * 60_000);
				await tx
					.insert(appointments)
					.values([
						{
							id: APPT_A_CONFIRM,
							organizationId: ORG_A,
							patientId: PATIENT_A1,
							doctorUserId: DOCTOR_A1,
							chairId: CHAIR_A,
							status: "planned",
							startsAt: futureStart,
							endsAt: futureEnd,
							reason: "Осмотр для публичного подтверждения",
						},
						{
							id: APPT_A_FAMILY,
							organizationId: ORG_A,
							patientId: PATIENT_A1,
							doctorUserId: DOCTOR_A1,
							chairId: CHAIR_A,
							status: "planned",
							startsAt: new Date(futureStart.getTime() + 2 * 3600_000),
							endsAt: new Date(futureStart.getTime() + 2 * 3600_000 + 30 * 60_000),
							reason: "Семейный визит для теста отката",
						},
					])
					.onConflictDoNothing();
				await tx
					.insert(familyGroups)
					.values({
						id: FAMILY_A,
						organizationId: ORG_A,
						name: "Семья А",
						headPatientId: PATIENT_A1,
						primaryPatientId: PATIENT_A1,
						balance: "100.00",
						balanceKopecks: 10_000n,
					})
					.onConflictDoNothing();
			});

			await withFixtureTenant(ORG_B, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_B, name: "Клиника Б (РОТ-29)", clinicMode: "small_clinic" })
					.onConflictDoNothing();
				await tx
					.insert(clinics)
					.values({ id: CLINIC_B, organizationId: ORG_B, name: "Филиал Б", timezone: "Europe/Moscow" })
					.onConflictDoNothing();
				await tx
					.insert(patients)
					.values({
						id: PATIENT_B1,
						organizationId: ORG_B,
						fullName: "Пациент Б1 Секрет",
						phone: "+79995550002",
					})
					.onConflictDoNothing();
			});

			await withFixtureTenant(ORG_SOLO, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: ORG_SOLO, name: "Соло Врач", clinicMode: "solo_doctor" })
					.onConflictDoNothing();
				await tx
					.insert(clinics)
					.values({ id: CLINIC_SOLO, organizationId: ORG_SOLO, name: "Соло Кабинет", timezone: "Europe/Moscow" })
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: DOCTOR_SOLO,
						organizationId: ORG_SOLO,
						fullName: "Д-р Соло Единственный",
						role: "doctor",
						passwordHash: "hash-solo",
						currentSessionId: SESSION_SOLO,
						isActive: true,
					})
					.onConflictDoNothing();
				await tx
					.insert(chairs)
					.values({ id: CHAIR_SOLO, organizationId: ORG_SOLO, clinicId: CLINIC_SOLO, name: "Кресло Соло", isActive: true })
					.onConflictDoNothing();
			});

			clinicTokenA = signToken({ organizationId: ORG_A }, TEST_SECRET);
			ownerTokenA = signToken(
				{ organizationId: ORG_A, userId: DOCTOR_A1, role: "owner", sessionId: SESSION_A },
				TEST_SECRET,
			);

			app = await createIdempotentTenantTestApp();
			await registerPublicAppointmentActionRoutes(app);
			await registerDiagnocatRoutes(app);
			registerTelegramAccountQrRoutes(app);
			await registerDoctorPreferencesRoutes(app);
			await registerExportRoutes(app);
			await registerChunkedUploadRoutes(app);
			await app.register(batchTrackingRoutes, { prefix: "/api/inventory" });
			await app.register(procedureRuleRoutes, { prefix: "/api/inventory" });
			await app.register(
				async (scoped) => {
					registerItemCatalogQueries(scoped);
				},
				{ prefix: "/api/inventory" },
			);
			await app.register(
				async (scoped) => {
					await registerTechCardNormHandlers(scoped);
				},
				{ prefix: "/api/treatment-consumables" },
			);
			await registerMarketingRoutes(app);
			await registerScheduleWorkplacesRoutes(app);
			await registerTelegramWebAppSessionRoutes(app);
			await app.ready();
		});

		after(async () => {
			await app?.close();
			await purgeFixtureOrganizations([ORG_A, ORG_B, ORG_SOLO]);
			process.env = originalEnv;
			resetAuthSecretCacheForTests();
		});

		test("1. post_commit_side_effect_inside_tx: WS не улетает при ROLLBACK и улетает только после COMMIT", async () => {
			const events: Array<{ orgId: string; type: string }> = [];
			const originalBroadcast = wsBroker.broadcastToOrganization;
			wsBroker.broadcastToOrganization = (orgId, msg) => {
				const msgType = "type" in msg && typeof msg.type === "string" ? msg.type : "";
				events.push({ orgId, type: msgType });
			};

			try {
				// 1A. Откат транзакции: confirmFamilyAppointment & submitToothComplaint внутри TX, которая бросает ошибку -> 0 WS событий!
				await assert.rejects(
					() =>
						withTenantWriteCtx(ORG_A, async () => {
							await confirmFamilyAppointment(ORG_A, PATIENT_A1, APPT_A_FAMILY);
							await TelegramReferralLoyaltyService.submitToothComplaint(ORG_A, PATIENT_A1, {
								toothNumber: 36,
								symptom: "Острая боль при накусывании",
								painIntensity: 4,
								urgency: "cito",
							});
							throw new Error("FORCE_PG_ROLLBACK_TEST");
						}),
					/FORCE_PG_ROLLBACK_TEST/,
				);
				assert.equal(
					events.length,
					0,
					"При откате PG-транзакции WS broadcast НЕ имеет права вызываться!",
				);

				// 1Б. GET /api/p/:code строго read-only (не шлёт WS и не меняет БД), а POST подтверждает и шлёт 1 WS событие
				const links = await issueAppointmentActionLinks(
					{
						organizationId: ORG_A,
						appointmentId: APPT_A_CONFIRM,
						startsAt: new Date(Date.now() + 24 * 3600_000),
					},
					new Date(),
					{ DENTE_PUBLIC_BASE_URL: "https://clinic.test" },
				);
				assert.ok(links, "issueAppointmentActionLinks must return links when DENTE_PUBLIC_BASE_URL is set");
				const confirmCode = links.confirmLink.split("/api/p/")[1] ?? "";
				assert.ok(confirmCode.length > 0);

				const previewRes = await app.inject({
					method: "GET",
					url: `/api/p/${confirmCode}`,
				});
				assert.equal(previewRes.statusCode, 200);
				assert.equal(events.length, 0, "GET /api/p/:code must not mutate or emit WS");

				const res = await app.inject({
					method: "POST",
					url: `/api/p/${confirmCode}`,
				});
				assert.equal(res.statusCode, 200);
				assert.equal(events.length, 1);
				assert.equal(events[0]?.orgId, ORG_A);
				assert.equal(events[0]?.type, "APPOINTMENT_UPDATED");
			} finally {
				wsBroker.broadcastToOrganization = originalBroadcast;
			}
		});

		test("2. unvalidated_org_header_in_prod: игнор подменённого x-organization-id / x-clinic-id", async () => {
			// 2A. Diagnocat webhook не должен принимать organizationId из заголовка x-organization-id для несуществующего пациента
			const diagRes = await app.inject({
				method: "POST",
				url: "/api/clinical-ai/webhook",
				headers: {
					"x-diagnocat-api-key": "rot29-diagnocat-secret",
					"x-organization-id": ORG_B,
				},
				payload: {
					patientId: fixtureUuid(NS, 9999),
					reportUrl: "https://diagnocat.test/report/spoofed",
					odontogramData: { teeth: {} },
				},
			});
			assert.equal(diagRes.statusCode, 400);
			assert.equal(diagRes.json().error, "MissingOrganizationContext");

			// 2Б. Telegram QR route должен игнорировать заголовок x-clinic-id=CLINIC_B (чужой клиники), а при передаче CLINIC_B в теле — бить 403
			const qrHeaderSpoofRes = await app.inject({
				method: "POST",
				url: "/api/telegram/account/request-qr",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: ownerTokenA,
					"idempotency-key": randomUUID(),
					"x-clinic-id": CLINIC_B,
				},
				payload: {},
			});
			// Заголовок проигнорирован -> не падает с 403 ForbiddenClinicAccess по чужому header, а доходит до сервиса (501 MTProto not configured)
			assert.equal(qrHeaderSpoofRes.statusCode, 501, qrHeaderSpoofRes.body);

			const qrBodySpoofRes = await app.inject({
				method: "POST",
				url: "/api/telegram/account/request-qr",
				headers: {
					[CLINIC_TOKEN_HEADER]: clinicTokenA,
					[STAFF_TOKEN_HEADER]: ownerTokenA,
					"idempotency-key": randomUUID(),
				},
				payload: { clinicId: CLINIC_B },
			});
			assert.equal(qrBodySpoofRes.statusCode, 403, qrBodySpoofRes.body);
			assert.equal(qrBodySpoofRes.json().error, "ForbiddenClinicAccess");
		});

		test("3. silent_limit_one_entity_fallback: нет слепой привязки CITO-тревоги к случайному пациенту и врача при 2+ докторах", async () => {
			const originalBroadcast = wsBroker.broadcastToOrganization;
			wsBroker.broadcastToOrganization = () => {};
			const redFlagResult = TelegramRedFlagDetector.evaluateSurvey({ neckSwelling: true });

			try {
				// 3A. Неизвестный chatId без patientId НЕ должен привязываться к существующему PATIENT_A1
				const unknownChat = `unlinked_chat_${randomUUID()}`;
				const unknownEsc = await TelegramEmergencyEscalationService.escalateEmergency({
					organizationId: ORG_A,
					chatId: unknownChat,
					source: "sos_button",
					redFlagResult,
					rawMessageText: "Сильный отёк шеи",
				});
				assert.equal(unknownEsc.taskId, null, "Без подтверждённого пациента нельзя создавать задачу на случайного пациента клиники");

				await withFixtureTenant(ORG_A, async (tx) => {
					const tasksForA1 = await tx
						.select({ id: communicationTasks.id })
						.from(communicationTasks)
						.where(and(eq(communicationTasks.organizationId, ORG_A), eq(communicationTasks.patientId, PATIENT_A1)));
					assert.equal(tasksForA1.length, 0);

					const inboundForUnknown = await tx
						.select({ id: messengerInboundEvents.id })
						.from(messengerInboundEvents)
						.where(
							and(
								eq(messengerInboundEvents.organizationId, ORG_A),
								eq(messengerInboundEvents.externalChatId, unknownChat),
							),
						);
					assert.equal(inboundForUnknown.length, 1, "Инцидент должен быть зафиксирован в messenger_inbound_events");
				});

				// 3Б. Подтверждённая связка в denteTelegramChatLinks корректно резолвит PATIENT_A1
				const linkedChat = `linked_chat_${randomUUID()}`;
				await withFixtureTenant(ORG_A, async (tx) => {
					await tx.insert(denteTelegramChatLinks).values({
						organizationId: ORG_A,
						subjectType: "patient",
						subjectId: PATIENT_A1,
						chatFingerprint: hashTelegramChatFingerprint(linkedChat),
						chatTransportRef: linkedChat,
						status: "active",
					});
				});
				const linkedEsc = await TelegramEmergencyEscalationService.escalateEmergency({
					organizationId: ORG_A,
					chatId: linkedChat,
					source: "sos_button",
					redFlagResult,
				});
				assert.ok(linkedEsc.taskId, "Для подтверждённой связки чата CITO-задача должна создаться");

				await withFixtureTenant(ORG_A, async (tx) => {
					const eventsForA1 = await tx
						.select({ id: communicationEvents.id })
						.from(communicationEvents)
						.where(and(eq(communicationEvents.organizationId, ORG_A), eq(communicationEvents.patientId, PATIENT_A1)));
					assert.equal(eventsForA1.length, 1);
				});
			} finally {
				wsBroker.broadcastToOrganization = originalBroadcast;
			}

			// 3В. OnlineBookingPlugin при 2+ врачах и пустом doctorId просит выбрать врача вместо случайного .limit(1)
			const plugin = new OnlineBookingPlugin();
			const multiDoctorReply = await plugin.handle(
				{
					botConfigId: "cfg-test",
					timestamp: Date.now(),
					organizationId: ORG_A,
					senderId: "79990001122",
					senderName: "Пациент",
					text: "",
					payload: "booking:confirm:2026-12-20:10:00:",
					channel: "telegram",
				},
				{ botConfigId: "cfg-test", organizationId: ORG_A } as Parameters<OnlineBookingPlugin["handle"]>[1],
			);
			assert.equal(multiDoctorReply?.actionExecuted, "booking_doctor_required");

			// 3Г. resolveDefaultDoctorForCreate для соло-клиники детерминированно возвращает единственного врача
			const soloDoctorId = await withFixtureTenant(ORG_SOLO, async (tx) =>
				resolveDefaultDoctorForCreate(tx, ORG_SOLO),
			);
			assert.equal(soloDoctorId, DOCTOR_SOLO);
		});

		test("4. unsealed_mutation_zod_schema: все 10 запечатанных схем бьют 400 при передаче лишних полей", async () => {
			const authHeaders = {
				[CLINIC_TOKEN_HEADER]: clinicTokenA,
				[STAFF_TOKEN_HEADER]: ownerTokenA,
			};

			const cases: Array<{
				name: string;
				method: "GET" | "PUT";
				url: string;
				payload?: Record<string, unknown>;
				headers?: Record<string, string>;
				body?: Buffer;
			}> = [
				{
					name: "PUT /api/settings/doctor-preferences (body)",
					method: "PUT",
					url: "/api/settings/doctor-preferences",
					headers: authHeaders,
					payload: { preferences: {}, isAdmin: true },
				},
				{
					name: "GET /api/settings/doctor-preferences (query)",
					method: "GET",
					url: `/api/settings/doctor-preferences?organizationId=${ORG_B}`,
					headers: authHeaders,
				},
				{
					name: "GET /api/export/patients",
					method: "GET",
					url: `/api/export/patients?format=json&organizationId=${ORG_B}`,
					headers: authHeaders,
				},
				{
					name: "GET /api/inventory/batches",
					method: "GET",
					url: `/api/inventory/batches?isAdmin=true`,
					headers: authHeaders,
				},
				{
					name: "GET /api/inventory/batches/expiring",
					method: "GET",
					url: `/api/inventory/batches/expiring?daysAhead=30&organizationId=${ORG_B}`,
					headers: authHeaders,
				},
				{
					name: "GET /api/inventory/reorder-suggestions",
					method: "GET",
					url: `/api/inventory/reorder-suggestions?onlyNeedingReorder=true&organizationId=${ORG_B}`,
					headers: authHeaders,
				},
				{
					name: "GET /api/inventory/:orgId/rules",
					method: "GET",
					url: `/api/inventory/${ORG_A}/rules?organizationId=${ORG_B}`,
					headers: authHeaders,
				},
				{
					name: "GET /api/marketing/attribution",
					method: "GET",
					url: `/api/marketing/attribution?period=30d&organizationId=${ORG_B}`,
					headers: authHeaders,
				},
				{
					name: "GET /api/schedule/slots",
					method: "GET",
					url: `/api/schedule/slots?date=2026-12-01&organizationId=${ORG_B}`,
					headers: authHeaders,
				},
				{
					name: "GET /api/telegram/webapp/slots",
					method: "GET",
					url: `/api/telegram/webapp/slots?organizationId=${ORG_A}&isAdmin=true`,
				},
				{
					name: "PUT /api/imaging/chunks/:uploadId/part",
					method: "PUT",
					url: `/api/imaging/chunks/${randomUUID()}/part?index=0&sha256=${"a".repeat(64)}&organizationId=${ORG_B}`,
					headers: { ...authHeaders, "content-type": "application/octet-stream" },
					body: Buffer.from("abc"),
				},
			];

			for (const c of cases) {
				const res =
					c.payload !== undefined
						? await app.inject({
								method: c.method,
								url: c.url,
								...(c.headers ? { headers: c.headers } : {}),
								payload: c.payload,
							})
						: c.body !== undefined
							? await app.inject({
									method: c.method,
									url: c.url,
									...(c.headers ? { headers: c.headers } : {}),
									body: c.body,
								})
							: await app.inject({
									method: c.method,
									url: c.url,
									...(c.headers ? { headers: c.headers } : {}),
								});
				assert.equal(
					res.statusCode,
					400,
					`${c.name} обязан отклонять лишние поля кодом 400 (получено ${res.statusCode}: ${res.body})`,
				);
			}
		});

		test("5. zero_clamp_hides_negative_balance: честный учёт отрицательного остатка и долга без Math.max(0)", async () => {
			// 5A. Лояльность: отрицательный остаток баллов сохраняется (не обнуляется в 0), списание при минусе = 0
			const negativeLoyalty = calculateLoyaltyRedemption54Fz({
				items: [{ id: "srv-1", name: "Осмотр", priceKop: 100_000, quantity: 1 }],
				availablePointsBalanceRub: -350,
				requestedPointsRub: 100,
				tierId: "silver",
			});
			assert.equal(negativeLoyalty.actualRedeemedPointsRub, 0);
			assert.equal(negativeLoyalty.remainingPointsBalanceRub, -350);

			// 5Б. ЗП врача: applyMinimumGuarantee сохраняет отрицательный signedPayout и negativeCarryOverKop
			const guaranteeRes = applyMinimumGuarantee(-450_000, 6_000_000, false, 1, false);
			assert.equal(guaranteeRes.grossPayout, 0);
			assert.equal(guaranteeRes.signedPayout, -450_000);
			assert.equal(guaranteeRes.negativeCarryOverKop, 450_000);
			assert.equal(guaranteeRes.guaranteeApplied, false);

			const payrollRes = calculateDoctorPeriodPayroll({
				doctorId: "doc-neg",
				doctorName: "Врач Долг",
				specialtyId: "therapist",
				periodStartIso: "2026-12-01",
				periodEndIso: "2026-12-31",
				services: [],
				manualAdjustmentKop: -450_000,
				taxRegime: "self_employed",
			});
			assert.equal(payrollRes.signedNetBalanceKop, -450_000);
			assert.equal(payrollRes.negativeCarryOverKop, 450_000);
			assert.equal(payrollRes.mainPayoutKop, 0);

			// 5В. advanceDebitOp: при нехватке семейного баланса бросает ошибку 402 вместо обнуления баланса в 0
			await assert.rejects(
				() =>
					withFixtureTenant(ORG_A, async (tx) =>
						debitAdvanceOp(tx, {
							organizationId: ORG_A,
							patientId: PATIENT_A1,
							amountKopecks: 50_000, // баланс FAMILY_A = 10_000 коп (100 ₽)
							idempotencyKey: randomUUID(),
							allowFamilyFallback: true,
						}),
					),
				(err: unknown) => err instanceof PatientBalanceError && err.statusCode === 402,
			);

			// Баланс семейной группы остался нетронутым (10 000 коп)
			await withFixtureTenant(ORG_A, async (tx) => {
				const [fg] = await tx
					.select({ balanceKopecks: familyGroups.balanceKopecks })
					.from(familyGroups)
					.where(and(eq(familyGroups.id, FAMILY_A), eq(familyGroups.organizationId, ORG_A)))
					.limit(1);
				assert.equal(Number(fg?.balanceKopecks), 10_000);
			});
		});
	},
);
