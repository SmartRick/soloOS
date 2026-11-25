import type { ConversationSummary } from "@maitian/shared";

const day = (date: Date) => new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(date);
export function groupConversations(items: ConversationSummary[], now = new Date()) {
  const today = day(now), yesterday = day(new Date(+now - 86_400_000));
  const week = day(new Date(+now - 7 * 86_400_000));
  return ["今天", "昨天", "近 7 天", "更早"].map((label) => ({ label, items: items.filter((item) => {
    const value = day(new Date(item.updatedAt));
    const group = value >= today ? "今天" : value === yesterday ? "昨天" : value >= week ? "近 7 天" : "更早";
    return group === label;
  }) })).filter((group) => group.items.length);
}

export const conversationPath = (personaId: string, id?: string) => `/api/personas/${encodeURIComponent(personaId)}/conversations${id ? `/${encodeURIComponent(id)}` : ""}`;
