begin;

select plan(51);
select has_table('public', 'site_members', 'site_members exists');
select has_table('public', 'daily_drafts', 'daily_drafts exists');
select has_table('public', 'memory_entries', 'memory_entries exists');
select has_table('public', 'water_logs', 'water_logs exists');
select has_table('public', 'memory_snapshots', 'memory_snapshots exists');
select has_table('public', 'memory_snapshot_migrations', 'memory migration audit exists');
select has_table('public', 'memory_learning_events', 'learning events exist');
select has_table('public', 'water_snapshots', 'water_snapshots exists');
select policies_are('public', 'sites', array['sites_select_member', 'sites_update_owner'], 'sites policies are explicit');
select policies_are('public', 'daily_drafts', array['draft_read'], 'draft writes are RPC-only');
select policies_are('public', 'memory_snapshots', array['memory_snapshot_read'], 'memory snapshot writes are RPC-only');
select policies_are('public', 'memory_entries', array['memory_read'], 'entry writes are RPC-only');
select policies_are('public', 'water_snapshots', array['water_snapshot_read'], 'water snapshot writes are RPC-only');
select function_privs_are('public', 'create_site', array['text'], 'authenticated', array['EXECUTE'], 'authenticated can create a site');
select function_privs_are('public', 'list_site_people', array['uuid'], 'authenticated', array['EXECUTE'], 'authenticated can invoke people RPC; RPC checks administrator role');
select function_privs_are('public', 'list_site_people', array['uuid'], 'anon', array[]::text[], 'anonymous users cannot list site people');
select function_privs_are('public', 'approve_site_member', array['uuid','text'], 'anon', array[]::text[], 'anonymous users cannot approve members');
select function_privs_are('public', 'apply_memory_entry_mutation', array['uuid','uuid','bigint','jsonb'], 'authenticated', array['EXECUTE'], 'members can invoke entry RPC; RPC checks role');
select function_privs_are('public', 'apply_memory_entry_mutation', array['uuid','uuid','bigint','jsonb'], 'anon', array[]::text[], 'anonymous users cannot invoke entry RPC');
select function_privs_are('public', 'apply_memory_snapshot_mutation', array['uuid','uuid','bigint','jsonb'], 'authenticated', array[]::text[], 'old snapshot writes are disabled');

select function_privs_are('public', 'audit_assert_changes', array['text','jsonb'], 'anon', array[]::text[], 'anonymous users cannot validate changes');
select function_privs_are('public', 'audit_assert_changes', array['text','jsonb'], 'authenticated', array['EXECUTE'], 'authenticated can validate changes');
select lives_ok($$select public.audit_assert_changes('daily', '[{"collection":"workItems","op":"upsert","parentId":"t1","id":"w1","value":{"id":"w1","buildingRaw":"A"}}]'::jsonb)$$, 'work upsert allows building');
select lives_ok($$select public.audit_assert_changes('daily', '[{"collection":"workItems","op":"set","parentId":"t1","id":"w1","field":"buildingRaw","value":"2"}]'::jsonb)$$, 'work field set allows building');
select throws_ok($$select public.audit_assert_changes('daily', '[{"collection":"workItems","op":"set","parentId":"t1","id":"w1","field":"buildingRaw","value":2}]'::jsonb)$$, '22023', 'expected text', 'building rejects non-text');

select lives_ok(format($sql$select public.audit_assert_changes('daily', %L::jsonb)$sql$,
  jsonb_build_array(jsonb_build_object('collection','workItems','op','upsert','parentId','t1','id','w1','value',jsonb_build_object('id','w1','safetyCard',flag)))::text),
  'work upsert allows safetyCard ' || flag::text)
from (values (true), (false)) as flags(flag);
select lives_ok(format($sql$select public.audit_assert_changes('daily', %L::jsonb)$sql$,
  jsonb_build_array(jsonb_build_object('collection','workItems','op','set','parentId','t1','id','w1','field','safetyCard','value',flag))::text),
  'work set allows safetyCard ' || flag::text)
from (values (true), (false)) as flags(flag);
select throws_ok(format($sql$select public.audit_assert_changes('daily', %L::jsonb)$sql$,
  jsonb_build_array(jsonb_build_object('collection','workItems','op',operation,'parentId','t1','id','w1') ||
    case when operation='upsert' then jsonb_build_object('value',jsonb_build_object('id','w1','safetyCard',bad))
    else jsonb_build_object('field','safetyCard','value',bad) end)::text),
  '22023', 'expected boolean', operation || ' rejects non-boolean safetyCard ' || bad::text)
from (values ('"true"'::jsonb), ('"false"'::jsonb), ('""'::jsonb), ('0'::jsonb), ('null'::jsonb), ('[]'::jsonb), ('{}'::jsonb)) as invalid(bad)
cross join (values ('upsert'), ('set')) as operations(operation);
select lives_ok($$select public.audit_assert_changes('daily', '[{"collection":"tradeSections","op":"upsert","id":"t1","value":{"id":"t1","workItems":[{"id":"w1","safetyCard":true}]}}]'::jsonb)$$, 'nested work upsert allows boolean safetyCard');
select throws_ok($$select public.audit_assert_changes('daily', '[{"collection":"tradeSections","op":"upsert","id":"t1","value":{"id":"t1","workItems":[{"id":"w1","safetyCard":"true"}]}}]'::jsonb)$$, '22023', 'expected boolean', 'nested work upsert rejects non-boolean safetyCard');
select lives_ok($$select public.audit_assert_changes('daily', '[{"collection":"safetyCards","op":"upsert","id":"g1","value":{"id":"g1","tradeNameSnapshot":"鋼筋","safetyRoles":[{"id":"r1","title":"工","workerCount":"3","registrations":[{"id":"x1","date":"2026-12-01","count":"1"}]}]}}]'::jsonb)$$, 'safetyCards nested upsert allowed');
select lives_ok($$select public.audit_assert_changes('daily', '[{"collection":"safetyRoles","op":"set","parentId":"g1","id":"r1","field":"registrations","value":[]}]'::jsonb)$$, 'safetyRoles set allowed with parent');
select throws_ok($$select public.audit_assert_changes('daily', '[{"collection":"safetyRoles","op":"set","id":"r1","field":"title","value":"x"}]'::jsonb)$$, '22023', 'missing parent', 'safetyRoles requires parent');
select throws_ok($$select public.audit_assert_changes('daily', '[{"collection":"safetyCards","op":"set","id":"g1","field":"safetyRoles","value":[]}]'::jsonb)$$, '22023', 'invalid field', 'safetyCards cannot set safetyRoles directly');
select throws_ok($$select public.audit_assert_changes('daily', '[{"collection":"safetyRoles","op":"set","parentId":"g1","id":"r1","field":"registrations","value":[{"id":"x","date":"12/01","count":"1"}]}]'::jsonb)$$, '22023', 'invalid registration', 'registrations reject bad date');
select throws_ok($$select public.audit_assert_changes('daily', '[{"collection":"tradeSections","op":"set","id":"t1","field":"noWorkerCount","value":"true"}]'::jsonb)$$, '22023', 'expected boolean', 'noWorkerCount rejects non-boolean');

select * from finish();
rollback;
