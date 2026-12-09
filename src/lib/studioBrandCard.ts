export interface StudioBrandCard {
  companyName: string;
  tagline: string;
  websiteUrl: string;
  phones: string;
  telegram: string;
  instagram: string;
  email: string;
  promoBannerId: 'auto' | 'main' | 'botcraft' | 'crm_ai' | 'ecosystem';
}

export interface PromoMiniBannerOption {
  id: 'main' | 'botcraft' | 'crm_ai' | 'ecosystem';
  label: string;
  badge: string;
  defaultOffer: string;
  imagePath: string;
  fileName: string;
}

export const PROMO_MINI_BANNERS: PromoMiniBannerOption[] = [
  {
    id: 'main',
    label: 'Головна NEXORA',
    badge: 'NEXORA DIGITAL LAB · ПІД КЛЮЧ',
    defaultOffer: 'Сайти, CRM, Telegram-боти та AI-продажі під ключ',
    imagePath: '/src/assets/images/nexora_main_page_ad_square_1795702384362.jpg',
    fileName: 'nexora-card-main.jpg',
  },
  {
    id: 'botcraft',
    label: 'Telegram-бот',
    badge: 'BOTCRAFT · 24/7',
    defaultOffer: 'Telegram-бот і автозапис клієнтів без рутини',
    imagePath: '/src/assets/images/nexora_botcraft_ad_1795650410861.jpg',
    fileName: 'nexora-card-botcraft.jpg',
  },
  {
    id: 'crm_ai',
    label: 'AI-CRM',
    badge: 'AI-АГЕНТ ПРОДАЖІВ',
    defaultOffer: 'CRM-система, AI-агент і миттєві КП клієнтам',
    imagePath: '/src/assets/images/nexora_crm_ai_ad_1795650411067.jpg',
    fileName: 'nexora-card-crm-ai.jpg',
  },
  {
    id: 'ecosystem',
    label: 'Екосистема',
    badge: 'WEB + BOT + ADS',
    defaultOffer: 'Комплексна цифрова інфраструктура для росту',
    imagePath: '/src/assets/images/nexora_ecosystem_reels_1795650411386.jpg',
    fileName: 'nexora-card-ecosystem.jpg',
  },
];

const STORAGE_KEY = 'nexora_studio_brand_card';
const SIGNATURE_DIVIDER = '——————————————';

export function getDefaultStudioBrandCard(fallbackSiteUrl?: string): StudioBrandCard {
  const browserOrigin =
    typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '';
  const cleanSite = (fallbackSiteUrl || browserOrigin || '').trim().replace(/\/+$/, '');
  return {
    companyName: 'NEXORA DIGITAL LAB',
    tagline: 'Технології. Автоматизація. Ріст.',
    websiteUrl: cleanSite,
    phones: '',
    telegram: '@nexora2026_admin_bot',
    instagram: '@nexoratreid',
    email: 'zennnbn162@gmail.com',
    promoBannerId: 'auto',
  };
}

export function loadStudioBrandCard(fallbackSiteUrl?: string): StudioBrandCard {
  const defaults = getDefaultStudioBrandCard(fallbackSiteUrl);
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<StudioBrandCard>;
    if (!parsed || typeof parsed !== 'object') return defaults;

    const savedSite = typeof parsed.websiteUrl === 'string' ? parsed.websiteUrl.trim() : '';
    const resolvedSite =
      savedSite && (!/ais-dev-|localhost|127\.0\.0\.1/i.test(savedSite) || !fallbackSiteUrl)
        ? savedSite
        : defaults.websiteUrl || savedSite;

    return {
      companyName:
        typeof parsed.companyName === 'string' && parsed.companyName.trim()
          ? parsed.companyName.trim()
          : defaults.companyName,
      tagline:
        typeof parsed.tagline === 'string' && parsed.tagline.trim()
          ? parsed.tagline.trim()
          : defaults.tagline,
      websiteUrl: resolvedSite,
      phones: typeof parsed.phones === 'string' ? parsed.phones.trim() : '',
      telegram:
        typeof parsed.telegram === 'string' && parsed.telegram.trim()
          ? parsed.telegram.trim()
          : defaults.telegram,
      instagram:
        typeof parsed.instagram === 'string' && parsed.instagram.trim()
          ? parsed.instagram.trim()
          : defaults.instagram,
      email:
        typeof parsed.email === 'string' && parsed.email.trim()
          ? parsed.email.trim()
          : defaults.email,
      promoBannerId:
        parsed.promoBannerId === 'main' ||
        parsed.promoBannerId === 'botcraft' ||
        parsed.promoBannerId === 'crm_ai' ||
        parsed.promoBannerId === 'ecosystem'
          ? parsed.promoBannerId
          : 'auto',
    };
  } catch {
    return defaults;
  }
}

