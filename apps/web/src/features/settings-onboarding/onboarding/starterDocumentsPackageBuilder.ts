import {
	DEFAULT_CLINIC_TIMEZONE,
	VECTOR_SCISSORS_CUT_SVG,
	escapeHtml,
	formatDateKeyInTimeZone,
} from "@dental/shared";
import {
	PRIMARY_INTAKE_PACKAGE_CSS,
	buildIntakeRequisitesContext,
	formatNeutralContractNumber,
	generatePrimaryIntakePackageHtml,
	renderConsentSheet,
	renderPersonalDataSheet,
	renderQuestionnaireSheet,
	resolveContractNumberPrefix,
} from "../../../components/documents/primaryIntakePackagePrintEngine";
import type { IntakeRequisitesContext } from "../../../components/documents/primaryIntakePackage/types";
import type {
	OnboardingV2CompleteResponse,
	WizardProfileDraft,
} from "./onboardingV2Types";

export type StarterDocumentTemplateId =
	| "all"
	| "intake_primary"
	| "consent"
	| "contract"
	| "pdn"
	| "registry_refusal"
	| "act_a5"
	| "memos_2xa5";

export interface StarterDocumentDescriptor {
	readonly id: Exclude<StarterDocumentTemplateId, "all" | "intake_primary">;
	readonly title: string;
	readonly formatLabel: string;
	readonly summary: string;
}

export const STARTER_DOCUMENT_DESCRIPTORS: readonly StarterDocumentDescriptor[] = [
	{
		id: "consent",
		title: "Информированное согласие (ИДС)",
		formatLabel: "1 стр. A4",
		summary: "Осмотр, диагностика и местная анестезия на первичном приёме",
	},
	{
		id: "contract",
		title: "Договор на платные медуслуги",
		formatLabel: "2 стр. A4",
		summary: "Условия оказания услуг, гарантии, реквизиты клиники и подписи",
	},
	{
		id: "pdn",
		title: "Согласие на обработку ПДн",
		formatLabel: "отдельно · A4",
		summary: "Отдельный бланк согласия на обработку персональных данных",
	},
	{
		id: "registry_refusal",
		title: "Отказ от передачи в госреестр",
		formatLabel: "1 стр. A4",
		summary: "Самостоятельный бланк отказа пациента от передачи сведений",
	},
	{
		id: "act_a5",
		title: "Акт оказанных услуг",
		formatLabel: "Формат А5",
		summary: "Компактный бланк приёмки работ и подтверждения оплаты (половина листа А4)",
	},
	{
		id: "memos_2xa5",
		title: "Памятки после приёма",
		formatLabel: "2 бланка на А4",
		summary: "Две памятки на одном листе А4 с линией отреза — удобно разрезать",
	},
];

export const STARTER_DOCUMENT_SELECT_OPTIONS: ReadonlyArray<{
	readonly value: StarterDocumentTemplateId;
	readonly label: string;
}> = [
	{ value: "all", label: "Весь стартовый пакет (6 форм)" },
	{ value: "intake_primary", label: "Первичный пакет (Договор, ИДС, ПДн и анкета)" },
	{ value: "consent", label: "ИДС на осмотр (1 стр. А4)" },
	{ value: "contract", label: "Договор на услуги (2 стр. А4)" },
	{ value: "pdn", label: "Согласие на ПДн (отдельно, А4)" },
	{ value: "registry_refusal", label: "Отказ от передачи в госреестр (А4)" },
	{ value: "act_a5", label: "Акт оказанных услуг (А5)" },
	{ value: "memos_2xa5", label: "Памятки пациенту (2 бланка на А4 — удобно разрезать)" },
];

export interface ClinicRequisitesReadiness {
	readonly clinicTitle: string;
	readonly inn: string | null;
	readonly ogrn: string | null;
	readonly address: string | null;
	readonly phone: string | null;
	readonly missingLabels: readonly string[];
	readonly isFullyFilled: boolean;
}

export function summarizeClinicRequisitesReadiness(
	profile?: Partial<WizardProfileDraft> | null,
): ClinicRequisitesReadiness {
	const name = profile?.legalName?.trim() || profile?.name?.trim() || "";
	const inn = profile?.inn?.trim() || "";
	const ogrn = profile?.ogrn?.trim() || "";
	const address = profile?.address?.trim() || "";
	const phone = profile?.phone?.trim() || "";

	const missingLabels: string[] = [];
	if (!name) missingLabels.push("название");
	if (!inn) missingLabels.push("ИНН");
	if (!ogrn) missingLabels.push("ОГРНИП/ОГРН");
	if (!address) missingLabels.push("адрес");

	return {
		clinicTitle: name || "Стоматологическая клиника (укажется строкой ____)",
		inn: inn || null,
		ogrn: ogrn || null,
		address: address || null,
		phone: phone || null,
		missingLabels,
		isFullyFilled: missingLabels.length === 0,
	};
}

