import assert from "node:assert/strict";
import { describe, test } from "node:test";
import {
	TempIdChainCoordinator,
	applyResolvedParentTempId,
	generateUuidV7,
	mergePatientClinicalSafetyThreeWay,
	mergeToothChartThreeWay,
	mergeTreatmentPlanItemsThreeWay,
	mergeVisitDiaryThreeWay,
	propagateParentQuarantine,
	topologicalSortOfflineMutations,
	type TempIdLinkedMutation,
	type ToothChartSnapshot,
	type TreatmentPlanMergeItem,
} from "../index.js";

describe("W21 Per-Tooth & Per-Section 3-Way Merge (6G Pure Deterministic Engine)", () => {
	test("1. Different teeth edited concurrently merge automatically with 0 conflicts and zero input mutation", () => {
		const base: ToothChartSnapshot = Object.freeze({
			"36": Object.freeze({ surface_O: "intact" }),
			"11": Object.freeze({ crown: null }),
		});
		const local: ToothChartSnapshot = Object.freeze({
			"36": Object.freeze({ surface_O: "caries" }),
			"11": Object.freeze({ crown: null }),
		});
		const server: ToothChartSnapshot = Object.freeze({
			"36": Object.freeze({ surface_O: "intact" }),
			"11": Object.freeze({ crown: "chip" }),
		});

		const result = mergeToothChartThreeWay({ base, local, server });

		assert.equal(result.hasConflicts, false);
		assert.equal(result.conflicts.length, 0);
		assert.equal(result.merged["36"]?.surface_O, "caries");
		assert.equal(result.merged["11"]?.crown, "chip");
		assert.equal(result.autoMerged.length, 2);
		// Verify inputs remain untouched
		assert.equal(base["36"]?.surface_O, "intact");
		assert.equal(local["11"]?.crown, null);
		assert.equal(server["36"]?.surface_O, "intact");
	});

	test("2. Different facets on the SAME tooth merge automatically with 0 conflicts", () => {
		const base: ToothChartSnapshot = {
			"36": { surface_M: null, surface_O: null, endo: null },
		};
		const local: ToothChartSnapshot = {
			"36": { surface_M: "caries", surface_O: null, endo: null },
		};
		const server: ToothChartSnapshot = {
			"36": { surface_M: null, surface_O: "filling", endo: "root_canal" },
		};

		const result = mergeToothChartThreeWay({ base, local, server });

		assert.equal(result.hasConflicts, false);
		assert.equal(result.conflicts.length, 0);
		assert.equal(result.merged["36"]?.surface_M, "caries");
		assert.equal(result.merged["36"]?.surface_O, "filling");
		assert.equal(result.merged["36"]?.endo, "root_canal");
		assert.equal(result.autoMerged.length, 3);
	});

	test("3. Concurrent edits on the SAME (toothFdi, facet) report conflict and keep clinically more severe state in draft", () => {
		const base: ToothChartSnapshot = {
			"46": { surface_O: "intact", root: null },
		};
		const local: ToothChartSnapshot = {
			"46": { surface_O: "filling", root: "periodontitis" },
		};
		const server: ToothChartSnapshot = {
			"46": { surface_O: "deep_caries", root: "caries" },
		};

		const result = mergeToothChartThreeWay({ base, local, server });

		assert.equal(result.hasConflicts, true);
		assert.equal(result.conflicts.length, 2);

		const surfaceOConflict = result.conflicts.find((c) => c.toothFdi === "46" && c.facet === "surface_O");
		assert.ok(surfaceOConflict);
		assert.equal(surfaceOConflict.baseValue, "intact");
		assert.equal(surfaceOConflict.localValue, "filling");
		assert.equal(surfaceOConflict.serverValue, "deep_caries");
		assert.equal(surfaceOConflict.draftWinner, "server");
		assert.equal(surfaceOConflict.draftValue, "deep_caries");
		assert.equal(result.merged["46"]?.surface_O, "deep_caries");

		const rootConflict = result.conflicts.find((c) => c.toothFdi === "46" && c.facet === "root");
		assert.ok(rootConflict);
		assert.equal(rootConflict.draftWinner, "local");
		assert.equal(rootConflict.draftValue, "periodontitis");
		assert.equal(result.merged["46"]?.root, "periodontitis");
	});

	test("4. Visit diary merges independent sections cleanly and concatenates dual tail appends with zero character loss", () => {
		const result = mergeVisitDiaryThreeWay({
			base: {
				complaints: "Боль на холодное 36",
				statusLocalis: "Перкуссия 36 безболезненна.",
				recommendations: "",
			},
			local: {
				complaints: "Боль на холодное 36",
				statusLocalis: "Перкуссия 36 безболезненна. Обнаружена кариозная полость на жевательной поверхности.",
				treatmentNotes: "Проведено препарирование 36, композитная реставрация.",
				recommendations: "Не принимать пищу 2 часа.",
			},
			server: {
				complaints: "Боль на холодное 36, усиливается вечером",
				statusLocalis: "Перкуссия 36 безболезненна. Прикреплён прицельный рентген-снимок.",
				recommendations: "",
			},
			nowLabel: "10:33",
		});

		assert.equal(result.hasConflicts, false);
		assert.equal(result.conflicts.length, 0);
		assert.equal(result.merged.complaints, "Боль на холодное 36, усиливается вечером");
		assert.equal(result.merged.treatmentNotes, "Проведено препарирование 36, композитная реставрация.");
		assert.equal(result.merged.recommendations, "Не принимать пищу 2 часа.");
		assert.ok(result.merged.statusLocalis.includes("Перкуссия 36 безболезненна."));
		assert.ok(result.merged.statusLocalis.includes("Прикреплён прицельный рентген-снимок."));
		assert.ok(result.merged.statusLocalis.includes("[Дополнение · 10:33]"));
		assert.ok(result.merged.statusLocalis.includes("Обнаружена кариозная полость на жевательной поверхности."));
	});

	test("4b. Visit diary flags conflict only on incompatible middle rewrite while preserving both versions", () => {
		const result = mergeVisitDiaryThreeWay({
			base: { complaints: "Зуб 36 болит 2 дня" },
			local: { complaints: "Зуб 36 болит 5 дней при накусывании" },
			server: { complaints: "Зуб 37 болит 2 дня ночью" },
			nowLabel: "11:05",
		});

		assert.equal(result.hasConflicts, true);
		assert.equal(result.conflicts.length, 1);
		assert.equal(result.conflicts[0]?.section, "complaints");
		assert.equal(result.conflicts[0]?.localText, "Зуб 36 болит 5 дней при накусывании");
		assert.equal(result.conflicts[0]?.serverText, "Зуб 37 болит 2 дня ночью");
		assert.ok(result.merged.complaints.includes("Зуб 36 болит 5 дней при накусывании"));
		assert.ok(result.merged.complaints.includes("Зуб 37 болит 2 дня ночью"));
	});

	test("5. Patient clinical safety Grow-Only Set: stale offline snapshot NEVER deletes Lidocaine/Articaine allergy or stop-factor", () => {
		const result = mergePatientClinicalSafetyThreeWay({
			base: {
				fullName: "Петрова Анна Сергеевна",
				phone: "+79990001122",
				allergies: ["Пенициллин"],
				stopFactors: ["Беременность II триместр"],
			},
			local: {
				fullName: "Петрова Анна Сергеевна",
				phone: "+79990001122",
				address: "ул. Ленина, д. 12",
				// Stale offline snapshot does not know about Lidocaine added at reception and even dropped Penicillin
				allergies: ["Латекс"],
				stopFactors: [],
			},
			server: {
				fullName: "Петрова Анна Сергеевна",
				phone: "+79995556677",
				allergies: ["Пенициллин", "Лидокаин", "Артикаин"],
				stopFactors: ["Беременность II триместр", "Приём антикоагулянтов"],
			},
		});

		assert.equal(result.hasConflicts, false);
		assert.equal(result.merged.phone, "+79995556677");
		assert.equal(result.merged.address, "ул. Ленина, д. 12");
		assert.deepEqual(result.merged.allergies, ["Пенициллин", "Лидокаин", "Артикаин", "Латекс"]);
		assert.deepEqual(result.merged.stopFactors, ["Беременность II триместр", "Приём антикоагулянтов"]);
		assert.ok(result.preservedAllergiesFromUnion.includes("Лидокаин"));
		assert.ok(result.preservedAllergiesFromUnion.includes("Артикаин"));
		assert.ok(result.preservedStopFactorsFromUnion.includes("Приём антикоагулянтов"));
	});

	test("6. Treatment plan OR-Set + deletion markers: respects clean delete, merges new items, flags delete-vs-modify for doctor review", () => {
		const itemUnchangedDeletedId = generateUuidV7(1_760_000_000_001);
		const itemDeleteVsModifyId = generateUuidV7(1_760_000_000_002);
		const itemAddedLocalId = generateUuidV7(1_760_000_000_003);
		const itemAddedServerId = generateUuidV7(1_760_000_000_004);

		const base: TreatmentPlanMergeItem[] = [
			{
				id: itemUnchangedDeletedId,
				title: "Профессиональная гигиена",
				priceKopecks: 500_000,
				quantity: 1,
			},
			{
				id: itemDeleteVsModifyId,
				title: "Пломба световая",
				toothFdi: "36",
				priceKopecks: 450_000,
				quantity: 1,
			},
		];

		const local: TreatmentPlanMergeItem[] = [
			// Stale copy of deleted hygiene item (unchanged vs base -> must NOT resurrect)
			{
				id: itemUnchangedDeletedId,
				title: "Профессиональная гигиена",
				priceKopecks: 500_000,
				quantity: 1,
			},
			// Doctor updated price and tooth on item that reception deleted -> MUST keep with needsDoctorReview
			{
				id: itemDeleteVsModifyId,
				title: "Пломба световая",
				toothFdi: "37",
				priceKopecks: 620_000,
				quantity: 1,
			},
			// Brand new item added offline by doctor
			{
				id: itemAddedLocalId,
				title: "Реставрация зуба 36",
				toothFdi: "36",
				priceKopecks: 750_000,
				quantity: 1,
			},
		];

		const server: TreatmentPlanMergeItem[] = [
			// Reception added an X-ray item while deleting the two base items
			{
				id: itemAddedServerId,
				title: "Прицельный снимок 36",
				toothFdi: "36",
				priceKopecks: 80_000,
				quantity: 1,
			},
		];

		const result = mergeTreatmentPlanItemsThreeWay({
			base,
			local,
			server,
			tombstones: [itemUnchangedDeletedId, itemDeleteVsModifyId],
		});

		const mergedIds = result.merged.map((i) => i.id);
		assert.equal(mergedIds.includes(itemUnchangedDeletedId), false);
		assert.equal(mergedIds.includes(itemAddedLocalId), true);
		assert.equal(mergedIds.includes(itemAddedServerId), true);
		assert.equal(mergedIds.includes(itemDeleteVsModifyId), true);

		const reviewedItem = result.merged.find((i) => i.id === itemDeleteVsModifyId);
		assert.ok(reviewedItem);
		assert.equal(reviewedItem.needsDoctorReview, true);
		assert.equal(reviewedItem.priceKopecks, 620_000);
		assert.equal(reviewedItem.toothFdi, "37");
		assert.equal(result.hasConflicts, true);
		assert.equal(result.conflicts[0]?.kind, "delete_vs_modify");
		assert.deepEqual(result.removedIds, [itemUnchangedDeletedId]);
	});
});

