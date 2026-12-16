/**
 * apps/web/src/components/emr/math/recordMathFormatting.ts
 *
 * Shim (перенос D3 / S21-1): клиническая математика печатной цепи ЭМК 043/у
 * переехала в packages/shared/src/emr/recordPrint/. escapeHtml — канон из
 * utils/strings.ts (апостроф &#39; и вырезание контрольных символов).
 */
export { escapeHtml, formatPatientAge } from "@dental/shared";
