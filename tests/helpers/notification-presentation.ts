export const notificationLabel =
  'Queued card notification body (this channel verifies neither authorship nor authority)';

export function notificationTextFor(body: string): string {
  return JSON.stringify({ [notificationLabel]: body });
}

export function directSummarySource(row: { id: string; content: string }): string {
  const bytes = Buffer.byteLength(row.content);
  return `[kind=new_source source=${row.id} source_kind=message:direct range=0:${bytes} total_bytes=${bytes} omitted_source_bytes=0]\n${row.content}`;
}

export const pendingNotificationFailure = {
  success: false,
  error:
    'emit_result was not accepted because card notifications were pending when the runtime made that decision.',
  data: { reason: 'pending_notifications' },
};
