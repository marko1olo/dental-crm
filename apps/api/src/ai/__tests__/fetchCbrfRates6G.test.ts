/**
 * fetchCbrfRates6G.test.ts — Honest WebTruth test for official Bank of Russia XML_daily.asp
 *
 * Fixture source (official Bank of Russia specification):
 * https://www.cbr.ru/scripts/XML_daily.asp (encoding="windows-1251", comma decimals, Nominal + Value + VunitRate)
 */

import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BUILTIN_SKILL_SCRIPTS_BY_KEY } from "../builtinSkills/builtinSkillBundles.js";
import runFetchCbrfRates, {
	parseCbrfXmlDaily,
} from "../builtinSkills/scripts/fetch_cbrf_rates.mjs";
import { decodeHttpResponseText } from "../c1c4/skillScriptRunner.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_DISK_PATH = path.resolve(
	__dirname,
	"../builtinSkills/scripts/fetch_cbrf_rates.mjs",
);

// Real XML_daily.asp structure (windows-1251 encoding, comma decimal separators, multi-unit Nominal)
const OFFICIAL_CBRF_XML_UTF8 = [
	'<?xml version="1.0" encoding="windows-1251"?>',
	'<ValCurs Date="26.12.2026" name="Foreign Currency Market">',
	'  <Valute ID="R01235">',
	"    <NumCode>840</NumCode>",
	"    <CharCode>USD</CharCode>",
	"    <Nominal>1</Nominal>",
	"    <Name>Доллар США</Name>",
	"    <Value>101,6797</Value>",
	"    <VunitRate>101,6797</VunitRate>",
	"  </Valute>",
	'  <Valute ID="R01375">',
	"    <NumCode>156</NumCode>",
	"    <CharCode>CNY</CharCode>",
	"    <Nominal>10</Nominal>",
	"    <Name>Китайский юань</Name>",
	"    <Value>139,4520</Value>",
	"    <VunitRate>13,9452</VunitRate>",
	"  </Valute>",
	"</ValCurs>",
].join("\n");

// Minimal windows-1251 encoder for Cyrillic range (0x0410-0x044F -> 0xC0-0xFF, Ё/ё -> 0xA8/0xB8)
function encodeWindows1251(text: string): Uint8Array {
	const bytes: number[] = [];
	for (const ch of text) {
		const code = ch.charCodeAt(0);
		if (code < 0x80) {
			bytes.push(code);
		} else if (code >= 0x0410 && code <= 0x044f) {
			bytes.push(code - 0x0350);
		} else if (code === 0x0401) {
			bytes.push(0xa8);
		} else if (code === 0x0451) {
			bytes.push(0xb8);
		} else {
			throw new Error(`Unexpected char outside ASCII/Cyrillic CP1251: ${ch}`);
		}
	}
	return Uint8Array.from(bytes);
}

describe("CBRF XML_daily.asp builtin skill script & CP1251 decoding (WebTruth)", () => {
	it("1. Disk SHA-256 strictly matches BUILTIN_SKILL_SCRIPTS_BY_KEY hash pin", async () => {
		const spec = BUILTIN_SKILL_SCRIPTS_BY_KEY.get(
			"cbrf-currency-rates:scripts/fetch_cbrf_rates.mjs",
		);
		assert.ok(spec, "fetch_cbrf_rates spec must be registered");
		const diskSource = await fs.readFile(SCRIPT_DISK_PATH, "utf8");
		const diskSha = crypto
			.createHash("sha256")
			.update(diskSource, "utf8")
			.digest("hex");
		assert.equal(diskSha, spec.sha256);
	});

	it("2. decodeHttpResponseText decodes windows-1251 bytes from header and XML declaration", () => {
		const cp1251Bytes = encodeWindows1251(OFFICIAL_CBRF_XML_UTF8);

		const fromHeader = decodeHttpResponseText(
			cp1251Bytes,
			"application/xml; charset=windows-1251",
		);
		assert.equal(fromHeader.charset, "windows-1251");
		assert.ok(fromHeader.text.includes("Доллар США"));
		assert.ok(fromHeader.text.includes("Китайский юань"));

		const fromXmlDecl = decodeHttpResponseText(cp1251Bytes, "application/xml");
		assert.equal(fromXmlDecl.charset, "windows-1251");
		assert.ok(fromXmlDecl.text.includes("Доллар США"));
	});

	it("3. parseCbrfXmlDaily parses comma decimals, multi-unit Nominal, and VunitRate accurately", () => {
		const cp1251Bytes = encodeWindows1251(OFFICIAL_CBRF_XML_UTF8);
		const decoded = decodeHttpResponseText(
			cp1251Bytes,
			"application/xml; charset=windows-1251",
		);
		const parsed = parseCbrfXmlDaily(decoded.text);

		assert.equal(parsed.date, "26.12.2026");
		assert.equal(parsed.count, 2);
		assert.equal(parsed.currencies.USD?.name, "Доллар США");
		assert.equal(parsed.currencies.USD?.nominal, 1);
		assert.equal(parsed.currencies.USD?.value, 101.6797);
		assert.equal(parsed.currencies.USD?.unitRate, 101.6797);
		assert.equal(parsed.currencies.CNY?.nominal, 10);
		assert.equal(parsed.currencies.CNY?.value, 139.452);
		assert.equal(parsed.currencies.CNY?.unitRate, 13.9452);
	});

	it("4. Default endpoint is official cbr.ru/scripts/XML_daily.asp; rejects HTTP 500, HTML, and empty XML", async () => {
		let requestedUrl = "";
		const cp1251Bytes = encodeWindows1251(OFFICIAL_CBRF_XML_UTF8);
		const decoded = decodeHttpResponseText(
			cp1251Bytes,
			"application/xml; charset=windows-1251",
		);

		const okRes = await runFetchCbrfRates(
			{},
			{
				fetch: async (url: string) => {
					requestedUrl = url;
					return {
						ok: true,
						status: 200,
						charset: decoded.charset,
						text: decoded.text,
						json: null,
					};
				},
			},
		);
		assert.equal(requestedUrl, "https://www.cbr.ru/scripts/XML_daily.asp");
		assert.equal(okRes.ok, true);
		assert.equal(okRes.charset, "windows-1251");
		assert.equal(okRes.count, 2);

		await assert.rejects(
			() =>
				runFetchCbrfRates(
					{},
					{
						fetch: async () => ({
							ok: false,
							status: 500,
							text: "Internal Server Error",
							json: null,
						}),
					},
				),
			/HTTP 500/,
		);

		await assert.rejects(
			() =>
				runFetchCbrfRates(
					{},
					{
						fetch: async () => ({
							ok: true,
							status: 200,
							text: "<html><body>Service temporarily unavailable</body></html>",
							json: null,
						}),
					},
				),
			/ValCurs/,
		);

		assert.throws(
			() => parseCbrfXmlDaily('<ValCurs Date="26.12.2026"></ValCurs>'),
			/Valute/,
		);
		assert.throws(
			() =>
				parseCbrfXmlDaily(
					'<ValCurs Date="26.12.2026"><Valute><CharCode>USD</CharCode><Nominal>0</Nominal><Value>99,1</Value></Valute></ValCurs>',
				),
			/USD/,
		);
	});
});
