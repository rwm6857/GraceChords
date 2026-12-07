const HANGUL = /[\u1100-\u11ff\u3130-\u318f\ua960-\ua97f\uac00-\ud7ff]/u

export const HANGUL_FONTS = {
  regular: 'GraceChordsHangul-Regular.ttf',
  bold: 'GraceChordsHangul-Bold.ttf',
}

export function containsHangul(value) {
  return HANGUL.test(JSON.stringify(value) || '')
}

// Both Faces include the Latin supplement so mixed-language output can use
// one PDF font family without changing the chart's text measurement rules.
export function addHangulPdfFonts(doc, regular, bold) {
  doc.addFileToVFS(HANGUL_FONTS.regular, regular)
  doc.addFileToVFS(HANGUL_FONTS.bold, bold)
  doc.addFont(HANGUL_FONTS.regular, 'NotoSans', 'normal')
  doc.addFont(HANGUL_FONTS.regular, 'NotoSans', 'italic')
  doc.addFont(HANGUL_FONTS.bold, 'NotoSans', 'bold')
  doc.addFont(HANGUL_FONTS.bold, 'NotoSans', 'bolditalic')
}
