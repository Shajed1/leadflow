import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const clean = (s, max = 250) =>
  String(s || '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim()
    .slice(0, max);

export const fmtMoney = (cents, cur = 'CAD') => {
  const r = Math.round(cents || 0);
  const n = (Math.abs(r) / 100).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const sign = r < 0 ? '-' : '';
  return `${sign}${cur} ${n}`;
};

function getLogoBuffer(settings) {
  if (settings?.logoBase64) {
    try {
      const match = settings.logoBase64.match(/^data:image\/(png|jpeg|jpg);base64,(.+)$/);
      const raw = match ? match[2] : settings.logoBase64;
      return Buffer.from(raw, 'base64');
    } catch {
      // fallback
    }
  }
  const defaultPath = path.join(__dirname, 'assets', 'logo.png');
  if (fs.existsSync(defaultPath)) {
    try {
      return fs.readFileSync(defaultPath);
    } catch {
      // fallback
    }
  }
  return null;
}

export async function generateInvoicePdf({ invoice, payments = [], settings = {}, lead = null }) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({
        size: 'A4',
        margin: 40,
        bufferPages: true,
        info: {
          Title: `Invoice ${invoice.number}`,
          Author: settings?.companyLegalName || 'Frozex LLC'
        }
      });

      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', err => reject(err));

      const comp = {
        legalName: clean(invoice.companySnapshot?.legalName || settings?.companyLegalName || 'Frozex LLC', 80),
        address: clean(invoice.companySnapshot?.address || settings?.companyAddress || '', 150),
        email: clean(invoice.companySnapshot?.email || settings?.companyEmail || '', 80),
        phone: clean(invoice.companySnapshot?.phone || settings?.companyPhone || '', 40),
        website: clean(invoice.companySnapshot?.website || settings?.companyWebsite || '', 100),
        taxNumber: clean(invoice.companySnapshot?.taxNumber || settings?.taxNumber || '', 60),
        taxLabel: clean(invoice.companySnapshot?.taxLabel || settings?.taxLabel || 'Tax ID', 30),
        issuedBy: clean(invoice.companySnapshot?.issuedBy || settings?.issuedBy || 'Operations Team', 80)
      };

      const client = {
        company: clean(invoice.clientSnapshot?.company || lead?.company || 'Client', 80),
        contact: clean(invoice.clientSnapshot?.contact || lead?.contact || '', 80),
        jobTitle: clean(invoice.clientSnapshot?.jobTitle || lead?.jobTitle || '', 60),
        phone: clean(invoice.clientSnapshot?.phone || lead?.phone || '', 30),
        email: clean(invoice.clientSnapshot?.email || lead?.email || '', 80),
        address: clean(invoice.clientSnapshot?.address || lead?.address || '', 150),
        country: clean(invoice.clientSnapshot?.country || lead?.country || '', 60)
      };

      const cur = invoice.currency || 'CAD';
      const isVoid = invoice.voided;
      const isFinal = invoice.type === 'final';
      const isPaid = invoice.status === 'paid' || isFinal;
      const title = isVoid
        ? 'INVOICE (VOID)'
        : isFinal
        ? 'FINAL PAID INVOICE'
        : isPaid
        ? 'PAYMENT RECEIPT'
        : invoice.status === 'partial'
        ? 'PARTIAL INVOICE'
        : 'PAYMENT REQUEST';

      // VOID Watermark
      if (isVoid) {
        doc.save();
        doc.rotate(-35, { origin: [297, 420] });
        doc.fontSize(80).fillColor('#FFD2D2').text('VOID', 180, 380, { characterSpacing: 10 });
        doc.restore();
      }

      // Top row: Logo (left) and Document Title (right)
      const logoBuf = getLogoBuffer(settings);
      let yLeft = 40;
      if (logoBuf) {
        try {
          doc.image(logoBuf, 40, yLeft, { fit: [140, 46] });
          yLeft += 52;
        } catch {
          doc.fontSize(20).font('Helvetica-Bold').fillColor('#4318FF').text(comp.legalName, 40, yLeft);
          yLeft += 26;
        }
      } else {
        doc.fontSize(20).font('Helvetica-Bold').fillColor('#4318FF').text(comp.legalName, 40, yLeft);
        yLeft += 26;
      }

      // Company info under logo
      doc.fontSize(8.5).font('Helvetica').fillColor('#4A5568');
      if (comp.legalName) { doc.text(comp.legalName, 40, yLeft); yLeft += 11; }
      if (comp.address) { doc.text(comp.address, 40, yLeft, { width: 220 }); yLeft = doc.y; }
      const contactLine = [comp.phone, comp.email].filter(Boolean).join(' | ');
      if (contactLine) { doc.text(contactLine, 40, yLeft); yLeft += 11; }
      if (comp.website) { doc.text(comp.website, 40, yLeft); yLeft += 11; }
      if (comp.taxNumber) { doc.text(`${comp.taxLabel}: ${comp.taxNumber}`, 40, yLeft); yLeft += 11; }

      // Right header
      const rightX = 340;
      doc.fontSize(18).font('Helvetica-Bold').fillColor(isVoid ? '#EE5D50' : '#2B3674').text(title, rightX, 40, { align: 'right', width: 215 });
      let yRight = 66;
      doc.fontSize(9).font('Helvetica');
      doc.fillColor('#718096').text('Invoice Number: ', rightX, yRight, { continued: true }).font('Helvetica-Bold').fillColor('#1A202C').text(invoice.number);
      yRight += 14;
      doc.font('Helvetica').fillColor('#718096').text('Issue Date: ', rightX, yRight, { continued: true }).font('Helvetica-Bold').fillColor('#1A202C').text(invoice.dueDate ? (invoice.issuedAt ? new Date(invoice.issuedAt).toISOString().slice(0, 10) : invoice.dueDate) : '');
      yRight += 14;
      doc.font('Helvetica').fillColor('#718096').text('Due Date: ', rightX, yRight, { continued: true }).font('Helvetica-Bold').fillColor(isPaid ? '#05CD99' : '#E53E3E').text(invoice.dueDate);
      yRight += 14;
      doc.font('Helvetica').fillColor('#718096').text('Status: ', rightX, yRight, { continued: true }).font('Helvetica-Bold').fillColor(isVoid ? '#EE5D50' : isPaid ? '#05CD99' : '#DD6B20').text(invoice.status.toUpperCase());
      yRight += 14;
      if (comp.issuedBy) {
        doc.font('Helvetica').fillColor('#718096').text('Issued By: ', rightX, yRight, { continued: true }).font('Helvetica').fillColor('#2D3748').text(comp.issuedBy);
        yRight += 14;
      }

      // Horizontal separator
      const dividerY = Math.max(yLeft, yRight) + 12;
      doc.strokeColor('#E2E8F0').lineWidth(1).moveTo(40, dividerY).lineTo(555, dividerY).stroke();

      // "Bill to" section
      let curY = dividerY + 12;
      doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#4318FF').text('BILL TO:', 40, curY);
      curY += 13;
      doc.fontSize(11).font('Helvetica-Bold').fillColor('#1A202C').text(client.company, 40, curY);
      curY += 13;
      doc.fontSize(8.5).font('Helvetica').fillColor('#4A5568');
      const contactTitle = [client.contact, client.jobTitle].filter(Boolean).join(' - ');
      if (contactTitle) { doc.text(contactTitle, 40, curY); curY += 11; }
      if (client.address) { doc.text(client.address, 40, curY, { width: 300 }); curY = doc.y; }
      const clientContact = [client.phone, client.email].filter(Boolean).join(' | ');
      if (clientContact) { doc.text(clientContact, 40, curY); curY += 11; }
      if (client.country) { doc.text(client.country, 40, curY); curY += 11; }

      // Project / Notes section
      curY += 6;
      if (invoice.notes) {
        doc.fontSize(8.5).font('Helvetica-Bold').fillColor('#2D3748').text('Project / Note: ', 40, curY, { continued: true })
          .font('Helvetica').fillColor('#4A5568').text(clean(invoice.notes, 300));
        curY = doc.y + 10;
      } else {
        curY += 4;
      }

      // Financial Calculations
      const totalFee = invoice.totalFeeCents || lead?.feeCents || 0;
      const validPayments = (payments || []).filter(p => !p.voided);
      const totalLeadPaid = validPayments.reduce((sum, p) => sum + (p.amountCents || 0), 0);

      // Payments linked to this invoice
      const invoicePayments = validPayments.filter(p => String(p.invoice) === String(invoice._id));
      const thisInvoicePaid = invoicePayments.length > 0
        ? invoicePayments.reduce((sum, p) => sum + (p.amountCents || 0), 0)
        : (isPaid ? (invoice.paidCents || invoice.amountDueCents) : (invoice.paidCents || 0));

      let priorPaid = invoice.alreadyPaidCents;
      if (priorPaid == null || (priorPaid === 0 && !isFinal && totalLeadPaid > thisInvoicePaid)) {
        priorPaid = Math.max(0, totalLeadPaid - thisInvoicePaid);
      }
      if (isFinal) {
        priorPaid = 0;
      }

      // Financial Summary Box
      const boxY = curY;
      const boxW = 515;
      const boxH = 58;
      doc.roundedRect(40, boxY, boxW, boxH, 6).fillAndStroke('#F7FAFC', '#E2E8F0');

      const colW = boxW / 4;
      let colLabels;
      if (isFinal) {
        colLabels = [
          { label: 'TOTAL PROJECT FEE', val: fmtMoney(totalFee, cur), bold: false, color: '#2D3748' },
          { label: 'TOTAL PAID', val: fmtMoney(totalLeadPaid || totalFee, cur), bold: false, color: '#05CD99' },
          { label: 'AMOUNT DUE NOW', val: fmtMoney(0, cur), bold: true, color: '#05CD99' },
          { label: 'REMAINING BALANCE', val: fmtMoney(0, cur), bold: true, color: '#05CD99' }
        ];
      } else if (isPaid) {
        const rem = Math.max(0, totalFee - (priorPaid + thisInvoicePaid));
        colLabels = [
          { label: 'TOTAL PROJECT FEE', val: fmtMoney(totalFee, cur), bold: false, color: '#2D3748' },
          { label: 'PREVIOUSLY PAID', val: fmtMoney(priorPaid, cur), bold: false, color: '#2D3748' },
          { label: 'AMOUNT PAID', val: fmtMoney(thisInvoicePaid, cur), bold: true, color: '#05CD99' },
          { label: 'REMAINING BALANCE', val: fmtMoney(rem, cur), bold: true, color: rem > 0 ? '#DD6B20' : '#05CD99' }
        ];
      } else {
        const dueNow = Math.max(0, invoice.amountDueCents - thisInvoicePaid);
        const remAfter = Math.max(0, totalFee - (priorPaid + thisInvoicePaid) - dueNow);
        colLabels = [
          { label: 'TOTAL PROJECT FEE', val: fmtMoney(totalFee, cur), bold: false, color: '#2D3748' },
          { label: 'ALREADY PAID', val: fmtMoney(priorPaid + thisInvoicePaid, cur), bold: false, color: '#2D3748' },
          { label: 'AMOUNT DUE NOW', val: fmtMoney(dueNow, cur), bold: true, color: '#4318FF' },
          { label: 'REMAINING BALANCE', val: fmtMoney(remAfter, cur), bold: true, color: remAfter > 0 ? '#E53E3E' : '#05CD99' }
        ];
      }

      colLabels.forEach((c, i) => {
        const cx = 40 + i * colW;
        if (i === 2) {
          // Highlight Due Column
          doc.roundedRect(cx + 2, boxY + 2, colW - 4, boxH - 4, 4).fill('#EDF2F7');
        }
        doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#718096').text(c.label, cx + 8, boxY + 12, { width: colW - 16, align: 'center' });
        doc.fontSize(11).font('Helvetica-Bold').fillColor(c.color).text(c.val, cx + 8, boxY + 28, { width: colW - 16, align: 'center' });
      });

      curY = boxY + boxH + 16;

      // PAID Stamp if fully paid
      if (isPaid && !isVoid) {
        doc.save();
        doc.roundedRect(450, curY - 4, 90, 24, 4).strokeColor('#05CD99').lineWidth(2).stroke();
        doc.fontSize(12).font('Helvetica-Bold').fillColor('#05CD99').text('PAID', 450, curY + 2, { width: 90, align: 'center' });
        doc.restore();
      }

      // Payments Table (if any payments exist or final/receipt invoice)
      if (validPayments.length > 0) {
        doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#2B3674').text('PAYMENT HISTORY & INSTALLMENTS', 40, curY);
        curY += 14;

        // Table Header
        doc.roundedRect(40, curY, 515, 18, 3).fill('#EDF2F7');
        doc.fontSize(7.5).font('Helvetica-Bold').fillColor('#4A5568');
        doc.text('DATE', 48, curY + 5);
        doc.text('METHOD', 140, curY + 5);
        doc.text('REFERENCE / TRANSACTION ID', 250, curY + 5);
        doc.text('AMOUNT', 460, curY + 5, { width: 85, align: 'right' });
        curY += 20;

        validPayments.forEach((p, idx) => {
          if (curY > 700) {
            doc.addPage();
            curY = 40;
          }
          if (idx % 2 === 1) {
            doc.rect(40, curY - 2, 515, 16).fill('#F7FAFC');
          }
          doc.fontSize(8).font('Helvetica').fillColor('#2D3748');
          doc.text(p.date || '', 48, curY);
          doc.text(clean(p.method || 'Direct Payment', 30), 140, curY);
          doc.text(clean(p.reference || p.note || '-', 40), 250, curY);
          doc.font('Helvetica-Bold').text(fmtMoney(p.amountCents, cur), 460, curY, { width: 85, align: 'right' });
          curY += 16;
        });

        // Subtotal row at bottom of table
        if (curY > 700) {
          doc.addPage();
          curY = 40;
        }
        doc.strokeColor('#E2E8F0').lineWidth(0.75).moveTo(40, curY + 2).lineTo(555, curY + 2).stroke();
        curY += 6;
        doc.fontSize(8).font('Helvetica-Bold').fillColor('#4A5568').text('TOTAL PAID TO DATE:', 250, curY, { align: 'right', width: 190 });
        doc.font('Helvetica-Bold').fillColor('#05CD99').text(fmtMoney(totalLeadPaid, cur), 460, curY, { width: 85, align: 'right' });
        curY += 13;
        doc.fontSize(8).font('Helvetica-Bold').fillColor('#4A5568').text('REMAINING BALANCE:', 250, curY, { align: 'right', width: 190 });
        const finalRem = Math.max(0, totalFee - totalLeadPaid);
        doc.font('Helvetica-Bold').fillColor(finalRem > 0 ? '#DD6B20' : '#05CD99').text(fmtMoney(finalRem, cur), 460, curY, { width: 85, align: 'right' });
        curY += 18;
      }

      // "How to Pay" Section (only when not fully paid and not void)
      const pi = settings?.paymentInstructions || {};
      const methods = [];
      if (pi.bank?.enabled && (pi.bank?.bankName || pi.bank?.accountNumber)) {
        methods.push({
          name: 'Bank transfer',
          desc: `Bank: ${pi.bank.bankName} | Account: ${pi.bank.accountName} | No: ${pi.bank.accountNumber}${pi.bank.routingSwift ? ' | SWIFT: ' + pi.bank.routingSwift : ''}`
        });
      }
      if (pi.applePay?.enabled && pi.applePay?.identifier) {
        methods.push({ name: 'Apple Pay', desc: `Send to: ${pi.applePay.identifier}` });
      }
      if (pi.payoneer?.enabled && pi.payoneer?.email) {
        methods.push({ name: 'Payoneer', desc: `Account: ${pi.payoneer.email}` });
      }
      if (pi.paypal?.enabled && pi.paypal?.emailOrLink) {
        methods.push({ name: 'PayPal', desc: `Pay via: ${pi.paypal.emailOrLink}` });
      }
      if (pi.other?.enabled && pi.other?.note) {
        methods.push({ name: 'Other', desc: pi.other.note });
      }

      if (!isPaid && !isVoid && methods.length > 0) {
        if (curY > 640) { doc.addPage(); curY = 40; }
        doc.fontSize(9.5).font('Helvetica-Bold').fillColor('#4318FF').text('HOW TO PAY', 40, curY);
        curY += 12;

        methods.forEach(m => {
          const isChosen = invoice.requestedMethod === m.name;
          doc.fontSize(8.5).font('Helvetica-Bold').fillColor(isChosen ? '#4318FF' : '#2D3748')
            .text(`• ${m.name}${isChosen ? '  (Client chosen method)' : ''}: `, 48, curY, { continued: true })
            .font('Helvetica').fillColor('#4A5568').text(clean(m.desc, 200));
          curY = doc.y + 4;
        });

        curY += 6;
      }

      // Terms & Footer
      const footerText = clean(settings?.invoiceFooter || 'Thank you for your business. Please remit payment by the due date.', 300);
      const bottomY = Math.max(curY + 10, 750);
      doc.strokeColor('#E2E8F0').lineWidth(0.75).moveTo(40, bottomY).lineTo(555, bottomY).stroke();
      doc.fontSize(7.5).font('Helvetica').fillColor('#718096').text(footerText, 40, bottomY + 6, { align: 'center', width: 515 });
      doc.fontSize(7).fillColor('#A0AEC0').text(`${comp.legalName} • ${comp.website || comp.email}`, 40, bottomY + 18, { align: 'center', width: 515 });

      // Page numbers on all pages
      const range = doc.bufferedPageRange();
      for (let i = range.start; i < range.start + range.count; i++) {
        doc.switchToPage(i);
        doc.fontSize(7).fillColor('#A0AEC0').text(`Page ${i + 1} of ${range.count}`, 40, 800, { align: 'right', width: 515 });
      }

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}
