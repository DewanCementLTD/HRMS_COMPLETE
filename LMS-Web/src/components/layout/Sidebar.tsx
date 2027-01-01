"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { useAuth } from "@/context/AuthContext";
import { useAuthController } from "@/controllers/useAuthController";
import Image from "next/image";
import {
  LayoutDashboard,
  CalendarPlus,
  ClipboardList,
  Clock,
  User,
  UserCog,
  Briefcase,
  LogOut,
  ChevronLeft,
  ChevronDown,
  IdCard,
  Wallet,
  FileText,
  ClipboardCheck,
  Network,
  Vault,
  GraduationCap,
  BookOpenCheck,
  Presentation,
  Target,
  ClipboardPen,
  Store,
  ListChecks,
  Scale,
  TrendingUp,
  MessageSquare,
  Activity,
  Database,
} from "lucide-react";
import { useState, useEffect } from "react";
import { useSidebar } from "./sidebar-context";
import { useAccess } from "./access-context";
import { CompanyLogo } from "@/components/ui/CompanyLogo";
import { fetchHodApprovals } from "@/services/leaveService";
import { hodApi, trainerApi } from "@/services/trainingService";
import { apprReviewApi } from "@/services/appraisalService";
import { fetchUiConfig } from "@/services/uiConfigService";

// Dashboard is shown to everyone who has either employee features OR hr_admin
// (SEC_USERNAME-only admins see it as the HR dashboard).
const dashboardNavItem = { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard };
// Shown to everyone who can see the dashboard — HR admins get the company-wide
// view, other employees get their own department's chart.
const orgChartNavItem = { href: "/org-chart", label: "Organogram", icon: Network };

const employeeNavItems = [
  { href: "/profile", label: "Profile", icon: User },
  { href: "/attendance", label: "Attendance", icon: Clock },
  { href: "/leave/apply", label: "Apply leave", icon: CalendarPlus },
  { href: "/leave/status", label: "Leave status", icon: ClipboardList },
  { href: "/my-pf", label: "My PF", icon: Vault },
  { href: "/training", label: "My training", icon: GraduationCap },
  { href: "/appraisal", label: "My appraisal", icon: Target },
];

// Shown only to HODs (see the lookup in Sidebar below).
const hodNavItem = { href: "/leave/approvals", label: "Leave approvals", icon: ClipboardCheck };
const trainingHodNavItem = { href: "/training-approvals", label: "Training approvals", icon: BookOpenCheck };
// Reporting officers, HODs and management approvers of at least one appraisal.
const appraisalReviewNavItem = { href: "/appraisal-review", label: "Appraisal reviews", icon: ClipboardPen };
// Shown only to employees HR has set up as internal trainers.
const trainerNavItem = { href: "/trainer", label: "Trainer portal", icon: Presentation };

// HR admin items, split into sidebar sections.
const hrPeopleNavItems = [
  { href: "/hrms", label: "HRMS", icon: UserCog },
  { href: "/recruitment", label: "Recruitment", icon: Briefcase },
  { href: "/id-cards", label: "ID cards", icon: IdCard },
];
const hrPayNavItems = [
  { href: "/payroll", label: "Payroll", icon: Wallet },
  { href: "/provident-fund", label: "Provident fund", icon: Vault },
];
const hrTalentNavItems = [
  { href: "/training-admin", label: "Training", icon: GraduationCap },
  { href: "/appraisal-admin", label: "Appraisal", icon: Target },
];
const hrReportNavItems = [
  { href: "/reports", label: "Reports", icon: FileText },
];

