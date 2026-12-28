import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
	DEFAULT_DOCTOR_PREFERENCES,
	DENTAL_NEEDLE_OPTIONS,
	type DoctorSpecialtyKey,
	getSpecialtyPresetPatch,
	useDoctorPreferencesStore,
} from "../../../store/doctorPreferencesStore";

describe("Doctor Specialty Preferences & Autonomy", () => {
	const specialties: DoctorSpecialtyKey[] = [
		"therapist",
		"orthopedist",
		"surgeon",
		"orthodontist",
		"periodontist",
		"pediatric",
		"universal",
	];

	it("Формирует корректные клинические патчи для всех специальностей и сбрасывает настройки", () => {
		for (const specialty of specialties) {
			const patch = getSpecialtyPresetPatch(specialty);
			assert.equal(patch.specialty, specialty);
			assert.ok(
				typeof patch.defaultVisitDuration === "number" && patch.defaultVisitDuration >= 30,
				`Для ${specialty} длительность приёма должна быть >= 30 мин`,
			);
			assert.ok(patch.favoriteNeedleType, `Для ${specialty} должна быть выбрана карпульная игла`);
		}

		useDoctorPreferencesStore.getState().applySpecialtyPreset("surgeon");
		assert.equal(useDoctorPreferencesStore.getState().preferences.specialty, "surgeon");

		useDoctorPreferencesStore.getState().resetPreferences();
		assert.deepEqual(
			useDoctorPreferencesStore.getState().preferences,
			DEFAULT_DOCTOR_PREFERENCES,
		);
	});

	it("Быстрая активация пресета 'therapist' калибрует терапевтический кабинет", () => {
		const { applySpecialtyPreset } = useDoctorPreferencesStore.getState();
		applySpecialtyPreset("therapist");
		const state = useDoctorPreferencesStore.getState().preferences;
		assert.equal(state.specialty, "therapist");
		assert.equal(state.defaultVisitDuration, 60);
		assert.equal(state.favoriteAnesthetic, "articaine_200k");
		assert.equal(state.defaultIsolation, "cofferdam");
		assert.equal(state.defaultComposite, "estelite_asteria");
		assert.equal(state.defaultAdhesive, "optibond_fl");
	});

	it("Быстрая активация пресета 'surgeon' калибрует хирургический кабинет", () => {
		const { applySpecialtyPreset } = useDoctorPreferencesStore.getState();
		applySpecialtyPreset("surgeon");
		const state = useDoctorPreferencesStore.getState().preferences;
		assert.equal(state.specialty, "surgeon");
		assert.equal(state.defaultVisitDuration, 45);
		assert.equal(state.favoriteAnesthetic, "articaine_100k");
		assert.ok(state.favoriteMedicationIds.includes("amoxiclav_875_125"));
		assert.ok(state.favoriteMedicationIds.includes("nimesil_100"));
		assert.ok(state.favoriteMedicationIds.includes("suprastin_25"));
	});

	it("Быстрая активация пресета 'pediatric' калибрует детский приём", () => {
		const { applySpecialtyPreset } = useDoctorPreferencesStore.getState();
		applySpecialtyPreset("pediatric");
		const state = useDoctorPreferencesStore.getState().preferences;
		assert.equal(state.specialty, "pediatric");
		assert.equal(state.defaultVisitDuration, 30);
		assert.equal(state.defaultDentition, "pediatric");
	});

	it("Быстрая активация пресета 'periodontist' калибрует пародонтологический профиль", () => {
		const { applySpecialtyPreset } = useDoctorPreferencesStore.getState();
		applySpecialtyPreset("periodontist");
		const state = useDoctorPreferencesStore.getState().preferences;
		assert.equal(state.specialty, "periodontist");
		assert.equal(state.defaultVisitDuration, 45);
		assert.equal(state.defaultIsolation, "optragate");
		assert.ok(state.favoriteMedicationIds.includes("chlorhexidine_005"));
		assert.ok(state.favoriteMedicationIds.includes("metrogyl_denta"));
	});

	it("Поддерживает ключевые анестетики и карпульные иглы РФ/СНГ", () => {
		const { updatePreferences } = useDoctorPreferencesStore.getState();
		updatePreferences({ favoriteAnesthetic: "articaine_200k" });
		assert.equal(useDoctorPreferencesStore.getState().preferences.favoriteAnesthetic, "articaine_200k");
		updatePreferences({ favoriteAnesthetic: "scandonest_mepivacaine_3" });
		assert.equal(useDoctorPreferencesStore.getState().preferences.favoriteAnesthetic, "scandonest_mepivacaine_3");

		assert.ok(DENTAL_NEEDLE_OPTIONS.length >= 4);
		const shortNeedle = DENTAL_NEEDLE_OPTIONS.find((n) => n.id === "septoject_30g_short");
		assert.ok(shortNeedle && shortNeedle.gauge === "30G (0.3 мм)");
		const stdNeedle = DENTAL_NEEDLE_OPTIONS.find((n) => n.id === "dispoject_30g_short");
		assert.ok(stdNeedle && stdNeedle.name.includes("0,3 × 25 мм"));
	});

	it("Пресеты специальностей калибруют анестетик и иглы без ручной настройки", () => {
		const { applySpecialtyPreset } = useDoctorPreferencesStore.getState();
		applySpecialtyPreset("surgeon");
		let s = useDoctorPreferencesStore.getState().preferences;
		assert.equal(s.favoriteAnesthetic, "articaine_100k");
		assert.equal(s.favoriteNeedleType, "septoject_27g_long");

		applySpecialtyPreset("pediatric");
		s = useDoctorPreferencesStore.getState().preferences;
		assert.equal(s.favoriteNeedleType, "septoject_30g_extra_short");
	});
});
