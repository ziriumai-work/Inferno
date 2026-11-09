import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { syncExternalCalendarBusyBlocks } from "@/lib/calendarSync";

// Standard daily business hours in Eastern Time (09:00 AM to 04:30 PM EST/EDT)
const DAILY_SLOT_TIMES = [
  { startHour: 9, startMin: 0, durationMin: 30 },
  { startHour: 9, startMin: 30, durationMin: 30 },
  { startHour: 10, startMin: 0, durationMin: 30 },
  { startHour: 10, startMin: 30, durationMin: 30 },
  { startHour: 11, startMin: 0, durationMin: 30 },
  { startHour: 13, startMin: 30, durationMin: 30 },
  { startHour: 14, startMin: 0, durationMin: 30 },
  { startHour: 14, startMin: 30, durationMin: 30 },
  { startHour: 15, startMin: 0, durationMin: 30 },
  { startHour: 15, startMin: 30, durationMin: 30 },
  { startHour: 16, startMin: 0, durationMin: 30 },
];

/**
 * Normalizes an ISO timestamp or Date object to a minute-precision string key: "YYYY-MM-DDTHH:mm"
 */
function getMinuteKey(dateInput: string | Date): string {
  try {
    return new Date(dateInput).toISOString().substring(0, 16);
  } catch {
    return String(dateInput);
  }
}

/**
 * Format date in Eastern Time as YYYY-MM-DD
 */
function getEasternDateString(date: Date): string {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  return formatter.format(date);
}

/**
 * Scans database booking_slots, finds any duplicate rows sharing the exact same minute,
 * preserves the active/booked or canonical row, and deletes all redundant duplicates.
 */
async function purgeDatabaseDuplicateSlots(supabase: any) {
  try {
    // 1. Fetch active bookings to guarantee we NEVER delete a booked slot
    const { data: dbBookings } = await supabase
      .from("bookings")
      .select("slot_id")
      .neq("status", "cancelled");

    const bookedSlotIds = new Set(
      (dbBookings || []).map((b: any) => b.slot_id).filter(Boolean)
    );

    // 2. Fetch all slots from database
    const { data: allSlots, error: fetchErr } = await supabase
      .from("booking_slots")
      .select("id, start_time, end_time, is_available")
      .order("start_time", { ascending: true });

    if (fetchErr || !allSlots || allSlots.length <= 1) {
      return { removedCount: 0 };
    }

    const seenMap = new Map<string, any>();
    const duplicateIdsToDelete: string[] = [];

    for (const slot of allSlots) {
      const key = getMinuteKey(slot.start_time);
      if (!seenMap.has(key)) {
        seenMap.set(key, slot);
      } else {
        const existing = seenMap.get(key);
        const isCurrentBooked = bookedSlotIds.has(slot.id) || !slot.is_available;
        const isExistingBooked = bookedSlotIds.has(existing.id) || !existing.is_available;

        if (isCurrentBooked && !isExistingBooked) {
          // Retain current booked slot, mark existing for deletion
          duplicateIdsToDelete.push(existing.id);
          seenMap.set(key, slot);
        } else {
          // Current is redundant duplicate
          duplicateIdsToDelete.push(slot.id);
        }
      }
    }

    if (duplicateIdsToDelete.length > 0) {
      console.log(`[Slots Deduplication] Purging ${duplicateIdsToDelete.length} duplicate slots from Supabase...`);
      for (let i = 0; i < duplicateIdsToDelete.length; i += 50) {
        const batch = duplicateIdsToDelete.slice(i, i + 50);
        await supabase.from("booking_slots").delete().in("id", batch);
      }
    }

    return { removedCount: duplicateIdsToDelete.length };
  } catch (err) {
    console.warn("[Slots Deduplication] Error during cleanup:", err);
    return { removedCount: 0 };
  }
}

