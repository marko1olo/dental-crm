import React from 'react';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToString } from 'react-dom/server';
import { PatientProfileCard, ScheduleSlotPickerCard, PrescriptionCard } from '../cards';
import {
  UKEP_CERT_REQUIRED_MESSAGE,
  isPrescriptionUkepSigned,
  requestPrescriptionUkepSign,
} from '../cards/PrescriptionCard';
import { PrescriptionUkepStamp } from '../cards/PrescriptionUkepStamp';
import { renderPrescriptionSection } from '../resultCards/ResultPrescriptionSection';

describe('Copilot Clinical Cards', () => {
  it('renders PatientProfileCard with avatar, balance, allergies, and open card button', () => {
    const patientData = {
      id: 'p-100', fullName: 'Барабаш Сергей Владимирович', birthDate: '15.04.1985', phone: '+7 (999) 123-45-67',
      cardNumber: 'МК-789', status: 'VIP', balanceRub: 14500, familyBalanceRub: 35000,
      allergies: ['Пенициллин', 'Лидокаин'], lastVisitDate: '20.08.2026', lastDoctorName: 'Д-р Смирнова А.С.',
      lastDiagnosis: 'K02.1 Кариес дентина', nextAppointmentDate: '05.09.2026 14:00', activePlanStage: 'Этап 2: Эндодонтия 2.6',
    };
    const html = renderToString(<PatientProfileCard patient={patientData} onOpenCard={() => {}} onBookAppointment={() => {}} onSelectPlan={() => {}} />);
    assert.ok(html.includes('Барабаш Сергей Владимирович') && html.includes('VIP'));
    assert.ok(html.includes('Пенициллин') && html.includes('Лидокаин') && html.includes('Открыть карту'));
  });

  it('renders PatientProfileCard with strictly 0px allergy bloat when patient has no allergies or negative statements', () => {
    // 1. Пациент вообще без аллергий
    const cleanPatient = {
      id: 'p-101', fullName: 'Иванов Иван Иванович', birthDate: '10.02.1992', phone: '+7 (999) 000-11-22',
      cardNumber: 'МК-101', status: 'active', balanceRub: 0,
      allergies: [], lastVisitDate: '10.05.2026',
    };
    const htmlClean = renderToString(<PatientProfileCard patient={cleanPatient} onOpenCard={() => {}} />);
    assert.equal(htmlClean.includes('copilot-pp-allergy-alert'), false, 'Блок аллергии не должен рендериться при отсутствии аллергий (0px)');
    assert.equal(htmlClean.includes('Аллергоанамнез не отягощен'), false, 'Плашка «Аллергоанамнез не отягощен» запрещена (Zero Allergy Bloat)');

    // 2. Пациент с отрицательной записью («не отягощен», «отрицает»)
    const negativePatient = {
      id: 'p-102', fullName: 'Петров Петр Петрович', birthDate: '01.01.1980',
      allergies: ['Аллергоанамнез не отягощен', 'отрицает'],
    };
    const htmlNegative = renderToString(<PatientProfileCard patient={negativePatient} onOpenCard={() => {}} />);
    assert.equal(htmlNegative.includes('copilot-pp-allergy-alert'), false, 'Отрицательные утверждения обязаны давать ровно 0 пикселей');
    assert.equal(htmlNegative.includes('Аллергический статус'), false);
  });

  it('renders ScheduleSlotPickerCard with doctor info, date chips, and 1-click booking', () => {
    const scheduleData = {
      doctorId: 'doc-1', doctorName: 'Д-р Иванов Петр Сергеевич', doctorSpecialty: 'Стоматолог-ортопед',
      cabinet: 'Кабинет № 3 (Кресло 1)', date: 'Сегодня', availableDates: ['Сегодня', 'Завтра', '02.09'],
      slots: [{ id: 's-1', time: '09:00', durationMinutes: 30, cabinet: 'Каб. 3', isAvailable: true }],
    };
    const html = renderToString(<ScheduleSlotPickerCard data={scheduleData} selectedSlotId="s-1" onSelectSlot={() => {}} onBookSlot={() => {}} onChangeDate={() => {}} />);
    assert.ok(html.includes('Д-р Иванов Петр Сергеевич') && html.includes('09:00'));
  });

  it('renders PrescriptionCard with Latin Rp lines and UKEP without fabricated compatibility badge', () => {
    const rxData = {
      series: '77-АА', number: '004821', patientName: 'Смирнова Елена Васильевна', patientBirthDate: '12.11.1990',
      doctorName: 'Д-р Барабаш С.В.', doctorSpecialty: 'Врач-стоматолог-терапевт', diagnosisIcd10: 'K04.0', diagnosisName: 'Острый пульпит',
      drugs: [{ id: 'd1', mnn: 'Nimesulide', tradeName: 'Нимесил', latinName: 'Tab. Nimesulidi', dosageForm: 'таблетки', dosage: '100 мг', quantity: '№ 20', signa: 'По 1 таблетке' }],
      isSignedUkep: true, ukepCertificate: '00E10352F71B39D48C19', ukepSignedAt: '31.08.2026 22:30',
    };
    const html = renderToString(<PrescriptionCard prescription={rxData} onPrint={() => {}} onSignUkep={() => {}} />);
    assert.ok(html.includes('Рецептурный бланк') && html.includes('Tab. Nimesulidi 100 мг'));
    assert.ok(html.includes('77-АА № 004821'));
    assert.ok(html.includes('00E10352F71B39D48C19') && html.includes('Печать рецепта'));
    assert.equal(html.includes('Совместимость препаратов проверена'), false, 'Must never render unconditional compatibility verdict');
    assert.equal(html.includes('copilot-rx-safety-badge'), false);
  });

  it('never fabricates blank series/number or drug compatibility verdict when omitted', () => {
    const emptyBlankHtml = renderToString(
      <PrescriptionCard
        prescription={{
          patientName: 'Иванова Мария Петровна',
          doctorName: 'Д-р Петров И.С.',
          drugs: [],
        }}
      />,
    );
    assert.equal(emptyBlankHtml.includes('77-АА'), false, 'Must not fabricate series 77-АА');
    assert.equal(emptyBlankHtml.includes('004821'), false, 'Must not fabricate number 004821');
    assert.ok(emptyBlankHtml.includes('Бланк без номера'));
    assert.equal(emptyBlankHtml.includes('Совместимость препаратов проверена'), false, 'Empty prescription must not claim compatibility check');
    assert.equal(emptyBlankHtml.includes('copilot-rx-safety-badge'), false);

    const whitespaceBlankHtml = renderToString(
      <PrescriptionCard
        prescription={{
          series: '   ',
          number: '  ',
          patientName: 'Иванова Мария Петровна',
          doctorName: 'Д-р Петров И.С.',
          drugs: [],
        }}
      />,
    );
    assert.equal(whitespaceBlankHtml.includes('77-АА'), false);
    assert.equal(whitespaceBlankHtml.includes('004821'), false);
    assert.ok(whitespaceBlankHtml.includes('Бланк без номера'));

    const numberOnlyHtml = renderToString(
      <PrescriptionCard
        prescription={{
          number: '912345',
          patientName: 'Иванова Мария Петровна',
          doctorName: 'Д-р Петров И.С.',
          drugs: [],
        }}
      />,
    );
    assert.equal(numberOnlyHtml.includes('77-АА'), false);
    assert.ok(numberOnlyHtml.includes('№ 912345'));

    const realBlankHtml = renderToString(
      <PrescriptionCard
        prescription={{
          series: '50-ММ',
          number: '912345',
          patientName: 'Иванова Мария Петровна',
          doctorName: 'Д-р Петров И.С.',
          drugs: [],
        }}
      />,
    );
    assert.ok(realBlankHtml.includes('50-ММ № 912345'));
    assert.equal(realBlankHtml.includes('77-АА'), false);
    assert.equal(realBlankHtml.includes('004821'), false);
    assert.equal(realBlankHtml.includes('Совместимость препаратов проверена'), false);

    const sectionMissingNode = renderPrescriptionSection('create_prescription_107', {
      patientName: 'Тестовый Пациент',
      doctorName: 'Д-р Тест',
      drugs: [],
    });
    assert.ok(sectionMissingNode, 'Expected prescription section to render');
    const sectionMissingHtml = renderToString(<>{sectionMissingNode}</>);
    assert.equal(sectionMissingHtml.includes('77-АА'), false, 'ResultPrescriptionSection must not fabricate series 77-АА');
    assert.equal(sectionMissingHtml.includes('004821'), false, 'ResultPrescriptionSection must not fabricate number 004821');
    assert.ok(sectionMissingHtml.includes('Бланк без номера'));
    assert.equal(sectionMissingHtml.includes('Совместимость препаратов проверена'), false);

    const sectionRealNode = renderPrescriptionSection('create_prescription_107', {
      series: '99-ВВ',
      number: '123456',
      patientName: 'Тестовый Пациент',
      doctorName: 'Д-р Тест',
      drugs: [],
    });
    const sectionRealHtml = renderToString(<>{sectionRealNode}</>);
    assert.ok(sectionRealHtml.includes('99-ВВ № 123456'));
    assert.equal(sectionRealHtml.includes('77-АА'), false);
    assert.equal(sectionRealHtml.includes('004821'), false);
  });

  it('never fabricates hardcoded UKEP certificate or date when signature metadata is missing', () => {
    const baseRx = {
      series: '77-АА', number: '004822', patientName: 'Иванова Мария Петровна',
      doctorName: 'Д-р Петров И.С.', drugs: [],
    };
    const cases = [
      { isSigned: true, prescription: { ...baseRx, isSignedUkep: true } },
      { isSigned: true, prescription: { ...baseRx, isSignedUkep: true, ukepCertificate: '   ', ukepSignedAt: '' } },
      { isSigned: true, prescription: { ...baseRx, isSignedUkep: true, ukepCertificate: 'REAL-CERT-1', ukepSignedAt: '' } },
      { isSigned: true, prescription: { ...baseRx, isSignedUkep: true, ukepCertificate: '', ukepSignedAt: '01.09.2026 10:00' } },
      { isSigned: false, prescription: { ...baseRx, isSignedUkep: false } },
    ];
    for (const c of cases) {
      const html = renderToString(<PrescriptionUkepStamp isSigned={c.isSigned} prescription={c.prescription} />);
      assert.equal(html.includes('00E10352F71B39D48C19'), false, 'Must never render hardcoded fake certificate');
      assert.equal(html.includes('31.08.2026'), false, 'Must never render hardcoded fake timestamp');
      assert.equal(html.includes('УКЭП'), false, 'Must not claim УКЭП without complete signature metadata');
      assert.ok(html.includes('Не подписано электронной подписью'), 'Must show honest unsigned label');
    }
  });

  it('never fakes signed status on click without certificate and keeps sign button enabled (Mandate 8e)', () => {
    const unsignedRx = {
      series: '77-АА',
      number: '004823',
      patientName: 'Сидорова Анна Ивановна',
      doctorName: 'Д-р Петров И.С.',
      drugs: [],
    };
    const html = renderToString(<PrescriptionCard prescription={unsignedRx} />);
    assert.ok(html.includes('Не подписано электронной подписью'), 'Unsigned card must render unsigned stamp');
    assert.ok(html.includes('Подписать УКЭП'));
    assert.equal(
      /<button[^>]*data-testid="copilot-rx-sign-btn"[^>]*\sdisabled(?:=|[\s>])/.test(html),
      false,
      'Sign button must never be disabled (Mandate 8e)',
    );
    assert.equal(isPrescriptionUkepSigned(unsignedRx), false);

    const toasts: Array<{ text: string; type: string }> = [];
    const noHandlerResult = requestPrescriptionUkepSign(unsignedRx, undefined, (text, type) => {
      toasts.push({ text, type });
    });
    assert.deepEqual(noHandlerResult, {
      dispatched: false,
      notice: UKEP_CERT_REQUIRED_MESSAGE,
    });
    assert.equal(toasts.length, 1);
    assert.equal(toasts[0]?.text, UKEP_CERT_REQUIRED_MESSAGE);
    assert.equal(isPrescriptionUkepSigned(unsignedRx), false, 'Click without certificate must not mutate signed status');

    let handlerCalls = 0;
    const withHandlerResult = requestPrescriptionUkepSign(unsignedRx, () => {
      handlerCalls += 1;
    }, (text, type) => {
      toasts.push({ text, type });
    });
    assert.equal(handlerCalls, 1);
    assert.deepEqual(withHandlerResult, { dispatched: true, notice: null });
    assert.equal(isPrescriptionUkepSigned(unsignedRx), false, 'Signing handler must not locally fake signature');

    const signedRx = {
      ...unsignedRx,
      isSignedUkep: true,
      ukepCertificate: 'REAL-CERT-42',
      ukepSignedAt: '01.09.2026 11:00',
    };
    assert.equal(isPrescriptionUkepSigned(signedRx), true);
    const signedHtml = renderToString(<PrescriptionCard prescription={signedRx} />);
    assert.equal(
      /<button[^>]*data-testid="copilot-rx-sign-btn"[^>]*\sdisabled(?:=|[\s>])/.test(signedHtml),
      false,
      'Signed card must not disable button (Mandate 8e)',
    );
    let redundantCalls = 0;
    const alreadySignedResult = requestPrescriptionUkepSign(signedRx, () => {
      redundantCalls += 1;
    }, (text, type) => {
      toasts.push({ text, type });
    });
    assert.equal(redundantCalls, 0);
    assert.equal(alreadySignedResult.dispatched, false);
    assert.ok(alreadySignedResult.notice?.includes('уже подписан'));
  });
});
