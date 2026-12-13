import express from "express";
import path from "path";
import cors from "cors";
import { createServer as createViteServer } from "vite";
import { retiredAiRoute } from "./server/ai-route-boundary.ts";

const app = express();
const cliArgument = (name: string) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const PORT = Number(cliArgument('--port') ?? process.env.PORT ?? 3000);
const HOST = cliArgument('--host') ?? '0.0.0.0';
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('Invalid server port');

app.use(cors());
app.use(express.json());

// Health check
app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    aiGeneration: "SUPABASE_BOUNDED_PIPELINE",
    timestamp: new Date().toISOString(),
  });
});

// Live Market Data History (Forex, Metals, Crypto, Indices)
app.get("/api/market-data/history", async (req, res) => {
  try {
    const symbol = String(req.query.symbol || "EURUSD").toUpperCase();
    const interval = String(req.query.interval || "15m");
    const assetClass = String(req.query.assetClass || "forex");

    const customRange = req.query.range ? String(req.query.range) : null;
    const limitCount = Math.min(1000, Math.max(100, parseInt(String(req.query.limit || "1000"), 10)));

    // 1. If Crypto and Binance is requested, use Binance API
    if (assetClass === "crypto" || symbol.endsWith("USDT")) {
      let binanceInterval = interval === "1d" ? "1d" : interval === "4h" ? "4h" : interval === "1h" ? "1h" : interval === "5m" ? "5m" : interval === "1m" ? "1m" : "15m";
      if (customRange === "90d" && interval === "15m") {
        binanceInterval = "1h"; // 90 days fits cleanly in 1h/4h limit
      } else if (customRange === "60d" && interval === "15m") {
        binanceInterval = "1h";
      }
      try {
        const binanceUrl = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${binanceInterval}&limit=${limitCount}`;
        const resp = await fetch(binanceUrl, { headers: { "User-Agent": "Mozilla/5.0" } });
        if (resp.ok) {
          const rawKlines = await resp.json() as [number, string, string, string, string, string][];
          const candles = rawKlines.map((k) => ({
            time: new Date(k[0]).toISOString().replace("T", " ").slice(0, 19),
            open: parseFloat(k[1]),
            high: parseFloat(k[2]),
            low: parseFloat(k[3]),
            close: parseFloat(k[4]),
            volume: parseFloat(k[5]),
          }));
          return res.json({
            source: "binance",
            symbol,
            interval: binanceInterval,
            count: candles.length,
            candles,
          });
        }
      } catch (binanceErr) {
        console.warn("Binance fetch failed, falling back to Yahoo Finance:", binanceErr);
      }
    }

    // 2. Map symbol for Yahoo Finance
    const symbolMap: Record<string, string> = {
      EURUSD: "EURUSD=X",
      GBPUSD: "GBPUSD=X",
      USDJPY: "USDJPY=X",
      AUDUSD: "AUDUSD=X",
      USDCAD: "CAD=X",
      USDCHF: "CHF=X",
      NZDUSD: "NZDUSD=X",
      EURGBP: "EURGBP=X",
      EURJPY: "EURJPY=X",
      GBPJPY: "GBPJPY=X",
      XAUUSD: "GC=F",
      GOLD: "GC=F",
      XAGUSD: "SI=F",
      SILVER: "SI=F",
      US30: "^DJI",
      NAS100: "^IXIC",
      SPX500: "^GSPC",
      BTCUSDT: "BTC-USD",
      ETHUSDT: "ETH-USD",
      SOLUSDT: "SOL-USD",
    };

    const yahooSymbol = symbolMap[symbol] || (symbol.includes("USD") && !symbol.includes("=") ? `${symbol}=X` : symbol);
    
    // Choose appropriate range and interval for Yahoo Finance
    let range = "1mo";
    let yfInterval = "15m";

    if (customRange === "7d") {
      range = "7d";
      yfInterval = interval === "1m" ? "1m" : interval === "5m" ? "5m" : "15m";
    } else if (customRange === "14d") {
      range = "1mo";
      yfInterval = interval === "5m" ? "5m" : "15m";
    } else if (customRange === "30d" || customRange === "1mo") {
      range = "1mo";
      yfInterval = interval === "1h" ? "60m" : "15m";
    } else if (customRange === "60d" || customRange === "2mo") {
      range = "60d";
      yfInterval = interval === "1h" ? "60m" : "15m";
    } else if (customRange === "90d" || customRange === "3mo") {
      range = "3mo";
      yfInterval = "60m";
    } else if (customRange === "180d" || customRange === "6mo") {
      range = "6mo";
      yfInterval = "60m";
    } else if (customRange === "270d" || customRange === "9mo") {
      range = "1y";
      yfInterval = "60m";
    } else if (customRange === "365d" || customRange === "1y") {
      range = "1y";
      yfInterval = "1d";
    } else {
      if (interval === "1m") {
        range = "7d";
        yfInterval = "1m";
      } else if (interval === "5m") {
        range = "1mo";
        yfInterval = "5m";
      } else if (interval === "15m") {
        range = "1mo";
        yfInterval = "15m";
      } else if (interval === "1h") {
        range = "3mo";
        yfInterval = "60m";
      } else if (interval === "4h" || interval === "1d") {
        range = "1y";
        yfInterval = interval === "1d" ? "1d" : "60m";
      }
    }

    let yfUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${yfInterval}&range=${range}`;
    let yfResp = await fetch(yfUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
      },
    });

    // If 15m or requested interval failed with 422 or 400, retry with 60m / 3mo which Yahoo reliably provides
    if (!yfResp.ok && yfInterval !== "60m") {
      console.warn(`Yahoo returned ${yfResp.status} for ${yahooSymbol} (${yfInterval}, ${range}), retrying with 60m...`);
      yfInterval = "60m";
      range = customRange === "180d" ? "6mo" : customRange === "365d" ? "1y" : "3mo";
      yfUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yahooSymbol)}?interval=${yfInterval}&range=${range}`;
      yfResp = await fetch(yfUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        },
      });
    }

    if (!yfResp.ok) {
      throw new Error(`Market data feed returned status HTTP ${yfResp.status}: ${yfResp.statusText}`);
    }

    interface YahooChartResponse {
      chart?: {
        result?: Array<{
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: (number | null)[];
              high?: (number | null)[];
              low?: (number | null)[];
              close?: (number | null)[];
              volume?: (number | null)[];
            }>;
          };
        }>;
      };
    }

    const data = (await yfResp.json()) as YahooChartResponse;
    const result = data?.chart?.result?.[0];
    if (!result || !result.timestamp || result.timestamp.length === 0) {
      throw new Error(`No historical bars available for symbol ${symbol} (${yahooSymbol})`);
    }

    const timestamps = result.timestamp as number[];
    const quote = result.indicators?.quote?.[0] || {};
    const opens = quote.open || [];
    const highs = quote.high || [];
    const lows = quote.low || [];
    const closes = quote.close || [];
    const volumes = quote.volume || [];

    const candles: { time: string; open: number; high: number; low: number; close: number; volume: number }[] = [];

    for (let i = 0; i < timestamps.length; i++) {
      const open = opens[i];
      const high = highs[i];
      const low = lows[i];
      const close = closes[i];
      const vol = volumes[i] ?? 100;

      if (open != null && high != null && low != null && close != null && !isNaN(open) && !isNaN(close)) {
        candles.push({
          time: new Date(timestamps[i] * 1000).toISOString().replace("T", " ").slice(0, 19),
          open: parseFloat(open.toFixed(assetClass === "forex" ? 5 : 2)),
          high: parseFloat(high.toFixed(assetClass === "forex" ? 5 : 2)),
          low: parseFloat(low.toFixed(assetClass === "forex" ? 5 : 2)),
          close: parseFloat(close.toFixed(assetClass === "forex" ? 5 : 2)),
          volume: isNaN(vol) ? 100 : vol,
        });
      }
    }

    if (candles.length === 0) {
      throw new Error(`No valid OHLC price points parsed for ${symbol}`);
    }

    return res.json({
      source: "yahoo_finance",
      symbol,
      yahooSymbol,
      interval: yfInterval,
      count: candles.length,
      candles,
    });
  } catch (err: unknown) {
    console.error("Error fetching market history:", err);
    res.status(500).json({ error: (err as Error).message || "Failed to fetch market history" });
  }
});

// Every paid AI request must use the authenticated, budgeted Supabase pipeline.
app.use("/api/ai", retiredAiRoute);

// Mount Vite middleware for development or serve static build in production
async function startServer() {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, HOST, () => {
    console.log(`HashiBot Full-Stack Server running on port ${PORT}`);
  });
}

startServer();
