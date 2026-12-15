import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	assertSafeUpdXmlText,
	EdoDocumentError,
	generateUpd503Xml,
	validateAndParseInboundUpd503,
} from "../edoDocumentsAdapter.js";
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
});
