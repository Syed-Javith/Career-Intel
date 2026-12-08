import { extractText, getDocumentProxy } from 'unpdf';
import { IngestError } from './errors.ts';

/** Fewer visible characters than this means the PDF is probably a scan. */
const MIN_TEXT_CHARS = 200;

/**
 * Reads the text layer of a PDF. No OCR: a scanned resume is rejected with a
 * clear message instead of being half-read. (OCR is a listed next step.)
 */
export async function pdfToText(bytes: Uint8Array): Promise<string> {
  let text: string;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(bytes));
    ({ text } = await extractText(pdf, { mergePages: true }));
  } catch {
    throw new IngestError('This file could not be read as a PDF. Try exporting it again, or paste the text.');
  }
  if (text.replace(/\s/g, '').length < MIN_TEXT_CHARS) {
    throw new IngestError(
      'This PDF has almost no selectable text. It may be a scanned image. Paste the resume text instead.',
    );
  }
  return text;
}
