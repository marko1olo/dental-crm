/**
 * Batch72 6G regression test:
 * 1. Canonical SSOT `stripForbiddenAdminSecret` / `headersInitToRecord` / `readJsonPayloadStrict`
 *    (reused from `lib/denteRequestHeaders.ts` and `lib/apiResponseHandler.ts`, zero local clones).
 * 2. `VkChannelPanel` never displays fake "Подключено" purely from `configured: true` without probe verification.
 * 3. `sterilizerEquipmentFormApi` strictly rejects malformed JSON / HTML 502 responses via `readJsonPayloadStrict`.
 * 4. Sterilization packaging & scanner copy purge per-pouch kraft tracking and `IND-CLASS5-MEDIS` brand SKU.
 */

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	headersInitToRecord,
	stripForbiddenAdminSecret,
} from "../lib/denteRequestHeaders";
import {
	HttpResponseError,
	readJsonPayloadStrict,
} from "../lib/apiResponseHandler";
import { headersInitToRecord as emrHeadersInitToRecord } from "../services/emrApi";
import { stripForbiddenAdminSecret as settingsStripAdminSecret } from "../services/settingsApi";
import { fetchSterilizerEquipmentsApi } from "../components/sanpin/sterilizerEquipment/sterilizerEquipmentFormApi";
import {
	resolveVkConnectionBadgeState,
	VkChannelPanel,
} from "../features/settings-onboarding/sections/integrations/VkChannelPanel";
import { HardwareScanner } from "../services/hardware/hardwareScannerModules/hardwareScannerEngine";
import { ScannerHeader } from "../components/settings/hardware/scanner/ScannerHeader";
import { PrinterSanpinForm } from "../components/settings/hardware/printer/PrinterSanpinForm";
import { InventoryOperationsQuickGroup } from "../components/inventory/operationsMenu/InventoryOperationsQuickGroup";
import { calculateBatchStockDeduction } from "../components/sanpin/sanpinCatalogData";

const originalFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

