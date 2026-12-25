import assert from "node:assert";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, mock, test } from "node:test";
import { eq, sql } from "drizzle-orm";
import Fastify from "fastify";
import { withTenantWriteCtx } from "../db/rls.js";
import {
	appointments,
	chairs,
	clinics,
	organizations,
	patients,
	users,
} from "../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
} from "../tests/support/fixtureOrganizations.js";
import { createTenantTestApp } from "../tests/support/tenantTestApp.js";
import { resetAuthSecretCacheForTests } from "../security/authSecret.js";
import { issueStaffSession } from "../security/staffSessionService.js";
import { hashCredential, signToken } from "../utils/cryptoHelper.js";
import * as auth from "./auth.js";

describe("auth routes", () => {
	let app: ReturnType<typeof Fastify>;
	let testIndex = 1;
	const purgeableOrgIds: string[] = [];

	function nextOrgId(purgeable = true): string {
		const id = fixtureUuid("auth.test.ts", testIndex++);
		if (purgeable) {
			purgeableOrgIds.push(id);
		}
		return id;
	}

	beforeEach(async () => {
		process.env.NODE_ENV = "test";
		process.env.AUTH_TOKEN_SECRET = "test-secret";
		resetAuthSecretCacheForTests();
		app = createTenantTestApp();
		await app.register(auth.registerAuthRoutes);
	});

	afterEach(async () => {
		await app.close();
		mock.restoreAll();
		if (purgeableOrgIds.length > 0) {
			await purgeFixtureOrganizations(purgeableOrgIds);
			purgeableOrgIds.length = 0;
		}
	});

	describe("clinic login", () => {
		test("returns 400 for missing credentials", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/clinic/login",
				payload: {},
			});
			assert.strictEqual(response.statusCode, 400);
		});

		test("returns 500 when database throws an error", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/clinic/login",
				payload: { email: "test\0@example.com", password: "password123" },
			});
			assert.strictEqual(response.statusCode, 500);
			assert.strictEqual(response.json().error, "AuthUnavailable");
		});

		test("returns 401 when organization not found", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/clinic/login",
				payload: { email: "missing_org_nonexistent@example.com", password: "password123" },
			});
			assert.strictEqual(response.statusCode, 401);
		});

		test("returns 200 and token on success", async () => {
			const orgId = nextOrgId();
			const email = "clinic_login_success@example.com";
			const password = "password123";
			const passwordHash = await hashCredential(password);

			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: orgId,
						name: "Test Org Clinic Login Success",
						loginId: email,
						passwordHash,
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: {
							name: "Test Org Clinic Login Success",
							loginId: email,
							passwordHash,
						},
					});
			});

			const response = await app.inject({
				method: "POST",
				url: "/api/auth/clinic/login",
				payload: { email, password },
			});
			assert.strictEqual(response.statusCode, 200);
			assert.strictEqual(response.json().ok, true);
			assert.ok(response.json().clinicToken);
		});
	});

	describe("staff unlock", () => {
		test("returns 401 if clinic token is missing", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/staff/unlock",
				payload: { userId: "user1", pinCode: "1234" },
			});
			assert.strictEqual(response.statusCode, 401);
			assert.strictEqual(response.json().error, "ClinicAuthRequired");
		});

		test("несуществующий сотрудник неотличим от неверного PIN", async () => {
			const orgId = nextOrgId();
			const userId = fixtureUuid("auth.test.ts", testIndex++);

			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: orgId,
						name: "Org Staff Unlock Oracle Guard",
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: { name: "Org Staff Unlock Oracle Guard" },
					});
				await tx
					.insert(users)
					.values({
						id: userId,
						organizationId: orgId,
						fullName: "Real Staff Doctor",
						role: "doctor",
						pinCodeHash: await hashCredential("1234"),
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							organizationId: orgId,
							fullName: "Real Staff Doctor",
							role: "doctor",
							pinCodeHash: await hashCredential("1234"),
							isActive: true,
						},
					});
			});

			const clinicToken = signToken(
				{ organizationId: orgId },
				"test-secret",
				60 * 60,
			);

			const missingUser = await app.inject({
				method: "POST",
				url: "/api/auth/staff/unlock",
				headers: { "x-dente-clinic-token": clinicToken },
				payload: { userId: fixtureUuid("auth.test.ts", 9999), pinCode: "1234" },
			});

			const wrongPin = await app.inject({
				method: "POST",
				url: "/api/auth/staff/unlock",
				headers: { "x-dente-clinic-token": clinicToken },
				payload: { userId, pinCode: "9999" },
			});

			assert.strictEqual(missingUser.statusCode, 401);
			assert.strictEqual(missingUser.json().error, "AuthError");
			assert.strictEqual(wrongPin.statusCode, missingUser.statusCode);
			assert.deepStrictEqual(wrongPin.json(), missingUser.json());
		});

		test("returns 200 on successful unlock", async () => {
			const orgId = nextOrgId(false);
			const userId = fixtureUuid("auth.test.ts", testIndex++);

			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: orgId,
						name: "Org Staff Unlock Success",
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: { name: "Org Staff Unlock Success" },
					});
				await tx
					.insert(users)
					.values({
						id: userId,
						organizationId: orgId,
						fullName: "Doctor Who Unlocks",
						role: "doctor",
						pinCodeHash: await hashCredential("1234"),
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							organizationId: orgId,
							fullName: "Doctor Who Unlocks",
							role: "doctor",
							pinCodeHash: await hashCredential("1234"),
							isActive: true,
						},
					});
			});

			const clinicToken = signToken(
				{ organizationId: orgId },
				"test-secret",
				60 * 60,
			);

			const response = await app.inject({
				method: "POST",
				url: "/api/auth/staff/unlock",
				headers: { "x-dente-clinic-token": clinicToken },
				payload: { userId, pinCode: "1234" },
			});
			assert.strictEqual(response.statusCode, 200);
			assert.ok(response.json().staffToken);
		});
	});

	describe("direct user login (/api/auth/login)", () => {
		test("returns 400 for missing credentials", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/login",
				payload: {},
			});
			assert.strictEqual(response.statusCode, 400);
		});

		test("returns 401 for invalid credentials", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/login",
				payload: { email: "wrong_user_login@example.com", password: "pwd" },
			});
			assert.strictEqual(response.statusCode, 401);
		});

		test("returns 200 on successful direct login", async () => {
			const orgId = nextOrgId();
			const userId = fixtureUuid("auth.test.ts", testIndex++);
			const email = "direct_user_login@example.com";
			const password = "password123";
			const passwordHash = await hashCredential(password);

			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: orgId,
						name: "Direct Login Org",
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: { name: "Direct Login Org" },
					});
				await tx
					.insert(users)
					.values({
						id: userId,
						organizationId: orgId,
						fullName: "Барабаш Сергей Васильевич",
						email,
						role: "doctor",
						passwordHash,
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							organizationId: orgId,
							fullName: "Барабаш Сергей Васильевич",
							email,
							role: "doctor",
							passwordHash,
							isActive: true,
						},
					});
			});

			const response = await app.inject({
				method: "POST",
				url: "/api/auth/login",
				payload: {
					email,
					password,
				},
			});

			assert.strictEqual(response.statusCode, 200);
			assert.strictEqual(response.json().ok, true);
			assert.ok(response.json().clinicToken);
			assert.ok(response.json().staffToken);
		});

		test("returns 200 on login with email and 6-char password", async () => {
			const orgId = nextOrgId();
			const userId = fixtureUuid("auth.test.ts", testIndex++);
			const email = "min6_user@example.com";
			const password = "pass12"; // Exactly 6 chars
			const passwordHash = await hashCredential(password);

			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: orgId,
						name: "Min 6 Password Clinic",
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: { name: "Min 6 Password Clinic" },
					});
				await tx
					.insert(users)
					.values({
						id: userId,
						organizationId: orgId,
						fullName: "Doctor Min Six",
						email,
						role: "doctor",
						passwordHash,
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							organizationId: orgId,
							fullName: "Doctor Min Six",
							email,
							role: "doctor",
							passwordHash,
							isActive: true,
						},
					});
			});

			const response = await app.inject({
				method: "POST",
				url: "/api/auth/login",
				payload: {
					identifier: email,
					password,
				},
			});

			assert.strictEqual(response.statusCode, 200);
			assert.strictEqual(response.json().ok, true);
			assert.ok(response.json().clinicToken);
			assert.ok(response.json().staffToken);
			assert.strictEqual(response.json().user.email, email);
		});

		test("returns 200 on login with phone number (formatted identifier)", async () => {
			const orgId = nextOrgId();
			const userId = fixtureUuid("auth.test.ts", testIndex++);
			const phone = "+7 (999) 765-43-21";
			const password = "phonePassword123";
			const passwordHash = await hashCredential(password);

			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: orgId,
						name: "Phone Auth Clinic",
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: { name: "Phone Auth Clinic" },
					});
				await tx
					.insert(users)
					.values({
						id: userId,
						organizationId: orgId,
						fullName: "Phone Doctor",
						phone,
						role: "doctor",
						passwordHash,
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							organizationId: orgId,
							fullName: "Phone Doctor",
							phone,
							role: "doctor",
							passwordHash,
							isActive: true,
						},
					});
			});

			// 1. Вход с точным форматированием
			const resFormatted = await app.inject({
				method: "POST",
				url: "/api/auth/login",
				payload: {
					identifier: "+7 (999) 765-43-21",
					password,
				},
			});
			assert.strictEqual(resFormatted.statusCode, 200);
			assert.strictEqual(resFormatted.json().ok, true);
			assert.strictEqual(resFormatted.json().user.id, userId);

			// 2. Вход с альтернативным написанием (89997654321)
			const resDigits = await app.inject({
				method: "POST",
				url: "/api/auth/login",
				payload: {
					identifier: "89997654321",
					password,
				},
			});
			assert.strictEqual(resDigits.statusCode, 200);
			assert.strictEqual(resDigits.json().ok, true);
			assert.strictEqual(resDigits.json().user.id, userId);
		});

		test("returns 200 on login with clinic UUID identifier", async () => {
			const orgId = nextOrgId();
			const userId = fixtureUuid("auth.test.ts", testIndex++);
			const password = "clinicOrgPassword";
			const passwordHash = await hashCredential(password);

			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: orgId,
						name: "UUID Clinic Hub",
						passwordHash,
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: { name: "UUID Clinic Hub", passwordHash },
					});
				await tx
					.insert(users)
					.values({
						id: userId,
						organizationId: orgId,
						fullName: "Hub Owner",
						role: "owner",
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							organizationId: orgId,
							fullName: "Hub Owner",
							role: "owner",
							isActive: true,
						},
					});
			});

			const response = await app.inject({
				method: "POST",
				url: "/api/auth/login",
				payload: {
					identifier: orgId,
					password,
				},
			});

			assert.strictEqual(response.statusCode, 200);
			assert.strictEqual(response.json().ok, true);
			assert.ok(response.json().clinicToken);
			assert.ok(response.json().staffToken);
			assert.strictEqual(response.json().user.id, userId);
		});

		test("returns 200 on login with clinic loginId code identifier", async () => {
			const orgId = nextOrgId();
			const userId = fixtureUuid("auth.test.ts", testIndex++);
			const clinicCode = "stom_samara_center";
			const password = "clinicCodePassword";
			const passwordHash = await hashCredential(password);

			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: orgId,
						name: "Samara Center Stom",
						loginId: clinicCode,
						passwordHash,
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: {
							name: "Samara Center Stom",
							loginId: clinicCode,
							passwordHash,
						},
					});
				await tx
					.insert(users)
					.values({
						id: userId,
						organizationId: orgId,
						fullName: "Center Director",
						role: "owner",
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							organizationId: orgId,
							fullName: "Center Director",
							role: "owner",
							isActive: true,
						},
					});
			});

			const response = await app.inject({
				method: "POST",
				url: "/api/auth/login",
				payload: {
					identifier: clinicCode,
					password,
				},
			});

			assert.strictEqual(response.statusCode, 200);
			assert.strictEqual(response.json().ok, true);
			assert.ok(response.json().clinicToken);
			assert.ok(response.json().staffToken);
			assert.strictEqual(response.json().user.id, userId);
		});
	});

	describe("zero-paywall registration (/api/auth/register)", () => {
		test("registers solo practice with 8-char password, 1 chair, autonomy flags, and demo data", async () => {
			const email = `solo_${randomUUID().slice(0, 8)}@example.com`;
			const phone = "+7 (900) 111-22-33";
			const password = "solo1234"; // 8 chars min

			const response = await app.inject({
				method: "POST",
				url: "/api/auth/register",
				payload: {
					clinicName: "Кабинет доктора Смирнова",
					ownerName: "Смирнов Петр Алексеевич",
					email,
					password,
					practiceType: "solo",
					phone,
					withDemoData: true,
				},
			});

			assert.strictEqual(response.statusCode, 201);
			const data = response.json();
			assert.strictEqual(data.ok, true);
			assert.ok(data.clinicToken);
			assert.ok(data.staffToken);
			assert.ok(data.organizationId);
			assert.ok(data.userId);
			assert.strictEqual(data.practiceType, "solo");
			assert.strictEqual(data.demoDataSeeded, true);

			// Проверяем состояние созданной организации и сущностей в базе
			await withTenantWriteCtx(data.organizationId, async (tx) => {
				const [org] = await tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, data.organizationId));
				assert.ok(org);
				assert.strictEqual(org.clinicMode, "solo_doctor");

				const [owner] = await tx
					.select()
					.from(users)
					.where(eq(users.id, data.userId));
				assert.ok(owner);
				assert.strictEqual(owner.role, "owner");
				assert.strictEqual(owner.phone, phone);
				// Mandate 8e: Doctor Autonomy flags
				assert.strictEqual(owner.canSignMedicalRecords, true);
				assert.strictEqual(owner.canManageMoney, true);
				assert.strictEqual(owner.canManageImports, true);

				// Проверяем, что для solo создан ровно 1 кабинет
				const orgChairs = await tx
					.select()
					.from(chairs)
					.where(eq(chairs.organizationId, data.organizationId));
				assert.strictEqual(orgChairs.length, 1);
				assert.strictEqual(orgChairs[0]?.name, "Основной кабинет");

				// Проверяем, что созданы демо-пациенты (4 штуки)
				const orgPatients = await tx
					.select()
					.from(patients)
					.where(eq(patients.organizationId, data.organizationId));
				assert.strictEqual(orgPatients.length, 4);

				// Проверяем, что созданы демо-записи в расписании (минимум 6 базовых + 60-дневная история аналитики)
				const orgAppointments = await tx
					.select()
					.from(appointments)
					.where(eq(appointments.organizationId, data.organizationId));
				assert.ok(
					orgAppointments.length >= 6,
					`Expected at least 6 demo appointments (baseline + 60d analytics history), got ${orgAppointments.length}`,
				);
				assert.strictEqual(orgAppointments[0]?.doctorUserId, data.userId);

				// Чистим за собой все демо-сущности в порядке внешних ключей (без хардкода неполного списка таблиц)
				// cash_operations защищена append-only триггером из DDL 0309, поэтому для teardown
				// временно включаем флаг очистки строго для удаляемой тестовой организации.
				await tx.execute(sql`SELECT set_config('app.dente_dr_restore', 'on', true)`);
				try {
					const childTablesResult = await tx.execute<{ table_name: string }>(sql`
						SELECT c.table_name
						FROM information_schema.columns c
						JOIN information_schema.tables t
						  ON t.table_schema = c.table_schema AND t.table_name = c.table_name
						WHERE c.table_schema = 'public'
						  AND t.table_type = 'BASE TABLE'
						  AND c.column_name = 'organization_id'
						  AND c.table_name NOT IN ('organizations', 'audit_events', 'clinical_audit_logs')
					`);
					let pendingTables = childTablesResult.rows.map((r) => r.table_name);
					for (let pass = 0; pass < 8 && pendingTables.length > 0; pass += 1) {
						const nextPending: string[] = [];
						for (const tbl of pendingTables) {
							await tx.execute(sql`SAVEPOINT auth_cleanup_sp`);
							try {
								await tx.execute(
									sql`DELETE FROM ${sql.identifier(tbl)} WHERE organization_id = ${data.organizationId}::uuid`,
								);
								await tx.execute(sql`RELEASE SAVEPOINT auth_cleanup_sp`);
							} catch {
								await tx.execute(sql`ROLLBACK TO SAVEPOINT auth_cleanup_sp`);
								await tx.execute(sql`RELEASE SAVEPOINT auth_cleanup_sp`);
								nextPending.push(tbl);
							}
						}
						if (nextPending.length === pendingTables.length) break;
						pendingTables = nextPending;
					}
					await tx.execute(sql`DELETE FROM organizations WHERE id = ${data.organizationId}::uuid`);
				} finally {
					await tx.execute(sql`SELECT set_config('app.dente_dr_restore', 'off', true)`);
				}
			});
		});

		test("registers clinic practice with 2 chairs and without demo data if requested", async () => {
			const email = `clinic_nodemo_${randomUUID().slice(0, 8)}@example.com`;
			const password = "clin1234"; // 8 chars min

			const response = await app.inject({
				method: "POST",
				url: "/api/auth/register",
				payload: {
					clinicName: "Стоматология ДЕНТЕ Плюс",
					ownerName: "Васильева Ольга Николаевна",
					email,
					password,
					practiceType: "clinic",
					withDemoData: false,
				},
			});

			assert.strictEqual(response.statusCode, 201);
			const data = response.json();
			assert.strictEqual(data.ok, true);
			assert.strictEqual(data.practiceType, "clinic");
			assert.strictEqual(data.demoDataSeeded, false);

			await withTenantWriteCtx(data.organizationId, async (tx) => {
				const [org] = await tx
					.select()
					.from(organizations)
					.where(eq(organizations.id, data.organizationId));
				assert.ok(org);
				assert.strictEqual(org.clinicMode, "small_clinic");

				// Для клиники создано 2 кабинета
				const orgChairs = await tx
					.select()
					.from(chairs)
					.where(eq(chairs.organizationId, data.organizationId));
				assert.strictEqual(orgChairs.length, 2);

				// Демо-пациенты и расписание не создавались
				const orgPatients = await tx
					.select()
					.from(patients)
					.where(eq(patients.organizationId, data.organizationId));
				assert.strictEqual(orgPatients.length, 0);

				const orgAppointments = await tx
					.select()
					.from(appointments)
					.where(eq(appointments.organizationId, data.organizationId));
				assert.strictEqual(orgAppointments.length, 0);

				// Чистим за собой
				await tx.execute(
					sql`DELETE FROM cash_boxes WHERE organization_id = ${data.organizationId}::uuid`,
				);
				await tx.delete(chairs).where(eq(chairs.organizationId, data.organizationId));
				await tx.delete(clinics).where(eq(clinics.organizationId, data.organizationId));
				await tx.delete(users).where(eq(users.organizationId, data.organizationId));
				await tx.delete(organizations).where(eq(organizations.id, data.organizationId));
			});
		});
	});

	describe("user profile (/api/auth/user/me)", () => {
		test("returns 401 if staff token missing", async () => {
			const response = await app.inject({
				method: "GET",
				url: "/api/auth/user/me",
			});
			assert.strictEqual(response.statusCode, 401);
		});

		test("нет демо-профиля в обход базы: неизвестный сотрудник -> 401 invalid_session", async () => {
			const unknownUserId = fixtureUuid("auth.test.ts", 9998);
			const unknownOrgId = fixtureUuid("auth.test.ts", 9997);
			const staffToken = signToken(
				{ userId: unknownUserId, organizationId: unknownOrgId },
				"test-secret",
				60 * 60,
			);
			const response = await app.inject({
				method: "GET",
				url: "/api/auth/user/me",
				headers: { "x-dente-staff-token": staffToken },
			});
			assert.strictEqual(response.statusCode, 401);
			assert.strictEqual(response.json().error, "invalid_session");
			assert.strictEqual(response.json().user, undefined);
		});

		test("returns 200 with user profile", async () => {
			const orgId = nextOrgId();
			const userId = fixtureUuid("auth.test.ts", testIndex++);

			await withTenantWriteCtx(orgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: orgId,
						name: "User Profile Org",
					})
					.onConflictDoUpdate({
						target: organizations.id,
						set: { name: "User Profile Org" },
					});
				await tx
					.insert(users)
					.values({
						id: userId,
						organizationId: orgId,
						fullName: "Jane",
						role: "admin",
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							organizationId: orgId,
							fullName: "Jane",
							role: "admin",
							isActive: true,
						},
					});
			});

			const { staffToken } = await issueStaffSession({
				organizationId: orgId,
				user: { id: userId, fullName: "Jane", role: "admin" },
				ttlSeconds: 60 * 60,
			});
			const response = await app.inject({
				method: "GET",
				url: "/api/auth/user/me",
				headers: { "x-dente-staff-token": staffToken },
			});
			assert.strictEqual(response.statusCode, 200);
			assert.strictEqual(response.json().ok, true);
			assert.strictEqual(response.json().user.id, userId);
		});
	});

	describe("права проверяются раньше тела запроса", () => {
		const SYNTHETIC_ORG_ID = fixtureUuid("auth.test.ts", 8000);
		const SYNTHETIC_USER_ID = fixtureUuid("auth.test.ts", 8001);
		const FOREIGN_ORG_ID = fixtureUuid("auth.test.ts", 8002);
		const TEST_TOKEN_SECRET = "test-secret";
		const SET_PASSWORD_URL = "/api/auth/clinic/set-password";
		const SET_PIN_URL = "/api/auth/staff/set-pin";

		let savedSetupKey: string | undefined;

		beforeEach(() => {
			savedSetupKey = process.env.ADMIN_SETUP_KEY;
			delete process.env.ADMIN_SETUP_KEY;
		});

		afterEach(() => {
			if (savedSetupKey === undefined) delete process.env.ADMIN_SETUP_KEY;
			else process.env.ADMIN_SETUP_KEY = savedSetupKey;
		});

		async function seedSyntheticFixtures(): Promise<void> {
			await withTenantWriteCtx(SYNTHETIC_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: SYNTHETIC_ORG_ID,
						name: "Synthetic Org",
					})
					.onConflictDoNothing();
				await tx
					.insert(users)
					.values({
						id: SYNTHETIC_USER_ID,
						organizationId: SYNTHETIC_ORG_ID,
						fullName: "Владелец",
						role: "owner",
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							organizationId: SYNTHETIC_ORG_ID,
							fullName: "Владелец",
							role: "owner",
							isActive: true,
						},
					});
			});
			await withTenantWriteCtx(FOREIGN_ORG_ID, async (tx) => {
				await tx
					.insert(organizations)
					.values({
						id: FOREIGN_ORG_ID,
						name: "Foreign Org",
					})
					.onConflictDoNothing();
			});
		}

		async function issueOwnerHeaders(): Promise<Record<string, string>> {
			await seedSyntheticFixtures();
			const { staffToken } = await issueStaffSession({
				organizationId: SYNTHETIC_ORG_ID,
				user: {
					id: SYNTHETIC_USER_ID,
					fullName: "Владелец",
					role: "owner",
				},
				ttlSeconds: 60 * 60,
			});
			return {
				"x-dente-clinic-token": signToken(
					{ organizationId: SYNTHETIC_ORG_ID },
					TEST_TOKEN_SECRET,
					60 * 60,
				),
				"x-dente-staff-token": staffToken,
			};
		}

		test("set-password без прав: ответ не зависит от тела и не выдаёт политику пароля", async () => {
			const payloads = [
				{},
				{ newPassword: "" },
				{ newPassword: "1" },
				{ newPassword: "достаточно-длинный-пароль" },
				{ organizationId: SYNTHETIC_ORG_ID, newPassword: "1" },
				{ newPassword: "1", adminKey: "неверный ключ установки" },
			];

			const responses = await Promise.all(
				payloads.map((payload) =>
					app.inject({ method: "POST", url: SET_PASSWORD_URL, payload }),
				),
			);

			for (const response of responses) {
				assert.strictEqual(response.statusCode, 403);
				assert.strictEqual(response.json().error, "Forbidden");
			}
			for (const response of responses.slice(1)) {
				assert.strictEqual(response.body, responses[0]?.body);
			}
			assert.ok(
				!/\d/.test(responses[0]?.body),
				`в отказе осталось число: ${responses[0]?.body}`,
			);
			assert.ok(
				!/символ/i.test(responses[0]?.body),
				`в отказе осталась политика: ${responses[0]?.body}`,
			);
		});

		test("set-pin без прав: ответ не зависит от тела и не выдаёт ни политику PIN, ни обязательные поля", async () => {
			const payloads = [
				{},
				{ userId: SYNTHETIC_USER_ID },
				{ newPin: "1234" },
				{ userId: SYNTHETIC_USER_ID, newPin: "12" },
				{ userId: SYNTHETIC_USER_ID, newPin: "abcd" },
				{ userId: SYNTHETIC_USER_ID, newPin: "1234" },
				{
					userId: "не идентификатор",
					newPin: "1234",
					adminKey: "неверный ключ установки",
				},
			];

			const responses = await Promise.all(
				payloads.map((payload) =>
					app.inject({ method: "POST", url: SET_PIN_URL, payload }),
				),
			);

			for (const response of responses) {
				assert.strictEqual(response.statusCode, 403);
				assert.strictEqual(response.json().error, "Forbidden");
			}
			for (const response of responses.slice(1)) {
				assert.strictEqual(response.body, responses[0]?.body);
			}
			assert.ok(
				!/\d/.test(responses[0]?.body),
				`в отказе осталось число: ${responses[0]?.body}`,
			);
			assert.ok(
				!/цифр/i.test(responses[0]?.body),
				`в отказе осталась политика PIN: ${responses[0]?.body}`,
			);
			assert.ok(
				!/Не указан/i.test(responses[0]?.body),
				`в отказе осталась проверка поля: ${responses[0]?.body}`,
			);
		});

		test("set-password с правами: контракт ошибок тела не изменился", async () => {
			const headers = await issueOwnerHeaders();

			const empty = await app.inject({
				method: "POST",
				url: SET_PASSWORD_URL,
				headers,
				payload: {},
			});
			assert.strictEqual(empty.statusCode, 400);
			assert.strictEqual(empty.json().error, "ValidationError");
			assert.strictEqual(
				empty.json().message,
				"Новый пароль должен быть не короче 8 символов.",
			);

			const short = await app.inject({
				method: "POST",
				url: SET_PASSWORD_URL,
				headers,
				payload: { newPassword: "1234567" },
			});
			assert.strictEqual(short.statusCode, 400);
			assert.strictEqual(short.json().error, "ValidationError");
			assert.strictEqual(
				short.json().message,
				"Новый пароль должен быть не короче 8 символов.",
			);

			const foreign = await app.inject({
				method: "POST",
				url: SET_PASSWORD_URL,
				headers,
				payload: {
					organizationId: FOREIGN_ORG_ID,
					newPassword: "достаточно-длинный-пароль",
				},
			});
			assert.strictEqual(foreign.statusCode, 403);
			assert.strictEqual(
				foreign.json().message,
				"Нельзя менять пароль чужой организации.",
			);
		});

		test("set-pin с правами: контракт ошибок тела не изменился", async () => {
			const headers = await issueOwnerHeaders();

			const empty = await app.inject({
				method: "POST",
				url: SET_PIN_URL,
				headers,
				payload: {},
			});
			assert.strictEqual(empty.statusCode, 400);
			assert.strictEqual(empty.json().error, "ValidationError");
			assert.strictEqual(empty.json().message, "Не указан сотрудник.");

			const noPin = await app.inject({
				method: "POST",
				url: SET_PIN_URL,
				headers,
				payload: { userId: SYNTHETIC_USER_ID },
			});
			assert.strictEqual(noPin.statusCode, 400);
			assert.strictEqual(
				noPin.json().message,
				"PIN должен состоять из 4–12 цифр.",
			);

			const shortPin = await app.inject({
				method: "POST",
				url: SET_PIN_URL,
				headers,
				payload: { userId: SYNTHETIC_USER_ID, newPin: "12" },
			});
			assert.strictEqual(shortPin.statusCode, 400);
			assert.strictEqual(
				shortPin.json().message,
				"PIN должен состоять из 4–12 цифр.",
			);

			const letters = await app.inject({
				method: "POST",
				url: SET_PIN_URL,
				headers,
				payload: { userId: SYNTHETIC_USER_ID, newPin: "abcd" },
			});
			assert.strictEqual(letters.statusCode, 400);
			assert.strictEqual(
				letters.json().message,
				"PIN должен состоять из 4–12 цифр.",
			);
		});

		test("охранник открывается: владелец меняет PIN сотрудника и пароль клиники (с отзывом сессий)", async () => {
			const headers = await issueOwnerHeaders();

			const pin = await app.inject({
				method: "POST",
				url: SET_PIN_URL,
				headers,
				payload: { userId: SYNTHETIC_USER_ID, newPin: "4321" },
			});
			assert.strictEqual(pin.statusCode, 200);
			assert.strictEqual(pin.json().ok, true);
			assert.strictEqual(pin.json().message, "PIN сотрудника обновлён.");

			// Смена PIN отзывает все активные сессии сотрудника — старый токен должен получить 401.
			const revokedPasswordAttempt = await app.inject({
				method: "POST",
				url: SET_PASSWORD_URL,
				headers,
				payload: { newPassword: "достаточно-длинный-пароль" },
			});
			assert.strictEqual(revokedPasswordAttempt.statusCode, 401);
			assert.strictEqual(revokedPasswordAttempt.json().error, "invalid_session");

			const freshHeaders = await issueOwnerHeaders();
			const password = await app.inject({
				method: "POST",
				url: SET_PASSWORD_URL,
				headers: freshHeaders,
				payload: { newPassword: "достаточно-длинный-пароль" },
			});
			assert.strictEqual(password.statusCode, 200);
			assert.strictEqual(password.json().ok, true);
			assert.strictEqual(password.json().message, "Пароль клиники обновлён.");
		});

		test("ключ установки читается из тела и после переноса работает так же", async () => {
			const setupKey = `dente-setup-${randomUUID()}`;
			process.env.ADMIN_SETUP_KEY = setupKey;

			const wrongKey = await app.inject({
				method: "POST",
				url: SET_PASSWORD_URL,
				payload: {
					organizationId: SYNTHETIC_ORG_ID,
					newPassword: "достаточно-длинный-пароль",
					adminKey: `${setupKey}x`,
				},
			});
			assert.strictEqual(wrongKey.statusCode, 403);
			assert.strictEqual(wrongKey.json().error, "Forbidden");

			const shortPassword = await app.inject({
				method: "POST",
				url: SET_PASSWORD_URL,
				payload: {
					organizationId: SYNTHETIC_ORG_ID,
					newPassword: "1",
					adminKey: setupKey,
				},
			});
			assert.strictEqual(shortPassword.statusCode, 400);
			assert.strictEqual(
				shortPassword.json().message,
				"Новый пароль должен быть не короче 8 символов.",
			);

			const noOrganization = await app.inject({
				method: "POST",
				url: SET_PASSWORD_URL,
				payload: {
					newPassword: "достаточно-длинный-пароль",
					adminKey: setupKey,
				},
			});
			assert.strictEqual(noOrganization.statusCode, 400);
			assert.strictEqual(
				noOrganization.json().message,
				"Не указана организация.",
			);

			const badPin = await app.inject({
				method: "POST",
				url: SET_PIN_URL,
				payload: {
					userId: SYNTHETIC_USER_ID,
					newPin: "12",
					adminKey: setupKey,
				},
			});
			assert.strictEqual(badPin.statusCode, 400);
			assert.strictEqual(
				badPin.json().message,
				"PIN должен состоять из 4–12 цифр.",
			);

			await seedSyntheticFixtures();
			const accepted = await app.inject({
				method: "POST",
				url: SET_PASSWORD_URL,
				payload: {
					organizationId: SYNTHETIC_ORG_ID,
					newPassword: "достаточно-длинный-пароль",
					adminKey: setupKey,
				},
			});
			assert.strictEqual(accepted.statusCode, 200);
			assert.strictEqual(accepted.json().ok, true);
		});
	});

	describe("SaaS body Zod validation", () => {
		const TEST_TOKEN_SECRET = "test-secret";

		test("register: empty body → 400 Заполните все поля", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/register",
				payload: {},
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(response.json().message, "Заполните все поля.");
		});

		test("register: short password → 400 password policy", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/register",
				payload: {
					clinicName: "Клиника",
					ownerName: "Владелец",
					email: "owner@example.com",
					password: "short",
				},
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(
				response.json().message,
				"Пароль должен быть не короче 8 символов.",
			);
		});

		test("register: bad ownerPin → 400 PIN policy", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/register",
				payload: {
					clinicName: "Клиника",
					ownerName: "Владелец",
					email: "owner@example.com",
					password: "long-enough-password",
					ownerPin: "12",
				},
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(
				response.json().message,
				"PIN должен состоять из 4–12 цифр.",
			);
		});

		test("login: empty body → 400 Введите email и пароль", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/login",
				payload: {},
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(response.json().message, "Введите email и пароль.");
		});

		test("invites/accept: empty body → 400 Заполните все поля", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/invites/accept",
				payload: {},
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(response.json().message, "Заполните все поля.");
		});

		test("invites/accept: short password → 400 password policy", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/invites/accept",
				payload: {
					token: "some-token",
					fullName: "Иван",
					password: "short",
					pinCode: "1234",
				},
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(
				response.json().message,
				"Пароль должен быть не короче 8 символов.",
			);
		});

		test("invites/accept: bad pinCode → 400 PIN policy", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/invites/accept",
				payload: {
					token: "some-token",
					fullName: "Иван",
					password: "long-enough-password",
					pinCode: "ab",
				},
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(
				response.json().message,
				"PIN должен состоять из 4–12 цифр.",
			);
		});

		test("invites/create: no token → 403 before body shape", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/invites/create",
				payload: {},
			});
			assert.strictEqual(response.statusCode, 403);
			assert.strictEqual(response.json().error, "Forbidden");
		});

		test("invites/create: admin token + empty body → 400 Укажите email и роль", async () => {
			const inviteOrgId = nextOrgId();
			const inviteUserId = fixtureUuid("auth.test.ts", 8101);
			await withTenantWriteCtx(inviteOrgId, async (tx) => {
				await tx
					.insert(organizations)
					.values({ id: inviteOrgId, name: "Invite Validation Org" })
					.onConflictDoUpdate({
						target: organizations.id,
						set: { name: "Invite Validation Org" },
					});
				await tx
					.insert(users)
					.values({
						id: inviteUserId,
						organizationId: inviteOrgId,
						fullName: "Admin",
						role: "owner",
						isActive: true,
					})
					.onConflictDoUpdate({
						target: users.id,
						set: {
							organizationId: inviteOrgId,
							fullName: "Admin",
							role: "owner",
							isActive: true,
						},
					});
			});
			const { staffToken } = await issueStaffSession({
				organizationId: inviteOrgId,
				user: { id: inviteUserId, fullName: "Admin", role: "owner" },
				ttlSeconds: 60 * 60,
			});
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/invites/create",
				headers: { "x-dente-staff-token": staffToken },
				payload: {},
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(response.json().message, "Укажите email и роль.");
		});

		test("update-password: no token → 401 before body", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/user/update-password",
				payload: {},
			});
			assert.strictEqual(response.statusCode, 401);
			assert.strictEqual(response.json().error, "AuthRequired");
		});

		test("update-password: token + empty body → 400", async () => {
			const staffToken = signToken(
				{ userId: "11111111-1111-4111-8111-111111111111" },
				TEST_TOKEN_SECRET,
				60 * 60,
			);
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/user/update-password",
				headers: { "x-dente-staff-token": staffToken },
				payload: {},
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(
				response.json().message,
				"Введите старый и новый пароль.",
			);
		});

		test("update-password: token + short newPassword → 400", async () => {
			const staffToken = signToken(
				{ userId: "11111111-1111-4111-8111-111111111111" },
				TEST_TOKEN_SECRET,
				60 * 60,
			);
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/user/update-password",
				headers: { "x-dente-staff-token": staffToken },
				payload: { oldPassword: "old-password", newPassword: "short" },
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(
				response.json().message,
				"Новый пароль должен быть не короче 8 символов.",
			);
		});

		test("update-pin: no token → 401 before body", async () => {
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/user/update-pin",
				payload: {},
			});
			assert.strictEqual(response.statusCode, 401);
			assert.strictEqual(response.json().error, "AuthRequired");
		});

		test("update-pin: token + empty body → 400", async () => {
			const staffToken = signToken(
				{ userId: "11111111-1111-4111-8111-111111111111" },
				TEST_TOKEN_SECRET,
				60 * 60,
			);
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/user/update-pin",
				headers: { "x-dente-staff-token": staffToken },
				payload: {},
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(
				response.json().message,
				"Введите старый и новый PIN-код.",
			);
		});

		test("update-pin: token + bad newPin → 400 PIN policy", async () => {
			const staffToken = signToken(
				{ userId: "11111111-1111-4111-8111-111111111111" },
				TEST_TOKEN_SECRET,
				60 * 60,
			);
			const response = await app.inject({
				method: "POST",
				url: "/api/auth/user/update-pin",
				headers: { "x-dente-staff-token": staffToken },
				payload: { oldPin: "1234", newPin: "12" },
			});
			assert.strictEqual(response.statusCode, 400);
			assert.strictEqual(response.json().error, "ValidationError");
			assert.strictEqual(
				response.json().message,
				"PIN должен состоять из 4–12 цифр.",
			);
		});
	});
});
