/**
 * Conversation memory: a sliding window over past turns that fits a token
 * budget. Only the text of past turns is kept; their tool results are not,
 * because the model can call the tools again and the data may have changed.
 * What must never fall out of the window (which jobs exist, what "Job #2" is)
 * goes in the pinned workspace summary in the system prompt instead.
 */

export interface HistoryMessage {
  role: 'user' | 'assistant';
  content: string;
}

/** About 4 characters per token for English. Good enough for budgeting. */
export function approxTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export function buildHistory(messages: HistoryMessage[], budgetTokens: number): HistoryMessage[] {
  const kept: HistoryMessage[] = [];
  let used = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!message) continue;
    const cost = approxTokens(message.content);
    // Always keep the newest message, even if it alone exceeds the budget.
    if (kept.length > 0 && used + cost > budgetTokens) break;
    kept.unshift(message);
    used += cost;
  }
  // The model expects the conversation to start with a user turn.
  while (kept.length > 1 && kept[0]?.role !== 'user') kept.shift();
  return kept;
}
