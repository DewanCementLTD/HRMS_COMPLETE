"use client";

import { useAuth } from "@/context/AuthContext";
import { useRouter, usePathname } from "next/navigation";
import { useEffect } from "react";
import { Sidebar } from "@/components/layout/Sidebar";
import { TopBar } from "@/components/layout/TopBar";
import { SidebarProvider, useSidebar } from "@/components/layout/sidebar-context";
import { Spinner } from "@/components/ui/Spinner";
import { CompanyRequired } from "@/components/layout/CompanyRequired";
import { AccessProvider, useAccess } from "@/components/layout/access-context";
import { NoAccess } from "@/components/layout/NoAccess";
import { HR_ADMIN_ROUTES } from "@/components/layout/Sidebar";

// Pages that require an employee record in HR_EMP_MASTER.
// Note: /dashboard is intentionally NOT in this list — SEC_USERNAME-only HR
// admins should still be able to view the HR dashboard there.
const EMPLOYEE_ONLY_ROUTES = ["/leave", "/attendance", "/profile"];

// Admin screens whose backend works on exactly one company. While the top bar is
// on "All Companies" they ask for a company instead of silently using the first.
const SINGLE_COMPANY_ROUTES = ["/payroll", "/provident-fund", "/appraisal-admin", "/training-admin"];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (isLoading) return;
    if (!user) {
      router.push("/");
      return;
    }
    // SEC_USERNAME users without an employee profile can't access employee pages
    // Use !user.has_employee_features to also catch undefined (old localStorage entries)
    if (!user.has_employee_features) {
      const isEmployeePage = EMPLOYEE_ONLY_ROUTES.some((r) => pathname.startsWith(r));
      if (isEmployeePage) router.push("/hrms");
    }
  }, [user, isLoading, router, pathname]);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (!user) return null;

  return (
    <AccessProvider>
      <SidebarProvider>
        <AuthShell>{children}</AuthShell>
      </SidebarProvider>
    </AccessProvider>
  );
}

function AuthShell({ children }: { children: React.ReactNode }) {
  const { collapsed, resetKey } = useSidebar();
  const pathname = usePathname();
  const singleCompany = SINGLE_COMPANY_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));
  const access = useAccess();
  const hrPage = HR_ADMIN_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));
  // With RBAC an HR page renders only after the right is confirmed, so a
  // forbidden page never mounts and never loads data (the API refuses anyway).
  const page = !hrPage || (!access.loading && !access.rbac)
    ? (singleCompany ? <CompanyRequired>{children}</CompanyRequired> : children)
    : access.loading
      ? <div className="py-24 flex justify-center"><Spinner /></div>
      : access.can("HW", "HW_HR_ADMIN")
        ? (singleCompany ? <CompanyRequired>{children}</CompanyRequired> : children)
        : <NoAccess />;
  return (
    <div className="min-h-screen relative bg-background">
      {/* Content */}
      <div className="relative">
        <Sidebar />
        {/* min-w-0 + overflow-x-clip stop any over-wide child (long location rows,
            action button groups, wide tables) from pushing the whole shell
            sideways and misaligning the page. Tables keep their own
            overflow-x-auto wrappers, so they still scroll internally.
            The left padding tracks the sidebar width so the content reclaims the
            space when the sidebar is collapsed. */}
        <main className={`app-main transition-all duration-300 min-w-0 overflow-x-clip ${collapsed ? "lg:pl-20" : "lg:pl-64"}`}>
          <TopBar />
          {/* Keyed on resetKey so re-pressing the active sidebar item remounts
              the page and returns it to its own home view. */}
          <div key={resetKey} className="p-4 sm:p-6 lg:p-8 max-w-[1440px] mx-auto min-w-0">
            {page}
          </div>
        </main>
      </div>
    </div>
  );
}
