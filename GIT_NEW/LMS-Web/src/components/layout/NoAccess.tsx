import { ShieldOff } from "lucide-react";

/** Shown instead of a page the user has no right to. The page itself never mounts, so it loads no data. */
export function NoAccess() {
  return (
    <div className="flex flex-col items-center justify-center text-center py-24 gap-3">
      <ShieldOff className="h-10 w-10 text-gray-400" />
      <h1 className="text-lg font-semibold text-gray-900">No access</h1>
      <p className="text-sm text-gray-500 max-w-sm">
        You do not have access to this page. Ask your HRMS administrator if you need it.
      </p>
    </div>
  );
}
