import assert from "node:assert";
import { describe, test } from "node:test";
import {
	NEUTRAL_CLINIC_DISPLAY_NAME,
	buildSmartMobileShortName,
	escapeHtml,
	isValidRussianInn,
	isValidRussianPhone,
	resolveClinicDisplayName,
	splitLine,
} from "../utils/strings.js";
import { multiImplantFixtureInputSchema } from "../radiology/v33dContracts.js";

describe("isValidRussianInn", () => {
	test("returns true for null, undefined, or empty string", () => {
		assert.strictEqual(isValidRussianInn(null), true);
		assert.strictEqual(isValidRussianInn(undefined), true);
		assert.strictEqual(isValidRussianInn(""), true);
	});

	test("returns false for invalid lengths", () => {
		assert.strictEqual(isValidRussianInn("123456789"), false); // 9 digits
		assert.strictEqual(isValidRussianInn("12345678901"), false); // 11 digits
		assert.strictEqual(isValidRussianInn("1234567890123"), false); // 13 digits
	});

	test("returns true for valid 10-digit INNs", () => {
		assert.strictEqual(isValidRussianInn("7728168971"), true);
		assert.strictEqual(isValidRussianInn("7707083893"), true);
		assert.strictEqual(isValidRussianInn("1234567894"), true);
	});

	test("returns false for invalid 10-digit INNs", () => {
		// Correct one is 7728168971
		assert.strictEqual(isValidRussianInn("7728168972"), false);
		// Correct one is 1234567894
		assert.strictEqual(isValidRussianInn("1234567895"), false);
	});

	test("returns true for valid 12-digit INNs", () => {
		assert.strictEqual(isValidRussianInn("500100732259"), true);
		assert.strictEqual(isValidRussianInn("123456789047"), true);
	});

	test("returns false for invalid 12-digit INNs", () => {
		// Correct one is 500100732259
		assert.strictEqual(isValidRussianInn("500100732258"), false);
		assert.strictEqual(isValidRussianInn("500100732269"), false);
		// Correct one is 123456789047
		assert.strictEqual(isValidRussianInn("123456789048"), false);
	});

	test("handles formatting characters (spaces, hyphens)", () => {
		assert.strictEqual(isValidRussianInn(" 7728168971 "), true);
		assert.strictEqual(isValidRussianInn("772-816-89-71"), true);
		assert.strictEqual(isValidRussianInn("5001 0073 2259"), true);
		assert.strictEqual(isValidRussianInn(" 5001 0073 22 58 "), false); // Invalid check digit with formatting
	});
});

describe("splitLine", () => {
	test("splits simple strings with a delimiter", () => {
		assert.deepStrictEqual(splitLine("a,b,c", ","), ["a", "b", "c"]);
	});

	test("trims whitespace around values", () => {
		assert.deepStrictEqual(splitLine(" a , b , c ", ","), ["a", "b", "c"]);
	});

	test("ignores delimiters within double quotes", () => {
		// The utility strips out the quotes based on the current implementation
		assert.deepStrictEqual(splitLine('a,"b,c",d', ","), ["a", "b,c", "d"]);
	});

	test("ignores delimiters within double quotes with spaces", () => {
		assert.deepStrictEqual(splitLine(' a , "b, c" , d ', ","), [
			"a",
			"b, c",
			"d",
		]);
	});

	test("handles empty string delimiter", () => {
		assert.deepStrictEqual(splitLine("abc", ""), ["abc"]);
		assert.deepStrictEqual(splitLine("", ""), [""]);
	});

	test("handles empty string", () => {
		assert.deepStrictEqual(splitLine("", ","), [""]);
	});

	test("handles consecutive delimiters", () => {
		assert.deepStrictEqual(splitLine("a,,c", ","), ["a", "", "c"]);
	});

	test("handles leading and trailing delimiters", () => {
		assert.deepStrictEqual(splitLine(",a,b,", ","), ["", "a", "b", ""]);
	});

	test("handles other delimiters", () => {
		assert.deepStrictEqual(splitLine("a|b|c", "|"), ["a", "b", "c"]);
		assert.deepStrictEqual(splitLine("first\tsecond\tthird", "\t"), [
			"first",
			"second",
			"third",
		]);
	});

	test("handles multiple quoted segments", () => {
		assert.deepStrictEqual(splitLine('a,"b",c,"d"', ","), ["a", "b", "c", "d"]);
		assert.deepStrictEqual(splitLine('"a,b",c,"d,e"', ","), [
			"a,b",
			"c",
			"d,e",
		]);
	});

	test("handles empty quotes", () => {
		assert.deepStrictEqual(splitLine('a,"",c', ","), ["a", "", "c"]);
		assert.deepStrictEqual(splitLine('""', ","), [""]);
	});

	test("handles unclosed quotes", () => {
		assert.deepStrictEqual(splitLine('a,"b,c', ","), ["a", "b,c"]);
		assert.deepStrictEqual(splitLine('a,"b', ","), ["a", "b"]);
	});

	test("handles strings with only delimiters", () => {
		assert.deepStrictEqual(splitLine(",", ","), ["", ""]);
		assert.deepStrictEqual(splitLine(",,", ","), ["", "", ""]);
	});

	test("handles strings with only whitespaces", () => {
		assert.deepStrictEqual(splitLine("   ", ","), [""]);
	});

	test("handles strings with no delimiters", () => {
		assert.deepStrictEqual(splitLine("hello", ","), ["hello"]);
		assert.deepStrictEqual(splitLine("hello world", ","), ["hello world"]);
	});

	test("handles emojis and unicode characters", () => {
		assert.deepStrictEqual(splitLine("👋,🌍,🔥", ","), ["👋", "🌍", "🔥"]);
		assert.deepStrictEqual(splitLine("привет,мир", ","), ["привет", "мир"]);
	});

	test("handles newlines inside quotes", () => {
		assert.deepStrictEqual(splitLine('a,"b\nc",d', ","), ["a", "b\nc", "d"]);
	});

	test("preserves spaces inside quotes but trims outside", () => {
		assert.deepStrictEqual(splitLine('  " a b "  ,  c  ', ","), ["a b", "c"]);
	});

	test("handles whitespace around empty elements", () => {
		assert.deepStrictEqual(splitLine("a, ,c", ","), ["a", "", "c"]);
	});

	test("handles quotes used as escape for delimiter only", () => {
		assert.deepStrictEqual(splitLine('","', ","), [","]);
	});

	test("handles quotes adjacent to characters without delimiters", () => {
		assert.deepStrictEqual(splitLine('a,"b""c",d', ","), ["a", "bc", "d"]);
	});
});