export interface BuildStarterDocumentsOptions {
	readonly templateId: StarterDocumentTemplateId;
	readonly profile?: Partial<WizardProfileDraft> | null | undefined;
	readonly result?: OnboardingV2CompleteResponse | null | undefined;
	readonly doctorFullName?: string | null | undefined;
	readonly clinicCode?: string | null | undefined;
}

function resolveContractYear(timeZone?: string | null): string {
	const resolvedTz = timeZone?.trim() || DEFAULT_CLINIC_TIMEZONE;
	return formatDateKeyInTimeZone(new Date(), resolvedTz).slice(0, 4);
}

function buildClinicPrintOptions(
	profile?: Partial<WizardProfileDraft> | null,
	doctorFullName?: string | null,
) {
	const shortName = profile?.name?.trim() || "";
	const legalName = profile?.legalName?.trim() || shortName;
	return {
		patient: null,
		representative: null,
		clinic: {
			clinicName: shortName || legalName || "",
			legalName: legalName || shortName || "",
			shortName,
			inn: profile?.inn?.trim() || "",
			kpp: profile?.kpp?.trim() || "",
			ogrn: profile?.ogrn?.trim() || "",
			address: profile?.address?.trim() || "",
			actualAddress: profile?.address?.trim() || "",
			phone: profile?.phone?.trim() || "",
			directorFullName: doctorFullName?.trim() || "",
		},
		doctorFullName: doctorFullName?.trim() || null,
		intakeNormApplied: false,
	};
}