// YDC Market Data: each item needs view on its own MD screen (RBAC), and the tenant flag.
const marketNavItems: (NavItem & { screen: string })[] = [
  { href: "/market-data/daily", label: "Daily visit report", icon: Store, screen: "MD_DAILY_RPT" },
  { href: "/market-data/visits", label: "Market visits", icon: ListChecks, screen: "MD_VISITS" },
  { href: "/market-data/price-comparison", label: "Price comparison", icon: Scale, screen: "MD_PRICE_CMP" },
  { href: "/market-data/price-trend", label: "Price trend", icon: TrendingUp, screen: "MD_PRICE_TREND" },
  { href: "/market-data/feedback", label: "Feedback summary", icon: MessageSquare, screen: "MD_FEEDBACK" },
  { href: "/market-data/activity", label: "Employee activity", icon: Activity, screen: "MD_ACTIVITY" },
  { href: "/market-data/masters", label: "Market lists", icon: Database, screen: "MD_MASTERS" },
];

/** Pages behind the "HR admin pages" right (HW.HW_HR_ADMIN) when RBAC is on. */
export const HR_ADMIN_ROUTES = [...hrPeopleNavItems, ...hrPayNavItems, ...hrTalentNavItems, ...hrReportNavItems]
  .map((i) => i.href);

type NavItem = { href: string; label: string; icon: React.ElementType };

