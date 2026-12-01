import type { DiscoveredProspect } from './ai.ts';

interface PhotonFeature {
  properties?: {
    osm_type?: string;
    osm_id?: number;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    street?: string;
    housenumber?: string;
    district?: string;
    city?: string;
    state?: string;
    country?: string;
    countrycode?: string;
  };
}

interface OsmElementResponse {
  elements?: Array<{
    type?: string;
    id?: number;
    tags?: Record<string, string>;
  }>;
}

const SKIP_OSM_KEYS = new Set([
  'boundary',
  'place',
  'highway',
  'railway',
  'waterway',
  'natural',
  'landuse',
]);

const BUSINESS_VALUE_LABELS: Record<string, string> = {
  dentist: 'Стоматологія',
  clinic: 'Клініка / Медцентр',
  doctors: 'Медичний кабінет',
  pharmacy: 'Аптека',
  florist: 'Квітковий магазин',
  beauty: 'Салон краси',
  hairdresser: 'Перукарня / Барбершоп',
  cafe: 'Кав’ярня',
  restaurant: 'Ресторан',
  fast_food: 'Заклад швидкого харчування',
  car_repair: 'СТО / Автосервіс',
  car_wash: 'Автомийка',
  furniture: 'Меблі',
  clothes: 'Магазин одягу',
  electronics: 'Електроніка та сервіс',
  mobile_phone: 'Мобільні телефони та ремонт',
  supermarket: 'Супермаркет / Магазин',
  convenience: 'Магазин',
  bakery: 'Пекарня',
  fitness_centre: 'Фітнес-клуб',
  veterinary: 'Ветеринарна клініка',
  lawyer: 'Юридичні послуги',
  accountant: 'Бухгалтерські послуги',
  real_estate: 'Агентство нерухомості',
  travel_agency: 'Турагенція',
};

function cleanTag(tags: Record<string, string>, keys: string[]): string {
  for (const k of keys) {
    const val = tags[k]?.trim();
    if (val) return val.slice(0, 160);
  }
  return '';
}

function buildSocialFromTags(tags: Record<string, string>): string {
  const parts: string[] = [];
  const tg = cleanTag(tags, ['contact:telegram', 'telegram']);
  const ig = cleanTag(tags, ['contact:instagram', 'instagram']);
  const fb = cleanTag(tags, ['contact:facebook', 'facebook']);
  const email = cleanTag(tags, ['contact:email', 'email']);

  for (const raw of [tg, ig, email, fb]) {
    if (raw && !parts.some((p) => p.toLowerCase() === raw.toLowerCase())) {
      parts.push(raw);
    }
  }
  return parts.slice(0, 2).join(' · ');
}

function normalizeOsmType(shortType?: string): 'node' | 'way' | 'relation' | null {
  const t = (shortType || '').toUpperCase();
  if (t === 'N') return 'node';
  if (t === 'W') return 'way';
  if (t === 'R') return 'relation';
  return null;
}

async function fetchOsmTags(
  osmType: 'node' | 'way' | 'relation',
  osmId: number
): Promise<Record<string, string>> {
  try {
    const res = await fetch(
      `https://api.openstreetmap.org/api/0.6/${osmType}/${osmId}.json`,
      {
        headers: { 'User-Agent': 'nexora-digital-lab/1.0' },
        signal: AbortSignal.timeout(3500),
      }
    );
    if (!res.ok) return {};
    const data = (await res.json()) as OsmElementResponse;
    return data.elements?.[0]?.tags || {};
  } catch {
    return {};
  }
}

