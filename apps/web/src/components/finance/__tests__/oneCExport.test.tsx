import React from 'react';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToString } from 'react-dom/server';
import { OneCExportButton } from '../OneCExportButton';
import { Billing1CExportModal } from '../Billing1CExportModal';
import { OneCExportHeader } from '../one-c/OneCExportHeader';
import { generateOneCEnterpriseXml } from '@dental/shared';
import type { TreatmentPlanItem } from '../../treatment-plans/types';

const SAMPLE_ITEMS: readonly TreatmentPlanItem[] = [
  {
    id: 'proc_1',
    code804n: 'A16.07.002.001',
    toothNumber: 16,
    name: 'Наложение временной пломбы',
    category: 'Терапия',
    quantity: 1,
    unitPriceRub: 1200,
    discountRub: 0,
    priceRub: 1200,
    phase: 1,
    stageKind: 'stage_1_therapy',
  },
  {
    id: 'proc_2',
    code804n: 'A16.07.030.002',
    toothNumber: 16,
    name: 'Обработка 3 корневых каналов',
    category: 'Эндодонтия',
    quantity: 3,
    unitPriceRub: 3500,
    discountRub: 500,
    priceRub: 10000,
    phase: 1,
    stageKind: 'stage_1_therapy',
  },
];

describe('1C:Enterprise XML Export Button & Engine', () => {
  it('renders OneCExportButton with 1-click XML export button in DOM', () => {
    const items = [
      {
        id: 'srv-1',
        name: 'Лечение кариеса с пломбированием световой композит',
        code804n: 'A16.07.002.001',
        toothNumber: 16,
        quantity: 1,
        priceRub: 5500,
        discountRub: 500,
      },
    ];

    const html = renderToString(
      <OneCExportButton
        actNumber="АКТ-2026-880"
        documentDate="2026-08-27"
        docType="act"
        patientName="Иванов Иван Иванович"
        items={items}
        totalRub={5000}
      />
    );

    assert.ok(html.includes('data-testid="1c-export-xml-button"'));
    assert.ok(html.includes('Экспорт в 1С (XML)'));
  });

  it('generates valid CommerceML 2.09 XML document for 1C:Enterprise', () => {
    const exportParams = {
      exportId: '9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d',
      generatedAt: '2026-08-27T12:00:00.000Z',
      clinic: {
        id: 'clinic-1',
        name: 'ООО «ДЕНТЕ СТОМАТОЛОГИЯ»',
        inn: '7701234567',
        kpp: '770101001',
        isLegalEntity: true,
      },
      documents: [
        {
          id: 'doc-1',
          number: 'АКТ-2026-880',
          documentDate: '2026-08-27',
          docType: 'act' as const,
          operationName: 'Реализация медицинских услуг',
          patient: {
            id: 'pat-1',
            name: 'Иванов Иван Иванович',
            isLegalEntity: false,
          },
          items: [
            {
              id: 'it-1',
              name: 'Лечение кариеса A16.07.002',
              priceKopecks: 500000,
              quantity: 1,
              totalKopecks: 500000,
              discountPercent: 0,
              vatRate: 'Без НДС',
              vatAmountKopecks: 0,
            },
          ],
          totalKopecks: 500000,
        },
      ],
    };

    const xml = generateOneCEnterpriseXml(exportParams);
    assert.ok(xml.includes('<?xml version="1.0" encoding="UTF-8"?>'));
    assert.ok(xml.includes('<КоммерческаяИнформация'));
    assert.ok(xml.includes('ВерсияСхемы="2.09"'));
    assert.ok(xml.includes('ООО «ДЕНТЕ СТОМАТОЛОГИЯ»'));
    assert.ok(xml.includes('АКТ-2026-880'));
    assert.ok(xml.includes('Иванов Иван Иванович'));
    assert.ok(xml.includes('5000.00'));
  });

  it('renders 1C XML export button with statutory CommerceML 2.09 integration', () => {
    const btnHtml = renderToString(
      <OneCExportButton
        actNumber="АКТ-2026-880"
        documentDate="2026-08-27"
        docType="act"
        patientName="Смирнова Екатерина Васильевна"
        items={SAMPLE_ITEMS}
        totalRub={11200}
      />
    );
    assert.ok(btnHtml.includes('Экспорт в 1С (XML)'));
    assert.ok(btnHtml.includes('data-testid="1c-export-xml-button"'));
  });

  it('renders Billing1CExportModal with non-truncated CommerceML 2.09 & кассовые чеки header and mobile-safe export button', () => {
    const html = renderToString(
      <Billing1CExportModal
        isOpen={true}
        onClose={() => {}}
        items={SAMPLE_ITEMS}
        patientId="PAT-2026-0891"
        patientName="Смирнова Екатерина Васильевна"
        totalRub={11200}
      />
    );

    assert.ok(html.includes('data-testid="billing-1c-export-modal"'));
    assert.ok(html.includes('Выгрузка в 1С'));
    assert.equal(html.includes('1С:Предприятие 8.3 / Экспорт в CommerceML 2.09'), false);
    assert.equal(html.includes('1C_Enterprise_v2.09'), false);
    assert.ok(html.includes('CommerceML 2.09'));
    assert.ok(html.includes('Реквизиты'));
    assert.ok(html.includes('Смирнова Екатерина Васильевна'));
    assert.equal(html.split('Смирнова Екатерина Васильевна').length - 1, 1, 'Patient name must not be duplicated in subtitle and header');
    assert.ok(html.includes('Экспорт в 1С (XML)'));
    assert.ok(html.includes('Сводка для бухгалтерии'));
    assert.ok(html.includes('Скопировать XML'));
    assert.ok(html.includes('Отмена'));

    const bigHtml = renderToString(
      <Billing1CExportModal
        isOpen={true}
        onClose={() => {}}
        items={[
          {
            id: 'big-1',
            name: 'Комплексное лечение',
            priceRub: 854600,
            quantity: 1,
            discountRub: 0,
          },
        ]}
        patientName="Воронов Дмитрий Игоревич"
        totalRub={854600}
      />
    ).replace(/\u00a0/g, ' ');
    assert.equal(bigHtml.includes('Итого: 854 600 ₽'), false);
    assert.equal(bigHtml.includes('Итого: 854 600,00 ₽'), false, 'Subtitle must not duplicate patient/total above OneCExportHeader');
    assert.equal(bigHtml.includes('1C_Enterprise_v2.09'), false);
    const headerOnlyHtml = renderToString(
      <OneCExportHeader
        patientName="Воронов Дмитрий Игоревич"
        calculatedTotalKopecks={85460000}
        activeSubTab="items"
        setActiveSubTab={() => {}}
        itemsCount={1}
      />
    ).replace(/\u00a0/g, ' ');
    assert.ok(
      headerOnlyHtml.includes('854 600,00 ₽'),
      `OneCExportHeader must show ",00 ₽": ${headerOnlyHtml}`
    );
    assert.equal(headerOnlyHtml.includes('854 600 ₽'), false);
    assert.equal(headerOnlyHtml.includes('1C_Enterprise_v2.09'), false);
    const occurrences = bigHtml.split('854 600,00 ₽').length - 1;
    assert.ok(occurrences >= 4, `Expected matching 854 600,00 ₽ across header, price, row total, and footer, got ${occurrences}`);
    const plainBigText = bigHtml.replace(/<[^>]+>/g, ' ').replace(/\u00a0/g, ' ');
    const allRubleMatches = plainBigText.match(/\d[\d\s]*(?:,\d{1,2})?\s*₽/g) ?? [];
    assert.ok(allRubleMatches.length >= 4, `Expected >=4 ruble amounts, got ${allRubleMatches.length}`);
    for (const m of allRubleMatches) {
      assert.ok(/,\d{2}\s*₽$/.test(m.trim()), `Every ruble amount in 1C export modal must include kopecks (,XX ₽), got: "${m.trim()}"`);
    }
    assert.ok(!bigHtml.includes('АКТ-2026'), 'Default actNumber must not repeat АКТ- prefix next to "Акт №"');
    assert.ok(!bigHtml.includes('Обновить из БД'), 'Button must not expose dev jargon "из БД"');
  });

  it('Billing1CExportModal dynamically computes kopeck-exact totals from line items (price * qty - discount)', () => {
    const customItems = [
      {
        id: 'it-1',
        name: 'Пломбирование 1',
        priceRub: 2500.50,
        quantity: 2,
        discountRub: 500,
      },
      {
        id: 'it-2',
        name: 'Анестезия',
        priceRub: 450,
        quantity: 1,
        discountRub: 0,
      },
    ];
    // Line 1: 2500.50 * 2 = 5001.00 - 500 = 4501.00
    // Line 2: 450 * 1 = 450.00
    // Total: 4951.00

    const html = renderToString(
      <Billing1CExportModal
        isOpen={true}
        onClose={() => {}}
        items={customItems}
        patientName="Петров П.П."
      />
    );

    const normHtml = html.replace(/\u00a0/g, ' ');
    assert.ok(normHtml.includes('4 951,00 ₽'), `Expected exact kopeck total "4 951,00 ₽" in normalized HTML`);
    assert.ok(normHtml.includes('Петров П.П.'));
    assert.ok(normHtml.includes('data-testid="billing-1c-download-xml-button"'));
  });
});


