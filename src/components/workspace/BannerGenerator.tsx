import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  BookmarkPlus,
  CalendarPlus,
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Layout,
  Palette,
  RefreshCw,
  RotateCcw,
  Send,
  Share2,
  Sparkles,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { apiRequest } from '../../lib/api';
import { loadStudioBrandCard } from '../../lib/studioBrandCard';
import { marketingOAuthClient } from '../../services/marketingOAuthClient';

export type BannerRatio = '1:1' | '9:16' | '16:9' | '3:4';
export type BannerThemeId = 'obsidian' | 'cobalt' | 'emerald' | 'graphite' | 'ivory';
export type BannerLayoutId = 'split' | 'editorial' | 'poster' | 'card';

export interface BannerExternalSeed {
  badge?: string;
  headline?: string;
  subheadline?: string;
  bullets?: string[];
  ctaText?: string;
  hashtags?: string;
  highlightTag?: string;
  seedKey?: number;
}

export interface BannerExportPayload {
  imageDataUrl: string;
  title: string;
  caption: string;
  hashtags: string;
  platform: 'Instagram' | 'TikTok' | 'Telegram';
  fileName: string;
}

interface SavedBannerRecord {
  id: string;
  createdAt: string;
  ratio: BannerRatio;
  themeId: BannerThemeId;
  layoutId: BannerLayoutId;
  bgSource: string;
  bgDimming: number;
  badge: string;
  headline: string;
  subheadline: string;
  bullet1: string;
  bullet2: string;
  bullet3: string;
  ctaText: string;
  highlightTag: string;
  brandLine: string;
  contactLine: string;
  hashtags: string;
  previewDataUrl: string;
}

interface BannerGeneratorProps {
  token: string;
  imgbbConfigured?: boolean;
  telegramReady?: boolean;
  telegramAdsVerified?: boolean;
  externalSeed?: BannerExternalSeed | null;
  onUseInPost?: (payload: BannerExportPayload) => Promise<void> | void;
  useInPostLabel?: string;
  onSaveToCalendar?: (payload: BannerExportPayload) => Promise<void> | void;
}

const SAVED_BANNERS_KEY = 'nexora_saved_banners_v1';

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
  '3:4': {
    label: '3:4 · 1080×1440',
    platformHint: 'Instagram Feed',
    width: 1080,
    height: 1440,
    fileTag: '3x4',
  },
  '9:16': {
    label: '9:16 · 1080×1920',
    platformHint: 'Stories / Reels / TikTok',
    width: 1080,
    height: 1920,
    fileTag: '9x16',
  },
  '16:9': {
    label: '16:9 · 1920×1080',
    platformHint: 'Telegram / Сайт / FB',
    width: 1920,
    height: 1080,
    fileTag: '16x9',
  },
};

interface ThemeSpec {
  name: string;
  bgTop: string;
  bgBottom: string;
  surface: string;
  surfaceBorder: string;
  glowA: string;
  glowB: string;
  accent: string;
  accentSecondary: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  ctaTextColor: string;
  gridColor: string;
  isLight?: boolean;
}

