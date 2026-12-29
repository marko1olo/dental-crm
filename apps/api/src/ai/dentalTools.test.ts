/**
 * dentalTools.test.ts — Модульное тестирование CRM-инструментов, одонтограммы и рантаймов:
 * 1. CRM и EMR (тенантная изоляция, прейскурант услуг, валидация FDI, счета в кассу 54-ФЗ).
 * 2. Печать документов и бланков (Мандат 8e).
 * 3. Матрица рантаймов web_browser vs desktop_native.
 *
 * Sweet Spot 200-300 строк (Мандат 8b / 8zi).
 */

import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import { and, eq } from "drizzle-orm";
import { db as apiDb, type TenantDb } from "../db/client.js";
import { generatedDocuments, organizations, patients } from "../db/schema.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../tests/support/fixtureOrganizations.js";
import {
	c1c4ToolsRegistry,
	configuratorToolsRegistry,
	createAppointmentTool,
	createInvoiceDraftTool,
	crmCoreMetaToolsRegistry,
	dentalToolsRegistry,
	desktopSystemTools,
	executeDentalTool,
	getDentalTools,
	getPatientEmrTool,
	handlePrintDocument,
	handleSearchServices,
	handleUpdateToothStatus,
	printDocumentTool,
	searchServicesTool,
	updateToothStatusTool,
} from "./dentalTools.js";
import { databaseToolsRegistry } from "./dentalTools/databaseModules/databaseToolsRegistry.js";
import { printDocumentSchema } from "./dentalTools/databaseModules/printDocumentTool.js";

const TEST_ORG_ID = "11111111-1111-1111-1111-111111111111";
const FIXTURE_NS = "dentalToolsTest";
const PRINT_ORG_ID = fixtureUuid(FIXTURE_NS, 1);
const FOREIGN_ORG_ID = fixtureUuid(FIXTURE_NS, 2);
const PRINT_PATIENT_ID = fixtureUuid(FIXTURE_NS, 10);
const FOREIGN_PATIENT_ID = fixtureUuid(FIXTURE_NS, 11);

interface MockDbHandlers {
	select?: () => {
		from: () => {
			where: () => {
				limit: () => Promise<unknown[]>;
			};
		};
	};
	insert?: () => {
		values: () => unknown;
	};
	update?: () => {
		set: () => {
			where: () => Promise<void>;
		};
	};
}

function createMockDb(overrides?: Partial<MockDbHandlers>): TenantDb {
	const handlers: MockDbHandlers = {
		select: () => ({
			from: () => ({
				where: () => ({
					limit: async () => [],
				}),
			}),
		}),
		insert: () => ({
			values: () => ({
				returning: async () => [{ id: "inv-123" }],
			}),
		}),
		update: () => ({
			set: () => ({
				where: async () => {},
			}),
		}),
		...overrides,
	};
	return new Proxy(apiDb, {
		get(target, prop, receiver) {
			if (prop === "transaction") {
				return async <T>(fn: (tx: TenantDb) => Promise<T>): Promise<T> =>
					fn(createMockDb(overrides));
			}
			if (prop === "select" && handlers.select) return handlers.select;
			if (prop === "insert" && handlers.insert) return handlers.insert;
			if (prop === "update" && handlers.update) return handlers.update;
			return Reflect.get(target, prop, receiver);
		},
	});
}

