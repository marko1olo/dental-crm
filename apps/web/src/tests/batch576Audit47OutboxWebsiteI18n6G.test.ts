import assert from "node:assert/strict";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	ControlPlaneSaasBillingService,
	PartnerRegisterInputSchema,
	SaasCheckoutInputSchema,
	issueLicenseTokenV1Legacy,
	resolveLegalBasisForCountry,
	verifyEd25519SaasLicenseAny,
} from "../../../control-plane/src/index";
import { createCloudRelayServer } from "../../../cloud-relay/src/index";
import {
	ClinicLocaleProvider,
	ClinicLocaleSwitcherPanel,
	createI18nStore,
	loadLocaleDictionary,
} from "../i18n";
import {
	migrateLegacyOutboxDatabasesWithStatus,
	openOfflineOutboxDb,
	resetOfflineDbConnection,
} from "../services/offline/storage/idbDatabase";
import {
	getPendingOfflineMutations,
	purgeOfflineMutations,
	rewriteTempIdsInPendingMutations,
	updateOfflineMutationStatus,
} from "../services/offline/storage/syncQueue/idbMutationCrud";
import { enqueueOfflineMutation } from "../services/offline/storage/syncQueue/idbBatchOperations";
import { createMutationEnvelope } from "../services/offline/storage/syncQueue/idbQueueDedup";
import { processBatchWithRetry } from "../services/offline/sync/syncBatchProcessor";
import { inMemoryMutationsMap } from "../services/offline/storage/idbMemory";
import { TariffCardsGrid } from "../../../website/src/components/TariffCardsGrid";
import { SelfServiceCheckoutIsland } from "../../../website/src/islands/SelfServiceCheckoutIsland";
import { PartnerCabinetIsland } from "../../../website/src/islands/PartnerCabinetIsland";
import { calculateTariffQuote } from "../../../website/src/data/tariffsConfig";

const ORG_ID = "01950000-0000-7000-8000-00000000b576";
const TEST_LEGAL_OPERATOR = {
	fullName: "ООО «Тест Б576»",
	inn: "7707083893",
	ogrn: "1027700132195",
	legalAddress: "123456, г. Тест, ул. Примерная, 1",
	privacyEmail: "privacy@example.test",
	rknRegistryNumber: "00-00-000000",
	publishedDate: "2027-01-02",
} as const;

