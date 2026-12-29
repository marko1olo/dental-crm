import assert from "node:assert/strict";
import { test } from "node:test";
import { and, eq, sql } from "drizzle-orm";
import { withSuperuserBypass, withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	appointments,
	cashBoxes,
	cashBoxShifts,
	cashOperations,
	chairs,
	clinics,
	crmLeads,
	dmsGuaranteeLetters,
	doctorCommissions,
	egiszBlankPermissions,
	insuranceContracts,
	inventoryItems,
	labItems,
	labOrderEvents,
	labOrders,
	organizations,
	patientInvoices,
	patients,
	payments,
	serviceCatalogItems,
	stockBatches,
	toothStates,
	treatmentItems,
	users,
	visitDiaries,
	visits,
	warehouses,
} from "../../db/schema.js";
import { seedBaseline804nServicesInDb } from "../../db/pricelistQuery.js";
import { registerAuthRoutes } from "../../routes/auth.js";
import {
	DEMO_ADMIN_ID,
	DEMO_CHAIR_1_ID,
	DEMO_CHAIR_2_ID,
	DEMO_CHAIR_3_ID,
	DEMO_CLINIC_ID,
	DEMO_DOCTOR_1_ID,
	DEMO_DOCTOR_2_ID,
	DEMO_DOCTOR_ORTHOPEDIST_ID,
	DEMO_DOCTOR_SURGEON_ID,
	DEMO_LAB_ORDER_1_ID,
	DEMO_OWNER_ID,
	DEMO_PATIENT_1_ID,
	DEMO_PATIENT_2_ID,
	DEMO_PATIENT_3_ID,
	DEMO_PATIENT_4_ID,
	DEMO_SHOWCASE_ORG_ID,
	DEMO_WAREHOUSE_ID,
	ensureDemoShowcaseTenant,
} from "../../services/demo/deepDemoSeeder.js";
import { withTxLocalRlsTesterRole } from "../support/rlsTesterRole.js";
import { createTenantTestApp } from "../support/tenantTestApp.js";

