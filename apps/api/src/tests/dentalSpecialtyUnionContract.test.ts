import assert from "node:assert/strict";
import test from "node:test";
import {
	dentalClinicalDomains,
	type DentalClinicalDomain,
	type DentalSpecialty,
} from "@dental/shared";
import type { DentalSpecialty as Icd10DentalSpecialty } from "../../../../apps/web/src/components/diagnostics/icd10Types.js";
import {
	renderForm043Diary,
	type SoapNoteStructure,
} from "../ai/clinicalNotes/soapDiaryRenderer.js";

/**
 * S18-3 · Единый канон DentalSpecialty.
 *
 * ПРОБЛЕМА. В дереве жили три НЕЗАВИСИМЫХ hand-written union с одним именем:
 * person-role канон в shared (10 значений, ~20 web-потребителей), domain-union
 * в soapDiaryRenderer.ts (10 значений, потребитель emrSaviorDaemon.ts) и
 * 7-значный union в web icd10Types.ts (реэкспорт через icd10DentalCatalog.ts).
 * Дословно пересекаются они только в "pediatric" — пары therapy/therapist,
 * surgery/surgeon, general/universal морфологически близки, но несовместимы.
 *
 * КОНТРАКТ ПОСЛЕ S18-3. Канон клинических доменов объявлен один раз в shared
 * (`DentalClinicalDomain`); soapDiaryRenderer выводит свой union из него
 * (alias), web icd10Types объявляет подмножество канона
 * (satisfies-привязка к литералам канона). Расхождение больше не может
 * появиться тихо: сломается компиляция этого файла.
 *
 * СВЯЗЬ С PERSON-ROLE КАНОНОМ. Person-role union (`DentalSpecialty`, zod
 * enum в shared) остаётся каноном для ~20 web-потребителей и НЕ
 * переименовывается. С клиническим каноном он пересекается ровно в
 * "pediatric" — это проверяется типом ниже.
 *
 * ПОЧЕМУ ЗДЕСЬ ТОЛЬКО TYPE-ONLY ИМПОРТ web-модуля. Runtime-часть эквивалентности
 * каталога МКБ-10 с каноном живёт в apps/web
 * (tests/dentalSpecialtyIcd10Canon.test.ts): icd10DentalCatalog.ts использует
 * безрасширительные относительные импорты web-конфигурации и под NodeNext
 * программой api не компилируется — тащить его сюда значило бы поднимать
 * храповик чужих ошибок. Тип же icd10Types.ts компилируется чисто.
 */

/* ------------------------------------------------------------------ *
 * TYPE-LEVEL: единый источник.
 * ------------------------------------------------------------------ */

/** Union, которым реально работает рендерер дневника 043/у. */
type RendererSpecialty = SoapNoteStructure["specialty"];

type Exactly<A, B> = [A] extends [B] ? ([B] extends [A] ? true : never) : never;

// Рендерер работает на общем каноне: alias, а не копия литералов.
const _rendererUsesSharedCanon: Exactly<RendererSpecialty, DentalClinicalDomain> = true;

// Пересечение клинического канона с person-role каноном — ровно "pediatric":
// расширять пересечение новыми литералами с обеих сторон — ошибка компиляции.
type CanonOverlap = Extract<DentalClinicalDomain, DentalSpecialty>;
const _canonOverlapIsPediatricOnly: Exactly<CanonOverlap, "pediatric"> = true;

/* ------------------------------------------------------------------ *
 * TYPE-LEVEL: подмножество-совместимость icd10.
 * ------------------------------------------------------------------ */

// 7-значный union МКБ-10 должен оставаться подмножеством общего канона.
// Обратное сломает компиляцию здесь, а не в проде.
type Icd10SubsetOfCanon = [Icd10DentalSpecialty] extends [DentalClinicalDomain] ? true : never;
const _icd10IsSubset: Icd10SubsetOfCanon = true;

/* ------------------------------------------------------------------ *
 * RUNTIME: эквивалентность канона и рендерера.
 * ------------------------------------------------------------------ */

function minimalSoap(specialty: RendererSpecialty): Omit<SoapNoteStructure, "form043Text"> {
	return {
		specialty,
		subjective: { complaints: [], anamnesis: "Тест канона специализаций." },
		objective: { rawObjectiveText: "Без особенностей." },
		assessment: {
			icd10Code: "K00.0",
			diagnosisTitleRu: "Тест",
			isToothSpecific: false,
			validationStatus: "valid",
		},
		plan: { procedures: [], materials: [], homeCareRecommendations: [] },
	};
}

test("канон клинических доменов в shared — 11 значений, включая pediatric", () => {
	assert.equal(dentalClinicalDomains.length, 11);
	for (const expected of [
		"therapy",
		"orthopedics",
		"surgery",
		"orthodontics",
		"periodontics",
		"pediatric",
		"endodontics",
		"implantology",
		"diagnosis",
		"administrative",
		"general",
	]) {
		assert.ok(
			(dentalClinicalDomains as readonly string[]).includes(expected),
			`в каноне нет ${expected}`,
		);
	}
});

test("renderForm043Diary знает каждый домен канона — без fallback-подписи", () => {
	for (const domain of dentalClinicalDomains) {
		const rendered = renderForm043Diary(minimalSoap(domain));
		assert.ok(
			!rendered.includes("Специальность: Стоматология"),
			`specialtyRuMap не покрыл домен ${domain}`,
		);
	}
});
