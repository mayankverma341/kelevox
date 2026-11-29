export type OrderFields = { name: string; address: string; area: string; payout: string };

export async function scanOrder(image: File, language: string): Promise<OrderFields> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(image.type) || image.size > 12 * 1024 * 1024) {
    throw new Error('Choose a PNG, JPEG or WebP screenshot under 12 MB.');
  }
  const { createWorker } = await import('tesseract.js');
  const local = language === 'kn-IN' ? 'kan' : language === 'mr-IN' ? 'mar' : 'hin';
  const worker = await createWorker(language === 'en-IN' ? 'eng' : ['eng', local]);
  try {
    const result = await worker.recognize(image);
    const lines = result.data.text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
    function valueOf(pattern: RegExp) {
      for (let index = 0; index < lines.length; index++) {
        const match = lines[index].match(pattern);
        if (match) return match[1]?.trim() || lines[index + 1] || '';
      }
      return '';
    }
    const payout = valueOf(/^(?:payout|earnings|delivery fee)\s*[:\-]?\s*(.*)$/iu).match(/\d+/u)?.[0] ?? '';
    return {
      name: valueOf(/^(?:customer(?: name)?|deliver to|name|ग्राहक(?: का नाम)?)\s*[:\-]?\s*(.*)$/iu).slice(0, 65),
      address: valueOf(/^(?:drop(?: address| location)?|delivery address|address|पता)\s*[:\-]?\s*(.*)$/iu).slice(0, 220),
      area: '',
      payout,
    };
  } finally {
    await worker.terminate();
  }
}
