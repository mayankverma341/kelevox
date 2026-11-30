export type OrderFields = { name: string; address: string; area: string; payout: string };

const customerHeading = /^customer details\b\s*[:\-]?\s*(.*)$/iu;
const explicitName = /^(?:customer name|deliver to|name|ग्राहक(?: का नाम)?)\s*(?:[:\-]\s*|\s+|$)(.*)$/iu;
const addressLabel = /^(?:drop address|drop location|delivery address|address|पता)\s*(?:[:\-]\s*|\s+|$)(.*)$/iu;
const notName = /^(?:customer(?: details)?|(?:you are|you're) here|call|chat|help|apartment|house|order summary|delivering)$/iu;

function customerName(raw = ''): string {
  const name = raw.replace(/^[^\p{L}]+/u, '').replace(/\s+(?:apartment|house)$/iu, '').trim();
  return /^\p{L}[\p{L}\p{M}'\-]*(?:\s+\p{L}[\p{L}\p{M}'\-]*){0,3}$/u.test(name) && !notName.test(name) ? name : '';
}

export function parseOrderText(text: string): OrderFields {
  const lines = text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  const detailIndex = lines.findIndex(line => customerHeading.test(line.replace(/^[^\p{L}]+/u, '')));
  const detailLines = detailIndex >= 0 ? lines.slice(detailIndex + 1, detailIndex + 7) : [];
  function valueOf(pattern: RegExp) {
    for (let index = 0; index < lines.length; index++) {
      const match = lines[index].match(pattern);
      if (match) return match[1]?.trim() || lines[index + 1] || '';
    }
    return '';
  }
  const detailName = detailIndex < 0 ? '' : customerName(lines[detailIndex].replace(/^[^\p{L}]+/u, '').match(customerHeading)?.[1]);
  const genericName = valueOf(/^customer\b\s*[:\-]?\s*(?!(?:details|name|note|address|phone|contact)\b)(.*)$/iu);
  const name = detailName || detailLines.slice(0, 2).map(customerName).find(Boolean)
    || customerName(valueOf(explicitName)) || customerName(genericName);
  const detailAddress = detailLines
    .map(line => line.replace(/^[^\p{L}\d]+/u, '').replace(/,\s*$/u, ''))
    .filter(line => /^(?:[\p{L}]{1,3}-\d|flat\b|house\b|plot\b|sector\b)|\b\d{6}\b/iu.test(line))
    .join(', ');
  const payout = valueOf(/^(?:payout|earnings|delivery fee)\s*[:\-]?\s*(.*)$/iu).match(/\d+/u)?.[0] ?? '';
  return { name: name.slice(0, 65), address: (valueOf(addressLabel) || detailAddress).slice(0, 220), area: '', payout };
}

export async function scanOrder(image: File, language: string): Promise<OrderFields> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.type) || image.size > 12 * 1024 * 1024) {
    throw new Error('Choose a PNG, JPEG or WebP screenshot under 12 MB.');
  }
  const { createWorker } = await import('tesseract.js');
  const local = language === 'kn-IN' ? 'kan' : language === 'mr-IN' ? 'mar' : 'hin';
  const worker = await createWorker(language === 'en-IN' ? 'eng' : ['eng', local]);
  try {
    const result = await worker.recognize(image);
    return parseOrderText(result.data.text);
  } finally {
    await worker.terminate();
  }
}
