"use client";

import React, { useState, useEffect, useCallback } from "react";
import { BookingSlot, generateICSContent, createGoogleCalendarUrl, createOutlookCalendarUrl } from "@/lib/calendarUtils";
import { formatGoogleMeetUrl } from "@/lib/meetUtils";
import { dataStore } from "@/utils/dataStore";

export default function CalendarPage() {
  const [isMounted, setIsMounted] = useState(false);
  
  // Selections
  const [consultType, setConsultType] = useState("sba");
  const [timezone, setTimezone] = useState("EST");
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedSlotObj, setSelectedSlotObj] = useState<BookingSlot | null>(null);
  
  // Lead info
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [company, setCompany] = useState("");
  const [notes, setNotes] = useState("");

  // Live state
  const [slots, setSlots] = useState<BookingSlot[]>([]);
  const [isLoadingSlots, setIsLoadingSlots] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [emailStatusInfo, setEmailStatusInfo] = useState<{ status: string; provider: string } | null>(null);

  // Success details for calendar export
  const [lastBookedData, setLastBookedData] = useState<{
    booking: any;
    slot: BookingSlot;
    full_name: string;
    email: string;
    company: string;
    notes: string;
    meeting_type: string;
  } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setIsMounted(true);
    }, 50);
    return () => clearTimeout(timer);
  }, []);

  // Map timezone abbreviation to IANA name
  const getTimeZoneIANAName = (tzAbbr: string) => {
    switch (tzAbbr) {
      case "EST": return "America/New_York";
      case "CST": return "America/Chicago";
      case "MST": return "America/Denver";
      case "PST": return "America/Los_Angeles";
      case "UTC": return "UTC";
      default: return "America/New_York";
    }
  };

  // Helper to format ISO time into display time in selected timezone
  const formatSlotTime = (isoString: string, tz: string) => {
    try {
      const date = new Date(isoString);
      return date.toLocaleTimeString("en-US", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: getTimeZoneIANAName(tz)
      });
    } catch {
      return new Date(isoString).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
    }
  };

  // Generate next 7 business days starting tomorrow
  const getNextBusinessDays = () => {
    const days = [];
    let current = new Date();
    while (days.length < 7) {
      current.setDate(current.getDate() + 1);
      const dayOfWeek = current.getDay();
      if (dayOfWeek !== 0 && dayOfWeek !== 6) { // Skip Sat/Sun
        days.push(new Date(current));
      }
    }
    return days;
  };

  const businessDays = getNextBusinessDays();

  // Set default selected date on load
  useEffect(() => {
    if (!selectedDate && businessDays.length > 0) {
      setSelectedDate(businessDays[0]);
    }
  }, [businessDays, selectedDate]);

  // Fetch live slots from API
  const fetchLiveSlots = useCallback(async () => {
    setIsLoadingSlots(true);
    setErrorMessage(null);
    try {
      const res = await fetch("/api/bookings/slots?days=10");
      if (!res.ok) {
        throw new Error("Failed to load availability slots");
      }
      const data = await res.json();
      if (data.slots) {
        // In-memory deduplication by minute precision
        const uniqueSlotsMap = new Map<string, BookingSlot>();
        for (const s of data.slots) {
          const key = new Date(s.start_time).toISOString().substring(0, 16);
          const existing = uniqueSlotsMap.get(key);
          if (!existing) {
            uniqueSlotsMap.set(key, s);
          } else if (!existing.is_available && s.is_available) {
            uniqueSlotsMap.set(key, s);
          }
        }
        setSlots(Array.from(uniqueSlotsMap.values()));
      }
    } catch (err: any) {
      console.error("Error fetching live slots:", err);
      setErrorMessage("Unable to sync live calendar availability. Please refresh.");
    } finally {
      setIsLoadingSlots(false);
    }
  }, []);

  useEffect(() => {
    fetchLiveSlots();
  }, [fetchLiveSlots]);

  // Filter and deduplicate slots for currently selected date in the selected timezone
  const getSlotsForSelectedDate = () => {
    if (!selectedDate || !slots.length) return [];
    
    const tzName = getTimeZoneIANAName(timezone);
    const targetDateStr = selectedDate.toLocaleDateString("en-US", { timeZone: tzName });
    const daySlots = slots.filter((slot) => {
      const slotDate = new Date(slot.start_time);
      return slotDate.toLocaleDateString("en-US", { timeZone: tzName }) === targetDateStr;
    });

    // Deduplicate by formatted slot time so each time button appears strictly once
    const uniqueTimeMap = new Map<string, BookingSlot>();
    for (const slot of daySlots) {
      const timeKey = formatSlotTime(slot.start_time, timezone);
      const existing = uniqueTimeMap.get(timeKey);
      if (!existing) {
        uniqueTimeMap.set(timeKey, slot);
      } else if (!existing.is_available && slot.is_available) {
        uniqueTimeMap.set(timeKey, slot);
      }
    }

    return Array.from(uniqueTimeMap.values()).sort(
      (a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
    );
  };

  const currentSlots = getSlotsForSelectedDate();

  const handleBookingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDate || !selectedSlotObj) return;

    setIsSubmitting(true);
    setErrorMessage(null);
    setEmailStatusInfo(null);

    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          slot_id: selectedSlotObj.id,
          start_time: selectedSlotObj.start_time,
          end_time: selectedSlotObj.end_time,
          timezone: selectedSlotObj.timezone || "EST",
          full_name: name,
          email,
          company,
          notes,
          meeting_type: consultType,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        throw new Error(data.error || "Booking transaction failed.");
      }

      // Success
      setIsSuccess(true);
      if (data.emailResult) {
        setEmailStatusInfo(data.emailResult);
      }
      setLastBookedData({
        booking: data.booking,
        slot: selectedSlotObj,
        full_name: name,
        email,
        company,
        notes,
        meeting_type: consultType
      });

      // Save backup in local storage and sync to Supabase database
      void dataStore.submitLead({
        id: data.booking?.id || Date.now().toString(),
        type: "BOOKING",
        name,
        email,
        company,
        consultType,
        timezone,
        date: selectedDate.toLocaleDateString(),
        time: formatSlotTime(selectedSlotObj.start_time, timezone),
        notes,
      });

      // Reset form fields
      setName("");
      setEmail("");
      setCompany("");
      setNotes("");
      setSelectedSlotObj(null);

      // Refresh slots from backend to show slot is now booked
      fetchLiveSlots();

    } catch (err: any) {
      console.error("Booking error:", err);
      setErrorMessage(err.message || "Failed to finalize booking.");
      // Refresh slots in case selected slot was taken
      fetchLiveSlots();
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDownloadICS = () => {
    if (!lastBookedData) return;
    const meetUrl = formatGoogleMeetUrl(
      lastBookedData.booking?.meeting_url,
      lastBookedData.booking?.id
    );
    const icsString = generateICSContent({
      title: `Consultation: ${consultTypeNames[lastBookedData.meeting_type] || "Operations Review"}`,
      description: `Booked by ${lastBookedData.full_name} (${lastBookedData.company || "N/A"})\nEmail: ${lastBookedData.email}\nScope: ${lastBookedData.notes || "None"}\nGoogle Meet Video Link: ${meetUrl}`,
      startTime: new Date(lastBookedData.slot.start_time),
      endTime: new Date(lastBookedData.slot.end_time),
      location: meetUrl,
    });
    const blob = new Blob([icsString], { type: "text/calendar;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute("download", `inferno-consultation-${lastBookedData.booking?.id || "invite"}.ics`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const consultTypeNames: Record<string, string> = {
    sba: "SBA socioeconomic Certifications consultation (30m)",
    emergency: "FEMA Disaster recovery programmatic audit compliance (45m)",
    teaming: "Prime/Subcontractor joint-venture teaming review (30m)"
  };

  const currentMeetUrl = lastBookedData
    ? formatGoogleMeetUrl(lastBookedData.booking?.meeting_url, lastBookedData.booking?.id)
    : "";

  const googleCalUrl = lastBookedData ? createGoogleCalendarUrl({
    title: `Consultation: ${consultTypeNames[lastBookedData.meeting_type] || "Operations Review"}`,
    description: `Booked by ${lastBookedData.full_name} (${lastBookedData.company || "N/A"})\nEmail: ${lastBookedData.email}\nScope: ${lastBookedData.notes || "None"}\nGoogle Meet Video Link: ${currentMeetUrl}`,
    startTime: new Date(lastBookedData.slot.start_time),
    endTime: new Date(lastBookedData.slot.end_time),
    location: currentMeetUrl,
  }) : "#";

  const outlookCalUrl = lastBookedData ? createOutlookCalendarUrl({
    title: `Consultation: ${consultTypeNames[lastBookedData.meeting_type] || "Operations Review"}`,
    description: `Booked by ${lastBookedData.full_name} (${lastBookedData.company || "N/A"})\nEmail: ${lastBookedData.email}\nScope: ${lastBookedData.notes || "None"}\nGoogle Meet Video Link: ${currentMeetUrl}`,
    startTime: new Date(lastBookedData.slot.start_time),
    endTime: new Date(lastBookedData.slot.end_time),
    location: currentMeetUrl,
  }) : "#";

  return (
    <div className="page-view block">
      <section id="calendar">
        <div
          className={`reveal text-center max-w-[850px] mx-auto mb-10 ${isMounted ? "active" : ""}`}
        >
          <div className="section-eyebrow">Alliances &amp; Contracting</div>
          <h1 className="section-title">Operations Booking Window</h1>
          <p className="section-desc max-w-[760px] mx-auto text-center">
            Coordinate availability grids and schedule direct consultations with contracting desk officers.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-[380px_minmax(0,1fr)] xl:grid-cols-[400px_minmax(0,1fr)] gap-6 lg:gap-8 items-start mt-6">
          
          {/* Left Column: Compact Slot & Availability Picker */}
          <div className={`contact-form-container !p-4 sm:!p-5 reveal relative ${isMounted ? "active" : ""}`}>
            {/* Success Overlay */}
            <div className={`success-overlay !p-4 sm:!p-6 overflow-y-auto ${isSuccess ? "show" : ""}`} id="form-success">
              <div className="success-icon-wrapper">
                <svg viewBox="0 0 24 24">
                  <polyline points="20 6 9 17 4 12"></polyline>
                </svg>
              </div>
              <h3 className="text-base sm:text-lg font-bold">Consultation Request Submitted</h3>
              <p className="text-xs text-[var(--text-muted)] mb-3">
                Transmission received. Your requested slot has been reserved in our system.
              </p>

              {emailStatusInfo && (
                <div className={`text-xs py-1.5 px-3 rounded-md mb-4 text-center border ${
                  emailStatusInfo.status === "sent" 
                    ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/30" 
                    : "bg-yellow-500/10 text-yellow-300 border-yellow-500/30"
                }`}>
                  {emailStatusInfo.status === "sent"
                    ? "Acknowledgment email dispatched"
                    : "Transmission recorded in database"}
                </div>
              )}

              {lastBookedData && (
                <div className="flex flex-col gap-2.5 w-full max-w-[340px] mx-auto text-left">
                  {/* Status Banner */}
                  <div className="bg-[var(--panel-dark)] border border-amber-500/30 p-3 rounded-xl text-center shadow-sm">
                    <span className="text-[0.68rem] font-bold text-amber-500 uppercase tracking-wider block mb-1">
                      ⏳ Pending Operations Desk Confirmation
                    </span>
                    <p className="text-xs text-[var(--text-bright)] font-semibold mb-1">
                      {new Date(lastBookedData.slot.start_time).toLocaleDateString()} &bull; {new Date(lastBookedData.slot.start_time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })} ({lastBookedData.slot.timezone || "EST"})
                    </p>
                    <p className="text-[0.7rem] text-[var(--text-muted)] leading-relaxed mt-1.5">
                      Our administrative team is reviewing your requested consultation time. Your direct <strong>Google Meet video bridge</strong> will be emailed to <strong className="text-[var(--primary)]">{lastBookedData.email}</strong> once officially confirmed.
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={handleDownloadICS}
                    className="btn btn-secondary py-2 px-3 text-xs w-full justify-center"
                  >
                    Download Calendar (.ics)
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                  </button>
                  <a
                    href={googleCalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-secondary py-2 px-3 text-xs w-full text-center justify-center"
                  >
                    Add to Google Calendar
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
                  </a>
                  <a
                    href={outlookCalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn btn-secondary py-2 px-3 text-xs w-full text-center justify-center"
                  >
                    Add to Outlook Calendar
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"></rect><line x1="16" y1="2" x2="16" y2="6"></line><line x1="8" y1="2" x2="8" y2="6"></line><line x1="3" y1="10" x2="21" y2="10"></line></svg>
                  </a>
                  <button
                    type="button"
                    onClick={() => setIsSuccess(false)}
                    className="bg-transparent border-none text-[var(--text-muted)] hover:text-[var(--text-bright)] cursor-pointer text-xs mt-1 text-center"
                  >
                    Close Window
                  </button>
                </div>
              )}
            </div>

            {/* Header */}
            <div className="flex items-center justify-between pb-2.5 mb-3 border-b border-[var(--border)]">
              <div>
                <h2 className="font-[family-name:var(--font-space-grotesk)] text-sm sm:text-base font-bold text-[var(--text-bright)]">
                  Select Consultation Slot
                </h2>
                <p className="text-[0.68rem] text-[var(--text-muted)]">
                  Pick requirement, date &amp; available window
                </p>
              </div>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[0.62rem] font-bold bg-emerald-500/10 text-emerald-600 border border-emerald-500/20">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
                Live Desk
              </span>
            </div>

            {errorMessage && (
              <div className="bg-red-500/10 border border-red-500 rounded-lg py-2 px-3 text-red-400 text-xs mb-3">
                ⚠️ {errorMessage}
              </div>
            )}

            {/* 1. Type selection */}
            <div className="mb-2.5">
              <label className="text-[0.72rem] font-bold text-[var(--text-bright)] uppercase tracking-wider block mb-1">
                Requirement Area
              </label>
              <select
                className="form-input form-select w-full h-auto py-2 pr-8 pl-3 text-xs font-semibold text-slate-900 bg-white border border-[var(--border)] rounded-lg cursor-pointer leading-tight"
                value={consultType}
                onChange={(e) => {
                  setConsultType(e.target.value);
                  setSelectedSlotObj(null);
                }}
              >
                <option value="sba" className="text-slate-900 bg-white">SBA Socioeconomic Certifications (30m)</option>
                <option value="emergency" className="text-slate-900 bg-white">FEMA disaster program compliance (45m)</option>
                <option value="teaming" className="text-slate-900 bg-white">Strategic Joint-Venture Teaming (30m)</option>
              </select>
            </div>

            {/* 2. Timezone Selector */}
            <div className="mb-3">
              <div className="flex items-center justify-between mb-1">
                <label className="text-[0.72rem] font-bold text-[var(--text-bright)] uppercase tracking-wider block">
                  Timezone
                </label>
                <span className="text-[0.68rem] text-[var(--text-muted)] font-mono">
                  Current: {timezone}
                </span>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {["EST", "CST", "MST", "PST", "UTC"].map((tz) => (
                  <button
                    key={tz}
                    type="button"
                    onClick={() => setTimezone(tz)}
                    className={`py-1 px-1 text-[0.7rem] font-semibold rounded text-center transition-all ${
                      timezone === tz
                        ? "bg-[var(--primary)] text-white shadow-sm"
                        : "bg-[var(--panel-dark)] text-[var(--text-muted)] hover:text-[var(--text-bright)] border border-[var(--border)]"
                    }`}
                  >
                    {tz}
                  </button>
                ))}
              </div>
            </div>

            {/* 3. Calendar Grid - 7 Business Days in single compact row */}
            <div className="mb-3">
              <div className="flex items-center justify-between mb-1">
                <label className="text-[0.72rem] font-bold text-[var(--text-bright)] uppercase tracking-wider block">
                  Available Dates
                </label>
                <span className="text-[0.68rem] text-[var(--text-muted)]">
                  Next 7 Business Days
                </span>
              </div>
              <div className="grid grid-cols-7 gap-1">
                {businessDays.map((date) => {
                  const isSelected = selectedDate?.toDateString() === date.toDateString();
                  return (
                    <button
                      key={date.toISOString()}
                      type="button"
                      onClick={() => {
                        setSelectedDate(date);
                        setSelectedSlotObj(null);
                      }}
                      className={`py-1.5 px-0.5 rounded-lg border cursor-pointer flex flex-col items-center transition-all ${
                        isSelected 
                          ? "bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm scale-[1.02]" 
                          : "bg-[var(--panel-dark)] border-[var(--border)] hover:border-[var(--primary)]/50 text-[var(--text-bright)]"
                      }`}
                    >
                      <span className={`text-[0.58rem] font-semibold uppercase tracking-tight ${isSelected ? "text-white/80" : "text-[var(--text-muted)]"}`}>
                        {date.toLocaleDateString("en-US", { weekday: "short" }).slice(0, 3)}
                      </span>
                      <span className={`text-xs sm:text-sm font-bold my-0.5 leading-none ${isSelected ? "text-white" : "text-[var(--text-bright)]"}`}>
                        {date.getDate()}
                      </span>
                      <span className={`text-[0.56rem] ${isSelected ? "text-white/80" : "text-[var(--text-muted)]"}`}>
                        {date.toLocaleDateString("en-US", { month: "short" })}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* 4. Time Slots picker */}
            {selectedDate && (
              <div>
                <div className="flex justify-between items-center mb-1.5">
                  <label className="text-[0.72rem] font-bold text-[var(--text-bright)] uppercase tracking-wider">
                    Available Times ({timezone})
                  </label>
                  {isLoadingSlots && (
                    <span className="text-[0.68rem] text-[var(--primary)] animate-pulse">Syncing slots...</span>
                  )}
                </div>

                {isLoadingSlots && currentSlots.length === 0 ? (
                  <div className="py-4 text-center text-[var(--text-muted)] text-xs bg-[var(--panel-dark)] rounded-lg border border-[var(--border)]">
                    Loading live slots...
                  </div>
                ) : currentSlots.length === 0 ? (
                  <div className="py-4 text-center text-[var(--text-muted)] text-xs bg-[var(--panel-dark)] rounded-lg border border-[var(--border)]">
                    No slots available on this date.
                  </div>
                ) : (
                  <div className="grid grid-cols-3 gap-1.5 max-h-[175px] overflow-y-auto pr-1">
                    {currentSlots.map((slot) => {
                      const isSelected = selectedSlotObj?.id === slot.id;
                      const formattedTime = formatSlotTime(slot.start_time, timezone);
                      return (
                        <button
                          key={slot.id}
                          type="button"
                          onClick={() => slot.is_available && setSelectedSlotObj(slot)}
                          disabled={!slot.is_available}
                          className={`py-1.5 px-1 text-[0.72rem] font-semibold rounded-md border transition-all text-center ${
                            isSelected
                              ? "bg-[var(--primary)] text-white border-[var(--primary)] shadow-sm"
                              : slot.is_available
                              ? "bg-[var(--panel-dark)] text-[var(--text-bright)] border-[var(--border)] hover:border-[var(--primary)]/60 cursor-pointer"
                              : "bg-black/5 text-black/30 border-[var(--border)] cursor-not-allowed line-through"
                          }`}
                        >
                          {formattedTime}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Right Column: Casework Coordination & Lock Slot Form */}
          <div className={`contact-form-container !p-4 sm:!p-5 lg:!p-6 reveal relative ${isMounted ? "active" : ""}`}>
            <div className="pb-2.5 mb-3 border-b border-[var(--border)]">
              <h3 className="font-[family-name:var(--font-space-grotesk)] text-sm sm:text-base font-bold text-[var(--text-bright)]">
                Casework Coordination
              </h3>
              <p className="text-[0.68rem] text-[var(--text-muted)]">
                Provide organization details to register and lock your consultation
              </p>
            </div>

            <form onSubmit={handleBookingSubmit} className="flex flex-col gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="form-group m-0">
                  <input
                    type="text"
                    id="book-name"
                    className="form-input !py-2 !text-xs"
                    placeholder=" "
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    required
                  />
                  <label htmlFor="book-name" className="form-label !text-xs">Full Name</label>
                </div>

                <div className="form-group m-0">
                  <input
                    type="text"
                    id="book-company"
                    className="form-input !py-2 !text-xs"
                    placeholder=" "
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    required
                  />
                  <label htmlFor="book-company" className="form-label !text-xs">Agency / Organization</label>
                </div>
              </div>

              <div className="form-group m-0">
                <input
                  type="email"
                  id="book-email"
                  className="form-input !py-2 !text-xs"
                  placeholder=" "
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
                <label htmlFor="book-email" className="form-label !text-xs">Work Email</label>
              </div>

              <div className="form-group m-0">
                <textarea
                  id="book-notes"
                  className="form-input !py-2 !text-xs"
                  rows={2}
                  placeholder=" "
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  required
                ></textarea>
                <label htmlFor="book-notes" className="form-label !text-xs">Brief scope parameters</label>
              </div>

              {selectedDate && selectedSlotObj ? (
                <div className="bg-[var(--panel-dark)] border border-[var(--primary)]/30 rounded-lg p-2.5 text-xs text-[var(--text-bright)] leading-snug">
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-bold text-[var(--primary)] text-[0.68rem] uppercase tracking-wider">
                      Selected Booking Summary
                    </span>
                    <span className="text-[0.62rem] px-1.5 py-0.5 rounded bg-emerald-500/10 text-emerald-600 font-bold border border-emerald-500/20">
                      Slot Ready
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-2 gap-y-0.5 text-[0.72rem]">
                    <div><span className="text-[var(--text-muted)]">Date:</span> <span className="font-semibold">{selectedDate.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" })}</span></div>
                    <div><span className="text-[var(--text-muted)]">Time:</span> <span className="font-bold text-[var(--primary)]">{formatSlotTime(selectedSlotObj.start_time, timezone)} ({timezone})</span></div>
                    <div className="col-span-1 sm:col-span-2 text-[0.68rem] text-[var(--text-muted)] truncate"><span className="text-[var(--text-bright)] font-medium">{consultTypeNames[consultType]}</span></div>
                  </div>
                </div>
              ) : (
                <div className="text-[0.72rem] text-amber-600 dark:text-amber-400 bg-amber-500/10 border border-dashed border-amber-500/30 rounded-lg p-2 text-center">
                  👉 Select a date and available time slot on the left to lock your appointment.
                </div>
              )}

              <button
                type="submit"
                className="btn-submit !py-2.5 !text-xs font-bold"
                disabled={isSubmitting || !selectedDate || !selectedSlotObj}
              >
                {isSubmitting ? (
                  <>
                    Locking Slot...
                    <svg
                      className="animate-spin ml-2"
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.5"
                    >
                      <line x1="12" y1="2" x2="12" y2="6"></line>
                      <line x1="12" y1="18" x2="12" y2="22"></line>
                      <line x1="4.93" y1="4.93" x2="7.76" y2="7.76"></line>
                      <line x1="16.24" y1="16.24" x2="19.07" y2="19.07"></line>
                      <line x1="2" y1="12" x2="6" y2="12"></line>
                      <line x1="18" y1="12" x2="22" y2="12"></line>
                      <line x1="4.93" y1="19.07" x2="7.76" y2="16.24"></line>
                      <line x1="16.24" y1="7.76" x2="19.07" y2="4.93"></line>
                    </svg>
                  </>
                ) : (
                  <>
                    Lock Appointment Slot
                    <svg className="ml-1.5" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
                      <line x1="22" y1="2" x2="11" y2="13"></line>
                      <polygon points="22 2 15 22 11 13 2 9 22 2"></polygon>
                    </svg>
                  </>
                )}
              </button>
            </form>
          </div>
        </div>
      </section>

      <style jsx global>{`
        @keyframes spin {
          100% {
            transform: rotate(360deg);
          }
        }
      `}</style>
    </div>
  );
}
