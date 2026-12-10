import { useState } from 'react'
import {
  ChevronRight,
  ExternalLink,
  Database,
  FlaskConical,
  Microscope,
  Wrench,
  Settings,
  Activity,
  Users,
  LogOut,
  LayoutDashboard,
  RefreshCw,
  TestTube,
  UserCog,
  Map,
  ListChecks,
} from 'lucide-react'
import { relaunch } from '@tauri-apps/plugin-process'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarFooter,
  SidebarHeader,
} from '@/components/ui/sidebar'
import {
  useUIStore,
  type ActiveSection,
  type ActiveSubSection,
} from '@/store/ui-store'
import { useWizardStore } from '@/store/wizard-store'
import { ReadyToPublishChips } from './QuickNav'
import { useAuthStore } from '@/store/auth-store'
import { logout } from '@/lib/auth-api'
import { useBoardsNavVisible } from '@/services/boards'

interface SectionSubItem {
  id: ActiveSubSection
  label: string
  adminOnly?: boolean
}

// A sub-item that opens a static page (served from public/) in a new tab
// instead of switching the in-app section.
interface LinkSubItem {
  id: string
  label: string
  adminOnly?: boolean
  href: string
}

type SubItem = SectionSubItem | LinkSubItem

interface NavItem {
  id: ActiveSection
  label: string
  icon: React.ComponentType<{ className?: string }>
  subItems?: SubItem[]
  adminOnly?: boolean
}

const navItems: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    icon: LayoutDashboard,
    subItems: [
      { id: 'orders', label: 'Orders' },
      { id: 'analytics', label: 'Analytics' },
    ],
  },
  {
    id: 'tasks',
    label: 'Tasks',
    icon: ListChecks,
  },
  {
    id: 'senaite',
    label: 'Analysis',
    icon: FlaskConical,
    subItems: [
      { id: 'samples', label: 'Samples' },
      { id: 'receive-sample', label: 'Receive Sample' },
      { id: 'boxes', label: 'Boxes' },
      { id: 'event-log', label: 'Event Log' },
    ],
  },
  {
    id: 'lims',
    label: 'LIMS',
    icon: Database,
    subItems: [
      { id: 'instruments', label: 'Instruments' },
      { id: 'methods', label: 'Methods' },
      { id: 'consumables', label: 'Consumables' },
      { id: 'peptide-config', label: 'Peptides' },
      { id: 'analysis-services', label: 'Analysis Services' },
      { id: 'service-groups', label: 'Service Groups', adminOnly: true },
      { id: 'departments', label: 'Departments', adminOnly: true },
      { id: 'analysis-profiles', label: 'Analysis Profiles', adminOnly: true },
      { id: 'vial-roles', label: 'Vial Roles', adminOnly: true },
    ],
  },
  {
    id: 'peptide-requests',
    label: 'Peptide Requests',
    icon: TestTube,
    subItems: [{ id: 'list', label: 'All Requests' }],
  },
  {
    id: 'hplc-analysis',
    label: 'HPLC Automation',
    icon: Microscope,
    subItems: [
      { id: 'overview', label: 'Overview' },
      { id: 'new-analysis', label: 'New Analysis' },
      { id: 'analysis-history', label: 'History' },
      { id: 'sample-preps', label: 'Sample Preps' },
      { id: 'inbox', label: 'Inbox' },
      { id: 'worksheets', label: 'Worksheets' },
      { id: 'endo-prep-rules', label: 'Endo prep rules' },
    ],
  },
  {
    id: 'reports',
    label: 'Reports',
    icon: Activity,
    subItems: [
      { id: 'dashboard', label: 'Analyte Trends' },
      { id: 'checkin-times', label: 'Check-In Times' },
      { id: 'ready-to-publish', label: 'Ready to Publish' },
      { id: 'scheduled-publishes', label: 'Scheduled Publishes' },
      { id: 'documents', label: 'Documents' },
      { id: 'throughput', label: 'Lab Throughput' },
      { id: 'sla-performance', label: 'SLA Performance' },
      { id: 'bottlenecks', label: 'Bottlenecks' },
      { id: 'sync-debug', label: 'Sync Debug', adminOnly: true },
    ],
  },
  {
    id: 'boards',
    label: 'Boards',
    icon: Map,
  },
  {
    id: 'accumark-tools',
    label: 'AccuMark Tools',
    icon: Wrench,
    subItems: [
      { id: 'overview', label: 'Overview' },
      { id: 'order-explorer', label: 'Order Explorer' },
      { id: 'order-status', label: 'Order Status' },
      { id: 'vial-status', label: 'Vial Status' },
      { id: 'customers', label: 'Customers' },
      { id: 'customer-insights', label: 'Customer Insights' },
      { id: 'coa-explorer', label: 'COA Explorer' },
      { id: 'digital-coa', label: 'Digital COA' },
      { id: 'chromatographs', label: 'Chromatographs' },
      // AccuMol: peptide structures and masses. Static browser tool copied
      // from tools-josh; see public/lab-tools/README.md.
      {
        id: 'accumol',
        label: 'AccuMol',
        href: '/lab-tools/tools/accumol/index.html',
      },
    ],
  },
  {
    id: 'account',
    label: 'Account',
    icon: Users,
    subItems: [
      { id: 'profile', label: 'Profile' },
      { id: 'user-management', label: 'User Management', adminOnly: true },
    ],
  },
  // Admin-only top-level item. No natural parent section exists today — the
  // admin grouping has not been formalized. TBD: if more admin pages land,
  // fold these under a dedicated "Admin" parent section.
  {
    id: 'admin-clickup-users',
    label: 'ClickUp Users',
    icon: UserCog,
    adminOnly: true,
  },
]

