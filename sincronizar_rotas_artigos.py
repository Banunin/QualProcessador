import json
import re
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parent
VERCEL_PATH = ROOT / "vercel.json"
ARTIGOS_PATH = ROOT / "artigos.json"
LISTA_PATH = ROOT / "analises.html"
MESES = ("Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho", "Julho", "Agosto",
         "Setembro", "Outubro", "Novembro", "Dezembro")

RESERVED_PREFIXES = (
    "/api", "/cpu", "/forum", "/comparar", "/ferramentas", "/upscendra",
    "/winformatkit", "/apoiar", "/analises", "/comunidade", "/Comunidade",
    "/painel-postar", "/ler-artigo", "/artigo"
)


def normalizar_path(value):
    value = "/" + str(value or "").strip().lstrip("/")
    return value.rstrip("/") or "/"


def data_legivel(valor):
    partes = str(valor or "").split("-")
    if len(partes) == 3:
        return "/".join(reversed(partes))
    return f"{MESES[int(partes[1]) - 1]} de {partes[0]}" if len(partes) == 2 else ""


def cartao(chave, artigo):
    destino = normalizar_path(artigo.get("urlLimpa") or f"/artigo/{artigo.get('id') or chave}")
    capa = str(artigo.get("imagemCapa") or "")
    estilo = ""
    if capa:
        # Dentro de url('...') estes caracteres fechariam o endereço antes da hora.
        capa = re.sub(r"['\"()\\\s<>]", lambda m: "%%%02X" % ord(m[0]), capa)
        estilo = f""" style="background-image: url('{escape(capa, quote=False)}');\""""
    meta = "".join(f"<span>{escape(t)}</span>" for t in (
        data_legivel(artigo.get("dataPublicacao")),
        f"{artigo['tempoLeitura']} de leitura" if artigo.get("tempoLeitura") else "") if t)
    return f"""            <a href="{escape(destino)}" class="article-card-horizontal">
                <div class="article-image"{estilo}></div>
                <div class="article-content">
                    <span class="article-tag">{escape(str(artigo.get("categoria") or "Hardware"))}</span>
                    <h2>{escape(str(artigo.get("titulo") or "Artigo"))}</h2>
                    <p>{escape(str(artigo.get("descricao") or ""))}</p>
                    <div class="article-meta">{meta}</div>
                </div>
            </a>
"""


def gerar_lista(artigos):
    """Mantém /analises igual a artigos.json, do mais novo para o mais antigo."""
    ordem = sorted(artigos.items(), key=lambda item: (str(item[1].get("dataPublicacao") or ""), item[0]), reverse=True)
    cartoes = "".join(cartao(chave, artigo) for chave, artigo in ordem)
    html = LISTA_PATH.read_text(encoding="utf-8")
    novo, trocas = re.subn(r"(<!-- artigos:inicio -->\n).*?( *<!-- artigos:fim -->)",
                           lambda m: m[1] + cartoes + m[2], html, flags=re.S)
    if trocas != 1:
        raise RuntimeError("Marcadores da lista de artigos não encontrados em analises.html")
    LISTA_PATH.write_text(novo, encoding="utf-8")


def main():
    config = json.loads(VERCEL_PATH.read_text(encoding="utf-8"))
    artigos = json.loads(ARTIGOS_PATH.read_text(encoding="utf-8"))
    rewrites = list(config.get("rewrites") or [])

    # Remove somente rotas de artigos geradas anteriormente. Rotas genéricas
    # /artigo/:id e /ler-artigo permanecem intactas.
    limpas = []
    for item in rewrites:
        source = str(item.get("source") or "")
        destination = str(item.get("destination") or "")
        generated_article = destination.startswith("/api/render-article?id=") and source != "/artigo/:id"
        if not generated_article:
            limpas.append(item)

    existentes = {normalizar_path(item.get("source")) for item in limpas}
    adicionadas = []
    for chave, artigo in artigos.items():
        source = normalizar_path(artigo.get("urlLimpa") or "")
        if source == "/":
            continue
        if source.startswith(RESERVED_PREFIXES):
            raise RuntimeError(f"urlLimpa de artigo conflita com rota reservada: {source}")
        if source in existentes:
            raise RuntimeError(f"urlLimpa de artigo conflita com rota existente: {source}")
        article_id = str(artigo.get("id") or chave)
        adicionadas.append({"source": source, "destination": f"/api/render-article?id={article_id}"})
        existentes.add(source)

    config["rewrites"] = limpas + adicionadas
    gerar_lista(artigos)
    VERCEL_PATH.write_text(json.dumps(config, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Rotas SSR de artigos sincronizadas: {len(adicionadas)}")


if __name__ == "__main__":
    main()
