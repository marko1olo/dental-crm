/**
 * chairDoctorRosterTestHelpers.ts — Вспомогательные утилиты тестирования ростера кресел и смен врачей.
 * SSOT для декомпозированных сьютов (Мандаты 8b, 8zi).
 */

import type { Dashboard } from "@dental/shared";
import {
	type MockDomNode,
	type MockDomSearchTarget,
	isMockDomNode,
	getPortalSiblings,
	setupMockDom,
	findNodeByTestId,
	collectAllText,
	hasCartoonEmojis,
	CARTOON_EMOJI_REGEX,
	clickNode,
	changeNode,
} from "./scheduleMockDomHarness";
import { createTestDashboard } from "./scheduleTestFixtures";

export {
	type MockDomNode,
	type MockDomSearchTarget,
	setupMockDom,
	findNodeByTestId,
	collectAllText,
	hasCartoonEmojis,
	CARTOON_EMOJI_REGEX,
	clickNode,
};

export function findAllNodesByTestId(
	node: MockDomSearchTarget,
	testIdPrefix: string,
): MockDomNode[] {
	const res: MockDomNode[] = [];
	function traverse(n: MockDomSearchTarget) {
		if (!isMockDomNode(n)) return;
		const tid = n.getAttribute?.("data-testid");
		if (tid && tid.startsWith(testIdPrefix)) {
			res.push(n);
		}
		if (n.children) {
			for (const c of n.children) traverse(c);
		}
	}
	traverse(node);
	if (isMockDomNode(node)) {
		for (const portal of getPortalSiblings(node)) traverse(portal);
	}
	return res;
}

export function findNodesByTag(node: MockDomSearchTarget, tag: string): MockDomNode[] {
	const res: MockDomNode[] = [];
	function traverse(n: MockDomSearchTarget) {
		if (!isMockDomNode(n)) return;
		if (n.tagName === tag.toUpperCase()) {
			res.push(n);
		}
		if (n.children) {
			for (const c of n.children) traverse(c);
		}
	}
	traverse(node);
	if (isMockDomNode(node)) {
		for (const portal of getPortalSiblings(node)) traverse(portal);
	}
	return res;
}

export const changeInputNode = changeNode;

export function getMockDashboard(): Dashboard {
	return createTestDashboard({
		clinicSettings: {
			chairs: [
				{
					id: "chair-1",
					name: "Кресло 1 (Терапия)",
					room: "1",
					roomNumber: "1",
					color: "#0d9488",
					specialization: "therapist",
					active: true,
				},
				{
					id: "chair-2",
					name: "Кресло 2 (Хирургия)",
					room: "2",
					roomNumber: "2",
					color: "#2563eb",
					specialization: "surgeon",
					active: true,
				},
			],
			staff: [
				{
					id: "doc-1",
					fullName: "Иванов Иван Иванович",
					role: "doctor",
					specialties: ["therapist"],
					active: true,
				},
				{
					id: "doc-2",
					fullName: "Петрова Анна Сергеевна",
					role: "doctor",
					specialties: ["surgeon"],
					active: true,
				},
			],
			profile: {
				organizationId: "org-1",
				timezone: "Europe/Moscow",
			},
		},
		appointments: [],
		patients: [],
	});
}