export async function GET(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { searchParams } = new URL(request.url);

    const startDateParam = searchParams.get("startDate");
    const daysParam = parseInt(searchParams.get("days") || "7", 10);

    let baseDate = startDateParam ? new Date(startDateParam) : new Date();
    baseDate.setHours(0, 0, 0, 0);

    // Calculate start and end date boundaries for query
    const endDate = new Date(baseDate);
    endDate.setDate(endDate.getDate() + daysParam + 2);

    // 1. Query existing slots from Supabase
    const { data: existingSlots, error: fetchError } = await supabase
      .from("booking_slots")
      .select("*")
      .gte("start_time", baseDate.toISOString())
      .lte("start_time", endDate.toISOString())
      .order("start_time", { ascending: true });

    if (fetchError) {
      console.warn("Notice: booking_slots query error:", fetchError.message);
    }

    // 2. Automatically deduplicate retrieved existing slots and purge duplicates from DB
    const bookedIds = new Set<string>();
    try {
      const { data: dbBookings } = await supabase
        .from("bookings")
        .select("slot_id")
        .neq("status", "cancelled");
      (dbBookings || []).forEach((b: any) => {
        if (b.slot_id) bookedIds.add(b.slot_id);
      });
    } catch {}

    const deduplicatedDbSlots: any[] = [];
    const duplicateIdsToPurge: string[] = [];
    const seenDbMinutes = new Map<string, any>();

    for (const slot of existingSlots || []) {
      const minKey = getMinuteKey(slot.start_time);
      if (!seenDbMinutes.has(minKey)) {
        seenDbMinutes.set(minKey, slot);
        deduplicatedDbSlots.push(slot);
      } else {
        const existing = seenDbMinutes.get(minKey);
        const isCurrentBooked = bookedIds.has(slot.id) || !slot.is_available;
        const isExistingBooked = bookedIds.has(existing.id) || !existing.is_available;

        if (isCurrentBooked && !isExistingBooked) {
          duplicateIdsToPurge.push(existing.id);
          seenDbMinutes.set(minKey, slot);
          const idx = deduplicatedDbSlots.findIndex((s) => s.id === existing.id);
          if (idx !== -1) deduplicatedDbSlots[idx] = slot;
        } else {
          duplicateIdsToPurge.push(slot.id);
        }
      }
    }

    // Purge duplicate rows from Supabase in the background
    if (duplicateIdsToPurge.length > 0) {
      void supabase.from("booking_slots").delete().in("id", duplicateIdsToPurge);
    }

    const effectiveSlots: any[] = [...deduplicatedDbSlots];

    // 3. Check upcoming business days. If a day has NO slots at all, generate default business slots
    const businessDays: string[] = [];
    let curr = new Date(baseDate);
    while (businessDays.length < daysParam) {
      const dayOfWeek = curr.getDay();
      if (dayOfWeek !== 0 && dayOfWeek !== 6) {
        businessDays.push(getEasternDateString(curr));
      }
      curr.setDate(curr.getDate() + 1);
    }

    // Set of dates (YYYY-MM-DD) that already have at least one slot in effectiveSlots
    const datesWithExistingSlots = new Set<string>();
    for (const s of effectiveSlots) {
      datesWithExistingSlots.add(getEasternDateString(new Date(s.start_time)));
    }

    const newSlotsToInsert: Array<{ start_time: string; end_time: string; timezone: string; is_available: boolean }> = [];

    for (const dateStr of businessDays) {
      // ONLY auto-generate if that day has ZERO consultation slots
      if (datesWithExistingSlots.has(dateStr)) continue;

      for (const slotDef of DAILY_SLOT_TIMES) {
        const startHStr = String(slotDef.startHour).padStart(2, "0");
        const startMStr = String(slotDef.startMin).padStart(2, "0");
        const slotStart = parseSlotDateTime(dateStr, `${startHStr}:${startMStr}`, "EST");
        const slotEnd = new Date(slotStart.getTime() + slotDef.durationMin * 60 * 1000);

        const minKey = getMinuteKey(slotStart);
        if (!seenDbMinutes.has(minKey)) {
          seenDbMinutes.set(minKey, true);
          newSlotsToInsert.push({
            start_time: slotStart.toISOString(),
            end_time: slotEnd.toISOString(),
            timezone: "EST",
            is_available: true,
          });
        }
      }
    }

    if (newSlotsToInsert.length > 0) {
      try {
        const { data: insertedSlots, error: insertError } = await supabase
          .from("booking_slots")
          .insert(newSlotsToInsert)
          .select();

        if (!insertError && insertedSlots) {
          effectiveSlots.push(...insertedSlots);
        } else {
          for (const s of newSlotsToInsert) {
            effectiveSlots.push({ ...s, id: crypto.randomUUID() });
          }
        }
      } catch (insertErr) {
        console.warn("Could not persist generated slots to Supabase:", insertErr);
        for (const s of newSlotsToInsert) {
          effectiveSlots.push({ ...s, id: crypto.randomUUID() });
        }
      }
    }

    // 4. Live sync external calendar (Google / Outlook freebusy) real-time
    const syncedSlots = await syncExternalCalendarBusyBlocks(
      supabase,
      effectiveSlots,
      baseDate,
      endDate
    );

    // 5. Final strict deduplication & sorting
    const nowTimestamp = Date.now();
    const finalSlotsMap = new Map<string, any>();

    for (const s of syncedSlots) {
      if (new Date(s.start_time).getTime() <= nowTimestamp) continue;
      const key = getMinuteKey(s.start_time);
      if (!finalSlotsMap.has(key)) {
        finalSlotsMap.set(key, s);
      } else {
        const existing = finalSlotsMap.get(key);
        // If either is booked or unavailable, enforce unavailable status
        if (existing.is_available && !s.is_available) {
          finalSlotsMap.set(key, s);
        }
      }
    }

    const finalSlots = Array.from(finalSlotsMap.values()).sort(
      (a, b) => new Date(a.start_time).getTime() - new Date(b.start_time).getTime()
    );

    return NextResponse.json(
      { slots: finalSlots, count: finalSlots.length, syncedAt: new Date().toISOString() },
      { status: 200 }
    );
  } catch (err: any) {
    console.error("API error in GET /api/bookings/slots:", err);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

/**
 * Helper to construct an exact UTC Date from date string, time string, and timezone.
 */
function parseSlotDateTime(dateStr: string, timeStr: string, timezone: string = "EST"): Date {
  const [year, month, day] = dateStr.split("-").map(Number);
  const [hours, minutes] = timeStr.split(":").map(Number);

  const tzMap: Record<string, string> = {
    EST: "America/New_York",
    EDT: "America/New_York",
    CST: "America/Chicago",
    CDT: "America/Chicago",
    MST: "America/Denver",
    MDT: "America/Denver",
    PST: "America/Los_Angeles",
    PDT: "America/Los_Angeles",
    UTC: "UTC",
  };
  const ianaTz = tzMap[timezone.toUpperCase()] || timezone || "America/New_York";

  const approxUtc = new Date(Date.UTC(year, month - 1, day, hours, minutes));
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: ianaTz,
    timeZoneName: "shortOffset",
  });
  const parts = formatter.formatToParts(approxUtc);
  const tzPart = parts.find((p) => p.type === "timeZoneName")?.value || "GMT-5";
  const match = tzPart.match(/GMT([+-]\d+)(?::(\d+))?/);

  let offsetMinutes = -300;
  if (match) {
    const h = parseInt(match[1], 10);
    const m = match[2] ? parseInt(match[2], 10) : 0;
    offsetMinutes = h * 60 + (h >= 0 ? m : -m);
  }

  const utcMillis = Date.UTC(year, month - 1, day, hours, minutes) - offsetMinutes * 60 * 1000;
  return new Date(utcMillis);
}