describe("isValidRussianPhone — Mobile & Geographic Urban Codes (DEF / ABC)", () => {
	test("validates Russian mobile numbers (prefix 9)", () => {
		assert.strictEqual(isValidRussianPhone("+7 (916) 123-45-67"), true);
		assert.strictEqual(isValidRussianPhone("89260001122"), true);
		assert.strictEqual(isValidRussianPhone("9991234567"), true);
	});

	test("validates Russian geographic urban numbers (Moscow 495, 499, SPb 812, Ekaterinburg 343)", () => {
		assert.strictEqual(isValidRussianPhone("+7 (495) 123-45-67"), true, "Moscow 495 must be valid");
		assert.strictEqual(isValidRussianPhone("8 (499) 765-43-21"), true, "Moscow 499 must be valid");
		assert.strictEqual(isValidRussianPhone("+7 (812) 555-44-33"), true, "SPb 812 must be valid");
		assert.strictEqual(isValidRussianPhone("+7 (343) 200-11-22"), true, "Ekaterinburg 343 must be valid");
		assert.strictEqual(isValidRussianPhone("8432001122"), true, "Kazan 843 must be valid");
	});

	test("rejects invalid, short, or foreign phone formats", () => {
		assert.strictEqual(isValidRussianPhone(null), false);
		assert.strictEqual(isValidRussianPhone(undefined), false);
		assert.strictEqual(isValidRussianPhone(""), false);
		assert.strictEqual(isValidRussianPhone("123"), false);
		assert.strictEqual(isValidRussianPhone("+7 (123) 456-78-90"), false, "Prefix 1 is not valid in Russia");
		assert.strictEqual(isValidRussianPhone("+7 (012) 345-67-89"), false, "Prefix 0 is not valid in Russia");
	});
});

describe("escapeHtml (SSOT XSS sanitizer)", () => {
	test("escapes all 5 HTML special characters in XSS payload", () => {
		const payload = `<img src=x onerror="alert('1')">&`;
		assert.strictEqual(
			escapeHtml(payload),
			"&lt;img src=x onerror=&quot;alert(&#39;1&#39;)&quot;&gt;&amp;",
		);
	});

	test("handles null, undefined, numbers, booleans, and strips control chars safely", () => {
		assert.strictEqual(escapeHtml(null), "");
		assert.strictEqual(escapeHtml(undefined), "");
		assert.strictEqual(escapeHtml(0), "0");
		assert.strictEqual(escapeHtml(42.5), "42.5");
		assert.strictEqual(escapeHtml(false), "false");
		assert.strictEqual(escapeHtml("A\x00B\x07C\nD\tE"), "ABC\nD\tE");
	});
});