test("Demo Showcase Seeder & Multi-tenant RLS Isolation Suite (Mandates 8c, 8f, 8y, 8n)", async (t) => {
	// Включаем тестовый демо-вход на время выполнения теста
	const previousDemoEnv = process.env.DENTE_ALLOW_DEMO_LOGIN;
	const previousNodeEnv = process.env.NODE_ENV;
	process.env.DENTE_ALLOW_DEMO_LOGIN = "1";
	process.env.NODE_ENV = "test";

	t.after(() => {
		if (previousDemoEnv !== undefined) {
			process.env.DENTE_ALLOW_DEMO_LOGIN = previousDemoEnv;
		} else {
			delete process.env.DENTE_ALLOW_DEMO_LOGIN;
		}
		if (previousNodeEnv !== undefined) {
			process.env.NODE_ENV = previousNodeEnv;
		} else {
			delete process.env.NODE_ENV;
		}
	});

	await t.test("1. ensureDemoShowcaseTenant successfully seeds full real PostgreSQL demo tenant", async () => {
		// Принудительный сброс и сидирование чистого демонстрационного тенанта
		const seedResult = await ensureDemoShowcaseTenant(undefined, { forceReset: true });

		assert.equal(seedResult.organizationId, DEMO_SHOWCASE_ORG_ID);
		assert.equal(seedResult.clinicId, DEMO_CLINIC_ID);
		assert.equal(seedResult.chairsCount, 3);
		assert.equal(seedResult.staffCount, 6);
		assert.equal(seedResult.patientsCount, 4);
		assert.ok(seedResult.appointmentsCount >= 60, `Expected rich 60d appointments history, got ${seedResult.appointmentsCount}`);
		assert.equal(seedResult.leadsCount, 4);
		assert.equal(seedResult.labOrderId, DEMO_LAB_ORDER_1_ID);
		assert.equal(seedResult.warehouseId, DEMO_WAREHOUSE_ID);

		// Проверяем физическое наличие данных в БД под контекстом DEMO_SHOWCASE_ORG_ID
		await withTenantReadCtx(DEMO_SHOWCASE_ORG_ID, async (tx) => {
			// Организация
			const [org] = await tx
				.select()
				.from(organizations)
				.where(eq(organizations.id, DEMO_SHOWCASE_ORG_ID));
			assert.ok(org, "Demo organization must exist in PostgreSQL");
			assert.equal(org.name, "Стоматологическая клиника DENTE (Демо)");
			assert.equal(org.loginId, "clinic@example.com");

			// Клиника (филиал)
			const [clinic] = await tx
				.select()
				.from(clinics)
				.where(eq(clinics.id, DEMO_CLINIC_ID));
			assert.ok(clinic, "Demo clinic branch must exist");
			assert.equal(clinic.organizationId, DEMO_SHOWCASE_ORG_ID);

			// 3 кресла
			const demoChairs = await tx
				.select()
				.from(chairs)
				.where(eq(chairs.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(demoChairs.length, 3, "Demo clinic must have exactly 3 chairs");
			const chairIds = new Set(demoChairs.map((c) => c.id));
			assert.ok(chairIds.has(DEMO_CHAIR_1_ID));
			assert.ok(chairIds.has(DEMO_CHAIR_2_ID));
			assert.ok(chairIds.has(DEMO_CHAIR_3_ID));

			// 6 сотрудников (5 ролей + владелец)
			const demoStaff = await tx
				.select()
				.from(users)
				.where(eq(users.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(demoStaff.length, 6, "Must have exactly 6 staff members");
			const staffIds = new Set(demoStaff.map((u) => u.id));
			assert.ok(staffIds.has(DEMO_DOCTOR_1_ID), "Therapist must exist");
			assert.ok(staffIds.has(DEMO_DOCTOR_ORTHOPEDIST_ID), "Orthopedist must exist");
			assert.ok(staffIds.has(DEMO_DOCTOR_2_ID), "Orthodontist must exist");
			assert.ok(staffIds.has(DEMO_DOCTOR_SURGEON_ID), "Surgeon must exist");
			assert.ok(staffIds.has(DEMO_OWNER_ID), "Owner must exist");
			assert.ok(staffIds.has(DEMO_ADMIN_ID), "Administrator must exist");

			// 4 реальных пациента с каноническими ID
			const demoPatients = await tx
				.select()
				.from(patients)
				.where(eq(patients.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(demoPatients.length, 4, "Must have 4 demo patients");
			const patientIds = new Set(demoPatients.map((p) => p.id));
			assert.ok(patientIds.has(DEMO_PATIENT_1_ID));
			assert.ok(patientIds.has(DEMO_PATIENT_2_ID));
			assert.ok(patientIds.has(DEMO_PATIENT_3_ID));
			assert.ok(patientIds.has(DEMO_PATIENT_4_ID));

			// Зубные формулы (одонтограммы)
			const teeth = await tx
				.select()
				.from(toothStates)
				.where(eq(toothStates.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.ok(teeth.length >= 10, "Must have comprehensive odontogram tooth states");
			const p0Teeth = teeth.filter((t) => t.patientId === DEMO_PATIENT_1_ID);
			assert.ok(p0Teeth.some((t) => t.toothNumber === 16 && t.state === "caries"));
			assert.ok(p0Teeth.some((t) => t.toothNumber === 24 && t.state === "filling"));
			assert.ok(p0Teeth.some((t) => t.toothNumber === 36 && t.state === "pulpitis"));

			// Расписание (60 дней истории + 6 канонических на сегодня/завтра)
			const appts = await tx
				.select()
				.from(appointments)
				.where(eq(appointments.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.ok(appts.length >= 60, `Must have rich 60-day appointments history across chairs, got ${appts.length}`);
			const apptIds = new Set(appts.map((a) => a.id));
			assert.ok(apptIds.has("01a00000-0000-0000-0001-000000000001"));
			assert.ok(apptIds.has("01a00000-0000-0000-0001-000000000002"));

			// Заказ в ЗТЛ (lab_orders + lab_items + lab_order_events)
			const [labOrder] = await tx
				.select()
				.from(labOrders)
				.where(
					and(
						eq(labOrders.organizationId, DEMO_SHOWCASE_ORG_ID),
						eq(labOrders.id, DEMO_LAB_ORDER_1_ID),
					),
				);
			assert.ok(labOrder, "Lab order 01a00000-0005-0000-0000-000000000001 must exist");
			assert.equal(labOrder.status, "in_progress");
			assert.equal(Number(labOrder.priceKopecks), 1450000);

			const items = await tx
				.select()
				.from(labItems)
				.where(eq(labItems.labOrderId, DEMO_LAB_ORDER_1_ID));
			assert.equal(items.length, 1, "Lab item must be present");

			const events = await tx
				.select()
				.from(labOrderEvents)
				.where(eq(labOrderEvents.labOrderId, DEMO_LAB_ORDER_1_ID));
			assert.equal(events.length, 3, "Lab order tracking events must be present");

			// Склад и партии FEFO
			const [wh] = await tx
				.select()
				.from(warehouses)
				.where(
					and(
						eq(warehouses.organizationId, DEMO_SHOWCASE_ORG_ID),
						eq(warehouses.id, DEMO_WAREHOUSE_ID),
					),
				);
			assert.ok(wh, "Main warehouse must exist");

			const invItems = await tx
				.select()
				.from(inventoryItems)
				.where(eq(inventoryItems.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(invItems.length, 6, "Must have 6 inventory catalog items");

			const batches = await tx
				.select()
				.from(stockBatches)
				.where(eq(stockBatches.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(batches.length, 6, "Must have 6 stock batches with FEFO expiration dates");

			// Лиды
			const leads = await tx
				.select()
				.from(crmLeads)
				.where(eq(crmLeads.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(leads.length, 4, "Must have 4 CRM leads");
			assert.ok(leads.some((l) => l.name === "Ковалев Роман Викторович" && l.status === "new"));

			// ДМС договоры и гарантийные письма
			const dmsContracts = await tx
				.select()
				.from(insuranceContracts)
				.where(eq(insuranceContracts.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(dmsContracts.length, 3, "Must have 3 DMS insurance contracts");
			assert.ok(dmsContracts.some((c) => c.companyName.includes("СОГАЗ")));
			assert.ok(dmsContracts.some((c) => c.companyName.includes("Альфа")));
			assert.ok(dmsContracts.some((c) => c.companyName.includes("РЕСО")));

			const letters = await tx
				.select()
				.from(dmsGuaranteeLetters)
				.where(eq(dmsGuaranteeLetters.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(letters.length, 3, "Must have 3 DMS guarantee letters");
			assert.ok(letters.some((l) => l.insurerKey === "sogaz"));

			// Права бланков ЕГИСЗ (очищенные от СЭМД шифров)
			const egiszPerms = await tx
				.select()
				.from(egiszBlankPermissions)
				.where(eq(egiszBlankPermissions.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.ok(egiszPerms.length >= 5, "Must have at least 5 EGISZ blank permissions");
			const blankCodes = new Set(egiszPerms.map((p) => p.blankCode));
			assert.ok(blankCodes.has("Форма 043/у"), "Must have clean Форма 043/у blank code");
			assert.ok(blankCodes.has("Протокол осмотра"), "Must have clean Протокол осмотра blank code");
			assert.ok(blankCodes.has("Лучевая диагностика"), "Must have clean Лучевая диагностика blank code");
			assert.ok(blankCodes.has("Выписной эпикриз"), "Must have clean Выписной эпикриз blank code");

			// Финансовый контур и сквозная цепочка оплат (Mandate 8e, 8n)
			const commissions = await tx
				.select()
				.from(doctorCommissions)
				.where(eq(doctorCommissions.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.ok(commissions.length >= 4, `Must have at least 4 doctor commission rates seeded, got ${commissions.length}`);
			const therapistComm = commissions.find((c) => c.userId === DEMO_DOCTOR_1_ID);
			assert.ok(therapistComm, "Therapist commission must exist");
			assert.equal(Number(therapistComm.commissionPct), 30, "Therapist commission must be 30%");

			const invoices = await tx
				.select()
				.from(patientInvoices)
				.where(eq(patientInvoices.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.ok(invoices.length >= 1, "Must have settled invoices for demo patients");
			const therapyInvoice = invoices.find((inv) => Number(inv.totalPriceKopecks) === 1850000);
			assert.ok(therapyInvoice, "Therapy invoice for 18 500 ₽ must exist");
			assert.equal(therapyInvoice.status, "paid");

			const pmts = await tx
				.select()
				.from(payments)
				.where(eq(payments.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.ok(pmts.length >= 1, "Must have completed payments for demo patients");
			const therapyPayment = pmts.find((p) => Number(p.amountKopecks) === 1850000);
			assert.ok(therapyPayment, "Therapy payment for 18 500 ₽ must exist");
			assert.equal(therapyPayment.status, "paid");

			const boxes = await tx
				.select()
				.from(cashBoxes)
				.where(eq(cashBoxes.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(boxes.length, 6, "Must have 6 canonical cash boxes seeded");

			const openShifts = await tx
				.select()
				.from(cashBoxShifts)
				.where(
					and(
						eq(cashBoxShifts.organizationId, DEMO_SHOWCASE_ORG_ID),
						eq(cashBoxShifts.status, "open"),
					),
				);
			assert.ok(openShifts.length >= 1, "Must have at least 1 open cash box shift");

			const ops = await tx
				.select()
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.ok(ops.length >= 10, `Must have income + 60d expense cash operations recorded, got ${ops.length}`);
			assert.ok(ops.some((o) => Number(o.amountKopecks) === 1850000), "Primary 18 500 ₽ therapy cash operation must exist");
			assert.ok(ops.some((o) => o.operationType === "expense"), "Expense cash operations for P&L must exist");
		});
	});

	await t.test("2. Idempotency test: calling ensureDemoShowcaseTenant again does not corrupt or duplicate rows", async () => {
		const countBefore = await withTenantReadCtx(DEMO_SHOWCASE_ORG_ID, async (tx) => {
			const rows = await tx.select({ id: appointments.id }).from(appointments).where(eq(appointments.organizationId, DEMO_SHOWCASE_ORG_ID));
			return rows.length;
		});
		const secondRun = await ensureDemoShowcaseTenant(undefined, { forceReset: false });
		assert.equal(secondRun.alreadyExisted, true, "Should report alreadyExisted on second call");

		// Проверяем, что число строк не удвоилось
		await withTenantReadCtx(DEMO_SHOWCASE_ORG_ID, async (tx) => {
			const staff = await tx
				.select()
				.from(users)
				.where(eq(users.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(staff.length, 6, "Staff count must stay exactly 6");

			const demoPatients = await tx
				.select()
				.from(patients)
				.where(eq(patients.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(demoPatients.length, 4, "Patients count must stay exactly 4");

			const appts = await tx
				.select()
				.from(appointments)
				.where(eq(appointments.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.equal(appts.length, countBefore, "Appointments count must stay identical on second call");
		});
	});

	await t.test("3. STRICT RLS ISOLATION: Production clinic MUST NEVER see demo showcase rows", async () => {
		const prodOrgId = "dce70000-7777-4000-8000-000000000001";
		const prodClinicId = "dce70000-7777-4000-8000-000000000002";
		const demoTables = [
			"patients",
			"appointments",
			"lab_orders",
			"inventory_items",
			"crm_leads",
			"chairs",
			"users",
			"payments",
			"patient_invoices",
			"doctor_commissions",
		] as const;

		// Positive control: demo showcase org sees its own rows under tx-local non-superuser role
		const demoOwnCounts = await withTxLocalRlsTesterRole(
			{ tenantId: DEMO_SHOWCASE_ORG_ID, selectTables: demoTables },
			async (tx) => {
				const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
					sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
				);
				assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });
				return {
					patients: (await tx.select({ id: patients.id }).from(patients)).length,
					appointments: (await tx.select({ id: appointments.id }).from(appointments)).length,
				};
			},
		);
		assert.ok(demoOwnCounts.patients >= 4, "Demo tenant must see its own patients under FORCE RLS");
		assert.ok(demoOwnCounts.appointments >= 60, "Demo tenant must see its own appointments under FORCE RLS");

		// Empty tenant context fails closed (0 rows)
		await withTxLocalRlsTesterRole(
			{ tenantId: "", selectTables: demoTables },
			async (tx) => {
				assert.equal((await tx.select({ id: patients.id }).from(patients)).length, 0);
				assert.equal((await tx.select({ id: appointments.id }).from(appointments)).length, 0);
			},
		);

		// Создаем тестовую боевую организацию и проверяем изоляцию под tx-local не-суперпользователем
		await withTenantWriteCtx(prodOrgId, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: prodOrgId,
					name: "Реальная Боевая Клиника (Прод-контур)",
					loginId: "real-prod@clinic.ru",
				})
				.onConflictDoNothing();

			await tx
				.insert(clinics)
				.values({
					id: prodClinicId,
					organizationId: prodOrgId,
					name: "Боевое отделение",
				})
				.onConflictDoNothing();
		});

		try {
			await withTxLocalRlsTesterRole(
				{ tenantId: prodOrgId, selectTables: demoTables },
				async (tx) => {
					const flags = await tx.execute<{ rolsuper: boolean; rolbypassrls: boolean }>(
						sql`SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`,
					);
					assert.deepEqual(flags.rows[0], { rolsuper: false, rolbypassrls: false });

					// Делаем выборки ВСЕХ доменов под контекстом боевой клиники (prodOrgId)
					// PostgreSQL FORCE RLS обязан отфильтровать все демо-строки!
					const prodPatients = await tx.select().from(patients);
					const prodAppointments = await tx.select().from(appointments);
					const prodLabOrders = await tx.select().from(labOrders);
					const prodInventory = await tx.select().from(inventoryItems);
					const prodLeads = await tx.select().from(crmLeads);
					const prodChairs = await tx.select().from(chairs);
					const prodUsers = await tx.select().from(users);
					const prodPayments = await tx.select().from(payments);
					const prodInvoices = await tx.select().from(patientInvoices);
					const prodCommissions = await tx.select().from(doctorCommissions);

					// Ни одна запись демо-тенанта НЕ МОЖЕТ присутствовать в выборке прод-клиники!
					assert.equal(prodPatients.some((p) => p.organizationId === DEMO_SHOWCASE_ORG_ID), false, "ZERO LEAK: Prod clinic must not see demo patients");
					assert.equal(prodAppointments.some((a) => a.organizationId === DEMO_SHOWCASE_ORG_ID), false, "ZERO LEAK: Prod clinic must not see demo appointments");
					assert.equal(prodLabOrders.some((l) => l.organizationId === DEMO_SHOWCASE_ORG_ID), false, "ZERO LEAK: Prod clinic must not see demo lab orders");
					assert.equal(prodInventory.some((i) => i.organizationId === DEMO_SHOWCASE_ORG_ID), false, "ZERO LEAK: Prod clinic must not see demo inventory items");
					assert.equal(prodLeads.some((l) => l.organizationId === DEMO_SHOWCASE_ORG_ID), false, "ZERO LEAK: Prod clinic must not see demo leads");
					assert.equal(prodChairs.some((c) => c.organizationId === DEMO_SHOWCASE_ORG_ID), false, "ZERO LEAK: Prod clinic must not see demo chairs");
					assert.equal(prodUsers.some((u) => u.organizationId === DEMO_SHOWCASE_ORG_ID), false, "ZERO LEAK: Prod clinic must not see demo staff users");
					assert.equal(prodPayments.some((p) => p.organizationId === DEMO_SHOWCASE_ORG_ID), false, "ZERO LEAK: Prod clinic must not see demo payments");
					assert.equal(prodInvoices.some((i) => i.organizationId === DEMO_SHOWCASE_ORG_ID), false, "ZERO LEAK: Prod clinic must not see demo invoices");
					assert.equal(prodCommissions.some((c) => c.organizationId === DEMO_SHOWCASE_ORG_ID), false, "ZERO LEAK: Prod clinic must not see demo commissions");
				},
			);
		} finally {
			// Очищаем тестовую боевую организацию
			await withTenantWriteCtx(prodOrgId, async (tx) => {
				await tx.delete(clinics).where(eq(clinics.id, prodClinicId));
				await tx.delete(organizations).where(eq(organizations.id, prodOrgId));
			});
		}
	});

	await t.test("4. Fastify HTTP Endpoints: authenticating demo credentials issues valid tokens against real DB", async () => {
		const app = createTenantTestApp();
		await registerAuthRoutes(app);

		// 1) Вход клиники: POST /api/auth/clinic/login
		const clinicLoginRes = await app.inject({
			method: "POST",
			url: "/api/auth/clinic/login",
			payload: {
				email: "clinic@example.com",
				password: "dente2026",
			},
		});

		assert.equal(clinicLoginRes.statusCode, 200, "Clinic login must succeed with 200 OK");
		const clinicJson = clinicLoginRes.json();
		assert.ok(clinicJson.clinicToken, "Must return clinicToken");
		assert.equal(
			clinicJson.clinicProfile?.organizationId,
			DEMO_SHOWCASE_ORG_ID,
			"Clinic token must point to DEMO_SHOWCASE_ORG_ID",
		);

		const clinicToken = clinicJson.clinicToken;

		// 2) Разблокировка врача по PIN: POST /api/auth/staff/unlock (Д-р Соколов А. В., PIN 1111)
		const unlockRes = await app.inject({
			method: "POST",
			url: "/api/auth/staff/unlock",
			headers: {
				"x-dente-clinic-token": clinicToken,
			},
			payload: {
				userId: DEMO_DOCTOR_1_ID,
				pinCode: "1111",
			},
		});

		assert.equal(unlockRes.statusCode, 200, "PIN unlock must succeed with 200 OK");
		const unlockJson = unlockRes.json();
		assert.ok(unlockJson.staffToken, "Must return staffToken");
		assert.equal(unlockJson.user?.id, DEMO_DOCTOR_1_ID);
		assert.equal(unlockJson.user?.fullName, "Д-р Соколов А. В.");
		assert.equal(unlockJson.user?.role, "doctor");

		// 3) Неверный PIN -> 401 AuthError
		const badUnlockRes = await app.inject({
			method: "POST",
			url: "/api/auth/staff/unlock",
			headers: {
				"x-dente-clinic-token": clinicToken,
			},
			payload: {
				userId: DEMO_DOCTOR_1_ID,
				pinCode: "9999",
			},
		});
		assert.equal(badUnlockRes.statusCode, 401, "Invalid PIN must reject with 401");

		// 4) Прямой вход врача через SaaS: POST /api/auth/login (с каноническим демо-паролем dente2026; неверный пароль -> 401)
		const badDoctorLoginRes = await app.inject({
			method: "POST",
			url: "/api/auth/login",
			payload: {
				identifier: "doctor@clinic.com",
				password: "wrong-password",
			},
		});
		assert.equal(badDoctorLoginRes.statusCode, 401, "Invalid demo doctor password must reject with 401");

		const doctorLoginRes = await app.inject({
			method: "POST",
			url: "/api/auth/login",
			payload: {
				identifier: "doctor@clinic.com",
				password: "dente2026",
			},
		});
		assert.equal(doctorLoginRes.statusCode, 200, "Doctor direct login must return 200 OK");
		const doctorJson = doctorLoginRes.json();
		assert.equal(doctorJson.user?.id, DEMO_DOCTOR_1_ID);
		assert.equal(doctorJson.user?.role, "doctor");

		// 5) Прямой вход администратора через SaaS: POST /api/auth/login
		const adminLoginRes = await app.inject({
			method: "POST",
			url: "/api/auth/login",
			payload: {
				identifier: "admin@clinic.ru",
				password: "dente2026",
			},
		});
		assert.equal(adminLoginRes.statusCode, 200, "Admin direct login must return 200 OK");
		const adminJson = adminLoginRes.json();
		assert.equal(adminJson.user?.id, DEMO_ADMIN_ID);
		assert.equal(adminJson.user?.role, "administrator");

		// 6) Эндпоинт инициализации демо-контура: POST /api/auth/demo/seed
		const seedApiRes = await app.inject({
			method: "POST",
			url: "/api/auth/demo/seed",
			payload: { forceReset: false },
		});
		assert.equal(seedApiRes.statusCode, 200, "Seed endpoint must return 200 OK");
		const seedApiJson = seedApiRes.json();
		assert.equal(seedApiJson.ok, true);
		assert.equal(seedApiJson.organizationId, DEMO_SHOWCASE_ORG_ID);

		await app.close();
	});

	await t.test("5. HM-01/02/03/18: 60d demo analytics, 1970-01-01 timeseries safety, chair load, curator funnel & Day-2 non-destructive check", async () => {
		const { buildFinancialTimeseries } = await import("../../services/reports/managerReports/financialTimeseriesBuilder.js");
		const { chairLoad, financialExecutiveSummary } = await import("../../services/reports/managerReports/index.js");
		const { fetchCuratorAnalyticsPayload } = await import("../../routes/analytics/curatorQuery.js");
		const { fetchDoctorPayrollDataset } = await import("../../routes/payrollModules/payrollDatasetQuery.js");

		const now = new Date();
		const from30 = new Date(now.getTime() - 29 * 86_400_000);
		const from1970 = new Date("1970-01-01T00:00:00Z");

		await withTenantReadCtx(DEMO_SHOWCASE_ORG_ID, async (tx) => {
			const ts30 = await buildFinancialTimeseries(tx, {
				organizationId: DEMO_SHOWCASE_ORG_ID,
				from: from30,
				to: now,
				timeZone: "Europe/Moscow",
			});
			assert.ok(ts30.timeseries.filter((p) => p.revenueKopecks > 0).length >= 15, "30d timeseries must have rich daily revenue points");
			assert.ok(ts30.timeseries.some((p) => p.previousPeriodKopecks > 0), "30d timeseries must include previous period comparison");
			assert.ok(ts30.timeseries.some((p) => p.expensesKopecks > 0), "30d timeseries must include OPEX expenses");

			// HM-01 regression: from=1970-01-01 must NOT silently drop 2026 payments
			const ts1970 = await buildFinancialTimeseries(tx, {
				organizationId: DEMO_SHOWCASE_ORG_ID,
				from: from1970,
				to: now,
				timeZone: "Europe/Moscow",
			});
			const lastMonthBucket = ts1970.timeseries.at(-1);
			assert.ok(lastMonthBucket && lastMonthBucket.revenueKopecks > 0, "HM-01: 1970-01-01 range must preserve current-month revenue bucket");

			const summary = await financialExecutiveSummary({ organizationId: DEMO_SHOWCASE_ORG_ID, from: from30, to: now }, tx);
			assert.equal(summary.isEmpty, false);
			assert.ok(Number(summary.totalRevenueKopecks) > 500_000_00, "30d revenue must exceed 500 000 ₽");
			assert.ok(summary.paymentBreakdown.cash.amountKopecks > 0, "cash breakdown must be non-zero");
			assert.ok(summary.paymentBreakdown.card.amountKopecks > 0, "card breakdown must be non-zero");
			assert.ok(summary.paymentBreakdown.sbp.amountKopecks > 0, "sbp/online breakdown must be non-zero");
			assert.ok(summary.paymentBreakdown.deposit.amountKopecks > 0, "deposit breakdown must be non-zero");

			const occ = await chairLoad({ organizationId: DEMO_SHOWCASE_ORG_ID, from: from30, to: now }, {}, tx);
			const chairRows = occ.rows;
			assert.equal(chairRows.length, 3);
			for (const ch of chairRows) {
				assert.notEqual(ch.utilization, null, `Chair ${ch.chairName} utilization must not be null`);
				if (ch.utilization === null) continue;
				const pct = Math.round(ch.utilization * 100);
				assert.ok(pct >= 45 && pct <= 98, `Chair ${ch.chairName} occupancy should be realistic (45-98%), got ${pct}%`);
			}

			const curator = await fetchCuratorAnalyticsPayload(DEMO_SHOWCASE_ORG_ID, {}, tx);
			assert.ok(curator.queue.length >= 6, `Curator funnel must have >=6 treatment plans, got ${curator.queue.length}`);

			const docPay = await fetchDoctorPayrollDataset({
				orgId: DEMO_SHOWCASE_ORG_ID,
				resolvedDocId: DEMO_DOCTOR_1_ID,
				fromStr: from30.toISOString().slice(0, 10),
				toStr: now.toISOString().slice(0, 10),
				fromDate: from30,
				toDate: now,
				tx,
			});
			assert.ok(docPay.shiftsCount > 0 && docPay.completedServices.length >= 10, "Therapist 30d payroll dataset must be populated");

			const labWithCost = await tx.select({ labCostKopecks: labOrders.labCostKopecks }).from(labOrders).where(eq(labOrders.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.ok(labWithCost.every((l) => Number(l.labCostKopecks ?? 0) > 0), "HM-18: All demo lab orders must have labCostKopecks > 0");

			// Clean demo catalog & clinical copy invariants (no unreferenced inactive dups, no accumulation on repeated replace:true,
			// no wrong implant code on tooth 11, no K02.1 on ortho/implant/hygiene, no brands)
			const demoCatalogRows = await tx
				.select({ id: serviceCatalogItems.id, code: serviceCatalogItems.code, isActive: serviceCatalogItems.isActive })
				.from(serviceCatalogItems)
				.where(eq(serviceCatalogItems.organizationId, DEMO_SHOWCASE_ORG_ID));
			const inactiveBefore = demoCatalogRows.filter((r) => !r.isActive).length;
			const activeCatalogIds = new Set(demoCatalogRows.filter((r) => r.isActive).map((r) => r.id));
			assert.equal(activeCatalogIds.size, 34, "Demo clinic must keep all 34 active baseline services (BASELINE_804N_PRICELIST_SERVICES)");
			const implantCrownCodeIds = new Set(
				demoCatalogRows.filter((r) => r.code === "A16.07.006.004").map((r) => r.id),
			);

			const unrefInactiveResult = await tx.execute(sql`
				SELECT count(*)::int AS cnt
				FROM service_catalog_items AS s
				WHERE s.organization_id = ${DEMO_SHOWCASE_ORG_ID}::uuid
					AND s.is_active = false
					AND NOT EXISTS (SELECT 1 FROM treatment_items AS t WHERE t.organization_id = s.organization_id AND t.service_id = s.id)
					AND NOT EXISTS (SELECT 1 FROM procedure_tech_cards AS p WHERE p.organization_id = s.organization_id AND p.service_id = s.id)
					AND NOT EXISTS (SELECT 1 FROM procedure_material_rules AS m WHERE m.organization_id = s.organization_id AND m.service_id = s.id)
					AND NOT EXISTS (SELECT 1 FROM clinic_service_price_overrides AS o WHERE o.organization_id = s.organization_id AND o.service_id = s.id)
					AND NOT EXISTS (SELECT 1 FROM country_fiscal_codes AS c WHERE c.organization_id = s.organization_id AND c.service_catalog_item_id = s.id)
					AND NOT EXISTS (SELECT 1 FROM patient_abonements AS a WHERE a.organization_id = s.organization_id AND a.service_catalog_item_id = s.id)
			`);
			const unrefInactiveCount = Number((unrefInactiveResult.rows[0] as { cnt?: number } | undefined)?.cnt ?? 0);
			assert.equal(unrefInactiveCount, 0, `No unreferenced inactive catalog duplicates may remain, found ${unrefInactiveCount}`);

			const demoTreatmentItems = await tx
				.select({ title: treatmentItems.title, toothCode: treatmentItems.toothCode, serviceId: treatmentItems.serviceId })
				.from(treatmentItems)
				.where(eq(treatmentItems.organizationId, DEMO_SHOWCASE_ORG_ID));
			for (const item of demoTreatmentItems) {
				if (item.serviceId) {
					assert.ok(activeCatalogIds.has(item.serviceId), `Treatment item "${item.title}" must reference an active catalog row`);
				}
				if (item.toothCode === "11" && item.serviceId) {
					assert.equal(
						implantCrownCodeIds.has(item.serviceId),
						false,
						"Natural tooth 11 crown must NOT link to implant code A16.07.006.004",
					);
				}
			}

			const demoVisits = await tx
				.select({ complaint: visits.complaint, diagnosis: visits.diagnosis })
				.from(visits)
				.where(eq(visits.organizationId, DEMO_SHOWCASE_ORG_ID));
			for (const v of demoVisits) {
				if (v.complaint && /ортодонт|имплантац|гигиен|налет|налёт|коронк/i.test(v.complaint)) {
					assert.equal(
						/K02\.1|К02\.1/i.test(v.diagnosis ?? ""),
						false,
						`Non-caries visit "${v.complaint}" must not carry K02.1 diagnosis (got "${v.diagnosis}")`,
					);
				}
			}

			const expenseComments = await tx
				.select({ reasonText: cashOperations.reasonText })
				.from(cashOperations)
				.where(eq(cashOperations.organizationId, DEMO_SHOWCASE_ORG_ID));
			assert.ok(
				expenseComments.some((row) => (row.reasonText ?? "").includes("пломбировочных композитов")),
				"Expected brand-free composite expense reasonText to be persisted",
			);
			assert.ok(
				expenseComments.some((row) => (row.reasonText ?? "").includes("геосервисах")),
				"Expected brand-free marketing expense reasonText to be persisted",
			);
			for (const row of expenseComments) {
				assert.equal(/Filtek|Яндекс\.Карты/i.test(row.reasonText ?? ""), false, `Unexpected brand in expense reasonText: ${row.reasonText}`);
			}

			const diaries = await tx
				.select({ anamnesis: visitDiaries.anamnesis })
				.from(visitDiaries)
				.where(eq(visitDiaries.organizationId, DEMO_SHOWCASE_ORG_ID));
			for (const d of diaries) {
				assert.equal(/Амоксиклав/i.test(d.anamnesis ?? ""), false, `Unexpected brand in diary anamnesis: ${d.anamnesis}`);
			}

			return { inactiveBefore };
		}).then(async ({ inactiveBefore }) => {
			// Verify repeated replace:true seed does not accumulate inactive duplicates
			await withTenantWriteCtx(DEMO_SHOWCASE_ORG_ID, async (tx) => {
				await seedBaseline804nServicesInDb(DEMO_SHOWCASE_ORG_ID, { replace: true }, tx);
				const afterReplace = await tx
					.select({ isActive: serviceCatalogItems.isActive })
					.from(serviceCatalogItems)
					.where(eq(serviceCatalogItems.organizationId, DEMO_SHOWCASE_ORG_ID));
				assert.equal(
					afterReplace.filter((r) => r.isActive).length,
					34,
					"Repeated replace:true must keep all 34 active baseline services",
				);
				assert.equal(
					afterReplace.filter((r) => !r.isActive).length,
					inactiveBefore,
					"Repeated replace:true must NOT accumulate extra inactive catalog rows",
				);
			});
		});
	});
});
