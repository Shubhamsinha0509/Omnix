"use client";

import { useState, useTransition } from "react";
import { Loader2, TriangleAlert } from "lucide-react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogMedia,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { deleteConversation } from "@/app/workspace/actions";

/**
 * Confirms deleting one chat (D61), opened from the Chats menu. Styled like deleting an
 * agent, because it is just as permanent.
 */
export function DeleteChatDialog({
  open,
  onOpenChange,
  agentId,
  chat,
  onDeleted,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agentId: string;
  chat: { id: string; title: string } | null;
  /** Called once the chat is gone, to move the page off it. */
  onDeleted: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [isDeleting, startDeleting] = useTransition();

  const remove = () => {
    if (!chat) return;
    setError(null);
    startDeleting(async () => {
      const result = await deleteConversation(agentId, chat.id);
      if (result?.error) {
        setError(result.error);
        return;
      }
      onOpenChange(false);
      onDeleted();
    });
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setError(null);
        onOpenChange(next);
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogMedia className="bg-destructive/10 text-destructive">
            <TriangleAlert />
          </AlertDialogMedia>
          <AlertDialogTitle>Delete this chat?</AlertDialogTitle>
          <AlertDialogDescription>
            &ldquo;{chat?.title.trim() || "This chat"}&rdquo; and its run history will be permanently deleted. Files the
            agent shared and its VM aren&apos;t affected. This can&apos;t be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-body-s text-destructive">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isDeleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction variant="destructive" onClick={remove} disabled={isDeleting}>
            {isDeleting && <Loader2 className="animate-spin" />}
            {isDeleting ? "Deleting…" : "Delete chat"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
