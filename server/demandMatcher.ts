import type { DiscoveredProspect } from './ai.ts';
import { httpRequest } from './httpClient.ts';
import { redactSecrets } from './security.ts';

interface ServiceMatchRule {
  serviceName: string;
  category: string;
  estimatedAmountUah: number;
  patterns: RegExp[];
  pitchStarter: string;
}

const SERVICE_RULES: ServiceMatchRule[] = [
  {
    serviceName: 'Telegram-магазини',
    category: 'BotCraft / E-commerce',
    estimatedAmountUah: 22000,
    patterns: [
      /(?:телеграм|telegram|тг|tg)[\s-]*магазин/i,
      /магазин[\s-]*(?:у|в)[\s-]*(?:телеграм|telegram|тг)/i,
      /mini[\s-]*app/i,
      /міні[\s-]*апп/i,
    ],
    pitchStarter:
      'Запускаємо Telegram-магазини з каталогом, кошиком, оформленням доставки та сповіщеннями замовлень за 7–14 днів.',
  },
  {
    serviceName: 'Telegram-боти для бізнесу',
    category: 'BotCraft',
    estimatedAmountUah: 14000,
    patterns: [
      /(?:телеграм|telegram|тг|tg)[\s-]*бот/i,
      /чат[\s-]*бот/i,
      /chatbot/i,
      /бот[\s-]*(?:для|на|запис|заявок|продаж|магазину|підтримк)/i,
      /(?<![а-яіїєґa-z0-9])боти?(?![а-яіїєґa-z0-9])/i,
    ],
    pitchStarter:
      'Створюємо комерційних Telegram-ботів для прийому заявок, запису клієнтів і передачі даних у CRM за 5–8 робочих днів.',
  },
  {
    serviceName: 'AI-інтеграції',
    category: 'NEXORA AI',
    estimatedAmountUah: 24000,
    patterns: [
      /(?<![а-яіїєґa-z0-9])(?:ai|ші|gpt|chatgpt|gemini|llm)(?![а-яіїєґa-z0-9])/i,
      /ai[\s-]*агент/i,
      /нейромереж/i,
      /штучн\w+\s+інтелект/i,
    ],
    pitchStarter:
      'Впроваджуємо AI-асистентів для кваліфікації лідів, консультацій клієнтів 24/7 та автоматичної підготовки комерційних пропозицій.',
  },
  {
    serviceName: 'Автоматизація бізнесу',
    category: 'Automation / CRM',
    estimatedAmountUah: 18000,
    patterns: [
      /(?<![а-яіїєґa-z0-9])(?:crm|срм)(?![а-яіїєґa-z0-9])/i,
      /автоматизац/i,
      /інтеграц/i,
      /воронка\s+продаж/i,
      /(?<![а-яіїєґa-z0-9])(?:make|zapier|n8n|api)(?![а-яіїєґa-z0-9])/i,
    ],
    pitchStarter:
      'Налаштовуємо наскрізну автоматизацію між сайтом, Telegram, CRM та рахунками без втрати заявок.',
  },
  {
    serviceName: 'Мобільні застосунки',
    category: 'Mobile & IoT',
    estimatedAmountUah: 58000,
    patterns: [
      /мобільн\w+\s+(?:додат|застосун)/i,
      /(?<![а-яіїєґa-z0-9])(?:android|ios|flutter|react native)(?![а-яіїєґa-z0-9])/i,
      /(?<![а-яіїєґa-z0-9])iot(?![а-яіїєґa-z0-9])/i,
    ],
    pitchStarter:
      'Розробляємо мобільні застосунки для бізнесу, сервісів і керування пристроями з push-сповіщеннями та API.',
  },
  {
    serviceName: 'Створення сайтів',
    category: 'Web & Landing',
    estimatedAmountUah: 26000,
    patterns: [
      /(?<![а-яіїєґa-z0-9])сайт\w*(?![а-яіїєґa-z0-9])/i,
      /лендінг/i,
      /landing/i,
      /інтернет[\s-]*магазин/i,
      /веб[\s-]*(?:додат|сервіс|платформ|сайт)/i,
      /(?<![а-яіїєґa-z0-9])saas(?![а-яіїєґa-z0-9])/i,
    ],
    pitchStarter:
      'Розробляємо швидкі сайти, лендінги та інтернет-магазини з формами заявок, CRM-інтеграцією та SEO.',
  },
  {
    serviceName: 'Налаштування рекламних кампаній',
    category: 'Growth / Ads',
    estimatedAmountUah: 12000,
    patterns: [
      /таргет/i,
      /(?:meta|facebook|instagram|tiktok)\s*ads/i,
      /налаштування\s+реклам/i,
      /(?<![а-яіїєґa-z0-9])smm(?![а-яіїєґa-z0-9])/i,
      /просування\s+(?:бізнес|сайт|інстаграм|тікток)/i,
    ],
    pitchStarter:
      'Запускаємо рекламні кампанії в Meta і TikTok з аналітикою вартості ліда та передачею заявок у CRM.',
  },
];

