import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { eq } from "drizzle-orm";
import { organizations, protocolTemplates } from "../db/schema.js";
import {
	ensureClinicalTemplatesSeeded,
	getBuiltInProtocolTemplatesReadOnly,
	LEGACY_TEMPLATE_TITLE_ALIASES,
	planClinicalTemplateSeed,
} from "../scripts/seedTemplates.js";
import {
	fixtureUuid,
	purgeFixtureOrganizations,
	withFixtureTenant,
} from "./support/fixtureOrganizations.js";

const NAMESPACE = `seedTemplatesAliases-${randomUUID()}`;
const ORG_LEGACY = fixtureUuid(NAMESPACE, 1);
const ORG_BOTH = fixtureUuid(NAMESPACE, 2);

describe("seedTemplates legacy title alias migration (PG18)", { concurrency: false }, () => {
	const canonicalCount = getBuiltInProtocolTemplatesReadOnly(ORG_LEGACY).length;
	const legacyEntries = Object.entries(LEGACY_TEMPLATE_TITLE_ALIASES);

	before(async () => {
		await purgeFixtureOrganizations([ORG_LEGACY, ORG_BOTH]);
		await withFixtureTenant(ORG_LEGACY, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_LEGACY,
				name: "Клиника Legacy Шаблонов",
			});
			await tx.insert(protocolTemplates).values(
				legacyEntries.map(([legacyTitle], idx) => ({
					organizationId: ORG_LEGACY,
					title: legacyTitle,
					specialty: "orthopedist" as const,
					visitReason: "Ортопедия",
					treatmentPlanTemplate: `Пользовательский текст клиники #${idx + 1}`,
				})),
			);
		});

		await withFixtureTenant(ORG_BOTH, async (tx) => {
			await tx.insert(organizations).values({
				id: ORG_BOTH,
				name: "Клиника С Дублирующими Алиасами",
			});
			const firstPair = legacyEntries[0];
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
		await purgeFixtureOrganizations([ORG_LEGACY, ORG_BOTH]);
	});

	test("planClinicalTemplateSeed renames legacy titles without scheduling duplicate inserts", () => {
		const legacySet = new Set(legacyEntries.map(([oldTitle]) => oldTitle));
		const plan = planClinicalTemplateSeed(legacySet);
		assert.equal(plan.toRename.length, legacyEntries.length);
		assert.equal(plan.toInsert.length, canonicalCount - legacyEntries.length);
		for (const [, canonicalTitle] of legacyEntries) {
			assert.equal(
				plan.toInsert.some((t) => t.title === canonicalTitle),
				false,
				`Canonical title "${canonicalTitle}" must not be inserted alongside legacy row`,
			);
		}
	});

	test("migrates legacy ZrO2 / E.max / Acry-Free titles in-place, preserves custom body, and is idempotent on re-seed", async () => {
		await ensureClinicalTemplatesSeeded(ORG_LEGACY);
		await ensureClinicalTemplatesSeeded(ORG_LEGACY);

		const rows = await withFixtureTenant(ORG_LEGACY, (tx) =>
			tx
				.select()
				.from(protocolTemplates)
				.where(eq(protocolTemplates.organizationId, ORG_LEGACY)),
		);
		assert.equal(rows.length, canonicalCount);

		legacyEntries.forEach(([legacyTitle, canonicalTitle], idx) => {
			assert.equal(rows.some((r) => r.title === legacyTitle), false);
			const migrated = rows.find((r) => r.title === canonicalTitle);
			assert.ok(migrated, `Missing migrated row for "${canonicalTitle}"`);
			assert.equal(migrated.treatmentPlanTemplate, `Пользовательский текст клиники #${idx + 1}`);
		});
	});

	test("skips duplicate insert when both legacy and canonical titles already exist", async () => {
		const firstPair = legacyEntries[0];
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
