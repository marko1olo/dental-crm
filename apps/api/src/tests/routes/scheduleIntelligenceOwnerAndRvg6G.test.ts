import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Chair, ClinicMode, StaffMember } from "@dental/shared";
import {
	buildChairLoads,
	buildDoctorLoads,
	buildModeFit,
	buildRoleQueues,
} from "../../sampleData/scheduleIntelligence.js";
import type { DomainState } from "../../types/domainState.js";

function makeStaff(
	id: string,
	role: StaffMember["role"],
	overrides?: Partial<Pick<StaffMember, "canSignMedicalRecords" | "specialties">>,
): StaffMember {
	const now = "2026-12-29T09:00:00.000Z";
	return {
		id,
		organizationId: "org-test",
		fullName: `Сотрудник ${id}`,
		role,
		specialties: overrides?.specialties ?? (role === "doctor" ? ["therapist"] : []),
		phone: null,
		email: null,
		active: true,
		canSignMedicalRecords: overrides?.canSignMedicalRecords ?? role === "doctor",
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
		specialization: null,
		active: true,
		color: "#0d9488",
		hasXraySensor,
		hasMicroscope: false,
		hasSurgeryKit: false,
		notes: null,
	};
}

function makeState(params: {
	readonly mode: ClinicMode;
	readonly staffMembers: StaffMember[];
	readonly chairs: Chair[];
	readonly appointments?: DomainState["appointments"];
}): DomainState {
	const state: Partial<DomainState> = {
		clinicProfile: {
			organizationId: "org-test",
			clinicName: "Тестовая клиника",
			legalName: null,
			inn: null,
			address: null,
			phone: null,
			mode: params.mode,
			networkEnabled: params.mode === "network_clinic",
			timezone: "Europe/Moscow",
			defaultVisitMinutes: 30,
			scheduleDefaults: {
				workdayStart: "09:00",
				workdayEnd: "21:00",
				workingDays: [1, 2, 3, 4, 5],
				appointmentBufferMinutes: 0,
			},
			egiszEnabled: false,
			currency: "RUB",
			updatedAt: "2026-12-29T09:00:00.000Z",
		},
		staffMembers: params.staffMembers,
		chairs: params.chairs,
		appointments: params.appointments ?? [],
		documents: [],
		payments: [],
		imagingStudies: [],
		importBatches: [],
		communicationTasks: [],
		communicationEvents: [],
		communicationTemplates: [],
		clinicalRules: [],
		treatmentPlanItems: [],
		treatmentPlanScenarios: [],
		activeVisit: {
			id: "visit-1",
			appointmentId: "appt-1",
			patientId: "pat-1",
			status: "signed",
		} as DomainState["activeVisit"],
	};
	return state as DomainState;
}

describe("scheduleIntelligence: owner working doctor, solo queues & zero RVG noise", () => {
	it("counts clinical/sole owner as doctor, excludes non-clinical investor owner in multi-chair clinic", () => {
		const soloOwnerDay1 = makeState({
			mode: "solo_doctor",
			staffMembers: [makeStaff("own-solo", "owner")],
			chairs: [makeChair("c-1", false)],
		});
		assert.deepEqual(buildModeFit(soloOwnerDay1).blockers, []);
		assert.equal(buildModeFit(soloOwnerDay1).fitScore, 100);
		assert.equal(buildDoctorLoads(soloOwnerDay1).length, 1);

		const soloInvestorPlusOneDoctor = makeState({
			mode: "solo_doctor",
			staffMembers: [makeStaff("own-inv", "owner"), makeStaff("doc-1", "doctor")],
			chairs: [makeChair("c-1", false)],
		});
		assert.deepEqual(buildModeFit(soloInvestorPlusOneDoctor).blockers, []);
		assert.equal(buildDoctorLoads(soloInvestorPlusOneDoctor).map((d) => d.id).join(","), "doc-1");

		const soloOvercrowded = makeState({
			mode: "solo_doctor",
			staffMembers: [
				makeStaff("own-doc", "owner", { canSignMedicalRecords: true, specialties: ["therapist"] }),
				makeStaff("doc-1", "doctor"),
			],
			chairs: [makeChair("c-1", false)],
		});
		assert.ok(
			buildModeFit(soloOvercrowded).blockers.some((b) => b.includes("слишком узкий")),
			"Working clinical owner + second doctor in solo_doctor must trigger mode mismatch",
		);

		const investorInSmallClinic = makeState({
			mode: "small_clinic",
			staffMembers: [
				makeStaff("own-inv", "owner"),
				makeStaff("doc-1", "doctor"),
				makeStaff("adm-1", "administrator"),
				makeStaff("ast-1", "assistant"),
			],
			chairs: [makeChair("c-1", false), makeChair("c-2", true)],
		});
		assert.ok(
			buildModeFit(investorInSmallClinic).blockers.some((b) => b.includes("второй врач")),
			"Non-clinical owner-investor must not substitute for a second dentist",
		);
		assert.equal(buildDoctorLoads(investorInSmallClinic).length, 1);

		const workingOwnerSmallClinic = makeState({
			mode: "small_clinic",
			staffMembers: [
				makeStaff("own-work", "owner", { canSignMedicalRecords: true, specialties: ["orthopedist"] }),
				makeStaff("doc-1", "doctor"),
				makeStaff("adm-1", "administrator"),
				makeStaff("ast-1", "assistant"),
			],
			chairs: [makeChair("c-1", false), makeChair("c-2", true)],
		});
		assert.deepEqual(buildModeFit(workingOwnerSmallClinic).blockers, []);
		assert.equal(buildModeFit(workingOwnerSmallClinic).fitScore, 100);
		assert.equal(buildDoctorLoads(workingOwnerSmallClinic).length, 2);

		const ownerWithApptOnly = makeState({
			mode: "small_clinic",
			staffMembers: [
				makeStaff("own-appt", "owner"),
				makeStaff("doc-1", "doctor"),
				makeStaff("adm-1", "administrator"),
				makeStaff("ast-1", "assistant"),
			],
			chairs: [makeChair("c-1", false), makeChair("c-2", true)],
			appointments: [
				{
					id: "appt-own",
					organizationId: "org-test",
					patientId: "pat-1",
					doctorUserId: "own-appt",
					chairId: "c-1",
					assistantUserId: null,
					status: "confirmed",
					startsAt: "2026-12-29T09:00:00.000Z",
					endsAt: "2026-12-29T09:30:00.000Z",
					reason: "Осмотр",
					comment: null,
				},
			],
		});
		assert.deepEqual(buildModeFit(ownerWithApptOnly).blockers, []);
	});

	it("omits assistant checklist queue and admin blocker in solo_doctor mode (Mandate 8n)", () => {
		const soloState = makeState({
			mode: "solo_doctor",
			staffMembers: [makeStaff("own-1", "owner", { canSignMedicalRecords: true })],
			chairs: [makeChair("c-1", false)],
		});
		const queues = buildRoleQueues(soloState);
		assert.equal(queues.some((q) => q.role === "assistant"), false);
		const adminQueue = queues.find((q) => q.role === "administrator");
		assert.ok(adminQueue);
		assert.deepEqual(adminQueue.blockedBy, []);

		const multiState = makeState({
			mode: "small_clinic",
			staffMembers: [makeStaff("doc-1", "doctor"), makeStaff("doc-2", "doctor")],
			chairs: [makeChair("c-1", false), makeChair("c-2", false)],
		});
		const multiQueues = buildRoleQueues(multiState);
		assert.equal(multiQueues.some((q) => q.role === "assistant"), true);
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
