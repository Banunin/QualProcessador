-- QualProcessador: regras de segurança do banco (Supabase).
--
-- COMO USAR: Supabase > SQL Editor > New query > cole este arquivo inteiro > Run.
-- Pode ser executado mais de uma vez. Se algo falhar, nada é alterado (transação única).
--
-- O QUE MUDA
--   * E-mails deixam de ser legíveis por visitantes e por outros usuários.
--   * Ninguém consegue se promover a administrador nem publicar com o nome de outra pessoa.
--   * Só o autor (ou um administrador) edita e apaga tópicos, respostas e comentários.
--   * Perfil privado passa a ser privado no banco, não só na tela.
--   * Limites de tamanho e de frequência contra spam.
--   * O login passa a ser só por e-mail (por nome de usuário exigiria expor o e-mail).
--
-- ATENÇÃO: todas as políticas atuais das tabelas usuarios, topicos e comentarios_produto são
-- substituídas pelas daqui, porque políticas antigas permissivas continuariam valendo em paralelo.

begin;

-- ------------------------------------------------------------------ verificações
do $$
declare repetidos text;
begin
  select string_agg(nome, ', ') into repetidos from (
    select lower(username) nome from public.usuarios group by 1 having count(*) > 1) d;
  if repetidos is not null then
    raise exception 'Há nomes de usuário repetidos (%). Renomeie um de cada em Table Editor > usuarios e rode de novo.', repetidos;
  end if;
  select string_agg(e, ', ') into repetidos from (
    select lower(email) e from public.usuarios group by 1 having count(*) > 1) d;
  if repetidos is not null then
    raise exception 'Há perfis repetidos para o mesmo e-mail (%). Apague o que sobra em Table Editor > usuarios e rode de novo.', repetidos;
  end if;
  if exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'topicos'
             and column_name in ('respostas', 'reacoes') and data_type not in ('json', 'jsonb')) then
    raise exception 'As colunas topicos.respostas e topicos.reacoes precisam ser json ou jsonb.';
  end if;
end $$;

create unique index if not exists usuarios_username_unico on public.usuarios (lower(username));
create unique index if not exists usuarios_email_unico on public.usuarios (lower(email));

alter table public.topicos add column if not exists criado_em timestamptz;
alter table public.topicos alter column criado_em set default now();
alter table public.comentarios_produto add column if not exists criado_em timestamptz;
alter table public.comentarios_produto alter column criado_em set default now();
create index if not exists comentarios_produto_post on public.comentarios_produto (id_post);

-- ------------------------------------------------------------------ quem está chamando
create or replace function public.meu_username() returns text
language sql stable security definer set search_path = '' as $$
  select u.username::text from public.usuarios u
  where auth.uid() is not null and lower(u.email) = lower(auth.jwt() ->> 'email') limit 1
$$;

create or replace function public.sou_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.usuarios u
    where auth.uid() is not null and lower(u.email) = lower(auth.jwt() ->> 'email') and u.role = 'admin')
$$;

create or replace function public.data_br() returns text
language sql stable set search_path = '' as $$
  select to_char(now() at time zone 'America/Sao_Paulo', 'DD/MM/YYYY, HH24:MI:SS')
$$;

create or replace function public.imagem_segura(p text) returns text
language sql immutable set search_path = '' as $$
  select case when length(p) <= 1000 and p ~ '^https://[^\s"''<>()\\]+$' then p else '' end
$$;

-- ------------------------------------------------------------------ criação do perfil no cadastro
create or replace function public.criar_perfil() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  base text := left(trim(coalesce(new.raw_user_meta_data ->> 'username', '')), 30);
  nome text;
  n int := 0;
begin
  if new.email is null or exists (select 1 from public.usuarios where lower(email) = lower(new.email)) then
    return new;
  end if;
  if base !~ '^[[:alnum:]][[:alnum:]_. -]{1,28}[[:alnum:]_]$' then
    base := 'usuario' || substr(md5(new.id::text), 1, 6);
  end if;
  nome := base;
  while exists (select 1 from public.usuarios where lower(username) = lower(nome)) loop
    n := n + 1;
    nome := left(base, 24) || '_' || substr(md5(new.id::text || n::text), 1, 5);
  end loop;
  insert into public.usuarios (email, username, role, bio, avatar, capa, status_msg, privado)
  values (new.email, nome, 'user', '', '', '', '', false);
  return new;
