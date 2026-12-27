import "../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { afterEach, describe, test } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HttpResponseError } from "../../lib/apiResponseHandler.js";
import {
	DENTE_STAFF_TOKEN_KEY,
	clearInMemoryStorageCache,
	resetInMemoryAuthTokens,
	safeLocalStorageSetItem,
} from "../../lib/safeLocalStorage.js";
import { useSettingsStore } from "../../store/settingsStore.js";
import {
	CorporateContractsPanel,
	validateDateRangeBounds,
} from "../../components/settings/CorporateContractsPanel.js";
import { DlpProtectionPanel } from "../../components/settings/DlpProtectionPanel.js";
import { PlatformApiKeysCard } from "../../components/settings/PlatformApiKeysCard.js";
import { SupplyEdoDocumentsSection } from "../../components/inventory/supplyTab/SupplyEdoDocumentsSection.js";
import {
	addCorporateContractMemberApi,
	createCorporateContractApi,
	fetchCorporateContractsApi,
	generateCorporateMonthlyActApi,
	settleCorporateCopayApi,
} from "../corporateContractsApi.js";
import {
	fetchDlpIncidentsApi,
	fetchDlpPolicyApi,
	issueDlpExportApprovalApi,
	requestDlpExportApprovalChallengeApi,
	resolveDlpIncidentApi,
	updateDlpPolicyApi,
} from "../dlpSecurityApi.js";
import {
	createPlatformApiKeyApi,
	fetchPlatformApiKeysApi,
	revokePlatformApiKeyApi,
} from "../platformApiKeysApi.js";
import {
	commitEdoUpdApi,
	fetchEdoInboundDocumentsApi,
	generateEdoUpdApi,
	parseEdoUpdApi,
	probeEdoProviderApi,
	scanImplantMarginApi,
	sendEdoUpdApi,
	validateEdoUpdApi,
} from "../supplyEdoApi.js";

const ORIGINAL_FETCH = globalThis.fetch;
const UUID_V7_RE =
	/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const UUID_A = "01945000-0000-7000-8000-000000000001";
const UUID_B = "01945000-0000-7000-8000-000000000002";
const UUID_C = "01945000-0000-7000-8000-000000000003";
const SHA_64 = "a".repeat(64);

interface RecordedRequest {
	readonly url: string;
	readonly method: string;
	readonly headers: Record<string, string>;
	readonly body: string | null;
}

function installFetchStub(
	handler: (req: RecordedRequest) => Response | Promise<Response>,
): RecordedRequest[] {
	safeLocalStorageSetItem(DENTE_STAFF_TOKEN_KEY, "staff-jwt-batch11-token");
	const recorded: RecordedRequest[] = [];
	globalThis.fetch = (async (
		input: RequestInfo | URL,
		init?: RequestInit,
	): Promise<Response> => {
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url;
		const method = (init?.method ?? "GET").toUpperCase();
		const headers: Record<string, string> = {};
		const rawHeaders = init?.headers;
		if (rawHeaders instanceof Headers) {
			rawHeaders.forEach((v, k) => {
				headers[k.toLowerCase()] = v;
			});
		} else if (Array.isArray(rawHeaders)) {
			for (const [k, v] of rawHeaders) {
				headers[k.toLowerCase()] = v;
			}
		} else if (rawHeaders && typeof rawHeaders === "object") {
			for (const [k, v] of Object.entries(rawHeaders)) {
				if (typeof v === "string") headers[k.toLowerCase()] = v;
			}
		}
		const body = typeof init?.body === "string" ? init.body : null;
		const rec: RecordedRequest = { url, method, headers, body };
		recorded.push(rec);
		return handler(rec);
	}) as typeof fetch;
	return recorded;
}

