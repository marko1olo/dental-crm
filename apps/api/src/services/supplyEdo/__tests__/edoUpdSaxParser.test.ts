import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseEdoUpdXmlStream } from "../edoUpdSaxParser.js";
import { SupplyEdoDomainError } from "../supplyEdoErrors.js";

describe("edoUpdSaxParser error sanitization", () => {
	it("never leaks raw XML fragments or PHI markers in parser error messages", async () => {
		const secretMarker = "SECRET_PHI_XML";
		const malformedXml = `<?xml version="1.0" encoding="UTF-8"?><Файл ВерсФорм="5.03"><${secretMarker} attr=unquoted></Файл>`;

		await assert.rejects(
			() => parseEdoUpdXmlStream(malformedXml),
			(err: unknown) => {
				assert.ok(err instanceof SupplyEdoDomainError);
				assert.equal(err.statusCode, 400);
				assert.equal(err.code, "InvalidUpdXml");
				assert.equal(
					err.message.includes(secretMarker),
					false,
					`Expected parser error message not to leak XML marker, got: ${err.message}`,
				);
				assert.equal(
					/Line:|Column:|Char:|Unquoted attribute|Unexpected close/i.test(err.message),
					false,
					`Expected parser error message not to leak raw sax diagnostics, got: ${err.message}`,
				);
				assert.equal(
					err.message,
					"Не удалось прочитать XML-файл УПД — накладная не проведена, остатки склада не изменены. Проверьте кодировку (UTF-8 или Windows-1251) и выгрузите файл из ЭДО повторно.",
				);
				return true;
			},
		);
	});

	it("rejects XML containing unexpected closing tags without leaking tag content", async () => {
		const secretMarker = "SECRET_PHI_XML_CLOSE";
		const malformedXml = `<?xml version="1.0" encoding="UTF-8"?><Файл ВерсФорм="5.03"><Документ></${secretMarker}></Файл>`;

		await assert.rejects(
			() => parseEdoUpdXmlStream(malformedXml),
			(err: unknown) => {
				assert.ok(err instanceof SupplyEdoDomainError);
				assert.equal(err.statusCode, 400);
				assert.equal(err.code, "InvalidUpdXml");
				assert.equal(err.message.includes(secretMarker), false);
				assert.equal(
					/Line:|Column:|Char:|Unexpected close/i.test(err.message),
					false,
				);
				assert.equal(
					err.message,
					"Не удалось прочитать XML-файл УПД — накладная не проведена, остатки склада не изменены. Проверьте кодировку (UTF-8 или Windows-1251) и выгрузите файл из ЭДО повторно.",
				);
				return true;
			},
		);
	});
});
