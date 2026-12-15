-- 0021: the spend guard prices a language model too (Ask: Sarvam 105B reads
-- a request the app's own rules could not). Same counters, same limits, same
-- locks as 0015: only a third kind, with its own cap and price.
--
-- Units are tokens, the prompt's and the answer's together, all priced as
-- answer tokens, the dearer of the two. Sarvam's pages disagree: its pricing
-- page says Rs 10 and Rs 25 per million (introductory, to the end of 2026)
-- and its changelog of 18 Aug 2026 says Rs 29.28 and Rs 73.20. The guard
-- takes the highest, Rs 73.20, plus 18% GST: 86,376,000 micro-rupees a
-- million, checked 15 Dec 2026. So it can count too much, never too little.
-- - llm_max_tokens: the most one call may reserve.
--
-- The answer gains two columns, which `create or replace` cannot do.
drop function voxsol.spend_rules();

create function voxsol.spend_rules()
returns table (
  daily_limit bigint,
  monthly_budget bigint,
  stt_max_seconds integer,
  tts_max_characters integer,
  stt_per_minute bigint,
  tts_per_thousand bigint,
  llm_max_tokens integer,
  llm_per_million bigint
)
language sql
immutable
set search_path = pg_catalog, pg_temp
as $$
  select voxsol.spend_daily_limit(), voxsol.spend_monthly_budget(), 15, 600,
    578200::bigint, 2360000::bigint, 5000, 86376000::bigint;
$$;
revoke all on function voxsol.spend_rules() from public;
grant execute on function voxsol.spend_rules() to voxsol_app;

-- Keeps its owner and grants. The first two kinds are exactly 0015's.
create or replace function voxsol.spend_cost(kind text, units integer)
returns bigint
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  rules record;
begin
  select * into rules from voxsol.spend_rules();
  if kind = 'speech_to_text' and units between 0 and rules.stt_max_seconds then
    return (units::bigint * rules.stt_per_minute + 59) / 60;
  end if;
  if kind = 'text_to_speech' and units between 0 and rules.tts_max_characters then
    return (units::bigint * rules.tts_per_thousand + 999) / 1000;
  end if;
  if kind = 'language_model' and units between 0 and rules.llm_max_tokens then
    return (units::bigint * rules.llm_per_million + 999999) / 1000000;
  end if;
  raise exception using errcode = 'VX008', message = 'a spend is a known kind within its cap';
end
$$;

alter table voxsol.spend_calls drop constraint spend_calls_kind_check;
alter table voxsol.spend_calls add constraint spend_calls_kind_check
  check (kind in ('speech_to_text', 'text_to_speech', 'language_model'));

call voxsol.revoke_api_roles();