describe("Batch72 — API SSOT headers, strict JSON, honest VK status & sterilization copy", () => {
	it("1. strips x-dente-admin-secret in every case and HeadersInit shape via single SSOT without mutating source", () => {
		assert.equal(emrHeadersInitToRecord, headersInitToRecord);
		assert.equal(settingsStripAdminSecret, stripForbiddenAdminSecret);

		const headersObj = new Headers({
			"x-dente-admin-secret": "s1",
			"X-DENTE-ADMIN-SECRET": "s2",
			Accept: "application/json",
		});
		const fromObj = stripForbiddenAdminSecret(headersObj);
		assert.deepEqual(fromObj, { accept: "application/json" });
		assert.equal(headersObj.has("x-dente-admin-secret"), true);

		const tuples: [string, string][] = [
			["x-dente-admin-secret", "lower"],
			["X-DENTE-ADMIN-SECRET", "upper"],
			["X-Dente-Admin-Secret", "mixed"],
			["Idempotency-Key", "01950000-0000-7000-8000-000000000072"],
		];
		const fromTuples = stripForbiddenAdminSecret(tuples);
		assert.deepEqual(fromTuples, {
			"Idempotency-Key": "01950000-0000-7000-8000-000000000072",
		});
		assert.equal(tuples.length, 4);

		const plain: Record<string, string> = {
			"X-DENTE-ADMIN-SECRET": "upper",
			"x-DeNtE-AdMiN-SeCrEt": "weird-case",
			Accept: "application/json",
		};
		const fromPlain = stripForbiddenAdminSecret(plain);
		assert.deepEqual(fromPlain, { Accept: "application/json" });
		assert.equal(plain["X-DENTE-ADMIN-SECRET"], "upper");

		const pollutedTuples: [string, string][] = [
			["__proto__", "bad"],
			["constructor", "bad"],
			["X-Safe", "ok"],
		];
		const cleanRecord = headersInitToRecord(pollutedTuples);
		assert.deepEqual(cleanRecord, { "X-Safe": "ok" });
		assert.equal(Object.prototype.hasOwnProperty.call(cleanRecord, "__proto__"), false);
	});

	it("2. readJsonPayloadStrict & sterilizerEquipmentFormApi reject malformed JSON and HTML 502 gateways", async () => {
		const html200 = new Response("<!doctype html><html><body>Login</body></html>", {
			status: 200,
			headers: { "Content-Type": "text/html" },
		});
		await assert.rejects(
			() => readJsonPayloadStrict(html200, "Ошибка чтения аппаратов"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 200 &&
				err.message.includes("некорректный JSON-ответ сервера"),
		);

		const broken200 = new Response('{"equipments":[', {
			status: 200,
			headers: { "Content-Type": "application/json" },
		});
		await assert.rejects(
			() => readJsonPayloadStrict(broken200, "Ошибка чтения аппаратов"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 200 &&
				err.message.includes("некорректный JSON-ответ сервера"),
		);

		globalThis.fetch = (async () =>
			new Response("<html><body>502 Bad Gateway</body></html>", {
				status: 502,
				headers: { "Content-Type": "text/html" },
			})) as typeof fetch;

		await assert.rejects(
			() => fetchSterilizerEquipmentsApi(),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 502 &&
				err.message.includes("Ошибка загрузки оборудования стерилизации") &&
				!err.message.includes("некорректный JSON-ответ сервера"),
		);

		const json503 = new Response(JSON.stringify({ message: "База недоступна" }), {
			status: 503,
			headers: { "Content-Type": "application/json" },
		});
		await assert.rejects(
			() => readJsonPayloadStrict(json503, "Ошибка чтения аппаратов"),
			(err: unknown) =>
				err instanceof HttpResponseError &&
				err.status === 503 &&
				err.message === "База недоступна",
		);

		const empty204 = new Response(null, { status: 204 });
		assert.equal(await readJsonPayloadStrict(empty204, "Пустой ответ"), null);
	});

	it("3. VkChannelPanel badge never claims Подключено solely from configured=true without verified probe", () => {
		const unverified = resolveVkConnectionBadgeState({
			configured: true,
			isLoadingSettings: false,
			hasVerifiedProbe: false,
			probeFailed: false,
		});
		assert.equal(unverified.label, "Сохранено (не проверено)");
		assert.equal(unverified.tone, "neutral");

		const verified = resolveVkConnectionBadgeState({
			configured: true,
			isLoadingSettings: false,
			hasVerifiedProbe: true,
			probeFailed: false,
		});
		assert.equal(verified.label, "Подключено");
		assert.equal(verified.tone, "success");

		const failed = resolveVkConnectionBadgeState({
			configured: true,
			isLoadingSettings: false,
			hasVerifiedProbe: true,
			probeFailed: true,
		});
		assert.equal(failed.label, "Ошибка проверки");
		assert.equal(failed.tone, "danger");

		const loading = resolveVkConnectionBadgeState({
			configured: false,
			isLoadingSettings: true,
			hasVerifiedProbe: false,
			probeFailed: false,
		});
		assert.equal(loading.label, "Загружаем");
		assert.equal(loading.tone, "neutral");

		const unconfigured = resolveVkConnectionBadgeState({
			configured: false,
			isLoadingSettings: false,
			hasVerifiedProbe: false,
			probeFailed: false,
		});
		assert.equal(unconfigured.label, "Не подключено");
		assert.equal(unconfigured.tone, "neutral");

		const queryClient = new QueryClient();
		const ssrHtml = renderToStaticMarkup(
			React.createElement(
				QueryClientProvider,
				{ client: queryClient },
				React.createElement(VkChannelPanel, {
					publicWebhookBaseUrl: "https://crm.dente.example",
				}),
			),
		);
		assert.equal(ssrHtml.includes(">Подключено<"), false);
		assert.ok(ssrHtml.includes('data-testid="vk-connection-status-badge"'));
		assert.ok(ssrHtml.includes("Не подключено"));
	});

	it("4. sterilization packaging, scanner, printer, inventory & catalog drop per-pouch kraft copy and MEDIS brand SKU", async () => {
		const scannerEngine = new HardwareScanner();
		const scanRes = await scannerEngine.scanSingleCode();
		assert.equal(scanRes.success, false);
		assert.equal(scanRes.error?.includes("крафт-пакет"), false);
		assert.ok(scanRes.error?.includes("код маркировки"));

		const scannerHeaderHtml = renderToStaticMarkup(React.createElement(ScannerHeader));
		assert.equal(scannerHeaderHtml.includes("крафт-пакет"), false);

		const printerFormHtml = renderToStaticMarkup(
			React.createElement(PrinterSanpinForm, {
				autoclaveName: "Автоклав №1",
				sterilizationMode: "134 °C · 2,1 бар · 5 мин",
				cycleNumber: "1",
				packageType: "paper_double",
				responsibleStaff: "",
				onAutoclaveNameChange: () => {},
				onSterilizationModeChange: () => {},
				onCycleNumberChange: () => {},
				onPackageTypeChange: () => {},
				onResponsibleStaffChange: () => {},
			}),
		);
		assert.equal(printerFormHtml.includes("крафт-пакет"), false);
		assert.ok(printerFormHtml.includes("Двойная бумажная упаковка · 50 сут."));
		const printerFormSingleHtml = renderToStaticMarkup(
			React.createElement(PrinterSanpinForm, {
				autoclaveName: "Автоклав №1",
				sterilizationMode: "134 °C · 2,1 бар · 5 мин",
				cycleNumber: "1",
				packageType: "paper_single",
				responsibleStaff: "",
				onAutoclaveNameChange: () => {},
				onSterilizationModeChange: () => {},
				onCycleNumberChange: () => {},
				onPackageTypeChange: () => {},
				onResponsibleStaffChange: () => {},
			}),
		);
		assert.equal(printerFormSingleHtml.includes("крафт-пакет"), false);
		assert.ok(printerFormSingleHtml.includes("Одинарная бумажная упаковка · 20 сут."));

		const quickMenuHtml = renderToStaticMarkup(
			React.createElement(InventoryOperationsQuickGroup, {
				onClose: () => {},
				onOpenShiftDeductionModal: () => {},
				onOpenSterilizationCycleModal: () => {},
				onQuickWriteoffStandardKit: () => {},
				onQuickWriteoffSterilizationKit: () => {},
				onQuickWriteoffVisitBundle: () => {},
				onQuickWriteoffShiftBundle: () => {},
			}),
		);
		assert.equal(quickMenuHtml.includes("крафт-пакет"), false);
		assert.ok(quickMenuHtml.includes("пакетное списание упаковок и индикаторов"));
		assert.ok(quickMenuHtml.includes("Набор стерилизации"));
		assert.equal(quickMenuHtml.includes("1 лоток + перчатки"), false);
		assert.equal(quickMenuHtml.includes("валики"), false);

		const stock = calculateBatchStockDeduction(12);
		assert.equal(stock.length, 2);
		assert.equal(stock.some((item) => item.sku.includes("MEDIS")), false);
		assert.equal(stock.some((item) => item.title.toLowerCase().includes("крафт-пакет")), false);
		assert.equal(stock.find((item) => item.sku === "IND-CLASS5")?.quantity, 3);
	});
});
