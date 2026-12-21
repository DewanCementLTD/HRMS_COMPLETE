import type { Metadata } from "next";
import { Suspense } from "react";
import { ApplyPortal } from "./ApplyPortal";

export const metadata: Metadata = {
  title: "Careers | Apply Online",
  description: "Browse open positions and apply online.",
};

// Public page (outside the (auth) group): external candidates apply here.
// URL: /apply?company=<slug>[&job=<job id>][&source=<channel>]
export default function ApplyPage() {
  return (
    <Suspense fallback={null}>
      <ApplyPortal />
    </Suspense>
  );
}
