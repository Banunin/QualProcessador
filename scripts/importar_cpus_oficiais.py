#!/usr/bin/env python3
"""Confere e amplia dados.json com especificações oficiais da AMD e do Intel ARK.

Uso (a partir da raiz do projeto):
    git clone --depth 1 https://github.com/felixsteinke/cpu-spec-dataset /tmp/specs
    python3 scripts/importar_cpus_oficiais.py /tmp/specs/dataset
    python3 migrar_dados_json.py

Regras:
  * CPUs existentes mantêm id, slug, textos e notas; só campos técnicos divergentes mudam.
  * CPUs novas entram com notas de benchmark "N/A": nenhuma pontuação é estimada.
  * Campo sem valor na fonte e sem regra de plataforma conhecida fica "N/A".
  * O endereço da página oficial fica em "fonteEspecificacoes".
"""
import csv
import datetime
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ALVO = ROOT / "dados.json"
NA = "N/A"

# Plataforma: conhecimento por soquete/geração, não vem por modelo nas fontes.
AM5 = "A620, B650, B650E, X670, X670E, B840, B850, X870, X870E"
AM4_Z1 = "A320, B350, X370, B450, X470"
AM4_ZP = AM4_Z1 + ", X570"
AM4_Z2 = "A320, B350, X370, B450, X470, A520, B550, X570"
CHIPSETS_INTEL = {
    ("LGA1156", 1): "H55, H57, P55, Q57",
    ("LGA1155", 2): "H61, B65, Q65, Q67, H67, P67, Z68, B75, Q75, Q77, H77, Z75, Z77",
    ("LGA1155", 3): "B75, Q75, Q77, H77, Z75, Z77, H61, H67, P67, Z68 (série 6 exige BIOS atualizada)",
    ("LGA1150", 4): "H81, B85, Q85, Q87, H87, Z87, H97, Z97",
    ("LGA1150", 5): "H97, Z97",
    ("LGA1151", 6): "H110, B150, Q150, H170, Q170, Z170, B250, Q250, H270, Q270, Z270",
    ("LGA1151", 7): "B250, Q250, H270, Q270, Z270, H110, B150, Q150, H170, Q170, Z170 (série 100 exige BIOS atualizada)",
    ("LGA1151-V2", 8): "H310, B360, B365, H370, Q370, Z370, Z390",
    ("LGA1151-V2", 9): "H310, B360, B365, H370, Q370, Z370, Z390",
    ("LGA1200", 10): "H410, B460, H470, Q470, Z490, H510, B560, H570, Q570, Z590",
    ("LGA1200", 11): "H510, B560, H570, Q570, Z590, H470, Q470, Z490 (série 400 exige BIOS atualizada)",
    ("LGA1700", 12): "H610, B660, H670, Q670, Z690, B760, H770, Z790",
    ("LGA1700", 13): "H610, B660, H670, Q670, Z690, B760, H770, Z790",
    ("LGA1700", 14): "H610, B660, H670, Q670, Z690, B760, H770, Z790",
    ("LGA1851", 15): "H810, B860, Q870, Z890",
}
LITO_INTEL = {6: "14 nm", 7: "14 nm+", 8: "14 nm++", 9: "14 nm++", 10: "14 nm+++", 11: "14 nm (Cypress Cove)",
              12: "Intel 7 (10 nm)", 13: "Intel 7 (10 nm)", 14: "Intel 7 (10 nm)", 15: "TSMC N3B (3 nm)"}
GER_CODINOME = {"Sandy Bridge": 2, "Ivy Bridge": 3, "Haswell": 4, "Broadwell": 5, "Skylake": 6, "Kaby Lake": 7,
                "Coffee Lake": 8, "Comet Lake": 10, "Rocket Lake": 11, "Alder Lake": 12, "Raptor Lake": 13, "Arrow Lake": 15}
