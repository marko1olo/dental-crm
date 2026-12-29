import assert from "node:assert/strict";
import { describe, it, beforeEach } from "node:test";
import {
	cacheClinicDashboard,
	getCachedClinicDashboard,
	getCachedStaffList,
	cacheActiveStaffUser,
	getCachedActiveStaffUser,
	createOfflineFallbackDashboard,
	clearOfflineClinicCaches,
	setOfflineAutonomyMode,
	isOfflineAutonomyMode,
} from "../services/offline/offlineStorage.js";
import { clearInMemoryStorageCache } from "../lib/safeLocalStorage.js";

import { setRuntimeDemoMode } from "../lib/demoMode.js";

describe("offlineStorage: resilient offline caching", () => {
	beforeEach(() => {
		setRuntimeDemoMode(false);
		clearInMemoryStorageCache();
		clearOfflineClinicCaches();
	});

	it("cacheClinicDashboard сохраняет Dashboard, профиль и персонал, getCachedClinicDashboard возвращает их", () => {
		const sampleDashboard: any = {
			clinicSettings: {
				profile: { organizationId: "org-123", clinicName: "Стоматология Проф", mode: "solo_doctor" },
				staff: [{ id: "doc-1", fullName: "Д-р Иванов", role: "doctor", active: true }],
			},
			appointments: [],
			patients: [],
		};

		cacheClinicDashboard(sampleDashboard);

		const cached = getCachedClinicDashboard();
		assert.ok(cached);
		assert.equal(cached.clinicSettings?.profile?.clinicName, "Стоматология Проф");

		const staff = getCachedStaffList();
		assert.ok(Array.isArray(staff));
		assert.equal(staff.length, 1);
		assert.equal((staff[0] as any).fullName, "Д-р Иванов");
	});

	it("cacheActiveStaffUser и getCachedActiveStaffUser сохраняют и восстанавливают профиль врача", () => {
		const user = { id: "u-99", fullName: "Д-р Петров", role: "doctor" };
		cacheActiveStaffUser(user);

		const recovered = getCachedActiveStaffUser();
		assert.deepEqual(recovered, user);
	});

	it("setOfflineAutonomyMode и isOfflineAutonomyMode управляют флагом автономности", () => {
		assert.equal(isOfflineAutonomyMode(), false);
		setOfflineAutonomyMode(true);
		assert.equal(isOfflineAutonomyMode(), true);
		setOfflineAutonomyMode(false);
		assert.equal(isOfflineAutonomyMode(), false);
	});

	it("createOfflineFallbackDashboard вне демо-режима не подставляет DEMO_SHOWCASE_ORG_ID, demo-doctor-chief и демо-кресла", () => {
		const fallback = createOfflineFallbackDashboard();
		assert.ok(fallback);
		assert.equal(fallback.clinicSettings?.profile?.organizationId, "");
		assert.equal(fallback.clinicSettings?.staff?.length, 0);
		assert.equal(fallback.clinicSettings?.chairs?.length, 0);
		assert.equal(fallback.patients?.length, 0);
		assert.equal(fallback.appointments?.length, 0);
		assert.equal(fallback.clinicName.includes("DENTE"), false);
		assert.equal(fallback.shiftIntelligence?.modeFit?.title, "Клиника");
	});

	it("createOfflineFallbackDashboard поддерживает режим соло-врача без фейковых кресел и демо-врача (Мандат 8n)", () => {
		const solo = createOfflineFallbackDashboard({ scale: "solo", name: "Кабинет Д-ра Смирнова" });
		assert.equal(solo.clinicSettings?.profile?.mode, "solo_doctor");
		assert.equal(solo.clinicSettings?.chairs?.length, 0);
		assert.equal(solo.clinicSettings?.staff?.length, 0);
		assert.equal(solo.clinicSettings?.profile?.clinicName, "Кабинет Д-ра Смирнова");
		assert.equal(solo.shiftIntelligence?.modeFit?.title, "Один кабинет");

		const soloWithRealStaff = createOfflineFallbackDashboard(
			{ organizationId: "b45a0000-0000-0000-0000-000000000002", scale: "solo", name: "Кабинет Д-ра Смирнова" },
			{ activeStaffUser: { id: "real-doc-1", fullName: "Смирнов А. В.", role: "doctor" } },
		);
		assert.equal(soloWithRealStaff.clinicSettings?.staff?.length, 1);
		assert.equal(soloWithRealStaff.clinicSettings?.staff?.[0]?.id, "real-doc-1");

		const soloRejectsDemoStaff = createOfflineFallbackDashboard(
			{ organizationId: "b45a0000-0000-0000-0000-000000000002", scale: "solo" },
			{ activeStaffUser: { id: "demo-doctor-chief", fullName: "Доктор Демо", role: "doctor" } },
		);
		assert.equal(soloRejectsDemoStaff.clinicSettings?.staff?.length, 0);
	});

	it("createOfflineFallbackDashboard сеет демо-пациентов и приёмы при hasDemoData: true (Zero Dead-Ends)", () => {
		const demo = createOfflineFallbackDashboard({ scale: "solo", hasDemoData: true });
		assert.ok(demo.patients && demo.patients.length >= 4);
		assert.ok(demo.appointments && demo.appointments.length >= 4);
		const names = demo.patients.map((p) => p.fullName);
		assert.ok(names.includes("Смирнова Анна Сергеевна"));
		assert.ok(names.includes("Воронов Дмитрий Игоревич"));
		assert.ok(names.includes("Ковалева Елена Павловна"));
		assert.ok(names.includes("Кузнецов Михаил Викторович"));
	});

	it("createOfflineFallbackDashboard НЕ внедряет демо-сущности в реальные клиники даже при активном демо-флаге (Мандаты 8e, 8n)", () => {
		setRuntimeDemoMode(true);
		try {
			const realClinic = createOfflineFallbackDashboard({
				id: "b45a0000-0000-0000-0000-000000000001",
				name: "Стоматология Практик",
				scale: "solo",
			});
			assert.equal(realClinic.clinicSettings?.profile?.organizationId, "b45a0000-0000-0000-0000-000000000001");
			assert.equal(realClinic.patients?.length, 0, "Реальная клиника обязана иметь пустой список пациентов");
			assert.equal(realClinic.appointments?.length, 0, "Реальная клиника обязана иметь пустой список приёмов");
			assert.equal(realClinic.clinicSettings?.staff?.length, 0, "Реальная клиника не получает demo-doctor-chief");
			assert.equal(realClinic.clinicSettings?.chairs?.length, 0, "Реальная клиника не получает демо-кресла");
		} finally {
			setRuntimeDemoMode(false);
		}
	});
});
