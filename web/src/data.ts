export type Order = {
  id: string;
  name: string;
  address: string;
  area: string;
  payout: number;
  sample?: boolean;
  point?: Point;
  approximate?: boolean;
  dropLabel?: string;
  customerPhone?: string;
};

export type Point = { lat: number; lng: number };
export type Maneuver = { text: string; point: Point; meters: number };
export type Route = { distanceMeters: number; durationSeconds: number; steps: Maneuver[]; destination?: Point; sample?: boolean; approximate?: boolean };
export type Trip = { endedAt: number; payout: number; sample?: boolean };
export type Language = 'en-IN' | 'hi-IN' | 'hinglish' | 'kn-IN' | 'mr-IN';

export const languages: Record<Language, string> = {
  'en-IN': 'English',
  'hi-IN': 'हिन्दी',
  hinglish: 'Hinglish',
  'kn-IN': 'ಕನ್ನಡ',
  'mr-IN': 'मराठी',
};

export const prompts: Record<Language, string[]> = {
  'en-IN': ['How far is my next drop?', 'What deliveries are pending?', 'How much did I make today?'],
  'hi-IN': ['अगली डिलीवरी कितनी दूर है?', 'कितनी डिलीवरी बाकी हैं?', 'आज कितनी कमाई हुई?'],
  hinglish: ['Next drop kitna door hai?', 'Kitni deliveries baaki hain?', 'Aaj kitna kamaya?'],
  'kn-IN': ['ಮುಂದಿನ ಡೆಲಿವರಿ ಎಷ್ಟು ದೂರ?', 'ಎಷ್ಟು ಡೆಲಿವರಿ ಬಾಕಿ ಇವೆ?', 'ಇಂದು ಎಷ್ಟು ಗಳಿಸಿದೆ?'],
  'mr-IN': ['पुढची डिलिव्हरी किती दूर आहे?', 'किती डिलिव्हरी बाकी आहेत?', 'आज किती कमाई झाली?'],
};

export const demoOrders: Order[] = [
  { id: 'sample-rahul', name: 'Rahul Verma', address: 'Laxmi Nagar Metro Station, Delhi', area: 'Laxmi Nagar', payout: 48, sample: true, point: { lat: 28.6305, lng: 77.2776 } },
  { id: 'sample-aisha', name: 'Aisha Khan', address: 'Nirman Vihar Metro Station, Delhi', area: 'Nirman Vihar', payout: 62, sample: true, point: { lat: 28.6365, lng: 77.2868 } },
  { id: 'sample-aman', name: 'Aman Singh', address: 'Preet Vihar Metro Station, Delhi', area: 'Preet Vihar', payout: 54, sample: true, point: { lat: 28.6411, lng: 77.2953 } },
];

export function readStorage<T>(key: string, fallback: T): T {
  try {
    const value = localStorage.getItem('kelevox.' + key);
    return value ? JSON.parse(value) as T : fallback;
  } catch {
    return fallback;
  }
}

export function writeStorage(key: string, value: unknown) {
  try { localStorage.setItem('kelevox.' + key, JSON.stringify(value)); } catch { /* Storage is optional. */ }
}

export function initialTrips(): Trip[] {
  const now = new Date();
  return Array.from({ length: 14 }, (_, day) =>
    Array.from({ length: 12 + day % 4 }, (_, index) => {
      const date = new Date(now);
      date.setDate(date.getDate() - day);
      date.setHours(7 + index, 0, 0, 0);
      return { endedAt: date.getTime(), payout: 35 + (day * 13 + index * 7) % 45, sample: true };
    }),
  ).flat().filter(trip => trip.endedAt <= now.getTime());
}

