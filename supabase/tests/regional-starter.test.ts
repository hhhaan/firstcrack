// Isolated PostgreSQL WASM test, using the same pinned PGlite as billing CI.
import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';

const { PGlite } = await import(process.env.TRIAL_EVENT_PGLITE_MODULE ?? 'npm:@electric-sql/pglite@0.3.14');
const db = new PGlite();
const read = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');
const apply = async (path: string) => db.exec(await read(path));
await apply('./trial-event-fixture.sql');
await db.exec(`
  ALTER TABLE roast_sessions ADD COLUMN machine_id text, ADD COLUMN machine_protocol text, ADD COLUMN scheduled_at timestamptz,
    ADD COLUMN machine_roaster_key text, ADD COLUMN batch_name text;
  CREATE TABLE recurrence_rules(id uuid PRIMARY KEY, user_id uuid NOT NULL);
  CREATE TABLE blend_components(id uuid PRIMARY KEY, blend_id uuid NOT NULL REFERENCES blends);
`);
await apply('../migrations/20260724000001_batch_gate_trial.sql');
await apply('../migrations/20260724000002_readonly_write_block.sql');
await apply('../migrations/20260810000000_readonly_write_block_service_role_exempt.sql');
await apply('../migrations/20261020133500_polar_org_cutover.sql');
const mcp = await read('../migrations/20261101051354_mcp_inventory_production_write.sql');
const mcpStart = mcp.indexOf('CREATE FUNCTION private.mcp_write(');
await db.exec(mcp.slice(mcpStart, mcp.indexOf('END $$;', mcpStart) + 'END $$;'.length));
await apply('../migrations/20261104150333_trial_event_access.sql');
await apply('../migrations/20261106150000_trial_event_batch_cap.sql');
await apply('../migrations/20261130040000_regional_starter_entitlement.sql');
await apply('../migrations/20261206120000_regional_starter_trial.sql');

// PGlite has no pg_cron. Exercise its scheduled SQL directly below.
await db.exec(`CREATE SCHEMA cron;
    CREATE FUNCTION cron.schedule(text,text,text) RETURNS bigint LANGUAGE sql AS 'SELECT 1::bigint'`);
await apply('../migrations/20261213230100_polar_expiry.sql');

const org = '3b6494cb-8248-47d1-a5f2-65ff7ca9b8a8';
const oldOrg = 'f0ef6666-e89c-4a50-8808-78ff4b4d3a1d';
const owner = crypto.randomUUID();
const next = crypto.randomUUID();
const stranger = crypto.randomUUID();
const initial = Date.now();
const stamp = (millis: number) => new Date(initial + millis).toISOString();
const sku = crypto.randomUUID();
const korean = crypto.randomUUID();
const american = crypto.randomUUID();
let eventNumber = 0;
async function scalar(query: string, args: unknown[] = []) {
    return Object.values((await db.query(query, args)).rows[0])[0];
}
async function asUser(id: string, run: () => Promise<void>) {
    await db.query(
        "SELECT set_config('request.jwt.claim.sub',$1,false), set_config('request.jwt.claim.role','authenticated',false)",
        [id],
    );
    await db.exec('SET ROLE authenticated');
    try {
        await run();
    } finally {
        await db.exec('RESET ROLE');
        await db.exec(
            "SELECT set_config('request.jwt.claim.sub','',false), set_config('request.jwt.claim.role','',false)",
        );
    }
}
async function event(
    ownerId: string,
    plan: string,
    status: string,
    id: string,
    {
        eventId = String(++eventNumber),
        eventAt = stamp(eventNumber * 100),
        start = stamp(-86_400_000),
        end = stamp(86_400_000) as string | null,
        currency = 'jpy',
        interval = 'month',
        orgId = org,
        cancelAtEnd = false,
        endedAt = null as string | null,
    } = {},
) {
    return scalar('SELECT apply_polar_subscription_event($1,$2,$3,$4,$5,$6,$7)', [
        orgId,
        eventId,
        eventAt,
        ownerId,
        'customer-' + ownerId,
        {
            id,
            status,
            current_period_start: start,
            current_period_end: end,
            product_id: sku,
            amount: currency === 'krw' ? 26900 : currency === 'usd' ? 2999 : 3840,
            currency,
            recurring_interval: interval,
            cancel_at_period_end: cancelAtEnd,
            ended_at: endedAt,
        },
        plan,
    ]);
}
const planOf = (id: string) => scalar('SELECT plan FROM profiles WHERE id=$1', [id]);
const usage = (id: string) =>
    scalar('SELECT get_roast_charge_usage($1)', [id]) as Promise<{
        used_batches: number;
        reserved_batches: number;
        machine_id: string;
        denial_code: string | null;
    }>;
