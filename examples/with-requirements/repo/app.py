from datetime import datetime

import requests
from dateutil import parser
from flask import Flask, jsonify

app = Flask(__name__)


@app.route("/age/<path:url>")
def age(url):
    resp = requests.head("https://" + url)
    modified = resp.headers.get("Last-Modified")
    if not modified:
        return jsonify(error="no Last-Modified header"), 404
    return jsonify(days=(datetime.utcnow() - parser.parse(modified).replace(tzinfo=None)).days)
