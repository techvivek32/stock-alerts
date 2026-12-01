"use client";

import { useCallback, useEffect, useState } from "react";

interface AlertEmailState {
  email: string | null;
  source: "dashboard" | "env" | "none";
  smtpConfigured: boolean;
  blocker: string | null;
  envFallback: string | null;
}

interface Me {
  email: string;
  role: string;
  lastLoginAt: string | null;
}

/** Alert recipient + account controls. Both sit in the Settings tab. */
export default function AccountPanel() {
  const [me, setMe] = useState<Me | null>(null);
  const [alert, setAlert] = useState<AlertEmailState | null>(null);
  const [draft, setDraft] = useState("");
  const [savingEmail, setSavingEmail] = useState(false);
  const [emailMsg, setEmailMsg] = useState<string | null>(null);
  const [emailErr, setEmailErr] = useState<string | null>(null);
  const [testMsg, setTestMsg] = useState<string | null>(null);

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [savingPw, setSavingPw] = useState(false);
  const [pwMsg, setPwMsg] = useState<string | null>(null);
  const [pwErr, setPwErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [meRes, alertRes] = await Promise.all([
        fetch("/api/auth/me", { cache: "no-store" }),
        fetch("/api/alert-email", { cache: "no-store" }),
      ]);
      const meJson = await meRes.json();
      const alertJson = await alertRes.json();
      if (meJson.user) setMe(meJson.user);
      if (!alertJson.error) {
        setAlert(alertJson);
        setDraft(alertJson.email ?? "");
      }
    } catch {
      /* panel degrades to empty */
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const saveEmail = async () => {
    setSavingEmail(true);
    setEmailMsg(null);
    setEmailErr(null);
    setTestMsg(null);
    try {
      const res = await fetch("/api/alert-email", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: draft }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? "Save failed");
      setAlert(data);
      setDraft(data.email ?? "");
      setEmailMsg(
        data.email
          ? `Alerts will now be sent to ${data.email}`
          : "Cleared — falling back to ALERT_EMAIL_TO in .env.local",
      );
    } catch (err) {
      setEmailErr(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingEmail(false);
    }
  };

  const sendTest = async () => {
    setTestMsg("Sending…");
    try {
      const res = await fetch("/api/test-email", { method: "POST" });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? "Failed");
      setTestMsg(
        data.to
          ? `Test email sent to ${data.to} — check the inbox, and spam.`
          : "Test email sent.",
      );
    } catch (err) {
      setTestMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const savePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setPwMsg(null);
    setPwErr(null);

    if (next !== confirm) {
      setPwErr("The two new passwords do not match");
      return;
    }

    setSavingPw(true);
    try {
      const res = await fetch("/api/auth/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ current, next }),
      });
      const data = await res.json();
      if (!res.ok || data.error) throw new Error(data.error ?? "Failed");
      setPwMsg(
        "Password changed. Every other signed-in device has been signed out.",
      );
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (err) {
      setPwErr(err instanceof Error ? err.message : String(err));
    } finally {
      setSavingPw(false);
    }
  };

  const dirty = (alert?.email ?? "") !== draft;

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-ink-800 bg-ink-900 p-4">
        <h3 className="text-sm font-semibold">Alert email</h3>
        <p className="mt-1 text-[11px] leading-relaxed text-ink-500">
          Where every new buy/sell alert is sent. Saved in MongoDB, so it takes
          effect immediately — no restart, no editing files.
        </p>

        <div className="mt-3 flex flex-wrap gap-2">
          <input
            type="email"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="manoj@gmail.com"
            className="min-w-[16rem] flex-1 rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm outline-none transition placeholder:text-ink-500 focus:border-accent-500"
          />
          <button
            type="button"
            onClick={saveEmail}
            disabled={savingEmail || !dirty}
            className="rounded-lg bg-accent-500 px-4 py-2 text-xs font-semibold text-white transition hover:bg-accent-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {savingEmail ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            onClick={sendTest}
            className="rounded-lg border border-ink-700 px-3 py-2 text-xs text-ink-300 transition hover:border-ink-500 hover:text-ink-100"
          >
            Send test email
          </button>
        </div>

        {emailMsg && (
          <p className="mt-3 rounded-lg border border-bull-500/25 bg-bull-500/10 px-3 py-2 text-xs text-bull-400">
            {emailMsg}
          </p>
        )}
        {emailErr && (
          <p className="mt-3 rounded-lg border border-bear-500/30 bg-bear-500/10 px-3 py-2 text-xs text-bear-400">
            {emailErr}
          </p>
        )}
        {testMsg && (
          <p className="mt-2 rounded-lg bg-ink-850 px-3 py-2 text-xs text-ink-300">
            {testMsg}
          </p>
        )}

        {alert && (
          <div className="nums mt-3 flex flex-wrap gap-x-6 gap-y-1 text-[11px] text-ink-500">
            <span>
              Currently sending to{" "}
              <span className="text-ink-300">{alert.email ?? "nobody"}</span>
            </span>
            <span>
              Set in{" "}
              <span className="text-ink-300">
                {alert.source === "dashboard"
                  ? "this dashboard"
                  : alert.source === "env"
                    ? ".env.local"
                    : "nowhere yet"}
              </span>
            </span>
            <span>
              SMTP{" "}
              <span
                className={
                  alert.smtpConfigured ? "text-bull-400" : "text-amber-400"
                }
              >
                {alert.smtpConfigured ? "configured" : "not configured"}
              </span>
            </span>
          </div>
        )}

        {alert?.blocker && (
          <p className="mt-3 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-300">
            Alerts cannot be emailed yet: {alert.blocker}
          </p>
        )}
      </section>

      <section className="rounded-xl border border-ink-800 bg-ink-900 p-4">
        <h3 className="text-sm font-semibold">Account</h3>
        {me && (
          <p className="mt-1 text-[11px] text-ink-500">
            Signed in as <span className="text-ink-300">{me.email}</span> ·{" "}
            {me.role}
          </p>
        )}

        <form onSubmit={savePassword} className="mt-4 grid gap-3 sm:grid-cols-3">
          <label className="block">
            <span className="text-xs font-medium text-ink-300">
              Current password
            </span>
            <input
              type="password"
              value={current}
              onChange={(e) => setCurrent(e.target.value)}
              autoComplete="current-password"
              className="mt-1 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm outline-none transition focus:border-accent-500"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-ink-300">
              New password
            </span>
            <input
              type="password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
              autoComplete="new-password"
              className="mt-1 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm outline-none transition focus:border-accent-500"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-ink-300">
              Repeat new password
            </span>
            <input
              type="password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              className="mt-1 w-full rounded-lg border border-ink-700 bg-ink-950 px-3 py-2 text-sm outline-none transition focus:border-accent-500"
            />
          </label>

          <div className="sm:col-span-3">
            <button
              type="submit"
              disabled={savingPw || !current || !next}
              className="rounded-lg border border-ink-700 px-3 py-2 text-xs font-semibold text-ink-300 transition hover:border-ink-500 hover:text-ink-100 disabled:opacity-40"
            >
              {savingPw ? "Changing…" : "Change password"}
            </button>
            <span className="ml-3 text-[11px] text-ink-500">
              At least 8 characters. Changing it signs out every other device.
            </span>
          </div>
        </form>

        {pwMsg && (
          <p className="mt-3 rounded-lg border border-bull-500/25 bg-bull-500/10 px-3 py-2 text-xs text-bull-400">
            {pwMsg}
          </p>
        )}
        {pwErr && (
          <p className="mt-3 rounded-lg border border-bear-500/30 bg-bear-500/10 px-3 py-2 text-xs text-bear-400">
            {pwErr}
          </p>
        )}
      </section>
    </div>
  );
}