export function earningSummary(trips: Trip[], now = new Date(), includeSamples = false) {
  const indiaOffset = 330 * 60 * 1000;
  const day = 24 * 60 * 60 * 1000;
  const midnight = Math.floor((+now + indiaOffset) / day) * day - indiaOffset;
  const yesterday = midnight - day;
  const week = midnight - 6 * day;
  const sum = (start: number, end: number) => {
    const rows = trips.filter(trip => (includeSamples || !trip.sample) && trip.endedAt >= start && trip.endedAt < end);
    return { trips: rows.length, earned_rupees: rows.reduce((value, trip) => value + trip.payout, 0), sample: rows.some(trip => trip.sample) };
  };
  const today = sum(+midnight, +now + 1);
  const yesterdaySoFar = sum(+yesterday, +yesterday + (+now - +midnight) + 1);
  return {
    today,
    yesterday_full_day: sum(+yesterday, +midnight),
    yesterday_until_this_time: yesterdaySoFar,
    today_minus_yesterday_until_this_time_rupees: today.earned_rupees - yesterdaySoFar.earned_rupees,
    last_7_days: sum(+week, +now + 1),
    week: Array.from({ length: 7 }, (_, index) => {
      const start = week + index * day;
      return { day: new Date(start).toLocaleDateString('en-IN', { weekday: 'short', timeZone: 'Asia/Kolkata' }),
        ...sum(start, start + day) };
    }),
  };
}

export function sampleRoute(order: Order): Route {
  const index = Math.max(0, demoOrders.findIndex(item => item.id === order.id));
  return {
    distanceMeters: 2300 + index * 850,
    durationSeconds: 480 + index * 120,
    sample: true,
    steps: [
      { text: 'Continue on Vikas Marg.', point: { lat: 28.6271, lng: 77.2692 }, meters: 650 },
      { text: 'Keep left toward the metro station.', point: { lat: 28.6288, lng: 77.2731 }, meters: 450 },
      { text: 'The drop is ahead on your left.', point: order.point ?? { lat: 28.6305, lng: 77.2776 }, meters: 150 },
    ],
  };
}

export function money(amount: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);
}

export function metresBetween(a: Point, b: Point) {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const term = Math.sin(radians(b.lat - a.lat) / 2) ** 2
    + Math.cos(radians(a.lat)) * Math.cos(radians(b.lat)) * Math.sin(radians(b.lng - a.lng) / 2) ** 2;
  return 12_742_000 * Math.asin(Math.min(1, Math.sqrt(term)));
}

export function locate(): Promise<Point & { accuracy_m: number; age_s: number }> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Location is unavailable in this browser.'));
    navigator.geolocation.getCurrentPosition(
      position => resolve({ lat: position.coords.latitude, lng: position.coords.longitude,
        accuracy_m: Math.round(position.coords.accuracy), age_s: Math.max(0, (Date.now() - position.timestamp) / 1000) }),
      () => reject(new Error('Allow location to get a live route.')),
      { enableHighAccuracy: true, maximumAge: 15_000, timeout: 10_000 },
    );
  });
}

export type Capabilities = { voice: boolean; maps: boolean; weather: boolean };

export async function jsonApi<T>(path: string, body?: unknown, token?: string, options?: { keepalive?: boolean }): Promise<T> {
  const response = await fetch(path, body === undefined ? undefined : {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: JSON.stringify(body),
    ...options,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || result == null) throw Object.assign(
    new Error(result?.message || result?.error || 'Kelevox server returned HTTP ' + response.status + '.'),
    { status: response.status },
  );
  return result as T;
}

export function whatsappLink(phone: string | undefined, message: string) {
  if (!phone || !/^\+?[\d\s().-]+$/u.test(phone)) return undefined;
  let digits = phone.replace(/\D/gu, '');
  if (/^[6-9]\d{9}$/u.test(digits)) digits = '91' + digits;
  else if (!phone.startsWith('+') && !/^91[6-9]\d{9}$/u.test(digits)) return undefined;
  if (!/^[1-9]\d{7,14}$/u.test(digits)) return undefined;
  return 'https://wa.me/' + digits + '?text=' + encodeURIComponent(message);
}
