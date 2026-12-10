import assert from "node:assert";
import { after, before, describe, test } from "node:test";
import { sql } from "drizzle-orm";
import { endPool } from "../../db/client.js";
import { ClinicalTaskOwnershipError } from "../../db/clinicalTasksQuery.js";
import { organizations, patients } from "../../db/schema.js";
import { isPlainRecord } from "../../lib/safeHttpJson.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "../../tests/support/fixtureOrganizations.js";
import { ClinicalRouter } from "./ClinicalRouter.js";

/**
 * Тест бьёт по настоящей базе PG18 под FORCE RLS, а не по моку.
 *
 * Создаёт две изолированные фикстурные клиники и по одному пациенту в каждой,
 * чтобы детерминированно проверять запись в clinical_tasks, дедупликацию и
 * межтенантный отказ без пропусков (t.skip) и без опоры на чужие строки БД.
 */

const runTag = `autotest-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const ORG_ID = fixtureUuid(runTag, 1);
const PATIENT_ID = fixtureUuid(runTag, 2);
const FOREIGN_ORG_ID = fixtureUuid(runTag, 3);
const FOREIGN_PATIENT_ID = fixtureUuid(runTag, 4);

before(async () => {
	await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
	await withFixtureTenant(ORG_ID, async (tx) => {
		await tx.insert(organizations).values({
			id: ORG_ID,
			name: "Клиника Маршрутизации А",
		});
		await tx.insert(patients).values({
			id: PATIENT_ID,
			organizationId: ORG_ID,
			fullName: "Пациент Клиники А",
			birthDate: "1990-01-15",
		});
	});
	await withFixtureTenant(FOREIGN_ORG_ID, async (tx) => {
		await tx.insert(organizations).values({
			id: FOREIGN_ORG_ID,
			name: "Клиника Маршрутизации Б",
		});
		await tx.insert(patients).values({
			id: FOREIGN_PATIENT_ID,
			organizationId: FOREIGN_ORG_ID,
			fullName: "Пациент Чужой Клиники Б",
			birthDate: "1988-06-20",
		});
	});
});

after(async () => {
	await purgeFixtureOrganizations([ORG_ID, FOREIGN_ORG_ID]);
	await endPool();
});

describe("ClinicalRouter — передача между клиническими этапами", () => {
	test("задача передачи записывается в clinical_tasks и читается обратно", async () => {
		const router = new ClinicalRouter();
		const notes = `${runTag} терапия закончена`;

		const task = await router.handlePhaseCompletion(ORG_ID, {
			patientId: PATIENT_ID,
			completedPhaseCode: "PHASE_1_THERAPY",
			notes,
			toothCodes: ["11", "12"],
		});

		assert.ok(task, "handlePhaseCompletion обязан вернуть сохранённую задачу");

		assert.match(
			task.id,
			/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
		);
		assert.strictEqual(task.organizationId, ORG_ID);
		assert.strictEqual(task.patientId, PATIENT_ID);
		assert.strictEqual(task.taskType, "prosthetics_handoff");
		assert.strictEqual(task.title, "Этап II: передача в ортопедию");
		assert.strictEqual(task.status, "pending");
		assert.strictEqual(task.treatmentPlanId, null);
		assert.strictEqual(task.assignedDoctorId, null);
		assert.ok(task.createdAt !== "", "created_at должен прийти из базы");
		assert.strictEqual(
			task.description,
			`Терапевтический этап завершён по зубам: 11, 12. Комментарий: ${notes}. Требуется осмотр ортопедом перед протезированием.`,
		);

		// Главная проверка пакета: строка физически лежит в таблице.
		const raw = await withFixtureTenant(ORG_ID, (tx) =>
			tx.execute(sql`SELECT * FROM clinical_tasks WHERE id = ${task.id}::uuid`),
		);
		const rawRow = (raw.rows ?? [])[0];
		assert.ok(
			isPlainRecord(rawRow),
			"строка обязана существовать в clinical_tasks после вызова",
		);
		assert.strictEqual(String(rawRow.title), "Этап II: передача в ортопедию");
		assert.strictEqual(String(rawRow.status), "pending");
		assert.strictEqual(String(rawRow.organization_id), ORG_ID);

		// И читается обратно сервисом — это то, что увидит следующий врач.
		const seenByNextDoctor = await new ClinicalRouter().listTasks(
			ORG_ID,
			PATIENT_ID,
		);
		const found = seenByNextDoctor.find((row) => row.id === task.id);
		assert.ok(found, "listTasks обязан вернуть только что сохранённую задачу");
		assert.deepStrictEqual(found, task);
	});

	test("повторная отправка того же завершения не плодит вторую открытую задачу", async () => {
		const router = new ClinicalRouter();
		const input = {
			patientId: PATIENT_ID,
			completedPhaseCode: "PHASE_2_SURGERY",
			notes: `${runTag} двойное нажатие`,
			toothCodes: ["36"],
		};

		const first = await router.handlePhaseCompletion(ORG_ID, input);
		assert.ok(first);

		const second = await router.handlePhaseCompletion(ORG_ID, input);
		assert.ok(second);
		assert.strictEqual(
			second.id,
			first.id,
			"второе нажатие обязано вернуть ту же задачу, а не создать новую",
		);

		const count = await withFixtureTenant(ORG_ID, (tx) =>
			tx.execute(
				sql`SELECT count(*)::int AS n FROM clinical_tasks
          WHERE organization_id = ${ORG_ID}::uuid
            AND patient_id = ${PATIENT_ID}::uuid
            AND description = ${first.description}::text`,
			),
		);
		assert.strictEqual(Number((count.rows ?? [])[0]?.n), 1);
	});

	test("описание не содержит пустых разделов, когда зубы и комментарий не указаны", async () => {
		// Пробелы в комментарии и в кодах зубов — это «ничего не указано», а не данные.
		const task = await new ClinicalRouter().handlePhaseCompletion(ORG_ID, {
			patientId: PATIENT_ID,
			completedPhaseCode: "PHASE_1_THERAPY",
			notes: "   ",
			toothCodes: [" ", ""],
		});
		assert.ok(task);
		assert.strictEqual(
			task.description,
			"Терапевтический этап завершён. Требуется осмотр ортопедом перед протезированием.",
		);
	});

	test("неизвестный код этапа возвращает null и ничего не пишет", async () => {
		const countBefore = await withFixtureTenant(ORG_ID, (tx) =>
			tx.execute(
				sql`SELECT count(*)::int AS n FROM clinical_tasks WHERE organization_id = ${ORG_ID}::uuid`,
			),
		);
		const result = await new ClinicalRouter().handlePhaseCompletion(ORG_ID, {
			patientId: PATIENT_ID,
			completedPhaseCode: "UNKNOWN_PHASE",
			notes: `${runTag} неизвестный этап`,
			toothCodes: ["21"],
		});
		assert.strictEqual(result, null);
		const countAfter = await withFixtureTenant(ORG_ID, (tx) =>
			tx.execute(
				sql`SELECT count(*)::int AS n FROM clinical_tasks WHERE organization_id = ${ORG_ID}::uuid`,
			),
		);
		assert.strictEqual(
			Number((countAfter.rows ?? [])[0]?.n),
			Number((countBefore.rows ?? [])[0]?.n),
		);
	});

	test("пациент чужой клиники отклоняется, а не записывается под своей организацией", async () => {
		await assert.rejects(
			() =>
				new ClinicalRouter().handlePhaseCompletion(ORG_ID, {
					patientId: FOREIGN_PATIENT_ID,
					completedPhaseCode: "PHASE_1_THERAPY",
					notes: `${runTag} чужой пациент`,
					toothCodes: ["11"],
				}),
			(error: unknown) =>
				error instanceof ClinicalTaskOwnershipError &&
				error.field === "patientId",
		);

		const leaked = await withFixtureTenant(FOREIGN_ORG_ID, (tx) =>
			tx.execute(
				sql`SELECT count(*)::int AS n FROM clinical_tasks WHERE patient_id = ${FOREIGN_PATIENT_ID}::uuid`,
			),
		);
		assert.strictEqual(Number((leaked.rows ?? [])[0]?.n), 0);
	});
});
