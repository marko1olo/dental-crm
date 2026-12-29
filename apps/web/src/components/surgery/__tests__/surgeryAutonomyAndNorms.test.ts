/**
 * surgeryAutonomyAndNorms.test.ts — Тесты автономии хирурга, 1-клик норм и мягкого овердрафта (Мандаты 8e, 8n).
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DENTAL_IMPLANTATION_NORM_TEXT,
	SIMPLE_EXTRACTION_NORM_TEXT,
	COMPLEX_EXTRACTION_NORM_TEXT,
	CLOSED_SINUS_LIFT_NORM_TEXT,
	PERIOSTOTOMY_NORM_TEXT,
	SURGICAL_OPERATION_NORMS,
	evaluateWarehouseOverdraft,
	quickDeductSurgicalMaterials,
} from "../surgeryCatalogData";

describe("Surgery Autonomy & 1-Click Operation Norms (DENTE CRM)", () => {
	it("1. Dental Implantation 1-click norm matches canonical text and 35 N·см torque", () => {
		assert.ok(
			DENTAL_IMPLANTATION_NORM_TEXT.includes("первичная торк-стабильность 35 Н·см"),
			"Must contain 35 N*cm torque specification",
		);
		assert.ok(
			DENTAL_IMPLANTATION_NORM_TEXT.includes("Инфильтрационная анестезия Артикаин 1:100 000 1.7 мл"),
			"Must contain 1.7 ml articaine anesthesia",
		);
		assert.ok(
			DENTAL_IMPLANTATION_NORM_TEXT.includes("Ушивание раны шовным материалом ПГА 4-0"),
			"Must contain PGA 4-0 suture material",
		);
	});

	it("2. Surgical Operation Norms catalog has all canonical procedures with ICD-10", () => {
		const ids = SURGICAL_OPERATION_NORMS.map((n) => n.id);
		assert.ok(ids.includes("surgery_implant_standard"), "Must include implant standard norm");
		assert.ok(ids.includes("surgery_extraction_simple"), "Must include simple extraction norm");
		assert.ok(ids.includes("surgery_extraction_complex"), "Must include complex extraction norm");
		assert.ok(ids.includes("surgery_extraction_atypical"), "Must include atypical wisdom tooth norm");
		assert.ok(ids.includes("surgery_sinus_lift_closed"), "Must include closed sinus-lift norm");
		assert.ok(ids.includes("surgery_periostotomy"), "Must include emergency periostotomy norm");

		for (const norm of SURGICAL_OPERATION_NORMS) {
			assert.ok(norm.icd10.length > 0, `Norm ${norm.id} must have valid ICD-10 code`);
			assert.ok(norm.standardProtocolTextRu.length > 50, `Norm ${norm.id} must have complete clinical text`);
			assert.ok(norm.requiredMaterials.length > 0, `Norm ${norm.id} must declare required materials`);
			assert.equal(
				/Цифран|Амоксиклав|Мирамистин|Нимесил|Кетанов|Тизин|Називин/i.test(norm.postOpRecommendationsRu),
				false,
				`Norm ${norm.id} postOpRecommendationsRu must not contain drug brands`,
			);
			for (const svc of norm.order804nServices) {
				assert.notEqual(svc.code, "A16.07.011.001", `Norm ${norm.id} must not use unofficial A16.07.011.001`);
			}
		}
		const periostotomy = SURGICAL_OPERATION_NORMS.find((n) => n.id === "surgery_periostotomy");
		assert.ok(periostotomy);
		assert.equal(periostotomy.code804n, "A16.07.011");
		assert.ok(periostotomy.order804nServices.some((s) => s.code === "A16.07.012"));
	});

	it("3. Soft warehouse overdraft NEVER blocks surgery (canProceed is always true)", () => {
		const materials = [
			{ name: "Имплантат Osstem TS III", isWarehouseCritical: true },
			{ name: "Шовный материал ПГА 4-0", isWarehouseCritical: false },
		];

		const normalStatus = evaluateWarehouseOverdraft(materials, false);
		assert.equal(normalStatus.hasOverdraft, false);
		assert.equal(normalStatus.canProceed, true);

		const delayedStatus = evaluateWarehouseOverdraft(materials, true);
		assert.equal(delayedStatus.hasOverdraft, true);
		assert.equal(delayedStatus.canProceed, true, "Mandate 8e: Operation MUST NOT be blocked!");
		assert.ok(delayedStatus.detailsRu.includes("в минус"));
		assert.ok(delayedStatus.detailsRu.includes("операция не заблокирована"));
		assert.equal(delayedStatus.warningRu.includes("овердрафт"), false);
		assert.ok(delayedStatus.pendingItems.includes("Имплантат Osstem TS III"));
	});

	it("4. Suture material and alveolar dressing warehouse delays NEVER block surgery", () => {
		const surgicalMaterials = [
			{ name: "Шовный материал ПГА 4-0", isWarehouseCritical: false },
			{ name: "Антисептическая альвеолярная повязка", isWarehouseCritical: false },
		];

		const overdraftStatus = evaluateWarehouseOverdraft(
			surgicalMaterials,
			false,
			["Шовный материал ПГА 4-0", "Антисептическая альвеолярная повязка"],
		);

		assert.equal(overdraftStatus.hasOverdraft, true);
		assert.equal(overdraftStatus.canProceed, true, "Mandate 8e: Operation CANNOT be blocked!");
		assert.ok(overdraftStatus.pendingItems.includes("Шовный материал ПГА 4-0"));
		assert.ok(overdraftStatus.detailsRu.includes("операция не заблокирована"));
	});

	it("5. quickDeductSurgicalMaterials reflects real server status, soft overdraft, and honest failures", async () => {
		const origFetch = globalThis.fetch;
		const materials = [
			{ name: "Имплантат Osstem TS III", unit: "шт", quantity: 1, isWarehouseCritical: true },
			{ name: "Шовный материал ПГА 4-0", unit: "шт", quantity: 1, isWarehouseCritical: false },
		];
		const capturedRequests: Array<{ url: string; headers: Headers; body: Record<string, unknown> }> = [];
		const sampleUuid = "01945000-0000-7000-8000-000000000501";
		const stableKey = "01945000-0000-7000-8000-000000000999";

		try {
			// (a) HTTP 200 normal deduction + strict body contract + caller idempotencyKey
			globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
				const parsed = JSON.parse(typeof init?.body === "string" ? init.body : "{}") as Record<string, unknown>;
				capturedRequests.push({ url, headers: new Headers(init?.headers), body: parsed });
				return new Response(JSON.stringify({ success: true, isOverdraft: false }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				});
			}) as typeof fetch;

			const normalResult = await quickDeductSurgicalMaterials({
				materials,
				hasWarehouseDelay: false,
				operationTitle: "Дентальная имплантация",
				organizationId: "org-must-not-be-sent",
				protocolId: "surgery_implant_standard",
				implantBrand: "Straumann",
				sutureMaterial: "ПГА 4-0",
				toothNumber: 0,
				visitId: "   ",
				idempotencyKey: stableKey,
			});
			assert.equal(normalResult.success, true);
			assert.equal(normalResult.status, "synced");
			assert.equal(normalResult.isOverdraft, false);
			assert.equal(normalResult.deductedItems.length, 2);
			assert.equal(capturedRequests.length, 1);
			const req0 = capturedRequests[0]!;
			assert.equal(req0.url, "/api/surgery/materials/quick-deduct");
			assert.equal(req0.headers.get("Idempotency-Key"), stableKey);
			assert.equal(req0.body.bundleType, "implant");
			assert.equal("organizationId" in req0.body, false, "Strict server schema rejects organizationId");
			assert.equal("protocolId" in req0.body, false, "Strict server schema rejects top-level protocolId");
			assert.equal("implantBrand" in req0.body, false, "Strict server schema rejects top-level implantBrand");
			assert.equal("sutureMaterial" in req0.body, false, "Strict server schema rejects top-level sutureMaterial");
			assert.equal("toothNumberFdi" in req0.body, false, "Invalid toothNumber=0 must be omitted");
			assert.equal("visitId" in req0.body, false, "Blank visitId must be omitted");
			assert.ok(String(req0.body.notes).includes("Straumann"));
			assert.ok(String(req0.body.notes).includes("ПГА 4-0"));
			assert.ok(String(req0.body.notes).includes("surgery_implant_standard"));

			// (b) HTTP 200 with Soft Negative Stock (isOverdraft: true) -> honest success + overdraft
			globalThis.fetch = (async () =>
				new Response(
					JSON.stringify({
						success: true,
						isOverdraft: true,
						deductedItems: [
							{ itemName: "Имплантат", unit: "шт.", quantity: 1, isOverdraft: true },
							{ itemName: "ПГА 4-0", unit: "шт.", quantity: 1, isOverdraft: true },
						],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				)) as typeof fetch;

			const overdraftResult = await quickDeductSurgicalMaterials({
				materials,
				hasWarehouseDelay: false,
				operationTitle: "Дентальная имплантация",
				toothNumber: 36,
				visitId: sampleUuid,
			});
			assert.equal(overdraftResult.success, true);
			assert.equal(overdraftResult.status, "overdraft");
			assert.equal(overdraftResult.isOverdraft, true);
			assert.equal(overdraftResult.deductedItems.length, 2);
			assert.ok(overdraftResult.messageRu.includes("в минус"));
			assert.equal(overdraftResult.messageRu.includes("овердрафт"), false);
			assert.equal(overdraftResult.messageRu.includes("успешно"), false);

			// (c) HTTP 200 with empty server deductedItems list must NOT invent phantom deducted items
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ success: true, isOverdraft: false, deductedItems: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			const emptyServerResult = await quickDeductSurgicalMaterials({
				materials,
				operationTitle: "Дентальная имплантация",
			});
			assert.equal(emptyServerResult.success, true);
			assert.equal(emptyServerResult.deductedItems.length, 0);
			assert.equal(emptyServerResult.messageRu.includes("не найдены"), true);

			// (d) HTTP 500 -> honest failure, zero false success
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ error: "InternalServerError", message: "SQL constraint" }), {
					status: 500,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			const server500 = await quickDeductSurgicalMaterials({
				materials,
				hasWarehouseDelay: true,
				operationTitle: "Дентальная имплантация",
			});
			assert.equal(server500.success, false);
			assert.equal(server500.status, "failed");
			assert.equal(server500.httpStatus, 500);
			assert.equal(server500.isOverdraft, false);
			assert.deepEqual(server500.deductedItems, []);
			assert.equal(server500.messageRu.includes("успешно"), false);
			assert.equal(server500.messageRu.includes("списаны"), false);
			assert.equal(server500.messageRu.includes("SQL"), false);
			assert.equal(server500.messageRu.includes("500"), false);

			// (e) HTTP 401 and 403 -> honest failure
			for (const status of [401, 403] as const) {
				globalThis.fetch = (async () =>
					new Response(JSON.stringify({ error: status === 401 ? "Unauthorized" : "Forbidden" }), {
						status,
						headers: { "Content-Type": "application/json" },
					})) as typeof fetch;
				const authFail = await quickDeductSurgicalMaterials({
					materials,
					operationTitle: "Дентальная имплантация",
				});
				assert.equal(authFail.success, false, `HTTP ${status} must return success: false`);
				assert.equal(authFail.status, "failed");
				assert.equal(authFail.httpStatus, status);
				assert.deepEqual(authFail.deductedItems, []);
				assert.equal(authFail.messageRu.includes("списаны"), false);
				assert.equal(authFail.messageRu.includes("успешно"), false);
			}

			// (f) Network failure (fetch throws) -> honest failure
			globalThis.fetch = (async () => {
				throw new TypeError("fetch failed");
			}) as typeof fetch;
			const networkFail = await quickDeductSurgicalMaterials({
				materials,
				hasWarehouseDelay: true,
				operationTitle: "Дентальная имплантация",
			});
			assert.equal(networkFail.success, false);
			assert.equal(networkFail.status, "failed");
			assert.equal(networkFail.errorCode, "NETWORK_ERROR");
			assert.deepEqual(networkFail.deductedItems, []);
			assert.equal(networkFail.messageRu.includes("списаны"), false);
			assert.equal(networkFail.messageRu.includes("успешно"), false);

			// (g) Malformed JSON on HTTP 200 -> honest failure
			globalThis.fetch = (async () => new Response("not-json", { status: 200 })) as typeof fetch;
			const badJson = await quickDeductSurgicalMaterials({
				materials,
				operationTitle: "Дентальная имплантация",
			});
			assert.equal(badJson.success, false);
			assert.equal(badJson.status, "failed");
			assert.equal(badJson.errorCode, "INVALID_RESPONSE_JSON");
			assert.deepEqual(badJson.deductedItems, []);

			// (g2) HTTP 200 with invalid schema shape -> honest failure
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ isOverdraft: "yes" }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			const badSchema = await quickDeductSurgicalMaterials({
				materials,
				operationTitle: "Дентальная имплантация",
			});
			assert.equal(badSchema.success, false);
			assert.equal(badSchema.status, "failed");
			assert.equal(badSchema.errorCode, "INVALID_RESPONSE_SCHEMA");
			assert.deepEqual(badSchema.deductedItems, []);

			// (h) HTTP 200 with success: false -> honest failure
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ success: false, messageRu: "Склад временно недоступен." }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;
			const declined = await quickDeductSurgicalMaterials({
				materials,
				operationTitle: "Дентальная имплантация",
			});
			assert.equal(declined.success, false);
			assert.equal(declined.status, "failed");
			assert.equal(declined.errorCode, "DEDUCTION_DECLINED");
			assert.equal(declined.messageRu, "Склад временно недоступен.");
			assert.deepEqual(declined.deductedItems, []);

			// (i) Unavailable fetch -> honest failure
			// @ts-expect-error simulating environment without global fetch
			globalThis.fetch = undefined;
			const noFetch = await quickDeductSurgicalMaterials({
				materials,
				operationTitle: "Дентальная имплантация",
			});
			assert.equal(noFetch.success, false);
			assert.equal(noFetch.status, "failed");
			assert.equal(noFetch.errorCode, "FETCH_UNAVAILABLE");
			assert.deepEqual(noFetch.deductedItems, []);
			assert.equal(noFetch.messageRu.includes("списаны"), false);
		} finally {
			globalThis.fetch = origFetch;
		}
	});
});
