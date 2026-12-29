import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	assertSafeUpdXmlText,
	DiadocEdoAdapter,
	EdoDocumentError,
	generateUpd503Xml,
	loadClinicEdoAdapterInTx,
	SbisEdoAdapter,
	validateAndParseInboundUpd503,
} from "../edoDocumentsAdapter.js";
import { ssrfSafeEdoFetch } from "../edoModules/edoHttpTransport.js";
import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "../../../db/schema/index.js";
import type { TenantDb } from "../../../db/client.js";
import { validateAndParseInboundUpd503 as parseUpdPure } from "../edoModules/upd503Parser.pure.js";
import {
	escapeXml,
	generateUpd503Xml as generateUpdPure,
	isoDateToRuDot,
	parseDecimalStrToKopecksBigInt,
} from "../edoModules/upd503Xml.pure.js";

describe("EDO UPD 5.03 Pure XML & XXE Validator (6G)", () => {
	it("facade re-exports identical functions as pure submodules", () => {
		assert.equal(generateUpd503Xml, generateUpdPure);
		assert.equal(validateAndParseInboundUpd503, parseUpdPure);
	});

	it("escapes forbidden control chars and XML entities deterministically", () => {
		const raw = 'ООО "Клиника & <Тест>"\u0000\u0007\'А\'';
		assert.equal(
			escapeXml(raw),
			"ООО &quot;Клиника &amp; &lt;Тест&gt;&quot;&apos;А&apos;",
		);
		assert.equal(isoDateToRuDot("2026-12-14T10:20:00Z"), "14.12.2026");
		assert.equal(isoDateToRuDot("14.12.2026"), "14.12.2026");
	});

	it("parses decimal strings to exact BigInt kopecks with half-up 3rd digit rounding", () => {
		assert.equal(parseDecimalStrToKopecksBigInt("1500.25"), 150_025n);
		assert.equal(parseDecimalStrToKopecksBigInt("1 234,50"), 123_450n);
		assert.equal(parseDecimalStrToKopecksBigInt("-42.05"), -4_205n);
		assert.equal(parseDecimalStrToKopecksBigInt("10.125"), 1_013n);
		assert.equal(parseDecimalStrToKopecksBigInt("10.124"), 1_012n);
		assert.equal(parseDecimalStrToKopecksBigInt(undefined), 0n);

		assert.throws(
			() => parseDecimalStrToKopecksBigInt("12.34abc"),
			(err: unknown) =>
				err instanceof EdoDocumentError && err.code === "INVALID_UPD_AMOUNT",
		);
	});

	it("generates and round-trip parses UPD 5.03 with IP buyer, KIZ codes, and BigInt > MAX_SAFE_INTEGER", () => {
		const bigNet = 90_071_992_547_409_99n;
		const bigVat = 4_503_599_627_370_49n;
		const bigTotal = bigNet + bigVat;

		const generated = generateUpd503Xml({
			documentFunction: "СЧФДОП",
			documentNumber: "УПД-2026/001",
			documentDateIso: "2026-12-14",
			clinicTimeZone: "Asia/Vladivostok",
			seller: {
				kind: "legal",
				name: 'ООО "Стоматология Альфа"',
				inn: "7701234567",
				kpp: "770101001",
				address: "г. Владивосток",
			},
			buyer: {
				kind: "ip",
				name: "Иванов Иван Иванович",
				inn: "253601234567",
			},
			signatoryName: "Петров Пётр",
			basisDocumentName: "Договор поставки № 12",
			basisDocumentNumber: "12",
			basisDocumentDateIso: "2026-12-01",
			lines: [
				{
					name: "Имплантат титановый",
					sku: "IMP-01",
					quantity: 2,
					unitPriceExclVatKopecks: bigNet / 2n,
					netExclVatKopecks: bigNet,
					vatRateLabel: "5%",
					vatAmountKopecks: bigVat,
					totalWithVatKopecks: bigTotal,
					kizCodes: ["010460000000000121ABC", "010460000000000121DEF"],
					batchNumber: "B-42",
					expiryDateIso: "2028-05-01",
				},
			],
		});

		assert.equal(generated.formatVersion, "5.03");
		assert.equal(generated.totalExclVatKopecks, bigNet);
		assert.equal(generated.totalVatKopecks, bigVat);
		assert.equal(generated.totalWithVatKopecks, bigTotal);
		assert.match(generated.sha256, /^[0-9a-f]{64}$/);

		const parsed = validateAndParseInboundUpd503(generated.xml);
		assert.equal(parsed.formatVersion, "5.03");
		assert.equal(parsed.documentNumber, "УПД-2026/001");
		assert.equal(parsed.documentDateRu, "14.12.2026");
		assert.equal(parsed.sellerInn, "7701234567");
		assert.equal(parsed.buyerName, "Иванов Иван");
		assert.equal(parsed.buyerInn, "253601234567");
		assert.equal(parsed.totalExclVatKopecks, bigNet);
		assert.equal(parsed.totalVatKopecks, bigVat);
		assert.equal(parsed.totalWithVatKopecks, bigTotal);
		assert.equal(parsed.lines.length, 1);
		assert.deepEqual(parsed.lines[0]?.kizCodes, [
			"010460000000000121ABC",
			"010460000000000121DEF",
		]);
		assert.equal(parsed.lines[0]?.sku, "IMP-01");
		assert.equal(parsed.lines[0]?.unitName, "шт");
	});

	it("emits <БезНДС>без НДС</БезНДС> in СумНал and СумНалВсего plus ПрТовРаб/НаимЕдИзм on ДопСведТов per ED-7-26/970@", () => {
		// FNS Order No. ED-7-26/970@ (UPD 5.03):
		// https://www.consultant.ru/document/cons_doc_LAW_466418/
		const generated = generateUpd503Xml({
			documentFunction: "СЧФДОП",
			documentNumber: "УПД-БЕЗ-НДС-1",
			documentDateIso: "2026-12-14",
			seller: {
				kind: "ip",
				name: 'Иванов & <Петров> "ИП"',
				inn: "253601234567",
			},
			buyer: {
				kind: "legal",
				name: 'ООО "Клиника & <Партнёр>"',
				inn: "7701234567",
				kpp: "770101001",
			},
			signatoryName: "Иванов Иван",
			lines: [
				{
					name: 'Консультация & <Осмотр> \'1\'',
					unitCode: "796",
					unitName: "усл",
					itemTypeCode: "3",
					quantity: 1,
					unitPriceExclVatKopecks: 250_000n,
					netExclVatKopecks: 250_000n,
					vatRateLabel: "без НДС",
					vatAmountKopecks: 0n,
					totalWithVatKopecks: 250_000n,
				},
			],
		});

		assert.ok(generated.xml.includes("<СумНал><БезНДС>без НДС</БезНДС></СумНал>"));
		assert.ok(generated.xml.includes("<СумНалВсего><БезНДС>без НДС</БезНДС></СумНалВсего>"));
		assert.ok(generated.xml.includes('<ДопСведТов ПрТовРаб="3" НаимЕдИзм="усл"'));
		assert.equal(generated.xml.includes("<СумНалВсего><СумНал>0.00</СумНал></СумНалВсего>"), false);
		assert.ok(generated.xml.includes("Консультация &amp; &lt;Осмотр&gt; &apos;1&apos;"));

		const parsed = validateAndParseInboundUpd503(generated.xml);
		assert.equal(parsed.totalVatKopecks, 0n);
		assert.equal(parsed.totalWithVatKopecks, 250_000n);
		assert.equal(parsed.lines[0]?.vatRateLabel, "без НДС");
		assert.equal(parsed.lines[0]?.vatAmountKopecks, 0n);
		assert.equal(parsed.lines[0]?.unitName, "усл");
	});

	it("rejects empty lines, total mismatch, XXE payloads, deep XML nesting, and unsupported versions", () => {
		assert.throws(
			() =>
				generateUpd503Xml({
					documentFunction: "ДОП",
					documentNumber: "1",
					documentDateIso: "2026-12-14",
					seller: { kind: "legal", name: "S" },
					buyer: { kind: "legal", name: "B" },
					signatoryName: "A B",
					lines: [],
				}),
			(err: unknown) =>
				err instanceof EdoDocumentError &&
				err.code === "EMPTY_UPD_LINES" &&
				err.statusCode === 400,
		);

		assert.throws(
			() =>
				generateUpd503Xml({
					documentFunction: "ДОП",
					documentNumber: "2",
					documentDateIso: "2026-12-14",
					seller: { kind: "legal", name: "S" },
					buyer: { kind: "legal", name: "B" },
					signatoryName: "A B",
					lines: [
						{
							name: "Товар",
							quantity: 1,
							unitPriceExclVatKopecks: 1000n,
							netExclVatKopecks: 1000n,
							vatRateLabel: "20%",
							vatAmountKopecks: 200n,
							totalWithVatKopecks: 1201n,
						},
					],
				}),
			(err: unknown) =>
				err instanceof EdoDocumentError &&
				err.code === "UPD_TOTAL_MISMATCH" &&
				err.statusCode === 422,
		);

		assert.throws(
			() => assertSafeUpdXmlText(""),
			(err: unknown) =>
				err instanceof EdoDocumentError && err.code === "EMPTY_UPD_XML",
		);

		for (const xxeXml of [
			'<?xml version="1.0"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><Файл ВерсФорм="5.03"/>',
			'<?xml version="1.0"?><?xml-stylesheet type="text/xsl" href="http://evil"?><Файл ВерсФорм="5.03"/>',
		]) {
			assert.throws(
				() => validateAndParseInboundUpd503(xxeXml),
				(err: unknown) =>
					err instanceof EdoDocumentError && err.code === "XXE_FORBIDDEN",
			);
		}

		const deepOpen = "<A>".repeat(66);
		const deepClose = "</A>".repeat(66);
		assert.throws(
			() => validateAndParseInboundUpd503(`<?xml version="1.0"?>${deepOpen}${deepClose}`),
			(err: unknown) =>
				err instanceof EdoDocumentError && err.code === "XML_DEPTH_EXCEEDED",
		);

		assert.throws(
			() =>
				validateAndParseInboundUpd503(
					'<?xml version="1.0"?><Файл ВерсФорм="5.02"><Документ><СведТов НаимТов="X"/></Документ></Файл>',
				),
			(err: unknown) =>
				err instanceof EdoDocumentError &&
				err.code === "UNSUPPORTED_UPD_FORMAT",
		);
	});

	it("sanitizes malformed XML parser errors and invalid amounts so SECRET_PHI_XML never leaks", () => {
		const secretMarker = "SECRET_PHI_XML";
		assert.throws(
			() =>
				validateAndParseInboundUpd503(
					`<?xml version="1.0"?><Файл ВерсФорм="5.03"><${secretMarker} a="1" b=unquoted></Файл>`,
				),
			(err: unknown) =>
				err instanceof EdoDocumentError &&
				err.code === "INVALID_UPD_XML" &&
				err.statusCode === 400 &&
				!err.message.includes(secretMarker) &&
				!/Line:|Column:|Char:|Unquoted attribute|Unexpected close/i.test(err.message) &&
				err.message ===
					"Не удалось прочитать XML-файл УПД 5.03 — документ не загружен, данные склада не изменены. Проверьте кодировку (UTF-8 или Windows-1251) и выгрузите файл из ЭДО повторно.",
		);

		assert.throws(
			() => parseDecimalStrToKopecksBigInt(`${secretMarker}_12.34`),
			(err: unknown) =>
				err instanceof EdoDocumentError &&
				err.code === "INVALID_UPD_AMOUNT" &&
				err.statusCode === 400 &&
				!err.message.includes(secretMarker),
		);

		assert.throws(
			() =>
				validateAndParseInboundUpd503(
					`<?xml version="1.0"?><Файл ВерсФорм="${secretMarker}"><Документ><СведТов НаимТов="X"/></Документ></Файл>`,
				),
			(err: unknown) =>
				err instanceof EdoDocumentError &&
				err.code === "UNSUPPORTED_UPD_FORMAT" &&
				err.statusCode === 400 &&
				!err.message.includes(secretMarker),
		);
	});

	it("loadClinicEdoAdapterInTx enforces org->branch priority and fails closed on corrupted vault secret", async () => {
		const orgId = "11111111-1111-7111-8111-111111111199";
		const prevAuth = process.env.DIADOC_AUTH_TOKEN;
		process.env.DIADOC_AUTH_TOKEN = "env-fallback-must-not-be-used";
		try {
			const makeStubTx = (opts: { corruptVault: boolean }): { tx: TenantDb; close: () => Promise<void> } => {
				const pool = new pg.Pool({ connectionString: "postgres://stub:stub@127.0.0.1:1/stub" });
				Object.defineProperty(pool, "query", {
					value: async (cfg: unknown) => {
						const text = typeof cfg === "string" ? cfg : String((cfg as { text?: string }).text ?? "");
						if (text.includes("clinic_settings_v2")) {
							// Intentionally place org BEFORE branch so naive Map overwrite would pick branch.
							return {
								rows: [
									["org", orgId, "integrations.edo.diadoc.api_client_id", "org-client-id"],
									["branch", "br-1", "integrations.edo.diadoc.api_client_id", "branch-client-id"],
									["branch", "br-1", "integrations.edo.diadoc.box_id", "branch-box-id"],
								],
								rowCount: 3,
								command: "SELECT",
								oid: 0,
								fields: [],
							};
						}
						if (text.includes("clinic_encrypted_secrets")) {
							if (opts.corruptVault) {
								return {
									rows: [
										[
											"sec-1",
											orgId,
											"org",
											orgId,
											"edo.diadoc.auth_token",
											"gov",
											"corrupted-not-valid-envelope",
											"v1",
											"****",
											[],
											null,
											null,
											null,
											null,
											new Date(),
											new Date(),
										],
									],
									rowCount: 1,
									command: "SELECT",
									oid: 0,
									fields: [],
								};
							}
							return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
						}
						return { rows: [], rowCount: 0, command: "SELECT", oid: 0, fields: [] };
					},
					configurable: true,
				});
				return { tx: drizzle(pool, { schema }), close: () => pool.end() };
			};

			const good = makeStubTx({ corruptVault: false });
			try {
				const capturedHeaders: Record<string, string> = {};
				const adapter = await loadClinicEdoAdapterInTx(good.tx, orgId, "diadoc", {
					fetchFn: async (_url, init) => {
						const headers = new Headers(init?.headers);
						headers.forEach((v, k) => {
							capturedHeaders[k] = v;
						});
						return new Response(JSON.stringify({}), { status: 200 });
					},
				});
				await adapter.healthProbe(orgId);
				assert.ok(
					capturedHeaders.authorization?.includes("ddauth_api_client_id=org-client-id"),
					`Expected org-scope client id to override branch scope, got: ${capturedHeaders.authorization}`,
				);
			} finally {
				await good.close();
			}

			const corrupt = makeStubTx({ corruptVault: true });
			try {
				await assert.rejects(
					() => loadClinicEdoAdapterInTx(corrupt.tx, orgId, "diadoc"),
					(err: unknown) =>
						err instanceof EdoDocumentError &&
						err.code === "EDO_SECRET_DECRYPT_FAILED" &&
						err.statusCode === 500,
				);
			} finally {
				await corrupt.close();
			}

			// allowEnvFallback: false refuses process.env.DIADOC_AUTH_TOKEN completely (fail-closed)
			const noEnv = makeStubTx({ corruptVault: false });
			try {
				await assert.rejects(
					() =>
						loadClinicEdoAdapterInTx(
							noEnv.tx,
							orgId,
							"diadoc",
							undefined,
							{ allowEnvFallback: false },
						),
					(err: unknown) =>
						err instanceof EdoDocumentError &&
						err.code === "DIADOC_NOT_CONFIGURED" &&
						err.statusCode === 501,
				);
			} finally {
				await noEnv.close();
			}
		} finally {
			if (prevAuth === undefined) delete process.env.DIADOC_AUTH_TOKEN;
			else process.env.DIADOC_AUTH_TOKEN = prevAuth;
		}
	});

	it("edoHttpTransport enforces SSOT assertSafeOutboundWebhookUrl (blocks HTTP, metadata IP, and DNS rebinding)", async () => {
		let fetchCalls = 0;
		const failFetch: typeof fetch = async () => {
			fetchCalls += 1;
			return new Response("{}", { status: 200 });
		};

		// Metadata IP blocked
		await assert.rejects(
			() =>
				ssrfSafeEdoFetch(
					"diadoc",
					"edo:test:meta",
					"http://169.254.169.254/latest/meta-data/",
					{ method: "GET" },
					{ fetchFn: failFetch },
				),
			(err: unknown) => err instanceof EdoDocumentError && err.code === "EDO_SSRF_BLOCKED" && err.statusCode === 403,
		);

		// Plain HTTP blocked in default mode
		await assert.rejects(
			() =>
				ssrfSafeEdoFetch(
					"diadoc",
					"edo:test:http",
					"http://diadoc-api.kontur.ru/GetBox",
					{ method: "GET" },
					{ fetchFn: failFetch },
				),
			(err: unknown) => err instanceof EdoDocumentError && err.code === "EDO_SSRF_BLOCKED" && err.statusCode === 403,
		);

		// DNS rebinding to private RFC1918 IP blocked
		await assert.rejects(
			() =>
				ssrfSafeEdoFetch(
					"diadoc",
					"edo:test:rebind",
					"https://evil-edo.example.ru/GetBox",
					{ method: "GET" },
					{
						fetchFn: failFetch,
						resolveDns: async () => [{ address: "10.0.0.15", family: 4 }],
					},
				),
			(err: unknown) => err instanceof EdoDocumentError && err.code === "EDO_SSRF_BLOCKED" && err.statusCode === 403,
		);

		assert.equal(fetchCalls, 0);

		// Public HTTPS resolved IP succeeds through DiadocEdoAdapter
		const adapter = new DiadocEdoAdapter({
			apiClientId: "cid-1",
			authToken: "tok-1",
			boxId: "box-1",
			transport: {
				resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
				fetchFn: async () => {
					fetchCalls += 1;
					return new Response(JSON.stringify({ BoxId: "box-1" }), { status: 200 });
				},
			},
		});
		const probe = await adapter.healthProbe("11111111-1111-7111-8111-111111111199");
		assert.equal(probe.ok, true);
		assert.equal(fetchCalls, 1);
	});

	it("DiadocEdoAdapter and SbisEdoAdapter healthProbe return stable errorCode and never leak raw err.message", async () => {
		const secretLeak = "SECRET_INTERNAL_TOKEN_ECONNREFUSED_10.0.0.5";
		const diadoc = new DiadocEdoAdapter({
			apiClientId: "cid-1",
			authToken: "tok-1",
			boxId: "box-1",
			transport: {
				resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
				fetchFn: async () => {
					throw new Error(secretLeak);
				},
			},
		});
		const dProbe = await diadoc.healthProbe("11111111-1111-7111-8111-111111111199");
		assert.equal(dProbe.ok, false);
		assert.equal(dProbe.errorCode, "DIADOC_PROBE_FAILED");
		assert.equal(dProbe.errorCode?.includes(secretLeak), false);

		const diadocSsrf = new DiadocEdoAdapter({
			apiClientId: "cid-1",
			authToken: "tok-1",
			boxId: "box-1",
			baseUrl: "http://169.254.169.254",
			transport: { fetchFn: async () => new Response("{}", { status: 200 }) },
		});
		const dSsrfProbe = await diadocSsrf.healthProbe("11111111-1111-7111-8111-111111111199");
		assert.equal(dSsrfProbe.ok, false);
		assert.equal(dSsrfProbe.errorCode, "EDO_SSRF_BLOCKED");

		const sbis = new SbisEdoAdapter({
			sessionId: "sid-1",
			ourOrgInn: "7701234567",
			transport: {
				resolveDns: async () => [{ address: "93.184.216.34", family: 4 }],
				fetchFn: async () => {
					throw new Error(secretLeak);
				},
			},
		});
		const sProbe = await sbis.healthProbe("11111111-1111-7111-8111-111111111199");
		assert.equal(sProbe.ok, false);
		assert.equal(sProbe.errorCode, "SBIS_PROBE_FAILED");
		assert.equal(sProbe.errorCode?.includes(secretLeak), false);
	});
});
