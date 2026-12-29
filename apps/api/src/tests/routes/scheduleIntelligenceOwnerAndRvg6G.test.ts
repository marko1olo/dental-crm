import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Chair, ClinicMode, StaffMember } from "@dental/shared";
import { buildChairLoads, buildModeFit } from "../../sampleData/scheduleIntelligence.js";
import type { DomainState } from "../../types/domainState.js";

function makeStaff(id: string, role: StaffMember["role"]): StaffMember {
	const now = "2026-12-29T09:00:00.000Z";
	return {
		id,
		organizationId: "org-test",
		fullName: `Сотрудник ${id}`,
		role,
		specialties: role === "doctor" || role === "owner" ? ["therapist"] : [],
		phone: null,
		email: null,
		active: true,
		canSignMedicalRecords: role === "doctor" || role === "owner",
		canManageMoney: role === "owner" || role === "administrator",
		canManageImports: role === "owner",
		color: "#0d9488",
		createdAt: now,
		updatedAt: now,
	};
}

function makeChair(id: string, hasXraySensor: boolean): Chair {
	return {
		id,
		organizationId: "org-test",
		name: `Кресло ${id}`,
		room: "101",
		active: true,
		color: "#0d9488",
		hasXraySensor,
		hasMicroscope: false,
		hasSurgeryKit: false,
	};
}

function makeState(params: {
	readonly mode: ClinicMode;
	readonly staffMembers: StaffMember[];
	readonly chairs: Chair[];
}): DomainState {
	const state: Partial<DomainState> = {
		clinicProfile: {
			organizationId: "org-test",
			clinicName: "Тестовая клиника",
			mode: params.mode,
			networkEnabled: params.mode === "network_clinic",
			timezone: "Europe/Moscow",
			currency: "RUB",
			defaultAppointmentMinutes: 30,
		} as DomainState["clinicProfile"],
		staffMembers: params.staffMembers,
		chairs: params.chairs,
		appointments: [],
		activeVisit: {
			id: "visit-1",
			appointmentId: "appt-1",
			patientId: "pat-1",
		} as DomainState["activeVisit"],
	};
	return state as DomainState;
}

describe("scheduleIntelligence: owner working doctor & zero RVG noise", () => {
	it("counts active owner as a working doctor in solo_doctor and small_clinic modeFit", () => {
		const soloOwnerState = makeState({
			mode: "solo_doctor",
			staffMembers: [makeStaff("own-1", "owner")],
			chairs: [makeChair("c-1", false)],
		});
		const soloFit = buildModeFit(soloOwnerState);
		assert.deepEqual(soloFit.blockers, []);
		assert.equal(soloFit.fitScore, 100);

		const soloOvercrowded = makeState({
			mode: "solo_doctor",
			staffMembers: [makeStaff("own-1", "owner"), makeStaff("doc-1", "doctor")],
			chairs: [makeChair("c-1", false)],
		});
		const overcrowdedFit = buildModeFit(soloOvercrowded);
		assert.ok(
			overcrowdedFit.blockers.some((b) => b.includes("слишком узкий")),
			"Owner + second doctor in solo_doctor must trigger mode mismatch",
		);

		const smallClinicWithOwnerDoctor = makeState({
			mode: "small_clinic",
			staffMembers: [
				makeStaff("own-1", "owner"),
				makeStaff("doc-1", "doctor"),
				makeStaff("adm-1", "administrator"),
				makeStaff("ast-1", "assistant"),
			],
			chairs: [makeChair("c-1", false), makeChair("c-2", true)],
		});
		const smallFit = buildModeFit(smallClinicWithOwnerDoctor);
		assert.deepEqual(smallFit.blockers, []);
		assert.equal(smallFit.fitScore, 100);
	});

	it("omits noisy 'Нет RVG в кресле' flag when sensor is absent and keeps positive RVG flag", () => {
		const state = makeState({
			mode: "solo_doctor",
			staffMembers: [makeStaff("own-1", "owner")],
			chairs: [makeChair("c-no-rvg", false), makeChair("c-rvg", true)],
		});
		const loads = buildChairLoads(state);
		const noRvg = loads.find((l) => l.id === "c-no-rvg");
		const withRvg = loads.find((l) => l.id === "c-rvg");
		assert.ok(noRvg);
		assert.ok(withRvg);
		assert.equal(noRvg.flags.includes("Нет RVG в кресле"), false);
		assert.equal(noRvg.flags.includes("RVG рядом"), false);
		assert.equal(withRvg.flags.includes("RVG рядом"), true);
	});
});
