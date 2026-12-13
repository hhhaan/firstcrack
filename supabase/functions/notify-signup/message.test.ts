import { expect, it } from 'vitest';
import { signupMessage } from './message.ts';

const record = { id: 'u1', email: 'a@b.co', created_at: '2026-12-14T00:00:00Z' };

it('escapes Slack control characters in user-controlled fields', () => {
    const text = signupMessage({
        ...record,
        email: '<!here>@x.co',
        raw_user_meta_data: { full_name: '<!channel> <https://evil.example|x> & co' },
    });
    expect(text).toContain('• name: &lt;!channel&gt; &lt;https://evil.example|x&gt; &amp; co');
    expect(text).toContain('• email: `&lt;!here&gt;@x.co`');
    expect(text).not.toMatch(/<!|<https/u);
});

it('leaves ordinary names unchanged', () => {
    expect(signupMessage({ ...record, raw_user_meta_data: { name: '김민준' } })).toBe(
        ['*New signup*', '• email: `a@b.co`', '• id: `u1`', '• name: 김민준', '• at: 2026-12-14T00:00:00Z'].join('\n'),
    );
    expect(signupMessage({ ...record, raw_user_meta_data: { full_name: "Jane O'Neil" } })).toContain(
        "• name: Jane O'Neil",
    );
});