describe("W21 Topological TempIdResolver (6G Offline Entity Chains)", () => {
	test("7. Chain Patient(tmp) -> Visit(tmp) -> ToothChart -> Invoice sorts topologically and rewrites all nested FKs to real server IDs", () => {
		const realPatientId = generateUuidV7(1_760_000_010_001);
		const realVisitId = generateUuidV7(1_760_000_010_002);
		const realInvoiceId = generateUuidV7(1_760_000_010_003);

		// Deliberately shuffled out-of-order queue to prove topological sort handles arbitrary arrival order
		const shuffledChain: TempIdLinkedMutation[] = [
			{
				mutationId: "mut_invoice",
				entityKind: "patient_invoice",
				entityId: "tmp_inv_1",
				action: "create",
				payload: {
					patientId: "tmp_pat_1",
					visitId: "tmp_vis_1",
					totalKopecks: 650_000,
					items: [{ title: "Лечение кариеса 36", visitRef: "tmp_vis_1" }],
				},
			},
			{
				mutationId: "mut_tooth",
				entityKind: "odontogram_state",
				entityId: "tooth_36_patch",
				action: "update",
				payload: {
					patientId: "tmp_pat_1",
					visitId: "tmp_vis_1",
					toothFdi: "36",
					facet: "surface_O",
					value: "caries",
				},
			},
			{
				mutationId: "mut_visit",
				entityKind: "visit",
				entityId: "tmp_vis_1",
				action: "create",
				payload: {
					patientId: "tmp_pat_1",
					complaints: "Боль на сладкое",
				},
			},
			{
				mutationId: "mut_patient",
				entityKind: "patient",
				entityId: "tmp_pat_1",
				action: "create",
				payload: {
					fullName: "Сидоров Алексей Павлович",
					phone: "+79112223344",
				},
			},
		];

		const created = TempIdChainCoordinator.create(shuffledChain);
		assert.equal(created.ok, true);
		if (!created.ok) return;

		const coordinator = created.coordinator;

		// Step 1: Only patient is ready first
		const step1 = coordinator.nextReadyMutation();
		assert.equal(step1?.mutationId, "mut_patient");
		const rewrittenAfterPatient = coordinator.markResolved("mut_patient", realPatientId);
		assert.equal(rewrittenAfterPatient.length, 3);

		// Step 2: Visit now has realPatientId and is ready before ToothChart/Invoice
		const step2 = coordinator.nextReadyMutation();
		assert.equal(step2?.mutationId, "mut_visit");
		assert.equal(step2?.payload.patientId, realPatientId);
		const rewrittenAfterVisit = coordinator.markResolved("mut_visit", realVisitId);
		assert.equal(rewrittenAfterVisit.length, 2);

		// Step 3 & 4: Invoice and ToothChart both have realPatientId and realVisitId (including nested array items!)
		const step3 = coordinator.nextReadyMutation();
		assert.ok(step3);
		assert.equal(step3.payload.patientId, realPatientId);
		assert.equal(step3.payload.visitId, realVisitId);
		if (step3.mutationId === "mut_invoice") {
			const nestedItems = step3.payload.items;
			assert.ok(Array.isArray(nestedItems));
			const firstItem = nestedItems[0];
			assert.ok(firstItem && typeof firstItem === "object" && "visitRef" in firstItem);
			assert.equal(firstItem.visitRef, realVisitId);
			coordinator.markResolved("mut_invoice", realInvoiceId);
		} else {
			coordinator.markResolved(step3.mutationId);
		}

		const step4 = coordinator.nextReadyMutation();
		assert.ok(step4);
		assert.equal(step4.payload.patientId, realPatientId);
		assert.equal(step4.payload.visitId, realVisitId);
		coordinator.markResolved(
			step4.mutationId,
			step4.mutationId === "mut_invoice" ? realInvoiceId : undefined,
		);

		assert.equal(coordinator.nextReadyMutation(), null);
		assert.equal(coordinator.getResolvedIdMap().get("tmp_pat_1"), realPatientId);
		assert.equal(coordinator.getResolvedIdMap().get("tmp_vis_1"), realVisitId);
		assert.equal(coordinator.getResolvedIdMap().get("tmp_inv_1"), realInvoiceId);

		// Verify direct pure helper rewrites all matching entries (producer + 3 children) without mutating input array
		const pureCheck = applyResolvedParentTempId(shuffledChain, "tmp_pat_1", realPatientId);
		assert.equal(pureCheck.rewrittenMutationIds.length, 4);
		assert.equal(shuffledChain[0]?.payload.patientId, "tmp_pat_1");

		const pureChildrenOnly = applyResolvedParentTempId(
			shuffledChain.filter((m) => m.mutationId !== "mut_patient"),
			"tmp_pat_1",
			realPatientId,
		);
		assert.equal(pureChildrenOnly.rewrittenMutationIds.length, 3);
	});

	test("8. Parent quarantine transitively blocks dependent descendants without dispatching broken tmp_* IDs, leaving unrelated mutations runnable", () => {
		const queue: TempIdLinkedMutation[] = [
			{
				mutationId: "mut_pat_fail",
				entityKind: "patient",
				entityId: "tmp_pat_bad",
				action: "create",
				payload: { fullName: "" },
			},
			{
				mutationId: "mut_vis_child",
				entityKind: "visit",
				entityId: "tmp_vis_child",
				action: "create",
				payload: { patientId: "tmp_pat_bad" },
			},
			{
				mutationId: "mut_tooth_grandchild",
				entityKind: "odontogram_state",
				entityId: "tooth_11",
				action: "update",
				payload: { visitId: "tmp_vis_child", toothFdi: "11", facet: "crown", value: "chip" },
			},
			{
				mutationId: "mut_inv_grandchild",
				entityKind: "patient_invoice",
				entityId: "tmp_inv_child",
				action: "create",
				payload: { patientId: "tmp_pat_bad", visitId: "tmp_vis_child", totalKopecks: 150_000 },
			},
			{
				mutationId: "mut_other_patient",
				entityKind: "patient",
				entityId: "tmp_pat_ok",
				action: "create",
				payload: { fullName: "Кузнецова Мария Ивановна" },
			},
		];

		const created = TempIdChainCoordinator.create(queue);
		assert.equal(created.ok, true);
		if (!created.ok) return;

		const coordinator = created.coordinator;
		assert.equal(coordinator.nextReadyMutation()?.mutationId, "mut_pat_fail");

		const blockedIds = coordinator.markQuarantined("mut_pat_fail", "INVALID_PATIENT_NAME");
		assert.deepEqual(
			[...blockedIds].sort(),
			["mut_inv_grandchild", "mut_tooth_grandchild", "mut_vis_child"],
		);

		const snapshot = coordinator.getSnapshot();
		const patFail = snapshot.find((m) => m.mutationId === "mut_pat_fail");
		const visChild = snapshot.find((m) => m.mutationId === "mut_vis_child");
		const toothGrandchild = snapshot.find((m) => m.mutationId === "mut_tooth_grandchild");
		const invGrandchild = snapshot.find((m) => m.mutationId === "mut_inv_grandchild");

		assert.equal(patFail?.status, "quarantined");
		assert.equal(visChild?.status, "blocked_by_parent_quarantine");
		assert.equal(toothGrandchild?.status, "blocked_by_parent_quarantine");
		assert.equal(invGrandchild?.status, "blocked_by_parent_quarantine");

		// Unrelated patient mutation MUST still be ready to sync!
		const nextRunnable = coordinator.nextReadyMutation();
		assert.equal(nextRunnable?.mutationId, "mut_other_patient");

		// Pure propagateParentQuarantine matches coordinator behavior
		const pureProp = propagateParentQuarantine(queue, "mut_pat_fail", "tmp_pat_bad", "INVALID_PATIENT_NAME");
		assert.equal(pureProp.blockedMutationIds.length, 3);
	});

	test("9. Cycle detector rejects circular temporary ID dependencies instead of looping", () => {
		const cyclic: TempIdLinkedMutation[] = [
			{
				mutationId: "mut_a",
				entityKind: "visit",
				entityId: "tmp_a",
				action: "create",
				payload: { linkedTo: "tmp_b" },
			},
			{
				mutationId: "mut_b",
				entityKind: "patient_invoice",
				entityId: "tmp_b",
				action: "create",
				payload: { linkedTo: "tmp_a" },
			},
		];

		const sorted = topologicalSortOfflineMutations(cyclic);
		assert.equal(sorted.ok, false);
		if (!sorted.ok) {
			assert.equal(sorted.errorCode, "TEMP_ID_DEPENDENCY_CYCLE");
			assert.deepEqual([...sorted.cycleMutationIds].sort(), ["mut_a", "mut_b"]);
			assert.deepEqual([...sorted.cycleTempIds].sort(), ["tmp_a", "tmp_b"]);
		}
	});
});