function renderTwoPageContractSheets(
	ctx: IntakeRequisitesContext,
	contractYear: string,
	contractPrefix?: string | null | undefined,
): string {
	const {
		clinicName,
		clinicInn,
		clinicKpp,
		clinicOgrn,
		clinicLicense,
		clinicAddress,
		clinicPhone,
		clinicCity,
		todayFormatted,
		patientCardNumber,
		clinicDirectorTitle,
		clinicDirector,
		clinicDirectorDecoding,
		ptName,
		ptBirthDate,
		ptPassport,
		ptSnils,
		ptAddress,
		ptPhone,
		ptSignatureDecoding,
		contractNumberPrefix,
	} = ctx;

	const contractNumber = formatNeutralContractNumber(
		contractYear,
		patientCardNumber,
		contractPrefix ?? contractNumberPrefix,
	);
	const kppPart = clinicKpp ? ` · КПП: ${clinicKpp}` : "";

	return `  <div class="print-sheet">
    <div>
      <div class="sheet-header">
        <div class="clinic-top-row">
          <div>
            <strong>${clinicName}</strong><br>
            ИНН: ${clinicInn}${kppPart} · ОГРН/ОГРНИП: ${clinicOgrn}<br>
            Лицензия: ${clinicLicense} · Адрес: ${clinicAddress}
          </div>
          <div style="text-align: right;">
            <span class="statutory-badge">Договор на платные медуслуги · Стр. 1 из 2</span><br>
            ${clinicCity} · ${todayFormatted}
          </div>
        </div>
        <h1>ДОГОВОР № ${contractNumber}</h1>
        <div class="sheet-subtitle">на оказание платных стоматологических медицинских услуг</div>
      </div>

      <div class="parties-block">
        <strong>Исполнитель:</strong> ${clinicName}, ИНН ${clinicInn}, ОГРН/ОГРНИП ${clinicOgrn}, в лице ${clinicDirectorTitle} ${clinicDirector || "________________________"}, с одной стороны, и<br>
        <strong>Пациент (Заказчик):</strong> ${ptName}, дата рождения: ${ptBirthDate}, паспорт: ${ptPassport}, СНИЛС: ${ptSnils}, адрес: ${ptAddress}, тел.: ${ptPhone}, с другой стороны, заключили настоящий Договор о нижеследующем:
      </div>

      <div class="section-title">1. Предмет договора</div>
      <p>1.1. Исполнитель обязуется оказать Пациенту платные стоматологические услуги в соответствии с лицензией и клиническими рекомендациями, а Пациент обязуется принять и оплатить оказанные услуги.</p>
      <p>1.2. Перечень услуг, этапы, сроки и ориентировочная стоимость согласуются сторонами в плане лечения и смете после осмотра и диагностики.</p>

      <div class="section-title">2. Порядок оказания медицинских услуг</div>
      <p>2.1. Медицинское вмешательство выполняется после получения информированного добровольного согласия Пациента (законного представителя).</p>
      <p>2.2. Пациент уведомлён о возможности получения бесплатной медицинской помощи в рамках программы государственных гарантий.</p>
      <p>2.3. Срок ожидания и график приёмов согласуются сторонами в расписании клиники с учётом клинических показаний.</p>

      <div class="section-title">3. Стоимость и порядок оплаты</div>
      <p>3.1. Стоимость услуг определяется по утверждённому прейскуранту Исполнителя, действующему на дату составления сметы: ___________ руб. ___ коп. (при первичном обращении до осмотра — 0 руб.).</p>
      <p>3.2. Оплата производится наличными денежными средствами, банковской картой или безналичным переводом с выдачей кассового чека.</p>
    </div>

    <div class="signatures-row">
      <div class="sign-box">
        <strong>Стр. 1 из 2 · Ознакомлен(-а):</strong>
        <div class="sign-line"></div>
        <div class="sign-hint">(подпись Пациента / Заказчика)</div>
      </div>
      <div class="sign-box">
        <strong>Представитель Исполнителя:</strong>
        <div class="sign-line"></div>
        <div class="sign-hint">(подпись уполномоченного лица)</div>
      </div>
    </div>
  </div>

  <div class="print-sheet">
    <div>
      <div class="sheet-header">
        <div class="clinic-top-row">
          <div><strong>${clinicName}</strong> · Договор № ${contractNumber}</div>
          <div style="text-align: right;"><span class="statutory-badge">Договор · Стр. 2 из 2</span></div>
        </div>
      </div>

      <div class="section-title">4. Права, обязанности и ответственность сторон</div>
      <p>4.1. Пациент обязан сообщить врачу достоверные сведения о состоянии здоровья, аллергических реакциях, принимаемых препаратах и соблюдать выданные рекомендации.</p>
      <p>4.2. Исполнитель гарантирует соблюдение врачебной тайны и конфиденциальность сведений о факте обращения и состоянии здоровья Пациента.</p>
      <p>4.3. Пациент вправе отказаться от дальнейшего лечения на любом этапе, оплатив фактически оказанные на момент отказа услуги.</p>

      <div class="section-title">5. Гарантийные сроки и разрешение споров</div>
      <p>5.1. Гарантийные сроки на выполненные работы устанавливаются положением о гарантиях клиники и фиксируются в акте при условии соблюдения гигиены и профилактических осмотров раз в 6 месяцев.</p>
      <p>5.2. Все обращения и претензии рассматриваются врачебной комиссией клиники в установленный законом срок.</p>

      <div class="section-title">6. Реквизиты сторон</div>
      <table class="data-table">
        <thead>
          <tr><th>Исполнитель (клиника)</th><th>Пациент (Заказчик)</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>
              <strong>${clinicName}</strong><br>
              ИНН: ${clinicInn}${kppPart}<br>
              ОГРН/ОГРНИП: ${clinicOgrn}<br>
              Адрес: ${clinicAddress}<br>
              Тел.: ${clinicPhone}
            </td>
            <td>
              ФИО: ${ptName}<br>
              Дата рождения: ${ptBirthDate}<br>
              Паспорт: ${ptPassport}<br>
              Адрес: ${ptAddress}<br>
              Тел.: ${ptPhone}
            </td>
          </tr>
        </tbody>
      </table>
    </div>

    <div class="signatures-row">
      <div class="sign-box">
        <strong>ИСПОЛНИТЕЛЬ:</strong><br>
        ${clinicName}<br>
        ${clinicDirectorTitle}: ________________________${clinicDirectorDecoding}
        <div class="sign-line"></div>
        <div class="sign-hint">(М.П. / подпись уполномоченного лица)</div>
      </div>
      <div class="sign-box">
        <strong>ПАЦИЕНТ (ЗАКАЗЧИК):</strong><br>
        ${ptName}<br>
        Подпись: ________________________${ptSignatureDecoding}
        <div class="sign-line"></div>
        <div class="sign-hint">(личная подпись / дата: ${todayFormatted})</div>
      </div>
    </div>
  </div>`;
}