const BUYER_INTENT_PATTERNS: RegExp[] = [
  /(?<![а-яіїєґa-z0-9])потріб(?:ен|на|не|ні|но)(?![а-яіїєґa-z0-9])/i,
  /(?<![а-яіїєґa-z0-9])шука(?:ю|ємо|єм)(?![а-яіїєґa-z0-9])/i,
  /(?<![а-яіїєґa-z0-9])замов(?:ити|лю|ляємо)(?![а-яіїєґa-z0-9])/i,
  /(?<![а-яіїєґa-z0-9])хто\s+(?:може\s+)?зроб(?:ить|ити)(?![а-яіїєґa-z0-9])/i,
  /(?<![а-яіїєґa-z0-9])порад(?:ьте|ите)(?![а-яіїєґa-z0-9])/i,
  /(?<![а-яіїєґa-z0-9])треба\s+(?:зробити|створити|налаштувати|запустити|розробити)(?![а-яіїєґa-z0-9])/i,
  /(?<![а-яіїєґa-z0-9])необхідн(?:о|ий|а)(?![а-яіїєґa-z0-9])/i,
  /(?<![а-яіїєґa-z0-9])цікавить\s+(?:розробк|створен|налаштуван|впроваджен|ціна|вартість)/i,
  /(?<![а-яіїєґa-z0-9])скільки\s+коштує(?![а-яіїєґa-z0-9])/i,
  /(?<![а-яіїєґa-z0-9])розглян(?:у|емо)\s+пропозиці/i,
  /(?<![а-яіїєґa-z0-9])потрібен\s+(?:підрядник|розробник|спеціаліст|виконавець|програміст)/i,
  /(?<![а-яіїєґa-z0-9])(?:нужен|нужна|нужно|ищу|ищем|требуется|кто\s+сделает|заказать)(?![а-яіїєґa-z0-9])/i,
  /\b(?:looking\s+for|need\s+a|want\s+to\s+build|hire)\b/i,
];

const SELLER_SPAM_PATTERNS: RegExp[] = [
  /(?<![а-яіїєґa-z0-9])шукаю\s+роботу(?![а-яіїєґa-z0-9])/i,
  /(?<![а-яіїєґa-z0-9])(?:моє\s+портфоліо|мое\s+портфолио|резюме)(?![а-яіїєґa-z0-9])/i,
  /(?<![а-яіїєґa-z0-9])(?:виконаю|зроблю\s+на\s+замовлення|розробляємо\s+на\s+замовлення|створимо\s+для\s+вас)(?![а-яіїєґa-z0-9])/i,
  /(?<![а-яіїєґa-z0-9])пропоную\s+послуги(?![а-яіїєґa-z0-9])/i,
  /#(?:резюме|вакансія|послуги|реклама)/i,
];

