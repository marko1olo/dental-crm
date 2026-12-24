import React from 'react';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToString } from 'react-dom/server';
import { CopilotLabOrderCard } from '../CopilotLabOrderCard';
import { CopilotDdiSafetyCard } from '../cards/CopilotDdiSafetyCard';
import type { DdiSafetyAlertData } from '../copilotTypes';
import { CopilotTimelineCard } from '../CopilotTimelineCard';
import { CopilotResultCard } from '../CopilotResultCard';
import { useCopilotStore } from '../../../store/copilotStore';

describe('Copilot Specialized Result Cards', () => {
  it('renders CopilotLabOrderCard with VITA shade and delivery status', () => {
    const orders = [{
      id: 'LAB-2026-104',
      prosthesis_kind: 'Циркониевая коронка на каркасе',
      tooth: '2.6',
      vita_shade: 'A2',
      status: 'in_production',
      eta: '2026-08-29T12:00:00Z',
      lab_name: 'Зуботехническая лаборатория «Артис»',
    }];
    const html = renderToString(<CopilotLabOrderCard orders={orders} />);
    assert.ok(html.includes('LAB-2026-104') && html.includes('Циркониевая коронка'));
    assert.ok(html.includes('VITA') && html.includes('A2'));
  });

  it('renders CopilotDdiSafetyCard with contraindication warnings', () => {
    const ddiData: DdiSafetyAlertData = {
      severity: 'contraindicated',
      title: 'Возможна чувствительность к препарату',
      contraindicatedDrug: 'Амоксициллин',
      description: 'Увеличение токсичности метотрексата за счет снижения почечного клиренса.',
      clinicalRecommendation: 'Заменить антибиотик на спирамицин/кларитромицин под контролем формулы крови.',
      patientAllergies: ['Пенициллины'],
      safeAlternatives: ['Кларитромицин', 'Азитромицин'],
    };
    const html = renderToString(
      <CopilotDdiSafetyCard data={ddiData} />
    );
    assert.ok(html.includes('Возможна чувствительность') || html.includes('Аллергологический статус') || html.includes('Аллергены в анамнезе'));
    assert.ok(html.includes('Пенициллины'));
    assert.ok(html.includes('Кларитромицин'));
    assert.ok(html.includes('Утвердить'));
  });

  it('guarantees 0px noise for 99% normal state when there are no drug interactions or allergies', () => {
    const normalResult = { interactions: [], allergies: [] };
    const htmlNormal = renderToString(<CopilotResultCard name="check_drug_interactions" result={normalResult} />);
    assert.equal(htmlNormal, '');
  });

  it('renders CopilotTimelineCard with chronological visits and ICD-10 codes', () => {
    const events = [
      { id: 'ev-1', date: '2026-08-20T10:00:00Z', type: 'visit', title: 'Первичный осмотр и диагностика кариеса', doctor_name: 'Д-р Смирнов А.В.', specialty: 'Терапевт', icd10: 'K02.1', teeth: ['1.6', '1.7'] },
      { id: 'ev-2', date: '2026-08-25T14:00:00Z', type: 'payment', title: 'Оплата этапа лечения', amount_rub: 14500 },
    ];
    const html = renderToString(<CopilotTimelineCard events={events} patientId="pat-10" />);
    assert.ok(html.includes('Первичный осмотр') && html.includes('Смирнов') && html.includes('K02.1'));
  });

  it('dispatches specialized cards via CopilotResultCard', () => {
    const labResult = { lab_orders: [{ order_id: 'LAB-99', prosthesis_kind: 'E.max винир', vita_shade: 'BL2', status: 'ready' }] };
    const htmlLab = renderToString(<CopilotResultCard name="get_lab_orders" result={labResult} />);
    assert.ok(htmlLab.includes('E.max винир') && htmlLab.includes('BL2'));

    const drugResult = { interactions: [{ severity: 'high', title: 'Лидокаин + Неселективные бета-блокаторы', description: 'Риск гипертензии.' }] };
    const htmlDrug = renderToString(<CopilotResultCard name="check_drug_interactions" result={drugResult} />);
    assert.ok(htmlDrug.includes('Лидокаин') || htmlDrug.includes('гипертензии'));
  });

  it('renders Desktop Native Workstation screen capture and study files cards via CopilotResultCard', () => {
    const prevMode = useCopilotStore.getState().settings.runtimeMode;
    useCopilotStore.setState((s) => ({
      settings: { ...s.settings, runtimeMode: 'desktop_native' },
    }));
    try {
      const captureResult = {
        screen_capture: {
          appName: 'Planmeca Romexis 6.2 (Визиограф)',
          dimensions: '1440x900',
          format: 'PNG',
          filePath: 'C:/Clinic_MVP/dental-crm/storage/radiology/RVG_tooth_36.png',
          status: 'Снимок готов и прикреплён к ЭМК',
        },
      };
      const htmlCapture = renderToString(
        <CopilotResultCard name="workstation.capture_screen" result={captureResult} />
      );
      assert.ok(htmlCapture.includes('Оптический захват визиографа (ПК)'));
      assert.ok(htmlCapture.includes('Planmeca Romexis'));
      assert.ok(htmlCapture.includes('1440x900'));
      assert.ok(htmlCapture.includes('Открыть RVG'));

      const filesResult = {
        workstation_files: {
          folderPath: 'C:/MedicalStudies/Romexis',
          totalFound: 2,
          files: [
            { name: 'CT_36_3D.dcm', sizeBytes: 44040192 },
            { name: 'RVG_36.png', sizeBytes: 2097152 },
          ],
        },
      };
      const htmlFiles = renderToString(
        <CopilotResultCard name="search_workstation_files" result={filesResult} />
      );
      assert.ok(htmlFiles.includes('Снимки и КЛКТ на рабочей станции'));
      assert.ok(htmlFiles.includes('CT_36_3D.dcm'));
      assert.ok(htmlFiles.includes('Открыть папку томографа'));
    } finally {
      useCopilotStore.setState((s) => ({
        settings: { ...s.settings, runtimeMode: prevMode },
      }));
    }
  });

  it('renders CopilotCashboxInvoiceCard with exact kopeck billing and 54-FZ status', () => {
    const invoiceResult = {
      patientName: 'Иванов И.И.',
      totalKopecks: 650000,
      items: [{ name: 'Лечение пульпита 26', tooth: 26, priceRub: 6500 }],
      doctorDiscountPercent: 10,
    };
    const html = renderToString(
      <CopilotResultCard name="createInvoiceDraftTool" result={invoiceResult} />
    );
    assert.ok(html.includes('Счёт: Иванов И.И.'));
    assert.ok(html.includes('Без ИНН физлица'));
    assert.ok(html.includes('6\u00A0500') || html.includes('6500'));
    assert.ok(html.includes('Оплатить в кассе'));
  });

  it('renders CopilotSurgeryPassportCard with implant system, torque, and osteointegration timer', () => {
    const surgeryResult = {
      toothNumber: 46,
      procedureName: 'Установка имплантата',
      implantSystem: 'Straumann BLX',
      implantSize: '4.0x10 мм',
      torqueNcm: 45,
      isqIndex: 78,
      boneGraft: 'Bio-Oss 0.5g',
    };
    const html = renderToString(
      <CopilotResultCard name="recordSurgeryProtocolTool" result={surgeryResult} />
    );
    assert.ok(html.includes('Хирургия: Зуб') && html.includes('46'));
    assert.ok(html.includes('Straumann BLX'));
    assert.ok(html.includes('45'));
    assert.ok(html.includes('Таймер: 3 мес')); // Mandible is 3 months
    assert.ok(html.includes('Внести в протокол'));
  });
});
