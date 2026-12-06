import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	convertKeyboardMistype,
	expandSmartQueryVariants,
	matchSmartClinicQuery,
	normalizePhoneDigits,
	searchSmartClinicItems,
	transliterateLatinToCyrillic,
} from "../smartClinicSearch";

describe("smartClinicSearch (F11-C Craft Base)", () => {
	it("converts QWERTY mistype and Latin translit to Cyrillic equivalents", () => {
		assert.equal(convertKeyboardMistype("bdfyjd"), "иванов");
		assert.equal(transliterateLatinToCyrillic("ivanov"), "иванов");
		assert.equal(transliterateLatinToCyrillic("shch"), "щ");

		const variants = expandSmartQueryVariants("bdfyjd");
		assert.ok(variants.includes("иванов"));
	});

	it("normalizes RF phone formats and matches last 4 digits cleanly", () => {
		assert.equal(normalizePhoneDigits("+7 (916) 123-45-67"), "9161234567");
		assert.equal(normalizePhoneDigits("89161234567"), "9161234567");

		const fullMatch = matchSmartClinicQuery(
			["Соколов Алексей"],
			"89161234567",
			["+7 (916) 123-45-67"],
		);
		assert.equal(fullMatch.matched, true);
		assert.equal(fullMatch.matchedPhone, true);

		const tailMatch = matchSmartClinicQuery(
			["Соколов Алексей"],
			"4567",
			["+79161234567"],
		);
		assert.equal(tailMatch.matched, true);
		assert.equal(tailMatch.matchedPhone, true);
	});

	it("handles ё->е normalization, typos, and protects short surnames against false positives", () => {
		const yoMatch = matchSmartClinicQuery(["Фёдоров Пётр"], "федоров");
		assert.equal(yoMatch.matched, true);

		const typoMatch = matchSmartClinicQuery(["Смирнова Анна"], "Смернова");
		assert.equal(typoMatch.matched, true);

		const shortFalsePositive = matchSmartClinicQuery(["Ли"], "Лю");
		assert.equal(shortFalsePositive.matched, false);
	});

	it("ranks smart clinic search items across keyboard mistype and translit", () => {
		const services = [
			{ id: "1", title: "Лечение кариеса (световая пломба)", code: "A16.07.002" },
			{ id: "2", title: "Профессиональная гигиена полости рта", code: "A16.07.051" },
			{ id: "3", title: "Удаление зуба простое", code: "A16.07.001" },
		];

		const mistyped = searchSmartClinicItems(services, "rfhb", (s) => ({
			text: [s.title, s.code],
		}));
		assert.equal(mistyped.length, 1);
		assert.equal(mistyped[0]?.item.id, "1");

		const translit = searchSmartClinicItems(services, "gigiena", (s) => ({
			text: [s.title, s.code],
		}));
		assert.equal(translit.length, 1);
		assert.equal(translit[0]?.item.id, "2");
	});
});