export function Sidebar() {
  const pathname = usePathname();
  const { user } = useAuth();
  const { handleLogout } = useAuthController();
  const { collapsed, setCollapsed, resetView } = useSidebar();

  const showEmployeeNav = !!user?.has_employee_features;
  const showDashboard = showEmployeeNav || !!user?.hr_admin;
  // "Leave Approvals" only exists for people actually named as HOD 1 / HOD 2 on
  // someone's employee record — that includes HR staff who head a department,
  // and excludes HR staff who don't.
  const [hodPending, setHodPending] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const card = user?.card_no;
    if (!card) return;
    fetchHodApprovals(card)
      .then((res) => {
        if (cancelled) return;
        setHodPending(res.is_hod ? res.items.filter((a) => a.my_turn).length : null);
      })
      .catch(() => { if (!cancelled) setHodPending(null); });
    return () => { cancelled = true; };
  }, [user?.card_no]);

  // Same rule for training requests. The call needs the signed session token;
  // without one (an older login) the item simply stays hidden.
  const [trainingPending, setTrainingPending] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const card = user?.card_no;
    const token = user?.session_token;
    if (!card || !token) return;
    hodApi.requests(card, token)
      .then((res) => { if (!cancelled) setTrainingPending(res.is_hod ? res.pending : null); })
      .catch(() => { if (!cancelled) setTrainingPending(null); });
    return () => { cancelled = true; };
  }, [user?.card_no, user?.session_token]);

  const [appraisalPending, setAppraisalPending] = useState<number | null>(null);
  useEffect(() => {
    let cancelled = false;
    const card = user?.card_no;
    const token = user?.session_token;
    if (!card || !token) return;
    apprReviewApi.inbox(card, token)
      .then((res) => { if (!cancelled) setAppraisalPending(res.is_reviewer ? res.pending : null); })
      .catch(() => { if (!cancelled) setAppraisalPending(null); });
    return () => { cancelled = true; };
  }, [user?.card_no, user?.session_token]);

  const [isTrainer, setIsTrainer] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const card = user?.card_no;
    const token = user?.session_token;
    if (!card || !token) return;
    trainerApi.profile(card, token)
      .then((res) => { if (!cancelled) setIsTrainer(res.is_trainer); })
      .catch(() => { if (!cancelled) setIsTrainer(false); });
    return () => { cancelled = true; };
  }, [user?.card_no, user?.session_token]);

  const [marketOn, setMarketOn] = useState(false);
  useEffect(() => { fetchUiConfig().then((c) => setMarketOn(!!c.market_data_enabled)); }, []);

  const access = useAccess();
  const isHr = access.rbac ? access.can("HW", "HW_HR_ADMIN") : !!user?.hr_admin;
  const navGroups: { title: string; icon?: React.ElementType; items: NavItem[] }[] = [
    { title: "Overview", items: showDashboard ? [dashboardNavItem, orgChartNavItem] : [] },
    { title: "My workspace", icon: User, items: showEmployeeNav ? employeeNavItems : [] },
    {
      title: "Team & approvals",
      icon: ClipboardCheck,
      items: [
        ...(hodPending !== null ? [hodNavItem] : []),
        ...(trainingPending !== null ? [trainingHodNavItem] : []),
        ...(appraisalPending !== null ? [appraisalReviewNavItem] : []),
        ...(isTrainer ? [trainerNavItem] : []),
      ],
    },
    { title: "People", icon: UserCog, items: isHr ? hrPeopleNavItems : [] },
    { title: "Payroll & benefits", icon: Wallet, items: isHr ? hrPayNavItems : [] },
    { title: "Talent", icon: GraduationCap, items: isHr ? hrTalentNavItems : [] },
    { title: "Analytics", icon: FileText, items: isHr ? hrReportNavItems : [] },
    { title: "Market data", icon: Store, items: marketOn && access.rbac ? marketNavItems.filter((i) => access.can("MD", i.screen)) : [] },
  ].filter((g) => g.items.length > 0);

  const companyCompc = user?.selected_company?.code ?? "";

  // Dropdown groups: a group the user has not toggled is open only while one of its pages is open.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  const isOn = (href: string) => pathname === href || pathname.startsWith(href + "/");

  // On mobile the sidebar is an overlay (collapsed === hidden), so picking a
  // nav item should close it. On desktop it must stay open.
  const closeOnMobile = () => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) setCollapsed(true);
  };

  return (
    <>
      {/* Mobile backdrop — tapping outside closes the drawer */}
      {!collapsed && (
        <div
          onClick={() => setCollapsed(true)}
          className="theme-light lg:hidden fixed inset-0 bg-slate-900/30 z-40"
        />
      )}

      <aside
        className={cn(
          "app-sidebar fixed left-0 top-0 h-full bg-white border-r border-line z-50 transition-all duration-300 flex flex-col",
          collapsed ? "w-20" : "w-64",
          "max-lg:w-64 max-lg:-translate-x-full max-lg:data-[open=true]:translate-x-0 max-lg:shadow-xl"
        )}
        data-open={!collapsed}
      >
        {/* Brand */}
        <div className={cn("h-20 flex items-center gap-3 px-5 shrink-0", collapsed && "lg:px-3 lg:justify-center")}>
          {/* Company logo once uploaded, otherwise the default LMS mark. */}
          <div className="theme-light h-11 w-11 shrink-0 rounded-xl bg-brand-soft flex items-center justify-center overflow-hidden">
            <CompanyLogo
              compc={companyCompc}
              className="h-9 w-9"
              fallback={
                <Image src="/LMS_Black.png" alt="LMS logo" width={30} height={30} className="shrink-0" />
              }
            />
          </div>
          <div className={cn("min-w-0 flex-1", collapsed && "lg:hidden")}>
            <p className="text-lg font-extrabold text-ink leading-none tracking-tight">HRMS</p>
            <p className="text-[11px] text-slate-500 leading-tight mt-1">
              Human resource<br />management system
            </p>
          </div>
          <button
            onClick={() => setCollapsed(!collapsed)}
            className={cn(
              "p-1.5 rounded-lg hover:bg-slate-100 transition-colors shrink-0",
              collapsed && "lg:hidden"
            )}
            aria-label="Collapse sidebar"
          >
            <ChevronLeft className="h-5 w-5 text-slate-400" />
          </button>
        </div>
        {/* Expand handle when collapsed on desktop */}
        {collapsed && (
          <button
            onClick={() => setCollapsed(false)}
            className="hidden lg:flex mx-auto mb-2 p-1.5 rounded-lg hover:bg-slate-100 transition-colors"
            aria-label="Expand sidebar"
          >
            <ChevronLeft className="h-5 w-5 text-slate-400 rotate-180" />
          </button>
        )}

        {/* Navigation */}
        <nav className="flex-1 px-3 py-3 overflow-y-auto">
          {navGroups.map((group, gi) => {
            // Overview and one-page groups are plain links; the rest open like a dropdown.
            const dropdown = !!group.icon && group.items.length > 1;
            const open = openGroups[group.title] ?? group.items.some((i) => isOn(i.href));
            const GroupIcon = group.icon;
            return (
              <div key={group.title} className={cn(gi > 0 && "mt-1")}>
                {gi > 0 && <div className={cn("hidden mx-3 my-2 border-t border-line", collapsed && "lg:block")} />}
                {dropdown && GroupIcon && (
                  <button
                    type="button"
                    onClick={() => setOpenGroups((g) => ({ ...g, [group.title]: !open }))}
                    aria-expanded={open}
                    className={cn(
                      "w-full flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-50 hover:text-ink transition-colors",
                      collapsed && "lg:hidden"
                    )}
                  >
                    <GroupIcon className="h-5 w-5 shrink-0 text-slate-400" />
                    <span className="flex-1 text-left">{group.title}</span>
                    <ChevronDown className={cn("h-4 w-4 text-slate-400 transition-transform", !open && "-rotate-90")} />
                  </button>
                )}
                <div className={cn("space-y-0.5", dropdown && !open && "hidden", dropdown && !open && collapsed && "lg:block", dropdown && "mt-0.5")}>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const isActive = isOn(item.href);
                    return (
                      <Link
                        key={item.href}
                        href={item.href}
                        title={collapsed ? item.label : undefined}
                        aria-current={isActive ? "page" : undefined}
                        onClick={() => {
                          closeOnMobile();
                          // Already inside this section: send it back to its home view.
                          if (isActive) resetView();
                        }}
                        className={cn(
                          "relative flex items-center gap-3 px-4 rounded-xl text-sm font-medium transition-all duration-200",
                          dropdown ? "py-2 pl-12" : "py-2.5",
                          isActive
                            ? "bg-brand-soft text-brand font-semibold"
                            : "text-slate-600 hover:bg-slate-50 hover:text-ink",
                          collapsed && "lg:justify-center lg:px-2 lg:py-2.5"
                        )}
                      >
                        {isActive && (
                          <span className="absolute -left-3 top-1.5 bottom-1.5 w-1 rounded-r-full bg-[var(--coral,var(--brand))]" />
                        )}
                        <Icon className={cn("h-5 w-5 shrink-0", isActive ? "text-brand" : "text-slate-400", dropdown && "hidden", dropdown && collapsed && "lg:block")} />
                        <span className={cn("flex-1", collapsed && "lg:hidden")}>{item.label}</span>
                        {((item.href === hodNavItem.href && !!hodPending) || (item.href === trainingHodNavItem.href && !!trainingPending)
                          || (item.href === appraisalReviewNavItem.href && !!appraisalPending)) && (
                          <span className={cn(
                            "bg-brand text-white text-[11px] font-bold rounded-full px-1.5 min-w-[20px] text-center",
                            collapsed && "lg:absolute lg:top-1 lg:right-1 lg:min-w-[16px] lg:text-[9px]"
                          )}>
                            {item.href === hodNavItem.href ? hodPending : item.href === trainingHodNavItem.href ? trainingPending : appraisalPending}
                          </span>
                        )}
                      </Link>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Logout */}
        <div className="px-3 py-4 mx-2 border-t border-line">
          <button
            onClick={handleLogout}
            className={cn(
              "flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold text-red-600 hover:bg-red-50 transition-all duration-200 w-full",
              collapsed && "lg:justify-center lg:px-2"
            )}
          >
            <LogOut className="h-5 w-5 shrink-0" />
            <span className={cn(collapsed && "lg:hidden")}>Logout</span>
          </button>
        </div>
      </aside>
    </>
  );
}