describe("Dental Tool Arsenal — CRM, База данных и Прейскурант услуг", () => {
	before(async () => {
		await purgeFixtureOrganizations([PRINT_ORG_ID, FOREIGN_ORG_ID]);
		await withFixtureTenant(PRINT_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: PRINT_ORG_ID,
					name: "DentalTools Print Clinic",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing({ target: organizations.id });
			await tx
				.insert(patients)
				.values({
					id: PRINT_PATIENT_ID,
					organizationId: PRINT_ORG_ID,
					fullName: "Тестов Печать Пациент",
					phone: "+79990007701",
				})
				.onConflictDoNothing({ target: patients.id });
		});
		await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
			await tx
				.insert(organizations)
				.values({
					id: FOREIGN_ORG_ID,
					name: "DentalTools Foreign Clinic",
					clinicMode: "small_clinic",
				})
				.onConflictDoNothing({ target: organizations.id });
			await tx
				.insert(patients)
				.values({
					id: FOREIGN_PATIENT_ID,
					organizationId: FOREIGN_ORG_ID,
					fullName: "Чужой Пациент Тест",
					phone: "+79990007702",
				})
				.onConflictDoNothing({ target: patients.id });
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([PRINT_ORG_ID, FOREIGN_ORG_ID]);
	});

	test("search_clinic_services_and_prices: находит услуги по нормативному каталогу через мягкий фолбек", async () => {
		const mockDb = createMockDb();

		const res = await handleSearchServices(
			{ codeOrName: "A16.07.002", category: "all" },
			{ organizationId: TEST_ORG_ID, db: mockDb },
		);

		assert.strictEqual(res.found, true);
		assert.ok(res.results.some((r) => r.code === "A16.07.002" || r.serviceCode === "A16.07.002"));
		// В нормативном фолбеке цены честно null (без выдуманных хардкодов)
		assert.strictEqual(res.results[0]?.priceRub, null);
		assert.strictEqual(res.results[0]?.source, "standard_catalog");
	});

	test("get_patient_emr_and_odontogram: при отсутствии пациента возвращает честное found: false", async () => {
		const mockDb = createMockDb();

		const res = (await getPatientEmrTool.handler(
			{ patientId: "22222222-2222-2222-2222-222222222222" },
			{ organizationId: TEST_ORG_ID, db: mockDb },
		)) as { found: boolean; message?: string };

		assert.strictEqual(res.found, false);
		assert.ok(res.message?.includes("не найден в базе данных"));
	});

	test("update_tooth_status: валидирует номера зубов FDI 11-48 и 51-85", async () => {
		const mockDb = createMockDb();

		// Корректный зуб 26
		const validRes = await handleUpdateToothStatus(
			{
				patientId: "22222222-2222-2222-2222-222222222222",
				confirmed: true,
				toothNumber: 26,
				state: "filling",
				surfaces: ["O", "M"],
			},
			{ organizationId: TEST_ORG_ID, db: mockDb },
		);
		assert.strictEqual(validRes.success, true);
		assert.strictEqual(validRes.toothNumber, 26);
		assert.strictEqual(validRes.newState, "Filled");

		// Некорректный номер зуба 99 должен выбрасывать клиническую ошибку
		await assert.rejects(async () => {
			await handleUpdateToothStatus(
				{
					patientId: "22222222-2222-2222-2222-222222222222",
					confirmed: true,
					toothNumber: 99,
					state: "caries",
				},
				{ organizationId: TEST_ORG_ID, db: mockDb },
			);
		}, /Недопустимый номер зуба/);
	});

	test("create_invoice_draft: вычисляет сумму и применяет скидку врача", async () => {
		const mockDb = createMockDb();

		const res = (await createInvoiceDraftTool.handler(
			{
				patientId: "22222222-2222-2222-2222-222222222222",
				confirmed: true,
				items: [
					{ title: "Анестезия инфильтрационная", priceRub: 800, quantity: 1 },
					{ title: "Лечение кариеса зуба 16", priceRub: 4500, quantity: 1 },
				],
				discountRub: 300,
			},
			{ organizationId: TEST_ORG_ID, db: mockDb },
		)) as { success: boolean; subtotalRub: number; discountRub: number; totalAmountRub: number };

		assert.strictEqual(res.success, true);
		assert.strictEqual(res.subtotalRub, 5300);
		assert.strictEqual(res.discountRub, 300);
		assert.strictEqual(res.totalAmountRub, 5000);
	});

	test("print_document: разделяет поведение для web_browser и desktop_native и блокирует чужого пациента (PG18)", async () => {
		// Web browser
		const webRes = await handlePrintDocument(
			printDocumentSchema.parse({
				documentType: "form_043",
				patientId: PRINT_PATIENT_ID,
				format: "pdf",
			}),
			{ organizationId: PRINT_ORG_ID, userRole: "doctor", runtimeMode: "web_browser" },
		);
		assert.strictEqual(webRes.success, true);
		assert.ok(webRes.documentId.length > 0);
		assert.strictEqual(webRes.actionDirective, "TRIGGER_BROWSER_PRINT");

		// Desktop native
		const deskRes = await handlePrintDocument(
			printDocumentSchema.parse({
				documentType: "form_043",
				patientId: PRINT_PATIENT_ID,
				format: "pdf",
			}),
			{ organizationId: PRINT_ORG_ID, userRole: "doctor", runtimeMode: "desktop_native" },
		);
		assert.strictEqual(deskRes.success, true);
		assert.ok(deskRes.documentId.length > 0);
		assert.strictEqual(deskRes.actionDirective, "DESKTOP_PRINT_DISPATCHED");

		// Семантические алиасы: dental_medical_card & clinical_record_entry (Мандат 8x)
		const cardRes = await handlePrintDocument(
			{
				documentType: "dental_medical_card",
				patientId: PRINT_PATIENT_ID,
				format: "pdf",
			},
			{ organizationId: PRINT_ORG_ID, userRole: "doctor", runtimeMode: "web_browser" },
		);
		assert.strictEqual(cardRes.success, true);
		assert.strictEqual(cardRes.documentType, "dental_medical_card");
		assert.strictEqual(cardRes.actionDirective, "TRIGGER_BROWSER_PRINT");
		assert.match(cardRes.printJobId, /^job_\d+_[0-9a-f]{8}$/);

		const entryRes = await handlePrintDocument(
			{
				documentType: "clinical_record_entry",
				patientId: PRINT_PATIENT_ID,
				format: "pdf",
			},
			{ organizationId: PRINT_ORG_ID, userRole: "doctor", runtimeMode: "web_browser" },
		);
		assert.strictEqual(entryRes.success, true);
		assert.strictEqual(entryRes.documentType, "clinical_record_entry");
		assert.strictEqual(entryRes.actionDirective, "TRIGGER_BROWSER_PRINT");
		assert.match(entryRes.printJobId, /^job_\d+_[0-9a-f]{8}$/);

		// Негативный BOLA-кейс: пациент чужой организации должен быть отклонён без вставок в БД
		const foreignRes = await handlePrintDocument(
			{
				documentType: "dental_medical_card",
				patientId: FOREIGN_PATIENT_ID,
				format: "pdf",
			},
			{ organizationId: PRINT_ORG_ID, userRole: "doctor", runtimeMode: "web_browser" },
		);
		assert.strictEqual(foreignRes.success, false);
		assert.strictEqual(foreignRes.code, "DOCUMENT_PERSIST_FAILED");
		assert.strictEqual(foreignRes.actionDirective, "NONE");
		assert.strictEqual(foreignRes.documentId, "");
		assert.strictEqual(foreignRes.downloadUrl, "");

		const leakedInPrintOrg = await withFixtureTenant(PRINT_ORG_ID, async (tx) =>
			tx
				.select({ id: generatedDocuments.id })
				.from(generatedDocuments)
				.where(
					and(
						eq(generatedDocuments.organizationId, PRINT_ORG_ID),
						eq(generatedDocuments.patientId, FOREIGN_PATIENT_ID),
					),
				),
		);
		assert.strictEqual(leakedInPrintOrg.length, 0);

		const leakedInForeignOrg = await withFixtureTenant(FOREIGN_ORG_ID, async (tx) =>
			tx
				.select({ id: generatedDocuments.id })
				.from(generatedDocuments)
				.where(
					and(
						eq(generatedDocuments.organizationId, FOREIGN_ORG_ID),
						eq(generatedDocuments.patientId, FOREIGN_PATIENT_ID),
					),
				),
		);
		assert.strictEqual(leakedInForeignOrg.length, 0);
	});
});

