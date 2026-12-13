create or replace function public.audit_assert_changes(p_kind text, p_changes jsonb)
returns void language plpgsql immutable set search_path = public, pg_temp as $$
declare c jsonb; col text; op text; field text; allowed text[]; k text; v jsonb; child jsonb;
begin
  perform public.audit_assert_json(p_changes);
  if jsonb_typeof(p_changes) is distinct from 'array' or jsonb_array_length(p_changes)>5000 then raise exception 'invalid changes' using errcode='22023'; end if;
  for c in select value from jsonb_array_elements(p_changes) loop
    if jsonb_typeof(c) is distinct from 'object' then raise exception 'invalid change' using errcode='22023'; end if;
    for k in select jsonb_object_keys(c) loop
      if k not in ('collection','op','id','parentId','field','value','ids') then raise exception 'unexpected change key' using errcode='22023'; end if;
    end loop;
    col := c->>'collection'; op := c->>'op';
    if col is null or op is null or op not in ('set','upsert','delete','order')
      or (p_kind='daily' and col not in ('$document','tradeSections','workItems','standaloneMaterialEntries','supplies','contacts','specialItems'))
      or (p_kind='water' and col not in ('$document','points','logs','readings')) then raise exception 'invalid collection or operation' using errcode='22023'; end if;
    if col in ('workItems','readings') and coalesce(c->>'parentId','')='' then raise exception 'missing parent' using errcode='22023'; end if;
    if col not in ('workItems','readings') and c ? 'parentId' then raise exception 'unexpected parent' using errcode='22023'; end if;
    if op='order' then
      if col='$document' or jsonb_typeof(c->'ids') is distinct from 'array' then raise exception 'invalid order' using errcode='22023'; end if;
      for v in select value from jsonb_array_elements(c->'ids') loop
        if jsonb_typeof(v)<>'string' or (v #>> '{}') !~ '^[a-zA-Z0-9_:.-]{1,128}$' then raise exception 'invalid order id' using errcode='22023'; end if;
      end loop;
      continue;
    end if;
    if coalesce(c->>'id','')='' then raise exception 'missing id' using errcode='22023'; end if;
    if col='$document' then
      if op<>'set' or c->>'id' is distinct from p_kind or
        (p_kind='daily' and coalesce(c->>'field','') not in ('siteId','siteNameSnapshot','activeTab')) or
        (p_kind='water' and coalesce(c->>'field','')<>'schemaVersion') then raise exception 'invalid document field' using errcode='22023'; end if;
    end if;
    allowed := case col
      when '$document' then array['siteId','siteNameSnapshot','activeTab','schemaVersion']
      when 'tradeSections' then array['tradeTypeId','tradeNameSnapshot','vendorId','vendorNameSnapshot','workerCount','safetyCardHolders','status','sortOrder','workItems','materialEntries']
      when 'workItems' then array['safetyCard','buildingRaw','startFloorRaw','startFloorNormalized','endFloorRaw','endFloorNormalized','locationId','locationTextSnapshot','taskId','taskTextSnapshot','note','sortOrder']
      when 'standaloneMaterialEntries' then array['entryType','connectedTradeSectionId','materialTypeId','materialTypeSnapshot','itemName','supplierId','supplierNameSnapshot','quantity','unit','specification','note','sortOrder']
      when 'supplies' then array['type','name','strength','quantity','unit','sortOrder']
      when 'contacts' then array['tradeTypeId','tradeNameSnapshot','vendorId','vendorNameSnapshot','items','sortOrder']
      when 'specialItems' then array['content','sortOrder']
      when 'points' then array['name','normalizedName','sortOrder']
      when 'logs' then array['measuredAt','battery','readings']
      when 'readings' then array['pointNameSnapshot','value','change','sourceChange'] end;
    if op='set' then
      field := c->>'field';
      if field is null or not field=any(allowed) or field in ('workItems','readings') or not c ? 'value' then raise exception 'invalid field' using errcode='22023'; end if;
    elsif op='upsert' then
      if jsonb_typeof(c->'value') is distinct from 'object' or c->'value'->>(case when col='readings' then 'pointId' else 'id' end) is distinct from c->>'id' then raise exception 'identity mismatch' using errcode='22023'; end if;
      for k in select jsonb_object_keys(c->'value') loop
        if not k=any(allowed || array['id','pointId','createdAt','updatedAt']) then raise exception 'unexpected field' using errcode='22023'; end if;
      end loop;
    end if;
    -- Scalar fields cannot smuggle arrays/objects; arrays are explicitly named.
    for k,v in select * from jsonb_each(case when op='set' then jsonb_build_object(c->>'field', c->'value') when op='upsert' then c->'value' else '{}'::jsonb end) loop
      if k in ('items','workItems','materialEntries','readings') then
        if jsonb_typeof(v)<>'array' then raise exception 'expected array' using errcode='22023'; end if;
        for child in select value from jsonb_array_elements(v) loop
          if jsonb_typeof(child) is distinct from 'object' then raise exception 'invalid nested row' using errcode='22023'; end if;
          if k='items' then
            if coalesce(child->>'id','')='' or jsonb_typeof(child->'content') is distinct from 'string' then raise exception 'invalid contact item' using errcode='22023'; end if;
            perform public.audit_assert_changes('daily',jsonb_build_array(jsonb_build_object('collection','specialItems','op','upsert','id',child->>'id','value',child)));
          else
            perform public.audit_assert_changes(p_kind,jsonb_build_array(jsonb_build_object('collection',case when k='materialEntries' then 'standaloneMaterialEntries' else k end,'op','upsert','id',child->>(case when k='readings' then 'pointId' else 'id' end),'value',child) || case when k in ('workItems','readings') then jsonb_build_object('parentId',c->>'id') else '{}'::jsonb end));
          end if;
        end loop;
      elsif k='safetyCard' then
        if jsonb_typeof(v) is distinct from 'boolean' then raise exception 'expected boolean' using errcode='22023'; end if;
      elsif k in ('sortOrder','schemaVersion','change','sourceChange') then
        if jsonb_typeof(v) not in ('number','null') then raise exception 'expected number' using errcode='22023'; end if;
      elsif k in ('value','battery') then
        if jsonb_typeof(v) not in ('number','string') then raise exception 'expected numeric input' using errcode='22023'; end if;
        if v <> '""'::jsonb and (v #>> '{}') !~ '^[+-]?[0-9]+([.][0-9]+)?$' then raise exception 'invalid numeric input' using errcode='22023'; end if;
        if k='value' and v <> '""'::jsonb and (v #>> '{}')::numeric<=0 then raise exception 'invalid reading' using errcode='22023'; end if;
      elsif jsonb_typeof(v) not in ('string','null') then raise exception 'expected text' using errcode='22023';
      end if;
      if k='status' and (v #>> '{}') not in ('draft','complete') then raise exception 'invalid trade status' using errcode='22023'; end if;
      if k='entryType' and (v #>> '{}') not in ('normal','independent') then raise exception 'invalid material type' using errcode='22023'; end if;
      if k='activeTab' and (v #>> '{}') not in ('engineering','supplies','contacts','special') then raise exception 'invalid tab' using errcode='22023'; end if;
    end loop;
  end loop;
end $$;
revoke all on function public.audit_assert_changes(text,jsonb) from public, anon;

grant execute on function public.audit_assert_changes(text,jsonb) to authenticated;
