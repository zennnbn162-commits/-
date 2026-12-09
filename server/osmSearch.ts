import type { DiscoveredProspect } from './ai.ts';
import { httpRequest } from './httpClient.ts';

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

interface ExtractedWebsiteContacts {
  phone?: string;
  email?: string;
  telegram?: string;
  instagram?: string;
  facebook?: string;
}

async function extractPublicWebsiteContacts(rawWebsite: string): Promise<ExtractedWebsiteContacts> {
  const cleanUrl = rawWebsite.trim();
  if (!/^https?:\/\//i.test(cleanUrl)) return {};
  try {
    const res = await httpRequest(cleanUrl, {
      headers: {
        'User-Agent': 'NEXORA-ContactEnricher/1.0',
        Accept: 'text/html',
      },
      httpsOnly: false,
      maxRedirects: 2,
      timeoutMs: 3200,
      operation: 'osm.website_enrich',
    });
    if (!res.ok) return {};
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    if (contentType && !contentType.includes('text/html') && !contentType.includes('xhtml')) {
      return {};
    }

    const rawHtml = (await res.text()).slice(0, 220_000);
    // Strip scripts, styles, and SVGs so CSS @layer or JSON-LD @context / SVG coordinates are never matched
    const visibleHtml = rawHtml
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
      .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ');

    const telHrefMatch = visibleHtml.match(/href=["']tel:([^"']+)["']/i);
    const visibleText = visibleHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
    const uaPhoneMatch = visibleText.match(/(?:\+?38[\s().-]*)?0(?:39|50|63|66|67|68|73|91|92|93|94|95|96|97|98|99)[\s().-]*\d{3}[\s().-]*\d{2}[\s().-]*\d{2}/);
    const phoneCandidate = (telHrefMatch?.[1] || uaPhoneMatch?.[0] || '').trim();
    const phoneDigits = phoneCandidate.replace(/[^\d]/g, '');
    const phone =
      phoneDigits.length >= 10 && phoneDigits.length <= 13 ? phoneCandidate.slice(0, 24) : undefined;

    const mailtoMatch = visibleHtml.match(/href=["']mailto:([^"'?#\s]+)["']/i);
    const textEmailMatch = visibleText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    const rawEmail = (mailtoMatch?.[1] || textEmailMatch?.[0] || '').trim();
    const email =
      rawEmail &&
      !/\.(?:png|jpg|jpeg|webp|svg|gif|css|js)$/i.test(rawEmail) &&
      !rawEmail.toLowerCase().includes('example.')
        ? rawEmail.slice(0, 120)
        : undefined;

    const tgMatch = visibleHtml.match(/https?:\/\/(?:t\.me|telegram\.me)\/([a-zA-Z0-9_]{4,40})/i);
    const telegram =
      tgMatch?.[1] && !['share', 'joinchat', 's'].includes(tgMatch[1].toLowerCase())
        ? `https://t.me/${tgMatch[1]}`
        : undefined;

    const igMatch = visibleHtml.match(/https?:\/\/(?:www\.)?instagram\.com\/([a-zA-Z0-9_.]{2,40})/i);
    const instagram =
      igMatch?.[1] && !['p', 'reel', 'explore', 'accounts'].includes(igMatch[1].toLowerCase())
        ? `https://instagram.com/${igMatch[1]}`
        : undefined;

    const fbMatch = visibleHtml.match(/https?:\/\/(?:www\.)?facebook\.com\/([a-zA-Z0-9_.]{2,60})/i);
    const facebook =
      fbMatch?.[1] && !['sharer', 'share.php', 'tr'].includes(fbMatch[1].toLowerCase())
        ? `https://facebook.com/${fbMatch[1]}`
        : undefined;

    return { phone, email, telegram, instagram, facebook };
  } catch {
    return {};
  }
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
    const res = await httpRequest(
      `https://api.openstreetmap.org/api/0.6/${osmType}/${osmId}.json`,
      {
        headers: { 'User-Agent': 'nexora-digital-lab/1.0' },
        timeoutMs: 3500,
        allowedHosts: ['api.openstreetmap.org'],
        operation: 'osm.tags',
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
    const res = await httpRequest(url, {
      headers: { 'User-Agent': 'nexora-digital-lab/1.0' },
      timeoutMs: 6000,
      allowedHosts: ['photon.komoot.io'],
      operation: 'osm.photon',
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
      const website = cleanTag(tags, ['contact:website', 'website', 'url']);
      const tagPhone = cleanTag(tags, ['contact:phone', 'phone', 'contact:mobile', 'mobile']);
      const tagSocial = buildSocialFromTags(tags);
      const webContacts =
        website && (!tagPhone || !tagSocial) ? await extractPublicWebsiteContacts(website) : {};
      return { p, osmType, tags, website, tagPhone, tagSocial, webContacts };
    })
  );

  const prospects: DiscoveredProspect[] = [];
  const sources: Array<{ title: string; uri: string }> = [];
  const seenNames = new Set<string>();

  for (const { p, osmType, tags, website, tagPhone, tagSocial, webContacts } of enriched) {
    const name = (tags['name:uk'] || tags.name || p.name || '').trim();
    if (!name) continue;
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);

    const phone = tagPhone || webContacts.phone || '';
    const socialParts = [
      tagSocial,
      webContacts.telegram,
      webContacts.instagram,
      webContacts.email,
      webContacts.facebook,
    ].filter((v): v is string => Boolean(v));
    const uniqueSocials: string[] = [];
    for (const s of socialParts) {
      if (!uniqueSocials.some((u) => u.toLowerCase() === s.toLowerCase())) {
        uniqueSocials.push(s);
      }
    }
    const messengerOrSocial = uniqueSocials.slice(0, 2).join(' · ');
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
      priority: phone || messengerOrSocial ? 'Високий' : !website ? 'Високий' : 'Середній',
    });
  }

  return { prospects, sources };
}
