export type LeadStatus =
  | 'Новий'
  | 'Контакт'
  | 'Переговори'
  | 'Пропозиція'
  | 'Замовлення'
  | 'Оплата';

export const LEAD_STATUSES: LeadStatus[] = [
  'Новий',
  'Контакт',
  'Переговори',
  'Пропозиція',
  'Замовлення',
  'Оплата',
];

export const BUSINESS_CATEGORIES = [
  'Інтернет-магазини',
  'Магазини одягу',
  'Салони краси',
  'Ресторани та кафе',
  'СТО',
  'Приватні підприємці',
  'Локальний малий бізнес',
  'Онлайн-підприємці',
  'Компанії під автоматизацію',
] as const;

export interface ServiceItem {
  id: string;
  sort_order: number;
  name: string;
  category: string;
  summary: string;
  deliverables: string[];
  price_uah: number;
  billing_type: string;
  client_problem?: string;
  timeline?: string;
  proposal_template?: string;
  cta_label?: string;
  is_active: number;
}

export interface LeadInteraction {
  id: string;
  lead_id: string;
  author: string;
  channel: string;
  message: string;
  created_at: string;
}

export interface LeadItem {
  id: string;
  company_name: string;
  contact_name: string;
  contact_info: string;
  source: string;
  category: string;
  needs: string;
  potential_amount: number;
  status: LeadStatus;
  next_action: string;
  reminder_at: string;
  ai_analysis: string;
  created_at: string;
  updated_at: string;
  interactions?: LeadInteraction[];
}

export interface InvoiceItem {
  id: string;
  invoice_number: string;
  lead_id: string;
  service_id: string;
  company_name?: string;
  contact_info?: string;
  title: string;
  items: Array<{ name: string; amount: number }>;
  total_amount: number;
  status: string;
  ai_proposal_text: string;
  paid_at: string;
  created_at: string;
}

export interface BotCraftBot {
  id: string;
  name: string;
  username: string;
  template: string;
  tariff: string;
  monthly_price: number;
  status: string;
  welcome_message: string;
  preview_image?: string;
  menu: string[];
  catalog: Array<{ title: string; price: number; description?: string; image?: string }>;
  orders_count: number;
  has_token: number;
  created_at: string;
  updated_at: string;
}

export interface ContentItem {
  id: string;
  title: string;
  topic: string;
  platform: string;
  content_type: string;
  body: string;
  hashtags: string;
  scheduled_date: string;
  status: string;
  created_at: string;
}

export interface AdCampaign {
  id: string;
  name: string;
  platform: string;
  objective: string;
  audience: string;
  daily_budget: number;
  total_budget: number;
  status: string;
  budget_confirmed: number;
  clicks: number;
  impressions: number;
  conversions: number;
  spent: number;
  created_at: string;
}

export interface AutomationRule {
  id: string;
  name: string;
  trigger_event: string;
  condition_desc: string;
  action_type: string;
  is_enabled: number;
  runs_count: number;
  last_run_at: string;
  created_at: string;
}

export interface AutomationLog {
  id: string;
  rule_id: string;
  rule_name: string;
  trigger_event: string;
  status: string;
  retries: number;
  detail: string;
  created_at: string;
}

export interface IoTMobileProject {
  id: string;
  name: string;
  platform: string;
  client_name: string;
  device_type: string;
  status: string;
  telemetry_endpoint: string;
  notes: string;
  created_at: string;
}

export interface IntegrationsStatus {
  gemini: {
    connected: boolean;
    provider: string;
    model: string;
  };
  telegram: {
    connected: boolean;
    hasChatId: boolean;
    adsChatId: string;
    hasAdsChatId: boolean;
    adsChatVerified: boolean;
    adsVerifiedAt?: string;
    adsLastError?: string;
    source: string;
    maskedToken: string;
    chatId: string;
  };
  instagram: {
    connected: boolean;
    oauthConfigured?: boolean;
    source?: string;
    maskedToken?: string;
    accountLabel?: string;
    expiresAt?: string;
    mode: string;
    note: string;
  };
  tiktok: {
    connected: boolean;
    oauthConfigured?: boolean;
    hasRefreshToken?: boolean;
    source?: string;
    maskedToken?: string;
    accountLabel?: string;
    expiresAt?: string;
    mode: string;
    note: string;
  };
}

export interface DashboardData {
  kpis: {
    totalLeads: number;
    newLeads: number;
    activeOrders: number;
    paidOrdersCount: number;
    paidRevenue: number;
    pipelineAmount: number;
    connectedAccounts: number;
    activeCampaigns: number;
    totalAdSpent: number;
    totalAdClicks: number;
    totalAdConversions: number;
    botsCount: number;
    activeBotsCount: number;
    enabledRulesCount: number;
    automationRunsCount: number;
  };
  funnel: Array<{ status: LeadStatus; count: number }>;
  integrations: IntegrationsStatus;
  recentLeads: LeadItem[];
  recentLogs: AutomationLog[];
}

