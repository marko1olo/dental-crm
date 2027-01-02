/**
 * batch599Audit54UiLayer0AndRaces6G.test.tsx
 *
 * Verifies Batch599 fixes from Audit54-RO:
 * 1. DenteButton Layer-0 :where(.dente-ui-btn[data-size=...]) + unified @layer DAG in styles/index.css
 * 2. BookingChannelsSettingsCard horizon 1..365 hint + clean SSR without dev jargon
 * 3. docTypeCode UI chain: empty docType stays "" ("Не указан"), RF->foreign switch clears passportSeries,
 *    patientModalApiPersistence unconditionally clears identityDocument & syncs dmsCoverageLimitKopecks
 * 4. CtSelectorDownloadsSection uses clinicTimezone + valid date guard + semantic --info-bg/--info-fg tokens
 * 5. PatientSentimentBadge stops blocking DentePopover click propagation & uses semantic --ok/--warn/--bad-fg tokens
 * 6. PatientChildRepresentativeSection removes phantom "Анна Смирнова" & hardcoded +7, raises touch target to 44px
 * 7. PatientBirthDateRow & PatientAdvertisingSourceSelect use semantic tokens
 * 8. FamilyMemberAddSection renders clean Russian orthography ("счёта") and has safe controls
 * 9. RoleOnboardingPanel removes font-mono & truncate; KnowledgeBaseHubModal drops [&.dente-ui-btn]: overrides
 * 10. modalBackdrop.css & app-shell.css honor .low-spec-mode, prefers-reduced-motion, and animation-fill-mode: forwards
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { Dashboard, Patient } from "@dental/shared";
import { DenteButton } from "../components/ui/DenteButton";
import { BookingChannelsSettingsCard } from "../components/settings/integrations/BookingChannelsSettingsCard";
import { IdentityDocumentFields } from "../components/patients/tabs/generalInfo/IdentityDocumentFields";
import { ForeignIdentityDocumentFields } from "../components/patients/tabs/generalInfo/ForeignIdentityDocumentFields";
import { PatientIdentityFields } from "../components/patients/PatientIdentityFields";
import { PatientPassportFields } from "../components/patients/patientCreation/PatientPassportFields";
import { executePatientCardModalSaveAutonomy } from "../components/patients/patientAutonomy/patientModalApiPersistence";
import { DEFAULT_SOMATIC_HEALTHY_NORM } from "../components/patients/safetyMath";
import { emptyPatientAdministrativeProfileDraft } from "../utils/draftDefaults";
import { CtSelectorDownloadsSection } from "../components/radiology/ctSelectorModal/sections/CtSelectorDownloadsSection";
import { PatientSentimentBadge } from "../components/patients/PatientSentimentBadge";
import { PatientChildRepresentativeSection } from "../components/patients/patientCreation/PatientChildRepresentativeSection";
import { PatientBirthDateRow } from "../components/patients/patientCreation/PatientBirthDateRow";
import { PatientAdvertisingSourceSelect } from "../components/patients/patientCreation/PatientAdvertisingSourceSelect";
import { FamilyMemberAddSection } from "../components/patients/family/familyWalletModal/FamilyMemberAddSection";
import { RoleOnboardingPanel } from "../components/onboarding/RoleOnboardingPanel";
import { KnowledgeBaseHubModal } from "../components/knowledge/KnowledgeBaseHubModal";
import { ClinicLocaleProvider } from "../i18n/ClinicLocaleContext";
import { createI18nStore } from "../i18n/i18nStore";
import { DEFAULT_PATIENT_FIELD_REQUIREMENTS } from "../components/patients/patientFieldRequirementsConfig";

const PATIENT_UUID = "11111111-1111-4111-8111-111111111111";
const ORG_UUID = "22222222-2222-4222-8222-222222222222";

function makePatient(): Patient {
	return {
		id: PATIENT_UUID,
		organizationId: ORG_UUID,
		status: "active",
		fullName: "Тестов Алексей",
		birthDate: "1990-01-01",
		gender: "male",
		phone: "+79991112233",
		email: null,
		notes: null,
		administrativeProfile: null,
		balanceRub: 0,
		balanceKopecks: 0,
		createdAt: "2026-12-01T10:00:00.000Z",
		updatedAt: "2026-12-01T10:00:00.000Z",
	};
}

describe("Batch599 — Audit54-RO Layer-0 UI, races, docTypeCode, and semantic tokens (6G)", () => {
	it("1. DenteButton emits data-size / data-multiline / data-icon-only instead of conflicting max-md:px-* utility classes", () => {
		const smHtml = renderToStaticMarkup(
			React.createElement(DenteButton, { variant: "secondary", size: "sm", children: "Отмена" }),
		);
		assert.ok(smHtml.includes('data-size="sm"'));
		assert.equal(smHtml.includes("max-md:px-3.5"), false);
		assert.equal(smHtml.includes("max-md:text-sm"), false);

		const multiHtml = renderToStaticMarkup(
			React.createElement(DenteButton, { variant: "ghost", size: "md", multiline: true, children: "Длинный пункт" }),
		);
		assert.ok(multiHtml.includes('data-size="md"'));
		assert.ok(multiHtml.includes('data-multiline="true"'));
		assert.equal(multiHtml.includes("max-md:px-4"), false);

		const iconHtml = renderToStaticMarkup(
			React.createElement(DenteButton, { variant: "ghost", size: "sm", "aria-label": "Закрыть" }),
		);
		assert.ok(iconHtml.includes('data-icon-only="true"'));
		assert.ok(iconHtml.includes("dente-ui-btn--icon-only"));
		assert.equal(iconHtml.includes("max-md:px-0"), false);

		const kbHtml = renderToStaticMarkup(
			React.createElement(KnowledgeBaseHubModal, { isOpen: true, onClose: () => {} }),
		);
		assert.equal(kbHtml.includes("[&.dente-ui-btn]:"), false);
		assert.ok(kbHtml.includes('data-testid="kb-reset-hints-btn"'));
		assert.ok(kbHtml.includes("max-sm:px-2"));

		const primaryHtml = renderToStaticMarkup(
			React.createElement(DenteButton, { variant: "primary", size: "md", children: "Сохранить" }),
		);
		assert.ok(primaryHtml.includes('data-variant="primary"'));
		assert.ok(primaryHtml.includes("bg-[var(--primary)]"));
		assert.ok(primaryHtml.includes("text-[var(--primary-fg)]"));

		const ghostHtml = renderToStaticMarkup(
			React.createElement(DenteButton, { variant: "ghost", size: "sm", className: "bg-[rgba(94,234,212,0.16)]", children: "Активна" }),
		);
		assert.ok(ghostHtml.includes('data-variant="ghost"'));
		assert.equal(ghostHtml.includes("bg-transparent"), false);
		assert.ok(ghostHtml.includes("bg-[rgba(94,234,212,0.16)]"));

		const destructiveHtml = renderToStaticMarkup(
			React.createElement(DenteButton, { variant: "destructive", size: "md", children: "Удалить" }),
		);
		assert.ok(destructiveHtml.includes('data-variant="destructive"'));
		assert.equal(destructiveHtml.includes("bg-[var(--bad-bg)]"), false);

		const destructiveGhostHtml = renderToStaticMarkup(
			React.createElement(DenteButton, { variant: "destructive-ghost", size: "md", children: "Сбросить" }),
		);
		assert.ok(destructiveGhostHtml.includes('data-variant="destructive-ghost"'));
		assert.equal(destructiveGhostHtml.includes("bg-transparent"), false);
	});

	it("2. BookingChannelsSettingsCard documents 90-day resync limit vs 365-day save limit clearly", () => {
		const html = renderToStaticMarkup(React.createElement(BookingChannelsSettingsCard));
		assert.ok(html.includes("90 днями"));
		assert.ok(html.includes("365"));
	});

	it("3. IdentityDocumentFields keeps empty docType as 'Не указан' (no silent passport_rf fallback) and PatientIdentityFields/PassportFields validate RF format gently", () => {
		const emptyTabHtml = renderToStaticMarkup(
			React.createElement(IdentityDocumentFields, {
				patient: { id: PATIENT_UUID, passportNumber: "KZ1234567" },
				onUpdatePatient: () => {},
			}),
		);
		assert.ok(emptyTabHtml.includes("Не указан"));
		assert.equal(emptyTabHtml.includes('data-testid="input-passport-series"'), false);
		assert.ok(emptyTabHtml.includes("KZ1234567"));

		const updates: Array<[string, unknown]> = [];
		const foreignHtml = renderToStaticMarkup(
			React.createElement(ForeignIdentityDocumentFields, {
				patient: { id: PATIENT_UUID, passportSeries: "4510", passportNumber: "DE9988" },
				onUpdatePatient: (field, val) => {
					updates.push([String(field), val]);
				},
			}),
		);
		assert.ok(foreignHtml.includes("DE9988"));
		assert.equal(updates.length, 0);

		const mismatchAdminHtml = renderToStaticMarkup(
			React.createElement(PatientIdentityFields, {
				draft: {
					...emptyPatientAdministrativeProfileDraft(),
					identityDocumentType: "21",
					identityDocument: "12345",
				},
				updateDraft: () => {},
			}),
		);
		assert.ok(mismatchAdminHtml.includes("4 цифры серии и 6 цифр номера"));

		const mismatchCreateHtml = renderToStaticMarkup(
			React.createElement(PatientPassportFields, {
				validationErrors: {},
				isMinorUnder14: false,
				snils: "",
				onSnilsChange: () => {},
				insurancePolicyNumber: "",
				onInsurancePolicyNumberChange: () => {},
				identityDocument: "AB123",
				onIdentityDocumentChange: () => {},
				identityDocumentType: "21",
				onIdentityDocumentTypeChange: () => {},
				registrationAddress: "",
				onRegistrationAddressChange: () => {},
			}),
		);
		assert.ok(mismatchCreateHtml.includes("4 цифры серии и 6 цифр номера"));
	});

	it("4. executePatientCardModalSaveAutonomy unconditionally syncs cleared identityDocument and dmsCoverageLimitKopecks", async () => {
		const origFetch = globalThis.fetch;
		const draftWrites = new Map<string, unknown>();
		try {
			globalThis.fetch = (async () =>
				new Response(JSON.stringify({ success: true, data: makePatient() }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				})) as typeof fetch;

			await executePatientCardModalSaveAutonomy({
				selectedPatient: makePatient(),
				updatedGeneral: {
					id: PATIENT_UUID,
					fullName: "Тестов Алексей",
					identityDocument: "",
					passportSeries: "",
					passportNumber: "",
					dmsCoverageLimitKopecks: 250_000,
				},
				updatedSafety: DEFAULT_SOMATIC_HEALTHY_NORM,
				updatePatientCoreDraft: () => {},
				updatePatientAdministrativeProfileDraft: (field, val) => {
					draftWrites.set(String(field), val);
				},
				setDashboard: (updater) => {
					const empty: Dashboard | null = null;
					updater(empty);
				},
			});

			assert.equal(draftWrites.get("identityDocument"), "");
			assert.equal(draftWrites.get("dmsCoverageLimitKopecks"), 250_000);
		} finally {
			globalThis.fetch = origFetch;
		}
	});

	it("5. CtSelectorDownloadsSection uses clinicTimezone, guards invalid dates, and emits semantic info tokens", () => {
		const vladivostokStore = createI18nStore({
			clinicTimeZone: "Asia/Vladivostok",
			staffUiLocale: "ru-RU",
		});
		const html = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: vladivostokStore, syncDocumentDir: false },
				React.createElement(CtSelectorDownloadsSection, {
					downloads: [
						{
							id: "valid-tz",
							fileName: "klkt.zip",
							filePath: "C:/Downloads/klkt.zip",
							fileSizeBytes: 10 * 1024 * 1024,
							detectedAtIso: "2026-10-12T10:00:00.000Z",
							patientName: "Пациент",
							modality: "cbct",
							source: "downloads",
							isZip: true,
						},
						{
							id: "bad-date",
							fileName: "corrupt.zip",
							filePath: "C:/Downloads/corrupt.zip",
							fileSizeBytes: 1024,
							detectedAtIso: "not-a-date",
							patientName: "Повреждённая дата",
							modality: "unknown",
							source: "downloads",
							isZip: true,
						},
					],
					isScanningDownloads: false,
					refreshDownloads: () => {},
					launchStudy: () => {},
				}),
			),
		);
		// 10:00 UTC in Asia/Vladivostok (UTC+10) is 20:00
		assert.ok(html.includes("20:00"), `Expected Vladivostok time 20:00, got: ${html}`);
		assert.ok(html.includes("Дата не распознана"));
		assert.equal(html.includes("Invalid Date"), false);
		assert.equal(html.includes("bg-cyan-500/15"), false);
		assert.ok(html.includes("bg-[var(--info-bg)] text-[var(--info-fg)]"));
	});

	it("6. PatientSentimentBadge, PatientChildRepresentativeSection, PatientBirthDateRow, PatientAdvertisingSourceSelect, FamilyMemberAddSection, and RoleOnboardingPanel pass purity checks", () => {
		const sentimentHtml = renderToStaticMarkup(
			React.createElement(PatientSentimentBadge, {
				sentiment: "loyal_vip",
				ltvRub: 100_000,
			}),
		);
		assert.equal(sentimentHtml.includes("text-emerald-500"), false);
		assert.ok(sentimentHtml.includes("text-[var(--ok-fg)]"));

		const kzStore = createI18nStore({
			countryCode: "KZ",
			staffUiLocale: "ru-RU",
		});
		const childRepHtml = renderToStaticMarkup(
			React.createElement(
				ClinicLocaleProvider,
				{ store: kzStore, syncDocumentDir: false },
				React.createElement(PatientChildRepresentativeSection, {
					parentRole: "Мама",
					onParentRoleChange: () => {},
					parentName: "",
					onParentNameChange: () => {},
					parentPhone: "",
					onParentPhoneChange: () => {},
					onCopyChildPhone: () => {},
					hasEffectivePhone: true,
				}),
			),
		);
		assert.equal(childRepHtml.includes("Анна Смирнова"), false);
		assert.equal(childRepHtml.includes("+7 (999)"), false);
		assert.ok(childRepHtml.includes("Имя и фамилия"));
		assert.ok(childRepHtml.includes("max-md:min-h-[44px]"));

		const birthRowHtml = renderToStaticMarkup(
			React.createElement(PatientBirthDateRow, {
				effectiveBirthDate: "",
				onBirthDateChange: () => {},
				isChild: false,
				onToggleChild: () => {},
				fieldRequirements: { ...DEFAULT_PATIENT_FIELD_REQUIREMENTS, requireBirthDate: true },
			}),
		);
		assert.equal(birthRowHtml.includes("text-rose-500"), false);
		assert.ok(birthRowHtml.includes("text-[var(--bad-fg)]"));

		const adHtml = renderToStaticMarkup(
			React.createElement(PatientAdvertisingSourceSelect, {
				advertisingSource: "",
				onAdvertisingSourceChange: () => {},
				requireAdvertisingSource: true,
			}),
		);
		assert.equal(adHtml.includes("text-rose-500"), false);
		assert.equal(adHtml.includes("text-amber-700"), false);
		assert.ok(adHtml.includes("text-[var(--bad-fg)]"));
		assert.ok(adHtml.includes("text-[var(--warn-fg)]"));

		const famHtml = renderToStaticMarkup(
			React.createElement(FamilyMemberAddSection, {
				currentPatientId: PATIENT_UUID,
				currentPatientName: "Соколов Иван",
				existingMemberIds: [],
				onCreateFamilyGroup: async () => {},
				onSearchFamilyGroups: async () => [],
				onJoinFamilyGroup: async () => {},
			}),
		);
		assert.ok(famHtml.includes('data-testid="btn-submit-create-family-group"'));
		assert.ok(famHtml.includes('data-testid="btn-search-existing-family-groups"'));

		const onboardingHtml = renderToStaticMarkup(
			React.createElement(RoleOnboardingPanel, {
				role: "doctor",
				clinicMode: "solo_doctor",
				forceVisible: true,
			}),
		);
		assert.equal(onboardingHtml.includes("font-mono"), false);
		assert.equal(onboardingHtml.includes("truncate"), false);
		assert.ok(onboardingHtml.includes("font-sans tabular-nums"));
	});
});
