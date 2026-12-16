/**
 * dentalSpecialtyDomains.ts — канон клинических доменов стоматологии (S18-3).
 *
 * ЗАЧЕМ. До S18-3 clinical domain union был объявлен руками дважды: в api
 * soapDiaryRenderer.ts (10 значений, потребитель emrSaviorDaemon.ts) и в web
 * icd10Types.ts (7 значений, подмножество, реэкспорт через icd10DentalCatalog).
 * Person-role канон DentalSpecialty (zod enum в schemas/aiAndEgiszSchemas.ts,
 * ~20 web-потребителей) описывает другую семантику — роли врачей, а не домены
 * — и дословно пересекается с доменами ровно в "pediatric". Любое расхождение
 * трёх списков было тихим.
 *
 * КАНОН. Клинический домен объявляется ОДИН РАЗ здесь: runtime-список (для
 * тестов эквивалентности и проверки каталогов) + выводимый тип. Потребители
 * выводят свои типы из него: soapDiaryRenderer — alias, icd10Types —
 * подмножество (satisfies-привязка литералов). Person-role канон
 * DentalSpecialty остаётся без изменений; пересечение двух канонов — ровно
 * "pediatric", это охраняется типом в
 * apps/api/src/tests/dentalSpecialtyUnionContract.test.ts.
 */

export const dentalClinicalDomains = [
	"therapy",
	"orthopedics",
	"surgery",
	"periodontics",
	"pediatric",
	"endodontics",
	"implantology",
	"diagnosis",
	"administrative",
	"general",
	"orthodontics",
] as const;

export type DentalClinicalDomain = (typeof dentalClinicalDomains)[number];
