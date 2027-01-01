"use client";

import { FormEvent, useState } from "react";
import Image from "next/image";
import { ThemeToggle } from "@/components/layout/theme";
import { Alert } from "@/components/ui/Alert";
import s from "./carbon-login.module.css";

interface CarbonLoginProps {
  username: string;
  onUsername: (v: string) => void;
  password: string;
  onPassword: (v: string) => void;
  rememberMe: boolean;
  onRememberMe: (v: boolean) => void;
  onForgot: () => void;
  onSubmit: (e: FormEvent) => void;
  loading: boolean;
  error: string | null;
}

/** Sign-in screen of the Carbon theme. Looks only: page.tsx owns the state and the login call. */
export function CarbonLogin(p: CarbonLoginProps) {
  const [show, setShow] = useState(false);
  return (
    <div className={s.page}>
      <div className={s.art} aria-hidden="true" />
      <header className={s.masthead}>
        <div className={s.company}>
          <Image src="/carbon/ydc-login-logo.webp" alt="Yousuf Dewan Companies" fill sizes="275px" priority />
        </div>
        <ThemeToggle />
      </header>

      <div className={s.main}>
        <section>
          <div className={s.system}>
            <span className={s.mark}><Image src="/YDC-HD.png" alt="LMS logo" width={52} height={52} /></span>
            <h1>Human resource<br />management system</h1>
          </div>
          <h2 className={s.headline}>Leave &amp; attendance <span>management system</span></h2>
          <p className={s.description}>
            Manage your leaves, track attendance, and stay updated with your work schedule — all in one place.
          </p>
          <div className={s.stats}>
            <div><strong>500+</strong><span>Employees</span></div>
            <div><strong>24/7</strong><span>Access</span></div>
            <div><strong>Real-time</strong><span>Tracking</span></div>
          </div>
        </section>

        <main className={s.card}>
          <h2>WELCOME BACK</h2>
          <p className={s.subtitle}>Sign in to your account to continue</p>
          {p.error && <div className="mb-5"><Alert type="error" message={p.error} /></div>}
          <form onSubmit={p.onSubmit}>
            <label className={s.label} htmlFor="login-id">Employee ID / phone</label>
            <input
              id="login-id"
              className={s.input}
              placeholder="Enter your ID or phone number"
              autoComplete="username"
              value={p.username}
              onChange={(e) => p.onUsername(e.target.value)}
              required
            />
            <label className={s.label} htmlFor="login-password">Password</label>
            <div className={s.password}>
              <input
                id="login-password"
                className={s.input}
                type={show ? "text" : "password"}
                placeholder="Enter your password"
                autoComplete="current-password"
                value={p.password}
                onChange={(e) => p.onPassword(e.target.value)}
                required
              />
              <button type="button" onClick={() => setShow(!show)} aria-label={show ? "Hide password" : "Show password"}>
                {show ? "Hide" : "Show"}
              </button>
            </div>
            <div className={s.options}>
              <label>
                <input type="checkbox" checked={p.rememberMe} onChange={(e) => p.onRememberMe(e.target.checked)} />
                Remember me
              </label>
              <button type="button" className={s.link} onClick={p.onForgot}>Forgot password?</button>
            </div>
            <button type="submit" className={s.submit} disabled={p.loading}>
              {p.loading ? "Signing in…" : "Sign in"}
            </button>
          </form>
          <p className={s.privacy}><a href="/privacy">Privacy policy</a></p>
        </main>
      </div>

      <footer className={s.footer}>© {new Date().getFullYear()} Yousuf Dewan Companies</footer>
    </div>
  );
}
