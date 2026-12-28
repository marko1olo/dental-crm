import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { organizations, protocolTemplates } from "../db/schema.js";
import {
	ensureClinicalTemplatesSeeded,
	getBuiltInProtocolTemplatesReadOnly,
	LEGACY_TEMPLATE_TITLE_SHA256_ALIASES,
	planClinicalTemplateSeed,
	resolveLegacyTemplateTitleAlias,
} from "../scripts/seedTemplates.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NAMESPACE = `seedTemplatesAliases-${randomUUID()}`;
const ORG_LEGACY_V0 = fixtureUuid(NAMESPACE, 1);
const ORG_LEGACY_V1 = fixtureUuid(NAMESPACE, 2);
const ORG_BOTH = fixtureUuid(NAMESPACE, 3);

const LEGACY_V0_TO_V2: ReadonlyArray<readonly [string, string]> = [
	[
		"Препарирование зуба под коронку ZrO2 / E.max (уступ 0.5–1.0 мм, ретракция, слепок/3Shape TRIOS)",
		"Препарирование зуба под коронку из диоксида циркония / пресс-керамики (уступ 0.5–1.0 мм, ретракция, оттиск / 3D-сканирование)",
	],
	[
		"Примерка каркаса / коронки ZrO2 / E.max (контроль прилегания, окклюзии и цвета VITA)",
		"Примерка каркаса / коронки из диоксида циркония / пресс-керамики (контроль прилегания, окклюзии и цвета VITA)",
	],
	[
		"Постоянная фиксация конструкции ZrO2 / E.max (пескоструй CoJet, Monobond Plus, RelyX U200, RVG)",
		"Постоянная фиксация конструкции из диоксида циркония / пресс-керамики (пескоструй, праймер, композитный цемент, RVG)",
	],
	[
		"Съёмное протезирование (Acry-Free / нейлон, слепки, валики ЦСЧ, постановка, сдача)",
		"Съёмное протезирование (безакриловый термопласт / нейлон, слепки, валики ЦСЧ, постановка, сдача)",
	],
];

const LEGACY_V1_TO_V2: ReadonlyArray<readonly [string, string]> = [
	[
		"Препарирование зуба под коронку из диоксида циркония / пресс-керамики (уступ 0.5–1.0 мм, ретракция, слепок/3Shape TRIOS)",
		"Препарирование зуба под коронку из диоксида циркония / пресс-керамики (уступ 0.5–1.0 мм, ретракция, оттиск / 3D-сканирование)",
	],
	[
		"Постоянная фиксация конструкции из диоксида циркония / пресс-керамики (пескоструй CoJet, Monobond Plus, RelyX U200, RVG)",
		"Постоянная фиксация конструкции из диоксида циркония / пресс-керамики (пескоструй, праймер, композитный цемент, RVG)",
	],
	[
		"Лечение кариеса временного зуба (Twinky Star / Fuji IX / Vitremer)",
		"Лечение кариеса временного зуба (компомер / стеклоиономерный цемент)",
	],
	[
		"Пульпотомия временного моляра (Pulpotec / МТА / коронка NuSmile)",
		"Пульпотомия временного моляра (МТА / стандартная защитная коронка)",
	],
	[
		"Серебрение и глубокое фторирование эмали (Сафорайд / Tiefenfluorid / Белак)",
		"Серебрение и глубокое фторирование эмали (диаминофторид серебра 38%)",
	],
];

const BANNED_COMMERCIAL_BRAND_PATTERNS: ReadonlyArray<RegExp> = [
	/\bIcon\b/i,
	/ProTaper/i,
	/\bEMS\b/,
	/Метрогил/i,
	/Metrogyl/i,
	/Ultrapack/i,
	/3Shape/i,
	/TRIOS/i,
	/Protemp/i,
	/Temp-Bond/i,
	/CoJet/i,
	/Monobond/i,
	/RelyX/i,
	/Panavia/i,
	/Oxyguard/i,
	/Bausch/i,
	/ультракаин/i,
	/викрил/i,
	/Piezotome/i,
	/Грейси/i,
	/Twinky\s*Star/i,
	/Fuji\s*IX/i,
	/Vitremer/i,
	/Clinpro/i,
	/Pulpotec/i,
	/ProRoot/i,
	/NuSmile/i,
	/Сафорайд/i,
	/Tiefenfluorid/i,
	/Белак/i,
	/Air-?Flow/i,
	/\bZrO2\b/i,
	/E\.max/i,
	/Acry-?Free/i,
];

