export type OrderFields = { name: string; phone: string; address: string; area: string; payout: string };

const customerHeading = /^(?:(?:customer|receiver|recipient|consignee)\s+(?:details|info(?:rmation)?|contact)|deliver(?:y)?\s+to|drop[- ]?off(?: details)?|ग्राहक विवरण)(?:\s*[:\-]\s*|\s+|$)(.*)$/iu;
const otherHeading = /^(?:(?:rider|driver|courier|delivery partner|delivery executive|delivery agent|pickup|restaurant|merchant)(?:\s+(?:details|info(?:rmation)?|contact|name|phone|number|address))?|order summary|items|payment details|bill summary|customer note)(?=\s*[:\-]|\s*$)/iu;
const explicitName = /^(?:(?:customer|receiver|recipient|consignee)\s+name|ग्राहक का नाम)(?:\s*[:\-]\s*|\s+|$)(.*)$/iu;
const explicitPhone = /^(?:(?:customer|receiver|recipient|consignee)\s+(?:phone(?: number)?|mobile(?: number)?|number|contact))(?:\s*[:\-]\s*|\s+|$)(.*)$/iu;
const addressLabel = /^(?:(?:customer|receiver|recipient|delivery|drop(?:[- ]?off)?)\s+address|drop location)(?:\s*[:\-]\s*|\s+|$)(.*)$/iu;
const genericName = /^name(?:\s*[:\-]\s*|\s+|$)(.*)$/iu;
const genericAddress = /^(?:address|पता)(?:\s*[:\-]\s*|\s+|$)(.*)$/iu;
const genericPhone = /^(?:(?:phone|mobile)(?: number)?|contact(?: number)?)(?:\s*[:\-]\s*|\s+|$)(.*)$/iu;
const notName = /\b(?:details|you are here|you're here|call|chat|help|order|deliver(?:y|ing)|rider|driver|courier|address|phone|mobile|contact|restaurant|location|gate|road|street|sector|residency|apartment|house|pickup|payment|payout)\b|^(?:customer|recipient|receiver|name)$/iu;
const mobile = /(?:^|[^\d+])((?:\+\s*91[\s.-]*)?[6-9]\d{4}[\s.-]*\d{5})(?!\d)/gu;
const addressPart = /\b(?:flat|block|house|plot|sector|road|street|lane|residency|apartments?|building|colony|nagar|vihar|complex|near|avenue|floor|tower|wing|unit)\b|\b\d{6}\b|^[\p{L}]{1,3}[- ]\d/iu;
const addressBoundary = /^(?:(?:customer|receiver|recipient|consignee|rider|driver|courier|delivery partner|delivery executive|pickup|restaurant|merchant|payment|payout|earnings|delivery fee|order|items?|total|subtotal|quantity|qty|phone|mobile|contact|name|note|instructions?|landmark)\b|(?:call|chat|help|navigate|directions|track order|view map|you are here|mark delivered|delivered|delivering|cancel|cash on delivery|paid)(?:\s*[.:–-]|\s*$))/iu;
const completePin = /(?:^|[^\d])[1-8]\d{2}[\s-]?\d{3}\s*[,.]?$/u;

function customerName(raw = ''): string {
  const name = raw.replace(/^[^\p{L}]+/u, '').replace(/\s+(?:apartment|house)$/iu, '').trim();
  return /^\p{L}[\p{L}\p{M}'\-]*(?:\s+\p{L}[\p{L}\p{M}'\-]*){0,3}$/u.test(name) && !notName.test(name) ? name : '';
}

export function parseOrderText(text: string): OrderFields {
  const lines = text.split(/\r?\n/u).map(line => line
    .replace(/^[^\p{L}\d+]+/u, '').trim()
    .replace(/^(?:\d{1,2}[.)\]]?|\p{L})\s+(?=(?:customer|receiver|recipient|rider|driver|delivery partner|order summary)\b)/iu, ''))
    .filter(Boolean);
  const detailLines: string[] = [];
  let inCustomerSection = false;
  for (const line of lines) {
    const heading = line.match(customerHeading) ?? line.match(/^customer\s*:\s*(.+)$/iu);
    if (heading) {
      inCustomerSection = true;
      if (heading[1]) detailLines.push(heading[1]);
    } else if (otherHeading.test(line) || /^(?:order summary|customer note)\b/iu.test(line)) {
      inCustomerSection = false;
    } else if (inCustomerSection) {
      detailLines.push(line);
    }
  }
  function valueOf(rows: string[], pattern: RegExp) {
    const index = rows.findIndex(line => pattern.test(line));
    if (index < 0) return '';
    const following = rows[index + 1] ?? '';
    return rows[index].match(pattern)?.[1]?.trim()
      || (customerHeading.test(following) || otherHeading.test(following) ? '' : following);
  }
  const compactName = valueOf(lines, /^customer\s*:\s*(.+)$/iu);
  const name = customerName(valueOf(lines, explicitName)) || customerName(valueOf(detailLines, genericName))
    || detailLines.slice(0, 2).map(customerName).find(Boolean) || customerName(compactName);
  const phoneEvidence = valueOf(lines.filter(line => !customerHeading.test(line)), explicitPhone)
    || valueOf(detailLines, genericPhone) || detailLines.join('\n');
  const numbers = [...new Set([...phoneEvidence.matchAll(mobile)].map(match => match[1].replace(/[^\d+]/gu, '')))];
  const phone = numbers.length === 1 ? numbers[0] : '';
  const payout = valueOf(lines, /^(?:payout|earnings|delivery fee)\s*[:\-]?\s*(.*)$/iu).match(/\d+/u)?.[0] ?? '';
  function readAddress(rows: string[], label?: RegExp) {
    const start = rows.findIndex(line => label ? label.test(line)
      : addressPart.test(line) && (!name || customerName(line) !== name) && !addressBoundary.test(line));
    if (start < 0) return '';
    const inline = label ? rows[start].match(label)?.[1]?.trim() : rows[start];
    const parts = inline ? [inline] : [];
    // A labeled drop can contain standalone building, neighborhood, and city lines.
    // Keep adjacent lines until another field or the PIN instead of requiring an address keyword on every line.
    for (const line of rows.slice(start + 1, start + 9)) {
      if (completePin.test(parts.at(-1) ?? '') || customerHeading.test(line) || otherHeading.test(line) ||
          addressLabel.test(line) || genericAddress.test(line) || addressBoundary.test(line) ||
          (name && customerName(line) === name) ||
          /^(?:\+\s*)?(?:91[\s.-]*)?[6-9]\d{4}[\s.-]*\d{5}$/u.test(line) ||
          !/^[\p{L}\p{N}][\p{L}\p{M}\p{N}\s,.'’/#()-]*$/u.test(line)) break;
      parts.push(line);
    }
    return parts.map(line => line.replace(/^[A-Z]\s+(?=[A-Z]{1,3}-\d|\d)/u, '')
      .replace(/,\s*$/u, '')).join(', ');
  }
  const address = readAddress(lines, addressLabel) || readAddress(detailLines, genericAddress) || readAddress(detailLines);
  return { name: name.slice(0, 65), phone, address: address.slice(0, 220), area: '', payout };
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
