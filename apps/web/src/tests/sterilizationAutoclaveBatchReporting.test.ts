import assert from "node:assert/strict";
import { describe, it } from "node:test";

describe("Sterilization Journal Isolation from Clinical UI & Primary Intake Package", () => {
	it("1. генерирует первичный пакет приёма без журнала автоклавирования и рендерит вызов журнала в каталоге документов", async () => {
		const React = (await import("react")).default;
		const { renderToStaticMarkup } = await import("react-dom/server");
		const { generatePrimaryIntakePackageHtml } = await import(
			"../components/documents/primaryIntakePackage/generateHtml.js"
		);
		const { CatalogToolbarActions } = await import(
			"../components/documents/catalog/CatalogToolbarActions.js"
		);

		const intakeHtml = generatePrimaryIntakePackageHtml({
			patient: { fullName: "Тестов Пациент И.И.", phone: "+79990001122" },
			clinic: { clinicName: "ДЕНТЕ" },
		});
		assert.ok(intakeHtml.includes("Тестов Пациент И.И."));
		assert.equal(intakeHtml.includes("onOpenAutoclaveLog257"), false);
		assert.equal(intakeHtml.includes("primary-intake-open-autoclave-log-btn"), false);

		const catalogToolbarHtml = renderToStaticMarkup(
			React.createElement(CatalogToolbarActions, {
				onOpenAutoclaveLog: () => {},
				handleOpenIntake: () => {},
				setIsDiplomaModalOpen: () => {},
			}),
		);
		assert.ok(catalogToolbarHtml.includes('data-testid="documents-open-autoclave-log-btn"'));
		assert.ok(catalogToolbarHtml.includes("Журнал автоклавирования"));
	});

	it("2. подтверждает абсолютную чистоту дневников приёма RecordDiariesTab от виджетов стерилизации", async () => {
		const React = (await import("react")).default;
		const { renderToStaticMarkup } = await import("react-dom/server");
		const { RecordDiariesTab } = await import(
			"../components/emr/record/tabs/RecordDiariesTab.js"
		);

		const emptyDiaryHtml = renderToStaticMarkup(
			React.createElement(RecordDiariesTab, {
				formData: {
					formNumber: "Медицинская карта приёма",
					formOrderName: "Медицинская карта приёма",
					clinic: {
						clinicName: "ДЕНТЕ", clinicLegalName: "ООО ДЕНТЕ", clinicAddress: "г. Москва",
						clinicPhone: "+74951112233", clinicOgrn: "", clinicInn: "", clinicKpp: "",
						licenseNumber: "", licenseDate: "", licenseIssuer: "", chiefDoctorFullName: "",
					},
					passport: {
						fullName: "Тестов А.Б.", patientFullName: "Тестов А.Б.", medicalCardNumber: "001",
						birthDate: "1990-01-01", gender: "М", phone: "+79990001122", address: "",
						passportSeriesNumber: "", snils: "", omsPolicyNumber: "", emergencyContact: "",
					},
					anamnesis: {
						chiefComplaint: "", historyOfPresentIllness: "", pastDentalHistory: "",
						allergyStatus: "", chronicDiseases: "", currentMedications: "", badHabits: "",
						bloodPressureSystolic: null, bloodPressureDiastolic: null,
						pregnancyStatus: false, anticoagulantTherapy: false, bisphosphonateTherapy: false,
						diabetesMellitus: false, viralInfectionsStatus: "",
					},
					dentalStatus: {
						occlusionType: "physiological", oralMucosaCondition: "normal", oralHygieneLevel: "good",
						dmftIndex: { D: 0, M: 0, F: 0, total: 0 },
						cpitnIndex: { sextants: [0, 0, 0, 0, 0, 0], maxScore: 0 },
						gingivalRecession: false, tmjStatus: "normal", regionalLymphNodes: "not_enlarged",
						teeth: {},
					},
					generalTreatmentPlan: "",
					visitDiaries: [],
					epicrisis: {
						treatmentSummary: "", treatmentOutcome: "complete_cure", treatmentOutcomeLabel: "",
						dispensaryGroup: "D_I_healthy", dispensaryGroupLabel: "",
						plannedRecallIntervalMonths: 6, preventivePlanRecommendations: "",
						dateCompleted: "", headOfDepartmentFullName: "", attendingDoctorFullName: "",
					},
				},
				onOpenInternalProtocolGenerator: () => {},
			}),
		);
		assert.equal(emptyDiaryHtml.includes("ChairsideSterilizationPouchWidget"), false);
		assert.equal(emptyDiaryHtml.includes("AutoclaveLog"), false);
	});
});
