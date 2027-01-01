"use client";

import { useState, FormEvent, useEffect } from "react";
import { useAuth } from "@/context/AuthContext";
import { useAuthController } from "@/controllers/useAuthController";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { Alert } from "@/components/ui/Alert";
import Image from "next/image";
import { Lock, User, X } from "lucide-react";
import { useTheme } from "@/components/layout/theme";
import { CarbonLogin } from "./CarbonLogin";

const REMEMBER_KEY = "lms_remember";

export default function LoginPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showForgot, setShowForgot] = useState(false);
  const [rememberMe, setRememberMe] = useState(false);
  const { handleLogin, loading, error } = useAuthController();
  const { user, isLoading } = useAuth();
  const router = useRouter();
  const { carbon } = useTheme();

  // Restore saved credentials on mount
  useEffect(() => {
    try {
      const saved = localStorage.getItem(REMEMBER_KEY);
      if (saved) {
        const { username: u, password: p } = JSON.parse(saved);
        if (u) setUsername(u);
        if (p) setPassword(p);
        setRememberMe(true);
      }
    } catch {
      // ignore corrupt data
    }
  }, []);

  useEffect(() => {
    if (!isLoading && user) {
      router.push("/dashboard");
    }
  }, [user, isLoading, router]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (username && password) {
      // Save or clear credentials based on remember me
      if (rememberMe) {
        localStorage.setItem(REMEMBER_KEY, JSON.stringify({ username, password }));
      } else {
        localStorage.removeItem(REMEMBER_KEY);
      }
      handleLogin(username, password);
    }
  }

  function changeRememberMe(on: boolean) {
    setRememberMe(on);
    if (!on) localStorage.removeItem(REMEMBER_KEY);
  }

  if (isLoading) return null;
  if (user) return null;

  const forgotPopup = showForgot && (
    <div
      className="fixed inset-0 z-[1000] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm"
      onClick={() => setShowForgot(false)}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl w-full max-w-md p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 mb-3">
          <h2 className="text-lg font-semibold text-gray-900">Forgot your password?</h2>
          <button
            onClick={() => setShowForgot(false)}
            aria-label="Close"
            className="text-gray-400 hover:text-gray-600 rounded-lg p-1 hover:bg-gray-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <p className="text-sm text-gray-600 leading-relaxed">
          Ask your HR department to reset it for you. They can restore your
          original password from the HRMS employee record, and you can change
          it again from your profile once you are signed in.
        </p>
        <p className="text-sm text-gray-600 leading-relaxed mt-3">
          Have your <span className="font-medium text-gray-800">card number</span> ready
          so HR can find your record.
        </p>
        <div className="flex justify-end mt-5">
          <Button onClick={() => setShowForgot(false)}>Got it</Button>
        </div>
      </div>
    </div>
  );

  if (carbon) {
    return (
      <>
        <CarbonLogin
          username={username}
          onUsername={setUsername}
          password={password}
          onPassword={setPassword}
          rememberMe={rememberMe}
          onRememberMe={changeRememberMe}
          onForgot={() => setShowForgot(true)}
          onSubmit={onSubmit}
          loading={loading}
          error={error}
        />
        {forgotPopup}
      </>
    );
  }

  return (
    <div className="min-h-screen flex relative">
      {/* Full-page background */}
      <div
        className="fixed inset-0 bg-cover bg-center bg-no-repeat"
        style={{ backgroundImage: "url('/background.png')" }}
      />
      <div className="fixed inset-0 bg-gray-900/75" />

      {/* Left panel - branding */}
      <div className="hidden lg:flex lg:w-1/2 relative overflow-hidden">
        <div className="relative z-10 flex flex-col justify-center px-16 text-white">
          <div className="flex items-center gap-4 mb-8">
            <Image src="/YDC-HD.png" alt="LMS logo" width={64} height={64} />
            <h1 className="text-3xl font-bold">Human resource management system</h1>
          </div>
          <h2 className="text-4xl font-bold leading-tight mb-4">
            Leave & attendance<br />Management system
          </h2>
          <p className="text-lg text-gray-300 max-w-md">
            Manage your leaves, track attendance, and stay updated with your
            work schedule — all in one place.
          </p>
          <div className="mt-12 grid grid-cols-3 gap-6">
            <div className="bg-white/10 backdrop-blur-sm rounded-2xl p-4 text-center">
              <p className="text-2xl font-bold">500+</p>
              <p className="text-xs text-gray-300 mt-1">Employees</p>
            </div>
            <div className="bg-white/10 backdrop-blur-sm rounded-2xl p-4 text-center">
              <p className="text-2xl font-bold">24/7</p>
              <p className="text-xs text-gray-300 mt-1">Access</p>
            </div>
            <div className="bg-white/10 backdrop-blur-sm rounded-2xl p-4 text-center">
              <p className="text-2xl font-bold">Real-time</p>
              <p className="text-xs text-gray-300 mt-1">Tracking</p>
            </div>
          </div>
        </div>
      </div>

      {/* Right panel - login form */}
      <div className="flex-1 flex items-center justify-center p-8 relative z-10">
        <div className="w-full max-w-md">
          {/* Mobile logo */}
          <div className="lg:hidden flex items-center gap-3 mb-8 justify-center">
            <Image src="/YDC-HD.png" alt="LMS logo" width={48} height={48} />
            <h1 className="text-2xl font-bold text-white">LMS portal</h1>
          </div>

          <div className="animate-fade-in bg-white/10 backdrop-blur-md rounded-2xl p-8 border border-white/20">
            <h2 className="text-2xl font-bold text-white">Welcome Back</h2>
            <p className="text-gray-300 mt-2 mb-8">Sign in to your account to continue</p>

            {error && (
              <div className="mb-6">
                <Alert type="error" message={error} />
              </div>
            )}

            <form onSubmit={onSubmit} className="space-y-5">
              <div className="relative">
                <User className="absolute left-3 top-9.5 h-5 w-5 text-gray-400" />
                <Input
                  label="Employee ID / phone"
                  labelClassName="text-gray-200"
                  placeholder="Enter your ID or phone number"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="pl-10 bg-white/10 border-white/20 text-white placeholder:text-gray-400"
                  required
                />
              </div>

              <div className="relative">
                <Lock className="absolute left-3 top-9.5 h-5 w-5 text-gray-400" />
                <Input
                  label="Password"
                  labelClassName="text-gray-200"
                  type="password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-10 bg-white/10 border-white/20 text-white placeholder:text-gray-400"
                  required
                />
              </div>

              <div className="flex items-center justify-between gap-3">
              <label className="flex items-center gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => changeRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-white/30 bg-white/10 text-indigo-500 focus:ring-indigo-500"
                />
                <span className="text-sm text-gray-300">Remember me</span>
              </label>

              {/* Password resets go through HR: there is no self-service route,
                  because only a handful of employees have an email address on
                  file and no mail is sent from this app. HR restores the
                  employee's initial password from HRMS > Employees > Edit. */}
              <button
                type="button"
                onClick={() => setShowForgot(true)}
                className="text-sm text-indigo-300 hover:text-white transition-colors"
              >
                Forgot password?
              </button>
              </div>

              <Button type="submit" loading={loading} className="w-full" size="lg">
                Sign in
              </Button>
            </form>

            <p className="mt-6 text-center text-xs text-gray-400">
              <a href="/privacy" className="hover:text-white transition-colors">
                Privacy policy
              </a>
            </p>
          </div>
        </div>
      </div>

      {forgotPopup}
    </div>
  );
}
