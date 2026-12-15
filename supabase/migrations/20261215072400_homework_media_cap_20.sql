-- Homework media cap 10 → 20 (owner, 2026-12-15: "up to 20 images they can upload").
--
-- One submission held at most 10 files on every path. The Mini App picker and submit-homework are raised in code
-- (src/lib/homeworkFiles.ts HW_MAX_ITEMS, submit-homework/media.ts MAX_ITEMS, the bot's SUBMISSION_MEDIA_CAP); these
-- three SQL functions are the database side of the same cap:
--   append_pending_media      a topic post's files while the picker is open (a 2nd album of 10 was refused → lost)
--   append_submission_media   follow-up files attached to a just-created submission
--   admin_retag_submission    moving a submission onto a task that already has one merges the files (kept ≤ cap)
-- Each body is the LIVE one (pg_get_functiondef, 2026-12-15), md5-pinned; every `10` that is the cap is asserted to
-- match exactly as often as reviewed, and nothing else in the body changes. CREATE OR REPLACE keeps owner, grants and
-- SECURITY DEFINER. Replay-safe: a body already carrying the marker /* media cap 20 */ is skipped.

create or replace function pg_temp.cap20_patch(_fn regprocedure, _md5 text, _pat text, _rep text, _count int)
returns text language plpgsql as $function$
declare
  _src text;
  _def text;
  _n int;
begin
  select prosrc into _src from pg_proc where oid = _fn;
  if position('/* media cap 20 */' in _src) > 0 then
    return _fn::text || ': already';
  end if;
  if md5(_src) <> _md5 then
    raise exception '% changed since it was reviewed (2026-12-15) — refusing to patch', _fn;
  end if;
  _def := pg_get_functiondef(_fn);
  select count(*) into _n from regexp_matches(_def, _pat, 'g');
  if _n <> _count then
    raise exception '%: pattern matched % time(s), expected %', _fn, _n, _count;
  end if;
  _def := regexp_replace(_def, _pat, _rep, 'g');
  if position('/* media cap 20 */' in _def) = 0 then
    raise exception '%: patched text carries no marker', _fn;
  end if;
  execute _def;
  return _fn::text || ': patched';
end
$function$;

do $patch$
declare _log jsonb := '[]'::jsonb;
begin
  -- "where id = _id and state = 'pending' and jsonb_array_length(media) < 10"
  _log := _log || to_jsonb(pg_temp.cap20_patch('public.append_pending_media(uuid,jsonb,text)'::regprocedure,
    '3208238300477590d8e4cd12f265087a',
    'jsonb_array_length\(media\) < 10\M',
    'jsonb_array_length(media) < 20 /* media cap 20 */',
    1));
  -- "and jsonb_array_length(coalesce(media, '[]'::jsonb)) < 10"
  _log := _log || to_jsonb(pg_temp.cap20_patch('public.append_submission_media(uuid,jsonb,text)'::regprocedure,
    'de51cca285e662cf7d9f27e51bee4ec1',
    'jsonb_array_length\(coalesce\(media, ''\[\]''::jsonb\)\) < 10\M',
    'jsonb_array_length(coalesce(media, ''[]''::jsonb)) < 20 /* media cap 20 */',
    1));
  -- the merge: "where jsonb_array_length(_media) < 10;" and "... jsonb_array_elements(_media) el limit 10) s);"
  _log := _log || to_jsonb(pg_temp.cap20_patch('public.admin_retag_submission(uuid,uuid)'::regprocedure,
    'fdbe8e208a9b8b3f26ff9e16786e27bb',
    '(jsonb_array_length\(_media\) <|jsonb_array_elements\(_media\) el limit) 10\M',
    '\1 20 /* media cap 20 */',
    2));
  raise notice 'homework media cap 20: %', _log;
end
$patch$;

-- Self-test: all three now carry the marker and no cap of 10 is left in them.
do $check$
declare _f regprocedure; _src text;
begin
  foreach _f in array array['public.append_pending_media(uuid,jsonb,text)'::regprocedure,
                            'public.append_submission_media(uuid,jsonb,text)'::regprocedure,
                            'public.admin_retag_submission(uuid,uuid)'::regprocedure] loop
    select prosrc into _src from pg_proc where oid = _f;
    if position('/* media cap 20 */' in _src) = 0 then
      raise exception 'media cap 20: % is not patched', _f;
    end if;
    if _src ~ '(< |limit )10\M' then
      raise exception 'media cap 20: % still has a cap of 10', _f;
    end if;
  end loop;
end
$check$;
