import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

function getAiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY не налаштований у Secrets панелі середовища.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isRetryableGeminiError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504 || status === 404) {
    return true;
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /UNAVAILABLE|high demand|RESOURCE_EXHAUSTED|DEADLINE_EXCEEDED|timeout|fetch failed|503|429|404|NOT_FOUND/i.test(
    msg
  );
}

async function generateWithResilience(
  ai: GoogleGenAI,
  params: Omit<Parameters<GoogleGenAI['models']['generateContent']>[0], 'model'>,
  modelOrder: string[] = ['gemini-helium', 'gemini-3.5-flash-lite']
) {
  let lastError: unknown;
  for (let i = 0; i < modelOrder.length; i++) {
    const model = modelOrder[i];
    try {
      return await ai.models.generateContent({
        ...params,
        model,
      });
    } catch (err) {
      lastError = err;
      if (i < modelOrder.length - 1 && isRetryableGeminiError(err)) {
        continue;
      }
      throw err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error('Не вдалося отримати відповідь від Gemini API.');
}

export interface SalesAgentOutput {
  needsAnalysis: string;
  recommendedServices: string[];
  estimatedBudgetUah: number;
  commercialProposal: string;
  outreachMessage: string;
  objectionHandlers: Array<{ objection: string; reply: string }>;
}

export async function runAiSalesAgent(input: {
  companyName: string;
  contactName: string;
  category: string;
  needs: string;
  potentialAmount: number;
  availableServices: Array<{
    name: string;
    price_uah: number;
    billing_type: string;
    client_problem?: string;
    timeline?: string;
  }>;
}): Promise<SalesAgentOutput> {
  const ai = getAiClient();
  const catalogList = input.availableServices
    .map(
      (s) =>
        `- ${s.name} (від ${s.price_uah} ₴ / ${s.billing_type}${s.timeline ? `, термін: ${s.timeline}` : ''})${s.client_problem ? ` — вирішує: ${s.client_problem}` : ''}`
    )
    .join('\n');

  const prompt = `Ти — AI-агент з продажів української цифрової студії NEXORA DIGITAL LAB («Технології. Автоматизація. Ріст.»).
Проаналізуй потенційного клієнта та підготуй структурований пакет матеріалів для менеджера.

Дані клієнта:
- Компанія: ${input.companyName}
- Контактна особа: ${input.contactName}
- Ніша: ${input.category}
- Поточний запит / потреби: ${input.needs || 'Не деталізовано — запропонуй практичне впровадження під нішу'}
- Орієнтовний бюджет клієнта: ${input.potentialAmount > 0 ? `${input.potentialAmount} ₴` : 'Не визначено'}

Актуальний каталог послуг NEXORA:
${catalogList}

Правила підготовки матеріалів:
- Пиши живою, діловою українською мовою без води, штампів та агресивного тиску.
- НЕ вигадуй гарантій окупності, неіснуючих кейсів, вигаданого портфоліо чи цифр прибутку.
- Пропонуй конкретний обсяг робіт, зрозумілі етапи та реалістичний стартовий крок.`;

  const response = await generateWithResilience(
    ai,
    {
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
        type: Type.OBJECT,
        properties: {
          needsAnalysis: {
            type: Type.STRING,
            description: 'Конкретний аналіз потреб бізнесу та точок росту.',
          },
          recommendedServices: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: 'Список 2-4 рекомендованих послуг з каталогу NEXORA.',
          },
          estimatedBudgetUah: {
            type: Type.INTEGER,
            description: 'Рекомендована сума пропозиції у гривнях.',
          },
          commercialProposal: {
            type: Type.STRING,
            description: 'Готовий текст персоналізованої комерційної пропозиції (КП) з етапами та результатом.',
          },
          outreachMessage: {
            type: Type.STRING,
            description: 'Коротке персоналізоване перше повідомлення для Telegram або Email.',
          },
          objectionHandlers: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                objection: { type: Type.STRING },
                reply: { type: Type.STRING },
              },
              required: ['objection', 'reply'],
            },
            description: '3 типові заперечення клієнта і сильні аргументовані відповіді.',
          },
        },
        required: [
          'needsAnalysis',
          'recommendedServices',
          'estimatedBudgetUah',
          'commercialProposal',
          'outreachMessage',
          'objectionHandlers',
        ],
      },
    },
  },
  ['gemini-helium', 'gemini-3.5-flash-lite']
  );

  const raw = (response.text ?? '{}').trim();
  const parsed = parseJsonObject(raw);
  const recommendedServices = Array.isArray(parsed.recommendedServices)
    ? parsed.recommendedServices
        .filter((s): s is string => typeof s === 'string' && s.trim().length > 0)
        .map((s) => s.trim())
    : [];
  const fallbackService = input.availableServices[0]?.name || 'Telegram-боти для бізнесу';
  const rawBudget = Number(parsed.estimatedBudgetUah);
  const estimatedBudgetUah =
    Number.isFinite(rawBudget) && rawBudget > 0
      ? Math.round(rawBudget)
      : input.potentialAmount > 0
        ? input.potentialAmount
        : input.availableServices[0]?.price_uah || 14000;

  const objectionHandlers = Array.isArray(parsed.objectionHandlers)
    ? parsed.objectionHandlers
        .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
        .map((item) => ({
          objection: typeof item.objection === 'string' ? item.objection.trim() : '',
          reply: typeof item.reply === 'string' ? item.reply.trim() : '',
        }))
        .filter((item) => item.objection.length > 0 && item.reply.length > 0)
    : [];

  return {
    needsAnalysis:
      typeof parsed.needsAnalysis === 'string' ? parsed.needsAnalysis.trim() : '',
    recommendedServices: recommendedServices.length > 0 ? recommendedServices : [fallbackService],
    estimatedBudgetUah,
    commercialProposal:
      typeof parsed.commercialProposal === 'string' ? parsed.commercialProposal.trim() : '',
    outreachMessage:
      typeof parsed.outreachMessage === 'string' ? parsed.outreachMessage.trim() : '',
    objectionHandlers,
  };
}

