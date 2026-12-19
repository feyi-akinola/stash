import { groq } from "@ai-sdk/groq";
import { streamText } from "ai";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY! 
);

export async function POST(req: Request) {
  try {
    const { prompt, roomId } = await req.json();
    const trimmedPrompt = String(prompt ?? "").trim();
    const trimmedRoomId = String(roomId ?? "").trim();

    if (!trimmedPrompt || !trimmedRoomId) {
      return NextResponse.json(
        { error: "prompt and roomId are required" },
        { status: 400 }
      );
    }

    const session = await auth.api.getSession({ headers: await headers() });

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const trimmedUserId = session.user.id;

    const { data: participant, error: participantError }  = await supabaseAdmin.from("participant")
      .select("*")
      .eq("user_id", trimmedUserId)
      .eq("room_id", trimmedRoomId)
      .single();

    if (participantError) {
      return NextResponse.json({ error: participantError.message }, { status: 500 });
    }

    if (!participant) {
      return NextResponse.json({ error: "Participant not found" }, { status: 404 });
    }

    const { data: history, error: historyError } = await supabaseAdmin.from("message")
      .select("content, role")
      .eq("room_id", trimmedRoomId)
      .order("created_at", { ascending: false })
      .limit(10);

    if (historyError) {
      return NextResponse.json({ error: historyError.message }, { status: 500 });
    }

    const messages: {role: "assistant" | "user", content: string}[] = history?.map((message) => ({
      role: message.role === 2 ? "assistant" : "user",
      content: message.content,
    }));

    const result = streamText({
      model: groq("llama-3.3-70b-versatile"),
      system:
        "You are an expert team assistant. Use the provided conversation historyy for context. Be concise and professional.",
      messages: [
        ...messages,
        { role: "user", content: trimmedPrompt },
      ],
    });

    const encoder = new TextEncoder();
    let fullText = "";

    const stream = new ReadableStream({
      async start(controller) {
        try {
          for await (const chunk of result.textStream) {
            fullText += chunk;
            controller.enqueue(encoder.encode(chunk));
          }

          const reply = fullText.trim();
          if (reply) {
            await supabaseAdmin.from("message").insert({
              room_id: trimmedRoomId,
              content: reply,
              sender_id: trimmedUserId,
              role: 2,
              message_type: 1,
            });
          }

          controller.close();
        } catch (error) {
          controller.error(error);
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unexpected server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}