export function saveStudioBrandCard(card: StudioBrandCard): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(card));
  } catch {
    // Ignore storage quota errors
  }
}

export function formatStudioSignature(card: StudioBrandCard): string {
  const lines: string[] = [
    SIGNATURE_DIVIDER,
    `${card.companyName}${card.tagline ? ` — ${card.tagline}` : ''}`,
  ];
  if (card.websiteUrl.trim()) {
    lines.push(`🌐 Сайт і деталі: ${card.websiteUrl.trim()}`);
  }
  if (card.phones.trim()) {
    lines.push(`📞 Тел. / Viber / WhatsApp: ${card.phones.trim()}`);
  }
  if (card.telegram.trim()) {
    lines.push(`✈️ Telegram: ${card.telegram.trim()}`);
  }
  if (card.instagram.trim()) {
    lines.push(`📸 Instagram: ${card.instagram.trim()}`);
  }
  if (card.email.trim()) {
    lines.push(`✉️ Email: ${card.email.trim()}`);
  }
  return lines.join('\n');
}

export function stripStudioSignature(text: string): string {
  const idx = text.indexOf(`\n${SIGNATURE_DIVIDER}\n`);
  if (idx !== -1) {
    return text.slice(0, idx).trimEnd();
  }
  if (text.startsWith(`${SIGNATURE_DIVIDER}\n`)) {
    return '';
  }
  return text;
}

export function appendStudioSignature(text: string, card: StudioBrandCard): string {
  const cleanBody = stripStudioSignature((text || '').trim());
  const sig = formatStudioSignature(card);
  if (!cleanBody) return sig;
  return `${cleanBody}\n\n${sig}`;
}

export function pickRecommendedMiniBanner(
  hintText: string,
  preferredId: StudioBrandCard['promoBannerId'] = 'auto'
): PromoMiniBannerOption {
  if (preferredId !== 'auto') {
    const exact = PROMO_MINI_BANNERS.find((b) => b.id === preferredId);
    if (exact) return exact;
  }
  const low = (hintText || '').toLowerCase();
  if (/бот|botcraft|telegram|шиномонтаж|сто|запис/i.test(low)) {
    return PROMO_MINI_BANNERS[1];
  }
  if (/crm|ai|агент|воронк|автоматизац/i.test(low)) {
    return PROMO_MINI_BANNERS[2];
  }
  if (/комплекс|екосистем|реклам|таргет|tiktok|instagram/i.test(low)) {
    return PROMO_MINI_BANNERS[3];
  }
  return PROMO_MINI_BANNERS[0];
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function wrapLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2
): string[] {
  const words = (text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) break;
      }
      current = word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) {
    let last = lines[maxLines - 1];
    while (ctx.measureText(`${last}…`).width > maxWidth && last.length > 4) {
      last = last.slice(0, -1);
    }
    lines[maxLines - 1] = `${last.replace(/[.,;:\s]+$/, '')}…`;
  }
  return lines;
}

