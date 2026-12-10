/**
 * certificatePdf — the QMICS "Certificate of Registration" as a PDF.
 * Same design as Certificate Delivery; used for clients certified through
 * the workflow (Certifications View, Certificate Delivery, Management, tracker).
 */
import { verifyKey } from '../utils/certificateNumber';
import jsPDF from 'jspdf';
import { showPdf } from './pdfViewer';
import { qrModules } from '../utils/qrcode';

export interface CertificatePdfData {
  clientId: string;
  clientName: string;
  address?: string;
  standard: string;
  scope?: string;
  certificateNumber: string;
  issuedDate: string;
  expirationDate: string;
  surveillance1Due: string;
  surveillance2Due: string;
  recertificationDueDate: string;
}

const buildVerificationUrl = (cert: { certificateNumber: string; clientId: string }): string =>
  `${(typeof window !== 'undefined' && /^https?:/.test(window.location.origin)) ? window.location.origin : 'https://certisphere.vercel.app'}/verify/${encodeURIComponent(verifyKey(cert.certificateNumber))}`;

/* Logos, fetched once: QMICS (public/images/qmics-logo.png) and ASCB (public/images/ascb-logo.jpg). */
let logoDataUrl: string | null = null;
let ascbDataUrl: string | null = null;
const fetchDataUrl = async (path: string): Promise<string | null> => {
  try {
    const res = await fetch(path);
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !type.startsWith('image/')) return null;
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = reject; r.readAsDataURL(blob);
    });
  } catch { return null; }
};
export const getAscbLogo = (): string | null => ascbDataUrl;
/** ASCB accreditation mark (left box) — falls back to the text box when the image is missing. */
export const drawAscbMark = (doc: jsPDF, x = 24.4, y = 18): void => {
  if (ascbDataUrl) {
    doc.addImage(ascbDataUrl, 'JPEG', x, y, 16.2, 25);
    return;
  }
  doc.setDrawColor(150);
  doc.rect(x - 4.4, y, 25, 25);
  doc.setFontSize(8);
  doc.setTextColor(100);
  doc.text('ASCB', x + 8.1, y + 12, { align: 'center' });
  doc.text('Accreditation', x + 8.1, y + 16, { align: 'center' });
};

/* Certificate fonts (SIL Open Font License, public/fonts): script title, serif company name, condensed headings. */
const FONT_FILES = [
  { file: 'GreatVibes-Regular.ttf', name: 'GreatVibes', style: 'normal' },
  { file: 'Cinzel-Bold.ttf', name: 'Cinzel', style: 'bold' },
  { file: 'Oswald-SemiBold.ttf', name: 'Oswald', style: 'bold' },
];
const fontData: Record<string, string> = {};
const loadFonts = async (): Promise<void> => {
  await Promise.all(FONT_FILES.filter((f) => !fontData[f.file]).map(async (f) => {
    try {
      const res = await fetch(`/fonts/${f.file}`);
      if (!res.ok) return;
      const bytes = new Uint8Array(await res.arrayBuffer());
      let bin = '';
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      fontData[f.file] = btoa(bin);
    } catch { /* falls back to the built-in fonts */ }
  }));
};
const useFonts = (doc: jsPDF): Record<string, boolean> => {
  const ok: Record<string, boolean> = {};
  FONT_FILES.forEach((f) => {
    if (!fontData[f.file]) return;
    try { doc.addFileToVFS(f.file, fontData[f.file]); doc.addFont(f.file, f.name, f.style); ok[f.name] = true; } catch { /* ignore */ }
  });
  return ok;
};

/** Full name printed on the certificate for each standard. */
const STANDARD_TITLES: [RegExp, string][] = [
  [/9001/, 'Quality Management System'], [/14001/, 'Environmental Management System'],
  [/45001/, 'Occupational Health & Safety Management System'], [/27001/, 'Information Security Management System'],
  [/22000/, 'Food Safety Management System'], [/13485/, 'Medical Devices Quality Management System'],
  [/50001/, 'Energy Management System'], [/42001/, 'Artificial Intelligence Management System'],
  [/CMMI/i, 'Capability Maturity Model Integration'], [/HACCP/i, 'Hazard Analysis & Critical Control Points'],
  [/GDP/i, 'Good Distribution Practice'],
];
export const standardTitle = (std: string): { code: string; title: string } => {
  const raw = String(std || '').trim();
  const code = /27001|42001|20000/.test(raw) ? raw.replace(/^ISO\s+/, 'ISO/IEC ') : raw;
  return { code, title: STANDARD_TITLES.find(([re]) => re.test(raw))?.[1] || '' };
};
const loadLogo = async (): Promise<void> => {
  await loadFonts();
  if (!ascbDataUrl) ascbDataUrl = await fetchDataUrl('/images/ascb-logo.jpg');
  if (logoDataUrl) return;
  try {
    const res = await fetch('/images/qmics-logo.png');
    const type = res.headers.get('content-type') || '';
    if (!res.ok || !type.startsWith('image/')) return;
    const blob = await res.blob();
    logoDataUrl = await new Promise<string>((resolve, reject) => {
      const r = new FileReader(); r.onload = () => resolve(String(r.result)); r.onerror = reject; r.readAsDataURL(blob);
    });
  } catch { /* the PDF falls back to a text box */ }
};

