/**
 * Phonetic pre-processing for Vietnamese mechanical engineering terminology & formulas.
 * Turns LaTeX, technical abbreviations, and symbols into natural sounding Vietnamese prose.
 */
export function sanitizeMechanicalText(raw: string): string {
  if (!raw) return "";

  let text = raw;

  // 1. Remove Markdown formatting
  text = text.replace(/[*_#`~[\]]/g, " ");

  // 2. Technical engineering abbreviations (Unicode word boundaries so accented Vietnamese words stay safe)
  text = text.replace(/(?<![\p{L}\p{N}_])EDM(?![\p{L}\p{N}_])/giu, "E-D-M");
  text = text.replace(/(?<![\p{L}\p{N}_])LBM(?![\p{L}\p{N}_])/giu, "L-B-M");
  text = text.replace(/(?<![\p{L}\p{N}_])ECM(?![\p{L}\p{N}_])/giu, "E-C-M");
  text = text.replace(/(?<![\p{L}\p{N}_])USM(?![\p{L}\p{N}_])/giu, "U-S-M");
  text = text.replace(/(?<![\p{L}\p{N}_])AJM(?![\p{L}\p{N}_])/giu, "A-J-M");
  text = text.replace(/(?<![\p{L}\p{N}_])AWJ(?![\p{L}\p{N}_])/giu, "A-W-J");
  text = text.replace(/(?<![\p{L}\p{N}_])TIG(?![\p{L}\p{N}_])/giu, "Tíc");
  text = text.replace(/(?<![\p{L}\p{N}_])MIG(?![\p{L}\p{N}_])/giu, "Míc");
  text = text.replace(/(?<![\p{L}\p{N}_])MAG(?![\p{L}\p{N}_])/giu, "Mác");
  text = text.replace(/(?<![\p{L}\p{N}_])SMAW(?![\p{L}\p{N}_])/giu, "hồ quang tay S-M-A-W");
  text = text.replace(/(?<![\p{L}\p{N}_])JIT(?![\p{L}\p{N}_])/giu, "J-I-T");
  text = text.replace(/(?<![\p{L}\p{N}_])TPS(?![\p{L}\p{N}_])/giu, "T-P-S");
  text = text.replace(/(?<![\p{L}\p{N}_])OEE(?![\p{L}\p{N}_])/giu, "O-E-E");

  // 3. Lean / Industrial terms pronunciation
  text = text.replace(/(?<![\p{L}\p{N}_])Takt time(?![\p{L}\p{N}_])/giu, "Tác time");
  text = text.replace(/(?<![\p{L}\p{N}_])Lead time(?![\p{L}\p{N}_])/giu, "Lít time");
  text = text.replace(/(?<![\p{L}\p{N}_])Cycle time(?![\p{L}\p{N}_])/giu, "Xai-cồ time");
  text = text.replace(/(?<![\p{L}\p{N}_])Poka-yoke(?![\p{L}\p{N}_])/giu, "Pô-ka yô-kê");
  text = text.replace(/(?<![\p{L}\p{N}_])Jidoka(?![\p{L}\p{N}_])/giu, "Ji-đô-ka");
  text = text.replace(/(?<![\p{L}\p{N}_])Kanban(?![\p{L}\p{N}_])/giu, "Can-ban");
  text = text.replace(/(?<![\p{L}\p{N}_])Kaizen(?![\p{L}\p{N}_])/giu, "Cai-zen");
  text = text.replace(/(?<![\p{L}\p{N}_])Andon(?![\p{L}\p{N}_])/giu, "An-đon");
  text = text.replace(/(?<![\p{L}\p{N}_])Muda(?![\p{L}\p{N}_])/giu, "Mu-đa");

  // 4. Tolerances & surface finish symbols (case-sensitive + Unicode boundaries so "tạo ra", "kiểm tra" are preserved)
  text = text.replace(/(?<![\p{L}\p{N}_])\\?\$?Ra\\?\$?(?![\p{L}\p{N}_])/gu, "R a");
  text = text.replace(/(?<![\p{L}\p{N}_])\\?\$?Rz\\?\$?(?![\p{L}\p{N}_])/gu, "R z");
  text = text.replace(/(?<![\p{L}\p{N}_])\\?\$?ES\\?\$?(?![\p{L}\p{N}_])/gu, "E S");
  text = text.replace(/(?<![\p{L}\p{N}_])\\?\$?EI\\?\$?(?![\p{L}\p{N}_])/gu, "E I");
  text = text.replace(/(?<![\p{L}\p{N}_])\\?\$?es\\?\$?(?![\p{L}\p{N}_])/gu, "e s nhỏ");
  text = text.replace(/(?<![\p{L}\p{N}_])\\?\$?ei\\?\$?(?![\p{L}\p{N}_])/gu, "e i nhỏ");
  text = text.replace(/\$?\\(?:Phi|phi)\$?|[Φφ]|(?<![\p{L}\p{N}_])\\?\$?[Pp]hi\\?\$?(?![\p{L}\p{N}_])/gu, "phi ");

  // 5. Units & Dimensions
  text = text.replace(/(\d+)\s*(?:mm|mi-li-mét)(?![\p{L}\p{N}_])/giu, "$1 mi-li-mét");
  text = text.replace(/(\d+)\s*(?:µm|um|micromet)(?![\p{L}\p{N}_])/giu, "$1 mi-crô-mét");
  text = text.replace(/(\d+)\s*m\/phút(?![\p{L}\p{N}_])/giu, "$1 mét trên phút");
  text = text.replace(/(\d+)\s*mm\/vòng(?![\p{L}\p{N}_])/giu, "$1 mi-li-mét trên vòng");
  text = text.replace(/(\d+)\s*vòng\/phút(?![\p{L}\p{N}_])/giu, "$1 vòng trên phút");
  text = text.replace(/(\d+)\s*(?:°C|ºC|do C)(?![\p{L}\p{N}_])/giu, "$1 độ C");
  text = text.replace(/(\d+)\s*(?:°|º)/gu, "$1 độ");
  text = text.replace(/(\d+)\s*-\s*(\d+)\s*độ(?![\p{L}\p{N}_])/giu, "từ $1 đến $2 độ");

  // 6. Chemical formulas
  text = text.replace(/(?<![\p{L}\p{N}_])O2(?![\p{L}\p{N}_])/giu, "Ô-xi");
  text = text.replace(/(?<![\p{L}\p{N}_])C2H2(?![\p{L}\p{N}_])/giu, "A-xê-ti-len");
  text = text.replace(/(?<![\p{L}\p{N}_])CO2(?![\p{L}\p{N}_])/giu, "C-O-2");

  // 7. Accuracy grades
  text = text.replace(/(?<![\p{L}\p{N}_])IT([0-9]{1,2})(?![\p{L}\p{N}_])/giu, "cấp chính xác I-T $1");

  // 7b. Machine design symbols, Greek letters, formulas & units (Cơ sở thiết kế máy 2)
  text = text.replace(/ψ\s*max|ψmax/giu, "pờ-xi mắc");
  text = text.replace(/ψ\s*0|ψ0|ψo/giu, "pờ-xi không");
  text = text.replace(/ψ/gu, "pờ-xi");
  text = text.replace(/α1/gu, "an-pha 1");
  text = text.replace(/α2/gu, "an-pha 2");
  text = text.replace(/α/gu, "an-pha");
  text = text.replace(/β1/gu, "bê-ta 1");
  text = text.replace(/β2/gu, "bê-ta 2");
  text = text.replace(/β/gu, "bê-ta");
  text = text.replace(/γ/gu, "gam-ma");
  text = text.replace(/Δ/gu, "đen-ta ");
  text = text.replace(/ε/gu, "ép-xi-lon");
  text = text.replace(/η/gu, "ê-ta");
  text = text.replace(/μ/gu, "muy");
  text = text.replace(/π/gu, "pi");
  text = text.replace(/(?<![\p{L}\p{N}_])Zmin(?![\p{L}\p{N}_])/giu, "Zét min");
  text = text.replace(/(?<![\p{L}\p{N}_])Zmax(?![\p{L}\p{N}_])/giu, "Zét mắc");
  text = text.replace(/e\s*\^\s*\(?\s*f\s*(?:an-pha|α)\s*\)?/giu, "e mũ ép an-pha");
  text = text.replace(/(?<![\p{L}\p{N}_])qm(?![\p{L}\p{N}_])/gu, "quy mờ");
  text = text.replace(/²/gu, " bình phương");
  text = text.replace(/³/gu, " lập phương");
  text = text.replace(/·/gu, " nhân ");
  text = text.replace(/≥/gu, " lớn hơn hoặc bằng ");
  text = text.replace(/≤/gu, " nhỏ hơn hoặc bằng ");
  text = text.replace(/≈/gu, " xấp xỉ ");
  text = text.replace(/≠/gu, " khác ");
  text = text.replace(/×/gu, " nhân ");
  text = text.replace(/(\d+)\s*v\/p(?![\p{L}\p{N}_])/giu, "$1 vòng trên phút");
  text = text.replace(/(\d+)\s*m\/s(?![\p{L}\p{N}_])/giu, "$1 mét trên giây");
  text = text.replace(/(\d+)\s*kW(?![\p{L}\p{N}_])/giu, "$1 ki-lô-oát");
  text = text.replace(/(\d+)\s*Nmm(?![\p{L}\p{N}_])/giu, "$1 niu-tơn mi-li-mét");

  // 8. Clean leftover LaTeX and extra whitespace
  text = text.replace(/[{}\\$]/g, " ");
  text = text.replace(/\s+/g, " ").trim();

  return text;
}
