import type { LeadItem } from '../types';

export interface ParsedContactRow {
  rowKey: string;
  company_name: string;
  contact_name: string;
  contact_info: string;
  category: string;
  needs: string;
  potential_amount: number;
  isDuplicate: boolean;
  duplicateReason?: string;
}

export interface ContactImportDefaults {
  category: string;
  potentialAmount: number;
  source: string;
  nextAction: string;
}

function stripBom(text: string): string {
  return text.replace(/^\uFEFF/, '');
}

function cleanCell(val: string | undefined): string {
  return (val || '').replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
}

function normalizePhoneDigits(value: string): string {
  const match = value.match(/(?:\+?\d[\d\s\-()]{8,16}\d)/);
  if (!match) return '';
  const digits = match[0].replace(/[^\d]/g, '');
  if (digits.length === 10 && digits.startsWith('0')) return `38${digits}`;
  if (digits.length >= 10 && digits.length <= 15) return digits;
  return '';
}

function extractEmail(value: string): string {
  const m = value.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
  return m ? m[0].toLowerCase() : '';
}

function extractHandle(value: string): string {
  const withoutEmail = value.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, ' ');
  const tgUrl = withoutEmail.match(/(?:t\.me|telegram\.me)\/([a-zA-Z0-9_]{4,})/i);
  if (tgUrl) return tgUrl[1].toLowerCase();
  const at = withoutEmail.match(/(?:^|[\s,;:(])@([a-zA-Z0-9_]{4,})/i);
  return at ? at[1].toLowerCase() : '';
}

function extractAmount(raw: string, fallback: number): number {
  if (!raw) return fallback;
  const cleaned = raw.replace(/\s+/g, '').replace(',', '.');
  const m = cleaned.match(/\d+(?:\.\d+)?/);
  if (!m) return fallback;
  const n = Math.round(Number(m[0]));
  return Number.isFinite(n) && n >= 0 && n <= 100000000 ? n : fallback;
}

function buildDuplicateIndex(existingLeads: LeadItem[]) {
  const phones = new Set<string>();
  const emails = new Set<string>();
  const handles = new Set<string>();
  const companies = new Set<string>();

  for (const l of existingLeads) {
    const info = l.contact_info || '';
    const ph = normalizePhoneDigits(info);
    if (ph) phones.add(ph);
    const em = extractEmail(info);
    if (em) emails.add(em);
    const h = extractHandle(info);
    if (h) handles.add(h);
    const comp = (l.company_name || '').trim().toLowerCase();
    if (comp) companies.add(comp);
  }

  return { phones, emails, handles, companies };
}

function findDuplicateReason(
  row: { company_name: string; contact_info: string },
  idx: ReturnType<typeof buildDuplicateIndex>
): string | undefined {
  const ph = normalizePhoneDigits(row.contact_info);
  if (ph && idx.phones.has(ph)) return 'Телефон уже є в CRM';
  const em = extractEmail(row.contact_info);
  if (em && idx.emails.has(em)) return 'Email уже є в CRM';
  const h = extractHandle(row.contact_info);
  if (h && idx.handles.has(h)) return 'Telegram/нік уже є в CRM';
  const comp = row.company_name.trim().toLowerCase();
  if (comp && idx.companies.has(comp)) return 'Компанія вже є в CRM';
  return undefined;
}

function registerSeen(
  row: { company_name: string; contact_info: string },
  idx: ReturnType<typeof buildDuplicateIndex>
) {
  const ph = normalizePhoneDigits(row.contact_info);
  if (ph) idx.phones.add(ph);
  const em = extractEmail(row.contact_info);
  if (em) idx.emails.add(em);
  const h = extractHandle(row.contact_info);
  if (h) idx.handles.add(h);
  const comp = row.company_name.trim().toLowerCase();
  if (comp) idx.companies.add(comp);
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      out.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.map(cleanCell);
}

function detectDelimiter(sampleLine: string): string {
  const counts = [
    { delim: ';', count: (sampleLine.match(/;/g) || []).length },
    { delim: '\t', count: (sampleLine.match(/\t/g) || []).length },
    { delim: ',', count: (sampleLine.match(/,/g) || []).length },
  ];
  counts.sort((a, b) => b.count - a.count);
  return counts[0].count > 0 ? counts[0].delim : ';';
}

