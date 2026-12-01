"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Signal } from "./types";

/**
 * Chime + desktop notification for freshly created signals.
 *
 * The tone is synthesised with the Web Audio API so there is no audio file to
 * ship, and browsers only allow it after the user has interacted with the
 * page — hence the explicit "enable sound" step in the UI.
 */
export type NotificationPermissionState =
  | "unsupported"
  | "default"
  | "granted"
  | "denied";

export function useAlerts(signals: Signal[], soundEnabled: boolean) {
  const audioRef = useRef<AudioContext | null>(null);
  const announced = useRef<Set<string>>(new Set());
  const primed = useRef(false);
  const [audioReady, setAudioReady] = useState(false);
  const [permission, setPermission] =
    useState<NotificationPermissionState>("unsupported");

  useEffect(() => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    setPermission(Notification.permission as NotificationPermissionState);
  }, []);

  const enableSound = useCallback(async () => {
    try {
      type WindowWithAudio = Window & {
        webkitAudioContext?: typeof AudioContext;
      };
      const w = window as WindowWithAudio;
      const Ctor = window.AudioContext ?? w.webkitAudioContext;
      if (!Ctor) return;

      audioRef.current ??= new Ctor();
      if (audioRef.current.state === "suspended") {
        await audioRef.current.resume();
      }
      setAudioReady(audioRef.current.state === "running");
    } catch {
      setAudioReady(false);
    }
  }, []);

  const requestNotifications = useCallback(async () => {
    if (typeof window === "undefined" || !("Notification" in window)) return;
    try {
      const result = await Notification.requestPermission();
      setPermission(result as NotificationPermissionState);
    } catch {
      /* user dismissed */
    }
  }, []);

  const beep = useCallback((side: "BUY" | "SELL") => {
    const ctx = audioRef.current;
    if (!ctx || ctx.state !== "running") return;

    // Rising pair for BUY, falling pair for SELL — audibly different.
    const notes = side === "BUY" ? [660, 990] : [550, 370];
    const now = ctx.currentTime;

    notes.forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;

      const start = now + i * 0.16;
      const end = start + 0.17;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.22, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(gain).connect(ctx.destination);
      osc.start(start);
      osc.stop(end + 0.02);
    });
  }, []);

  useEffect(() => {
    const unseen = signals.filter(
      (s) => !s.seen && !announced.current.has(s.id),
    );

    // On the very first load, adopt whatever is already there silently so a
    // page refresh doesn't replay a backlog of chimes.
    if (!primed.current) {
      primed.current = true;
      for (const s of signals) announced.current.add(s.id);
      if (unseen.length > 0) {
        void fetch("/api/signals", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ seen: unseen.map((s) => s.id) }),
        });
      }
      return;
    }

    if (unseen.length === 0) return;

    for (const s of unseen) announced.current.add(s.id);

    if (soundEnabled) beep(unseen[0].side);

    if (
      typeof window !== "undefined" &&
      "Notification" in window &&
      Notification.permission === "granted"
    ) {
      for (const s of unseen.slice(0, 4)) {
        try {
          new Notification(`${s.side} ${s.symbol} @ ₹${s.entry}`, {
            body: `Target ₹${s.target} · Stop ₹${s.stop} · Profit ₹${Math.round(s.estProfit)} on ${s.qty} shares (${s.agree}/3 agree)`,
            tag: s.id,
            icon: "/icon.svg",
          });
        } catch {
          /* notification blocked */
        }
      }
    }

    void fetch("/api/signals", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seen: unseen.map((s) => s.id) }),
    });
  }, [signals, soundEnabled, beep]);

  const testChime = useCallback(() => beep("BUY"), [beep]);

  return {
    audioReady,
    permission,
    enableSound,
    requestNotifications,
    testChime,
  };
}
