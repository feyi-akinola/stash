import { groq } from "@ai-sdk/groq";
import { streamText } from "ai";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { headers } from "next/headers";
import { auth } from "@/lib/auth";

// How many prior text messages to give the model as conversation context.
const MAX_CONTEXT_MESSAGES = 10;

const supabaseAdmin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY! 
);

export async function POST(req: Request) {
  try {
    const { prompt, roomId, sourceMessageId } = await req.json();
    const trimmedPrompt = String(prompt ?? "").trim();
    const trimmedRoomId = String(roomId ?? "").trim();
    const trimmedSourceMessageId =
      typeof sourceMessageId === "string" ? sourceMessageId.trim() : "";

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
      .maybeSingle();

    if (participantError) {
      return NextResponse.json({ error: participantError.message }, { status: 500 });
    }

    if (!participant) {
      return NextResponse.json({ error: "Participant not found" }, { status: 404 });
    }

    // Fetch the most recent text messages, newest-first from the DB
    const { data: history, error: historyError } = await supabaseAdmin
      .from("message")
      .select("id, content, role")
      .eq("room_id", trimmedRoomId)
      .eq("message_type", 1)
      .order("created_at", { ascending: false })
      .limit(MAX_CONTEXT_MESSAGES + 1);

    if (historyError) {
      return NextResponse.json({ error: historyError.message }, { status: 500 });
    }

    // The DB returns newest-first; the model expects chronological order.
    const chronological = [...(history ?? [])].reverse();

    // The user's @ai message is persisted before /api/chat runs and its cleaned
    // prompt is appended below to avoid sending the prompt twice.
    const stripAiPrefix = (text: string) => text.replace(/^@ai\b[\s,:-]*/i, "").trim();
    const latestId = chronological[chronological.length - 1]?.id;
    const context = chronological
      .filter((message) => {
        if (message.id === trimmedSourceMessageId) return false;
        if (!trimmedSourceMessageId && message.id === latestId) {
          return !(message.role !== 2 && stripAiPrefix(message.content) === trimmedPrompt);
        }
        return true;
      })
      .slice(-MAX_CONTEXT_MESSAGES)
      .map((message) => ({
        role: message.role === 2 ? ("assistant" as const) : ("user" as const),
        content: message.content,
      }));

    // Some providers reject a conversation that starts with an assistant turn.
    while (context.length > 0 && context[0].role === "assistant") {
      context.shift();
    }

    const messages: { role: "assistant" | "user"; content: string }[] = [
      ...context,
      { role: "user", content: trimmedPrompt },
    ];

    const result = streamText({
      model: groq("llama-3.3-70b-versatile"),
      system:
        "You are an expert team assistant. Use the provided conversation history for context. Be concise and professional.",
      messages,
    });

    const encoder = new TextEncoder();
    // Client treats this byte as a failed reply. It is never stored.
    const streamError = encoder.encode("\u0000");
    const iterator = result.textStream[Symbol.asyncIterator]();
    let fullText = "";

    try {
      while (!fullText) {
        const next = await iterator.next();
        if (next.done) break;
        fullText += next.value;
      }
    } catch {
      return NextResponse.json({ error: "AI request failed" }, { status: 502 });
    }

    if (!fullText.trim()) {
      return NextResponse.json({ error: "AI request failed" }, { status: 502 });
    }

    const stream = new ReadableStream({
      async start(controller) {
        const fail = () => {
          try {
            controller.enqueue(streamError);
            controller.close();
          } catch {
            controller.error(new Error("AI request failed"));
          }
        };

        try {
          controller.enqueue(encoder.encode(fullText));

          while (true) {
            const next = await iterator.next();
            if (next.done) break;
            fullText += next.value;
            controller.enqueue(encoder.encode(next.value));
          }

          const reply = fullText.trim();
          if (reply) {
            const { error: insertError } = await supabaseAdmin.from("message").insert({
              room_id: trimmedRoomId,
              content: reply,
              sender_id: trimmedUserId,
              role: 2,
              message_type: 1,
            });

            if (insertError) {
              fail();
              return;
            }
          }

          controller.close();
        } catch {
          fail();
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