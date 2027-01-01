/**
 * apps/api/src/tests/batch549OneChairApi6G.test.ts
 *
 * Batch549 — Audit41-RO API pure verification:
 * `one_chair` is NOT equated with `solo_doctor` in:
 * - `isBookableClinician` (investor owner without specialties in one_chair is NOT bookable online)
 * - `buildDoctorLoads` (investor owner without clinical evidence in one_chair is NOT counted as doctor)
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import "../sampleData/statePersistence.js";
import type { DomainState } from "../types/domainState.js";
import { inMemoryDomainState } from "../sampleData/domainState.js";
import { isBookableClinician } from "../routes/publicBooking/slotAvailabilityEngine.js";
import { buildDoctorLoads } from "../sampleData/scheduleIntelligence.js";

describe("Batch549 — one_chair != solo_doctor (API pure)", () => {
	it("isBookableClinician excludes owner-investor in one_chair while keeping solo_doctor owner and clinical owner", () => {
		assert.equal(isBookableClinician("owner", "one_chair", []), false);
		assert.equal(isBookableClinician("owner", "one_chair", null), false);
		assert.equal(isBookableClinician("owner", "one_chair", ["therapy"]), true);
		assert.equal(isBookableClinician("owner", "solo_doctor", []), true);
		assert.equal(isBookableClinician("doctor", "one_chair", []), true);
		assert.equal(isBookableClinician("administrator", "one_chair", []), false);
	});

	it("buildDoctorLoads excludes investor owner in one_chair without clinical evidence", () => {
		const investorState: DomainState = {
			...inMemoryDomainState,
			clinicProfile: {
				...inMemoryDomainState.clinicProfile,
				mode: "one_chair",
			},
			staffMembers: [
				{
					id: "owner-inv",
					organizationId: inMemoryDomainState.clinicProfile.organizationId,
					fullName: "Владелец Инвестор",
					role: "owner",
					active: true,
					specialties: [],
					phone: null,
					email: null,
					canSignMedicalRecords: false,
					canManageMoney: true,
					canManageImports: true,
					color: "#0d9488",
					createdAt: "2027-01-01T09:00:00.000Z",
					updatedAt: "2027-01-01T09:00:00.000Z",
				},
			],
			appointments: [],
		};

		assert.equal(buildDoctorLoads(investorState).length, 0);

		const soloState: DomainState = {
			...investorState,
			clinicProfile: { ...investorState.clinicProfile, mode: "solo_doctor" },
		};
		assert.equal(buildDoctorLoads(soloState).length, 1);
	});
});
