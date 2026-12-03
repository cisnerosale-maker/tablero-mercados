import yfinance as yf
for t in ["PEN=X", "UYU=X", "COP=X", "CLP=X", "BRL=X", "THB=X"]:
    h = yf.Ticker(t).history(period="1mo")["Close"]
    print(t, [(str(i.date()), round(float(v), 4)) for i, v in h.items()][-12:])
