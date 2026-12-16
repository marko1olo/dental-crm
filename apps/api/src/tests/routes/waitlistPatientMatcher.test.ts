import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	type WaitlistPhoneCandidate,
	matchWaitlistPatientPhone,
} from "../../routes/publicBooking/bookingModules/waitlistPatientMatcher.js";

/**
 * Досье S16 / F7 (P2, топ-фикс): публичная заявка листа ожидания обязана
 * прикрепляться к карточке пациента только по строгому совпадению телефона.
 * Фолбэк «первый попавшийся кандидат» (phoneCandidates[0]) — дефект: запись
 * ПДн в чужую карточку.
 */
describe("matchWaitlistPatientPhone (S16-F7)", () => {
	it("принимает точное совпадение последних 10 цифр", () => {
		const candidates: WaitlistPhoneCandidate[] = [
			{ id: "card-1", phone: "+7 (912) 345-67-89" },
		];
		const matched = matchWaitlistPatientPhone(
			candidates,
			"+7 (912) 345-67-89",
			"+79123456789",
			"9123456789",
		);
		assert.equal(matched?.id, "card-1");
	});

	it("принимает точное совпадение нормализованного телефона", () => {
		const candidates: WaitlistPhoneCandidate[] = [
			{ id: "card-2", phone: "89123456789" },
		];
		const matched = matchWaitlistPatientPhone(
			candidates,
			"8 (912) 345-67-89",
			"89123456789",
			"9123456789",
		);
		assert.equal(matched?.id, "card-2");
	});

	it("отвергает кандидата с совпадением по подстроке (цифры в середине номера) — без фолбэка на [0]", () => {
		// Телефон кандидата СОДЕРЖИТ искомые 10 цифр, но не заканчивается ими.
		const candidates: WaitlistPhoneCandidate[] = [
			{ id: "stranger", phone: "+7 9123456789 00" },
		];
		const matched = matchWaitlistPatientPhone(
			candidates,
			"+7 (912) 345-67-89",
			"+79123456789",
			"9123456789",
		);
		assert.equal(matched, undefined);
	});

	it("короткий иностранный номер (<10 цифр) не прикрепляется к первому попавшемуся кандидату", () => {
		const candidates: WaitlistPhoneCandidate[] = [
			{ id: "stranger", phone: "+998901234567" },
		];
		const matched = matchWaitlistPatientPhone(
			candidates,
			"12345",
			"12345",
			"12345",
		);
		assert.equal(matched, undefined);
	});

	it("короткий номер прикрепляется только при точном совпадении строки телефона", () => {
		const candidates: WaitlistPhoneCandidate[] = [
			{ id: "stranger", phone: "99999" },
			{ id: "exact", phone: "12345" },
		];
		const matched = matchWaitlistPatientPhone(candidates, "12345", "12345", "12345");
		assert.equal(matched?.id, "exact");
	});

	it("пустой список кандидатов — новая карточка (undefined)", () => {
		const matched = matchWaitlistPatientPhone([], "+7 (912) 345-67-89", "+79123456789", "9123456789");
		assert.equal(matched, undefined);
	});
});
