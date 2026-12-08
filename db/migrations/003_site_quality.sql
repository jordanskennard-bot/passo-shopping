-- Site quality build (7 Dec 2026): descriptions, image checks, Google taxonomy
-- departments, delivery rules, shop pages, brand safety counts, feed health.
-- Every statement is safe to run more than once.

-- Products: description, attributes, image status, taxonomy.
alter table products add column if not exists description text;
alter table products add column if not exists description_merchant_id integer references merchants (id);
alter table products add column if not exists attrs jsonb not null default '{}'::jsonb;
alter table products add column if not exists image_candidates text[] not null default '{}';
alter table products add column if not exists image_ok boolean;
alter table products add column if not exists image_checked_at timestamptz;
alter table products add column if not exists gpc_id integer;
alter table products add column if not exists gpc_path text;
alter table products add column if not exists department text;
alter table products add column if not exists dept_rel text;
alter table products add column if not exists taxonomy_version integer not null default 0;

create index if not exists products_department_idx on products (department, dept_rel text_pattern_ops);
create index if not exists products_image_idx on products (image_ok) where image_ok is null;
create index if not exists products_brand_key_idx on products (brand_key);

-- Search: title (without the brand) weighted above brand, then category.
-- Replaces the original column, which weighted brand above title.
alter table products drop column if exists search;
alter table products add column if not exists fts tsvector generated always as (
  setweight(to_tsvector('english', replace(lower(title), lower(coalesce(brand, '')), ' ')), 'A') ||
  setweight(to_tsvector('english', coalesce(brand, '')), 'B') ||
  setweight(to_tsvector('english', coalesce(category, '') || ' ' || coalesce(regexp_replace(gpc_path, '^.* > ', ''), '')), 'C')
) stored;
create index if not exists products_fts_idx on products using gin (fts);

-- Merchants: URL slug and a hand-set delivery rule per country,
-- e.g. {"GB": {"flat": 399, "freeOver": 5000}} (minor units).
alter table merchants add column if not exists slug text;
alter table merchants add column if not exists delivery_rule jsonb;
update merchants set slug = trim(both '-' from regexp_replace(lower(replace(name, '&', ' and ')), '[^a-z0-9]+', '-', 'g'))
  where slug is null;
create index if not exists merchants_slug_idx on merchants (slug);
create index if not exists merchants_network_idx on merchants (network, network_merchant_id);

-- Feed runs: which programme and country, and what was excluded or failed.
alter table feed_runs add column if not exists label text;
alter table feed_runs add column if not exists programme_id text;
alter table feed_runs add column if not exists country text;
alter table feed_runs add column if not exists excluded integer not null default 0;
alter table feed_runs add column if not exists excluded_sample text;
alter table feed_runs add column if not exists failed boolean not null default false;
create index if not exists feed_runs_programme_idx on feed_runs (network, programme_id, id desc);
create index if not exists feed_runs_source_idx on feed_runs (source, id desc);

-- Image URL check cache: each URL is fetched once and the answer kept.
create table if not exists image_checks (
  url text primary key,
  ok boolean not null,
  status integer,
  checked_at timestamptz not null default now()
);

-- Programmes we are approved on (or saw in a network's feed list), for feed health.
create table if not exists network_programmes (
  network text not null,
  programme_id text not null,
  name text not null,
  region text not null default '',
  language text,
  membership text,
  in_feed_list boolean not null default false,
  feed_ids text[] not null default '{}',
  approved boolean not null default false,
  first_seen timestamptz not null default now(),
  approved_seen timestamptz,
  last_seen timestamptz not null default now(),
  primary key (network, programme_id, region)
);

-- Repairs UTF-8 text that was decoded as Latin-1 somewhere upstream
-- ("WomenÃ¢Â€Â™s" style mojibake). Leaves the text alone if it does not convert cleanly.
create or replace function passo_fix_mojibake(t text) returns text language plpgsql immutable as $$
declare fixed text;
begin
  if t is null or t !~ '[ÂÃâ][\u0080-¿]' then return t; end if;
  begin
    fixed := convert_from(convert_to(t, 'LATIN1'), 'UTF8');
    return fixed;
  exception when others then
    return t;
  end;
end $$;

update products set title = passo_fix_mojibake(title) where title ~ '[ÂÃâ][\u0080-¿]';
update products set category = passo_fix_mojibake(category) where category ~ '[ÂÃâ][\u0080-¿]';
update products set brand = passo_fix_mojibake(brand) where brand ~ '[ÂÃâ][\u0080-¿]';
update offers set title = passo_fix_mojibake(title) where title ~ '[ÂÃâ][\u0080-¿]';

alter table network_programmes add column if not exists skip_reason text;
alter table network_programmes add column if not exists display_url text;
