import assert from "node:assert";
import { describe, test } from "node:test";
import {
	issueGeneratedDocumentInDb,
	parseDocumentPayload,
	parseTaxPaymentSnapshot,
	voidGeneratedDocumentInDb,
} from "./documentQuery.js";

/**
 * Регрессионный замок на подписанта юридически значимого документа.
 *
 * БЫЛО: documentQuery.ts писал в issued_by_user_id литерал "doctor", а в
 * voided_by_user_id — его же. Колонки объявлены как uuid с внешним ключом на
 * users.id (db/schema.ts:505 и :507), поэтому Postgres отвергал такое значение
 * с 22P02 invalid input syntax for type uuid: выдача документа падала целиком.
 *
 * Проверяется ровно то, что спроектировано: произвольная строка отвергается
 * ДО обращения к базе и с внятным объяснением, а не уходит в драйвер
 * непрозрачной ошибкой. Идентификаторы ниже намеренно несуществующие —
 * до запроса дело не доходит, guard срабатывает первым.
 */

const ORG_ID = "00000000-0000-4000-8000-000000000001";
const DOC_ID = "00000000-0000-4000-8000-000000000002";

describe("issueGeneratedDocumentInDb — подписант выдачи", () => {
	test("литерал «doctor» отвергается до запроса в базу", async () => {
		await assert.rejects(
			() =>
				issueGeneratedDocumentInDb(ORG_ID, DOC_ID, {
					issuedByUserId: "doctor",
				}),
			(error: unknown) => {
				assert.ok(error instanceof Error);
				assert.match(error.message, /issued_by_user_id/);
				assert.match(error.message, /UUID/);
				assert.match(error.message, /"doctor"/);
				return true;
			},
		);
	});

	test("любая не-UUID строка отвергается, а не только «doctor»", async () => {
		await assert.rejects(
			() =>
				issueGeneratedDocumentInDb(ORG_ID, DOC_ID, { issuedByUserId: "  " }),
			/issued_by_user_id/,
		);
		await assert.rejects(
			() =>
				issueGeneratedDocumentInDb(ORG_ID, DOC_ID, {
					issuedByUserId: "Петров Иван",
				}),
			/issued_by_user_id/,
		);
	});
});

describe("voidGeneratedDocumentInDb — подписант аннулирования", () => {
	test("литерал «doctor» отвергается до запроса в базу", async () => {
		await assert.rejects(
			() =>
				voidGeneratedDocumentInDb(ORG_ID, DOC_ID, { voidedByUserId: "doctor" }),
			(error: unknown) => {
				assert.ok(error instanceof Error);
				assert.match(error.message, /voided_by_user_id/);
				assert.match(error.message, /UUID/);
				return true;
			},
		);
	});
});

describe("отсутствие авторизованного сотрудника моделируется как null", () => {
	/**
	 * Колонка nullable по схеме, а маршрут выдачи требует токен кабинета, но не
	 * вход сотрудника. null означает «подписант не установлен» — это честнее
	 * выдуманного идентификатора. Guard обязан пропускать null дальше: документа
	 * с таким id нет, поэтому функция штатно возвращает null, а не бросает.
	 */
	test("null проходит guard и не считается ошибкой", async () => {
		const issued = await issueGeneratedDocumentInDb(ORG_ID, DOC_ID, {
			issuedByUserId: null,
		});
		assert.strictEqual(issued, null);

		const voided = await voidGeneratedDocumentInDb(ORG_ID, DOC_ID, {
			voidedByUserId: null,
		});
		assert.strictEqual(voided, null);
	});
});

describe("parseDocumentPayload & parseTaxPaymentSnapshot — сохранение расширенных полей", () => {
	test("parseTaxPaymentSnapshot сохраняет amountKopecks на платеже при частичных возвратах", () => {
		const raw = JSON.stringify({
			createdAt: "2026-10-01T10:00:00.000Z",
			taxYear: 2026,
			taxPayerInn: "770123456789",
			paymentIds: ["00000000-0000-4000-8000-000000000010"],
			fiscalReceiptKeys: ["fn-1:fd-1"],
			payments: [
				{
					id: "00000000-0000-4000-8000-000000000010",
					organizationId: ORG_ID,
					patientId: "00000000-0000-4000-8000-000000000011",
					visitId: null,
					documentId: null,
					amountRub: 1500,
					amountKopecks: 150000,
					method: "card",
					status: "paid",
					paidAt: "2026-10-01T09:55:00.000Z",
					createdAt: "2026-10-01T09:55:00.000Z",
					note: null,
				},
			],
		});
		const parsed = parseTaxPaymentSnapshot(raw);
		assert.ok(parsed, "Snapshot with amountKopecks must not be dropped");
		assert.strictEqual(parsed.payments.length, 1);
		assert.strictEqual(
			(parsed.payments[0] as { amountKopecks?: number } | undefined)?.amountKopecks,
			150000,
		);
	});

	test("parseDocumentPayload сохраняет мигрированные payloadJson с migratedContent и source", () => {
		const raw = JSON.stringify({
			migratedContent: "Содержимое импортированного протокола",
			source: "ident_archive.xml",
		});
		const parsed = parseDocumentPayload(raw);
		assert.ok(parsed, "Migrated payload must not be dropped");
		assert.strictEqual(
			(parsed as { migratedContent?: string } | null)?.migratedContent,
			"Содержимое импортированного протокола",
		);
	});
});