/**
 * POST /api/bookings/slots
 * Allows administrators to create consultation availability slots individually or in day batches.
 */
export async function POST(request: NextRequest) {
  try {
    const supabase = await createClient();
    const body = await request.json();

    // 1. Dedicated Deduplication Action (Manual or Triggered)
    if (body.action === "deduplicate") {
      const result = await purgeDatabaseDuplicateSlots(supabase);
      return NextResponse.json({
        success: true,
        message: `Purged ${result.removedCount} duplicate slots from database.`,
        removedCount: result.removedCount,
      });
    }

    const rawSlotsToInsert: Array<{
      start_time: string;
      end_time: string;
      timezone: string;
      is_available: boolean;
    }> = [];

    if (Array.isArray(body.slots)) {
      // Explicit array of slots
      for (const s of body.slots) {
        if (!s.start_time || !s.end_time) continue;
        rawSlotsToInsert.push({
          start_time: new Date(s.start_time).toISOString(),
          end_time: new Date(s.end_time).toISOString(),
          timezone: s.timezone || "EST",
          is_available: s.is_available !== undefined ? s.is_available : true,
        });
      }
    } else if (body.batch && body.date) {
      // Generate day batch slots (e.g. 9 AM - 5 PM)
      const dateStr = body.date;
      const startHour = Number(body.startHour ?? 9);
      const endHour = Number(body.endHour ?? 17);
      const intervalMinutes = Number(body.intervalMinutes ?? 30);
      const timezone = body.timezone || "EST";
      const skipLunch = Boolean(body.skipLunch ?? true);

      let currentMinuteTotal = startHour * 60;
      const endMinuteTotal = endHour * 60;

      while (currentMinuteTotal + intervalMinutes <= endMinuteTotal) {
        const h = Math.floor(currentMinuteTotal / 60);
        const m = currentMinuteTotal % 60;

        if (skipLunch && h === 12) {
          currentMinuteTotal += intervalMinutes;
          continue;
        }

        const startHStr = String(h).padStart(2, "0");
        const startMStr = String(m).padStart(2, "0");
        const slotStart = parseSlotDateTime(dateStr, `${startHStr}:${startMStr}`, timezone);
        const slotEnd = new Date(slotStart.getTime() + intervalMinutes * 60 * 1000);

        rawSlotsToInsert.push({
          start_time: slotStart.toISOString(),
          end_time: slotEnd.toISOString(),
          timezone,
          is_available: true,
        });

        currentMinuteTotal += intervalMinutes;
      }
    } else if (body.date && body.time) {
      // Single slot with date & time
      const timezone = body.timezone || "EST";
      const durationMin = Number(body.duration || body.durationMinutes || 30);
      const slotStart = parseSlotDateTime(body.date, body.time, timezone);
      const slotEnd = body.end_time
        ? new Date(body.end_time)
        : new Date(slotStart.getTime() + durationMin * 60 * 1000);

      rawSlotsToInsert.push({
        start_time: slotStart.toISOString(),
        end_time: slotEnd.toISOString(),
        timezone,
        is_available: body.is_available !== undefined ? body.is_available : true,
      });
    } else if (body.start_time) {
      // Direct ISO start_time
      const slotStart = new Date(body.start_time);
      const durationMin = Number(body.duration || body.durationMinutes || 30);
      const slotEnd = body.end_time
        ? new Date(body.end_time)
        : new Date(slotStart.getTime() + durationMin * 60 * 1000);

      rawSlotsToInsert.push({
        start_time: slotStart.toISOString(),
        end_time: slotEnd.toISOString(),
        timezone: body.timezone || "EST",
        is_available: body.is_available !== undefined ? body.is_available : true,
      });
    } else {
      return NextResponse.json(
        {
          error:
            "Invalid parameters. Provide either {date, time, duration}, {start_time, end_time}, or {batch: true, date}.",
        },
        { status: 400 }
      );
    }

    if (rawSlotsToInsert.length === 0) {
      return NextResponse.json({ error: "No valid slots generated to insert." }, { status: 400 });
    }

    // 2. In-memory self-deduplication of requested slots by minute key
    const uniqueRequestedMap = new Map<string, (typeof rawSlotsToInsert)[0]>();
    for (const slot of rawSlotsToInsert) {
      const minKey = getMinuteKey(slot.start_time);
      if (!uniqueRequestedMap.has(minKey)) {
        uniqueRequestedMap.set(minKey, slot);
      }
    }
    const slotsToInsert = Array.from(uniqueRequestedMap.values());

    // 3. Find min and max timestamps to query existing slots in that time window
    const minTimestamp = Math.min(...slotsToInsert.map((s) => new Date(s.start_time).getTime()));
    const maxTimestamp = Math.max(...slotsToInsert.map((s) => new Date(s.start_time).getTime()));

    const windowStart = new Date(minTimestamp - 3600000).toISOString();
    const windowEnd = new Date(maxTimestamp + 3600000).toISOString();

    const { data: existingSlotsInWindow } = await supabase
      .from("booking_slots")
      .select("id, start_time")
      .gte("start_time", windowStart)
      .lte("start_time", windowEnd);

    const existingMinuteSet = new Set(
      (existingSlotsInWindow || []).map((s: any) => getMinuteKey(s.start_time))
    );

    const uniqueToInsert = slotsToInsert.filter(
      (s) => !existingMinuteSet.has(getMinuteKey(s.start_time))
    );

    if (uniqueToInsert.length === 0) {
      return NextResponse.json(
        {
          success: true,
          message: "All requested slot(s) already exist in your live calendar.",
          count: 0,
        },
        { status: 200 }
      );
    }

    const { data: inserted, error: insertError } = await supabase
      .from("booking_slots")
      .insert(uniqueToInsert)
      .select();

    if (insertError) {
      console.error("Error creating booking slots:", insertError);
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }

    return NextResponse.json(
      {
        success: true,
        message: `Successfully created ${inserted?.length || uniqueToInsert.length} consultation slot(s).`,
        count: inserted?.length || uniqueToInsert.length,
        slots: inserted || uniqueToInsert,
      },
      { status: 201 }
    );
  } catch (err: any) {
    console.error("API error in POST /api/bookings/slots:", err);
    return NextResponse.json({ error: err.message || "Internal Server Error" }, { status: 500 });
  }
}

