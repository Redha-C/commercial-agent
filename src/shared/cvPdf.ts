import { jsPDF } from 'jspdf';
import type { MasterProfile, Mission, TailoredCv } from './types.ts';

export function buildCvFilename(profile: MasterProfile, mission: Mission, version: number): string {
  const slug = mission.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40);
  const nameSlug = profile.fullName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${nameSlug || 'candidate'}-cv-${slug || 'mission'}-v${version}.pdf`;
}

export function buildTailoredCvPdfDoc(
  profile: MasterProfile,
  cv: TailoredCv
): jsPDF {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 44;
  const maxWidth = pageWidth - margin * 2;
  let y = 46;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageHeight - 44) {
      doc.addPage();
      y = 46;
    }
  };

  const drawSectionHeading = (title: string) => {
    ensureSpace(32);
    y += 10;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(29, 78, 216);
    doc.text(title.toUpperCase(), margin, y);
    y += 5;
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.75);
    doc.line(margin, y, pageWidth - margin, y);
    y += 14;
  };

  // Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(19);
  doc.setTextColor(15, 23, 42);
  doc.text(profile.fullName, margin, y);
  y += 18;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(29, 78, 216);
  const headlineLines = doc.splitTextToSize(cv.headline, maxWidth);
  doc.text(headlineLines, margin, y);
  y += headlineLines.length * 14 + 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(71, 85, 105);
  const contactLine = [profile.location, profile.email, profile.phone, profile.languages]
    .filter(Boolean)
    .join('  |  ');
  const contactLines = doc.splitTextToSize(contactLine, maxWidth);
  doc.text(contactLines, margin, y);
  y += contactLines.length * 12 + 3;

  const termsLine = [cv.availabilityLine, cv.tjmFraming].filter(Boolean).join('  |  ');
  if (termsLine) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9);
    doc.setTextColor(15, 23, 42);
    doc.text(termsLine, margin, y);
    y += 12;
  }

  // Executive Summary
  drawSectionHeading('Executive Summary');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  const summaryLines = doc.splitTextToSize(cv.summary, maxWidth);
  ensureSpace(summaryLines.length * 13.5);
  doc.text(summaryLines, margin, y);
  y += summaryLines.length * 13.5 + 4;

  // Core Technical Stack
  drawSectionHeading('Technical Stack');
  for (const group of cv.skillGroups) {
    const lineText = `${group.category}: ${group.items.join(', ')}`;
    const wrapped = doc.splitTextToSize(lineText, maxWidth);
    ensureSpace(wrapped.length * 13 + 4);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    const label = `${group.category}: `;
    const labelWidth = doc.getTextWidth(label);
    if (wrapped.length === 1 && labelWidth < maxWidth * 0.55) {
      doc.text(label, margin, y);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      doc.text(group.items.join(', '), margin + labelWidth, y);
      y += 14;
    } else {
      doc.text(label, margin, y);
      y += 12;
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      const itemLines = doc.splitTextToSize(group.items.join(', '), maxWidth);
      doc.text(itemLines, margin, y);
      y += itemLines.length * 12.5 + 4;
    }
  }

  // Selected Data Engineering Missions
  drawSectionHeading('Selected Data Engineering Missions');
  for (const exp of cv.experiences) {
    ensureSpace(58);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(exp.role, margin, y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(100, 116, 139);
    const rightMeta = `${exp.period}  |  ${exp.location}`;
    doc.text(rightMeta, pageWidth - margin, y, { align: 'right' });
    y += 13;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(71, 85, 105);
    doc.text(exp.client, margin, y);
    y += 12;

    if (exp.stack?.length) {
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(8.5);
      doc.setTextColor(100, 116, 139);
      const stackText = doc.splitTextToSize(`Stack: ${exp.stack.join(' · ')}`, maxWidth);
      doc.text(stackText, margin, y);
      y += stackText.length * 11 + 3;
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    for (const bullet of exp.bullets) {
      const bulletLines = doc.splitTextToSize(`•  ${bullet}`, maxWidth - 8);
      ensureSpace(bulletLines.length * 12.5 + 4);
      doc.text(bulletLines, margin + 6, y);
      y += bulletLines.length * 12.5 + 3;
    }
    y += 6;
  }

  // Certifications & Education
  if (cv.certifications?.length) {
    drawSectionHeading('Certifications');
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    for (const cert of cv.certifications) {
      ensureSpace(15);
      doc.text(`•  ${cert}`, margin + 6, y);
      y += 13.5;
    }
  }

  if (cv.education) {
    drawSectionHeading('Education');
    ensureSpace(18);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    const eduLines = doc.splitTextToSize(cv.education, maxWidth);
    doc.text(eduLines, margin, y);
  }

  return doc;
}