const THEMES: Record<BannerThemeId, ThemeSpec> = {
  obsidian: {
    name: 'NEXORA Obsidian',
    bgTop: '#060A14',
    bgBottom: '#0C162B',
    surface: 'rgba(13, 23, 44, 0.84)',
    surfaceBorder: 'rgba(56, 189, 248, 0.26)',
    glowA: 'rgba(6, 182, 212, 0.24)',
    glowB: 'rgba(37, 99, 235, 0.18)',
    accent: '#06B6D4',
    accentSecondary: '#38BDF8',
    textPrimary: '#F8FAFC',
    textSecondary: '#CBD5E1',
    textMuted: '#94A3B8',
    ctaTextColor: '#04111E',
    gridColor: 'rgba(148, 163, 184, 0.06)',
  },
  cobalt: {
    name: 'Royal Cobalt',
    bgTop: '#070B1A',
    bgBottom: '#121D3D',
    surface: 'rgba(17, 27, 58, 0.84)',
    surfaceBorder: 'rgba(96, 165, 250, 0.28)',
    glowA: 'rgba(59, 130, 246, 0.28)',
    glowB: 'rgba(6, 182, 212, 0.18)',
    accent: '#3B82F6',
    accentSecondary: '#60A5FA',
    textPrimary: '#F8FAFC',
    textSecondary: '#DBEAFE',
    textMuted: '#93C5FD',
    ctaTextColor: '#FFFFFF',
    gridColor: 'rgba(147, 197, 253, 0.06)',
  },
  emerald: {
    name: 'Emerald Studio',
    bgTop: '#04110D',
    bgBottom: '#08251D',
    surface: 'rgba(8, 34, 26, 0.85)',
    surfaceBorder: 'rgba(52, 211, 153, 0.26)',
    glowA: 'rgba(16, 185, 129, 0.24)',
    glowB: 'rgba(6, 182, 212, 0.15)',
    accent: '#10B981',
    accentSecondary: '#34D399',
    textPrimary: '#F0FDF4',
    textSecondary: '#D1FAE5',
    textMuted: '#6EE7B7',
    ctaTextColor: '#031710',
    gridColor: 'rgba(110, 231, 183, 0.06)',
  },
  graphite: {
    name: 'Graphite Gold',
    bgTop: '#0D0C0B',
    bgBottom: '#1C1917',
    surface: 'rgba(28, 25, 23, 0.88)',
    surfaceBorder: 'rgba(245, 158, 11, 0.28)',
    glowA: 'rgba(245, 158, 11, 0.22)',
    glowB: 'rgba(234, 88, 12, 0.14)',
    accent: '#F59E0B',
    accentSecondary: '#FBBF24',
    textPrimary: '#FAFAF9',
    textSecondary: '#E7E5E4',
    textMuted: '#A8A29E',
    ctaTextColor: '#180E03',
    gridColor: 'rgba(231, 229, 228, 0.05)',
  },
  ivory: {
    name: 'Swiss Light',
    bgTop: '#F8FAFC',
    bgBottom: '#EEF2F6',
    surface: 'rgba(255, 255, 255, 0.94)',
    surfaceBorder: 'rgba(15, 23, 42, 0.12)',
    glowA: 'rgba(37, 99, 235, 0.10)',
    glowB: 'rgba(6, 182, 212, 0.08)',
    accent: '#2563EB',
    accentSecondary: '#0284C7',
    textPrimary: '#0F172A',
    textSecondary: '#334155',
    textMuted: '#64748B',
    ctaTextColor: '#FFFFFF',
    gridColor: 'rgba(15, 23, 42, 0.045)',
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
  defaultBg: string;
}

const NEXORA_PRESETS: BannerPreset[] = [
  {
    id: 'botcraft',
    label: 'Telegram-бот BotCraft',
    badge: 'BOTCRAFT · 24/7',
    headline: 'Telegram-бот та автозапис клієнтів під ключ',
    subheadline:
      'Прийом замовлень, каталог послуг і миттєва передача заявок у CRM без втрачених звернень.',
    bullets: [
      'Запуск готового сценарію за 5–8 днів',
      'Каталог товарів і запис прямо в Telegram',
      'Окупність із перших замовлень (від 790 ₴/міс)',
    ],
    ctaText: 'Замовити бота',
    highlightTag: 'Від 790 ₴ / міс',
    hashtags: '#nexora #telegrambot #botcraft #автоматизація #бізнес',
    defaultBg: '/src/assets/images/nexora_botcraft_ad_1795650410861.jpg',
  },
  {
    id: 'crm-ai',
    label: 'AI-CRM та продажі',
    badge: 'AI-АГЕНТ ПРОДАЖІВ',
    headline: 'Об’єднайте сайт, месенджери та CRM в одну систему',
    subheadline:
      'Жоден лід не губиться: автоматична кваліфікація, КП за 10 секунд і контроль оплат.',
    bullets: [
      'Миттєві сповіщення про заявки в Telegram',
      'Генерація персональних КП та рахунків',
      'Прозора воронка від ліда до оплати',
    ],
    ctaText: 'Автоматизувати CRM',
    highlightTag: 'Запуск за 7 днів',
    hashtags: '#nexora #aicrm #продажі #автоматизаціябізнесу #crm',
    defaultBg: '/src/assets/images/nexora_crm_ai_ad_1795650411067.jpg',
  },
  {
    id: 'websites',
    label: 'Сайти під ключ',
    badge: 'WEB + CONVERSION',
    headline: 'Сучасний сайт, що стабільно приводить заявки',
    subheadline:
      'Адаптивний дизайн, висока швидкість, SEO-структура та інтеграція форм із Telegram і CRM.',
    bullets: [
      'Лендінги та комерційні сайти під ключ',
      'Пряма передача заявок у CRM та Telegram',
      'Готовність до запуску реклами з 1-го дня',
    ],
    ctaText: 'Отримати розрахунок',
    highlightTag: 'Від 10 000 ₴',
    hashtags: '#nexoradigitallab #розробкасайтів #лендінг #бізнес #діджитал',
    defaultBg: '/src/assets/images/nexora_main_page_ad_square_1795702384362.jpg',
  },
  {
    id: 'ads',
    label: 'Таргетована реклама',
    badge: 'META & TIKTOK ADS',
    headline: 'Стабільний потік клієнтів із Instagram та TikTok',
    subheadline:
      'Налаштування кампаній, тестування креативів та UTM-відстеження кожного ліда у CRM.',
    bullets: [
      'Воронка під вашу маржинальну нішу',
      'Системне оновлення рекламних креативів',
      'Прозора вартість заявки в реальному часі',
    ],
    ctaText: 'Запустити рекламу',
    highlightTag: 'Розрахунок за 24 год',
    hashtags: '#nexora #таргет #metaads #tiktokads #маркетинг',
    defaultBg: '/src/assets/images/nexora_ecosystem_reels_1795650411386.jpg',
  },
  {
    id: 'ecosystem',
    label: 'Комплексна платформа',
    badge: 'NEXORA DIGITAL LAB',
    headline: 'Повна цифрова інфраструктура для росту бізнесу',
    subheadline:
      'Сайт + Telegram-бот + CRM + AI-помічник + таргет у єдиній екосистемі під ключ.',
    bullets: [
      'Єдина команда без десятка підрядників',
      'Автоматизація заявок і повторних продажів',
      'Підтримка та масштабування після запуску',
    ],
    ctaText: 'Залишити заявку',
    highlightTag: 'Запуск 5–14 днів',
    hashtags: '#nexoradigitallab #діджиталізація #сайти #чатботи #crm',
    defaultBg: '/src/assets/images/nexora_hero_studio_1795355843385.jpg',
  },
];

const BUILTIN_BACKGROUNDS = [
  {
    id: 'hero',
    label: 'Studio Hero',
    path: '/src/assets/images/nexora_hero_studio_1795355843385.jpg',
  },
  {
    id: 'main',
    label: 'Головна 1:1',
    path: '/src/assets/images/nexora_main_page_ad_square_1795702384362.jpg',
  },
  {
    id: 'wide',
    label: 'Промо 16:9',
    path: '/src/assets/images/nexora_main_page_hero_promo_1795702367653.jpg',
  },
  {
    id: 'bot',
    label: 'BotCraft',
    path: '/src/assets/images/nexora_botcraft_ad_1795650410861.jpg',
  },
  {
    id: 'showcase',
    label: 'Вітрина ботів',
    path: '/src/assets/images/botcraft_product_showcase_1795355843431.jpg',
  },
  {
    id: 'crm',
    label: 'AI-CRM',
    path: '/src/assets/images/nexora_crm_ai_ad_1795650411067.jpg',
  },
  {
    id: 'eco',
    label: 'Екосистема',
    path: '/src/assets/images/nexora_ecosystem_reels_1795650411386.jpg',
  },
  {
    id: 'mesh',
    label: 'Автоматизація',
    path: '/src/assets/images/nexora_automation_mesh_1795355842624.jpg',
  },
  {
    id: 'iot',
    label: 'Mobile & IoT',
    path: '/src/assets/images/nexora_mobile_iot_1795355843302.jpg',
  },
  {
    id: 'none',
    label: 'Без фото',
    path: '',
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
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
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

function drawImageCover(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  w: number,
  h: number
) {
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight);
  const drawW = img.naturalWidth * scale;
  const drawH = img.naturalHeight * scale;
  const dx = x + (w - drawW) / 2;
  const dy = y + (h - drawH) / 2;
  ctx.drawImage(img, dx, dy, drawW, drawH);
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

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      if (current) {
        lines.push(current);
        if (lines.length >= maxLines) {
          // Truncate gracefully only if more words remain
          let last = lines[maxLines - 1];
          while (ctx.measureText(`${last}…`).width > maxWidth && last.length > 4) {
            last = last.slice(0, -1);
          }
          lines[maxLines - 1] = `${last.replace(/[.,;:\s]+$/, '')}…`;
          return lines;
        }
      }
      current = word;
    }
  }
  if (current && lines.length < maxLines) {
    lines.push(current);
  }
  return lines;
}

function drawArchitecturalBackdrop(
  ctx: CanvasRenderingContext2D,
  W: number,
  H: number,
  theme: ThemeSpec
) {
  const bgGrad = ctx.createLinearGradient(0, 0, W, H);
  bgGrad.addColorStop(0, theme.bgTop);
  bgGrad.addColorStop(1, theme.bgBottom);
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, W, H);

  const glow1 = ctx.createRadialGradient(W * 0.88, H * 0.14, 20, W * 0.88, H * 0.14, W * 0.62);
  glow1.addColorStop(0, theme.glowA);
  glow1.addColorStop(1, 'transparent');
  ctx.fillStyle = glow1;
  ctx.fillRect(0, 0, W, H);

  const glow2 = ctx.createRadialGradient(W * 0.12, H * 0.86, 20, W * 0.12, H * 0.86, W * 0.5);
  glow2.addColorStop(0, theme.glowB);
  glow2.addColorStop(1, 'transparent');
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  ctx.strokeStyle = theme.gridColor;
  ctx.lineWidth = 1;
  const step = 90;
  for (let gx = step; gx < W; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, H);
    ctx.stroke();
  }
  for (let gy = step; gy < H; gy += step) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(W, gy);
    ctx.stroke();
  }
}