/**
 * DELETE /api/bookings/slots
 * Deletes an unbooked availability slot.
 */
export async function DELETE(request: NextRequest) {
  try {
    const supabase = await createClient();
    const { searchParams } = new URL(request.url);
    let id = searchParams.get("id");

    if (!id) {
      try {
        const body = await request.json();
        id = body.id;
      } catch {}
    }

    if (!id) {
      return NextResponse.json({ error: "Slot ID is required." }, { status: 400 });
    }

    // Check if slot has a linked booking
    const { data: linkedBooking } = await supabase
      .from("bookings")
      .select("id, full_name, email")
      .eq("slot_id", id)
      .maybeSingle();

    if (linkedBooking) {
      return NextResponse.json(
        {
          error: `Cannot delete this slot because it is already reserved by ${linkedBooking.full_name} (${linkedBooking.email}). Please cancel or reschedule the booking first.`,
        },
        { status: 409 }
      );
    }

    const { error: deleteError } = await supabase
      .from("booking_slots")
      .delete()
      .eq("id", id);

    if (deleteError) {
      return NextResponse.json({ error: deleteError.message }, { status: 500 });
    }

    return NextResponse.json({ success: true, id, message: "Slot deleted successfully." }, { status: 200 });
  } catch (err: any) {
    console.error("API error in DELETE /api/bookings/slots:", err);
    return NextResponse.json({ error: err.message || "Internal Server Error" }, { status: 500 });
  }
}