function createInMemoryIdb(initialStores?: Map<string, Map<string, Map<string, unknown>>>): {
	idb: IDBFactory;
	dbMap: Map<string, Map<string, Map<string, unknown>>>;
	failStoreName: { current: string | null };
	getAllCalls: { current: number };
	openCursorCalls: { current: number };
} {
	const dbMap = initialStores ?? new Map<string, Map<string, Map<string, unknown>>>();
	const failStoreName = { current: null as string | null };
	const getAllCalls = { current: 0 };
	const openCursorCalls = { current: 0 };

	const makeReq = <T>(result: T, err?: Error) => {
		const req: Record<string, unknown> = {
			result,
			error: err ?? null,
			onsuccess: null,
			onerror: null,
			onupgradeneeded: null,
			onblocked: null,
		};
		queueMicrotask(() => {
			if (err && typeof req.onerror === "function") {
				req.onerror({ target: req });
			} else if (typeof req.onsuccess === "function") {
				req.onsuccess({ target: req });
			}
		});
		return req;
	};

	const makeDbWrapper = (dbName: string) => {
		let stores = dbMap.get(dbName);
		if (!stores) {
			stores = new Map();
			dbMap.set(dbName, stores);
		}
		return {
			objectStoreNames: Object.assign(Array.from(stores.keys()), {
				contains: (n: string) => stores!.has(n),
			}),
			createObjectStore: (n: string, opts?: { keyPath?: string }) => {
				if (!stores!.has(n)) stores!.set(n, new Map());
				return {
					keyPath: opts?.keyPath ?? null,
					indexNames: { contains: () => false },
					createIndex: () => {},
				};
			},
			close: () => {},
			transaction: (storeNames: string | string[]) => {
				const list = Array.isArray(storeNames) ? storeNames : [storeNames];
				const tx: Record<string, unknown> = {
					oncomplete: null,
					onerror: null,
					onabort: null,
					objectStore: (name: string) => {
						const targetName = name || list[0] || "";
						let map = stores!.get(targetName);
						if (!map) {
							map = new Map();
							stores!.set(targetName, map);
						}
						const keyPath =
							targetName === "mutations"
								? "mutationId"
								: targetName === "catalogs"
									? "url"
									: "id";
						const shouldFail = failStoreName.current === targetName;
						const scheduleComplete = () => {
							// Mimic real IDB auto-commit after all queued requests fire in microtasks
						};
						void scheduleComplete;
						const getKey = (val: unknown, explicitKey?: unknown): string => {
							if (explicitKey !== undefined) return String(explicitKey);
							if (val && typeof val === "object" && keyPath in val) {
								return String(Reflect.get(val, keyPath));
							}
							return `k_${map!.size}`;
						};
						return {
							keyPath,
							indexNames: { contains: () => false },
							count: () => makeReq(map!.size),
							clear: () => {
								map!.clear();
								return makeReq(undefined);
							},
							get: (k: string) => makeReq(map!.get(String(k)) ?? undefined),
							put: (val: unknown, explicitKey?: unknown) => {
								if (shouldFail) {
									const err = new Error(`forced put failure for ${targetName}`);
									queueMicrotask(() => {
										if (typeof tx.onerror === "function") tx.onerror();
									});
									return makeReq(undefined, err);
								}
								const k = getKey(val, explicitKey);
								map!.set(k, structuredClone(val));
								return makeReq(k);
							},
							delete: (k: string) => {
								map!.delete(String(k));
								return makeReq(undefined);
							},
							getAll: () => {
								getAllCalls.current += 1;
								return makeReq(Array.from(map!.values()).map((v) => structuredClone(v)));
							},
							openCursor: () => {
								openCursorCalls.current += 1;
								const entries = Array.from(map!.entries()).sort(([a], [b]) =>
									a.localeCompare(b),
								);
								let idx = 0;
								const req: Record<string, unknown> = {
									result: null,
									error: null,
									onsuccess: null,
									onerror: null,
								};
								const emit = () => {
									if (shouldFail) {
										req.error = new Error(`forced cursor failure for ${targetName}`);
										if (typeof req.onerror === "function") req.onerror({ target: req });
										return;
									}
									if (idx >= entries.length) {
										req.result = null;
									} else {
										const [key, value] = entries[idx++]!;
										req.result = {
											key,
											value: structuredClone(value),
											update: (nextVal: unknown) => {
												map!.set(key, structuredClone(nextVal));
												return makeReq(key);
											},
											delete: () => {
												map!.delete(key);
												return makeReq(undefined);
											},
											continue: () => queueMicrotask(emit),
										};
									}
									if (typeof req.onsuccess === "function") req.onsuccess({ target: req });
								};
								queueMicrotask(emit);
								return req;
							},
						};
					},
				};
				setTimeout(() => {
					if (shouldTxFail(list)) {
						if (typeof tx.onerror === "function") tx.onerror();
					} else if (typeof tx.oncomplete === "function") {
						tx.oncomplete();
					}
				}, 2);
				return tx;
			},
		};
	};

	const shouldTxFail = (list: readonly string[]): boolean =>
		failStoreName.current !== null && list.includes(failStoreName.current);

	const openDb: IDBFactory["open"] = (name: string) => {
		const db = makeDbWrapper(name);
		const req = {
			result: db,
			error: null,
			transaction: null,
			onsuccess: null as ((ev: Event) => unknown) | null,
			onerror: null as ((ev: Event) => unknown) | null,
			onupgradeneeded: null as ((ev: IDBVersionChangeEvent) => unknown) | null,
			onblocked: null as ((ev: Event) => unknown) | null,
			readyState: "pending" as IDBRequestReadyState,
			source: null,
			addEventListener: () => {},
			removeEventListener: () => {},
			dispatchEvent: () => true,
		};
		queueMicrotask(() => {
			if (req.onupgradeneeded) req.onupgradeneeded(new Event("upgradeneeded") as IDBVersionChangeEvent);
			if (req.onsuccess) req.onsuccess(new Event("success"));
		});
		return req as IDBOpenDBRequest;
	};
	const idb: IDBFactory = {
		open: openDb,
		deleteDatabase: () => openDb("__delete__"),
		databases: async () => Array.from(dbMap.keys()).map((name) => ({ name, version: 1 })),
		cmp: (a, b) => String(a).localeCompare(String(b)),
	};

	return { idb, dbMap, failStoreName, getAllCalls, openCursorCalls };
}

