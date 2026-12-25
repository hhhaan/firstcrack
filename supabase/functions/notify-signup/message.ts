/** auth.users row as sent by the Supabase Database Webhook */
export type SignupRecord = {
    id?: string;
    email?: string | null;
    created_at?: string;
    raw_user_meta_data?: Record<string, unknown> | null;
};

// Strip CR/LF/backticks so user-controlled fields can't inject Slack markdown lines,
// and escape Slack's control characters so they can't form mentions or links.
const sanitize = (s: string) =>
    s
        .replace(/[\r\n`]/g, ' ')
        .trim()
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');

export function signupMessage(record: SignupRecord, now = new Date()): string {
    const email = sanitize(record.email ?? '(no email)');
    const userId = sanitize(record.id ?? 'unknown');
    const createdAt = sanitize(record.created_at ?? now.toISOString());
    const meta = record.raw_user_meta_data;
    const nameRaw =
        (typeof meta?.full_name === 'string' && meta.full_name) ||
        (typeof meta?.name === 'string' && meta.name) ||
        null;
    const name = nameRaw ? sanitize(nameRaw) : null;

    const lines = [
        '*New signup*',
        `• email: \`${email}\``,
        `• id: \`${userId}\``,
        ...(name ? [`• name: ${name}`] : []),
        `• at: ${createdAt}`,
    ];
    return lines.join('\n');
}