describe("seedTemplates legacy title alias migration (PG18)", { concurrency: false }, () => {
	const canonicalTemplates = getBuiltInProtocolTemplatesReadOnly(ORG_LEGACY_V0);
	const canonicalCount = canonicalTemplates.length;
	const allLegacyPairs = [...LEGACY_V0_TO_V2, ...LEGACY_V1_TO_V2];

	before(async () => {
		await purgeFixtureOrganizations([ORG_LEGACY_V0, ORG_LEGACY_V1, ORG_BOTH]);
		await withFixtureTenant(ORG_LEGACY_V0, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_LEGACY_V0,
				name: "Клиника Legacy v0 Шаблонов",
			});
			await tx.insert(protocolTemplates).values(
				LEGACY_V0_TO_V2.map(([legacyTitle], idx) => ({
					organizationId: ORG_LEGACY_V0,
					title: legacyTitle,
					specialty: "orthopedist" as const,
					visitReason: "Ортопедия",
					treatmentPlanTemplate: `Пользовательский текст v0 #${idx + 1}`,
				})),
			);
		});

		await withFixtureTenant(ORG_LEGACY_V1, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_LEGACY_V1,
				name: "Клиника Legacy v1 Шаблонов",
			});
			await tx.insert(protocolTemplates).values(
				LEGACY_V1_TO_V2.map(([legacyTitle], idx) => ({
					organizationId: ORG_LEGACY_V1,
					title: legacyTitle,
					specialty: "orthopedist" as const,
					visitReason: "Ортопедия",
					treatmentPlanTemplate: `Пользовательский текст v1 #${idx + 1}`,
				})),
			);
		});

		await withFixtureTenant(ORG_BOTH, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_BOTH,
				name: "Клиника С Дублирующими Алиасами",
			});
			const firstPair = LEGACY_V0_TO_V2[0];
			assert.ok(firstPair);
			await tx.insert(protocolTemplates).values([
				{
					organizationId: ORG_BOTH,
					title: firstPair[0],
					specialty: "orthopedist" as const,
					visitReason: "Ортопедия",
				},
				{
					organizationId: ORG_BOTH,
					title: firstPair[1],
					specialty: "orthopedist" as const,
					visitReason: "Ортопедия",
				},
			]);
		});
	});

	after(async () => {
		await purgeFixtureOrganizations([ORG_LEGACY_V0, ORG_LEGACY_V1, ORG_BOTH]);
	});

	test("every SHA-256 alias resolves directly to an existing canonical built-in template title (no multi-hop chains)", () => {
		const canonicalTitleSet = new Set(canonicalTemplates.map((t) => t.title));
		assert.equal(
			Object.keys(LEGACY_TEMPLATE_TITLE_SHA256_ALIASES).length,
			allLegacyPairs.length,
			"Digest registry must cover every v0->v2 and v1->v2 title with zero stale entries",
		);
		for (const [legacyTitle, canonicalTitle] of allLegacyPairs) {
			const digest = createHash("sha256").update(legacyTitle, "utf8").digest("hex");
			assert.equal(
				LEGACY_TEMPLATE_TITLE_SHA256_ALIASES[digest],
				canonicalTitle,
				`Digest mismatch for "${legacyTitle}"`,
			);
			assert.equal(resolveLegacyTemplateTitleAlias(legacyTitle), canonicalTitle);
			assert.equal(
				canonicalTitleSet.has(canonicalTitle),
				true,
				`Alias target "${canonicalTitle}" must exist in BUILT_IN_TEMPLATES`,
			);
			assert.equal(
				resolveLegacyTemplateTitleAlias(canonicalTitle),
				undefined,
				`Alias target "${canonicalTitle}" must not trigger another migration hop`,
			);
		}
		assert.equal(resolveLegacyTemplateTitleAlias("Пользовательский шаблон клиники"), undefined);
		assert.equal(resolveLegacyTemplateTitleAlias("toString"), undefined);
	});

	test("getBuiltInProtocolTemplatesReadOnly contains zero commercial brands or abbreviations in titles and bodies", () => {
		assert.ok(canonicalTemplates.length >= 20);
		for (const tpl of canonicalTemplates) {
			const haystack = [
				tpl.title,
				tpl.prefilledAnamnesis,
				tpl.prefilledObjective,
				tpl.prefilledTreatment,
				tpl.defaultIcd10Label,
			].join("\n");
			for (const rx of BANNED_COMMERCIAL_BRAND_PATTERNS) {
				assert.equal(
					rx.test(haystack),
					false,
					`Built-in template "${tpl.title}" matched banned brand pattern ${rx.source}`,
				);
			}
			assert.equal(
				haystack.includes("Ремайнд"),
				false,
				`Built-in template "${tpl.title}" still contains anglicism "Ремайнд"`,
			);
		}
	});

	test("planClinicalTemplateSeed renames legacy titles without scheduling duplicate inserts", () => {
		const legacySet = new Set(LEGACY_V0_TO_V2.map(([oldTitle]) => oldTitle));
		const plan = planClinicalTemplateSeed(legacySet);
		assert.equal(plan.toRename.length, LEGACY_V0_TO_V2.length);
		assert.equal(plan.toInsert.length, canonicalCount - LEGACY_V0_TO_V2.length);
		for (const [, canonicalTitle] of LEGACY_V0_TO_V2) {
			assert.equal(
				plan.toInsert.some((t) => t.title === canonicalTitle),
				false,
				`Canonical title "${canonicalTitle}" must not be inserted alongside legacy row`,
			);
		}
	});

	test("migrates v0 and v1 legacy titles directly to v2 in-place, preserves custom body, and is idempotent on re-seed", async () => {
		await ensureClinicalTemplatesSeeded(ORG_LEGACY_V0);
		await ensureClinicalTemplatesSeeded(ORG_LEGACY_V0);
		await ensureClinicalTemplatesSeeded(ORG_LEGACY_V1);
		await ensureClinicalTemplatesSeeded(ORG_LEGACY_V1);

		const v0Rows = await withFixtureTenant(ORG_LEGACY_V0, (tx) =>
			tx
				.select()
				.from(protocolTemplates)
				.where(eq(protocolTemplates.organizationId, ORG_LEGACY_V0)),
		);
		assert.equal(v0Rows.length, canonicalCount);
		LEGACY_V0_TO_V2.forEach(([legacyTitle, canonicalTitle], idx) => {
			assert.equal(v0Rows.some((r) => r.title === legacyTitle), false);
			const migrated = v0Rows.find((r) => r.title === canonicalTitle);
			assert.ok(migrated, `Missing migrated v0->v2 row for "${canonicalTitle}"`);
			assert.equal(migrated.treatmentPlanTemplate, `Пользовательский текст v0 #${idx + 1}`);
		});

		const v1Rows = await withFixtureTenant(ORG_LEGACY_V1, (tx) =>
			tx
				.select()
				.from(protocolTemplates)
				.where(eq(protocolTemplates.organizationId, ORG_LEGACY_V1)),
		);
		assert.equal(v1Rows.length, canonicalCount);
		LEGACY_V1_TO_V2.forEach(([legacyTitle, canonicalTitle], idx) => {
			assert.equal(v1Rows.some((r) => r.title === legacyTitle), false);
			const migrated = v1Rows.find((r) => r.title === canonicalTitle);
			assert.ok(migrated, `Missing migrated v1->v2 row for "${canonicalTitle}"`);
			assert.equal(migrated.treatmentPlanTemplate, `Пользовательский текст v1 #${idx + 1}`);
		});
	});

	test("skips duplicate insert when both legacy and canonical titles already exist", async () => {
		const firstPair = LEGACY_V0_TO_V2[0];
		assert.ok(firstPair);

		await ensureClinicalTemplatesSeeded(ORG_BOTH);

		const rows = await withFixtureTenant(ORG_BOTH, (tx) =>
			tx
				.select()
				.from(protocolTemplates)
				.where(eq(protocolTemplates.organizationId, ORG_BOTH)),
		);
		assert.equal(rows.length, canonicalCount + 1);
		assert.equal(rows.filter((r) => r.title === firstPair[1]).length, 1);
	});
});
