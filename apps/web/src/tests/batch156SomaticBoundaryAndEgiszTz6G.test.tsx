/**
 * batch156SomaticBoundaryAndEgiszTz6G.test.tsx
 *
 * Batch156 regression & 6G behavioral tests (zero source-grep, zero any / ! / as unknown as):
 * 1. somaticTextParser: extracts customAllergyNotes across Unicode Cyrillic boundaries,
 *    deduplicates known boolean allergens, handles mixed sentences/negations/parentheses/ЭКС.
 * 2. useAnamnesisAutosave: preserves both known + custom allergens in buildAllergyAwareAnamnesisNorm
 *    without duplicating or leaking into chronic somatic diseases.
 * 3. EgiszBlankPermissionsWidget -> EgiszAuditLogDrawer: wires useEffectiveClinicTimezone()
 *    for Europe/Samara and Asia/Vladivostok across New Year midnight 2026-12-31T20:30:00.000Z.
 * 4. htmlButtonAssertions SSOT guards against Tailwind disabled:opacity-45 false positives
 *    while catching real boolean disabled attributes.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { EgiszAuditLogDrawer, mapRemdRecordToAuditLogItem } from "../components/integrations/egiszModules/EgiszAuditLogDrawer";
import { EgiszBlankPermissionsWidget } from "../components/integrations/egiszModules/EgiszBlankPermissionsWidget";
import { mapOutboxRowToRemdRecord } from "../components/egisz/egiszJournalData";
import { parseSafetyProfileFromText } from "../components/patients/safetyMath/somaticTextParser";
import { buildAllergyAwareAnamnesisNorm } from "../components/visit/anamnesisTab/useAnamnesisAutosave";
import { createTestDashboard } from "../components/schedule/__tests__/scheduleTestFixtures";
import { useAppStore } from "../store/appStore";
import { findButtonTags, hasDisabledAttrOnTag, hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions";

function findEgiszDrawerElement(node: React.ReactNode): React.ReactElement<{ clinicTimezone?: string | undefined }> | null {
	if (!node || typeof node !== "object") return null;
	if (Array.isArray(node)) {
		for (const child of node) {
			const found = findEgiszDrawerElement(child);
			if (found) return found;
		}
		return null;
	}
	if (React.isValidElement(node)) {
		if (node.type === EgiszAuditLogDrawer) {
			const props = node.props;
			const clinicTimezone =
				typeof props === "object" && props !== null && "clinicTimezone" in props && typeof props.clinicTimezone === "string"
					? props.clinicTimezone
					: undefined;
			return React.createElement(EgiszAuditLogDrawer, {
				isOpen: false,
				onClose: () => {},
				...(clinicTimezone !== undefined ? { clinicTimezone } : {}),
			});
		}
		const props = node.props;
		if (typeof props === "object" && props !== null && "children" in props) {
			return findEgiszDrawerElement(props.children as React.ReactNode);
		}
	}
	return null;
}

describe("Batch156 — somaticTextParser customAllergyNotes, EGISZ clinicTimezone & disabled attr SSOT (6G)", () => {
	it("1. somaticTextParser extracts customAllergyNotes with Unicode boundaries, dedupes known allergens, and rejects negatives", () => {
		const chlor = parseSafetyProfileFromText("Аллергия на хлоргексидин. Гипертония");
		assert.equal(chlor.customAllergyNotes, "хлоргексидин");
		assert.equal(chlor.customChronicNotes, "Гипертония");
		assert.equal(chlor.hasHypertension, true);

		const mixedKnownAndCustom = parseSafetyProfileFromText("Аллергия на лидокаин и хлоргексидин. Гипертония");
		assert.equal(mixedKnownAndCustom.hasLidocaineAllergy, true);
		assert.equal(mixedKnownAndCustom.customAllergyNotes, "хлоргексидин");
		assert.equal(mixedKnownAndCustom.customChronicNotes, "Гипертония");

		const knownOnly = parseSafetyProfileFromText("ВНИМАНИЕ: Аллергия на Лидокаин!");
		assert.equal(knownOnly.hasLidocaineAllergy, true);
		assert.equal(knownOnly.customAllergyNotes, undefined);

		const intoleranceAndParen = parseSafetyProfileFromText("Непереносимость хлоргексидина (сыпь). Диабет");
		assert.equal(intoleranceAndParen.customAllergyNotes, "хлоргексидина (сыпь)");
		assert.equal(intoleranceAndParen.hasDiabetesMellitus, true);
		assert.equal(intoleranceAndParen.customChronicNotes, "Диабет");

		const nestedTrigger = parseSafetyProfileFromText("Аллергия на хлоргексидин, непереносимость мирамистина");
		assert.equal(nestedTrigger.customAllergyNotes, "хлоргексидин, мирамистина");

		const mixedNegation = parseSafetyProfileFromText("Аллергия на хлоргексидин. Аллергия на латекс отрицает");
		assert.equal(mixedNegation.customAllergyNotes, "хлоргексидин");

		const negativeReturn = parseSafetyProfileFromText("Нет аллергии на хлоргексидин");
		assert.equal(negativeReturn.customAllergyNotes, undefined);

		const negatives = [
			"Аллергийный ринит в прошлом, жалоб нет",
			"неаллергический ринит",
			"Нет аллергии на хлоргексидин",
			"Без аллергии на хлоргексидин",
			"Аллергия на хлоргексидин отрицает",
			"Аллергические реакции: отрицает",
			"Полоскание хлоргексидином 0.05%",
			"Лидокаин",
			"Хлоргексидин",
			"Сахарный диабет 2 типа",
		];
		for (const sample of negatives) {
			assert.equal(
				parseSafetyProfileFromText(sample).customAllergyNotes,
				undefined,
				`Expected no customAllergyNotes for "${sample}"`,
			);
		}

		assert.equal(parseSafetyProfileFromText("В анамнезе (ЭКС)").hasPacemakerExs, true);
		assert.equal(parseSafetyProfileFromText("Экспресс-тест норма").hasPacemakerExs, false);
		assert.equal(parseSafetyProfileFromText("нет ЭКС").hasPacemakerExs, false);
	});

	it("2. buildAllergyAwareAnamnesisNorm preserves both known and custom allergens without leaking into chronic diseases", () => {
		const norm = buildAllergyAwareAnamnesisNorm({
			allergies: "Аллергия на лидокаин и хлоргексидин",
			somaticNotes: "Гипертония",
		});
		assert.equal(norm.includes("Лидокаин"), true);
		assert.equal(norm.includes("хлоргексидин"), true);
		const somaticTail = norm.split("Сопутствующие соматические заболевания:")[1] ?? "";
		assert.equal(somaticTail.includes("Гипертония"), true);
		assert.equal(somaticTail.includes("хлоргексидин"), false);
		assert.equal(somaticTail.includes("Лидокаин"), false);
	});

	it("3. EgiszBlankPermissionsWidget passes effective clinicTimezone into EgiszAuditLogDrawer across midnight rollovers", () => {
		const prevDashboard = useAppStore.getState().dashboard;
		const prevActiveClinicId = useAppStore.getState().activeClinicId;
		const midnightUtc = "2026-12-31T20:30:00.000Z";
		const cases = [
			{ timezone: "Europe/Samara", expected: "01.01.2027 00:30", wrongMoscow: "31.12.2026 23:30" },
			{ timezone: "Asia/Vladivostok", expected: "01.01.2027 06:30", wrongMoscow: "31.12.2026 23:30" },
		] as const;

		try {
			for (const entry of cases) {
				const dashboard = createTestDashboard({});
				useAppStore.setState({
					activeClinicId: "all",
					dashboard: {
						...dashboard,
						clinicSettings: {
							...dashboard.clinicSettings,
							profile: {
								...dashboard.clinicSettings.profile,
								timezone: entry.timezone,
							},
						},
					},
				});

				let capturedDrawer: React.ReactElement<{ clinicTimezone?: string | undefined }> | null = null;
				function Probe() {
					const tree = EgiszBlankPermissionsWidget({});
					capturedDrawer = findEgiszDrawerElement(tree);
					return null;
				}
				renderToStaticMarkup(React.createElement(Probe));

				assert.ok(capturedDrawer !== null, "EgiszBlankPermissionsWidget must render EgiszAuditLogDrawer");
				const drawerTz = capturedDrawer.props.clinicTimezone;
				assert.equal(drawerTz, entry.timezone, `Expected drawer clinicTimezone=${entry.timezone}`);

				const mapped = mapRemdRecordToAuditLogItem(
					mapOutboxRowToRemdRecord({
						id: `out-${entry.timezone}`,
						docTypeName: "Протокол приёма",
						status: "registered",
						createdAt: midnightUtc,
						updatedAt: midnightUtc,
						patient: { fullName: "Тестовый Пациент" },
						doctor: { fullName: "Тестовый Врач" },
					}),
					drawerTz,
				);
				assert.equal(mapped.timestamp, entry.expected);
				assert.notEqual(mapped.timestamp, entry.wrongMoscow);
			}
		} finally {
			useAppStore.setState({
				dashboard: prevDashboard,
				activeClinicId: prevActiveClinicId,
			});
		}
	});

	it("4. htmlButtonAssertions ignores Tailwind disabled:opacity-45 and detects real boolean disabled", () => {
		const enabledHtml = '<button data-testid="outbox-enqueue-submit" class="disabled:opacity-45" data-info="disabled">Отправить</button>';
		const disabledHtml = '<button data-testid="outbox-enqueue-submit" class="disabled:opacity-45" disabled="">Отправить</button>';
		assert.equal(hasDisabledButtonAttr(enabledHtml), false);
		assert.equal(hasDisabledButtonAttr(disabledHtml), true);
		const tags = findButtonTags(enabledHtml);
		assert.equal(tags.length, 1);
		assert.equal(hasDisabledAttrOnTag(tags[0] ?? ""), false);
	});
});