export async function searchOpenStreetMapBusinesses(input: {
  query: string;
  region: string;
}): Promise<{
  prospects: DiscoveredProspect[];
  sources: Array<{ title: string; uri: string }>;
}> {
  const cleanQuery = input.query.trim();
  const cleanRegion = input.region.trim() || 'Україна';
  if (!cleanQuery) {
    return { prospects: [], sources: [] };
  }

  // Extract first meaningful search phrase so comma-separated queries still work in Photon
  const primaryTerm =
    cleanQuery
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .find(Boolean) || cleanQuery;

  const q = `${primaryTerm} ${cleanRegion}`.trim();
  const url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=10`;

  let features: PhotonFeature[] = [];
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'nexora-digital-lab/1.0' },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return { prospects: [], sources: [] };
    const data = (await res.json()) as { features?: PhotonFeature[] };
    features = Array.isArray(data.features) ? data.features : [];
  } catch {
    return { prospects: [], sources: [] };
  }

  const businessFeatures = features
    .filter((f) => {
      const p = f.properties;
      if (!p?.name || !p.osm_id || !p.osm_type) return false;
      if (p.osm_key && SKIP_OSM_KEYS.has(p.osm_key)) return false;
      return true;
    })
    .slice(0, 8);

  if (businessFeatures.length === 0) {
    return { prospects: [], sources: [] };
  }

  const enriched = await Promise.all(
    businessFeatures.map(async (f) => {
      const p = f.properties!;
      const osmType = normalizeOsmType(p.osm_type);
      const tags =
        osmType && p.osm_id ? await fetchOsmTags(osmType, p.osm_id) : ({} as Record<string, string>);
      return { p, osmType, tags };
    })
  );

  const prospects: DiscoveredProspect[] = [];
  const sources: Array<{ title: string; uri: string }> = [];
  const seenNames = new Set<string>();

  for (const { p, osmType, tags } of enriched) {
    const name = (tags['name:uk'] || tags.name || p.name || '').trim();
    if (!name) continue;
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);

    const phone = cleanTag(tags, ['contact:phone', 'phone', 'contact:mobile', 'mobile']);
    const messengerOrSocial = buildSocialFromTags(tags);
    const website = cleanTag(tags, ['contact:website', 'website', 'url']);
    const street = (tags['addr:street'] || p.street || '').trim();
    const house = (tags['addr:housenumber'] || p.housenumber || '').trim();
    const cityName = (tags['addr:city'] || p.city || cleanRegion).trim();
    const address = [street && house ? `${street}, ${house}` : street || house, cityName]
      .filter(Boolean)
      .join(', ');

    const osmUrl =
      osmType && p.osm_id ? `https://www.openstreetmap.org/${osmType}/${p.osm_id}` : '';
    if (osmUrl) {
      sources.push({ title: `${name} (OpenStreetMap)`, uri: osmUrl });
    }

    const valueKey = (p.osm_value || '').toLowerCase();
    const categoryLabel =
      BUSINESS_VALUE_LABELS[valueKey] || (p.osm_value ? p.osm_value : primaryTerm);

    const contactParts = [phone, messengerOrSocial, website].filter(Boolean);
    const contactInfo =
      contactParts.length > 0
        ? contactParts.join(' · ')
        : address
          ? `${address} (OpenStreetMap)`
          : osmUrl || 'Потребує уточнення через пошук';

    const openingHours = cleanTag(tags, ['opening_hours']);
    const hasDigitalPresence = Boolean(website || messengerOrSocial);
    const detectedNeeds = hasDigitalPresence
      ? `Автоматизація прийому заявок, онлайн-запис у Telegram та CRM-облік звернень${openingHours ? ` (графік: ${openingHours})` : ''}`
      : 'Відсутній вебсайт або месенджер-бот у відкритому реєстрі — високий потенціал запуску сайту під ключ або Telegram-бота для запису';

    const recommendedService = !website
      ? 'Створення сайту + Telegram-бот для заявок'
      : 'Telegram-боти для бізнесу / Автоматизація CRM';

    prospects.push({
      companyName: name,
      category: categoryLabel,
      contactInfo,
      phone: phone || undefined,
      messengerOrSocial: messengerOrSocial || undefined,
      website: website || undefined,
      address: address || undefined,
      publicSummary: `${categoryLabel}${address ? ` (${address})` : ''}. Підтверджено в публічному реєстрі OpenStreetMap.`,
      detectedNeeds,
      recommendedService,
      matchedKeywords: [primaryTerm],
      estimatedAmountUah: !website ? 22000 : 16000,
      priority: phone || !website ? 'Високий' : 'Середній',
    });
  }

  return { prospects, sources };
}
