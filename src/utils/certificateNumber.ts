/**
 * Certificate numbers — QMICS/<scheme>/A/<client no.>, e.g. QMICS/ISMS/A/0028
 * (scheme from the standard: QMS for ISO 9001, ISMS for ISO 27001, …).
 * Numbers issued earlier (CS-2026-0028) stay valid.
 */
const SCHEMES: [RegExp, string][] = [
  [/9001/, 'QMS'], [/14001/, 'EMS'], [/45001/, 'OHSMS'], [/27001/, 'ISMS'], [/22000/, 'FSMS'],
  [/13485/, 'MDQMS'], [/50001/, 'EnMS'], [/42001/, 'AIMS'], [/CMMI/i, 'CMMI'], [/HACCP/i, 'HACCP'], [/GDP/i, 'GDP'],
];

export const schemeCode = (standard?: string): string =>
  SCHEMES.find(([re]) => re.test(String(standard || '')))?.[1] || 'MS';

export const makeCertificateNumber = (clientId: number, standard?: string): string =>
  `QMICS/${schemeCode(standard)}/A/${String(clientId).padStart(4, '0')}`;

/** URL-safe form for the QR / verify link ("/" → "-"); the verify page accepts both. */
export const verifyKey = (certificateNumber: string): string => String(certificateNumber).replace(/\//g, '-');
