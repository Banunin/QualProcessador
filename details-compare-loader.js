/* Aba "Comparar" da ficha: a busca escolhe a CPU e o <select> oculto dispara a comparação já existente. */
(function () {
    'use strict';

    function init() {
        const input = document.getElementById('comparador-busca');
        const select = document.getElementById('comparador-select');
        if (!input || !select || !window.QPBuscaCpu || typeof listaDeCpus === 'undefined') return;

        const atual = window.QPCpuAtual;
        const idAtual = () => (atual ? atual.id : null);
        let pedido = 0;

        async function comparar(cpu) {
            const meu = ++pedido;
            const id = String(cpu.id);
            const resultado = document.getElementById('resultado-comparacao');
            if (!listaDeCpus.some(item => String(item.id) === id)) {
                resultado.textContent = 'Carregando comparação...';
                try {
                    const resposta = await fetch('/api/ai-cpus?limit=1&id=' + encodeURIComponent(id), { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
                    if (!resposta.ok) throw new Error('HTTP ' + resposta.status);
                    const item = (await resposta.json()).items[0];
                    if (!item) throw new Error('cpu_missing');
                    if (!listaDeCpus.some(x => String(x.id) === id)) listaDeCpus.push(item);
                } catch (_) {
                    if (meu === pedido) resultado.textContent = 'Não foi possível carregar os dados desse processador para comparação.';
                    return;
                }
                if (meu !== pedido) return;
            }
            select.replaceChildren(new Option(cpu.nome, id, true, true));
            select.dispatchEvent(new Event('change', { bubbles: true }));
        }

        window.QPBuscaCpu.ligar(input, { aoEscolher: comparar, parecidoCom: () => atual, excluir: idAtual });
        input.addEventListener('keydown', async e => {
            if (e.key !== 'Enter' || !input.value.trim()) return;
            e.preventDefault();
            const cpu = await window.QPBuscaCpu.resolver(input.value).catch(() => null);
            if (cpu && String(cpu.id) !== String(idAtual())) { input.value = cpu.nome; comparar(cpu); }
        });
    }

    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
    else init();
})();