type ColumnRole =
  | 'company'
  | 'contact_name'
  | 'phone'
  | 'email'
  | 'telegram'
  | 'instagram'
  | 'website'
  | 'contact_info'
  | 'category'
  | 'needs'
  | 'amount';

function detectColumnRole(header: string): ColumnRole | null {
  const h = header.toLowerCase().trim();
  if (!h) return null;
  if (/^(company|компанія|назва|організація|бізнес|заклад|organization|org|business|title|назва компанії)$/.test(h) || /компан|організ|company|business|store|salon|заклад/.test(h)) {
    return 'company';
  }
  if (/телеграм|telegram|\btg\b|тг/.test(h)) return 'telegram';
  if (/інста|instagram|\big\b|інст/.test(h)) return 'instagram';
  if (/email|e-mail|пошта|мейл|mail/.test(h)) return 'email';
  if (/тел|phone|tel|моб|whatsapp|viber|номер/.test(h)) return 'phone';
  if (/сайт|website|url|link|посилання|web/.test(h)) return 'website';
  if (/контактна особа|ім'?я|імя|піб|name|first name|given name|клієнт|менеджер|власник|директор/.test(h)) {
    return 'contact_name';
  }
  if (/контакт|contact/.test(h)) return 'contact_info';
  if (/категор|ніша|сфера|category|niche|industry|segment/.test(h)) return 'category';
  if (/сума|бюджет|чек|ціна|amount|budget|price|value/.test(h)) return 'amount';
  if (/потреб|нотат|комент|опис|запит|note|comment|need|desc|details/.test(h)) return 'needs';
  return null;
}

function parseVCardContacts(
  rawText: string,
  defaults: ContactImportDefaults,
  existingLeads: LeadItem[]
): ParsedContactRow[] {
  const idx = buildDuplicateIndex(existingLeads);
  const blocks = rawText.split(/BEGIN:VCARD/i).slice(1);
  const rows: ParsedContactRow[] = [];

  for (let i = 0; i < blocks.length; i++) {
    // Unfold RFC 6350 folded lines
    const unfolded = blocks[i].replace(/\r?\n[ \t]+/g, '');
    const lines = unfolded.split(/\r?\n/);

    let fn = '';
    let org = '';
    const phones: string[] = [];
    const emails: string[] = [];
    const urls: string[] = [];
    const notes: string[] = [];

    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;
      const key = line.slice(0, colonIdx).toUpperCase().split(';')[0];
      const val = cleanCell(line.slice(colonIdx + 1).replace(/\\n/gi, ' ').replace(/\\,/g, ',').replace(/\\;/g, ';'));
      if (!val) continue;

      if (key === 'FN' && !fn) fn = val;
      else if (key === 'ORG' && !org) org = val.split(';')[0].trim();
      else if (key === 'TEL' && phones.length < 2) phones.push(val);
      else if (key === 'EMAIL' && emails.length < 2) emails.push(val);
      else if (key === 'URL' && urls.length < 1) urls.push(val);
      else if (key === 'NOTE') notes.push(val);
    }

    const contactParts = [...phones, ...emails, ...urls].filter(Boolean);
    const contactInfo = contactParts.join(' · ').slice(0, 180);
    const companyName = (org || fn || contactParts[0] || '').slice(0, 160);
    const contactName = (fn || org || companyName).slice(0, 120);
    if (!companyName || !contactInfo) continue;

    const dupReason = findDuplicateReason({ company_name: companyName, contact_info: contactInfo }, idx);
    const row: ParsedContactRow = {
      rowKey: `vcf_${i}_${Date.now()}`,
      company_name: companyName,
      contact_name: contactName,
      contact_info: contactInfo,
      category: defaults.category.slice(0, 100),
      needs: notes.join(' ').slice(0, 1500),
      potential_amount: defaults.potentialAmount,
      isDuplicate: Boolean(dupReason),
      duplicateReason: dupReason,
    };
    if (!dupReason) registerSeen(row, idx);
    rows.push(row);
  }

  return rows;
}