ARQ_AMD = {"Summit Ridge": "Zen", "Raven Ridge": "Zen", "Dali": "Zen", "Pinnacle Ridge": "Zen+", "Picasso": "Zen+",
           "Matisse": "Zen 2", "Renoir": "Zen 2", "Vermeer": "Zen 3", "Cezanne": "Zen 3", "Raphael": "Zen 4",
           "Phoenix": "Zen 4", "Granite Ridge": "Zen 5", "Gorgon Point": "Zen 5"}
L1_AMD = {"Zen": "96 KB por núcleo", "Zen+": "96 KB por núcleo", "Zen 2": "64 KB por núcleo", "Zen 3": "64 KB por núcleo",
          "Zen 4": "64 KB por núcleo", "Zen 5": "80 KB por núcleo"}
INSTR_AMD = "x86-64, MMX, SSE, SSE2, SSE3, SSSE3, SSE4.1, SSE4.2, SSE4A, AMD-V, AES, AVX, AVX2, FMA3, SHA"
# Lançamentos que a página da AMD deixa em branco.
LANCAMENTO = {"AMD Athlon 200GE": datetime.date(2018, 9, 6), "AMD Athlon 220GE": datetime.date(2018, 12, 21),
              "AMD Athlon 240GE": datetime.date(2018, 12, 21), "AMD Athlon 3000G": datetime.date(2019, 11, 19),
              "AMD Ryzen 5 3500": datetime.date(2019, 11, 15)}
# Memória e PCIe oficiais por plataforma, usados só quando a página do modelo omite o valor.
MEM_AMD = {"Raphael": "DDR5-5200", "Phoenix": "DDR5-5200", "Granite Ridge": "DDR5-5600", "Vermeer": "DDR4-3200", "Cezanne": "DDR4-3200", "Renoir": "DDR4-3200",
           "Raven Ridge": "DDR4-2667", "Dali": "DDR4-2667", "Picasso": "DDR4-2667"}
PCIE_AMD = {"Raphael": "PCIe 5.0", "Granite Ridge": "PCIe 5.0"}
FOTOS = {"AMD Ryzen 7 1700": "1700.webp", "AMD Ryzen 5 5600GT": "5600gt.jpg", "Intel Core Ultra 5 225F": "225F.webp"}


def ler(caminho):
    with open(caminho, encoding="utf-8-sig", errors="replace", newline="") as f:
        return list(csv.DictReader(f))


def limpar_nome(n):
    n = re.sub(r"[®™]", "", n)
    n = re.sub(r"(?i)\bprocessors?\b", "", n)
    n = re.sub(r" with .*| \(.*", "", re.sub(r"\s+", " ", n)).strip()
    n = re.sub(r"Core (i\d) (\d{4,5}\w*)$", r"Core \1-\2", n)
    n = re.sub(r"(E3-\d{4}\w?) v(\d)", r"\1 V\2", n)
    return "Intel Processor 300" if n in ("Intel 300", "300") else n


def num(s):
    m = re.search(r"\d+(?:\.\d+)?", str(s or ""))
    return float(m[0]) if m else None


def fmt(v):
    return str(int(v)) if float(v).is_integer() else f"{v:g}"


def ghz(s):
    v = num(s)
    if v is None:
        return None
    if "MHz" in s or v > 100:
        v /= 1000
    t = f"{v:.2f}"
    return (t[:-1] if t.endswith("0") else t) + " GHz"


def unid(s, u):
    v = num(s)
    return None if v is None else f"{fmt(v)} {u}"


def data_amd(s):
    s = (s or "").strip()
    m = re.search(r"(\d{1,2})/(?:(\d{1,2})/)?(\d{2,4})", s)
    if m:
        ano = int(m[3]) + (2000 if len(m[3]) == 2 else 0)
        return datetime.date(ano, int(m[1]), int(m[2] or 1))
    m = re.search(r"Q(\d)\D*(20\d\d)|(\d)Q\D*(20\d\d)", s)
    if m:
        return datetime.date(int(m[2] or m[4]), int(m[1] or m[3]) * 3 - 2, 1)
    return None


