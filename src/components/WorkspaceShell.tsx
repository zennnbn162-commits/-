import { useState } from 'react';
import {
  Activity,
  Bot,
  Briefcase,
  Cpu,
  Globe,
  Layers,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Moon,
  Search,
  Share2,
  Sparkles,
  Sun,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { AdsMarketingView } from './workspace/AdsMarketingView';
import { AgentsTeamView } from './workspace/AgentsTeamView';
import { AutomationView } from './workspace/AutomationView';
import type { BannerExportPayload } from './workspace/BannerGenerator';
import { BotCraftView } from './workspace/BotCraftView';
import { ContentStudioView } from './workspace/ContentStudioView';
import { CrmView } from './workspace/CrmView';
import { DashboardView } from './workspace/DashboardView';
import { EcosystemModulesView } from './workspace/EcosystemModulesView';
import { LeadFinderView } from './workspace/LeadFinderView';
import { LiveSystemView } from './workspace/LiveSystemView';
import { MarketingHub, type PendingMarketingBanner } from './workspace/MarketingHub';
import { SalesAgentView } from './workspace/SalesAgentView';
import { ServicesCatalogView } from './workspace/ServicesCatalogView';

interface WorkspaceShellProps {
  token: string;
  darkMode: boolean;
  onToggleTheme: () => void;
  onExitToPublic: () => void;
  onLogout: () => void;
}

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Панель керування', icon: LayoutDashboard },
  { id: 'live-system', label: 'Жива схема', icon: Activity },
  { id: 'agents', label: 'AI-агенти', icon: Layers },
  { id: 'finder', label: 'Пошук клієнтів', icon: Search },
  { id: 'crm', label: 'CRM та оплати', icon: Users },
  { id: 'sales-agent', label: 'AI Sales Agent', icon: Bot },
  { id: 'services', label: 'Послуги і рахунки', icon: Briefcase },
  { id: 'botcraft', label: 'BotCraft Studio', icon: Bot },
  { id: 'marketing-hub', label: 'Marketing Hub', icon: Share2 },
  { id: 'content', label: 'AI Content Studio', icon: Sparkles },
  { id: 'ads', label: 'Рекламний центр', icon: Megaphone },
  { id: 'automation', label: 'Автоматизація', icon: Workflow },
  { id: 'mobile-iot', label: 'Mobile & IoT', icon: Cpu },
  { id: 'nexora-ai', label: 'NEXORA AI', icon: Sparkles },
] as const;

export function WorkspaceShell({
  token,
  darkMode,
  onToggleTheme,
  onExitToPublic,
  onLogout,
}: WorkspaceShellProps) {
  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [agentLeadId, setAgentLeadId] = useState<string | null>(null);
  const [pendingBanner, setPendingBanner] = useState<PendingMarketingBanner | null>(null);

  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab) || NAV_ITEMS[0];

  function handleSelectTab(tabId: string) {
    setActiveTab(tabId);
    setMobileMenuOpen(false);
  }

  function handleOpenAiAgentForLead(leadId: string) {
    setAgentLeadId(leadId);
    setActiveTab('sales-agent');
  }

  function handleSendBannerToMarketingHub(
    payload: BannerExportPayload & { mediaUrl?: string }
  ) {
    setPendingBanner({
      ...payload,
      seedKey: Date.now(),
    });
    setActiveTab('marketing-hub');
    setMobileMenuOpen(false);
  }

  const sidebarContent = (
    <div className="flex flex-col h-full justify-between p-4">
      <div className="space-y-6">
        <div className="px-2 pt-1 flex items-center justify-between">
          <span className="font-display text-base font-extrabold tracking-tight text-slate-900 dark:text-white whitespace-nowrap">
            NEXORA OS
          </span>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            className="lg:hidden p-1 text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <nav className="space-y-1">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelectTab(item.id)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-1">
        <button
          type="button"
          onClick={onToggleTheme}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 cursor-pointer"
        >
          {darkMode ? <Sun className="w-4 h-4 shrink-0" /> : <Moon className="w-4 h-4 shrink-0" />}
          <span>{darkMode ? 'Світла тема' : 'Темна тема'}</span>
        </button>
        <button
          type="button"
          onClick={onExitToPublic}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60 cursor-pointer"
        >
          <Globe className="w-4 h-4 shrink-0" />
          <span>Публічний сайт</span>
        </button>
        <button
          type="button"
          onClick={onLogout}
          className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-xs font-medium text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
        >
          <LogOut className="w-4 h-4 shrink-0" />
          <span>Вийти</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#060A14] text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="no-print hidden lg:block w-64 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#090E1A] sticky top-0 h-screen overflow-y-auto">
        {sidebarContent}
      </aside>

      {/* Mobile Sidebar Overlay */}
      {mobileMenuOpen && (
        <div className="no-print fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-full bg-white dark:bg-[#090E1A] h-full z-10 border-r border-slate-200 dark:border-slate-800">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="no-print h-14 border-b border-slate-200 dark:border-slate-800 bg-white/90 dark:bg-[#090E1A]/90 backdrop-blur-md px-4 sm:px-6 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-200 cursor-pointer"
              aria-label="Відкрити меню"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="flex items-center gap-2 text-xs sm:text-sm truncate">
              <span className="text-slate-400">NEXORA DIGITAL LAB</span>
              <span className="text-slate-400">/</span>
              <span className="font-semibold text-slate-900 dark:text-white truncate">
                {activeNav.label}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onExitToPublic}
              className="px-3.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-cyan-500 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              На сайт студії
            </button>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto print:p-0 print:max-w-none">
          {activeTab === 'dashboard' && (
            <DashboardView token={token} onNavigateTab={handleSelectTab} />
          )}
          {activeTab === 'live-system' && (
            <LiveSystemView token={token} onNavigateTab={handleSelectTab} />
          )}
          {activeTab === 'agents' && (
            <AgentsTeamView
              token={token}
              onNavigateTab={handleSelectTab}
              onOpenAiAgentForLead={handleOpenAiAgentForLead}
            />
          )}
          {activeTab === 'finder' && (
            <LeadFinderView
              token={token}
              onSavedToCrm={() => setActiveTab('crm')}
              onOpenAiAgentForLead={handleOpenAiAgentForLead}
            />
          )}
          {activeTab === 'crm' && (
            <CrmView token={token} onOpenAiAgentForLead={handleOpenAiAgentForLead} />
          )}
          {activeTab === 'sales-agent' && (
            <SalesAgentView
              token={token}
              initialLeadId={agentLeadId}
              onGoToCrm={() => setActiveTab('crm')}
            />
          )}
          {activeTab === 'services' && <ServicesCatalogView token={token} />}
          {activeTab === 'botcraft' && <BotCraftView token={token} />}
          {activeTab === 'marketing-hub' && (
            <MarketingHub
              token={token}
              onNavigateTab={handleSelectTab}
              pendingBanner={pendingBanner}
              onClearPendingBanner={() => setPendingBanner(null)}
            />
          )}
          {activeTab === 'content' && (
            <ContentStudioView
              token={token}
              onSendBannerToMarketingHub={handleSendBannerToMarketingHub}
            />
          )}
          {activeTab === 'ads' && <AdsMarketingView token={token} />}
          {activeTab === 'automation' && <AutomationView token={token} />}
          {activeTab === 'mobile-iot' && (
            <EcosystemModulesView token={token} mode="mobile-iot" />
          )}
          {activeTab === 'nexora-ai' && (
            <EcosystemModulesView token={token} mode="nexora-ai" />
          )}
        </main>
      </div>
    </div>
  );
}
