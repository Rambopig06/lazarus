import json
import os

import requests
import yaml
from bs4 import BeautifulSoup


def load_config(path):
    with open(path) as fh:
        return yaml.safe_load(fh)


def titles(url):
    soup = BeautifulSoup(requests.get(url).text, "html.parser")
    return [h.get_text(strip=True) for h in soup.find_all("h2")]


if __name__ == "__main__":
    cfg = load_config(os.environ.get("SCRAPER_CONFIG", "config.yml"))
    print(json.dumps({u: titles(u) for u in cfg["urls"]}, indent=2))