def data_intel(s):
    m = re.search(r"Q(\d)'(\d\d)", s or "")
    return datetime.date(2000 + int(m[2]), int(m[1]) * 3 - 2, 1) if m else None


def temp(s):
    v = num(s)
    return f"{fmt(v)}°C" if v else None


def lito_amd(s):
    v = num(re.sub(r"(?i)tsmc", "", s or ""))
    if not v:
        return None
    return f"{fmt(v)} nm ({'GlobalFoundries' if v in (12, 14) else 'TSMC'})"


def espec_amd(nome, r):
    cod = re.sub(r" AM\d$", "", r["Former Codename"].strip())
    lito = lito_amd(r["Processor Technology for CPU Cores"])
    if "Athlon" in nome:
        # Nos Athlon, o codinome da AMD varia entre páginas; o processo é o dado inequívoco.
        arq = "Zen" if (lito or "").startswith("14") else "Zen+"
        if re.search(r"Athlon 2[024]0GE", nome):
            cod = "Raven Ridge"
    else:
        arq = ARQ_AMD.get(cod)
    if arq == "Zen" and cod in ("Raven Ridge", "Summit Ridge"):
        lito = "14 nm (GlobalFoundries)"
    d = data_amd(r["Launch Date"]) or LANCAMENTO.get(nome)
    nuc, soq = num(r["# of CPU Cores"]), r["CPU Socket"].strip()
    l2 = num(r["L2 Cache"])
    if l2 and "KB" in r["L2 Cache"]:
        l2 /= 1024
    modelo = r["Graphics Model"].strip()
    sem_video = not modelo or "Discrete" in modelo
    video = "Não possui"
    if not sem_video:
        video = re.sub(r"\s+", " ", re.sub(r"[®™]", "", modelo)).strip().replace("M graphics", "M")
        if num(r["Graphics Core Count"]):
            video += f" ({fmt(num(r['Graphics Core Count']))} núcleos)"
    pc = num(re.sub(r"[^\d.]", " ", r["PCI Express® Version"]))
    mem = r["System Memory Type"].split(",")[0].strip() or None
    vel = num(re.sub(r"\D*(\d{4}).*", r"\1", r["System Memory Specification"])) if re.search(r"\d{4}", r["System Memory Specification"]) else None
    return {
        "cores": fmt(nuc), "threads": fmt(num(r["# of Threads"])), "tdp": unid(r["Default TDP"].split("-")[-1], "W"),
        "freqBase": ghz(r["Base Clock"]), "freqBoost": ghz(r["Max. Boost Clock"]) or ghz(r["Base Clock"]), "codinome": cod or None,
        "arquitetura": arq, "soquete": soq, "_video": video, "litografia": lito, "lancamento": str(d.year) if d else None,
        "cacheL1": L1_AMD.get(arq), "cacheL2": f"{fmt(l2)} MB ({fmt(round(l2 * 1024 / nuc))} KB por núcleo)" if l2 else None,
        "cacheL3": unid(r["L3 Cache"], "MB"), "pcie": f"PCIe {pc:.1f}" if pc else PCIE_AMD.get(cod),
        "tempMax": temp(r["Max. Operating Temperature (Tjmax)"]),
        "memoria": f"{mem}-{fmt(vel)}" if mem and vel else MEM_AMD.get(cod, mem),
        "chipsets": AM5 if soq == "AM5" else {"Zen": AM4_Z1, "Zen+": AM4_ZP}.get(arq, AM4_Z2),
        "igpuFreq": NA if sem_video or not num(r["Graphics Frequency"]) else f"{fmt(num(r['Graphics Frequency']))} MHz",
        "fonteEspecificacoes": r["SourceUrl"], "_data": d,
    }


def gpu_intel(s):
    s = re.sub(r"[®™]", "", s or "")
    return re.sub(r" for .*", "", re.sub(r"\s+", " ", s)).replace(" Processor", "").strip()