function drawFallbackGraphicFrame(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  theme: ThemeSpec,
  badge: string,
  highlightTag: string
) {
  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, 24);
  ctx.clip();

  const frameGrad = ctx.createLinearGradient(x, y, x + w, y + h);
  frameGrad.addColorStop(0, theme.isLight ? '#0F172A' : '#091428');
  frameGrad.addColorStop(1, theme.isLight ? '#1E293B' : '#050A14');
  ctx.fillStyle = frameGrad;
  ctx.fillRect(x, y, w, h);

  const glow = ctx.createRadialGradient(x + w * 0.72, y + h * 0.3, 12, x + w * 0.72, y + h * 0.3, w * 0.65);
  glow.addColorStop(0, theme.glowA);
  glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow;
  ctx.fillRect(x, y, w, h);

  // Clean geometric dashboard nodes
  const innerPad = Math.round(w * 0.08);
  const cardW = w - innerPad * 2;
  const barH = Math.max(44, Math.round(h * 0.14));

  ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
  drawRoundedRect(ctx, x + innerPad, y + innerPad, cardW, h - innerPad * 2, 16);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = theme.accent;
  drawRoundedRect(ctx, x + innerPad + 24, y + innerPad + 24, 14, barH * 0.5, 4);
  ctx.fill();

  ctx.fillStyle = '#F8FAFC';
  ctx.font = '700 26px "Plus Jakarta Sans", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(badge || 'NEXORA OS', x + innerPad + 54, y + innerPad + 24 + barH * 0.25, cardW - 80);

  if (highlightTag) {
    ctx.fillStyle = theme.accentSecondary;
    ctx.font = '700 44px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText(highlightTag, x + innerPad + 24, y + h * 0.55, cardW - 48);
  }

  // Metric bars
  const barY = y + h - innerPad - 58;
  const segments = [0.65, 0.85, 0.45];
  segments.forEach((ratio, idx) => {
    const sy = barY - idx * 24;
    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    drawRoundedRect(ctx, x + innerPad + 24, sy, cardW - 48, 10, 5);
    ctx.fill();
    ctx.fillStyle = idx === 0 ? theme.accent : theme.accentSecondary;
    drawRoundedRect(ctx, x + innerPad + 24, sy, (cardW - 48) * ratio, 10, 5);
    ctx.fill();
  });

  ctx.restore();

  ctx.strokeStyle = theme.surfaceBorder;
  ctx.lineWidth = 2;
  drawRoundedRect(ctx, x, y, w, h, 24);
  ctx.stroke();
}

function getDefaultBrandLine(): string {
  const card = loadStudioBrandCard();
  const cleanSite = (card.websiteUrl || '').replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  return cleanSite ? `${card.companyName} · ${cleanSite}` : card.companyName;
}

function getDefaultContactLine(): string {
  const card = loadStudioBrandCard();
  const parts = [card.phones.trim(), card.telegram.trim()].filter(Boolean);
  return parts.join(' · ') || '@nexora2026_admin_bot';
}

function loadSavedBanners(): SavedBannerRecord[] {
  try {
    const raw = localStorage.getItem(SAVED_BANNERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is SavedBannerRecord =>
        Boolean(item) && typeof item === 'object' && typeof item.id === 'string' && typeof item.previewDataUrl === 'string'
    );
  } catch {
    return [];
  }
}

