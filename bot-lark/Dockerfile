FROM python:3.12-slim

WORKDIR /app

COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY bot.py agent.py console.py ./

# Pas de port expose : le bot ouvre une connexion SORTANTE vers Lark.
# Aucune URL publique, aucun webhook, donc aucun secret de webhook a verifier.
RUN useradd -m -u 1001 bot
USER bot

CMD ["python", "-u", "bot.py"]