function renderRegistryRefusalSheet(ctx: IntakeRequisitesContext): string {
	return `  <div class="print-sheet">
    <div>
      <div class="sheet-header">
        <div class="clinic-top-row">
          <div>
            <strong>${ctx.clinicName}</strong><br>
            ИНН: ${ctx.clinicInn} · Адрес: ${ctx.clinicAddress}
          </div>
          <div style="text-align: right;">
            <span class="statutory-badge">Отказ от передачи сведений в госреестр</span>
          </div>
        </div>
        <h1>ЗАЯВЛЕНИЕ ОБ ОТКАЗЕ ОТ ПЕРЕДАЧИ ДАННЫХ В ГОСУДАРСТВЕННЫЙ РЕЕСТР</h1>
        <div class="sheet-subtitle">хранение медицинской документации исключительно в локальной карте клиники</div>
      </div>

      <div class="parties-block">
        Я, <strong>${ctx.ptName}</strong>, дата рождения: ${ctx.ptBirthDate}, документ: ${ctx.ptPassport}, адрес: ${ctx.ptAddress}, телефон: ${ctx.ptPhone}, обращающийся(-аяся) за медицинской помощью в <strong>${ctx.clinicName}</strong>:
      </div>

      <div class="section-title">1. Содержание заявления</div>
      <p>1.1. Настоящим заявляю об отказе от передачи моих персональных и медицинских сведений (сведений о приёмах, диагнозах, снимках и назначениях) во внешние государственные информационные реестры здравоохранения.</p>
      <p>1.2. Прошу вести и хранить мою медицинскую документацию исключительно в карте пациента внутри клиники <strong>${ctx.clinicName}</strong> с соблюдением режима врачебной тайны.</p>
      <p>1.3. Мне разъяснено, что отказ от передачи данных во внешний реестр <strong>не ограничивает</strong> моё право на получение плановой и неотложной стоматологической помощи в клинике в полном объёме.</p>

      <div class="section-title">2. Осознанность решения</div>
      <p>2.1. Я понимаю, что при данном отказе электронные протоколы и выписки не будут отображаться в государственном личном кабинете, однако при необходимости могут быть выданы мне на руки в бумажном виде или по запросу в клинике.</p>
    </div>

    <div class="signatures-row">
      <div class="sign-box">
        <strong>Пациент (Законный представитель):</strong><br>
        ${ctx.ptName}<br>
        Подпись: ________________________${ctx.ptSignatureDecoding}
        <div class="sign-line"></div>
        <div class="sign-hint">(подпись / дата: ${ctx.todayFormatted})</div>
      </div>
      <div class="sign-box">
        <strong>Заявление принял (представитель клиники):</strong><br>
        ${ctx.docDoctorName}<br>
        Подпись: ________________________
        <div class="sign-line"></div>
        <div class="sign-hint">(подпись / дата: ${ctx.todayFormatted})</div>
      </div>
    </div>
  </div>`;
}

function renderActA5Sheet(ctx: IntakeRequisitesContext): string {
	return `  <div class="print-sheet-a5">
    <div>
      <div class="sheet-header" style="margin-bottom:4pt;padding-bottom:3pt;">
        <div class="clinic-top-row" style="font-size:6.8pt;">
          <div><strong>${ctx.clinicName}</strong> · ИНН ${ctx.clinicInn}</div>
          <div><span class="statutory-badge">Акт · Формат A5</span></div>
        </div>
        <h1 style="font-size:10pt;margin:3pt 0 1pt;">АКТ ОКАЗАННЫХ СТОМАТОЛОГИЧЕСКИХ УСЛУГ</h1>
        <div class="sheet-subtitle" style="font-size:7pt;margin-bottom:3pt;">к договору оказания платных медицинских услуг от ${ctx.todayFormatted}</div>
      </div>

      <div class="parties-block" style="font-size:7.2pt;padding:4pt 6pt;margin-bottom:4pt;">
        <strong>Исполнитель:</strong> ${ctx.clinicName} (${ctx.clinicAddress})<br>
        <strong>Пациент / Заказчик:</strong> ${ctx.ptName} · Тел.: ${ctx.ptPhone}<br>
        <strong>Врач:</strong> ${ctx.docDoctorName}
      </div>

      <table class="data-table" style="font-size:7.2pt;margin:3pt 0 4pt;">
        <thead>
          <tr><th style="width:20pt;">№</th><th>Наименование услуги</th><th style="width:30pt;">Кол-во</th><th style="width:65pt;">Сумма, руб.</th></tr>
        </thead>
        <tbody>
          <tr><td style="text-align:center;">1</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>
          <tr><td style="text-align:center;">2</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>
          <tr><td style="text-align:center;">3</td><td>&nbsp;</td><td>&nbsp;</td><td>&nbsp;</td></tr>
          <tr><td colspan="3" style="text-align:right;"><strong>Итого оказано и оплачено:</strong></td><td>_______ руб. ___ коп.</td></tr>
        </tbody>
      </table>

      <p style="font-size:7.2pt;margin:3pt 0;">
        Медицинские услуги оказаны в полном объёме, надлежащего качества и в согласованные сроки. Претензий по объёму, качеству и стоимости услуг у Пациента (Заказчика) нет.
      </p>
    </div>

    <div class="signatures-row" style="font-size:7.2pt;margin-top:4pt;gap:10pt;">
      <div class="sign-box">
        <strong>Исполнитель:</strong> ${ctx.clinicDirector || "________________"}
        <div class="sign-line" style="height:14pt;"></div>
        <div class="sign-hint">(подпись / М.П.)</div>
      </div>
      <div class="sign-box">
        <strong>Пациент (Заказчик):</strong> ${ctx.ptName}
        <div class="sign-line" style="height:14pt;"></div>
        <div class="sign-hint">(подпись / дата: ${ctx.todayFormatted})</div>
      </div>
    </div>
  </div>`;
}

