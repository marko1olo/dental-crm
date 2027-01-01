/**
 * invitesAndEmptyClinicColdStart6G.test.ts — 6Г интеграционные тесты PG18 по Радару 08X (Зона #1 + Зона #2).
 *
 * Проверяет на реальном PostgreSQL 18 (без моков БД/RLS):
 * 1. Жизненный цикл приглашений: create -> list -> duplicate (active/archived/pending 409) -> reissue ->
 *    revoke -> preview/accept отозванного (410) -> истёкшего (410) -> ненайденного (404) ->
 *    принятие с опциональным PIN и без PIN -> повторное принятие (409) ->
 *    гонка Promise.all из 4 одновременных accept (ровно 1×200 + 3×409, ровно 1 строка users).
 * 2. Нормализация email (`Doctor@Clinic.RU ` vs `doctor@clinic.ru`) при создании инвайта и регистрации.
 * 3. Регистрация новой клиники (`solo` и `clinic`, `withDemoData: false`):
 *    - дубль email / параллельная гонка Promise.all -> ровно 1×201 + 1×409 (0 `500`);
 *    - создаётся валидная IANA `clinicTimezone`, 1+ кресло и основная касса `main`, 0 фейковых пациентов;
 *    - холодный старт в пустой БД: `GET /api/dashboard`, `GET /api/analytics/dashboard`,
 *      `GET /api/analytics/utilization`, `GET /api/appointments`, `GET /api/patients`,
 *      `GET /api/cashbox/shift`, `GET /api/cashbox/shifts` -> честные `200 OK` без `NaN`/`500`.
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { isValidIanaTimeZone } from "@dental/shared/time/clinicTime";
import { withTenantReadCtx, withTenantWriteCtx } from "../db/rls.js";
import {
	cashBoxes,
	chairs,
	clinics,
	organizations,
	patients,
	userInvitations,
	users,
} from "../db/schema.js";
import { registerAnalyticsRoutes } from "../routes/analytics/index.js";
import { registerAppointmentsRoutes } from "../routes/appointments/index.js";
import { registerAuthRoutes } from "../routes/auth.js";
import { registerCashboxShiftRoutes } from "../routes/cashbox/cashboxShiftRoutes.js";
import { registerDashboardRoutes } from "../routes/dashboard.js";
import { registerPatientRoutes } from "../routes/patients/index.js";
import { invalidateStaffSessionCache } from "../security/identity.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const RUN_NONCE = crypto.randomUUID().slice(0, 8);
const NS = `invitesColdStart6G-${RUN_NONCE}`;
const ORG_A_ID = fixtureUuid(NS, 1);
const ORG_B_ID = fixtureUuid(NS, 2);
const OWNER_A_ID = fixtureUuid(NS, 11);
const ADMIN_A_ID = fixtureUuid(NS, 12);
const DOCTOR_A_ID = fixtureUuid(NS, 13);
const ARCHIVED_A_ID = fixtureUuid(NS, 14);
const OWNER_B_ID = fixtureUuid(NS, 21);

const createdDynamicOrgIds: string[] = [];

function extractTokenFromInviteLink(inviteLink: string): string {
	const parsed = new URL(inviteLink.replace(/^\/#/, ""), "http://localhost");
	const token = parsed.searchParams.get("token") ?? "";
	assert.ok(token.length >= 16, `Ожидался токен в ссылке приглашения, получено: ${inviteLink}`);
	return token;
}

function assertNoNaNInJsonTree(value: unknown, pathLabel: string): void {
	if (typeof value === "number") {
		assert.ok(Number.isFinite(value), `Обнаружено NaN/Infinity в ${pathLabel}: ${String(value)}`);
		return;
	}
	if (typeof value === "string") {
		assert.notEqual(value, "NaN", `Строковое "NaN" в ${pathLabel}`);
		return;
	}
	if (Array.isArray(value)) {
		value.forEach((item, idx) => assertNoNaNInJsonTree(item, `${pathLabel}[${idx}]`));
		return;
	}
	if (value && typeof value === "object") {
		for (const [key, nested] of Object.entries(value)) {
			assertNoNaNInJsonTree(nested, `${pathLabel}.${key}`);
		}
	}
}

describe("08X Зона #1 + #2 (PG18 6Г): приглашения сотрудников и холодный старт новой клиники", () => {
	let app: FastifyInstance;
	let ownerAToken = "";
	let adminAToken = "";
	let doctorAToken = "";
	let ownerBToken = "";

	before(async () => {
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_A_ID,
					name: "Клиника Инвайт А",
					loginId: `org-a-${RUN_NONCE}@dente.test`,
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values([
					{
						id: OWNER_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Владелец А",
						role: "owner",
						email: `owner-a-${RUN_NONCE}@dente.test`,
						isActive: true,
					},
					{
						id: ADMIN_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Админ А",
						role: "administrator",
						email: `admin-a-${RUN_NONCE}@dente.test`,
						isActive: true,
					},
					{
						id: DOCTOR_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Активный Врач А",
						role: "doctor",
						email: `active-doc-${RUN_NONCE}@dente.test`,
						isActive: true,
					},
					{
						id: ARCHIVED_A_ID,
						organizationId: ORG_A_ID,
						fullName: "Архивный Врач А",
						role: "doctor",
						email: `archived-doc-${RUN_NONCE}@dente.test`,
						isActive: false,
					},
				])
				.onConflictDoNothing();

			ownerAToken = (
				await issueStaffSession({
					organizationId: ORG_A_ID,
					user: { id: OWNER_A_ID, fullName: "Владелец А", role: "owner" },
					tx,
				})
			).staffToken;
			adminAToken = (
				await issueStaffSession({
					organizationId: ORG_A_ID,
					user: { id: ADMIN_A_ID, fullName: "Админ А", role: "administrator" },
					tx,
				})
			).staffToken;
			doctorAToken = (
				await issueStaffSession({
					organizationId: ORG_A_ID,
					user: { id: DOCTOR_A_ID, fullName: "Активный Врач А", role: "doctor" },
					tx,
				})
			).staffToken;
		});

		await withTenantWriteCtx(ORG_B_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: ORG_B_ID,
					name: "Клиника Б",
					loginId: `org-b-${RUN_NONCE}@dente.test`,
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing();
			await tx
				.insert(users)
				.values({
					id: OWNER_B_ID,
					organizationId: ORG_B_ID,
					fullName: "Владелец Б",
					role: "owner",
					email: `owner-b-${RUN_NONCE}@dente.test`,
					isActive: true,
				})
				.onConflictDoNothing();
			ownerBToken = (
				await issueStaffSession({
					organizationId: ORG_B_ID,
					user: { id: OWNER_B_ID, fullName: "Владелец Б", role: "owner" },
					tx,
				})
			).staffToken;
		});

		app = createTenantTestApp();
		await registerAuthRoutes(app);
		await registerDashboardRoutes(app);
		await registerAnalyticsRoutes(app);
		await registerAppointmentsRoutes(app);
		await registerPatientRoutes(app);
		registerCashboxShiftRoutes(app);
		await app.ready();
	});

	after(async () => {
		invalidateStaffSessionCache();
		await app.close();
		await purgeFixtureOrganizations([ORG_A_ID, ORG_B_ID]);
		for (const dynOrgId of createdDynamicOrgIds) {
			await withTenantWriteCtx(dynOrgId, async (tx) => {
				await tx.execute(sql`DELETE FROM staff_sessions WHERE organization_id = ${dynOrgId}::uuid`);
				await tx.execute(sql`DELETE FROM cash_boxes WHERE organization_id = ${dynOrgId}::uuid`);
				await tx.execute(sql`DELETE FROM chairs WHERE organization_id = ${dynOrgId}::uuid`);
				await tx.execute(sql`DELETE FROM sync_tombstones WHERE organization_id = ${dynOrgId}::uuid`);
				await tx.execute(sql`DELETE FROM clinics WHERE organization_id = ${dynOrgId}::uuid`);
				// audit_events — append-only без права DELETE у app-роли;
				// удаляем users/organizations только если на них нет ссылок из audit_events.
				const auditCheck = await tx.execute<{ cnt: number }>(
					sql`SELECT count(*)::int AS cnt FROM audit_events WHERE organization_id = ${dynOrgId}::uuid`,
				);
				if ((auditCheck.rows[0]?.cnt ?? 0) === 0) {
					await tx.execute(sql`DELETE FROM users WHERE organization_id = ${dynOrgId}::uuid`);
					await tx.execute(sql`DELETE FROM organizations WHERE id = ${dynOrgId}::uuid`);
				}
			});
		}
	});

	test("1. Инвайт на активного и архивного сотрудника (в т.ч. в верхнем регистре) возвращает 409 с подсказкой про архив", async () => {
		const activeRes = await app.inject({
			method: "POST",
			url: "/api/auth/invites/create",
			headers: { "x-dente-staff-token": ownerAToken },
			payload: {
				email: `  ACTIVE-DOC-${RUN_NONCE}@DENTE.TEST `,
				role: "doctor",
			},
		});
		assert.equal(activeRes.statusCode, 409, activeRes.body);
		const activeJson = z
			.object({ error: z.string(), code: z.string(), message: z.string() })
			.parse(activeRes.json());
		assert.equal(activeJson.code, "user_exists");

		const archivedRes = await app.inject({
			method: "POST",
			url: "/api/auth/invites/create",
			headers: { "x-dente-staff-token": adminAToken },
			payload: {
				email: `  ARCHIVED-DOC-${RUN_NONCE}@DENTE.TEST `,
				role: "doctor",
			},
		});
		assert.equal(archivedRes.statusCode, 409, archivedRes.body);
		const archivedJson = z
			.object({ error: z.string(), code: z.string(), message: z.string() })
			.parse(archivedRes.json());
		assert.equal(archivedJson.code, "archived_user_exists");
		assert.ok(
			archivedJson.message.includes("Персонал") && archivedJson.message.includes("Архив"),
			`Подсказка про «Персонал → Архив» отсутствует: ${archivedJson.message}`,
		);
	});

	test("2. Полный цикл: create -> list -> BOLA-изоляция -> reissue -> revoke -> 410 на preview/accept -> 410 на expired -> 404 на неизвестный токен", async () => {
		const email = `  Lifecycle.Doc.${RUN_NONCE}@Clinic.RU `;
		const createRes = await app.inject({
			method: "POST",
			url: "/api/auth/invites/create",
			headers: { "x-dente-staff-token": ownerAToken },
			payload: { email, role: "doctor" },
		});
		assert.equal(createRes.statusCode, 200, createRes.body);
		const createdPayload = z
			.object({
				ok: z.literal(true),
				inviteLink: z.string(),
				invite: z.object({ id: z.string().uuid(), email: z.string(), role: z.string(), status: z.string() }),
			})
			.parse(createRes.json());
		assert.equal(createdPayload.invite.email, email.trim().toLowerCase());
		const firstToken = extractTokenFromInviteLink(createdPayload.inviteLink);

		// Врач не имеет права читать список инвайтов (403)
		const doctorListRes = await app.inject({
			method: "GET",
			url: "/api/auth/invites",
			headers: { "x-dente-staff-token": doctorAToken },
		});
		assert.equal(doctorListRes.statusCode, 403, doctorListRes.body);

		// Админ видит созданное приглашение в списке ожидающих
		const listRes = await app.inject({
			method: "GET",
			url: "/api/auth/invites",
			headers: { "x-dente-staff-token": adminAToken },
		});
		assert.equal(listRes.statusCode, 200, listRes.body);
		const listJson = z
			.object({
				ok: z.literal(true),
				invites: z.array(z.object({ id: z.string(), email: z.string(), status: z.string() })),
			})
			.parse(listRes.json());
		assert.ok(listJson.invites.some((i) => i.id === createdPayload.invite.id && i.status === "pending"));

		// BOLA: чужая клиника Б не может отозвать инвайт клиники А (404)
		const bolaRevoke = await app.inject({
			method: "DELETE",
			url: `/api/auth/invites/${createdPayload.invite.id}`,
			headers: { "x-dente-staff-token": ownerBToken },
		});
		assert.equal(bolaRevoke.statusCode, 404, bolaRevoke.body);

		// Reissue меняет токен: старый токен становится not_found (404), новый — valid (200)
		const reissueRes = await app.inject({
			method: "POST",
			url: `/api/auth/invites/${createdPayload.invite.id}/reissue`,
			headers: { "x-dente-staff-token": ownerAToken },
		});
		assert.equal(reissueRes.statusCode, 200, reissueRes.body);
		const reissuedPayload = z
			.object({ ok: z.literal(true), inviteLink: z.string() })
			.parse(reissueRes.json());
		const secondToken = extractTokenFromInviteLink(reissuedPayload.inviteLink);
		assert.notEqual(secondToken, firstToken);

		const oldPreview = await app.inject({
			method: "GET",
			url: `/api/auth/invites/preview?token=${encodeURIComponent(firstToken)}`,
		});
		assert.equal(oldPreview.statusCode, 404, oldPreview.body);

		const newPreview = await app.inject({
			method: "GET",
			url: `/api/auth/invites/preview?token=${encodeURIComponent(secondToken)}`,
		});
		assert.equal(newPreview.statusCode, 200, newPreview.body);
		const newPreviewJson = z
			.object({ status: z.literal("valid"), clinicName: z.string(), role: z.literal("doctor") })
			.parse(newPreview.json());
		assert.equal(newPreviewJson.clinicName, "Клиника Инвайт А");

		// Отзыв приглашения -> preview и accept возвращают 410 Gone (status/code = "revoked")
		const revokeRes = await app.inject({
			method: "DELETE",
			url: `/api/auth/invites/${createdPayload.invite.id}`,
			headers: { "x-dente-staff-token": ownerAToken },
		});
		assert.equal(revokeRes.statusCode, 200, revokeRes.body);

		const revokedPreview = await app.inject({
			method: "GET",
			url: `/api/auth/invites/preview?token=${encodeURIComponent(secondToken)}`,
		});
		assert.equal(revokedPreview.statusCode, 410, revokedPreview.body);
		assert.equal(z.object({ code: z.string() }).parse(revokedPreview.json()).code, "revoked");

		const revokedAccept = await app.inject({
			method: "POST",
			url: "/api/auth/invites/accept",
			payload: {
				token: secondToken,
				fullName: "Отозванный Врач",
				password: "StrongPassword123",
			},
		});
		assert.equal(revokedAccept.statusCode, 410, revokedAccept.body);
		assert.equal(z.object({ code: z.string() }).parse(revokedAccept.json()).code, "revoked");

		// Истёкший инвайт -> 410 Gone (code = "expired")
		const expCreate = await app.inject({
			method: "POST",
			url: "/api/auth/invites/create",
			headers: { "x-dente-staff-token": ownerAToken },
			payload: { email: `expired-${RUN_NONCE}@clinic.ru`, role: "assistant" },
		});
		assert.equal(expCreate.statusCode, 200, expCreate.body);
		const expParsed = z
			.object({ inviteLink: z.string(), invite: z.object({ id: z.string().uuid() }) })
			.parse(expCreate.json());
		const expToken = extractTokenFromInviteLink(expParsed.inviteLink);

		await withTenantWriteCtx(ORG_A_ID, async (tx) => {
			await tx
				.update(userInvitations)
				.set({ expiresAt: new Date(Date.now() - 60_000) })
				.where(eq(userInvitations.id, expParsed.invite.id));
		});

		const expiredPreview = await app.inject({
			method: "GET",
			url: `/api/auth/invites/preview?token=${encodeURIComponent(expToken)}`,
		});
		assert.equal(expiredPreview.statusCode, 410, expiredPreview.body);
		assert.equal(z.object({ code: z.string() }).parse(expiredPreview.json()).code, "expired");

		const expiredAccept = await app.inject({
			method: "POST",
			url: "/api/auth/invites/accept",
			payload: {
				token: expToken,
				fullName: "Просроченный Сотрудник",
				password: "StrongPassword123",
			},
		});
		assert.equal(expiredAccept.statusCode, 410, expiredAccept.body);
		assert.equal(z.object({ code: z.string() }).parse(expiredAccept.json()).code, "expired");

		// Неизвестный токен -> 404 Not Found
		const unknownPreview = await app.inject({
			method: "GET",
			url: "/api/auth/invites/preview?token=nonexistent-token-000000",
		});
		assert.equal(unknownPreview.statusCode, 404, unknownPreview.body);
	});

	test("3. Гонка Promise.all из 4 параллельных accept (вкл. без PIN): ровно 1×200 + 3×409, ровно 1 пользователь в БД и повторный accept -> 409", async () => {
		const raceEmail = `Race.Doctor.${RUN_NONCE}@Clinic.RU`;
		const createRes = await app.inject({
			method: "POST",
			url: "/api/auth/invites/create",
			headers: { "x-dente-staff-token": ownerAToken },
			payload: { email: raceEmail, role: "doctor" },
		});
		assert.equal(createRes.statusCode, 200, createRes.body);
		const inviteToken = extractTokenFromInviteLink(
			z.object({ inviteLink: z.string() }).parse(createRes.json()).inviteLink,
		);

		const results = await Promise.all(
			Array.from({ length: 4 }, (_, idx) =>
				app.inject({
					method: "POST",
					url: "/api/auth/invites/accept",
					payload: {
						token: inviteToken,
						fullName: `Параллельный Врач ${idx}`,
						password: "StrongPassword2026!",
						// Без PIN — проверяем опциональность PIN на сервере
					},
				}),
			),
		);

		const okResponses = results.filter((r) => r.statusCode === 200);
		const conflictResponses = results.filter((r) => r.statusCode === 409);
		assert.equal(okResponses.length, 1, `Ожидался ровно 1 успех 200, получено: ${results.map((r) => r.statusCode).join(",")}`);
		assert.equal(conflictResponses.length, 3, `Ожидалось 3 отказа 409, получено: ${results.map((r) => r.statusCode).join(",")}`);

		const acceptedBody = z
			.object({
				ok: z.literal(true),
				clinicToken: z.string().min(1),
				staffToken: z.string().min(1),
				user: z.object({ id: z.string().uuid(), organizationId: z.literal(ORG_A_ID), email: z.string() }),
			})
			.parse(okResponses[0]?.json());
		assert.equal(acceptedBody.user.email, raceEmail.toLowerCase());

		// В таблице users строго 1 строка с этим email
		const dbUsers = await withTenantReadCtx(ORG_A_ID, (tx) =>
			tx
				.select({ id: users.id, pinCodeHash: users.pinCodeHash })
				.from(users)
				.where(eq(users.email, raceEmail.toLowerCase())),
		);
		assert.equal(dbUsers.length, 1);
		assert.equal(dbUsers[0]?.pinCodeHash, null);

		// Повторный preview и accept уже принятого инвайта -> 409 accepted
		const acceptedPreview = await app.inject({
			method: "GET",
			url: `/api/auth/invites/preview?token=${encodeURIComponent(inviteToken)}`,
		});
		assert.equal(acceptedPreview.statusCode, 409, acceptedPreview.body);
		assert.equal(z.object({ code: z.string() }).parse(acceptedPreview.json()).code, "accepted");

		const secondAccept = await app.inject({
			method: "POST",
			url: "/api/auth/invites/accept",
			payload: {
				token: inviteToken,
				fullName: "Повторная Попытка",
				password: "StrongPassword2026!",
				pinCode: "012345",
			},
		});
		assert.equal(secondAccept.statusCode, 409, secondAccept.body);
		assert.equal(z.object({ code: z.string() }).parse(secondAccept.json()).code, "accepted");
	});

	test("4. Холодный старт чистой клиники (solo и clinic, 0 пациентов): гонка 2×register -> 1×201 + 1×409, базовые сущности, 200 OK без NaN/500", async () => {
		for (const practiceType of ["solo", "clinic"] as const) {
			const rawEmail = `  ColdStart.${practiceType}.${RUN_NONCE}@Clinic.RU `;
			const parallelRegs = await Promise.all(
				Array.from({ length: 2 }, () =>
					app.inject({
						method: "POST",
						url: "/api/auth/register",
						payload: {
							clinicName: practiceType === "solo" ? "Кабинет Чистый Старт" : "Клиника Чистый Старт",
							ownerName: "Доктор Чистый",
							email: rawEmail,
							password: "ColdStartPassword2026!",
							practiceType,
							withDemoData: false,
						},
					}),
				),
			);

			const createdList = parallelRegs.filter((r) => r.statusCode === 201);
			const conflictList = parallelRegs.filter((r) => r.statusCode === 409);
			assert.equal(
				createdList.length,
				1,
				`[${practiceType}] Ожидался ровно 1 статус 201 при параллельном сабмите, получено: ${parallelRegs.map((r) => r.statusCode).join(",")}`,
			);
			assert.equal(
				conflictList.length,
				1,
				`[${practiceType}] Ожидался ровно 1 статус 409 при параллельном сабмите, получено: ${parallelRegs.map((r) => r.statusCode).join(",")}`,
			);

			const regData = z
				.object({
					ok: z.literal(true),
					clinicToken: z.string().min(1),
					staffToken: z.string().min(1),
					organizationId: z.string().uuid(),
					userId: z.string().uuid(),
					demoDataSeeded: z.literal(false),
				})
				.parse(createdList[0]?.json());
			createdDynamicOrgIds.push(regData.organizationId);

			// Повторная регистрация в другом регистре тоже даёт 409
			const repeatReg = await app.inject({
				method: "POST",
				url: "/api/auth/register",
				payload: {
					clinicName: "Повторная Клиника",
					ownerName: "Повтор",
					email: rawEmail.trim().toLowerCase(),
					password: "ColdStartPassword2026!",
					practiceType,
					withDemoData: false,
				},
			});
			assert.equal(repeatReg.statusCode, 409, repeatReg.body);

			// Проверяем минимальный рабочий каркас в БД: IANA timezone, 1+ кресло, 1 базовая касса, 0 фейковых пациентов
			await withTenantReadCtx(regData.organizationId, async (tx) => {
				const orgClinics = await tx
					.select({ id: clinics.id, timezone: clinics.timezone })
					.from(clinics)
					.where(eq(clinics.organizationId, regData.organizationId));
				assert.equal(orgClinics.length, 1);
				assert.ok(
					isValidIanaTimeZone(orgClinics[0]?.timezone ?? ""),
					`Невалидный IANA timezone у новой клиники: ${String(orgClinics[0]?.timezone)}`,
				);

				const orgChairs = await tx
					.select({ id: chairs.id })
					.from(chairs)
					.where(eq(chairs.organizationId, regData.organizationId));
				assert.equal(orgChairs.length, practiceType === "solo" ? 1 : 2);

				const orgBoxes = await tx
					.select({ id: cashBoxes.id, type: cashBoxes.type, isMain: cashBoxes.isMain })
					.from(cashBoxes)
					.where(eq(cashBoxes.organizationId, regData.organizationId));
				assert.ok(
					orgBoxes.some((b) => b.type === "main" && b.isMain === true),
					`У новой клиники [${practiceType}] должна быть базовая касса main`,
				);

				const orgPatients = await tx
					.select({ id: patients.id })
					.from(patients)
					.where(eq(patients.organizationId, regData.organizationId));
				assert.equal(orgPatients.length, 0, "При withDemoData=false не должно создаваться фейковых пациентов");
			});

			// Ключевые эндпоинты в абсолютно пустой клинике -> 200 OK без NaN / Division by zero / 500
			const authHeaders = {
				authorization: `Bearer ${regData.staffToken}`,
				"x-dente-staff-token": regData.staffToken,
				"x-dente-clinic-token": regData.clinicToken,
			};

			const coldStartEndpoints = [
				"/api/dashboard",
				"/api/analytics/dashboard?range=month",
				"/api/analytics/utilization?range=month",
				"/api/appointments",
				"/api/patients",
				"/api/cashbox/shift",
				"/api/cashbox/shifts",
			];

			for (const url of coldStartEndpoints) {
				const res = await app.inject({
					method: "GET",
					url,
					headers: authHeaders,
				});
				assert.equal(
					res.statusCode,
					200,
					`[${practiceType}] Холодный старт ${url} упал с HTTP ${res.statusCode}: ${res.body}`,
				);
				const payload: unknown = res.json();
				assertNoNaNInJsonTree(payload, `${practiceType}:${url}`);
			}

			// Проверяем, что после всех чтений база остаётся чистой от посторонних записей
			await withTenantReadCtx(regData.organizationId, async (tx) => {
				const countRes = await tx.execute<{ cnt: number }>(
					sql`SELECT count(*)::int AS cnt FROM patients WHERE organization_id = ${regData.organizationId}::uuid`,
				);
				assert.equal(countRes.rows[0]?.cnt ?? -1, 0);
			});
		}
	});
});
