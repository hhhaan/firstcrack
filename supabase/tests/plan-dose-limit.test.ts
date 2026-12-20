// Isolated PostgreSQL WASM test for the per-plan dose cap (private.enforce_plan_dose_limit).
// Same pinned PGlite and fixture chain as regional-starter.test.ts.
import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';

const { PGlite } = await import(process.env.TRIAL_EVENT_PGLITE_MODULE ?? 'npm:@electric-sql/pglite@0.3.14');
const db = new PGlite();
const read = (path: string) => readFile(new URL(path, import.meta.url), 'utf8');
const apply = async (path: string) => db.exec(await read(path));
await apply('./trial-event-fixture.sql');
await db.exec(`
  ALTER TABLE roast_sessions ADD COLUMN machine_id text, ADD COLUMN machine_protocol text, ADD COLUMN scheduled_at timestamptz,
    ADD COLUMN machine_roaster_key text;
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
await apply('../migrations/20261209120000_starter_block_giesen_w15a.sql');
await apply('../migrations/20261220120000_plan_dose_limit.sql');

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
const save = (owner: string, grams: number, id: string = crypto.randomUUID()) =>
    db.query(
        `INSERT INTO roast_sessions(id,user_id,machine_id,machine_protocol,weight_grams,machine_roaster_key)
        VALUES($1,$2,'machine-1','phidget',$3,'loring_smart_roast')`,
        [id, owner, grams],
    );

const users = Object.fromEntries(
    ['pro', 'pro_plus', 'trial', 'trial-event', 'enterprise', 'tester', 'team'].map((plan) => [
        plan,
        crypto.randomUUID(),
    ]),
);
for (const [plan, id] of Object.entries(users)) {
    await db.query('INSERT INTO profiles(id,plan) VALUES($1,$2)', [id, plan]);
}

assert.equal(
    await db
        .query("SELECT has_function_privilege('authenticated','private.enforce_plan_dose_limit()','EXECUTE') AS ok")
        .then((r) => (r.rows[0] as { ok: boolean }).ok),
    false,
    'trigger function is not callable by clients',
);

for (const plan of ['pro', 'pro_plus', 'trial', 'trial-event']) {
    await asUser(users[plan], async () => {
        await save(users[plan], 45000);
        await assert.rejects(() => save(users[plan], 45001), /plan_dose_limit/, `${plan} 45001 g`);
    });
}

// The DETAIL carries the server's numbers for the client mapper.
await asUser(users.pro, async () => {
    const err = await save(users.pro, 60000).catch((e: unknown) => e);
    assert.match(String((err as { detail?: string }).detail), /used=60000 cap=45000/);
});

for (const plan of ['enterprise', 'tester', 'team']) {
    await asUser(users[plan], async () => {
        await save(users[plan], 60000);
    });
}

// A >45 kg roast saved before the cap (or before a downgrade) stays editable.
const legacy = crypto.randomUUID();
await save(users.pro, 0, legacy); // superuser bypasses RLS; trigger still applies, 0 passes
await db.exec('ALTER TABLE roast_sessions DISABLE TRIGGER trg_01_enforce_plan_dose_limit');
await db.query('UPDATE roast_sessions SET weight_grams=60000 WHERE id=$1', [legacy]);
await db.exec('ALTER TABLE roast_sessions ENABLE TRIGGER trg_01_enforce_plan_dose_limit');
await asUser(users.pro, async () => {
    await db.query("UPDATE roast_sessions SET notes='re-cupped' WHERE id=$1", [legacy]);
    await db.query('UPDATE roast_sessions SET weight_grams=55000 WHERE id=$1', [legacy]);
    await assert.rejects(
        () => db.query('UPDATE roast_sessions SET weight_grams=55001 WHERE id=$1', [legacy]),
        /plan_dose_limit/,
        'raising saved history past the cap is refused',
    );
});

// A downgraded enterprise roast keeps its non-weight edits too.
const bigEnterprise = crypto.randomUUID();
await asUser(users.enterprise, async () => {
    await save(users.enterprise, 70000, bigEnterprise);
});
await db.query("UPDATE profiles SET plan='pro' WHERE id=$1", [users.enterprise]);
await asUser(users.enterprise, async () => {
    await db.query("UPDATE roast_sessions SET notes='after downgrade' WHERE id=$1", [bigEnterprise]);
    await assert.rejects(
        () => db.query('UPDATE roast_sessions SET weight_grams=70001 WHERE id=$1', [bigEnterprise]),
        /plan_dose_limit/,
    );
});

// Drafts are not capped until they complete.
await asUser(users.pro, async () => {
    const draft = crypto.randomUUID();
    await db.query(`INSERT INTO roast_sessions(id,user_id,status,weight_grams) VALUES($1,$2,'roasting',60000)`, [
        draft,
        users.pro,
    ]);
    await assert.rejects(
        () => db.query("UPDATE roast_sessions SET status='completed' WHERE id=$1", [draft]),
        /plan_dose_limit/,
    );
});

await db.close();
