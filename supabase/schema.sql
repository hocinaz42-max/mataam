-- =====================================================================
--  محاسبة المطعم — قاعدة البيانات (المرحلة 1: ورقة المبيعات اليومية)
--  انسخ هذا الملف كله والصقه في Supabase > SQL Editor ثم اضغط Run
--  يمكن تشغيله أكثر من مرة بدون مشكلة.
-- =====================================================================

-- ---------- الشريكان ----------
-- أول شخصين يدخلان التطبيق يصبحان الشريكين (لا يُقبل شخص ثالث).
create table if not exists public.profiles (
  id           uuid primary key references auth.users on delete cascade,
  display_name text not null check (length(trim(display_name)) between 1 and 40),
  created_at   timestamptz not null default now()
);

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.profiles where id = auth.uid());
$$;

create or replace function public.profile_count() returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from public.profiles;
$$;

alter table public.profiles enable row level security;
drop policy if exists profiles_select on public.profiles;
drop policy if exists profiles_insert on public.profiles;
drop policy if exists profiles_update on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (public.is_member() or id = auth.uid());
create policy profiles_insert on public.profiles for insert to authenticated
  with check (id = auth.uid() and public.profile_count() < 2);
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- ---------- الإعدادات (نِسب العمولات، TVA ...) ----------
create table if not exists public.settings (
  key        text primary key,
  value      jsonb not null,
  updated_by uuid references public.profiles default auth.uid(),
  updated_at timestamptz not null default now()
);
alter table public.settings enable row level security;
drop policy if exists settings_all on public.settings;
create policy settings_all on public.settings for all to authenticated
  using (public.is_member()) with check (public.is_member());

-- ---------- ورقة المبيعات اليومية ----------
create table if not exists public.daily_sales (
  day               date primary key,
  cb                numeric(10,2) not null default 0 check (cb >= 0),
  esp               numeric(10,2) not null default 0 check (esp >= 0),
  uber_eats         numeric(10,2) not null default 0 check (uber_eats >= 0),
  livraison         numeric(10,2) not null default 0 check (livraison >= 0),
  ticket_restaurant numeric(10,2) not null default 0 check (ticket_restaurant >= 0),
  closed            boolean not null default false,
  note              text,
  photo_path        text,
  -- النِّسب تُحفظ مع كل يوم حتى لا تتغيّر الأيام القديمة إذا غيّرتم النسبة لاحقاً
  tva_rate          numeric(5,2) not null default 10,
  uber_rate         numeric(5,2) not null default 30,
  cb_rate           numeric(5,2) not null default 0,
  created_by        uuid references public.profiles,
  created_at        timestamptz,
  updated_by        uuid references public.profiles,
  updated_at        timestamptz
);

-- من سجّل ومتى: يحدّده الخادم نفسه (لا يمكن تزويره من الهاتف)
create or replace function public.stamp_row() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_at := now();
  else
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists daily_sales_stamp on public.daily_sales;
create trigger daily_sales_stamp before insert or update on public.daily_sales
  for each row execute function public.stamp_row();

-- سجلّ كل التعديلات (لا يُحذف شيء أبداً)
create table if not exists public.history (
  id         bigint generated always as identity primary key,
  table_name text not null,
  row_key    text not null,
  action     text not null,
  old_data   jsonb,
  new_data   jsonb,
  changed_by uuid default auth.uid(),
  changed_at timestamptz not null default now()
);
alter table public.history enable row level security;
drop policy if exists history_select on public.history;
create policy history_select on public.history for select to authenticated
  using (public.is_member());

create or replace function public.log_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.history (table_name, row_key, action, old_data, new_data, changed_by)
  values (
    tg_table_name,
    coalesce(to_jsonb(new)->>tg_argv[0], to_jsonb(old)->>tg_argv[0]),
    tg_op,
    case when tg_op <> 'INSERT' then to_jsonb(old) end,
    case when tg_op <> 'DELETE' then to_jsonb(new) end,
    auth.uid()
  );
  return coalesce(new, old);
end $$;

drop trigger if exists daily_sales_log on public.daily_sales;
create trigger daily_sales_log after insert or update or delete on public.daily_sales
  for each row execute function public.log_change('day');

alter table public.daily_sales enable row level security;
drop policy if exists daily_sales_all on public.daily_sales;
create policy daily_sales_all on public.daily_sales for all to authenticated
  using (public.is_member()) with check (public.is_member());

-- ---------- التحديث المباشر بين الهاتفين ----------
do $$
begin
  begin alter publication supabase_realtime add table public.daily_sales; exception when others then null; end;
  begin alter publication supabase_realtime add table public.settings;    exception when others then null; end;
end $$;