const reserve = (id: string, session: string, machine: string, grams: number | null) =>
    scalar('SELECT reserve_starter_roast_charge($1,$2,$3,$4)', [id, session, machine, grams]);
const charge = (ownerId: string, session: string) =>
    db.query('SELECT record_roast_charge($1,$2,clock_timestamp())', [ownerId, session]);
const discard = (ownerId: string, session: string) =>
    db.query('SELECT discard_starter_roast_charge($1,$2)', [ownerId, session]);
const save = (id: string, session: string, machine: string, grams: number, roasterKey = 'custom_phidget') =>
    db.query(
        `INSERT INTO roast_sessions(id,user_id,machine_id,machine_protocol,weight_grams,machine_roaster_key)
        VALUES($1,$2,$3,'phidget', $4, $5) ON CONFLICT DO NOTHING`,
        [session, id, machine, grams, roasterKey],
    );
await db.query("INSERT INTO profiles(id,plan) VALUES($1,'trial'),($2,'trial'),($3,'trial'),($4,'trial'),($5,'trial')", [
    owner,
    next,
    stranger,
    korean,
    american,
]);

assert.equal(await event(korean, 'starter', 'active', 'starter-kr', { currency: 'krw' }), 'applied');
assert.equal(await planOf(korean), 'starter');
assert.equal(await event(american, 'starter', 'active', 'starter-us', { currency: 'usd' }), 'applied');
assert.equal(await planOf(american), 'starter');
await asUser(american, async () => assert.equal((await usage(american)).batch_cap, 100));
await asUser(korean, async () => {
    const caps = await usage(korean);
    assert.equal(caps.batch_cap, 100);
});

assert.equal(await event(owner, 'pro', 'active', 'pro'), 'applied');
assert.equal(await event(owner, 'starter', 'active', 'starter'), 'applied');
assert.equal(await planOf(owner), 'pro', 'newer Starter cannot downgrade active Pro');
assert.equal(await event(owner, 'pro', 'active', 'pro', { start: stamp(-200), end: stamp(-100) }), 'applied');
assert.equal(await planOf(owner), 'starter', 'still-active Starter wins after Pro expiry event');
await assert.rejects(() => event(next, 'starter', 'active', 'wrong-org', { orgId: oldOrg }), /Invalid Polar event/);
await assert.rejects(() => event(next, 'starter', 'active', 'wrong-ccy', { currency: 'eur' }), /Invalid Polar event/);
await assert.rejects(
    () => event(next, 'starter', 'active', 'wrong-period', { interval: 'year' }),
    /Invalid Polar event/,
);
assert.equal(await event(next, 'starter', 'active', 'expired', { start: stamp(-500), end: stamp(-200) }), 'applied');
assert.equal(await planOf(next), 'trial');
// The 14-day checkout trial is Starter itself: same entitlement and quota, keyed on the trial period.
assert.equal(await event(next, 'starter', 'trialing', 'starter-next'), 'applied');
assert.equal(await planOf(next), 'starter', 'a trialing Starter subscription is entitled');
assert.equal(await scalar('SELECT denial_code FROM private.starter_charge_usage($1)', [next]), null);
assert.equal(await event(next, 'starter', 'active', 'starter-next'), 'applied');
assert.equal(await planOf(next), 'starter');