function parseJsonObject(text: string): Record<string, unknown> {
  const trimmed = text.trim();
  if (!trimmed) return {};
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed = JSON.parse(candidate) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    const start = candidate.indexOf('{');
    const end = candidate.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        const sliced = JSON.parse(candidate.slice(start, end + 1)) as unknown;
        return sliced && typeof sliced === 'object' && !Array.isArray(sliced)
          ? (sliced as Record<string, unknown>)
          : {};
      } catch {
        return {};
      }
    }
    return {};
  }
}

export interface DiscoveredProspect {
  companyName: string;
  category: string;
  contactInfo: string;
  phone?: string;
  messengerOrSocial?: string;
  website?: string;
  address?: string;
  publicSummary: string;
  detectedNeeds: string;
  recommendedService: string;
  matchedKeywords: string[];
  estimatedAmountUah: number;
  priority: 'Високий' | 'Середній' | 'Базовий';
  leadType?: 'business' | 'demand';
  sourceUrl?: string;
}

function stripCommandWords(phrase: string): string {
  const cleaned = phrase
    .replace(
      /^(?:знайди|знайти|пошук|шукай|шукати|підбери|підібрати|покажи|показати|дай|видай)\s+/i,
      ''
    )
    .replace(/^(?:клієнтів|клієнти|контакти|компанії|бізнеси|ліди)\s+(?:по|за|для|у|в)?\s*/i, '')
    .trim();
  return cleaned.length >= 2 ? cleaned : phrase.trim();
}

function parseKeywordsList(raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;\n]+/)) {
    const clean = stripCommandWords(part).slice(0, 80);
    if (clean.length >= 2) {
      const key = clean.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        out.push(clean);
      }
    }
    if (out.length >= 8) break;
  }
  return out;
}

function isProspectObjectArray(val: unknown): val is DiscoveredProspect[] {
  return (
    Array.isArray(val) &&
    val.some(
      (item) =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as { companyName?: unknown }).companyName === 'string' &&
        (item as { companyName: string }).companyName.trim().length > 0
    )
  );
}

function extractProspectsFromText(text: string): DiscoveredProspect[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const fencedMatches = [...trimmed.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)].map((m) =>
    m[1].trim()
  );
  const candidates = [...fencedMatches, trimmed];

  for (const cand of candidates) {
    // Direct JSON parse first
    try {
      const parsed = JSON.parse(cand) as unknown;
      if (isProspectObjectArray(parsed)) return parsed;
      if (
        parsed &&
        typeof parsed === 'object' &&
        isProspectObjectArray((parsed as { prospects?: unknown[] }).prospects)
      ) {
        return (parsed as { prospects: DiscoveredProspect[] }).prospects;
      }
    } catch {
      // Continue to balanced bracket extraction
    }

    // Balanced JSON array extraction (skips footnote citations like [1] and keeps scanning)
    let searchFrom = 0;
    while (searchFrom < cand.length) {
      const startIdx = cand.indexOf('[', searchFrom);
      if (startIdx === -1) break;

      let depth = 0;
      let inString = false;
      let escaped = false;
      let closedAt = -1;

      for (let i = startIdx; i < cand.length; i++) {
        const ch = cand[i];
        if (escaped) {
          escaped = false;
          continue;
        }
        if (ch === '\\' && inString) {
          escaped = true;
          continue;
        }
        if (ch === '"') {
          inString = !inString;
          continue;
        }
        if (!inString) {
          if (ch === '[') depth++;
          else if (ch === ']') {
            depth--;
            if (depth === 0) {
              closedAt = i;
              break;
            }
          }
        }
      }

      if (closedAt === -1) break;

      const slice = cand.slice(startIdx, closedAt + 1);
      try {
        const parsed = JSON.parse(slice) as unknown;
        if (isProspectObjectArray(parsed)) return parsed;
      } catch {
        // Not a valid JSON array — keep scanning after this '['
      }
      searchFrom = startIdx + 1;
    }
  }

  return [];
}

function cleanOptionalContact(val?: unknown): string {
  const s = String(val ?? '').trim();
  if (!s) return '';
  const low = s.toLowerCase();
  if (
    low === 'немає' ||
    low === 'відсутній' ||
    low === 'не вказано' ||
    low === 'n/a' ||
    low === 'none' ||
    low === '-' ||
    low === '—'
  ) {
    return '';
  }
  return s.slice(0, 160);
}