-- ---------- صور التذاكر والفواتير (خاصة، لا يراها غيركما) ----------
insert into storage.buckets (id, name, public)
values ('photos', 'photos', false)
on conflict (id) do nothing;

drop policy if exists photos_select on storage.objects;
drop policy if exists photos_insert on storage.objects;
drop policy if exists photos_update on storage.objects;
create policy photos_select on storage.objects for select to authenticated
  using (bucket_id = 'photos' and public.is_member());
create policy photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'photos' and public.is_member());
create policy photos_update on storage.objects for update to authenticated
  using (bucket_id = 'photos' and public.is_member());

-- =====================================================================
--  المرحلة 2: المصاريف
-- =====================================================================

-- ---------- أصناف المصاريف ----------
create table if not exists public.expense_categories (
  key         text primary key,
  name_ar     text not null,
  name_fr     text,
  icon        text not null default '📌',
  default_tva numeric(5,2) not null default 20,
  sort        int not null default 100,
  archived    boolean not null default false
);
insert into public.expense_categories (key, name_ar, name_fr, icon, default_tva, sort) values
  ('food',        'سلع غذائية',            'Marchandises alimentaires', '🥩', 5.5, 10),
  ('drinks',      'مشروبات',               'Boissons',                  '🥤', 5.5, 20),
  ('rent',        'كراء',                  'Loyer',                     '🏠', 20,  30),
  ('utilities',   'كهرباء وغاز وماء',      'Électricité, gaz, eau',     '💡', 20,  40),
  ('insurance',   'تأمين',                 'Assurance',                 '🛡️', 0,   50),
  ('maintenance', 'صيانة',                 'Entretien, réparations',    '🔧', 20,  60),
  ('cleaning',    'تنظيف',                 'Nettoyage',                 '🧽', 20,  70),
  ('packaging',   'تغليف وعلب',            'Emballages',                '🥡', 20,  75),
  ('ads',         'إشهار',                 'Publicité',                 '📣', 20,  80),
  ('bank',        'بنك',                   'Frais bancaires',           '🏦', 0,   90),
  ('accountant',  'محاسب',                 'Expert-comptable',          '📊', 20,  100),
  ('taxes',       'ضرائب ورسوم',           'Impôts et taxes',           '🏛️', 0,   110),
  ('other',       'أخرى',                  'Autres',                    '📌', 20,  999)
on conflict (key) do nothing;

alter table public.expense_categories enable row level security;
drop policy if exists expense_categories_all on public.expense_categories;
create policy expense_categories_all on public.expense_categories for all to authenticated
  using (public.is_member()) with check (public.is_member());

-- ---------- المصاريف ----------
-- المبلغ TTC مقسّم حسب نسبة TVA (فاتورة Metro مثلاً فيها 5.5% و 20% معاً)
create table if not exists public.expenses (
  id          bigint generated always as identity primary key,
  day         date not null,
  category    text not null references public.expense_categories (key),
  supplier    text,
  invoice_no  text,
  ttc_20      numeric(10,2) not null default 0 check (ttc_20 >= 0),
  ttc_10      numeric(10,2) not null default 0 check (ttc_10 >= 0),
  ttc_5_5     numeric(10,2) not null default 0 check (ttc_5_5 >= 0),
  ttc_0       numeric(10,2) not null default 0 check (ttc_0 >= 0),
  payment     text not null default 'bank' check (payment in ('cash', 'bank')),
  note        text,
  photo_path  text,
  created_by  uuid references public.profiles,
  created_at  timestamptz,
  updated_by  uuid references public.profiles,
  updated_at  timestamptz,
  constraint expenses_not_empty check (ttc_20 + ttc_10 + ttc_5_5 + ttc_0 > 0)
);
create index if not exists expenses_day_idx on public.expenses (day);

drop trigger if exists expenses_stamp on public.expenses;
create trigger expenses_stamp before insert or update on public.expenses
  for each row execute function public.stamp_row();
drop trigger if exists expenses_log on public.expenses;
create trigger expenses_log after insert or update or delete on public.expenses
  for each row execute function public.log_change('id');

alter table public.expenses enable row level security;
drop policy if exists expenses_all on public.expenses;
create policy expenses_all on public.expenses for all to authenticated
  using (public.is_member()) with check (public.is_member());

do $$
begin
  begin alter publication supabase_realtime add table public.expenses;           exception when others then null; end;
  begin alter publication supabase_realtime add table public.expense_categories; exception when others then null; end;
end $$;

-- =====================================================================
--  المرحلة 3: العمال والرواتب
-- =====================================================================