const machine = 'registered-machine-1';
const full = crypto.randomUUID();
const pending = crypto.randomUUID();
const retry = crypto.randomUUID();
await asUser(stranger, async () => {
    await assert.rejects(() => reserve(owner, full, machine, 1), /workspace access denied/);
    await assert.rejects(() => usage(owner), /workspace access denied/);
    await assert.rejects(() => discard(owner, full), /workspace access denied/);
});
await asUser(owner, async () => {
    await assert.rejects(() => db.exec('SELECT * FROM private.starter_machine_bindings'), /permission denied/);
    await assert.rejects(
        () => db.query('SELECT reserve_roast_charge($1,$2)', [owner, full]),
        /starter_reservation_required/,
    );
    await assert.rejects(() => save(owner, full, machine, 1000), /starter_reservation_required/);
    await assert.rejects(() => reserve(owner, full, machine, null), /starter_weight_required/);
    await assert.rejects(
        () => db.query('INSERT INTO beans(user_id) VALUES($1)', [owner]),
        /starter_feature_not_included/,
    );
    await assert.rejects(
        () => db.query('INSERT INTO roast_day_plans(user_id) VALUES($1)', [owner]),
        /starter_feature_not_included/,
    );
    await assert.rejects(() => reserve(owner, full, machine, 5001), /starter_dose_limit/);
    await reserve(owner, full, machine, 5000);
    await reserve(owner, full, machine, 5000);
    await assert.rejects(() => reserve(owner, pending, 'second-machine', 1000), /starter_machine_limit/);
    await reserve(owner, pending, machine, 1000);
    assert.equal((await usage(owner)).reserved_batches, 2);
    await charge(owner, full);
    await charge(owner, pending);
    await discard(owner, pending);
    await charge(owner, pending); // delayed outbox is harmless
    await assert.rejects(() => save(owner, pending, machine, 1000), /starter_reservation_required/);
    await reserve(owner, retry, machine, 1000);
    await assert.rejects(() => save(owner, full, 'second-machine', 4000), /starter_machine_limit/);
    await assert.rejects(() => save(owner, full, machine, 5001), /starter_dose_limit/);
    await assert.rejects(
        () => save(owner, full, machine, 5000, 'giesen_standard'),
        /starter_machine_capacity/,
    );
    await save(owner, full, machine, 5000);
    await save(owner, full, machine, 5000);
    await charge(owner, full);
    await save(owner, retry, machine, 1000);
    await discard(owner, full);
    await db.query('DELETE FROM roast_sessions WHERE id=$1', [full]);
    const exhausted = await usage(owner);
    assert.equal(exhausted.used_batches, 2);
    assert.equal(exhausted.reserved_batches, 0);
    assert.equal(exhausted.denial_code, null, 'total weight is not a batch-quota denial');
});
await asUser(next, async () => {
    for (let i = 0; i < 100; i++) {
        const id = crypto.randomUUID();
        await reserve(next, id, machine, 1000);
        await save(next, id, machine, 1000);
    }
    await assert.rejects(() => reserve(next, crypto.randomUUID(), machine, 1), /starter_batch_cap/);
});
assert.equal(await event(next, 'starter', 'canceled', 'starter-next', { cancelAtEnd: true }), 'applied');
assert.equal(await planOf(next), 'starter');
assert.equal(await event(next, 'starter', 'revoked', 'starter-next', { eventId: 'revoke' }), 'applied');
assert.equal(await planOf(next), 'read_only');
assert.equal(await event(next, 'starter', 'active', 'starter-next', { eventId: 'revoke' }), 'duplicate');
assert.equal(
    await event(next, 'starter', 'active', 'starter-next', { eventId: 'older', eventAt: stamp(-1200) }),
    'stale',
);
assert.equal(await planOf(next), 'read_only');
assert.equal(await event(owner, 'starter', 'active', 'starter', { end: stamp(172_800_000) }), 'applied');
await asUser(owner, async () => {
    assert.equal((await usage(owner)).used_batches, 2, 'a corrected billing end cannot reset usage');
});
assert.equal(
    await event(owner, 'starter', 'active', 'starter', { start: stamp(-500), end: stamp(172_800_000) }),
    'applied',
);
await asUser(owner, async () => {
    assert.equal((await usage(owner)).used_batches, 0, 'renewal opens a fresh billing window');
    await assert.rejects(() => reserve(owner, crypto.randomUUID(), 'second-machine', 1000), /starter_machine_limit/);
});
// Reproduce the missing-revoke window without a timer. The last stored
// cancellation is now past its paid-through date, with no new delivery.
const expiring = crypto.randomUUID();
await db.query("INSERT INTO profiles(id,plan) VALUES($1,'trial')", [expiring]);
await event(expiring, 'pro', 'active', 'expiring');
await event(expiring, 'pro', 'canceled', 'expiring', { cancelAtEnd: true });
assert.equal(await planOf(expiring), 'pro');
const expirePeriod = (sub: string) =>
    db.query(
        `UPDATE polar_subscription_state SET payload = payload || jsonb_build_object('current_period_end',now()-interval '1 second')
         WHERE polar_subscription_id=$1`,
        [sub],
    );