export interface DemandMatchResult {
  matched: boolean;
  serviceName: string;
  category: string;
  estimatedAmountUah: number;
  matchedKeywords: string[];
  intentSignals: string[];
  extractedContacts: {
    phones: string[];
    usernames: string[];
    emails: string[];
    urls: string[];
  };
  pitchStarter: string;
  priority: 'Високий' | 'Середній';
}

export function extractContactsFromText(text: string): DemandMatchResult['extractedContacts'] {
  const phones = [...new Set(
    (text.match(/(?:\+?38[\s-]?)?0\d{2}[\s-]?\d{3}[\s-]?\d{2}[\s-]?\d{2}/g) || []).map((s) =>
      s.trim()
    )
  )].slice(0, 3);

  const emails = [...new Set(
    (text.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || []).map((s) => s.trim())
  )].slice(0, 3);

  const usernames = [...new Set(
    (text.match(/(?<![a-zA-Z0-9._-])@[a-zA-Z0-9_]{4,32}/g) || []).map((s) => s.trim())
  )].slice(0, 4);

  const urls = [...new Set(
    (text.match(/https?:\/\/[^\s<>"')\]]+/gi) || []).map((s) => s.trim())
  )].slice(0, 4);

  return { phones, usernames, emails, urls };
}

export function matchNexoraDemand(
  rawText: string,
  extraKeywords: string[] = []
): DemandMatchResult {
  const text = rawText.trim();
  const emptyContacts = { phones: [], usernames: [], emails: [], urls: [] };

  if (text.length < 10) {
    return {
      matched: false,
      serviceName: '',
      category: '',
      estimatedAmountUah: 0,
      matchedKeywords: [],
      intentSignals: [],
      extractedContacts: emptyContacts,
      pitchStarter: '',
      priority: 'Середній',
    };
  }

  const intentSignals: string[] = [];
  for (const rx of BUYER_INTENT_PATTERNS) {
    const m = text.match(rx);
    if (m?.[0]) intentSignals.push(m[0].trim());
  }

  if (intentSignals.length === 0) {
    return {
      matched: false,
      serviceName: '',
      category: '',
      estimatedAmountUah: 0,
      matchedKeywords: [],
      intentSignals: [],
      extractedContacts: emptyContacts,
      pitchStarter: '',
      priority: 'Середній',
    };
  }

  const isSellerPromo = SELLER_SPAM_PATTERNS.some((rx) => rx.test(text));
  const strongBuyerOverride =
    /(?:шука(?:ю|ємо)\s+(?:підрядник|розробник|виконавц|команд)|потрібен\s+(?:підрядник|розробник|виконавц)|бюджет\s*[:\d])/i.test(
      text
    );
  if (isSellerPromo && !strongBuyerOverride) {
    return {
      matched: false,
      serviceName: '',
      category: '',
      estimatedAmountUah: 0,
      matchedKeywords: [],
      intentSignals: [],
      extractedContacts: emptyContacts,
      pitchStarter: '',
      priority: 'Середній',
    };
  }

  let matchedRule: ServiceMatchRule | null = null;
  const matchedKeywords: string[] = [];

  for (const rule of SERVICE_RULES) {
    for (const rx of rule.patterns) {
      const m = text.match(rx);
      if (m?.[0]) {
        if (!matchedRule) matchedRule = rule;
        const token = m[0].trim();
        if (!matchedKeywords.some((k) => k.toLowerCase() === token.toLowerCase())) {
          matchedKeywords.push(token);
        }
      }
    }
  }

  const lowText = text.toLowerCase();
  for (const kw of extraKeywords) {
    const clean = kw.trim();
    if (clean.length >= 2 && lowText.includes(clean.toLowerCase())) {
      if (!matchedKeywords.some((k) => k.toLowerCase() === clean.toLowerCase())) {
        matchedKeywords.push(clean);
      }
    }
  }

  if (matchedKeywords.length === 0) {
    return {
      matched: false,
      serviceName: '',
      category: '',
      estimatedAmountUah: 0,
      matchedKeywords: [],
      intentSignals,
      extractedContacts: emptyContacts,
      pitchStarter: '',
      priority: 'Середній',
    };
  }

  const chosenRule = matchedRule || SERVICE_RULES[1]; // Default Telegram-боти / digital solutions
  const extractedContacts = extractContactsFromText(text);
  const hasDirectContact =
    extractedContacts.phones.length > 0 ||
    extractedContacts.usernames.length > 0 ||
    extractedContacts.emails.length > 0;

  return {
    matched: true,
    serviceName: chosenRule.serviceName,
    category: chosenRule.category,
    estimatedAmountUah: chosenRule.estimatedAmountUah,
    matchedKeywords: matchedKeywords.slice(0, 6),
    intentSignals: [...new Set(intentSignals)].slice(0, 4),
    extractedContacts,
    pitchStarter: chosenRule.pitchStarter,
    priority: hasDirectContact ? 'Високий' : 'Середній',
  };
}

function decodeHtmlEntities(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function parseTelegramChannelSlug(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  const fromUrl = s.match(/(?:https?:\/\/)?(?:t\.me|telegram\.me)\/(?:s\/)?([a-zA-Z0-9_]{4,64})/i);
  const slug = fromUrl ? fromUrl[1] : s.replace(/^@/, '').trim();
  if (!/^[a-zA-Z0-9_]{4,64}$/.test(slug)) return null;
  if (slug.toLowerCase() === 'joinchat') return null;
  return slug;
}

export async function scanPublicTelegramChannels(
  rawChannels: string[],
  extraKeywords: string[]
): Promise<{
  prospects: Array<DiscoveredProspect & { leadType: 'demand'; sourceUrl?: string }>;
  sources: Array<{ title: string; uri: string }>;
  scannedChannels: number;
  channelNotes: string[];
}> {
  const slugs = [
    ...new Set(
      rawChannels
        .map(parseTelegramChannelSlug)
        .filter((x): x is string => Boolean(x))
    ),
  ].slice(0, 6);

  if (slugs.length === 0) {
    return { prospects: [], sources: [], scannedChannels: 0, channelNotes: [] };
  }

  const prospects: Array<DiscoveredProspect & { leadType: 'demand'; sourceUrl?: string }> = [];
  const sources: Array<{ title: string; uri: string }> = [];
  const channelNotes: string[] = [];
  const seenKeys = new Set<string>();

  await Promise.all(
    slugs.map(async (slug) => {
      const publicUrl = `https://t.me/s/${slug}`;
      try {
        const res = await httpRequest(publicUrl, {
          headers: {
            'User-Agent': 'NEXORA-DemandRadar/1.0',
            Accept: 'text/html',
          },
          httpsOnly: true,
          maxRedirects: 2,
          timeoutMs: 8000,
          allowedHosts: ['t.me', 'telegram.me'],
          operation: 'demand.telegram_channel',
        });
        if (!res.ok) {
          channelNotes.push(`@${slug}: HTTP ${res.status}`);
          return;
        }
        const html = await res.text();
        if (!html.includes('tgme_widget_message')) {
          channelNotes.push(
            `@${slug}: це група або приватний канал (публічна веб-стрічка є лише у публічних каналів — для прослуховування групи додайте бота прямо в групу).`
          );
          return;
        }

        sources.push({ title: `Telegram @${slug}`, uri: publicUrl });

        // Split by message wrapper chunks
        const blocks = html.split(/data-post="/g).slice(1);
        for (const block of blocks.slice(-20)) {
          const postIdMatch = block.match(/^([^"]+)"/);
          const postPath = postIdMatch?.[1] || '';
          const postUrl = postPath ? `https://t.me/${postPath}` : publicUrl;

          const textMatch = block.match(
            /class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/
          );
          if (!textMatch?.[1]) continue;

          const cleanText = decodeHtmlEntities(textMatch[1]);
          const match = matchNexoraDemand(cleanText, extraKeywords);
          if (!match.matched) continue;

          const primaryUsername = match.extractedContacts.usernames[0];
          const primaryPhone = match.extractedContacts.phones[0];
          const primaryEmail = match.extractedContacts.emails[0];
          const firstLine = cleanText.split('\n')[0]?.trim().slice(0, 72) || `Запит у @${slug}`;
          const companyName = primaryUsername
            ? `Запит від ${primaryUsername} (@${slug})`
            : `${firstLine}${firstLine.length >= 72 ? '…' : ''}`;

          const dedupeKey = `${slug}::${cleanText.slice(0, 80).toLowerCase()}`;
          if (seenKeys.has(dedupeKey)) continue;
          seenKeys.add(dedupeKey);

          const contactInfo =
            [primaryPhone, primaryUsername || primaryEmail, postUrl]
              .filter(Boolean)
              .join(' · ') || postUrl;

          prospects.push({
            companyName,
            category: match.category,
            contactInfo,
            phone: primaryPhone,
            messengerOrSocial: primaryUsername || primaryEmail || `@${slug}`,
            website: postUrl,
            publicSummary: cleanText.slice(0, 320),
            detectedNeeds: `Запит у @${slug}: ${cleanText.slice(0, 220)}`,
            recommendedService: match.serviceName,
            matchedKeywords: [...match.matchedKeywords, ...match.intentSignals].slice(0, 5),
            estimatedAmountUah: match.estimatedAmountUah,
            priority: match.priority,
            leadType: 'demand',
            sourceUrl: postUrl,
          });
        }
      } catch (err) {
        channelNotes.push(
          `@${slug}: ${redactSecrets(err instanceof Error ? err.message : 'помилка завантаження')}`
        );
      }
    })
  );

  return {
    prospects,
    sources,
    scannedChannels: slugs.length,
    channelNotes,
  };
}

function stripCdata(raw: string): string {
  return raw
    .replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/i, '$1')
    .trim();
}

export async function scanFreelancehuntProjects(
  extraKeywords: string[] = []
): Promise<{
  prospects: Array<DiscoveredProspect & { leadType: 'demand'; sourceUrl?: string }>;
  sources: Array<{ title: string; uri: string }>;
}> {
  const feedUrl = 'https://freelancehunt.com/projects.rss';
  try {
    const res = await httpRequest(feedUrl, {
      headers: {
        'User-Agent': 'NEXORA-DemandRadar/1.0',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
      httpsOnly: true,
      maxRedirects: 2,
      timeoutMs: 8000,
      allowedHosts: ['freelancehunt.com'],
      operation: 'demand.freelancehunt',
    });
    if (!res.ok) {
      return { prospects: [], sources: [] };
    }
    const xml = await res.text();
    const itemChunks = xml.split(/<item>/g).slice(1);
    const prospects: Array<DiscoveredProspect & { leadType: 'demand'; sourceUrl?: string }> = [];

    for (const chunk of itemChunks.slice(0, 45)) {
      const titleRaw = chunk.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || '';
      const descRaw = chunk.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || '';
      const linkRaw = chunk.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || '';
      const catMatches = [...chunk.matchAll(/<category>([\s\S]*?)<\/category>/gi)].map((m) =>
        decodeHtmlEntities(stripCdata(m[1]))
      );

      const title = decodeHtmlEntities(stripCdata(titleRaw));
      const description = decodeHtmlEntities(stripCdata(descRaw));
      const cleanLink = decodeHtmlEntities(stripCdata(linkRaw)).split('?')[0];
      if (!title || !cleanLink) continue;

      const catJoined = catMatches.join(', ');
      if (
        /(?:тестирован|видео\s+монтаж|аудио\s+и\s+видео|обработка\s+фото|полиграфия|переводы|тексты)/i.test(
          catJoined
        ) ||
        /(?:тестирован|монтаж\s+ролик|видеоредактор|фоторедактор|фото\s+для\s+карточек|озвучк)/i.test(
          title
        )
      ) {
        continue;
      }

      const fullText = `${title}\n${catJoined}\n${description}`;
      const lowFull = fullText.toLowerCase();

      // Match against NEXORA product rules OR explicit custom keywords (every RSS item is already a buyer order)
      let matchedRule: ServiceMatchRule | null = null;
      const matchedKeywords: string[] = [];

      for (const rule of SERVICE_RULES) {
        for (const rx of rule.patterns) {
          const m = fullText.match(rx);
          if (m?.[0]) {
            if (!matchedRule) matchedRule = rule;
            const tok = m[0].trim();
            if (!matchedKeywords.some((k) => k.toLowerCase() === tok.toLowerCase())) {
              matchedKeywords.push(tok);
            }
          }
        }
      }

      for (const kw of extraKeywords) {
        const clean = kw.trim();
        if (clean.length >= 2 && lowFull.includes(clean.toLowerCase())) {
          if (!matchedKeywords.some((k) => k.toLowerCase() === clean.toLowerCase())) {
            matchedKeywords.push(clean);
          }
        }
      }

      if (!matchedRule && matchedKeywords.length === 0) continue;

      const chosenRule = matchedRule || SERVICE_RULES[1];
      const uahMatch = title.match(/(\d[\d\s]{1,7})\s*UAH/i);
      const parsedUah = uahMatch ? Number(uahMatch[1].replace(/\s+/g, '')) : 0;
      const estimatedAmountUah =
        Number.isFinite(parsedUah) && parsedUah >= 500 ? parsedUah : chosenRule.estimatedAmountUah;

      const contacts = extractContactsFromText(description);
      const cleanTitle = title.replace(/\s*-\s*\d[\d\s]*[A-Z]{3}$/i, '').trim();

      prospects.push({
        companyName: cleanTitle.slice(0, 95),
        category: catMatches[0] || chosenRule.category,
        contactInfo: [contacts.phones[0], contacts.usernames[0], cleanLink]
          .filter(Boolean)
          .join(' · '),
        phone: contacts.phones[0],
        messengerOrSocial: contacts.usernames[0] || contacts.emails[0],
        website: cleanLink,
        address: 'Freelancehunt (активний проєкт)',
        publicSummary: description.slice(0, 320) || cleanTitle,
        detectedNeeds: `Замовлення на Freelancehunt${catMatches.length ? ` (${catMatches.join(', ')})` : ''}: ${cleanTitle}`,
        recommendedService: chosenRule.serviceName,
        matchedKeywords: matchedKeywords.slice(0, 5),
        estimatedAmountUah,
        priority: estimatedAmountUah >= 10000 || contacts.phones.length > 0 ? 'Високий' : 'Середній',
        leadType: 'demand',
        sourceUrl: cleanLink,
      });

      if (prospects.length >= 10) break;
    }

    return {
      prospects,
      sources:
        prospects.length > 0
          ? [{ title: 'Біржа проєктів Freelancehunt (RSS)', uri: 'https://freelancehunt.com/projects' }]
          : [],
    };
  } catch {
    return { prospects: [], sources: [] };
  }
}

interface ProzorroTenderItem {
  id?: string;
  tenderID?: string;
  title?: string;
  value?: { amount?: number; currency?: string };
  procuringEntity?: {
    name?: string;
    address?: { locality?: string; region?: string };
    contactPoint?: {
      name?: string;
      email?: string;
      telephone?: string;
      url?: string;
    };
  };
}

export async function scanProzorroItTenders(
  extraKeywords: string[] = []
): Promise<{
  prospects: Array<DiscoveredProspect & { leadType: 'demand'; sourceUrl?: string }>;
  sources: Array<{ title: string; uri: string }>;
}> {
  const apiUrl =
    'https://public-api.prozorro.gov.ua/api/2.5/tenders?descending=1&limit=45&opt_fields=title,procuringEntity,value,tenderID';
  try {
    const res = await httpRequest(apiUrl, {
      headers: {
        'User-Agent': 'NEXORA-DemandRadar/1.0',
        Accept: 'application/json',
      },
      httpsOnly: true,
      maxRedirects: 2,
      timeoutMs: 7000,
      allowedHosts: ['public-api.prozorro.gov.ua'],
      operation: 'demand.prozorro',
    });
    if (!res.ok) return { prospects: [], sources: [] };
    const data = (await res.json()) as { data?: ProzorroTenderItem[] };
    const items = Array.isArray(data.data) ? data.data : [];
    const prospects: Array<DiscoveredProspect & { leadType: 'demand'; sourceUrl?: string }> = [];

    for (const item of items) {
      const title = (item.title || '').trim();
      const tenderId = (item.tenderID || '').trim();
      if (!title || !tenderId) continue;

      const lowTitle = title.toLowerCase();
      let matchedRule: ServiceMatchRule | null = null;
      const matchedKeywords: string[] = [];

      for (const rule of SERVICE_RULES) {
        for (const rx of rule.patterns) {
          const m = title.match(rx);
          if (m?.[0]) {
            if (!matchedRule) matchedRule = rule;
            const tok = m[0].trim();
            if (!matchedKeywords.some((k) => k.toLowerCase() === tok.toLowerCase())) {
              matchedKeywords.push(tok);
            }
          }
        }
      }

      if (!matchedRule && /(?:програмн|портал|автоматиз|інформацій|реєстр|веб|діджитал)/i.test(lowTitle)) {
        matchedRule = SERVICE_RULES[3];
        matchedKeywords.push('цифрові послуги');
      }

      for (const kw of extraKeywords) {
        const clean = kw.trim();
        if (clean.length >= 3 && lowTitle.includes(clean.toLowerCase())) {
          if (!matchedKeywords.some((k) => k.toLowerCase() === clean.toLowerCase())) {
            matchedKeywords.push(clean);
          }
        }
      }

      if (!matchedRule && matchedKeywords.length === 0) continue;

      const chosenRule = matchedRule || SERVICE_RULES[3];
      const entity = item.procuringEntity;
      const cp = entity?.contactPoint;
      const phone = (cp?.telephone || '').trim();
      const email = (cp?.email || '').trim();
      const tenderUrl = `https://prozorro.gov.ua/tender/${encodeURIComponent(tenderId)}`;
      const amount = Number(item.value?.amount || 0);
      const estimatedAmountUah =
        Number.isFinite(amount) && amount >= 1000 ? Math.round(amount) : chosenRule.estimatedAmountUah;
      const orgName = (entity?.name || `Замовник ${tenderId}`).trim().slice(0, 120);
      const location = [entity?.address?.locality, entity?.address?.region]
        .filter(Boolean)
        .join(', ');

      prospects.push({
        companyName: orgName,
        category: 'Тендер / Закупівля (Prozorro)',
        contactInfo: [phone, email, tenderUrl].filter(Boolean).join(' · '),
        phone: phone || undefined,
        messengerOrSocial: email || undefined,
        website: tenderUrl,
        address: location || 'Україна (Prozorro)',
        publicSummary: `${title}${cp?.name ? ` · Контакт: ${cp.name}` : ''}`,
        detectedNeeds: `Офіційна закупівля Prozorro (${tenderId}): ${title.slice(0, 220)}`,
        recommendedService: chosenRule.serviceName,
        matchedKeywords: matchedKeywords.slice(0, 5),
        estimatedAmountUah,
        priority: phone || email ? 'Високий' : 'Середній',
        leadType: 'demand',
        sourceUrl: tenderUrl,
      });

      if (prospects.length >= 6) break;
    }

    return {
      prospects,
      sources:
        prospects.length > 0
          ? [{ title: 'Публічні закупівлі Prozorro (API)', uri: 'https://prozorro.gov.ua' }]
          : [],
    };
  } catch {
    return { prospects: [], sources: [] };
  }
}
