"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { apiRequest } from "@/services/api";

/**
 * The signed-in user's web rights (GET /access/me), for menus and buttons
 * only: every API checks again. Re-read on each navigation, so a right given
 * or removed in HRMS Admin shows without signing in again.
 * rbac === false (sysnovix) means the old rules apply (user.hr_admin).
 */
interface AccessMe {
  rbac_enabled: boolean;
  full?: boolean;
  rights?: Record<string, string[]>;
}

interface AccessValue {
  loading: boolean;
  rbac: boolean;
  can: (systm: string, modul: string, action?: string) => boolean;
}

const AccessContext = createContext<AccessValue>({ loading: true, rbac: false, can: () => false });

export function AccessProvider({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [me, setMe] = useState<AccessMe | null>(null);

  useEffect(() => {
    let cancelled = false;
    apiRequest<AccessMe>("/access/me")
      .then((r) => { if (!cancelled) setMe(r); })
      // Unreachable: fail closed for RBAC screens, old rules elsewhere.
      .catch(() => { if (!cancelled) setMe((prev) => prev ?? { rbac_enabled: false }); });
    return () => { cancelled = true; };
  }, [pathname]);

  const can = useCallback(
    (systm: string, modul: string, action = "view") =>
      !!me?.full || !!me?.rights?.[`${systm}.${modul}`.toUpperCase()]?.includes(action),
    [me],
  );

  return (
    <AccessContext.Provider value={{ loading: me === null, rbac: !!me?.rbac_enabled, can }}>
      {children}
    </AccessContext.Provider>
  );
}

export const useAccess = () => useContext(AccessContext);
