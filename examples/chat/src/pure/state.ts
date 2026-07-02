/** @relstack pure */

export interface MessageRow {
  channelId: string;
  author: string;
  text: string;
  replyTo: string | null;
  edits: number;
  reactions: Record<string, number>;
  preview: { url: string; title: string } | null;
}

export interface ChatState {
  channels: Record<string, { name: string }>;
  messages: Record<string, MessageRow>;
}
