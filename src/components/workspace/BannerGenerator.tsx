import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Check,
  Download,
  Image as ImageIcon,
  Layout,
  Palette,
  RefreshCw,
  Send,
  Sparkles,
  Upload,
  Wand2,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';

export type BannerRatio = '1:1' | '9:16' | '16:9' | '3:4';
export type BannerThemeId = 'cyber' | 'violet' | 'emerald' | 'amber' | 'light';
export type BannerLayoutId = 'card' | 'bold' | 'split';

export interface BannerExternalSeed {
  badge?: string;
  headline?: string;
  subheadline?: string;
  bullets?: string[];
  ctaText?: string;
  hashtags?: string;
  seedKey?: number;
}

interface BannerGeneratorProps {
  token: string;
  imgbbConfigured?: boolean;
  externalSeed?: BannerExternalSeed | null;
  onUseInPost?: (payload: {
    imageDataUrl: string;
    title: string;
    caption: string;
    hashtags: string;
    platform: 'Instagram' | 'TikTok' | 'Telegram';
    fileName: string;
  }) => Promise<void> | void;
}

const RATIO_CONFIG: Record<
  BannerRatio,
  { label: string; platformHint: string; width: number; height: number; fileTag: string }
> = {
  '1:1': {
    label: '1:1 · 1080×1080',
    platformHint: 'Instagram / Meta Ads',
    width: 1080,
    height: 1080,
    fileTag: '1x1',
  },
  '9:16': {
    label: '9:16 · 1080×1920',
    platformHint: 'Stories / Reels / TikTok Ads',
    width: 1080,
    height: 1920,
    fileTag: '9x16',
  },
  '16:9': {
    label: '16:9 · 1920×1080',
    platformHint: 'Сайт / Telegram / FB Link',
    width: 1920,
    height: 1080,
    fileTag: '16x9',
  },
  '3:4': {
    label: '3:4 · 1080×1440',
    platformHint: 'Instagram Portrait',
    width: 1080,
    height: 1440,
    fileTag: '3x4',
  },
};

const THEMES: Record<
  BannerThemeId,
  {
    name: string;
    bgTop: string;
    bgBottom: string;
    glowA: string;
    glowB: string;
    accent: string;
    accentSecondary: string;
    textPrimary: string;
    textSecondary: string;
    cardBg: string;
    cardBorder: string;
    ctaTextColor: string;
    isLight?: boolean;
  }
> = {
  cyber: {
    name: 'Cyber Neon',
    bgTop: '#050A14',
    bgBottom: '#0B1B36',
    glowA: 'rgba(6, 182, 212, 0.34)',
    glowB: 'rgba(16, 185, 129, 0.24)',
    accent: '#06B6D4',
    accentSecondary: '#22D3EE',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    cardBg: 'rgba(12, 22, 42, 0.72)',
    cardBorder: 'rgba(34, 211, 238, 0.35)',
    ctaTextColor: '#04101B',
  },
  violet: {
    name: 'Electric Violet',
    bgTop: '#090617',
    bgBottom: '#1F1042',
    glowA: 'rgba(139, 92, 246, 0.38)',
    glowB: 'rgba(236, 72, 153, 0.25)',
    accent: '#A855F7',
    accentSecondary: '#EC4899',
    textPrimary: '#F8FAFC',
    textSecondary: '#E2D9F3',
    cardBg: 'rgba(22, 13, 46, 0.74)',
    cardBorder: 'rgba(168, 85, 247, 0.38)',
    ctaTextColor: '#FFFFFF',
  },
  emerald: {
    name: 'Emerald Growth',
    bgTop: '#041410',
    bgBottom: '#092B22',
    glowA: 'rgba(16, 185, 129, 0.36)',
    glowB: 'rgba(52, 211, 153, 0.22)',
    accent: '#10B981',
    accentSecondary: '#34D399',
    textPrimary: '#F0FDF4',
    textSecondary: '#BBF7D0',
    cardBg: 'rgba(6, 32, 25, 0.76)',
    cardBorder: 'rgba(52, 211, 153, 0.35)',
    ctaTextColor: '#031710',
  },
  amber: {
    name: 'Amber Promo',
    bgTop: '#120C06',
    bgBottom: '#2A1806',
    glowA: 'rgba(245, 158, 11, 0.36)',
    glowB: 'rgba(249, 115, 22, 0.26)',
    accent: '#F59E0B',
    accentSecondary: '#FB923C',
    textPrimary: '#FFFBEB',
    textSecondary: '#FDE68A',
    cardBg: 'rgba(33, 20, 8, 0.78)',
    cardBorder: 'rgba(245, 158, 11, 0.42)',
    ctaTextColor: '#180E03',
  },
  light: {
    name: 'Clean Light',
    bgTop: '#F8FAFC',
    bgBottom: '#E2E8F0',
    glowA: 'rgba(37, 99, 235, 0.16)',
    glowB: 'rgba(6, 182, 212, 0.16)',
    accent: '#2563EB',
    accentSecondary: '#0891B2',
    textPrimary: '#0F172A',
    textSecondary: '#334155',
    cardBg: 'rgba(255, 255, 255, 0.88)',
    cardBorder: 'rgba(37, 99, 235, 0.24)',
    ctaTextColor: '#FFFFFF',
    isLight: true,
  },
};