def espec_intel(nome, r):
    cod = r["Code Name"].replace("Products formerly", "").strip()
    m = re.search(r"i\d-(\d{4,5})", nome)
    if "Ultra" in nome:
        ger = 15
    elif nome.endswith("Processor 300"):
        ger = 14
    elif m:
        ger = int(m[1][:2]) if len(m[1]) == 5 else int(m[1][0])
    else:
        ger = next((g for c, g in GER_CODINOME.items() if cod.startswith(c)), None)
    if ger == 14:
        cod = "Raptor Lake Refresh"
    if ger == 9:
        cod = "Coffee Lake Refresh"
    d = data_intel(r["Launch Date"])
    soq = "LGA" + (re.search(r"LGA(\d{4})", r["Sockets Supported"]) or [None, "?"])[1]
    if soq == "LGA1151" and ger and ger >= 8:
        soq = "LGA1151-V2"
    gpu = gpu_intel(r["GPU Name‡"])
    base = r["Processor Base Frequency"] or r["Performance-core Base Frequency"]
    gb, gm = ghz_mhz(r["Graphics Base Frequency"]), ghz_mhz(r["Graphics Max Dynamic Frequency"])
    instr = re.sub(r"\.\s+", ", ", re.sub(r"Intel®?\s*", "", r["Instruction Set Extensions"])).strip(" .")
    pcies = [float(x) for x in re.findall(r"\d\.\d", r["PCI Express Revision"])]
    l2 = r["Total L2 Cache"]
    ecc = r["ECC Memory Supported ‡"]
    return {
        "cores": fmt(num(r["Total Cores"])), "threads": fmt(num(r["Total Threads"]) or num(r["Total Cores"])),
        "tdp": unid(r["TDP"] or r["Processor Base Power"], "W"), "consumoMaximo": unid(r["Maximum Turbo Power"], "W"),
        "freqBase": ghz(base), "freqBoost": ghz(r["Max Turbo Frequency"]) or ghz(base), "codinome": cod, "arquitetura": cod,
        "soquete": soq, "_video": gpu or "Não possui", "litografia": LITO_INTEL.get(ger) or r["Lithography"] or None,
        "lancamento": str(d.year) if d else None, "cacheL3": unid(r["Cache"], "MB"),
        "cacheL1": "64 KB por núcleo" if ger and ger <= 10 else "80 KB por núcleo" if ger == 11 else "80 KB por P-core" if ger and ger <= 14 else "112 KB por P-core",
        "cacheL2": f"{fmt(num(l2))} MB (total)" if num(l2) else {True: "256 KB por núcleo"}.get(bool(ger and ger <= 10), "512 KB por núcleo" if ger == 11 else NA),
        "pcie": f"PCIe {max(pcies):.1f}" if pcies else None, "tempMax": temp(r["TJUNCTION"] or r["Max Operating Temperature"]),
        "memoria": memoria_intel(r["Memory Types"]), "chipsets": CHIPSETS_INTEL.get((soq, ger)),
        "igpuFreq": NA if not gpu or not gm else f"{gb} MHz - {gm} MHz" if gb else f"{gm} MHz",
        "suporteEcc": {"Yes": "Suportado (Requer placa-mãe compatível)", "No": "Não suportado"}.get(ecc),
        "instrucoes": "x86-64, " + instr if instr else None, "pcieLanes": fmt(num(r["Max # of PCI Express Lanes"])) if num(r["Max # of PCI Express Lanes"]) else None,
        "pcieConfig": re.sub(r"\.\s+", ", ", re.sub(r"(?i)up to ", "", r["PCI Express Configurations ‡"])).strip() or None,
        "fonteEspecificacoes": r["SourceUrl"], "_ger": ger, "_data": d,
    }


