/**
 * apps/web/src/tests/mobileChairsideVisitWorkspace.test.tsx
 * DENTE Dental CRM — Red Team Verification Suite:
 * Sovereign Mobile Chairside Visit Workspace (Apple iOS HIG §3.2)
 */

import assert from "node:assert/strict";
import test from "node:test";
import React from "react";
import { renderToString } from "react-dom/server";
import {
  MobileChairsideVisitWorkspace,
  type MobileChairsideStep,
} from "../components/visit/MobileChairsideVisitWorkspace";

test("Sovereign Mobile Chairside Visit Workspace Suite (Apple HIG)", async (t) => {
  const dummyPatient = {
    id: "pat-101",
    fullName: "Воронова Елена Дмитриевна",
    phone: "+7 (999) 234-56-78",
    birthDate: "1994-06-15",
    allergies: ["Лидокаин", "Пенициллин"],
  };

  const dummyAppointment = {
    id: "apt-202",
    startTime: "2026-10-05T09:00:00Z",
    status: "in_progress",
  };

  const dummyNoteForm = {
    complaint: "Жалобы на ноющие боли от холодного в зубе 16.",
    anamnesis: "Соматически здоров. Аллергия на Лидокаин.",
    objectiveStatus: "Зуб 16: кариозная полость средней глубины на окклюзионной поверхности.",
    diagnosis: "К02.1 Кариес дентина",
    treatmentPlan: "Препарирование, медикаментозная обработка, пломба световой полимеризации.",
  };

  await t.test("1. Renders 1-Row Compact Top HUD with Patient info, phone link, visit timer and allergy alert", () => {
    const html = renderToString(
      <MobileChairsideVisitWorkspace
        activePatient={dummyPatient}
        activeAppointment={dummyAppointment}
        visitNoteForm={dummyNoteForm}
        updateVisitNoteField={() => {}}
        consolidatedAllergyChip="Аллергия: Лидокаин, Пенициллин"
        patientAge="32 года"
        handlePrintForm043uFast={() => {}}
        handleOpenLabOrder={() => {}}
        onClose={() => {}}
      />,
    );

    assert.ok(html.includes("Воронова Елена Дмитриевна"), "Must render patient full name");
    assert.ok(html.includes("+7 (999) 234-56-78"), "Must render patient phone");
    assert.ok(html.includes("tel:+7 (999) 234-56-78"), "Must provide clickable tel: link");
    assert.ok(html.includes("32 года"), "Must render patient age");
    assert.ok(html.includes("Аллергия: Лидокаин, Пенициллин"), "Must render consolidated allergy badge");
    assert.ok(html.includes("mobile-chairside-allergy-pulse"), "Must apply pulsing alert animation");
  });

  await t.test("2. Renders 5-Segment Step Progress Bar in Apple HIG style", () => {
    const html = renderToString(
      <MobileChairsideVisitWorkspace
        activePatient={dummyPatient}
        activeAppointment={dummyAppointment}
        visitNoteForm={dummyNoteForm}
        updateVisitNoteField={() => {}}
      />,
    );

    assert.ok(html.includes("1. Жалобы"), "Must render step 1 label");
    assert.ok(html.includes("2. Осмотр"), "Must render step 2 label");
    assert.ok(html.includes("3. Диагноз"), "Must render step 3 label");
    assert.ok(html.includes("4. Лечение"), "Must render step 4 label");
    assert.ok(html.includes("5. Итог и Чек"), "Must render step 5 label");
  });

  await t.test("3. Prominent 44px+ Chairside Norm CTA button is rendered unlocked without dev-jargon", () => {
    const html = renderToString(
      <MobileChairsideVisitWorkspace
        activePatient={dummyPatient}
        activeAppointment={dummyAppointment}
        visitNoteForm={dummyNoteForm}
        updateVisitNoteField={() => {}}
        handleApplySomaticNormQuick={() => {}}
      />,
    );

    assert.ok(html.includes("mobile-chairside-norm-btn"), "Must render norm button class");
    assert.ok(html.includes('data-testid="mobile-chairside-workspace-norm-btn"'), "Must expose stable norm button testId");
    assert.ok(html.includes("!min-h-[44px]"), "Must enforce Apple HIG >=44px touch height");
    assert.ok(html.includes("Заполнить нормой"), "Must render clinical Russian norm CTA");
    assert.equal(html.includes("1 клик"), false, "Must never expose forbidden '1 клик' copy-slop");
    assert.equal(
      /<button[^>]*data-testid="mobile-chairside-workspace-norm-btn"[^>]*\sdisabled(?:=|[\s>])/.test(html),
      false,
      "Norm CTA must never be disabled (Mandate 8e)",
    );
  });

  await t.test("4. Full-Width SmartMicrophone voice dictation card and quick phrase chips are rendered", () => {
    const html = renderToString(
      <MobileChairsideVisitWorkspace
        activePatient={dummyPatient}
        activeAppointment={dummyAppointment}
        visitNoteForm={dummyNoteForm}
        updateVisitNoteField={() => {}}
      />,
    );

    assert.ok(html.includes("mobile-smart-mic-card"), "Must render smart microphone card");
    assert.ok(html.includes('data-testid="mobile-chairside-workspace-smart-mic"'), "Must expose smart mic testId");
    assert.ok(html.includes('data-testid="mobile-chairside-workspace-mic-toggle-btn"'), "Must expose dictation toggle testId");
    assert.ok(html.includes("Диктовка"), "Must offer voice dictation CTA");
    assert.ok(html.includes("Перкуссия без боли"), "Must render quick percussion phrase chip");
    assert.ok(html.includes("Анестезия 1,7 мл"), "Must render quick anesthesia phrase chip");
    assert.ok(html.includes("Слизистая в норме"), "Must render quick mucosa phrase chip");
    assert.ok(html.includes("Композитная пломба"), "Must render quick composite phrase chip");
  });

  await t.test("5. Natural Thumb Zone Floating Bottom Bar with 52px CTA is rendered", () => {
    const html = renderToString(
      <MobileChairsideVisitWorkspace
        activePatient={dummyPatient}
        activeAppointment={dummyAppointment}
        visitNoteForm={dummyNoteForm}
        updateVisitNoteField={() => {}}
      />,
    );

    assert.ok(html.includes("mobile-chairside-floating-bar"), "Must render floating bottom bar");
    assert.ok(html.includes("mobile-chairside-primary-cta"), "Must render 52px primary CTA button");
    assert.ok(html.includes("Далее: 2. Осмотр"), "Must prompt for next clinical step");
  });

  await t.test("6. Renders clean allergy-free state and custom testId when consolidatedAllergyChip is null", () => {
    const cleanStep: MobileChairsideStep = "complaints";
    const html = renderToString(
      <MobileChairsideVisitWorkspace
        activePatient={{ ...dummyPatient, allergies: [] }}
        activeAppointment={dummyAppointment}
        visitNoteForm={dummyNoteForm}
        updateVisitNoteField={() => {}}
        consolidatedAllergyChip={null}
        testId={`mobile-visit-${cleanStep}`}
        onClose={() => {}}
      />,
    );

    assert.equal(html.includes('data-testid="mobile-visit-complaints"'), true);
    assert.equal(html.includes("mobile-chairside-allergy-pulse"), false);
    assert.equal(html.includes("Аллергия: Лидокаин"), false);
  });
});