interface BannerPreset {
  id: string;
  label: string;
  badge: string;
  headline: string;
  subheadline: string;
  bullets: [string, string, string];
  ctaText: string;
  highlightTag: string;
  hashtags: string;
}

const NEXORA_PRESETS: BannerPreset[] = [
  {
    id: 'botcraft',
    label: 'Telegram-бот BotCraft',
    badge: 'BOTCRAFT · 24/7',
    headline: 'Telegram-бот та автозапис клієнтів під ключ',
    subheadline: 'Прийом замовлень, каталог і миттєва передача заявок у CRM без втрачених звернень.',
    bullets: [
      'Запуск готового бота за 5–8 днів',
      'Каталог товарів і кошик у Telegram',
      'Окупність з перших клієнтів (від 790 ₴/міс)',
    ],
    ctaText: 'Замовити бота',
    highlightTag: 'Від 790 ₴ / міс',
    hashtags: '#nexora #telegrambot #botcraft #автоматизація #бізнес',
  },
  {
    id: 'crm-ai',
    label: 'AI-CRM та продажі',
    badge: 'AI-АГЕНТ ПРОДАЖІВ',
    headline: 'Об’єднайте сайт, месенджери та CRM в одну систему',
    subheadline: 'Жоден лід не загубиться: автоматична кваліфікація, КП та доведення до оплати.',
    bullets: [
      'Миттєві сповіщення в Telegram',
      'Генерація персональних КП за 10 секунд',
      'Прозора воронка та контроль оплат',
    ],
    ctaText: 'Автоматизувати CRM',
    highlightTag: 'Запуск за 7 днів',
    hashtags: '#nexora #aicrm #продажі #автоматизаціябізнесу #crm',
  },
  {
    id: 'websites',
    label: 'Сайти під ключ',
    badge: 'WEB + CONVERSION',
    headline: 'Сучасний сайт, що стабільно приводить заявки',
    subheadline: 'Адаптивний дизайн, швидке завантаження, SEO-база та підключення аналітики Meta/Google.',
    bullets: [
      'Лендінги та корпоративні сайти під ключ',
      'Інтеграція форм із Telegram і CRM',
      'Готовність до запуску реклами з 1-го дня',
    ],
    ctaText: 'Отримати розрахунок',
    highlightTag: 'Від 10 000 ₴',
    hashtags: '#nexoradigitallab #розробкасайтів #лендінг #бізнес #діджитал',
  },
  {
    id: 'ads',
    label: 'Таргетована реклама',
    badge: 'META & TIKTOK ADS',
    headline: 'Стабільний потік клієнтів із Instagram та TikTok',
    subheadline: 'Налаштування кампаній, тестування креативів, UTM-відстеження заявок у реальному часі.',
    bullets: [
      'Воронка під вашу маржинальну нішу',
      'Регулярне оновлення рекламних банерів',
      'Зрозуміла вартість кожного ліда в CRM',
    ],
    ctaText: 'Запустити рекламу',
    highlightTag: 'Розрахунок за 24 год',
    hashtags: '#nexora #таргет #metaads #tiktokads #маркетинг',
  },
  {
    id: 'ecosystem',
    label: 'Комплексна платформа',
    badge: 'NEXORA DIGITAL LAB',
    headline: 'Повна цифрова інфраструктура для росту бізнесу',
    subheadline: 'Сайт + Telegram-бот + CRM + AI-помічник + таргет у єдиній екосистемі під ключ.',
    bullets: [
      'Єдина команда без десятка підрядників',
      'Автоматизація заявок і повторних продажів',
      'Підтримка та масштабування після запуску',
    ],
    ctaText: 'Залишити заявку',
    highlightTag: 'Запуск 5–14 днів',
    hashtags: '#nexoradigitallab #діджиталізація #сайти #чатботи #crm',
  },
];

const BUILTIN_BACKGROUNDS = [
  { id: 'none', label: 'Без фото (Чистий техно-градієнт)', path: '' },
  {
    id: 'main',
    label: 'Фон NEXORA Головна',
    path: '/src/assets/images/nexora_main_page_ad_square_1795702384362.jpg',
  },
  {
    id: 'bot',
    label: 'Фон BotCraft',
    path: '/src/assets/images/nexora_botcraft_ad_1795650410861.jpg',
  },
  {
    id: 'crm',
    label: 'Фон AI-CRM',
    path: '/src/assets/images/nexora_crm_ai_ad_1795650411067.jpg',
  },
  {
    id: 'eco',
    label: 'Фон Екосистема',
    path: '/src/assets/images/nexora_ecosystem_reels_1795650411386.jpg',
  },
];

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

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 4
): string[] {
  const clean = text.trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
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
  if (lines.length === maxLines && words.length > 0) {
    let last = lines[maxLines - 1];
    while (ctx.measureText(last + '…').width > maxWidth && last.length > 4) {
      last = last.slice(0, -1);
    }
    if (words.join(' ').length > lines.join(' ').length) {
      lines[maxLines - 1] = `${last.replace(/[.,;:\s]+$/, '')}…`;
    }
  }
  return lines;
}

