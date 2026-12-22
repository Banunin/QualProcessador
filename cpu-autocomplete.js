/* Busca de processadores com sugestões e preenchimento automático (comparar.html e fichas). */
(function () {
    'use strict';

    const MAX = 8;
    const POPULARES = ['amd-ryzen-5-5600', 'intel-core-i5-12400f', 'amd-ryzen-5-7600x', 'amd-ryzen-7-5700x3d', 'intel-core-i7-14700k', 'amd-ryzen-7-9800x3d', 'amd-ryzen-5-5600g', 'intel-core-i5-13600k'];
    let catalogo = null;
    let serie = 0;

    const CSS = `.qp-ac{position:relative}.qp-ac-lista{position:absolute;top:calc(100% + 6px);left:0;right:0;z-index:30;margin:0;padding:6px;list-style:none;background:#fff;border:1px solid #cbd5e1;border-radius:11px;box-shadow:0 16px 38px rgba(15,23,42,.16);max-height:380px;overflow:auto;text-align:left}.qp-ac-lista[hidden]{display:none}.qp-ac-titulo{padding:8px 11px 5px;font-size:.72rem;font-weight:700;color:#64748b}.qp-ac-item{display:flex;justify-content:space-between;align-items:center;gap:12px;padding:11px;border-radius:7px;cursor:pointer;color:#0f172a;font-size:.93rem}.qp-ac-item small{color:#64748b;font-size:.76rem;white-space:nowrap}.qp-ac-item b{color:#0369a1}.qp-ac-item[aria-selected=true]{background:#e0f2fe}.qp-ac-vazio{padding:12px 11px;color:#64748b;font-size:.88rem}`;

    function normalizar(texto) {
        return String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    }

    // Uma única requisição (cerca de 10 KB) para o catálogo inteiro: depois disso a busca é instantânea.
    function carregar() {
        if (!catalogo) {
            catalogo = fetch('/api/ai-cpus?view=option&limit=1000&sort=lancamento-desc', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
                .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
                .then(p => p.items.map(cpu => {
                    const nome = normalizar(cpu.nome);
                    return Object.assign({ _palavras: nome.split(' '), _junto: nome.replace(/ /g, '') }, cpu);
                }))
                .catch(erro => { catalogo = null; throw erro; });
        }
        return catalogo;
    }

    function quaseIgual(a, b) {
        if (Math.abs(a.length - b.length) > 1) return false;
        let i = 0;
        while (i < a.length && a[i] === b[i]) i++;
        if (a.length === b.length) return a.slice(i + 1) === b.slice(i + 1) || (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
        return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
    }

    function pontuar(cpu, termos, junto, tolerante) {
        let total = 0;
        for (const termo of termos) {
            let melhor = 0;
            for (const palavra of cpu._palavras) {
                if (palavra === termo) { melhor = 6; break; }
                if (palavra.startsWith(termo)) melhor = Math.max(melhor, 4);
                else if (termo.length > 1 && palavra.includes(termo)) melhor = Math.max(melhor, 1);
                else if (tolerante && termo.length > 3 && !/\d/.test(termo) && quaseIgual(palavra, termo)) melhor = Math.max(melhor, 2);
            }
            if (!melhor) return cpu._junto.includes(junto) ? 3 : 0;
            total += melhor;
        }
        return total;
    }

    // Empate: digitando um número, o modelo básico vem antes das variantes (5600, 5600F, 5600GT).
    // Sem número, fica a ordem do catálogo (lançamentos mais recentes primeiro).
    function buscar(lista, texto, limite) {
        const limpo = normalizar(texto);
        if (!limpo) return [];
        const termos = limpo.split(' ');
        const junto = limpo.replace(/ /g, '');
        const numero = /\d\d/.test(limpo);
        const rodada = tolerante => lista.map(cpu => ({ cpu, n: pontuar(cpu, termos, junto, tolerante) })).filter(x => x.n).sort((a, b) => b.n - a.n || (numero ? a.cpu.nome.length - b.cpu.nome.length : 0));
        let achados = rodada(false);
        if (!achados.length) achados = rodada(true);
        return achados.slice(0, limite || MAX).map(x => x.cpu);
    }

    function parecidos(lista, base) {
        const nota = cpu => (cpu.marca !== base.marca ? 1 : 0)
            - Math.abs((cpu.ano || 0) - (base.ano || 0))
            - Math.abs((Number(cpu.cores) || 0) - (Number(base.cores) || 0))
            - Math.abs((Number(cpu.threads) || 0) - (Number(base.threads) || 0)) / 4;
        return lista.filter(cpu => String(cpu.id) !== String(base.id)).map(cpu => ({ cpu, n: nota(cpu) })).sort((a, b) => b.n - a.n).slice(0, MAX).map(x => x.cpu);
    }

    // Parte que falta digitar, ou '' quando o texto não é o começo de uma palavra do nome.
    function restante(nome, digitado) {
        const plano = s => s.toLowerCase().replace(/-/g, ' ');
        const i = (' ' + plano(nome)).indexOf(' ' + plano(digitado));
        return i < 0 ? '' : nome.slice(i + digitado.length);
    }

    function destacar(el, nome, texto) {
        const termos = normalizar(texto).split(' ').filter(Boolean).sort((a, b) => b.length - a.length);
        if (!termos.length) { el.textContent = nome; return; }
        nome.split(new RegExp('(' + termos.join('|') + ')', 'i')).forEach((parte, i) => {
            if (!parte) return;
            const no = document.createElement(i % 2 ? 'b' : 'span');
            no.textContent = parte;
            el.appendChild(no);
        });
    }

    /* opcoes: aoEscolher(cpu, porTeclado), parecidoCom() -> cpu|null, excluir() -> id|null */
    function ligar(input, opcoes) {
        if (!document.getElementById('qp-ac-css')) {
            const css = document.createElement('style');
            css.id = 'qp-ac-css';
            css.textContent = CSS;
            document.head.appendChild(css);
        }
        const caixa = document.createElement('div');
        caixa.className = 'qp-ac';
        input.replaceWith(caixa);
        const ul = document.createElement('ul');
        ul.className = 'qp-ac-lista';
        ul.id = 'qp-ac-' + (++serie);
        ul.hidden = true;
        ul.setAttribute('role', 'listbox');
        ul.setAttribute('aria-label', 'Sugestões de processadores');
        caixa.append(input, ul);
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-autocomplete', 'both');
        input.setAttribute('aria-expanded', 'false');
        input.setAttribute('aria-controls', ul.id);
        input.setAttribute('spellcheck', 'false');
        input.autocomplete = 'off';

        let itens = [];
        let ativo = -1;
        let pedido = 0;

        function fechar() {
            pedido++;
            ul.hidden = true;
            ativo = -1;
            input.setAttribute('aria-expanded', 'false');
            input.removeAttribute('aria-activedescendant');
        }

        function marcar(n) {
            ativo = n;
            ul.querySelectorAll('.qp-ac-item').forEach((li, i) => {
                li.setAttribute('aria-selected', String(i === n));
                if (i === n) { input.setAttribute('aria-activedescendant', li.id); li.scrollIntoView({ block: 'nearest' }); }
            });
            if (n < 0) input.removeAttribute('aria-activedescendant');
        }

        function escolher(cpu, porTeclado) {
            input.value = cpu.nome;
            fechar();
            opcoes.aoEscolher(cpu, porTeclado);
        }

        function linha(classe, texto) {
            const li = document.createElement('li');
            li.className = classe;
            li.setAttribute('role', 'presentation');
            li.textContent = texto;
            return li;
        }

        async function mostrar(completar) {
            const meu = ++pedido;
            const digitado = input.value;
            let lista;
            try { lista = await carregar(); } catch (_) {
                if (meu !== pedido) return;
                ul.replaceChildren(linha('qp-ac-vazio', 'As sugestões estão indisponíveis agora. Digite o modelo completo.'));
                ul.hidden = false;
                return;
            }
            if (meu !== pedido || document.activeElement !== input) return;
            const fora = opcoes.excluir ? opcoes.excluir() : null;
            const disponiveis = lista.filter(cpu => fora === null || String(cpu.id) !== String(fora));
            let titulo = '';
            if (digitado.trim()) itens = buscar(disponiveis, digitado);
            else {
                const base = opcoes.parecidoCom ? opcoes.parecidoCom() : null;
                const completo = base && lista.find(cpu => String(cpu.id) === String(base.id));
                titulo = completo ? 'Parecidos com ' + completo.nome : 'Mais procurados';
                itens = completo ? parecidos(disponiveis, completo) : POPULARES.map(slug => disponiveis.find(cpu => cpu.slug === slug)).filter(Boolean);
            }

            const nos = titulo && itens.length ? [linha('qp-ac-titulo', titulo)] : [];
            itens.forEach((cpu, i) => {
                const li = document.createElement('li');
                li.className = 'qp-ac-item';
                li.id = ul.id + '-' + i;
                li.setAttribute('role', 'option');
                const nome = document.createElement('span');
                destacar(nome, cpu.nome, digitado);
                const info = document.createElement('small');
                info.textContent = [cpu.cores && cpu.threads ? cpu.cores + 'C/' + cpu.threads + 'T' : '', cpu.soquete].filter(Boolean).join(' · ');
                li.append(nome, info);
                li.addEventListener('mousedown', e => e.preventDefault());
                li.addEventListener('click', () => escolher(cpu, false));
                li.addEventListener('mousemove', () => { if (ativo !== i) marcar(i); });
                nos.push(li);
            });
            if (!nos.length) nos.push(linha('qp-ac-vazio', 'Nenhum processador encontrado. Tente só o modelo, por exemplo: 5600 ou 12400F.'));
            ul.replaceChildren(...nos);
            ul.hidden = false;
            ul.scrollTop = 0;
            input.setAttribute('aria-expanded', 'true');
            marcar(digitado.trim() && itens.length ? 0 : -1);

            if (completar && itens.length && digitado.trim().length > 1 && input.selectionStart === digitado.length) {
                const falta = restante(itens[0].nome, digitado);
                if (falta) {
                    input.value = digitado + falta;
                    input.setSelectionRange(digitado.length, input.value.length);
                }
            }
        }

        // Apagar não pode completar de novo; teclados com composição (celular) usam só a lista.
        input.addEventListener('input', e => mostrar(!e.isComposing && /^insertText/.test(e.inputType || '')));
        input.addEventListener('focus', () => { if (input.value) input.select(); else mostrar(false); });
        input.addEventListener('click', () => { if (ul.hidden && !input.value) mostrar(false); });
        input.addEventListener('blur', fechar);
        input.addEventListener('keydown', e => {
            if (e.isComposing) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault();
                if (ul.hidden) { mostrar(false); return; }
                if (itens.length) marcar(e.key === 'ArrowDown' ? (ativo + 1) % itens.length : (ativo <= 0 ? itens.length : ativo) - 1);
            } else if (e.key === 'Escape' && !ul.hidden) {
                e.preventDefault();
                fechar();
            } else if (e.key === 'Enter' && !ul.hidden && itens[ativo]) {
                e.preventDefault();
                e.stopImmediatePropagation();
                escolher(itens[ativo], true);
            } else if (e.key === 'Tab' && !e.shiftKey && !ul.hidden && itens[ativo]) {
                escolher(itens[ativo], true);
            }
        });
    }

    async function resolver(texto) {
        const lista = await carregar();
        const alvo = normalizar(texto);
        return lista.find(cpu => cpu._palavras.join(' ') === alvo) || buscar(lista, texto, 1)[0] || null;
    }

    window.QPBuscaCpu = { ligar, resolver };
})();