export function BannerGenerator({
  token,
  imgbbConfigured = false,
  telegramReady = false,
  telegramAdsVerified = false,
  externalSeed,
  onUseInPost,
  useInPostLabel,
  onSaveToCalendar,
}: BannerGeneratorProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const loadedBgImageRef = useRef<HTMLImageElement | null>(null);

  const [ratio, setRatio] = useState<BannerRatio>('1:1');
  const [themeId, setThemeId] = useState<BannerThemeId>('obsidian');
  const [layoutId, setLayoutId] = useState<BannerLayoutId>('split');
  const [bgSource, setBgSource] = useState<string>(NEXORA_PRESETS[0].defaultBg);
  const [bgDimming, setBgDimming] = useState<number>(62);

  const [badge, setBadge] = useState(NEXORA_PRESETS[0].badge);
  const [headline, setHeadline] = useState(NEXORA_PRESETS[0].headline);
  const [subheadline, setSubheadline] = useState(NEXORA_PRESETS[0].subheadline);
  const [bullet1, setBullet1] = useState(NEXORA_PRESETS[0].bullets[0]);
  const [bullet2, setBullet2] = useState(NEXORA_PRESETS[0].bullets[1]);
  const [bullet3, setBullet3] = useState(NEXORA_PRESETS[0].bullets[2]);
  const [ctaText, setCtaText] = useState(NEXORA_PRESETS[0].ctaText);
  const [highlightTag, setHighlightTag] = useState(NEXORA_PRESETS[0].highlightTag);
  const [brandLine, setBrandLine] = useState<string>(() => getDefaultBrandLine());
  const [contactLine, setContactLine] = useState<string>(() => getDefaultContactLine());
  const [hashtags, setHashtags] = useState(NEXORA_PRESETS[0].hashtags);

  const [savedBanners, setSavedBanners] = useState<SavedBannerRecord[]>(() => loadSavedBanners());
  const [aiLoading, setAiLoading] = useState(false);
  const [uploadingPost, setUploadingPost] = useState(false);
  const [sendingTelegram, setSendingTelegram] = useState<'admin' | 'ads_group' | null>(null);
  const [savingCalendar, setSavingCalendar] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [bgImageReadyTick, setBgImageReadyTick] = useState(0);
  const [fontsTick, setFontsTick] = useState(0);

  // Ensure web fonts (Plus Jakarta Sans, Manrope, JetBrains Mono) are ready before drawing to Canvas
  useEffect(() => {
    let active = true;
    if (typeof document !== 'undefined' && 'fonts' in document) {
      document.fonts.ready.then(() => {
        if (active) setFontsTick((t) => t + 1);
      });
    }
    return () => {
      active = false;
    };
  }, []);

  // Persist saved banners gallery
  useEffect(() => {
    try {
      localStorage.setItem(SAVED_BANNERS_KEY, JSON.stringify(savedBanners));
    } catch {
      // Ignore storage quota errors
    }
  }, [savedBanners]);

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
    if (externalSeed.highlightTag) setHighlightTag(externalSeed.highlightTag);
    if (externalSeed.hashtags) setHashtags(externalSeed.hashtags);
    setStatusMsg('Текст із контент-студії перенесено в конструктор банера.');
    setErrorMsg(null);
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

  // High-craft Canvas rendering engine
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
    const isPortrait = ratio === '3:4';
    const bgImg = loadedBgImageRef.current;
    const hasBgImg = Boolean(bgImg && bgImg.naturalWidth > 0 && bgImg.naturalHeight > 0);
    const bullets = [bullet1, bullet2, bullet3].map((b) => b.trim()).filter(Boolean);

    const displayFont = '"Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
    const bodyFont = '"Manrope", system-ui, -apple-system, sans-serif';
    const monoFont = '"JetBrains Mono", ui-monospace, monospace';

    // Base architectural backdrop
    drawArchitecturalBackdrop(ctx, W, H, theme);

    const pad = isWide ? 76 : isTall ? 74 : 68;
    const footerH = isWide ? 64 : 68;
    const footerLineY = H - pad - footerH + 14;

    const drawFooter = (xStart: number, widthSpan: number) => {
      ctx.strokeStyle = theme.surfaceBorder;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(xStart, footerLineY);
      ctx.lineTo(xStart + widthSpan, footerLineY);
      ctx.stroke();

      const textY = footerLineY + 32;
      ctx.font = `700 ${isWide ? 22 : 21}px ${displayFont}`;
      ctx.fillStyle = theme.textPrimary;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(
        brandLine.trim() || 'NEXORA DIGITAL LAB',
        xStart,
        textY,
        Math.round(widthSpan * 0.62)
      );

      if (contactLine.trim()) {
        ctx.font = `600 ${isWide ? 20 : 19}px ${monoFont}`;
        ctx.fillStyle = theme.accentSecondary;
        ctx.textAlign = 'right';
        ctx.fillText(contactLine.trim(), xStart + widthSpan, textY, Math.round(widthSpan * 0.36));
        ctx.textAlign = 'left';
      }
    };

    const drawEyebrowHeader = (x: number, y: number, w: number): number => {
      const eyebrow = (badge || 'NEXORA DIGITAL LAB').trim().toUpperCase();
      ctx.font = `700 ${isWide ? 21 : 22}px ${monoFont}`;
      ctx.fillStyle = theme.accentSecondary;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';

      // Clean architectural accent mark instead of cheesy capsule pills
      ctx.fillStyle = theme.accent;
      ctx.fillRect(x, y + 8, 6, 26);

      ctx.fillStyle = theme.accentSecondary;
      ctx.fillText(eyebrow, x + 20, y + 21, Math.round(w * 0.64));

      if (highlightTag.trim()) {
        ctx.font = `700 ${isWide ? 23 : 24}px ${monoFont}`;
        const tag = highlightTag.trim();
        const tagW = Math.min(Math.round(w * 0.35), ctx.measureText(tag).width + 32);
        const tagX = x + w - tagW;
        ctx.fillStyle = theme.accent;
        drawRoundedRect(ctx, tagX, y, tagW, 42, 8);
        ctx.fill();
        ctx.fillStyle = theme.ctaTextColor;
        ctx.textAlign = 'center';
        ctx.fillText(tag, tagX + tagW / 2, y + 22, tagW - 18);
        ctx.textAlign = 'left';
      }

      ctx.strokeStyle = theme.surfaceBorder;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(x, y + 58);
      ctx.lineTo(x + w, y + 58);
      ctx.stroke();
      return y + 82;
    };

    const drawCtaButton = (x: number, y: number, w: number, h: number) => {
      const label = (ctaText || 'Залишити заявку').trim();
      const grad = ctx.createLinearGradient(x, y, x + w, y);
      grad.addColorStop(0, theme.accent);
      grad.addColorStop(1, theme.accentSecondary);
      ctx.fillStyle = grad;
      drawRoundedRect(ctx, x, y, w, h, 14);
      ctx.fill();

      ctx.fillStyle = theme.ctaTextColor;
      ctx.font = `800 ${isTall ? 32 : 29}px ${displayFont}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${label}  →`, x + w / 2, y + h / 2 + 1, w - 40);
      ctx.textAlign = 'left';
    };

    const drawStructuredBullets = (
      x: number,
      startY: number,
      maxY: number,
      w: number,
      fontSize: number
    ): number => {
      if (bullets.length === 0) return startY;
      const lineStep = fontSize + 10;
      let curY = startY;

      for (let i = 0; i < bullets.length; i++) {
        ctx.font = `600 ${fontSize}px ${bodyFont}`;
        const lines = wrapTextLines(ctx, bullets[i], w - 72, 2);
        const itemH = lines.length * lineStep + 18;
        if (curY + itemH > maxY) break;

        if (i > 0) {
          ctx.strokeStyle = theme.surfaceBorder;
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(x, curY - 8);
          ctx.lineTo(x + w, curY - 8);
          ctx.stroke();
          curY += 6;
        }

        ctx.font = `700 ${Math.max(18, fontSize - 4)}px ${monoFont}`;
        ctx.fillStyle = theme.accentSecondary;
        ctx.textBaseline = 'top';
        ctx.fillText(`0${i + 1}`, x, curY + 3);

        ctx.font = `600 ${fontSize}px ${bodyFont}`;
        ctx.fillStyle = theme.textPrimary;
        for (const l of lines) {
          ctx.fillText(l, x + 58, curY);
          curY += lineStep;
        }
        curY += 12;
      }
      return curY;
    };

    // -------------------------------------------------------------------------
    // LAYOUT 1: SPLIT SHOWCASE (Crisp framed artwork + clean typographic zone)
    // -------------------------------------------------------------------------
    if (layoutId === 'split') {
      if (isWide) {
        const gap = 52;
        const leftW = Math.round((W - pad * 2 - gap) * 0.54);
        const rightX = pad + leftW + gap;
        const rightW = W - pad - rightX;

        // Right Visual Frame (vivid, sharp, un-washed image)
        const frameH = H - pad * 2 - footerH - 12;
        if (hasBgImg && bgImg) {
          ctx.save();
          drawRoundedRect(ctx, rightX, pad, rightW, frameH, 22);
          ctx.clip();
          drawImageCover(ctx, bgImg, rightX, pad, rightW, frameH);

          // Subtle bottom gradient only for floating caption readability
          const imgOverlay = ctx.createLinearGradient(0, pad + frameH * 0.55, 0, pad + frameH);
          imgOverlay.addColorStop(0, 'rgba(6, 10, 20, 0)');
          imgOverlay.addColorStop(1, 'rgba(6, 10, 20, 0.86)');
          ctx.fillStyle = imgOverlay;
          ctx.fillRect(rightX, pad, rightW, frameH);

          if (highlightTag.trim()) {
            ctx.font = `700 24px ${monoFont}`;
            const tag = highlightTag.trim();
            const tw = Math.min(rightW - 48, ctx.measureText(tag).width + 36);
            ctx.fillStyle = theme.accent;
            drawRoundedRect(ctx, rightX + 28, pad + frameH - 76, tw, 46, 10);
            ctx.fill();
            ctx.fillStyle = theme.ctaTextColor;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(tag, rightX + 28 + tw / 2, pad + frameH - 52, tw - 16);
            ctx.textAlign = 'left';
          }
          ctx.restore();

          ctx.strokeStyle = theme.surfaceBorder;
          ctx.lineWidth = 2;
          drawRoundedRect(ctx, rightX, pad, rightW, frameH, 22);
          ctx.stroke();
        } else {
          drawFallbackGraphicFrame(ctx, rightX, pad, rightW, frameH, theme, badge, highlightTag);
        }

        // Left Editorial Copy Zone
        let curY = drawEyebrowHeader(pad, pad, leftW);

        ctx.font = `800 56px ${displayFont}`;
        ctx.fillStyle = theme.textPrimary;
        ctx.textBaseline = 'top';
        const headLines = wrapTextLines(ctx, headline, leftW, 3);
        for (const l of headLines) {
          ctx.fillText(l, pad, curY);
          curY += 68;
        }

        curY += 12;
        ctx.font = `500 27px ${bodyFont}`;
        ctx.fillStyle = theme.textSecondary;
        const subLines = wrapTextLines(ctx, subheadline, leftW, 2);
        for (const l of subLines) {
          ctx.fillText(l, pad, curY);
          curY += 38;
        }

        const ctaH = 78;
        const ctaY = footerLineY - ctaH - 26;
        curY += 24;
        drawStructuredBullets(pad, curY, ctaY - 18, leftW, 24);

        const ctaW = Math.min(leftW, 430);
        drawCtaButton(pad, ctaY, ctaW, ctaH);
        drawFooter(pad, W - pad * 2);
      } else {
        // Vertical / Square Split: Top Visual Window + Bottom High-Contrast Editorial Block
        const contentW = W - pad * 2;
        const mediaH = isTall ? 640 : isPortrait ? 470 : 356;
        const mediaY = pad;

        if (hasBgImg && bgImg) {
          ctx.save();
          drawRoundedRect(ctx, pad, mediaY, contentW, mediaH, 22);
          ctx.clip();
          drawImageCover(ctx, bgImg, pad, mediaY, contentW, mediaH);

          // Top subtle scrim for crisp eyebrow badge
          const topFade = ctx.createLinearGradient(0, mediaY, 0, mediaY + 120);
          topFade.addColorStop(0, 'rgba(6, 10, 20, 0.72)');
          topFade.addColorStop(1, 'rgba(6, 10, 20, 0)');
          ctx.fillStyle = topFade;
          ctx.fillRect(pad, mediaY, contentW, 120);

          // Top-left crisp studio eyebrow on image
          ctx.font = `700 20px ${monoFont}`;
          ctx.fillStyle = '#F8FAFC';
          ctx.textBaseline = 'middle';
          ctx.fillText((badge || 'NEXORA DIGITAL LAB').toUpperCase(), pad + 26, mediaY + 42, contentW * 0.56);

          if (highlightTag.trim()) {
            ctx.font = `700 22px ${monoFont}`;
            const tag = highlightTag.trim();
            const tw = Math.min(340, ctx.measureText(tag).width + 32);
            ctx.fillStyle = theme.accent;
            drawRoundedRect(ctx, pad + contentW - tw - 22, mediaY + 22, tw, 42, 8);
            ctx.fill();
            ctx.fillStyle = theme.ctaTextColor;
            ctx.textAlign = 'center';
            ctx.fillText(tag, pad + contentW - tw - 22 + tw / 2, mediaY + 44, tw - 16);
            ctx.textAlign = 'left';
          }
          ctx.restore();

          ctx.strokeStyle = theme.surfaceBorder;
          ctx.lineWidth = 2;
          drawRoundedRect(ctx, pad, mediaY, contentW, mediaH, 22);
          ctx.stroke();
        } else {
          drawFallbackGraphicFrame(ctx, pad, mediaY, contentW, mediaH, theme, badge, highlightTag);
        }

        let curY = mediaY + mediaH + (isTall ? 46 : 34);

        // Adaptive Headline size so nothing collides
        let headSize = isTall ? 56 : isPortrait ? 48 : 44;
        ctx.font = `800 ${headSize}px ${displayFont}`;
        let headLines = wrapTextLines(ctx, headline, contentW, 3);
        if (headLines.length >= 3) {
          headSize = isTall ? 50 : isPortrait ? 44 : 40;
          ctx.font = `800 ${headSize}px ${displayFont}`;
          headLines = wrapTextLines(ctx, headline, contentW, 3);
        }
        ctx.fillStyle = theme.textPrimary;
        ctx.textBaseline = 'top';
        for (const l of headLines) {
          ctx.fillText(l, pad, curY);
          curY += headSize + 10;
        }

        curY += 10;
        const subSize = isTall ? 28 : 24;
        ctx.font = `500 ${subSize}px ${bodyFont}`;
        ctx.fillStyle = theme.textSecondary;
        const subLines = wrapTextLines(ctx, subheadline, contentW, 2);
        for (const l of subLines) {
          ctx.fillText(l, pad, curY);
          curY += subSize + 10;
        }

        const ctaH = isTall ? 88 : 76;
        const ctaY = footerLineY - ctaH - 24;
        curY += 20;

        drawStructuredBullets(pad, curY, ctaY - 18, contentW, isTall ? 27 : 23);
        drawCtaButton(pad, ctaY, contentW, ctaH);
        drawFooter(pad, contentW);
      }
      return;
    }

    // -------------------------------------------------------------------------
    // Full-canvas scrim if background photo is active on editorial/poster/card
    // -------------------------------------------------------------------------
    if (hasBgImg && bgImg) {
      drawImageCover(ctx, bgImg, 0, 0, W, H);
      const scrimAlpha = Math.max(0.35, Math.min(0.95, bgDimming / 100));
      const scrimGrad =
        layoutId === 'poster'
          ? ctx.createLinearGradient(0, 0, 0, H)
          : ctx.createLinearGradient(0, 0, isWide ? W : 0, isWide ? 0 : H);

      if (theme.isLight) {
        scrimGrad.addColorStop(0, `rgba(248, 250, 252, ${Math.min(0.97, scrimAlpha + 0.16)})`);
        scrimGrad.addColorStop(1, `rgba(241, 245, 249, ${Math.min(0.95, scrimAlpha + 0.08)})`);
      } else if (layoutId === 'poster') {
        scrimGrad.addColorStop(0, `rgba(6, 10, 20, ${Math.max(0.36, scrimAlpha - 0.18)})`);
        scrimGrad.addColorStop(0.5, `rgba(6, 10, 20, ${scrimAlpha})`);
        scrimGrad.addColorStop(1, `rgba(6, 10, 20, ${Math.min(0.97, scrimAlpha + 0.24)})`);
      } else {
        scrimGrad.addColorStop(0, `rgba(6, 10, 20, ${Math.min(0.96, scrimAlpha + 0.14)})`);
        scrimGrad.addColorStop(1, `rgba(8, 17, 36, ${Math.max(0.55, scrimAlpha)})`);
      }
      ctx.fillStyle = scrimGrad;
      ctx.fillRect(0, 0, W, H);
    }

    const contentW = W - pad * 2;

    // -------------------------------------------------------------------------
    // LAYOUT 2: EDITORIAL SWISS GRID
    // -------------------------------------------------------------------------
    if (layoutId === 'editorial') {
      let curY = drawEyebrowHeader(pad, pad, contentW);

      if (isWide) {
        const leftW = Math.round(contentW * 0.56);
        const rightX = pad + leftW + 52;
        const rightW = contentW - leftW - 52;

        ctx.font = `800 62px ${displayFont}`;
        ctx.fillStyle = theme.textPrimary;
        ctx.textBaseline = 'top';
        const headLines = wrapTextLines(ctx, headline, leftW, 3);
        for (const l of headLines) {
          ctx.fillText(l, pad, curY);
          curY += 74;
        }

        curY += 16;
        ctx.fillStyle = theme.accent;
        ctx.fillRect(pad, curY, 4, 68);
        ctx.font = `500 29px ${bodyFont}`;
        ctx.fillStyle = theme.textSecondary;
        const subLines = wrapTextLines(ctx, subheadline, leftW - 26, 3);
        for (const l of subLines) {
          ctx.fillText(l, pad + 24, curY);
          curY += 40;
        }

        const ctaH = 82;
        const ctaY = footerLineY - ctaH - 28;
        drawCtaButton(pad, ctaY, Math.min(leftW, 440), ctaH);

        // Right Structured Spec Table
        const boxTop = pad + 82;
        const boxH = footerLineY - boxTop - 28;
        ctx.fillStyle = theme.surface;
        drawRoundedRect(ctx, rightX, boxTop, rightW, boxH, 18);
        ctx.fill();
        ctx.strokeStyle = theme.surfaceBorder;
        ctx.lineWidth = 1.5;
        ctx.stroke();

        ctx.font = `700 20px ${monoFont}`;
        ctx.fillStyle = theme.accentSecondary;
        ctx.textBaseline = 'top';
        ctx.fillText('КЛЮЧОВІ ПЕРЕВАГИ', rightX + 38, boxTop + 36);

        drawStructuredBullets(rightX + 38, boxTop + 92, boxTop + boxH - 28, rightW - 76, 27);
      } else {
        const headSize = isTall ? 64 : isPortrait ? 56 : 52;
        ctx.font = `800 ${headSize}px ${displayFont}`;
        ctx.fillStyle = theme.textPrimary;
        ctx.textBaseline = 'top';
        const headLines = wrapTextLines(ctx, headline, contentW, isTall ? 4 : 3);
        for (const l of headLines) {
          ctx.fillText(l, pad, curY);
          curY += headSize + 12;
        }

        curY += 18;
        ctx.fillStyle = theme.accent;
        ctx.fillRect(pad, curY + 4, 4, isTall ? 92 : 68);

        const subSize = isTall ? 32 : 27;
        ctx.font = `500 ${subSize}px ${bodyFont}`;
        ctx.fillStyle = theme.textSecondary;
        const subLines = wrapTextLines(ctx, subheadline, contentW - 28, 3);
        for (const l of subLines) {
          ctx.fillText(l, pad + 24, curY);
          curY += subSize + 12;
        }

        const ctaH = isTall ? 92 : 82;
        const ctaY = footerLineY - ctaH - 28;
        curY += isTall ? 42 : 28;

        if (bullets.length > 0 && curY + 120 < ctaY) {
          const panelH = Math.min(ctaY - curY - 24, bullets.length * (isTall ? 132 : 98) + 46);
          ctx.fillStyle = theme.surface;
          drawRoundedRect(ctx, pad, curY, contentW, panelH, 18);
          ctx.fill();
          ctx.strokeStyle = theme.surfaceBorder;
          ctx.lineWidth = 1.5;
          ctx.stroke();

          drawStructuredBullets(
            pad + 34,
            curY + 30,
            curY + panelH - 18,
            contentW - 68,
            isTall ? 29 : 25
          );
        }

        drawCtaButton(pad, ctaY, contentW, ctaH);
      }

      drawFooter(pad, contentW);
      return;
    }

    // -------------------------------------------------------------------------
    // LAYOUT 3: FOCAL HERO POSTER (High-impact display typography, breathing room)
    // -------------------------------------------------------------------------
    if (layoutId === 'poster') {
      let curY = drawEyebrowHeader(pad, pad, contentW);
      const ctaH = isTall ? 94 : 84;
      const ctaY = footerLineY - ctaH - 30;

      // Center/lower focus on vertical formats so top artwork breathes
      const headSize = isWide ? 74 : isTall ? 78 : 66;
      ctx.font = `800 ${headSize}px ${displayFont}`;
      const headLines = wrapTextLines(ctx, headline, contentW, isTall ? 4 : 3);
      const subSize = isWide ? 34 : isTall ? 36 : 31;
      ctx.font = `500 ${subSize}px ${bodyFont}`;
      const subLines = wrapTextLines(ctx, subheadline, contentW, 3);

      const blockH =
        headLines.length * (headSize + 12) + 26 + subLines.length * (subSize + 12);
      const minStartY = curY + 24;
      const idealStartY = Math.max(minStartY, ctaY - blockH - (isTall ? 120 : 60));

      curY = isWide ? Math.max(minStartY, (minStartY + ctaY - blockH) / 2) : idealStartY;

      ctx.font = `800 ${headSize}px ${displayFont}`;
      ctx.fillStyle = theme.textPrimary;
      ctx.textBaseline = 'top';
      for (const l of headLines) {
        ctx.fillText(l, pad, curY);
        curY += headSize + 12;
      }

      curY += 16;
      ctx.fillStyle = theme.accent;
      ctx.fillRect(pad, curY, 96, 6);
      curY += 26;

      ctx.font = `500 ${subSize}px ${bodyFont}`;
      ctx.fillStyle = theme.textSecondary;
      for (const l of subLines) {
        ctx.fillText(l, pad, curY);
        curY += subSize + 12;
      }

      drawCtaButton(pad, ctaY, isWide ? Math.min(contentW * 0.45, 520) : contentW, ctaH);
      drawFooter(pad, contentW);
      return;
    }

    // -------------------------------------------------------------------------
    // LAYOUT 4: BUSINESS OFFER CARD (With prominent contact strip for clients)
    // -------------------------------------------------------------------------
    let curY = drawEyebrowHeader(pad, pad, contentW);
    const contactBoxH = isWide ? 112 : 122;
    const contactBoxY = footerLineY - contactBoxH - 22;
    const ctaH = isTall ? 84 : 76;
    const ctaY = contactBoxY - ctaH - 22;

    if (isWide) {
      const leftW = Math.round(contentW * 0.56);
      const rightX = pad + leftW + 48;
      const rightW = contentW - leftW - 48;

      ctx.font = `800 54px ${displayFont}`;
      ctx.fillStyle = theme.textPrimary;
      ctx.textBaseline = 'top';
      const headLines = wrapTextLines(ctx, headline, leftW, 3);
      for (const l of headLines) {
        ctx.fillText(l, pad, curY);
        curY += 66;
      }

      curY += 12;
      ctx.font = `500 27px ${bodyFont}`;
      ctx.fillStyle = theme.textSecondary;
      const subLines = wrapTextLines(ctx, subheadline, leftW, 3);
      for (const l of subLines) {
        ctx.fillText(l, pad, curY);
        curY += 38;
      }

      drawCtaButton(pad, ctaY, Math.min(leftW, 430), ctaH);

      const boxTop = pad + 82;
      const boxH = contactBoxY - boxTop - 22;
      ctx.fillStyle = theme.surface;
      drawRoundedRect(ctx, rightX, boxTop, rightW, boxH, 16);
      ctx.fill();
      ctx.strokeStyle = theme.surfaceBorder;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      drawStructuredBullets(rightX + 34, boxTop + 34, boxTop + boxH - 20, rightW - 68, 26);
    } else {
      const headSize = isTall ? 58 : 48;
      ctx.font = `800 ${headSize}px ${displayFont}`;
      ctx.fillStyle = theme.textPrimary;
      ctx.textBaseline = 'top';
      const headLines = wrapTextLines(ctx, headline, contentW, 3);
      for (const l of headLines) {
        ctx.fillText(l, pad, curY);
        curY += headSize + 10;
      }

      curY += 12;
      const subSize = isTall ? 30 : 25;
      ctx.font = `500 ${subSize}px ${bodyFont}`;
      ctx.fillStyle = theme.textSecondary;
      const subLines = wrapTextLines(ctx, subheadline, contentW, 2);
      for (const l of subLines) {
        ctx.fillText(l, pad, curY);
        curY += subSize + 10;
      }

      curY += 22;
      drawStructuredBullets(pad, curY, ctaY - 18, contentW, isTall ? 28 : 24);
      drawCtaButton(pad, ctaY, contentW, ctaH);
    }

    // Prominent Studio Contact Card Bar
    ctx.fillStyle = theme.surface;
    drawRoundedRect(ctx, pad, contactBoxY, contentW, contactBoxH, 14);
    ctx.fill();
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 1.5;
    ctx.stroke();

    ctx.font = `700 17px ${monoFont}`;
    ctx.fillStyle = theme.accentSecondary;
    ctx.textBaseline = 'top';
    ctx.fillText('ПРЯМІ КОНТАКТИ СТУДІЇ', pad + 28, contactBoxY + 20);

    ctx.font = `700 ${isWide ? 24 : 22}px ${monoFont}`;
    ctx.fillStyle = theme.textPrimary;
    ctx.fillText(
      brandLine.trim() || 'NEXORA DIGITAL LAB',
      pad + 28,
      contactBoxY + 52,
      Math.round(contentW * 0.52)
    );

    if (contactLine.trim()) {
      ctx.textAlign = 'right';
      ctx.fillStyle = theme.accentSecondary;
      ctx.fillText(
        contactLine.trim(),
        pad + contentW - 28,
        contactBoxY + 52,
        Math.round(contentW * 0.42)
      );
      ctx.textAlign = 'left';
    }

    drawFooter(pad, contentW);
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
    contactLine,
    bgImageReadyTick,
    fontsTick,
  ]);

  function buildPostCaption(): string {
    return [
      headline.trim(),
      '',
      subheadline.trim(),
      '',
      [bullet1, bullet2, bullet3]
        .map((b) => b.trim())
        .filter(Boolean)
        .map((b) => `— ${b}`)
        .join('\n'),
      '',
      `${(ctaText || 'Залишити заявку').trim()} — ${contactLine.trim() || 'пишіть у повідомлення або залишайте заявку на сайті.'}`,
    ]
      .filter((line) => line !== undefined)
      .join('\n')
      .trim();
  }

  function buildPayload(platform: 'Instagram' | 'TikTok' | 'Telegram' = 'Instagram'): BannerExportPayload | null {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const imageDataUrl = canvas.toDataURL('image/jpeg', 0.92);
    return {
      imageDataUrl,
      title: headline.trim() || 'Рекламний банер NEXORA',
      caption: buildPostCaption(),
      hashtags: hashtags.trim(),
      platform,
      fileName: `nexora-banner-${RATIO_CONFIG[ratio].fileTag}-${Date.now().toString().slice(-5)}`,
    };
  }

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
    setBgSource(preset.defaultBg);
    setStatusMsg(`Застосовано шаблон «${preset.label}».`);
    setErrorMsg(null);
  }

  function handleRandomizeStyle() {
    const themeKeys: BannerThemeId[] = ['obsidian', 'cobalt', 'emerald', 'graphite', 'ivory'];
    const layoutKeys: BannerLayoutId[] = ['split', 'editorial', 'poster', 'card'];
    const nextTheme = themeKeys[(themeKeys.indexOf(themeId) + 1) % themeKeys.length];
    const nextLayout = layoutKeys[(layoutKeys.indexOf(layoutId) + 1) % layoutKeys.length];
    setThemeId(nextTheme);
    setLayoutId(nextLayout);
    setStatusMsg(`Стиль: ${THEMES[nextTheme].name} · макет ${nextLayout}.`);
    setErrorMsg(null);
  }

  function handleResetBanner() {
    const first = NEXORA_PRESETS[0];
    setRatio('1:1');
    setThemeId('obsidian');
    setLayoutId('split');
    setBgSource(first.defaultBg);
    setBgDimming(62);
    setBadge(first.badge);
    setHeadline(first.headline);
    setSubheadline(first.subheadline);
    setBullet1(first.bullets[0]);
    setBullet2(first.bullets[1]);
    setBullet3(first.bullets[2]);
    setCtaText(first.ctaText);
    setHighlightTag(first.highlightTag);
    setBrandLine(getDefaultBrandLine());
    setContactLine(getDefaultContactLine());
    setHashtags(first.hashtags);
    setStatusMsg('Чернетку банера скинуто до базового шаблону.');
    setErrorMsg(null);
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

  async function handleCopyCanvasImage() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setErrorMsg(null);
    try {
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Не вдалося сформувати зображення.');
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        throw new Error('Браузер блокує копіювання зображень у буфер. Використовуйте кнопку «Завантажити JPG».');
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setCopiedImage(true);
      setStatusMsg('Картинку банера скопійовано в буфер — вставте її (Ctrl+V) прямо в Telegram, Instagram чи Viber.');
      setTimeout(() => setCopiedImage(false), 2500);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Не вдалося скопіювати картинку в буфер. Натисніть «Завантажити JPG».'
      );
    }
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
    if (!onUseInPost) return;
    const payload = buildPayload('Instagram');
    if (!payload) return;
    setUploadingPost(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await onUseInPost(payload);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не вдалося передати банер далі.');
    } finally {
      setUploadingPost(false);
    }
  }

  async function handleSendTelegram(target: 'admin' | 'ads_group') {
    const payload = buildPayload('Telegram');
    if (!payload) return;
    setSendingTelegram(target);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const fullCaption = [payload.caption, payload.hashtags].filter(Boolean).join('\n\n');
      const res = await marketingOAuthClient.sendBannerToTelegram(
        {
          target,
          imageDataUrl: payload.imageDataUrl,
          caption: fullCaption,
        },
        token
      );
      setStatusMsg(res.message || 'Банер надіслано в Telegram.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не вдалося надіслати банер у Telegram.');
    } finally {
      setSendingTelegram(null);
    }
  }

  async function handleSaveBannerToCalendar() {
    if (!onSaveToCalendar) return;
    const payload = buildPayload('Telegram');
    if (!payload) return;
    setSavingCalendar(true);
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      await onSaveToCalendar(payload);
      setStatusMsg(`Пост із банером «${payload.title}» додано в контент-план.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Не вдалося додати банер у контент-план.');
    } finally {
      setSavingCalendar(false);
    }
  }

  function handleSaveToLibrary() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    setErrorMsg(null);
    const previewDataUrl = canvas.toDataURL('image/jpeg', 0.78);
    const entry: SavedBannerRecord = {
      id: `bnr_${Date.now()}`,
      createdAt: new Date().toISOString(),
      ratio,
      themeId,
      layoutId,
      bgSource,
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
      contactLine,
      hashtags,
      previewDataUrl,
    };
    setSavedBanners((prev) => [entry, ...prev].slice(0, 12));
    setStatusMsg('Банер збережено в бібліотеку креативів нижче.');
  }

  function handleLoadSavedBanner(item: SavedBannerRecord) {
    setRatio(item.ratio);
    setThemeId(item.themeId);
    setLayoutId(item.layoutId);
    setBgSource(item.bgSource);
    setBgDimming(item.bgDimming);
    setBadge(item.badge);
    setHeadline(item.headline);
    setSubheadline(item.subheadline);
    setBullet1(item.bullet1);
    setBullet2(item.bullet2);
    setBullet3(item.bullet3);
    setCtaText(item.ctaText);
    setHighlightTag(item.highlightTag);
    setBrandLine(item.brandLine);
    setContactLine(item.contactLine);
    setHashtags(item.hashtags);
    setStatusMsg(`Завантажено банер «${item.headline}» для редагування.`);
    setErrorMsg(null);
  }

  function handleDeleteSavedBanner(id: string) {
    setSavedBanners((prev) => prev.filter((b) => b.id !== id));
    setStatusMsg('Збережений банер видалено.');
  }

  function handleDownloadSavedBanner(item: SavedBannerRecord) {
    const link = document.createElement('a');
    link.href = item.previewDataUrl;
    link.download = `nexora-banner-${RATIO_CONFIG[item.ratio].fileTag}-${item.id.slice(-4)}.jpg`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }

  return (
    <div className="space-y-5">
      <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-5">
        {/* Top Bar */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Wand2 className="w-4 h-4 text-cyan-500" />
              Студія рекламних банерів NEXORA
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Редагуйте макет, миттєво завантажуйте у повній якості, публікуйте в Telegram чи Marketing Hub або зберігайте в бібліотеку
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleRandomizeStyle}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5 text-cyan-500" />
              Змінити стиль
            </button>
            <button
              type="button"
              disabled={aiLoading}
              onClick={handleGenerateAiText}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              {aiLoading ? 'AI формує...' : 'AI-текст під тему'}
            </button>
            <button
              type="button"
              onClick={handleResetBanner}
              title="Скинути банер до початкового шаблону"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-red-500/60 hover:text-red-500 text-xs font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Скинути
            </button>
          </div>
        </div>

        {/* Niche Quick Presets */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 mr-1">
            Шаблон:
          </span>
          {NEXORA_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => applyPreset(preset)}
              className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] hover:border-cyan-500 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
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
            {/* Ratio Selector */}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Формат і пропорції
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
                      <div className="text-xs font-bold font-mono tabular-nums">{cfg.label}</div>
                      <div className="text-[10px] opacity-80 truncate">{cfg.platformHint}</div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Theme & Layout */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                  <Palette className="w-3.5 h-3.5 text-cyan-500" />
                  Кольорова палітра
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
                <label className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1 flex items-center gap-1">
                  <Layout className="w-3.5 h-3.5 text-cyan-500" />
                  Архітектура макета
                </label>
                <select
                  value={layoutId}
                  onChange={(e) => setLayoutId(e.target.value as BannerLayoutId)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-medium text-slate-900 dark:text-white"
                >
                  <option value="split">Візуал + Офер (Split-вікно)</option>
                  <option value="editorial">Швейцарська сітка (Преміум)</option>
                  <option value="poster">Фокусний постер (Hero)</option>
                  <option value="card">Візитка-офер із контактами</option>
                </select>
              </div>
            </div>

            {/* Visual Background Selector */}
            <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 flex items-center gap-1.5">
                  <ImageIcon className="w-3.5 h-3.5 text-cyan-500" />
                  Візуальний фон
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

              <div className="grid grid-cols-5 gap-1.5">
                {BUILTIN_BACKGROUNDS.map((bg) => {
                  const selected = bgSource === bg.path;
                  return (
                    <button
                      key={bg.id}
                      type="button"
                      onClick={() => setBgSource(bg.path)}
                      title={bg.label}
                      className={`group relative rounded-md overflow-hidden border text-left cursor-pointer ${
                        selected
                          ? 'border-cyan-500 ring-1 ring-cyan-500'
                          : 'border-slate-200 dark:border-slate-800 hover:border-slate-400'
                      }`}
                    >
                      {bg.path ? (
                        <div className="aspect-[4/3] bg-slate-900">
                          <img
                            src={bg.path}
                            alt={bg.label}
                            className="w-full h-full object-cover"
                          />
                        </div>
                      ) : (
                        <div className="aspect-[4/3] bg-gradient-to-br from-slate-800 to-slate-950 flex items-center justify-center text-[10px] font-semibold text-slate-300">
                          Градієнт
                        </div>
                      )}
                      <div className="px-1 py-0.5 text-[9px] font-medium truncate bg-white dark:bg-[#0C1322] text-slate-700 dark:text-slate-300">
                        {bg.label}
                      </div>
                    </button>
                  );
                })}
              </div>

              {bgSource && layoutId !== 'split' && (
                <div className="flex items-center gap-3 pt-1">
                  <span className="text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                    Контрастний фільтр: {bgDimming}%
                  </span>
                  <input
                    type="range"
                    min={35}
                    max={92}
                    value={bgDimming}
                    onChange={(e) => setBgDimming(Number(e.target.value))}
                    className="flex-1 accent-cyan-500"
                  />
                </div>
              )}
            </div>

            {/* Copy Inputs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Надзаголовок / Категорія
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
                  Ціна / Термін (акцент)
                </label>
                <input
                  type="text"
                  value={highlightTag}
                  onChange={(e) => setHighlightTag(e.target.value)}
                  placeholder="Від 790 ₴ / міс"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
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
                Підзаголовок / Опис оферу
              </label>
              <textarea
                rows={2}
                value={subheadline}
                onChange={(e) => setSubheadline(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
              />
            </div>

            {layoutId !== 'poster' && (
              <div className="space-y-1.5">
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300">
                  3 ключові переваги
                </label>
                <div className="grid grid-cols-1 gap-1.5">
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
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Кнопка CTA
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
                  Бренд / Сайт внизу
                </label>
                <input
                  type="text"
                  value={brandLine}
                  onChange={(e) => setBrandLine(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">
                  Контакт / Telegram
                </label>
                <input
                  type="text"
                  value={contactLine}
                  onChange={(e) => setContactLine(e.target.value)}
                  placeholder="+380... · @bot"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-[#060A14] text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* Right: Live High-Res Preview & Full Routing Actions */}
          <div className="xl:col-span-6 space-y-3">
            <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#060A14] flex flex-col items-center justify-center min-h-[400px]">
              <canvas
                ref={canvasRef}
                className="max-w-full max-h-[500px] w-auto h-auto rounded-lg shadow-xl border border-slate-300/60 dark:border-slate-700/60"
              />
            </div>

            {/* Export / Copy / Save */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => handleDownload('jpeg')}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                JPG ({RATIO_CONFIG[ratio].fileTag})
              </button>
              <button
                type="button"
                onClick={() => handleDownload('png')}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 bg-white dark:bg-[#060A14] text-slate-800 dark:text-slate-100 text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-cyan-500" />
                PNG
              </button>
              <button
                type="button"
                onClick={handleCopyCanvasImage}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 bg-white dark:bg-[#060A14] text-slate-800 dark:text-slate-100 text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                {copiedImage ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <Copy className="w-3.5 h-3.5 text-cyan-500" />
                )}
                {copiedImage ? 'Скопійовано' : 'Копіювати'}
              </button>
              <button
                type="button"
                onClick={handleSaveToLibrary}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 bg-white dark:bg-[#060A14] text-slate-800 dark:text-slate-100 text-xs font-semibold whitespace-nowrap cursor-pointer"
              >
                <BookmarkPlus className="w-3.5 h-3.5 text-cyan-500" />
                Зберегти
              </button>
            </div>

            {/* Direct Publish / Routing Bar */}
            <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] space-y-2.5">
              <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                Куди відправити готовий банер:
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={sendingTelegram !== null}
                  onClick={() => handleSendTelegram('admin')}
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5 text-cyan-400" />
                  {sendingTelegram === 'admin' ? 'Надсилаємо...' : 'Мені в Telegram (для пересилки)'}
                </button>
                <button
                  type="button"
                  disabled={sendingTelegram !== null}
                  onClick={() => handleSendTelegram('ads_group')}
                  title={
                    telegramAdsVerified
                      ? 'Опублікувати прямо у підтверджену рекламну Telegram-групу'
                      : 'Потрібна підтверджена рекламна група в Marketing Hub'
                  }
                  className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-60 text-sky-700 dark:text-sky-300 text-xs font-semibold whitespace-nowrap cursor-pointer"
                >
                  <Send className="w-3.5 h-3.5" />
                  {sendingTelegram === 'ads_group'
                    ? 'Публікуємо...'
                    : 'Опублікувати в Telegram-групу'}
                </button>
              </div>

              {(onUseInPost || onSaveToCalendar) && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {onUseInPost && (
                    <button
                      type="button"
                      disabled={uploadingPost}
                      onClick={handlePushToPost}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white text-xs font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      {uploadingPost
                        ? 'Передаємо...'
                        : useInPostLabel ||
                          (imgbbConfigured
                            ? 'Завантажити в CDN і в Marketing Hub'
                            : 'Передати в Marketing Hub')}
                    </button>
                  )}
                  {onSaveToCalendar && (
                    <button
                      type="button"
                      disabled={savingCalendar}
                      onClick={handleSaveBannerToCalendar}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 bg-white dark:bg-[#0C1322] disabled:opacity-60 text-slate-800 dark:text-slate-100 text-xs font-semibold whitespace-nowrap cursor-pointer"
                    >
                      <CalendarPlus className="w-3.5 h-3.5 text-cyan-500" />
                      {savingCalendar ? 'Зберігаємо...' : 'Додати в контент-план'}
                    </button>
                  )}
                </div>
              )}

              {!telegramReady && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Для миттєвої відправки банера в Telegram підключіть бота у «Реклама та інтеграції».
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Saved Banners Library (with Edit, Send, Download, Delete) */}
      {savedBanners.length > 0 && (
        <div className="p-6 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0C1322] space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Збережені банери ({savedBanners.length})
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Відкривайте збережений макет у редакторі, завантажуйте або видаляйте непотрібні варіанти
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setSavedBanners([]);
                setStatusMsg('Усі збережені банери очищено.');
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-red-500 hover:text-red-500 text-xs font-semibold text-slate-600 dark:text-slate-300 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Очистити всі
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {savedBanners.map((item) => (
              <div
                key={item.id}
                className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#060A14] overflow-hidden flex flex-col"
              >
                <div className="aspect-square bg-[#060A14] overflow-hidden border-b border-slate-200 dark:border-slate-800">
                  <img
                    src={item.previewDataUrl}
                    alt={item.headline}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="p-3.5 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-mono text-cyan-600 dark:text-cyan-400">
                      {RATIO_CONFIG[item.ratio].label}
                    </div>
                    <div className="mt-0.5 text-xs font-bold text-slate-900 dark:text-white line-clamp-2">
                      {item.headline}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleLoadSavedBanner(item)}
                      className="flex-1 px-2.5 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-[11px] font-semibold cursor-pointer"
                    >
                      Редагувати
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadSavedBanner(item)}
                      title="Завантажити JPG"
                      className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-cyan-500 text-slate-600 dark:text-slate-300 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSavedBanner(item.id)}
                      title="Видалити банер"
                      className="p-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:border-red-500 text-slate-500 hover:text-red-500 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
