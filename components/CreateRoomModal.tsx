"use client";

import { FormEvent, useCallback, useState } from "react";
import { Loader2 } from "lucide-react";
import Modal from "@/components/Modal";
import { createRoom } from "@/app/actions/rooms";
import { Room } from "@/types/types";

type CreateRoomModalProps = {
  onClose: () => void;
  onCreated: (room: Room) => void;
};

const CreateRoomModal = ({ onClose, onCreated }: CreateRoomModalProps) => {
  const [name, setName] = useState<string>("");
  const [errorMsg, setErrorMsg] = useState<string>("");
  const [creating, setCreating] = useState<boolean>(false);

  const handleDismiss = useCallback(() => {
    if (creating) return;
    onClose();
  }, [creating, onClose]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed || creating) return;

    setCreating(true);
    setErrorMsg("");

    try {
      const result = await createRoom(trimmed);
      const created = result.data;

      if (result.error || !created) {
        setErrorMsg(result.error ?? "Could not create chat");
        return;
      }

      onCreated(created);
      onClose();
    } catch {
      setErrorMsg("Could not create chat");
    } finally {
      setCreating(false);
    }
  };

  return (
    <Modal onDismiss={handleDismiss}>
      <form
        onSubmit={handleSubmit}
        className="w-[460px] max-w-full flex flex-col gap-8 p-2"
      >
        <h2 className="text-2xl font-semibold text-white text-center">
          Start a New Chat
        </h2>

        {errorMsg && (
          <p className="text-red-400 text-sm text-center bg-red-950/40 border border-red-900 rounded-lg p-2">
            {errorMsg}
          </p>
        )}

        <div className="flex flex-col gap-5 w-full">
          <input
            autoFocus
            name="roomName"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Chat name"
            disabled={creating}
            maxLength={80}
            className="w-full px-4 py-3 rounded-xl bg-zinc-900 text-white ring-2 ring-zinc-800
              outline-none focus:ring-zinc-300 disabled:opacity-60"
          />

          <button
            type="submit"
            disabled={creating || !name.trim()}
            className="mt-2 bg-white text-black/80 rounded-2xl py-4 px-16 flex-center gap-2 cursor-pointer
              hover:bg-white/70 transition-all duration-300 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {creating ? (
              <>
                <Loader2 className="w-5 h-5 animate-spin" />
                <span className="text-lg font-bold">Creating...</span>
              </>
            ) : (
              <span className="text-lg font-bold">Create Chat</span>
            )}
          </button>
        </div>
      </form>
    </Modal>
  );
};

export default CreateRoomModal;
