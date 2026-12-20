import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { checkMigrationHistory } from './sync-migration-preflight.mjs';

const root = new URL('../', import.meta.url);
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const users = { owner: uuid(1), owner2: uuid(2), editor: uuid(3), viewer: uuid(4), outsider: uuid(5), removed: uuid(6) };
const site = uuid(100), otherSite = uuid(101);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** This runner only accepts a fresh, explicitly named local audit database. */
export async function runDatabaseTests({ Client, connectionString, initialize = true, repairFile = null }) {
  const url = new URL(connectionString);
  assert.ok(['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) && url.pathname.startsWith('/audit_'), 'Refusing a non-local or non-audit database');
  const admin = new Client({ connectionString }); await admin.connect();
  const clients = [];
  let passed = 0;
  const check = async (name, run) => { await run(); passed++; console.log(`PASS ${name}`); };
  const denied = async (run, code = '42501') => { await assert.rejects(run, error => error.code === code); };
  const login = async (user, role = 'authenticated') => {
    const client = new Client({ connectionString }); await client.connect(); clients.push(client);
    await client.query(`set role ${role}`); await client.query("select set_config('request.jwt.claim.sub',$1,false)", [user ?? '']); return client;
  };
  const rpc = async (client, name, args) => {
    const result = await client.query(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) as result`, args);
    return result.rows[0].result;
  };
  const daily = (client, date, changes, mutation = randomUUID(), entity = randomUUID()) => rpc(client, 'apply_daily_field_mutation', [site, mutation, entity, date, JSON.stringify(changes)]);
  const water = (client, changes, mutation = randomUUID()) => rpc(client, 'apply_water_field_mutation', [site, mutation, JSON.stringify(changes)]);
  const trade = (id, name = '模板') => ({ id, tradeTypeId: null, tradeNameSnapshot: name, vendorId: null, vendorNameSnapshot: '甲', workerCount: '2', status: 'draft', sortOrder: 0, workItems: [], materialEntries: [], createdAt: '', updatedAt: '' });
  const work = (id, text) => ({ id, buildingRaw: '', startFloorRaw: '', startFloorNormalized: null, endFloorRaw: '', endFloorNormalized: null, locationId: null, locationTextSnapshot: '', taskId: null, taskTextSnapshot: text, note: '', sortOrder: 0, createdAt: '', updatedAt: '' });
  const upsert = (collection, value, parentId) => ({ op: 'upsert', collection, id: value.id ?? value.pointId, value, ...(parentId ? { parentId } : {}) });

  // A held site lock makes both real connections wait before either first write.
  const concurrent = async (calls) => {
    await admin.query('begin'); await admin.query("select pg_advisory_xact_lock(hashtextextended('audit-site:' || $1,0))", [site]);
    const pending = calls.map(({ run }) => run());
    const settled = Promise.allSettled(pending);
    try {
      let waiting = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        const pids = calls.map(({ client }) => client.processID);
        const { rows } = await admin.query("select count(*)::int as count from pg_stat_activity where pid=any($1::int[]) and wait_event='advisory'", [pids]);
        if (rows[0].count === calls.length) { waiting = true; break; }
        await sleep(10);
      }
      assert.ok(waiting, 'Both connections must reach the advisory-lock barrier');
    } finally { await admin.query('commit'); }
    return settled;
  };

  try {
    if (initialize) {
      const { rows } = await admin.query("select to_regclass('public.sites') as sites"); assert.equal(rows[0].sites, null, 'Database must be empty');
      await admin.query(`
        create role authenticated nologin; create role anon nologin;
        create schema auth; create schema extensions; create table auth.users(id uuid primary key, email text);
        create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
        grant usage on schema auth,public to authenticated,anon;
        grant execute on function auth.uid() to authenticated,anon;
        alter default privileges in schema public grant select,insert,update,delete on tables to authenticated,anon;
        -- Supabase grants EXECUTE on every new function directly to anon and authenticated.
        alter default privileges in schema public grant execute on functions to authenticated,anon;
        create publication supabase_realtime;
      `);
      for (const file of (await readdir(new URL('supabase/migrations/', root))).filter(file => file.endsWith('.sql')).sort()) {
        await admin.query(await readFile(new URL(`supabase/migrations/${file}`, root), 'utf8'));
      }
      if (repairFile) await admin.query(await readFile(repairFile, 'utf8'));
    }
    await admin.query('insert into auth.users(id,email) select * from unnest($1::uuid[],$2::text[])', [Object.values(users), Object.keys(users).map(name => `${name}@example.test`)]);
    await admin.query('insert into public.sites(id,name,created_by) values($1,$2,$3),($4,$5,$6)', [site, '測試工地', users.owner, otherSite, '另一工地', users.outsider]);
    for (const [user, role] of [['owner', 'owner'], ['owner2', 'owner'], ['editor', 'editor'], ['viewer', 'viewer']]) await admin.query('insert into public.site_members(site_id,user_id,role) values($1,$2,$3)', [site, users[user], role]);
    await admin.query('insert into public.site_members(site_id,user_id,role) values($1,$2,$3)', [otherSite, users.outsider, 'owner']);
    const sessions = {};
    for (const [name, user] of Object.entries(users)) sessions[name] = await login(user);
    sessions.anon = await login(null, 'anon');

    await check('administrators see unique members and pending applicant emails only for their site', async () => {
      await admin.query("insert into public.join_requests(site_id,user_id,status) values($1,$2,'pending'),($1,$3,'pending'),($1,$4,'rejected'),($5,$4,'pending')", [site, users.outsider, users.editor, users.removed, otherSite]);
      try {
        for (const name of ['owner', 'owner2']) {
          const { rows } = await sessions[name].query('select * from public.list_site_people($1) order by user_id', [site]);
          assert.deepEqual(rows, ['owner', 'owner2', 'editor', 'viewer', 'outsider'].map(name => ({ user_id: users[name], email: `${name}@example.test` })));
        }
      } finally { await admin.query('delete from public.join_requests where site_id=any($1::uuid[])', [[site, otherSite]]); }
    });
    await check('people emails reject editors, viewers, non-members, anon and unauthenticated callers', async () => {
      for (const name of ['editor', 'viewer', 'outsider', 'removed', 'anon']) {
        await denied(() => sessions[name].query('select * from public.list_site_people($1)', [site]));
      }
      const noLogin = await login(null);
      await denied(() => noLogin.query('select * from public.list_site_people($1)', [site]));
      await denied(() => sessions.owner.query('select * from public.list_site_people($1)', [otherSite]));
      const { rows } = await admin.query("select has_function_privilege('anon','public.list_site_people(uuid)','EXECUTE') as anon_execute, has_function_privilege('authenticated','public.list_site_people(uuid)','EXECUTE') as authenticated_execute");
      assert.deepEqual(rows, [{ anon_execute: false, authenticated_execute: true }]);
    });
    const { site_id: leaveSite, join_code: joinCode } = (await sessions.owner.query('select * from public.create_site($1)', ['離開測試工地'])).rows[0];
    try {
      const request = await rpc(sessions.editor, 'request_join', [joinCode]);
      await rpc(sessions.owner, 'approve_site_member', [request, 'editor']);
      await check('editors can remove themselves and lose site access', async () => {
        await rpc(sessions.editor, 'remove_site_member', [leaveSite, users.editor]);
        assert.equal((await admin.query('select * from public.site_members where site_id=$1 and user_id=$2', [leaveSite, users.editor])).rows.length, 0);
        assert.equal((await sessions.editor.query('select id from public.sites where id=$1', [leaveSite])).rows.length, 0);
      });
      await check('departed editors can request to join again with pending status', async () => {
        assert.equal(await rpc(sessions.editor, 'request_join', [joinCode]), request);
        const { rows } = await admin.query('select status,resolved_at,resolved_by from public.join_requests where id=$1', [request]);
        assert.deepEqual(rows, [{ status: 'pending', resolved_at: null, resolved_by: null }]);
        assert.equal((await admin.query('select * from public.site_members where site_id=$1 and user_id=$2', [leaveSite, users.editor])).rows.length, 0);
      });
      await check('the last administrator cannot remove themselves', async () => {
        await denied(() => rpc(sessions.owner, 'remove_site_member', [leaveSite, users.owner]), '23514');
        assert.equal((await admin.query('select role from public.site_members where site_id=$1 and user_id=$2', [leaveSite, users.owner])).rows[0].role, 'owner');
      });
      await check('administrators can leave when a second administrator remains', async () => {
        await admin.query("insert into public.site_members(site_id,user_id,role) values($1,$2,'owner')", [leaveSite, users.owner2]);
        await rpc(sessions.owner, 'remove_site_member', [leaveSite, users.owner]);
        const { rows } = await admin.query('select user_id,role from public.site_members where site_id=$1', [leaveSite]);
        assert.deepEqual(rows, [{ user_id: users.owner2, role: 'owner' }]);
        await denied(() => sessions.owner.query('select * from public.list_site_people($1)', [leaveSite]));
      });
    } finally { await admin.query('delete from public.sites where id=$1', [leaveSite]); }

    await check('site rename permits owners (administrators), trims and preserves finalized snapshots', async () => {
      const snapshots = async () => (await admin.query('select * from public.daily_reports order by id')).rows;
      // A real finalized row proves rename never rewrites stored snapshot/output.
      const draftId = randomUUID(), reportId = randomUUID();
      await admin.query("insert into public.daily_drafts(id,site_id,report_date,payload,updated_by) values($1,$2,'2026-10-01','{}',$3)", [draftId, site, users.owner]);
      await admin.query("insert into public.daily_reports(id,site_id,draft_id,source_revision,report_date,snapshot,output_text,output_fingerprint,template_version,created_by) values($1,$2,$3,1,'2026-10-01',$4,'測試工地 原始定稿','rename-fixture',1,$5)", [reportId, site, draftId, JSON.stringify({ siteNameSnapshot: '測試工地' }), users.owner]);
      const before = await snapshots();
      for (const owner of ['owner', 'owner2']) {
        await rpc(sessions[owner], 'rename_site', [site, ' \t　改名工地　\n ']);
        for (const member of ['owner', 'owner2', 'editor', 'viewer']) {
          assert.equal((await sessions[member].query('select name from public.sites where id=$1', [site])).rows[0].name, '改名工地');
        }
      }
      assert.deepEqual(await snapshots(), before);
      await admin.query('delete from public.daily_reports where id=$1', [reportId]);
      await admin.query('delete from public.daily_drafts where id=$1', [draftId]);
    });
    await check('site rename rejects editor/viewer/non-member/anon and unauthenticated sessions', async () => {
      for (const member of ['editor', 'viewer', 'outsider', 'removed', 'anon']) await denied(() => rpc(sessions[member], 'rename_site', [site, '不得寫入']));
      const noLogin = await login(null);
      await denied(() => rpc(noLogin, 'rename_site', [site, '不得寫入']), '28000');
      assert.equal((await admin.query('select name from public.sites where id=$1', [site])).rows[0].name, '改名工地');
    });
    await check('site rename rejects null, whitespace and overlong names, accepts 100 characters', async () => {
      for (const name of [null, '', ' \t\n　 ', '名'.repeat(101)]) await denied(() => rpc(sessions.owner, 'rename_site', [site, name]), '22023');
      await rpc(sessions.owner, 'rename_site', [site, '名'.repeat(100)]);
      assert.equal((await admin.query('select name from public.sites where id=$1', [site])).rows[0].name, '名'.repeat(100));
      await rpc(sessions.owner, 'rename_site', [site, '測試工地']);
    });
    await check('site rename takes the shared site lock and rechecks revoked management permission', async () => {
      await admin.query('begin');
      await admin.query("select pg_advisory_xact_lock(hashtextextended('audit-site:' || $1,0))", [site]);
      const result = rpc(sessions.owner2, 'rename_site', [site, '不得寫入']).then(() => null, error => error);
      try {
        let waiting = false;
        for (let attempt = 0; attempt < 100; attempt++) {
          const { rows } = await admin.query("select wait_event from pg_stat_activity where pid=$1", [sessions.owner2.processID]);
          if (rows[0].wait_event === 'advisory') { waiting = true; break; }
          await sleep(10);
        }
        assert.ok(waiting, 'Rename must wait for the common site lock');
        await admin.query("update public.site_members set role='viewer' where site_id=$1 and user_id=$2", [site, users.owner2]);
      } finally { await admin.query('commit'); }
      assert.equal((await result)?.code, '42501');
      assert.equal((await admin.query('select name from public.sites where id=$1', [site])).rows[0].name, '測試工地');
      await admin.query("update public.site_members set role='owner' where site_id=$1 and user_id=$2", [site, users.owner2]);
    });

    await check('deployment preflight refuses unregistered installed schemas', async () => {
      // Isolated PostgreSQL fixtures deliberately do not create Supabase history.
      await assert.rejects(() => checkMigrationHistory(admin), /migration 未登記/);
    });

    await check('sync capabilities are read-only, site-scoped and role-aware', async () => {
      for (const name of ['owner', 'editor']) {
        const result = await rpc(sessions[name], 'get_sync_capabilities', [site]);
        assert.equal(result.contract_version, 1);
        assert.ok(result.capabilities.includes('apply_memory_application'));
        assert.ok(result.capabilities.includes('apply_memory_entry_mutation'));
      }
      const viewer = await rpc(sessions.viewer, 'get_sync_capabilities', [site]);
      assert.equal(viewer.contract_version, 1);
      assert.deepEqual(viewer.capabilities, [], 'viewers must not be told write RPCs are usable');
      await denied(() => rpc(sessions.outsider, 'get_sync_capabilities', [site]));
      await denied(() => rpc(sessions.anon, 'get_sync_capabilities', [site]));
    });

    await check('anonymous role has no EXECUTE on any public function', async () => {
      const { rows } = await admin.query("select p.oid::regprocedure::text as name from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prokind='f' and not exists(select 1 from pg_depend d where d.objid=p.oid and d.deptype='e') and has_function_privilege('anon',p.oid,'EXECUTE') order by 1");
      assert.deepEqual(rows.map(row => row.name), []);
      await denied(() => sessions.anon.query('select * from public.pull_site_changes($1,0,1)', [site]));
      await denied(() => rpc(sessions.anon, 'apply_memory_application', [site, randomUUID(), 0, '{}']));
      // Functions added later must not become anonymously callable by default.
      await admin.query('create function public.audit_future_probe() returns int language sql as $$ select 1 $$');
      try { assert.equal((await admin.query("select has_function_privilege('anon','public.audit_future_probe()','EXECUTE') as granted")).rows[0].granted, false); }
      finally { await admin.query('drop function public.audit_future_probe()'); }
    });

    await check('unauthorized callers are rejected before the site lock and payload parsing', async () => {
      const holder = new Client({ connectionString }); await holder.connect(); clients.push(holder);
      await holder.query('begin');
      await holder.query("select pg_advisory_xact_lock(hashtextextended('audit-site:' || $1::text, 0))", [site]);
      try {
        for (const name of ['outsider', 'viewer']) {
          await sessions[name].query("set lock_timeout = '1s'");
          try {
            const started = Date.now();
            // Valid and invalid payloads alike: authorization must be decided first.
            await denied(() => daily(sessions[name], '2026-10-11', []));
            await denied(() => rpc(sessions[name], 'apply_memory_application', [site, randomUUID(), 0, JSON.stringify({ not: 'an entry' })]));
            await denied(() => rpc(sessions[name], 'apply_daily_draft_mutation', [site, randomUUID(), randomUUID(), 0, JSON.stringify({ date: '2026-10-11', depth: 'x'.repeat(1048577) })]));
            await denied(() => rpc(sessions[name], 'update_site_member_role', [site, users.editor, 'viewer']));
            assert.ok(Date.now() - started < 900, `${name} waited for the site lock`);
          } finally { await sessions[name].query('reset lock_timeout'); }
        }
        // Signed-in members who may not edit also cannot reach the lock; a stranger cannot approve requests.
        await sessions.outsider.query("set lock_timeout = '1s'");
        try { await denied(() => rpc(sessions.outsider, 'approve_site_member', [randomUUID(), 'editor'])); }
        finally { await sessions.outsider.query('reset lock_timeout'); }
      } finally { await holder.query('rollback'); }
    });

    for (const name of ['owner', 'owner2', 'editor', 'viewer', 'outsider', 'removed', 'anon']) {
      const member = ['owner', 'owner2', 'editor', 'viewer'].includes(name);
      await check(`RLS ${name} only sees accessible sites`, async () => {
        const { rows } = await sessions[name].query('select id from public.sites where id=$1', [site]); assert.equal(rows.length, member ? 1 : 0);
        if (member) { const other = await sessions[name].query('select id from public.sites where id=$1', [otherSite]); assert.equal(other.rows.length, 0); }
      });
      await check(`RPC ${name} read permission`, async () => {
        if (member) await sessions[name].query('select * from public.pull_site_changes($1,0,100)', [site]);
        else await denied(() => sessions[name].query('select * from public.pull_site_changes($1,0,100)', [site]));
      });
      await check(`RPC ${name} edit permission`, async () => {
        const run = () => daily(sessions[name], '2026-10-01', []);
        if (['owner', 'owner2', 'editor'].includes(name)) assert.equal((await run()).status, 'applied'); else await denied(run);
      });
    }
    await check('RLS direct insert is denied even for an editor', async () => {
      await denied(() => sessions.editor.query('insert into public.daily_drafts(id,site_id,report_date,payload,updated_by) values($1,$2,$3,$4,$5)', [randomUUID(), site, '2026-10-02', '{}', users.editor]));
    });
    await check('forbidden cross-site water and membership mutation', async () => {
      await denied(() => rpc(sessions.editor, 'apply_water_field_mutation', [otherSite, randomUUID(), '[]']));
      await denied(() => rpc(sessions.viewer, 'update_site_member_role', [site, users.editor, 'owner']));
    });
    await check('first daily patches from two connections both survive', async () => {
      const a = randomUUID(), b = randomUUID();
      const results = await concurrent([
        { client: sessions.owner, run: () => daily(sessions.owner, '2026-10-05', [upsert('tradeSections', trade(a, '模板'))]) },
        { client: sessions.editor, run: () => daily(sessions.editor, '2026-10-05', [upsert('tradeSections', trade(b, '鋼筋'))]) },
      ]);
      assert.ok(results.every(result => result.status === 'fulfilled' && result.value.status === 'applied'));
      const { rows } = await admin.query('select payload from public.daily_drafts where site_id=$1 and report_date=$2', [site, '2026-10-05']);
      assert.deepEqual(new Set(rows[0].payload.tradeSections.map(row => row.id)), new Set([a, b]));
    });
    await check('editor upserts and sets safety card holders in the daily payload', async () => {
      const id = randomUUID(), date = '2026-12-08';
      const payload = async () => (await admin.query('select payload from public.daily_drafts where site_id=$1 and report_date=$2', [site, date])).rows[0].payload;
      const entry = { ...trade(id), status: 'complete', safetyCardHolders: '1' };
      assert.equal((await daily(sessions.editor, date, [upsert('tradeSections', entry)])).status, 'applied');
      assert.deepEqual((await payload()).tradeSections, [entry]);
      assert.equal((await daily(sessions.editor, date, [{ op: 'set', collection: 'tradeSections', id, field: 'safetyCardHolders', value: '0' }])).status, 'applied');
      assert.deepEqual((await payload()).tradeSections, [{ ...entry, safetyCardHolders: '0' }]);
    });
    await check('safetyCards nested roles/registrations, roles set and rejects', async () => {
      const gid = randomUUID(), rid = randomUUID(), date = '2026-12-18';
      const reg = { id: randomUUID(), date: '2026-12-01', count: '2' };
      const role = { id: rid, jobTitleId: null, title: '鋼筋工', workerCount: '5', obtained: '1', registrations: [reg], sortOrder: 0 };
      const group = { id: gid, tradeTypeId: null, tradeNameSnapshot: '鋼筋', safetyRoles: [role], sortOrder: 0 };
      const payload = async () => (await admin.query('select payload from public.daily_drafts where site_id=$1 and report_date=$2', [site, date])).rows[0].payload;
      const tid = randomUUID();
      assert.equal((await daily(sessions.editor, date, [upsert('tradeSections', { ...trade(tid), noWorkerCount: true }), upsert('safetyCards', group)])).status, 'applied');
      assert.equal((await payload()).tradeSections[0].noWorkerCount, true);
      assert.deepEqual((await payload()).safetyCards, [group]);
      const set = (field, value) => ({ op: 'set', collection: 'safetyRoles', parentId: gid, id: rid, field, value });
      assert.equal((await daily(sessions.editor, date, [set('workerCount', '6')])).status, 'applied');
      assert.equal((await payload()).safetyCards[0].safetyRoles[0].workerCount, '6');
      const role2 = { ...role, id: randomUUID(), title: '模板工', registrations: [] };
      assert.equal((await daily(sessions.editor, date, [upsert('safetyRoles', role2, gid)])).status, 'applied');
      assert.equal((await payload()).safetyCards[0].safetyRoles.length, 2);
      const before = await payload();
      await denied(() => daily(sessions.editor, date, [upsert('safetyRoles', role2)]), '22023');
      await denied(() => daily(sessions.editor, date, [{ op: 'set', collection: 'safetyCards', id: gid, field: 'safetyRoles', value: [] }]), '22023');
      for (const bad of [{ id: 'r', date: '2026-12-01' }, { id: 'r', date: '12/01', count: '1' }, { id: 'r', date: '2026-12-01', count: 1 }, { date: '2026-12-01', count: '1' }, 'x']) {
        await denied(() => daily(sessions.editor, date, [set('registrations', [bad])]), '22023');
        await denied(() => daily(sessions.editor, date, [upsert('safetyCards', { ...group, safetyRoles: [{ ...role, registrations: [bad] }] })]), '22023');
      }
      // 新增報名時日期尚未選擇：草稿允許空字串。
      await daily(sessions.editor, date, [set('registrations', [{ id: 'r-blank', date: '', count: '3' }])]);
      assert.equal((await payload()).safetyCards[0].safetyRoles[0].registrations[0].date, '');
      await daily(sessions.editor, date, [set('registrations', before.safetyCards[0].safetyRoles[0].registrations)]);
      await denied(() => daily(sessions.editor, date, [set('registrations', {})]), '22023');
      for (const value of ['true', 0, null, []]) await denied(() => daily(sessions.editor, date, [{ op: 'set', collection: 'tradeSections', id: tid, field: 'noWorkerCount', value }]), '22023');
      assert.deepEqual(await payload(), before, 'Rejected safety card mutations must preserve stored data');
    });
    await check('building field accepts nested upsert, work upsert and set, rejects invalid values', async () => {
      const id = randomUUID(), wid = randomUUID(), date = '2026-12-10';
      const entry = { ...trade(id), workItems: [{ ...work(wid, '綁筋'), buildingRaw: 'A' }] };
      await daily(sessions.editor, date, [upsert('tradeSections', entry)]);
      const payload = async () => (await admin.query('select payload from public.daily_drafts where site_id=$1 and report_date=$2', [site, date])).rows[0].payload;
      assert.equal((await payload()).tradeSections[0].workItems[0].buildingRaw, 'A');
      const change = { op: 'set', collection: 'workItems', parentId: id, id: wid, field: 'buildingRaw', value: '2' };
      await daily(sessions.editor, date, [change]);
      assert.equal((await payload()).tradeSections[0].workItems[0].buildingRaw, '2');
      await daily(sessions.editor, date, [{ ...upsert('workItems', { ...work(wid, '綁筋'), buildingRaw: '' }), parentId: id }]);
      assert.equal((await payload()).tradeSections[0].workItems[0].buildingRaw, '');
      await denied(() => daily(sessions.editor, date, [{ ...change, value: 2 }]), '22023');
      await denied(() => daily(sessions.editor, date, [{ ...change, field: 'unknownBuilding' }]), '22023');
    });
    await check('work safetyCard boolean survives nested/direct upsert, set and clearing', async () => {
      const id = randomUUID(), wid = randomUUID(), date = '2026-12-12';
      const item = { ...work(wid, '綁筋'), safetyCard: true };
      const entry = { ...trade(id), workItems: [item] };
      const payload = async () => (await admin.query('select payload from public.daily_drafts where site_id=$1 and report_date=$2', [site, date])).rows[0].payload;
      assert.equal((await daily(sessions.editor, date, [upsert('tradeSections', entry)])).status, 'applied');
      assert.deepEqual((await payload()).tradeSections, [entry]);
      const change = { op: 'set', collection: 'workItems', parentId: id, id: wid, field: 'safetyCard', value: false };
      for (const value of [false, true, false]) {
        assert.equal((await daily(sessions.editor, date, [{ ...change, value }])).status, 'applied');
        assert.deepEqual((await payload()).tradeSections[0].workItems, [{ ...item, safetyCard: value }]);
      }
      for (const safetyCard of [true, false]) {
        assert.equal((await daily(sessions.editor, date, [upsert('workItems', { ...item, safetyCard }, id)])).status, 'applied');
        assert.equal((await payload()).tradeSections[0].workItems[0].safetyCard, safetyCard);
      }
      const before = await payload();
      for (const value of ['true', 'false', '', 0, 1, null, [], {}]) {
        await denied(() => daily(sessions.editor, date, [{ ...change, value }]), '22023');
        await denied(() => daily(sessions.editor, date, [upsert('workItems', { ...item, safetyCard: value }, id)]), '22023');
        await denied(() => daily(sessions.editor, date, [upsert('tradeSections', { ...entry, workItems: [{ ...item, safetyCard: value }] })]), '22023');
        assert.deepEqual(await payload(), before, 'Rejected safetyCard mutations must preserve stored data');
      }
      await denied(() => daily(sessions.editor, date, [{ ...change, field: 'unknownSafetyCard' }]), '22023');
      assert.deepEqual(await payload(), before);
    });
    await check('unknown trade fields are still rejected for upsert and set', async () => {
      const id = randomUUID(), date = '2026-12-09';
      await daily(sessions.editor, date, [upsert('tradeSections', trade(id))]);
      const payload = async () => (await admin.query('select payload from public.daily_drafts where site_id=$1 and report_date=$2', [site, date])).rows[0].payload;
      const before = await payload();
      await denied(() => daily(sessions.editor, date, [upsert('tradeSections', { ...trade(id), unknownSafetyField: '1' })]), '22023');
      await denied(() => daily(sessions.editor, date, [{ op: 'set', collection: 'tradeSections', id, field: 'unknownSafetyField', value: '1' }]), '22023');
      assert.deepEqual(await payload(), before);
    });
    await check('first water patches from two connections both survive', async () => {
      const a = { id: randomUUID(), name: 'A井', normalizedName: 'a井', sortOrder: 0 }, b = { id: randomUUID(), name: 'B井', normalizedName: 'b井', sortOrder: 1 };
      const results = await concurrent([{ client: sessions.owner, run: () => water(sessions.owner, [upsert('points', a)]) }, { client: sessions.editor, run: () => water(sessions.editor, [upsert('points', b)]) }]);
      assert.ok(results.every(result => result.status === 'fulfilled' && result.value.status === 'applied'));
      const { rows } = await admin.query('select payload from public.water_snapshots where site_id=$1', [site]); assert.equal(rows[0].payload.points.length, 2);
    });
    await check('same mutation concurrent replay emits one change', async () => {
      const a = await login(users.editor), b = await login(users.editor), mutation = randomUUID(), entity = randomUUID();
      const results = await concurrent([{ client: a, run: () => daily(a, '2026-10-06', [], mutation, entity) }, { client: b, run: () => daily(b, '2026-10-06', [], mutation, entity) }]);
      assert.ok(results.every(result => result.status === 'fulfilled' && result.value.status === 'applied'));
      assert.ok(results.some(result => result.value.replayed === true));
      const { rows } = await admin.query('select count(*)::int as count from public.site_changes where site_id=$1 and entity_id=$2', [site, entity]); assert.equal(rows[0].count, 1);
    });
    await check('legacy conflict replay retains conflict outcome and payload', async () => {
      const mutation = randomUUID(), entity = randomUUID(), payload = { id: 'current', date: '2026-10-05', tradeSections: [] };
      const args = [site, mutation, entity, 0, JSON.stringify(payload)];
      const first = await rpc(sessions.editor, 'apply_daily_draft_mutation', args), replay = await rpc(sessions.editor, 'apply_daily_draft_mutation', args);
      assert.equal(first.status, 'conflict'); assert.deepEqual(replay, { ...first, replayed: true });
    });
    await check('v1 and v2 first write share the same lock', async () => {
      const id = randomUUID();
      const results = await concurrent([
        { client: sessions.owner, run: () => rpc(sessions.owner, 'apply_daily_draft_mutation', [site, randomUUID(), randomUUID(), 0, JSON.stringify({ id: 'current', date: '2026-10-07', siteNameSnapshot: '舊版', tradeSections: [], contacts: [], supplies: [], standaloneMaterialEntries: [], specialItems: [] })]) },
        { client: sessions.editor, run: () => daily(sessions.editor, '2026-10-07', [upsert('tradeSections', trade(id))]) },
      ]);
      assert.ok(results.every(result => result.status === 'fulfilled'));
      const { rows } = await admin.query('select payload from public.daily_drafts where site_id=$1 and report_date=$2', [site, '2026-10-07']); assert.equal(rows[0].payload.tradeSections[0].id, id);
    });
    await check('deleted IDs stay tombstoned; a new undo identity is visible', async () => {
      const old = randomUUID(), restored = randomUUID();
      await daily(sessions.editor, '2026-10-08', [upsert('tradeSections', trade(old))]);
      await daily(sessions.editor, '2026-10-08', [{ op: 'delete', collection: 'tradeSections', id: old }]);
      await daily(sessions.editor, '2026-10-08', [upsert('tradeSections', trade(old)), upsert('tradeSections', trade(restored))]);
      const { rows } = await admin.query('select payload from public.daily_drafts where site_id=$1 and report_date=$2', [site, '2026-10-08']); assert.deepEqual(rows[0].payload.tradeSections.map(row => row.id), [restored]);
    });
    const invalidChanges = [
      [{ op: 'upsert', collection: 'points', id: 'x\" onmouseover=\"marker', value: { id: 'x\" onmouseover=\"marker', name: 'X' } }],
      [{ op: 'set', collection: '$document', id: 'daily', field: 'date', value: '2000-01-01' }],
      [{ op: 'set', collection: 'unknown', id: randomUUID(), field: 'name', value: 'X' }],
      [{ op: 'upsert', collection: 'tradeSections', id: randomUUID(), value: { id: randomUUID() } }],
      [{ op: 'set', collection: 'tradeSections', id: randomUUID(), field: 'id', value: randomUUID() }],
      [{ op: 'set', collection: 'tradeSections', id: randomUUID(), field: 'workerCount', value: {} }],
      [{ op: 'set', collection: 'contacts', id: randomUUID(), field: 'items', value: [null] }],
      [{ op: 'set', collection: 'contacts', id: randomUUID(), field: 'items', value: [{ id: randomUUID(), content: {} }] }],
      [{ op: 'set', collection: 'tradeSections', id: randomUUID(), field: 'status', value: 'unknown' }],
    ];
    for (const [index, changes] of invalidChanges.entries()) await check(`invalid schema ${index} rejected`, async () => {
      await denied(() => index === 0 ? water(sessions.editor, changes) : daily(sessions.editor, '2026-10-09', changes), '22023');
    });
    await check('oversize payload rejected', async () => { await denied(() => daily(sessions.editor, '2026-10-09', [{ op: 'set', collection: '$document', id: 'daily', field: 'siteNameSnapshot', value: 'x'.repeat(1048577) }]), '22023'); });
    await check('memory conflict replay is preserved', async () => {
      const id = randomUUID(), payload = { id, name: '測試', normalizedName: '測試', status: 'confirmed' };
      const entry = { id, kind: 'trade', parent_id: null, normalized_name: '測試', payload, status: 'confirmed', usage_count: 0, finalized_usage_count: 0 };
      await rpc(sessions.editor, 'apply_memory_entry_mutation', [site, randomUUID(), 0, JSON.stringify(entry)]);
      const args = [site, randomUUID(), 0, JSON.stringify(entry)];
      const first = await rpc(sessions.editor, 'apply_memory_entry_mutation', args), replay = await rpc(sessions.editor, 'apply_memory_entry_mutation', args);
      assert.equal(first.status, 'conflict'); assert.deepEqual(replay, { ...first, replayed: true });
    });
    await check('job-title memory entry requires a trade parent matching tradeTypeId', async () => {
      const parent = randomUUID(), child = randomUUID();
      const mem = (args) => rpc(sessions.editor, 'apply_memory_entry_mutation', [site, randomUUID(), 0, JSON.stringify(args)]);
      const parentEntry = { id: parent, kind: 'trade', parent_id: null, normalized_name: '職稱父工種', payload: { id: parent, name: '職稱父工種', normalizedName: '職稱父工種', status: 'confirmed' }, status: 'confirmed', usage_count: 0, finalized_usage_count: 0 };
      const entry = { id: child, kind: 'job-title', parent_id: parent, normalized_name: '領班', payload: { id: child, name: '領班', normalizedName: '領班', tradeTypeId: parent, status: 'confirmed' }, status: 'confirmed', usage_count: 0, finalized_usage_count: 0 };
      await mem(parentEntry);
      assert.equal((await mem(entry)).status, 'applied');
      assert.equal((await admin.query('select kind from public.memory_entries where id=$1', [child])).rows[0].kind, 'job-title');
      const applied = randomUUID();
      assert.equal((await rpc(sessions.editor, 'apply_memory_application', [site, randomUUID(), 0, JSON.stringify({ ...entry, id: applied, normalized_name: '班長', status: 'candidate', usage_count: 1, payload: { ...entry.payload, id: applied, name: '班長', normalizedName: '班長', status: 'candidate' }, learning_key: 'apply:job-title', learning_delta: { usage: 1, finalized: 0 } })])).status, 'applied');
      const other = randomUUID();
      await denied(() => mem({ ...entry, id: other, normalized_name: '工', payload: { ...entry.payload, id: other, normalizedName: '工', tradeTypeId: randomUUID() } }), '22023');
      await denied(() => mem({ ...entry, id: other, parent_id: null, normalized_name: '工', payload: { ...entry.payload, id: other, normalizedName: '工', tradeTypeId: null } }), '22023');
    });
    await check('memory child can be deleted after its parent trade', async () => {
      const parent = randomUUID(), child = randomUUID();
      const parentEntry = { id: parent, kind: 'trade', parent_id: null, normalized_name: '先刪父項', payload: { id: parent, name: '先刪父項', normalizedName: '先刪父項', status: 'confirmed' }, status: 'confirmed', usage_count: 0, finalized_usage_count: 0 };
      const childEntry = { id: child, kind: 'vendor', parent_id: parent, normalized_name: '子廠商', payload: { id: child, name: '子廠商', normalizedName: '子廠商', tradeTypeId: parent, status: 'confirmed' }, status: 'confirmed', usage_count: 0, finalized_usage_count: 0 };
      await rpc(sessions.editor, 'apply_memory_entry_mutation', [site, randomUUID(), 0, JSON.stringify(parentEntry)]);
      await rpc(sessions.editor, 'apply_memory_entry_mutation', [site, randomUUID(), 0, JSON.stringify(childEntry)]);
      assert.equal((await rpc(sessions.editor, 'apply_memory_entry_mutation', [site, randomUUID(), 1, JSON.stringify({ ...parentEntry, deleted: true })])).status, 'applied');
      // Upserts still require an active parent.
      await denied(() => rpc(sessions.editor, 'apply_memory_entry_mutation', [site, randomUUID(), 1, JSON.stringify({ ...childEntry, normalized_name: '改名', payload: { ...childEntry.payload, normalizedName: '改名' } })]), '23503');
      assert.equal((await rpc(sessions.editor, 'apply_memory_entry_mutation', [site, randomUUID(), 1, JSON.stringify({ ...childEntry, deleted: true })])).status, 'applied');
      assert.ok((await admin.query('select deleted_at from public.memory_entries where id=$1', [child])).rows[0].deleted_at);
    });
    await check('memory application event is counted once across request identities', async () => {
      const id = randomUUID();
      const entry = { id, kind: 'trade', parent_id: null, normalized_name: '事件去重測試', payload: { id, name: '事件去重測試', normalizedName: '事件去重測試', status: 'candidate' }, status: 'candidate', usage_count: 1, finalized_usage_count: 0, learning_key: 'apply:event-1', learning_delta: { usage: 1, finalized: 0 } };
      const args = [site, randomUUID(), 0, JSON.stringify(entry)];
      assert.equal((await rpc(sessions.editor, 'apply_memory_application', args)).status, 'applied');
      await rpc(sessions.editor, 'apply_memory_application', args);
      const otherId = randomUUID();
      await rpc(sessions.owner, 'apply_memory_application', [site, randomUUID(), 0, JSON.stringify({ ...entry, id: otherId, payload: { ...entry.payload, id: otherId } })]);
      const { rows } = await admin.query('select id,usage_count,status from public.memory_entries where site_id=$1 and normalized_name=$2', [site, entry.normalized_name]);
      assert.equal(rows.length, 1); assert.equal(rows[0].id, id); assert.equal(rows[0].usage_count, 1);
      const calls = [sessions.owner, sessions.editor].map((client, index) => ({ client, run: () => rpc(client, 'apply_memory_application', [site, randomUUID(), 0, JSON.stringify({ ...entry, learning_key: `apply:event-${index + 2}` })]) }));
      const results = await concurrent(calls);
      assert.ok(results.every(result => result.status === 'fulfilled' && result.value.status === 'applied'));
      await rpc(sessions.editor, 'apply_memory_application', [site, randomUUID(), 0, JSON.stringify({ ...entry, learning_key: 'apply:event-4' })]);
      const final = await admin.query('select usage_count,status from public.memory_entries where id=$1', [id]);
      assert.equal(final.rows[0].usage_count, 4); assert.equal(final.rows[0].status, 'confirmed');
      await admin.query('update public.memory_entries set deleted_at=now() where id=$1', [id]);
      const deleted = await rpc(sessions.editor, 'apply_memory_application', [site, randomUUID(), 0, JSON.stringify({ ...entry, learning_key: 'apply:event-5' })]);
      assert.equal(deleted.status, 'conflict');
      assert.equal((await admin.query('select usage_count from public.memory_entries where id=$1', [id])).rows[0].usage_count, 4);
    });
    await check('sync maintenance migration preserves existing memory and operation rows', async () => {
      const snapshot = async () => (await admin.query('select id,payload,usage_count,status,revision,deleted_at from public.memory_entries order by id')).rows;
      const before = await snapshot();
      const operations = (await admin.query('select count(*)::int as count from public.sync_operations')).rows[0].count;
      const file = (await readdir(new URL('supabase/migrations/', root))).find(name => name.endsWith('_sync_maintenance.sql'));
      assert.ok(file, 'Official maintenance migration must exist');
      const migration = await readFile(new URL(`supabase/migrations/${file}`, root), 'utf8');
      const body = /^(?:--[^\r\n]*\r?\n)*begin;\r?\n([\s\S]+)\r?\ncommit;\s*$/i.exec(migration)?.[1];
      assert.ok(body, 'Maintenance migration must have a single outer transaction');
      // The historical migration replaces RPCs that later migrations extend.
      await admin.query('begin');
      try {
        await admin.query(body);
        assert.deepEqual(await snapshot(), before);
        assert.equal((await admin.query('select count(*)::int as count from public.sync_operations')).rows[0].count, operations);
      } finally { await admin.query('rollback'); }
    });
    await check('approved or rejected requests cannot overwrite existing members', async () => {
      const approved = randomUUID(), rejected = randomUUID(), pending = randomUUID();
      await admin.query('insert into public.join_requests(id,site_id,user_id,status) values($1,$2,$3,$4),($5,$2,$6,$7),($8,$2,$9,$10)', [approved, site, users.owner, 'approved', rejected, users.removed, 'rejected', pending, users.owner2, 'pending']);
      await rpc(sessions.owner, 'approve_site_member', [approved, 'editor']);
      await rpc(sessions.owner, 'approve_site_member', [rejected, 'viewer']);
      await rpc(sessions.owner, 'approve_site_member', [pending, 'editor']);
      const { rows } = await admin.query('select user_id,role from public.site_members where site_id=$1', [site]);
      assert.equal(rows.find(row => row.user_id === users.owner).role, 'owner'); assert.equal(rows.find(row => row.user_id === users.owner2).role, 'owner'); assert.equal(rows.some(row => row.user_id === users.removed), false);
    });
    await check('parallel owner demotion/removal retains a last owner', async () => {
      const results = await concurrent([{ client: sessions.owner, run: () => rpc(sessions.owner, 'update_site_member_role', [site, users.owner, 'editor']) }, { client: sessions.owner2, run: () => rpc(sessions.owner2, 'remove_site_member', [site, users.owner2]) }]);
      assert.equal(results.filter(result => result.status === 'rejected' && result.reason.code === '23514').length, 1);
      const { rows } = await admin.query("select count(*)::int as count from public.site_members where site_id=$1 and role='owner'", [site]); assert.equal(rows[0].count, 1);
    });
    await check('revoked member loses read and mutation access', async () => {
      await admin.query('delete from public.site_members where site_id=$1 and user_id=$2', [site, users.editor]);
      assert.equal((await sessions.editor.query('select id from public.sites where id=$1', [site])).rows.length, 0);
      await denied(() => daily(sessions.editor, '2026-10-10', []));
    });
    console.log(`Database behavior checks: ${passed} passed`);
    return passed;
  } finally { await Promise.allSettled(clients.map(client => client.end())); await admin.end(); }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { default: pg } = await import(process.env.AUDIT_PG_MODULE || new URL('./db-tests/node_modules/pg/lib/index.js', import.meta.url));
  await runDatabaseTests({ Client: pg.Client, connectionString: process.env.AUDIT_DATABASE_URL });
}