export interface SocialMediaPostInsight {
  id: string;
  caption: string;
  mediaType: string;
  likes: number;
  comments: number;
  views?: number;
  shares?: number;
  timestamp: string;
}

export interface SocialMarketingAnalytics {
  meta: {
    connected: boolean;
    accountLabel: string;
    igUsername: string;
    followersCount: number | null;
    mediaCount: number | null;
    adAccountName: string;
    adSpend30d: number | null;
    adImpressions30d: number | null;
    adClicks30d: number | null;
    adCurrency: string;
    recentMedia: SocialMediaPostInsight[];
    note: string;
  };
  tiktok: {
    connected: boolean;
    accountLabel: string;
    displayName: string;
    followersCount: number | null;
    likesCount: number | null;
    videoCount: number | null;
    recentVideos: SocialMediaPostInsight[];
    note: string;
  };
}

export interface BillboardRunLog {
  id: string;
  timestamp: string;
  trigger: 'auto' | 'manual';
  slotTitle: string;
  usedAi: boolean;
  telegramStatus: string;
  instagramStatus: string;
  ok: boolean;
}

export interface BillboardAutopilotStatus {
  enabled: boolean;
  intervalMinutes: number;
  channels: {
    telegram: boolean;
    instagram: boolean;
  };
  useAiGeneration: boolean;
  landingUrl: string;
  cursorIndex: number;
  totalPublished: number;
  lastRunAt: string;
  nextRunAt: string;
  lastStatus: string;
  logs: BillboardRunLog[];
  isRunningNow: boolean;
  imgbbConfigured: boolean;
  imgbbSource: 'env' | 'workspace' | 'none';
  maskedImgbbKey: string;
  geminiConfigured: boolean;
  telegramReady: boolean;
  telegramAdsChatId?: string;
  telegramAdsVerified?: boolean;
  telegramAdsVerifiedAt?: string;
  instagramReady: boolean;
  totalBannersCount: number;
  cachedBannersCount: number;
  nextSlot: {
    id: string;
    title: string;
    imagePath: string;
  };
  slotsCount: number;
}

export interface LeadAutomationExecutionItem {
  ruleId: string;
  ruleName?: string;
  actionType?: string;
  status: string;
  detail: string;
}

export interface LeadWorkflowResponse {
  ok: boolean;
  id: string;
  leadSaved: boolean;
  telegramSent: boolean;
  telegramError?: string;
  crmAutomationOk: boolean;
  crmError?: string;
  automationResults: LeadAutomationExecutionItem[];
  deduplicated?: boolean;
  sent?: boolean;
  message: string;
  lead?: LeadItem;
}

export interface CascadeDeleteLeadResponse {
  ok: boolean;
  leadId: string;
  deletedInteractions: number;
  deletedInvoices: number;
  leadDeleted: boolean;
  message: string;
}

export interface SafeDeleteInvoiceResponse {
  ok: boolean;
  invoiceId: string;
  leadId?: string;
  message: string;
}

export interface PublicProposalItem {
  shareToken: string;
  invoice_id: string;
  lead_id: string;
  invoice_number: string;
  title: string;
  client_company: string;
  client_contact_name: string;
  items: Array<{ name: string; amount: number }>;
  total_amount: number;
  proposal_text: string;
  status: 'Чернетка' | 'Очікує оплати' | 'Оплачено';
  valid_until: string;
  studio_name: string;
  studio_tagline: string;
  studio_website: string;
  studio_phone: string;
  studio_telegram: string;
  studio_instagram: string;
  studio_email: string;
  created_at: string;
  updated_at: string;
}

export interface ProposalActivityState {
  token: string;
  invoiceId: string;
  invoiceNumber: string;
  clientCompany: string;
  totalAmount: number;
  viewedCount: number;
  firstViewedAt: string;
  lastViewedAt: string;
  accepted: boolean;
  acceptedAt: string;
  acceptedByName: string;
  acceptedContact: string;
  acceptedComment: string;
}

export interface LeadReminderSnapshotItem {
  id: string;
  companyName: string;
  contactInfo: string;
  status: string;
  potentialAmount: number;
  nextAction: string;
  reminderAt: string;
  updatedAt: string;
}

export interface DailyReminderConfig {
  enabled: boolean;
  sendTimeKyiv: string;
  includeStaleProposals: boolean;
  staleProposalDays: number;
  lastSentDateKyiv: string;
  lastSentAt: string;
  lastStatus: string;
}

export interface DailyReminderSummary {
  config: DailyReminderConfig;
  syncedAt: string;
  totalTrackedLeads: number;
  todayCount: number;
  overdueCount: number;
  staleProposalsCount: number;
  todayKyiv: string;
  nowTimeKyiv: string;
}
