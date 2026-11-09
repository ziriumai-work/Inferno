"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import { isValidGoogleMeetUrl, cleanUrlString } from "@/lib/meetUtils";

interface MeetClientProps {
  initialBookingId?: string;
  bookingData?: {
    id: string;
    full_name?: string;
    email?: string;
    company?: string;
    meeting_type?: string;
    meeting_url?: string;
    status?: string;
    delay_minutes?: number;
    delay_message?: string;
    slot?: {
      start_time: string;
      end_time: string;
      timezone: string;
    };
  } | null;
  googleMeetUrl: string;
}

const CONSULT_TITLES: Record<string, string> = {
  sba: "SBA Socioeconomic Certifications Consultation",
  emergency: "FEMA Disaster Recovery Programmatic Audit Compliance",
  teaming: "Prime/Subcontractor Joint-Venture Teaming Review",
};

export default function MeetClient({
  initialBookingId,
  bookingData,
  googleMeetUrl: propGoogleMeetUrl,
}: MeetClientProps) {
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState<number | null>(3);
  const [autoRedirectCancelled, setAutoRedirectCancelled] = useState(false);

  const booking = bookingData;
  const meetUrl = cleanUrlString(propGoogleMeetUrl);
  const isValidMeet = isValidGoogleMeetUrl(meetUrl);

  // Auto-redirect to Google Meet after short countdown
  useEffect(() => {
    if (!isValidMeet || autoRedirectCancelled) return;

    if (countdown === null || countdown <= 0) {
      if (typeof window !== "undefined") {
        window.location.href = meetUrl;
      }
      return;
    }

    const timer = setTimeout(() => {
      setCountdown((prev) => (prev !== null && prev > 1 ? prev - 1 : 0));
    }, 1000);

    return () => clearTimeout(timer);
  }, [countdown, autoRedirectCancelled, isValidMeet, meetUrl]);

  // Formatted date and time
  const formattedTime = booking?.slot?.start_time
    ? new Date(booking.slot.start_time).toLocaleString("en-US", {
        weekday: "short",
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZoneName: "short",
      })
    : null;

  const handleCopyLink = () => {
    if (typeof window !== "undefined") {
      navigator.clipboard.writeText(meetUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="min-h-screen bg-[#070b14] text-white flex flex-col font-[family-name:var(--font-space-grotesk)]">
      {/* Top Navigation & Status Bar */}
      <header className="border-b border-white/10 bg-[#0a1020]/90 backdrop-blur-md sticky top-0 z-40 px-4 sm:px-6 py-3.5">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link href="/" className="flex items-center gap-2 group">
              <span className="text-xl">🔥</span>
              <span className="font-bold text-sm sm:text-base tracking-wider uppercase text-white group-hover:text-[var(--primary)] transition-colors">
                The Inferno Group
              </span>
            </Link>
            <span className="hidden sm:inline-block w-px h-4 bg-white/20"></span>
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[0.68rem] font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 font-mono">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
              Google Meet Consultation Bridge
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {isValidMeet && (
              <a
                href={meetUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3.5 sm:px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-xl text-xs font-bold transition-all shadow-md active:scale-95 flex items-center gap-1.5"
              >
                <span>🎥</span>
                <span>Launch Google Meet</span>
                <span>&rarr;</span>
              </a>
            )}

            <button
              type="button"
              onClick={handleCopyLink}
              className="px-3 py-2 bg-white/5 hover:bg-white/10 border border-white/15 text-white/90 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 font-mono"
            >
              <span>{copied ? "✓ Copied" : "📋 Copy Link"}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Consultation Banner / Details */}
      {booking && (
        <section className="bg-gradient-to-r from-[#0d1b3d]/90 to-[#122452]/90 border-b border-white/10 px-4 sm:px-6 py-3">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <span className="text-[var(--primary)]">Session:</span>
                <span>{CONSULT_TITLES[booking.meeting_type || ""] || "Executive Consultation"}</span>
              </div>
              {booking.full_name && (
                <div className="text-white/80">
                  <span className="text-white/40">Participant:</span> {booking.full_name}
                </div>
              )}
              {formattedTime && (
                <div className="text-emerald-400 font-mono font-semibold">
                  <span>⏰ {formattedTime}</span>
                </div>
              )}
            </div>

            {booking.delay_minutes && booking.delay_minutes > 0 ? (
              <div className="px-3 py-1 bg-amber-500/20 border border-amber-500/40 text-amber-300 rounded-lg font-mono text-[0.72rem]">
                ⏳ Notice: Cadre running +{booking.delay_minutes}m behind
                {booking.delay_message ? ` (${booking.delay_message})` : ""}
              </div>
            ) : (
              <div className="text-white/60 text-[0.72rem] font-mono">
                Status: <span className="text-emerald-400 capitalize">{booking.status || "Confirmed"}</span>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Main Google Meet Card Arena */}
      <main className="flex-1 flex flex-col items-center justify-center p-4 sm:p-6 md:p-8 max-w-4xl w-full mx-auto">
        <div className="w-full bg-[#0c1220] border border-white/10 rounded-2xl sm:rounded-3xl p-6 sm:p-10 shadow-2xl relative text-center space-y-6">
          <div className="w-20 h-20 rounded-full bg-blue-500/10 border border-blue-500/30 flex items-center justify-center mx-auto text-4xl shadow-lg">
            🎥
          </div>

          <div className="space-y-2 max-w-lg mx-auto">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 font-mono">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
              Google Meet Video Room Ready
            </div>
            <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">
              Join Your Consultation on Google Meet
            </h1>
            <p className="text-xs sm:text-sm text-white/70 leading-relaxed">
              Connect directly with our advisory cadre in your official Google Meet conference room.
              Compatible with all web browsers and the Google Meet app.
            </p>
          </div>

          {/* Countdown notice */}
          {!autoRedirectCancelled && countdown !== null && countdown > 0 && (
            <div className="p-3 bg-blue-500/10 border border-blue-500/30 rounded-xl text-xs font-mono text-blue-300 inline-flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-blue-400 animate-ping"></span>
              <span>Redirecting to Google Meet in {countdown}s...</span>
              <button
                type="button"
                onClick={() => setAutoRedirectCancelled(true)}
                className="underline hover:text-white cursor-pointer ml-1"
              >
                (Stay on this page)
              </button>
            </div>
          )}

          {/* Direct Link Box */}
          <div className="p-3.5 bg-white/5 border border-white/10 rounded-xl font-mono text-xs sm:text-sm text-blue-300 break-all select-all max-w-md mx-auto">
            {meetUrl}
          </div>

          {/* Primary Action Buttons */}
          <div className="flex flex-col sm:flex-row items-center justify-center gap-3 max-w-md mx-auto">
            <a
              href={meetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto flex-1 inline-flex items-center justify-center gap-2 px-6 py-3.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-xl text-sm font-bold shadow-lg transition-all active:scale-95 cursor-pointer"
            >
              <span>Join Google Meet Now</span>
              <span>&rarr;</span>
            </a>
            <button
              type="button"
              onClick={handleCopyLink}
              className="w-full sm:w-auto px-5 py-3.5 bg-white/10 hover:bg-white/15 border border-white/15 text-white rounded-xl text-sm font-semibold transition-all cursor-pointer font-mono"
            >
              {copied ? "✓ Copied" : "📋 Copy Link"}
            </button>
          </div>

          {/* Technical Guidance */}
          <div className="pt-4 border-t border-white/10 text-xs text-white/50 max-w-lg mx-auto leading-relaxed">
            💡 <strong>Google Meet Tips:</strong> When prompted, grant your browser permission to use your camera and microphone. If joining from a phone, the Google Meet app will open automatically.
          </div>
        </div>

        {/* Footer Support */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 text-xs text-white/50 px-2 font-mono w-full">
          <div>
            Need assistance? Reach Operations Desk directly at{" "}
            <a href="mailto:operations@theinfernogroup.com" className="text-[var(--primary)] hover:underline">
              operations@theinfernogroup.com
            </a>
          </div>
          <div>UEI: QW6RHJACHA56 &bull; CAGE: 22VP2 &bull; SBA HUBZone &amp; VOSB</div>
        </div>
      </main>
    </div>
  );
}