export async function renderBrandedMiniBannerToCanvas(
  canvas: HTMLCanvasElement,
  params: {
    card: StudioBrandCard;
    banner: PromoMiniBannerOption;
    offerTitle: string;
    clientName?: string;
    budgetLabel?: string;
  }
): Promise<void> {
  const width = 1200;
  const height = 630;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Base dark gradient background
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#050914');
  bgGrad.addColorStop(0.55, '#0B172E');
  bgGrad.addColorStop(1, '#071D2F');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Try loading background creative thumbnail on right half
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image load failed'));
      el.src = params.banner.imagePath;
    });
    ctx.save();
    ctx.globalAlpha = 0.36;
    const scale = Math.max(width / img.width, height / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    ctx.drawImage(img, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
    ctx.restore();

    const maskGrad = ctx.createLinearGradient(0, 0, width, 0);
    maskGrad.addColorStop(0, 'rgba(5, 10, 22, 0.94)');
    maskGrad.addColorStop(0.65, 'rgba(5, 10, 22, 0.78)');
    maskGrad.addColorStop(1, 'rgba(6, 22, 40, 0.62)');
    ctx.fillStyle = maskGrad;
    ctx.fillRect(0, 0, width, height);
  } catch {
    // Fallback cleanly to cyber gradient without photo
  }

  // Ambient cyan glow orb
  const glow = ctx.createRadialGradient(980, 140, 20, 980, 140, 420);
  glow.addColorStop(0, 'rgba(6, 182, 212, 0.28)');
  glow.addColorStop(1, 'rgba(6, 182, 212, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  // Subtle card frame border
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.34)';
  ctx.lineWidth = 3;
  drawRoundedRect(ctx, 24, 24, width - 48, height - 48, 24);
  ctx.stroke();

  // Top bar: Brand + Badge + Budget Pill
  ctx.fillStyle = 'rgba(6, 182, 212, 0.16)';
  drawRoundedRect(ctx, 56, 56, 360, 40, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(34, 211, 238, 0.45)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#22D3EE';
  ctx.font = 'bold 18px Inter, system-ui, sans-serif';
  ctx.fillText(params.banner.badge, 74, 82);

  if (params.budgetLabel) {
    ctx.font = 'bold 20px ui-monospace, SFMono-Regular, monospace';
    const bText = params.budgetLabel;
    const bw = Math.min(340, ctx.measureText(bText).width + 40);
    ctx.fillStyle = '#06B6D4';
    drawRoundedRect(ctx, width - 56 - bw, 56, bw, 42, 10);
    ctx.fill();
    ctx.fillStyle = '#04101B';
    ctx.fillText(bText, width - 56 - bw + 20, 84);
  }

  // Brand Headline + Client Offer
  ctx.fillStyle = '#94A3B8';
  ctx.font = '600 20px Inter, system-ui, sans-serif';
  const prepLine = params.clientName
    ? `${params.card.companyName} · Пропозиція для ${params.clientName}`
    : `${params.card.companyName} · ${params.card.tagline}`;
  ctx.fillText(prepLine.slice(0, 74), 56, 146);

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '800 44px Inter, system-ui, sans-serif';
  const titleLines = wrapLines(ctx, params.offerTitle || params.banner.defaultOffer, width - 120, 2);
  let y = 208;
  for (const line of titleLines) {
    ctx.fillText(line, 56, y);
    y += 56;
  }

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '500 22px Inter, system-ui, sans-serif';
  ctx.fillText(
    'Сайти під ключ · Telegram-боти BotCraft · AI-CRM · Таргетована реклама',
    56,
    Math.max(y + 12, 310)
  );

  // Bottom Business Card Contact Strip
  ctx.fillStyle = 'rgba(8, 15, 30, 0.88)';
  drawRoundedRect(ctx, 56, 396, width - 112, 174, 18);
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.3)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#22D3EE';
  ctx.font = 'bold 17px Inter, system-ui, sans-serif';
  ctx.fillText('ПРЯМІ КОНТАКТИ СТУДІЇ', 84, 434);

  const siteDisplay = (params.card.websiteUrl || 'nexoradigitallab.com').replace(/^https?:\/\//i, '');
  const phoneDisplay = params.card.phones.trim() || 'Залиште номер на сайті або пишіть у Telegram';

  ctx.fillStyle = '#F8FAFC';
  ctx.font = 'bold 23px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(`🌐 ${siteDisplay.slice(0, 48)}`, 84, 476);

  ctx.fillStyle = '#34D399';
  ctx.font = 'bold 23px ui-monospace, SFMono-Regular, monospace';
  ctx.fillText(`📞 ${phoneDisplay.slice(0, 46)}`, 84, 518);

  ctx.fillStyle = '#CBD5E1';
  ctx.font = '600 19px Inter, system-ui, sans-serif';
  const bottomContacts = [
    params.card.telegram ? `Telegram: ${params.card.telegram}` : '',
    params.card.instagram ? `Instagram: ${params.card.instagram}` : '',
    params.card.email ? `Email: ${params.card.email}` : '',
  ]
    .filter(Boolean)
    .join('   ·   ');
  ctx.fillText(bottomContacts, 84, 552);
}