describe("Batch576 Audit47-RO — Website Trade-In & ?plan=, Control Plane/Relay, Outbox, and i18n (6G)", () => {
	it("1. Website keeps Trade-In unverified discount at 0, emits ?plan= links, uses sans tabular money, and drops beacon without crypto", () => {
		const unverified = calculateTariffQuote({
			tariffCode: "clinic_pro",
			chairsCount: 5,
			periodMonths: 12,
			hasValidTradeIn: true,
		});
		assert.equal(unverified.tradeInDiscountKopecks, 0);
		assert.equal(unverified.potentialTradeInDiscountKopecks, 1_611_600);
		assert.equal(unverified.totalPayableKopecks, 8_058_000);

		const gridHtml = renderToStaticMarkup(
			React.createElement(TariffCardsGrid, { mode: "full", checkoutHref: "/tariffs#checkout" }),
		);
		assert.ok(gridHtml.includes('href="/tariffs?plan=solo_1_3#checkout"'));
		assert.ok(gridHtml.includes('href="/tariffs?plan=clinic_pro#checkout"'));
		assert.ok(gridHtml.includes('href="/tariffs?plan=network_enterprise#checkout"'));
		assert.ok(gridHtml.includes('href="/demo"'));
		assert.ok(gridHtml.includes("При оплате за год"));

		const checkoutHtml = renderToStaticMarkup(
			React.createElement(SelfServiceCheckoutIsland, { initialTariff: "clinic_pro" }),
		);
		assert.ok(!checkoutHtml.includes("скидка 20% за переезд)"));

		const partnerHtml = renderToStaticMarkup(React.createElement(PartnerCabinetIsland));
		assert.ok(!partnerHtml.includes('partner-issued-access-key"'));

		const cssPath = path.resolve(process.cwd(), "apps/website/src/styles/website.css");
		const css = fs.readFileSync(cssPath, "utf8");
		assert.ok(/\.dente-money\s*\{[^}]*font-family:\s*inherit/s.test(css));
		assert.ok(/\.dente-money\s*\{[^}]*tabular-nums/s.test(css));

		const shellPath = path.resolve(process.cwd(), "apps/website/src/shell/siteShell.js");
		const shellCode = fs.readFileSync(shellPath, "utf8");
		const beacons: string[] = [];
		const warnings: unknown[][] = [];
		vm.runInNewContext(
			shellCode,
			{
				URL,
				URLSearchParams,
				Date,
				Uint8Array,
				crypto: {},
				navigator: {
					sendBeacon: (_url: string, body: string) => {
						beacons.push(String(body));
						return true;
					},
				},
				document: {
					readyState: "complete",
					cookie: "",
					documentElement: { getAttribute: () => "light", setAttribute: () => {} },
					addEventListener: () => {},
					querySelector: () => null,
					querySelectorAll: () => [],
				},
				window: {
					innerWidth: 1440,
					location: { origin: "https://dentecrm.ru", pathname: "/", search: "" },
					matchMedia: () => ({ matches: false }),
				},
				localStorage: { getItem: () => "light", setItem: () => {} },
				sessionStorage: { getItem: () => null, setItem: () => {} },
				console: { warn: (...args: unknown[]) => warnings.push(args) },
			},
			{ filename: "siteShell.js" },
		);
		assert.equal(beacons.length, 0, "Marketing beacon must NOT send with predictable/static UUID when crypto is unavailable");
		assert.equal(warnings.length, 1);
	});

	it("2. Control Plane validates chair limits & RU INN checksums, maps non-RU legalBasis, and checks DENTE1 expiry when rejectExpired=true", async () => {
		const validSolo = SaasCheckoutInputSchema.safeParse({
			clinicName: "ООО Соло",
			inn: "7707083893",
			contactEmail: "solo@example.test",
			contactPhone: "+79990001122",
			planCode: "solo",
			chairsCount: 3,
			months: 12,
			paymentMethod: "invoice_inn",
			dpaAccepted: true,
		});
		assert.equal(validSolo.success, true);

		const soloTooManyChairs = SaasCheckoutInputSchema.safeParse({
			clinicName: "ООО Соло",
			inn: "7707083893",
			contactEmail: "solo@example.test",
			contactPhone: "+79990001122",
			planCode: "solo",
			chairsCount: 4,
			months: 12,
			paymentMethod: "invoice_inn",
			dpaAccepted: true,
		});
		assert.equal(soloTooManyChairs.success, false);

		const badInn = SaasCheckoutInputSchema.safeParse({
			clinicName: "ООО Ошибка ИНН",
			inn: "7701234567",
			contactEmail: "bad@example.test",
			contactPhone: "+79990001122",
			planCode: "clinic",
			chairsCount: 5,
			months: 12,
			paymentMethod: "invoice_inn",
			dpaAccepted: true,
		});
		assert.equal(badInn.success, false);

		const badPartnerInn = PartnerRegisterInputSchema.safeParse({
			partnerCode: "BAD_PARTNER",
			partnerName: "Партнёр Ошибка",
			partnerInn: "7701234567",
		});
		assert.equal(badPartnerInn.success, false);

		const nonRuCheckout = SaasCheckoutInputSchema.safeParse({
			clinicName: "Dental Clinic GmbH",
			countryCode: "de",
			inn: "DE123456789",
			contactEmail: "billing@clinic.example",
			contactPhone: "+49301234567",
			planCode: "clinic",
			chairsCount: 4,
			months: 12,
			paymentMethod: "invoice_inn",
			dpaAccepted: true,
		});
		assert.equal(nonRuCheckout.success, true);
		if (!nonRuCheckout.success) return;
		assert.equal(nonRuCheckout.data.countryCode, "DE");
		assert.deepEqual(resolveLegalBasisForCountry("DE"), {
			countryCode: "DE",
			legalBasis: "contract_dpa",
		});

		const svc = new ControlPlaneSaasBillingService({
			silentLogs: true,
			legalOperatorConfig: TEST_LEGAL_OPERATOR,
		});
		const created = await svc.createCheckoutOrder(nonRuCheckout.data);
		assert.equal(created.dpa.legalBasis, "contract_dpa");

		const relayServer = createCloudRelayServer({
			host: "127.0.0.1",
			port: 0,
			silentLogs: true,
			controlPlaneAllowInMemory: true,
			controlPlaneLegalOperatorConfig: TEST_LEGAL_OPERATOR,
		});
		const addr = await relayServer.start();
		try {
			const res = await fetch(`http://127.0.0.1:${addr.port}/api/control-plane/checkout`, {
				method: "POST",
				headers: { "content-type": "application/json" },
				body: JSON.stringify({
					clinicName: "Almaty Smile LLP",
					countryCode: "KZ",
					inn: "120540001234",
					contactEmail: "kz@clinic.example",
					contactPhone: "+77015551234",
					planCode: "clinic",
					chairsCount: 5,
					months: 12,
					paymentMethod: "invoice_inn",
					dpaAccepted: true,
				}),
			});
			assert.equal(res.status, 201);
			const json = (await res.json()) as { ok: true; data: { dpa: { legalBasis: string } } };
			assert.equal(json.data.dpa.legalBasis, "contract_dpa");
		} finally {
			await relayServer.stop();
		}

		const { publicKey, privateKey } = generateKeyPairSync("ed25519", {
			publicKeyEncoding: { type: "spki", format: "pem" },
			privateKeyEncoding: { type: "pkcs8", format: "pem" },
		});
		const expiredV1 = issueLicenseTokenV1Legacy(
			{
				tenantId: randomUUID(),
				orderId: randomUUID(),
				clinicName: "ООО Срок",
				inn: "7707083893",
				planCode: "solo",
				chairsLimit: 2,
				issuedAt: "2025-01-01T00:00:00.000Z",
				expiresAt: "2025-12-31T00:00:00.000Z",
			},
			String(privateKey),
		);
		assert.ok(
			verifyEd25519SaasLicenseAny(expiredV1, String(publicKey), {
				now: new Date("2026-06-01T00:00:00.000Z"),
			}),
			"Default read/export verification keeps expired token readable (323-FZ / 8e)",
		);
		assert.equal(
			verifyEd25519SaasLicenseAny(expiredV1, String(publicKey), {
				now: new Date("2026-06-01T00:00:00.000Z"),
				rejectExpired: true,
			}),
			null,
		);
	});

	it("3. Outbox skips syncing during tempId rewrite, sorts before limit, counts before clear, sends clean UUIDv7 for direct docs, and migrates via openCursor without DONE on error", async () => {
		const origIdb = globalThis.indexedDB;
		const origLocalStorage = globalThis.localStorage;
		const origWindow = globalThis.window;
		const storageMap = new Map<string, string>();
		const lsMock = {
			get length() { return storageMap.size; },
			clear: () => storageMap.clear(),
			getItem: (k: string) => storageMap.get(k) ?? null,
			key: (i: number) => Array.from(storageMap.keys())[i] ?? null,
			removeItem: (k: string) => { storageMap.delete(k); },
			setItem: (k: string, v: string) => { storageMap.set(k, String(v)); },
		};
		const { idb, dbMap, failStoreName, getAllCalls, openCursorCalls } = createInMemoryIdb(
			new Map([
				[
					"dente-catalog-persistent-cache-v1",
					new Map([
						[
							"catalogs",
							new Map([
								["/api/test-1", { url: "/api/test-1", data: 1 }],
								["/api/test-2", { url: "/api/test-2", data: 2 }],
							]),
						],
					]),
				],
			]),
		);

		resetOfflineDbConnection(true);
		inMemoryMutationsMap.clear();
		Reflect.set(globalThis, "indexedDB", idb);
		Reflect.set(globalThis, "localStorage", lsMock);
		Reflect.set(globalThis, "window", { indexedDB: idb, localStorage: lsMock });

		try {
			// Migration uses openCursor (never getAll) and reports hadErrors=true on store error
			const targetDb = await openOfflineOutboxDb();
			assert.equal(lsMock.getItem("dente_clinic_outbox_v1_unified_migrated_v6"), "1");
			assert.equal(getAllCalls.current, 0);
			assert.ok(openCursorCalls.current > 0);
			assert.ok(dbMap.get("dente_clinic_outbox_v1")?.get("catalogs")?.has("/api/test-1"));

			failStoreName.current = "catalogs";
			const failedMig = await migrateLegacyOutboxDatabasesWithStatus(idb, targetDb, [
				"dente-catalog-persistent-cache-v1",
			]);
			assert.equal(failedMig.hadErrors, true);
			failStoreName.current = null;

			// Early limit must NOT truncate before sorting by timestampMs
			const older = await enqueueOfflineMutation({
				mutationId: "zzzz-older",
				entityType: "RECORD_DIARY_DRAFT",
				entityId: "pat-1",
				action: "update",
				payload: { note: "older" },
				timestamp: "2026-01-01T10:00:00.000Z",
				organizationId: ORG_ID,
			});
			const newer = await enqueueOfflineMutation({
				mutationId: "aaaa-newer",
				entityType: "RECORD_DIARY_DRAFT",
				entityId: "pat-1",
				action: "update",
				payload: { note: "newer" },
				timestamp: "2026-01-01T12:00:00.000Z",
				organizationId: ORG_ID,
			});
			const first = await getPendingOfflineMutations({ organizationId: ORG_ID, limit: 1 });
			assert.equal(first.length, 1);
			assert.equal(first[0]?.mutationId, older.mutationId);
			assert.notEqual(first[0]?.mutationId, newer.mutationId);

			// Verify early test 3 runs cleanly under Node --test
			const db = await openOfflineOutboxDb();
			const rawCount = await new Promise<number>((res, rej) => {
				const tx = db.transaction("mutations", "readonly");
				const req = tx.objectStore("mutations").count();
				req.onsuccess = () => res(Number(req.result));
				req.onerror = () => rej(req.error);
			});
			assert.equal(rawCount, 2);

			// rewriteTempIdsInPendingMutations MUST skip "syncing" (both RAM-only race and persisted IDB)
			const syncingRamMut = await enqueueOfflineMutation({
				mutationId: "01950000-0000-7000-8000-000000001001",
				entityType: "RECORD_DIARY_DRAFT",
				entityId: "tmp_pat_1",
				action: "update",
				payload: { patientId: "tmp_pat_1" },
				organizationId: ORG_ID,
			});
			syncingRamMut.status = "syncing";
			inMemoryMutationsMap.set(syncingRamMut.mutationId, syncingRamMut);
			const syncingRamOrigKey = syncingRamMut.idempotencyKey;

			const syncingDbMut = await enqueueOfflineMutation({
				mutationId: "01950000-0000-7000-8000-000000001002",
				entityType: "RECORD_DIARY_DRAFT",
				entityId: "tmp_pat_1",
				action: "update",
				payload: { patientId: "tmp_pat_1", step: "db" },
				organizationId: ORG_ID,
			});
			await updateOfflineMutationStatus(syncingDbMut.mutationId, "syncing");
			const syncingDbOrigKey = syncingDbMut.idempotencyKey;

			const pendingMut = await enqueueOfflineMutation({
				mutationId: "01950000-0000-7000-8000-000000001003",
				entityType: "RECORD_DIARY_DRAFT",
				entityId: "tmp_pat_1",
				action: "update",
				payload: { patientId: "tmp_pat_1", step: "pending" },
				organizationId: ORG_ID,
			});

			const pendingDocMut = await enqueueOfflineMutation({
				mutationId: "01950000-0000-7000-8000-000000001004",
				entityType: "DOCUMENT_DRAFT",
				entityId: "tmp_pat_1",
				action: "create",
				payload: { patientId: "tmp_pat_1" },
				organizationId: ORG_ID,
			});

			// Also verify an IDB-only "syncing" record (absent from RAM) is skipped by rewriteSingleMutationTempIds
			const idbOnlySyncingId = "01950000-0000-7000-8000-000000001005";
			const idbOnlySyncingMut = await enqueueOfflineMutation({
				mutationId: idbOnlySyncingId,
				entityType: "RECORD_DIARY_DRAFT",
				entityId: "tmp_pat_1",
				action: "update",
				payload: { patientId: "tmp_pat_1", step: "idb-only" },
				organizationId: ORG_ID,
			});
			await updateOfflineMutationStatus(idbOnlySyncingId, "syncing");
			inMemoryMutationsMap.delete(idbOnlySyncingId);
			const idbOnlyOrigKey = idbOnlySyncingMut.idempotencyKey;

			const rewrittenIds = await rewriteTempIdsInPendingMutations(
				new Map([["tmp_pat_1", "01950000-0000-7000-8000-000000009999"]]),
			);
			assert.equal(rewrittenIds.includes(syncingRamMut.mutationId), false);
			assert.equal(syncingRamMut.entityId, "tmp_pat_1");
			assert.equal(syncingRamMut.idempotencyKey, syncingRamOrigKey);
			assert.equal(rewrittenIds.includes(syncingDbMut.mutationId), false);
			assert.equal(syncingDbMut.idempotencyKey, syncingDbOrigKey);
			assert.equal(rewrittenIds.includes(idbOnlySyncingId), false);
			const idbOnlyAfter = dbMap.get("dente_clinic_outbox_v1")?.get("mutations")?.get(idbOnlySyncingId) as {
				entityId?: string;
				idempotencyKey?: string;
			} | undefined;
			assert.equal(idbOnlyAfter?.entityId, "tmp_pat_1");
			assert.equal(idbOnlyAfter?.idempotencyKey, idbOnlyOrigKey);
			assert.equal(rewrittenIds.includes(pendingMut.mutationId), true);
			assert.equal(pendingMut.entityId, "01950000-0000-7000-8000-000000009999");
			assert.equal(rewrittenIds.includes(pendingDocMut.mutationId), true);
			assert.equal(pendingDocMut.idempotencyKey, pendingDocMut.mutationId);
			assert.equal(pendingDocMut.idempotencyKey?.includes("#"), false);

			// Direct DOCUMENT_DRAFT envelope + replay must use clean UUIDv7 mutationId
			const docEnv = createMutationEnvelope({
				mutationId: "01950000-0000-7000-8000-000000002002",
				entityType: "DOCUMENT_DRAFT",
				entityId: "01950000-0000-7000-8000-000000003003",
				endpoint: "/api/patients/01950000-0000-7000-8000-000000003003/consents",
				action: "create",
				payload: { consentType: "pdn" },
				organizationId: ORG_ID,
			});
			assert.equal(docEnv.idempotencyKey, docEnv.mutationId);
			assert.equal(docEnv.idempotencyKey?.includes("#"), false);

			let sentIdemKey = "";
			const poisonedDoc = {
				...docEnv,
				idempotencyKey: `${docEnv.mutationId}#${docEnv.payloadHash}`,
			};
			await processBatchWithRetry({
				batch: [poisonedDoc],
				clientId: "test-client",
				gatewayUrl: "/api/sync/gateway",
				headers: {},
				maxRetries: 0,
				baseBackoffMs: 1,
				maxBackoffMs: 1,
				jitter: false,
				fetchImpl: async (_url, init) => {
					sentIdemKey = new Headers(init?.headers).get("Idempotency-Key") ?? "";
					return new Response(JSON.stringify({ ok: true }), { status: 201 });
				},
				emit: () => {},
			});
			assert.equal(sentIdemKey, docEnv.mutationId);

			// purgeOfflineMutations counts IDB records before store.clear() even when RAM map is empty
			inMemoryMutationsMap.clear();
			const purged = await purgeOfflineMutations();
			assert.ok(purged >= 5, `Expected purgeOfflineMutations to report >= 5 cleared IDB records with empty RAM, got ${purged}`);
		} finally {
			resetOfflineDbConnection(true);
			Reflect.set(globalThis, "indexedDB", origIdb);
			Reflect.set(globalThis, "localStorage", origLocalStorage);
			Reflect.set(globalThis, "window", origWindow);
		}
	});

	it("4. ClinicLocaleSwitcherPanel splits en-US date and time cleanly via Intl and avoids font-mono on tooth chips and phone", async () => {
		const [enDict] = await Promise.all([loadLocaleDictionary("en-US")]);
		const store = createI18nStore({
			staffUiLocale: "en-US",
			patientPreferredLocale: "en-US",
			clinicTimeZone: "America/New_York",
			timeFormatStyle: "12h",
			dateFormatStyle: "mdy_slash",
			initialDictionaries: { "en-US": enDict },
		});
		const html = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store, syncDocumentDir: false },
				React.createElement(ClinicLocaleSwitcherPanel, null),
			),
		);
		const upcomingMatch = /data-testid="i18n-patient-upcoming-visit">([^<]+)</.exec(html);
		assert.ok(upcomingMatch?.[1]);
		assert.ok(upcomingMatch[1].includes("12/08/2026"));
		assert.ok(upcomingMatch[1].includes("09:30 AM") || upcomingMatch[1].includes("9:30 AM"));
		assert.equal(upcomingMatch[1].includes("Dec "), false);
		assert.equal(html.includes('font-mono text-[var(--ink-muted)]" dir="ltr"'), false);
		assert.equal(html.includes("font-mono font-semibold text-[var(--ink)]"), false);

		// Verify default en-US date strings containing spaces ("Dec 8, 2026") stay intact via separate formatDate/formatTime
		const wrappedStore = {
			...store,
			formatDate: () => "Dec 8, 2026",
			formatTime: () => "09:30 AM",
			formatDateTime: () => "Dec 8, 2026 09:30 AM",
		};
		const spaceHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: wrappedStore, syncDocumentDir: false },
				React.createElement(ClinicLocaleSwitcherPanel, null),
			),
		);
		const spaceUpcoming = /data-testid="i18n-patient-upcoming-visit">([^<]+)</.exec(spaceHtml);
		assert.ok(spaceUpcoming?.[1]);
		assert.ok(
			spaceUpcoming[1].includes("Dec 8, 2026") &&
				(spaceUpcoming[1].includes("09:30 AM") || spaceUpcoming[1].includes("9:30 AM")),
			`Expected intact date 'Dec 8, 2026' and time '09:30 AM', got: ${spaceUpcoming[1]}`,
		);
		assert.equal(spaceUpcoming[1].includes("Dec at 8,"), false);
	});
});
