"use server";

import { auth } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { Room } from "@/types/types";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";

type CreateRoomResult = { data?: Room; error?: string };

export async function createRoom(rawName: string): Promise<CreateRoomResult> {
  const name = String(rawName ?? "").trim();

  if (!name) {
    return { error: "Room name is required" };
  }

  if (name.length > 80) {
    return { error: "Room name must be 80 characters or fewer" };
  }

  let userId: string | undefined;
  let userName: string | undefined;

  try {
    const session = await auth.api.getSession({ headers: await headers() });
    userId = session?.user?.id;
    userName = session?.user?.name;
  } catch {
    return { error: "Unable to verify your session. Please try again." };
  }

  if (!userId) {
    return { error: "Unauthorized" };
  }

  const { data: room, error: roomError } = await supabaseAdmin
    .from("room")
    .insert({ name, creator_id: userId })
    .select()
    .single();

  if (roomError || !room) {
    return { error: roomError?.message ?? "Could not create room" };
  }

  const { error: participantError } = await supabaseAdmin
    .from("participant")
    .insert({
      room_id: room.id,
      user_id: userId,
    });

  if (participantError) {
    // Roll back the room so it isn't left without a creator participant.
    await supabaseAdmin.from("room").delete().eq("id", room.id);
    return { error: participantError.message };
  }

  revalidatePath("/");
  return { data: room as Room };
}