end $$;

drop trigger if exists qp_criar_perfil on auth.users;
create trigger qp_criar_perfil after insert on auth.users
  for each row execute function public.criar_perfil();

-- ------------------------------------------------------------------ remove políticas antigas
do $$
declare p record;
begin
  for p in select policyname, tablename from pg_policies
           where schemaname = 'public' and tablename in ('usuarios', 'topicos', 'comentarios_produto') loop
    execute format('drop policy %I on public.%I', p.policyname, p.tablename);
  end loop;
end $$;

alter table public.usuarios enable row level security;
alter table public.topicos enable row level security;
alter table public.comentarios_produto enable row level security;

-- ------------------------------------------------------------------ usuarios
-- A tabela só mostra a própria linha; perfis de outras pessoas saem por perfil_publico().
revoke all on public.usuarios from public, anon, authenticated;
grant select on public.usuarios to anon, authenticated; -- sem política, anon recebe zero linhas
grant update (bio, avatar, capa, status_msg, privado) on public.usuarios to authenticated;

create policy qp_ler_proprio on public.usuarios for select to authenticated
  using (lower(email) = lower((select auth.jwt()) ->> 'email') or (select public.sou_admin()));
create policy qp_editar_proprio on public.usuarios for update to authenticated
  using (lower(email) = lower((select auth.jwt()) ->> 'email'))
  with check (lower(email) = lower((select auth.jwt()) ->> 'email'));

create or replace function public.limpar_perfil() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.bio := left(coalesce(new.bio, ''), 300);
  new.status_msg := left(coalesce(new.status_msg, ''), 80);
  new.avatar := public.imagem_segura(new.avatar);
  new.capa := public.imagem_segura(new.capa);
  return new;
end $$;
drop trigger if exists qp_limpar_perfil on public.usuarios;
create trigger qp_limpar_perfil before update of bio, avatar, capa, status_msg on public.usuarios
  for each row execute function public.limpar_perfil();

create or replace function public.perfil_publico(p_username text)
returns table (username text, role text, bio text, avatar text, capa text, status_msg text, privado boolean)
language sql stable security definer set search_path = '' as $$
  select u.username::text, u.role::text,
         case when v.ver then u.bio::text else '' end,
         u.avatar::text,
         case when v.ver then u.capa::text else '' end,
         case when v.ver then u.status_msg::text else '' end,
         coalesce(u.privado::text, 'false') = 'true'
  from public.usuarios u
  cross join lateral (select coalesce(u.privado::text, 'false') <> 'true' or public.sou_admin()
                             or coalesce(lower(u.username) = lower(public.meu_username()), false) as ver) v
  where lower(u.username) = lower(p_username) limit 1
$$;

create or replace function public.usuario_disponivel(p_username text) returns boolean
language sql stable security definer set search_path = '' as $$
  select not exists (select 1 from public.usuarios u where lower(u.username) = lower(trim(p_username)))
$$;

-- ------------------------------------------------------------------ tópicos e comentários: autoria e limites
-- O autor, o cargo e a data vêm do banco; o que o navegador mandar nesses campos é descartado.
create or replace function public.preparar_topico() returns trigger
language plpgsql security definer set search_path = '' as $$
declare eu public.usuarios%rowtype;
begin
  if auth.uid() is null then return new; end if; -- painel do Supabase e service_role
  if tg_op = 'UPDATE' then
    if new.titulo is distinct from old.titulo or new.conteudo is distinct from old.conteudo then new.editado := true; end if;
  else
    select * into eu from public.usuarios u where lower(u.email) = lower(auth.jwt() ->> 'email') limit 1;
    if not found then raise exception 'Perfil não encontrado para esta conta.'; end if;
    if (select count(*) from public.topicos t where lower(t.autor) = lower(eu.username)
        and t.criado_em > now() - interval '10 minutes') >= 3 then
      raise exception 'Muitos tópicos em pouco tempo. Espere alguns minutos.';
    end if;
    new.autor := eu.username;
    new.autor_avatar := public.imagem_segura(eu.avatar);
    new.autor_role := coalesce(eu.role, 'user');
    new.autor_bio := left(coalesce(eu.bio, ''), 300);
    new.respostas := '[]';
    new.reacoes := '{"like":[],"smile":[],"neutral":[],"dislike":[],"angry":[]}';
    new.editado := false;
    new.data := public.data_br();
    new.criado_em := now();
  end if;
  new.titulo := trim(new.titulo);
  new.conteudo := trim(new.conteudo);
  if coalesce(length(new.titulo), 0) not between 1 and 150 then raise exception 'O título precisa ter de 1 a 150 caracteres.'; end if;
  if coalesce(length(new.conteudo), 0) not between 1 and 10000 then raise exception 'O texto precisa ter de 1 a 10000 caracteres.'; end if;
  return new;
