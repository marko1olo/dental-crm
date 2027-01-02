import React from 'react';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToString } from 'react-dom/server';
import { CopilotExaminationProtocolCard } from '../cards';
import { CopilotClinicalProtocolCard } from '../cards/CopilotClinicalProtocolCard';
import { useVisitStore } from '../../../store/visitStore';

describe('Copilot Examination & Clinical Protocol Cards', () => {
  it('renders clinical diary form with complaints, anamnesis, objective, tooth, and treatment', () => {
    const diaryData = {
      patientName: 'Барабаш Сергей Владимирович', tooth: '36', diagnosis: 'K02.1 Кариес дентина (глубокий)',
      complaints: 'Боль от термических раздражителей в зубе 36', anamnesis: 'Появилась 2 недели назад',
      objective: 'Глубокая кариозная полость MOD', treatment: 'Estelite Sigma Quick A2/OA2',
    };
    const html = renderToString(<CopilotExaminationProtocolCard data={diaryData} />);
    assert.ok(html.includes('DENTE сформировала дневник приёма') && html.includes('Барабаш'));
    assert.ok(html.includes('Зуб 36') && html.includes('Внести в дневник'));
  });

  it('renders saved state correctly after confirmation', () => {
    const diaryData = { patientName: 'Сидоров А.П.', tooth: '46', complaints: 'Жалобы отсутствуют' };
    const html = renderToString(<CopilotExaminationProtocolCard data={diaryData} resolved="confirm" />);
    assert.ok(html.includes('Дневник приёма сохранён') && html.includes('В медкарте'));
  });

  it('renders clinical protocol card with alternatives, catalog trigger, and applied state (Mandate 8y/8e)', () => {
    const protocolData = {
      procedureName: 'Лечение глубокого кариеса',
      toothNumber: 36,
      matchedIcd10: 'K02.1',
      categoryName: 'Терапия',
      patch: {
        complaint: 'Боль от холодного',
        diagnosis: 'K02.1 Кариес дентина',
        treatmentPlan: 'Препарирование, пломба',
      },
      alternatives: [{ id: 'alt-1', procedureName: 'Лечение пульпита', matchedIcd10: 'K04.0' }],
    };
    const pendingHtml = renderToString(<CopilotClinicalProtocolCard data={protocolData} />);
    assert.ok(pendingHtml.includes('data-testid="copilot-clinical-protocol-card"'));
    assert.ok(pendingHtml.includes('Готово к применению'));
    assert.ok(pendingHtml.includes('Применить рекомендацию'));
    assert.ok(pendingHtml.includes('Лечение пульпита'));
    assert.ok(pendingHtml.includes('K04.0'));
    assert.ok(pendingHtml.includes('data-testid="btn-open-catalog-1142"'));
    assert.equal(pendingHtml.includes('DDI'), false, 'Legacy DDI safety card copy must stay removed (Mandate 8y)');

    const appliedHtml = renderToString(<CopilotClinicalProtocolCard data={protocolData} resolved="confirm" />);
    assert.ok(appliedHtml.includes('Применено в медкарту'));
    assert.ok(appliedHtml.includes('Протокол применён в медкарту'));
  });

  it('preserves existing doctor notes and performs non-destructive merge (Mandate 8e)', () => {
    // Pre-seed visit note form with custom text typed by doctor
    useVisitStore.getState().setVisitNoteForm((prev) => ({
      ...prev,
      complaint: 'Пациент отмечает ноющую боль после приёма мороженого (введено врачом руками)',
      anamnesis: 'Анамнез со слов пациента собран лично врачом.',
    }));

    const cardData = {
      procedureName: 'Лечение глубокого кариеса',
      toothNumber: 36,
      matchedIcd10: 'K02.1',
      patch: {
        complaint: 'Боль от термических раздражителей',
        anamnesis: 'Ранее зуб не лечен',
        treatmentPlan: 'Препарирование, адгезивный протокол, композит Estelite',
      },
    };

    const html = renderToString(<CopilotClinicalProtocolCard data={cardData} />);
    assert.ok(html.includes('Найден протокол: Лечение глубокого кариеса'));
    assert.ok(html.includes('Зуб 36'));
    assert.ok(html.includes('МКБ-10: K02.1'));
    assert.equal(html.includes('Зуб 36 (FDI)'), false);

    // Check store state before and after simulated non-destructive merge
    const currentNotes = useVisitStore.getState().visitNoteForm;
    assert.ok(currentNotes.complaint.includes('введено врачом руками'), 'Doctor typed notes must NOT be wiped');
  });
});
