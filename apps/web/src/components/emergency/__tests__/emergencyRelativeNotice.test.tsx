/**
 * emergencyRelativeNotice.test.ts
 * Pure function & markup tests for Wave 53 / Feature 241
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import '../../../../testCssStub.mjs';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { EmergencyRescueModal, formatEmergencyRelativeNotice, type EmergencyRelativeNoticeParams } from '../EmergencyRescueModal';
import { generateEmergencyIncidentAct, generateSmpDispatchCheatSheet } from '../emergencyRescueEngine';

const CARTOON_EMOJI_REGEX = /[\u{1F300}-\u{1F5FF}\u{1F600}-\u{1F64F}\u{1F680}-\u{1F6FF}\u{1F700}-\u{1F77F}\u{1F780}-\u{1F7FF}\u{1F800}-\u{1F8FF}\u{1F900}-\u{1F9FF}\u{1FA00}-\u{1FA6F}\u{1FA70}-\u{1FAFF}\u{2600}-\u{26FF}\u{2700}-\u{27BF}]/u;

describe('Wave 53: Emergency Relative Notice & Markup', () => {
	const sampleParams: EmergencyRelativeNoticeParams = {
		clinicName: 'Стоматологическая клиника «Улыбка»',
		clinicAddress: 'г. Самара, ул. Ново-Садовая, д. 24, корп. 2',
		clinicPhone: '+7 (846) 123-45-67',
		cabinetNumber: '3',
		patientName: 'Сидоров Петр Алексеевич',
		scenarioTitleRu: 'Анафилактический шок',
		doctorFullName: 'Д-р Соколов И. В.'
	};

	it('formats structured emergency notice with all required attributes and zero emojis', () => {
		const text = formatEmergencyRelativeNotice(sampleParams);
		assert.ok(text.includes('Экстренное медицинское извещение (клиника «Стоматологическая клиника «Улыбка»»):'));
		assert.ok(text.includes('Пациент: Сидоров Петр Алексеевич'));
		assert.ok(text.includes('Клиническое состояние: Анафилактический шок'));
		assert.ok(text.includes('Адрес нахождения пациента: г. Самара, ул. Ново-Садовая, д. 24, корп. 2, кабинет 3.'));
		assert.ok(text.includes('Лечащий врач: Д-р Соколов И. В.'));
		assert.ok(text.includes('Контактный телефон клиники для связи: +7 (846) 123-45-67.'));
		assert.strictEqual(CARTOON_EMOJI_REGEX.test(text), false);
	});

	it('respects different clinic phone numbers and custom scenarios', () => {
		const customNotice = formatEmergencyRelativeNotice({
			...sampleParams,
			clinicPhone: '+7 (812) 999-88-77',
			scenarioTitleRu: 'LAST-интоксикация местным анестетиком',
			cabinetNumber: '2'
		});
		assert.ok(customNotice.includes('+7 (812) 999-88-77'));
		assert.ok(customNotice.includes('Клиническое состояние: LAST-интоксикация местным анестетиком'));
		assert.ok(customNotice.includes('кабинет 2'));
		assert.strictEqual(CARTOON_EMOJI_REGEX.test(customNotice), false);
	});

	it('renders emergency-print-act-btn and emergency-copy-relative-notice-btn when open', () => {
		const html = renderToString(
			<EmergencyRescueModal isOpen={true} onClose={() => {}} clinicName="ООО ДЕНТЕ" clinicPhone="+7 (495) 777-88-99" initialPatientName="Петров В. В." />
		);
		assert.ok(html.includes('data-testid="emergency-print-act-btn"'));
		assert.ok(html.includes('Печать Акта (СМП)'));
		assert.ok(html.includes('data-testid="emergency-copy-relative-notice-btn"'));
		assert.ok(html.includes('Извещение родственникам'));
		assert.ok(html.includes('title="Распечатать Акт оказания экстренной помощи для передачи бригаде СМП (А4)"'));
		assert.ok(html.includes('title="Скопировать экстренное извещение для родственников в WhatsApp/Telegram"'));
	});

	it('renders null when isOpen is false', () => {
		const html = renderToString(<EmergencyRescueModal isOpen={false} onClose={() => {}} />);
		assert.strictEqual(html, '');
	});

	it('buttons render emergency-copy-act-btn class without disabled attribute', () => {
		const html = renderToString(<EmergencyRescueModal isOpen={true} onClose={() => {}} />);
		assert.equal(html.includes('data-testid="emergency-print-act-btn"'), true);
		assert.equal(html.includes('data-testid="emergency-copy-relative-notice-btn"'), true);
		assert.equal(html.includes('emergency-copy-act-btn'), true);
		assert.equal(/<button[^>]*\sdisabled(?:=(?:""|"disabled"|true))?(?=[\s>])/i.test(html.replace(/\bclass="[^"]*"/gi, '')), false);
	});

	it('never emits fake Moscow address when clinicAddress is empty across BriefingGrid, 112 cheat sheet, relative notice, and SMP act', () => {
		const modalHtml = renderToString(
			<EmergencyRescueModal
				isOpen={true}
				onClose={() => {}}
				clinicName=""
				clinicAddress=""
				clinicPhone=""
				initialPatientName="Петров П. П."
			/>
		);
		assert.equal(modalHtml.includes('ул. Клиническая'), false);
		assert.equal(modalHtml.includes('Стоматологическая клиника DENTE'), false);
		assert.ok(modalHtml.includes('data-testid="emergency-missing-address-alert"'));
		assert.ok(modalHtml.includes('Адрес клиники не указан — укажите в Настройках или продиктуйте диспетчеру 112!'));
		assert.ok(modalHtml.includes('[укажите адрес клиники]'));

		const filledHtml = renderToString(
			<EmergencyRescueModal
				isOpen={true}
				onClose={() => {}}
				clinicName="Клиника Альфа"
				clinicAddress="г. Казань, ул. Баумана, д. 12"
			/>
		);
		assert.equal(filledHtml.includes('data-testid="emergency-missing-address-alert"'), false);
		assert.ok(filledHtml.includes('г. Казань, ул. Баумана, д. 12'));

		const notice = formatEmergencyRelativeNotice({
			clinicName: '',
			clinicAddress: '',
			clinicPhone: '',
			cabinetNumber: '',
			patientName: 'Петров П. П.',
			scenarioTitleRu: 'Анафилактический шок',
			doctorFullName: 'Д-р Орлов А. А.',
		});
		assert.equal(notice.includes('ул. Клиническая'), false);
		assert.equal(notice.includes('«»'), false);
		assert.ok(notice.includes('[укажите адрес клиники]'));

		const cheatSheet = generateSmpDispatchCheatSheet({
			clinicName: '',
			clinicAddress: '',
			cabinetNumber: '1',
			doctorFullName: 'Д-р Орлов А. А.',
			patientFullName: 'Петров П. П.',
			patientAgeYears: 40,
			patientWeightKg: 75,
			patientGender: 'male',
			medCardNumber: 'б/н',
			scenarioId: 'anaphylactic_shock',
			incidentStartTime: new Date('2026-01-15T10:00:00Z'),
			initialVitals: { bpSystolic: 80, bpDiastolic: 50, hr: 110, spo2: 92, rr: 22, consciousnessRu: 'Спутанное' },
			completedSteps: [],
			patientOutcomeRu: 'Стабилизирован',
		});
		assert.equal(cheatSheet.includes('ул. Клиническая'), false);
		assert.equal(cheatSheet.includes('«»'), false);
		assert.ok(cheatSheet.includes('[укажите адрес клиники]'));

		const act = generateEmergencyIncidentAct({
			clinicName: '',
			clinicAddress: '',
			cabinetNumber: '1',
			doctorFullName: 'Д-р Орлов А. А.',
			patientFullName: 'Петров П. П.',
			patientAgeYears: 40,
			patientWeightKg: 75,
			patientGender: 'male',
			medCardNumber: 'б/н',
			scenarioId: 'anaphylactic_shock',
			incidentStartTime: new Date('2026-01-15T10:00:00Z'),
			initialVitals: { bpSystolic: 80, bpDiastolic: 50, hr: 110, spo2: 92, rr: 22, consciousnessRu: 'Спутанное' },
			completedSteps: [],
			patientOutcomeRu: 'Стабилизирован',
		});
		assert.equal(act.includes('ул. Клиническая'), false);
		assert.ok(act.includes('[укажите адрес клиники]'));
	});
});