end $$;
drop trigger if exists qp_preparar_topico on public.topicos;
create trigger qp_preparar_topico before insert or update of titulo, conteudo on public.topicos
  for each row execute function public.preparar_topico();

create or replace function public.preparar_comentario() returns trigger
language plpgsql security definer set search_path = '' as $$
declare eu public.usuarios%rowtype;
begin
  if auth.uid() is null then return new; end if;
  if tg_op = 'UPDATE' then
    new.editado := true;
  else
    select * into eu from public.usuarios u where lower(u.email) = lower(auth.jwt() ->> 'email') limit 1;
    if not found then raise exception 'Perfil não encontrado para esta conta.'; end if;
    if (select count(*) from public.comentarios_produto c where lower(c.autor) = lower(eu.username)
        and c.criado_em > now() - interval '5 minutes') >= 8 then
      raise exception 'Muitos comentários em pouco tempo. Espere alguns minutos.';
    end if;
    if coalesce(length(new.id_post), 0) not between 1 and 120 then raise exception 'Página inválida.'; end if;
    new.autor := eu.username;
    new.autor_avatar := public.imagem_segura(eu.avatar);
    new.autor_role := coalesce(eu.role, 'user');
    new.editado := false;
    new.data := left(public.data_br(), 17);
    new.criado_em := now();
  end if;
  new.conteudo := trim(new.conteudo);
  if coalesce(length(new.conteudo), 0) not between 1 and 3000 then raise exception 'O comentário precisa ter de 1 a 3000 caracteres.'; end if;
  return new;
end $$;
drop trigger if exists qp_preparar_comentario on public.comentarios_produto;
create trigger qp_preparar_comentario before insert or update of conteudo on public.comentarios_produto
  for each row execute function public.preparar_comentario();

revoke all on public.topicos, public.comentarios_produto from public, anon, authenticated;
grant select on public.topicos, public.comentarios_produto to anon, authenticated;
grant insert, delete on public.topicos, public.comentarios_produto to authenticated;
grant update (titulo, conteudo, editado) on public.topicos to authenticated;
grant update (conteudo, editado) on public.comentarios_produto to authenticated;

create policy qp_ler on public.topicos for select to anon, authenticated using (true);
create policy qp_criar on public.topicos for insert to authenticated with check (lower(autor) = lower((select public.meu_username())));
create policy qp_editar on public.topicos for update to authenticated
  using (lower(autor) = lower((select public.meu_username())) or (select public.sou_admin()));
create policy qp_apagar on public.topicos for delete to authenticated
  using (lower(autor) = lower((select public.meu_username())) or (select public.sou_admin()));

create policy qp_ler on public.comentarios_produto for select to anon, authenticated using (true);
create policy qp_criar on public.comentarios_produto for insert to authenticated with check (lower(autor) = lower((select public.meu_username())));
create policy qp_editar on public.comentarios_produto for update to authenticated
  using (lower(autor) = lower((select public.meu_username())) or (select public.sou_admin()));
create policy qp_apagar on public.comentarios_produto for delete to authenticated
  using (lower(autor) = lower((select public.meu_username())) or (select public.sou_admin()));

-- Se o id dos comentários vier de uma sequência, quem comenta precisa poder usá-la.
do $$
declare seq text := pg_get_serial_sequence('public.comentarios_produto', 'id');
begin
  if seq is not null then execute format('grant usage on sequence %s to authenticated', seq); end if;
end $$;