function renderSingleMemoPanelHtml(ctx: IntakeRequisitesContext): string {
	return `    <div class="memo-half-card">
      <div class="memo-head">
        <div>
          <strong style="font-size:8.8pt;color:#0f766e;">ПАМЯТКА ПАЦИЕНТУ ПОСЛЕ ПРИЁМА</strong>
          <div style="font-size:7pt;color:#475569;">${ctx.clinicName} · Тел.: ${ctx.clinicPhone}</div>
        </div>
        <span class="statutory-badge">Рекомендации</span>
      </div>
      <div style="font-size:7.4pt;margin-bottom:4pt;color:#334155;">
        <strong>Пациент:</strong> ${ctx.ptName} · <strong>Дата:</strong> ${ctx.todayFormatted} · <strong>Врач:</strong> ${ctx.docDoctorName}
      </div>
      <div class="memo-box">
        <div class="memo-box-title">Первые часы после вмешательства</div>
        <ul>
          <li>Не принимайте пищу до полного восстановления чувствительности после анестезии (2–3 часа), чтобы не прикусить губу или щёку.</li>
          <li>Избегайте слишком горячей, острой и жёсткой пищи в течение первых суток.</li>
          <li>Не грейте область вмешательства и ограничьте баню/сауну и активные нагрузки на 48 часов.</li>
        </ul>
      </div>
      <div class="memo-box">
        <div class="memo-box-title">Гигиена и назначения врача</div>
        <ul>
          <li>Чистите зубы мягкой щёткой аккуратно, обходя зону вмешательства в первые 24 часа; после удаления не полощите рот активно в 1-й день.</li>
          <li>Назначенные препараты и дата контрольного визита: ___________________________________________</li>
          <li>___________________________________________________________________________________________</li>
        </ul>
      </div>
      <div class="memo-box memo-box-warn">
        <div class="memo-box-title">Срочно свяжитесь с клиникой (${ctx.clinicPhone}) при симптомах:</div>
        <div>усиливающаяся боль более 2–3 дней, выраженный нарастающий отёк, кровоточивость или температура выше 38 °C.</div>
      </div>
    </div>`;
}

function renderMemosTwoUpA5Sheet(ctx: IntakeRequisitesContext): string {
	const singlePanel = renderSingleMemoPanelHtml(ctx);
	return `  <div class="print-sheet-2xa5">
    ${singlePanel}
    <div class="vector-cut-line" role="separator" aria-label="Линия отреза">
      <span class="cut-stem"></span>
      <span class="cut-svg" title="Линия отреза">${VECTOR_SCISSORS_CUT_SVG}</span>
      <span class="cut-stem"></span>
    </div>
    ${singlePanel}
  </div>`;
}

