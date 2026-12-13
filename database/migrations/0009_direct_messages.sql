-- Direct messages (DMs): short one-to-one chat between members of the same organization.
-- Messages are never emailed and create no notifications; they appear live in the app.
-- Only the two people in a conversation can read it, admins included.

create table conversations (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references organizations(id) on delete cascade,
  user_a           uuid not null references users(id) on delete cascade, -- always the smaller id
  user_b           uuid not null references users(id) on delete cascade,
  a_read_at        timestamptz not null default now(),                   -- read up to (per person)
  b_read_at        timestamptz not null default now(),
  last_message_at  timestamptz,
  created_at       timestamptz not null default now(),
  constraint conversations_pair_ordered check (user_a < user_b),
  constraint conversations_pair_uq unique (organization_id, user_a, user_b)
);
create index conversations_user_a_idx on conversations (user_a, last_message_at desc);
create index conversations_user_b_idx on conversations (user_b, last_message_at desc);

create table messages (
  id               uuid primary key default gen_random_uuid(),
  conversation_id  uuid not null references conversations(id) on delete cascade,
  sender_id        uuid not null references users(id) on delete cascade,
  body             text not null check (char_length(btrim(body)) between 1 and 2000),
  created_at       timestamptz not null default clock_timestamp()
);
create index messages_conversation_idx on messages (conversation_id, created_at desc);