describe("buildSmartMobileShortName (SSOT word-boundary shortener)", () => {
	test("handles all required clinic name edge cases without mid-word Cyrillic cuts", () => {
		assert.strictEqual(
			buildSmartMobileShortName("Стоматологическая клиника DENTE (Демо)"),
			"DENTE (Демо)",
		);
		assert.strictEqual(buildSmartMobileShortName("Улыбка Плюс"), "Улыбка Плюс");
		assert.strictEqual(
			buildSmartMobileShortName("ООО «Дентал Сервис Центр»"),
			"Дентал Сервис",
		);
		assert.strictEqual(buildSmartMobileShortName(""), "");
		assert.strictEqual(
			buildSmartMobileShortName("Супердлинноназваниеклиники"),
			"Супердлинноназва",
		);
		assert.strictEqual(buildSmartMobileShortName("Дент"), "Дент");
	});

	test("strips trailing punctuation/brackets, overrides mid-word rawShortName, preserves explicit shortName", () => {
		assert.strictEqual(
			buildSmartMobileShortName("ИП Иванов (Ортодонтия и имплантация)"),
			"Иванов",
		);
		assert.strictEqual(
			buildSmartMobileShortName("АБВГДЕЁЖЗИЙКЛМН("),
			"АБВГДЕЁЖЗИЙКЛМН",
		);
		assert.strictEqual(
			buildSmartMobileShortName("Стоматологическая клиника DENTE (Демо)", "Стоматологическа"),
			"DENTE (Демо)",
		);
		assert.strictEqual(
			buildSmartMobileShortName("Стоматологическая клиника DENTE (Демо)", "ДЕНТЕ"),
			"ДЕНТЕ",
		);
		assert.strictEqual(
			buildSmartMobileShortName("АБВГДЕЁЖЗИЙКЛМНО Плюс"),
			"АБВГДЕЁЖЗИЙКЛМНО",
		);
		assert.strictEqual(
			buildSmartMobileShortName("ООО Стоматологическая клиника Улыбка"),
			"Улыбка",
		);
	});
});

describe("resolveClinicDisplayName (SSOT zero phantom clinic brand)", () => {
	test("returns trimmed real clinic name when provided", () => {
		assert.strictEqual(resolveClinicDisplayName("  Клиника Улыбка  "), "Клиника Улыбка");
		assert.strictEqual(
			resolveClinicDisplayName("Клиника Улыбка", { isDemo: true, demoFallback: "Демо" }),
			"Клиника Улыбка",
		);
	});

	test("returns neutral fallback without inventing brand or legal entities in production", () => {
		assert.strictEqual(resolveClinicDisplayName(undefined), NEUTRAL_CLINIC_DISPLAY_NAME);
		assert.strictEqual(resolveClinicDisplayName(null), "Стоматологическая клиника");
		assert.strictEqual(resolveClinicDisplayName("   "), "Стоматологическая клиника");
		assert.strictEqual(resolveClinicDisplayName("", { fallback: "" }), "");
		assert.strictEqual(
			resolveClinicDisplayName("", { isDemo: false, demoFallback: "ООО Демо", fallback: "" }),
			"",
		);
	});

	test("uses demoFallback only when isDemo === true and demoFallback is non-empty", () => {
		assert.strictEqual(
			resolveClinicDisplayName("", { isDemo: true, demoFallback: "  ООО Демо  ", fallback: "" }),
			"ООО Демо",
		);
		assert.strictEqual(
			resolveClinicDisplayName("", { isDemo: true, demoFallback: "   ", fallback: "Резерв" }),
			"Резерв",
		);
	});
});

describe("multiImplantFixtureInputSchema (zero fake vendor brand default)", () => {
	const baseFixture = {
		id: "fix-1",
		toothFdi: 36,
		diameterMm: 4.0,
		lengthMm: 10.0,
		apexMm: [0, 0, -10] as const,
		platformMm: [0, 0, 0] as const,
	};

	test("defaults omitted brand to empty string instead of Osstem", () => {
		const parsed = multiImplantFixtureInputSchema.safeParse(baseFixture);
		assert.strictEqual(parsed.success, true);
		if (parsed.success) {
			assert.strictEqual(parsed.data.brand, "");
			assert.notStrictEqual(parsed.data.brand, "Osstem");
		}
	});

	test("preserves explicit brand, rejects >80 chars, and rejects invalid FDI", () => {
		const withBrand = multiImplantFixtureInputSchema.safeParse({
			...baseFixture,
			brand: "Универсальный",
		});
		assert.strictEqual(withBrand.success, true);
		if (withBrand.success) {
			assert.strictEqual(withBrand.data.brand, "Универсальный");
		}
		assert.strictEqual(
			multiImplantFixtureInputSchema.safeParse({ ...baseFixture, brand: "x".repeat(81) }).success,
			false,
		);
		assert.strictEqual(
			multiImplantFixtureInputSchema.safeParse({ ...baseFixture, toothFdi: 99 }).success,
			false,
		);
	});
});
