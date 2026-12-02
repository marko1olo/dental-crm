import React from 'react';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup, renderToString } from 'react-dom/server';
import { CopilotPatientCard } from '../CopilotPatientCard';
import { CopilotAppointmentCard } from '../CopilotAppointmentCard';
import { CopilotSlotCard } from '../CopilotSlotCard';
import { CopilotResultCard } from '../CopilotResultCard';

describe('Copilot Core Cards & SSR Rendering', () => {
  it('renders CopilotPatientCard with details', () => {
    const patient = { id: 'pat-123', full_name: 'Иванов Иван Иванович', phone: '+7 999 123-45-67', email: 'ivanov@example.com', status: 'active', date_of_birth: '1985-05-12' };
    const html = renderToString(<CopilotPatientCard patient={patient} onSelectPatient={() => {}} />);
    assert.ok(html.includes('Иванов Иван Иванович') && html.includes('+7 999 123-45-67'));
  });

  it('renders CopilotAppointmentCard with status badge', () => {
    const appt = { id: 'appt-1', patient_name: 'Петрова Анна', start_time: '2026-08-27T14:00:00Z', end_time: '2026-08-27T15:00:00Z', status: 'confirmed', cabinet: 'Кабинет №2 (Терапия)' };
    const html = renderToString(<CopilotAppointmentCard appointment={appt} onSelectAppointment={() => {}} />);
    assert.ok(html.includes('Петрова Анна') && html.includes('Подтвержден'));
  });

  it('renders CopilotSlotCard with available windows', () => {
    const slots = [{ start_time: '2026-08-27T10:00:00Z', end_time: '2026-08-27T11:00:00Z', cabinet: 'Кабинет №1' }];
    const html = renderToString(<CopilotSlotCard slots={slots} onBookSlot={() => {}} />);
    assert.ok(html.includes('Кабинет №1'));
  });

  it('renders CopilotResultCard with clinical execution results and error fallback', () => {
    const html = renderToStaticMarkup(<CopilotResultCard name="updateToothStatus" result={{ status: 'ok', tooth: 36 }} />);
    assert.ok(html.includes('>status:</dt>') && html.includes('>ok</dd>'), 'Must render status: ok entry');
    assert.ok(html.includes('>tooth:</dt>') && html.includes('>36</dd>'), 'Must render tooth: 36 entry');
    assert.equal(html.includes('undefined'), false);

    const notFoundHtml = renderToStaticMarkup(<CopilotResultCard name="getPatient" result={{ error: 'not_found' }} />);
    assert.ok(notFoundHtml.includes('Ничего не найдено'));
  });
});