await expirePeriod('expiring');
assert.equal(await scalar('SELECT profile_write_error($1)', [expiring]), 'read_only_plan');
await asUser(expiring, async () => {
    assert.equal((await usage(expiring)).denial_code, 'read_only_plan');
    await assert.rejects(() => db.query('SELECT get_polar_entitlement($1)', [expiring]), /permission denied/);
    await assert.rejects(() => db.exec('SELECT private.reconcile_polar_expiry()'), /permission denied/);
});
await db.exec('SELECT private.reconcile_polar_expiry()');
assert.equal(await planOf(expiring), 'read_only');
await event(expiring, 'pro', 'active', 'expiring');
await event(expiring, 'pro', 'canceled', 'expiring', { cancelAtEnd: false });
assert.equal(await planOf(expiring), 'read_only');
await event(expiring, 'pro', 'canceled', 'expiring', { cancelAtEnd: true, endedAt: stamp(-1000) });
assert.equal(await planOf(expiring), 'read_only');
await event(expiring, 'pro', 'active', 'expiring', { end: null });
assert.equal(await planOf(expiring), 'read_only');
await event(expiring, 'pro', 'active', 'legacy-pro', { orgId: oldOrg });
await event(expiring, 'pro_plus', 'active', 'higher');
assert.equal(await planOf(expiring), 'pro_plus');
await expirePeriod('higher');
await db.exec('SELECT private.reconcile_polar_expiry()');
assert.equal(await planOf(expiring), 'pro');
await db.query("UPDATE profiles SET plan='tester' WHERE id=$1", [expiring]);
await expirePeriod('legacy-pro');
await db.exec('SELECT private.reconcile_polar_expiry()');
assert.equal(await planOf(expiring), 'tester');
// Completing the final admitted trial Charge must allow both stock writes
// and the batch name in that transaction only.
const trial = crypto.randomUUID();
await db.query("INSERT INTO profiles(id,plan) VALUES($1,'trial')", [trial]);
await asUser(trial, async () => {
    await db.query('INSERT INTO roast_sessions(user_id) SELECT $1 FROM generate_series(1,19)', [trial]);
    const last = crypto.randomUUID();
    await db.exec('BEGIN');
    await db.query('INSERT INTO roast_sessions(id,user_id) VALUES($1,$2)', [last, trial]);
    await db.query('INSERT INTO bean_stock_events(user_id,reference_id,delta_grams) VALUES($1,$2,-100)', [trial, last]);
    await db.query('INSERT INTO roasted_stock_events(user_id) VALUES($1)', [trial]);
    await db.query("UPDATE roast_sessions SET batch_name='saved' WHERE id=$1", [last]);
    await db.exec('COMMIT');
    assert.equal((await usage(trial)).used_batches, 20);
    await assert.rejects(() => db.query('INSERT INTO roasted_stock_events(user_id) VALUES($1)', [trial]), /trial_batch_cap/);
    await assert.rejects(() => db.query('INSERT INTO roast_sessions(user_id) VALUES($1)', [trial]), /trial_batch_cap/);
});
await db.close();
