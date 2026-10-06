-- Add is_drop_issue to messages table
-- This allows tagging messages specifically sent regarding drop issues

ALTER TABLE public.messages 
ADD COLUMN IF NOT EXISTS is_drop_issue BOOLEAN DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS idx_messages_is_drop_issue 
ON public.messages (conversation_id, is_drop_issue) 
WHERE is_drop_issue = TRUE;

COMMENT ON COLUMN public.messages.is_drop_issue IS 'Flag indicating whether the message is regarding a drop issue';