export function BannerGenerator({
  token,
  imgbbConfigured = false,
  externalSeed,
  onUseInPost,
}: BannerGeneratorProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedBgImageRef = useRef<HTMLImageElement | null>(null);

  const [ratio, setRatio] = useState<BannerRatio>('1:1');
  const [themeId, setThemeId] = useState<BannerThemeId>('cyber');
  const [layoutId, setLayoutId] = useState<BannerLayoutId>('card');
  const [bgSource, setBgSource] = useState<string>('');
  const [bgDimming, setBgDimming] = useState<number>(72);

  const [badge, setBadge] = useState(NEXORA_PRESETS[0].badge);
  const [headline, setHeadline] = useState(NEXORA_PRESETS[0].headline);
  const [subheadline, setSubheadline] = useState(NEXORA_PRESETS[0].subheadline);
  const [bullet1, setBullet1] = useState(NEXORA_PRESETS[0].bullets[0]);
  const [bullet2, setBullet2] = useState(NEXORA_PRESETS[0].bullets[1]);
  const [bullet3, setBullet3] = useState(NEXORA_PRESETS[0].bullets[2]);
  const [ctaText, setCtaText] = useState(NEXORA_PRESETS[0].ctaText);
  const [highlightTag, setHighlightTag] = useState(NEXORA_PRESETS[0].highlightTag);
  const [brandLine, setBrandLine] = useState('NEXORA DIGITAL LAB · nexora-digital-lab.ai.studio');
  const [hashtags, setHashtags] = useState(NEXORA_PRESETS[0].hashtags);

  const [aiLoading, setAiLoading] = useState(false);
  const [uploadingPost, setUploadingPost] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bgImageReadyTick, setBgImageReadyTick] = useState(0);

  // Sync external seed (e.g. from AI Content Studio)
  useEffect(() => {
    if (!externalSeed) return;
    if (externalSeed.badge) setBadge(externalSeed.badge);
    if (externalSeed.headline) setHeadline(externalSeed.headline);
    if (externalSeed.subheadline) setSubheadline(externalSeed.subheadline);
    if (Array.isArray(externalSeed.bullets)) {
      if (externalSeed.bullets[0]) setBullet1(externalSeed.bullets[0]);
      if (externalSeed.bullets[1]) setBullet2(externalSeed.bullets[1]);
      if (externalSeed.bullets[2]) setBullet3(externalSeed.bullets[2]);
    }
    if (externalSeed.ctaText) setCtaText(externalSeed.ctaText);
    if (externalSeed.hashtags) setHashtags(externalSeed.hashtags);
    setStatusMsg('Текст із контент-студії підставлено в конструктор банера.');
  }, [externalSeed?.seedKey]);

  // Load background image if selected
  useEffect(() => {
    if (!bgSource) {
      loadedBgImageRef.current = null;
      setBgImageReadyTick((t) => t + 1);
      return;
    }
    let cancelled = false;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!cancelled) {
        loadedBgImageRef.current = img;
        setBgImageReadyTick((t) => t + 1);
      }
    };
    img.onerror = () => {
      if (!cancelled) {
        loadedBgImageRef.current = null;
        setBgImageReadyTick((t) => t + 1);
      }
    };
    img.src = bgSource;
    return () => {
      cancelled = true;
    };
  }, [bgSource]);

  // Render crisp high-resolution banner onto Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const cfg = RATIO_CONFIG[ratio];
    const W = cfg.width;
    const H = cfg.height;
    canvas.width = W;
    canvas.height = H;

    const theme = THEMES[themeId];
    const isWide = ratio === '16:9';
    const isTall = ratio === '9:16';

    // 1. Base gradient background
    const bgGrad = ctx.createLinearGradient(0, 0, W, H);
    bgGrad.addColorStop(0, theme.bgTop);
    bgGrad.addColorStop(1, theme.bgBottom);
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // 2. Optional background photo cover + scrim
    const bgImg = loadedBgImageRef.current;
    if (bgImg && bgImg.naturalWidth > 0 && bgImg.naturalHeight > 0) {
      const scale = Math.max(W / bgImg.naturalWidth, H / bgImg.naturalHeight);
      const drawW = bgImg.naturalWidth * scale;
      const drawH = bgImg.naturalHeight * scale;
      const dx = (W - drawW) / 2;
      const dy = (H - drawH) / 2;
      ctx.drawImage(bgImg, dx, dy, drawW, drawH);

      const scrimAlpha = Math.max(0.25, Math.min(0.95, bgDimming / 100));
      const scrimGrad = ctx.createLinearGradient(0, 0, isWide ? W : 0, isWide ? 0 : H);
      if (theme.isLight) {
        scrimGrad.addColorStop(0, `rgba(248, 250, 252, ${Math.min(0.96, scrimAlpha + 0.14)})`);
        scrimGrad.addColorStop(1, `rgba(226, 232, 240, ${scrimAlpha})`);
      } else {
        scrimGrad.addColorStop(0, `rgba(5, 10, 20, ${Math.min(0.95, scrimAlpha + 0.12)})`);
        scrimGrad.addColorStop(1, `rgba(8, 17, 36, ${Math.max(0.45, scrimAlpha - 0.08)})`);
      }
      ctx.fillStyle = scrimGrad;
      ctx.fillRect(0, 0, W, H);
    } else {
      // Decorative radial glows & geometric tech grid
      const glow1 = ctx.createRadialGradient(W * 0.85, H * 0.15, 20, W * 0.85, H * 0.15, W * 0.65);
      glow1.addColorStop(0, theme.glowA);
      glow1.addColorStop(1, 'transparent');
      ctx.fillStyle = glow1;
      ctx.fillRect(0, 0, W, H);

      const glow2 = ctx.createRadialGradient(W * 0.12, H * 0.88, 20, W * 0.12, H * 0.88, W * 0.55);
      glow2.addColorStop(0, theme.glowB);
      glow2.addColorStop(1, 'transparent');
      ctx.fillStyle = glow2;
      ctx.fillRect(0, 0, W, H);

      // Subtle architectural grid
      ctx.strokeStyle = theme.isLight ? 'rgba(15, 23, 42, 0.05)' : 'rgba(148, 163, 184, 0.07)';
      ctx.lineWidth = 1.5;
      const step = 72;
      for (let gx = 0; gx < W; gx += step) {
        ctx.beginPath();
        ctx.moveTo(gx, 0);
        ctx.lineTo(gx, H);
        ctx.stroke();
      }
      for (let gy = 0; gy < H; gy += step) {
        ctx.beginPath();
        ctx.moveTo(0, gy);
        ctx.lineTo(W, gy);
        ctx.stroke();
      }
    }

    // Outer subtle accent frame
    const pad = isWide ? 82 : 76;
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 2;
    drawRoundedRect(ctx, 26, 26, W - 52, H - 52, 28);
    ctx.stroke();

    // Top row: Brand pill + highlight price/term tag
    let cursorY = isTall ? 120 : pad;
    const contentW = isWide ? W - pad * 2 : W - pad * 2;

    // Brand badge pill
    const badgeLabel = (badge || 'NEXORA DIGITAL LAB').toUpperCase();
    ctx.font = '700 24px Inter, system-ui, -apple-system, sans-serif';
    const badgeMetrics = ctx.measureText(badgeLabel);
    const badgeW = Math.min(contentW * 0.62, badgeMetrics.width + 52);
    const badgeH = 52;

    ctx.fillStyle = theme.cardBg;
    drawRoundedRect(ctx, pad, cursorY, badgeW, badgeH, 26);
    ctx.fill();
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = theme.accentSecondary;
    ctx.beginPath();
    ctx.arc(pad + 24, cursorY + badgeH / 2, 6, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = theme.textPrimary;
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeLabel, pad + 42, cursorY + badgeH / 2 + 1, badgeW - 56);

    // Optional right highlight chip
    if (highlightTag.trim()) {
      ctx.font = '700 24px Inter, system-ui, -apple-system, sans-serif';
      const tagW = Math.min(360, ctx.measureText(highlightTag.trim()).width + 44);
      const tagX = W - pad - tagW;
      ctx.fillStyle = theme.accent;
      drawRoundedRect(ctx, tagX, cursorY, tagW, badgeH, 26);
      ctx.fill();
      ctx.fillStyle = theme.ctaTextColor;
      ctx.textAlign = 'center';
      ctx.fillText(highlightTag.trim(), tagX + tagW / 2, cursorY + badgeH / 2 + 1, tagW - 24);
      ctx.textAlign = 'left';
    }

    cursorY += badgeH + (isWide ? 44 : isTall ? 72 : 48);

    const bullets = [bullet1, bullet2, bullet3].map((b) => b.trim()).filter(Boolean);

    if (isWide) {
      // 16:9 Horizontal Split Composition
      const leftW = Math.round(contentW * 0.56);
      const rightX = pad + leftW + 48;
      const rightW = contentW - leftW - 48;

      // Left: Headline + Subheadline + CTA
      ctx.font = '800 66px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = theme.textPrimary;
      ctx.textBaseline = 'top';
      const headLines = wrapTextLines(ctx, headline, leftW, 3);
      for (const line of headLines) {
        ctx.fillText(line, pad, cursorY);
        cursorY += 78;
      }

      cursorY += 18;
      ctx.font = '500 32px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = theme.textSecondary;
      const subLines = wrapTextLines(ctx, subheadline, leftW, 3);
      for (const line of subLines) {
        ctx.fillText(line, pad, cursorY);
        cursorY += 44;
      }

      // CTA Button on left bottom
      const ctaY = H - pad - 146;
      const ctaLabel = (ctaText || 'Залишити заявку').trim();
      ctx.font = '800 32px Inter, system-ui, -apple-system, sans-serif';
      const ctaBtnW = Math.min(leftW, Math.max(340, ctx.measureText(ctaLabel).width + 96));
      const ctaBtnH = 88;
      const ctaGrad = ctx.createLinearGradient(pad, ctaY, pad + ctaBtnW, ctaY);
      ctaGrad.addColorStop(0, theme.accent);
      ctaGrad.addColorStop(1, theme.accentSecondary);
      ctx.fillStyle = ctaGrad;
      drawRoundedRect(ctx, pad, ctaY, ctaBtnW, ctaBtnH, 20);
      ctx.fill();

      ctx.fillStyle = theme.ctaTextColor;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'center';
      ctx.fillText(`${ctaLabel} →`, pad + ctaBtnW / 2, ctaY + ctaBtnH / 2 + 1, ctaBtnW - 32);
      ctx.textAlign = 'left';

      // Right card: Bullets or Bold Accent Visual Box
      const cardY = pad + badgeH + 44;
      const cardH = H - cardY - pad - 68;
      ctx.fillStyle = theme.cardBg;
      drawRoundedRect(ctx, rightX, cardY, rightW, cardH, 28);
      ctx.fill();
      ctx.strokeStyle = theme.cardBorder;
      ctx.lineWidth = 2;
      ctx.stroke();

      let itemY = cardY + 56;
      ctx.font = '700 26px Inter, system-ui, -apple-system, sans-serif';
      ctx.fillStyle = theme.accentSecondary;
      ctx.textBaseline = 'top';
      ctx.fillText(layoutId === 'bold' ? 'КЛЮЧОВИЙ РЕЗУЛЬТАТ' : 'ЩО ВХОДИТЬ У РІШЕННЯ:', rightX + 42, itemY);
      itemY += 62;

      for (const b of bullets) {
        // Check icon circle
        ctx.fillStyle = theme.accent;
        ctx.beginPath();
        ctx.arc(rightX + 58, itemY + 18, 16, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = theme.ctaTextColor;
        ctx.font = '800 20px Inter, system-ui, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('✓', rightX + 58, itemY + 19);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';

        ctx.font = '600 30px Inter, system-ui, -apple-system, sans-serif';
        ctx.fillStyle = theme.textPrimary;
        const bLines = wrapTextLines(ctx, b, rightW - 134, 2);
        for (const bl of bLines) {
          ctx.fillText(bl, rightX + 92, itemY);
          itemY += 40;
        }
        itemY += 30;
      }
    } else {
      // Vertical / Square Composition (1:1, 3:4, 9:16)
      const headFontSize = layoutId === 'bold' ? (isTall ? 78 : 68) : isTall ? 68 : 58;
      const headLineStep = headFontSize + 14;
      ctx.font = `800 ${headFontSize}px Inter, system-ui, -apple-system, sans-serif`;
      ctx.fillStyle = theme.textPrimary;
      ctx.textBaseline = 'top';
      const headLines = wrapTextLines(ctx, headline, contentW, isTall ? 4 : 3);
      for (const line of headLines) {
        ctx.fillText(line, pad, cursorY);
        cursorY += headLineStep;
      }

      // Accent bar
      cursorY += 20;
      ctx.fillStyle = theme.accent;
      drawRoundedRect(ctx, pad, cursorY, 130, 8, 4);
      ctx.fill();
      cursorY += 34;

      // Subheadline
      const subFontSize = isTall ? 36 : 31;
      ctx.font = `500 ${subFontSize}px Inter, system-ui, -apple-system, sans-serif`;
      ctx.fillStyle = theme.textSecondary;
      const subLines = wrapTextLines(ctx, subheadline, contentW, 3);
      for (const line of subLines) {
        ctx.fillText(line, pad, cursorY);
        cursorY += subFontSize + 14;
      }

      cursorY += isTall ? 54 : 34;

      // Feature Bullets Box (for 'card' and 'split', or compact for 'bold')
      if (bullets.length > 0 && layoutId !== 'bold') {
        const footerReserve = 240;
        const maxBoxH = Math.max(240, H - cursorY - footerReserve);
        const rowStep = isTall ? 92 : 76;
        const boxH = Math.min(maxBoxH, bullets.length * rowStep + 56);

        ctx.fillStyle = theme.cardBg;
        drawRoundedRect(ctx, pad, cursorY, contentW, boxH, 26);
        ctx.fill();
        ctx.strokeStyle = theme.cardBorder;
        ctx.lineWidth = 2;
        ctx.stroke();

        let bY = cursorY + 38;
        for (const b of bullets) {
          if (bY + 42 > cursorY + boxH - 16) break;
          ctx.fillStyle = theme.accent;
          ctx.beginPath();
          ctx.arc(pad + 44, bY + 18, 16, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = theme.ctaTextColor;
          ctx.font = '800 20px Inter, system-ui, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('✓', pad + 44, bY + 19);
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';

          ctx.fillStyle = theme.textPrimary;
          ctx.font = `600 ${isTall ? 32 : 28}px Inter, system-ui, sans-serif`;
          const bLines = wrapTextLines(ctx, b, contentW - 110, 2);
          ctx.fillText(bLines[0] || b, pad + 78, bY);
          bY += rowStep;
        }
      } else if (layoutId === 'bold' && bullets.length > 0) {
        // Bold mode: horizontal feature chips
        let chipX = pad;
        let chipY = cursorY + 12;
        ctx.font = '600 26px Inter, system-ui, -apple-system, sans-serif';
        for (const b of bullets) {
          const w = Math.min(contentW, ctx.measureText(b).width + 48);
          if (chipX + w > W - pad) {
            chipX = pad;
            chipY += 68;
          }
          ctx.fillStyle = theme.cardBg;
          drawRoundedRect(ctx, chipX, chipY, w, 54, 14);
          ctx.fill();
          ctx.strokeStyle = theme.cardBorder;
          ctx.lineWidth = 1.5;
          ctx.stroke();
          ctx.fillStyle = theme.textPrimary;
          ctx.textBaseline = 'middle';
          ctx.fillText(b, chipX + 24, chipY + 28, w - 40);
          chipX += w + 16;
        }
      }

      // CTA Button above footer
      const ctaY = H - (isTall ? 255 : 196);
      const ctaH = isTall ? 96 : 86;
      const ctaLabel = (ctaText || 'Залишити заявку').trim();
      ctx.font = `800 ${isTall ? 36 : 32}px Inter, system-ui, -apple-system, sans-serif`;
      const ctaW = Math.min(contentW, Math.max(440, ctx.measureText(ctaLabel).width + 120));

      const ctaGrad = ctx.createLinearGradient(pad, ctaY, pad + ctaW, ctaY);
      ctaGrad.addColorStop(0, theme.accent);
      ctaGrad.addColorStop(1, theme.accentSecondary);
      ctx.fillStyle = ctaGrad;
      drawRoundedRect(ctx, pad, ctaY, ctaW, ctaH, 22);
      ctx.fill();

      ctx.fillStyle = theme.ctaTextColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${ctaLabel} →`, pad + ctaW / 2, ctaY + ctaH / 2 + 1, ctaW - 40);
      ctx.textAlign = 'left';
    }

    // Bottom Brand Footer Bar
    const footerY = H - pad + 12;
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(pad, footerY - 22);
    ctx.lineTo(W - pad, footerY - 22);
    ctx.stroke();

    ctx.font = '700 22px Inter, system-ui, -apple-system, sans-serif';
    ctx.fillStyle = theme.textSecondary;
    ctx.textBaseline = 'middle';
    ctx.fillText(brandLine.trim() || 'NEXORA DIGITAL LAB', pad, footerY, contentW - 220);

    ctx.textAlign = 'right';
    ctx.fillStyle = theme.accentSecondary;
    ctx.fillText(cfg.label.split('·')[0].trim(), W - pad, footerY);
    ctx.textAlign = 'left';
  }, [
    ratio,
    themeId,
    layoutId,
    bgDimming,
    badge,
    headline,
    subheadline,
    bullet1,
    bullet2,
    bullet3,
    ctaText,
    highlightTag,
    brandLine,
    bgImageReadyTick,
  ]);

  function applyPreset(preset: BannerPreset) {
    setBadge(preset.badge);
    setHeadline(preset.headline);
    setSubheadline(preset.subheadline);
    setBullet1(preset.bullets[0]);
    setBullet2(preset.bullets[1]);
    setBullet3(preset.bullets[2]);
    setCtaText(preset.ctaText);
    setHighlightTag(preset.highlightTag);
    setHashtags(preset.hashtags);
    setStatusMsg(`Застосовано шаблон «${preset.label}».`);
    setErrorMsg(null);
  }

  function handleRandomizeStyle() {
    const themeKeys: BannerThemeId[] = ['cyber', 'violet', 'emerald', 'amber', 'light'];
    const layoutKeys: BannerLayoutId[] = ['card', 'bold', 'split'];
    const nextTheme =
      themeKeys[(themeKeys.indexOf(themeId) + 1) % themeKeys.length];
    const nextLayout =
      layoutKeys[(layoutKeys.indexOf(layoutId) + 1) % layoutKeys.length];
    setThemeId(nextTheme);
    setLayoutId(nextLayout);
    setStatusMsg(`Застосовано нову комбінацію: ${THEMES[nextTheme].name} · макет ${nextLayout}.`);
  }

  function handleBgFileUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setErrorMsg('Оберіть файл зображення (PNG, JPG або WebP).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setBgSource(reader.result);
        setLayoutId('split');
        setStatusMsg(`Власне фонове фото «${file.name}» завантажено на банер.`);
        setErrorMsg(null);
      }
    };
    reader.readAsDataURL(file);
  }

  function handleDownload(format: 'png' | 'jpeg') {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setErrorMsg(null);
    const mime = format === 'png' ? 'image/png' : 'image/jpeg';
    const ext = format === 'png' ? 'png' : 'jpg';
    const fileTag = RATIO_CONFIG[ratio].fileTag;
    const fileName = `nexora-banner-${fileTag}-${Date.now().toString().slice(-5)}.${ext}`;

    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setErrorMsg('Не вдалося сформувати файл для завантаження.');
          return;
        }
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = fileName;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(url), 1500);
        setStatusMsg(`Банер ${RATIO_CONFIG[ratio].label} збережено як ${fileName}.`);
      },
      mime,
      format === 'jpeg' ? 0.94 : undefined
    );
  }

  async function handleGenerateAiText() {
    if (!headline.trim() && !subheadline.trim()) {
      setErrorMsg('Введіть тему або заголовок, щоб AI адаптував текст під банер.');
      return;
    }
    setAiLoading(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await apiRequest<{
        badge: string;
        headline: string;
        subheadline: string;
        bullets: string[];
        ctaText: string;
        hashtags: string;
      }>('/api/content/banner-copy', {
        method: 'POST',
        token,
        body: {
          niche: headline.trim() || 'Автоматизація бізнесу NEXORA',
          offer: subheadline.trim(),
          format: ratio,
        },
      });
      setBadge(res.badge);
      setHeadline(res.headline);
      setSubheadline(res.subheadline);
      if (res.bullets[0]) setBullet1(res.bullets[0]);
      if (res.bullets[1]) setBullet2(res.bullets[1]);
      if (res.bullets[2]) setBullet3(res.bullets[2]);
      setCtaText(res.ctaText);
      setHashtags(res.hashtags);
      setStatusMsg('AI оновив тексти та переваги банера під обраний формат.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не вдалося згенерувати текст через AI.');
    } finally {
      setAiLoading(false);
    }
  }

  async function handlePushToPost() {
    if (!onUseInPost || !canvasRef.current) return;
    setUploadingPost(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const dataUrl = canvasRef.current.toDataURL('image/jpeg', 0.92);
      const caption = [
        headline,
        '',
        subheadline,
        '',
        [bullet1, bullet2, bullet3].filter(Boolean).map((b) => `• ${b}`).join('\n'),
        '',
        `${ctaText} — залишайте заявку на сайті або пишіть у повідомлення.`,
      ]
        .filter((line) => line !== undefined)
        .join('\n')
        .trim();

      await onUseInPost({
        imageDataUrl: dataUrl,
        title: headline,
        caption,
        hashtags,
        platform: 'Instagram',
        fileName: `nexora-banner-${RATIO_CONFIG[ratio].fileTag}`,
      });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не вдалося передати банер у пост.');
    } finally {
      setUploadingPost(false);
    }
  }

  return (
    <div className="p-6 rounded-xl border border-cyan-500/30 bg-white dark:bg-[#0C1322] space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Wand2 className="w-4 h-4 text-cyan-500" />
            Генератор рекламних банерів (PNG / JPG у повній якості)
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Створюйте унікальні банери під Instagram, TikTok, Telegram і Meta Ads та миттєво завантажуйте готові файли без повторень
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleRandomizeStyle}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-cyan-500" />
            Новий варіант оформлення
          </button>
          <button
            type="button"
            disabled={aiLoading}
            onClick={handleGenerateAiText}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            {aiLoading ? 'AI формує...' : 'AI-текст під тему'}
          </button>
        </div>
      </div>

      {/* Niche Quick Presets */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
          Швидкий пресет:
        </span>
        {NEXORA_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            onClick={() => applyPreset(preset)}
            className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] hover:border-cyan-500 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            {preset.label}
          </button>
        ))}
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg border border-red-500/40 bg-red-500/10 text-xs text-red-600 dark:text-red-300">
          {errorMsg}
        </div>
      )}
      {statusMsg && (
        <div className="p-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300">
          {statusMsg}
        </div>
      )}

      {/* Main Split: Controls + Live Canvas Preview */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Controls */}
        <div className="xl:col-span-6 space-y-4">
          {/* Format Selector */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
              Формат і пропорції банера
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {(Object.keys(RATIO_CONFIG) as BannerRatio[]).map((key) => {
                const cfg = RATIO_CONFIG[key];
                const active = ratio === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setRatio(key)}
                    className={`p-2.5 rounded-lg border text-left cursor-pointer transition-colors ${
                      active
                        ? 'border-cyan-500 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] text-slate-700 dark:text-slate-300 hover:border-slate-400'
                    }`}
                  >
                    <div className="text-xs font-bold font-mono">{cfg.label}</div>
                    <div className="text-[10px] opacity-80 truncate">{cfg.platformHint}</div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Theme & Layout */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                <Palette className="w-3.5 h-3.5 text-cyan-500" />
                Кольорова тема
              </label>
              <select
                value={themeId}
                onChange={(e) => setThemeId(e.target.value as BannerThemeId)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-medium text-slate-900 dark:text-white"
              >
                {(Object.keys(THEMES) as BannerThemeId[]).map((k) => (
                  <option key={k} value={k}>
                    {THEMES[k].name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                <Layout className="w-3.5 h-3.5 text-cyan-500" />
                Композиція макета
              </label>
              <select
                value={layoutId}
                onChange={(e) => setLayoutId(e.target.value as BannerLayoutId)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-medium text-slate-900 dark:text-white"
              >
                <option value="card">Картка оферу (заголовок + 3 переваги)</option>
                <option value="bold">Фокусний постер (крупний заголовок)</option>
                <option value="split">Фон із фото + контрастний текст</option>
              </select>
            </div>
          </div>

          {/* Background image selection or custom upload */}
          <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                <ImageIcon className="w-3.5 h-3.5 text-cyan-500" />
                Фонове зображення (опційно)
              </span>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded bg-white dark:bg-[#0C1322] border border-slate-300 dark:border-slate-700 hover:border-cyan-500 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                <Upload className="w-3 h-3 text-cyan-500" />
                Своє фото
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleBgFileUpload}
                  className="hidden"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {BUILTIN_BACKGROUNDS.map((bg) => (
                <button
                  key={bg.id}
                  type="button"
                  onClick={() => setBgSource(bg.path)}
                  className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer border ${
                    bgSource === bg.path
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0C1322] text-slate-600 dark:text-slate-300'
                  }`}
                >
                  {bg.label}
                </button>
              ))}
            </div>

            {bgSource && (
              <div className="flex items-center gap-3 pt-1">
                <span className="text-[11px] text-slate-500 whitespace-nowrap">
                  Затемнення фону: {bgDimming}%
                </span>
                <input
                  type="range"
                  min={30}
                  max={92}
                  value={bgDimming}
                  onChange={(e) => setBgDimming(Number(e.target.value))}
                  className="flex-1 accent-cyan-500"
                />
              </div>
            )}
          </div>

          {/* Text Fields */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Бейдж зверху
              </label>
              <input
                type="text"
                value={badge}
                onChange={(e) => setBadge(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Ціна / акцентна плашка справа
              </label>
              <input
                type="text"
                value={highlightTag}
                onChange={(e) => setHighlightTag(e.target.value)}
                placeholder="Від 790 ₴ / міс"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Головний заголовок банера
            </label>
            <input
              type="text"
              value={headline}
              onChange={(e) => setHeadline(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-semibold text-slate-900 dark:text-white"
            />
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
              Підзаголовок / опис оферу
            </label>
            <textarea
              rows={2}
              value={subheadline}
              onChange={(e) => setSubheadline(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
            />
          </div>

          <div className="space-y-2">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
              3 ключові переваги (пункти)
            </label>
            <div className="grid grid-cols-1 gap-2">
              <input
                type="text"
                value={bullet1}
                onChange={(e) => setBullet1(e.target.value)}
                placeholder="Перевага 1"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={bullet2}
                onChange={(e) => setBullet2(e.target.value)}
                placeholder="Перевага 2"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              />
              <input
                type="text"
                value={bullet3}
                onChange={(e) => setBullet3(e.target.value)}
                placeholder="Перевага 3"
                className="w-full px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Текст кнопки CTA
              </label>
              <input
                type="text"
                value={ctaText}
                onChange={(e) => setCtaText(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                Підпис бренду / домен внизу
              </label>
              <input
                type="text"
                value={brandLine}
                onChange={(e) => setBrandLine(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              />
            </div>
          </div>
        </div>

        {/* Right: Live High-Res Preview & Download Actions */}
        <div className="xl:col-span-6 space-y-4">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#060A14] flex flex-col items-center justify-center min-h-[380px]">
            <canvas
              ref={canvasRef}
              className="max-w-full max-h-[460px] w-auto h-auto rounded-lg shadow-xl border border-slate-300/60 dark:border-slate-700/60"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => handleDownload('jpeg')}
              className="flex-1 min-w-[160px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer"
            >
              <Download className="w-4 h-4" />
              Завантажити JPG ({RATIO_CONFIG[ratio].fileTag})
            </button>
            <button
              type="button"
              onClick={() => handleDownload('png')}
              className="flex-1 min-w-[160px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 bg-white dark:bg-[#060A14] text-slate-800 dark:text-slate-100 text-xs font-bold cursor-pointer"
            >
              <Download className="w-4 h-4 text-cyan-500" />
              Завантажити PNG
            </button>
          </div>

          {onUseInPost && (
            <button
              type="button"
              disabled={uploadingPost}
              onClick={handlePushToPost}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold cursor-pointer"
            >
              {imgbbConfigured ? <Check className="w-4 h-4" /> : <Send className="w-4 h-4" />}
              {uploadingPost
                ? 'Завантажуємо банер...'
                : imgbbConfigured
                  ? 'Завантажити банер в ImgBB CDN та підставити в форму публікації'
                  : 'Підставити текст банера в форму публікації (або завантажте JPG)'}
            </button>
          )}
          {onUseInPost && ratio === '9:16' && (
            <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
              Вертикальний JPG 9:16 підставляється для <strong>Instagram Stories</strong> (або перемкніть платформу на <strong>Telegram</strong> у формі). Для TikTok API потрібне відео <code className="font-mono">.mp4</code>, а для TikTok Ads Manager файл можна скачати кнопкою «Завантажити JPG» вище.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