def complementos(r, eh_amd):
    """Campos que a ficha já exibia, mas que o banco nunca preencheu."""
    sim_nao = {"Yes": "Sim", "No": "Não"}
    e = {}
    if eh_amd:
        e["desbloqueado"] = sim_nao.get(r["Unlocked for Overclocking"].strip())
        cooler = re.sub(r"[®™]", "", r["Thermal Solution (PIB)"]).strip()
        e["coolerIncluso"] = "Não" if re.match(r"(cooler )?not included|no$|none$", cooler, re.I) else cooler or None
        e["virtualizacao"] = "AMD-V"
        e["tipoFixacao"] = "PGA" if r["CPU Socket"].strip() == "AM4" else "LGA"
    else:
        maximo = num(r["Max Memory Size (dependent on memory type)"])
        # A Intel publica alguns valores em GB decimal (16.38, 32.77); a capacidade real é potência de 2.
        e["memoriaMaxima"] = f"{min((8, 16, 32, 64, 128, 192, 256), key=lambda g: abs(g - maximo))} GB" if maximo else None
        vt = [n for n, k in (("VT-x", "Intel® Virtualization Technology (VT-x) ‡"),
                             ("VT-d", "Intel® Virtualization Technology for Directed I/O (VT-d) ‡")) if r[k] == "Yes"]
        e["virtualizacao"] = "Intel " + " e ".join(vt) if vt else sim_nao.get(r["Intel® Virtualization Technology (VT-x) ‡"])
        e["desbloqueado"] = "Sim" if re.search(r"\d(K|KF|KS|C)( Plus)?$|G3258$", limpar_nome(r["CpuName"])) else "Não"
        e["tipoFixacao"] = "LGA"
    return {k: v for k, v in e.items() if v}


def ghz_mhz(s):
    v = num(s)
    return None if v is None else fmt(round(v * 1000) if "GHz" in s else v)


def memoria_intel(s):
    partes = []
    for tipo, resto in re.findall(r"(DDR\dL?)[\s-]*((?:\d{3,4}[/,\s]*)*)", s or ""):
        vel = re.findall(r"\d{3,4}", resto)
        item = f"{tipo}-{max(vel, key=int)}" if vel else tipo
        if item not in partes:
            partes.append(item)
    return " / ".join(partes) or None


def carregar_fontes(pasta):
    amd, intel = {}, {}
    for r in ler(pasta / "amd-cpus.csv"):
        amd.setdefault(limpar_nome(r["Name"]), r)
    for r in ler(pasta / "intel-cpus.csv"):
        intel.setdefault(limpar_nome(r["CpuName"]), r)
    return amd, intel


def corrigir(cpus, amd, intel):
    mudancas = []
    for c in cpus:
        nome = c["nome"]
        eh_amd = c["marca"] == "amd"
        r = (amd if eh_amd else intel).get(nome)
        antes = dict(c)
        for campo in ("notaJogos", "notaTrabalho"):
            v = c.get(campo)
            # 0 e valores de um dígito não são resultados do CPU-Z Benchmark 17.
            if not isinstance(v, (int, float)) or v < 50:
                c[campo] = NA
        if r:
            e = espec_amd(nome, r) if eh_amd else espec_intel(nome, r)
            campos = ["cores", "threads", "tdp", "cacheL3", "lancamento", "pcie", "tempMax", "fonteEspecificacoes"]
            campos += ["cacheL1", "chipsets", "codinome", "arquitetura", "litografia"] if eh_amd else ["suporteEcc", "chipsets"]
            for k in campos:
                if e.get(k) and (k in ("chipsets", "fonteEspecificacoes", "cacheL1", "codinome", "arquitetura", "litografia", "suporteEcc") or num(c.get(k)) != num(e[k])):
                    c[k] = e[k]
            if not eh_amd and e.get("consumoMaximo"):
                c["consumoMaximo"] = e["consumoMaximo"]
            c.update(complementos(r, eh_amd))
            for k in ("analise", "analiseCompleta"):
                c[k] = c[k].replace("de base in ", "de base de ")
                for campo in ("tdp", "arquitetura", "litografia"):
                    curto = lambda v: re.sub(r" \(.*", "", v or "")
                    a, b = curto(antes.get(campo)), curto(c.get(campo))
                    if a and b and a != b:
                        c[k] = re.sub(r"(?<![\w+])" + re.escape(a) + r"(?![\w+])", lambda _: b, c[k])
        if nome in FOTOS:
            c["foto"] = FOTOS[nome]
        if str(c.get("chipsets", "")).startswith("Compatíveis com"):
            # Xeon E3 / X34xx: mesmos chipsets de desktop da geração e os de servidor.
            g = num(c.get("geracao"))
            c["chipsets"] = CHIPSETS_INTEL.get((c["soquete"], int(g) if g else 0), c["chipsets"])
        if "Xeon" in nome:
            srv = {"LGA1156": "Intel 3400, 3420, 3450", "LGA1155": "C202, C204, C206, C216", "LGA1150": "C222, C224, C226"}.get(c["soquete"])
            if nome.endswith("V4"):
                srv = "C226"
            c["chipsets"] = f"{srv}; em desktop: {CHIPSETS_INTEL.get((c['soquete'], int(num(c['geracao']) or 0)), 'consulte a lista de CPUs da placa')}"
        for k in c:
            if c[k] != antes.get(k) and k not in ("fonteEspecificacoes",):
                mudancas.append((nome, k, antes.get(k), c[k]))
    return mudancas


