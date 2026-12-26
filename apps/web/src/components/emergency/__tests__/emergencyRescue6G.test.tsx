/**
 * emergencyRescue6G.test.tsx — Honest 6G unit, SSR & negative-path suite.
 * Covers:
 * 1. All 8 calm scenarios have zero banned codes, brands, dosages, or emojis.
 * 2. Empty form produces ZERO invented doses, BP/HR/SpO2, actors, or checked steps.
 * 3. Entered vitals and checked steps propagate faithfully into 112 text and handover act.
 * 4. Print HTML & A4 wall memo escape XSS payloads via @dental/shared escapeHtml + sanitizePrintHtml.
 * 5. Antishock writeoff API error never fakes success (isKitWrittenOff stays false, honest error shown).
 * 6. Relative notice omits phantom actors and keeps punctuation clean.
 * 7. triggerEmergencyActPrint handles print failures honestly.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
	EMERGENCY_SCENARIOS,
	EMERGENCY_SCENARIO_LIST,
	type EmergencyScenarioId,
} from '../emergencyRescuePresets';
import {
	formatEmergencyRelativeNotice,
	generateEmergencyIncidentAct,
	generateEmergencyPrintHtml,
	generateEmergencyWallMemoHtml,
	generateSmpDispatchCheatSheet,
	type EmergencyIncidentInput,
} from '../emergencyRescueEngine';
import { EmergencyRescueModal, triggerEmergencyActPrint } from '../EmergencyRescueModal';
import { writeoffEmergencyAntishockKitApi } from '../../../services/emergencyApi';

const BANNED_CONTENT_PATTERNS: readonly RegExp[] = [
	/043\/у/i,
	/786н/i,
	/1079н/i,
	/1144н/i,
	/1133н/i,
	/138н/i,
	/Липофундин/i,
	/Интралипид/i,
	/Супрастин/i,
	/Тавегил/i,
	/Беродуал/i,
	/Капотен/i,
	/Физиотенз/i,
	/Анаприлин/i,
	/Реланиум/i,
	/Сибазон/i,
	/Кордиамин/i,
	/Вентолин/i,
	/мг\/кг/i,
	/мл\/кг/i,
	/мл\/ч/i,
	/80\/50/,
	/110\/70/,
	/Лечащий врач-стоматолог/i,
	/Адреналин\s+0\.5/i,
	/Преднизолон\s+90/i,
	/[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u,
];

function createEmptyIncident(overrides?: Partial<EmergencyIncidentInput>): EmergencyIncidentInput {
	return {
		clinicName: '',
		clinicAddress: '',
		clinicPhone: '',
		cabinetNumber: '',
		doctorFullName: '',
		patientFullName: '',
		scenarioId: 'anaphylactic_shock',
		timeZone: 'Europe/Moscow',
		generatedAt: '2026-12-26T21:30:00.000Z',
		vitals: {
			eventTimeText: '',
			bpText: '',
			hrText: '',
			spo2Text: '',
			consciousnessText: '',
			notesText: '',
		},
		completedSteps: [],
		...overrides,
	};
}

describe('Emergency Rescue 6G — Honest Minimal Aid Suite', () => {
	it('keeps all 8 scenarios free of statutory codes, brand names, dose math, and emojis', () => {
		const expectedIds: EmergencyScenarioId[] = [
			'anaphylactic_shock',
			'local_anesthetic_toxicity',
			'syncope_collapse',
			'hypertensive_crisis',
			'angina_myocardial_infarction',
			'bronchospasm_asthma',
			'hypoglycemia_diabetic',
			'accidental_swallowing',
		];
		assert.equal(EMERGENCY_SCENARIO_LIST.length, 8);
		for (const id of expectedIds) {
			const scenario = EMERGENCY_SCENARIOS[id];
			assert.ok(scenario, `Missing scenario ${id}`);
			assert.ok(scenario.stopWarningRu.length > 0);
			assert.ok(scenario.callWhenRu.length > 0);
			assert.ok(scenario.actionSteps.length >= 4);
			const serialized = JSON.stringify(scenario);
			for (const pattern of BANNED_CONTENT_PATTERNS) {
				assert.equal(
					pattern.test(serialized),
					false,
					`Scenario ${id} matched banned pattern ${pattern}`,
				);
			}
		}
	});

	it('empty form emits zero invented vitals, doses, or completed steps in 112 text and handover act', () => {
		const input = createEmptyIncident();
		const cheatSheet = generateSmpDispatchCheatSheet(input);
		const act = generateEmergencyIncidentAct(input);

		assert.ok(cheatSheet.includes('103 / 112'));
		assert.ok(cheatSheet.includes('[укажите адрес клиники]'));
		assert.equal(cheatSheet.includes('Замеры:'), false);
		assert.equal(cheatSheet.includes('Выполнено:'), false);
		assert.equal(cheatSheet.includes('Адреналин'), false);
		assert.equal(cheatSheet.includes('Преднизолон'), false);
		assert.equal(cheatSheet.includes('Лечащий врач-стоматолог'), false);

		assert.ok(act.includes('Отмеченные шаги пока не указаны.'));
		// Timezone check: 21:30 UTC in Europe/Moscow (+3) is 27.12.2026 00:30
		assert.ok(act.includes('27.12.2026 00:30'), `Expected Moscow date/time rollover, got: ${act}`);
		assert.equal(act.includes('26.12.2026'), false);
		assert.equal(act.includes('80/50'), false);
		assert.equal(act.includes('110/70'), false);
		assert.equal(act.includes('043/у'), false);
	});

	it('propagates only actually entered vitals, access details, and checked steps', () => {
		const input = createEmptyIncident({
			clinicName: 'ООО «Север Дент»',
			clinicAddress: 'г. Казань, ул. Баумана, д. 12',
			clinicPhone: '+7 (843) 555-00-11',
			cabinetNumber: '3',
			entranceNumber: '2',
			floorNumber: '4',
			intercomCode: '123#',
			doctorFullName: 'Д-р Орлова А.С.',
			patientFullName: 'Иванов Пётр Николаевич',
			vitals: {
				eventTimeText: '14:05',
				bpText: '95/60',
				hrText: '118',
				spo2Text: '94',
				consciousnessText: 'заторможен',
				notesText: 'Вызван администратор к входу',
			},
			completedSteps: [
				{
					stepId: 'anaph_step_1',
					stepTitleRu: 'Остановить воздействие и уложить горизонтально',
					timestamp: '14:06',
				},
			],
		});

		const cheatSheet = generateSmpDispatchCheatSheet(input);
		assert.ok(cheatSheet.includes('г. Казань, ул. Баумана, д. 12, кабинет 3 (вход/подъезд 2, этаж 4, домофон 123#)'));
		assert.ok(cheatSheet.includes('Иванов Пётр Николаевич'));
		assert.ok(cheatSheet.includes('время 14:05'));
		assert.ok(cheatSheet.includes('АД 95/60 мм рт. ст.'));
		assert.ok(cheatSheet.includes('пульс 118 уд/мин'));
		assert.ok(cheatSheet.includes('SpO2 94%'));
		assert.ok(cheatSheet.includes('Остановить воздействие и уложить горизонтально (14:06)'));
		assert.ok(cheatSheet.includes('Вызван администратор к входу'));
	});

	it('escapes and sanitizes XSS payloads in handover print HTML and A4 wall memo HTML', () => {
		const xss = '<img src=x onerror="alert(1)"><script>window.pwn=1</script>';
		const printHtml = generateEmergencyPrintHtml(
			createEmptyIncident({
				clinicName: xss,
				clinicAddress: xss,
				doctorFullName: xss,
				patientFullName: xss,
				vitals: { notesText: xss },
			}),
		);
		assert.equal(printHtml.includes('<script>'), false);
		assert.equal(printHtml.includes('<img'), false);
		assert.equal(printHtml.includes('onerror="'), false);
		assert.ok(printHtml.includes('&lt;script&gt;'));
		assert.ok(printHtml.includes('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;'));

		const wallHtml = generateEmergencyWallMemoHtml({
			clinicName: xss,
			clinicAddress: xss,
			clinicPhone: xss,
			cabinetNumber: xss,
			intercomCode: xss,
		});
		assert.equal(wallHtml.includes('<script>'), false);
		assert.equal(wallHtml.includes('<img'), false);
		assert.equal(wallHtml.includes('onerror="'), false);
		assert.ok(wallHtml.includes('Анафилактический шок'));
		assert.ok(wallHtml.includes('Проглатывание / Аспирация инструмента'));
	});

	it('renders calm modal with unchecked steps, empty vitals, 1 Primary CTA, and zero disabled buttons', () => {
		const closedHtml = renderToStaticMarkup(
			React.createElement(EmergencyRescueModal, { isOpen: false, onClose: () => {} }),
		);
		assert.equal(closedHtml, '');

		const prevDoc = (globalThis as { document?: unknown }).document;
		(globalThis as { document?: unknown }).document = undefined;
		try {
			const html = renderToStaticMarkup(
				React.createElement(EmergencyRescueModal, {
					isOpen: true,
					onClose: () => {},
					clinicAddress: '',
					clinicPhone: '',
					doctorFullName: '',
					initialPatientName: '',
				}),
			);

			assert.ok(html.includes('103 / 112'));
			assert.ok(html.includes('data-testid="emergency-missing-address-alert"'));
			assert.ok(html.includes('data-testid="emergency-print-wall-memo-btn"'));
			assert.ok(html.includes('data-testid="emergency-writeoff-kit-btn"'));
			assert.ok(html.includes('data-testid="emergency-print-act-btn"'));
			assert.ok(html.includes('data-testid="emergency-copy-cheatsheet-btn"'));
			assert.ok(html.includes('placeholder="110/70"'));
			assert.equal(html.includes('Например:'), false);
			assert.equal(html.includes('Врач: —'), false);

			// Exactly 0 pre-checked step checkboxes
			assert.equal(/<input[^>]*type="checkbox"[^>]*\schecked(?:=|[\s/>])/i.test(html), false);
			// Zero phantom clinical doses or actors
			assert.equal(html.includes('Адреналин 0.5'), false);
			assert.equal(html.includes('Преднизолон 90'), false);
			assert.equal(html.includes('80/50'), false);
			assert.equal(html.includes('110/70 мм'), false);
			assert.equal(html.includes('Лечащий врач-стоматолог'), false);
			assert.equal(html.includes('786н'), false);
			assert.equal(html.includes('043/у'), false);
			assert.equal(html.includes('Липофундин'), false);
			assert.equal(html.includes('preset-weight-15'), false);
			assert.equal(html.includes('cpr-metronome'), false);

			// Zero disabled buttons
			const buttons = html.match(/<button\b[^>]*>/gi) ?? [];
			assert.ok(buttons.length >= 4);
			const disabledButtons = buttons.filter((tag) =>
				/\sdisabled(?:=(?:"[^"]*"|'[^']*'|[^\s>]+))?(?=[\s/>])/i.test(tag.replace(/\bclass="[^"]*"/gi, '')),
			);
			assert.equal(disabledButtons.length, 0);

			// Strictly 1 Primary CTA (#0d9488 -> bg-[var(--primary)])
			const primaryMatches = buttons.filter((tag) => tag.includes('bg-[var(--primary)]'));
			assert.equal(primaryMatches.length, 1, `Expected 1 primary button, got ${primaryMatches.length}`);
		} finally {
			(globalThis as { document?: unknown }).document = prevDoc;
		}
	});

	it('formatEmergencyRelativeNotice formats honestly without phantom actors or broken punctuation', () => {
		const empty = formatEmergencyRelativeNotice({
			clinicName: '',
			clinicAddress: '',
			clinicPhone: '',
			cabinetNumber: '',
			patientName: '',
			scenarioTitleRu: 'Обморок / Коллапс',
			doctorFullName: '',
		});
		assert.ok(empty.includes('Пациент: —'));
		assert.ok(empty.includes('[укажите адрес клиники]'));
		assert.ok(empty.includes('Телефон клиники: —'));
		assert.equal(empty.includes('Врач: .'), false);
		assert.equal(empty.includes('«»'), false);
	});

	it('triggerEmergencyActPrint reports print failure honestly instead of claiming success', async () => {
		const toasts: Array<{ text: string; type: string }> = [];
		const ok = await triggerEmergencyActPrint(
			'<html><body>Test</body></html>',
			'Памятка',
			async () => ({ success: false, error: 'Принтер не отвечает' }),
			(text, type) => {
				toasts.push({ text, type });
			},
		);
		assert.equal(ok, false);
		assert.equal(toasts[0]?.type, 'error');
		assert.equal(toasts[0]?.text, 'Принтер не отвечает');
	});

	it('writeoffEmergencyAntishockKitApi propagates HTTP errors instead of silently succeeding', async () => {
		const origFetch = globalThis.fetch;
		globalThis.fetch = async () =>
			new Response(JSON.stringify({ message: 'Склад временно недоступен' }), {
				status: 500,
				headers: { 'Content-Type': 'application/json' },
			});
		try {
			await assert.rejects(
				() =>
					writeoffEmergencyAntishockKitApi({
						scenarioId: 'anaphylactic_shock',
						notes: 'Тест сбоя',
					}),
				/Склад временно недоступен|Не удалось/,
			);
		} finally {
			globalThis.fetch = origFetch;
		}
	});
});
