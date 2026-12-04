-- Execute no SQL Editor do projeto Supabase da Concord.
-- Todas as operações de pedidos/compras passam pelo servidor usando service role.
create table if not exists public.theme_shop_orders (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  product_ids text[] not null check (cardinality(product_ids) > 0),
  amount_cents integer not null check (amount_cents > 0),
  status text not null default 'pending',
  payment_id text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.theme_shop_purchases (
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id text not null,
  order_id uuid not null references public.theme_shop_orders(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, product_id)
);

alter table public.theme_shop_orders enable row level security;
alter table public.theme_shop_purchases enable row level security;
-- Sem policies para clientes anon/authenticated: somente o backend service role pode ler/escrever.
revoke all on public.theme_shop_orders from anon, authenticated;
revoke all on public.theme_shop_purchases from anon, authenticated;