def desejada(nome, r, eh_amd):
    if eh_amd:
        return (r["CPU Socket"].strip() in ("AM4", "AM5") and re.match(r"AMD (Ryzen|Athlon)", nome)
                and " PRO " not in nome and (not re.search(r"\d(GE|E|LE)$", nome) or re.match(r"AMD Athlon \d{3}GE", nome)))
    return (r["Vertical Segment"] == "Desktop" and re.search(r"LGA(1150|1151|1155|1200|1700|1851)", r["Sockets Supported"])
            and "Xeon" not in nome and "+" not in nome and not re.search(r"\d(T|S|E|TE|A|TA)$", nome))


def texto(c):
    n, art = c["nome"], c["arquitetura"]
    gpu = f"traz vídeo integrado {c['video']}" if c["video"] != "Não possui" else "não tem vídeo integrado e exige placa de vídeo"
    resumo = (f"O {n} é um processador de arquitetura {art} com {c['cores']} núcleos e {c['threads']} threads para o soquete {c['soquete']}. "
              f"Trabalha entre {c['freqBase']} e {c['freqBoost']}, com TDP de {c['tdp']}, e {gpu}.")
    completa = (f"<h2>1. Visão geral do {n}</h2>\n<p>O <strong>{n}</strong> pertence à família {c['familia']} e usa a arquitetura <strong>{art}</strong>"
                + (f", fabricada em {c['litografia']}" if c["litografia"] != NA else "")
                + f". O encaixe é o <strong>{c['soquete']}</strong>, compatível com placas-mãe de chipset {c['chipsets']}.</p>\n"
                f"<h2>2. Desempenho e consumo</h2>\n<p>São {c['cores']} núcleos e {c['threads']} threads, com clock base de {c['freqBase']} e boost de até <strong>{c['freqBoost']}</strong>"
                + (f", apoiados por {c['cacheL3']} de cache L3" if c["cacheL3"] != NA else "")
                + f". O TDP é de <strong>{c['tdp']}</strong> e o modelo {gpu}.</p>")
    return resumo, completa