function normalizeProspects(
  items: DiscoveredProspect[],
  fallbackCategory: string,
  searchKeywords: string[]
): DiscoveredProspect[] {
  const seenNames = new Set<string>();
  const out: DiscoveredProspect[] = [];

  for (const p of items) {
    if (!p || typeof p.companyName !== 'string' || p.companyName.trim().length === 0) continue;
    const nameKey = p.companyName.trim().toLowerCase();
    if (seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);

    const rawPriority = String(p.priority || 'Середній');
    const priority: DiscoveredProspect['priority'] =
      rawPriority === 'Високий' || rawPriority === 'Базовий' ? rawPriority : 'Середній';

    const phone = cleanOptionalContact(p.phone);
    const messengerOrSocial = cleanOptionalContact(p.messengerOrSocial);
    const website = cleanOptionalContact(p.website);
    const address = cleanOptionalContact(p.address);
    const rawContactInfo = cleanOptionalContact(p.contactInfo);

    const contactParts: string[] = [];
    for (const part of [phone, messengerOrSocial, website]) {
      if (part && !contactParts.some((c) => c.toLowerCase() === part.toLowerCase())) {
        contactParts.push(part);
      }
    }
    const contactInfo =
      contactParts.length > 0
        ? contactParts.join(' · ')
        : rawContactInfo || 'Потребує уточнення через джерело';

    const rawMatched = Array.isArray(p.matchedKeywords)
      ? p.matchedKeywords
          .map((k) => String(k || '').trim().slice(0, 60))
          .filter(Boolean)
          .slice(0, 6)
      : [];

    const textBlob = `${p.companyName} ${p.category || ''} ${p.publicSummary || ''} ${p.detectedNeeds || ''} ${p.recommendedService || ''}`.toLowerCase();
    const inferredMatched =
      rawMatched.length > 0
        ? rawMatched
        : searchKeywords.filter((kw) => textBlob.includes(kw.toLowerCase())).slice(0, 6);

    out.push({
      companyName: p.companyName.trim(),
      category: String(p.category || fallbackCategory || 'Локальний бізнес').trim(),
      contactInfo,
      phone: phone || undefined,
      messengerOrSocial: messengerOrSocial || undefined,
      website: website || undefined,
      address: address || undefined,
      publicSummary: String(p.publicSummary || 'Інформація з відкритого веб-пошуку.').trim(),
      detectedNeeds: String(
        p.detectedNeeds || 'Автоматизація прийому заявок, сайту або комунікації з клієнтами'
      ).trim(),
      recommendedService: String(p.recommendedService || 'Telegram-боти для бізнесу').trim(),
      matchedKeywords: inferredMatched,
      estimatedAmountUah:
        typeof p.estimatedAmountUah === 'number' && p.estimatedAmountUah > 0
          ? Math.round(p.estimatedAmountUah)
          : 18000,
      priority,
    });
  }

  return out;
}

