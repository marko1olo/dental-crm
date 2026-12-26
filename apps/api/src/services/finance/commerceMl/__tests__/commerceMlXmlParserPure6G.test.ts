import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { describe, it } from "node:test";
import iconv from "iconv-lite";
import {
	detectXmlBufferEncoding,
	parseInboundCommerceMlSyncPayload,
	parseInboundCommerceMlSyncXml,
	parseInboundCommerceMlSyncXmlStream,
} from "../index.js";
import { parseDecimalRublesToKopecksBigIntStrict } from "../commerceMlXmlBlockReducer.pure.js";

const ORG_ID = "00000000-0000-4000-8000-000000000101";
const OTHER_ORG_ID = "00000000-0000-4000-8000-000000000202";

describe("CommerceML XML/SAX Parser & Payload Guard Pure 6G Tests", () => {
	it("rejects XXE DOCTYPE/ENTITY attacks including chunk-boundary split <!DOC + TYPE", async () => {
		const inlineXxe =
			'<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE foo [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><КоммерческаяИнформация><Документ><Ид>1</Ид><Номер>&xxe;</Номер></Документ></КоммерческаяИнформация>';
		const r1 = parseInboundCommerceMlSyncXml(inlineXxe, ORG_ID);
		assert.equal(r1.ok, false);
		if (r1.ok) assert.fail("Expected XXE rejection");
		assert.match(r1.message, /XXE|DOCTYPE|ENTITY/i);

		// Split <!DOCTYPE across 64 KiB boundary in stream mode
		const padComment = `<!-- ${"a".repeat(64 * 1024 - 16)} -->`;
		const splitChunks = [
			`<?xml version="1.0" encoding="UTF-8"?>${padComment}<!DOC`,
			'TYPE root [<!ENTITY e "1">]><КоммерческаяИнформация><Документ><Ид>1</Ид><Номер>1</Номер></Документ></КоммерческаяИнформация>',
		];
		const rSplit = await parseInboundCommerceMlSyncXmlStream(
			Readable.from(splitChunks),
			ORG_ID,
		);
		assert.equal(rSplit.ok, false);
		if (rSplit.ok) assert.fail("Expected chunk-split XXE rejection");
		assert.match(rSplit.message, /XXE|DOCTYPE|ENTITY/i);
	});

	it("rejects Billion Laughs entity expansion and XML exceeding maxBytes or max depth", () => {
		const billionLaughs = `<?xml version="1.0"?>
<!DOCTYPE lolz [
  <!ENTITY lol "lol">
  <!ENTITY lol2 "&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;&lol;">
  <!ENTITY lol3 "&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;&lol2;">
]>
<КоммерческаяИнформация><Документ><Ид>1</Ид><Номер>&lol3;</Номер></Документ></КоммерческаяИнформация>`;
		const blRes = parseInboundCommerceMlSyncXml(billionLaughs, ORG_ID);
		assert.equal(blRes.ok, false);
		if (blRes.ok) assert.fail("Expected Billion Laughs rejection");
		assert.match(blRes.message, /XXE|DOCTYPE|ENTITY/i);

		// Depth > 64 rejection
		const deepOpen = "<A>".repeat(66);
		const deepClose = "</A>".repeat(66);
		const deepXml = `<?xml version="1.0"?><КоммерческаяИнформация>${deepOpen}<Документ><Ид>1</Ид><Номер>1</Номер></Документ>${deepClose}</КоммерческаяИнформация>`;
		const deepRes = parseInboundCommerceMlSyncXml(deepXml, ORG_ID);
		assert.equal(deepRes.ok, false);
		if (deepRes.ok) assert.fail("Expected max depth rejection");
		assert.match(deepRes.message, /глубина/i);

		// Max byte size limit rejection
		const validSmall =
			'<?xml version="1.0"?><КоммерческаяИнформация><Документ><Ид>doc-1</Ид><Номер>1</Номер></Документ></КоммерческаяИнформация>';
		const sizeRes = parseInboundCommerceMlSyncXml(validSmall, ORG_ID, {
			maxBytes: 40,
		});
		assert.equal(sizeRes.ok, false);
		if (sizeRes.ok) assert.fail("Expected maxBytes rejection");
		assert.match(sizeRes.message, /размер/i);
	});

	it("decodes windows-1251 buffers cleanly and enforces tenant/validation checks in parseInboundCommerceMlSyncPayload", () => {
		const itemId = randomUUID();
		const xmlStr = `<?xml version="1.0" encoding="windows-1251"?>
<КоммерческаяИнформация ВерсияСхемы="2.09">
  <Предложение>
    <Ид>${itemId}</Ид>
    <Артикул>MAT-WIN1251</Артикул>
    <Количество>5</Количество>
    <ЦенаЗаЕдиницу>199.50</ЦенаЗаЕдиницу>
  </Предложение>
</КоммерческаяИнформация>`;
		const cp1251Buf = iconv.encode(xmlStr, "win1251");
		assert.equal(detectXmlBufferEncoding(cp1251Buf), "windows-1251");

		const parsed = parseInboundCommerceMlSyncPayload({
			body: cp1251Buf,
			contentType: "application/xml",
			organizationId: ORG_ID,
		});
		if (!parsed.ok) assert.fail(parsed.message);
		assert.equal(parsed.ok, true);
		assert.equal(parsed.payload.inventoryStockUpdates[0]?.itemId, itemId);
		assert.equal(parsed.payload.inventoryStockUpdates[0]?.unitCostKopecks, 19950);

		const mismatchRes = parseInboundCommerceMlSyncPayload({
			body: JSON.stringify({ organizationId: OTHER_ORG_ID, syncTransactionId: "s1" }),
			contentType: "application/json",
			organizationId: ORG_ID,
		});
		assert.equal(mismatchRes.ok, false);
		if (mismatchRes.ok) assert.fail("Expected 403 tenant mismatch");
		assert.equal(mismatchRes.statusCode, 403);
		assert.equal(mismatchRes.error, "TenantMismatch");

		const badJsonRes = parseInboundCommerceMlSyncPayload({
			body: "{not-valid-json",
			contentType: "application/json",
			organizationId: ORG_ID,
		});
		assert.equal(badJsonRes.ok, false);
		if (badJsonRes.ok) assert.fail("Expected 400 invalid json");
		assert.equal(badJsonRes.statusCode, 400);
	});

	it("parses nested CommerceML 2.09 warehouse stock tags, strict BigInt decimals, and fail-closed isPosted", () => {
		// Decimal-string BigInt parser handles comma, negative storno, half-up rounding, and rejects empty/garbage
		assert.equal(parseDecimalRublesToKopecksBigIntStrict("1 250,50"), 125050n);
		assert.equal(parseDecimalRublesToKopecksBigIntStrict("-500.00"), -50000n);
		assert.equal(parseDecimalRublesToKopecksBigIntStrict("10.125"), 1013n);
		assert.equal(parseDecimalRublesToKopecksBigIntStrict(""), null);
		assert.equal(parseDecimalRublesToKopecksBigIntStrict("abc"), null);

		const nestedXml = `<?xml version="1.0" encoding="UTF-8"?>
<КоммерческаяИнформация ВерсияСхемы="2.09">
  <Документ>
    <Ид>doc-no-flag</Ид>
    <Номер>101</Номер>
  </Документ>
  <Документ>
    <Ид>doc-posted</Ид>
    <Номер>102</Номер>
    <Проведен>true</Проведен>
  </Документ>
  <Документ>
    <Ид>doc-unposted</Ид>
    <Номер>103</Номер>
    <Проведен>false</Проведен>
  </Документ>
  <Предложение>
    <Ид>${randomUUID()}</Ид>
    <Артикул>MAT-NESTED-1</Артикул>
    <ЦенаЗаЕдиницу>1 250,50</ЦенаЗаЕдиницу>
    <Остатки>
      <Остаток>
        <Склад>
          <Ид>wh-1</Ид>
          <Количество>12</Количество>
        </Склад>
      </Остаток>
      <Остаток>
        <Склад>
          <Ид>wh-2</Ид>
          <Количество>3</Количество>
        </Склад>
      </Остаток>
    </Остатки>
  </Предложение>
  <Предложение>
    <Ид>${randomUUID()}</Ид>
    <Артикул>MAT-NESTED-2</Артикул>
    <ЦенаЗаЕдиницу>-500.00</ЦенаЗаЕдиницу>
    <КоличествоНаСкладах>
      <КоличествоНаСкладе>
        <ИдСклада>wh-1</ИдСклада>
        <Количество>7</Количество>
      </КоличествоНаСкладе>
    </КоличествоНаСкладах>
  </Предложение>
  <Предложение>
    <Ид>${randomUUID()}</Ид>
    <Артикул>MAT-ATTR-WH</Артикул>
    <Склады>
      <Склад ИдСклада="wh-1" КоличествоНаСкладе="4"/>
      <Склад ИдСклада="wh-2" КоличествоНаСкладе="6"/>
    </Склады>
  </Предложение>
</КоммерческаяИнформация>`;
		const parsed = parseInboundCommerceMlSyncXml(nestedXml, ORG_ID);
		if (!parsed.ok) assert.fail(parsed.message);
		const docs = parsed.payload.postedDocumentConfirmations;
		assert.equal(docs.find((d) => d.documentId === "doc-no-flag")?.isPosted, false);
		assert.equal(docs.find((d) => d.documentId === "doc-posted")?.isPosted, true);
		assert.equal(docs.find((d) => d.documentId === "doc-unposted")?.isPosted, false);

		const updates = parsed.payload.inventoryStockUpdates;
		const u1 = updates.find((u) => u.sku === "MAT-NESTED-1");
		const u2 = updates.find((u) => u.sku === "MAT-NESTED-2");
		const u3 = updates.find((u) => u.sku === "MAT-ATTR-WH");
		assert.equal(u1?.updatedQty, 15);
		assert.equal(u1?.unitCostKopecks, 125050);
		assert.equal(u2?.updatedQty, 7);
		assert.equal(u2?.unitCostKopecks, undefined);
		assert.equal(u3?.updatedQty, 10);
	});
});
