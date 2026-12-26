/**
 * emergencyRescue.test.ts — Honest regression tests for the minimal Emergency Rescue suite.
 * Replaces old dosage-calculator / Lipid Rescue / Form 043/u tests.
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import '../../testCssStub.mjs';

import {
	EMERGENCY_SCENARIOS,
	EMERGENCY_SCENARIO_LIST,
	type EmergencyScenarioId,
} from '../components/emergency/emergencyRescuePresets';
import {
	generateEmergencyIncidentAct,
	generateEmergencyPrintHtml,
	generateEmergencyWallMemoHtml,
	generateSmpDispatchCheatSheet,
	type EmergencyIncidentInput,
} from '../components/emergency/emergencyRescueEngine';

describe('Minimal Honest Emergency Rescue Suite', () => {
	const expectedScenarioIds: EmergencyScenarioId[] = [
		'anaphylactic_shock',
		'local_anesthetic_toxicity',
		'syncope_collapse',
		'hypertensive_crisis',
		'angina_myocardial_infarction',
		'bronchospasm_asthma',
		'hypoglycemia_diabetic',
		'accidental_swallowing',
	];

	it('contains all 8 calm reference scenarios without regulatory codes or dosage math', () => {
		assert.equal(EMERGENCY_SCENARIO_LIST.length, 8);
		for (const id of expectedScenarioIds) {
			const scenario = EMERGENCY_SCENARIOS[id];
			assert.ok(scenario, `Scenario ${id} must exist`);
			assert.equal(scenario.id, id);
			assert.ok(scenario.nameRu.length > 0);
			assert.ok(scenario.stopWarningRu.length > 0);
			assert.ok(scenario.callWhenRu.length > 0);
			assert.ok(scenario.actionSteps.length >= 4);
		}
	});

	it('generates honest handover act and 112 dispatch text strictly from real inputs', () => {
		const sampleIncident: EmergencyIncidentInput = {
			clinicName: 'ООО «Дента-Люкс»',
			clinicAddress: 'г. Москва, ул. Арбат, д. 25, оф. 4',
			clinicPhone: '+7 (495) 111-22-33',
			cabinetNumber: '2',
			doctorFullName: 'Д-р Петров Сергей Александрович',
			patientFullName: 'Сидоров Алексей Николаевич',
			scenarioId: 'anaphylactic_shock',
			timeZone: 'Europe/Moscow',
			generatedAt: '2026-08-22T10:15:00.000Z',
			vitals: {
				eventTimeText: '13:15',
				bpText: '90/60',
				hrText: '120',
				spo2Text: '93',
				consciousnessText: 'заторможен',
				notesText: 'Вызвана бригада скорой помощи',
			},
			completedSteps: [
				{
					stepId: 'anaph_step_1',
					stepTitleRu: 'Остановить воздействие и уложить горизонтально',
					timestamp: '13:15',
				},
			],
		};

		const act = generateEmergencyIncidentAct(sampleIncident);
		assert.ok(act.includes('БЛАНК ПЕРЕДАЧИ БРИГАДЕ СКОРОЙ ПОМОЩИ'));
		assert.ok(act.includes('ООО «Дента-Люкс»'));
		assert.ok(act.includes('Сидоров Алексей Николаевич'));
		assert.ok(act.includes('Анафилактический шок'));
		assert.ok(act.includes('T78.2'));
		assert.ok(act.includes('90/60'));
		assert.ok(act.includes('Остановить воздействие и уложить горизонтально'));
		assert.equal(act.includes('043/у'), false);
		assert.equal(act.includes('786н'), false);

		const cheatSheet = generateSmpDispatchCheatSheet(sampleIncident);
		assert.ok(cheatSheet.includes('103 / 112'));
		assert.ok(cheatSheet.includes('г. Москва, ул. Арбат, д. 25, оф. 4'));
		assert.ok(cheatSheet.includes('Сидоров Алексей Николаевич'));
		assert.ok(cheatSheet.includes('90/60'));
	});

	it('produces sanitized A4 print HTML and wall memo HTML with all 8 scenarios', () => {
		const html = generateEmergencyPrintHtml({
			clinicName: 'ООО «Тест»',
			clinicAddress: 'г. Самара, ул. Лесная, 1',
			doctorFullName: 'Д-р Смирнова А.В.',
			patientFullName: '',
			scenarioId: 'syncope_collapse',
			completedSteps: [],
		});
		assert.ok(html.includes('Обморок / Коллапс'));
		assert.ok(html.includes('г. Самара, ул. Лесная, 1'));
		assert.equal(html.includes('80/50'), false);

		const wall = generateEmergencyWallMemoHtml({
			clinicName: 'ООО «Тест»',
			clinicAddress: 'г. Самара, ул. Лесная, 1',
		});
		for (const id of expectedScenarioIds) {
			assert.ok(wall.includes(EMERGENCY_SCENARIOS[id].nameRu), `Wall memo missing ${id}`);
		}
	});
});