export { loadLogo as preloadCertificateLogo };
export const getCertificateLogo = (): string | null => logoDataUrl;

export const certificatePdf = (data: CertificatePdfData): jsPDF => {
  const clientName = data.clientName || 'Client';
  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  doc.setProperties({ title: data.clientName, subject: `Certificate ${data.certificateNumber}` });
  const fonts = useFonts(doc);
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight(), CX = W / 2;
  type RGB = [number, number, number];
  const TEAL: RGB = [42, 100, 120], DEEP: RGB = [20, 58, 74], PALE: RGB = [234, 243, 245], LINE: RGB = [214, 230, 235];
  const GOLD: RGB = [190, 140, 20], GOLD2: RGB = [222, 182, 74];
  const font = (name: 'GreatVibes' | 'Cinzel' | 'Oswald', fallback: [string, string]) => {
    if (fonts[name]) doc.setFont(name, name === 'GreatVibes' ? 'normal' : 'bold'); else doc.setFont(fallback[0], fallback[1]);
  };
  const fit = (text: string, size: number, min: number, maxW: number) => {
    let sz = size; doc.setFontSize(sz);
    while (sz > min && doc.getTextWidth(text) > maxW) { sz -= 0.5; doc.setFontSize(sz); }
  };
  const ink = () => doc.setTextColor(20, 24, 33);
  const opacity = (o: number) => { try { doc.setGState(new (doc as any).GState({ opacity: o })); } catch { /* ignore */ } };

  // --- Security pattern (fine waves) + faint logo watermark ---
  doc.setDrawColor(...LINE); doc.setLineWidth(0.12);
  for (let k = 0; k < 22; k++) {
    const base = 96 + k * 6.2;
    const pts: number[][] = [];
    for (let x = 14; x <= W - 14; x += 2) pts.push([x, base + 3.2 * Math.sin(x / 9 + k * 0.55) + 1.6 * Math.sin(x / 23 - k * 0.3)]);
    doc.lines(pts.slice(1).map((p, n) => [p[0] - pts[n][0], p[1] - pts[n][1]]), pts[0][0], pts[0][1]);
  }
  if (logoDataUrl) { opacity(0.06); doc.addImage(logoDataUrl, 'PNG', CX - 50, 118, 100, 97.5); opacity(1); }

  // --- Frame: teal outer rule, gold inner rule, corner ornaments ---
  doc.setDrawColor(...TEAL); doc.setLineWidth(1.4); doc.rect(7, 7, W - 14, H - 14);
  doc.setDrawColor(...GOLD); doc.setLineWidth(0.45); doc.rect(10.5, 10.5, W - 21, H - 21);
  const corner = (x: number, y: number) => {
    doc.setFillColor(...GOLD); doc.circle(x, y, 2.2, 'F');
    doc.setFillColor(255, 255, 255); doc.circle(x, y, 1.1, 'F');
  };
  corner(10.5, 10.5); corner(W - 10.5, 10.5); corner(10.5, H - 10.5); corner(W - 10.5, H - 10.5);

  // --- Header: logo left, name centre, ASCB right ---
  if (logoDataUrl) doc.addImage(logoDataUrl, 'PNG', 17, 15, 26, 25.35);
  drawAscbMark(doc, 177, 15);
  font('Cinzel', ['times', 'bold']); doc.setTextColor(...TEAL); fit('QMICS SOLUTIONS PVT. LTD.', 19, 14, 118);
  doc.text('QMICS SOLUTIONS PVT. LTD.', CX, 27, { align: 'center' });
  font('Cinzel', ['times', 'bold']); doc.setFontSize(8); doc.setTextColor(...DEEP);
  doc.text('MANAGEMENT SYSTEMS CERTIFICATION', CX, 33.5, { align: 'center' });
  const rule = (y: number, half: number) => {
    doc.setDrawColor(...GOLD); doc.setLineWidth(0.4);
    doc.line(CX - half, y, CX - 3, y); doc.line(CX + 3, y, CX + half, y);
    doc.setFillColor(...GOLD); doc.lines([[2, -2], [2, 2], [-2, 2]], CX - 2, y, [1, 1], 'F', true);
  };
  rule(44, 62);

  // --- Title ---
  font('GreatVibes', ['times', 'bolditalic']); doc.setTextColor(...GOLD); fit('Certificate of Registration', 40, 28, 160);
  doc.text('Certificate of Registration', CX, 61, { align: 'center' });

  // --- Client ---
  doc.setFont('helvetica', 'italic'); doc.setFontSize(9.5); doc.setTextColor(...DEEP);
  doc.text('Awarded to', CX, 71, { align: 'center' });
  const nameUp = clientName.toUpperCase();
  doc.setFont('helvetica', 'bold'); fit(nameUp, 20, 12, 165); doc.setTextColor(...DEEP);
  doc.text(nameUp, CX, 81, { align: 'center' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8); ink();
  const addr = doc.splitTextToSize(`ADDRESS: ${(data.address || 'N/A').toUpperCase()}`, 140);
  doc.text(addr, CX, 87.5, { align: 'center', lineHeightFactor: 1.35 });
  let y = 87.5 + addr.length * 3.8 + 7;

  // --- Standard ---
  const { code, title } = standardTitle(data.standard);
  font('Oswald', ['helvetica', 'bold']); doc.setTextColor(...GOLD); fit(code, 22, 14, 160);
  doc.text(code, CX, y + 3, { align: 'center' });
  if (title) {
    font('Oswald', ['helvetica', 'bold']); doc.setFontSize(11.5); doc.setTextColor(...TEAL);
    doc.text(title.toUpperCase(), CX, y + 10, { align: 'center' });
  }
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9); ink();
  const stmt = doc.splitTextToSize(`The organization mentioned above has been assessed against the ${title || code} and found to have successfully complied with its requirements.`, 140);
  doc.text(stmt, CX, y + 18, { align: 'center', lineHeightFactor: 1.35 });
  y += 18 + stmt.length * 4.2 + 4;

  // --- Scope panel ---
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9);
  const scope = doc.splitTextToSize(`“${(data.scope || 'N/A').toUpperCase()}”`, 146);
  const ph = 13 + scope.length * 4.1;
  doc.setFillColor(...PALE); doc.roundedRect(26, y, W - 52, ph, 2, 2, 'F');
  doc.setFillColor(...GOLD); doc.rect(26, y, 1.6, ph, 'F');
  font('Oswald', ['helvetica', 'bold']); doc.setFontSize(10); doc.setTextColor(...TEAL);
  doc.text('SCOPE OF CERTIFICATION', CX, y + 6.5, { align: 'center' });
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); ink();
  doc.text(scope, CX, y + 12, { align: 'center', lineHeightFactor: 1.35 });
  y += ph + 7;
  y += Math.max(0, (178 - y) * 0.5);

  // --- Details table ---
  const cells: [string, string][] = [
    ['Certificate Number', data.certificateNumber], ['1st Surveillance Audit Within', data.surveillance1Due],
    ['Issue Date', data.issuedDate], ['2nd Surveillance Audit Within', data.surveillance2Due],
    ['Expiration Date', data.expirationDate], ['Re-certification Due Date', data.recertificationDueDate],
  ];
  const tx = 26, tw = W - 52, rh = 8.5;
  doc.setDrawColor(...LINE); doc.setLineWidth(0.3);
  doc.line(tx, y, tx + tw, y);
  cells.forEach(([label, value], n) => {
    const col = n % 2, r = Math.floor(n / 2), cx0 = tx + col * (tw / 2) + 4, ry = y + r * rh;
    font('Oswald', ['helvetica', 'bold']); doc.setFontSize(7.5); doc.setTextColor(...TEAL);
    doc.text(label.toUpperCase(), cx0, ry + 3.6);
    doc.setFont('helvetica', 'bold'); doc.setFontSize(9); ink();
    doc.text(value || 'N/A', cx0, ry + 7.4);
    if (col === 1) doc.line(tx, ry + rh, tx + tw, ry + rh);
  });
  doc.line(tx + tw / 2, y + 1.5, tx + tw / 2, y + 3 * rh - 1.5);
  y += 3 * rh + 7;

  // --- Verification row: QR, IRQAO, seal, signatory ---
  const ry = Math.max(y, 214);
  try {
    const verifyUrl = buildVerificationUrl({ certificateNumber: data.certificateNumber || 'unknown', clientId: data.clientId });
    const { size, modules } = qrModules(verifyUrl);
    const qs = 22, qx = 22, qy = ry, cell = qs / size, qz = cell * 4;
    doc.setFillColor(255, 255, 255); doc.rect(qx - qz, qy - qz, qs + 2 * qz, qs + 2 * qz, 'F');
    doc.setFillColor(0, 0, 0);
    for (let yy = 0; yy < size; yy++) for (let xx = 0; xx < size; xx++) if (modules[yy][xx]) doc.rect(qx + xx * cell, qy + yy * cell, cell, cell, 'F');
    doc.setFont('helvetica', 'normal'); doc.setFontSize(6); doc.setTextColor(80);
    doc.text('Scan to verify', qx + qs / 2, qy + qs + 3.5, { align: 'center' });
  } catch (qrErr) { console.warn('QR render failed', qrErr); }

  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); ink();
  doc.text(['IRQAO', 'REGISTERED', 'www.irqao.com'], 66, ry + 8, { align: 'center', lineHeightFactor: 1.25 });

  // QMICS seal: gold rosette with the certificate scheme in the centre
  const sx = CX + 3, sy = ry + 11;
  const star: number[][] = [];
  for (let k = 0; k <= 48; k++) { const a = (Math.PI * 2 * k) / 48, r = k % 2 ? 12.4 : 13.6; star.push([sx + r * Math.cos(a), sy + r * Math.sin(a)]); }
  doc.setFillColor(...GOLD2); doc.lines(star.slice(1).map((p, n) => [p[0] - star[n][0], p[1] - star[n][1]]), star[0][0], star[0][1], [1, 1], 'F', true);
  doc.setFillColor(...GOLD); doc.circle(sx, sy, 11.2, 'F');
  doc.setDrawColor(255, 255, 255); doc.setLineWidth(0.35); doc.circle(sx, sy, 10.2, 'S');
  font('Cinzel', ['times', 'bold']); doc.setFontSize(8.5); doc.setTextColor(255, 255, 255);
  doc.text('QMICS', sx, sy + 1.4, { align: 'center' });
  doc.setFont('helvetica', 'bold'); doc.setFontSize(5);
  doc.text('CERTIFIED', sx, sy - 5.6, { align: 'center' });
  doc.text('REGISTERED', sx, sy + 7.6, { align: 'center' });

  doc.setDrawColor(60); doc.setLineWidth(0.3); doc.line(144, ry + 12, 186, ry + 12);
  doc.setFont('helvetica', 'bold'); doc.setFontSize(9); ink();
  doc.text('RK CHINMAYA', 165, ry + 16.5, { align: 'center' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
  doc.text('(Managing Director)', 165, ry + 20.5, { align: 'center' });

  // --- Conditions ---
  doc.setFont('helvetica', 'normal'); doc.setFontSize(5.8); doc.setTextColor(55, 60, 70);
  const disclaimer = "Validity of this Certificate is subject to Surveillance Audits to be conducted before scheduled due dates of surveillance audits as mentioned on the certificate, failing which the certificate will stand to be withdrawn and need to be treated as an initial certification process to reactivate its continuity on the register of ASCBE and QMICS. This Certificate is valid when confirmed by data listed on the \"International Register of Quality Assessed Organizations\" www.irqao.com. The authenticity & validity of this certificate may be re-affirmed by scanning the QR code on this certificate or at our company website qmicscertifications.com. Lack of fulfillment of conditions as set out on the 'Certification Contract' (Annex 13) may render this certificate invalid. Any alteration, forgery or falsification of the content or appearance of this document is unlawful and offenders may be prosecuted to the fullest extent of law. This certificate remains the property of QMICS and to be returned on request.";
  doc.text(disclaimer, 18, Math.max(ry + 31, 247), { maxWidth: W - 36, align: 'justify', lineHeightFactor: 1.3 });

  // --- Footer band ---
  doc.setFillColor(...TEAL); doc.rect(10.5, H - 26, W - 21, 15.5, 'F');
  doc.setFont('helvetica', 'bold'); doc.setFontSize(8.5); doc.setTextColor(255, 255, 255);
  doc.text('QMICS SOLUTIONS PVT. LTD.', CX, H - 21, { align: 'center' });
  doc.setFont('helvetica', 'normal'); doc.setFontSize(6.3);
  doc.text('Registered Office: Rainbow Vistas Phase 2, 604, Green Hills Rd, Block O, Moosapet, Hyderabad, Telangana 500018, India', CX, H - 17, { align: 'center' });
  doc.text('Email: rk@qmicssolutions.com  |  Call: +91 98494 99111  |  Website: qmicscertifications.com', CX, H - 13.6, { align: 'center' });
  return doc;
};

/** File name = the company name exactly as registered (only characters Windows forbids are removed). */
export const certificateFileName = (clientName: string): string =>
  `${(clientName || 'Certificate').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Certificate'}.pdf`;

export const downloadCertificatePdf = async (data: CertificatePdfData): Promise<void> => {
  await loadLogo();
  certificatePdf(data).save(certificateFileName(data.clientName));
};

/** Opens the PDF in a new tab to view / print. */
export const viewCertificatePdf = async (data: CertificatePdfData): Promise<void> => {
  await loadLogo();
  showPdf(certificatePdf(data).output('blob'), certificateFileName(data.clientName), `${data.clientName} – Certificate ${data.certificateNumber}`);
};
