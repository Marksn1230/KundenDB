// Old Telegram jobs must never be replayed after an import or a restore.
export function prepareRestoredDelivery(row: Record<string, unknown>) {
    if (row.channel === 'cashier_telegram' || row.notification_kind === 'cashier_payment') {
        if (row.status === 'pending' || row.status === 'processing') row.status = 'cancelled';
    } else if (row.status === 'processing') {
        row.status = 'unknown';
    }
    if ('payment_message' in row) row.payment_message = null;
}
