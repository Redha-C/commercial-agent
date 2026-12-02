import { buildCvFilename, buildTailoredCvPdfDoc } from '../shared/cvPdf';
import type { MasterProfile, Mission, TailoredCv } from '../shared/types';

export function downloadTailoredCvPdf(
  profile: MasterProfile,
  mission: Mission,
  cv: TailoredCv,
  version: number
): void {
  const doc = buildTailoredCvPdfDoc(profile, cv);
  doc.save(buildCvFilename(profile, mission, version));
}