def nova(nome, r, eh_amd):
    e = espec_amd(nome, r) if eh_amd else espec_intel(nome, r)
    if not e["_data"] or e["_data"] > datetime.date.today():
        return None
    if any(not e.get(k) for k in ("cores", "threads", "tdp", "freqBase", "soquete", "arquitetura")):
        print("  ignorada (fonte incompleta):", nome)
        return None
    video = e.pop("_video")
    if eh_amd:
        m = re.search(r"Ryzen (?:AI )?(\d) (\d)", nome)
        ia = "Ryzen AI" in nome
        if "Athlon" in nome:
            linha, fam, ger = "Athlon", "Athlon (AM4)", "Athlon Zen"
        else:
            linha = f"Ryzen {'AI ' if ia else ''}{m[1]}"
            fam, ger = (f"{linha} (Série 400)", "Ryzen AI 400") if ia else (f"{linha} (Série {m[2]}000)", f"{m[2]}ª Geração")
        apu = video != "Não possui" and (bool(re.search(r"\d(G|GE|GT)$", nome)) or "Athlon" in nome)
        zen5apu = e["codinome"] in ("Phoenix", "Gorgon Point")
        e["pcieLanes"] = NA if zen5apu or "Athlon" in nome else "24" if e["soquete"] == "AM5" else "20"
        e["pcieConfig"] = NA if zen5apu or "Athlon" in nome else "x16 ou 2x8 para GPU + 2x4 NVMe" if e["soquete"] == "AM5" else "x8 para GPU + x4 NVMe" if e["arquitetura"] == "Zen+" and apu else "x16 ou 2x8 para GPU + x4 NVMe"
        e["suporteEcc"] = "Não suportado oficialmente" if apu or zen5apu else "Suportado (Depende da Motherboard)"
        e["instrucoes"] = INSTR_AMD + (", AVX-512" if e["arquitetura"] in ("Zen 4", "Zen 5") else "")
        # PPT padrão do soquete AM5 para cada classe de TDP.
        e["consumoMaximo"] = {"65 W": "88 W", "105 W": "142 W", "120 W": "162 W", "170 W": "230 W"}.get(e["tdp"], NA) if e["soquete"] == "AM5" else NA
        detalhe = f"{ger} • {linha}" + (" com Gráficos Radeon" if apu else " com 3D V-Cache" if "X3D" in nome else "")
    else:
        g = e["_ger"]
        ger = "Core Ultra (Série 2)" if g == 15 else f"{g}ª Geração"
        m = re.search(r"(Core Ultra \d|Core i\d|Pentium|Celeron)", nome)
        linha = m[1] if m else "Intel Processor"
        fam = f"{linha} (Série 2)" if g == 15 else f"{linha} ({ger})"
        detalhe = f"{ger if g != 15 else 'Série 2'} • {linha}" + (" com Gráficos Integrados" if video != "Não possui" else "")
    c = {"nome": nome, "marca": "amd" if eh_amd else "intel", "categoria": "border-amd" if eh_amd else "border-intel",
         "foto": FOTOS.get(nome) or ("cpu-amd.webp" if eh_amd else "cpu-intel.webp"), "detalhe": detalhe,
         "fabricante": "AMD" if eh_amd else "INTEL", "familia": fam, "geracao": ger, "segmento": "Desktop", "video": video,
         "canaisMemoria": "Dual Channel", "notaJogos": NA, "notaTrabalho": NA}
    c.update({k: (v or NA) for k, v in e.items() if not k.startswith("_")})
    c.update(complementos(r, eh_amd))
    c["freqMaxMemoria"] = c["memoria"]
    c["analise"], c["analiseCompleta"] = texto(c)
    return e["_data"], c


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    amd, intel = carregar_fontes(Path(sys.argv[1]))
    base = json.loads(ALVO.read_text(encoding="utf-8"))
    cpus = base["processors"]
    mudancas = corrigir(cpus, amd, intel)
    existentes = {c["nome"].casefold() for c in cpus}
    novas = []
    for fonte, eh_amd in ((amd, True), (intel, False)):
        for nome, r in fonte.items():
            if nome.casefold() in existentes or not desejada(nome, r, eh_amd):
                continue
            item = nova(nome, r, eh_amd)
            if item:
                novas.append(item)
    novas.sort(key=lambda x: (x[0], x[1]["nome"]))
    proximo = max(int(c["id"]) for c in cpus) + 1
    for i, (_, c) in enumerate(novas):
        cpus.append({"id": proximo + i, **c})
    ALVO.write_text(json.dumps(base, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{len(mudancas)} campos corrigidos; {len(novas)} CPUs novas; total {len(cpus)}.")


if __name__ == "__main__":
    main()
