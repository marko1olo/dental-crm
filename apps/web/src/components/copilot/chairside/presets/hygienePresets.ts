/**
 * hygienePresets.ts — Hygiene and prophylaxis presets.
 *
 * Compliance:
 * - Mandate 8b: Subcomponent <= 150 lines.
 * - Zero cartoon emojis, 100% strict clinical models.
 */

export const HYGIENE_PRESETS = [
  {
    id: "hygiene",
    label: "Профгигиена (ультразвук и полировка)",
    prompt: "профгигиена, ультразвуковой скейлинг, воздушно-абразивная полировка, фторирование",
    toothNumber: 11,
    toothState: "NORM",
    toothStateLabel: "Норма (санация)",
    surfaces: [],
    services: [
      {
        id: "srv-h1",
        serviceCode: "A16.07.051",
        regulatoryCode: "A16.07.051",
        title: "Профессиональная гигиена полости рта и зубов (ультразвук и полировка)",
        quantity: 1,
        priceKopecks: 500000,
        priceRub: 5000,
      },
      {
        id: "srv-h2",
        serviceCode: "A11.07.024",
        regulatoryCode: "A11.07.024",
        title: "Местное применение реминерализующих препаратов (фторирование)",
        quantity: 1,
        priceKopecks: 150000,
        priceRub: 1500,
      },
    ],
    soap: {
      complaint: "Жалобы на наличие тёмного пигментированного налёта и зубного камня.",
      anamnesis: "Последняя профессиональная гигиена проводилась более 1 года назад.",
      objectiveStatus: "Массивные наддесневые зубные отложения во фронтальном отделе нижней челюсти, пигментированный налёт на молярах. Десна умеренно гиперемирована.",
      diagnosis: "K03.6 Зубные отложения",
      treatmentPlan: "Ультразвуковой скейлинг наддесневых отложений, воздушно-абразивная полировка порошком глицина, полировка пастой, покрытие фторсодержащим лаком.",
      recommendations: "Не употреблять красящие продукты (кофе, чай) 24 часа. Замена зубной щётки.",
    },
    anesthetic: undefined,
    consent: {
      consentCode: "IDS-08-HYGIENE",
      consentTitle: "ИДС на проведение профессиональной гигиены и профилактических процедур",
      regulatoryBasis: "Информированное добровольное согласие",
      procedureType: "Профессиональная гигиена",
      toothOrArea: "Полость рта",
    },
    safetyAlert: undefined,
    thoughts: [],
  },
];