-- ---------- العمال ----------
create table if not exists public.employees (
  id              bigint generated always as identity primary key,
  name            text not null check (length(trim(name)) between 1 and 60),
  role            text,
  start_date      date,
  end_date        date,                     -- تاريخ ترك العمل (فارغ = ما زال يعمل)
  monthly_net     numeric(10,2) not null default 0 check (monthly_net >= 0),     -- الراتب الصافي
  monthly_charges numeric(10,2) not null default 0 check (monthly_charges >= 0), -- الأعباء (URSSAF ...)
  note            text,
  created_by uuid references public.profiles, created_at timestamptz,
  updated_by uuid references public.profiles, updated_at timestamptz
);

-- ---------- راتب كل عامل في كل شهر ----------
-- يُنشأ تلقائياً من بيانات العامل عند فتح الشهر، ويمكن تعديله حسب ورقة الراتب (fiche de paie)
create table if not exists public.payroll_months (
  id          bigint generated always as identity primary key,
  employee_id bigint not null references public.employees on delete cascade,
  month       text not null check (month ~ '^\d{4}-\d{2}$'),
  net_due     numeric(10,2) not null default 0 check (net_due >= 0),
  charges     numeric(10,2) not null default 0 check (charges >= 0),
  note        text,
  created_by uuid references public.profiles, created_at timestamptz,
  updated_by uuid references public.profiles, updated_at timestamptz,
  unique (employee_id, month)
);

-- ---------- الدفعات والتسبيقات ----------
create table if not exists public.payroll_payments (
  id          bigint generated always as identity primary key,
  employee_id bigint not null references public.employees on delete cascade,
  month       text not null check (month ~ '^\d{4}-\d{2}$'),   -- عن أيّ شهر
  day         date not null,                                    -- يوم الدفع
  amount      numeric(10,2) not null check (amount > 0),
  kind        text not null default 'salary' check (kind in ('salary', 'advance')),
  payment     text not null default 'bank' check (payment in ('cash', 'bank')),
  note        text,
  created_by uuid references public.profiles, created_at timestamptz,
  updated_by uuid references public.profiles, updated_at timestamptz
);
create index if not exists payroll_payments_month_idx on public.payroll_payments (month);
create index if not exists payroll_payments_day_idx on public.payroll_payments (day);

do $$
declare tb text;
begin
  foreach tb in array array['employees', 'payroll_months', 'payroll_payments'] loop
    execute format('drop trigger if exists %I on public.%I', tb || '_stamp', tb);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.stamp_row()', tb || '_stamp', tb);
    execute format('drop trigger if exists %I on public.%I', tb || '_log', tb);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.log_change(''id'')', tb || '_log', tb);
    execute format('alter table public.%I enable row level security', tb);
    execute format('drop policy if exists %I on public.%I', tb || '_all', tb);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_member()) with check (public.is_member())', tb || '_all', tb);
    begin
      execute format('alter publication supabase_realtime add table public.%I', tb);
    exception when others then null;
    end;
  end loop;
end $$;

-- =====================================================================
--  المرحلة 4: الشريكان والصندوق
-- =====================================================================

-- ---------- سحوبات الشريكين ----------
create table if not exists public.partner_withdrawals (
  id          bigint generated always as identity primary key,
  partner_id  uuid not null references public.profiles on delete restrict,
  day         date not null,
  amount      numeric(10,2) not null check (amount > 0),
  payment     text not null default 'cash' check (payment in ('cash', 'bank')),
  note        text,
  created_by uuid references public.profiles, created_at timestamptz,
  updated_by uuid references public.profiles, updated_at timestamptz
);
create index if not exists partner_withdrawals_day_idx on public.partner_withdrawals (day);

-- ---------- حركات الصندوق (غير المبيعات والمصاريف والرواتب) ----------
--  deposit = إيداع نقود في البنك (تخرج من الصندوق)
--  in      = إدخال نقود للصندوق (من البنك مثلاً)
--  out     = إخراج نقود لسبب آخر
--  adjust  = تصحيح بعد عدّ الصندوق (موجب أو سالب)
create table if not exists public.cash_movements (
  id          bigint generated always as identity primary key,
  day         date not null,
  kind        text not null check (kind in ('deposit', 'in', 'out', 'adjust')),
  amount      numeric(10,2) not null check (amount <> 0 and (kind = 'adjust' or amount > 0)),
  note        text,
  created_by uuid references public.profiles, created_at timestamptz,
  updated_by uuid references public.profiles, updated_at timestamptz
);
create index if not exists cash_movements_day_idx on public.cash_movements (day);