export async function discoverPublicProspects(input: {
  niche?: string;
  keywords?: string;
  region: string;
}): Promise<{
  prospects: DiscoveredProspect[];
  sources: Array<{ title: string; uri: string }>;
  searchQueries: string[];
}> {
  const ai = getAiClient();
  const cleanNiche = (input.niche || '').trim();
  const keywordsList = parseKeywordsList(input.keywords);
  const hasSpecificNiche = Boolean(
    cleanNiche &&
      !cleanNiche.toLowerCase().includes('усі напрямки') &&
      !cleanNiche.toLowerCase().includes('будь-який')
  );
  const fallbackCategory = hasSpecificNiche
    ? cleanNiche
    : keywordsList[0] || 'Локальний бізнес';

  const queryTerm = keywordsList.length > 0 ? keywordsList.join(', ') : cleanNiche;
  const nicheClause =
    hasSpecificNiche && keywordsList.length > 0 ? ` у сфері "${cleanNiche}"` : '';

  async function executeGroundedLookup(promptText: string) {
    const response = await generateWithResilience(
      ai,
      {
        contents: promptText,
        config: {
          tools: [{ googleSearch: {} }],
        },
      },
      ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen']
    );

    const groundingMetadata = response.candidates?.[0]?.groundingMetadata;
    const chunks = groundingMetadata?.groundingChunks || [];
    const queries = Array.isArray(groundingMetadata?.webSearchQueries)
      ? groundingMetadata.webSearchQueries
          .map((q) => String(q || '').trim())
          .filter(Boolean)
          .slice(0, 8)
      : [];

    const foundSources: Array<{ title: string; uri: string }> = [];
    for (const chunk of chunks) {
      const web = (chunk as { web?: { uri?: string; title?: string } }).web;
      if (web?.uri && !foundSources.some((s) => s.uri === web.uri)) {
        foundSources.push({
          title: web.title || web.uri,
          uri: web.uri,
        });
      }
    }

    return {
      rawText: (response.text ?? '').trim(),
      sources: foundSources,
      searchQueries: queries,
    };
  }

  async function extractStructuredProspects(
    rawText: string,
    foundSources: Array<{ title: string; uri: string }>
  ): Promise<DiscoveredProspect[]> {
    const direct = normalizeProspects(
      extractProspectsFromText(rawText),
      fallbackCategory,
      keywordsList
    );
    if (direct.length > 0) return direct;

    if (rawText.length < 15 && foundSources.length === 0) return [];

    const sourcesContext = foundSources.map((s) => `- ${s.title}: ${s.uri}`).join('\n');
    const structuredRes = await generateWithResilience(
      ai,
      {
        contents: `Перетвори знайдені в пошуку компанії у структурований JSON-масив. Витягни КОЖНУ реальну компанію, заклад, ФОП або сервіс, який згаданий у тексті або джерелах нижче.
НЕ вигадуй неіснуючі компанії, телефони чи сайти — використовуй лише факти з тексту та посилань. Якщо телефону немає, залиш phone порожнім рядком "".
${keywordsList.length > 0 ? `Ключові слова запиту: ${keywordsList.join(', ')}\n` : ''}
Текст результатів пошуку:
${rawText || '(список знайдених сторінок наведено нижче)'}

Джерела з Google:
${sourcesContext || '(немає додаткових посилань)'}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              companyName: { type: Type.STRING },
              category: { type: Type.STRING },
              phone: { type: Type.STRING },
              messengerOrSocial: { type: Type.STRING },
              website: { type: Type.STRING },
              address: { type: Type.STRING },
              contactInfo: { type: Type.STRING },
              publicSummary: { type: Type.STRING },
              detectedNeeds: { type: Type.STRING },
              recommendedService: { type: Type.STRING },
              matchedKeywords: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              estimatedAmountUah: { type: Type.INTEGER },
              priority: { type: Type.STRING },
            },
            required: [
              'companyName',
              'publicSummary',
              'detectedNeeds',
              'recommendedService',
            ],
          },
        },
      },
      },
      ['gemini-3.5-flash-lite', 'gemini-helium']
    );

    return normalizeProspects(
      extractProspectsFromText(structuredRes.text ?? '[]'),
      fallbackCategory,
      keywordsList
    );
  }

  const primaryPrompt = `Знайди через Google Пошук 5-7 реальних діючих компаній, закладів, магазинів або ФОП у місті/регіоні "${input.region}" за запитом "${queryTerm}"${nicheClause}.

Поверни результат одразу у вигляді JSON-масиву (без зайвого тексту) з реальними даними зі знайдених джерел:
[
  {
    "companyName": "Назва компанії",
    "category": "${hasSpecificNiche ? cleanNiche : 'Сфера бізнесу'}",
    "phone": "+380... або порожній рядок",
    "messengerOrSocial": "@telegram / @instagram / email або порожній рядок",
    "website": "https://... або порожній рядок",
    "address": "Адреса в ${input.region} або порожній рядок",
    "contactInfo": "Зведений основний контакт",
    "publicSummary": "Короткий опис бізнесу з відкритих джерел",
    "detectedNeeds": "Які процеси прийому заявок чи продажів можна автоматизувати",
    "recommendedService": "Сайт під ключ, Telegram-боти для бізнесу або Автоматизація CRM",
    "matchedKeywords": ${JSON.stringify(keywordsList.length > 0 ? keywordsList.slice(0, 3) : [queryTerm])},
    "estimatedAmountUah": 18000,
    "priority": "Високий"
  }
]
НЕ вигадуй неіснуючі компанії чи телефони.`;

  const firstAttempt = await executeGroundedLookup(primaryPrompt);
  const prospects = await extractStructuredProspects(firstAttempt.rawText, firstAttempt.sources);

  return {
    prospects,
    sources: firstAttempt.sources,
    searchQueries: firstAttempt.searchQueries.slice(0, 8),
  };
}

export async function discoverDemandSignals(input: {
  keywords?: string;
  region?: string;
}): Promise<{
  prospects: DiscoveredProspect[];
  sources: Array<{ title: string; uri: string }>;
  searchQueries: string[];
}> {
  const ai = getAiClient();
  const keywordsList = parseKeywordsList(input.keywords);
  const queryTerm =
    keywordsList.length > 0
      ? keywordsList.join(', ')
      : 'потрібен Telegram-бот, створення сайту, інтеграція CRM, автоматизація бізнесу';
  const region = (input.region || '').trim() || 'Україна';

  const prompt = `Знайди через Google Пошук 5-7 актуальних публічних запитів, тендерів, проєктів на біржах, форумів або обговорень у "${region}", де замовники (компанії чи підприємці) ШУКАЮТЬ ПІДРЯДНИКА або ХОЧУТЬ ЗАМОВИТИ: ${queryTerm}.
УВАГА: Не повертай веб-студії чи розробників, які рекламують свої послуги. Шукай саме ЗАМОВНИКІВ (хто написав "потрібен сайт", "шукаю розробника Telegram-бота", "тендер на CRM", "замовити мобільний додаток").

Поверни результат одразу у вигляді JSON-масиву (без зайвого тексту):
[
  {
    "companyName": "Ім'я замовника або назва компанії / проєкту",
    "category": "Запит на розробку",
    "phone": "+380... або порожній рядок",
    "messengerOrSocial": "@telegram / email або порожній рядок",
    "website": "Посилання на запит, тендер або сайт замовника",
    "address": "Місто або Україна",
    "contactInfo": "Контакт або посилання на публікацію запиту",
    "publicSummary": "Короткий зміст того, що саме шукає замовник",
    "detectedNeeds": "Яке рішення NEXORA потрібно замовнику (бот, сайт, CRM, AI, додаток)",
    "recommendedService": "Telegram-боти для бізнесу, Створення сайтів або Автоматизація бізнесу",
    "matchedKeywords": ${JSON.stringify(keywordsList.length > 0 ? keywordsList.slice(0, 3) : ['запит на розробку'])},
    "estimatedAmountUah": 22000,
    "priority": "Високий"
  }
]
НЕ вигадуй неіснуючих замовників чи контактів.`;

  const response = await generateWithResilience(
    ai,
    {
      contents: prompt,
      config: {
        tools: [{ googleSearch: {} }],
      },
    },
    ['gemini-helium', 'gemini-3.5-flash-lite', 'gemini-4-hydrogen']
  );

  const groundingMetadata = response.candidates?.[0]?.groundingMetadata;
  const chunks = groundingMetadata?.groundingChunks || [];
  const searchQueries = Array.isArray(groundingMetadata?.webSearchQueries)
    ? groundingMetadata.webSearchQueries
        .map((q) => String(q || '').trim())
        .filter(Boolean)
        .slice(0, 8)
    : [];

  const foundSources: Array<{ title: string; uri: string }> = [];
  for (const chunk of chunks) {
    const web = (chunk as { web?: { uri?: string; title?: string } }).web;
    if (web?.uri && !foundSources.some((s) => s.uri === web.uri)) {
      foundSources.push({
        title: web.title || web.uri,
        uri: web.uri,
      });
    }
  }

  const rawText = (response.text ?? '').trim();
  let parsed = normalizeProspects(
    extractProspectsFromText(rawText),
    'Запит клієнта',
    keywordsList
  );

  if (parsed.length === 0 && (rawText.length >= 15 || foundSources.length > 0)) {
    const sourcesContext = foundSources.map((s) => `- ${s.title}: ${s.uri}`).join('\n');
    const structuredRes = await generateWithResilience(
      ai,
      {
        contents: `Витягни реальні запити ЗАМОВНИКІВ (тих, хто шукає підрядника для створення сайту, бота, CRM, додатку, автоматизації) з тексту та джерел нижче у JSON-масив. Не додавай веб-студії-виконавці.
НЕ вигадуй контакти.

Текст:
${rawText || '(див. джерела нижче)'}

Джерела:
${sourcesContext || '(немає)'}`,
      config: {
        thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              companyName: { type: Type.STRING },
              category: { type: Type.STRING },
              phone: { type: Type.STRING },
              messengerOrSocial: { type: Type.STRING },
              website: { type: Type.STRING },
              address: { type: Type.STRING },
              contactInfo: { type: Type.STRING },
              publicSummary: { type: Type.STRING },
              detectedNeeds: { type: Type.STRING },
              recommendedService: { type: Type.STRING },
              matchedKeywords: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
              estimatedAmountUah: { type: Type.INTEGER },
              priority: { type: Type.STRING },
            },
            required: ['companyName', 'publicSummary', 'detectedNeeds', 'recommendedService'],
          },
        },
      },
      },
      ['gemini-3.5-flash-lite', 'gemini-helium']
    );
    parsed = normalizeProspects(
      extractProspectsFromText(structuredRes.text ?? '[]'),
      'Запит клієнта',
      keywordsList
    );
  }

  return {
    prospects: parsed.map((p) => ({
      ...p,
      leadType: 'demand' as const,
      sourceUrl: p.website || foundSources[0]?.uri,
    })),
    sources: foundSources,
    searchQueries,
  };
}

export interface MultiPlatformContentOutput {
  headline: string;
  telegramPost: string;
  instagramPost: string;
  tiktokScript: string;
  adCopy: string;
  hashtags: string;
}

export async function generateContentPack(input: {
  topic: string;
  offer: string;
  targetAudience: string;
  tone: string;
}): Promise<MultiPlatformContentOutput> {
  const ai = getAiClient();
  const prompt = `Ти — контент-стратег NEXORA DIGITAL LAB. Створи узгоджений набір маркетингових матеріалів українською мовою на одну тему з адаптацією під різні платформи.

Тема: ${input.topic}
Пропозиція / Продукт: ${input.offer}
Цільова аудиторія: ${input.targetAudience}
Тон комунікації: ${input.tone}`;

  const response = await generateWithResilience(
    ai,
    {
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            headline: { type: Type.STRING, description: 'Сильний заголовок оферу.' },
            telegramPost: { type: Type.STRING, description: 'Структурований пост для Telegram-каналу з чітким CTA.' },
            instagramPost: { type: Type.STRING, description: 'Текст для Instagram-допису з гачком у першому рядку.' },
            tiktokScript: { type: Type.STRING, description: 'Сценарій короткого відео TikTok/Reels (0-3с хук, суть, CTA).' },
            adCopy: { type: Type.STRING, description: 'Короткий конверсійний текст для таргетованої реклами.' },
            hashtags: { type: Type.STRING, description: 'Релевантні хештеги через пробіл.' },
          },
          required: ['headline', 'telegramPost', 'instagramPost', 'tiktokScript', 'adCopy', 'hashtags'],
        },
      },
    },
    ['gemini-helium', 'gemini-3.5-flash-lite']
  );

  const raw = (response.text ?? '{}').trim();
  const parsed = parseJsonObject(raw);
  return {
    headline: typeof parsed.headline === 'string' ? parsed.headline.trim() : input.topic,
    telegramPost: typeof parsed.telegramPost === 'string' ? parsed.telegramPost.trim() : '',
    instagramPost: typeof parsed.instagramPost === 'string' ? parsed.instagramPost.trim() : '',
    tiktokScript: typeof parsed.tiktokScript === 'string' ? parsed.tiktokScript.trim() : '',
    adCopy: typeof parsed.adCopy === 'string' ? parsed.adCopy.trim() : '',
    hashtags: typeof parsed.hashtags === 'string' ? parsed.hashtags.trim() : '',
  };
}

export async function runNexoraAssistant(input: {
  prompt: string;
  contextSummary?: string;
}): Promise<string> {
  const ai = getAiClient();
  const response = await generateWithResilience(
    ai,
    {
      contents: `${input.contextSummary ? `Контекст бізнесу:\n${input.contextSummary}\n\n` : ''}Запит користувача:\n${input.prompt}`,
      config: {
        systemInstruction:
          'Ти — технічний та бізнес-асистент екосистеми NEXORA DIGITAL LAB. Відповідай українською мовою чітко, практично, структуровано, з фокусом на залучення клієнтів, автоматизацію та комерційний результат.',
      },
    },
    ['gemini-helium', 'gemini-3.5-flash-lite']
  );
  return response.text || 'Відповідь не сформовано.';
}

export interface BannerCopyOutput {
  badge: string;
  headline: string;
  subheadline: string;
  bullets: string[];
  ctaText: string;
  hashtags: string;
}

export async function generateBannerCopy(input: {
  niche: string;
  offer: string;
  format: string;
  targetAudience?: string;
}): Promise<BannerCopyOutput> {
  const ai = getAiClient();
  const prompt = `Ти — креативний директор NEXORA DIGITAL LAB. Створи лаконічний, висококонверсійний текст для рекламного банера формату ${input.format} українською мовою.
Текст має легко читатися з екрану телефону за 2 секунди — без води, штампів та вигаданих гарантій.

Напрям / Тема: ${input.niche}
Ключова пропозиція: ${input.offer}
Цільова аудиторія: ${input.targetAudience || 'Підприємці та власники бізнесу в Україні'}`;

  const response = await generateWithResilience(
    ai,
    {
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            badge: { type: Type.STRING, description: 'Короткий бейдж зверху (2-4 слова).' },
            headline: { type: Type.STRING, description: 'Потужний заголовок для банера (4-8 слів).' },
            subheadline: { type: Type.STRING, description: 'Короткий підзаголовок з цінністю (8-15 слів).' },
            bullets: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
              description: 'Рівно 3 короткі переваги по 3-6 слів кожна.',
            },
            ctaText: { type: Type.STRING, description: 'Текст кнопки дії (2-3 слова).' },
            hashtags: { type: Type.STRING, description: '4-5 хештегів через пробіл.' },
          },
          required: ['badge', 'headline', 'subheadline', 'bullets', 'ctaText', 'hashtags'],
        },
      },
    },
    ['gemini-helium', 'gemini-3.5-flash-lite']
  );

  const parsed = parseJsonObject((response.text ?? '{}').trim());
  const bullets = Array.isArray(parsed.bullets)
    ? parsed.bullets
        .filter((b): b is string => typeof b === 'string' && b.trim().length > 0)
        .map((b) => b.trim().slice(0, 60))
        .slice(0, 3)
    : [];

  return {
    badge:
      typeof parsed.badge === 'string' && parsed.badge.trim()
        ? parsed.badge.trim().slice(0, 48)
        : 'NEXORA DIGITAL LAB',
    headline:
      typeof parsed.headline === 'string' && parsed.headline.trim()
        ? parsed.headline.trim().slice(0, 90)
        : input.niche,
    subheadline:
      typeof parsed.subheadline === 'string' && parsed.subheadline.trim()
        ? parsed.subheadline.trim().slice(0, 160)
        : input.offer,
    bullets:
      bullets.length > 0
        ? bullets
        : ['Запуск за 5–10 днів', 'Інтеграція з CRM та Telegram', 'Прозорий розрахунок під нішу'],
    ctaText:
      typeof parsed.ctaText === 'string' && parsed.ctaText.trim()
        ? parsed.ctaText.trim().slice(0, 32)
        : 'Залишити заявку',
    hashtags:
      typeof parsed.hashtags === 'string' && parsed.hashtags.trim()
        ? parsed.hashtags.trim().slice(0, 140)
        : '#nexora #автоматизація #бізнес #crm',
  };
}

export type ProjectAgentId = 'coordinator' | 'qualifier' | 'followup' | 'content';

export interface AgentActionProposal {
  id: string;
  agentId: ProjectAgentId;
  actionType: 'lead_task' | 'followup_message' | 'proposal_draft' | 'content_draft';
  priority: 'Високий' | 'Середній' | 'Низький';
  title: string;
  rationale: string;
  leadId?: string;
  companyName?: string;
  contactInfo?: string;
  recommendedStatus?: string;
  reminderDays?: number;
  estimatedAmountUah?: number;
  platform?: string;
  draftText: string;
  hashtags?: string;
}

export interface ProjectAgentOutput {
  agentId: ProjectAgentId;
  summary: string;
  actions: AgentActionProposal[];
  generatedAt: string;
}

export async function runProjectAgent(input: {
  agentId: ProjectAgentId;
  focusNote?: string;
  leads: Array<{
    id: string;
    company_name: string;
    contact_name: string;
    contact_info: string;
    category: string;
    status: string;
    potential_amount: number;
    needs: string;
    next_action: string;
    reminder_at: string;
    updated_at: string;
  }>;
  invoices: Array<{
    invoice_number: string;
    company_name?: string;
    title: string;
    total_amount: number;
    status: string;
  }>;
  services: Array<{
    name: string;
    price_uah: number;
    billing_type: string;
    timeline?: string;
  }>;
}): Promise<ProjectAgentOutput> {
  const ai = getAiClient();
  const todayIso = new Date().toISOString().slice(0, 10);

  const validLeadIds = new Set(input.leads.map((l) => l.id));
  const leadsById = new Map(input.leads.map((l) => [l.id, l]));

  const leadsSummary = input.leads
    .slice(0, 30)
    .map(
      (l) =>
        `[id=${l.id}] ${l.company_name} (${l.category}) | статус: ${l.status} | сума: ${l.potential_amount}₴ | контакт: ${l.contact_info} | нагадування: ${l.reminder_at || 'немає'} | дія: ${l.next_action || '—'} | потреби: ${(l.needs || 'не вказано').slice(0, 160)}`
    )
    .join('\n');

  const invoicesSummary = input.invoices
    .slice(0, 20)
    .map(
      (inv) =>
        `${inv.invoice_number} | ${inv.company_name || '—'} | ${inv.title} | ${inv.total_amount}₴ | статус: ${inv.status}`
    )
    .join('\n');

  const servicesSummary = input.services
    .slice(0, 15)
    .map(
      (s) =>
        `- ${s.name} (від ${s.price_uah}₴ / ${s.billing_type}${s.timeline ? `, ${s.timeline}` : ''})`
    )
    .join('\n');

  const roleInstructions: Record<ProjectAgentId, string> = {
    coordinator: `Ти — головний AI-координатор (директор з операцій) цифрової студії NEXORA DIGITAL LAB.
Проаналізуй всю воронку CRM, прострочені нагадування (${todayIso}) та рахунки.
Сформуй коротке управлінське зведення (3-4 речення) та РІВНО 3–5 найважливіших конкретних дій на сьогодні.
Використовуй actionType: "lead_task" (поставити задачу/нагадування по існуючому ліду), "followup_message" (надіслати нагадування клієнту), "proposal_draft" (підготувати КП/рахунок) або "content_draft" (ідея поста для залучення нових лідів).
Якщо дія стосується клієнта з CRM — ОБОВ'ЯЗКОВО передавай його точний leadId зі списку [id=...].`,

    qualifier: `Ти — AI-агент кваліфікації лідів та комерційних пропозицій NEXORA DIGITAL LAB.
Обери до 4 найперспективніших лідів зі статусом "Новий" (якщо таких немає — з інших активних).
Для кожного підготуй дію типу "proposal_draft" або "followup_message": підбери реальну послугу з каталогу, оціни реалістичний бюджет у грн (estimatedAmountUah) і напиши короткий, живий текст першого повідомлення або структурованої пропозиції українською мовою.
Обов'язково передавай точний leadId зі списку.`,

    followup: `Ти — AI-агент follow-up і дотиску угод NEXORA DIGITAL LAB.
Сьогоднішня дата: ${todayIso}. Переглянь клієнтів у статусах "Контакт", "Переговори", "Пропозиція" або з простроченим нагадуванням.
Підготуй до 4 дій типу "followup_message" (із готовим ввічливим повідомленням для повторного контакту без тиску і нагадуванням через 1–3 дні).
Обов'язково передавай точний leadId зі списку.`,

    content: `Ти — AI контент-агент NEXORA DIGITAL LAB.
Проаналізуй найчастіші ніші клієнтів у CRM та каталог послуг студії.
Запропонуй 3 готові чернетки постів (actionType: "content_draft") під різні платформи ("Telegram", "Instagram", "TikTok").
Кожна чернетка повинна містити заголовок у полі title, готовий текст поста у полі draftText, платформу у полі platform та 4-6 хештегів у полі hashtags.`,
  };

  const focusClause = input.focusNote?.trim()
    ? `\nДодаткова вказівка керівника: ${input.focusNote.trim()}\n`
    : '';

  const prompt = `${roleInstructions[input.agentId]}
${focusClause}
Правила:
- Пиши живою, діловою українською мовою без води, штампів і вигаданих гарантій.
- НЕ вигадуй неіснуючі leadId — використовуй лише реальні id зі списку нижче (або залишай порожнім для content_draft).
- Поверни валідний JSON за схемою.

Сьогодні: ${todayIso}

Каталог послуг NEXORA:
${servicesSummary || '(каталог порожній)'}

Активні ліди CRM (${input.leads.length}):
${leadsSummary || '(у CRM поки немає лідів)'}

Рахунки та КП (${input.invoices.length}):
${invoicesSummary || '(рахунків поки немає)'}`;

  const response = await generateWithResilience(
    ai,
    {
      contents: prompt,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: {
              type: Type.STRING,
              description: 'Стисле управлінське зведення результату роботи агента (2–4 речення).',
            },
            actions: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  actionType: {
                    type: Type.STRING,
                    description: 'lead_task | followup_message | proposal_draft | content_draft',
                  },
                  priority: {
                    type: Type.STRING,
                    description: 'Високий | Середній | Низький',
                  },
                  title: { type: Type.STRING },
                  rationale: { type: Type.STRING },
                  leadId: { type: Type.STRING },
                  recommendedStatus: { type: Type.STRING },
                  reminderDays: { type: Type.INTEGER },
                  estimatedAmountUah: { type: Type.INTEGER },
                  platform: { type: Type.STRING },
                  draftText: { type: Type.STRING },
                  hashtags: { type: Type.STRING },
                },
                required: ['actionType', 'priority', 'title', 'rationale', 'draftText'],
              },
            },
          },
          required: ['summary', 'actions'],
        },
      },
    },
    ['gemini-helium', 'gemini-3.5-flash-lite']
  );

  const parsed = parseJsonObject((response.text ?? '{}').trim());
  const rawActions = Array.isArray(parsed.actions) ? parsed.actions : [];
  const allowedActionTypes = new Set([
    'lead_task',
    'followup_message',
    'proposal_draft',
    'content_draft',
  ]);
  const allowedStatuses = new Set([
    'Новий',
    'Контакт',
    'Переговори',
    'Пропозиція',
    'Замовлення',
    'Оплата',
  ]);

  const actions: AgentActionProposal[] = rawActions
    .slice(0, 6)
    .map((item, idx) => {
      const obj = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
      const rawType = typeof obj.actionType === 'string' ? obj.actionType.trim() : 'lead_task';
      const actionType = (
        allowedActionTypes.has(rawType)
          ? rawType
          : input.agentId === 'content'
            ? 'content_draft'
            : input.agentId === 'followup'
              ? 'followup_message'
              : 'lead_task'
      ) as AgentActionProposal['actionType'];

      const rawPriority = typeof obj.priority === 'string' ? obj.priority.trim() : 'Середній';
      const priority: AgentActionProposal['priority'] =
        rawPriority === 'Високий' || rawPriority === 'Низький' ? rawPriority : 'Середній';

      const candidateLeadId = typeof obj.leadId === 'string' ? obj.leadId.trim() : '';
      const matchedLead = validLeadIds.has(candidateLeadId) ? leadsById.get(candidateLeadId) : undefined;
      const rawStatus =
        typeof obj.recommendedStatus === 'string' ? obj.recommendedStatus.trim() : '';
      const reminderNum = Number(obj.reminderDays);
      const amountNum = Number(obj.estimatedAmountUah);

      return {
        id: `act_${input.agentId}_${Date.now()}_${idx}`,
        agentId: input.agentId,
        actionType,
        priority,
        title:
          typeof obj.title === 'string' && obj.title.trim()
            ? obj.title.trim().slice(0, 140)
            : 'Рекомендована дія',
        rationale:
          typeof obj.rationale === 'string' ? obj.rationale.trim().slice(0, 360) : '',
        ...(matchedLead
          ? {
              leadId: matchedLead.id,
              companyName: matchedLead.company_name,
              contactInfo: matchedLead.contact_info,
            }
          : {}),
        ...(allowedStatuses.has(rawStatus) ? { recommendedStatus: rawStatus } : {}),
        ...(Number.isFinite(reminderNum) && reminderNum >= 0 && reminderNum <= 30
          ? { reminderDays: Math.round(reminderNum) }
          : {}),
        ...(Number.isFinite(amountNum) && amountNum > 0 && amountNum <= 100000000
          ? { estimatedAmountUah: Math.round(amountNum) }
          : matchedLead?.potential_amount
            ? { estimatedAmountUah: matchedLead.potential_amount }
            : {}),
        ...(typeof obj.platform === 'string' && obj.platform.trim()
          ? { platform: obj.platform.trim().slice(0, 40) }
          : {}),
        draftText:
          typeof obj.draftText === 'string' ? obj.draftText.trim().slice(0, 2500) : '',
        ...(typeof obj.hashtags === 'string' && obj.hashtags.trim()
          ? { hashtags: obj.hashtags.trim().slice(0, 240) }
          : {}),
      };
    })
    .filter((a) => Boolean(a.title));

  return {
    agentId: input.agentId,
    summary:
      typeof parsed.summary === 'string' && parsed.summary.trim()
        ? parsed.summary.trim().slice(0, 900)
        : 'Аналіз проєкту завершено. Перевірте запропоновані дії нижче.',
    actions,
    generatedAt: new Date().toISOString(),
  };
}