const SIDEBAR_EXPANDED_KEY = 'sidebar-expanded-sections'

function loadExpandedSections(): Record<string, boolean> {
  try {
    const stored = localStorage.getItem(SIDEBAR_EXPANDED_KEY)
    if (stored) return JSON.parse(stored)
  } catch {
    /* ignore */
  }
  // Default: all sections expanded
  const defaults: Record<string, boolean> = {}
  for (const item of navItems) defaults[item.id] = true
  return defaults
}

function saveExpandedSections(state: Record<string, boolean>) {
  try {
    localStorage.setItem(SIDEBAR_EXPANDED_KEY, JSON.stringify(state))
  } catch {
    /* ignore */
  }
}

export function AppSidebar() {
  const activeSection = useUIStore(state => state.activeSection)
  const activeSubSection = useUIStore(state => state.activeSubSection)
  const navigateTo = useUIStore(state => state.navigateTo)
  const updateVersion = useUIStore(state => state.updateVersion)
  const updateReady = useUIStore(state => state.updateReady)
  const user = useAuthStore(state => state.user)
  const isAdmin = user?.role === 'admin'
  const boardsVisible = useBoardsNavVisible()
  const [expandedSections, setExpandedSections] = useState(loadExpandedSections)

  const toggleSection = (sectionId: string, open: boolean) => {
    setExpandedSections(prev => {
      const next = { ...prev, [sectionId]: open }
      saveExpandedSections(next)
      return next
    })
  }

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader className="border-b border-sidebar-border">
        <div className="flex items-center gap-2 px-2 py-1">
          <Activity className="h-5 w-5 text-primary" />
          <span className="font-semibold text-sm group-data-[collapsible=icon]:hidden">
            Accu-Mk1
          </span>
        </div>
      </SidebarHeader>

      <SidebarContent>
        <SidebarGroup>
          <SidebarGroupLabel>Navigation</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {navItems.map(item => {
                if (item.id === 'boards' && !boardsVisible) return null
                if (item.adminOnly && !isAdmin) return null
                const Icon = item.icon
                const isActive = activeSection === item.id
                const visibleSubItems = item.subItems?.filter(
                  sub => !sub.adminOnly || isAdmin
                )
                const hasSubItems =
                  visibleSubItems && visibleSubItems.length > 0

                if (hasSubItems) {
                  return (
                    <Collapsible
                      key={item.id}
                      asChild
                      open={expandedSections[item.id] ?? true}
                      onOpenChange={open => toggleSection(item.id, open)}
                      className="group/collapsible"
                    >
                      <SidebarMenuItem>
                        <CollapsibleTrigger asChild>
                          <SidebarMenuButton
                            tooltip={item.label}
                            isActive={isActive}
                          >
                            <Icon className="h-4 w-4" />
                            <span>{item.label}</span>
                            <ChevronRight className="ml-auto h-4 w-4 transition-transform duration-200 group-data-[state=open]/collapsible:rotate-90" />
                          </SidebarMenuButton>
                        </CollapsibleTrigger>
                        <CollapsibleContent>
                          <SidebarMenuSub>
                            {visibleSubItems?.map(subItem => {
                              if ('href' in subItem) {
                                return (
                                  <SidebarMenuSubItem key={subItem.id}>
                                    <SidebarMenuSubButton asChild>
                                      <a
                                        href={subItem.href}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                      >
                                        <span>{subItem.label}</span>
                                        <ExternalLink className="ml-auto h-3 w-3 opacity-60" />
                                      </a>
                                    </SidebarMenuSubButton>
                                  </SidebarMenuSubItem>
                                )
                              }
                              // 'customer-detail' is a child view of 'customers' — keep parent highlighted (Phase 29 RESEARCH §11 #8)
                              const isSubActive =
                                isActive &&
                                (activeSubSection === subItem.id ||
                                  (subItem.id === 'customers' &&
                                    activeSubSection === 'customer-detail'))
                              return (
                                <SidebarMenuSubItem key={subItem.id}>
                                  <SidebarMenuSubButton
                                    asChild
                                    isActive={isSubActive}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => {
                                        if (
                                          item.id === 'hplc-analysis' &&
                                          subItem.id === 'new-analysis'
                                        ) {
                                          useWizardStore
                                            .getState()
                                            .resetWizard()
                                        }
                                        navigateTo(item.id, subItem.id)
                                      }}
                                    >
                                      <span>{subItem.label}</span>
                                      {subItem.id === 'ready-to-publish' && (
                                        <span className="ml-auto flex items-center gap-1">
                                          <ReadyToPublishChips />
                                        </span>
                                      )}
                                    </button>
                                  </SidebarMenuSubButton>
                                </SidebarMenuSubItem>
                              )
                            })}
                          </SidebarMenuSub>
                        </CollapsibleContent>
                      </SidebarMenuItem>
                    </Collapsible>
                  )
                }

                return (
                  <SidebarMenuItem key={item.id}>
                    <SidebarMenuButton
                      tooltip={item.label}
                      isActive={isActive}
                      onClick={() => navigateTo(item.id, 'overview')}
                    >
                      <Icon className="h-4 w-4" />
                      <span>{item.label}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )
              })}
            </SidebarMenu>
          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="border-t border-sidebar-border">
        {updateReady && (
          <button
            type="button"
            onClick={() => relaunch()}
            className="mx-2 mb-1 flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-xs font-medium text-primary-foreground hover:bg-primary/90 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-2"
          >
            <RefreshCw className="h-3.5 w-3.5 shrink-0" />
            <span className="group-data-[collapsible=icon]:hidden">
              v{updateVersion} ready — Restart to update
            </span>
          </button>
        )}
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              tooltip="Settings"
              isActive={activeSection === 'settings'}
              onClick={() => navigateTo('settings', 'general')}
            >
              <Settings className="h-4 w-4" />
              <span>Settings</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          <SidebarMenuItem>
            <SidebarMenuButton tooltip="Sign Out" onClick={() => logout()}>
              <LogOut className="h-4 w-4" />
              <span>Sign Out</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
        {user && (
          <div className="px-3 py-1 text-xs text-muted-foreground truncate group-data-[collapsible=icon]:hidden">
            {user.email}
          </div>
        )}
      </SidebarFooter>
    </Sidebar>
  )
}