do $$
declare tb text;
begin
  foreach tb in array array['partner_withdrawals', 'cash_movements'] loop
    execute format('drop trigger if exists %I on public.%I', tb || '_stamp', tb);
    execute format('create trigger %I before insert or update on public.%I for each row execute function public.stamp_row()', tb || '_stamp', tb);
    execute format('drop trigger if exists %I on public.%I', tb || '_log', tb);
    execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.log_change(''id'')', tb || '_log', tb);
    execute format('alter table public.%I enable row level security', tb);
    execute format('drop policy if exists %I on public.%I', tb || '_all', tb);
    execute format('create policy %I on public.%I for all to authenticated using (public.is_member()) with check (public.is_member())', tb || '_all', tb);
    begin
      execute format('alter publication supabase_realtime add table public.%I', tb);
    exception when others then null;
    end;
  end loop;
end $$;

-- =====================================================================
--  المرحلة 6: العمال باليوم أو بالأسبوع (جدول الحضور الأسبوعي)
-- =====================================================================
alter table public.employees add column if not exists pay_type text not null default 'month';
alter table public.employees add column if not exists day_rate numeric(10,2) not null default 0;
alter table public.employees add column if not exists weekend_rate numeric(10,2) not null default 0;
alter table public.employees add column if not exists week_rate numeric(10,2) not null default 0;
do $$
begin
  alter table public.employees add constraint employees_pay_type_chk check (pay_type in ('month', 'day', 'week'));
exception when duplicate_object then null;
end $$;
do $$
begin
  alter table public.employees add constraint employees_rates_chk check (day_rate >= 0 and weekend_rate >= 0 and week_rate >= 0);
exception when duplicate_object then null;
end $$;

-- ---------- أيام العمل: سطر لكل عامل في كل يوم اشتغل فيه (للعامل بالأسبوع: يوم الإثنين) ----------
create table if not exists public.work_days (
  id          bigint generated always as identity primary key,
  employee_id bigint not null references public.employees on delete cascade,
  day         date not null,
  amount      numeric(10,2) not null default 0 check (amount >= 0),   -- أجرة ذلك اليوم وقت التسجيل
  created_by uuid references public.profiles, created_at timestamptz,
  updated_by uuid references public.profiles, updated_at timestamptz,
  unique (employee_id, day)
);
create index if not exists work_days_day_idx on public.work_days (day);

do $$
declare tb text := 'work_days';
begin
  execute format('drop trigger if exists %I on public.%I', tb || '_stamp', tb);
  execute format('create trigger %I before insert or update on public.%I for each row execute function public.stamp_row()', tb || '_stamp', tb);
  execute format('drop trigger if exists %I on public.%I', tb || '_log', tb);
  execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.log_change(''id'')', tb || '_log', tb);
  execute format('alter table public.%I enable row level security', tb);
  execute format('drop policy if exists %I on public.%I', tb || '_all', tb);
  execute format('create policy %I on public.%I for all to authenticated using (public.is_member()) with check (public.is_member())', tb || '_all', tb);
  begin
    execute format('alter publication supabase_realtime add table public.%I', tb);
  exception when others then null;
  end;
end $$;

-- ---------- Phase 7: تحويل بنكي شهري + نقد يومي ----------
alter table public.employees add column if not exists bank_amount numeric(10,2) not null default 0;
alter table public.employees add column if not exists bank_days   integer       not null default 0;
alter table public.employees add column if not exists cash_daily  boolean       not null default false;
do $$ begin
  alter table public.employees add constraint employees_bank_chk check (bank_amount >= 0 and bank_days between 0 and 31);
exception when duplicate_object then null; end $$;

-- =====================================================================
--  المرحلة 8: الحساب البنكي (رصيد + حركات يدوية)
-- =====================================================================
create table if not exists public.bank_movements (
  id          bigint generated always as identity primary key,
  day         date not null,
  kind        text not null check (kind in ('in', 'out', 'adjust')),
  amount      numeric(10,2) not null check (amount <> 0 and (kind = 'adjust' or amount > 0)),
  note        text,
  created_by uuid references public.profiles, created_at timestamptz,
  updated_by uuid references public.profiles, updated_at timestamptz
);
create index if not exists bank_movements_day_idx on public.bank_movements (day);

do $$
declare tb text := 'bank_movements';
begin
  execute format('drop trigger if exists %I on public.%I', tb || '_stamp', tb);
  execute format('create trigger %I before insert or update on public.%I for each row execute function public.stamp_row()', tb || '_stamp', tb);
  execute format('drop trigger if exists %I on public.%I', tb || '_log', tb);
  execute format('create trigger %I after insert or update or delete on public.%I for each row execute function public.log_change(''id'')', tb || '_log', tb);
  execute format('alter table public.%I enable row level security', tb);
  execute format('drop policy if exists %I on public.%I', tb || '_all', tb);
  execute format('create policy %I on public.%I for all to authenticated using (public.is_member()) with check (public.is_member())', tb || '_all', tb);
  begin
    execute format('alter publication supabase_realtime add table public.%I', tb);
  exception when others then null;
  end;
end $$;