const STARTER_EXTRA_CSS = `
    @page a5_portrait { size: A5 portrait; margin: 9mm 8mm 9mm 10mm; }
    @page a4_landscape { size: A4 landscape; margin: 6mm 8mm; }
    .print-sheet-a5 {
      page: a5_portrait;
      width: 100%;
      min-height: 186mm;
      max-height: 192mm;
      page-break-after: always;
      break-after: page;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      overflow: hidden;
    }
    .print-sheet-a5:last-child { page-break-after: avoid; break-after: avoid; }
    .print-sheet-2xa5 {
      page: a4_landscape;
      box-sizing: border-box;
      width: 100%;
      display: grid;
      grid-template-columns: minmax(0, 1fr) 16px minmax(0, 1fr);
      gap: 3mm;
      align-items: stretch;
      page-break-inside: avoid;
      break-inside: avoid;
    }
    .memo-half-card {
      box-sizing: border-box;
      border: 0.5pt solid #cbd5e1;
      border-radius: 4pt;
      padding: 5mm;
      background: #ffffff;
      display: flex;
      flex-direction: column;
      gap: 4pt;
      min-width: 0;
      overflow-wrap: anywhere;
      word-break: break-word;
    }
    .memo-head {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 6pt;
      border-bottom: 1.2pt solid #0f766e;
      padding-bottom: 3pt;
      margin-bottom: 2pt;
    }
    .memo-head > div { min-width: 0; overflow-wrap: anywhere; }
    .memo-box {
      border: 0.5pt solid #e2e8f0;
      border-radius: 3pt;
      padding: 3.5pt 5pt;
      font-size: 7.4pt;
      line-height: 1.28;
      background: #f8fafc;
    }
    .memo-box ul { margin: 2pt 0 0 11pt; padding: 0; }
    .memo-box li { margin: 0 0 2pt 0; text-align: left; }
    .memo-box-warn { background: #fff7ed; border-color: #fed7aa; }
    .memo-box-title { font-weight: 700; font-size: 7.5pt; color: #0f172a; margin-bottom: 2pt; }
    .vector-cut-line {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 4pt;
      color: #475569;
    }
    .cut-stem {
      flex: 1 1 auto;
      width: 0;
      border-left: 1px dashed #64748b;
    }
    .cut-svg {
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
`;

export function buildStarterDocumentsPackageHtml(
	options: BuildStarterDocumentsOptions,
): string {
	const printOptions = buildClinicPrintOptions(options.profile, options.doctorFullName);
	if (options.templateId === "intake_primary") {
		return generatePrimaryIntakePackageHtml(printOptions);
	}

	const ctx = buildIntakeRequisitesContext(printOptions);
	const contractPrefix = resolveContractNumberPrefix(
		options.clinicCode,
		options.profile?.name,
	);
	const contractYear = resolveContractYear(
		options.result?.timezone ?? options.profile?.timezone,
	);
	const clinicTitle = escapeHtml(
		options.profile?.legalName?.trim() ||
			options.profile?.name?.trim() ||
			"",
	);

	let pageStyleOverride = "";
	let sheetsHtml = "";

	switch (options.templateId) {
		case "consent":
			sheetsHtml = renderConsentSheet(ctx);
			break;
		case "contract":
			sheetsHtml = renderTwoPageContractSheets(ctx, contractYear, contractPrefix);
			break;
		case "pdn":
			sheetsHtml = renderPersonalDataSheet(ctx);
			break;
		case "registry_refusal":
			sheetsHtml = renderRegistryRefusalSheet(ctx);
			break;
		case "act_a5":
			pageStyleOverride = "@page { size: A5 portrait; margin: 9mm 8mm 9mm 10mm; }";
			sheetsHtml = renderActA5Sheet(ctx);
			break;
		case "memos_2xa5":
			pageStyleOverride = "@page { size: A4 landscape; margin: 6mm 8mm; }";
			sheetsHtml = renderMemosTwoUpA5Sheet(ctx);
			break;
		case "all":
		default:
			sheetsHtml = [
				renderConsentSheet(ctx),
				renderTwoPageContractSheets(ctx, contractYear, contractPrefix),
				renderPersonalDataSheet(ctx),
				renderRegistryRefusalSheet(ctx),
				renderQuestionnaireSheet(ctx, printOptions),
				renderActA5Sheet(ctx),
				renderMemosTwoUpA5Sheet(ctx),
			].join("\n");
			break;
	}

	return `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <title>Стартовый пакет документов — ${clinicTitle}</title>
  <style>${PRIMARY_INTAKE_PACKAGE_CSS}
${STARTER_EXTRA_CSS}
${pageStyleOverride}</style>
</head>
<body>
${sheetsHtml}
</body>
</html>`;
}
