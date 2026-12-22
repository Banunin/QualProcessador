/* Editor de artigos. Não guarda senha nem token: quem publica é a sua própria conta do GitHub. */
(function () {
    'use strict';

    const $ = id => document.getElementById(id);
    const RASCUNHO = 'qp-rascunho-artigo';
    const ENVIO_FOTOS = 'https://github.com/Banunin/QualProcessador/upload/main/img';
    // Mesmos começos reservados em sincronizar_rotas_artigos.py.
    const RESERVADOS = ['api', 'cpu', 'forum', 'comparar', 'ferramentas', 'upscendra', 'winformatkit', 'apoiar', 'analises', 'comunidade', 'painel-postar', 'ler-artigo', 'artigo', 'img', 'vendor'];
    const PERMITIDAS = { P: [], H2: [], H3: [], STRONG: [], EM: [], UL: [], OL: [], LI: [], BR: [], BLOCKQUOTE: [], FIGURE: [], FIGCAPTION: [], A: ['href'], IMG: ['src', 'alt'], DIV: ['class'], TABLE: ['class'], THEAD: [], TBODY: [], TR: [], TH: [], TD: [] };
    const editor = $('editor');
    const previas = new Map(); // /img/foto.webp -> blob: (a foto ainda não está no site)
    let artigos = null;
    let fotos = new Set();
    let enderecoManual = false;
    let resultado = '';
    let destinoFoto = '';
    let selecao = null;

    const slug = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80).replace(/-$/, '');
    const esc = t => String(t || '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
    const enderecoSeguro = (u, img) => (img ? /^(https:\/\/|\/(?!\/))/i : /^(https?:\/\/|mailto:|\/(?!\/)|#)/i).test(u);

    function limpar(html) {
        const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
        (function descer(pai) {
            [...pai.childNodes].forEach(no => {
                if (no.nodeType === 3) return;
                if (no.nodeType !== 1 || /^(SCRIPT|STYLE|IFRAME|OBJECT|TEMPLATE|SVG|MATH|NOSCRIPT|TITLE|META|LINK)$/i.test(no.tagName)) { no.remove(); return; }
                descer(no);
                const novoNome = { B: 'STRONG', I: 'EM', H1: 'H2', H4: 'H3', H5: 'H3', H6: 'H3' }[no.tagName] || no.tagName;
                const classe = no.getAttribute('class') || '';
                const aviso = novoNome === 'DIV' && /\balert-box\b/.test(classe);
                let nome = novoNome;
                if (nome === 'DIV' && !aviso) nome = no.querySelector('p,h2,h3,ul,ol,div,table,figure,blockquote') ? '' : 'P';
                // O Google Docs embrulha tudo em <b style="font-weight:normal">.
                if (nome === 'STRONG' && no.style.fontWeight === 'normal') nome = '';
                if (!nome || !PERMITIDAS[nome]) { no.replaceWith(...no.childNodes); return; }
                const novo = doc.createElement(nome);
                if (nome === 'IMG') {
                    const src = no.dataset.final || no.getAttribute('src') || '';
                    if (!enderecoSeguro(src, true)) { no.remove(); return; }
                    novo.setAttribute('src', src);
                    novo.setAttribute('alt', no.getAttribute('alt') || '');
                } else if (nome === 'A') {
                    const href = (no.getAttribute('href') || '').trim();
                    if (!enderecoSeguro(href)) { no.replaceWith(...no.childNodes); return; }
                    novo.setAttribute('href', href);
                    if (/^https?:/i.test(href)) { novo.setAttribute('target', '_blank'); novo.setAttribute('rel', 'noopener'); }
                } else if (aviso) novo.className = 'alert-box';
                else if (nome === 'TABLE') novo.className = 'article-table';
                novo.append(...no.childNodes);
                no.replaceWith(novo);
            });
        })(doc.body);
        // Texto solto vira parágrafo; blocos vazios somem.
        let aberto = null;
        [...doc.body.childNodes].forEach(no => {
            const solto = no.nodeType === 3 || /^(STRONG|EM|A|BR)$/.test(no.tagName);
            if (!solto) { aberto = null; return; }
            if (!aberto) {
                if (!no.textContent.trim()) { no.remove(); return; }
                aberto = doc.createElement('p');
                no.before(aberto);
            }
            aberto.append(no);
        });
        doc.body.querySelectorAll('p,h2,h3,blockquote,li').forEach(no => { if (!no.textContent.trim() && !no.querySelector('img')) no.remove(); });
        return doc.body.innerHTML.replace(/&nbsp;/g, ' ').trim();
    }

    const emHtml = () => !$('html').hidden;
    const texto = () => limpar(emHtml() ? $('html').value : editor.innerHTML);

    function mostrarTexto(html) {
        editor.innerHTML = limpar(html);
        editor.querySelectorAll('img').forEach(img => {
            const src = img.getAttribute('src');
            if (previas.has(src)) { img.dataset.final = src; img.src = previas.get(src); }
        });
    }

    function caminho() {
        return $('endereco').value.trim().replace(/^https?:\/\/[^/]+/i, '').replace(/^\/+|\/+$/g, '');
    }

    function dados() {
        return { id: $('qual').value, titulo: $('titulo').value.replace(/\s+/g, ' ').trim(), categoria: $('categoria').value.trim(), autor: $('autor').value.trim(), descricao: $('descricao').value.replace(/\s+/g, ' ').trim(), endereco: caminho(), capa: $('capa').value.trim(), capaAlt: $('capa-alt').value.trim(), texto: texto(), enderecoManual, fotos: [...fotos] };
    }

    function preencher(d) {
        $('qual').value = d.id || '';
        $('titulo').value = d.titulo || '';
        $('categoria').value = d.categoria || 'Guia de Hardware';
        $('autor').value = d.autor || 'Equipe QualProcessador';
        $('descricao').value = d.descricao || '';
        $('endereco').value = d.endereco || '';
        $('capa').value = d.capa || '';
        $('capa-alt').value = d.capaAlt || '';
        enderecoManual = Boolean(d.enderecoManual);
        fotos = new Set(d.fotos || []);
        mostrarTexto(d.texto);
        $('html').value = editor.innerHTML;
        $('erros').hidden = true;
        atualizar();
    }

    function atualizar() {
        const t = $('titulo');
        t.style.height = 'auto';
        t.style.height = t.scrollHeight + 'px';
        if (!enderecoManual) $('endereco').value = t.value.trim() ? 'guias/' + slug(t.value) : '';
        $('endereco-final').textContent = caminho() ? 'qualprocessador.vercel.app/' + caminho() : 'Preenchido a partir do título.';
        const n = $('descricao').value.length;
        $('conta-descricao').textContent = n + ' caracteres. O Google costuma mostrar até 160.';
        const capa = $('capa').value.trim();
        const img = $('capa-previa');
        const src = previas.get(capa) || (enderecoSeguro(capa, true) ? capa : '');
        img.hidden = !src;
        if (src && img.getAttribute('src') !== src) img.src = src;
    }

    let relogio;
    function mudou() {
        atualizar();
        clearTimeout(relogio);
        relogio = setTimeout(() => {
            try { localStorage.setItem(RASCUNHO, JSON.stringify(dados())); $('salvo').textContent = 'Rascunho salvo neste aparelho'; }
            catch (_) { $('salvo').textContent = 'Não foi possível salvar o rascunho'; }
        }, 500);
    }

    function abrirArtigo(id) {
        const a = artigos && artigos[id];
        if (!a) { preencher({}); return; }
        preencher({ id, titulo: a.titulo, categoria: a.categoria, autor: a.autor, descricao: a.descricao, endereco: a.urlPath || a.urlLimpa, capa: a.imagemCapa, capaAlt: a.imagemCapaAlt, texto: a.texto, enderecoManual: true });
    }

    function validar(d) {
        const e = [];
        if (!artigos) e.push('Não consegui carregar os artigos atuais. Recarregue a página antes de publicar.');
        if (d.titulo.length < 8) e.push('Escreva um título.');
        if (d.descricao.length < 30) e.push('Escreva um resumo de pelo menos 30 caracteres.');
        if (d.texto.replace(/<[^>]+>/g, '').trim().length < 100) e.push('O texto está muito curto.');
        if (d.capa && !enderecoSeguro(d.capa, true)) e.push('O endereço da capa precisa começar com https:// ou /img/.');
        if (!/^[A-Za-z0-9._~-]+(\/[A-Za-z0-9._~-]+)*$/.test(d.endereco)) e.push('O endereço da página só pode ter letras sem acento, números, hífens e barras.');
        else if (RESERVADOS.some(r => d.endereco.toLowerCase().startsWith(r))) e.push('Esse endereço começa com um nome já usado pelo site. Use, por exemplo, guias/' + (slug(d.titulo) || 'meu-artigo') + '.');
        else if (artigos && Object.entries(artigos).some(([id, a]) => id !== d.id && String(a.urlLimpa || '').replace(/^\/|\/$/g, '').toLowerCase() === d.endereco.toLowerCase())) e.push('Já existe outro artigo com esse endereço.');
        return e;
    }

    const hoje = () => new Date().toLocaleDateString('sv-SE');

    function montar(d) {
        const id = d.id || String(Math.max(100, ...Object.keys(artigos).map(Number).filter(Number.isFinite)) + 1);
        const antigo = artigos[id] || {};
        const palavras = d.texto.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
        const artigo = Object.assign({}, antigo, {
            id, titulo: d.titulo, urlPath: d.endereco, urlLimpa: '/' + d.endereco, linkLeitura: '/ler-artigo.html?id=' + id,
            descricao: d.descricao, categoria: d.categoria || 'Hardware', autor: d.autor || 'Equipe QualProcessador',
            tempoLeitura: Math.max(1, Math.round(palavras / 200)) + ' min',
            imagemCapa: d.capa, imagemCapaAlt: d.capaAlt, imagemCapaLegenda: antigo.imagemCapa === d.capa ? antigo.imagemCapaLegenda || '' : '', texto: d.texto
        });
        if (d.id) artigo.dataModificacao = hoje(); else artigo.dataPublicacao = hoje();
        return JSON.stringify(Object.assign({}, artigos, { [id]: artigo }), null, 2) + '\n';
    }

    async function copiar() {
        try { await navigator.clipboard.writeText(resultado); $('copiar').textContent = 'Copiado'; }
        catch (_) { $('copiar').textContent = 'Não foi possível copiar. Use "Baixar artigos.json"'; }
        setTimeout(() => { $('copiar').textContent = 'Copiar conteúdo de novo'; }, 2500);
    }

    async function publicar() {
        const d = dados();
        const erros = validar(d);
        $('erros').replaceChildren(...erros.map(t => { const li = document.createElement('li'); li.textContent = t; return li; }));
        $('erros').hidden = !erros.length;
        if (erros.length) { $('erros').scrollIntoView({ block: 'center' }); return; }
        resultado = montar(d);
        const usadas = [...fotos].filter(f => d.capa === f || d.texto.includes('"' + f + '"'));
        const passos = [];
        if (usadas.length) passos.push('Envie as fotos que foram baixadas (<strong>' + usadas.map(f => esc(f.slice(5))).join(', ') + '</strong>) em <a target="_blank" rel="noopener" href="' + ENVIO_FOTOS + '">pasta img do GitHub</a> e confirme em <strong>Commit changes</strong>.');
        passos.push('Abra o arquivo pelo botão abaixo. O conteúdo novo já foi copiado.', 'Clique no texto, selecione tudo (<strong>Ctrl+A</strong>) e cole por cima (<strong>Ctrl+V</strong>).', 'Clique em <strong>Commit changes</strong>. O artigo entra no site em alguns minutos.', 'Espere ele aparecer no site antes de publicar outro. Se não, o segundo apaga o primeiro.');
        $('passos').innerHTML = passos.map(p => '<li>' + p + '</li>').join('');
        $('janela').showModal();
        copiar();
    }

    function baixarArquivo(blob, nome) {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = nome;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }

    // --- Edição ---
    function guardarSelecao() {
        const s = getSelection();
        if (s.rangeCount && editor.contains(s.anchorNode)) selecao = s.getRangeAt(0).cloneRange();
    }
    function voltarSelecao() {
        editor.focus();
        const s = getSelection();
        s.removeAllRanges();
        if (selecao && editor.contains(selecao.startContainer)) s.addRange(selecao);
        else { const r = document.createRange(); r.selectNodeContents(editor); r.collapse(false); s.addRange(r); }
    }
    // Fotos, tabelas e avisos entram depois do bloco atual, nunca dentro de um parágrafo.
    function inserirBloco(html) {
        const molde = document.createElement('template');
        molde.innerHTML = html + '<p><br></p>';
        const ultimo = molde.content.lastChild;
        let bloco = selecao && editor.contains(selecao.startContainer) ? selecao.startContainer : null;
        while (bloco && bloco.parentNode !== editor) bloco = bloco.parentNode === null || bloco === editor ? null : bloco.parentNode;
        if (bloco) bloco.after(molde.content); else editor.append(molde.content);
        selecao = document.createRange();
        selecao.setStart(ultimo, 0);
        voltarSelecao();
        mudou();
    }

    async function usarFoto(arquivo) {
        const url = URL.createObjectURL(arquivo);
        try {
            const img = new Image();
            img.src = url;
            await img.decode();
            const escala = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
            const tela = document.createElement('canvas');
            tela.width = Math.round(img.naturalWidth * escala);
            tela.height = Math.round(img.naturalHeight * escala);
            tela.getContext('2d').drawImage(img, 0, 0, tela.width, tela.height);
            const blob = await new Promise(ok => tela.toBlob(ok, 'image/webp', 0.82));
            // O Safari não gera WebP e devolve PNG: a extensão acompanha o que saiu.
            const extensao = blob.type === 'image/webp' ? '.webp' : '.png';
            const nome = (slug(arquivo.name.replace(/\.[^.]+$/, '')).slice(0, 40) || 'foto') + '-' + Date.now().toString(36) + extensao;
            const final = '/img/' + nome;
            previas.set(final, URL.createObjectURL(blob));
            fotos.add(final);
            baixarArquivo(blob, nome);
            return final;
        } catch (_) {
            alert('Não consegui abrir essa foto. Tente um arquivo JPG, PNG ou WebP.');
            return '';
        } finally { URL.revokeObjectURL(url); }
    }

    const acoes = {
        link() {
            const url = prompt('Endereço do link:', 'https://');
            if (!url || url === 'https://') return;
            if (!enderecoSeguro(url.trim())) { alert('O link precisa começar com https:// ou /.'); return; }
            voltarSelecao();
            if (getSelection().isCollapsed) document.execCommand('insertHTML', false, '<a href="' + esc(url.trim()) + '">' + esc(url.trim()) + '</a>');
            else document.execCommand('createLink', false, url.trim());
        },
        foto() { destinoFoto = 'texto'; $('arquivo').click(); },
        tabela() { inserirBloco('<table class="article-table"><thead><tr><th>Processador</th><th>Resultado</th></tr></thead><tbody><tr><td>Modelo 1</td><td>Valor</td></tr><tr><td>Modelo 2</td><td>Valor</td></tr></tbody></table>'); },
        aviso() { inserirBloco('<div class="alert-box"><strong>Importante:</strong> escreva o aviso aqui.</div>'); },
        html(botao) {
            const abrir = !emHtml();
            if (abrir) $('html').value = texto(); else mostrarTexto($('html').value);
            $('html').hidden = !abrir;
            editor.hidden = abrir;
            botao.setAttribute('aria-pressed', String(abrir));
            document.querySelectorAll('.barra button').forEach(b => { if (b !== botao) b.disabled = abrir; });
        }
    };

    document.querySelector('.barra').addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
    document.querySelector('.barra').addEventListener('click', e => {
        const b = e.target.closest('button');
        if (!b) return;
        if (b.dataset.acao) acoes[b.dataset.acao](b);
        else {
            voltarSelecao();
            if (b.dataset.cmd) document.execCommand(b.dataset.cmd);
            else document.execCommand('formatBlock', false, b.dataset.bloco);
        }
        mudou();
    });
    document.addEventListener('selectionchange', guardarSelecao);
    editor.addEventListener('paste', e => {
        e.preventDefault();
        const html = e.clipboardData.getData('text/html');
        const simples = e.clipboardData.getData('text/plain');
        document.execCommand('insertHTML', false, html ? limpar(html) : /\n/.test(simples) ? simples.split(/\n+/).filter(l => l.trim()).map(l => '<p>' + esc(l) + '</p>').join('') : esc(simples));
    });
    // Arrastar também poderia trazer HTML de outra página sem passar pela limpeza.
    editor.addEventListener('drop', e => e.preventDefault());
    $('arquivo').addEventListener('change', async e => {
        const arquivo = e.target.files[0];
        e.target.value = '';
        const src = arquivo && await usarFoto(arquivo);
        if (!src) return;
        if (destinoFoto === 'capa') { $('capa').value = src; mudou(); return; }
        const legenda = prompt('Legenda da foto (opcional):') || '';
        inserirBloco('<figure><img src="' + previas.get(src) + '" data-final="' + src + '" alt="' + esc(legenda) + '">' + (legenda ? '<figcaption>' + esc(legenda) + '</figcaption>' : '') + '</figure>');
    });
    $('capa-arquivo').addEventListener('click', () => { destinoFoto = 'capa'; $('arquivo').click(); });
    $('endereco').addEventListener('input', () => { enderecoManual = Boolean($('endereco').value.trim()); });
    document.querySelector('main').addEventListener('input', e => { if (e.target.id !== 'qual') mudou(); });
    $('titulo').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); editor.focus(); } });
    const temTexto = () => Boolean($('titulo').value.trim() || editor.textContent.trim());
    let artigoAberto = '';
    $('qual').addEventListener('change', e => {
        const id = e.target.value;
        if (temTexto() && !confirm('Trocar de artigo descarta o rascunho atual. Continuar?')) { e.target.value = artigoAberto; return; }
        artigoAberto = id;
        abrirArtigo(id);
        mudou();
    });
    $('novo').addEventListener('click', () => {
        if (temTexto() && !confirm('Apagar o rascunho e começar um artigo novo?')) return;
        artigoAberto = '';
        preencher({});
        mudou();
    });
    $('publicar').addEventListener('click', publicar);
    $('copiar').addEventListener('click', copiar);
    $('baixar').addEventListener('click', () => baixarArquivo(new Blob([resultado], { type: 'application/json' }), 'artigos.json'));
    $('fechar').addEventListener('click', () => $('janela').close());

    let rascunho = {};
    try { rascunho = JSON.parse(localStorage.getItem(RASCUNHO)) || {}; } catch (_) { /* rascunho ilegível: começa vazio */ }
    document.execCommand('defaultParagraphSeparator', false, 'p');
    preencher(rascunho);
    fetch('/artigos.json', { cache: 'no-store' }).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(lista => {
        artigos = lista;
        Object.values(lista).forEach(a => $('qual').add(new Option(a.titulo, a.id)));
        if (rascunho.id && lista[rascunho.id]) $('qual').value = artigoAberto = rascunho.id;
    }).catch(() => { $('salvo').textContent = 'Não consegui carregar os artigos atuais. Recarregue a página.'; });
})();