-- ------------------------------------------------------------------ respostas e reações do fórum
-- Ficam dentro do tópico (JSON), então mexer nelas exige estas funções. A linha é travada
-- durante a alteração: duas respostas ao mesmo tempo não apagam mais uma à outra.
create or replace function public.forum_responder(p_topico bigint, p_parent bigint, p_conteudo text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  eu public.usuarios%rowtype;
  lista jsonb;
  novo_id bigint := floor(extract(epoch from clock_timestamp()) * 1000);
  texto text := trim(coalesce(p_conteudo, ''));
begin
  select * into eu from public.usuarios u where auth.uid() is not null and lower(u.email) = lower(auth.jwt() ->> 'email') limit 1;
  if not found then raise exception 'Entre na sua conta para responder.'; end if;
  if length(texto) not between 1 and 3000 then raise exception 'A resposta precisa ter de 1 a 3000 caracteres.'; end if;
  select coalesce(t.respostas::jsonb, '[]') into lista from public.topicos t where t.id = p_topico for update;
  if not found then raise exception 'Tópico não encontrado.'; end if;
  if jsonb_typeof(lista) <> 'array' then lista := '[]'; end if;
  if jsonb_array_length(lista) >= 1000 then raise exception 'Este tópico atingiu o limite de respostas.'; end if;
  if exists (select 1 from jsonb_array_elements(lista) r where lower(r ->> 'autor') = lower(eu.username)
             and (r ->> 'id') ~ '^\d{1,15}$' and (r ->> 'id')::bigint > novo_id - 5000) then
    raise exception 'Espere alguns segundos antes de responder de novo.';
  end if;
  if p_parent is not null and not exists (select 1 from jsonb_array_elements(lista) r where r ->> 'id' = p_parent::text) then
    raise exception 'A mensagem que você está respondendo não existe mais.';
  end if;
  while exists (select 1 from jsonb_array_elements(lista) r where r ->> 'id' = novo_id::text) loop novo_id := novo_id + 1; end loop;
  lista := lista || jsonb_build_array(jsonb_build_object(
    'id', novo_id, 'parent_id', p_parent, 'autor', eu.username,
    'autor_avatar', public.imagem_segura(eu.avatar), 'autor_role', coalesce(eu.role, 'user'),
    'autor_bio', left(coalesce(eu.bio, ''), 300), 'data', public.data_br(), 'conteudo', texto, 'editado', false,
    'reacoes', '{"like":[],"smile":[],"neutral":[],"dislike":[],"angry":[]}'::jsonb));
  update public.topicos set respostas = lista where id = p_topico;
end $$;

-- p_conteudo nulo apaga a resposta (e as respostas a ela).
create or replace function public.forum_alterar_resposta(p_topico bigint, p_resposta bigint, p_conteudo text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  eu text := public.meu_username();
  lista jsonb;
  autor_resposta text;
  texto text := trim(p_conteudo);
begin
  if eu is null then raise exception 'Entre na sua conta.'; end if;
  select coalesce(t.respostas::jsonb, '[]') into lista from public.topicos t where t.id = p_topico for update;
  if not found or jsonb_typeof(lista) <> 'array' then raise exception 'Tópico não encontrado.'; end if;
  select r ->> 'autor' into autor_resposta from jsonb_array_elements(lista) r where r ->> 'id' = p_resposta::text limit 1;
  if not found then raise exception 'Resposta não encontrada.'; end if;
  if lower(coalesce(autor_resposta, '')) <> lower(eu) and not public.sou_admin() then
    raise exception 'Só o autor pode alterar esta resposta.' using errcode = '42501';
  end if;
  if p_conteudo is null then
    select coalesce(jsonb_agg(r order by n), '[]') into lista from jsonb_array_elements(lista) with ordinality x(r, n)
    where r ->> 'id' is distinct from p_resposta::text and r ->> 'parent_id' is distinct from p_resposta::text;
  else
    if length(texto) not between 1 and 3000 then raise exception 'A resposta precisa ter de 1 a 3000 caracteres.'; end if;
    select jsonb_agg(case when r ->> 'id' = p_resposta::text then r || jsonb_build_object('conteudo', texto, 'editado', true) else r end order by n)
      into lista from jsonb_array_elements(lista) with ordinality x(r, n);
  end if;
  update public.topicos set respostas = lista where id = p_topico;
end $$;

create or replace function public.forum_editar_resposta(p_topico bigint, p_resposta bigint, p_conteudo text) returns void
language sql security definer set search_path = '' as $$
  select public.forum_alterar_resposta(p_topico, p_resposta, coalesce(p_conteudo, ''))
$$;

create or replace function public.forum_apagar_resposta(p_topico bigint, p_resposta bigint) returns void
language sql security definer set search_path = '' as $$
  select public.forum_alterar_resposta(p_topico, p_resposta, null)
$$;

-- Marca, troca ou desmarca a reação de um usuário.
create or replace function public.alternar_reacao(p_reacoes jsonb, p_usuario text, p_tipo text) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_object_agg(k, case
      when k = p_tipo and not (atual ? p_usuario) then atual || to_jsonb(p_usuario)
      else atual - p_usuario end)
  from (select k, case when jsonb_typeof(p_reacoes -> k) = 'array' then p_reacoes -> k else '[]'::jsonb end as atual
        from unnest(array['like', 'smile', 'neutral', 'dislike', 'angry']) k) x
$$;

create or replace function public.forum_reagir(p_topico bigint, p_resposta bigint, p_tipo text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  eu text := public.meu_username();
  t record;
  lista jsonb;
begin
  if eu is null then raise exception 'Entre na sua conta para reagir.'; end if;
  if p_tipo is null or p_tipo not in ('like', 'smile', 'neutral', 'dislike', 'angry') then raise exception 'Reação inválida.'; end if;
  select x.respostas::jsonb as respostas, x.reacoes::jsonb as reacoes into t from public.topicos x where x.id = p_topico for update;
  if not found then raise exception 'Tópico não encontrado.'; end if;
  if p_resposta is null then
    lista := public.alternar_reacao(t.reacoes, eu, p_tipo);
    update public.topicos set reacoes = lista where id = p_topico;
  else
    if jsonb_typeof(t.respostas) is distinct from 'array' then raise exception 'Resposta não encontrada.'; end if;
    select jsonb_agg(case when r ->> 'id' = p_resposta::text
        then r || jsonb_build_object('reacoes', public.alternar_reacao(r -> 'reacoes', eu, p_tipo)) else r end order by n)
      into lista from jsonb_array_elements(t.respostas) with ordinality x(r, n);
    update public.topicos set respostas = coalesce(lista, '[]') where id = p_topico;
  end if;
end $$;

-- ------------------------------------------------------------------ quem pode chamar cada função
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as assinatura, p.proname from pg_proc p
           where p.pronamespace = 'public'::regnamespace and p.proname in (
             'meu_username', 'sou_admin', 'data_br', 'imagem_segura', 'criar_perfil', 'limpar_perfil', 'perfil_publico',
             'usuario_disponivel', 'preparar_topico', 'preparar_comentario', 'forum_responder', 'forum_alterar_resposta',
             'forum_editar_resposta', 'forum_apagar_resposta', 'alternar_reacao', 'forum_reagir') loop
    execute format('revoke all on function %s from public, anon, authenticated', f.assinatura);
    if f.proname in ('perfil_publico', 'usuario_disponivel') then
      execute format('grant execute on function %s to anon, authenticated', f.assinatura);
    elsif f.proname in ('meu_username', 'sou_admin', 'imagem_segura', 'forum_responder', 'forum_editar_resposta', 'forum_apagar_resposta', 'forum_reagir') then
      execute format('grant execute on function %s to authenticated', f.assinatura);
    end if;
  end loop;
end $$;

-- ------------------------------------------------------------------ imagens de perfil (Storage)
-- Cada pessoa só envia e apaga dentro da própria pasta, só WebP e até 2 MB.
do $$
declare p record;
begin
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('profile-images', 'profile-images', true, 2097152, array['image/webp'])
  on conflict (id) do update set public = true, file_size_limit = 2097152, allowed_mime_types = array['image/webp'];
  for p in select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects'
           and coalesce(qual, '') || coalesce(with_check, '') like '%profile-images%' loop
    execute format('drop policy %I on storage.objects', p.policyname);
  end loop;
  create policy qp_imagem_ler on storage.objects for select to authenticated
    using (bucket_id = 'profile-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
  create policy qp_imagem_enviar on storage.objects for insert to authenticated
    with check (bucket_id = 'profile-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
  create policy qp_imagem_apagar on storage.objects for delete to authenticated
    using (bucket_id = 'profile-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
exception when insufficient_privilege then
  raise warning 'Sem permissão para configurar o Storage por SQL. Configure as políticas do bucket profile-images em Storage > Policies.';
end $$;

notify pgrst, 'reload schema';
commit;

-- Conferência: deve listar 10 políticas qp_* e rowsecurity = true nas três tabelas.
select tablename, policyname, cmd from pg_policies
where schemaname = 'public' and tablename in ('usuarios', 'topicos', 'comentarios_produto') order by 1, 2;