describe("Dental Tool Arsenal — Матрица рантаймов web_browser vs desktop_native", () => {
	test("getDentalTools: фильтрует инструменты по рантайму без дублей и соответствует составу реестров", () => {
		const webTools = getDentalTools("web_browser");
		const deskTools = getDentalTools("desktop_native");

		const registryNames = dentalToolsRegistry.map((entry) => entry.name);
		assert.strictEqual(
			new Set(registryNames).size,
			registryNames.length,
			"В dentalToolsRegistry обнаружены дублирующиеся имена инструментов",
		);
		const registryNameSet = new Set(registryNames);

		for (const subRegistry of [
			databaseToolsRegistry,
			configuratorToolsRegistry,
			c1c4ToolsRegistry,
			crmCoreMetaToolsRegistry,
			desktopSystemTools,
		]) {
			for (const entry of subRegistry) {
				assert.ok(
					registryNameSet.has(entry.name),
					`Инструмент ${entry.name} из подреестра отсутствует в dentalToolsRegistry`,
				);
			}
		}

		const expectedWebNames = dentalToolsRegistry
			.filter((entry) => entry.supportedModes.includes("web_browser"))
			.map((entry) => entry.name);
		const expectedDeskNames = dentalToolsRegistry
			.filter((entry) => entry.supportedModes.includes("desktop_native"))
			.map((entry) => entry.name);

		assert.ok(webTools.length >= 41, `Ожидалось >= 41 web-инструментов, получено ${webTools.length}`);
		assert.ok(deskTools.length > webTools.length, "desktop_native должен содержать больше инструментов, чем web_browser");
		assert.deepStrictEqual(webTools.map((t) => t.function.name), expectedWebNames);
		assert.deepStrictEqual(deskTools.map((t) => t.function.name), expectedDeskNames);

		for (const tools of [webTools, deskTools]) {
			const names = tools.map((t) => t.function.name);
			assert.strictEqual(new Set(names).size, names.length, "В выгрузке getDentalTools обнаружены дубли имён");
			for (const tool of tools) {
				assert.ok(
					tool.function.description.trim().length > 0,
					`Пустое описание у инструмента ${tool.function.name}`,
				);
				assert.strictEqual(
					tool.function.parameters.type,
					"object",
					`parameters.type должен быть object у ${tool.function.name}`,
				);
				assert.ok(
					typeof tool.function.parameters.properties === "object" &&
						tool.function.parameters.properties !== null,
					`Отсутствует parameters.properties у ${tool.function.name}`,
				);
			}
		}

		assert.ok(webTools.some((t) => t.function.name === "manage_task_plan"));
		assert.ok(webTools.some((t) => t.function.name === "record_treatment"));
		assert.ok(webTools.some((t) => t.function.name === "generate_clinical_protocol_entry"));
		assert.ok(!webTools.some((t) => t.function.name === "check_somatic_risks_and_contraindications"));
		assert.ok(!webTools.some((t) => t.function.name === "calculate_anesthesia"));
		assert.ok(webTools.some((t) => t.function.name === "get_patient_emr_and_odontogram"));
		assert.ok(webTools.some((t) => t.function.name === "create_appointment"));
		assert.ok(webTools.some((t) => t.function.name === "get_available_slots"));
		assert.ok(!webTools.some((t) => t.function.name === "launch_workstation_app"));
		assert.ok(!webTools.some((t) => t.function.name === "read_local_clinical_file"));

		assert.ok(deskTools.some((t) => t.function.name === "manage_task_plan"));
		assert.ok(deskTools.some((t) => t.function.name === "launch_workstation_app"));
		assert.ok(deskTools.some((t) => t.function.name === "open_patient_dropzone_folder"));
		assert.ok(deskTools.some((t) => t.function.name === "read_clinical_file"));
		assert.ok(deskTools.some((t) => t.function.name === "write_clinical_file"));
		assert.ok(deskTools.some((t) => t.function.name === "list_patient_study_directory"));
		assert.ok(deskTools.some((t) => t.function.name === "run_workstation_command"));
		assert.ok(deskTools.some((t) => t.function.name === "manage_task"));
		assert.ok(deskTools.some((t) => t.function.name === "schedule"));
		assert.ok(deskTools.some((t) => t.function.name === "capture_workstation_screen"));
		assert.ok(deskTools.some((t) => t.function.name === "call_local_mcp_tool"));
		assert.ok(deskTools.some((t) => t.function.name === "list_local_mcp_tools"));
		assert.ok(deskTools.some((t) => t.function.name === "read_local_mcp_resource"));
	});

	test("executeDentalTool: отказ при вызове desktop_native инструмента в режиме web_browser", async () => {
		// Попытка запустить ПО визиографа из браузера
		const res = (await executeDentalTool(
			"launch_workstation_app",
			{ appType: "vatech_ezdent" },
			{ organizationId: TEST_ORG_ID, runtimeMode: "web_browser" },
		)) as { success: boolean; availableInWeb: boolean; error: string };

		assert.strictEqual(res.success, false);
		assert.strictEqual(res.availableInWeb, false);
		assert.ok(res.error.includes("только в режиме локальной станции врача"));
	});

	test("executeDentalTool: успешный вызов клинического инструмента в режиме web_browser и отсутствие удалённого по 8y инструмента", async () => {
		const removedRes = (await executeDentalTool(
			"check_somatic_risks_and_contraindications",
			{
				conditions: ["Гипертония"],
				medications: [],
				allergies: [],
				plannedIntervention: "tooth_extraction",
			},
			{ organizationId: TEST_ORG_ID, runtimeMode: "web_browser" },
		)) as { success: boolean; code: string };
		assert.strictEqual(removedRes.success, false);
		assert.strictEqual(removedRes.code, "TOOL_NOT_FOUND");

		const res = (await executeDentalTool(
			"generate_clinical_protocol_entry",
			{
				toothNumber: 36,
				diagnosisMkb: "K02.1",
				complaints: "Кратковременная боль от сладкого",
			},
			{ organizationId: TEST_ORG_ID, runtimeMode: "web_browser" },
		)) as {
			toothNumber: number;
			diagnosisMkb: string;
			complaints: string;
			treatmentProtocol: string;
			fullProtocolText: string;
		};

		assert.strictEqual(res.toothNumber, 36);
		assert.strictEqual(res.diagnosisMkb, "K02.1");
		assert.strictEqual(res.complaints, "Кратковременная боль от сладкого");
		assert.ok(res.treatmentProtocol.length > 0);
		assert.ok(res.fullProtocolText.includes("Медицинская карта приёма"));
	});

	test("executeDentalTool: manage_task_plan создает план, отслеживает шаги и предотвращает зацикливание", async () => {
		// 1. Создание плана
		const createRes = (await executeDentalTool(
			"manage_task_plan",
			{
				action: "create",
				goal: "Комплексная санация и финансовый аудит",
				items: [
					{ id: "step_check", title: "Проверка зубной формулы" },
					{
						id: "step_invoice",
						title: "Формирование предварительной сметы",
						blockedBy: ["step_check"],
					},
				],
			},
			{ organizationId: TEST_ORG_ID, runtimeMode: "web_browser" },
		)) as {
			success: boolean;
			isComplete: boolean;
			actionableItems: Array<{ id: string; title: string }>;
			directive?: string;
		};

		assert.strictEqual(createRes.success, true);
		assert.strictEqual(createRes.isComplete, false);
		assert.strictEqual(createRes.actionableItems.length, 1);
		assert.strictEqual(createRes.actionableItems[0]!.id, "step_check");
		assert.ok(createRes.directive?.includes("НЕ ВЫЗЫВАЙ manage_task_plan повторно"));

		// 2. Обновление статуса первого шага
		const updateRes = (await executeDentalTool(
			"manage_task_plan",
			{
				action: "update_status",
				itemId: "step_check",
				status: "completed",
				notes: "Зубная формула актуальна",
			},
			{ organizationId: TEST_ORG_ID, runtimeMode: "web_browser" },
		)) as {
			success: boolean;
			isComplete: boolean;
			actionableItems: Array<{ id: string; title: string }>;
		};

		assert.strictEqual(updateRes.success, true);
		assert.strictEqual(updateRes.isComplete, false);
		assert.strictEqual(updateRes.actionableItems.length, 1);
		assert.strictEqual(updateRes.actionableItems[0]!.id, "step_invoice");

		// 3. Завершение последнего шага
		const finishRes = (await executeDentalTool(
			"manage_task_plan",
			{
				action: "update_status",
				itemId: "step_invoice",
				status: "completed",
				notes: "Смета согласована с пациентом",
			},
			{ organizationId: TEST_ORG_ID, runtimeMode: "web_browser" },
		)) as {
			success: boolean;
			isComplete: boolean;
			directive?: string;
		};

		assert.strictEqual(finishRes.success, true);
		assert.strictEqual(finishRes.isComplete, true);
		assert.ok(finishRes.directive?.includes("Все шаги плана завершены"));
	});
});
