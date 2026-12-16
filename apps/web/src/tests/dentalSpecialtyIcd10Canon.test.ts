import assert from "node:assert/strict";
import test from "node:test";
import { dentalClinicalDomains } from "@dental/shared";
import { DENTAL_ICD10_CATALOG } from "../components/diagnostics/icd10DentalCatalog.js";

/**
 * S18-3 · Каталог МКБ-10 живёт на едином клиническом каноне.
 *
 * Union специализаций каталога объявлен в icd10Types.ts как подмножество
 * канона DentalClinicalDomain (satisfies-привязка, S18-3) — это охраняет
 * ТИПЫ. Здесь охраняется RUNTIME: сами записи каталога (частей 1 и 2) не
 * могли получить специальность вне канона. До S18-3 union жил руками и
 * расходился с остальным деревом дословно везде, кроме "pediatric".
 *
 * Type-level охрана той же пары — в
 * apps/api/src/tests/dentalSpecialtyUnionContract.test.ts.
 */

test("каталог МКБ-10 использует только домены клинического канона", () => {
	const canon = new Set<string>(dentalClinicalDomains);
	const offenders = new Set<string>();
	for (const item of DENTAL_ICD10_CATALOG) {
		if (!canon.has(item.specialty)) offenders.add(item.specialty);
	}
	assert.deepEqual(
		[...offenders],
		[],
		"специальности каталога МКБ-10 вне клинического канона",
	);
});

test("специализации записей каталога — измеренный срез (general объявлен, но записями не используется)", () => {
	const used = new Set<string>(DENTAL_ICD10_CATALOG.map((item) => item.specialty));
	// Замер по каталогу (55 записей): therapy 32, periodontics 8, surgery 7,
	// orthodontics 5, orthopedics 2, pediatric 1. Литерал "general" остаётся
	// в типе для ручных/новых записей, но записями каталога пока не используется
	// — ассерт фиксирует срез, чтобы падение чего-то из использованного
	// не прошло незамеченным.
	assert.deepEqual(
		[...used].sort(),
		["orthodontics", "orthopedics", "pediatric", "periodontics", "surgery", "therapy"],
	);
});