function parseLineAsContact(
  line: string,
  defaults: ContactImportDefaults,
  rowIndex: number,
  idx: ReturnType<typeof buildDuplicateIndex>
): ParsedContactRow | null {
  const cleaned = cleanCell(line);
  if (!cleaned || cleaned.length < 3) return null;

  // Support delimited lines like "Company; +380...; @tg; Category; Needs"
  if (/[;\t]/.test(cleaned) || (cleaned.match(/,/g) || []).length >= 1) {
    const delim = detectDelimiter(cleaned);
    const parts = splitDelimitedLine(cleaned, delim).filter(Boolean);
    if (parts.length >= 2) {
      const contactTokens: string[] = [];
      const textTokens: string[] = [];
      let amount = defaults.potentialAmount;

      for (const p of parts) {
        const hasPhone = Boolean(normalizePhoneDigits(p));
        const hasEmail = Boolean(extractEmail(p));
        const hasHandle = p.startsWith('@') || /t\.me\/|instagram\.com\/|facebook\.com\//i.test(p);
        const hasUrl = /^https?:\/\//i.test(p);
        if (hasPhone || hasEmail || hasHandle || hasUrl) {
          contactTokens.push(p);
        } else if (/^\d{3,8}\s*(?:грн|₴|uah)?$/i.test(p)) {
          amount = extractAmount(p, defaults.potentialAmount);
        } else {
          textTokens.push(p);
        }
      }

      if (contactTokens.length > 0) {
        const companyName = (textTokens[0] || contactTokens[0]).slice(0, 160);
        const contactName = (textTokens[1] && textTokens[1].length < 60 ? textTokens[1] : companyName).slice(0, 120);
        const contactInfo = contactTokens.join(' · ').slice(0, 180);
        const needs = textTokens.slice(textTokens[1] ? 2 : 1).join(' · ').slice(0, 1500);
        const dupReason = findDuplicateReason({ company_name: companyName, contact_info: contactInfo }, idx);
        const row: ParsedContactRow = {
          rowKey: `row_${rowIndex}_${Date.now()}`,
          company_name: companyName,
          contact_name: contactName,
          contact_info: contactInfo,
          category: defaults.category.slice(0, 100),
          needs,
          potential_amount: amount,
          isDuplicate: Boolean(dupReason),
          duplicateReason: dupReason,
        };
        if (!dupReason) registerSeen(row, idx);
        return row;
      }
    }
  }

  // Fallback: single-line contact extraction (e.g. "Кав'ярня Боб +380671234567" or just "@mybiz")
  const email = extractEmail(cleaned);
  const phoneMatch = cleaned.match(/(?:\+?\d[\d\s\-()]{8,16}\d)/);
  const urlMatch = cleaned.match(/https?:\/\/[^\s,;]+/i);
  const handleMatch = cleaned.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, ' ').match(/(?:^|\s)@([a-zA-Z0-9_]{4,})/i);

  const contacts = [
    phoneMatch?.[0]?.trim(),
    email,
    handleMatch ? `@${handleMatch[1]}` : '',
    urlMatch?.[0],
  ].filter(Boolean) as string[];

  if (contacts.length === 0) return null;

  let label = cleaned;
  for (const c of contacts) {
    label = label.replace(c, ' ');
  }
  label = label.replace(/[;,|–—\-]+/g, ' ').replace(/\s+/g, ' ').trim();

  const contactInfo = contacts.join(' · ').slice(0, 180);
  const companyName = (label || contacts[0]).slice(0, 160);
  const dupReason = findDuplicateReason({ company_name: companyName, contact_info: contactInfo }, idx);
  const row: ParsedContactRow = {
    rowKey: `row_${rowIndex}_${Date.now()}`,
    company_name: companyName,
    contact_name: companyName.slice(0, 120),
    contact_info: contactInfo,
    category: defaults.category.slice(0, 100),
    needs: '',
    potential_amount: defaults.potentialAmount,
    isDuplicate: Boolean(dupReason),
    duplicateReason: dupReason,
  };
  if (!dupReason) registerSeen(row, idx);
  return row;
}

