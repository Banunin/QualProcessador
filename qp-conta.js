/* Conta e segurança compartilhadas por forum.html, detalhes.html e ler-artigo.html.
 * - A chave abaixo é a "anon key" do Supabase: é pública por definição. Quem protege os
 *   dados são as regras do banco (supabase/seguranca.sql), nunca este arquivo.
 * - O cliente do Supabase só é baixado quando alguém chama QPConta.pronto().
 * - Funciona antes e depois de supabase/seguranca.sql ser aplicado no projeto. */
(function () {
    'use strict';

    const SUPABASE_URL = 'https://sterozqxsblanvjyzjmi.supabase.co';
    const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN0ZXJvenF4c2JsYW52anl6am1pIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM3OTc3OTAsImV4cCI6MjA5OTM3Mzc5MH0.IBx9tIoVF-RepV_IKjgRFwuQVE0CbEMRo9fLUN066WM';
    const BIBLIOTECA = '/vendor/supabase-2.121.0.js';
    // Nunca incluir "email": o endereço de um usuário não é da conta dos outros.
    const COLUNAS_PERFIL = 'username,role,bio,avatar,capa,status_msg,privado';
    const LIMITES = { titulo: 150, topico: 10000, comentario: 3000 };

    let cliente = null;
    let carregando = null;

    function pronto() {
        if (cliente) return Promise.resolve(cliente);
        if (!carregando) {
            carregando = new Promise((resolve, reject) => {
                const script = document.createElement('script');
                script.src = BIBLIOTECA;
                script.onload = () => {
                    cliente = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
                    resolve(cliente);
                };
                script.onerror = () => { carregando = null; reject(new Error('Não foi possível carregar o sistema de contas.')); };
                document.head.appendChild(script);
            });
        }
        return carregando;
    }

    // Espera a página terminar de aparecer antes de baixar o cliente.
    function quandoOcioso() {
        return new Promise((resolve, reject) => {
            const iniciar = () => pronto().then(resolve, reject);
            const agendar = () => ('requestIdleCallback' in window)
                ? requestIdleCallback(iniciar, { timeout: 2500 }) : setTimeout(iniciar, 300);
            if (document.readyState === 'complete') agendar();
            else window.addEventListener('load', agendar, { once: true });
        });
    }

    function esc(valor) {
        return String(valor === null || valor === undefined ? '' : valor)
            .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;').replace(/'/g, '&#039;');
    }

    // Só https, já codificada para uso em src="" e em url('') do CSS. Qualquer outra coisa vira ''.
    function imagem(valor) {
        try {
            const url = new URL(String(valor || '').trim());
            if (url.protocol === 'http:') url.protocol = 'https:';
            if (url.protocol !== 'https:') return '';
            return url.href.replace(/["'()<>\\\s]/g, c => '%' + c.charCodeAt(0).toString(16).padStart(2, '0'));
        } catch (_) { return ''; }
    }

    // Ids entram em atributos onclick: só número inteiro passa.
    function id(valor) {
        const n = Number(valor);
        return Number.isSafeInteger(n) ? n : 0;
    }

    function funcaoAusente(erro) { return Boolean(erro) && (erro.code === 'PGRST202' || erro.code === '42883'); }

    // Chama a função segura do banco; enquanto o SQL não foi aplicado, usa o caminho antigo.
    async function rpc(nome, argumentos, legado) {
        const db = await pronto();
        const resposta = await db.rpc(nome, argumentos);
        return funcaoAusente(resposta.error) ? legado(db) : resposta;
    }

    async function perfilDaSessao(usuario) {
        if (!usuario) return null;
        const db = await pronto();
        const { data } = await db.from('usuarios').select(COLUNAS_PERFIL).eq('email', usuario.email).maybeSingle();
        if (data) return data;
        const meta = usuario.user_metadata || {};
        return {
            username: String(meta.username || String(usuario.email || 'usuario').split('@')[0]),
            role: 'user', // user_metadata é editável pelo próprio usuário: nunca decide permissão.
            bio: meta.bio || '', avatar: meta.avatar || '', capa: meta.capa || '',
            status_msg: meta.status_msg || '', privado: meta.privado === true
        };
    }

    async function perfilPublico(nome) {
        const { data } = await rpc('perfil_publico', { p_username: nome },
            db => db.from('usuarios').select(COLUNAS_PERFIL).eq('username', nome).maybeSingle());
        return (Array.isArray(data) ? data[0] : data) || null;
    }

    async function entrar(login, senha) {
        const db = await pronto();
        let email = login;
        if (!login.includes('@')) {
            const { data } = await db.from('usuarios').select('email').eq('username', login).maybeSingle();
            if (!data || !data.email) return 'Use o e-mail da conta para entrar.';
            email = data.email;
        }
        const { error } = await db.auth.signInWithPassword({ email, password: senha });
        if (!error) return '';
        if (error.code === 'email_not_confirmed') return 'Confirme o seu e-mail antes de entrar.';
        if (error.status === 429) return 'Muitas tentativas. Espere alguns minutos.';
        return 'E-mail, usuário ou senha incorretos.';
    }

    async function cadastrar(username, email, senha) {
        if (!/^[\p{L}\p{N}][\p{L}\p{N}_. -]{1,28}[\p{L}\p{N}_]$/u.test(username)) {
            return { erro: 'O nome de usuário precisa ter de 3 a 30 letras, números, ponto, hífen ou sublinhado.' };
        }
        if (senha.length < 8) return { erro: 'Use uma senha com pelo menos 8 caracteres.' };
        const db = await pronto();
        const livre = await rpc('usuario_disponivel', { p_username: username }, async () => {
            const { data } = await db.from('usuarios').select('username').eq('username', username).maybeSingle();
            return { data: !data };
        });
        if (livre.data === false) return { erro: 'Este nome de usuário já está em uso.' };
        const { data, error } = await db.auth.signUp({ email, password: senha, options: { data: { username } } });
        if (error) return { erro: error.status === 429 ? 'Muitas tentativas. Espere alguns minutos.' : 'Não foi possível criar a conta: ' + error.message };
        // Depois do SQL, quem cria o perfil é o banco e este insert é recusado sem efeito.
        // E-mail repetido devolve um usuário sem identidades: não pode ganhar um segundo perfil.
        const jaExiste = data && data.user && Array.isArray(data.user.identities) && !data.user.identities.length;
        if (data && data.user && !jaExiste) {
            await db.from('usuarios').insert([{ email, username, role: 'user', bio: '', avatar: '', capa: '', status_msg: '', privado: false }]);
        }
        return { erro: '', confirmarEmail: !(data && data.session) };
    }

    window.QPConta = { pronto, quandoOcioso, esc, imagem, id, rpc, perfilDaSessao, perfilPublico, entrar, cadastrar, LIMITES };
})();
