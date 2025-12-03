import requests
from bs4 import BeautifulSoup
from datetime import datetime
import time

# Fontes
BRENT_URL = "https://br.investing.com/commodities/brent-oil"
PP_URL = "https://br.investing.com/commodities/pp-futures"
USD_API_URL = "https://economia.awesomeapi.com.br/json/last/USD-BRL"

CSV_PATH = "market.csv"

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) "
        "Chrome/122.0 Safari/537.36"
    )
}


def parse_price(text: str) -> float:
    """Converte texto tipo '3.181,00' ou '88.54' para float."""
    s = str(text).strip()
    s = s.replace("\u00a0", " ")
    s = s.replace(".", "").replace(",", ".")
    return float(s)


def fetch_investing_spot(url: str, nome: str):
    """Busca preço à vista no Investing."""
    print(f"\n🔍 Buscando {nome} em {url} ...")
    
    resp = requests.get(url, headers=HEADERS, timeout=20)
    resp.raise_for_status()

    soup = BeautifulSoup(resp.text, "html5lib")

    span = soup.find(attrs={"data-test": "instrument-price-last"})
    if not span:
        span = soup.find("span", attrs=lambda attrs: attrs and "instrument-price-last" in str(attrs))
    if not span:
        raise RuntimeError(f"❌ Não encontrei preço para {nome} em {url}")

    raw = span.get_text(strip=True)
    price = parse_price(raw)

    date_iso = datetime.utcnow().strftime("%Y-%m-%d")

    print(f"✔ {nome}: {price} em {date_iso}")
    return price, date_iso, f"Investing.com - {nome}"


def fetch_usd_brl():
    print("\n💲 Buscando USD/BRL na AwesomeAPI...")
    resp = requests.get(USD_API_URL, timeout=10)
    resp.raise_for_status()

    data = resp.json()["USDBRL"]
    price = float(data["bid"])

    date_str = data.get("create_date", "")[:10] or datetime.utcnow().strftime("%Y-%m-%d")

    print(f"✔ USD/BRL: {price} em {date_str}")
    return price, date_str, "AwesomeAPI USD-BRL"


def salvar_market_csv(data_iso: str, usdbrl: float, brent: float, pp: float, source: str):
    usd_str = f"{usdbrl:.4f}".replace(".", ",") if usdbrl == usdbrl else ""
    brent_str = f"{brent:.2f}".replace(".", ",")
    pp_str = f"{pp:.2f}".replace(".", ",")

    header = "date;usdbrl;brent;pp;source\n"
    linha = f"{data_iso};{usd_str};{brent_str};{pp_str};{source}\n"

    with open(CSV_PATH, "w", encoding="utf-8") as f:
        f.write(header)
        f.write(linha)

    print("\n📁 market.csv atualizado:")
    print(header.strip())
    print(linha.strip())


def atualizar_commodities():
    try:
        # Brent
        brent_price, brent_date, brent_src = fetch_investing_spot(BRENT_URL, "Brent Oil")

        # PP
        pp_price, pp_date, pp_src = fetch_investing_spot(PP_URL, "Polypropylene Futures")

        # USD/BRL
        usd_price, usd_date, usd_src = fetch_usd_brl()

        # Usa a data do Brent
        data_iso = brent_date
        fonte = f"{brent_src} & {pp_src} / {usd_src}"

        salvar_market_csv(data_iso, usd_price, brent_price, pp_price, fonte)

        print("✅ Atualização concluída com sucesso!")

    except Exception as e:
        print(f"\n❌ ERRO durante atualização: {e}")
        print("Tentando novamente no próximo ciclo...")


def main_loop():
    print("\n🚀 Atualizador de Commodities iniciado (execução contínua a cada 1 minuto)...")

    while True:
        print("\n========================")
        print("⏱ Rodando atualização...")
        print("========================")

        atualizar_commodities()

        print("⏳ Aguardando 1 minuto para próxima atualização...\n")
        time.sleep(60)  # 60 segundos


if __name__ == "__main__":
    main_loop()