export function parseContactsText(
  rawInput: string,
  defaults: ContactImportDefaults,
  existingLeads: LeadItem[]
): ParsedContactRow[] {
  const text = stripBom(rawInput || '').trim();
  if (!text) return [];

  if (/BEGIN:VCARD/i.test(text)) {
    return parseVCardContacts(text, defaults, existingLeads);
  }

  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) return [];

  const delim = detectDelimiter(lines[0]);
  const firstCells = splitDelimitedLine(lines[0], delim);
  const mappedRoles = firstCells.map(detectColumnRole);
  const hasHeader =
    lines.length >= 2 &&
    firstCells.length >= 2 &&
    mappedRoles.filter((r) => r !== null).length >= 2;

  const idx = buildDuplicateIndex(existingLeads);
  const rows: ParsedContactRow[] = [];

  if (hasHeader) {
    for (let i = 1; i < lines.length; i++) {
      const cells = splitDelimitedLine(lines[i], delim);
      if (cells.every((c) => !c)) continue;

      let company = '';
      let contactName = '';
      const contactParts: string[] = [];
      let category = defaults.category;
      const needsParts: string[] = [];
      let amount = defaults.potentialAmount;

      for (let c = 0; c < cells.length; c++) {
        const val = cells[c];
        if (!val) continue;
        const role = mappedRoles[c];
        switch (role) {
          case 'company':
            if (!company) company = val;
            else needsParts.push(val);
            break;
          case 'contact_name':
            if (!contactName) contactName = val;
            break;
          case 'phone':
          case 'email':
          case 'contact_info':
            if (!contactParts.includes(val)) contactParts.push(val);
            break;
          case 'telegram':
            contactParts.push(
              val.startsWith('@') || val.includes('t.me') ? val : `@${val.replace(/^@/, '')}`
            );
            break;
          case 'instagram':
            contactParts.push(
              val.includes('instagram.com') ? val : `https://instagram.com/${val.replace(/^@/, '')}`
            );
            break;
          case 'website':
            contactParts.push(val);
            break;
          case 'category':
            category = val;
            break;
          case 'needs':
            needsParts.push(val);
            break;
          case 'amount':
            amount = extractAmount(val, defaults.potentialAmount);
            break;
          default:
            break;
        }
      }

      const contactInfo = contactParts.join(' · ').slice(0, 180);
      const companyName = (company || contactName || contactParts[0] || '').slice(0, 160);
      if (!companyName || !contactInfo) continue;

      const dupReason = findDuplicateReason({ company_name: companyName, contact_info: contactInfo }, idx);
      const row: ParsedContactRow = {
        rowKey: `csv_${i}_${Date.now()}`,
        company_name: companyName,
        contact_name: (contactName || companyName).slice(0, 120),
        contact_info: contactInfo,
        category: (category || defaults.category).slice(0, 100),
        needs: needsParts.join(' · ').slice(0, 1500),
        potential_amount: amount,
        isDuplicate: Boolean(dupReason),
        duplicateReason: dupReason,
      };
      if (!dupReason) registerSeen(row, idx);
      rows.push(row);
    }
    return rows;
  }

  for (let i = 0; i < lines.length; i++) {
    const parsed = parseLineAsContact(lines[i], defaults, i, idx);
    if (parsed) rows.push(parsed);
  }
  return rows;
}

export function buildContactsCsvTemplate(): string {
  const header = 'Компанія;Контактна особа;Телефон;Telegram;Email;Категорія;Сума;Потреби';
  const row1 =
    'Салон краси Aura;Олена;+380671234567;@aura_beauty;info@aura.ua;Салони краси;15000;Запис клієнтів у Telegram-боті';
  const row2 =
    'Кав\'ярня Ранкова;Максим;+380509876543;@rankova_coffee;;Ресторани та кафе;18000;Передзамовлення та програма лояльності';
  return `\uFEFF${header}\n${row1}\n${row2}\n`;
}

export function exportLeadsToCsv(leads: LeadItem[]): string {
  const escape = (v: unknown) => {
    const s = String(v ?? '').replace(/\r?\n/g, ' ');
    return `"${s.replace(/"/g, '""')}"`;
  };
  const header = [
    'Компанія',
    'Контактна особа',
    'Контакти',
    'Джерело',
    'Категорія',
    'Статус',
    'Сума (грн)',
    'Наступна дія',
    'Нагадування',
    'Потреби',
  ]
    .map(escape)
    .join(';');
  const body = leads.map((l) =>
    [
      l.company_name,
      l.contact_name,
      l.contact_info,
      l.source,
      l.category,
      l.status,
      l.potential_amount,
      l.next_action,
      l.reminder_at,
      l.needs,
    ]
      .map(escape)
      .join(';')
  );
  return `\uFEFF${[header, ...body].join('\n')}\n`;
}