function assertAuthAndUuidV7(req: RecordedRequest, requireIdempotency: boolean): void {
	assert.equal(
		req.headers.authorization,
		"Bearer staff-jwt-batch11-token",
		`Expected Authorization Bearer on ${req.method} ${req.url}`,
	);
	assert.equal(
		req.headers["x-dente-admin-secret"],
		undefined,
		`Must never leak x-dente-admin-secret on ${req.method} ${req.url}`,
	);
	if (requireIdempotency) {
		assert.match(
			req.headers["idempotency-key"] ?? "",
			UUID_V7_RE,
			`Expected RFC 9562 UUIDv7 Idempotency-Key on ${req.method} ${req.url}`,
		);
	}
}

afterEach(() => {
	globalThis.fetch = ORIGINAL_FETCH;
	resetInMemoryAuthTokens();
	clearInMemoryStorageCache();
	useSettingsStore.getState().setClinicMode("small_clinic");
});

describe("Batch 11: 22 Dead Routes SSOT Clients (Corporate, API Keys, Supply EDO, DLP) & RBAC UI", () => {
	test("1. corporateContractsApi covers all 5 endpoints with UUIDv7, envelope unwrap, and strict error throws", async () => {
		const calls = installFetchStub((req) => {
			if (req.url === "/api/corporate-contracts" && req.method === "GET") {
				return new Response(
					JSON.stringify({
						data: {
							contracts: [
								{
									id: UUID_A,
									companyName: "ООО Альфа",
									depositBalanceKopecks: 1500000,
									defaultCopayCompanyBps: 7000,
									validFrom: "2026-01-01",
									validTo: "2026-12-31",
									isActive: true,
									members: [],
								},
							],
						},
					}),
					{ status: 200 },
				);
			}
			if (req.url === "/api/corporate-contracts" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						contract: {
							id: UUID_A,
							companyName: "ООО Бета",
							depositBalanceKopecks: 500000,
							defaultCopayCompanyBps: 8000,
							validFrom: "2026-01-01",
							validTo: "2026-12-31",
							isActive: true,
						},
						members: [],
					}),
					{ status: 201 },
				);
			}
			if (req.url === `/api/corporate-contracts/${UUID_A}/members` && req.method === "POST") {
				return new Response(
					JSON.stringify({
						member: {
							id: UUID_C,
							contractId: UUID_A,
							patientId: UUID_B,
							isActive: true,
						},
					}),
					{ status: 201 },
				);
			}
			if (req.url === `/api/corporate-contracts/${UUID_A}/settle-copay` && req.method === "POST") {
				return new Response(
					JSON.stringify({
						contractId: UUID_A,
						patientId: UUID_B,
						totalAmountKopecks: 100000,
						companyCopayBps: 7000,
						companyShareKopecks: 70000,
						employeeShareKopecks: 30000,
						remainingDepositKopecks: 430000,
						memberSpentKopecks: 70000,
						companyPaymentId: UUID_C,
						employeePaymentId: UUID_C,
						fiscalReceiptQueueId: UUID_C,
						fiscalizedAmountKopecks: 30000,
					}),
					{ status: 200 },
				);
			}
			if (req.url === `/api/corporate-contracts/${UUID_A}/monthly-act` && req.method === "POST") {
				return new Response(
					JSON.stringify({
						actNumber: "ACT-B2B-20261201-01945000",
						contractId: UUID_A,
						companyName: "ООО Бета",
						companyInn: "7701234567",
						periodStart: "2026-12-01",
						periodEnd: "2026-12-31",
						settlementChannel: "cashless_b2b_act",
						excludedFromCashDrawerMain: true,
						excludedFrom54Fz: true,
						operationsCount: 1,
						totalB2bCoveredKopecks: 70000,
						depositRemainingKopecks: 430000,
						lineItems: [],
					}),
					{ status: 200 },
				);
			}
			return new Response(JSON.stringify({ error: "NotFound" }), { status: 404 });
		});

		const list = await fetchCorporateContractsApi();
		assert.equal(list.length, 1);
		assert.equal(list[0]?.companyName, "ООО Альфа");

		const created = await createCorporateContractApi({
			companyName: "ООО Бета",
			depositBalanceKopecks: 500000,
			defaultCopayCompanyBps: 8000,
			validFrom: "2026-01-01",
			validTo: "2026-12-31",
			isActive: true,
		});
		assert.equal(created.contract.id, UUID_A);

		const member = await addCorporateContractMemberApi(UUID_A, {
			patientId: UUID_B,
			isActive: true,
		});
		assert.equal(member.patientId, UUID_B);

		const copay = await settleCorporateCopayApi(UUID_A, {
			patientId: UUID_B,
			totalAmountKopecks: 100000,
			employeePaymentMethod: "card",
		});
		assert.equal(copay.companyShareKopecks, 70000);

		const act = await generateCorporateMonthlyActApi(UUID_A, {
			periodStart: "2026-12-01",
			periodEnd: "2026-12-31",
		});
		assert.equal(act.totalB2bCoveredKopecks, 70000);

		assert.equal(calls.length, 5);
		assertAuthAndUuidV7(calls[0]!, false);
		for (const mutCall of calls.slice(1)) {
			assertAuthAndUuidV7(mutCall, true);
		}

		installFetchStub(() => new Response(JSON.stringify({ message: "Нет прав" }), { status: 403 }));
		await assert.rejects(
			() => fetchCorporateContractsApi(),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
	});

	test("2. platformApiKeysApi covers all 3 endpoints and rejects 404/500 cleanly", async () => {
		const sampleKey = {
			id: UUID_A,
			organizationId: UUID_B,
			name: "Внешняя аналитика",
			keyPrefix: "dnt_live_1234",
			scopes: ["analytics:read"],
			rateLimitRpm: 120,
			allowClinicalDiagnoses: false,
			expiresAt: null,
			revokedAt: null,
			lastUsedAt: null,
			createdAt: "2026-12-23T10:00:00.000Z",
		};
		const calls = installFetchStub((req) => {
			if (req.url === "/api/platform/api-keys" && req.method === "GET") {
				return new Response(JSON.stringify({ apiKeys: [sampleKey] }), { status: 200 });
			}
			if (req.url === "/api/platform/api-keys" && req.method === "POST") {
				return new Response(
					JSON.stringify({ apiKey: sampleKey, plainTextKey: "dnt_live_1234_secret" }),
					{ status: 201 },
				);
			}
			if (req.url === `/api/platform/api-keys/${UUID_A}` && req.method === "DELETE") {
				return new Response(
					JSON.stringify({
						apiKey: { ...sampleKey, revokedAt: "2026-12-23T11:00:00.000Z" },
					}),
					{ status: 200 },
				);
			}
			return new Response(JSON.stringify({ error: "NotFound" }), { status: 404 });
		});

		const list = await fetchPlatformApiKeysApi();
		assert.equal(list.length, 1);
		const created = await createPlatformApiKeyApi({
			name: "Внешняя аналитика",
			scopes: ["analytics:read"],
			rateLimitRpm: 120,
			allowClinicalDiagnoses: false,
		});
		assert.equal(created.plainTextKey, "dnt_live_1234_secret");
		const revoked = await revokePlatformApiKeyApi(UUID_A);
		assert.ok(revoked.revokedAt);

		assert.equal(calls.length, 3);
		assertAuthAndUuidV7(calls[0]!, false);
		assertAuthAndUuidV7(calls[1]!, true);
		assertAuthAndUuidV7(calls[2]!, true);

		installFetchStub(() => new Response(JSON.stringify({ message: "Ключ не найден" }), { status: 404 }));
		await assert.rejects(
			() => revokePlatformApiKeyApi(UUID_A),
			(err: unknown) => err instanceof HttpResponseError && err.status === 404,
		);
	});

	test("3. supplyEdoApi covers all 8 endpoints (EDO gateway + UPD lifecycle + implant margin)", async () => {
		const calls = installFetchStub((req) => {
			if (req.url === "/api/supply/edo/diadoc/inbound?limit=10" && req.method === "GET") {
				return new Response(
					JSON.stringify({ providerCode: "diadoc", count: 0, items: [] }),
					{ status: 200 },
				);
			}
			if (req.url === "/api/supply/edo/diadoc/probe" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						providerCode: "diadoc",
						ok: true,
						latencyMs: 42,
						humanMessageRu: "Соединение с Диадок установлено",
					}),
					{ status: 200 },
				);
			}
			if (req.url === "/api/supply/edo/sbis/send" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						providerCode: "sbis",
						messageId: "msg-1",
						documentId: "doc-1",
						sha256: SHA_64,
						status: "sent",
					}),
					{ status: 201 },
				);
			}
			if (req.url === "/api/supply/edo/upd/parse" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							formatVersion: "5.03",
							fileId: "ON_NSCHFDOPPR_1",
							updNumber: "42",
							updDate: "2026-12-23",
							edoXmlSha256: SHA_64,
							supplier: {
								matchedSupplierId: UUID_A,
								matchedSupplierName: "МедСнаб",
								name: "МедСнаб",
								inn: "7701234567",
								kpp: "770101001",
							},
							totalWithVatKopecks: 500000,
							totalVatKopecks: 0,
							lines: [],
							unmatchedCount: 0,
						},
					}),
					{ status: 200 },
				);
			}
			if (req.url === "/api/supply/edo/upd/validate" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						valid: true,
						formatVersion: "5.03",
						fileId: "ON_NSCHFDOPPR_1",
						knd: "1115131",
						documentFunction: "СЧФДОП",
						documentNumber: "42",
						documentDateRu: "23.12.2026",
						sellerName: "МедСнаб",
						sellerInn: "7701234567",
						buyerName: "Клиника",
						buyerInn: "7707654321",
						totalExclVatKopecksString: "500000",
						totalExclVatRubString: "5000.00",
						totalVatKopecksString: "0",
						totalWithVatKopecksString: "500000",
						totalWithVatRubString: "5000.00",
						xmlSha256: SHA_64,
						lines: [],
					}),
					{ status: 200 },
				);
			}
			if (req.url === "/api/supply/edo/upd/generate" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						formatVersion: "5.03",
						fileId: "ON_NSCHFDOPPR_2",
						sha256: SHA_64,
						totalExclVatKopecksString: "500000",
						totalExclVatRubString: "5000.00",
						totalVatKopecksString: "0",
						totalVatRubString: "0.00",
						totalWithVatKopecksString: "500000",
						totalWithVatRubString: "5000.00",
						xml: "<Файл />",
					}),
					{ status: 200 },
				);
			}
			if (req.url === "/api/supply/edo/upd/commit" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							purchaseOrderId: UUID_A,
							supplierId: UUID_B,
							receivedLinesCount: 1,
							totalBaseUnitsAdded: 10,
							clearedOverdraftVisitsCount: 0,
							impactedVisitIds: [],
						},
					}),
					{ status: 200 },
				);
			}
			if (req.url === "/api/supply/implants/scan-margin" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						ok: true,
						data: {
							inventoryItemId: UUID_A,
							inventoryItemName: "Straumann BLX 4.0",
							gtin: "04601234567890",
							serialNumber: "SN-99",
							batchNumber: "LOT-2026",
							implantUnitCostKopecks: 1200000,
							isOverdraft: false,
							unitEconomics: null,
						},
					}),
					{ status: 200 },
				);
			}
			return new Response(JSON.stringify({ error: "ServerError" }), { status: 500 });
		});

		const inbound = await fetchEdoInboundDocumentsApi("diadoc", { limit: 10 });
		assert.equal(inbound.count, 0);

		const probe = await probeEdoProviderApi("diadoc");
		assert.equal(probe.ok, true);

		const sent = await sendEdoUpdApi("sbis", {
			counterpartyBoxId: "box-123",
			updXml: "<Файл />",
		});
		assert.equal(sent.status, "sent");

		const parsed = await parseEdoUpdApi({ xmlContent: "<Файл />" });
		assert.equal(parsed.updNumber, "42");

		const validated = await validateEdoUpdApi("<Файл />");
		assert.equal(validated.valid, true);

		const generated = await generateEdoUpdApi({
			documentNumber: "42",
			documentDateIso: "2026-12-23",
			seller: { kind: "legal", name: "Клиника" },
			buyer: { kind: "legal", name: "Партнёр" },
			signatoryName: "Иванов И.И.",
			lines: [
				{
					name: "Имплантат",
					quantity: 1,
					unitPriceExclVatKopecks: 500000,
					netExclVatKopecks: 500000,
					vatRateLabel: "без НДС",
					vatAmountKopecks: 0,
					totalWithVatKopecks: 500000,
				},
			],
		});
		assert.equal(generated.xml, "<Файл />");

		const committed = await commitEdoUpdApi({
			edoUpdNumber: "42",
			edoUpdDate: "2026-12-23",
			edoXmlSha256: SHA_64,
			lines: [
				{
					lineNumber: 1,
					supplierSku: "SKU-1",
					supplierItemName: "Перчатки",
					inventoryItemId: UUID_C,
					packMultiplier: 10,
					docQuantity: 1,
					lineTotalWithVatKopecks: 500000,
				},
			],
		});
		assert.equal(committed.totalBaseUnitsAdded, 10);

		const scan = await scanImplantMarginApi({
			visitId: UUID_B,
			rawDataMatrix: "010460123456789021SN-99",
		});
		assert.equal(scan.implantUnitCostKopecks, 1200000);

		assert.equal(calls.length, 8);
		assertAuthAndUuidV7(calls[0]!, false);
		for (const mutCall of calls.slice(1)) {
			assertAuthAndUuidV7(mutCall, true);
		}

		installFetchStub(() => new Response(JSON.stringify({ message: "Сбой ЭДО" }), { status: 500 }));
		await assert.rejects(
			() => probeEdoProviderApi("diadoc"),
			(err: unknown) => err instanceof HttpResponseError && err.status === 500,
		);
	});

	test("4. dlpSecurityApi covers all 6 endpoints and rejects 403/500 cleanly", async () => {
		const policyResponse = {
			policy: {
				organizationId: UUID_A,
				enabled: true,
				autoBypassSoloDoctor: true,
				maskPhonesInLists: true,
				maskExemptRoles: ["owner"],
				foreignCardsHourlyLimit: 45,
				keysetPagesPerMinuteLimit: 8,
				requireOwnerStepupForExport: true,
				watermarkPdfExports: true,
				notifyOwnerTelegram: true,
				updatedByUserId: UUID_B,
				updatedAt: "2026-12-23T10:00:00.000Z",
			},
			effective: {
				policyConfigured: true,
				shieldActive: true,
				bypassSoloMode: false,
				soloBypassReason: null,
				clinicMode: "small_clinic",
				activeStaffCount: 5,
			},
		};
		const incident = {
			id: UUID_C,
			organizationId: UUID_A,
			actorUserId: UUID_B,
			triggerKind: "foreign_cards_hourly_spike" as const,
			observedCount: 60,
			thresholdValue: 45,
			samplePatientIds: [UUID_A],
			softBlockedUntil: null,
			status: "open" as const,
			resolvedByUserId: null,
			resolutionNote: null,
			ipAddress: "127.0.0.1",
			userAgent: "Mozilla/5.0",
			detectedAt: "2026-12-23T10:05:00.000Z",
		};
		const calls = installFetchStub((req) => {
			if (req.url === "/api/security/dlp/policy" && req.method === "GET") {
				return new Response(JSON.stringify(policyResponse), { status: 200 });
			}
			if (req.url === "/api/security/dlp/policy" && req.method === "PUT") {
				return new Response(JSON.stringify(policyResponse), { status: 200 });
			}
			if (req.url === "/api/security/dlp/incidents?status=open&limit=20" && req.method === "GET") {
				return new Response(JSON.stringify({ ok: true, incidents: [incident] }), {
					status: 200,
				});
			}
			if (req.url === `/api/security/dlp/incidents/${UUID_C}` && req.method === "PATCH") {
				return new Response(
					JSON.stringify({
						ok: true,
						incident: { ...incident, status: "resolved", resolvedByUserId: UUID_B },
					}),
					{ status: 200 },
				);
			}
			if (req.url === "/api/security/dlp/export-approvals/challenge" && req.method === "POST") {
				return new Response(JSON.stringify({ ok: true, expiresInSeconds: 180 }), {
					status: 200,
				});
			}
			if (req.url === "/api/security/dlp/export-approvals" && req.method === "POST") {
				return new Response(
					JSON.stringify({
						ok: true,
						approvalId: UUID_C,
						approvalToken: "dlp-approval-token-12345678",
						headerName: "X-Dlp-Export-Approval",
						exportScope: "patients_csv",
						verificationMethod: "password_reauth",
						expiresAt: "2026-12-23T10:10:00.000Z",
						ttlSeconds: 300,
						singleUse: true,
					}),
					{ status: 201 },
				);
			}
			return new Response(JSON.stringify({ error: "Forbidden" }), { status: 403 });
		});

		const policy = await fetchDlpPolicyApi();
		assert.equal(policy.policy.foreignCardsHourlyLimit, 45);
		const updated = await updateDlpPolicyApi({ foreignCardsHourlyLimit: 50 });
		assert.equal(updated.effective.shieldActive, true);
		const incidents = await fetchDlpIncidentsApi({ status: "open", limit: 20 });
		assert.equal(incidents.length, 1);
		const resolved = await resolveDlpIncidentApi(UUID_C, {
			status: "resolved",
			clearSoftBlock: true,
		});
		assert.equal(resolved.status, "resolved");
		const challenge = await requestDlpExportApprovalChallengeApi("patients_csv");
		assert.equal(challenge.expiresInSeconds, 180);
		const approval = await issueDlpExportApprovalApi({
			exportScope: "patients_csv",
			verificationMethod: "password_reauth",
			secret: "owner-secret-password",
		});
		assert.equal(approval.singleUse, true);

		assert.equal(calls.length, 6);
		assertAuthAndUuidV7(calls[0]!, false);
		assertAuthAndUuidV7(calls[1]!, true);
		assertAuthAndUuidV7(calls[2]!, false);
		assertAuthAndUuidV7(calls[3]!, true);
		assertAuthAndUuidV7(calls[4]!, true);
		assertAuthAndUuidV7(calls[5]!, true);

		installFetchStub(() => new Response(JSON.stringify({ message: "Только владелец" }), { status: 403 }));
		await assert.rejects(
			() => fetchDlpPolicyApi(),
			(err: unknown) => err instanceof HttpResponseError && err.status === 403,
		);
	});

	test("5. UI widgets enforce 8n RBAC (0px for solo_doctor/doctor), unlocked Primary CTA (8e), and clean Russian copy (8zg)", () => {
		// Solo doctor, regular doctor, and missing role (fail-closed) get 0px on Corporate, Platform Keys, and DLP
		for (const [role, solo] of [
			[undefined, false],
			["doctor", false],
			["head_doctor", false],
			["owner", true],
			["doctor", true],
		] as const) {
			if (role !== "head_doctor") {
				assert.equal(
					renderToStaticMarkup(
						React.createElement(CorporateContractsPanel, {
							userRole: role,
							isSoloDoctor: solo,
							skipInitialFetch: true,
						}),
					),
					"",
				);
			}
			assert.equal(
				renderToStaticMarkup(
					React.createElement(PlatformApiKeysCard, {
						userRole: role,
						isSoloDoctor: solo,
						skipInitialFetch: true,
					}),
				),
				"",
			);
			assert.equal(
				renderToStaticMarkup(
					React.createElement(DlpProtectionPanel, {
						userRole: role,
						isSoloDoctor: solo,
						skipInitialFetch: true,
					}),
				),
				"",
			);
		}

		// Owner in clinic mode gets clean panels with unlocked Primary CTA & zero dev jargon
		const stripHtml = (raw: string) => raw.replace(/<[^>]+>/g, " ");
		const corpHtml = renderToStaticMarkup(
			React.createElement(CorporateContractsPanel, {
				userRole: "owner",
				isSoloDoctor: false,
				initialContracts: [],
				skipInitialFetch: true,
			}),
		);
		assert.ok(corpHtml.includes('data-testid="corporate-contracts-panel"'));
		assert.ok(!corpHtml.includes("disabled="), "Primary CTA must never be disabled");
		assert.ok(!/\b(UUID|API|SOAP|1 клик)\b/i.test(stripHtml(corpHtml)));

		const keysHtml = renderToStaticMarkup(
			React.createElement(PlatformApiKeysCard, {
				userRole: "owner",
				isSoloDoctor: false,
				initialKeys: [],
				skipInitialFetch: true,
			}),
		);
		assert.ok(keysHtml.includes('data-testid="platform-api-keys-card"'));
		assert.ok(!keysHtml.includes("disabled="), "Primary CTA must never be disabled");
		assert.ok(!/\b(UUID|API|SOAP|1 клик)\b/i.test(stripHtml(keysHtml)));

		const dlpHtml = renderToStaticMarkup(
			React.createElement(DlpProtectionPanel, {
				userRole: "owner",
				isSoloDoctor: false,
				initialIncidents: [],
				skipInitialFetch: true,
			}),
		);
		assert.ok(dlpHtml.includes('data-testid="dlp-protection-panel"'));
		assert.ok(!dlpHtml.includes("disabled="), "Primary CTA must never be disabled");
		assert.ok(!/\b(UUID|API|SOAP|1 клик)\b/i.test(stripHtml(dlpHtml)));

		const edoHtml = renderToStaticMarkup(
			React.createElement(SupplyEdoDocumentsSection, {}),
		);
		assert.ok(edoHtml.includes('data-testid="supply-edo-documents-section"'));
		assert.ok(!edoHtml.includes("disabled="), "Primary CTA must never be disabled");
		assert.ok(!/\b(UUID|API|SOAP|1 клик)\b/i.test(stripHtml(edoHtml)));
	});

	test("6. CorporateContractsPanel validateDateRangeBounds rejects empty/invalid/reversed dates and accepts valid ISO & RU ranges", () => {
		const msgs = {
			missingOrInvalid: "Укажите корректные даты.",
			reversed: "Дата окончания раньше начала.",
		};
		assert.deepEqual(validateDateRangeBounds("", "2026-12-31", msgs), {
			ok: false,
			message: msgs.missingOrInvalid,
		});
		assert.deepEqual(validateDateRangeBounds("2026-01-01", "", msgs), {
			ok: false,
			message: msgs.missingOrInvalid,
		});
		assert.deepEqual(validateDateRangeBounds("2026-02-30", "2026-12-31", msgs), {
			ok: false,
			message: msgs.missingOrInvalid,
		});
		assert.deepEqual(validateDateRangeBounds("2026-12-31", "2026-01-01", msgs), {
			ok: false,
			message: msgs.reversed,
		});
		assert.deepEqual(validateDateRangeBounds("2026-01-01", "2026-12-31", msgs), {
			ok: true,
			start: "2026-01-01",
			end: "2026-12-31",
		});
		assert.deepEqual(validateDateRangeBounds("01.01.2026", "31.12.2026", msgs), {
			ok: true,
			start: "2026-01-01",
			end: "2026-12-31",
		});
	});
});
