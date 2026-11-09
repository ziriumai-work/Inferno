import type { Metadata } from "next";
import { Suspense } from "react";
import MeetClient from "./MeetClient";
import { constructMetadata } from "@/lib/seoConfig";
import { createClient } from "@/lib/supabase/server";
import {
  isValidGoogleMeetUrl,
  cleanUrlString,
  getDefaultGoogleMeetUrl,
  formatGoogleMeetUrl,
} from "@/lib/meetUtils";
import { isGoogleCalendarConnected, createGoogleCalendarMeetingEvent } from "@/lib/googleCalendar";

export const dynamic = "force-dynamic";

export const metadata: Metadata = constructMetadata({
  title: "Google Meet Video Consultation | The Inferno Group LLC",
  description:
    "Official Google Meet video conference bridge for B2G contracting consultations, teaming reviews, and disaster recovery audits.",
  path: "/meet",
});

export default async function MeetPage(props: {
  searchParams?: Promise<{ id?: string; booking?: string }>;
}) {
  const searchParams = await props.searchParams;
  const rawId = searchParams?.id || searchParams?.booking || "";
  const bookingId = cleanUrlString(rawId);

  let googleMeetUrl: string = getDefaultGoogleMeetUrl();
  let bookingData: any = null;
  let defaultMeetingUrl: string =
    cleanUrlString(process.env.NEXT_PUBLIC_DEFAULT_GOOGLE_MEET_URL) || getDefaultGoogleMeetUrl();

  try {
    const supabase = await createClient();

    // 1. Fetch site settings default meeting link if configured by admin
    try {
      const { data: settingsRow } = await supabase
        .from("site_settings")
        .select("value")
        .eq("key", "inferno_site_settings_v1")
        .maybeSingle();

      if (settingsRow?.value?.defaultMeetingUrl) {
        const cleaned = cleanUrlString(settingsRow.value.defaultMeetingUrl);
        if (cleaned && isValidGoogleMeetUrl(cleaned)) {
          defaultMeetingUrl = cleaned;
        }
      }
    } catch {
      // Non-blocking
    }

    if (bookingId) {
      const { data, error } = await supabase
        .from("bookings")
        .select(`
          id,
          full_name,
          email,
          company,
          notes,
          meeting_type,
          meeting_url,
          status,
          delay_minutes,
          delay_message,
          booking_slots (
            start_time,
            end_time,
            timezone
          )
        `)
        .eq("id", bookingId)
        .maybeSingle();

      if (data && !error) {
        const slotData: any = Array.isArray(data.booking_slots)
          ? data.booking_slots[0]
          : data.booking_slots;

        bookingData = {
          id: data.id,
          full_name: data.full_name,
          email: data.email,
          company: data.company,
          meeting_type: data.meeting_type,
          meeting_url: data.meeting_url,
          status: data.status,
          delay_minutes: data.delay_minutes,
          delay_message: data.delay_message,
          slot: slotData,
        };

        // If booking has a valid Google Meet URL, use it
        if (data.meeting_url && isValidGoogleMeetUrl(data.meeting_url)) {
          googleMeetUrl = formatGoogleMeetUrl(data.meeting_url, bookingId, defaultMeetingUrl);
        } else {
          // If Google Calendar is authenticated, create meeting event with Google Meet
          const isConnected = await isGoogleCalendarConnected();
          if (isConnected) {
            try {
              const startTime = slotData?.start_time
                ? new Date(slotData.start_time)
                : new Date();
              const endTime = slotData?.end_time
                ? new Date(slotData.end_time)
                : new Date(startTime.getTime() + 30 * 60 * 1000);

              const calEvent = await createGoogleCalendarMeetingEvent({
                summary: `Consultation: ${data.meeting_type || "Operations Review"} - ${data.full_name}`,
                description: `Booked by ${data.full_name} (${data.company || "N/A"})\nEmail: ${data.email}\nScope: ${data.notes || "None"}`,
                startTime,
                endTime,
                attendeeEmail: data.email,
                attendeeName: data.full_name,
                bookingId: data.id,
              });

              if (calEvent.success && calEvent.meetingUrl) {
                googleMeetUrl = calEvent.meetingUrl;
                await supabase
                  .from("bookings")
                  .update({ meeting_url: calEvent.meetingUrl })
                  .eq("id", data.id);
              }
            } catch (calErr) {
              console.warn("Could not create calendar event in /meet:", calErr);
            }
          }

          if (!googleMeetUrl || !isValidGoogleMeetUrl(googleMeetUrl)) {
            googleMeetUrl = formatGoogleMeetUrl(undefined, bookingId, defaultMeetingUrl);
          }
        }
      } else {
        googleMeetUrl = formatGoogleMeetUrl(undefined, bookingId, defaultMeetingUrl);
      }
    } else {
      googleMeetUrl = formatGoogleMeetUrl(undefined, undefined, defaultMeetingUrl);
    }
  } catch (err) {
    console.warn("Could not process /meet data:", err);
    googleMeetUrl = formatGoogleMeetUrl(undefined, bookingId, defaultMeetingUrl);
  }

  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#070b14] text-white flex items-center justify-center">
          <div className="flex flex-col items-center gap-3">
            <div className="w-8 h-8 border-3 border-[var(--primary)] border-t-transparent rounded-full animate-spin"></div>
            <p className="text-sm font-mono text-gray-400">Connecting to Google Meet Video Room...</p>
          </div>
        </div>
      }
    >
      <MeetClient
        initialBookingId={bookingId}
        bookingData={bookingData}
        googleMeetUrl={googleMeetUrl}
      />
    </Suspense>
  );
}
